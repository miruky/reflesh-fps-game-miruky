import * as THREE from 'three';
import type { ModelKey } from '../game/weapons';
import { fetchIntoCache } from '../core/prefetch';
import table from './gun-models.json';

/**
 * 作り置きの銃(Blender製、tools/blender/build_guns.py)。
 * 読み終えた銃だけが buildGunBody で使われ、まだの銃と失敗した銃は手続きの形のまま動く。
 */
type V2 = readonly [number, number];
type V3 = readonly [number, number, number];

export interface GunSpec {
  readonly v: string;
  readonly bytes: number;
  readonly triangles: number;
  readonly pivots: Readonly<Record<string, V3>>;
  /** 銃口の先 [y, z] */
  readonly muzzle: V2;
  /** 銃口の器具を外した時の銃身の先 */
  readonly bare: number;
  /** 銃身の半径 */
  readonly r: number;
  /** 照準器を載せる面の高さと前後 [y, z] */
  readonly rail: V2;
  /** 前の握りを付ける面 [y, z]。付けられない銃は null */
  readonly under: V2 | null;
  readonly sight: number;
  /** 薬莢の出る所 */
  readonly eject: V3;
  /** 銃口の器具が銃身と一体で、付け替えられない */
  readonly fixed?: boolean;
  /** 槓桿の、手で掴む所(最小、最大) */
  readonly grab?: readonly [V3, V3];
}

export interface GunModel {
  readonly spec: GunSpec;
  /** 部品の名前 → 銃の座標の形。全挺で共有し、銃ごとには作らない */
  readonly parts: ReadonlyMap<string, THREE.BufferGeometry>;
}

const TABLE = table as unknown as Record<string, GunSpec>;
/** 付属品のモデルの名前 */
export const ATTACHMENT_MODEL = 'attachments';
const DIR = 'assets/aaa/guns/';
const models = new Map<string, GunModel>();
const pending = new Map<string, Promise<void>>();
const fetched = new Set<string>();
let runtime: Promise<{ loadScene(url: string): Promise<THREE.Object3D> }> | null = null;

const baseDir = (base: string): string => (base.endsWith('/') ? base : `${base}/`);
const urlOf = (key: string, base: string): string => `${baseDir(base)}${DIR}${key}.glb.bin?v=${TABLE[key]!.v}`;

export const hasGunModel = (key: string): boolean => key in TABLE;
export const gunModel = (key: string): GunModel | null => models.get(key) ?? null;

/** 圧縮で詰めた位置を、銃の座標の実寸へ戻す(迷彩と熱の模様は、元の座標で描く) */
function unpack(mesh: THREE.Mesh): THREE.BufferGeometry {
  const from = mesh.geometry;
  const out = new THREE.BufferGeometry();
  const src = from.getAttribute('position');
  const pos = new Float32Array(src.count * 3);
  const p = new THREE.Vector3();
  for (let i = 0; i < src.count; i += 1) p.fromBufferAttribute(src, i).applyMatrix4(mesh.matrixWorld).toArray(pos, i * 3);
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const tight = (name: string, size: number, to: string): void => {
    const a = from.getAttribute(name);
    const array = name === 'normal' ? new Int8Array(a.count * 4) : new Uint8Array(a.count * 4);
    const k = name === 'normal' ? 127 : 255;
    for (let i = 0; i < a.count; i += 1) for (let c = 0; c < size; c += 1) array[i * 4 + c] = Math.round(a.getComponent(i, c) * k);
    out.setAttribute(to, new THREE.BufferAttribute(array, 4, true));
  };
  tight('normal', 3, 'normal');
  tight('_base', 4, '_base');
  tight('_surf', 4, '_surf');
  out.setIndex(from.getIndex());
  out.computeBoundingSphere();
  out.computeBoundingBox();
  out.userData.shared = true;
  return out;
}

function partsOf(scene: THREE.Object3D): Map<string, THREE.BufferGeometry> {
  scene.updateMatrixWorld(true);
  const parts = new Map<string, THREE.BufferGeometry>();
  scene.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    // GLTFLoader は名前のコロンを落とす
    const name = node.name.replace(/^vm(?=[a-z])/, 'vm:').replace(/_\d+$/, '');
    parts.set(name, unpack(node));
  });
  return parts;
}

/** 読んだ場面を銃の部品にして登録する(テストからも使う) */
export function installGunModel(key: string, scene: THREE.Object3D): void {
  const spec = TABLE[key];
  if (!spec) return;
  const parts = partsOf(scene);
  // 付属品だけは本体を持たない
  if (parts.has('body') || (key === ATTACHMENT_MODEL && parts.size > 0)) models.set(key, { spec, parts });
}

/** gzip で包んだ GLB を広げ、読み込み器へ渡せる URL にする */
async function openPacked(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`銃のモデル HTTP ${response.status}`);
  const glb = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  return URL.createObjectURL(new Blob([glb], { type: 'model/gltf-binary' }));
}

async function openScene(packed: string, base: string): Promise<THREE.Object3D> {
  runtime ??= import('./gltf-runtime.js').then((m) => m.createGltfRuntime(null as never, baseDir(base), {})).catch((error: unknown) => {
    runtime = null;
    throw error;
  });
  const [gltf, url] = await Promise.all([runtime, openPacked(packed)]);
  try {
    return await gltf.loadScene(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 銃と同じ作り方をした、銃の表に載らない模型(ロビーの甲冑)の部品 */
export const loadBakedParts = async (file: string, base: string = import.meta.env.BASE_URL): Promise<ReadonlyMap<string, THREE.BufferGeometry>> =>
  partsOf(await openScene(`${baseDir(base)}${file}`, base));

function loadOne(key: string, base: string): Promise<void> {
  const known = pending.get(key);
  if (known) return known;
  const job = (async () => {
    installGunModel(key, await openScene(urlOf(key, base), base));
  })().catch((error: unknown) => {
    // 手続きの形が控えなので止めない。次の機会にもう一度試す
    pending.delete(key);
    console.warn('銃のモデルを読めませんでした', key, error);
  });
  pending.set(key, job);
  return job;
}

/** 作り置きのある銃を読む。無い銃は何もしない */
export async function loadGunModels(keys: Iterable<ModelKey | string>, base: string = import.meta.env.BASE_URL): Promise<void> {
  await Promise.all([...new Set(keys)].filter((key) => hasGunModel(key) && !models.has(key)).map((key) => loadOne(key, base)));
}

/** 本体だけを先に取っておく */
export async function prefetchGunModels(keys: Iterable<ModelKey | string>, base: string = import.meta.env.BASE_URL): Promise<void> {
  await Promise.all([...new Set(keys)].filter((key) => hasGunModel(key) && !models.has(key) && !fetched.has(key)).map((key) => {
    fetched.add(key);
    return fetchIntoCache(urlOf(key, base));
  }));
}
