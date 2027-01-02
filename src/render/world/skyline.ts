import type * as THREE from 'three';
import type { GraphicsQuality } from '../../core/settings';
import type { StageDef } from '../../game/stage';
import { tree, type TreeKind } from './architecture-foliage';
import { newCell, variantKit, type Cell, type Kit } from './architecture-kit';
import { Face, frameAt, hash3, paint, paintOf, shade, tinted, type Frame, type Paint } from './architecture-mesh';
import type { StageArt } from './contract';
import type { LandmarkSite } from './landmarks';
import { Builder } from './landmarks-kit';
import { SURFACE_LOOKS } from './materials-table';

type Tree = TreeKind | 'none' | 'palm' | 'dead';
type Ridge = 'rock' | 'snow' | 'grass' | 'sand';

/** 場外の景色の決めごと */
interface Scenery {
  /** 町並みの濃さ 0..1 */
  readonly town: number;
  /** 2列目以降の建物の高さ(m) */
  readonly tall: number;
  /** 遠くの山の高さ(m)と、せり上がりが始まる距離(m) */
  readonly hills: number;
  readonly rise: number;
  readonly ridge: Ridge;
  readonly tree: Tree;
  readonly trees: number;
  /** 海か湖が開ける向き。0:+x 1:+z */
  readonly sea: readonly number[];
  /** 所々に混ぜる木 */
  readonly mix?: Tree;
  /** 岩の天井の高さ(m)。地下の空洞だけ */
  readonly vault?: number;
}

const S = (town: number, tall: number, hills: number, rise: number, ridge: Ridge, tree: Tree, trees: number, sea: readonly number[] = []): Scenery =>
  ({ town, tall, hills, rise, ridge, tree, trees, sea });

const SCENERY: Readonly<Record<string, Scenery>> = {
  kunren: S(0.4, 18, 110, 130, 'rock', 'dead', 30),
  souko: S(0.95, 26, 36, 220, 'rock', 'none', 0, [0]),
  nakaniwa: S(0.45, 20, 46, 150, 'grass', 'broad', 170),
  kairou: S(0.9, 22, 70, 170, 'sand', 'palm', 46),
  kouwan: S(0.7, 30, 60, 220, 'rock', 'none', 0, [0, 1]),
  takadai: S(0.7, 24, 40, 220, 'grass', 'conifer', 60, [0, 1]),
  sakyuu: S(0.7, 22, 60, 130, 'sand', 'palm', 30),
  setsugen: S(0.55, 22, 190, 120, 'snow', 'conifer', 170),
  koushou: S(1, 34, 40, 240, 'rock', 'none', 0),
  yoichi: S(1, 40, 60, 260, 'grass', 'conifer', 30),
  okujou: S(1, 58, 40, 300, 'grass', 'broad', 60, [0]),
  saisekiba: S(0.3, 18, 130, 90, 'rock', 'dead', 20),
  chikurin: { ...S(0.35, 16, 110, 110, 'grass', 'bamboo', 300), mix: 'broad' },
  tanada: { ...S(0.3, 14, 170, 90, 'grass', 'conifer', 232), mix: 'broad' },
  misaki: S(0.55, 18, 60, 170, 'rock', 'none', 0, [0, 1]),
  haieki: S(0.95, 26, 40, 220, 'grass', 'dead', 46),
  kyokoku: S(0.3, 18, 170, 60, 'rock', 'dead', 20),
  kohan: { ...S(0.4, 18, 220, 130, 'snow', 'conifer', 192, [0]), mix: 'broad' },
  kuko: S(0.5, 26, 60, 240, 'grass', 'broad', 50),
  onsengai: { ...S(0.85, 24, 150, 100, 'grass', 'conifer', 190), mix: 'autumn' },
  renshujo: S(0.35, 16, 210, 120, 'snow', 'conifer', 140),
  z01: S(1, 46, 30, 260, 'grass', 'broad', 120),
  z02: S(0.95, 30, 50, 220, 'rock', 'dead', 40),
  z03: S(0.7, 26, 50, 220, 'rock', 'dead', 20, [0, 1]),
  z04: S(0.75, 20, 80, 130, 'grass', 'dead', 90),
  z05: S(0.45, 24, 150, 70, 'rock', 'none', 0),
  z06: S(0.95, 28, 60, 200, 'snow', 'none', 0),
  z07: S(0.85, 36, 50, 220, 'grass', 'broad', 80),
  z08: { ...S(0.85, 24, 190, 60, 'rock', 'none', 0), vault: 215 },
  z09: S(0.5, 20, 60, 160, 'grass', 'dead', 110),
  z10: S(0.5, 24, 220, 70, 'rock', 'none', 0),
};

const BY_STYLE: Readonly<Record<Kit['style'], string>> = {
  industrial: 'souko', concrete: 'kuko', brick: 'haieki', european: 'nakaniwa', japanese: 'yoichi',
  desert: 'kairou', alpine: 'kohan', ruin: 'z01', infernal: 'z05',
};

