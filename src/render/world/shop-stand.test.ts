import { describe, expect, it } from 'vitest';
import { forgeFire, shopStand } from './shop-stand';

describe('ゾンビの売り場の形', () => {
  it('門の形は当たり判定(幅1.6m、高さ2.1m、厚み0.3m)から大きくはみ出さない', () => {
    const { body } = shopStand('gate');
    const { min, max } = body.boundingBox!;
    expect(max.x).toBeLessThan(0.95);
    expect(min.x).toBeGreaterThan(-0.95);
    expect(max.y).toBeLessThan(2.25);
    expect(Math.max(max.z, -min.z)).toBeLessThan(0.2);
  });

  it.each(['perk', 'box', 'forge', 'rack', 'gate'] as const)('%s は床の上に立ち、軽い', (kind) => {
    const { body, glow } = shopStand(kind, '#ff3a30');
    expect(body.boundingBox!.min.y).toBeGreaterThan(-0.01);
    expect((body.index!.count + (glow?.index!.count ?? 0)) / 3).toBeLessThan(2600);
  });

  it('炉の火は別の形として作る', () => {
    expect(forgeFire().index!.count).toBeGreaterThan(0);
  });
});
