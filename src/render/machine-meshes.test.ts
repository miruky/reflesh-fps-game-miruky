import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDrone, buildTank, buildTurret, type MachineLook, type MachineRank } from './machine-meshes';

const look = (rank: MachineRank = 'normal', ally = false): MachineLook => ({ team: ally ? 0x3f8cff : 0xff3b30, ally, rank });
const meshes = (roots: readonly THREE.Object3D[]): THREE.Mesh[] => {
  const out: THREE.Mesh[] = [];
  for (const root of roots) root.traverse((o) => { if (o instanceof THREE.Mesh) out.push(o); });
  return out;
};
const all = (rank: MachineRank, ally = false): Record<string, THREE.Object3D[]> => {
  const drone = buildDrone(look(rank, ally)), turret = buildTurret(look(rank, ally), 0.42, 0.7), tank = buildTank(look(rank, ally));
  return {
    drone: [...drone.body, ...drone.rotors], turret: [...turret.base, ...turret.legs, turret.head], tank: [...tank.chassis, tank.turret],
  };
};
/** 光る部品が覆う範囲(体の中心から) */
const eyes = (roots: readonly THREE.Object3D[]): THREE.Box3 => {
  const box = new THREE.Box3();
  for (const root of roots) root.updateMatrixWorld(true);
  for (const mesh of meshes(roots)) if ((mesh.material as THREE.MeshStandardMaterial).emissiveIntensity > 0.5) box.expandByObject(mesh, true);
  return box;
};

describe('機械の敵の形', () => {
  it('どの格も、動く部分ごとに1つのメッシュへまとまる', () => {
    for (const rank of ['normal', 'elite', 'boss'] as const) {
      const made = all(rank);
      expect(meshes(made.drone!)).toHaveLength(6);
      expect(meshes(made.turret!)).toHaveLength(rank === 'normal' ? 6 : 7);
      expect(meshes(made.tank!)).toHaveLength(5);
      for (const mesh of Object.values(made).flatMap(meshes)) {
        const position = mesh.geometry.getAttribute('position');
        expect(position.count).toBeGreaterThan(0);
        expect(Array.from(position.array as Float32Array).every(Number.isFinite)).toBe(true);
      }
    }
  });

  it('光る目印が、当たり判定の弱点と同じ所にある', () => {
    const made = all('normal');
    expect(eyes(made.drone!).containsPoint(new THREE.Vector3(0, 0.45, 0))).toBe(true);
    expect(eyes(made.drone!).max.y).toBeLessThan(0.45 + 0.2);
    expect(eyes(made.turret!).containsPoint(new THREE.Vector3(0, 0.7, 0))).toBe(true);
    expect(eyes(made.turret!).max.y).toBeLessThan(0.7 + 0.22);
    expect(eyes(made.tank!).containsPoint(new THREE.Vector3(0, 1, 0.9))).toBe(true);
  });

  it('チーム色の帯は、機体の表面積の15%に届かない', () => {
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const [kind, roots] of Object.entries(all('normal'))) {
      let band = 0, total = 0;
      for (const mesh of meshes(roots)) {
        const position = mesh.geometry.getAttribute('position'), color = mesh.geometry.getAttribute('color');
        const glowing = (mesh.material as THREE.MeshStandardMaterial).emissiveIntensity > 0.5;
        for (let i = 0; i < position.count; i += 3) {
          a.fromBufferAttribute(position, i);
          const area = b.fromBufferAttribute(position, i + 1).sub(a).cross(c.fromBufferAttribute(position, i + 2).sub(a)).length() / 2;
          total += area;
          if (glowing || color.getX(i) > color.getY(i) * 5) band += area;
        }
      }
      expect(band, kind).toBeGreaterThan(0);
      expect(band / total, `${kind} ${(band / total).toFixed(3)}`).toBeLessThan(0.15);
    }
  });
});
