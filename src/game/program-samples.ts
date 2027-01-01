import * as THREE from 'three';
import { loadProfile } from '../core/profile';
import { CamoStandardMaterial } from '../render/viewmodel';
import { dissolveSampleMaterials } from './bot';
import { CAMO_VISUALS, equippedCamoFor, PAP_CAMO_IDS, type CamoId } from './camo';
import type { MatchConfig } from './match';
import { GG_LADDER } from './modes';
import { WEAPON_DEFS } from './weapons';

/** この試合で手にしうる武器の迷彩。迷彩は1種ごとにプログラムが違う。 */
export function reachableCamos(
  config: Pick<MatchConfig, 'mode' | 'primaryId' | 'secondaryId'>,
  profile: Parameters<typeof equippedCamoFor>[1],
): CamoId[] {
  const weapons =
    config.mode === 'zombie'
      ? Object.keys(WEAPON_DEFS)
      : config.mode === 'gungame'
        ? GG_LADDER
        : [config.primaryId, config.secondaryId, 'fists'];
  const camos = new Set<CamoId>(config.mode === 'zombie' ? PAP_CAMO_IDS : []);
  for (const id of weapons) {
    const camo = id ? equippedCamoFor(id, profile) : null;
    if (camo) camos.add(camo);
  }
  return [...camos];
}

export interface ProgramSamples {
  root: THREE.Group;
  dispose(): void;
}

/**
 * ステージの3Dモデル(GLB)の材質。通信が遅いと試合の途中で届くので、先に作っておく。
 * 中身は aaa-asset-pipeline の tuneImportedStageMaterial が整えたあとの組み合わせ。
 */
function stageModelMaterials(blank: THREE.Texture): THREE.Material[] {
  const double = { side: THREE.DoubleSide } as const;
  const wet = { ...double, normalMap: blank, roughnessMap: blank, metalnessMap: blank, transparent: true, dithering: true, depthWrite: false };
  return [
    new THREE.MeshStandardMaterial({ ...double, map: blank, normalMap: blank, roughnessMap: blank, metalnessMap: blank }),
    new THREE.MeshPhysicalMaterial({ ...double, clearcoat: 1 }),
    new THREE.MeshPhysicalMaterial({ ...double, clearcoat: 1, transparent: true }),
    new THREE.MeshStandardMaterial(wet),
    new THREE.MeshPhysicalMaterial({ ...wet, clearcoat: 1 }),
  ];
}

/** GLB と同じ並びの頂点。並びが違うと、プログラムが同じでも Metal は描く準備をやり直す */
function stageModelGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const padded = (array: Int16Array | Int8Array): THREE.InterleavedBufferAttribute =>
    new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(array, 4), 3, 0, true);
  geometry.setAttribute('position', padded(new Int16Array(12)) as unknown as THREE.BufferAttribute);
  geometry.setAttribute('normal', padded(new Int8Array(12)) as unknown as THREE.BufferAttribute);
  geometry.setAttribute('tangent', new THREE.BufferAttribute(new Int8Array(12), 4, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
  geometry.setIndex([0, 1, 2]);
  return geometry;
}

/**
 * 試合の途中で初めて画面に出る材質の見本。弾の線、爆発、煙、特殊兵装、スコープのレンズ、落とし物、途中で湧く機械の敵など、
 * 試合中に new される材質はどれもここの組み合わせのどれかと同じプログラムになる。
 * 1つでも漏れると、その演出が初めて出た瞬間に止まる(確かめ方: 試合中に renderer.info.programs が増えないこと)。
 */
export function createProgramSamples(camos: readonly CamoId[]): ProgramSamples {
  const root = new THREE.Group();
  root.name = 'hibana:program-samples';
  // 目の前に置くが、点まで縮めてあるので何も塗られない
  root.scale.setScalar(0);
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.setAttribute(
    'color',
    new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3).fill(1), 3),
  );
  const modelGeometry = stageModelGeometry();
  const blank = new THREE.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  blank.needsUpdate = true;
  const materials: THREE.Material[] = [];
  const add = (material: THREE.Material, make: 'mesh' | 'line' | 'segments' = 'mesh'): void => {
    materials.push(material);
    const node =
      make === 'mesh'
        ? new THREE.Mesh(geometry, material)
        : make === 'line'
          ? new THREE.Line(geometry, material)
          : new THREE.LineSegments(geometry, material);
    node.castShadow = make === 'mesh' && !material.transparent;
    root.add(node);
  };

  for (const blending of [THREE.NormalBlending, THREE.AdditiveBlending] as const) {
    for (const side of [THREE.FrontSide, THREE.DoubleSide] as const) {
      add(new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending, side }));
    }
    add(new THREE.LineBasicMaterial({ transparent: true, blending }), 'line');
    add(new THREE.LineBasicMaterial({ transparent: true, blending }), 'segments');
  }
  for (const side of [THREE.FrontSide, THREE.DoubleSide] as const) {
    add(new THREE.MeshBasicMaterial({ side }));
    add(new THREE.MeshStandardMaterial({ side }));
    add(new THREE.MeshStandardMaterial({ side, transparent: true, depthWrite: false }));
  }
  add(new THREE.MeshStandardMaterial({ vertexColors: true }));
  add(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false }));
  for (const material of dissolveSampleMaterials()) add(material);
  for (const material of stageModelMaterials(blank)) {
    materials.push(material);
    root.add(new THREE.Mesh(modelGeometry, material));
  }
  const base = new THREE.MeshStandardMaterial({ vertexColors: true });
  for (const id of camos) add(new CamoStandardMaterial(CAMO_VISUALS[id], base));

  return {
    root,
    dispose(): void {
      root.removeFromParent();
      geometry.dispose();
      modelGeometry.dispose();
      blank.dispose();
      base.dispose();
      for (const material of materials) material.dispose();
    },
  };
}

export function programSamplesFor(config: MatchConfig): ProgramSamples {
  return createProgramSamples(reachableCamos(config, loadProfile()));
}
