// メニュー画面で共有する小さな部品
import { STAGES } from '../game/stages';

const ART = `${import.meta.env.BASE_URL}assets/stage-keyart/`;
const KNOWN = new Set(STAGES.map((s) => s.id));
const artId = (stageId: string): string => (KNOWN.has(stageId) ? stageId : 'kunren');

/** 章ごとの任務1〜6の写真。任務の戦場はその場で作られるので、章の舞台に近いステージの絵を使う */
const CAMPAIGN_ART: Readonly<Record<string, readonly string[]>> = {
  ch1: ['renshujo', 'renshujo', 'kunren', 'souko', 'kunren', 'renshujo'],
  ch2: ['kouwan', 'kouwan', 'souko', 'souko', 'misaki', 'kouwan'],
  ch3: ['yoichi', 'okujou', 'yoichi', 'onsengai', 'z08', 'yoichi'],
  ch4: ['takadai', 'kyokoku', 'takadai', 'saisekiba', 'kyokoku', 'takadai'],
  ch5: ['sakyuu', 'kyokoku', 'sakyuu', 'kairou', 'sakyuu', 'kyokoku'],
  ch6: ['setsugen', 'z06', 'setsugen', 'z04', 'setsugen', 'setsugen'],
  ch7: ['koushou', 'z05', 'koushou', 'haieki', 'z10', 'koushou'],
  ch8: ['kuko', 'okujou', 'kuko', 'z08', 'okujou', 'kuko'],
  ch9: ['z01', 'z07', 'z09', 'z01', 'z03', 'z01'],
  ch10: ['yoichi', 'z02', 'z10', 'haieki', 'z08', 'yoichi'],
  chB: ['z08'],
};
export const missionArt = (m: { readonly chapterId: string; readonly index: number }): string => CAMPAIGN_ART[m.chapterId]?.[m.index] ?? 'kunren';

export const stagePhoto = (stageId: string): string => `${ART}${artId(stageId)}.webp`;
export const stageThumb = (stageId: string): string => `${ART}thumb/${artId(stageId)}.webp`;

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}

export function fmtInt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** 24x24 の線だけの絵。色は文字の色に従う */
const ICONS = {
  gear: '<path d="M10 2h4l.6 2.7 1.9.8 2.4-1.5 2.8 2.8-1.5 2.4.8 1.9 2.7.6v4l-2.7.6-.8 1.9 1.5 2.4-2.8 2.8-2.4-1.5-1.9.8L14 22h-4l-.6-2.7-1.9-.8-2.4 1.5-2.8-2.8 1.5-2.4-.8-1.9L.3 14v-4l2.7-.6.8-1.9L2.300 5.100 5.100 2.300 7.500 3.800l1.900-.8z" transform="translate(1.200 1.200) scale(.9)"/><circle cx="12" cy="12" r="3.400"/>',
  lock: '<path d="M5 11h14v10H5zM8 11V7.500a4 4 0 0 1 8 0V11"/>',
  check: '<path d="M4 12.500 9.500 18 20 6.500"/>',
  left: '<path d="M15 4 7 12l8 8"/>',
  right: '<path d="m9 4 8 8-8 8"/>',
  ffa: '<circle cx="12" cy="12" r="8"/><path d="M12 1v6M12 17v6M1 12h6M17 12h6"/>',
  tdm: '<circle cx="8.500" cy="7.500" r="3.500"/><path d="M2 20v-2a6.500 6.500 0 0 1 13 0v2M15.500 4.200a3.500 3.500 0 0 1 0 6.600M18 13a6 6 0 0 1 4 5.500V20"/>',
  dom: '<path d="M6 22V3h12l-3 5 3 5H6"/>',
  hardpoint: '<path d="M12 2 21 7v10l-9 5-9-5V7z"/><circle cx="12" cy="12" r="3"/>',
  killconfirm: '<path d="M7 3h10v11l-5 7-5-7z"/><path d="M10 8h4"/>',
  snd: '<path d="M5 8h10v13H5zM10 8V5h6l3-3"/><path d="M8 14h4"/>',
  gungame: '<path d="M2 8h17v4h-7l-1 3H8l-1 6H3l1-9H2zM19 9h3"/>',
  score: '<circle cx="12" cy="13" r="8"/><path d="M12 13V8M9 2h6"/>',
  zombie: '<path d="M6 21v-4l-2-3V9a8 8 0 0 1 16 0v5l-2 3v4zM10 21v-3M14 21v-3"/><circle cx="9" cy="11" r="1.500"/><circle cx="15" cy="11" r="1.500"/>',
  training: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="5.500"/><circle cx="12" cy="12" r="1.200"/>',
  skull: '<path d="M6 17v-2a8 8 0 1 1 12 0v2h-3v4H9v-4z"/><circle cx="9.300" cy="11" r="1.400"/><circle cx="14.700" cy="11" r="1.400"/>',
  giant: '<path d="M8 21v-8l-4-3 2-6h12l2 6-4 3v8M12 21v-5"/>',
  wheel: '<path d="M20 12a8 8 0 1 1-3-6.200M20 3v5h-5"/>',
  star: '<path d="m12 2 3 6.800 7.200.700-5.500 4.900 1.700 7.300L12 17.800l-6.400 3.900 1.700-7.300L1.800 9.500 9 8.800z"/>',
} as const;
export type IconName = keyof typeof ICONS;

export function icon(name: IconName, cls = ''): string {
  return `<svg class="m-icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
}

/** 進み具合の棒。ratio は 0〜1 */
export function bar(ratio: number, cls = ''): string {
  const k = Math.max(0, Math.min(1, ratio));
  return `<span class="m-bar ${cls}"><i style="transform:scaleX(${k.toFixed(4)})"></i></span>`;
}

/** 選択中の1つだけに .selected と aria-pressed を付ける */
export function mark(scope: ParentNode, key: string, value: string): void {
  scope.querySelectorAll<HTMLElement>(`[data-${key}]`).forEach((node) => {
    const on = node.getAttribute(`data-${key}`) === value;
    node.classList.toggle('selected', on);
    node.setAttribute('aria-pressed', String(on));
  });
}

/** data-* を持つ子のクリックを1か所で受ける */
export function onPick(scope: HTMLElement, key: string, pick: (value: string, el: HTMLElement) => void, signal: AbortSignal): void {
  scope.addEventListener(
    'click',
    (ev) => {
      const el = (ev.target as Element | null)?.closest<HTMLElement>(`[data-${key}]`);
      if (!el || !scope.contains(el) || (el instanceof HTMLButtonElement && el.disabled)) return;
      const value = el.getAttribute(`data-${key}`);
      if (value !== null) pick(value, el);
    },
    { signal },
  );
}
