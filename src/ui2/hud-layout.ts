// 戦闘HUDの「置き場所の割り当て」と、画面に合わせた倍率・詰め方。

// 欄ごとに上から下へ積む順。欄の中は flex で並べるので、同じ欄の表示は重ならない。
// 欄の座標は hud2.css が持つ。ここに無い表示(生命・兵装・ストリークなど)は固定の場所に置く
export const HUD_SLOTS: Readonly<Record<string, readonly string[]>> = {
  // 上中央: 方位と戦況 → 敵の体力 → 供物の札 → 称賛 → お知らせ
  'u2h-top': [
    '.u2h-compass-wrap',
    '.u2h-modeplate-wrap',
    '[data-id="boss"]',
    '[data-id="hell"]',
    '[data-id="rogue-pick"]',
    '[data-id="mkbanner"]',
    '[data-id="kcevent"]',
    '[data-id="specialbanner"]',
    '[data-id="banner"]',
    '[data-id="announce"]',
  ],
  // 左列: 常に出る計器 → モード固有の計器 → 一時的な達成名
  'u2h-topleft': [
    '.u2h-mmframe',
    '.u2h-objcard',
    '.u2h-kdrow',
    '[data-id="detect"]',
    '[data-id="snd"]',
    '[data-id="training"]',
    '[data-id="gg"]',
    '[data-id="radar"]',
    '[data-id="medalstack"]',
  ],
  // 右列: キルログ → 実績カード
  'u2h-right': ['[data-id="feed"]', '[data-id="badgestack"]'],
  // 照準の下: 一番下が操作の案内。場所が足りない時は上から切れる
  'u2h-lower': [
    '[data-id="move"]',
    '[data-id="mk3moment"]',
    '[data-id="darkemperor"]',
    '[data-id="raitei"]',
    '[data-id="kokuraitei"]',
    '[data-id="hpindicator"]',
    '[data-id="powerups"]',
    '[data-id="radio"]',
    '[data-id="zbuy"]',
  ],
};

// 要素を欄へ移す。参照は保たれるので、書き込み側は欄を知らなくてよい
export function arrangeHudSlots(root: HTMLElement): void {
  // 全画面の演出(死亡幕など)より前に欄を置き、重ね順を保つ
  const overlay = root.querySelector(':scope > [data-id="vignette"]');
  for (const [slot, selectors] of Object.entries(HUD_SLOTS)) {
    let host = root.querySelector<HTMLElement>(`:scope > .${slot}`);
    if (!host) {
      host = document.createElement('div');
      host.className = slot;
      root.insertBefore(host, overlay);
    }
    for (const selector of selectors) {
      const node = root.querySelector(selector);
      if (node) host.appendChild(node);
    }
  }
}

// CSS zoom の中ではメディアクエリが倍率を見ないため、拡大後の寸法からクラスを決める
export function hudFit(width: number, height: number): Record<string, boolean> {
  return {
    'u2-narrow': width < 1260,
    'u2-low': height < 940,
    'u2-short': height < 700,
  };
}

// 設定の倍率を、HUDが重ならない大きさで頭打ちにする。1倍以下の指定はそのまま使う
export function effectiveUiScale(uiScale: number, viewportW: number, viewportH: number): number {
  return Math.min(uiScale, Math.max(1, Math.min(viewportW / 1280, viewportH / 600)));
}
