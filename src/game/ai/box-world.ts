import type { NavBox } from '../nav';

// ステージの箱だけを相手にした、軽い視線と足場の問い合わせ。
// 箱はすべて軸に平行なので、物理エンジンを通さずに格子で引ける。

/** BoxWorld に入れる箱。ghost は体だけを止めるので視線には入れない */
export interface SolidBox extends NavBox {
  ghost?: boolean;
  decor?: boolean;
  breakable?: { hp: number };
}

const CELL = 4;

export class BoxWorld {
  private readonly n: number;
  private readonly half: number;
  // 箱の範囲。[minX, minY, minZ, maxX, maxY, maxZ] の繰り返し
  private readonly b: Float64Array;
  private readonly dead: Uint8Array;
  private readonly start: Int32Array;
  private readonly items: Int32Array;
  // 同じ箱を2度調べないための印
  private readonly seen: Uint32Array;
  private stamp = 0;
  /** 視線の問い合わせの回数(計測用) */
  queries = 0;

  constructor(boxes: readonly SolidBox[], size: number) {
    const solid = boxes.filter((q) => !q.ghost && !q.legacyHorizon);
    this.half = size / 2 + CELL;
    this.n = Math.ceil((this.half * 2) / CELL);
    this.b = new Float64Array(solid.length * 6);
    this.dead = new Uint8Array(solid.length);
    this.seen = new Uint32Array(solid.length);
    const counts = new Int32Array(this.n * this.n + 1);
    const each = (i: number, f: (k: number) => void): void => {
      const o = i * 6;
      const i0 = this.cell(this.b[o]!);
      const i1 = this.cell(this.b[o + 3]!);
      const j0 = this.cell(this.b[o + 2]!);
      const j1 = this.cell(this.b[o + 5]!);
      for (let j = j0; j <= j1; j += 1) for (let k = i0; k <= i1; k += 1) f(j * this.n + k);
    };
    solid.forEach((q, i) => {
      this.b.set([q.x - q.w / 2, q.y - q.h / 2, q.z - q.d / 2, q.x + q.w / 2, q.y + q.h / 2, q.z + q.d / 2], i * 6);
      each(i, (k) => { counts[k + 1]! += 1; });
    });
    for (let k = 0; k < this.n * this.n; k += 1) counts[k + 1]! += counts[k]!;
    this.start = counts;
    this.items = new Int32Array(counts[this.n * this.n]!);
    const at = counts.slice();
    solid.forEach((_, i) => each(i, (k) => { this.items[at[k]!] = i; at[k]! += 1; }));
  }

