// 横に並ぶステージの写真。出撃とゾンビで使う
import type { StageDef } from '../../game/stage';
import { esc, mark, onPick, stageThumb } from '../kit';

export function stageStrip(
  root: HTMLElement,
  stages: readonly StageDef[],
  selected: () => string,
  badge: (stage: StageDef) => string,
  pick: (stage: StageDef) => void,
  signal: AbortSignal,
): void {
  const el = document.createElement('div');
  el.className = 'm-strip m-stages';
  el.innerHTML = stages
    .map((s) => {
      const tag = badge(s);
      return (
        `<button type="button" class="m-card" data-stage="${s.id}"><img src="${stageThumb(s.id)}" alt="" loading="lazy" decoding="async">` +
        (tag ? `<span class="m-card-tag">${esc(tag)}</span>` : '') +
        `<span class="m-card-foot">${esc(s.name)}</span></button>`
      );
    })
    .join('');
  root.appendChild(el);
  const show = (smooth: boolean): void =>
    el.querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: smooth ? 'smooth' : 'auto' });
  mark(el, 'stage', selected());
  el.querySelector('.selected')?.setAttribute('data-autofocus', '');
  show(false);
  onPick(
    el,
    'stage',
    (id) => {
      const stage = stages.find((s) => s.id === id);
      if (!stage) return;
      pick(stage);
      mark(el, 'stage', id);
      show(true);
    },
    signal,
  );
  // 縦のホイールを横送りにする
  el.addEventListener(
    'wheel',
    (ev) => {
      if (Math.abs(ev.deltaY) <= Math.abs(ev.deltaX)) return;
      el.scrollLeft += ev.deltaY;
      ev.preventDefault();
    },
    { signal, passive: false },
  );
}
