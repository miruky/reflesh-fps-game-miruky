import type { Solid } from './architecture-boxes';
import { sidesOf } from './architecture-cover';
import type { Cell, Kit } from './architecture-kit';
import { Face, frameAt, paint, shade, tinted, type Frame, type MeshSink, type Paint } from './architecture-mesh';

const FR = Face.Front | Face.Left | Face.Right;

/** 車両、列車、灯籠、墓標。当たり判定の箱の中に収める */
export function dressVehicle(c: Cell, kit: Kit, s: Solid): void {
  const w = s.x1 - s.x0;
  const d = s.z1 - s.z0;
  const h = s.y1 - s.y0;
  if (Math.max(w, d) > 15) train(c, kit, s);
  else if (w < 1 && d < 1 && h > 1.6) lantern(c, kit, s);
  else if (w < 1) tomb(c, kit, s);
  else if (s.y0 > 0.5) cab(c, kit, s);
  else hull(c, kit, s);
}

function wheel(c: MeshSink, f: Frame, u: number, v: number, r: number, width: number, tire: Paint, hub: Paint): void {
  const n = 14;
  for (let i = 0; i < n; i += 1) {
    const t0 = (i / n) * Math.PI * 2;
    const t1 = ((i + 1) / n) * Math.PI * 2;
    const c0 = Math.cos(t0);
    const s0 = Math.sin(t0);
    const c1 = Math.cos(t1);
    const s1 = Math.sin(t1);
    c.slant(f, u + c0 * r, v + s0 * r, -width, u + c0 * r, v + s0 * r, -0.03, u + c1 * r, v + s1 * r, -0.03, u + c1 * r, v + s1 * r, -width, tire, 0.5);
    c.slant(f, u + c0 * r * 0.62, v + s0 * r * 0.62, 0, u + c0 * r, v + s0 * r, -0.03, u + c1 * r, v + s1 * r, -0.03, u + c1 * r * 0.62, v + s1 * r * 0.62, 0, tire, 0.75);
    c.slantTri(f, u, v, -0.05, u + c0 * r * 0.62, v + s0 * r * 0.62, -0.02, u + c1 * r * 0.62, v + s1 * r * 0.62, -0.02, hub, i % 2 ? 0.7 : 1);
  }
}

// 軍用の装甲トラック。上の箱(cab)が運転席になる
function hull(c: Cell, kit: Kit, s: Solid): void {
  const body = tinted(kit.paints.cover, '#5d6350', 0.75);
  const p: Paint = { ...body, s: paint('metal_painted').s };
  const { base, detail } = c;
  const sides = sidesOf(s);
  const h = s.y1 - s.y0;
  const long = [sides[2], sides[3]];
  const ends = [sides[0], sides[1]];
  for (const { f, half } of long) {
    const arch = s.y0 + h * 0.62;
    // 車輪の上だけを車体にし、下は車輪と足回りで埋める
    base.bevelBox(f, -half, arch, -0.3, half, s.y1, 0, 0.05, p, Face.Wall, 0.7, 1);
    base.rect(f, -half + 0.1, s.y0 + 0.2, half - 0.1, arch, -0.3, shade(kit.paints.dark, 0.5), 0.5);
    const r = Math.min(0.56, h * 0.42);
    const at = half > 3.5 ? [-0.74, -0.28, 0.18, 0.72] : [-0.68, -0.1, 0.66];
    for (const q of at) wheel(base, f, half * q, s.y0 + r, r, 0.3, paint('fabric', '#2b2a28'), kit.paints.steel);
    for (const q of [-0.9, -0.42, 0.05, 0.42]) detail.bevelBox(f, half * q, arch + 0.1, 0, half * q + half * 0.3, s.y1 - 0.08, 0.05, 0.02, shade(p, 0.9), Face.Wall);
    detail.box(f, -half, arch - 0.06, -0.1, half, arch + 0.02, 0.06, shade(p, 0.7), Face.Wall);
  }
  for (const { f, half } of ends) {
    base.bevelBox(f, -half, s.y0 + 0.35, -0.3, half, s.y1, 0, 0.07, p, Face.Wall, 0.6, 1);
    detail.box(f, -half + 0.1, s.y0 + 0.4, 0, half - 0.1, s.y0 + 0.62, 0.1, kit.paints.dark, Face.Wall);
    for (const e of [-0.75, 0.75]) {
      detail.box(f, half * e - 0.13, s.y1 - 0.42, 0, half * e + 0.13, s.y1 - 0.2, 0.05, kit.paints.steel, Face.Wall);
      c.glow.rect(f, half * e - 0.1, s.y1 - 0.39, half * e + 0.1, s.y1 - 0.23, 0.052, kit.paints.glow, 0.45);
    }
    for (let i = 0; i < 7; i += 1) detail.box(f, half * (-0.45 + i * 0.14), s.y1 - 0.5, 0, half * (-0.45 + i * 0.14) + 0.05, s.y1 - 0.12, 0.03, kit.paints.dark, FR);
  }
  const f = frameAt((s.x0 + s.x1) / 2, s.z1, 0, 1);
  const hw = (s.x1 - s.x0) / 2;
  const d = s.z1 - s.z0;
  base.flat(f, -hw + 0.05, -d + 0.05, hw - 0.05, -0.05, s.y1, shade(p, 0.92), true);
  for (let i = 0; i < 6; i += 1) detail.box(f, -hw + 0.2 + i * hw * 0.32, s.y1, -d + 0.15, -hw + 0.28 + i * hw * 0.32, s.y1 + 0.03, -0.15, shade(p, 0.8), Face.Top | Face.Left | Face.Right);
}

