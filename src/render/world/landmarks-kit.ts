import { newCell, type Cell, type Kit, type RoofKind } from './architecture-kit';
import { archBand } from './architecture-facade';
import { Face, frameAt, hash3, paint, shade, tinted, type Frame, type Paint } from './architecture-mesh';
import { dome as domeOn, roofFor, SKY_GLASS, steepHip, towerTop, type Plan } from './architecture-roofs';

const FR = Face.Front | Face.Left | Face.Right;
const FTB = Face.Front | Face.Top | Face.Bottom;
// 見上げる高さの出っ張り。上の面は地上から見えない
const UNDER = Face.Front | Face.Bottom;

export type Win = 'rect' | 'arch' | 'pointed' | 'slot' | 'band' | 'louver' | 'none';

export interface MassOptions {
  /** 正面の位置。0 がいちばん手前で、負が奥 */
  d?: number;
  dp?: number;
  /** 底の高さ */
  v?: number;
  p?: Paint;
  win?: Win;
  row?: number;
  col?: number;
  /** 上端の納まり */
  crown?: 'crenel' | 'cornice' | 'none';
  roof?: RoofKind | 'none' | 'spire' | 'top';
  rise?: number;
  roofPaint?: Paint;
  /** 円窓や時計を貼る壁。出窓を付けない */
  flush?: boolean;
  /** 上へ行くほど細くなる割合 */
  taper?: number;
}

/**
 * 場外の大型建築を組み立てる道具。u は左右、v は高さ、d は手前から奥へ負。
 * 100m以上離れて見る前提で、輪郭と窓の並びに頂点を使い、細かい部品は省く。
 */

export class Builder {
  /** 大型建築。窓を細かく割り、張り出しと屋上の物を足して、手前の建物より大きく見せる */
  rich = false;
  /** 場外の町並みの前の2列。正面だけに庇や管を付ける */
  fitted = false;
  /** 遊べる範囲の半分の幅。0 より大きければ、そこから絶対に見えない壁を作らない */
  half = 0;
  /** 小さな桟まで描くか。遠い町並みでは1画素より細くなる */
  fine = true;
  readonly cell: Cell = newCell();
  constructor(
    readonly kit: Kit,
    readonly f: Frame,
    readonly seed: number,
  ) {}

  get p(): Kit['paints'] {
    return this.kit.paints;
  }

  x(u: number, d: number): number {
    return this.f.x + this.f.ux * u + this.f.nx * d;
  }

  z(u: number, d: number): number {
    return this.f.z + this.f.uz * u + this.f.nz * d;
  }

