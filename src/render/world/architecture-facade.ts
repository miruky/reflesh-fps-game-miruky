import type { Rect } from './architecture-boxes';
import { ivyOn } from './architecture-foliage';
import type { Cell, Ground, Kit, WindowKind } from './architecture-kit';
import { Face, hash3, shade, tinted, type Frame, type MeshSink, type Paint } from './architecture-mesh';

/** 当たり判定の面から外へ出してよい量。頭より上だけは庇や看板をもっと出す */
export const OUT = 0.115;
/** 足元からこの高さより上なら、歩く人にも弾の読みにも障らない */
export const HEAD = 2.6;

const FR = Face.Front | Face.Left | Face.Right;
const FTB = Face.Front | Face.Top | Face.Bottom;

export interface WallInfo {
  readonly f: Frame;
  readonly rect: Rect;
  /** 隠れた所も含めた面の全体。角かどうかの判断に使う */
  readonly full: Rect;
  /** 壁の上に屋根が載っているか */
  readonly roofed: boolean;
  /** 上面に人が立てるか */
  readonly reachable: boolean;
  /** 棟ごとの乱数の種 */
  readonly seed: number;
  /** 棟の色。0=wall, 1=wallAlt */
  readonly skin: Paint;
  /** 細部を省く(遠景の建物) */
  readonly far?: boolean;
}

/** 高さごとに材質と陰を変えながら壁の皮を張る */
class Skin {
  constructor(
    private readonly c: Cell,
    private readonly f: Frame,
    private readonly upper: Paint,
    private readonly lower: Paint,
    private readonly split: number,
    private readonly v0: number,
    private readonly v1: number,
    private readonly roofed: boolean,
  ) {}

  ao(v: number): number {
    const foot = Math.min(1, 0.5 + 0.5 * Math.min(1, (v - this.v0) / 0.9));
    const head = this.roofed ? Math.min(1, 0.66 + 0.34 * Math.min(1, (this.v1 - v) / 0.9)) : 1;
    return foot * head;
  }

  paint(v: number): Paint {
    return v < this.split ? this.lower : this.upper;
  }

  fill(u0: number, v0: number, u1: number, v1: number): void {
    if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3) return;
    let lo = v0;
    for (const cut of [this.v0 + 0.9, this.split, this.v1 - 0.9, v1]) {
      const hi = Math.min(cut, v1);
      if (hi - lo < 0.02 && hi < v1) continue;
      if (hi <= lo) continue;
      const mid = (lo + hi) / 2;
      this.c.base.rect(this.f, u0, lo, u1, hi, 0, this.paint(mid), this.ao(lo), this.ao(hi));
      lo = hi;
      if (lo >= v1) break;
    }
  }
}

interface Hole {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  kind: WindowKind | Ground;
  arch: 0 | 1 | 2;
  /** 開口の左右に残る壁の幅 */
  side?: number;
}

/** アーチの内側の高さ。x は中心からの比(-1..1)、w は開口の幅 */
function archRise(arch: 0 | 1 | 2, x: number, w: number): number {
  const a = Math.abs(x);
  if (arch === 1) return (w / 2) * Math.sqrt(Math.max(0, 1 - a * a));
  if (arch === 2) return Math.sqrt(Math.max(0, w * w - (w / 2 + (a * w) / 2) ** 2));
  return 0;
}

const archTop = (arch: 0 | 1 | 2, w: number): number => archRise(arch, 0, w);

/** アーチの縁に沿う帯。迫石や水切りに使う */
export function archBand(
  s: MeshSink, f: Frame, uc: number, spring: number, w: number, arch: 1 | 2,
  width: number, d0: number, d1: number, p: Paint, n = 10,
): void {
  const pt = (x: number, extra: number): [number, number] => {
    const inner = archRise(arch, x, w);
    // 外側の縁は、内側の点を中心から押し出して作る
    const u = (x * w) / 2;
    const len = Math.hypot(u, inner + 0.001) || 1;
    return [uc + u + (u / len) * extra, spring + inner + (inner / len) * extra];
  };
  for (let i = 0; i < n; i += 1) {
    const x0 = -Math.cos((i / n) * Math.PI);
    const x1 = -Math.cos(((i + 1) / n) * Math.PI);
    const [a0, b0] = pt(x0, 0);
    const [a1, b1] = pt(x1, 0);
    const [c0, e0] = pt(x0, width);
    const [c1, e1] = pt(x1, width);
    s.slant(f, a0, b0, d1, a1, b1, d1, c1, e1, d1, c0, e0, d1, p);
    s.slant(f, c0, e0, d1, c1, e1, d1, c1, e1, d0, c0, e0, d0, p, 1);
    s.slant(f, a0, b0, d0, a1, b1, d0, a1, b1, d1, a0, b0, d1, p, 0.7);
  }
}

