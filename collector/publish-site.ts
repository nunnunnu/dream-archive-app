/**
 * 사이트 데이터 올리기 (배포 없이 사이트에 반영): npm run publish:site
 *  - data/public 의 사이트용 파일 → Cloudflare R2 버킷 dream-archive-data 의 site/ (사이트가 R2 연결로 바로 읽음)
 *    파일 이름에 내용 지문을 붙여 올리고(events.3f2a9c1d.json, 바뀌지 않으니 오래 캐시해도 됨),
 *    manifest.json 에 "원래 이름 → 지문 이름"을 적는다. 사이트는 manifest 만 짧게 캐시하고 읽는다.
 *  - 질문 자료 묶음(공지·기사 원문 포함) → 같은 버킷 ask/ (index.json + version.txt). 버킷은 공개 주소가 없고 사이트 서버만 읽는다
 *  - 물어보기 "오늘 기준 데이터" 통계 → site/ask-stats.json
 * 바뀐 파일만 올리고, manifest 에 없는 지난 파일은 하루 뒤에 지운다.
 * 필요한 값(.env / Actions secrets): CLOUDFLARE_API_TOKEN(R2·KV 권한), CLOUDFLARE_ACCOUNT_ID, 수집 상태는 STORE=d1
 */
import './lib/env.ts';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { loadAskData } from './lib/ask.ts';
import { syncFanchant } from './lib/fanchant-publish.ts';
import { r2Delete, r2GetText, r2List, r2Put } from './lib/r2.ts';
import { JsonRepo } from './lib/repo.ts';
import { ROOT } from './lib/store.ts';

if (!process.env.CLOUDFLARE_ACCOUNT_ID || !process.env.CLOUDFLARE_API_TOKEN) {
  console.error('CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN 이 필요해요 (R2 올리기)');
  process.exit(1);
}
const SITE = 'site/';
const PUBLIC_DIR = join(ROOT, 'data', 'public');
// 사이트가 쓰는 파일만 (확인 대기·추측 목록 등 내부용은 올리지 않는다)
const INCLUDE = /^(events|feed|tags|meta|site|eras|series|discography|members)\.json$|^(eras|series|events|fanchant)\/[^/]+\.json$|^calendar\/.+\.ics$/;

const sha = (b: Buffer | string) => createHash('sha1').update(b).digest('hex').slice(0, 12);
const typeOf = (p: string) => (p.endsWith('.ics') ? 'text/calendar; charset=utf-8' : 'application/json; charset=utf-8');

async function upload(path: string, body: Buffer | string, type: string) {
  await r2Put(`${SITE}${path}`, body, type);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [relative(PUBLIC_DIR, p).split('\\').join('/').normalize('NFC')];
  });
}

// Cloudflare (KV): 응원법 채보 읽기 (질문 자료는 아래 비공개 버킷으로)
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const toml = existsSync(join(ROOT, 'site', 'wrangler.toml')) ? readFileSync(join(ROOT, 'site', 'wrangler.toml'), 'utf8') : '';
const ns = process.env.CF_KV_REPORTS_ID ?? toml.match(/binding\s*=\s*"REPORTS"\s*\nid\s*=\s*"([0-9a-f]{32})"/)?.[1];

// 응원법 채보: 어드민에서 공개(verified)로 바꾼 것만 data/public/fanchant/ 로
if (account && token && ns) {
  const slugs = existsSync(join(PUBLIC_DIR, 'members.json')) ? ((JSON.parse(readFileSync(join(PUBLIC_DIR, 'members.json'), 'utf8')) as { members?: { slug: string }[] }).members ?? []).map((m) => m.slug) : [];
  for (const line of await syncFanchant(ROOT, { accountId: account, token, namespaceId: ns }, slugs)) console.log(line);
}

