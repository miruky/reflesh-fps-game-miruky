import * as THREE from 'three';
import type { WeaponDef } from '../../game/weapons';
import {
  BONE_FINGERS, BONE_THUMB, createJointFrames, GUARD_POSE, handCapsules, makePose, measureSolids, solveGrip, solveJoints, THUMB,
  type GripSolids, type GripSpec, type HandPose, type HandSide,
} from './hand-model';
import type { HandKey } from './hand-rig';
import { ARROW_X, ARROW_Y, BOW_STRING_Z } from '../exotic-layout';

/**
 * 武器ごとの握り。銃の実物の形を測り、面に触れるまで指を曲げて決める。
 * 座標はすべて銃のローカル(-Z=銃口、+X=右、+Y=上、単位m)。
 */

export type ReloadStyle =
  | 'magazine' | 'pan' | 'shells' | 'cylinder' | 'box' | 'rocket'
  | 'musket' | 'staff' | 'bow' | 'tap' | 'none';

export interface WeaponHands {
  readonly right: HandKey;
  readonly left: HandKey;
  /** 長い刀に替わっている間の右手(クナイだけ) */
  readonly sword?: HandKey;
  readonly style: ReloadStyle;
  /** 弾倉(または装填する物)を掴む手と、その回転の中心。 */
  readonly load?: HandKey;
  readonly loadCenter?: THREE.Vector3;
  /** 挿し込む向き。弾倉はこの逆へ抜ける。 */
  readonly loadAxis?: THREE.Vector3;
  readonly loadTravel?: number;
  /** 空になった後に引く槓桿・スライド・ボルト。右手か左手のどちらで引くかも決める。 */
  readonly charge?: { readonly hand: 'left' | 'right'; readonly key: HandKey; readonly travel: number };
  /** 左手が前部握把(ポンプ)と一緒に動く。 */
  readonly leftOnForend: boolean;
  readonly trigger: boolean;
  /** 大きすぎて、持ち上げると正面をふさぐ銃。装填中も低く構えたままにする。 */
  readonly heavy?: boolean;
}

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const box3 = (x: number, y0: number, y1: number, z0: number, z1: number): THREE.Box3 =>
  new THREE.Box3(v(-x, y0, z0), v(x, y1, z1));

function solve(spec: GripSpec, solids: GripSolids, elbow: THREE.Vector3): HandKey {
  return { ...solveGrip(spec, solids), elbow };
}

/** 回転弾倉を左へ振り出す量。 */
export const CYLINDER_SWING = 0.056;

const RIGHT_ELBOW = v(0.2, -0.38, 0.52);
const LEFT_ELBOW = v(-0.34, -0.44, 0.16);
const TRIGGER: readonly [number, number, number] = [16, 34, 22];

function boundsOf(gun: THREE.Object3D, name: string): THREE.Box3 | null {
  const node = gun.getObjectByName(name);
  if (!node) return null;
  gun.updateWorldMatrix(true, true);
  const inverse = gun.matrixWorld.clone().invert();
  const out = new THREE.Box3();
  const one = new THREE.Box3();
  const m = new THREE.Matrix4();
  node.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.computeBoundingBox();
    if (child.geometry.boundingBox) out.union(one.copy(child.geometry.boundingBox).applyMatrix4(m.multiplyMatrices(inverse, child.matrixWorld)));
  });
  return out.isEmpty() ? null : out;
}

/** 前側の断面(z付近)の半幅と下端。二脚などの細い部品は数えない。 */
function section(solids: GripSolids, z: number, reach = 0.035): { half: number; bottom: number; top: number } | null {
  let half = 0;
  let bottom = 9;
  let top = -9;
  for (const b of solids.boxes) {
    if (b[5] < z - reach || b[4] > z + reach || b[1] - b[0] < 0.018) continue;
    half = Math.max(half, (b[1] - b[0]) / 2);
    bottom = Math.min(bottom, b[2]);
    top = Math.max(top, b[3]);
  }
  return half > 0 ? { half, bottom, top } : null;
}

