import * as THREE from 'three';
import type { HandActor, HandKey } from '../hands/hand-rig';
import { KEY_SIZE, packKey } from '../hands/hand-rig';
import { planHands } from '../hands/first-person-hands';
import { GUARD_POSE, POSE_SIZE, type HandPose } from '../hands/hand-model';
import { facing, SEAL_POSE } from '../hands/hand-grips';
import { createLobbyHands, resolveHandShape, type LobbyHands } from './lobby-hands';
import { LobbyArmor, type ArmorParts } from './lobby-armor';
import { LobbyScarf } from './lobby-scarf';
import type { BuiltGun, LobbyWeaponPick } from './lobby-weapon';

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

/** 銃の構え。grip=右手の位置、barrel=銃口の向き、up=銃の上。兵士は +Z(カメラ)を向く */
interface Carry {
  readonly grip: THREE.Vector3;
  readonly barrel: THREE.Vector3;
  readonly up: THREE.Vector3;
  /** 片手で持つ武器の、空いた左手。無い時は銃を握る */
  readonly left?: FreeHand;
}
/** 武器に触れない手。p=手首の位置、fingers=指の向き、back=手の甲の向き */
interface FreeHand {
  readonly p: THREE.Vector3;
  readonly fingers: THREE.Vector3;
  readonly back: THREE.Vector3;
  readonly pose: HandPose;
  /** 肘を張る向き */
  readonly pole: THREE.Vector3;
}
/** しぐさの間だけ check の構えへ移る */
interface Stance { readonly ready: Carry; readonly check: Carry }

const LONG: Stance = {
  ready: { grip: v(-0.15, 1.09, 0.25), barrel: v(0.8, 0.4, 0.32), up: v(-0.34, 1, 0.1) },
  check: { grip: v(-0.13, 1.2, 0.29), barrel: v(0.84, 0.1, 0.33), up: v(-0.1, 1, -0.3) },
};
const SHORT: Stance = {
  ready: { grip: v(-0.03, 1.24, 0.33), barrel: v(0.5, 0.52, 0.6), up: v(-0.2, 0.9, -0.3) },
  check: { grip: v(-0.04, 1.3, 0.3), barrel: v(0.3, 0.72, 0.42), up: v(-0.2, 0.5, -0.75) },
};
/** 片手の武器を下げている間、左手は腰の横で軽く握る */
const LOW_FIST: FreeHand = { p: v(0.4, 0.98, 0.13), fingers: v(0.12, -1, 0.34), back: v(0.9, 0.1, 0.42), pose: GUARD_POSE, pole: v(0.9, 0.05, -0.5) };
const only = (ready: Carry): Stance => ({ ready, check: ready });
const STANCES: Readonly<Record<string, Stance>> = {
  // クナイは逆手のまま、刃を斜め前へ。左手は刀印を胸の前に立てる
  fists: only({
    grip: v(-0.34, 1.2, 0.34), barrel: v(-0.5, -0.3, 0.8), up: v(0.51, 0.65, 0.56),
    left: { p: v(0.1, 1.24, 0.27), fingers: v(-0.16, 1, 0.1), back: v(0.5, -0.05, 0.86), pose: SEAL_POSE, pole: v(0.85, -0.55, 0.1) },
  }),
  // 扇は開いた面をこちらへ向ける
  'war-fan': only({ grip: v(-0.26, 1.14, 0.34), barrel: v(-0.3, 0.06, 1), up: v(0.3, 1, 0), left: LOW_FIST }),
  // 重い物は腰だめに構え、銃口を上げない
  minigun: only({ grip: v(-0.2, 0.98, 0.2), barrel: v(0.72, 0.03, 0.62), up: v(-0.05, 1, 0) }),
  'shuriken-hand': only({ grip: v(-0.24, 1.12, 0.34), barrel: v(0.62, 0.16, 0.76), up: v(-0.1, 1, 0), left: LOW_FIST }),
};

