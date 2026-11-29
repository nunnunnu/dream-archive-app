import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeVarietySpellings } from './activities.ts';

test('같은 예능의 다른 표기(괄호 속 플랫폼·따옴표 모양)는 하나로, 이름·주소는 괄호 없는 쪽', () => {
  const owner = { scope: '유닛' as const, label: '재민·천러' };
  const mk = (id: string, name: string, from: string, to: string, ev: string[]) => ({ id, name, kind: '예능' as const, keys: [name], owner, from, to, eventIds: ev, parts: [], videoKeys: [] });
  const out = mergeVarietySpellings([
    mk('2026-idolstablemnetplus', "IDOL'S TABLE (Mnet Plus)", '2026-10-06', '2026-12-22', ['a', 'b']),
    mk('2026-idolstable', 'IDOL’S TABLE', '2026-09-29', '2026-11-23', ['c']),
    mk('2026-other', '다른 예능', '2026-10-01', '2026-11-01', ['d']),
  ] as never);
  assert.equal(out.length, 2);
  const t = out.find((a) => a.name.includes('TABLE'))!;
  assert.equal(t.id, '2026-idolstable');
  assert.equal(t.name, 'IDOL’S TABLE');
  assert.deepEqual([t.from, t.to], ['2026-09-29', '2026-12-22']);
  assert.deepEqual([...t.eventIds].sort(), ['a', 'b', 'c']);
});