/** 下から前を支える左手。掌は右上、親指は左側面に沿う。 */
function supportGrip(solids: GripSolids, z: number, elbow: THREE.Vector3 = LEFT_ELBOW): HandKey {
  const s = section(solids, z) ?? { half: 0.03, bottom: -0.03, top: 0.03 };
  const hx = s.half;
  const by = s.bottom;
  return solve({
    side: -1,
    wrist: v(-hx - 0.052, by - 0.03, z + 0.045),
    fingers: v(0.8, 0.2, -0.56),
    back: v(-0.5, -0.84, -0.2),
    thumb: [v(-hx - 0.016, by + 0.018, z - 0.004), v(-hx - 0.0125, by + 0.04, z - 0.036), v(-hx - 0.011, by + 0.049, z - 0.066)],
    spread: 0.7,
  }, solids, elbow);
}

/** 縦の握把を右手で握る。引き金がある武器は人差し指だけ前へ残す。 */
function pistolGrip(solids: GripSolids, c: THREE.Vector3, trigger: boolean, elbow = RIGHT_ELBOW): HandKey {
  return solve({
    side: 1,
    wrist: v(c.x + 0.062, c.y - 0.006, c.z + 0.08),
    fingers: v(-0.1, 0.06, -1),
    back: v(1, 0.05, 0.15),
    thumb: [v(c.x, c.y + 0.052, c.z + 0.072), v(c.x - 0.046, c.y + 0.05, c.z + 0.036), v(c.x - 0.046, c.y + 0.046, c.z + 0.002)],
    spread: trigger ? 0.6 : 0.4,
    ...(trigger ? { triggerCurl: TRIGGER } : {}),
  }, solids, elbow);
}

/** 前へ垂れた縦の握把を左手で握る。 */
function postGrip(solids: GripSolids, c: THREE.Vector3): HandKey {
  return solve({
    side: -1,
    wrist: v(c.x - 0.064, c.y - 0.014, c.z + 0.078),
    fingers: v(0.16, 0.1, -1),
    back: v(-1, -0.12, 0.1),
    thumb: [v(c.x - 0.018, c.y + 0.034, c.z + 0.052), v(c.x + 0.012, c.y + 0.036, c.z + 0.036), v(c.x + 0.032, c.y + 0.034, c.z + 0.012)],
    spread: 0.3,
  }, solids, LEFT_ELBOW);
}

/** 投げ物を構えた左手。銃を右下へ傾けた時に、画面の左下へ来る所に置く */
export const THROW_AT = v(-0.45, 0.03, -0.06);
export function throwGrip(): HandKey {
  const { x, y, z } = THROW_AT;
  const key = postGrip({ boxes: [[x - 0.027, x + 0.027, y - 0.045, y + 0.035, z - 0.027, z + 0.027]] }, THROW_AT);
  return { ...key, elbow: v(-0.57, -0.43, 0.25) };
}

/** 指先と甲の向きから手の回転を作る。 */
export function facing(side: HandSide, fingers: THREE.Vector3, back: THREE.Vector3): THREE.Quaternion {
  const f = fingers.clone().normalize();
  const n = back.clone().addScaledVector(f, -back.dot(f)).normalize();
  const t = side < 0 ? f.clone().cross(n) : n.clone().cross(f);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(t.multiplyScalar(-side), n, f.negate()));
}

/** 空いた左手の構え。拳を立て、甲を外へ向ける。 */
const guardLeft = (p: THREE.Vector3): HandKey => ({
  p, q: facing(-1, v(0.34, 0.62, -0.7), v(-0.78, 0.5, 0.1)), pose: GUARD_POSE, elbow: v(-0.34, -0.5, 0.3),
});

/** 前後に伸びる柄を右手で握る。刃物と杖で使う。 */
export function rodGrip(solids: GripSolids, z: number, elbow: THREE.Vector3): HandKey {
  const s = section(solids, z, 0.03) ?? { half: 0.014, bottom: -0.014, top: 0.014 };
  const y = (s.bottom + s.top) / 2;
  return solve({
    side: 1, wrist: v(s.half + 0.068, y - 0.058, z + 0.045), fingers: v(-0.84, 0.36, -0.4), back: v(0.36, -0.9, -0.1),
    thumb: [v(s.half + 0.02, y - 0.006, z - 0.012), v(s.half + 0.004, s.top + 0.012, z - 0.03), v(-0.016, s.top + 0.012, z - 0.042)], spread: 0.3,
  }, solids, elbow);
}

