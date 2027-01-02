import * as THREE from 'three';
import type { GltfRuntime } from './gltf-runtime.js';
import { loadLevels, loadPackImage } from './pack-files';
import palette from './soldier-palette.json';
import { patchSkinning, type PoseTexture } from './skinned-crowd';
import { SOLDIER_BONES } from './soldier-rig';

export const SOLDIER_VARIANTS = ['rifleman', 'breacher', 'scout', 'marksman', 'support', 'medic'] as const;
export type SoldierVariant = (typeof SOLDIER_VARIANTS)[number];
export const SOLDIER_SIDES = ['enemy', 'ally', 'master', 'giant'] as const;
export type SoldierSide = (typeof SOLDIER_SIDES)[number];

export interface SoldierManifest {
  readonly packVersion: number;
  readonly heightMeters: number;
  readonly bones: readonly string[];
  readonly variants: Readonly<Record<SoldierVariant, readonly string[]>>;
  readonly lods: readonly { readonly level: number; readonly url: string }[];
  readonly textures: { readonly color: string; readonly normal: string; readonly mask: string };
}

const PACK_VERSION = 2;

/**
 * 兵士の素材の住所。中身を変えた時は版も上げる。
 * 版が無いと、前に遊んだ人のブラウザの控えに当たり、古い模型と新しいコードが混ざる
 */
export const soldierFile = (name: string): string => `${name}?v=${PACK_VERSION}`;

export function parseSoldierManifest(value: unknown): SoldierManifest {
  const m = value as SoldierManifest;
  const bad = (why: string): never => {
    throw new Error(`兵士の manifest: ${why}`);
  };
  if (!m || typeof m !== 'object') bad('中身が無い');
  if (m.packVersion !== PACK_VERSION) bad(`packVersion ${String(m.packVersion)} は読めない`);
  if (!Array.isArray(m.bones) || SOLDIER_BONES.some((name) => !m.bones.includes(name))) bad('骨が足りない');
  for (const variant of SOLDIER_VARIANTS) {
    if (!Array.isArray(m.variants?.[variant]) || m.variants[variant].length === 0) bad(`兵種 ${variant} が無い`);
  }
  if (!Array.isArray(m.lods) || m.lods.length !== 3) bad('細かさは3段');
  m.lods.forEach((lod, i) => {
    if (lod.level !== i || !/^[\w.-]+\.glb$/.test(lod.url)) bad(`細かさ${i}の指定が違う`);
  });
  for (const key of ['color', 'normal', 'mask'] as const) {
    if (!/^[\w.-]+\.webp$/.test(m.textures?.[key] ?? '')) bad(`絵 ${key} の指定が違う`);
  }
  return m;
}

/** 部品1つ分の頂点。量子化を解き、骨の番号をゲーム側の並びに直したもの */
interface Part {
  readonly position: Float32Array;
  readonly normal: Int8Array;
  readonly uv: Uint16Array;
  readonly joints: Uint8Array;
  readonly weights: Uint8Array;
  readonly zone: Uint8Array;
  readonly index: Uint32Array;
}