const SECTORS = 8;

const sceneryOf = (stage: Pick<StageDef, 'id'>, art: StageArt): Scenery => SCENERY[stage.id] ?? SCENERY[BY_STYLE[art.style]]!;

/** 岸壁の位置。場の端からこれだけ先で地面が終わる */
const QUAY = 8;

/** 海の側では、地平線まで続く地面の板を岸で切る。切らないと水面が地面の下に隠れる */
export function shoreGround(ground: THREE.Mesh, stage: Pick<StageDef, 'id' | 'size'>, art: StageArt): void {
  const { sea } = sceneryOf(stage, art);
  if (sea.length === 0) return;
  const limit = stage.size / 2 + QUAY;
  const at = ground.geometry.getAttribute('position');
  for (let i = 0; i < at.count; i += 1) {
    if (sea.includes(0)) at.setX(i, Math.min(limit, at.getX(i)));
    if (sea.includes(1)) at.setZ(i, Math.min(limit, at.getZ(i)));
  }
  at.needsUpdate = true;
  ground.geometry.computeBoundingSphere();
}

export interface SkylineInput {
  readonly stage: Pick<StageDef, 'id' | 'size' | 'seed'>;
  readonly kit: Kit;
  readonly art: StageArt;
  readonly tier: GraphicsQuality;
  readonly landmarks: readonly LandmarkSite[];
}

export interface Skyline {
  readonly sinks: Cell[];
  /** 水面を張る高さ。海が無ければ null */
  readonly water: number | null;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 場外の町並み、木立、山。3層以上の奥行きを、8方位ごとにまとめる */
export function dressSkyline(input: SkylineInput): Skyline {
  const { stage, kit, art, tier, landmarks } = input;
  const half = stage.size / 2;
  const scene = sceneryOf(stage, art);
  const seed = stage.seed % 9973;
  const sinks: Cell[] = Array.from({ length: SECTORS }, newCell);
  const sector = (x: number, z: number): Cell => sinks[Math.floor(((Math.atan2(z, x) / (Math.PI * 2) + 1) % 1) * SECTORS) % SECTORS]!;
  const seaward = (x: number, z: number): number => {
    let k = 0;
    for (const s of scene.sea) k = Math.max(k, smooth(half + QUAY - 1, half + QUAY + 1, s === 0 ? x : z));
    return k;
  };
  const free = (x: number, z: number, r: number): boolean => landmarks.every((l) => Math.hypot(l.x - x, l.z - z) > l.radius + r);

  const sharp = scene.ridge === 'rock' || scene.ridge === 'snow' ? 1 : scene.ridge === 'grass' ? 0.45 : 0.2;
  // 山並みの高さ。向きごとの山と、細かい尾根を重ねる
  const height = (x: number, z: number): number => {
    const o = Math.max(Math.abs(x), Math.abs(z)) - half;
    if (o < 12 && seaward(x, z) === 0) return -0.03;
    const a = Math.atan2(z, x);
    const wave = 0.62 + 0.26 * Math.sin(a * 3 + seed) + 0.17 * Math.sin(a * 7 + seed * 1.7);
    const far = smooth(scene.rise, scene.rise + 250, o);
    let h = 0;
    if (far > 0) {
      const fold = noise2(x * 0.0085 + seed, z * 0.0085) * 0.6 + noise2(x * 0.019, z * 0.019 + seed) * 0.28 + noise2(x * 0.045, z * 0.045) * 0.12;
      const crest = 1 - Math.abs(noise2(x * 0.0105 - seed, z * 0.0105) * 2 - 1);
      const fine = 1 - Math.abs(noise2(x * 0.027, z * 0.027 - seed) * 2 - 1);
      h = scene.hills * 1.35 * wave * far * (0.3 + fold * 0.9 + sharp * (crest * crest * 0.5 + fine * 0.2 - 0.3));
    }
    // 山は海へ向かって岬のように低くする。海岸線で急に落とすと、刃物で切った崖に見える
    for (const s of scene.sea) h *= 1 - smooth(half + QUAY - 190, half + QUAY - 6, s === 0 ? x : z) ** 0.8;
    h += 1.6 * smooth(20, 80, o) * Math.sin(x * 0.05 + seed) * Math.cos(z * 0.04);
    for (const l of landmarks) h *= smooth(l.radius * 0.7, l.radius * 1.7, Math.hypot(l.x - x, l.z - z));
    const sea = seaward(x, z);
    if (sea === 0) return Math.max(-0.03, h);
    // 沖に浮かぶ島影
    const isle = smooth(200, 330, o) * Math.max(0, 0.62 * Math.sin(a * 5 + seed) + 0.42 * Math.sin(a * 11 + seed * 2.1) - 0.12);
    return h * (1 - sea) + sea * (isle * (34 + scene.hills * 0.55) - 6);
  };
  terrain(half, scene, kit, art, height, sector, tier);
  if (scene.vault !== undefined) cavern(half, scene.vault, kit, seed, sector);
  boundary(half, kit, sector);
  town(half, scene, kit, seed, sector, seaward, free, height, tier);
  if (scene.sea.length > 0) harbor(half, scene, kit, seed, sector);
  if (scene.tree !== 'none') grove(half, scene, kit, seed, sector, seaward, free, height, tier);
  return { sinks, water: scene.sea.length > 0 ? -1.3 : null };
}

/** 0〜1のなめらかな乱数 */
function noise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const u = fx * fx * (3 - 2 * fx);
  const v = fz * fz * (3 - 2 * fz);
  const a = hash3(ix, iz, 5);
  const c = hash3(ix, iz + 1, 5);
  return (a + (hash3(ix + 1, iz, 5) - a) * u) * (1 - v) + (c + (hash3(ix + 1, iz + 1, 5) - c) * u) * v;
}

