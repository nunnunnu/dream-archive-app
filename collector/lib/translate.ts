/**
 * 외국어 제목 번역 (사이트에서 마우스를 올리면 한국어로 보여 줌).
 * 일본어(가나)·중국어(한자 2자 이상 연속)가 들어간 title·sub만 대상. 영어는 곡명·프로그램명이 대부분이라 번역하지 않는다.
 * 내보낼 때(repo.publish) 사전에 있는 번역을 titleKo·subKo로 붙이고, 사전에 없는 제목은 모아 두었다가
 * 실행 끝에 무료 모델로 묶어서 번역해 저장한다 → 다음 실행부터 붙는다 (한 실행 늦게 반영).
 * 상태: app_state 'translate/ko' = { 원문: 번역 } (번역할 게 없으면 '')
 */
import type { Budget } from './budget.ts';
import { callModel, hasLlmKey } from './llm.ts';
import { collectStrings } from './i18n.ts';
import type { Repo } from './repo.ts';

const STATE = 'translate/ko';
const KEYS = ['title', 'sub'] as const;
const PER_CALL = 40;
const PER_RUN = 400;

export const isForeign = (t: string) => /[぀-ヿㇰ-ㇿ]/.test(t) || /[㐀-鿿]{2,}/.test(t);

/** 사전에 있는 번역을 붙인 사본을 돌려준다 (원본은 바꾸지 않음). 사전에 없는 외국어 제목은 missing에 모은다 */
export function attachKo(value: unknown, dict: Record<string, string>, missing: Set<string>): unknown {
  if (Array.isArray(value)) return value.map((v) => attachKo(v, dict, missing));
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = attachKo(v, dict, missing);
  for (const k of KEYS) {
    const t = out[k];
    if (typeof t !== 'string' || !isForeign(t)) continue;
    const ko = dict[t];
    if (ko === undefined) missing.add(t);
    else if (ko) out[`${k}Ko`] = ko;
  }
  return out;
}

export interface Translator { dict: Record<string, string>; missing: Set<string> }

export async function loadTranslator(repo: Repo): Promise<Translator> {
  return { dict: await repo.getState<Record<string, string>>(STATE, {}), missing: new Set() };
}

/** publish만 번역을 붙여 쓰는 repo (나머지는 그대로) */
/** seen: 다국어 사전용으로 화면에 보이는 글을 모은다 (i18n.ts) */
export function translatingRepo<R extends Repo>(repo: R, tr: Translator, seen?: Set<string>): R {
  return new Proxy(repo, {
    get(target, prop) {
      if (prop === 'publish') return (name: string, value: unknown) => {
        if (typeof value === 'string') return target.publish(name, value);
        if (seen) collectStrings(name, value, seen);
        return target.publish(name, attachKo(value, tr.dict, tr.missing));
      };
      const x = Reflect.get(target, prop, target);
      return typeof x === 'function' ? x.bind(target) : x;
    },
  });
}

/** 모아 둔 제목을 번역해 사전에 넣는다 (실행마다 최대 PER_RUN개, 월 상한 안에서) */
export async function translateMissing(repo: Repo, tr: Translator, budget: Budget): Promise<number> {
  const todo = [...tr.missing].filter((t) => tr.dict[t] === undefined).slice(0, PER_RUN);
  if (!todo.length || !hasLlmKey()) return 0;
  let done = 0;
  for (let i = 0; i < todo.length; i += PER_CALL) {
    if (!budget.canSpend()) break;
    const batch = todo.slice(i, i + PER_CALL);
    const r = await callModel({
      effort: 'low',
      instructions: [
        'NCT DREAM 팬 사이트에 보이는 제목에서 일본어·중국어 부분을 한국어로 옮겨, 제목 전체를 한국어로 읽히게 다시 쓴다.',
        '- 일본어·중국어는 곡명·작품명·해시태그까지 모두 뜻을 옮긴다 (예: 「同谋者的默契」 → \'공모자의 묵계\', 热饭浓汤 → 따뜻한 밥 진한 국, 我哋以后一定要再见面喎 → 우리 나중에 꼭 다시 만나자).',
        '- 이미 한국어인 부분, 영어, 이모지, 날짜·숫자, URL은 그대로 둔다.',
        '- 멤버 이름은 한국어로: 마크, 런쥔, 제노, 해찬, 재민, 천러, 지성 (ジェミン=재민, ジェノ=제노, 黄仁俊=런쥔, 钟辰乐=천러). エヌシーティードリーム=엔시티 드림.',
        '- 방송사·지명은 널리 쓰는 표기로 (テレ朝=TV아사히, フジテレビ=후지TV, 上海=상하이). ちゃん은 \'짱\'.',
        '- ko를 빈 문자열로 두는 것은 외국어 부분이 같은 제목 안에 이미 한국어로 적혀 있거나, 영어·한국어 이름을 가나로 적은 것뿐일 때만.',
        '- 설명·요약을 덧붙이지 않는다.',
      ].join('\n'),
      input: batch.map((t, k) => `[${k}] ${t}`).join('\n'),
      schema: { name: 'translations', schema: { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'ko'], properties: { i: { type: 'integer' }, ko: { type: 'string' } } } } } } },
    }).catch((e) => { console.warn(`번역 실패: ${(e as Error).message}`); return null; });
    if (!r) break;
    budget.record(r.usage.costUsd);
    for (const it of (JSON.parse(r.value) as { items: { i: number; ko: string }[] }).items) {
      const src = batch[it.i];
      if (src === undefined) continue;
      const ko = it.ko.trim();
      tr.dict[src] = ko && ko !== src.trim() ? ko.slice(0, 300) : '';
      done++;
    }
  }
  if (done) await repo.putState(STATE, tr.dict);
  return done;
}
