import * as THREE from 'three';
import { applyAttachments } from '../../game/attachments';
import type { GrenadeKind } from '../../game/grenades';
import { WEAPON_DEFS } from '../../game/weapons';
import { ATTACHMENT_MODEL, gunModel, hasGunModel, loadGunModels } from '../gun-assets';
import { buildGunBody, resolveModelKey } from '../viewmodel';
import { collectInspectNodes, type InspectNode } from '../weapon-preview';

export interface LobbyWeaponPick {
  readonly weaponId: string;
  readonly attachments: readonly string[];
  /** undefined=装備中の迷彩、null=迷彩なし */
  readonly camo?: string | null;
}

export interface BuiltGun {
  readonly root: THREE.Group;
  readonly size: THREE.Vector3;
  readonly center: THREE.Vector3;
  readonly nodes: InspectNode[];
  dispose(): void;
}

const key = (p: LobbyWeaponPick): string => `${p.weaponId}|${p.attachments.join(',')}|${p.camo === undefined ? '' : p.camo}`;

const missingModels = (pick: LobbyWeaponPick): string[] => {
  const def = WEAPON_DEFS[pick.weaponId];
  if (!def) return [];
  const keys: string[] = [resolveModelKey(def)];
  if (pick.attachments.length > 0) keys.push(ATTACHMENT_MODEL);
  return keys.filter((k) => hasGunModel(k) && !gunModel(k));
};

/** 作り置きの形を先に読む。読まずに組むと、試合とは違う手続きの形で出る。読み終えていれば null */
export function fetchLobbyGun(pick: LobbyWeaponPick): Promise<void> | null {
  const missing = missingModels(pick);
  return missing.length > 0 ? loadGunModels(missing) : null;
}

/** 横から見ると形が分からない武器の、飾る時の向き。弓は寝かせ、扇は面を見せる */
const SHOWN_TURN: Readonly<Record<string, readonly [number, number, number]>> = {
  'bow-japanese': [Math.PI / 2, 0, 0],
  'war-fan': [0, Math.PI / 2, 0],
};

/**
 * 試合と同じ形の銃を作る。材質は試合側と共有しているので、複製を持って後で捨てる。
 * shown は、手に持たせず横からの絵として見せる時に true。
 */
