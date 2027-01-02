import { mulberry32, type Rand } from '../../core/rng';
import type { Cells } from './architecture';
import type { Solid, SolidField } from './architecture-boxes';
import type { Cell, Kit } from './architecture-kit';
import { Face, frameAt, shade, tinted, type Paint } from './architecture-mesh';
import { clear, drawSpan, edgePoint, Span, SPAN_KINDS, type SpanKind } from './architecture-spans';
import type { WireSink } from './wires';

type Mast = 'power' | 'flood' | 'lamp' | 'banner' | 'nobori' | 'iron';

const MASTS: Readonly<Record<Kit['style'], readonly Mast[]>> = {
  industrial: ['power', 'flood', 'power'],
  concrete: ['flood', 'flood', 'lamp'],
  brick: ['lamp', 'power', 'lamp'],
  european: ['lamp', 'banner', 'lamp', 'banner'],
  japanese: ['nobori', 'nobori', 'power'],
  desert: ['banner', 'power', 'banner'],
  alpine: ['banner', 'lamp', 'power'],
  ruin: ['power', 'lamp', 'power'],
  infernal: ['iron', 'iron', 'power'],
};
const OWN: Readonly<Record<string, readonly Mast[]>> = {
  yoichi: ['nobori', 'power', 'nobori'],
  z09: ['banner', 'lamp', 'banner', 'power'],
  tanada: ['nobori', 'power'],
  kuko: ['flood'],
};

/** 広場が広く空くステージは多めに立てる。100m あたりの本数 */
const CROWD: Readonly<Record<string, number>> = { z07: 22, z09: 20, yoichi: 22, z01: 18, z03: 18, haieki: 18, kuko: 18 };

const HEIGHT: Readonly<Record<Mast, number>> = { power: 8.2, flood: 7.4, lamp: 6.2, banner: 7.6, nobori: 6.4, iron: 7 };

interface Anchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  links: number;
}

/**
 * 建物から離れた広場に、街灯、電柱、投光器、幟を立て、線と旗でつなぐ。
 * 柱は必ず遮蔽物の側面に沿わせる。判定のある箱のすぐ外なので、体が柱をすり抜けて見えない。
 */
export function dressMasts(field: SolidField, kit: Kit, grid: Cells, stage: { readonly id: string; readonly size: number; readonly seed: number }, wires: WireSink): number {
  const rand = mulberry32(stage.seed ^ 0x71d3a9);
  const half = stage.size / 2;
  const kinds = OWN[stage.id] ?? MASTS[kit.style];
  const high = field.solids.filter((s) => s.building && !s.spec.breakable && s.y1 > 5 && s.y1 < 16 && (s.role === 'wall' || s.role === 'tower'));
  const posts = field.solids
    .filter((s) => s.role === 'cover' && !s.spec.breakable && !s.spec.prop && s.y0 < 0.2 && s.y1 > 1 && s.y1 < 6 && Math.max(s.spec.w, s.spec.d) > 1.1)
    .map((s) => ({ s, k: rand() }))
    .sort((a, b) => a.k - b.k);
  const masts: Anchor[] = [];
  const want = Math.round((half / 100) * (CROWD[stage.id] ?? 14));
  for (const { s } of posts) {
    if (masts.length >= want) break;
    const spot = beside(field, s, half, rand);
    if (!spot || masts.some((m) => Math.hypot(m.x - spot.x, m.z - spot.z) < 17)) continue;
    const kind = kinds[masts.length % kinds.length]!;
    const top = HEIGHT[kind] + rand() * 0.8;
    raise(kind, grid.at(spot.x, spot.z), kit, spot, top, rand);
    masts.push({ x: spot.x, y: top, z: spot.z, links: 0 });
  }
  const spans = SPAN_KINDS[kit.style].map((k): SpanKind => (k === 'sail' ? 'flags' : k));
  for (const m of masts) {
    const ends = [
      ...masts.filter((o) => o !== m && o.links < 3),
      ...high.map((s): Anchor => {
        const [x, z] = edgePoint(s, m.x, m.z);
        return { x, y: Math.min(s.y1 - 0.2, 8.5), z, links: 0 };
      }),
    ].map((o) => ({ o, d: Math.hypot(o.x - m.x, o.z - m.z) })).filter(({ d }) => d > 12 && d < 62).sort((a, b) => a.d - b.d);
    const taken: number[] = [];
    for (const { o, d } of ends) {
      if (m.links >= 2) break;
      const way = Math.atan2(o.z - m.z, o.x - m.x);
      // 同じ方へ何本も出すと、線が束になって蜘蛛の巣に見える
      if (taken.some((t) => Math.cos(t - way) > 0.35)) continue;
      const sag = d * (0.02 + rand() * 0.016);
      if (!clear(field, m.x, m.z, (o.x - m.x) / d, (o.z - m.z) / d, d, m.y - 0.15, o.y - 0.15, sag, 1.5)) continue;
      taken.push(way);
      m.links += 1;
      o.links += 1;
      const mid = grid.at((m.x + o.x) / 2, (m.z + o.z) / 2);
      drawSpan(new Span(mid, kit, m.x, m.z, m.y - 0.15, o.x, o.z, o.y - 0.15, d, rand, wires), spans[Math.floor(rand() * spans.length)]!, sag);
    }
  }
  return masts.length;
}

