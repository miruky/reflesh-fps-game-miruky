export interface RecoilStep {
  // ラジアン。yawは正で右、pitchは正で上に跳ねる
  yaw: number;
  pitch: number;
}

// 連射中はパターンに沿って進み、射撃が止まるとresetで先頭へ戻る。
// 最後まで撃ったら loopFrom へ戻って繰り返す(省略時は末尾の1歩を繰り返す)。
export class RecoilTracker {
  private index = 0;

  constructor(
    private readonly pattern: readonly RecoilStep[],
    private readonly loopFrom = pattern.length - 1,
  ) {
    if (pattern.length === 0) throw new Error('recoil pattern must not be empty');
  }

  kick(): RecoilStep {
    const last = this.pattern.length;
    const at = this.index < last ? this.index : this.loopFrom + ((this.index - last) % (last - this.loopFrom));
    this.index += 1;
    return this.pattern[at]!;
  }

  reset(): void {
    this.index = 0;
  }

  get stepIndex(): number {
    return this.index;
  }
}

/** 跳ねを視点へ入れ切るまでの速さ(秒)。約3倍の時間で9割入る */
const RISE_TAU_S = 0.014;
/** 撃ち続けている間に、少しずつ戻る速さ(秒)。これが無いと、弾倉が大きい銃ほど際限なく空を向く */
const HOLD_TAU_S = 0.95;
/** 最後の弾からこの時間が経つまでは、撃ち続けているとみなす */
const MIN_HOLD_S = 0.08;

/**
 * 照準そのものを動かす反動。
 * 跳ねは30〜50msかけて入れ、撃ち終えたら戻す。戻すのは「跳ねた量 − プレイヤーが自分で戻した量」。
 * 差し引かないと、抑えながら撃った後に照準が的の下へ落ちる。
 */
export class CameraRecoil {
  private waitingYaw = 0;
  private waitingPitch = 0;
  private owedYaw = 0;
  private owedPitch = 0;
  private sinceShotS = 99;
  private holdS = MIN_HOLD_S;
  private returnPerS = 6;
  private readonly out: RecoilStep = { yaw: 0, pitch: 0 };

  kick(step: RecoilStep, returnPerS: number, shotIntervalS: number, scale = 1): void {
    this.waitingYaw += step.yaw * scale;
    this.waitingPitch += step.pitch * scale;
    this.returnPerS = returnPerS;
    // 単発の遅い銃は、次の弾を待たずに戻し始める
    this.holdS = Math.max(MIN_HOLD_S, Math.min(0.14, shotIntervalS * 1.25));
    this.sinceShotS = 0;
  }

  /** プレイヤーが自分で動かした量(yawは正で右、pitchは正で上) */
  steer(yaw: number, pitch: number): void {
    if (pitch < 0) this.owedPitch = Math.max(0, this.owedPitch + pitch);
    if (yaw * this.owedYaw < 0) {
      this.owedYaw = Math.sign(this.owedYaw) * Math.max(0, Math.abs(this.owedYaw) - Math.abs(yaw));
    }
  }

  /** この時間ぶんの視点の動き。戻り値は使い回すので、その場で読み切る */
  update(dt: number): RecoilStep {
    this.sinceShotS += dt;
    const rise = 1 - Math.exp(-dt / RISE_TAU_S);
    const upYaw = this.waitingYaw * rise;
    const upPitch = this.waitingPitch * rise;
    this.waitingYaw -= upYaw;
    this.waitingPitch -= upPitch;
    this.owedYaw += upYaw;
    this.owedPitch += upPitch;
    const back = 1 - Math.exp(-dt * (this.sinceShotS < this.holdS ? 1 / HOLD_TAU_S : this.returnPerS));
    const backYaw = this.owedYaw * back;
    const backPitch = this.owedPitch * back;
    this.owedYaw -= backYaw;
    this.owedPitch -= backPitch;
    this.out.yaw = upYaw - backYaw;
    this.out.pitch = upPitch - backPitch;
    return this.out;
  }

  /** 持ち替え、死亡、復帰。残りを捨てる(次の銃で視点が動かないように) */
  reset(): void {
    this.waitingYaw = this.waitingPitch = this.owedYaw = this.owedPitch = 0;
    this.sinceShotS = 99;
  }
}
