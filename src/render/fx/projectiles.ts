import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GrenadeKind } from '../../game/grenades';

/** 飛んでいる弾と投げ物の形。どれも1枚の材質を分け合い、色は頂点に持たせる */
export type ProjectileShape = GrenadeKind | 'rocket';

const geometries = new Map<ProjectileShape, THREE.BufferGeometry>();
let material: THREE.MeshStandardMaterial | null = null;

function paint(geometry: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const plain = geometry.index ? geometry.toNonIndexed() : geometry;
  plain.deleteAttribute('uv');
  const color = new THREE.Color(hex);
  const n = plain.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) color.toArray(colors, i * 3);
  plain.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  if (plain !== geometry) geometry.dispose();
  return plain;
}

/** 半径と高さを下から並べて、回した形にする */
const turned = (hex: number, points: readonly (readonly [number, number])[], sides = 12): THREE.BufferGeometry =>
  paint(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), sides), hex);

const block = (hex: number, w: number, h: number, d: number, x: number, y: number, z: number, tilt = 0): THREE.BufferGeometry =>
  paint(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z), hex);

/** 握ると閉じるレバーと、その根元の信管 */
const lever = (top: number, reach: number): THREE.BufferGeometry[] => [
  turned(0x8c8a82, [[0, top + 0.034], [0.016, top + 0.03], [0.018, top], [0.022, top - 0.004]].reverse() as [number, number][], 8),
  block(0x9a968a, 0.014, 0.008, 0.018, 0.016, top + 0.03, 0),
  block(0x9a968a, 0.006, reach, 0.016, 0.03, top + 0.03 - reach / 2, 0, 0.16),
];

function build(shape: ProjectileShape): THREE.BufferGeometry {
  switch (shape) {
    case 'rocket': {
      // +Y が進む向き
      const fins = [0, 1, 2, 3].map((i) => {
        const fin = new THREE.BoxGeometry(0.075, 0.11, 0.006).translate(0.062, -0.24, 0);
        const at = fin.getAttribute('position');
        for (let k = 0; k < at.count; k += 1) if (at.getX(k) > 0.05 && at.getY(k) > -0.24) at.setY(k, -0.235);
        fin.computeVertexNormals();
        return paint(fin.rotateY((i * Math.PI) / 2), 0x3a3c38);
      });
      return mergeGeometries([
        turned(0x4d553c, [[0.046, 0.05], [0.058, 0.09], [0.058, 0.17], [0.04, 0.25], [0.014, 0.3], [0, 0.31]]),
        turned(0xb08a2c, [[0.0585, 0.1], [0.0585, 0.118]]),
        turned(0x2c2e2b, [[0, -0.3], [0.03, -0.3], [0.024, -0.27], [0.034, -0.25], [0.034, 0.04], [0.046, 0.05]]),
        ...fins,
      ])!;
    }
    case 'frag':
      return mergeGeometries([
        turned(0x4a5240, [[0, -0.062], [0.026, -0.06], [0.044, -0.04], [0.049, -0.008], [0.044, 0.026], [0.026, 0.046], [0.018, 0.05]], 14),
        turned(0xb3952f, [[0.0488, 0.004], [0.0478, 0.014]], 14),
        ...lever(0.05, 0.085),
      ])!;
    case 'smoke':
      return mergeGeometries([
        turned(0x6d756c, [[0, -0.07], [0.034, -0.07], [0.036, -0.066], [0.036, 0.05], [0.033, 0.056], [0.018, 0.06]]),
        turned(0xc8ccc6, [[0.0366, 0.012], [0.0366, 0.036]]),
        ...lever(0.06, 0.1),
      ])!;
    case 'flash':
      return mergeGeometries([
        turned(0x30343a, [[0, -0.066], [0.036, -0.066], [0.038, -0.054], [0.03, -0.05], [0.03, 0.044], [0.038, 0.048], [0.036, 0.058], [0.018, 0.06]], 6),
        turned(0xd6dade, [[0.0308, -0.02], [0.0308, 0.014]], 6),
        ...lever(0.06, 0.1),
      ])!;
    case 'incendiary':
      return mergeGeometries([
        turned(0x6b3a30, [[0, -0.07], [0.036, -0.07], [0.038, -0.066], [0.038, 0.05], [0.034, 0.057], [0.018, 0.06]]),
        turned(0xc7762c, [[0.0386, -0.03], [0.0386, -0.014]]),
        turned(0xc7762c, [[0.0386, 0.02], [0.0386, 0.036]]),
        ...lever(0.06, 0.1),
      ])!;
  }
}

export function projectileGeometry(shape: ProjectileShape): THREE.BufferGeometry {
  let geometry = geometries.get(shape);
  if (!geometry) {
    geometry = build(shape);
    geometry.userData.shared = true;
    geometries.set(shape, geometry);
  }
  return geometry;
}

export function projectileMaterial(): THREE.MeshStandardMaterial {
  if (!material) {
    material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.35 });
    material.userData.shared = true;
  }
  return material;
}