/** 場の端からの距離。カメラの描く果て(800m)より手前で終える */
const RINGS = [0.6, 8, 24, 48, 80, 112, 142, 172, 202, 232, 262, 292, 322, 352, 380] as const;
/** ここまでは平らな裾。地面と同じ材質で塗る */
const FLAT_RINGS = 4;

function terrain(
  half: number, scene: Scenery, kit: Kit, art: StageArt, height: (x: number, z: number) => number,
  sector: (x: number, z: number) => Cell, tier: GraphicsQuality,
): void {
  const n = tier === 'low' ? 72 : 144;
  const desert = kit.style === 'desert';
  const infernal = kit.style === 'infernal';
  const ground = paintOf(art.ground);
  const alt = paintOf(art.groundAlt);
  // 山は1種類の材質で塗り、岩と草と雪の移り変わりは頂点の色でつなぐ。面ごとに材質を替えると継ぎ目が角張る
  const base0 = paint(scene.ridge === 'sand' ? 'sand' : scene.ridge === 'snow' ? 'snow' : 'rock');
  const rock = paint('rock', desert ? '#c98560' : infernal ? '#4a4343' : scene.ridge === 'snow' ? '#4d565f' : '#a39d92');
  const mild = scene.ridge === 'snow' ? paint('snow', '#eef3f8')
    : scene.ridge === 'sand' ? paint('sand', '#e8cda4')
      : scene.ridge === 'rock' ? paint('rock', desert ? '#e0a47c' : infernal ? '#5f5654' : '#b5ae9f')
        : paint('grass', '#7f8f5c');
  const foot = scene.ridge === 'snow' ? paint('snow', '#6f7a68') : mild;
  // 雪山の露岩だけは岩の絵で塗る。平均の色を合わせておけば、雪の絵の面と継ぎ目が出ない
  const crag = scene.ridge === 'snow' ? SURFACE_LOOKS.rock.mean.map((m, i) => SURFACE_LOOKS.snow.mean[i]! / m) : null;
  const stony = (v: Node): Paint => ({ r: v.p.r * crag![0]!, g: v.p.g * crag![1]!, b: v.p.b * crag![2]!, s: paint('rock').s });
  interface Node { x: number; y: number; z: number; nx: number; ny: number; nz: number; k: number; bare: number; p: Paint }
  const at = (i: number, j: number): Node => {
    // 四隅に頂点が来るように、角度でなく辺に沿って割る
    const q = ((i % n) / n) * 4;
    const side = Math.floor(q);
    const t = (q - side) * 2 - 1;
    const sx = side === 0 ? 1 : side === 1 ? -t : side === 2 ? -1 : t;
    const sz = side === 0 ? t : side === 1 ? 1 : side === 2 ? -t : -1;
    const o = RINGS[j]!;
    const round = smooth(60, 300, o);
    const k = (half + o) * (1 - round + round * (1.05 / Math.hypot(sx, sz)));
    const x = sx * k;
    const z = sz * k;
    const y = height(x, z);
    if (j < FLAT_RINGS) return { x, y, z, nx: 0, ny: 1, nz: 0, k: 1, bare: 0, p: j < 2 ? ground : alt };
    const e = 11;
    const xe = height(x + e, z);
    const ze = height(x, z + e);
    const gx = (xe - y) / e;
    const gz = (ze - y) / e;
    const l = Math.hypot(gx, 1, gz);
    // 谷は暗く、尾根は明るく
    const curve = y - (xe + ze + height(x - e, z) + height(x, z - e)) / 4;
    const jag = (noise2(x * 0.06, z * 0.06) - 0.5) * 0.16;
    const bare = scene.ridge === 'sand' ? 0 : smooth(0.1, 0.2, 1 - 1 / l + jag * 1.6);
    const up = smooth(18, 60, y + jag * 160);
    const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
    const tone = (c: 'r' | 'g' | 'b'): number => mix(mix(foot[c], mild[c], up), rock[c], bare);
    return {
      x, y, z, bare, nx: -gx / l, ny: 1 / l, nz: -gz / l, k: Math.min(1.18, Math.max(0.5, 0.92 + curve * 0.24 + bare * (noise2(x * 0.02, y * 0.11) - 0.5) * 0.36)),
      p: { r: tone('r'), g: tone('g'), b: tone('b'), s: base0.s },
    };
  };
  const rows = RINGS.map((_, j) => Array.from({ length: n }, (_u, i) => at(i, j)));
  // 山の絵は、輪に沿った長さと斜面の長さで割り付ける。真上から貼ると急な斜面で縦に伸びる
  const arc = ((half + 220) * Math.PI * 2) / n;
  const climb = rows.map(() => new Float32Array(n));
  for (let j = 1; j < RINGS.length; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const a = rows[j - 1]![i]!;
      const b = rows[j]![i]!;
      climb[j]![i] = climb[j - 1]![i]! + Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
  }
  for (let j = 0; j < RINGS.length - 1; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const quad = [rows[j]![i]!, rows[j]![(i + 1) % n]!, rows[j + 1]![(i + 1) % n]!, rows[j + 1]![i]!] as const;
      const [a, , c] = quad;
      // 平らな裾は地面の材質、山は山の材質。境目の面は手前側に合わせる
      const flat = j < FLAT_RINGS ? a.p : null;
      const cliff = crag !== null && quad.every((v) => v.bare > 0.62);
      const { base } = sector((a.x + c.x) / 2, (a.z + c.z) / 2);
      base.reserve(4, 6);
      const ids = quad.map((v, m) => {
        const turn = m === 1 || m === 2 ? 1 : 0;
        const ring = m < 2 ? j : j + 1;
        const u = flat ? v.x : (i + turn) * arc * 0.11;
        const w = flat ? v.z : climb[ring]![(i + turn) % n]! * 0.11;
        return base.vertex(v.x, v.y, v.z, v.nx, v.ny, v.nz, u, w, flat ?? (cliff ? stony(v) : v.p), v.k);
      });
      base.tri(ids[0]!, ids[1]!, ids[2]!);
      base.tri(ids[0]!, ids[2]!, ids[3]!);
    }
  }
}