/** クナイの柄尻の輪の中心と、柄の範囲(クナイの座標)。tools/blender/gun_kit/exotics.py の kunai と同じ寸法 */
const KUNAI_RING_Z = -0.062;
const KUNAI_HANDLE: readonly [number, number, number] = [-0.088, -0.165, 0.0146];

/** 一人称の構えでの、刃と指先の向き。切っ先は画面の右下、柄尻の輪は左上、手のひらは下から相手側へ向く */
const KUNAI_BLADE = v(0.85, -0.5, -0.02);
const KUNAI_FINGERS = v(0.08, 0.74, -0.66);
const KUNAI_AT = v(0.02, -0.05, -0.12);

/** 一人称で持つクナイに、横の構えを覚えさせる。黒い刀に替わる時は、元の前向きへ戻す */
export function layKunai(kunai: THREE.Object3D): void {
  const blade = KUNAI_BLADE.clone().normalize();
  const fingers = KUNAI_FINGERS.clone().addScaledVector(blade, -KUNAI_FINGERS.dot(blade)).normalize();
  const back = blade.clone().cross(fingers);
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(fingers.negate(), back, blade.clone().negate()))
    .multiply(new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), -KUNAI_ROLL));
  const middle = (KUNAI_HANDLE[0] + KUNAI_HANDLE[1]) / 2;
  kunai.userData.holds = {
    sword: { p: kunai.position.clone(), q: kunai.quaternion.clone() },
    kunai: { p: KUNAI_AT.clone().addScaledVector(blade, middle), q },
  };
  holdKunai(kunai, false);
}

export function holdKunai(kunai: THREE.Object3D, sword: boolean): void {
  const holds = kunai.userData.holds as Record<'sword' | 'kunai', { p: THREE.Vector3; q: THREE.Quaternion }> | undefined;
  if (!holds) return;
  const { p, q } = sword ? holds.sword : holds.kunai;
  kunai.position.copy(p);
  kunai.quaternion.copy(q);
  kunai.updateWorldMatrix(false, true);
}

/** 曲げた人差し指の上へ、右手の親指をかぶせる。輪に通した指の先が、宙に浮いて見えないようにする */
function thumbOverIndex(pose: number[]): void {
  const frames = solveJoints(1, pose, createJointFrames());
  const at = (bone: number): THREE.Vector3 => frames.positions[bone]!;
  // 手の座標で、親指の側は -X、手のひらは -Y、指先は -Z
  const target = at(BONE_FINGERS + 1).clone().lerp(at(BONE_FINGERS + 2), 0.55).add(v(-0.012, -0.013, -0.004));
  const from = at(BONE_THUMB + 1);
  const [, a, b] = THUMB.lengths as readonly [number, number, number];
  const to = target.sub(from);
  const d = THREE.MathUtils.clamp(to.length(), Math.abs(a - b) + 0.001, (a + b) * 0.995);
  const dir = to.normalize();
  const along = (a * a + d * d - b * b) / (2 * d);
  const out = v(-1, -0.5, 0);
  out.addScaledVector(dir, -out.dot(dir)).normalize();
  const knee = dir.clone().multiplyScalar(along).addScaledVector(out, Math.sqrt(Math.max(0, a * a - along * along)));
  const tip = dir.multiplyScalar(d).sub(knee);
  [knee, tip].forEach((p, j) => {
    p.normalize();
    const o = 16 + (j + 1) * 3;
    pose[o] = -p.z;
    pose[o + 1] = -p.x;
    pose[o + 2] = p.y;
  });
}

/** 柄を軸にした手の傾き。真下へ向けた手のひらでは、右下から来る前腕に対して手首が横へ折れる */
const KUNAI_ROLL = THREE.MathUtils.degToRad(-38);

