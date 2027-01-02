// 試合の上位3人と、選ばれた理由。表示だけに使い、得点や経験値には関わらない。

/** 倒れずに続けた撃破の最高。キル数とデス数の動きだけを見て数える */
export class StreakLog {
  private readonly rows = new Map<number, { kills: number; deaths: number; from: number; best: number }>();

  observe(uid: number, kills: number, deaths: number): void {
    const row = this.rows.get(uid);
    if (!row) {
      this.rows.set(uid, { kills, deaths, from: 0, best: kills });
      return;
    }
    if (kills === row.kills && deaths === row.deaths) return;
    row.best = Math.max(row.best, kills - row.from);
    if (deaths !== row.deaths) row.from = kills;
    row.kills = kills;
    row.deaths = deaths;
  }

  best(uid: number): number {
    return this.rows.get(uid)?.best ?? 0;
  }
}

export interface Fighter {
  readonly uid: number;
  readonly name: string;
  readonly kills: number;
  readonly deaths: number;
  /** 倒れずに続けた撃破の最高 */
  readonly streak: number;
  readonly isPlayer: boolean;
  /** 勝った側にいた */
  readonly won: boolean;
}

export interface Honor extends Fighter {
  readonly place: number;
  /** 選ばれた理由。短い言葉を1つか2つ */
  readonly reasons: readonly string[];
}

const STREAK_MIN = 4;
const CLEAN_MIN = 5;

/** 順位表と同じ並び(キルの多い順、同じならデスの少ない順)から、least キル以上の上位 limit 人 */
export function honorsOf(fighters: readonly Fighter[], limit = 3, least = 1): Honor[] {
  const order = fighters
    .map((f, i) => ({ f, i }))
    .sort((a, b) => b.f.kills - a.f.kills || a.f.deaths - b.f.deaths || a.i - b.i)
    .map(({ f }) => f)
    .filter((f) => f.kills >= least)
    .slice(0, limit);
  const longest = Math.max(0, ...fighters.map((f) => f.streak));
  return order.map((f, i) => {
    const reasons: string[] = [];
    if (i === 0) reasons.push('最多キル');
    const clean = f.deaths === 0 && f.kills >= CLEAN_MIN;
    if (clean) reasons.push('一度も倒れず');
    // 一度も倒れていなければ、連続の数はキル数と同じになるので重ねない
    else if (f.streak >= STREAK_MIN && (i === 0 || f.streak === longest)) reasons.push(`${f.streak}連続撃破`);
    return { ...f, place: i + 1, reasons };
  });
}
