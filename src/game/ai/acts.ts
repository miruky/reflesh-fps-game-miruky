/** 人型の行動。番号は表の添字に使う */
export const Act = {
  peek: 0,
  strafe: 1,
  circle: 2,
  crouchFire: 3,
  rush: 4,
  backpedal: 5,
  reload: 6,
  flank: 7,
  suppress: 8,
  advance: 9,
  holdAngle: 10,
  search: 11,
  grenade: 12,
  evade: 13,
  perch: 14,
  assist: 15,
  relocate: 16,
  melee: 17,
  flee: 18,
  investigate: 19,
  objective: 20,
  defend: 21,
  patrol: 22,
  pause: 23,
  follow: 24,
  march: 25,
} as const;

export type ActName = keyof typeof Act;
export type ActId = (typeof Act)[ActName];

export const ACT_NAMES = Object.keys(Act) as ActName[];
export const ACT_COUNT = ACT_NAMES.length;
