import { mulberry32, type Rand } from '../core/rng';
import { NAV_CELL_M } from './nav';
import type { BoxSpec, BuildingKind, DistrictPlacement, PropKind, PropPlacement, SpawnPoint, StageDef } from './stage';

// 建物と建物の間の空き地を、小さな戦場で埋める。元の配置には触らず、最後に足すだけ。
// 形は箱の組で持ち、何に見えるか(コンテナ、土のう、石垣…)は look で描画側へ伝える。

/** 描画側の作り方の名前(render/world/props-cover.ts の RECIPES) */
type Look = string;

interface Piece {
  readonly x: number;
  readonly z: number;
  /** 底の高さ */
  readonly y?: number;
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly look?: Look;
  readonly breakable?: boolean;
  readonly stair?: boolean;
}

interface Site {
  readonly pieces: readonly Piece[];
  readonly props?: ReadonlyArray<{ readonly kind: PropKind; readonly x: number; readonly z: number; readonly rot: number }>;
}

interface Family {
  /** 背の低い遮蔽(胸の高さ) */
  readonly low: readonly Look[];
  /** 背丈を超える塊 */
  readonly mass: readonly Look[];
  /** 薄い壁 */
  readonly wall: Look;
  /** 積み上げて登れる荷 */
  readonly stack: readonly Look[];
  /** 人が入れる小屋や屋台 */
  readonly hut: readonly Look[];
  readonly large: readonly SiteKind[];
  readonly medium: readonly SiteKind[];
  readonly small: readonly SiteKind[];
}

type SiteKind =
  | 'yard' | 'court' | 'mound' | 'nest' | 'street' | 'convoy'
  | 'corner' | 'chicane' | 'pile' | 'rocks' | 'garden' | 'block' | 'wreck'
  | 'line' | 'crate' | 'rock' | 'pots' | 'car';

const INDUSTRIAL: Family = {
  low: ['jerseys', 'crates', 'lumber', 'girders', 'pipes'], mass: ['containers', 'containers', 'tanks', 'hvac'], wall: 'wall',
  stack: ['crates', 'cratesBig', 'ibc'], hut: ['shed', 'booth'],
  large: ['yard', 'yard', 'mound', 'convoy', 'court'], medium: ['block', 'pile', 'corner', 'chicane', 'wreck'], small: ['line', 'crate', 'crate', 'car'],
};
const MILITARY: Family = {
  low: ['hesco', 'jerseys', 'crates', 'sacks'], mass: ['containers', 'hesco', 'tent', 'tarps'], wall: 'wall',
  stack: ['crates', 'cratesBig'], hut: ['tent', 'shed'],
  large: ['nest', 'mound', 'yard', 'convoy', 'nest'], medium: ['block', 'chicane', 'corner', 'pile', 'wreck'], small: ['line', 'line', 'crate', 'car'],
};
const JAPAN: Family = {
  low: ['stones', 'planterWood', 'straw', 'barrels', 'logs'], mass: ['hut', 'stalls', 'stones'], wall: 'wall',
  stack: ['crates', 'barrels', 'straw'], hut: ['stalls', 'hut'],
  large: ['street', 'court', 'street', 'mound'], medium: ['garden', 'corner', 'chicane', 'rocks', 'pile'], small: ['line', 'rock', 'pots', 'crate'],
};
const EUROPE: Family = {
  low: ['stones', 'planter', 'crates', 'barrels'], mass: ['stones', 'hut', 'boulders'], wall: 'wall',
  stack: ['crates', 'barrels', 'stones'], hut: ['hut', 'stalls'],
  large: ['court', 'mound', 'street', 'court'], medium: ['garden', 'corner', 'chicane', 'garden', 'pile'], small: ['line', 'pots', 'rock', 'crate'],
};
const DESERT: Family = {
  low: ['sandstones', 'sacks', 'hesco', 'crates'], mass: ['boulders', 'sandstones', 'tent'], wall: 'wall',
  stack: ['crates', 'sandstones', 'sacks'], hut: ['tent', 'hut'],
  large: ['court', 'nest', 'mound', 'convoy'], medium: ['rocks', 'corner', 'chicane', 'rocks', 'wreck'], small: ['line', 'rock', 'rock', 'crate'],
};
const URBAN: Family = {
  low: ['jerseys', 'planter', 'crates', 'cartons'], mass: ['containers', 'stalls', 'tarps', 'skipSoil'], wall: 'wall',
  stack: ['crates', 'cartons', 'ibc'], hut: ['booth', 'stalls'],
  large: ['convoy', 'court', 'street', 'yard'], medium: ['wreck', 'corner', 'block', 'chicane', 'pile'], small: ['car', 'line', 'crate', 'car'],
};
const INFERNAL: Family = {
  low: ['boulders', 'blocks', 'girders', 'coal'], mass: ['boulders', 'tanks', 'boulders'], wall: 'wall',
  stack: ['blocks', 'coal', 'cratesBig'], hut: ['shed'],
  large: ['mound', 'court', 'nest'], medium: ['rocks', 'rocks', 'corner', 'chicane', 'pile'], small: ['rock', 'rock', 'line', 'crate'],
};

