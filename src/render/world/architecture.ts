import type { Rect, Solid, SolidField } from './architecture-boxes';
import { dressBreakable, dressCover, pickCover, sidesOf, type Block } from './architecture-cover';
import { exteriorWall, interiorWall, plainWall, type WallInfo } from './architecture-facade';
import { newCell, variantKit, type Cell, type Kit } from './architecture-kit';
import { subtract } from './architecture-boxes';
import { SURFACE_INDEX } from './contract';
import { Face, frameAt, hash3, MeshSink, resurface, shade, tinted, type Paint } from './architecture-mesh';
import { flatRoof, roofFor, towerTop, type Plan } from './architecture-roofs';
import { dressVehicle } from './architecture-vehicles';

const FR = Face.Front | Face.Left | Face.Right;
const FTB = Face.Front | Face.Top | Face.Bottom;
/** 積んで作る材。天井に貼ると落ちてきそうに見える */
const CEILING_BARE: ReadonlySet<number> = new Set([SURFACE_INDEX.brick, SURFACE_INDEX.stone_block, SURFACE_INDEX.cobble, SURFACE_INDEX.rock]);

/** 区画ごとの入れ物。視界の外の区画を丸ごと捨てるための単位 */
export class CellGrid {
  readonly cells = new Map<number, { cell: Cell; cx: number; cz: number }>();
  constructor(private readonly size = 40) {}

  at(x: number, z: number): Cell {
    const ix = Math.floor(x / this.size);
    const iz = Math.floor(z / this.size);
    const key = ix * 4096 + iz;
    let found = this.cells.get(key);
    if (!found) {
      found = {
        cell: newCell(),
        cx: (ix + 0.5) * this.size,
        cz: (iz + 0.5) * this.size,
      };
      this.cells.set(key, found);
    }
    return found.cell;
  }
}

/** 面を足す先を場所から選ぶ物 */
export interface Cells {
  at(x: number, z: number): Cell;
}

/**
 * 広場に足す低い物と柱を入れる所。区画に足すと、区画の箱が広がって遠くからも描かれ、描く回数が増える。
 * 全部で1つのメッシュにまとめ、影は落とさない。葉は材質が違うので、もう1つに分ける。
 */
export class OpenCells implements Cells {
  readonly solid = new MeshSink();
  readonly leaf = new MeshSink();

  constructor(private readonly grid: CellGrid) {}

  at(x: number, z: number): Cell {
    return { ...this.grid.at(x, z), base: this.solid, detail: this.solid, leaf: this.leaf };
  }
}

/** 足元の接地の陰。1枚の半透明の帯にまとめる */
export class ContactShade {
  readonly sink = new MeshSink();
  private readonly dark: Paint = { r: 0, g: 0, b: 0, s: 0 };

  /** 四角い物の周りを、外へ向かって薄くなる帯で囲む */
  ring(b: Block, y: number, reach: number): void {
    const s = this.sink;
    const corners = [[b.x0, b.z1, -1, 1], [b.x1, b.z1, 1, 1], [b.x1, b.z0, 1, -1], [b.x0, b.z0, -1, -1]] as const;
    s.reserve(8, 24);
    const first = s.verts;
    for (const [x, z, ox, oz] of corners) {
      s.vertex(x - ox * 0.06, y, z - oz * 0.06, 0, 1, 0, 1, 0, this.dark, 1);
      s.vertex(x + ox * reach, y, z + oz * reach, 0, 1, 0, 0, 0, this.dark, 1);
    }
    for (let i = 0; i < 4; i += 1) {
      const a = first + i * 2;
      const c = first + ((i + 1) % 4) * 2;
      s.tri(a, a + 1, c + 1);
      s.tri(a, c + 1, c);
    }
  }
}

export interface DressOptions {
  /** 別の担当が描く箱(小物のv2など) */
  readonly skip: ReadonlySet<Solid['spec']>;
  readonly seed: number;
}

