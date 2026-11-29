import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broadcastHeavy, mergeVarietySpellings } from './activities.ts';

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

test('방송 위주 묶음은 출연 소식이 섞여도 예능, 짧거나 행사·판매가 많으면 아님', () => {
  const ev = (kind: string, date: string) => ({ kind, date });
  // 왕자와 거지: 방송 6 · 발매 1 · 기타 1, 5주
  assert.equal(broadcastHeavy([ev('방송', '2026-07-27'), ev('기타', '2026-07-27'), ev('발매', '2026-07-28'), ev('방송', '2026-08-03'), ev('방송', '2026-08-08'), ev('방송', '2026-08-24'), ev('방송', '2026-08-25'), ev('방송', '2026-08-31')]), true);
  // Ro drøm: 발매 1 · 판매 1
  assert.equal(broadcastHeavy([ev('발매', '2026-03-25'), ev('판매', '2026-04-08')]), false);
  // 하루짜리 설특집: 방송 3 · 행사 1
  assert.equal(broadcastHeavy([ev('행사', '2026-02-15'), ev('방송', '2026-02-16'), ev('방송', '2026-02-17'), ev('방송', '2026-02-18')]), false);
});
