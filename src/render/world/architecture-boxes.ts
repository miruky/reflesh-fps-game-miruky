import type { BoxSpec, BuildingKind, DistrictPlacement, LandmarkPlacement } from '../../game/stage';
import { frameAt, type Frame } from './architecture-mesh';

/** 当たり判定の箱が、建物の中で受け持つ役割 */
export type Role =
  | 'base' // 地面の床板
  | 'slab' // 上の階の床、歩廊、屋根
  | 'stair'
  | 'column'
  | 'tower'
  | 'wall'
  | 'parapet' // 屋上や歩廊の腰壁
  | 'glass'
  | 'block' // 建物の中の荷や設備
  | 'cover' // 外に置かれた遮蔽物
  | 'dressing'; // 車両、列車、灯籠

/** 1棟。同じ棟の箱は、様式のばらつきと色をそろえる */
export interface Building {
  readonly kind: BuildingKind;
  readonly seed: number;
  readonly cx: number;
  readonly cz: number;
  readonly landmarkId?: string;
  readonly landmarkHeight?: number;
}

export interface Solid {
  readonly spec: BoxSpec;
  readonly i: number;
  readonly x0: number;
  readonly x1: number;
  readonly y0: number;
  readonly y1: number;
  readonly z0: number;
  readonly z1: number;
  readonly role: Role;
  readonly building: Building | null;
  /** 上面に足場から登れるか。登れない屋根だけ、判定より高い屋根を載せる */
  reachable: boolean;
}

/** 面の上の四角(u は壁沿いのワールド座標、v は高さ) */
export interface Rect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

const CELL = 10;
const EPS = 0.02;

function roleOf(b: BoxSpec): Role {
  const major = Math.max(b.w, b.d);
  const minor = Math.min(b.w, b.d);
  const top = b.y + b.h / 2;
  const bottom = b.y - b.h / 2;
  if (b.glbDressing) return 'dressing';
  if (b.glazing) return 'glass';
  if (!b.district && !b.landmarkId) return 'cover';
  if (b.stairFlight || (Math.abs(b.h - 0.3) < 0.02 && minor <= 1.15 && major <= 3.3)) return 'stair';
  if (b.h <= 0.75) return top <= 0.5 ? 'base' : 'slab';
  const aspect = major / Math.max(0.01, minor);
  if (major >= 4.4 && aspect <= 1.7 && b.h >= 9 && bottom < 1) return 'tower';
  if (major <= 3.5 && aspect <= 1.7 && b.h >= Math.max(3, major * 1.4)) return 'column';
  if (minor <= 2.7 && b.h >= 2 && aspect > 1.3) return 'wall';
  if (minor <= 0.8 && b.h <= 1.3 && bottom > 1) return 'parapet';
  if (b.h > 6 && b.landmarkId) return 'wall';
  return 'block';
}

/** 当たり判定の箱の並びを引ける形にしたもの。見た目を作る側はここだけを見る */
export class SolidField {
  readonly solids: Solid[] = [];
  private readonly cells = new Map<number, Solid[]>();

  constructor(
    boxes: readonly BoxSpec[],
    districts: readonly DistrictPlacement[],
    landmarks: readonly LandmarkPlacement[],
    seed: number,
  ) {
    const buildings = districts.map((d, i): Building & { w: number; d: number } => {
      const landmark = landmarks.find((l) => l.cx === d.cx && l.cz === d.cz && l.width === d.width);
      return {
        kind: d.kind,
        seed: (seed * 31 + i * 977 + Math.round(d.cx) * 7 + Math.round(d.cz) * 13) >>> 0,
        cx: d.cx,
        cz: d.cz,
        w: d.width,
        d: d.depth,
        ...(landmark ? { landmarkId: landmark.id, landmarkHeight: landmark.height } : {}),
      };
    });
    for (const spec of boxes) {
      if (spec.ghost || spec.decor || spec.legacyHorizon) continue;
      let building: Building | null = null;
      if (spec.district || spec.landmarkId) {
        let best = Infinity;
        for (const b of buildings) {
          const gap = Math.max(Math.abs(spec.x - b.cx) - b.w / 2, Math.abs(spec.z - b.cz) - b.d / 2, 0);
          const dist = gap * 1000 + Math.hypot(spec.x - b.cx, spec.z - b.cz);
          if (dist < best) {
            best = dist;
            building = b;
          }
        }
      }
      const s: Solid = {
        spec,
        i: this.solids.length,
        x0: spec.x - spec.w / 2,
        x1: spec.x + spec.w / 2,
        y0: spec.y - spec.h / 2,
        y1: spec.y + spec.h / 2,
        z0: spec.z - spec.d / 2,
        z1: spec.z + spec.d / 2,
        role: roleOf(spec),
        building,
        reachable: false,
      };
      this.solids.push(s);
      for (let cx = Math.floor(s.x0 / CELL); cx <= Math.floor(s.x1 / CELL); cx += 1) {
        for (let cz = Math.floor(s.z0 / CELL); cz <= Math.floor(s.z1 / CELL); cz += 1) {
          const key = cx * 4096 + cz;
          const list = this.cells.get(key);
          if (list) list.push(s);
          else this.cells.set(key, [s]);
        }
      }
    }
    this.markReachable();
  }

