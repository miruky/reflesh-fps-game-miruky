import * as THREE from 'three';
import { IdleBuild } from '../../core/idle-build';

// 粒子と弾痕の絵。画像ファイルは持たず、最初の試合の準備中に1回だけ計算して使い回す。

/** 粒子の絵の番号。1枚に4×4で並べる */
export const FX_TILE = {
  billowA: 0, // もくもくした煙
  billowB: 1,
  dustA: 2, // 薄い粉塵
  dustB: 3,
  glow: 4, // 丸い光
  streak: 5, // 横に長い火花
  chipA: 6, // 角ばった破片
  chipB: 7,
  starA: 8, // 銃口の炎(正面)
  starB: 9,
  tongue: 10, // 銃口の炎(横)
  ring: 11, // 衝撃波の輪
  droplets: 12, // 水しぶき
  spatter: 13, // 血
  splinter: 14, // 木片
  shard: 15, // ガラス片
} as const;

/** 弾痕の絵の番号 */
export const DECAL_TILE = {
  concreteA: 0,
  concreteB: 1,
  metalA: 2,
  metalB: 3,
  woodA: 4,
  woodB: 5,
  dirtA: 6,
  dirtB: 7,
  glassA: 8,
  glassB: 9,
  scorchA: 10,
  scorchB: 11,
  bloodA: 12,
  bloodB: 13,
  snowA: 14,
  slash: 15,
} as const;

const GRID = 4;
const FX_TILE_PX = 192;
const DECAL_TILE_PX = 128;

// 試合の乱数を進めないよう、絵の中の乱数は自前で持つ
function lattice(seed: number): Float32Array {
  const table = new Float32Array(4096);
  let a = seed | 0;
  for (let i = 0; i < table.length; i += 1) {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    table[i] = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return table;
}

function noise(table: Float32Array, x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const row0 = (yi & 63) * 64;
  const row1 = ((yi + 1) & 63) * 64;
  const x0 = xi & 63;
  const x1 = (xi + 1) & 63;
  const a = table[row0 + x0]!;
  const b = table[row0 + x1]!;
  const c = table[row1 + x0]!;
  const d = table[row1 + x1]!;
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm(table: Float32Array, x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(table, x, y) * amp;
    norm += amp;
    amp *= 0.5;
    x = x * 2.03 + 17.1;
    y = y * 2.03 + 9.7;
  }
  return sum / norm;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number): number => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** u,v は -1..1。out へ r=陰影 g=燃える濃さ b=芯の白さ a=不透明度 を書く */
type Paint = (u: number, v: number, out: [number, number, number, number]) => void;

interface Blob { x: number; y: number; z: number; r: number }

// 重なった球の手前ほど重く混ぜて陰影を作り、もくもくした立体に見せる
function billow(seed: number): Paint {
  const table = lattice(seed);
  const blobs: Blob[] = [];
  for (let i = 0; i < 26; i += 1) {
    const a = table[i * 4]! * Math.PI * 2;
    const d = Math.sqrt(table[i * 4 + 1]!) * 0.58;
    blobs.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, z: table[i * 4 + 2]! * 0.3 - d * 0.35, r: 0.2 + table[i * 4 + 3]! * 0.24 });
  }
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const wx = u + (fbm(table, u * 4 + 11, v * 4 + 3, 4) - 0.5) * 0.34;
    const wy = v + (fbm(table, u * 4 + 31, v * 4 + 47, 4) - 0.5) * 0.34;
    let weight = 1e-4;
    let light = 0;
    let cover = 0;
    for (const b of blobs) {
      const dx = (wx - b.x) / b.r;
      const dy = (wy - b.y) / b.r;
      const d2 = dx * dx + dy * dy;
      if (d2 >= 1) continue;
      const nz = Math.sqrt(1 - d2);
      cover += (1 - d2) * 0.8;
      const k = Math.exp((b.z + nz * b.r) * 16) * (1 - d2);
      weight += k;
      light += k * (0.5 + dy * 0.44 - dx * 0.16 + (nz - 0.6) * 0.3 + b.z * 0.6);
    }
    const grain = fbm(table, u * 9 + 5, v * 9 + 71, 4);
    const edge = smooth(0, 0.7, cover) * smooth(1, 0.68, r);
    out[0] = clamp01((light / weight) * (0.74 + grain * 0.52));
    out[1] = clamp01(edge * (0.2 + grain * 0.95) * (1.1 - r * 0.55));
    out[2] = 0;
    out[3] = clamp01(edge * (0.66 + grain * 0.6));
  };
}