  private cell(v: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.half) / CELL)));
  }

  private nextStamp(): number {
    this.stamp += 1;
    if (this.stamp > 0xfffffff0) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    return this.stamp;
  }

  /** 中心が (x,y,z) の箱を取り除く(壊れた遮蔽物) */
  removeAt(x: number, y: number, z: number): void {
    const { b, start, items } = this;
    const k = this.cell(z) * this.n + this.cell(x);
    for (let q = start[k]!; q < start[k + 1]!; q += 1) {
      const i = items[q]!;
      const o = i * 6;
      const off = Math.abs(b[o]! + b[o + 3]! - x * 2) + Math.abs(b[o + 1]! + b[o + 4]! - y * 2) + Math.abs(b[o + 2]! + b[o + 5]! - z * 2);
      if (off < 0.05) this.dead[i] = 1;
    }
  }

  /** a から b までの間に箱があるか */
  blocked(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    return this.hit(ax, ay, az, bx, by, bz, true) < 1;
  }

  /** a から b へ進んだ時に最初に当たる所(0..1)。当たらなければ 1 */
  hit(ax: number, ay: number, az: number, bx: number, by: number, bz: number, any = false): number {
    this.queries += 1;
    const { b, dead, seen, start, items, n } = this;
    const stamp = this.nextStamp();
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const ix = 1 / (dx || 1e-12);
    const iy = 1 / (dy || 1e-12);
    const iz = 1 / (dz || 1e-12);
    let ci = this.cell(ax);
    let cj = this.cell(az);
    const ei = this.cell(bx);
    const ej = this.cell(bz);
    const si = dx >= 0 ? 1 : -1;
    const sj = dz >= 0 ? 1 : -1;
    let tx = ((ci + (dx >= 0 ? 1 : 0)) * CELL - this.half - ax) * ix;
    let tz = ((cj + (dz >= 0 ? 1 : 0)) * CELL - this.half - az) * iz;
    const stepX = Math.abs(CELL * ix);
    const stepZ = Math.abs(CELL * iz);
    let best = 1;
    for (let guard = 0; guard < n * 2 + 2; guard += 1) {
      const k = cj * n + ci;
      for (let q = start[k]!; q < start[k + 1]!; q += 1) {
        const i = items[q]!;
        if (seen[i] === stamp) continue;
        seen[i] = stamp;
        if (dead[i]) continue;
        const o = i * 6;
        let t0 = (b[o]! - ax) * ix;
        let t1 = (b[o + 3]! - ax) * ix;
        let lo = t0 < t1 ? t0 : t1;
        let hi = t0 < t1 ? t1 : t0;
        t0 = (b[o + 1]! - ay) * iy;
        t1 = (b[o + 4]! - ay) * iy;
        if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
        if (t0 > lo) lo = t0;
        if (t1 < hi) hi = t1;
        if (lo > hi) continue;
        t0 = (b[o + 2]! - az) * iz;
        t1 = (b[o + 5]! - az) * iz;
        if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
        if (t0 > lo) lo = t0;
        if (t1 < hi) hi = t1;
        if (lo > hi || hi < 0 || lo >= best) continue;
        best = lo < 0 ? 0 : lo;
        if (any) return best;
      }
      if (ci === ei && cj === ej) break;
      const next = tx < tz ? tx : tz;
      if (next >= best) break;
      if (tx < tz) {
        ci += si;
        tx += stepX;
        if (ci < 0 || ci >= n) break;
      } else {
        cj += sj;
        tz += stepZ;
        if (cj < 0 || cj >= n) break;
      }
    }
    return best;
  }

  /** (x,z) の真下で、fromY 以下のいちばん高い床。地面は 0 */
  floorAt(x: number, z: number, fromY: number, pad = 0): number {
    const { b, dead, start, items } = this;
    const k = this.cell(z) * this.n + this.cell(x);
    let best = 0;
    for (let q = start[k]!; q < start[k + 1]!; q += 1) {
      const i = items[q]!;
      const o = i * 6;
      const top = b[o + 4]!;
      if (dead[i] || top > fromY || top <= best) continue;
      if (x > b[o]! - pad && x < b[o + 3]! + pad && z > b[o + 2]! - pad && z < b[o + 5]! + pad) best = top;
    }
    return best;
  }

  /** 足元 feetY に立った、半径 r、高さ h の体が箱に重ならないか */
  fits(x: number, z: number, feetY: number, h: number, r: number): boolean {
    const { b, dead, start, items, n } = this;
    const stamp = this.nextStamp();
    const i1 = this.cell(x + r);
    const j1 = this.cell(z + r);
    for (let j = this.cell(z - r); j <= j1; j += 1) {
      for (let c = this.cell(x - r); c <= i1; c += 1) {
        const k = j * n + c;
        for (let q = start[k]!; q < start[k + 1]!; q += 1) {
          const i = items[q]!;
          if (this.seen[i] === stamp) continue;
          this.seen[i] = stamp;
          const o = i * 6;
          if (
            !dead[i] &&
            x > b[o]! - r && x < b[o + 3]! + r && z > b[o + 2]! - r && z < b[o + 5]! + r &&
            b[o + 1]! < feetY + h && b[o + 4]! > feetY + 0.02
          ) return false;
        }
      }
    }
    return true;
  }

  /**
   * 足元 feetY から (x,z) へ上がる時に越える天面の高さ。障害物が無ければ feetY、
   * maxTop より高い壁なら Infinity
   */
  stepTop(x: number, z: number, feetY: number, maxTop: number): number {
    const { b, dead, start, items } = this;
    const k = this.cell(z) * this.n + this.cell(x);
    let top = feetY;
    for (let q = start[k]!; q < start[k + 1]!; q += 1) {
      const i = items[q]!;
      const o = i * 6;
      if (dead[i] || b[o + 4]! <= top || b[o + 1]! > feetY + maxTop) continue;
      if (x <= b[o]! || x >= b[o + 3]! || z <= b[o + 2]! || z >= b[o + 5]!) continue;
      top = b[o + 4]!;
      if (top > feetY + maxTop) return Infinity;
    }
    return top;
  }
}
