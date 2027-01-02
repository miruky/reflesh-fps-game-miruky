import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PointLightSlots } from '../light-slots';
import { CombatFx, type FxSurface } from './combat-fx';
import { projectileGeometry, projectileMaterial } from './projectiles';
import { FX_PARTICLE_CAPACITY } from './particles';

const UP = new THREE.Vector3(0, 1, 0);
const DOWN = new THREE.Vector3(0, -1, 0);
const AT = new THREE.Vector3(2, 0, 3);
const SURFACES: FxSurface[] = ['concrete', 'metal', 'wood', 'dirt', 'sand', 'grass', 'snow', 'glass', 'water', 'flesh'];

function make(): { fx: CombatFx; scene: THREE.Scene } {
  const scene = new THREE.Scene();
  return { fx: new CombatFx(scene), scene };
}

/** 粒の値を読む。particles.ts の並びに合わせる */
function row(fx: CombatFx, i: number): { r: number; g: number; b: number; additive: number; life: number } {
  const d = (fx.particles.mesh.geometry.getAttribute('aPos') as THREE.InterleavedBufferAttribute).data.array;
  const at = i * 24;
  return { life: d[at + 7]!, r: d[at + 12]!, g: d[at + 13]!, b: d[at + 14]!, additive: d[at + 17]! };
}

describe('CombatFx', () => {
  it('何発撃っても、シーンの物と描画呼び出しは増えない', () => {
    const { fx, scene } = make();
    const before = scene.children.length;
    for (let i = 0; i < 200; i += 1) {
      fx.impact(AT, UP, SURFACES[i % SURFACES.length]!, DOWN);
      fx.tracer(AT, new THREE.Vector3(0, 0, -30), 1, 0.6, 0.2, 0.01, 3, 1);
      fx.ejectShell(AT, UP, 0, 'rifle');
    }
    fx.explosion(AT, 4, AT);
    expect(scene.children.length).toBe(before);
    expect(before).toBe(3);
  });

  it('どの材質でも粒が出て、数秒で全部消える', () => {
    for (const surface of SURFACES) {
      const { fx } = make();
      fx.impact(AT, UP, surface, DOWN);
      expect(fx.particles.pushed, surface).toBeGreaterThan(0);
      fx.update(0.01);
      expect(fx.particles.mesh.visible).toBe(true);
      for (let i = 0; i < 300; i += 1) fx.update(1 / 60);
      expect(fx.particles.mesh.visible, surface).toBe(false);
    }
  });

  it('一度に出す粒は、器の半分までに収まる(古い粒を急に消さない)', () => {
    const { fx } = make();
    for (let i = 0; i < 5; i += 1) fx.explosion(AT, 6, AT);
    expect(fx.particles.pushed).toBeLessThan(FX_PARTICLE_CAPACITY / 2);
  });

  it('血を切ると、赤い粒も血の跡も出ない', () => {
    const { fx } = make();
    fx.blood = false;
    for (let i = 0; i < 20; i += 1) fx.bodyHit(AT, UP, 1.5, true);
    fx.bloodOnWall(AT, UP, 1);
    for (let i = 0; i < fx.particles.pushed; i += 1) {
      const p = row(fx, i);
      expect(p.r).toBeLessThan(p.g * 1.5);
    }
    expect(fx.decals.mesh.visible).toBe(false);
  });

  it('爆発の光は、灯の数を変えずに消える。点滅を抑える設定では光らない', () => {
    const scene = new THREE.Scene();
    const fx = new CombatFx(scene);
    const slots = new PointLightSlots(scene);
    fx.lightSlots = slots;
    const lit = (): number => {
      let n = 0;
      scene.traverse((o) => {
        if (o instanceof THREE.PointLight && o.intensity > 0) n += 1;
      });
      return n;
    };
    const total = (): number => scene.children.filter((o) => o instanceof THREE.PointLight).length;
    const count = total();
    fx.calm = true;
    fx.explosion(AT, 4, AT);
    slots.updateFlashes(0.01);
    expect(lit()).toBe(0);
    fx.calm = false;
    fx.explosion(AT, 4, AT);
    slots.updateFlashes(0.01);
    expect(lit()).toBe(1);
    expect(total()).toBe(count);
    for (let i = 0; i < 60; i += 1) slots.updateFlashes(1 / 60);
    expect(lit()).toBe(0);
  });
});

describe('飛んでいる物の形', () => {
  it('どの形も数百枚の三角形までで、座標が有限で、材質は1枚を分け合う', () => {
    for (const shape of ['rocket', 'frag', 'smoke', 'flash', 'incendiary'] as const) {
      const geometry = projectileGeometry(shape);
      const position = geometry.getAttribute('position');
      expect(Array.from(position.array).every(Number.isFinite), shape).toBe(true);
      expect(position.count / 3, shape).toBeLessThan(700);
      expect(geometry.getAttribute('color').count, shape).toBe(position.count);
      expect(projectileGeometry(shape)).toBe(geometry);
    }
    expect(projectileMaterial()).toBe(projectileMaterial());
  });
});
