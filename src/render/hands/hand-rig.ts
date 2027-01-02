import * as THREE from 'three';
import {
  BONE_COUNT, BONE_FOREARM, POSE_SIZE, createJointFrames, solveJoints,
  type HandPlacement, type HandPose, type HandSide,
} from './hand-model';
import { getHandGeometry, getHandMaterial } from './hand-mesh';

/** 手1つ分の置き方。肘は前腕の向きを決めるためだけに使う。 */
export interface HandKey extends HandPlacement {
  readonly elbow: THREE.Vector3;
}

/** 補間用に1列へ並べた置き方: 位置3、向き4、指25、肘3。 */
export const KEY_SIZE = 7 + POSE_SIZE + 3;

export function packKey(key: HandKey, out: number[] = []): number[] {
  out[0] = key.p.x; out[1] = key.p.y; out[2] = key.p.z;
  out[3] = key.q.x; out[4] = key.q.y; out[5] = key.q.z; out[6] = key.q.w;
  for (let i = 0; i < POSE_SIZE; i += 1) out[7 + i] = key.pose[i]!;
  out[7 + POSE_SIZE] = key.elbow.x;
  out[8 + POSE_SIZE] = key.elbow.y;
  out[9 + POSE_SIZE] = key.elbow.z;
  return out;
}

const MAX_WRIST_BEND = (68 * Math.PI) / 180;
const BACKWARD = new THREE.Vector3(0, 0, 1);

/** 画面に出す手1つ。皮1枚のSkinnedMeshで、片手1ドローコール。 */
export class HandActor {
  readonly mesh: THREE.SkinnedMesh;
  readonly key: number[] = new Array<number>(KEY_SIZE).fill(0);
  private readonly bones: THREE.Bone[] = [];
  private readonly joints = createJointFrames();
  private readonly _pose: number[] = new Array<number>(POSE_SIZE).fill(0);
  private readonly _dir = new THREE.Vector3();
  private readonly _axis = new THREE.Vector3();
  private readonly _inverse = new THREE.Quaternion();

  constructor(readonly side: HandSide) {
    const { geometry, inverses } = getHandGeometry(side);
    this.mesh = new THREE.SkinnedMesh(geometry, getHandMaterial());
    this.mesh.name = side < 0 ? 'vm:leftHand' : 'vm:rightHand';
    this.mesh.frustumCulled = false; // 常にカメラの前にあり、骨付きの境界計算は毎フレームの無駄になる
    for (let i = 0; i < BONE_COUNT; i += 1) {
      const bone = new THREE.Bone();
      this.bones.push(bone);
      this.mesh.add(bone);
    }
    this.mesh.bind(new THREE.Skeleton(this.bones, [...inverses].map((m) => m.clone())), new THREE.Matrix4());
  }

  /** key の内容を骨へ反映する。triggerPull は引き金の指だけを絞る量(0..1)。 */
  apply(triggerPull = 0): void {
    const k = this.key;
    const { mesh } = this;
    mesh.position.set(k[0]!, k[1]!, k[2]!);
    mesh.quaternion.set(k[3]!, k[4]!, k[5]!, k[6]!).normalize();
    for (let i = 0; i < POSE_SIZE; i += 1) this._pose[i] = k[7 + i]!;
    if (triggerPull > 0) {
      this._pose[2]! += triggerPull * 0.2;
      this._pose[3]! += triggerPull * 0.16;
    }
    solveJoints(this.side, this._pose, this.joints);
    for (let i = 1; i < BONE_COUNT; i += 1) {
      this.bones[i]!.position.copy(this.joints.positions[i]!);
      this.bones[i]!.quaternion.copy(this.joints.rotations[i]!);
    }
    const o = 7 + POSE_SIZE;
    this._dir.set(k[o]!, k[o + 1]!, k[o + 2]!).sub(mesh.position)
      .applyQuaternion(this._inverse.copy(mesh.quaternion).invert()).normalize();
    // 手首の可動域を超える向きは、前腕の側を戻して皮の潰れを防ぐ
    const angle = Math.min(MAX_WRIST_BEND, this._dir.angleTo(BACKWARD));
    this._axis.crossVectors(BACKWARD, this._dir);
    const forearm = this.bones[BONE_FOREARM]!;
    if (this._axis.lengthSq() < 1e-10) forearm.quaternion.identity();
    else forearm.quaternion.setFromAxisAngle(this._axis.normalize(), angle);
    forearm.position.set(0, 0, 0);
  }

