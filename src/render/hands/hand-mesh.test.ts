import { describe, expect, it, vi } from 'vitest';

type HandMesh = typeof import('./hand-mesh');

// 形はモジュール内に持ち続けるので、毎回読み直して作らせる
async function fresh(): Promise<HandMesh> {
  vi.resetModules();
  return import('./hand-mesh');
}

const attributes = (mesh: HandMesh): number[][] =>
  ([-1, 1] as const).flatMap((side) => {
    const { geometry } = mesh.getHandGeometry(side);
    return ['position', 'normal', 'color', 'surf', 'skinIndex', 'skinWeight'].map((name) =>
      Array.from(geometry.getAttribute(name).array),
    );
  });

describe('手の形の先作り', () => {
  it('小分けに作っても、一度に作った形と同じになる', async () => {
    const direct = attributes(await fresh());
    const sliced = await fresh();
    let clock = 0;
    let slices = 0;
    // 予算0の呼び出しは1区切りだけ進む
    while (!sliced.prewarmHandGeometry(0, () => clock++)) slices += 1;
    expect(slices).toBeGreaterThan(20);
    expect(attributes(sliced)).toEqual(direct);
  });
});
