import type { Cell, Kit, RoofKind } from './architecture-kit';
import { Face, frameAt, hash3, paint, shade, tinted, type MeshSink, type Paint } from './architecture-mesh';

/** 昼の空を映す大きなガラス。部屋の灯りを映すと、四角い紙を貼ったように見える */
export const SKY_GLASS = paint('metal_painted', '#98a2a4');

export interface Plan {
  readonly x0: number;
  readonly z0: number;
  readonly x1: number;
  readonly z1: number;
  /** 屋根が載る高さ */
  readonly y: number;
}

/**
 * 反りのある屋根の一周。外側の軒の四角から、内側の四角まで上がる。
 * lift は隅の反り上がり、sag は途中のたるみ。
 */
export function roofSkirt(
  s: MeshSink,
  ox0: number, oz0: number, ox1: number, oz1: number,
  ix0: number, iz0: number, ix1: number, iz1: number,
  y0: number, y1: number, lift: number, sag: number,
  nu: number, nv: number, p: Paint, soffit: Paint | null, thick = 0.14,
): void {
  const corners = [
    [ox0, oz1, ix0, iz1], [ox1, oz1, ix1, iz1], [ox1, oz0, ix1, iz0], [ox0, oz0, ix0, iz0],
  ] as const;
  for (let side = 0; side < 4; side += 1) {
    const [ax, az, bx, bz] = corners[side]!;
    const [cx, cz, dx, dz] = corners[(side + 1) % 4]!;
    const len = Math.hypot(cx - ax, cz - az);
    const slope = Math.hypot(y1 - y0, Math.hypot((bx + dx - ax - cx) / 2, (bz + dz - az - cz) / 2));
    const at = (i: number, j: number): [number, number, number, number, number] => {
      // 隅に向かって細かく割り、反りをなめらかにする
      const q = (i / nu) * 2 - 1;
      const a = (Math.sign(q) * (1 - (1 - Math.abs(q)) ** 1.4) + 1) / 2;
      const t = j / nv;
      const ex = ax + (cx - ax) * a;
      const ez = az + (cz - az) * a;
      const gx = bx + (dx - bx) * a;
      const gz = bz + (dz - bz) * a;
      const y = y0 + (y1 - y0) * (t - sag * Math.sin(t * Math.PI) * 0.5) + lift * Math.abs(a * 2 - 1) ** 5 * (1 - t) ** 2;
      return [ex + (gx - ex) * t, y, ez + (gz - ez) * t, a * len, t * slope];
    };
    for (let i = 0; i < nu; i += 1) {
      for (let j = 0; j < nv; j += 1) {
        const a = at(i, j);
        const b = at(i + 1, j);
        const c = at(i + 1, j + 1);
        const d = at(i, j + 1);
        const k0 = 1 - 0.18 * (j / nv);
        const k1 = 1 - 0.18 * ((j + 1) / nv);
        s.quad(...a, ...b, ...c, ...d, p, k0, k0, k1, k1);
      }
      // 軒先の小口と軒裏
      const a = at(i, 0);
      const b = at(i + 1, 0);
      s.quad(a[0], a[1] - thick, a[2], a[3], 0, b[0], b[1] - thick, b[2], b[3], 0, ...b, ...a, soffit ?? p, 0.8);
      if (soffit) {
        const gx0 = bx + (dx - bx) * (a[3] / len);
        const gz0 = bz + (dz - bz) * (a[3] / len);
        const gx1 = bx + (dx - bx) * (b[3] / len);
        const gz1 = bz + (dz - bz) * (b[3] / len);
        const q = Math.min(1, 1.6 / Math.max(0.01, slope));
        s.quad(
          b[0], b[1] - thick, b[2], b[3], 0,
          a[0], a[1] - thick, a[2], a[3], 0,
          a[0] + (gx0 - a[0]) * q, y0 - thick * 0.4, a[2] + (gz0 - a[2]) * q, a[3], 1.4,
          b[0] + (gx1 - b[0]) * q, y0 - thick * 0.4, b[2] + (gz1 - b[2]) * q, b[3], 1.4,
          soffit, 0.62, 0.62, 0.4, 0.4,
        );
      }
    }
  }
}

/** 隅棟と大棟 */
function ridges(s: MeshSink, pts: ReadonlyArray<readonly [number, number, number, number, number, number]>, r: number, p: Paint): void {
  for (const [ax, ay, az, bx, by, bz] of pts) s.beam(ax, ay, az, bx, by, bz, r * 1.5, r * 1.8, p);
}

