import type { StageArt, SurfaceId } from './contract';
import { paint, paintOf, resurface, shade, tinted, MeshSink, type Paint } from './architecture-mesh';

export type Style = StageArt['style'];

/** 1区画ぶんの入れ物 */
export interface Cell {
  /** いつも描く骨組み */
  readonly base: MeshSink;
  /** 近い時だけ描く細部 */
  readonly detail: MeshSink;
  readonly glass: MeshSink;
  /** 灯り、看板。発光するので陰を受けない */
  readonly glow: MeshSink;
  /** 葉の絵を抜いて貼る板。つたと場外の木 */
  readonly leaf: MeshSink;
}

export const newCell = (): Cell => ({
  base: new MeshSink(), detail: new MeshSink(), glass: new MeshSink(), glow: new MeshSink(), leaf: new MeshSink(),
});

export interface Paints {
  readonly wall: Paint;
  readonly wallAlt: Paint;
  readonly trim: Paint;
  readonly roof: Paint;
  readonly floor: Paint;
  readonly walk: Paint;
  readonly cover: Paint;
  readonly accent: Paint;
  readonly steel: Paint;
  readonly dark: Paint;
  readonly rust: Paint;
  readonly wood: Paint;
  readonly beam: Paint;
  readonly frame: Paint;
  readonly concrete: Paint;
  readonly stone: Paint;
  readonly cloth: Paint;
  readonly leaf: Paint;
  readonly cap: Paint | null;
  readonly glow: Paint;
  readonly pane: Paint;
  readonly paneLit: Paint;
}

export type WindowKind = 'grid' | 'deep' | 'sash' | 'round' | 'pointed' | 'lattice' | 'slot' | 'timber' | 'broken';
export type Cornice = 'coping' | 'dentil' | 'corbel' | 'eave' | 'crenel' | 'gutter' | 'snow' | 'spike';
export type RoofKind = 'flat' | 'gable' | 'hip' | 'irimoya' | 'barrel' | 'sawtooth' | 'steep' | 'dome';
export type Ground = 'shutter' | 'door' | 'shop' | 'arch' | 'window' | 'vent' | 'blank';

export interface Kit {
  readonly style: Style;
  readonly art: StageArt;
  readonly paints: Paints;
  readonly floorH: number;
  readonly bay: number;
  readonly window: WindowKind;
  readonly windowW: number;
  readonly windowH: number;
  readonly sill: number;
  readonly recess: number;
  readonly plinth: number;
  /** 下の部分だけ材質を替える高さ。0 で無し */
  readonly split: number;
  readonly lower: Paint;
  readonly pilaster: number;
  readonly belt: number;
  readonly cornice: Cornice;
  readonly roofs: readonly RoofKind[];
  readonly ground: readonly Ground[];
  readonly quoins: boolean;
  readonly timber: boolean;
  /** 壁に這う物。0..1 */
  readonly pipes: number;
  readonly ac: number;
  readonly ivy: number;
  readonly signs: number;
  /** 2階から上の張り出しの多さ 0..1 */
  readonly balcony: number;
  /** 階をまたぐ大きなくぼみに窓を縦に並べる柱間の割合 */
  readonly giant: number;
  readonly snow: boolean;
  readonly lit: number;
}

type Shape = Omit<Kit, 'style' | 'art' | 'paints' | 'lower' | 'lit'> & { lowerSlot: 'wall' | 'wallAlt' | 'concrete' | 'stone' | 'wood' };

