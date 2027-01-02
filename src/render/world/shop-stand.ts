import * as THREE from 'three';
import { Face, frameAt, hash3, MeshSink, paint, shade, tinted, type Frame, type Paint } from './architecture-mesh';

/** ゾンビの売り場。正面は +z、足元が原点 */
export type ShopStand = 'perk' | 'box' | 'forge' | 'rack' | 'gate' | 'altar';

const FRONT: Frame = frameAt(0, 0, 0, 1);
const steel = paint('metal_painted', '#70777b');
const dark = paint('metal_painted', '#2b2e31');
const cream = paint('metal_painted', '#e3dcc8');
const plank = paint('wood_plank', '#a78a66');
const beam = paint('wood_beam', '#8f7458');
const rust = paint('metal_rust', '#b59a86');
const stone = paint('stone_block', '#a9a59b');

interface Out { readonly s: MeshSink; readonly g: MeshSink }

/** 光る面の塗り。白飛びしない明るさで止める */
const glowPaint = (hex: string, k: number): Paint => {
  const p = paint('plaster', hex);
  // 黄や水色はそのままだと赤や青よりずっと明るく、滲んで形が消える
  return shade(p, k * Math.min(1, 0.42 / (p.r * 0.21 + p.g * 0.72 + p.b * 0.07 + 0.05)));
};

