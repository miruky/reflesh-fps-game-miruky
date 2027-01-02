import type { Cell, Kit } from './architecture-kit';
import { card } from './architecture-foliage';
import { lamp } from './architecture-facade';
import { Face, frameAt, hash3, paint, shade, tinted, type Frame, type MeshSink, type Paint } from './architecture-mesh';

/** 箱1つの範囲 */
export interface Block {
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
}

export type CoverKind =
  | 'crates' | 'cases' | 'container' | 'sandbags' | 'barrier' | 'masonry' | 'brickwall' | 'machine'
  | 'logs' | 'pipes' | 'hedge' | 'hut' | 'rock' | 'planter' | 'tarp' | 'bales' | 'stall' | 'screen' | 'scrap' | 'ice';

interface Side {
  readonly f: Frame;
  /** 面の幅の半分。u は -half..half */
  readonly half: number;
}

const FR = Face.Front | Face.Left | Face.Right;
const FTB = Face.Front | Face.Top | Face.Bottom;

export function sidesOf(b: Block): readonly [Side, Side, Side, Side] {
  const cx = (b.x0 + b.x1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  const hw = (b.x1 - b.x0) / 2;
  const hd = (b.z1 - b.z0) / 2;
  return [
    { f: frameAt(b.x1, cz, 1, 0), half: hd },
    { f: frameAt(b.x0, cz, -1, 0), half: hd },
    { f: frameAt(cx, b.z1, 0, 1), half: hw },
    { f: frameAt(cx, b.z0, 0, -1), half: hw },
  ];
}

const MENU: Readonly<Record<Kit['style'], { low: readonly CoverKind[]; mid: readonly CoverKind[] }>> = {
  industrial: { low: ['crates', 'barrier', 'pipes', 'sandbags', 'tarp', 'cases', 'barrier', 'scrap'], mid: ['container', 'container', 'crates', 'machine', 'container', 'tarp'] },
  concrete: { low: ['barrier', 'sandbags', 'cases', 'planter', 'barrier', 'crates', 'tarp'], mid: ['container', 'machine', 'screen', 'cases', 'barrier', 'tarp'] },
  brick: { low: ['brickwall', 'crates', 'sandbags', 'pipes', 'brickwall', 'tarp'], mid: ['container', 'hut', 'machine', 'brickwall', 'crates'] },
  european: { low: ['masonry', 'planter', 'crates', 'masonry', 'bales', 'planter'], mid: ['hut', 'hedge', 'stall', 'masonry', 'hut', 'crates'] },
  japanese: { low: ['masonry', 'crates', 'bales', 'masonry', 'logs', 'planter'], mid: ['stall', 'hut', 'screen', 'masonry', 'hut', 'crates'] },
  desert: { low: ['masonry', 'sandbags', 'crates', 'bales', 'rock', 'masonry'], mid: ['hut', 'stall', 'masonry', 'rock', 'crates'] },
  alpine: { low: ['logs', 'masonry', 'crates', 'rock', 'logs', 'sandbags'], mid: ['logs', 'hut', 'rock', 'container', 'crates'] },
  ruin: { low: ['barrier', 'scrap', 'masonry', 'sandbags', 'crates', 'scrap'], mid: ['container', 'scrap', 'hut', 'machine', 'tarp'] },
  infernal: { low: ['rock', 'masonry', 'pipes', 'rock', 'scrap'], mid: ['machine', 'rock', 'masonry', 'container', 'rock'] },
};

/** 箱の寸法と様式から、何に見立てるかを決める */
export function pickCover(kit: Kit, b: Block, seed: number): CoverKind {
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const h = b.y1 - b.y0;
  const major = Math.max(w, d);
  const minor = Math.min(w, d);
  const menu = h < 1.6 ? MENU[kit.style].low : MENU[kit.style].mid;
  const start = Math.floor(hash3(b.x0 + seed, h, b.z0) * menu.length);
  if (h >= 2.2 && minor >= 1.9 && major >= 2.6) {
    const garden = kit.style === 'european' && kit.art.groundAlt.surface === 'grass';
    return garden && h < 3.4 && hash3(b.x0, seed, b.z0) < 0.45 ? 'hedge' : 'hut';
  }
  for (let i = 0; i < menu.length; i += 1) {
    const kind = menu[(start + i) % menu.length]!;
    if (kind === 'container' && (major < 3.4 || minor < 1.7 || h < 1.9)) continue;
    if (kind === 'hut' && (major < 2.6 || minor < 1.6 || h < 2.2)) continue;
    if (kind === 'stall' && (minor < 1.7 || h < 2.1)) continue;
    if (kind === 'barrier' && minor > 2.4) continue;
    if ((kind === 'logs' || kind === 'pipes') && (major < 2.2 || minor < 0.9)) continue;
    // 薄い壁に袋や岩を並べると、箱の面からはみ出す
    if (minor < 0.7 && (kind === 'sandbags' || kind === 'bales' || kind === 'scrap' || kind === 'machine')) continue;
    if (kind === 'screen' && minor > 1.4) continue;
    if (kind === 'sandbags' && minor > 4.2) continue;
    if (kind === 'planter' && minor < 1.1) continue;
    if (kind === 'hedge' && kit.art.groundAlt.surface !== 'grass') continue;
    if (kind === 'rock' && minor < 1.1) continue;
    return kit.snow && kind === 'sandbags' ? 'ice' : kind;
  }
  return h < 1.6 ? (kit.style === 'industrial' || kit.style === 'concrete' ? 'cases' : 'masonry') : 'crates';
}

export function dressCover(c: Cell, kit: Kit, b: Block, kind: CoverKind, seed: number): void {
  switch (kind) {
    case 'hut':
    case 'crates': crates(c, kit, b, seed, false); break;
    case 'cases': crates(c, kit, b, seed, true); break;
    case 'container': containers(c, kit, b, seed); break;
    case 'sandbags': bags(c, kit, b, seed, paint('fabric', '#a79c88'), 0.56, 0.21); break;
    case 'ice': bags(c, kit, b, seed, paint('snow', '#dfe9f2'), 0.72, 0.3); break;
    case 'bales': bales(c, kit, b, seed); break;
    case 'barrier': barrier(c, kit, b, seed); break;
    case 'masonry': masonry(c, kit, b, seed); break;
    case 'brickwall': brickwall(c, kit, b); break;
    case 'machine': machine(c, kit, b, seed); break;
    case 'logs': stack(c, b, seed, 0.24, paint('bark', '#c7ae95'), paint('wood_beam', '#e2c7a2')); break;
    case 'pipes': stack(c, b, seed, 0.3, seed & 1 ? kit.paints.rust : kit.paints.concrete, kit.paints.dark, true); break;
    case 'rock': rock(c, kit, b, seed); break;
    case 'planter': planter(c, kit, b, seed); break;
    case 'hedge': hedge(c, kit, b, seed); break;
    case 'tarp': tarp(c, kit, b, seed); break;
    case 'stall': stall(c, kit, b, seed); break;
    case 'screen': screen(c, kit, b, seed); break;
    case 'scrap': scrap(c, kit, b, seed); break;
  }
  if (kit.paints.cap && kind !== 'stall') snowTop(c.base, b, kit.paints.cap);
}

/** 刈り込んだ生け垣。石の縁の上に、面が少しうねる葉の塊 */
function hedge(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base } = c;
  const foot = Math.min(0.5, (b.y1 - b.y0) * 0.22);
  const leaf = shade(kit.paints.leaf, 1.5);
  const deep = tinted(leaf, '#4f8a2a', 0.6);
  for (const { f, half } of sidesOf(b)) {
    base.bevelBox(f, -half, b.y0, -0.1, half, b.y0 + foot, 0.03, 0.03, kit.paints.stone, Face.Wall, 0.55, 1);
    const nu = Math.max(2, Math.round((half * 2) / 0.55));
    const nv = Math.max(2, Math.round((b.y1 - b.y0 - foot) / 0.5));
    const at = (i: number, j: number): [number, number, number] => {
      const edge = i === 0 || i === nu;
      const u = -half + 0.06 + ((half * 2 - 0.12) * i) / nu;
      const v = b.y0 + foot + ((b.y1 - b.y0 - foot) * j) / nv;
      return [u, v, edge ? -0.05 : -0.05 + hash3(f.x + f.ux * u + seed, v, f.z + f.uz * u) * 0.12 - (j === nv ? 0.05 : 0)];
    };
    const lit = (i: number, j: number): number => 0.5 + (0.4 * j) / nv + 0.1 * hash3(f.x + i, j, seed + f.z);
    for (let i = 0; i < nu; i += 1) {
      for (let j = 0; j < nv; j += 1) base.slant(f, ...at(i, j), ...at(i + 1, j), ...at(i + 1, j + 1), ...at(i, j + 1), deep, lit(0, j), lit(0, j + 1));
    }
    // 面と輪郭を崩す葉の房。上へはみ出すのは指の長さまで
    const room = b.y1 - b.y0 - foot;
    const n = Math.min(260, Math.round(half * 2 * room * 5.5));
    for (let i = 0; i < n; i += 1) {
      const k = 0.27 + hash3(i, 7, f.z + seed) * 0.17;
      const u = -half + k + (half * 2 - k * 2) * ((i * 0.754877 + hash3(seed, f.x, 1)) % 1);
      const rim = i % 5 === 0;
      const v = rim ? b.y1 - k * 1.3 : b.y0 + foot * 0.8 + (room - k * 1.6) * ((i * 0.56984 + hash3(seed, f.z, 2)) % 1);
      const lean = (hash3(i, 11, f.x) - 0.5) * k;
      const q = shade(leaf, 0.62 + hash3(i, 5, seed) * 0.5);
      card(
        c.leaf, [f.x + f.ux * u - f.nx * 0.02, v, f.z + f.uz * u - f.nz * 0.02], [f.ux * lean + f.nx * 0.1, k * 1.5, f.uz * lean + f.nz * 0.1],
        [f.ux * k, lean * 0.4, f.uz * k], [f.nx * 0.5, 1, f.nz * 0.5], 'broad', q, rim ? 0.8 : 0.55, 1,
      );
    }
  }
  top(base, b, shade(leaf, 0.7), 0.06, b.y1 - 0.02, 0.95);
}

