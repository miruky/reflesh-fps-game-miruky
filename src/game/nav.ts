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

/** 経路の格子の1マス(m)。戸口の中心をマスの中心に合わせると、狭い戸口でも経路が通る */
export const NAV_CELL_M = 2;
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
const VAULT_COST = 3.5; // 低い壁を1マス越える手間(m)。これより短い遠回りなら歩いて避ける
const EDGE_COST = 0.25; // 壁ぎわを擦って歩かせない
const LANE_M = 7; // 道の好みを変える区画の大きさ

/** 目標マスからの距離場。必要になったマスの距離まで広げて止め、続きは次に要る時に進める */
interface NavField {
  dist: Int32Array; // まだ届いていないマスは -1
  buckets: number[][];
  next: number; // この距離より手前のマスは確定済み
  pending: number;
}

/** findPath の好み。どれも省略できる */
export interface PathStyle {
  /** 個体の種。同じ目的地でも個体ごとに通る道を変える */
  seed?: number;
  /** 道の散らばり(0=最短だけ) */
  spread?: number;
  /** この相手の正面を避ける(回り込み用)。fx,fz は相手の向き */
  watcher?: { x: number; z: number; fx: number; fz: number } | null;
  /** 仲間が倒された所などの危なさ */
  danger?: { at(x: number, z: number): number } | null;
  /** 調べるマスの上限。越えたら、いちばん近づけた所までの道を返す */
  maxNodes?: number;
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
  // 乗り越えれば通れるマスは 1、壁ぎわのマスは 2(ビット)
  private readonly trait: Uint8Array;
  private search: PathSearch | null = null;
  private widest: number | undefined;
  // 探している道の条件と、いちばん近づけたマス
  private readonly run = {
    x: 0, z: 0, goal: 0, gi: 0, gj: 0, seed: 0, spread: 0, eager: 0, maxNodes: 0, near: 0, nearH: 0,
    danger: null as PathStyle['danger'] | null, watched: false, wx: 0, wz: 0, wfx: 0, wfz: 0,
  };
  /** 今の探索で調べたマスの数 */
  visited = 0;

