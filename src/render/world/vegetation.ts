import * as THREE from 'three';
import { mulberry32 } from '../../core/rng';
import type { GraphicsQuality } from '../../core/settings';
import type { BoxSpec, StageDef } from '../../game/stage';
import type { StageRoad } from './decals';
import type { Pool } from './pools';
import type { GrassTheme } from './props-themes';
import { useFastLight, WORLD_LIGHT, WORLD_LIGHT_GLSL } from './world-light';

/** 株の数と、生やす範囲の半分(m)。目のまわりだけを、歩いた分だけ先へ送って使い回す */
const TUFTS: Readonly<Record<GraphicsQuality, { count: number; reach: number }>> = {
  low: { count: 0, reach: 0 }, medium: { count: 2600, reach: 16 }, high: { count: 6400, reach: 22 },
};
const MAP = 384;
/** 寄せて植える株の数 */
const CLUMP = 7;

export interface GrassOptions {
  readonly stage: Pick<StageDef, 'size' | 'seed'>;
  readonly tier: GraphicsQuality;
  readonly boxes: readonly BoxSpec[];
  readonly roads: readonly StageRoad[];
  /** 田の中には、まばらに苗を植える */
  readonly pools?: readonly Pool[];
  hardness(x: number, z: number): number;
  readonly grass: GrassTheme;
  readonly leaves: THREE.Texture;
  readonly time: THREE.IUniform<number>;
  readonly reduceMotion: boolean;
}

const TILE: Readonly<Record<GrassTheme['tile'], readonly [number, number, number]>> = {
  // 列、行、使う横幅の割合
  grass: [2, 2, 1], dry: [3, 2, 1], reed: [0, 3, 0.5], rice: [0, 3, 0.5], fern: [3, 1, 1],
};

/** 草の生えやすさの地図。壁ぎわと隅に多く、道と床の上には生えない */
export function grassMap(o: Pick<GrassOptions, 'stage' | 'boxes' | 'roads' | 'grass' | 'hardness' | 'pools'>): Uint8Array<ArrayBuffer> {
  const { stage, boxes, roads, grass } = o;
  const k = MAP / stage.size;
  const half = stage.size / 2;
  const solid = new Float32Array(MAP * MAP);
  const block = new Uint8Array(MAP * MAP);
  for (const b of boxes) {
    if (b.ghost || b.decor || b.legacyHorizon || b.y - b.h / 2 > 1.2) continue;
    const high = b.y + b.h / 2 > 0.5;
    const pad = 0.3;
    const x0 = Math.max(0, Math.floor((b.x - b.w / 2 - pad + half) * k));
    const x1 = Math.min(MAP - 1, Math.ceil((b.x + b.w / 2 + pad + half) * k) - 1);
    const z0 = Math.max(0, Math.floor((b.z - b.d / 2 - pad + half) * k));
    const z1 = Math.min(MAP - 1, Math.ceil((b.z + b.d / 2 + pad + half) * k) - 1);
    for (let z = z0; z <= z1; z += 1) {
      for (let x = x0; x <= x1; x += 1) {
        block[z * MAP + x] = 1;
        if (high) solid[z * MAP + x] = 1;
      }
    }
  }
  let near: Float32Array = solid;
  for (let pass = 0; pass < 2; pass += 1) near = boxBlur(near, 3);
  const noise = patches(stage.seed);
  const out = new Uint8Array(new ArrayBuffer(MAP * MAP));
  for (let z = 0; z < MAP; z += 1) {
    const wz = (z + 0.5) / k - half;
    for (let x = 0; x < MAP; x += 1) {
      const i = z * MAP + x;
      if (block[i]) continue;
      const wx = (x + 0.5) / k - half;
      let road = 1;
      for (const r of roads) {
        const d = Math.abs((r.axis === 'x' ? wz : wx) - r.center) - r.half;
        road = Math.min(road, Math.max(0, Math.min(1, (d + 0.2) / 2)));
      }
      const edge = Math.max(0, 1 - (half - Math.max(Math.abs(wx), Math.abs(wz))) / 7);
      const n = noise(wx, wz);
      // 舗装の上では壁ぎわだけ、土の上では群れて広がる
      const soft = Math.max(0, Math.min(1, (0.72 - o.hardness(wx, wz)) / 0.45));
      const wall = Math.min(1, near[i]! * 2.6) * Math.max(0, n * 1.7 - 0.45);
      const field = Math.max(0, Math.min(1, (n - 0.62 + grass.spread * 0.5) * 3.2)) * soft;
      const v = Math.min(1, Math.max(wall, field, edge * (0.2 + n) * (0.35 + 0.65 * soft))) * road * Math.min(1, grass.density);
      out[i] = Math.round(v * 255);
    }
  }
  for (const p of o.pools ?? []) {
    if (!p.paddy) continue;
    for (let z = Math.ceil((p.z - p.d / 2 + 0.5 + half) * k); z < (p.z + p.d / 2 - 0.5 + half) * k; z += 1) {
      for (let x = Math.ceil((p.x - p.w / 2 + 0.5 + half) * k); x < (p.x + p.w / 2 - 0.5 + half) * k; x += 1) {
        if (!block[z * MAP + x]) out[z * MAP + x] = 118;
      }
    }
  }
  return out;
}

