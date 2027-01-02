import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLevels, loadPackImage } from './pack-files';

const live = (): AbortSignal => new AbortController().signal;

/** 名前に bad を含む物は毎回、flaky を含む物は1回目だけ失敗する */
function runtime(): { loadScene: (url: string) => Promise<THREE.Object3D>; clone: never; dispose: () => void } {
  const seen = new Set<string>();
  return {
    clone: undefined as never,
    dispose: () => undefined,
    loadScene: async (url) => {
      const first = !seen.has(url);
      seen.add(url);
      if (url.includes('bad') || (url.includes('flaky') && first)) throw new Error(url);
      const root = new THREE.Object3D();
      root.name = url;
      return root;
    },
  };
}

describe('模型の読み込み', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('1回だけの失敗は読み直す', async () => {
    const levels = await loadLevels(runtime(), ['a', 'flaky', 'c'], live());
    expect(levels.map((r) => r.name)).toEqual(['a', 'flaky', 'c']);
  });

  it('1段が読めなくても、隣の段で代える。粗い方を先に選ぶ', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect((await loadLevels(runtime(), ['bad', 'b', 'c'], live())).map((r) => r.name)).toEqual(['b', 'b', 'c']);
    expect((await loadLevels(runtime(), ['a', 'b', 'bad'], live())).map((r) => r.name)).toEqual(['a', 'b', 'b']);
  });

  it('全部読めないか、試合が終わった時は投げる', async () => {
    await expect(loadLevels(runtime(), ['bad1', 'bad2'], live())).rejects.toThrow('bad1');
    const over = new AbortController();
    over.abort();
    await expect(loadLevels(runtime(), ['bad', 'b'], over.signal)).rejects.toThrow('bad');
  });

  it('絵が読めなければ1色の絵にする', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetched = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetched);
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray) {} });
    vi.stubGlobal('createImageBitmap', async (from: { data: Uint8ClampedArray }) => from);
    const image = (await loadPackImage('x.webp', 512, live(), [1, 2, 3])) as unknown as { data: Uint8ClampedArray };
    expect(fetched).toHaveBeenCalledTimes(2);
    expect([...image.data]).toEqual([1, 2, 3, 255]);
  });
});
