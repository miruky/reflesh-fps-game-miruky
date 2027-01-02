import * as THREE from 'three';
import { FX_TILE } from './fx/atlas';
import type { CombatFx } from './fx/combat-fx';
import { FX_SHAPE } from './fx/particles';
import {
  Builder, COAL, DARK, GREEN, METAL, RUBBER, SAND, SLATE, STEEL, axle, ball, box, createEyeMaterial, createMachineMaterial, rod, side, slab, srgb, top, tube,
} from './machine-meshes';

// 連続撃破の支援で出てくる機体と、その飛び方。当たり判定と威力は match.ts が持ち、ここは見た目だけを動かす。
// 前は -z。位置は 1/60 秒ごとに受け取り、描くコマの間は補う。

const FORWARD = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();
const TICK_S = 1 / 60;

const JET_SPEED = 190;
const JET_ALTITUDE = 46;
/** 攻撃機が目標の真上に来るまでの秒。音の山(synth/streak.ts の jet)と合わせてある */
export const JET_OVERHEAD_S = 1.15;
const BOMB_FALL_S = 0.8;
/** 輸送機が着いて箱を離すまでの秒 */
export const CARGO_ARRIVE_S = 1.1;
/** 箱が離れてから着地までの秒 */
export const CRATE_FALL_S = 2.3;
const CRATE_RELEASE_M = 15;
const UAV_ORBIT_M = 78;
const UAV_ALTITUDE = 58;

/** 面を裏返す。落下傘の内側に使う */
function inside(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  flat.scale(-1, 1, 1);
  const normal = flat.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < normal.count; i += 1) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return flat;
}

/** 原点から、傾き tilt・方位 turn の向きへ伸びる細い棒 */
const strut = (length: number, r: number, tilt: number, turn: number): THREE.BufferGeometry =>
  tube(r, r, length, 4).translate(0, length / 2, 0).rotateZ(tilt).rotateY(turn);

function missileMesh(hull: THREE.Material, team: number): THREE.Group {
  const b = new Builder()
    .add(rod(0.085, 0.085, 0.86), SLATE, [0, 0, 0])
    .add(rod(0.03, 0.085, 0.2), DARK, [0, 0, -0.53])
    .add(ball(0.05, 10, 8), STEEL, [0, 0, -0.62])
    .add(rod(0.088, 0.088, 0.05), srgb(team), [0, 0, -0.3])
    .add(rod(0.06, 0.075, 0.09), METAL, [0, 0, 0.47])
    .add(top([[-0.42, 0.05], [0.42, 0.05], [0.42, 0.13], [0.08, 0.16], [-0.08, 0.16], [-0.42, 0.13]], 0.016, 0.005), DARK, [0, 0, -0.1]);
  for (let i = 0; i < 4; i += 1) b.add(side([[0.24, 0.07], [0.36, 0.2], [0.44, 0.2], [0.44, 0.07]], 0.014, 0.004).rotateZ((i * Math.PI) / 2 + Math.PI / 4), METAL, [0, 0, 0]);
  return new THREE.Group().add(b.mesh(hull, false));
}

function bombMesh(hull: THREE.Material): THREE.Group {
  const b = new Builder().add(rod(0.16, 0.19, 1.1), GREEN, [0, 0, 0]).add(rod(0.03, 0.16, 0.34), GREEN, [0, 0, -0.72]).add(rod(0.19, 0.08, 0.4), GREEN, [0, 0, 0.75])
    .add(rod(0.163, 0.163, 0.05), SAND, [0, 0, -0.44]);
  for (let i = 0; i < 4; i += 1) b.add(side([[0.6, 0.06], [0.74, 0.34], [1.0, 0.34], [1.0, 0.06]], 0.02, 0.005).rotateZ((i * Math.PI) / 2), METAL, [0, 0, 0]);
  return new THREE.Group().add(b.mesh(hull, false));
}