function boxBlur(src: Float32Array, r: number): Float32Array {
  const mid = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const inv = 1 / (2 * r + 1);
  for (const [from, to, step, line] of [[src, mid, 1, MAP], [mid, out, MAP, 1]] as const) {
    for (let a = 0; a < MAP; a += 1) {
      let sum = 0;
      for (let b = -r; b < MAP; b += 1) {
        const add = b + r;
        if (add < MAP) sum += from[a * line + add * step]!;
        if (b - r - 1 >= 0) sum -= from[a * line + (b - r - 1) * step]!;
        if (b >= 0) to[a * line + b * step] = sum * inv;
      }
    }
  }
  return out;
}

/** 群れて生える所のむら。0..1 */
function patches(seed: number): (x: number, z: number) => number {
  const rand = mulberry32(seed ^ 0x6a55);
  const size = 64;
  const table = Float32Array.from({ length: size * size }, () => rand());
  const at = (x: number, z: number): number => {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;
    const v = (a: number, b: number): number => table[((b & 63) << 6) + (a & 63)]!;
    const sx = fx * fx * (3 - 2 * fx);
    const sz = fz * fz * (3 - 2 * fz);
    return (v(ix, iz) * (1 - sx) + v(ix + 1, iz) * sx) * (1 - sz) + (v(ix, iz + 1) * (1 - sx) + v(ix + 1, iz + 1) * sx) * sz;
  };
  return (x, z) => at(x / 9, z / 9) * 0.65 + at(x / 2.7 + 17, z / 2.7 + 5) * 0.35;
}

const VERTEX_PARS = /* glsl */ `
attribute vec4 aSeed; // 置き場所(範囲の中の割合)、向き、大きさ
attribute float aPick; // 生えやすさがこれを超えた所にだけ生える
uniform sampler2D uGrassMap;
uniform vec4 uGrass; // 範囲、1/ステージの幅、高さ、揺れ
uniform vec4 uGrassTile;
uniform float uLeafTime;
varying vec2 vGrassUv;
varying vec4 vGrassAt; // ワールドの位置、根元からの高さの割合
varying float vGrassTone;
`;
const VERTEX = /* glsl */ `
vec2 cell = vec2(uGrass.x * 2.0);
vec2 spot = aSeed.xy * cell;
// 目を中心にした枠へ折り返す。歩いても、その場所の草は同じ場所に立ち続ける
spot += floor((cameraPosition.xz - spot) / cell + 0.5) * cell;
float alive = texture2D(uGrassMap, spot * uGrass.y + 0.5).r;
// 生えるかどうかと大きさは別の乱数で決める。同じ乱数だと、まばらな所ほど小さい株だけが残る
float size = (0.45 + 0.75 * aSeed.w) * (0.6 + 0.4 * alive) * smoothstep(aPick, aPick + 0.12, alive);
size *= 1.0 - smoothstep(0.72, 1.0, distance(spot, cameraPosition.xz) / uGrass.x);
float yaw = aSeed.z * 6.2832;
vec3 transformed = position;
transformed.xz = mat2(cos(yaw), sin(yaw), -sin(yaw), cos(yaw)) * transformed.xz;
// 稲や葦の絵は横幅が半分。板も細くしないと太って見える
float slim = 0.25 + 3.0 * uGrassTile.z;
transformed *= vec3(uGrass.z * slim, uGrass.z, uGrass.z * slim) * size;
float sway = position.y * position.y * uGrass.w * size;
transformed.x += sway * (0.10 * sin(uLeafTime * 1.4 + spot.x * 0.6 + spot.y * 0.35) + 0.03 * sin(uLeafTime * 4.3 + spot.y * 2.1));
transformed.z += sway * 0.07 * sin(uLeafTime * 1.1 + spot.y * 0.7);
transformed.xz += spot;
vGrassUv = uGrassTile.xy + uv * uGrassTile.zw;
vGrassAt = vec4(transformed, position.y);
vGrassTone = fract(aSeed.z * 7.3);
`;