/** 地下の空洞の天井。2か所の裂け目から青い光が差す */
function cavern(half: number, top: number, kit: Kit, seed: number, sector: (x: number, z: number) => Cell): void {
  const n = 60;
  const m = 11;
  const reach = half + 330;
  const rock = paint('rock', '#b9b6b6');
  const cold = paint('rock', '#a4c4ea');
  const day = shade(tinted(kit.paints.glow, '#a8d0f6', 1), 0.62);
  const gaps = [[seed % 6, 0.52, 0.34], [(seed % 6) + 2.5, 0.7, 0.5]] as const;
  const gapAt = (a: number, t: number): number => Math.min(...gaps.map(([ga, gt, w]) => {
    const da = Math.atan2(Math.sin(a - ga), Math.cos(a - ga)) / w;
    return Math.hypot(da, (t - gt) / 0.13) * (0.85 + 0.3 * noise2(a * 9 + gt * 40, t * 30));
  }));
  interface Node { x: number; y: number; z: number; a: number; t: number }
  const at = (i: number, j: number): Node => {
    const a = ((i % n) / n) * Math.PI * 2;
    const t = j / m;
    const r = reach * Math.cos(t * Math.PI * 0.5);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const bump = (noise2(x * 0.016 + seed, z * 0.016) - 0.5) * 54 + (noise2(x * 0.05, z * 0.05 + seed) - 0.5) * 22;
    return { x, y: 30 + (top - 30) * Math.sin(t * Math.PI * 0.5) ** 0.8 + bump, z, a, t };
  };
  // 方位ごとに分けると、どの向きの町も天井のせいで視界から外れなくなる。1つにまとめる
  const cell = sector(1, 0.4);
  for (let j = 0; j < m; j += 1) {
    for (let i = 0; i < n; i += 1) {
      const quad = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)] as const;
      const open = gapAt(((i + 0.5) / n) * Math.PI * 2, (j + 0.5) / m) < 1;
      const sink = open ? cell.glow : cell.base;
      sink.reserve(4, 6);
      const ids = quad.map((v) => {
        const gap = gapAt(v.a, v.t);
        const near = Math.exp(-((gap / 2.1) ** 2));
        const l = Math.hypot(v.x, v.z) || 1;
        const k = (0.55 + noise2(v.x * 0.03, v.z * 0.03) * 0.75) * (1 - near) + near * 1.7;
        const p = { r: rock.r + (cold.r - rock.r) * near, g: rock.g + (cold.g - rock.g) * near, b: rock.b + (cold.b - rock.b) * near, s: rock.s };
        return sink.vertex(v.x, v.y, v.z, (-v.x / l) * 0.8, 0.1 + near * 0.5, (-v.z / l) * 0.8, v.x * 0.07, (v.y + v.z) * 0.07, open ? day : p, open ? 1.1 - 0.85 * smooth(0.25, 1.25, gap) : k);
      });
      sink.tri(ids[0]!, ids[2]!, ids[1]!);
      sink.tri(ids[0]!, ids[3]!, ids[2]!);
    }
  }
}

