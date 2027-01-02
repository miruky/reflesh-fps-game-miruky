import * as THREE from 'three';
import type { GltfRuntime } from './gltf-runtime.js';
import { loadLevels, loadPackImage } from './pack-files';
import { patchSkinning, type PoseTexture } from './skinned-crowd';
import { ZOMBIE_BONE_NAMES } from './zombie-anim';

// ゾンビの形と材質。色は絵に持たせず、個体の「見た目の行」で材質ごとに塗り分ける。

export const HORDE_BODIES = ['worker', 'soldier', 'farmer', 'patient'] as const;
export const SPECIAL_BODIES = ['bloat', 'miasma', 'shell', 'brute'] as const;
export const ZOMBIE_BODIES = [...HORDE_BODIES, ...SPECIAL_BODIES] as const;
export type ZombieBody = (typeof ZOMBIE_BODIES)[number];

/** build_zombies.py の zone と同じ並び */
const ZONES = ['skin', 'top', 'pants', 'belt', 'hair', 'flesh', 'bone', 'eye', 'glow', 'shoe', 'wrap', 'plate', 'hat'] as const;
const ZONE_TOP = 1;
/** 出し入れする部品の番号。build_zombies.py の bit と同じ */
export const ZOMBIE_BIT = { hairA: 1, hairB: 2, headgear: 3, extra: 4, gore: 5, tatter: 6 } as const;

export interface ZombieManifest {
  readonly bones: readonly string[];
  readonly lods: readonly { readonly level: number; readonly url: string }[];
  readonly textures: { readonly color: string; readonly normal: string; readonly mask: string; readonly wear: string };
}

export function parseZombieManifest(value: unknown): ZombieManifest {
  const m = value as ZombieManifest;
  const bad = (why: string): never => {
    throw new Error(`ゾンビの manifest: ${why}`);
  };
  if (!m || typeof m !== 'object') bad('中身が無い');
  if (!Array.isArray(m.bones) || ZOMBIE_BONE_NAMES.some((name) => !m.bones.includes(name))) bad('骨が足りない');
  if (!Array.isArray(m.lods) || m.lods.length !== 3) bad('細かさは3段');
  m.lods.forEach((lod, i) => {
    if (lod.level !== i || !/^[\w.-]+\.glb$/.test(lod.url)) bad(`細かさ${i}の指定が違う`);
  });
  for (const key of ['color', 'normal', 'mask', 'wear'] as const) {
    if (!/^[\w.-]+\.webp$/.test(m.textures?.[key] ?? '')) bad(`絵 ${key} の指定が違う`);
  }
  return m;
}

// ── 色 ──
type Hex = string;
interface Look {
  skin: Hex; top: Hex; pants: Hex; belt: Hex; hair: Hex; shoe: Hex; hat: Hex;
  eye?: Hex; glow?: Hex; plate?: Hex;
  /** 血の量(0..1.4) */
  blood: number;
  /** 輪郭の光。暗い面で形を読ませる */
  rim: Hex;
}

const RIM = '#56616e';
const look = (skin: Hex, top: Hex, pants: Hex, belt: Hex, hair: Hex, shoe: Hex, hat: Hex, blood: number, extra: Partial<Look> = {}): Look =>
  ({ skin, top, pants, belt, hair, shoe, hat, blood, rim: RIM, ...extra });

