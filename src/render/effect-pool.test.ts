import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EffectPool } from './effect-pool';
import { Effects } from './effects';

/** make を呼ぶ間に Math.random が何回呼ばれたか */
function randomCalls(make: () => unknown): number {
  const spy = vi.spyOn(Math, 'random');
  make();
  const count = spy.mock.calls.length;
  spy.mockRestore();
  return count;
}

const params = { color: 0xff8800, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false };

afterEach(() => vi.restoreAllMocks());

describe('EffectPool', () => {
  it('使い回しても、共有の乱数は作った時と同じ回数だけ進む', () => {
    const pool = new EffectPool();
    const plain = randomCalls(() => new THREE.MeshBasicMaterial(params));
    let material!: THREE.Material;
    let geometry!: THREE.BufferGeometry;
    expect(randomCalls(() => (material = pool.meshMaterial(params)))).toBe(plain);
    expect(randomCalls(() => (geometry = pool.lineGeometry(2)))).toBe(randomCalls(() => new THREE.BufferGeometry()));
    const ring = randomCalls(() => new THREE.RingGeometry(0.5, 0.8, 24));
    expect(randomCalls(() => pool.ring(0.5, 0.8, 24))).toBe(ring);
    pool.release(material);
    pool.release(geometry);
    expect(randomCalls(() => pool.meshMaterial(params))).toBe(plain);
    expect(randomCalls(() => pool.lineGeometry(2))).toBe(plain);
    expect(randomCalls(() => pool.ring(0.5, 0.8, 24))).toBe(ring);
  });

  it('返した材質は、指定の無い項目も作りたての値に戻して渡す', () => {
    const pool = new EffectPool();
    const first = pool.meshMaterial(params);
    first.color.setHex(0x123456);
    first.opacity = 0.01;
    pool.release(first);
    const second = pool.meshMaterial({ transparent: true });
    const fresh = new THREE.MeshBasicMaterial({ transparent: true });
    expect(second).toBe(first);
    expect(second.color.equals(fresh.color)).toBe(true);
    expect([second.opacity, second.blending, second.depthWrite]).toEqual([fresh.opacity, fresh.blending, fresh.depthWrite]);
  });

  it('面の向きが違う材質は混ぜない', () => {
    const pool = new EffectPool();
    const front = pool.meshMaterial(params);
    pool.release(front);
    expect(pool.meshMaterial({ ...params, side: THREE.DoubleSide })).not.toBe(front);
  });

  it('同じ物を2回返しても、2か所へ貸さない', () => {
    const pool = new EffectPool();
    const material = pool.lineMaterial(params);
    pool.release(material);
    pool.release(material);
    expect(pool.lineMaterial(params)).toBe(material);
    expect(pool.lineMaterial(params)).not.toBe(material);
  });

  it('使い回した線の形は、新しい点の範囲で画面内かを判定する', () => {
    const pool = new EffectPool();
    const first = pool.lineGeometry(2).setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0)]);
    first.computeBoundingSphere();
    pool.release(first);
    const second = pool.lineGeometry(2).setFromPoints([new THREE.Vector3(10, 0, 0), new THREE.Vector3(12, 0, 0)]);
    expect(second).toBe(first);
    expect(second.boundingSphere).toBeNull();
    second.computeBoundingSphere();
    expect(second.boundingSphere!.center.x).toBe(11);
  });

  it('借り物でなければ引き取らない。dispose で借り物と共有の形を解放する', () => {
    const pool = new EffectPool();
    expect(pool.release(new THREE.MeshBasicMaterial())).toBe(false);
    const material = pool.meshMaterial(params);
    const ring = pool.ring(0.5, 0.8, 24);
    const disposed = vi.fn();
    material.addEventListener('dispose', disposed);
    ring.addEventListener('dispose', disposed);
    expect(pool.release(ring)).toBe(true);
    expect(disposed).not.toHaveBeenCalled();
    pool.dispose();
    expect(disposed).toHaveBeenCalledTimes(2);
  });
});

describe('Effects の使い回し', () => {
  it('消えた演出の材質と形を次の演出で使い、本数ぶん作り直さない', () => {
    const scene = new THREE.Scene();
    const fx = new Effects(scene);
    const lines = (): THREE.Line[] => scene.children.filter((child): child is THREE.Line => child instanceof THREE.Line);
    const from = new THREE.Vector3(0, 1, 0);
    const to = new THREE.Vector3(0, 1, -10);
    fx.tracer(from, to, 0xffaa33);
    const [first] = lines();
    const material = first!.material;
    const geometry = first!.geometry;
    fx.update(1);
    expect(lines()).toHaveLength(0);
    fx.tracer(from, to, 0x66ccff);
    const [second] = lines();
    expect(second!.material).toBe(material);
    expect(second!.geometry).toBe(geometry);
    fx.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
