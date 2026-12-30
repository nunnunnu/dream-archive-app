// 추적 목록 동기화 (collector/lib/tracked.ts syncTracked)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublicEvent } from './consolidate.ts';
import type { Repo } from './repo.ts';
import { itemsFromTracked, syncTracked, type Tracked } from './tracked.ts';

const memRepo = () => {
  const state = new Map<string, unknown>();
  return { getState: async <T>(k: string, d: T) => (state.has(k) ? state.get(k) as T : d), putState: async (k: string, v: unknown) => { state.set(k, v); } } as unknown as Repo;
};
const ep = (date: string, step = '1회'): PublicEvent => ({ id: `e${date}`, date, time: '22:00', endDate: null, endTime: null, timezone: null, title: 'ENA 크래시2', step, members: ['지성'], sources: [], seriesId: 's1' } as unknown as PublicEvent);

test('한 번 빠져 끝남이 된 자동 등록은 다시 나오면 되살아난다', async () => {
  const repo = memRepo();
  const now = new Date('2026-12-01T00:00:00Z');
  let list = await syncTracked(repo, [ep('2026-11-23')], '2026-12-01', now);
  assert.equal(list[0].status, 'active');
  list = await syncTracked(repo, [], '2026-12-01', now);
  assert.equal(list[0].status, 'ended');
  list = await syncTracked(repo, [ep('2026-11-30')], '2026-12-01', now);
  assert.equal((list[0] as Tracked).status, 'active');
});

test('마지막 회가 지났으면 다시 나와도 끝남', async () => {
  const repo = memRepo();
  const list = await syncTracked(repo, [ep('2026-11-23'), ep('2026-11-24', '마지막 회')], '2026-12-01', new Date('2026-12-01T00:00:00Z'));
  assert.equal(list[0].status, 'ended');
});

test('그 날 나온 출처가 "오늘 최종회"면 마지막 회로 보고, 직접 등록한 같은 프로그램도 멈춘다', async () => {
  const repo = memRepo();
  const manual: Tracked = { id: 'manual-1', title: 'Mnet Plus IDOL’S TABLE', members: ['재민'], weekdays: ['화'], time: '20:00', startDate: '2026-10-06', episodes: null, endDate: null, status: 'active', origin: 'manual', sources: [], addedAt: '2026-11-16T00:00:00Z' };
  await repo.putState('tracked', [manual]);
  const show = (date: string, step: string, srcTitle?: string, at?: string) => ({ ...ep(date, step), title: "IDOL'S TABLE (Mnet Plus)", seriesId: 's2',
    sources: srcTitle ? [{ type: 'news', id: 'n', url: '', title: srcTitle, publishedAt: at }] : [] } as unknown as PublicEvent);
  const list = await syncTracked(repo, [
    show('2026-12-15', '11회', '‘IDOL’S TABLE’ 다음 주 최종회', '2026-12-10T01:00:00Z'),
    show('2026-12-22', '12회', '‘IDOL’S TABLE’ 오늘 최종회 공개', '2026-12-21T23:30:00Z'),
    show('2026-12-29', '13회'),
  ], '2026-12-30', new Date('2026-12-30T00:00:00Z'));
  const m = list.find((t) => t.id === 'manual-1')!;
  assert.equal(m.endDate, '2026-12-22');
  assert.equal(m.status, 'ended');
});

test('끝난 직접 등록도 끝 날짜까지의 회차는 일정으로 남는다 (끝을 모르면 뺀다)', () => {
  const base: Tracked = { id: 'm', title: 'Mnet Plus IDOL’S TABLE', members: ['재민'], weekdays: ['화'], time: '20:00', startDate: '2026-10-06', episodes: 12, endDate: '2026-12-22', status: 'ended', origin: 'manual', sources: [], addedAt: '2026-11-16T00:00:00Z' };
  const [item] = itemsFromTracked([base]);
  assert.equal(item.recurrence?.end_date, '2026-12-22');
  assert.equal(item.recurrence?.episodes, 12);
  assert.equal(itemsFromTracked([{ ...base, episodes: null, endDate: null }]).length, 0);
});
