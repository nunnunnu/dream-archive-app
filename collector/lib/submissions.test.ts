// 제보 링크 ID (collector/lib/submissions.ts submissionId)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { submissionId } from './submissions.ts';

const oldId = (url: string) => createHash('sha1').update(url.split('?')[0]).digest('hex').slice(0, 12);

test('유튜브 영상마다 ID가 다르다', () => {
  assert.notEqual(submissionId('https://www.youtube.com/watch?v=aaaaaaaaaaa'), submissionId('https://www.youtube.com/watch?v=bbbbbbbbbbb'));
  assert.notEqual(submissionId('https://n.news.naver.com/main/read.nhn?oid=001&aid=1'), submissionId('https://n.news.naver.com/main/read.nhn?oid=001&aid=2'));
});

test('추적용 파라미터·순서는 무시한다', () => {
  assert.equal(submissionId('https://www.youtube.com/watch?v=aaaaaaaaaaa&si=xyz'), submissionId('https://www.youtube.com/watch?v=aaaaaaaaaaa'));
  assert.equal(submissionId('https://a.com/x?b=2&a=1&utm_source=t'), submissionId('https://a.com/x?a=1&b=2'));
});

test('의미 있는 파라미터가 없으면 예전 ID와 같다 (기존 기록과 맞음)', () => {
  for (const u of ['https://x.com/NCTsmtown_DREAM/status/123?s=20', 'https://youtu.be/aaaaaaaaaaa?si=abc', 'https://www.weverse.io/nctdream/notice/1', 'https://a.com/x#top']) {
    assert.equal(submissionId(u), oldId(u.split('#')[0]));
  }
});