const SHAPES: Record<Style, Shape> = {
  industrial: {
    floorH: 3.6, bay: 4.4, window: 'grid', windowW: 2.9, windowH: 1.6, sill: 1.3, recess: 0.16,
    plinth: 0.35, split: 1.35, lowerSlot: 'concrete', pilaster: 0.34, belt: 0.16, cornice: 'gutter',
    roofs: ['sawtooth', 'gable', 'barrel'], ground: ['shutter', 'window', 'door', 'vent', 'blank', 'shutter'],
    quoins: false, timber: false, pipes: 0.72, ac: 0.42, ivy: 0, signs: 0.26, balcony: 0.1, giant: 0.75, snow: false,
  },
  concrete: {
    floorH: 3.5, bay: 4.0, window: 'deep', windowW: 2.3, windowH: 1.55, sill: 1.15, recess: 0.34,
    plinth: 0.5, split: 0, lowerSlot: 'concrete', pilaster: 0.5, belt: 0.34, cornice: 'coping',
    roofs: ['flat', 'barrel', 'gable'], ground: ['door', 'window', 'shutter', 'blank', 'vent'],
    quoins: false, timber: false, pipes: 0.48, ac: 0.56, ivy: 0, signs: 0.24, balcony: 0.3, giant: 0.6, snow: false,
  },
  brick: {
    floorH: 3.6, bay: 3.6, window: 'round', windowW: 1.5, windowH: 2.1, sill: 0.95, recess: 0.24,
    plinth: 0.6, split: 0, lowerSlot: 'stone', pilaster: 0.56, belt: 0.24, cornice: 'dentil',
    roofs: ['gable', 'steep', 'sawtooth'], ground: ['arch', 'window', 'door', 'window', 'shutter'],
    quoins: true, timber: false, pipes: 0.62, ac: 0.24, ivy: 0.06, signs: 0.24, balcony: 0.14, giant: 0.7, snow: false,
  },
  european: {
    floorH: 3.7, bay: 3.4, window: 'pointed', windowW: 1.25, windowH: 2.2, sill: 0.95, recess: 0.3,
    plinth: 0.7, split: 0, lowerSlot: 'stone', pilaster: 0.6, belt: 0.22, cornice: 'corbel',
    roofs: ['steep', 'steep', 'hip'], ground: ['arch', 'window', 'door', 'blank', 'window'],
    quoins: true, timber: false, pipes: 0.18, ac: 0, ivy: 0.16, signs: 0.12, balcony: 0.22, giant: 0.35, snow: false,
  },
  japanese: {
    floorH: 3.1, bay: 2.7, window: 'lattice', windowW: 1.9, windowH: 1.35, sill: 0.9, recess: 0.12,
    plinth: 0.45, split: 1.0, lowerSlot: 'wood', pilaster: 0.24, belt: 0.2, cornice: 'eave',
    roofs: ['irimoya', 'irimoya', 'hip'], ground: ['shop', 'window', 'door', 'shop', 'blank'],
    quoins: false, timber: true, pipes: 0.14, ac: 0.14, ivy: 0, signs: 0.3, balcony: 0.38, giant: 0, snow: false,
  },
  desert: {
    floorH: 3.4, bay: 3.9, window: 'slot', windowW: 0.95, windowH: 1.5, sill: 1.25, recess: 0.36,
    plinth: 0.55, split: 0, lowerSlot: 'stone', pilaster: 0.62, belt: 0.18, cornice: 'crenel',
    roofs: ['flat', 'dome', 'flat'], ground: ['arch', 'blank', 'door', 'window', 'blank'],
    quoins: false, timber: false, pipes: 0, ac: 0.1, ivy: 0, signs: 0.16, balcony: 0.16, giant: 0.3, snow: false,
  },
  alpine: {
    floorH: 3.3, bay: 3.2, window: 'timber', windowW: 1.5, windowH: 1.4, sill: 1.0, recess: 0.18,
    plinth: 0.6, split: 3.0, lowerSlot: 'stone', pilaster: 0.3, belt: 0.26, cornice: 'snow',
    roofs: ['gable', 'gable', 'steep'], ground: ['window', 'door', 'window', 'shutter'],
    quoins: false, timber: true, pipes: 0.15, ac: 0.1, ivy: 0, signs: 0.14, balcony: 0.3, giant: 0, snow: true,
  },
  ruin: {
    floorH: 3.5, bay: 3.9, window: 'broken', windowW: 2.0, windowH: 1.75, sill: 0.95, recess: 0.32,
    plinth: 0.5, split: 0, lowerSlot: 'concrete', pilaster: 0.5, belt: 0.28, cornice: 'coping',
    roofs: ['flat', 'gable', 'flat'], ground: ['shutter', 'window', 'door', 'blank', 'shop'],
    quoins: false, timber: false, pipes: 0.66, ac: 0.42, ivy: 0.5, signs: 0.34, balcony: 0.28, giant: 0.45, snow: false,
  },
  infernal: {
    floorH: 3.8, bay: 4.2, window: 'slot', windowW: 0.7, windowH: 2.2, sill: 1.0, recess: 0.42,
    plinth: 0.8, split: 0, lowerSlot: 'stone', pilaster: 0.7, belt: 0.3, cornice: 'spike',
    roofs: ['barrel', 'steep', 'flat'], ground: ['arch', 'blank', 'vent', 'shutter'],
    quoins: true, timber: false, pipes: 0.78, ac: 0, ivy: 0, signs: 0.1, balcony: 0.14, giant: 0.8, snow: false,
  },
};

/**
 * 見切りと付け柱の塗り。壁と同じ石やコンクリートの、少し沈んだ色にする。
 * 美術の trim(錆びた鉄や木)をここに使うと、柱間ごとに枠線を引いたおもちゃの家に見える。
 */