/** 冷蔵庫型の自販機。色はパークごと、中の瓶と看板が光る */
function perk({ s, g }: Out, accent: string): void {
  const body = tinted(paint('metal_painted', accent), '#3a3431', 0.28);
  const lit = glowPaint(accent, 0.85);
  const pale = tinted(lit, '#b9ae98', 0.7);
  const W = 0.47;
  const H = 1.98;
  const all = Face.Wall | Face.Back;
  s.bevelBox(FRONT, -W + 0.05, 0, -0.34, W - 0.05, 0.14, 0.3, 0.02, dark, all, 0.5, 0.8);
  s.bevelBox(FRONT, -W, 0.14, -0.36, W, H, 0.32, 0.045, body, all, 0.72, 1);
  // 看板の箱。上へ行くほど前に出る
  s.slant(FRONT, -W - 0.04, H - 0.32, 0.33, W + 0.04, H - 0.32, 0.33, W + 0.04, H + 0.16, 0.46, -W - 0.04, H + 0.16, 0.46, cream);
  s.flat(FRONT, -W - 0.04, -0.2, W + 0.04, 0.46, H + 0.16, body, true);
  s.slant(FRONT, W + 0.04, H - 0.32, 0.33, W + 0.04, H - 0.32, -0.2, W + 0.04, H + 0.16, -0.2, W + 0.04, H + 0.16, 0.46, body);
  s.slant(FRONT, -W - 0.04, H - 0.32, -0.2, -W - 0.04, H - 0.32, 0.33, -W - 0.04, H + 0.16, 0.46, -W - 0.04, H + 0.16, -0.2, body);
  s.slant(FRONT, W + 0.04, H - 0.32, -0.2, -W - 0.04, H - 0.32, -0.2, -W - 0.04, H + 0.16, -0.2, W + 0.04, H + 0.16, -0.2, body);
  const sign = (u0: number, t0: number, u1: number, t1: number, p: Paint, out = 0.006): void => {
    const v = (t: number): number => H - 0.32 + 0.48 * t;
    const d = (t: number): number => 0.33 + 0.13 * t + out;
    g.slant(FRONT, u0, v(t0), d(t0), u1, v(t0), d(t0), u1, v(t1), d(t1), u0, v(t1), d(t1), p);
  };
  sign(-W + 0.03, 0.12, W - 0.03, 0.9, lit);
  // 名前の代わりの波と点。遠くでは明るい帯に見える
  for (let i = 0; i < 5; i += 1) {
    const u = -0.3 + i * 0.13;
    const k = 0.2 + 0.18 * Math.abs(Math.sin(i * 1.9 + accent.charCodeAt(2)));
    sign(u, 0.5 - k, u + 0.08, 0.5 + k, pale, 0.012);
  }
  // 瓶の棚
  const win = [-W + 0.07, 0.82, 0.16, H - 0.4] as const;
  s.rect(FRONT, win[0], win[1], win[2], win[3], 0.325, shade(dark, 0.35));
  for (let r = 0; r < 3; r += 1) {
    const v = win[1] + 0.03 + r * 0.25;
    s.box(FRONT, win[0], v - 0.02, 0.325, win[2], v, 0.36, steel, Face.Wall);
    for (let i = 0; i < 4; i += 1) {
      const x = win[0] + 0.065 + i * 0.13;
      const q = hash3(i, r, accent.charCodeAt(3)) > 0.3 ? shade(lit, 0.6 + 0.35 * hash3(r, i, 2)) : shade(pale, 0.5);
      g.lathe(x, 0.335, [[0.036, v], [0.036, v + 0.12], [0.015, v + 0.155], [0.015, v + 0.19]], 6, q);
    }
  }
  for (const [a, b, c, d] of [[win[0] - 0.03, win[1] - 0.03, win[2] + 0.03, win[1]], [win[0] - 0.03, win[3], win[2] + 0.03, win[3] + 0.03], [win[0] - 0.03, win[1], win[0], win[3]], [win[2], win[1], win[2] + 0.03, win[3]]] as const) {
    s.bevelBox(FRONT, a, b, 0.32, c, d, 0.375, 0.01, steel, Face.Wall);
  }
  // 操作盤
  s.bevelBox(FRONT, 0.23, 1.0, 0.32, 0.42, 1.52, 0.35, 0.012, steel, Face.Wall);
  for (let i = 0; i < 4; i += 1) g.rect(FRONT, 0.255, 1.4 - i * 0.075, 0.345, 1.445 - i * 0.075, 0.354, i === 1 ? pale : shade(lit, 0.7));
  s.box(FRONT, 0.365, 1.36, 0.35, 0.4, 1.47, 0.362, dark, Face.Wall);
  s.lathe(0.38, 0.36, [[0.001, 1.06], [0.03, 1.07], [0.03, 1.13], [0.001, 1.14]], 8, dark);
  // 取り出し口と帯
  s.rect(FRONT, -W + 0.1, 0.34, 0.2, 0.6, 0.326, shade(dark, 0.3), 0.6, 1);
  s.slant(FRONT, -W + 0.1, 0.44, 0.37, 0.2, 0.44, 0.37, 0.2, 0.6, 0.33, -W + 0.1, 0.6, 0.33, steel);
  for (const v of [0.7, 0.755]) s.box(FRONT, -W - 0.006, v, -0.3, W + 0.006, v + 0.03, 0.328, cream, Face.Front | Face.Left | Face.Right);
  // 背中の管と、上の回転灯
  s.tube(0.34, 0.2, -0.38, 0.34, H + 0.1, -0.38, 0.03, 6, rust);
  s.tube(0.34, H + 0.1, -0.38, 0.1, H + 0.22, -0.2, 0.03, 6, rust);
  s.lathe(0, 0.05, [[0.07, H + 0.16], [0.07, H + 0.2]], 8, dark);
  g.lathe(0, 0.05, [[0.055, H + 0.2], [0.055, H + 0.28], [0.02, H + 0.32]], 8, lit);
}