// 上に積もった雪。縁が丸く少し垂れる
function snowTop(s: MeshSink, b: Block, p: Paint): void {
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const hw = (b.x1 - b.x0) / 2;
  const d = b.z1 - b.z0;
  s.flat(f, -hw + 0.05, -d + 0.05, hw - 0.05, -0.05, b.y1 + 0.05, p, true);
  for (const { f: g, half } of sidesOf(b)) {
    s.slant(g, -half, b.y1 - 0.07, 0.03, half, b.y1 - 0.07, 0.03, half - 0.05, b.y1 + 0.05, -0.05, -half + 0.05, b.y1 + 0.05, -0.05, p, 0.86, 1);
  }
}

function top(s: MeshSink, b: Block, p: Paint, inset = 0, y = b.y1, ao = 1): void {
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const hw = (b.x1 - b.x0) / 2 - inset;
  s.flat(f, -hw, -(b.z1 - b.z0) + inset, hw, -inset, y, p, true, ao);
}

/** 木箱か機材ケースを積んだ山。箱の体積は角まで埋める */
function crates(c: Cell, kit: Kit, b: Block, seed: number, cases: boolean): void {
  const { base, detail } = c;
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const h = b.y1 - b.y0;
  const size = cases ? 1.5 : 1.15;
  const ny = Math.max(1, Math.round(h / (cases ? 0.72 : 1.05)));
  const nx = Math.max(1, Math.round(w / size));
  const nz = Math.max(1, Math.round(d / size));
  const ch = h / ny;
  const main = kit.paints.cover;
  const wood = cases ? tinted(kit.paints.steel, '#8d9a80', 0.75) : kit.paints.wood;
  const tone = (ix: number, iy: number, iz: number): Paint => {
    const r = hash3(ix * 3 + b.x0, iy * 5 + seed, iz * 7 + b.z0);
    const p = r > 0.82 ? (cases ? tinted(kit.paints.accent, '#707068', 0.4) : main) : wood;
    return shade(p, 0.72 + hash3(iz + 1, ix + 2, iy + seed) * 0.5);
  };
  sidesOf(b).forEach(({ f: face, half }, side) => {
    const n = side < 2 ? nz : nx;
    const cw = (half * 2) / n;
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < n; i += 1) {
        // 角の箱は、隣の面と同じ箱として同じ色にする
        const ci = side === 0 ? nz - 1 - i : side === 3 ? nx - 1 - i : i;
        const p = side < 2 ? tone(side === 0 ? nx - 1 : 0, j, ci) : tone(ci, j, side === 2 ? nz - 1 : 0);
        const u0 = -half + i * cw;
        const v0 = b.y0 + j * ch;
        const k = j === 0 ? 0.6 : 0.85;
        // 箱ごとに少し奥へずらす。角の箱は隣の面とずれるので動かさない
        const back = i > 0 && i < n - 1 ? hash3(i + b.x0, j + seed, side) * 0.075 : 0;
        const f = back > 0 ? { ...face, x: face.x - face.nx * back, z: face.z - face.nz * back } : face;
        base.bevelBox(f, u0, v0, -0.1, u0 + cw, v0 + ch, 0, 0.035, p, Face.Wall, k, 1);
        if (cases) {
          for (const u of [u0 + cw * 0.22, u0 + cw * 0.78]) {
            detail.bevelBox(f, u - 0.05, v0 + 0.03, 0, u + 0.05, v0 + ch - 0.03, 0.02, 0.008, shade(p, 0.8), FR);
            detail.box(f, u - 0.045, v0 + ch * 0.58, 0.02, u + 0.045, v0 + ch * 0.74, 0.045, kit.paints.steel, Face.Wall);
          }
          detail.box(f, u0 + 0.05, v0 + ch * 0.68, 0, u0 + cw - 0.05, v0 + ch * 0.71, 0.008, shade(p, 0.45), Face.Front);
          detail.box(f, u0 + cw * 0.42, v0 + ch * 0.28, 0, u0 + cw * 0.58, v0 + ch * 0.46, 0.006, tinted(p, '#e8e2d0', 0.7), Face.Front);
          continue;
        }
        const t = 0.1;
        const q = shade(p, 1.32);
        detail.box(f, u0 + 0.03, v0 + 0.03, 0, u0 + cw - 0.03, v0 + 0.03 + t, 0.025, q, Face.Front | Face.Top, k, 1);
        detail.box(f, u0 + 0.03, v0 + ch - 0.03 - t, 0, u0 + cw - 0.03, v0 + ch - 0.03, 0.025, q, FTB);
        detail.box(f, u0 + 0.03, v0 + 0.03 + t, 0, u0 + 0.03 + t, v0 + ch - 0.03 - t, 0.025, q, FR, k, 1);
        detail.box(f, u0 + cw - 0.03 - t, v0 + 0.03 + t, 0, u0 + cw - 0.03, v0 + ch - 0.03 - t, 0.025, q, FR, k, 1);
        if (hash3(i, j, side + seed) > 0.3) {
          detail.slant(f, u0 + 0.13, v0 + 0.13, 0.018, u0 + 0.27, v0 + 0.13, 0.018, u0 + cw - 0.13, v0 + ch - 0.13, 0.018, u0 + cw - 0.27, v0 + ch - 0.13, 0.018, q);
        }
      }
    }
  });
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  for (let ix = 0; ix < nx; ix += 1) {
    for (let iz = 0; iz < nz; iz += 1) {
      const p = tone(ix, ny - 1, iz);
      const u0 = -w / 2 + (ix * w) / nx;
      const d0 = -d + (iz * d) / nz;
      base.flat(f, u0 + 0.035, d0 + 0.035, u0 + w / nx - 0.035, d0 + d / nz - 0.035, b.y1, p, true, 1);
      base.flat(f, u0, d0, u0 + w / nx, d0 + d / nz, b.y1 - 0.02, shade(p, 0.35), true, 1);
    }
  }
}

// metal_painted の画像の平均が暗めなので、見せたい色の2倍ほど明るく書く
const CONTAINER_TINTS = ['#b4553f', '#55899f', '#8ba078', '#d0bd92', '#c3c8ca', '#7c8b9b', '#d9924a'] as const;