/** 入母屋。下は四方へ流れ、上は切妻になる。隅が反る */
export function irimoya(c: Cell, kit: Kit, plan: Plan, over: number, rise: number, far = false): void {
  const { base, detail } = c;
  const { paints } = kit;
  const { x0, z0, x1, z1, y } = plan;
  const w = x1 - x0;
  const d = z1 - z0;
  const alongX = w >= d;
  const short = Math.min(w, d);
  const k = 0.27;
  const ix0 = x0 + (alongX ? short * 0.2 : short * k);
  const ix1 = x1 - (alongX ? short * 0.2 : short * k);
  const iz0 = z0 + (alongX ? short * k : short * 0.2);
  const iz1 = z1 - (alongX ? short * k : short * 0.2);
  const ym = y + rise * 0.42;
  const top = y + rise;
  const lift = Math.min(1.1, short * 0.06);
  const nu = far ? 4 : 10;
  roofSkirt(base, x0 - over, z0 - over, x1 + over, z1 + over, ix0, iz0, ix1, iz1, y, ym, lift, 0.16, nu, far ? 1 : 3, paints.roof, paints.beam, 0.16);
  // 上の切妻
  const f = alongX ? frameAt((ix0 + ix1) / 2, (iz0 + iz1) / 2, 0, 1) : frameAt((ix0 + ix1) / 2, (iz0 + iz1) / 2, 1, 0);
  const L = (alongX ? ix1 - ix0 : iz1 - iz0) / 2 + (alongX ? short * 0.05 : short * 0.05);
  const S = (alongX ? iz1 - iz0 : ix1 - ix0) / 2;
  gableOn(base, f, L, S, ym - 0.02, top, paints.roof, paints.beam, kit.style === 'japanese' ? tinted(paints.wall, '#ffffff', 0) : paints.wall, 0.12, far ? 1 : 3);
  if (far) return;
  const r = 0.16;
  const C = (u: number, yy: number, dd: number): [number, number, number] => [f.x + f.ux * u + f.nx * dd, yy, f.z + f.uz * u + f.nz * dd];
  ridges(detail, [[...C(-L - 0.1, top + 0.12, 0), ...C(L + 0.1, top + 0.12, 0)]], 0.24, shade(paints.roof, 0.85));
  for (const [cx, cz, qx, qz] of [
    [x0 - over, z0 - over, ix0, iz0], [x1 + over, z0 - over, ix1, iz0], [x0 - over, z1 + over, ix0, iz1], [x1 + over, z1 + over, ix1, iz1],
  ] as const) {
    const m = 0.42;
    const mx = cx + (qx - cx) * m;
    const mz = cz + (qz - cz) * m;
    const my = y + (ym - y) * (m - 0.16 * 0.5 * Math.sin(m * Math.PI)) + lift * (1 - m) ** 2;
    ridges(detail, [[cx, y + lift + 0.06, cz, mx, my + 0.08, mz], [mx, my + 0.08, mz, qx, ym + 0.1, qz]], r, shade(paints.roof, 0.85));
  }
  // 大棟の飾り
  for (const e of [-1, 1]) {
    const [hx, hy, hz] = C(e * (L + 0.1), top + 0.1, 0);
    detail.lathe(hx, hz, [[0.24, hy], [0.32, hy + 0.3], [0.1, hy + 0.75], [0.01, hy + 1.0]], 5, shade(paints.roof, 0.7), false);
  }
  // 垂木の先
  const n = Math.min(60, Math.round((w + over * 2) / 0.55));
  for (let i = 1; i < n; i += 1) {
    const x = x0 - over + ((w + over * 2) * i) / n;
    const q = Math.abs((i / n) * 2 - 1);
    const yy = y + lift * q ** 5 - 0.26;
    detail.block(x, yy, z1 + over - 0.35, 0.1, 0.12, 0.6, paints.beam, Face.Front | Face.Bottom, 0.7);
    detail.block(x, yy, z0 - over + 0.35, 0.1, 0.12, 0.6, paints.beam, Face.Back | Face.Bottom, 0.7);
  }
  if (paints.cap) snowCap(base, plan, over, y, 0.1, paints.cap);
}

