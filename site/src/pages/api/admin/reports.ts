/**
 * 어드민 제보 확인 (로그인한 운영자만, middleware.ts가 확인)
 *  GET  /api/admin/reports           확인 대기 제보 + 최근 처리한 제보 + 아직 반영 안 된 결정
 *  POST /api/admin/reports {id, action: 'approve'|'reject'|'cancel', note?}
 *  POST /api/admin/reports {id, action: 'toEvent'}  소식 제보를 일정 제보(add)로도 하나 더 만든다 (소식은 그대로, 새 일정 제보는 승인 결정까지 붙여서)
 *       결정은 D1 reports.decision 칸에 적어 두고, 다음 수집(15~30분)이 반영한다 (collector/lib/reports.ts applyReportDecisions)
 */
import type { APIRoute } from 'astro';
import { notAdmin } from '../../../lib/access';
import { dbReady, getReportRow, insertReports, listDone, listPending, setDecision, type DbEnv, type Report } from '../../../lib/reports-db';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
type Env = DbEnv;
const envOf = (locals: App.Locals) => (locals.runtime?.env ?? {}) as Env;

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.admin) return notAdmin();
  const env = envOf(locals);
  if (!dbReady(env)) return json({ ok: false, error: 'DB 설정이 없어요' }, 503);
  const since = new Date(Date.now() - 14 * 864e5).toISOString();
  const [{ reports: pending, decisions }, done] = await Promise.all([
    listPending(env),
    // 처리 시각 기준 최근 14일: 넉넉히 60일 안에 들어온 것을 읽어서 거른다
    listDone(env, new Date(Date.now() - 60 * 864e5).toISOString()),
  ]);
  const recent: Report[] = done
    .filter((r) => (r.reviewedAt ?? r.createdAt) >= since)
    .sort((a, b) => (b.reviewedAt ?? b.createdAt).localeCompare(a.reviewedAt ?? a.createdAt))
    .slice(0, 30);
  // 대기 제보를 세 갈래로: 사람이 볼 것 / 하루 한 번 배치가 판정할 것 / 다음 수집 때 AI가 판정할 것 (어드민에서 따로 보이게)
  const isBatch = (r: Report) => Boolean(r.batchJob) || /배치로/.test(r.reviewReason ?? '');
  const isAiSoon = (r: Report) => !r.reviewReason || /AI 판정을 기다려요|원문을 아직 읽지 못했어요/.test(r.reviewReason);
  const batch = pending.filter(isBatch);
  const ai = pending.filter((r) => !isBatch(r) && isAiSoon(r));
  const human = pending.filter((r) => !isBatch(r) && !isAiSoon(r));
  return json({ ok: true, pending: human, batch, ai, recent, decisions });
};

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.admin) return notAdmin();
  const env = envOf(locals);
  if (!dbReady(env)) return json({ ok: false, error: 'DB 설정이 없어요' }, 503);
  let b: { id?: unknown; action?: unknown; note?: unknown };
  try { b = await request.json(); } catch { return json({ ok: false, error: '형식이 올바르지 않아요' }, 400); }
  const id = typeof b.id === 'string' && /^[\w-]{4,40}$/.test(b.id) ? b.id : null;
  const action = b.action === 'approve' || b.action === 'reject' || b.action === 'cancel' || b.action === 'toEvent' ? b.action : null;
  if (!id || !action) return json({ ok: false, error: '형식이 올바르지 않아요' }, 400);
  if (action === 'toEvent') return toEvent(env, id, locals.admin?.email ?? '');
  const r = await getReportRow(env, id);
  if (!r) return json({ ok: false, error: '없는 제보예요' }, 404);
  if (action === 'cancel') {
    await setDecision(env, id, null);
    return json({ ok: true });
  }
  if (r.status !== 'pending') return json({ ok: false, error: '이미 처리된 제보예요' }, 409);
  const decision = { action, note: typeof b.note === 'string' ? b.note.trim().slice(0, 300) : '', at: new Date().toISOString(), by: locals.admin?.email ?? '' };
  await setDecision(env, id, decision);
  return json({ ok: true, decision });
};

/** 소식 제보 → 같은 내용의 일정 제보(add). id 는 원래 id + 'e' 라서 두 번 눌러도 하나만 생긴다 */
async function toEvent(env: Env, id: string, by: string) {
  const r = await getReportRow(env, id);
  if (!r) return json({ ok: false, error: '없는 제보예요' }, 404);
  if (r.type !== 'news') return json({ ok: false, error: '소식 제보만 일정으로 넣을 수 있어요' }, 400);
  const eventId = `${id}e`;
  const exists = await getReportRow(env, eventId);
  if (exists) return json({ ok: false, error: '이미 일정으로 넣었어요' }, 409);
  const pick = (k: string) => (typeof r[k] === 'string' ? r[k] as string : '');
  const title = pick('title') || String(r.message ?? '').slice(0, 80);
  if (!title) return json({ ok: false, error: '제목이 없어서 일정으로 넣을 수 없어요' }, 400);
  const now = new Date().toISOString();
  const report = {
    id: eventId, type: 'add', title, url: pick('url'), message: pick('message'), eventId: '', eventTitle: '',
    date: pick('date'), time: pick('time'), endDate: pick('endDate'), endTime: pick('endTime'),
    members: Array.isArray(r.members) ? r.members : [], fromNews: id, status: 'pending', createdAt: now,
  };
  // 운영자가 일정이라고 본 것이니 승인 결정을 같이 적는다 (다음 수집이 링크를 읽어 일정으로 넣음)
  const decision = { action: 'approve', note: `소식 제보 ${id}에서 일정으로`, at: now, by };
  await insertReports(env, [report], { decision });
  return json({ ok: true, id: eventId });
}
