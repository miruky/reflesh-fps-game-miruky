import type { StageLayout } from '../../game/stage';
import type { StageArt, SurfaceId } from './contract';
import { findPools, poolDepth, type Pool } from './pools';
import { blur, type StageMapGrid } from './stage-map';

/** 道1本。軸に沿ってステージを横切る */
export interface Road {
  /** 道の伸びる向き */
  readonly axis: 'x' | 'z';
  readonly center: number;
  readonly half: number;
}

const WIDE = 6;
const NARROW = 3.5;

/**
 * 建物の間を端から端まで通れる帯を、道とみなす。配置の作り方に頼らないので、どのステージでも使える。
 * 向きごとに、広い道を1本と、離れた所に細い道を1本まで選ぶ。
 */
export function findRoads(grid: StageMapGrid, tall: Uint8Array, stageSize: number): Road[] {
  const { size, span } = grid;
  const k = size / span;
  const half = stageSize / 2;
  const roads: Road[] = [];
  for (const axis of ['x', 'z'] as const) {
    // 帯の中心ごとの、塞がれていない長さの割合
    const clear = (center: number, width: number): number => {
      let free = 0;
      let all = 0;
      const a0 = Math.round((center - width + span / 2) * k);
      const a1 = Math.round((center + width + span / 2) * k);
      for (let t = -half + 4; t < half - 4; t += 2) {
        const along = Math.round((t + span / 2) * k);
        let open = true;
        for (let a = a0; a <= a1 && open; a += 1) {
          if (tall[axis === 'x' ? a * size + along : along * size + a]) open = false;
        }
        all += 1;
        if (open) free += 1;
      }
      return free / Math.max(1, all);
    };
    const pick = (width: number, least: number, away: readonly number[]): number | null => {
      let best: number | null = null;
      let score = least;
      for (let c = -half * 0.72; c <= half * 0.72; c += 2) {
        if (away.some((other) => Math.abs(other - c) < 44)) continue;
        const s = clear(c, width) - Math.abs(c) / half * 0.12;
        if (s > score) {
          score = s;
          best = c;
        }
      }
      return best;
    };
    const main = pick(WIDE + 1, 0.72, []);
    if (main !== null) roads.push({ axis, center: main, half: WIDE });
    const side = pick(NARROW + 1, 0.74, main === null ? [] : [main]);
    if (side !== null) roads.push({ axis, center: side, half: NARROW });
  }
  return roads;
}

/** もう一方の地面を、建物の周りの舗道にするか、広がるまだらにするか */
export function groundAltMode(art: StageArt): 'apron' | 'patch' {
  const paved: readonly SurfaceId[] = ['pavement', 'concrete', 'concrete_worn', 'cobble', 'floor_tile'];
  return paved.includes(art.groundAlt.surface) ? 'apron' : 'patch';
}

export interface GroundMap {
  readonly size: number;
  readonly roads: readonly Road[];
  readonly pools: readonly Pool[];
  /** 道の縁からの距離(r)、もう一方の地面(g)、道の向き(b。道から離れた所では水の深さ)、建物の近さ(a) */
  readonly data: Uint8Array<ArrayBuffer>;
}

/** 道の縁からの距離を入れる時の幅(m)。ground.ts の換算と同じ値にする */
export const ROAD_REACH = 8;

function smoothNoise(n: number, cells: number, seed: number): Float32Array {
  const lattice = new Float32Array((cells + 1) * (cells + 1));
  let h = seed >>> 0 || 1;
  for (let i = 0; i < lattice.length; i += 1) {
    h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
    lattice[i] = (h >>> 8) / 0xffffff;
  }
  const out = new Float32Array(n * n);
  for (let y = 0; y < n; y += 1) {
    const fy = (y / n) * cells;
    const iy = Math.floor(fy);
    const ty = (fy - iy) * (fy - iy) * (3 - 2 * (fy - iy));
    for (let x = 0; x < n; x += 1) {
      const fx = (x / n) * cells;
      const ix = Math.floor(fx);
      const tx = (fx - ix) * (fx - ix) * (3 - 2 * (fx - ix));
      const a = lattice[iy * (cells + 1) + ix]!;
      const b = lattice[iy * (cells + 1) + ix + 1]!;
      const c = lattice[(iy + 1) * (cells + 1) + ix]!;
      const d = lattice[(iy + 1) * (cells + 1) + ix + 1]!;
      out[y * n + x] = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
    }
  }
  return out;
}