  plan(u: number, w: number, d: number, dp: number, y: number): Plan {
    const ax = this.x(u - w / 2, d);
    const az = this.z(u - w / 2, d);
    const bx = this.x(u + w / 2, d - dp);
    const bz = this.z(u + w / 2, d - dp);
    return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz), y };
  }

  /** 正面、左、右の面。後ろは見えないので作らない */
  sides(u: number, w: number, d: number, dp: number): Array<{ f: Frame; half: number }> {
    const { f } = this;
    const m = d - dp / 2;
    return [
      { f: frameAt(this.x(u, d), this.z(u, d), f.nx, f.nz), half: w / 2 },
      { f: frameAt(this.x(u + w / 2, m), this.z(u + w / 2, m), f.ux, f.uz), half: dp / 2 },
      { f: frameAt(this.x(u - w / 2, m), this.z(u - w / 2, m), -f.ux, -f.uz), half: dp / 2 },
    ];
  }

  /** 窓の並んだ壁 */
  wall(f: Frame, u0: number, v0: number, u1: number, v1: number, p: Paint, win: Win, row: number, col: number): void {
    const { base, glass } = this.cell;
    const { trim, dark, frame } = this.p;
    const W = u1 - u0;
    const H = v1 - v0;
    if (this.half > 0 && f.x * f.nx + f.z * f.nz > this.half * (Math.abs(f.nx) + Math.abs(f.nz)) + 2) return;
    const foot = Math.min(H * 0.3, 8);
    base.rect(f, u0, v0, u1, v0 + foot, 0, p, v0 < 1 ? 0.55 : 0.8, 0.95);
    base.rect(f, u0, v0 + foot, u1, v1, 0, p, 0.95, 1);
    if (win === 'none') return;
    const rows = Math.max(1, Math.round(H / row));
    const cols = Math.max(1, Math.round(W / col));
    const rh = H / rows;
    const cw = W / cols;
    for (let j = 1; j < rows; j += 1) {
      if (rows > 7 && j % 2) continue;
      base.box(f, u0, v0 + j * rh - 0.25, 0, u1, v0 + j * rh + 0.25, 0.35, trim, UNDER);
    }
    for (let i = 0; i <= cols; i += 1) {
      if (cols > 9 && i % 3) continue;
      const u = Math.min(u1 - 0.9, Math.max(u0, u0 + i * cw - 0.45));
      base.box(f, u, v0, 0, u + 0.9, v1, 0.5, trim, FR, 0.7, 1);
    }
    if (win === 'band') {
      for (let j = 0; j < rows; j += 1) {
        const a = v0 + j * rh + rh * 0.34;
        const e = v0 + j * rh + rh * 0.82;
        glass.rect(f, u0 + 0.6, a, u1 - 0.6, e, 0.06, this.p.pane);
        base.box(f, u0 + 0.4, e, 0, u1 - 0.4, e + 0.35, 0.8, trim, UNDER);
        const n = Math.round(W / 2.4);
        for (let i = 1; i < n; i += 1) base.rect(f, u0 + (W * i) / n - 0.1, a, u0 + (W * i) / n + 0.1, e, 0.12, frame);
      }
      return;
    }
    // 上まで同じ窓が続くと単調なので、窓のない階と、階段室の縦長の窓を混ぜる
    const stair = cols > 4 && rows > 4 && win !== 'louver' ? 1 + Math.floor(hash3(W, H, this.seed + 7) * (cols - 2)) : -1;
    if (stair > 0) {
      const uc = u0 + (stair + 0.5) * cw;
      glass.rect(f, uc - cw * 0.13, v0 + rh * 1.2, uc + cw * 0.13, v1 - rh * 0.5, 0.05, this.p.pane);
      base.box(f, uc - cw * 0.3, v0 + rh, 0, uc - cw * 0.16, v1 - rh * 0.35, 0.4, trim, FR, 0.75, 1);
      base.box(f, uc + cw * 0.16, v0 + rh, 0, uc + cw * 0.3, v1 - rh * 0.35, 0.4, trim, FR, 0.75, 1);
    }
    for (let j = 0; j < rows; j += 1) {
      if (rows > 4 && j > 0 && j < rows - 1 && hash3(j, W, this.seed + 3) < 0.2) {
        base.rect(f, u0 + 0.9, v0 + j * rh + 0.3, u1 - 0.9, v0 + (j + 1) * rh - 0.3, 0.04, shade(this.p.wallAlt, 0.8), 0.72, 0.9);
        continue;
      }
      for (let i = 0; i < cols; i += 1) {
        if (i === stair && j > 0) continue;
        const uc = u0 + (i + 0.5) * cw;
        const a = v0 + j * rh + rh * 0.26;
        const e = v0 + j * rh + rh * (rows > 4 && j === rows - 1 ? 0.62 : 0.8);
        const hw = cw * (win === 'slot' ? 0.1 : 0.24);
        if (hash3(uc, a, this.seed) > 0.94) continue;
        if (win === 'louver') {
          base.rect(f, uc - hw, a, uc + hw, e, 0.03, shade(dark, 0.55), 0.8);
          for (let k = 0; k < 3; k += 1) base.slant(f, uc - hw, a + ((e - a) * k) / 3, 0.3, uc + hw, a + ((e - a) * k) / 3, 0.3, uc + hw, a + ((e - a) * (k + 0.7)) / 3, 0.05, uc - hw, a + ((e - a) * (k + 0.7)) / 3, 0.05, this.p.steel);
          continue;
        }
        const kind = win === 'arch' ? 1 : win === 'pointed' ? 2 : 0;
        glass.rect(f, uc - hw, a, uc + hw, e, 0.05, this.p.pane);
        if (kind) {
          const n = this.fine ? 5 : 3;
          const r = hw * (kind === 2 ? 1.6 : 1);
          for (let k = 0; k < n; k += 1) {
            const x0 = -Math.cos((k / n) * Math.PI);
            const x1 = -Math.cos(((k + 1) / n) * Math.PI);
            const y0 = (1 - Math.abs(x0) ** (kind === 2 ? 1.35 : 2)) ** (kind === 2 ? 1 : 0.5) * r;
            const y1 = (1 - Math.abs(x1) ** (kind === 2 ? 1.35 : 2)) ** (kind === 2 ? 1 : 0.5) * r;
            glass.slantTri(f, uc, e, 0.05, uc + x1 * hw, e + y1, 0.05, uc + x0 * hw, e + y0, 0.05, this.p.pane);
            base.slant(f, uc + x0 * hw, e + y0, 0.3, uc + x1 * hw, e + y1, 0.3, uc + x1 * (hw + 0.35), e + y1 + 0.35, 0.3, uc + x0 * (hw + 0.35), e + y0 + 0.35, 0.3, trim);
          }
        } else {
          base.box(f, uc - hw - 0.25, e, 0, uc + hw + 0.25, e + 0.4, 0.5, trim, this.fine ? UNDER : Face.Front);
        }
        base.box(f, uc - hw - 0.25, a - 0.35, 0, uc + hw + 0.25, a, 0.5, trim, Face.Front);
        if (this.fine) base.rect(f, uc - 0.07, a, uc + 0.07, e, 0.09, frame);
      }
    }
  }

  crenels(u: number, w: number, d: number, dp: number, y: number, p: Paint, size = 2): void {
    const { base } = this.cell;
    for (const { f, half } of this.sides(u, w, d, dp)) {
      base.box(f, -half - 0.6, y - 1.2, -0.5, half + 0.6, y, 0.6, this.p.trim, Face.Wall);
      const n = Math.max(3, Math.round((half * 2) / size)) | 1;
      for (let i = 0; i < n; i += 2) {
        const a = -half - 0.6 + ((half * 2 + 1.2) * i) / n;
        base.box(f, a, y, -0.6, a + (half * 2 + 1.2) / n, y + size * 0.8, 0.6, p, Face.Wall | Face.Back);
      }
    }
  }

  /** 箱の建物1つ。窓、上端、屋根まで */
  mass(u: number, w: number, h: number, o: MassOptions = {}): void {
    const d = o.d ?? 0;
    const dp = o.dp ?? w * 0.7;
    const v = o.v ?? 0;
    const p = o.p ?? this.p.wall;
    const y = v + h;
    const { base } = this.cell;
    if (o.taper) {
      const k = o.taper;
      for (const { f, half } of this.sides(u, w, d, dp)) {
        const back = (half * 2 === w ? dp : w) * 0.5 * k;
        const q = half * (1 - k);
        base.slant(f, -half, v, 0, half, v, 0, q, y, -back, -q, y, -back, p, v < 1 ? 0.6 : 0.85, 1);
      }
      const t = this.plan(u, w * (1 - k), d - dp * 0.5 * k, dp * (1 - k), y);
      base.block((t.x0 + t.x1) / 2, y + 0.2, (t.z0 + t.z1) / 2, t.x1 - t.x0 + 0.8, 0.8, t.z1 - t.z0 + 0.8, this.p.trim);
      return;
    }
    for (const { f, half } of this.sides(u, w, d, dp)) {
      this.wall(f, -half, v, half, y, p, o.win ?? 'rect', (o.row ?? 4.6) / (this.rich ? 1.55 : 1), (o.col ?? 4.4) / (this.rich ? 1.4 : 1));
      if (this.rich && !o.flush && o.win !== 'none' && h > 9 && half > 4.5) this.oriels(f, half, v, h, p, o.win ?? 'rect');
      if ((this.rich || (this.fitted && f.nx === this.f.nx && f.nz === this.f.nz)) && !o.flush && h > (this.rich ? 11 : 6.5) && half > 4) this.trappings(f, half, v, h, p);
    }
    const plan = this.plan(u, w, d, dp, y);
    base.block((plan.x0 + plan.x1) / 2, y - 0.05, (plan.z0 + plan.z1) / 2, plan.x1 - plan.x0, 0.1, plan.z1 - plan.z0, this.p.roof, Face.Top);
    if (o.crown === 'crenel') this.crenels(u, w, d, dp, y, p);
    else if (o.crown !== 'none') {
      for (const { f, half } of this.sides(u, w, d, dp)) base.box(f, -half - 0.5, y - 0.9, 0, half + 0.5, y + 0.3, 0.9, this.p.trim, Face.Wall);
    }
    const roof = o.roof ?? 'none';
    if (this.rich && w > 9 && dp > 7) this.skyline(u, w, d, dp, y, roof === 'none', p);
    if (roof === 'spire') this.spire(u, w, y, { d, dp, rise: o.rise ?? w * 1.8, p: o.roofPaint });
    else if (roof === 'top') towerTop(this.cell, this.kit, plan, this.seed, 1);
    else if (roof !== 'none') roofFor(this.cell, o.roofPaint ? { ...this.kit, paints: { ...this.kit.paints, roof: o.roofPaint, cap: null } } : this.kit, plan, roof, this.seed, true);
  }

  /** 壁から張り出した縦の出窓。のっぺりした大壁に影と段差を作る */
  private oriels(f: Frame, half: number, v: number, h: number, p: Paint, win: Win): void {
    const { base } = this.cell;
    const n = Math.max(1, Math.round((half * 2) / 10));
    const sw = (half * 2) / n;
    for (let i = 0; i < n; i += 1) {
      const r = hash3(i + half, h, this.seed + f.nx * 3);
      if (r < 0.4) continue;
      const r2 = hash3(half, i, this.seed + v);
      const uc = -half + (i + 0.5) * sw;
      const hw = sw * (0.16 + r2 * 0.14);
      const a = v + (r2 > 0.55 && v < 1 ? 0 : h * (0.14 + r * 0.16));
      const e = v + h * (0.62 + r * 0.34);
      const out = 1 + r2 * 1.1;
      const g: Frame = { ...f, x: f.x + f.nx * out, z: f.z + f.nz * out };
      this.wall(g, uc - hw, a, uc + hw, e, shade(p, 0.96), win === 'band' || win === 'louver' ? win : 'rect', 3.2, Math.max(1.7, hw * 0.8));
      base.side(f, uc - hw, a, e, 0, out, p, false, 0.6, 0.85);
      base.side(f, uc + hw, a, e, 0, out, p, true, 0.6, 0.85);
      base.slant(f, uc - hw - 0.3, e, out + 0.35, uc + hw + 0.3, e, out + 0.35, uc + hw + 0.3, e + out * 0.9, 0, uc - hw - 0.3, e + out * 0.9, 0, this.p.roof);
      if (a > v + 0.5) base.slant(f, uc - hw * 0.7, a - out * 1.3, 0, uc + hw * 0.7, a - out * 1.3, 0, uc + hw, a, out, uc - hw, a, out, this.p.trim, 0.45, 0.65);
    }
  }

  /**
   * 大壁に付く大きな物。和風は階の境の庇、ほかは回廊と太い管と外階段。
   * 遠くで1画素を切る細工は足さず、影と段差が読める大きさだけを使う。下の陰は壁に塗る。
   */
  private trappings(f: Frame, half: number, v: number, h: number, p: Paint): void {
    if (this.half > 0 && f.x * f.nx + f.z * f.nz > this.half * (Math.abs(f.nx) + Math.abs(f.nz)) + 2) return;
    const { base } = this.cell;
    const { trim, steel, rust, roof, dark } = this.p;
    const { style } = this.kit;
    const roll = (k: number): number => hash3(half * 3 + k, h + v, this.seed + f.nx * 5 + f.nz * 11);
    const tiled = style === 'japanese' || style === 'alpine';
    const tiers = Math.min(3, Math.floor(h / (tiled ? 6.4 : 11)));
    for (let t = 1; t <= tiers; t += 1) {
      const y = v + (h * t) / (tiers + 1) + (roll(t) - 0.5) * 1.5;
      if (tiled) {
        const out = 2 + roll(t + 9) * 0.8;
        base.slant(f, -half - 1, y, out, half + 1, y, out, half + 0.1, y + out * 0.62, 0, -half - 0.1, y + out * 0.62, 0, roof, 0.85, 1);
        base.slant(f, -half, y - 0.3, 0, half, y - 0.3, 0, half + 1, y, out, -half - 1, y, out, trim, 0.32, 0.6);
        base.box(f, -half - 1, y - 0.14, out - 0.1, half + 1, y + 0.16, out + 0.04, trim, Face.Front);
        base.rect(f, -half, y - 2.4, half, y - 0.3, 0.03, p, 0.95, 0.42);
        continue;
      }
      const len = half * (0.9 + roll(t + 3) * 0.9);
      const a = -half + 0.4 + (half * 2 - 0.8 - len) * roll(t + 5);
      const e = a + len;
      const out = 1.25 + roll(t + 7) * 0.6;
      base.box(f, a, y - 0.35, 0, e, y, out, trim, Face.Front | Face.Top | Face.Bottom | Face.Left | Face.Right, 0.6, 1);
      base.rect(f, a, y - 2.2, e, y - 0.35, 0.03, p, 0.95, 0.4);
      base.rect(f, a, y + 0.95, e, y + 1.1, out, steel);
      base.rect(f, a, y + 0.45, e, y + 0.53, out, steel);
      const posts = Math.max(2, Math.round(len / 2.6));
      for (let i = 0; i <= posts; i += 1) {
        const u = a + ((len - 0.12) * i) / posts;
        base.rect(f, u, y, u + 0.12, y + 1, out + 0.01, steel);
      }
      for (let u = a + 0.5; u < e - 0.5; u += len / 3) base.slant(f, u, y - 1.5, 0, u + 0.3, y - 1.5, 0, u + 0.3, y - 0.35, out * 0.8, u, y - 0.35, out * 0.8, trim, 0.5, 0.8);
    }
    if (tiled || style === 'european' || style === 'desert') return;
    // 太い管。途中の輪で継ぎ、上で横へ折れる
    const pipes = half > 8 ? 2 : 1;
    for (let i = 0; i < pipes; i += 1) {
      const r = roll(i + 20);
      const w = 0.5 + r * 0.45;
      const u = -half + 1 + (half * 2 - 3) * ((i + roll(i + 22)) / pipes);
      const top = v + h * (0.55 + roll(i + 24) * 0.4);
      const skin = r > 0.5 ? rust : steel;
      base.box(f, u, v, 0, u + w, top, w * 0.9, skin, FR, 0.65, 1);
      for (let y = v + 4 + r * 2; y < top - 1; y += 6.5) base.box(f, u - 0.14, y, 0, u + w + 0.14, y + 0.32, w * 0.9 + 0.14, shade(skin, 0.7), FR);
      const way = u > 0 ? -1 : 1;
      const to = Math.max(-half + 0.5, Math.min(half - 0.5, u + way * (3 + r * 7)));
      base.box(f, Math.min(u, to), top - w, 0, Math.max(u + w, to), top, w * 0.9, skin, UNDER);
    }
    // 外階段
    if (half < 6.5 || roll(30) < 0.5) return;
    const uc = (roll(31) - 0.5) * (half * 2 - 6);
    const n = Math.min(8, Math.floor((h - 3) / 4));
    for (let i = 1; i <= n; i += 1) {
      const y = v + i * 4;
      base.box(f, uc - 1.8, y - 0.16, 0, uc + 1.8, y, 1.5, dark, UNDER, 0.8, 1);
      base.rect(f, uc - 1.8, y + 0.95, uc + 1.8, y + 1.06, 1.5, steel);
      const s = i % 2 ? 1 : -1;
      const [lo, hi] = [uc - s * 1.5, uc + s * 1.5];
      if (s > 0) base.slant(f, lo, y - 4, 1.5, lo + 0.5, y - 4, 1.5, hi, y, 1.5, hi - 0.5, y, 1.5, steel, 0.7, 0.9);
      else base.slant(f, lo - 0.5, y - 4, 1.5, lo, y - 4, 1.5, hi + 0.5, y, 1.5, hi, y, 1.5, steel, 0.7, 0.9);
    }
  }

  /** 屋上の物。平らな上端には設備、屋根のある棟には隅の小塔や煙突 */
  private skyline(u: number, w: number, d: number, dp: number, y: number, flat: boolean, p: Paint): void {
    const { base } = this.cell;
    const { style } = this.kit;
    const roll = (i: number, k: number): number => hash3(u + i * 1.3, y + k, this.seed + d);
    if (style === 'european' || style === 'brick') {
      for (const e of [-1, 1]) {
        if (roll(e, 1) < 0.45) continue;
        const r = Math.min(2, w * 0.07);
        const x = this.x(u + e * w * 0.5, d);
        const z = this.z(u + e * w * 0.5, d);
        base.lathe(x, z, [[0.2, y - r * 5], [r, y - r * 3.4], [r, y + r * 1.4], [r * 1.25, y + r * 1.5]], 9, p, true, 0, 0.7, 1);
        base.lathe(x, z, [[r * 1.3, y + r * 1.5], [0.05, y + r * 5.2]], 9, this.p.cap ?? this.p.roof);
      }
      if (!flat) return;
      const n = Math.round(w / 7);
      for (let i = 0; i < n; i += 1) {
        const c = this.plan(u - w / 2 + (w * (i + 0.5)) / n, 1.2, d - dp * (0.2 + roll(i, 2) * 0.6), 1.2, y);
        base.block((c.x0 + c.x1) / 2, y + 1.6, (c.z0 + c.z1) / 2, 1.3, 3.2, 1.3, p);
        base.block((c.x0 + c.x1) / 2, y + 3.3, (c.z0 + c.z1) / 2, 1.7, 0.3, 1.7, this.p.trim);
      }
      return;
    }
    if (!flat || style === 'japanese' || style === 'alpine') return;
    const n = Math.min(7, Math.max(2, Math.round(w / 8)));
    for (let i = 0; i < n; i += 1) {
      const r = roll(i, 3);
      const r2 = roll(i, 4);
      const bw = 2 + r * 4;
      const bh = 1.6 + r2 * 3.4;
      const bu = u - w / 2 + bw / 2 + 0.5 + (w - bw - 1) * ((i + r2 * 0.6) / n);
      const bd = d - 1.5 - (dp - bw - 3) * r;
      const x = this.x(bu, bd - bw / 2);
      const z = this.z(bu, bd - bw / 2);
      if (style === 'desert') {
        if (r > 0.5) domeOn(this.cell, this.kit, x, z, y, bw * 0.5, r2 > 0.6 ? this.p.accent : this.p.wallAlt, false, 0.5);
        else base.block(x, y + bh, z, bw * 0.6, bh * 2, bw * 0.6, p);
        continue;
      }
      if (r2 > 0.72) {
        // 鉄塔と避雷針
        this.truss([bu, y, bd], [bu, y + 7 + r * 8, bd], 1, this.p.steel, 5);
        continue;
      }
      if (r > 0.66) {
        base.lathe(x, z, [[bw * 0.42, y], [bw * 0.42, y + bh], [bw * 0.3, y + bh + 0.6], [0.02, y + bh + 0.7]], 10, this.p.steel, true, 0, 0.7, 1);
        continue;
      }
      base.block(x, y + bh / 2, z, bw, bh, bw * 0.8, i % 2 ? p : this.p.wallAlt, Face.All & ~Face.Bottom, 0.65, 1);
      base.block(x, y + bh + 0.12, z, bw + 0.4, 0.24, bw * 0.8 + 0.4, this.p.trim);
    }
  }

  /** とがった屋根。隅に小塔 */
  spire(u: number, w: number, v: number, o: { d?: number; dp?: number; rise?: number; p?: Paint | undefined; pins?: boolean } = {}): void {
    const d = o.d ?? 0;
    const dp = o.dp ?? w;
    const rise = o.rise ?? w * 1.8;
    steepHip(this.cell, this.kit, this.plan(u, w, d, dp, v), w * 0.05, rise, o.p ?? this.p.cap ?? this.p.roof);
    if (o.pins === false) return;
    for (const a of [-1, 1]) {
      for (const e of [0, 1]) {
        const x = this.x(u + a * w * 0.47, d - dp * (0.03 + 0.94 * e));
        const z = this.z(u + a * w * 0.47, d - dp * (0.03 + 0.94 * e));
        this.cell.base.lathe(x, z, [[w * 0.07, v - w * 0.3], [w * 0.09, v], [w * 0.09, v + w * 0.3], [0.05, v + w * 0.3 + rise * 0.3]], 6, this.p.trim, false);
      }
    }
  }

  /** 円い塔 */
  round(u: number, r: number, h: number, o: { d?: number; v?: number; p?: Paint; cap?: 'cone' | 'dome' | 'crenel' | 'flat' | 'none'; capH?: number; capPaint?: Paint; n?: number; win?: boolean; flare?: number; rows?: number } = {}): void {
    const d = o.d ?? -r;
    const v = o.v ?? 0;
    const p = o.p ?? this.p.wall;
    const n = o.n ?? 16;
    const cx = this.x(u, d);
    const cz = this.z(u, d);
    const y = v + h;
    const fl = o.flare ?? 0;
    const { base, glass } = this.cell;
    const prof: Array<[number, number]> = [[r * (1 + fl), v]];
    if (fl) for (let i = 1; i < 6; i += 1) prof.push([r * (1 + fl * (1 - i / 6) ** 2.2), v + (h * i) / 6]);
    prof.push([r, y - h * 0.06], [r * 1.08, y - h * 0.045], [r * 1.08, y]);
    base.lathe(cx, cz, prof, n, p, n > 10, 0, v < 1 ? 0.6 : 0.85, 1);
    base.disc(cx, y, cz, r * 1.08, n, this.p.trim);
    const rows = o.rows ?? Math.max(1, Math.round(h / 9));
    for (let j = 1; j < rows; j += 1) base.lathe(cx, cz, [[r * (1 + fl * (1 - j / rows) ** 2.2) * 1.02, v + (h * j) / rows - 0.3], [r * (1 + fl * (1 - j / rows) ** 2.2) * 1.05, v + (h * j) / rows], [r * (1 + fl * (1 - j / rows) ** 2.2) * 1.0, v + (h * j) / rows + 0.35]], n, this.p.trim);
    if (o.win !== false && fl < 0.2) {
      const k = Math.max(5, Math.round(r * 1.1));
      for (let j = 0; j < rows; j += 1) {
        for (let i = 0; i < k; i += 1) {
          const a = Math.atan2(this.f.nz, this.f.nx) + ((i + 0.5) / k - 0.5) * Math.PI;
          const g = frameAt(cx + Math.cos(a) * r * 1.005, cz + Math.sin(a) * r * 1.005, Math.cos(a), Math.sin(a));
          const a0 = v + (h * (j + 0.34)) / rows;
          const a1 = v + (h * (j + 0.72)) / rows;
          const hw = Math.min(0.9, r * 0.13);
          glass.rect(g, -hw, a0, hw, a1, 0.12, this.p.pane);
          base.box(g, -hw - 0.25, a1, 0, hw + 0.25, a1 + 0.5, 0.45, this.p.trim, FTB);
          base.box(g, -hw - 0.25, a0 - 0.4, 0, hw + 0.25, a0, 0.45, this.p.trim, FTB);
        }
      }
    }
    const capH = o.capH ?? r * 2.2;
    const cp = o.capPaint ?? this.p.cap ?? this.p.roof;
    if (o.cap === 'cone') base.lathe(cx, cz, [[r * 1.2, y - 0.2], [r * 0.72, y + capH * 0.36], [r * 0.3, y + capH * 0.74], [0.03, y + capH]], n, cp, n > 10);
    else if (o.cap === 'dome') domeOn(this.cell, this.kit, cx, cz, y, r * 0.98, cp, true, 0.2);
    else if (o.cap === 'crenel') {
      const k = Math.max(8, Math.round(r * 2.4));
      for (let i = 0; i < k; i += 1) {
        const a = (i / k) * Math.PI * 2;
        const g = frameAt(cx + Math.cos(a) * r * 1.1, cz + Math.sin(a) * r * 1.1, Math.cos(a), Math.sin(a));
        base.box(g, -r * 0.16, y, -0.8, r * 0.16, y + Math.min(2.4, r * 0.35), 0, p, Face.Wall | Face.Back);
      }
    }
  }

  dome(u: number, r: number, v: number, o: { d?: number; p?: Paint; drum?: number } = {}): void {
    const d = o.d ?? -r;
    domeOn(this.cell, this.kit, this.x(u, d), this.z(u, d), v, r, o.p ?? this.p.cap ?? this.p.roof, false, o.drum ?? 0.35);
  }

  /** 中まで抜けて見えるアーチの列 */
  arches(u: number, w: number, h: number, n: number, o: { d?: number; dp?: number; v?: number; p?: Paint; arch?: 1 | 2; pier?: number; lit?: boolean; open?: boolean; back?: number } = {}): void {
    const { base, glow } = this.cell;
    const p = o.p ?? this.p.wall;
    const v = o.v ?? 0;
    const d = o.d ?? 0;
    const dp = o.dp ?? 6;
    // 奥の板を手前へ出す量。後ろに建つ壁と同じ面だとちらつき、壁の窓枠(0.5)や出窓が板を突き抜ける
    const back = o.back ?? 0.6;
    const f = frameAt(this.x(u, d), this.z(u, d), this.f.nx, this.f.nz);
    const arch = o.arch ?? 1;
    const bw = w / n;
    const pier = bw * (o.pier ?? 0.22);
    const y = v + h;
    const segs = 10;
    for (let i = 0; i < n; i += 1) {
      const a = -w / 2 + i * bw;
      const e = a + bw;
      const o0 = a + pier / 2;
      const o1 = e - pier / 2;
      const ow = o1 - o0;
      const uc = (o0 + o1) / 2;
      const rise = Math.min(h * 0.55, arch === 2 ? ow * 0.87 : ow / 2);
      const spring = y - Math.max(0.6, h * 0.08) - rise;
      base.rect(f, a, v, o0, y, 0, p, v < 1 ? 0.6 : 0.85, 1);
      base.rect(f, o1, v, e, y, 0, p, v < 1 ? 0.6 : 0.85, 1);
      base.side(f, o0, v, spring, -dp, 0, p, true, 0.35, 0.8);
      base.side(f, o1, v, spring, -dp, 0, p, false, 0.35, 0.8);
      const at = (k: number): [number, number] => {
        const t = -Math.cos((k / segs) * Math.PI);
        const q = Math.abs(t);
        const hh = arch === 2 ? Math.sqrt(Math.max(0, ow * ow - (ow / 2 + (q * ow) / 2) ** 2)) / (ow * 0.866) : Math.sqrt(1 - t * t);
        return [uc + (t * ow) / 2, spring + hh * rise];
      };
      for (let k = 0; k < segs; k += 1) {
        const [a0, b0] = at(k);
        const [a1, b1] = at(k + 1);
        base.slant(f, a0, b0, 0, a1, b1, 0, a1, y, 0, a0, y, 0, p, 0.95, 1);
        base.slant(f, a0, b0, -dp, a1, b1, -dp, a1, b1, 0, a0, b0, 0, p, 0.3, 0.75);
      }
      if (Math.abs(rise - (arch === 2 ? ow * 0.866 : ow / 2)) < 0.4) archBand(base, f, uc, spring, ow, arch, Math.min(1.4, ow * 0.1), 0, 0.35, this.p.trim, segs);
      if (!o.open) base.rect(f, o0, v, o1, y - 0.3, -dp + back, shade(p, 0.3), 0.35, 0.6);
      if (o.lit) glow.rect(f, uc - ow * 0.28, v + 1, uc + ow * 0.28, spring, -dp + back + 0.2, this.p.glow, 0.5, 0.18);
    }
    base.box(f, -w / 2 - 0.3, y - 0.2, -dp, w / 2 + 0.3, y + 0.8, 0.7, this.p.trim, Face.Wall);
    base.side(f, -w / 2, v, y, -dp, 0, p, false, 0.8);
    base.side(f, w / 2, v, y, -dp, 0, p, true, 0.8);
  }

  /** 大階段 */
  steps(u: number, w: number, h: number, o: { d?: number; run?: number; v?: number; p?: Paint; n?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? 0;
    const v = o.v ?? 0;
    const run = o.run ?? h * 1.5;
    const n = o.n ?? Math.min(14, Math.max(4, Math.round(h / 0.9)));
    const p = o.p ?? this.p.stone;
    const f = frameAt(this.x(u, d), this.z(u, d), this.f.nx, this.f.nz);
    for (let i = 0; i < n; i += 1) {
      base.box(f, -w / 2, v, -2, w / 2, v + (h * (i + 1)) / n, run * (1 - i / n), p, Face.Front | Face.Top, 0.7, 1);
    }
    for (const e of [-1, 1]) {
      const a = e > 0 ? w / 2 : -w / 2 - w * 0.06;
      base.box(f, a, v, -2, a + w * 0.06, v + h * 0.55, run, this.p.trim, Face.Wall, 0.7, 1);
      base.box(f, a, v + h * 0.55, -2, a + w * 0.06, v + h * 1.08, run * 0.5, this.p.trim, Face.Wall);
    }
  }

  /** 岩の土台 */
  cliff(u: number, w: number, h: number, o: { d?: number; dp?: number; p?: Paint; v?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? 0;
    const dp = o.dp ?? w * 0.7;
    const v0 = o.v ?? 0;
    const p = o.p ?? paint('rock', this.kit.style === 'infernal' ? '#57504f' : this.kit.style === 'desert' ? '#dcae82' : '#b4b0a6');
    const n = Math.max(12, Math.round((w + dp) / 5));
    const rows = Math.max(3, Math.round(h / 6));
    const cu = u;
    const cd = d - dp / 2;
    // 縦の柱が並ぶ岩。列ごとの出入りを主に、段ごとの欠けを少し足す
    const jut = (i: number, j: number): number => hash3((i % n) * 1.7, 2.3, this.seed) * 0.62 + hash3((i % n) * 1.7, j * 2.3, this.seed) * 0.38;
    const pt = (i: number, j: number): [number, number, number] => {
      const a = ((i % n) / n) * Math.PI * 2;
      const t = j / rows;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // 角の丸い四角から、上へ行くほど絞る
      const q = 1 / Math.max(Math.abs(c), Math.abs(s)) ** 0.72;
      const k = q * (1 - t * 0.26) * (0.86 + jut(i, j) * 0.34);
      return [
        this.x(cu + c * (w / 2) * k, cd + s * (dp / 2) * k),
        v0 + h * (j === rows ? 1 : Math.min(0.97, t + (hash3((i % n) * 0.9, j, this.seed + 3) - 0.5) * 0.12)) * (j === 0 ? 0 : 1),
        this.z(cu + c * (w / 2) * k, cd + s * (dp / 2) * k),
      ];
    };
    // 面ごとに明るさを変えると紙を折った形に見える。法線と陰を頂点で決めて隣とつなぐ
    const at = (i: number, j: number): number => {
      const [x, y, z] = pt(i, j);
      const l = pt(i + n - 1, j);
      const r = pt(i + 1, j);
      const d = pt(i, Math.max(0, j - 1));
      const u = pt(i, Math.min(rows, j + 1));
      const ax = l[0] - r[0];
      const ay = l[1] - r[1];
      const az = l[2] - r[2];
      const bx = u[0] - d[0];
      const by = u[1] - d[1];
      const bz = u[2] - d[2];
      let nx = by * az - bz * ay;
      let ny = bz * ax - bx * az;
      let nz = bx * ay - by * ax;
      const out = (x - this.x(cu, cd)) * nx + (z - this.z(cu, cd)) * nz < 0 ? -1 : 1;
      const len = (Math.hypot(nx, ny, nz) || 1) * out;
      nx /= len;
      ny /= len;
      nz /= len;
      // 出た柱は明るく、間の割れ目は暗い。高さごとの地層の色も重ねる
      const crack = jut(i, j) - (jut(i + n - 1, j) + jut(i + 1, j)) / 2;
      const band = hash3(Math.floor((y + jut(i, 1) * 5) / 4.5), 5, this.seed);
      const k = (0.84 + crack * 0.75 + (band - 0.5) * 0.3) * (j === 0 ? 0.6 : 1);
      return base.vertex(x, y, z, nx, ny, nz, i * 1.15, y * 0.2, p, Math.min(1.15, Math.max(0.38, k)));
    };
    base.reserve((n + 1) * (rows + 1), n * rows * 6);
    const ids = Array.from({ length: rows + 1 }, (_, j) => Array.from({ length: n + 1 }, (_u, i) => at(i, j)));
    for (let j = 0; j < rows; j += 1) {
      for (let i = 0; i < n; i += 1) {
        const a = ids[j]![i]!;
        const b = ids[j]![i + 1]!;
        const c = ids[j + 1]![i + 1]!;
        const e = ids[j + 1]![i]!;
        base.tri(b, a, e);
        base.tri(b, e, c);
      }
    }
    const top = this.p.cap ?? paint(this.kit.art.groundAlt.surface === 'grass' ? 'grass' : 'rock', '#b5b29c');
    base.disc(this.x(cu, cd), v0 + h - 0.3, this.z(cu, cd), Math.min(w, dp) * 0.42, 14, top);
  }

  /** 重ね屋根の塔 */
  pagoda(u: number, w: number, n: number, o: { d?: number; v?: number; fh?: number; k?: number } = {}): void {
    const d = o.d ?? 0;
    const fh = o.fh ?? 6;
    const k = o.k ?? 0.86;
    let y = o.v ?? 0;
    let s = w;
    for (let i = 0; i < n; i += 1) {
      const back = (w - s) / 2;
      this.mass(u, s, fh, { d: d - back, dp: s, v: y, crown: 'none', col: 3.2, row: fh, p: i % 2 ? this.p.wallAlt : this.p.wall, roof: 'none' });
      // 下の屋根のむくりとの間に隙間が空かないよう、壁を屋根の中まで下ろす
      if (i > 0) this.mass(u, s, s * 0.2, { d: d - back, dp: s, v: y - s * 0.2, crown: 'none', win: 'none', roof: 'none', p: this.p.beam });
      const plan = this.plan(u, s, d - back, s, y + fh);
      roofFor(this.cell, this.kit, plan, 'irimoya', this.seed + i, true);
      if (i < n - 1) y += fh + s * 0.16;
      s *= k;
    }
    const x = this.x(u, d - w / 2);
    const z = this.z(u, d - w / 2);
    const top = y + fh + (s / k) * 0.42;
    this.cell.base.lathe(x, z, [[0.5, top - 1], [0.9, top], [0.3, top + 1], [0.7, top + 2], [0.25, top + 3], [0.55, top + 4], [0.05, top + 9]], 8, this.p.accent);
  }

  /** トラスの柱や梁。w は断面 */
  truss(a: readonly [number, number, number], b: readonly [number, number, number], w: number, p: Paint = this.p.steel, n?: number): void {
    const { base } = this.cell;
    const A = [this.x(a[0], a[2]), a[1], this.z(a[0], a[2])] as const;
    const B = [this.x(b[0], b[2]), b[1], this.z(b[0], b[2])] as const;
    const len = Math.hypot(B[0] - A[0], B[1] - A[1], B[2] - A[2]);
    const k = n ?? Math.max(2, Math.round(len / (w * 1.3)));
    const dir = [(B[0] - A[0]) / len, (B[1] - A[1]) / len, (B[2] - A[2]) / len] as const;
    const up = Math.abs(dir[1]) > 0.9;
    const s = up ? [1, 0, 0] as const : [-dir[2], 0, dir[0]] as const;
    const t = [dir[1] * s[2] - dir[2] * s[1], dir[2] * s[0] - dir[0] * s[2], dir[0] * s[1] - dir[1] * s[0]] as const;
    const P = (q: number, i: number, j: number): [number, number, number] => [
      A[0] + dir[0] * q * len + (s[0] * i + t[0] * j) * w * 0.5,
      A[1] + dir[1] * q * len + (s[1] * i + t[1] * j) * w * 0.5,
      A[2] + dir[2] * q * len + (s[2] * i + t[2] * j) * w * 0.5,
    ];
    const r = w * 0.07;
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
    for (const [i, j] of ring) base.tube(...P(0, i, j), ...P(1, i, j), r, 4, p);
    for (let q = 0; q < k; q += 1) {
      for (let e = 0; e < 4; e += 1) {
        const [i, j] = ring[e]!;
        const [i1, j1] = ring[(e + 1) % 4]!;
        if (q % 2) base.tube(...P(q / k, i, j), ...P((q + 1) / k, i1, j1), r * 0.7, 3, p);
        else base.tube(...P((q + 1) / k, i, j), ...P(q / k, i1, j1), r * 0.7, 3, p);
      }
    }
  }

  tube(a: readonly [number, number, number], b: readonly [number, number, number], r: number, p: Paint = this.p.steel, n = 8, r1 = r): void {
    this.cell.base.tube(this.x(a[0], a[2]), a[1], this.z(a[0], a[2]), this.x(b[0], b[2]), b[1], this.z(b[0], b[2]), r, n, p, 1, r1);
  }

  beam(a: readonly [number, number, number], b: readonly [number, number, number], w: number, h: number, p: Paint = this.p.trim): void {
    this.cell.base.beam(this.x(a[0], a[2]), a[1], this.z(a[0], a[2]), this.x(b[0], b[2]), b[1], this.z(b[0], b[2]), w, h, p);
  }

  /** 煙突。帯と頂の灯り */
  stack(u: number, r: number, h: number, o: { d?: number; v?: number; p?: Paint; bands?: string | null; taper?: number } = {}): void {
    const d = o.d ?? -r;
    const v = o.v ?? 0;
    const p = o.p ?? this.p.concrete;
    const x = this.x(u, d);
    const z = this.z(u, d);
    const k = o.taper ?? 0.68;
    const at = (t: number): [number, number] => [r * (1 + (k - 1) * t), v + h * t];
    if (o.bands === undefined || o.bands === null) {
      this.cell.base.lathe(x, z, [at(0), at(0.96), [r * k * 1.12, v + h * 0.965], [r * k * 1.12, v + h]], 14, p, true, 0, 0.6, 1);
    } else {
      this.cell.base.lathe(x, z, [at(0), at(0.55)], 14, p, true, 0, 0.6, 1);
      for (let i = 0; i < 5; i += 1) this.cell.base.lathe(x, z, [at(0.55 + i * 0.09), at(0.64 + i * 0.09)], 14, i % 2 ? tinted(p, '#f0ece2', 0.8) : { ...tinted(p, o.bands, 0.9), s: paint('metal_painted').s });
    }
    this.cell.base.disc(x, v + h * 0.995, z, r * k * 0.95, 14, shade(this.p.dark, 0.4));
    for (const t of [0.5, 0.98]) this.beacon(u, v + h * t, d + r);
  }

  beacon(u: number, v: number, d: number): void {
    this.cell.glow.lathe(this.x(u, d), this.z(u, d), [[0.02, v - 0.4], [0.4, v], [0.02, v + 0.4]], 6, tinted(this.p.glow, '#ff2a18', 0.95), true, 0, 0.8);
  }

  /** 正面を向いた輪。観覧車、水車、時計の縁 */
  ring(u: number, v: number, r: number, t: number, o: { d?: number; p?: Paint; depth?: number; n?: number; from?: number; to?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? 0;
    const n = o.n ?? 28;
    const p = o.p ?? this.p.steel;
    const dp = o.depth ?? t;
    const f = this.f;
    const a0 = o.from ?? 0;
    const a1 = o.to ?? Math.PI * 2;
    for (let i = 0; i < n; i += 1) {
      const t0 = a0 + ((a1 - a0) * i) / n;
      const t1 = a0 + ((a1 - a0) * (i + 1)) / n;
      const c0 = Math.cos(t0);
      const s0 = Math.sin(t0);
      const c1 = Math.cos(t1);
      const s1 = Math.sin(t1);
      base.slant(f, u + c0 * r, v + s0 * r, d, u + c0 * (r + t), v + s0 * (r + t), d, u + c1 * (r + t), v + s1 * (r + t), d, u + c1 * r, v + s1 * r, d, p);
      base.slant(f, u + c0 * (r + t), v + s0 * (r + t), d, u + c0 * (r + t), v + s0 * (r + t), d - dp, u + c1 * (r + t), v + s1 * (r + t), d - dp, u + c1 * (r + t), v + s1 * (r + t), d, p, 0.9);
      base.slant(f, u + c0 * r, v + s0 * r, d - dp, u + c0 * r, v + s0 * r, d, u + c1 * r, v + s1 * r, d, u + c1 * r, v + s1 * r, d - dp, p, 0.6);
    }
  }

  spokes(u: number, v: number, r: number, n: number, t: number, o: { d?: number; p?: Paint } = {}): void {
    const d = o.d ?? 0;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2;
      this.tube([u, v, d], [u + Math.cos(a) * r, v + Math.sin(a) * r, d], t, o.p ?? this.p.steel, 4);
    }
  }

  /** 光る看板。暗い枠と、字の画に見える桟を載せる。縦長なら縦に、横長なら横に字を並べる */
  sign(u0: number, v0: number, u1: number, v1: number, d: number, p: Paint, seed: number): void {
    const { base, glow } = this.cell;
    const f = this.f;
    const s = Math.min(u1 - u0, v1 - v0);
    const t = s * 0.07;
    glow.rect(f, u0, v0, u1, v1, d, p, 0.5, 0.68);
    base.rect(f, u0 - t, v0 - t, u1 + t, v1 + t, d - 0.06, this.p.dark);
    const tall = v1 - v0 > u1 - u0;
    const n = Math.max(1, Math.floor(Math.max(u1 - u0, v1 - v0) / (s * 1.02)));
    const ink = shade(this.p.dark, 0.6);
    for (let i = 0; i < n; i += 1) {
      const step = ((i + 0.5) / n) * (tall ? v1 - v0 : u1 - u0);
      const cu = tall ? (u0 + u1) / 2 : u0 + step;
      const cv = tall ? v1 - step : (v0 + v1) / 2;
      const r = s * 0.36;
      for (let k = 0; k < 3; k += 1) {
        const w = r * (0.55 + hash3(seed, i, k) * 0.45);
        const v = cv + r * (0.78 - k * (0.62 + hash3(i, k, seed) * 0.2));
        base.rect(f, cu - w, v - t * 0.8, cu + w, v + t * 0.8, d + 0.05, ink);
      }
      const x = cu + r * (hash3(seed, i, 9) - 0.5) * 0.9;
      base.rect(f, x - t * 0.8, cv - r, x + t * 0.8, cv + r, d + 0.06, ink);
    }
  }

  /** 光る文字盤 */
  clock(u: number, v: number, r: number, d: number): void {
    const { base, glow } = this.cell;
    const f = this.f;
    const n = 24;
    for (let i = 0; i < n; i += 1) {
      const t0 = (i / n) * Math.PI * 2;
      const t1 = ((i + 1) / n) * Math.PI * 2;
      glow.slantTri(f, u + Math.cos(t0) * r, v + Math.sin(t0) * r, d, u + Math.cos(t1) * r, v + Math.sin(t1) * r, d, u, v, d, this.p.glow, 0.34, 0.74);
    }
    this.ring(u, v, r, r * 0.14, { d: d + 0.5, depth: 0.8, p: this.p.trim });
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      base.slant(f, u + Math.cos(a - 0.03) * r * 0.78, v + Math.sin(a - 0.03) * r * 0.78, d + 0.1, u + Math.cos(a - 0.03) * r * 0.95, v + Math.sin(a - 0.03) * r * 0.95, d + 0.1, u + Math.cos(a + 0.03) * r * 0.95, v + Math.sin(a + 0.03) * r * 0.95, d + 0.1, u + Math.cos(a + 0.03) * r * 0.78, v + Math.sin(a + 0.03) * r * 0.78, d + 0.1, this.p.dark);
    }
    this.beam([u, v, d + 0.3], [u + r * 0.45, v + r * 0.3, d + 0.3], r * 0.07, r * 0.07, this.p.dark);
    this.beam([u, v, d + 0.3], [u - r * 0.15, v + r * 0.75, d + 0.3], r * 0.05, r * 0.05, this.p.dark);
  }

  /** 正面が大きく開いた、かまぼこ形の大屋根 */
  vault(u: number, w: number, h: number, dp: number, o: { d?: number; v?: number; p?: Paint; ribs?: number; glass?: boolean; wall?: number; front?: Paint } = {}): void {
    const { base, glass } = this.cell;
    const d = o.d ?? 0;
    const v = (o.v ?? 0) + (o.wall ?? 0);
    const p = o.p ?? this.p.roof;
    const n = 18;
    const f = frameAt(this.x(u, d), this.z(u, d), this.f.nx, this.f.nz);
    const hw = w / 2;
    const at = (i: number, k = 1): [number, number] => [-Math.cos((i / n) * Math.PI) * hw * k, v + Math.sin((i / n) * Math.PI) * h * k];
    if (o.wall) for (const e of this.sides(u, w, d, dp)) if (e.half * 2 !== w) this.wall(e.f, -e.half, o.v ?? 0, e.half, v, this.p.wall, 'rect', 6, 6);
    for (let i = 0; i < n; i += 1) {
      const [a0, b0] = at(i);
      const [a1, b1] = at(i + 1);
      const [c0, e0] = at(i, 0.94);
      const [c1, e1] = at(i + 1, 0.94);
      base.slant(f, a0, b0, 0, a1, b1, 0, a1, b1, -dp, a0, b0, -dp, p, 0.95);
      base.slant(f, a0, b0, 0, c0, e0, 0, c1, e1, 0, a1, b1, 0, this.p.trim);
      base.slant(f, c0, e0, -6, c1, e1, -6, c1, e1, 0, c0, e0, 0, p, 0.4);
      if (o.front) base.slantTri(f, 0, v, -6, c1, e1, -6, c0, e0, -6, o.front, 0.8);
      else if (o.glass !== false) {
        // 昼の大ガラスに部屋の灯りを映すと、四角い紙を貼ったように見える。空を映した1枚の面にする
        if (this.kit.art.litWindows >= 0.4) glass.slantTri(f, 0, v, -6, c1, e1, -6, c0, e0, -6, this.p.pane);
        else base.slantTri(f, c1, e1, -6, c0, e0, -6, 0, v, -6, SKY_GLASS, 1.1, 0.5);
      }
    }
    // 温室の桟。丸みの外側を奥へ通す
    if (o.front) {
      for (let i = 1; i < n; i += 1) {
        const [a, b] = at(i, 1.012);
        this.tube([u + a, b, d], [u + a, b, d - dp], 0.16, this.p.trim, 4);
      }
    }
    if (o.glass !== false) {
      for (let i = 1; i < 9; i += 1) {
        const t = -1 + (i * 2) / 9;
        this.tube([u + t * hw * 0.94, v, d - 5.7], [u + t * hw * 0.94, v + Math.sqrt(1 - t * t) * h * 0.94, d - 5.7], 0.22, this.p.frame, 4);
      }
      for (const q of [0.3, 0.6]) this.tube([u - hw * 0.94 * Math.sqrt(1 - q * q), v + h * 0.94 * q, d - 5.7], [u + hw * 0.94 * Math.sqrt(1 - q * q), v + h * 0.94 * q, d - 5.7], 0.22, this.p.frame, 4);
      if (o.wall) base.rect(f, -hw, o.v ?? 0, hw, v, -6, shade(this.p.wall, 0.5), 0.5);
    }
    const ribs = o.ribs ?? 6;
    for (let r = 0; r < ribs; r += 1) {
      const dd = -((r + 0.5) * dp) / ribs;
      for (let i = 0; i < n; i += 1) {
        const [a0, b0] = at(i, 1.025);
        const [a1, b1] = at(i + 1, 1.025);
        base.slant(f, a0, b0, dd + 0.5, a1, b1, dd + 0.5, a1, b1, dd - 0.5, a0, b0, dd - 0.5, this.p.trim);
        const [c0, e0] = at(i, 0.99);
        const [c1, e1] = at(i + 1, 0.99);
        base.slant(f, c0, e0, dd + 0.5, a0, b0, dd + 0.5, a1, b1, dd + 0.5, c1, e1, dd + 0.5, this.p.trim, 0.8);
        base.slant(f, a0, b0, dd + 0.5, c0, e0, dd + 0.5, c1, e1, dd + 0.5, a1, b1, dd + 0.5, this.p.trim, 0.8);
      }
    }
  }

  /** 外へ反った花びらの板を輪に並べた冠。板は枠と、奥まったガラス */
  crown(u: number, v: number, r: number, h: number, n: number, o: { d?: number; p?: Paint; pane?: Paint; phase?: number; open?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? -r;
    const p = o.p ?? this.p.trim;
    const pane = o.pane ?? this.p.pane;
    const cx = this.x(u, d);
    const cz = this.z(u, d);
    const w = ((Math.PI * 2 * r) / n) * 0.96;
    const k = o.open ?? 0.34;
    const prof = [[0.5, 0, 0], [0.62, 0.34, k * 0.8], [0.56, 0.6, k], [0.34, 0.82, k * 0.82], [0.02, 1, k * 0.4]] as const;
    for (let i = 0; i < n; i += 1) {
      const a = (o.phase ?? 0) + (i / n) * Math.PI * 2;
      const f = frameAt(cx + Math.cos(a) * r, cz + Math.sin(a) * r, Math.cos(a), Math.sin(a));
      for (let j = 0; j < prof.length - 1; j += 1) {
        const [w0, v0, d0] = prof[j]!;
        const [w1, v1, d1] = prof[j + 1]!;
        const y0 = v + v0 * h;
        const y1 = v + v1 * h;
        const e0 = d0 * r;
        const e1 = d1 * r;
        for (const s of [-1, 1]) {
          const q0 = [s * w0 * w, s * w0 * w * 0.62].sort((m, z) => m - z) as [number, number];
          const q1 = [s * w1 * w, s * w1 * w * 0.62].sort((m, z) => m - z) as [number, number];
          base.slant(f, q0[0], y0, e0 + 0.35, q0[1], y0, e0 + 0.35, q1[1], y1, e1 + 0.35, q1[0], y1, e1 + 0.35, p, 0.8, 1);
        }
        base.slant(f, -w0 * w * 0.64, y0, e0, w0 * w * 0.64, y0, e0, w1 * w * 0.64, y1, e1, -w1 * w * 0.64, y1, e1, pane, 0.75, 1);
        base.slant(f, w0 * w, y0, e0 - 0.2, -w0 * w, y0, e0 - 0.2, -w1 * w, y1, e1 - 0.2, w1 * w, y1, e1 - 0.2, p, 0.5, 0.75);
        base.slant(f, -0.22, y0, e0 + 0.5, 0.22, y0, e0 + 0.5, 0.22 * (w1 + 0.4), y1, e1 + 0.5, -0.22 * (w1 + 0.4), y1, e1 + 0.5, p, 0.9, 1);
      }
    }
  }

  /** 円形の外壁を、アーチの段で囲む。gap は崩れた所(角度の比)。crown は崩れていない所の上に載せる物 */
  arena(
    u: number, r: number, tiers: number, th: number,
    o: { d?: number; n?: number; p?: Paint; gap?: readonly [number, number]; v?: number; lit?: boolean; crown?: (on: Builder, i: number, top: number) => void } = {},
  ): void {
    const d = o.d ?? -r;
    const n = o.n ?? 22;
    const cx = this.x(u, d);
    const cz = this.z(u, d);
    const start = Math.atan2(this.f.nz, this.f.nx);
    for (let i = 0; i < n; i += 1) {
      const q = (i + 0.5) / n;
      const a = start + (q - 0.5) * Math.PI * 1.5;
      const g = frameAt(cx + Math.cos(a) * r, cz + Math.sin(a) * r, Math.cos(a), Math.sin(a));
      const w = 2 * r * Math.sin((Math.PI * 1.5) / n / 2) * 1.02;
      let levels = tiers;
      if (o.gap && q > o.gap[0] && q < o.gap[1]) levels = Math.max(1, Math.round(tiers * (0.25 + hash3(i, this.seed, 3) * 0.5)));
      const own = new Builder(this.kit, g, this.seed + i);
      (own as { cell: Cell }).cell = this.cell;
      for (let j = 0; j < levels; j += 1) own.arches(0, w, th, 1, { v: (o.v ?? 0) + j * th, p: o.p ?? this.p.wall, pier: 0.34, dp: 5, lit: o.lit ?? false });
      if (levels === tiers) o.crown?.(own, i, (o.v ?? 0) + tiers * th);
    }
  }

  /** 流れ落ちる水か溶岩。升目の角を揺らし、升目ごとに明るさを変えて、板に見えないようにする */
  fall(u: number, w: number, v0: number, v1: number, o: { d?: number; lava?: boolean } = {}): void {
    const d = o.d ?? 0;
    const { base, glow } = this.cell;
    const cols = Math.max(4, Math.round(w / 0.6));
    const rows = Math.max(5, Math.round((v1 - v0) / 1.5));
    const roll = (i: number, k: number): number => hash3(i * 1.7 + u, k * 2.3 + v1, this.seed);
    // 下へ行くほど広がり、両端はちぎれる
    const at = (i: number, k: number): [number, number, number] => {
      const q = k / rows;
      const edge = i === 0 || i === cols;
      const x = (i / cols - 0.5) * w * (1.25 - q * 0.45) + (roll(i, k) - 0.5) * (edge ? 1.5 : 0.7);
      return [u + x, v0 + (v1 - v0) * q + (k === 0 || k === rows ? 0 : (roll(k, i) - 0.5) * 1.1), d + (1 - q) * 1.4 + roll(i + 3, k) * 0.5 - (edge ? 0.5 : 0)];
    };
    if (o.lava) {
      // 流れは縦の筋。熱さを頂点で決めてつなぎ、冷えた皮は筋と筋の間と両端に残す
      const stops = [[0, '#1a0a06'], [0.3, '#5e1204'], [0.55, '#d8360a'], [0.8, '#ff6a1c'], [1, '#ffb050']] as const;
      const hue = (q: number): Paint => {
        const i = Math.max(1, stops.findIndex(([s]) => s >= q));
        const [s0, c0] = stops[i - 1]!;
        const [s1, c1] = stops[i]!;
        return tinted(tinted(this.p.glow, c0, 1), c1, (q - s0) / (s1 - s0));
      };
      glow.reserve((cols + 1) * (rows + 1), cols * rows * 6);
      const ids = Array.from({ length: cols + 1 }, (_, i) => Array.from({ length: rows + 1 }, (_u, k) => {
        const [a, b, c] = at(i, k);
        const side = Math.min(1, Math.min(i, cols - i) / 1.4);
        const q = Math.min(1, Math.max(0, (roll(i, 50) * 0.5 + roll(i, Math.floor(k / 3) + 9) * 0.3 + roll(i, k + 70) * 0.16 + (k / rows) * 0.18) * (0.25 + 0.75 * side)));
        return glow.vertex(this.x(a, c), b, this.z(a, c), this.f.nx, 0, this.f.nz, 0, 0, hue(q), 0.4 + q * 0.28);
      }));
      for (let i = 0; i < cols; i += 1) {
        for (let k = 0; k < rows; k += 1) {
          glow.tri(ids[i]![k]!, ids[i + 1]![k]!, ids[i + 1]![k + 1]!);
          glow.tri(ids[i]![k]!, ids[i + 1]![k + 1]!, ids[i]![k + 1]!);
        }
      }
      return;
    }
    // 水も縦の筋。四角ごとに明るさを変えると、氷の塊を積んだように見える
    const foam = paint('snow', '#d3e2ea');
    base.reserve((cols + 1) * (rows + 1), cols * rows * 6);
    const ids = Array.from({ length: cols + 1 }, (_, i) => Array.from({ length: rows + 1 }, (_u, k) => {
      const [a, b, c] = at(i, k);
      const q = k / rows;
      const streak = roll(i, 50) * 0.6 + roll(i, Math.floor(k / 4) + 9) * 0.25 + roll(i, k + 70) * 0.15;
      const side = Math.min(1, 0.45 + Math.min(i, cols - i) / 2);
      // 落ち口は澄んで暗く、滝つぼに近いほど泡立って白い
      const tone = (0.34 + streak * 0.62) * side * (1.12 - q * 0.3) + Math.max(0, 0.18 - q) * 1.6;
      return base.vertex(this.x(a, c), b, this.z(a, c), this.f.nx * 0.9, 0.35, this.f.nz * 0.9, a * 0.9, b * 0.07, foam, Math.min(1.05, tone));
    }));
    for (let i = 0; i < cols; i += 1) {
      for (let k = 0; k < rows; k += 1) {
        base.tri(ids[i]![k]!, ids[i + 1]![k]!, ids[i + 1]![k + 1]!);
        base.tri(ids[i]![k]!, ids[i + 1]![k + 1]!, ids[i]![k + 1]!);
      }
    }
  }

  /** 平たい皿や翼のように張り出す大屋根 */
  canopy(u: number, w: number, v: number, dp: number, o: { d?: number; lift?: number; t?: number; p?: Paint; n?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? 0;
    const lift = o.lift ?? w * 0.14;
    const t = o.t ?? 1.6;
    const p = o.p ?? this.p.roof;
    const n = o.n ?? 14;
    const f = frameAt(this.x(u, d), this.z(u, d), this.f.nx, this.f.nz);
    const y = (q: number): number => v + lift * Math.abs(q) ** 1.8;
    for (let i = 0; i < n; i += 1) {
      const a = -1 + (2 * i) / n;
      const e = -1 + (2 * (i + 1)) / n;
      const u0 = (a * w) / 2;
      const u1 = (e * w) / 2;
      const o0 = -Math.abs(a) * dp * 0.25;
      const o1 = -Math.abs(e) * dp * 0.25;
      base.slant(f, u0, y(a), o0, u1, y(e), o1, u1, y(e) + lift * 0.12, -dp, u0, y(a) + lift * 0.12, -dp, p, 1);
      base.slant(f, u0, y(a) + lift * 0.12 - t, -dp, u1, y(e) + lift * 0.12 - t, -dp, u1, y(e) - t, o1, u0, y(a) - t, o0, this.p.trim, 0.5);
      base.slant(f, u0, y(a) - t, o0, u1, y(e) - t, o1, u1, y(e), o1, u0, y(a), o0, this.p.trim, 0.95);
    }
  }

  /** とがった多角の塔。水晶、ガラスの尖塔 */
  shard(u: number, r: number, h: number, o: { d?: number; v?: number; n?: number; p?: Paint; glass?: boolean; lean?: number; waist?: number } = {}): void {
    const d = o.d ?? -r;
    const v = o.v ?? 0;
    const n = o.n ?? 6;
    const sink = o.glass ? this.cell.glass : this.cell.base;
    const cx = this.x(u, d);
    const cz = this.z(u, d);
    const w = o.waist ?? 0.5;
    sink.lathe(cx, cz, [[r, v], [r * 1.08, v + h * w], [r * 0.06, v + h]], n, o.p ?? this.p.wallAlt, false, this.seed % 7, 0.7, 1);
    if (o.glass) {
      for (let i = 0; i < n; i += 1) {
        const a = (this.seed % 7) + (i / n) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        this.cell.base.tube(cx + c * r, v, cz + s * r, cx + c * r * 1.08, v + h * w, cz + s * r * 1.08, r * 0.05, 4, this.p.trim);
        this.cell.base.tube(cx + c * r * 1.08, v + h * w, cz + s * r * 1.08, cx + c * r * 0.06, v + h, cz + s * r * 0.06, r * 0.05, 4, this.p.trim, 1, r * 0.02);
      }
      for (let j = 1; j < 7; j += 1) {
        const y = v + (h * w * j) / 7;
        this.cell.base.lathe(cx, cz, [[r * (1 + 0.08 * (j / 7)) * 1.01, y - 0.2], [r * (1 + 0.08 * (j / 7)) * 1.02, y + 0.2]], n, this.p.trim, false, this.seed % 7);
      }
    }
  }

  /** 船体。舳先が正面の左右どちらかを向く */
  hull(u: number, len: number, h: number, beam: number, o: { d?: number; v?: number; p?: Paint; tilt?: number } = {}): void {
    const { base } = this.cell;
    const d = o.d ?? 0;
    const v = o.v ?? 0;
    const p = o.p ?? { ...this.p.rust };
    const n = 14;
    const tilt = o.tilt ?? 0;
    const f = frameAt(this.x(u, d), this.z(u, d), this.f.nx, this.f.nz);
    const at = (i: number, j: number): [number, number, number] => {
      const t = i / n;
      const s = j / 4;
      const fine = Math.sin(Math.min(1, (1 - Math.abs(t * 2 - 1)) * 2.6) * Math.PI * 0.5);
      const width = (beam / 2) * fine * (0.35 + 0.65 * s ** 0.5);
      const sheer = (Math.abs(t * 2 - 1) ** 3) * h * 0.22;
      const rake = (t - 0.5) * (1 + 0.1 * s * Math.abs(t * 2 - 1));
      return [rake * len, v + s * (h + sheer) + (t - 0.5) * tilt, -beam / 2 + width];
    };
    for (let i = 0; i < n; i += 1) {
      for (let j = 0; j < 4; j += 1) {
        const a = at(i, j);
        const b = at(i + 1, j);
        const c = at(i + 1, j + 1);
        const e = at(i, j + 1);
        base.slant(f, ...a, ...b, ...c, ...e, j === 0 ? shade(p, 0.6) : j === 3 ? tinted(p, '#4a5358', 0.5) : p, 0.75 + j * 0.06, 0.82 + j * 0.06);
      }
      const a = at(i, 4);
      const b = at(i + 1, 4);
      base.slant(f, a[0], a[1], a[2], b[0], b[1], b[2], b[0], b[1], -beam - b[2], a[0], a[1], -beam - a[2], this.p.wood, 0.9);
      if (i % 2 === 0) base.slant(f, a[0], a[1], a[2], b[0], b[1], b[2], b[0], b[1] + 1.2, b[2], a[0], a[1] + 1.2, a[2], this.p.steel, 0.9);
    }
  }
}