/** 群れは体ごとに4色。並びは HORDE_BODIES */
const HORDE_LOOKS: readonly (readonly Look[])[] = [
  [
    look('#99a092', '#53687a', '#47586a', '#3d3025', '#221c17', '#2d241d', '#8a6a2c', 0.9),
    look('#a59c8e', '#8c6a34', '#6e5330', '#31271f', '#4a3a28', '#27201a', '#5d5f52', 1.1),
    look('#858f86', '#6b6f68', '#3e423e', '#4a3524', '#171412', '#33291f', '#803c2c', 0.7),
    look('#a1968c', '#6f4438', '#353a44', '#2a241f', '#5b554c', '#2b231c', '#39434a', 1.0),
  ],
  [
    look('#929a8c', '#626a48', '#4c523a', '#4b442f', '#231d16', '#2e251c', '#565c3c', 0.9),
    look('#a29a8c', '#7d6f4c', '#5e5440', '#3a3526', '#3a2c1f', '#241d16', '#6b5f40', 1.0),
    look('#848d88', '#4b525c', '#383d46', '#2f2c27', '#151311', '#1f1a15', '#474d55', 0.8),
    look('#9b958a', '#57503a', '#6a6248', '#55401f', '#4e4a42', '#30261c', '#4f5034', 1.2),
  ],
  [
    look('#a0978a', '#55638a', '#3a3f4e', '#8a7040', '#1e1a16', '#3a2e22', '#b39a5c', 0.8),
    look('#929b8e', '#9a8a6a', '#4d4636', '#5a2e26', '#302418', '#3a2e22', '#a08848', 1.0),
    look('#8b9088', '#7a4a3c', '#33343a', '#b7a888', '#6c675d', '#33291f', '#8f7b48', 0.9),
    look('#a89c90', '#566052', '#3c382c', '#6a5638', '#141210', '#3a2e22', '#a8925a', 1.1),
  ],
  [
    look('#aaa89c', '#a8bcb8', '#a8bcb8', '#4a4036', '#3a2e20', '#2b231c', '#8a8a80', 1.0),
    look('#9ca596', '#c2bcaa', '#c2bcaa', '#4a4036', '#19150f', '#2b231c', '#8a8a80', 1.2),
    look('#b0a194', '#8ea4b8', '#8ea4b8', '#4a4036', '#5f584c', '#2b231c', '#8a8a80', 0.8),
    look('#8e998e', '#b6a4a0', '#b6a4a0', '#4a4036', '#241b13', '#2b231c', '#8a8a80', 1.1),
  ],
];

const SPECIAL_LOOKS: readonly Look[] = [
  look('#a58a7c', '#5a4038', '#3a3230', '#3a2a20', '#1d1712', '#2d241d', '#333333', 0.8, { glow: '#ff3a10', eye: '#ff9a40', rim: '#c2361a' }),
  look('#7e9478', '#3e4a36', '#343c30', '#2e2a1e', '#1d1712', '#2d241d', '#333333', 0.5, { glow: '#4dff3a', eye: '#9cff60', rim: '#2fae3a' }),
  look('#77766e', '#3c3a38', '#33302c', '#2e2620', '#1d1712', '#2d241d', '#333333', 0.6, { plate: '#d6cbb0', eye: '#ffd27a', rim: '#a89d84' }),
  look('#8c8078', '#4a3c34', '#33291f', '#4a4540', '#1d1712', '#2d241d', '#333333', 0.75, { plate: '#c4b496', glow: '#ff2a08', eye: '#ff3018', rim: '#a4301c' }),
];

/** 見た目の行。群れ(体×4色)、その精鋭、特殊の順 */
export const LOOKS_PER_BODY = 4;
const ELITE_AT = HORDE_BODIES.length * LOOKS_PER_BODY;
const SPECIAL_AT = ELITE_AT * 2;
export const hordeLookRow = (body: number, tone: number, elite: boolean): number => (elite ? ELITE_AT : 0) + body * LOOKS_PER_BODY + tone;
export const specialLookRow = (special: number): number => SPECIAL_AT + special;

const COLUMNS = ZONES.length + 2;