/** f の u 方向に棟が通る切妻。L は棟の半分の長さ、S は軒までの半幅 */
export function gableOn(
  s: MeshSink, f: ReturnType<typeof frameAt>, L: number, S: number, y0: number, y1: number,
  roof: Paint, edge: Paint, wall: Paint, over: number, n = 1, inset = 0.35,
): void {
  const at = (t: number): number => y0 + (y1 - y0) * (n > 1 ? t - 0.1 * Math.sin(t * Math.PI) : t);
  for (const side of [1, -1]) {
    for (let i = 0; i < n; i += 1) {
      const d0 = side * (S + over) * (1 - i / n);
      const d1 = side * (S + over) * (1 - (i + 1) / n);
      const a = at(i / n);
      const b = at((i + 1) / n);
      const k0 = 1 - 0.14 * (i / n);
      if (side > 0) s.slant(f, -L, a, d0, L, a, d0, L, b, d1, -L, b, d1, roof, k0, k0 - 0.05);
      else s.slant(f, L, a, d0, -L, a, d0, -L, b, d1, L, b, d1, roof, k0, k0 - 0.05);
      // けらばの小口
      for (const e of [1, -1]) {
        if (e * side > 0) s.slant(f, e * L, a - 0.18, d0, e * L, b - 0.18, d1, e * L, b, d1, e * L, a, d0, edge, 0.85);
        else s.slant(f, e * L, b - 0.18, d1, e * L, a - 0.18, d0, e * L, a, d0, e * L, b, d1, edge, 0.85);
      }
    }
    // 軒裏
    if (over > 0.05) {
      if (side > 0) s.slant(f, L, y0 - 0.16, side * (S + over), -L, y0 - 0.16, side * (S + over), -L, y0 - 0.16, side * S * 0.9, L, y0 - 0.16, side * S * 0.9, edge, 0.5);
      else s.slant(f, -L, y0 - 0.16, side * (S + over), L, y0 - 0.16, side * (S + over), L, y0 - 0.16, side * S * 0.9, -L, y0 - 0.16, side * S * 0.9, edge, 0.5);
      if (side > 0) s.slant(f, -L, y0 - 0.16, S + over, L, y0 - 0.16, S + over, L, y0, S + over, -L, y0, S + over, edge, 0.85);
      else s.slant(f, L, y0 - 0.16, -S - over, -L, y0 - 0.16, -S - over, -L, y0, -S - over, L, y0, -S - over, edge, 0.85);
    }
  }
  // 妻の三角。屋根より少し引っ込める
  const G = L - inset;
  const yb = y0 - 0.02;
  const yt = y1 - (y1 - y0) * (inset * 0.02);
  // 妻を正面に見る枠で張る。棟の枠のままだと横の座標が動かず、壁の絵が横へ伸びる
  for (const e of [1, -1]) {
    const g = frameAt(f.x + f.ux * e * G, f.z + f.uz * e * G, f.ux * e, f.uz * e);
    s.slantTri(g, -S, yb, 0, S, yb, 0, 0, yt, 0, wall, 0.7, 0.9);
  }
  // 大きな妻は、梁と束と小窓で割る。1枚のままだと看板の裏に見える
  const H = yt - yb;
  if (S > 2.6 && H > 1) {
    const t = Math.min(0.34, S * 0.055);
    const sill = yb + H * 0.34;
    const reach = S * (1 - 0.34) - t;
    const w = Math.min(0.9, S * 0.13);
    for (const e of [1, -1]) {
      const g = frameAt(f.x + f.ux * e * G, f.z + f.uz * e * G, f.ux * e, f.uz * e);
      s.rect(g, -S * 0.97, yb, S * 0.97, yb + t, 0.05, edge, 0.58);
      s.rect(g, -reach, sill, reach, sill + t, 0.05, edge, 0.62);
      for (const u of [-0.42, 0, 0.42]) s.rect(g, u * S - t * 0.4, yb + t, u * S + t * 0.4, u === 0 ? yb + H * 0.93 : sill, 0.04, edge, 0.6);
      s.rect(g, -w, sill + t * 1.5, w, sill + t * 1.5 + H * 0.17, 0.055, shade(edge, 0.3));
    }
  }
  // 妻の軒裏が抜けて見えないように、屋根の裏を張る
  for (const side of [1, -1]) {
    if (side > 0) s.slant(f, L, y0 - 0.18, S + over, -L, y0 - 0.18, S + over, -L, y1 - 0.18, 0, L, y1 - 0.18, 0, edge, 0.45);
    else s.slant(f, -L, y0 - 0.18, -S - over, L, y0 - 0.18, -S - over, L, y1 - 0.18, 0, -L, y1 - 0.18, 0, edge, 0.45);
  }
}

function snowCap(s: MeshSink, plan: Plan, over: number, y: number, h: number, p: Paint): void {
  const f = frameAt((plan.x0 + plan.x1) / 2, plan.z1 + over, 0, 1);
  const w = (plan.x1 - plan.x0) / 2 + over;
  s.box(f, -w, y - 0.02, -0.5, w, y + h, 0.06, p, Face.Wall);
  const g = frameAt((plan.x0 + plan.x1) / 2, plan.z0 - over, 0, -1);
  s.box(g, -w, y - 0.02, -0.5, w, y + h, 0.06, p, Face.Wall);
}

/** かまぼこ屋根。軸は長い方。両端は扇の窓 */
export function barrel(c: Cell, kit: Kit, plan: Plan, over: number, rise: number, far = false): void {
  const { base, detail, glass } = c;
  const { paints } = kit;
  const w = plan.x1 - plan.x0;
  const d = plan.z1 - plan.z0;
  const alongX = w >= d;
  const f = alongX ? frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 0, 1) : frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 1, 0);
  const L = Math.max(w, d) / 2 + over * 0.6;
  const S = Math.min(w, d) / 2 + over * 0.4;
  const n = far ? 8 : 14;
  const { y } = plan;
  const P = (i: number, k = 1): [number, number] => {
    const t = (i / n) * Math.PI;
    return [Math.cos(t) * S * k, y + Math.sin(t) * rise * k];
  };
  for (let i = 0; i < n; i += 1) {
    const [d0, v0] = P(i);
    const [d1, v1] = P(i + 1);
    base.slant(f, -L, v0, d0, L, v0, d0, L, v1, d1, -L, v1, d1, paints.roof, 0.95);
  }
  const ribs = Math.max(2, Math.round((L * 2) / 4.2));
  for (let r = 0; r <= ribs; r += 1) {
    const u = -L + (L * 2 * r) / ribs;
    const sink = r === 0 || r === ribs ? base : detail;
    for (let i = 0; i < n; i += 1) {
      const [d0, v0] = P(i, 1.014);
      const [d1, v1] = P(i + 1, 1.014);
      const [e0, q0] = P(i, 0.97);
      const [e1, q1] = P(i + 1, 0.97);
      sink.slant(f, u - 0.14, v0, d0, u + 0.14, v0, d0, u + 0.14, v1, d1, u - 0.14, v1, d1, paints.steel, 1);
      sink.slant(f, u + 0.14, v0, d0, u + 0.14, q0, e0, u + 0.14, q1, e1, u + 0.14, v1, d1, paints.steel, 0.8);
      sink.slant(f, u - 0.14, q0, e0, u - 0.14, v0, d0, u - 0.14, v1, d1, u - 0.14, q1, e1, paints.steel, 0.8);
    }
  }
  // 両端の扇窓
  for (const e of [1, -1]) {
    const g = frameAt(f.x + f.ux * e * (L - 0.3), f.z + f.uz * e * (L - 0.3), f.ux * e, f.uz * e);
    for (let i = 0; i < n; i += 1) {
      const t0 = (i / n) * Math.PI;
      const t1 = ((i + 1) / n) * Math.PI;
      const a0 = Math.cos(t0) * S;
      const a1 = Math.cos(t1) * S;
      if (kit.art.litWindows >= 0.4) glass.slantTri(g, 0, y, 0, a0 * 0.97, y + Math.sin(t0) * rise * 0.97, 0, a1 * 0.97, y + Math.sin(t1) * rise * 0.97, 0, paints.pane);
      else base.slantTri(g, a0 * 0.97, y + Math.sin(t0) * rise * 0.97, 0, a1 * 0.97, y + Math.sin(t1) * rise * 0.97, 0, 0, y, 0, SKY_GLASS, 1.1, 0.5);
    }
    for (let i = 1; i < 6; i += 1) {
      const t = (i / 6) * Math.PI;
      const ux = Math.cos(t) * S;
      const vy = Math.sin(t) * rise;
      detail.tube(g.x + g.nx * 0.05, y, g.z + g.nz * 0.05, g.x + g.ux * ux + g.nx * 0.05, y + vy, g.z + g.uz * ux + g.nz * 0.05, 0.07, 4, paints.frame);
    }
    // 細かい桟。1枚の大きなガラスに見えないよう、遠くからも描く
    const nu = Math.max(4, Math.round((S * 2) / 1.5));
    for (let i = 1; i < nu; i += 1) {
      const a = -S + (S * 2 * i) / nu;
      base.rect(g, a - 0.035, y, a + 0.035, y + Math.sqrt(Math.max(0, 1 - (a / S) ** 2)) * rise * 0.97, 0.03, paints.frame);
    }
    const nv = Math.max(2, Math.round(rise / 1.35));
    for (let i = 1; i < nv; i += 1) {
      const q = i / nv;
      const a = Math.sqrt(1 - q * q) * S * 0.97;
      base.rect(g, -a, y + q * rise - 0.035, a, y + q * rise + 0.035, 0.034, paints.frame);
    }
  }
}

