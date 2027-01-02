import { NavGrid } from '../nav';
import { BoxWorld, type SolidBox } from './box-world';
import { Stream } from './stream';

// ステージの箱から、身を隠せる所・高い所・巡回先を読み込み時に作っておく。
// 試合中は表を引くだけにして、レイを撃たずに位置を選べるようにする。

/** 立った時の目、しゃがんだ時の目の高さ(足元から) */
export const EYE_STAND = 1.62;
export const EYE_CROUCH = 1.0;

const DIRS = 16;
const BUCKET = 8;
const WALL_GAP = 0.62; // 壁の面から体の中心まで
const PEEK_OUT = 0.78; // 角から横へ出る量
const MIN_GAP = 1.1; // 同じ向きの隠れ場所どうしの間隔
const VAULT_M = 1.35;
const NAV_CELL = 1;

/** 隠れ場所1つ。hide に身を隠し、peek に出て(または立って)撃つ */
export interface CoverSpot {
  hx: number;
  hz: number;
  px: number;
  pz: number;
  /** 壁を背にした時ではなく、壁そのものの向き(体から壁へ) */
  wx: number;
  wz: number;
  /** しゃがめば隠れ、立てば上から撃てる */
  low: boolean;
  /** 出る側。-1=左 1=右(壁を向いて)。0 は上から */
  side: -1 | 0 | 1;
  /** 16方位ごとに、しゃがんだ体が隠れるか */
  hidden: number;
  /** 16方位ごとに、peek から撃てるか */
  open: number;
}

/** 階段で上がる高所 */
export interface Perch {
  x: number;
  y: number;
  z: number;
  /** 見晴らしの良い向き */
  fx: number;
  fz: number;
  /** 階段の下から、いる所までの道(x,z,x,z,…) */
  path: number[];
  /** 見える方位の数 0..16 */
  view: number;
}

export interface MapPoint {
  x: number;
  z: number;
}

export function dirIndex(dx: number, dz: number): number {
  return (Math.round((Math.atan2(dz, dx) / (Math.PI * 2)) * DIRS) + DIRS) % DIRS;
}

export class TacticalMap {
  readonly world: BoxWorld;
  readonly nav: NavGrid;
  readonly covers: CoverSpot[] = [];
  readonly perches: Perch[] = [];
  readonly pois: MapPoint[] = [];
  readonly half: number;
  private readonly buckets: Int32Array[];
  private readonly n: number;
  private readonly mainArea: number;

  constructor(boxes: readonly SolidBox[], size: number, seed: number) {
    const solid = boxes.filter((b) => !b.legacyHorizon);
    this.half = size / 2;
    this.world = new BoxWorld(solid, size);
    this.nav = new NavGrid(solid, size, 0.4, VAULT_M, NAV_CELL);
    this.mainArea = this.nav.mainArea;
    this.n = Math.ceil(size / BUCKET);
    this.findCovers(solid);
    this.findPerches(solid);
    const lists: number[][] = Array.from({ length: this.n * this.n }, () => []);
    this.covers.forEach((c, i) => lists[this.bucket(c.hx, c.hz)]!.push(i));
    this.buckets = lists.map((l) => Int32Array.from(l));
    this.pickPois(new Stream(seed));
  }

  private bucket(x: number, z: number): number {
    return this.axis(z) * this.n + this.axis(x);
  }