function jetMesh(hull: THREE.Material): THREE.Group {
  const b = new Builder()
    .add(rod(0.06, 0.62, 3.6, 16), SLATE, [0, 0, -6.2])
    .add(rod(0.62, 0.9, 3.4, 16), SLATE, [0, 0, -2.7])
    .add(rod(0.9, 0.78, 5.6, 16), SLATE, [0, 0, 1.8])
    .add(ball(0.56, 16, 12).scale(0.82, 0.92, 2.5), DARK, [0, 0.52, -3.5])
    .add(rod(0.5, 0.42, 0.9, 14), DARK, [-0.46, 0, 4.9]).add(rod(0.5, 0.42, 0.9, 14), DARK, [0.46, 0, 4.9])
    // 翼は左右をひと続きの板で作る
    .add(top([[0, -3.1], [0.9, -1.9], [5.4, 2.2], [5.4, 3.1], [1.1, 3.0], [-1.1, 3.0], [-5.4, 3.1], [-5.4, 2.2], [-0.9, -1.9]], 0.16, 0.05), METAL, [0, -0.08, 0])
    .add(top([[0.5, 3.4], [2.9, 5.0], [2.9, 5.7], [0.4, 5.4], [-0.4, 5.4], [-2.9, 5.7], [-2.9, 5.0], [-0.5, 3.4]], 0.12, 0.04), METAL, [0, 0, 0])
    .pair(() => side([[2.6, 0.4], [4.4, 2.6], [5.3, 2.6], [5.0, 0.4]], 0.12, 0.03), SLATE, [0.86, 0, 0, 0, 0, -0.34])
    .pair(() => slab(0.72, 0.86, 3.2, 0.08), METAL, [0.94, -0.16, -0.9])
    .pair(() => rod(0.1, 0.1, 2.6, 8), DARK, [3.1, -0.42, 1.2]).pair(() => rod(0.1, 0.1, 2.6, 8), DARK, [4.2, -0.34, 1.9]);
  return new THREE.Group().add(b.mesh(hull, false));
}

function uavMesh(hull: THREE.Material, team: number): { root: THREE.Group; prop: THREE.Group } {
  const b = new Builder()
    .add(rod(0.3, 0.34, 4.6, 14), STEEL, [0, 0, 0.3]).add(ball(0.46, 16, 12).scale(1, 0.9, 1.7), STEEL, [0, 0.12, -2.4])
    .add(rod(0.34, 0.14, 1.4, 14), STEEL, [0, 0, 3.2]).add(ball(0.2, 12, 10), DARK, [0, -0.38, -2.1])
    .add(top([[-7.6, 0.3], [0, -0.4], [7.6, 0.3], [7.6, 0.72], [0, 0.72], [-7.6, 0.72]], 0.11, 0.03), STEEL, [0, 0.2, 0.2])
    .pair(() => box(0.9, 0.118, 0.44), srgb(team), [6.5, 0.2, 0.72])
    .pair(() => side([[2.9, 0], [3.5, 1.7], [4.1, 1.7], [3.9, 0]], 0.07, 0.02), STEEL, [0.1, 0, 0, 0, 0, -0.75]);
  const prop = new THREE.Group();
  prop.position.z = 3.98;
  prop.add(new Builder().add(box(1.9, 0.14, 0.03), DARK, [0, 0, 0]).add(ball(0.12, 10, 8), METAL, [0, 0, 0]).mesh(hull, false));
  return { root: new THREE.Group().add(b.mesh(hull, false), prop), prop };
}

function cargoMesh(hull: THREE.Material, team: number): { root: THREE.Group; rotors: THREE.Object3D[] } {
  const b = new Builder()
    .add(slab(1.1, 0.42, 2.1, 0.1), SLATE, [0, 0.35, 0]).add(slab(0.8, 0.2, 1.3, 0.05), DARK, [0, 0.62, 0.1])
    .add(ball(0.17, 12, 10), DARK, [0, 0.12, -0.95]).add(box(1.116, 0.1, 0.34), srgb(team), [0, 0.38, 0.3])
    .pair(() => box(0.07, 0.36, 0.07), METAL, [0.48, 0, -0.4]).pair(() => box(0.07, 0.36, 0.07), METAL, [0.48, 0, 0.4]);
  const blade = new Builder().add(box(1.5, 0.02, 0.11), DARK, [0, 0, 0, 0.12]).add(tube(0.06, 0.06, 0.1, 8), METAL, [0, 0, 0]).mesh(hull, false);
  const root = new THREE.Group();
  const rotors: THREE.Object3D[] = [];
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3 + Math.PI / 6;
    const x = Math.sin(a) * 1.75, z = Math.cos(a) * 1.75;
    b.add(rod(0.05, 0.06, 1.3, 8).translate(0, 0, 1.15).rotateY(a), METAL, [0, 0.42, 0]).add(tube(0.1, 0.12, 0.2, 10), DARK, [x, 0.48, z])
      .add(new THREE.TorusGeometry(0.8, 0.025, 5, 20).rotateX(Math.PI / 2), DARK, [x, 0.6, z]);
    const rotor = blade.clone();
    rotor.position.set(x, 0.62, z);
    rotors.push(rotor);
    root.add(rotor);
  }
  return { root: root.add(b.mesh(hull, false)), rotors };
}

