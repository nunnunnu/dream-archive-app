/// <reference types="astro/client" />
interface KV {
  get(key: string): Promise<string | null>;
  get<T>(key: string, type: 'json'): Promise<T | null>;
  /** cacheTtl(초, 60 이상): 엣지에서 그만큼 캐시해서 읽는다 */
  get<T>(key: string, opts: { type: 'json'; cacheTtl?: number }): Promise<T | null>;
  put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}
/** Cloudflare R2 연결 (쓰는 것만) */
interface R2ObjectBody { body: ReadableStream; httpMetadata?: { contentType?: string }; text(): Promise<string>; json<T = unknown>(): Promise<T>; arrayBuffer(): Promise<ArrayBuffer> }
interface R2Bucket { get(key: string): Promise<R2ObjectBody | null> }
/** Cloudflare D1 연결 (쓰는 것만) */
interface D1Result<T = Record<string, unknown>> { results: T[]; meta?: { changes?: number } }
interface D1PreparedStatement { bind(...values: unknown[]): D1PreparedStatement; all<T = Record<string, unknown>>(): Promise<D1Result<T>>; first<T = Record<string, unknown>>(): Promise<T | null>; run(): Promise<D1Result> }
interface D1Database { prepare(sql: string): D1PreparedStatement; batch(statements: D1PreparedStatement[]): Promise<D1Result[]> }
interface Env {
  SITE_DATA_URL?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  GROQ_SMALL_MODEL?: string;
  GROQ_RERANK_MODEL?: string;
  OPENAI_API_KEY?: string;
  OPENAI_FALLBACK_MODEL?: string;
  ASK_MODEL?: string;
  ASK_DAILY_LIMIT?: string;
  /** IP 열쇠를 HMAC으로 만드는 비밀값 (lib/ask-shared.ts clientKey). 없으면 그냥 해시 */
  IP_HASH_SECRET?: string;
  ASK_ALLOW_NO_KV?: string;
  /** 사이트 데이터·물어보기 자료 (R2 dream-archive-data) */
  DATA?: R2Bucket;
  /** 제보·수집 상태 (D1 dream-archive) */
  DB?: D1Database;
  /** 여러 건 제보(Grok 등) 토큰. Pages secret */
  REPORT_BULK_TOKEN?: string;
  /** 어드민 로그인(Cloudflare Access): 팀 도메인(예: xxx.cloudflareaccess.com)과 앱 AUD 태그. 비밀값 아님 */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  /** 어드민을 여는 주소 (Access가 걸린 곳). 다른 주소로 온 /admin 은 여기로 넘긴다 */
  ADMIN_HOST?: string;
  /** "1"이면 ADMIN_HOST(미리보기 주소 포함)는 어드민 전용: 일반 방문은 403 */
  ADMIN_HOST_ONLY?: string;
  /** "1"이면 사이트 잠금 (middleware.ts) */
  SITE_LOCK?: string;
}
type Runtime = import('@astrojs/cloudflare').Runtime<Env>;
declare namespace App {
  interface Locals extends Runtime {
    /** 어드민 경로에서 로그인 확인을 통과한 운영자 */
    admin?: { email: string };
    /** 화면 언어 (middleware, lib/i18n.ts). 어드민·API는 없음(한국어) */
    lang?: import('./lib/i18n').Lang;
  }
}
