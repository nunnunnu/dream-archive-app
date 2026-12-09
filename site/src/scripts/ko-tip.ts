/**
 * 외국어 제목 번역 말풍선: data-ko="번역"이 있는 요소에
 *  - 마우스: 올리면 말풍선
 *  - 터치(마우스 없음): 제목 앞에 작은 "번역" 표시를 붙이고, 누르면 말풍선 (링크·미리보기는 열지 않음)
 * 일정처럼 나중에 그려지는 화면도 MutationObserver로 따라 붙인다.
 */
const tip = document.createElement('div');
tip.className = 'ko-tip';
tip.setAttribute('role', 'tooltip');
tip.hidden = true;
document.body.append(tip);
let owner: Element | null = null;

function show(el: Element, anchor: Element = el) {
  const ko = el.getAttribute('data-ko');
  if (!ko) return;
  owner = el;
  tip.textContent = ko;
  tip.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = tip.offsetWidth, h = tip.offsetHeight, pad = 8;
  const left = Math.min(Math.max(pad, r.left), window.innerWidth - w - pad);
  const above = r.top - h - 6;
  tip.style.left = `${left}px`;
  tip.style.top = `${above >= pad ? above : r.bottom + 6}px`;
}
function hide() { tip.hidden = true; owner = null; }

if (matchMedia('(hover: hover)').matches) {
  let timer = 0;
  document.addEventListener('pointerover', (ev) => {
    const el = (ev.target as Element).closest?.('[data-ko]');
    if (!el || el === owner) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => show(el), 120);
  });
  document.addEventListener('pointerout', (ev) => {
    const el = (ev.target as Element).closest?.('[data-ko]');
    if (!el || el.contains(ev.relatedTarget as Node)) return;
    clearTimeout(timer);
    hide();
  });
} else {
  const mark = (root: ParentNode) => {
    for (const el of root.querySelectorAll('[data-ko]:not([data-ko-ready])')) {
      el.setAttribute('data-ko-ready', '');
      const chip = document.createElement('span');
      chip.className = 'ko-chip';
      chip.textContent = '번역';
      chip.setAttribute('role', 'button');
      chip.setAttribute('aria-label', `번역 보기: ${el.getAttribute('data-ko')}`);
      el.prepend(chip);
    }
  };
  mark(document);
  new MutationObserver(() => mark(document)).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('click', (ev) => {
    const chip = (ev.target as Element).closest?.('.ko-chip');
    if (!chip) { if (!tip.contains(ev.target as Node)) hide(); return; }
    ev.preventDefault();
    ev.stopPropagation();
    const el = chip.closest('[data-ko]')!;
    if (owner === el) hide(); else show(el, chip);
  }, true);
}
window.addEventListener('scroll', hide, { passive: true });
