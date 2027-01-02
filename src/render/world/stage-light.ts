import type { StageDef } from '../../game/stage';
import type { SkyId } from './sky-table';

/** ステージの光と空気。明るさは、露出1で白い面が1.0に見える目盛り */
export interface StageLight {
  readonly sky: SkyId;
  /** 見える空の明るさと色 */
  readonly view: number;
  readonly viewTint: string;
  /** 空から受ける光の強さと色。影の中の明るさはこれで決まる */
  readonly ambient: number;
  readonly ambientTint: string;
  /** 太陽(月)。高さと向きの指定が無ければ、ステージの定義の値を使う */
  readonly sun: string;
  readonly sunPower: number;
  readonly elevation?: number;
  readonly azimuth?: number;
  /** 100m 先がどれだけ霞むか 0..1 */
  readonly haze: number;
  readonly hazeTint: string;
  /** 地面に溜まるもや 0..1 */
  readonly mist: number;
  readonly exposure: number;
  /** 路面の濡れ 0..1 */
  readonly wet: number;
  /** 灯り(窓、提灯、街灯)が周りを照らす強さ */
  readonly lamp: number;
  /** 屋根の下の明るさ */
  readonly indoor: number;
  /** 地平線の下から差す光(溶岩、高炉)。無ければ黒 */
  readonly glow: string;
  readonly contrast: number;
  readonly saturation: number;
  readonly tint: readonly [number, number, number];
  /** 月、星、オーロラ */
  readonly night?: 'moon' | 'aurora';
}

const DAY: StageLight = {
  sky: 'cumulus', view: 0.5, viewTint: '#ffffff', ambient: 0.7, ambientTint: '#e6ecff',
  sun: '#ffe7c8', sunPower: 3.5, haze: 0.085, hazeTint: '#e6eefb', mist: 0.1, exposure: 1.3, wet: 0,
  lamp: 0.15, indoor: 0.3, glow: '#000000', contrast: 1.09, saturation: 1.04, tint: [1, 1, 1],
};
const OVERCAST: StageLight = {
  ...DAY, sky: 'overcast', view: 0.5, ambient: 0.91, ambientTint: '#eef2fb', sun: '#fff2e0', sunPower: 1.25,
  haze: 0.19, mist: 0.3, wet: 0.65, lamp: 0.5, indoor: 0.34, contrast: 1.11, saturation: 1,
};
const DUSK: StageLight = {
  ...DAY, sky: 'sunset', view: 0.42, ambient: 0.61, ambientTint: '#e9ebf6', sun: '#ffb477', sunPower: 3.6,
  haze: 0.14, hazeTint: '#ffe0c4', mist: 0.3, wet: 0.2, lamp: 0.6, indoor: 0.34, contrast: 1.07, saturation: 1.06,
};
const NIGHT: StageLight = {
  ...DAY, sky: 'twilight', view: 0.11, viewTint: '#8ea8d2', ambient: 0.27, ambientTint: '#b3c3e4', sun: '#c3d2f6',
  sunPower: 0.85, elevation: 42, haze: 0.16, hazeTint: '#9aabc9', mist: 0.35, exposure: 1.8, wet: 0.8, lamp: 1, indoor: 0.3,
  contrast: 1.04, saturation: 1.02, night: 'moon',
};

