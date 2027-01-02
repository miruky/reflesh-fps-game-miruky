import type { PoseTexture } from './skinned-crowd';
import {
  SOLDIER_BONE_COUNT, SOLDIER_BIND as BIND, SOLDIER_JOINTS as J, SOLDIER_POSE, smooth, soldierMath, writeSoldierPose,
} from './soldier-rig';

// 倒れ方。関節の点どうしを決まった長さでつなぎ、重さと撃たれた勢いだけで落とす。
// 乱数は最初の1回だけ使うので、同じ時刻まで進めれば必ず同じ形になる(キルカメラの巻き戻しに要る)。

export type FallStyle = 'back' | 'front' | 'left' | 'right' | 'crumple' | 'sit' | 'spin' | 'dive' | 'blown' | 'kneel' | 'stagger';
export const FALL_STYLES: readonly FallStyle[] = ['back', 'front', 'left', 'right', 'crumple', 'sit', 'spin', 'dive', 'blown', 'kneel', 'stagger'];

export interface FallCause {
  /** 弾が来た向き。体の向きからの角度で、前が0、左が正 */
  side: number;
  /** 死んだ時の速さ(体の向き基準、右と前) */
  vr: number;
  vf: number;
  vy: number;
  head: boolean;
  blast: boolean;
  /** 0..1。同じ撃たれ方でも形を変える */
  seed: number;
}

/** 撃たれ方から倒れ方を選ぶ */
export function pickFall(cause: FallCause): FallStyle {
  if (cause.blast) return 'blown';
  const speed = Math.hypot(cause.vr, cause.vf);
  if (cause.vf > 3.2 && speed > 3.2 && cause.seed < 0.75) return 'dive';
  const front = Math.cos(cause.side), left = Math.sin(cause.side);
  const s = cause.seed;
  if (cause.head) return s < 0.4 ? 'crumple' : front > 0 ? (s < 0.8 ? 'back' : 'sit') : s < 0.75 ? 'front' : 'kneel';
  if (Math.abs(left) > 0.72) return s < 0.22 ? 'spin' : s < 0.34 ? 'crumple' : s < 0.48 ? 'kneel' : left > 0 ? 'right' : 'left';
  if (front > 0) return s < 0.2 ? 'back' : s < 0.36 ? 'stagger' : s < 0.5 ? 'sit' : s < 0.64 ? 'crumple' : s < 0.78 ? 'kneel' : s < 0.9 ? 'spin' : 'front';
  return s < 0.45 ? 'front' : s < 0.65 ? 'crumple' : s < 0.85 ? 'kneel' : 'spin';
}

// 点の並び
const HL = 0, HR = 1, SL = 2, SR = 3, HD = 4, KL = 5, KR = 6, AL = 7, AR = 8, EL = 9, ER = 10, WL = 11, WR = 12;
const N = 13;
const JOINT = [J.THIGH[0], J.THIGH[1], J.UARM[0], J.UARM[1], J.HEAD, J.SHIN[0], J.SHIN[1], J.FOOT[0], J.FOOT[1], J.FARM[0], J.FARM[1], J.HAND[0], J.HAND[1]];
const RADIUS = [0.115, 0.115, 0.1, 0.1, 0.105, 0.075, 0.075, 0.075, 0.075, 0.055, 0.055, 0.05, 0.05];
const MASS_INV = [0.35, 0.35, 0.4, 0.4, 0.9, 0.8, 0.8, 1, 1, 1.1, 1.1, 1.4, 1.4];
const HEAD_UP = 0.1;

const rest = (a: number, b: number): number => {
  const pa = JOINT[a]! * 3, pb = JOINT[b]! * 3;
  const ay = a === HD ? HEAD_UP : 0, by = b === HD ? HEAD_UP : 0;
  return Math.hypot(BIND[pa]! - BIND[pb]!, BIND[pa + 1]! + ay - BIND[pb + 1]! - by, BIND[pa + 2]! - BIND[pb + 2]!);
};
// [点, 点, 縮める下限, 伸びる上限]
const LINKS: readonly (readonly [number, number, number, number])[] = [
  ...([[HL, HR], [SL, SR], [HL, KL], [HR, KR], [KL, AL], [KR, AR], [SL, EL], [SR, ER], [EL, WL], [ER, WR]] as const)
    .map(([a, b]) => [a, b, rest(a, b), rest(a, b)] as const),
  ...([[HL, SL], [HR, SR], [HL, SR], [HR, SL]] as const).map(([a, b]) => [a, b, rest(a, b) * 0.9, rest(a, b)] as const),
  [SL, HD, rest(SL, HD) * 0.92, rest(SL, HD) * 1.06], [SR, HD, rest(SR, HD) * 0.92, rest(SR, HD) * 1.06],
  [HL, HD, rest(HL, HD) * 0.88, 9], [HR, HD, rest(HR, HD) * 0.88, 9],
  [HL, AL, 0.42, 9], [HR, AR, 0.42, 9], [SL, WL, 0.24, 9], [SR, WR, 0.24, 9],
  [KL, KR, 0.15, 0.78], [AL, AR, 0.15, 0.92], [WL, HD, 0.2, 9], [WR, HD, 0.2, 9], [WL, HR, 0.2, 9], [WR, HL, 0.2, 9],
  [EL, HL, 0.2, 9], [ER, HR, 0.2, 9],
];