/** 海上コンテナ。太い箱は、2.5m幅のコンテナを並べて埋める */
function containers(c: Cell, kit: Kit, b: Block, seed: number): void {
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const alongX = w >= d;
  const minor = Math.min(w, d);
  const n = Math.max(1, Math.round(minor / 2.6));
  const levels = Math.max(1, Math.round((b.y1 - b.y0) / 2.7));
  const lh = (b.y1 - b.y0) / levels;
  for (let j = 0; j < levels; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = (i * minor) / n;
      const e = ((i + 1) * minor) / n;
      const one: Block = alongX
        ? { ...b, z0: b.z0 + a, z1: b.z0 + e, y0: b.y0 + j * lh, y1: b.y0 + (j + 1) * lh }
        : { ...b, x0: b.x0 + a, x1: b.x0 + e, y0: b.y0 + j * lh, y1: b.y0 + (j + 1) * lh };
      const roll = hash3(one.x0 + seed, one.y0 + 1, one.z0);
      const p = roll < 0.3
        ? { ...kit.paints.cover, s: paint('metal_painted').s }
        : roll < 0.45
          ? kit.paints.accent
          : paint('metal_painted', CONTAINER_TINTS[Math.floor(roll * 97) % CONTAINER_TINTS.length]!);
      container(c, kit, one, alongX, p, roll);
    }
  }
}

function container(c: Cell, kit: Kit, b: Block, alongX: boolean, p: Paint, roll: number): void {
  const { base, detail } = c;
  const { y0, y1 } = b;
  const ribs = shade(p, 1.06);
  const rail = shade(p, 0.72);
  const sides = sidesOf(b);
  sides.forEach(({ f, half }, side) => {
    const long = side < 2 !== alongX;
    // 四隅の柱と上下の梁
    base.bevelBox(f, -half, y0, -0.05, -half + 0.16, y1, 0, 0.02, rail, FR, 0.6, 1);
    base.bevelBox(f, half - 0.16, y0, -0.05, half, y1, 0, 0.02, rail, FR, 0.6, 1);
    base.box(f, -half + 0.16, y0, -0.05, half - 0.16, y0 + 0.17, -0.005, rail, FTB, 0.5, 0.8);
    base.box(f, -half + 0.16, y1 - 0.13, -0.05, half - 0.16, y1, -0.005, rail, FTB);
    const v0 = y0 + 0.17;
    const v1 = y1 - 0.13;
    base.rect(f, -half + 0.16, v0, half - 0.16, v1, -0.05, p, 0.62, 0.95);
    if (long) {
      const n = Math.max(4, Math.round((half * 2 - 0.32) / 0.3));
      const rw = (half * 2 - 0.32) / n;
      for (let i = 0; i < n; i += 1) {
        const u = -half + 0.16 + i * rw;
        detail.slant(f, u + rw * 0.12, v0, -0.05, u + rw * 0.28, v0, -0.008, u + rw * 0.28, v1, -0.008, u + rw * 0.12, v1, -0.05, ribs, 0.6, 0.9);
        detail.rect(f, u + rw * 0.28, v0, u + rw * 0.72, v1, -0.008, ribs, 0.7, 1);
        detail.slant(f, u + rw * 0.72, v0, -0.008, u + rw * 0.88, v0, -0.05, u + rw * 0.88, v1, -0.05, u + rw * 0.72, v1, -0.008, ribs, 0.6, 0.9);
      }
      // 番号と帯
      const mark = tinted(p, '#efe9da', 0.75);
      for (let i = 0; i < 6; i += 1) {
        if (i === 3) continue;
        detail.rect(f, half - 1.5 + i * 0.16, y1 - 0.55, half - 1.39 + i * 0.16, y1 - 0.36, -0.002, mark);
      }
      return;
    }
    if (side % 2 === (roll > 0.5 ? 0 : 1)) {
      // 扉の側
      detail.box(f, -0.02, v0, -0.05, 0.02, v1, -0.01, kit.paints.dark, Face.Front);
      for (const e of [-1, 1]) {
        detail.bevelBox(f, e > 0 ? 0.05 : -half + 0.2, v0 + 0.05, -0.05, e > 0 ? half - 0.2 : -0.05, v1 - 0.05, -0.02, 0.012, ribs, Face.Wall, 0.7, 1);
        for (const q of [0.3, 0.72]) {
          const u = e * (half - 0.16) * q;
          const ox = f.x + f.ux * u + f.nx * 0.015;
          const oz = f.z + f.uz * u + f.nz * 0.015;
          detail.tube(ox, y0 + 0.08, oz, ox, y1 - 0.05, oz, 0.022, 5, kit.paints.steel);
          detail.box(f, u - 0.05, y0 + 1.0, 0, u + 0.05, y0 + 1.1, 0.05, kit.paints.steel, Face.Wall);
          detail.box(f, Math.min(u, u - e * 0.24), y0 + 1.03, 0.03, Math.max(u, u - e * 0.24), y0 + 1.07, 0.05, kit.paints.steel, Face.Wall);
        }
      }
    } else {
      const n = Math.max(3, Math.round((half * 2 - 0.32) / 0.3));
      const rw = (half * 2 - 0.32) / n;
      for (let i = 0; i < n; i += 1) {
        const u = -half + 0.16 + i * rw;
        detail.box(f, u + rw * 0.25, v0, -0.05, u + rw * 0.75, v1, -0.008, ribs, FR, 0.7, 1);
      }
    }
  });
  top(base, b, shade(p, 0.9), 0, y1 - 0.02, 0.95);
  const long = alongX ? sides[2] : sides[0];
  const deep = alongX ? b.z1 - b.z0 : b.x1 - b.x0;
  const n = Math.round((long.half * 2) / 0.6);
  for (let i = 0; i < n; i += 1) {
    const u = -long.half + ((i + 0.25) * long.half * 2) / n;
    detail.box(long.f, u, y1 - 0.02, -deep + 0.1, u + 0.3, y1, -0.1, shade(p, 0.96), Face.Top | Face.Left | Face.Right);
  }
}

/** 土のうや氷の塊の積み。1段ごとに半個ずらす */
function bags(c: Cell, kit: Kit, b: Block, seed: number, p: Paint, len: number, height: number): void {
  const { base, detail } = c;
  const h = b.y1 - b.y0;
  const rows = Math.max(2, Math.round(h / height));
  const rh = h / rows;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half + 0.03, b.y0, half - 0.03, b.y1 - 0.05, -0.05, shade(p, 0.72), 0.5, 0.95);
    for (let j = 0; j < rows; j += 1) {
      const n = Math.max(1, Math.round((half * 2) / len));
      const bw = (half * 2) / n;
      const off = j % 2 ? bw / 2 : 0;
      for (let i = 0; i <= (off ? n : n - 1); i += 1) {
        const a = Math.max(-half, -half + i * bw - off);
        const e = Math.min(half, -half + (i + 1) * bw - off);
        if (e - a < 0.08) continue;
        const r = hash3(i + seed, j, f.x + f.z);
        bag(detail, f, a + 0.008, b.y0 + j * rh + 0.004, e - 0.008, b.y0 + (j + 1) * rh - 0.004, 0.02 + r * 0.05, shade(p, 0.82 + r * 0.3), j === 0 ? 0.55 : 0.8);
      }
    }
  }
  top(base, b, shade(p, 0.9), 0.05, b.y1 - 0.05);
  // 天面の袋
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const nx = Math.max(1, Math.round(w / len));
  const nz = Math.max(1, Math.round(d / (len * 0.62)));
  for (let iz = 0; iz < nz; iz += 1) {
    for (let ix = 0; ix < nx; ix += 1) {
      const r = hash3(ix, iz, seed);
      const u0 = -w / 2 + (ix * w) / nx + 0.01;
      const u1 = u0 + w / nx - 0.02;
      const d0 = -d + (iz * d) / nz + 0.01;
      const d1 = d0 + d / nz - 0.02;
      const q = shade(p, 0.88 + r * 0.24);
      const y = b.y1 - 0.01 + r * 0.02;
      const e = 0.09;
      detail.flat(f, u0 + e, d0 + e, u1 - e, d1 - e, y, q, true);
      detail.slant(f, u0, b.y1 - 0.07, d1, u1, b.y1 - 0.07, d1, u1 - e, y, d1 - e, u0 + e, y, d1 - e, q, 0.75, 1);
      detail.slant(f, u1, b.y1 - 0.07, d0, u0, b.y1 - 0.07, d0, u0 + e, y, d0 + e, u1 - e, y, d0 + e, q, 0.75, 1);
      detail.slant(f, u1, b.y1 - 0.07, d1, u1, b.y1 - 0.07, d0, u1 - e, y, d0 + e, u1 - e, y, d1 - e, q, 0.75, 1);
      detail.slant(f, u0, b.y1 - 0.07, d0, u0, b.y1 - 0.07, d1, u0 + e, y, d1 - e, u0 + e, y, d0 + e, q, 0.75, 1);
    }
  }
  void kit;
}