/** 遊べる範囲の縁。塀や柵で、行き止まりだと分かるようにする */
function boundary(half: number, kit: Kit, sector: (x: number, z: number) => Cell): void {
  const at = half + 0.35;
  const { paints } = kit;
  const metal = kit.style === 'industrial' || kit.style === 'concrete' || kit.style === 'ruin';
  const jp = kit.style === 'japanese';
  const h = metal ? 0.9 : jp ? 2.1 : kit.style === 'alpine' ? 1.3 : 1.9;
  const body = metal ? paints.concrete : jp ? paints.wallAlt : kit.style === 'brick' ? paints.wall : paints.stone;
  const cap = jp ? paints.roof : metal ? paints.concrete : paints.trim;
  for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
    const n = Math.round((half * 2) / 7);
    for (let i = 0; i < n; i += 1) {
      const u0 = -half - 0.4 + ((half * 2 + 0.8) * i) / n;
      const u1 = -half - 0.4 + ((half * 2 + 0.8) * (i + 1)) / n;
      const f = frameAt(nx * at, nz * at, -nx, -nz);
      const um = (u0 + u1) / 2;
      const s = sector(f.x + f.ux * um, f.z + f.uz * um).base;
      s.rect(f, u0, 0, u1, h, 0, shade(body, 0.92 + hash3(i, nx, nz) * 0.14), 0.55, 1);
      s.bevelBox(f, u0, 0, 0, u1, 0.25, 0.1, 0.03, paints.stone, Face.Front | Face.Top, 0.5, 1);
      s.flat(f, u0, -0.5, u1, 0, h, cap, true);
      if (jp) {
        s.slant(f, u0, h - 0.05, 0.42, u1, h - 0.05, 0.42, u1, h + 0.32, -0.1, u0, h + 0.32, -0.1, cap);
        s.slant(f, u0, h - 0.13, 0.42, u1, h - 0.13, 0.42, u1, h - 0.05, 0.42, u0, h - 0.05, 0.42, paints.beam);
        s.slant(f, u0, h - 0.05, 0, u1, h - 0.05, 0, u1, h - 0.13, 0.42, u0, h - 0.13, 0.42, paints.beam, 0.5);
      } else {
        s.bevelBox(f, u0, h - 0.18, 0, u1, h, 0.12, 0.03, cap, Face.Front | Face.Top | Face.Bottom);
      }
      // 控え柱
      s.bevelBox(f, u0 - 0.25, 0, 0, u0 + 0.25, h + (jp ? -0.1 : 0.18), 0.2, 0.04, jp ? paints.beam : body, Face.Wall, 0.55, 1);
      if (metal) {
        s.box(f, u0 - 0.04, h, -0.3, u0 + 0.04, h + 1.7, -0.22, paints.steel, Face.Front | Face.Left | Face.Right);
        s.box(f, (u0 + u1) / 2 - 0.03, h, -0.3, (u0 + u1) / 2 + 0.03, h + 1.7, -0.24, paints.steel, Face.Front | Face.Left | Face.Right);
        for (const v of [0.35, 0.8, 1.25, 1.66]) s.box(f, u0, h + v, -0.28, u1, h + v + 0.035, -0.25, paints.steel, Face.Front | Face.Top | Face.Bottom);
      }
    }
  }
}

const SEA = -1.3;
const CARGO = ['#b4553f', '#55899f', '#8ba078', '#d0bd92', '#7c8b9b', '#d9924a'] as const;

