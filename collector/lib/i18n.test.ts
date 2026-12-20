// 사이트 다국어: 번역 대상 고르기(collector/lib/i18n.ts) · 언어 고르기·글 바꾸기(site/src/lib/i18n.ts)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectStrings, needs } from './i18n.ts';
import { fromAcceptLanguage, localize, pickLang } from '../../site/src/lib/i18n.ts';

test('번역할 글: 한글·가나·한자가 있고 그 언어로 쓰인 글이 아닌 것', () => {
  assert.equal(needs('en', '엠카운트다운 출연'), true);
  assert.equal(needs('en', 'BOOM [Music Bank]'), false);
  assert.equal(needs('ja', 'リリースイベント'), false);
  assert.equal(needs('ja', '방송'), true);
  assert.equal(needs('zh-Hant', '热饭浓汤'), true, '간체 → 번체도 바꾼다');
  assert.equal(needs('id', 'リリースイベント'), true);
});

test('화면용 파일의 title·step·sub·name 만 모은다', () => {
  const seen = new Set<string>();
  collectStrings('events.json', { events: [{ title: '음악중심', step: '방송', evidence: '근거 문장', url: 'https://x' }] }, seen);
  collectStrings('site.json', { group: { name: '엔시티 드림' } }, seen);
  assert.deepEqual([...seen].sort(), ['방송', '음악중심']);
});

test('브라우저 언어 → 사이트 언어, 쿠키가 우선', () => {
  assert.equal(fromAcceptLanguage('ko-KR,ko;q=0.9,en;q=0.8'), 'ko');
  assert.equal(fromAcceptLanguage('zh-TW,zh;q=0.9'), 'zh-Hant');
  assert.equal(fromAcceptLanguage('zh-CN'), 'zh-Hans');
  assert.equal(fromAcceptLanguage('id-ID,en;q=0.5'), 'id');
  assert.equal(fromAcceptLanguage('fr-FR,fr;q=0.9'), 'en', '모르는 언어는 영어');
  assert.equal(fromAcceptLanguage(null), 'ko');
  assert.equal(pickLang(new Request('https://x/', { headers: { cookie: 'a=1; lang=ja', 'accept-language': 'en' } })), 'ja');
  assert.equal(pickLang(new Request('https://x/', { headers: { cookie: 'lang=xx', 'accept-language': 'en' } })), 'en', '모르는 쿠키 값은 무시');
});

test('사전으로 글을 바꾸고 원문은 Alt로, 멤버 이름 열쇠와 titleKo는 건드리지 않는다', () => {
  const src = { events: [{ title: '음악중심', step: '방송', titleKo: 'x', members: ['마크'] }], members: [{ slug: 'mark', name: '마크' }] };
  const out = localize(src, { '음악중심': 'Show! Music Core', '방송': 'Broadcast', '마크': 'Mark' }) as any;
  assert.equal(out.events[0].title, 'Show! Music Core');
  assert.equal(out.events[0].titleAlt, '음악중심');
  assert.equal(out.events[0].step, 'Broadcast');
  assert.equal('titleKo' in out.events[0], false);
  assert.deepEqual(out.events[0].members, ['마크']);
  assert.equal(out.members[0].name, '마크');
  assert.equal(src.events[0].title, '음악중심', '원본은 그대로');
});