// ふくらんだ袋1つ。上下と左右を絞る
function bag(s: MeshSink, f: Frame, u0: number, v0: number, u1: number, v1: number, out: number, p: Paint, ao: number): void {
  const e = Math.min(0.11, (u1 - u0) * 0.25);
  const t = (v1 - v0) * 0.28;
  const m0 = v0 + t;
  const m1 = v1 - t;
  const back = -0.05;
  s.rect(f, u0 + e, m0, u1 - e, m1, out, p, ao * 0.95, 1);
  s.slant(f, u0 + e, v0, back + 0.02, u1 - e, v0, back + 0.02, u1 - e, m0, out, u0 + e, m0, out, p, ao * 0.5, ao * 0.95);
  s.slant(f, u0 + e, m1, out, u1 - e, m1, out, u1 - e, v1, back + 0.02, u0 + e, v1, back + 0.02, p, 1, 0.8);
  s.slant(f, u0, m0, back, u0 + e, m0, out, u0 + e, m1, out, u0, m1, back, p, ao * 0.7);
  s.slant(f, u1 - e, m0, out, u1, m0, back, u1, m1, back, u1 - e, m1, out, p, ao * 0.7);
  s.slantTri(f, u0, m0, back, u0 + e, v0, back + 0.02, u0 + e, m0, out, p, ao * 0.5);
  s.slantTri(f, u1 - e, v0, back + 0.02, u1, m0, back, u1 - e, m0, out, p, ao * 0.5);
  s.slantTri(f, u0, m1, back, u0 + e, m1, out, u0 + e, v1, back + 0.02, p, ao * 0.8);
  s.slantTri(f, u1 - e, m1, out, u1, m1, back, u1 - e, v1, back + 0.02, p, ao * 0.8);
}

/** 俵か干し草の束 */
function bales(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const straw = paint(kit.style === 'japanese' ? 'fabric' : 'fabric', kit.style === 'desert' ? '#a08664' : '#b0a07a');
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const h = b.y1 - b.y0;
  const ny = Math.max(1, Math.round(h / 0.62));
  sidesOf(b).forEach(({ f, half }, side) => {
    const n = Math.max(1, Math.round((half * 2) / (side < 2 ? 0.95 : 1.3)));
    const cw = (half * 2) / n;
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const u0 = -half + i * cw;
        const v0 = b.y0 + (j * h) / ny;
        const r = hash3(i + seed, j + side, b.x0);
        base.bevelBox(f, u0, v0, -0.15, u0 + cw, v0 + h / ny, 0.02 * r, 0.09, shade(straw, 0.75 + r * 0.4), Face.Wall, j === 0 ? 0.55 : 0.85, 1);
        for (const q of [0.28, 0.72]) detail.box(f, u0 + cw * q - 0.015, v0 + 0.04, 0, u0 + cw * q + 0.015, v0 + h / ny - 0.04, 0.03, paint('fabric', '#6a5236'), FR);
      }
    }
  });
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const nx = Math.max(1, Math.round(w / 1.3));
  const nz = Math.max(1, Math.round(d / 0.95));
  base.flat(f, -w / 2, -d, w / 2, 0, b.y1 - 0.08, shade(straw, 0.35), true);
  for (let i = 0; i < nx; i += 1) {
    for (let k = 0; k < nz; k += 1) {
      const u0 = -w / 2 + (i * w) / nx;
      const d0 = -d + (k * d) / nz;
      base.flat(f, u0 + 0.08, d0 + 0.08, u0 + w / nx - 0.08, d0 + d / nz - 0.08, b.y1, shade(straw, 0.9 + hash3(i, k, seed) * 0.25), true);
    }
  }
}

/** 打ち継ぎ目と吊り金具のあるコンクリートの防壁 */
function barrier(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const p = kit.style === 'ruin' ? kit.paints.concrete : paint('concrete', '#cfcbc3');
  const h = b.y1 - b.y0;
  for (const { f, half } of sidesOf(b)) {
    const W = half * 2;
    const n = W > 2.2 ? Math.max(1, Math.round(W / 1.8)) : 1;
    const cw = W / n;
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + i * cw;
      const q = shade(p, 0.9 + hash3(i, seed, f.x - f.z) * 0.16);
      // 裾が広く、上が細い断面を、判定の面の内側8cmの中で作る
      const foot = Math.min(0.28, h * 0.24);
      base.bevelBox(f, u0 + 0.01, b.y0, -0.12, u0 + cw - 0.01, b.y0 + foot, 0.02, 0.03, q, Face.Wall, 0.5, 0.9);
      base.slant(f, u0 + 0.01, b.y0 + foot, 0, u0 + cw - 0.01, b.y0 + foot, 0, u0 + cw - 0.01, b.y0 + foot + h * 0.2, -0.07, u0 + 0.01, b.y0 + foot + h * 0.2, -0.07, q, 0.85, 1);
      base.bevelBox(f, u0 + 0.01, b.y0 + foot + h * 0.2, -0.2, u0 + cw - 0.01, b.y1, -0.07, 0.03, q, FR | Face.Top, 0.95, 1);
      base.side(f, u0 + 0.01, b.y0 + foot, b.y0 + foot + h * 0.2, -0.2, -0.04, q, false, 0.5);
      base.side(f, u0 + cw - 0.01, b.y0 + foot, b.y0 + foot + h * 0.2, -0.2, -0.04, q, true, 0.5);
      detail.box(f, u0 + cw * 0.25, b.y0 + 0.02, 0, u0 + cw * 0.25 + 0.24, b.y0 + 0.14, 0.022, kit.paints.dark, Face.Front, 0.5);
      detail.box(f, u0 + cw * 0.65, b.y0 + 0.02, 0, u0 + cw * 0.65 + 0.24, b.y0 + 0.14, 0.022, kit.paints.dark, Face.Front, 0.5);
      if (h > 0.9 && cw > 1.2) {
        // 反射の帯
        const k = 5;
        for (let m = 0; m < k; m += 1) {
          const a = u0 + cw * 0.14 + (cw * 0.72 * m) / k;
          const e = a + (cw * 0.72) / k;
          const col = m % 2 ? tinted(kit.paints.accent, '#c8502a', 0.35) : tinted(p, '#f2eee4', 0.8);
          detail.slant(f, a, b.y1 - 0.36, -0.066, e, b.y1 - 0.36, -0.066, e, b.y1 - 0.22, -0.066, a, b.y1 - 0.22, -0.066, col);
        }
      }
    }
  }
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const hw = (b.x1 - b.x0) / 2;
  const d = b.z1 - b.z0;
  base.flat(f, -hw + 0.06, -d + 0.06, hw - 0.06, -0.06, b.y1 - 0.01, shade(p, 1.02), true);
}

/** 大きさのそろわない石積み */
function masonry(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const p = kit.art.cover.surface === 'stone_block' || kit.art.cover.surface === 'concrete_worn' ? kit.paints.cover : kit.paints.stone;
  // 1つの石に石積みの模様が二重に出ないよう、石の肌は岩の材質にする
  const face = { ...tinted(p, '#ffffff', 0.12), s: paint(kit.style === 'ruin' ? 'concrete_worn' : 'rock').s };
  const h = b.y1 - b.y0;
  const rows = Math.max(2, Math.round(h / 0.42));
  const rh = h / rows;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half, b.y0, half, b.y1 - 0.12, -0.05, shade(p, 0.62), 0.5, 0.95);
    for (let j = 0; j < rows; j += 1) {
      const cap = j === rows - 1;
      let u = -half;
      let i = 0;
      while (u < half - 0.02) {
        const r = hash3(u + seed, j * 3, f.x * 0.5 + f.z);
        let w = cap ? 0.9 + r * 0.5 : 0.42 + r * 0.62;
        if (half - (u + w) < 0.35) w = half - u;
        const v0 = b.y0 + j * rh;
        const out = cap ? 0.05 : -0.012 + hash3(u, j, seed) * 0.05;
        const sink = cap ? base : detail;
        sink.bevelBox(f, u + 0.012, v0 + 0.012, -0.05, u + w - 0.012, v0 + rh - (cap ? 0 : 0.012), out, 0.035, shade(face, 0.8 + hash3(i, j, seed + f.x) * 0.36), Face.Wall, j === 0 ? 0.55 : 0.85, 1);
        u += w;
        i += 1;
      }
    }
  }
  top(base, b, shade(p, 0.95), 0, b.y1);
}

