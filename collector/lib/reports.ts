/**
 * 사이트 제보 자동 검증.
 * - 추가·보완: 공식 출처를 AI가 읽고 원문 대조를 통과한 경우만 자동 승인
 * - 삭제: reportDelete.ts가 판정한다 (공식 출처가 있는 일정은 사람 확인, 그 밖에는 AI가 확실히 맞다고 볼 때만 자동 삭제)
 * - 판정과 자동 보완은 data/state에 저장해 다음 GitHub Actions 실행에도 유지한다
 */
import { GROUP } from './group.ts';
import type { ExtractionRecord, Repo } from './repo.ts';
import { d1Query, pgPatch, pgSelect, usePg } from './pg.ts';
import { submissionId, addSubmission, type Submission } from './submissions.ts';
import type { OverrideTarget, Overrides } from './overrides.ts';
import { hideEntry, isNewsDelete, NEWS_HIDE_STATE, normUrl, type NewsHide } from './newsHide.ts';
import { kstDay } from './time.ts';

export interface Report {
  id: string;
  /** news: 소식 제보 (일정이 아닌 소식도. reportNews.ts가 판정해 소식 탭에) */
  type: 'add' | 'delete' | 'fix' | 'news';
  /** 들어온 길: bulk = 토큰 자동 제보(Grok 등), form = 사이트 양식(팬) */
  via?: 'bulk' | 'form';
  title?: string;
  url: string;
  message: string;
  eventId: string;
  eventTitle: string;
  /** 삭제 요청 대상: 없으면 일정, 'news'면 소식 (newsUrl 로 찾는다, newsHide.ts) */
  target?: 'event' | 'news';
  newsUrl?: string;
  newsTitle?: string;
  date: string;
  time: string;
  endDate?: string;
  endTime?: string;
  reasonCode?: string;
  eventSnapshot?: object | null;
  members: string[];
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  reviewedAt?: string;
  reviewMode?: 'auto' | 'manual';
  reviewReason?: string;
  /** 소식 제보의 시리즈 단서 (선택, 예: 광고 · 차백도). series.ts가 같은 이름끼리 시리즈 페이지로 묶는다 */
  series?: { kind: SeriesHintKind; name: string };
  /** 배치로 보낸 판정 묶음 id (결과를 기다리는 중), 배치 실패 횟수 */
  batchJob?: string;
  batchTries?: number;
}

export const SERIES_HINT_KINDS = ['광고', '화보', '예능', '드라마', '외부콘텐츠'] as const;
export type SeriesHintKind = (typeof SERIES_HINT_KINDS)[number];

/**
 * 제보는 Supabase reports 테이블 하나에 있다 (사이트 /api/report 가 바로 넣고, 어드민도 여기서 읽고 결정을 적는다).
 * 예전에는 Cloudflare KV 에 받아서 옮겼는데, 무료 KV 쓰기 한도(하루 1,000번)에 걸려 제보·수집이 멈춰서 옮겼다.
 */
export async function pullReports(repo: Repo): Promise<{ reports: Record<string, Report>; fetched: number }> {
  const reports = await repo.getState<Record<string, Report>>('reports', {});
  return { reports, fetched: Object.values(reports).filter((r) => r.status === 'pending').length };
}

/**
 * 같은 종류·같은 링크로 이미 들어온 제보가 있으면 나중 것은 AI 전에 닫는다 (Grok 같은 자동 제보가 같은 글을 여러 번 보내도 AI는 한 번만).
 * 먼저 온 제보가 거절된 경우는 다시 볼 수 있게 남긴다. 링크 없는 제보는 그대로.
 */
