/**
 * 일정 페이지: 공식/참여 캘린더 전환, 멤버·유형 필터, 월간 달력(기간 막대), 그날 일정, 다가오는 일정.
 * 데이터는 수집기가 만든 /data/events.json 을 읽는다.
 */
import { LOCALE, isKo, kindLabel, member, t } from './t.ts';

type Cal = '공식' | '참여';
interface Source { type: string; url: string; title: string; publisher?: string }
interface Ev {
  /** 일본어·중국어 제목의 한국어 번역 (수집기 translate.ts) */
  titleKo?: string;
  /** 다른 언어 화면에서 번역 전 원문 (사이트 lib/i18n.ts) */
  titleAlt?: string;
  id: string;
  date: string;
  time: string | null;
  endDate: string | null;
  endTime: string | null;
  timezone: string | null;
  kst?: { date: string; time: string };
  /** 보는 사람 시간대로 옮긴 일정의 원래 한국 시간 ("12. 20 18:00") */
  kstAt?: string;
  title: string;
  step: string;
  kind: string;
  members: string[];
  scope: string;
  status: string;
  evidence: string;
  sources: Source[];
  category: Cal;
  calendars?: Cal[];
  audience: 'all' | 'winners';
}
/** 달력 칸에 놓이는 조각 (여러 날 일정은 날마다 하나씩) */
interface Piece { e: Ev; span: boolean; first: boolean; last: boolean; label: string; time: string | null; gap?: false }
type Slot = Piece | { gap: true };

// 그룹·멤버·음방 줄임말·활동 이름은 /data/site.json 에서 (start()에서 채운다)
let MEMBERS: string[] = [];
let PROGRAMS: [RegExp, string][] = [];
let STRIP_RE = /$^/;
const KINDS = ['방송', '발매', '행사', '녹화', '신청', '당첨 발표', '본인 확인', '판매', '투표', '모임', '기념일', '기타'];
const PERIOD = ['투표', '판매', '신청'];

const kindVar = (k: string) => `var(--k-${k.replace(/\s/g, '')})`;
const $ = (id: string) => document.getElementById(id)!;

function h(tag: string, attrs: Record<string, unknown> = {}, ...children: unknown[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') el.setAttribute('style', String(v));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

// 보는 사람 시간대. 한국 시간 기준인 일정(timezone 없음)은 이 시간대로 옮겨 보여 주고 원래 한국 시간을 옆에 적는다
const VIEW_TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch { return 'Asia/Seoul'; } })();
const partsIn = (ms: number, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};
/** 한국 시간 날짜·시각 → 보는 사람 시간대 날짜·시각 ("18:00:00"처럼 초가 붙은 것도 받는다). 못 읽으면 null */
const fromKst = (date: string, time: string) => {
  const ms = Date.parse(`${date}T${time.slice(0, 5)}:00+09:00`);
  return Number.isFinite(ms) ? partsIn(ms, VIEW_TZ) : null;
};
const nowView = partsIn(Date.now(), VIEW_TZ);
const TODAY = nowView.date;
const NOW_HM = nowView.time;
/** 지금 보는 시간대가 한국 시간과 다른지 (같으면 옮기지 않는다: 한국·일본 등) */
const SHIFTED = fromKst('2026-01-15', '12:00')?.time !== '12:00' || fromKst('2026-07-15', '12:00')?.time !== '12:00';
function toViewerTime(e: Ev): Ev {
  if (!SHIFTED || e.timezone || !e.time) return e;
  const s = fromKst(e.date, e.time);
  if (!s) return e;
  const out: Ev = { ...e, date: s.date, time: s.time, kstAt: `${e.date !== s.date ? `${fmtMD(e.date)} ` : ''}${e.time.slice(0, 5)}` };
  const end = e.endTime ? fromKst(e.endDate ?? e.date, e.endTime) : null;
  if (end) { out.endTime = end.time; if (e.endDate || end.date !== s.date) out.endDate = end.date; }
  else if (e.endDate) out.endDate = addDays(e.endDate, Math.round((Date.parse(s.date) - Date.parse(e.date)) / 864e5));
  return out;
}