/** 笠石の載った煉瓦塀 */
function brickwall(c: Cell, kit: Kit, b: Block): void {
  const { base, detail } = c;
  const p = paint('brick', '#d9c4b8');
  const capH = 0.14;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half, b.y0, half, b.y1 - capH, 0, p, 0.52, 1);
    base.bevelBox(f, -half, b.y0, 0, half, b.y0 + 0.16, 0.05, 0.02, kit.paints.stone, Face.Wall, 0.5, 1);
    base.bevelBox(f, -half - 0.05, b.y1 - capH, 0, half + 0.05, b.y1, 0.07, 0.025, kit.paints.stone, Face.Wall);
    const n = Math.max(1, Math.round((half * 2) / 2.4));
    for (let i = 0; i <= n; i += 1) {
      const u = -half + (half * 2 * i) / n;
      const a = i === 0 ? u : i === n ? u - 0.36 : u - 0.18;
      detail.bevelBox(f, a, b.y0 + 0.16, 0, a + 0.36, b.y1 - capH, 0.055, 0.02, p, FR, 0.6, 1);
    }
  }
  top(base, b, kit.paints.stone, 0, b.y1);
}

/** 発電機や変圧器。面ごとに違う板を並べる */
function machine(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail, glow } = c;
  const roll = hash3(b.x0, seed, b.z0);
  const p = roll > 0.66 ? tinted(kit.paints.accent, '#6c7068', 0.45) : roll > 0.33 ? paint('metal_painted', '#77807a') : paint('metal_painted', '#b9b6aa');
  const { dark, steel } = kit.paints;
  const h = b.y1 - b.y0;
  for (const { f, half } of sidesOf(b)) {
    base.box(f, -half + 0.04, b.y0, -0.3, half - 0.04, b.y0 + 0.16, -0.04, dark, FTB | FR, 0.45);
    base.bevelBox(f, -half, b.y0 + 0.16, -0.3, half, b.y1, 0, 0.05, p, Face.Wall, 0.7, 1);
    const n = Math.max(1, Math.round((half * 2) / 1.15));
    const cw = (half * 2) / n;
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + i * cw + 0.07;
      const u1 = u0 + cw - 0.14;
      const v0 = b.y0 + 0.28;
      const v1 = b.y1 - 0.14;
      const kind = Math.floor(hash3(i, seed, f.x + f.z * 3) * 4);
      detail.bevelBox(f, u0, v0, 0, u1, v1, 0.022, 0.012, shade(p, 0.94), Face.Wall);
      if (kind === 0) {
        const m = Math.max(3, Math.round((v1 - v0 - 0.2) / 0.11));
        detail.rect(f, u0 + 0.08, v0 + 0.1, u1 - 0.08, v1 - 0.1, 0.0235, shade(dark, 0.5));
        for (let k = 0; k < m; k += 1) {
          const v = v0 + 0.1 + ((v1 - v0 - 0.2) * k) / m;
          detail.slant(f, u0 + 0.08, v, 0.055, u1 - 0.08, v, 0.055, u1 - 0.08, v + 0.08, 0.025, u0 + 0.08, v + 0.08, 0.025, steel);
        }
      } else if (kind === 1) {
        const um = (u0 + u1) / 2;
        const vm = Math.min(v1 - 0.3, v0 + h * 0.5);
        const r = Math.min(0.34, (u1 - u0) * 0.34);
        ringFan(detail, f, um, vm, r, dark, steel);
      } else if (kind === 2) {
        detail.box(f, u0 + 0.1, v1 - 0.44, 0.022, u1 - 0.1, v1 - 0.12, 0.04, dark, Face.Wall);
        for (let k = 0; k < 3; k += 1) glow.rect(f, u0 + 0.16 + k * 0.14, v1 - 0.32, u0 + 0.22 + k * 0.14, v1 - 0.26, 0.043, k === 0 ? tinted(kit.paints.glow, '#39d060', 0.9) : tinted(kit.paints.glow, '#ff5522', 0.8), k === 2 ? 0.08 : 0.7);
        detail.box(f, u1 - 0.17, v0 + 0.2, 0.022, u1 - 0.12, v0 + 0.44, 0.06, steel, Face.Wall);
      } else {
        const stripe = tinted(kit.paints.accent, '#d8a21c', 0.8);
        for (let k = 0; k < 6; k += 1) {
          const a = u0 + 0.05 + (k * (u1 - u0 - 0.2)) / 6;
          detail.slant(f, a, v0 + 0.05, 0.0235, a + 0.08, v0 + 0.05, 0.0235, a + 0.16, v0 + 0.2, 0.0235, a + 0.08, v0 + 0.2, 0.0235, k % 2 ? dark : stripe);
        }
        detail.box(f, u0 + 0.1, v0 + (v1 - v0) * 0.55, 0.022, u1 - 0.1, v0 + (v1 - v0) * 0.58, 0.04, steel, Face.Wall);
      }
    }
  }
  top(base, b, shade(p, 0.9), 0.05, b.y1);
  const cx = (b.x0 + b.x1) / 2;
  const cz = (b.z0 + b.z1) / 2;
  detail.disc(cx, b.y1 + 0.012, cz, Math.min(b.x1 - b.x0, b.z1 - b.z0) * 0.32, 14, dark, true, 0, 0.7);
}

function ringFan(s: MeshSink, f: Frame, u: number, v: number, r: number, dark: Paint, steel: Paint): void {
  const n = 12;
  for (let i = 0; i < n; i += 1) {
    const t0 = (i / n) * Math.PI * 2;
    const t1 = ((i + 1) / n) * Math.PI * 2;
    const c0 = Math.cos(t0);
    const s0 = Math.sin(t0);
    const c1 = Math.cos(t1);
    const s1 = Math.sin(t1);
    s.slantTri(f, u, v, 0.024, u + c0 * r, v + s0 * r, 0.024, u + c1 * r, v + s1 * r, 0.024, shade(dark, 0.5));
    s.slant(f, u + c0 * r, v + s0 * r, 0.05, u + c0 * r * 1.12, v + s0 * r * 1.12, 0.05, u + c1 * r * 1.12, v + s1 * r * 1.12, 0.05, u + c1 * r, v + s1 * r, 0.05, steel);
    if (i % 3 === 0) s.slantTri(f, u, v, 0.035, u + c0 * r * 0.95, v + s0 * r * 0.95, 0.032, u + c1 * r * 0.95, v + s1 * r * 0.95, 0.04, steel, 0.7);
  }
}