/** 開口1つ。穴の周りの見込みと、奥の窓や扉。壁の皮は呼ぶ側が穴を空けて張ってある */
function cutHole(c: Cell, kit: Kit, h: Hole, w: WallInfo, r: number, ao: number, wallPaint: Paint, economy = false): void {
  const { f } = w;
  const { base, detail } = c;
  const { paints } = kit;
  const W = h.u1 - h.u0;
  const uc = (h.u0 + h.u1) / 2;
  const door = h.kind === 'door' || h.kind === 'shutter' || h.kind === 'vent' || h.kind === 'blank';
  const revealPaint = kit.style === 'japanese' || kit.style === 'alpine' ? paints.beam : shade(wallPaint, 0.86);
  const top = archTop(h.arch, W);
  const spring = h.v1 - top;
  // 見込み
  base.side(f, h.u0, h.v0, spring, -r, 0, revealPaint, true, ao * 0.5, ao * 0.9);
  base.side(f, h.u1, h.v0, spring, -r, 0, revealPaint, false, ao * 0.5, ao * 0.9);
  base.flat(f, h.u0, -r, h.u1, 0, h.v0, revealPaint, true, ao * 0.6, ao);
  if (h.arch === 0) {
    base.flat(f, h.u0, -r, h.u1, 0, h.v1, revealPaint, false, ao * 0.35, ao * 0.6);
  } else {
    const n = w.far ? 6 : 10;
    for (let i = 0; i < n; i += 1) {
      const x0 = -Math.cos((i / n) * Math.PI);
      const x1 = -Math.cos(((i + 1) / n) * Math.PI);
      const a0 = uc + (x0 * W) / 2;
      const a1 = uc + (x1 * W) / 2;
      const b0 = spring + archRise(h.arch, x0, W);
      const b1 = spring + archRise(h.arch, x1, W);
      base.slant(f, a0, b0, 0, a1, b1, 0, a1, h.v1, 0, a0, h.v1, 0, wallPaint, ao);
      base.slant(f, a0, b0, -r, a1, b1, -r, a1, b1, 0, a0, b0, 0, revealPaint, ao * 0.45, ao * 0.8);
    }
  }
  if (door) return;
  // ガラスは奥に1枚。アーチの外側は壁の皮が隠す
  const roll = hash3(f.x + f.ux * uc + w.seed, h.v0, f.z + f.uz * uc);
  const lit = roll < kit.lit;
  const broken = h.kind === 'broken' && roll > 0.45;
  const glass = broken ? shade(paints.pane, 0.22) : lit ? paints.paneLit : shade(paints.pane, 0.75 + roll * 0.4);
  c.glass.rect(f, h.u0, h.v0, h.u1, h.v1, -r, glass, 1);
  if (w.far) return;
  const fp = paints.frame;
  if (economy) {
    // 見上げるだけの高い階は、枠と桟を平らな帯で済ませる
    const k = 0.06;
    detail.rect(f, uc - k / 2, h.v0, uc + k / 2, h.v1, -r + 0.03, fp, ao);
    detail.rect(f, h.u0, h.v0 + (h.v1 - h.v0) * 0.55, h.u1, h.v0 + (h.v1 - h.v0) * 0.55 + k, -r + 0.03, fp, ao);
    detail.box(f, h.u0 - 0.1, h.v0 - 0.14, 0, h.u1 + 0.1, h.v0, 0.09, kit.timber ? paints.beam : paints.trim, FTB, ao);
    detail.box(f, h.u0 - 0.1, h.v1, 0, h.u1 + 0.1, h.v1 + 0.16, 0.09, kit.timber ? paints.beam : paints.trim, FTB, ao);
    return;
  }
  const t = 0.055;
  const d0 = -r;
  const d1 = -r + 0.06;
  // 外枠
  detail.box(f, h.u0, h.v0, d0, h.u0 + t, spring, d1, fp, Face.Front | Face.Right, ao);
  detail.box(f, h.u1 - t, h.v0, d0, h.u1, spring, d1, fp, Face.Front | Face.Left, ao);
  detail.box(f, h.u0 + t, h.v0, d0, h.u1 - t, h.v0 + t, d1, fp, Face.Front | Face.Top, ao);
  if (h.arch === 0) detail.box(f, h.u0 + t, h.v1 - t, d0, h.u1 - t, h.v1, d1, fp, Face.Front | Face.Bottom, ao);
  const vbar = (u: number, v0: number, v1: number, s = t * 0.8): void =>
    detail.box(f, u - s / 2, v0, d0, u + s / 2, v1, d1 - 0.01, fp, FR, ao);
  const hbar = (v: number, u0 = h.u0, u1 = h.u1, s = t * 0.8): void =>
    detail.box(f, u0, v - s / 2, d0, u1, v + s / 2, d1 - 0.015, fp, FTB, ao);
  const sill = (out: number, height: number, p: Paint, over = 0.1): void =>
    detail.bevelBox(f, h.u0 - over, h.v0 - height, 0, h.u1 + over, h.v0 + 0.015, out, 0.015, p, Face.Wall, ao, 1);
  const H = h.v1 - h.v0;
  switch (h.kind) {
    case 'grid': {
      const n = Math.max(2, Math.round(W / 0.72));
      for (let i = 1; i < n; i += 1) vbar(h.u0 + (W * i) / n, h.v0, h.v1);
      const m = Math.max(2, Math.round(H / 0.62));
      for (let i = 1; i < m; i += 1) hbar(h.v0 + (H * i) / m);
      sill(0.07, 0.09, paints.steel, 0.06);
      detail.box(f, h.u0 - 0.08, h.v1, 0, h.u1 + 0.08, h.v1 + 0.1, 0.06, paints.steel, Face.Wall, ao);
      break;
    }
    case 'deep':
      vbar(uc, h.v0, h.v1, 0.07);
      hbar(h.v0 + H * 0.28);
      detail.bevelBox(f, h.u0 - 0.16, h.v1, 0, h.u1 + 0.16, h.v1 + 0.2, OUT, 0.02, paints.trim, Face.Wall, ao, 1);
      sill(OUT, 0.16, paints.trim, 0.16);
      detail.box(f, h.u0 - 0.16, h.v0, 0, h.u0, h.v1, 0.07, paints.trim, FR, ao);
      detail.box(f, h.u1, h.v0, 0, h.u1 + 0.16, h.v1, 0.07, paints.trim, FR, ao);
      break;
    case 'sash':
    case 'window':
    case 'timber': {
      vbar(uc, h.v0, h.v1);
      hbar(h.v0 + H * 0.5);
      sill(0.1, 0.1, paints.trim, 0.1);
      detail.bevelBox(f, h.u0 - 0.12, h.v1, 0, h.u1 + 0.12, h.v1 + 0.16, 0.09, 0.015, paints.trim, Face.Wall, ao, 1);
      const sw = W * 0.46;
      if ((kit.timber || roll > 0.4) && (h.side ?? 9) > sw + 0.05) {
        // 開いた鎧戸
        const sp = tinted(kit.timber ? paints.beam : paints.accent, '#3a3a38', 0.45);
        for (const [a, b] of [[h.u0 - sw - 0.02, h.u0 - 0.02], [h.u1 + 0.02, h.u1 + sw + 0.02]] as const) {
          detail.box(f, a, h.v0 - 0.02, 0, b, h.v1 + 0.02, 0.05, sp, Face.Wall, ao);
          const k = Math.max(3, Math.round(H / 0.24));
          for (let i = 0; i < k; i += 1) {
            const v = h.v0 + 0.08 + ((H - 0.16) * i) / k;
            detail.slant(f, a + 0.06, v, 0.072, b - 0.06, v, 0.072, b - 0.06, v + ((H - 0.16) / k) * 0.8, 0.052, a + 0.06, v + ((H - 0.16) / k) * 0.8, 0.052, sp, ao * 0.85, ao);
          }
        }
      }
      break;
    }
    case 'round':
    case 'pointed': {
      vbar(uc, h.v0, h.v1 - 0.02, 0.07);
      hbar(spring);
      hbar(h.v0 + (spring - h.v0) * 0.5);
      const lower = h.v0 + (spring - h.v0) * 0.5;
      if (W > 1.4) {
        vbar(h.u0 + W * 0.25, lower, spring);
        vbar(h.u0 + W * 0.75, lower, spring);
      }
      archBand(detail, f, uc, spring, W, h.arch === 2 ? 2 : 1, 0.17, 0, 0.07, paints.trim);
      detail.box(f, h.u0 - 0.17, h.v0, 0, h.u0, spring, 0.06, paints.trim, FR, ao);
      detail.box(f, h.u1, h.v0, 0, h.u1 + 0.17, spring, 0.06, paints.trim, FR, ao);
      // 要石
      detail.bevelBox(f, uc - 0.1, h.v1 - 0.04, 0, uc + 0.1, h.v1 + 0.26, 0.1, 0.015, paints.trim, Face.Wall, ao, 1);
      sill(0.11, 0.14, paints.trim, 0.18);
      break;
    }
    case 'lattice':
    case 'shop': {
      const n = Math.max(4, Math.round(W / 0.17));
      for (let i = 1; i < n; i += 1) vbar(h.u0 + (W * i) / n, h.v0, h.v1, 0.035);
      hbar(h.v0 + H * 0.34, h.u0, h.u1, 0.05);
      hbar(h.v0 + H * 0.72, h.u0, h.u1, 0.05);
      detail.bevelBox(f, h.u0 - 0.12, h.v0 - 0.13, 0, h.u1 + 0.12, h.v0, 0.1, 0.015, paints.beam, Face.Wall, ao, 1);
      detail.bevelBox(f, h.u0 - 0.12, h.v1, 0, h.u1 + 0.12, h.v1 + 0.15, 0.09, 0.015, paints.beam, Face.Wall, ao, 1);
      break;
    }
    case 'slot':
      vbar(uc, h.v0, h.v1, 0.05);
      sill(0.09, 0.14, paints.trim, 0.12);
      detail.bevelBox(f, h.u0 - 0.22, h.v1, 0, h.u1 + 0.22, h.v1 + 0.22, 0.1, 0.02, kit.style === 'desert' ? paints.beam : paints.trim, Face.Wall, ao, 1);
      break;
    case 'broken': {
      const keep = roll * 7;
      if (keep % 1 < 0.6) vbar(uc, h.v0, h.v0 + H * (0.5 + (keep % 0.5)));
      if (keep % 1 > 0.35) hbar(h.v0 + H * 0.45, h.u0, h.u0 + W * 0.6);
      if (roll > 0.72) {
        // 打ち付けた板
        for (let i = 0; i < 3; i += 1) {
          const tilt = (hash3(uc, h.v0 + i, roll) - 0.5) * 0.24;
          const v = h.v0 + H * (0.2 + i * 0.29);
          detail.slant(f, h.u0 - 0.16, v - tilt, 0.055, h.u1 + 0.16, v + tilt, 0.055, h.u1 + 0.16, v + tilt + 0.24, 0.055, h.u0 - 0.16, v - tilt + 0.24, 0.055, paints.wood, ao * 0.9);
          detail.slant(f, h.u0 - 0.16, v - tilt + 0.24, 0.055, h.u1 + 0.16, v + tilt + 0.24, 0.055, h.u1 + 0.16, v + tilt + 0.24, 0, h.u0 - 0.16, v - tilt + 0.24, 0, paints.wood, 1);
          detail.slant(f, h.u0 - 0.16, v - tilt, 0, h.u1 + 0.16, v + tilt, 0, h.u1 + 0.16, v + tilt, 0.055, h.u0 - 0.16, v - tilt, 0.055, paints.wood, 0.5);
        }
      }
      sill(0.1, 0.13, paints.trim, 0.1);
      detail.box(f, h.u0 - 0.1, h.v1, 0, h.u1 + 0.1, h.v1 + 0.18, 0.08, paints.trim, Face.Wall, ao);
      break;
    }
    default:
      break;
  }
}