function dust(seed: number): Paint {
  const table = lattice(seed);
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const wx = u * 2.1 + fbm(table, u * 2 + 3, v * 2 + 8, 2) * 1.3;
    const wy = v * 2.1 + fbm(table, u * 2 + 27, v * 2 + 41, 2) * 1.3;
    const n = fbm(table, wx + 7, wy + 13, 5);
    const a = clamp01(smooth(1, 0.25, r) * (0.35 + 0.65 * smooth(0.3, 0.62, n)) * smooth(0.05, 0.5, n + (1 - r) * 0.35));
    out[0] = clamp01(0.48 + v * 0.2 + (n - 0.5) * 1.1);
    out[1] = a * n;
    out[2] = 0;
    out[3] = a;
  };
}

const glow: Paint = (u, v, out) => {
  const r = Math.hypot(u, v);
  const g = Math.exp(-r * r * 5.5) * smooth(1, 0.7, r);
  out[0] = 1;
  out[1] = g;
  out[2] = Math.exp(-r * r * 26);
  out[3] = g;
};

const streak: Paint = (u, v, out) => {
  // 右端が頭。尾へ向かって細く暗くなる
  const along = (u + 1) / 2;
  const w = 0.1 + 0.42 * along * along;
  const body = Math.exp(-(v * v) / (w * w)) * smooth(0, 0.35, along) * smooth(1, 0.9, along);
  out[0] = 1;
  out[1] = body;
  out[2] = Math.exp(-(v * v) / (w * w * 0.16)) * smooth(0.3, 0.95, along) * smooth(1, 0.92, along);
  out[3] = body;
};

function polygon(seed: number, points: number, jag: number): Paint {
  const table = lattice(seed);
  const corners = Array.from({ length: points + 1 }, (_, i) => {
    const a = ((i % points) / points) * Math.PI * 2 + table[(i % points) + 40]! * 0.7;
    const r = 0.42 + table[i % points]! * 0.5;
    return [Math.cos(a) * r, Math.sin(a) * r] as const;
  });
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const turn = Math.atan2(v, u);
    let i = 0;
    let edge = 0.3;
    // 中心から見て、どの辺の方向にいるか
    for (let k = 0; k < points; k += 1) {
      const [ax, ay] = corners[k]!;
      const [bx, by] = corners[k + 1]!;
      const from = Math.atan2(ay, ax);
      let span = Math.atan2(by, bx) - from;
      let at = turn - from;
      while (span <= 0) span += Math.PI * 2;
      while (at < 0) at += Math.PI * 2;
      if (at > span) continue;
      const den = Math.cos(turn) * (by - ay) - Math.sin(turn) * (bx - ax);
      edge = (ax * (by - ay) - ay * (bx - ax)) / (den || 1e-6);
      i = k;
      break;
    }
    const inside = smooth(edge, edge - 0.07, r);
    const facet = table[(i % points) + 20]!;
    out[0] = clamp01(0.3 + facet * 0.5 + v * 0.25 + (fbm(table, u * jag, v * jag, 3) - 0.5) * 0.5);
    out[1] = inside;
    out[2] = 0;
    out[3] = inside;
  };
}