/** 人差し指を輪に通し、残りの指で柄を巻く。手のひらは下、刃は小指の側から相手へ伸びる。 */
function kunaiGrip(kunai: THREE.Object3D): HandKey {
  const [near, far, r] = KUNAI_HANDLE;
  const key = solve({
    side: 1, wrist: v(0.112, 0.03, KUNAI_RING_Z - 0.05), fingers: v(-1, 0, 0.16), back: v(0.06, 1, 0),
    thumb: [v(0.05, -0.008, -0.088), v(0.026, -0.02, -0.07), v(0.0, -0.026, -0.078)], spread: 0.35, triggerCurl: [0, 0, 0],
  }, { boxes: [], capsules: [{ a: v(0, 0, near), b: v(0, 0, far), r }] }, v(0, 0, 0));
  const pose = [...key.pose];
  [0.12, 64, 100, 60].forEach((x, i) => { pose[i] = i === 0 ? x : THREE.MathUtils.degToRad(x); });
  thumbOverIndex(pose);
  const roll = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), KUNAI_ROLL);
  key.p.applyQuaternion(roll);
  key.q.premultiply(roll);
  // 前腕は手首からまっすぐ続ける
  const elbow = v(0.8, 0, -0.06).applyQuaternion(roll).multiplyScalar(0.36).add(key.p);
  kunai.updateMatrix();
  return { p: key.p.applyMatrix4(kunai.matrix), q: key.q.premultiply(kunai.quaternion), pose, elbow: elbow.applyMatrix4(kunai.matrix) };
}

/** 刀印。人差し指と中指を立て、薬指と小指を親指で押さえる */
export const SEAL_POSE: HandPose = makePose(
  [[4, 6, 4], [5, 8, 5], [82, 98, 54], [84, 98, 54]],
  [[0.72, 0.34, -0.6], [0.66, -0.42, -0.62], [0.42, -0.78, -0.46]],
  0.15,
);

