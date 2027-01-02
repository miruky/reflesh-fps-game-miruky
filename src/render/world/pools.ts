import { mulberry32 } from '../../core/rng';
import type { BoxSpec } from '../../game/stage';
import type { Road } from './ground-map';
import { OpenGround } from './props-space';

/** 地面に溜まった水。深さは無く、地面の絵と映り込みだけで見せる */
export interface Pool {
  readonly x: number;
  readonly z: number;
  /** x と z の幅(m) */
  readonly w: number;
  readonly d: number;
  /** 水を張った田。縁を畦で囲む。false なら形の崩れた水たまり */
  readonly paddy: boolean;
}

/** 広い水たまりの数。小さい水たまりは地面の材質が濡れ具合から作る */
const PUDDLES: Readonly<Record<string, number>> = {
  kouwan: 9, koushou: 12, yoichi: 18, onsengai: 8, misaki: 7, haieki: 9, kuko: 8, takadai: 7,
  z01: 13, z03: 10, z04: 6, z05: 5, z07: 14, z09: 15, z08: 4,
};
/** 田の枚数 */
const PADDIES: Readonly<Record<string, number>> = { tanada: 34 };
const EDGE = 9;

/** 人が通る開けた所から、広い順に選ぶ。道の上には作らない */
export function findPools(boxes: readonly BoxSpec[], roads: readonly Road[], stageId: string, size: number, seed: number): Pool[] {
  const puddles = PUDDLES[stageId] ?? 0;
  const paddies = PADDIES[stageId] ?? 0;
  const want = puddles + paddies;
  if (want === 0) return [];
  const half = size / 2;
  const ground = new OpenGround(boxes, half);
  const rand = mulberry32(seed ^ 0x5d1e07);
  const out: Pool[] = [];
  const open = (x: number, z: number, w: number, d: number): boolean => {
    for (const r of roads) {
      const gap = Math.abs((r.axis === 'x' ? z : x) - r.center) - r.half - (r.axis === 'x' ? d : w) / 2;
      if (gap < 3) return false;
    }
    for (let i = -2; i <= 2; i += 1) {
      for (let j = -2; j <= 2; j += 1) {
        const [px, pz] = [x + (i * w) / 4, z + (j * d) / 4];
        if (!ground.free(px, pz, 0.5) || ground.floor(px, pz) > 0 || ground.roofed(px, pz)) return false;
      }
    }
    return true;
  };
  for (let tries = 0; tries < 1600 && out.length < want; tries += 1) {
    const paddy = out.length < paddies;
    // 田は碁盤の目にそろえる。隣り合う田が畦を分け合って、棚田の並びに見える
    const snap = (v: number, step: number): number => (paddy ? Math.round(v / step) * step : v);
    const [w, d] = paddy ? [8, 6] : [6 + rand() * 9, 5 + rand() * 8];
    let x = snap((rand() * 2 - 1) * (half - EDGE), 8.5);
    let z = snap((rand() * 2 - 1) * (half - EDGE), 6.5);
    const near = out[out.length - 1];
    if (paddy && near && rand() < 0.85) {
      const turn = Math.floor(rand() * 4);
      x = near.x + [8.5, -8.5, 0, 0][turn]!;
      z = near.z + [0, 0, 6.5, -6.5][turn]!;
    }
    const gap = paddy ? 0.4 : 9;
    if (out.some((p) => Math.abs(p.x - x) < (p.w + w) / 2 + gap && Math.abs(p.z - z) < (p.d + d) / 2 + gap) || !open(x, z, w + (paddy ? 1 : 0), d + (paddy ? 1 : 0))) continue;
    out.push({ x, z, w, d, paddy });
  }
  return out;
}

/** その点の水の深さ 0..1。水たまりは真ん中ほど深く、縁は地面のむらに任せる */
export function poolDepth(pools: readonly Pool[], x: number, z: number): number {
  let most = 0;
  for (const p of pools) {
    const u = Math.abs(x - p.x) / (p.w / 2);
    const v = Math.abs(z - p.z) / (p.d / 2);
    if (p.paddy) {
      if (u < 1 && v < 1) return 1;
      continue;
    }
    const r = Math.hypot(u, v);
    if (r < 1) most = Math.max(most, 0.5 * (1 - r * r));
  }
  return most;
}