const state = {
  cal: '공식' as Cal | '전체',
  who: '전체',
  kinds: new Set<string>(),
  winners: false,
  y: Number(TODAY.slice(0, 4)),
  m: Number(TODAY.slice(5, 7)),
  selected: TODAY,
};
let ALL: Ev[] = [];
// 달별 파일: 보는 달 앞뒤만 받는다 (전체 일정 파일은 2MB가 넘어서). 받은 달은 다시 받지 않는다
let MONTHS: Record<string, number> = {};
const LOADED = new Map<string, Ev[]>();
const LOADING = new Map<string, Promise<void>>();
const ymOf = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const around = (y: number, m: number) => [-1, 0, 1, 2].map((d) => { const t = new Date(Date.UTC(y, m - 1 + d, 1)); return ymOf(t.getUTCFullYear(), t.getUTCMonth() + 1); });
function loadMonth(ym: string): Promise<void> {
  if (LOADED.has(ym) || !MONTHS[ym]) return Promise.resolve();
  if (!LOADING.has(ym)) LOADING.set(ym, fetch(`/data/events/${ym}.json`).then((r) => (r.ok ? r.json() : { events: [] })).then((d: { events: Ev[] }) => {
    LOADED.set(ym, d.events.map(toViewerTime));
    const seen = new Map<string, Ev>();
    for (const list of LOADED.values()) for (const e of list) seen.set(e.id, e);
    ALL = [...seen.values()];
  }));
  return LOADING.get(ym)!;
}
/** 보는 달 앞뒤를 받고 다시 그린다 (받는 동안 달력은 스켈레톤) */
async function ensure(y: number, m: number) {
  const need = around(y, m).filter((ym) => MONTHS[ym] && !LOADED.has(ym));
  if (!need.length) return;
  if (!LOADED.has(ymOf(y, m)) && MONTHS[ymOf(y, m)]) $('grid').classList.add('loading');
  await Promise.all(need.map(loadMonth));
  $('grid').classList.remove('loading');
  render();
}

const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};
const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE(), { timeZone: 'UTC', ...o }).format(new Date(`${d}T00:00:00Z`));
const wd = (d: string) => fmt(d, { weekday: 'short' });
function fmtMD(d: string) { return isKo() ? `${Number(d.slice(5, 7))}. ${Number(d.slice(8, 10))}` : fmt(d, { month: 'numeric', day: 'numeric' }); }
const WD = Array.from({ length: 7 }, (_, i) => wd(`2026-11-${String(i + 1).padStart(2, '0')}`)); // 2026-11-01은 일요일

/** 음악방송 줄임말 (팬들이 쓰는 이름) */
const FLOW_STEP: Record<string, string> = { 신청: '신청', '당첨 발표': '당첨 발표', '본인 확인': '본인 확인', 녹화: '', 모임: '재모임' };

