// 設定と操作ガイド。メニューからも、試合中のポーズの上にも開く
import '../settings.css';
import { GP_LAYOUTS, PRESETS, glyphFor, type GamepadBinding, type GamepadBindings, type PadAction } from '../../core/gamepad';
import { exportProfile, importProfile, replaceProfile } from '../../core/profile';
import { resetSettings, saveSettings } from '../../core/settings';
import { esc, icon, mark, onPick } from '../kit';
import type { Screen2Handle, ScreenMount, Ui2Host } from '../types';
import {
  OPTIONS_TABS, PAD_ACTION_ROWS, keyGuideRows,
  type ActionRow, type CheckRow, type RowSpec, type SelectRow, type SliderRow,
} from './settings-rows';

const GUIDE = 'guide';
/** 開き直した時に同じ所を出す */
let lastTab = 'controls';

const copyBindings = (b: GamepadBindings): GamepadBindings =>
  Object.fromEntries(Object.entries(b).map(([k, list]) => [k, list.map((x) => ({ ...x }))])) as GamepadBindings;

interface Choice {
  readonly labels: readonly string[];
  index(): number;
  pick(i: number): void;
}

function guideHtml(bindings: GamepadBindings): string {
  const row = (label: string, keys: string): string =>
    `<div><dt>${esc(label)}</dt><dd>${keys.split(/(?<=\S) (?=\S)/).map((k) => (k === '/' ? '<small>か</small>' : `<kbd>${esc(k)}</kbd>`)).join('')}</dd></div>`;
  const padRows = PAD_ACTION_ROWS.map(([action, label]) => row(label, bindings[action].map(glyphFor).join(' / ') || '-'));
  return (
    `<section class="m-guide-keys"><h2>キーボードとマウス</h2><dl>${keyGuideRows().map(([a, b]) => row(a, b)).join('')}</dl></section>` +
    `<section class="m-guide-pad"><h2>パッド</h2><dl>${row('移動', '左スティック')}${row('視点', '右スティック')}${padRows.join('')}</dl></section>`
  );
}

