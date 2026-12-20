// 사이트 데이터는 수집기가 Cloudflare R2 버킷(dream-archive-data)의 site/ 에 올린다 (npm run publish:site).
// 사이트는 R2 연결(DATA)로 바로 읽는다: manifest.json(30초 기억)으로 최신 파일 이름(내용 지문)을 찾고, 그 파일은 바뀌지 않으니 오래 캐시한다.
// R2 연결이 없으면 예전처럼 SITE_DATA_URL 주소에서 읽는다. → 수집만 하면 배포 없이 사이트에 반영된다.
interface Manifest { version: string; updatedAt: string; files: Record<string, string> }
import { kvStore } from './kv-d1';
import { applyToFile, EDITS_KEY, isEditablePath, type Edit, type EditsDoc } from './edits';
import { isDisplayPath, localize, type Lang } from './i18n';
type Locals = { runtime?: { env?: { SITE_DATA_URL?: string; DATA?: R2Bucket; DB?: D1Database } }; lang?: Lang };
const SITE_PREFIX = 'site/';
const edge = () => (globalThis as unknown as { caches?: { default: Cache } }).caches?.default;
const cfFetch = (url: string, cacheTtl: number) => fetch(url, { cf: { cacheTtl, cacheEverything: true } } as RequestInit);

let manifestCache: { at: number; base: string; value: Manifest } | null = null;
const parsed = new Map<string, unknown>();

export function dataBase(locals: Locals): string {
  const base = locals.runtime?.env?.SITE_DATA_URL;
  if (!base) throw new Error('SITE_DATA_URL 이 설정되지 않았어요 (site/wrangler.toml [vars])');
  return base.replace(/\/$/, '');
}

export async function manifest(locals: Locals): Promise<Manifest> {
  const r2 = locals.runtime?.env?.DATA;
  if (r2) {
    if (manifestCache && manifestCache.base === 'r2' && Date.now() - manifestCache.at < 30_000) return manifestCache.value;
    const obj = await r2.get(`${SITE_PREFIX}manifest.json`);
    if (!obj) throw new Error('데이터 목록을 읽지 못했어요 (R2 site/manifest.json 없음)');
    const value = (await obj.json()) as Manifest;
    manifestCache = { at: Date.now(), base: 'r2', value };
    return value;
  }
  const base = dataBase(locals);
  if (manifestCache && manifestCache.base === base && Date.now() - manifestCache.at < 30_000) return manifestCache.value;
  const res = await cfFetch(`${base}/manifest.json`, 30);
  if (!res.ok) throw new Error(`데이터 목록을 읽지 못했어요 ${res.status}`);
  const value = (await res.json()) as Manifest;
  manifestCache = { at: Date.now(), base, value };
  return value;
}

/** 원래 이름(events.json, eras/xxx.json)의 최신 파일 응답 (지문 이름이라 오래 캐시) */
export async function fetchPublic(locals: Locals, path: string): Promise<Response | null> {
  const m = await manifest(locals);
  const hashed = m.files[path.normalize('NFC')];
  if (!hashed) return null;
  const r2 = locals.runtime?.env?.DATA;
  if (r2) {
    // 지문 이름 파일은 바뀌지 않는다 → Cloudflare 캐시에 두고 R2 읽기를 줄인다
    const key = `https://site-data.cache/${hashed}`;
    const hit = await edge()?.match(key).catch(() => undefined);
    if (hit) return hit;
    const obj = await r2.get(`${SITE_PREFIX}${hashed}`);
    if (!obj) return null;
    const res = new Response(obj.body, { headers: { 'content-type': obj.httpMetadata?.contentType ?? 'application/json; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable' } });
    await edge()?.put(key, res.clone()).catch(() => {});
    return res;
  }
  const res = await cfFetch(`${dataBase(locals)}/${hashed}`, 31536000);
  return res.ok ? res : null;
}

/** 수집기가 올린 파일 그대로 (운영자 수정 없이) */
export async function loadRaw<T>(locals: Locals, path: string, fallback: T): Promise<T> {
  const m = await manifest(locals).catch(() => null);
  const hashed = m?.files[path.normalize('NFC')];
  if (!hashed) return fallback;
  if (parsed.has(hashed)) return parsed.get(hashed) as T;
  const res = await fetchPublic(locals, path);
  if (!res) return fallback;
  const value = (await res.json()) as T;
  if (parsed.size > 60) parsed.clear();
  parsed.set(hashed, value);
  return value;
}

// 운영자 수정 목록 (어드민 "데이터 고치기", KV edits). 엣지 캐시 60초 + 메모리 15초 → 저장하면 1분 남짓 안에 반영
let editsCache: { at: number; items: Edit[] } | null = null;
export async function loadEdits(locals: Locals): Promise<Edit[]> {
  if (editsCache && Date.now() - editsCache.at < 15_000) return editsCache.items;
  const kv = kvStore(locals.runtime?.env);
  const doc = kv ? await kv.get<EditsDoc>(EDITS_KEY, { type: 'json', cacheTtl: 60 }).catch(() => null) : null;
  editsCache = { at: Date.now(), items: doc?.items ?? [] };
  return editsCache.items;
}

/** 사이트 데이터 (운영자 수정을 덧씌운 것, 고른 언어로 바꾼 것) */
export async function loadPublic<T>(locals: Locals, path: string, fallback: T): Promise<T> {
  const value = await loadEdited(locals, path, fallback);
  const lang = locals.lang;
  if (!lang || lang === 'ko' || !isDisplayPath(path) || value == null) return value;
  return localized(locals, path, value, lang);
}

