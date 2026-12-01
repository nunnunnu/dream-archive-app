/**
 * 제보 저장소: Cloudflare D1 reports 표 (db/d1.sql). 사이트 서버가 D1 연결(DB)로 읽고 쓴다.
 * 행 모양은 수집기 collector/lib/repo.ts reportToRow·reportFromRow 와 같아야 한다.
 * JSON 칸(event_snapshot, proposed_changes, decision)은 문자열로 저장한다.
 */
export interface DbEnv { DB?: D1Database }
export interface Report { id: string; type: string; status: string; createdAt: string; reviewedAt?: string; reviewMode?: string; reviewReason?: string; [k: string]: unknown }
interface ReportRow {
  id: string; type: string; event_id: string | null; event_snapshot: string | null; title: string | null; source_url: string | null;
  proposed_changes: string | null; message: string | null; status: string; review_reason: string | null; created_at: string; reviewed_at: string | null;
  decision?: string | null;
}

export const dbReady = (env: DbEnv) => Boolean(env.DB);
const db = (env: DbEnv) => { if (!env.DB) throw new Error('DB 연결(DB)이 없어요'); return env.DB; };
const parse = (v: string | null | undefined) => { if (v == null) return null; try { return JSON.parse(v); } catch { return null; } };
const COLS = ['id', 'type', 'event_id', 'title', 'source_url', 'message', 'event_snapshot', 'proposed_changes', 'status', 'review_reason', 'created_at', 'reviewed_at'] as const;

export function reportToRow(r: Record<string, unknown>) {
  const { id, type, url, message, eventId, eventTitle, status, createdAt, reviewedAt, reviewReason, ...rest } = r;
  return {
    id, type, event_id: eventId ?? null, title: eventTitle ?? null, source_url: url ?? null, message: message ?? null,
    event_snapshot: eventId ? { eventTitle, date: rest.date, time: rest.time, members: rest.members } : null,
    proposed_changes: rest, status: status ?? 'pending', review_reason: reviewReason ?? null,
    created_at: createdAt ?? new Date().toISOString(), reviewed_at: reviewedAt ?? null,
  };
}

export function reportFromRow(r: ReportRow): Report {
  return {
    ...(parse(r.proposed_changes) ?? {}), id: r.id, type: r.type, url: r.source_url ?? '', message: r.message ?? '', eventId: r.event_id ?? undefined, eventTitle: r.title ?? undefined,
    status: r.status, createdAt: r.created_at, ...(r.reviewed_at ? { reviewedAt: r.reviewed_at } : {}), ...(r.review_reason ? { reviewReason: r.review_reason } : {}),
  };
}

/** 제보 여러 건 넣기 (같은 id 면 넘김). extra: ip_hash·decision 같은 칸 */
export async function insertReports(env: DbEnv, reports: Record<string, unknown>[], extra: { ip_hash?: string; decision?: unknown } = {}) {
  const d = db(env);
  const cols = [...COLS, 'ip_hash', 'decision'];
  const stmts = reports.map((r) => {
    const row = reportToRow(r) as Record<string, unknown>;
    const vals = [...COLS.map((c) => (c === 'event_snapshot' || c === 'proposed_changes') && row[c] != null ? JSON.stringify(row[c]) : row[c] ?? null),
      extra.ip_hash ?? null, extra.decision != null ? JSON.stringify(extra.decision) : null];
    return d.prepare(`INSERT INTO reports (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ON CONFLICT(id) DO NOTHING`).bind(...vals);
  });
  if (stmts.length) await d.batch(stmts);
}

/** 같은 IP(해시)에서 since 뒤에 들어온 제보 수 */
export async function countRecentByIp(env: DbEnv, ipHash: string, since: string): Promise<number> {
  const r = await db(env).prepare('SELECT count(*) AS n FROM reports WHERE ip_hash = ? AND created_at >= ?').bind(ipHash, since).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** since(한국 시간 오늘 0시) 뒤에 사이트 양식으로 들어온 제보 수 (하루 전체 상한) */
export async function countToday(env: DbEnv, since: string): Promise<number> {
  const r = await db(env).prepare('SELECT count(*) AS n FROM reports WHERE ip_hash IS NOT NULL AND created_at >= ?').bind(since).first<{ n: number }>();
  return Number(r?.n ?? 0);
}

/** 대기 중 제보 (최신 먼저)와 그 결정. 스팸이 쌓여도 화면이 무거워지지 않게 최근 500건까지 */
export async function listPending(env: DbEnv): Promise<{ reports: Report[]; decisions: Record<string, unknown> }> {
  const { results } = await db(env).prepare("SELECT * FROM reports WHERE status = 'pending' ORDER BY created_at DESC LIMIT 500").all<ReportRow>();
  return { reports: results.map(reportFromRow), decisions: Object.fromEntries(results.filter((r) => r.decision).map((r) => [r.id, parse(r.decision)])) };
}

/** createdSince 뒤에 들어온 처리 끝난 제보 */
export async function listDone(env: DbEnv, createdSince: string, limit = 500): Promise<Report[]> {
  const { results } = await db(env).prepare("SELECT * FROM reports WHERE status != 'pending' AND created_at >= ? ORDER BY created_at DESC LIMIT ?").bind(createdSince, limit).all<ReportRow>();
  return results.map(reportFromRow);
}

export async function getReportRow(env: DbEnv, id: string): Promise<Report | null> {
  const r = await db(env).prepare('SELECT * FROM reports WHERE id = ?').bind(id).first<ReportRow>();
  return r ? reportFromRow(r) : null;
}

/** 어드민 결정 적기 (null 이면 지움) */
export async function setDecision(env: DbEnv, id: string, decision: unknown | null) {
  await db(env).prepare('UPDATE reports SET decision = ? WHERE id = ?').bind(decision == null ? null : JSON.stringify(decision), id).run();
}
