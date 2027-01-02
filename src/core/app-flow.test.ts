import { describe, expect, it } from 'vitest';
import { acceptsSkip, canRelock, carryMissionChoice, guardsUnload, shouldPauseUnlocked } from './app-flow';

const playing = { mode: 'playing', locked: false, gamepad: false, matchOver: false } as const;

describe('ポインタロックが無い時', () => {
  it('マウスとキーボードで遊んでいる試合は止める', () => {
    expect(shouldPauseUnlocked(playing)).toBe(true);
  });

  it('ロック中・パッド・決着後・試合中以外は止めない', () => {
    expect(shouldPauseUnlocked({ ...playing, locked: true })).toBe(false);
    expect(shouldPauseUnlocked({ ...playing, gamepad: true })).toBe(false);
    expect(shouldPauseUnlocked({ ...playing, matchOver: true })).toBe(false);
    for (const mode of ['menu', 'paused', 'result', 'finalkillcam', 'photo'] as const) {
      expect(shouldPauseUnlocked({ ...playing, mode }), mode).toBe(false);
    }
  });

  it('試合中とフォトモードはクリックで取り直せる', () => {
    expect(canRelock('playing', false, false)).toBe(true);
    expect(canRelock('photo', false, false)).toBe(true);
    expect(canRelock('paused', false, false)).toBe(false);
    expect(canRelock('playing', true, false)).toBe(false);
    expect(canRelock('playing', false, true)).toBe(false);
  });

  it('閉じる前の確認は試合が残っている間だけ', () => {
    expect(guardsUnload('menu')).toBe(false);
    expect(guardsUnload('result')).toBe(false);
    // 表彰が始まる前に記録を終えている
    expect(guardsUnload('finale')).toBe(false);
    for (const mode of ['playing', 'paused', 'finalkillcam', 'photo'] as const) {
      expect(guardsUnload(mode), mode).toBe(true);
    }
  });
});

describe('決着の後を飛ばす押下', () => {
  it('撃ち合いの続きの押下では飛ばさず、少し経てばいつでも飛ばせる', () => {
    expect(acceptsSkip(1100, 1000, false)).toBe(false);
    expect(acceptsSkip(1400, 1000, false)).toBe(false);
    expect(acceptsSkip(1600, 1000, false)).toBe(true);
    expect(acceptsSkip(1300, 1000, true)).toBe(true);
  });
});

describe('任務の選択の引き継ぎ', () => {
  it('同じ任務の再挑戦は前回の難易度を使う', () => {
    expect(carryMissionChoice(true, undefined, 'hard')).toBe('hard');
    expect(carryMissionChoice(true, 'easy', 'hard')).toBe('easy');
  });

  it('別の任務へは持ち越さない', () => {
    expect(carryMissionChoice(false, undefined, 'hard')).toBeUndefined();
  });
});