const prev = JSON.parse((await r2GetText(`${SITE}manifest.json`)) ?? 'null') as { version?: string; files: Record<string, string> } | null;
const files: Record<string, string> = {};
const todo: { hashed: string; body: Buffer; type: string }[] = [];
for (const rel of walk(PUBLIC_DIR).filter((p) => INCLUDE.test(p)).sort()) {
  const body = readFileSync(join(PUBLIC_DIR, rel));
  // 저장 이름은 영문·숫자만 (예전 Supabase Storage가 한글 이름을 받지 않아서 생긴 규칙, 그대로 둔다): 폴더/이름지문.내용지문.확장자
  const dot = rel.lastIndexOf('.');
  const slash = rel.lastIndexOf('/');
  const base = rel.slice(slash + 1, dot);
  const name = /^[\w.-]+$/.test(base) ? base : `n${sha(base)}`;
  const hashed = `${rel.slice(0, slash + 1)}${name}.${sha(body)}${rel.slice(dot)}`;
  files[rel] = hashed;
  if (prev?.files[rel] !== hashed) todo.push({ hashed, body, type: typeOf(rel) });
}
// 바뀐 파일만, 8개씩 동시에 올린다 (처음엔 전부라 하나씩 올리면 7분 넘게 걸렸다)
const queue = [...todo];
await Promise.all(Array.from({ length: 8 }, async () => { for (let x = queue.shift(); x; x = queue.shift()) await upload(x.hashed, x.body, x.type); }));
const uploaded = todo.length;
const version = sha(JSON.stringify(files));
const manifest = { version, updatedAt: new Date().toISOString(), files };
if (!prev || prev.version !== version) await upload('manifest.json', JSON.stringify(manifest), 'application/json; charset=utf-8');
console.log(`사이트 데이터: 파일 ${Object.keys(files).length}개 중 ${uploaded}개 올림 (버전 ${version})`);

// 지난 파일 정리: manifest 에 없고 하루 넘은 것 (읽던 중인 방문자가 있을 수 있어 바로 지우지 않는다)
const keep = new Set(['manifest.json', 'ask-stats.json', ...Object.values(files)]);
const old = (await r2List(SITE)).filter((o) => !keep.has(o.key.slice(SITE.length).normalize('NFC')) && Date.now() - Date.parse(o.lastModified) > 864e5).map((o) => o.key);
for (const k of old) await r2Delete(k);
if (old.length) console.log(`지난 파일 ${old.length}개 지움`);

// 질문 자료 묶음 → R2 ask/ (공개 주소 없음, 사이트 /api/ask 가 R2 연결로 읽고 버전마다 메모리·Cloudflare 캐시에 둔다)
{
  const data = await loadAskData(new JsonRepo(), { articleDays: Number(process.env.ASK_INDEX_ARTICLE_DAYS ?? 120) });
  const index = JSON.stringify({
    generatedAt: new Date().toISOString(),
    ...data,
    events: data.events.map((e) => ({ id: e.id, date: e.date, time: e.time, endDate: e.endDate, title: e.title, step: e.step, kind: e.kind, members: e.members, timezone: e.timezone, kst: e.kst, abroad: e.abroad, evidence: e.evidence?.slice(0, 200), sources: e.sources.slice(0, 2).map((s) => ({ url: s.url, type: s.type })) })),
  });
  const ver = sha(index.replace(/"generatedAt":"[^"]+"/, ''));
  try {
    const cur = (await r2GetText('ask/version.txt')) ?? '';
    if (cur.trim() !== ver) {
      // 묶음 먼저, 버전은 나중 (사이트가 새 버전을 보면 묶음도 이미 새것)
      await r2Put('ask/index.json', index, 'application/json; charset=utf-8');
      await r2Put('ask/version.txt', ver, 'text/plain; charset=utf-8');
      console.log(`질문 자료 묶음 → R2 (${(index.length / 1e6).toFixed(1)}MB, 버전 ${ver})`);
    } else console.log('질문 자료 묶음: 바뀐 것 없음');
  } catch (err) {
    // 사이트 데이터는 이미 올렸으니 실행은 실패시키지 않는다 (물어보기만 지난 자료로)
    console.warn(`질문 자료 올리기 실패: ${(err as Error).message} → 물어보기는 지난 자료로 답해요`);
  }
  // 물어보기 화면의 "오늘 기준 데이터" 카드 (마지막 수집 시각·자료 수·확인 대기 수): 숫자뿐이라 공개 버킷
  const count = (k: string) => data.docs.filter((d) => d.kind === k).length;
  const stats = {
    collectedAt: new Date().toISOString(), notices: count('notice'), articles: count('article'), videos: count('video'),
    events: data.events.length, review: data.events.filter((e) => e.status === 'needs-check').length,
    submissions: data.events.filter((e) => e.sources.some((x) => x.type === 'submission')).length,
  };
  await upload('ask-stats.json', JSON.stringify(stats), 'application/json; charset=utf-8').catch((err) => console.log(`물어보기 통계 올리기 실패: ${(err as Error).message}`));
}