/** のこぎり屋根。立った面が採光窓 */
export function sawtooth(c: Cell, kit: Kit, plan: Plan, over: number, rise: number, far = false): void {
  const { base, detail, glass } = c;
  const { paints } = kit;
  const w = plan.x1 - plan.x0;
  const d = plan.z1 - plan.z0;
  const alongX = w >= d;
  const f = alongX ? frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 0, 1) : frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 1, 0);
  const L = Math.max(w, d) / 2;
  const S = Math.min(w, d) / 2 + over * 0.3;
  const teeth = Math.max(2, Math.round((L * 2) / 5.6));
  const tw = (L * 2) / teeth;
  const { y } = plan;
  for (let i = 0; i < teeth; i += 1) {
    const a = -L + i * tw;
    const b = a + tw;
    const X = (u: number, dd: number): [number, number] => [f.x + f.ux * u + f.nx * dd, f.z + f.uz * u + f.nz * dd];
    const q = (u: number, v: number, dd: number): [number, number, number] => {
      const [px, pz] = X(u, dd);
      return [px, v, pz];
    };
    const slope = Math.hypot(tw, rise);
    base.quad(...q(a + 0.1, y + rise, S), 0, 0, ...q(b, y + 0.1, S), slope, 0, ...q(b, y + 0.1, -S), slope, S * 2, ...q(a + 0.1, y + rise, -S), 0, S * 2, paints.roof, 1, 0.8, 0.8, 1);
    // 採光面は -u を向く
    const g = frameAt(f.x + f.ux * (a + 0.1), f.z + f.uz * (a + 0.1), -f.ux, -f.uz);
    glass.rect(g, -S + 0.3, y + 0.35, S - 0.3, y + rise - 0.15, 0, i % 2 ? paints.pane : tinted(paints.pane, '#d8dfe2', 0.5));
    base.box(g, -S, y, -0.1, S, y + 0.35, 0.04, paints.steel, Face.Front | Face.Top);
    base.box(g, -S, y + rise - 0.15, -0.1, S, y + rise + 0.05, 0.1, paints.steel, Face.Front | Face.Top | Face.Bottom | Face.Back);
    if (!far) {
      const m = Math.round((S * 2) / 1.3);
      for (let k = 0; k <= m; k += 1) {
        const u = -S + 0.2 + ((S * 2 - 0.4) * k) / m;
        detail.box(g, u - 0.05, y + 0.3, 0, u + 0.05, y + rise - 0.1, 0.05, paints.frame, Face.Front | Face.Left | Face.Right);
      }
    }
    base.triangle(...q(a + 0.1, y, S), 0, 0, ...q(b, y, S), tw, 0, ...q(a + 0.1, y + rise, S), 0, rise, paints.wall, 0.9);
    base.triangle(...q(b, y, -S), tw, 0, ...q(a + 0.1, y, -S), 0, 0, ...q(a + 0.1, y + rise, -S), 0, rise, paints.wall, 0.9);
  }
}

