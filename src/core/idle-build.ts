/** 途中で休める重い計算。待ち時間に少しずつ進め、間に合わなければ get() が残りを一気に済ませる */
export class IdleBuild<T> {
  private steps: Generator<void, T> | null = null;
  private result: { readonly value: T } | null = null;

  constructor(private readonly make: () => Generator<void, T>) {}

  /** 作り終えたら true */
  advance(budgetMs: number, now: () => number = () => performance.now()): boolean {
    const end = now() + budgetMs;
    while (!this.result) {
      const step = (this.steps ??= this.make()).next();
      if (step.done) {
        this.result = { value: step.value };
        this.steps = null;
      } else if (now() >= end) return false;
    }
    return true;
  }

  get(): T {
    this.advance(Infinity);
    return this.result!.value;
  }
}

/** 画面の手が空くまで待つ */
export function idleTurn(): Promise<void> {
  return new Promise((done) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => done(), { timeout: 300 });
    else setTimeout(done, 16);
  });
}
