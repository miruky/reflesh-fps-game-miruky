import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  clonePatchedMaterial,
  freezeStaticMatrices,
  retireHiddenRoots,
  separateInstancedDepth,
  splitDoubleSided,
} from './static-scene';

function frozenScene(): { scene: THREE.Scene; root: THREE.Group; leaf: THREE.Mesh } {
  const scene = new THREE.Scene();
  scene.matrixAutoUpdate = false;
  const root = new THREE.Group();
  root.position.set(3, 0, -2);
  const leaf = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  leaf.position.set(1, 2, 3);
  leaf.scale.set(2, 4, 6);
  root.add(leaf);
  scene.add(root);
  freezeStaticMatrices(root);
  return { scene, root, leaf };
}

describe('freezeStaticMatrices', () => {
  it('行列は自動更新の時と同じ値になる', () => {
    const { scene, leaf } = frozenScene();
    scene.updateMatrixWorld();
    const expected = new THREE.Matrix4().makeTranslation(3, 0, -2)
      .multiply(new THREE.Matrix4().compose(
        new THREE.Vector3(1, 2, 3), new THREE.Quaternion(), new THREE.Vector3(2, 4, 6),
      ));
    expect(leaf.matrixWorld.elements).toEqual(expected.elements);
  });

  it('次のフレームからは行列を1つも計算しない', () => {
    const { scene } = frozenScene();
    scene.updateMatrixWorld();
    const compose = vi.spyOn(THREE.Matrix4.prototype, 'compose');
    const multiply = vi.spyOn(THREE.Matrix4.prototype, 'multiplyMatrices');
    scene.updateMatrixWorld();
    expect(compose).not.toHaveBeenCalled();
    expect(multiply).not.toHaveBeenCalled();
    compose.mockRestore();
    multiply.mockRestore();
  });

  it('同じシーンの動く物は今までどおり更新される', () => {
    const { scene } = frozenScene();
    const mover = new THREE.Object3D();
    scene.add(mover);
    scene.updateMatrixWorld();
    mover.position.x = 7;
    scene.updateMatrixWorld();
    expect(mover.matrixWorld.elements[12]).toBe(7);
  });
});

describe('clonePatchedMaterial', () => {
  it('質感キットを持ったまま複製し、同じ描画プログラムを使う', () => {
    const source = new THREE.MeshStandardMaterial({ color: 0x336699, vertexColors: true });
    source.onBeforeCompile = (shader) => void (shader.fragmentShader += '// 石');
    source.customProgramCacheKey = () => 'stone';
    const copy = clonePatchedMaterial(source);
    expect(copy).not.toBe(source);
    expect(copy.color.equals(source.color)).toBe(true);
    expect(copy.roughness).toBe(source.roughness);
    expect(copy.onBeforeCompile).toBe(source.onBeforeCompile);
    expect(copy.customProgramCacheKey()).toBe(source.customProgramCacheKey());
  });
});

describe('splitDoubleSided', () => {
  it('両面の半透明を、裏、表の順に描く2つの材質へ分ける', () => {
    const glass = new THREE.MeshStandardMaterial({
      transparent: true, opacity: 0.46, depthWrite: false, side: THREE.DoubleSide,
    });
    const first = new THREE.Mesh(new THREE.BoxGeometry(), glass);
    const second = new THREE.Mesh(new THREE.BoxGeometry().toNonIndexed(), glass);
    const root = new THREE.Group().add(first, second);

    expect(splitDoubleSided([root])).toEqual([glass]);

    const pair = first.material as unknown as THREE.MeshStandardMaterial[];
    expect(pair.map((material) => material.side)).toEqual([THREE.BackSide, THREE.FrontSide]);
    expect(pair.every((material) => material.opacity === 0.46 && !material.depthWrite)).toBe(true);
    expect(second.material).toBe(pair);
    for (const mesh of [first, second]) {
      expect(mesh.geometry.groups).toEqual([
        { start: 0, count: 36, materialIndex: 0 },
        { start: 0, count: 36, materialIndex: 1 },
      ]);
    }
  });

  it('不透明、片面、1回で描く指定の材質には触らない', () => {
    const materials = [
      new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }),
      new THREE.MeshStandardMaterial({ transparent: true }),
      new THREE.MeshStandardMaterial({ transparent: true, side: THREE.DoubleSide, forceSinglePass: true }),
    ];
    const meshes = materials.map((material) => new THREE.Mesh(new THREE.BufferGeometry(), material));
    expect(splitDoubleSided([new THREE.Group().add(...meshes)])).toEqual([]);
    expect(meshes.map((mesh) => mesh.material)).toEqual(materials);
  });
});

describe('separateInstancedDepth', () => {
  it('影を落とすインスタンスだけに割り当てる', () => {
    const root = new THREE.Group();
    const caster = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    caster.castShadow = true;
    const quiet = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 1);
    const plain = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    plain.castShadow = true;
    root.add(caster, quiet, plain);
    const depth = new THREE.MeshDepthMaterial();
    separateInstancedDepth([root], depth);
    expect(caster.customDepthMaterial).toBe(depth);
    expect(quiet.customDepthMaterial).toBeUndefined();
    expect(plain.customDepthMaterial).toBeUndefined();
  });
});

describe('retireHiddenRoots', () => {
  const disposals = (target: THREE.EventDispatcher<{ dispose: object }>): { count: number } => {
    const seen = { count: 0 };
    target.addEventListener('dispose', () => { seen.count += 1; });
    return seen;
  };

  it('隠した枝だけを外し、見えている物と共有している形と材質は残す', () => {
    const scene = new THREE.Scene();
    const shared = new THREE.BoxGeometry();
    const own = new THREE.BoxGeometry();
    const sharedMaterial = new THREE.MeshStandardMaterial();
    const ownMaterial = new THREE.MeshStandardMaterial();
    const hidden = new THREE.Group();
    const instanced = new THREE.InstancedMesh(shared, sharedMaterial, 2);
    hidden.add(instanced, new THREE.Mesh(own, ownMaterial));
    hidden.visible = false;
    const shown = new THREE.Group();
    shown.add(new THREE.Mesh(shared, sharedMaterial));
    scene.add(hidden, shown);
    const counts = [shared, own, ownMaterial, instanced].map((target) =>
      disposals(target as unknown as THREE.EventDispatcher<{ dispose: object }>));

    const kept = retireHiddenRoots(scene, [hidden, shown]);

    expect(scene.children).toEqual([shown]);
    expect(counts.map((seen) => seen.count)).toEqual([0, 1, 0, 1]);
    expect(kept).toEqual([ownMaterial]);
  });
});