/** 当たり判定の箱に、役割に合う見た目を着せる */
export function dressArchitecture(field: SolidField, kit: Kit, grid: CellGrid, shadeMesh: ContactShade, options: DressOptions): void {
  const kits = new Map<number, Kit>();
  const kitOf = (s: Solid): Kit => {
    if (!s.building) return kit;
    let own = kits.get(s.building.seed);
    if (!own) {
      own = variantKit(kit, s.building.seed);
      kits.set(s.building.seed, own);
    }
    return own;
  };
  for (const s of field.solids) {
    if (s.spec.breakable || options.skip.has(s.spec)) continue;
    const cell = grid.at(s.spec.x, s.spec.z);
    const own = kitOf(s);
    const seed = s.building?.seed ?? options.seed;
    if (s.spec.prop) {
      dressBreakable(cell.base, own, s, s.spec.color, seed);
      continue;
    }
    if (s.y0 < 0.6 && s.role !== 'base' && s.role !== 'stair' && s.y1 > 0.5) {
      shadeMesh.ring(s, floorUnder(field, s) + 0.014, Math.min(1.1, 0.35 + (s.y1 - s.y0) * 0.16));
    }
    switch (s.role) {
      case 'base': base(cell, own, field, s); break;
      case 'slab': slab(cell, own, field, s); break;
      case 'stair': stair(cell, own, field, s); break;
      case 'column': column(cell, own, field, s); break;
      case 'tower': tower(cell, own, field, s, seed); break;
      case 'wall': wall(cell, own, field, s, seed); break;
      case 'parapet': parapet(cell, own, field, s); break;
      case 'glass': glass(cell, own, s); break;
      case 'block': block(cell, own, field, s, seed); break;
      case 'cover': cover(cell, own, field, s, options.seed); break;
      case 'dressing': dressVehicle(cell, own, s); break;
    }
  }
  roofs(field, kitOf, grid);
}

function floorUnder(field: SolidField, s: Solid): number {
  let y = 0;
  for (const o of field.near(s.x0 - 0.4, s.z0 - 0.4, s.x1 + 0.4, s.z1 + 0.4)) {
    if (o.role === 'base' && o.y1 > y && o.y1 < 0.6 && o.x0 < s.x1 && o.x1 > s.x0 && o.z0 < s.z1 && o.z1 > s.z0) y = o.y1;
  }
  return y;
}

/** 水平な面のうち、ほかの箱に隠れていない所。up=true で上面 */
function flats(field: SolidField, s: Solid, up: boolean): Rect[] {
  const y = up ? s.y1 : s.y0;
  const holes: Rect[] = [];
  for (const o of field.near(s.x0, s.z0, s.x1, s.z1)) {
    if (o === s || o.spec.breakable || o.spec.prop || o.role === 'stair') continue;
    const same = Math.abs((up ? o.y1 : o.y0) - y) < 0.02 && o.i < s.i;
    const buried = up ? o.y0 <= y + 0.02 && o.y1 > y + 0.03 : o.y1 >= y - 0.02 && o.y0 < y - 0.03;
    if (!same && !buried) continue;
    const r = { u0: Math.max(s.x0, o.x0), v0: Math.max(s.z0, o.z0), u1: Math.min(s.x1, o.x1), v1: Math.min(s.z1, o.z1) };
    // 細い柱や壁の下まで切り抜くと細切れになるだけなので、広く隠れる所だけ抜く
    if ((r.u1 - r.u0) * (r.v1 - r.v0) > (same ? 0.01 : 6)) holes.push(r);
  }
  return subtract({ u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, holes);
}

function flat(sink: MeshSink, r: Rect, y: number, p: Paint, up: boolean, ao = 1): void {
  sink.flat(frameAt(0, 0, 0, 1), r.u0, r.v0, r.u1, r.v1, y, p, up, ao);
}

function base(c: Cell, kit: Kit, field: SolidField, s: Solid): void {
  const inside = field.roofOver(s.spec.x, s.y1 + 0.1, s.spec.z);
  const p = inside ? kit.paints.floor : kit.paints.walk;
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, p, true, inside ? 0.86 : 1);
  for (let side = 0; side < 4; side += 1) {
    const { frame, rects } = field.exposed(s, side);
    for (const r of rects) {
      c.base.bevelBox(frame, r.u0, Math.max(0, r.v0), -0.02, r.u1, r.v1 + 0.004, 0.05, 0.03, kit.paints.trim, FR | Face.Top, 0.6, 1);
    }
  }
}

