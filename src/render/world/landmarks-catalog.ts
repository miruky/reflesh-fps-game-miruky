import { paint, tinted, type Paint } from './architecture-mesh';
import type { Builder } from './landmarks-kit';

/** 場外にそびえる固有の建築。1ステージ2つ。docs/STAGE_WORLD_CATALOG.md の輪郭に合わせる */
export interface LandmarkRecipe {
  readonly name: string;
  /** およその全高(m)。視点の向きや霧の届き方の確認に使う */
  readonly height: number;
  readonly build: (b: Builder) => void;
}

const painted = (hex: string): Paint => paint('metal_painted', hex);
const COPPER = paint('metal_painted', '#6f9a86');
const SLATE = paint('roof_slate', '#9098a2');

/** 岩山の上の大聖堂。身廊、双塔、交差部の尖塔、控え壁 */
function cathedral(b: Builder, o: { v?: number; k?: number; d?: number; p?: Paint; roof?: Paint; spire?: number }): void {
  const v = o.v ?? 0;
  const k = o.k ?? 1;
  const d = o.d ?? 0;
  const p = o.p ?? b.p.wall;
  const roof = o.roof ?? b.p.roof;
  const S = o.spire ?? 46;
  b.mass(0, 26 * k, 26 * k, { d, dp: 60 * k, v, p, win: 'pointed', row: 13 * k, col: 5 * k, roof: 'steep', roofPaint: roof });
  b.arches(0, 22 * k, 13 * k, 3, { d: d + 1.5, dp: 3, v, p, arch: 2 });
  for (const e of [-1, 1]) {
    b.mass(e * 18 * k, 12 * k, 40 * k, { d: d + 3, dp: 12 * k, v, p, win: 'pointed', row: 10 * k, col: 6 * k, crown: 'crenel', roof: 'spire', rise: 26 * k, roofPaint: roof });
    for (let i = 0; i < 5; i += 1) {
      const z = d - (14 + i * 10) * k;
      b.mass(e * 21 * k, 3 * k, 18 * k, { d: z, dp: 2.5 * k, v, p, win: 'none', crown: 'none' });
      b.beam([e * 21 * k, v + 18 * k, z - 1], [e * 13 * k, v + 25 * k, z - 1], 1.6 * k, 2 * k, p);
      b.spire(e * 21 * k, 3 * k, v + 18 * k, { d: z, dp: 2.5 * k, rise: 7 * k, p: roof, pins: false });
    }
  }
  b.ring(0, v + 20 * k, 4.6 * k, 0.9 * k, { d: d + 0.7, p: b.p.trim, n: 20 });
  b.spokes(0, v + 20 * k, 4.6 * k, 8, 0.2, { d: d + 0.6, p: b.p.trim });
  b.mass(0, 13 * k, 20 * k, { d: d - 32 * k, dp: 13 * k, v: v + 26 * k, p, win: 'pointed', row: 10 * k, col: 4 * k, crown: 'crenel', roof: 'spire', rise: S * k, roofPaint: roof });
}

/** 段を重ねた日干しの宮殿 */
function ziggurat(b: Builder, tiers: number, w: number, th: number, p: Paint, win: 'slot' | 'arch' | 'rect' | 'louver' = 'slot'): number {
  let y = 0;
  let s = w;
  for (let i = 0; i < tiers; i += 1) {
    b.mass(0, s, th, { d: -(w - s) * 0.42, dp: s * 0.72, v: y, p: i % 2 ? b.p.wallAlt : p, win, row: th / 2, col: 5.5, crown: 'crenel' });
    y += th;
    s *= 0.76;
  }
  return y;
}

/** 石垣の上の天守 */
function castle(b: Builder, o: { u?: number; d?: number; base?: number; w?: number; n?: number; v?: number }): void {
  const u = o.u ?? 0;
  const w = o.w ?? 34;
  const h = o.base ?? 16;
  const v = o.v ?? 0;
  const d = o.d ?? 0;
  b.mass(u, w * 1.35, h, { d, dp: w * 1.3, v, p: b.p.stone, taper: 0.2, win: 'none' });
  b.pagoda(u, w, o.n ?? 4, { d: d - w * 0.16, v: v + h + 0.4, fh: 8, k: 0.78 });
}

function radome(b: Builder, u: number, v: number, r: number, d: number): void {
  b.cell.base.lathe(b.x(u, d), b.z(u, d), [[r * 0.8, v], [r * 0.98, v + r * 0.4], [r, v + r * 0.75], [r * 0.9, v + r * 1.2], [r * 0.6, v + r * 1.58], [0.05, v + r * 1.75]], 14, paint('metal_painted', '#e6e8e8'), false);
}

function dish(b: Builder, u: number, v: number, r: number, d: number): void {
  const n = 18;
  const { f } = b;
  const white = painted('#d9dcdc');
  for (let i = 0; i < n; i += 1) {
    const t0 = (i / n) * Math.PI * 2;
    const t1 = ((i + 1) / n) * Math.PI * 2;
    const P = (t: number, k: number): [number, number, number] => [u + Math.cos(t) * r * k, v + Math.sin(t) * r * k * 0.86 + (1 - k) * -r * 0.1, d + k * k * r * 0.34 + Math.sin(t) * k * -r * 0.3];
    b.cell.base.slant(f, ...P(t0, 0.02), ...P(t0, 0.55), ...P(t1, 0.55), ...P(t1, 0.02), white, 0.8);
    b.cell.base.slant(f, ...P(t0, 0.55), ...P(t0, 1), ...P(t1, 1), ...P(t1, 0.55), white, 0.95);
  }
  b.ring(u, v, r * 0.97, r * 0.05, { d: d + r * 0.34, p: b.p.steel, n: 20 });
  b.tube([u, v, d], [u, v + r * 0.1, d + r * 0.7], r * 0.03);
  b.tube([u, v, d], [u, v - r * 1.1, d - r * 0.4], r * 0.14, b.p.steel, 8);
}

/** 高炉1基。胴、櫓、斜めの装入橋、熱風炉 */
function blastFurnace(b: Builder, u: number, d: number, h: number): void {
  const x = b.x(u, d);
  const z = b.z(u, d);
  b.cell.base.lathe(x, z, [[9, 0], [9, h * 0.22], [7.4, h * 0.3], [8.6, h * 0.42], [6, h * 0.7], [3.4, h * 0.78], [3.4, h * 0.9]], 16, b.p.rust, true, 0, 0.6, 1);
  for (const q of [0.3, 0.46, 0.62, 0.78]) b.cell.base.lathe(x, z, [[10.5, h * q], [10.5, h * q + 0.5], [6, h * q + 0.5]], 16, b.p.steel);
  for (const [a, e] of [[-9, 9], [9, 9], [-9, -9], [9, -9]] as const) b.truss([u + a, 0, d + e], [u + a * 0.5, h, d + e * 0.5], 2.2, b.p.dark, 9);
  b.beam([u - 7, h, d + 5], [u + 7, h, d + 5], 1.4, 1.6, b.p.dark);
  b.tube([u, h * 0.9, d], [u, h * 1.08, d], 1.5, b.p.rust);
  b.tube([u, h * 1.08, d], [u + 15, h * 0.8, d - 4], 1.4, b.p.rust);
  b.tube([u + 15, h * 0.8, d - 4], [u + 15, h * 0.34, d - 4], 1.8, b.p.rust);
  for (let i = 0; i < 3; i += 1) b.round(u + 22 + i * 9, 3.6, h * 0.62, { d: d - 6, cap: 'dome', capPaint: b.p.rust, p: b.p.rust, win: false });
  b.cell.glow.lathe(x, z, [[9.1, 2], [9.1, 5]], 16, tinted(b.p.glow, '#ff5a18', 0.6), true, 0, 0.6, 0.3);
  b.beacon(u, h * 1.1, d);
}

