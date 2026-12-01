/**
 * 물어보기 기록·횟수 제한·👍/👎·답 평가: D1(연결 이름 DB)의 ask_logs·ask_votes·ask_feedback (db/d1.sql).
 * 예전에는 KV 에 질문마다 6번쯤 썼다 (하루 쓰기 한도 1,000번). 같은 질문 답 재사용은 Cloudflare 캐시로 (ask.ts).
 */
export interface AskDbEnv { DB?: D1Database }
const db = (env: AskDbEnv) => { if (!env.DB) throw new Error('DB 연결이 없어요'); return env.DB; };
const parse = <T>(v: unknown): T | null => { if (typeof v !== 'string') return null; try { return JSON.parse(v) as T; } catch { return null; } };
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

export interface AskLogData { q: string; a: string; category: string; sources: { title: string; url: string; kind?: string; date?: string }[]; until: string | null; notFound: boolean; warn: boolean; costKrw: number }

/** 질문 한 번 기록 (답 만들기 전이면 data 없이, 횟수 제한에 바로 잡히게) */
export async function logAsk(env: AskDbEnv, row: { id: string; qk: string; at: string; day: string; month: string; ip?: string; isPublic: boolean; cached: boolean; costUsd?: number; data?: AskLogData | null }) {
  await db(env).prepare('INSERT INTO ask_logs (id, qk, at, day, month, ip_hash, public, cached, cost_usd, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(row.id, row.qk, row.at, row.day, row.month, row.ip ?? null, row.isPublic ? 1 : 0, row.cached ? 1 : 0, row.costUsd ?? 0, row.data ? JSON.stringify(row.data) : null).run();
}

/**
 * 횟수·비용 확인과 기록을 한 문장으로 (D1은 문장 하나를 한 번에 처리하므로 동시에 수백 번 와도 상한을 넘지 못한다).
 * 따로 읽고 나서 적으면 그 사이에 들어온 요청이 모두 "아직 49번"을 보고 통과한다.
 * 넣었으면 null, 막혔으면 어느 상한인지
 */
export async function reserveAsk(env: AskDbEnv, row: { id: string; qk: string; at: string; day: string; month: string; ip: string; isPublic: boolean },
  limits: { hourAgo: string; ipHour: number; daily: number; monthUsd: number }): Promise<null | 'ip' | 'daily' | 'month'> {
  const r = await db(env).prepare(`INSERT INTO ask_logs (id, qk, at, day, month, ip_hash, public, cached, cost_usd, data)
    SELECT ?, ?, ?, ?, ?, ?, ?, 0, 0, NULL
    WHERE (SELECT count(*) FROM ask_logs WHERE ip_hash = ? AND at >= ? AND cached = 0) < ?
      AND (SELECT count(*) FROM ask_logs WHERE day = ? AND cached = 0) < ?
      AND (SELECT coalesce(sum(cost_usd), 0) FROM ask_logs WHERE month = ?) < ?`)
    .bind(row.id, row.qk, row.at, row.day, row.month, row.ip, row.isPublic ? 1 : 0,
      row.ip, limits.hourAgo, limits.ipHour, row.day, limits.daily, row.month, limits.monthUsd).run();
  if (Number(r.meta?.changes ?? 0) > 0) return null;
  if ((await monthCostUsd(env, row.month)) >= limits.monthUsd) return 'month';
  const c = await askCounts(env, row.ip, limits.hourAgo, row.day);
  return c.ipHour >= limits.ipHour ? 'ip' : 'daily';
}

/** 질문 기록이 있는가 (평가는 서버가 준 질문 id에만 받는다). 있으면 그 질문 열쇠 */
export async function askLogQk(env: AskDbEnv, id: string): Promise<string | null> {
  return (await db(env).prepare('SELECT qk FROM ask_logs WHERE id = ?').bind(id).first<{ qk: string }>())?.qk ?? null;
}

/** 답을 만든 뒤 비용·내용 채우기 */
export async function finishAsk(env: AskDbEnv, id: string, costUsd: number, data: AskLogData | null) {
  await db(env).prepare('UPDATE ask_logs SET cost_usd = ?, data = ? WHERE id = ?').bind(costUsd, data ? JSON.stringify(data) : null, id).run();
}

export async function askedCount(env: AskDbEnv, qk: string, since: string): Promise<number> {
  return Number((await db(env).prepare('SELECT count(*) AS n FROM ask_logs WHERE qk = ? AND at >= ?').bind(qk, since).first<{ n: number }>())?.n ?? 0);
}

export async function monthCostUsd(env: AskDbEnv, month: string): Promise<number> {
  return Number((await db(env).prepare('SELECT coalesce(sum(cost_usd), 0) AS c FROM ask_logs WHERE month = ?').bind(month).first<{ c: number }>())?.c ?? 0);
}

/** 횟수 제한: 같은 IP(해시)의 최근 1시간, 오늘 전체 (재사용 답은 안 셈) */
export async function askCounts(env: AskDbEnv, ip: string, hourAgo: string, day: string): Promise<{ ipHour: number; today: number }> {
  const d = db(env);
  const [a, b] = await d.batch([
    d.prepare('SELECT count(*) AS n FROM ask_logs WHERE ip_hash = ? AND at >= ? AND cached = 0').bind(ip, hourAgo),
    d.prepare('SELECT count(*) AS n FROM ask_logs WHERE day = ? AND cached = 0').bind(day),
  ]);
  return { ipHour: Number((a.results[0] as { n: number })?.n ?? 0), today: Number((b.results[0] as { n: number })?.n ?? 0) };
}

/** 질문들의 👍/👎 수 (since 뒤) */
export async function votesFor(env: AskDbEnv, qks: string[], since: string): Promise<Map<string, { ups: number; downs: number }>> {
  const out = new Map<string, { ups: number; downs: number }>();
  if (!qks.length) return out;
  const { results } = await db(env).prepare(`SELECT qk, rating, count(*) AS n FROM ask_votes WHERE qk IN (${marks(qks.length)}) AND at >= ? GROUP BY qk, rating`).bind(...qks, since).all<{ qk: string; rating: string; n: number }>();
  for (const r of results) {
    const v = out.get(r.qk) ?? { ups: 0, downs: 0 };
    if (r.rating === 'up') v.ups = Number(r.n); else v.downs = Number(r.n);
    out.set(r.qk, v);
  }
  return out;
}

/** 👍/👎 한 번 (같은 voter·질문·day 면 넣지 않고 false) */
export async function voteOnce(env: AskDbEnv, v: { qk: string; voter: string; day: string; rating: 'up' | 'down'; at: string }): Promise<boolean> {
  const r = await db(env).prepare('INSERT INTO ask_votes (qk, voter, day, rating, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').bind(v.qk, v.voter, v.day, v.rating, v.at).run();
  return Number(r.meta?.changes ?? 0) > 0;
}

/** 최근 공개 질문 (최신 먼저, before 보다 앞선 것) */
export async function recentPublic(env: AskDbEnv, before: string | null, limit: number) {
  const { results } = await db(env).prepare(`SELECT id, qk, at, cached, data FROM ask_logs WHERE public = 1 AND data IS NOT NULL${before ? ' AND at < ?' : ''} ORDER BY at DESC LIMIT ?`)
    .bind(...(before ? [before, limit] : [limit])).all<{ id: string; qk: string; at: string; cached: number; data: string }>();
  return results.map((r) => ({ id: r.id, qk: r.qk, at: r.at, cached: Boolean(r.cached), ...(parse<AskLogData>(r.data) as AskLogData) }));
}

export async function askedCounts(env: AskDbEnv, qks: string[], since: string): Promise<Map<string, number>> {
  if (!qks.length) return new Map();
  const { results } = await db(env).prepare(`SELECT qk, count(*) AS n FROM ask_logs WHERE qk IN (${marks(qks.length)}) AND at >= ? GROUP BY qk`).bind(...qks, since).all<{ qk: string; n: number }>();
  return new Map(results.map((r) => [r.qk, Number(r.n)]));
}

export interface FeedbackData { reason: string; note: string; question: string; answer: string; sources: { id: string; url: string }[] }

export async function feedbackCountByIp(env: AskDbEnv, ip: string, since: string): Promise<number> {
  return Number((await db(env).prepare('SELECT count(*) AS n FROM ask_feedback WHERE ip_hash = ? AND at >= ?').bind(ip, since).first<{ n: number }>())?.n ?? 0);
}

export async function saveFeedback(env: AskDbEnv, f: { id: string; at: string; rating: 'up' | 'down'; ip: string; data: FeedbackData }) {
  await db(env).prepare('INSERT INTO ask_feedback (id, at, rating, ip_hash, data) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, rating = excluded.rating, data = excluded.data WHERE ask_feedback.ip_hash = excluded.ip_hash')
    .bind(f.id, f.at, f.rating, f.ip, JSON.stringify(f.data)).run();
}

export async function listFeedback(env: AskDbEnv, since: string) {
  const { results } = await db(env).prepare('SELECT id, at, rating, data, mark FROM ask_feedback WHERE at >= ? ORDER BY at DESC').bind(since).all<{ id: string; at: string; rating: 'up' | 'down'; data: string; mark: string | null }>();
  return results.map((r) => ({ id: r.id, at: r.at, rating: r.rating, mark: r.mark, ...(parse<FeedbackData>(r.data) ?? { reason: '', note: '', question: '', answer: '', sources: [] }) }));
}

export async function markFeedback(env: AskDbEnv, ids: string[], mark: 'seen' | 'eval' | null) {
  if (!ids.length) return;
  await db(env).prepare(`UPDATE ask_feedback SET mark = ? WHERE id IN (${marks(ids.length)})`).bind(mark, ...ids).run();
}
