// 距離・遮蔽・方向から鳴らし方を決める純関数。
export type Band = 'near' | 'mid' | 'far';

export interface Spatial {
  gain: number;
  lpHz: number;
  delayS: number;
}

const dbToLin = (d: number): number => Math.pow(10, d / 20);
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export const SPEED_OF_SOUND = 343;
export const MAX_DELAY_S = 0.6;
export const FLOOR_GAIN = dbToLin(-26);

export function distanceGain(distance: number, ref = 12): number {
  return Math.max(FLOOR_GAIN, 1 / (1 + Math.max(0, distance) / ref));
}

/** 空気が高音を削る。近 16k→8k、中 8k→2.5k、遠 2.5k→700。 */
export function airCutoffHz(distance: number): number {
  const d = Math.max(0, distance);
  if (d <= 20) return 16000 - (d / 20) * 8000;
  if (d <= 70) return 8000 - ((d - 20) / 50) * 5500;
  return Math.max(700, 2500 - ((d - 70) / 130) * 1800);
}

export function spatialize(distance: number, occluded = false, behind = false, ref = 12): Spatial {
  let gain = distanceGain(distance, ref);
  let lpHz = airCutoffHz(distance);
  if (occluded) {
    gain *= dbToLin(-8);
    lpHz = Math.min(lpHz, distance < 15 ? 1200 : 900);
  }
  if (behind) {
    gain *= 0.708;
    lpHz *= 0.8;
  }
  return { gain, lpHz, delayS: Math.min(MAX_DELAY_S, Math.max(0, distance) / SPEED_OF_SOUND) };
}

/**
 * 距離帯の混ぜ具合(等パワー)。境目の前後 5m は2帯を重ね、足し合わせの大きさを保つ。
 */
export function bandMix(distance: number): readonly (readonly [Band, number])[] {
  const cross = (a: Band, b: Band, t: number): readonly (readonly [Band, number])[] => [
    [a, Math.cos((t * Math.PI) / 2)],
    [b, Math.sin((t * Math.PI) / 2)],
  ];
  if (distance < 15) return [['near', 1]];
  if (distance < 25) return cross('near', 'mid', (distance - 15) / 10);
  if (distance < 65) return [['mid', 1]];
  if (distance < 75) return cross('mid', 'far', (distance - 65) / 10);
  return [['far', 1]];
}

/** 両耳の時間差(秒)と、遠い側の耳の高音の減り。pan は -1(左)..1(右)。 */
export function interaural(pan: number): { left: number; right: number; farLpHz: number } {
  const p = clamp(pan, -1, 1);
  const itd = 0.00066 * p;
  return { left: Math.max(0, itd), right: Math.max(0, -itd), farLpHz: 16000 - 12500 * Math.abs(p) };
}
