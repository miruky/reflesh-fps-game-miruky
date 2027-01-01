import * as THREE from 'three';
import {
  BIND_POSE, BONE_COUNT, BONE_FINGERS, BONE_FOREARM, BONE_PALM, BONE_THUMB,
  FINGERS, HAND_SCALE as S, THUMB, createJointFrames, solveJoints,
  type HandSide, type JointFrames,
} from './hand-model';

/**
 * 侍の籠手を着けた手と前腕のメッシュ。
 *
 * 手は距離場(丸めたカプセルの滑らかな和)から1枚皮として張る。部品の継ぎ足しでは
 * 指の付け根や手首に隙間と段差が出るため。前腕は断面を回した筒で、手首の内側から
 * 始めて手と重ねる。全体を1つのSkinnedMeshにするので、片腕は1ドローコールで済む。
 * 形は全武器で共通なので、左右1つずつだけ作って使い回す。
 */

const CLOTH = 0x444754;
const CLOTH_DARK = 0x34353d;
const LACQUER = 0x1b1c20;
const CORD = 0xb3311f;
const GOLD = 0xb98f45;
const SKIN = 0xc98f68;
const SKIN_SHADE = 0x9c5f42;
const SKIN_PALM = 0xdba283;
const NAIL = 0xd39a80;

const ROUGH_CLOTH = 0.95;
const ROUGH_SKIN = 0.64;
const ROUGH_LACQUER = 0.46;

type Rgb = [number, number, number];
const scratchColor = new THREE.Color();
const rgb = (hex: number): Rgb => {
  scratchColor.setHex(hex);
  return [scratchColor.r, scratchColor.g, scratchColor.b];
};
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
];
const scale = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const { smoothstep, clamp } = THREE.MathUtils;

const smin = (a: number, b: number, k: number): number => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

interface Capsule {
  readonly ax: number; readonly ay: number; readonly az: number;
  readonly bx: number; readonly by: number; readonly bz: number;
  readonly inv: number; readonly ra: number; readonly rb: number;
}
const capsule = (a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number): Capsule => {
  const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z;
  return { ax: a.x, ay: a.y, az: a.z, bx, by, bz, inv: 1 / (bx * bx + by * by + bz * bz), ra, rb };
};
const along = (c: Capsule, x: number, y: number, z: number): number =>
  ((x - c.ax) * c.bx + (y - c.ay) * c.by + (z - c.az) * c.bz) * c.inv;
const capsuleDistance = (c: Capsule, x: number, y: number, z: number): number => {
  const t = clamp(along(c, x, y, z), 0, 1);
  const dx = x - c.ax - c.bx * t, dy = y - c.ay - c.by * t, dz = z - c.az - c.bz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (c.ra + (c.rb - c.ra) * t);
};

// 手甲・指の板と緒。中心、3軸、半分の寸法を持つ角丸の箱
interface Plate {
  readonly c: THREE.Vector3; readonly t: THREE.Vector3; readonly f: THREE.Vector3; readonly n: THREE.Vector3;
  readonly h: THREE.Vector3; readonly r: number; readonly color: Rgb; readonly rough: number;
}
// limit 以上になると分かった時点で limit を返す(最小値や大小の判定は変わらず、重い hypot を省ける)
const plateDistance = (q: Plate, x: number, y: number, z: number, limit: number): number => {
  const dx = x - q.c.x, dy = y - q.c.y, dz = z - q.c.z;
  const a = Math.abs(dx * q.t.x + dy * q.t.y + dz * q.t.z) - q.h.x + q.r;
  const b = Math.abs(dx * q.f.x + dy * q.f.y + dz * q.f.z) - q.h.y + q.r;
  const c = Math.abs(dx * q.n.x + dy * q.n.y + dz * q.n.z) - q.h.z + q.r;
  const m = Math.max(a, b, c);
  if (m - q.r >= limit) return limit;
  const o = Math.hypot(Math.max(a, 0), Math.max(b, 0), Math.max(c, 0));
  return o + Math.min(m, 0) - q.r;
};
// 指ぬきの縁を巻く緒。輪の中心、軸、半径
interface Ring { readonly c: THREE.Vector3; readonly d: THREE.Vector3; readonly r: number; readonly w: number }
const ringDistance = (q: Ring, x: number, y: number, z: number, limit: number): number => {
  const dx = x - q.c.x, dy = y - q.c.y, dz = z - q.c.z;
  const h = dx * q.d.x + dy * q.d.y + dz * q.d.z;
  if (Math.abs(h) - q.w >= limit) return limit;
  const radial = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - h * h));
  return Math.hypot(h, radial - q.r) - q.w;
};

