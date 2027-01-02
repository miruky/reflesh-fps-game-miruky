import { mulberry32, type Rand } from '../../core/rng';
import type { Solid, SolidField } from './architecture-boxes';
import type { CellGrid } from './architecture';
import type { Cell, Kit } from './architecture-kit';
import type { WireSink } from './wires';
import { frameAt, shade, tinted, type Frame, type MeshSink, type Paint } from './architecture-mesh';

export type SpanKind = 'power' | 'lampline' | 'bulbs' | 'flags' | 'lanterns' | 'rope' | 'laundry' | 'sail' | 'slack' | 'chain';

export const SPAN_KINDS: Readonly<Record<Kit['style'], readonly SpanKind[]>> = {
  industrial: ['power', 'lampline', 'power'],
  concrete: ['power', 'lampline', 'power', 'flags'],
  brick: ['power', 'bulbs', 'laundry', 'lampline'],
  european: ['flags', 'bulbs', 'flags'],
  japanese: ['lanterns', 'lanterns', 'rope', 'power'],
  desert: ['sail', 'sail', 'bulbs', 'flags'],
  alpine: ['flags', 'bulbs', 'power'],
  ruin: ['slack', 'power', 'slack'],
  infernal: ['chain', 'chain', 'lampline'],
};

/** 建物と建物の間に渡した1本。u は端からの距離、v は高さ、d は横へのずれ */
export class Span {
  readonly f: Frame;
  constructor(
    readonly c: Cell,
    readonly kit: Kit,
    ax: number, az: number,
    readonly ay: number,
    bx: number, bz: number,
    readonly by: number,
    readonly length: number,
    readonly rand: Rand,
    readonly wires: WireSink,
  ) {
    const tx = (bx - ax) / length;
    const tz = (bz - az) / length;
    this.f = frameAt(ax, az, -tz, tx);
  }

  y(u: number, sag: number): number {
    const t = u / this.length;
    return this.ay + (this.by - this.ay) * t - sag * 4 * t * (1 - t);
  }

  at(u: number, v: number, d = 0): [number, number, number] {
    const { f } = this;
    return [f.x + f.ux * u + f.nx * d, v, f.z + f.uz * u + f.nz * d];
  }

  /** 細い線。遠くで1画素を切るので、透かして描く方へ渡す */
  wire(sag: number, r: number, p: Paint, d = 0): void {
    const n = Math.min(14, Math.max(4, Math.round(this.length / 2.6)));
    this.wires.add(Array.from({ length: n + 1 }, (_, i) => this.at((this.length * i) / n, this.y((this.length * i) / n, sag), d)), r, p);
  }

  line(sink: MeshSink, sag: number, r: number, p: Paint, d = 0, from = 0, to = this.length): void {
    const n = Math.min(14, Math.max(4, Math.round((to - from) / 2.6)));
    for (let i = 0; i < n; i += 1) {
      const a = from + ((to - from) * i) / n;
      const b = from + ((to - from) * (i + 1)) / n;
      sink.tube(...this.at(a, this.y(a, sag), d), ...this.at(b, this.y(b, sag), d), r, 3, p);
    }
  }
}

const SPAN_MIN = 7;
const SPAN_MAX = 84;

/**
 * 建物の間の空に、電線、提灯、旗、日よけを渡す。広場の上に奥行きを作るためで、当たり判定は無い。
 * 立てる場所からは手が届かない高さにだけ張る。
 */
