// 表彰の場所探し。平らで、3人が並べて、カメラが回れて、後ろが抜けている所を、試合の地形へレイを飛ばして選ぶ。
// 一度に全部調べると止まるので、少しずつ進められる形にしてある。

/** (x,y,z) から (dx,dy,dz)(長さ1)へ、当たるまでの距離。無ければ max */
export type StandProbe = (x: number, y: number, z: number, dx: number, dy: number, dz: number, max: number) => number;

export interface StandInput {
  /** 立てる候補。y は床より少し上なら大体でよい */
  readonly spots: readonly (readonly [number, number, number])[];
  /** 遠くの大きな建物の中心 */
  readonly landmarks: readonly (readonly [number, number, number])[];
  /** 太陽の方を向く長さ1の向き */
  readonly sun: readonly [number, number, number];
  /** ステージの半分の長さ */
  readonly half: number;
  /** 近寄らない円(拠点の輪など): x, z, 半径 */
  readonly avoid: readonly (readonly [number, number, number])[];
  readonly probe: StandProbe;
}

export interface Stand {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 兵士が向く向き。カメラはこの側に立つ */
  readonly yaw: number;
  readonly score: number;
  /** 屋根の下か */
  readonly covered: boolean;
  /** 日が当たるか */
  readonly sunny: boolean;
}

/** 表彰で使うカメラの弧。ここまで空いていれば、回っている間に壁へ入らない */
export const ARC = { radius: 6.1, spread: 0.36, height: 1.5 } as const;
/** 並びの横幅の半分と、奥行き */
export const LINE = { half: 1.9, depth: 1.3 } as const;
const TURNS = 16;

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** 1か所を調べる。向きごとに点を付け、いちばん良い向きを返す。立てなければ null */
export function judgeStand(input: StandInput, [sx, sy, sz]: readonly [number, number, number]): Stand | null {
  const { probe, half, sun, landmarks } = input;
  for (const [ax, az, r] of input.avoid) if (Math.hypot(sx - ax, sz - az) < r + 2.5) return null;
  if (Math.max(Math.abs(sx), Math.abs(sz)) > half - 3) return null;
  const eye = sy + 1.5;
  const drop = probe(sx, eye, sz, 0, -1, 0, 4);
  if (drop < 0.7 || drop >= 4) return null;
  const y = eye - drop;
  // 足元の平らさ。並ぶ幅と、少し手前まで
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const d = probe(sx + Math.cos(a) * 1.7, y + 1.5, sz + Math.sin(a) * 1.7, 0, -1, 0, 3);
    if (Math.abs(d - 1.5) > 0.14) return null;
    // 腰の高さで体が入る
    if (probe(sx, y + 0.9, sz, Math.cos(a), 0, Math.sin(a), LINE.half + 0.5) < LINE.half + 0.5) return null;
  }
  const covered = probe(sx, y + 2, sz, 0, 1, 0, 14) < 14;
  const sunny = !covered && sun[1] > 0.05 && probe(sx, y + 1.6, sz, sun[0], sun[1], sun[2], 120) >= 120;
  const sunFlat = Math.hypot(sun[0], sun[2]) || 1;
  const common = (covered ? -0.8 : 0) + (sunny ? 0.8 : 0) + 0.35 * (1 - Math.hypot(sx, sz) / half);

  let best: Stand | null = null;
  for (let i = 0; i < TURNS; i += 1) {
    const yaw = (i / TURNS) * Math.PI * 2;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    let open = true;
    for (const turn of [0, ARC.spread, -ARC.spread]) {
      const c = Math.cos(turn), s = Math.sin(turn);
      const dx = fx * c - fz * s, dz = fx * s + fz * c;
      if (probe(sx, y + ARC.height, sz, dx, 0, dz, ARC.radius + 0.5) < ARC.radius + 0.5) { open = false; break; }
      // カメラの足元が大きく落ちていたり、盛り上がっていたりしない
      const floor = probe(sx + dx * ARC.radius, y + ARC.height, sz + dz * ARC.radius, 0, -1, 0, 4);
      if (floor < 0.7) { open = false; break; }
    }
    if (!open) continue;
    // 目より低い樽や俵も、カメラの前にあると体を隠す。並びの両端へ向けて、弧の端と中央から膝の高さを調べる
    let hidden = 0;
    for (const turn of [0, ARC.spread, -ARC.spread]) {
      const c = Math.cos(turn), s = Math.sin(turn);
      const px = sx + (fx * c - fz * s) * ARC.radius, pz = sz + (fx * s + fz * c) * ARC.radius;
      for (const side of [-1, 0, 1]) {
        const tx = sx - fz * side * (LINE.half + 0.5) - px, tz = sz + fx * side * (LINE.half + 0.5) - pz;
        const len = Math.hypot(tx, tz);
        if (probe(px, y + 0.5, pz, tx / len, 0, tz / len, len) < len - 0.2) hidden += 1;
      }
    }
    // カメラから見た背景の奥行き。左右にも少し振って、壁際を避ける
    let depth = 0;
    for (const turn of [0, 0.3, -0.3]) {
      const c = Math.cos(turn), s = Math.sin(turn);
      const dx = -(fx * c - fz * s), dz = -(fx * s + fz * c);
      const free = probe(sx, y + 1.7, sz, dx, 0.06, dz, 70);
      if (turn === 0 && free < 3.2) { depth = -1; break; }
      depth += clamp01((free - 3) / 30) / 3;
    }
    if (depth < 0) continue;
    let score = common + depth * 1.3 - hidden * 0.7;
    const cx = sx + fx * ARC.radius, cz = sz + fz * ARC.radius;
    let seen = 0;
    for (const [lx, ly, lz] of landmarks) {
      const dx = lx - cx, dz = lz - cz;
      const flat = Math.hypot(dx, dz) || 1;
      const off = Math.acos(Math.max(-1, Math.min(1, (-(dx * fx) - dz * fz) / flat)));
      if (off > 0.62) continue;
      const dy = ly - (y + 1.3);
      const len = Math.hypot(flat, dy);
      if (probe(cx, y + 1.3, cz, dx / len, dy / len, dz / len, Math.min(len, 90)) < Math.min(len - 25, 90)) continue;
      // 真後ろだと3人に隠れるので、少し横にずれた所がいちばん良い
      seen = Math.max(seen, 1 - Math.abs(off - 0.24) / 0.5);
    }
    score += seen * 1.5;
    if (sun[1] > 0.05) {
      const front = (fx * sun[0] + fz * sun[2]) / sunFlat;
      score += front > 0 ? 0.7 * (1 - Math.abs(front - 0.6)) : front * 0.6;
    }
    if (!best || score > best.score) best = { x: sx, y, z: sz, yaw, score, covered, sunny };
  }
  return best;
}