function slab(c: Cell, kit: Kit, field: SolidField, s: Solid): void {
  const { paints } = kit;
  const w = s.x1 - s.x0;
  const d = s.z1 - s.z0;
  const minor = Math.min(w, d);
  const major = Math.max(w, d);
  const covered = field.roofOver(s.spec.x, s.y1 + 0.1, s.spec.z) !== null;
  const walkway = minor <= 4.2;
  const topPaint = s.reachable ? (covered && !walkway ? paints.floor : paints.walk) : paints.roof;
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, topPaint, true, covered ? 0.84 : 1);
  const under = kit.timber ? paints.beam : kit.style === 'infernal' ? paints.dark : kit.style === 'industrial' ? tinted(resurface(paints.steel, 'corrugated'), '#b4b7b2', 0.75) : tinted(CEILING_BARE.has(paints.wallAlt.s) ? resurface(paints.wallAlt, 'concrete_worn') : paints.wallAlt, '#b8b2a8', CEILING_BARE.has(paints.wallAlt.s) ? 0.7 : 0.2);
  for (const r of flats(field, s, false)) flat(c.base, r, s.y0, shade(under, kit.timber ? 0.9 : 1), false, 0.52);
  // 小口。上下に縁のある帯
  const edge = kit.timber ? paints.beam : kit.style === 'industrial' ? paints.steel : paints.trim;
  for (let side = 0; side < 4; side += 1) {
    const { frame, rects, full } = field.exposed(s, side);
    for (const r of rects) {
      c.base.bevelBox(frame, r.u0, r.v0, -0.02, r.u1, r.v1, 0.045, 0.02, edge, FTB | FR, 0.7, 1);
      const ends = r.u1 >= full.u1 - 0.02 ? 1 : 0;
      if (walkway && s.reachable && kit.style === 'industrial') {
        // 歩廊の縁は警戒色
        c.detail.rect(frame, r.u0, r.v1 - 0.12, r.u1 - ends * 0, r.v1 - 0.02, 0.048, tinted(paints.accent, '#d8a21c', 0.7));
      }
    }
  }
  const clear = s.y0 - floorBelow(field, s);
  if (clear < 2.5 || minor < 1.6) return;
  // 根太と大梁
  const alongX = w >= d;
  const f = alongX ? frameAt(s.spec.x, s.spec.z, 0, 1) : frameAt(s.spec.x, s.spec.z, 1, 0);
  const deep = clear > 3.6 ? 0.34 : 0.12;
  const half = major / 2;
  const hm = minor / 2;
  const step = walkway ? 2.2 : 3.4;
  const n = Math.max(1, Math.round(major / step));
  const truss = !kit.timber && !walkway && clear > 6.2 && (kit.style === 'industrial' || kit.style === 'brick' || kit.style === 'concrete' || kit.style === 'ruin');
  for (let i = 0; i <= n; i += 1) {
    const u = -half + 0.12 + ((major - 0.24) * i) / n;
    c.base.box(f, u - 0.1, s.y0 - deep, -hm + 0.05, u + 0.1, s.y0, hm - 0.05, edge, Face.Left | Face.Right | Face.Bottom, 0.55, 0.45);
    if (truss && i % 2 === 0) {
      const low = s.y0 - deep - 1.1;
      const C = (dd: number, y: number): [number, number, number] => [f.x + f.ux * u + f.nx * dd, y, f.z + f.uz * u + f.nz * dd];
      c.detail.tube(...C(-hm + 0.3, low), ...C(hm - 0.3, low), 0.07, 5, edge, 0.7);
      const k = Math.max(4, Math.round(minor / 2));
      for (let m = 0; m < k; m += 1) {
        const a = -hm + 0.3 + ((minor - 0.6) * m) / k;
        const e = -hm + 0.3 + ((minor - 0.6) * (m + 1)) / k;
        c.detail.tube(...C(a, m % 2 ? low : s.y0 - deep), ...C(e, m % 2 ? s.y0 - deep : low), 0.045, 4, edge, 0.6);
      }
    }
  }
  if (minor > 7) {
    for (const q of [-0.5, 0.5]) c.base.box(f, -half + 0.1, s.y0 - deep - 0.14, hm * q - 0.14, half - 0.1, s.y0 - deep, hm * q + 0.14, edge, Face.All & ~Face.Top, 0.5, 0.45);
  }
  // 天井の灯り
  const lamps = Math.max(1, Math.round(major / 8));
  const rows = minor > 12 ? 2 : 1;
  for (let i = 0; i < lamps; i += 1) {
    for (let j = 0; j < rows; j += 1) {
      const u = -half + ((i + 0.5) * major) / lamps;
      const v = rows === 1 ? 0 : (j - 0.5) * minor * 0.5;
      const x = f.x + f.ux * u + f.nx * v;
      const z = f.z + f.uz * u + f.nz * v;
      const roll = hash3(x, s.y0, z);
      if (kit.style === 'ruin' && roll < 0.6) continue;
      pendant(c, kit, x, s.y0 - deep, z, clear, alongX, roll);
    }
  }
}