export function resolveWeaponHands(def: WeaponDef, gun: THREE.Object3D, shape: string): WeaponHands {
  const magazine = gun.getObjectByName('vm:magazine');
  const forend = gun.getObjectByName('vm:forend');
  const magazineBounds = boundsOf(gun, 'vm:magazine');
  const pistol = shape === 'pistol' || shape === 'machine-pistol' || shape === 'revolver';

  // ── 銃ではない武器 ──
  if (shape === 'fists') {
    const kunai = gun.getObjectByName('vm:kunai');
    const right = kunai ? kunaiGrip(kunai) : null;
    if (kunai) holdKunai(kunai, true);
    const solids = measureSolids(gun, box3(0.05, -0.16, 0.06, -0.17, 0.02), { cell: 0.006, ...(kunai ? { only: kunai } : {}) });
    const sword = rodGrip(solids, -0.122, v(0.26, -0.46, 0.36));
    if (kunai) holdKunai(kunai, false);
    return {
      right: right ?? sword, sword,
      left: { p: v(0, 0, 0), q: facing(-1, v(0.2, 0.9, -0.4), v(-0.86, 0.1, 0.5)), pose: SEAL_POSE, elbow: v(-0.3, -0.56, 0.16) }, style: 'none', leftOnForend: false, trigger: false,
    };
  }
  if (shape === 'war-fan') {
    const solids = measureSolids(gun, box3(0.03, -0.13, -0.01, 0.02, 0.06), { cell: 0.006 });
    return {
      right: pistolGrip(solids, v(0, -0.064, 0.03), false, v(0.24, -0.42, 0.46)),
      left: guardLeft(v(-0.19, -0.13, -0.04)), style: 'tap', leftOnForend: false, trigger: false,
    };
  }
  if (shape === 'shuriken-hand' && magazine && magazineBounds) {
    const grip = measureSolids(gun, box3(0.07, -0.17, -0.03, 0.02, 0.14), { cell: 0.006, skip: [magazine] });
    const c = magazineBounds.getCenter(v(0, 0, 0));
    const hx = (magazineBounds.max.x - magazineBounds.min.x) / 2;
    const load = solve({
      side: -1, wrist: v(-hx - 0.05, c.y - 0.008, c.z + 0.07), fingers: v(0.3, 0.06, -1), back: v(-1, -0.14, 0.16),
      thumb: [v(-hx - 0.012, c.y + 0.03, c.z + 0.04), v(-hx + 0.006, c.y + 0.036, c.z + 0.044), v(-hx + 0.03, c.y + 0.034, c.z + 0.046)], spread: 0.3,
    }, measureSolids(gun, magazineBounds.clone().expandByScalar(0.004), { only: magazine, cell: 0.008 }), v(-0.3, -0.42, 0.2));
    return {
      right: pistolGrip(grip, v(0, -0.1, 0.086), true), left: load, style: 'magazine', leftOnForend: false, trigger: true,
      load, loadCenter: c, loadAxis: v(0, 1, 0), loadTravel: magazineBounds.max.y - magazineBounds.min.y,
    };
  }
  if (shape === 'shuriken-hand') {
    return {
      right: {
        p: v(0.004, -0.083, 0.075), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.05, 0.02, 0)),
        pose: GUARD_POSE, elbow: v(0.1, -0.22, 0.55),
      },
      left: guardLeft(v(-0.19, -0.13, -0.04)), style: 'tap', leftOnForend: false, trigger: false,
    };
  }
  if (shape === 'bow-japanese') {
    const solids = measureSolids(gun, box3(0.03, -0.06, 0.06, -0.16, -0.09), { cell: 0.006, skip: [gun.getObjectByName('vm:arrowShaft')] });
    const string = BOW_STRING_Z;
    const at = (x: number, y: number, z: number): THREE.Vector3 => v(ARROW_X + x, ARROW_Y + y, z);
    const left = solve({
      side: -1, wrist: v(-0.058, -0.022, -0.03), fingers: v(0.2, 0.05, -1), back: v(-1, -0.1, 0.1),
      thumb: [v(-0.01, 0.034, -0.065), v(0.024, 0.03, -0.095), v(0.03, 0.022, -0.125)], spread: 0.3,
    }, solids, v(-0.3, -0.34, 0.42));
    const right = solve({
      side: 1, wrist: at(0.045, -0.032, string + 0.085), fingers: v(-0.35, 0.12, -1), back: v(0.75, 0.62, 0.05),
      thumb: [at(0.01, -0.03, string + 0.04), at(0, -0.024, string + 0.02), at(-0.008, -0.018, string + 0.002)], push: false, spread: 0.2,
      maxCurl: [34, 66, 40],
    }, { boxes: [[ARROW_X - 0.004, ARROW_X + 0.004, -0.2, 0.2, string - 0.004, string + 0.004], [ARROW_X - 0.007, ARROW_X + 0.007, ARROW_Y - 0.017, ARROW_Y - 0.003, -0.4, string]] }, v(0.3, -0.18, 0.6));
    return { right, left, style: 'bow', leftOnForend: false, trigger: false };
  }
  if (shape === 'lightning-staff') {
    const solids = measureSolids(gun, box3(0.05, -0.06, 0.08, -0.5, 0.35), { cell: 0.008 });
    const left = supportGrip(solids, -0.2);
    const right = rodGrip(solids, 0.1, v(0.22, -0.36, 0.5));
    return { right, left, style: 'staff', leftOnForend: false, trigger: false };
  }
  if (shape === 'musket') {
    const solids = measureSolids(gun, box3(0.07, -0.12, 0.09, -0.5, 0.3));
    const s = section(solids, 0.13, 0.02) ?? { half: 0.024, bottom: -0.058, top: 0.018 };
    const right = solve({
      // 親指は上へ回さず右へ添える。上を越えると、狙う時に目当てが隠れる
      side: 1, wrist: v(s.half + 0.07, s.bottom + 0.008, 0.166), fingers: v(-0.8, 0.14, -0.58), back: v(0.62, -0.74, -0.26),
      thumb: [v(s.half + 0.026, s.top - 0.016, 0.136), v(s.half + 0.012, s.top - 0.006, 0.112), v(s.half + 0.006, s.top - 0.002, 0.086)], spread: 0.25,
    }, solids, v(0.26, -0.34, 0.56));
    const muzzle = boundsOf(gun, 'vm:muzzleEnd')?.min.z ?? frontOf(solids);
    return {
      right, left: supportGrip(solids, -0.2), style: 'musket', leftOnForend: false, trigger: true,
      load: rodHold(v(0, 0.012, muzzle - 0.2)), loadCenter: v(0, 0.012, muzzle - 0.02),
      loadAxis: v(0, 0, 1), loadTravel: 0.13,
    };
  }

  if (shape === 'minigun') {
    const k = def.bodyScale ?? 1.6;
    const solids = measureSolids(gun, box3(0.16, -0.36, 0.14, -0.5, 0.34), { skip: [gun.getObjectByName('vm:barrel')] });
    return {
      right: pistolGrip(solids, v(0.012 * k, -0.126 * k, 0.14 * k), true, v(0.26, -0.5, 0.7)),
      left: supportGrip(solids, -0.155 * k, v(-0.5, -0.5, 0.08)),
      style: 'box', leftOnForend: false, trigger: true, heavy: true, ...looseLoad(gun, 'box'),
    };
  }

  // ── 銃 ──
  const gripRegion = measureSolids(gun, box3(0.07, -0.21, -0.02, 0.02, 0.16), pistol ? { cell: 0.008 } : { cell: 0.008, skip: [magazine] });
  const right = pistolGrip(gripRegion, v(0, -0.112, 0.092), true);
  const style: ReloadStyle = shape === 'revolver' ? 'cylinder'
    : shape === 'launcher' ? 'rocket'
      : !magazineBounds ? (forend ? 'shells' : 'box')
        : magazineBounds.min.y > 0.02 ? 'pan' : 'magazine';

  let left: HandKey;
  if (pistol) {
    const capsules = handCapsules(1, right);
    left = solve({
      side: -1, wrist: v(-0.078, -0.152, 0.15), fingers: v(0.16, 0.3, -1), back: v(-1, -0.2, 0),
      thumb: [v(-0.066, -0.078, 0.098), v(-0.058, -0.05, 0.066), v(-0.05, -0.038, 0.034)], spread: 0.5,
    }, { boxes: gripRegion.boxes, capsules }, v(-0.3, -0.42, 0.36));
  } else {
    const region = measureSolids(gun, box3(0.1, -0.13, 0.05, -0.42, 0.04), { skip: [magazine, gun.getObjectByName('vm:barrel')] });
    const post = postCenter(def, gun);
    left = post ? postGrip(region, post) : supportGrip(region, supportZ(def, shape, region, magazineBounds, forend ? boundsOf(gun, 'vm:forend') : null));
  }

  const charge = resolveCharge(gun, def);
  const base = { right, left, style, charge, leftOnForend: !!forend, trigger: true };
  if (!magazineBounds || !magazine) return { ...base, ...looseLoad(gun, style) };

  const c = magazineBounds.getCenter(new THREE.Vector3());
  const hx = (magazineBounds.max.x - magazineBounds.min.x) / 2;
  const solids = measureSolids(gun, magazineBounds.clone().expandByScalar(0.004), { only: magazine, cell: 0.008 });
  const bottom = magazineBounds.min.y;
  const mz = c.z;
  if (style === 'pan') {
    const top = magazineBounds.max.y;
    const load = solve({
      side: -1, wrist: v(-hx - 0.06, top - 0.02, mz + 0.07), fingers: v(0.62, 0.34, -0.7), back: v(-0.6, 0.78, 0.1),
      thumb: [v(-hx - 0.02, top - 0.03, mz + 0.03), v(-hx - 0.002, top - 0.042, mz + 0.006), v(-hx + 0.02, top - 0.043, mz - 0.012)], spread: 1,
    }, solids, v(-0.46, -0.5, 0.16));
    return { ...base, load, loadCenter: c, loadAxis: v(0, -1, 0), loadTravel: 0.07 };
  }
  if (pistol) {
    const load = solve({
      side: -1, wrist: v(-0.052, bottom - 0.05, mz + 0.088), fingers: v(0.18, 0.42, -0.9), back: v(-0.86, -0.5, -0.06),
      thumb: [v(-hx - 0.014, bottom + 0.006, mz + 0.05), v(-hx - 0.013, bottom + 0.034, mz + 0.026), v(-hx - 0.011, bottom + 0.056, mz + 0.004)], spread: 0.5,
    }, solids, v(-0.24, -0.5, mz + 0.28));
    return { ...base, load, loadCenter: c, loadAxis: v(0, 0.955, -0.296), loadTravel: 0.14 };
  }
  const load = solve({
    side: -1, wrist: v(-hx - 0.034, bottom + 0.031, mz + 0.088), fingers: v(-0.14, 0.34, -1), back: v(-1, 0.08, 0.22),
    thumb: [v(-hx - 0.022, bottom + 0.091, mz + 0.04), v(-hx - 0.013, bottom + 0.123, mz + 0.022), v(-hx - 0.01, bottom + 0.147, mz + 0.002)], spread: 0.6,
  }, solids, v(-0.28, -0.48, mz + 0.3));
  return { ...base, load, loadCenter: c, loadAxis: v(0, 1, 0), loadTravel: magazineBounds.max.y - bottom };
}

