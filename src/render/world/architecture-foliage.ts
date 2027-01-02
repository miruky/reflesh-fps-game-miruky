import type { Cell, Kit } from './architecture-kit';
import { hash3, shade, type Frame, type MeshSink, type Paint } from './architecture-mesh';
import { cutoutRect, type CutoutCell } from './cutout';

type V3 = readonly [number, number, number];

const norm = (x: number, y: number, z: number): [number, number, number] => {
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
};
const cross = (a: V3, b: V3): [number, number, number] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * 葉の絵を貼った板。at は根元の中点、up は先へ向かう向きと長さ、right は幅の半分。
 * 法線は板の向きでなく、茂み全体の丸みの向きを渡す。板ごとに明るさが割れない。
 */
export function card(sink: MeshSink, at: V3, up: V3, right: V3, normal: V3, cell: CutoutCell, p: Paint, ao0: number, ao1: number): void {
  const [u0, v0, u1, v1] = cutoutRect(cell);
  const n = norm(...normal);
  sink.reserve(4, 6);
  const a = sink.vertex(at[0] - right[0], at[1] - right[1], at[2] - right[2], ...n, u0, v0, p, ao0);
  const b = sink.vertex(at[0] + right[0], at[1] + right[1], at[2] + right[2], ...n, u1, v0, p, ao0);
  const c = sink.vertex(at[0] + right[0] + up[0], at[1] + right[1] + up[1], at[2] + right[2] + up[2], ...n, u1, v1, p, ao1);
  const d = sink.vertex(at[0] - right[0] + up[0], at[1] - right[1] + up[1], at[2] - right[2] + up[2], ...n, u0, v1, p, ao1);
  sink.tri(a, b, c);
  sink.tri(a, c, d);
}

/** 壁を這うつた。上から垂れる房と、足元から這い上がる房。判定の面から12cm以内に収める */
export function ivyOn(c: Cell, f: Frame, u0: number, u1: number, v0: number, v1: number, seed: number, p: Paint): void {
  const W = u1 - u0;
  const H = v1 - v0;
  const put = (u: number, v: number, size: number, hang: boolean, k: number): void => {
    const r1 = hash3(u * 3, v * 3, seed);
    const r2 = hash3(v * 5, seed, u);
    const s = Math.min(size, (hang ? v - v0 : v1 - v) * 0.98, 2.1);
    const w = s * 0.46;
    if (s < 0.4 || u - w < u0 || u + w > u1) return;
    const lean = (r1 - 0.5) * 0.5;
    const up = hang ? -s : s;
    const d0 = 0.03 + r2 * 0.05;
    const tilt = 0.035;
    const at: V3 = [f.x + f.ux * u + f.nx * d0, v, f.z + f.uz * u + f.nz * d0];
    const along = lean * s * 0.4;
    card(
      c.leaf, at, [f.ux * along + f.nx * tilt, up, f.uz * along + f.nz * tilt], [f.ux * w, lean * w * 0.5, f.uz * w],
      // 葉の材質は裏からの光を通す。壁の影の側で光らないよう、法線は上を向ける
      [f.nx * 0.3 + f.ux * (r1 - 0.5) * 0.3, 1, f.nz * 0.3 + f.uz * (r1 - 0.5) * 0.3], 'ivy', shade(p, 1.05 + r2 * 0.75), k, 1,
    );
  };
  const step = 0.72;
  for (let u = u0 + 0.5; u < u1 - 0.4; u += step) {
    const wave = 0.5 + 0.5 * Math.sin(u * 0.55 + seed) * Math.sin(u * 0.23 + seed * 0.7);
    const drop = H * Math.min(0.9, 0.12 + wave * 0.75) * (0.6 + hash3(u, seed, 2) * 0.6);
    if (wave > 0.22) {
      for (let v = v1 - 0.02, k = 0; v > v1 - drop && v > v0 + 0.5; v -= 0.85, k += 1) put(u + (hash3(u, k, seed) - 0.5) * 0.5, v, 1.35 + hash3(k, u, seed) * 0.5, true, k === 0 ? 0.7 : 0.9);
    }
    const climb = H * Math.max(0, 0.75 - wave) * (0.5 + hash3(u, seed, 4) * 0.8);
    for (let v = v0, k = 0; v < v0 + climb && W > 2; v += 0.9, k += 1) put(u + (hash3(u, k, 9) - 0.5) * 0.5, v, 1.3 + hash3(k, u, 7) * 0.5, false, k === 0 ? 0.5 : 0.85);
  }
}

