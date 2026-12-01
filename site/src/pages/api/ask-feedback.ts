/**
 * 질문 답변 평가 (Astro API, Cloudflare에서 실행): POST /api/ask-feedback
 *   { id, rating: 'up' | 'down', reason?, note?, question, answer, sources }
 * 평가는 D1 ask_feedback 에 180일 동안 보관한다 (lib/ask-db.ts). 모아서 평가 세트(eval/ask-questions.json)에 넣는다 (npm run ask:feedback).
 * 개인정보는 받지 않는다. 같은 IP는 1분에 20번까지.
 */
import type { APIRoute } from 'astro';
import { clientKey, readJson } from '../../lib/ask-shared';
import { askLogQk, feedbackCountByIp, saveFeedback, voteOnce } from '../../lib/ask-db';
interface Env { DB?: D1Database; IP_HASH_SECRET?: string }

const REASONS = ['틀린 정보', '날짜·시간 오류', '자료에 있는데 모른대요', '출처가 엉뚱해요', '답이 너무 길어요', '기타'];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');


export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals.runtime?.env ?? {}) as Env;
  if (!env.DB) return json({ ok: false, error: '지금은 평가를 받을 수 없어요' }, 503);
  const b = await readJson<Record<string, unknown>>(request, 32_000);
  if (!b || typeof b !== 'object') return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  const rating = b.rating === 'up' || b.rating === 'down' ? b.rating : null;
  const id = clip(b.id, 40);
  if (!rating || !/^[\w-]{8,40}$/.test(id)) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  const now = new Date();
  const ip = await clientKey(request, env);
  if ((await feedbackCountByIp(env, ip, new Date(now.getTime() - 60_000).toISOString())) >= 20) return json({ ok: false, error: '잠시 뒤에 다시 시도해 주세요' }, 429);

  // 서버가 준 질문 id에만 받는다 (아무 id나 만들어 👎를 쌓아 답 재사용을 끄지 못하게). 질문 열쇠도 그 기록에서
  const qk = await askLogQk(env, id);
  if (!qk) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  // 어드민 화면에 링크로 그려지므로 http(s)만
  const sources = Array.isArray(b.sources) ? b.sources.slice(0, 10).map((s) => ({ id: clip((s as { id?: unknown }).id, 6), url: clip((s as { url?: unknown }).url, 300) })).map((s) => ({ ...s, url: /^https?:\/\//i.test(s.url) ? s.url : '' })) : [];
  const data = {
    reason: REASONS.includes(clip(b.reason, 30)) ? clip(b.reason, 30) : '',
    note: clip(b.note, 300),
    question: clip(b.question, 200),
    answer: clip(b.answer, 3000),
    sources,
  };
  await saveFeedback(env, { id, at: now.toISOString(), rating, ip, data });
  // 질문별 👍/👎 개수 (최근 질문 목록 표시, 👎 3개 넘게 쌓이면 "답변 확인 필요" + 재사용 대신 새로 답함). 같은 사람은 질문 하나에 한 번만
  await voteOnce(env, { qk, voter: `fb:${ip}`, day: '-', rating, at: now.toISOString() });
  return json({ ok: true });
};
