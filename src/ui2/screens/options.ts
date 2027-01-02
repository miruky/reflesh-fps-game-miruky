// ポーズ。順位表は試合の画面(HUD)が右側に出すので、ここは左の板だけを持つ。設定は settings.ts の画面をそのまま重ねる
import '../options.css';
import type { Screen2Handle, ScreenMount } from '../types';
import { mountSettings } from './settings';

/** data-id は main.ts と検査が使う */
export const PAUSE_NAV: ReadonlyArray<readonly [id: string, label: string]> = [
  ['resume', '再開'],
  ['options', '設定'],
  ['photo', 'フォトモード'],
  ['quit', '試合を抜ける'],
];

const HOLD_MS = 600;

/**
 * 押し続けた時だけ実行する。間違えて抜けると試合が消えるため。
 * 押し続けを送れない操作(パッドの決定)は、2回押しで代える。
 */
export function holdToConfirm(button: HTMLButtonElement, note: HTMLElement, done: () => void, signal: AbortSignal): void {
  let timer = 0;
  let armed = false;
  const stop = (): void => {
    window.clearTimeout(timer);
    timer = 0;
    button.classList.remove('is-holding');
  };
  const start = (): void => {
    if (timer) return;
    button.classList.add('is-holding');
    timer = window.setTimeout(() => {
      stop();
      done();
    }, HOLD_MS);
  };
  const isPress = (ev: KeyboardEvent): boolean => ev.code === 'Enter' || ev.code === 'NumpadEnter' || ev.code === 'Space';
  const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (ev: HTMLElementEventMap[K]) => void): void => button.addEventListener(type, fn, { signal });
  on('pointerdown', (ev) => {
    if (ev.button === 0) start();
  });
  on('pointerup', stop);
  on('pointerleave', stop);
  on('pointercancel', stop);
  on('blur', () => {
    stop();
    armed = false;
    note.textContent = '長押し';
  });
  on('keydown', (ev) => {
    if (!isPress(ev)) return;
    ev.preventDefault();
    if (!ev.repeat) start();
  });
  on('keyup', (ev) => {
    if (!isPress(ev)) return;
    ev.preventDefault();
    stop();
  });
  on('click', (ev) => {
    if (ev.detail !== 0) return;
    if (armed) {
      done();
      return;
    }
    armed = true;
    note.textContent = 'もう一度押す';
  });
  signal.addEventListener('abort', stop);
}

export const mountPause: ScreenMount = (host, root) => {
  const { callbacks } = host;
  const ac = new AbortController();
  const { signal } = ac;
  const item = ([id, label]: readonly [string, string]): string =>
    `<button type="button" class="p-item" data-id="${id}"${id === 'resume' ? ' data-autofocus' : ''}>${id === 'quit' ? '<i></i>' : ''}<span>${label}</span>${id === 'quit' ? '<small>長押し</small>' : ''}</button>`;
  root.innerHTML = `<section class="p-panel"><h1>一時停止</h1><nav>${PAUSE_NAV.map(item).join('')}</nav></section>`;
  const panel = root.querySelector<HTMLElement>('.p-panel')!;
  const button = (id: string): HTMLButtonElement => panel.querySelector<HTMLButtonElement>(`[data-id="${id}"]`)!;

  let layer: HTMLElement | null = null;
  let settings: Screen2Handle | null = null;
  const closeSettings = (): void => {
    if (!layer) return;
    settings?.dispose();
    layer.remove();
    settings = null;
    layer = null;
    panel.hidden = false;
    delete document.documentElement.dataset.settings;
    button('options').focus({ preventScroll: true });
  };
  const openSettings = (): void => {
    if (layer) return;
    // Esc は見えている「再開」を押す(menu2.ts の backAction)。設定の間は隠して、設定を閉じる方へ回す
    panel.hidden = true;
    // 後ろの順位表(hud2.css)を伏せる。透けると設定の行に重なって読めない
    document.documentElement.dataset.settings = 'open';
    layer = document.createElement('div');
    root.appendChild(layer);
    settings = mountSettings(host, layer, { onBack: closeSettings });
    layer.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  };

  button('resume').addEventListener('click', () => callbacks.onResume(), { signal });
  button('options').addEventListener('click', openSettings, { signal });
  button('photo').addEventListener('click', () => callbacks.onPhoto(), { signal });
  holdToConfirm(button('quit'), button('quit').querySelector('small')!, () => callbacks.onQuit(), signal);

  return {
    dispose(): void {
      ac.abort();
      settings?.dispose();
      delete document.documentElement.dataset.settings;
    },
  };
};
