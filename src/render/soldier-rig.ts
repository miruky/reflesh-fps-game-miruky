import type { BotAction } from '../game/bot-motion';
import type { PoseTexture } from './skinned-crowd';
import skeleton from './soldier-skeleton.json';

// 兵士の姿勢を、録画した動きではなく式で作る。足は地面の同じ所を踏み続け、手は銃から離れない。
// 座標は体の中(右 +X、上 +Y、前 -Z、足元が原点)。角度は左回りが正、上向きが正。

export const SOLDIER_BONES: readonly string[] = skeleton.bones.map((bone) => bone.name);
export const SOLDIER_BONE_COUNT = SOLDIER_BONES.length;

const id = (name: string): number => {
  const i = SOLDIER_BONES.indexOf(name);
  if (i < 0) throw new Error(`兵士の骨 ${name} が無い`);
  return i;
};
const PELVIS = id('pelvis');
const SPINE1 = id('spine_01');
const SPINE2 = id('spine_02');
const NECK = id('neck');
const HEAD = id('head');
const WEAPON = id('weapon');
const MAG = id('magazine');
const PROP = id('prop');
const CLAV = [id('clavicle_l'), id('clavicle_r')] as const;
const UARM = [id('upper_arm_l'), id('upper_arm_r')] as const;
const FARM = [id('forearm_l'), id('forearm_r')] as const;
const HAND = [id('hand_l'), id('hand_r')] as const;
const THIGH = [id('thigh_l'), id('thigh_r')] as const;
const SHIN = [id('shin_l'), id('shin_r')] as const;
const FOOT = [id('foot_l'), id('foot_r')] as const;
const TOE = [id('toe_l'), id('toe_r')] as const;

const BIND = new Float64Array(SOLDIER_BONE_COUNT * 3);
skeleton.bones.forEach((bone, i) => BIND.set(bone.at, i * 3));
export const SOLDIER_BIND: Readonly<Float64Array> = BIND;

const span = (a: number, b: number): number => Math.hypot(
  BIND[a * 3]! - BIND[b * 3]!, BIND[a * 3 + 1]! - BIND[b * 3 + 1]!, BIND[a * 3 + 2]! - BIND[b * 3 + 2]!,
);
const L_THIGH = span(THIGH[1], SHIN[1]);
const L_SHIN = span(SHIN[1], FOOT[1]);
const L_UPPER = span(UARM[1], FARM[1]);
const L_FORE = span(FARM[1], HAND[1]);
const ANKLE_Y = BIND[FOOT[1] * 3 + 1]!;
const BALL_Y = ANKLE_Y - BIND[TOE[1] * 3 + 1]!;
const BALL_Z = BIND[FOOT[1] * 3 + 2]! - BIND[TOE[1] * 3 + 2]!;
const [GRIP_D, GRIP_N] = skeleton.gripInHand as [number, number];

// ── 計算の置き場。1体ずつ順に使い回す ──
const R = new Float64Array(SOLDIER_BONE_COUNT * 9);
const P = new Float64Array(SOLDIER_BONE_COUNT * 3);
const M = new Float64Array(9);
const BASIS: Float64Array[] = [];

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** 0.5刻みの速さごとの exp(-速さ * dt)。1体で何十回も使うので、dt が変わった時だけ作り直す。速さは0.5の倍数で渡す */
const KEEP = new Float64Array(96).fill(1);
let keepDt = 0;
function setKeep(dt: number): void {
  if (dt === keepDt) return;
  keepDt = dt;
  const one = Math.exp(-0.5 * dt);
  for (let i = 1; i < KEEP.length; i += 1) KEEP[i] = KEEP[i - 1]! * one;
}
const keep = (rate: number): number => KEEP[rate * 2]!;
const damp = (cur: number, to: number, rate: number): number => to + (cur - to) * KEEP[rate * 2]!;
const len2 = (x: number, y: number): number => Math.sqrt(x * x + y * y);
const len3 = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);
export const wrapAngle = (a: number): number => {
  let x = a % (Math.PI * 2);
  if (x > Math.PI) x -= Math.PI * 2;
  else if (x < -Math.PI) x += Math.PI * 2;
  return x;
};
const pulse = (a: number, b: number, c: number, d: number, x: number): number => smooth(a, b, x) * (1 - smooth(c, d, x));

/** o から9個へ、左右の向き→上下の向き→傾きの順の回転を書く */
function setYpr(out: Float64Array, o: number, yaw: number, pitch: number, roll: number): void {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(pitch), sx = Math.sin(pitch), cz = Math.cos(roll), sz = Math.sin(roll);
  out[o] = cy * cz + sy * sx * sz;
  out[o + 1] = -cy * sz + sy * sx * cz;
  out[o + 2] = sy * cx;
  out[o + 3] = cx * sz;
  out[o + 4] = cx * cz;
  out[o + 5] = -sx;
  out[o + 6] = -sy * cz + cy * sx * sz;
  out[o + 7] = sy * sz + cy * sx * cz;
  out[o + 8] = cy * cx;
}

function mulInto(out: Float64Array, o: number, a: Float64Array, ao: number, b: Float64Array, bo: number): void {
  for (let r = 0; r < 3; r += 1) {
    const x = a[ao + r * 3]!, y = a[ao + r * 3 + 1]!, z = a[ao + r * 3 + 2]!;
    for (let c = 0; c < 3; c += 1) out[o + r * 3 + c] = x * b[bo + c]! + y * b[bo + 3 + c]! + z * b[bo + 6 + c]!;
  }
}

/** 親の回転に沿って、子の付け根を置く */
function hang(child: number, parent: number): void {
  const x = BIND[child * 3]! - BIND[parent * 3]!, y = BIND[child * 3 + 1]! - BIND[parent * 3 + 1]!, z = BIND[child * 3 + 2]! - BIND[parent * 3 + 2]!;
  const o = parent * 9;
  P[child * 3] = P[parent * 3]! + R[o]! * x + R[o + 1]! * y + R[o + 2]! * z;
  P[child * 3 + 1] = P[parent * 3 + 1]! + R[o + 3]! * x + R[o + 4]! * y + R[o + 5]! * z;
  P[child * 3 + 2] = P[parent * 3 + 2]! + R[o + 6]! * x + R[o + 7]! * y + R[o + 8]! * z;
}

/** 棒の向き d と、曲がる側 p から、列が (d, 曲がる側, 横) の枠を作る */
function basis(out: Float64Array, dx: number, dy: number, dz: number, px: number, py: number, pz: number): void {
  const k = px * dx + py * dy + pz * dz;
  let nx = px - k * dx, ny = py - k * dy, nz = pz - k * dz;
  let l = len3(nx, ny, nz);
  if (l < 1e-5) {
    // 棒と曲がる側が重なった。どちらでもない向きで決める
    nx = -dy * dx; ny = 1 - dy * dy; nz = -dy * dz;
    l = len3(nx, ny, nz);
    if (l < 1e-5) { nx = 1; ny = 0; nz = 0; l = 1; }
  }
  nx /= l; ny /= l; nz /= l;
  out[0] = dx; out[3] = dy; out[6] = dz;
  out[1] = nx; out[4] = ny; out[7] = nz;
  out[2] = dy * nz - dz * ny;
  out[5] = dz * nx - dx * nz;
  out[8] = dx * ny - dy * nx;
}

/** out = a * 転置(b) */
function mulTranspose(out: Float64Array, o: number, a: Float64Array, b: Float64Array): void {
  for (let r = 0; r < 9; r += 3) {
    const x = a[r]!, y = a[r + 1]!, z = a[r + 2]!;
    out[o + r] = x * b[0]! + y * b[1]! + z * b[2]!;
    out[o + r + 1] = x * b[3]! + y * b[4]! + z * b[5]!;
    out[o + r + 2] = x * b[6]! + y * b[7]! + z * b[8]!;
  }
}

function bindBasis(bone: number, end: number, pole: number): void {
  const l = span(bone, end);
  const b = new Float64Array(9);
  basis(
    b,
    (BIND[end * 3]! - BIND[bone * 3]!) / l, (BIND[end * 3 + 1]! - BIND[bone * 3 + 1]!) / l, (BIND[end * 3 + 2]! - BIND[bone * 3 + 2]!) / l,
    0, 0, pole,
  );
  BASIS[bone] = b;
}
for (const s of [0, 1] as const) {
  bindBasis(THIGH[s], SHIN[s], -1); // 膝は前へ
  bindBasis(SHIN[s], FOOT[s], -1);
  bindBasis(UARM[s], FARM[s], 1); // 肘は後ろへ
  bindBasis(FARM[s], HAND[s], 1);
  const sign = s === 0 ? -1 : 1;
  const { finger, palm, thumb } = skeleton.handRight;
  const b = new Float64Array(9);
  [finger, palm, thumb].forEach((axis, c) => {
    b[c] = axis[0]! * sign;
    b[3 + c] = axis[1]!;
    b[6 + c] = axis[2]!;
  });
  BASIS[HAND[s]] = b;
}

/** 骨 bone を、付け根から向き d へ伸ばし、曲がる側を p に合わせる */
function aimBone(rot: Float64Array, bone: number, dx: number, dy: number, dz: number, px: number, py: number, pz: number): void {
  basis(M, dx, dy, dz, px, py, pz);
  mulTranspose(rot, bone * 9, M, BASIS[bone]!);
}

/** 2本の骨で、付け根(置き済み)から t へ届かせる。届かない時は伸びきる */
function reach(up: number, low: number, end: number, l1: number, l2: number, tx: number, ty: number, tz: number, px: number, py: number, pz: number): void {
  const sx = P[up * 3]!, sy = P[up * 3 + 1]!, sz = P[up * 3 + 2]!;
  let dx = tx - sx, dy = ty - sy, dz = tz - sz;
  const raw = len3(dx, dy, dz) || 1e-6;
  const d = clamp(raw, Math.abs(l1 - l2) + 0.06, (l1 + l2) * 0.9985);
  dx /= raw; dy /= raw; dz /= raw;
  const a = (l1 * l1 + d * d - l2 * l2) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const k = px * dx + py * dy + pz * dz;
  let nx = px - k * dx, ny = py - k * dy, nz = pz - k * dz;
  const l = len3(nx, ny, nz) || 1e-6;
  nx /= l; ny /= l; nz /= l;
  const mx = dx * a + nx * h, my = dy * a + ny * h, mz = dz * a + nz * h;
  P[low * 3] = sx + mx;
  P[low * 3 + 1] = sy + my;
  P[low * 3 + 2] = sz + mz;
  const ex = dx * d, ey = dy * d, ez = dz * d;
  P[end * 3] = sx + ex;
  P[end * 3 + 1] = sy + ey;
  P[end * 3 + 2] = sz + ez;
  // 骨に直角な向きを、曲げる面の中で作る。n をそのまま使うと、深く曲げた時に骨が軸まわりに半回転する
  const ua = a / l1, uh = h / l1, la = (d - a) / l2, lh = h / l2;
  aimBone(R, up, mx / l1, my / l1, mz / l1, nx * ua - dx * uh, ny * ua - dy * uh, nz * ua - dz * uh);
  aimBone(R, low, (ex - mx) / l2, (ey - my) / l2, (ez - mz) / l2, nx * la + dx * lh, ny * la + dy * lh, nz * la + dz * lh);
}