async function loadEdited<T>(locals: Locals, path: string, fallback: T): Promise<T> {
  const value = await loadRaw(locals, path, fallback);
  if (!isEditablePath(path)) return value;
  const edits = await loadEdits(locals);
  if (!edits.length) return value;
  // 같은 파일·같은 수정 목록이면 덧씌운 결과를 다시 쓴다 (번역 결과 기억이 같은 객체를 알아보도록)
  const hit = editedCache.get(path);
  if (hit && hit.src === value && hit.edits === edits) return hit.out as T;
  const out = (applyToFile(path, value ?? null, edits) ?? fallback) as T;
  if (editedCache.size > 80) editedCache.clear();
  editedCache.set(path, { src: value, edits, out });
  return out;
}
const editedCache = new Map<string, { src: unknown; edits: Edit[]; out: unknown }>();

// 바꾼 결과는 (파일·언어·수정 목록이 같으면) 메모리에 둔다: 큰 파일을 요청마다 다시 훑지 않게
const localizedCache = new Map<string, { src: unknown; dict: unknown; out: unknown }>();
async function localized<T>(locals: Locals, path: string, value: T, lang: Lang): Promise<T> {
  const dict = await loadRaw<Record<string, string>>(locals, `i18n/${lang}.json`, {});
  const key = `${lang}|${path}`;
  const hit = localizedCache.get(key);
  if (hit && hit.src === value && hit.dict === dict) return hit.out as T;
  const out = localize(value, dict);
  if (localizedCache.size > 80) localizedCache.clear();
  localizedCache.set(key, { src: value, dict, out });
  return out;
}

export interface EraVideo { id: string; title: string; titleKo?: string; url: string; thumb: string; date: string; channel: string; members: string[]; group?: string }
export type GuideType = '투표' | '앨범 구매' | '응모·신청' | '예매' | '라디오';
export interface GuideItem { id: string; type: GuideType; title: string; start: string; startTime: string | null; due: string; dueTime: string | null; source: string; auto: boolean; url?: string; openEnded?: boolean; check?: boolean }
export interface EraPage {
  /** 앨범 트랙리스트 (iTunes). 앨범 아카이브만 */
  tracklist?: { tracks: { no: number; disc: number; title: string; sec: number; url?: string; mv?: string }[]; album: string; url: string };
  id: string; kind: string; title: string; subtitle?: string; titleSong?: string; release?: string;
  owner: { scope: string; members: string[]; label: string };
  keys: string[];
  from: string; to: string; cover: { from: string; to: string; text: string }; status: '활동 중' | '종료' | '예정';
  thumb?: string;
  counts: { official: number; stages: number; fancams?: number; own: number; shorts?: number; outside: number; events: number };
  shorts?: (EraVideo & { group: string })[];
  news?: { date: string; title: string; url: string; publisher: string }[];
  timeline: { date: string; label: string; sub: string }[];
  schedule: { date: string; time: string | null; endDate: string | null; title: string; step: string; kind: string; url?: string; group: string }[];
  guide?: GuideItem[];
  ownGroups: string[];
  parts?: string[];
  official: EraVideo[];
  stages: { program: string; videos: EraVideo[] }[];
  fancams?: { member: string; videos: EraVideo[] }[];
  related?: (EraVideo & { group: string })[];
  own: EraVideo[];
  outside: { date: string; title: string; titleKo?: string; sub: string; subKo?: string; members: string[]; url?: string; thumb?: string }[];
}
export type EraSummary = { guideCount?: number } & Omit<EraPage, 'guide' | 'official' | 'stages' | 'fancams' | 'related' | 'own' | 'shorts' | 'outside' | 'timeline' | 'schedule' | 'ownGroups' | 'news'>;

export const md = (d: string) => `${d.slice(5, 7)}.${d.slice(8, 10)}`;
export const ymd = (d: string) => d.replaceAll('-', '.');

export interface SiteConfig {
  group: { id: string; name: string; nameVariants: string[]; parentNames: string[] };
  members: { name: string; slug: string }[];
  programs: { names: string[]; short: string }[];
  eras: { id: string; title: string; keywords: string[]; titleSong?: string }[];
}
export const loadSite = (locals: Locals): Promise<SiteConfig> =>
  loadPublic<SiteConfig>(locals, 'site.json', { group: { id: '', name: '', nameVariants: [], parentNames: [] }, members: [], programs: [], eras: [] });
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 그룹 이름 표기 변형 정규식 (띄어쓰기 유연) */
export const groupNameRe = (c: SiteConfig) => new RegExp(c.group.nameVariants.map((n) => esc(n).replace(/\s+/g, '\\s*')).join('|'), 'gi');

export interface SeriesVideo { id: string; title: string; titleKo?: string; url: string; thumb: string; date: string; ep: number | null; members: string[]; short?: true }
export interface SeriesPage {
  id: string; type: string; name: string; count: number; from: string; to: string; thumb?: string; members: string[];
  seasons: { name: string; videos: SeriesVideo[] }[];
  episodes?: { date: string; time: string | null; title: string; step: string; members: string[]; url?: string; thumb?: string }[];
  activities?: { id: string; title: string; kind: string; owner: string; from: string; to: string; cover: { from: string; to: string; text: string }; thumb?: string }[];
}
export type SeriesSummary = Omit<SeriesPage, 'seasons' | 'episodes' | 'activities'>;
