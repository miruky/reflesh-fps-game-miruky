import type { BotTier, Difficulty } from '../bot';

/** 難易度ごとの腕前。威力や散らばりは bot.ts の BotTuning が持ち、ここは判断と手元の癖だけ */
export interface Skill {
  /** 0=新兵 1=兵士 2=精鋭 3=鬼神 */
  level: 0 | 1 | 2 | 3;
  /** 見つけてから撃ち始めるまで(秒)の平均とばらつき */
  reactionS: number;
  reactionSd: number;
  /** 狙いを大きく振った時の行き過ぎ(振った角度に対する割合) */
  overshoot: number;
  /** 見えている相手の動きが手元に伝わるまで(秒) */
  lagS: number;
  /** 遅れを先読みで埋める割合 */
  lead: number;
  /** 手の揺れ(ラジアン) */
  sway: number;
  /** 弾の散らばり(BotTuning.spreadDeg)に掛ける倍率 */
  spread: number;
  /** 自機に当てた弾の痛さの倍率 */
  power: number;
  /** 巨躯の一撃の重さの倍率 */
  punch: number;
  /** 巨躯に殴られてから、次の一撃が入るまでの間(秒) */
  punchGapS: number;
  /** 胸でなく頭を狙う点射の割合 */
  headshot: number;
  /** 同時に自機を狙って撃てる人数 */
  shooters: number;
  /** 自機が1秒に受ける銃弾の上限(HP)。越えた弾は脇へ逸れる */
  damagePerS: number;
  /** 目的の無い隊が、次の行き先に自機のいる方面を選ぶ割合 */
  hunt: number;
  /** 分隊が手榴弾を投げる間隔(秒)。0 は投げない */
  grenadeGapS: number;
  /** 跳躍の多さ */
  jump: number;
  /** 賢い行動(回り込み、援護、前進)の点の倍率 */
  tactics: number;
  /** 点射の弾数 */
  burstMin: number;
  burstMax: number;
}

export const SKILLS: readonly [Skill, Skill, Skill, Skill] = [
  { level: 0, reactionS: 0.56, reactionSd: 0.15, overshoot: 0.16, lagS: 0.24, lead: 0.4, sway: 0.019, spread: 0.56, power: 0.95, punch: 0.44, punchGapS: 2.2, headshot: 0.02, shooters: 2, damagePerS: 26, hunt: 0.36, grenadeGapS: 0, jump: 0.45, tactics: 0.45, burstMin: 4, burstMax: 7 },
  { level: 1, reactionS: 0.32, reactionSd: 0.08, overshoot: 0.1, lagS: 0.15, lead: 0.76, sway: 0.008, spread: 0.42, power: 1, punch: 0.54, punchGapS: 1.6, headshot: 0.08, shooters: 3, damagePerS: 56, hunt: 0.4, grenadeGapS: 22, jump: 0.8, tactics: 0.9, burstMin: 5, burstMax: 9 },
  { level: 2, reactionS: 0.2, reactionSd: 0.06, overshoot: 0.07, lagS: 0.11, lead: 0.9, sway: 0.0045, spread: 0.31, power: 1.5, punch: 0.85, punchGapS: 1.1, headshot: 0.18, shooters: 5, damagePerS: 115, hunt: 0.5, grenadeGapS: 14, jump: 1, tactics: 1.15, burstMin: 6, burstMax: 11 },
  { level: 3, reactionS: 0.13, reactionSd: 0.03, overshoot: 0.045, lagS: 0.08, lead: 0.94, sway: 0.0035, spread: 0.27, power: 2.05, punch: 1.15, punchGapS: 0.7, headshot: 0.32, shooters: 9, damagePerS: 190, hunt: 0.65, grenadeGapS: 10, jump: 1.1, tactics: 1.35, burstMin: 6, burstMax: 13 },
];

const LEVEL: Record<Difficulty, 0 | 1 | 2 | 3> = { easy: 0, normal: 1, hard: 2, oni: 3 };

/** 難易度と階層から腕前を引く。精鋭は1段上、ボスはいちばん上 */
export function skillFor(difficulty: Difficulty, tier: BotTier = 'normal'): Skill {
  const base = LEVEL[difficulty];
  const level = tier === 'boss' ? 3 : tier === 'elite' ? Math.min(3, base + 1) : base;
  return SKILLS[level as 0 | 1 | 2 | 3];
}

const SOFTER: Record<Difficulty, Difficulty> = { easy: 'easy', normal: 'easy', hard: 'normal', oni: 'hard' };

/** 任務の敵の腕前。手ほどきの章(easy)だけは、遊ぶ人が選んだ難しさより1段やさしくする */
export function missionSkill(mission: Difficulty, chosen: Difficulty): Difficulty {
  return mission === 'easy' ? SOFTER[chosen] : chosen;
}
