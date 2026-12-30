/**
 * 팬 질문 (Astro API, Cloudflare에서 실행): POST /api/ask  { question }
 * 자료(일정·공지·기사)는 수집기가 R2(dream-archive-data)의 ask/ 에 올린 index.json 을 쓰고, 답은 Groq 무료 모델 우선·OpenAI 예비로 만든다.
 * 비용 지키기: 질문 200자까지, 같은 IP는 1시간에 10번, 전체는 하루 ASK_DAILY_LIMIT번(기본 50, 질문 1번 약 5원), 월 ASK_MONTHLY_BUDGET_KRW(기본 3,000원).
 * 질문 기록·횟수·비용은 D1 ask_logs 에 센다 (lib/ask-db.ts). D1 연결(DB)이 없으면 받지 않는다.
 */
import type { APIRoute } from 'astro';
import { askCore, type AskCall, type AskData } from '../../../../collector/lib/ask-core.ts';
import { callAi, hasAiKey } from '../../../../collector/lib/ai-provider.ts';
import { categoryOf, clientKey, maskPersonal, questionKey, readJson } from '../../lib/ask-shared';
import { r2Vector } from '../../lib/ask-vector';
import { askedCount, finishAsk, logAsk, reserveAsk, votesFor, type AskLogData } from '../../lib/ask-db';

/**
 * 질문 자료 묶음(공지·기사 원문 포함)은 수집기가 R2 ask/ 에 올린다 (npm run publish:site: index.json, version.txt). 공개 주소 없이 R2 연결(DATA)로만 읽는다.
 * 버전은 1분 동안 기억하고, 같은 버전 묶음은 이 인스턴스 메모리와 Cloudflare 캐시(버전이 이름이라 바뀌지 않음)에 둔다.
 */
