/**
 * 사이트 다국어 (영어·일본어·중국어 간체·번체·인도네시아어): 화면에 보이는 글(title·step·sub·subtitle·name)을 언어별 사전으로 번역한다.
 *  - 평소 수집(run.ts): 내보낸 화면용 파일에서 글을 모아 R2 translate/seen.json 에 적고,
 *    언어별 사전(R2 translate/<lang>.json, 원본)을 화면에 보이는 글만 남겨 data/public/i18n/<lang>.json 으로 내보낸다 (publish:site 가 사이트로 올림)
 *  - 하루 한 번 배치(batch.ts → translateBatches): 사전에 없는 글을 OpenAI Batch(절반 값)로 번역 → 다음 날 결과를 사전에 넣는다
 *  - 사이트(site/src/lib/i18n.ts)는 고른 언어의 사전으로 글을 바꿔 보여 주고, 원문은 말풍선으로
 * 한국어 사용자용 외국어 제목 번역(titleKo)은 따로(translate.ts, 바로 무료 모델).
 * 한글·가나·한자가 없는 글(영어 곡명 등)은 번역하지 않는다. 그 언어로 이미 쓰인 글(일본어 제목 → 일본어)도 건너뛴다.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openaiBody, readOpenAiResponse } from './ai-provider.ts';
import { BATCH_MODEL } from './batchConfig.ts';
import type { Budget } from './budget.ts';
import { r2Delete, r2GetText, r2Put } from './r2.ts';
import type { Repo } from './repo.ts';
import { DATA_DIR } from './store.ts';

export const LANGS = ['en', 'ja', 'zh-Hans', 'zh-Hant', 'id'] as const;
export type Lang = typeof LANGS[number];
export const I18N_KEYS = ['title', 'step', 'sub', 'subtitle', 'name'] as const;
/** 번역할 화면용 파일 (site.json·tags.json 같은 설정은 이름 맞추기에 쓰여서 건드리지 않는다) */
export const DISPLAY_FILE = /^(events|feed|eras|series|members|discography)(\.json$|\/)/;
const LANG_NAME: Record<Lang, string> = { en: '영어', ja: '일본어', 'zh-Hans': '중국어 간체', 'zh-Hant': '중국어 번체(대만)', id: '인도네시아어' };
// 한국어 → 그 언어 표기 (멤버·그룹·팬덤). 모델이 이름을 지어내거나 다른 그룹 멤버로 바꾸지 않게 그대로 준다
const MEMBERS: Record<Lang, string> = {
  en: '마크=Mark, 런쥔=Renjun, 제노=Jeno, 해찬=Haechan, 재민=Jaemin, 천러=Chenle, 지성=Jisung, 엔시티 드림=NCT DREAM, 시즈니=NCTzen',
  ja: '마크=マーク, 런쥔=ロンジュン, 제노=ジェノ, 해찬=ヘチャン, 재민=ジェミン, 천러=チョンロ, 지성=チソン, 엔시티 드림=NCT DREAM, 시즈니=シズニ',
  'zh-Hans': '마크=马克(Mark), 런쥔=黄仁俊, 제노=李帝努, 해찬=李东赫, 재민=罗渽民, 천러=钟辰乐, 지성=朴志晟, 엔시티 드림=NCT DREAM, 시즈니=NCTzen',
  'zh-Hant': '마크=馬克(Mark), 런쥔=黃仁俊, 제노=李帝努, 해찬=李東赫, 재민=羅渽民, 천러=鍾辰樂, 지성=朴志晟, 엔시티 드림=NCT DREAM, 시즈니=NCTzen',
  id: '마크=Mark, 런쥔=Renjun, 제노=Jeno, 해찬=Haechan, 재민=Jaemin, 천러=Chenle, 지성=Jisung, 엔시티 드림=NCT DREAM, 시즈니=NCTzen',
};