  /** 範囲に重なる箱。同じ箱が2回来ることは無い */
  near(x0: number, z0: number, x1: number, z1: number): Solid[] {
    const found: Solid[] = [];
    const cx0 = Math.floor(x0 / CELL);
    const cz0 = Math.floor(z0 / CELL);
    for (let cx = cx0; cx <= Math.floor(x1 / CELL); cx += 1) {
      for (let cz = cz0; cz <= Math.floor(z1 / CELL); cz += 1) {
        for (const s of this.cells.get(cx * 4096 + cz) ?? []) {
          // 2つ以上の升にまたがる箱は、最初に当たる升でだけ数える
          if (Math.max(cx0, Math.floor(s.x0 / CELL)) !== cx || Math.max(cz0, Math.floor(s.z0 / CELL)) !== cz) continue;
          if (s.x1 >= x0 && s.x0 <= x1 && s.z1 >= z0 && s.z0 <= z1) found.push(s);
        }
      }
    }
    return found;
  }

  // 走って跳ぶ、壁をつかむ、で届く範囲。余裕を見て広めに取る
  private markReachable(): void {
    const CLIMB = 2.9;
    const GAP = 3.2;
    const queue: Solid[] = [];
    for (const s of this.solids) {
      if (s.y1 <= CLIMB) {
        s.reachable = true;
        queue.push(s);
      }
    }
    while (queue.length > 0) {
      const from = queue.pop()!;
      for (const s of this.near(from.x0 - GAP, from.z0 - GAP, from.x1 + GAP, from.z1 + GAP)) {
        if (s.reachable || s.y1 > from.y1 + CLIMB || s.y1 < from.y1 - 12) continue;
        s.reachable = true;
        queue.push(s);
      }
    }
  }

  /** その点の真上を、広い床か屋根がふさいでいるか */
  roofOver(x: number, y: number, z: number): Solid | null {
    for (const s of this.near(x, z, x, z)) {
      if (s.y0 > y && s.spec.h <= 1.1 && s.spec.w * s.spec.d >= 24 && s.role !== 'stair') return s;
    }
    return null;
  }

  /** 箱の中(境目を含まない)に点があるか */
  inside(x: number, y: number, z: number, except?: Solid): Solid | null {
    for (const s of this.near(x, z, x, z)) {
      if (s === except) continue;
      if (x > s.x0 + EPS && x < s.x1 - EPS && z > s.z0 + EPS && z < s.z1 - EPS && y > s.y0 + EPS && y < s.y1 - EPS) return s;
    }
    return null;
  }

  /** 上に何か載っている、または上の階があるか */
  hasFloorAbove(s: Solid, within: number): boolean {
    const cx = (s.x0 + s.x1) / 2;
    const cz = (s.z0 + s.z1) / 2;
    const rx = (s.x1 - s.x0) * 0.3;
    const rz = (s.z1 - s.z0) * 0.3;
    let hit = 0;
    for (const [dx, dz] of [[0, 0], [rx, rz], [-rx, rz], [rx, -rz], [-rx, -rz]] as const) {
      for (const o of this.near(cx + dx, cz + dz, cx + dx, cz + dz)) {
        if (o !== s && o.y0 > s.y1 - 0.1 && o.y0 < s.y1 + within && o.spec.w * o.spec.d > 20) {
          hit += 1;
          break;
        }
      }
    }
    return hit >= 2;
  }

