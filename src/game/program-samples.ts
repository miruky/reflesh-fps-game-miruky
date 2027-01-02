import * as THREE from 'three';
import { loadProfile } from '../core/profile';
import { BakedGunMaterial, bakedSampleGeometry } from '../render/fx/gun-baked';
import { ATTACHMENT_MODEL } from '../render/gun-assets';
import { CamoStandardMaterial, resolveModelKey } from '../render/viewmodel';
import { dissolveSampleMaterials } from './bot';
import { CAMO_VISUALS, equippedCamoFor, PAP_CAMO_IDS, type CamoId } from './camo';
import type { MatchConfig } from './match';
import { GG_LADDER } from './modes';
import { WEAPON_DEFS, type WeaponDef } from './weapons';
import { lightShaft, removeGlow } from '../render/objective-props';
import { createMachineMaterial } from '../render/machine-meshes';

/** この試合で手にしうる武器 */
export function reachableWeapons(config: Pick<MatchConfig, 'mode' | 'primaryId' | 'secondaryId'>): readonly (string | undefined)[] {
  if (config.mode === 'zombie') return Object.keys(WEAPON_DEFS);
  return config.mode === 'gungame' ? GG_LADDER : [config.primaryId, config.secondaryId, 'fists'];
}

/** この試合で使う、作り置きの銃のモデル。must は最初に持つ2挺と付属品 */
export function gunModelsFor(
  config: Pick<MatchConfig, 'mode' | 'primaryId' | 'secondaryId'>,
  held: readonly WeaponDef[],
): { must: string[]; rest: string[] } {
  const must = new Set<string>(held.map(resolveModelKey));
  if (held.some((def) => (def.attachmentIds ?? []).length > 0)) must.add(ATTACHMENT_MODEL);
  const rest = new Set<string>();
  for (const id of reachableWeapons(config)) {
    const def = id ? WEAPON_DEFS[id] : undefined;
    if (def && !must.has(resolveModelKey(def))) rest.add(resolveModelKey(def));
  }
  return { must: [...must], rest: [...rest] };
}

/** この試合で手にしうる武器の迷彩。迷彩は1種ごとにプログラムが違う。 */
export function reachableCamos(
  config: Pick<MatchConfig, 'mode' | 'primaryId' | 'secondaryId'>,
  profile: Parameters<typeof equippedCamoFor>[1],
): CamoId[] {
  const weapons = reachableWeapons(config);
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
  // 拠点や落とし物の光。点ごとに濃さを持つので、色の並びが4つ組になる
  const light = lightShaft(1, 1, 0xffffff, 0);
  root.add(light);
  add(createMachineMaterial());
  add(new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false }));
  for (const material of dissolveSampleMaterials()) add(material);
  const base = new THREE.MeshStandardMaterial({ vertexColors: true });
  // 銃は、作り置きの形と手続きの形の両方。通信が遅い時は試合の途中で作り置きに替わる
  const gunGeometry = bakedSampleGeometry();
  const gun = (material: THREE.Material): void => {
    materials.push(material);
    root.add(new THREE.Mesh(gunGeometry, material));
  };
  gun(new BakedGunMaterial());
  for (const id of camos) {
    add(new CamoStandardMaterial(CAMO_VISUALS[id], base));
    gun(new CamoStandardMaterial(CAMO_VISUALS[id], base, true));
  }

  return {
    root,
    dispose(): void {
      root.removeFromParent();
      removeGlow(light);
      geometry.dispose();
      gunGeometry.dispose();
      base.dispose();
      for (const material of materials) material.dispose();
    },
  };
}

export function programSamplesFor(config: MatchConfig): ProgramSamples {
  return createProgramSamples(reachableCamos(config, loadProfile()));
}
