/** 사이트 데이터 올리기(publish-site.ts)의 내용 지문용. 실행마다 바뀌는 "만든 시각"을 지워서, 시각만 다른 파일은 다시 올리지 않게 한다 */
export function stableForHash(rel: string, body: Buffer): Buffer | string {
  if (rel.endsWith('.json')) return body.toString('utf8').replace(/"generatedAt":\s*"[^"]*"/g, '"generatedAt":""');
  if (rel.endsWith('.ics')) return body.toString('utf8').replace(/^DTSTAMP:.*$/gm, 'DTSTAMP:');
  return body;
}