/** 1階の扉、シャッター、換気口など。穴の奥に入れる物 */
function fillGround(c: Cell, kit: Kit, h: Hole, w: WallInfo, r: number, ao: number): void {
  const { f } = w;
  const { base, detail } = c;
  const { paints } = kit;
  const W = h.u1 - h.u0;
  const H = h.v1 - h.v0;
  const uc = (h.u0 + h.u1) / 2;
  const roll = hash3(f.x + f.ux * uc, h.v0 + 3, f.z + f.uz * uc + w.seed);
  if (h.kind === 'shutter') {
    const sp = roll > 0.6 ? tinted(paints.accent, '#6a6a66', 0.35) : roll > 0.3 ? paints.steel : tinted(paints.steel, '#4f5a60', 0.5);
    const slats = Math.max(4, Math.round(H / 0.3));
    for (let i = 0; i < slats; i += 1) {
      const a = h.v0 + (H * i) / slats;
      const b = h.v0 + (H * (i + 1)) / slats;
      const k = ao * (0.55 + 0.45 * (i / slats));
      // 1枚ごとに下端が手前へ出る折り目
      base.slant(f, h.u0, a, -r + 0.045, h.u1, a, -r + 0.045, h.u1, b, -r, h.u0, b, -r, sp, k, k * 0.86);
      if (i > 0) base.flat(f, h.u0, -r, h.u1, -r + 0.045, a, sp, false, k * 0.5);
    }
    detail.bevelBox(f, h.u0 - 0.2, h.v1, 0, h.u1 + 0.2, h.v1 + 0.42, OUT - 0.01, 0.03, paints.steel, Face.Wall, ao, 1);
    for (const u of [h.u0 - 0.14, h.u1]) detail.bevelBox(f, u, h.v0, 0, u + 0.14, h.v1, 0.08, 0.015, paints.steel, FR, ao);
    // 当て防止の柱。黄と黒の縞
    for (const u of [h.u0 - 0.34, h.u1 + 0.16]) {
      for (let i = 0; i < 4; i += 1) {
        detail.box(f, u, h.v0 + i * 0.26, 0, u + 0.18, h.v0 + (i + 1) * 0.26, 0.11, i % 2 ? paints.dark : tinted(paints.accent, '#d8a21c', 0.85), Face.Wall, ao);
      }
    }
    detail.box(f, uc - W * 0.2, h.v0 + 0.06, -r + 0.04, uc + W * 0.2, h.v0 + 0.13, -r + 0.09, paints.dark, Face.Wall, ao);
    return;
  }
  if (h.kind === 'door') {
    const dp = kit.timber || kit.style === 'european' || kit.style === 'desert' ? shade(paints.wood, 0.8) : tinted(paints.accent, '#58605f', 0.6);
    base.rect(f, h.u0, h.v0, h.u1, h.v1, -r, dp, ao * 0.6, ao * 0.85);
    const t = 0.07;
    detail.box(f, h.u0 - t, h.v0, 0, h.u0, h.v1, 0.06, paints.trim, FR, ao);
    detail.box(f, h.u1, h.v0, 0, h.u1 + t, h.v1, 0.06, paints.trim, FR, ao);
    detail.bevelBox(f, h.u0 - 0.2, h.v1, 0, h.u1 + 0.2, h.v1 + 0.16, 0.1, 0.015, paints.trim, Face.Wall, ao, 1);
    // 鏡板
    for (const [a, b] of [[0.08, 0.42], [0.5, 0.92]] as const) {
      detail.bevelBox(f, h.u0 + 0.13, h.v0 + H * a, -r, h.u1 - 0.13, h.v0 + H * b, -r + 0.03, 0.02, shade(dp, 1.08), Face.Wall, ao);
    }
    detail.box(f, h.u1 - 0.17, h.v0 + 1.0, -r, h.u1 - 0.12, h.v0 + 1.16, -r + 0.08, paints.steel, Face.Wall, ao);
    if (H > 2) lamp(c, kit, f, uc, h.v1 + 0.5, roll);
    return;
  }
  if (h.kind === 'vent') {
    base.rect(f, h.u0, h.v0, h.u1, h.v1, -r, shade(paints.dark, 0.5), ao * 0.6);
    const n = Math.max(3, Math.round(H / 0.16));
    for (let i = 0; i < n; i += 1) {
      const v = h.v0 + (H * i) / n;
      detail.slant(f, h.u0, v, -0.01, h.u1, v, -0.01, h.u1, v + (H / n) * 0.85, -r + 0.02, h.u0, v + (H / n) * 0.85, -r + 0.02, paints.steel, ao, ao * 0.6);
    }
    detail.box(f, h.u0 - 0.06, h.v0 - 0.06, 0, h.u1 + 0.06, h.v0, 0.05, paints.steel, Face.Wall, ao);
    detail.box(f, h.u0 - 0.06, h.v1, 0, h.u1 + 0.06, h.v1 + 0.06, 0.05, paints.steel, Face.Wall, ao);
    detail.box(f, h.u0 - 0.06, h.v0, 0, h.u0, h.v1, 0.05, paints.steel, FR, ao);
    detail.box(f, h.u1, h.v0, 0, h.u1 + 0.06, h.v1, 0.05, paints.steel, FR, ao);
    return;
  }
  // 盲アーチ、塗り込めた開口
  base.rect(f, h.u0, h.v0, h.u1, h.v1, -r, shade(kit.style === 'desert' ? paints.wallAlt : paints.trim, 0.8), ao * 0.55, ao * 0.9);
}

const LAMP_MIN = 2.4;

/** 壁付けの灯り。笠と腕と、光る面 */
export function lamp(c: Cell, kit: Kit, f: Frame, u: number, v: number, roll: number): void {
  // 小さな小屋では軒が低い。頭の高さに張り出すくらいなら付けない
  if (v < LAMP_MIN) return;
  const { detail, glow } = c;
  const { dark } = kit.paints;
  if (kit.style === 'japanese') {
    // 腕木に下げた提灯
    detail.box(f, u - 0.03, v + 0.34, 0, u + 0.03, v + 0.4, 0.42, dark, Face.All);
    const cx = f.x + f.ux * u + f.nx * 0.34;
    const cz = f.z + f.uz * u + f.nz * 0.34;
    const r = 0.15;
    const warm = roll > 0.5 ? kit.paints.glow : tinted(kit.paints.glow, '#ff5a30', 0.55);
    glow.lathe(cx, cz, [[r * 0.55, v - 0.14], [r, v - 0.03], [r, v + 0.14], [r * 0.55, v + 0.26]], 6, warm, true, 0, 0.5, 0.42);
    detail.lathe(cx, cz, [[0.01, v - 0.19], [r * 0.6, v - 0.17], [r * 0.6, v - 0.13]], 8, dark);
    detail.lathe(cx, cz, [[r * 0.6, v + 0.25], [r * 0.6, v + 0.3], [0.01, v + 0.33]], 8, dark);
    return;
  }
  detail.box(f, u - 0.16, v, 0, u + 0.16, v + 0.1, 0.24, dark, Face.Wall);
  detail.slant(f, u - 0.16, v + 0.1, 0.24, u + 0.16, v + 0.1, 0.24, u + 0.1, v + 0.2, 0, u - 0.1, v + 0.2, 0, dark);
  glow.flat(f, u - 0.13, 0.03, u + 0.13, 0.22, v - 0.004, kit.paints.glow, false, roll > 0.12 ? 0.8 : 0.05);
  glow.rect(f, u - 0.13, v + 0.005, u + 0.13, v + 0.05, 0.243, kit.paints.glow, roll > 0.12 ? 0.5 : 0.04);
}