/** ？の形。点と弧でできた文字 */
function question(g: MeshSink, f: Frame, u: number, v: number, k: number, d: number, p: Paint): void {
  const pts: [number, number][] = [];
  for (let i = 0; i <= 7; i += 1) {
    const a = Math.PI * (1 - (i / 7) * 1.32);
    pts.push([Math.cos(a) * 0.3, 0.68 + Math.sin(a) * 0.3]);
  }
  pts.push([0, 0.36], [0, 0.24]);
  const w = 0.055;
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const [ax, ay] = pts[i]!;
    const [bx, by] = pts[i + 1]!;
    const l = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / l) * w;
    const ny = ((bx - ax) / l) * w;
    const P = (x: number, y: number): [number, number, number] => [u + x * k, v + y * k, d];
    g.slant(f, ...P(ax - nx, ay - ny), ...P(bx - nx, by - ny), ...P(bx + nx, by + ny), ...P(ax + nx, ay + ny), p);
    g.slant(f, ...P(ax + nx, ay + ny), ...P(bx + nx, by + ny), ...P(bx - nx, by - ny), ...P(ax - nx, ay - ny), p);
  }
  g.rect(f, u - 0.06 * k, v, u + 0.06 * k, v + 0.12 * k, d, p);
}

/** 謎の箱。金具の付いた長持。ふたの隙間から光が漏れる */
function box({ s, g }: Out): void {
  const warm = glowPaint('#ffc04a', 0.85);
  const W = 0.78;
  const D = 0.36;
  const H = 0.66;
  s.bevelBox(FRONT, -W - 0.08, 0, -D - 0.08, W + 0.08, 0.08, D + 0.08, 0.02, beam, Face.Wall | Face.Back, 0.5, 0.9);
  for (const [nx, nz, half, out] of [[0, 1, W, D], [0, -1, W, D], [1, 0, D, W], [-1, 0, D, W]] as const) {
    const f = frameAt(nx * out, nz * out, nx, nz);
    const n = nz !== 0 ? 3 : 2;
    for (let j = 0; j < n; j += 1) {
      s.bevelBox(f, -half, 0.09 + ((H - 0.1) * j) / n, -0.05, half, 0.075 + ((H - 0.1) * (j + 1)) / n, hash3(j, nx, nz) * 0.008, 0.012, shade(plank, 0.8 + hash3(j, nx + 2, nz) * 0.35), Face.Wall, 0.7 + j * 0.1);
    }
    for (const e of [-1, 1]) s.bevelBox(f, e * half - 0.05, 0.08, -0.02, e * half + 0.05, H, 0.022, 0.01, rust, Face.Wall, 0.7, 1);
    if (nz !== 0) {
      for (const u of [-0.3, 0.3]) s.bevelBox(f, u - 0.03, 0.08, 0, u + 0.03, H, 0.018, 0.008, dark, Face.Wall, 0.7, 1);
      for (const u of [-0.54, 0, 0.54]) question(g, f, u, 0.16, 0.42, 0.014, warm);
    } else {
      s.tube(f.x + nx * 0.03, 0.44, -0.12, f.x + nx * 0.09, 0.38, -0.08, 0.014, 5, dark);
      s.tube(f.x + nx * 0.09, 0.38, -0.08, f.x + nx * 0.09, 0.38, 0.08, 0.014, 5, dark);
      s.tube(f.x + nx * 0.09, 0.38, 0.08, f.x + nx * 0.03, 0.44, 0.12, 0.014, 5, dark);
    }
  }
  // 中の光と、後ろ側を蝶番にして開きかけたふた
  g.flat(FRONT, -W + 0.04, -D + 0.04, W - 0.04, D - 0.04, H - 0.05, warm, true);
  const tilt = 0.34;
  const c = Math.cos(tilt);
  const n = Math.sin(tilt);
  const lid = (u0: number, a: number, t0: number, u1: number, b: number, t1: number, p: Paint): void => {
    const at = (q: number, t: number): [number, number] => [H + q * n + t * c, -D + q * c - t * n];
    const quad = (A: [number, number], B: [number, number], k: number): void => s.slant(FRONT, u0, A[0], A[1], u1, A[0], A[1], u1, B[0], B[1], u0, B[0], B[1], p, k);
    quad(at(b, t0), at(b, t1), 0.9);
    quad(at(b, t1), at(a, t1), 1);
    quad(at(a, t1), at(a, t0), 0.8);
    quad(at(a, t0), at(b, t0), 0.5);
    for (const [u, flip] of [[u0, true], [u1, false]] as const) {
      const q = [at(b, t0), at(a, t0), at(a, t1), at(b, t1)];
      const o = flip ? [q[1]!, q[0]!, q[3]!, q[2]!] : q;
      s.slant(FRONT, u, ...o[0]!, u, ...o[1]!, u, ...o[2]!, u, ...o[3]!, p, 0.85);
    }
  };
  const len = D * 2 + 0.02;
  for (let j = 0; j < 3; j += 1) lid(-W, (len * j) / 3 + 0.004, 0, W, (len * (j + 1)) / 3 - 0.004, 0.07, shade(plank, 0.85 + j * 0.1));
  for (const u of [-W + 0.02, -0.3, 0.3, W - 0.02]) lid(u - 0.04, 0, 0.065, u + 0.04, len + 0.015, 0.085, rust);
}

