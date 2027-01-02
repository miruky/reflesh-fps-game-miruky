// 矢印キーとスティックの移動先。見えている位置だけで決めるので、画面ごとの並びを知らなくてよい
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}
export type Direction = 'up' | 'down' | 'left' | 'right';

const gap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, b0 - a1, a0 - b1);

/** from から dir の向きにある、いちばん近い箱の番号。無ければ -1 */
export function nextInDirection(from: Box, boxes: readonly Box[], dir: Direction): number {
  const flat = dir === 'left' || dir === 'right';
  const sign = dir === 'right' || dir === 'down' ? 1 : -1;
  const main = (b: Box): number => (flat ? b.left + b.right : b.top + b.bottom) / 2;
  const cross = (b: Box): number => (flat ? b.top + b.bottom : b.left + b.right) / 2;
  const size = flat ? from.right - from.left : from.bottom - from.top;
  let best = -1;
  let bestCost = Infinity;
  boxes.forEach((b, i) => {
    const ahead = (main(b) - main(from)) * sign;
    // ほぼ同じ列や行にある物は「先」とみなさない
    if (ahead <= Math.min(4, size * 0.25)) return;
    const along = flat
      ? sign > 0 ? b.left - from.right : from.left - b.right
      : sign > 0 ? b.top - from.bottom : from.top - b.bottom;
    const aside = flat ? gap(from.top, from.bottom, b.top, b.bottom) : gap(from.left, from.right, b.left, b.right);
    // 重なる列を強く優先し、同じなら中心のずれが小さい方
    const cost = Math.max(0, along) + aside * 3 + Math.abs(cross(b) - cross(from)) * 0.12;
    if (cost < bestCost) {
      bestCost = cost;
      best = i;
    }
  });
  return best;
}