export type TreeKind = 'conifer' | 'broad' | 'autumn' | 'bamboo';

export interface TreeStyle {
  readonly kind: TreeKind;
  readonly bark: Paint;
  readonly leaf: Paint;
  /** 枝先に積もった雪 */
  readonly cap: Paint | null;
}

/** 場外の木。幹は形、葉は絵の板を茂みの丸みに沿って並べる */
export function tree(c: Cell, kit: Kit, t: TreeStyle, x: number, y: number, z: number, size: number, seed: number, far: boolean): void {
  void kit;
  const r = (k: number): number => hash3(seed, k, x + z);
  if (t.kind === 'conifer') return conifer(c, t, x, y, z, size, r, far);
  if (t.kind === 'bamboo') return bamboo(c, t, x, y, z, size, r, far);
  return broad(c, t, x, y, z, size, r, far);
}

function broad(c: Cell, t: TreeStyle, x: number, y: number, z: number, size: number, r: (k: number) => number, far: boolean): void {
  const h = 9.5 * size;
  const lean = (r(1) - 0.5) * 1.2;
  const top: V3 = [x + lean, y + h * 0.42, z + (r(2) - 0.5)];
  c.base.tube(x, y, z, ...top, 0.34 * size, far ? 4 : 6, t.bark, 0.75, 0.2 * size);
  const blobs = far ? 4 : 7;
  const cards = far ? 7 : 12;
  const cell: CutoutCell = t.kind === 'autumn' ? 'autumn' : 'broad';
  for (let i = 0; i < blobs; i += 1) {
    const a = (i / (blobs - 1)) * Math.PI * 2 + r(3) * 6;
    const core = i === blobs - 1;
    const off = core ? 0 : (1.7 + r(i + 4) * 1.1) * size;
    const cx = top[0] + Math.cos(a) * off;
    const cy = y + h * (core ? 0.8 : 0.52 + r(i + 11) * 0.2);
    const cz = top[2] + Math.sin(a) * off;
    const rad = (1.5 + r(i + 20) * 0.7) * size;
    if (!far) c.base.tube(...top, cx, cy, cz, 0.13 * size, 4, t.bark, 0.6, 0.04);
    const p = shade(t.leaf, 0.7 + r(i + 30) * 0.45);
    for (let j = 0; j < cards; j += 1) {
      const v = 1 - (2 * (j + 0.5)) / cards;
      const b = j * 2.399 + i;
      const s = Math.sqrt(1 - v * v);
      const n: V3 = [Math.cos(b) * s, v, Math.sin(b) * s];
      const right = norm(...cross([0, 1, 0], n));
      const flat = norm(...cross(n, right));
      // 板を外向きに少し起こす。真横から見ても線にならない
      const tip = 0.35 + r(i * 7 + j) * 0.35;
      const len = rad * 1.75;
      const up: V3 = [(flat[0] * (1 - tip) + n[0] * tip) * len, (flat[1] * (1 - tip) + n[1] * tip) * len, (flat[2] * (1 - tip) + n[2] * tip) * len];
      const w = rad * 1.05;
      const at: V3 = [cx - up[0] * 0.25, cy - up[1] * 0.25, cz - up[2] * 0.25];
      const shadeAt = 0.5 + 0.5 * Math.min(1, Math.max(0, (cy + n[1] * rad - y - h * 0.35) / (h * 0.6)));
      card(c.leaf, at, up, [right[0] * w, right[1] * w, right[2] * w], [n[0] + (cx - x) * 0.25, n[1] + 0.35, n[2] + (cz - z) * 0.25], cell, p, shadeAt * 0.6, shadeAt);
    }
  }
}