/** 頂点シェーダーが読む行へ書く。hidden の骨は大きさ0にして消す */
export function writeSoldierPose(poses: PoseTexture, row: number, rot: Float64Array, pos: Float64Array, hideProp: boolean, hideMag = false): void {
  const { data } = poses;
  let o = poses.offset(row);
  for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1, o += 12) {
    const hidden = (b === PROP && hideProp) || (b === MAG && hideMag);
    const bx = BIND[b * 3]!, by = BIND[b * 3 + 1]!, bz = BIND[b * 3 + 2]!;
    for (let r = 0; r < 3; r += 1) {
      const i = b * 9 + r * 3;
      const x = hidden ? 0 : rot[i]!, y = hidden ? 0 : rot[i + 1]!, z = hidden ? 0 : rot[i + 2]!;
      data[o + r * 4] = x;
      data[o + r * 4 + 1] = y;
      data[o + r * 4 + 2] = z;
      data[o + r * 4 + 3] = pos[b * 3 + r]! - (x * bx + y * by + z * bz);
    }
  }
}

export interface SoldierInput {
  /** 体の向き(Bot.group.rotation.y) */
  yaw: number;
  /** ワールドの速度 */
  vx: number;
  vy: number;
  vz: number;
  grounded: boolean;
  action: BotAction;
  actionS: number;
  actionLenS: number;
  crouch: number;
  lean: number;
  aimYaw: number;
  aimPitch: number;
  aim: number;
  sprint: boolean;
  reload: number;
  thrown: number;
  melee: number;
  suppressed: number;
  /** 0=見回り 1=交戦中 */
  combat: number;
  /** 巨躯。突進は前のめり、跳躍は振りかぶり、着地と殴りは叩きつけにする */
  heavy?: boolean;
  /** 左手を上げて前へ振る合図の進み具合 0..1。-1 なら出していない */
  signal: number;
  /** 合図を送る相手の向き(体の向きからの角度、左が正) */
  signalYaw: number;
  /** 立って見せる時の姿。無ければ戦う構え */
  stance: SoldierStance | null;
  /** 前に姿勢を作ってから体が動いた量(ワールド)。NaN なら速さから求める */
  mx: number;
  my: number;
  mz: number;
}

/** 表彰の立ち姿。位置は肩の高さの中心から(右 +X、上 +Y、前 -Z)、角度は左回りと上向きが正 */
export interface SoldierStance {
  /** 銃の位置と、左右、上下、傾き */
  readonly gun: readonly [number, number, number, number, number, number];
  /** 左手を銃から離して置く所と、指の向き、手のひらの向き。無ければ銃を支える */
  readonly left?: readonly [x: number, y: number, z: number, fx: number, fy: number, fz: number, px: number, py: number, pz: number];
  readonly chest: readonly [yaw: number, pitch: number, roll: number];
  readonly head: readonly [yaw: number, pitch: number, roll: number];
  /** 腰を片方の足へ寄せる量(右が正) */
  readonly hip: number;
}

export function createSoldierInput(): SoldierInput {
  return {
    yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, action: 'ground', actionS: 0, actionLenS: 0,
    crouch: 0, lean: 0, aimYaw: 0, aimPitch: 0, aim: 0, sprint: false,
    reload: -1, thrown: -1, melee: -1, suppressed: 0, combat: 0, signal: -1, signalYaw: 0, stance: null, mx: Number.NaN, my: 0, mz: 0,
  };
}

/** 銃の構え。肩の高さの中心からの位置と、体の向きからの角度 */
type Hold = readonly [x: number, y: number, z: number, yaw: number, pitch: number, roll: number];
const HOLD_AIM: Hold = [0.088, 0.052, -0.232, 0, 0, 0];
const HOLD_RUN: Hold = [0.125, -0.19, -0.225, 0.72, -0.16, -0.25];
/** 人によって持ち方が違う。銃口を下げる、上げる、胸の前で横に抱える */
const HOLDS_READY: readonly Hold[] = [[0.105, -0.13, -0.245, 0.3, -0.55, -0.12], [0.1, -0.15, -0.225, 0.42, 0.5, -0.22], [0.1, -0.05, -0.215, 0.14, -0.24, -0.06]];
const HOLDS_RELAX: readonly Hold[] = [[0.11, -0.27, -0.2, 0.6, -0.78, -0.2], [0.12, -0.24, -0.2, 0.62, 0.55, -0.25], [0.13, -0.3, -0.19, 1.05, 0.06, -0.15]];
const HOLDS_SPRINT: readonly Hold[] = [[0.165, -0.27, -0.2, 0.95, 0.52, -0.1], [0.15, -0.27, -0.2, 0.82, -0.52, -0.25], [0.17, -0.25, -0.18, 1.12, 0.2, -0.2]];
const HOLD_RELOAD: Hold = [0.1, -0.075, -0.265, 0.42, 0.26, -0.5];
const HOLD_THROW: Hold = [0.0, -0.24, -0.25, 0.75, -0.5, -0.3];
/** 巨躯: 突進で脇に抱える、頭の上へ振りかぶる、地面へ叩きつける */
const HOLD_RAM: Hold = [0.2, -0.34, -0.12, 1.25, -0.2, -0.3];
const HOLD_OVER: Hold = [0.04, 0.34, -0.12, 0.05, 1.25, 0];
const HOLD_SLAM: Hold = [0.04, -0.42, -0.42, 0.05, -1.15, 0];

const hold = new Float64Array(6);
const blendHold = (to: Hold, w: number): void => {
  if (w <= 0) return;
  for (let i = 0; i < 6; i += 1) hold[i] = hold[i]! + (to[i]! - hold[i]!) * w;
};

const foot = new Float64Array(5); // 横、高さ、前、つま先の下がり、向き

/** 足1本。位置は体の足元から足首の真下までの、ワールドの向きのずれ。着いている間は地面の同じ所に残る */
class Foot {
  x = 0;
  z = 0;
  y = 0;
  pitch = 0;
  yaw = 0;
  /** 振り出しの進み。-1 なら地面に着いている */
  u = -1;
  /** 踏み出した所 */
  x0 = 0;
  z0 = 0;
  y0 = 0;
  pitch0 = 0;
  /** 脚の向きから見た、踏み出した時の向き */
  yaw0 = 0;
  lift = 0;
  /** 宙の形まで混ぜた、最後に見せた位置。着地はここから始める */
  sx = 0;
  sz = 0;
  sp = 0;
  syaw = 0;
  /** 1歩の速さ(1/秒)。0 なら走る拍に合わせる */
  rate = 0;
}
const AT = { x: 0, z: 0, pitch: 0, yaw: 0 };

/** 宙にいる間の足。踏み切り、頂点、着地の直前の [横, 高さ, 前, つま先の下がり]。先の足、後の足の順 */
type AirKeys = readonly (readonly [number, number, number, number])[];
const AIR: readonly (readonly [AirKeys, AirKeys])[] = [
  // 走り幅跳びのように脚を開く
  [[[0.1, 0.34, 0.22, 0.25], [0.1, 0.3, 0.44, -0.1], [0.12, 0.04, 0.3, -0.2]], [[0.1, 0.04, -0.46, 1], [0.11, 0.42, -0.3, 1.3], [0.12, 0.24, 0.02, 0.4]]],
  // 両膝を引き上げる
  [[[0.13, 0.04, 0.04, 1], [0.16, 0.46, 0.2, 0.35], [0.17, 0.02, 0.17, 0.2]], [[0.13, 0.04, -0.08, 1.05], [0.15, 0.42, -0.06, 0.8], [0.17, 0.02, -0.12, 0.45]]],
  // 片膝だけを高く上げる
  [[[0.1, 0.38, 0.14, 0.5], [0.13, 0.52, 0.26, 0.4], [0.13, 0.06, 0.24, 0]], [[0.1, 0.03, -0.3, 1.1], [0.1, 0.16, -0.26, 1.15], [0.13, 0.04, -0.14, 0.6]]],
];
const airAt = (keys: AirKeys, c: number, w: number): number => (w < 0.5 ? mix(keys[0]![c]!, keys[1]![c]!, smooth(0, 0.5, w)) : mix(keys[1]![c]!, keys[2]![c]!, smooth(0.5, 1, w)));

/** 腰から脚の付け根までの高さの差と、伸ばした脚の長さ */
const HIP_DROP = BIND[PELVIS * 3 + 1]! - BIND[THIGH[1] * 3 + 1]!;
const HIP_X = BIND[THIGH[1] * 3]!;
const L_LEG = (L_THIGH + L_SHIN) * 0.998;
const LEG_REACH = 0.74; // 体の真下からこれより離れた足は、踏み替える