interface Sink {
  readonly position: number[]; readonly normal: number[]; readonly color: number[];
  readonly rough: number[]; readonly skinIndex: number[]; readonly skinWeight: number[]; readonly index: number[];
}

// 数百ms かかるので、層ごとに yield して小分けでも作れるようにしてある
function* buildHandSurface(joints: JointFrames, out: Sink): Generator<void, void> {
  const at = (f: number, t: number, n: number): THREE.Vector3 => new THREE.Vector3(t * S, n * S, -f * S);
  const fingers = FINGERS.map((shape, i) => {
    const o = BONE_FINGERS + i * 3;
    const p = [joints.positions[o]!, joints.positions[o + 1]!, joints.positions[o + 2]!, joints.tips[i]!];
    return [0, 1, 2].map((j) => capsule(p[j]!, p[j + 1]!, shape.radii[j]!, shape.radii[j + 1]!));
  });
  const thumbPoints = [0, 1, 2].map((j) => joints.positions[BONE_THUMB + j]!).concat(joints.tips[4]!);
  const thumb = [0, 1, 2].map((j) => capsule(thumbPoints[j]!, thumbPoints[j + 1]!, THUMB.radii[j]!, THUMB.radii[j + 1]!));
  const palm = FINGERS.map((g) =>
    capsule(at(0.016, (g.root[1] / S) * 0.5, -0.001), at(g.root[0] / S, g.root[1] / S, g.root[2] / S), 0.0145 * S, 0.0122 * S));
  palm.push(capsule(at(0.02, -0.02, -0.007), at(0.058, -0.026, -0.006), 0.0125 * S, 0.0105 * S));
  const wrist = [-1, 1].map((k) =>
    capsule(at(0.004, k * 0.0095, 0), at(-0.05, k * 0.011, 0), 0.0165 * S, 0.0185 * S));
  const forward = new THREE.Vector3(0, 0, -1);
  const up = new THREE.Vector3(0, 1, 0);
  const side = new THREE.Vector3(1, 0, 0);
  const lacquer = rgb(LACQUER);
  const cord = rgb(CORD);
  const handPlate = (
    f: number, n: number, hw: number, hl: number, hn: number, r: number, color: Rgb, rough: number,
  ): Plate => ({ c: at(f, 0.001, n), t: side, f: forward, n: up, h: new THREE.Vector3(hw * S, hl * S, hn * S), r: r * S, color, rough });
  const plates: Plate[] = [
    handPlate(0.05, 0.015, 0.029, 0.021, 0.003, 0.0028, lacquer, ROUGH_LACQUER),
    handPlate(0.0825, 0.0152, 0.03, 0.0082, 0.0032, 0.003, lacquer, ROUGH_LACQUER),
    handPlate(0.0725, 0.0158, 0.03, 0.0022, 0.0029, 0.0021, cord, ROUGH_CLOTH),
    handPlate(0.0285, 0.0148, 0.027, 0.0022, 0.0031, 0.0021, cord, ROUGH_CLOTH),
    handPlate(0.05, 0.0182, 0.0066, 0.0066, 0.0017, 0.0016, rgb(GOLD), ROUGH_LACQUER),
  ];
  const rings: Ring[] = [];
  fingers.forEach((f, i) => {
    const q = joints.rotations[BONE_FINGERS + i * 3]!;
    const d = forward.clone().applyQuaternion(q);
    const n = up.clone().applyQuaternion(q);
    const s = f[0]!;
    const p = (t: number): THREE.Vector3 => new THREE.Vector3(s.ax + s.bx * t, s.ay + s.by * t, s.az + s.bz * t);
    const r = (t: number): number => s.ra + (s.rb - s.ra) * t;
    plates.push({
      c: p(0.56).addScaledVector(n, r(0.56) + 0.0004 * S), t: side.clone().applyQuaternion(q), f: d, n,
      h: new THREE.Vector3((0.0072 - i * 0.0004) * S, 0.0115 * S, 0.0018 * S), r: 0.0015 * S, color: lacquer, rough: ROUGH_LACQUER,
    });
    rings.push({ c: p(0.24), d, r: r(0.24) + 0.0002 * S, w: 0.0017 * S });
  });
  {
    const s = thumb[1]!;
    const k = 0.4;
    rings.push({
      c: new THREE.Vector3(s.ax + s.bx * k, s.ay + s.by * k, s.az + s.bz * k),
      d: new THREE.Vector3(s.bx, s.by, s.bz).normalize(), r: s.ra + (s.rb - s.ra) * k + 0.0002 * S, w: 0.0017 * S,
    });
  }

  const palmDistance = (x: number, y: number, z: number): number => {
    let d = 9;
    for (const c of palm) d = smin(d, capsuleDistance(c, x, y, z), 0.011 * S);
    for (const c of wrist) d = smin(d, capsuleDistance(c, x, y, z), 0.016 * S);
    return d;
  };
  const chain = (f: readonly Capsule[], x: number, y: number, z: number): number =>
    smin(smin(capsuleDistance(f[0]!, x, y, z), capsuleDistance(f[1]!, x, y, z), 0.004 * S), capsuleDistance(f[2]!, x, y, z), 0.003 * S);
  let part = -1; // 直近に調べた点に最も近い指(4=親指、-1=掌)
  const skinDistance = (x: number, y: number, z: number): number => {
    const dp = smin(palmDistance(x, y, z), capsuleDistance(thumb[0]!, x, y, z), 0.014 * S);
    let df = 9;
    part = -1;
    for (let i = 0; i < 4; i += 1) {
      const d = chain(fingers[i]!, x, y, z);
      if (d < df) { df = d; part = i; }
    }
    const dt = smin(capsuleDistance(thumb[1]!, x, y, z), capsuleDistance(thumb[2]!, x, y, z), 0.004 * S);
    if (dt < df) { df = dt; part = 4; }
    if (dp < df) part = -1;
    return smin(dp, df, 0.0075 * S);
  };
  const field = (x: number, y: number, z: number): number => {
    let d = skinDistance(x, y, z);
    for (const q of plates) d = Math.min(d, plateDistance(q, x, y, z, d));
    for (const q of rings) d = Math.min(d, ringDistance(q, x, y, z, d));
    return d;
  };

  // ── 皮膚の重み ──
  // 関節の二等分面からの符号付き距離で、前後の骨を滑らかに混ぜる
  const jointPlane = (prev: THREE.Vector3, next: THREE.Vector3, p: THREE.Vector3): ((x: number, y: number, z: number) => number) => {
    const n = prev.clone().add(next).normalize();
    return (x, y, z) => (x - p.x) * n.x + (y - p.y) * n.y + (z - p.z) * n.z;
  };
  const fingerPlanes = fingers.map((_f, i) => {
    const o = BONE_FINGERS + i * 3;
    const d = [0, 1, 2].map((j) => forward.clone().applyQuaternion(joints.rotations[o + j]!));
    return [
      jointPlane(forward, d[0]!, joints.positions[o]!),
      jointPlane(d[0]!, d[1]!, joints.positions[o + 1]!),
      jointPlane(d[1]!, d[2]!, joints.positions[o + 2]!),
    ];
  });
  const thumbDirs = [0, 1, 2].map((j) => thumbPoints[j + 1]!.clone().sub(thumbPoints[j]!).normalize());
  const thumbPlanes = [
    jointPlane(thumbDirs[0]!, thumbDirs[0]!, thumbPoints[0]!),
    jointPlane(thumbDirs[0]!, thumbDirs[1]!, thumbPoints[1]!),
    jointPlane(thumbDirs[1]!, thumbDirs[2]!, thumbPoints[2]!),
  ];
  const weigh = (x: number, y: number, z: number): [number, number][] => {
    skinDistance(x, y, z);
    const nearest = part;
    const w: [number, number][] = [];
    const arm = smoothstep(z, 0.002 * S, 0.03 * S);
    if (arm > 0) w.push([BONE_FOREARM, arm]);
    let rest = 1 - arm;
    const spread = (bone: number, planes: readonly ((x: number, y: number, z: number) => number)[], radii: readonly number[], first: number): void => {
      const b1 = smoothstep(planes[1]!(x, y, z), -radii[1]! * 0.8, radii[1]! * 0.8);
      const b2 = b1 * smoothstep(planes[2]!(x, y, z), -radii[2]! * 0.8, radii[2]! * 0.8);
      w.push([bone, rest * first * (1 - b1)], [bone + 1, rest * first * (b1 - b2)], [bone + 2, rest * first * b2]);
      rest *= 1 - first;
    };
    if (nearest === 4) {
      spread(BONE_THUMB, thumbPlanes, THUMB.radii, 1);
    } else if (nearest >= 0) {
      const r = FINGERS[nearest]!.radii;
      spread(BONE_FINGERS + nearest * 3, fingerPlanes[nearest]!, r, smoothstep(fingerPlanes[nearest]![0]!(x, y, z), -r[0] * 0.7, r[0] * 0.9));
    } else {
      const dt = capsuleDistance(thumb[0]!, x, y, z);
      const closeness = smoothstep(palmDistance(x, y, z) - dt, -0.006 * S, 0.01 * S);
      const k = closeness * smoothstep(thumbPlanes[0]!(x, y, z), -0.006 * S, 0.022 * S);
      if (k > 0) spread(BONE_THUMB, thumbPlanes, THUMB.radii, k);
      for (let i = 0; i < 4; i += 1) {
        const c = fingers[i]![0]!;
        const r = FINGERS[i]!.radii[0];
        if (Math.hypot(x - c.ax, y - c.ay, z - c.az) > r * 2.1) continue;
        const f = smoothstep(fingerPlanes[i]![0]!(x, y, z), -r * 0.7, r * 0.9);
        if (f > 0) { w.push([BONE_FINGERS + i * 3, rest * f]); rest *= 1 - f; }
      }
    }
    w.push([BONE_PALM, rest]);
    return w;
  };

  // ── 色 ──
  const cloth = rgb(CLOTH), clothDark = rgb(CLOTH_DARK), skin = rgb(SKIN), skinShade = rgb(SKIN_SHADE), skinPalm = rgb(SKIN_PALM), nail = rgb(NAIL);
  const paint = (x: number, y: number, z: number, n: THREE.Vector3): [Rgb, number] => {
    const bare = skinDistance(x, y, z);
    const i = part;
    const near = bare + 0.0003;
    for (const q of plates) if (plateDistance(q, x, y, z, near) < near) return [q.color, q.rough];
    for (const q of rings) if (ringDistance(q, x, y, z, near) < near) return [cord, ROUGH_CLOTH];
    const clothAt = (): [Rgb, number] => [mix(cloth, clothDark, smoothstep(-n.y, 0.1, 0.6)), ROUGH_CLOTH];
    if (i < 0) return clothAt();
    const c = i === 4 ? thumb : fingers[i]!;
    const first = i === 4 ? 1 : 0;
    if (along(c[first]!, x, y, z) < (i === 4 ? 0.4 : 0.24)) return clothAt();
    let seg = first;
    let d = 9;
    for (let j = first; j < 3; j += 1) {
      const e = capsuleDistance(c[j]!, x, y, z);
      if (e < d) { d = e; seg = j; }
    }
    const t = along(c[seg]!, x, y, z);
    const dorsal = i === 4
      ? n.dot(thumbNail)
      : n.dot(_up.set(0, 1, 0).applyQuaternion(joints.rotations[BONE_FINGERS + i * 3 + seg]!));
    if (seg === 2 && t > 0.42 && t < 1.1 && dorsal > 0.74) return [nail, 0.5];
    let color = mix(skin, skinPalm, 0.4 * smoothstep(-dorsal, 0, 0.5));
    const crease = Math.max(0, 1 - Math.min(Math.abs(t), Math.abs(1 - t)) * 7);
    color = mix(color, skinShade, 0.22 * crease * (dorsal > 0 ? 1 : 0.6));
    if (seg === 2) color = mix(color, rgb(0xd88a6c), 0.22 * smoothstep(t, 0.3, 0.8));
    return [color, ROUGH_SKIN];
  };
  const _up = new THREE.Vector3();
  const thumbNail = new THREE.Vector3(0.52, 0.8, -0.1).addScaledVector(thumbDirs[2]!, -new THREE.Vector3(0.52, 0.8, -0.1).dot(thumbDirs[2]!)).normalize();

  // ── 面を張る(surface nets) ──
  const box = new THREE.Box3();
  for (const c of [...palm, ...fingers.flat(), ...thumb]) {
    box.expandByPoint(new THREE.Vector3(c.ax, c.ay, c.az)).expandByPoint(new THREE.Vector3(c.ax + c.bx, c.ay + c.by, c.az + c.bz));
  }
  box.expandByScalar(0.022 * S);
  box.max.z = 0.034 * S; // 手首の先は前腕の筒の中で閉じる
  const h = 0.0029;
  const B = 6;
  const dims = [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z].map((l) => Math.ceil(l / h / B) * B + 1);
  const [nx, ny, nz] = dims as [number, number, number];
  const grid = new Float32Array(nx * ny * nz).fill(1);
  const id = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  const reach = h * (B / 2) * 1.75 + 0.004;
  for (let k = 0; k < nz; k += B) for (let j = 0; j < ny; j += B) {
    for (let i = 0; i < nx; i += B) {
      const d = field(box.min.x + (i + B / 2) * h, box.min.y + (j + B / 2) * h, box.min.z + (k + B / 2) * h);
      const far = Math.abs(d) > reach;
      for (let c = k; c < Math.min(k + B, nz); c += 1) for (let b = j; b < Math.min(j + B, ny); b += 1) for (let a = i; a < Math.min(i + B, nx); a += 1) {
        grid[id(a, b, c)] = far ? d : field(box.min.x + a * h, box.min.y + b * h, box.min.z + c * h);
      }
    }
    yield;
  }
  const vertex = new Int32Array(nx * ny * nz).fill(-1);
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;
  const corner = new Float32Array(8);
  const n = new THREE.Vector3();
  const e = 0.0005;
  const gradient = (x: number, y: number, z: number): THREE.Vector3 => n.set(
    field(x + e, y, z) - field(x - e, y, z), field(x, y + e, z) - field(x, y - e, z), field(x, y, z + e) - field(x, y, z - e),
  ).normalize();
  // 層の切れ目(更新式の yield)で呼び出し側へ戻る
  for (let k = 0; k < nz - 1; k += 1, yield) for (let j = 0; j < ny - 1; j += 1) for (let i = 0; i < nx - 1; i += 1) {
    let mask = 0;
    for (let q = 0; q < 8; q += 1) {
      corner[q] = grid[id(i + (q & 1), j + ((q >> 1) & 1), k + (q >> 2))]!;
      if (corner[q]! < 0) mask |= 1 << q;
    }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, count = 0;
    for (const [a, b] of edges) {
      const da = corner[a]!, db = corner[b]!;
      if (da < 0 === db < 0) continue;
      const t = da / (da - db);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t;
      sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      count += 1;
    }
    let x = box.min.x + (i + sx / count) * h, y = box.min.y + (j + sy / count) * h, z = box.min.z + (k + sz / count) * h;
    gradient(x, y, z);
    const d = field(x, y, z) * 0.9;
    x -= n.x * d; y -= n.y * d; z -= n.z * d;
    gradient(x, y, z);
    // 指の間や板の縁を暗くして、暗いステージでも形を読めるようにする
    let occlusion = 0;
    for (const a of [0.003, 0.007, 0.012]) occlusion += Math.max(0, a - field(x + n.x * a, y + n.y * a, z + n.z * a)) / a;
    const shade = Math.max(0.36, 1 - occlusion * 0.36);
    const [color, rough] = paint(x, y, z, n);
    vertex[id(i, j, k)] = out.position.length / 3;
    out.position.push(x, y, z);
    out.normal.push(n.x, n.y, n.z);
    out.color.push(color[0] * shade, color[1] * shade, color[2] * shade);
    out.rough.push(rough);
    pushWeights(out, weigh(x, y, z));
  }
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) out.index.push(a, c, b, b, c, d);
    else out.index.push(a, b, c, c, b, d);
  };
  for (let k = 1; k < nz - 1; k += 1) for (let j = 1; j < ny - 1; j += 1) for (let i = 1; i < nx - 1; i += 1) {
    const inside = grid[id(i, j, k)]! < 0;
    if (inside !== grid[id(i + 1, j, k)]! < 0) quad(vertex[id(i, j - 1, k - 1)]!, vertex[id(i, j, k - 1)]!, vertex[id(i, j - 1, k)]!, vertex[id(i, j, k)]!, !inside);
    if (inside !== grid[id(i, j + 1, k)]! < 0) quad(vertex[id(i - 1, j, k - 1)]!, vertex[id(i, j, k - 1)]!, vertex[id(i - 1, j, k)]!, vertex[id(i, j, k)]!, inside);
    if (inside !== grid[id(i, j, k + 1)]! < 0) quad(vertex[id(i - 1, j - 1, k)]!, vertex[id(i, j - 1, k)]!, vertex[id(i - 1, j, k)]!, vertex[id(i, j, k)]!, !inside);
  }
}

