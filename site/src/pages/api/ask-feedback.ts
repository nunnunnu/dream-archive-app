/**
 * 질문 답변 평가 (Astro API, Cloudflare에서 실행): POST /api/ask-feedback
 *   { id, rating: 'up' | 'down', reason?, note?, question, answer, sources }
 * 평가는 D1 ask_feedback 에 180일 동안 보관한다 (lib/ask-db.ts). 모아서 평가 세트(eval/ask-questions.json)에 넣는다 (npm run ask:feedback).
 * 개인정보는 받지 않는다. 같은 IP는 1분에 20번까지.
 */
import type { APIRoute } from 'astro';
import { questionKey } from '../../lib/ask-shared';
import { feedbackCountByIp, saveFeedback, voteOnce } from '../../lib/ask-db';
interface Env { DB?: D1Database }

const REASONS = ['틀린 정보', '날짜·시간 오류', '자료에 있는데 모른대요', '출처가 엉뚱해요', '답이 너무 길어요', '기타'];
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

async function sha(text: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16);
}

export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals.runtime?.env ?? {}) as Env;
  if (!env.DB) return json({ ok: false, error: '지금은 평가를 받을 수 없어요' }, 503);
  let b: Record<string, unknown>;
  try {
    b = await request.json();
  } catch {
    return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  }
  const rating = b.rating === 'up' || b.rating === 'down' ? b.rating : null;
  const id = clip(b.id, 40);
  if (!rating || !/^[\w-]{8,40}$/.test(id)) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  const now = new Date();
  const ip = await sha(request.headers.get('cf-connecting-ip') ?? 'unknown');
  if ((await feedbackCountByIp(env, ip, new Date(now.getTime() - 60_000).toISOString())) >= 20) return json({ ok: false, error: '잠시 뒤에 다시 시도해 주세요' }, 429);

  const sources = Array.isArray(b.sources) ? b.sources.slice(0, 10).map((s) => ({ id: clip((s as { id?: unknown }).id, 6), url: clip((s as { url?: unknown }).url, 300) })) : [];
  const data = {
    reason: REASONS.includes(clip(b.reason, 30)) ? clip(b.reason, 30) : '',
    note: clip(b.note, 300),
    question: clip(b.question, 200),
    answer: clip(b.answer, 3000),
    sources,
  };
  await saveFeedback(env, { id, at: now.toISOString(), rating, ip, data });
  // 질문별 👍/👎 개수 (최근 질문 목록 표시, 👎 3개 넘게 쌓이면 "답변 확인 필요" + 재사용 대신 새로 답함). 같은 답에는 한 번만
  if (data.question) await voteOnce(env, { qk: await questionKey(data.question), voter: `fb:${id}`, day: '-', rating, at: now.toISOString() });
  return json({ ok: true });
};
