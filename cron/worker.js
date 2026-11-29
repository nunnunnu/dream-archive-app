/**
 * 드림아카이브 수집 시계: GitHub 자체 예약은 제때 안 돌아서(몇 시간씩 빠짐) Cloudflare 예약 작업이 직접 실행을 요청한다.
 *   매시 정각 → full (기사·유튜브·빈칸 채우기·RAG 색인)
 *   30분 → fast (위버스 공지, 사이트 제보)
 *   15·45분 → 지난번 확인 뒤 새 제보·어드민 결정이 있을 때만 fast (D1 reports 를 바로 본다)
 *   3시간마다 50분 → backfill (과거 기사 채우기, 다 채우면 금방 끝남)
 *   새벽(한국 시간 2~7시) → 2시간에 한 번 정각 full만 (2·4·6시). 30분 fast·15·45분 제보 실행은 쉬고, 제보 신호는 7시 뒤로 미룬다
 *     (자정 티저 때문에 0~2시는 평소대로. 링크 찾기·backfill은 시각이 정해진 일이라 그대로)
 *   매일 한국 5:30 → batch (일주일 넘은 기사 OpenAI 배치: 어제 결과 반영 + 새로 보내기)
 *   5분마다 → 공개 직후 영상 링크 찾기 시각(app_state 'wake/links', 수집기가 올림)이 됐으면 links
 * 상태는 D1(app_state·reports, 연결 이름 DB)에 둔다 (KV는 쓰기 한도, Supabase는 전송량 한도로 막혀서 옮김)
 * 비밀값: GH_DISPATCH_TOKEN (dream-archive-app 저장소 Actions: Read and write 만 있는 토큰)
 */
const REPO = 'nunnunnu/dream-archive-app';

/** D1(연결 이름 DB): app_state 읽기·쓰기, 새 제보 확인 */
export function d1Store(db) {
  return {
    async get(key) {
      const row = await db.prepare('SELECT value FROM app_state WHERE key = ?').bind(key).first();
      return row ? JSON.parse(row.value) : null;
    },
    async put(key, value) {
      await db.prepare('INSERT INTO app_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
        .bind(key, JSON.stringify(value), new Date().toISOString()).run();
    },
    /** since 뒤에 들어온 제보나 어드민 결정이 있는지 */
    async newReports(since) {
      const row = await db.prepare("SELECT 1 AS x FROM reports WHERE created_at > ? OR json_extract(decision, '$.at') > ? LIMIT 1").bind(since, since).first();
      return Boolean(row);
    },
  };
}


const kstHour = (scheduledTime) => (new Date(scheduledTime).getUTCHours() + 9) % 24;
/** 새벽 쉬는 시간: 한국 시간 2시부터 7시 전까지 */
export const isQuiet = (scheduledTime) => { const h = kstHour(scheduledTime); return h >= 2 && h < 7; };

export function modeFor(cron, scheduledTime) {
  if (cron === '50 */3 * * *') return 'backfill';
  const minute = new Date(scheduledTime).getUTCMinutes();
  if (minute % 15 !== 0) return null; // 5·10·20분 등은 링크 찾기만
  if (isQuiet(scheduledTime)) {
    if (kstHour(scheduledTime) === 5 && minute === 30) return 'batch';
    return minute === 0 && kstHour(scheduledTime) % 2 === 0 ? 'full' : null;
  }
  return minute === 0 ? 'full' : 'fast';
}

/** 링크 찾기 시각 중 지난 10분 안에 온 것 (5분마다 보니까 한 번씩만 걸린다) */
export function dueLinkTimes(wake, scheduledTime) {
  const now = new Date(scheduledTime).getTime();
  return (wake?.times ?? []).filter((t) => { const at = Date.parse(t); return at <= now && at > now - 10 * 60_000; });
}

async function dispatch(env, mode) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/collect.yml/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'dream-archive-cron',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', inputs: { mode } }),
  });
  // 204면 성공. 실패는 Cloudflare 대시보드 로그에서 본다
  console.log(`dispatch ${mode}: ${res.status}${res.ok ? '' : ` ${(await res.text()).slice(0, 200)}`}`);
  return res.ok;
}

export function needsPendingReport(cron, scheduledTime) {
  if (cron === '50 */3 * * *') return false;
  const minute = new Date(scheduledTime).getUTCMinutes();
  return minute === 15 || minute === 45;
}

export default {
  async scheduled(event, env) {
    // 잠깐 멈춤: PAUSE_UNTIL(wrangler.toml, UTC ISO) 전에는 아무것도 부르지 않는다 (D1 무료 쓰기 한도 초과로 저장이 막힌 동안 등). 그 시각이 지나면 저절로 다시 돈다
    const pauseUntil = Date.parse(env.PAUSE_UNTIL ?? '');
    if (pauseUntil && event.scheduledTime < pauseUntil) return;
    const store = env.STORE ?? d1Store(env.DB);
    // 공개 직후 영상 링크 찾기: 찾을 시각이 됐으면 (보낸 시각은 따로 적어서 두 번 띄우지 않음, 2시간 지난 기록은 지움)
    if (event.cron !== '50 */3 * * *') {
      const wake = await store.get('wake/links').catch(() => null);
      const due = dueLinkTimes(wake, event.scheduledTime);
      if (due.length) {
        const sent = (await store.get('wake/links-sent').catch(() => null)) ?? {};
        const fresh = due.filter((t) => !sent[t]);
        if (fresh.length && (await dispatch(env, 'links'))) {
          const now = new Date(event.scheduledTime).getTime();
          const kept = Object.fromEntries(Object.entries(sent).filter(([t]) => Date.parse(t) > now - 2 * 3600_000));
          for (const t of fresh) kept[t] = new Date(now).toISOString();
          await store.put('wake/links-sent', kept).catch((err) => console.log(`링크 기록 실패: ${err.message}`));
        }
      }
    }
    const mode = modeFor(event.cron, event.scheduledTime);
    if (!mode) return;
    const conditional = needsPendingReport(event.cron, event.scheduledTime);
    if (conditional) {
      // 지난번 확인 시각 뒤에 새 제보·어드민 결정이 있을 때만. 확인 시각은 dispatch 전 시각으로 적어서 그 사이 들어온 것은 다음에 잡힌다
      const checkedAt = new Date(event.scheduledTime).toISOString();
      const last = (await store.get('wake/reports').catch(() => null))?.at ?? new Date(event.scheduledTime - 30 * 60_000).toISOString();
      const fresh = await store.newReports(last).catch((err) => { console.log(`제보 확인 실패: ${err.message}`); return false; });
      if (!fresh) {
        console.log('skip fast: no new report');
        return;
      }
      if (await dispatch(env, mode)) await store.put('wake/reports', { at: checkedAt }).catch(() => {});
      return;
    }
    await dispatch(env, mode);
  },
};
