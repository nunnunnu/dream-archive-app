/**
 * 사이트 잠금(SITE_LOCK=1, wrangler.toml): 어드민에 로그인한 브라우저(CF_Authorization 쿠키)만 볼 수 있고 나머지는 "잠시 닫혀 있어요".
 * Grok 제보 받기(/api/report)와 중복 확인용 일정 검색(/api/events/search, 맞는 일정 최대 20개)은 연다. 로그인 쿠키는 Access가 걸린 dream-archive.pages.dev 에만 생기니 볼 때는 그 주소로.
 *
 * ADMIN_HOST_ONLY=1: ADMIN_HOST(pages.dev)·미리보기 주소는 어드민 전용. 일반 방문은 403으로 막는다 (공개 주소는 dreamlog.kro.kr)
 * (어드민 경로, 로그인한 운영자, 제보 받기·일정 검색은 그대로 둔다).
 *
 * 어드민(/admin, /api/admin/*)은 Cloudflare Access 로그인을 거친 요청만 통과시킨다.
 * Access가 앞에서 막아 주지만, 설정이 빠지거나 틀려도 데이터가 열리지 않게 여기서 증명을 한 번 더 확인한다.
 */
import { defineMiddleware } from 'astro:middleware';
import { accessConfig, checkAccess, isAdminPath, tokenFrom } from './lib/access';
import { pickLang } from './lib/i18n';

const deny = (msg: string, api: boolean) => api
  ? new Response(JSON.stringify({ ok: false, error: msg }), { status: 403, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } })
  : new Response(msg, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });

// 잠금 중에도 여는 주소: Grok 제보 받기, 제보 전 중복 확인용 일정 검색
const LOCK_OPEN = new Set(['/api/report', '/api/events/search']);
const LOCKED_HTML = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>잠시 닫혀 있어요</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,sans-serif;background:#f3f2ee;color:#161616}@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}p{margin:0;padding:0 16px;text-align:center;font-size:16px}</style></head><body><p>사이트를 잠시 닫아 두었어요.</p></body></html>';
const locked = (api: boolean) => new Response(api ? JSON.stringify({ ok: false, error: '사이트를 잠시 닫아 두었어요' }) : LOCKED_HTML, {
  status: 503, headers: { 'content-type': api ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'retry-after': '3600' },
});

// pages.dev 주소(미리보기 <해시>.dream-archive.pages.dev 포함)인지
const onAdminHost = (host: string, adminHost: string) => host === adminHost || host.endsWith(`.${adminHost}`);

export const onRequest = defineMiddleware(async (ctx, next) => {
  const url = new URL(ctx.request.url);
  const path = url.pathname;
  const env = ctx.locals.runtime?.env;
  if (!isAdminPath(path)) {
    // 화면 언어 (쿠키 lang → 브라우저 언어). API(제보·검색·물어보기)는 한국어 그대로
    if (!path.startsWith('/api/')) ctx.locals.lang = pickLang(ctx.request);
    const adminHost = env?.ADMIN_HOST?.trim();
    if (env?.ADMIN_HOST_ONLY === '1' && adminHost && onAdminHost(url.hostname, adminHost) && !LOCK_OPEN.has(path)) {
      const cfg = accessConfig(env);
      const admin = cfg && 'email' in (await checkAccess(tokenFrom(ctx.request), cfg));
      if (!admin) return deny('접근할 수 없는 주소예요', path.startsWith('/api/') || path.startsWith('/data/'));
    }
    if (ctx.locals.runtime?.env?.SITE_LOCK === '1' && !LOCK_OPEN.has(path)) {
      const cfg = accessConfig(ctx.locals.runtime?.env);
      const ok = cfg && 'email' in (await checkAccess(tokenFrom(ctx.request), cfg));
      if (!ok) return locked(path.startsWith('/api/') || path.startsWith('/data/'));
      const res = await next();
      res.headers.set('cache-control', 'no-store');
      res.headers.set('x-robots-tag', 'noindex');
      return res;
    }
    return next();
  }
  const api = path.startsWith('/api/');
  // Access는 ADMIN_HOST(pages.dev 주소)에만 걸려 있다. 다른 주소(dreamlog.kro.kr 등)로 온 어드민 화면은 그쪽으로 넘긴다
  const adminHost = ctx.locals.runtime?.env?.ADMIN_HOST?.trim();
  if (adminHost && url.hostname !== adminHost && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    if (api) return deny(`어드민은 https://${adminHost}/admin 에서만 쓸 수 있어요`, api);
    return Response.redirect(`https://${adminHost}${path}${url.search}`, 302);
  }
  const cfg = accessConfig(ctx.locals.runtime?.env);
  if (!cfg) return deny('어드민 로그인 설정(ACCESS_TEAM_DOMAIN·ACCESS_AUD)이 아직 없어요', api);
  const checked = await checkAccess(tokenFrom(ctx.request), cfg);
  if (!('email' in checked)) return deny(`로그인한 운영자만 볼 수 있어요 (${checked.reason})`, api);
  ctx.locals.admin = { email: checked.email };
  const res = await next();
  res.headers.set('cache-control', 'no-store');
  res.headers.set('x-robots-tag', 'noindex');
  return res;
});