/** 1人分の動きの状態。update() で進めると、姿勢が POSE に入る */
export class SoldierRig {
  private phase = Math.random();
  private clock = Math.random() * 60;
  private speed = 0;
  /** ならした速度。ワールドと、体の向き(前、右) */
  private wx = 0;
  private wz = 0;
  private vf = 0;
  private vr = 0;
  private fromX = Number.NaN;
  private fromZ = 0;
  private back = false;
  private going = false;
  private yaw = 0;
  private legYaw = Number.NaN;
  /** 止まっている時の、足の並びの向き */
  private stanceYaw = 0;
  /** 体の向きが急に変わった時に、遅れて付いていく胸の向き */
  private chest = 0;
  private readonly feet = [new Foot(), new Foot()] as const;
  /** 前に出ている足。宙にいる間と、撃たれてよろけた時に使う */
  private ahead: 0 | 1 = 0;
  private sag = 0;
  private loose = false;
  private aim = 0;
  /** 体から見た、顔と銃の向き。真後ろを通って左右が入れ替わる時に、一瞬で振れないようにする */
  private aimRel = 0;
  private combat = 0;
  private sprint = 0;
  private ram = 0;
  private smashUp = 0;
  private smashDown = 0;
  private crouch = 0;
  private lean = 0;
  private air = 0;
  private airKind = 0;
  private airW = 0;
  private slide = 0;
  /** 滑り込みの進み具合と、伸ばす足 */
  private slideU = 0;
  private slideLeg: 0 | 1 = 0;
  private vault = 0;
  private climb = 0;
  private dodge = 0;
  private dodgeSide = 1;
  private rising = 0;
  private wasAir = false;
  private fallSpeed = 0;
  private reload = 0;
  private reloadAt = -1;
  private thrown = 0;
  private dip = 0;
  private dipV = 0;
  private kick = 0;
  private kickV = 0;
  private rise = 0;
  private riseV = 0;
  private swerve = 0;
  private swerveV = 0;
  /** 走り出し、止まる時、曲がる時の体の傾き。前と右が正 */
  private tiltF = 0;
  private tiltFV = 0;
  private tiltR = 0;
  private tiltRV = 0;
  private readonly hit = new Float64Array(6); // 前後、傾き、ひねりと、それぞれの速さ
  private headHit = 0;
  private headHitV = 0;
  /** 撃たれて押された向き(ワールド)。足もこの分だけ踏み直す */
  private shoveX = 0;
  private shoveZ = 0;
  private look = 0;
  private lookTo = 0;
  private lookLeft = 1;
  /** 立っている間の重心の寄せと、時々の足の踏み直し */
  private shift = 0;
  private shiftTo = 0;
  private shiftLeft = 1;
  private fidget = 0;
  private readonly seed = Math.random();
  // 体の癖。歩幅、腰の高さ、前かがみ、足の開き、腕の振り、弾み、持ち方
  private readonly pace = 0.93 + Math.random() * 0.15;
  private readonly low = Math.random() * 0.04;
  private readonly hunch = (Math.random() - 0.5) * 0.15;
  private readonly wide = 0.92 + Math.random() * 0.36;
  private readonly pump = 0.7 + Math.random() * 0.9;
  private readonly bounce = 0.8 + Math.random() * 0.5;
  private readonly ready = HOLDS_READY[Math.floor(Math.random() * HOLDS_READY.length)]!;
  private readonly relax = HOLDS_RELAX[Math.floor(Math.random() * HOLDS_RELAX.length)]!;
  private readonly carry = HOLDS_SPRINT[Math.floor(Math.random() * HOLDS_SPRINT.length)]!;
  /** 立ち姿の今の値: 銃6、左手9、左手の重み、胸3、頭3、腰。姿が変わる時も滑らかに移る */
  private readonly pose = new Float64Array(23);
  private posed = 0;
  /** 合図の重みと進み具合。途中でやめても、その形から戻る */
  private signalW = 0;
  private signalU = 0;
  private readonly turnThrow = new Float64Array(4);
  private readonly turnReload = new Float64Array(4);
  private readonly turnVault = new Float64Array(4);
  private readonly turnPose = new Float64Array(4);
  private readonly turnSignal = new Float64Array(4);
  propHidden = true;
  magHidden = false;

  /** 支え手を置く、握把からの距離 */
  constructor(public support = 0.27) {}

  reset(yaw: number): void {
    this.legYaw = this.stanceYaw = this.chest = this.yaw = yaw;
    this.speed = this.wx = this.wz = this.vf = this.vr = this.dip = this.dipV = this.air = this.slide = this.vault = this.climb = this.dodge = 0;
    this.kick = this.kickV = this.rise = this.riseV = this.swerve = this.swerveV = this.headHit = this.headHitV = this.reload = this.thrown = 0;
    this.tiltF = this.tiltFV = this.tiltR = this.tiltRV = this.shoveX = this.shoveZ = this.sag = this.fidget = 0;
    this.fromX = Number.NaN;
    this.wasAir = this.going = this.loose = false;
    this.hit.fill(0);
    this.plant();
  }

  shot(): void {
    this.kickV += 2.1;
    this.riseV += 2.7;
    this.swerveV += (Math.random() - 0.42) * 2.4;
  }

  /** 撃たれた。side は弾が来た向き(体の向きからの角度、左が正)、power は 0..1 */
  struck(side: number, power: number, head: boolean): void {
    const { hit } = this;
    const fb = Math.cos(side), lr = Math.sin(side);
    // 続けて当たっても、体が折れるほどは曲がらない
    hit[3] = clamp(hit[3]! + fb * 10 * power, -10, 10);
    hit[4] = clamp(hit[4]! - lr * 8.5 * power, -8.5, 8.5);
    hit[5] = clamp(hit[5]! + (Math.random() < 0.5 ? 1 : -1) * 9 * power * (0.6 + 0.4 * Math.abs(lr)), -9, 9);
    this.dipV -= 1.5 * power;
    // 胴に当たると、首は胴に遅れて前へ残る
    this.headHitV = clamp(this.headHitV + (head ? 14 : -6 * power) * (fb >= 0 ? 1 : -1), -16, 16);
    const a = this.yaw + side;
    const k = Math.min(1, 0.34 / (len2(this.shoveX, this.shoveZ) + 0.2 * power));
    this.shoveX = (this.shoveX + Math.sin(a) * 0.26 * power) * k;
    this.shoveZ = (this.shoveZ + Math.cos(a) * 0.26 * power) * k;
  }

  update(input: SoldierInput, dt: number): void {
    const { yaw } = input;
    if (Number.isNaN(this.legYaw)) this.reset(yaw);
    setKeep(dt);
    this.yaw = yaw;
    this.clock += dt;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.wx = damp(this.wx, input.vx, 18);
    this.wz = damp(this.wz, input.vz, 18);
    this.vf = -(s * this.wx + c * this.wz);
    this.vr = c * this.wx - s * this.wz;
    const speed = (this.speed = len2(this.wx, this.wz));
    const act = input.action;
    const flying = act === 'jump' || act === 'fall' || (act === 'ground' && !input.grounded);
    this.aim = damp(this.aim, input.aim, 11);
    const aimStep = (clamp(input.aimYaw, -1.9, 1.9) - this.aimRel) * (1 - keep(30));
    this.aimRel += clamp(aimStep, -15 * dt, 15 * dt);
    this.combat = damp(this.combat, input.combat, 6);
    this.sprint = damp(this.sprint, input.sprint ? 1 : 0, 8);
    if (input.heavy) {
      const swing = input.melee;
      const raise = act === 'jump' || (act === 'fall' && input.vy > -6) || (swing >= 0 && swing < 0.35);
      const slam = (act === 'land' && input.actionS < 0.35) || (swing >= 0.35 && swing < 0.85) || (act === 'fall' && input.vy <= -6);
      this.ram = damp(this.ram, input.sprint ? 1 : 0, 10);
      this.smashUp = damp(this.smashUp, raise ? 1 : 0, 14);
      this.smashDown = damp(this.smashDown, slam ? 1 : 0, slam ? 30 : 7);
    }
    this.crouch = damp(this.crouch, input.crouch, 16);
    this.lean = damp(this.lean, input.lean, 12);
    this.air = damp(this.air, flying ? 1 : 0, flying ? 13 : 20);
    this.slide = damp(this.slide, act === 'slide' ? 1 : 0, act === 'slide' ? 13 : 9);
    if (act === 'slide') {
      if (input.actionS < this.slideU * input.actionLenS || this.slide < 0.1) this.slideLeg = Math.random() < 0.6 ? 0 : 1;
      this.slideU = clamp(input.actionS / Math.max(0.1, input.actionLenS), 0, 1);
    }
    this.vault = damp(this.vault, act === 'vault' ? 1 : 0, 15);
    this.climb = damp(this.climb, act === 'climb' ? 1 : 0, 12);
    this.dodge = damp(this.dodge, act === 'dodge' ? 1 : 0, act === 'dodge' ? 18 : 10);
    const side = c * input.vx - s * input.vz;
    if (act === 'dodge' && Math.abs(side) > 0.5) this.dodgeSide = side > 0 ? 1 : -1;
    this.rising = damp(this.rising, act === 'jump' ? clamp(input.vy / 4, 0, 1) : 0, 14);
    this.airW = damp(this.airW, clamp(0.5 - input.vy / 12, 0, 1), 20);
    this.reload = damp(this.reload, input.reload >= 0 ? 1 : 0, 10);
    this.thrown = damp(this.thrown, input.thrown >= 0 ? 1 : 0, 12);
    this.takeStance(input.stance);
    if (input.signal >= 0) this.signalU = input.signal;
    this.signalW = damp(this.signalW, input.signal >= 0 ? 1 : 0, 14);

    // 踏み切りと着地で沈み、ばねで戻る
    const airborne = flying || act === 'vault' || act === 'dodge' || act === 'climb';
    if (airborne) {
      if (!this.wasAir) this.takeOff(act === 'jump');
      this.fallSpeed = Math.max(this.fallSpeed * 0.96, -input.vy);
    } else if (this.wasAir) {
      this.dipV -= clamp(1.1 + this.fallSpeed * 0.5, 1.1, 4.6);
      this.fallSpeed = 0;
    }
    this.wasAir = airborne;
    this.knockReload(input.reload);

    // 速度の変わり方から体を傾ける。宙と滑り込みでは傾けない
    let ax = 0, az = 0;
    if (!Number.isNaN(this.fromX) && dt > 1e-4 && !airborne && act !== 'slide') {
      ax = clamp((input.vx - this.fromX) / dt, -48, 48);
      az = clamp((input.vz - this.fromZ) / dt, -48, 48);
    }
    this.fromX = input.vx;
    this.fromZ = input.vz;
    const pullF = -(s * ax + c * az) * 2.1, pullR = (c * ax - s * az) * 1.7;
    const steps = Math.min(4, Math.max(1, Math.ceil(dt * 50)));
    const h = Math.min(dt, 0.05) / steps;
    const { hit } = this;
    for (let i = 0; i < steps; i += 1) {
      this.dipV += (-this.dip * 150 - this.dipV * 17) * h;
      this.dip += this.dipV * h;
      this.kickV += (-this.kick * 620 - this.kickV * 34) * h;
      this.kick += this.kickV * h;
      this.riseV += (-this.rise * 340 - this.riseV * 24) * h;
      this.rise += this.riseV * h;
      this.swerveV += (-this.swerve * 260 - this.swerveV * 20) * h;
      this.swerve += this.swerveV * h;
      this.headHitV += (-this.headHit * 190 - this.headHitV * 15) * h;
      this.headHit += this.headHitV * h;
      this.tiltFV += (pullF - this.tiltF * 95 - this.tiltFV * 13) * h;
      this.tiltF += this.tiltFV * h;
      this.tiltRV += (pullR - this.tiltR * 95 - this.tiltRV * 13) * h;
      this.tiltR += this.tiltRV * h;
      for (let a = 0; a < 3; a += 1) {
        hit[a + 3] = hit[a + 3]! + (-hit[a]! * 130 - hit[a + 3]! * 13) * h;
        hit[a] = hit[a]! + hit[a + 3]! * h;
      }
    }
    const ease = keep(4.5);
    this.shoveX *= ease;
    this.shoveZ *= ease;

    // 見回りの間は、時々あたりを見る
    this.lookLeft -= dt;
    if (this.lookLeft <= 0) {
      const r = Math.random();
      this.lookLeft = 0.9 + Math.random() * 2.6;
      this.lookTo = r < 0.35 ? 0 : (r - 0.675) * 2.6;
    }
    this.look = damp(this.look, this.lookTo * (1 - this.combat), 3.5);
    // 立っている間も、重心を移し、足を踏み直す
    this.shiftLeft -= dt;
    if (this.shiftLeft <= 0) {
      this.shiftLeft = 0.8 + Math.random() * 3;
      this.shiftTo = Math.random() * 2 - 1;
      if (!this.going && !input.stance && Math.random() < 0.4) this.fidget = (Math.random() - 0.5) * 0.5;
    }
    this.shift = damp(this.shift, this.shiftTo, 2.5);

    const lag = wrapAngle(this.chest - yaw) * KEEP[Math.round(mix(20, 68, this.aim))]!;
    this.chest = yaw + clamp(lag, -0.85, 0.85);

    this.stepLegs(input, yaw, dt, airborne || act === 'slide');
    this.solve(input, yaw, speed);
  }