const LINK_A = Uint8Array.from(LINKS, (l) => l[0]), LINK_B = Uint8Array.from(LINKS, (l) => l[1]);
const LINK_LO = Float64Array.from(LINKS, (l) => l[2]), LINK_HI = Float64Array.from(LINKS, (l) => l[3]);
const NEARS = [[HL, AL], [HR, AR], [KL, SL], [KR, SR]] as const;

/** 膝と肩の最小の間隔。狭いほど体が二つ折りになる(直角で0.63) */
const FOLD: Record<FallStyle, number> = {
  back: 0.76, front: 0.74, left: 0.62, right: 0.62, crumple: 0.42, sit: 0.58, spin: 0.46, dive: 0.5, blown: 0.6, kneel: 0.76, stagger: 0.74,
};

const STEP = 1 / 90;
const ITERATIONS = 6;
const { rot: R, pos: P } = SOLDIER_POSE;
const { basis, mulTranspose, mulInto, setYpr, BASIS } = soldierMath;
const E = new Float64Array(9);
const T = new Float64Array(9);

/** 1体の倒れる動き。座標は死んだ時の体の中(足元が原点) */
export class SoldierFall {
  style: FallStyle = 'back';
  /** 進めた時刻 */
  time = 0;
  asleep = false;
  private readonly startRot = new Float32Array(SOLDIER_BONE_COUNT * 9);
  private readonly startPos = new Float32Array(SOLDIER_BONE_COUNT * 3);
  private readonly at = new Float64Array(N * 3);
  private readonly old = new Float64Array(N * 3);
  private readonly cause: FallCause = { side: 0, vr: 0, vf: 0, vy: 0, head: false, blast: false, seed: 0 };
  /** 倒れ始めの点の間隔。しゃがんでいた時に、決まった下限まで一気に押し広げると体が跳ね上がる */
  private readonly near = new Float64Array(LINKS.length + 4);
  private hold = 0;
  private quiet = 0;
  private floor = 0;
  private wallX = 0;
  private wallZ = 0;
  private wallAt = 9;
  /** 撃たれた所を手で押さえている時間 */
  private clutch = 0;
  private readonly gun = new Float64Array(8); // 位置3、速さ3、向き、上下
  private gunRoll = 0;
  /** 銃が手から離れる時刻。それまでは右手に付いていく */
  private gunDrop = 0;