/** 瓦や板の庇。壁から斜め下へ出す */
export function awning(
  c: Cell, kit: Kit, f: Frame, u0: number, u1: number, v: number, out: number, drop: number, p: Paint, cloth = false,
): void {
  const { base, detail } = c;
  const t = cloth ? 0.02 : 0.1;
  base.slant(f, u0, v - drop, out, u1, v - drop, out, u1, v, 0, u0, v, 0, p, 1, 0.82);
  base.slant(f, u0, v - t, 0, u1, v - t, 0, u1, v - drop - t, out, u0, v - drop - t, out, shade(cloth ? p : kit.paints.beam, 0.7), 0.5, 0.75);
  base.slant(f, u0, v - drop - t, out, u1, v - drop - t, out, u1, v - drop, out, u0, v - drop, out, p, 0.9);
  for (const [u, right] of [[u0, false], [u1, true]] as const) {
    if (right) base.slant(f, u, v - drop - t, out, u, v - t, 0, u, v, 0, u, v - drop, out, p, 0.8);
    else base.slant(f, u, v - t, 0, u, v - drop - t, out, u, v - drop, out, u, v, 0, p, 0.8);
  }
  if (cloth) {
    // 垂れの波
    const n = Math.max(2, Math.round((u1 - u0) / 0.42));
    for (let i = 0; i < n; i += 1) {
      const a = u0 + ((u1 - u0) * i) / n;
      const b = u0 + ((u1 - u0) * (i + 1)) / n;
      const m = (a + b) / 2;
      const q = i % 2 ? p : tinted(p, '#e9e2d2', 0.75);
      detail.slant(f, a, v - drop - 0.16, out + 0.004, m, v - drop - 0.24, out + 0.004, m, v - drop, out + 0.004, a, v - drop, out + 0.004, q);
      detail.slant(f, m, v - drop - 0.24, out + 0.004, b, v - drop - 0.16, out + 0.004, b, v - drop, out + 0.004, m, v - drop, out + 0.004, q);
    }
    return;
  }
  const n = Math.max(2, Math.round((u1 - u0) / 1.5));
  for (let i = 0; i <= n; i += 1) {
    const u = u0 + 0.08 + ((u1 - u0 - 0.16) * i) / n;
    detail.slant(f, u - 0.04, v - drop - t - 0.05, out - 0.08, u + 0.04, v - drop - t - 0.05, out - 0.08, u + 0.04, v - t - 0.06, 0, u - 0.04, v - t - 0.06, 0, kit.paints.beam, 0.5);
    detail.box(f, u - 0.04, v - drop - t - 0.06, out - 0.14, u + 0.04, v - drop - t + 0.04, out - 0.06, kit.paints.beam, Face.All, 0.7);
  }
}

/** 室外機、配管、看板、つたのような後付けの物 */
function clutter(c: Cell, kit: Kit, w: WallInfo, edges: readonly number[], bw: number): void {
  const { f, rect, seed } = w;
  const { base, detail, glow } = c;
  const { paints } = kit;
  const walk = rect.v0;
  const H = rect.v1 - rect.v0;
  const W = rect.u1 - rect.u0;
  // 1階の窓の上を横に走る配管。端で屋上か隣へ折れる
  if (kit.pipes > 0.25 && W > 6 && H > 4 && hash3(seed, rect.u0, 31) < kit.pipes * 1.1) {
    const v = walk + HEAD + 0.34;
    const run = Math.min(W - 0.6, 7 + hash3(seed, rect.u0, 32) * 16);
    const a = rect.u0 + 0.3 + (W - 0.6 - run) * hash3(seed, rect.u0, 33);
    const P = (u: number, y: number, d: number): [number, number, number] => [f.x + f.ux * u + f.nx * d, y, f.z + f.uz * u + f.nz * d];
    const two = hash3(seed, rect.u0, 34) < 0.6;
    for (const [y, r, p, up] of [[v, 0.085, paints.rust, rect.v1 - 0.2], [v + 0.24, 0.05, paints.steel, Math.min(rect.v1 - 0.2, v + 2.6)]] as const) {
      if (r < 0.06 && !two) continue;
      const end = a + run - (r < 0.06 ? 0.3 : 0);
      detail.tube(...P(a, y, 0.16), ...P(end, y, 0.16), r, 6, p);
      if (up > y + 0.5) detail.tube(...P(end, y - r, 0.16), ...P(end, up, 0.16), r, 6, p);
    }
    for (let u = a + 0.5; u < a + run; u += 2.6) detail.box(f, u, v - 0.14, 0, u + 0.06, v - 0.08, 0.27, paints.dark, Face.Front | Face.Left | Face.Right | Face.Bottom);
  }
  edges.forEach((u, i) => {
    const roll = hash3(u + seed, 5, f.x + f.z + i);
    if (roll < kit.pipes) {
      const pu = u + (i === 0 ? 0.35 : -0.35);
      const pp = roll < kit.pipes * 0.4 ? paints.rust : paints.steel;
      const px = f.x + f.ux * pu + f.nx * 0.06;
      const pz = f.z + f.uz * pu + f.nz * 0.06;
      detail.tube(px, walk + 0.05, pz, px, rect.v1 - 0.15, pz, 0.05, 5, pp);
      for (let v = walk + 0.7; v < rect.v1 - 0.4; v += 2.4) detail.box(f, pu - 0.08, v, 0, pu + 0.08, v + 0.05, 0.112, paints.dark, FR);
    } else if (roll > 1 - kit.pipes * 0.3 && H > 5.4 && !kit.timber && i > 0 && i < edges.length - 1) {
      // 屋上の機械へ上がる角の太い風道。頭より上だけを壁から出す
      const a = u - 0.24;
      const foot = walk + HEAD + 0.3;
      const zinc = shade(paints.steel, 0.72 + hash3(u, seed, 6) * 0.3);
      base.box(f, a, foot, 0, a + 0.48, rect.v1 + 0.25, 0.34, zinc, Face.Wall, 0.6, 1);
      for (let v = foot + 1.2; v < rect.v1; v += 2.3) detail.box(f, a - 0.03, v, 0, a + 0.51, v + 0.07, 0.37, shade(zinc, 0.8), Face.Wall);
    }
    if (i === edges.length - 1 || H < 4) return;
    const mid = u + bw / 2;
    const r2 = hash3(mid, 9, seed + i);
    const v = walk + HEAD + 0.25 + Math.floor(hash3(i, seed, 2) * Math.max(1, (H - 4.5) / kit.floorH)) * kit.floorH;
    if (v + 1 > rect.v1) return;
    if (r2 < kit.ac) {
      const a = mid - bw * 0.3;
      detail.bevelBox(f, a, v, 0.05, a + 0.86, v + 0.6, 0.36, 0.02, tinted(paints.steel, '#e4e1d6', 0.6), Face.All);
      const cu = a + 0.34;
      for (let k = 0; k < 4; k += 1) detail.box(f, cu - 0.22, v + 0.1 + k * 0.11, 0.36, cu + 0.22, v + 0.14 + k * 0.11, 0.368, paints.dark, FTB);
      detail.box(f, a + 0.04, v - 0.06, 0, a + 0.1, v, 0.34, paints.dark, Face.All);
      detail.box(f, a + 0.74, v - 0.06, 0, a + 0.8, v, 0.34, paints.dark, Face.All);
    } else if (r2 > 1 - kit.signs) {
      const signPaint = hash3(mid, 1, 7) > 0.5 ? paints.accent : tinted(paints.accent, hash3(mid, 2, 7) > 0.5 ? '#c43a2a' : '#e8e0cc', 0.8);
      if (kit.style === 'japanese' || kit.style === 'ruin') {
        // 壁から直角に出す縦看板
        const h1 = 1.5 + hash3(mid, 3, 1) * 0.9;
        const top = Math.min(rect.v1 - 0.1, v + h1);
        detail.box(f, mid - 0.07, v, 0.16, mid + 0.07, top, 0.74, shade(signPaint, 0.8), Face.All);
        detail.box(f, mid - 0.02, v + 0.2, 0, mid + 0.02, v + 0.26, 0.2, paints.dark, Face.All);
        detail.box(f, mid - 0.02, top - 0.26, 0, mid + 0.02, top - 0.2, 0.2, paints.dark, Face.All);
        const on = kit.style === 'japanese' ? 0.62 : 0.05;
        const glyphs = Math.max(2, Math.round((top - v) / 0.78));
        for (let g = 0; g < glyphs; g += 1) {
          const gv = v + 0.1 + ((top - v - 0.2) * g) / glyphs;
          const gh = ((top - v - 0.2) / glyphs) * 0.78;
          for (const right of [true, false]) {
            const gu = mid + (right ? 0.074 : -0.074);
            glyph(glow, f, gu, gv, gh, 0.22, 0.68, kit.paints.glow, right, hash3(g, mid, 4), on);
          }
        }
      } else {
        const sw = Math.min(bw * 0.72, 2.4);
        detail.bevelBox(f, mid - sw / 2, v, 0, mid + sw / 2, v + 0.62, 0.1, 0.02, signPaint, Face.Wall);
        const n = 3 + Math.floor(hash3(mid, 6, 2) * 3);
        for (let k = 0; k < n; k += 1) {
          const a = mid - sw / 2 + 0.16 + ((sw - 0.32) * k) / n;
          detail.box(f, a, v + 0.17, 0.1, a + ((sw - 0.32) / n) * 0.72, v + 0.45, 0.108, tinted(signPaint, '#f2ecdc', 0.9), Face.Front);
        }
      }
    }
  });
  if (kit.ivy > 0 && H > 3 && hash3(seed, rect.u0, 8) < kit.ivy) {
    const wide = rect.u1 - rect.u0;
    const span = Math.min(wide, 4 + hash3(seed, rect.u0, 5) * 10);
    const start = rect.u0 + (wide - span) * hash3(seed, 1, rect.u0);
    ivyOn(c, f, start, start + span, rect.v0, Math.min(rect.v1, rect.v0 + 14), seed % 997, kit.paints.leaf);
  }
}