const HANGUL = /[가-힣]/, KANA = /[぀-ヿ]/, HAN = /[㐀-鿿]/;
/** 이 언어로 번역할 글인가 */
export function needs(lang: Lang, s: string): boolean {
  if (!HANGUL.test(s) && !KANA.test(s) && !HAN.test(s)) return false;
  if (lang === 'ja') return HANGUL.test(s) || (!KANA.test(s) && HAN.test(s));
  if (lang === 'zh-Hans' || lang === 'zh-Hant') return HANGUL.test(s) || KANA.test(s) || HAN.test(s);
  return true;
}

/** 내보내는 파일에서 번역할 글을 모은다 */
export function collectStrings(name: string, value: unknown, seen: Set<string>) {
  if (!DISPLAY_FILE.test(name)) return;
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { for (const x of v) walk(x); return; }
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string') { if ((I18N_KEYS as readonly string[]).includes(k) && x.trim() && x.length <= 400 && !/^https?:/.test(x)) seen.add(x); }
      else walk(x);
    }
  };
  walk(value);
}

const r2On = () => Boolean((process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID) && (process.env.CLOUDFLARE_API_TOKEN ?? process.env.CF_API_TOKEN));
const dictKey = (lang: Lang) => `translate/${lang}.json`;
const SEEN_KEY = 'translate/seen.json';
const sha = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);

export async function loadDicts(): Promise<Record<Lang, Record<string, string>>> {
  const out = {} as Record<Lang, Record<string, string>>;
  for (const lang of LANGS) out[lang] = JSON.parse((await r2GetText(dictKey(lang))) ?? '{}');
  return out;
}

/** 평소 수집 끝: 화면에 보이는 글 목록을 R2에 적고, 사전을 화면에 보이는 글만 남겨 data/public/i18n 으로 */
export async function publishI18n(seen: Set<string>): Promise<string> {
  if (!r2On() || !seen.size) return '';
  const list = [...seen].sort();
  const body = JSON.stringify(list);
  const prev = await r2GetText(SEEN_KEY).catch(() => null);
  if (!prev || sha(prev) !== sha(body)) await r2Put(SEEN_KEY, body, 'application/json; charset=utf-8');
  const dicts = await loadDicts();
  mkdirSync(join(DATA_DIR, 'public', 'i18n'), { recursive: true });
  const counts: string[] = [];
  for (const lang of LANGS) {
    const d = dicts[lang];
    const shown: Record<string, string> = {};
    let need = 0;
    for (const s of list) {
      if (d[s]) shown[s] = d[s];
      if (needs(lang, s)) need++;
    }
    writeFileSync(join(DATA_DIR, 'public', 'i18n', `${lang}.json`), JSON.stringify(shown));
    counts.push(`${lang} ${Object.keys(shown).length}/${need}`);
  }
  return `다국어 사전: ${counts.join(' · ')}`;
}

// ── 하루 한 번 배치 ─────────────────────────────────────────────
const JOBS = 'translate/jobs';
/** 원문 목록 (결과를 받을 때 번호 → 원문). 묶음을 만들기 전에 적어 두려고 올린 파일 id로 */
const pendingKey = (fileId: string) => `translate/pending/${fileId}.json`;
const PER_REQUEST = 40;
/** 글 하나 비용 어림 (2026-12 실측: gpt-5-mini low, 40개 한 요청, 배치 값 약 $0.000032 → 넉넉히) */
const PER_ITEM_USD = Number(process.env.I18N_EST_USD ?? 0.00005);
const SCHEMA = { name: 'translations', schema: { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'text'], properties: { i: { type: 'integer' }, text: { type: 'string' } } } } } } };
interface TrJob { id: string; file: string; createdAt: string; count: number }