export function dressSpans(field: SolidField, kit: Kit, grid: CellGrid, seed: number, half: number, wires: WireSink): number {
  const rand = mulberry32(seed ^ 0x2f6b1d);
  const walls = field.solids.filter((s) => s.building && !s.spec.breakable && s.y1 > 4.6 && s.role !== 'glass' && s.role !== 'stair' && s.role !== 'parapet');
  const placed: [number, number][] = [];
  const kinds = SPAN_KINDS[kit.style];
  const want = Math.round((half / 100) * 20);
  for (let tries = 0; tries < 2400 && placed.length < want; tries += 1) {
    const x = (rand() * 2 - 1) * (half - 5);
    const z = (rand() * 2 - 1) * (half - 5);
    const y = 5.2 + rand() * rand() * 8;
    const a = rand() < 0.55 ? Math.floor(rand() * 2) * Math.PI * 0.5 : rand() * Math.PI;
    if (placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 8.5)) continue;
    if (field.inside(x, y, z) || field.roofOver(x, y - 2, z)) continue;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const t1 = cast(walls, x, y, z, dx, dz);
    const t0 = cast(walls, x, y, z, -dx, -dz);
    const length = t0 + t1;
    if (!(length > SPAN_MIN && length < SPAN_MAX)) continue;
    const sag = length * (0.024 + rand() * 0.022);
    if (!clear(field, x - dx * t0, z - dz * t0, dx, dz, length, y, y, sag, 1)) continue;
    const mx = x + (dx * (t1 - t0)) / 2;
    const mz = z + (dz * (t1 - t0)) / 2;
    placed.push([x, z]);
    const span = new Span(grid.at(mx, mz), kit, x - dx * t0, z - dz * t0, y, x + dx * t1, z + dz * t1, y + (rand() - 0.5) * 0.3, length, rand, wires);
    const kind = kinds[Math.floor(rand() * kinds.length)]!;
    // 布は長く張ると重く見えるので、広い所は線だけにする
    drawSpan(span, kind === 'sail' && length > 30 ? 'bulbs' : kind, sag);
  }
  // 壁どうしが向き合わない広い場所は、屋根の端に立てた腕木から腕木へ渡す
  const tall = walls.filter((s) => s.y1 < 16 && (s.role === 'wall' || s.role === 'tower' || (s.role === 'slab' && s.spec.w * s.spec.d > 40)));
  for (let tries = 0; tries < 3000 && placed.length < want && tall.length > 1; tries += 1) {
    const a = tall[Math.floor(rand() * tall.length)]!;
    const b = tall[Math.floor(rand() * tall.length)]!;
    if (a.building === b.building) continue;
    const [ax, az] = edgePoint(a, b.spec.x, b.spec.z);
    const [bx, bz] = edgePoint(b, ax, az);
    const length = Math.hypot(bx - ax, bz - az);
    if (length < 12 || length > 105) continue;
    const mx = (ax + bx) / 2;
    const mz = (az + bz) / 2;
    if (placed.some(([px, pz]) => Math.hypot(px - mx, pz - mz) < 11)) continue;
    const ay = a.y1 + POLE - 0.1;
    const by = b.y1 + POLE - 0.1;
    if (field.inside(ax, ay, az) || field.inside(bx, by, bz) || field.roofOver(ax, a.y1 - 0.5, az) || field.roofOver(bx, b.y1 - 0.5, bz)) continue;
    const sag = length * (0.018 + rand() * 0.016);
    if (!clear(field, ax, az, (bx - ax) / length, (bz - az) / length, length, ay, by, sag, 3.5)) continue;
    placed.push([mx, mz]);
    const cell = grid.at(mx, mz);
    for (const [x, y, z] of [[ax, a.y1, az], [bx, b.y1, bz]] as const) {
      cell.base.tube(x, y, z, x, y + POLE, z, 0.055, 5, kit.timber ? kit.paints.beam : kit.paints.steel);
    }
    const kind = kinds[Math.floor(rand() * kinds.length)]!;
    drawSpan(new Span(cell, kit, ax, az, ay, bx, bz, by, length, rand, wires), kind === 'sail' || kind === 'slack' ? 'power' : kind, sag);
  }
  return placed.length;
}

const POLE = 1.5;

/** 壁の上端のうち、相手に近い側の縁 */
export function edgePoint(s: Solid, x: number, z: number): [number, number] {
  const e = 0.16;
  return [Math.min(s.x1 - e, Math.max(s.x0 + e, x)), Math.min(s.z1 - e, Math.max(s.z0 + e, z))];
}

/** 高さ y の水平な線が最初に当たる壁までの距離 */
function cast(walls: readonly Solid[], x: number, y: number, z: number, dx: number, dz: number): number {
  let best = Infinity;
  for (const s of walls) {
    if (y < s.y0 + 0.2 || y > s.y1 - 0.25) continue;
    let near = 0;
    let far = best;
    for (const [o, d, lo, hi] of [[x, dx, s.x0, s.x1], [z, dz, s.z0, s.z1]] as const) {
      if (Math.abs(d) < 1e-6) {
        if (o < lo || o > hi) far = -1;
        continue;
      }
      const a = (lo - o) / d;
      const b = (hi - o) / d;
      near = Math.max(near, Math.min(a, b));
      far = Math.min(far, Math.max(a, b));
    }
    if (near < far && near < best) best = near;
  }
  return best;
}

