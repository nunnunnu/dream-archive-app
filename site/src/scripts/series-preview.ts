/**
 * 시리즈 미리보기 (pages/series/[id].astro)
 *  - data-pv-mode="side": 넓은 화면은 오른쪽 패널, 좁은 화면(900px 이하)은 아래에서 올라오는 창
 *  - data-pv-mode="modal": 가운데 창 (휴대폰은 화면 가득)
 * 유튜브는 재생을 눌렀을 때만 공식 플레이어(youtube-nocookie)를 넣고, X 는 공식 임베드(widgets.js)를 그 글을 고를 때만 불러온다.
 * 종류 칩(회차형), 연도·멤버 칩(모아보기형) 거르기도 여기서.
 * data-pv-start="none"(소식): 처음엔 패널을 비워 두고, 고르면 root 에 pv-open 을 붙여 열고, 닫으면 다시 닫는다.
 */
type Win = Window & { twttr?: { widgets?: { load: (el?: Element) => Promise<unknown> } }; instgrm?: { Embeds: { process: () => void } } };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const narrow = () => window.matchMedia('(max-width: 900px)').matches;
const LABEL: Record<string, string> = { shorts: '쇼츠', video: '영상', x: '게시물' }; // X 는 아이콘(𝕏)이 앞에 붙는다

/** 인스타그램 주소 → 게시물 코드 (릴스인지) */
const igCode = (url: string) => { const m = url.match(/instagram\.com\/(p|reel|reels|tv)\/([\w-]+)/); return m ? { code: m[2], reel: m[1] !== 'p' } : null; };
// 인스타그램 임베드는 자기 높이를 부모에 알려 준다 ({type:'MEASURE', details:{height}}) → 릴스 틀 높이를 맞춘다 (아래 흰 공간·잘림 없게)
window.addEventListener('message', (ev) => {
  if (ev.origin !== 'https://www.instagram.com') return;
  let d: { type?: string; details?: { height?: number } } | null = null;
  try { d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data; } catch { return; }
  if (d?.type !== 'MEASURE' || !d.details?.height) return;
  for (const f of document.querySelectorAll<HTMLIFrameElement>('.pv-reel iframe')) {
    if (f.contentWindow !== ev.source) continue;
    const box = f.parentElement!;
    box.style.height = `${Math.ceil(d.details.height)}px`;
    // 재생이 막힌 릴스(광고·음원 등, 올린 쪽 설정)는 아래 좋아요·댓글 칸 없이 짧게 온다 (막힘 약 400px, 재생됨 약 650px)
    if (d.details.height < 520 && !box.nextElementSibling?.classList.contains('pv-note')) box.insertAdjacentHTML('afterend', '<p class="pv-note">올린 계정이 다른 사이트 재생을 막아 둔 릴스예요. 아래 인스타그램에서 보기를 눌러 주세요.</p>');
  }
});
let igLoading: Promise<void> | null = null;
function loadIg(): Promise<void> {
  if ((window as Win).instgrm) return Promise.resolve();
  igLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://www.instagram.com/embed.js';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => { igLoading = null; reject(new Error('인스타그램 임베드를 불러오지 못했어요')); };
    document.head.appendChild(s);
  });
  return igLoading;
}
let xLoading: Promise<void> | null = null;
function loadX(): Promise<void> {
  if ((window as Win).twttr?.widgets) return Promise.resolve();
  xLoading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://platform.twitter.com/widgets.js';
    s.async = true;
    s.charset = 'utf-8';
    s.onload = () => resolve();
    s.onerror = () => { xLoading = null; reject(new Error('X 임베드를 불러오지 못했어요')); };
    document.head.appendChild(s);
  });
  return xLoading;
}

