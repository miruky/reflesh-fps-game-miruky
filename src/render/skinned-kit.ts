import * as THREE from 'three';
import { patchFlatSurface } from './flat-surface';

// 兵士モデルは1体が材質ごとに5〜6個のスキンメッシュへ分かれている。
// 画像を使わない材質どうしは数値だけが違うので、形を1つにつなぎ、材質の番号を頂点に持たせて
// 1回で描く。姿勢の計算は同じ骨と同じ式なので、絵は変わらない。

/** 番号は int8 の1成分に入れる。兵士の材質は最大8種類。 */
const MAX_MATERIALS = 8;

const MAP_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap',
  'bumpMap', 'displacementMap', 'lightMap', 'envMap',
] as const;

const FLAG_KEYS = [
  'side', 'shadowSide', 'transparent', 'opacity', 'alphaTest', 'depthTest', 'depthWrite', 'fog',
  'toneMapped', 'dithering', 'envMapIntensity', 'flatShading', 'vertexColors', 'wireframe',
  'blending', 'visible', 'polygonOffset', 'colorWrite', 'alphaToCoverage', 'premultipliedAlpha',
] as const satisfies readonly (keyof THREE.MeshStandardMaterial)[];

function isPlain(material: THREE.Material | THREE.Material[]): material is THREE.MeshStandardMaterial {
  return material instanceof THREE.MeshStandardMaterial
    && !(material instanceof THREE.MeshPhysicalMaterial)
    && MAP_KEYS.every((key) => material[key] === null)
    && !material.transparent
    && !material.vertexColors;
}

function sameBones(a: THREE.Skeleton, b: THREE.Skeleton): boolean {
  if (a === b) return true;
  return a.bones.length === b.bones.length
    && a.bones.every((bone, index) => bone === b.bones[index])
    && (a.boneInverses === b.boneInverses
      || a.boneInverses.every((inverse, index) => inverse.equals(b.boneInverses[index]!)));
}

function sameSetup(a: THREE.SkinnedMesh, b: THREE.SkinnedMesh): boolean {
  const ma = a.material as THREE.MeshStandardMaterial;
  const mb = b.material as THREE.MeshStandardMaterial;
  return a.parent === b.parent
    && a.children.length === 0 && b.children.length === 0
    && a.bindMode === b.bindMode
    && a.bindMatrix.equals(b.bindMatrix)
    && a.position.equals(b.position) && a.quaternion.equals(b.quaternion) && a.scale.equals(b.scale)
    && a.renderOrder === b.renderOrder
    && sameBones(a.skeleton, b.skeleton)
    && FLAG_KEYS.every((key) => ma[key] === mb[key]);
}

type AnyAttribute = THREE.BufferAttribute | THREE.InterleavedBufferAttribute;

function rawLayout(attribute: AnyAttribute): { array: THREE.TypedArray; stride: number; offset: number } {
  return attribute instanceof THREE.InterleavedBufferAttribute
    ? { array: attribute.data.array, stride: attribute.data.stride, offset: attribute.offset }
    : { array: attribute.array, stride: attribute.itemSize, offset: 0 };
}

/** 量子化した整数のまま並べる。4バイト境界をまたぐ並びは転送のたびに遅くなるので4成分刻みにする。 */
function concatAttribute(
  geometries: readonly THREE.BufferGeometry[],
  name: string,
  total: number,
  fill?: (geometryIndex: number) => number,
): THREE.InterleavedBuffer | null {
  const first = geometries[0]?.getAttribute(name) as AnyAttribute | undefined;
  if (!first) return null;
  const itemSize = first.itemSize;
  const source = rawLayout(first).array;
  const ArrayType = source.constructor as new (length: number) => THREE.TypedArray;
  const out = new ArrayType(total * 4);
  let vertex = 0;
  for (let index = 0; index < geometries.length; index += 1) {
    const attribute = geometries[index]!.getAttribute(name) as AnyAttribute | undefined;
    if (!attribute || attribute.itemSize !== itemSize || attribute.normalized !== first.normalized) return null;
    const { array, stride, offset } = rawLayout(attribute);
    if (array.constructor !== ArrayType) return null;
    for (let i = 0; i < attribute.count; i += 1, vertex += 1) {
      for (let k = 0; k < itemSize; k += 1) out[vertex * 4 + k] = array[i * stride + offset + k]!;
      if (fill) out[vertex * 4 + 3] = fill(index);
    }
  }
  return new THREE.InterleavedBuffer(out, 4);
}

