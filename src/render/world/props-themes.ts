import type { RecipeName } from './props-cover';
import type { PropWeather } from './props-material';

/** 地面に生える草。色と密度(1平方mあたりの株)、生える範囲の割合 */
export interface GrassTheme {
  readonly tile: 'grass' | 'dry' | 'reed' | 'fern' | 'rice';
  readonly tint: string;
  readonly density: number;
  /** 0 で壁ぎわだけ、1 で開けた所にも生える */
  readonly spread: number;
  readonly height: number;
}

/** 路面と壁に付く跡の量。1 が標準 */
export interface DecalTheme {
  readonly crack: number;
  readonly oil: number;
  readonly puddle: number;
  readonly leaves: number;
  readonly litter: number;
  readonly drain: number;
  readonly graffiti: number;
  readonly poster: number;
  readonly marking: number;
  readonly scorch: number;
  readonly drift: number;
}

export interface PropTheme {
  readonly weather: PropWeather;
  readonly metal: string;
  readonly paints: readonly string[];
  readonly containers: readonly string[];
  readonly cars: readonly string[];
  readonly drums: readonly string[];
  readonly tarps: readonly string[];
  readonly crates: readonly string[];
  /** ドラム缶の代わりに木の樽を置く割合 */
  readonly barrels: number;
  /** 放置車に布をかぶせる割合 */
  readonly covered: number;
  readonly military: boolean;
  readonly tank: string;
  readonly torii: string;
  readonly rock: number;
  readonly rockSwap?: Readonly<Record<string, string>>;
  readonly leaf?: string;
  /** 立木を竹の束に替える割合 */
  readonly bamboo?: number;
  readonly hedge: string;
  readonly barrier: string;
  readonly barrierSwap?: Readonly<Record<string, string>>;
  readonly fence: string;
  readonly light: string;
  readonly signs: readonly string[];
  readonly bench: string;
  readonly rubble: string;
  readonly plinth: string;
  readonly tower: string;
  readonly huts: readonly string[];
  readonly plants: readonly string[];
  readonly conifer: readonly string[];
  readonly broadleaf: readonly string[];
  readonly low: readonly RecipeName[];
  readonly mid: readonly RecipeName[];
  readonly tall: readonly RecipeName[];
  /** 遮蔽物の脇に置く小さい物 */
  readonly clutter: readonly string[];
  /** 開けた地面に散らす物 */
  readonly strewn: readonly string[];
  /** 背の高い遮蔽物の軒に下げる物 */
  readonly hang?: string;
  /** 遮蔽物の脇に立てる幟 */
  readonly flags?: readonly string[];
  readonly grass: GrassTheme | null;
  readonly decals: DecalTheme;
}

const DECALS: DecalTheme = {
  crack: 1, oil: 1, puddle: 0.3, leaves: 0, litter: 1, drain: 1, graffiti: 0.4, poster: 1, marking: 0.6, scorch: 0.5, drift: 0,
};
const DRY: PropWeather = { top: '#8b7f6c', topAmount: 0.25, wet: 0, glow: 0.35 };

const BASE: PropTheme = {
  weather: DRY,
  metal: '#4a5054',
  paints: ['#5f6b58', '#7b3d2c', '#3f5a6b', '#8a7a55'],
  containers: ['#7c3b2a', '#33566b', '#5d6a4c', '#8f8a7c', '#a8752b'],
  cars: ['#6d7376', '#7a3a30', '#3f4f5c', '#a39c8c', '#5b6a56'],
  drums: ['#2f5873', '#8c3c2a', '#9c8f70', '#50613f'],
  tarps: ['#5d6650', '#6d6250', '#3f5263'],
  crates: ['crateA', 'crateB', 'crateC'],
  barrels: 0,
  covered: 0.2,
  military: false,
  tank: '#5f6550',
  torii: '#a5382a',
  rock: 1,
  hedge: '#8b9a62',
  barrier: 'jersey',
  fence: 'fenceSteel',
  light: 'streetlight',
  signs: ['signRoad', 'signDepot'],
  bench: 'benchIron',
  rubble: 'rubbleA',
  plinth: 'plinthRuin',
  tower: 'blockRuin',
  huts: ['hutRuin'],
  plants: ['bushA', 'bushB', 'grassTuft'],
  conifer: ['pineA', 'pineB'],
  broadleaf: ['broadA', 'broadB'],
  low: ['crates', 'cartons', 'skipRock', 'dock', 'tarps', 'lumber', 'pipes'],
  mid: ['containers', 'crates', 'tarps', 'tanks', 'shed'],
  tall: ['containers', 'shed'],
  clutter: ['tyre', 'jerry', 'plasticCrate', 'trashBag', 'cone', 'bucket', 'toolbox', 'cement', 'spool'],
  strewn: ['paper', 'can', 'brickBit', 'plankBit', 'cable', 'bottle'],
  grass: null,
  decals: DECALS,
};