/** 補給箱。原点は底の中心 */
function crateMesh(hull: THREE.Material, team: number): { root: THREE.Group; chute: THREE.Group } {
  const b = new Builder().add(slab(1.02, 0.78, 1.02, 0.05), GREEN, [0, 0.42, 0]).add(slab(1.08, 0.1, 1.08, 0.03), SLATE, [0, 0.76, 0]).add(slab(0.9, 0.08, 0.9, 0.02), DARK, [0, 0.04, 0])
    .add(box(1.034, 0.13, 1.034), srgb(team), [0, 0.5, 0]).add(box(0.1, 0.84, 1.09), COAL, [0.26, 0.42, 0]).add(box(0.1, 0.84, 1.09), COAL, [-0.26, 0.42, 0]);
  for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) b.add(box(0.09, 0.8, 0.09), METAL, [x, 0.42, z]);
  for (const z of [-0.545, 0.545]) b.add(slab(0.2, 0.14, 0.04, 0.01), METAL, [0, 0.64, z]);
  const dome = (): THREE.BufferGeometry => new THREE.SphereGeometry(1.75, 20, 7, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(1, 0.78, 1);
  const c = new Builder().add(dome(), SAND, [0, 1.85, 0]).add(inside(dome()), COAL, [0, 1.85, 0]);
  const rim = 1.75 * Math.sin(Math.PI * 0.42), high = 1.85 + 1.75 * 0.78 * Math.cos(Math.PI * 0.42);
  for (let i = 0; i < 8; i += 1) c.add(strut(Math.hypot(rim, high), 0.012, -Math.atan2(rim, high), (i * Math.PI) / 4), COAL, [0, 0, 0]);
  const chute = new THREE.Group().add(c.mesh(hull, false));
  chute.position.y = 0.8;
  return { root: new THREE.Group().add(b.mesh(hull), chute), chute };
}

