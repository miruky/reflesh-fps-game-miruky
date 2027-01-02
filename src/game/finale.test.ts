import { describe, expect, it } from 'vitest';
import { finaleKind, toneOf } from './finale';
import { stanceFor } from '../render/ceremony/victory-scene';
import type { MatchResult } from './match-types';

describe('最後に見せる場面', () => {
  it('対戦は上位3人、任務は成功の時だけ1人、ゾンビは引きの画、訓練は無し', () => {
    for (const mode of ['tdm', 'ffa', 'dom', 'snd', 'gungame', 'hardpoint', 'killconfirm'] as const) expect(finaleKind(mode, null)).toBe('podium');
    expect(finaleKind('story', true)).toBe('solo');
    expect(finaleKind('story', false)).toBeNull();
    expect(finaleKind('score', null)).toBe('solo');
    expect(finaleKind('zombie', null)).toBe('rise');
    expect(finaleKind('training', null)).toBeNull();
  });

  it('勝ち、負け、引き分けで見せ方を分ける', () => {
    const of = (won: boolean, draw = false): MatchResult => ({ won, ...(draw && { draw }) }) as MatchResult;
    expect([toneOf(of(true), 'podium'), toneOf(of(false), 'podium'), toneOf(of(false, true), 'podium')]).toEqual(['win', 'lose', 'draw']);
    expect(toneOf(of(false), 'solo')).toBe('draw');
    expect(stanceFor(1, 'win', true, 24)).toBe('raise');
    expect(stanceFor(1, 'win', true, 23)).toBe('cheer');
    expect(stanceFor(1, 'lose', false)).toBe('low');
    // 負けた試合で相手が並ぶ時も、喜ばせない
    expect(stanceFor(1, 'lose', true)).toBe('port');
  });
});
