import * as THREE from 'three';
import { layoutBow, layoutFan } from './exotic-layout';
import type { ExoticShape } from './exotic-body';

/** 特殊武器の動き。root と銃の共通の動きには触れず、手元の部品と銃の中の置き方だけを決める。 */

/** x,y,z,rx,ry,rz */
export type Six = readonly [number, number, number, number, number, number];
type Pose = [number, number, number, number, number, number];
const ZERO: Six = [0, 0, 0, 0, 0, 0];
const zero = (): Pose => [0, 0, 0, 0, 0, 0];

// ── 振り ──────────────────────────────────────────────────────────────

/** 1振り。今の姿勢から via に引かれながら end まで振り抜き、構えへ戻る。 */
export interface Stroke {
  readonly via: Six;
  readonly end: Six;
  /** 前の振りの続きでない時の via */
  readonly cold?: Six;
  readonly swing: number;
  readonly hold: number;
  readonly back: number;
  /** もう片方の手の動き */
  readonly other: Six;
}

const CONTACT = 0.52; // 刃が正面に来る所
const CONTACT_S = 0.03;
const STICK_S = 0.06;
const PUSH_S = 0.05;
const PUSH = 0.2;

/**
 * 当たりは振り始めた瞬間に決まるので、溜めを作らずに一番速い所から始める。
 * 空振りは奥まで流れて遅く戻り、命中は正面で一瞬止まり、少し押し込んで早く戻る。
 */
export class Swing {
  time = Infinity;
  private stroke: Stroke | null = null;
  private struck = false;
  private slow = 1;
  private via: Six = ZERO;
  private readonly from = zero();
  private readonly otherFrom = zero();
  private readonly reach = zero();

  start(stroke: Stroke, slow = 1): void {
    const from = this.sample(0, zero());
    const other = this.other(zero());
    for (let i = 0; i < 6; i += 1) { this.from[i] = from[i]!; this.otherFrom[i] = other[i]!; }
    this.stroke = stroke;
    this.slow = slow;
    this.struck = false;
    // 刃がもう反対側に来ていれば、そのまま返す
    const { cold, end } = stroke;
    this.via = cold && (this.from[4] - end[4]) / (cold[4] - end[4]) < 0.5 ? cold : stroke.via;
    this.time = 0;
  }

  hit(): void { this.struck = this.stroke !== null; }
  stop(): void { this.stroke = null; this.time = Infinity; }
  get active(): boolean { return this.stroke !== null; }
  /** 刃が走っている間だけ1に近い */
  get speed(): number {
    const s = this.stroke;
    if (!s) return 0;
    const end = this.struck ? CONTACT_S : s.swing * this.slow;
    return this.time < end ? 1 : Math.max(0, 1 - (this.time - end) / 0.07);
  }

  update(dt: number): void {
    if (!this.stroke) return;
    this.time += dt;
    if (this.time >= this.total()) this.stop();
  }

  private total(): number {
    const s = this.stroke!;
    return this.struck ? CONTACT_S + STICK_S + PUSH_S + s.back * this.slow * 0.72 : (s.swing + s.hold + s.back) * this.slow;
  }

  /** ago 秒前の姿勢 */
  sample(ago: number, out: Pose): Pose {
    const s = this.stroke;
    if (!s) return out.fill(0) as Pose;
    const t = Math.max(0, this.time - ago);
    const cut = s.swing * this.slow;
    let along: number;
    let home = 0;
    let shake = 0;
    if (this.struck) {
      if (t < CONTACT_S) along = CONTACT * (t / CONTACT_S);
      else {
        const after = t - CONTACT_S;
        along = CONTACT + PUSH * ease((after - STICK_S) / PUSH_S);
        if (after < STICK_S) shake = Math.sin(after * 420) * 0.02 * (1 - after / STICK_S);
        home = ease((after - STICK_S - PUSH_S) / (s.back * this.slow * 0.72));
      }
    } else {
      along = t < cut ? 1 - Math.pow(1 - t / cut, 2.1) : 1;
      home = ease((t - cut - s.hold * this.slow) / (s.back * this.slow));
    }
    const a = (1 - along) * (1 - along);
    const b = 2 * (1 - along) * along;
    const c = along * along;
    for (let i = 0; i < 6; i += 1) {
      this.reach[i] = this.from[i]! * a + this.via[i]! * b + s.end[i]! * c;
      out[i] = this.reach[i]! * (1 - home);
    }
    out[5] += shake;
    out[3] += shake * 0.6;
    // 戻りは低い所を通す
    out[1] -= 0.035 * Math.sin(Math.PI * home);
    return out;
  }

