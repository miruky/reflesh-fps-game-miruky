import { afterEach, describe, expect, it, vi } from 'vitest';
import { allowsPrefetch } from '../core/prefetch';
import { warmMatchAssets } from './match-warmup';
import enemyManifest from '../../public/assets/aaa/enemies/manifest.json?raw';
import stageManifest from '../../public/assets/aaa/manifest.json?raw';

// 実在するファイルの一覧(中身は読まない)
const publicFiles = Object.keys(import.meta.glob('../../public/assets/aaa/**/*.glb', { query: '?url' }));
const exists = (url: string): boolean =>
  publicFiles.includes(`../../public/${url.replace(/^\//, '').replace(/\?.*$/, '')}`);

// 実物のmanifestを返す fetch。取得されたURLを記録する
function stubFetch(): string[] {
  const seen: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    seen.push(url);
    if (url.endsWith('enemies/manifest.json')) return new Response(enemyManifest);
    if (url.endsWith('manifest.json')) return new Response(stageManifest);
    return new Response('glb', { status: exists(url) ? 200 : 404 });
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

  it('試合が読むものと同じ実在のURLを、1度だけ取る', async () => {
    const seen = stubFetch();
    await warmMatchAssets({ stageId: 'souko', mode: 'tdm' }, 'medium');
    const glbs = seen.filter((url) => url.includes('.glb'));
    expect(glbs.filter((url) => url.includes('stages/souko-lod1.glb?v='))).toHaveLength(1);
    expect(glbs.filter((url) => url.includes('enemies/soldier-pack-lod'))).toHaveLength(3);
    expect(glbs).toHaveLength(4);
    for (const url of glbs) expect(exists(url)).toBe(true);

    seen.length = 0;
    await warmMatchAssets({ stageId: 'souko', mode: 'dom' }, 'medium');
    expect(seen).toEqual([]);
  });

  it('ゾンビは兵士を取らず、低画質は何も取らない', async () => {
    const seen = stubFetch();
    await warmMatchAssets({ stageId: 'z01', mode: 'zombie' }, 'medium');
    expect(seen.some((url) => url.includes('enemies/'))).toBe(false);
    seen.length = 0;
    await warmMatchAssets({ stageId: 'kunren', mode: 'tdm' }, 'low');
    expect(seen).toEqual([]);
  });
});
