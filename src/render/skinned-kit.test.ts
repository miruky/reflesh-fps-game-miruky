import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { drawRestAfterKits, mergePlainSkinnedMeshes, shareSkeletons } from './skinned-kit';

function makePart(bones: THREE.Bone[], material: THREE.Material, x: number): THREE.SkinnedMesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Int16Array([x, 0, 0, x, 1, 0, x, 0, 1]), 3, true));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array([127, 0, 0, 0, 127, 0, 0, 0, 127]), 3, true));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(12).fill(1), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(12).fill(255), 4, true));
  geometry.setIndex([0, 1, 2]);
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  return mesh;
}

function makeSoldier(): { root: THREE.Group; fabric: THREE.Material; metal: THREE.MeshStandardMaterial } {
  const root = new THREE.Group();
  const bones = [new THREE.Bone(), new THREE.Bone()];
  const armor = new THREE.MeshStandardMaterial({ color: 0x112233, roughness: 0.25, name: 'MAT_Armor' });
  const metal = new THREE.MeshStandardMaterial({
    color: 0x445566, metalness: 0.75, emissive: 0xffffff, emissiveIntensity: 0.5, name: 'MAT_Metal',
  });
  // GLTFLoader は画像を待つ分、画像つきの材質を最後に作る
  const fabric = new THREE.MeshStandardMaterial({ map: new THREE.Texture(), name: 'MAT_Fabric' });
  root.add(makePart(bones, metal, 200), makePart(bones, fabric, 300), makePart(bones, armor, 100));
  return { root, fabric, metal };
}

const skinned = (root: THREE.Object3D): THREE.SkinnedMesh[] => {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh) out.push(node);
  });
  return out;
};

describe('mergePlainSkinnedMeshes', () => {
  it('画像を使わない材質だけを1つにまとめ、頂点の値と描く順を保つ', () => {
    const { root, fabric } = makeSoldier();
    const kit = mergePlainSkinnedMeshes(root, () => true, new Map())!;
    const meshes = skinned(root);
    expect(meshes).toHaveLength(2);
    expect(meshes.some((mesh) => mesh.material === fabric)).toBe(true);
    const position = kit.geometry.getAttribute('position');
    // 材質の番号が若い armor(x=100)が先、metal(x=200)が後
    expect([0, 1, 2, 3, 4, 5].map((i) => Math.round(position.getX(i) * 32767))).toEqual([100, 100, 100, 200, 200, 200]);
    const slot = kit.geometry.getAttribute('aKit');
    expect([0, 3].map((i) => slot.getX(i))).toEqual([0, 1]);
    expect(kit.geometry.getAttribute('normal').getX(0)).toBe(1);
    expect([...kit.geometry.index!.array]).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('材質の数値をそのままシェーダーへ渡す', () => {
    const { root, metal } = makeSoldier();
    const kit = mergePlainSkinnedMeshes(root, () => true, new Map())!;
    const shader = {
      uniforms: {} as Record<string, { value: THREE.Vector4[] }>,
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    kit.material.onBeforeCompile(shader as never, null as never);
    expect(shader.uniforms.uKitA!.value[1]!.toArray()).toEqual([metal.color.r, metal.color.g, metal.color.b, 1]);
    expect(shader.uniforms.uKitB!.value[1]!.toArray()).toEqual([0.5, 0.5, 0.5, 0.75]);
    expect(shader.fragmentShader).not.toMatch(/totalEmissiveRadiance = emissive;|roughnessFactor = roughness;/);
  });

  it('骨や裏面の扱いが違うメッシュが混ざる時は触らない', () => {
    const other = makeSoldier();
    other.metal.side = THREE.DoubleSide;
    expect(mergePlainSkinnedMeshes(other.root, () => true, new Map())).toBeNull();
    const loose = makeSoldier();
    loose.root.add(makePart([new THREE.Bone()], new THREE.MeshStandardMaterial(), 400));
    expect(mergePlainSkinnedMeshes(loose.root, () => true, new Map())).toBeNull();
    expect(skinned(loose.root)).toHaveLength(4);
  });

  it('同じ材質の組には同じまとめ材質を使い回す', () => {
    const { root } = makeSoldier();
    const twin = root.clone();
    for (const [i, mesh] of skinned(twin).entries()) mesh.skeleton = skinned(root)[i]!.skeleton;
    const cache = new Map();
    const a = mergePlainSkinnedMeshes(root, () => true, cache)!;
    const b = mergePlainSkinnedMeshes(twin, () => true, cache)!;
    expect(b.material).toBe(a.material);
  });
});

describe('描く順', () => {
  it('まとめなかった材質は、まとめた後も元と同じく後に描かれる', () => {
    const { root, fabric } = makeSoldier();
    const kit = mergePlainSkinnedMeshes(root, () => true, new Map())!;
    expect(kit.material.id).toBeGreaterThan(fabric.id);
    const [later] = drawRestAfterKits([root], new Set([kit.material]));
    expect(later!.id).toBeGreaterThan(kit.material.id);
    expect(skinned(root).map((mesh) => mesh.material)).toEqual([kit.material, later]);
    expect((later as THREE.MeshStandardMaterial).map).toBe((fabric as THREE.MeshStandardMaterial).map);
  });

  it('まとめていない体の材質は変えない', () => {
    const { root, fabric } = makeSoldier();
    expect(drawRestAfterKits([root], new Set([new THREE.MeshStandardMaterial()]))).toEqual([]);
    expect(skinned(root)[1]!.material).toBe(fabric);
  });

  it('先に描く材質が残る組は、順番を保てないのでまとめない', () => {
    const { root } = makeSoldier();
    const early = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
    const { root: late, fabric } = makeSoldier();
    for (const mesh of skinned(late)) if (mesh.material === fabric) mesh.material = early;
    expect(mergePlainSkinnedMeshes(late, () => true, new Map())).toBeNull();
    expect(mergePlainSkinnedMeshes(root, () => true, new Map())).not.toBeNull();
  });
});

describe('shareSkeletons', () => {
  it('同じ骨を使うメッシュは骨組みを1つにまとめる', () => {
    const { root } = makeSoldier();
    expect(shareSkeletons(root)).toHaveLength(1);
    expect(new Set(skinned(root).map((mesh) => mesh.skeleton)).size).toBe(1);
  });
});