/** 自走爆弾。原点は車軸の高さ */
function carMesh(hull: THREE.Material, eye: THREE.Material, team: number): { root: THREE.Group; wheels: THREE.Group[]; body: THREE.Group; antenna: THREE.Object3D } {
  const b = new Builder()
    .add(slab(0.24, 0.05, 0.58, 0.015), METAL, [0, 0.015, 0])
    .add(side([[-0.34, 0.03], [-0.3, 0.09], [-0.08, 0.13], [0.06, 0.19], [0.27, 0.17], [0.31, 0.05]], 0.24, 0.02), SAND, [0, 0, 0])
    .add(box(0.246, 0.03, 0.12), srgb(team), [0, 0.085, -0.2])
    // 積んだ爆薬と配線
    .add(slab(0.17, 0.09, 0.17, 0.012), GREEN, [0, 0.215, 0.13]).add(box(0.176, 0.02, 0.176), DARK, [0, 0.215, 0.13])
    .add(tube(0.008, 0.008, 0.2, 5), DARK, [0.06, 0.2, 0, 1.2, 0, 0.2]).add(tube(0.008, 0.008, 0.2, 5), srgb(0xa03224), [-0.05, 0.2, 0, 1.2, 0, -0.2])
    .pair(() => rod(0.012, 0.012, 0.34, 6), DARK, [0.125, 0.235, 0.05, 0.12]).pair(() => tube(0.012, 0.012, 0.2, 6), DARK, [0.125, 0.14, -0.12, -0.35])
    .pair(() => box(0.18, 0.016, 0.03), STEEL, [0.14, 0.02, -0.21]).pair(() => box(0.18, 0.016, 0.03), STEEL, [0.14, 0.02, 0.21])
    .add(slab(0.3, 0.045, 0.04, 0.01), DARK, [0, 0.03, -0.36]);
  const lamps = new Builder().pair(() => ball(0.021, 8, 6), DARK, [0.07, 0.085, -0.335]).add(ball(0.018, 8, 6), DARK, [0, 0.275, 0.13]);
  const body = new THREE.Group().add(b.mesh(hull), lamps.mesh(eye, false));
  const antenna = new THREE.Group().add(new Builder().add(tube(0.0035, 0.006, 0.34, 5).translate(0, 0.17, 0), DARK, [0, 0, 0]).add(ball(0.012, 8, 6), srgb(team), [0, 0.34, 0]).mesh(hull, false));
  antenna.position.set(0.09, 0.17, 0.25);
  body.add(antenna);
  const wheels: THREE.Group[] = [];
  const tread = new Builder().add(axle(0.1, 0.085, 16), RUBBER, [0, 0, 0]).add(axle(0.052, 0.092, 10), STEEL, [0, 0, 0]);
  for (let i = 0; i < 10; i += 1) tread.add(box(0.09, 0.014, 0.03).translate(0, 0.1, 0).rotateX((i * Math.PI) / 5), DARK, [0, 0, 0]);
  const wheel = tread.mesh(hull);
  const root = new THREE.Group().add(body);
  for (const [x, z] of [[-0.21, -0.21], [0.21, -0.21], [-0.21, 0.21], [0.21, 0.21]] as const) {
    const w = new THREE.Group().add(wheel.clone());
    w.position.set(x, 0.01, z);
    wheels.push(w);
    root.add(w);
  }
  return { root, wheels, body, antenna };
}

/** 1/60 秒ごとの位置を、描くコマの間で補う */
class Glide {
  readonly at = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private t = 0;
  private fresh = true;
  reset(): void { this.fresh = true; }
  tick(p: THREE.Vector3): void {
    this.from.copy(this.fresh ? p : this.to);
    this.to.copy(p);
    this.t = 0;
    this.fresh = false;
  }
  frame(dt: number): void {
    this.t = Math.min(1, this.t + dt / TICK_S);
    this.at.lerpVectors(this.from, this.to, this.t);
  }
}

interface Missile { root: THREE.Group; glide: Glide; dir: THREE.Vector3; last: THREE.Vector3; live: boolean }
interface Bomb { root: THREE.Group; to: THREE.Vector3; hitAt: number; back: number }
export interface CrateView { readonly root: THREE.Group; readonly chute: THREE.Group; readonly drone: THREE.Group; readonly rotors: THREE.Object3D[]; readonly at: THREE.Vector3; readonly heading: THREE.Vector3; t: number; smoke: number }

const MISSILES = 2;
const BOMBS = 5;

export class StreakCraft {
  private readonly hull = createMachineMaterial();
  private readonly eye: THREE.MeshStandardMaterial;
  private readonly root = new THREE.Group();
  private readonly owned = new Set<THREE.BufferGeometry>();
  private readonly missiles: Missile[] = [];
  private readonly jets: THREE.Group[] = [];
  private readonly bombs: Bomb[] = [];
  private readonly uav: ReturnType<typeof uavMesh>;
  private readonly car: ReturnType<typeof carMesh>;
  private readonly carGlide = new Glide();
  private readonly crates: CrateView[] = [];
  private readonly spare: CrateView[] = [];
  private clock = 0;
  private strikeAt = -1e9;
  private readonly strikeCenter = new THREE.Vector3();
  private readonly strikeDir = new THREE.Vector3(0, 0, -1);
  private readonly uavCenter = new THREE.Vector3();
  private uavOn = false;
  private uavGone = 1e9;
  private uavTurn = 0;
  private carOn = false;
  private carYaw = 0;
  private carYawTo = 0;
  private carSpeed = 0;
  private carSteer = 0;
  private carRoll = 0;
  private readonly m = new THREE.Matrix4();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();