function mergeGeometry(meshes: readonly THREE.SkinnedMesh[], slots: readonly number[]): THREE.BufferGeometry | null {
  const geometries = meshes.map((mesh) => mesh.geometry);
  if (geometries.some((geometry) => !geometry.index || Object.keys(geometry.morphAttributes).length > 0)) return null;
  const total = geometries.reduce((sum, geometry) => sum + geometry.getAttribute('position').count, 0);
  const merged = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'skinIndex', 'skinWeight']) {
    const source = geometries[0]!.getAttribute(name) as AnyAttribute | undefined;
    // normal は int8 の3成分。余る1成分に材質の番号を入れる。
    const isNormal = name === 'normal';
    if (isNormal && !(source && rawLayout(source).array instanceof Int8Array && source.itemSize === 3)) return null;
    const buffer = concatAttribute(geometries, name, total, isNormal ? (index) => slots[index]! : undefined);
    if (!source || !buffer) return null;
    merged.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, source.itemSize, 0, source.normalized));
    if (isNormal) merged.setAttribute('aKit', new THREE.InterleavedBufferAttribute(buffer, 1, 3, false));
  }
  const indexCount = geometries.reduce((sum, geometry) => sum + geometry.index!.count, 0);
  const index = total > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let cursor = 0;
  let base = 0;
  for (const geometry of geometries) {
    const source = geometry.index!;
    for (let i = 0; i < source.count; i += 1, cursor += 1) index[cursor] = source.getX(i) + base;
    base += geometry.getAttribute('position').count;
  }
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  return merged;
}

function kitMaterial(sources: readonly THREE.MeshStandardMaterial[]): THREE.MeshStandardMaterial {
  const material = sources[0]!.clone();
  material.name = 'MAT_Enemy_Kit';
  const surfaceA: THREE.Vector4[] = [];
  const surfaceB: THREE.Vector4[] = [];
  for (let i = 0; i < MAX_MATERIALS; i += 1) {
    const source = sources[Math.min(i, sources.length - 1)]!;
    const { color, emissive, emissiveIntensity: glow } = source;
    surfaceA.push(new THREE.Vector4(color.r, color.g, color.b, source.roughness));
    surfaceB.push(new THREE.Vector4(emissive.r * glow, emissive.g * glow, emissive.b * glow, source.metalness));
  }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uKitA = { value: surfaceA };
    shader.uniforms.uKitB = { value: surfaceB };
    patchFlatSurface(
      shader,
      `attribute float aKit;\nuniform vec4 uKitA[${MAX_MATERIALS}];\nuniform vec4 uKitB[${MAX_MATERIALS}];`,
      'int kit = int(aKit + 0.5);\nvFlatA = uKitA[kit];\nvFlatB = uKitB[kit];',
    );
  };
  material.customProgramCacheKey = () => 'hibana-enemy-kit';
  return material;
}

/** まとめた形と材質。元の資産とは別に作るので、使い終わったら呼び出し側が dispose する。 */
export interface SkinnedKit {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.MeshStandardMaterial;
}

/** 同じ材質の組には同じまとめ材質を返す。機種が違っても描画の切り替えが起きない。 */
export type KitMaterialCache = Map<string, THREE.MeshStandardMaterial>;

/**
 * root の中で、画像を使わない材質のスキンメッシュを1つにまとめる。
 * 条件に合わないものは触らない。まとめた時だけ SkinnedKit を返す。
 */
