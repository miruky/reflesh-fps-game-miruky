import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WEAPON_DEFS } from '../game/weapons';
import { BOW_DRAW, BOW_LIMBS, layoutBow, layoutFan } from './exotic-layout';
import { ViewModel, buildGunBody } from './viewmodel';

const bow = () => buildGunBody(WEAPON_DEFS['gekkou-bow']!).gun;
const fan = () => buildGunBody(WEAPON_DEFS['fujin-fan']!).gun;

/** 長さ1で作った弦の、弭側と矢筈側の端。 */
function stringEnds(gun: THREE.Object3D, name: string): { tip: THREE.Vector3; nock: THREE.Vector3 } {
  const string = gun.getObjectByName(name)!;
  string.updateMatrix();
  return {
    tip: new THREE.Vector3(0, 0.5, 0).applyMatrix4(string.matrix),
    nock: new THREE.Vector3(0, -0.5, 0).applyMatrix4(string.matrix),
  };
}

describe('和弓', () => {
  it.each([0, 0.5, 1])('引き %s でも弦は両端の弭に掛かり、上下の弦が矢筈で出会う', (pull) => {
    const gun = bow();
    layoutBow(gun, pull);
    const top = stringEnds(gun, 'vm:strT');
    const bottom = stringEnds(gun, 'vm:strB');
    for (const [limbName, ends] of [['vm:limbT', top], ['vm:limbB', bottom]] as const) {
      const limb = gun.getObjectByName(limbName)!;
      limb.updateMatrix();
      const points = BOW_LIMBS[limbName];
      const tip = new THREE.Vector3(...points[points.length - 1]!).applyMatrix4(limb.matrix);
      expect(ends.tip.distanceTo(tip)).toBeLessThan(1e-6);
    }
    expect(top.nock.distanceTo(bottom.nock)).toBeLessThan(1e-6);
  });

  it('引くと弦・矢・弭がすべて射手側(+Z)へ動く', () => {
    const gun = bow();
    const nock = stringEnds(gun, 'vm:strT').nock.z;
    const tip = stringEnds(gun, 'vm:strT').tip.z;
    const shaft = gun.getObjectByName('vm:arrowShaft')!.position.z;
    layoutBow(gun, 1);
    expect(stringEnds(gun, 'vm:strT').nock.z).toBeCloseTo(nock + BOW_DRAW, 6);
    expect(stringEnds(gun, 'vm:strT').tip.z).toBeGreaterThan(tip + 0.02);
    expect(gun.getObjectByName('vm:arrowShaft')!.position.z).toBeCloseTo(shaft + BOW_DRAW, 6);
  });
});

describe('鉄扇', () => {
  const roots = (gun: THREE.Object3D): THREE.Vector3[] => gun.children
    .filter((n) => n.name === 'vm:fanRib')
    .map((n) => {
      n.updateMatrix();
      return new THREE.Vector3(0, -(n.userData.fanRadius as number), 0).applyMatrix4(n.matrix);
    });

  it('骨の根元は要の1点に集まり、溜めて戻しても離れない', () => {
    const gun = fan();
    for (const spread of [0, 1, 0]) {
      layoutFan(gun, spread);
      const points = roots(gun);
      expect(points).toHaveLength(9);
      for (const p of points) expect(p.distanceTo(points[0]!)).toBeLessThan(1e-6);
    }
  });

  it('骨は外側へ広がり、溜めると左右の端がさらに開く', () => {
    const gun = fan();
    const width = (): number => {
      const tips = gun.children.filter((n) => n.name === 'vm:fanTip').map((n) => n.position.x);
      return Math.max(...tips) - Math.min(...tips);
    };
    const closed = width();
    expect(closed).toBeGreaterThan(0.35);
    layoutFan(gun, 1);
    expect(width()).toBeGreaterThan(closed + 0.03);
  });
});

describe('大きな銃のリロード', () => {
  it('修羅はリロード中に待機姿勢より上へ出ず、正面をふさがない', () => {
    const state = {
      adsProgress: 0, mouseDX: 0, mouseDY: 0, moveFactor: 0, grounded: true, reloadRatio: null as number | null,
      raiseRatio: 0, motionScale: 1, alive: true, scopeReveal01: 0, sprinting: false,
    };
    const vm = new ViewModel(new THREE.PerspectiveCamera());
    vm.setWeapon(WEAPON_DEFS['shura-lmg']!);
    for (let i = 0; i < 60; i += 1) vm.update(1 / 60, state);
    const rest = vm.root.position.y;
    for (let i = 1; i < 20; i += 1) {
      vm.update(1 / 60, { ...state, reloadRatio: i / 20 });
      expect(vm.root.position.y).toBeLessThanOrEqual(rest + 0.005);
    }
    vm.dispose();
  });
});
