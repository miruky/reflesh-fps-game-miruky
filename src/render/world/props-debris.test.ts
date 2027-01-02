import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { PropDebris, type DebrisSample } from './props-debris';

const sample = (layer: string): DebrisSample => ({ uv: [0, 0], tint: [128, 128, 128, 255], fx: [0, 0, 0, 0], layer });

describe('壊れた物の破片', () => {
  it('床で止まり、時間が来たら消えて、描かれなくなる', () => {
    const debris = new PropDebris(new THREE.MeshBasicMaterial());
    expect(debris.mesh.visible).toBe(false);
    debris.burst({ x: 3, y: 0.5, z: -2 }, { x: 1, y: 1, z: 1 }, [sample('wood'), sample('rock'), sample('metal')]);
    expect(debris.mesh.visible).toBe(true);
    for (let i = 0; i < 180; i += 1) debris.update(1 / 60);
    const at = debris.mesh.geometry.getAttribute('position');
    for (let i = 0; i < 3 * 24; i += 1) {
      expect(at.getY(i)).toBeGreaterThan(-0.05);
      expect(at.getY(i)).toBeLessThan(0.4);
    }
    for (let i = 0; i < 240; i += 1) debris.update(1 / 60);
    expect(debris.mesh.visible).toBe(false);
    debris.dispose();
  });

  it('続けて壊しても、片の数は増えない', () => {
    const debris = new PropDebris(new THREE.MeshBasicMaterial());
    const count = debris.mesh.geometry.getAttribute('position').count;
    for (let i = 0; i < 40; i += 1) debris.burst({ x: 0, y: 0.5, z: 0 }, { x: 1, y: 1, z: 1 }, Array.from({ length: 24 }, () => sample('paint')));
    expect(debris.mesh.geometry.getAttribute('position').count).toBe(count);
    for (let i = 0; i < 420; i += 1) debris.update(1 / 60);
    expect(debris.mesh.visible).toBe(false);
    debris.dispose();
  });
});
