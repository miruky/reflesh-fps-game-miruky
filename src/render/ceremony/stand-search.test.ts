import { describe, expect, it } from 'vitest';
import { ARC, judgeStand, StandSearch, standSpots, type StandInput, type StandProbe } from './stand-search';

type Box = readonly [x0: number, y0: number, z0: number, x1: number, y1: number, z1: number];
/** 床と箱だけの世界。レイと箱の交差をそのまま解く */
function world(boxes: readonly Box[]): StandProbe {
  const all: Box[] = [[-200, -1, -200, 200, 0, 200], ...boxes];
  return (x, y, z, dx, dy, dz, max) => {
    let best = max;
    for (const [x0, y0, z0, x1, y1, z1] of all) {
      let near = 0, far = best;
      for (const [o, d, lo, hi] of [[x, dx, x0, x1], [y, dy, y0, y1], [z, dz, z0, z1]] as const) {
        if (Math.abs(d) < 1e-9) {
          if (o < lo || o > hi) { near = Infinity; break; }
          continue;
        }
        const a = (lo - o) / d, b = (hi - o) / d;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
      }
      if (near <= far && near < best) best = near;
    }
    return best;
  };
}
const input = (boxes: readonly Box[], more: Partial<StandInput> = {}): StandInput => ({
  spots: [[0, 0, 0]], landmarks: [], sun: [0, 1, 0], half: 60, avoid: [], probe: world(boxes), ...more,
});

describe('表彰の場所探し', () => {
  it('平らで開けた所なら立てる', () => {
    const stand = judgeStand(input([]), [0, 0, 0]);
    expect(stand).not.toBeNull();
    expect(stand!.y).toBeCloseTo(0);
    expect(stand!.sunny).toBe(true);
    expect(stand!.covered).toBe(false);
  });

  it('目より低い俵でも、カメラと兵士の間にあれば別の向きを選ぶ', () => {
    // 北(-z)に俵を置く。高さ1.2mなので、目の高さのレイには当たらない
    const stand = judgeStand(input([[-3, 0, -5, 3, 1.2, -3.5]], { landmarks: [[0, 20, 60]] }), [0, 0, 0])!;
    expect(stand).not.toBeNull();
    expect(Math.cos(stand.yaw)).toBeLessThan(0.5);
  });

  it('箱の中、狭い所、段差の上、拠点の輪、場外の近くには立たない', () => {
    expect(judgeStand(input([[-1, 0, -1, 1, 3, 1]]), [0, 0, 0])).toBeNull();
    expect(judgeStand(input([[-3, 0, 1.2, 3, 3, 1.6]]), [0, 0, 0])).toBeNull();
    expect(judgeStand(input([[0.6, 0, -4, 4, 0.5, 4]]), [0, 0, 0])).toBeNull();
    expect(judgeStand(input([], { avoid: [[1, 1, 3.5]] }), [0, 0, 0])).toBeNull();
    expect(judgeStand(input([], { half: 20 }), [18, 0, 0])).toBeNull();
  });

  it('カメラは壁の側に立たない', () => {
    // -z 側の 5m 先に壁。カメラはそちらに入れない
    const probe = world([[-40, 0, -6, 40, 8, -5]]);
    const stand = judgeStand(input([], { probe }), [0, 0, 0])!;
    for (const turn of [0, ARC.spread, -ARC.spread]) {
      const z = -Math.cos(stand.yaw + turn) * ARC.radius;
      expect(z).toBeGreaterThan(-5);
    }
  });

  it('大きな建物が後ろに入る向きを選ぶ', () => {
    const stand = judgeStand(input([], { landmarks: [[0, 20, 150]] }), [0, 0, 0])!;
    // カメラは兵士の向く側にいるので、兵士は建物に背を向ける
    expect(-Math.cos(stand.yaw)).toBeLessThan(-0.7);
  });

  it('屋根の下より、日の当たる所を選ぶ。分けて進めても同じ所に決まる', () => {
    const roof: Box = [-8, 5, -8, 8, 5.4, 8];
    const given = input([roof], { spots: [[0, 0, 0], [25, 0, 0]] });
    const once = new StandSearch(given);
    once.step(1e9);
    expect(once.done).toBe(true);
    expect(once.best!.x).toBe(25);
    const slow = new StandSearch(given);
    let steps = 0;
    while (!slow.done) { slow.step(0, () => 0); steps += 1; }
    expect(steps).toBe(2);
    expect(slow.best).toEqual(once.best);
  });

  it('候補は互いに離れていて、場内に収まる', () => {
    const spots = standSpots(60, [[10, 0, 10], [11, 0, 10]]);
    for (let i = 0; i < spots.length; i += 1) {
      expect(Math.max(Math.abs(spots[i]![0]), Math.abs(spots[i]![2]))).toBeLessThan(60);
      for (let j = i + 1; j < spots.length; j += 1) expect(Math.hypot(spots[i]![0] - spots[j]![0], spots[i]![2] - spots[j]![2])).toBeGreaterThan(5);
    }
  });
});
