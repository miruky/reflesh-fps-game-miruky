import { describe, expect, it } from 'vitest';
import { CAMPAIGN, missionById } from './campaign';
import { missionFields } from './match-helpers';

describe('missionFields', () => {
  it('ゾンビの出る任務だけが、群れの模型を読み込む', () => {
    expect(missionFields(missionById('c9m6-ash-swordsman'), 'zombie')).toBe(true);
    expect(missionFields(missionById('cbm1-rekisen'), 'zombie')).toBe(true);
    expect(missionFields(CAMPAIGN[0]!.missions[0]!, 'zombie')).toBe(false);
    expect(missionFields(null, 'zombie')).toBe(false);
  });
});