/** 下の足場から頭が触れず、屋根の下を通らない */
export function clear(field: SolidField, ax: number, az: number, dx: number, dz: number, length: number, ay: number, by: number, sag: number, skip: number): boolean {
  for (let u = skip; u < length - skip + 1; u += 2) {
    const x = ax + dx * u;
    const z = az + dz * u;
    const t = u / length;
    const v = ay + (by - ay) * t - sag * 4 * t * (1 - t);
    if (v < 4.4) return false;
    for (const s of field.near(x - 0.6, z - 0.6, x + 0.6, z + 0.6)) {
      if (s.y1 > v - 2.7 && s.y0 < v + 0.8) return false;
      if (s.y0 > v && s.role === 'slab') return false;
    }
  }
  return true;
}

export function drawSpan(s: Span, kind: SpanKind, sag: number): void {
  const { c, kit, length: L, rand } = s;
  const { paints } = kit;
  const wire = shade(paints.dark, 0.6);
  const every = (gap: number, each: (u: number, v: number, i: number) => void): void => {
    const n = Math.max(1, Math.floor((L - 1.2) / gap));
    for (let i = 0; i < n; i += 1) {
      const u = (L * (i + 0.5)) / n;
      each(u, s.y(u, sag), i);
    }
  };
  // 壁の受け金具
  for (const u of [0, L]) {
    const [x, y, z] = s.at(u, s.y(u, sag));
    c.detail.tube(x, y - 0.14, z, x, y + 0.14, z, 0.05, 4, paints.steel);
  }
  switch (kind) {
    case 'power':
      for (const d of [-0.3, 0, 0.26]) s.wire(sag * (0.8 + rand() * 0.5), 0.022, wire, d);
      break;
    case 'lampline': {
      s.wire(sag, 0.022, wire);
      every(7.5, (u, v) => {
        const [x, , z] = s.at(u, v);
        c.detail.tube(x, v, z, x, v - 0.4, z, 0.018, 3, wire);
        c.base.lathe(x, z, [[0.3, v - 0.66], [0.25, v - 0.52], [0.07, v - 0.4]], 8, paints.steel);
        c.glow.lathe(x, z, [[0.02, v - 0.76], [0.17, v - 0.7], [0.2, v - 0.64]], 7, paints.glow, true, 0, 0.7, 0.7);
      });
      break;
    }
    case 'bulbs':
      s.wire(sag, 0.018, wire);
      every(1.15, (u, v) => {
        const [x, , z] = s.at(u, v);
        c.glow.lathe(x, z, [[0.02, v - 0.2], [0.06, v - 0.13], [0.03, v - 0.04]], 4, paints.glow, true, 0, 0.72, 0.72);
      });
      break;
    case 'flags': {
      s.wire(sag, 0.016, wire);
      const hues = [tinted(paints.cloth, kit.art.accent, 0.8), tinted(paints.cloth, '#e6d9bd', 0.8), tinted(paints.cloth, '#3f6a78', 0.7)];
      every(0.62, (u, v, i) => {
        const p = hues[i % hues.length]!;
        const w = 0.2;
        const drop = 0.44;
        const blow = 0.05 + 0.1 * Math.sin(u * 0.9);
        c.base.slantTri(s.f, u + w, v - 0.01, 0, u - w, v - 0.01, 0, u, v - drop, blow, p, 0.95, 0.8);
        c.base.slantTri(s.f, u - w, v - 0.01, 0, u + w, v - 0.01, 0, u, v - drop, blow, p, 0.95, 0.8);
      });
      break;
    }
    case 'lanterns': {
      s.wire(sag, 0.02, wire);
      const red = tinted(paints.glow, '#ff4a26', 0.62);
      const warm = rand() < 0.5;
      every(2.2, (u, v, i) => {
        const [x, , z] = s.at(u, v);
        const r = 0.2;
        c.glow.lathe(x, z, [[r * 0.5, v - 0.62], [r, v - 0.5], [r, v - 0.26], [r * 0.5, v - 0.14]], 6, warm && i % 3 ? paints.glow : red, true, 0, 0.5, 0.42);
        c.detail.lathe(x, z, [[r * 0.55, v - 0.15], [0.02, v - 0.07]], 4, paints.beam);
      });
      break;
    }
    case 'rope': {
      // しめ縄と紙垂
      s.line(c.detail, sag, 0.06, tinted(paints.cloth, '#cbb27a', 0.9));
      const paper = tinted(paints.cloth, '#f2efe6', 1);
      every(1.4, (u, v) => {
        for (let j = 0; j < 3; j += 1) {
          const a = u + (j % 2 ? 0.05 : -0.05);
          const y = v - 0.05 - j * 0.17;
          c.detail.slant(s.f, a - 0.07, y - 0.17, 0.02, a + 0.07, y - 0.17, 0.02, a + 0.07, y, 0, a - 0.07, y, 0, paper);
          c.detail.slant(s.f, a + 0.07, y - 0.17, 0.02, a - 0.07, y - 0.17, 0.02, a - 0.07, y, 0, a + 0.07, y, 0, paper);
        }
      });
      break;
    }
    case 'laundry': {
      s.wire(sag, 0.016, wire);
      const hues = ['#c9c2b2', '#7d8a92', '#a4694f', '#d8d3c6', '#5f6f5c'];
      every(1.25, (u, v, i) => {
        if (rand() < 0.3) return;
        const p = tinted(paints.cloth, hues[i % hues.length]!, 0.85);
        const w = 0.28 + rand() * 0.25;
        const h = 0.55 + rand() * 0.5;
        const blow = (rand() - 0.5) * 0.2;
        c.base.slant(s.f, u - w, v - h, blow, u + w, v - h, blow, u + w, v, 0, u - w, v, 0, p, 0.9, 1, 1.05, 0.72);
        c.base.slant(s.f, u + w, v - h, blow, u - w, v - h, blow, u - w, v, 0, u + w, v, 0, p, 0.9, 1, 0.72, 1.05);
      });
      break;
    }
    case 'sail': sail(s, sag); break;
    case 'slack': {
      s.wire(sag * 1.8, 0.03, wire, 0.2);
      // 切れて垂れた線。先は頭より上で止める
      const out = L * (0.18 + rand() * 0.16);
      const end = Math.max(2.9, s.ay - 3.4);
      s.wires.add([s.at(0, s.ay), ...Array.from({ length: 7 }, (_, i) => {
        const t = ((i + 1) / 7) * Math.PI * 0.5;
        return s.at(out * Math.sin(t), s.ay + (end - s.ay) * (1 - Math.cos(t)), -0.15);
      })], 0.03, wire);
      break;
    }
    case 'chain': {
      s.line(c.base, sag, 0.05, shade(paints.rust, 0.7));
      every(0.42, (u, v, i) => {
        const [x, , z] = s.at(u, v);
        const t = s.at(u + 0.17, s.y(Math.min(L, u + 0.17), sag));
        const b = s.at(u - 0.17, s.y(Math.max(0, u - 0.17), sag));
        if (i % 2) c.detail.beam(...b, ...t, 0.2, 0.06, paints.rust);
        else c.detail.beam(...b, ...t, 0.06, 0.2, paints.rust);
        void x;
        void z;
      });
      break;
    }
  }
}

