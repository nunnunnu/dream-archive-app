import assert from 'node:assert/strict';
import test from 'node:test';
import { AiHttpError, aiStats, callAi, geminiSlot, retryAfterMs } from './ai-provider.ts';

const openAiResponse = (text: string) => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 10, output_tokens: 2 } });

test('Groq 성공이면 OpenAI를 호출하지 않는다', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 4, completion_tokens: 2 } });
  }) as typeof fetch;
  try {
    const r = await callAi({ GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' }, { instructions: 'x', input: 'y', schema: { name: 't', schema: { type: 'object' } } });
    assert.equal(r.provider, 'groq');
    assert.equal(r.usage.costUsd, 0);
    assert.equal(urls.length, 1);
  } finally { globalThis.fetch = original; }
});

test('Groq 429면 OpenAI 예비 모델을 호출한다', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => ++calls === 1
    ? new Response('limit', { status: 429 })
    : Response.json(openAiResponse('답'))) as typeof fetch;
  try {
    const r = await callAi({ GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' }, { instructions: 'x', input: 'y' });
    assert.equal(r.provider, 'openai');
    assert.equal(calls, 2);
  } finally { globalThis.fetch = original; }
});

test('Groq 키 오류에서는 유료 fallback을 호출하지 않는다', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response('bad key', { status: 401 }); }) as typeof fetch;
  try {
    await assert.rejects(() => callAi({ GROQ_API_KEY: 'bad', OPENAI_API_KEY: 'o' }, { instructions: 'x', input: 'y' }), (e) => e instanceof AiHttpError && e.status === 401);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});

test('Groq 하루 한도(TPD)에 걸린 모델은 풀릴 때까지 부르지 않고 바로 예비로', async () => {
  assert.equal(retryAfterMs('Please try again in 7m2.496s.'), 422_496);
  assert.equal(retryAfterMs('try again in 1h2m3s'), 3_723_000);
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return String(url).includes('groq')
      ? new Response('Rate limit reached on tokens per day (TPD): Limit 200000. Please try again in 7m2s.', { status: 429 })
      : Response.json(openAiResponse('답'));
  }) as typeof fetch;
  try {
    const req = { instructions: 'x', input: 'y', primaryModel: 'tpd-test-model' };
    await callAi({ GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' }, req);
    await callAi({ GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' }, req);
    assert.equal(urls.filter((u) => u.includes('groq')).length, 1);
    assert.equal(urls.filter((u) => u.includes('api.openai.com')).length, 2);
  } finally { globalThis.fetch = original; }
});

test('Groq가 막히면 Gemini(무료)로, Gemini도 분당 한도면 OpenAI로, 그 뒤엔 Gemini를 잠시 건너뛴다', async () => {
  const original = globalThis.fetch;
  const hits: string[] = [];
  let geminiCalls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('groq')) { hits.push('groq'); return new Response('limit', { status: 429 }); }
    if (u.includes('generativelanguage')) {
      hits.push('gemini');
      geminiCalls++;
      return geminiCalls === 1
        ? Response.json({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 3 } })
        : new Response('{"error":{"code":429,"details":[{"retryDelay":"30s"}]}}', { status: 429 });
    }
    hits.push('openai');
    return Response.json(openAiResponse('{"ok":true}'));
  }) as typeof fetch;
  try {
    const env = { GROQ_API_KEY: 'g', GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'o' };
    const req = { instructions: 'x', input: 'y', schema: { name: 't', schema: { type: 'object' } }, primaryModel: 'gemini-chain-test' };
    const a = await callAi(env, req);
    assert.equal(a.provider, 'gemini');
    assert.equal(a.usage.costUsd, 0);
    const b = await callAi(env, req);
    assert.equal(b.provider, 'openai');
    const c = await callAi(env, req); // Gemini는 30초 동안 건너뛴다
    assert.equal(c.provider, 'openai');
    assert.equal(hits.filter((h) => h === 'gemini').length, 2);
  } finally { globalThis.fetch = original; }
});