const LIGHTS: Readonly<Record<string, StageLight>> = {
  kunren: { ...DAY, sky: 'cumulus', sun: '#ffe2bd', haze: 0.095, hazeTint: '#f6ead6', ambient: 0.74, tint: [1.02, 1, 0.97] },
  souko: {
    ...DUSK, sky: 'evening', view: 0.44, sun: '#ffc48c', sunPower: 3.7, elevation: 27, ambient: 0.64, haze: 0.115,
    hazeTint: '#f8e4c6', wet: 0.28, lamp: 0.35, mist: 0.15, tint: [1.02, 1, 0.97],
  },
  nakaniwa: { ...DAY, sky: 'breeze', view: 0.36, sun: '#ffdcae', sunPower: 3.5, elevation: 38, haze: 0.099, hazeTint: '#dce8fa', ambient: 0.8, tint: [1.02, 1, 0.97] },
  kairou: {
    ...DUSK, sky: 'golden', view: 0.46, sun: '#ffca98', sunPower: 3.8, elevation: 24, ambient: 0.66, ambientTint: '#e9e6f4',
    haze: 0.125, hazeTint: '#f4dfc8', wet: 0, lamp: 0.25, tint: [1.04, 1, 0.94], viewTint: '#ffeedd',
  },
  kouwan: { ...OVERCAST, sky: 'heavy', view: 0.44, ambient: 0.88, sunPower: 1.3, haze: 0.19, wet: 0.85, hazeTint: '#d6e2f0', tint: [0.95, 1, 1.05] },
  takadai: {
    ...DUSK, sky: 'heavy', view: 0.52, sun: '#ffe4c8', sunPower: 3.0, elevation: 27, ambient: 0.98, ambientTint: '#eef1f8',
    haze: 0.14, hazeTint: '#ece6dc', wet: 0.72, mist: 0.35, lamp: 0.55,
    exposure: 1.38, tint: [0.99, 1, 1.02],
  },
  sakyuu: {
    ...DAY, sky: 'sunset', view: 0.42, viewTint: '#fff0de', sun: '#ffc98a', sunPower: 3.8, elevation: 34, ambient: 0.68,
    ambientTint: '#fff0e6', haze: 0.095, hazeTint: '#f3e2c6', contrast: 1.04, tint: [1.04, 1, 0.96],
  },
  setsugen: {
    ...OVERCAST, sky: 'snowfall', view: 0.36, viewTint: '#aac4f2', ambient: 0.86, ambientTint: '#b9cdfb', sun: '#ffdcba',
    sunPower: 1.6, elevation: 24, haze: 0.2, hazeTint: '#d2ddee', mist: 0.4, wet: 0.1, lamp: 0.8, night: 'aurora',
    exposure: 1.35, tint: [0.92, 0.99, 1.1],
  },
  koushou: {
    ...NIGHT, sky: 'twilight', view: 0.14, viewTint: '#8fb0d0', ambient: 0.54, ambientTint: '#b4c0d4', sun: '#ffb07a', sunPower: 1.1,
    elevation: 32, hazeTint: '#c09a80', glow: '#6a2f12', wet: 0.85, lamp: 1.5, haze: 0.17, tint: [1.05, 1, 0.95],
  },
  yoichi: { ...NIGHT, view: 0.1, ambient: 0.48, sunPower: 1, viewTint: '#86a2d4', hazeTint: '#a0a6c2', wet: 0.8, lamp: 1.35, haze: 0.19, tint: [0.95, 0.98, 1.08] },
  okujou: { ...DAY, sky: 'sunset', view: 0.4, sun: '#ffd2a4', sunPower: 3.5, elevation: 22, haze: 0.09, wet: 0.1, hazeTint: '#fbe2c8', ambient: 0.74, tint: [1.02, 1, 0.99], ambientTint: '#e2ebff' },
  saisekiba: { ...DAY, sky: 'fair', view: 0.48, sunPower: 3, ambient: 0.78, sun: '#fff0dc', haze: 0.095, wet: 0.25, mist: 0.2, tint: [1.01, 1, 0.98] },
  chikurin: {
    ...DAY, sky: 'coast', view: 0.42, sun: '#ffe6bd', sunPower: 3.3, ambient: 0.7, ambientTint: '#f0f6f0', haze: 0.11,
    hazeTint: '#d3dfe2', mist: 0.3, wet: 0.09, lamp: 0.4, contrast: 1.12, tint: [0.99, 1.02, 0.97], viewTint: '#f4f4ee',
  },
  tanada: {
    ...OVERCAST, sky: 'overcast', view: 0.46, viewTint: '#f4f4f0', ambient: 0.86, ambientTint: '#f0f4ea', sun: '#fff0d8', sunPower: 2.1,
    elevation: 36, haze: 0.22, hazeTint: '#f4f6f2', mist: 0.85, wet: 0.6, lamp: 0.5, saturation: 0.98, tint: [0.98, 1.01, 0.99],
  },
  misaki: {
    ...OVERCAST, sky: 'storm', view: 0.42, ambient: 0.9, ambientTint: '#dfe8f8', sun: '#ffeeda', sunPower: 1.6, haze: 0.165,
    hazeTint: '#cfdff0', wet: 0.85, lamp: 0.6, tint: [0.94, 1, 1.05],
  },
  haieki: {
    ...OVERCAST, sky: 'flat', view: 0.44, viewTint: '#cdd6e6', ambient: 0.84, ambientTint: '#d0daea', sun: '#e4eaff', sunPower: 1,
    elevation: 34, haze: 0.18, hazeTint: '#c6d2e6', mist: 0.65, wet: 0.7, lamp: 1.05, exposure: 1.45, tint: [0.95, 1, 1.06],
  },
  kyokoku: {
    ...DAY, sky: 'warm', view: 0.42, sun: '#ffc283', sunPower: 3.8, elevation: 33, ambient: 0.68, ambientTint: '#fff0ea',
    haze: 0.095, hazeTint: '#f4e6da', tint: [1.06, 1, 0.92], viewTint: '#ffe9d2',
  },
  kohan: {
    ...DAY, sky: 'patch', view: 0.42, viewTint: '#fff6ea', ambient: 0.92, sun: '#ffd8ab', sunPower: 3.4, elevation: 30, haze: 0.13, wet: 0.45,
    lamp: 0.4, mist: 0.2, tint: [1, 1, 1], hazeTint: '#dfe6f6',
  },
  kuko: {
    ...DUSK, sky: 'coast', view: 0.42, viewTint: '#eef1ff', sun: '#ffd3a2', sunPower: 3.5, elevation: 27, ambient: 0.69, haze: 0.1, hazeTint: '#eef1f8',
    wet: 0.7, lamp: 0.3, tint: [0.97, 1, 1.04], saturation: 0.98,
  },
  onsengai: {
    ...OVERCAST, sky: 'overcast', view: 0.43, viewTint: '#dde2ea', ambient: 0.96, ambientTint: '#dbe2f0', sun: '#ffe2c4', sunPower: 1.2,
    elevation: 30, haze: 0.17, hazeTint: '#dfe5ec', mist: 0.9, wet: 0.8, lamp: 1.05, exposure: 1.45, tint: [0.99, 1, 1.01],
  },
  renshujo: { ...DAY, sky: 'altocumulus', view: 0.46, sun: '#ffecd4', sunPower: 3.3, ambient: 0.74, haze: 0.085, wet: 0.2, tint: [0.98, 1, 1.03] },
  z01: {
    ...OVERCAST, sky: 'dark', view: 0.4, viewTint: '#d2dae2', ambient: 0.7, ambientTint: '#cad8ee', sun: '#e6ecff', sunPower: 0.8,
    elevation: 40, haze: 0.21, hazeTint: '#c4d0de', mist: 0.55, wet: 0.8, lamp: 0.9, exposure: 1.65, saturation: 0.96, tint: [0.95, 1.01, 1],
  },
  z02: {
    ...DUSK, sky: 'sunset', view: 0.33, sun: '#ffbe82', sunPower: 2.7, elevation: 22, ambient: 0.62, ambientTint: '#dbe3f6',
    haze: 0.2, hazeTint: '#f4d9b6', mist: 0.4, wet: 0.78, lamp: 0.9, exposure: 1.45, tint: [1, 1, 0.99], viewTint: '#ffdcb4',
  },
  z03: {
    ...OVERCAST, sky: 'dark', view: 0.38, viewTint: '#d3dfec', ambient: 0.84, ambientTint: '#d2e0f2', sunPower: 0.9, haze: 0.25,
    hazeTint: '#ccd8e2', mist: 0.45, wet: 1, lamp: 0.8, exposure: 1.45, saturation: 0.96, tint: [0.94, 1, 1.04],
  },
  z04: {
    ...OVERCAST, sky: 'overcast', view: 0.36, viewTint: '#d3dae6', ambient: 0.8, ambientTint: '#d3ddee', sun: '#f0f0ff', sunPower: 1,
    elevation: 38, haze: 0.2, hazeTint: '#d2dbe6', mist: 0.6, wet: 1, lamp: 1, exposure: 1.45, tint: [0.95, 0.99, 1.05],
  },
  z05: {
    ...OVERCAST, sky: 'dark', view: 0.38, viewTint: '#d2d7de', ambient: 0.92, ambientTint: '#e0e4ec', sun: '#ffe3cf', sunPower: 1.3,
    elevation: 42, haze: 0.2, hazeTint: '#b3b5bb', mist: 0.3, wet: 0.65, lamp: 1, glow: '#5a1e0a', exposure: 1.5,
    saturation: 1.02, tint: [0.97, 1, 1.04],
  },
  z06: {
    ...OVERCAST, sky: 'snowfall', view: 0.37, viewTint: '#d8dde6', ambient: 0.78, ambientTint: '#d8e1f2', sun: '#eef3ff',
    sunPower: 0.85, elevation: 38, haze: 0.2, hazeTint: '#d2d9e3', mist: 0.5, wet: 0.5, lamp: 0.9, exposure: 1.45, tint: [0.95, 1, 1.06],
  },
  z07: {
    ...OVERCAST, sky: 'overcast', view: 0.4, viewTint: '#dfe3e8', ambient: 0.8, ambientTint: '#dbe2e6', sunPower: 0.85, elevation: 40,
    haze: 0.21, hazeTint: '#d2d6da', mist: 0.5, wet: 0.9, lamp: 0.9, exposure: 1.45, saturation: 0.97, tint: [0.99, 1, 1.02],
  },
  z08: {
    ...NIGHT, sky: 'dark', view: 0.035, viewTint: '#7f9ab8', ambient: 0.44, ambientTint: '#a8bcd8', sun: '#a9ccff', sunPower: 0.7,
    elevation: 62, haze: 0.24, hazeTint: '#6d7f92', mist: 0.5, wet: 0.38, lamp: 1.5, exposure: 1.8, night: undefined, tint: [0.96, 1, 1.04],
  },
  z09: {
    ...OVERCAST, sky: 'overcast', view: 0.42, viewTint: '#ebe7e4', ambient: 0.78, ambientTint: '#e4e4ec', sun: '#ffe9d2', sunPower: 1.3,
    elevation: 30, haze: 0.21, hazeTint: '#dcdcdc', mist: 0.5, wet: 0.85, lamp: 0.6, exposure: 1.4,
    saturation: 0.9, tint: [0.99, 1, 1.01],
  },
  z10: {
    ...OVERCAST, sky: 'overcast', view: 0.36, viewTint: '#dfdbda', ambient: 0.84, ambientTint: '#e4e4ea', sun: '#ffd8bc', sunPower: 2.1,
    elevation: 34, haze: 0.2, hazeTint: '#cbc2bc', mist: 0.3, wet: 0.7, lamp: 1, glow: '#62240c', exposure: 1.5,
    saturation: 1.02, tint: [1.03, 1, 0.97],
  },
};

