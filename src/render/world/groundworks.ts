import { mulberry32, type Rand } from '../../core/rng';
import type { BoxSpec } from '../../game/stage';
import type { Cells } from './architecture';
import type { Cell, Kit } from './architecture-kit';
import { Face, frameAt, hash3, paint, shade, tinted, type Frame, type Paint } from './architecture-mesh';
import type { Road } from './ground-map';
import type { Pool } from './pools';
import { OpenGround } from './props-space';

/** 道の縁に置く物 */
type Edge = 'concrete' | 'painted' | 'stone' | 'snow' | 'buried' | 'none';
/** 広場を横切る帯 */
type Band = 'trench' | 'flags' | 'path' | 'duct' | 'boards' | 'lava' | 'gutter' | 'rail' | 'cables';

interface Works {
  readonly edge: Edge;
  /** x 向きに走る帯と、z 向きに走る帯。並んだ順に、端から等しい間で割り当てる */
  readonly x: readonly Band[];
  readonly z: readonly Band[];
  /** 広く空いた所に敷く、石の輪の模様の数 */
  readonly rings?: number;
}

const STYLE: Readonly<Record<Kit['style'], Works>> = {
  industrial: { edge: 'concrete', x: ['rail', 'trench', 'cables', 'trench'], z: ['trench', 'duct', 'trench'] },
  concrete: { edge: 'painted', x: ['trench', 'duct', 'trench', 'cables'], z: ['duct', 'trench', 'trench'] },
  brick: { edge: 'stone', x: ['rail', 'gutter', 'flags', 'gutter'], z: ['flags', 'gutter', 'flags'] },
  european: { edge: 'stone', x: ['gutter', 'flags', 'flags', 'gutter'], z: ['flags', 'gutter', 'flags', 'flags'], rings: 5 },
  japanese: { edge: 'stone', x: ['path', 'gutter', 'path', 'gutter'], z: ['gutter', 'path', 'gutter', 'path'] },
  desert: { edge: 'buried', x: ['flags', 'path', 'flags'], z: ['flags', 'flags', 'path'], rings: 3 },
  alpine: { edge: 'stone', x: ['gutter', 'flags', 'path'], z: ['flags', 'gutter', 'flags'] },
  ruin: { edge: 'concrete', x: ['trench', 'cables', 'gutter', 'trench'], z: ['gutter', 'trench', 'cables'] },
  infernal: { edge: 'stone', x: ['lava', 'gutter', 'lava', 'rail'], z: ['lava', 'flags', 'lava'] },
};

const OWN: Readonly<Record<string, Partial<Works>>> = {
  kunren: { z: ['duct', 'trench', 'cables', 'trench'] },
  souko: { x: ['rail', 'trench', 'rail', 'cables'] },
  kouwan: { x: ['rail', 'trench', 'cables', 'trench'], z: ['trench', 'duct', 'rail'] },
  okujou: { edge: 'concrete', x: ['boards', 'trench', 'boards'], z: ['trench', 'boards', 'trench'] },
  setsugen: { edge: 'snow', x: ['boards', 'flags', 'boards'], z: ['boards', 'boards', 'flags'] },
  z06: { edge: 'snow', x: ['boards', 'duct', 'trench'], z: ['trench', 'boards', 'cables'] },
  saisekiba: { edge: 'none', x: ['rail', 'boards', 'cables'], z: ['cables', 'boards', 'rail'] },
  haieki: { x: ['rail', 'rail', 'rail', 'gutter'], z: ['flags', 'gutter', 'boards'] },
  koushou: { x: ['rail', 'gutter', 'rail', 'trench'], z: ['trench', 'cables', 'flags'] },
  yoichi: { edge: 'concrete', x: ['gutter', 'trench', 'path'], z: ['trench', 'gutter', 'cables'] },
  tanada: { x: ['gutter', 'path'], z: ['gutter'] },
  z01: { x: ['rail', 'trench', 'gutter'], z: ['trench', 'gutter', 'cables'] },
  z03: { x: ['boards', 'rail', 'cables'], z: ['gutter', 'boards', 'trench'] },
  z07: { edge: 'painted', x: ['trench', 'duct', 'trench', 'cables', 'trench'], z: ['trench', 'cables', 'trench', 'duct', 'trench'] },
  z08: { edge: 'stone', x: ['gutter', 'flags', 'boards'], z: ['gutter', 'flags', 'cables'] },
  z09: { edge: 'concrete', x: ['boards', 'cables', 'trench', 'boards'], z: ['cables', 'boards', 'trench'] },
  renshujo: { edge: 'none', x: ['trench', 'duct'], z: ['trench'] },
  kuko: { edge: 'painted', x: ['trench', 'duct', 'trench'], z: ['trench', 'duct', 'trench', 'duct'] },
};

