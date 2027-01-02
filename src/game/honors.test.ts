import { describe, expect, it } from 'vitest';
import { honorsOf, StreakLog, type Fighter } from './honors';

const man = (uid: number, kills: number, deaths: number, streak = 0, more: Partial<Fighter> = {}): Fighter => ({
  uid, name: `n${uid}`, kills, deaths, streak, isPlayer: false, won: true, ...more,
});

describe('連続撃破の記録', () => {
  it('倒れるたびに数え直し、最高を覚える', () => {
    const log = new StreakLog();
    for (const [k, d] of [[0, 0], [1, 0], [2, 0], [5, 0], [5, 1], [6, 1], [8, 1], [8, 2]] as const) log.observe(7, k, d);
    expect(log.best(7)).toBe(5);
    expect(log.best(8)).toBe(0);
  });

  it('見ていない間に倒して倒れた分も、その時までの続きとして数える', () => {
    const log = new StreakLog();
    log.observe(1, 2, 0);
    log.observe(1, 4, 1);
    log.observe(1, 7, 1);
    expect(log.best(1)).toBe(4);
  });
});

describe('上位3人と理由', () => {
  it('キルの多い順、同じならデスの少ない順。順位表と同じ並びになる', () => {
    const top = honorsOf([man(1, 5, 4), man(2, 9, 9), man(3, 5, 2), man(4, 1, 0)]);
    expect(top.map((h) => h.uid)).toEqual([2, 3, 1]);
    expect(top.map((h) => h.place)).toEqual([1, 2, 3]);
  });

  it('1キルも無い人は立たせない', () => {
    expect(honorsOf([man(1, 0, 0), man(2, 0, 3)])).toEqual([]);
    expect(honorsOf([man(1, 2, 0), man(2, 0, 3)])).toHaveLength(1);
    // 1人で立つ任務の達成だけは、0キルでも出す
    expect(honorsOf([man(1, 0, 0)], 1, 0)).toHaveLength(1);
  });

  it('1位には必ず理由が付き、連続撃破は目立つ時だけ添える', () => {
    const [first, second, third] = honorsOf([man(1, 12, 3, 6), man(2, 8, 3, 7), man(3, 6, 3, 3)]);
    expect(first!.reasons).toEqual(['最多キル', '6連続撃破']);
    expect(second!.reasons).toEqual(['7連続撃破']);
    expect(third!.reasons).toEqual([]);
  });

  it('一度も倒れていない人には、同じ意味になる連続撃破を重ねない', () => {
    const [first] = honorsOf([man(1, 12, 0, 12)]);
    expect(first!.reasons).toEqual(['最多キル', '一度も倒れず']);
    expect(honorsOf([man(1, 3, 0, 3)])[0]!.reasons).toEqual(['最多キル']);
  });
});
