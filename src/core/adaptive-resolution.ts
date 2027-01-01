// R12軽量化(適応DPR): フレーム時間のEMAを取り、重い時に実解像度を段階的に下げてfps床を維持。
// 3段([1.0,0.85,0.72])・ヒステリシス・変更間隔≥1秒でRT再確保のバタつきを防ぐ
export const DPR_STEPS = [1, 0.85, 0.72] as const;

// ふだんのコマより大きく飛び抜けた単発のコマは、準備・読み込み・タブ復帰の停止とみなし、
// 性能の判断に入れない(解像度を下げても直らない)。3コマ続けば本当に重いので入れる
const STALL_MIN_S = 0.04;
const STALL_RATIO = 2.5;
const STALL_RUN = 3;
// 垂直同期で13.5msを切れない画面(60Hzなど)は、滑らかな状態が続いたら1段戻して確かめる。
// 戻した直後にまた下げることになった時は、次に戻すまでの時間を倍にする(行ったり来たりを防ぐ)
const LIGHT_WAIT_S = 3;
const STEADY_WAIT_S = 15;
const BACKOFF_MAX = 32;
const FAILED_RAISE_MS = 15000;
const OVER_S = 1.5;
// 戻した直後に足りない時は早めに下げ直す(重い状態を長く続けない)
const OVER_AFTER_RAISE_S = 0.5;
const JUST_RAISED_MS = 3000;

export class AdaptiveResolution {
  /** DPR_STEPS のインデックス */
  step = 0;
  private frameEma = 0.0166; // 秒(初期60fps相当)
  private bestFrame = 0.0166; // 観測フロア(表示周期/GPU余力の推定)。速い時は素早く追従・遅い時は緩慢
  private overBudgetS = 0;
  private underBudgetS = 0;
  private steadyS = 0;
  private backoff = 1;
  private raisedMs = -Infinity;
  private lastChangeMs = 0;
  private stalls = 0;

  /** 新しい試合の開始。前の試合の段を持ち越さない */
  reset(): void {
    this.step = 0;
    this.frameEma = 0.0166;
    this.bestFrame = 0.0166;
    this.overBudgetS = this.underBudgetS = this.steadyS = 0;
    this.backoff = 1;
    this.raisedMs = -Infinity;
    this.stalls = 0;
  }

  /** 試合中の1コマの時間(秒)を入れる。段を変える時だけ新しい倍率を返す */
  sample(dt: number, nowMs: number): number | null {
    if (dt < STALL_MIN_S || dt < this.bestFrame * STALL_RATIO) this.stalls = 0;
    else if (++this.stalls < STALL_RUN) return null;
    const sampleDt = Math.min(dt, 0.05);
    this.frameEma += (sampleDt - this.frameEma) * 0.06; // ~0.5s平滑
    this.bestFrame +=
      (sampleDt - this.bestFrame) * (sampleDt < this.bestFrame ? 0.3 : 0.01);
    const ema = this.frameEma;
    const over = ema > 0.0195 && ema > this.bestFrame * 1.18;
    const under = ema < 0.0135;
    // 60fps前後で揃っている時だけ(それより遅い画面で戻すと、さらに遅くなる)
    const steady = !under && ema < 0.0175 && ema < this.bestFrame * 1.1;
    this.overBudgetS = over
      ? this.overBudgetS + sampleDt
      : Math.max(0, this.overBudgetS - sampleDt * 2);
    this.underBudgetS = under
      ? this.underBudgetS + sampleDt
      : Math.max(0, this.underBudgetS - sampleDt * 2);
    this.steadyS = steady ? this.steadyS + sampleDt : Math.max(0, this.steadyS - sampleDt * 2);

    if (nowMs - this.lastChangeMs < 1000) return null; // 再確保は1秒に1回まで
    const limit = nowMs - this.raisedMs < JUST_RAISED_MS ? OVER_AFTER_RAISE_S : OVER_S;
    if (this.overBudgetS > limit && this.step < DPR_STEPS.length - 1) {
      this.backoff =
        nowMs - this.raisedMs < FAILED_RAISE_MS ? Math.min(this.backoff * 2, BACKOFF_MAX) : 1;
      return this.change(1, nowMs);
    }
    const light = this.underBudgetS > LIGHT_WAIT_S * this.backoff; // 十分軽い(<13ms)
    if (this.step > 0 && (light || this.steadyS > STEADY_WAIT_S * this.backoff)) {
      this.raisedMs = nowMs;
      return this.change(-1, nowMs);
    }
    return null;
  }

  // 数え直してから次を判断する(古い余りが残ると、変えた直後に逆へ戻ってしまう)
  private change(delta: 1 | -1, nowMs: number): number {
    this.step += delta;
    this.overBudgetS = this.underBudgetS = this.steadyS = 0;
    this.lastChangeMs = nowMs;
    return DPR_STEPS[this.step]!;
  }
}
