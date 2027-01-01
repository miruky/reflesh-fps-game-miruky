import * as THREE from 'three';

/**
 * 一人称の手の骨格と、握りを解く計算。描画には触れない純粋な幾何だけを置く。
 *
 * 手のローカル座標は左右共通の意味を持つ: 原点=手首、-Z=指先の方向、+Y=手の甲。
 * 親指は左手で+X、右手で-X側に付く。姿勢は「関節の角度」で持つので、握る・開く・
 * 添えるの間をそのまま補間でき、リロード中も指が動く。
 */

export type HandSide = -1 | 1; // -1=左手、1=右手

/** 実寸の手に対する倍率。視野78度の画面で指が読める大きさに合わせてある。 */
export const HAND_SCALE = 1.14;

export const BONE_FOREARM = 0;
export const BONE_PALM = 1;
export const BONE_FINGERS = 2; // 人差し指→小指の順に3本ずつ
export const BONE_THUMB = 14;
export const BONE_COUNT = 17;

const DEG = Math.PI / 180;
const S = HAND_SCALE;

export interface FingerShape {
  /** MCP関節の位置(指先方向, 親指側, 甲側) */
  readonly root: readonly [number, number, number];
  readonly lengths: readonly [number, number, number];
  readonly radii: readonly [number, number, number, number];
  readonly splay: number;
}

const finger = (
  f: number, t: number, n: number,
  lengths: [number, number, number], radii: [number, number, number, number], splay: number,
): FingerShape => ({
  root: [f * S, t * S, n * S],
  lengths: [lengths[0] * S, lengths[1] * S, lengths[2] * S],
  radii: [radii[0] * S, radii[1] * S, radii[2] * S, radii[3] * S],
  splay,
});

export const FINGERS: readonly FingerShape[] = [
  finger(0.088, 0.029, 0, [0.044, 0.027, 0.021], [0.0098, 0.0089, 0.0081, 0.007], 0.1),
  finger(0.091, 0.0095, 0.0035, [0.049, 0.031, 0.022], [0.0101, 0.0092, 0.0083, 0.0071], 0.02),
  finger(0.085, -0.0095, 0.0015, [0.045, 0.029, 0.021], [0.0096, 0.0087, 0.0079, 0.0068], -0.05),
  finger(0.076, -0.027, -0.0035, [0.036, 0.022, 0.019], [0.0086, 0.0077, 0.007, 0.0061], -0.13),
];

export const THUMB = {
  root: [0.018 * S, 0.019 * S, -0.007 * S] as const,
  lengths: [0.047 * S, 0.034 * S, 0.027 * S] as const,
  radii: [0.015 * S, 0.0124 * S, 0.0112 * S, 0.009 * S] as const,
};

/**
 * 姿勢の並び: 4指×[開き, MCP, PIP, DIP](ラジアン、曲げが正) の16個、
 * 続いて親指3節の向き(指先方向, 親指側, 甲側)の9個。
 */
export type HandPose = readonly number[];
export const POSE_SIZE = 25;

export interface HandPlacement {
  readonly p: THREE.Vector3;
  readonly q: THREE.Quaternion;
  readonly pose: HandPose;
}

export function makePose(
  curls: readonly (readonly [number, number, number])[],
  thumb: readonly (readonly [number, number, number])[],
  spread = 1,
): number[] {
  const out: number[] = [];
  FINGERS.forEach((shape, i) => {
    const c = curls[Math.min(i, curls.length - 1)]!;
    out.push(shape.splay * spread, c[0] * DEG, c[1] * DEG, c[2] * DEG);
  });
  for (const d of thumb) {
    const l = Math.hypot(d[0], d[1], d[2]);
    out.push(d[0] / l, d[1] / l, d[2] / l);
  }
  return out;
}

/** メッシュを作る基準姿勢。開きと握りの中間に置き、どちらへ曲げても皮が潰れにくくする。 */
export const BIND_POSE: HandPose = makePose(
  [[30, 42, 22]],
  [[0.72, 0.62, -0.3], [0.88, 0.36, -0.3], [0.95, 0.14, -0.28]],
);

/** 銃から離して運ぶ時の、力の抜けた手。 */
export const OPEN_POSE: HandPose = makePose(
  [[8, 20, 12], [12, 24, 14], [16, 28, 16], [20, 30, 18]],
  [[0.66, 0.7, -0.26], [0.84, 0.48, -0.24], [0.93, 0.28, -0.22]],
);

