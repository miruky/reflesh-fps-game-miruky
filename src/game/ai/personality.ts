import type { BotTier } from '../bot';
import { ACT_COUNT, Act, type ActName } from './acts';
import type { Stream } from './stream';

export type RoleId = 'assault' | 'solid' | 'gunner' | 'marksman' | 'flanker' | 'guard' | 'maverick' | 'rookie';

interface RoleDef {
  /** 得意な間合い(m) */
  range: number;
  /** 前へ出る強さ 0..1 */
  aggr: number;
  /** 待てる長さ 0..1 */
  patience: number;
  /** 跳び癖 0..1 */
  jumpy: number;
  /** しゃがみ癖 0..1 */
  crouchy: number;
  /** 滑り込み癖 0..1 */
  slidey: number;
  /** 弾の間隔(秒)と1発の重さ。掛けた値をそろえ、どの撃ち方でも時間あたりの威力を同じにする */
  shotGapS: number;
  burstMul: number;
  likes: Partial<Record<ActName, number>>;
}

const ROLES: Record<RoleId, RoleDef> = {
  assault: { range: 8, aggr: 0.9, patience: 0.1, jumpy: 0.6, crouchy: 0.15, slidey: 0.8, shotGapS: 0.13, burstMul: 1.25, likes: { rush: 1.7, circle: 1.5, melee: 1.4, peek: 0.6, holdAngle: 0.4, search: 1.3 } },
  solid: { range: 15, aggr: 0.5, patience: 0.5, jumpy: 0.2, crouchy: 0.4, slidey: 0.3, shotGapS: 0.16, burstMul: 1, likes: { peek: 1.4, crouchFire: 1.2, reload: 1.2, advance: 1.3 } },
  gunner: { range: 19, aggr: 0.4, patience: 0.7, jumpy: 0.08, crouchy: 0.6, slidey: 0.1, shotGapS: 0.14, burstMul: 1.9, likes: { suppress: 2.2, crouchFire: 1.5, defend: 1.3, rush: 0.4, flank: 0.5 } },
  marksman: { range: 34, aggr: 0.2, patience: 0.9, jumpy: 0.05, crouchy: 0.75, slidey: 0.1, shotGapS: 0.42, burstMul: 0.45, likes: { perch: 2.2, holdAngle: 1.7, crouchFire: 1.5, peek: 1.2, rush: 0.2, circle: 0.4, backpedal: 1.4 } },
  flanker: { range: 11, aggr: 0.7, patience: 0.5, jumpy: 0.35, crouchy: 0.3, slidey: 0.6, shotGapS: 0.14, burstMul: 1.1, likes: { flank: 2.2, search: 1.3, suppress: 0.5, rush: 1.1 } },
  guard: { range: 13, aggr: 0.4, patience: 0.6, jumpy: 0.15, crouchy: 0.5, slidey: 0.2, shotGapS: 0.16, burstMul: 1, likes: { assist: 2, defend: 1.6, advance: 1.2, peek: 1.1, follow: 1.3 } },
  maverick: { range: 11, aggr: 0.6, patience: 0.2, jumpy: 0.9, crouchy: 0.35, slidey: 0.7, shotGapS: 0.13, burstMul: 1.05, likes: { strafe: 1.5, circle: 1.4, rush: 1.2, relocate: 1.3, perch: 1.2 } },
  rookie: { range: 16, aggr: 0.3, patience: 0.4, jumpy: 0.12, crouchy: 0.4, slidey: 0.1, shotGapS: 0.17, burstMul: 1.1, likes: { crouchFire: 1.3, pause: 2, backpedal: 1.5, flee: 1.5, flank: 0.4, grenade: 0.5 } },
};

const ORDER: RoleId[] = ['assault', 'solid', 'flanker', 'gunner', 'maverick', 'guard', 'marksman', 'solid', 'assault', 'rookie'];

/** 個体の癖。役割の値をぶらして、同じ役でも違う動きに見せる */
export interface Personality {
  role: RoleId;
  range: number;
  aggr: number;
  patience: number;
  jumpy: number;
  crouchy: number;
  slidey: number;
  shotGapS: number;
  burstMul: number;
  /** 1発の威力の倍率(撃つ間隔に合わせる) */
  damageMul: number;
  /** 反応の速さの個体差 */
  reactMul: number;
  /** 切り返しの速さ。小さいほど細かく切り返す */
  rhythm: number;
  /** 覗く側の好み。1=右ばかり 0=左ばかり */
  rightHanded: number;
  /** この残弾の割合を切ったら、隙を見て込め直す */
  reloadAt: number;
  /** 撃つ前に足を止める癖 */
  plants: boolean;
  /** 倒した後に周りを見る癖 */
  checksAround: boolean;
  /** 歩く速さの好み */
  pace: number;
  weights: Float32Array;
}

const DAMAGE_GAP_S = 0.16;

export function rollPersonality(rand: Stream, order: number, tier: BotTier): Personality {
  // 隊の顔ぶれが偏らないよう、並び順で役を配り、ときどき入れ替える
  let role = ORDER[(order + (rand.chance(0.25) ? Math.floor(rand.range(0, ORDER.length)) : 0)) % ORDER.length]!;
  if (tier !== 'normal' && role === 'rookie') role = 'solid';
  const def = ROLES[role];
  const vary = (v: number): number => Math.max(0, Math.min(1, v * rand.range(0.75, 1.25) + rand.range(-0.05, 0.05)));
  const weights = new Float32Array(ACT_COUNT);
  for (const name of Object.keys(Act) as ActName[]) weights[Act[name]] = (def.likes[name] ?? 1) * rand.range(0.82, 1.2);
  const shotGapS = def.shotGapS * rand.range(0.94, 1.06);
  return {
    role,
    range: def.range * rand.range(0.8, 1.2),
    aggr: Math.min(1, vary(def.aggr) + (tier === 'normal' ? 0 : 0.15)),
    patience: vary(def.patience),
    jumpy: vary(def.jumpy),
    crouchy: vary(def.crouchy),
    slidey: vary(def.slidey),
    shotGapS,
    burstMul: def.burstMul,
    damageMul: Math.min(2.2, shotGapS / DAMAGE_GAP_S),
    reactMul: rand.range(0.85, 1.2),
    rhythm: rand.range(0.75, 1.35),
    rightHanded: rand.range(0.3, 0.75),
    reloadAt: rand.range(0.15, 0.5),
    plants: rand.chance(0.3),
    checksAround: rand.chance(0.5),
    pace: rand.range(0.9, 1.08),
    weights,
  };
}