const R = (name: string, height: number, build: (b: Builder) => void): LandmarkRecipe => ({ name, height, build });

export const LANDMARKS: Readonly<Record<string, readonly [LandmarkRecipe, LandmarkRecipe]>> = {
  kunren: [
    R('段状のレーダー指揮堡', 62, (b) => {
      b.mass(0, 96, 16, { dp: 50, win: 'louver', row: 8, col: 8 });
      b.mass(-8, 66, 16, { d: -8, dp: 38, v: 16, win: 'band', row: 8 });
      b.mass(-14, 36, 14, { d: -12, dp: 26, v: 32, win: 'band', row: 7, p: b.p.wallAlt });
      b.round(-14, 8, 6, { d: -25, v: 46, win: false });
      radome(b, -14, 52, 9, -25);
      dish(b, 24, 44, 9, -22);
      b.truss([42, 16, -20], [42, 58, -20], 3);
      b.beacon(42, 60, -20);
      b.beam([48, 20, -6], [84, 20, -6], 6, 5, b.p.wallAlt);
      b.mass(86, 12, 30, { d: 0, dp: 14, win: 'louver' });
    }),
    R('半円の大格納庫', 46, (b) => {
      b.vault(0, 104, 44, 84, { ribs: 7, p: b.p.roof });
      for (const e of [-1, 1]) b.mass(e * 60, 16, 22, { dp: 40, win: 'band', row: 7 });
      b.mass(70, 10, 48, { d: -10, dp: 10, win: 'louver', row: 8, roof: 'top' });
    }),
  ],
  souko: [
    R('橋で結んだラック塔', 74, (b) => {
      const c = paint('corrugated', '#a8a294');
      for (const [u, h, w] of [[-34, 58, 20], [-6, 70, 22], [26, 50, 22]] as const) {
        b.mass(u, w, h, { dp: 24, p: c, win: 'louver', row: 9, col: 7 });
        for (const e of [-1, 1]) b.truss([u + e * (w / 2 + 2), 0, 1.5], [u + e * (w / 2 + 2), h + 4, 1.5], 2.4, b.p.rust);
        b.mass(u, w * 0.5, 5, { d: -6, dp: 10, v: h, win: 'band', row: 5, p: b.p.accent });
      }
      for (const v of [26, 44]) {
        b.truss([-24, v, -8], [-17, v, -8], 5, b.p.rust);
        b.truss([5, v, -8], [15, v, -8], 5, b.p.rust);
      }
      b.truss([-44, 62, -10], [64, 62, -10], 5.5, b.p.accent);
      b.truss([58, 0, -10], [58, 62, -10], 4, b.p.accent);
      b.mass(0, 96, 11, { d: 12, dp: 40, p: b.p.wall, win: 'louver', row: 11, col: 9 });
      b.beacon(-6, 77, -10);
    }),
    R('鋸屋根の税関ターミナル', 70, (b) => {
      b.mass(0, 104, 20, { dp: 46, win: 'rect', row: 7, col: 5, roof: 'sawtooth' });
      b.mass(-30, 30, 34, { d: 4, dp: 24, win: 'band', row: 6, p: b.p.wallAlt });
      b.stack(18, 4.2, 66, { d: -30, bands: '#b23b2a' });
      b.stack(34, 3.6, 56, { d: -34, bands: '#b23b2a' });
      b.round(52, 10, 24, { d: -10, cap: 'dome', win: false, p: b.p.steel, capPaint: b.p.steel });
    }),
  ],
  nakaniwa: [
    R('王冠の宮殿', 106, (b) => {
      const silver = painted('#dfe6ea');
      const pane = painted('#93b0b4');
      b.mass(0, 108, 11, { dp: 56, win: 'arch', row: 11, col: 6 });
      b.arches(0, 96, 10, 15, { d: 4.5, dp: 5 });
      b.mass(0, 84, 12, { d: -5, dp: 46, v: 11, win: 'arch', row: 12, col: 6 });
      b.arches(0, 60, 10, 11, { d: -2.2, dp: 4, v: 11 });
      b.mass(0, 58, 12, { d: -10, dp: 36, v: 23, win: 'arch', row: 12, col: 5 });
      b.mass(0, 38, 12, { d: -13, dp: 30, v: 35, win: 'arch', row: 12, col: 5 });
      b.mass(0, 18, 27, { d: 1, dp: 12, v: 11, win: 'arch', row: 13, col: 6, roof: 'gable', flush: true });
      b.round(0, 13, 8, { d: -28, v: 47, n: 18, rows: 1, p: b.p.trim });
      b.crown(0, 52, 13.5, 30, 9, { d: -28, p: silver, pane });
      b.crown(0, 54, 7.5, 42, 7, { d: -28, p: silver, pane, phase: 0.3, open: 0.22 });
      b.round(0, 2.4, 40, { d: -28, v: 54, cap: 'cone', capH: 16, win: false, n: 8, p: silver, capPaint: silver });
      for (const e of [-1, 1]) {
        b.mass(e * 46, 13, 34, { d: -2, dp: 13, win: 'arch', row: 11, col: 5, roof: 'spire', rise: 22, roofPaint: COPPER });
        b.mass(e * 31, 10, 30, { d: -8, dp: 10, v: 23, win: 'arch', row: 10, col: 4, roof: 'spire', rise: 20, roofPaint: silver });
        b.round(e * 20, 3.4, 22, { d: -14, v: 35, cap: 'cone', capH: 12, n: 10, capPaint: silver });
        b.round(e * 58, 6, 20, { d: -10, cap: 'dome', capPaint: COPPER, rows: 2 });
      }
      b.steps(0, 30, 11, { d: 5, run: 15 });
    }),
    R('重なるガラスの大温室', 66, (b) => {
      const pane = painted('#a9c4bd');
      const inner = painted('#6f8f86');
      b.arches(0, 112, 9, 15, { dp: 6 });
      b.mass(0, 110, 9, { d: -6, dp: 50, win: 'arch', row: 9, col: 6 });
      b.vault(-8, 66, 54, 40, { d: -14, v: 8, ribs: 7, p: pane, front: inner });
      b.vault(20, 50, 39, 34, { d: -7, v: 8, ribs: 6, p: pane, front: inner });
      b.vault(-38, 34, 30, 32, { d: -5, v: 8, ribs: 5, p: pane, front: inner });
      b.vault(44, 26, 21, 28, { d: -3, v: 8, ribs: 5, p: pane, front: inner });
      for (const e of [-1, 1]) b.round(e * 58, 7, 18, { d: -9, cap: 'dome', capPaint: COPPER, rows: 2 });
      b.steps(0, 24, 8, { d: 6, run: 11 });
    }),
  ],
  kairou: [
    R('列柱の聖域', 52, (b) => {
      b.mass(0, 110, 8, { d: 6, dp: 60, win: 'none', p: b.p.stone });
      b.arches(0, 100, 26, 11, { v: 8, dp: 9, pier: 0.34 });
      b.arches(0, 72, 15, 8, { v: 35, d: -8, dp: 8, pier: 0.34 });
      b.dome(0, 15, 50, { d: -20, p: tinted(b.p.roof, '#2f7d86', 0.55), drum: 0.25 });
      for (const e of [-1, 1]) b.round(e * 56, 5, 50, { d: -6, cap: 'dome', capPaint: tinted(b.p.roof, '#2f7d86', 0.55), rows: 5 });
      b.steps(0, 50, 8, { d: 6, run: 14 });
    }),
    R('風塔と天球儀の城', 76, (b) => {
      b.mass(0, 76, 24, { dp: 44, win: 'slot', row: 8, col: 5, crown: 'crenel' });
      for (const [u, h] of [[-30, 54], [-10, 64], [28, 46]] as const) {
        b.mass(u, 13, h, { d: -6, dp: 13, win: 'none' });
        for (let i = -1; i <= 1; i += 1) b.cell.base.rect(b.f, u + i * 3.6 - 1.1, h - 15, u + i * 3.6 + 1.1, h - 3, -5.9, b.p.dark, 0.3, 0.5);
      }
      for (const [r, t] of [[13, 0.9], [11.5, 0.7]] as const) b.ring(10, 40, r, t, { d: -14, p: b.p.accent });
      b.ring(10, 40, 13, 0.8, { d: -14, p: painted('#b08a48'), from: 0.4, to: 2.8 });
      b.beam([-2, 30, -14], [22, 50, -14], 0.7, 0.7, painted('#b08a48'));
      b.cell.base.lathe(b.x(10, -14), b.z(10, -14), [[0.1, 36], [3, 38], [4, 40], [3, 42], [0.1, 44]], 12, painted('#b08a48'));
    }),
  ],
  kouwan: [
    R('船を吊る門形のドック', 72, (b) => {
      for (const e of [-1, 1]) {
        b.mass(e * 38, 16, 62, { dp: 40, win: 'louver', row: 10, col: 7 });
        b.truss([e * 28, 0, 3], [e * 28, 62, 3], 3.4, b.p.accent);
      }
      b.mass(0, 96, 11, { dp: 40, v: 60, win: 'band', row: 5.5, p: b.p.wallAlt });
      b.hull(0, 62, 15, 17, { v: 16, d: -4 });
      for (const u of [-18, 0, 18]) b.tube([u, 32, -12], [u, 60, -12], 0.4, b.p.dark, 4);
      b.beacon(-42, 74, -6);
      b.beacon(42, 74, -6);
    }),
    R('細長い港務塔', 88, (b) => {
      b.mass(0, 54, 16, { dp: 34, win: 'band', row: 5.3 });
      b.mass(0, 13, 62, { d: -8, dp: 13, v: 16, win: 'slot', row: 7, col: 4 });
      b.round(0, 13, 6, { d: -14, v: 70, p: b.p.wallAlt, rows: 1, n: 12, win: false });
      b.round(0, 11, 7, { d: -14, v: 76, rows: 1, n: 12 });
      b.truss([0, 83, -14], [0, 100, -14], 2);
      b.beacon(0, 101, -14);
      b.truss([40, 0, -4], [40, 46, -4], 4, b.p.accent);
      b.truss([14, 48, -4], [78, 48, -4], 4, b.p.accent);
    }),
  ],
  takadai: [
    R('岩山の尖塔修道城', 118, (b) => {
      b.cliff(0, 150, 30, { d: 12, dp: 112 });
      b.mass(0, 84, 15, { d: -10, dp: 60, v: 26, win: 'pointed', row: 8, col: 6, crown: 'crenel', p: b.p.stone });
      b.mass(-22, 30, 16, { d: -14, dp: 30, v: 41, win: 'pointed', row: 8, col: 5, roof: 'steep' });
      b.mass(24, 26, 20, { d: -16, dp: 30, v: 41, win: 'pointed', row: 8, col: 5, roof: 'steep' });
      cathedral(b, { v: 40, k: 0.62, d: -22, spire: 74, roof: SLATE });
      for (const [u, h] of [[-44, 24], [44, 28], [-30, 18]] as const) b.round(u, 5, h, { d: -8, v: 24, cap: 'cone', capPaint: SLATE });
      b.steps(-8, 12, 26, { d: 2, run: 26, n: 18 });
    }),
    R('緑青屋根の八角大城塞', 84, (b) => {
      b.cliff(0, 142, 16, { d: 16, dp: 108 });
      b.mass(0, 90, 18, { d: -6, dp: 60, v: 14, win: 'pointed', row: 9, col: 7, crown: 'crenel', p: b.p.stone });
      b.round(0, 20, 30, { d: -34, v: 30, n: 8, rows: 3 });
      b.cell.base.lathe(b.x(0, -34), b.z(0, -34), [[23, 59.6], [13, 72], [7, 76], [7, 82], [0.1, 98]], 8, COPPER, false);
      for (const e of [-1, 1]) {
        b.round(e * 42, 8, 36, { d: -12, v: 12, cap: 'cone', capPaint: COPPER, n: 12, capH: 20 });
        b.round(e * 26, 5, 30, { d: -14, v: 30, cap: 'cone', capPaint: COPPER, n: 10 });
      }
    }),
  ],
  sakyuu: [
    R('階段宮殿ジッグラト', 78, (b) => {
      const y = ziggurat(b, 5, 112, 12.5, b.p.wall, 'arch');
      b.dome(0, 12, y, { d: -42, p: tinted(b.p.roof, '#8e3b2c', 0.4), drum: 0.5 });
      b.steps(0, 14, 24, { d: 0, run: 26, n: 20 });
      for (const e of [-1, 1]) b.round(e * 52, 6, 36, { d: -6, cap: 'dome', rows: 4 });
    }),
    R('骨組みの大天球', 82, (b) => {
      b.mass(0, 80, 20, { dp: 52, win: 'slot', row: 10, col: 6, crown: 'crenel' });
      b.round(0, 22, 12, { d: -28, v: 20, rows: 1, n: 24 });
      const gold = painted('#a98752');
      for (let i = 0; i < 7; i += 1) {
        const a = (i / 7) * Math.PI;
        const c = Math.cos(a);
        const s = Math.sin(a);
        for (let k = 0; k < 14; k += 1) {
          const t0 = (k / 14) * Math.PI;
          const t1 = ((k + 1) / 14) * Math.PI;
          b.tube([Math.cos(t0) * 24 * c, 32 + Math.sin(t0) * 42, -28 + Math.cos(t0) * 24 * s], [Math.cos(t1) * 24 * c, 32 + Math.sin(t1) * 42, -28 + Math.cos(t1) * 24 * s], 0.55, gold, 4);
        }
      }
      for (const q of [0.3, 0.6, 0.85]) b.cell.base.lathe(b.x(0, -28), b.z(0, -28), [[24 * Math.sqrt(1 - q * q) + 0.5, 32 + 42 * q - 0.5], [24 * Math.sqrt(1 - q * q) + 0.7, 32 + 42 * q + 0.5]], 24, gold);
      b.cell.base.lathe(b.x(0, -28), b.z(0, -28), [[0.1, 40], [7, 43], [9, 49], [7, 55], [0.1, 58]], 14, tinted(gold, '#8e3b2c', 0.4));
      for (const e of [-1, 1]) b.mass(e * 36, 11, 44, { d: -4, dp: 12, win: 'slot', crown: 'crenel' });
    }),
  ],
  setsugen: [
    R('氷晶の大聖堂', 104, (b) => {
      const ice = paint('snow', '#bfe0ec');
      cathedral(b, { k: 1, spire: 34, roof: SLATE });
      for (const [u, r, h, d] of [[-34, 6, 62, -18], [34, 7, 72, -22], [-46, 4, 38, -8], [48, 5, 44, -10], [-24, 4.5, 84, -40], [25, 5, 92, -46]] as const) b.shard(u, r, h, { d, p: ice, waist: 0.42, n: 6 });
    }),
    R('湯煙の地熱城塞', 66, (b) => {
      b.cliff(0, 96, 12, { dp: 60, p: paint('rock', '#98a2ae') });
      b.mass(0, 74, 22, { d: -6, dp: 42, v: 10, win: 'rect', row: 7, col: 5, roof: 'gable', p: b.p.stone });
      for (const [u, h] of [[-26, 46], [-12, 54], [20, 50], [32, 40]] as const) b.stack(u, 3.4, h, { d: -30, v: 12, p: b.p.stone });
      for (const v of [18, 24]) b.tube([-44, v, 1], [44, v, 1], 1.1, b.p.rust);
      for (const e of [-1, 1]) b.round(e * 40, 8, 32, { d: -12, v: 6, cap: 'cone' });
    }),
  ],
  koushou: [
    R('双子の高炉', 84, (b) => {
      blastFurnace(b, -26, -14, 76);
      blastFurnace(b, 26, -18, 70);
      b.truss([-64, 4, 0], [-30, 72, -10], 4.5, b.p.dark);
      b.mass(0, 110, 12, { d: 10, dp: 20, win: 'louver', row: 12, col: 9, p: b.p.wallAlt });
      b.tube([-50, 30, 6], [56, 30, 6], 2, b.p.rust);
    }),
    R('長大な鋳造殿', 62, (b) => {
      b.arches(0, 112, 22, 9, { dp: 10, lit: true, p: b.p.wall });
      b.mass(0, 112, 12, { d: -4, dp: 44, v: 22, win: 'rect', row: 12, col: 6, roof: 'sawtooth' });
      for (const u of [-40, -14, 14, 40]) b.stack(u, 3.6, 58, { d: -50, p: b.p.wall });
      b.cell.glow.rect(b.f, -50, 1, 50, 5, -9.8, tinted(b.p.glow, '#ff5a18', 0.6), 0.55, 0.1);
    }),
  ],
  yoichi: [
    R('垂直の市場塔', 92, (b) => {
      b.mass(0, 46, 14, { dp: 36, win: 'rect', row: 7, col: 4 });
      const signs = ['#e2432d', '#2f9aa8', '#e8a23a', '#c43a7c', '#e8dcc0'];
      let y = 14;
      for (let i = 0; i < 7; i += 1) {
        const w = 34 - i * 1.8;
        b.mass(i % 2 ? 1.5 : -1.5, w, 9.5, { d: -3 - i * 0.6, dp: 26, v: y, win: 'rect', row: 9.5, col: 3.4, p: i % 2 ? b.p.wallAlt : b.p.wall, crown: 'cornice' });
        const q = tinted(b.p.glow, signs[i % 5]!, 0.85);
        const u = (i % 3) * 7 - 12;
        b.sign(u, y + 2, u + 3, y + 9, 0.6, q, i * 7);
        b.sign(u + 5, y + 1, Math.min(w / 2 - 1, u + 15), y + 3, 0.6, tinted(b.p.glow, signs[(i + 2) % 5]!, 0.8), i * 7 + 3);
        y += 9.5;
      }
      b.pagoda(0, 20, 1, { d: -6, v: y, fh: 6 });
      b.truss([12, y, -10], [12, y + 22, -10], 2);
      b.beacon(12, y + 23, -10);
      for (const e of [-1, 1]) b.mass(e * 36, 24, 26 + e * 6, { d: -2, dp: 24, win: 'rect', row: 6, col: 4, roof: 'irimoya' });
    }),
    R('円窓の劇場', 56, (b) => {
      b.mass(0, 84, 30, { dp: 44, win: 'rect', row: 10, col: 6, p: b.p.wall, flush: true });
      b.cell.base.rect(b.f, -19, 1, 19, 32, 0.4, b.p.wallAlt, 0.7, 1);
      b.ring(0, 19, 13, 2.2, { d: 1.2, p: b.p.accent, n: 36 });
      b.cell.glow.reserve(200, 400);
      for (let i = 0; i < 30; i += 1) {
        const t0 = (i / 30) * Math.PI * 2;
        const t1 = ((i + 1) / 30) * Math.PI * 2;
        b.cell.glow.slantTri(b.f, Math.cos(t0) * 13, 19 + Math.sin(t0) * 13, 0.6, Math.cos(t1) * 13, 19 + Math.sin(t1) * 13, 0.6, 0, 19, 0.6, b.p.glow, 0.3, 0.72);
      }
      for (const a of [-8, -2.7, 2.7, 8]) b.cell.base.rect(b.f, a - 0.3, 6, a + 0.3, 32, 0.8, b.p.dark);
      for (const v of [12, 19, 26]) b.cell.base.rect(b.f, -13, v - 0.25, 13, v + 0.25, 0.8, b.p.dark);
      b.mass(0, 60, 10, { d: -6, dp: 34, v: 30, win: 'rect', row: 10, roof: 'irimoya' });
      for (const e of [-1, 1]) b.pagoda(e * 42, 15, 3, { d: 4, fh: 9, v: 0 });
    }),
  ],
  okujou: [
    R('裾の広がる放送塔', 124, (b) => {
      b.mass(0, 60, 14, { dp: 40, win: 'band', row: 4.7 });
      for (const [a, e] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
        b.truss([a * 20, 12, -20 + e * 18], [a * 8, 48, -20 + e * 7], 3.4, painted('#c9ccce'), 8);
        b.truss([a * 8, 48, -20 + e * 7], [a * 3, 96, -20 + e * 2.6], 2.2, painted('#c9ccce'), 12);
      }
      b.round(0, 13, 7, { d: -20, v: 52, rows: 1, n: 18, p: b.p.wallAlt });
      b.round(0, 8, 6, { d: -20, v: 80, rows: 1, n: 14, p: b.p.wallAlt });
      b.tube([0, 90, -20], [0, 126, -20], 1.4, painted('#c9502c'), 8, 0.3);
      b.beacon(0, 127, -20);
    }),
    R('段丘のアーチホテル', 66, (b) => {
      for (let i = 0; i < 6; i += 1) {
        b.mass(0, 104 - i * 13, 9.5, { d: -i * 7, dp: 30, v: i * 9.5, win: 'arch', row: 9.5, col: 6.5, crown: 'cornice' });
        for (let k = 0; k < 9 - i; k += 1) {
          const u = -(104 - i * 13) * 0.44 + k * 11;
          b.cell.base.lathe(b.x(u, -i * 7 - 2.5), b.z(u, -i * 7 - 2.5), [[2, i * 9.5 + 9.6], [2.6, i * 9.5 + 11], [1.4, i * 9.5 + 12.6], [0.1, i * 9.5 + 13.4]], 6, b.p.leaf);
        }
      }
      b.round(0, 7, 9, { d: -46, v: 57, cap: 'dome', rows: 1 });
    }),
  ],
  saisekiba: [
    R('砕石のジッグラト', 72, (b) => {
      const y = ziggurat(b, 4, 104, 14, b.p.wallAlt, 'louver');
      b.truss([-70, 2, 4], [-10, y - 4, -20], 5, b.p.accent);
      b.truss([66, 2, 2], [14, y - 14, -18], 4, b.p.rust);
      b.mass(0, 16, 16, { d: -38, dp: 16, v: y, win: 'louver', row: 8, roof: 'gable' });
      for (const u of [-34, 38]) b.cell.base.lathe(b.x(u, 14), b.z(u, 14), [[17, 0], [9, 9], [0.1, 17]], 12, paint('gravel', '#e3ded4'));
    }),
    R('尖り口の石鋸殿', 64, (b) => {
      b.arches(0, 78, 46, 3, { dp: 14, arch: 2, pier: 0.26, p: b.p.wallAlt });
      b.mass(0, 78, 8, { d: -6, dp: 50, v: 46, win: 'none', roof: 'steep', p: b.p.wallAlt });
      for (const e of [-1, 1]) b.mass(e * 48, 16, 38, { d: -2, dp: 30, win: 'slot', row: 9, roof: 'steep' });
      b.truss([-64, 30, 8], [64, 30, 8], 4, b.p.accent);
    }),
  ],
  chikurin: [
    R('九重の大寺', 110, (b) => {
      b.mass(0, 76, 12, { dp: 64, win: 'none', p: b.p.stone, taper: 0.1 });
      b.pagoda(0, 38, 9, { d: -14, v: 12, fh: 5.6, k: 0.9 });
      b.steps(0, 16, 12, { d: 4, run: 20 });
      for (const e of [-1, 1]) b.pagoda(e * 44, 17, 2, { d: -4, v: 6, fh: 7 });
    }),
    R('時計塔と橋の学城', 78, (b) => {
      b.mass(0, 96, 14, { dp: 50, win: 'none', p: b.p.stone, taper: 0.12 });
      b.mass(0, 20, 46, { d: -8, dp: 20, v: 14, win: 'rect', row: 9, col: 5, flush: true });
      b.clock(0, 50, 7, -7.6);
      b.pagoda(0, 20, 1, { d: -8, v: 60, fh: 5 });
      for (const e of [-1, 1]) {
        b.mass(e * 34, 28, 22, { d: -10, dp: 26, v: 14, win: 'rect', row: 7, col: 4, roof: 'irimoya' });
        b.beam([e * 10, 32, -18], [e * 22, 32, -18], 5, 5, b.p.beam);
      }
    }),
  ],
  tanada: [
    R('石垣の穀倉城', 82, (b) => {
      b.cliff(0, 104, 14, { dp: 74, p: paint('grass', '#a9b184') });
      castle(b, { v: 10, base: 18, w: 34, n: 4, d: -12 });
      for (const e of [-1, 1]) b.pagoda(e * 40, 16, 2, { d: -10, v: 14, fh: 7 });
      b.mass(0, 90, 9, { d: -4, dp: 50, v: 8, win: 'none', p: b.p.stone, taper: 0.1 });
    }),
    R('双子水車の修道院', 58, (b) => {
      b.mass(0, 88, 16, { dp: 46, win: 'none', p: b.p.stone, taper: 0.08 });
      b.mass(0, 56, 18, { d: -6, dp: 32, v: 16, win: 'rect', row: 9, col: 4.5, roof: 'irimoya' });
      b.pagoda(0, 15, 2, { d: -14, v: 42, fh: 6 });
      for (const e of [-1, 1]) {
        b.ring(e * 34, 16, 14, 1.8, { d: 6, depth: 5, p: b.p.beam, n: 30 });
        b.ring(e * 34, 16, 9, 0.8, { d: 5.6, depth: 4, p: b.p.beam, n: 24 });
        b.spokes(e * 34, 16, 14, 12, 0.4, { d: 4, p: b.p.beam });
        b.fall(e * 48, 5, 0, 30, { d: 5 });
      }
    }),
  ],
  misaki: [
    R('灯台の城', 100, (b) => {
      b.cliff(0, 84, 24, { dp: 64, p: paint('rock', '#8f979f') });
      b.mass(0, 52, 16, { d: -10, dp: 38, v: 22, win: 'rect', row: 8, col: 5, crown: 'crenel' });
      b.round(0, 8.5, 48, { d: -28, v: 34, flare: 0.3, p: b.p.wall, rows: 5 });
      b.round(0, 10, 2, { d: -28, v: 82, win: false, rows: 1 });
      b.cell.glow.lathe(b.x(0, -28), b.z(0, -28), [[5.4, 84], [5.4, 90]], 12, b.p.glow, true, 0, 0.82, 0.7);
      for (let i = 0; i < 12; i += 1) {
        const a = (i / 12) * Math.PI * 2;
        b.tube([Math.cos(a) * 5.8, 84, -28 + Math.sin(a) * 5.8], [Math.cos(a) * 5.8, 90, -28 + Math.sin(a) * 5.8], 0.25, b.p.dark, 4);
      }
      b.cell.base.lathe(b.x(0, -28), b.z(0, -28), [[7.4, 90], [5, 94], [0.1, 99]], 12, b.p.accent);
      for (const [u, r] of [[-26, 5], [26, 6]] as const) b.round(u, r, 26, { d: -12, v: 20, cap: 'cone' });
    }),
    R('鯨背の潜水艦ペン', 40, (b) => {
      b.arches(0, 108, 20, 5, { dp: 20, pier: 0.18, p: paint('concrete_worn', '#a9b0b6') });
      b.vault(0, 116, 20, 76, { d: -2, wall: 19, ribs: 9, glass: false, p: paint('concrete_worn', '#99a1a8') });
      b.hull(-21, 30, 5, 8, { d: 12, p: b.p.dark });
      b.mass(-21, 4, 7, { d: 9, dp: 3, v: 5, win: 'none', p: b.p.dark, crown: 'none' });
      b.mass(46, 12, 40, { d: -8, dp: 12, win: 'slot', row: 8, roof: 'top' });
    }),
  ],
  haieki: [
    R('大アーチの鉄骨駅', 58, (b) => {
      b.vault(0, 78, 46, 80, { wall: 8, ribs: 8 });
      for (const e of [-1, 1]) {
        b.mass(e * 48, 18, 40, { d: 4, dp: 24, win: 'arch', row: 10, col: 6, crown: 'cornice', roof: 'hip', roofPaint: SLATE });
        b.vault(e * 78, 40, 22, 60, { d: -4, wall: 6, ribs: 5 });
      }
      b.clock(0, 46, 5, 1);
    }),
    R('時計盤の給水塔城', 74, (b) => {
      b.mass(0, 30, 44, { dp: 30, win: 'arch', row: 11, col: 6, flush: true });
      b.clock(0, 36, 6.5, 0.6);
      b.round(0, 19, 18, { d: -15, v: 48, p: b.p.rust, cap: 'cone', capH: 14, win: false, rows: 3, n: 20 });
      b.cell.base.lathe(b.x(0, -15), b.z(0, -15), [[14, 43], [20, 48]], 20, b.p.dark);
      for (const e of [-1, 1]) b.mass(e * 32, 30, 18, { d: -3, dp: 26, win: 'arch', row: 9, col: 5, roof: 'gable', roofPaint: SLATE });
    }),
  ],
  kyokoku: [
    R('赤崖の宮殿橋', 78, (b) => {
      const red = paint('rock', '#dd8f66');
      b.cliff(-54, 50, 54, { dp: 60, p: red });
      b.cliff(54, 46, 62, { dp: 60, p: red });
      b.arches(0, 74, 44, 2, { dp: 14, pier: 0.2, open: true, d: -8 });
      b.mass(0, 78, 16, { d: -8, dp: 16, v: 44, win: 'arch', row: 8, col: 6, crown: 'crenel' });
      b.dome(0, 8, 60, { d: -16, drum: 0.5 });
      for (const e of [-1, 1]) b.round(e * 38, 6, 28, { d: -12, v: 46, cap: 'dome', rows: 3 });
    }),
    R('水道橋の要塞', 66, (b) => {
      for (const [v, h, n] of [[0, 28, 5], [29, 20, 7], [50, 9, 15]] as const) b.arches(0, 120, h, n, { v, dp: 9, pier: 0.28, open: true });
      b.fall(18, 9, 0, 56, { d: 1 });
      for (const e of [-1, 1]) b.mass(e * 64, 18, 62, { d: 4, dp: 20, win: 'slot', row: 9, crown: 'crenel' });
    }),
  ],
  kohan: [
    R('三連ドームの天文台', 62, (b) => {
      b.cliff(0, 110, 16, { dp: 64 });
      b.mass(0, 92, 14, { d: -8, dp: 40, v: 14, win: 'rect', row: 7, col: 5 });
      for (const [u, r, h] of [[-32, 10, 10], [0, 15, 14], [33, 11, 8]] as const) {
        b.round(u, r, h, { d: -26, v: 28, rows: 1, p: b.p.wallAlt, n: 20 });
        b.dome(u, r * 0.98, 28 + h, { d: -26, p: painted('#dfe3e6'), drum: 0.12 });
        b.beam([u - r * 0.15, 28 + h + r * 0.5, -26 + r * 0.9], [u - r * 0.5, 28 + h + r * 1.3, -26 + r * 0.9], r * 0.28, r * 0.28, b.p.dark);
      }
    }),
    R('滝崖の大山荘', 66, (b) => {
      b.cliff(0, 108, 26, { dp: 70 });
      b.mass(0, 76, 16, { d: -8, dp: 34, v: 24, win: 'rect', row: 5.4, col: 4.4, roof: 'gable', p: b.p.stone });
      b.mass(-26.4, 24, 24, { d: -2, dp: 26, v: 24, win: 'rect', row: 6, col: 4.5, roof: 'steep', p: b.p.wallAlt });
      b.mass(30, 20, 20, { d: -3, dp: 24, v: 24, win: 'rect', row: 6, col: 4.5, roof: 'steep', p: b.p.wallAlt });
      for (const u of [-10, 12]) b.mass(u, 4, 30, { d: -24, dp: 4, v: 30, win: 'none', p: b.p.stone });
      b.fall(8, 11, 0, 26, { d: 3 });
    }),
  ],
  kuko: [
    R('翼の冠のターミナル', 56, (b) => {
      b.mass(0, 120, 16, { dp: 46, win: 'band', row: 8 });
      for (let i = -2; i <= 2; i += 1) b.canopy(i * 27, 34, 22 + (2 - Math.abs(i)) * 5, 60, { d: 9, lift: 9, t: 1.2, p: painted('#dfe3e6') });
      for (let i = -5; i <= 5; i += 1) b.tube([i * 11, 0, 7], [i * 11 + 2, 24 + (5 - Math.abs(i)) * 1.6, 2], 0.7, painted('#dfe3e6'), 6);
      b.mass(0, 30, 24, { d: -18, dp: 20, v: 16, win: 'band', row: 6 });
    }),
    R('環状レーダーの管制城', 86, (b) => {
      b.mass(0, 50, 14, { dp: 34, win: 'band', row: 4.7 });
      b.round(0, 6.5, 50, { d: -16, v: 14, p: b.p.wall, flare: 0.25, rows: 4 });
      b.round(0, 15, 5, { d: -16, v: 62, rows: 1, n: 20, win: false, p: b.p.trim });
      b.round(0, 13, 6, { d: -16, v: 67, rows: 1, n: 20 });
      b.ring(0, 76, 11, 1.4, { d: -14, p: painted('#dfe3e6'), n: 32 });
      dish(b, 0, 76, 7.5, -16);
      b.beacon(0, 90, -14);
    }),
  ],
  onsengai: [
    R('千層の大旅館', 84, (b) => {
      let y = 0;
      for (let i = 0; i < 6; i += 1) {
        const w = 74 - i * 9;
        b.mass((i % 2 ? 3 : -3), w, 8.5, { d: -i * 4, dp: 42 - i * 3, v: y, win: 'rect', row: 8.5, col: 3.4, p: i % 2 ? b.p.wallAlt : b.p.wall, crown: 'none', roof: i === 5 ? 'irimoya' : 'none' });
        if (i < 5) b.canopy((i % 2 ? 3 : -3), w + 7, y + 8.4, 9, { d: -i * 4 + 4, lift: 1.4, t: 0.7, n: 8 });
        for (let k = 0; k < 8 - i; k += 1) {
          const u = -w * 0.42 + (k * w * 0.84) / Math.max(1, 7 - i);
          b.cell.glow.lathe(b.x(u, -i * 4 + 3), b.z(u, -i * 4 + 3), [[0.4, y + 5.4], [0.8, y + 6], [0.8, y + 7], [0.4, y + 7.6]], 6, tinted(b.p.glow, '#ff5a28', 0.35), true, 0, 0.75, 0.6);
        }
        y += 9.4;
      }
      for (const e of [-1, 1]) b.pagoda(e * 44, 16, 3, { d: -4, fh: 9 });
    }),
    R('湯気の大時計塔', 80, (b) => {
      b.mass(0, 60, 14, { dp: 40, win: 'rect', row: 7, col: 4, roof: 'irimoya' });
      b.mass(0, 17, 50, { d: -2, dp: 17, v: 10, win: 'rect', row: 10, col: 5, flush: true });
      b.clock(0, 51, 6.4, -1.5);
      b.pagoda(0, 18, 1, { d: -2, v: 60, fh: 5 });
      for (const [u, h] of [[-22, 44], [22, 38], [30, 48]] as const) b.stack(u, 2.2, h, { d: -24, p: b.p.rust });
      b.tube([-22, 30, -20], [22, 30, -20], 1.2, b.p.rust);
    }),
  ],
  z01: [
    R('停電した市庁の大塊', 78, (b) => {
      b.mass(0, 90, 22, { dp: 46, win: 'rect', row: 7, col: 5 });
      b.mass(-16, 42, 50, { d: -6, dp: 30, v: 22, win: 'rect', row: 6.5, col: 4.6, p: b.p.wallAlt });
      b.mass(24, 26, 26, { d: -4, dp: 28, v: 22, win: 'rect', row: 6.5, col: 4.6, roof: 'top' });
      for (const [u, h] of [[-32, 8], [-24, 5], [-14, 11], [-4, 6]] as const) b.mass(u, 7, h, { d: -6, dp: 4, v: 72, win: 'none', crown: 'none' });
      b.arches(0, 54, 15, 5, { d: 7, dp: 7, pier: 0.3, back: 2.7 });
      b.steps(0, 46, 6, { d: 8, run: 10 });
      b.truss([30, 48, -14], [30, 74, -14], 2.4, b.p.rust);
    }),
    R('王冠の裂けた円形交通殿', 52, (b) => {
      b.arena(0, 46, 3, 13, {
        gap: [0.56, 0.74], n: 24,
        crown: (on, i, top) => {
          if (i % 2 === 0) on.truss([0, top, -2], [0, top + 15 - (i % 4) * 2, -11], 2, b.p.rust, 5);
        },
      });
      b.beam([-62, 12, 10], [62, 12, 10], 9, 2.2, b.p.concrete);
      for (const u of [-50, -25, 25, 50]) b.mass(u, 4, 11, { d: 12, dp: 4, win: 'none', crown: 'none', p: b.p.concrete });
    }),
  ],
  z02: [
    R('焼けた円形競技場', 50, (b) => {
      b.arena(0, 50, 4, 11.5, {
        gap: [0.3, 0.46], n: 26, lit: true,
        crown: (on, i, top) => {
          if (i % 3 !== 0) return;
          on.tube([0, top - 1, -1.5], [0, top + 11, 0.5], 0.5, b.p.dark, 5);
          on.tube([0, top + 6, -0.4], [0, top, -4.5], 0.25, b.p.dark, 4);
        },
      });
    }),
    R('火災監視塔', 86, (b) => {
      b.mass(0, 46, 16, { dp: 34, win: 'arch', row: 8, col: 5, roof: 'hip' });
      b.mass(0, 14, 52, { d: -6, dp: 14, v: 16, win: 'slot', row: 9, col: 6, crown: 'crenel' });
      b.mass(0, 20, 9, { d: -3, dp: 20, v: 69, win: 'arch', row: 9, col: 5, roof: 'spire', rise: 16 });
      b.cell.glow.rect(b.f, -7, 71, 7, 76, -2.8, tinted(b.p.glow, '#ff5a18', 0.5), 0.6);
      b.truss([22, 16, -12], [22, 60, -12], 3.4, b.p.rust);
    }),
  ],
  z03: [
    R('転覆した船のドック殿', 64, (b) => {
      b.hull(4, 110, 34, 34, { v: 4, d: 2, tilt: 20 });
      for (const u of [-44, -18, 10, 40]) b.truss([u, 0, 6], [u, 48, 6], 3.2, b.p.rust);
      b.truss([-50, 50, 6], [48, 50, 6], 4, b.p.rust);
      b.mass(-58, 18, 58, { d: -6, dp: 24, win: 'louver', row: 9, p: b.p.wallAlt });
      b.round(18, 4, 18, { d: -16, v: 40, win: false, p: b.p.rust, rows: 2 });
    }),
    R('霧鐘の段状貨物城', 76, (b) => {
      const tint = ['#7d4a38', '#4c6470', '#8d8672', '#5d6b58', '#93702f'];
      for (let j = 0; j < 5; j += 1) {
        for (let i = 0; i < 7 - j; i += 1) {
          b.mass((i - (6 - j) / 2) * 14 + (j % 2 ? 2 : 0), 13.4, 9, { d: -j * 4, dp: 20, v: j * 9.1, win: 'none', crown: 'none', p: paint('corrugated', tint[(i * 3 + j * 2) % 5]!) });
        }
      }
      b.arches(0, 14, 18, 1, { v: 45, d: -18, dp: 12, open: true, p: b.p.concrete });
      b.cell.base.lathe(b.x(0, -24), b.z(0, -24), [[4, 49], [3.4, 51], [2.4, 56], [0.4, 58]], 12, painted('#8a6a34'));
      b.spire(0, 14, 63, { d: -18, dp: 12, rise: 14 });
    }),
  ],
  z04: [
    R('黒い尖塔の大聖堂', 112, (b) => {
      cathedral(b, { k: 1.06, spire: 50, p: tinted(b.p.wall, '#4a4a50', 0.45), roof: paint('roof_slate', '#5a5d66') });
      for (const e of [-1, 1]) b.round(e * 36, 5, 46, { d: -44, cap: 'cone', capH: 24, capPaint: paint('roof_slate', '#5a5d66'), n: 8 });
    }),
    R('銅ドームと雷の観測城', 84, (b) => {
      b.cliff(0, 86, 14, { dp: 60, p: paint('rock', '#7d7d80') });
      b.mass(0, 62, 22, { d: -8, dp: 40, v: 12, win: 'pointed', row: 11, col: 6, crown: 'crenel' });
      b.round(0, 15, 12, { d: -28, v: 34, rows: 1, n: 16 });
      b.dome(0, 14.6, 46, { d: -28, p: COPPER, drum: 0.1 });
      for (const e of [-1, 1]) {
        b.round(e * 27, 4, 34, { d: -14, v: 26, rows: 3, n: 8 });
        for (let i = 0; i < 6; i += 1) b.cell.base.lathe(b.x(e * 27, -14), b.z(e * 27, -14), [[1.2, 60 + i * 3], [3.2 - i * 0.2, 60.8 + i * 3], [1.2, 61.6 + i * 3]], 10, COPPER);
        b.cell.glow.lathe(b.x(e * 27, -14), b.z(e * 27, -14), [[0.1, 78], [1.8, 79.8], [0.1, 81.6]], 10, tinted(b.p.glow, '#9fd8ff', 0.95), true, 0, 0.8);
      }
    }),
  ],
  z05: [
    R('赤熱した立坑の城', 92, (b) => {
      b.cliff(0, 88, 16, { dp: 60 });
      b.mass(0, 44, 30, { d: -8, dp: 34, v: 14, win: 'slot', row: 10, col: 7, crown: 'crenel', flush: true });
      for (const [a, e] of [[-14, 0], [14, 0], [-14, -24], [14, -24]] as const) b.truss([a, 42, e - 6], [a * 0.5, 84, e * 0.5 - 12], 3, b.p.rust, 10);
      for (const e of [-1, 1]) {
        b.ring(e * 5, 84, 6, 1, { d: -8, p: b.p.rust, n: 20 });
        b.spokes(e * 5, 84, 6, 8, 0.25, { d: -8.5, p: b.p.rust });
      }
      b.truss([6, 78, -8], [56, 4, 6], 3.4, b.p.rust);
      b.fall(-26, 6, 0, 30, { d: 0, lava: true });
      b.cell.glow.rect(b.f, -6, 18, 6, 40, -7.8, tinted(b.p.glow, '#ff4a10', 0.7), 0.72, 0.3);
    }),
    R('舟形の黒曜精錬殿', 62, (b) => {
      b.hull(0, 112, 30, 44, { d: 2, p: paint('stone_block', '#4a4446') });
      b.mass(0, 50, 16, { d: -10, dp: 24, v: 30, win: 'slot', row: 8, col: 5, crown: 'crenel' });
      for (const u of [-34, -18, 18, 34]) b.stack(u, 3.2, 34, { d: -20, v: 28, p: b.p.rust });
      b.fall(0, 10, 0, 24, { d: 4, lava: true });
    }),
  ],
  z06: [
    R('白い鎖の冷蔵塔', 86, (b) => {
      const white = paint('corrugated', '#dfe7ec');
      b.mass(0, 76, 14, { dp: 44, win: 'louver', row: 14, col: 8 });
      b.mass(0, 34, 62, { d: -6, dp: 30, v: 14, win: 'louver', row: 12, col: 8, p: white });
      for (const e of [-1, 1]) {
        b.mass(e * 24, 12, 48, { d: -10, dp: 20, v: 14, win: 'none', p: white });
        for (let i = 0; i < 12; i += 1) b.ring(e * (16 + i * 2.6), 70 - i * 5, 1.5, 0.7, { d: i % 2 ? 0 : 0.6, p: b.p.steel, n: 10 });
      }
      for (let i = 0; i < 4; i += 1) b.round(-10 + i * 6.6, 2.6, 5, { d: -20, v: 76, win: false, rows: 1, p: b.p.steel });
      b.beacon(0, 84, -10);
    }),
    R('長い曲面の加工殿', 44, (b) => {
      b.vault(0, 62, 30, 90, { d: 0, wall: 12, ribs: 9, p: paint('corrugated', '#d3dde4') });
      for (const e of [-1, 1]) {
        b.vault(e * 54, 42, 18, 80, { d: -8, wall: 10, ribs: 8, p: paint('corrugated', '#c8d2d9') });
      }
      b.stack(80, 3, 50, { d: -20, bands: '#8f1f1f' });
    }),
  ],
  z07: [
    R('三塔の検疫関門', 70, (b) => {
      for (const [u, h] of [[-42, 50], [0, 66], [42, 50]] as const) {
        b.mass(u, 16, h, { dp: 20, win: 'band', row: 7 });
        b.round(u, 9, 4, { d: -10, v: h, win: false, rows: 1, p: b.p.wallAlt, n: 10 });
      }
      for (const e of [-1, 1]) {
        b.mass(e * 21, 28, 9, { d: -4, dp: 12, v: 26, win: 'band', row: 9, p: b.p.wallAlt });
        b.arches(e * 21, 28, 26, 1, { d: -4, dp: 12, open: true, pier: 0.12 });
        b.cell.glow.rect(b.f, e * 21 - 8, 29, e * 21 + 8, 31, -3.4, tinted(b.p.glow, '#ff3a20', 0.9), 0.6);
      }
      b.beacon(0, 72, -8);
    }),
    R('白い楔形の病院塔', 76, (b) => {
      const white = paint('concrete', '#dcdfda');
      for (let i = 0; i < 7; i += 1) b.mass(-i * 4, 88 - i * 9, 9, { d: -i * 2.4, dp: 30 - i * 1.6, v: i * 9, win: 'band', row: 4.5, p: white });
      // 病院のしるし。赤い十字は使い道が法で限られるので、緑にする
      const sign = tinted(b.p.glow, '#1f9a5c', 0.95);
      b.mass(19, 17, 17, { d: 0.2, dp: 6, v: 10, win: 'none', crown: 'none', p: white });
      b.cell.glow.rect(b.f, 17, 12, 21, 25, 0.5, sign, 0.7);
      b.cell.glow.rect(b.f, 12.5, 16.5, 25.5, 20.5, 0.52, sign, 0.7);
      b.mass(-28, 12, 12, { d: -16, dp: 12, v: 63, win: 'louver', row: 6, roof: 'top' });
    }),
  ],
  z08: [
    R('二層の円環バザール', 48, (b) => {
      b.arena(0, 46, 2, 17, { n: 20, lit: true });
      b.round(0, 30, 10, { d: -46, v: 32, n: 24, rows: 1 });
      b.dome(0, 29, 42, { d: -46, p: COPPER, drum: 0.08 });
      for (const e of [-1, 1]) b.round(e * 46, 6, 48, { d: -24, cap: 'dome', capPaint: COPPER, rows: 4 });
    }),
    R('青緑ガラスの大駅', 54, (b) => {
      b.vault(0, 84, 44, 70, { wall: 8, ribs: 7, p: { ...COPPER } });
      for (const e of [-1, 1]) b.mass(e * 50, 15, 46, { d: 4, dp: 20, win: 'arch', row: 11, col: 6, roof: 'spire', rise: 16, roofPaint: COPPER });
      b.clock(0, 50, 5, 1.4);
    }),
  ],
  z09: [
    R('大観覧輪の城', 96, (b) => {
      const red = painted('#a63d31');
      const teal = painted('#4f8f8a');
      b.mass(0, 72, 14, { dp: 34, win: 'arch', row: 14, col: 7, crown: 'crenel', p: b.p.wall });
      for (const r of [34, 30]) b.ring(0, 54, r, 1, { d: -6, depth: 1, p: red, n: 40 });
      b.spokes(0, 54, 34, 20, 0.25, { d: -6.5, p: b.p.steel });
      for (let i = 0; i < 20; i += 1) {
        const a = (i / 20) * Math.PI * 2 + 0.1;
        const u = Math.cos(a) * 36;
        const v = 54 + Math.sin(a) * 36;
        b.mass(u, 3.6, 3.4, { d: -4.6, dp: 3.6, v: v - 3.6, win: 'none', crown: 'none', p: i % 2 ? red : teal });
      }
      for (const e of [-1, 1]) {
        b.truss([e * 22, 12, 0], [0, 54, -5], 2.4, b.p.steel);
        b.truss([e * 22, 12, -14], [0, 54, -9], 2.4, b.p.steel);
        b.round(e * 38, 6, 30, { d: -4, cap: 'cone', capH: 18, capPaint: e > 0 ? red : teal, n: 12 });
      }
    }),
    R('ガラス尖塔の鏡宮', 78, (b) => {
      b.mass(0, 70, 16, { dp: 40, win: 'arch', row: 8, col: 5, p: b.p.wallAlt });
      for (const [u, r, h, d] of [[0, 10, 72, -20], [-22, 7, 50, -14], [22, 7, 56, -16], [-34, 5, 34, -6], [34, 5, 38, -8]] as const) b.shard(u, r, h, { d, glass: true, n: 6, waist: 0.55, v: 6 });
    }),
  ],
  z10: [
    R('溶岩を流す円環の司令城', 70, (b) => {
      b.cliff(0, 110, 20, { dp: 74 });
      b.arena(0, 36, 2, 15, { d: -42, v: 18, n: 18, lit: true });
      b.round(0, 14, 30, { d: -42, v: 30, n: 10, cap: 'crenel', rows: 3 });
      for (const u of [-30, -10, 14, 34]) b.fall(u, 5, 0, 26, { d: 2, lava: true });
      for (const e of [-1, 1]) b.round(e * 42, 6, 34, { d: -24, v: 18, cap: 'cone', capH: 20, n: 8 });
    }),
    R('地熱の針塔', 112, (b) => {
      b.cliff(0, 64, 22, { dp: 50 });
      b.round(0, 11, 62, { d: -26, v: 20, flare: 0.5, n: 10, p: b.p.wall, rows: 6 });
      b.cell.base.lathe(b.x(0, -26), b.z(0, -26), [[14, 82], [10, 86], [3, 100], [0.1, 118]], 10, b.p.dark, false);
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        b.tube([Math.cos(a) * 13, 80, -26 + Math.sin(a) * 13], [Math.cos(a) * 18, 98, -26 + Math.sin(a) * 18], 1.3, b.p.dark, 5, 0.1);
      }
      b.fall(0, 5, 20, 70, { d: -12, lava: true });
      b.fall(0, 8, 0, 21, { d: 2, lava: true });
    }),
  ],
  renshujo: [
    R('レーダードームの指揮館', 64, (b) => {
      b.cliff(0, 108, 20, { dp: 66 });
      b.mass(0, 78, 16, { d: -8, dp: 38, v: 18, win: 'band', row: 5.4 });
      b.mass(-16, 34, 12, { d: -12, dp: 24, v: 34, win: 'band', row: 6, p: b.p.wallAlt });
      radome(b, 20, 34, 11, -24);
      radome(b, -18, 46, 7, -24);
      b.truss([40, 34, -18], [40, 62, -18], 2.6);
      b.beacon(40, 64, -18);
    }),
    R('橋で結ぶ双子の標的塔', 72, (b) => {
      for (const e of [-1, 1]) {
        b.mass(e * 26, 20, 62, { dp: 22, win: 'slot', row: 8, col: 5 });
        b.ring(e * 26, 44, 6, 1.2, { d: 1, p: painted('#c8452c'), n: 24 });
        b.ring(e * 26, 44, 2.4, 1.2, { d: 1, p: painted('#c8452c'), n: 16 });
        b.mass(e * 26, 14, 8, { d: -4, dp: 14, v: 62, win: 'band', row: 8, p: b.p.wallAlt });
      }
      for (const v of [22, 50]) {
        b.truss([-16, v, -10], [16, v, -10], 5, b.p.steel);
        b.beam([-16, v - 2.8, -10], [16, v - 2.8, -10], 6, 0.8, b.p.concrete);
      }
      b.mass(0, 96, 10, { d: 6, dp: 34, win: 'louver', row: 10, col: 8 });
    }),
  ],
};

/** 生成ステージと、表に無いステージの分。様式の近い面から借りる */
export const LANDMARKS_BY_STYLE = {
  industrial: 'souko', concrete: 'kouwan', brick: 'haieki', european: 'takadai', japanese: 'chikurin',
  desert: 'sakyuu', alpine: 'kohan', ruin: 'z01', infernal: 'z10',
} as const;