  /** いま描いている姿勢(pose の row 行)から倒れ始める。floor は足元から地面までの高さ(負) */
  begin(poses: PoseTexture, row: number, cause: FallCause, style: FallStyle, floor: number): void {
    const { data } = poses;
    let o = poses.offset(row);
    for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1, o += 12) {
      const bx = BIND[b * 3]!, by = BIND[b * 3 + 1]!, bz = BIND[b * 3 + 2]!;
      for (let r = 0; r < 3; r += 1) {
        const x = data[o + r * 4]!, y = data[o + r * 4 + 1]!, z = data[o + r * 4 + 2]!;
        this.startRot[b * 9 + r * 3] = x;
        this.startRot[b * 9 + r * 3 + 1] = y;
        this.startRot[b * 9 + r * 3 + 2] = z;
        this.startPos[b * 3 + r] = data[o + r * 4 + 3]! + x * bx + y * by + z * bz;
      }
    }
    Object.assign(this.cause, cause);
    this.style = style;
    this.floor = Math.min(0, floor);
    this.wallAt = 9;
    this.restart();
  }

  /** 倒れる先にある壁。体の中の向き(x,z)と、そこまでの距離 */
  setWall(x: number, z: number, distance: number): void {
    this.wallX = x;
    this.wallZ = z;
    this.wallAt = distance;
  }

  /** 倒れていく向き(体の中の x,z)。壁を調べるのに使う */
  heading(): readonly [number, number] {
    const { side, vr, vf } = this.cause;
    const x = Math.sin(side) * 1.5 + vr * 0.5, z = Math.cos(side) * 1.5 - vf * 0.5;
    const l = Math.hypot(x, z) || 1;
    return [x / l, z / l];
  }

  private restart(): void {
    const { at, old, startPos, startRot, cause, style } = this;
    this.time = 0;
    this.asleep = false;
    this.quiet = 0;
    for (let i = 0; i < N; i += 1) {
      const b = JOINT[i]! * 3;
      for (let r = 0; r < 3; r += 1) at[i * 3 + r] = startPos[b + r]!;
      if (i === HD) for (let r = 0; r < 3; r += 1) at[i * 3 + r] = at[i * 3 + r]! + startRot[J.HEAD * 9 + r * 3 + 1]! * HEAD_UP;
    }
    LINKS.forEach(([a, b], i) => { this.near[i] = this.apart(a, b); });
    NEARS.forEach(([a, b], i) => { this.near[LINKS.length + i] = this.apart(a, b); });
    // 撃たれた勢い。弾は side の向きから来るので、体はその反対へ押される
    const px = Math.sin(cause.side), pz = Math.cos(cause.side);
    const s = cause.seed * 2 - 1;
    const keep = style === 'dive' ? 1 : 0.8;
    for (let i = 0; i < N; i += 1) {
      const upper = i === SL || i === SR || i === HD || (i >= EL);
      let vx = cause.vr * keep, vy = cause.vy, vz = -cause.vf * keep;
      const push = (amount: number): void => { vx += px * amount; vz += pz * amount; };
      if (style === 'back') push(upper ? 3.1 : i <= HR ? 1.3 : i === KL || i === AL ? -1.5 : -0.3);
      else if (style === 'sit') { push(i <= HR ? 1.9 : upper ? 1.7 : -0.8); vy -= i <= HR ? 1.3 : 0; }
      else if (style === 'front') { push(upper ? 0.5 : 0); vz -= upper ? 1.9 : i <= HR ? 0.7 : 0; }
      else if (style === 'left' || style === 'right') {
        const dir = style === 'left' ? -1 : 1;
        vx += dir * (upper ? 2.3 : i <= HR ? 1.1 : 0);
        push(upper ? 0.4 : 0);
      } else if (style === 'crumple') {
        vy -= i <= HR ? 1.9 : upper ? 1.1 : 0;
        push(i === HD ? 1.6 : upper ? 0.35 : -0.2);
        vx += s * 0.7 * (upper ? 1 : 0.2);
        vz -= upper ? 0.5 : -0.25;
      } else if (style === 'spin') {
        const dir = s >= 0 ? 1 : -1;
        const right = i === SR || i === ER || i === WR, left = i === SL || i === EL || i === WL;
        push(upper ? 1.5 : 0.5);
        vz += dir * (right ? 2.7 : left ? -2.5 : 0);
        vx += dir * (i === HD ? 0.8 : 0);
      } else if (style === 'dive') {
        // 足がもつれ、走っていた勢いのまま頭から前へ突っ込む。肩から入る側は人による
        vz -= upper ? 1.7 : i <= HR ? 0.5 : 0;
        vy += upper ? -1.5 : i <= HR ? 1.1 : 0;
        if (i === AL || i === KL) vz += 2.4;
        if (i === AR) vy += 1.2;
        vx += s * (upper ? 1.1 : 0.2);
        if (i === (s > 0 ? SR : SL)) { vz -= 1.2; vy -= 0.8; }
      } else if (style === 'kneel') {
        // 膝から落ちる。上体はしばらく起きている
        vy -= i <= HR ? 2.2 : upper ? 1.9 : 0;
        vz -= i <= HR ? 1 : i === KL || i === KR ? 1.9 : 0;
        push(upper ? 0.5 : 0);
      } else if (style === 'stagger') {
        // 片足を後ろへ引いてこらえ、それから崩れる
        push(upper ? 1.9 : i <= HR ? 1.7 : 0);
        if (i === (s > 0 ? AR : AL)) { push(2.4); vy += 1.1; }
        if (i === (s > 0 ? KR : KL)) push(2);
        vx += s * (upper ? 0.5 : 0.2);
      } else {
        push(upper ? 4.6 : 3.4);
        vy += 2.9 + (i === AL || i === AR ? 1.8 : 0) + (i === HD ? -1 : 0);
        vx += s * (upper ? 1.4 : -0.9);
      }
      if (cause.head && i === HD) { push(3.2); vy += 0.6; }
      old[i * 3] = at[i * 3]! - vx * STEP;
      old[i * 3 + 1] = at[i * 3 + 1]! - vy * STEP;
      old[i * 3 + 2] = at[i * 3 + 2]! - vz * STEP;
    }
    // 脚に力が残っている時間。長いほど棒のように倒れる
    this.hold = { back: 0.27, front: 0.36, left: 0.38, right: 0.38, crumple: 0.1, sit: 0.16, spin: 0.38, dive: 0.08, blown: 0, kneel: 0.02, stagger: 0.5 }[style]
      * (cause.head ? 0.55 : 1) * (0.7 + cause.seed * 0.6);

    const grab = (cause.seed * 7.3) % 1;
    this.clutch = style === 'kneel' || style === 'stagger' ? 0.9 : style === 'blown' || style === 'dive' || cause.head || grab > 0.55 ? 0 : 0.5 + grab;

    const w = J.WEAPON;
    for (let r = 0; r < 3; r += 1) this.gun[r] = startPos[w * 3 + r]!;
    this.gun[6] = Math.atan2(startRot[w * 9 + 2]!, startRot[w * 9 + 8]!);
    this.gun[7] = Math.asin(Math.max(-1, Math.min(1, -startRot[w * 9 + 5]!)));
    this.gunRoll = Math.atan2(startRot[w * 9 + 3]!, startRot[w * 9 + 4]!);
    this.gunDrop = (style === 'blown' ? 0.05 : 0.2) + cause.seed * 0.3;
  }

  /** 時刻 t(秒)まで進める。戻る時は最初からやり直す */
  seek(t: number): void {
    if (t < this.time - 1e-4) this.restart();
    while (this.time + STEP <= t && !this.asleep) this.step();
    if (this.asleep) this.time = Math.max(this.time, t);
  }

  private step(): void {
    const { at, old, floor } = this;
    this.time += STEP;
    const t = this.time;
    const g = 8.4 * STEP * STEP;
    let energy = 0;
    const slick = this.style === 'dive' || this.style === 'front';
    const settled = t > 0.15 && (this.style !== 'blown' || at[1]! < floor + 0.35);
    this.topple(t);
    for (let i = 0; i < N; i += 1) {
      const o = i * 3;
      const grounded = at[o + 1]! <= floor + RADIUS[i]! + 0.004;
      // 手と頭は引っかからずに滑る。止めると、走っていた体が手を支点に起き上がる
      const keep = grounded ? (slick && i >= EL ? 0.93 : i === HD ? 0.86 : 0.74) : 0.994;
      let vy = (at[o + 1]! - old[o + 1]!) * (grounded ? 0.9 : 0.997);
      // 骨の長さを直した反動で、倒れた体が起き上がらないようにする
      if (vy > 0 && settled) vy *= 0.55;
      const vx = (at[o]! - old[o]!) * keep, vz = (at[o + 2]! - old[o + 2]!) * keep;
      old[o] = at[o]!; old[o + 1] = at[o + 1]!; old[o + 2] = at[o + 2]!;
      at[o] = at[o]! + vx;
      at[o + 1] = at[o + 1]! + vy - g;
      at[o + 2] = at[o + 2]! + vz;
      energy += vx * vx + vy * vy + vz * vz;
    }
    // 力が抜けるまでは、足の裏が地面に残り、膝が伸びたまま
    const stiff = this.hold > 0 ? 1 - smooth(this.hold * 0.5, this.hold * 1.5, t) : 0;
    const { near } = this;
    const q = LINKS.length, ease = t * 0.25, fold = FOLD[this.style];
    for (let k = 0; k < ITERATIONS; k += 1) {
      for (let i = 0; i < LINKS.length; i += 1) {
        const lo = LINK_LO[i]!, hi = LINK_HI[i]!;
        this.link(LINK_A[i]!, LINK_B[i]!, lo === hi ? lo : Math.min(lo, near[i]! + ease), hi);
      }
      if (stiff > 0.02) {
        const leg = mix(0.45, 0.8, stiff);
        this.link(HL, AL, Math.min(leg, near[q]!), 9);
        this.link(HR, AR, Math.min(leg, near[q + 1]!), 9);
      }
      if (t < this.clutch) {
        // 左手で胸か腹を押さえる
        const low = this.cause.seed > 0.5;
        this.link(WL, low ? HR : SR, 0.2, Math.max(low ? 0.3 : 0.24, 0.9 - t * 3));
      }
      this.link(KL, SL, Math.min(fold, near[q + 2]! + ease), 9);
      this.link(KR, SR, Math.min(fold, near[q + 3]! + ease), 9);
      this.bend();
      for (let i = 0; i < N; i += 1) {
        const o = i * 3, r = floor + RADIUS[i]!;
        if (at[o + 1]! < r) at[o + 1] = r;
        const d = at[o]! * this.wallX + at[o + 2]! * this.wallZ - this.wallAt + RADIUS[i]!;
        if (d > 0) { at[o] = at[o]! - this.wallX * d; at[o + 2] = at[o + 2]! - this.wallZ * d; }
      }
    }
    this.stepGun(t);
    this.quiet = energy < 2.4e-5 ? this.quiet + STEP : 0;
    if (this.quiet > 0.3 || t > 4.5) this.asleep = true;
  }

  private apart(a: number, b: number): number {
    const { at } = this;
    return Math.hypot(at[a * 3]! - at[b * 3]!, at[a * 3 + 1]! - at[b * 3 + 1]!, at[a * 3 + 2]! - at[b * 3 + 2]!);
  }

  /** 腰を突き上げた形で止まった体を横へ崩す。膝をついた体は、少し待ってから前か横へ倒す */
  private topple(t: number): void {
    const { at, cause } = this;
    if (t > 0.55 && at[1]! + at[4]! > 2 * this.floor + 0.5) {
      const dx = at[3]! - at[0]!, dz = at[5]! - at[2]!;
      const k = ((cause.seed > 0.5 ? 1 : -1) * 5 * STEP * STEP) / (Math.hypot(dx, dz) + 0.05);
      for (const o of [HL * 3, HR * 3]) {
        at[o] = at[o]! + dx * k;
        at[o + 2] = at[o + 2]! + dz * k;
      }
    }
    if (this.style !== 'kneel') return;
    const from = 0.5 + cause.seed * 0.35;
    if (t < from || t > from + 0.35) return;
    const turn = ((cause.seed * 11.7) % 1) * 2 - 1;
    const ax = turn * 3.4 * STEP * STEP, az = -(3.6 - Math.abs(turn) * 2.6) * STEP * STEP;
    for (const i of [SL, SR, HD]) {
      at[i * 3] = at[i * 3]! + ax;
      at[i * 3 + 2] = at[i * 3 + 2]! + az;
    }
  }

  private link(a: number, b: number, lo: number, hi: number): void {
    const { at } = this;
    const i = a * 3, j = b * 3;
    const dx = at[j]! - at[i]!, dy = at[j + 1]! - at[i + 1]!, dz = at[j + 2]! - at[i + 2]!;
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    const want = d < lo ? lo : d > hi ? hi : d;
    if (want === d) return;
    const wa = MASS_INV[a]!, wb = MASS_INV[b]!;
    const k = (d - want) / d / (wa + wb);
    at[i] = at[i]! + dx * k * wa; at[i + 1] = at[i + 1]! + dy * k * wa; at[i + 2] = at[i + 2]! + dz * k * wa;
    at[j] = at[j]! - dx * k * wb; at[j + 1] = at[j + 1]! - dy * k * wb; at[j + 2] = at[j + 2]! - dz * k * wb;
  }

  /** 膝は前へ、肘は後ろへしか曲がらない。腿は後ろへ大きくは開かない */
  private bend(): void {
    const { at } = this;
    const rx = at[3]! - at[0]!, ry = at[4]! - at[1]!, rz = at[5]! - at[2]!;
    const ux = at[6]! + at[9]! - at[0]! - at[3]!, uy = at[7]! + at[10]! - at[1]! - at[4]!, uz = at[8]! + at[11]! - at[2]! - at[5]!;
    let fx = uy * rz - uz * ry, fy = uz * rx - ux * rz, fz = ux * ry - uy * rx;
    const l = Math.hypot(fx, fy, fz) || 1;
    fx /= l; fy /= l; fz /= l;
    this.hinge(HL, KL, AL, 0.51, fx, fy, fz, 0.012, 0.6);
    this.hinge(HR, KR, AR, 0.51, fx, fy, fz, 0.012, 0.6);
    this.hinge(SL, EL, WL, 0.53, -fx, -fy, -fz, -0.05, 0.3);
    this.hinge(SR, ER, WR, 0.53, -fx, -fy, -fz, -0.05, 0.3);
    for (let side = 0; side < 2; side += 1) {
      const o = (HL + side) * 3, q = (KL + side) * 3;
      const back = -((at[q]! - at[o]!) * fx + (at[q + 1]! - at[o + 1]!) * fy + (at[q + 2]! - at[o + 2]!) * fz) - 0.15;
      if (back > 0) {
        at[q] = at[q]! + fx * back * 0.4; at[q + 1] = at[q + 1]! + fy * back * 0.4; at[q + 2] = at[q + 2]! + fz * back * 0.4;
        at[o] = at[o]! - fx * back * 0.15; at[o + 1] = at[o + 1]! - fy * back * 0.15; at[o + 2] = at[o + 2]! - fz * back * 0.15;
      }
    }
  }

  private hinge(a: number, m: number, b: number, ratio: number, fx: number, fy: number, fz: number, least: number, gain: number): void {
    const { at } = this;
    const i = a * 3, j = m * 3, k = b * 3;
    let out = 0;
    out += (at[j]! - at[i]! - (at[k]! - at[i]!) * ratio) * fx;
    out += (at[j + 1]! - at[i + 1]! - (at[k + 1]! - at[i + 1]!) * ratio) * fy;
    out += (at[j + 2]! - at[i + 2]! - (at[k + 2]! - at[i + 2]!) * ratio) * fz;
    const miss = (least - out) * gain;
    if (miss <= 0) return;
    at[j] = at[j]! + fx * miss * 0.6; at[j + 1] = at[j + 1]! + fy * miss * 0.6; at[j + 2] = at[j + 2]! + fz * miss * 0.6;
    for (let o = i; ; o = k) {
      at[o] = at[o]! - fx * miss * 0.25; at[o + 1] = at[o + 1]! - fy * miss * 0.25; at[o + 2] = at[o + 2]! - fz * miss * 0.25;
      if (o === k) break;
    }
  }

  private ankle(shin: number, foot: number, toe: number): number {
    const o = shin * 9 + 3;
    const vx = BIND[toe * 3]! - BIND[foot * 3]!, vy = BIND[toe * 3 + 1]! - BIND[foot * 3 + 1]!, vz = BIND[toe * 3 + 2]! - BIND[foot * 3 + 2]!;
    const a = R[o + 1]! * vy + R[o + 2]! * vz, b = R[o + 2]! * vy - R[o + 1]! * vz;
    const least = this.floor + 0.035 - P[foot * 3 + 1]! - R[o]! * vx;
    const loose = -0.5;
    if (a * Math.cos(loose) + b * Math.sin(loose) >= least) return loose;
    const m = Math.sqrt(a * a + b * b) || 1e-6, mid = Math.atan2(b, a), open = Math.acos(Math.max(-1, Math.min(1, least / m)));
    const up = mid + open, down = mid - open;
    const bend = (v: number): number => Math.max(-1.4, Math.min(0.6, Math.atan2(Math.sin(v), Math.cos(v))));
    // 足首が曲がる範囲で、つま先が高くなる方。同じなら今の形に近い方
    const cost = (v: number): number => Math.max(0, least - a * Math.cos(v) - b * Math.sin(v)) * 40 + Math.abs(v - loose);
    const p = bend(up), q = bend(down);
    return cost(p) < cost(q) ? p : q;
  }

  private stepGun(t: number): void {
    const { gun, floor, at, old, startPos } = this;
    if (t < this.gunDrop) {
      for (let r = 0; r < 3; r += 1) {
        const hand = WR * 3 + r;
        gun[r] = startPos[J.WEAPON * 3 + r]! + at[hand]! - startPos[J.HAND[1] * 3 + r]!;
        gun[3 + r] = Math.max(-3.5, Math.min(3.5, (at[hand]! - old[hand]!) / STEP));
      }
      gun[1] = Math.max(gun[1]!, floor + 0.06);
      gun[7] = gun[7]! - 1.1 * STEP;
      return;
    }
    gun[4] = gun[4]! - 9.8 * STEP;
    for (let r = 0; r < 3; r += 1) gun[r] = gun[r]! + gun[3 + r]! * STEP;
    const rest = floor + 0.035;
    if (gun[1]! <= rest) {
      gun[1] = rest;
      gun[4] = gun[4]! < -1.2 ? -gun[4]! * 0.22 : 0;
      gun[3] = gun[3]! * 0.86;
      gun[5] = gun[5]! * 0.86;
    }
    // 落ちるにつれて横倒しになる
    const near = smooth(0.7, 0.05, gun[1]! - rest);
    const side = this.cause.seed > 0.5 ? 1 : -1;
    gun[7] = gun[7]! + (0 - gun[7]!) * near * 0.16;
    this.gunRoll += (side * Math.PI * 0.5 - this.gunRoll) * near * 0.16;
    gun[6] = gun[6]! + (1 - near) * side * 1.6 * STEP;
  }

  /** いまの形を骨の姿勢に直して、row 行へ書く */
  write(poses: PoseTexture, row: number): void {
    const { at } = this;
    const mx = (at[0]! + at[3]!) / 2, my = (at[1]! + at[4]!) / 2, mz = (at[2]! + at[5]!) / 2;
    const nx = (at[6]! + at[9]!) / 2, ny = (at[7]! + at[10]!) / 2, nz = (at[8]! + at[11]!) / 2;
    const ux = nx - mx, uy = ny - my, uz = nz - mz;
    upright(R, J.PELVIS * 9, at[3]! - at[0]!, at[4]! - at[1]!, at[5]! - at[2]!, ux, uy, uz);
    upright(R, J.SPINE2 * 9, at[9]! - at[6]!, at[10]! - at[7]!, at[11]! - at[8]!, ux, uy, uz);
    for (let i = 0; i < 9; i += 1) R[J.SPINE1 * 9 + i] = R[J.PELVIS * 9 + i]! + R[J.SPINE2 * 9 + i]!;
    orthonormal(R, J.SPINE1 * 9);
    put(J.PELVIS, mx, my, mz, J.PELVIS * 9, 0, 0.05, 0);
    put(J.SPINE2, nx, ny, nz, J.SPINE2 * 9, 0, -0.2, 0);
    for (let r = 0; r < 3; r += 1) P[J.SPINE1 * 3 + r] = mix(P[J.PELVIS * 3 + r]!, P[J.SPINE2 * 3 + r]!, 0.42);
    put(J.NECK, P[J.SPINE2 * 3]!, P[J.SPINE2 * 3 + 1]!, P[J.SPINE2 * 3 + 2]!, J.SPINE2 * 9, 0, 0.25, 0);
    const hx = at[12]! - P[J.NECK * 3]!, hy = at[13]! - P[J.NECK * 3 + 1]!, hz = at[14]! - P[J.NECK * 3 + 2]!;
    upright(R, J.HEAD * 9, R[J.SPINE2 * 9]!, R[J.SPINE2 * 9 + 3]!, R[J.SPINE2 * 9 + 6]!, hx, hy, hz, true);
    for (let i = 0; i < 9; i += 1) R[J.NECK * 9 + i] = R[J.HEAD * 9 + i]! + R[J.SPINE2 * 9 + i]!;
    orthonormal(R, J.NECK * 9);
    put(J.HEAD, P[J.NECK * 3]!, P[J.NECK * 3 + 1]!, P[J.NECK * 3 + 2]!, J.NECK * 9, 0, 0.09, -0.016);
    const fo = J.PELVIS * 9;
    const fx = -R[fo + 2]!, fy = -R[fo + 5]!, fz = -R[fo + 8]!;
    for (const s of [0, 1] as const) {
      const c = J.CLAV[s];
      for (let i = 0; i < 9; i += 1) R[c * 9 + i] = R[J.SPINE2 * 9 + i]!;
      put(c, nx, ny, nz, c * 9, s === 0 ? -0.03 : 0.03, -0.01, -0.007);
      limb(at, s === 0 ? HL : HR, s === 0 ? KL : KR, s === 0 ? AL : AR, J.THIGH[s], J.SHIN[s], J.FOOT[s], fx, fy, fz, 0.07);
      limb(at, s === 0 ? SL : SR, s === 0 ? EL : ER, s === 0 ? WL : WR, J.UARM[s], J.FARM[s], J.HAND[s], -fx, -fy, -fz, 0.07);
      // 足首は力が抜けて伸びる。つま先が地面へ潜る向きなら、潜らない角度まで回す。手は前腕にそのまま付いていく
      setYpr(E, 0, 0, this.ankle(J.SHIN[s], J.FOOT[s], J.TOE[s]), 0);
      mulInto(R, J.FOOT[s] * 9, R, J.SHIN[s] * 9, E, 0);
      for (let i = 0; i < 9; i += 1) {
        R[J.TOE[s] * 9 + i] = R[J.FOOT[s] * 9 + i]!;
        R[J.HAND[s] * 9 + i] = R[J.FARM[s] * 9 + i]!;
      }
      const f = J.FOOT[s], q = J.TOE[s];
      put(q, P[f * 3]!, P[f * 3 + 1]!, P[f * 3 + 2]!, f * 9, BIND[q * 3]! - BIND[f * 3]!, BIND[q * 3 + 1]! - BIND[f * 3 + 1]!, BIND[q * 3 + 2]! - BIND[f * 3 + 2]!);
    }
    const w = J.WEAPON;
    setYpr(R, w * 9, this.gun[6]!, this.gun[7]!, this.gunRoll);
    for (let r = 0; r < 3; r += 1) P[w * 3 + r] = this.gun[r]!;
    for (const m of [J.MAG, J.PROP]) {
      for (let i = 0; i < 9; i += 1) R[m * 9 + i] = R[w * 9 + i]!;
      put(m, P[w * 3]!, P[w * 3 + 1]!, P[w * 3 + 2]!, w * 9, BIND[m * 3]! - BIND[w * 3]!, BIND[m * 3 + 1]! - BIND[w * 3 + 1]!, BIND[m * 3 + 2]! - BIND[w * 3 + 2]!);
    }
    // 生きていた時の姿勢から、0.16秒でつなぐ
    const k = smooth(0, 0.16, this.time);
    if (k < 1) {
      for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1) {
        for (let i = 0; i < 9; i += 1) R[b * 9 + i] = mix(this.startRot[b * 9 + i]!, R[b * 9 + i]!, k);
        if (b !== J.PROP) orthonormal(R, b * 9);
      }
    }
    writeSoldierPose(poses, row, R, P, true);
  }
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** 右の向きと上の向きから、体の枠(列が右、上、後ろ)を作る。upFirst なら上の向きを正確に守る */
function upright(out: Float64Array, o: number, rx: number, ry: number, rz: number, ux: number, uy: number, uz: number, upFirst = false): void {
  let zx = ry * uz - rz * uy, zy = rz * ux - rx * uz, zz = rx * uy - ry * ux;
  let l = Math.hypot(zx, zy, zz) || 1e-6;
  zx /= l; zy /= l; zz /= l;
  if (upFirst) {
    l = Math.hypot(ux, uy, uz) || 1e-6;
    ux /= l; uy /= l; uz /= l;
    rx = uy * zz - uz * zy; ry = uz * zx - ux * zz; rz = ux * zy - uy * zx;
  } else {
    l = Math.hypot(rx, ry, rz) || 1e-6;
    rx /= l; ry /= l; rz /= l;
    ux = zy * rz - zz * ry; uy = zz * rx - zx * rz; uz = zx * ry - zy * rx;
  }
  out[o] = rx; out[o + 1] = ux; out[o + 2] = zx;
  out[o + 3] = ry; out[o + 4] = uy; out[o + 5] = zy;
  out[o + 6] = rz; out[o + 7] = uz; out[o + 8] = zz;
}