/** 2つ目は、戦場どうしの間に空ける道の幅(m)。大きいほど射線が長く通る面になる。3つ目は家の数 */
const STAGE: Readonly<Record<string, readonly [Family, number, number]>> = {
  kunren: [MILITARY, 7.4, 10], souko: [INDUSTRIAL, 6, 14], nakaniwa: [EUROPE, 6.8, 14], kairou: [DESERT, 6.4, 12], kouwan: [INDUSTRIAL, 7, 16],
  takadai: [EUROPE, 6.6, 14], sakyuu: [DESERT, 8.6, 8], setsugen: [MILITARY, 7.4, 10], koushou: [INDUSTRIAL, 6, 14], yoichi: [JAPAN, 6, 18],
  okujou: [URBAN, 8, 8], saisekiba: [INDUSTRIAL, 7, 12], chikurin: [JAPAN, 6.4, 10], tanada: [JAPAN, 8, 10], misaki: [MILITARY, 7.4, 10],
  haieki: [INDUSTRIAL, 6.6, 12], kyokoku: [DESERT, 7.4, 14], kohan: [EUROPE, 7.4, 12], kuko: [MILITARY, 8.6, 8], onsengai: [JAPAN, 6, 18],
  z01: [URBAN, 7.6, 14], z02: [URBAN, 7.6, 14], z03: [INDUSTRIAL, 7.8, 10], z04: [EUROPE, 7.8, 10], z05: [INFERNAL, 8, 8],
  z06: [INDUSTRIAL, 7.6, 12], z07: [MILITARY, 7.6, 12], z08: [URBAN, 7.6, 14], z09: [EUROPE, 7.8, 10], z10: [INFERNAL, 8, 8],
};

// ── 入れる小さな家。通りを作り、窓や屋上から撃ち合えるようにする ──────────────
const WALL_T = 0.4;
const STOREY = 3.05;
const SLAB = 0.25;
const RISE = 0.3;
const TREAD = 0.55;
const STAIR_W = 1.3;

interface Opening {
  /** 壁に沿った中心 */
  readonly at: number;
  readonly w: number;
  /** 腰壁の高さ。0 なら戸口 */
  readonly sill: number;
}

type HouseKind = 'two' | 'terrace' | 'broken';

interface HousePlan {
  readonly w: number;
  readonly d: number;
  readonly kind: HouseKind;
}

const DOOR = 2.2;
const WINDOW = 1.7;
const HEAD = 2.35;

/** 開口のある壁を、帯(まぐさ)と腰壁と柱形の箱に割る */
function wallRun(length: number, y: number, height: number, openings: readonly Opening[], put: (at: number, y: number, w: number, h: number) => void): void {
  const head = openings.length > 0 && height > HEAD + 0.2 ? HEAD : height;
  if (head < height) put(0, y + head, length, height - head);
  let from = -length / 2;
  for (const o of [...openings].sort((a, b) => a.at - b.at)) {
    const left = o.at - o.w / 2;
    if (left - from > 0.05) put((from + left) / 2, y, left - from, head);
    if (o.sill > 0) put(o.at, y, o.w, o.sill);
    from = o.at + o.w / 2;
  }
  if (length / 2 - from > 0.05) put((from + length / 2) / 2, y, length / 2 - from, head);
}

