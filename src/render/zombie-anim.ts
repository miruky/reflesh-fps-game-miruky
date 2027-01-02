import * as THREE from 'three';
import skeleton from './soldier-skeleton.json';
import { PoseTexture } from './skinned-crowd';

// ゾンビの動き。試合の前に全部の姿勢を骨の行列へ焼き、試合中は行を選ぶだけにする。
// 体の座標は glTF と同じ(右 +X、上 +Y、前 -Z)。足元が原点。

const NAMES = skeleton.bones.map((b) => b.name);
const PARENT = skeleton.bones.map((b) => (b.parent ? NAMES.indexOf(b.parent) : -1));
const BIND = skeleton.bones.map((b) => new THREE.Vector3().fromArray(b.at));
export const ZOMBIE_BONE_NAMES: readonly string[] = NAMES;
const id = (name: string): number => NAMES.indexOf(name);

const PELVIS = id('pelvis'), SPINE1 = id('spine_01'), SPINE2 = id('spine_02'), NECK = id('neck'), HEAD = id('head');

const FPS = 30;

/** 腕は胸の向きを基準にした (右, 上, 前) の向きで指す。左腕は右の値を鏡にする */
type Aim = readonly [number, number, number];
interface Arm { readonly up: Aim; readonly fore: Aim }
/** 足首の位置 (外側, 高さ, 前) と、つま先の下がり */
type Foot = [number, number, number, number];

interface Frame {
  hipY: number;
  hipZ: number;
  hipX: number;
  /** 前へ倒す角度 */
  pelvis: number;
  spine: number;
  chest: number;
  /** 右へ傾ける、右へねじる */
  roll: number;
  twist: number;
  neck: number;
  headPitch: number;
  headRoll: number;
  armL: Arm;
  armR: Arm;
  footL: Foot;
  footR: Foot;
  /** 頭を当たり判定の真上に留める強さと、留める前後の位置(前が正) */
  lock: number;
  headAt: number;
  /** 体ごと倒す。足元を軸に、前が正、右が正 */
  tip: number;
  tipRoll: number;
  lift: number;
  slide: number;
}

const HANG: Arm = { up: [0.18, -0.98, 0.06], fore: [0.05, -0.97, 0.22] };
const REACH: Arm = { up: [0.16, -0.32, 0.93], fore: [-0.06, 0.02, 1] };
const CLAW: Arm = { up: [0.28, -0.55, 0.78], fore: [-0.18, 0.35, 0.92] };

const mixAim = (a: Aim, b: Aim, t: number): Aim => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const mixArm = (a: Arm, b: Arm, t: number): Arm => ({ up: mixAim(a.up, b.up, t), fore: mixAim(a.fore, b.fore, t) });

function base(): Frame {
  return {
    hipY: 0.925, hipZ: 0, hipX: 0, pelvis: 0.06, spine: 0.16, chest: 0.14, roll: 0, twist: 0,
    neck: 0.1, headPitch: -0.16, headRoll: 0, armL: HANG, armR: HANG,
    footL: [0.13, 0.095, 0.02, 0], footR: [0.13, 0.095, -0.07, 0],
    lock: 1, headAt: 0.07, tip: 0, tipRoll: 0, lift: 0, slide: 0,
  };
}

