import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { COMPILE_WAIT_LIMIT_MS, guardCompileAsync, keepPrograms, requestOffscreenPrograms, setCompileContext, trimPrograms } from './compile-guard';

interface Program {
  isReady(): boolean;
}

function fakeRenderer(programs: Map<THREE.Material, Program>, parallel = true) {
  const renderer = {
    compile: () => new Set(programs.keys()),
    compileAsync: vi.fn(),
    extensions: { has: () => parallel },
    properties: { get: (m: THREE.Material) => ({ currentProgram: programs.get(m) }) },
  } as unknown as THREE.WebGLRenderer;
  guardCompileAsync(renderer);
  return renderer;
}

describe('guardCompileAsync', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();

  it('全部の準備ができるまで待ってから解決する', async () => {
    let ready = false;
    const programs = new Map([[new THREE.MeshBasicMaterial(), { isReady: () => ready }]]);
    const done = vi.fn();
    void fakeRenderer(programs).compileAsync(scene, camera).then(done);
    await vi.advanceTimersByTimeAsync(50);
    expect(done).not.toHaveBeenCalled();
    ready = true;
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalledWith(scene);
  });

  it('ドライバが返事をしないままなら、上限で見切って先へ進む', async () => {
    const programs = new Map([[new THREE.MeshBasicMaterial(), { isReady: () => false }]]);
    const done = vi.fn();
    void fakeRenderer(programs).compileAsync(scene, camera).then(done);
    await vi.advanceTimersByTimeAsync(COMPILE_WAIT_LIMIT_MS - 100);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(done).toHaveBeenCalled();
  });

  it('待っている間に材質が消えても、例外を出さずに解決する', async () => {
    const gone = new THREE.MeshBasicMaterial();
    const programs = new Map<THREE.Material, Program>([
      [gone, { isReady: () => false }],
      [new THREE.MeshBasicMaterial(), { isReady: () => true }],
    ]);
    const done = vi.fn();
    void fakeRenderer(programs, false).compileAsync(scene, camera).then(done);
    programs.delete(gone);
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalled();
  });

  it('半透明の両面材質は、裏面用と表面用の両方ができるまで待つ', async () => {
    let backReady = false;
    const material = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide });
    const front = { isReady: () => true };
    const back = { isReady: () => backReady };
    const renderer = fakeRenderer(new Map([[material, front]]));
    renderer.properties.get = (() => ({
      currentProgram: front,
      programs: new Map([['front', front], ['back', back]]),
    })) as unknown as typeof renderer.properties.get;
    const done = vi.fn();
    void renderer.compileAsync(scene, camera).then(done);
    await vi.advanceTimersByTimeAsync(30);
    expect(done).not.toHaveBeenCalled();
    backReady = true;
    await vi.advanceTimersByTimeAsync(10);
    expect(done).toHaveBeenCalled();
  });

  it('登録したシーンは、本番の描画先と明かりの数にそろえてから compile し、描画先を戻す', async () => {
    const match = new THREE.Scene();
    const hdr = new THREE.WebGLRenderTarget(1, 1);
    const log: string[] = [];
    let current: THREE.WebGLRenderTarget | null = null;
    const renderer = {
      compile: () => {
        log.push(current === hdr ? 'HDRでcompile' : '画面でcompile');
        return new Set();
      },
      getRenderTarget: () => current,
      setRenderTarget: (target: THREE.WebGLRenderTarget | null) => { current = target; },
      extensions: { has: () => true },
      properties: { get: () => ({}) },
    } as unknown as THREE.WebGLRenderer;
    guardCompileAsync(renderer);
    setCompileContext(match, { target: () => hdr, prepare: () => log.push('明かりをそろえる') });

    await renderer.compileAsync(match, camera);
    expect(current).toBeNull();
    await renderer.compileAsync(new THREE.Group(), camera, match); // 一部分だけの compile も同じ扱い
    await renderer.compileAsync(scene, camera);
    expect(log).toEqual([
      '明かりをそろえる', 'HDRでcompile', '明かりをそろえる', 'HDRでcompile', '画面でcompile',
    ]);
  });
});

describe('keepPrograms', () => {
  it('最後の材質が消えてもプログラムを捨てさせない。作り直すとキーが変わる ShaderMaterial は対象外', () => {
    const programs: { type: string; usedTimes: number }[] = [];
    keepPrograms({ info: { programs } } as unknown as THREE.WebGLRenderer);
    const tracer = { type: 'LineBasicMaterial', usedTimes: 1 };
    const sky = { type: 'ShaderMaterial', usedTimes: 1 };
    programs.push(tracer);
    programs.push(sky);
    expect([...programs]).toEqual([tracer, sky]);
    tracer.usedTimes -= 1; // three の releaseProgram は 0 になったら捨てる
    sky.usedTimes -= 1;
    expect(tracer.usedTimes).toBe(1);
    expect(sky.usedTimes).toBe(0);
  });
});

describe('trimPrograms', () => {
  it('上限を超えた分だけ、どの材質も使っていない物を古い順に手放す', () => {
    const destroyed: number[] = [];
    const make = (id: number, usedTimes: number, type = 'MeshStandardMaterial') => ({
      id, type, usedTimes, destroy: () => destroyed.push(id),
    });
    const programs = [make(4, 1), make(1, 1), make(2, 3), make(3, 1), make(0, 1, 'ShaderMaterial')];
    trimPrograms({ info: { programs } } as unknown as THREE.WebGLRenderer, 3);
    expect(destroyed).toEqual([1, 3]);
    expect(programs.map((program) => program.id).sort()).toEqual([0, 2, 4]);
  });
});

describe('requestOffscreenPrograms: 場面の外の塗り', () => {
  it('影の種類が違う時に頼んでも同じ種類でそろえ、呼んだ側の種類は変えない', () => {
    const asked: number[] = [];
    for (const type of [THREE.BasicShadowMap, THREE.PCFShadowMap, THREE.PCFSoftShadowMap]) {
      const renderer = {
        shadowMap: { type },
        getRenderTarget: () => null,
        getActiveCubeFace: () => 0,
        setRenderTarget: () => undefined,
        compileAsync: (node: THREE.Object3D) => { asked.push(renderer.shadowMap.type); return Promise.resolve(node); },
      } as unknown as THREE.WebGLRenderer;
      void requestOffscreenPrograms(renderer, [new THREE.MeshBasicMaterial()]);
      expect(renderer.shadowMap.type).toBe(type);
    }
    expect(new Set(asked).size).toBe(1);
    expect(asked).toHaveLength(3);
  });
});