export function groundworksFor(stageId: string, style: Kit['style']): Works {
  return { ...STYLE[style], ...OWN[stageId] };
}

interface Run {
  readonly axis: 'x' | 'z';
  /** 走る向きと直角の位置 */
  readonly center: number;
  readonly from: number;
  readonly to: number;
}

/** 走る向きに u、直角に d を取る座標系 */
function along(run: Run): { f: Frame; u0: number; u1: number } {
  return run.axis === 'x'
    ? { f: frameAt(0, run.center, 0, 1), u0: run.from, u1: run.to }
    : { f: frameAt(run.center, 0, 1, 0), u0: -run.to, u1: -run.from };
}

const WIDTH: Readonly<Record<Band, number>> = {
  trench: 0.7, flags: 1.2, path: 2, duct: 0.6, boards: 1.6, lava: 1.4, gutter: 0.9, rail: 2.5, cables: 0.9,
};
/** 道を横切ってよい帯 */
const ACROSS: ReadonlySet<Band> = new Set(['trench', 'duct', 'rail', 'cables']);
const LONG = Face.Front | Face.Back | Face.Top;
/** 1区画に入れる長さ(m)。区画の外へはみ出すと、見えない所まで描く */
const PIECE = 8;

/**
 * 広い地面に、縁石、側溝、線路、敷石、配線のような低い物を敷く。
 * どれも足首より低く、当たり判定を持たない。遮蔽物と見間違える高さの物は置かない。
 */
export function dressGround(
  boxes: readonly BoxSpec[], roads: readonly Road[], pools: readonly Pool[], kit: Kit, grid: Cells, stage: { readonly id: string; readonly size: number; readonly seed: number },
): void {
  const half = stage.size / 2;
  const ground = new OpenGround(boxes, half);
  const rand = mulberry32(stage.seed ^ 0x3ac51f);
  const works = groundworksFor(stage.id, kit.style);
  const rings = ringSpots(ground, roads, half, works.rings ?? 0);
  const open = (axis: 'x' | 'z', t: number, c: number, r: number): boolean => {
    const [x, z] = axis === 'x' ? [t, c] : [c, t];
    return ground.free(x, z, r) && ground.floor(x, z) === 0
      && !rings.some((o) => Math.hypot(o.x - x, o.z - z) < RING + 0.3 + r)
      && !pools.some((p) => p.paddy && Math.abs(p.x - x) < p.w / 2 + 0.6 + r && Math.abs(p.z - z) < p.d / 2 + 0.6 + r);
  };
  for (const p of pools) if (p.paddy) ridge(kit, grid, p, rand);
  for (const o of rings) ring(kit, grid, ground, o.x, o.z, rand);
  if (works.edge !== 'none') {
    for (const road of roads) {
      for (const side of [-1, 1]) {
        const center = road.center + side * (road.half + 0.18);
        const runs = clearRuns(half, (t) => open(road.axis, t, center, 0.3) && !roads.some((o) => o.axis !== road.axis && Math.abs(o.center - t) < o.half + 1.1));
        for (const [from, to] of runs) if (to - from > 3) edging(works.edge, kit, grid, { axis: road.axis, center, from, to }, side, rand);
      }
    }
  }
  for (const axis of ['x', 'z'] as const) {
    const bands = works[axis];
    // 端から端まで等しく割り、区切りごとに一番よく通る所へ1本ずつ引く。真ん中に寄せると、湧く場所のある隅が空く
    const lane = (half * 2 - 24) / bands.length;
    for (let k = 0; k < bands.length; k += 1) {
      const band = bands[k]!;
      const r = WIDTH[band] / 2 + 0.1;
      let best: { center: number; runs: [number, number][]; score: number } | null = null;
      const mid = -half + 12 + lane * (k + 0.5);
      for (let c = mid - lane * 0.42; c <= mid + lane * 0.42; c += 2.5) {
        if (roads.some((o) => o.axis === axis && Math.abs(o.center - c) < o.half + r + 1)) continue;
        const runs = clearRuns(half, (t) => open(axis, t, c, r)
          && (ACROSS.has(band) || !roads.some((o) => o.axis !== axis && Math.abs(o.center - t) < o.half + 0.6))).filter(([a, b]) => b - a > 7);
        const score = runs.reduce((n, [a, b]) => n + b - a, 0) * (1 - (Math.abs(c - mid) / lane) * 0.3);
        if (!best || score > best.score) best = { center: c, runs, score };
      }
      if (!best || best.score < 12) continue;
      for (const [a, b] of best.runs) {
        const trim = ACROSS.has(band) ? 0.3 : (b - a) * 0.12 * rand();
        lay(band, kit, grid, { axis, center: best.center, from: a + trim, to: b - trim }, rand);
      }
    }
  }
}