function housePieces(plan: HousePlan, rand: Rand): Piece[] {
  const { w, d, kind } = plan;
  const out: Piece[] = [{ x: 0, z: 0, y: -0.1, w, h: 0.2, d }];
  const hw = w / 2;
  const hd = d / 2;
  const alongX = (z: number) => (at: number, y: number, len: number, h: number): void => { out.push({ x: at, z, y, w: len, h, d: WALL_T }); };
  const alongZ = (x: number) => (at: number, y: number, len: number, h: number): void => { out.push({ x, z: at, y, w: WALL_T, h, d: len }); };
  const windowAt = (at: number, sill = 1.05): Opening => ({ at, w: WINDOW, sill });
  const sideLength = d - WALL_T * 2;
  const front = hd - WALL_T / 2;
  const side = hw - WALL_T / 2;
  wallRun(w, 0, STOREY, [{ at: -w / 4, w: DOOR, sill: 0 }, windowAt(w / 4)], alongX(-front));
  wallRun(w, 0, STOREY, [windowAt(-w / 4)], alongX(front));
  wallRun(sideLength, 0, STOREY, [windowAt(0)], alongZ(-side));
  wallRun(sideLength, 0, STOREY, [{ at: -d / 5, w: DOOR, sill: 0 }], alongZ(side));

  // 奥の壁ぎわの階段。最後の段のあとは床に乗る
  const top = STOREY + SLAB;
  const steps = Math.round(top / RISE) - 1;
  const stairZ = hd - WALL_T - STAIR_W / 2;
  const startX = hw - WALL_T - 1.4;
  for (let i = 0; i < steps; i += 1) {
    out.push({ x: startX - TREAD * (i + 0.5), z: stairZ, y: RISE * i, w: TREAD, h: RISE, d: STAIR_W, stair: true });
  }
  // 頭がつかえる所だけ、床に穴を開ける
  const holeTo = startX - TREAD * 2;
  const holeFrom = startX - TREAD * steps;
  const innerZ = hd - WALL_T - STAIR_W;
  out.push({ x: 0, z: (innerZ - hd) / 2, y: STOREY, w, h: SLAB, d: innerZ + hd });
  out.push({ x: (holeFrom - hw) / 2, z: (innerZ + hd) / 2, y: STOREY, w: holeFrom + hw, h: SLAB, d: hd - innerZ });
  out.push({ x: (holeTo + hw) / 2, z: (innerZ + hd) / 2, y: STOREY, w: hw - holeTo, h: SLAB, d: hd - innerZ });
  out.push({ x: (holeTo + holeFrom) / 2, z: hd - WALL_T / 2, y: STOREY, w: holeTo - holeFrom, h: SLAB, d: WALL_T });
  out.push({ x: (holeTo + holeFrom) / 2, z: innerZ - 0.06, y: top, w: holeTo - holeFrom, h: 0.95, d: 0.12 });

  if (kind === 'terrace') {
    // 屋上。胸壁の切れ目から外へ飛び降りられる
    const gap = 2;
    const rail = (at: number, len: number, put: (at: number, y: number, w: number, h: number) => void): void => put(at, top, len, 1.0);
    rail(-gap / 2, w - gap, alongX(-front));
    rail(0, w, alongX(front));
    rail(0, sideLength, alongZ(-side));
    rail(0, sideLength, alongZ(side));
  } else {
    const h = kind === 'broken' ? 1.5 + rand() * 0.9 : 2.65;
    const sill = kind === 'broken' ? 0.95 : 1.0;
    wallRun(w, top, h, [windowAt(-w / 4, sill), windowAt(w / 4, sill)], alongX(-front));
    wallRun(w, top, kind === 'broken' ? 0.95 : h, kind === 'broken' ? [] : [windowAt(0, sill)], alongX(front));
    wallRun(sideLength, top, h, [windowAt(0, sill)], alongZ(-side));
    wallRun(sideLength, top, kind === 'broken' ? 1.0 : h, kind === 'broken' ? [] : [windowAt(-d / 8, sill)], alongZ(side));
    if (kind === 'two') out.push({ x: 0, z: 0, y: top + h, w: w + 0.5, h: 0.3, d: d + 0.5 });
  }
  return out;
}

