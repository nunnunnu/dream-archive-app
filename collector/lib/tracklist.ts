/**
 * 앨범 트랙리스트: 앨범 아카이브(kind 컴백)마다 iTunes 검색 API(키 없음, 미국 스토어. 한국 스토어는 결과가 없음)에서 앨범을 찾아
 * 트랙 번호·곡 이름·길이를 붙인다. 상태 'tracklists'에 저장해 한 번 찾은 앨범은 다시 부르지 않는다.
 * 다시 확인: 활동 중인 앨범은 7일마다(트랙이 늘 수 있음), 못 찾은 앨범은 14일마다. 실행 한 번에 8번까지만 부른다(분당 20번 제한).
 */
import type { Repo } from './repo.ts';
import { GROUP } from './group.ts';

export interface Track { no: number; disc: number; title: string; sec: number; /** Apple Music 곡 주소 (한국 스토어) */ url?: string; /** 공식 MV 유튜브 id */ mv?: string }
export interface Tracklist { tracks: Track[]; album: string; url: string }
interface Saved { at: string; found?: Tracklist & { id: number } }
interface EraLike { id: string; kind: string; title: string; titleSong?: string; release?: string; from: string; to: string; status: string; owner: { scope: string; members: string[]; label: string } }
interface ItunesAlbum { wrapperType: string; collectionId: number; collectionName: string; artistName: string; releaseDate: string; trackCount: number; collectionViewUrl?: string }
interface ItunesTrack { wrapperType: string; kind?: string; trackId?: number; discNumber?: number; trackNumber: number; trackName: string; trackTimeMillis?: number }

const sq = (t: string) => t.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
/** 스토어 이름의 꼬리 떼기: "Glitch Mode - The 2nd Album", "Candy - Winter Special Mini Album - EP", "Moonlight - Single", "Beatbox (Extended Version)" */
export const albumBase = (n: string) => sq(n.split(/\s+-\s+/)[0].replace(/\s*[(\[][^)\]]*[)\]]\s*$/, ''));
/** 아카이브 이름의 여러 표기: "맛 (Hot Sauce)" → 맛hotsauce · 맛 · hotsauce */
const nameForms = (t: string) => { const m = t.match(/^(.*?)\s*[(（]([^)）]+)[)）]\s*$/); return [t, ...(m ? [m[1], m[2]] : [])].map(sq).filter((x) => x.length >= 2); };
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

/** iTunes 가수 이름: 단체는 그룹, 유닛은 유닛 이름, 멤버는 영문 이름(slug 대문자) */
export function artistOf(era: EraLike): string {
  if (era.owner.scope === '단체') return GROUP.name;
  const unit = GROUP.units.find((u) => era.owner.label === u.name || u.aliases.includes(era.owner.label));
  if (unit) return unit.name;
  const m = GROUP.members.find((x) => era.owner.members.length === 1 && x.name === era.owner.members[0]) ?? GROUP.members.find((x) => x.name === era.owner.label);
  return m ? m.slug.toUpperCase() : era.owner.label;
}

/** 검색 결과에서 이 앨범 고르기: 가수 이름이 맞고, 앨범 이름(또는 타이틀곡 싱글)이 같고, 발매일이 45일 안. 리믹스·짧은 판보다 트랙 많은 쪽 */
export function pickAlbum(era: EraLike, artist: string, results: ItunesAlbum[]): ItunesAlbum | undefined {
  const when = era.release ?? era.from;
  const names = new Set([era.title, era.titleSong].filter((x): x is string => Boolean(x)).flatMap(nameForms));
  const titleForms = new Set(nameForms(era.title));
  return results
    .filter((r) => r.wrapperType === 'collection' && sq(r.artistName).includes(sq(artist)) && names.has(albumBase(r.collectionName)) && days(r.releaseDate.slice(0, 10), when) <= 45)
    .filter((r) => !/remix|iscream|instrumental|inst\.|sped up|english version/i.test(r.collectionName))
    // 앨범 이름이 같은 것 → 트랙 많은 것 → 이름 짧은 것(Extended Version 보다 원래 판)
    .sort((a, b) => Number(titleForms.has(albumBase(b.collectionName))) - Number(titleForms.has(albumBase(a.collectionName))) || b.trackCount - a.trackCount || a.collectionName.length - b.collectionName.length)[0];
}

async function itunes<T>(params: string): Promise<T[]> {
  const res = await fetch(`https://itunes.apple.com/${params}&country=US`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`iTunes ${res.status}`);
  return ((await res.json()) as { results: T[] }).results;
}

