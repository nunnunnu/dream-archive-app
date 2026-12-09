// 외국어 제목 번역 붙이기 (collector/lib/translate.ts)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachKo, isForeign } from './translate.ts';

test('일본어·중국어만 번역 대상', () => {
  assert.equal(isForeign('フジテレビ系列『2026 FNS歌謡祭』'), true);
  assert.equal(isForeign('MIDOU MUSIC FESTIVAL (南京咪豆音乐节)'), true);
  assert.equal(isForeign('NCT DREAM - BOOM [Music Bank]'), false);
  assert.equal(isForeign('美 1위 석권'), false);
  assert.equal(isForeign('엔시티 드림 컴백'), false);
});

test('사전에 있으면 titleKo·subKo를 붙이고, 없으면 모은다 (원본은 그대로)', () => {
  const src = { events: [{ title: 'リリースイベント', sub: 'テスト' }, { title: 'BOOM' }], outside: [{ title: '同谋者的默契' }] };
  const missing = new Set<string>();
  const out = attachKo(src, { 'リリースイベント': '발매 기념 이벤트', '同谋者的默契': '' }, missing) as typeof src & { events: { titleKo?: string; subKo?: string }[] };
  assert.equal(out.events[0].titleKo, '발매 기념 이벤트');
  assert.equal(out.events[0].subKo, undefined);
  assert.equal('titleKo' in out.events[1], false);
  assert.equal('titleKo' in (out.outside[0] as object), false, '번역할 게 없다고 한 제목');
  assert.deepEqual([...missing], ['テスト']);
  assert.equal('titleKo' in src.events[0], false);
});