interface Spot {
  readonly x: number;
  readonly z: number;
  /** 遮蔽物から離れる向き */
  readonly nx: number;
  readonly nz: number;
}

function beside(field: SolidField, s: Solid, half: number, rand: Rand): Spot | null {
  const first = Math.floor(rand() * 4);
  for (let i = 0; i < 4; i += 1) {
    const side = (first + i) % 4;
    const nx = [1, -1, 0, 0][side]!;
    const nz = [0, 0, 1, -1][side]!;
    const long = nx === 0 ? s.spec.w : s.spec.d;
    const t = (rand() < 0.5 ? -1 : 1) * (long / 2 - 0.25);
    const x = s.spec.x + nx * (s.spec.w / 2 + 0.11) + (nx === 0 ? t : 0);
    const z = s.spec.z + nz * (s.spec.d / 2 + 0.11) + (nz === 0 ? t : 0);
    if (Math.abs(x) > half - 5 || Math.abs(z) > half - 5) continue;
    if (field.near(x - 4.5, z - 4.5, x + 4.5, z + 4.5).some((o) => o.building && o.y1 > 4)) continue;
    if (field.near(x - 1.3, z - 1.3, x + 1.3, z + 1.3).some((o) => o !== s && o.y1 > 0.5)) continue;
    return { x, z, nx, nz };
  }
  return null;
}