async function findTracklist(era: EraLike): Promise<(Tracklist & { id: number }) | undefined> {
  const artist = artistOf(era);
  const term = encodeURIComponent(`${artist} ${era.title}`);
  let album = pickAlbum(era, artist, await itunes<ItunesAlbum>(`search?term=${term}&entity=album&limit=15`));
  // 앨범 이름으로 못 찾으면 타이틀곡 이름으로 (싱글·일본 앨범은 스토어 이름이 곡 이름)
  if (!album && era.titleSong && sq(era.titleSong) !== sq(era.title)) album = pickAlbum(era, artist, await itunes<ItunesAlbum>(`search?term=${encodeURIComponent(`${artist} ${era.titleSong}`)}&entity=album&limit=15`));
  if (!album) return undefined;
  // 검색은 미국 스토어지만 앨범·곡 id 는 같아서 주소는 한국 스토어로 연다
  const albumUrl = (album.collectionViewUrl ?? '').split('?')[0].replace('music.apple.com/us/', 'music.apple.com/kr/');
  const tracks = (await itunes<ItunesTrack>(`lookup?id=${album.collectionId}&entity=song`))
    .filter((t) => t.wrapperType === 'track' && t.kind === 'song')
    .map((t) => ({ no: t.trackNumber, disc: t.discNumber ?? 1, title: t.trackName, sec: Math.round((t.trackTimeMillis ?? 0) / 1000), ...(albumUrl && t.trackId ? { url: `${albumUrl}?i=${t.trackId}` } : {}) }))
    .sort((a, b) => a.disc - b.disc || a.no - b.no);
  return tracks.length ? { id: album.collectionId, album: album.collectionName, url: albumUrl, tracks } : undefined;
}

/** 앨범 아카이브에 트랙리스트를 붙인다 (못 찾으면 그대로). 돌려주는 값: 이번에 새로 찾은 앨범 수 */
export async function attachTracklists<T extends EraLike>(repo: Repo, eras: T[], now: Date, maxCalls = Number(process.env.TRACKLIST_MAX_CALLS ?? 8)): Promise<{ eras: (T & { tracklist?: Tracklist })[]; fetched: number; found: number }> {
  const saved = await repo.getState<Record<string, Saved>>('tracklists', {});
  let calls = 0, fetched = 0;
  // 곡 주소가 없는 예전 저장분(2026-11-29 처음 판)도 다시 받는다
  const due = (era: T, s?: Saved) => !s || (s.found ? !s.found.tracks[0]?.url || (era.status === '활동 중' && days(s.at, now.toISOString()) >= 7) : days(s.at, now.toISOString()) >= 14);
  // 최근 앨범부터
  for (const era of [...eras].filter((e) => e.kind === '컴백').sort((a, b) => b.from.localeCompare(a.from))) {
    if (!due(era, saved[era.id]) || calls >= maxCalls) continue;
    calls++;
    try {
      const found = await findTracklist(era);
      saved[era.id] = { at: now.toISOString(), ...(found ? { found } : {}) };
      if (found) fetched++;
    } catch (e) {
      console.warn(`트랙리스트 ${era.title}: ${(e as Error).message}`);
      break; // 한도·장애면 다음 실행에
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (calls) await repo.putState('tracklists', saved);
  const out = eras.map((era) => {
    const f = era.kind === '컴백' ? saved[era.id]?.found : undefined;
    return f ? { ...era, tracklist: { tracks: f.tracks, album: f.album, url: f.url } } : era;
  });
  return { eras: out, fetched, found: out.filter((e) => 'tracklist' in e).length };
}

/** 트랙마다 공식 MV: 디스코그래피(공식 MV 목록)의 곡 이름, 또는 이 앨범 공식 영상 중 따옴표 속 곡 이름 + MV */
export function addTrackMvs<T extends { tracklist?: Tracklist; official?: { id: string; title: string }[] }>(eras: T[], releases: { song: string; mvId?: string }[]): T[] {
  const bySong = new Map(releases.filter((r) => r.mvId).map((r) => [sq(r.song), r.mvId!]));
  for (const era of eras) {
    if (!era.tracklist) continue;
    const mvs = (era.official ?? []).filter((v) => /\bM\/?V\b|뮤직비디오/i.test(v.title) && !/behind|비하인드|making|teaser|티저|reaction/i.test(v.title));
    era.tracklist = { ...era.tracklist, tracks: era.tracklist.tracks.map((t) => {
      const k = sq(t.title.replace(/\s*[(\[][^)\]]*[)\]]\s*$/, ''));
      const mv = bySong.get(k) ?? mvs.find((v) => [...v.title.matchAll(/[‘'"“]([^’'"”]+)[’'"”]/g)].some((m) => sq(m[1]) === k))?.id;
      return mv ? { ...t, mv } : t;
    }) };
  }
  return eras;
}
