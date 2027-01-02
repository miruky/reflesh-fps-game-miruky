import { describe, expect, it } from 'vitest';
import { effectiveUiScale, hudSide, hudUnit } from './hud-layout';

describe('左右の余白', () => {
  it('横長の画面では、幅の設定 0 で 16:9 の中に収まり、1 で端まで広がる', () => {
    const u = hudUnit(3440, 1440);
    expect(u).toBeCloseTo(4 / 3);
    expect(hudSide(3440, 1440, 0, 1)).toBeCloseTo(440 + 48 * u);
    expect(hudSide(3440, 1440, 1, 1)).toBeCloseTo(48 * u);
  });

  it('16:9 では設定で動かない', () => {
    expect(hudSide(1280, 720, 0, 1)).toBeCloseTo(hudSide(1280, 720, 1, 1));
  });

  it('拡大しても、画面の上の余白は同じ場所に残る', () => {
    expect(hudSide(3440, 1440, 0, 1.25) * 1.25 - 48 * hudUnit(3440, 1440) * 1.25).toBeCloseTo(440);
  });
});

describe('effectiveUiScale', () => {
  it('画面が小さい時は、重ならない倍率で頭打ちにする', () => {
    expect(effectiveUiScale(1.3, 1280, 720)).toBe(1);
    expect(effectiveUiScale(1.3, 1024, 768)).toBe(1);
    expect(effectiveUiScale(1.3, 1440, 790)).toBe(1.125);
  });

  it('入る画面では指定のまま拡大する', () => {
    expect(effectiveUiScale(1.3, 1920, 1080)).toBe(1.3);
  });

  it('1倍以下の指定は小さい画面でもそのまま使う', () => {
    expect(effectiveUiScale(0.8, 1280, 720)).toBe(0.8);
    expect(effectiveUiScale(1, 960, 540)).toBe(1);
  });
});