const HARBOR: Partial<PropTheme> = {
  clutter: ['ropeCoil', 'netPile', 'lifebuoy', 'bollard', 'plasticCrate', 'tyre', 'jerry', 'cone', 'trashCan'],
  low: ['crates', 'tarps', 'dock', 'jerseys', 'pipes', 'cartons', 'girders'],
  mid: ['containers', 'containers', 'crates', 'tarps', 'tanks'],
  tall: ['containers', 'containers', 'shed'],
};
const MILITARY: Partial<PropTheme> = {
  military: true,
  metal: '#52584e',
  paints: ['#5b6448', '#6c6a4e', '#4b5348'],
  containers: ['#5a6346', '#6f6a50', '#4c5a5c'],
  cars: ['#59614a', '#6a654c', '#4a5147'],
  drums: ['#56603f', '#6b6449', '#7a3d2c'],
  tarps: ['#5f6549', '#6d6649', '#4f5a48'],
  covered: 0,
  clutter: ['milCrate', 'jerry', 'sandbag', 'toolbox', 'cone', 'generator', 'propane', 'tyre', 'extinguisher'],
  low: ['hesco', 'jerseys', 'tarps', 'crates', 'blocks', 'hesco'],
  mid: ['hesco', 'tent', 'containers', 'crates', 'tarps'],
  tall: ['containers', 'hesco', 'shed'],
};
const JAPAN: Partial<PropTheme> = {
  metal: '#3d3a36',
  paints: ['#6b4a36', '#4f5a55', '#7a3a2c'],
  cars: ['#8f9391', '#5b6468', '#6f2f2a', '#c2bfb4'],
  crates: ['crateB', 'crateA', 'straw'],
  barrels: 0.6,
  barrier: 'wallStone',
  fence: 'fenceBamboo',
  light: 'lightOld',
  signs: ['signOnsen', 'signShop'],
  bench: 'benchStone',
  rubble: 'rubbleB',
  plinth: 'plinthStone',
  tower: 'blockStone',
  huts: ['hutJapan'],
  plants: ['bushA', 'fern', 'azalea', 'grassTuft'],
  conifer: ['pineA', 'pineB'],
  broadleaf: ['broadB', 'mapleA'],
  low: ['planter', 'plinth', 'deck', 'lumber', 'barrels', 'stones', 'logs'],
  mid: ['hut', 'stones', 'crates', 'wall', 'planterWood'],
  tall: ['hut', 'tower'],
  clutter: ['bucket', 'tub', 'potClay', 'basket', 'vase', 'lampSmall', 'wineBarrel', 'catStatue', 'straw', 'stump'],
  strewn: ['leafPile', 'plankBit'],
};
const STONE: Partial<PropTheme> = {
  metal: '#3a3d3f',
  paints: ['#6a5138', '#4b5f5a', '#70402f'],
  barrels: 0.7,
  covered: 0.5,
  barrier: 'wallStone',
  fence: 'fenceRail',
  light: 'lightOld',
  signs: ['signRoad'],
  bench: 'benchWood',
  rubble: 'rubbleA',
  plinth: 'plinthStone',
  tower: 'blockStone',
  huts: ['hutStone'],
  plants: ['bushA', 'bushB', 'flowers', 'grassTuft'],
  conifer: ['firA', 'firB'],
  low: ['plinth', 'planter', 'stones', 'barrels', 'crates', 'wall', 'lumber'],
  mid: ['hut', 'stones', 'wall', 'crates', 'planter'],
  tall: ['hut', 'tower'],
  clutter: ['wineBarrel', 'bucket', 'potClay', 'basket', 'crateHero', 'vase', 'andon', 'stump', 'sandbag'],
  strewn: ['leafPile', 'plankBit', 'brickBit'],
};
const DESERT: Partial<PropTheme> = {
  weather: { top: '#c79f6c', topAmount: 0.45, wet: 0, glow: 0.35 },
  metal: '#5a4a3a',
  paints: ['#8a5a38', '#3c6a70', '#9a3f2c', '#a8834f'],
  containers: ['#8a5436', '#40656a', '#a08a5e'],
  cars: ['#a8936c', '#8c7a5c', '#6d5b48'],
  tarps: ['#a88a5c', '#8c3f2e', '#3a6a70', '#b9a070'],
  barrels: 0.5,
  covered: 0.5,
  rock: 1.05,
  rockSwap: { rock: 'sandstone' },
  barrier: 'wallSand',
  fence: 'fenceWood',
  light: 'lightOld',
  signs: ['signRoad'],
  bench: 'benchStone',
  rubble: 'rubbleC',
  plinth: 'plinthSand',
  tower: 'blockSand',
  huts: ['hutSand'],
  plants: ['dryBush', 'grassTuft'],
  conifer: ['palmA', 'palmB'],
  broadleaf: ['palmA', 'palmB'],
  low: ['plinth', 'sandstones', 'crates', 'tarps', 'sacks', 'wall', 'deck'],
  mid: ['hut', 'sandstones', 'crates', 'tarps', 'wall'],
  tall: ['hut', 'tower'],
  clutter: ['potClay', 'vase', 'basket', 'bucket', 'cement', 'stump', 'crateHero', 'wineBarrel'],
  strewn: ['plankBit', 'brickBit'],
  decals: { ...DECALS, drift: 2, oil: 0.2, drain: 0.1, graffiti: 0, marking: 0, litter: 0.3, poster: 0.3 },
};
const RUIN: Partial<PropTheme> = {
  weather: { top: '#4a5430', topAmount: 0.42, wet: 0.15, glow: 0.4 },
  paints: ['#56624f', '#6c4434', '#4b5c62'],
  cars: ['#6b6a5f', '#5f4338', '#4d5a58', '#857f6c'],
  covered: 0.1,
  rubble: 'rubbleA',
  low: ['hesco', 'plinth', 'blocks', 'skipRock', 'jerseys', 'planter', 'bricks'],
  mid: ['hesco', 'containers', 'wall', 'crates', 'planter', 'hut'],
  tall: ['tower', 'containers', 'hut'],
  clutter: ['tyre', 'trashBag', 'trashCan', 'bucket', 'cement', 'plasticCrate', 'suitcase', 'stump', 'sandbag'],
  strewn: ['leafPile', 'paper', 'brickBit', 'can', 'plankBit', 'cable'],
  decals: { ...DECALS, crack: 2, leaves: 1.6, graffiti: 1, litter: 1.4, scorch: 1 },
};
const INFERNAL: Partial<PropTheme> = {
  weather: { top: '#4b4340', topAmount: 0.5, wet: 0, glow: 1 },
  metal: '#3a3331',
  paints: ['#5a3a30', '#4a4444', '#6e4a2c'],
  rock: 0.34,
  barrier: 'block',
  fence: 'fenceSteel',
  light: 'lightOld',
  signs: ['signDepot'],
  rubble: 'rubbleB',
  plinth: 'plinthStone',
  tower: 'blockStone',
  huts: ['hutStone'],
  plants: ['deadBush'],
  low: ['stones', 'plinth', 'coal', 'boulders', 'crates', 'wall'],
  mid: ['stones', 'boulders', 'wall', 'tanks', 'hut'],
  tall: ['tower', 'boulders', 'hut'],
  clutter: ['brazier', 'drum', 'stump', 'sandbag', 'bucket', 'toolbox', 'propane'],
  strewn: ['brickBit', 'plankBit', 'cable'],
  decals: { ...DECALS, scorch: 3, crack: 1.6, puddle: 0, poster: 0, marking: 0, graffiti: 0, drift: 1 },
};