// 銃口から噴き出す炎。長さも太さも不ぞろいな舌を、乱れた空気で歪ませる。そろえると星の記号に見える
function star(seed: number, petals: number): Paint {
  const table = lattice(seed);
  const spikes = Array.from({ length: petals }, (_, i) => ({
    a: ((i + (table[i]! - 0.5) * 1.1) / petals) * Math.PI * 2,
    len: 0.3 + table[i + 10]! ** 1.6 * 0.66,
    width: 0.2 + table[i + 20]! * 0.2,
  }));
  return (u, v, out) => {
    const far = Math.hypot(u, v);
    const warp = 0.16 + far * 0.34;
    const x = u + (fbm(table, u * 3.4 + 5, v * 3.4 + 9, 3) - 0.5) * warp;
    const y = v + (fbm(table, u * 3.4 + 31, v * 3.4 + 17, 3) - 0.5) * warp;
    const r = Math.hypot(x, y);
    const a = Math.atan2(y, x);
    const rough = fbm(table, u * 8 + 5, v * 8 + 9, 4);
    let flame = 0;
    for (const s of spikes) {
      let d = Math.abs(a - s.a) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      const t = r / (s.len * (0.7 + rough * 0.6));
      if (t >= 1) continue;
      // 根元が太く、先でちぎれる炎の舌
      const half = s.width * (1 - t) * (0.8 + 2 * t);
      const off = r * Math.sin(Math.min(d, Math.PI / 2));
      const torn = smooth(0.1, 0.42, rough + (1 - t) * 0.5 - 0.16);
      flame = Math.max(flame, Math.exp(-(off * off) / (half * half * 0.5 + 1e-5)) * (1 - t * t) * torn);
    }
    const core = Math.exp(-r * r * 13) * (0.72 + rough * 0.56);
    const halo = Math.exp(-far * far * 6) * 0.2;
    const body = clamp01(Math.max(flame * (0.62 + rough * 0.7), core, halo) * smooth(1, 0.86, far));
    out[0] = 1;
    out[1] = body;
    out[2] = clamp01(core * 1.15 + flame * flame * 0.3);
    out[3] = body;
  };
}

const tongue = (seed: number): Paint => {
  const table = lattice(seed);
  return (u, v, out) => {
    // 左端が銃口。根元は細く、膨らんでから先細りになる
    const t = (u + 1) / 2;
    const rough = fbm(table, u * 5 + 3, v * 7 + 4, 4);
    const half = (0.16 + 0.5 * Math.sin(Math.min(1, t * 1.5) * Math.PI * 0.62)) * (1 - t * t) * (0.7 + rough * 0.6);
    const body = Math.exp(-(v * v) / (half * half * 0.42 + 1e-4)) * smooth(1, 0.62, t + rough * 0.2) * smooth(0, 0.05, t);
    out[0] = 1;
    out[1] = body;
    out[2] = clamp01(Math.exp(-(v * v) / (half * half * 0.1 + 1e-4)) * (1 - t * 1.25));
    out[3] = clamp01(body);
  };
};

const ring = (seed: number): Paint => {
  const table = lattice(seed);
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const a = Math.atan2(v, u);
    const n = fbm(table, Math.cos(a) * 3 + 8, Math.sin(a) * 3 + 8, 3);
    const edge = 0.84 + (n - 0.5) * 0.1;
    const band = r < edge ? Math.exp(-((edge - r) ** 2) / 0.02) : Math.exp(-((r - edge) ** 2) / 0.0018);
    out[0] = 0.9;
    out[1] = band;
    out[2] = band * 0.5;
    out[3] = clamp01(band * smooth(1, 0.93, r));
  };
};

// 点の集まり。spread が大きいほど外へ散る
function specks(seed: number, count: number, size: number, spread: number, stringy: number): Paint {
  const table = lattice(seed);
  const dots = Array.from({ length: count }, (_, i) => {
    const a = table[i * 5]! * Math.PI * 2;
    const d = Math.pow(table[i * 5 + 1]!, spread) * 0.86;
    return { x: Math.cos(a) * d, y: Math.sin(a) * d, c: Math.cos(a), s: Math.sin(a), r: size * (0.3 + table[i * 5 + 2]! * (1.2 - d * 0.7)), k: 1 + stringy * table[i * 5 + 3]! };
  });
  return (u, v, out) => {
    let a = 0;
    let hi = 0;
    for (const p of dots) {
      const dx = u - p.x;
      const dy = v - p.y;
      const along = (dx * p.c + dy * p.s) / p.k;
      const side = -dx * p.s + dy * p.c;
      const d2 = (along * along + side * side) / (p.r * p.r);
      if (d2 > 1.4) continue;
      a = Math.max(a, smooth(1.3, 0.55, d2));
      hi = Math.max(hi, Math.exp(-((along + p.r * 0.3) ** 2 + (side - p.r * 0.3) ** 2) / (p.r * p.r * 0.12)));
    }
    a *= smooth(1, 0.9, Math.hypot(u, v));
    out[0] = clamp01(0.45 + hi * 0.55);
    out[1] = a;
    out[2] = hi * a;
    out[3] = a;
  };
}