/** 日よけの布。四隅を綱で張り、真ん中を少し垂らす */
function sail(s: Span, sag: number): void {
  const { c, kit, length: L, rand } = s;
  const { paints } = kit;
  const hues = ['#d9c39a', '#b9673f', '#e6dcc4', '#7f8f6a', '#c08a4a'];
  const p = tinted(paints.cloth, hues[Math.floor(rand() * hues.length)]!, 0.9);
  const a = L * 0.16;
  const b = L * 0.84;
  const w = Math.min(2.6, 1.3 + L * 0.05);
  const n = 6;
  const m = 3;
  const at = (i: number, j: number): [number, number, number] => {
    const u = a + ((b - a) * i) / n;
    const q = (j / m) * 2 - 1;
    const pinch = 1 - 0.18 * Math.sin((i / n) * Math.PI);
    return [u, s.y(u, sag) - 0.5 * (1 - q * q) * Math.sin((i / n) * Math.PI) - 0.05, q * w * pinch];
  };
  // 四隅へ引かれた皺。谷を暗く、綱に近い縁を明るくする
  const fold = Array.from({ length: n + 1 }, (_, i) => (i % 2 ? 0.78 : 1.06) * (0.92 + rand() * 0.16));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      const e = at(i, j);
      const f = at(i + 1, j);
      const g = at(i + 1, j + 1);
      const h = at(i, j + 1);
      const k0 = j === 0 ? 1.08 : 0.94;
      const k1 = j === m - 1 ? 1.08 : 0.94;
      c.base.slant(s.f, ...h, ...g, ...f, ...e, p, k1, k0, fold[i]!, fold[i + 1]!);
      c.base.slant(s.f, ...e, ...f, ...g, ...h, p, k0 * 0.75, k1 * 0.75, fold[i]!, fold[i + 1]!);
    }
  }
  const rope = tinted(paints.cloth, '#9a8660', 0.9);
  for (const q of [-1, 1]) {
    for (const [from, to] of [[0, a], [L, b]] as const) {
      s.wires.add([s.at(from, s.y(from, sag), q * w * 0.35), s.at(to, s.y(to, sag) - 0.05, q * w)], 0.02, rope);
    }
  }
}
