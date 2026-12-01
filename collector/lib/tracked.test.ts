// 추적 목록 동기화 (collector/lib/tracked.ts syncTracked)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PublicEvent } from './consolidate.ts';
import type { Repo } from './repo.ts';
import { syncTracked, type Tracked } from './tracked.ts';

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