/** 岸壁のクレーン、停泊した船、沖の船、灯台 */
function harbor(half: number, scene: Scenery, kit: Kit, seed: number, sector: (x: number, z: number) => Cell): void {
  const heavy = kit.style === 'industrial' || kit.style === 'concrete' || kit.style === 'brick' || kit.style === 'ruin';
  for (const axis of scene.sea) {
    const nx = axis === 0 ? -1 : 0;
    const nz = axis === 1 ? -1 : 0;
    const open = (u: number, o: number, job: (b: Builder) => void): void => {
      const f0 = frameAt(0, 0, nx, nz);
      const f = frameAt(f0.ux * u - nx * (half + o), f0.uz * u - nz * (half + o), nx, nz);
      const b = new Builder(kit, f, Math.floor(hash3(u, o, seed) * 4096));
      (b as { cell: Cell }).cell = sector(f.x, f.z);
      job(b);
    };
    const roll = (k: number): number => hash3(k, axis, seed);
    if (heavy) {
      open((roll(1) - 0.5) * half * 0.5, 22, (b) => freighter(b, 92, 13, roll(2)));
      open((roll(3) > 0.5 ? 1 : -1) * half * (0.9 + roll(4) * 0.5), 120, (b) => freighter(b, 120, 15, roll(5)));
      for (const k of [-1, 1]) open(k * half * (0.3 + roll(6 + k) * 0.35), 5, (b) => crane(b, k > 0 ? '#c8823a' : '#4d7384'));
    } else {
      for (let i = 0; i < 9; i += 1) open((roll(i + 10) * 2 - 1) * half * 1.3, 15 + roll(i + 30) ** 1.5 * 130, (b) => boat(b, 9 + roll(i + 50) * 8, roll(i + 70)));
      open((roll(8) > 0.5 ? 1 : -1) * half * 0.85, 74, (b) => {
        b.cliff(0, 30, 5, { v: -4, dp: 24 });
        b.round(0, 3.4, 20, { d: -12, v: 0.6, win: false, p: paint('plaster', '#f0ece2'), n: 14 });
        b.round(0, 2.3, 3.2, { d: -12, v: 20.6, p: paint('metal_painted', '#c95c48'), cap: 'dome', win: false, n: 12 });
        b.beacon(0, 24.6, -12);
      });
    }
  }
}

function freighter(b: Builder, len: number, beam: number, roll: number): void {
  const h = 9;
  b.hull(0, len, h, beam, { v: SEA - 1.6, p: paint('metal_painted', roll > 0.5 ? '#8c4b42' : '#4a6274') });
  const deck = SEA - 1.6 + h;
  const stern = len * 0.33;
  const white = paint('metal_painted', '#dfe2e0');
  const plain = { win: 'none', crown: 'none', p: white } as const;
  b.mass(stern, 13, 3, { ...plain, d: -1.2, dp: beam - 2.4, v: deck });
  b.mass(stern, 11, 6.2, { ...plain, d: -2, dp: beam - 4, v: deck + 3 });
  b.mass(stern - 1, 11, 3.2, { ...plain, d: -1, dp: beam - 2, v: deck + 9.2 });
  for (let k = 0; k < 3; k += 1) {
    const v = deck + 1 + k * 3;
    const d = k === 0 ? -1.15 : -1.95;
    for (let i = 0; i < 5; i += 1) b.cell.glass.rect(frameAt(b.x(0, d), b.z(0, d), b.f.nx, b.f.nz), stern - 4.6 + i * 2, v, stern - 3.8 + i * 2, v + 1, 0, b.p.pane);
  }
  b.cell.glass.rect(frameAt(b.x(0, -0.95), b.z(0, -0.95), b.f.nx, b.f.nz), stern - 6, deck + 10.3, stern + 4, deck + 11.7, 0, b.p.pane);
  b.stack(stern + 4.5, 1.3, 7, { d: -beam / 2, v: deck + 9, bands: null });
  b.tube([stern - 3, deck + 12, -beam / 2], [stern - 3, deck + 20, -beam / 2], 0.16);
  const rows = Math.floor((len * 0.62) / 6.6);
  for (let i = 0; i < rows; i += 1) {
    const tiers = 1 + Math.floor(hash3(i, roll * 97, 3) * 4);
    for (let j = 0; j < tiers; j += 1) {
      b.mass(-len * 0.42 + i * 6.6 + 3, 6.1, 2.55, { d: -1.4, dp: beam - 2.8, v: deck + j * 2.6, p: paint('corrugated', CARGO[Math.floor(hash3(i, j, roll * 53) * CARGO.length)]!), win: 'none', crown: 'none' });
    }
  }
}

/** 岸壁の門形クレーン。腕は海へ張り出す */
function crane(b: Builder, hue: string): void {
  const p = paint('metal_painted', hue);
  const H = 27;
  for (const u of [-7, 7]) {
    for (const d of [0, 7]) b.beam([u, 0, d], [u * 0.9, H, d], 1, 1, p);
    b.beam([u, 9, 0], [u, 9, 7], 0.7, 0.9, p);
  }
  for (const d of [0, 7]) {
    b.beam([-7, 9, d], [7, 9, d], 0.8, 1, p);
    b.beam([-6.3, H, d], [6.3, H, d], 0.9, 1.2, p);
  }
  b.truss([0, H + 1, 12], [0, H + 1, -34], 2, p, 18);
  b.beam([0, H, 3.5], [0, H + 12, 3.5], 0.9, 0.9, p);
  for (const d of [12, -16, -33]) b.tube([0, H + 12, 3.5], [0, H + 1.6, d], 0.12);
  b.mass(0, 5, 3.4, { d: 9, dp: 5, v: H + 1.6, p: paint('metal_painted', '#d8dad6'), win: 'rect', row: 3.4, col: 2, crown: 'none' });
  b.beacon(0, H + 12.4, 3.5);
}