export function mountSettings(
  host: Ui2Host,
  root: HTMLElement,
  opts: { readonly section?: string | undefined; readonly onBack?: () => void },
): Screen2Handle {
  const ac = new AbortController();
  const { signal } = ac;
  const { settings, profile } = host;
  const inMatch = opts.onBack !== undefined;
  if (opts.section === 'controls') lastTab = 'pad';
  else if (opts.section === GUIDE) lastTab = GUIDE;

  const shell = document.createElement('div');
  shell.className = `m-settings${inMatch ? ' m-stage in-match' : ''}`;
  shell.innerHTML =
    '<div class="m-safe"><nav class="m-steps">' +
    [...OPTIONS_TABS, { id: GUIDE, label: '操作ガイド' }]
      .map((t) => `<button type="button" class="m-step" data-section="${t.id}">${t.label}</button>`)
      .join('') +
    '</nav><div class="m-sets m-scroll"></div><aside class="m-setnote" aria-live="polite" hidden></aside><div class="m-guide" hidden></div></div>' +
    (inMatch ? `<div class="m-foot"><button type="button" class="m-backbtn" data-id="back-to-hub"><kbd class="m-key">Esc</kbd><span class="m-pad-key">○</span>戻る</button></div>` : '');
  root.appendChild(shell);
  const q = <T extends HTMLElement>(css: string): T => shell.querySelector<T>(css)!;
  const list = q('.m-sets');
  const note = q('.m-setnote');
  const guide = q('.m-guide');

  const commit = (): void => {
    saveSettings(settings);
    host.callbacks.onSettingsChanged();
  };

  // ── 説明 ──
  const describe = (row: HTMLElement | null, text: string | undefined): void => {
    list.querySelectorAll('.m-set.on').forEach((r) => r !== row && r.classList.remove('on'));
    row?.classList.add('on');
    note.hidden = !text || !row;
    if (!text || !row) return;
    note.textContent = text;
    const top = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
    note.style.transform = `translateY(${Math.max(0, top).toFixed(1)}px)`;
  };

  const newRow = (label: string, text: string | undefined): HTMLElement => {
    const el = document.createElement('div');
    el.className = 'm-set';
    el.innerHTML = `<span class="m-set-label">${esc(label)}</span>`;
    el.addEventListener('focusin', () => describe(el, text));
    list.appendChild(el);
    return el;
  };

  // ── 行 ──
  const sliderRow = (spec: SliderRow): void => {
    const el = newRow(spec.label, spec.note);
    el.insertAdjacentHTML('beforeend', `<input type="range" class="m-range" min="${spec.min}" max="${spec.max}" step="${spec.step}" aria-label="${esc(spec.label)}"><span class="m-set-num"></span>`);
    const input = el.querySelector('input')!;
    const num = el.querySelector<HTMLElement>('.m-set-num')!;
    const show = (): void => {
      const v = spec.get(settings);
      num.textContent = spec.fmt(v);
      input.setAttribute('aria-valuetext', spec.fmt(v));
      input.style.setProperty('--k', String((v - spec.min) / (spec.max - spec.min)));
    };
    input.value = String(spec.get(settings));
    input.addEventListener('input', () => {
      spec.set(settings, Math.min(spec.max, Math.max(spec.min, Number(input.value))));
      commit();
      show();
    });
    show();
  };

  /** 左右で選ぶ行。クリックは左の端だけ前へ、ほかは次へ */
  const choiceRow = (label: string, text: string | undefined, c: Choice, isSwitch: boolean): (() => void) => {
    const el = newRow(label, text);
    el.insertAdjacentHTML('beforeend', `<button type="button" class="m-cycle"${isSwitch ? ' role="switch"' : ''}>${icon('left')}<span></span>${icon('right')}</button>`);
    const btn = el.querySelector('button')!;
    const value = btn.querySelector('span')!;
    const show = (): void => {
      const at = c.labels[c.index()] ?? '';
      value.textContent = at;
      btn.setAttribute('aria-label', `${label} ${at}`);
      if (isSwitch) btn.setAttribute('aria-checked', String(c.index() === 1));
    };
    const step = (dir: number): void => {
      c.pick((c.index() + dir + c.labels.length) % c.labels.length);
      commit();
      show();
    };
    btn.addEventListener('click', (ev) => {
      const box = btn.getBoundingClientRect();
      step(ev.detail > 0 && ev.clientX < box.left + box.width * 0.25 ? -1 : 1);
    });
    btn.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
      ev.preventDefault();
      step(ev.key === 'ArrowRight' ? 1 : -1);
    });
    show();
    return show;
  };
  const selectRow = (spec: SelectRow): void => {
    choiceRow(spec.label, spec.note, {
      labels: spec.options.map((o) => o.label),
      index: () => Math.max(0, spec.options.findIndex((o) => o.value === spec.get(settings))),
      pick: (i) => spec.set(settings, spec.options[i]!.value),
    }, false);
  };
  const checkRow = (spec: CheckRow): void => {
    choiceRow(spec.label, spec.note, {
      labels: ['オフ', 'オン'],
      index: () => Number(spec.get(settings)),
      pick: (i) => spec.set(settings, i === 1),
    }, true);
  };

  const actionRow = (spec: ActionRow): void => {
    // 試合中に読み込むと、ページの読み直しで試合が消える
    if (inMatch && spec.action === 'import') return;
    const el = newRow(spec.label, spec.note);
    el.insertAdjacentHTML('beforeend', `<button type="button" class="m-btn" data-action="${spec.action}">${spec.button}</button>`);
    const btn = el.querySelector('button')!;
    let armed = false;
    btn.addEventListener('blur', () => {
      armed = false;
      btn.textContent = spec.button;
    });
    btn.addEventListener('click', () => {
      if (spec.action === 'export') {
        exportProfile(profile);
        return;
      }
      if (spec.action === 'import') {
        importProfile(
          (loaded) => {
            if (!window.confirm('今の記録は消えて、ファイルの記録に置き換わります。よろしいですか?')) return;
            // 開いている画面が持つ記録も入れ替わるように、ページごと読み直す
            if (replaceProfile(loaded)) location.reload();
            else describe(el, 'このブラウザでは保存できません。');
          },
          () => describe(el, 'このファイルは読み込めません。'),
        );
        return;
      }
      if (!armed) {
        armed = true;
        btn.textContent = 'もう一度押す';
        return;
      }
      endCapture();
      resetSettings(settings);
      host.callbacks.onSettingsChanged();
      render();
      list.querySelector<HTMLElement>('[data-action="reset"]')?.focus({ preventScroll: true });
    });
  };

  // ── ボタンの割り当て ──
  let capturing: PadAction | null = null;
  let stopKeys: (() => void) | null = null;
  const endCapture = (): void => {
    host.input.cancelCapture();
    stopKeys?.();
    stopKeys = null;
    capturing = null;
  };
  const rebindRows = (label: string, text: string | undefined): void => {
    const showLayout = choiceRow(label, text, {
      labels: GP_LAYOUTS.map((l) => l.name),
      index: () => Math.max(0, GP_LAYOUTS.findIndex((l) => l.id === settings.gamepadLayout)),
      pick: (i) => {
        const { id } = GP_LAYOUTS[i]!;
        settings.gamepadLayout = id;
        settings.gamepadBindings = copyBindings(id === 'custom' ? settings.gamepadBindings : PRESETS[id]);
        drawBinds('');
      },
    }, false);
    const grid = document.createElement('div');
    grid.className = 'm-binds';
    list.appendChild(grid);
    const drawBinds = (message: string): void => {
      const focused = (document.activeElement as HTMLElement | null)?.dataset?.bind;
      grid.innerHTML =
        PAD_ACTION_ROWS.map(([action, name]) => {
          const on = capturing === action;
          const keys = settings.gamepadBindings[action].map(glyphFor).join(' / ') || '-';
          return `<button type="button" class="m-bind${on ? ' on' : ''}" data-bind="${action}" aria-label="${esc(name)}を変える"><span>${esc(name)}</span><kbd>${on ? 'ボタンを押す' : esc(keys)}</kbd></button>`;
        }).join('') + `<p class="m-bindnote" aria-live="polite">${esc(message)}</p>`;
      if (focused) grid.querySelector<HTMLElement>(`[data-bind="${focused}"]`)?.focus({ preventScroll: true });
    };
    const assign = (action: PadAction, binding: GamepadBinding): string => {
      const binds = settings.gamepadBindings;
      const moved: string[] = [];
      for (const [other, name] of PAD_ACTION_ROWS) {
        if (other === action || !binds[other].some((x) => x.index === binding.index)) continue;
        binds[other] = binds[other].filter((x) => x.index !== binding.index);
        moved.push(name);
      }
      binds[action] = [binding];
      return moved.length ? `${glyphFor(binding)} を「${moved.join('」「')}」から移しました` : '';
    };
    onPick(grid, 'bind', (id) => {
      const action = id as PadAction;
      endCapture();
      capturing = action;
      const onKey = (ev: KeyboardEvent): void => {
        if (ev.key !== 'Escape') return;
        ev.preventDefault();
        ev.stopPropagation();
        endCapture();
        drawBinds('');
      };
      document.addEventListener('keydown', onKey, true);
      stopKeys = () => document.removeEventListener('keydown', onKey, true);
      drawBinds('Escでキャンセル');
      host.input.captureNextButton((binding) => {
        endCapture();
        // 取りやめた時に配置が変わらないよう、ボタンが決まってから自分の配置へ移す
        if (settings.gamepadLayout !== 'custom') {
          settings.gamepadLayout = 'custom';
          settings.gamepadBindings = copyBindings(settings.gamepadBindings);
          showLayout();
        }
        const message = assign(action, binding);
        commit();
        drawBinds(message);
      });
    }, signal);
    drawBinds('');
  };

  const addRow = (spec: RowSpec): void => {
    if (spec.kind === 'slider') sliderRow(spec);
    else if (spec.kind === 'select') selectRow(spec);
    else if (spec.kind === 'check') checkRow(spec);
    else if (spec.kind === 'action') actionRow(spec);
    else rebindRows(spec.label, spec.note);
  };

  const render = (): void => {
    endCapture();
    mark(shell, 'section', lastTab);
    const isGuide = lastTab === GUIDE;
    list.hidden = isGuide;
    guide.hidden = !isGuide;
    note.hidden = true;
    list.replaceChildren();
    list.scrollTop = 0;
    shell.querySelectorAll('[data-autofocus]').forEach((el) => el.removeAttribute('data-autofocus'));
    if (isGuide) {
      guide.innerHTML = guideHtml(settings.gamepadBindings);
      q(`[data-section="${GUIDE}"]`).setAttribute('data-autofocus', '');
      return;
    }
    const tab = OPTIONS_TABS.find((t) => t.id === lastTab) ?? OPTIONS_TABS[0]!;
    tab.rows.forEach(addRow);
    if (tab.id === 'general') {
      list.insertAdjacentHTML('beforeend', '<p class="m-credit">FPS-reFlesh Play Style-<br>© 2026 MIRUKY WORKS<br>Poly Haven と ambientCG の CC0 素材を使用</p>');
    }
    list.querySelector<HTMLElement>('input, button')?.setAttribute('data-autofocus', '');
  };

  onPick(shell, 'section', (id) => {
    lastTab = id;
    render();
  }, signal);
  // マウスを載せた行の説明も出す。外れたら選んでいる行へ戻す
  list.addEventListener('scroll', () => {
    note.hidden = true;
  }, { signal, passive: true });
  if (opts.onBack) q('.m-backbtn').addEventListener('click', opts.onBack, { signal });
  render();

  return {
    dispose() {
      endCapture();
      ac.abort();
      shell.remove();
    },
  };
}

export const mountOptions: ScreenMount = (host, root, opts) => mountSettings(host, root, { section: opts?.section });
