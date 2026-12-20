import { test } from 'node:test';
import assert from 'node:assert/strict';
import { broadcastHeavy, findActivities, mergeVarietySpellings } from './activities.ts';
import { isOtherGroupEvent } from './group.ts';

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

const ev = (id: string, date: string, title: string, step = '') => ({ id, date, title, step, kind: '방송', members: ['지성'], scope: '멤버', status: 'confirmed', sources: [] }) as never;

test('부제(":" 뒤)가 혼자 나온 적 없으면 작품 이름의 일부라 같은 활동 (크래시2 : 분노의 도로)', () => {
  const acts = findActivities([
    ev('a', '2026-10-22', "크래시2 OST '스매시 잇'"), ev('b', '2026-11-16', 'ENA 크래시2', '첫 방송'),
    ev('c', '2026-10-23', "ENA '크래시2 : 분노의 도로'", '티저'), ev('d', '2026-11-17', "ENA '크래시2: 분노의 도로'", '2회'),
  ], ['크래시2']);
  const crash = acts.filter((a) => a.eventIds.some((i) => ['a', 'b', 'c', 'd'].includes(i)));
  assert.equal(crash.length, 1);
  assert.deepEqual([...crash[0].eventIds].sort(), ['a', 'b', 'c', 'd']);
});

test('투어 부제로 붙은 앨범명은 앨범이 따로 나오면 다른 활동 (THE DREAM SHOW 3 : DREAM( )SCAPE)', () => {
  const acts = findActivities([
    ev('t1', '2024-09-01', "'THE DREAM SHOW 3 : DREAM( )SCAPE' 서울"), ev('t2', '2024-09-08', "'THE DREAM SHOW 3' 방콕"),
    ev('m1', '2024-03-25', "'DREAM( )SCAPE' 발매"), ev('m2', '2024-03-29', "'DREAM( )SCAPE' 음악방송"),
  ], []);
  const of = (id: string) => acts.find((a) => a.eventIds.includes(id))?.id;
  assert.equal(of('t1'), of('t2'));
  assert.equal(of('m1'), of('m2'));
  assert.notEqual(of('t1'), of('m1'));
});

test('다른 그룹(NCT 127) 단체 일정만 빼고, 드림 일정·해시태그만 있는 개인 출연은 남긴다', () => {
  assert.equal(isOtherGroupEvent({ title: "NCT 127 5TH TOUR 'NEO CITY - THE REDLINE'" }), true);
  assert.equal(isOtherGroupEvent({ title: 'NCT127 정규 4집 리패키지 컴백' }), true);
  assert.equal(isOtherGroupEvent({ title: '유튜브 ENHYPEN', step: '#HAECHAN #NCT127 공개' }), false);
  assert.equal(isOtherGroupEvent({ title: 'NCT DREAM 콘서트' }), false);
  assert.equal(isOtherGroupEvent({ title: 'NCT 2026 POP UP' }), false);
});
