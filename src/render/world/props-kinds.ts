import * as THREE from 'three';
import type { Rand } from '../../core/rng';
import type { BoxSpec, PropKind, PropPlacement } from '../../game/stage';
import type { PropBatch, PropPlace } from './props-batch';
import type { PropTheme } from './props-themes';

export interface KindContext {
  readonly batch: PropBatch;
  readonly rand: Rand;
  readonly theme: PropTheme;
  /** 壊せる箱の番号。壊せない箱は undefined */
  ownerOf(box: BoxSpec | undefined): number | undefined;
}

/** 当たり判定の中での置き場所。箱の番号は buildProp の並び */
type Part = Omit<PropPlace, 'x' | 'y' | 'z' | 'owner'> & {
  readonly at?: readonly [number, number, number];
  readonly box?: number;
};

export function pick<T>(rand: Rand, list: readonly T[]): T {
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))]!;
}

const colors = new Map<string, THREE.Color>();
/** 画面の色から塗料の色へ。日に焼けた塗料は真っ赤や真っ黒にはならない */
export function color(hex: string): THREE.Color {
  let c = colors.get(hex);
  if (!c) {
    c = new THREE.Color(hex);
    const grey = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
    c.lerp(new THREE.Color(grey, grey, grey), 0.16);
    c.r += 0.014;
    c.g += 0.014;
    c.b += 0.014;
    colors.set(hex, c);
  }
  return c;
}

/** 向きを少しずらしても当たり判定からはみ出さない、細くて丸い物 */
const LOOSE: ReadonlySet<PropKind> = new Set([
  'conifer', 'broadleaf', 'deadtree', 'sakura', 'bamboo', 'rock', 'drumgroup', 'gasbottlegroup', 'rubble',
  'stonelantern', 'pallet', 'supplycrate',
]);

const CULMS = [[0, 0], [0.5, 0.3], [-0.4, 0.5]] as const;

function bamboo(rand: Rand): Part[] {
  return CULMS.map(([x, z], box): Part => ({
    module: pick(rand, ['bambooA', 'bambooB', 'bambooC']), at: [x, 0, z], yaw: rand() * 6.28, box,
    paint: color(pick(rand, ['#6f8a3c', '#7d8f45', '#8f9146', '#5f7d3a'])), shade: 0.9 + rand() * 0.25,
  }));
}

/** 木の幹1本の当たり判定に、竹を寄せて束にする */
function trunkBamboo(rand: Rand): Part[] {
  return bamboo(rand).map((p, i) => ({ ...p, at: [[0, 0], [0.16, 0.1], [-0.12, 0.15]].map((v) => [v[0]!, 0, v[1]!] as const)[i]!, box: 0 }));
}

