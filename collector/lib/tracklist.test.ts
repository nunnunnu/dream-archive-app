import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTrackMvs, albumBase, pickAlbum } from './tracklist.ts';

const era = (title: string, release: string, titleSong?: string) => ({ id: 'x', kind: '컴백', title, titleSong, release, from: release, to: release, status: '종료', owner: { scope: '단체', members: [], label: '단체' } });
const al = (collectionName: string, releaseDate: string, trackCount: number, artistName = 'NCT DREAM') => ({ wrapperType: 'collection', collectionId: trackCount, collectionName, artistName, releaseDate: `${releaseDate}T07:00:00Z`, trackCount });

test('스토어 앨범 이름 꼬리 떼기', () => {
  assert.equal(albumBase('Glitch Mode - The 2nd Album'), 'glitchmode');
  assert.equal(albumBase('Candy - Winter Special Mini Album - EP'), 'candy');
  assert.equal(albumBase('Beatbox - The 2nd Album Repackage (Extended Version)'), 'beatbox');
  assert.equal(albumBase('Moonlight - Single'), 'moonlight');
});

test('앨범 고르기: 이름·가수·발매일(45일 안)이 맞고 리믹스·확장판보다 원래 판', () => {
  const rs = [al('iScreaM Vol. 16 : Glitch Mode (JINBO Remix) - Single', '2022-06-21', 1), al('Glitch Mode - The 2nd Album', '2022-03-28', 12), al('Glitch Mode', '2019-01-01', 3)];
  assert.equal(pickAlbum(era('Glitch Mode', '2022-03-01'), 'NCT DREAM', rs as never)?.collectionId, 12);
  // 괄호 속 영문 이름 ("맛 (Hot Sauce)")
  assert.equal(pickAlbum(era('맛 (Hot Sauce)', '2021-04-23'), 'NCT DREAM', [al('Hot Sauce - The 1st Album', '2021-05-10', 11), al('HOT SAUCE - Single', '2025-07-01', 1, 'BABYMONSTER')] as never)?.collectionId, 11);
  const bb = pickAlbum(era('Beatbox', '2022-05-30'), 'NCT DREAM', [al('Beatbox - The 2nd Album Repackage (Extended Version)', '2022-06-06', 16), al('Beatbox - The 2nd Album Repackage', '2022-05-30', 16)] as never);
  assert.equal(bb?.collectionName, 'Beatbox - The 2nd Album Repackage');
  // 다른 가수·먼 날짜는 안 고름
  assert.equal(pickAlbum(era('Candy', '2022-12-05'), 'NCT DREAM', [al('Candy', '2022-12-16', 7, 'Someone')] as never), undefined);
});

test('트랙 MV: 디스코그래피 곡 이름, 아니면 공식 영상 따옴표 속 곡 이름 + MV (비하인드·티저 제외)', () => {
  const [e] = addTrackMvs([{ tracklist: { album: 'A', url: '', tracks: [{ no: 1, disc: 1, title: 'Boogie Woogie', sec: 192 }, { no: 2, disc: 1, title: 'The Sun', sec: 258 }, { no: 3, disc: 1, title: 'Skydive', sec: 198 }] },
    official: [{ id: 'sun', title: "NCT DREAM 엔시티 드림 'The Sun' MV" }, { id: 'sky', title: "NCT DREAM 'Skydive' MV Behind" }] }], [{ song: 'Boogie Woogie', mvId: 'bw' }]);
  assert.deepEqual(e.tracklist!.tracks.map((t) => (t as { mv?: string }).mv), ['bw', 'sun', undefined]);
});