function pushWeights(out: Sink, weights: [number, number][]): void {
  const top = weights.filter((w) => w[1] > 1e-3).sort((a, b) => b[1] - a[1]).slice(0, 4);
  const sum = top.reduce((s, w) => s + w[1], 0) || 1;
  for (let i = 0; i < 4; i += 1) {
    out.skinIndex.push(top[i]?.[0] ?? 0);
    out.skinWeight.push((top[i]?.[1] ?? 0) / sum);
  }
}

// 篠籠手: 藍の布の筒に黒塗りの細い鉄板を並べ、朱の緒で巻いて留める
const ARM_LENGTH = 0.62; // 肘から先だけでなく袖も含める。手を遠くへ伸ばしても端が画面に出ない長さ
const CORD_BANDS = [5.2, 9.6, 14, 18.4, 22.8] as const; // 手首からのcm
const SPLINTS = 12;

function buildForearm(out: Sink): void {
  const cloth = rgb(CLOTH), lacquer = rgb(LACQUER), cord = rgb(CORD), gold = rgb(GOLD);
  const stations: number[] = [];
  // 手の中から細く始めて広げる。口が開いたまま始めると、手首を曲げた時に縁が浮く
  for (let cm = 0.3; cm < 2; cm += 0.4) stations.push(cm);
  for (let cm = 2; cm <= (ARM_LENGTH * 100) / S; cm += cm < 27 ? 0.9 : 2.4) stations.push(cm);
  const edge = (cm: number, half: number): void => { stations.push(cm - half - 0.07, cm - half + 0.03, cm - half * 0.4, cm + half * 0.4, cm + half - 0.03, cm + half + 0.07); };
  for (const cm of CORD_BANDS) edge(cm, 0.38);
  for (let i = 0; i < CORD_BANDS.length - 1; i += 1) edge((CORD_BANDS[i]! + CORD_BANDS[i + 1]!) / 2, 0.26);
  edge(2.55, 0.36);
  stations.push(3.38, 3.48, 3.95, 4.05);
  stations.sort((a, b) => a - b);
  stations.push(stations[stations.length - 1]! + 0.01); // 肘側の口を閉じる輪
  const around = SPLINTS * 5;
  const start = out.position.length / 3;
  const wobble = (a: number, cm: number): number => Math.sin(a * 2 + cm * 0.74) * 0.5 + Math.sin(a * 3 - cm * 1.12 + 1.7) * 0.3 + Math.sin(a * 5 + cm * 1.97) * 0.2;
  const pos: THREE.Vector3[][] = [];
  const colors: [Rgb, number][][] = [];
  for (const cm of stations) {
    const rowP: THREE.Vector3[] = [];
    const rowC: [Rgb, number][] = [];
    const tuck = cm === stations[stations.length - 1] ? 0.01 : 0.62 + 0.38 * smoothstep(cm, 0.3, 2);
    const rx = 0.0285 + 0.0165 * smoothstep(cm, 2, 17) + 0.006 * smoothstep(cm, 15, 30);
    const ry = 0.0205 + 0.0185 * smoothstep(cm, 2, 18) + 0.006 * smoothstep(cm, 15, 30);
    for (let j = 0; j <= around; j += 1) {
      const a = (j / around) * Math.PI * 2;
      const fold = Math.pow(0.5 + 0.5 * Math.sin(cm * 1.7 + wobble(a, cm) * 1.5), 2.2) * (0.55 + 0.45 * Math.sin(a + cm * 0.35));
      let add = 0.004 + 0.0026 * fold;
      let color = scale(cloth, 0.74 + add * 58);
      let rough = ROUGH_CLOTH;
      if (cm < 3.43) {
        add = 0.0046;
        color = cloth;
        if (Math.abs(cm - 2.55) <= 0.36) { add = 0.0068; color = cord; }
      } else if (cm >= 4 && cm <= 24.4) {
        const pitch = (Math.PI * 2) / SPLINTS;
        const off = Math.abs(a - Math.round(a / pitch) * pitch) / pitch;
        if (off < 0.38) {
          add = 0.0084 - Math.pow(off / 0.38, 4) * 0.0018;
          color = lacquer;
          rough = ROUGH_LACQUER;
          if (off < 0.13) {
            for (let i = 0; i < CORD_BANDS.length - 1; i += 1) {
              if (Math.abs(cm - (CORD_BANDS[i]! + CORD_BANDS[i + 1]!) / 2) <= 0.26) { add = 0.0098; color = gold; }
            }
          }
        }
        for (const band of CORD_BANDS) {
          if (Math.abs(cm - band) > 0.38) continue;
          add = 0.0106 - Math.pow((cm - band) / 0.38, 2) * 0.0014;
          color = scale(cord, 0.9 + 0.2 * Math.sin(a * 26 + cm * 9));
          rough = ROUGH_CLOTH;
        }
      }
      rowP.push(new THREE.Vector3(Math.cos(a) * (rx + add) * tuck * S, Math.sin(a) * (ry + add) * tuck * S, cm * 0.01 * S));
      rowC.push([color, rough]);
    }
    pos.push(rowP);
    colors.push(rowC);
  }
  const du = new THREE.Vector3(), dv = new THREE.Vector3();
  const rows = stations.length;
  for (let i = 0; i < rows; i += 1) for (let j = 0; j <= around; j += 1) {
    const p = pos[i]![j]!;
    du.subVectors(pos[Math.min(i + 1, rows - 1)]![j]!, pos[Math.max(i - 1, 0)]![j]!);
    const jm = j % around;
    dv.subVectors(pos[i]![(jm + 1) % around]!, pos[i]![(jm + around - 1) % around]!);
    dv.cross(du).normalize();
    const [color, rough] = colors[i]![j]!;
    out.position.push(p.x, p.y, p.z);
    out.normal.push(dv.x, dv.y, dv.z);
    out.color.push(color[0], color[1], color[2]);
    out.rough.push(rough);
    const arm = smoothstep(p.z, 0.006 * S, 0.034 * S);
    pushWeights(out, [[BONE_FOREARM, arm], [BONE_PALM, 1 - arm]]);
  }
  for (let i = 0; i < rows - 1; i += 1) for (let j = 0; j < around; j += 1) {
    const a = start + i * (around + 1) + j;
    const c = a + around + 1;
    out.index.push(a, a + 1, c, c, a + 1, c + 1);
  }
}

