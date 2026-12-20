// 화면 글자 (메뉴·버튼·안내 문구). 한국어(ko.ts)가 기준이고, 다른 언어에 없는 말은 한국어로 보인다.
// 서버: const t = ui(Astro.locals.lang); t('nav.schedule')
// 브라우저: Base의 uiKeys(키 앞부분)로 고른 문구가 <script id="ui-dict">에 들어가고 scripts/t.ts가 읽는다
import type { Lang } from '../lib/i18n';
import { ko, type Dict, type UiKey } from './ko';
import { en } from './en';
import { ja } from './ja';
import { zhHans } from './zh-Hans';
import { zhHant } from './zh-Hant';
import { id } from './id';

export type { UiKey };
const DICTS: Record<Lang, Dict> = { ko, en, ja, 'zh-Hans': zhHans, 'zh-Hant': zhHant, id };

export const fill = (s: string, vars?: Record<string, string | number>) => {
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
};

export function ui(lang: Lang | undefined) {
  const d = DICTS[lang ?? 'ko'] ?? ko;
  return (key: UiKey, vars?: Record<string, string | number>) => fill(d[key] ?? ko[key], vars);
}

/** 멤버 이름 (한국어 이름 → 고른 언어 표기). 모르는 이름은 그대로 */
export function memberName(lang: Lang | undefined, name: string): string {
  const key = `m.${name}` as UiKey;
  return (DICTS[lang ?? 'ko'] ?? ko)[key] ?? ko[key] ?? name;
}

/** 브라우저 스크립트에 넘길 문구: 키 앞부분(prefix)이 맞는 것만 */
export function uiSubset(lang: Lang | undefined, prefixes: readonly string[]): Record<string, string> {
  const d = DICTS[lang ?? 'ko'] ?? ko;
  const out: Record<string, string> = {};
  for (const k of Object.keys(ko) as UiKey[]) if (prefixes.some((p) => k.startsWith(p))) out[k] = d[k] ?? ko[k];
  return out;
}