/** 丸太や管の山。長い方へ寝かせる */
function stack(c: Cell, b: Block, seed: number, r0: number, p: Paint, end: Paint, hollow = false): void {
  const { base, detail } = c;
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const alongX = w >= d;
  const h = b.y1 - b.y0;
  const minor = Math.min(w, d);
  const rows = Math.max(1, Math.round(h / (r0 * 2)));
  const rh = h / rows / 2;
  const cols = Math.max(1, Math.round(minor / (r0 * 2)));
  const rw = minor / cols / 2;
  const sides = sidesOf(b);
  const long = alongX ? [sides[2], sides[3]] : [sides[0], sides[1]];
  const ends = alongX ? [sides[0], sides[1]] : [sides[2], sides[3]];
  const half = long[0]!.half;
  // 側面。外側に見える半円だけ
  for (const { f } of long) {
    for (let j = 0; j < rows; j += 1) {
      const v = b.y0 + rh * (j * 2 + 1);
      const q = shade(p, 0.78 + hash3(j, seed, f.x + f.z) * 0.36);
      const k = 6;
      for (let i = 0; i < k; i += 1) {
        const t0 = -Math.PI / 2 + (i / k) * Math.PI;
        const t1 = -Math.PI / 2 + ((i + 1) / k) * Math.PI;
        base.slant(f, -half, v + Math.sin(t0) * rh, (Math.cos(t0) - 1) * rw, half, v + Math.sin(t0) * rh, (Math.cos(t0) - 1) * rw, half, v + Math.sin(t1) * rh, (Math.cos(t1) - 1) * rw, -half, v + Math.sin(t1) * rh, (Math.cos(t1) - 1) * rw, q, i < 2 ? 0.45 : 0.9, i < 1 ? 0.45 : 1);
      }
    }
  }
  // 上面
  const f = long[0]!.f;
  for (let i = 0; i < cols; i += 1) {
    const dc = -rw * (i * 2 + 1);
    const q = shade(p, 0.78 + hash3(i, seed, 9) * 0.36);
    for (let m = 1; m < 5; m += 1) {
      const t0 = (m / 6) * Math.PI;
      const t1 = ((m + 1) / 6) * Math.PI;
      base.slant(f, -half, b.y1 - rh + Math.sin(t0) * rh, dc + Math.cos(t0) * rw, half, b.y1 - rh + Math.sin(t0) * rh, dc + Math.cos(t0) * rw, half, b.y1 - rh + Math.sin(t1) * rh, dc + Math.cos(t1) * rw, -half, b.y1 - rh + Math.sin(t1) * rh, dc + Math.cos(t1) * rw, q, 0.95);
    }
  }
  // 小口
  for (const { f: g, half: eh } of ends) {
    base.rect(g, -eh, b.y0, eh, b.y1 - rh, -0.06, shade(p, 0.25));
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < cols; i += 1) {
        const u = -eh + (rw / eh) * eh * (i * 2 + 1);
        const v = b.y0 + rh * (j * 2 + 1);
        const q = shade(end, 0.8 + hash3(i, j, seed) * 0.35);
        const n = 8;
        for (let m = 0; m < n; m += 1) {
          const t0 = (m / n) * Math.PI * 2;
          const t1 = ((m + 1) / n) * Math.PI * 2;
          const a0 = u + Math.cos(t0) * rw;
          const b0 = v + Math.sin(t0) * rh;
          const a1 = u + Math.cos(t1) * rw;
          const b1 = v + Math.sin(t1) * rh;
          if (hollow) {
            base.slant(g, u + Math.cos(t0) * rw * 0.84, v + Math.sin(t0) * rh * 0.84, 0, a0, b0, 0, a1, b1, 0, u + Math.cos(t1) * rw * 0.84, v + Math.sin(t1) * rh * 0.84, 0, p);
            base.slantTri(g, u, v, -0.05, u + Math.cos(t0) * rw * 0.84, v + Math.sin(t0) * rh * 0.84, -0.05, u + Math.cos(t1) * rw * 0.84, v + Math.sin(t1) * rh * 0.84, -0.05, shade(end, 0.2));
          } else {
            base.slantTri(g, u, v, 0.004, a0, b0, 0, a1, b1, 0, q, 1, 0.8);
          }
        }
      }
    }
  }
  // 崩れ止めの杭と帯
  for (const { f: g } of long) {
    for (const e of [-0.72, 0, 0.72]) {
      detail.box(g, half * e - 0.06, b.y0, 0, half * e + 0.06, b.y1 - 0.05, 0.05, end, FR | Face.Top, 0.6, 1);
    }
  }
}

/** 岩。箱の面に沿って割れ目のある起伏を付ける */
function rock(c: Cell, kit: Kit, b: Block, seed: number): void {
  const base = c.base;
  const p = paint('rock', kit.style === 'infernal' ? '#6a6060' : kit.style === 'desert' ? '#d8b48c' : kit.snow ? '#a9b2bd' : '#b9b5ab');
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const h = b.y1 - b.y0;
  const nx = Math.max(3, Math.round(w / 0.8));
  const nz = Math.max(3, Math.round(d / 0.8));
  const ny = Math.max(2, Math.round(h / 0.7));
  const shift = (x: number, y: number, z: number, k: number): number => (hash3(x * 1.3 + seed, y * 1.7 + k, z * 1.1) - 0.62) * 0.26;
  const pt = (x: number, y: number, z: number): [number, number, number] => {
    const edgeX = x <= b.x0 + 0.01 ? 1 : x >= b.x1 - 0.01 ? -1 : 0;
    const edgeZ = z <= b.z0 + 0.01 ? 1 : z >= b.z1 - 0.01 ? -1 : 0;
    const topY = y >= b.y1 - 0.01;
    const corner = (edgeX !== 0 && edgeZ !== 0 ? 0.16 : 0) + (topY && (edgeX !== 0 || edgeZ !== 0) ? 0.1 : 0);
    return [
      x + edgeX * (corner - shift(x, y, z, 1)) + (edgeX === 0 ? shift(x, y, z, 5) * 0.8 : 0),
      y + (topY ? -corner * 0.9 + Math.max(-0.1, shift(x, y, z, 2) * 0.5) : 0),
      z + edgeZ * (corner - shift(x, y, z, 3)) + (edgeZ === 0 ? shift(x, y, z, 6) * 0.8 : 0),
    ];
  };
  const face = (a: readonly number[], e: readonly number[], g: readonly number[], i: readonly number[], k0: number, k1: number): void => {
    const A = pt(a[0]!, a[1]!, a[2]!);
    const B = pt(e[0]!, e[1]!, e[2]!);
    const C = pt(g[0]!, g[1]!, g[2]!);
    const D = pt(i[0]!, i[1]!, i[2]!);
    const t = 0.82 + hash3(A[0], A[1], A[2]) * 0.3;
    const uv = (q: readonly number[]): [number, number] => [q[0]! + q[2]!, q[1]! + (k0 === k1 ? q[2]! : 0)];
    base.triangle(A[0], A[1], A[2], ...uv(A), B[0], B[1], B[2], ...uv(B), C[0], C[1], C[2], ...uv(C), shade(p, t), k0, k0, k1);
    base.triangle(A[0], A[1], A[2], ...uv(A), C[0], C[1], C[2], ...uv(C), D[0], D[1], D[2], ...uv(D), shade(p, t * 0.94), k0, k1, k1);
  };
  const X = (i: number): number => b.x0 + (w * i) / nx;
  const Y = (i: number): number => b.y0 + (h * i) / ny;
  const Z = (i: number): number => b.z0 + (d * i) / nz;
  for (let j = 0; j < ny; j += 1) {
    const k0 = j === 0 ? 0.5 : 0.95;
    for (let i = 0; i < nx; i += 1) {
      face([X(i), Y(j), b.z1], [X(i + 1), Y(j), b.z1], [X(i + 1), Y(j + 1), b.z1], [X(i), Y(j + 1), b.z1], k0, 1);
      face([X(i + 1), Y(j), b.z0], [X(i), Y(j), b.z0], [X(i), Y(j + 1), b.z0], [X(i + 1), Y(j + 1), b.z0], k0, 1);
    }
    for (let i = 0; i < nz; i += 1) {
      face([b.x1, Y(j), Z(i + 1)], [b.x1, Y(j), Z(i)], [b.x1, Y(j + 1), Z(i)], [b.x1, Y(j + 1), Z(i + 1)], k0, 1);
      face([b.x0, Y(j), Z(i)], [b.x0, Y(j), Z(i + 1)], [b.x0, Y(j + 1), Z(i + 1)], [b.x0, Y(j + 1), Z(i)], k0, 1);
    }
  }
  for (let i = 0; i < nx; i += 1) {
    for (let k = 0; k < nz; k += 1) face([X(i), b.y1, Z(k + 1)], [X(i + 1), b.y1, Z(k + 1)], [X(i + 1), b.y1, Z(k)], [X(i), b.y1, Z(k)], 1, 1);
  }
}

/** 植え込み。縁石の中に低い茂み */
function planter(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const p = kit.style === 'concrete' ? paint('concrete', '#d5d0c6') : kit.paints.stone;
  const h = b.y1 - b.y0;
  const rim = 0.24;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half, b.y0, half, b.y1 - 0.16, -0.02, p, 0.5, 1);
    base.bevelBox(f, -half, b.y0, -0.02, half, b.y0 + 0.14, 0.04, 0.02, p, Face.Wall, 0.5, 1);
    base.bevelBox(f, -half - 0.03, b.y1 - 0.16, -0.02, half + 0.03, b.y1, 0.05, 0.03, shade(p, 1.06), Face.Wall);
    base.box(f, -half, b.y1 - 0.3, -rim, half, b.y1, -rim + 0.001, shade(p, 0.7), Face.Back);
    base.flat(f, -half, -rim, half, 0, b.y1, shade(p, 1.06), true);
    const n = Math.max(1, Math.round((half * 2) / 1.6));
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + 0.14 + (i * (half * 2 - 0.28)) / n;
      detail.bevelBox(f, u0 + 0.1, b.y0 + 0.28, -0.02, u0 + (half * 2 - 0.28) / n - 0.1, b.y1 - 0.28, 0.02, 0.02, shade(p, 0.95), Face.Wall);
    }
  }
  const soil = paint('dirt', '#8a7a68');
  top(base, b, soil, rim, b.y1 - 0.1, 0.7);
  // 茂みは膝下までにして、上に立つ人の足や撃ち合いを隠さない
  const w = b.x1 - b.x0 - rim * 2;
  const d = b.z1 - b.z0 - rim * 2;
  const n = Math.min(36, Math.round(w * d * 1.6));
  const leaf = kit.paints.leaf;
  for (let i = 0; i < n; i += 1) {
    const x = b.x0 + rim + 0.2 + (w - 0.4) * hash3(i, seed, 1);
    const z = b.z0 + rim + 0.2 + (d - 0.4) * hash3(i, seed, 2);
    const r = 0.24 + hash3(i, seed, 3) * 0.16;
    const q = shade(leaf, 0.75 + hash3(i, seed, 4) * 0.6);
    for (let j = 0; j < 3; j += 1) {
      const a = (j / 3) * Math.PI + i;
      const lean = (hash3(i, j, seed) - 0.5) * 0.2;
      card(c.leaf, [x, b.y1 - 0.12, z], [Math.sin(a) * lean, r * 1.05, -Math.cos(a) * lean], [Math.cos(a) * r, 0, Math.sin(a) * r], [0, 1, 0], i % 3 === 0 ? 'grass' : 'broad', q, 0.45, 1);
    }
  }
  void h;
}