function pendant(c: Cell, kit: Kit, x: number, y: number, z: number, clear: number, alongX: boolean, roll: number): void {
  const { dark, glow, beam } = kit.paints;
  if (kit.style === 'japanese' || kit.style === 'alpine' || kit.style === 'desert' || kit.style === 'european') {
    // 2階建ての家は天井が低い。提灯の底が頭に触れない長さにする
    const drop = clear > 5 ? 1.1 : clear > 3.4 ? 0.35 : 0.05;
    c.detail.tube(x, y, z, x, y - drop, z, 0.015, 4, dark);
    c.glow.lathe(x, z, [[0.1, y - drop - 0.42], [0.2, y - drop - 0.3], [0.2, y - drop - 0.12], [0.1, y - drop]], 8, glow, true, 0, 0.55, 0.45);
    c.detail.lathe(x, z, [[0.13, y - drop], [0.2, y - drop + 0.03], [0.02, y - drop + 0.12]], 8, kit.style === 'japanese' ? beam : dark);
    return;
  }
  const drop = clear > 6 ? 1.3 : 0.06;
  const w = alongX ? 1.5 : 0.24;
  const d = alongX ? 0.24 : 1.5;
  if (drop > 0.1) for (const e of [-0.6, 0.6]) c.detail.tube(x + (alongX ? e : 0), y, z + (alongX ? 0 : e), x + (alongX ? e : 0), y - drop, z + (alongX ? 0 : e), 0.012, 4, dark);
  c.detail.block(x, y - drop - 0.05, z, w, 0.1, d, dark);
  c.glow.block(x, y - drop - 0.115, z, w - 0.1, 0.03, d - 0.1, glow, Face.All & ~Face.Top, roll > 0.12 ? 0.82 : 0.05);
}

function floorBelow(field: SolidField, s: Solid): number {
  let y = 0;
  for (const o of field.near(s.spec.x - 1, s.spec.z - 1, s.spec.x + 1, s.spec.z + 1)) {
    if (o !== s && o.y1 <= s.y0 && o.y1 > y && o.spec.w * o.spec.d > 12) y = o.y1;
  }
  return y;
}

function stair(c: Cell, kit: Kit, field: SolidField, s: Solid): void {
  const { paints } = kit;
  const p = kit.style === 'industrial' || kit.style === 'ruin' ? paints.steel : kit.timber ? paints.wood : paints.stone;
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, p, true, 0.95);
  flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y0, shade(p, 0.8), false, 0.5);
  for (const { f, half } of sidesOf(s)) {
    const wide = half * 2 > 1.3;
    c.base.rect(f, -half, s.y0, half, s.y1, 0, p, 0.5, 0.85);
    if (wide) {
      // 段鼻
      c.detail.bevelBox(f, -half, s.y1 - 0.05, 0, half, s.y1 + 0.006, 0.035, 0.012, kit.style === 'industrial' ? tinted(paints.accent, '#c9a02a', 0.6) : shade(p, 1.12), Face.Wall);
    } else {
      c.base.box(f, -half, s.y0 - 0.02, 0, half, s.y1 + 0.03, 0.05, kit.timber ? paints.beam : paints.trim, Face.Wall, 0.7, 1);
    }
  }
}

