// 試合の勝敗と個人戦績の判定(純粋ロジック)。
import type { GameMode } from './modes';

export interface OutcomeInput {
  mode: GameMode;
  /** 決着まで到達したか(中断は false) */
  over: boolean;
  teamBased: boolean;
  /** ミッション中は目標の成否だけで決まる。ミッション以外は null */
  missionWon: boolean | null;
  /** サーチ&デストロイで先取したのが味方か。他モードは null */
  sndWon: boolean | null;
  mine: number;
  enemy: number;
  /** 個人戦で撃破数1位がプレイヤーか */
  topIsPlayer: boolean;
}

export interface Outcome {
  won: boolean;
  draw: boolean;
  /** レートを動かすか */
  rated: boolean;
}

export function matchOutcome(i: OutcomeInput): Outcome {
  // ゾンビは力尽きて終わるだけなので勝敗が無い
  if (i.mode === 'zombie' && i.missionWon === null) return { won: false, draw: false, rated: false };
  const byScore = i.missionWon === null && i.sndWon === null && i.teamBased;
  const draw = byScore && i.mine === i.enemy;
  const won = i.missionWon ?? i.sndWon ?? (i.teamBased ? i.mine > i.enemy : i.topIsPlayer);
  return { won, draw, rated: i.over && !draw };
}

/** 撃破がそのままチームの得点になるモードか */
export function killsScore(mode: GameMode): boolean {
  return mode !== 'dom' && mode !== 'hardpoint' && mode !== 'killconfirm' && mode !== 'gungame';
}

/** ハードポイントの個人の制圧回数。味方の占拠1回につき、圏内にいた1回だけ数える */
export class CaptureCredit {
  private done = false;

  /** 毎tick呼ぶ。今回数えるなら true。区域移動や敵の奪取で数え直せる */
  tick(ownedByUs: boolean, scoringInside: boolean): boolean {
    if (!ownedByUs) this.done = false;
    else if (!this.done && scoringInside) {
      this.done = true;
      return true;
    }
    return false;
  }
}