/** 空いた手の構え。軽く握る。 */
export const GUARD_POSE: HandPose = makePose(
  [[62, 84, 48], [66, 88, 50], [70, 90, 50], [74, 90, 48]],
  [[0.74, 0.5, -0.44], [0.8, -0.12, -0.58], [0.66, -0.56, -0.5]],
  0.5,
);

export function lerpPose(out: number[], a: HandPose, b: HandPose, t: number): number[] {
  for (let i = 0; i < POSE_SIZE; i += 1) out[i] = a[i]! + (b[i]! - a[i]!) * t;
  return out;
}

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const FORWARD = new THREE.Vector3(0, 0, -1);

export interface JointFrames {
  readonly positions: THREE.Vector3[]; // 骨の根元(BONE_COUNT個)
  readonly rotations: THREE.Quaternion[];
  readonly tips: THREE.Vector3[]; // 人差し指→小指→親指の先端
}

export function createJointFrames(): JointFrames {
  return {
    positions: Array.from({ length: BONE_COUNT }, () => new THREE.Vector3()),
    rotations: Array.from({ length: BONE_COUNT }, () => new THREE.Quaternion()),
    tips: Array.from({ length: 5 }, () => new THREE.Vector3()),
  };
}

const _q = new THREE.Quaternion();
const _d = new THREE.Vector3();
const _b = new THREE.Vector3();

const THUMB_BIND_DIRS = [0, 1, 2].map((j) => {
  const o = 16 + j * 3;
  return new THREE.Vector3(BIND_POSE[o + 1]!, BIND_POSE[o + 2]!, -BIND_POSE[o]!);
});

/** 姿勢から全関節の位置と向きを求める(手のローカル座標)。前腕は別に決めるので触らない。 */
export function solveJoints(side: HandSide, pose: HandPose, out: JointFrames): JointFrames {
  const sx = -side; // 親指側のX符号
  out.positions[BONE_PALM]!.set(0, 0, 0);
  out.rotations[BONE_PALM]!.identity();
  FINGERS.forEach((shape, i) => {
    const o = i * 4;
    const base = BONE_FINGERS + i * 3;
    const p = _b.set(shape.root[1] * sx, shape.root[2], -shape.root[0]);
    _q.setFromAxisAngle(Y_AXIS, -pose[o]! * sx);
    for (let j = 0; j < 3; j += 1) {
      const q = out.rotations[base + j]!;
      q.setFromAxisAngle(X_AXIS, -pose[o + 1 + j]!).premultiply(_q);
      _q.copy(q);
      out.positions[base + j]!.copy(p);
      p.addScaledVector(_d.copy(FORWARD).applyQuaternion(q), shape.lengths[j]!);
    }
    out.tips[i]!.copy(p);
  });
  const p = _b.set(THUMB.root[1] * sx, THUMB.root[2], -THUMB.root[0]);
  _q.identity();
  for (let j = 0; j < 3; j += 1) {
    const o = 16 + j * 3;
    const bind = THUMB_BIND_DIRS[j]!;
    const target = _d.set(pose[o + 1]! * sx, pose[o + 2]!, -pose[o]!).normalize();
    const q = out.rotations[BONE_THUMB + j]!;
    q.setFromUnitVectors(
      _v0.set(bind.x * sx, bind.y, bind.z).applyQuaternion(_q).normalize(),
      target,
    ).multiply(_q);
    _q.copy(q);
    out.positions[BONE_THUMB + j]!.copy(p);
    p.addScaledVector(target, THUMB.lengths[j]!);
  }
  out.tips[4]!.copy(p);
  return out;
}
const _v0 = new THREE.Vector3();

// ── 握りの計算 ──────────────────────────────────────────────────────────

/** 銃の断面を写した直方体と、もう一方の手の指(カプセル)。単位はm。 */
export interface GripSolids {
  readonly boxes: readonly (readonly [number, number, number, number, number, number])[]; // minX,maxX,minY,maxY,minZ,maxZ
  readonly capsules?: readonly { a: THREE.Vector3; b: THREE.Vector3; r: number }[];
}

