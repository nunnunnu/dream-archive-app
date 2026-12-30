/** 무료 모델 먼저: Groq → Gemini(무료 요금제) → Cloudflare Workers AI(하루 1만 뉴런 무료) → OpenAI(유료, 마지막 예비). 앞이 한도·장애로 막히면 다음으로 넘긴다. */
export interface AiEnv {
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  GROQ_SMALL_MODEL?: string;
  GROQ_RERANK_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_FALLBACK_MODEL?: string;
  /** Google AI Studio 키 (무료 요금제). 없으면 건너뛴다 */
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  /** Cloudflare Workers AI (토큰에 Workers AI 권한 필요). WORKERS_AI=off 면 건너뛴다 */
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  WORKERS_AI?: string;
  WORKERS_AI_MODEL?: string;
}

export interface AiRequest {
  instructions: string;
  input: string;
  schema?: { name: string; schema: object };
  images?: string[];
  effort?: 'minimal' | 'low' | 'medium' | 'high';
  maxOutputTokens?: number;
  fallbackModel?: string;
  primaryModel?: string;
}

export interface AiResult {
  value: string;
  usage: { input: number; output: number; costUsd: number };
  provider: 'groq' | 'gemini' | 'workers-ai' | 'openai';
  model: string;
}

const GROQ_MODEL = 'qwen/qwen3.8-27b';
const OPENAI_MODEL = 'gpt-5.4-mini';
/**
 * OpenAI가 없앤 모델 → 대신 쓸 모델 (2026-12 gpt-5-mini·gpt-5-nano 지원 종료, 부르면 model_not_found).
 * 코드의 'gpt-5-nano'는 "Groq 작은 모델로 먼저" 표시로도 쓰여서(llm.ts callModel, api/ask.ts) 이름은 두고 OpenAI로 보낼 때만 바꾼다.
 * env(OPENAI_FALLBACK_MODEL 등)에 옛 이름이 남아 있어도 여기서 바뀐다
 */
const RETIRED: Record<string, string> = { 'gpt-5-mini': 'gpt-5.4-mini', 'gpt-5-nano': 'gpt-5.4-nano' };
export const openaiModel = (model: string) => RETIRED[model] ?? model;
const PRICES: Record<string, { input: number; output: number }> = {
  'gpt-5.4-nano': { input: 0.2, output: 1.25 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5 },
};

/** 이 실행(프로세스)에서 AI를 부른 횟수. 실패도 센다 (Budget 실행당 상한이 실패한 호출 때문에 끝없이 돌지 않게) */
export const aiStats = { attempts: 0 };
// OpenAI 잔액 없음(insufficient_quota)이면 10분 동안은 부르지 않고 바로 실패 (충전 뒤에는 저절로 다시 부른다)
let openaiOutUntil = 0;
export const openaiQuotaOut = () => Date.now() < openaiOutUntil;
// Groq 하루 토큰 한도(TPD)에 걸린 모델은 알려 준 시각까지 건너뛰고 바로 예비로
const groqOutUntil = new Map<string, number>();
/** "Please try again in 1h2m3.5s" → 밀리초 */
export const retryAfterMs = (text: string) => {
  const m = text.match(/try again in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
  return m ? ((Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0)) * 60 + Number(m[3] ?? 0)) * 1000 : 0;
};

// Gemini 무료 한도(분당·하루)에 걸리면 알려 준 시각까지 건너뛴다
let geminiOutUntil = 0;
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
// 무료 요금제 분당 한도 (AI Studio 기준 3.5 Flash-Lite 15회/분, 하루 500회). 한도에 닿으면 자리가 날 때까지 조금 기다린다
const GEMINI_RPM = 14;
const GEMINI_MAX_WAIT_MS = 20_000;
const geminiCalls: number[] = [];
/** 분당 한도 안에서 보낼 자리를 잡는다. 너무 오래 기다려야 하면 false (다음 모델로) */
export async function geminiSlot(now = () => Date.now(), sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): Promise<boolean> {
  for (;;) {
    const t = now();
    while (geminiCalls.length && geminiCalls[0] <= t - 60_000) geminiCalls.shift();
    if (geminiCalls.length < GEMINI_RPM) { geminiCalls.push(t); return true; }
    const wait = geminiCalls[0] + 60_000 - t + 50;
    if (wait > GEMINI_MAX_WAIT_MS) return false;
    await sleep(wait);
  }
}