  constructor(scene: THREE.Scene, private readonly fx: CombatFx, private readonly team: number) {
    this.eye = createEyeMaterial(0xff3a20);
    this.root.name = 'streak-craft';
    const missile = missileMesh(this.hull, team);
    for (let i = 0; i < MISSILES; i += 1) this.missiles.push({ root: this.place(i ? missile.clone() : missile), glide: new Glide(), dir: UP.clone(), last: new THREE.Vector3(), live: false });
    const jet = jetMesh(this.hull);
    this.jets.push(this.place(jet), this.place(jet.clone()));
    const bomb = bombMesh(this.hull);
    for (let i = 0; i < BOMBS; i += 1) this.bombs.push({ root: this.place(i ? bomb.clone() : bomb), to: new THREE.Vector3(), hitAt: -1e9, back: 0 });
    this.uav = uavMesh(this.hull, team);
    this.place(this.uav.root);
    this.car = carMesh(this.hull, this.eye, team);
    this.place(this.car.root);
    this.spare.push(this.buildCrate());
    scene.add(this.root);
  }

  private place(group: THREE.Group): THREE.Group {
    group.visible = false;
    group.traverse((o) => { if (o instanceof THREE.Mesh) this.owned.add(o.geometry as THREE.BufferGeometry); });
    this.root.add(group);
    return group;
  }

  private buildCrate(): CrateView {
    const { root, chute } = crateMesh(this.hull, this.team);
    const cargo = cargoMesh(this.hull, this.team);
    return { root: this.place(root), chute, drone: this.place(cargo.root), rotors: cargo.rotors, at: new THREE.Vector3(), heading: new THREE.Vector3(0, 0, -1), t: 0, smoke: 0 };
  }

  private aim(o: THREE.Object3D, dir: THREE.Vector3, bank = 0): void {
    this.m.lookAt(ORIGIN, dir, Math.abs(dir.y) > 0.98 ? FORWARD : UP);
    o.quaternion.setFromRotationMatrix(this.m);
    if (bank) o.rotateZ(bank);
  }

  // ── 誘導弾 ──
  /** 空いている弾の番号。無ければ -1(見た目なしで飛ぶ) */
  launch(at: THREE.Vector3): number {
    const i = this.missiles.findIndex((m) => !m.live);
    const m = this.missiles[i];
    if (!m) return -1;
    m.live = true;
    m.glide.reset();
    m.glide.tick(at);
    m.last.copy(at);
    m.dir.copy(UP);
    this.fx.rocketLaunch(at, UP);
    return i;
  }

  moveMissile(i: number, at: THREE.Vector3): void {
    this.missiles[i]?.glide.tick(at);
  }

  endMissile(i: number): void {
    const m = this.missiles[i];
    if (!m) return;
    m.live = false;
    m.root.visible = false;
  }

  // ── 空爆 ──
  /** targets は着弾の位置と、今からの秒。dir は進入の向き */
  strike(center: THREE.Vector3, dir: THREE.Vector3, targets: readonly { pos: THREE.Vector3; inS: number }[]): void {
    this.strikeAt = this.clock;
    this.strikeCenter.copy(center);
    this.strikeDir.copy(dir).setY(0).normalize();
    for (const [i, bomb] of this.bombs.entries()) {
      const t = targets[i];
      bomb.hitAt = t ? this.clock + t.inS : -1e9;
      if (!t) continue;
      bomb.to.copy(t.pos);
      // 離れた瞬間の機体の位置から落ちてくる
      bomb.back = Math.max(8, (JET_OVERHEAD_S - (t.inS - BOMB_FALL_S)) * JET_SPEED);
    }
  }