// 看板の字。読める文字にはせず、画の並びだけを見せる
function glyph(s: MeshSink, f: Frame, u: number, v: number, h: number, d0: number, d1: number, p: Paint, right: boolean, roll: number, k: number): void {
  const bars = 3 + Math.floor(roll * 3);
  for (let i = 0; i < bars; i += 1) {
    const a = v + (h * i) / bars;
    const inset = ((roll * 13 + i * 0.37) % 1) * (d1 - d0) * 0.4;
    s.side(f, u, a, a + (h / bars) * 0.45, d0 + inset, d1 - inset * 0.4, p, right, k);
  }
  const m = d0 + (d1 - d0) * (0.3 + roll * 0.4);
  s.side(f, u, v, v + h * 0.9, m, m + 0.05, p, right, k);
}

/** 壁の上端の納まり */
function cornice(c: Cell, kit: Kit, w: WallInfo): void {
  const { f, rect } = w;
  const { base, detail } = c;
  const { paints } = kit;
  const { u0, u1, v1 } = rect;
  const W = u1 - u0;
  switch (kit.cornice) {
    case 'coping':
      base.bevelBox(f, u0, v1 - 0.32, 0, u1, v1, 0.1, 0.03, paints.trim, Face.Wall);
      break;
    case 'gutter':
      base.box(f, u0, v1 - 0.2, 0, u1, v1, 0.1, paints.steel, Face.Wall);
      base.box(f, u0, v1 - 0.34, 0, u1, v1 - 0.2, 0.05, paints.dark, FTB);
      break;
    case 'dentil': {
      base.bevelBox(f, u0, v1 - 0.2, 0, u1, v1, 0.115, 0.03, paints.trim, Face.Wall);
      base.box(f, u0, v1 - 0.62, 0, u1, v1 - 0.5, 0.06, paints.trim, Face.Wall);
      const n = Math.round(W / 0.34);
      for (let i = 0; i < n; i += 1) {
        const a = u0 + ((i + 0.25) * W) / n;
        detail.box(f, a, v1 - 0.42, 0, a + (W / n) * 0.5, v1 - 0.2, 0.09, paints.trim, FR | Face.Bottom);
      }
      break;
    }
    case 'corbel': {
      base.bevelBox(f, u0, v1 - 0.26, 0, u1, v1, 0.115, 0.03, paints.trim, Face.Wall);
      const n = Math.max(1, Math.round(W / 0.8));
      for (let i = 0; i < n; i += 1) {
        const a = u0 + ((i + 0.5) * W) / n;
        detail.slant(f, a - 0.11, v1 - 0.66, 0.01, a + 0.11, v1 - 0.66, 0.01, a + 0.11, v1 - 0.26, 0.1, a - 0.11, v1 - 0.26, 0.1, paints.trim, 0.75, 0.9);
        detail.side(f, a + 0.11, v1 - 0.56, v1 - 0.26, 0, 0.08, paints.trim, true, 0.7);
        detail.side(f, a - 0.11, v1 - 0.56, v1 - 0.26, 0, 0.08, paints.trim, false, 0.7);
      }
      break;
    }
    case 'eave':
      base.bevelBox(f, u0, v1 - 0.24, 0, u1, v1, 0.1, 0.02, paints.beam, Face.Wall);
      break;
    case 'crenel':
      base.bevelBox(f, u0, v1 - 0.5, 0, u1, v1 - 0.3, 0.09, 0.03, paints.trim, Face.Wall);
      if (!w.roofed && !w.reachable) merlons(base, f, u0, u1, v1, paints.wall, 0.34);
      break;
    case 'snow':
      base.bevelBox(f, u0, v1 - 0.22, 0, u1, v1, 0.1, 0.02, paints.beam, Face.Wall);
      break;
    case 'spike':
      base.bevelBox(f, u0, v1 - 0.4, 0, u1, v1, 0.115, 0.04, paints.trim, Face.Wall);
      if (!w.roofed && !w.reachable) {
        const n = Math.max(1, Math.round(W / 1.7));
        for (let i = 0; i < n; i += 1) {
          const a = u0 + ((i + 0.5) * W) / n;
          detail.slantTri(f, a - 0.14, v1, 0.06, a + 0.14, v1, 0.06, a, v1 + 0.9, -0.1, paints.dark);
          detail.slantTri(f, a + 0.14, v1, -0.26, a - 0.14, v1, -0.26, a, v1 + 0.9, -0.1, paints.dark);
          detail.slantTri(f, a + 0.14, v1, 0.06, a + 0.14, v1, -0.26, a, v1 + 0.9, -0.1, paints.dark);
          detail.slantTri(f, a - 0.14, v1, -0.26, a - 0.14, v1, 0.06, a, v1 + 0.9, -0.1, paints.dark);
        }
      }
      break;
  }
  if (kit.paints.cap) base.box(f, u0, v1 - 0.02, 0, u1, v1 + 0.09, 0.08, kit.paints.cap, Face.Wall);
}

/** 胸壁の凸。登れない壁の上にだけ置く */
export function merlons(s: MeshSink, f: Frame, u0: number, u1: number, v: number, p: Paint, thick: number): void {
  const W = u1 - u0;
  const n = Math.max(1, Math.round(W / 1.5));
  for (let i = 0; i < n; i += 1) {
    const a = u0 + ((i + 0.18) * W) / n;
    const b = u0 + ((i + 0.82) * W) / n;
    s.box(f, a, v, -thick, b, v + 0.72, 0.02, p, Face.Wall | Face.Back);
  }
}

/** くぼみの奥へ面をずらした座標系 */
function sunk(f: Frame, r: number): Frame {
  return { ...f, x: f.x - f.nx * r, z: f.z - f.nz * r };
}

// 大きなくぼみの深さ
const GIANT = 0.15;

/** 階をまたぐくぼみ。奥に窓と腰壁を縦に並べる。壁の皮は呼ぶ側がくぼみの外だけ張る */
function giantBay(c: Cell, kit: Kit, w: WallInfo, skin: Skin, h: Hole, floors: readonly number[], fh: number, economy: boolean): void {
  const { base, detail } = c;
  const { f } = w;
  const W = h.u1 - h.u0;
  const uc = (h.u0 + h.u1) / 2;
  const spring = h.v1 - archTop(h.arch, W);
  const wall = skin.paint(h.v1);
  const ao = skin.ao((h.v0 + h.v1) / 2);
  cutHole(c, kit, { ...h, kind: 'blank' }, w, GIANT, ao, wall);
  const back = sunk(f, GIANT);
  const inner: WallInfo = { ...w, f: back };
  const panel = shade(wall, 0.9);
  if (kit.style === 'industrial' || kit.style === 'infernal') {
    // 一枚の大きな工場窓
    const glass: Hole = { u0: h.u0 + 0.12, u1: h.u1 - 0.12, v0: h.v0 + 0.14, v1: h.v1 - 0.12, kind: 'grid', arch: 0 };
    frameOut(base, back, h, glass, panel, ao);
    cutHole(c, kit, glass, inner, 0.08, ao, panel);
    return;
  }
  const ww = Math.min(kit.windowW, W - 0.34);
  let run = h.v0;
  floors.forEach((vA, i) => {
    const v0 = Math.max(run + 0.05, vA + (i === 0 ? kit.sill * 0.8 : kit.sill * 0.72));
    const last = i === floors.length - 1;
    const v1 = Math.min(last ? spring - 0.1 : vA + fh - 0.3, v0 + kit.windowH + 0.35);
    if (v1 - v0 < 0.6) return;
    const one: Hole = { u0: uc - ww / 2, u1: uc + ww / 2, v0, v1, kind: kit.window === 'round' || kit.window === 'pointed' ? 'sash' : kit.window, arch: 0 };
    base.rect(back, h.u0, run, h.u1, v0, 0, panel, ao * 0.85, ao);
    base.rect(back, h.u0, v0, one.u0, v1, 0, panel, ao);
    base.rect(back, one.u1, v0, h.u1, v1, 0, panel, ao);
    cutHole(c, kit, one, inner, kit.recess * 0.6, ao, panel, economy);
    if (!economy && v0 - run > 0.7) detail.bevelBox(back, h.u0 + 0.18, run + (i === 0 ? 0.12 : 0.3), 0, h.u1 - 0.18, v0 - 0.3, 0.05, 0.03, kit.paints.trim, Face.Wall, ao, ao);
    run = v1;
  });
  base.rect(back, h.u0, run, h.u1, h.v1, 0, panel, ao, ao * 0.6);
}