  /**
   * 箱の側面のうち、ほかの箱に隠れていない所。side は 0:+x 1:-x 2:+z 3:-z。
   * 壊せる箱とガラスと階段は、隠していることにしない(壊れた時に穴が見えるため)。
   */
  exposed(s: Solid, side: number): { frame: Frame; rects: Rect[]; full: Rect } {
    const axisX = side < 2;
    const positive = side === 0 || side === 2;
    const plane = axisX ? (positive ? s.x1 : s.x0) : positive ? s.z1 : s.z0;
    const sign = positive ? 1 : -1;
    const frame = axisX ? frameAt(plane, 0, sign, 0) : frameAt(0, plane, 0, sign);
    const lo = axisX ? s.z0 : s.x0;
    const hi = axisX ? s.z1 : s.x1;
    // +x は u=-z、-x は u=z、+z は u=x、-z は u=-x
    const flip = side === 0 || side === 3;
    const full: Rect = { u0: flip ? -hi : lo, u1: flip ? -lo : hi, v0: Math.max(0, s.y0), v1: s.y1 };
    const holes: Rect[] = [];
    const reach = 0.3;
    const list = axisX
      ? this.near(plane - reach, lo, plane + reach, hi)
      : this.near(lo, plane - reach, hi, plane + reach);
    for (const o of list) {
      if (o === s || o.role === 'stair' || o.role === 'glass' || o.spec.breakable || o.spec.prop) continue;
      const o0 = axisX ? o.x0 : o.z0;
      const o1 = axisX ? o.x1 : o.z1;
      const near = positive ? o0 : -o1;
      const far = positive ? o1 : -o0;
      const at = positive ? plane : -plane;
      const beyond = near <= at + EPS && far > at + 0.03;
      const coplanar = Math.abs(far - at) <= EPS && near < at - 0.05 && o.i < s.i;
      if (!beyond && !coplanar) continue;
      const a = axisX ? o.z0 : o.x0;
      const b = axisX ? o.z1 : o.x1;
      const r: Rect = {
        u0: Math.max(full.u0, flip ? -b : a),
        u1: Math.min(full.u1, flip ? -a : b),
        v0: Math.max(full.v0, o.y0),
        v1: Math.min(full.v1, o.y1),
      };
      if (r.u1 - r.u0 > 0.02 && r.v1 - r.v0 > 0.02) holes.push(r);
    }
    return { frame, rects: subtract(full, holes), full };
  }
}

/** full から holes を引いた残りを、なるべく大きな四角に分ける */
export function subtract(full: Rect, holes: readonly Rect[]): Rect[] {
  if (full.u1 - full.u0 < 0.02 || full.v1 - full.v0 < 0.02) return [];
  if (holes.length === 0) return [full];
  const cuts = (lo: number, hi: number, pick: (r: Rect) => readonly [number, number]): number[] => {
    const list = [lo, hi];
    for (const h of holes) for (const c of pick(h)) if (c > lo + 0.01 && c < hi - 0.01) list.push(c);
    list.sort((a, b) => a - b);
    return list.filter((c, i) => i === 0 || c - list[i - 1]! > 0.01);
  };
  const us = cuts(full.u0, full.u1, (r) => [r.u0, r.u1]);
  const vs = cuts(full.v0, full.v1, (r) => [r.v0, r.v1]);
  const nu = us.length - 1;
  const nv = vs.length - 1;
  const free = new Uint8Array(nu * nv);
  for (let j = 0; j < nv; j += 1) {
    for (let i = 0; i < nu; i += 1) {
      const u = (us[i]! + us[i + 1]!) / 2;
      const v = (vs[j]! + vs[j + 1]!) / 2;
      free[j * nu + i] = holes.some((h) => u > h.u0 && u < h.u1 && v > h.v0 && v < h.v1) ? 0 : 1;
    }
  }
  const out: Rect[] = [];
  const clear = (i0: number, i1: number, j0: number, j1: number): boolean => {
    for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) if (!free[j * nu + i]) return false;
    return true;
  };
  for (;;) {
    let best = 0;
    let pick: [number, number, number, number] | null = null;
    for (let j = 0; j < nv; j += 1) {
      for (let i = 0; i < nu; i += 1) {
        if (!free[j * nu + i]) continue;
        // 横へ伸ばしてから縦、縦へ伸ばしてから横、の大きい方
        for (let order = 0; order < 2; order += 1) {
          let i1 = i;
          let j1 = j;
          if (order === 0) {
            while (i1 + 1 < nu && clear(i1 + 1, i1 + 1, j, j1)) i1 += 1;
            while (j1 + 1 < nv && clear(i, i1, j1 + 1, j1 + 1)) j1 += 1;
          } else {
            while (j1 + 1 < nv && clear(i, i1, j1 + 1, j1 + 1)) j1 += 1;
            while (i1 + 1 < nu && clear(i1 + 1, i1 + 1, j, j1)) i1 += 1;
          }
          const area = (us[i1 + 1]! - us[i]!) * (vs[j1 + 1]! - vs[j]!);
          if (area > best) {
            best = area;
            pick = [i, i1, j, j1];
          }
        }
      }
    }
    if (!pick) return out;
    const [i0, i1, j0, j1] = pick;
    for (let j = j0; j <= j1; j += 1) for (let i = i0; i <= i1; i += 1) free[j * nu + i] = 0;
    out.push({ u0: us[i0]!, u1: us[i1 + 1]!, v0: vs[j0]!, v1: vs[j1 + 1]! });
  }
}
