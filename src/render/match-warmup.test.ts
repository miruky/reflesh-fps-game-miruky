import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowsBackdrop, allowsPrefetch } from '../core/prefetch';
import { warmMatchAssets } from './match-warmup';
import enemyManifest from '../../public/assets/aaa/enemies/manifest.json?raw';

// 実在するファイルの一覧(中身は読まない)
const publicFiles = Object.keys({
  ...import.meta.glob('../../public/assets/aaa/**/*.glb', { query: '?url' }),
  ...import.meta.glob('../../public/assets/world/**/*.{webp,bin,jpg,png}', { query: '?url' }),
});
const exists = (url: string): boolean =>
  publicFiles.includes(`../../public/${url.replace(/^\//, '').replace(/\?.*$/, '')}`);

// 取得されたURLを記録する fetch
function stubFetch(): string[] {
  const seen: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    seen.push(url);
    if (url.includes('enemies/manifest.json')) return new Response(enemyManifest);
    return new Response('data', { status: exists(url) ? 200 : 404 });
  }));
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe('出撃素材の先読み', () => {
  it('節約設定や遅い回線では取らない', () => {
    expect(allowsPrefetch(undefined)).toBe(true);
    expect(allowsPrefetch({ effectiveType: '4g' })).toBe(true);
    expect(allowsPrefetch({ saveData: true, effectiveType: '4g' })).toBe(false);
    for (const effectiveType of ['slow-2g', '2g', '3g']) {
      expect(allowsPrefetch({ effectiveType })).toBe(false);
    }
  });

  it('画面に出す背景は、3g の見積もりでは止めない', () => {
    expect(allowsBackdrop(undefined)).toBe(true);
    expect(allowsBackdrop({ effectiveType: '3g' })).toBe(true);
    expect(allowsBackdrop({ effectiveType: '2g' })).toBe(false);
    expect(allowsBackdrop({ saveData: true, effectiveType: '4g' })).toBe(false);
  });

  it('試合が読むものと同じ実在のURLを取り、建物の3Dモデルは取らない', async () => {
    const seen = stubFetch();
    await warmMatchAssets({ stageId: 'souko', mode: 'tdm' }, 'medium');
    const glbs = seen.filter((url) => url.includes('.glb'));
    expect(glbs.every((url) => url.includes('enemies/soldier-pack-lod'))).toBe(true);
    expect(glbs).toHaveLength(3);
    const world = seen.filter((url) => url.includes('assets/world/'));
    expect(world.some((url) => url.includes('world/sky/'))).toBe(true);
    expect(world.some((url) => url.includes('world/tex/'))).toBe(true);
    expect(world.filter((url) => url.endsWith('props/props.bin'))).toHaveLength(1);
    for (const url of [...glbs, ...world]) expect(exists(url), url).toBe(true);

    seen.length = 0;
    await warmMatchAssets({ stageId: 'souko', mode: 'dom' }, 'medium');
    // 形の読み込みは偽の中身で失敗するので、次の機会にもう一度試す
    expect(seen.filter((url) => !url.endsWith('props.bin'))).toEqual([]);
  });

  it('低画質でも兵士を取り、ゾンビは兵士を取らない', async () => {
    vi.resetModules();
    const fresh = await import('./match-warmup');
    const seen = stubFetch();
    await fresh.warmMatchAssets({ stageId: 'z01', mode: 'zombie' }, 'medium');
    expect(seen.some((url) => url.includes('enemies/'))).toBe(false);
    expect(seen.some((url) => url.includes('assets/world/'))).toBe(true);
    seen.length = 0;
    await fresh.warmMatchAssets({ stageId: 'kunren', mode: 'training' }, 'low');
    expect(seen.some((url) => url.includes('enemies/'))).toBe(true);
  });
});
