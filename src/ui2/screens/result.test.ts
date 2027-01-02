// 結果の画面に出す中身の決まり
import { describe, expect, it } from 'vitest';
import { resultHtml, tablesHtml } from './result';
import { highlightRows, medalRows, newsRows, nextRankInfo, scoreLine, statCells, taskRows, verdictOf, xpLabel } from './result-data';
import { MEDAL_TOTAL } from '../../game/medals';
import {
  emptyProfile,
  levelFromXp,
  rankFromRating,
  type ChallengeDef,
  type MatchProgress,
  type MatchSummary,
} from '../../game/progression';
import type { MatchResult } from '../../game/match-types';
import { MODE_DEFS } from '../../game/modes';

function mkSummary(over: Partial<MatchSummary> = {}): MatchSummary {
  return {
    won: true,
    rated: true,
    kills: 32,
    deaths: 11,
    headshots: 6,
    shotsFired: 100,
    shotsHit: 41,
    captures: 4,
    bestStreak: 9,
    weaponKills: { 'kaede-ar': 21, suzume: 3 },
    unlockedMedals: [],
    medalCounts: {},
    medalXp: 0,
    ...over,
  };
}

function mkResult(over: Partial<MatchResult> = {}): MatchResult {
  return {
    rows: [
      { name: 'あなた', kills: 32, deaths: 11, isPlayer: true, isAlly: true },
      { name: 'ボット・ツキミ', kills: 21, deaths: 14, isPlayer: false, isAlly: true },
      { name: 'ボット・アカギ', kills: 18, deaths: 16, isPlayer: false, isAlly: false },
    ],
    won: true,
    accuracy: 0.41,
    headshots: 6,
    modeName: 'ハードポイント',
    teamScores: { mine: 75, enemy: 60 },
    summary: mkSummary(),
    ...over,
  };
}

const lvl1 = levelFromXp(0);
function mkProgress(over: Partial<MatchProgress> = {}): MatchProgress {
  return {
    xpBreakdown: [],
    xpTotal: 0,
    levelBefore: lvl1,
    levelAfter: lvl1,
    newUnlocks: [],
    completedChallenges: [],
    ratingBefore: 1000,
    ratingAfter: 1000,
    rankBefore: rankFromRating(1000),
    rankAfter: rankFromRating(1000),
    newRecords: [],
    newCamos: [],
    ...over,
  };
}

describe('題字と点数', () => {
  it('勝ち負けの無いモードでは、勝敗を言わない', () => {
    expect(verdictOf(mkResult())).toBe('勝利');
    expect(verdictOf(mkResult({ won: false }))).toBe('敗北');
    expect(verdictOf(mkResult({ won: false, draw: true }))).toBe('引き分け');
    expect(verdictOf(mkResult({ won: false, zombieRound: 7, modeName: 'ゾンビ' }))).toBe('全滅');
    expect(verdictOf(mkResult({ won: false, modeName: MODE_DEFS.training.name }))).toBe('終了');
  });

  it('爆破は取った本数、チーム戦は両軍、個人戦は自分のキル', () => {
    expect(scoreLine(mkResult({ sndScore: [4, 2] }))).toEqual({ a: 4, b: 2, kind: 'snd' });
    expect(scoreLine(mkResult())).toEqual({ a: 75, b: 60, kind: 'team' });
    expect(scoreLine(mkResult({ teamScores: null }))).toEqual({ a: 32, b: null, kind: 'solo' });
  });
});

describe('戦績', () => {
  const labels = (over: Partial<MatchResult>) => statCells(mkResult(over), mkProgress()).map((c) => c.label);

  it('ゾンビは到達ラウンドとポイントを出し、死亡と比率は出さない', () => {
    const got = labels({ zombieRound: 7, zombiePoints: 12000, modeName: 'ゾンビ' });
    expect(got).toContain('到達ラウンド');
    expect(got).toContain('得たポイント');
    expect(got).not.toContain('デス');
  });

  it('確保の数は、キルコンファームではタグ回収と呼ぶ', () => {
    expect(labels({})).toContain('確保');
    expect(labels({ modeName: MODE_DEFS.killconfirm.name })).toContain('タグ回収');
  });

  it('一度も倒れていない試合のK/Dは、キルの数になる', () => {
    const rows = [{ name: 'あなた', kills: 6, deaths: 0, isPlayer: true, isAlly: true }];
    expect(statCells(mkResult({ rows }), mkProgress()).find((c) => c.label === 'K/D')?.value).toBe('6.00');
  });

  it('自己ベストは、更新した数字にだけ付く', () => {
    const cells = statCells(mkResult(), mkProgress({ newRecords: ['1試合最多キル 32'] }));
    expect(cells.filter((c) => c.best).map((c) => c.label)).toEqual(['キル']);
  });
});

