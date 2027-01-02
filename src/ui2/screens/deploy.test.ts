import { describe, expect, it } from 'vitest';
import { STAGES } from '../../game/stages';
import { effectiveBotCount, scoreBestLabel, stageMetaLine } from './deploy';

describe('ステージ札', () => {
  const souko = STAGES.find((s) => s.id === 'souko')!;

  it('BOT数は画質の頭打ちと超鬼畜の増量を反映する', () => {
    expect(stageMetaLine(souko, 'tdm', false, 'medium')).toContain('BOT 最大28体');
    expect(stageMetaLine(souko, 'tdm', false, 'low')).toContain('BOT 最大16体');
    expect(stageMetaLine(souko, 'tdm', false, 'high')).toContain(`BOT 最大${souko.botCount}体`);
    expect(effectiveBotCount(10, true, 'medium')).toBe(15);
    expect(effectiveBotCount(20, true, 'medium')).toBe(28);
  });

  it('ゾンビと訓練場の札にはBOT数を出さない', () => {
    for (const mode of ['zombie', 'training'] as const) {
      expect(stageMetaLine(souko, mode, false, 'medium')).not.toContain('BOT');
    }
  });

  it('スコアアタックの記録はステージ別に出す', () => {
    const records = { 'score:souko': 18 };
    expect(scoreBestLabel(records, 'souko')).toBe('自己ベスト 18キル');
    expect(scoreBestLabel(records, 'kunren')).toBe('記録なし');
  });
});
