import type * as THREE from 'three';
import type { Rand } from '../../core/rng';
import type { BoxSpec } from '../../game/stage';
import type { PropPlace } from './props-batch';
import { color, pick, type KindContext } from './props-kinds';
import type { PropTheme } from './props-themes';

/**
 * 遮蔽物の箱(当たり判定)を、荷物や石や小屋で埋める。
 * 弾も体も箱のとおりに止まるので、見た目は箱の面から外れないこと。
 */
interface Fill {
  readonly box: BoxSpec;
  readonly owner: number | undefined;
  readonly ctx: KindContext;
  readonly rand: Rand;
  readonly theme: PropTheme;
  /** この箱で使う塗装。1つの山は色をそろえる */
  readonly paint: THREE.Color;
}

export type Recipe = (f: Fill) => void;

interface Slot {
  /** 中心と底 */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly h: number;
  readonly d: number;
  readonly top: boolean;
  readonly i: number;
}

function put(f: Fill, s: Slot, place: Omit<PropPlace, 'x' | 'y' | 'z'> & { dy?: number }): void {
  const { dy, ...rest } = place;
  if (!f.ctx.batch.has(place.module)) return;
  f.ctx.batch.add({ paint: f.paint, ...rest, x: s.x, y: s.y + (dy ?? 0), z: s.z, owner: f.owner });
}

/** 長い方を形の x 軸に合わせて置く */
function along(f: Fill, s: Slot, place: Omit<PropPlace, 'x' | 'y' | 'z' | 'size'>, flip = f.rand() < 0.5): void {
  const turned = s.d > s.w;
  put(f, s, {
    ...place,
    yaw: (turned ? Math.PI / 2 : 0) + (flip ? Math.PI : 0),
    size: turned ? [s.d, s.h, s.w] : [s.w, s.h, s.d],
  });
}

/** 箱を、近い大きさの升目に割る。外から見えない升目は飛ばす */
function grid(f: Fill, unit: readonly [number, number, number], each: (s: Slot) => void, gap = 0): void {
  const { box: b } = f;
  const turned = (unit[0] > unit[2]) !== (b.w > b.d) && unit[0] !== unit[2];
  const ux = turned ? unit[2] : unit[0];
  const uz = turned ? unit[0] : unit[2];
  const nx = Math.max(1, Math.round(b.w / ux));
  const ny = Math.max(1, Math.round(b.h / unit[1]));
  const nz = Math.max(1, Math.round(b.d / uz));
  const w = b.w / nx;
  const h = b.h / ny;
  const d = b.d / nz;
  let i = 0;
  for (let y = 0; y < ny; y += 1) {
    for (let x = 0; x < nx; x += 1) {
      for (let z = 0; z < nz; z += 1) {
        const top = y === ny - 1;
        if (!top && x > 0 && x < nx - 1 && z > 0 && z < nz - 1) continue;
        each({
          x: b.x - b.w / 2 + w * (x + 0.5), y: b.y - b.h / 2 + h * y, z: b.z - b.d / 2 + d * (z + 0.5),
          w: w - gap, h, d: d - gap, top, i,
        });
        i += 1;
      }
    }
  }
}

function whole(f: Fill): Slot {
  const { box: b } = f;
  return { x: b.x, y: b.y - b.h / 2, z: b.z, w: b.w, h: b.h, d: b.d, top: true, i: 0 };
}

const quarterTurn = (rand: Rand): number => (Math.floor(rand() * 4) * Math.PI) / 2;

/** 升目いっぱいに置く。四角い物は90度だけ回す */
function cube(f: Fill, s: Slot, module: string, extra: Partial<PropPlace> = {}, wobble = 0.03): void {
  const yaw = quarterTurn(f.rand);
  const turned = Math.round(yaw / (Math.PI / 2)) % 2 === 1;
  put(f, s, {
    module, yaw: yaw + (f.rand() - 0.5) * wobble,
    size: turned ? [s.d, s.h, s.w] : [s.w, s.h, s.d], ...extra,
  });
}

function single(module: string, extra: Partial<PropPlace> = {}): Recipe {
  return (f) => along(f, whole(f), { module, ...extra });
}