function column(c: Cell, kit: Kit, field: SolidField, s: Solid): void {
  const { paints } = kit;
  const w = s.x1 - s.x0;
  const d = s.z1 - s.z0;
  const h = s.y1 - s.y0;
  const size = Math.min(w, d);
  const p = kit.timber ? paints.beam : kit.style === 'industrial' ? paints.steel : kit.style === 'concrete' || kit.style === 'ruin' ? paints.wallAlt : paints.trim;
  const k = Math.min(0.18, size * 0.14);
  const foot = Math.min(0.55, h * 0.12);
  const sides = sidesOf(s);
  for (const { f, half } of sides) {
    // 角を落とした柱身
    c.base.rect(f, -half + k, s.y0, half - k, s.y1, 0, p, 0.62, 0.9);
    c.base.slant(f, half - k, s.y0, 0, half, s.y0, -k, half, s.y1, -k, half - k, s.y1, 0, p, 0.58, 0.85);
    if (kit.style === 'industrial' && size > 0.5) {
      // 組み柱のつなぎ板
      const n = Math.max(2, Math.round(h / 1.1));
      c.detail.box(f, -half, s.y0, 0, -half + size * 0.2, s.y1, 0.03, p, FR, 0.7, 1);
      c.detail.box(f, half - size * 0.2, s.y0, 0, half, s.y1, 0.03, p, FR, 0.7, 1);
      for (let i = 0; i < n; i += 1) {
        const v = s.y0 + (h * i) / n;
        const e = i % 2 ? 1 : -1;
        c.detail.slant(f, -half * 0.7 * 1, v + (e > 0 ? 0 : h / n) - 0.05, 0.02, half * 0.7, v + (e > 0 ? h / n : 0) - 0.05, 0.02, half * 0.7, v + (e > 0 ? h / n : 0) + 0.07, 0.02, -half * 0.7, v + (e > 0 ? 0 : h / n) + 0.07, 0.02, p);
      }
    } else if (!kit.timber && size > 0.9) {
      // 縦溝
      const n = Math.max(3, Math.round((half * 2 - k * 2) / 0.28));
      for (let i = 0; i < n; i += 1) {
        const u = -half + k + ((half * 2 - k * 2) * (i + 0.2)) / n;
        c.detail.box(f, u, s.y0 + foot + 0.1, 0, u + ((half * 2 - k * 2) / n) * 0.6, s.y1 - foot, 0.022, p, FR, 0.75, 1);
      }
    }
    c.base.bevelBox(f, -half - 0.08, s.y0, -0.05, half + 0.08, s.y0 + foot, 0.09, 0.03, kit.timber ? paints.stone : p, Face.Wall, 0.5, 1);
    c.base.bevelBox(f, -half - 0.05, s.y1 - foot * 0.7, -0.05, half + 0.05, s.y1, 0.1, 0.03, p, Face.Wall, 0.7, 0.8);
    c.base.bevelBox(f, -half - 0.02, s.y1 - foot * 1.1, -0.05, half + 0.02, s.y1 - foot * 0.7, 0.05, 0.02, p, Face.Wall, 0.7, 0.8);
  }
  const over = field.roofOver(s.spec.x, s.y1 - 0.1, s.spec.z);
  flat(c.base, { u0: s.x0 - 0.05, v0: s.z0 - 0.05, u1: s.x1 + 0.05, v1: s.z1 + 0.05 }, s.y1, p, true);
  if (!over && !s.reachable && size > 1.2 && h > 5) {
    towerTop(c, kit, { x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1, y: s.y1 }, hash3(s.x0, 1, s.z0) > 0.5 ? 1 : 0, 0.8);
  }
}

function wallInfo(field: SolidField, s: Solid, frame: WallInfo['f'], rect: Rect, full: Rect, seed: number, skin: Paint): { info: WallInfo; inside: boolean } {
  const um = (rect.u0 + rect.u1) / 2;
  const vm = Math.min(rect.v0 + 1.2, (rect.v0 + rect.v1) / 2);
  const px = frame.x + frame.ux * um;
  const pz = frame.z + frame.uz * um;
  let hits = 0;
  // 庇の下を室内と取り違えないよう、離れた2点で見る
  for (const d of [0.7, 2.4]) if (field.roofOver(px + frame.nx * d, vm, pz + frame.nz * d)) hits += 1;
  const roof = field.roofOver(px - frame.nx * 0.2, rect.v1 - 0.3, pz - frame.nz * 0.2);
  return {
    info: { f: frame, rect, full, roofed: roof !== null, reachable: s.reachable, seed: seed % 997, skin },
    inside: hits === 2,
  };
}