/** 候補を順に調べる。step を毎フレーム呼び、done になったら best を使う */
export class StandSearch {
  best: Stand | null = null;
  private at = 0;
  constructor(private readonly input: StandInput) {}

  get done(): boolean {
    return this.at >= this.input.spots.length;
  }

  /** budgetMs を使い切るか、候補が尽きるまで進める。1か所は必ず調べる */
  step(budgetMs: number, now: () => number = () => performance.now()): void {
    const until = now() + budgetMs;
    while (!this.done) {
      const spot = this.input.spots[this.at]!;
      this.at += 1;
      const stand = judgeStand(this.input, spot);
      if (stand && (!this.best || stand.score > this.best.score)) this.best = stand;
      if (now() >= until) return;
    }
  }
}

/** ステージ全体に散らした候補。近い順ではなく、先に調べる物ほど期待が持てる並びにする */
export function standSpots(half: number, seeds: readonly (readonly [number, number, number])[]): [number, number, number][] {
  const out: [number, number, number][] = [];
  const add = (x: number, y: number, z: number): void => {
    if (out.every((p) => Math.hypot(p[0] - x, p[2] - z) > 5)) out.push([x, y, z]);
  };
  for (const [x, y, z] of seeds) {
    add(x, y, z);
    add(x * 0.82, y, z * 0.82);
  }
  // 粗い目から細かい目へ。途中で時間が切れても、全体を見た後になる
  for (const step of [0.44, 0.22]) {
    for (let gx = -2; gx <= 2; gx += 1) for (let gz = -2; gz <= 2; gz += 1) add(gx * step * half * 0.95, 0, gz * step * half * 0.95);
  }
  return out;
}
