import * as THREE from 'three';
import type { BoxSpec, StageLayout } from '../../game/stage';
import type { StageLight } from './stage-light';
import { WORLD_LIGHT } from './world-light';

/** 一辺の画素数。ステージの外側まで含めて1画素 0.8m ほど */
const N = 512;
/** ステージの外へはみ出す幅(m) */
const MARGIN = 34;
/** 天井の高さを入れる時の上限(m)。world-light.ts の 40.0 と同じ値にする */
const CEILING_MAX = 40;

export interface LampSpot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 明るさ。1で街灯1つ */
  readonly power: number;
}

export interface StageMapGrid {
  readonly size: number;
  readonly span: number;
  /** 地面に立つ物。0 か 1 */
  readonly solid: Uint8Array;
  /** 一番低い天井の高さ(m)。無ければ CEILING_MAX */
  readonly ceiling: Float32Array;
  /** 建物の壁とみなせる高さ(3m以上)の物。0 か 1 */
  readonly tall: Uint8Array;
  /** 地面が空を見上げられる割合 0..1 */
  readonly open: Float32Array;
}

function fill(
  grid: { size: number; span: number }, b: BoxSpec, job: (i: number) => void,
): void {
  const k = grid.size / grid.span;
  const at = (v: number): number => (v + grid.span / 2) * k;
  const x0 = Math.max(0, Math.round(at(b.x - b.w / 2)));
  const x1 = Math.min(grid.size, Math.max(x0 + 1, Math.round(at(b.x + b.w / 2))));
  const z0 = Math.max(0, Math.round(at(b.z - b.d / 2)));
  const z1 = Math.min(grid.size, Math.max(z0 + 1, Math.round(at(b.z + b.d / 2))));
  for (let z = z0; z < z1; z += 1) for (let x = x0; x < x1; x += 1) job(z * grid.size + x);
}

/** 横と縦に分けた箱ぼかし。回数を重ねるとなめらかになる */
export function blur(src: Float32Array, n: number, radius: number, passes = 2): Float32Array {
  let a = src;
  const window = radius * 2 + 1;
  for (let pass = 0; pass < passes; pass += 1) {
    for (const step of [1, n]) {
      const line = step === 1 ? n : 1;
      const out = new Float32Array(a.length);
      for (let row = 0; row < n; row += 1) {
        const base = row * line;
        let sum = 0;
        for (let i = -radius; i <= radius; i += 1) sum += a[base + Math.min(n - 1, Math.max(0, i)) * step]!;
        for (let i = 0; i < n; i += 1) {
          out[base + i * step] = sum / window;
          sum += a[base + Math.min(n - 1, i + radius + 1) * step]! - a[base + Math.max(0, i - radius) * step]!;
        }
      }
      a = out;
    }
  }
  return a;
}

/** 当たり判定の箱から、立っている物、天井、空の見え方を地図にする */
export function rasterizeStage(boxes: readonly BoxSpec[], stageSize: number, size = N): StageMapGrid {
  const span = stageSize + MARGIN * 2;
  const grid = { size, span };
  const solid = new Uint8Array(size * size);
  const tall = new Uint8Array(size * size);
  const ceiling = new Float32Array(size * size).fill(CEILING_MAX);
  const height = new Float32Array(size * size);
  for (const b of boxes) {
    if (b.ghost || b.legacyHorizon) continue;
    const bottom = b.y - b.h / 2;
    const top = b.y + b.h / 2;
    if (bottom < 0.9 && top > 0.9) {
      fill(grid, b, (i) => {
        solid[i] = 1;
        if (top > 3 && Math.max(b.w, b.d) > 3) tall[i] = 1;
        height[i] = Math.max(height[i]!, Math.min(1, top / 5));
      });
    } else if (bottom >= 2 && Math.min(b.w, b.d) > 1.2) {
      fill(grid, b, (i) => { ceiling[i] = Math.min(ceiling[i]!, bottom); });
    }
  }
  const shade = new Float32Array(size * size);
  for (let i = 0; i < shade.length; i += 1) {
    shade[i] = Math.max(solid[i]! ? 0.35 + 0.65 * height[i]! : 0, ceiling[i]! < CEILING_MAX ? 1 : 0);
  }
  const near = blur(shade, size, 1, 2);
  const wide = blur(shade, size, 6, 2);
  const open = new Float32Array(size * size);
  for (let i = 0; i < open.length; i += 1) {
    open[i] = Math.max(0.18, 1 - 0.55 * near[i]! - 0.5 * wide[i]!);
  }
  return { ...grid, solid, tall, ceiling, open };
}