function partsOf(kind: PropKind, ctx: KindContext): Part[] {
  const { rand, theme } = ctx;
  const metal = color(theme.metal);
  const paint = color(pick(rand, theme.paints));
  const leaf = theme.leaf ? color(theme.leaf) : undefined;
  const turn = rand() * Math.PI * 2;
  const grow = 0.9 + rand() * 0.25;
  const tree = (modules: readonly string[], tint?: THREE.Color): Part[] => {
    const module = pick(rand, modules.filter((m) => ctx.batch.has(m)));
    if (!module) return [];
    const [w, h, d] = ctx.batch.sizeOf(module);
    return [{ module, yaw: turn, size: [w * grow, h * grow, d * grow], leaf: tint }];
  };
  switch (kind) {
    case 'conifer': return theme.bamboo && rand() < theme.bamboo ? trunkBamboo(rand) : tree(theme.conifer, leaf);
    case 'broadleaf': return theme.bamboo && rand() < theme.bamboo ? trunkBamboo(rand) : tree(theme.broadleaf, leaf);
    case 'sakura': return tree(['sakuraA', 'sakuraB']);
    case 'deadtree': return tree(['deadA', 'deadB', 'deadC']);
    case 'bamboo': return bamboo(rand);
    case 'rock': return [{
      module: pick(rand, ['rockA', 'rockB', 'rockC']), yaw: Math.floor(rand() * 4) * Math.PI / 2,
      size: [2.36, 1.44 + rand() * 0.1, 2.36], shade: theme.rock, swap: theme.rockSwap,
    }];
    case 'towercrane': return [{ module: 'towerCrane', paint: color(pick(rand, ['#c98a1c', '#b8462a'])) }];
    case 'portalkrane': return [{ module: 'portalCrane', paint: color(pick(rand, ['#b5502c', '#c38a22', '#51707f'])) }];
    case 'smokestack': return [{ module: 'smokestack', paint: color(pick(rand, ['#a8382a', '#c9c4b8'])) }];
    case 'gastank': return [{ module: 'gasTank', paint: color(pick(rand, ['#b9b6ac', '#8c9a9a', '#a7765a'])) }];
    case 'watertower': return [{ module: 'waterTower', paint: metal }];
    case 'transformer': return [
      { module: 'transformer', paint: color('#7d8783'), box: 0 },
      { module: 'insulator', at: [-0.6, 1.45, 0], box: 1 },
      { module: 'insulator', at: [0.6, 1.45, 0], box: 2 },
    ];
    case 'antenna': return [{ module: 'antenna', paint: color(pick(rand, ['#b9442e', '#a8a8a2'])) }];
    case 'truck': {
      const body = color(pick(rand, theme.cars));
      const soldier = theme.military;
      return [
        { module: soldier ? 'cabMil' : 'cabCargo', at: [-2, 0, 0], paint: body, box: 0 },
        { module: soldier || rand() < 0.35 ? 'bedCanvas' : 'bedBox', at: [1.5, 0, 0], paint: soldier ? body : paint, box: 1 },
      ];
    }
    case 'derelictcar': {
      const r = rand();
      if (r < theme.covered) return [{ module: 'coveredCar', size: [4, 1.34, 2], paint: color('#8d8f88'), shade: 0.68, swap: { coveredCar: 'canvas' } }];
      return [{ module: r < 0.55 + theme.covered * 0.45 ? 'carSedan' : 'carVan', paint: color(pick(rand, theme.cars)) }];
    }
    case 'forklift': return [
      { module: 'forkliftBody', paint: color('#c98a1f'), box: 0 },
      { module: 'forkliftMast', at: [0, 0, 1.2], paint: color('#3b3f3e'), box: 1 },
    ];
    case 'barricadecar': return [
      { module: 'barricadeRear', at: [-1.2, 0, 0], paint: color(pick(rand, theme.cars)), box: 0 },
      { module: 'barricadeFront', at: [1.2, 0, 0], paint: color(pick(rand, theme.cars)), box: 1 },
    ];
    case 'concretebarrier': {
      const parts: Part[] = [{ module: theme.barrier, size: theme.barrier === 'jersey' ? undefined : [0.6, 1, 2.4], swap: theme.barrierSwap, shade: theme.barrier === 'jersey' ? 0.52 : 1 }];
      if (theme.barrier === 'jersey' && rand() < 0.4) parts.push({ module: 'hazardEnd', at: [0, 0, 0] });
      return parts;
    }
    case 'fence': return [{ module: theme.fence, paint: metal }];
    case 'watchpost': return [{ module: 'watchpost' }];
    case 'tankhull': return [
      { module: 'tankHull', paint: color(theme.tank), box: 0 },
      { module: 'tankTurret', at: [0, 1.5, 0], yaw: (rand() - 0.5) * 0.9, paint: color(theme.tank), box: 1 },
    ];
    case 'scaffold': return [{ module: 'scaffold', paint: color(pick(rand, ['#3f6a86', '#4a7d52', '#a9a69b'])) }];
    case 'streetlight': return [{ module: theme.light, paint: metal }];
    case 'signboard': return [{ module: pick(rand, theme.signs), paint: metal }];
    case 'bench': return [theme.bench === 'benchWood'
      ? { module: 'benchWood', yaw: 0 } : { module: theme.bench, paint: metal }];
    case 'vendingmachine': return [{ module: 'vending', paint: color(pick(rand, ['#b3241f', '#dedad0', '#274f8a', '#1f6b57'])) }];
    case 'drumgroup': return ([[-0.5, 0], [0.5, 0], [0, 0.6]] as const).map(([x, z], box): Part => ({
      module: rand() < theme.barrels ? 'wineBarrel' : 'drum', at: [x, 0, z], yaw: rand() * 6, paint: color(pick(rand, theme.drums)), box,
    }));
    case 'pallet': return [{ module: 'pallet' }, ...(rand() < 0.35 ? [{ module: 'pallet', at: [0.03, 0.15, 0.02] as const, yaw: 0.06 }] : [])];
    case 'torii': return [
      { module: 'toriiLeft', at: [-1.5, 0, 0], paint: color(theme.torii), box: 0 },
      { module: 'toriiRight', at: [1.5, 0, 0], paint: color(theme.torii), box: 1 },
      { module: 'toriiBeam', paint: color(theme.torii), box: 2 },
    ];
    case 'stonelantern': return [{ module: 'stoneLantern', shade: theme.rock }];
    case 'well': return [{ module: 'well', box: 0 }, { module: 'wellRoof', box: 1 }];
    case 'pier': return [{ module: 'pier' }];
    case 'utilitypole': return [{ module: 'utilityPole', paint: color('#8d9490') }];
    case 'rubble': return [{ module: theme.rubble, yaw: Math.floor(rand() * 4) * Math.PI / 2 }];
    case 'gasbottlegroup': return ([[-0.4, 0], [0.4, 0], [0, 0.4]] as const).map(([x, z], box): Part => ({
      module: 'gasBottle', at: [x, 0, z], yaw: rand() * 6, paint: color(pick(rand, ['#6f7a74', '#a33a2b', '#5a7f8f', '#c4bfae'])), box,
    }));
    case 'supplycrate': {
      const layer = (): string => pick(rand, theme.crates);
      return [
        { module: layer(), size: [1, 0.8, 1], yaw: 0, paint, box: 0 },
        { module: layer(), at: [0.1, 0.8, 0.1], size: [0.98, 0.78, 0.98], yaw: (rand() - 0.5) * 0.16, paint, box: 1 },
      ];
    }
  }
}

/** 1つの配置を、当たり判定の箱の上に組む */
export function placeKind(placement: PropPlacement, boxes: readonly BoxSpec[], ctx: KindContext): void {
  const quarter = (Math.round(placement.rotRad / (Math.PI / 2)) * Math.PI) / 2;
  // 当たり判定は90度刻み。見た目だけ回すと弾が抜けるので、丸い物以外はごくわずかにする
  const yaw = LOOSE.has(placement.kind) ? placement.rotRad : quarter + (placement.rotRad - quarter) * 0.12;
  const cos = Math.cos(quarter);
  const sin = Math.sin(quarter);
  for (const part of partsOf(placement.kind, ctx)) {
    const [x, y, z] = part.at ?? [0, 0, 0];
    const { at: _at, box, ...rest } = part;
    ctx.batch.add({
      ...rest,
      x: placement.cx + x * cos + z * sin,
      y,
      z: placement.cz - x * sin + z * cos,
      yaw: (part.yaw ?? 0) + (box === undefined || boxes.length === 1 ? yaw : quarter),
      owner: ctx.ownerOf(boxes[box ?? 0]),
    });
  }
}
