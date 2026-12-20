// 브라우저 쪽 화면 글자: Base.astro가 <script id="ui-dict">에 넣어 준 문구를 읽는다 (없는 키는 키 그대로)
import type { UiKey } from '../i18n/ko';

let dict: Record<string, string> | null = null;
const load = () => (dict ??= JSON.parse(document.getElementById('ui-dict')?.textContent || '{}') as Record<string, string>);

export function t(key: UiKey, vars?: Record<string, string | number>): string {
  let s = load()[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
/** 한국어 멤버 이름 → 고른 언어 표기 */
export const member = (name: string) => load()[`m.${name}`] ?? name;
/** 일정 종류 이름 */
export const kindLabel = (k: string) => load()[`kind.${k}`] ?? k;
/** 날짜 형식에 쓰는 언어 (<html lang>) */
export const LOCALE = () => document.documentElement.lang || 'ko';
export const isKo = () => LOCALE() === 'ko';