/** 着脱式の縦・斜めグリップの中心。固定の握把を持つ銃には付かない。 */
function postCenter(def: WeaponDef, gun: THREE.Object3D): THREE.Vector3 | null {
  const at = gun.userData.foregripPost as THREE.Vector3 | undefined;
  return at && (def.attachmentIds ?? []).some((id) => id === 'vertical' || id === 'angled') ? at : null;
}

const frontOf = (solids: GripSolids): number =>
  solids.boxes.reduce((z, b) => (b[1] - b[0] >= 0.012 && b[3] > -0.03 ? Math.min(z, b[4]) : z), 9);

/** 細い棒(槊杖)を左手で握り込む。棒は掌を斜めに通る。 */
function rodHold(c: THREE.Vector3): HandKey {
  return solve({
    side: -1, wrist: v(c.x - 0.072, c.y - 0.05, c.z + 0.05), fingers: v(0.84, 0.36, -0.4), back: v(-0.36, -0.9, -0.1),
    thumb: [v(c.x - 0.024, c.y + 0.002, c.z - 0.012), v(c.x - 0.006, c.y + 0.02, c.z - 0.028), v(c.x + 0.014, c.y + 0.018, c.z - 0.036)], spread: 0.2,
  }, { boxes: [[c.x - 0.009, c.x + 0.009, c.y - 0.009, c.y + 0.009, c.z - 0.12, c.z + 0.12]] }, v(-0.3, -0.5, c.z + 0.36));
}

