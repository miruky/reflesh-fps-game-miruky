import { describe, expect, it } from 'vitest';
import { generateStage } from '../../game/stage';
import { STAGES } from '../../game/stages';
import { propThemeFor } from './props-themes';
import { grassMap, mowMap } from './vegetation';

const stage = STAGES.find((s) => s.id === 'tanada')!;
const { boxes } = generateStage(stage);
const grass = propThemeFor('tanada').grass!;
const at = (map: Uint8Array, x: number, z: number): number => {
  const n = Math.sqrt(map.length);
  const k = n / stage.size;
  return map[Math.floor((z + stage.size / 2) * k) * n + Math.floor((x + stage.size / 2) * k)]!;
};

describe('草の生える所', () => {
  it('箱の中と道の上には生えない', () => {
    const map = grassMap({ stage, boxes, roads: [{ axis: 'x', center: 20, half: 4 }] as never, grass, hardness: () => 0 });
    expect(map.reduce((a, b) => a + b, 0) / map.length).toBeGreaterThan(10);
    for (const b of boxes) {
      if (b.ghost || b.decor || b.legacyHorizon || b.y - b.h / 2 > 1.2 || Math.abs(b.x) > stage.size / 2 - 1 || Math.abs(b.z) > stage.size / 2 - 1) continue;
      expect(at(map, b.x, b.z)).toBe(0);
    }
    for (let x = -stage.size / 2 + 2; x < stage.size / 2 - 2; x += 7) expect(at(map, x, 20)).toBe(0);
  });

  it('舗装の上は土の上よりずっと少ない', () => {
    const sum = (hard: number): number => grassMap({ stage, boxes, roads: [], grass, hardness: () => hard }).reduce((a, b) => a + b, 0);
    expect(sum(1)).toBeLessThan(sum(0) * 0.35);
  });

  it('表彰の立ち位置からカメラまでの草だけを抜き、縁は少しずつ低くする', () => {
    const map = new Uint8Array(grassMap({ stage, boxes, roads: [], grass, hardness: () => 0 }).length).fill(200);
    mowMap(map, stage.size, 10, -20, 16, -20, 2.6);
    for (const x of [8.5, 10, 13, 16, 17.5]) for (const z of [-21.5, -20, -18.5]) expect(at(map, x, z)).toBe(0);
    expect(at(map, 13, -16.7)).toBeGreaterThan(0);
    expect(at(map, 13, -16.7)).toBeLessThan(200);
    for (const [x, z] of [[4, -20], [22, -20], [13, -14], [13, -26], [-60, 40]] as const) expect(at(map, x, z)).toBe(200);
  });
});
