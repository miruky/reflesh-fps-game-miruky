import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Effects } from './effects';
import { POINT_LIGHT_SLOTS, PointLightSlots, skipDarkPointLights } from './light-slots';

function shownLights(scene: THREE.Scene): number {
  let count = 0;
  scene.traverseVisible((node) => {
    if (node instanceof THREE.PointLight) count += 1;
  });
  return count;
}

describe('PointLightSlots: 点光源の数を一定に保つ', () => {
  function setup() {
    const scene = new THREE.Scene();
    const gun = new THREE.Group();
    gun.add(new THREE.PointLight(0xffffff, 0, 8));
    scene.add(gun);
    const slots = new PointLightSlots(scene);
    const count = (): number => {
      slots.sync();
      return shownLights(scene);
    };
    return { scene, gun, slots, count };
  }

  it('銃口の光が銃ごと隠れても(スコープ、死亡)、戻っても数は同じ', () => {
    const { gun, count } = setup();
    expect(count()).toBe(POINT_LIGHT_SLOTS);
    gun.visible = false;
    expect(count()).toBe(POINT_LIGHT_SLOTS);
    gun.visible = true;
    expect(count()).toBe(POINT_LIGHT_SLOTS);
  });

  it('焼夷弾の火が重なって燃えている間も、消えたあとも数は同じ', () => {
    const { scene, slots, count } = setup();
    const effects = new Effects(scene);
    effects.lightSlots = slots;
    for (let i = 0; i < 3; i += 1) {
      effects.firePatch(new THREE.Vector3(i, 0, 0), 2, 0.5);
      expect(count()).toBe(POINT_LIGHT_SLOTS);
    }
    effects.update(1);
    expect(count()).toBe(POINT_LIGHT_SLOTS);
  });

  it('片付けるとシーンに何も残さない', () => {
    const { scene, gun, slots } = setup();
    slots.dispose();
    expect(scene.children).toEqual([gun]);
  });
});

describe('skipDarkPointLights', () => {
  it('今の three の点光源のくり返しを書き換えられている(版を上げて空振りしたら気づくため)', () => {
    expect(THREE.ShaderChunk.lights_fragment_begin).toContain('if ( pointLight.color != vec3( 0.0 ) ) {');
  });

  it('見知らぬ中身なら手を付けない', () => {
    expect(skipDarkPointLights('void main() {}')).toBe('void main() {}');
  });
});
