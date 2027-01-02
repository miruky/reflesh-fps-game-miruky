// 試合中の画面の寸法。CSS 側は hud2.css の --u と --side が同じ式を持つ。

/** 1u。画面の高さの 1/1080。縦長の画面では横の部品が触れ合わない大きさで止める */
export function hudUnit(viewportW: number, viewportH: number): number {
  return Math.min(viewportH / 1080, viewportW / 1720);
}

/**
 * 左右の余白(HUD の拡大率で割った後の px)。
 * wide は設定の「HUDの幅」。0 で 16:9 の幅に収め、1 で画面の端まで使う。
 */
export function hudSide(viewportW: number, viewportH: number, wide: number, scale: number): number {
  const spare = Math.max(0, (viewportW - (viewportH * 16) / 9) / 2);
  return 48 * hudUnit(viewportW, viewportH) + ((1 - wide) * spare) / scale;
}

// 設定の倍率を、HUDが重ならない大きさで頭打ちにする。1倍以下の指定はそのまま使う
export function effectiveUiScale(uiScale: number, viewportW: number, viewportH: number): number {
  return Math.min(uiScale, Math.max(1, Math.min(viewportW / 1280, viewportH / 600)));
}