  other(out: Pose): Pose {
    const s = this.stroke;
    if (!s) return out.fill(0) as Pose;
    const end = s.swing * this.slow;
    const up = ease(this.time / end);
    const down = 1 - ease((this.time - end) / Math.max(0.01, this.total() - end));
    for (let i = 0; i < 6; i += 1) out[i] = (this.otherFrom[i]! + (s.other[i]! - this.otherFrom[i]!) * up) * down;
    return out;
  }
}

const ease = (x: number): number => {
  const t = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};

// ── クナイ ────────────────────────────────────────────────────────────

/** 0=右から左 1=左から右 2=突き 3=大きく投げる 4=左手で投げる */
export const KUNAI_STROKES: readonly Stroke[] = [
  { via: [0, 0.1, -0.2, 0.05, -0.75, -0.8], end: [-0.33, -0.01, -0.06, -0.34, 1, -1.35], swing: 0.095, hold: 0.045, back: 0.3, other: [-0.05, -0.04, 0.05, -0.1, 0.1, 0.1] },
  { via: [-0.2, 0.1, -0.2, 0, 0.8, 0.5], cold: [-0.4, 0.06, -0.1, 0, 1.7, 0.3], end: [0.08, 0, -0.02, -0.12, -0.95, 0.5], swing: 0.095, hold: 0.045, back: 0.3, other: [0.05, -0.02, 0.03, -0.1, -0.12, -0.08] },
  { via: [0.06, 0, 0.12, 0.05, -0.1, 0.2], end: [-0.11, 0.07, -0.18, 0.02, -0.24, 0.25], swing: 0.07, hold: 0.05, back: 0.26, other: [0.02, -0.03, 0.06, 0.1, 0, 0] },
  { via: [-0.42, 0.1, -0.05, 0, 1.9, 0.3], end: [0.1, 0.07, -0.08, 0.1, -0.85, 0.4], swing: 0.15, hold: 0.14, back: 0.42, other: [-0.06, 0.02, 0.06, -0.15, 0.2, 0.15] },
  { via: [0.04, -0.03, 0.06, 0.1, 0, 0], end: [0.03, -0.05, 0.05, 0.1, -0.1, 0.1], swing: 0.13, hold: 0.1, back: 0.36, other: [0.17, 0.17, -0.2, -0.95, -0.35, 0.35] },
];
// 長い黒刀は左へ寝かせて構えるので、最初の一振りは右へ薙ぐ
export const DARK_STROKES: readonly Stroke[] = [
  { via: [-0.1, 0.16, -0.1, -0.1, -0.7, 0.9], end: [0.1, 0.06, 0.02, -0.3, -2.25, 1.2], swing: 0.11, hold: 0.05, back: 0.34, other: [-0.05, -0.05, 0.05, -0.1, 0.1, 0.1] },
  { via: [-0.1, 0.18, -0.12, -0.1, -1.5, -0.9], cold: [0.22, 0.16, -0.1, -0.1, -3.6, -0.9], end: [-0.16, 0.04, 0.02, -0.2, 0.35, -0.9], swing: 0.11, hold: 0.05, back: 0.34, other: [0.04, -0.03, 0.03, -0.1, -0.1, -0.1] },
  { via: [0.02, 0.16, 0.12, 0.5, -0.9, 0.3], end: [-0.14, 0.1, -0.2, -0.1, -1.2, 0.3], swing: 0.085, hold: 0.06, back: 0.32, other: [0.02, -0.03, 0.06, 0.1, 0, 0] },
  { via: [-0.2, 0.24, -0.05, 0.4, -0.2, 0.9], end: [0.12, 0.12, -0.06, 0, -2.3, 1], swing: 0.16, hold: 0.14, back: 0.46, other: [-0.06, 0.02, 0.06, -0.15, 0.2, 0.15] },
  { via: [0.03, -0.03, 0.05, 0, 0, 0], end: [0.03, -0.05, 0.05, 0, -0.05, 0], swing: 0.13, hold: 0.1, back: 0.36, other: [0.17, 0.17, -0.2, -0.95, -0.35, 0.35] },
];

