import { Spring } from '../core/spring';
import type { WeaponClass, WeaponDef } from '../game/weapons';
import type { VisualRecoilProfile } from './viewmodel';

/** 銃の動きを決める、プレイヤーの今の様子。省けるものは、止まって立っている時の値になる */
export interface GunMotionInput {
  /** 見た目の覗き込み 0..1 */
  ads: number;
  /** このコマの視点の動き(px) */
  mouseDX: number;
  mouseDY: number;
  /** 走る速さに対する割合 0..1 */
  moveFactor: number;
  grounded: boolean;
  sprinting?: boolean;
  sliding?: boolean;
  /** 右が正、前が正。走る速さに対する割合 */
  strafe?: number;
  forward?: number;
  /** 上が正(m/s) */
  riseSpeed?: number;
  /** 目の高さが変わる速さ(m/s)。しゃがみで負 */
  eyeSpeed?: number;
  /** 歩きの位相(ラジアン)。πごとに足が着く */
  stride?: number;
  /** 銃口の先の壁までの距離(m)。無ければ Infinity */
  wallDistance?: number;
  /** 投げ物を構えている */
  cooking?: boolean;
  /** 揺れの大きさ。画面揺れを減らす設定では1より小さい */
  motionScale: number;
}

const WEIGHT: Record<WeaponClass, number> = {
  ar: 1, smg: 0.72, lmg: 1.6, br: 1.15, marksman: 1.25, sniper: 1.5, shotgun: 1.2, pistol: 0.6, launcher: 1.7, exotic: 1,
};

// 決まった動き。1行は 時刻(0..1)、位置 x y z、回転 x y z
interface Clip {
  readonly seconds: number;
  /** この割合より前なら、途中でやめられる。やめた時はここから先を見せて元へ戻す */
  readonly exit: number;
  readonly poses: readonly (readonly [number, number, number, number, number, number, number])[];
}

const INSPECT: Clip = {
  seconds: 3.4,
  exit: 0.86,
  poses: [
    [0, 0, 0, 0, 0, 0, 0],
    [0.16, -0.07, 0.05, 0.02, 0.2, 0.62, 0.42],
    [0.42, -0.08, 0.055, 0.02, 0.24, 0.72, 0.5],
    // 左腕の付け根が画面へ出ない範囲で、銃口を上げて寝かせる
    [0.6, -0.1, 0.03, 0.05, 0.5, -0.06, -0.62],
    [0.84, -0.1, 0.03, 0.05, 0.46, -0.12, -0.7],
    [1, 0, 0, 0, 0, 0, 0],
  ],
};
// 銃の背で突く。当たりは押した瞬間に決まるので、溜めを作らず一気に出す
const STRIKE: Clip = {
  seconds: 0.42,
  exit: 0,
  poses: [
    [0, 0, 0, 0, 0, 0, 0],
    [0.16, -0.075, 0.015, -0.1, 0.22, 0.5, 0.95],
    [0.3, -0.1, -0.005, -0.08, 0.1, 0.6, 1.1],
    [0.62, -0.02, -0.03, 0.03, -0.08, 0.14, 0.2],
    [1, 0, 0, 0, 0, 0, 0],
  ],
};
// 投げる。銃を右下へ引いて、振った勢いで戻る。構えていた分(COOK)に足す
const TOSS: Clip = {
  seconds: 0.46,
  exit: 0,
  poses: [
    [0, 0, 0, 0, 0, 0, 0],
    [0.3, 0.04, -0.08, 0.05, -0.2, 0.12, -0.24],
    [0.66, 0.006, 0.012, -0.012, 0.05, -0.02, 0.05],
    [1, 0, 0, 0, 0, 0, 0],
  ],
};

// 投げ物を構える間の銃。右下へ傾けて、左手のための場所を空ける
const COOK = [0.05, -0.1, 0.04, -0.22, 0.1, -0.28] as const;