/** 生成ステージは、名前の中の地域から近い光を借りる */
const BIOME_LIGHT: Readonly<Record<string, StageLight>> = {
  urban: LIGHTS.okujou!, industrial: LIGHTS.souko!, desert: LIGHTS.sakyuu!, snow: LIGHTS.setsugen!,
  neon: LIGHTS.yoichi!, verdant: LIGHTS.chikurin!, harbor: LIGHTS.kouwan!, dusk: LIGHTS.takadai!,
};

export const STAGE_LIGHT_IDS: readonly string[] = Object.keys(LIGHTS);

export function stageLightFor(stage: Pick<StageDef, 'id'>): StageLight {
  return LIGHTS[stage.id] ?? BIOME_LIGHT[/^gen-([a-z]+)-/.exec(stage.id)?.[1] ?? ''] ?? DAY;
}

/** 雨の試合。空は完成予想図のまま、日差しを少し弱めて、路面を濡らす */
export function rainyLight(light: StageLight): StageLight {
  const sunny = light.sunPower > 2;
  return {
    ...light, wet: Math.max(0.9, light.wet), lamp: Math.max(0.4, light.lamp),
    sunPower: light.sunPower * (sunny ? 0.8 : 1), ambient: light.ambient * (sunny ? 1.12 : 1),
  };
}