/** 石の輪の外側の半径(m) */
const RING = 6.6;

/** 道から外れて広く空いた所を、互いに離して選ぶ */
function ringSpots(ground: OpenGround, roads: readonly Road[], half: number, count: number): { x: number; z: number }[] {
  const found: { x: number; z: number; room: number }[] = [];
  if (!count) return found;
  const edge = half - RING - 3;
  for (let x = -edge; x <= edge; x += 4) {
    for (let z = -edge; z <= edge; z += 4) {
      if (roads.some((o) => Math.abs((o.axis === 'x' ? z : x) - o.center) < o.half + RING + 0.8)) continue;
      let room = 0;
      for (const r of [2, 4.5, 6.6, 9, 12]) {
        for (let k = 0; k < 12; k += 1) {
          const px = x + Math.cos(k * 0.5236) * r;
          const pz = z + Math.sin(k * 0.5236) * r;
          if (ground.free(px, pz, 0.6) && ground.floor(px, pz) === 0) room += 1;
          else if (r < 7) room -= 3;
        }
      }
      if (room > 40) found.push({ x, z, room });
    }
  }
  found.sort((a, b) => b.room - a.room);
  const out: { x: number; z: number }[] = [];
  for (const c of found) {
    if (out.length >= count) break;
    if (out.every((o) => Math.hypot(o.x - c.x, o.z - c.z) > 34)) out.push(c);
  }
  return out;
}