describe('階級', () => {
  it('境目の前後と、10万から先', () => {
    expect(nextRankInfo(1).remain).toBe(99);
    expect(nextRankInfo(99).remain).toBe(1);
    expect(nextRankInfo(100).remain).toBe(100);
    expect(nextRankInfo(250000)).toMatchObject({ remain: 50000, progress01: 0.5 });
  });
});

describe('持ち帰る物', () => {
  it('メダルは経験値の多い順に並び、知らないメダルでも落ちない', () => {
    const rows = medalRows({ headshot: 2, nuclear: 1, 'no-such-medal': 1, longshot: 0 });
    expect(rows[0]?.id).toBe('nuclear');
    expect(rows.map((r) => r.id)).not.toContain('longshot');
    expect(rows.at(-1)).toMatchObject({ id: 'no-such-medal', xp: 0 });
  });

  it('解放と記録と迷彩を1本の並びにまとめる', () => {
    const rows = newsRows(
      mkProgress({
        levelBefore: { ...lvl1, level: 99 },
        levelAfter: { ...lvl1, level: 100 },
        newUnlocks: [{ kind: 'weapon', id: 'kaede-ar', name: 'FAMAS-G4', level: 2 }] as MatchProgress['newUnlocks'],
        newRecords: ['連勝 2'],
      }),
    );
    expect(rows).toHaveLength(3);
    expect(rows[1]?.gun).toBe('kaede-ar');
  });

  it('達成した課題と、集めたメダルの割合', () => {
    const done = { id: 'x', desc: '初めてのキル' } as unknown as ChallengeDef;
    const rows = taskRows(emptyProfile(), mkProgress({ completedChallenges: [done] }));
    expect(rows[0]).toEqual({ label: '初めてのキル', value: '達成', ratio: 1, done: true });
    expect(rows.at(-1)?.value).toBe(`0 / ${MEDAL_TOTAL}`);
  });

  it('内訳の言い方をそろえる', () => {
    expect(xpLabel('キル x6')).toBe('キル ×6');
    expect(xpLabel('ヘッドショット x3')).toBe('ヘッドショット ×3');
    expect(xpLabel('カモ解除: 雪')).toBe('迷彩　雪');
  });

  it('輪廻の札も見せ場に残る', () => {
    const rows = highlightRows(mkResult({ rogue: { round: 9, cards: ['鬼火', '連鎖'] } as unknown as MatchResult['rogue'] }));
    expect(rows.at(-1)).toEqual({ label: '輪廻　9ラウンド', value: '鬼火　連鎖' });
  });
});

describe('表', () => {
  const crowd = (n: number, you: number) =>
    Array.from({ length: n }, (_, i) => ({ name: `兵${i + 1}`, kills: n - i, deaths: 0, isPlayer: i === you, isAlly: true }));

  it('表に入りきらない順位でも、自分の行は必ず出る', () => {
    const html = tablesHtml(mkResult({ rows: [...crowd(24, 20), { name: '敵', kills: 0, deaths: 0, isPlayer: false, isAlly: false }] }));
    expect(html).toContain('is-you"><td>21</td>');
  });

  it('1人だけの試合とゾンビでは順位表を出さない', () => {
    expect(tablesHtml(mkResult({ rows: crowd(1, 0) }))).toBe('');
    expect(tablesHtml(mkResult({ zombieRound: 3 }))).toBe('');
  });

  it('名前をそのままHTMLへ流さない', () => {
    const rows = [...crowd(1, 0), { name: '<img src=x>', kills: 0, deaths: 0, isPlayer: false, isAlly: false }];
    expect(resultHtml(mkResult({ rows }), mkProgress(), emptyProfile(), '倉庫区')).not.toContain('<img src=x>');
  });
});