function crates(unit: number): Recipe {
  return (f) => grid(f, [unit, Math.min(unit, 1.25), unit], (s) => {
    cube(f, s, pick(f.rand, f.theme.crates), { paint: color(pick(f.rand, f.theme.paints)), shade: 0.85 + f.rand() * 0.3 });
  }, 0.05);
}

/** パレットに載せた荷。段ボール、煉瓦、袋 */
function pallets(loads: readonly string[]): Recipe {
  return (f) => grid(f, [1.5, 1.25, 1.2], (s) => {
    const load = pick(f.rand, loads);
    if (load === 'carton') {
      along(f, { ...s, h: 0.15 }, { module: 'pallet' });
      const k = s.h - 0.15;
      const n = Math.max(1, Math.round(k / 0.55));
      for (let y = 0; y < n; y += 1) {
        for (const e of [-1, 1]) {
          const long = s.w >= s.d;
          cube(f, {
            ...s, x: s.x + (long ? (e * s.w) / 4 : 0), z: s.z + (long ? 0 : (e * s.d) / 4), y: s.y + 0.15 + (k / n) * y,
            w: long ? s.w / 2 - 0.02 : s.w - 0.04, d: long ? s.d - 0.04 : s.d / 2 - 0.02, h: k / n,
          }, 'carton', { paint: color('#b89a68') }, 0.02);
        }
      }
      return;
    }
    along(f, s, { module: load });
  }, 0.06);
}

function rows(module: string, unit: readonly [number, number, number], extra: Partial<PropPlace> = {}, gap = 0.05): Recipe {
  return (f) => grid(f, unit, (s) => along(f, s, { module, shade: 0.88 + f.rand() * 0.24, ...extra }), gap);
}

function mixed(modules: readonly string[], unit: readonly [number, number, number], gap = 0.04, wobble = 0.03): Recipe {
  return (f) => grid(f, unit, (s) => cube(f, s, pick(f.rand, modules), { shade: f.theme.rock * (0.88 + f.rand() * 0.2), swap: f.theme.rockSwap }, wobble), gap);
}

/** 寝かせた樽。丸いまま並べたいので、幅を高さに合わせて数を決める */
const barrels: Recipe = (f) => {
  const { box: b } = f;
  const tiers = Math.max(1, Math.round(b.h / 0.95));
  const h = b.h / tiers;
  const alongX = b.w < b.d;
  const nx = Math.max(1, Math.round(b.w / (alongX ? 1.15 : h * 1.06)));
  const nz = Math.max(1, Math.round(b.d / (alongX ? h * 1.06 : 1.15)));
  const w = b.w / nx;
  const d = b.d / nz;
  for (let y = 0; y < tiers; y += 1) {
    for (let x = 0; x < nx; x += 1) {
      for (let z = 0; z < nz; z += 1) {
        if (y < tiers - 1 && x > 0 && x < nx - 1 && z > 0 && z < nz - 1) continue;
        put(f, { x: b.x - b.w / 2 + w * (x + 0.5), y: b.y - b.h / 2 + h * y, z: b.z - b.d / 2 + d * (z + 0.5), w, h, d, top: y === tiers - 1, i: 0 }, {
          module: 'barrelRack', yaw: (alongX ? Math.PI / 2 : 0) + (f.rand() < 0.5 ? Math.PI : 0), shade: 0.88 + f.rand() * 0.24,
          size: alongX ? [d - 0.05, h, w - 0.05] : [w - 0.05, h, d - 0.05],
        });
      }
    }
  }
};

const ROCKS = ['rockA', 'rockB', 'rockC'] as const;

/** 大岩。箱いっぱいに膨らませる */
const boulders: Recipe = (f) => {
  const { box: b } = f;
  const unit = Math.max(2.4, Math.min(b.w, b.d));
  grid(f, [unit, Math.max(2.2, b.h), unit], (s) => cube(f, { ...s, w: s.w * 1.06, d: s.d * 1.06, h: s.h * 1.04 }, pick(f.rand, ROCKS), {
    shade: f.theme.rock, swap: f.theme.rockSwap,
  }, 0));
};

/** コンテナ。長い辺をそろえ、段ごとに色を変える */
const containers: Recipe = (f) => grid(f, [6.2, 2.6, 2.5], (s) => {
  along(f, s, { module: 'container', paint: color(pick(f.rand, f.theme.containers)) });
}, 0.03);

