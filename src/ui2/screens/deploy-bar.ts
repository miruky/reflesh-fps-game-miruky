// 出撃画面の下の帯。難易度、特殊設定、出撃
import { mark, onPick } from '../kit';
import type { Difficulty, Ui2Host } from '../types';

const DIFFICULTY_NOTE: Readonly<Record<Difficulty, string>> = {
  easy: '敵の反応が遅く、狙いも甘い',
  normal: '標準の強さ',
  hard: '敵の反応が速く、狙いも正確',
  oni: '最強。敵が連携して攻めてくる',
};
export const DIFFICULTY_LABEL: Readonly<Record<Difficulty, string>> = { easy: '新兵', normal: '兵士', hard: '精鋭', oni: '鬼神' };

const TOGGLES = [
  { key: 'hellMode', label: '超鬼畜', note: '敵が最強になり、獲得XPが100倍' },
  { key: 'allGiantMode', label: '全巨躯', note: '出てくる敵がすべて巨躯' },
] as const;

export interface DeployBar {
  refresh(): void;
}

export function mountDeployBar(host: Ui2Host, root: HTMLElement, signal: AbortSignal, changed: () => void): DeployBar {
  const sel = host.loadout;
  const el = document.createElement('div');
  el.className = 'm-deploybar';
  el.innerHTML =
    '<div class="m-ruleset"><span class="m-ruleset-label" aria-hidden="true">難易度</span><div class="m-seg" role="group" aria-label="難易度">' +
    (Object.keys(DIFFICULTY_LABEL) as Difficulty[])
      .map((d) => `<button type="button" class="m-btn" data-difficulty="${d}">${DIFFICULTY_LABEL[d]}</button>`)
      .join('') +
    '</div></div><div class="m-ruleset"><span class="m-ruleset-label" aria-hidden="true">特殊ルール</span><div class="m-seg" role="group" aria-label="特殊ルール">' +
    TOGGLES.map((t) => `<button type="button" class="m-btn" role="switch" data-id="${t.key}">${t.label}</button>`).join('') +
    '</div></div><p class="m-deploynote" aria-live="polite"></p>' +
    '<button type="button" class="m-go" data-id="start">出撃</button>';
  root.appendChild(el);
  const note = el.querySelector<HTMLElement>('.m-deploynote')!;

  let idle = '';
  const refresh = (): void => {
    mark(el, 'difficulty', sel.difficulty);
    // 輪廻は決まった条件で競うので、特殊設定を重ねられない
    const locked = sel.mode === 'zombie' && sel.rogueRun === true;
    for (const t of TOGGLES) {
      const b = el.querySelector<HTMLButtonElement>(`[data-id="${t.key}"]`)!;
      b.setAttribute('aria-checked', String(sel[t.key] === true && !locked));
      b.disabled = locked;
    }
    idle = locked ? '輪廻は難易度だけ選べる' : TOGGLES.filter((t) => sel[t.key]).map((t) => t.note).join('\u3000');
    note.textContent = idle;
  };
  // 押す前に中身が分かるよう、指している物の説明を出す
  const describe = (ev: Event): void => {
    const b = (ev.target as Element).closest<HTMLElement>('button');
    const toggle = TOGGLES.find((t) => t.key === b?.dataset.id);
    const d = b?.dataset.difficulty as Difficulty | undefined;
    note.textContent = d ? DIFFICULTY_NOTE[d] : toggle && !(b as HTMLButtonElement).disabled ? toggle.note : idle;
  };
  for (const type of ['pointerover', 'focusin'] as const) el.addEventListener(type, describe, { signal });
  for (const type of ['pointerleave', 'focusout'] as const) el.addEventListener(type, () => (note.textContent = idle), { signal });
  onPick(
    el,
    'difficulty',
    (d) => {
      sel.difficulty = d as Difficulty;
      host.saveLoadout();
      refresh();
      changed();
    },
    signal,
  );
  el.addEventListener(
    'click',
    (ev) => {
      const id = (ev.target as Element).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (id === 'start') {
        host.deploy();
        return;
      }
      const toggle = TOGGLES.find((t) => t.key === id);
      if (!toggle) return;
      sel[toggle.key] = !sel[toggle.key];
      host.saveLoadout();
      refresh();
      changed();
    },
    { signal },
  );
  refresh();
  return { refresh };
}