/** 切妻。急なものは石造り、緩いものは工場や山荘 */
export function gable(c: Cell, kit: Kit, plan: Plan, over: number, rise: number, far = false): void {
  const { base, detail } = c;
  const { paints } = kit;
  const w = plan.x1 - plan.x0;
  const d = plan.z1 - plan.z0;
  const alongX = w >= d;
  const f = alongX ? frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 0, 1) : frameAt((plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, 1, 0);
  const L = Math.max(w, d) / 2 + over * 0.7;
  const S = Math.min(w, d) / 2;
  const edge = kit.timber ? paints.beam : kit.style === 'industrial' ? paints.steel : paints.trim;
  gableOn(base, f, L, S, plan.y, plan.y + rise, paints.cap ?? paints.roof, edge, kit.timber ? (kit.style === 'japanese' ? paints.wood : paints.wallAlt) : paints.wall, over, 1, over * 0.7);
  const C = (u: number, yy: number, dd: number): [number, number, number] => [f.x + f.ux * u + f.nx * dd, yy, f.z + f.uz * u + f.nz * dd];
  base.beam(...C(-L, plan.y + rise + 0.04, 0), ...C(L, plan.y + rise + 0.04, 0), 0.34, 0.16, edge);
  if (far) return;
  // 煙突、天窓、換気塔
  const roll = hash3(plan.x0, plan.y, plan.z0);
  const n = Math.max(1, Math.round(L / 5));
  for (let i = 0; i < n; i += 1) {
    const u = -L * 0.8 + ((L * 1.6) * (i + 0.5)) / n;
    const side = i % 2 ? 1 : -1;
    const dd = S * 0.45 * side;
    const yy = plan.y + rise * (1 - 0.45 * (S / (S + over)));
    if (kit.style === 'industrial') {
      const [vx, , vz] = C(u, 0, 0);
      detail.lathe(vx, vz, [[0.42, plan.y + rise - 0.1], [0.42, plan.y + rise + 0.65], [0.66, plan.y + rise + 0.7], [0.5, plan.y + rise + 1.05], [0.02, plan.y + rise + 1.15]], 8, paints.steel, false);
    } else if (hash3(i, roll, 3) > 0.42) {
      const [vx, , vz] = C(u, 0, dd);
      base.block(vx, yy + 0.7, vz, 0.9, 2.3, 0.8, kit.style === 'alpine' ? paints.stone : paints.wallAlt, Face.Wall | Face.Back);
      base.block(vx, yy + 1.9, vz, 1.1, 0.2, 1.0, paints.trim);
      detail.lathe(vx - 0.2, vz, [[0.13, yy + 2.0], [0.13, yy + 2.5]], 6, paints.rust);
      detail.lathe(vx + 0.22, vz, [[0.13, yy + 2.0], [0.13, yy + 2.35]], 6, paints.rust);
    } else if (rise > 3) {
      // 屋根窓
      const g = frameAt(f.x + f.ux * u + f.nx * S * 0.62 * side, f.z + f.uz * u + f.nz * S * 0.62 * side, f.nx * side, f.nz * side);
      const yb = plan.y + rise * 0.36;
      base.box(g, -0.75, yb - 0.6, -2.2, 0.75, yb + 1.3, 0, paints.wallAlt, Face.Front | Face.Left | Face.Right);
      c.glass.rect(g, -0.5, yb + 0.2, 0.5, yb + 1.15, 0.01, hash3(i, 2, roll) < kit.lit ? paints.paneLit : paints.pane);
      detail.box(g, -0.03, yb + 0.2, 0.01, 0.03, yb + 1.15, 0.05, paints.frame, Face.Wall);
      const gg = frameAt(g.x - g.nx * 1.0, g.z - g.nz * 1.0, g.ux, g.uz);
      gableOn(base, gg, 1.35, 0.75, yb + 1.3, yb + 2.2, paints.roof, edge, paints.wallAlt, 0.18, 1, 0.3);
    }
  }
}

/** 急な寄棟。塔や城の屋根 */
export function steepHip(c: Cell, kit: Kit, plan: Plan, over: number, rise: number, p: Paint): void {
  const w = plan.x1 - plan.x0;
  const d = plan.z1 - plan.z0;
  const short = Math.min(w, d);
  const run = short * 0.5;
  const ridge = Math.max(0.02, (Math.max(w, d) - short) / 2 + 0.01);
  const cx = (plan.x0 + plan.x1) / 2;
  const cz = (plan.z0 + plan.z1) / 2;
  const rx = w >= d ? ridge : 0.02;
  const rz = w >= d ? 0.02 : ridge;
  roofSkirt(c.base, plan.x0 - over, plan.z0 - over, plan.x1 + over, plan.z1 + over, cx - rx, cz - rz, cx + rx, cz + rz, plan.y, plan.y + rise, 0, 0.1, 2, 2, p, kit.paints.trim, 0.14);
  c.base.beam(cx - rx, plan.y + rise + 0.05, cz - rz, cx + rx + 0.01, plan.y + rise + 0.05, cz + rz + 0.01, 0.3, 0.2, kit.paints.trim);
  for (const e of [-1, 1]) c.detail.lathe(cx + rx * e, cz + rz * e, [[0.14, plan.y + rise], [0.2, plan.y + rise + 0.35], [0.05, plan.y + rise + 0.5], [0.01, plan.y + rise + 1.7]], 6, kit.paints.dark);
  void run;
}

