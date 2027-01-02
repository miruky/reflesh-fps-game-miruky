// 帝王系の演出で使う手続きの素材。粒子用の4×4アトラスと、繰り返せる雑音。
// R=形、G=芯(2色目に寄せる量)、B=雑音か中心からの距離。画素は一度だけ作って使い回す。
import * as THREE from 'three';
import { IdleBuild } from '../../core/idle-build';

export const TILE = {
  glow: 0,
  figure: 1,
  smoke: 2,
  flame: 3,
  splat: 4,
  brush: 5,
  ring: 6,
  crack: 7,
  sigil: 8,
  discharge: 9,
  shard: 10,
  petal: 11,
  streak: 12,
  orb: 13,
  burst: 14,
  ember: 15,
} as const;

const TILE_PX = 256;
const GRID = 4;
const NOISE_PX = 256;

// 見た目専用の決まった乱数(試合の乱数は進めない)
function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// 格子の周期で繰り返す値雑音
function makeNoise(seed: number): (x: number, y: number, period: number) => number {
  const rand = seeded(seed);
  const table = new Float32Array(512);
  for (let i = 0; i < table.length; i += 1) table[i] = rand();
  const at = (ix: number, iy: number): number => table[(ix * 31 + iy * 131 + ((ix * iy) & 127)) & 511]!;
  return (x, y, period) => {
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const tx = x - fx;
    const ty = y - fy;
    const x0 = ((fx % period) + period) % period;
    const y0 = ((fy % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * sx;
    const b = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * sx;
    return a + (b - a) * sy;
  };
}

// u,v は 0..1 で繰り返す
function fbm(
  noise: ReturnType<typeof makeNoise>,
  u: number,
  v: number,
  base: number,
  octaves: number,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = base;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(u * freq, v * freq, freq) * amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / (1 - 0.5 ** octaves);
}

type Tile = { r: Float32Array; g: Float32Array; b: Float32Array };

const emptyTile = (): Tile => ({
  r: new Float32Array(TILE_PX * TILE_PX),
  g: new Float32Array(TILE_PX * TILE_PX),
  b: new Float32Array(TILE_PX * TILE_PX),
});

// x,y は -1..1(y は上が正)
function* shade(tile: Tile, fn: (x: number, y: number, u: number, v: number) => [number, number, number]): Generator<void, void> {
  for (let py = 0; py < TILE_PX; py += 1) {
    const v = (py + 0.5) / TILE_PX;
    const y = v * 2 - 1;
    for (let px = 0; px < TILE_PX; px += 1) {
      const u = (px + 0.5) / TILE_PX;
      const [r, g, b] = fn(u * 2 - 1, y, u, v);
      const i = py * TILE_PX + px;
      tile.r[i] = r;
      tile.g[i] = g;
      tile.b[i] = b;
    }
    if (py % 32 === 31) yield;
  }
}

// 丸い筆先を置いていく。x,y は -1..1、w は半径(同じ単位)
function stamp(tile: Tile, x: number, y: number, w: number, r: number, g: number, b: number): void {
  const half = TILE_PX / 2;
  const cx = (x + 1) * half;
  const cy = (y + 1) * half;
  const rad = w * half;
  const x0 = Math.max(0, Math.floor(cx - rad - 1));
  const x1 = Math.min(TILE_PX - 1, Math.ceil(cx + rad + 1));
  const y0 = Math.max(0, Math.floor(cy - rad - 1));
  const y1 = Math.min(TILE_PX - 1, Math.ceil(cy + rad + 1));
  for (let py = y0; py <= y1; py += 1) {
    for (let px = x0; px <= x1; px += 1) {
      const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
      const a = clamp01(rad + 0.6 - d);
      if (a <= 0) continue;
      const i = py * TILE_PX + px;
      const soft = a * (1 - smooth(rad * 0.55, rad + 0.6, d) * 0.45);
      if (soft * r > tile.r[i]!) {
        tile.r[i] = soft * r;
        tile.b[i] = b;
      }
      const core = clamp01((rad * 0.45 + 0.6 - d) / 1.2) * g;
      if (core > tile.g[i]!) tile.g[i] = core;
    }
  }
}

// 折れ線を太さを変えながら描く。pts は [x,y] の並び
function stroke(
  tile: Tile,
  pts: ReadonlyArray<readonly [number, number]>,
  w0: number,
  w1: number,
  core = 1,
  channelB: (x: number, y: number, t: number) => number = (x, y) => Math.hypot(x, y),
): void {
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]);
  let done = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(1, Math.ceil(len * TILE_PX * 0.6));
    for (let s = 0; s <= steps; s += 1) {
      const t = s / steps;
      const along = (done + len * t) / Math.max(1e-5, total);
      const x = ax + (bx - ax) * t;
      const y = ay + (by - ay) * t;
      stamp(tile, x, y, w0 + (w1 - w0) * along, 1, core, clamp01(channelB(x, y, along)));
    }
    done += len;
  }
}

