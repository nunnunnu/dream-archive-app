/**
 * Cloudflare R2 (파일 저장소): 사이트 데이터(site/)·물어보기 자료(ask/) 버킷 dream-archive-data.
 * Supabase Storage 를 대신한다 (내려주기 전송량이 무료라 방문자가 많아도 막히지 않음). 사이트는 R2 연결(DATA)로 바로 읽는다.
 * 수집기는 Cloudflare API 로 올린다 (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN: Workers R2 Storage Edit 권한).
 */
export const R2_BUCKET = process.env.R2_BUCKET ?? 'dream-archive-data';

const base = () => {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CF_ACCOUNT_ID;
  if (!account) throw new Error('R2: CLOUDFLARE_ACCOUNT_ID 가 필요해요');
  return `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${R2_BUCKET}/objects`;
};
const auth = () => ({ authorization: `Bearer ${process.env.CLOUDFLARE_API_TOKEN ?? process.env.CF_API_TOKEN ?? ''}` });
const path = (key: string) => key.split('/').map(encodeURIComponent).join('/');

async function call(url: string, init: RequestInit, what: string): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { ...init, headers: { ...auth(), ...(init.headers ?? {}) } });
    if ((res.status === 429 || res.status >= 500) && attempt < 4) { await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt)); continue; }
    if (!res.ok && res.status !== 404) throw new Error(`R2 ${what} 실패 ${res.status}: ${(await res.text()).slice(0, 160)}`);
    return res;
  }
}

export async function r2Put(key: string, body: string | Buffer, contentType: string): Promise<void> {
  await call(`${base()}/${path(key)}`, { method: 'PUT', headers: { 'content-type': contentType }, body: typeof body === 'string' ? body : new Uint8Array(body) }, `올리기 ${key}`);
}

/** 없으면 null */
export async function r2GetText(key: string): Promise<string | null> {
  const res = await call(`${base()}/${path(key)}`, { method: 'GET' }, `읽기 ${key}`);
  return res.status === 404 ? null : res.text();
}

export async function r2Delete(key: string): Promise<void> {
  await call(`${base()}/${path(key)}`, { method: 'DELETE' }, `지우기 ${key}`);
}

/** prefix 아래 파일 전부 (이름·마지막으로 바뀐 시각) */
export async function r2List(prefix: string): Promise<{ key: string; lastModified: string }[]> {
  const out: { key: string; lastModified: string }[] = [];
  let cursor = '';
  for (;;) {
    const q = new URLSearchParams({ prefix, per_page: '1000', ...(cursor ? { cursor } : {}) });
    const res = await call(`${base()}?${q}`, { method: 'GET' }, `목록 ${prefix}`);
    const body = await res.json() as { result?: { key: string; last_modified: string }[]; result_info?: { cursor?: string; is_truncated?: boolean } };
    out.push(...(body.result ?? []).map((o) => ({ key: o.key, lastModified: o.last_modified })));
    cursor = body.result_info?.is_truncated ? body.result_info.cursor ?? '' : '';
    if (!cursor) return out;
  }
}