  /**
   * stepM: この高さ以下の箱は壁にしない(歩いて/よじ登って越えられる)。
   * vaultM: stepM より高くこの高さ以下の箱は、手間をかければ越えられるマスにする
   */
  constructor(
    boxes: readonly NavBox[],
    private readonly size: number,
    stepM = 0.4,
    vaultM = 0,
    private readonly cell = NAV_CELL_M,
  ) {
    const CELL = cell;
    const n = Math.ceil(size / CELL);
    const w = n + 2;
    this.n = n;
    this.w = w;
    this.half = size / 2;
    this.blocked = new Uint8Array(w * w);
    this.trait = new Uint8Array(w * w);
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
          const covers = Math.abs(this.center(i) - box.x) < hx && Math.abs(this.center(j) - box.z) < hz;
          if (box.y + box.h / 2 <= vaultM) {
            if (covers) this.trait[k] = 1;
            continue;
          }
          (this.cellBoxes[k] ??= []).push(box);
          if (covers) this.blocked[k] = 1;
        }
      }
    }
    for (let k = w + 1; k < w * (w - 1) - 1; k += 1) {
      if (this.blocked[k]) continue;
      if (this.blocked[k - 1] || this.blocked[k + 1] || this.blocked[k - w] || this.blocked[k + w]) this.trait[k]! |= 2;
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
    return Math.max(0, Math.min(this.n - 1, Math.floor((v + this.half) / this.cell)));
  }

  private center(i: number): number {
    return (i + 0.5) * this.cell - this.half;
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

  /** 乗り越えも無しに、まっすぐ歩けるか */
  walkable(x0: number, z0: number, x1: number, z1: number): boolean {
    const step = this.cell * 0.5;
    const steps = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step);
    for (let s = 1; s <= steps; s += 1) {
      const t = s / steps;
      const k = this.cellAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t);
      if (this.blocked[k] || this.trait[k]! & 1) return false;
    }
    return true;
  }

  /** 立てる場所か(乗り越える箱の上は含まない) */
  isOpen(x: number, z: number): boolean {
    const k = this.cellAt(x, z);
    return !this.blocked[k] && !(this.trait[k]! & 1);
  }

  /** 歩いて行き来できるまとまりの番号。塞がった所は 0 */
  areaAt(x: number, z: number): number {
    return this.area[this.cellAt(x, z)]!;
  }

  /** いちばん広いまとまりの番号 */
  get mainArea(): number {
    return (this.widest ??= this.findWidest());
  }

  private findWidest(): number {
    const counts = new Map<number, number>();
    let best = 0;
    for (const id of this.area) {
      if (id === 0) continue;
      const c = (counts.get(id) ?? 0) + 1;
      counts.set(id, c);
      if (c > (counts.get(best) ?? 0)) best = id;
    }
    return best;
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
    const { n, w, cell: CELL } = this;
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

  /** (x,z)にいちばん近い、地面を歩いて行ける点 */
  nearestOpen(x: number, z: number): NavPoint | null {
    const k = this.nearestFree(x, z, 10, this.mainArea);
    return k < 0 ? null : { x: this.center((k % this.w) - 1), z: this.center(Math.floor(k / this.w) - 1) };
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
   * (x,z)から(gx,gz)までの道を、折れ曲がる点の並び(x,z,x,z,…)で out に書き、点の数を返す。
   * 道が無い、または既に着いていれば 0。個体ごとの好みは style で渡す。
   */
  findPath(x: number, z: number, gx: number, gz: number, out: Float32Array, style: PathStyle = {}): number {
    if (!this.beginPath(x, z, gx, gz, style)) return 0;
    this.stepPath(Infinity);
    return this.endPath(out);
  }

  /**
   * findPath を何ティックかに分けて進める形。beginPath が true なら、stepPath が true を返すまで呼び、
   * endPath で道を受け取る。作業場所は格子に1つなので、終わるまで次の道は探せない。
   */
  beginPath(x: number, z: number, gx: number, gz: number, style: PathStyle = {}): boolean {
    const { w, area, run } = this;
    const goal = this.nearestFree(gx, gz, 6);
    if (goal < 0) return false;
    let from = this.cellAt(x, z);
    if (area[from] !== area[goal]) from = this.nearestFree(x, z, 3, area[goal]!);
    if (from < 0 || from === goal) return false;
    const q = (this.search ??= new PathSearch(w * w));
    q.begin();
    run.x = x;
    run.z = z;
    run.goal = goal;
    run.gi = goal % w;
    run.gj = (goal / w) | 0;
    run.seed = style.seed ?? 0;
    run.spread = style.spread ?? 0;
    run.danger = style.danger ?? null;
    run.maxNodes = style.maxNodes ?? 6000;
    // 道の好みで増える分と、少し強気の見積もり。最短でなくてよいので、調べるマスを減らす
    run.eager = this.cell * (1 + run.spread * 0.5) * 1.35;
    run.near = from;
    run.nearH = Infinity;
    // 探している間に相手が動いても、始めた時の位置で通す
    const { watcher } = style;
    run.watched = !!watcher;
    if (watcher) {
      run.wx = watcher.x;
      run.wz = watcher.z;
      run.wfx = watcher.fx;
      run.wfz = watcher.fz;
    }
    q.push(from, 0, this.guess(from), -1);
    this.visited = 0;
    return true;
  }

  private guess(k: number): number {
    const { w, run } = this;
    const a = Math.abs((k % w) - run.gi);
    const b = Math.abs(((k / w) | 0) - run.gj);
    return (a > b ? a + b * 0.4142 : b + a * 0.4142) * run.eager;
  }

  /** 途中の探索を、多くても nodes マスだけ進める。探し終わったら true */
  stepPath(nodes: number): boolean {
    const { w, blocked, trait, cell, run } = this;
    const q = this.search!;
    const { goal, seed, spread, danger, watched, wx, wz, wfx, wfz } = run;
    const lane = Math.max(1, Math.round(LANE_M / cell));
    const stop = Math.min(this.visited + nodes, run.maxNodes);
    for (; this.visited < stop; this.visited += 1) {
      const k = q.pop();
      if (k < 0) return true;
      const h = this.guess(k);
      if (h < run.nearH) {
        run.nearH = h;
        run.near = k;
      }
      if (k === goal) return true;
      const g = q.cost(k);
      for (let b = -1; b <= 1; b += 1) {
        for (let a = -1; a <= 1; a += 1) {
          if (a === 0 && b === 0) continue;
          const m = k + b * w + a;
          if (blocked[m] || q.closed(m)) continue;
          const slant = a !== 0 && b !== 0;
          if (slant && (blocked[k + a] || blocked[k + b * w])) continue;
          const t = trait[m]!;
          let c = slant ? cell * 1.4142 : cell;
          if (t & 1) {
            // 乗り越えはまっすぐ。斜めに箱の角へ掛けない
            if (slant) continue;
            c += VAULT_COST;
          }
          if (t & 2) c += EDGE_COST * cell;
          const mi = m % w;
          const mj = (m / w) | 0;
          if (spread > 0) c *= 1 + spread * laneBias(seed, (mi / lane) | 0, (mj / lane) | 0);
          if (watched || danger) {
            const mx = (mi - 0.5) * cell - this.half;
            const mz = (mj - 0.5) * cell - this.half;
            if (watched) {
              const ex = mx - wx;
              const ez = mz - wz;
              const d2 = ex * ex + ez * ez;
              const dot = ex * wfx + ez * wfz;
              if (d2 < 1600 && dot > 0 && dot * dot > d2 * 0.25) c *= 3;
            }
            if (danger) c *= 1 + danger.at(mx, mz);
          }
          const ng = g + c;
          if (q.better(m, ng)) q.push(m, ng, ng + this.guess(m), k);
        }
      }
    }
    return this.visited >= run.maxNodes;
  }

  /** 探し終わった道を out に書き、点の数を返す */
  endPath(out: Float32Array): number {
    const { w, run } = this;
    const q = this.search!;
    // 終点から逆にたどって、まっすぐ歩ける点は飛ばす
    const chain = q.chain;
    let len = 0;
    for (let k = run.near; k >= 0 && len < chain.length; k = q.parent(k)) {
      chain[len] = k;
      len += 1;
    }
    let points = 0;
    let cx = run.x;
    let cz = run.z;
    const cap = out.length >> 1;
    for (let i = len - 2; i >= 0 && points < cap; i -= 1) {
      const k = chain[i]!;
      const nx = this.center((k % w) - 1);
      const nz = this.center(((k / w) | 0) - 1);
      if (i > 0) {
        const after = chain[i - 1]!;
        if (this.walkable(cx, cz, this.center((after % w) - 1), this.center(((after / w) | 0) - 1))) continue;
      }
      out[points * 2] = nx;
      out[points * 2 + 1] = nz;
      points += 1;
      cx = nx;
      cz = nz;
    }
    return points;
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

/** 区画ごとの道の好み。0..1 */
function laneBias(seed: number, i: number, j: number): number {
  let h = Math.imul(i + 374761393, 668265263) ^ Math.imul(j + 1274126177, 2147483647 ^ seed);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 0xffff) / 0xffff;
}

/** A* の作業場所。呼ぶたびに作り直さないよう、格子ごとに1つだけ持つ */
class PathSearch {
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly mark: Uint32Array;
  private readonly done: Uint32Array;
  private readonly heap: Int32Array;
  private readonly key: Float32Array;
  private size = 0;
  private turn = 0;
  readonly chain = new Int32Array(1024);

  constructor(cells: number) {
    this.g = new Float32Array(cells);
    this.from = new Int32Array(cells);
    this.mark = new Uint32Array(cells);
    this.done = new Uint32Array(cells);
    this.heap = new Int32Array(32768);
    this.key = new Float32Array(32768);
  }

  begin(): void {
    this.turn += 1;
    this.size = 0;
  }

  cost(k: number): number {
    return this.g[k]!;
  }

  parent(k: number): number {
    return this.from[k]!;
  }

  closed(k: number): boolean {
    return this.done[k] === this.turn;
  }

  better(k: number, g: number): boolean {
    return this.mark[k] !== this.turn || g < this.g[k]! - 1e-4;
  }

  push(k: number, g: number, f: number, parent: number): void {
    if (this.size >= this.heap.length) return;
    this.mark[k] = this.turn;
    this.g[k] = g;
    this.from[k] = parent;
    const { heap, key } = this;
    let i = this.size;
    this.size += 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (key[up]! <= f) break;
      heap[i] = heap[up]!;
      key[i] = key[up]!;
      i = up;
    }
    heap[i] = k;
    key[i] = f;
  }

  /** いちばん有望なマスを取り出す。無ければ -1 */
  pop(): number {
    const { heap, key } = this;
    while (this.size > 0) {
      const k = heap[0]!;
      this.size -= 1;
      const last = heap[this.size]!;
      const f = key[this.size]!;
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= this.size) break;
        if (c + 1 < this.size && key[c + 1]! < key[c]!) c += 1;
        if (key[c]! >= f) break;
        heap[i] = heap[c]!;
        key[i] = key[c]!;
        i = c;
      }
      heap[i] = last;
      key[i] = f;
      if (this.done[k] === this.turn) continue;
      this.done[k] = this.turn;
      return k;
    }
    return -1;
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
