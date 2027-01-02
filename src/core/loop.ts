// 物理・ゲームロジックは固定60Hz、描画はリフレッシュレート任せ。
// タブ復帰時のスパイクは0.25秒でクランプする。
/**
 * 60Hzと120Hzの画面では、時刻の細かな揺れを取り除く。そのまま足すと、固定更新が0回のコマと2回のコマが
 * 交互に来て、動きがかくつき、入力が1コマ遅れて見える。
 */
function onBeat(frame: number): number {
  for (const hz of [60, 120]) if (Math.abs(frame - 1 / hz) < 0.0009) return 1 / hz;
  return frame;
}

export class GameLoop {
  readonly fixedDt = 1 / 60;

  private rafId = 0;
  private last = 0;
  private accumulator = 0;
  private running = false;

  constructor(
    private readonly update: (dt: number) => void,
    // ahead は、最後の固定更新から今までに過ぎた割合(0..1)
    private readonly render: (dt: number, ahead: number) => void,
    // 固定更新ドレインの前に毎フレーム1回だけ走る(ゲームパッドのポーリング用)。
    // ボタンの立ち上がりを同フレームの update に確実に届けるため。
    private readonly preTick?: (dt: number) => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private tick = (now: number): void => {
    if (!this.running) return;
    // 次のフレームは先に予約する。update/render が例外を投げてもループは止まらない
    this.rafId = requestAnimationFrame(this.tick);
    const frame = onBeat(Math.min(0.25, (now - this.last) / 1000));
    this.last = now;
    this.accumulator += frame;
    this.preTick?.(frame);
    while (this.accumulator >= this.fixedDt) {
      // 例外が出た回の分を溜め直さないよう、先に引く
      this.accumulator -= this.fixedDt;
      this.update(this.fixedDt);
    }
    this.render(frame, this.accumulator / this.fixedDt);
  };
}