export function mergePlainSkinnedMeshes(
  root: THREE.Object3D,
  accepts: (material: THREE.Material) => boolean,
  materials: KitMaterialCache,
): SkinnedKit | null {
  const plain: THREE.SkinnedMesh[] = [];
  root.traverse((node) => {
    if (node instanceof THREE.SkinnedMesh && isPlain(node.material) && accepts(node.material)) plain.push(node);
  });
  const lead = plain[0];
  if (!lead || plain.length < 2 || !plain.every((mesh) => sameSetup(lead, mesh))) return null;
  if (!restDrawsAfter(root, plain)) return null;
  // 元の描画順(材質の番号順)を保つ。同じ深さで重なる面の勝ち負けを変えないため。
  plain.sort((a, b) => (a.material as THREE.Material).id - (b.material as THREE.Material).id || a.id - b.id);
  const sources = [...new Set(plain.map((mesh) => mesh.material as THREE.MeshStandardMaterial))];
  if (sources.length > MAX_MATERIALS) return null;
  const geometry = mergeGeometry(plain, plain.map((mesh) => sources.indexOf(mesh.material as THREE.MeshStandardMaterial)));
  if (!geometry) return null;
  const key = sources.map((source) => source.uuid).join();
  let material = materials.get(key);
  if (!material) {
    material = kitMaterial(sources);
    materials.set(key, material);
  }
  const { parent } = lead;
  lead.geometry = geometry;
  lead.material = material;
  for (const mesh of plain) if (mesh !== lead) parent?.remove(mesh);
  return { geometry, material };
}

/** まとめない残りの材質が、全部まとめる材質より後に描かれるか。間に挟まる組は順番を保てない。 */
function restDrawsAfter(root: THREE.Object3D, plain: readonly THREE.SkinnedMesh[]): boolean {
  const last = Math.max(...plain.map((mesh) => (mesh.material as THREE.Material).id));
  let after = true;
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || plain.includes(node as THREE.SkinnedMesh)) return;
    if ([node.material].flat().some((material: THREE.Material) => material.id < last)) after = false;
  });
  return after;
}

/**
 * まとめなかった材質を、元と同じくまとめ材質より後に描かせる。
 * three.js は材質の番号順に描くので、番号の新しい複製へ差し替える。順番が入れ替わると、
 * 膝当てとズボンのように同じ深さで重なる面の勝ち負けが変わる。
 * 全部のまとめ材質を作り終えてから呼ぶ。複製した材質は呼び出し側が dispose する。
 */
export function drawRestAfterKits(
  roots: Iterable<THREE.Object3D>,
  kits: ReadonlySet<THREE.Material>,
): THREE.Material[] {
  const later = new Map<THREE.Material, THREE.Material>();
  for (const root of roots) {
    const meshes: THREE.Mesh[] = [];
    root.traverse((node) => {
      if (node instanceof THREE.Mesh) meshes.push(node);
    });
    if (!meshes.some((mesh) => kits.has(mesh.material as THREE.Material))) continue;
    for (const mesh of meshes) {
      const material = mesh.material as THREE.Material;
      if (kits.has(material)) continue;
      let clone = later.get(material);
      if (!clone) {
        clone = material.clone();
        later.set(material, clone);
      }
      mesh.material = clone;
    }
  }
  return [...later.values()];
}

/** SkeletonUtils.clone はメッシュごとに骨組みを作る。同じ骨なら1つを使い回し、計算と転送を1回にする。 */
export function shareSkeletons(root: THREE.Object3D): THREE.Skeleton[] {
  const unique: THREE.Skeleton[] = [];
  root.traverse((node) => {
    if (!(node instanceof THREE.SkinnedMesh)) return;
    const shared = unique.find((candidate) => sameBones(candidate, node.skeleton));
    if (shared) node.skeleton = shared;
    else unique.push(node.skeleton);
  });
  return unique;
}