/**
 * 灯りの場所。窓や看板の光は壁ぎわの地面に落ちるので、壁から2mほど離れた所へ間をあけて置く。
 * 屋根の下は天井灯の代わりに、もう少し広い間隔で置く。
 */
export function scatterLamps(grid: StageMapGrid, litWindows: number, seed: number): LampSpot[] {
  const { size, span, solid, tall, ceiling } = grid;
  const cell = span / size;
  const spots: LampSpot[] = [];
  const edge = Math.max(2, Math.round(1.8 / cell));
  const taken = new Map<number, LampSpot[]>();
  const near = (x: number, z: number, gap: number): boolean => {
    const bx = Math.floor(x / 20);
    const bz = Math.floor(z / 20);
    for (let i = -1; i <= 1; i += 1) for (let j = -1; j <= 1; j += 1) {
      for (const s of taken.get((bx + i) * 4096 + bz + j) ?? []) {
        if (Math.hypot(s.x - x, s.z - z) < gap) return true;
      }
    }
    return false;
  };
  // 端から順に置くと列に見えるので、並びを混ぜて拾う
  const stride = 7919;
  const total = size * size;
  let i = seed % total;
  for (let n = 0; n < total; n += 1, i = (i + stride) % total) {
    const ix = i % size;
    const iz = (i - ix) / size;
    if (ix < 12 || iz < 12 || ix > size - 12 || iz > size - 12 || solid[i]) continue;
    const inside = ceiling[i]! < CEILING_MAX;
    const wall = tall[i - edge] || tall[i + edge] || tall[i - edge * size] || tall[i + edge * size];
    const touching = solid[i - 1] || solid[i + 1] || solid[i - size] || solid[i + size];
    if (touching || (!inside && !wall)) continue;
    const x = (ix + 0.5) * cell - span / 2;
    const z = (iz + 0.5) * cell - span / 2;
    if (Math.abs(x) > span / 2 - MARGIN || Math.abs(z) > span / 2 - MARGIN) continue;
    const gap = inside ? 11 : 12 - 5 * litWindows;
    if (near(x, z, gap)) continue;
    const spot: LampSpot = { x, y: inside ? Math.min(3, ceiling[i]! - 0.3) : 2.7, z, power: inside ? 0.7 : 0.35 + 0.5 * litWindows };
    const key = Math.floor(x / 20) * 4096 + Math.floor(z / 20);
    taken.set(key, [...(taken.get(key) ?? []), spot]);
    spots.push(spot);
  }
  return spots;
}

/**
 * 光る物の形(看板、提灯、軒下の灯り)から、地面を照らす灯りを作る。
 * 近い面は3m四方でまとめ、手の届く高さの物だけを数える。
 */
export function lampsFromGlow(geometry: THREE.BufferGeometry, reach = 7): LampSpot[] {
  const position = geometry.getAttribute('position');
  const index = geometry.index;
  const count = index ? index.count : position.count;
  const cells = new Map<string, { x: number; y: number; z: number; area: number }>();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const cross = new THREE.Vector3();
  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(position, index ? index.getX(i) : i);
    b.fromBufferAttribute(position, index ? index.getX(i + 1) : i + 1);
    c.fromBufferAttribute(position, index ? index.getX(i + 2) : i + 2);
    const y = (a.y + b.y + c.y) / 3;
    if (y > reach) continue;
    const x = (a.x + b.x + c.x) / 3;
    const z = (a.z + b.z + c.z) / 3;
    const area = cross.crossVectors(b.sub(a), c.sub(a)).length() / 2;
    const key = `${Math.round(x / 3)}:${Math.round(z / 3)}`;
    const cell = cells.get(key) ?? { x: 0, y: 0, z: 0, area: 0 };
    cell.x += x * area;
    cell.y += y * area;
    cell.z += z * area;
    cell.area += area;
    cells.set(key, cell);
  }
  return [...cells.values()].filter((cell) => cell.area > 0.02).map((cell) => ({
    x: cell.x / cell.area, y: cell.y / cell.area, z: cell.z / cell.area, power: Math.min(1.4, 0.55 + Math.sqrt(cell.area) * 0.6),
  }));
}