/** 陸屋根。登れる時は縁だけ、登れない時は設備も置く */
export function flatRoof(c: Cell, kit: Kit, plan: Plan, free: boolean, seed: number): void {
  const { base, detail, glass } = c;
  const { paints } = kit;
  const { x0, z0, x1, z1, y } = plan;
  const w = x1 - x0;
  const d = z1 - z0;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const h = free ? 0.75 : 0.1;
  const t = free ? 0.3 : 0.22;
  const edge = paints.trim;
  for (const [fx, fz, nx, nz, half] of [[cx, z1, 0, 1, w / 2], [cx, z0, 0, -1, w / 2], [x1, cz, 1, 0, d / 2], [x0, cz, -1, 0, d / 2]] as const) {
    base.box(frameAt(fx, fz, nx, nz), -half, y, -t, half, y + h, 0.06, edge, Face.Wall | Face.Back);
  }
  if (!free || Math.min(w, d) < 6) return;
  const n = Math.min(7, Math.round((w * d) / 90));
  for (let i = 0; i < n; i += 1) {
    const a = hash3(i * 1.7, seed, 1);
    const b = hash3(i * 2.3, seed, 2);
    const k = hash3(i * 3.1, seed, 3);
    const px = x0 + 2.4 + (w - 4.8) * a;
    const pz = z0 + 2.4 + (d - 4.8) * b;
    if (k < 0.34) {
      base.block(px, y + 0.75, pz, 2.2, 1.3, 1.5, tinted(paints.steel, '#d8d8d0', 0.5), Face.Wall | Face.Back, 0.7, 1);
      detail.lathe(px - 0.5, pz, [[0.44, y + 1.4], [0.44, y + 1.52]], 10, paints.dark);
      detail.lathe(px + 0.5, pz, [[0.44, y + 1.4], [0.44, y + 1.52]], 10, paints.dark);
      for (let q = 0; q < 5; q += 1) detail.block(px, y + 0.35 + q * 0.2, pz, 2.24, 0.05, 1.54, paints.dark, Face.Front | Face.Back | Face.Left | Face.Right);
    } else if (k < 0.55) {
      const g = frameAt(px, pz + 1.1, 0, 1);
      base.box(g, -1.6, y, -2.2, 1.6, y + 0.45, 0, paints.trim, Face.Wall | Face.Back);
      glass.quad(px - 1.5, y + 0.46, pz + 1.0, 0, 0, px + 1.5, y + 0.46, pz + 1.0, 3, 0, px + 1.5, y + 1.0, pz - 1.0, 3, 2, px - 1.5, y + 1.0, pz - 1.0, 0, 2, paints.pane);
      base.block(px, y + 0.72, pz - 1.03, 3.1, 0.6, 0.08, paints.trim);
    } else if (k < 0.75) {
      // 高架水槽
      for (const [sx, sz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) detail.tube(px + sx, y, pz + sz, px + sx * 0.8, y + 1.5, pz + sz * 0.8, 0.07, 5, paints.dark);
      base.lathe(px, pz, [[0.02, y + 1.45], [1.05, y + 1.5], [1.05, y + 3.3], [0.2, y + 3.9], [0.02, y + 3.95]], 12, kit.style === 'brick' || kit.style === 'ruin' ? paints.wood : paints.steel);
    } else {
      base.lathe(px, pz, [[0.3, y], [0.3, y + 1.3], [0.55, y + 1.35], [0.55, y + 1.6], [0.02, y + 1.8]], 8, paints.steel);
      detail.tube(px + 1.2, y, pz + 0.4, px + 1.2, y + 4.2, pz + 0.4, 0.045, 4, paints.dark);
      detail.tube(px + 0.7, y + 3.6, pz + 0.4, px + 1.7, y + 3.6, pz + 0.4, 0.03, 4, paints.dark);
      detail.tube(px + 0.85, y + 3.0, pz + 0.4, px + 1.55, y + 3.0, pz + 0.4, 0.03, 4, paints.dark);
    }
  }
}

/** ドーム。胴に窓を回す */
export function dome(c: Cell, kit: Kit, cx: number, cz: number, y: number, r: number, p: Paint, far = false, drum = 0.35): void {
  const n = far ? 12 : 20;
  const h = r * drum;
  c.base.lathe(cx, cz, [[r * 1.04, y], [r * 1.04, y + 0.2], [r, y + 0.2], [r, y + h], [r * 1.05, y + h], [r * 1.05, y + h + 0.25]], n, kit.paints.wall, false, 0, 0.8, 1);
  const prof: Array<[number, number]> = [];
  const m = far ? 5 : 8;
  for (let i = 0; i <= m; i += 1) {
    const t = (i / m) * Math.PI * 0.5;
    prof.push([Math.max(0.01, Math.cos(t) * r * 1.02), y + h + 0.25 + Math.sin(t) ** 0.92 * r * 1.02]);
  }
  c.base.lathe(cx, cz, prof, n, p, true, 0, 0.9, 1);
  c.base.lathe(cx, cz, [[r * 0.12, y + h + r * 1.02], [r * 0.14, y + h + r * 1.25], [0.04, y + h + r * 1.4], [0.02, y + h + r * 1.8]], 8, kit.paints.accent);
  if (far) return;
  for (let i = 0; i < n; i += 2) {
    const a = ((i + 0.5) / n) * Math.PI * 2;
    const g = frameAt(cx + Math.cos(a) * r * Math.cos(Math.PI / n), cz + Math.sin(a) * r * Math.cos(Math.PI / n), Math.cos(a), Math.sin(a));
    const half = r * Math.sin(Math.PI / n) * 0.5;
    c.glass.rect(g, -half, y + h * 0.3, half, y + h * 0.85, 0.02, hash3(i, cx, cz) < kit.lit ? kit.paints.paneLit : kit.paints.pane);
  }
}

/** 塔の頂。様式ごとに形を変える */
export function towerTop(c: Cell, kit: Kit, plan: Plan, seed: number, tall = 1): void {
  const { base, detail, glow } = c;
  const { paints } = kit;
  const w = plan.x1 - plan.x0;
  const d = plan.z1 - plan.z0;
  const cx = (plan.x0 + plan.x1) / 2;
  const cz = (plan.z0 + plan.z1) / 2;
  const s = Math.min(w, d);
  const { y } = plan;
  const ring = (over: number, y0: number, h: number, p: Paint): void => {
    base.block(cx, y0 + h / 2, cz, w + over * 2, h, d + over * 2, p, Face.All, 0.8, 1);
  };
  const crown = (over: number, y0: number, p: Paint): void => {
    for (const [fx, fz, nx, nz, half] of [
      [cx, plan.z1 + over, 0, 1, w / 2 + over], [cx, plan.z0 - over, 0, -1, w / 2 + over],
      [plan.x1 + over, cz, 1, 0, d / 2 + over], [plan.x0 - over, cz, -1, 0, d / 2 + over],
    ] as const) {
      const f = frameAt(fx, fz, nx, nz);
      const n = Math.max(3, Math.round((half * 2) / 1.1)) | 1;
      for (let i = 0; i < n; i += 2) {
        const a = -half + (half * 2 * i) / n;
        base.box(f, a, y0, -0.35, a + (half * 2) / n, y0 + 0.8, 0, p, Face.Wall | Face.Back);
      }
    }
  };
  switch (kit.style) {
    case 'european': {
      ring(0.25, y, 0.5, paints.trim);
      crown(0.25, y + 0.5, paints.wall);
      steepHip(c, kit, { x0: plan.x0 + 0.5, x1: plan.x1 - 0.5, z0: plan.z0 + 0.5, z1: plan.z1 - 0.5, y: y + 0.5 }, 0, s * 1.5 * tall, paints.roof);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const px = cx + sx * (w / 2 - 0.15);
        const pz = cz + sz * (d / 2 - 0.15);
        base.lathe(px, pz, [[0.5, y - 1.2], [0.62, y + 0.4], [0.62, y + 1.9], [0.72, y + 2.0], [0.02, y + 2.0 + s * 0.42]], 8, paints.trim, false);
      }
      break;
    }
    case 'japanese':
      irimoya(c, kit, { ...plan, y: y + 0.1 }, 1.3, s * 0.62 * tall);
      break;
    case 'alpine':
      ring(0.2, y, 0.3, paints.beam);
      steepHip(c, kit, { ...plan, y: y + 0.3 }, 0.8, s * 1.0 * tall, paints.cap ?? paints.roof);
      break;
    case 'desert':
      ring(0.2, y, 0.45, paints.trim);
      crown(0.2, y + 0.45, paints.wall);
      if ((seed & 1) === 0) dome(c, kit, cx, cz, y + 0.45, s * 0.36, tinted(paints.roof, paints.accent === paints.roof ? '#ffffff' : '#4f8f86', 0.35), false, 0.5);
      else {
        base.block(cx, y + 0.45 + s * 0.3, cz, w * 0.55, s * 0.6, d * 0.55, paints.wall, Face.Wall | Face.Back, 0.7, 1);
        for (let i = 0; i < 4; i += 1) {
          const f = [frameAt(cx, cz + d * 0.275, 0, 1), frameAt(cx, cz - d * 0.275, 0, -1), frameAt(cx + w * 0.275, cz, 1, 0), frameAt(cx - w * 0.275, cz, -1, 0)][i]!;
          for (let k = -1; k <= 1; k += 1) base.rect(f, k * s * 0.13 - s * 0.045, y + 0.7 + s * 0.1, k * s * 0.13 + s * 0.045, y + 0.45 + s * 0.5, 0.01, paints.dark, 0.35);
        }
        base.block(cx, y + 0.5 + s * 0.62, cz, w * 0.64, 0.3, d * 0.64, paints.trim);
      }
      break;
    case 'industrial': {
      ring(0.1, y, 0.35, paints.steel);
      railing(detail, plan, y + 0.35, paints.accent);
      const r = s * 0.3;
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) detail.tube(cx + sx * r, y + 0.3, cz + sz * r, cx + sx * r * 0.85, y + 2.3, cz + sz * r * 0.85, 0.12, 5, paints.dark);
      base.lathe(cx, cz, [[0.1, y + 2.0], [r * 1.25, y + 2.4], [r * 1.25, y + 2.4 + r * 1.7], [r * 0.4, y + 3.0 + r * 2], [0.02, y + 3.1 + r * 2]], 14, paints.steel);
      detail.tube(cx, y + 3 + r * 2, cz, cx, y + 7 + r * 2, cz, 0.07, 5, paints.dark);
      glow.lathe(cx, cz, [[0.02, y + 7 + r * 2], [0.14, y + 7.1 + r * 2], [0.02, y + 7.25 + r * 2]], 6, tinted(paints.glow, '#ff2a18', 0.95), true, 0, 0.8);
      break;
    }
    case 'infernal': {
      ring(0.25, y, 0.6, paints.trim);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        base.tube(cx + sx * w * 0.42, y + 0.4, cz + sz * d * 0.42, cx + sx * w * 0.24, y + s * 1.1 * tall, cz + sz * d * 0.24, 0.45, 5, paints.dark, 1, 0.03);
      }
      base.lathe(cx, cz, [[s * 0.3, y + 0.4], [s * 0.34, y + s * 0.5], [s * 0.18, y + s * 0.75], [s * 0.2, y + s * 0.95]], 8, paints.rust, false);
      glow.disc(cx, y + s * 0.94, cz, s * 0.185, 8, tinted(paints.glow, '#ff4a10', 0.6), true, 0, 0.8);
      break;
    }
    case 'ruin': {
      // 崩れた頂。高さのそろわない壁の残り
      for (const [fx, fz, nx, nz, half] of [[cx, plan.z1, 0, 1, w / 2], [cx, plan.z0, 0, -1, w / 2], [plan.x1, cz, 1, 0, d / 2], [plan.x0, cz, -1, 0, d / 2]] as const) {
        const f = frameAt(fx, fz, nx, nz);
        const n = 5;
        for (let i = 0; i < n; i += 1) {
          const h = 0.3 + hash3(i + seed, fx, fz) * s * 0.5;
          base.box(f, -half + (half * 2 * i) / n, y, -0.4, -half + (half * 2 * (i + 1)) / n, y + h, 0, shade(paints.wall, 0.85), Face.All);
          if (i % 2) detail.tube(f.x + f.ux * (-half + (half * 2 * (i + 0.5)) / n) - f.nx * 0.2, y + h, f.z + f.uz * (-half + (half * 2 * (i + 0.5)) / n) - f.nz * 0.2, f.x + f.ux * (-half + (half * 2 * (i + 0.8)) / n), y + h + 1.1, f.z + f.uz * (-half + (half * 2 * (i + 0.8)) / n), 0.03, 4, paints.rust);
        }
      }
      break;
    }
    case 'brick': {
      ring(0.25, y, 0.45, paints.trim);
      steepHip(c, kit, { ...plan, y: y + 0.45 }, 0.25, s * 0.85 * tall, paints.roof);
      break;
    }
    default: {
      ring(0.15, y, 0.4, paints.trim);
      railing(detail, plan, y + 0.4, paints.steel);
      base.block(cx, y + 1.5, cz, w * 0.5, 2.2, d * 0.5, paints.wallAlt, Face.Wall | Face.Back);
      detail.tube(cx, y + 2.6, cz, cx, y + 2.6 + s * 1.1, cz, 0.09, 5, paints.dark);
      if (seed & 1) {
        base.lathe(cx, cz, [[0.1, y + 2.6], [s * 0.26, y + 3.2], [s * 0.3, y + 3.9], [s * 0.2, y + 4.6], [0.02, y + 4.9]], 12, tinted(paints.steel, '#ffffff', 0.6));
      } else {
        for (let i = 0; i < 3; i += 1) detail.tube(cx - 0.9 + i * 0.3, y + 3.4 + i * 0.7, cz, cx + 0.9 - i * 0.3, y + 3.4 + i * 0.7, cz, 0.04, 4, paints.dark);
      }
      glow.lathe(cx, cz, [[0.02, y + 2.6 + s * 1.1], [0.13, y + 2.7 + s * 1.1], [0.02, y + 2.85 + s * 1.1]], 6, tinted(paints.glow, '#ff2a18', 0.95), true, 0, 0.8);
      break;
    }
  }
}