export function solidDistance(s: GripSolids, x: number, y: number, z: number): number {
  let best = 9;
  for (const b of s.boxes) {
    const dx = Math.max(b[0] - x, x - b[1]);
    const dy = Math.max(b[2] - y, y - b[3]);
    const dz = Math.max(b[4] - z, z - b[5]);
    const inside = Math.max(dx, dy, dz);
    const d = inside <= 0
      ? inside
      : Math.hypot(Math.max(dx, 0), Math.max(dy, 0), Math.max(dz, 0));
    if (d < best) best = d;
  }
  for (const c of s.capsules ?? []) {
    const bx = c.b.x - c.a.x, by = c.b.y - c.a.y, bz = c.b.z - c.a.z;
    const px = x - c.a.x, py = y - c.a.y, pz = z - c.a.z;
    const t = THREE.MathUtils.clamp((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
    const d = Math.hypot(px - bx * t, py - by * t, pz - bz * t) - c.r;
    if (d < best) best = d;
  }
  return best;
}

export interface GripSpec {
  readonly side: HandSide;
  /** 手首の位置。push が真なら、掌が面へ触れるまで甲の向きに沿って動かす。 */
  readonly wrist: THREE.Vector3;
  readonly fingers: THREE.Vector3; // 指先の向き
  readonly back: THREE.Vector3; // 手の甲の向き
  /** 親指の3節が向かう点(銃の座標)。面に合わせて微調整される。 */
  readonly thumb: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  readonly push?: boolean;
  readonly spread?: number;
  readonly maxCurl?: readonly [number, number, number];
  /** 引き金に掛ける人差し指のMCP角(度)。 */
  readonly triggerCurl?: readonly [number, number, number];
}

const CURL_LIMIT: readonly [number, number, number] = [88, 104, 72];
const PALM_RADIUS = 0.0125 * S;

/** 指を1関節ずつ、面に触れるまで曲げて握りを作る。 */
export function solveGrip(spec: GripSpec, solids: GripSolids): HandPlacement {
  const { side } = spec;
  const sx = -side;
  const F = spec.fingers.clone().normalize();
  const N = spec.back.clone().addScaledVector(F, -spec.back.dot(F)).normalize();
  const T = (side < 0 ? F.clone().cross(N) : N.clone().cross(F)).normalize();
  const W = spec.wrist.clone();
  const at = (f: number, t: number, n: number, out: THREE.Vector3): THREE.Vector3 =>
    out.copy(W).addScaledVector(F, f).addScaledVector(T, t).addScaledVector(N, n);
  const v = new THREE.Vector3();
  if (spec.push !== false) {
    for (let it = 0; it < 60; it += 1) {
      let gap = 9;
      for (const shape of FINGERS) {
        for (const k of [0.45, 0.72, 1]) {
          at(shape.root[0] * k, shape.root[1] * (0.6 + 0.4 * k), shape.root[2], v);
          gap = Math.min(gap, solidDistance(solids, v.x, v.y, v.z) - PALM_RADIUS);
        }
      }
      if (Math.abs(gap) < 0.0005) break;
      W.addScaledVector(N, -THREE.MathUtils.clamp(gap, -0.02, 0.02) * 0.7);
    }
  }
  const spread = spec.spread ?? 1;
  const limit = spec.maxCurl ?? CURL_LIMIT;
  const pose: number[] = [];
  const a = new THREE.Vector3();
  const dir0 = new THREE.Vector3();
  FINGERS.forEach((shape, i) => {
    const sp = shape.splay * spread;
    dir0.copy(F).multiplyScalar(Math.cos(sp)).addScaledVector(T, Math.sin(sp));
    at(shape.root[0], shape.root[1], shape.root[2], a);
    const trigger = i === 0 ? spec.triggerCurl : undefined;
    let total = 0;
    pose.push(sp);
    for (let j = 0; j < 3; j += 1) {
      const max = trigger ? trigger[j]! : limit[j]!;
      const length = shape.lengths[j]!;
      const radius = shape.radii[j + 1]! - 0.0004;
      const start = j === 0 ? -14 : 3;
      let best = Math.min(start, max);
      for (let deg = best; deg <= max; deg += 1.5) {
        const ang = total + deg * DEG;
        const c = Math.cos(ang) * length;
        const s = Math.sin(ang) * length;
        let hit = false;
        for (const k of [0.4, 0.72, 1]) {
          const d = solidDistance(
            solids,
            a.x + (dir0.x * c - N.x * s) * k,
            a.y + (dir0.y * c - N.y * s) * k,
            a.z + (dir0.z * c - N.z * s) * k,
          );
          if (d < radius) { hit = true; break; }
        }
        if (hit) break;
        best = deg;
      }
      total += best * DEG;
      a.addScaledVector(dir0, Math.cos(total) * length).addScaledVector(N, -Math.sin(total) * length);
      pose.push(best * DEG);
    }
  });
  const thumb = solveThumb(spec, solids, W, F, T, N);
  for (const d of thumb) pose.push(d.dot(F), d.dot(T), d.dot(N));
  const q = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(T.clone().multiplyScalar(sx), N, F.clone().negate()),
  );
  return { p: W, q, pose };
}

// 親指は向きが自由なので、面との隙間とめり込みを減らす方向へ6変数を少しずつ動かす。
function solveThumb(
  spec: GripSpec, solids: GripSolids,
  W: THREE.Vector3, F: THREE.Vector3, T: THREE.Vector3, N: THREE.Vector3,
): THREE.Vector3[] {
  const root = W.clone()
    .addScaledVector(F, THUMB.root[0]).addScaledVector(T, THUMB.root[1]).addScaledVector(N, THUMB.root[2]);
  const base: THREE.Vector3[] = [];
  let from = root.clone();
  for (const target of spec.thumb) {
    base.push(target.clone().sub(from).normalize());
    from = target.clone();
  }
  const tangents = base.map((d) => {
    const u = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    u.addScaledVector(d, -u.dot(d)).normalize();
    return [u, d.clone().cross(u)] as const;
  });
  const x = [0, 0, 0, 0, 0, 0];
  const dirs = base.map((d) => d.clone());
  const p = new THREE.Vector3();
  const cost = (): number => {
    let c = 0;
    p.copy(root);
    for (let j = 0; j < 3; j += 1) {
      const d = dirs[j]!.copy(base[j]!)
        .addScaledVector(tangents[j]![0], x[j * 2]!)
        .addScaledVector(tangents[j]![1], x[j * 2 + 1]!)
        .normalize();
      if (j > 0) c += Math.max(0, 0.45 - d.dot(dirs[j - 1]!)) ** 2 * 6;
      const r0 = THUMB.radii[j]!;
      const r1 = THUMB.radii[j + 1]!;
      for (const k of j === 0 ? [0.7, 1] : [0.35, 0.7, 1]) {
        const l = THUMB.lengths[j]! * k;
        const gap = solidDistance(solids, p.x + d.x * l, p.y + d.y * l, p.z + d.z * l) - (r0 + (r1 - r0) * k);
        if (gap < 0) c += gap * gap * 60000;
        else if (j === 2) c += gap * gap * 900;
      }
      p.addScaledVector(d, THUMB.lengths[j]!);
      c += (x[j * 2]! ** 2 + x[j * 2 + 1]! ** 2) * 0.05;
    }
    return c;
  };
  let best = cost();
  for (let step = 0.24; step > 0.012; step *= 0.6) {
    for (let i = 0; i < 6; i += 1) {
      for (const s of [step, -step]) {
        x[i]! += s;
        const c = cost();
        if (c < best - 1e-9) { best = c; break; }
        x[i]! -= s;
      }
    }
  }
  cost();
  return dirs;
}

/** 解いた手の各節をカプセルとして返す。拳銃で左手を右手の上へ重ねる時に使う。 */
export function handCapsules(side: HandSide, hand: HandPlacement): { a: THREE.Vector3; b: THREE.Vector3; r: number }[] {
  const j = solveJoints(side, hand.pose, createJointFrames());
  const world = (p: THREE.Vector3): THREE.Vector3 => p.clone().applyQuaternion(hand.q).add(hand.p);
  const out: { a: THREE.Vector3; b: THREE.Vector3; r: number }[] = [];
  const push = (a: THREE.Vector3, b: THREE.Vector3, r: number): void => { out.push({ a: world(a), b: world(b), r }); };
  for (let i = 0; i < 4; i += 1) {
    const o = BONE_FINGERS + i * 3;
    const r = FINGERS[i]!.radii;
    push(j.positions[BONE_PALM]!, j.positions[o]!, r[0] * 1.2);
    push(j.positions[o]!, j.positions[o + 1]!, r[0]);
    push(j.positions[o + 1]!, j.positions[o + 2]!, r[1]);
    push(j.positions[o + 2]!, j.tips[i]!, r[2]);
  }
  push(j.positions[BONE_THUMB]!, j.positions[BONE_THUMB + 1]!, THUMB.radii[1]);
  push(j.positions[BONE_THUMB + 1]!, j.positions[BONE_THUMB + 2]!, THUMB.radii[2]);
  push(j.positions[BONE_THUMB + 2]!, j.tips[4]!, THUMB.radii[3]);
  return out;
}

/**
 * 銃のメッシュを1cm升で切り、各升の左右の幅を直方体として返す。武器ごとに寸法表を
 * 持たず実物の形から握るため、外装を変えても手が浮いたり埋まったりしない。
 */
export function measureSolids(
  root: THREE.Object3D,
  region: THREE.Box3,
  options: { readonly only?: THREE.Object3D; readonly skip?: readonly (THREE.Object3D | undefined)[]; readonly cell?: number } = {},
): GripSolids {
  const cell = options.cell ?? 0.01;
  const ny = Math.ceil((region.max.y - region.min.y) / cell);
  const nz = Math.ceil((region.max.z - region.min.z) / cell);
  const lo = new Float32Array(ny * nz).fill(9);
  const hi = new Float32Array(ny * nz).fill(-9);
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();
  const tri = new THREE.Box3();
  const visit = (node: THREE.Object3D): void => {
    if (!node.visible || options.skip?.includes(node) || node.userData.firstPersonArmsRig === true) return;
    if (node instanceof THREE.Mesh && node.geometry.getAttribute('position')) {
      const geometry = node.geometry as THREE.BufferGeometry;
      const pos = geometry.getAttribute('position');
      const index = geometry.getIndex();
      m.multiplyMatrices(inverse, node.matrixWorld);
      const count = index ? index.count : pos.count;
      for (let i = 0; i + 2 < count; i += 3) {
        a.fromBufferAttribute(pos, index ? index.getX(i) : i).applyMatrix4(m);
        b.fromBufferAttribute(pos, index ? index.getX(i + 1) : i + 1).applyMatrix4(m);
        c.fromBufferAttribute(pos, index ? index.getX(i + 2) : i + 2).applyMatrix4(m);
        if (!tri.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c).intersectsBox(region)) continue;
        ab.subVectors(b, a);
        ac.subVectors(c, a);
        const longest = Math.max(ab.length(), ac.length(), b.distanceTo(c));
        if (cr.crossVectors(ab, ac).lengthSq() < 1e-14) continue;
        const n = Math.min(160, Math.max(1, Math.ceil(longest / (cell * 0.7))));
        for (let u = 0; u <= n; u += 1) {
          for (let w = 0; w <= n - u; w += 1) {
            const y = a.y + (ab.y * u + ac.y * w) / n;
            const z = a.z + (ab.z * u + ac.z * w) / n;
            const iy = Math.floor((y - region.min.y) / cell);
            const iz = Math.floor((z - region.min.z) / cell);
            if (iy < 0 || iz < 0 || iy >= ny || iz >= nz) continue;
            const x = a.x + (ab.x * u + ac.x * w) / n;
            if (x < region.min.x || x > region.max.x) continue;
            const k = iy * nz + iz;
            if (x < lo[k]!) lo[k] = x;
            if (x > hi[k]!) hi[k] = x;
          }
        }
      }
    }
    for (const child of node.children) visit(child);
  };
  visit(options.only ?? root);
  // 幅がほぼ同じ隣の升をまとめ、握りの計算で見る箱を減らす
  const boxes: [number, number, number, number, number, number][] = [];
  const used = new Uint8Array(ny * nz);
  const same = (p: number, q: number): boolean =>
    used[q] === 0 && hi[q]! >= lo[q]! && Math.abs(lo[p]! - lo[q]!) < 0.0016 && Math.abs(hi[p]! - hi[q]!) < 0.0016;
  for (let iy = 0; iy < ny; iy += 1) {
    for (let iz = 0; iz < nz; iz += 1) {
      const k = iy * nz + iz;
      if (used[k] || hi[k]! < lo[k]!) continue;
      let ez = iz + 1;
      while (ez < nz && same(k, iy * nz + ez)) ez += 1;
      let ey = iy + 1;
      for (; ey < ny; ey += 1) {
        let row = true;
        for (let q = iz; q < ez; q += 1) if (!same(k, ey * nz + q)) { row = false; break; }
        if (!row) break;
      }
      for (let y = iy; y < ey; y += 1) for (let q = iz; q < ez; q += 1) used[y * nz + q] = 1;
      boxes.push([
        lo[k]!, hi[k]!,
        region.min.y + iy * cell, region.min.y + ey * cell,
        region.min.z + iz * cell, region.min.z + ez * cell,
      ]);
    }
  }
  return { boxes };
}
