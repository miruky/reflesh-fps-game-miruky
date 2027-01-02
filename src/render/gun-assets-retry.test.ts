// @ts-expect-error 実行は node だが、@types/node は入れていない
import { gzipSync } from 'node:zlib';
import * as THREE from 'three';
import { afterEach, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ ready: false }));
vi.mock('./gltf-runtime.js', () => ({
  createGltfRuntime: () => {
    if (!runtime.ready) throw new Error('読み込み器が届かない');
    return {
      loadScene: () => {
        const body = new THREE.Mesh(new THREE.BoxGeometry());
        body.name = 'body';
        for (const name of ['_base', '_surf']) body.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(24 * 4), 4));
        return Promise.resolve(new THREE.Group().add(body));
      },
    };
  },
}));

afterEach(() => vi.unstubAllGlobals());

it('読み込み器を一度取り損ねても、次の試合では銃のモデルを読む', async () => {
  const { gunModel, loadGunModels } = await import('./gun-assets');
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(new Uint8Array(gzipSync('glb')))));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await loadGunModels(['ar-famas'], '/');
  expect(warn).toHaveBeenCalled();
  expect(gunModel('ar-famas')).toBeNull();
  runtime.ready = true;
  await loadGunModels(['ar-famas'], '/');
  expect(gunModel('ar-famas')).not.toBeNull();
});