function readPart(mesh: THREE.SkinnedMesh): Part {
  const { geometry, skeleton } = mesh;
  const get = (name: string): THREE.BufferAttribute => {
    const attribute = geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attribute) throw new Error(`兵士の部品 ${mesh.name} に ${name} が無い`);
    return attribute;
  };
  const position = get('position'), normal = get('normal'), uv = get('uv');
  const skinIndex = get('skinIndex'), skinWeight = get('skinWeight'), zone = get('_zone');
  const n = position.count;
  const bones = skeleton.bones.map((bone) => {
    const i = SOLDIER_BONES.indexOf(bone.name);
    if (i < 0) throw new Error(`知らない骨 ${bone.name}`);
    return i;
  });
  // 縮めた座標を元に戻す行列は、骨の逆行列の側に畳み込まれている
  const unpack = new THREE.Matrix4().multiplyMatrices(skeleton.bones[0]!.matrixWorld, skeleton.boneInverses[0]!);
  const part: Part = {
    position: new Float32Array(n * 3), normal: new Int8Array(n * 4), uv: new Uint16Array(n * 2),
    joints: new Uint8Array(n * 4), weights: new Uint8Array(n * 4), zone: new Uint8Array(n * 4),
    index: Uint32Array.from(geometry.index!.array),
  };
  const v = new THREE.Vector3();
  const pick = (a: THREE.BufferAttribute, i: number, c: number): number => a.getComponent(i, c);
  for (let i = 0; i < n; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(unpack).toArray(part.position, i * 3);
    v.fromBufferAttribute(normal, i).normalize();
    part.normal[i * 4] = Math.round(v.x * 127);
    part.normal[i * 4 + 1] = Math.round(v.y * 127);
    part.normal[i * 4 + 2] = Math.round(v.z * 127);
    part.uv[i * 2] = Math.round(pick(uv, i, 0) * 65535);
    part.uv[i * 2 + 1] = Math.round(pick(uv, i, 1) * 65535);
    let left = 255, heavy = 0;
    for (let c = 0; c < 4; c += 1) {
      const w = Math.round(pick(skinWeight, i, c) * 255);
      part.joints[i * 4 + c] = bones[pick(skinIndex, i, c)] ?? 0;
      part.weights[i * 4 + c] = w;
      left -= w;
      if (w > part.weights[i * 4 + heavy]!) heavy = c;
    }
    part.weights[i * 4 + heavy] = part.weights[i * 4 + heavy]! + left;
    part.zone[i * 4] = Math.round(pick(zone, i, 0));
  }
  return part;
}

/** いちばん前(-z)にある点。銃なら銃口 */
function foremost(part: Part | undefined): THREE.Vector3 {
  const at = new THREE.Vector3(0.1, 1.4, -0.8);
  if (!part) return at;
  let best = Infinity;
  for (let i = 0; i < part.position.length; i += 3) {
    if (part.position[i + 2]! < best) {
      best = part.position[i + 2]!;
      at.fromArray(part.position, i);
    }
  }
  return at;
}

function join(parts: readonly Part[]): THREE.BufferGeometry {
  const count = parts.reduce((a, p) => a + p.position.length / 3, 0);
  const pack = <T extends Float32Array | Int8Array | Uint8Array | Uint16Array>(make: (n: number) => T, size: number, key: keyof Part): T => {
    const out = make(count * size);
    let o = 0;
    for (const part of parts) {
      out.set(part[key] as never, o);
      o += part[key].length;
    }
    return out;
  };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pack((n) => new Float32Array(n), 3, 'position'), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(pack((n) => new Int8Array(n), 4, 'normal'), 4, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(pack((n) => new Uint16Array(n), 2, 'uv'), 2, true));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(pack((n) => new Uint8Array(n), 4, 'joints'), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(pack((n) => new Uint8Array(n), 4, 'weights'), 4, true));
  geometry.setAttribute('aZone', new THREE.BufferAttribute(pack((n) => new Uint8Array(n), 4, 'zone'), 4));
  const index = new (count > 65535 ? Uint32Array : Uint16Array)(parts.reduce((a, p) => a + p.index.length, 0));
  let o = 0, base = 0;
  for (const part of parts) {
    for (let i = 0; i < part.index.length; i += 1) index[o + i] = part.index[i]! + base;
    o += part.index.length;
    base += part.position.length / 3;
  }
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  return geometry;
}

const ZONES = palette.zones.length;
type Pair = readonly [string, string];
interface SidePalette {
  readonly base: Readonly<Record<string, Pair>>;
  readonly variants: Readonly<Record<string, Readonly<Record<string, Pair>>>>;
}

/** 配色の表の行。横に材質ごとの2色、縦に 所属×兵種 */
export const paletteRow = (side: SoldierSide, variant: SoldierVariant): number =>
  SOLDIER_SIDES.indexOf(side) * SOLDIER_VARIANTS.length + SOLDIER_VARIANTS.indexOf(variant);