const jerseys: Recipe = (f) => {
  // 外周を防護壁で囲い、中は土のうで埋める
  const { box: b } = f;
  const s = whole(f);
  along(f, { ...s, w: b.w - 0.9, d: b.d - 0.9, h: b.h * 0.97 }, { module: 'plinthRuin' });
  const side = (length: number, x: number, z: number, yaw: number): void => {
    const n = Math.max(1, Math.round(length / 2.4));
    for (let i = 0; i < n; i += 1) {
      const t = (i + 0.5) * (length / n) - length / 2;
      put(f, { ...s, x: x + Math.sin(yaw) * t, z: z + Math.cos(yaw) * t }, {
        module: 'jersey', yaw: yaw + (f.rand() - 0.5) * 0.02, size: [0.62, b.h, length / n - 0.04], shade: 0.52,
      });
      if (f.rand() < 0.3) put(f, { ...s, x: x + Math.sin(yaw) * t, z: z + Math.cos(yaw) * t, y: s.y }, { module: 'hazardEnd', yaw });
    }
  };
  side(b.d, b.x - b.w / 2 + 0.31, b.z, 0);
  side(b.d, b.x + b.w / 2 - 0.31, b.z, 0);
  side(b.w, b.x, b.z - b.d / 2 + 0.31, Math.PI / 2);
  side(b.w, b.x, b.z + b.d / 2 - 0.31, Math.PI / 2);
};

/** 植え込み。植物は箱の上に載せるだけで、当たり判定の高さは縁に合わせる */
function planter(module: string): Recipe {
  return (f) => {
    const { box: b, rand } = f;
    const s = whole(f);
    const high = b.h > 1.7;
    const rim = high ? Math.min(0.9, b.h * 0.4) : b.h;
    along(f, { ...s, h: rim }, { module, shade: 0.5 * Math.min(1, f.theme.rock) });
    if (high) {
      // 背の高い箱は、刈り込んだ生垣で埋める
      grid({ ...f, box: { ...b, y: b.y - b.h / 2 + rim + (b.h - rim) / 2, h: b.h - rim, w: b.w - 0.3, d: b.d - 0.3 } },
        [1.7, 2.2, 1.7], (c) => cube(f, c, 'hedge', { leaf: color(f.theme.hedge) }, 0));
      return;
    }
    const plants = f.theme.plants;
    const n = Math.min(14, Math.round(b.w * b.d * 0.42));
    for (let i = 0; i < n; i += 1) {
      const scale = 0.75 + rand() * 0.55;
      const module = pick(rand, plants);
      if (!f.ctx.batch.has(module)) continue;
      const [w, h, d] = f.ctx.batch.sizeOf(module);
      put(f, {
        ...s, x: b.x + (rand() - 0.5) * (b.w - 0.9), z: b.z + (rand() - 0.5) * (b.d - 0.9), y: s.y + rim * 0.86,
      }, { module, yaw: rand() * 6.28, size: [w * scale, h * scale, d * scale], leaf: f.theme.leaf ? color(f.theme.leaf) : undefined });
    }
  };
}

/** 屋台の列 */
const stalls: Recipe = (f) => grid(f, [2.9, Math.max(2.6, f.box.h), 2.2], (s) => {
  along(f, s, { module: pick(f.rand, ['stallRed', 'stallBlue', 'stallYu'] as const) });
}, 0.1);

/** 小屋。高すぎる箱は、2階を載せる */
function huts(modules: readonly string[]): Recipe {
  return (f) => {
    const { box: b } = f;
    const s = whole(f);
    const module = pick(f.rand, modules);
    const floors = Math.max(1, Math.round(b.h / 3.1));
    for (let i = 0; i < floors; i += 1) {
      const inset = i * 0.05;
      along(f, { ...s, y: s.y + (b.h / floors) * i, h: b.h / floors, w: b.w - inset, d: b.d - inset }, { module, shade: 0.85 * Math.min(1, f.theme.rock) }, i % 2 === 1);
    }
  };
}

function tiers(module: string, unitHeight: number): Recipe {
  return (f) => {
    const { box: b } = f;
    const s = whole(f);
    const n = Math.max(1, Math.round(b.h / unitHeight));
    for (let i = 0; i < n; i += 1) {
      along(f, { ...s, y: s.y + (b.h / n) * i, h: b.h / n, w: b.w - i * 0.16, d: b.d - i * 0.16 }, { module, shade: f.theme.rock });
    }
  };
}