function dressing(art: StageArt, wall: Paint): Paint {
  if (art.style === 'japanese' || art.style === 'alpine') return paintOf(art.trim);
  if (art.wall.surface === 'brick') return tinted(paint('concrete_worn', '#a89c90'), art.wall.tint, 0.35);
  if (art.wall.surface === 'metal_painted') return shade(wall, 0.6);
  if (art.wall.surface === 'rock') return shade(resurface(wall, 'stone_block'), 0.9);
  return shade(wall, 0.8);
}

export function makeKit(art: StageArt, snowy: boolean): Kit {
  const shape = SHAPES[art.style];
  const wall = paintOf(art.wall);
  const wallAlt = paintOf(art.wallAlt);
  const trim = dressing(art, wall);
  const own = paintOf(art.trim);
  const steel = art.trim.surface === 'metal_painted' ? shade(own, 1.25) : paint('metal_plate', '#9a9c9c');
  const dark = paint('metal_painted', '#565c60');
  const wood = paint('wood_plank', art.style === 'japanese' ? '#897a6a' : '#aca195');
  const beam = art.trim.surface === 'wood_beam' ? own : paint('wood_beam', art.style === 'japanese' ? '#7d6a5a' : '#a3968a');
  const concrete = paint('concrete_worn', '#c9c7c2');
  const stone = paint('stone_block', art.style === 'infernal' ? '#77706c' : '#c9c4b9');
  const walkSurface: SurfaceId = art.style === 'japanese' || art.style === 'alpine'
    ? 'wood_plank'
    : art.style === 'european' || art.style === 'desert' || art.style === 'infernal'
      ? 'stone_block'
      : art.style === 'industrial' || art.style === 'ruin'
        ? 'metal_plate'
        : 'concrete';
  const snow = snowy || shape.snow && art.ground.surface === 'snow';
  const paints: Paints = {
    wall,
    wallAlt,
    trim,
    roof: paintOf(art.roof),
    floor: paintOf(art.floorInside),
    walk: paint(walkSurface, walkSurface === 'metal_plate' ? '#8f9190' : '#cfc8bd'),
    cover: paintOf(art.cover),
    accent: paint('metal_painted', art.accent),
    steel,
    dark,
    rust: art.trim.surface === 'metal_rust' ? own : paint('metal_rust', '#c8b4a6'),
    wood,
    beam,
    frame: art.style === 'japanese' || art.style === 'alpine'
      ? shade(beam, 0.75)
      : art.style === 'desert' ? shade(wood, 0.7) : art.style === 'european' ? shade(trim, 0.62) : dark,
    concrete,
    stone,
    cloth: paint('fabric', art.accent),
    leaf: paint('foliage', '#8fa070'),
    cap: snow ? paint('snow', '#ffffff') : null,
    glow: paint('plaster', art.windowGlow),
    pane: paint('plaster', '#9fb0ba'),
    paneLit: paint('plaster', art.windowGlow),
  };
  const lower = shape.lowerSlot === 'concrete'
    ? concrete
    : shape.lowerSlot === 'stone' ? tinted(stone, '#ffffff', 0) : shape.lowerSlot === 'wood' ? wood : paints[shape.lowerSlot];
  const green = art.groundAlt.surface === 'grass' || art.ground.surface === 'grass';
  const ivy = snow || art.style === 'industrial' ? 0 : green ? Math.min(0.75, shape.ivy + 0.16) : shape.ivy * 0.5;
  return { ...shape, ivy, snow, style: art.style, art, paints, lower, lit: art.litWindows };
}

/** 同じ様式の中で、棟ごとに窓と割り付けを変える。隣り合う建物が同じ顔にならない */
const WINDOWS: Readonly<Record<Style, readonly WindowKind[]>> = {
  industrial: ['grid', 'deep', 'grid'],
  concrete: ['deep', 'grid', 'deep'],
  brick: ['round', 'sash', 'round'],
  european: ['pointed', 'round', 'sash'],
  japanese: ['lattice', 'lattice', 'deep'],
  desert: ['slot', 'round', 'slot'],
  alpine: ['timber', 'sash', 'timber'],
  ruin: ['broken', 'broken', 'deep'],
  infernal: ['slot', 'pointed', 'slot'],
};

export function variantKit(kit: Kit, seed: number): Kit {
  const window = WINDOWS[kit.style][seed % 3]!;
  const tall = window === 'deep' || window === 'grid' ? 0 : 0.1;
  return {
    ...kit,
    window,
    giant: kit.giant * (((seed >>> 9) % 4) / 2),
    bay: kit.bay * (0.9 + ((seed >>> 3) % 5) * 0.06),
    windowH: kit.windowH + tall,
    roofs: [kit.roofs[(seed >>> 5) % kit.roofs.length]!],
    ground: [...kit.ground.slice((seed >>> 7) % kit.ground.length), ...kit.ground.slice(0, (seed >>> 7) % kit.ground.length)],
  };
}