/** 前後に長い小物を、親指と指先でつまむ。 */
function pinch(c: THREE.Vector3, radius: number, half: number): HandKey {
  return solve({
    side: -1, wrist: v(c.x - 0.082, c.y - 0.052, c.z + 0.084), fingers: v(0.42, 0.4, -0.82), back: v(-0.62, -0.68, -0.34), push: false,
    thumb: [v(c.x - 0.042, c.y + 0.004, c.z + 0.04), v(c.x - 0.022, c.y + 0.02, c.z + 0.018), v(c.x - 0.006, c.y + 0.018, c.z - 0.004)],
    spread: 0.35, maxCurl: [64, 78, 46],
  }, { boxes: [[c.x - radius, c.x + radius, c.y - radius, c.y + radius, c.z - half, c.z + half]] }, v(-0.34, -0.46, c.z + 0.34));
}

/** 着脱弾倉を持たない銃が、手で運んでくる物の持ち方。 */
function looseLoad(gun: THREE.Object3D, style: ReloadStyle): Pick<WeaponHands, 'load' | 'loadCenter' | 'loadAxis' | 'loadTravel'> {
  if (style === 'shells') {
    const solids = measureSolids(gun, box3(0.06, -0.14, 0.05, -0.12, 0.04));
    const c = v(0, (section(solids, -0.02)?.bottom ?? -0.06) - 0.008, -0.02);
    return { load: pinch(c.clone().add(v(0, 0, 0.018)), 0.0115, 0.032), loadCenter: c, loadAxis: v(0, 0.4, -0.9), loadTravel: 0.06 };
  }
  if (style === 'cylinder') {
    const b = boundsOf(gun, 'vm:cylinder') ?? box3(0.04, -0.034, 0.046, 0.005, 0.075);
    const c = b.getCenter(new THREE.Vector3()).add(v(-CYLINDER_SWING, -0.014, 0));
    return { load: pinch(c.clone().add(v(0, 0, 0.066)), 0.019, 0.02), loadCenter: c, loadAxis: v(0, 0, -1), loadTravel: 0.08 };
  }
  const solids = measureSolids(gun, box3(0.2, -0.3, 0.12, -0.6, 0.3));
  if (style === 'rocket') {
    const front = frontOf(solids);
    const c = v(0, 0.02, front - 0.06);
    return { load: pinch(c, 0.03, 0.12), loadCenter: c, loadAxis: v(0, 0, 1), loadTravel: 0.16 };
  }
  // 弾箱: 機関部の下に付いている箱と同じ場所へ押し込む
  let low: readonly number[] | null = null;
  for (const b of solids.boxes) {
    if (b[5] < -0.14 || b[4] > 0.05 || b[1] - b[0] < 0.05) continue;
    if (!low || b[2] < low[2]!) low = b;
  }
  const c = v(0, (low ? low[2]! : -0.16) + 0.045, low ? (low[4]! + low[5]!) / 2 : -0.03);
  const load = solve({
    side: -1, wrist: v(-0.098, c.y - 0.03, c.z + 0.085), fingers: v(0.1, 0.1, -1), back: v(-0.92, -0.4, 0.1),
    thumb: [v(-0.066, c.y + 0.034, c.z + 0.04), v(-0.06, c.y + 0.052, c.z + 0.012), v(-0.056, c.y + 0.058, c.z - 0.018)], spread: 0.9,
  }, { boxes: [[-0.05, 0.05, c.y - 0.045, c.y + 0.045, c.z - 0.05, c.z + 0.05]] }, v(-0.32, -0.5, c.z + 0.32));
  return { load, loadCenter: c, loadAxis: v(0, 1, 0), loadTravel: 0.12 };
}

