// 地上の経路場(純ロジック)。ステージの箱から 2m 格子を作り、目標からの距離場で
// 「次に向かう点」を返す。BOTは直進しかしないので、壁の裏の目標へはこれで回り込む。

export interface NavBox {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  /** コライダーを持たない遠景の箱 */
  legacyHorizon?: boolean;
}

export interface NavPoint {
  x: number;
  z: number;
}

const CELL = 2;
const RADIUS = 0.55; // BOTの体(0.35)+余白
const HEAD_M = 1.9; // これより上に浮く箱(まぐさ・屋根)は下を通れる
const FIELD_CACHE = 12;
const MIN_LEAD_M = 4; // 経由点はこれ以上先に置く(近いとBOTが「到着」と見なして歩き回る)
const CHASE_REFRESH_S = 0.4; // 動く目標の距離場を作り直す間隔
const PERCH_MAX_M = 9; // これより高い所に立つ相手のところまでは登らせない
const RAIL_M = 1.2; // 足場の縁の手すりを越えるぶん
const ORTHO = 5;
const DIAG = 7;
const BUCKETS = DIAG + 1;

/** 目標マスからの距離場。必要になったマスの距離まで広げて止め、続きは次に要る時に進める */
interface NavField {
  dist: Int32Array; // まだ届いていないマスは -1
  buckets: number[][];
  next: number; // この距離より手前のマスは確定済み
  pending: number;
}

export class NavGrid {
  private readonly n: number;
  // 隣を見るたびに端を調べずに済むよう、格子の外周に塞がったマスを1列足す
  private readonly w: number;
  private readonly half: number;
  private readonly blocked: Uint8Array;
  // 壁をまたがないかを正確に調べるための、マスに掛かる箱
  private readonly cellBoxes: Array<NavBox[] | undefined>;
  // 歩いて行き来できるマスのまとまり(塞がったマスは 0)
  private readonly area: Int32Array;
  private readonly fields = new Map<number, NavField>();

  /** stepM: この高さ以下の箱は壁にしない(歩いて/よじ登って越えられる) */
  constructor(boxes: readonly NavBox[], private readonly size: number, stepM = 0.4) {
    const n = Math.ceil(size / CELL);
    const w = n + 2;
    this.n = n;
    this.w = w;
    this.half = size / 2;
    this.blocked = new Uint8Array(w * w);
    this.cellBoxes = new Array<NavBox[] | undefined>(w * w);
    for (let i = 0; i < w; i += 1) {
      this.blocked[i] = this.blocked[(w - 1) * w + i] = 1;
      this.blocked[i * w] = this.blocked[i * w + w - 1] = 1;
    }
    for (const box of boxes) {
      if (box.legacyHorizon || box.y + box.h / 2 <= stepM || box.y - box.h / 2 >= HEAD_M) continue;
      // 薄い壁が格子の目を抜けないよう、半幅は最低でもマスの半分を取る
      const hx = Math.max(box.w / 2 + RADIUS, CELL / 2 + 0.01);
      const hz = Math.max(box.d / 2 + RADIUS, CELL / 2 + 0.01);
      for (let j = this.index(box.z - hz); j <= this.index(box.z + hz); j += 1) {
        for (let i = this.index(box.x - hx); i <= this.index(box.x + hx); i += 1) {
          const k = (j + 1) * w + i + 1;
          (this.cellBoxes[k] ??= []).push(box);
          if (Math.abs(this.center(i) - box.x) < hx && Math.abs(this.center(j) - box.z) < hz) {
            this.blocked[k] = 1;
          }
        }
      }
    }
    this.area = this.areas();
  }

  private areas(): Int32Array {
    const { w, blocked } = this;
    const area = new Int32Array(w * w);
    const stack = new Int32Array(w * w);
    let id = 0;
    for (let s = 0; s < area.length; s += 1) {
      if (blocked[s] || area[s]) continue;
      id += 1;
      area[s] = id;
      stack[0] = s;
      let top = 1;
      while (top > 0) {
        top -= 1;
        const k = stack[top]!;
        // 斜めは両脇が空いている時だけ進めるので、つながりは上下左右だけで決まる
        for (let q = 0; q < 4; q += 1) {
          const m = q === 0 ? k - w : q === 1 ? k - 1 : q === 2 ? k + 1 : k + w;
          if (blocked[m] || area[m]) continue;
          area[m] = id;
          stack[top] = m;
          top += 1;
        }
      }
    }
    return area;
  }