function raise(kind: Mast, c: Cell, kit: Kit, at: Spot, top: number, rand: Rand): void {
  const { paints } = kit;
  const { x, z } = at;
  const wood = shade(paints.beam, 0.72);
  const iron = shade(paints.dark, 0.5);
  const lit = kit.lit > 0.12;
  const f = frameAt(x, z, at.nx, at.nz);
  const foot = (r: number, p: Paint): void => c.detail.lathe(x, z, [[r * 2.1, 0], [r * 2.1, 0.1], [r * 1.5, 0.16], [r, 0.3]], 6, p);
  switch (kind) {
    case 'power': {
      c.base.tube(x, 0, z, x, top + 0.35, z, 0.085, 6, wood, 1, 0.065);
      for (const [v, w] of [[top, 1], [top - 0.7, 0.75]] as const) {
        c.base.box(f, -w, v - 0.06, 0.05, w, v + 0.05, 0.16, wood);
        for (const u of [-w + 0.1, w - 0.1, ...(w === 1 ? [-0.35, 0.35] : [])]) {
          c.detail.lathe(x + f.ux * u + f.nx * 0.1, z + f.uz * u + f.nz * 0.1, [[0.05, v + 0.05], [0.055, v + 0.13], [0.02, v + 0.2]], 5, paints.concrete);
        }
      }
      if (rand() < 0.45) {
        const u = 0.3;
        c.base.lathe(x + f.nx * u, z + f.nz * u, [[0.2, top - 2.2], [0.22, top - 2.1], [0.22, top - 1.45], [0.1, top - 1.36]], 8, shade(paints.steel, 0.8));
      }
      for (let v = 2.6; v < top - 1.4; v += 0.8) c.detail.box(f, -0.16, v, -0.01, 0.16, v + 0.03, 0.02, iron, Face.Front | Face.Top);
      break;
    }
    case 'flood': {
      const p = tinted(paints.accent, '#a98432', 0.55);
      c.base.tube(x, 0, z, x, top, z, 0.07, 6, p, 1, 0.05);
      foot(0.07, paints.concrete);
      c.base.box(f, -0.95, top - 0.06, -0.04, 0.95, top + 0.03, 0.05, iron);
      for (const u of [-0.5, 0.5]) {
        for (const v of [top + 0.06, top + 0.52]) {
          // 斜め下を向く灯体
          c.base.slant(f, u - 0.36, v, 0.02, u + 0.36, v, 0.02, u + 0.36, v + 0.38, 0.2, u - 0.36, v + 0.38, 0.2, lit ? shade(paints.steel, 1) : shade(paints.pane, 0.5));
          c.base.box(f, u - 0.4, v - 0.02, -0.16, u + 0.4, v + 0.4, 0.01, iron);
          if (lit) c.glow.slant(f, u - 0.32, v + 0.03, 0.05, u + 0.32, v + 0.03, 0.05, u + 0.32, v + 0.35, 0.21, u - 0.32, v + 0.35, 0.21, paints.glow, 0.8);
        }
      }
      break;
    }
    case 'lamp': {
      c.base.lathe(x, z, [[0.1, 0], [0.1, 0.9], [0.055, 1.05], [0.045, top]], 7, iron);
      c.detail.lathe(x, z, [[0.17, 0], [0.17, 0.12], [0.1, 0.3]], 7, iron);
      // 腕木の両端に下がる角灯
      for (const s of [-1, 1]) {
        const u = s * 0.62;
        const v = top - 0.75;
        const [lx, lz] = [x + f.ux * u, z + f.uz * u];
        c.base.tube(x, top - 0.55, z, lx, v + 0.25, lz, 0.025, 4, iron);
        c.detail.tube(x, v - 0.3, z, lx, v + 0.25, lz, 0.016, 3, iron);
        c.base.lathe(lx, lz, [[0.23, v + 0.02], [0.05, v + 0.2], [0.02, v + 0.28]], 6, iron);
        c.base.lathe(lx, lz, [[0.02, v - 0.46], [0.13, v - 0.42], [0.14, v - 0.38]], 6, iron);
        if (lit) c.glow.lathe(lx, lz, [[0.12, v - 0.38], [0.18, v + 0.01]], 6, paints.glow, true, 0, 0.85, 0.85);
        else c.base.lathe(lx, lz, [[0.12, v - 0.38], [0.18, v + 0.01]], 6, shade(paints.pane, 0.7));
      }
      break;
    }
    case 'banner': case 'nobori': {
      const tall = kind === 'nobori';
      const p = tall ? tinted(wood, '#9a8a52', 0.6) : iron;
      c.base.tube(x, 0, z, x, top + 0.2, z, 0.05, 6, p, 1, 0.035);
      foot(0.06, paints.stone);
      const hues = tall ? ['#b8392a', '#e4dcc8', '#2f4f78', '#c98a2a'] : [kit.art.accent, '#7d2f28', '#d8ceb4'];
      const cloth = tinted(paints.cloth, hues[Math.floor(rand() * hues.length)]!, 0.9);
      const w = tall ? 0.62 : 0.95;
      const v1 = top - 0.1;
      const v0 = Math.max(2.9, v1 - (tall ? 3.3 : 2.6));
      c.base.tube(x, v1, z, x + f.ux * (w + 0.12), v1, z + f.uz * (w + 0.12), 0.022, 4, p);
      const n = 5;
      const blow = (t: number): number => Math.sin(t * 4.2 + rand() * 0.5) * 0.1 * t + 0.1 * t;
      let d0 = 0;
      for (let i = 0; i < n; i += 1) {
        const a = v1 - ((v1 - v0) * i) / n;
        const b = v1 - ((v1 - v0) * (i + 1)) / n;
        const d1 = blow((i + 1) / n);
        const k = i % 2 ? 0.86 : 1;
        c.base.slant(f, 0.06, b, d1, w, b, d1 * 1.5, w, a, d0 * 1.5, 0.06, a, d0, cloth, k, k);
        c.base.slant(f, w, b, d1 * 1.5, 0.06, b, d1, 0.06, a, d0, w, a, d0 * 1.5, cloth, k * 0.8, k * 0.8);
        d0 = d1;
      }
      break;
    }
    case 'iron': {
      c.base.box(frameAt(x, z, 0.7071, 0.7071), -0.07, 0, -0.07, 0.07, top, 0.07, shade(paints.rust, 0.5));
      c.base.lathe(x, z, [[0.1, top], [0.02, top + 0.8]], 4, iron);
      const v = top - 1.1;
      const [bx, bz] = [x + f.nx * 0.55, z + f.nz * 0.55];
      c.base.tube(x, v + 0.5, z, bx, v + 0.35, bz, 0.035, 4, iron);
      c.base.lathe(bx, bz, [[0.05, v - 0.35], [0.24, v - 0.1], [0.28, v + 0.1]], 6, iron);
      c.glow.lathe(bx, bz, [[0.25, v + 0.06], [0.16, v + 0.3], [0.02, v + 0.48]], 6, tinted(paints.glow, '#ff5a1a', 0.6), true, 0, 0.75, 0.6);
      break;
    }
  }
}