/** 달력 칸·카드용 짧은 이름 */
function shortLabel(e: Ev): string {
  const prog = PROGRAMS.find(([re]) => re.test(e.title))?.[1];
  if (prog && e.kind === '방송') return prog;
  if (prog && /사전\s*녹화|사녹/.test(e.title)) return `${prog} 사녹${FLOW_STEP[e.kind] !== undefined ? (FLOW_STEP[e.kind] ? ` ${FLOW_STEP[e.kind]}` : '') : ` ${e.step}`}`;
  if (prog && e.kind === '투표') return `${prog} ${e.step}`;
  const t = e.title
    .replace(STRIP_RE, '')
    .replace(/발매\s*기념|<[^>]+>/g, '')
    .replace(/^\s*(KBS2?|MBC|SBS|JTBC|ENA|tvN|Mnet|유튜브)\s+/i, '')
    .replace(/[‘’'"\[\]]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!t || e.step.includes(t)) return e.step;
  if (t.includes(e.step)) return t;
  return `${t.length > 16 ? `${t.slice(0, 16)}…` : t} · ${e.step}`;
}
const whoText = (e: Ev) => (e.members.length ? e.members.map(member).join('·') : t('c.group'));
const calsOf = (e: Ev): Cal[] => e.calendars ?? [e.category];

function visible(): Ev[] {
  return ALL.filter((e) => {
    if (state.cal !== '전체' && !calsOf(e).includes(state.cal)) return false;
    // 당첨자만 가는 단계는 참여 캘린더에서 따로 켤 때만 (공식 캘린더의 사전녹화 시간은 보인다)
    if (e.audience === 'winners' && !state.winners && !(state.cal === '공식' && e.kind === '녹화')) return false;
    if (state.who !== '전체') {
      if (state.who === '단체' ? e.members.length > 0 : !(e.members.includes(state.who) || e.members.length === 0)) return false;
    }
    if (state.kinds.size && !state.kinds.has(e.kind)) return false;
    return true;
  });
}

// ── 필터 ──────────────────────────────────────────────
function renderFilters() {
  $('who').replaceChildren(
    ...['전체', '단체', ...MEMBERS].map((w) =>
      h('button', { class: 'chip', 'aria-pressed': String(state.who === w), onclick: () => { state.who = w; render(); } }, w === '전체' ? t('c.all') : w === '단체' ? t('c.group') : member(w)),
    ),
  );
  const base = ALL.filter((e) => state.cal === '전체' || calsOf(e).includes(state.cal));
  const counts = new Map<string, number>();
  for (const e of base) if (e.date >= addDays(TODAY, -31)) counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  const kinds = KINDS.filter((k) => counts.get(k));
  $('kinds').replaceChildren(
    h('button', { class: 'chip', 'aria-pressed': String(state.kinds.size === 0), onclick: () => { state.kinds.clear(); render(); } }, t('c.all')),
    ...kinds.map((k) =>
      h('button', {
        class: 'chip', 'aria-pressed': String(state.kinds.has(k)),
        onclick: () => { state.kinds.has(k) ? state.kinds.delete(k) : state.kinds.add(k); render(); },
      }, h('span', { class: 'dot', style: `--c:${kindVar(k)}` }), kindLabel(k), h('span', { class: 'n' }, counts.get(k))),
    ),
  );
  for (const b of document.querySelectorAll<HTMLButtonElement>('#cal-switch button')) b.setAttribute('aria-pressed', String(b.dataset.cal === state.cal));
  ($('winners-wrap') as HTMLElement).hidden = state.cal === '공식';
}

// ── 다가오는 일정 ──────────────────────────────────────
function renderUpcoming(evs: Ev[]) {
  const next = evs
    .filter((e) => (e.endDate ?? e.date) > TODAY || ((e.endDate ?? e.date) === TODAY && (!e.time || e.time >= NOW_HM)))
    .filter((e) => e.date >= TODAY || (e.endDate && PERIOD.includes(e.kind)))
    .sort((a, b) => `${a.date} ${a.time ?? '99'}`.localeCompare(`${b.date} ${b.time ?? '99'}`))
    .slice(0, 5);
  $('upcoming-note').textContent = t('s.fromToday');
  $('upcoming').replaceChildren(
    ...(next.length
      ? next.map((e) => {
          const ongoing = e.date < TODAY;
          const d = ongoing ? e.endDate! : e.date;
          const pub = e.sources[0]?.publisher ?? (e.sources[0]?.type === 'weverse-notice' ? t('c.src.weverse') : '');
          return h('button', { class: 'up-card', onclick: () => select(d) },
            h('div', { class: 'up-top' },
              h('span', { class: 'up-day' }, Number(d.slice(8, 10)), h('small', {}, `${wd(d)}${d.slice(5, 7) !== TODAY.slice(5, 7) ? ` · ${fmt(d, { month: isKo() ? 'long' : 'short' })}` : ''}`)),
              h('span', { class: 'up-time' }, ongoing ? t('s.closes', { t: e.endTime ?? '' }).trim() : e.time ?? '')),
            h('span', { class: 'up-kind' }, h('span', { class: 'dot', style: `--c:${kindVar(e.kind)}` }), kindLabel(e.kind)),
            h('span', { class: 'up-title' }, shortLabel(e)),
            h('span', { class: 'up-foot' }, h('span', {}, whoText(e)), h('span', {}, pub)));
        })
      : [h('p', { class: 'up-empty' }, t('s.noUpcoming'))]),
  );
}

// ── 달력 ──────────────────────────────────────────────
function piecesByDate(evs: Ev[]): Map<string, Piece[]> {
  const map = new Map<string, Piece[]>();
  const put = (d: string, p: Piece) => (map.get(d) ?? map.set(d, []).get(d)!).push(p);
  for (const e of evs) {
    if (e.endDate && e.endDate !== e.date) {
      const period = PERIOD.includes(e.kind);
      let d = e.date;
      for (let i = 0; i < 120; i++) {
        const first = d === e.date;
        const last = d === e.endDate;
        put(d, {
          e, span: true, first, last,
          time: first ? e.time : last && period ? e.endTime : null,
          label: first ? (period ? t('s.starts', { x: shortLabel(e) }) : shortLabel(e)) : last && period ? t('s.ends', { x: shortLabel(e) }) : shortLabel(e),
        });
        if (last) break;
        d = addDays(d, 1);
      }
    } else put(e.date, { e, span: false, first: true, last: true, time: e.time, label: shortLabel(e) });
  }
  for (const list of map.values()) list.sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99'));
  return map;
}

function renderCalendar(evs: Ev[]) {
  const { y, m } = state;
  $('month-title').textContent = fmt(ymOf(y, m) + '-01', { year: 'numeric', month: 'long' });
  const first = new Date(Date.UTC(y, m - 1, 1));
  const start = addDays(first.toISOString().slice(0, 10), -first.getUTCDay());
  const weeks = addDays(start, 35).slice(5, 7) === String(m).padStart(2, '0') ? 6 : 5;
  const byDate = piecesByDate(evs);

  // 주마다 기간 막대 줄 맞추기: 같은 일정은 그 주 안에서 같은 높이
  const laid = new Map<string, Slot[]>();
  for (let w = 0; w < weeks; w++) {
    const days = Array.from({ length: 7 }, (_, k) => addDays(start, w * 7 + k));
    const spans = new Map<string, { from: number; to: number }>();
    days.forEach((d, k) => (byDate.get(d) ?? []).filter((p) => p.span).forEach((p) => {
      const r = spans.get(p.e.id) ?? { from: k, to: k };
      r.to = k;
      spans.set(p.e.id, r);
    }));
    const lanes: { from: number; to: number }[][] = [];
    const laneOf = new Map<string, number>();
    [...spans.entries()].sort((a, b) => a[1].from - b[1].from || b[1].to - b[1].from - (a[1].to - a[1].from)).forEach(([id, r]) => {
      let lane = 0;
      while ((lanes[lane] ?? []).some((x) => !(r.to < x.from || r.from > x.to))) lane++;
      (lanes[lane] ??= []).push(r);
      laneOf.set(id, lane);
    });
    for (const d of days) {
      const list = byDate.get(d) ?? [];
      const row: Slot[] = [];
      for (const p of list.filter((x) => x.span)) row[laneOf.get(p.e.id)!] = p;
      for (let i = 0; i < row.length; i++) row[i] ??= { gap: true };
      laid.set(d, [...row, ...list.filter((x) => !x.span)]);
    }
  }

  const cells: HTMLElement[] = WD.map((w, i) => h('div', { class: `wd${i === 0 ? ' sun' : i === 6 ? ' sat' : ''}` }, w));
  for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i);
    const slots = laid.get(d) ?? [];
    const real = slots.filter((s): s is Piece => !('gap' in s && s.gap));
    const shown = slots.slice(0, 4);
    const hidden = real.length - shown.filter((s) => !('gap' in s && s.gap)).length;
    const dow = i % 7;
    const cls = ['day', dow === 0 && 'sun', dow === 6 && 'sat', d.slice(5, 7) !== String(m).padStart(2, '0') && 'other', d === TODAY && 'today', d === state.selected && 'selected'].filter(Boolean).join(' ');
    cells.push(h('button', { class: cls, onclick: () => select(d), 'aria-label': t('s.dayAria', { d: fmtMD(d), n: real.length }) },
      h('span', { class: 'num' }, h('span', {}, Number(d.slice(8, 10)))),
      shown.map((s) => {
        if ('gap' in s && s.gap) return h('div', { class: 'ev gap', 'aria-hidden': 'true' }, ' ');
        const p = s as Piece;
        const showText = !p.span || p.first || p.last || dow === 0;
        const cls2 = ['ev', p.span && 'span', p.span && p.first && 'first', p.span && p.last && 'last', p.e.kind === '녹화' && state.cal === '공식' && 'rec'].filter(Boolean).join(' ');
        return h('div', { class: cls2, style: `--c:${kindVar(p.e.kind)}`, title: `${p.time ?? ''} ${p.e.title} · ${p.e.step}`.trim() },
          showText ? `${p.time && !p.span ? `${p.time} ` : ''}${p.label}` : ' ');
      }),
      hidden > 0 ? h('span', { class: 'more' }, t('c.more', { n: hidden })) : null,
    ));
  }
  $('grid').replaceChildren(...cells);

  const used = new Set(evs.filter((e) => e.date.slice(0, 7) === `${y}-${String(m).padStart(2, '0')}`).map((e) => e.kind));
  $('legend').replaceChildren(...KINDS.filter((k) => used.has(k)).map((k) => h('span', {}, h('span', { class: 'dot', style: `--c:${kindVar(k)}` }), kindLabel(k))));
}