  private axis(v: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.half) / BUCKET)));
  }

  private reachable(x: number, z: number): boolean {
    if (Math.abs(x) > this.half - 1 || Math.abs(z) > this.half - 1) return false;
    const { nav, mainArea } = this;
    return (
      nav.areaAt(x, z) === mainArea || nav.areaAt(x + 0.7, z) === mainArea || nav.areaAt(x - 0.7, z) === mainArea ||
      nav.areaAt(x, z + 0.7) === mainArea || nav.areaAt(x, z - 0.7) === mainArea
    );
  }

  private findCovers(boxes: readonly SolidBox[]): void {
    const { world } = this;
    const taken = new Map<number, CoverSpot[]>();
    const add = (hx: number, hz: number, px: number, pz: number, wx: number, wz: number, low: boolean, side: -1 | 0 | 1): void => {
      const key = Math.floor(hx / 2) * 4096 + Math.floor(hz / 2);
      const near = taken.get(key);
      if (near?.some((c) => c.wx === wx && c.wz === wz && c.side === side && Math.hypot(c.hx - hx, c.hz - hz) < MIN_GAP)) return;
      if (!this.reachable(hx, hz) || !world.fits(hx, hz, 0.05, 1.8, 0.34) || !world.fits(px, pz, 0.05, 1.8, 0.34)) return;
      let hidden = 0;
      let open = 0;
      for (let d = 0; d < DIRS; d += 1) {
        const a = (d / DIRS) * Math.PI * 2;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        // 壁の反対側は必ず見えるので、調べるのは壁の側の半分だけ
        if (cx * wx + cz * wz > 0.05 && world.blocked(hx, EYE_CROUCH, hz, hx + cx * 3, EYE_CROUCH, hz + cz * 3)) hidden |= 1 << d;
        if (!world.blocked(px, EYE_STAND, pz, px + cx * 14, EYE_STAND - 0.25, pz + cz * 14)) open |= 1 << d;
      }
      if ((hidden & open) === 0) return;
      const spot: CoverSpot = { hx, hz, px, pz, wx, wz, low, side, hidden, open };
      this.covers.push(spot);
      if (near) near.push(spot);
      else taken.set(key, [spot]);
    };
    for (const b of boxes) {
      const top = b.y + b.h / 2;
      if (b.ghost || b.decor || top < 0.85 || b.y - b.h / 2 > 0.35) continue;
      const low = top <= 1.45;
      for (let f = 0; f < 4; f += 1) {
        const nx = f === 0 ? 1 : f === 1 ? -1 : 0;
        const nz = f === 2 ? 1 : f === 3 ? -1 : 0;
        const half = (nx !== 0 ? b.w : b.d) / 2;
        const len = nx !== 0 ? b.d : b.w;
        if (len < 0.6) continue;
        const cx = b.x + nx * (half + WALL_GAP);
        const cz = b.z + nz * (half + WALL_GAP);
        // 壁を向いた時の右手の向き
        const rx = nz;
        const rz = -nx;
        for (const e of [-1, 1] as const) {
          const along = Math.max(0, len / 2 - 0.3) * e;
          const out = (len / 2 + PEEK_OUT) * e;
          add(cx + rx * along, cz + rz * along, cx + rx * out, cz + rz * out, -nx, -nz, low, e);
        }
        if (low) {
          const count = Math.max(1, Math.round(len / 2.4));
          for (let i = 0; i < count; i += 1) {
            const along = ((i + 0.5) / count - 0.5) * len;
            add(cx + rx * along, cz + rz * along, cx + rx * along, cz + rz * along, -nx, -nz, true, 0);
          }
        }
      }
    }
  }

  private findPerches(boxes: readonly SolidBox[]): void {
    const flights = new Map<string, SolidBox[]>();
    for (const b of boxes as readonly (SolidBox & { stairFlight?: string })[]) {
      if (!b.stairFlight) continue;
      const list = flights.get(b.stairFlight);
      if (list) list.push(b);
      else flights.set(b.stairFlight, [b]);
    }
    for (const steps of flights.values()) {
      if (steps.length < 3) continue;
      steps.sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
      const lo = steps[0]!;
      const hi = steps[steps.length - 1]!;
      const y = hi.y + hi.h / 2;
      const len = Math.hypot(hi.x - lo.x, hi.z - lo.z);
      if (y < 2 || len < 2 || lo.y + lo.h / 2 > 0.5) continue;
      const ux = (hi.x - lo.x) / len;
      const uz = (hi.z - lo.z) / len;
      let bx = NaN;
      let bz = NaN;
      for (let t = 0; t < 12 && Number.isNaN(bx); t += 1) {
        const out = 0.8 + (t % 4) * 0.5;
        const side = t < 4 ? 0 : t < 8 ? 0.6 : -0.6;
        const x = lo.x - ux * out - uz * side;
        const z = lo.z - uz * out + ux * side;
        if (!this.reachable(x, z) || !this.world.fits(x, z, 0.05, 1.8, 0.3)) continue;
        bx = x;
        bz = z;
      }
      if (Number.isNaN(bx)) continue;
      this.explore(hi.x, hi.z, y, [bx, bz, lo.x, lo.z, hi.x, hi.z]);
    }
  }

  /** 階段の上の床を1m刻みで広げ、外がよく見える所を選ぶ */
  private explore(sx: number, sz: number, y: number, head: number[]): void {
    const { world } = this;
    const from = new Map<number, number>();
    const key = (i: number, j: number): number => (i + 64) * 128 + (j + 64);
    const queue = [key(0, 0)];
    from.set(queue[0]!, -1);
    const spots: { k: number; x: number; z: number; view: number; fx: number; fz: number }[] = [];
    for (let q = 0; q < queue.length && q < 420; q += 1) {
      const k = queue[q]!;
      const i = Math.floor(k / 128) - 64;
      const j = (k % 128) - 64;
      const x = sx + i;
      const z = sz + j;
      let edge = false;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + a;
        const nz = z + b;
        const floor = world.floorAt(nx, nz, y + 0.45);
        if (Math.abs(floor - y) > 0.4) {
          if (floor < y - 1.5) edge = true;
          continue;
        }
        const m = key(i + a, j + b);
        if (from.has(m) || Math.abs(i + a) > 24 || Math.abs(j + b) > 24) continue;
        if (!world.fits(nx, nz, floor + 0.05, 1.8, 0.36)) {
          edge = true;
          continue;
        }
        from.set(m, k);
        queue.push(m);
      }
      if (!edge || q < 4) continue;
      let view = 0;
      let fx = 0;
      let fz = 0;
      for (let d = 0; d < DIRS; d += 1) {
        const a = (d / DIRS) * Math.PI * 2;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        if (world.blocked(x, y + EYE_STAND, z, x + cx * 26, 1.3, z + cz * 26)) continue;
        view += 1;
        fx += cx;
        fz += cz;
      }
      if (view >= 2) spots.push({ k, x, z, view, fx, fz });
    }
    spots.sort((a, b) => b.view - a.view);
    const chosen: typeof spots = [];
    for (const s of spots) {
      if (chosen.length >= 4) break;
      if (chosen.some((c) => Math.hypot(c.x - s.x, c.z - s.z) < 5)) continue;
      chosen.push(s);
      const back: number[] = [];
      for (let k = s.k; k >= 0; k = from.get(k) ?? -1) back.push(k);
      back.reverse();
      const path = head.slice();
      // 折れ曲がる所だけを残す
      for (let i = 1; i < back.length; i += 1) {
        const next = back[i + 1];
        if (next !== undefined && next - back[i]! === back[i]! - back[i - 1]!) continue;
        path.push(sx + Math.floor(back[i]! / 128) - 64, sz + (back[i]! % 128) - 64);
      }
      const len = Math.hypot(s.fx, s.fz) || 1;
      this.perches.push({ x: s.x, y, z: s.z, fx: s.fx / len, fz: s.fz / len, path, view: s.view });
    }
  }

  /** 巡回先。互いに離れた所を、遮蔽のある所から選ぶ */
  private pickPois(rand: Stream): void {
    const inner = this.covers.filter((c) => Math.hypot(c.hx, c.hz) < this.half * 0.82);
    if (inner.length === 0) return;
    const pool = Array.from({ length: Math.min(360, inner.length) }, () => inner[Math.floor(rand.next() * inner.length)]!);
    const gap = new Float32Array(pool.length).fill(Infinity);
    let next = 0;
    for (let count = 0; count < 44; count += 1) {
      const c = pool[next]!;
      this.pois.push({ x: c.hx, z: c.hz });
      let best = 0;
      for (let i = 0; i < pool.length; i += 1) {
        const d = Math.hypot(pool[i]!.hx - c.hx, pool[i]!.hz - c.hz);
        if (d < gap[i]!) gap[i] = d;
        if (gap[i]! > best) {
          best = gap[i]!;
          next = i;
        }
      }
      if (best < 9) break;
    }
  }

  /** (x,z) から半径 r までの隠れ場所の番号を out に書き、数を返す */
  coversNear(x: number, z: number, r: number, out: Int32Array): number {
    const i0 = this.axis(x - r);
    const i1 = this.axis(x + r);
    const j1 = this.axis(z + r);
    let n = 0;
    for (let j = this.axis(z - r); j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        for (const k of this.buckets[j * this.n + i]!) {
          const c = this.covers[k]!;
          if ((c.hx - x) ** 2 + (c.hz - z) ** 2 > r * r || n >= out.length) continue;
          out[n] = k;
          n += 1;
        }
      }
    }
    return n;
  }

  /** 相手(tx,tz)から見て隠れられて、そこから相手を撃てるか。0=不可 1=隠れるだけ 2=両方 */
  coverQuality(c: CoverSpot, tx: number, tz: number): 0 | 1 | 2 {
    const d = dirIndex(tx - c.hx, tz - c.hz);
    if (!((c.hidden >> d) & 1)) return 0;
    return (c.open >> dirIndex(tx - c.px, tz - c.pz)) & 1 ? 2 : 1;
  }
}
