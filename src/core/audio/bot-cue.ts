// 敵の体の動き(AIが毎ティック書く状態)から、鳴らすきっかけを拾う。

export type BotCue = 'jump' | 'land' | 'slide' | 'vault' | 'magOut' | 'magIn';

export interface BotCueMotion {
  readonly action: string;
  /** リロードの進み 0..1。していない時は負 */
  readonly reload01: number;
}

// 見た目で弾倉が差し込まれる頃合い
const MAG_IN_AT = 0.6;

export class BotCueTracker {
  private readonly seen = new Map<number, { action: string; reload: number }>();

  /** 前の呼び出しから変わった分だけを返す。初めて見る相手は覚えるだけ。 */
  next(uid: number, motion: BotCueMotion): BotCue | null {
    const s = this.seen.get(uid);
    if (!s) {
      this.seen.set(uid, { action: motion.action, reload: motion.reload01 });
      return null;
    }
    const { action, reload } = s;
    s.action = motion.action;
    s.reload = motion.reload01;
    if (motion.action !== action) {
      if (motion.action === 'jump' || motion.action === 'land' || motion.action === 'slide' || motion.action === 'vault') return motion.action;
    }
    if (motion.reload01 >= 0 && reload < 0) return 'magOut';
    if (motion.reload01 >= MAG_IN_AT && reload >= 0 && reload < MAG_IN_AT) return 'magIn';
    return null;
  }

  clear(): void {
    this.seen.clear();
  }
}