/** 荷にかけたシート。たるみと縄 */
function tarp(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const roll = hash3(seed, b.x0, b.z0);
  const p = paint('fabric', roll > 0.66 ? '#6f7a5c' : roll > 0.33 ? '#58707c' : '#a5977c');
  const h = b.y1 - b.y0;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half + 0.05, b.y0, half - 0.05, b.y0 + 0.4, -0.08, shade(kit.paints.wood, 0.8), 0.45, 0.6);
    const n = Math.max(3, Math.round((half * 2) / 0.45));
    const hem = (i: number): number => b.y0 + 0.1 + hash3(i, seed, f.x + f.z) * 0.16;
    const out = (i: number, low: number): number => (i % 2 ? 0.02 : -0.05) * low;
    // 襞の山と谷に濃淡を付ける。凹凸が浅く、光だけでは平らな板に見える
    const fold = (i: number): number => (i % 2 ? 1.08 : 0.66) * (0.9 + hash3(i, seed, 9) * 0.2);
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + (half * 2 * i) / n;
      const u1 = -half + (half * 2 * (i + 1)) / n;
      const m = b.y0 + h * 0.62;
      base.slant(f, u0, hem(i), out(i, 1.6), u1, hem(i + 1), out(i + 1, 1.6), u1, m, out(i + 1, 0.8), u0, m, out(i, 0.8), p, 0.62, 0.95, fold(i), fold(i + 1));
      base.slant(f, u0, m, out(i, 0.8), u1, m, out(i + 1, 0.8), u1, b.y1 - 0.05, -0.02, u0, b.y1 - 0.05, -0.02, p, 0.95, 1, fold(i), fold(i + 1));
    }
    base.slant(f, -half, b.y1 - 0.05, -0.02, half, b.y1 - 0.05, -0.02, half - 0.06, b.y1, -0.08, -half + 0.06, b.y1, -0.08, p, 1);
    for (const e of [-0.5, 0.5]) detail.box(f, half * e - 0.02, b.y0 + 0.05, -0.02, half * e + 0.02, b.y1 - 0.02, 0.035, paint('fabric', '#cdbd98'), FR);
  }
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  top(base, b, p, 0.08, b.y1);
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  for (const e of [-0.25, 0.25]) detail.box(f, w * e - 0.02, b.y1, -d, w * e + 0.02, b.y1 + 0.02, 0, paint('fabric', '#cdbd98'), Face.Top | Face.Left | Face.Right);
}

/** 屋台や番小屋。腰板、柱、品台、屋根 */
function stall(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const { paints } = kit;
  const h = b.y1 - b.y0;
  const wood = paints.wood;
  const beam = paints.beam;
  const cloth = tinted(paints.cloth, ['#8c2f24', '#2d4a63', '#b8862c', '#3f5f4a'][Math.floor(hash3(seed, b.x0, b.z0) * 4)]!, 0.75);
  const counter = b.y0 + Math.min(1.0, h * 0.42);
  const lintel = b.y1 - Math.min(0.55, h * 0.2);
  sidesOf(b).forEach(({ f, half }, side) => {
    base.rect(f, -half, b.y0, half, counter, -0.03, wood, 0.5, 0.95);
    base.bevelBox(f, -half, counter, -0.2, half, counter + 0.08, 0.06, 0.02, beam, Face.Wall);
    // 店の奥は、格子と棚で塞いで見せる(中は当たり判定で詰まっている)
    base.rect(f, -half, counter + 0.08, half, lintel, -0.14, shade(wood, 0.5), 0.55, 0.35);
    base.rect(f, -half, lintel, half, b.y1, -0.02, wood, 0.9, 1);
    for (const e of [-1, 1]) base.bevelBox(f, e > 0 ? half - 0.16 : -half, b.y0, -0.14, e > 0 ? half : -half + 0.16, b.y1, 0.02, 0.02, beam, FR, 0.55, 1);
    const n = Math.max(1, Math.round((half * 2) / 1.5));
    for (let i = 1; i < n; i += 1) {
      const u = -half + (half * 2 * i) / n;
      base.bevelBox(f, u - 0.06, counter, -0.14, u + 0.06, lintel, -0.02, 0.015, beam, FR, 0.8);
    }
    const open = (side + seed) % 2 === 0;
    const inner = half - 0.16;
    if (open) {
      // 暖簾と品物
      const k = Math.max(2, Math.round((inner * 2) / 0.5));
      for (let i = 0; i < k; i += 1) {
        const a = -inner + (inner * 2 * i) / k + 0.015;
        const e = a + (inner * 2) / k - 0.03;
        detail.slant(f, a, lintel - 0.5, 0.01, e, lintel - 0.5, 0.03, e, lintel + 0.02, 0.01, a, lintel + 0.02, 0.01, cloth, 1, 0.85);
      }
      const goods = Math.round(inner * 2 / 0.34);
      for (let i = 0; i < goods; i += 1) {
        const r = hash3(i, seed, side);
        const u = -inner + 0.15 + (inner * 2 - 0.3) * ((i + 0.5) / goods);
        detail.bevelBox(f, u - 0.12, counter + 0.08, -0.14, u + 0.12, counter + 0.18 + r * 0.22, 0.02, 0.03, tinted(paint('fabric'), ['#b5482c', '#c99a3b', '#6f7f45', '#8a5a35', '#d8c7a0'][Math.floor(r * 5)]!, 0.85), Face.Wall);
      }
    } else {
      const k = Math.max(3, Math.round((inner * 2) / 0.2));
      for (let i = 1; i < k; i += 1) detail.box(f, -inner + (inner * 2 * i) / k - 0.02, counter + 0.08, -0.12, -inner + (inner * 2 * i) / k + 0.02, lintel, -0.08, beam, FR);
    }
    const planks = Math.round((half * 2) / 0.28);
    for (let i = 1; i < planks; i += 1) detail.box(f, -half + (half * 2 * i) / planks - 0.006, b.y0 + 0.02, -0.03, -half + (half * 2 * i) / planks + 0.006, counter, -0.024, shade(wood, 0.35), Face.Front);
    if (b.y1 - 0.25 > b.y0 + 1.9) lamp(c, kit, f, -half + 0.3, b.y1 - 0.55, hash3(side, seed, 4));
  });
  top(base, b, paints.cap ?? (kit.style === 'japanese' ? paints.roof : cloth), 0, b.y1);
  for (const { f, half } of sidesOf(b)) base.bevelBox(f, -half - 0.06, b.y1 - 0.1, 0, half + 0.06, b.y1 + 0.02, 0.11, 0.02, beam, Face.Wall);
}