/** 開口の周りの額縁。h の内側で g の外側 */
function frameOut(s: MeshSink, f: Frame, h: Hole, g: Hole, p: Paint, ao: number): void {
  s.rect(f, h.u0, h.v0, h.u1, g.v0, 0, p, ao);
  s.rect(f, h.u0, g.v1, h.u1, h.v1, 0, p, ao * 0.7);
  s.rect(f, h.u0, g.v0, g.u0, g.v1, 0, p, ao);
  s.rect(f, g.u1, g.v0, h.u1, g.v1, 0, p, ao);
}

/** 2階より上の張り出し。床板、持ち送り、手すり */
function balcony(c: Cell, kit: Kit, f: Frame, u0: number, u1: number, v: number, roll: number): void {
  const { base, detail } = c;
  const { paints } = kit;
  const out = 0.62;
  const wood = kit.timber;
  const slab = wood ? paints.beam : paints.trim;
  base.bevelBox(f, u0, v - 0.16, 0, u1, v, out, 0.025, slab, Face.Wall, 0.8, 1);
  for (const u of [u0 + 0.12, u1 - 0.26]) {
    detail.side(f, u, v - 0.5, v - 0.16, 0, 0.16, slab, false, 0.6);
    detail.side(f, u + 0.14, v - 0.5, v - 0.16, 0, 0.16, slab, true, 0.6);
    detail.slant(f, u, v - 0.5, 0.1, u + 0.14, v - 0.5, 0.1, u + 0.14, v - 0.16, out * 0.8, u, v - 0.16, out * 0.8, slab, 0.6, 0.8);
  }
  const solid = kit.style === 'concrete' || kit.style === 'desert' || (kit.style === 'ruin' && roll > 0.5);
  const rail = wood ? shade(paints.beam, 1.12) : paints.dark;
  if (solid) {
    base.bevelBox(f, u0, v, out - 0.1, u1, v + 0.82, out, 0.02, shade(paints.wall, 0.94), Face.Wall | Face.Back, 0.8, 1);
    for (const right of [false, true]) {
      base.side(f, right ? u1 : u0, v, v + 0.82, 0, out - 0.05, shade(paints.wall, 0.94), right, 0.8, 1);
      base.side(f, right ? u1 - 0.1 : u0 + 0.1, v, v + 0.82, 0, out - 0.05, shade(paints.wall, 0.94), !right, 0.5, 0.8);
    }
    return;
  }
  detail.box(f, u0, v + 0.84, out - 0.07, u1, v + 0.9, out - 0.01, rail, Face.All);
  for (const u of [u0, u1 - 0.05]) {
    detail.box(f, u, v + 0.84, 0, u + 0.05, v + 0.9, out - 0.07, rail, Face.All);
    detail.box(f, u, v, out - 0.06, u + 0.05, v + 0.86, out - 0.01, rail, FR);
  }
  const n = Math.max(3, Math.round((u1 - u0) / (wood ? 0.22 : 0.16)));
  for (let i = 1; i < n; i += 1) {
    const u = u0 + ((u1 - u0) * i) / n;
    detail.rect(f, u - (wood ? 0.035 : 0.012), v, u + (wood ? 0.035 : 0.012), v + 0.84, out - 0.03, rail, 0.85, 1);
  }
  if (wood) detail.box(f, u0, v + 0.1, out - 0.05, u1, v + 0.16, out - 0.02, rail, FTB);
}

/** 扉や窓を割り当てる幅が無い、細い面や低い面 */
export function plainWall(c: Cell, kit: Kit, w: WallInfo): void {
  const { f, rect, full } = w;
  const skin = new Skin(c, f, w.skin, kit.lower, rect.v0 + (kit.split && rect.v0 < 0.6 ? kit.split : 0), rect.v0, rect.v1, w.roofed);
  skin.fill(rect.u0, rect.v0, rect.u1, rect.v1);
  if (w.far) return;
  const W = rect.u1 - rect.u0;
  const H = rect.v1 - rect.v0;
  const { paints } = kit;
  if (H > 1.2 && W > 0.5) {
    const plinth = Math.min(kit.plinth, H * 0.3);
    if (rect.v0 < 0.6) c.base.bevelBox(f, rect.u0, rect.v0, 0, rect.u1, rect.v0 + plinth, 0.07, 0.025, kit.style === 'industrial' ? paints.concrete : paints.trim, Face.Wall, 0.55, 1);
    if (rect.v1 >= full.v1 - 0.02) cornice(c, kit, w);
    // 角の押さえ
    const t = Math.min(0.13, W * 0.18);
    const top = rect.v1 - (rect.v1 >= full.v1 - 0.02 ? 0.3 : 0);
    if (rect.u0 <= full.u0 + 0.02) c.detail.bevelBox(f, rect.u0, rect.v0, 0, rect.u0 + t, top, 0.035, 0.012, paints.trim, FR, 0.8, 1);
    if (rect.u1 >= full.u1 - 0.02) c.detail.bevelBox(f, rect.u1 - t, rect.v0, 0, rect.u1, top, 0.035, 0.012, paints.trim, FR, 0.8, 1);
  }
}