/** 左手を添える前後位置。弾倉や受け箱に当たらず、銃口からも出ない所を選ぶ。 */
function supportZ(def: WeaponDef, shape: string, solids: GripSolids, magazine: THREE.Box3 | null, forend: THREE.Box3 | null): number {
  if (forend) return (forend.min.z + forend.max.z) / 2 + 0.005;
  let front = 9;
  for (const b of solids.boxes) if (b[1] - b[0] >= 0.03 && b[3] > -0.03) front = Math.min(front, b[4]);
  const back = magazine && magazine.min.y < 0 && magazine.min.z < 0.05 ? magazine.min.z - 0.075 : -0.13;
  const scale = def.bodyScale ?? 1;
  const wanted = Math.min(back, -0.15 - (scale - 1) * 0.1);
  return Math.max(wanted, front + 0.05, shape === 'minigun' ? -0.4 : -0.3);
}

function resolveCharge(gun: THREE.Object3D, def: WeaponDef): WeaponHands['charge'] {
  const region = (c: THREE.Vector3): GripSolids =>
    measureSolids(gun, new THREE.Box3(v(c.x - 0.09, c.y - 0.08, c.z - 0.08), v(c.x + 0.05, c.y + 0.05, c.z + 0.08)), { cell: 0.008 });
  // 遊底ごと動く槓桿は、掴む所だけを別に持っている
  const grab = (gun.getObjectByName('vm:bolt') ?? gun.getObjectByName('vm:charging'))?.userData.grab as THREE.Box3 | undefined;
  const bolt = grab ?? boundsOf(gun, 'vm:bolt') ?? boundsOf(gun, 'vm:charging');
  if (bolt && bolt.min.x > 0.02) {
    // 右側面の槓桿は、握把を離した右手で引く
    const c = bolt.getCenter(new THREE.Vector3());
    const key = solve({
      side: 1, wrist: v(c.x + 0.07, c.y - 0.03, c.z + 0.075), fingers: v(-0.42, 0.1, -0.9), back: v(0.72, 0.62, 0.1), push: false,
      thumb: [v(c.x + 0.018, c.y - 0.022, c.z + 0.034), v(c.x + 0.008, c.y - 0.02, c.z + 0.02), v(c.x + 0.002, c.y - 0.014, c.z + 0.008)],
      spread: 0.4, maxCurl: [62, 80, 50],
    }, { boxes: [[bolt.min.x, bolt.max.x, bolt.min.y, bolt.max.y, bolt.min.z, bolt.max.z]] }, v(0.26, -0.3, 0.52));
    return { hand: 'right', key, travel: gun.getObjectByName('vm:bolt') ? 0.06 : 0.045 };
  }
  const slide = boundsOf(gun, 'vm:slide');
  const top = slide ?? bolt;
  if (!top || def.scope === true) return undefined;
  const c = slide ? v(0, slide.max.y, slide.max.z - 0.045) : v(0, top.max.y, top.max.z - 0.02);
  const hx = (top.max.x - top.min.x) / 2;
  const key = solve({
    side: -1, wrist: v(-hx - 0.052, c.y - 0.012, c.z + 0.05), fingers: v(0.68, 0.5, -0.54), back: v(-0.62, 0.74, 0.16),
    thumb: [v(-hx - 0.016, c.y - 0.016, c.z + 0.012), v(-hx - 0.013, c.y - 0.022, c.z - 0.01), v(-hx - 0.011, c.y - 0.028, c.z - 0.03)],
    spread: 0.5,
  }, region(c), v(-0.44, -0.56, 0.18));
  return { hand: 'left', key, travel: slide ? 0.035 : 0.045 };
}