/** 薄い目隠し。板塀、竹垣、鋼板の仮囲い */
function screen(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const jp = kit.style === 'japanese';
  const p = jp ? kit.paints.wood : paint('corrugated', '#c9cbc6');
  const q = jp ? kit.paints.beam : kit.paints.steel;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half, b.y0, half, b.y1 - 0.08, -0.03, p, 0.5, 1);
    base.bevelBox(f, -half, b.y1 - 0.1, -0.03, half, b.y1, 0.05, 0.02, q, Face.Wall);
    for (const v of [b.y0 + 0.3, b.y0 + (b.y1 - b.y0) * 0.66]) base.box(f, -half, v, -0.03, half, v + 0.09, 0.015, q, FTB);
    const n = Math.max(1, Math.round((half * 2) / 1.8));
    for (let i = 0; i <= n; i += 1) {
      const u = -half + (half * 2 * i) / n;
      const a = i === 0 ? u : i === n ? u - 0.12 : u - 0.06;
      base.bevelBox(f, a, b.y0, -0.03, a + 0.12, b.y1, 0.03, 0.015, q, FR, 0.55, 1);
    }
    if (jp) {
      const k = Math.round((half * 2) / 0.16);
      for (let i = 0; i < k; i += 1) {
        const u = -half + (half * 2 * (i + 0.5)) / k;
        detail.box(f, u - 0.045, b.y0 + 0.02, -0.03, u + 0.045, b.y1 - 0.1, -0.008, shade(p, 0.8 + hash3(i, seed, 2) * 0.4), FR, 0.6, 1);
      }
    } else if (half > 1) {
      detail.rect(f, -0.5, b.y0 + 1.1, 0.5, b.y0 + 1.7, 0.02, tinted(kit.paints.accent, '#e6dfcc', 0.4));
      detail.rect(f, -0.42, b.y0 + 1.28, 0.42, b.y0 + 1.36, 0.022, kit.paints.dark);
      detail.rect(f, -0.42, b.y0 + 1.44, 0.2, b.y0 + 1.52, 0.022, kit.paints.dark);
    }
  }
  top(base, b, q, 0, b.y1);
}

/** 崩れた瓦礫と鉄くず。割れた板を重ねて埋める */
function scrap(c: Cell, kit: Kit, b: Block, seed: number): void {
  const { base, detail } = c;
  const pal = [kit.paints.concrete, kit.paints.rust, kit.paints.steel, paint('brick', '#c9b3a6'), kit.paints.wood];
  const h = b.y1 - b.y0;
  for (const { f, half } of sidesOf(b)) {
    base.rect(f, -half, b.y0, half, b.y1 - 0.02, -0.08, shade(kit.paints.concrete, 0.55), 0.5, 0.9);
    const n = Math.round(half * 2 * h * 2.2);
    for (let i = 0; i < n; i += 1) {
      const r = hash3(i, seed, f.x + f.z * 1.3);
      const r2 = hash3(i + 50, seed, f.x * 1.7 + f.z);
      const w = 0.35 + r * 0.9;
      const t = 0.12 + r2 * 0.34;
      const u = -half + (half * 2 - Math.min(w, half * 2)) * r2;
      const v = b.y0 + (h - t) * ((i * 0.618) % 1);
      const tilt = (r - 0.5) * 0.3;
      const out = 0.0 + r2 * 0.07;
      const p = shade(pal[Math.floor(r * 4.99)]!, 0.75 + r2 * 0.45);
      const u1 = Math.min(half, u + w);
      const vt = Math.min(b.y1, v + t);
      const sink = i % 3 === 0 ? base : detail;
      sink.slant(f, u, v, out, u1, Math.min(vt, v + tilt * 0.4), out, u1, Math.min(b.y1, vt + tilt * 0.4), out - 0.03, u, vt, out - 0.03, p, 0.7, 1);
      sink.slant(f, u, vt, out - 0.03, u1, Math.min(b.y1, vt + tilt * 0.4), out - 0.03, u1, Math.min(b.y1, vt + tilt * 0.4), -0.08, u, vt, -0.08, p, 1);
      sink.slant(f, u, v, -0.08, u1, v, -0.08, u1, v, out, u, v, out, p, 0.4);
      sink.side(f, u, v, vt, -0.08, out - 0.02, p, false, 0.6);
      sink.side(f, u1, v, vt, -0.08, out - 0.02, p, true, 0.6);
    }
  }
  top(base, b, shade(kit.paints.concrete, 0.8), 0, b.y1 - 0.02, 0.9);
  const f = frameAt((b.x0 + b.x1) / 2, b.z1, 0, 1);
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const n = Math.min(26, Math.round(w * d * 1.4));
  for (let i = 0; i < n; i += 1) {
    const r = hash3(i, seed, 21);
    const r2 = hash3(i, seed, 22);
    const u0 = -w / 2 + (w - 0.8) * r;
    const d0 = -d + (d - 0.6) * r2;
    detail.box(f, u0, b.y1 - 0.02, d0, u0 + 0.3 + r2 * 0.5, b.y1 + 0.02 + r * 0.05, d0 + 0.25 + r * 0.35, shade(pal[Math.floor(r2 * 4.99)]!, 0.8 + r * 0.3), Face.Wall | Face.Back);
  }
}

/** 壊せる小さな箱。遠くでも形が残るよう、細部も base に入れる */
export function dressBreakable(s: MeshSink, kit: Kit, b: Block, hex: string, seed: number): void {
  const w = b.x1 - b.x0;
  const d = b.z1 - b.z0;
  const h = b.y1 - b.y0;
  const roll = hash3(b.x0, seed, b.z0);
  const thin = Math.min(w, d) < 0.35;
  if (thin) {
    // 板戸や仕切り
    const p = tinted(kit.paints.wood, hex, 0.2);
    for (const { f, half } of sidesOf(b)) {
      s.bevelBox(f, -half, b.y0, -Math.min(w, d) / 2, half, b.y1, 0, 0.015, p, Face.Wall, 0.6, 1);
      if (half > 0.4) {
        for (const v of [b.y0 + h * 0.12, b.y0 + h * 0.5, b.y0 + h * 0.84]) s.box(f, -half + 0.04, v, 0, half - 0.04, v + 0.1, 0.02, shade(p, 1.15), FTB);
      }
    }
    return;
  }
  if (h > 1.2 && roll > 0.72) {
    // 樽の代わりの金属の棚
    for (const { f, half } of sidesOf(b)) {
      s.bevelBox(f, -half, b.y0, -0.1, half, b.y1, 0, 0.03, tinted(kit.paints.steel, hex, 0.25), Face.Wall, 0.6, 1);
      const n = Math.max(2, Math.round(h / 0.45));
      for (let i = 0; i < n; i += 1) s.bevelBox(f, -half + 0.07, b.y0 + (h * i) / n + 0.05, 0, half - 0.07, b.y0 + (h * (i + 1)) / n - 0.05, 0.02, 0.01, tinted(kit.paints.steel, hex, 0.35), Face.Wall);
    }
    top(s, b, tinted(kit.paints.steel, hex, 0.25), 0.02, b.y1);
    return;
  }
  const cases = (kit.style === 'industrial' || kit.style === 'concrete') && roll > 0.45;
  framedBoxes(s, b, seed, cases ? tinted(kit.paints.steel, hex, 0.3) : tinted(kit.paints.wood, hex, 0.18), cases);
}

/**
 * 枠の奥に板を落とし込んだ箱の山。壊せる箱は1つのメッシュで常に全部描くので、
 * 1面あたりの三角形を積み荷の木箱より大きく減らす。
 */
function framedBoxes(s: MeshSink, b: Block, seed: number, main: Paint, cases: boolean): void {
  const h = b.y1 - b.y0;
  const size = cases ? 1.5 : 1.15;
  const ny = Math.max(1, Math.round(h / (cases ? 0.8 : 1.05)));
  const ch = h / ny;
  for (const { f, half } of sidesOf(b)) {
    const n = Math.max(1, Math.round((half * 2) / size));
    const cw = (half * 2) / n;
    for (let j = 0; j < ny; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const p = shade(main, 0.8 + hash3(j + b.x0, i + f.nx * 2, seed + f.nz * 3) * 0.3);
        const q = shade(p, cases ? 0.7 : 1.12);
        const u0 = -half + i * cw;
        const u1 = u0 + cw;
        const v0 = b.y0 + j * ch;
        const v1 = v0 + ch;
        const t = Math.min(0.1, cw * 0.14);
        const k = j === 0 ? 0.6 : 0.85;
        const r = -0.03;
        s.rect(f, u0, v0, u0 + t, v1, 0, q, k, 1);
        s.rect(f, u1 - t, v0, u1, v1, 0, q, k, 1);
        s.rect(f, u0 + t, v0, u1 - t, v0 + t, 0, q, k);
        s.rect(f, u0 + t, v1 - t, u1 - t, v1, 0, q);
        s.rect(f, u0 + t, v0 + t, u1 - t, v1 - t, r, p, k * 0.8, 0.85);
        s.flat(f, u0 + t, r, u1 - t, 0, v0 + t, q, true, 0.8);
        s.flat(f, u0 + t, r, u1 - t, 0, v1 - t, q, false, 0.35);
        s.side(f, u0 + t, v0 + t, v1 - t, r, 0, q, true, 0.55);
        s.side(f, u1 - t, v0 + t, v1 - t, r, 0, q, false, 0.55);
      }
    }
  }
  top(s, b, shade(main, 0.95));
}
