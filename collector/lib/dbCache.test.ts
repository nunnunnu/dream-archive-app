import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { resetSynced, syncTable } from './dbCache.ts';
import { ROOT } from './store.ts';

const DIR = join(ROOT, '.cache', 'db');
type Row = { id: string; v: number; ts: string };
const opts = (now: string) => ({ keyOf: (r: Row) => r.id, tsOf: (r: Row) => r.ts, now: new Date(now) });

test('로컬 캐시: 처음엔 통째로, 다음부턴 마지막 시각 이후만 묻고 합친다. 일주일 지나면 다시 통째로', async () => {
  const name = `test-${process.pid}`;
  const asked: (string | null)[] = [];
  try {
    resetSynced();
    let rows = await syncTable<Row>(name, opts('2026-11-29T00:00:00Z'), async (since) => {
      asked.push(since);
      return [{ id: 'a', v: 1, ts: '2026-11-28T10:00:00Z' }, { id: 'b', v: 1, ts: '2026-11-28T11:00:00Z' }];
    });
    assert.equal(rows.length, 2);
    // 같은 실행에서는 다시 묻지 않는다
    await syncTable<Row>(name, opts('2026-11-29T00:00:00Z'), async () => { throw new Error('또 물음'); });

    resetSynced(); // 다음 실행
    rows = await syncTable<Row>(name, opts('2026-11-29T01:00:00Z'), async (since) => {
      asked.push(since);
      return [{ id: 'b', v: 2, ts: '2026-11-29T00:30:00Z' }, { id: 'c', v: 1, ts: '2026-11-29T00:40:00Z' }];
    });
    assert.deepEqual(rows.map((r) => `${r.id}${r.v}`).sort(), ['a1', 'b2', 'c1']);

    resetSynced(); // 일주일 뒤: 통째로 (지운 행 a 정리)
    rows = await syncTable<Row>(name, opts('2026-12-07T00:00:00Z'), async (since) => {
      asked.push(since);
      return [{ id: 'b', v: 2, ts: '2026-11-29T00:30:00Z' }];
    });
    assert.deepEqual(rows.map((r) => r.id), ['b']);
    assert.deepEqual(asked, [null, '2026-11-28T11:00:00Z', null]);
  } finally {
    rmSync(join(DIR, `${name}.json`), { force: true });
    resetSynced();
  }
});

test('로컬 캐시: STATE_KEY 가 있으면 암호화해서 저장하고 다시 읽는다', async () => {
  const name = `test-enc-${process.pid}`;
  const prev = process.env.STATE_KEY;
  process.env.STATE_KEY = 'test-key';
  try {
    resetSynced();
    await syncTable<Row>(name, opts('2026-11-29T00:00:00Z'), async () => [{ id: 'a', v: 1, ts: '2026-11-28T10:00:00Z' }]);
    const path = join(DIR, `${name}.json.enc`);
    assert.ok(existsSync(path));
    assert.ok(!readFileSync(path).toString('utf8').includes('2026-11-28'));
    resetSynced();
    const rows = await syncTable<Row>(name, opts('2026-11-29T01:00:00Z'), async (since) => { assert.equal(since, '2026-11-28T10:00:00Z'); return []; });
    assert.equal(rows[0].id, 'a');
  } finally {
    if (prev === undefined) delete process.env.STATE_KEY; else process.env.STATE_KEY = prev;
    rmSync(join(DIR, `${name}.json.enc`), { force: true });
    resetSynced();
  }
});