  private index(v: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.half) / CELL)));
  }

  private center(i: number): number {
    return (i + 0.5) * CELL - this.half;
  }

  private cellAt(x: number, z: number): number {
    return (this.index(z) + 1) * this.w + this.index(x) + 1;
  }

  isFree(x: number, z: number): boolean {
    return this.blocked[this.cellAt(x, z)] === 0;
  }

  /** 体の幅を見込んで直進できるか */
  private clear(x0: number, z0: number, x1: number, z1: number): boolean {
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.5);
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      if (!this.isFree(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false;
    }
    return true;
  }

  /** 2点の間に壁そのものが無いか(壁際の目標や立ち位置の判定用) */
  private sameSide(x0: number, z0: number, x1: number, z1: number): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 0.25));
    for (let s = 0; s <= steps; s += 1) {
      const x = x0 + ((x1 - x0) * s) / steps;
      const z = z0 + ((z1 - z0) * s) / steps;
      const boxes = this.cellBoxes[this.cellAt(x, z)];
      if (boxes === undefined) continue;
      for (const b of boxes) {
        if (Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2) return false;
      }
    }
    return true;
  }

  /**
   * (x,z)に最も近い空きマス。壁の向こう側は、こちら側に無いときだけ選ぶ。
   * area を渡すと、そのまとまりのマスだけから選ぶ。
   */
  private nearestFree(x: number, z: number, reach: number, area = 0): number {
    const { n, w } = this;
    const ci = this.index(x);
    const cj = this.index(z);
    let best = Infinity;
    let out = -1;
    // 近い輪から外へ見ていき、残りの輪に今より近いマスがあり得なくなったら止める。
    // 同じ距離なら番号の小さいマスを採る
    for (let r = 0; r <= reach && (r - 0.5) * CELL - 1e-6 <= best; r += 1) {
      for (let j = Math.max(0, cj - r); j <= Math.min(n - 1, cj + r); j += 1) {
        const edge = j === cj - r || j === cj + r;
        const dz = this.center(j) - z;
        for (let i = ci - r; i <= ci + r; i += edge || r === 0 ? 1 : 2 * r) {
          if (i < 0 || i >= n) continue;
          const k = (j + 1) * w + i + 1;
          if (this.blocked[k] || (area !== 0 && this.area[k] !== area)) continue;
          let d = Math.hypot(this.center(i) - x, dz);
          if (d > best || (d === best && k > out)) continue;
          if (!this.sameSide(x, z, this.center(i), this.center(j))) d += reach * CELL * 2;
          if (d < best || (d === best && k < out)) {
            best = d;
            out = k;
          }
        }
      }
    }
    return out;
  }

  private field(goal: number): NavField {
    let f = this.fields.get(goal);
    if (f) return f;
    if (this.fields.size >= FIELD_CACHE) {
      // 古い場の入れ物を使い回す
      const oldest = this.fields.keys().next().value!;
      f = this.fields.get(oldest)!;
      this.fields.delete(oldest);
      f.dist.fill(-1);
      for (const bucket of f.buckets) bucket.length = 0;
    } else {
      f = {
        dist: new Int32Array(this.w * this.w).fill(-1),
        buckets: Array.from({ length: BUCKETS }, () => []),
        next: 0,
        pending: 0,
      };
    }
    f.dist[goal] = 0;
    f.buckets[0]!.push(goal);
    f.next = 0;
    f.pending = 1;
    this.fields.set(goal, f);
    return f;
  }

  /** k と、k より目標に近い全部のマスの距離を確定させる(k=-1 なら全部)。辺が小さい整数なのでバケツで解く */
  private settle(f: NavField, k: number): void {
    const { w, blocked } = this;
    const { dist, buckets } = f;
    while (f.pending > 0 && (k < 0 || dist[k]! < 0 || dist[k]! >= f.next)) {
      const d = f.next;
      const bucket = buckets[d % BUCKETS]!;
      const ortho = buckets[(d + ORTHO) % BUCKETS]!;
      const diag = buckets[(d + DIAG) % BUCKETS]!;
      f.pending -= bucket.length;
      f.next = d + 1;
      for (let q = 0; q < bucket.length; q += 1) {
        const c = bucket[q]!;
        if (dist[c] !== d) continue;
        for (let b = -w; b <= w; b += w) {
          for (let a = -1; a <= 1; a += 1) {
            const m = c + b + a;
            if (blocked[m]) continue;
            const slant = a !== 0 && b !== 0;
            if (slant && (blocked[c + a] || blocked[c + b])) continue;
            const nd = d + (slant ? DIAG : ORTHO);
            if (dist[m]! >= 0 && dist[m]! <= nd) continue;
            dist[m] = nd;
            (slant ? diag : ortho).push(m);
            f.pending += 1;
          }
        }
      }
      bucket.length = 0;
    }
  }

  /** 皆が向かう拠点の距離場を、試合の最初のティックに固めず準備中に作っておく */
  prepare(gx: number, gz: number): void {
    const goal = this.nearestFree(gx, gz, 8);
    if (goal >= 0) this.settle(this.field(goal), -1);
  }

  /** (x,z)から(gx,gz)まで歩ける道があるか */
  reachable(x: number, z: number, gx: number, gz: number): boolean {
    const goal = this.nearestFree(gx, gz, 8);
    const start = this.nearestFree(x, z, 2);
    return goal >= 0 && start >= 0 && this.area[goal] === this.area[start];
  }

  /**
   * 目標(gx,gz)へ回り込むための次の点。直進してよい(または道が無い)なら null。
   * fx,fz は距離場を作る位置(動く目標では少し前の位置でよい)。
   */
  waypoint(x: number, z: number, gx: number, gz: number, fx = gx, fz = gz): NavPoint | null {
    if (this.clear(x, z, gx, gz)) return null;
    if (Math.hypot(gx - x, gz - z) < MIN_LEAD_M && this.sameSide(x, z, gx, gz)) return null;
    const goal = this.nearestFree(fx, fz, 8);
    if (goal < 0) return null;
    const { w, blocked } = this;
    const area = this.area[goal]!;
    let k = this.cellAt(x, z);
    if (this.area[k] !== area) k = this.nearestFree(x, z, 2, area);
    if (k < 0) return null;
    const field = this.field(goal);
    this.settle(field, k);
    const { dist } = field;
    let wx = this.center((k % w) - 1);
    let wz = this.center(Math.floor(k / w) - 1);
    for (let s = 0; s < 16; s += 1) {
      let next = k;
      for (let b = -w; b <= w; b += w) {
        for (let a = -1; a <= 1; a += 1) {
          const m = k + b + a;
          // 角の斜め抜けは不可
          if (blocked[m] || (a !== 0 && b !== 0 && (blocked[k + a] || blocked[k + b]))) continue;
          if (dist[m]! >= 0 && dist[m]! < dist[next]!) next = m;
        }
      }
      if (next === k) break;
      k = next;
      const cx = this.center((k % w) - 1);
      const cz = this.center(Math.floor(k / w) - 1);
      if (s > 0 && !this.clear(x, z, cx, cz)) break;
      wx = cx;
      wz = cz;
    }
    // 目標の隣まで来ていれば直進させる
    if (dist[k] === 0 && this.sameSide(x, z, gx, gz)) return null;
    const len = Math.hypot(wx - x, wz - z);
    if (len > 0.01 && len < MIN_LEAD_M) {
      wx = x + ((wx - x) / len) * MIN_LEAD_M;
      wz = z + ((wz - z) / len) * MIN_LEAD_M;
    }
    return { x: wx, z: wz };
  }

  /**
   * 中心が建物に埋まった拠点を、立てる場所へずらす。from(スポーン)から歩ける点に限る。
   * 半分以上が空いていて道があれば、元の座標のまま。
   */
  openSpot(x: number, z: number, radius: number, from: NavPoint): NavPoint {
    const open = (cx: number, cz: number): number => {
      let ok = 0;
      let all = 0;
      for (let a = -radius; a <= radius; a += 1) {
        for (let b = -radius; b <= radius; b += 1) {
          if (Math.hypot(a, b) > radius) continue;
          all += 1;
          if (this.isFree(cx + a, cz + b)) ok += 1;
        }
      }
      return ok / all;
    };
    if (open(x, z) >= 0.5 && this.reachable(from.x, from.z, x, z)) return { x, z };
    const edge = this.size / 2 - 8;
    for (let r = 2; r <= 40; r += 2) {
      for (let s = 0; s < 16; s += 1) {
        const a = (s / 16) * Math.PI * 2;
        const cx = x + Math.cos(a) * r;
        const cz = z + Math.sin(a) * r;
        if (Math.abs(cx) > edge || Math.abs(cz) > edge || open(cx, cz) < 0.9) continue;
        if (this.reachable(from.x, from.z, cx, cz)) return { x: cx, z: cz };
      }
    }
    return { x, z };
  }
}