/** 鍛神台。石の炉、金床、注連縄の柱 */
function forge({ s }: Out): void {
  const iron = paint('metal_painted', '#4a4e54');
  s.bevelBox(FRONT, -1.0, 0, -0.75, 1.0, 0.14, 0.7, 0.03, stone, Face.Wall | Face.Back, 0.5, 1);
  // 炉
  const f = frameAt(0, -0.3, 0, 1);
  const q = shade(stone, 0.72);
  s.bevelBox(f, -0.62, 0.14, -0.4, -0.3, 1.0, 0, 0.03, q, Face.Wall | Face.Back, 0.6, 1);
  s.bevelBox(f, 0.3, 0.14, -0.4, 0.62, 1.0, 0, 0.03, q, Face.Wall | Face.Back, 0.6, 1);
  s.bevelBox(f, -0.66, 1.0, -0.42, 0.66, 1.2, 0.03, 0.03, stone, Face.All);
  s.box(f, -0.3, 0.14, -0.4, 0.3, 0.36, -0.02, q, Face.Wall, 0.5, 0.7);
  s.rect(f, -0.3, 0.36, 0.3, 1.0, -0.38, shade(dark, 0.3));
  s.slant(f, -0.5, 1.2, 0, 0.5, 1.2, 0, 0.2, 1.72, -0.14, -0.2, 1.72, -0.14, q);
  s.slant(f, 0.5, 1.2, 0, 0.5, 1.2, -0.4, 0.2, 1.72, -0.28, 0.2, 1.72, -0.14, q, 0.85);
  s.slant(f, -0.5, 1.2, -0.4, -0.5, 1.2, 0, -0.2, 1.72, -0.14, -0.2, 1.72, -0.28, q, 0.85);
  s.slant(f, 0.5, 1.2, -0.4, -0.5, 1.2, -0.4, -0.2, 1.72, -0.28, 0.2, 1.72, -0.28, q, 0.7);
  s.bevelBox(f, -0.2, 1.72, -0.3, 0.2, 2.3, -0.1, 0.02, q, Face.Wall | Face.Back);
  // 金床と台の丸太
  s.lathe(0, 0.32, [[0.24, 0.14], [0.22, 0.5], [0.001, 0.5]], 10, beam, true, 0, 0.6, 1);
  const a = frameAt(0, 0.32, 0, 1);
  s.bevelBox(a, -0.2, 0.5, -0.13, 0.2, 0.58, 0.13, 0.015, iron, Face.Wall | Face.Back);
  s.bevelBox(a, -0.1, 0.58, -0.08, 0.1, 0.68, 0.08, 0.01, iron, Face.Wall | Face.Back);
  s.bevelBox(a, -0.26, 0.68, -0.12, 0.2, 0.82, 0.12, 0.02, shade(iron, 1.5), Face.All);
  s.tube(0.2, 0.765, 0.32, 0.46, 0.79, 0.32, 0.055, 7, shade(iron, 1.5), 1, 0.008);
  s.tube(-0.18, 0.83, 0.26, 0.2, 0.9, 0.42, 0.018, 6, beam);
  s.bevelBox(frameAt(-0.16, 0.27, 0, 1), -0.05, 0.82, -0.08, 0.05, 0.93, 0.08, 0.015, iron, Face.All);
  // 柱と縄
  for (const e of [-1, 1]) {
    s.lathe(e * 0.88, 0.5, [[0.09, 0.14], [0.085, 2.2], [0.1, 2.24], [0.001, 2.28]], 8, paint('wood_beam', '#a05240'), true, 0, 0.6, 1);
    s.lathe(e * 0.88, 0.5, [[0.13, 0.14], [0.13, 0.3], [0.09, 0.34]], 8, dark);
  }
  const rope = paint('fabric', '#d9c692');
  let last: [number, number] = [-0.88, 2.0];
  for (let i = 1; i <= 8; i += 1) {
    const t = i / 8;
    const next: [number, number] = [-0.88 + 1.76 * t, 2.0 - Math.sin(Math.PI * t) * 0.2];
    s.tube(last[0], last[1], 0.5, next[0], next[1], 0.5, 0.045 + 0.02 * Math.sin(Math.PI * t), 7, rope);
    if (i % 2 === 0 && i < 8) {
      const sh = paint('fabric', '#f2efe6');
      for (let k = 0; k < 3; k += 1) {
        const u = next[0] + (k % 2 ? 0.035 : -0.035);
        for (const g2 of [frameAt(0, 0.5, 0, 1), frameAt(0, 0.5, 0, -1)]) {
          const m = g2.nz > 0 ? u : -u;
          s.rect(g2, m - 0.05, next[1] - 0.16 - k * 0.09, m + 0.05, next[1] - 0.06 - k * 0.09, 0.002, sh);
        }
      }
    }
    last = next;
  }
}

