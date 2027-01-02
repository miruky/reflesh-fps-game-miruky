import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { finalLens, pickFinalAngle, placeFinalAngle, pullIn, widenFov, type Clearance } from './final-angle';

const V = THREE.Vector3;
const open: Clearance = (_from, _dir, max) => max;
/** x = at の面に立つ、高さ制限の無い壁 */
const wallAtX = (at: number): Clearance => (from, dir, max) => {
  if (Math.abs(dir.x) < 1e-6) return max;
  const t = (at - from.x) / dir.x;
  return t > 0 && t < max ? t : max;
};

function screen(at: THREE.Vector3, look: THREE.Vector3, p: THREE.Vector3, fov = 46): THREE.Vector3 {
  const camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 500);
  camera.position.copy(at);
  camera.lookAt(look);
  camera.updateMatrixWorld();
  return p.clone().project(camera);
}

describe('決着の録画を外から見るカメラ', () => {
  const a = new V(0, 1.6, 0);

  it.each([2, 5, 9, 16, 30, 60])('%d m の撃ち合いで、撃った側も撃たれた側も画面に入る', (d) => {
    const b = new V(0, 1.6, d);
    const angle = pickFinalAngle(a, b, a, 1, open);
    const at = new V(), look = new V();
    placeFinalAngle(angle, a, b, at, look);
    const fov = 46 * finalLens(angle.kind, at.distanceTo(angle.kind === 'reverse' ? b : a), 1);
    for (const p of [a, b]) {
      const q = screen(at, look, p, fov);
      expect(Math.abs(q.x)).toBeLessThan(0.97);
      expect(Math.abs(q.y)).toBeLessThan(0.97);
      expect(q.z).toBeLessThan(1);
    }
  });

  it('遠くの相手も、点にならない大きさで写る', () => {
    const b = new V(0, 1.6, 50);
    const angle = pickFinalAngle(a, b, a, 1, open);
    const at = new V(), look = new V();
    placeFinalAngle(angle, a, b, at, look);
    const fov = 46 * finalLens(angle.kind, at.distanceTo(a), 1);
    const foot = b.clone().setY(0);
    expect((screen(at, look, b, fov).y - screen(at, look, foot, fov).y) / 2).toBeGreaterThan(0.07);
  });

  it('縦長の画面でだけ、画角を広げる', () => {
    expect(widenFov(40, 16 / 9, 1.5)).toBe(40);
    expect(widenFov(40, 0.66, 1.5)).toBeGreaterThan(60);
    expect(widenFov(40, 0.2, 1.5)).toBeLessThanOrEqual(80);
  });

  it('壁で下がれない時は、望遠にしない', () => {
    expect(finalLens('shoulder', 1.2, 1)).toBe(1);
    expect(finalLens('shoulder', 6.3, 1)).toBeLessThan(0.4);
  });

  it('近い撃ち合いは横から、遠い撃ち合いは肩越しに見る', () => {
    expect(pickFinalAngle(a, new V(0, 1.6, 6), a, 1, open).kind).toBe('side');
    expect(pickFinalAngle(a, new V(0, 1.6, 40), a, 1, open).kind).toBe('shoulder');
  });

  it('右に壁がある時は、左へ回る', () => {
    const b = new V(0, 1.6, 20);
    // 進む向き +z の右は -x
    const angle = pickFinalAngle(a, b, a, 1, wallAtX(-0.6));
    expect(angle.side).toBe(-1);
    const at = new V(), look = new V();
    placeFinalAngle(angle, a, b, at, look);
    expect(at.x).toBeGreaterThan(0);
  });

  it('同じ場所に重なっていても、向きが定まる', () => {
    const angle = pickFinalAngle(a, a.clone(), a, 1, open);
    expect(angle.along.length()).toBeCloseTo(1);
  });

  it('途中に壁があれば手前まで寄り、無ければ動かさない', () => {
    const at = new V(4, 1.6, 0);
    pullIn(a, at, wallAtX(2));
    expect(at.x).toBeGreaterThan(1);
    expect(at.x).toBeLessThan(2);
    const free = new V(4, 1.6, 0);
    pullIn(a, free, open);
    expect(free.x).toBe(4);
  });
});