  setKey(key: HandKey): void {
    packKey(key, this.key);
  }

  /** 手首から肘の側へ length 進んだ所(手の親の座標)。腕にまとわせる演出に使う。 */
  forearmEnd(length: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(0, 0, length).applyQuaternion(this.bones[BONE_FOREARM]!.quaternion).applyQuaternion(this.mesh.quaternion).add(this.mesh.position);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.skeleton.dispose();
  }
}

// ── 手の軌道 ────────────────────────────────────────────────────────────

export interface TrackKey {
  readonly t: number;
  readonly values: readonly number[];
  /** 止まらずに通り過ぎる点。偽なら速度0で止まる(掴む・挿す・戻る)。 */
  readonly flow?: boolean;
}

/** 3次エルミート補間。通過点で止まらず、接触点では必ず静止する。 */
export function sampleTrack(keys: readonly TrackKey[], t: number, out: number[]): number[] {
  const last = keys.length - 1;
  if (t <= keys[0]!.t) return copy(keys[0]!.values, out);
  if (t >= keys[last]!.t) return copy(keys[last]!.values, out);
  let i = 0;
  while (t > keys[i + 1]!.t) i += 1;
  const a = keys[i]!;
  const b = keys[i + 1]!;
  const h = b.t - a.t;
  const u = (t - a.t) / h;
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  for (let k = 0; k < a.values.length; k += 1) {
    const ma = a.flow ? slope(keys, i, k) : 0;
    const mb = b.flow ? slope(keys, i + 1, k) : 0;
    out[k] = h00 * a.values[k]! + h10 * h * ma + h01 * b.values[k]! + h11 * h * mb;
  }
  return out;
}

// 前後の傾きの調和平均(単調補間)。行き過ぎて銃へめり込むのを防ぐ
function slope(keys: readonly TrackKey[], i: number, k: number): number {
  const p = keys[i - 1];
  const c = keys[i]!;
  const n = keys[i + 1];
  if (!p || !n) return 0;
  const d0 = (c.values[k]! - p.values[k]!) / (c.t - p.t);
  const d1 = (n.values[k]! - c.values[k]!) / (n.t - c.t);
  return d0 * d1 <= 0 ? 0 : (2 * d0 * d1) / (d0 + d1);
}

function copy(from: readonly number[], out: number[]): number[] {
  for (let i = 0; i < from.length; i += 1) out[i] = from[i]!;
  return out;
}

/** 手の軌道を作る。向きの四元数は隣の点と符号をそろえ、遠回りの回転を防ぐ。 */
export function handTrack(keys: readonly { t: number; key: HandKey; flow?: boolean }[]): TrackKey[] {
  const out: TrackKey[] = [];
  for (const { t, key, flow } of keys) {
    const values = packKey(key);
    const previous = out[out.length - 1]?.values;
    if (previous) {
      let dot = 0;
      for (let i = 3; i < 7; i += 1) dot += previous[i]! * values[i]!;
      if (dot < 0) for (let i = 3; i < 7; i += 1) values[i] = -values[i]!;
    }
    out.push({ t, values, flow: flow === true });
  }
  return out;
}

/** 2つの置き方の中間。通過点を作るのに使う。 */
export function blendKey(a: HandKey, b: HandKey, t: number, pose: HandPose, offset: readonly [number, number, number] = [0, 0, 0]): HandKey {
  return {
    p: a.p.clone().lerp(b.p, t).add(new THREE.Vector3(...offset)),
    q: a.q.clone().slerp(b.q, t),
    pose,
    elbow: a.elbow.clone().lerp(b.elbow, t),
  };
}

/** center を支点に回してから動かした置き方。掴んだ物と一緒に動く手の位置を作る。 */
export function movedKey(key: HandKey, center: THREE.Vector3, move: readonly [number, number, number], turn: readonly [number, number, number] = [0, 0, 0], elbow?: THREE.Vector3): HandKey {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...turn));
  const d = new THREE.Vector3(...move);
  return {
    p: key.p.clone().sub(center).applyQuaternion(q).add(center).add(d),
    q: q.clone().multiply(key.q),
    pose: key.pose,
    elbow: elbow ?? key.elbow.clone().addScaledVector(d, 0.55),
  };
}
