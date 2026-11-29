/**
 * 물어보기 의미 검색: 질문을 text-embedding-3-small(256차원)로 임베딩하고, R2 ask/vectors.bin 의 조각 벡터와 내적해 가까운 조각을 찾는다.
 * 조각 글은 D1 rag_chunks 에서 가까운 것만 읽는다. 벡터는 수집기 collector/rag-index.ts 가 만든다.
 * 벡터 파일(조각 6천여 개, 1.6MB)은 이 인스턴스 메모리에 두고 5분마다 바뀌었는지 본다. 계산은 몇 밀리초.
 */
import type { VectorHit, VectorSearch } from '../../../collector/lib/ask-core.ts';

interface Env { DATA?: R2Bucket; DB?: D1Database; OPENAI_API_KEY?: string }
interface Vectors { at: number; ver: string; dims: number; ids: string[]; scales: Float32Array; q: Int8Array }
let memo: Vectors | null = null;

async function loadVectors(env: Env): Promise<Vectors | null> {
  if (memo && Date.now() - memo.at < 300_000) return memo;
  const metaObj = await env.DATA!.get('ask/vectors.ids.json');
  if (!metaObj) return memo;
  const meta = await metaObj.json<{ dims: number; ver: string; ids: string[] }>();
  if (memo && memo.ver === meta.ver) { memo.at = Date.now(); return memo; }
  const binObj = await env.DATA!.get('ask/vectors.bin');
  if (!binObj) return memo;
  const buf = await binObj.arrayBuffer();
  const n = meta.ids.length;
  if (buf.byteLength !== n * (4 + meta.dims)) return memo;
  memo = { at: Date.now(), ver: meta.ver, dims: meta.dims, ids: meta.ids, scales: new Float32Array(buf.slice(0, n * 4)), q: new Int8Array(buf, n * 4) };
  return memo;
}

export const r2Vector = (env: Env): VectorSearch | undefined => {
  if (!env.OPENAI_API_KEY || !env.DATA || !env.DB) return undefined;
  return async (text, { count }) => {
    const v = await loadVectors(env);
    if (!v) return { hits: [], costUsd: 0 };
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST', headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'text-embedding-3-small', dimensions: v.dims, input: text.slice(0, 2000) }),
    });
    if (!res.ok) throw new Error(`임베딩 실패 ${res.status}`);
    const emb = (await res.json()) as { data: { embedding: number[] }[]; usage: { total_tokens: number } };
    const e = emb.data[0].embedding;
    const { dims, q, scales } = v;
    const scores = new Float32Array(v.ids.length);
    for (let i = 0; i < v.ids.length; i++) {
      let dot = 0;
      const off = i * dims;
      for (let j = 0; j < dims; j++) dot += q[off + j] * e[j];
      scores[i] = dot * scales[i];
    }
    const top = [...scores.keys()].sort((a, b) => scores[b] - scores[a]).slice(0, count);
    const ids = top.map((i) => v.ids[i]);
    const { results } = await env.DB!.prepare(`SELECT id, doc_type, doc_url, title, published_at, content FROM rag_chunks WHERE id IN (${ids.map(() => '?').join(', ')})`).bind(...ids)
      .all<{ id: string; doc_type: string; doc_url: string; title: string; published_at: string | null; content: string }>();
    const byId = new Map(results.map((r) => [r.id, r]));
    const hits: VectorHit[] = top.flatMap((i) => {
      const r = byId.get(v.ids[i]);
      return r ? [{ doc_type: r.doc_type, doc_url: r.doc_url, title: r.title, published_at: r.published_at, content: r.content, similarity: scores[i] }] : [];
    });
    return { hits, costUsd: (emb.usage.total_tokens / 1e6) * 0.02 };
  };
};
