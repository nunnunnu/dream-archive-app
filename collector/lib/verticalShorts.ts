/**
 * 세로 쇼츠 판별: 유튜브는 세로 영상에만 세로 썸네일(i.ytimg.com/vi/<id>/oar2.jpg)을 준다 (가로 영상은 404).
 * 길이·해시태그만으로는 짧은 가로 영상("NCT 2023 CONNECTION")과 세로 쇼츠를 못 가른다.
 * 짧은 영상 후보(isShortForm)만 한 번씩 확인하고 상태 'youtube/vertical'에 저장해 다시 묻지 않는다. 실행 한 번에 300개까지.
 */
import type { Repo } from './repo.ts';
import type { Video } from './youtube.ts';

export const verticalThumb = (id: string) => `https://i.ytimg.com/vi/${id}/oar2.jpg`;

export async function checkVertical(repo: Repo, candidates: Video[], maxChecks = Number(process.env.VERTICAL_MAX_CHECKS ?? 300)): Promise<Set<string>> {
  const saved = await repo.getState<Record<string, 0 | 1>>('youtube/vertical', {});
  const todo = [...new Set(candidates.map((v) => v.videoId))].filter((id) => !(id in saved)).slice(0, maxChecks);
  let changed = false;
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (id) => {
      const res = await fetch(verticalThumb(id), { method: 'HEAD', signal: AbortSignal.timeout(10_000) }).catch(() => null);
      // 200 세로, 404 가로. 그 밖(네트워크 오류·429)은 저장하지 않고 다음 실행에 다시
      if (res && (res.status === 200 || res.status === 404)) { saved[id] = res.status === 200 ? 1 : 0; changed = true; }
    }));
  }
  if (changed) await repo.putState('youtube/vertical', saved);
  return new Set(Object.entries(saved).filter(([, v]) => v === 1).map(([id]) => id));
}
