import { describe, expect, it } from 'vitest';
import { generateStage, type BoxSpec } from './stage';
import { STAGES } from './stages';
import { resolveZoneCenter, walkableRatio } from './zone-placement';

const RADIUS = 3.5;
const box = (x: number, y: number, z: number, w: number, h: number, d: number): BoxSpec => ({
  x, y, z, w, h, d, color: '#888888', emissive: false,
});

describe('resolveZoneCenter', () => {
  it('歩ける場所は動かさず、床板の上面を高さにする', () => {
    const center = resolveZoneCenter(10, 20, [box(10, 0.1, 20, 30, 0.3, 30)], RADIUS);
    expect([center.x, center.y, center.z]).toEqual([10, 0.25, 20]);
  });

  it('建物の中になる拠点は、円の大半が歩ける場所へずらす', () => {
    const building = [box(0, 2.4, 0, 10, 4.8, 10)];
    const center = resolveZoneCenter(0, 0, building, RADIUS);
    expect(walkableRatio(center.x, center.z, building, RADIUS)).toBeGreaterThanOrEqual(0.9);
    expect(Math.hypot(center.x, center.z)).toBeLessThanOrEqual(12);
  });

  it('BOTが登れない台は避け、指定した向きにはずれにくい', () => {
    const platform = [box(0, 0.6, 0, 6, 1.2, 6)];
    const center = resolveZoneCenter(0, 0, platform, RADIUS, [1, 0]);
    expect(center.y).toBeLessThan(0.5);
    expect(center.x).toBe(0);
  });
});

describe('全ステージの拠点', () => {
  // match.ts のドミネーション3拠点とハードポイント5地点
  const spots = [
    [-0.3, 0.12], [0, 0], [0.3, -0.12],
    [-0.28, 0.1], [0.18, -0.22], [0.3, 0.15], [-0.15, 0.28],
  ] as const;

  it('どの拠点も、円内の6割以上を歩いて立てる', () => {
    const cramped: string[] = [];
    for (const def of STAGES) {
      const { boxes } = generateStage(def);
      for (const [fx, fz] of spots) {
        const balance = fx === 0 ? [0.6, -0.24] as const : undefined;
        const center = resolveZoneCenter(def.size * fx, def.size * fz, boxes, RADIUS, balance);
        const ratio = walkableRatio(center.x, center.z, boxes, RADIUS);
        if (ratio < 0.6) cramped.push(`${def.id} (${fx},${fz}) ${ratio.toFixed(2)}`);
      }
    }
    expect(cramped).toEqual([]);
  }, 60_000);
});
