import { describe, expect, it } from 'vitest';
import src from './hud2.ts?raw';
import { effectiveUiScale, HUD_SLOTS, hudFit } from './hud-layout';

const markup = src.slice(src.indexOf('const HUD2_MARKUP'), src.indexOf('export class Hud2'));

describe('HUDの置き場所の割り当て', () => {
  const selectors = Object.values(HUD_SLOTS).flat();

  it('どの表示もいずれか1つの欄にだけ入る', () => {
    expect(new Set(selectors).size).toBe(selectors.length);
  });

  it('割り当ての相手がHUDのマークアップに1つずつある', () => {
    for (const selector of selectors) {
      const attr = selector.startsWith('.')
        ? `class="${selector.slice(1)}"`
        : selector.slice(1, -1);
      expect(markup.split(attr).length - 1, selector).toBe(1);
    }
  });

  it('Hud2 が構築時に欄へ並べる', () => {
    expect(src).toContain('arrangeHudSlots(root)');
  });
});

describe('hudFit', () => {
  it('基準の 1280x720 は低いだけで、狭くも極端に低くもない', () => {
    expect(hudFit(1280, 720)).toEqual({ 'u2-narrow': false, 'u2-low': true, 'u2-short': false });
  });

  it('1920x1080 は詰めない', () => {
    expect(hudFit(1920, 1080)).toEqual({ 'u2-narrow': false, 'u2-low': false, 'u2-short': false });
  });

  it('4:3 の 1024x768 は横を詰め、背の低いノート画面は縦も詰める', () => {
    expect(hudFit(1024, 768)['u2-narrow']).toBe(true);
    expect(hudFit(1366, 657)['u2-short']).toBe(true);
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