// 中心から外へ折れながら伸び、枝を出す(ひびと放電で共用)
function radialBranches(
  tile: Tile,
  rand: () => number,
  trunks: number,
  jag: number,
  w0: number,
  w1: number,
): void {
  const grow = (x: number, y: number, dir: number, reach: number, width: number, depth: number): void => {
    const pts: [number, number][] = [[x, y]];
    let cx = x;
    let cy = y;
    let a = dir;
    const seg = 0.06 + rand() * 0.04;
    let travelled = 0;
    while (travelled < reach) {
      a += (rand() - 0.5) * jag;
      // 外向きから大きく外れないように戻す
      const out = Math.atan2(cy, cx);
      if (Math.hypot(cx, cy) > 0.15) a += Math.atan2(Math.sin(out - a), Math.cos(out - a)) * 0.25;
      cx += Math.cos(a) * seg;
      cy += Math.sin(a) * seg;
      travelled += seg;
      if (Math.hypot(cx, cy) > 0.96) break;
      pts.push([cx, cy]);
      if (depth < 2 && rand() < 0.22) {
        grow(cx, cy, a + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.6), (reach - travelled) * 0.6, width * 0.55, depth + 1);
      }
    }
    if (pts.length > 1) stroke(tile, pts, width, Math.max(w1, width * 0.25));
  };
  for (let i = 0; i < trunks; i += 1) {
    const a = (i / trunks) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    grow(Math.cos(a) * 0.03, Math.sin(a) * 0.03, a, 0.7 + rand() * 0.3, w0, 0);
  }
}

function arcPoints(radius: number, from: number, to: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i += 1) {
    const a = from + (to - from) * (i / n);
    out.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return out;
}