export function translationRequest(lang: Lang, items: string[]) {
  return {
    instructions: [
      `NCT DREAM(케이팝 그룹) 팬 사이트의 일정·소식·영상 제목을 ${LANG_NAME[lang]}로 옮긴다. 화면에 짧게 보이는 글이다.`,
      `- 그 언어 팬이 쓰는 자연스러운 표기로. 멤버·그룹 이름은 이 표기만 쓴다 (다른 이름을 짓지 않는다): ${MEMBERS[lang]}.`,
      '- 따옴표·괄호 안의 영어 곡명·앨범명(DREAM( )SCAPE 등)과 영어로 적힌 부분, 해시태그의 영어, 이모지, 날짜·숫자는 글자 하나 바꾸지 않고 그대로.',
      '- 한국어 곡명·작품명·프로그램명은 공식 영어(현지) 이름이 있으면 그 이름, 없으면 뜻을 옮긴다 (드림 레시피 → Dream Recipe). 고유명사 철자를 바꾸지 않는다.',
      lang === 'ja' ? '- 이미 일본어인 글은 그대로 돌려준다.' : '- 일본어·중국어로 된 글도 이 언어로 옮긴다.',
      '- 방송사·프로그램은 그 나라에서 통용되는 이름으로 (엠카운트다운 → M Countdown, 음악중심 → Show! Music Core 등).',
      '- 일정 단계("방송", "신청", "당첨 발표", "본인 확인" 등)는 짧은 명사로.',
      '- 설명·요약을 덧붙이지 않는다. 입력 번호(i)마다 하나씩.',
    ].join('\n'),
    input: items.map((t, k) => `[${k}] ${t}`).join('\n'),
    schema: SCHEMA, effort: 'low' as const, maxOutputTokens: 12000,
  };
}

const api = (path: string, init?: RequestInit) => fetch(`https://api.openai.com/v1${path}`, { ...init, headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, ...(init?.headers ?? {}) } });
const ok = async (res: Response, what: string) => { if (!res.ok) throw new Error(`${what} 실패 ${res.status}: ${(await res.text()).slice(0, 200)}`); return res; };