type AskIndex = AskData & { generatedAt?: string };
type StoreEnv = { DATA?: R2Bucket };
const askObject = async (env: StoreEnv, path: string) => env.DATA?.get(`ask/${path}`) ?? null;
let verMemo: { at: number; ver: string } | null = null;
async function indexVersion(env: StoreEnv): Promise<string> {
  if (verMemo && Date.now() - verMemo.at < 60_000) return verMemo.ver;
  const obj = await askObject(env, 'version.txt').catch(() => null);
  const ver = obj ? (await obj.text()).trim() : verMemo?.ver ?? '';
  verMemo = { at: Date.now(), ver };
  return ver;
}
let cached: { ver: string; data: AskIndex } | null = null;
async function loadIndex(env: StoreEnv): Promise<AskIndex | null> {
  if (!env.DATA) return null;
  const ver = await indexVersion(env);
  if (!ver) return cached?.data ?? null;
  if (cached?.ver === ver) return cached.data;
  const cache = (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
  const cacheKey = `https://ask-index.cache/${ver}.json`;
  let res = await cache?.match(cacheKey).catch(() => undefined);
  if (!res) {
    const got = await askObject(env, 'index.json').catch(() => null);
    if (!got) return cached?.data ?? null;
    const text = await got.text();
    res = new Response(text, { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=604800' } });
    await cache?.put(cacheKey, res.clone()).catch(() => {});
  }
  const data = await res.json() as AskIndex;
  cached = { ver, data };
  return data;
}

interface Env { DATA?: R2Bucket; DB?: D1Database; GEMINI_API_KEY?: string; GEMINI_MODEL?: string; GROQ_API_KEY?: string; GROQ_MODEL?: string; GROQ_SMALL_MODEL?: string; GROQ_RERANK_MODEL?: string; OPENAI_API_KEY?: string; OPENAI_FALLBACK_MODEL?: string; ASK_MODEL?: string; ASK_DAILY_LIMIT?: string; ASK_MONTHLY_BUDGET_KRW?: string; IP_HASH_SECRET?: string }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
const ai = (env: Env): AskCall => async (o) => {
  const primaryModel = o.model === 'gpt-5-nano'
    ? (env.GROQ_SMALL_MODEL ?? 'openai/gpt-oss-20b')
    : o.model === 'gpt-5.4-nano'
      ? (env.GROQ_RERANK_MODEL ?? 'openai/gpt-oss-120b')
      : undefined;
  // 질문 해석·리랭킹만 Groq 무료 모델, 답변(gpt-로 시작하는 모델)은 OpenAI로 바로 (평가: Groq 답변 25/39 → OpenAI 31/39)
  const r = await callAi(primaryModel ? env : { ...env, GROQ_API_KEY: undefined, GEMINI_API_KEY: undefined, WORKERS_AI: 'off' }, { instructions: o.instructions, input: o.input, schema: o.schema, effort: o.effort, maxOutputTokens: 6000, primaryModel, fallbackModel: o.model.startsWith('gpt-') ? o.model : (env.OPENAI_FALLBACK_MODEL ?? 'gpt-5.4-mini') });
  return { value: r.value, usage: { costUsd: r.usage.costUsd } };
};

type Result = { answer: string; sources: { id: string; ids: string[]; title: string; url: string; kind?: string; date?: string }[]; unverified: string[]; dataAt: string | null; events: NonNullable<Awaited<ReturnType<typeof askCore>>['events']>; notFound: boolean; at: string };

/** 근거 일정 중 가장 늦은 날짜 (그날이 지나면 목록에서 "지난 일정"으로) */
const untilOf = (r: Result) => r.events.map((e) => e.endDate ?? e.date).sort().at(-1) ?? null;
/** 확인 대기: 팬 제보만 있거나 원문과 숫자가 안 맞는 일정이 근거에 있음 */
const warnOf = (r: Result) => r.events.some((e) => e.fromSubmission || e.status === 'needs-check');

/** 최근 질문 목록에 보일 내용 (아이디·IP는 남기지 않는다, 개인정보는 가린다) */
const logData = (q: string, r: Result, costUsd: number): AskLogData => ({
  q: maskPersonal(q), a: maskPersonal(r.answer).slice(0, 1500), category: categoryOf(q),
  sources: r.sources.slice(0, 6).map((x) => ({ title: x.title, url: x.url, kind: x.kind, date: x.date })),
  until: untilOf(r), notFound: r.notFound, warn: warnOf(r), costKrw: Math.round(costUsd * 1400 * 100) / 100,
});
// 같은 질문 답 재사용: Cloudflare 캐시 (그날·같은 자료 버전·같은 질문, 하루 보관)
const answerCache = () => (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
const cacheUrl = (day: string, ver: string, qk: string) => `https://ask-answer.cache/${day}/${ver || 'none'}/${qk}`;

export const POST: APIRoute = async ({ request, locals }) => {
  const env = (locals.runtime?.env ?? {}) as Env;
  if (!hasAiKey(env)) return json({ ok: false, error: '질문 기능이 아직 준비 중이에요' }, 503);
  if (!env.DB) return json({ ok: false, error: '질문 기능이 아직 준비 중이에요' }, 503);
  const body = await readJson<{ question?: unknown; website?: unknown; history?: unknown; public?: unknown }>(request, 16_000);
  if (!body || typeof body !== 'object') return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  if (body.website) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400); // 봇이 채우는 숨은 칸
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 200) : '';
  if (question.length < 2) return json({ ok: false, error: '질문을 적어 주세요' }, 400);

  const now = new Date();
  const at = now.toISOString();
  const kstDay = new Date(now.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const month = kstDay.slice(0, 7);
  const since90 = new Date(now.getTime() - 90 * 864e5).toISOString();
  const history = Array.isArray(body.history)
    ? body.history.slice(-2).map((t) => ({ q: String((t as { q?: unknown }).q ?? '').slice(0, 200), a: String((t as { a?: unknown }).a ?? '').slice(0, 600) })).filter((t) => t.q && t.a)
    : [];
  // 공개 끄면 최근 질문 목록에 올리지 않는다. 이어지는 질문도 올리지 않는다:
  // 앞 대화(history)는 브라우저가 보내는 값이라 꾸며낸 맥락으로 틀린 답을 만들어 공개 목록에 올릴 수 있으므로
  const isPublic = body.public !== false && !history.length;
  const qk = await questionKey(question);
  const ip = await clientKey(request, env);
  const meta = async (cached: boolean, cachedAt?: string) => ({ askedCount: Math.max(1, await askedCount(env, qk, since90).catch(() => 1)), category: categoryOf(question), cached, cachedAt });

  // 같은 질문 답 재사용: 같은 날·같은 질문 자료 버전·이어지는 질문이 아닐 때 (AI를 부르지 않아 0원, 횟수 제한에도 안 셈)
  //   👎가 3개 넘게 쌓인(👍보다 많은) 질문은 재사용하지 않고 새로 답한다
  const dataVer = await indexVersion(env);
  const key = cacheUrl(kstDay, dataVer, qk);
  const v = (await votesFor(env, [qk], since90).catch(() => new Map())).get(qk) ?? { ups: 0, downs: 0 };
  const disputed = v.downs >= 3 && v.downs > v.ups;
  if (!history.length && !disputed) {
    const hit = await answerCache()?.match(key).catch(() => undefined);
    if (hit) {
      const c = await hit.json() as Result;
      const id = crypto.randomUUID();
      await logAsk(env, { id, qk, at, day: kstDay, month, ip, isPublic, cached: true, data: isPublic ? logData(question, c, 0) : null }).catch(() => {});
      return json({ ok: true, id, ...c, ...(await meta(true, c.at)), warn: warnOf(c) });
    }
  }
  // 상한 확인과 기록을 한 번에 (lib/ask-db.ts reserveAsk): 월 비용(기본 3,000원), 같은 IP 1시간 10번, 하루 전체 ASK_DAILY_LIMIT(기본 50)
  const id = crypto.randomUUID();
  const blocked = await reserveAsk(env, { id, qk, at, day: kstDay, month, ip, isPublic }, {
    hourAgo: new Date(now.getTime() - 3600e3).toISOString(), ipHour: 10, daily: Number(env.ASK_DAILY_LIMIT ?? 50), monthUsd: Number(env.ASK_MONTHLY_BUDGET_KRW ?? 3000) / 1400,
  });
  if (blocked === 'month') return json({ ok: false, error: '이번 달 질문 한도가 찼어요. 다음 달에 다시 물어봐 주세요' }, 429);
  if (blocked === 'ip') return json({ ok: false, error: '질문이 너무 많아요. 잠시 뒤에 다시 물어봐 주세요' }, 429);
  if (blocked === 'daily') return json({ ok: false, error: '오늘 질문을 모두 받았어요. 내일 다시 물어봐 주세요' }, 429);

  const index = await loadIndex(env);
  if (!index) return json({ ok: false, error: '질문 자료를 준비 중이에요' }, 503);
  // 중간에 실패해도 이미 쓴 비용은 월 상한 계산에 들어가게 바깥에서 센다
  let costUsd = 0;
  try {
    // 하이브리드: 낱말 검색 + 의미 검색(R2 벡터, lib/ask-vector.ts). 벡터가 없거나 실패하면 낱말 검색만
    const r = await askCore(question, index, ai(env), { model: env.ASK_MODEL ?? 'gpt-5.4-mini', history, vector: r2Vector(env), onCost: (usd) => { costUsd += usd; } });
    const result: Result = { answer: r.answer, sources: r.sources, unverified: r.unverified, dataAt: index.generatedAt ?? null, events: r.events ?? [], notFound: Boolean(r.notFound), at };
    await Promise.all([
      finishAsk(env, id, costUsd, isPublic ? logData(question, result, costUsd) : null),
      // 그날만 재사용 (이어지는 질문·찾지 못한 답은 저장 안 함)
      history.length || result.notFound ? Promise.resolve() : answerCache()?.put(key, new Response(JSON.stringify(result), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=86400' } })),
    ]).catch(() => {});
    return json({ ok: true, id, ...result, ...(await meta(false)), warn: warnOf(result), vectorHits: r.stats.vectorHits ?? 0 });
  } catch {
    if (costUsd > 0) await finishAsk(env, id, costUsd, null).catch(() => {});
    return json({ ok: false, error: '답을 만들지 못했어요. 잠시 뒤에 다시 시도해 주세요' }, 502);
  }
};