/** 炉の火と、脈打つ結晶。明るさを外から変えるので、別の材質で描く */
export function forgeFire(): THREE.BufferGeometry {
  const g = new MeshSink();
  const hot = paint('plaster', '#ffffff');
  const f = frameAt(0, -0.3, 0, 1);
  g.rect(f, -0.29, 0.37, 0.29, 0.86, -0.3, hot, 1, 0.3);
  g.flat(f, -0.29, -0.3, 0.29, -0.03, 0.37, hot, true, 1, 0.6);
  for (let i = 0; i < 5; i += 1) {
    const u = -0.2 + i * 0.1;
    g.slantTri(f, u - 0.07, 0.37, -0.16, u + 0.07, 0.37, -0.16, u + (i % 2 ? 0.03 : -0.03), 0.62 + hash3(i, 3, 1) * 0.22, -0.18, hot);
  }
  // 金床の上に置いた、打ちかけの刃
  g.slant(frameAt(0, 0.32, 0, 1), -0.02, 0.826, 0.03, 0.5, 0.832, 0.03, 0.5, 0.832, -0.03, -0.02, 0.826, -0.03, hot);
  g.lathe(0, 0.5, [[0.001, 1.28], [0.13, 1.46], [0.001, 1.7]], 4, hot, false);
  const geometry = g.geometry()!;
  geometry.deleteAttribute('surf');
  geometry.deleteAttribute('uv');
  geometry.deleteAttribute('thin');
  return geometry;
}