function* drawTiles(): Generator<void, Tile[]> {
  const noise = makeNoise(911);
  const noise2 = makeNoise(4721);
  const tiles: Tile[] = [];
  for (let i = 0; i < GRID * GRID; i += 1) tiles.push(emptyTile());

  yield* shade(tiles[TILE.glow]!, (x, y) => {
    const r2 = x * x + y * y;
    const a = Math.max(0, Math.exp(-r2 * 4.2) - 0.015);
    return [a, Math.exp(-r2 * 18), 0.5];
  });

  // 人影: 忍びの立ち姿。縦横比2の板に貼る前提で横を倍にして描く
  {
    // [x0, y0, x1, y1, 半径0, 半径1](横は -0.5..0.5、縦は -1..1)
    const limbs: ReadonlyArray<readonly [number, number, number, number, number, number]> = [
      [0, 0.7, 0.01, 0.74, 0.14, 0.13],
      [0, 0.44, 0, 0.06, 0.2, 0.15],
      [0, 0.04, 0, -0.18, 0.17, 0.2],
      [-0.16, 0.44, 0.16, 0.44, 0.11, 0.11],
      [-0.23, 0.42, -0.37, 0.12, 0.095, 0.08],
      [-0.37, 0.12, -0.42, -0.18, 0.08, 0.06],
      [0.23, 0.42, 0.41, 0.24, 0.095, 0.08],
      [0.41, 0.24, 0.33, 0.55, 0.075, 0.055],
      [0.33, 0.55, -0.02, 0.97, 0.028, 0.008],
      [-0.09, -0.1, -0.22, -0.52, 0.15, 0.115],
      [-0.22, -0.52, -0.28, -0.94, 0.1, 0.07],
      [0.09, -0.1, 0.21, -0.48, 0.15, 0.115],
      [0.21, -0.48, 0.32, -0.94, 0.1, 0.07],
      [-0.03, 0.58, -0.28, 0.63, 0.07, 0.045],
      [-0.28, 0.63, -0.47, 0.48, 0.045, 0.01],
    ];
    yield* shade(tiles[TILE.figure]!, (x, y, u, v) => {
      const px = x * 0.5;
      let d = 1;
      for (const [x0, y0, x1, y1, r0, r1] of limbs) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const t = clamp01(((px - x0) * dx + (y - y0) * dy) / Math.max(1e-6, dx * dx + dy * dy));
        d = Math.min(d, Math.hypot(px - x0 - dx * t, y - y0 - dy * t) - (r0 + (r1 - r0) * t));
      }
      const a = 1 - smooth(-0.006, 0.006, d);
      // 輪郭の帯だけ縁の色にする
      return [a, a * smooth(-0.034, -0.01, d), fbm(noise2, u, v, 8, 4)];
    });
  }

  // 煙: 重なる丸を雑音でゆがめる
  {
    const rand = seeded(77);
    const blobs: [number, number, number][] = [[0, 0, 0.62]];
    for (let i = 0; i < 9; i += 1) {
      const a = rand() * Math.PI * 2;
      const d = 0.2 + rand() * 0.32;
      blobs.push([Math.cos(a) * d, Math.sin(a) * d, 0.22 + rand() * 0.2]);
    }
    yield* shade(tiles[TILE.smoke]!, (x, y, u, v) => {
      const wx = x + (fbm(noise, u, v, 4, 4) - 0.5) * 0.34;
      const wy = y + (fbm(noise2, u, v, 4, 4) - 0.5) * 0.34;
      let d = 0;
      for (const [bx, by, br] of blobs) d = Math.max(d, 1 - smooth(br * 0.45, br, Math.hypot(wx - bx, wy - by)));
      const n = fbm(noise, u + 0.37, v + 0.11, 8, 4);
      const a = d * (0.55 + n * 0.7) * (1 - smooth(0.82, 1, Math.hypot(x, y)));
      return [clamp01(a), clamp01(a * a * n * 1.4), n];
    });
  }

  // 炎の舌: 下が太く上がすぼまり、雑音で裂ける
  yield* shade(tiles[TILE.flame]!, (x, _y, u, v) => {
    const n = fbm(noise, u, v, 4, 5);
    const n2 = fbm(noise2, u, v * 0.7, 8, 4);
    const sway = (n - 0.5) * 0.7 * v + Math.sin(v * 7.5) * 0.08 * v;
    const width = Math.max(0, Math.sin(Math.min(1, v * 1.25 + 0.08) * Math.PI * 0.5)) * (1 - v) ** 0.75 * 0.78;
    const d = Math.abs(x - sway);
    let a = 1 - smooth(width * 0.35, width + 0.04, d);
    a *= smooth(0.0, 0.14, v) * (1 - smooth(0.78, 0.99, v));
    a *= clamp01(0.45 + n2 * 1.25 - v * 0.35);
    const heat = clamp01((1 - d / Math.max(0.05, width)) * (1 - v * 1.25)) * a;
    return [clamp01(a), clamp01(heat * 1.5), n2];
  });

  // 墨の飛沫: いびつな丸と、外へ飛ぶ雫と筋
  {
    const t = tiles[TILE.splat]!;
    yield* shade(t, (x, y, u, v) => {
      const a = Math.atan2(y, x);
      const r = Math.hypot(x, y);
      const edge = 0.36 + (fbm(noise, a / (Math.PI * 2) + 0.5, 0.25, 8, 3) - 0.5) * 0.42;
      const body = 1 - smooth(edge - 0.015, edge + 0.015, r);
      const n = fbm(noise2, u, v, 8, 4);
      return [body, body * smooth(edge, 0, r) * 0.4, n];
    });
    const rand = seeded(303);
    for (let i = 0; i < 26; i += 1) {
      const a = rand() * Math.PI * 2;
      const d = 0.4 + rand() ** 1.6 * 0.5;
      const size = 0.012 + (1 - d) * 0.07 * rand();
      stamp(t, Math.cos(a) * d, Math.sin(a) * d, size, 1, 0, rand());
      if (rand() < 0.55) {
        stroke(
          t,
          [
            [Math.cos(a) * 0.3, Math.sin(a) * 0.3],
            [Math.cos(a) * (d - 0.03), Math.sin(a) * (d - 0.03)],
          ],
          0.03 * rand() + 0.012,
          0.004,
          0,
          () => rand(),
        );
      }
    }
  }

  // 筆の払い: 左から入って右へかすれる(U が筆の進む向き)
  yield* shade(tiles[TILE.brush]!, (x, y, u, v) => {
    const t = (x + 0.95) / 1.9;
    if (t < 0 || t > 1) return [0, 0, 0];
    const bristle = fbm(noise, u * 0.35, v * 3, 16, 3);
    const wobble = (fbm(noise2, u, 0.5, 4, 3) - 0.5) * 0.18;
    const width = 0.42 * smooth(0, 0.07, t) * (1 - t * 0.62) + 0.02;
    const d = Math.abs(y - wobble);
    let a = 1 - smooth(width * 0.75, width, d);
    const dry = smooth(0.35, 0.95, t);
    a *= smooth(dry * 0.55 - 0.08, dry * 0.55 + 0.04, bristle);
    return [clamp01(a), clamp01((1 - d / width) * (1 - t) * a), bristle];
  });

  yield* shade(tiles[TILE.ring]!, (x, y, u, v) => {
    const r = Math.hypot(x, y);
    const n = fbm(noise, u, v, 8, 4);
    const line = Math.exp(-(((r - 0.9) / 0.024) ** 2));
    const inner = smooth(0.5, 0.88, r) ** 2 * (r < 0.9 ? 1 : 0) * 0.24 * (0.4 + n * 1.2);
    return [clamp01(line + inner), clamp01(line * line), n];
  });

  yield;

  radialBranches(tiles[TILE.crack]!, seeded(1207), 9, 0.9, 0.018, 0.003);

  // 紋: 同心円、八芒、刻み、書き文字めいた印
  {
    const t = tiles[TILE.sigil]!;
    const polar = (x: number, y: number): number => (Math.atan2(y, x) + Math.PI) / (Math.PI * 2);
    const line = (pts: [number, number][], w: number, core = 1): void => stroke(t, pts, w, w, core, polar);
    line(arcPoints(0.95, 0, Math.PI * 2, 128), 0.012);
    line(arcPoints(0.9, 0, Math.PI * 2, 128), 0.004, 0.4);
    line(arcPoints(0.66, 0, Math.PI * 2, 96), 0.009);
    line(arcPoints(0.26, 0, Math.PI * 2, 48), 0.007);
    for (let k = 0; k < 2; k += 1) {
      const sq: [number, number][] = [];
      for (let i = 0; i <= 4; i += 1) {
        const a = (i / 4) * Math.PI * 2 + (k * Math.PI) / 4;
        sq.push([Math.cos(a) * 0.66, Math.sin(a) * 0.66]);
      }
      line(sq, 0.006, 0.7);
    }
    for (let i = 0; i < 48; i += 1) {
      const a = (i / 48) * Math.PI * 2;
      const r0 = i % 4 === 0 ? 0.6 : 0.625;
      line(
        [
          [Math.cos(a) * r0, Math.sin(a) * r0],
          [Math.cos(a) * 0.66, Math.sin(a) * 0.66],
        ],
        0.004,
        0.3,
      );
    }
    const rand = seeded(5150);
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const cx = Math.cos(a) * 0.78;
      const cy = Math.sin(a) * 0.78;
      const ex = -Math.sin(a);
      const ey = Math.cos(a);
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      const put = (p: number, q: number): [number, number] => [cx + ex * p + nx * q, cy + ey * p + ny * q];
      const strokes = 4 + Math.floor(rand() * 3);
      for (let s = 0; s < strokes; s += 1) {
        const horizontal = rand() < 0.5;
        const o = (rand() - 0.5) * 0.14;
        const from = (rand() - 0.5) * 0.1 - 0.035;
        const to = from + 0.05 + rand() * 0.06;
        line(horizontal ? [put(from, o), put(to, o + (rand() - 0.5) * 0.03)] : [put(o, from), put(o + (rand() - 0.5) * 0.03, to)], 0.007);
      }
    }
  }

  yield;

  radialBranches(tiles[TILE.discharge]!, seeded(8086), 6, 1.5, 0.017, 0.002);

  // 破片: 角ばった欠片
  yield* shade(tiles[TILE.shard]!, (x, y, u, v) => {
    const edges: [number, number, number][] = [
      [0.94, 0.34, 0.42],
      [-0.2, 0.98, 0.62],
      [-0.97, 0.22, 0.36],
      [-0.1, -0.99, 0.72],
      [0.72, -0.69, 0.4],
    ];
    let d = -1;
    for (const [nx, ny, off] of edges) d = Math.max(d, x * nx + y * ny - off);
    const a = 1 - smooth(-0.02, 0.02, d);
    return [a, a * smooth(-0.12, -0.01, d), fbm(noise, u, v, 8, 3)];
  });

  // 花びら
  yield* shade(tiles[TILE.petal]!, (x, y, u, v) => {
    const t = (y + 0.85) / 1.7;
    if (t < 0 || t > 1) return [0, 0, 0];
    const w = Math.sin(Math.PI * t ** 0.8) * 0.42;
    const d = Math.abs(x + Math.sin(t * 3) * 0.08);
    const a = 1 - smooth(w - 0.04, w, d);
    return [a, a * (1 - smooth(0, w, d)) * t, fbm(noise, u, v, 8, 3)];
  });

  yield* shade(tiles[TILE.streak]!, (x, y) => {
    const body = Math.max(0, 1 - Math.abs(x)) ** 1.2;
    const a = Math.exp(-((y / (0.12 * body + 0.02)) ** 2)) * body;
    const core = Math.exp(-((y / 0.05) ** 2)) * body * body;
    return [clamp01(a), clamp01(core), 0.5];
  });

  // 球: 縁だけが2色目になる(黒い太陽、黒い球)
  yield* shade(tiles[TILE.orb]!, (x, y, u, v) => {
    const r = Math.hypot(x, y);
    const n = fbm(noise, u, v, 8, 4);
    const body = 1 - smooth(0.6, 0.66, r);
    const halo = Math.exp(-(((r - 0.66) / 0.09) ** 2)) * (0.55 + n * 0.9);
    const outer = Math.exp(-Math.max(0, r - 0.62) * 9) * (1 - body) * 0.7 * (0.4 + n * 1.2);
    return [clamp01(body + halo + outer * (1 - smooth(0.9, 1, r))), clamp01(halo * 1.2 + outer), n];
  });

  // 放射の閃き
  {
    const rand = seeded(64);
    const spikes: number[] = [];
    for (let i = 0; i < 40; i += 1) spikes.push(rand() ** 2.4);
    yield* shade(tiles[TILE.burst]!, (x, y) => {
      const r = Math.hypot(x, y);
      const a = ((Math.atan2(y, x) + Math.PI) / (Math.PI * 2)) * spikes.length;
      const i = Math.floor(a);
      const f = a - i;
      const s = spikes[i % spikes.length]!;
      const ray = Math.max(0, 1 - Math.abs(f - 0.5) * 2) ** 2;
      const reach = 0.28 + s * 0.68;
      const v = ray * Math.max(0, 1 - r / reach) ** 0.7;
      const core = Math.exp(-r * r * 26);
      return [clamp01(v + core), clamp01(core * 1.3 + v * (1 - r) * 0.6), 0.5];
    });
  }

  // 火の粉と灰
  yield* shade(tiles[TILE.ember]!, (x, y, u, v) => {
    const n = fbm(noise, u, v, 8, 3);
    const r = Math.hypot(x * 1.15, y * 0.9) + (n - 0.5) * 0.5;
    const dot = 1 - smooth(0.22, 0.34, r);
    const halo = Math.exp(-(x * x + y * y) * 7) * 0.4;
    return [clamp01(dot + halo), dot * smooth(0.3, 0, r), n];
  });

  return tiles;
}

