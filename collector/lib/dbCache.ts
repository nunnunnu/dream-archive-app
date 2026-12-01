/**
 * 큰 표를 실행 사이에 로컬 파일(.cache/db/)로 들고 다니고, 지난번 뒤에 바뀐 행만 DB에서 읽는다.
 * 전에는 실행마다 기사·AI 결과·영상·원문을 통째로 읽어 한 번에 약 20MB, 하루 1GB 가까이 DB 전송량을 썼다 (Supabase 무료 5GB 초과로 막힘).
 *  - Actions 는 실행 사이에 .cache/db 를 캐시로 넘긴다 (.github/workflows/collect.yml)
 *  - 원문·제보가 들어 있어 STATE_KEY 가 있으면 암호화해서 저장한다 (공개 레포의 캐시)
 *  - 일주일에 한 번은 통째로 다시 읽는다 (지운 행 정리)
 * 행마다 바뀔 때 함께 바뀌는 시각 칸(updated_at 등)이 있어야 한다.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './store.ts';

const DIR = join(ROOT, '.cache', 'db');
const FULL_EVERY_MS = 7 * 864e5;
const key = () => (process.env.STATE_KEY ? createHash('sha256').update(process.env.STATE_KEY).digest() : null);

interface CacheFile<R> { fullAt: string; maxTs: string; rows: Record<string, R> }

function load<R>(name: string): CacheFile<R> | null {
  const path = join(DIR, `${name}.json${key() ? '.enc' : ''}`);
  if (!existsSync(path)) return null;
  try {
    const raw = readFileSync(path);
    const k = key();
    if (!k) return JSON.parse(raw.toString('utf8'));
    const iv = raw.subarray(0, 12), tag = raw.subarray(12, 28);
    const d = createDecipheriv('aes-256-gcm', k, iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch {
    return null; // 깨졌거나 키가 바뀌었으면 통째로 다시 읽는다
  }
}

let warnedNoKey = false;
function save<R>(name: string, file: CacheFile<R>) {
  mkdirSync(DIR, { recursive: true });
  const body = Buffer.from(JSON.stringify(file), 'utf8');
  const k = key();
  // 공개 레포 Actions 캐시에 원문·제보를 평문으로 남기지 않는다: Actions 에서 STATE_KEY 가 없으면 캐시를 쓰지 않는다 (다음 실행이 통째로 읽음)
  if (!k && process.env.GITHUB_ACTIONS) {
    if (!warnedNoKey) { console.warn('STATE_KEY 가 없어 DB 로컬 캐시를 저장하지 않아요 (Actions 비밀값에 STATE_KEY 를 넣어 주세요)'); warnedNoKey = true; }
    return;
  }
  if (!k) return writeFileSync(join(DIR, `${name}.json`), body);
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([c.update(body), c.final()]);
  writeFileSync(join(DIR, `${name}.json.enc`), Buffer.concat([iv, c.getAuthTag(), enc]));
}

/** 이 실행에서 이미 맞춘 표는 다시 묻지 않는다 */
const synced = new Map<string, unknown[]>();

/**
 * 표 하나를 로컬 캐시와 맞춰서 전체 행을 돌려준다.
 * fetch(since): since 가 null 이면 전체, 아니면 시각 칸이 since 이상인 행만 (같은 시각 행을 놓치지 않게 '이상'으로 묻고 키로 겹침을 없앤다)
 */
export async function syncTable<R>(name: string, opts: { keyOf: (r: R) => string; tsOf: (r: R) => string; now?: Date }, fetch: (since: string | null) => Promise<R[]>): Promise<R[]> {
  const memo = synced.get(name);
  if (memo) return memo as R[];
  const now = opts.now ?? new Date();
  const cached = load<R>(name);
  const full = !cached || now.getTime() - Date.parse(cached.fullAt) > FULL_EVERY_MS;
  const fresh = await fetch(full ? null : cached!.maxTs);
  const rows: Record<string, R> = full ? {} : cached!.rows;
  let maxTs = full ? '' : cached!.maxTs;
  for (const r of fresh) {
    rows[opts.keyOf(r)] = r;
    const ts = opts.tsOf(r) ?? '';
    if (ts > maxTs) maxTs = ts;
  }
  save(name, { fullAt: full ? now.toISOString() : cached!.fullAt, maxTs, rows });
  const out = Object.values(rows);
  synced.set(name, out);
  return out;
}

/** 이 실행에서 쓴 행을 캐시에도 바로 반영 (다음 읽기에서 지난 모습이 나오지 않게). 실제 DB 쓰기는 부르는 쪽이 한다 */
export function touchCached<R>(name: string, keyOf: (r: R) => string, rows: R[]) {
  const memo = synced.get(name) as R[] | undefined;
  if (!memo) return;
  const byKey = new Map(memo.map((r) => [keyOf(r), r]));
  for (const r of rows) byKey.set(keyOf(r), r);
  synced.set(name, [...byKey.values()]);
}

/** 테스트용: 이 실행의 기억 지우기 */
export const resetSynced = () => synced.clear();