function cab(c: Cell, kit: Kit, s: Solid): void {
  const p: Paint = { ...tinted(kit.paints.cover, '#5d6350', 0.75), s: paint('metal_painted').s };
  const h = s.y1 - s.y0;
  for (const { f, half } of sidesOf(s)) {
    c.base.bevelBox(f, -half, s.y0, -0.2, half, s.y1, 0, 0.06, p, Face.Wall, 0.75, 1);
    const n = Math.max(1, Math.round((half * 2) / 1.3));
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + 0.12 + ((half * 2 - 0.24) * i) / n + 0.04;
      const u1 = -half + 0.12 + ((half * 2 - 0.24) * (i + 1)) / n - 0.04;
      c.glass.rect(f, u0, s.y0 + h * 0.28, u1, s.y1 - 0.1, 0.006, kit.paints.pane);
      c.detail.box(f, u0 - 0.03, s.y0 + h * 0.28 - 0.04, 0, u1 + 0.03, s.y0 + h * 0.28, 0.03, kit.paints.dark, Face.Wall);
    }
  }
  const f = frameAt((s.x0 + s.x1) / 2, s.z1, 0, 1);
  const hw = (s.x1 - s.x0) / 2;
  c.base.flat(f, -hw + 0.04, -(s.z1 - s.z0) + 0.04, hw - 0.04, -0.04, s.y1, shade(p, 0.95), true);
}

function train(c: Cell, kit: Kit, s: Solid): void {
  const { base, detail, glass } = c;
  const p = paint('metal_painted', '#77624f');
  const low = paint('metal_painted', '#4d3a30');
  const h = s.y1 - s.y0;
  const roofY = s.y1 - 0.42;
  const alongX = s.x1 - s.x0 > s.z1 - s.z0;
  const sides = sidesOf(s);
  const long = alongX ? [sides[2], sides[3]] : [sides[0], sides[1]];
  const ends = alongX ? [sides[0], sides[1]] : [sides[2], sides[3]];
  for (const { f, half } of long) {
    base.rect(f, -half + 0.2, s.y0 + 0.1, half - 0.2, s.y0 + 0.62, -0.5, shade(kit.paints.dark, 0.4), 0.5);
    for (const e of [-0.72, -0.6, 0.6, 0.72]) wheel(base, f, half * e, s.y0 + 0.44, 0.44, 0.2, kit.paints.rust, kit.paints.steel);
    for (const e of [-0.66, 0.66]) detail.box(f, half * e - 1.3, s.y0 + 0.34, -0.1, half * e + 1.3, s.y0 + 0.56, 0.05, kit.paints.dark, Face.Wall);
    base.bevelBox(f, -half, s.y0 + 0.6, -0.1, half, s.y0 + 1.42, 0, 0.03, low, Face.Wall, 0.6, 1);
    const n = Math.round((half * 2) / 1.5);
    for (let i = 0; i < n; i += 1) {
      const u0 = -half + (half * 2 * i) / n;
      const u1 = u0 + (half * 2) / n;
      const door = i % 7 === 1;
      const v0 = door ? s.y0 + 0.75 : s.y0 + 1.52;
      base.rect(f, u0, s.y0 + 1.42, u0 + 0.22, roofY, 0, p);
      base.rect(f, u1 - 0.22, s.y0 + 1.42, u1, roofY, 0, p);
      base.rect(f, u0 + 0.22, roofY - 0.28, u1 - 0.22, roofY, 0, p);
      base.rect(f, u0 + 0.22, s.y0 + 1.42, u1 - 0.22, Math.max(s.y0 + 1.42, v0), 0, p);
      base.flat(f, u0 + 0.22, -0.08, u1 - 0.22, 0, Math.max(s.y0 + 1.42, v0), p, true, 0.7);
      glass.rect(f, u0 + 0.22, Math.max(s.y0 + 1.42, v0), u1 - 0.22, roofY - 0.28, -0.08, kit.paints.pane);
      base.side(f, u0 + 0.22, s.y0 + 1.42, roofY - 0.28, -0.08, 0, p, true, 0.6);
      base.side(f, u1 - 0.22, s.y0 + 1.42, roofY - 0.28, -0.08, 0, p, false, 0.6);
      base.flat(f, u0 + 0.22, -0.08, u1 - 0.22, 0, roofY - 0.28, p, false, 0.5);
      if (door) {
        detail.box(f, u0 + 0.14, s.y0 + 0.66, 0, u0 + 0.2, roofY - 0.1, 0.03, kit.paints.steel, FR);
        detail.box(f, u1 - 0.2, s.y0 + 0.66, 0, u1 - 0.14, roofY - 0.1, 0.03, kit.paints.steel, FR);
        detail.box(f, u0 + 0.2, s.y0 + 0.5, 0, u1 - 0.2, s.y0 + 0.56, 0.11, kit.paints.steel, Face.Wall);
      }
    }
    detail.box(f, -half, s.y0 + 1.4, 0, half, s.y0 + 1.46, 0.02, tinted(p, '#c8b27a', 0.7), Face.Front | Face.Top | Face.Bottom);
    base.box(f, -half, roofY - 0.03, -0.05, half, roofY + 0.04, 0.05, low, Face.Wall);
    // 丸屋根
    const D = alongX ? s.z1 - s.z0 : s.x1 - s.x0;
    const k = 5;
    for (let i = 0; i < k; i += 1) {
      const t0 = (i / k) * Math.PI * 0.5;
      const t1 = ((i + 1) / k) * Math.PI * 0.5;
      base.slant(f, -half, roofY + Math.sin(t0) * 0.42, -(D / 2) * (1 - Math.cos(t0)), half, roofY + Math.sin(t0) * 0.42, -(D / 2) * (1 - Math.cos(t0)), half, roofY + Math.sin(t1) * 0.42, -(D / 2) * (1 - Math.cos(t1)), -half, roofY + Math.sin(t1) * 0.42, -(D / 2) * (1 - Math.cos(t1)), low, 0.95);
    }
  }
  for (const { f, half } of ends) {
    base.bevelBox(f, -half, s.y0 + 0.6, -0.1, half, roofY + 0.2, 0, 0.06, p, Face.Wall, 0.6, 1);
    glass.rect(f, -half * 0.75, s.y0 + 1.7, -half * 0.28, roofY - 0.2, 0.005, kit.paints.pane);
    glass.rect(f, half * 0.28, s.y0 + 1.7, half * 0.75, roofY - 0.2, 0.005, kit.paints.pane);
    detail.bevelBox(f, -half * 0.2, s.y0 + 0.7, 0, half * 0.2, roofY - 0.1, 0.06, 0.02, low, Face.Wall);
    detail.box(f, -0.2, s.y0 + 0.5, 0, 0.2, s.y0 + 0.72, 0.11, kit.paints.dark, Face.All);
  }
  void h;
}