/** 壁掛けの武器棚。板の壁に笠の付いた灯り、弾の箱 */
function rack({ s, g }: Out): void {
  const W = 0.66;
  s.bevelBox(FRONT, -W - 0.05, 0, -0.34, W + 0.05, 0.1, 0.36, 0.02, dark, Face.Wall | Face.Back, 0.5, 1);
  for (const e of [-1, 1]) {
    s.bevelBox(FRONT, e * W - 0.045, 0.1, -0.1, e * W + 0.045, 2.02, 0.02, 0.012, steel, Face.Wall | Face.Back, 0.6, 1);
    s.tube(e * W, 1.5, -0.08, e * W, 0.1, -0.32, 0.025, 6, steel);
  }
  const back = frameAt(0, -0.06, 0, -1);
  for (let j = 0; j < 6; j += 1) {
    const v = 0.56 + j * 0.235;
    const p = shade(plank, 0.72 + hash3(j, 5, 2) * 0.4);
    s.bevelBox(FRONT, -W + 0.045, v, -0.06, W - 0.045, v + 0.225, -0.005 - hash3(j, 2, 2) * 0.01, 0.01, p, Face.Wall);
    s.rect(back, -W + 0.045, v, W - 0.045, v + 0.225, 0, shade(p, 0.7));
  }
  // 銃を受ける掛け金
  for (const u of [-0.26, 0.2]) {
    s.box(FRONT, u - 0.015, 0.98, -0.01, u + 0.015, 1.03, 0.14, steel, Face.Wall);
    s.box(FRONT, u - 0.015, 0.98, 0.12, u + 0.015, 1.08, 0.14, steel, Face.Wall | Face.Back);
  }
  // 弾の箱
  for (const [u, w, h, hex] of [[-0.36, 0.3, 0.2, '#7d8a5c'], [0.02, 0.3, 0.2, '#7d8a5c'], [0.4, 0.28, 0.26, '#8a7350']] as const) {
    const p = paint('metal_painted', hex);
    s.bevelBox(FRONT, u - w / 2, 0.1, 0.02, u + w / 2, 0.1 + h, 0.24, 0.015, p, Face.Wall | Face.Back, 0.6, 1);
    s.box(FRONT, u - w / 2 - 0.006, 0.06 + h, 0.014, u + w / 2 + 0.006, 0.075 + h, 0.246, shade(p, 0.6), Face.Wall);
    s.rect(FRONT, u - 0.07, 0.15, u + 0.07, 0.21, 0.242, tinted(cream, hex, 0.2));
  }
  // 笠と灯り
  s.slant(FRONT, -W, 1.98, 0.34, W, 1.98, 0.34, W, 2.14, -0.06, -W, 2.14, -0.06, tinted(steel, '#3c6a8a', 0.5));
  s.slant(FRONT, W, 1.97, 0.34, -W, 1.97, 0.34, -W, 2.12, -0.06, W, 2.12, -0.06, dark, 0.6);
  g.slant(FRONT, W - 0.14, 2.005, 0.22, -W + 0.14, 2.005, 0.22, -W + 0.14, 2.03, 0.14, W - 0.14, 2.03, 0.14, glowPaint('#cfe8ff', 0.85));
  // 値札の帯
  g.rect(FRONT, -W + 0.08, 0.6, W - 0.08, 0.628, 0.006, glowPaint('#4aa4ff', 0.8));
}

/** 板と鉄筋でふさいだ門。当たり判定は幅1.6m、高さ2.1m */
function gate({ s, g }: Out): void {
  for (const e of [-1, 1]) {
    s.bevelBox(FRONT, e * 0.76 - 0.09, 0, -0.1, e * 0.76 + 0.09, 2.16, 0.1, 0.02, beam, Face.All, 0.55, 1);
    s.bevelBox(FRONT, e * 0.76 - 0.14, 0, -0.14, e * 0.76 + 0.14, 0.24, 0.14, 0.03, stone, Face.Wall | Face.Back, 0.5, 1);
  }
  s.bevelBox(FRONT, -0.92, 2.04, -0.11, 0.92, 2.2, 0.11, 0.02, beam, Face.All);
  for (const side of [1, -1] as const) {
    const f = frameAt(0, 0, 0, side);
    for (let j = 0; j < 6; j += 1) {
      const v = 0.2 + j * 0.31;
      const k = (hash3(j, side, 3) - 0.5) * 0.26;
      const h = 0.19 + hash3(j, side, 4) * 0.06;
      const d = 0.05 + hash3(j, side, 5) * 0.03;
      const p = shade(plank, 0.6 + hash3(j, side, 6) * 0.5);
      s.slant(f, -0.8, v - k, d, 0.8, v + k, d, 0.8, v + k + h, d, -0.8, v - k + h, d, p);
      s.slant(f, -0.8, v - k + h, d, 0.8, v + k + h, d, 0.8, v + k + h, 0, -0.8, v - k + h, 0, p, 0.9);
      s.slant(f, -0.8, v - k, 0, 0.8, v + k, 0, 0.8, v + k, d, -0.8, v - k, d, p, 0.5);
    }
    s.bevelBox(f, -0.3, 1.12, 0.09, 0.3, 1.5, 0.11, 0.008, paint('metal_painted', '#a83a2c'), Face.Wall);
    g.rect(f, -0.25, 1.27, 0.25, 1.35, 0.114, glowPaint('#ffe0a0', 0.8));
  }
  for (const u of [-0.42, 0, 0.42]) s.tube(u, 0.02, 0, u + 0.02, 2.06, 0, 0.018, 5, rust);
}