// ── 그날 일정 ─────────────────────────────────────────
function sourceLinks(e: Ev) {
  const label = (s: Source) =>
    s.type === 'weverse-notice' ? t('c.src.weverseNotice') : s.type === 'youtube' ? `▶ ${s.publisher ?? t('c.src.youtube')}` : s.publisher ?? (s.type === 'news' ? t('c.src.news') : t('c.src.other'));
  const seen = new Set<string>();
  const list = e.sources.filter((s) => (seen.has(label(s)) ? false : (seen.add(label(s)), true))).slice(0, 4);
  return h('div', { class: 'src' }, list.map((s) => (s.url ? h('a', { href: s.url, target: '_blank', rel: 'noopener' }, `${label(s)} ↗`) : h('span', {}, label(s)))),
    e.sources.length > list.length ? h('span', { class: 'badge' }, t('c.src.count', { n: e.sources.length })) : null);
}

function itemRow(e: Ev, day: string) {
  const multi = e.endDate && e.endDate !== e.date;
  const isNow = day === TODAY && e.time && e.time <= NOW_HM && (!e.endTime || e.endTime >= NOW_HM) && !multi;
  const cell = multi
    ? h('div', { class: 't' }, t('s.period'), h('small', {}, `${fmtMD(e.date)} – ${fmtMD(e.endDate!)}`))
    : h('div', { class: 't' }, e.time ? `${e.time}${e.endTime ? '–' : ''}` : e.kind === '기념일' ? t('s.allDay') : t('s.tbd'), e.endTime ? h('small', {}, e.endTime) : null);
  const same = e.step.includes(e.title);
  return h('div', { class: `item${isNow ? ' now' : ''}` }, cell,
    h('div', {},
      h('div', { class: 'meta' }, h('span', { class: 'dot', style: `--c:${kindVar(e.kind)}` }), `${kindLabel(e.kind)} · ${whoText(e)}`,
        e.kind === '녹화' ? h('span', { class: 'badge' }, t('s.badge.rec')) : null,
        e.audience === 'winners' && e.kind !== '녹화' ? h('span', { class: 'badge' }, t('s.badge.winners')) : null,
        e.timezone ? h('span', { class: 'badge' }, e.kst ? t('s.badge.local', { tz: e.timezone, kst: `${e.kst.date !== e.date ? `${fmtMD(e.kst.date)} ` : ''}${e.kst.time}` }) : t('s.badge.localOnly', { tz: e.timezone })) : null,
        e.kstAt ? h('span', { class: 'badge' }, t('s.badge.kst', { t: e.kstAt })) : null,
        e.status === 'needs-check' ? h('span', { class: 'badge warn' }, t('s.badge.check')) : null),
      h('div', { class: 'ttl', 'data-alt': e.titleAlt ?? e.titleKo }, same ? e.step : e.title, same ? null : h('em', {}, ` · ${e.step}`)),
      h('div', { class: 'desc' }, e.evidence),
      sourceLinks(e),
      h('div', { class: 'report-links' },
        h('a', { href: `/report/?type=fix&event=${encodeURIComponent(e.id)}&title=${encodeURIComponent(`${fmtMD(e.date)} ${shortLabel(e)}`)}` }, t('c.report.fix')),
        h('a', { href: `/report/?type=delete&event=${encodeURIComponent(e.id)}&title=${encodeURIComponent(`${fmtMD(e.date)} ${shortLabel(e)}`)}` }, t('c.report.delete')))));
}