function skinOf(kit: Kit, seed: number): Paint {
  const p = seed % 3 === 1 ? kit.paints.wallAlt : kit.paints.wall;
  return shade(p, 0.9 + ((seed >>> 4) % 5) * 0.05);
}

function wallSides(c: Cell, kit: Kit, field: SolidField, s: Solid, seed: number): void {
  const skin = skinOf(kit, seed);
  for (let side = 0; side < 4; side += 1) {
    const { frame, rects, full } = field.exposed(s, side);
    for (const r of rects) {
      const { info, inside } = wallInfo(field, s, frame, r, full, seed, skin);
      if (r.u1 - r.u0 < 1.9 || r.v1 - r.v0 < 2.1) plainWall(c, kit, info);
      else if (inside) interiorWall(c, kit, info);
      else exteriorWall(c, kit, info);
    }
  }
}

function wall(c: Cell, kit: Kit, field: SolidField, s: Solid, seed: number): void {
  wallSides(c, kit, field, s, seed);
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, kit.paints.cap ?? kit.paints.trim, true);
  if (s.y0 > 0.6) flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y0, kit.paints.trim, false, 0.55);
}

function tower(c: Cell, kit: Kit, field: SolidField, s: Solid, seed: number): void {
  wallSides(c, kit, field, s, seed);
  const plan: Plan = { x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1, y: s.y1 };
  flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y1, kit.paints.trim, true);
  if (!s.reachable && !field.hasFloorAbove(s, 1)) towerTop(c, kit, plan, seed ^ s.i);
}

function parapet(c: Cell, kit: Kit, field: SolidField, s: Solid): void {
  const { paints } = kit;
  const alongX = s.x1 - s.x0 >= s.z1 - s.z0;
  const metal = kit.style === 'industrial' || kit.style === 'concrete' || kit.style === 'ruin' || kit.style === 'infernal';
  const p = kit.timber ? paints.wood : metal ? tinted(paints.steel, '#8a9094', 0.3) : paints.trim;
  const q = kit.timber ? paints.beam : metal ? paints.accent : shade(paints.trim, 1.08);
  for (let side = 0; side < 4; side += 1) {
    const { frame: f, rects } = field.exposed(s, side);
    const long = side < 2 !== alongX;
    for (const r of rects) {
      const W = r.u1 - r.u0;
      // 腰板は弾を止めるので、手すり子の奥を板で塞いで見せる
      c.base.rect(f, r.u0, r.v0, r.u1, r.v1 - 0.08, long ? -0.03 : 0, shade(p, 0.88), 0.62, 1);
      c.base.bevelBox(f, r.u0, r.v1 - 0.1, -0.03, r.u1, r.v1, 0.06, 0.02, q, Face.Wall);
      if (!long) continue;
      c.base.box(f, r.u0, r.v0, -0.03, r.u1, r.v0 + 0.12, 0.03, q, FTB | FR, 0.6, 0.9);
      const n = Math.max(1, Math.round(W / 1.5));
      for (let i = 0; i <= n; i += 1) {
        const u = r.u0 + (W * i) / n;
        const a = i === 0 ? u : i === n ? u - 0.08 : u - 0.04;
        c.detail.bevelBox(f, a, r.v0, -0.03, a + 0.08, r.v1 - 0.08, 0.04, 0.015, q, FR, 0.7, 1);
      }
      const k = Math.round(W / (kit.timber ? 0.3 : metal ? 0.22 : 0.34));
      for (let i = 0; i < k; i += 1) {
        const u = r.u0 + (W * (i + 0.5)) / k;
        const hw = metal ? 0.016 : 0.06;
        c.detail.box(f, u - hw, r.v0 + 0.12, -0.03, u + hw, r.v1 - 0.1, metal ? 0.005 : 0.012, shade(p, 1.08), FR, 0.7, 1);
      }
    }
  }
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, q, true);
}