  private updateStrike(dt: number): void {
    const t = this.clock - this.strikeAt;
    const live = t < 3.2;
    for (const [i, jet] of this.jets.entries()) {
      jet.visible = live;
      if (!live) continue;
      const along = (t - JET_OVERHEAD_S - i * 0.11) * JET_SPEED;
      const climb = Math.max(0, along) ** 2 * 0.00042;
      this.w.set(-this.strikeDir.z, 0, this.strikeDir.x);
      jet.position.copy(this.strikeCenter).addScaledVector(this.strikeDir, along).addScaledVector(this.w, i ? 17 : -5);
      jet.position.y += JET_ALTITUDE + climb + i * 5;
      this.v.copy(this.strikeDir).setY(Math.max(0, along) * 0.00084).normalize();
      this.aim(jet, this.v, Math.max(0, t - 1.5) * (i ? -0.5 : 0.35));
      for (const x of [-0.46, 0.46]) {
        this.v.set(x, 0, 5.4).applyQuaternion(jet.quaternion).add(jet.position);
        this.flame(this.v, this.strikeDir, 0.62, 3.4, JET_SPEED);
      }
      // 翼の端から白い筋
      for (const x of [-5.4, 5.4]) {
        this.v.set(x, 0, 3).applyQuaternion(jet.quaternion).add(jet.position);
        this.streakOf(this.v, this.strikeDir, JET_SPEED * dt + 0.6);
      }
    }
    for (const bomb of this.bombs) {
      const k = 1 - (bomb.hitAt - this.clock) / BOMB_FALL_S;
      bomb.root.visible = k >= 0 && k < 1;
      if (!bomb.root.visible) continue;
      const back = (1 - k) * bomb.back;
      const drop = (JET_ALTITUDE - 2) * (1 - k * k);
      bomb.root.position.copy(bomb.to).addScaledVector(this.strikeDir, -back);
      bomb.root.position.y += drop;
      this.v.copy(this.strikeDir).multiplyScalar(bomb.back).setY(-2 * (JET_ALTITUDE - 2) * Math.max(0.05, k)).normalize();
      this.aim(bomb.root, this.v);
    }
  }

  // ── 偵察機 ──
  setUav(on: boolean, center?: THREE.Vector3): void {
    if (on === this.uavOn) return;
    this.uavOn = on;
    this.uavGone = on ? 1e9 : 0;
    if (on && center) {
      this.uavCenter.copy(center);
      this.uavTurn = 0;
    }
  }

  private updateUav(dt: number): void {
    const { root, prop } = this.uav;
    if (!this.uavOn) this.uavGone += dt;
    root.visible = this.uavOn || this.uavGone < 7;
    if (!root.visible) return;
    this.uavTurn += dt * 0.34;
    const leave = this.uavOn ? 0 : this.uavGone;
    const arrive = Math.max(0, 1 - this.uavTurn / 0.7);
    const r = UAV_ORBIT_M + leave * leave * 9 + arrive * arrive * 130;
    root.position.set(this.uavCenter.x + Math.cos(this.uavTurn) * r, this.uavCenter.y + UAV_ALTITUDE + leave * 4, this.uavCenter.z + Math.sin(this.uavTurn) * r);
    this.aim(root, this.v.set(-Math.sin(this.uavTurn), 0, Math.cos(this.uavTurn)), -0.3);
    prop.rotation.z += dt * 47;
  }

  // ── 物資 ──
  dropCrate(at: THREE.Vector3, heading: THREE.Vector3): CrateView {
    const c = this.spare.pop() ?? this.buildCrate();
    c.at.copy(at);
    c.heading.copy(heading).setY(0).normalize();
    c.t = 0;
    c.smoke = 0;
    c.chute.visible = false;
    c.chute.scale.setScalar(1);
    this.crates.push(c);
    return c;
  }

  removeCrate(c: CrateView): void {
    const i = this.crates.indexOf(c);
    if (i < 0) return;
    this.crates.splice(i, 1);
    c.root.visible = false;
    c.drone.visible = false;
    this.spare.push(c);
  }