const logs: Recipe = (f) => grid(f, [9, 0.56, 0.58], (s) => {
  const turned = s.d > s.w;
  put(f, s, {
    module: 'log', yaw: (turned ? Math.PI / 2 : 0) + (f.rand() < 0.5 ? Math.PI : 0),
    size: [(turned ? s.d : s.w) - f.rand() * 0.16, s.h * 1.04, (turned ? s.w : s.d) * 1.03], shade: 0.8 + f.rand() * 0.4,
  });
});

const pipes: Recipe = (f) => grid(f, [9, 1.1, 1.1], (s) => {
  const turned = s.d > s.w;
  put(f, s, { module: 'pipe', yaw: turned ? Math.PI / 2 : 0, size: [(turned ? s.d : s.w) - f.rand() * 0.1, s.h, turned ? s.w : s.d] });
});

/** 布をかぶせた荷。網を掛ける面もある */
const tarps: Recipe = (f) => grid(f, [2.9, Math.max(2, f.box.h), 2.5], (s) => {
  cube(f, s, f.rand() < 0.5 ? 'tarpA' : 'tarpB', { paint: color(pick(f.rand, f.theme.tarps)) }, 0.02);
}, 0.08);

export const RECIPES = {
  crates: crates(1.5),
  cratesBig: crates(1.9),
  cartons: pallets(['carton', 'carton', 'sacks']),
  bricks: pallets(['brickPallet', 'brickPallet', 'sacks']),
  sacks: pallets(['sacks', 'sacks', 'carton']),
  lumber: rows('lumber', [3.2, 1.05, 1.7]),
  girders: rows('girders', [5, 1.05, 1.7]),
  logs, pipes, tarps, containers, jerseys, boulders, stalls,
  deck: single('deck'),
  dock: single('dock'),
  plinth: (f) => along(f, whole(f), { module: f.theme.plinth, shade: f.theme.rock }),
  skipSoil: rows('skipSoil', [3.4, 1.4, 2.3], {}, 0.12),
  skipRock: rows('skipRock', [3.4, 1.4, 2.3], {}, 0.12),
  gabion: rows('gabion', [1.9, 1.2, 1.9]),
  hesco: (f) => grid(f, [1.35, 1.35, 1.35], (s) => cube(f, s, 'hesco'), 0.01),
  blocks: (f) => grid(f, [1.7, 0.85, 1.1], (s) => along(f, s, { module: 'block', shade: 0.85 + f.rand() * 0.25 }), 0.02),
  stones: mixed(['stoneA', 'stoneB', 'stoneC'], [1.9, 1.15, 1.5]),
  sandstones: mixed(['sandA', 'sandB'], [1.8, 1.05, 1.4]),
  hvac: rows('hvac', [2.5, 1.7, 1.9], {}, 0.16),
  uld: rows('uld', [2.3, 1.6, 2.0], {}, 0.12),
  ibc: rows('ibc', [1.35, 1.25, 1.25], {}, 0.06),
  tanks: rows('tank', [4.2, 1.9, 1.9], {}, 0.12),
  coal: rows('coalCart', [2.9, 1.4, 1.9], {}, 0.12),
  barrels,
  straw: rows('straw', [1.15, 0.62, 0.72], {}, 0.02),
  planter: planter('planter'),
  planterWood: planter('planterWood'),
  planterPaint: planter('planterPaint'),
  cold: rows('coldBox', [2.9, 2.6, 2.0], {}, 0.06),
  rack: rows('rack', [3.0, 3.1, 1.4], {}, 0.04),
  tent: (f) => along(f, whole(f), { module: 'tent', paint: color(pick(f.rand, f.theme.tarps)) }),
  shed: single('shed'),
  booth: (f) => grid(f, [3.2, Math.max(3, f.box.h), 3.2], (s) => along(f, s, { module: 'booth' }), 0.08),
  hut: (f) => huts(f.theme.huts)(f),
  tower: (f) => tiers(f.theme.tower, 3.0)(f),
  wall: (f) => tiers(f.theme.plinth, 1.6)(f),
} satisfies Record<string, Recipe>;

export type RecipeName = keyof typeof RECIPES;