/** 敷石で描いた輪と、中心から伸びる筋 */
function ring(kit: Kit, grid: Cells, ground: OpenGround, x: number, z: number, rand: Rand): void {
  const base = worn(kit, kit.style === 'desert' ? kit.paints.wall : stoneOf(kit));
  const stone = (angle: number, r: number, len: number, deep: number, tone: number): void => {
    const nx = Math.cos(angle);
    const nz = Math.sin(angle);
    const px = x + nx * r;
    const pz = z + nz * r;
    // 欠けた石と、物の下に入る石は敷かない
    if (rand() < 0.07 || !ground.free(px, pz, 0.3) || ground.floor(px, pz) !== 0) return;
    grid.at(px, pz).detail.flat(frameAt(px, pz, nx, nz), -len / 2, -deep / 2, len / 2, deep / 2, 0.016 + rand() * 0.008, shade(base, tone * (0.84 + rand() * 0.3)), true);
  };
  // 同じ判で押したように見えないよう、大きさと、真ん中の輪と筋の有無を場所ごとに変える
  const scale = 0.76 + rand() * 0.24;
  const inner = rand() < 0.65;
  const spokes = inner ? 8 : 12;
  for (const [at, deep, tone] of [[0.75, 0.9, 0.95], [1.85, 0.5, 0.5], [3.5, 0.55, 0.95], [4.1, 0.5, 0.5], [6.0, 0.6, 0.95], [6.4, 0.16, 0.45]] as const) {
    if (!inner && at > 3 && at < 5) continue;
    const r = at < 1 ? at : at * scale;
    const n = Math.max(6, Math.round((r * 6.2832) / 0.95));
    for (let k = 0; k < n; k += 1) stone(((k + 0.5) / n) * 6.2832, r, ((r - deep / 2) * 6.2832) / n - 0.03, deep, tone);
  }
  for (let k = 0; k < spokes; k += 1) {
    for (const r of inner ? [2.65, 4.85, 5.35] : [2.7, 3.55, 4.4, 5.25]) stone((k / spokes) * 6.2832, r * scale, 0.5, (inner && r > 3 ? 0.46 : 0.8) * scale, 0.8);
  }
}

/** 田を囲む石積みの畦。足首の高さで、跨いで歩ける */
function ridge(kit: Kit, grid: Cells, p: Pool, rand: Rand): void {
  const stone = tinted(worn(kit, stoneOf(kit)), '#8a9468', 0.35);
  for (const [axis, center, from, to] of [
    ['x', p.z - p.d / 2, p.x - p.w / 2, p.x + p.w / 2], ['x', p.z + p.d / 2, p.x - p.w / 2, p.x + p.w / 2],
    ['z', p.x - p.w / 2, p.z - p.d / 2, p.z + p.d / 2], ['z', p.x + p.w / 2, p.z - p.d / 2, p.z + p.d / 2],
  ] as const) {
    pieces(grid, { axis, center, from: from - 0.2, to: to + 0.2 }, 1.1, ({ detail }, f, u0, u1) => {
      const w = 0.2 + rand() * 0.06;
      detail.box(f, u0 + 0.015, 0, -w, u1 - 0.015, 0.13 + rand() * 0.06, w, shade(stone, 0.9 + rand() * 0.5), LONG, 0.5, 1);
    });
  }
}