function glass(c: Cell, kit: Kit, s: Solid): void {
  const fp = kit.paints.frame;
  for (const { f, half } of sidesOf(s)) {
    const W = half * 2;
    if (W < 0.5) {
      // 壁に埋まった端が、壁の面と重なってちらつかないよう引っ込める
      c.base.rect(f, -half, s.y0, half, s.y1, -0.005, fp);
      continue;
    }
    c.glass.rect(f, -half, s.y0, half, s.y1, -0.01, kit.paints.pane);
    const t = 0.08;
    c.base.box(f, -half, s.y0, -0.02, half, s.y0 + t, 0.05, fp, FTB | FR);
    c.base.box(f, -half, s.y1 - t, -0.02, half, s.y1, 0.05, fp, FTB | FR);
    const n = Math.max(1, Math.round(W / 1.5));
    for (let i = 0; i <= n; i += 1) {
      const u = -half + (W * i) / n;
      const a = i === 0 ? u : i === n ? u - 0.07 : u - 0.035;
      c.base.box(f, a, s.y0, -0.02, a + 0.07, s.y1, 0.045, fp, FR);
    }
    const m = Math.round((s.y1 - s.y0) / 1.6);
    for (let i = 1; i < m; i += 1) {
      const v = s.y0 + ((s.y1 - s.y0) * i) / m;
      c.detail.box(f, -half, v - 0.03, -0.02, half, v + 0.03, 0.035, fp, FTB);
    }
  }
  flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y1, fp, true);
  flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y0, fp, false, 0.6);
}

/** 建物の中の荷や設備。大きい物は箱型の部屋として壁を着せる */
function block(c: Cell, kit: Kit, field: SolidField, s: Solid, seed: number): void {
  const w = s.x1 - s.x0;
  const d = s.z1 - s.z0;
  const h = s.y1 - s.y0;
  const minor = Math.min(w, d);
  if (h > 3.3 && minor > 3.4) {
    wallSides(c, kit, field, s, seed + 5);
    for (const r of flats(field, s, true)) flat(c.base, r, s.y1, kit.paints.roof, true);
    if (s.y0 > 0.6) for (const r of flats(field, s, false)) flat(c.base, r, s.y0, kit.paints.trim, false, 0.55);
    return;
  }
  if (h < 0.75 || minor < 0.5) {
    for (const { f, half } of sidesOf(s)) c.base.bevelBox(f, -half, s.y0, -0.1, half, s.y1, 0.02, 0.03, kit.paints.trim, Face.Wall, 0.6, 1);
    flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y1, kit.paints.trim, true);
    return;
  }
  if (s.y0 > 2) {
    // 宙に浮く箱は梁や水平材
    for (const { f, half } of sidesOf(s)) c.base.bevelBox(f, -half, s.y0, -0.1, half, s.y1, 0, 0.05, kit.timber ? kit.paints.beam : kit.paints.trim, Face.Wall, 0.7, 1);
    flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y1, kit.paints.trim, true);
    flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y0, kit.paints.trim, false, 0.5);
    return;
  }
  dressCover(c, kit, s, pickCover(kit, s, seed), seed);
}

function cover(c: Cell, kit: Kit, field: SolidField, s: Solid, seed: number): void {
  const w = s.x1 - s.x0;
  const d = s.z1 - s.z0;
  const h = s.y1 - s.y0;
  const minor = Math.min(w, d);
  if (h > 3.3 && minor > 2.2) {
    const own = variantKit(kit, Math.floor(hash3(s.x0, seed, s.z0) * 4096));
    const k = Math.floor(hash3(s.z0, seed, s.x0) * 64);
    wallSides(c, { ...own, bay: Math.min(own.bay, 3) }, field, s, k);
    flat(c.base, { u0: s.x0, v0: s.z0, u1: s.x1, v1: s.z1 }, s.y1, own.paints.roof, true);
    const plan: Plan = { x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1, y: s.y1 };
    if (!s.reachable) roofFor(c, own, plan, own.roofs[0]! === 'sawtooth' ? 'gable' : own.roofs[0]!, k);
    return;
  }
  const kind = pickCover(kit, s, seed);
  if (kind === 'hut') hut(c, kit, field, s, Math.floor(hash3(s.x0, seed, s.z0) * 4096));
  else dressCover(c, kit, s, kind, seed);
}