export function closeDuplicateReports(reports: Record<string, Report>, now: Date): string[] {
  const first = new Map<string, Report>();
  const log: string[] = [];
  const keyOf = (r: Report) => (r.url && (r.type === 'news' || r.type === 'add') ? `${r.type}|${normUrl(r.url)}` : '');
  for (const r of Object.values(reports).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))) {
    const key = keyOf(r);
    if (!key || r.status === 'rejected') continue;
    const prev = first.get(key);
    if (!prev) { first.set(key, r); continue; }
    if (r.status !== 'pending') continue;
    Object.assign(r, { status: 'rejected', reviewedAt: now.toISOString(), reviewMode: 'auto', reviewReason: `같은 링크로 먼저 들어온 제보가 있어요 (${prev.id})` });
    log.push(`제보 ${r.id}: 같은 링크 제보 ${prev.id}가 있어 닫음`);
  }
  return log;
}

/** 공식 출처가 필요한 제보를 기존 제보 추출 파이프라인에 넣는다. */
export async function queueReports(repo: Repo, reports: Record<string, Report>, now: Date): Promise<number> {
  const submissions = await repo.getState<Submission[]>('submissions', []);
  const known = new Set(submissions.map((s) => s.id));
  let queued = 0;
  for (const r of Object.values(reports)) {
    if (r.status !== 'pending' || r.type === 'delete' || !r.url) continue;
    if (known.has(submissionId(r.url))) continue;
    await addSubmission(repo, r.url, undefined, now, `[자동 검증 ${r.id}] ${r.title ?? ''} ${r.message}`.trim());
    known.add(submissionId(r.url));
    queued++;
  }
  return queued;
}

const ownChannels = new Set(GROUP.youtube.channels.map((c) => c.name));
export function isOfficialReportSource(ext: ExtractionRecord): boolean {
  try {
    const host = new URL(ext.source.url).hostname.replace(/^www\./, '');
    if (host === 'weverse.io' || host.endsWith('.weverse.io')) return true;
    if (host === 'youtube.com' || host === 'youtu.be') {
      // fetchYouTube가 저장한 제목은 "채널명: 영상명" 형식이다.
      return [...ownChannels].some((name) => ext.source.title.startsWith(`${name}:`));
    }
  } catch { /* 잘못된 URL은 공식 출처가 아니다. */ }
  return false;
}

// 원문이 멤버를 안 적었으면(단체) 제보가 멤버를 다 적어도 같은 일정, 원문에 시간이 없으면 제보 시간은 어긋난 게 아니다
const sameMembers = (claimed: string[], actual: string[]) => !actual.length || claimed.every((m) => actual.includes(m));
const matching = (r: Report, ext: ExtractionRecord) => ext.checked.filter((e) =>
  (!r.date || e.date === r.date)
  && (!r.time || !e.time || e.time === r.time)
  && (!r.members.length || sameMembers(r.members, e.members)),
);