/** 外壁。階と柱間に割り、窓と扉を開け、見切りと付け柱を付ける */
export function exteriorWall(c: Cell, kit: Kit, w: WallInfo): void {
  const { f, rect, full, seed } = w;
  const W = rect.u1 - rect.u0;
  const H = rect.v1 - rect.v0;
  if (W < 1.9 || H < 2.1) {
    plainWall(c, kit, w);
    return;
  }
  const { base, detail } = c;
  const { paints } = kit;
  const atGround = rect.v0 < 0.6;
  const split = atGround && kit.split ? rect.v0 + Math.min(kit.split, H * 0.5) : 0;
  const skin = new Skin(c, f, w.skin, kit.lower, split, rect.v0, rect.v1, w.roofed);
  const floors = Math.max(1, Math.round(H / kit.floorH));
  const fh = H / floors;
  const bays = Math.max(1, Math.round(W / kit.bay));
  const bw = W / bays;
  const topTrim = rect.v1 >= full.v1 - 0.02 ? 0.55 : 0.2;
  // くぼみは2階から上の2層ぶん。3層以上ならもう一段くり返す
  const firstUp = atGround && floors > 1 ? 1 : 0;
  const giants: boolean[] = [];
  for (let i = 0; i < bays; i += 1) giants.push(!w.far && floors - firstUp >= 2 && fh > 2.8 && hash3(bays > 4 ? i % 2 : i, seed, 13) < kit.giant);
  for (let i = 0; i < bays; i += 1) {
    if (!giants[i]) continue;
    const uA = rect.u0 + i * bw;
    const ww = bw - Math.max(0.7, kit.pilaster + 0.5);
    const u0 = uA + (bw - ww) / 2;
    const u1 = u0 + ww;
    for (let j = firstUp; j < floors; j += 2) {
      const span = Math.min(2, floors - j);
      const vA = rect.v0 + j * fh;
      const vB = vA + span * fh;
      const arch = span > 1 && (kit.window === 'round' ? 1 : kit.window === 'pointed' ? 2 : 0) || 0;
      const h: Hole = { u0, u1, v0: vA + 0.32, v1: Math.min(vB - 0.4, rect.v1 - topTrim - 0.1), kind: 'blank', arch };
      skin.fill(uA, vA, u0, vB);
      skin.fill(u1, vA, uA + bw, vB);
      skin.fill(u0, vA, u1, h.v0);
      skin.fill(u0, h.v1, u1, vB);
      giantBay(c, kit, w, skin, h, Array.from({ length: span }, (_, k) => vA + k * fh), fh, vA - rect.v0 > 13);
    }
  }
  for (let j = 0; j < floors; j += 1) {
    const vA = rect.v0 + j * fh;
    const vB = vA + fh;
    const ground = j === 0 && atGround;
    const economy = vA - rect.v0 > 13;
    let run = rect.u0;
    for (let i = 0; i < bays; i += 1) {
      const uA = rect.u0 + i * bw;
      const uc = uA + bw / 2;
      if (giants[i] && j >= firstUp) {
        skin.fill(run, vA, uA, vB);
        run = uA + bw;
        continue;
      }
      const roll = hash3(uc + seed, vA, f.x * 0.3 + f.z * 0.7);
      let hole: Hole | null = null;
      if (ground) {
        const kind = kit.ground[Math.floor(roll * kit.ground.length)]!;
        hole = groundHole(kit, kind, uc, bw, vA, fh);
      } else if (roll > 0.07 || floors > 3) {
        hole = windowHole(kit, uc, bw, vA, fh);
      }
      if (hole && hole.v1 > rect.v1 - topTrim) hole.v1 = rect.v1 - topTrim;
      if (!hole || hole.v1 - hole.v0 < 0.5) continue;
      skin.fill(run, vA, uA, vB);
      skin.fill(uA, vA, hole.u0, vB);
      skin.fill(hole.u1, vA, uA + bw, vB);
      skin.fill(hole.u0, vA, hole.u1, hole.v0);
      skin.fill(hole.u0, hole.v1, hole.u1, vB);
      run = uA + bw;
      const mid = (hole.v0 + hole.v1) / 2;
      const ao = skin.ao(mid);
      const r = ground && hole.kind !== kit.window ? 0.2 : kit.recess;
      const wallPaint = skin.paint(hole.v1);
      cutHole(c, kit, hole, w, r, ao, wallPaint, economy);
      if (!w.far && !ground && !economy && hole.v0 - rect.v0 > HEAD + 0.9 && hash3(i * 1.7, seed + j, rect.u0) < kit.balcony) {
        balcony(c, kit, f, Math.max(uA + 0.1, hole.u0 - 0.4), Math.min(uA + bw - 0.1, hole.u1 + 0.4), hole.v0 - 0.12, roll);
      }
      if (!w.far && (hole.kind === 'shutter' || hole.kind === 'door' || hole.kind === 'vent' || hole.kind === 'blank')) fillGround(c, kit, hole, w, r, ao);
      else if (w.far && hole.kind !== kit.window) base.rect(f, hole.u0, hole.v0, hole.u1, hole.v1, -r, shade(paints.wood, 0.6), 0.6, 0.8);
      if (ground && hole.kind === 'shop' && !w.far) shopFront(c, kit, f, hole, roll, rect.v0);
    }
    skin.fill(run, vA, rect.u1, vB);
    // 階の見切り
    if (j > 0 && kit.belt > 0) {
      const mid = (j - firstUp) % 2 === 1;
      for (let i = 0; i < bays; i += 1) {
        if (mid && giants[i]) continue;
        let e = i;
        while (e + 1 < bays && !(mid && giants[e + 1])) e += 1;
        base.bevelBox(f, rect.u0 + i * bw, vA - kit.belt / 2, 0, rect.u0 + (e + 1) * bw, vA + kit.belt / 2, kit.timber ? 0.06 : 0.075, 0.02, kit.timber ? paints.beam : paints.trim, Face.Wall);
        i = e;
      }
      if (kit.style === 'japanese' && vA - rect.v0 > HEAD + 0.45 && (j === 1 || roofBit(seed, j))) {
        awning(c, kit, f, rect.u0 - (rect.u0 <= full.u0 + 0.02 ? 0.5 : 0), rect.u1 + (rect.u1 >= full.u1 - 0.02 ? 0.5 : 0), vA + 0.1, 0.85, 0.42, paints.roof);
      }
    }
  }
  if (atGround && kit.plinth > 0) plinths(c, kit, w, kit.ground, bays, bw, fh);
  if (rect.v1 >= full.v1 - 0.02) cornice(c, kit, w);
  // 付け柱
  const edges: number[] = [];
  for (let i = 0; i <= bays; i += 1) edges.push(rect.u0 + i * bw);
  const top = rect.v1 - (rect.v1 >= full.v1 - 0.02 ? 0.3 : 0);
  const pw = kit.pilaster;
  if (pw > 0) {
    edges.forEach((u, i) => {
      const first = i === 0;
      const last = i === bays;
      if (!first && !last && kit.style !== 'japanese' && bays > 4 && i % 2 === 1 && kit.style !== 'concrete') return;
      const a = first ? u : last ? u - pw : u - pw / 2;
      const p = kit.timber ? paints.beam : kit.style === 'industrial' ? paints.steel : kit.style === 'desert' ? w.skin : paints.trim;
      if (kit.style === 'industrial') {
        // H形鋼。前の板、奥の腹
        base.box(f, a, rect.v0, 0.07, a + pw, top, 0.1, p, FR | Face.Back, 0.75, 1);
        base.box(f, a + pw * 0.4, rect.v0, 0, a + pw * 0.6, top, 0.07, p, Face.Left | Face.Right, 0.55);
      } else {
        base.bevelBox(f, a, rect.v0, 0, a + pw, top, kit.timber ? 0.05 : 0.09, 0.025, p, FR, 0.72, 1);
      }
      if (w.far) return;
      if (kit.quoins && (first || last) && i % bays === 0) {
        // 見上げる高さの隅石は、2段ぶんを1つの箱にする
        for (let v = rect.v0 + kit.plinth, k = 0, qh = 0.38; v + qh < top; v += qh + 0.04, k += 1) {
          qh = v - rect.v0 > 9 ? 0.8 : 0.38;
          const qw = k % 2 ? pw * 1.15 : pw * 0.75;
          const q0 = first ? a : a + pw - qw;
          detail.bevelBox(f, q0, v, 0.05, q0 + qw, v + qh, 0.112, 0.02, shade(p, 0.9 + hash3(v, u, 1) * 0.16), Face.Wall);
        }
      } else if (!kit.timber && kit.style !== 'industrial') {
        detail.bevelBox(f, a - 0.05, top - 0.22, 0, a + pw + 0.05, top, 0.112, 0.02, p, Face.Wall);
        detail.bevelBox(f, a - 0.05, rect.v0, 0, a + pw + 0.05, rect.v0 + 0.3, 0.112, 0.02, p, Face.Wall, 0.6, 1);
      }
    });
  }
  // 木骨の筋交い
  if (kit.timber && kit.style === 'alpine' && floors > 1 && !w.far) {
    for (let i = 0; i < bays; i += 1) {
      if (hash3(i, seed, rect.u0) > 0.45) continue;
      const a = rect.u0 + i * bw + 0.15;
      const v0 = rect.v0 + fh + 0.15;
      detail.slant(f, a, v0, 0.04, a + 0.14, v0, 0.04, a + bw * 0.28, v0 + fh * 0.7, 0.04, a + bw * 0.28 - 0.14, v0 + fh * 0.7, 0.04, paints.beam);
    }
  }
  if (!w.far) clutter(c, kit, w, edges, bw);
}

function roofBit(seed: number, j: number): boolean {
  return ((seed >>> j) & 1) === 1;
}

// 幅木。扉の前では切る
function plinths(c: Cell, kit: Kit, w: WallInfo, kinds: readonly Ground[], bays: number, bw: number, fh: number): void {
  const { f, rect, seed } = w;
  const p = kit.style === 'industrial' ? kit.paints.concrete : kit.style === 'japanese' ? kit.paints.stone : kit.paints.trim;
  let run = rect.u0;
  const put = (a: number, b: number): void => {
    if (b - a > 0.05) c.base.bevelBox(f, a, rect.v0, 0, b, rect.v0 + kit.plinth, 0.07, 0.025, p, Face.Wall, 0.5, 1);
  };
  for (let i = 0; i < bays; i += 1) {
    const uc = rect.u0 + (i + 0.5) * bw;
    const roll = hash3(uc + seed, rect.v0, f.x * 0.3 + f.z * 0.7);
    const h = groundHole(kit, kinds[Math.floor(roll * kinds.length)]!, uc, bw, rect.v0, fh);
    if (!h || h.v0 > rect.v0 + kit.plinth) continue;
    put(run, h.u0);
    run = h.u1;
  }
  put(run, rect.u1);
}

function windowHole(kit: Kit, uc: number, bw: number, vA: number, fh: number): Hole {
  const W = Math.min(kit.windowW, bw - Math.max(0.5, kit.pilaster + 0.3));
  const arch = kit.window === 'round' ? 1 : kit.window === 'pointed' ? 2 : 0;
  const H = Math.min(kit.windowH, fh - kit.sill - 0.45);
  return { u0: uc - W / 2, u1: uc + W / 2, v0: vA + kit.sill, v1: vA + kit.sill + Math.max(0.6, H), kind: kit.window, arch, side: (bw - W) / 2 };
}