  private takeOff(jump: boolean): void {
    const [a, b] = this.feet;
    const before = a.u >= 0 && b.u < 0 ? 0 : b.u >= 0 && a.u < 0 ? 1 : a.x * this.wx + a.z * this.wz > b.x * this.wx + b.z * this.wz ? 0 : 1;
    this.ahead = before;
    const r = Math.random();
    this.airKind = this.vf > 2.5 ? (r < 0.5 ? 0 : r < 0.8 ? 2 : 1) : r < 0.65 ? 1 : 2;
    this.airW = jump ? 0 : 0.5;
    // 地面を蹴るまでは腰が残る
    if (jump) this.dipV -= 4.4;
  }

  /** 弾倉を抜く、はめる、装填の取っ手を引く。その瞬間に銃と体を揺らす */
  private knockReload(u: number): void {
    const was = this.reloadAt;
    this.reloadAt = u;
    if (u < 0 || was < 0 || was > u) return;
    const at = (t: number): boolean => was < t && u >= t;
    if (at(0.14)) {
      this.riseV -= 1.6;
      this.swerveV += 1.6;
    } else if (at(0.59)) {
      this.riseV += 3.4;
      this.dipV -= 0.35;
    } else if (at(0.83)) {
      this.kickV += 2.6;
      this.swerveV -= 2;
    }
  }

  private takeStance(stance: SoldierStance | null): void {
    const { pose } = this;
    if (stance) {
      const k = this.posed < 0.01 ? 1 : 1 - keep(6.5);
      const to = (i: number, v: number): void => { pose[i] = pose[i]! + (v - pose[i]!) * k; };
      for (let i = 0; i < 6; i += 1) to(i, stance.gun[i]!);
      if (stance.left) for (let i = 0; i < 9; i += 1) to(6 + i, stance.left[i]!);
      to(15, stance.left ? 1 : 0);
      for (let i = 0; i < 3; i += 1) {
        to(16 + i, stance.chest[i]!);
        to(19 + i, stance.head[i]!);
      }
      to(22, stance.hip);
    }
    this.posed = damp(this.posed, stance ? 1 : 0, 9);
  }

  // ── 足の運び ──

  /** 止まっている時に足を置く所を AT へ。左足が前、右足は少し外へ開く。しゃがむと右膝を地面へ近づける */
  private stand(side: 0 | 1, lunge: number): void {
    const { crouch } = this;
    const front = side === 0;
    const brace = mix(0.1, 0.16, this.combat) * this.wide + this.fidget * 0.1;
    const across = (front ? -1 : 1) * mix(mix(0.13, 0.145, this.combat), front ? 0.14 : 0.1, crouch) * this.wide;
    const along = (front ? mix(brace, 0.25, crouch) : mix(-brace, -0.4, crouch)) + lunge * (front ? 0.26 : -0.1);
    const c = Math.cos(this.stanceYaw), s = Math.sin(this.stanceYaw);
    AT.x = c * across - s * along + this.shoveX;
    AT.z = -s * across - c * along + this.shoveZ;
    AT.pitch = front ? 0 : Math.max(crouch * 1.15, lunge * 0.5);
    AT.yaw = this.stanceYaw + (front ? 0.06 : -0.38 * (1 - crouch * 0.5));
  }

  /** 両足を、止まっている時の所へ置く */
  private plant(): void {
    for (let side = 0; side < 2; side += 1) {
      const f = this.feet[side]!;
      this.stand(side as 0 | 1, 0);
      f.x = AT.x;
      f.z = AT.z;
      f.y = 0;
      f.pitch = AT.pitch;
      f.yaw = AT.yaw;
      f.u = -1;
    }
  }

  /**
   * 着いた足は地面の同じ所に残し、振り出した足は、次に体が来る所へ先回りさせる。
   * 走り出す、止まる、切り返す、その場で向きを変える時も、足が地面を滑らない。
   */
  private stepLegs(input: SoldierInput, yaw: number, elapsed: number, loose: boolean): void {
    const { feet, speed } = this;
    let dt = elapsed;
    let mx = Number.isNaN(input.mx) ? input.vx * dt : input.mx, mz = Number.isNaN(input.mx) ? input.vz * dt : input.mz;
    // 画面の外にいた間の分は歩かせず、いまの速さの足運びから始める
    const cut = dt > 0.12 || Math.abs(mx) + Math.abs(mz) > 1.6;
    if (cut) {
      dt = Math.min(dt, 1 / 60);
      mx = mz = 0;
      this.legYaw = this.stanceYaw = yaw;
      this.plant();
    }
    const was = this.going;
    this.going = speed > (was ? 0.3 : 0.5);
    const run = smooth(1.8, 3.6, speed), fast = smooth(3.8, 5.6, speed);

    // ── 腰と脚の向き。動く時は進む向きへ、止まっている時は踏んだまま残る ──
    const aimed = yaw + this.aimRel * (1 - this.sprint) * 0.6;
    if (this.going) {
      const travel = Math.atan2(-this.vr, this.vf);
      const away = Math.abs(travel);
      this.back = this.back ? away > 1.35 : away > 2.0;
      const residual = this.back ? wrapAngle(travel + Math.PI) : travel;
      // ゆっくり横へ動く時は、腰を相手へ向けたまま脚だけを運ぶ
      const want = yaw + clamp(residual * mix(0.4, 0.8, smooth(2, 4.2, speed)), -1.0, 1.0);
      this.legYaw += wrapAngle(want - this.legYaw) * (1 - keep(11));
      this.stanceYaw = this.legYaw;
      this.fidget = 0;
    } else {
      // 止まったら、次の踏み直しで相手の方へ向き直る
      if (was) this.stanceYaw = aimed;
      if (Math.abs(wrapAngle(aimed + this.fidget - this.stanceYaw)) > (this.fidget === 0 ? 0.6 : 0.16)) {
        this.stanceYaw = aimed + this.fidget;
        if (Math.abs(this.fidget) < 0.12) this.fidget = 0;
      }
      this.legYaw += wrapAngle(this.stanceYaw - this.legYaw) * (1 - keep(7.5));
    }
    // 肩越しに振り向ける限度
    const rest = wrapAngle(yaw + this.aimRel * this.aim - this.legYaw);
    if (Math.abs(rest) > 1.25) this.legYaw += rest - Math.sign(rest) * 1.25;

    // ── 歩幅 ──
    const share = Math.min(1, Math.abs(Math.sin(Math.atan2(-this.wx, -this.wz) - this.legYaw))) * (1 - smooth(3, 5, speed));
    const stance = mix(mix(0.62, 0.4, run), 0.33, fast);
    const stride = Math.min(3.3, 0.72 + speed * 0.5) * (1 - 0.3 * share) * (this.back ? 0.84 : 1) * (1 - 0.3 * this.crouch) * mix(0.94, 1, run) * this.pace;
    const beat = speed / stride;
    const half = stride * stance * 0.5;
    const soft = Math.max(speed, 1.1);
    const dx = this.wx / soft, dz = this.wz / soft;
    if (this.going) {
      if (!was) {
        // 後ろに残っている足から踏み出す
        const first = feet[0].x * dx + feet[0].z * dz < feet[1].x * dx + feet[1].z * dz ? 0 : 1;
        this.phase = stance - first * 0.5;
      }
      this.phase += beat * dt;
    }
    const lunge = input.thrown >= 0 ? smooth(0.12, 0.42, input.thrown) * (1 - smooth(0.78, 1, input.thrown)) * this.thrown : 0;
    const cl = Math.cos(this.legYaw), sl = Math.sin(this.legYaw);
    const width = mix(0.085, 0.055, run) * (1 + this.crouch * 0.5) + share * 0.1;
    const behind = (0.05 + run * 0.07) * stride * 0.25;
    const lift = mix(mix(0.1, 0.24, run), 0.36, fast) * (1 - this.crouch * 0.55) * (1 - share * 0.35) * (this.back ? 0.7 : 1);

    if (cut && this.going) this.midStride(dx, dz, half, behind, stance, lift, cl, sl, width);
    else if (this.loose && !loose) this.touchDown(dx, dz, stance);
    // 走る足運びと立つ足運びが替わった。振っている途中の足は、いまの所から出し直す
    if (was !== this.going && !cut) for (const f of feet) if (f.u >= 0) this.lift(f, this.going ? lift : 0.07, this.going ? 0 : 4.5);
    let sag = 0;
    for (let side = 0; side < 2; side += 1) {
      const f = feet[side]!, other = feet[1 - side]!;
      const sign = side === 0 ? -1 : 1;
      f.x -= mx;
      f.z -= mz;
      f.x0 -= mx;
      f.z0 -= mz;
      f.y = loose ? f.y - (cut ? 0 : input.my) : f.y * keep(22);
      const facing = mix(1, Math.cos(wrapAngle(Math.atan2(-dx, -dz) - f.yaw)), 0.6);
      if (loose) {
        // 宙にいる。蹴った所から離れすぎた足は、体に付いてくる
        const far = len2(f.x, f.z);
        if (far > 0.8) {
          f.x *= 0.8 / far;
          f.z *= 0.8 / far;
        }
        f.y = Math.max(f.y, -0.45);
        f.u = -1;
        continue;
      }
      if (f.u < 0) {
        // 着いている。つま先の付け根を残して、かかとから離れていく
        if (this.going) {
          const q = clamp(0.5 - ((f.x + dx * behind) * dx + (f.z + dz * behind) * dz) / Math.max(0.1, 2 * half), 0, 1.2);
          const want = (-0.26 * (1 - smooth(0, 0.2, q)) * (1 - run * 0.75) + smooth(0.55, 1, q) * mix(0.55, 0.9, run)) * facing;
          f.pitch += (want - f.pitch) * (1 - keep(40));
          let p = this.phase + side * 0.5;
          p -= Math.floor(p);
          const far = f.x * f.x + f.z * f.z > LEG_REACH * LEG_REACH;
          if (far || (p >= stance && p < stance + (1 - stance) * 0.55 && q > 0.3)) this.lift(f, lift, far && p < stance ? 4.6 : 0);
        } else if (other.u < 0) {
          this.stand(side as 0 | 1, lunge);
          const off = len2(AT.x - f.x, AT.z - f.z), turn = Math.abs(wrapAngle(AT.yaw - f.yaw));
          if (off > 0.1 || turn > 0.42) this.lift(f, (0.05 + Math.min(0.1, off * 0.2)) * (1 - this.crouch * 0.45), 1 / (0.2 + Math.min(0.14, off * 0.3)));
          else f.pitch = damp(f.pitch, AT.pitch, 16);
        }
      }
      if (f.u >= 0) {
        const rate = f.rate > 0 ? f.rate : this.going ? Math.max(beat / (1 - stance), 2.5) : 4.2;
        f.u = Math.min(1, f.u + rate * dt);
        const u = f.u, e = smooth(0, 1, u);
        if (this.going) {
          const ahead = half - behind + ((1 - u) / rate) * speed;
          AT.x = dx * ahead + cl * sign * width;
          AT.z = dz * ahead - sl * sign * width;
          AT.pitch = -0.26 * (1 - run * 0.75) * facing;
          AT.yaw = this.legYaw - sign * 0.06;
          f.pitch = mix(f.pitch0, AT.pitch, smooth(0.15, 0.95, u)) + run * 0.35 * facing * Math.sin(Math.PI * Math.min(1, u * 1.6));
          f.y = Math.min(f.lift, lift + 0.03) * Math.sin(Math.PI * Math.pow(u, 0.82)) * (1 - 0.35 * u) + f.y0 * (1 - e);
        } else {
          this.stand(side as 0 | 1, lunge);
          f.pitch = mix(f.pitch0, AT.pitch, e) + Math.sin(Math.PI * u) * 0.32;
          f.y = f.lift * Math.sin(Math.PI * u) + f.y0 * (1 - e);
        }
        let sx = mix(f.x0, AT.x, e) - f.x, sz = mix(f.z0, AT.z, e) - f.z;
        // 踏み直している間に向きが変わると、置く所が飛ぶ。足の速さに上限を置いて追わせる
        const most = this.going ? (dt > 0.03 || cut ? 9 : 1) : 6.5 * dt, far = len2(sx, sz);
        if (far > most) {
          sx *= most / far;
          sz *= most / far;
          if (u > 0.94) f.u = 0.94;
        }
        f.x += sx;
        f.z += sz;
        const yawTo = wrapAngle(this.legYaw + mix(f.yaw0, clamp(wrapAngle(AT.yaw - this.legYaw), -1, 1), e) - f.yaw);
        f.yaw += clamp(yawTo, -16 * dt, 16 * dt);
        if (f.u >= 1) {
          f.u = -1;
          f.y = 0;
        }
      } else {
        // ひねりすぎた足は、つま先を軸に回る
        const twist = wrapAngle(this.legYaw - f.yaw);
        if (Math.abs(twist) > 0.75) f.yaw = this.legYaw - Math.sign(twist) * (0.75 + Math.min(0.5, Math.abs(twist) - 0.75) * keep(14));
        // 足が離れている分だけ腰を落とし、脚が届くようにする
        const hx = f.x - cl * sign * HIP_X, hz = f.z + sl * sign * HIP_X;
        const heel = f.pitch > 0 ? BALL_Z * Math.sin(f.pitch) : 0;
        const r2 = hx * hx + hz * hz;
        const top = Math.sqrt(Math.max(0.16, L_LEG * L_LEG - r2)) + ANKLE_Y + HIP_DROP + heel * 1.3;
        sag = Math.max(sag, 0.93 - this.crouch * 0.43 - run * 0.03 - top);
      }
    }
    this.sag = damp(this.sag, clamp(sag, 0, 0.2), sag > this.sag ? 26 : 12);
    this.loose = loose;
  }