export async function finalizeReports(repo: Repo, reports: Record<string, Report>, now: Date): Promise<{ approved: number; pending: number }> {
  const stateOverrides = await repo.getState<Overrides>('report-overrides', { hide: [], patch: [] });
  let approved = 0;
  for (const r of Object.values(reports)) {
    if (r.status !== 'pending') continue;
    if (r.type === 'news') continue; // 소식 제보는 합칠 때 판정한다 (reportNews.ts)
    if (r.type === 'delete') {
      continue; // 삭제는 합칠 때 일정을 보고 판정한다 (reportDelete.ts)
    }
    if (!r.url) {
      r.reviewReason = '자동 검증할 원문 링크가 없어요.';
      continue;
    }
    const ext = await repo.getExtraction('submission', submissionId(r.url));
    if (!ext) {
      r.reviewReason = '원문을 아직 읽지 못했어요.';
      continue;
    }
    // 출처가 아니라 링크 내용으로 판단한다: 링크 원문에 제보한 일정(날짜·시간·멤버)이 확정으로 있으면 승인
    //  (뽑은 일정은 원문 문장과 다시 대조해 원문에 없는 건 이미 버렸다. 캘린더에서는 출처 하나뿐인 일정은 여전히 '확인 대기')
    // 링크에서 일정을 못 찾았다고 닫지 않는다: 본문을 못 읽었거나(기사 사이트·홈페이지) 지난 일을 알리는 글이어도 실제 일정일 수 있다
    if (!ext.events.length && !ext.dropped.length) {
      r.reviewReason = '링크에서 일정을 찾지 못해서 확인이 필요해요.';
      continue;
    }
    const found = matching(r, ext);
    if (!found.length) {
      r.reviewReason = ext.checked.length ? '링크 내용의 날짜·시간·멤버가 제보와 달라서 확인이 필요해요.' : '링크에서 일정을 원문과 맞춰 보지 못해서 확인이 필요해요.';
      continue;
    }
    const sure = found.filter((e) => e.date && !/\(추측:|미공개|추측/.test(e.step));
    if (!sure.length) {
      r.reviewReason = '링크 내용이 확정이 아닌 예고·추측이라 확인이 필요해요.';
      continue;
    }
    const official = isOfficialReportSource(ext);
    if (r.type === 'fix') {
      const target = { id: r.eventId, date: r.date, title: r.eventTitle, reason: r.message, reportId: r.id };
      stateOverrides.patch = stateOverrides.patch.filter((p) => p.reportId !== r.id);
      stateOverrides.patch.push({ ...target, set: { ...(r.date ? { date: r.date } : {}), ...(r.time ? { time: r.time } : {}), ...(r.members.length ? { members: r.members } : {}), url: r.url } });
    }
    Object.assign(r, { status: 'approved', reviewedAt: now.toISOString(), reviewMode: 'auto', reviewReason: official ? '공식 원문 대조를 통과해 자동 승인했어요.' : '링크 내용에서 제보한 일정을 확인해 자동 승인했어요.' });
    approved++;
  }
  await repo.putState('report-overrides', stateOverrides);
  await repo.putState('reports', reports);
  return { approved, pending: Object.values(reports).filter((r) => r.status === 'pending').length };
}

/** 어드민에서 내린 운영자 결정 (Supabase reports.decision 칸) */
export interface ReportDecision { action: 'approve' | 'reject'; note?: string; at: string; by?: string }

/** 제보가 가리키는 일정: 제보할 때 함께 온 일정 정보 → 없으면 "11. 20 대상 · 단계" 제목에서 */
export function reportTarget(r: Report, year: string): OverrideTarget {
  const snap = (r.eventSnapshot ?? {}) as { id?: string; date?: string; title?: string; step?: string };
  if (snap.date && snap.title) return { id: snap.id ?? r.eventId, date: snap.date, title: `${snap.title} ${snap.step ?? ''}`.trim(), reason: r.message, reportId: r.id };
  const m = /^(\d{1,2})\.\s*(\d{1,2})\s+(.+)$/.exec(r.eventTitle.trim());
  const date = r.date || (m ? `${year}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : '');
  return { id: r.eventId, date, title: (m?.[3] ?? r.eventTitle).replace(/…/g, '').replace(/\s+·\s+/, ' ').trim(), reason: r.message, reportId: r.id };
}

/**
 * 운영자 결정 하나를 적용한다 (덮어쓰기는 overrides에 직접 반영, 저장은 부르는 쪽에서).
 *  승인: 삭제 → 숨기기(소식이면 소식 탭에서 빼기), 보완 → 고치기, 추가 → 링크를 제보 처리 대기열에(submit), 소식 → 소식 탭에 (reportedFeed가 approved를 읽음)
 *  거절: 상태만 바꾼다
 *  링크 없는 추가 요청은 자동으로 넣을 수 없어서 대기로 두고 이유를 남긴다
 */
export function decideReport(r: Report, d: ReportDecision, overrides: Overrides, now: Date, newsHidden: NewsHide[] = []): { applied: boolean; submit?: string; message: string } {
  const by = d.note ? ` (메모: ${d.note})` : '';
  if (d.action === 'reject') {
    Object.assign(r, { status: 'rejected', reviewedAt: now.toISOString(), reviewMode: 'manual', reviewReason: `운영자가 거절했어요${by}` });
    return { applied: true, message: `제보 ${r.id}: 운영자 거절` };
  }
  let submit: string | undefined;
  if (r.type === 'add') {
    if (!r.url) {
      r.reviewReason = `운영자가 승인했지만 링크가 없어 자동으로 넣지 못했어요. npm run submit 으로 직접 넣어 주세요${by}`;
      return { applied: false, message: `제보 ${r.id}: 링크 없는 추가 요청이라 직접 넣어야 함` };
    }
    submit = r.url;
  } else if (isNewsDelete(r)) {
    const kept = newsHidden.filter((h) => h.reportId !== r.id);
    newsHidden.length = 0;
    newsHidden.push(...kept, hideEntry(r, undefined, `운영자 승인${by}`, now));
  } else if (r.type === 'delete') {
    const t = reportTarget(r, kstDay(now.toISOString()).slice(0, 4));
    overrides.hide = overrides.hide.filter((h) => h.reportId !== r.id);
    overrides.hide.push(t);
  } else if (r.type === 'fix') {
    const t = reportTarget(r, kstDay(now.toISOString()).slice(0, 4));
    overrides.patch = overrides.patch.filter((p) => p.reportId !== r.id);
    overrides.patch.push({ ...t, set: { ...(r.date ? { date: r.date } : {}), ...(r.time ? { time: r.time } : {}), ...(r.members.length ? { members: r.members } : {}), ...(r.url ? { url: r.url } : {}) } });
  }
  Object.assign(r, { status: 'approved', reviewedAt: now.toISOString(), reviewMode: 'manual', reviewReason: `운영자가 승인했어요${by}` });
  return { applied: true, submit, message: `제보 ${r.id}: 운영자 승인 (${r.type})` };
}

/** 어드민 결정(reports.decision 칸) 가져와 적용: 적용한 결정은 지운다. 수집 실행마다 pullReports 바로 뒤에 부른다 */
export async function applyReportDecisions(repo: Repo, reports: Record<string, Report>, now: Date): Promise<string[]> {
  if (!usePg()) return [];
  const rows = await pgSelect<{ id: string; decision: ReportDecision | null }>('reports', 'select=id,decision&decision=not.is.null');
  if (!rows.length) return [];
  const overrides = await repo.getState<Overrides>('report-overrides', { hide: [], patch: [] });
  const newsHidden = await repo.getState<NewsHide[]>(NEWS_HIDE_STATE, []);
  const log: string[] = [];
  for (const { id, decision: d } of rows) {
    const r = reports[id];
    if (!d || !r || r.status !== 'pending') {
      log.push(`어드민 결정 ${id}: ${!r ? '제보를 못 찾음' : !d ? '읽지 못함' : '이미 처리된 제보'} → 지움`);
      continue;
    }
    const out = decideReport(r, d, overrides, now, newsHidden);
    // 자동 검증 때 이미 대기열에 들어간 링크는 다시 읽지 않는다 (addSubmission은 처리 상태를 처음으로 되돌린다)
    if (out.submit && !(await repo.getState<Submission[]>('submissions', [])).some((s) => s.id === submissionId(out.submit!))) {
      await addSubmission(repo, out.submit, undefined, now, `[운영자 승인 ${r.id}] ${r.title ?? ''} ${r.message}`.trim());
    }
    log.push(out.message);
  }
  await repo.putState('report-overrides', overrides);
  await repo.putState(NEWS_HIDE_STATE, newsHidden);
  await repo.putState('reports', reports);
  // 읽은 결정과 같을 때만 지운다: 그 사이 운영자가 결정을 바꿨으면 새 결정은 남겨 두고 다음 실행에 적용
  if (process.env.STORE === 'd1') {
    for (const { id, decision: d } of rows) {
      await d1Query("UPDATE reports SET decision = NULL WHERE id = ? AND json_extract(decision, '$.at') IS ?", [id, d?.at ?? null]);
    }
  } else {
    await pgPatch('reports', `id=in.(${rows.map((r) => r.id).join(',')})`, { decision: null });
  }
  return log;
}