/** 石灯籠 */
function lantern(c: Cell, kit: Kit, s: Solid): void {
  const x = (s.x0 + s.x1) / 2;
  const z = (s.z0 + s.z1) / 2;
  const h = s.y1 - s.y0;
  const p = kit.paints.stone;
  const y = (k: number): number => s.y0 + h * k;
  const q = Math.PI / 6;
  c.base.lathe(x, z, [[0.44, s.y0], [0.44, y(0.07)], [0.36, y(0.1)], [0.22, y(0.14)], [0.16, y(0.2)], [0.15, y(0.5)], [0.21, y(0.55)], [0.36, y(0.6)], [0.36, y(0.64)]], 6, p, false, q, 0.55, 1);
  c.base.lathe(x, z, [[0.5, y(0.82)], [0.54, y(0.84)], [0.3, y(0.91)], [0.1, y(0.94)], [0.13, y(0.965)], [0.01, y(1)]], 6, p, false, q, 0.8, 1);
  c.base.disc(x, y(0.82), z, 0.5, 6, p, false, q, 0.5);
  for (let i = 0; i < 6; i += 1) {
    const a = q + (i / 6) * Math.PI * 2;
    c.base.tube(x + Math.cos(a) * 0.25, y(0.64), z + Math.sin(a) * 0.25, x + Math.cos(a) * 0.25, y(0.83), z + Math.sin(a) * 0.25, 0.05, 4, p, 0.8);
  }
  c.glow.lathe(x, z, [[0.2, y(0.645)], [0.2, y(0.82)]], 6, kit.paints.glow, false, q, 0.7, 0.5);
}

/** 墓標。縦の石と横木 */
function tomb(c: Cell, kit: Kit, s: Solid): void {
  const p = tinted(kit.paints.stone, '#9a9a94', 0.4);
  for (const { f, half } of sidesOf(s)) c.base.bevelBox(f, -half, s.y0, -0.08, half, s.y1, 0, 0.025, p, Face.Wall, s.y0 < 0.1 ? 0.55 : 0.9, 1);
  const f = frameAt((s.x0 + s.x1) / 2, s.z1, 0, 1);
  const hw = (s.x1 - s.x0) / 2;
  c.base.flat(f, -hw + 0.02, -(s.z1 - s.z0) + 0.02, hw - 0.02, -0.02, s.y1, p, true);
  if (s.y0 < 0.1) c.base.block((s.x0 + s.x1) / 2, 0.08, (s.z0 + s.z1) / 2, hw * 2 + 0.2, 0.16, s.z1 - s.z0 + 0.2, p, Face.All & ~Face.Bottom, 0.55, 1);
}