  /** 着地した。見せていた所へそのまま足を着き、後ろの足から次の1歩を出す */
  private touchDown(dx: number, dz: number, stance: number): void {
    const { feet } = this;
    for (let side = 0; side < 2; side += 1) {
      const f = feet[side]!;
      f.x = f.sx;
      f.z = f.sz;
      f.y = 0;
      f.pitch = f.sp;
      f.yaw = f.syaw;
      f.u = -1;
    }
    const first = feet[0].x * dx + feet[0].z * dz < feet[1].x * dx + feet[1].z * dz ? 0 : 1;
    this.phase = stance - first * 0.5 - 0.06;
  }

  /** 走っている途中の、phase の所へ足を置く */
  private midStride(dx: number, dz: number, half: number, behind: number, stance: number, lift: number, cl: number, sl: number, width: number): void {
    for (let side = 0; side < 2; side += 1) {
      const f = this.feet[side]!, sign = side === 0 ? -1 : 1;
      let p = this.phase + side * 0.5;
      p -= Math.floor(p);
      const along = (p < stance ? half * (1 - (2 * p) / stance) : -half) - behind;
      f.x = dx * along + cl * sign * width;
      f.z = dz * along - sl * sign * width;
      f.pitch = 0;
      f.yaw = this.legYaw;
      if (p >= stance) {
        this.lift(f, lift, 0);
        f.u = (p - stance) / (1 - stance);
      }
    }
  }

  private lift(f: Foot, height: number, rate: number): void {
    f.u = 0;
    f.x0 = f.x;
    f.z0 = f.z;
    f.y0 = f.y;
    f.pitch0 = f.pitch;
    f.yaw0 = clamp(wrapAngle(f.yaw - this.legYaw), -1.1, 1.1);
    f.lift = height;
    f.rate = rate;
  }