/** 壁に遮られる分を数えながら、灯りを地図へ足し込む */
export function bakeLamps(grid: StageMapGrid, lamps: readonly LampSpot[], reach = 13): Float32Array {
  const { size, span, solid } = grid;
  const k = size / span;
  const out = new Float32Array(size * size);
  const r = Math.ceil(reach * k);
  for (const lamp of lamps) {
    const cx = (lamp.x + span / 2) * k - 0.5;
    const cz = (lamp.z + span / 2) * k - 0.5;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(size - 1, Math.ceil(cx + r));
    const z0 = Math.max(0, Math.floor(cz - r));
    const z1 = Math.min(size - 1, Math.ceil(cz + r));
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        const dz = z - cz;
        const d = Math.hypot(dx, dz);
        if (d > r) continue;
        const steps = Math.ceil(d);
        let pass = 1;
        for (let s = 1; s < steps && pass > 0; s += 1) {
          const t = s / steps;
          if (solid[Math.round(cz + dz * t) * size + Math.round(cx + dx * t)]) pass = 0;
        }
        if (pass === 0) continue;
        const m = d / k;
        const fade = 1 - (d / r) * (d / r);
        out[z * size + x]! += (lamp.power * fade * fade) / (1 + m * m * 0.07);
      }
    }
  }
  return blur(out, size, 1, 1);
}

/**
 * ステージ全体の光の地図。空の見え方(r)、天井の高さ(g)、灯り(b)を1枚に入れる。
 * 全部の材質が1回読むだけで、軒下の暗がり、室内、灯りの届く範囲がそろう。
 */
export class StageMap {
  readonly texture: THREE.DataTexture;
  readonly grid: StageMapGrid;
  lamps: readonly LampSpot[];

  constructor(layout: Pick<StageLayout, 'boxes'>, stageSize: number, light: StageLight, litWindows: number, seed: number) {
    this.grid = rasterizeStage(layout.boxes, stageSize);
    this.lamps = light.lamp > 0.05 ? scatterLamps(this.grid, litWindows, seed) : [];
    const data = new Uint8Array(new ArrayBuffer(N * N * 4));
    for (let i = 0; i < N * N; i += 1) {
      data[i * 4] = this.grid.open[i]! * 255;
      data[i * 4 + 1] = (this.grid.ceiling[i]! / CEILING_MAX) * 255;
      data[i * 4 + 3] = 255;
    }
    this.texture = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.texture.name = 'world:stage-map';
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
    this.setLamps(this.lamps);
    WORLD_LIGHT.uStageMap.value = this.texture;
    WORLD_LIGHT.uStageXf.value.x = 1 / this.grid.span;
  }

  /** 提灯や街灯の本当の場所が分かったら、それで置き換える */
  setLamps(lamps: readonly LampSpot[]): void {
    this.lamps = lamps;
    const baked = bakeLamps(this.grid, lamps);
    const data = this.texture.image.data as Uint8Array;
    for (let i = 0; i < baked.length; i += 1) data[i * 4 + 2] = Math.min(255, baked[i]! * 85);
    this.texture.needsUpdate = true;
  }

  dispose(): void {
    if (WORLD_LIGHT.uStageMap.value === this.texture) WORLD_LIGHT.uStageMap.value = null;
    this.texture.dispose();
  }
}