export function zombiePalette(): THREE.DataTexture {
  const rows: Look[] = [
    ...HORDE_LOOKS.flat(),
    // 精鋭は目が赤く、輪郭が赤い
    ...HORDE_LOOKS.flat().map((l) => ({ ...l, eye: '#ff4a20', rim: '#8e3a2a' })),
    ...SPECIAL_LOOKS,
  ];
  const data = new Float32Array(COLUMNS * rows.length * 4);
  const color = new THREE.Color();
  rows.forEach((l, row) => {
    const put = (column: number, hex: Hex, a = 0, dim = 1): void => {
      color.set(hex).multiplyScalar(dim);
      data.set([color.r, color.g, color.b, a], (row * COLUMNS + column) * 4);
    };
    const zone: Record<(typeof ZONES)[number], Hex> = {
      skin: l.skin, top: l.top, pants: l.pants, belt: l.belt, hair: l.hair, flesh: '#6e1f18', bone: '#c0b292',
      eye: l.eye ?? '#d8c274', glow: l.glow ?? '#000000', shoe: l.shoe, wrap: '#bcb29a', plate: l.plate ?? '#c9bb98', hat: l.hat,
    };
    // a は自分で光る強さ
    // 服と肌は、明るい面で白く浮かないように沈める
    ZONES.forEach((name, z) => put(z, zone[name], name === 'eye' ? 0.62 : name === 'glow' ? 0.8 : 0, name === 'eye' || name === 'glow' ? 1 : name === 'hair' ? 1.7 : name === 'pants' ? 1.15 : 0.82));
    put(ZONES.length, '#3a0a06', l.blood);
    put(ZONES.length + 1, l.rim);
  });
  const texture = new THREE.DataTexture(data, COLUMNS, rows.length, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

// ── 形 ──
/** 頂点の番号は zone、部品の bit、体(255はどの体でも出す) */
interface Shape {
  readonly position: number[];
  readonly normal: number[];
  readonly uv: number[];
  readonly joints: number[];
  readonly weights: number[];
  readonly zone: number[];
  readonly index: number[];
}

function readShape(mesh: THREE.SkinnedMesh): Shape {
  const { geometry, skeleton } = mesh;
  const get = (name: string): THREE.BufferAttribute => {
    const attribute = geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attribute) throw new Error(`ゾンビの形 ${mesh.name} に ${name} が無い`);
    return attribute;
  };
  const position = get('position'), normal = get('normal'), uv = get('uv');
  const skinIndex = get('skinIndex'), skinWeight = get('skinWeight'), zone = get('_zone'), bit = get('_bit');
  const bones = skeleton.bones.map((bone) => {
    const i = ZOMBIE_BONE_NAMES.indexOf(bone.name);
    if (i < 0) throw new Error(`知らない骨 ${bone.name}`);
    return i;
  });
  // 縮めた座標を元に戻す行列は、骨の逆行列の側に畳み込まれている
  const unpack = new THREE.Matrix4().multiplyMatrices(skeleton.bones[0]!.matrixWorld, skeleton.boneInverses[0]!);
  const shape: Shape = { position: [], normal: [], uv: [], joints: [], weights: [], zone: [], index: Array.from(geometry.index!.array) };
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(unpack);
    shape.position.push(v.x, v.y, v.z);
    v.fromBufferAttribute(normal, i).normalize();
    shape.normal.push(Math.round(v.x * 127), Math.round(v.y * 127), Math.round(v.z * 127), 0);
    shape.uv.push(Math.round(uv.getX(i) * 65535), Math.round(uv.getY(i) * 65535));
    let left = 255, heavy = 0;
    const w = [0, 0, 0, 0];
    for (let c = 0; c < 4; c += 1) {
      w[c] = Math.round(skinWeight.getComponent(i, c) * 255);
      shape.joints.push(bones[skinIndex.getComponent(i, c)] ?? 0);
      left -= w[c]!;
      if (w[c]! > w[heavy]!) heavy = c;
    }
    w[heavy] = w[heavy]! + left;
    shape.weights.push(...w);
    shape.zone.push(Math.round(zone.getX(i)), Math.round(bit.getX(i)), 255, 0);
  }
  return shape;
}

/** keep が選んだ三角形だけを、体の番号 body を付けて out へ足す */
function append(out: Shape, shape: Shape, keep: (vertex: number) => boolean, body: number): void {
  const map = new Map<number, number>();
  const take = (i: number): number => {
    let at = map.get(i);
    if (at !== undefined) return at;
    at = out.position.length / 3;
    map.set(i, at);
    out.position.push(...shape.position.slice(i * 3, i * 3 + 3));
    out.normal.push(...shape.normal.slice(i * 4, i * 4 + 4));
    out.uv.push(...shape.uv.slice(i * 2, i * 2 + 2));
    out.joints.push(...shape.joints.slice(i * 4, i * 4 + 4));
    out.weights.push(...shape.weights.slice(i * 4, i * 4 + 4));
    out.zone.push(shape.zone[i * 4]!, shape.zone[i * 4 + 1]!, body, 0);
    return at;
  };
  for (let t = 0; t < shape.index.length; t += 3) {
    const a = shape.index[t]!, b = shape.index[t + 1]!, c = shape.index[t + 2]!;
    if (keep(a) && keep(b) && keep(c)) out.index.push(take(a), take(b), take(c));
  }
}

