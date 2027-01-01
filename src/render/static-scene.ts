import * as THREE from 'three';

/**
 * 置いたら二度と動かない枝の行列を確定させる。
 * 既定のままだと three は毎フレーム全ノードの行列を組み立て直す。
 * 親(シーン直下)の行列が変わらないことが前提。
 */
export function freezeStaticMatrices(root: THREE.Object3D): void {
  root.parent?.updateWorldMatrix(true, false);
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    node.matrixAutoUpdate = false;
  });
}

/**
 * onBeforeCompile で質感を足した材質を、同じ見た目のまま別の材質として複製する。
 * Material.clone はこの2つを写さない。
 */
export function clonePatchedMaterial<T extends THREE.Material>(source: T): T {
  const copy = source.clone() as T;
  copy.onBeforeCompile = source.onBeforeCompile;
  copy.customProgramCacheKey = source.customProgramCacheKey;
  return copy;
}

/**
 * 両面の半透明は、three が裏、表の順に2回描く。1つの材質の向きを描くたびに書き換えるので、
 * 毎フレーム2回ずつ描画プログラムを選び直してしまう。はじめから裏用と表用に分けておく。
 * 同じメッシュのまま材質だけを2つにするので、ほかの半透明との描く順番は変わらない。
 */
export function splitDoubleSided(roots: Iterable<THREE.Object3D>): THREE.Material[] {
  const pairs = new Map<THREE.Material, [THREE.Material, THREE.Material]>();
  for (const root of roots) {
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
      const material = node.material as THREE.Material;
      if (!material.transparent || material.side !== THREE.DoubleSide || material.forceSinglePass) return;
      let pair = pairs.get(material);
      if (!pair) {
        pair = [clonePatchedMaterial(material), clonePatchedMaterial(material)];
        pair[0].side = THREE.BackSide;
        pair[1].side = THREE.FrontSide;
        pairs.set(material, pair);
      }
      const geometry = node.geometry as THREE.BufferGeometry;
      const count = (geometry.index ?? geometry.getAttribute('position')).count;
      geometry.clearGroups();
      geometry.addGroup(0, count, 0);
      geometry.addGroup(0, count, 1);
      node.material = pair;
    });
  }
  return [...pairs.keys()];
}

/**
 * InstancedMesh に影用の材質を割り当てる。three の既定の影材質は全部の物で1つを使い回すので、
 * 通常メッシュとインスタンスが交互に来るたびに、毎フレーム描画プログラムを選び直してしまう。
 */
export function separateInstancedDepth(roots: Iterable<THREE.Object3D>, depth: THREE.Material): void {
  for (const root of roots) {
    root.traverse((node) => {
      if (node instanceof THREE.InstancedMesh && node.castShadow) node.customDepthMaterial = depth;
    });
  }
}

/**
 * 外部モデルへ置き換わって二度と表示しない枝をシーンから外し、頂点データを解放する。
 * 材質は、試合の後半に同じ描画プログラムを使う物のために残して返す(解放は呼び出し側)。
 */
export function retireHiddenRoots(
  scene: THREE.Scene,
  roots: readonly THREE.Object3D[],
): THREE.Material[] {
  const hidden = roots.filter((root) => !root.visible && root.parent === scene);
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  for (const root of hidden) {
    scene.remove(root);
    root.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      geometries.add(node.geometry);
      for (const material of [node.material].flat()) materials.add(material);
      if (node instanceof THREE.InstancedMesh) node.dispose();
    });
    root.clear();
  }
  // 壊せる箱などと共有している形は残す
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    geometries.delete(node.geometry);
    for (const material of [node.material].flat()) materials.delete(material);
  });
  for (const geometry of geometries) geometry.dispose();
  return [...materials];
}