const smooth = (t: number): number => t * t * (3 - 2 * t);
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * 一人称の銃の、手で持っている感じの動き。位置(m)と回転(ラジアン)を足し算で返す。
 * 弾の行き先には関わらない。覗き込むほど小さくなり、覗き切った姿勢そのものは動かさない。
 */
export class GunMotion {
  readonly out = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };

  private readonly back = new Spring(42, 0.62);
  private readonly climb = new Spring(38, 0.55);
  private readonly side = new Spring(40, 0.6);
  private readonly twist = new Spring(32, 0.5);
  private readonly lagX = new Spring(14, 0.62);
  private readonly lagY = new Spring(14, 0.62);
  private readonly lean = new Spring(11, 0.7);
  private readonly push = new Spring(11, 0.8);
  private readonly fall = new Spring(13, 0.6);
  private readonly dip = new Spring(17, 0.5);
  private readonly nod = new Spring(15, 0.5);
  private readonly crouch = new Spring(14, 0.7);
  private readonly run = new Spring(15, 0.88);
  private readonly slide = new Spring(14, 0.75);
  private readonly wall = new Spring(13, 0.9);
  private readonly cook = new Spring(17, 0.82);
  private step = 0;
  private walk = 0;
  private breath = 0;
  // 撃ち続けると、銃が少し押し込まれたまま暴れる
  private sustain = 0;
  private jitterX = 0;
  private jitterY = 0;
  private clip: Clip | null = null;
  private clipS = 0;
  private seed = 0x1d872b41;
  private longGun = true;
  private bare = false;
  private runOmega = 15;
  /** 走りの構えから急いで戻している残り(秒) */
  private rushS = 0;
  /** 銃口までの長さ(m)。壁に近い時の引きに使う */
  private reach = 1;
  private recoil: VisualRecoilProfile = { back: 0, pitch: 0, yaw: 0, roll: 0 };

  // 試合の乱数を使うと、撃った数で弾の散らばりが変わる
  private rnd(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) | 0;
    return (this.seed >>> 0) / 4294967296;
  }

  equip(def: WeaponDef, recoil: VisualRecoilProfile, reach: number): void {
    const weight = Math.sqrt(WEIGHT[def.class]);
    this.recoil = recoil;
    this.reach = reach;
    this.bare = def.shape === 'fists';
    this.longGun = def.class !== 'pistol' && def.shape !== 'machine-pistol';
    this.lagX.omega = this.lagY.omega = 14 / weight;
    this.runOmega = 15 / weight;
    // 重い銃は、ゆっくり大きく跳ねる
    const slow = def.scope === true || def.class === 'sniper' ? 0.52 : def.class === 'shotgun' || def.class === 'launcher' ? 0.66 : 1;
    this.back.omega = 42 * slow;
    this.climb.omega = 38 * slow;
    this.twist.omega = 32 * slow;
    for (const s of [this.back, this.climb, this.side, this.twist]) s.reset();
    this.sustain = this.jitterX = this.jitterY = 0;
    this.clip = null;
  }

  /** 走りながら引き金を引いた。抱えた銃を一気に起こす */
  hurry(): void {
    this.rushS = 0.3;
  }

  fire(): void {
    const { recoil } = this;
    if (this.run.value > 0.1) this.hurry();
    const k = 0.9 + this.rnd() * 0.25;
    this.back.punch(recoil.back * k);
    this.climb.punch(recoil.pitch * k);
    const way = (this.rnd() < 0.5 ? -1 : 1) * (0.5 + this.rnd() * 0.5);
    this.side.punch(recoil.yaw * way);
    this.twist.punch(recoil.roll * (this.rnd() * 2 - 1) * 1.6);
    this.sustain = Math.min(1, this.sustain + 0.16);
    this.jitterX = this.rnd() * 2 - 1;
    this.jitterY = this.rnd() * 2 - 1;
    this.clip = null;
  }

  /** 弾切れで引き金だけが落ちた */
  dryFire(): void {
    this.climb.punch(-0.012);
    this.twist.punch(0.014);
  }

  /** 着地。strength 0..1 */
  land(strength: number): void {
    this.dip.punch(-0.032 - 0.07 * strength);
    this.nod.punch(-0.045 - 0.08 * strength);
  }

  inspect(): void {
    if (!this.clip && !this.bare) this.play(INSPECT);
  }

  /** 近接で突く */
  strike(): void {
    this.play(STRIKE);
  }

  /** 投げ物を投げる */
  toss(): void {
    this.play(TOSS);
  }

  private play(clip: Clip): void {
    this.clip = clip;
    this.clipS = 0;
  }

  get inspecting(): boolean {
    return this.clip === INSPECT;
  }

  cancelInspect(): void {
    if (this.clip === INSPECT) this.clipS = Math.max(this.clipS, INSPECT.seconds * INSPECT.exit);
  }

  update(dt: number, s: GunMotionInput): typeof this.out {
    const { out } = this;
    const hip = 1 - s.ads;
    const scale = s.motionScale;
    const loose = (1 - s.ads * 0.87) * scale;

    // 視点に遅れる。マウスの量はコマ数で変わるので、60コマ毎秒の量に直す
    const per = dt > 1e-4 ? 1 / (60 * dt) : 0;
    this.lagX.target = -0.05 * Math.tanh((s.mouseDX * per) / 34) * loose;
    this.lagY.target = 0.042 * Math.tanh((s.mouseDY * per) / 34) * loose;
    const lx = this.lagX.update(dt);
    const ly = this.lagY.update(dt);

    // 歩き
    const sprint = s.sprinting === true ? 1 : 0;
    this.rushS = Math.max(0, this.rushS - dt);
    this.run.omega = this.rushS > 0 ? this.runOmega * 2.5 : this.runOmega;
    this.run.target = sprint * (s.ads < 0.2 ? 1 : 0);
    const run = clamp(this.run.update(dt), 0, 1.1);
    const wantWalk = s.grounded && !s.sliding ? s.moveFactor : 0;
    this.walk += (wantWalk - this.walk) * (1 - Math.exp(-dt * (wantWalk > this.walk ? 9 : 12)));
    if (s.stride === undefined) this.step += dt * (6 + s.moveFactor * 7) * (this.walk > 0.05 ? 1 : 0);
    else this.step += (s.stride - this.step) * (1 - Math.exp(-dt * 30));
    const stepSin = Math.sin(this.step);
    const stepCos = Math.cos(this.step * 2);
    const sway = this.walk * loose;
    const wide = 1 + run * 2.1;
    let x = stepSin * 0.0085 * sway * wide;
    let y = -stepCos * 0.0062 * sway * wide;
    let z = stepCos * 0.003 * sway;
    let rx = -stepCos * 0.007 * sway * wide;
    let ry = stepSin * 0.011 * sway * wide;
    let rz = stepSin * 0.013 * sway * (1 + run * 3.4);

    x += lx * 0.42;
    y += ly * 0.42;
    rx += ly * 0.95;
    ry -= lx * 0.9;
    rz += lx * 0.85;

    // 横歩きでは銃が寝て、前へ出ると胸へ寄る
    this.lean.target = clamp(s.strafe ?? 0, -1, 1) * loose;
    this.push.target = clamp(s.forward ?? 0, -1, 1) * loose;
    const lean = this.lean.update(dt);
    const push = this.push.update(dt);
    x -= lean * 0.007;
    rz -= lean * 0.042;
    z += push * 0.009;

    // 息
    this.breath += dt;
    const calm = hip * hip * scale;
    x += Math.sin(this.breath * 0.62) * 0.0026 * calm;
    y += Math.sin(this.breath * 1.25 + 1.1) * 0.0024 * calm;
    rx += Math.sin(this.breath * 1.25 + 0.4) * 0.0035 * calm;
    rz += Math.sin(this.breath * 0.47) * 0.004 * calm;

    // 跳ぶ、落ちる、着地する、しゃがむ
    this.fall.target = s.grounded ? 0 : clamp((s.riseSpeed ?? 0) / 9, -1, 1) * loose;
    const fall = this.fall.update(dt);
    y -= fall * 0.048;
    rx += fall * 0.075;
    const keep = 0.25 + 0.75 * hip;
    y += this.dip.update(dt) * scale * keep;
    rx += this.nod.update(dt) * scale * keep;
    this.crouch.target = clamp((s.eyeSpeed ?? 0) / 5, -1, 1) * loose;
    const crouch = this.crouch.update(dt);
    y -= crouch * 0.022;
    rz += Math.abs(crouch) * 0.05;

    this.slide.target = s.sliding ? 1 : 0;
    const slide = this.slide.update(dt) * (1 - s.ads * 0.75);
    this.wall.target = clamp((this.reach + 0.12 - (s.wallDistance ?? Infinity)) / 0.55, 0, 1);
    const wall = this.wall.update(dt) * (1 - s.ads * 0.85);

    if (this.bare) {
      y -= run * 0.08;
    } else {
      if (this.longGun) {
        // 走る時は銃を体の前へ斜めに抱える
        x -= run * 0.045;
        y -= run * 0.05;
        z += run * 0.03;
        rx -= run * 0.1;
        ry += run * 0.5;
        rz += run * 0.24;
      } else {
        y -= run * 0.07;
        z += run * 0.05;
        rx += run * 0.34;
        rz += run * 0.12;
      }
      x -= slide * 0.03;
      y -= slide * 0.012;
      ry += slide * 0.1;
      rz += slide * 0.3;
      // 壁に近い時は、銃口を上げて引く
      y -= wall * 0.07;
      z += wall * 0.17;
      rx += wall * 0.62;
      rz += wall * 0.14;
    }

    // 撃った跳ね。覗いている時は後ろへ下がる動きを主にして、照準器を目の前から外さない
    const held = s.ads;
    this.sustain *= Math.exp(-dt * 5.5);
    z += this.back.update(dt) * (1 - 0.35 * held) + this.sustain * 0.012;
    rx += this.climb.update(dt) * (1 - 0.66 * held) + this.sustain * 0.014 * (1 - held);
    ry += this.side.update(dt) * (1 - 0.72 * held);
    rz += this.twist.update(dt) * (1 - 0.72 * held);
    x += this.jitterX * this.sustain * 0.0022 * (1 - 0.8 * held);
    y += this.jitterY * this.sustain * 0.0018 * (1 - 0.8 * held);

    this.cook.target = s.cooking === true ? 1 : 0;
    const cook = this.cook.update(dt);
    x += COOK[0] * cook; y += COOK[1] * cook; z += COOK[2] * cook;
    rx += COOK[3] * cook; ry += COOK[4] * cook; rz += COOK[5] * cook;

    if (this.clip) {
      if (s.ads > 0.05 || sprint > 0 || s.sliding) this.cancelInspect();
      this.clipS += dt;
      const { poses, seconds } = this.clip;
      const t = this.clipS / seconds;
      if (t >= 1) this.clip = null;
      else {
        let i = 1;
        while (i < poses.length - 1 && poses[i]![0] < t) i += 1;
        const a = poses[i - 1]!;
        const b = poses[i]!;
        const k = smooth(clamp((t - a[0]) / (b[0] - a[0]), 0, 1));
        const at = (n: number): number => a[n]! + (b[n]! - a[n]!) * k;
        x += at(1); y += at(2); z += at(3);
        rx += at(4); ry += at(5); rz += at(6);
      }
    }

    out.x = x; out.y = y; out.z = z;
    out.rx = rx; out.ry = ry; out.rz = rz;
    return out;
  }
}
