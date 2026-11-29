/** 기존 일정 선택용 검색: 공개 events.json 에서 찾는다 */
import type { APIRoute } from 'astro';
import { loadPublic } from '../../../lib/data';

interface EventRow {
  id: string; date: string; time: string | null; endDate?: string | null; end_date?: string | null;
  endTime?: string | null; end_time?: string | null; title: string; step: string; members: string[];
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const norm = (s: string) => s.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
const shape = (e: EventRow) => ({ id: e.id, date: e.date, time: e.time, endDate: e.endDate ?? e.end_date ?? null, endTime: e.endTime ?? e.end_time ?? null, title: e.title, step: e.step, members: e.members ?? [] });

export const GET: APIRoute = async ({ request, locals }) => {
  const q = new URL(request.url).searchParams.get('q')?.trim().slice(0, 80) ?? '';
  if (q.length < 2) return json({ events: [] });
  let rows: EventRow[] = [];
  if (!rows.length) {
    const data = await loadPublic<{ events: EventRow[] }>(locals, 'events.json', { events: [] });
    const needle = norm(q);
    rows = data.events.filter((e) => norm(`${e.date} ${e.title} ${e.step} ${e.members.join(' ')}`).includes(needle)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20);
  }
  return json({ events: rows.map(shape) });
};