function renderPanel(evs: Ev[]) {
  const d = state.selected;
  const onDay = evs.filter((e) => e.date === d || (e.endDate && e.date <= d && d <= e.endDate))
    .sort((a, b) => Number(Boolean(a.endDate && a.endDate !== a.date)) - Number(Boolean(b.endDate && b.endDate !== b.date)) || (a.time ?? '99').localeCompare(b.time ?? '99'));
  const later = evs.filter((e) => e.date > d).sort((a, b) => `${a.date} ${a.time ?? '99'}`.localeCompare(`${b.date} ${b.time ?? '99'}`)).slice(0, 6);
  $('panel').replaceChildren(
    h('div', { class: 'panel-head' }, h('h3', {}, fmt(d, { month: 'long', day: 'numeric', weekday: 'long' })), d === TODAY ? h('span', { class: 'today-badge' }, t('c.today')) : null),
    ...(onDay.length ? onDay.map((e) => itemRow(e, d)) : [h('p', { class: 'empty' }, t('s.noEvents'))]),
    h('a', { class: 'add-report', href: `/report/?type=add&date=${d}` }, t('s.addMissing')),
    ...(later.length ? [h('div', { class: 'panel-sub' }, t('s.later'))] : []),
    ...later.map((e) => {
      const row = itemRow(e, e.date);
      row.querySelector('.t')!.replaceChildren(`${fmtMD(e.date)} ${wd(e.date)}`, h('small', {}, e.time ?? ''));
      return row;
    }),
  );
}

