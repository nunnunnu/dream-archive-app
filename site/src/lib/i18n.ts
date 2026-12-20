// 사이트 다국어: 언어 고르기(쿠키 lang → 브라우저 언어) · 데이터 글 바꾸기(수집기가 만든 사전 i18n/<lang>.json)
// 원문은 요소의 data-alt 로 남겨 말풍선(scripts/ko-tip.ts)으로 보여 준다. 한국어 화면의 외국어 제목은 반대로 titleKo(번역)가 말풍선.
export const LANGS = ['ko', 'en', 'ja', 'zh-Hans', 'zh-Hant', 'id'] as const;
export type Lang = typeof LANGS[number];
export const LANG_LABEL: Record<Lang, string> = { ko: '한국어', en: 'English', ja: '日本語', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文', id: 'Bahasa Indonesia' };
/** <html lang> 값 */
export const HTML_LANG: Record<Lang, string> = { ko: 'ko', en: 'en', ja: 'ja', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW', id: 'id' };
/** 말풍선 머리말: 한국어는 "번역"(외국어 제목의 한국어 번역), 나머지는 "원문" */
export const ALT_LABEL: Record<Lang, string> = { ko: '번역', en: 'Original', ja: '原文', 'zh-Hans': '原文', 'zh-Hant': '原文', id: 'Asli' };
export const LANG_COOKIE = 'lang';

const isLang = (x: string | undefined): x is Lang => Boolean(x) && (LANGS as readonly string[]).includes(x!);

/** 브라우저 언어(Accept-Language) → 지원하는 언어. 모르는 언어는 영어, 아무 값도 없으면 한국어 */
export function fromAcceptLanguage(header: string | null): Lang {
  if (!header) return 'ko';
  const prefs = header.split(',').map((p) => {
    const [tag, ...rest] = p.trim().split(';');
    const q = Number(rest.find((r) => r.trim().startsWith('q='))?.split('=')[1] ?? 1);
    return { tag: tag.toLowerCase(), q: Number.isFinite(q) ? q : 0 };
  }).filter((p) => p.tag && p.q > 0).sort((a, b) => b.q - a.q);
  for (const { tag } of prefs) {
    if (tag.startsWith('ko')) return 'ko';
    if (tag.startsWith('ja')) return 'ja';
    if (/^zh-(tw|hk|mo|hant)/.test(tag)) return 'zh-Hant';
    if (tag.startsWith('zh')) return 'zh-Hans';
    if (tag.startsWith('id') || tag.startsWith('in') || tag.startsWith('ms')) return 'id';
    if (tag.startsWith('en')) return 'en';
  }
  return prefs.length ? 'en' : 'ko';
}

export function pickLang(request: Request): Lang {
  const cookie = /(?:^|;\s*)lang=([^;]+)/.exec(request.headers.get('cookie') ?? '')?.[1];
  const c = cookie ? decodeURIComponent(cookie) : undefined;
  return isLang(c) ? c : fromAcceptLanguage(request.headers.get('accept-language'));
}

/** 번역하는 화면용 파일 (collector/lib/i18n.ts DISPLAY_FILE 과 같게) */
export const isDisplayPath = (path: string) => /^(events|feed|eras|series|members|discography)(\.json$|\/)/.test(path);
const KEYS = ['title', 'step', 'sub', 'subtitle', 'name'] as const;

/**
 * 사전으로 글을 바꾼 사본. 바꾼 글은 원문을 <키>Alt 로 남긴다 (말풍선용).
 * 한국어 사용자용 번역(titleKo·subKo)은 다른 언어 화면에서 쓰지 않으니 지운다.
 */
export function localize<T>(value: T, dict: Record<string, string>): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === 'titleKo' || k === 'subKo') continue;
      out[k] = typeof x === 'string' ? x : walk(x);
    }
    for (const k of KEYS) {
      const s = out[k];
      if (typeof s !== 'string') continue;
      // 멤버 문서의 name 은 일정·영상의 members 목록(한국어 이름)과 맞춰 보는 열쇠라 바꾸지 않는다
      if (k === 'name' && 'slug' in out) continue;
      const t = dict[s];
      if (t && t !== s) { out[k] = t; out[`${k}Alt`] = s; }
    }
    return out;
  };
  return walk(value) as T;
}