// Workers AI: 무료는 하루 1만 뉴런(UTC 0시 초기화). glm-4.7-flash 생각 끄면 한 번에 실제 약 33뉴런
// (2026-11-29 측정: 7번 233뉴런. 가격표로 어림한 값의 약 2배라 어림에 2를 곱한다).
// 수집은 하루 66번쯤이라 실행 한 번에 150뉴런(4~5번)까지만 → 하루 최대 약 1만. 한도 오류가 오면 다음 UTC 0시까지 건너뛴다
const WORKERS_AI_MODEL = '@cf/zai-org/glm-4.7-flash';
const WORKERS_AI_PRICE: Record<string, [number, number]> = { '@cf/zai-org/glm-4.7-flash': [0.0605, 0.4] };
const WORKERS_AI_RUN_NEURONS = 150;
export const workersAiStats = { neurons: 0 };
let workersAiOutUntil = 0;
const nextUtcMidnight = () => { const d = new Date(); d.setUTCHours(24, 0, 0, 0); return d.getTime(); };

export class AiHttpError extends Error {
  constructor(public provider: 'groq' | 'gemini' | 'workers-ai' | 'openai', public status: number, message: string) {
    super(message);
  }
}

const clean = (t: string) => t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '');
// 413: 요청 하나가 Groq 무료 등급의 분당 토큰 한도보다 큼 → 기다려도 안 되니 다음으로
const retryable = (e: unknown) => !(e instanceof AiHttpError) || e.status === 408 || e.status === 409 || e.status === 413 || e.status === 429 || e.status >= 500;
const maxPrice = () => Object.values(PRICES).reduce((a, p) => ({ input: Math.max(a.input, p.input), output: Math.max(a.output, p.output) }), { input: 0, output: 0 });
/** 달러 비용. batch: OpenAI Batch API는 절반 값 */
export const usageCost = (model: string, input: number, output: number, cached = 0, batch = false) => {
  // 가격표에 없는 모델(env로 바꾼 예비 모델 등)을 0원으로 세면 월 상한이 꺼진다 → 가격표에서 가장 비싼 값으로 넉넉히 센다
  const p = PRICES[openaiModel(model)] ?? (/^(gpt-|o\d)/.test(model) ? maxPrice() : { input: 0, output: 0 });
  return ((input - cached) * p.input + cached * p.input * 0.1 + output * p.output) / 1_000_000 * (batch ? 0.5 : 1);
};

