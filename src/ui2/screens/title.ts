// タイトル。どこを押しても始まる
import { opening } from '../../opening/opening';
import type { ScreenMount } from '../types';
import { warmCards } from './deploy';

export const mountTitle: ScreenMount = (host, root) => {
  root.setAttribute('data-id', 'title-root');
  root.innerHTML =
    '<button type="button" class="m-title" data-id="title-start" data-autofocus aria-label="FPS-reFlesh Play Style- を始める">' +
    '<span class="m-logo" aria-hidden="true">' +
    '<span class="m-logo-main"><span>FPS-reFlesh</span><span>FPS-reFlesh</span></span>' +
    '<span class="m-logo-sub">Play Style-</span></span>' +
    '<span class="m-title-go"><i></i><span class="m-only-key">クリックして開始</span><span class="m-only-pad">× を押して開始</span></span></button>';
  const start = (): void => host.open('hub');
  const button = root.querySelector('button')!;
  button.addEventListener('click', start);
  if (opening.onArrive((how) => {
    button.classList.replace('wait', 'in');
    button.classList.toggle('quick', how === 'quick');
    host.scene?.arrive();
  })) button.classList.add('wait');
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || ev.key === 'Tab') return;
    ev.preventDefault();
    start();
  };
  window.addEventListener('keydown', onKey, true);
  // 読み込み中に押した人を待たせない(覚えておく側は index.html)
  window.onpointerdown = window.onkeydown = null;
  const { dataset } = document.documentElement;
  const early = 'pressed' in dataset ? requestAnimationFrame(start) : 0;
  delete dataset.pressed;
  warmCards(host.loadout.stageId);
  return {
    dispose: () => {
      cancelAnimationFrame(early);
      opening.hush();
      window.removeEventListener('keydown', onKey, true);
    },
    onGamepad(nav) {
      if (!nav.confirm) return false;
      start();
      return true;
    },
  };
};