/**
 * よじ登れる群れが動く相手を追うための経路場。相手が高い足場に立っている間は、
 * そこまで登れるものとして道を引く(足場の上が安全地帯にならないように)。
 */
export class ChaseNav {
  private readonly low: NavGrid;
  private high: NavGrid | null = null;
  private highTop = 0;
  private goalX = 0;
  private goalZ = 0;
  private goalUntil = -Infinity;
  /** 登ってよい足元の高さ(m)。相手が普段の登坂で届く高さにいる間は undefined */
  climbTopY: number | undefined;

  /** stepM: 相手の高さに関わらず登れる高さ */
  constructor(
    private readonly boxes: readonly NavBox[],
    private readonly size: number,
    private readonly stepM: number,
  ) {
    this.low = new NavGrid(boxes, size, stepM);
  }

  /** 相手が立っている足場の高さを伝える(跳んでいる間は呼ばない) */
  standAt(feetY: number): void {
    if (feetY <= this.stepM || feetY > PERCH_MAX_M) {
      this.climbTopY = undefined;
      return;
    }
    // 格子の作り直しを減らすため 0.5m 刻みにする
    const top = Math.ceil((feetY + RAIL_M) * 2) / 2;
    if (top !== this.highTop) {
      this.high = new NavGrid(this.boxes, this.size, top);
      this.highTop = top;
    }
    this.climbTopY = top;
  }

  /** (x,z)から相手(gx,gz)へ回り込むための次の点。直進してよいなら null */
  waypoint(x: number, z: number, gx: number, gz: number, nowS: number): NavPoint | null {
    if (nowS >= this.goalUntil) {
      this.goalX = gx;
      this.goalZ = gz;
      this.goalUntil = nowS + CHASE_REFRESH_S;
    }
    const grid = (this.climbTopY !== undefined && this.high) || this.low;
    return grid.waypoint(x, z, gx, gz, this.goalX, this.goalZ);
  }
}