/** 扇は、表で払い、返して払う */
const FAN_STROKES: readonly Stroke[] = [
  { via: [0.1, 0.16, -0.16, 0.35, -1.1, -1], end: [-0.27, 0.01, -0.1, -0.3, 0.75, 0.95], swing: 0.13, hold: 0.1, back: 0.34, other: [-0.05, -0.05, 0.05, 0, 0.1, 0.1] },
  { via: [-0.28, 0.2, -0.18, 0.35, 1, 1.2], cold: [-0.46, 0.2, -0.16, 0.35, 1.7, 1.6], end: [0.06, 0, -0.06, -0.3, -0.7, -0.85], swing: 0.13, hold: 0.1, back: 0.34, other: [0.03, -0.03, 0.03, 0, -0.1, -0.08] },
];

// ── 刃の軌跡 ──────────────────────────────────────────────────────────

const RIBBON = 14;
const RIBBON_STEP = 0.0055;
/** 刃の根元から先へ [位置, 明るさ]。先の縁だけを鋭く光らせる */
const RIBBON_LANES = [[0, 0], [0.66, 0.16], [0.93, 0.5], [1, 1]] as const;

/** 振った刃が通った面を、薄い光の帯で見せる。姿勢の式をさかのぼって引くので、コマ数が低くても角張らない。 */
export class SwingRibbon {
  readonly mesh: THREE.Mesh;
  private readonly position = new THREE.BufferAttribute(new Float32Array(RIBBON * RIBBON_LANES.length * 3), 3);
  private readonly color = new THREE.BufferAttribute(new Float32Array(RIBBON * RIBBON_LANES.length * 3), 3);
  private readonly tint = new THREE.Color(0x8ab4ff);
  private readonly pose = zero();
  private readonly at = new THREE.Object3D();
  private readonly p = new THREE.Vector3();

