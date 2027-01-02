import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { LobbyAssets } from './lobby-assets';
import { GunSprites } from './gun-sprites';
import { Lobby } from './lobby';

vi.mock('three', async (original) => ({
  ...(await original<typeof THREE>()),
  PMREMGenerator: class {
    fromScene = (): object => ({ texture: null, dispose: () => undefined });
    dispose = (): void => undefined;
  },
}));
vi.mock('./lobby-assets', () => ({
  loadLobbyAssets: async (): Promise<LobbyAssets> => {
    const t = new THREE.Texture();
    return {
      meshes: [], soldier: null, armor: null, propsAll: t, propsRatio: t, lightCold: t, lightWarm: t,
      tileFloor: t, tileWall: t, tileKick: t, tileDoor: t, dispose: () => undefined,
    };
  },
}));

const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 5));

beforeEach(() => {
  const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => pen }) });
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
  vi.stubGlobal('ImageData', class {});
});
afterEach(() => vi.unstubAllGlobals());

describe('Lobby', () => {
  it('プログラムを作っている間に画面が変わったら、出来上がった場面を今の画面に合わせる', async () => {
    let compiled = (): void => undefined;
    const renderer = {
      getContext: () => ({ getExtension: () => null, getParameter: () => 'ANGLE Metal Renderer' }),
      getDrawingBufferSize: (v: THREE.Vector2) => v.set(960, 540),
      setRenderTarget: () => undefined,
      compileAsync: () => new Promise<void>((done) => (compiled = done)),
    } as unknown as THREE.WebGLRenderer;
    const lobby = new Lobby(renderer, { tier: 'low', reducedMotion: () => false });
    lobby.setView('hub');
    const started = lobby.start();
    await vi.waitFor(() => expect(compiled).not.toThrow());
    await settle();
    lobby.setView('armory');
    lobby.setBench({ weaponId: 'kaede-ar', attachments: [] });
    compiled();
    await started;
    const stage = (lobby as unknown as { stage: { viewName: string; benchItem: object | null } }).stage;
    expect(stage.viewName).toBe('armory');
    expect(stage.benchItem).not.toBeNull();
    lobby.stop();
  });

  it('GPU の無い機械では場面を作らず、静止画のままにする', async () => {
    const compileAsync = vi.fn();
    const renderer = {
      getContext: () => ({ getExtension: () => null, getParameter: () => 'Google SwiftShader' }),
      compileAsync,
    } as unknown as THREE.WebGLRenderer;
    const lobby = new Lobby(renderer, { tier: 'low', reducedMotion: () => false });
    await lobby.start();
    lobby.frame(0.016);
    expect(compileAsync).not.toHaveBeenCalled();
    expect(lobby.shown).toBe(false);
  });
});

describe('GunSprites', () => {
  const setup = (read: () => Promise<unknown>, lost = (): boolean => false) => {
    const render = vi.fn();
    const renderer = {
      shadowMap: { autoUpdate: false },
      getContext: () => ({ isContextLost: lost }),
      getClearAlpha: () => 1,
      setClearAlpha: () => undefined,
      getRenderTarget: () => null,
      setRenderTarget: () => undefined,
      clear: () => undefined,
      render,
      readRenderTargetPixelsAsync: read,
    } as unknown as THREE.WebGLRenderer;
    return { sprites: new GunSprites(renderer), render };
  };

  it('画素を読めなかった銃は、次に頼まれた時に描き直す', async () => {
    let broken = true;
    const { sprites } = setup(() => (broken ? Promise.reject(new Error('lost')) : Promise.resolve()));
    expect(await sprites.get('kaede-ar')).toBeNull();
    broken = false;
    expect(await sprites.get('kaede-ar')).not.toBeNull();
    sprites.release();
  });

  it('描画先を失っている間に描いた空の絵は残さない', async () => {
    let lost = true;
    const { sprites } = setup(() => Promise.resolve(), () => lost);
    expect(await sprites.get('kaede-ar')).toBeNull();
    lost = false;
    expect(await sprites.get('kaede-ar')).not.toBeNull();
    sprites.release();
  });

  it('出撃した後は、順番待ちの銃を描かない', async () => {
    const { sprites, render } = setup(() => Promise.resolve());
    const jobs = ['kaede-ar', 'suzume'].map((id) => sprites.get(id));
    sprites.stop();
    expect(await Promise.all(jobs)).toEqual([null, null]);
    expect(render).not.toHaveBeenCalled();
    expect(await sprites.get('suzume')).not.toBeNull();
    sprites.release();
  });
});