const empty = (): Shape => ({ position: [], normal: [], uv: [], joints: [], weights: [], zone: [], index: [] });

function toGeometry(shape: Shape): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(shape.position), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(shape.normal), 4, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(shape.uv), 2, true));
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(shape.joints), 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(shape.weights), 4, true));
  geometry.setAttribute('aZone', new THREE.BufferAttribute(new Uint8Array(shape.zone), 4));
  geometry.setIndex(new THREE.BufferAttribute(new Uint16Array(shape.index), 1));
  return geometry;
}

/** 遠くの群れは1つの形で描く。作業着の体に、帽子や裾など形の違う所だけを体ごとに足す */
function farShape(shapes: ReadonlyMap<string, Shape>): Shape {
  const out = empty();
  HORDE_BODIES.forEach((name, body) => {
    const shape = shapes.get(name)!;
    const bit = (i: number): number => shape.zone[i * 4 + 1]!;
    const skirt = (i: number): boolean => shape.zone[i * 4] === ZONE_TOP && shape.position[i * 3 + 1]! < 0.98 && Math.abs(shape.position[i * 3]!) < 0.24;
    if (body === 0) append(out, shape, (i) => bit(i) === 0, 255);
    append(out, shape, (i) => bit(i) === ZOMBIE_BIT.headgear || (body >= 2 && bit(i) === 0 && skirt(i)), body);
  });
  return out;
}

export interface ZombiePack {
  /** [細かさ][体] */
  readonly near: readonly (readonly THREE.BufferGeometry[])[];
  readonly far: THREE.BufferGeometry;
  readonly shadow: THREE.BufferGeometry;
  readonly color: THREE.Texture;
  readonly normal: THREE.Texture;
  readonly mask: THREE.Texture;
  readonly wear: THREE.Texture;
  dispose(): void;
}