const HOUSE_SIZES: ReadonlyArray<readonly [number, number]> = [[10, 8.4], [12, 9], [14, 9.6], [11, 8.4]];
/** 大きい建物の型は、家の大きさの箱には合わない */
const HOUSE_STYLES: ReadonlySet<BuildingKind> = new Set<BuildingKind>([
  'tower', 'warehouse', 'bunker', 'terminal', 'villa', 'pagoda', 'fortress', 'station', 'checkpoint',
]);

const LARGE_R = 9.5;
const MEDIUM_R = 5.2;
const SMALL_R = 2.4;
const SPAWN_R = 6.5;

const pick = <T>(rand: Rand, list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;

function steps(x: number, z: number, top: number, dir: 1 | -1, width: number, look: Look): Piece[] {
  const n = Math.round(top / 0.4) - 1;
  return Array.from({ length: n }, (_, i) => ({ x: x + dir * (0.35 + i * 0.7), z, w: 0.7, h: top - 0.4 * (i + 1), d: width, look }));
}

const SITES: Readonly<Record<SiteKind, (f: Family, rand: Rand) => Site>> = {
  // コンテナ置き場。2段積みの上に、荷を足場にして登れる
  yard: (f, rand) => ({
    pieces: [
      { x: -4.4, z: -4.6, w: 6.2, h: 2.6, d: 2.5, look: f.mass[0] },
      { x: -4.0, z: -4.6, y: 2.6, w: 6.2, h: 2.6, d: 2.5, look: f.mass[0] },
      { x: 5.0, z: -3.2, w: 2.5, h: 2.6, d: 6.2, look: f.mass[0] },
      { x: -3.4, z: 4.8, w: 6.2, h: 2.6, d: 2.5, look: f.mass[0] },
      { x: 0.55, z: 4.8, w: 1.7, h: 1.3, d: 1.8, look: pick(rand, f.stack) },
      { x: 5.2, z: 4.8, w: 2.8, h: 1.1, d: 1.2, look: pick(rand, f.low) },
      { x: -0.6, z: 0.2, w: 1.5, h: 1.3, d: 1.5, look: pick(rand, f.stack), breakable: true },
    ],
  }),
  // 屋根の落ちた家。窓の腰壁から撃ち合える
  court: (f, rand) => {
    const H = 2.9;
    const T = 0.5;
    return {
      pieces: [
        { x: -4.1, z: -4.75, w: 4.6, h: H, d: T, look: f.wall },
        { x: 4.1, z: -4.75, w: 4.6, h: H, d: T, look: f.wall },
        { x: -6.15, z: -1.6, w: T, h: H, d: 5.8, look: f.wall },
        { x: -6.15, z: 3.9, w: T, h: 1.15, d: 2.2, look: f.wall },
        { x: -3.6, z: 4.75, w: 4.6, h: 1.15, d: T, look: f.wall },
        { x: 4.9, z: 4.75, w: 3.0, h: H, d: T, look: f.wall },
        { x: 6.15, z: -3.2, w: T, h: H, d: 2.6, look: f.wall },
        { x: 6.15, z: 2.8, w: T, h: 1.15, d: 3.4, look: f.wall },
        { x: -3.4, z: -1.4, w: 1.6, h: 1.2, d: 1.6, look: pick(rand, f.stack), breakable: true },
        { x: 2.0, z: 0.9, w: 2.6, h: 1.1, d: 1.0, look: pick(rand, f.low) },
      ],
    };
  },
  // 階段で上がる高台。上の胸壁から周りを見下ろせる
  mound: (f) => {
    const look = f.low[0]!;
    const top = 1.6;
    return {
      pieces: [
        { x: 0, z: 0, w: 7, h: top, d: 7, look: f.wall },
        ...steps(3.5, -1.8, top, 1, 2.6, f.wall),
        ...steps(-3.5, 1.8, top, -1, 2.6, f.wall),
        { x: -1.4, z: -3.1, y: top, w: 4.0, h: 1.0, d: 0.7, look },
        { x: 1.4, z: 3.1, y: top, w: 4.0, h: 1.0, d: 0.7, look },
        { x: 3.1, z: 1.9, y: top, w: 0.7, h: 1.0, d: 1.8, look },
        { x: -3.1, z: -1.5, y: top, w: 0.7, h: 1.0, d: 2.5, look },
      ],
    };
  },
  // 土のうで囲った陣地
  nest: (f, rand) => {
    const look = pick(rand, f.low);
    return {
      pieces: [
        { x: -3.4, z: -5, w: 4.6, h: 1.15, d: 1.1, look },
        { x: 3.6, z: -5, w: 4.2, h: 1.15, d: 1.1, look },
        { x: -5.6, z: 0.4, w: 1.1, h: 1.15, d: 5.2, look },
        { x: 5.6, z: 0.9, w: 1.1, h: 1.15, d: 5.2, look },
        { x: -1.6, z: 5.3, w: 5.4, h: 1.15, d: 1.1, look },
        { x: 0.2, z: 0.1, w: 3.2, h: 2.4, d: 2.5, look: pick(rand, f.hut) },
      ],
    };
  },
  // 向かい合う屋台や小屋の通り
  street: (f, rand) => ({
    pieces: [
      ...[-6, 0.2, 6].map((x): Piece => ({ x: x - 0.3, z: -4.3, w: 3.1, h: 2.6, d: 2.3, look: pick(rand, f.hut) })),
      ...[-4.2, 3.9].map((x): Piece => ({ x, z: 4.3, w: 3.4, h: 2.6, d: 2.3, look: pick(rand, f.hut) })),
      { x: -0.2, z: 4.5, w: 1.8, h: 1.1, d: 1.2, look: pick(rand, f.low), breakable: true },
      { x: 1.2, z: 0, w: 2.2, h: 1.05, d: 1.1, look: pick(rand, f.low) },
    ],
  }),
  // 止まった車列
  convoy: (f, rand) => ({
    pieces: [
      { x: -1, z: -5.2, w: 5.2, h: 1.1, d: 0.8, look: f.low[0] },
      { x: 5.2, z: 4.6, w: 2.6, h: 2.6, d: 2.5, look: pick(rand, f.stack) },
      { x: -6.4, z: 4.4, w: 1.6, h: 1.3, d: 1.6, look: pick(rand, f.stack), breakable: true },
    ],
    props: [
      { kind: 'truck', x: -1.2, z: -0.8, rot: 0 },
      { kind: 'derelictcar', x: 6.2, z: -2.2, rot: 0 },
      { kind: 'derelictcar', x: -1.4, z: 4.6, rot: 0 },
    ],
  }),
  corner: (f, rand) => ({
    pieces: [
      { x: -0.4, z: -2.6, w: 5.2, h: 2.7, d: 0.6, look: f.wall },
      { x: -2.7, z: 0.1, w: 0.6, h: 2.7, d: 4.8, look: f.wall },
      { x: 1.3, z: 1.2, w: 2.4, h: 1.1, d: 1.1, look: pick(rand, f.low) },
    ],
  }),
  chicane: (f, rand) => {
    const look = pick(rand, f.low);
    return {
      pieces: [
        { x: -1.1, z: -3.4, w: 4.6, h: 1.15, d: 0.9, look },
        { x: 1.3, z: 0, w: 4.4, h: 2.5, d: 0.7, look: f.wall },
        { x: -1.1, z: 3.4, w: 4.6, h: 1.15, d: 0.9, look },
      ],
    };
  },
  pile: (f, rand) => {
    const look = pick(rand, f.stack);
    return {
      pieces: [
        { x: 0, z: 0, w: 3.2, h: 1.3, d: 3.0, look },
        { x: -0.7, z: -0.6, y: 1.3, w: 1.7, h: 1.3, d: 1.7, look },
        { x: 3.2, z: 0.6, w: 1.5, h: 1.25, d: 1.5, look: pick(rand, f.stack), breakable: true },
      ],
    };
  },
  rocks: (f) => ({
    pieces: [
      { x: -1.6, z: -1.2, w: 3.8, h: 2.8, d: 3.2, look: 'boulders' },
      { x: 1.9, z: 0.6, w: 3.0, h: 1.9, d: 2.6, look: 'boulders' },
      { x: -0.9, z: 2.6, w: 2.4, h: 1.15, d: 2.0, look: f.low[0] === 'boulders' ? 'boulders' : 'boulders' },
    ],
  }),
  garden: (f, rand) => {
    const look = f.low.find((l) => l.startsWith('planter')) ?? f.low[0]!;
    return {
      pieces: [
        { x: -2.9, z: 0, w: 1.6, h: 1.05, d: 6.4, look },
        { x: 2.9, z: -1.4, w: 1.6, h: 1.05, d: 3.8, look },
        { x: 0.1, z: 0.6, w: 1.9, h: 2.3, d: 1.9, look: pick(rand, f.mass) },
      ],
    };
  },
  block: (f, rand) => ({
    pieces: [
      { x: -0.9, z: -1.6, w: 6.1, h: 2.6, d: 2.5, look: f.mass[0] },
      { x: 2.9, z: -1.6, w: 1.5, h: 1.3, d: 1.7, look: pick(rand, f.stack) },
      { x: -1.6, z: 2.4, w: 3.4, h: 1.1, d: 1.1, look: pick(rand, f.low) },
    ],
  }),
  wreck: (f, rand) => ({
    pieces: [{ x: 0.6, z: 3.0, w: 3.8, h: 1.1, d: 0.9, look: pick(rand, f.low) }],
    props: [
      { kind: 'derelictcar', x: -1.1, z: -2.2, rot: 0 },
      { kind: rand() < 0.5 ? 'drumgroup' : 'supplycrate', x: 2.9, z: -1.8, rot: 0 },
      { kind: 'rubble', x: -2.9, z: 1.6, rot: 0 },
    ],
  }),
  line: (f, rand) => ({ pieces: [{ x: 0, z: 0, w: 4.2, h: 1.12, d: 1.0, look: pick(rand, f.low) }] }),
  crate: (f, rand) => {
    const look = pick(rand, f.stack);
    return {
      pieces: [
        { x: -0.6, z: 0, w: 1.7, h: 1.7, d: 1.7, look },
        { x: 1.1, z: 0.3, w: 1.5, h: 1.1, d: 1.5, look, breakable: true },
      ],
    };
  },
  rock: () => ({ pieces: [{ x: 0, z: 0, w: 2.8, h: 1.7, d: 2.4, look: 'boulders' }] }),
  pots: (f) => ({ pieces: [{ x: 0, z: 0, w: 3.6, h: 1.05, d: 1.5, look: f.low.find((l) => l.startsWith('planter')) ?? f.low[0] }] }),
  car: () => ({ pieces: [], props: [{ kind: 'derelictcar', x: 0, z: 0, rot: 0 }] }),
};

const NONE: readonly BoxSpec[] = [];

/** 空き地までの距離を引くための、箱の粗い索引 */
class Ground {
  private readonly cells = new Map<number, BoxSpec[]>();

  constructor(boxes: readonly BoxSpec[], private readonly half: number) {
    for (const b of boxes) this.add(b);
  }

  add(b: BoxSpec): void {
    if (b.ghost || b.decor || b.legacyHorizon) return;
    const bottom = b.y - b.h / 2;
    // 床より上で、頭より下に掛かる物だけが通り道をふさぐ
    if (bottom > 2.2 || b.y + b.h / 2 < 0.25) return;
    for (let i = this.cell(b.x - b.w / 2); i <= this.cell(b.x + b.w / 2); i += 1) {
      for (let j = this.cell(b.z - b.d / 2); j <= this.cell(b.z + b.d / 2); j += 1) {
        const k = i * 4096 + j;
        const list = this.cells.get(k);
        if (list) list.push(b);
        else this.cells.set(k, [b]);
      }
    }
  }

  private cell(v: number): number {
    return Math.floor((v + this.half) / 8);
  }

  /** (x,z) から reach 以内に何も無いか */
  isOpen(x: number, z: number, reach: number): boolean {
    if (this.half - Math.max(Math.abs(x), Math.abs(z)) < reach) return false;
    // ほとんどの点はすぐ隣の箱で塞がる。先に足元のマスを見ると、読み込みが短くなる
    if (this.blocked(this.cell(x), this.cell(z), x, z, reach)) return false;
    for (let i = this.cell(x - reach); i <= this.cell(x + reach); i += 1) {
      for (let j = this.cell(z - reach); j <= this.cell(z + reach); j += 1) {
        if (this.blocked(i, j, x, z, reach)) return false;
      }
    }
    return true;
  }

  private blocked(i: number, j: number, x: number, z: number, reach: number): boolean {
    for (const b of this.cells.get(i * 4096 + j) ?? NONE) {
      const dx = Math.max(0, Math.abs(b.x - x) - b.w / 2);
      const dz = Math.max(0, Math.abs(b.z - z) - b.d / 2);
      if (dx * dx + dz * dz < reach * reach) return true;
    }
    return false;
  }
}

export interface FieldInput {
  readonly def: StageDef;
  readonly boxes: BoxSpec[];
  readonly propPlacements: PropPlacement[];
  readonly spawns: readonly SpawnPoint[];
  /** 足した家の場所。見た目を作る側が、1軒ごとにまとめるために使う */
  readonly housePlacements: DistrictPlacement[];
  /** 建物の入口へ続く、物を置かない道 */
  readonly approaches: ReadonlyArray<{ readonly start: readonly [number, number]; readonly end: readonly [number, number]; readonly width: number }>;
  readonly buildProp: (kind: PropKind, cx: number, cz: number, rot: number) => BoxSpec[];
}

function distanceToSegment(x: number, z: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len));
  return Math.sqrt((x - a[0] - dx * t) ** 2 + (z - a[1] - dz * t) ** 2);
}

