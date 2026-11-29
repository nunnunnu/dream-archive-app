import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stableForHash } from './stableHash.ts';

test('지문용 내용: 만든 시각만 다르면 같고, 내용이 다르면 다르다', () => {
  const j = (at: string, n: number) => Buffer.from(`{\n  "generatedAt": "${at}",\n  "events": [${n}]\n}`);
  assert.equal(stableForHash('events/2026-11.json', j('2026-11-29T09:00:00Z', 1)), stableForHash('events/2026-11.json', j('2026-11-29T10:00:00Z', 1)));
  assert.notEqual(stableForHash('events/2026-11.json', j('2026-11-29T09:00:00Z', 1)), stableForHash('events/2026-11.json', j('2026-11-29T09:00:00Z', 2)));
  const ics = (st: string, t: string) => Buffer.from(`BEGIN:VEVENT\r\nDTSTAMP:${st}\r\nSUMMARY:${t}\r\nEND:VEVENT`);
  assert.equal(stableForHash('calendar/all.ics', ics('20261129T090000Z', 'A')), stableForHash('calendar/all.ics', ics('20261129T100000Z', 'A')));
  assert.notEqual(stableForHash('calendar/all.ics', ics('20261129T090000Z', 'A')), stableForHash('calendar/all.ics', ics('20261129T090000Z', 'B')));
});