/** 供物を載せる石の台。柱に縄を巻き、上の皿の縁が光る */
function altar({ s, g }: Out, accent: string): void {
  const worn = tinted(stone, '#5d5a52', 0.35);
  const rope = paint('wood_plank', '#c9b283');
  s.bevelBox(FRONT, -0.42, 0, -0.42, 0.42, 0.14, 0.42, 0.03, worn, Face.All, 0.5, 0.9);
  s.bevelBox(FRONT, -0.32, 0.14, -0.32, 0.32, 0.26, 0.32, 0.025, stone, Face.All, 0.6, 1);
  s.lathe(0, 0, [[0.25, 0.26], [0.19, 0.36], [0.165, 0.66], [0.2, 0.8]], 8, stone);
  s.bevelBox(FRONT, -0.31, 0.8, -0.31, 0.31, 0.92, 0.31, 0.03, stone, Face.All, 0.7, 1);
  for (const [v, r] of [[0.5, 0.205], [0.545, 0.2], [0.59, 0.198]] as const) {
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * Math.PI * 2;
      const b = ((i + 1) / 10) * Math.PI * 2;
      s.tube(Math.cos(a) * r, v, Math.sin(a) * r, Math.cos(b) * r, v + 0.012, Math.sin(b) * r, 0.026, 5, shade(rope, 0.8 + hash3(i, v * 100, 3) * 0.35));
    }
  }
  const lit = glowPaint(accent, 0.9);
  for (const side of [0, 1, 2, 3]) {
    const f = frameAt(0, 0, side % 2 ? side - 2 : 0, side % 2 ? 0 : 1 - side);
    g.rect(f, -0.24, 0.845, 0.24, 0.872, 0.313, lit);
    // 紙垂
    for (const u of [-0.06, 0.06]) s.slant(f, u - 0.03, 0.34, 0.235, u + 0.03, 0.34, 0.235, u + 0.03, 0.49, 0.225, u - 0.03, 0.49, 0.225, cream);
  }
  g.lathe(0, 0, [[0.001, 0.93], [0.17, 0.925]], 16, shade(lit, 0.7), false);
}

const MAKE: Readonly<Record<ShopStand, (out: Out, accent: string) => void>> = { perk, box, forge, rack, gate, altar };

/** 売り場の形。body はステージと同じ材質で描き、glow は光を受けない材質で描く */
export function shopStand(kind: ShopStand, accent = '#ffffff'): { body: THREE.BufferGeometry; glow: THREE.BufferGeometry | null } {
  const out: Out = { s: new MeshSink(), g: new MeshSink() };
  MAKE[kind](out, accent);
  const glow = out.g.geometry();
  glow?.deleteAttribute('surf');
  glow?.deleteAttribute('uv');
  glow?.deleteAttribute('thin');
  return { body: out.s.geometry()!, glow };
}
