import { wrapAngle } from '../aimassist';
import type { Personality } from './personality';
import type { Skill } from './skill';
import type { Stream } from './stream';

const HIST = 24; // 60Hz で 0.4 秒ぶん
const TICK_S = 1 / 60;

/** 照準。目標を遅れて追い、大きく振ると行き過ぎて、少しずつ直す */
export class Aim {
  yaw = 0;
  pitch = 0;
  /** 今の目標からのずれ(ラジアン) */
  offBy = Math.PI;
  private readonly hist = new Float32Array(HIST * 3);
  private head = 0;
  private live = false;
  private errY = 0;
  private errP = 0;
  private fixIn = 0;
  private recoil = 0;
  private t: number;
  private readonly w1: number;
  private readonly w2: number;
  private readonly w3: number;

  constructor(private readonly rand: Stream) {
    this.t = rand.range(0, 100);
    this.w1 = rand.range(0.8, 1.4) * Math.PI * 2;
    this.w2 = rand.range(0.25, 0.5) * Math.PI * 2;
    this.w3 = rand.range(1.9, 3.1) * Math.PI * 2;
  }

  reset(yaw: number): void {
    this.yaw = yaw;
    this.pitch = 0;
    this.live = false;
    this.recoil = 0;
    this.offBy = Math.PI;
  }

  /** 目標を見失った。次に見えた時は狙い直しから始まる */
  drop(): void {
    this.live = false;
    this.offBy = Math.PI;
  }

  kick(): void {
    this.recoil = Math.min(0.06, this.recoil + 0.0075);
  }

  /** 目標の無い時に視線を寄せる */
  look(dt: number, yaw: number, pitch: number, rate: number): void {
    this.t += dt;
    this.live = false;
    this.offBy = Math.PI;
    this.recoil = Math.max(0, this.recoil - dt * 0.12);
    const sway = Math.sin(this.t * this.w2) * 0.03;
    this.turn(dt, wrapAngle(yaw + sway - this.yaw), pitch + Math.sin(this.t * this.w1) * 0.008 - this.pitch, rate, 9);
  }

  /**
   * 目標 (tx,ty,tz) を狙う。v は目標の速度、unsteady は手元の乱れの倍率
   */
  track(
    dt: number, ox: number, oy: number, oz: number,
    tx: number, ty: number, tz: number, vx: number, vz: number,
    skill: Skill, rate: number, unsteady: number,
  ): void {
    this.t += dt;
    const { hist } = this;
    if (!this.live) {
      for (let i = 0; i < HIST; i += 1) hist.set([tx, ty, tz], i * 3);
      this.live = true;
      const dy = wrapAngle(Math.atan2(-(tx - ox), -(tz - oz)) - this.yaw);
      // 大きく振り向くほど、最初の狙いは外れる
      const swing = Math.min(1.6, Math.abs(dy));
      this.errY = this.rand.gauss(0, skill.overshoot * swing + 0.02) + Math.sign(dy) * skill.overshoot * swing * 0.6;
      this.errP = this.rand.gauss(0, skill.overshoot * swing * 0.5 + 0.012);
      this.fixIn = this.rand.range(0.1, 0.22);
    }
    this.head = (this.head + 1) % HIST;
    hist[this.head * 3] = tx;
    hist[this.head * 3 + 1] = ty;
    hist[this.head * 3 + 2] = tz;
    const back = Math.min(HIST - 1, Math.round(skill.lagS / TICK_S));
    const o = ((this.head - back + HIST) % HIST) * 3;
    const lead = skill.lagS * skill.lead;
    const ax = hist[o]! + vx * lead - ox;
    const ay = hist[o + 1]! - oy;
    const az = hist[o + 2]! + vz * lead - oz;
    const flat = Math.hypot(ax, az) || 1e-3;

    this.fixIn -= dt;
    if (this.fixIn <= 0) {
      this.fixIn = this.rand.range(0.1, 0.2);
      this.errY *= this.rand.range(0.2, 0.55);
      this.errP *= this.rand.range(0.2, 0.55);
      // 狙い続けていても、時々わずかに流れる
      this.errY += this.rand.gauss(0, skill.sway * 0.5 * unsteady);
      this.errP += this.rand.gauss(0, skill.sway * 0.35 * unsteady);
    }
    this.recoil = Math.max(0, this.recoil - dt * (0.05 + 0.05 * skill.level));
    const s = skill.sway * unsteady;
    const swayY = (Math.sin(this.t * this.w1) * 0.6 + Math.sin(this.t * this.w3 + 1.7) * 0.4) * s;
    const swayP = (Math.sin(this.t * this.w2 + 0.6) * 0.7 + Math.sin(this.t * this.w3 * 0.8) * 0.3) * s * 0.7;
    const wantY = Math.atan2(-ax, -az);
    const wantP = Math.atan2(ay, flat);
    this.turn(dt, wrapAngle(wantY + this.errY + swayY - this.yaw), wantP + this.errP + swayP + this.recoil - this.pitch, rate, 11 + skill.level * 3);
    const ry = wrapAngle(Math.atan2(-(tx - ox), -(tz - oz)) - this.yaw);
    const rp = Math.atan2(ty - oy, flat) - this.pitch;
    this.offBy = Math.hypot(ry, rp);
  }