export function buildLobbyGun(pick: LobbyWeaponPick, shown = false): BuiltGun | null {
  const base = WEAPON_DEFS[pick.weaponId];
  if (!base) return null;
  const def = pick.attachments.length > 0 ? applyAttachments(base, [...pick.attachments]) : base;
  const { gun } = buildGunBody(def, pick.camo);
  const turn = shown ? SHOWN_TURN[resolveModelKey(def)] : undefined;
  if (turn) gun.rotation.set(...turn);
  const copies = new Map<THREE.Material, THREE.Material>();
  const own = (m: THREE.Material): THREE.Material => {
    let copy = copies.get(m);
    if (!copy) {
      copy = m.clone();
      // clone はシェーダーへの描き足しを写さない
      copy.onBeforeCompile = m.onBeforeCompile;
      copy.customProgramCacheKey = m.customProgramCacheKey;
      copy.defines = { ...m.defines, GUN_SHOWCASE: '' };
      if (copy instanceof THREE.MeshStandardMaterial) {
        copy.envMapIntensity = 1;
        // 金は暗い戦場でも見えるよう薄く光らせてある。映り込みのあるここでは、平らなからし色になる
        if (copy.metalness === 1) {
          copy.emissiveIntensity = 0;
          copy.roughness *= 0.7;
        }
      }
      copies.set(m, copy);
    }
    return copy;
  };
  gun.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material as THREE.Material);
    o.castShadow = true;
    o.frustumCulled = false;
  });
  const box = new THREE.Box3().setFromObject(gun);
  return {
    root: gun,
    size: box.getSize(new THREE.Vector3()),
    center: box.getCenter(new THREE.Vector3()),
    nodes: collectInspectNodes(gun),
    dispose() {
      gun.removeFromParent();
      gun.traverse((o) => {
        // 共有の形も GPU からは下ろす。次に描く時に載せ直される
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      for (const m of copies.values()) m.dispose();
    },
  };
}

export function samePick(a: LobbyWeaponPick | null, b: LobbyWeaponPick | null): boolean {
  return a === b || (!!a && !!b && key(a) === key(b));
}

/** 投擲物の見た目。台の上に置いて回すだけなので、輪郭が分かる形にとどめる */
export function buildLobbyGrenade(kind: GrenadeKind): BuiltGun {
  const root = new THREE.Group();
  const mats: THREE.Material[] = [];
  const geos: THREE.BufferGeometry[] = [];
  const mat = (color: number, rough: number, metal: number): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
    mats.push(m);
    return m;
  };
  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): void => {
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    mesh.castShadow = true;
    root.add(mesh);
  };
  const lathe = (pts: [number, number][], seg = 40): THREE.LatheGeometry =>
    new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), seg);
  const steel = mat(0x8a8f92, 0.32, 1);
  const dark = mat(0x23272a, 0.5, 0.8);
  const fuse = (y: number): void => {
    add(lathe([[0, 0.05], [0.02, 0.05], [0.03, 0.036], [0.032, 0], [0, 0]]), dark, 0, y, 0);
    add(new THREE.BoxGeometry(0.022, 0.006, 0.06), steel, 0, y + 0.052, 0.022);
    add(new THREE.BoxGeometry(0.02, 0.13, 0.005), steel, 0, y - 0.01, 0.056, -0.12);
    add(new THREE.TorusGeometry(0.024, 0.0028, 10, 32), steel, -0.052, y + 0.03, 0, 0, 0.4);
  };
  if (kind === 'frag') {
    const body = mat(0x3c4430, 0.62, 0.25);
    add(lathe([[0, -0.085], [0.05, -0.08], [0.078, -0.045], [0.084, 0], [0.076, 0.042], [0.045, 0.075], [0.03, 0.085], [0, 0.085]]), body);
    for (const y of [-0.045, 0, 0.042]) add(new THREE.TorusGeometry(y === 0 ? 0.084 : 0.079, 0.0032, 8, 48), dark, 0, y, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.0845, 0.0845, 0.012, 40, 1, true), mat(0xc9a227, 0.55, 0.1), 0, 0.021, 0);
    fuse(0.085);
  } else if (kind === 'flash') {
    add(new THREE.CylinderGeometry(0.046, 0.046, 0.17, 6), mat(0x3a4146, 0.48, 0.7));
    const hole = mat(0x0b0d0e, 0.9, 0);
    for (let i = 0; i < 12; i += 1) {
      const a = ((i % 6) / 6) * Math.PI * 2 + Math.PI / 6;
      add(new THREE.CylinderGeometry(0.011, 0.011, 0.004, 16), hole, Math.sin(a) * 0.0405, i < 6 ? 0.036 : -0.036, Math.cos(a) * 0.0405, Math.PI / 2, 0, -a);
    }
    fuse(0.085);
  } else {
    // 煙と焼夷は缶。色帯で見分ける
    const smoke = kind === 'smoke';
    add(lathe([[0, -0.1], [0.05, -0.1], [0.054, -0.094], [0.054, 0.082], [0.046, 0.094], [0, 0.094]]), mat(smoke ? 0x59615d : 0x6a2a1e, 0.55, 0.3));
    add(new THREE.CylinderGeometry(0.0548, 0.0548, 0.03, 40, 1, true), mat(smoke ? 0xb9c0b8 : 0xd9a441, 0.6, 0.1), 0, 0.03, 0);
    add(new THREE.CylinderGeometry(0.0548, 0.0548, 0.008, 40, 1, true), mat(smoke ? 0xb9c0b8 : 0xd9a441, 0.6, 0.1), 0, -0.05, 0);
    fuse(0.094);
  }
  const box = new THREE.Box3().setFromObject(root);
  return {
    root,
    size: box.getSize(new THREE.Vector3()),
    center: box.getCenter(new THREE.Vector3()),
    nodes: [],
    dispose() {
      root.removeFromParent();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    },
  };
}