  private updateCrate(c: CrateView, dt: number): void {
    c.t += dt;
    const released = c.t - CARGO_ARRIVE_S;
    // 輸送機は背中側から来て、真上で一度止まり、前へ抜ける
    const along = released < 0 ? -34 * (released / CARGO_ARRIVE_S) ** 2 : 26 * Math.max(0, released - 0.25) ** 2;
    c.drone.visible = along < 120;
    if (c.drone.visible) {
      c.drone.position.copy(c.at).addScaledVector(c.heading, along);
      c.drone.position.y += CRATE_RELEASE_M + 0.95 + Math.max(0, along) * 0.18;
      this.aim(c.drone, c.heading);
      c.drone.rotateX(released < 0 ? 0.28 * Math.max(-1, Math.min(1, released * 2.2 + 1)) : -Math.min(0.42, Math.max(0, released - 0.25) * 0.7));
      for (const [i, r] of c.rotors.entries()) r.rotation.y += dt * (i % 2 ? 61 : -61);
    }
    c.root.visible = true;
    c.root.rotation.y = Math.atan2(-c.heading.x, -c.heading.z);
    if (released < 0) {
      c.root.position.copy(c.drone.position);
      c.root.position.y -= 0.95;
      return;
    }
    const k = Math.min(1, released / CRATE_FALL_S);
    c.root.position.copy(c.at);
    // 傘が開くまでは速く、そのあとはほぼ一定の速さで降りる
    const fall = 1 - (1 - k) ** 1.35;
    c.root.position.y += CRATE_RELEASE_M * (1 - fall);
    const open = Math.min(1, released / 0.35);
    const down = released - CRATE_FALL_S;
    c.chute.visible = down < 1.1;
    const sag = Math.max(0, down / 1.1);
    c.chute.scale.set((0.25 + 0.75 * open) * (1 + sag * 0.25), Math.max(0.05, open * (1 - sag)), (0.25 + 0.75 * open) * (1 + sag * 0.25));
    c.root.rotation.z = k < 1 ? Math.sin(released * 3.1) * 0.09 * (1 - k) : 0;
    if (k < 1) return;
    // 着いた所を知らせる発煙筒
    c.smoke -= dt;
    if (c.smoke > 0) return;
    c.smoke = 0.13;
    this.signalSmoke(this.v.copy(c.at).addScaledVector(c.heading, 0.7));
  }

  // ── 自走爆弾 ──
  setCar(on: boolean, at?: THREE.Vector3, yaw = 0): void {
    this.carOn = on;
    this.car.root.visible = on;
    if (!on || !at) return;
    this.carGlide.reset();
    this.carGlide.tick(at);
    this.carYaw = this.carYawTo = yaw;
    this.carSpeed = 0;
  }

  moveCar(at: THREE.Vector3, yaw: number, speed: number, steer: number): void {
    this.carGlide.tick(at);
    this.carYawTo = yaw;
    this.carSpeed += (speed - this.carSpeed) * 0.18;
    this.carSteer += (steer - this.carSteer) * 0.25;
    if (Math.abs(speed) < 2 || !this.carOn) return;
    this.v.set(Math.sin(yaw) * 0.28, 0, Math.cos(yaw) * 0.28).multiplyScalar(Math.sign(speed)).add(at);
    this.v.y -= 0.07;
    this.rollDust(this.v, yaw, speed);
  }

  /** 車を追うカメラが読む、補った位置と向き */
  get carAt(): THREE.Vector3 { return this.carGlide.at; }
  get carHeading(): number { return this.carYaw; }

  private updateCar(dt: number): void {
    if (!this.carOn) return;
    this.carGlide.frame(dt);
    this.carYaw += (this.carYawTo - this.carYaw) * (1 - Math.exp(-dt * 30));
    const { root, wheels, body, antenna } = this.car;
    root.position.copy(this.carGlide.at);
    root.rotation.y = this.carYaw;
    this.carRoll += (this.carSpeed * dt) / 0.1;
    const rough = Math.min(1, Math.abs(this.carSpeed) / 18);
    body.position.y = Math.sin(this.clock * 47) * 0.006 * rough;
    body.rotation.set(-this.carSpeed * 0.003 + Math.sin(this.clock * 39) * 0.012 * rough, 0, this.carSteer * 0.09 * rough);
    antenna.rotation.set(-0.3 * rough + Math.sin(this.clock * 31) * 0.12 * rough, 0, Math.sin(this.clock * 23) * 0.08 * rough);
    for (const [i, w] of wheels.entries()) {
      w.rotation.set(0, i < 2 ? -this.carSteer * 0.42 : 0, 0);
      w.children[0]!.rotation.x = -this.carRoll;
    }
    this.eye.emissiveIntensity = Math.sin(this.clock * 13) > 0 ? 0.9 : 0.25;
  }

