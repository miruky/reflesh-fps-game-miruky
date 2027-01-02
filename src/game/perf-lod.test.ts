// R36 性能軽量化の純関数群のテスト:
// ★1 影LODバケット(shadowLodFlags) / R100 cap検証(zombieTotal/ZOMBIE_MAX_ALIVE)
// F2 修羅の弾返却(refundRound) / F8 手裏剣disc寿命クランプ(shurikenDiscLife)
import { describe, expect, it } from 'vitest';
import { refundRound, shadowLodFlags, shurikenDiscLife } from './match';
import { zombieTotal, ZOMBIE_MAX_ALIVE } from './zombie';

describe('shadowLodFlags(★1 影LODバケット)', () => {
  it('cap以下なら全員true', () => {
    expect(shadowLodFlags([9, 1, 4], 8)).toEqual([true, true, true]);
    expect(shadowLodFlags([5, 5, 5, 5, 5, 5, 5, 5], 8)).toEqual(new Array(8).fill(true));
  });

  it('capを超えたら近い順にcap体のみtrue', () => {
    // d2: index2(1) < index0(4) < index3(9) < index1(16)
    expect(shadowLodFlags([4, 16, 1, 9], 2)).toEqual([true, false, true, false]);
  });

  it('同距離は先着(index昇順)で安定', () => {
    expect(shadowLodFlags([3, 3, 3], 2)).toEqual([true, true, false]);
  });

  it('空配列は空を返す', () => {
    expect(shadowLodFlags([], 8)).toEqual([]);
  });

  it('cap=8で54体(全巨躯想定)でもtrueは8体のみ', () => {
    const d2 = Array.from({ length: 54 }, (_, i) => (54 - i) * (54 - i));
    const flags = shadowLodFlags(d2, 8);
    expect(flags.filter(Boolean)).toHaveLength(8);
    // 最も近い8体 = 末尾8つ(d2が小さい)
    for (let i = 46; i < 54; i += 1) expect(flags[i]).toBe(true);
  });
});

describe('R100 cap検証(zombieTotal / ZOMBIE_MAX_ALIVE)', () => {
  it('zombieTotal(100) は 270 に収まる(上限クランプ)', () => {
    expect(zombieTotal(100)).toBe(270);
  });

  it('zombieTotal は r=1 から単調増加し r≈40 で 270 に到達する', () => {
    let prev = 0;
    let cappedAt: number | null = null;
    for (let r = 1; r <= 100; r += 1) {
      const v = zombieTotal(r);
      expect(v).toBeGreaterThanOrEqual(prev);
      if (cappedAt === null && v === 270) cappedAt = r;
      prev = v;
    }
    // r=40 付近でキャップに達しているはず
    expect(cappedAt).not.toBeNull();
    expect(cappedAt!).toBeLessThanOrEqual(50);
  });

  it('ZOMBIE_MAX_ALIVE.high === 108(alive上限=R100でも変わらない)', () => {
    expect(ZOMBIE_MAX_ALIVE.high).toBe(108);
  });
});

describe('refundRound(F2 修羅スピンアップの弾返却)', () => {
  it('容量未満なら+1する', () => {
    expect(refundRound(0, 150)).toBe(1);
    expect(refundRound(148, 150)).toBe(149);
  });

  it('容量でclampする(過剰返却しない)', () => {
    expect(refundRound(150, 150)).toBe(150);
    expect(refundRound(149, 150)).toBe(150);
  });
});

describe('shurikenDiscLife(F8 手裏剣disc寿命クランプ)', () => {
  it('ヒット無しは既定0.5s', () => {
    expect(shurikenDiscLife(null, 60)).toBe(0.5);
  });

  it('着弾距離/速度で飛行時間をクランプ(12m/60m/s=0.2s)', () => {
    expect(shurikenDiscLife(12, 60)).toBeCloseTo(0.2);
  });

  it('遠距離ヒットでも既定0.5sを超えない', () => {
    expect(shurikenDiscLife(60, 60)).toBe(0.5);
  });

  it('至近ヒットはほぼ即時消滅', () => {
    expect(shurikenDiscLife(0.6, 60)).toBeCloseTo(0.01);
  });

  it('不正入力(速度0/負距離)は既定0.5sへフォールバック', () => {
    expect(shurikenDiscLife(10, 0)).toBe(0.5);
    expect(shurikenDiscLife(-1, 60)).toBe(0.5);
  });
});