const TAU = Math.PI * 2;
const sin = Math.sin, cos = Math.cos;
const smooth = (a: number, b: number, x: number): number => {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * 足の1周。着いている間は、体が進んだ分だけ真っすぐ後ろへ送るので滑らない。
 * stride は1周で体が進む距離、duty は着いている割合。
 */
function step(foot: Foot, phase: number, stride: number, duty: number, lift: number, out: number): void {
  const p = ((phase % 1) + 1) % 1;
  const half = (stride * duty) / 2;
  let z: number, y = 0.095, pitch = 0;
  if (p < duty) {
    const t = p / duty;
    z = half - 2 * half * t;
    pitch = smooth(0.75, 1, t) * 0.5;
    y += smooth(0.75, 1, t) * 0.035;
  } else {
    const t = (p - duty) / (1 - duty);
    z = -half + 2 * half * smooth(0, 1, t);
    y += sin(t * Math.PI) * lift + (1 - t) * 0.035;
    pitch = (1 - t) * 0.5 - sin(t * Math.PI) * 0.12;
  }
  foot[0] = out;
  foot[1] = y;
  foot[2] = z;
  foot[3] = pitch;
}

export interface ClipDef {
  readonly name: ZombieClipName;
  readonly frames: number;
  readonly loop: boolean;
  /** 1周で進む距離(m)。移動の動きだけ */
  readonly stride?: number;
  /** 長さ(秒)。時間で進める動き */
  readonly seconds: number;
  readonly pose: (f: Frame, t: number) => void;
}

export type ZombieClipName =
  | 'idleA' | 'idleB' | 'walkReach' | 'walkLimp' | 'walkLurch' | 'run' | 'runStoop' | 'runHobble' | 'sprint' | 'sprintFlail' | 'sprintLow' | 'crawl' | 'swipeBoth' | 'swipeSide'
  | 'wind' | 'fly' | 'land' | 'chargeWind' | 'charge' | 'stagger' | 'climb' | 'rise'
  | 'fallBack' | 'fallHead' | 'fallFront' | 'fallLeft' | 'fallRight' | 'collapse' | 'crawlDie';

const loop = (name: ZombieClipName, seconds: number, pose: ClipDef['pose'], stride?: number): ClipDef => ({
  name, seconds, frames: Math.round(seconds * FPS), loop: true, pose, ...(stride ? { stride } : {}),
});
const once = (name: ZombieClipName, seconds: number, pose: ClipDef['pose']): ClipDef => ({
  name, seconds, frames: Math.round(seconds * FPS) + 1, loop: false, pose,
});

function walk(f: Frame, t: number, stride: number, duty: number, lift: number): void {
  step(f.footL, t, stride, duty, lift, 0.125);
  step(f.footR, t + 0.5, stride, duty, lift, 0.125);
  f.hipY = 0.915 - cos(t * TAU * 2) * 0.022;
  f.hipX = -sin(t * TAU) * 0.035;
  f.roll = sin(t * TAU) * 0.07;
  f.twist = sin(t * TAU) * 0.1;
}

/** 倒れる: 膝が抜けてから体が傾く */
function fall(f: Frame, t: number, tip: number, tipRoll: number): void {
  const buckle = smooth(0, 0.4, t), down = smooth(0.12, 0.92, t) ** 1.6;
  const bounce = t > 0.86 ? sin(((t - 0.86) / 0.14) * Math.PI) * 0.05 : 0;
  f.lock = 0;
  f.hipY = 0.92 - buckle * (1 - down) * 0.34;
  f.tip = tip * down * (1 - bounce);
  f.tipRoll = tipRoll * down * (1 - bounce);
  f.lift = 0.13 * down;
}

export const ZOMBIE_CLIPS: readonly ClipDef[] = [
  loop('idleA', 2.4, (f, t) => {
    f.roll = sin(t * TAU) * 0.08;
    f.hipX = sin(t * TAU) * 0.03;
    f.headRoll = sin(t * TAU + 1) * 0.18;
    f.spine = 0.18 + sin(t * TAU * 2) * 0.03;
    f.armL = mixArm(HANG, REACH, 0.12 + sin(t * TAU) * 0.08);
    f.armR = mixArm(HANG, REACH, 0.2 - sin(t * TAU + 0.6) * 0.1);
  }),
  loop('idleB', 2.0, (f, t) => {
    f.chest = 0.22 + sin(t * TAU) * 0.05;
    f.headRoll = 0.28 + sin(t * TAU * 3) * 0.06;
    f.twist = sin(t * TAU) * 0.14;
    f.armL = HANG;
    f.armR = mixArm(HANG, CLAW, 0.4 + sin(t * TAU) * 0.2);
  }),
  // 両腕を前へ出して、足を引きずらずに歩く
  loop('walkReach', 1.1, (f, t) => {
    walk(f, t, 1.0, 0.62, 0.09);
    f.armL = mixArm(HANG, REACH, 0.88 + sin(t * TAU) * 0.08);
    f.armR = mixArm(HANG, REACH, 0.72 - sin(t * TAU) * 0.1);
    f.headRoll = sin(t * TAU) * 0.12;
  }, 1.0),
  // 片足を引きずる
  loop('walkLimp', 1.25, (f, t) => {
    walk(f, t, 0.9, 0.66, 0.10);
    step(f.footR, t + 0.5, 0.9, 0.66, 0.015, 0.16);
    const heavy = Math.max(0, sin(t * TAU));
    f.hipY -= heavy * 0.05;
    f.roll += heavy * 0.14 - 0.04;
    f.headRoll = -0.25 + heavy * 0.14;
    f.armL = mixArm(HANG, CLAW, 0.5 + sin(t * TAU + 2) * 0.12);
    f.armR = HANG;
  }, 0.9),
  // 腕を垂らして、前のめりに揺れる
  loop('walkLurch', 1.2, (f, t) => {
    walk(f, t, 1.1, 0.6, 0.12);
    f.spine = 0.26 + sin(t * TAU * 2) * 0.05;
    f.chest = 0.2;
    f.roll *= 1.8;
    f.headPitch = -0.36;
    f.armL = { up: [0.2, -0.93, 0.18 + sin(t * TAU) * 0.3], fore: [0.04, -0.9, 0.35 + sin(t * TAU) * 0.3] };
    f.armR = { up: [0.2, -0.93, 0.18 - sin(t * TAU) * 0.3], fore: [0.04, -0.9, 0.35 - sin(t * TAU) * 0.3] };
  }, 1.1),
  loop('run', 0.7, (f, t) => {
    walk(f, t, 1.75, 0.4, 0.2);
    f.hipY = 0.9 + Math.abs(sin(t * TAU)) * 0.05;
    f.pelvis = 0.14;
    f.spine = 0.24;
    f.twist = sin(t * TAU) * 0.18;
    f.armL = mixArm(HANG, REACH, 0.85 - sin(t * TAU) * 0.25);
    f.armR = mixArm(HANG, CLAW, 0.85 + sin(t * TAU) * 0.25);
  }, 1.75),
  loop('sprint', 0.6, (f, t) => {
    walk(f, t, 2.4, 0.3, 0.32);
    f.hipY = 0.88 + Math.abs(sin(t * TAU)) * 0.07;
    f.pelvis = 0.24;
    f.spine = 0.3;
    f.chest = 0.2;
    f.headPitch = -0.55;
    f.twist = sin(t * TAU) * 0.28;
    f.headAt = 0.12;
    const s = sin(t * TAU);
    f.armL = { up: [0.25, -0.75, -s * 0.8], fore: [0.05, -0.2 - s * 0.4, 0.75] };
    f.armR = { up: [0.25, -0.75, s * 0.8], fore: [0.05, -0.2 + s * 0.4, 0.75] };
  }, 2.4),
  // 背を丸め、両腕を後ろへ引きずって走る
  loop('runStoop', 0.66, (f, t) => {
    walk(f, t, 1.55, 0.42, 0.16);
    const s = sin(t * TAU);
    f.hipY = 0.91 + Math.abs(s) * 0.03;
    f.pelvis = 0.2;
    f.spine = 0.3;
    f.chest = 0.24;
    f.headPitch = -0.6;
    f.roll = s * 0.16;
    f.twist = s * 0.12;
    f.armL = { up: [0.22, -0.8, -0.5 + s * 0.2], fore: [0.1, -0.88, -0.25 + s * 0.3] };
    f.armR = { up: [0.22, -0.8, -0.5 - s * 0.2], fore: [0.1, -0.88, -0.25 - s * 0.3] };
  }, 1.55),
  // 片足をかばい、跳ねるように走る。片腕だけを伸ばす
  loop('runHobble', 0.78, (f, t) => {
    walk(f, t, 1.9, 0.42, 0.26);
    step(f.footR, t + 0.4, 1.9, 0.36, 0.1, 0.15);
    const s = sin(t * TAU), hop = Math.max(0, sin(t * TAU + 0.6));
    f.hipY = 0.87 + hop * 0.08;
    f.pelvis = 0.12;
    f.spine = 0.2;
    f.roll = -0.1 + hop * 0.24;
    f.twist = 0.16 + s * 0.2;
    f.headRoll = -0.22 + hop * 0.2;
    f.armL = mixArm(HANG, REACH, 0.95 - hop * 0.25);
    f.armR = { up: [0.4, -0.88, -0.15 - s * 0.35], fore: [0.3, -0.75, 0.2 - s * 0.45] };
  }, 1.9),
  // 両腕を振り乱して走る
  loop('sprintFlail', 0.64, (f, t) => {
    walk(f, t, 2.6, 0.28, 0.36);
    const s = sin(t * TAU), q = cos(t * TAU);
    f.hipY = 0.89 + Math.abs(s) * 0.08;
    f.pelvis = 0.14;
    f.spine = 0.18;
    f.chest = 0.1;
    f.headPitch = -0.3;
    f.headRoll = s * 0.24;
    f.roll = s * 0.14;
    f.twist = s * 0.36;
    f.headAt = 0.08;
    f.armL = { up: [0.75, 0.05 + q * 0.5, 0.35 - s * 0.55], fore: [0.3, 0.55 + q * 0.4, 0.6 - s * 0.4] };
    f.armR = { up: [0.75, 0.05 - q * 0.5, 0.35 + s * 0.55], fore: [0.3, 0.55 - q * 0.4, 0.6 + s * 0.4] };
  }, 2.6),
  // 頭から突っ込むように低く走り、両手を前へ伸ばす
  loop('sprintLow', 0.54, (f, t) => {
    walk(f, t, 2.15, 0.3, 0.3);
    const s = sin(t * TAU);
    f.hipY = 0.89 + Math.abs(s) * 0.05;
    f.pelvis = 0.28;
    f.spine = 0.34;
    f.chest = 0.14;
    f.headPitch = -0.7;
    f.twist = s * 0.2;
    f.headAt = 0.1;
    f.armL = mixArm({ up: [0.2, 0.1, 0.95], fore: [-0.05, 0.25, 0.95] }, CLAW, 0.3 + s * 0.3);
    f.armR = mixArm({ up: [0.2, 0.1, 0.95], fore: [-0.05, 0.25, 0.95] }, CLAW, 0.3 - s * 0.3);
  }, 2.15),
  // 四つん這い。頭は当たり判定と同じ低い位置で、前へ出る
  loop('crawl', 1.2, (f, t) => {
    const s = sin(t * TAU);
    f.lock = 1;
    f.headAt = 0.42;
    f.hipY = 0.46 + Math.abs(s) * 0.02;
    f.pelvis = 1.1;
    f.spine = 0.22;
    f.chest = 0.12;
    f.neck = -0.6;
    f.headPitch = -0.8;
    f.twist = s * 0.18;
    f.roll = s * 0.1;
    f.armL = { up: [0.3, -0.75, 0.55 + s * 0.45], fore: [0.0, -0.9, 0.4 + s * 0.3] };
    f.armR = { up: [0.3, -0.75, 0.55 - s * 0.45], fore: [0.0, -0.9, 0.4 - s * 0.3] };
    f.footL = [0.2, 0.1, -0.62 - s * 0.16, 1.3];
    f.footR = [0.2, 0.1, -0.62 + s * 0.16, 1.3];
  }, 0.8),
  // 振り下ろし(両腕)と、横なぎ(右腕)。0.28秒で当たる
  once('swipeBoth', 0.62, (f, t) => {
    const up = smooth(0, 0.3, t), down = smooth(0.34, 0.52, t), back = smooth(0.7, 1, t);
    const high: Arm = { up: [0.5, 0.3, 0.75], fore: [-0.05, 0.65, 0.65] };
    const low: Arm = { up: [0.08, -0.45, 0.9], fore: [-0.25, -0.6, 0.8] };
    const a = mixArm(mixArm(mixArm(REACH, high, up), low, down), REACH, back);
    f.armL = a;
    f.armR = a;
    f.chest = 0.14 - up * 0.3 * (1 - down) + down * 0.34 * (1 - back);
    f.spine = 0.16 + down * 0.24 * (1 - back);
    f.headPitch = -0.3;
    f.footL = [0.15, 0.095, 0.24 * down * (1 - back), 0];
    f.footR = [0.15, 0.095, -0.16, 0.1];
  }),
  once('swipeSide', 0.62, (f, t) => {
    const wind = smooth(0, 0.32, t), sweep = smooth(0.34, 0.54, t), back = smooth(0.7, 1, t);
    const out: Arm = { up: [0.95, 0.15, -0.2], fore: [0.75, 0.4, 0.4] };
    const across: Arm = { up: [-0.35, -0.2, 0.9], fore: [-0.85, -0.15, 0.5] };
    f.armR = mixArm(mixArm(mixArm(REACH, out, wind), across, sweep), REACH, back);
    f.armL = mixArm(REACH, CLAW, 0.6);
    f.twist = (0.5 * wind - 1.0 * sweep) * (1 - back);
    f.spine = 0.16 + sweep * 0.2 * (1 - back);
    f.footL = [0.17, 0.095, 0.2, 0];
    f.footR = [0.17, 0.095, -0.18, 0.1];
  }),
  // 飛びかかりの溜め、空中、着地
  once('wind', 0.42, (f, t) => {
    const k = smooth(0, 0.8, t);
    f.hipY = 0.92 - k * 0.3;
    f.pelvis = 0.06 + k * 0.4;
    f.spine = 0.16 + k * 0.25;
    f.headPitch = -0.16 - k * 0.55;
    const back: Arm = { up: [0.45, -0.75, -0.45], fore: [0.2, -0.65, 0.2] };
    f.armL = mixArm(REACH, back, k);
    f.armR = f.armL;
    f.footL = [0.17, 0.095, 0.18 * k, 0];
    f.footR = [0.17, 0.095, -0.22 * k, 0.3 * k];
  }),
  once('fly', 0.55, (f, t) => {
    f.hipY = 0.98;
    f.pelvis = 0.45;
    f.spine = 0.3;
    f.headPitch = -0.7;
    f.headAt = 0.2;
    const a = mixArm(REACH, { up: [0.35, 0.35, 0.86], fore: [-0.05, 0.25, 0.97] }, smooth(0, 0.4, t));
    f.armL = a;
    f.armR = a;
    f.footL = [0.15, 0.42 - t * 0.2, -0.28 + t * 0.35, 0.7];
    f.footR = [0.17, 0.34 - t * 0.15, -0.5 + t * 0.4, 0.9];
  }),
  once('land', 0.75, (f, t) => {
    const k = 1 - smooth(0.25, 1, t);
    f.hipY = 0.92 - k * 0.38;
    f.pelvis = 0.06 + k * 0.6;
    f.spine = 0.16 + k * 0.28;
    f.headPitch = -0.16 - k * 0.5;
    const plant: Arm = { up: [0.35, -0.8, 0.5], fore: [0.05, -0.95, 0.3] };
    f.armL = mixArm(REACH, plant, k);
    f.armR = f.armL;
    f.footL = [0.2, 0.095, 0.2 * k, 0];
    f.footR = [0.2, 0.095, -0.24 * k, 0.4 * k];
  }),
  once('chargeWind', 0.55, (f, t) => {
    const k = smooth(0, 0.7, t);
    f.hipY = 0.92 - k * 0.22;
    f.pelvis = 0.06 + k * 0.3;
    f.spine = 0.16 + k * 0.2;
    f.headPitch = -0.16 - k * 0.3;
    f.twist = sin(t * TAU * 3) * 0.1 * k;
    const wide: Arm = { up: [0.85, -0.5, -0.1], fore: [0.35, -0.6, 0.65] };
    f.armL = mixArm(REACH, wide, k);
    f.armR = f.armL;
    f.footL = [0.2, 0.095, 0.16 * k, 0];
    f.footR = [0.2, 0.095, -0.22 * k, 0.25 * k];
  }),
  // 肩を前にした突進
  loop('charge', 0.55, (f, t) => {
    walk(f, t, 2.4, 0.3, 0.3);
    f.hipY = 0.84 + Math.abs(sin(t * TAU)) * 0.06;
    f.pelvis = 0.38;
    f.spine = 0.34;
    f.chest = 0.2;
    f.headPitch = -0.5;
    f.headAt = 0.2;
    f.armL = { up: [0.75, -0.62, -0.25], fore: [0.25, -0.5, 0.75] };
    f.armR = f.armL;
  }, 2.4),
  loop('stagger', 0.6, (f, t) => {
    const s = sin(t * TAU);
    f.hipY = 0.86 + Math.abs(s) * 0.03;
    f.hipX = s * 0.07;
    f.roll = -s * 0.22;
    f.pelvis = 0.16;
    f.spine = 0.26 + cos(t * TAU) * 0.1;
    f.headRoll = s * 0.4;
    f.armL = { up: [0.75, -0.55 + s * 0.3, 0.25], fore: [0.4, -0.6, 0.6] };
    f.armR = { up: [0.75, -0.55 - s * 0.3, 0.25], fore: [0.4, -0.6, 0.6] };
    f.footL = [0.18, 0.095 + Math.max(0, s) * 0.09, 0.14 + s * 0.1, 0.2];
    f.footR = [0.18, 0.095 + Math.max(0, -s) * 0.09, -0.16 - s * 0.1, 0.2];
  }),
  loop('climb', 0.9, (f, t) => {
    const s = sin(t * TAU);
    f.pelvis = 0.25;
    f.headPitch = -0.6;
    f.armL = { up: [0.3, 0.35 + s * 0.5, 0.75], fore: [0.0, 0.5 + s * 0.4, 0.75] };
    f.armR = { up: [0.3, 0.35 - s * 0.5, 0.75], fore: [0.0, 0.5 - s * 0.4, 0.75] };
    f.footL = [0.16, 0.22 + s * 0.16, 0.16, 0.3];
    f.footR = [0.16, 0.22 - s * 0.16, 0.16, 0.3];
  }),
  // 地面から這い出す
  once('rise', 1.25, (f, t) => {
    const out = smooth(0, 0.72, t), up = smooth(0.55, 1, t);
    f.lock = up;
    f.lift = -0.95 * (1 - out) - (1 - up) * 0.05;
    f.hipY = 0.5 + up * 0.42;
    f.pelvis = 0.7 * (1 - up) + 0.06;
    f.spine = 0.3 - up * 0.14;
    f.headPitch = -0.55 + up * 0.39;
    f.headRoll = sin(t * 17) * 0.2 * (1 - up);
    f.roll = sin(t * 13) * 0.14 * (1 - up);
    const claw: Arm = { up: [0.35, 0.55 - out * 0.7, 0.75], fore: [0.05, -0.15 - out * 0.4, 0.95] };
    f.armL = mixArm(claw, mixArm(HANG, REACH, 0.7), up);
    f.armR = mixArm({ up: [0.45, 0.8 - out * 1.1, 0.4], fore: [0.1, 0.3 - out * 0.8, 0.9] }, mixArm(HANG, REACH, 0.7), up);
  }),
  // ── 倒れ方 ──
  once('fallBack', 0.85, (f, t) => {
    fall(f, t, -1.5, 0.1);
    const k = smooth(0, 0.35, t), rest = smooth(0.6, 1, t);
    f.chest = 0.14 - k * 0.4 * (1 - rest);
    f.headPitch = -0.16 - k * 0.5 + rest * 0.5;
    f.armL = mixArm(mixArm(HANG, { up: [0.8, 0.25, 0.35], fore: [0.55, 0.7, 0.3] }, k), { up: [0.75, 0.6, -0.08], fore: [0.2, 0.98, -0.05] }, rest);
    f.armR = mixArm(mixArm(HANG, { up: [0.7, -0.05, 0.5], fore: [0.4, 0.55, 0.6] }, k), { up: [0.5, -0.86, -0.08], fore: [-0.15, -0.98, 0.05] }, rest);
    f.footL = [0.18, 0.095, 0.2 * k, -0.3 * rest];
    f.footR = [0.22, 0.095, -0.05, -0.2 * rest];
  }),
  once('fallHead', 0.75, (f, t) => {
    fall(f, t, -1.52, -0.2);
    const snap = smooth(0, 0.12, t), rest = smooth(0.55, 1, t);
    f.neck = 0.1 - snap * 0.6 * (1 - rest);
    f.headPitch = -0.16 - snap * 0.8 * (1 - rest * 0.7);
    f.headRoll = snap * 0.4;
    f.twist = snap * 0.5;
    f.armL = mixArm(mixArm(HANG, { up: [0.9, -0.1, -0.35], fore: [0.8, 0.5, 0] }, snap), { up: [0.95, -0.3, -0.05], fore: [0.6, 0.8, -0.05] }, rest);
    f.armR = mixArm(mixArm(HANG, { up: [0.6, -0.7, -0.35], fore: [0.5, -0.5, 0.2] }, snap), { up: [0.35, -0.94, -0.06], fore: [0.05, -1, 0] }, rest);
  }),
  once('fallFront', 0.85, (f, t) => {
    fall(f, t, 1.5, -0.08);
    const k = smooth(0, 0.5, t), rest = smooth(0.65, 1, t);
    f.spine = 0.16 + k * 0.2 * (1 - rest);
    f.headPitch = -0.16 - rest * 0.35;
    f.headRoll = rest * 0.6;
    const a = mixArm(HANG, { up: [0.45, 0.25, 0.85], fore: [0.2, 0.75, 0.6] }, k);
    f.armL = mixArm(a, { up: [0.6, 0.8, 0.06], fore: [-0.2, 0.98, 0.04] }, rest);
    f.armR = mixArm(a, { up: [0.5, -0.85, 0.06], fore: [0.25, -0.95, 0] }, rest);
    f.footL = [0.16, 0.095, -0.2 * k, 0.6 * rest];
    f.footR = [0.2, 0.095, 0.02, 0.4 * rest];
  }),
  once('fallLeft', 0.8, (f, t) => {
    fall(f, t, 0.15, -1.48);
    const k = smooth(0, 0.4, t);
    f.roll = -0.25 * k * (1 - smooth(0.7, 1, t));
    f.headRoll = -0.4 * k;
    f.armL = mixArm(HANG, { up: [0.5, 0.7, 0.4], fore: [0.2, 0.9, 0.35] }, k);
    f.armR = mixArm(HANG, { up: [0.15, -0.6, 0.75], fore: [-0.5, -0.4, 0.75] }, k);
    f.footL = [0.18, 0.095, 0.24 * k, 0];
    f.footR = [0.1, 0.095, -0.2 * k, 0];
  }),
  once('fallRight', 0.8, (f, t) => {
    fall(f, t, -0.15, 1.48);
    const k = smooth(0, 0.4, t);
    f.roll = 0.25 * k * (1 - smooth(0.7, 1, t));
    f.headRoll = 0.4 * k;
    f.armR = mixArm(HANG, { up: [0.5, 0.7, 0.4], fore: [0.2, 0.9, 0.35] }, k);
    f.armL = mixArm(HANG, { up: [0.15, -0.6, 0.75], fore: [-0.5, -0.4, 0.75] }, k);
    f.footL = [0.1, 0.095, -0.2 * k, 0];
    f.footR = [0.18, 0.095, 0.24 * k, 0];
  }),
  // 膝から崩れて、前へ突っ伏す
  once('collapse', 1.0, (f, t) => {
    const knees = smooth(0, 0.45, t), prone = smooth(0.4, 0.95, t);
    f.lock = 0;
    f.hipY = 0.92 - knees * 0.46 - prone * 0.31;
    f.hipZ = knees * 0.06 - prone * 0.12;
    f.pelvis = 0.06 + prone * 1.4;
    f.spine = 0.16 + knees * 0.1 - prone * 0.14;
    f.chest = 0.14 - prone * 0.1;
    f.headPitch = -0.16 + knees * 0.4 - prone * 0.65;
    f.headRoll = prone * 0.7;
    const a = mixArm(HANG, { up: [0.55, -0.3, 0.75], fore: [-0.1, -0.15, 0.95] }, prone);
    f.armL = a;
    f.armR = mixArm(HANG, { up: [0.65, -0.65, -0.35], fore: [0.3, -0.45, -0.8] }, prone);
    f.footL = [0.15, 0.08, -0.32 * knees - prone * 0.18, knees * 1.2];
    f.footR = [0.19, 0.08, -0.26 * knees - prone * 0.24, knees * 1.2];
  }),
  // 這っていた個体は、その場へ伏せる
  once('crawlDie', 0.6, (f, t) => {
    const k = smooth(0, 0.8, t);
    f.lock = 0;
    f.hipY = 0.46 - k * 0.33;
    f.pelvis = 1.1 + k * 0.4;
    f.spine = 0.22 - k * 0.18;
    f.chest = 0.12 - k * 0.1;
    f.hipZ = 0.2;
    f.headPitch = -1.3 + k * 0.8;
    f.headRoll = k * 0.8;
    f.armL = { up: [0.6, -0.6 + k * 0.45, 0.6], fore: [0, -0.9 + k * 0.8, 0.5] };
    f.armR = { up: [0.5, -0.7 + k * 0.4, 0.4], fore: [-0.2, -0.9 + k * 0.7, 0.4] };
    f.footL = [0.2, 0.09, -0.62, 1.3];
    f.footR = [0.24, 0.09, -0.6, 1.3];
  }),
];

export interface ZombieClip {
  readonly first: number;
  readonly frames: number;
  readonly loop: boolean;
  readonly seconds: number;
  readonly stride: number;
}

// ── 組み立て(焼く時だけ動く) ──
const Q = NAMES.map(() => new THREE.Quaternion());
const P = NAMES.map(() => new THREE.Vector3());
const EULER = new THREE.Euler(0, 0, 0, 'YZX');
const LOCAL = new THREE.Quaternion();
const V = new THREE.Vector3();
const W = new THREE.Vector3();
const X = new THREE.Vector3();

/** 親に続けて、前へ pitch、右へ roll、右へ yaw */
function bend(b: number, pitch: number, roll: number, yaw: number): void {
  const parent = PARENT[b]!;
  LOCAL.setFromEuler(EULER.set(-pitch, -yaw, -roll));
  Q[b]!.copy(parent < 0 ? LOCAL.identity().setFromEuler(EULER) : Q[parent]!);
  if (parent >= 0) Q[b]!.multiply(LOCAL);
  if (parent >= 0) P[b]!.copy(BIND[b]!).sub(BIND[parent]!).applyQuaternion(Q[parent]!).add(P[parent]!);
}

function child(b: number): void {
  const parent = PARENT[b]!;
  P[b]!.copy(BIND[b]!).sub(BIND[parent]!).applyQuaternion(Q[parent]!).add(P[parent]!);
}

/** 骨 b の、元の姿勢で to を指していた向きを dir へ向ける */
function aim(b: number, to: THREE.Vector3, dir: THREE.Vector3, carry: THREE.Quaternion): void {
  W.copy(to).sub(BIND[b]!).normalize().applyQuaternion(carry);
  Q[b]!.setFromUnitVectors(W, V.copy(dir).normalize()).multiply(carry);
}

const DIR = new THREE.Vector3();
const TIP = new THREE.Vector3();

function arm(side: 'l' | 'r', pose: Arm): void {
  const s = side === 'r' ? 1 : -1;
  const clav = id(`clavicle_${side}`), up = id(`upper_arm_${side}`), fore = id(`forearm_${side}`), hand = id(`hand_${side}`);
  child(clav);
  Q[clav]!.copy(Q[SPINE2]!);
  child(up);
  DIR.set(pose.up[0] * s, pose.up[1], -pose.up[2]).applyQuaternion(Q[SPINE2]!);
  aim(up, BIND[fore]!, DIR, Q[SPINE2]!);
  child(fore);
  DIR.set(pose.fore[0] * s, pose.fore[1], -pose.fore[2]).applyQuaternion(Q[SPINE2]!);
  aim(fore, BIND[hand]!, DIR, Q[up]!);
  child(hand);
  // 指は少し垂らす
  Q[hand]!.setFromAxisAngle(X.set(1, 0, 0).applyQuaternion(Q[SPINE2]!), -0.25).multiply(Q[fore]!);
}

function leg(side: 'l' | 'r', foot: Foot): void {
  const s = side === 'r' ? 1 : -1;
  const thigh = id(`thigh_${side}`), shin = id(`shin_${side}`), ankle = id(`foot_${side}`), toe = id(`toe_${side}`);
  child(thigh);
  TIP.set(foot[0] * s, foot[1], -foot[2]);
  const a = BIND[shin]!.distanceTo(BIND[thigh]!), b = BIND[ankle]!.distanceTo(BIND[shin]!);
  DIR.copy(TIP).sub(P[thigh]!);
  const d = THREE.MathUtils.clamp(DIR.length(), 0.18, a + b - 0.003);
  DIR.normalize();
  // 膝は前(-Z)へ出す
  X.set(s * 0.12, 0, -1);
  X.addScaledVector(DIR, -X.dot(DIR)).normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  const knee = new THREE.Vector3().copy(P[thigh]!).addScaledVector(DIR, along).addScaledVector(X, out);
  const end = new THREE.Vector3().copy(P[thigh]!).addScaledVector(DIR, d);
  aim(thigh, BIND[shin]!, knee.clone().sub(P[thigh]!), Q[PELVIS]!);
  child(shin);
  aim(shin, BIND[ankle]!, end.sub(P[shin]!), Q[thigh]!);
  child(ankle);
  Q[ankle]!.setFromEuler(EULER.set(-foot[3], -s * 0.12, 0));
  child(toe);
  Q[toe]!.copy(Q[ankle]!);
}

function torso(f: Frame): void {
  P[PELVIS]!.set(f.hipX, f.hipY, f.hipZ);
  Q[PELVIS]!.setFromEuler(EULER.set(-f.pelvis, -f.twist * -0.3, -f.roll * 0.3));
  bend(SPINE1, f.spine, f.roll * 0.4, f.twist * 0.4);
  bend(SPINE2, f.chest, f.roll * 0.3, f.twist * 0.6);
  bend(NECK, f.neck, -f.roll * 0.4, -f.twist * 0.4);
  // 顔は俯かせず、相手の方へ向ける
  bend(HEAD, f.headPitch - 0.16 * f.lock, f.headRoll, -f.twist * 0.4);
}

/** 頭の中心(元の姿勢で首の付け根の 11.5cm 上) */
const headCenter = (out: THREE.Vector3): THREE.Vector3 => out.set(0, 0.115, 0).applyQuaternion(Q[HEAD]!).add(P[HEAD]!);

function solve(f: Frame): void {
  torso(f);
  if (f.lock > 0) {
    headCenter(V);
    f.hipX -= V.x * f.lock * 0.8;
    f.hipZ += (-f.headAt - V.z) * f.lock;
    torso(f);
  }
  arm('l', f.armL);
  arm('r', f.armR);
  leg('l', f.footL);
  leg('r', f.footR);
}

const MATRIX = new THREE.Matrix4();
const TILT = new THREE.Quaternion();
const ONE = new THREE.Vector3(1, 1, 1);

function write(poses: PoseTexture, row: number, f: Frame): void {
  TILT.setFromEuler(EULER.set(-f.tip, 0, -f.tipRoll));
  for (let b = 0; b < NAMES.length; b += 1) {
    V.copy(P[b]!).applyQuaternion(TILT);
    V.y += f.lift;
    V.z -= f.slide;
    LOCAL.copy(TILT).multiply(Q[b]!);
    MATRIX.compose(V, LOCAL, ONE);
    MATRIX.multiply(TILT_BIND.makeTranslation(-BIND[b]!.x, -BIND[b]!.y, -BIND[b]!.z));
    poses.setMatrix(row, b, MATRIX);
  }
}
const TILT_BIND = new THREE.Matrix4();

/** 姿勢を1つ組み立てて、頭の中心の位置を返す(検査用) */
export function zombieHeadAt(name: ZombieClipName, t: number, out: THREE.Vector3): THREE.Vector3 {
  const clip = ZOMBIE_CLIPS.find((c) => c.name === name)!;
  const f = base();
  clip.pose(f, t);
  solve(f);
  headCenter(out).applyQuaternion(TILT.setFromEuler(EULER.set(-f.tip, 0, -f.tipRoll)));
  out.y += f.lift;
  return out;
}

export function bakeZombieClips(): { poses: PoseTexture; clips: Record<ZombieClipName, ZombieClip> } {
  const rows = ZOMBIE_CLIPS.reduce((a, c) => a + c.frames, 0);
  const poses = new PoseTexture(NAMES.length, rows);
  const clips = {} as Record<ZombieClipName, ZombieClip>;
  let first = 0;
  for (const def of ZOMBIE_CLIPS) {
    clips[def.name] = { first, frames: def.frames, loop: def.loop, seconds: def.seconds, stride: def.stride ?? 0 };
    for (let i = 0; i < def.frames; i += 1) {
      const f = base();
      def.pose(f, def.loop ? i / def.frames : i / (def.frames - 1));
      solve(f);
      write(poses, first + i, f);
    }
    first += def.frames;
  }
  poses.commit();
  return { poses, clips };
}