  private solve(input: SoldierInput, yaw: number, speed: number): void {
    const { aim, combat, sprint, crouch, slide, vault, climb, dodge, air, lean, hit, tiltF, tiltR } = this;
    const t = this.clock;
    const legRel = wrapAngle(this.legYaw - yaw);
    const offGround = Math.max(air, vault, climb, dodge);
    const move = smooth(0.3, 1.2, speed) * (1 - Math.max(offGround, slide));
    const run = smooth(1.8, 3.6, speed);
    const fast = smooth(3.8, 5.6, speed);
    const stance = mix(mix(0.62, 0.4, run), 0.33, fast);
    const beat = Math.PI * 2 * this.phase;
    const still = (1 - move) * (1 - offGround) * (1 - slide);
    const held = input.thrown;
    const throwBack = held >= 0 ? pulse(0.14, 0.46, 0.5, 0.62, held) * this.thrown : 0;
    const throwOut = held >= 0 ? pulse(0.48, 0.64, 0.76, 1, held) * this.thrown : 0;
    const c = Math.cos(yaw), s = Math.sin(yaw);

    // ── 腰 ──
    const bobAmp = mix(0.016, mix(0.032, 0.046, fast), run) * (1 - crouch * 0.5) * this.bounce;
    const bob = Math.cos(2 * (beat - Math.PI * stance)) * bobAmp * (run > 0.5 ? -1 : 1) * Math.abs(run * 2 - 1);
    const breathe = Math.sin(t * 1.7 + this.seed * 9) * 0.0035;
    const settle = (this.shift * 0.8 + Math.sin(t * 0.43 + this.seed * 20) * 0.2) * still * (1 - 0.45 * aim) * (1 - crouch * 0.6);
    const low = crouch * 0.43;
    let py = 0.932 - low - run * 0.022 - fast * 0.014 - aim * 0.012 - combat * this.low * (1 - crouch) + bob * move + breathe + this.dip * (1 - 0.4 * crouch) - input.suppressed * 0.055
      - Math.abs(settle) * 0.012 - this.reload * 0.02 * still - throwBack * 0.05 - Math.min(0.05, Math.abs(tiltF) * 0.1 + Math.abs(tiltR) * 0.1) - this.sag;
    let px = Math.sin(beat - Math.PI * stance + Math.PI / 2) * -0.02 * move * (1 - run * 0.5) + lean * 0.1 + settle * 0.04;
    let pz = -0.02 * combat - crouch * 0.01 + throwBack * 0.07 - throwOut * 0.11;
    // 撃たれて押された分と、止まる時に前へ残る分だけ、腰が足の真上からずれる
    px += (c * this.shoveX - s * this.shoveZ) * 0.42 - tiltR * 0.06;
    pz += (s * this.shoveX + c * this.shoveZ) * 0.42 + tiltF * 0.06;
    // 滑り始めは寝て、止まる前に起き上がる。地面の荒れで揺れる
    const up = smooth(0.45, 1, this.slideU), rough = slide * (1 - up * 0.6);
    py = mix(py, 0.29 + up * 0.07, slide) + rough * (Math.sin(t * 43) * 0.007 + Math.sin(t * 27 + 1) * 0.006);
    pz = mix(pz, 0.16, slide);
    py = mix(py, 0.9, vault);
    px += dodge * this.dodgeSide * 0.06;
    px += this.pose[22]! * this.posed;
    py = Math.max(0.2, py);

    let pelvisYaw = legRel * 0.86 + Math.sin(beat + 0.4) * 0.1 * move * mix(0.6, 1, run) - throwBack * 0.3 + throwOut * 0.35;
    let pelvisPitch = -0.05 - run * 0.1 - fast * 0.1 - crouch * 0.16 - this.dip * -0.5;
    pelvisPitch = this.back ? pelvisPitch * 0.3 : pelvisPitch;
    pelvisPitch -= tiltF * 0.42;
    pelvisPitch = mix(pelvisPitch, 0.66 - up * 0.3, slide);
    pelvisPitch = mix(pelvisPitch, -0.55, vault);
    const pelvisRoll = Math.cos(beat - Math.PI * stance) * 0.05 * move - lean * 0.08 - settle * 0.075 - tiltR * 0.4
      - dodge * this.dodgeSide * 0.24 + vault * 0.4 + hit[1]! * 0.4;

    // ── 背骨と頭 ──
    const reloadW = this.reload, throwW = this.thrown;
    const melee = input.melee >= 0 ? input.melee : -1;
    const jab = melee >= 0 ? pulse(0.24, 0.44, 0.55, 1, melee) : 0;
    const wind = melee >= 0 ? pulse(0, 0.2, 0.26, 0.42, melee) : 0;
    const { aimRel } = this;
    const free = 1 - aim;
    // 顔と銃が先に向き、胸と腰は遅れて付いてくる
    const late = wrapAngle(this.chest - yaw);
    let facing = mix(aimRel, mix(aimRel, legRel, 0.55), sprint * free) + late;
    // 腰から上だけでは、真後ろまでは向けない
    const over = facing - pelvisYaw - clamp(facing - pelvisYaw, -1.05, 1.05);
    pelvisYaw += over * aim;
    facing -= over * free;
    P[PELVIS * 3] = px;
    P[PELVIS * 3 + 1] = py;
    P[PELVIS * 3 + 2] = pz;
    setYpr(R, PELVIS * 9, pelvisYaw, pelvisPitch + hit[0]! * 0.15, pelvisRoll);

    const blade = mix(mix(-0.16, -0.12, run), -0.42, aim) * (1 - sprint) * (1 - throwW * 0.7);
    const counter = -Math.sin(beat + 0.4) * 0.17 * move * mix(0.5, 1, run) * (1 - aim * 0.75) * this.pump;
    let chestYaw = facing + blade + counter + hit[2]! * 0.75 - throwBack * 0.75 + throwOut * 0.7 - wind * 0.4 + jab * 0.55 + reloadW * (0.1 + 0.16 * pulse(0.18, 0.32, 0.38, 0.54, input.reload)) - this.kick * 1.5;
    let chestPitch = -0.075 - combat * (0.045 + this.hunch) - aim * 0.07 - run * 0.1 - fast * 0.1 - sprint * 0.07 - crouch * 0.2 - reloadW * 0.07
      + input.aimPitch * 0.42 * (0.35 + 0.65 * aim) + breathe * 1.4 + this.dip * 0.9 - input.suppressed * 0.17 - jab * 0.16 + throwBack * 0.24 - throwOut * 0.4 + this.kick * 0.9;
    if (this.back) chestPitch += 0.06 * move;
    chestPitch -= tiltF * (this.back ? 0.5 : 0.85);
    chestPitch = mix(chestPitch, 0.5 - aim * 0.14 - up * 0.42 + rough * (Math.sin(t * 31) * 0.022 + Math.sin(t * 9 + this.seed * 9) * 0.05), slide);
    chestPitch = mix(chestPitch, -0.62, vault);
    chestPitch = mix(chestPitch, -0.16, climb) - air * (0.05 + 0.13 * this.airW) + this.rising * 0.14;
    chestPitch += hit[0]! - this.ram * 0.55 + this.smashUp * 0.3 - this.smashDown * 0.7;
    let chestRoll = -lean * 0.33 + hit[1]! - Math.cos(beat - Math.PI * stance) * 0.035 * move - dodge * this.dodgeSide * 0.3 + vault * 0.34 - sprint * Math.sin(beat) * 0.05
      - tiltR * 0.75 + settle * 0.035 + slide * ((this.slideLeg === 0 ? 0.16 : -0.16) * (1 - up) + Math.sin(t * 7.5) * 0.04);
    const shown = this.posed;
    const signalling = this.signalW * pulse(0, 0.16, 0.84, 1, this.signalU);
    if (shown > 0) {
      const sway = Math.sin(t * 1.1 + this.seed * 7) * 0.02;
      chestYaw = mix(chestYaw, this.pose[16]! + sway, shown);
      chestPitch = mix(chestPitch, this.pose[17]! + breathe * 2.2, shown);
      chestRoll = mix(chestRoll, this.pose[18]!, shown);
    }
    chestYaw += signalling * 0.16;
    setYpr(R, SPINE1 * 9, mix(pelvisYaw, chestYaw, 0.45), mix(pelvisPitch, chestPitch, 0.5), mix(pelvisRoll, chestRoll, 0.5));
    setYpr(R, SPINE2 * 9, chestYaw, chestPitch, chestRoll);
    let headYaw = aimRel + late * 0.3 * free + this.look * free + hit[2]! * 0.45 - reloadW * 0.05;
    headYaw = chestYaw + clamp(headYaw - chestYaw, -1.25, 1.25);
    let headPitch = clamp(input.aimPitch * 0.85, -0.8, 0.8) - 0.05 - aim * 0.1 - input.suppressed * 0.2 - reloadW * 0.3 * pulse(0.02, 0.16, 0.6, 0.8, input.reload)
      + this.headHit * 0.9 + hit[0]! * 0.45 + breathe + slide * 0.08 + this.ram * 0.2 - this.smashDown * 0.2 - air * this.airW * 0.16 + this.kick * 0.8 - tiltF * 0.15;
    let headRoll = -aim * 0.13 - lean * 0.12 + hit[1]! * 0.6 - dodge * this.dodgeSide * 0.1 - tiltR * 0.25;
    if (shown > 0) {
      headYaw = mix(headYaw, this.pose[19]! + Math.sin(t * 0.6 + this.seed * 31) * 0.03, shown);
      headPitch = mix(headPitch, this.pose[20]!, shown);
      headRoll = mix(headRoll, this.pose[21]!, shown);
    }
    // 合図の初めに、相手を肩越しに見る
    if (signalling > 0) headYaw = mix(headYaw, chestYaw + clamp(wrapAngle(input.signalYaw - chestYaw), -1.15, 1.15), pulse(0, 0.14, 0.36, 0.56, this.signalU) * this.signalW);
    setYpr(R, NECK * 9, mix(chestYaw, headYaw, 0.5), mix(chestPitch, headPitch, 0.42), mix(chestRoll, headRoll, 0.5));
    setYpr(R, HEAD * 9, headYaw, headPitch, headRoll);
    hang(SPINE1, PELVIS);
    hang(SPINE2, SPINE1);
    hang(NECK, SPINE2);
    hang(HEAD, NECK);
    for (let side = 0; side < 2; side += 1) {
      const clav = CLAV[side]!;
      hang(clav, SPINE2);
      const sign = side === 0 ? -1 : 1;
      setYpr(M, 0, sign * (0.1 + aim * 0.12 + (side === 0 ? climb * 0.3 : 0)), 0, sign * (0.05 + aim * 0.1 + (side === 1 ? throwBack * 0.25 : climb * 0.35)));
      mulInto(R, clav * 9, R, SPINE2 * 9, M, 0);
      hang(UARM[side]!, clav);
    }

    this.solveLegs(yaw, legRel, pelvisYaw, offGround);
    this.solveArms(input, aimRel + late * free, chestYaw, run, move, beat, jab, wind);
  }