for (const root of document.querySelectorAll<HTMLElement>('[data-pv-root]')) {
  const mode = root.dataset.pvMode as 'side' | 'modal';
  const startNone = root.dataset.pvStart === 'none';
  const panel = root.querySelector<HTMLElement>('[data-pv-panel]')!;
  const modal = root.querySelector<HTMLElement>('[data-pv-modal]');
  const visible = () => [...root.querySelectorAll<HTMLElement>('[data-pv]')].filter((el) => !el.closest('[hidden]'));
  let current: HTMLElement | null = null;
  let backdrop: HTMLElement | null = null;

  const isOverlay = () => mode === 'modal' || narrow();
  const open = () => {
    if (mode === 'modal') { modal!.hidden = false; }
    else {
      panel.classList.add('sheet-open');
      backdrop ??= Object.assign(document.createElement('div'), { className: 'pv-backdrop' });
      backdrop.onclick = close;
      document.body.appendChild(backdrop);
    }
    document.documentElement.classList.add('pv-lock');
  };
  function close() {
    // 재생 중인 영상은 멈춘다
    panel.querySelector('iframe')?.remove();
    if (mode === 'modal') modal!.hidden = true;
    else if (startNone) {
      panel.classList.remove('sheet-open'); backdrop?.remove();
      panel.innerHTML = ''; root.classList.remove('pv-open'); current?.classList.remove('is-active');
    } else { panel.classList.remove('sheet-open'); backdrop?.remove(); if (current) render(current, false); }
    document.documentElement.classList.remove('pv-lock');
    current?.focus({ preventScroll: true });
  }

  function render(el: HTMLElement, auto: boolean) {
    const { kind = 'video', yt = '', url = '', title = '', meta = '', site = '', thumb = '' } = el.dataset;
    const list = visible();
    const i = list.indexOf(el);
    const label = LABEL[kind] ?? (kind === 'ig' ? '게시물' : site || '게시물');
    const outLabel = yt ? '유튜브에서 보기' : kind === 'x' ? 'X에서 보기' : kind === 'ig' ? '인스타그램에서 보기' : `${site || '원문'}에서 보기`;
    let media = '';
    if (yt) media = `<button type="button" class="pv-media ${kind === 'shorts' ? 'tall' : 'wide'}" data-play><img src="${esc(thumb || `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`)}" alt="" /><span class="pv-play"><span aria-hidden="true">▶</span><em>${kind === 'shorts' ? '쇼츠 미리보기' : '미리보기'}</em></span></button>`;
    else if (kind === 'x') media = auto
      ? `<div class="pv-x"><blockquote class="twitter-tweet" data-dnt="true" data-conversation="none" data-lang="ko"><a href="${esc(url)}"></a></blockquote><p class="pv-wait">X 게시물을 불러오는 중이에요</p></div>`
      : `<div class="pv-x"><button type="button" class="pv-loadx" data-loadx>X 게시물 보기</button></div>`;
    // 인스타그램 릴스: 공식 임베드 주소를 정해진 비율 틀에 바로 넣는다 (embed.js 가 크기를 다시 잡는 동안 "더 보기" 띠가 영상 위로 올라오던 것). 누르면 이 안에서 재생
    else if (kind === 'ig' && igCode(url)?.reel) media = `<div class="pv-reel"><iframe src="https://www.instagram.com/reel/${esc(igCode(url)!.code)}/embed/" title="${esc(title || '인스타그램 릴스')}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen scrolling="no"></iframe></div>`;
    else if (kind === 'ig') media = `<div class="pv-x pv-ig"><blockquote class="instagram-media" data-instgrm-permalink="${esc(url.split('?')[0])}" data-instgrm-version="14"><a href="${esc(url)}"></a></blockquote><p class="pv-wait">인스타그램 게시물을 불러오는 중이에요</p></div>`;
    panel.innerHTML = `
      <div class="pv-top"><p class="pv-label"><i class="ki ki-${esc(kind)}" aria-hidden="true"></i>${esc(label)}</p>${isOverlay() || startNone ? '<button type="button" class="pv-close" data-close>닫기</button>' : ''}</div>
      ${media}
      <b class="pv-title">${esc(title)}</b>
      <small class="pv-meta">${esc(meta)}</small>
      <div class="pv-actions">
        ${i > 0 ? '<button type="button" class="pv-btn" data-prev>이전</button>' : ''}
        ${i >= 0 && i < list.length - 1 ? '<button type="button" class="pv-btn on" data-next>다음</button>' : ''}
        ${url ? `<a class="pv-btn out" href="${esc(url)}" target="_blank" rel="noopener">${outLabel} ↗</a>` : ''}
      </div>`;
    if (kind === 'x' && auto) showX();
    if (kind === 'ig' && !igCode(url)?.reel) showIg();
  }

  function showX() {
    const box = panel.querySelector<HTMLElement>('.pv-x');
    if (!box) return;
    if (!box.querySelector('blockquote')) {
      const url = current?.dataset.url ?? '';
      box.innerHTML = `<blockquote class="twitter-tweet" data-dnt="true" data-conversation="none" data-lang="ko"><a href="${esc(url)}"></a></blockquote><p class="pv-wait">X 게시물을 불러오는 중이에요</p>`;
    }
    const fail = () => { const w = box.querySelector('.pv-wait'); if (w) w.textContent = 'X 게시물을 불러오지 못했어요. 아래 X에서 보기를 눌러 주세요.'; };
    // 임베드 iframe 은 load() 가 끝난 뒤에 생기기도 한다 → 10초까지 기다렸다가 판단
    const watch = (left: number) => {
      if (!box.isConnected) return;
      if (box.querySelector('iframe')) { box.querySelector('.pv-wait')?.remove(); return; }
      if (left <= 0) { fail(); return; }
      setTimeout(() => watch(left - 1), 300);
    };
    loadX().then(() => (window as Win).twttr!.widgets!.load(box)).then(() => watch(33)).catch(fail);
  }

  function showIg() {
    const box = panel.querySelector<HTMLElement>('.pv-ig');
    if (!box) return;
    const fail = () => { const w = box.querySelector('.pv-wait'); if (w) w.textContent = '인스타그램 게시물을 불러오지 못했어요. 아래 인스타그램에서 보기를 눌러 주세요.'; };
    const watch = (left: number) => {
      if (!box.isConnected) return;
      if (box.querySelector('iframe')) { box.querySelector('.pv-wait')?.remove(); return; }
      if (left <= 0) { fail(); return; }
      setTimeout(() => watch(left - 1), 300);
    };
    loadIg().then(() => { (window as Win).instgrm!.Embeds.process(); watch(33); }).catch(fail);
  }

  function select(el: HTMLElement) {
    current?.classList.remove('is-active');
    current = el;
    el.classList.add('is-active');
    if (startNone) root.classList.add('pv-open');
    render(el, true);
    if (isOverlay()) open();
  }

  root.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    const item = t.closest<HTMLElement>('[data-pv]');
    if (item && root.contains(item) && !panel.contains(item)) { select(item); return; }
    if (t.closest('[data-close]')) { close(); return; }
    if (t.closest('[data-loadx]')) { showX(); return; }
    const step = t.closest('[data-prev]') ? -1 : t.closest('[data-next]') ? 1 : 0;
    if (step && current) {
      const list = visible();
      const next = list[list.indexOf(current) + step];
      if (next) { select(next); if (!isOverlay()) next.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
      return;
    }
    const play = t.closest<HTMLElement>('[data-play]');
    if (play && current?.dataset.yt) {
      const tall = play.classList.contains('tall');
      play.outerHTML = `<div class="pv-media ${tall ? 'tall' : 'wide'}"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(current.dataset.yt)}?autoplay=1&playsinline=1&rel=0" title="${esc(current.dataset.title ?? '영상')}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`;
    }
  });
  modal?.addEventListener('click', (ev) => { if (ev.target === modal) close(); });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if ((mode === 'modal' && !modal!.hidden) || panel.classList.contains('sheet-open') || (startNone && root.classList.contains('pv-open'))) close();
  });

  // 처음: 넓은 화면의 오른쪽 패널은 맨 위 항목을 (자동 재생·X 불러오기 없이) 보여 준다
  const first = visible()[0];
  if (mode === 'side' && first && !startNone) { current = first; first.classList.add('is-active'); render(first, false); }

  // ── 종류 칩 (회차형) ──
  const kindNav = document.querySelector<HTMLElement>('[data-kind-filter]');
  kindNav?.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-k]');
    if (!b) return;
    for (const x of kindNav.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    const k = b.dataset.k ?? '';
    for (const el of root.querySelectorAll<HTMLElement>('[data-pv]')) (el.closest('li') ?? el).hidden = Boolean(k) && el.dataset.kind !== k;
    for (const g of root.querySelectorAll<HTMLElement>('[data-group]')) {
      const n = g.querySelectorAll('li:not([hidden])').length;
      g.hidden = n === 0;
      const c = g.querySelector('[data-group-count]');
      if (c) c.textContent = String(n);
    }
    const sh = root.querySelector<HTMLElement>('[data-k-section="shorts"]');
    if (sh) sh.hidden = Boolean(k) && k !== 'shorts';
    if (mode === 'side' && (!current || current.closest('[hidden]'))) {
      const f = visible()[0];
      current?.classList.remove('is-active');
      current = f ?? null;
      if (f) { f.classList.add('is-active'); render(f, false); } else panel.innerHTML = '';
    }
  });

  // ── 연도·멤버 칩 (모아보기형) ──
  const years = document.querySelector<HTMLElement>('[data-years]');
  const memberNav = root.querySelector<HTMLElement>('[data-member-filter]');
  const countEl = root.querySelector<HTMLElement>('[data-visible-count]');
  const applyFilters = () => {
    const picked = memberNav ? [...memberNav.querySelectorAll<HTMLButtonElement>('button[data-m]:not(.mf-all)')].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.m!) : [];
    if (memberNav) memberNav.querySelector('.mf-all')!.setAttribute('aria-pressed', String(picked.length === 0));
    let shown = 0;
    for (const season of root.querySelectorAll<HTMLElement>('[data-season]')) {
      for (const month of season.querySelectorAll<HTMLElement>('[data-month]')) {
        let n = 0;
        for (const card of month.querySelectorAll<HTMLElement>('.vcard[data-members]')) {
          const ms = (card.dataset.members ?? '').split(',').filter(Boolean);
          const ok = picked.every((m) => ms.includes(m));
          card.hidden = !ok;
          if (ok) n++;
        }
        month.hidden = n === 0;
        const c = month.querySelector('[data-month-count]');
        if (c) c.textContent = String(n);
        if (!season.hidden) shown += n;
      }
    }
    if (countEl) countEl.textContent = `${shown}편`;
  };
  years?.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-year]');
    if (!b) return;
    for (const x of years.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    for (const s of root.querySelectorAll<HTMLElement>('[data-season]')) s.hidden = s.dataset.season !== b.dataset.year;
    applyFilters();
  });
  memberNav?.addEventListener('click', (ev) => {
    const b = (ev.target as HTMLElement).closest<HTMLButtonElement>('button[data-m]');
    if (!b) return;
    if (b.classList.contains('mf-all')) for (const x of memberNav.querySelectorAll('button[data-m]')) x.setAttribute('aria-pressed', 'false');
    else b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    applyFilters();
  });
}
