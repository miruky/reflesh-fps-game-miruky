import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { guardCompileAsync } from './compile-guard';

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
});