function boat(b: Builder, len: number, roll: number): void {
  const beam = len * 0.3;
  const h = len * 0.17;
  b.hull(0, len, h, beam, { v: SEA - h * 0.35, p: paint('wood_plank', roll > 0.6 ? '#8fa7b0' : roll > 0.3 ? '#d9cdb4' : '#a9705a') });
  const deck = SEA + h * 0.6;
  const mast = len * 1.05;
  b.tube([-len * 0.08, deck, -beam / 2], [-len * 0.08, deck + mast, -beam / 2], 0.09, b.p.wood, 5);
  b.tube([-len * 0.08, deck + 1.3, -beam / 2], [len * 0.38, deck + 1.5, -beam / 2], 0.07, b.p.wood, 5);
  b.tube([-len * 0.08, deck + mast, -beam / 2], [-len * 0.47, deck + 0.6, -beam / 2], 0.02, b.p.dark, 3);
  const f = frameAt(b.x(0, -beam / 2), b.z(0, -beam / 2), b.f.nx, b.f.nz);
  const cloth = paint('fabric', roll > 0.5 ? '#efe6d2' : '#b9694c');
  const u = -len * 0.06;
  if (roll > 0.35) {
    b.cell.base.slantTri(f, u, deck + 1.5, 0, len * 0.37, deck + 1.7, 0.3, u, deck + mast * 0.95, 0, cloth, 0.95, 1);
    b.cell.base.slantTri(f, len * 0.37, deck + 1.7, 0.3, u, deck + 1.5, 0, u, deck + mast * 0.95, 0, cloth, 0.85, 0.95);
  } else {
    b.mass(len * 0.16, len * 0.24, 1.5, { d: -beam * 0.22, dp: beam * 0.56, v: deck, win: 'none', crown: 'none', p: paint('wood_plank', '#e4ddcc') });
  }
}