const splinter = (seed: number): Paint => {
  const table = lattice(seed);
  return (u, v, out) => {
    const half = 0.17 * (1 - Math.abs(u) ** 2.4) * (0.8 + 0.5 * noise(table, u * 6 + 4, 3));
    const inside = smooth(half, half - 0.05, Math.abs(v + u * 0.06));
    out[0] = clamp01(0.5 + v * 1.4 + (noise(table, u * 3, v * 40 + 9) - 0.5) * 0.7);
    out[1] = inside;
    out[2] = 0;
    out[3] = inside;
  };
};

const shard: Paint = (u, v, out) => {
  // 三角の薄い板。縁だけ光る
  const d = Math.max(-v - 0.55, v * 0.5 + u * 0.95 - 0.42, v * 0.5 - u * 0.8 - 0.4);
  const inside = smooth(0.02, -0.03, d);
  const rim = smooth(-0.16, -0.02, d) * inside;
  out[0] = clamp01(0.4 + rim * 0.6);
  out[1] = inside;
  out[2] = rim;
  out[3] = clamp01(inside * (0.35 + rim * 0.65));
};

function* paintAtlas(tilePx: number, paints: readonly Paint[], background: readonly [number, number, number, number]): Generator<void, Uint8Array<ArrayBuffer>> {
  const size = tilePx * GRID;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    for (let k = 0; k < 4; k += 1) data[i + k] = background[k]! * 255;
  }
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (const [index, paint] of paints.entries()) {
    const ox = (index % GRID) * tilePx;
    const oy = Math.floor(index / GRID) * tilePx;
    // 縮小した絵が隣のマスへにじまないよう、外周は背景のまま残す
    for (let y = 2; y < tilePx - 2; y += 1) {
      for (let x = 2; x < tilePx - 2; x += 1) {
        paint(((x + 0.5) / tilePx) * 2 - 1, ((y + 0.5) / tilePx) * 2 - 1, out);
        const at = ((oy + y) * size + ox + x) * 4;
        for (let k = 0; k < 4; k += 1) data[at + k] = clamp01(out[k]!) * 255;
      }
      if (y % 32 === 31) yield;
    }
  }
  return data;
}

function toTexture(data: Uint8Array<ArrayBuffer>, size: number): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.userData.shared = true;
  texture.needsUpdate = true;
  return texture;
}

const fxPixels = new IdleBuild(() => paintAtlas(FX_TILE_PX, [
  billow(11), billow(29), dust(43), dust(57),
  glow, streak, polygon(71, 6, 5), polygon(83, 5, 7),
  star(97, 4), star(113, 5), tongue(127), ring(139),
  specks(151, 46, 0.1, 0.62, 0.6), specks(163, 46, 0.1, 0.8, 2.2), splinter(173), shard,
], [0, 0, 0, 0]));
let fxAtlas: THREE.DataTexture | null = null;

/** 粒子の絵。r=陰影 g=燃える濃さ b=芯の白さ a=不透明度 */
export function fxAtlasTexture(): THREE.DataTexture {
  fxAtlas ??= toTexture(fxPixels.get(), FX_TILE_PX * GRID);
  return fxAtlas;
}

// ── 弾痕 ──
// 下の面の色へ「2倍の掛け算」で重ねる絵。0.5 が何もしない灰色で、暗いほど沈み、明るいほど浮く。
// 影や明かりは下の面が持っているので、どこへ貼っても馴染む。

