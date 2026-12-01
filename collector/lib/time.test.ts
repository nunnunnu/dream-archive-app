// 한국 날짜 (collector/lib/time.ts kstDay)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { kstDay } from './time.ts';

test('UTC 시각은 한국 날짜로, +09:00·날짜만은 그대로', () => {
  assert.equal(kstDay('2026-11-30T23:30:00Z'), '2026-12-01');
  assert.equal(kstDay('2026-11-30T14:59:00.000Z'), '2026-11-30');
  assert.equal(kstDay('2026-12-01T08:00:00+09:00'), '2026-12-01');
  assert.equal(kstDay('2026-12-01'), '2026-12-01');
});