export function soldierPalette(team: { enemy: number; ally: number }): THREE.DataTexture {
  const rows = SOLDIER_SIDES.length * SOLDIER_VARIANTS.length;
  const data = new Float32Array(ZONES * 2 * rows * 4);
  const color = new THREE.Color();
  const sides = palette.sides as unknown as Record<SoldierSide, SidePalette>;
  for (const side of SOLDIER_SIDES) {
    const mark = side === 'ally' ? team.ally : team.enemy;
    for (const variant of SOLDIER_VARIANTS) {
      palette.zones.forEach((zone, z) => {
        const o = (paletteRow(side, variant) * ZONES * 2 + z * 2) * 4;
        const pair = sides[side].variants[variant]?.[zone] ?? sides[side].base[zone];
        for (const k of [0, 1] as const) {
          if (zone === 'light' || (zone === 'accent' && k === 0)) color.setHex(mark);
          else if (zone === 'accent') color.set('#cfcabd');
          else color.set(pair![k]);
          data[o + k * 4] = color.r;
          data[o + k * 4 + 1] = color.g;
          data[o + k * 4 + 2] = color.b;
        }
        data[o + 3] = zone === 'metal' ? 0.55 : zone === 'lens' ? 0.25 : 0;
        // 帯の光り方。白く飛ぶ手前で止める
        data[o + 7] = zone === 'light' ? 1.15 : zone === 'accent' ? 0.1 : 0;
      });
    }
  }
  const texture = new THREE.DataTexture(data, ZONES * 2, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

function toTexture(image: ImageBitmap, srgb: boolean, anisotropy: number): THREE.Texture {
  const texture = new THREE.Texture(image as unknown as HTMLImageElement);
  texture.flipY = false;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

export interface SoldierPack {
  /** [細かさ][兵種] */
  readonly shapes: readonly (readonly THREE.BufferGeometry[])[];
  /** 兵種ごとの銃口の位置(基本姿勢の座標) */
  readonly muzzles: readonly THREE.Vector3[];
  /** 影に使う、いちばん粗い形 */
  readonly shadow: THREE.BufferGeometry;
  readonly color: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly mask: THREE.Texture;
  dispose(): void;
}

export async function loadSoldierPack(
  runtime: GltfRuntime, manifest: SoldierManifest, base: string,
  quality: { half: boolean; anisotropy: number }, signal: AbortSignal,
): Promise<SoldierPack> {
  const { textures } = manifest;
  const [roots, color, normal, mask] = await Promise.all([
    loadLevels(runtime, manifest.lods.map((lod) => `${base}${soldierFile(lod.url)}`), signal),
    loadPackImage(`${base}${soldierFile(textures.color)}`, quality.half ? 1024 : null, signal, [185, 184, 184]),
    loadPackImage(`${base}${soldierFile(textures.normal)}`, quality.half ? 1024 : null, signal, [128, 128, 255]),
    loadPackImage(`${base}${soldierFile(textures.mask)}`, quality.half ? 512 : null, signal, [206, 0, 204]),
  ]);
  let muzzles: THREE.Vector3[] = [];
  const shapes = roots.map((root, level) => {
    root.updateMatrixWorld(true);
    const parts = new Map<string, Part>();
    root.traverse((node) => {
      if (node instanceof THREE.SkinnedMesh) parts.set(String(node.userData.module), readPart(node));
    });
    root.traverse((node) => {
      if (node instanceof THREE.SkinnedMesh) node.geometry.dispose();
    });
    if (level === 0) {
      muzzles = SOLDIER_VARIANTS.map((variant) => foremost(parts.get(manifest.variants[variant].find((name) => name.startsWith('gun_')) ?? '')));
    }
    return SOLDIER_VARIANTS.map((variant) => join(['prop', ...manifest.variants[variant]].map((name) => {
      const part = parts.get(name);
      if (!part) throw new Error(`兵士の部品 ${name} が無い`);
      return part;
    })));
  });
  const pack: SoldierPack = {
    shapes,
    muzzles,
    shadow: shapes[2]![0]!,
    color: toTexture(color, true, quality.anisotropy),
    normal: toTexture(normal, false, quality.anisotropy),
    mask: toTexture(mask, false, 1),
    dispose() {
      for (const row of shapes) for (const geometry of row) geometry.dispose();
      for (const texture of [pack.color, pack.normal, pack.mask]) texture.dispose();
      for (const image of [color, normal, mask]) image.close();
    },
  };
  return pack;
}

export interface SoldierUniforms {
  /** x=縁取りの強さの倍率 y=暗いステージの底上げ */
  readonly uSoldierLook: { value: THREE.Vector2 };
  readonly uSoldierPalette: { value: THREE.Texture };
  readonly uSoldierMask: { value: THREE.Texture };
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 aZone;
uniform highp sampler2D uSoldierPalette;
varying vec3 vToneA;
varying vec3 vToneB;
varying vec3 vTeam;
varying vec4 vSoldier;
varying float vFade;
`;
// aCrowdPose.w=配色の行  aCrowdFx = (縁取り, 被弾の明るさ, 薄れ具合, 帯の明るさ)
const VERTEX_BODY = /* glsl */ `
  {
    int zone = int( aZone.x + 0.5 ) * 2;
    int tones = int( aCrowdPose.w + 0.5 );
    vec4 toneA = texelFetch( uSoldierPalette, ivec2( zone, tones ), 0 );
    vec4 toneB = texelFetch( uSoldierPalette, ivec2( zone + 1, tones ), 0 );
    vToneA = toneA.rgb;
    vToneB = toneB.rgb;
    vTeam = texelFetch( uSoldierPalette, ivec2( ${palette.zones.indexOf('accent') * 2}, tones ), 0 ).rgb;
    vSoldier = vec4( toneA.a, toneB.a * aCrowdFx.w, aCrowdFx.x, aCrowdFx.y );
    vFade = aCrowdFx.z;
  }
`;
const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D uSoldierMask;
uniform vec2 uSoldierLook;
varying vec3 vToneA;
varying vec3 vToneB;
varying vec3 vTeam;
varying vec4 vSoldier;
varying float vFade;
`;

export function createSoldierMaterial(pack: SoldierPack, poses: PoseTexture, uniforms: SoldierUniforms, fade: boolean): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: pack.color, normalMap: pack.normal, roughness: 1, metalness: 1, envMapIntensity: 0.9,
  });
  material.normalScale.set(1.15, 1.15);
  material.name = fade ? 'soldier-fade' : 'soldier';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchSkinning(shader, poses, true);
    const swap = (stage: 'vertexShader' | 'fragmentShader', find: string, put: string): void => {
      if (!shader[stage].includes(find)) throw new Error(`兵士のシェーダー: ${find} が無い`);
      shader[stage] = shader[stage].replace(find, put);
    };
    swap('vertexShader', 'void main() {', `${VERTEX_HEAD}\nvoid main() {${VERTEX_BODY}`);
    swap('fragmentShader', 'void main() {', `${FRAGMENT_HEAD}\nvoid main() {`);
    swap('fragmentShader', '#include <map_fragment>', /* glsl */ `
      ${fade ? /* glsl */ `
      // 網目状に抜いて薄れさせる。半透明にすると奥の物との前後が崩れる
      if ( vFade > fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) ) discard;` : ''}
      vec3 soldierMask = texture2D( uSoldierMask, vMapUv ).rgb;
      diffuseColor.rgb = texture2D( map, vMapUv ).rgb * 1.6 * mix( vToneA, vToneB, soldierMask.g );
    `);
    swap('fragmentShader', '#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * soldierMask.r;');
    swap('fragmentShader', '#include <metalnessmap_fragment>', 'float metalnessFactor = vSoldier.x;');
    swap('fragmentShader', '#include <emissivemap_fragment>', /* glsl */ `
      totalEmissiveRadiance += vToneA * vSoldier.y + diffuseColor.rgb * uSoldierLook.y;
    `);
    swap('fragmentShader', '#include <aomap_fragment>', /* glsl */ `
      float soldierAo = mix( 1.0, soldierMask.b, 0.85 );
      reflectedLight.indirectDiffuse *= soldierAo;
      reflectedLight.indirectSpecular *= soldierAo;
    `);
    swap('fragmentShader', '#include <opaque_fragment>', /* glsl */ `
      // 遠いほど1画素に入る縁が細るので、効く幅を広げて同じ太さに見せる
      float soldierEdge = pow( 1.0 - saturate( dot( normal, geometryViewDir ) ), mix( 2.6, 1.8, saturate( vSoldier.z * 4.0 ) ) );
      outgoingLight += vTeam * ( vSoldier.z * uSoldierLook.x * soldierEdge );
      // 空の青みが縁に回り込む光。暗いステージで、暗い服が暗い壁に沈まないようにする
      outgoingLight += vec3( 0.5, 0.66, 0.95 ) * ( uSoldierLook.y * soldierEdge );
      outgoingLight += diffuseColor.rgb * vSoldier.w;
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => `soldier:${fade ? 'fade' : 'solid'}`;
  return material;
}
