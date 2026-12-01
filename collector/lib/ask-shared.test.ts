// 사이트 공용 (site/src/lib/ask-shared.ts): IP 열쇠 묶기, 본문 크기 제한
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clientKey, ipPrefix, readJson } from '../../site/src/lib/ask-shared.ts';

test('IPv6는 /64로 묶고 IPv4는 그대로', () => {
  assert.equal(ipPrefix('1.2.3.4'), '1.2.3.4');
  assert.equal(ipPrefix('2001:db8:aa:bb:1:2:3:4'), '2001:db8:aa:bb::/64');
  assert.equal(ipPrefix('2001:0db8:00aa:00bb:ffff::1'), '2001:db8:aa:bb::/64');
  assert.equal(ipPrefix('2001:db8::1'), '2001:db8:0:0::/64');
  assert.equal(ipPrefix('2001:db8::1'), ipPrefix('2001:db8:0:0:9::'));
});

test('같은 /64 안의 다른 주소는 같은 열쇠, 비밀값이 있으면 열쇠가 달라진다', async () => {
  const req = (ip: string) => new Request('https://x/', { headers: { 'cf-connecting-ip': ip } });
  assert.equal(await clientKey(req('2001:db8:1:2::a'), {}), await clientKey(req('2001:db8:1:2::b'), {}));
  assert.notEqual(await clientKey(req('1.2.3.4'), {}), await clientKey(req('1.2.3.4'), { IP_HASH_SECRET: 's' }));
  assert.match(await clientKey(req('1.2.3.4'), { IP_HASH_SECRET: 's' }), /^[0-9a-f]{16}$/);
});

test('본문이 너무 크거나 JSON이 아니면 null', async () => {
  const post = (body: string) => new Request('https://x/', { method: 'POST', body });
  assert.deepEqual(await readJson(post('{"a":1}'), 100), { a: 1 });
  assert.equal(await readJson(post(JSON.stringify({ a: 'x'.repeat(200) })), 100), null);
  assert.equal(await readJson(post('nope'), 100), null);
});