  private turn(dt: number, dy: number, dp: number, rate: number, gain: number): void {
    const size = Math.hypot(dy, dp);
    if (size < 1e-6) return;
    const step = Math.min(rate * dt, size * (1 - Math.exp(-dt * gain)));
    this.yaw = wrapAngle(this.yaw + (dy / size) * step);
    this.pitch = Math.max(-1.3, Math.min(1.3, this.pitch + (dp / size) * step));
  }
}

/** 弾倉と引き金。点射の長さ、休み、込め直しを持つ */
export class Trigger {
  readonly magSize: number;
  mag: number;
  /** 込め直しの残り秒。していなければ 0 */
  reloadLeft = 0;
  reloadLen = 2.2;
  burstLeft = 0;
  private gap = 0;
  private rest = 0;
  /** 点射の何発目か(0 が初弾) */
  nth = 0;

  constructor(private readonly p: Personality, private readonly rand: Stream) {
    this.magSize = p.shotGapS > 0.3 ? 10 : p.burstMul > 1.6 ? 60 : 30;
    this.mag = this.magSize;
  }

  reset(): void {
    this.mag = this.magSize;
    this.reloadLeft = 0;
    this.burstLeft = 0;
    this.gap = 0;
    this.rest = 0;
  }

  get ammo01(): number {
    return this.mag / this.magSize;
  }

  startReload(): boolean {
    if (this.reloadLeft > 0 || this.mag >= this.magSize) return false;
    this.reloadLen = this.rand.range(1.9, 2.6) + (this.magSize > 40 ? 1 : 0);
    this.reloadLeft = this.reloadLen;
    this.burstLeft = 0;
    return true;
  }

  tick(dt: number): void {
    this.gap -= dt;
    if (this.burstLeft <= 0) this.rest -= dt;
    if (this.reloadLeft <= 0) return;
    this.reloadLeft -= dt;
    if (this.reloadLeft <= 0) {
      this.reloadLeft = 0;
      this.mag = this.magSize;
    }
  }

  /** 点射の合間か */
  get resting(): boolean {
    return this.burstLeft <= 0 && this.rest > 0;
  }

  /** 撃つ気がある間、毎ティック呼ぶ。弾を出すなら true */
  pull(skill: Skill, pauseMin: number, pauseMax: number, closeness: number, sidearm: boolean): boolean {
    if (this.reloadLeft > 0 && !sidearm) return false;
    if (this.mag <= 0 && !sidearm) return false;
    if (this.burstLeft <= 0) {
      if (this.rest > 0) return false;
      // 近いほど長く、遠いほど短く撃つ
      const n = this.rand.range(skill.burstMin, skill.burstMax + 1) * this.p.burstMul * (0.75 + closeness * 0.7);
      this.burstLeft = Math.max(1, Math.round(n));
      this.nth = 0;
      this.gap = 0;
    }
    if (this.gap > 0) return false;
    this.gap = sidearm ? 0.24 : this.p.shotGapS * this.rand.range(0.94, 1.08);
    this.burstLeft -= 1;
    this.nth += 1;
    if (!sidearm) this.mag -= 1;
    if (this.burstLeft <= 0) this.rest = this.rand.range(pauseMin, pauseMax) * (1.15 - closeness * 0.45);
    return true;
  }
}