  private solveLegs(yaw: number, legRel: number, pelvisYaw: number, offGround: number): void {
    const { crouch, slide, vault, climb, dodge, air } = this;
    const cl = Math.cos(legRel), sl = Math.sin(legRel);
    const cw = Math.cos(this.legYaw), sw = Math.sin(this.legYaw);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let side = 0; side < 2; side += 1) {
      const sign = side === 0 ? -1 : 1;
      const thigh = THIGH[side]!, ankle = FOOT[side]!, toe = TOE[side]!;
      const front = side === 0;
      const f = this.feet[side]!;
      hang(thigh, PELVIS);
      foot[0] = cw * f.x - sw * f.z;
      // しゃがんでいる時は、腰に当たるほど足を上げない
      foot[1] = Math.min(f.y, 0.42 - crouch * 0.31);
      foot[2] = -sw * f.x - cw * f.z;
      foot[3] = f.pitch;
      foot[4] = wrapAngle(f.yaw - this.legYaw);
      if (offGround > 0.002) {
        // 宙にいる間。足の高さは足元からではなく、踏み切りの形で決める
        if (air > 0) {
          const keys = AIR[this.airKind]![side === this.ahead ? 0 : 1];
          const w = this.airW;
          // 長く落ちている間は、脚が泳ぐ
          const swim = Math.sin(this.clock * 9 + side * Math.PI) * (0.03 + 0.04 * smooth(0.9, 1, w));
          blendFoot(sign * airAt(keys, 0, w), airAt(keys, 1, w) + swim, airAt(keys, 2, w) + swim, airAt(keys, 3, w), 0, air);
        }
        // 乗り越え。両足を右へ流して障害物の上を通す
        blendFoot(front ? 0.3 : 0.42, front ? 0.42 : 0.52, front ? 0.12 : -0.12, 0.5, -0.5, vault);
        // よじ登り。膝を交互に引き上げる
        if (climb > 0) {
          const climbing = Math.sin(this.clock * 9 + (front ? 0 : Math.PI));
          blendFoot(sign * 0.13, 0.2 + climbing * 0.16, 0.14 + climbing * 0.06, 0.35, 0, climb);
        }
        // 横っ跳び。進む側の脚を伸ばし、反対の脚は残す
        const lead = this.dodgeSide === sign;
        blendFoot(lead ? sign * 0.4 : sign * 0.2, lead ? 0.1 : 0.2, lead ? 0.06 : -0.16, lead ? 0.1 : 0.7, 0, dodge);
      }
      const reachOut = side === this.slideLeg;
      if (slide > 0.002) {
        const up = smooth(0.5, 1, this.slideU), shake = Math.sin(this.clock * 37 + side) * 0.012;
        if (reachOut) blendFoot(sign * 0.1, 0.03 + shake + up * 0.02, 0.78 - up * 0.22, -0.55 + up * 0.3, 0, slide);
        else blendFoot(sign * 0.14, 0.05 - shake * 0.5, 0.18 - up * 0.2, 0.5 + up * 0.3, sign * (0.7 - up * 0.3) * -1, slide);
      }

      const fx = foot[0], ff = foot[2];
      const gx = cl * fx - sl * ff, gz = -sl * fx - cl * ff;
      f.sx = c * gx + s * gz;
      f.sz = -s * gx + c * gz;
      f.sp = foot[3];
      f.syaw = this.legYaw + foot[4];
      const pitch = foot[3];
      let dy = 0, dz = 0;
      if (pitch >= 0) {
        // つま先の付け根を支点に、かかとを上げる
        const cp = Math.cos(pitch), sp = Math.sin(pitch);
        dy = BALL_Y * cp + BALL_Z * sp - BALL_Y;
        dz = BALL_Z * cp - BALL_Y * sp - BALL_Z;
      } else {
        dy = 0.07 * Math.sin(-pitch);
      }
      const toeYaw = legRel + foot[4];
      const ax = gx + Math.sin(toeYaw) * dz, az = gz + Math.cos(toeYaw) * dz;
      // 膝は足の向く方へ。腰の向きも少し混ぜる
      const kneeYaw = pelvisYaw + wrapAngle(toeYaw - pelvisYaw) * 0.55;
      const out = sign * (0.15 + crouch * 0.05 + slide * (reachOut ? 0 : 0.9));
      const ck = Math.cos(kneeYaw), sk = Math.sin(kneeYaw);
      reach(
        thigh, SHIN[side]!, ankle, L_THIGH, L_SHIN,
        ax, foot[1] + ANKLE_Y + dy, az,
        ck * out - sk, 0.05 + slide * 0.6, -sk * out - ck,
      );
      setYpr(R, ankle * 9, toeYaw, -pitch, 0);
      hang(toe, ankle);
      // つま先は、地面に近いほど地面に沿う
      const grip = Math.max(0, pitch) * (1 - offGround) * mix(1, 0.3, smooth(0.01, 0.09, foot[1]));
      setYpr(R, toe * 9, toeYaw, -pitch + grip, 0);
    }
  }

  private solveArms(input: SoldierInput, aimRel: number, chestYaw: number, run: number, move: number, beat: number, jab: number, wind: number): void {
    const { aim, combat, sprint, slide, vault, climb, air, dodge } = this;
    const reloadW = this.reload, throwW = this.thrown;
    const free = 1 - aim;
    for (let i = 0; i < 6; i += 1) hold[i] = this.relax[i]!;
    blendHold(this.ready, Math.max(combat, air, dodge, vault, this.crouch * 0.8));
    blendHold(HOLD_RUN, move * run * 0.9);
    blendHold(this.carry, sprint * Math.max(move, air * 0.7));
    blendHold(HOLD_AIM, aim);
    blendHold(HOLD_RELOAD, reloadW * (1 - 0.15 * sprint));
    blendHold(HOLD_THROW, throwW);
    blendHold(HOLD_RAM, this.ram);
    blendHold(HOLD_OVER, this.smashUp);
    blendHold(HOLD_SLAM, this.smashDown);
    if (this.posed > 0) for (let i = 0; i < 6; i += 1) hold[i] = mix(hold[i]!, this.pose[i]!, this.posed);
    const swing = move * free * (1 - reloadW) * (1 - this.posed) * this.pump;
    const drift = aim * (1 - reloadW), tt = this.clock + this.seed * 40;
    hold[0] = hold[0]! + Math.sin(beat + 0.4) * (0.022 + sprint * 0.026) * swing * (1 + run) + this.hit[2]! * 0.05;
    hold[1] = hold[1]! + Math.cos(2 * beat + 0.6) * 0.011 * (swing * (1 + run) + aim * move * 0.5) + Math.sin(this.clock * 1.7 - 0.8) * 0.003 + this.dip * 0.16 + air * (0.02 + 0.05 * (this.airW - 0.5)) * free;
    hold[2] = hold[2]! + this.kick - jab * 0.3 + wind * 0.1 - Math.cos(beat + 0.4) * 0.03 * sprint * swing;
    hold[3] = hold[3]! + Math.sin(beat + 0.2) * (0.1 + sprint * 0.1) * swing * (0.4 + run) + this.swerve * (0.5 + 0.5 * aim) + this.hit[2]! * 0.4 + wind * 0.55 - jab * 0.25
      + Math.sin(tt * 1.3) * Math.sin(tt * 0.37) * 0.018 * drift;
    hold[4] = hold[4]! + Math.cos(2 * beat) * 0.035 * swing + this.rise * (0.4 + 0.6 * aim) + this.hit[0]! * 0.6 - input.suppressed * 0.1 * free + this.dip * 0.5 * free
      + Math.sin(tt * 1.1 + 2) * 0.008 * drift;
    hold[5] = hold[5]! - this.lean * 0.16 * aim + this.hit[1]! * 0.5 - this.tiltR * 0.25 * aim;
    hold[4] = hold[4]! + jab * 0.25 * (1 - hold[4]!);
    if (reloadW > 0.01 && input.reload >= 0) {
      // 弾倉を抜く時は銃を起こして外へ倒し、はめる時に内へ返し、取っ手を引く時に水平へ戻す
      const u = input.reload;
      const out = pulse(0.04, 0.15, 0.3, 0.46, u) * reloadW, seat = pulse(0.4, 0.55, 0.6, 0.7, u) * reloadW, rack = pulse(0.66, 0.76, 0.84, 0.94, u) * reloadW;
      hold[1] = hold[1]! - out * 0.015 + seat * 0.035 + rack * 0.02;
      hold[3] = hold[3]! + out * 0.14 - rack * 0.2;
      hold[4] = hold[4]! + out * 0.2 + seat * 0.08 - rack * 0.22;
      hold[5] = hold[5]! - out * 0.3 + seat * 0.22 + rack * 0.38;
    }

    // 肩の高さの中心。銃の位置はここから測る
    const o = SPINE2 * 9;
    const cx = P[SPINE2 * 3]! + R[o + 1]! * 0.2, cy = P[SPINE2 * 3 + 1]! + R[o + 4]! * 0.2, cz = P[SPINE2 * 3 + 2]! + R[o + 7]! * 0.2;
    // 狙う時は照準の向き、そうでない時は胸の向きに付ける
    const follow = Math.max(aim, (1 - sprint) * 0.55);
    const base = mix(chestYaw + 0.16, aimRel, follow);
    const tilt = input.aimPitch * mix(0.35, 1, aim) + slide * free * 0.15;
    const sb = Math.sin(base), cb = Math.cos(base), st = Math.sin(tilt), ct = Math.cos(tilt);
    const hx = hold[0]!, hy = hold[1]! * ct - hold[2]! * st, hz = hold[1]! * st + hold[2]! * ct;
    const gx = cx + cb * hx + sb * hz, gy = cy + hy, gz = cz - sb * hx + cb * hz;
    const w = WEAPON * 9;
    setYpr(R, w, base + hold[3]!, tilt + hold[4]!, hold[5]!);
    P[WEAPON * 3] = gx;
    P[WEAPON * 3 + 1] = gy;
    P[WEAPON * 3 + 2] = gz;
    for (let i = 0; i < 9; i += 1) R[MAG * 9 + i] = R[PROP * 9 + i] = R[w + i]!;
    hang(MAG, WEAPON);
    this.propHidden = true;
    this.magHidden = false;

    // ── 右手 ──
    onGun(0, 0, 0);
    hand.set(RIGHT_GRIP);
    turnHand(w);
    if (throwW > 0.01 && input.thrown >= 0) {
      const u = input.thrown;
      const k = throwPath(u);
      const bx = Math.cos(chestYaw), bz = Math.sin(chestYaw);
      const qx = k[0]!, qy = k[1]!, qz = k[2]!;
      const wgt = pulse(0, 0.12, 0.86, 1, u) * throwW;
      const rx = cx + bx * qx + bz * qz, ry = cy + qy, rz = cz - bz * qx + bx * qz;
      spot[0] = mix(spot[0]!, rx, wgt);
      spot[1] = mix(spot[1]!, ry, wgt);
      spot[2] = mix(spot[2]!, rz, wgt);
      // 手のひらを前へ向け、指は上へ
      const up = pulse(0.2, 0.45, 0.6, 0.8, u);
      blendHand(-bz * (1 - up), up, -bx * (1 - up), -bz * up, -1 + up * 0.8, -bx * up, 1, wgt, this.turnThrow);
      if (u > 0.08 && u < 0.63) {
        this.propHidden = false;
        P[PROP * 3] = spot[0]!;
        P[PROP * 3 + 1] = spot[1]!;
        P[PROP * 3 + 2] = spot[2]!;
      }
    } else this.turnThrow[3] = 0;
    const drop = 0.72 - aim * 0.12;
    const elbowOut = 0.62 + sprint * 0.35 - aim * 0.05;
    // 投げる間は肘を横へ張る。腕の通り道と肘の向きが重なると、上腕が裏返る
    const ex = mix(cb * elbowOut + sb * 0.35, Math.cos(chestYaw) * 1.1, throwW), ez = mix(-sb * elbowOut + cb * 0.35, -Math.sin(chestYaw) * 1.1, throwW);
    armTo(1, ex, mix(-drop, -0.2, throwW), ez);

    // ── 左手 ──
    onGun(0, 0.052, -this.support);
    hand.set(LEFT_GRIP);
    turnHand(w);
    const u = input.reload;
    if (reloadW > 0.01 && u >= 0) {
      const sc = Math.cos(chestYaw), ss = Math.sin(chestYaw);
      const gx0 = spot[0]!, gy0 = spot[1]!, gz0 = spot[2]!;
      onGun(0, -0.06, -0.1);
      const mx = spot[0]!, my = spot[1]!, mz = spot[2]!;
      // 腰の弾倉入れ
      const qx = -0.13, qy = -0.36, qz = -0.18;
      const bx = cx + sc * qx + ss * qz, by = cy + qy, bz = cz - ss * qx + sc * qz;
      onGun(0, 0.075, 0.03 + pulse(0.76, 0.83, 0.84, 0.88, u) * 0.09);
      const hx2 = spot[0]!, hy2 = spot[1]!, hz2 = spot[2]!;
      const toMag = smooth(0, 0.12, u), toBelt = pulse(0.14, 0.3, 0.38, 0.56, u), toBolt = smooth(0.66, 0.76, u), home = smooth(0.87, 1, u);
      const seat = pulse(0.56, 0.6, 0.6, 0.66, u) * 0.03;
      const at = (g: number, m: number, b: number, c2: number): number => mix(mix(mix(mix(g, m, toMag), b, toBelt), c2, toBolt), g, home);
      spot[0] = mix(gx0, at(gx0, mx, bx, hx2), reloadW);
      spot[1] = mix(gy0, at(gy0, my + seat, by, hy2), reloadW);
      spot[2] = mix(gz0, at(gz0, mz, bz, hz2), reloadW);
      // 弾倉を握る形: 親指が上、手のひらが右
      const e = w;
      blendHand(-R[e + 2]!, -R[e + 5]!, -R[e + 8]!, R[e]!, R[e + 3]!, R[e + 6]!, 0, toMag * (1 - home) * reloadW, this.turnReload);
      if (u > 0.14 && u < 0.6) {
        P[MAG * 3] = spot[0]! + R[w + 1]! * 0.09 + R[w + 2]! * 0.015;
        P[MAG * 3 + 1] = spot[1]! + R[w + 4]! * 0.09 + R[w + 5]! * 0.015;
        P[MAG * 3 + 2] = spot[2]! + R[w + 7]! * 0.09 + R[w + 8]! * 0.015;
        this.magHidden = u > 0.3 && u < 0.37;
      }
    } else this.turnReload[3] = 0;
    if (vault > 0.02 || climb > 0.02) {
      // 障害物に手をつく、縁をつかむ
      const sc = Math.cos(chestYaw), ss = Math.sin(chestYaw);
      const k = Math.max(vault, climb);
      const qx = mix(-0.22, -0.16, climb), qy = mix(-0.5, 0.34, climb), qz = mix(-0.3, -0.34, climb);
      spot[0] = mix(spot[0]!, cx + sc * qx + ss * qz, k);
      spot[1] = mix(spot[1]!, cy + qy, k);
      spot[2] = mix(spot[2]!, cz - ss * qx + sc * qz, k);
      blendHand(-ss, 0, -sc, 0, -1, 0, 0, k, this.turnVault);
    } else this.turnVault[3] = 0;
    // 肘は下へ落とし、手を上げた時は外へ開く
    let out = 0.5, drop0 = 0.9;
    const off = this.posed * this.pose[15]!;
    if (off > 0.01) {
      const sc = Math.cos(chestYaw), ss = Math.sin(chestYaw), q = this.pose;
      spot[0] = mix(spot[0]!, cx + sc * q[6]! + ss * q[8]!, off);
      spot[1] = mix(spot[1]!, cy + q[7]!, off);
      spot[2] = mix(spot[2]!, cz - ss * q[6]! + sc * q[8]!, off);
      blendHand(sc * q[9]! + ss * q[11]!, q[10]!, -ss * q[9]! + sc * q[11]!, sc * q[12]! + ss * q[14]!, q[13]!, -ss * q[12]! + sc * q[14]!, 0, off, this.turnPose);
      out = mix(out, 0.85, off);
      drop0 = mix(drop0, 0.35, off);
    } else this.turnPose[3] = 0;
    if (this.signalW > 0.01) {
      const u = this.signalU;
      const w0 = this.signalW * pulse(0, 0.16, 0.84, 1, u) * (1 - Math.max(vault, climb, reloadW, throwW));
      const k = signalPath(u);
      const sc = Math.cos(chestYaw), ss = Math.sin(chestYaw);
      spot[0] = mix(spot[0]!, cx + sc * k[0]! + ss * k[2]!, w0);
      spot[1] = mix(spot[1]!, cy + k[1]!, w0);
      spot[2] = mix(spot[2]!, cz - ss * k[0]! + sc * k[2]!, w0);
      // 上げた時は指が上、振った時は指が前で手のひらが下
      const up = clamp((k[1]! - 0.04) / 0.26, 0, 1);
      const fwd = 1 - up;
      blendHand(-ss * fwd, 0.15 + up, -sc * fwd, -ss * up, -fwd, -sc * up, 0, w0, this.turnSignal);
      out = mix(out, 1, w0);
      drop0 = mix(drop0, 0.3, w0);
    } else this.turnSignal[3] = 0;
    armTo(0, -cb * out + sb * 0.1, -drop0, sb * out + cb * 0.1);
  }
}

