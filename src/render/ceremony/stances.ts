import type { SoldierStance } from '../soldier-rig';

// 表彰の立ち姿。数値は肩の高さの中心から見た位置(右、上、前が負)と、左回りと上向きが正の角度。

/** 腰に当てた左手、体の横に下ろした左手、握って下ろした左手 */
const HIP = [-0.27, -0.4, 0.02, 0.75, -0.55, -0.35, 0.35, 0.25, 0.9] as const;
const SIDE = [-0.27, -0.54, -0.04, 0.05, -0.99, -0.12, 0.98, 0.08, 0.1] as const;
/** 拳を突き上げた左手 */
const FIST = [-0.33, 0.47, -0.1, 0.08, 0.98, -0.16, 0.72, 0.05, -0.69] as const;

export type StanceName = 'port' | 'raise' | 'cheer' | 'shoulder' | 'rest' | 'low' | 'bowed';

export const STANCES: Readonly<Record<StanceName, SoldierStance>> = {
  /** 銃を体の前で斜めに抱える */
  port: { gun: [0.12, -0.25, -0.22, 0.95, 0.62, -0.15], chest: [-0.1, 0.02, 0], head: [0, 0.02, 0], hip: 0.02 },
  /** 銃を高く掲げる */
  raise: { gun: [0.3, 0.3, -0.1, -0.1, 1.12, 0.1], left: HIP, chest: [0.12, 0.09, -0.05], head: [0.02, 0.1, 0], hip: 0.03 },
  /** 右手に銃を下げ、左の拳を突き上げる */
  cheer: { gun: [0.27, -0.44, -0.1, 0.1, -1.1, 0], left: FIST, chest: [-0.1, 0.1, 0.05], head: [-0.04, 0.1, 0], hip: -0.03 },
  /** 銃身を肩へ載せて担ぐ */
  shoulder: { gun: [0.17, -0.19, -0.2, 0.18, 2.05, 0], left: HIP, chest: [0.1, 0.05, 0.02], head: [-0.05, 0.04, 0.02], hip: -0.04 },
  /** 銃口を下げて楽に立つ */
  rest: { gun: [0.12, -0.3, -0.19, 0.62, -0.72, -0.15], chest: [-0.06, 0.02, 0], head: [0, 0.01, 0], hip: -0.03 },
  /** 右手だけで銃を下げ、左手は横 */
  low: { gun: [0.25, -0.46, -0.08, 0.08, -1.2, 0], left: SIDE, chest: [0.02, -0.01, 0], head: [0.04, -0.06, 0], hip: 0.03 },
  /** うつむく */
  bowed: { gun: [0.24, -0.47, -0.08, 0.06, -1.24, 0], left: SIDE, chest: [0, -0.1, 0], head: [0.06, -0.42, 0.03], hip: 0.03 },
};

/** 画面に入ってからその姿へ移る、移る前の姿 */
export const BEFORE: Readonly<Record<StanceName, StanceName>> = {
  raise: 'port', cheer: 'low', shoulder: 'port', port: 'rest', rest: 'rest', low: 'rest', bowed: 'low',
};