async function groq(env: AiEnv, req: AiRequest): Promise<AiResult> {
  const model = req.primaryModel ?? env.GROQ_MODEL ?? GROQ_MODEL;
  if ((groqOutUntil.get(model) ?? 0) > Date.now()) throw new AiHttpError('groq', 429, `Groq ${model} 하루 한도 초과 (풀릴 때까지 건너뜀)`);
  const userContent: unknown = req.images?.length
    ? [{ type: 'text', text: clean(req.input) }, ...req.images.map((url) => ({ type: 'image_url', image_url: { url } }))]
    : clean(req.input);
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { authorization: `Bearer ${env.GROQ_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: clean(req.instructions) }, { role: 'user', content: userContent }],
      max_completion_tokens: req.maxOutputTokens ?? 8000,
      ...(model.startsWith('qwen/')
        ? (req.effort === 'low' || req.effort === 'minimal' ? { reasoning_effort: 'none' } : { reasoning_effort: req.effort })
        : { reasoning_effort: req.effort === 'high' ? 'high' : req.effort === 'medium' ? 'medium' : 'low' }),
      ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } } } : {}),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 429 && /tokens per day|requests per day|\(TPD\)|\(RPD\)/i.test(text)) groqOutUntil.set(model, Date.now() + Math.max(retryAfterMs(text), 60_000));
    throw new AiHttpError('groq', res.status, `Groq 요청 실패 ${res.status}: ${text.slice(0, 240)}`);
  }
  const body = await res.json() as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const value = body.choices?.[0]?.message?.content ?? '';
  if (!value.trim()) throw new Error('Groq 응답이 비었어요');
  if (req.schema) JSON.parse(value);
  return { value, usage: { input: body.usage?.prompt_tokens ?? 0, output: body.usage?.completion_tokens ?? 0, costUsd: 0 }, provider: 'groq', model };
}

/** Gemini (Google AI Studio 무료 요금제): 정해진 모양(JSON 스키마)으로 답하게 한다. 이미지는 data URL 을 inlineData 로 */
async function gemini(env: AiEnv, req: AiRequest): Promise<AiResult> {
  const model = env.GEMINI_MODEL ?? GEMINI_MODEL;
  if (Date.now() < geminiOutUntil) throw new AiHttpError('gemini', 429, 'Gemini 무료 한도 초과 (풀릴 때까지 건너뜀)');
  if (!(await geminiSlot())) throw new AiHttpError('gemini', 429, 'Gemini 분당 한도라 이번엔 건너뜀');
  const parts: unknown[] = [{ text: clean(req.input) }];
  for (const url of req.images ?? []) {
    const m = url.match(/^data:([^;]+);base64,(.+)$/);
    if (m) parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { 'x-goog-api-key': env.GEMINI_API_KEY ?? '', 'content-type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: clean(req.instructions) }] },
      contents: [{ role: 'user', parts }],
      generationConfig: { maxOutputTokens: req.maxOutputTokens ?? 8000, ...(req.schema ? { responseMimeType: 'application/json', responseJsonSchema: req.schema.schema } : {}) },
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 429) {
      // 하루 한도면 다음 날(태평양 0시 ≈ 한국 17시)까지, 분당이면 알려 준 만큼(없으면 1분)
      const daily = /PerDay|per day/i.test(text);
      const retry = Number(text.match(/"retryDelay":\s*"(\d+)s"/)?.[1] ?? 0) * 1000;
      geminiOutUntil = Date.now() + (daily ? Math.max(retry, 3600_000) : Math.max(retry, 60_000));
    }
    throw new AiHttpError('gemini', res.status, `Gemini 요청 실패 ${res.status}: ${text.slice(0, 240)}`);
  }
  const body = await res.json() as { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[]; usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number } };
  const c = body.candidates?.[0];
  if (c?.finishReason === 'MAX_TOKENS') throw new Error('Gemini 응답이 잘림');
  const value = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');
  if (!value.trim()) throw new Error('Gemini 응답이 비었어요');
  if (req.schema) JSON.parse(value);
  return { value, usage: { input: body.usageMetadata?.promptTokenCount ?? 0, output: body.usageMetadata?.candidatesTokenCount ?? 0, costUsd: 0 }, provider: 'gemini', model };
}

/** Cloudflare Workers AI (OpenAI 꼴 chat/completions). 글만 받는 모델이라 이미지 요청은 건너뛴다 */
async function workersAi(env: AiEnv, req: AiRequest): Promise<AiResult> {
  const model = env.WORKERS_AI_MODEL ?? WORKERS_AI_MODEL;
  if (req.images?.length) throw new AiHttpError('workers-ai', 400, 'Workers AI 모델은 이미지를 못 읽어서 건너뜀');
  if (Date.now() < workersAiOutUntil) throw new AiHttpError('workers-ai', 429, 'Workers AI 오늘 무료 한도 초과 (풀릴 때까지 건너뜀)');
  if (workersAiStats.neurons >= WORKERS_AI_RUN_NEURONS) throw new AiHttpError('workers-ai', 429, 'Workers AI 이번 실행 몫을 다 써서 건너뜀');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/v1/chat/completions`, {
    method: 'POST', signal: AbortSignal.timeout(120_000),
    headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: clean(req.instructions) }, { role: 'user', content: clean(req.input) }],
      max_tokens: req.maxOutputTokens ?? 8000,
      // 생각을 켜면 출력이 10배 넘게 늘고(뉴런도) 40초 넘게 걸린다
      chat_template_kwargs: { enable_thinking: false },
      ...(req.schema ? { response_format: { type: 'json_schema', json_schema: { name: req.schema.name, strict: true, schema: req.schema.schema } } } : {}),
    }),
  });
  if (!res.ok) {
    const text = await res.text();
    // 무료 하루 몫을 다 쓰면 429 또는 오류 코드 4006
    if (res.status === 429 || /4006|daily free allocation|neurons/i.test(text)) workersAiOutUntil = nextUtcMidnight();
    throw new AiHttpError('workers-ai', res.status === 400 && /4006/.test(text) ? 429 : res.status, `Workers AI 요청 실패 ${res.status}: ${text.slice(0, 240)}`);
  }
  const body = await res.json() as { choices?: { message?: { content?: string }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const input = body.usage?.prompt_tokens ?? 0, output = body.usage?.completion_tokens ?? 0;
  const [pi, po] = WORKERS_AI_PRICE[model] ?? [0.5, 3];
  workersAiStats.neurons += 2 * ((input * pi + output * po) / 1e6) / 0.000011;
  const c = body.choices?.[0];
  if (c?.finish_reason === 'length') throw new Error('Workers AI 응답이 잘림');
  const value = c?.message?.content ?? '';
  if (!value.trim()) throw new Error('Workers AI 응답이 비었어요');
  if (req.schema) JSON.parse(value);
  return { value, usage: { input, output, costUsd: 0 }, provider: 'workers-ai', model };
}

/** OpenAI Responses API 요청 본문 (바로 부를 때와 Batch 줄에 똑같이 쓴다) */
export function openaiBody(model: string, req: AiRequest) {
  const userContent: unknown = req.images?.length
    ? [{ type: 'input_text', text: clean(req.input) }, ...req.images.map((image_url) => ({ type: 'input_image', image_url, detail: 'high' }))]
    : clean(req.input);
  return {
    model: openaiModel(model), reasoning: { effort: req.effort ?? 'low' }, max_output_tokens: req.maxOutputTokens ?? 8000,
    input: [{ role: 'system', content: clean(req.instructions) }, { role: 'user', content: userContent }],
    ...(req.schema ? { text: { format: { type: 'json_schema', name: req.schema.name, schema: req.schema.schema, strict: true } } } : {}),
  };
}

type OpenAiResponseBody = { status?: string; incomplete_details?: { reason?: string }; output?: { type: string; content?: { type: string; text?: string }[] }[]; usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } } };
/** Responses API 응답 → 글과 사용량 (잘렸거나 JSON이 깨졌으면 오류) */
export function readOpenAiResponse(model: string, body: OpenAiResponseBody, req: Pick<AiRequest, 'schema'>, batch = false): AiResult {
  if (body.status === 'incomplete') throw new Error(`OpenAI 응답이 잘림: ${body.incomplete_details?.reason}`);
  const value = (body.output ?? []).filter((x) => x.type === 'message').flatMap((x) => x.content ?? []).filter((x) => x.type === 'output_text').map((x) => x.text ?? '').join('');
  if (req.schema) JSON.parse(value);
  const input = body.usage?.input_tokens ?? 0, output = body.usage?.output_tokens ?? 0;
  return { value, usage: { input, output, costUsd: usageCost(model, input, output, body.usage?.input_tokens_details?.cached_tokens ?? 0, batch) }, provider: 'openai', model };
}

