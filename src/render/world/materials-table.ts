import type { SurfaceId } from './contract';

/** 1種類の質感の数値。色と凹凸の画像は public/assets/world/tex/<id>_c.webp と <id>_d.webp */
export interface SurfaceLook {
  /** 画像1枚ぶんの実寸(m) */
  readonly tile: number;
  /** 画像の平均色(線形)。読み込む前の仮の色と、代わりの質感を使う時の色合わせに使う */
  readonly mean: readonly [number, number, number];
  readonly metal: number;
  /** 粗さの平均。low 画質では画像を読まず、この値だけを使う */
  readonly rough: number;
  /** 凹凸の強さ */
  readonly bump: number;
  /** 雨だれと足元の汚れの付きやすさ 0..1 */
  readonly grime: number;
  /** そのステージで読み込んでいない時に代わりに使う順 */
  readonly fallback: readonly SurfaceId[];
}

// mean は tools の bake が出した実測値。画像を作り直したら、ここも合わせる
export const SURFACE_LOOKS: Readonly<Record<SurfaceId, SurfaceLook>> = {
  concrete: { tile: 2.7, mean: [0.375, 0.36, 0.32], metal: 0, rough: 0.82, bump: 1, grime: 1, fallback: ['concrete_worn', 'plaster'] },
  concrete_worn: { tile: 3.2, mean: [0.332, 0.32, 0.288], metal: 0, rough: 0.84, bump: 1, grime: 0.8, fallback: ['concrete', 'plaster'] },
  plaster: { tile: 3, mean: [0.54, 0.52, 0.465], metal: 0, rough: 0.88, bump: 0.9, grime: 1, fallback: ['concrete', 'concrete_worn'] },
  brick: { tile: 3, mean: [0.245, 0.165, 0.134], metal: 0, rough: 0.86, bump: 1, grime: 0.7, fallback: ['stone_block', 'concrete_worn'] },
  stone_block: { tile: 2.6, mean: [0.41, 0.365, 0.305], metal: 0, rough: 0.86, bump: 1, grime: 0.8, fallback: ['brick', 'rock', 'concrete_worn'] },
  rock: { tile: 3.4, mean: [0.39, 0.295, 0.23], metal: 0, rough: 0.88, bump: 1, grime: 0.3, fallback: ['stone_block', 'gravel', 'concrete_worn'] },
  asphalt: { tile: 3.6, mean: [0.118, 0.114, 0.111], metal: 0, rough: 0.86, bump: 0.8, grime: 0, fallback: ['gravel', 'concrete_worn'] },
  pavement: { tile: 3, mean: [0.305, 0.29, 0.26], metal: 0, rough: 0.8, bump: 1, grime: 0.2, fallback: ['cobble', 'concrete'] },
  cobble: { tile: 2.4, mean: [0.22, 0.2, 0.163], metal: 0, rough: 0.78, bump: 1, grime: 0.2, fallback: ['pavement', 'stone_block'] },
  dirt: { tile: 2.2, mean: [0.231, 0.178, 0.134], metal: 0, rough: 0.93, bump: 0.9, grime: 0, fallback: ['gravel', 'sand', 'grass'] },
  grass: { tile: 2.2, mean: [0.094, 0.106, 0.06], metal: 0, rough: 0.92, bump: 0.8, grime: 0, fallback: ['foliage', 'dirt'] },
  sand: { tile: 2.6, mean: [0.41, 0.33, 0.22], metal: 0, rough: 0.94, bump: 1, grime: 0, fallback: ['dirt', 'plaster'] },
  snow: { tile: 3, mean: [0.68, 0.68, 0.685], metal: 0, rough: 0.72, bump: 1, grime: 0, fallback: ['plaster', 'sand'] },
  gravel: { tile: 2.2, mean: [0.286, 0.256, 0.218], metal: 0, rough: 0.9, bump: 1, grime: 0, fallback: ['rock', 'dirt'] },
  wood_plank: { tile: 2, mean: [0.266, 0.212, 0.164], metal: 0, rough: 0.78, bump: 1, grime: 0.6, fallback: ['wood_beam', 'bark'] },
  wood_beam: { tile: 1.2, mean: [0.212, 0.137, 0.092], metal: 0, rough: 0.76, bump: 0.8, grime: 0.4, fallback: ['wood_plank', 'bark'] },
  metal_plate: { tile: 2, mean: [0.368, 0.335, 0.308], metal: 0.3, rough: 0.48, bump: 0.9, grime: 0.6, fallback: ['metal_painted', 'metal_rust', 'corrugated'] },
  metal_painted: { tile: 2.5, mean: [0.436, 0.451, 0.466], metal: 0.1, rough: 0.5, bump: 0.8, grime: 0.9, fallback: ['corrugated', 'metal_plate', 'concrete'] },
  metal_rust: { tile: 2, mean: [0.164, 0.116, 0.092], metal: 0.15, rough: 0.78, bump: 1, grime: 0.5, fallback: ['metal_plate', 'metal_painted', 'corrugated'] },
  corrugated: { tile: 3, mean: [0.4, 0.42, 0.385], metal: 0.2, rough: 0.55, bump: 1, grime: 1, fallback: ['metal_painted', 'metal_plate'] },
  roof_tile: { tile: 3, mean: [0.178, 0.17, 0.147], metal: 0, rough: 0.72, bump: 1, grime: 0.2, fallback: ['roof_slate', 'stone_block'] },
  roof_slate: { tile: 3, mean: [0.215, 0.198, 0.176], metal: 0, rough: 0.76, bump: 1, grime: 0.2, fallback: ['roof_tile', 'stone_block'] },
  floor_tile: { tile: 3, mean: [0.25, 0.25, 0.243], metal: 0, rough: 0.55, bump: 1, grime: 0.1, fallback: ['pavement', 'concrete'] },
  fabric: { tile: 0.7, mean: [0.47, 0.41, 0.35], metal: 0, rough: 0.95, bump: 0.6, grime: 0.6, fallback: ['plaster', 'sand'] },
  bark: { tile: 1.6, mean: [0.2, 0.164, 0.136], metal: 0, rough: 0.92, bump: 1, grime: 0, fallback: ['wood_beam', 'wood_plank', 'rock'] },
  foliage: { tile: 2, mean: [0.067, 0.094, 0.047], metal: 0, rough: 0.8, bump: 1, grime: 0, fallback: ['grass', 'dirt'] },
};