  // ── 粒 ──
  private flame(at: THREE.Vector3, dir: THREE.Vector3, size: number, length: number, speed: number): void {
    const p = this.fx.particles.begin();
    p.x = at.x; p.y = at.y; p.z = at.z;
    p.vx = dir.x * speed; p.vy = dir.y * speed; p.vz = dir.z * speed;
    p.life = 0.04; p.size0 = size; p.size1 = size * 0.4;
    p.r = 1; p.g = 0.62; p.b = 0.34; p.alpha = 0.85;
    p.tile = FX_TILE.tongue; p.additive = 1; p.shape = FX_SHAPE.streak; p.stretch = length;
    this.fx.particles.push();
  }

  private streakOf(at: THREE.Vector3, dir: THREE.Vector3, length: number): void {
    const p = this.fx.particles.begin();
    p.x = at.x; p.y = at.y; p.z = at.z;
    p.vx = dir.x * 0.4; p.vz = dir.z * 0.4;
    p.life = 0.5; p.size0 = 0.07; p.size1 = 0.3;
    p.r = 0.86; p.g = 0.88; p.b = 0.9; p.alpha = 0.3;
    p.tile = FX_TILE.dustB; p.shape = FX_SHAPE.streak; p.stretch = length * 1.4;
    this.fx.particles.push();
  }

  private signalSmoke(at: THREE.Vector3): void {
    const p = this.fx.particles.begin();
    p.x = at.x; p.y = at.y + 0.12; p.z = at.z;
    p.vx = 0.35 + (this.fx.rnd() - 0.5) * 0.3; p.vy = 1.5; p.vz = (this.fx.rnd() - 0.5) * 0.35;
    p.life = 3.4; p.size0 = 0.14; p.size1 = 1.5; p.drag = 0.35; p.gravity = -0.05;
    p.r = 0.05; p.g = 0.16; p.b = 0.24; p.alpha = 0.4;
    p.tile = this.fx.rnd() < 0.5 ? FX_TILE.billowA : FX_TILE.billowB; p.rotation = this.fx.rnd() * 6.28; p.spin = 0.4; p.stretch = 0.15;
    this.fx.particles.push();
  }

  private rollDust(at: THREE.Vector3, yaw: number, speed: number): void {
    const p = this.fx.particles.begin();
    const back = Math.sign(speed) * 1.6;
    p.x = at.x; p.y = at.y; p.z = at.z;
    p.vx = Math.sin(yaw) * back + (this.fx.rnd() - 0.5); p.vy = 0.5; p.vz = Math.cos(yaw) * back + (this.fx.rnd() - 0.5);
    p.life = 0.55; p.size0 = 0.05; p.size1 = 0.42; p.drag = 2.5; p.gravity = 0.2;
    p.r = 0.5; p.g = 0.46; p.b = 0.4; p.alpha = 0.16; p.tile = FX_TILE.dustA; p.floor = at.y;
    this.fx.particles.push();
  }

  /** 描くコマごとに呼ぶ */
  frame(dt: number): void {
    this.clock += dt;
    for (const m of this.missiles) {
      if (!m.live) continue;
      m.glide.frame(dt);
      this.v.copy(m.glide.at).sub(m.last);
      const moved = this.v.length();
      if (moved > 1e-3) {
        m.dir.lerp(this.v.multiplyScalar(1 / moved), 1 - Math.exp(-dt * 16)).normalize();
        this.fx.rocketTrail(m.glide.at, m.dir, moved);
        m.last.copy(m.glide.at);
      }
      m.root.visible = true;
      m.root.position.copy(m.glide.at);
      this.aim(m.root, m.dir, this.clock * 5);
    }
    this.updateStrike(dt);
    this.updateUav(dt);
    for (const c of this.crates) this.updateCrate(c, dt);
    this.updateCar(dt);
  }

  /** ラウンドの切り替えや決着の録画で、飛んでいる物を全部しまう */
  clear(): void {
    for (let i = 0; i < this.missiles.length; i += 1) this.endMissile(i);
    for (let i = this.crates.length - 1; i >= 0; i -= 1) this.removeCrate(this.crates[i]!);
    this.strikeAt = -1e9;
    for (const b of this.bombs) b.hitAt = -1e9;
    this.uavOn = false;
    this.uavGone = 1e9;
    this.setCar(false);
    this.frame(0);
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const g of this.owned) g.dispose();
    this.hull.dispose();
    this.eye.dispose();
  }
}