function conifer(c: Cell, t: TreeStyle, x: number, y: number, z: number, size: number, r: (k: number) => number, far: boolean): void {
  const h = 15 * size;
  c.base.tube(x, y, z, x, y + h * 0.9, z, 0.24 * size, far ? 3 : 5, t.bark, 0.6, 0.04);
  const rings = far ? 5 : 8;
  const arms = far ? 4 : 6;
  for (let i = 0; i < rings; i += 1) {
    const q = i / rings;
    const v = y + h * (0.13 + q * 0.78);
    const len = (4.1 * (1 - q) ** 0.85 + 0.5) * size * (0.85 + r(i) * 0.3);
    const p = shade(t.cap && i % 2 ? t.cap : t.leaf, 0.66 + q * 0.34 + r(i + 9) * 0.16);
    for (let j = 0; j < arms; j += 1) {
      const a = (j / arms) * Math.PI * 2 + i * 1.3 + r(1);
      const cs = Math.cos(a);
      const sn = Math.sin(a);
      const fall = 0.42 - q * 0.25;
      card(
        c.leaf, [x, v, z], [cs * len, -len * fall, sn * len], [-sn * len * 0.62, 0, cs * len * 0.62],
        [cs * 0.8, 0.75, sn * 0.8], 'conifer', p, 0.42, 1,
      );
    }
  }
  const w = 1.1 * size;
  for (const [ax, az] of [[1, 0], [0, 1]] as const) {
    card(c.leaf, [x, y + h * 0.82, z], [0, h * 0.2, 0], [ax * w, 0, az * w], [az, 0.6, ax], 'conifer', t.cap ?? t.leaf, 0.8, 1);
  }
}

function bamboo(c: Cell, t: TreeStyle, x: number, y: number, z: number, size: number, r: (k: number) => number, far: boolean): void {
  const n = far ? 4 : 7;
  for (let i = 0; i < n; i += 1) {
    const ox = x + (r(i) - 0.5) * 6;
    const oz = z + (r(i + 20) - 0.5) * 6;
    const h = (12 + r(i + 40) * 7) * size;
    const a = r(i + 60) * Math.PI * 2;
    const lean = 0.6 + r(i + 80) * 1.8;
    const dx = Math.cos(a) * lean;
    const dz = Math.sin(a) * lean;
    c.base.tube(ox, y, oz, ox + dx * 0.45, y + h * 0.62, oz + dz * 0.45, 0.085, far ? 3 : 4, t.bark, 0.7, 0.06);
    const p = shade(t.leaf, 0.72 + r(i + 100) * 0.45);
    // 枝は節ごとに互い違いに出し、先へ行くほど短い
    const sprigs = far ? 5 : 15;
    for (let j = 0; j < sprigs; j += 1) {
      const k = 0.34 + (j / sprigs) * 0.66;
      const b = a + j * 2.4;
      const len = (far ? 3.4 : 2.1) * size * (1.15 - k * 0.5);
      const w = len * (far ? 0.52 : 0.4);
      const cs = Math.cos(b);
      const sn = Math.sin(b);
      const rise = 0.55 - r(i * 5 + j) * 0.7;
      card(
        c.leaf, [ox + dx * k, y + h * k, oz + dz * k], [cs * len, rise * len, sn * len], [-sn * w * 0.8, w * 0.6, cs * w * 0.8],
        [cs * 0.7, 0.7, sn * 0.7], 'bamboo', p, 0.5 + k * 0.2, 1,
      );
    }
  }
}
