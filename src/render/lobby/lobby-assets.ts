import * as THREE from 'three';
import type { GraphicsQuality } from '../../core/settings';
import { createGltfRuntime } from '../gltf-runtime.js';
import { loadLobbyArmor, type ArmorParts } from './lobby-armor';

export interface LobbyAssets {
  readonly meshes: THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>[];
  readonly soldier: THREE.Object3D | null;
  readonly armor: ArmorParts | null;
  readonly propsAll: THREE.Texture;
  readonly propsRatio: THREE.Texture;
  readonly lightCold: THREE.Texture;
  readonly lightWarm: THREE.Texture;
  readonly tileFloor: THREE.Texture;
  readonly tileWall: THREE.Texture;
  readonly tileKick: THREE.Texture;
  readonly tileDoor: THREE.Texture;
  dispose(): void;
}

const ROOT = `${import.meta.env.BASE_URL}assets/lobby/`;

/** 画像は別スレッドで開く。大きな絵でもメニューの操作が止まらない */
async function picture(file: string, repeat: boolean, srgb: boolean, anisotropy: number): Promise<THREE.Texture> {
  const response = await fetch(`${ROOT}${file}`);
  if (!response.ok) throw new Error(`${file} ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const texture = new THREE.Texture(bitmap);
  // glTF と同じく、絵の上が v=0
  texture.flipY = false;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  // GPU へ送った後は手元の画素を持たない
  texture.onUpdate = () => bitmap.close();
  return texture;
}

export async function loadLobbyAssets(renderer: THREE.WebGLRenderer, tier: GraphicsQuality): Promise<LobbyAssets> {
  const runtime = createGltfRuntime(renderer, import.meta.env.BASE_URL, {});
  const fine = tier === 'low' ? 2 : 8;
  const soldier = loadSoldier(runtime, fine);
  // 甲冑が読めなくても、兵士は出す
  const armor = loadLobbyArmor().catch(() => null);
  const [hangar, body, ...maps] = await Promise.all([
    runtime.loadScene(`${ROOT}hangar.glb`),
    soldier,
    picture('props-all.webp', false, true, 4),
    picture('props-ratio.webp', false, false, 1),
    picture('light-cold.webp', false, true, 1),
    picture('light-warm.webp', false, true, 1),
    picture('tile-floor.webp', true, true, fine),
    picture('tile-wall.webp', true, true, fine),
    picture('tile-kick.webp', true, true, 2),
    picture('tile-door.webp', true, true, 2),
  ]);
  const [propsAll, propsRatio, lightCold, lightWarm, tileFloor, tileWall, tileKick, tileDoor] = maps as [
    THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture, THREE.Texture];
  const meshes: LobbyAssets['meshes'] = [];
  hangar.updateMatrixWorld(true);
  hangar.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    // 梁は、焼いた光2層を頂点に持つ
    for (const layer of ['cold', 'warm']) {
      const attribute = g.getAttribute(`_${layer}`);
      if (attribute) g.setAttribute(layer, attribute).deleteAttribute(`_${layer}`);
    }
    meshes.push(o);
  });
  for (const mesh of meshes) {
    const world = mesh.matrixWorld.clone();
    mesh.removeFromParent();
    mesh.matrix.copy(world);
    mesh.matrixWorld.copy(world);
  }
  return {
    meshes,
    soldier: body,
    armor: await armor,
    propsAll, propsRatio, lightCold, lightWarm, tileFloor, tileWall, tileKick, tileDoor,
    dispose() {
      for (const t of maps) t.dispose();
      runtime.dispose();
    },
  };
}

/** ロビー用の1体。読めなければ兵士なしで場面を出す */
async function loadSoldier(runtime: ReturnType<typeof createGltfRuntime>, fine: number): Promise<THREE.Object3D | null> {
  try {
    const [scene, map, normalMap, orm] = await Promise.all([
      runtime.loadScene(`${ROOT}soldier.glb`),
      picture('soldier-color.webp', false, true, fine),
      picture('soldier-normal.webp', false, false, fine),
      picture('soldier-orm.webp', false, false, 2),
    ]);
    const material = new THREE.MeshStandardMaterial({
      name: 'lobby:soldier', map, normalMap, aoMap: orm, roughnessMap: orm, metalnessMap: orm, roughness: 1, metalness: 1,
    });
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh) o.material = material;
    });
    // 模型の前は -Z。カメラの方(+Z)を向かせる
    scene.rotation.y = Math.PI;
    scene.updateMatrixWorld(true);
    return scene;
  } catch {
    return null;
  }
}