interface HoleLook {
  hole: number; // 穴の半径
  rim: number; // 欠けの外側の半径
  chip: number; // 欠けた所の明るさ(0.5で変化なし)
  crack: number; // ひびの強さ
  ragged: number; // 輪郭の荒れ
  tint: readonly [number, number, number];
}

function bulletHole(seed: number, look: HoleLook): Paint {
  const table = lattice(seed);
  const cracks = Array.from({ length: 7 }, (_, i) => ({ a: ((i + table[i]!) / 7) * Math.PI * 2, len: 0.35 + table[i + 9]! * 0.6 }));
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const a = Math.atan2(v, u);
    const n = fbm(table, Math.cos(a) * 2.6 + 9, Math.sin(a) * 2.6 + 9, 3) - 0.5;
    const g = fbm(table, u * 12 + 3, v * 12 + 6, 3) - 0.5;
    const rimR = look.rim * (1 + n * look.ragged);
    const holeR = look.hole * (1 + n * 0.5);
    let value = 0.5;
    // 欠けたすり鉢: 上の縁は影、下の縁は光が当たる
    const bowl = smooth(rimR, rimR - 0.07, r);
    value += bowl * (look.chip - 0.5 + g * 0.24 - (v / (rimR + 1e-4)) * 0.13);
    let crack = 0;
    for (const c of cracks) {
      let d = Math.abs(a - c.a) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (r < rimR * 0.8 || r > c.len) continue;
      crack = Math.max(crack, smooth(0.022, 0.004, r * d + g * 0.03) * (1 - r / c.len));
    }
    value -= crack * look.crack;
    // 穴の底はほぼ黒。縁に弾のこすれた輪が残る
    value *= 1 - smooth(holeR + 0.05, holeR - 0.03, r) * 0.96;
    value *= 1 - Math.exp(-((r - holeR - 0.05) ** 2) / 0.0016) * 0.35;
    // 外側の煤
    value *= 1 - Math.exp(-r * r * 9) * 0.22;
    const fade = smooth(1, 0.7, r);
    for (let k = 0; k < 3; k += 1) {
      const tinted = value < 0.5 ? value : 0.5 + (value - 0.5) * look.tint[k]!;
      out[k] = 0.5 + (tinted - 0.5) * fade;
    }
    out[3] = fade;
  };
}

function glassHole(seed: number): Paint {
  const table = lattice(seed);
  const rays = Array.from({ length: 13 }, (_, i) => ({ a: ((i + table[i]! * 0.8) / 13) * Math.PI * 2, len: 0.45 + table[i + 20]! * 0.5 }));
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const a = Math.atan2(v, u);
    let line = 0;
    for (const ray of rays) {
      let d = Math.abs(a - ray.a) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (r < ray.len) line = Math.max(line, smooth(0.02, 0.003, r * d) * (1 - (r / ray.len) ** 2));
    }
    for (const c of [0.22, 0.42, 0.66]) {
      const wob = c * (0.9 + 0.2 * noise(table, a * 2.2 + 8, c * 9));
      line = Math.max(line, smooth(0.014, 0.002, Math.abs(r - wob)) * (1 - c) * 0.9);
    }
    const frost = Math.exp(-r * r * 30) * 0.9;
    let value = 0.5 + Math.max(line, frost) * 0.5;
    value *= 1 - smooth(0.1, 0.06, r) * 0.9;
    out[0] = out[1] = out[2] = clamp01(value);
    out[3] = 1;
  };
}

function scorch(seed: number): Paint {
  const table = lattice(seed);
  return (u, v, out) => {
    const r = Math.hypot(u, v);
    const a = Math.atan2(v, u);
    const rays = fbm(table, Math.cos(a) * 5 + 9, Math.sin(a) * 5 + 9 + r * 0.6, 4);
    const grain = fbm(table, u * 10 + 4, v * 10 + 7, 4);
    const reach = 0.5 + rays * 0.72;
    const soot = smooth(reach, reach * 0.2, r) * (0.72 + grain * 0.5);
    const ash = Math.exp(-((r - 0.16) ** 2) / 0.02) * (grain - 0.35) * 0.34;
    const value = 0.5 * (1 - clamp01(soot) * 0.86) + ash * smooth(0.5, 0.1, r);
    const fade = smooth(1, 0.82, r);
    out[0] = 0.5 + (value * 1.02 - 0.5) * fade;
    out[1] = 0.5 + (value - 0.5) * fade;
    out[2] = 0.5 + (value * 0.97 - 0.5) * fade;
    out[3] = 1;
  };
}