function select(d: string) {
  state.selected = d;
  state.y = Number(d.slice(0, 4));
  state.m = Number(d.slice(5, 7));
  render();
  void ensure(state.y, state.m);
  if (window.innerWidth <= 1000) $('panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function render() {
  renderFilters();
  const evs = visible();
  renderUpcoming(evs);
  renderCalendar(evs);
  renderPanel(evs);
}

export async function start() {
  // 아카이브 공백기 카드에서 넘어오면 (?month=2026-05) 그 달을 보여 준다
  const want = new URLSearchParams(location.search).get('month');
  if (want && /^\d{4}-\d{2}$/.test(want)) { state.y = Number(want.slice(0, 4)); state.m = Number(want.slice(5, 7)); state.selected = `${want}-01`; }
  const [monthsRes, siteRes] = await Promise.all([fetch('/data/events/months.json'), fetch('/data/site.json')]);
  MONTHS = monthsRes.ok ? ((await monthsRes.json()) as { months: Record<string, number> }).months : {};
  // 달별 파일이 없으면(예전 데이터) 전체 파일로
  if (!Object.keys(MONTHS).length) ALL = ((await (await fetch('/data/events.json')).json()) as { events: Ev[] }).events.map(toViewerTime);
  else await Promise.all(around(state.y, state.m).map(loadMonth));
  if (SHIFTED) $('tz-note').textContent = t('tz.note', { tz: VIEW_TZ.replace(/_/g, ' ') });
  const cfg = (await siteRes.json()) as { group: { nameVariants: string[] }; members: { name: string }[]; programs: { names: string[]; short: string }[]; eras: { title: string }[] };
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  MEMBERS = cfg.members.map((m) => m.name);
  PROGRAMS = cfg.programs.map((p) => [new RegExp(p.names.map(esc).join('|'), 'i'), p.short]);
  // 달력 칸에서는 그룹 이름과 활동(앨범) 이름을 떼서 짧게
  STRIP_RE = new RegExp([...cfg.group.nameVariants, ...cfg.eras.map((e) => e.title)].map((n) => `[‘’'"]?${esc(n)}[‘’'"]?`).join('|'), 'gi');
  for (const b of document.querySelectorAll<HTMLButtonElement>('#cal-switch button')) {
    b.addEventListener('click', () => { state.cal = b.dataset.cal as Cal | '전체'; render(); });
  }
  const shift = (n: number) => {
    let { y, m } = state;
    m += n;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    state.y = y;
    state.m = m;
    render();
    void ensure(y, m);
  };
  $('prev').addEventListener('click', () => shift(-1));
  $('next').addEventListener('click', () => shift(1));
  $('today').addEventListener('click', () => select(TODAY));
  $('winners').addEventListener('change', (ev) => { state.winners = (ev.target as HTMLInputElement).checked; render(); });
  render();
}
