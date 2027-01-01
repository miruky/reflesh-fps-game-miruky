import { describe, expect, it } from 'vitest';
import { StreakManager } from './scorestreaks';

describe('StreakManager.addScore の周回', () => {
  it('800をまたぐ大きい加算では、次の周で届いた分もバンクする', () => {
    const m = new StreakManager();
    for (let i = 0; i < 6; i += 1) m.addScore(125); // 750
    for (let i = 0; i < 7; i += 1) m.tryConsume(i as 0);
    const newly = m.addScore(500); // 800(番人)を越えて次の周の450へ
    expect(newly).toEqual([0, 1, 6]);
    expect(m.state.progress).toBe(450);
  });
});