/** 지난 번역 묶음 결과를 사전에 넣고, 사전에 없는 글을 새 묶음으로 보낸다 */
export async function translateBatches(repo: Repo, budget: Budget, now: Date): Promise<string[]> {
  if (!r2On()) return ['다국어 배치: R2 설정 없음'];
  const log: string[] = [];
  const jobs = await repo.getState<TrJob[]>(JOBS, []);
  const keep: TrJob[] = [];
  let dicts: Record<Lang, Record<string, string>> | null = null;
  for (const job of jobs) {
    try {
      const res = await api(`/batches/${job.id}`);
      const b = res.status === 404 ? { status: 'lost' } : await (await ok(res, '번역 배치 확인')).json() as { status: string; output_file_id?: string };
      if (!['completed', 'failed', 'expired', 'cancelled', 'lost'].includes(b.status)) {
        if (now.getTime() - Date.parse(job.createdAt) < 3 * 864e5) { keep.push(job); log.push(`번역 배치 ${job.id}: ${b.status}, 다음 날 다시 확인`); continue; }
        await api(`/batches/${job.id}/cancel`, { method: 'POST' }).catch(() => null);
      }
      const pending = JSON.parse((await r2GetText(pendingKey(job.file))) ?? '{}') as Record<string, { lang: Lang; items: string[] }>;
      dicts ??= await loadDicts();
      let added = 0, failed = 0;
      const lines = b.output_file_id ? (await (await ok(await api(`/files/${b.output_file_id}/content`), '번역 결과 받기')).text()).split('\n').filter(Boolean) : [];
      for (const line of lines) {
        const row = JSON.parse(line) as { custom_id: string; response?: { status_code: number; body: unknown } };
        const p = pending[row.custom_id];
        if (!p) continue;
        try {
          if (row.response?.status_code !== 200) throw new Error(String(row.response?.status_code));
          const r = readOpenAiResponse(BATCH_MODEL, row.response.body as never, { schema: SCHEMA }, true);
          budget.record(r.usage.costUsd);
          for (const it of (JSON.parse(r.value) as { items: { i: number; text: string }[] }).items) {
            const src = p.items[it.i];
            const text = it.text.trim();
            if (src !== undefined && text) { dicts[p.lang][src] = text.slice(0, 500); added++; }
          }
        } catch { failed++; }
      }
      log.push(`번역 배치 ${job.id}: ${b.status} · 글 ${added}개 반영${failed ? ` · 실패 요청 ${failed}개 (다음 묶음에 다시)` : ''}`);
      await r2Delete(pendingKey(job.file)).catch(() => {});
    } catch (err) {
      keep.push(job);
      log.push(`번역 배치 ${job.id}: 확인 실패, 다음 날 다시 (${(err as Error).message.slice(0, 120)})`);
    }
  }
  if (dicts) for (const lang of LANGS) await r2Put(dictKey(lang), JSON.stringify(dicts[lang]), 'application/json; charset=utf-8');
  await repo.putState(JOBS, keep);
  // 아직 결과를 기다리는 묶음이 있으면 새로 보내지 않는다 (같은 글을 두 번 보내지 않게)
  if (keep.length) return log;

  const seen = JSON.parse((await r2GetText(SEEN_KEY)) ?? '[]') as string[];
  dicts ??= await loadDicts();
  const todo: { lang: Lang; s: string }[] = [];
  for (const lang of LANGS) for (const s of seen) if (needs(lang, s) && !dicts[lang][s]) todo.push({ lang, s });
  if (!todo.length) return [...log, '번역 배치: 보낼 것 없음'];
  // 남은 월 상한의 절반까지만 (기사 배치와 나눠 씀)
  const room = Math.max(0, (budget.monthlyLimitUsd - budget.monthCostUsd) * 0.5);
  const max = Math.min(Number(process.env.I18N_BATCH_MAX ?? 60000), Math.floor(room / PER_ITEM_USD));
  const pick = todo.slice(0, max);
  if (!pick.length) return [...log, `번역 배치: 이번 달 AI 상한이 거의 차서 보내지 않음 (${todo.length}개 대기)`];
  const pending: Record<string, { lang: Lang; items: string[] }> = {};
  const lines: string[] = [];
  for (const lang of LANGS) {
    const items = pick.filter((x) => x.lang === lang).map((x) => x.s);
    for (let i = 0; i < items.length; i += PER_REQUEST) {
      const id = `tr:${lang}:${i / PER_REQUEST}`;
      pending[id] = { lang, items: items.slice(i, i + PER_REQUEST) };
      lines.push(JSON.stringify({ custom_id: id, method: 'POST', url: '/v1/responses', body: openaiBody(BATCH_MODEL, translationRequest(lang, pending[id].items)) }));
    }
  }
  const form = new FormData();
  form.append('purpose', 'batch');
  form.append('file', new Blob([lines.join('\n')], { type: 'application/jsonl' }), `translate-${now.toISOString().slice(0, 10)}.jsonl`);
  const file = await (await ok(await api('/files', { method: 'POST', body: form }), '번역 배치 파일 올리기')).json() as { id: string };
  await r2Put(pendingKey(file.id), JSON.stringify(pending), 'application/json; charset=utf-8');
  const batch = await (await ok(await api('/batches', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ input_file_id: file.id, endpoint: '/v1/responses', completion_window: '24h', metadata: { kind: 'translate' } }),
  }), '번역 배치 만들기')).json() as { id: string };
  await repo.putState(JOBS, [{ id: batch.id, file: file.id, createdAt: now.toISOString(), count: lines.length }]);
  return [...log, `번역 배치 보냄 ${batch.id}: 글 ${pick.length}개 · 요청 ${lines.length}개 (${BATCH_MODEL}, 남은 대기 ${todo.length - pick.length}개)`];
}