function orthonormal(m: Float64Array, o: number): void {
  upright(m, o, m[o]!, m[o + 3]!, m[o + 6]!, m[o + 1]!, m[o + 4]!, m[o + 7]!);
}

function put(bone: number, x: number, y: number, z: number, o: number, ox: number, oy: number, oz: number): void {
  P[bone * 3] = x + R[o]! * ox + R[o + 1]! * oy + R[o + 2]! * oz;
  P[bone * 3 + 1] = y + R[o + 3]! * ox + R[o + 4]! * oy + R[o + 5]! * oz;
  P[bone * 3 + 2] = z + R[o + 6]! * ox + R[o + 7]! * oy + R[o + 8]! * oz;
}

/** 3つの点から、上下2本の骨の向きを決める。p は曲がる側で、点がまっすぐな時だけ効く */
function limb(at: Float64Array, a: number, m: number, b: number, up: number, low: number, end: number, px: number, py: number, pz: number, bias: number): void {
  const i = a * 3, j = m * 3, k = b * 3;
  let ax = at[j]! - at[i]!, ay = at[j + 1]! - at[i + 1]!, az = at[j + 2]! - at[i + 2]!;
  let bx = at[k]! - at[j]!, by = at[k + 1]! - at[j + 1]!, bz = at[k + 2]! - at[j + 2]!;
  const qx = at[j]! - (at[i]! + at[k]!) / 2 + px * bias, qy = at[j + 1]! - (at[i + 1]! + at[k + 1]!) / 2 + py * bias, qz = at[j + 2]! - (at[i + 2]! + at[k + 2]!) / 2 + pz * bias;
  let l = Math.hypot(ax, ay, az) || 1e-6;
  ax /= l; ay /= l; az /= l;
  l = Math.hypot(bx, by, bz) || 1e-6;
  bx /= l; by /= l; bz /= l;
  basis(T, ax, ay, az, qx, qy, qz);
  mulTranspose(R, up * 9, T, BASIS[up]!);
  basis(T, bx, by, bz, qx, qy, qz);
  mulTranspose(R, low * 9, T, BASIS[low]!);
  for (let r = 0; r < 3; r += 1) {
    P[up * 3 + r] = at[i + r]!;
    P[low * 3 + r] = at[j + r]!;
    P[end * 3 + r] = at[k + r]!;
  }
}
