import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DeferredBones, skipMatricesWhileHidden } from './lazy-matrices';

describe('skipMatricesWhileHidden', () => {
  function makeTree(): { scene: THREE.Scene; root: THREE.Group; leaf: THREE.Object3D } {
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    const leaf = new THREE.Object3D();
    leaf.position.x = 1;
    root.add(leaf);
    scene.add(root);
    skipMatricesWhileHidden(root);
    return { scene, root, leaf };
  }

  it('隠れている間は下の節をたどらない', () => {
    const { scene, root, leaf } = makeTree();
    root.visible = false;
    const visit = vi.spyOn(leaf, 'updateMatrixWorld');
    scene.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    expect(visit).not.toHaveBeenCalled();
  });

  it('次に見えた時は、隠れている間に親だけが動いていても正しい位置になる', () => {
    const { scene, root, leaf } = makeTree();
    scene.updateMatrixWorld();
    root.visible = false;
    scene.position.x = 10;
    scene.updateMatrixWorld();
    leaf.position.x = 2;
    root.visible = true;
    // 親の行列は前のコマで確定済みなので、force は降りてこない
    scene.matrixAutoUpdate = false;
    scene.updateMatrixWorld();
    expect(leaf.matrixWorld.elements[12]).toBe(12);
  });
});

describe('DeferredBones', () => {
  function makeRig(): {
    parent: THREE.Group; hip: THREE.Bone; hand: THREE.Bone; skeleton: THREE.Skeleton; bones: DeferredBones;
  } {
    const parent = new THREE.Group();
    const hip = new THREE.Bone();
    const hand = new THREE.Bone();
    hand.position.y = 1;
    hip.add(hand);
    parent.add(hip);
    parent.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton([hip, hand]);
    return { parent, hip, hand, skeleton, bones: new DeferredBones(hip, [skeleton]) };
  }

  it('骨の計算は描かれる時まで待ち、結果は毎コマ計算した時と同じ', () => {
    const { parent, hip, hand, skeleton, bones } = makeRig();
    hip.position.x = 3;
    parent.position.z = 5;
    bones.markPosed();
    parent.updateMatrixWorld();
    expect(hand.matrixWorld.elements[12]).toBe(0);
    skeleton.update();
    expect([...hand.matrixWorld.elements.slice(12, 15)]).toEqual([3, 1, 5]);
    expect([...skeleton.boneMatrices.slice(16 + 12, 16 + 15)]).toEqual([3, 0, 5]);
  });

  it('姿勢も体の位置も変わらなければ、影と本描画で2回呼ばれても1回しか計算しない', () => {
    const { parent, skeleton, bones } = makeRig();
    const compute = vi.spyOn(THREE.Skeleton.prototype, 'update');
    bones.markPosed();
    skeleton.update();
    skeleton.update();
    expect(compute).toHaveBeenCalledTimes(1);
    parent.position.x = 1;
    parent.updateMatrixWorld();
    skeleton.update();
    expect(compute).toHaveBeenCalledTimes(2);
    compute.mockRestore();
  });
});
