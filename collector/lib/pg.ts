/**
 * 수집 상태 DB 창구 (SDK 없이 HTTP).
 *  - STORE=d1: Cloudflare D1 (SQLite, db/d1.sql). Supabase 무료 전송량 초과로 막힌 뒤 옮김 (2026-11-29)
 *  - STORE=pg: Supabase Postgres REST (db/state.sql·state2.sql), 예전 방식
 * 부르는 쪽은 PostgREST 꼴 질의("select=data&published_at=gte.2026-01-01&order=published_at.desc")를 그대로 쓰고,
 * D1 이면 여기서 SQL 로 바꾼다. 쓰는 꼴만 지원한다: select, eq/neq/gt/gte/lt/lte, is.null, not.is.null, in.(…), order, limit.
 */
export const usePg = () => process.env.STORE === 'pg' || process.env.STORE === 'd1';
const useD1 = () => process.env.STORE === 'd1';

// ── Supabase (STORE=pg) ──
const base = () => `${(process.env.SUPABASE_URL ?? '').replace(/\/$/, '')}/rest/v1`;
const headers = () => {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  return { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
};

// ── D1 (STORE=d1) ──
/** JSON 으로 저장하는 칸 (D1 은 TEXT 라 읽을 때 풀고 쓸 때 문자열로) */
const JSON_COLS = new Set(['data', 'value', 'event_snapshot', 'proposed_changes', 'decision']);
const D1_DATABASE_ID = () => process.env.D1_DATABASE_ID ?? 'dc56f9fb-ec48-49cf-a190-4a1da5e5b651';
const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (s: string) => { if (!IDENT.test(s)) throw new Error(`D1: 이름이 이상해요 ${s}`); return s; };

/** D1 HTTP 질의 한 번 (한도·일시 오류면 잠깐 쉬고 다시) */
let readonlyWarned = false;
export async function d1Query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN ?? process.env.CF_API_TOKEN;
  if (!account || !token) throw new Error('D1: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN 이 필요해요');
  // 로컬 확인용 읽기만(D1_READONLY=1): 쓰기 질의는 보내지 않는다 (D1 무료 쓰기 하루 10만 행을 로컬 실행으로 쓰지 않게)
  if (process.env.D1_READONLY === '1' && !/^\s*(SELECT|WITH|PRAGMA)\b/i.test(sql)) {
    if (!readonlyWarned) { readonlyWarned = true; console.log('D1 읽기만(D1_READONLY=1): 쓰기는 건너뜀'); }
    return [];
  }
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${D1_DATABASE_ID()}/query`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sql, params }),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); continue; }
    const body = await res.json().catch(() => null) as { success?: boolean; errors?: { message: string }[]; result?: { results: T[] }[] } | null;
    if (!res.ok || !body?.success) throw new Error(`D1 실패 ${res.status}: ${(body?.errors ?? []).map((e) => e.message).join('; ').slice(0, 200)} (${sql.slice(0, 80)})`);
    return body.result?.[0]?.results ?? [];
  }
}

const OPS: Record<string, string> = { eq: '=', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };
/** "id=in.(a,\"b,c\")" 의 괄호 속 값들 (따옴표 안의 쉼표는 값의 일부) */
function inList(s: string): string[] {
  const out: string[] = [];
  let cur = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '"' && s[i - 1] !== '\\') { quoted = !quoted; continue; }
    if (c === ',' && !quoted) { out.push(cur); cur = ''; continue; }
    cur += c === '\\' && s[i + 1] === '"' ? '' : c;
  }
  out.push(cur);
  return out;
}
/** PostgREST 꼴 조건들 → WHERE 절 */
function whereOf(parts: string[]): { sql: string; params: unknown[] } {
  const conds: string[] = [];
  const params: unknown[] = [];
  for (const part of parts) {
    const eq = part.indexOf('=');
    const col = ident(part.slice(0, eq));
    const raw = decodeURIComponent(part.slice(eq + 1));
    if (raw === 'is.null') conds.push(`${col} IS NULL`);
    else if (raw === 'not.is.null') conds.push(`${col} IS NOT NULL`);
    else if (raw.startsWith('in.(') && raw.endsWith(')')) {
      const vals = inList(raw.slice(4, -1));
      conds.push(`${col} IN (${vals.map(() => '?').join(', ')})`);
      params.push(...vals);
    } else {
      const dot = raw.indexOf('.');
      const op = OPS[raw.slice(0, dot)];
      if (!op) throw new Error(`D1: 모르는 조건 ${part}`);
      conds.push(`${col} ${op} ?`);
      params.push(raw.slice(dot + 1));
    }
  }
  return { sql: conds.length ? ` WHERE ${conds.join(' AND ')}` : '', params };
}
function parseRow<T>(r: Record<string, unknown>): T {
  for (const k of Object.keys(r)) if (JSON_COLS.has(k) && typeof r[k] === 'string') { try { r[k] = JSON.parse(r[k] as string); } catch { /* 그대로 */ } }
  return r as T;
}
const toParam = (k: string, v: unknown) => (v === undefined ? null : JSON_COLS.has(k) && v !== null && typeof v !== 'string' ? JSON.stringify(v) : typeof v === 'boolean' ? (v ? 1 : 0) : v);

async function d1Select<T>(table: string, query: string): Promise<T[]> {
  let cols = '*', order = '', limit = '';
  const conds: string[] = [];
  for (const part of query.split('&').filter(Boolean)) {
    const [k, v = ''] = [part.slice(0, part.indexOf('=')), part.slice(part.indexOf('=') + 1)];
    if (k === 'select') cols = v === '*' ? '*' : decodeURIComponent(v).split(',').map((c) => ident(c.trim())).join(', ');
    else if (k === 'order') order = ` ORDER BY ${decodeURIComponent(v).split(',').map((o) => { const [c, d] = o.split('.'); return `${ident(c)} ${d === 'desc' ? 'DESC' : 'ASC'}`; }).join(', ')}`;
    else if (k === 'limit') limit = ` LIMIT ${Number(v) | 0}`;
    else conds.push(part);
  }
  const w = whereOf(conds);
  return (await d1Query<Record<string, unknown>>(`SELECT ${cols} FROM ${ident(table)}${w.sql}${order}${limit}`, w.params)).map((r) => parseRow<T>(r));
}

async function d1Upsert(table: string, rows: Record<string, unknown>[], onConflict: string): Promise<void> {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]).map(ident);
  const keys = onConflict.split(',').map((c) => ident(c.trim()));
  const set = cols.filter((c) => !keys.includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
  // D1 은 질의 하나에 값 100개까지 → 한 번에 넣을 행 수
  const per = Math.max(1, Math.floor(100 / cols.length));
  for (let i = 0; i < rows.length; i += per) {
    const batch = rows.slice(i, i + per);
    const sql = `INSERT INTO ${ident(table)} (${cols.join(', ')}) VALUES ${batch.map(() => `(${cols.map(() => '?').join(', ')})`).join(', ')}`
      + ` ON CONFLICT(${keys.join(', ')}) DO ${set ? `UPDATE SET ${set}` : 'NOTHING'}`;
    await d1Query(sql, batch.flatMap((r) => cols.map((c) => toParam(c, r[c]))));
  }
}

async function d1Patch(table: string, where: string, values: Record<string, unknown>): Promise<void> {
  const cols = Object.keys(values).map(ident);
  const w = whereOf(where.split('&').filter(Boolean));
  await d1Query(`UPDATE ${ident(table)} SET ${cols.map((c) => `${c} = ?`).join(', ')}${w.sql}`, [...cols.map((c) => toParam(c, values[c])), ...w.params]);
}

// ── 공통 창구 ──
/** 조건에 맞는 행 전부. query 예: "select=data&published_at=gte.2026-01-01" */
export async function pgSelect<T>(table: string, query: string): Promise<T[]> {
  if (useD1()) return d1Select<T>(table, query);
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const res = await fetch(`${base()}/${table}?${query}`, { headers: { ...headers(), 'range-unit': 'items', range: `${from}-${from + 999}` } });
    if (!res.ok) throw new Error(`DB 읽기 실패 ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const rows = (await res.json()) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

/** 행 넣기·바꾸기 (같은 키면 넘긴 칸만 덮어씀) */
export async function pgUpsert(table: string, rows: Record<string, unknown>[], onConflict: string, chunk = 200): Promise<void> {
  if (useD1()) return d1Upsert(table, rows, onConflict);
  for (let i = 0; i < rows.length; i += chunk) {
    const res = await fetch(`${base()}/${table}?on_conflict=${onConflict}`, {
      method: 'POST',
      headers: { ...headers(), prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + chunk)),
    });
    if (!res.ok) throw new Error(`DB 저장 실패 ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
}

/** 조건에 맞는 행의 몇 칸만 바꾸기. where 예: "id=in.(a,b)" */
export async function pgPatch(table: string, where: string, values: Record<string, unknown>): Promise<void> {
  if (useD1()) return d1Patch(table, where, values);
  const res = await fetch(`${base()}/${table}?${where}`, { method: 'PATCH', headers: { ...headers(), prefer: 'return=minimal' }, body: JSON.stringify(values) });
  if (!res.ok) throw new Error(`DB 저장 실패 ${table} ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** 문자열 안의 짝 없는 문자(이모지 반쪽)는 JSON 저장을 깨뜨리므로 뺀다 */
export const pgClean = <T>(v: T): T => JSON.parse(JSON.stringify(v).replace(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])|(?<!\\ud[89ab][0-9a-f]{2})\\ud[c-f][0-9a-f]{2}/gi, ''));

/** 테이블 행 수 */
export async function pgCount(table: string): Promise<number> {
  if (useD1()) return Number((await d1Query<{ n: number }>(`SELECT count(*) AS n FROM ${ident(table)}`))[0]?.n ?? 0);
  const res = await fetch(`${base()}/${table}?select=*&limit=1`, { headers: { ...headers(), prefer: 'count=exact' } });
  return Number(res.headers.get('content-range')?.split('/')[1] ?? 0);
}