function* atlasPixels(): Generator<void, Uint8Array<ArrayBuffer>> {
  const size = TILE_PX * GRID;
  const out = new Uint8Array(new ArrayBuffer(size * size * 4));
  const tiles = yield* drawTiles();
  for (let t = 0; t < tiles.length; t += 1) {
    const tile = tiles[t]!;
    const ox = (t % GRID) * TILE_PX;
    const oy = Math.floor(t / GRID) * TILE_PX;
    for (let y = 0; y < TILE_PX; y += 1) {
      for (let x = 0; x < TILE_PX; x += 1) {
        const i = y * TILE_PX + x;
        const o = ((oy + y) * size + ox + x) * 4;
        out[o] = Math.round(clamp01(tile.r[i]!) * 255);
        out[o + 1] = Math.round(clamp01(tile.g[i]!) * 255);
        out[o + 2] = Math.round(clamp01(tile.b[i]!) * 255);
        out[o + 3] = 255;
      }
    }
    yield;
  }
  return out;
}

function* noisePixels(): Generator<void, Uint8Array<ArrayBuffer>> {
  const a = makeNoise(13);
  const b = makeNoise(137);
  const c = makeNoise(1337);
  const out = new Uint8Array(new ArrayBuffer(NOISE_PX * NOISE_PX * 4));
  for (let y = 0; y < NOISE_PX; y += 1) {
    for (let x = 0; x < NOISE_PX; x += 1) {
      const u = x / NOISE_PX;
      const v = y / NOISE_PX;
      const o = (y * NOISE_PX + x) * 4;
      out[o] = Math.round(clamp01(fbm(a, u, v, 4, 5)) * 255);
      out[o + 1] = Math.round(clamp01(fbm(b, u, v, 8, 4)) * 255);
      // 稜線: 細い筋(ひび、稲光のにじみ)
      out[o + 2] = Math.round(clamp01(1 - Math.abs(fbm(c, u, v, 4, 4) - 0.5) * 4) * 255);
      out[o + 3] = 255;
    }
    if (y % 32 === 31) yield;
  }
  return out;
}

const atlasBuild = new IdleBuild(atlasPixels);
const noiseBuild = new IdleBuild(noisePixels);
export const buildAtlasPixels = (): Uint8Array<ArrayBuffer> => atlasBuild.get();
export const buildNoisePixels = (): Uint8Array<ArrayBuffer> => noiseBuild.get();

/** 出撃で止まらないよう、待ち時間に少しずつ描く。描き終えたら true */
export function prewarmEmperorAtlas(budgetMs: number): boolean {
  return atlasBuild.advance(budgetMs) && noiseBuild.advance(budgetMs);
}

export function createAtlasTexture(): THREE.DataTexture {
  const size = TILE_PX * GRID;
  const tex = new THREE.DataTexture(buildAtlasPixels(), size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function createNoiseTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(buildNoisePixels(), NOISE_PX, NOISE_PX, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  // 空のドームは角度の継ぎ目があるので、縮小版を持たない
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}