/** 草の地図から、a と b を結ぶ帯(片側 half m)を抜く */
export function mowMap(map: Uint8Array, size: number, ax: number, az: number, bx: number, bz: number, half: number): void {
  const k = MAP / size;
  const soft = 1.4;
  const reach = half + soft;
  const cell = (v: number): number => Math.max(0, Math.min(MAP - 1, Math.floor((v + size / 2) * k)));
  const span = (bx - ax) ** 2 + (bz - az) ** 2 || 1;
  for (let z = cell(Math.min(az, bz) - reach); z <= cell(Math.max(az, bz) + reach); z += 1) {
    for (let x = cell(Math.min(ax, bx) - reach); x <= cell(Math.max(ax, bx) + reach); x += 1) {
      const wx = (x + 0.5) / k - size / 2;
      const wz = (z + 0.5) / k - size / 2;
      const t = Math.max(0, Math.min(1, ((wx - ax) * (bx - ax) + (wz - az) * (bz - az)) / span));
      const far = Math.hypot(wx - ax - (bx - ax) * t, wz - az - (bz - az) * t) - half;
      if (far < soft) map[z * MAP + x] = map[z * MAP + x]! * Math.max(0, far / soft);
    }
  }
}

export function grassMaterial(own: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
  material.name = 'world:grass';
  material.customProgramCacheKey = () => 'world-grass';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, WORLD_LIGHT, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', VERTEX);
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\nuniform sampler2D uLeafMap;\nuniform vec3 uGrassTint;\nvarying vec2 vGrassUv;\nvarying vec4 vGrassAt;\nvarying float vGrassTone;\n${WORLD_LIGHT_GLSL}`)
      .replace('#include <color_fragment>', `
        vec4 blade = texture2D(uLeafMap, vGrassUv);
        if (blade.a < 0.34) discard;
        // 絵の色味は残し、場所の色へ寄せる。根元は地面の陰で暗い
        float bladeLum = dot(blade.rgb, vec3(0.3, 0.59, 0.11));
        vec3 grassColor = mix(blade.rgb, uGrassTint * (0.25 + bladeLum * 2.4), 0.72);
        grassColor = mix(vec3(dot(grassColor, vec3(0.3, 0.59, 0.11))), grassColor, 0.82);
        diffuseColor.rgb = grassColor * (0.34 + 0.56 * vGrassAt.w) * (0.72 + 0.5 * vGrassTone);`)
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);\nvec3 nonPerturbedNormal = normal;')
      .replace('#include <lights_fragment_maps>', `{
        vec4 gMap = texture2D(uStageMap, vGrassAt.xz * uStageXf.x + uStageXf.y);
        #if defined( RE_IndirectDiffuse )
          irradiance = vec3(0.0);
          iblIrradiance = wAmbient(vec3(0.0, 1.0, 0.0), gMap, 0.3) * (0.55 + 0.45 * vGrassAt.w) * PI;
        #endif
        #if defined( RE_IndirectSpecular )
          radiance = vec3(0.0);
        #endif
      }`);
  };
  return material;
}

export class Grass {
  readonly mesh: THREE.Mesh;
  private readonly map: THREE.DataTexture;
  private readonly size: number;

  constructor(options: GrassOptions) {
    const { stage, tier, grass, leaves, time, reduceMotion } = options;
    const { count, reach } = TUFTS[tier];
    const rand = mulberry32(stage.seed ^ 0x17c3);
    const geometry = new THREE.InstancedBufferGeometry();
    const tuft = tuftGeometry(tier === 'high' ? 3 : 2);
    geometry.setAttribute('position', tuft.position);
    geometry.setAttribute('uv', tuft.uv);
    geometry.setAttribute('normal', tuft.normal);
    geometry.setIndex(tuft.index);
    // 1株ずつばらまくと、裸地に丸い玉が並んで見える。数株ずつ寄せて、真ん中を大きくする
    const seeds = new Float32Array(count * 4);
    const picks = new Float32Array(count);
    for (let i = 0, cx = 0, cz = 0, cluster = 0, pick = 0; i < count; i += 1) {
      if (i % CLUMP === 0) {
        cx = rand();
        cz = rand();
        pick = rand();
        cluster = (0.35 + rand() * 0.75) / (reach * 2);
      }
      const r = Math.sqrt((i % CLUMP) / CLUMP);
      const a = rand() * Math.PI * 2;
      seeds.set([(cx + Math.cos(a) * r * cluster + 1) % 1, (cz + Math.sin(a) * r * cluster + 1) % 1, rand(), Math.max(0, 1 - r * 0.75 - rand() * 0.3)], i * 4);
      picks[i] = Math.min(0.96, pick * 0.9 + rand() * 0.12);
    }
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
    geometry.setAttribute('aPick', new THREE.InstancedBufferAttribute(picks, 1));
    geometry.instanceCount = count;
    this.size = stage.size;
    this.map = new THREE.DataTexture(grassMap(options), MAP, MAP, THREE.RedFormat, THREE.UnsignedByteType);
    this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;
    const [column, row, width] = TILE[grass.tile];
    const own = {
      uGrassMap: { value: this.map },
      uGrass: { value: new THREE.Vector4(reach, 1 / stage.size, grass.height, reduceMotion ? 0.3 : 1) },
      uGrassTile: { value: new THREE.Vector4(column / 4 + 0.002, row / 4 + 0.002, (0.25 - 0.004) * width, 0.25 - 0.004) },
      uGrassTint: { value: new THREE.Color(grass.tint) },
      uLeafMap: { value: leaves },
      uLeafTime: time,
    };
    this.mesh = new THREE.Mesh(geometry, grassMaterial(own));
    this.mesh.name = 'world:grass';
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  /** a から b までの帯の草を抜く。縁は少しずつ低くなる。地図を1回送り直すので、試合中には呼ばない */
  mow(ax: number, az: number, bx: number, bz: number, half: number): void {
    mowMap(this.map.image.data as Uint8Array, this.size, ax, az, bx, bz, half);
    this.map.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.map.dispose();
  }
}

/** 1株。交わる板 */
function tuftGeometry(cards: number): { position: THREE.BufferAttribute; uv: THREE.BufferAttribute; normal: THREE.BufferAttribute; index: THREE.BufferAttribute } {
  const position: number[] = [];
  const uv: number[] = [];
  const normal: number[] = [];
  const index: number[] = [];
  for (let c = 0; c < cards; c += 1) {
    const a = (c * Math.PI) / cards + 0.2;
    const x = Math.cos(a) * 0.72;
    const z = Math.sin(a) * 0.72;
    const base = c * 4;
    // 絵の縦は上が0
    position.push(-x, -0.03, -z, x, -0.03, z, x, 1, z, -x, 1, -z);
    uv.push(0, 1, 1, 1, 1, 0, 0, 0);
    for (let i = 0; i < 4; i += 1) normal.push(0, 1, 0);
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return {
    position: new THREE.Float32BufferAttribute(position, 3), uv: new THREE.Float32BufferAttribute(uv, 2),
    normal: new THREE.Float32BufferAttribute(normal, 3), index: new THREE.Uint16BufferAttribute(index, 1),
  };
}

/** その面で草を描くか */
export function hasGrass(tier: GraphicsQuality, grass: GrassTheme | null): grass is GrassTheme {
  return grass !== null && TUFTS[tier].count > 0;
}
