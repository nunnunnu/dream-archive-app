/**
 * 운영자 수정(어드민 "데이터 고치기", D1 kv_store 'edits')을 수집 결과에 넣는다.
 * 사이트도 같은 수정을 읽을 때 덧씌우지만, 여기서 넣어야 달력(ics)·물어보기 자료·멤버 페이지·아카이브 요약까지 맞는다.
 * 적용 함수는 사이트와 같은 site/src/lib/edits.ts 를 쓴다.
 */
import type { Edit, EditsDoc } from '../../site/src/lib/edits.ts';
import { d1Query } from './pg.ts';

export * from '../../site/src/lib/edits.ts';

/** 운영자 수정 목록 읽기: D1 kv_store 의 'edits' (예전 KV edits 자리). 실패하면 빈 목록 (수집은 계속) */
export async function pullEdits(): Promise<Edit[]> {
  if (process.env.STORE !== 'd1') return [];
  try {
    const row = (await d1Query<{ value: string }>('SELECT value FROM kv_store WHERE key = ?', ['edits']))[0];
    return row ? ((JSON.parse(row.value) as EditsDoc).items ?? []) : [];
  } catch (err) {
    console.log(`운영자 수정 목록을 못 읽었어요 (${(err as Error).message}) · 이번 수집은 수정 없이`);
    return [];
  }
}