function bloodStain(seed: number, count: number): Paint {
  const table = lattice(seed);
  const drops = specks(seed + 1, count, 0.13, 0.9, 3.2);
  const s: [number, number, number, number] = [0, 0, 0, 0];
  return (u, v, out) => {
    drops(u, v, s);
    const r = Math.hypot(u, v);
    const pool = smooth(0.34, 0.2, r * (0.8 + fbm(table, u * 5 + 2, v * 5 + 2, 3) * 0.7));
    const k = clamp01(Math.max(s[3], pool)) * smooth(1, 0.85, r);
    out[0] = 0.5 + (0.24 - 0.5) * k;
    out[1] = 0.5 + (0.045 - 0.5) * k;
    out[2] = 0.5 + (0.04 - 0.5) * k;
    out[3] = 1;
  };
}

// 刃物の傷
const slashMark = (seed: number): Paint => {
  const table = lattice(seed);
  return (u, v, out) => {
    const half = 0.05 * (1 - u * u) * (0.7 + noise(table, u * 9 + 3, 2) * 0.6);
    const d = Math.abs(v);
    const cut = smooth(half, half * 0.3, d);
    const lip = Math.exp(-((d - half * 1.3) ** 2) / 0.0006) * (v < 0 ? 1 : 0.2) * (1 - u * u);
    const value = clamp01(0.5 * (1 - cut * 0.9) + lip * 0.3);
    out[0] = out[1] = out[2] = value;
    out[3] = 1;
  };
};

const WHITE = [1, 1, 1] as const;
const CONCRETE: HoleLook = { hole: 0.15, rim: 0.46, chip: 0.66, crack: 0.34, ragged: 1.5, tint: WHITE };
const METAL: HoleLook = { hole: 0.16, rim: 0.42, chip: 1, crack: 0, ragged: 0.35, tint: [0.92, 0.97, 1.05] };
const WOOD: HoleLook = { hole: 0.15, rim: 0.42, chip: 0.84, crack: 0.3, ragged: 1.9, tint: [1.25, 0.95, 0.55] };
const DIRT: HoleLook = { hole: 0.2, rim: 0.56, chip: 0.38, crack: 0.1, ragged: 1.1, tint: WHITE };
const SNOW: HoleLook = { hole: 0.22, rim: 0.5, chip: 0.4, crack: 0, ragged: 0.8, tint: WHITE };

const decalPixels = new IdleBuild(() => paintAtlas(DECAL_TILE_PX, [
  bulletHole(201, CONCRETE), bulletHole(211, CONCRETE), bulletHole(223, METAL), bulletHole(227, METAL),
  bulletHole(229, WOOD), bulletHole(233, WOOD), bulletHole(239, DIRT), bulletHole(241, DIRT),
  glassHole(251), glassHole(257), scorch(263), scorch(269),
  bloodStain(271, 30), bloodStain(277, 44), bulletHole(281, SNOW), slashMark(283),
], [0.5, 0.5, 0.5, 1]));
let decalAtlas: THREE.DataTexture | null = null;

export function decalAtlasTexture(): THREE.DataTexture {
  if (!decalAtlas) {
    decalAtlas = toTexture(decalPixels.get(), DECAL_TILE_PX * GRID);
    decalAtlas.anisotropy = 4;
  }
  return decalAtlas;
}

/** 出撃で止まらないよう、待ち時間に少しずつ描く。描き終えたら true */
export function prewarmFxAtlas(budgetMs: number): boolean {
  return fxPixels.advance(budgetMs) && decalPixels.advance(budgetMs);
}

/** 4×4の絵のどこを使うか(左下の角) */
export const ATLAS_GRID = GRID;
