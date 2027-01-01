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

export class NavGrid {
  private readonly n: number;
  private readonly blocked: Uint8Array;
  // 壁をまたがないかを正確に調べるための、マスに掛かる箱
  private readonly cellBoxes: Array<NavBox[] | undefined>;
  private readonly fields = new Map<number, Int32Array>();

  /** stepM: この高さ以下の箱は壁にしない(歩いて/よじ登って越えられる) */
  constructor(boxes: readonly NavBox[], private readonly size: number, stepM = 0.4) {
    this.n = Math.ceil(size / CELL);
    this.blocked = new Uint8Array(this.n * this.n);
    this.cellBoxes = new Array<NavBox[] | undefined>(this.n * this.n);
    for (const box of boxes) {
      if (box.legacyHorizon || box.y + box.h / 2 <= stepM || box.y - box.h / 2 >= HEAD_M) continue;
      // 薄い壁が格子の目を抜けないよう、半幅は最低でもマスの半分を取る
      const hx = Math.max(box.w / 2 + RADIUS, CELL / 2 + 0.01);
      const hz = Math.max(box.d / 2 + RADIUS, CELL / 2 + 0.01);
      for (let j = this.index(box.z - hz); j <= this.index(box.z + hz); j += 1) {
        for (let i = this.index(box.x - hx); i <= this.index(box.x + hx); i += 1) {
          const k = j * this.n + i;
          (this.cellBoxes[k] ??= []).push(box);
          if (Math.abs(this.center(i) - box.x) < hx && Math.abs(this.center(j) - box.z) < hz) {
            this.blocked[k] = 1;
          }
        }
      }
    }
  }

  private index(v: number): number {
    return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.size / 2) / CELL)));
  }

  private center(i: number): number {
    return (i + 0.5) * CELL - this.size / 2;
  }

  private cellAt(x: number, z: number): number {
    return this.index(z) * this.n + this.index(x);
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
      for (const b of this.cellBoxes[this.cellAt(x, z)] ?? []) {
        if (Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2) return false;
      }
    }
    return true;
  }

  /** (x,z)に最も近い空きマス。壁の向こう側は、こちら側に無いときだけ選ぶ */
  private nearestFree(x: number, z: number, reach: number, field?: Int32Array): number {
    const ci = this.index(x);
    const cj = this.index(z);
    let best = Infinity;
    let out = -1;
    for (let j = Math.max(0, cj - reach); j <= Math.min(this.n - 1, cj + reach); j += 1) {
      for (let i = Math.max(0, ci - reach); i <= Math.min(this.n - 1, ci + reach); i += 1) {
        const k = j * this.n + i;
        if (this.blocked[k] || (field && field[k]! < 0)) continue;
        let d = Math.hypot(this.center(i) - x, this.center(j) - z);
        if (d >= best) continue;
        if (!this.sameSide(x, z, this.center(i), this.center(j))) d += reach * CELL * 2;
        if (d < best) {
          best = d;
          out = k;
        }
      }
    }
    return out;
  }

  /** k の隣へ進めるか(角の斜め抜けは不可) */
  private neighbor(k: number, a: number, b: number): number {
    const n = this.n;
    const i = (k % n) + a;
    const j = Math.floor(k / n) + b;
    if (i < 0 || j < 0 || i >= n || j >= n) return -1;
    const m = j * n + i;
    if (this.blocked[m]) return -1;
    if (a !== 0 && b !== 0 && (this.blocked[k + a] || this.blocked[k + b * n])) return -1;
    return m;
  }

  /** 目標マスからの距離(届かないマスは -1)。辺が小さい整数なのでバケツで解く */
  private field(goal: number): Int32Array {
    const hit = this.fields.get(goal);
    if (hit) return hit;
    const dist = new Int32Array(this.n * this.n).fill(-1);
    const buckets: number[][] = Array.from({ length: DIAG + 1 }, () => []);
    dist[goal] = 0;
    buckets[0]!.push(goal);
    let pending = 1;
    for (let d = 0; pending > 0; d += 1) {
      const bucket = buckets[d % buckets.length]!;
      for (const k of bucket) {
        pending -= 1;
        if (dist[k] !== d) continue;
        for (let b = -1; b <= 1; b += 1) {
          for (let a = -1; a <= 1; a += 1) {
            if (a === 0 && b === 0) continue;
            const m = this.neighbor(k, a, b);
            if (m < 0) continue;
            const nd = d + (a !== 0 && b !== 0 ? DIAG : ORTHO);
            if (dist[m]! >= 0 && dist[m]! <= nd) continue;
            dist[m] = nd;
            buckets[nd % buckets.length]!.push(m);
            pending += 1;
          }
        }
      }
      bucket.length = 0;
    }
    if (this.fields.size >= FIELD_CACHE) this.fields.delete(this.fields.keys().next().value!);
    this.fields.set(goal, dist);
    return dist;
  }

  /** (x,z)から(gx,gz)まで歩ける道があるか */
  reachable(x: number, z: number, gx: number, gz: number): boolean {
    const goal = this.nearestFree(gx, gz, 8);
    const start = this.nearestFree(x, z, 2);
    return goal >= 0 && start >= 0 && this.field(goal)[start]! >= 0;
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
    const field = this.field(goal);
    let k = this.cellAt(x, z);
    if (this.blocked[k] || field[k]! < 0) k = this.nearestFree(x, z, 2, field);
    if (k < 0) return null;
    const n = this.n;
    let wx = this.center(k % n);
    let wz = this.center(Math.floor(k / n));
    for (let s = 0; s < 16; s += 1) {
      let next = k;
      for (let b = -1; b <= 1; b += 1) {
        for (let a = -1; a <= 1; a += 1) {
          const m = this.neighbor(k, a, b);
          if (m >= 0 && field[m]! >= 0 && field[m]! < field[next]!) next = m;
        }
      }
      if (next === k) break;
      k = next;
      const cx = this.center(k % n);
      const cz = this.center(Math.floor(k / n));
      if (s > 0 && !this.clear(x, z, cx, cz)) break;
      wx = cx;
      wz = cz;
    }
    // 目標の隣まで来ていれば直進させる
    if (field[k] === 0 && this.sameSide(x, z, gx, gz)) return null;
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