function blendFoot(x: number, up: number, fwd: number, pitch: number, yaw: number, w: number): void {
  if (w <= 0) return;
  foot[0] = mix(foot[0]!, x, w);
  foot[1] = mix(foot[1]!, up, w);
  foot[2] = mix(foot[2]!, fwd, w);
  foot[3] = mix(foot[3]!, pitch, w);
  foot[4] = mix(foot[4]!, yaw, w);
}

const spot = new Float64Array(3); // 手で握る所
const hand = new Float64Array(9); // 列が(指、手のひら、親指)の枠
const scratch = new Float64Array(9);

/** 銃の中の場所を spot へ */
function onGun(x: number, y: number, z: number): void {
  const o = WEAPON * 9;
  for (let r = 0; r < 3; r += 1) {
    spot[r] = P[WEAPON * 3 + r]! + R[o + r * 3]! * x + R[o + r * 3 + 1]! * y + R[o + r * 3 + 2]! * z;
  }
}

const columns = (d: number[], n: number[], t: number[]): Float64Array => new Float64Array([
  d[0]!, n[0]!, t[0]!, d[1]!, n[1]!, t[1]!, d[2]!, n[2]!, t[2]!,
]);
// 銃の中での手の向き。右手は握把を握り、左手は下から支える
const RIGHT_GRIP = columns([0, -0.301, -0.9536], [-1, 0, 0], [0, 0.9536, -0.301]);
const LEFT_GRIP = columns([0.8944, 0.4472, 0], [-0.4472, 0.8944, 0], [0, 0, -1]);

function turnHand(o: number): void {
  scratch.set(hand);
  mulInto(hand, 0, R, o, scratch, 0);
}

/** 手の枠を、指の向き d と手のひらの向き n へ w だけ回す。向きを足して混ぜると、逆向きの所で手首が裏返る */
function blendHand(dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, side: 0 | 1, w: number, last: Float64Array): void {
  if (w <= 0.004) {
    last[3] = 0;
    return;
  }
  let l = len3(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  const k = dx * nx + dy * ny + dz * nz;
  nx -= k * dx; ny -= k * dy; nz -= k * dz;
  l = len3(nx, ny, nz);
  if (l < 1e-4) return;
  nx /= l; ny /= l; nz /= l;
  const f = side === 1 ? 1 : -1;
  const tx = (dy * nz - dz * ny) * f, ty = (dz * nx - dx * nz) * f, tz = (dx * ny - dy * nx) * f;
  const h = hand;
  // 今の枠から目標までの回転を、四元数にして w だけ進める
  const m00 = dx * h[0]! + nx * h[1]! + tx * h[2]!, m01 = dx * h[3]! + nx * h[4]! + tx * h[5]!, m02 = dx * h[6]! + nx * h[7]! + tx * h[8]!;
  const m10 = dy * h[0]! + ny * h[1]! + ty * h[2]!, m11 = dy * h[3]! + ny * h[4]! + ty * h[5]!, m12 = dy * h[6]! + ny * h[7]! + ty * h[8]!;
  const m20 = dz * h[0]! + nz * h[1]! + tz * h[2]!, m21 = dz * h[3]! + nz * h[4]! + tz * h[5]!, m22 = dz * h[6]! + nz * h[7]! + tz * h[8]!;
  let qx = m21 - m12, qy = m02 - m20, qz = m10 - m01;
  let qw = Math.sqrt(Math.max(0, 1 + m00 + m11 + m22)) / 2;
  if (qw > 0.05) {
    qx /= 4 * qw; qy /= 4 * qw; qz /= 4 * qw;
  } else {
    qx = Math.sqrt(Math.max(0, 1 + m00 - m11 - m22)) / 2 * (qx < 0 ? -1 : 1);
    qy = Math.sqrt(Math.max(0, 1 - m00 + m11 - m22)) / 2 * (qy < 0 ? -1 : 1);
    qz = Math.sqrt(Math.max(0, 1 - m00 - m11 + m22)) / 2 * (qz < 0 ? -1 : 1);
  }
  // 混ぜている途中で近道が入れ替わっても、回り始めた側から回り続ける
  if (last[3] !== 0 && qx * last[0]! + qy * last[1]! + qz * last[2]! < 0 && qw < 0.5) {
    qx = -qx; qy = -qy; qz = -qz; qw = -qw;
  }
  last[0] = qx; last[1] = qy; last[2] = qz; last[3] = 1;
  const sin = len3(qx, qy, qz);
  if (sin < 1e-5) return;
  const half = Math.atan2(sin, qw) * Math.min(1, w), g = Math.sin(half) / sin, c = Math.cos(half);
  qx *= g; qy *= g; qz *= g;
  for (let col = 0; col < 3; col += 1) {
    const vx = h[col]!, vy = h[3 + col]!, vz = h[6 + col]!;
    const ax = 2 * (qy * vz - qz * vy), ay = 2 * (qz * vx - qx * vz), az = 2 * (qx * vy - qy * vx);
    h[col] = vx + c * ax + qy * az - qz * ay;
    h[3 + col] = vy + c * ay + qz * ax - qx * az;
    h[6 + col] = vz + c * az + qx * ay - qy * ax;
  }
}

/** spot を hand の枠で握るように腕を伸ばす。p は肘の向き */
function armTo(side: 0 | 1, px: number, py: number, pz: number): void {
  const wx = spot[0]! - hand[0]! * GRIP_D - hand[1]! * GRIP_N;
  const wy = spot[1]! - hand[3]! * GRIP_D - hand[4]! * GRIP_N;
  const wz = spot[2]! - hand[6]! * GRIP_D - hand[7]! * GRIP_N;
  reach(UARM[side], FARM[side], HAND[side], L_UPPER, L_FORE, wx, wy, wz, px, py, pz);
  mulTranspose(R, HAND[side] * 9, hand, BASIS[HAND[side]]!);
}

// 投げる右手の道筋。肩の中心から見た位置
const THROW_KEYS = [
  [0, 0.1, -0.2, -0.24], [0.18, -0.02, -0.12, -0.24], [0.32, 0.3, -0.12, -0.02], [0.48, 0.36, 0.17, 0.16],
  [0.63, 0.2, 0.33, -0.42], [0.78, -0.02, -0.14, -0.42], [1, 0.1, -0.2, -0.24],
] as const;
const throwAt = new Float64Array(3);
function throwPath(u: number): Float64Array {
  let i = 1;
  while (i < THROW_KEYS.length - 1 && THROW_KEYS[i]![0] < u) i += 1;
  const a = THROW_KEYS[i - 1]!, b = THROW_KEYS[i]!;
  const k = smooth(a[0], b[0], u);
  for (let c = 0; c < 3; c += 1) throwAt[c] = mix(a[c + 1]!, b[c + 1]!, k);
  return throwAt;
}

// 前へ進めの合図。左手を頭の横へ上げ、前へ2回振る
const SIGNAL_KEYS = [
  [0, -0.14, -0.14, -0.34], [0.2, -0.36, 0.3, -0.04], [0.32, -0.34, 0.33, 0.0], [0.46, -0.2, 0.06, -0.47],
  [0.6, -0.36, 0.29, -0.06], [0.76, -0.2, 0.04, -0.48], [1, -0.14, -0.14, -0.34],
] as const;
const signalAt = new Float64Array(3);
function signalPath(u: number): Float64Array {
  let i = 1;
  while (i < SIGNAL_KEYS.length - 1 && SIGNAL_KEYS[i]![0] < u) i += 1;
  const a = SIGNAL_KEYS[i - 1]!, b = SIGNAL_KEYS[i]!;
  const k = smooth(a[0], b[0], u);
  for (let c = 0; c < 3; c += 1) signalAt[c] = mix(a[c + 1]!, b[c + 1]!, k);
  return signalAt;
}

/** 直前に update() した体の姿勢。書き写してから次の体へ進む */
export const SOLDIER_POSE = { rot: R, pos: P } as const;
export const SOLDIER_JOINTS = {
  PELVIS, SPINE1, SPINE2, NECK, HEAD, WEAPON, MAG, PROP, CLAV, UARM, FARM, HAND, THIGH, SHIN, FOOT, TOE,
  L_THIGH, L_SHIN, L_UPPER, L_FORE,
} as const;
export const soldierMath = { basis, mulTranspose, mulInto, setYpr, aimBone, BASIS } as const;
