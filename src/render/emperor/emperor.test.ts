import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { EmperorEnvApplier } from './env';
import type { EmperorEnv } from './fx';
import { BoltLayer, BoltSpec } from './bolts';
import { SlashLayer, SlashSpec } from './slashes';
import { SpriteLayer, SpriteSpec } from './sprites';

const spec = (life: number, delay = 0): SpriteSpec => {
  const s = new SpriteSpec().reset();
  s.life = life;
  s.delay = delay;
  return s;
};

describe('帝王の粒子の枠', () => {
  it('容量を超えたら古い物から上書きし、全部消えたら描画を止める', () => {
    const layer = new SpriteLayer(4, new THREE.ShaderMaterial(), 0, 'test');
    for (let i = 0; i < 9; i += 1) layer.emit(spec(1), 10);
    layer.flush(10);
    expect(layer.used).toBe(4);
    expect(layer.mesh.visible).toBe(true);
    layer.flush(11.5);
    expect(layer.used).toBe(0);
    expect(layer.mesh.visible).toBe(false);
    layer.dispose();
  });

  it('遅れて出る物がある間は消さない', () => {
    const layer = new SpriteLayer(4, new THREE.ShaderMaterial(), 0, 'test');
    layer.emit(spec(0.5, 2), 0);
    layer.flush(1.5);
    expect(layer.mesh.visible).toBe(true);
    layer.flush(2.6);
    expect(layer.mesh.visible).toBe(false);
    layer.dispose();
  });
});

describe('帝王の粒子の転送', () => {
  const material = new THREE.ShaderMaterial();
  const cases: [string, () => { mesh: THREE.Mesh; flush: (now: number) => void }, (layer: never) => void][] = [
    ['粒子', () => new SpriteLayer(8, material, 0, 'test'), (l: SpriteLayer) => l.emit(spec(1), 0)],
    ['稲妻', () => new BoltLayer(8, material, 0, 'test'), (l: BoltLayer) => l.emit(new BoltSpec(), 0)],
    ['斬撃', () => new SlashLayer(8, material, 0, 'test'), (l: SlashLayer) => l.emit(new SlashSpec(), 0)],
  ];
  it.each(cases)('描く前に更新が2回進んでも、1回目に出した%sを送り忘れない', (_name, make, emit) => {
    const layer = make();
    const attribute = Object.values(layer.mesh.geometry.attributes).find(
      (a): a is THREE.InterleavedBufferAttribute => a instanceof THREE.InterleavedBufferAttribute,
    )!;
    for (let step = 0; step < 2; step += 1) {
      emit(layer as never);
      layer.flush(step / 60);
    }
    const sent = new Set<number>();
    for (const { start, count } of attribute.data.updateRanges) for (let i = 0; i < count; i += 1) sent.add(start + i);
    expect(sent.size).toBe(attribute.data.stride * 2);
  });
});

describe('帝王の場面の色', () => {
  it('演出が終わったら光と霧を素の値へ戻す', () => {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xffffff, 2.5);
    scene.add(sun);
    scene.fog = new THREE.FogExp2(0x8899aa, 0.01);
    const applier = new EmperorEnvApplier(scene);
    const env: EmperorEnv = { light: 0.5, tint: new THREE.Color(1, 0.8, 1), saturation: 0.8, contrast: 1.1, vignette: 0.2, fog: new THREE.Color(0x100020), fogMix: 0.5 };
    applier.apply(env);
    expect(sun.intensity).toBeCloseTo(1.25);
    applier.apply({ ...env, light: 1, tint: new THREE.Color(1, 1, 1), vignette: 0, fogMix: 0 });
    expect(sun.intensity).toBe(2.5);
    expect(scene.fog.color.getHex()).toBe(0x8899aa);
  });
});
