/**
 * 최근 질문 👍/👎 (다른 팬도 누를 수 있음): POST /api/ask-vote { qk, rating: 'up' | 'down' }
 *  - 같은 사람(IP 해시)은 질문 하나에 하루 한 번만 (D1 ask_votes, lib/ask-db.ts)
 *  - 👎가 3개 넘게(👍보다 많이) 쌓이면 /api/ask 가 "답변 확인 필요"로 보고 저장된 답 대신 새로 답한다
 */
import type { APIRoute } from 'astro';
import { votesFor, voteOnce } from '../../lib/ask-db';
import { sha } from '../../lib/ask-shared';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals.runtime?.env ?? {}) as { DB?: D1Database };
  if (!env.DB) return json({ ok: false, error: '아직 준비 중이에요' }, 503);
  let b: { qk?: unknown; rating?: unknown };
  try { b = await request.json(); } catch { return json({ ok: false, error: '형식이 올바르지 않아요' }, 400); }
  const qk = typeof b.qk === 'string' && /^[0-9a-f]{16}$/.test(b.qk) ? b.qk : null;
  const rating = b.rating === 'up' || b.rating === 'down' ? b.rating : null;
  if (!qk || !rating) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  const now = new Date();
  const day = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const ip = await sha(request.headers.get('cf-connecting-ip') ?? 'unknown');
  const read = async () => (await votesFor(env, [qk], new Date(now.getTime() - 90 * 864e5).toISOString())).get(qk) ?? { ups: 0, downs: 0 };
  if (!(await voteOnce(env, { qk, voter: ip, day, rating, at: now.toISOString() }))) return json({ ok: false, error: '오늘은 이미 평가했어요', ...(await read()) }, 409);
  return json({ ok: true, ...(await read()) });
};
