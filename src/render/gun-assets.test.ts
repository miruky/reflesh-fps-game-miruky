// @ts-expect-error 実行は node だが、@types/node は入れていない
import { readFileSync } from 'node:fs';
// @ts-expect-error 上と同じ理由
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { WEAPON_DEFS, type WeaponDef } from '../game/weapons';
import { ATTACHMENT_MODEL, gunModel, hasGunModel, installGunModel } from './gun-assets';
import table from './gun-models.json';
import { buildGunBody, resolveModelKey, resolveSightY } from './viewmodel';
import { clusterParts, collectStructuralParts, formatCluster } from './weapon-shapes/float-audit';

const KEYS = Object.keys(table);
const fileOf = (key: string): Uint8Array => readFileSync(`public/assets/aaa/guns/${key}.glb.bin`);
const baked = Object.values(WEAPON_DEFS).filter((def) => hasGunModel(resolveModelKey(def)));

const rigOf = (gun: THREE.Object3D): string[] => {
  const names: string[] = [];
  gun.traverse((n) => { if (n.name.startsWith('vm:')) names.push(n.name); });
  return [...new Set(names)].sort();
};

describe('作り置きの銃', () => {
  // 読む前の、手続きの形(控え)の動く部品
  const before = new Map<string, string[]>();
  const fallback = new Map<string, THREE.Object3D>();

  beforeAll(async () => {
    for (const def of baked) {
      const { gun } = buildGunBody(def, null);
      fallback.set(def.id, gun);
      before.set(def.id, rigOf(gun));
    }
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    for (const key of KEYS) {
      const glb: Uint8Array = gunzipSync(fileOf(key));
      const { scene } = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '');
      installGunModel(key, scene);
    }
  }, 60_000);

  it('全部が読めて、合計4MB以下で、1挺は2.5万三角形以下', () => {
    let bytes = 0;
    for (const key of KEYS) {
      bytes += fileOf(key).length;
      expect(gunModel(key), key).not.toBeNull();
      if (key !== ATTACHMENT_MODEL) expect(gunModel(key)!.spec.triangles, key).toBeLessThanOrEqual(25_000);
    }
    expect(bytes).toBeLessThan(4 * 1024 * 1024);
    expect(baked.length).toBeGreaterThanOrEqual(36);
  });

  it('控えの銃が動かす部品は、作り置きの銃も持っている', () => {
    for (const def of baked) expect(rigOf(buildGunBody(def, null).gun), def.id).toEqual(expect.arrayContaining(before.get(def.id)!));
  });

  it('狙いの点は照準線の高さにある', () => {
    for (const def of baked) {
      const { gun } = buildGunBody(def, null);
      let dot: THREE.Object3D | null = null;
      gun.traverse((o) => { if (o.userData.aimDot !== undefined) dot = o; });
      if (dot) expect((dot as THREE.Object3D).position.y, def.id).toBeCloseTo(resolveSightY(def), 5);
    }
  });

  it('構えた時、目の前で切られる部品が画面に入らない', () => {
    // 目は銃の座標で z=0.42、0.05m より手前は描かれない。切り口が残ると、白い横線になって見える
    const EYE = 0.42;
    const NEAR = 0.05;
    // 構えた時の縦の半分の画角は28度(倍率のある銃はもっと狭い)。少し余裕を見る
    const SLOPE = Math.tan(THREE.MathUtils.degToRad(31));
    const failures: string[] = [];
    const check = (gun: THREE.Object3D, def: WeaponDef, label: string): void => {
      const limit = resolveSightY(def) - NEAR * SLOPE;
      const p = new THREE.Vector3();
      let top = -Infinity;
      gun.updateMatrixWorld(true);
      gun.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || o.name.startsWith('vm:hand')) return;
        const pos = o.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i += 1) {
          p.fromBufferAttribute(pos as THREE.BufferAttribute, i).applyMatrix4(o.matrixWorld);
          if (p.z > EYE - NEAR && Math.abs(p.x) < 0.2) top = Math.max(top, p.y);
        }
      });
      if (top > limit) failures.push(`${def.id}${label}: ${top.toFixed(3)} > ${limit.toFixed(3)}`);
    };
    for (const def of baked) {
      // 回転銃身の銃は、構えても右下へ外して持つ
      if (def.shape === 'minigun') continue;
      check(buildGunBody(def, null).gun, def, '');
      check(fallback.get(def.id)!, def, '(控え)');
    }
    expect(failures).toEqual([]);
  });

  it('浮いた部品が無い(付属品を付けても)', () => {
    const plain = new THREE.MeshStandardMaterial({ vertexColors: true });
    const failures: string[] = [];
    const check = (def: WeaponDef, label: string): void => {
      const { gun } = buildGunBody(def, null);
      const solid = new THREE.Group();
      gun.updateMatrixWorld(true);
      gun.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || !o.geometry.hasAttribute('_base')) return;
        const mesh = new THREE.Mesh(o.geometry.toNonIndexed(), plain);
        mesh.applyMatrix4(o.matrixWorld);
        solid.add(mesh);
      });
      const clusters = clusterParts(collectStructuralParts(solid), 0.004).sort((a, b) => b.mass - a.mass);
      for (const c of clusters.slice(1)) failures.push(`${def.id}${label}: ${formatCluster(c)}`);
    };
    for (const def of baked) {
      check(def, '');
      check({ ...def, attachmentIds: ['reflex', 'suppressor', 'vertical', 'extended'] }, '+付属品');
    }
    expect(failures).toEqual([]);
  }, 120_000);
});