const STEP = 1.25;
/** 条件を満たし続ける範囲 */
function clearRuns(half: number, ok: (t: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let start: number | null = null;
  for (let t = -half + 3; t <= half - 3; t += STEP) {
    if (ok(t)) start ??= t;
    else if (start !== null) {
      out.push([start, t - STEP]);
      start = null;
    }
  }
  if (start !== null) out.push([start, half - 3]);
  return out;
}

/** 区画ごとに切って渡す */
function pieces(grid: Cells, run: Run, size: number, each: (c: Cell, f: Frame, u0: number, u1: number, i: number) => void): void {
  const { f, u0, u1 } = along(run);
  const n = Math.max(1, Math.round((u1 - u0) / size));
  for (let i = 0; i < n; i += 1) {
    const a = u0 + ((u1 - u0) * i) / n;
    const b = u0 + ((u1 - u0) * (i + 1)) / n;
    const m = (a + b) / 2;
    each(grid.at(f.x + f.ux * m, f.z + f.uz * m), f, a, b, i);
  }
}

/** side は道から見た外向き。run の中心は縁石の真ん中 */
function edging(edge: Edge, kit: Kit, grid: Cells, run: Run, side: number, rand: Rand): void {
  const { paints } = kit;
  if (edge === 'snow') {
    // 道をかいた雪の土手
    const snow = paints.cap ?? paints.concrete;
    let h0 = 0.08;
    pieces(grid, run, 1.7, (c, f, u0, u1) => {
      const h1 = 0.07 + rand() * 0.13;
      const w = 0.34 + rand() * 0.16;
      const d = side * 0.3;
      c.detail.slant(f, u0, 0, d + w, u1, 0, d + w, u1, h1, d, u0, h0, d, snow, 0.82, 1);
      c.detail.slant(f, u1, 0, d - w, u0, 0, d - w, u0, h0, d, u1, h1, d, snow, 0.78, 1);
      h0 = h1;
    });
    return;
  }
  const stone = edge === 'concrete' || edge === 'painted' ? paints.concrete : edge === 'buried' ? shade(paints.wall, 0.95) : shade(worn(kit, stoneOf(kit)), 1.15);
  const pan = shade(edge === 'concrete' || edge === 'painted' ? paints.concrete : worn(kit, stoneOf(kit)), 0.62);
  const w = edge === 'stone' ? 0.15 : 0.1;
  // 塗り分けるのは、止めてはいけない所だけ
  const marked = edge === 'painted' && rand() < 0.5;
  const yellow = tinted(paints.accent, '#c99a22', 0.8);
  pieces(grid, run, edge === 'buried' ? 1.9 : 3.4, (c, f, u0, u1, i) => {
    const roll = rand();
    if (roll < (edge === 'buried' ? 0.5 : 0.05)) return;
    const tone = shade(marked && i % 2 ? yellow : stone, 0.84 + rand() * 0.24);
    const h = edge === 'buried' ? 0.03 + rand() * 0.07 : 0.12;
    const gap = edge === 'stone' || edge === 'buried' ? 0.02 : 0.008;
    c.detail.box(f, u0 + gap, 0, -w, u1 - gap, h, w, tone, LONG, 0.62, 1);
    if (edge === 'buried') return;
    // 車道の側の、水を流す浅い縁
    const [a, b] = side > 0 ? [-w - 0.32, -w] : [w, w + 0.32];
    c.detail.flat(f, u0, a, u1, b, 0.012, pan, true, side > 0 ? 1 : 0.6, side > 0 ? 0.6 : 1);
  });
}

function lay(band: Band, kit: Kit, grid: Cells, run: Run, rand: Rand): void {
  const { paints } = kit;
  // 向きの違う帯が重なる所で、同じ高さの面がちらつかないようにする
  const up = run.axis === 'x' ? 0 : 0.006;
  switch (band) {
    case 'trench': {
      const lip = shade(worn(kit, paints.concrete), 0.72);
      const hole = shade(paints.dark, 0.3);
      const bar = shade(paints.steel, 0.26);
      pieces(grid, run, PIECE, ({ detail }, f, u0, u1) => {
        detail.flat(f, u0, -0.32, u1, -0.17, 0.02 + up, lip, true);
        detail.flat(f, u0, 0.17, u1, 0.32, 0.02 + up, lip, true);
        detail.flat(f, u0, -0.17, u1, 0.17, 0.012 + up, hole, true);
        for (let u = u0 + 0.1; u < u1; u += 0.66) detail.flat(f, u, -0.17, u + 0.38, 0.17, 0.017 + up, bar, true);
      });
      break;
    }
    case 'gutter': {
      const rim = worn(kit, kit.style === 'ruin' ? paints.concrete : stoneOf(kit));
      const bed = shade(rim, 0.4);
      pieces(grid, run, 3.4, ({ detail }, f, u0, u1, i) => {
        for (const d of [-0.36, 0.2]) {
          if (rand() < 0.16) continue;
          const e = (rand() - 0.5) * 0.05;
          detail.box(f, u0 + 0.01, 0, d + e, u1 - 0.01, 0.05 + rand() * 0.02 + up, d + e + 0.13, shade(rim, 0.66 + rand() * 0.34), LONG, 0.6, 1);
        }
        detail.flat(f, u0, -0.2, u1, 0.2, 0.01 + up, bed, true);
        if (i % 3 === 1) {
          const cover = kit.timber ? paints.wood : rim;
          for (let j = 0; j < 2; j += 1) detail.box(f, u0 + 0.5 + j * 0.54, 0.03, -0.34, u0 + 1.01 + j * 0.54, 0.085 + up, 0.34, shade(cover, 0.8 + rand() * 0.3), LONG, 0.6, 1);
        }
      });
      break;
    }
    case 'flags': case 'path': {
      const base = worn(kit, kit.style === 'desert' ? paints.wall : stoneOf(kit));
      const rows = band === 'path' ? 2 : 1;
      const wide = band === 'path' ? 0.85 : 0.95;
      const { f, u0, u1 } = along(run);
      for (let r = 0; r < rows; r += 1) {
        const mid = (r - (rows - 1) / 2) * (wide + 0.04);
        for (let u = u0 + rand() * 0.7; u < u1;) {
          const len = 0.8 + rand() * 1;
          const a = u;
          u += len + 0.035;
          // まとめて土に埋もれた所を作る。切れ目なく続く帯は、定規で引いた線に見える
          if (hash3(Math.floor(a / 3.7), run.center, r) < 0.24) continue;
          if (rand() < (kit.style === 'desert' || kit.style === 'ruin' ? 0.2 : 0.06)) continue;
          const d = mid + (rand() - 0.5) * 0.16;
          const w = (wide / 2) * (0.9 + rand() * 0.12);
          const h = 0.014 + rand() * 0.01 + up;
          grid.at(f.x + f.ux * a, f.z + f.uz * a).detail.flat(f, a, d - w, a + len, d + w, h, shade(base, 0.74 + rand() * 0.36), true);
        }
      }
      break;
    }
    case 'duct': {
      // 車が踏み越す配線の覆い
      const a = tinted(paints.accent, '#c99a22', 0.85);
      const b = shade(paints.dark, 0.5);
      pieces(grid, run, 1.3, ({ detail }, f, u0, u1, i) => {
        const p = shade(i % 2 ? a : b, 0.85 + rand() * 0.2);
        const h = 0.055 + up;
        detail.slant(f, u0, 0, 0.24, u1, 0, 0.24, u1, h, 0.1, u0, h, 0.1, p, 0.75, 1);
        detail.slant(f, u1, 0, -0.24, u0, 0, -0.24, u0, h, -0.1, u1, h, -0.1, p, 0.75, 1);
        detail.flat(f, u0, -0.1, u1, 0.1, h, shade(b, 0.9), true);
      });
      break;
    }
    case 'boards': {
      const { f, u0, u1 } = along(run);
      for (let u = u0; u < u1 - 0.3; u += 0.27) {
        if (rand() < 0.06) continue;
        const e = (rand() - 0.5) * 0.12;
        const h = 0.05 + rand() * 0.012 + up;
        grid.at(f.x + f.ux * u, f.z + f.uz * u).detail.flat(f, u, -0.68 + e, u + 0.235, 0.68 + e, h, shade(paints.wood, 0.72 + rand() * 0.4), true);
      }
      pieces(grid, run, 4, ({ detail }, g, a, b) => {
        for (const d of [-0.5, 0.42]) detail.box(g, a, 0, d, b, 0.045 + up, d + 0.08, shade(paints.beam, 0.6), Face.Front | Face.Back, 0.6, 0.8);
      });
      break;
    }
    case 'rail': {
      const rust = shade(paints.rust, 1.1);
      const top = shade(paints.steel, 0.9);
      pieces(grid, run, PIECE, ({ detail }, f, u0, u1) => {
        for (const d of [-0.56, 0.5]) {
          detail.box(f, u0, 0, d, u1, 0.1 + up, d + 0.06, rust, Face.Front | Face.Back, 0.6, 0.9);
          detail.flat(f, u0, d, u1, d + 0.06, 0.1 + up, top, true);
        }
      });
      const { f, u0, u1 } = along(run);
      for (let u = u0; u < u1 - 0.3; u += 0.68) {
        if (rand() < 0.05) continue;
        const e = (rand() - 0.5) * 0.1;
        grid.at(f.x + f.ux * u, f.z + f.uz * u).detail.flat(f, u, -1.08 + e, u + 0.25, 1.08 + e, 0.03 + up, shade(paints.beam, 0.5 + rand() * 0.3), true);
      }
      break;
    }
    case 'cables': {
      const { f, u0, u1 } = along(run);
      const skins = [shade(paints.dark, 0.3), tinted(paints.accent, '#a33a22', 0.5), shade(paints.dark, 0.45)];
      skins.forEach((p, k) => {
        const phase = hash3(u0, run.center, k) * 6.28;
        const at = (u: number): number => (k - 1) * 0.16 + Math.sin(u * 0.42 + phase) * 0.13 + Math.sin(u * 1.13 + phase * 2) * 0.05;
        for (let u = u0; u < u1 - 0.8; u += 2.5) {
          const e = Math.min(u1, u + 2.5);
          const [a, b] = [at(u), at(e)];
          grid.at(f.x + f.ux * u, f.z + f.uz * u).detail.tube(
            f.x + f.ux * u + f.nx * a, 0.03, f.z + f.uz * u + f.nz * a, f.x + f.ux * e + f.nx * b, 0.03, f.z + f.uz * e + f.nz * b, 0.03, 3, p, 0.9,
          );
        }
      });
      break;
    }
    case 'lava': seam(kit, grid, run, rand); break;
  }
}

/** そのステージで読み込んである石。無い石を頼むと、煉瓦や岩で代用されて縁石が赤くなる */
function stoneOf(kit: Kit): Paint {
  const { art } = kit;
  const own = new Set([art.wall, art.wallAlt, art.trim, art.roof, art.floorInside, art.ground, art.groundAlt, art.road, art.cover].map((s) => s.surface));
  const pick = (['stone_block', 'cobble', 'pavement'] as const).find((s) => own.has(s)) ?? 'concrete';
  return paint(pick, pick === 'concrete' ? '#a8a49c' : '#c9c4b9');
}

/** 踏まれて土の色に染まった石。壁と同じ明るさのままだと、地面から浮く */
function worn(kit: Kit, p: Paint): Paint {
  return shade(tinted(p, kit.art.ground.tint, 0.45), 0.66);
}

/** 地面の割れ目から覗く溶岩。両側を黒い殻で縁取る */
function seam(kit: Kit, grid: Cells, run: Run, rand: Rand): void {
  const { f, u0, u1 } = along(run);
  const hot = tinted(kit.paints.glow, '#ff3c0c', 0.75);
  const crust: Paint = shade(stoneOf(kit), 0.3);
  const start = u0 + (u1 - u0) * rand() * 0.25;
  const end = u1 - (u1 - u0) * rand() * 0.25;
  let d = 0;
  let w = 0.03;
  for (let u = start; u < end;) {
    const e = Math.min(end, u + 0.7 + rand() * 0.9);
    const d1 = Math.max(-0.5, Math.min(0.5, d + (rand() - 0.5) * 0.7));
    const w1 = e >= end ? 0.02 : 0.03 + rand() ** 2 * 0.17;
    const { glow, detail } = grid.at(f.x + f.ux * u, f.z + f.uz * u);
    glow.slant(f, u, 0.012, d + w, e, 0.012, d1 + w1, e, 0.012, d1 - w1, u, 0.012, d - w, hot, 0.55);
    for (const s of [-1, 1]) {
      const r0 = 0.1 + rand() * 0.14;
      const a = [d + s * w, d1 + s * w1] as const;
      const b = [d + s * (w + r0), d1 + s * (w1 + 0.16)] as const;
      if (s > 0) detail.slant(f, u, 0, b[0], e, 0, b[1], e, 0.05, a[1], u, 0.05, a[0], crust, 0.7, 1);
      else detail.slant(f, e, 0, b[1], u, 0, b[0], u, 0.05, a[0], e, 0.05, a[1], crust, 0.7, 1);
    }
    u = e;
    d = d1;
    w = w1;
  }
}