export interface HandGeometry {
  readonly geometry: THREE.BufferGeometry;
  readonly inverses: readonly THREE.Matrix4[];
}

const cache = new Map<HandSide, HandGeometry>();

// 左手の頂点の並び。重いのはここだけで、乱数を使うThreeの物は作らない(先に作っても乱数の順が変わらない)
function* buildLeftSink(): Generator<void, Sink> {
  const sink: Sink = { position: [], normal: [], color: [], rough: [], skinIndex: [], skinWeight: [], index: [] };
  yield* buildHandSurface(solveJoints(-1, BIND_POSE, createJointFrames()), sink);
  buildForearm(sink);
  return sink;
}

let building: Generator<void, Sink> | null = null;
let built: Sink | null = null;

/** 待ち時間に少しずつ形を作る。作り終えたら true。 */
export function prewarmHandGeometry(budgetMs: number, now: () => number = () => performance.now()): boolean {
  if (built || cache.has(-1)) return true;
  building ??= buildLeftSink();
  const end = now() + budgetMs;
  do {
    const step = building.next();
    if (step.done) {
      built = step.value;
      building = null;
      return true;
    }
  } while (now() < end);
  return false;
}

/** 左右それぞれ1つだけ作って全武器で共有する。右手は左手の鏡像。 */
export function getHandGeometry(side: HandSide): HandGeometry {
  const hit = cache.get(side);
  if (hit) return hit;
  let source: THREE.BufferGeometry;
  if (!cache.get(-1)) {
    prewarmHandGeometry(Infinity);
    const sink = built!;
    built = null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(sink.position, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(sink.normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(sink.color, 3));
    g.setAttribute('surf', new THREE.Float32BufferAttribute(sink.rough, 1));
    g.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(sink.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sink.skinWeight, 4));
    g.setIndex(sink.index);
    g.userData.shared = true;
    cache.set(-1, { geometry: g, inverses: bindInverses(-1) });
    source = g;
  } else {
    source = cache.get(-1)!.geometry;
  }
  if (side === -1) return cache.get(-1)!;
  const mirrored = source.clone();
  mirrored.userData = { shared: true };
  for (const name of ['position', 'normal']) {
    const attribute = mirrored.getAttribute(name);
    for (let i = 0; i < attribute.count; i += 1) attribute.setX(i, -attribute.getX(i));
  }
  const index = mirrored.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  const entry = { geometry: mirrored, inverses: bindInverses(1) };
  cache.set(1, entry);
  return entry;
}