/** 大きな空き地から順に、広さに合う戦場を置く。種が同じなら同じ並びになる */
export function addStageFields(input: FieldInput): void {
  const entry = STAGE[input.def.id];
  if (!entry) return;
  const [family, gap, houses] = entry;
  const { def, boxes, propPlacements, housePlacements, spawns, approaches, buildProp } = input;
  const half = def.size / 2;
  const rand = mulberry32(def.seed ^ 0x51f1e1d);
  const ground = new Ground(boxes, half);
  /** 出現地点と入口への道まで、あとどれだけ空いているか */
  const room = (x: number, z: number): number => {
    let free = Infinity;
    for (const [sx, , sz] of spawns) free = Math.min(free, Math.sqrt((x - sx) ** 2 + (z - sz) ** 2) - SPAWN_R);
    for (const a of approaches) free = Math.min(free, distanceToSegment(x, z, a.start, a.end) - a.width / 2);
    return free;
  };

  const points: Array<readonly [number, number, number]> = [];
  for (let x = -half + 6; x <= half - 6; x += 3) for (let z = -half + 6; z <= half - 6; z += 3) points.push([x, z, room(x, z)]);

  const fill = (kinds: readonly SiteKind[], radius: number, clear: number): void => {
    // 一度ふさがった点が空くことは無い。並べ替える前に落としておくと速い
    const order = points.map((p) => [rand(), p] as const)
      .filter(([, [x, z, free]]) => free > radius && ground.isOpen(x, z, clear))
      .sort((a, b) => a[0] - b[0]);
    let index = Math.floor(rand() * kinds.length);
    for (const [, [x, z]] of order) {
      if (!ground.isOpen(x, z, clear)) continue;
      const kind = kinds[index % kinds.length]!;
      index += 1;
      place(SITES[kind](family, rand), x, z, Math.floor(rand() * 4));
    }
  };

  const place = (site: Site, cx: number, cz: number, rot: number, house?: BuildingKind): void => {
    const cos = [1, 0, -1, 0][rot]!;
    const sin = [0, 1, 0, -1][rot]!;
    const turned = rot % 2 === 1;
    for (const p of site.pieces) {
      const box: BoxSpec = {
        x: cx + p.x * cos - p.z * sin,
        y: (p.y ?? 0) + p.h / 2,
        z: cz + p.x * sin + p.z * cos,
        w: turned ? p.d : p.w,
        h: p.h,
        d: turned ? p.w : p.d,
        color: def.palette.obstacle,
        emissive: false,
        field: true,
      };
      if (p.look) box.look = p.look;
      if (house) {
        box.district = house;
        box.structural = true;
        if (p.stair) box.stairFlight = 'house';
      }
      if (p.breakable && rand() < 0.7) box.breakable = { hp: 160 };
      boxes.push(box);
      ground.add(box);
    }
    for (const p of site.props ?? []) {
      // 車の向きは見た目と当たり判定がそろう X 軸のまま。位置だけ回す
      const x = cx + p.x * cos - p.z * sin;
      const z = cz + p.x * sin + p.z * cos;
      for (const box of buildProp(p.kind, x, z, p.rot)) {
        box.field = true;
        boxes.push(box);
        ground.add(box);
      }
      propPlacements.push({ kind: p.kind, cx: x, cz: z, rotRad: 0, scaleJitter: 1 });
    }
  };

  const ruined = def.id.startsWith('z') || family === INFERNAL;
  const kinds: readonly HouseKind[] = ruined ? ['broken', 'terrace', 'broken', 'two'] : ['two', 'terrace', 'two', 'two', 'broken'];
  const styles = (def.recipe?.buildings ?? []).filter((kind) => HOUSE_STYLES.has(kind));
  const style = styles[0] ?? 'villa';
  const sites = points.map((p) => [rand(), p] as const).sort((a, b) => a[0] - b[0]);
  let built = 0;
  const toCell = (v: number, offset: number): number =>
    (Math.round((v + offset + half) / NAV_CELL_M - 0.5) + 0.5) * NAV_CELL_M - half - offset;
  for (const [, [px, pz]] of sites) {
    if (built >= houses) break;
    const [w, d] = HOUSE_SIZES[built % HOUSE_SIZES.length]!;
    const rot = Math.floor(rand() * 4);
    // 正面の戸口と脇の戸口を、経路のマスの中心に合わせる
    const sign = rot === 0 || rot === 1 ? 1 : -1;
    const x = toCell(px, rot % 2 === 0 ? (-w / 4) * sign : (d / 5) * sign);
    const z = toCell(pz, rot % 2 === 0 ? (-d / 5) * sign : (-w / 4) * sign);
    const radius = Math.hypot(w, d) / 2;
    if (room(x, z) <= radius || !ground.isOpen(x, z, radius + gap * 0.55)) continue;
    const kind = kinds[built % kinds.length]!;
    const first = boxes.length;
    place({ pieces: housePieces({ w, d, kind }, rand) }, x, z, rot, style);
    housePlacements.push({
      kind: style, cx: x, cz: z, rot, width: rot % 2 === 1 ? d : w, depth: rot % 2 === 1 ? w : d,
    });
    // 室内の遮蔽物
    place({ pieces: [{ x: w * 0.12, z: -d * 0.08, y: 0.1, w: 2.0, h: 1.0, d: 0.9, look: pick(rand, family.stack) }] }, x, z, rot);
    for (let i = first; i < boxes.length; i += 1) if (boxes[i]!.stairFlight) boxes[i]!.stairFlight = `house:${x},${z}`;
    built += 1;
  }

  fill(family.large, LARGE_R, LARGE_R + gap * 0.9);
  fill(family.medium, MEDIUM_R, MEDIUM_R + gap);
  fill(family.small, SMALL_R, SMALL_R + gap * 1.1);
}