export function railing(s: MeshSink, plan: Plan, y: number, p: Paint): void {
  const { x0, z0, x1, z1 } = plan;
  const pts = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as const;
  for (let i = 0; i < 4; i += 1) {
    const [ax, az] = pts[i]!;
    const [bx, bz] = pts[(i + 1) % 4]!;
    for (const h of [0.5, 1.0]) s.tube(ax, y + h, az, bx, y + h, bz, 0.03, 4, p);
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 1.4));
    for (let k = 0; k < n; k += 1) {
      const x = ax + ((bx - ax) * k) / n;
      const z = az + ((bz - az) * k) / n;
      s.tube(x, y, z, x, y + 1.0, z, 0.03, 4, p);
    }
  }
}

/** 建物の頂へ、様式に合う屋根を1つ載せる */
export function roofFor(c: Cell, kit: Kit, plan: Plan, kind: RoofKind, seed: number, far = false): void {
  const short = Math.min(plan.x1 - plan.x0, plan.z1 - plan.z0);
  switch (kind) {
    case 'irimoya': irimoya(c, kit, plan, Math.min(1.5, short * 0.12), short * 0.42, far); break;
    case 'hip': steepHip(c, kit, plan, Math.min(1.2, short * 0.08), short * 0.34, kit.paints.cap ?? kit.paints.roof); break;
    case 'gable': gable(c, kit, plan, Math.min(1.1, short * 0.07), short * (kit.style === 'alpine' ? 0.46 : 0.26), far); break;
    case 'steep': gable(c, kit, plan, 0.35, short * 0.62, far); break;
    case 'barrel': barrel(c, kit, plan, 0.3, short * 0.34, far); break;
    case 'sawtooth': sawtooth(c, kit, plan, 0.3, Math.min(3.4, short * 0.24), far); break;
    case 'dome': {
      flatRoof(c, kit, plan, true, seed);
      dome(c, kit, (plan.x0 + plan.x1) / 2, (plan.z0 + plan.z1) / 2, plan.y, short * 0.34, tinted(kit.paints.roof, '#4f8f86', 0.3), far);
      break;
    }
    case 'flat': flatRoof(c, kit, plan, true, seed); break;
  }
}