function toTexture(image: ImageBitmap, srgb: boolean, anisotropy: number, wrap: THREE.Wrapping = THREE.ClampToEdgeWrapping): THREE.Texture {
  const texture = new THREE.Texture(image as unknown as HTMLImageElement);
  texture.flipY = false;
  texture.wrapS = texture.wrapT = wrap;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

export async function loadZombiePack(
  runtime: GltfRuntime, manifest: ZombieManifest, dir: string,
  quality: { half: boolean; anisotropy: number }, signal: AbortSignal,
): Promise<ZombiePack> {
  const { textures } = manifest;
  const [roots, color, normal, mask, wear] = await Promise.all([
    loadLevels(runtime, manifest.lods.map((lod) => `${dir}${lod.url}`), signal),
    loadPackImage(`${dir}${textures.color}`, quality.half ? 1024 : null, signal, [188, 185, 183]),
    loadPackImage(`${dir}${textures.normal}`, quality.half ? 512 : null, signal, [128, 128, 255]),
    loadPackImage(`${dir}${textures.mask}`, quality.half ? 512 : null, signal, [0, 0, 250]),
    loadPackImage(`${dir}${textures.wear}`, quality.half ? 256 : null, signal, [128, 128, 85]),
  ]);
  const levels = roots.map((root) => {
    root.updateMatrixWorld(true);
    const shapes = new Map<string, Shape>();
    root.traverse((node) => {
      if (node instanceof THREE.SkinnedMesh) {
        shapes.set(String(node.userData.module), readShape(node));
        node.geometry.dispose();
      }
    });
    for (const name of ZOMBIE_BODIES) if (!shapes.has(name)) throw new Error(`ゾンビの体 ${name} が無い`);
    return shapes;
  });
  const near = [0, 1].map((level) => ZOMBIE_BODIES.map((name) => toGeometry(levels[level]!.get(name)!)));
  const far = toGeometry(farShape(levels[2]!));
  const plain = empty();
  const worker = levels[2]!.get('worker')!;
  append(plain, worker, (i) => worker.zone[i * 4 + 1] === 0, 255);
  const pack: ZombiePack = {
    near,
    far,
    shadow: toGeometry(plain),
    color: toTexture(color, true, quality.anisotropy),
    normal: toTexture(normal, false, quality.anisotropy),
    mask: toTexture(mask, false, 1),
    wear: toTexture(wear, false, 1, THREE.RepeatWrapping),
    dispose() {
      for (const row of near) for (const geometry of row) geometry.dispose();
      for (const geometry of [pack.far, pack.shadow]) geometry.dispose();
      for (const texture of [pack.color, pack.normal, pack.mask, pack.wear]) texture.dispose();
      for (const image of [color, normal, mask, wear]) image.close();
    },
  };
  return pack;
}

// ── 材質 ──
export interface ZombieUniforms {
  /** x=輪郭の光 y=暗いステージの底上げ z=明滅の時刻 */
  readonly uZombieLook: { value: THREE.Vector3 };
  readonly uZombiePalette: { value: THREE.Texture };
  readonly uZombieMask: { value: THREE.Texture };
  /** rg=しわの向き b=汚れ。体の絵より細かく繰り返す */
  readonly uZombieWear: { value: THREE.Texture };
}

const VERTEX_HEAD = /* glsl */ `
attribute vec4 aZone;
uniform highp sampler2D uZombiePalette;
varying vec4 vTone;
varying vec3 vSkin;
varying vec4 vBlood;
varying vec3 vRim;
varying float vFlash;
varying float vSoil;
`;
// aCrowdPose.w=見た目の行  aCrowdFx = (前へのけぞり, 右へのけぞり, 被弾の明るさ, 部品のbit + 体×256)
const VERTEX_BODY = /* glsl */ `
  {
    int row = int( aCrowdPose.w + 0.5 );
    int zone = int( aZone.x + 0.5 );
    vTone = texelFetch( uZombiePalette, ivec2( zone, row ), 0 );
    // 裂け目から見えるのは肌。髪の抜けた所も地肌
    vSkin = texelFetch( uZombiePalette, ivec2( 0, row ), 0 ).rgb;
    vBlood = texelFetch( uZombiePalette, ivec2( ${ZONES.length}, row ), 0 );
    vRim = texelFetch( uZombiePalette, ivec2( ${ZONES.length + 1}, row ), 0 ).rgb;
    vFlash = aCrowdFx.z;
    // 土の跳ねは足元ほど濃い
    vSoil = 1.0 - smoothstep( 0.05, 0.85, position.y );
  }
`;
// 部品の出し入れと、撃たれた時の上体の曲がり
const VERTEX_SHAPE = /* glsl */ `
  {
    int m = int( aCrowdFx.w + 0.5 );
    int bit = int( aZone.y + 0.5 );
    int body = int( aZone.z + 0.5 );
    float up = max( 0.0, transformed.y - 0.98 ) * smoothstep( 0.98, 1.3, transformed.y );
    transformed.z -= aCrowdFx.x * up;
    transformed.x += aCrowdFx.y * up;
    if ( ( bit > 0 && ( ( m >> ( bit - 1 ) ) & 1 ) == 0 ) || ( body != 255 && body != ( m >> 8 ) ) ) transformed = vec3( 0.0 );
  }
`;
const FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D uZombieMask;
uniform sampler2D uZombieWear;
uniform vec3 uZombieLook;
varying vec4 vTone;
varying vec3 vSkin;
varying vec4 vBlood;
varying vec3 vRim;
varying float vFlash;
varying float vSoil;
`;

export function createZombieMaterial(pack: ZombiePack, poses: PoseTexture, uniforms: ZombieUniforms): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: pack.color, normalMap: pack.normal, roughness: 1, metalness: 0, envMapIntensity: 0.8 });
  material.normalScale.set(1.2, 1.2);
  material.name = 'zombie';
  material.defines = { ...material.defines, CROWD_BLEND: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    patchSkinning(shader, poses, true);
    const swap = (stage: 'vertexShader' | 'fragmentShader', find: string, put: string): void => {
      if (!shader[stage].includes(find)) throw new Error(`ゾンビのシェーダー: ${find} が無い`);
      shader[stage] = shader[stage].replace(find, put);
    };
    swap('vertexShader', 'void main() {', `${VERTEX_HEAD}\nvoid main() {${VERTEX_BODY}`);
    swap('vertexShader', 'vec3 transformed = crowdM * vec4( position, 1.0 );', `vec3 transformed = crowdM * vec4( position, 1.0 );${VERTEX_SHAPE}`);
    swap('fragmentShader', 'void main() {', `${FRAGMENT_HEAD}\nvoid main() {`);
    swap('fragmentShader', '#include <map_fragment>', /* glsl */ `
      vec3 zombieMask = texture2D( uZombieMask, vMapUv ).rgb;
      vec3 zombieDetail = texture2D( map, vMapUv ).rgb * 1.6;
      // 絵の並びが個体ごとにずれるよう、輪郭の色を種に使う
      vec3 zombieWear = texture2D( uZombieWear, vMapUv * 4.6 + vTone.rg * 3.7 ).rgb;
      float zombieBlood = clamp( zombieMask.r * vBlood.a * ( 0.75 + 0.5 * zombieWear.b ), 0.0, 1.0 );
      vec3 zombieTone = mix( vTone.rgb, vSkin, zombieMask.g );
      // 明るい服と肌ほど古びて沈む。白いままだと暗い面で体だけが浮く
      float zombieLuma = dot( zombieTone, vec3( 0.2126, 0.7152, 0.0722 ) );
      zombieTone = mix( vec3( zombieLuma ), zombieTone, 0.82 ) * ( 1.0 - 0.6 * smoothstep( 0.06, 0.42, zombieLuma ) ) * step( vTone.a, 0.01 ) + vTone.rgb * step( 0.01, vTone.a );
      float zombieSoil = clamp( zombieWear.b * 0.72 + vSoil * ( 0.25 + 0.75 * zombieWear.b ), 0.0, 1.0 );
      zombieTone = mix( zombieTone * ( 1.12 - 0.3 * zombieWear.b ), vec3( 0.034, 0.027, 0.02 ), zombieSoil * 0.72 );
      diffuseColor.rgb = mix( zombieTone * zombieDetail, vBlood.rgb * ( 0.45 + zombieDetail ), zombieBlood );
    `);
    swap('fragmentShader', '#include <normal_fragment_maps>', /* glsl */ `
      vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
      mapN.xy = mapN.xy * normalScale + ( zombieWear.xy * 2.0 - 1.0 ) * 0.36;
      normal = normalize( tbn * mapN );
    `);
    swap('fragmentShader', '#include <roughnessmap_fragment>', 'float roughnessFactor = 0.9 - zombieBlood * 0.45;');
    swap('fragmentShader', '#include <emissivemap_fragment>', /* glsl */ `
      // 目と膿は、ゆっくり明滅する。白飛びしない強さで止める
      float zombiePulse = 0.86 + 0.14 * sin( uZombieLook.z * 3.1 + vRim.r * 40.0 );
      totalEmissiveRadiance += vTone.rgb * ( vTone.a * zombiePulse * mix( 1.0, 0.35 + zombieDetail.r, step( vTone.a, 0.82 ) ) )
        + diffuseColor.rgb * uZombieLook.y + vec3( 0.5, 0.22, 0.16 ) * vFlash;
    `);
    swap('fragmentShader', '#include <aomap_fragment>', /* glsl */ `
      float zombieAo = mix( 1.0, zombieMask.b, 0.85 );
      // 下を向いた面は地面に空を隠される
      zombieAo *= 0.62 + 0.38 * smoothstep( -0.7, 0.8, inverseTransformDirection( normal, viewMatrix ).y );
      reflectedLight.indirectDiffuse *= zombieAo;
      reflectedLight.indirectSpecular *= zombieAo;
    `);
    swap('fragmentShader', '#include <opaque_fragment>', /* glsl */ `
      float zombieEdge = pow( 1.0 - saturate( dot( normal, geometryViewDir ) ), 2.4 );
      outgoingLight += vRim * ( uZombieLook.x * zombieEdge );
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey = () => 'zombie';
  return material;
}