function town(
  half: number, scene: Scenery, kit: Kit, seed: number, sector: (x: number, z: number) => Cell,
  seaward: (x: number, z: number) => number, free: (x: number, z: number, r: number) => boolean,
  height: (x: number, z: number) => number, tier: GraphicsQuality,
): void {
  const rows = [
    { o: 7, depth: 13, w: [9, 19], h: [6, 13], gap: 3, keep: 0.9 },
    { o: 34, depth: 18, w: [13, 26], h: [scene.tall * 0.45, scene.tall], gap: 7, keep: 0.75 },
    { o: 82, depth: 24, w: [18, 34], h: [scene.tall * 0.7, scene.tall * 1.5], gap: 18, keep: 0.6 },
  ] as const;
  const roofsOf: Readonly<Record<Kit['style'], readonly ('flat' | 'gable' | 'hip' | 'irimoya' | 'barrel' | 'sawtooth' | 'steep' | 'top' | 'none')[]>> = {
    industrial: ['gable', 'sawtooth', 'none', 'barrel', 'none'],
    concrete: ['none', 'none', 'gable', 'top'],
    brick: ['gable', 'steep', 'none', 'hip'],
    european: ['steep', 'hip', 'steep', 'gable'],
    japanese: ['irimoya', 'irimoya', 'hip', 'none'],
    desert: ['none', 'none', 'none', 'top'],
    alpine: ['gable', 'steep', 'gable'],
    ruin: ['none', 'top', 'none', 'gable'],
    infernal: ['none', 'top', 'barrel'],
  };
  rows.forEach((row, r) => {
    if (tier === 'low' && r === 2) return;
    for (const [nx, nz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const f0 = frameAt(0, 0, -nx, -nz);
      let u = -half - row.o * 0.8;
      let i = 0;
      while (u < half + row.o * 0.8) {
        const q = hash3(u + seed, r, nx * 3 + nz);
        const q2 = hash3(u, seed + r, nx + nz * 5);
        const w = row.w[0] + (row.w[1] - row.w[0]) * q;
        const uc = u + w / 2;
        u += w + row.gap * (0.3 + q2 * 1.4);
        i += 1;
        const d = -(half + row.o + q2 * 5);
        const x = f0.ux * uc + f0.nx * (d - row.depth / 2);
        const z = f0.uz * uc + f0.nz * (d - row.depth / 2);
        if (q2 > row.keep * (0.35 + scene.town * 0.65)) continue;
        if (seaward(x, z) > 0.02) continue;
        if (r > 0 && !free(x, z, w * 0.6)) continue;
        // 正面の町並みが大型建築の足元を隠しすぎないようにする
        const low = r === 0 && !free(x, z, -20);
        const y = Math.max(0, height(x, z)) - 0.1;
        if (y > 22) continue;
        const own = variantKit(kit, Math.floor(q * 4096));
        const f: Frame = frameAt(f0.ux * uc + f0.nx * d, f0.uz * uc + f0.nz * d, f0.nx, f0.nz);
        const b = new Builder(own, f, Math.floor(q2 * 4096));
        (b as { cell: Cell }).cell = sector(x, z);
        b.half = half;
        b.fine = r === 0;
        b.fitted = tier !== 'low' && r < 2;
        const h = (row.h[0] + (row.h[1] - row.h[0]) * hash3(i, seed, r)) * (low ? 0.55 : 1);
        const roofs = roofsOf[kit.style];
        const skin = q > 0.55 ? kit.paints.wallAlt : kit.paints.wall;
        b.mass(0, w, h, {
          dp: row.depth * (0.75 + q2 * 0.4), v: y, p: shade(tinted(skin, '#ffffff', 0), 0.78 + q2 * 0.34),
          win: kit.style === 'european' ? 'pointed' : kit.style === 'brick' ? 'arch' : kit.style === 'desert' || kit.style === 'infernal' ? 'slot' : 'rect',
          row: r === 0 ? 3.4 : 3.8, col: r === 0 ? 3 : 3.6,
          crown: kit.style === 'desert' ? 'crenel' : 'cornice',
          roof: roofs[Math.floor(hash3(i, r, seed) * roofs.length)]!,
        });
        if (kit.style === 'industrial' && q2 > 0.5 && r === 1) b.stack(w * 0.3, 1.5, h * 0.9, { v: y + h * 0.5, d: -row.depth * 0.5, bands: q > 0.5 ? '#a8402c' : null });
      }
    }
  });
}

function grove(
  half: number, scene: Scenery, kit: Kit, seed: number, sector: (x: number, z: number) => Cell,
  seaward: (x: number, z: number) => number, free: (x: number, z: number, r: number) => boolean,
  height: (x: number, z: number) => number, tier: GraphicsQuality,
): void {
  const count = Math.round(scene.trees * (tier === 'low' ? 0.5 : 1.25));
  const bark = paint('bark', '#c0b3a6');
  const culm = paint('foliage', '#d5d79a');
  const leaves = paint('foliage', '#ffffff');
  const frost = paint('foliage', '#f4fbff');
  const leaf = kit.paints.leaf;
  for (let i = 0; i < count; i += 1) {
    const a = hash3(i, seed, 1) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // 近い所ほど密にする
    const o = 4 + hash3(i, seed, 2) ** 1.7 * 190;
    const k = (half + o) / Math.max(Math.abs(c), Math.abs(s));
    const x = c * k;
    const z = s * k;
    if (seaward(x, z) > 0.02 || !free(x, z, -18)) continue;
    const y = height(x, z) - 0.2;
    const sink = sector(x, z).base;
    const q = hash3(i, seed, 3);
    const p = shade(leaf, 0.72 + q * 0.6);
    const size = 0.75 + q * 0.7;
    const kind = scene.mix && hash3(i, seed, 13) > 0.7 ? scene.mix : scene.tree;
    switch (kind) {
      case 'conifer':
      case 'bamboo':
      case 'broad':
      case 'autumn':
        tree(
          sector(x, z), kit, { kind, bark: kind === 'bamboo' ? culm : bark, leaf: shade(leaves, 0.72 + q * 0.28), cap: kit.paints.cap ? frost : null },
          x, y, z, size, i, o > (tier === 'high' ? 70 : 42),
        );
        break;
      case 'palm': {
        const h = 8 * size;
        sink.tube(x, y, z, x + size, y + h, z + size * 0.5, 0.28, 5, bark, 1, 0.18);
        for (let t = 0; t < 8; t += 1) {
          const b = (t / 8) * Math.PI * 2 + i;
          const f = frameAt(x + size, z + size * 0.5, Math.cos(b), Math.sin(b));
          sink.slant(f, -0.5, y + h - 0.1, 0.2, 0.5, y + h - 0.1, 0.2, 0.35, y + h + 0.5, 2, -0.35, y + h + 0.5, 2, p);
          sink.slant(f, 0.5, y + h - 0.2, 0.2, -0.5, y + h - 0.2, 0.2, -0.35, y + h + 0.4, 2, 0.35, y + h + 0.4, 2, p, 0.5);
          sink.slantTri(f, 0.35, y + h + 0.5, 2, 0.02, y + h - 1.2, 3.8, -0.35, y + h + 0.5, 2, p);
          sink.slantTri(f, -0.35, y + h + 0.4, 2, 0.02, y + h - 1.3, 3.8, 0.35, y + h + 0.4, 2, p, 0.6);
        }
        break;
      }
      case 'dead': {
        const h = 8 * size;
        sink.tube(x, y, z, x + 0.4, y + h * 0.6, z, 0.26, 5, bark, 0.8, 0.14);
        for (let t = 0; t < 6; t += 1) {
          const b = hash3(i, t, 9) * Math.PI * 2;
          const v = y + h * (0.35 + 0.045 * t);
          const r = (1.6 + hash3(i, t, 10) * 1.8) * size;
          sink.tube(x + 0.3, v, z, x + Math.cos(b) * r, v + r * 0.9, z + Math.sin(b) * r, 0.1, 4, bark, 0.85, 0.02);
        }
        break;
      }
      default: break;
    }
  }
}
