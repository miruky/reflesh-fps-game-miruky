import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitStageGlbToCollision, type StageCollision } from './stage-glb-collision-fit';

type Box = StageCollision['solids'][number];

function mesh(material: string, { x, y, z, w, h, d }: Box): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const surface = new THREE.MeshStandardMaterial();
  surface.name = `HBMAT_test_${material}`;
  return new THREE.Mesh(geometry, surface);
}

const boundsOf = (object: THREE.Mesh): THREE.Box3 => new THREE.Box3().setFromObject(object);
const triangles = (object: THREE.Mesh): number => object.geometry.getIndex()!.count / 3;

describe('fitStageGlbToCollision: 外周の張り出し', () => {
  const rock = { x: 100, y: 2, z: 10, w: 10, h: 4, d: 6 };

  it('遊べる範囲へ張り出した外周の岩を外へ寄せる', () => {
    const object = mesh('terrain', rock);
    fitStageGlbToCollision(new THREE.Group().add(object), { half: 100, solids: [] });
    expect(boundsOf(object).min.x).toBeGreaterThanOrEqual(100);
    expect(boundsOf(object).max.x - boundsOf(object).min.x).toBeCloseTo(10, 4);
    expect(boundsOf(object).min.z).toBeCloseTo(7, 4);
  });

  it('中まで深く入り込んだ山も、中心が外周にあれば外へ寄せる', () => {
    const object = mesh('terrain', { x: 100, y: 10, z: 90, w: 64, h: 20, d: 40 });
    fitStageGlbToCollision(new THREE.Group().add(object), { half: 100, solids: [] });
    expect(boundsOf(object).min.x).toBeGreaterThanOrEqual(100);
  });

  it('当たり判定のある面、内側の面、他の材質は動かさない', () => {
    const walled = mesh('wall', rock);
    const inner = mesh('terrain', { ...rock, x: 40 });
    const road = mesh('road', rock);
    fitStageGlbToCollision(new THREE.Group().add(walled, inner, road), { half: 100, solids: [rock] });
    expect(boundsOf(walled).min.x).toBeCloseTo(95, 4);
    expect(boundsOf(inner).min.x).toBeCloseTo(35, 4);
    expect(boundsOf(road).min.x).toBeCloseTo(95, 4);
  });
});

describe('fitStageGlbToCollision: 発光板の下の支え板', () => {
  const glow = { x: 0, y: 4.25, z: 0, w: 10, h: 0.5, d: 2 };
  const fin = { x: 0, y: 2, z: 0, w: 10, h: 4, d: 1.2 };
  const post = { x: 20, y: 2, z: 0, w: 1, h: 4, d: 1 };
  const build = (solids: Box[]) => {
    const trim = mesh('trim', fin);
    const other = mesh('trim', post);
    fitStageGlbToCollision(
      new THREE.Group().add(mesh('emissive', glow), trim, other), { half: 100, solids },
    );
    return { trim: triangles(trim), other: triangles(other) };
  };

  it('当たり判定の無い支え板だけを消す', () => {
    expect(build([glow])).toEqual({ trim: 0, other: 12 });
  });

  it('正方形の発光板は、支え板がどちらの軸に沿っていても消す', () => {
    const square = { x: 0, y: 4.25, z: 0, w: 10, h: 0.5, d: 10 };
    for (const fins of [{ x: 0, y: 2, z: 0, w: 10, h: 4, d: 6 }, { x: 0, y: 2, z: 0, w: 6, h: 4, d: 10 }]) {
      const trim = mesh('trim', fins);
      fitStageGlbToCollision(new THREE.Group().add(mesh('emissive', square), trim), { half: 100, solids: [square] });
      expect(triangles(trim)).toBe(0);
    }
  });

  it('当たり判定で埋まっている壁は残し、細い柱が中にあるだけの板は消す', () => {
    expect(build([glow, fin]).trim).toBe(12);
    expect(build([glow, { ...fin, w: 0.7 }]).trim).toBe(0);
  });
});