export function buildGroundMap(
  layout: Pick<StageLayout, 'boxes'>, grid: StageMapGrid, stageSize: number, art: StageArt, seed: number,
): GroundMap {
  const { size, span, ceiling } = grid;
  const k = size / span;
  const tall = new Uint8Array(size * size);
  for (const b of layout.boxes) {
    if (b.ghost || b.legacyHorizon || b.prop || b.y + b.h / 2 < 2.9 || b.y - b.h / 2 > 2.4 || Math.max(b.w, b.d) < 3) continue;
    const at = (v: number): number => Math.round((v + span / 2) * k);
    for (let z = Math.max(0, at(b.z - b.d / 2)); z < Math.min(size, Math.max(at(b.z - b.d / 2) + 1, at(b.z + b.d / 2))); z += 1) {
      for (let x = Math.max(0, at(b.x - b.w / 2)); x < Math.min(size, Math.max(at(b.x - b.w / 2) + 1, at(b.x + b.w / 2))); x += 1) {
        tall[z * size + x] = 1;
      }
    }
  }
  const roads = findRoads(grid, tall, stageSize);
  const pools = findPools(layout.boxes, roads, art.stageId, stageSize, seed);
  const built = new Float32Array(size * size);
  for (let i = 0; i < built.length; i += 1) built[i] = tall[i] || ceiling[i]! < 39 ? 1 : 0;
  const near = blur(built, size, 3, 2);
  const apron = blur(built, size, 2, 2);
  const broad = smoothNoise(size, 11, seed ^ 0x51ed27);
  const fine = smoothNoise(size, 47, seed ^ 0x1b873593);
  const mode = groundAltMode(art);
  const data = new Uint8Array(new ArrayBuffer(size * size * 4));
  const edge = stageSize / 2;
  for (let z = 0; z < size; z += 1) {
    const wz = (z + 0.5) / k - span / 2;
    for (let x = 0; x < size; x += 1) {
      const wx = (x + 0.5) / k - span / 2;
      const i = z * size + x;
      let inside = -ROAD_REACH;
      let turn = 0;
      let weight = 0;
      for (const road of roads) {
        const along = road.axis === 'x' ? wx : wz;
        const d = road.half - Math.abs((road.axis === 'x' ? wz : wx) - road.center);
        // 道はステージの外へも続いて見えるようにする
        if (Math.abs(along) > edge + 30) continue;
        inside = Math.max(inside, d);
        if (d > -2) {
          turn += road.axis === 'x' ? 0 : 1;
          weight += 1;
        }
      }
      const noise = broad[i]! * 0.68 + fine[i]! * 0.32;
      let alt: number;
      if (mode === 'apron') {
        alt = smooth(0.06, 0.3, apron[i]! + (fine[i]! - 0.5) * 0.12) + smooth(0.68, 0.76, noise);
      } else {
        // 人の通らない隅ほど草や砂利が残る
        const quiet = Math.max(0, Math.min(1, -inside / 14));
        alt = smooth(0.47, 0.62, noise + quiet * 0.14 - near[i]! * 0.25);
        if (Math.max(Math.abs(wx), Math.abs(wz)) > edge - 6) alt = Math.max(alt, smooth(0.3, 0.5, noise));
      }
      const o = i * 4;
      data[o] = Math.round(Math.max(0, Math.min(1, inside / (ROAD_REACH * 2) + 0.5)) * 255);
      data[o + 1] = Math.round(Math.min(1, alt) * 255);
      data[o + 2] = Math.round((weight === 0 ? poolDepth(pools, wx, wz) : turn / weight) * 255);
      data[o + 3] = Math.round(Math.min(1, near[i]! * 1.6) * 255);
    }
  }
  return { size, roads, pools, data };
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