const GRASS = (tint: string, density = 1, spread = 0.5, height = 0.42, tile: GrassTheme['tile'] = 'grass'): GrassTheme =>
  ({ tile, tint, density, spread, height });

/** 完成予想図から読み取った、その場所らしい小物の組み合わせ */
const STAGES: Readonly<Record<string, Partial<PropTheme>>> = {
  kunren: {
    ...MILITARY, tank: '#7b7152', cars: ['#857a58', '#6f6a4c'], tarps: ['#7c7552', '#6b6a48'],
    weather: { top: '#b29c76', topAmount: 0.4, wet: 0, glow: 0.3 }, plants: ['dryBush', 'grassTuft'],
    low: ['hesco', 'jerseys', 'tarps', 'crates', 'sacks', 'hesco'], clutter: ['milCrate', 'jerry', 'sandbag', 'propane', 'cone', 'generator', 'bollard'],
    grass: GRASS('#b9a873', 0.5, 0.35, 0.3, 'dry'), decals: { ...DECALS, drift: 1.4, marking: 1, graffiti: 0 },
  },
  souko: {
    ...HARBOR, crates: ['crateA', 'crateB', 'carton'],
    low: ['cartons', 'crates', 'jerseys', 'dock', 'lumber', 'sacks', 'pipes'], mid: ['containers', 'rack', 'crates', 'containers', 'tarps'], tall: ['containers', 'rack', 'shed'],
    clutter: ['pallet', 'cone', 'tyre', 'bollard', 'plasticCrate', 'cement', 'trashBag', 'spool'], signs: ['signDepot', 'signRoad'],
    decals: { ...DECALS, oil: 1.6, marking: 1.6, puddle: 0.5 },
    weather: { top: '#8b7a62', topAmount: 0.2, wet: 0.05, glow: 0.5 }, grass: GRASS('#8f8a5c', 0.35, 0.05, 0.3, 'dry'),
  },
  nakaniwa: {
    ...STONE, hedge: '#7d8f4e', rock: 0.95, plinth: 'plinthSand', tower: 'blockSand', barrier: 'wallSand', fence: 'fenceRail',
    plants: ['bushA', 'bushB', 'flowers', 'azalea', 'fern'], bench: 'benchStone', conifer: ['pineA', 'pineB'],
    low: ['planter', 'planter', 'plinth', 'wall', 'planterPaint', 'sandstones'], mid: ['planter', 'wall', 'hut', 'sandstones'], tall: ['tower', 'hut'],
    paints: ['#9a4f33', '#8a3f2c', '#57664a'], huts: ['hutSand'],
    clutter: ['potClay', 'potPlant', 'vase', 'bucket', 'basket', 'lampSmall'], strewn: ['leafPile'],
    grass: GRASS('#93a35a', 1, 0.45, 0.34), decals: { ...DECALS, leaves: 1, oil: 0.1, graffiti: 0, marking: 0 },
  },
  kairou: {
    ...DESERT, clutter: ['potClay', 'vase', 'basket', 'bucket', 'potPalm', 'crateHero', 'cement'],
    low: ['crates', 'sandstones', 'plinth', 'tarps', 'sacks', 'barrels'], grass: GRASS('#b59a62', 0.35, 0.15, 0.32, 'dry'),
  },
  kouwan: {
    ...HARBOR, paints: ['#5a6a70', '#8a4636', '#6f6a58'], weather: { top: '#7d8488', topAmount: 0.1, wet: 0.65, glow: 0.6 },
    containers: ['#50636e', '#7c3b2c', '#8c8f8d', '#3f5a52', '#a0762f'], metal: '#566067',
    low: ['jerseys', 'tarps', 'crates', 'dock', 'girders', 'pipes', 'tanks'],
    decals: { ...DECALS, puddle: 2.2, oil: 1.4, marking: 1.4 }, military: true, tank: '#5f6a6e', cars: ['#5c676b', '#737a78', '#7f3e31'],
  },
  takadai: {
    ...STONE, rock: 0.64, rockSwap: { rock: 'sandstone' }, grass: GRASS('#7f8452', 0.8, 0.3, 0.36), plants: ['bushA', 'fern', 'grassTuft'],
    weather: { top: '#4f5336', topAmount: 0.3, wet: 0.3, glow: 0.45 }, clutter: ['wineBarrel', 'crateHero', 'bucket', 'basket', 'andon', 'netPile', 'ropeCoil', 'lifebuoy'],
    decals: { ...DECALS, puddle: 0.9, oil: 0.1, graffiti: 0, marking: 0, leaves: 0.5 },
  },
  sakyuu: {
    ...DESERT, tarps: ['#a8462f', '#b9a070', '#386a74', '#c0a065'],
    low: ['tarps', 'sandstones', 'plinth', 'crates', 'sacks', 'wall'], grass: GRASS('#bd9c60', 0.25, 0.1, 0.36, 'dry'), decals: { ...DECALS, drift: 3.2, crack: 0.4, oil: 0, drain: 0, graffiti: 0, marking: 0, litter: 0.2, poster: 0 },
  },
  setsugen: {
    ...STONE, rock: 0.95, weather: { top: '#e3ebf3', topAmount: 0.92, wet: 0, glow: 1 }, leaf: '#b9c4b8',
    low: ['crates', 'lumber', 'stones', 'plinth', 'logs', 'barrels'], mid: ['hut', 'stones', 'crates', 'wall', 'logs'], tall: ['hut', 'tower'],
    plants: ['deadBush', 'bushB'], conifer: ['firA', 'firB'], strewn: [], clutter: ['wineBarrel', 'crateHero', 'bucket', 'andon', 'stump', 'sandbag', 'jerry'],
    decals: { ...DECALS, drift: 2.6, oil: 0, litter: 0, drain: 0, graffiti: 0, marking: 0, crack: 0.3, poster: 0.5 },
  },
  koushou: {
    plinth: 'plinthBrick', tower: 'blockBrick', huts: ['hutBrick'], rubble: 'rubbleB', metal: '#4b4440', barrier: 'jersey',
    paints: ['#6b4a38', '#58564f', '#7c5a2c'], containers: ['#6b3a2a', '#54524c', '#7c5f34'], drums: ['#7c3a28', '#3c4f58', '#8a7a4c'],
    weather: { top: '#453d36', topAmount: 0.4, wet: 0.25, glow: 0.9 },
    low: ['coal', 'girders', 'pipes', 'ibc', 'skipRock', 'dock', 'bricks'], mid: ['tanks', 'containers', 'coal', 'ibc', 'girders', 'shed'], tall: ['containers', 'tower', 'shed'],
    clutter: ['drum', 'tyre', 'propane', 'toolbox', 'jerry', 'bollard', 'trashCan', 'cone', 'generator'], strewn: ['brickBit', 'cable', 'can', 'plankBit'],
    decals: { ...DECALS, oil: 2.6, puddle: 1.2, scorch: 1.4, marking: 1 },
  },
  yoichi: {
    ...JAPAN, weather: { top: '#39352f', topAmount: 0.08, wet: 0.75, glow: 1 }, hang: 'chochinRed', flags: ['noboriA', 'noboriB', 'noboriC'],
    crates: ['crateA', 'crateB', 'carton'], barrier: 'jersey', fence: 'fenceSteel', signs: ['signShop', 'signShop', 'signOnsen'], bench: 'benchWood', tarps: ['#3b566b', '#4f5a4a', '#7a3a2e'],
    low: ['crates', 'tarps', 'cartons', 'cartons', 'deck', 'barrels'], mid: ['stalls', 'stalls', 'hut', 'crates', 'tarps'], tall: ['hut', 'shed', 'stalls'],
    clutter: ['plasticCrate', 'basket', 'wineBarrel', 'trashBag', 'bucket', 'straw', 'propane', 'stool', 'lampSmall'], strewn: ['paper', 'can', 'bottle', 'cable'],
    decals: { ...DECALS, puddle: 2.4, litter: 1.6, poster: 2, graffiti: 0.3, drain: 1.6, marking: 1 },
  },
  okujou: {
    metal: '#6d747a', paints: ['#8b9399', '#b9b2a2', '#6f7d84'], huts: ['hutRuin'], plinth: 'plinthRuin', barrier: 'planterWood', fence: 'fenceSteel', bench: 'benchWood', hedge: '#94a562',
    low: ['planterWood', 'hvac', 'deck', 'planter', 'planterWood'], mid: ['hvac', 'planterWood', 'shed', 'cold'], tall: ['shed', 'containers'],
    plants: ['azalea', 'bushA', 'grassTuft', 'flowers'], clutter: ['potPlant', 'potClay', 'aircon', 'plasticCrate', 'bucket', 'lampSmall'], strewn: ['leafPile'],
    grass: GRASS('#9cab63', 1, 0.4, 0.26), decals: { ...DECALS, leaves: 0.6, oil: 0.2, marking: 0.3 },
  },
  saisekiba: {
    rock: 1.1, plinth: 'plinthRuin', tower: 'blockRuin', rubble: 'rubbleC', metal: '#6a6558', cars: ['#b78a26', '#8d8878', '#6d6a5e'], paints: ['#b0842a', '#7d7868', '#8a4a30'],
    weather: { top: '#b3a88f', topAmount: 0.38, wet: 0.05, glow: 0.3 },
    low: ['stones', 'stones', 'skipRock', 'girders', 'dock', 'boulders', 'pipes'], mid: ['stones', 'stones', 'containers', 'coal', 'boulders'], tall: ['stones', 'containers', 'boulders'],
    clutter: ['drum', 'tyre', 'cone', 'jerry', 'toolbox', 'bucket', 'generator', 'cable'], strewn: ['brickBit', 'plankBit', 'cable'],
    grass: GRASS('#a39a6a', 0.3, 0.15, 0.28, 'dry'), decals: { ...DECALS, drift: 1, puddle: 0.8, marking: 0.3 },
  },
  chikurin: {
    ...JAPAN, weather: { top: '#4f5c2c', topAmount: 0.5, wet: 0.2, glow: 0.4 }, bamboo: 0.8, broadleaf: ['mapleA', 'broadB'], conifer: ['pineA', 'pineB'], leaf: undefined,
    low: ['stones', 'planterWood', 'deck', 'barrels', 'plinth', 'logs'], clutter: ['vase', 'potClay', 'bucket', 'wineBarrel', 'straw', 'lampSmall', 'stump', 'basket'],
    grass: GRASS('#74853f', 1.5, 1.05, 0.44), decals: { ...DECALS, leaves: 3.2, oil: 0, graffiti: 0, marking: 0, litter: 0, crack: 0.6, drain: 0.3 },
  },
  tanada: {
    ...JAPAN, weather: { top: '#566331', topAmount: 0.5, wet: 0.3, glow: 0.7 }, flags: ['noboriC', 'noboriD'],
    low: ['stones', 'deck', 'planterWood', 'barrels', 'logs', 'straw'], clutter: ['straw', 'straw', 'bucket', 'basket', 'wineBarrel', 'tub', 'stump', 'lampSmall'],
    grass: GRASS('#485238', 1.5, 0.85, 0.6, 'rice'), decals: { ...DECALS, puddle: 1.2, leaves: 1, oil: 0, graffiti: 0, marking: 0, litter: 0, drain: 0.3 },
  },
  misaki: {
    ...STONE, rock: 0.9, weather: { top: '#5b6468', topAmount: 0.15, wet: 0.7, glow: 0.9 }, hang: 'banner', paints: ['#2f5a78', '#5a4a3c', '#58666a'], tarps: ['#3a5a72', '#566066'],
    low: ['stones', 'crates', 'tarps', 'plinth', 'barrels', 'wall'], clutter: ['ropeCoil', 'netPile', 'lifebuoy', 'crateHero', 'wineBarrel', 'andon', 'bucket', 'bollard'],
    grass: GRASS('#7d8a5c', 0.6, 0.25, 0.34), decals: { ...DECALS, puddle: 2.2, oil: 0, graffiti: 0, marking: 0, leaves: 0.3 },
  },
  haieki: {
    plinth: 'plinthBrick', tower: 'blockBrick', huts: ['hutBrick'], rubble: 'rubbleB', barrier: 'wallBrick', metal: '#3d4145', light: 'lightOld', bench: 'benchWood', rock: 0.85,
    paints: ['#4f4a44', '#5f3a2e', '#3f4c55'], containers: ['#5f372a', '#3c4a52', '#5a5648'], cars: ['#4d555c', '#5f3c33', '#6d6d68'],
    weather: { top: '#4f5148', topAmount: 0.25, wet: 0.25, glow: 0.9 },
    low: ['bricks', 'tarps', 'coal', 'lumber', 'crates', 'wall', 'sacks'], mid: ['containers', 'coal', 'tarps', 'hut', 'wall'], tall: ['hut', 'tower', 'containers'],
    clutter: ['drum', 'suitcase', 'andon', 'trashCan', 'tyre', 'bucket', 'crateHero', 'spool'], strewn: ['paper', 'brickBit', 'leafPile', 'plankBit', 'can'],
    grass: GRASS('#7e7f58', 0.9, 0.3, 0.45, 'dry'), decals: { ...DECALS, crack: 1.4, litter: 1.4, poster: 1.6, leaves: 0.8, puddle: 0.7 },
  },
  kyokoku: {
    ...DESERT, rock: 0.95, weather: { top: '#b06f48', topAmount: 0.4, wet: 0, glow: 0.7 }, hang: undefined,
    low: ['boulders', 'sandstones', 'plinth', 'wall', 'crates', 'barrels'], mid: ['boulders', 'sandstones', 'wall', 'hut'], tall: ['boulders', 'tower', 'hut'],
    clutter: ['andon', 'potClay', 'crateHero', 'wineBarrel', 'bucket', 'stump', 'basket'], plants: ['dryBush', 'grassTuft'], broadleaf: ['broadA', 'mapleA'], conifer: ['pineA', 'pineB'], leaf: '#c6b28a',
    grass: GRASS('#a98a4f', 0.5, 0.2, 0.34, 'dry'), decals: { ...DECALS, drift: 1.2, crack: 0.6, oil: 0, drain: 0, graffiti: 0, marking: 0, litter: 0.3, poster: 0.3, puddle: 0 },
  },
  kohan: {
    ...STONE, rock: 0.82, hedge: '#a8783c', weather: { top: '#b4b9be', topAmount: 0.12, wet: 0.15, glow: 0.7 }, broadleaf: ['mapleA', 'mapleB', 'broadA'],
    plants: ['azalea', 'bushA', 'flowers', 'grassTuft'], low: ['planter', 'planter', 'plinth', 'deck', 'wall', 'stones'], mid: ['planter', 'hut', 'wall', 'stones'],
    clutter: ['potPlant', 'potClay', 'basket', 'bucket', 'andon', 'ropeCoil', 'lifebuoy'], grass: GRASS('#a8984f', 1.5, 0.72, 0.42),
    decals: { ...DECALS, leaves: 2, puddle: 0.7, oil: 0, graffiti: 0, marking: 0 },
  },
  kuko: {
    metal: '#7b8388', paints: ['#8a9399', '#c5922a', '#38586c', '#a8adae'], containers: ['#8d979c', '#35586c', '#b4b6b2'], cars: ['#c9ccc9', '#c39328', '#5d6a72'], covered: 0,
    weather: { top: '#8d9296', topAmount: 0.06, wet: 0.5, glow: 0.5 }, plinth: 'plinthRuin', bench: 'benchIron', hedge: '#8ea05c',
    low: ['uld', 'uld', 'jerseys', 'planter', 'dock', 'cartons'], mid: ['uld', 'containers', 'hvac', 'tanks', 'planter'], tall: ['containers', 'shed'],
    clutter: ['cone', 'suitcase', 'suitcase', 'luggageCart', 'plasticCrate', 'extinguisher', 'trashCan', 'cone'], strewn: ['paper', 'can'],
    grass: GRASS('#9aa66a', 1, 0.42, 0.3), decals: { ...DECALS, puddle: 1.8, marking: 2.2, oil: 1.2, graffiti: 0 },
  },
  onsengai: {
    ...JAPAN, weather: { top: '#5a5f52', topAmount: 0.3, wet: 0.45, glow: 1 }, hang: 'chochinWhite', flags: ['noboriD', 'noboriC'], huts: ['hutJapan', 'hutOnsen'], signs: ['signOnsen'],
    low: ['stones', 'deck', 'barrels', 'plinth', 'planterWood', 'logs', 'pipes'], mid: ['hut', 'stalls', 'stones', 'wall', 'crates'], tall: ['hut', 'hut', 'tower'],
    clutter: ['tub', 'bucket', 'tub', 'lampSmall', 'trough', 'wineBarrel', 'basket', 'catStatue', 'potClay', 'vase'],
    grass: GRASS('#7f8a58', 0.5, 0.12, 0.3), decals: { ...DECALS, puddle: 1.6, oil: 0, graffiti: 0, marking: 0, leaves: 0.8, drain: 1.8, poster: 1.4 },
  },
  renshujo: {
    ...MILITARY, conifer: ['firA', 'firB'], weather: { top: '#9aa0a2', topAmount: 0.15, wet: 0.2, glow: 0.5 }, grass: GRASS('#8b9162', 0.6, 0.25, 0.3), decals: { ...DECALS, marking: 1.8, puddle: 0.8, graffiti: 0 },
  },
  z01: {
    ...RUIN, leaf: '#a9bd78', military: true, hedge: '#7f9450', tank: '#55604a', fence: 'fenceSteel', plants: ['bushA', 'fern', 'bushB', 'grassTuft'],
    low: ['hesco', 'planter', 'blocks', 'hesco', 'skipSoil', 'plinth'], grass: GRASS('#869a4c', 1.8, 0.9, 0.55),
  },
  z02: {
    ...RUIN, plinth: 'plinthBrick', tower: 'blockBrick', huts: ['hutBrick'], rubble: 'rubbleB', barrier: 'wallBrick', weather: { top: '#7d6a58', topAmount: 0.3, wet: 0, glow: 0.8 },
    low: ['bricks', 'crates', 'plinth', 'wall', 'skipRock', 'lumber'], mid: ['wall', 'crates', 'bricks', 'hut', 'containers'], tall: ['tower', 'hut'], paints: ['#9a3424', '#6b4a36', '#7a6a50'],
    grass: GRASS('#9a8a58', 0.5, 0.2, 0.36, 'dry'), decals: { ...DECALS, crack: 2, scorch: 2, graffiti: 1, poster: 1.4, leaves: 0.3 },
  },
  z03: {
    ...RUIN, ...HARBOR, weather: { top: '#565c52', topAmount: 0.2, wet: 0.7, glow: 0.7 }, tarps: ['#8a8068', '#5b6a66', '#6f7a6a'], paints: ['#5b6a6c', '#7c4634', '#6b6a58'],
    low: ['tarps', 'crates', 'logs', 'dock', 'blocks', 'pipes'], clutter: ['netPile', 'ropeCoil', 'mooring', 'lifebuoy', 'bollard', 'plasticCrate', 'tyre', 'bucket'],
    grass: GRASS('#7f8a66', 1, 0.4, 0.5, 'reed'), decals: { ...DECALS, puddle: 2.4, crack: 1.6, litter: 1.2, graffiti: 0.6 },
  },
  z04: {
    ...STONE, rock: 0.72, covered: 0.6, weather: { top: '#4a4e40', topAmount: 0.25, wet: 0.75, glow: 1 }, clutter: ['andon', 'wineBarrel', 'crateHero', 'bucket', 'andon', 'sandbag', 'stump'],
    grass: GRASS('#6f7850', 0.7, 0.25, 0.38), decals: { ...DECALS, puddle: 2.4, leaves: 1, oil: 0, graffiti: 0, marking: 0 },
  },
  z05: { ...INFERNAL, low: ['boulders', 'coal', 'stones', 'girders', 'plinth', 'coal'], mid: ['boulders', 'tanks', 'stones', 'coal'], clutter: ['andon', 'brazier', 'drum', 'toolbox', 'propane', 'bucket', 'sandbag'] },
  z06: {
    metal: '#6a747b', paints: ['#aeb7bc', '#8f9ba2', '#7d2f2a', '#c2c6c4'], containers: ['#b7bfc2', '#6f8490', '#9fa9ad'], cars: ['#b9bfc0', '#6b767c', '#5d3a34'], weather: { top: '#dde6ee', topAmount: 0.72, wet: 0.2, glow: 0.8 },
    low: ['cartons', 'jerseys', 'cold', 'dock', 'hvac', 'crates'], mid: ['cold', 'containers', 'hvac', 'cold', 'rack'], tall: ['containers', 'shed', 'rack'], plants: ['deadBush'], conifer: ['firA', 'firB'],
    clutter: ['plasticCrate', 'plasticCrate', 'pallet', 'trashCan', 'cone', 'aircon', 'bucket', 'propane'], strewn: ['paper', 'plankBit'], leaf: '#b9c4b8',
    decals: { ...DECALS, drift: 2, puddle: 0.8, marking: 1 },
  },
  z07: {
    ...MILITARY, hedge: '#7f8d56', weather: { top: '#565b46', topAmount: 0.25, wet: 0.55, glow: 0.8 }, low: ['jerseys', 'hesco', 'tarps', 'crates', 'jerseys', 'planter'], mid: ['tent', 'tent', 'containers', 'hesco', 'hut'],
    clutter: ['propane', 'milCrate', 'generator', 'suitcase', 'trashBag', 'sandbag', 'cone', 'jerry', 'extinguisher'], strewn: ['paper', 'can', 'leafPile', 'bottle', 'cable'],
    grass: GRASS('#7d8a54', 1.5, 0.7, 0.46), decals: { ...DECALS, puddle: 1.8, litter: 2, poster: 1.6, graffiti: 0.8, leaves: 1, marking: 1.4 },
  },
  z08: {
    ...RUIN, rock: 0.7, plinth: 'plinthStone', tower: 'blockStone', huts: ['hutStone', 'hutBrick'], light: 'lightOld', weather: { top: '#4d483f', topAmount: 0.3, wet: 0.45, glow: 1 }, hang: 'chochinWhite', tarps: ['#3b7a80', '#8a5a34', '#6d6a58'],
    low: ['blocks', 'plinth', 'crates', 'tarps', 'stones', 'pipes'], mid: ['stalls', 'hut', 'stones', 'crates', 'wall'], tall: ['hut', 'tower'],
    clutter: ['andon', 'basket', 'plasticCrate', 'wineBarrel', 'vase', 'bucket', 'trashBag', 'lampSmall'], strewn: ['paper', 'can', 'brickBit', 'bottle'], plants: ['fern', 'deadBush'],
    grass: null, decals: { ...DECALS, puddle: 2, crack: 1.4, leaves: 0, graffiti: 1, poster: 1.4 },
  },
  z09: {
    ...RUIN, paints: ['#a33a2e', '#4f8580', '#b9a070', '#c2b9a6'], containers: ['#a13c30', '#4c827d', '#b49a62'], tarps: ['#a33f34', '#4f8580', '#b8a47c'], cars: ['#a04238', '#5a8d88', '#bda26a'], huts: ['hutPaint'],
    weather: { top: '#6b6057', topAmount: 0.3, wet: 0.35, glow: 0.7 }, flags: undefined, signs: ['signShop', 'signRoad'], light: 'lightOld', bench: 'benchWood', rubble: 'rubbleB',
    low: ['deck', 'planterPaint', 'crates', 'tarps', 'blocks', 'deck'], mid: ['booth', 'booth', 'hut', 'crates', 'tarps'], tall: ['booth', 'hut', 'containers'], crates: ['crateC', 'crateA', 'crateC'],
    clutter: ['plasticCrate', 'trashCan', 'suitcase', 'trashBag', 'bucket', 'lifebuoy', 'tyre', 'vase'], grass: GRASS('#8a8a5a', 0.9, 0.35, 0.42, 'dry'),
  },
  z10: { ...INFERNAL, hang: undefined, low: ['stones', 'plinth', 'wall', 'boulders', 'stones'], clutter: ['brazier', 'brazier', 'andon', 'stump', 'sandbag', 'vase'] },
};

const BIOMES: Readonly<Record<string, string>> = {
  urban: 'okujou', industrial: 'souko', desert: 'sakyuu', snow: 'setsugen', neon: 'yoichi', verdant: 'chikurin', harbor: 'kouwan', dusk: 'takadai',
};

export const THEMED_STAGES: readonly string[] = Object.keys(STAGES);

/** 生成ステージは、名前の中の地域から近い面の物を借りる */
export function propThemeFor(stageId: string): PropTheme {
  const own = STAGES[stageId] ?? STAGES[BIOMES[/^gen-([a-z]+)-/.exec(stageId)?.[1] ?? ''] ?? 'souko']!;
  return { ...BASE, ...own };
}
