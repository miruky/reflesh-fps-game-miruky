import * as THREE from 'three';
import { BakedGunMaterial } from '../fx/gun-baked';
import { loadBakedParts } from '../gun-assets';

export type ArmorParts = ReadonlyMap<string, THREE.BufferGeometry>;

/** 兵士が着る甲冑(tools/blender/gun_kit/armor.py)。骨の名前 → 兵士の休めの姿勢のままの形 */
export const loadLobbyArmor = (): Promise<ArmorParts> => loadBakedParts('assets/lobby/armor.glb.bin');

/** 骨の、休めの姿勢での位置と、今の位置と、休めからの回転 */
export interface ArmorJoint {
  readonly restP: THREE.Vector3;
  readonly p: THREE.Vector3;
  readonly d: THREE.Quaternion;
}

/** 体(body)は胸に付く。草摺は腰から緒で下がるので、脚が動いても半分しか付いてこない */
const BONE: Readonly<Record<string, string>> = { body: 'spine_02' };
const LOOSE = 0.55;

export class LobbyArmor {
  readonly root = new THREE.Group();
  private readonly material = new BakedGunMaterial();
  private readonly worn: { readonly mesh: THREE.Mesh; readonly joint: ArmorJoint; readonly hang: ArmorJoint | null }[] = [];
  private readonly q = new THREE.Quaternion();

  constructor(parts: ArmorParts, joint: (name: string) => ArmorJoint | undefined) {
    this.material.name = 'lobby:armor';
    this.material.defines = { ...this.material.defines, GUN_SHOWCASE: '' };
    this.material.envMapIntensity = 1;
    const pelvis = joint('pelvis') ?? null;
    for (const [name, geometry] of parts) {
      const bone = joint(BONE[name] ?? name);
      if (!bone) continue;
      const mesh = new THREE.Mesh(geometry, this.material);
      mesh.name = `armor:${name}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.worn.push({ mesh, joint: bone, hang: name.startsWith('thigh') ? pelvis : null });
      this.root.add(mesh);
    }
  }

  /** 骨の今の姿勢へ合わせる */
  follow(): void {
    for (const { mesh, joint, hang } of this.worn) {
      const q = hang ? this.q.copy(hang.d).slerp(joint.d, LOOSE) : joint.d;
      mesh.quaternion.copy(q);
      mesh.position.copy(joint.restP).applyQuaternion(q).negate().add(joint.p);
    }
  }

  dispose(): void {
    for (const { mesh } of this.worn) mesh.geometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