function bindInverses(side: HandSide): THREE.Matrix4[] {
  const joints = solveJoints(side, BIND_POSE, createJointFrames());
  const one = new THREE.Vector3(1, 1, 1);
  return Array.from({ length: BONE_COUNT }, (_, i) =>
    new THREE.Matrix4().compose(joints.positions[i]!, joints.rotations[i]!, one).invert());
}

let material: THREE.MeshStandardMaterial | null = null;

/** GPU側の資源だけを返す。形は残るので、次に描く時にthree.jsが自動で積み直す。 */
export function releaseHandResources(): void {
  for (const entry of cache.values()) entry.geometry.dispose();
  material?.dispose();
}

/** 布・肌・漆を1枚の材質で描く。粗さは頂点ごとに持つ。 */
export function getHandMaterial(): THREE.MeshStandardMaterial {
  material ??= createHandMaterial();
  return material;
}

function createHandMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    envMapIntensity: 0.3,
    // カメラ直下は逆光になりやすい。黒潰れを防ぐだけの弱い持ち上げで、発光には見えない
    emissive: 0xffffff,
    emissiveIntensity: 0.035,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float surf;\nvarying float vSurf;\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = surf;\nvRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vSurf;\nvarying vec3 vRest;')
      .replace('#include <color_fragment>', `#include <color_fragment>
  {
    // 布の織り目。画素より細かくなる距離では消して、縞模様を出さない
    vec2 weave = vec2(vRest.x + vRest.y * 0.6, vRest.z) * 2400.0;
    float seen = 1.0 - smoothstep(0.6, 1.8, max(fwidth(weave.x), fwidth(weave.y)));
    diffuseColor.rgb *= 1.0 + 0.12 * seen * smoothstep(0.85, 0.95, vSurf) * sin(weave.x) * sin(weave.y);
  }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vSurf;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  totalEmissiveRadiance *= vColor;')
      // 黒塗りの板に太陽が白く映り込むと、板ではなく白い紙に見える
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n  reflectedLight.directSpecular *= 0.4;');
  };
  material.customProgramCacheKey = () => 'first-person-hand';
  material.userData.shared = true;
  return material;
}
