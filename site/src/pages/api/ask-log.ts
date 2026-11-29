/**
 * 최근 질문 목록 (공개): GET /api/ask-log[?cursor=]
 *  - D1 ask_logs 의 공개 질문을 최신순으로 읽고, 같은 질문(qk)은 가장 최근 답 하나로 합친다 (lib/ask-db.ts)
 *  - 질문마다 물어본 횟수, 👍/👎, 지난 일정 여부(until < 오늘)
 *  - 첫 쪽에는 "오늘 기준 데이터" 카드용 통계(R2 site/ask-stats.json)도 같이
 */
import type { APIRoute } from 'astro';
import { askedCounts, recentPublic, votesFor } from '../../lib/ask-db';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=30' } });
const PAGE = 60;

export const GET: APIRoute = async ({ url, locals }) => {
  const env = (locals.runtime?.env ?? {}) as { DB?: D1Database; DATA?: R2Bucket };
  if (!env.DB) return json({ items: [], next: null, stats: null });
  const cursor = url.searchParams.get('cursor');
  const logs = await recentPublic(env, cursor, PAGE);
  // 같은 질문은 가장 최근 것 하나만
  const seen = new Set<string>();
  const groups = logs.filter((l) => { if (seen.has(l.qk)) return false; seen.add(l.qk); return true; }).slice(0, 30);
  const since = new Date(Date.now() - 90 * 864e5).toISOString();
  const qks = groups.map((g) => g.qk);
  const [counts, votes] = await Promise.all([askedCounts(env, qks, since), votesFor(env, qks, since)]);
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const items = groups.map((l) => {
    const { ups, downs } = votes.get(l.qk) ?? { ups: 0, downs: 0 };
    return {
      qk: l.qk, q: l.q, a: l.a, at: l.at, category: l.category ?? '기타', sources: l.sources ?? [], count: Math.max(1, counts.get(l.qk) ?? 1), ups, downs,
      state: l.notFound ? 'notfound' : l.until && l.until < today ? 'expired' : downs >= 3 && downs > ups ? 'check' : 'ai',
      warn: Boolean(l.warn),
    };
  });
  const stats = cursor || !env.DATA ? null : await env.DATA.get('site/ask-stats.json').then((o) => (o ? o.json() : null)).catch(() => null);
  return json({ items, next: logs.length === PAGE ? logs.at(-1)!.at : null, stats });
};