test('Gemini 분당 한도: 1분에 14번까지 바로, 그다음은 자리가 날 때까지 기다리고, 20초 넘게 기다려야 하면 건너뛴다', async () => {
  let t = Date.now() + 10 * 864e5; // 다른 테스트가 남긴 호출 기록(지금 시각)과 겹치지 않게 먼 미래
  const slept: number[] = [];
  const now = () => t;
  const sleep = async (ms: number) => { slept.push(ms); t += ms; };
  for (let i = 0; i < 14; i++) { assert.equal(await geminiSlot(now, sleep), true); t += 3_000; } // 3초 간격으로 14번 (42초)
  // 15번째: 가장 오래된 호출이 1분 지나려면 18초 남짓 → 기다렸다 보냄
  assert.equal(await geminiSlot(now, sleep), true);
  assert.ok(slept.length === 1 && slept[0] > 17_000 && slept[0] < 19_000);
  // 한꺼번에 몰리면(같은 순간 14번 더) 20초 넘게 기다려야 해서 건너뜀
  t += 61_000;
  for (let i = 0; i < 14; i++) assert.equal(await geminiSlot(now, sleep), true);
  assert.equal(await geminiSlot(now, sleep), false);
});

test('Groq·Gemini가 막히면 Workers AI(무료)로, 이미지 요청은 Workers AI를 건너뛰고 OpenAI로', async () => {
  const original = globalThis.fetch;
  const hits: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes('groq')) { hits.push('groq'); return new Response('limit', { status: 429 }); }
    if (u.includes('generativelanguage')) { hits.push('gemini'); return new Response('{"error":{"code":503}}', { status: 503 }); }
    if (u.includes('/ai/v1/chat/completions')) {
      hits.push('workers-ai');
      const body = JSON.parse(String(init?.body));
      assert.equal(body.chat_template_kwargs.enable_thinking, false);
      return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1600, completion_tokens: 200 } });
    }
    hits.push('openai');
    return Response.json(openAiResponse('{"ok":true}'));
  }) as typeof fetch;
  try {
    const env = { GROQ_API_KEY: 'g', GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'o', CLOUDFLARE_API_TOKEN: 'c', CLOUDFLARE_ACCOUNT_ID: 'a' };
    const req = { instructions: 'x', input: 'y', schema: { name: 't', schema: { type: 'object' } }, primaryModel: 'workers-chain-test' };
    const a = await callAi(env, req);
    assert.equal(a.provider, 'workers-ai');
    assert.equal(a.usage.costUsd, 0);
    const b = await callAi(env, { ...req, images: ['data:image/png;base64,AAAA'] });
    assert.equal(b.provider, 'openai');
    const c = await callAi({ ...env, WORKERS_AI: 'off' }, req);
    assert.equal(c.provider, 'openai');
    assert.equal(hits.filter((h) => h === 'workers-ai').length, 1);
  } finally { globalThis.fetch = original; }
});

// 잔액 없음 상태는 10분 동안 남으니 이 파일 맨 끝에 둔다
test('OpenAI 잔액 없음이면 그 뒤로는 OpenAI를 부르지 않고 바로 실패하고, 시도는 실패도 센다', async () => {
  const original = globalThis.fetch;
  let openaiCalls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (String(url).includes('groq')) return new Response('limit', { status: 429 });
    openaiCalls++;
    return new Response('{"error":{"message":"You have no credits remaining.","type":"insufficient_quota"}}', { status: 429 });
  }) as typeof fetch;
  try {
    const before = aiStats.attempts;
    for (let i = 0; i < 3; i++) await assert.rejects(callAi({ GROQ_API_KEY: 'g', OPENAI_API_KEY: 'o' }, { instructions: 'x', input: 'y', primaryModel: 'quota-test-model' }), AiHttpError);
    assert.equal(openaiCalls, 1);
    assert.equal(aiStats.attempts - before, 3);
  } finally { globalThis.fetch = original; }
});

test('Gemini 키 오류여도 남은 무료 모델(Workers AI)은 해 본다, 유료로는 안 넘긴다', async () => {
  const original = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    if (String(url).includes('generativelanguage')) return new Response('forbidden', { status: 403 });
    return new Response('down', { status: 503 });
  }) as typeof fetch;
  try {
    await assert.rejects(() => callAi({ GEMINI_API_KEY: 'g', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a', OPENAI_API_KEY: 'o' }, { instructions: 'x', input: 'y' }));
    assert.ok(urls.some((u) => u.includes('cloudflare.com')), 'Workers AI를 불러야 함');
    assert.ok(!urls.some((u) => u.includes('openai.com')), 'OpenAI는 부르지 않아야 함');
  } finally { globalThis.fetch = original; }
});