/** 細すぎる、低すぎるなど、形が崩れる組み合わせを避ける */
const FITS: Partial<Record<RecipeName, (b: BoxSpec, minor: number, major: number) => boolean>> = {
  containers: (b, minor, major) => b.h >= 1.9 && major >= 3.2 && minor >= 1.7,
  stalls: (b, minor) => b.h >= 1.9 && b.h <= 3.4 && minor >= 1.5,
  hut: (b, minor, major) => b.h >= 2.1 && minor >= 1.9 && major <= 4.8,
  shed: (b, minor, major) => b.h >= 2.1 && b.h <= 4.2 && minor >= 2 && major <= 7,
  tent: (b, minor, major) => b.h >= 1.7 && b.h <= 3.4 && minor >= 2.2 && major <= 7.5,
  booth: (b, minor) => b.h >= 2 && b.h <= 4.5 && minor >= 1.8,
  rack: (b) => b.h >= 2.3,
  cold: (b, minor) => b.h >= 1.7 && b.h <= 3 && minor >= 1.3,
  tarps: (b) => b.h <= 3.2,
  deck: (b) => b.h <= 1.7,
  dock: (b) => b.h <= 1.7,
  coal: (b) => b.h <= 2.9,
  skipSoil: (b) => b.h <= 2.2,
  skipRock: (b) => b.h <= 2.2,
  hvac: (b) => b.h <= 3,
  planter: (b, minor) => b.h <= 1.7 && minor >= 1.2,
  planterWood: (b, minor) => b.h <= 1.7 && minor >= 1.2,
  planterPaint: (b, minor) => b.h <= 1.7 && minor >= 1.2,
  tower: () => false,
  boulders: (_b, minor, major) => major / minor < 3.2,
};

export function coverClass(h: number): 'low' | 'mid' | 'tall' {
  return h < 1.5 ? 'low' : h < 3.2 ? 'mid' : 'tall';
}

/** 配置の側が指定した作り方。寸法に合わない時は使わない */
function askedLook(box: BoxSpec): RecipeName | undefined {
  const name = box.look as RecipeName | undefined;
  if (name === undefined || !(name in RECIPES)) return undefined;
  return FITS[name]?.(box, Math.min(box.w, box.d), Math.max(box.w, box.d)) ?? true ? name : undefined;
}

/** 合う作り方を、場所の決めごとから選び出す */
function fitting(box: BoxSpec, theme: PropTheme): RecipeName[] {
  const minor = Math.min(box.w, box.d);
  const major = Math.max(box.w, box.d);
  return theme[coverClass(box.h)].filter((name) => FITS[name]?.(box, minor, major) ?? true);
}

/**
 * 窓や戸を寸法に合わせて割り付ける、建物の側(architecture)に任せる箱。
 * 小物の側で1つの形を伸ばすと、長い小屋では看板の字や石の目まで伸びる。
 */
export function isHouseBox(box: BoxSpec, theme: PropTheme): boolean {
  const minor = Math.min(box.w, box.d);
  if (box.breakable || box.h < 2.2 || minor < 1.9 || Math.max(box.w, box.d) < 2.6) return false;
  const asked = askedLook(box);
  if (asked) return false;
  const list = box.look === 'hut' ? ['hut'] : theme[coverClass(box.h)];
  if (!list.includes('hut') && !list.includes('tower')) return false;
  const pick01 = Math.abs(Math.sin(box.x * 12.9898 + box.z * 78.233) * 43758.5453) % 1;
  return pick01 < 0.55 || fitting(box, theme).length === 0;
}

/** 箱1つを埋める。使った作り方の名前を返す */
export function fillCover(box: BoxSpec, ctx: KindContext, avoid: string | undefined): RecipeName {
  const { rand, theme } = ctx;
  const list = fitting(box, theme);
  let name = list.length > 0 ? pick(rand, list) : 'wall';
  const wanted = askedLook(box);
  // 隣と同じ物が続くと、置き直しただけに見える
  const others = name === avoid ? list.filter((n) => n !== avoid) : [];
  if (others.length > 0) name = pick(rand, others);
  if (wanted) name = wanted;
  const f: Fill = { box, owner: ctx.ownerOf(box), ctx, rand, theme, paint: color(pick(rand, theme.paints)) };
  RECIPES[name](f);
  return name;
}