function groundHole(kit: Kit, kind: Ground, uc: number, bw: number, vA: number, fh: number): Hole | null {
  const room = bw - Math.max(0.5, kit.pilaster + 0.3);
  const hole = (w: number, v0: number, h: number, arch: 0 | 1 | 2 = 0): Hole => {
    const ww = Math.min(w, room);
    return { u0: uc - ww / 2, u1: uc + ww / 2, v0, v1: Math.min(vA + fh - 0.5, v0 + h), kind, arch };
  };
  switch (kind) {
    case 'shutter': return hole(3.1, vA, 2.75);
    case 'door': return hole(1.15, vA, 2.15);
    case 'shop': return hole(2.3, vA + 0.55, 1.75);
    case 'arch': {
      const h = hole(1.9, vA, 2.6, kit.window === 'pointed' ? 2 : 1);
      return { ...h, kind: 'blank' };
    }
    case 'vent': return hole(1.1, vA + 1.4, 0.8);
    case 'window': return windowHole(kit, uc, bw, vA, fh);
    case 'blank': return null;
  }
}

/** 店先。腰板、暖簾、布の庇、提灯 */
function shopFront(c: Cell, kit: Kit, f: Frame, h: Hole, roll: number, walk: number): void {
  const { detail } = c;
  const { paints } = kit;
  const W = h.u1 - h.u0;
  const cloth = tinted(paints.cloth, roll > 0.5 ? '#8c2f24' : '#2d3f5c', 0.7);
  const n = Math.max(2, Math.round(W / 0.55));
  const vTop = h.v1 - 0.02;
  for (let i = 0; i < n; i += 1) {
    const a = h.u0 + (W * i) / n + 0.02;
    const b = h.u0 + (W * (i + 1)) / n - 0.02;
    detail.slant(f, a, vTop - 0.55, 0.05 + hash3(i, a, 1) * 0.05, b, vTop - 0.55, 0.04 + hash3(i, a, 2) * 0.05, b, vTop, 0.02, a, vTop, 0.02, cloth, 1, 0.8, 0.72 + hash3(i, a, 3) * 0.2, 1.1);
  }
  detail.box(f, h.u0, walk, 0, h.u1, h.v0, 0.05, paints.wood, Face.Wall, 0.55, 0.95);
  if (vTop - walk > HEAD - 0.5) {
    const v = Math.max(walk + HEAD + 0.45, h.v1 + 0.5);
    if (roll > 0.35) awning(c, kit, f, h.u0 - 0.3, h.u1 + 0.3, v, 1.05, 0.38, roll > 0.68 ? paints.cloth : paints.roof, roll > 0.68);
    lamp(c, kit, f, h.u0 - 0.24, walk + HEAD - 0.2, roll);
    lamp(c, kit, f, h.u1 + 0.24, walk + HEAD - 0.2, 1 - roll);
  }
}

/** 室内の壁。腰壁、見切り、柱形、配線 */
export function interiorWall(c: Cell, kit: Kit, w: WallInfo): void {
  const { f, rect, full, seed } = w;
  const W = rect.u1 - rect.u0;
  const H = rect.v1 - rect.v0;
  const { base, detail, glass } = c;
  const { paints } = kit;
  const inner = tinted(w.skin, '#d8d2c6', 0.25);
  const wains = H > 2.6 ? rect.v0 + 1.15 : 0;
  const skin = new Skin(c, f, inner, kit.timber ? paints.wood : shade(kit.lower, 0.8), wains, rect.v0, rect.v1, true);
  const bays = Math.max(1, Math.round(W / (kit.bay * 1.25)));
  const bw = W / bays;
  const windows = H > 4.6 && W > 3;
  const v0 = rect.v1 - Math.min(2.3, H * 0.3) - 0.5;
  const v1 = rect.v1 - 0.8;
  if (windows) {
    skin.fill(rect.u0, rect.v0, rect.u1, v0);
    skin.fill(rect.u0, v1, rect.u1, rect.v1);
    for (let i = 0; i < bays; i += 1) {
      const a = rect.u0 + i * bw;
      const g0 = a + 0.55;
      const g1 = a + bw - 0.55;
      skin.fill(a, v0, g0, v1);
      skin.fill(g1, v0, a + bw, v1);
      const r = 0.24;
      base.side(f, g0, v0, v1, -r, 0, inner, true, 0.6, 0.9);
      base.side(f, g1, v0, v1, -r, 0, inner, false, 0.6, 0.9);
      base.flat(f, g0, -r, g1, 0, v0, inner, true, 0.8, 1);
      base.flat(f, g0, -r, g1, 0, v1, inner, false, 0.5);
      glass.rect(f, g0, v0, g1, v1, -r, shade(paints.pane, 1.25));
      const n = Math.max(2, Math.round((g1 - g0) / 0.8));
      for (let k = 0; k <= n; k += 1) {
        const u = g0 + ((g1 - g0) * k) / n;
        detail.box(f, u - 0.03, v0, -r, u + 0.03, v1, -r + 0.06, paints.frame, FR);
      }
      detail.box(f, g0, (v0 + v1) / 2 - 0.03, -r, g1, (v0 + v1) / 2 + 0.03, -r + 0.05, paints.frame, FTB);
    }
  } else {
    skin.fill(rect.u0, rect.v0, rect.u1, rect.v1);
  }
  if (H < 2 || W < 1) return;
  base.box(f, rect.u0, rect.v0, 0, rect.u1, rect.v0 + 0.16, 0.04, paints.dark, FTB | FR, 0.5);
  if (wains) base.bevelBox(f, rect.u0, wains - 0.05, 0, rect.u1, wains + 0.05, 0.05, 0.015, kit.timber ? paints.beam : paints.trim, Face.Wall);
  for (let i = 0; i <= bays; i += 1) {
    if (bays < 2 && W < 4) break;
    const u = rect.u0 + i * bw;
    const pw = 0.42;
    const a = i === 0 ? u : i === bays ? u - pw : u - pw / 2;
    base.bevelBox(f, a, rect.v0, 0, a + pw, rect.v1, 0.11, 0.03, kit.timber ? paints.beam : kit.style === 'industrial' ? paints.steel : paints.trim, FR, 0.6, 0.85);
  }
  if (W > 4 && H > 3.2) {
    const roll = hash3(seed, rect.u0, 11);
    // 配線のラック。頭より上
    if (!kit.timber && kit.style !== 'european' && kit.style !== 'desert') {
      const v = rect.v0 + HEAD + 0.35;
      detail.box(f, rect.u0, v, 0.02, rect.u1, v + 0.1, 0.2, paints.steel, Face.Wall);
      detail.tube(f.x + f.ux * rect.u0 + f.nx * 0.12, v + 0.15, f.z + f.uz * rect.u0 + f.nz * 0.12, f.x + f.ux * rect.u1 + f.nx * 0.12, v + 0.15, f.z + f.uz * rect.u1 + f.nz * 0.12, 0.05, 5, roll > 0.5 ? paints.dark : paints.rust);
    }
    for (let i = 0; i < bays; i += 1) {
      const r = hash3(i * 3.1, seed, rect.u0);
      const uc = rect.u0 + (i + 0.5) * bw;
      if (r < 0.28) {
        // 掲示板、絵
        detail.box(f, uc - 0.6, rect.v0 + 1.4, 0, uc + 0.6, rect.v0 + 2.2, 0.04, paints.dark, Face.Wall);
        detail.box(f, uc - 0.54, rect.v0 + 1.46, 0.04, uc + 0.54, rect.v0 + 2.14, 0.045, tinted(paints.cloth, '#d9cfb8', 0.55 + r), Face.Front);
      } else if (r < 0.5 && !kit.timber && kit.style !== 'european' && kit.style !== 'desert') {
        // 分電盤
        detail.bevelBox(f, uc - 0.35, rect.v0 + 1.2, 0, uc + 0.35, rect.v0 + 2.2, 0.11, 0.02, tinted(paints.steel, '#7d8a84', 0.6), Face.Wall);
        detail.box(f, uc + 0.22, rect.v0 + 1.65, 0.11, uc + 0.26, rect.v0 + 1.8, 0.115, paints.dark, Face.Front);
        detail.box(f, uc - 0.03, rect.v0 + 2.2, 0, uc + 0.03, rect.v1 - 0.3, 0.05, paints.steel, FR);
      } else if (r < 0.75) {
        lamp(c, kit, f, uc, rect.v0 + HEAD, r);
      }
    }
  }
  void full;
}
