import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PropKind } from './hand-reload';

/** 装填中だけ手に持つ小物。原点が中心、-Zが銃口側。頂点色だけで塗り、材質は1枚。 */
export class HandProps {
  private readonly material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.25, envMapIntensity: 0.5 });
  private readonly meshes = new Map<PropKind, THREE.Mesh>();

  get(kind: PropKind): THREE.Mesh {
    let mesh = this.meshes.get(kind);
    if (!mesh) {
      mesh = new THREE.Mesh(build(kind), this.material);
      mesh.name = `vm:prop:${kind}`;
      mesh.frustumCulled = false;
      this.meshes.set(kind, mesh);
    }
    return mesh;
  }

  hideAll(): void {
    for (const mesh of this.meshes.values()) mesh.removeFromParent();
  }

  dispose(): void {
    this.hideAll();
    for (const mesh of this.meshes.values()) mesh.geometry.dispose();
    this.meshes.clear();
    this.material.dispose();
  }
}

const painted = (geometry: THREE.BufferGeometry, hex: number, x = 0, y = 0, z = 0): THREE.BufferGeometry => {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = g.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i += 1) c.toArray(colors, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g.translate(x, y, z);
};
const rod = (front: number, rear: number, length: number, sides = 14): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(rear, front, length, sides).rotateX(Math.PI / 2);

function build(kind: PropKind): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const BRASS = 0xa8803c;
  const COPPER = 0x8c5433;
  switch (kind) {
    case 'shell':
      parts.push(painted(rod(0.0105, 0.0105, 0.046), 0x8f2f22, 0, 0, -0.008), painted(rod(0.0112, 0.0112, 0.018), BRASS, 0, 0, 0.024));
      break;
    case 'loader':
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * 0.0125;
        const y = Math.sin(a) * 0.0125;
        parts.push(painted(rod(0.0046, 0.005, 0.03, 8), BRASS, x, y, 0), painted(rod(0.0018, 0.0046, 0.012, 8), COPPER, x, y, -0.021));
      }
      parts.push(painted(rod(0.019, 0.019, 0.012), 0x25272b, 0, 0, 0.018), painted(rod(0.01, 0.01, 0.014), 0x3a3d42, 0, 0, 0.03));
      break;
    case 'box':
      parts.push(painted(new THREE.BoxGeometry(0.1, 0.09, 0.1), 0x3c4330), painted(new THREE.BoxGeometry(0.106, 0.012, 0.106), 0x2b3023, 0, 0.042, 0));
      for (let i = 0; i < 5; i += 1) parts.push(painted(rod(0.004, 0.0046, 0.046, 8), BRASS, -0.02 + i * 0.011, 0.053 + Math.min(i, 2) * 0.004, 0));
      break;
    case 'rocket':
      parts.push(
        painted(rod(0.03, 0.03, 0.11), 0x4d5536), painted(rod(0.004, 0.03, 0.06), 0x3f472d, 0, 0, -0.085),
        painted(rod(0.0305, 0.0305, 0.012), 0xc08a2c, 0, 0, -0.03), painted(rod(0.014, 0.014, 0.1), 0x2c2f33, 0, 0, 0.1),
      );
      break;
    case 'rod':
      parts.push(painted(rod(0.0035, 0.0035, 0.5, 8), 0x6d4a2a, 0, 0, 0), painted(rod(0.0065, 0.0065, 0.02, 10), BRASS, 0, 0, 0.25));
      break;
    case 'arrow':
      parts.push(painted(rod(0.0055, 0.0055, 0.44, 8), 0x1a1a22), painted(rod(0.0005, 0.008, 0.042, 8), 0x888888, 0, 0, -0.22));
      for (let i = 0; i < 3; i += 1) {
        const a = (i / 3) * Math.PI * 2;
        parts.push(painted(new THREE.BoxGeometry(0.002, 0.016, 0.06).translate(0, 0.01, 0).rotateZ(a), 0x882222, 0, 0, 0.18));
      }
      break;
  }
  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error(`hand prop ${kind} could not be merged`);
  return merged;
}