interface Joint {
  readonly bone: THREE.Object3D;
  readonly parent: Joint | null;
  /** 休めの姿勢での位置と向き(兵士の座標) */
  readonly restP: THREE.Vector3;
  readonly restQ: THREE.Quaternion;
  readonly p: THREE.Vector3;
  /** 休めの姿勢からの回転(兵士の座標) */
  readonly d: THREE.Quaternion;
  own: THREE.Quaternion | null;
}

const smooth = (x: number): number => {
  const t = THREE.MathUtils.clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * ロビーの兵士。骨の名前だけを頼りに姿勢を計算で作るので、模型や付属の動きが差し替わっても立ち方は変わらない。
 * 手は試合の一人称の手を使う。銃ごとの握りがそのまま合う。
 */
export class LobbySoldier {
  readonly root = new THREE.Group();
  private readonly joints: Joint[] = [];
  private readonly byName = new Map<string, Joint>();
  private readonly toLocal = new THREE.Matrix4();
  private readonly toLocalQ = new THREE.Quaternion();
  private readonly gunHolder = new THREE.Group();
  private readonly hands: LobbyHands = createLobbyHands();
  private readonly scarf = new LobbyScarf();
  private stance: Stance = LONG;
  private readonly rest = { left: new Array<number>(KEY_SIZE).fill(0), right: new Array<number>(KEY_SIZE).fill(0) };
  private reach = 0;
  private time = 0;
  private nextGesture = 7;
  private gesture = 0;
  private gestureKind = 0;
  private settle = 1;
  private gun: BuiltGun | null = null;
  private footY = 0;
  private readonly armor: LobbyArmor | null;

  constructor(readonly model: THREE.Object3D, armor: ArmorParts | null = null) {
    this.root.add(model, this.gunHolder, this.scarf.mesh);
    model.updateMatrixWorld(true);
    this.root.updateMatrixWorld(true);
    this.collect();
    this.hideHeldParts();
    this.armor = armor && new LobbyArmor(armor, (name) => this.byName.get(name));
    if (this.armor) this.root.add(this.armor.root);
    model.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      o.frustumCulled = false;
    });
  }

  private collect(): void {
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const seen = new Map<THREE.Object3D, Joint>();
    const names = /^(root|pelvis|spine|neck|head|clavicle|upper_arm|forearm|hand|thigh|shin|foot|toe)/;
    this.model.traverse((o) => {
      if (!names.test(o.name) || o instanceof THREE.Mesh) return;
      const p = new THREE.Vector3();
      const restQ = new THREE.Quaternion();
      o.matrixWorld.decompose(p, restQ, s);
      const joint: Joint = {
        bone: o,
        parent: (o.parent && seen.get(o.parent)) ?? null,
        restP: p,
        restQ,
        p: p.clone(),
        d: new THREE.Quaternion(),
        own: null,
      };
      if (!joint.parent && o.parent) {
        this.toLocal.copy(o.parent.matrixWorld).invert();
        o.parent.matrixWorld.decompose(s, q, new THREE.Vector3());
        this.toLocalQ.copy(q).invert();
      }
      seen.set(o, joint);
      this.joints.push(joint);
      this.byName.set(o.name, joint);
    });
    this.footY = Math.min(...['foot_l', 'foot_r'].map((n) => this.byName.get(n)?.restP.y ?? 0));
  }

  /** 模型が持っている銃と素手は、選んだ銃と一人称の手に置き換える */
  private hideHeldParts(): void {
    this.model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const held = mesh.skeleton.bones.map((b) => /^(weapon|magazine|prop|hand_)/.test(b.name));
      const index = mesh.geometry.getIndex();
      const skin = mesh.geometry.getAttribute('skinIndex');
      const weight = mesh.geometry.getAttribute('skinWeight');
      if (!index || !skin || !weight) return;
      const on = (i: number): boolean => {
        let best = 0;
        for (let k = 1; k < 4; k += 1) if (weight.getComponent(i, k) > weight.getComponent(i, best)) best = k;
        return held[skin.getComponent(i, best)] === true;
      };
      const keep: number[] = [];
      for (let i = 0; i < index.count; i += 3) {
        const a = index.getX(i);
        const b = index.getX(i + 1);
        const c = index.getX(i + 2);
        if (!(on(a) && on(b) && on(c))) keep.push(a, b, c);
      }
      if (keep.length !== index.count) {
        mesh.geometry = mesh.geometry.clone();
        mesh.geometry.setIndex(keep);
      }
    });
  }

  hold(gun: BuiltGun | null, pick: LobbyWeaponPick | null, instant: boolean): void {
    this.gun?.dispose();
    this.gun = gun;
    this.hands.left.mesh.removeFromParent();
    this.hands.right.mesh.removeFromParent();
    if (!gun || !pick) return;
    const shape = resolveHandShape(pick.weaponId);
    if (shape) {
      const plan = planHands(shape.def, gun.root, shape.shape);
      const put = (actor: HandActor, key: HandKey, rest: number[], parent: THREE.Object3D): void => {
        packKey(key, rest);
        packKey(key, actor.key);
        parent.add(actor.mesh);
        actor.apply();
      };
      put(this.hands.right, plan.hands.right, this.rest.right, plan.rightParent);
      put(this.hands.left, plan.hands.left, this.rest.left, plan.leftParent);
    }
    this.stance = (shape && STANCES[shape.shape]) ?? (gun.size.z > 0.46 ? LONG : SHORT);
    // 長い銃ほど脇へ引き寄せて、画面の中で突き出しすぎないようにする
    this.reach = THREE.MathUtils.clamp((gun.size.z - 0.8) * 0.22, 0, 0.1);
    this.gunHolder.add(gun.root);
    this.settle = instant ? 1 : 0;
  }

  update(dt: number, still: boolean): void {
    this.time += still ? 0 : dt;
    this.settle = Math.min(1, this.settle + dt / 0.45);
    if (!still) this.advanceGesture(dt);
    const t = this.time;
    const breath = Math.sin(t * 1.55);
    const sway = Math.sin(t * 0.43);
    const look = this.gestureKind === 1 ? smooth(Math.sin(Math.min(1, this.gesture) * Math.PI) * 1.6) : 0;
    const check = this.gestureKind === 2 ? smooth(Math.sin(Math.min(1, this.gesture) * Math.PI) * 1.7) : 0;

    // 右足を前へ踏み出し、体を斜めに構えて、顔だけをこちらへ向ける
    this.turn('pelvis', 0.03, 0.4 + sway * 0.008, -0.03);
    this.turn('spine_01', 0.01 + breath * 0.004, 0.38, 0.01);
    this.turn('spine_02', -0.02 + breath * 0.012, 0.33 + sway * 0.01, 0.02);
    this.turn('neck', 0.06 - breath * 0.005, 0.12 - look * 0.22, 0);
    this.turn('head', 0.1 + check * 0.2, -0.06 - sway * 0.03 - look * 0.42 + check * 0.3, 0.03 + check * 0.05);
    this.turn('thigh_l', 0.16, 0.5, 0.17);
    this.turn('shin_l', 0.34, 0.5, 0.13);
    this.turn('foot_l', 0.06, 0.62, 0);
    this.turn('thigh_r', -0.3, 0.02, -0.15);
    this.turn('shin_r', 0.1, 0.04, -0.13);
    this.turn('foot_r', 0, -0.08, 0);
    this.turn('clavicle_l', 0, 0.3, 0.03 + breath * 0.01);
    this.turn('clavicle_r', 0, 0.3, -0.03 - breath * 0.01);
    this.solve();

    if (this.gun) {
      this.placeGun(breath, sway, check);
      const free = this.stance.ready.left;
      if (free) this.placeFree(free, breath);
      this.reachWith('l', this.hands.left, this.rest.left, free?.pole ?? v(0.55, -0.75, -0.12), free ? 0 : 1);
      this.reachWith('r', this.hands.right, this.rest.right, v(-0.62, -0.72, -0.2), 0);
      this.solve();
    }
    this.write();
    this.armor?.follow();
    const neck = this.byName.get('neck');
    if (neck) this.scarf.update(t, neck);
  }

  private advanceGesture(dt: number): void {
    if (this.gestureKind) {
      this.gesture += dt / (this.gestureKind === 1 ? 3.2 : 2.9);
      if (this.gesture >= 1) {
        this.gestureKind = 0;
        this.nextGesture = this.time + 8 + Math.abs(Math.sin(this.time * 12.9)) * 4;
      }
    } else if (this.time > this.nextGesture) {
      this.gesture = 0;
      this.gestureKind = Math.sin(this.time * 7.3) > -0.1 ? 2 : 1;
    }
  }

  /** 休めの姿勢からの回転。x=前へ倒す y=左へ向く z=(正面から見て)反時計回り */
  private turn(name: string, x: number, y: number, z: number): void {
    const j = this.byName.get(name);
    if (j) j.own = (j.own ?? new THREE.Quaternion()).setFromEuler(new THREE.Euler(x, y, z, 'YXZ'));
  }

  private solve(): void {
    for (const j of this.joints) {
      if (j.parent) {
        j.p.copy(j.restP).sub(j.parent.restP).applyQuaternion(j.parent.d).add(j.parent.p);
        j.d.copy(j.own ?? j.parent.d);
      } else {
        j.p.copy(j.restP);
        j.d.copy(j.own ?? j.d.identity());
      }
    }
    // 足が床に着く高さへ全体を下ろす
    const feet = ['foot_l', 'foot_r'].map((n) => this.byName.get(n)?.p.y ?? this.footY);
    const drop = Math.min(...feet) - this.footY;
    for (const j of this.joints) j.p.y -= drop;
  }

  private write(): void {
    const q = new THREE.Quaternion();
    const inv = new THREE.Quaternion();
    const p = new THREE.Vector3();
    for (const j of this.joints) {
      q.copy(j.d).multiply(j.restQ);
      if (j.parent) {
        inv.copy(j.parent.d).multiply(j.parent.restQ).invert();
        j.bone.quaternion.copy(inv).multiply(q);
      } else {
        j.bone.quaternion.copy(this.toLocalQ).multiply(q);
        j.bone.position.copy(p.copy(j.p).applyMatrix4(this.toLocal));
      }
    }
  }

  private placeGun(breath: number, sway: number, check: number): void {
    const { ready: a, check: b } = this.stance;
    const ease = smooth(this.settle);
    const grip = a.grip.clone().lerp(b.grip, check);
    grip.x -= this.reach * 0.6;
    grip.z -= this.reach * 0.2;
    grip.y += breath * 0.006 - (1 - ease) * 0.1;
    grip.x += sway * 0.004;
    const barrel = a.barrel.clone().lerp(b.barrel, check).normalize();
    const up = a.up.clone().lerp(b.up, check);
    up.addScaledVector(barrel, -up.dot(barrel)).normalize();
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(barrel, up), up, barrel.clone().negate());
    const holder = this.gunHolder;
    holder.quaternion.setFromRotationMatrix(m);
    // 右手の位置が grip に来るように銃を置く
    const hand = v(this.rest.right[0]!, this.rest.right[1]!, this.rest.right[2]!).applyQuaternion(holder.quaternion);
    // 腰と胸の向きに銃も付いていく
    const chest = this.byName.get('spine_02');
    if (chest) grip.sub(chest.restP).applyQuaternion(new THREE.Quaternion().slerp(chest.d, 0.5)).add(chest.p);
    holder.position.copy(grip).sub(hand);
    holder.updateMatrixWorld(true);
  }

  /** 武器に触れない左手を、胸に付いた位置へ置く */
  private placeFree(hand: FreeHand, breath: number): void {
    const parent = this.hands.left.mesh.parent;
    const chest = this.byName.get('spine_02');
    if (!parent || !chest) return;
    const turn = new THREE.Quaternion().slerp(chest.d, 0.5);
    const p = hand.p.clone().sub(chest.restP).applyQuaternion(turn).add(chest.p);
    p.y += breath * 0.005;
    const q = facing(-1, hand.fingers.clone().applyQuaternion(turn), hand.back.clone().applyQuaternion(turn));
    parent.updateWorldMatrix(true, false);
    const toParent = new THREE.Matrix4().copy(parent.matrixWorld).invert().multiply(this.root.matrixWorld);
    const size = new THREE.Vector3();
    toParent.multiply(new THREE.Matrix4().compose(p, q, size.set(1, 1, 1))).decompose(p, q, size);
    const { left } = this.rest;
    p.toArray(left, 0);
    q.toArray(left, 3);
    for (let i = 0; i < POSE_SIZE; i += 1) left[7 + i] = hand.pose[i]!;
  }

  /** 肩から手首までを2本の骨でつなぎ、肘の向きを一人称の手にも渡す */
  /** wrap=指の先の2節を巻き込む量。銃を下げて正面から見る時は、計算どおりだと指が銃から起きて見える */
  private reachWith(side: 'l' | 'r', actor: HandActor, rest: readonly number[], pole: THREE.Vector3, wrap: number): void {
    const upper = this.byName.get(`upper_arm_${side}`);
    const fore = this.byName.get(`forearm_${side}`);
    const hand = this.byName.get(`hand_${side}`);
    if (!upper || !fore || !hand || !actor.mesh.parent) return;
    actor.mesh.updateWorldMatrix(true, false);
    const rootInv = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const wrist = new THREE.Vector3().setFromMatrixPosition(actor.mesh.matrixWorld).applyMatrix4(rootInv);
    const shoulder = upper.p;
    const l1 = upper.restP.distanceTo(fore.restP);
    const l2 = fore.restP.distanceTo(hand.restP);
    const to = wrist.clone().sub(shoulder);
    const dist = THREE.MathUtils.clamp(to.length(), 0.05, (l1 + l2) * 0.995);
    const dir = to.normalize();
    const cos = (l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist);
    const along = l1 * THREE.MathUtils.clamp(cos, -1, 1);
    const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const bend = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
    const elbow = shoulder.clone().addScaledVector(dir, along).addScaledVector(bend, off);
    upper.own = this.aim(upper, fore, elbow.clone().sub(shoulder), bend);
    fore.own = this.aim(fore, hand, wrist.clone().sub(elbow), bend);
    hand.own = fore.own.clone();
    // 一人称の手の前腕を、兵士の前腕と同じ向きにする
    const local = elbow.applyMatrix4(this.root.matrixWorld);
    actor.mesh.parent.worldToLocal(local);
    for (let i = 0; i < KEY_SIZE; i += 1) actor.key[i] = rest[i]!;
    for (let finger = 0; finger < 4; finger += 1) {
      actor.key[7 + finger * 4 + 2]! += 0.5 * wrap;
      actor.key[7 + finger * 4 + 3]! += 0.45 * wrap;
    }
    actor.key[7 + POSE_SIZE] = local.x;
    actor.key[8 + POSE_SIZE] = local.y;
    actor.key[9 + POSE_SIZE] = local.z;
    actor.apply();
  }

  private aim(from: Joint, to: Joint, dir: THREE.Vector3, bend: THREE.Vector3): THREE.Quaternion {
    const a = to.restP.clone().sub(from.restP).normalize();
    const b = dir.normalize();
    // ねじれを決める軸。休めの姿勢では肘が後ろ、曲げた時は bend の側に来る
    const restBack = v(0, 0, -1);
    const ax = restBack.addScaledVector(a, -restBack.dot(a)).normalize();
    const bx = bend.clone().addScaledVector(b, -bend.dot(b)).normalize();
    const ma = new THREE.Matrix4().makeBasis(a, ax, new THREE.Vector3().crossVectors(a, ax));
    const mb = new THREE.Matrix4().makeBasis(b, bx, new THREE.Vector3().crossVectors(b, bx));
    return new THREE.Quaternion().setFromRotationMatrix(mb.multiply(ma.transpose()));
  }

  dispose(): void {
    this.gun?.dispose();
    this.gun = null;
    for (const hand of [this.hands.left, this.hands.right]) {
      hand.mesh.geometry.dispose();
      hand.dispose();
    }
    this.armor?.dispose();
    this.scarf.dispose();
    const seen = new Set<{ dispose(): void }>();
    this.model.traverse((o) => {
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      mesh.skeleton?.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        for (const value of Object.values(m)) if (value instanceof THREE.Texture) seen.add(value);
        seen.add(m);
      }
    });
    for (const d of seen) d.dispose();
    this.root.removeFromParent();
  }
}