  constructor(material: THREE.Material) {
    const geometry = new THREE.BufferGeometry();
    this.position.setUsage(THREE.DynamicDrawUsage);
    this.color.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('color', this.color);
    const index: number[] = [];
    const wide = RIBBON_LANES.length;
    for (let i = 0; i < RIBBON - 1; i += 1) {
      for (let k = 0; k < wide - 1; k += 1) {
        const a = i * wide + k;
        index.push(a, a + 1, a + wide, a + 1, a + wide + 1, a + wide);
      }
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'vm:swingRibbon';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
  }

  setColor(hex: number): void { this.tint.setHex(hex); }

  /** rest は握りの今の構え、base と tip は握りの座標での刃の両端 */
  update(swing: Swing, rest: Six, base: THREE.Vector3, tip: THREE.Vector3): void {
    const power = swing.speed;
    this.mesh.visible = power > 0.01;
    if (!this.mesh.visible) return;
    for (let i = 0; i < RIBBON; i += 1) {
      const d = swing.sample(i * RIBBON_STEP, this.pose);
      this.at.position.set(rest[0] + d[0], rest[1] + d[1], rest[2] + d[2]);
      this.at.rotation.set(rest[3] + d[3], rest[4] + d[4], rest[5] + d[5]);
      this.at.updateMatrix();
      // 先ほど、そして新しいほど明るい
      const age = 1 - i / (RIBBON - 1);
      const k = power * age * age * 0.8;
      for (let lane = 0; lane < RIBBON_LANES.length; lane += 1) {
        const [along, bright] = RIBBON_LANES[lane]!;
        const n = i * RIBBON_LANES.length + lane;
        this.p.lerpVectors(base, tip, along).applyMatrix4(this.at.matrix);
        this.position.setXYZ(n, this.p.x, this.p.y, this.p.z);
        this.color.setXYZ(n, this.tint.r * k * bright, this.tint.g * k * bright, this.tint.b * k * bright);
      }
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}

// ── クナイ以外 ────────────────────────────────────────────────────────

export interface ExoticInput {
  readonly ads: number;
  /** 弓の引き、杖の溜め、扇と火縄銃と射出器の溜め(0..1) */
  readonly bow: number;
  readonly staff: number;
  readonly charge: number;
  readonly raise: number;
  readonly reload: number | null;
}

/** 腰だめの時だけ足す、武器ごとの傾き。見せたい面を目の側へ向ける */
const REST: Partial<Record<ExoticShape, Six>> = {
  'bow-japanese': [-0.02, 0.01, 0, 0.02, 0.05, -0.13],
  'war-fan': [0.02, -0.02, 0, -0.06, -0.14, -0.1],
  'lightning-staff': [0, 0.02, 0, 0.1, 0.06, 0],
  'shuriken-hand': [-0.035, 0.05, -0.03, 0.3, 0.1, 0.16],
};
/** 構えた時の傾き。弓や扇の面を見せながら、狙う先は空ける */
const AIM: Partial<Record<ExoticShape, Six>> = {
  'bow-japanese': [0.1, -0.055, -0.25, 0.05, 0.12, -0.35],
  'war-fan': [-0.05, 0.08, -0.12, -0.05, -0.1, -0.16],
  'shuriken-hand': [0, -0.04, -0.02, 0.2, 0, 0],
};
/** 火挟みが火皿へ落ちる角度 */
const SERPENTINE_DOWN = -0.84;
const LID_OPEN = -2;

export class ExoticMotion {
  /** 光る部品の明るさに足す量 */
  glow = 0;
  readonly shape: ExoticShape;
  private shot = Infinity;
  private count = 0;
  private clock = 0;
  private spin = 0;
  private spinSpeed = 0;
  private spread = 0;
  private spreadSpeed = 0;
  private cock = 0;
  private lid = 0;
  private drawn = 0;
  private arcAt = 0;
  private readonly fan = new Swing();
  private readonly pose = zero();
  private readonly swing: THREE.Object3D | undefined;
  private readonly guard: THREE.Object3D | undefined;
  private readonly disc: THREE.Object3D | undefined;
  private readonly gear: THREE.Object3D | undefined;
  private readonly discY: number;
  private readonly halo: THREE.Object3D | undefined;
  private readonly orb: THREE.Object3D | undefined;
  private readonly serpentine: THREE.Object3D | undefined;
  private readonly panLid: THREE.Object3D | undefined;
  private readonly ramrod: THREE.Object3D | undefined;
  private readonly arcs: THREE.Mesh | null = null;

  constructor(private readonly gun: THREE.Object3D, spark: THREE.Material) {
    const find = (name: string): THREE.Object3D | undefined => gun.getObjectByName(name);
    this.shape = gun.userData.exotic as ExoticShape;
    this.swing = find('vm:swing');
    this.guard = find('vm:guard');
    this.disc = find('vm:shurikenBlade');
    this.discY = this.disc ? (this.disc.userData.restY ??= this.disc.position.y) as number : 0;
    this.gear = find('vm:gear');
    this.halo = find('vm:halo');
    this.orb = find('vm:orbCore');
    this.serpentine = find('vm:serpentine');
    this.panLid = find('vm:panLid');
    this.ramrod = find('vm:ramrod');
    if (this.orb) {
      this.arcs = (find('vm:orbArcs') as THREE.Mesh | undefined) ?? new THREE.Mesh(orbGlowGeometry(), spark);
      this.arcs.name = 'vm:orbArcs';
      this.arcs.position.copy(this.orb.position);
      this.arcs.renderOrder = 7;
      this.arcs.visible = false;
      gun.add(this.arcs);
    }
    if (this.swing && this.shape === 'war-fan') this.spread = -1;
  }

  /** 発砲。弾はもう出ているので、ここから見せるのは結果だけ */
  fire(): void {
    this.shot = 0;
    this.count += 1;
    if (this.shape === 'war-fan') this.fan.start(FAN_STROKES[this.count % 2]!);
    if (this.shape === 'shuriken-hand') this.spinSpeed = Math.min(64, this.spinSpeed + 16);
    if (this.shape === 'lightning-staff') this.spinSpeed = 30;
  }

  update(dt: number, s: ExoticInput): void {
    this.shot += dt;
    this.clock += dt;
    const t = this.shot;
    const out = this.pose;
    const rest = REST[this.shape] ?? ZERO;
    const aim = AIM[this.shape] ?? ZERO;
    for (let i = 0; i < 6; i += 1) out[i] = rest[i]! + (aim[i]! - rest[i]!) * s.ads;
    this.glow = 0;
    switch (this.shape) {
      case 'bow-japanese': this.bow(t, s, out); break;
      case 'war-fan': this.openFan(dt, t, s, out); break;
      case 'musket': this.matchlock(dt, t, s); break;
      case 'lightning-staff': this.staff(dt, t, s, out); break;
      case 'shuriken-hand': this.launcher(dt, t, s, out); break;
      case 'fists': return;
    }
    this.gun.position.set(out[0], out[1], out[2]);
    this.gun.rotation.set(out[3], out[4], out[5]);
  }

  private bow(t: number, s: ExoticInput, out: Pose): void {
    const pull = s.bow;
    if (pull > 0) this.drawn = pull;
    // 弦は行き過ぎて震え、弓は手の中で前へ倒れて戻る
    const ring = t < 0.7 ? 0.2 * Math.max(0.35, this.drawn) * Math.exp(-t / 0.13) * Math.cos(t * 92) : 0;
    const after = t < 0.9 ? Math.sin(Math.PI * Math.min(1, t / 0.9) ** 0.45) : 0;
    layoutBow(this.gun, pull + ring);
    const hold = pull * (1 - 0.7 * s.ads);
    const tremble = pull > 0.85 ? Math.sin(this.clock * 41) * 0.0016 * (pull - 0.85) * 6 : 0;
    out[0] -= 0.1 * hold;
    out[1] += 0.055 * hold + tremble;
    out[2] -= 0.05 * hold + 0.025 * after;
    out[3] -= 0.02 * hold + 0.16 * after;
    out[4] += 0.05 * hold;
    out[5] -= 0.12 * hold + 0.07 * after;
  }

  private openFan(dt: number, t: number, s: ExoticInput, out: Pose): void {
    const shut = s.raise > 0.3 || (s.reload !== null && s.reload > 0.1 && s.reload < 0.58);
    const flare = t < 0.24 ? 0.55 * (1 - t / 0.24) : 0;
    const target = shut ? -1 : Math.max(s.charge, flare);
    // 開く時は勢いよく行き過ぎて、骨が鳴って止まる
    const steps = Math.max(1, Math.ceil(dt / 0.008));
    for (let i = 0; i < steps; i += 1) {
      this.spreadSpeed += ((target - this.spread) * 620 - this.spreadSpeed * 30) * (dt / steps);
      this.spread += this.spreadSpeed * (dt / steps);
    }
    if (this.spread < -1) { this.spread = -1; this.spreadSpeed = 0; }
    layoutFan(this.swing!, Math.min(1.15, this.spread));
    this.fan.update(dt);
    const d = this.fan.sample(0, this.armPose);
    const c = s.charge;
    this.swing!.position.set(d[0] + 0.02 * c, d[1] + 0.05 * c, d[2] + 0.05 * c);
    this.swing!.rotation.set(d[3] + 0.28 * c, d[4] - 0.2 * c, d[5] - 0.35 * c);
    const o = this.fan.other(this.armPose);
    this.guard!.position.set(o[0], o[1], o[2]);
    this.guard!.rotation.set(o[3], o[4], o[5]);
    out[1] -= 0.01 * c;
  }
  private readonly armPose = zero();

  private matchlock(dt: number, t: number, s: ExoticInput): void {
    const loading = s.reload;
    // 撃つと火挟みが落ちたままになり、込め直す時に起こす
    if (t < 0.05) this.cock = 1;
    else if (loading !== null && loading > 0.72) this.cock = Math.max(0, this.cock - dt * 5);
    const fall = t < 0.05 ? ease(t / 0.028) : this.cock;
    const creep = loading === null ? 0.3 * s.charge : 0;
    this.serpentine!.rotation.x = SERPENTINE_DOWN * Math.max(fall, creep * (1 - fall)) + (t > 0.03 && t < 0.2 ? Math.sin(t * 130) * 0.05 * (1 - t / 0.2) : 0);
    const ready = loading === null && (s.ads > 0.5 || s.charge > 0 || t < 1.2) ? 1 : 0;
    this.lid += (ready - this.lid) * (1 - Math.exp(-dt * 20));
    this.panLid!.rotation.y = LID_OPEN * this.lid;
    this.ramrod!.visible = loading === null || loading < 0.2 || loading > 0.7;
    // 火種は息をするように明滅し、落ちた瞬間に強く熾る
    this.glow = 0.45 + 0.35 * Math.sin(this.clock * 2.1) * Math.sin(this.clock * 0.7) + 1.1 * s.charge + (t < 0.4 ? 1.2 * (1 - t / 0.4) : 0);
  }

  private staff(dt: number, t: number, s: ExoticInput, out: Pose): void {
    const c = s.staff;
    const loading = s.reload === null ? 0 : Math.sin(Math.PI * s.reload);
    const want = 0.7 + 15 * c * c + 8 * loading;
    this.spinSpeed += (want - this.spinSpeed) * (1 - Math.exp(-dt * (this.spinSpeed > want ? 3 : 7)));
    this.spin += this.spinSpeed * dt;
    this.halo!.rotation.z = this.spin;
    this.orb!.rotation.set(this.clock * 1.7, this.clock * 2.3 + this.spin, 0);
    const burst = Math.exp(-t / 0.13);
    this.orb!.scale.setScalar(0.95 + 0.1 * Math.sin(this.clock * 9) + 0.55 * c + 0.55 * burst);
    this.glow = 0.5 + 1.3 * c + 1.4 * burst + 0.6 * loading;
    // 溜めると爪の間を稲妻が走り、放つと一度に弾ける
    const live = Math.max(c, burst, loading * 0.6);
    this.arcAt -= dt;
    if (this.arcAt <= 0) {
      this.arcAt = 0.045;
      this.count = (this.count * 73 + 41) % 997;
      const r = this.count / 997;
      const reach = (0.45 + 0.75 * live) * (0.85 + 0.15 * r);
      this.arcs!.visible = live > 0.05;
      this.arcs!.rotation.z = r * Math.PI * 2;
      this.arcs!.scale.set(reach, reach, r > 0.5 ? 1 : -1);
    }
    const thrust = t < 0.42 ? Math.sin(Math.PI * Math.pow(t / 0.42, 0.42)) : 0;
    out[1] += 0.03 * c * (1 - s.ads);
    out[2] += 0.05 * c - 0.11 * thrust;
    out[3] += 0.08 * c - 0.07 * thrust;
    out[5] += 0.06 * c;
    if (c > 0.6) out[0] += Math.sin(this.clock * 57) * 0.0014 * (c - 0.6) * 2.5;
  }

  private launcher(dt: number, t: number, s: ExoticInput, out: Pose): void {
    const want = 1.2 + 46 * s.charge;
    this.spinSpeed += (want - this.spinSpeed) * (1 - Math.exp(-dt * (this.spinSpeed > want ? 2.2 : 9)));
    this.spin -= this.spinSpeed * dt;
    this.disc!.rotation.y = this.spin;
    this.gear!.rotation.y = -this.spin * 0.45;
    // 飛んだ1枚の跡へ、下の束から次がせり上がる
    const next = t < 0.066 ? t / 0.066 : 1;
    this.disc!.visible = next > 0.2 && !(s.reload !== null && s.reload > 0.25 && s.reload < 0.6);
    this.disc!.position.y = this.discY - 0.012 * (1 - next) + 0.01 * s.charge;
    const scale = 0.55 + 0.45 * ease(next);
    this.disc!.scale.set(scale, 1, scale);
    this.glow = 0.9 * s.charge + 0.6 * Math.exp(-t / 0.06);
    const kick = Math.exp(-t / 0.05);
    out[2] += 0.012 * kick;
    out[3] += 0.03 * kick;
  }

  /** 持ち替えで離す時に、動かした所を戻す */
  settle(): void {
    this.fan.stop();
    this.gun.position.set(0, 0, 0);
    this.gun.rotation.set(0, 0, 0);
    if (this.arcs) this.arcs.visible = false;
    if (this.ramrod) this.ramrod.visible = true;
  }
}

let orbGlow: THREE.BufferGeometry | null = null;
/** 宝珠から走る稲妻と光の輪郭。杖と、杖から飛ぶ雷の玉で使い回す */
export function orbGlowGeometry(): THREE.BufferGeometry {
  if (!orbGlow) {
    orbGlow = arcGeometry();
    orbGlow.userData.shared = true;
  }
  return orbGlow;
}

/** 宝珠から爪へ飛ぶ、折れた光の筋。1つの形にまとめて、回して使い回す */
function arcGeometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  let seed = 7;
  const rnd = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 6; k += 1) {
    const a = (k / 6) * Math.PI * 2 + rnd();
    const reach = 0.055 + rnd() * 0.04;
    const far = new THREE.Vector3(Math.cos(a) * reach, Math.sin(a) * reach, rnd() * 0.13 - 0.03);
    const near = far.clone().setLength(0.026);
    const side = new THREE.Vector3(-Math.sin(a), Math.cos(a), 0);
    const steps = 7;
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const p = near.clone().lerp(far, t).addScaledVector(side, (rnd() - 0.5) * 0.03 * Math.sin(Math.PI * t));
      p.z += (rnd() - 0.5) * 0.026 * Math.sin(Math.PI * t);
      const w = 0.0017 * (1 - 0.6 * t);
      const fade = 0.75 * (1 - 0.7 * t);
      for (const q of [-w, w]) {
        position.push(p.x + side.x * q, p.y + side.y * q, p.z + q * 0.6);
        color.push(0.55 * fade, 0.72 * fade, fade);
      }
      if (i < steps) {
        const o = position.length / 3 - 2;
        index.push(o, o + 1, o + 2, o + 1, o + 3, o + 2);
      }
    }
  }
  // 宝珠を包む光の輪郭。中心ほど明るい円
  const hub = position.length / 3;
  position.push(0, 0, 0);
  color.push(0.3, 0.42, 0.62);
  const turn = 28;
  for (let ring = 0; ring < 2; ring += 1) {
    const r = ring ? 0.12 : 0.045;
    const k = ring ? 0 : 0.3;
    for (let i = 0; i < turn; i += 1) {
      const a = (i / turn) * Math.PI * 2;
      position.push(Math.cos(a) * r, Math.sin(a) * r, 0);
      color.push(0.3 * k, 0.42 * k, 0.62 * k);
      const at = hub + 1 + i;
      const next = hub + 1 + (i + 1) % turn;
      if (ring) index.push(at, at + turn, next, next, at + turn, next + turn);
      else index.push(hub, at, next);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  return g;
}
