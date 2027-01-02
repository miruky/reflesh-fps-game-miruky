// 兵士とゾンビの模型の読み込み。1つ取り損ねただけで、全員が仮の人形のまま試合が終わるのを防ぐ
import type * as THREE from 'three';
import type { GltfRuntime } from './gltf-runtime';

/** 一時的な失敗なら、もう1回で直る */
export async function twice<T>(load: () => Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    return await load();
  } catch (error) {
    if (signal.aborted) throw error;
    return load();
  }
}

/** 細かさごとの形。読めなかった段は、隣の段の形で描く(粗い方を先に選び、重くしない) */
export async function loadLevels(runtime: GltfRuntime, urls: readonly string[], signal: AbortSignal): Promise<THREE.Object3D[]> {
  const loaded = await Promise.allSettled(urls.map((url) => twice(() => runtime.loadScene(url, signal), signal)));
  const got = loaded.map((r) => (r.status === 'fulfilled' ? r.value : null));
  const failed = loaded.find((r) => r.status === 'rejected');
  if (failed && (signal.aborted || !got.some(Boolean))) throw failed.reason;
  if (failed) console.warn('模型の一部を読めなかったので、別の細かさで代える', failed.reason);
  return got.map((root, i) => root ?? [...got.slice(i + 1), ...got.slice(0, i).reverse()].find(Boolean)!);
}

/** 絵を読む。読めなければ flat の1色にする */
export async function loadPackImage(
  url: string, size: number | null, signal: AbortSignal, flat: readonly [number, number, number],
): Promise<ImageBitmap> {
  const options: ImageBitmapOptions = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  try {
    return await twice(async () => {
      const response = await fetch(url, { signal });
      if (!response.ok) throw new Error(`絵 HTTP ${response.status}: ${url}`);
      const resize: ImageBitmapOptions = size ? { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' } : {};
      return createImageBitmap(await response.blob(), { ...options, ...resize });
    }, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    console.warn('絵を読めなかったので、1色で塗る', error);
    return createImageBitmap(new ImageData(new Uint8ClampedArray([...flat, 255]), 1, 1), options);
  }
}