/** 人の背より少し高い箱を、番小屋や蔵に見立てる。上に立てるので屋根は平らに納める */
function hut(c: Cell, kit: Kit, field: SolidField, s: Solid, k: number): void {
  const h = s.y1 - s.y0;
  const own: Kit = {
    ...variantKit(kit, k), floorH: h, bay: 2.3, giant: 0, balcony: 0, signs: 0.1, sill: 1.05, windowW: Math.min(kit.windowW, 1.1),
    windowH: Math.min(kit.windowH, 0.95), pilaster: Math.min(kit.pilaster, 0.3), plinth: Math.min(kit.plinth, 0.35), window: kit.timber ? 'lattice' : 'sash',
    ground: kit.timber ? ['door', 'window', 'blank'] : ['door', 'window', 'blank', 'vent'],
  };
  wallSides(c, own, field, s, k);
  const p = kit.paints.cap ?? own.paints.roof;
  for (const r of flats(field, s, true)) flat(c.base, r, s.y1, p, true);
  for (const { f, half } of sidesOf(s)) c.base.bevelBox(f, -half - 0.1, s.y1 - 0.16, 0, half + 0.1, s.y1 + 0.005, 0.12, 0.03, p, Face.Wall);
}

/** 登れない最上部の床板に、棟ごとの屋根を載せる */
function roofs(field: SolidField, kitOf: (s: Solid) => Kit, grid: CellGrid): void {
  const groups = new Map<string, Solid[]>();
  for (const s of field.solids) {
    if (s.role !== 'slab' || !s.building || s.spec.w * s.spec.d < 30) continue;
    if (field.hasFloorAbove(s, 40)) continue;
    const key = `${s.building.seed}:${Math.round(s.y1 * 10)}`;
    const list = groups.get(key);
    if (list) list.push(s);
    else groups.set(key, [s]);
  }
  for (const list of groups.values()) {
    const lead = list[0]!;
    const kit = kitOf(lead);
    const seed = lead.building!.seed;
    const plans: Plan[] = [];
    const box = {
      x0: Math.min(...list.map((s) => s.x0)), x1: Math.max(...list.map((s) => s.x1)),
      z0: Math.min(...list.map((s) => s.z0)), z1: Math.max(...list.map((s) => s.z1)), y: lead.y1,
    };
    const area = list.reduce((sum, s) => sum + s.spec.w * s.spec.d, 0);
    if (area > (box.x1 - box.x0) * (box.z1 - box.z0) * 0.84) plans.push(box);
    else for (const s of list) plans.push({ x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1, y: s.y1 });
    const open = list.some((s) => s.reachable);
    for (const plan of plans) {
      const c = grid.at((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2);
      const short = Math.min(plan.x1 - plan.x0, plan.z1 - plan.z0);
      // 屋根を突き抜ける塔があれば、傾いた屋根は刺さって見えるので平らにする
      const pierced = field.near(plan.x0 + 1, plan.z0 + 1, plan.x1 - 1, plan.z1 - 1).some((o) => o.y1 > plan.y + 0.6 && o.y0 < plan.y + 1);
      if (open) {
        flatRoof(c, kit, plan, false, seed);
        continue;
      }
      const kind = pierced || short < 4 ? 'flat' : kit.roofs[0]!;
      if (kind === 'flat') flatRoof(c, kit, plan, !pierced, seed);
      else roofFor(c, kit, plan, kind, seed);
    }
  }
}

/** 壊せる箱の見た目。1つの入れ物にまとめ、箱ごとの頂点の範囲を返す */
export function dressBreakables(solids: readonly Solid[], kit: Kit, seed: number): { sink: MeshSink; ranges: Map<Solid['spec'], readonly [number, number]> } {
  const sink = new MeshSink();
  const ranges = new Map<Solid['spec'], readonly [number, number]>();
  for (const s of solids) {
    const from = sink.verts;
    dressBreakable(sink, kit, s, s.spec.color, seed);
    ranges.set(s.spec, [from, sink.verts]);
  }
  return { sink, ranges };
}
