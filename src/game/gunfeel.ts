import type { WeaponClass, WeaponDef } from './weapons';

/** 撃った瞬間の、画面だけの反応。弾の行き先には関わらない */
export interface ShotFeel {
  /** 画角が一瞬広がる量(度) */
  readonly fov: number;
  /** 揺れの強さ 0..1 */
  readonly trauma: number;
  /** 画面の傾き(ラジアン) */
  readonly roll: number;
}

const BY_CLASS: Record<WeaponClass, ShotFeel> = {
  ar: { fov: 0.6, trauma: 0.12, roll: 0.0032 },
  smg: { fov: 0.4, trauma: 0.1, roll: 0.0026 },
  lmg: { fov: 0.8, trauma: 0.15, roll: 0.0042 },
  br: { fov: 0.9, trauma: 0.16, roll: 0.0042 },
  marksman: { fov: 1.2, trauma: 0.22, roll: 0.006 },
  sniper: { fov: 2.5, trauma: 0.4, roll: 0.013 },
  shotgun: { fov: 2, trauma: 0.38, roll: 0.012 },
  pistol: { fov: 0.6, trauma: 0.15, roll: 0.0045 },
  launcher: { fov: 2.5, trauma: 0.45, roll: 0.012 },
  exotic: { fov: 0.7, trauma: 0.14, roll: 0.004 },
};

export function shotFeel(def: WeaponDef): ShotFeel {
  const base = BY_CLASS[def.class];
  // 大口径の拳銃は重く、消音した銃は軽く
  const k = (def.class === 'pistol' && def.damage >= 60 ? 1.7 : 1) * (def.suppressed ? 0.7 : 1);
  return k === 1 ? base : { fov: base.fov * k, trauma: base.trauma * k, roll: base.roll * k };
}
