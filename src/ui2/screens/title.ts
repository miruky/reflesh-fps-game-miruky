// タイトル。どこを押しても始まる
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
  root.querySelector('button')!.addEventListener('click', start);
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.repeat || ev.ctrlKey || ev.metaKey || ev.altKey || ev.key === 'Tab') return;
    ev.preventDefault();
    start();
  };
  window.addEventListener('keydown', onKey, true);
  warmCards(host.loadout.stageId);
  return {
    dispose: () => window.removeEventListener('keydown', onKey, true),
    onGamepad(nav) {
      if (!nav.confirm) return false;
      start();
      return true;
    },
  };
};