async function openai(env: AiEnv, req: AiRequest): Promise<AiResult> {
  const model = openaiModel(req.fallbackModel ?? env.OPENAI_FALLBACK_MODEL ?? OPENAI_MODEL);
  if (openaiQuotaOut()) throw new AiHttpError('openai', 429, 'OpenAI 잔액 없음 (충전 전까지 부르지 않음)');
  const res = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', signal: AbortSignal.timeout(180_000),
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify(openaiBody(model, req)),
  });
  if (!res.ok) {
    const text = await res.text();
    if (res.status === 429 && /insufficient_quota|no credits remaining/i.test(text)) {
      if (!openaiQuotaOut()) console.warn('OpenAI 잔액이 없어요. 10분 동안 OpenAI를 부르지 않아요 (https://platform.openai.com/settings/organization/billing/)');
      openaiOutUntil = Date.now() + 10 * 60_000;
    }
    throw new AiHttpError('openai', res.status, `OpenAI 요청 실패 ${res.status}: ${text.slice(0, 240)}`);
  }
  return readOpenAiResponse(model, await res.json() as OpenAiResponseBody, req);
}

const useWorkersAi = (env: AiEnv) => Boolean(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID && env.WORKERS_AI !== 'off');

export async function callAi(env: AiEnv, req: AiRequest): Promise<AiResult> {
  aiStats.attempts++;
  const why: string[] = [];
  // 무료 모델이 키·형식 오류(401·403·400 등)로 실패하면 남은 무료 모델은 해 보되 유료 OpenAI로는 넘기지 않는다
  // (키 하나가 깨졌다고 모든 호출이 조용히 유료로 바뀌어 상한까지 쓰는 일을 막는다)
  let configError: unknown = null;
  if (env.GROQ_API_KEY) {
    try {
      return await groq(env, req);
    } catch (e) {
      if (!retryable(e)) configError ??= e;
      if (!env.GEMINI_API_KEY && !useWorkersAi(env) && (configError || !env.OPENAI_API_KEY)) throw e;
      if (!(e instanceof Error && e.message.includes('건너뜀'))) why.push(`Groq: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`);
    }
  }
  if (env.GEMINI_API_KEY) {
    try {
      const r = await gemini(env, req);
      if (why.length) console.warn(`Groq 대신 Gemini 사용 (${why.join(' / ')})`);
      return r;
    } catch (e) {
      if (!retryable(e)) configError ??= e;
      if (!useWorkersAi(env) && (configError || !env.OPENAI_API_KEY)) throw e;
      if (!(e instanceof Error && e.message.includes('건너뜀'))) why.push(`Gemini: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`);
    }
  }
  if (useWorkersAi(env)) {
    try {
      const r = await workersAi(env, req);
      if (why.length) console.warn(`Workers AI 사용 (${why.join(' / ')})`);
      return r;
    } catch (e) {
      // 이미지·한도·장애·형식 깨짐이면 OpenAI 로 (앞의 무료 모델이 키·형식 오류였으면 그 오류로 멈춤)
      if (!env.OPENAI_API_KEY) throw e;
      if (configError) throw configError;
      if (!(e instanceof Error && e.message.includes('건너뜀'))) why.push(`Workers AI: ${e instanceof Error ? e.message.slice(0, 120) : String(e)}`);
    }
  }
  if (configError) throw configError;
  if (env.OPENAI_API_KEY) {
    // 잔액이 없으면 예비도 소용없다
    if (openaiQuotaOut()) throw new AiHttpError('openai', 429, `OpenAI 잔액 없음 (충전 전까지 부르지 않음)${why.length ? ` · ${why.join(' / ')}` : ''}`);
    if (why.length) console.warn(`무료 모델이 막혀 OpenAI 예비 모델 사용: ${why.join(' / ')}`);
    return openai(env, req);
  }
  throw new Error(why.length ? why.join(' / ') : 'GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY 중 하나가 필요해요');
}

export const hasAiKey = (env: AiEnv) => Boolean(env.GROQ_API_KEY || env.OPENAI_API_KEY);
export const primaryModel = (env: AiEnv) => env.GROQ_API_KEY ? (env.GROQ_MODEL ?? GROQ_MODEL) : (env.OPENAI_FALLBACK_MODEL ?? OPENAI_MODEL);
