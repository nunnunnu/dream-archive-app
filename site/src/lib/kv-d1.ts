/**
 * 예전 Cloudflare KV(REPORTS)를 쓰던 곳(데이터 고치기 edits, 응원법 채보 chart:*, 곡 목록 fanchant-index)을
 * D1 kv_store 표로 옮기면서, 부르는 쪽 코드는 그대로 두려고 KV 와 같은 모양(get·put·list·delete)으로 감쌌다.
 * KV 는 무료 쓰기가 하루 1,000번이라 막혔다. 읽기에 cacheTtl 을 주면 이 인스턴스 메모리에 그만큼 기억한다 (KV 엣지 캐시 대신).
 */
const memo = new Map<string, { at: number; ttl: number; value: string | null }>();

export interface KvLike {
  get(key: string): Promise<string | null>;
  get<T>(key: string, type: 'json'): Promise<T | null>;
  get<T>(key: string, opts: { type: 'json'; cacheTtl?: number }): Promise<T | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export function kvStore(env: { DB?: D1Database } | undefined): KvLike | undefined {
  const db = env?.DB;
  if (!db) return undefined;
  const nowIso = () => new Date().toISOString();
  async function raw(key: string, cacheTtl = 0): Promise<string | null> {
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < hit.ttl * 1000) return hit.value;
    const row = await db!.prepare('SELECT value FROM kv_store WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)').bind(key, nowIso()).first<{ value: string }>();
    const value = row?.value ?? null;
    if (cacheTtl > 0) memo.set(key, { at: Date.now(), ttl: cacheTtl, value });
    return value;
  }
  return {
    async get(key: string, opt?: 'json' | { type: 'json'; cacheTtl?: number }) {
      const v = await raw(key, typeof opt === 'object' ? opt.cacheTtl ?? 0 : 0);
      if (!opt || v == null) return v;
      try { return JSON.parse(v); } catch { return null; }
    },
    async put(key, value, opts) {
      const expires = opts?.expirationTtl ? new Date(Date.now() + opts.expirationTtl * 1000).toISOString() : null;
      await db.prepare('INSERT INTO kv_store (key, value, expires_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at, updated_at = excluded.updated_at')
        .bind(key, value, expires, nowIso()).run();
      memo.delete(key);
    },
    async delete(key) {
      await db.prepare('DELETE FROM kv_store WHERE key = ?').bind(key).run();
      memo.delete(key);
    },
    async list({ prefix, limit = 1000, cursor }) {
      const { results } = await db.prepare('SELECT key FROM kv_store WHERE key >= ? AND key < ? AND key > ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY key LIMIT ?')
        .bind(prefix, `${prefix}￿`, cursor ?? '', nowIso(), limit + 1).all<{ key: string }>();
      const page = results.slice(0, limit);
      const more = results.length > limit;
      return { keys: page.map((r) => ({ name: r.key })), list_complete: !more, ...(more ? { cursor: page.at(-1)!.key } : {}) };
    },
  } as KvLike;
}
