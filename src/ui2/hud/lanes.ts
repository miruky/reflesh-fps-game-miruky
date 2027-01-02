// 同時に起きた知らせを、場所ごとに1つずつ出すための順番待ち。時間は試合の時計で進むので、ポーズ中は止まる。

interface Waiting<T> {
  readonly item: T;
  readonly rank: number;
  readonly hold: number;
}

export interface LaneOptions {
  /** 待てる数。あふれたら価値の低い物から捨てる */
  readonly max: number;
  /** 消えてから次を出すまでの秒 */
  readonly gap: number;
  /** 後ろが待っている時に縮める表示の秒 */
  readonly rush: number;
}

export type LaneChange = 'show' | 'hide' | null;

export class Lane<T> {
  current: T | null = null;
  private waiting: Waiting<T>[] = [];
  private hold = 0;
  private age = 0;
  private rest = 0;

  constructor(private readonly options: LaneOptions) {}

  get size(): number {
    return this.waiting.length;
  }

  push(item: T, hold: number, rank = 0): void {
    this.waiting.push({ item, hold, rank });
    if (this.waiting.length <= this.options.max) return;
    let low = 0;
    for (let i = 1; i < this.waiting.length; i += 1) if (this.waiting[i]!.rank < this.waiting[low]!.rank) low = i;
    this.waiting.splice(low, 1);
  }

  /** 今出ている物を、順番を待たずに入れ替える */
  replace(item: T, hold: number): void {
    this.current = item;
    this.hold = hold;
    this.age = 0;
  }

  /** 待っている物のうち、当てはまる物を捨てる */
  drop(match: (item: T) => boolean): void {
    this.waiting = this.waiting.filter((w) => !match(w.item));
  }

  /** blocked の間は新しい物を出さない。出ている物は時間どおりに消す */
  step(dt: number, blocked = false): LaneChange {
    if (this.current !== null) {
      this.age += dt;
      const limit = this.waiting.length > 0 && !blocked ? Math.min(this.hold, this.options.rush) : this.hold;
      if (this.age < limit) return null;
      this.current = null;
      this.rest = this.options.gap;
      if (this.rest > 0 || blocked || this.waiting.length === 0) return 'hide';
    } else if (this.rest > 0) {
      this.rest -= dt;
      if (this.rest > 0) return null;
    }
    if (blocked) return null;
    const next = this.waiting.shift();
    if (!next) return null;
    this.replace(next.item, next.hold);
    return 'show';
  }

  clear(): void {
    this.current = null;
    this.waiting = [];
    this.rest = 0;
  }
}

/** 得点の合算。続けて入った点は1つの数にまとめる */
export class ScoreTally {
  sum = 0;
  private idle = Infinity;

  constructor(private readonly window = 1.4) {}

  add(xp: number): void {
    if (this.idle >= this.window) this.sum = 0;
    this.sum += xp;
    this.idle = 0;
  }

  /** 出しておく間は true */
  step(dt: number): boolean {
    this.idle += dt;
    return this.idle < this.window;
  }

  clear(): void {
    this.sum = 0;
    this.idle = Infinity;
  }
}
