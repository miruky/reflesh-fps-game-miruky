import { describe, expect, it } from 'vitest';
import { Spring } from './spring';

describe('Spring', () => {
  it('おおよそ指定した高さまで跳ね、0へ戻る。刻みの粗さで結果が大きく変わらない', () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
      const spring = new Spring(45, 0.6);
      spring.punch(1);
      let peak = 0;
      for (let t = 0; t < 1; t += dt) peak = Math.max(peak, spring.update(dt));
      expect(peak).toBeGreaterThan(0.6);
      expect(peak).toBeLessThan(1.15);
      expect(Math.abs(spring.value)).toBeLessThan(0.001);
    }
  });
});
