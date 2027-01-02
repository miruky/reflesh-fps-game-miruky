import * as THREE from 'three';
import type { StageLayout } from '../../game/stage';
import type { StageArt, SurfaceId, SurfaceSlot } from './contract';
import { buildGroundMap, ROAD_REACH, type Road } from './ground-map';
import { weatherOf } from './materials';
import { SURFACE_LOOKS } from './materials-table';
import type { Pool } from './pools';
import { sharedSheet, type Sheet } from './shared-sheet';
import type { StageMap } from './stage-map';
import { resolveSurface, type SurfaceSet } from './surface-set';
import { useFastLight, WORLD_LIGHT, WORLD_LIGHT_GLSL } from './world-light';

export interface GroundOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly art: StageArt;
  readonly layout: Pick<StageLayout, 'boxes'>;
  readonly stageSize: number;
  readonly seed: number;
  readonly surfaces: SurfaceSet;
  readonly stageMap: StageMap;
  /** 雨の日は、決めごとの濡れより濡らす */
  readonly wet: number;
}

export interface Ground {
  readonly mesh: THREE.Mesh;
  readonly roads: readonly Road[];
  readonly pools: readonly Pool[];
  /** 地面の固さ。0 が土や草や砂、1 が舗装 */
  hardness(x: number, z: number): number;
  readonly ready: Promise<void>;
  dispose(): void;
}

/** 地面を見せる広さ(m)。霧で見えなくなる所まで */
const SPREAD = 1500;

const SOFT: readonly SurfaceId[] = ['dirt', 'sand', 'snow', 'gravel', 'grass'];

const VERTEX_PARS = /* glsl */ `varying vec3 vGPos;`;
const VERTEX = /* glsl */ `vGPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`;

const FRAGMENT_PARS = /* glsl */ `
varying vec3 vGPos;
uniform highp sampler2DArray uSurfColor;
#ifdef G_DATA
uniform highp sampler2DArray uSurfData;
uniform sampler2D uWear;
#endif
uniform sampler2D uMacro;
uniform sampler2D uGroundMap;
// 層の番号、1mあたりの繰り返し、粗さの補正、凹凸
uniform vec4 uBaseLook;
uniform vec4 uAltLook;
uniform vec4 uRoadLook;
uniform vec3 uBaseTint;
uniform vec3 uAltTint;
uniform vec3 uRoadTint;
uniform vec4 uGround; // 濡れ、白線、轍、落ち葉(負なら雪の吹きだまり)
uniform vec2 uSlab; // 目地の間隔(0なら無し)、1枚ごとの色の差
uniform vec3 uLeaf;
uniform vec3 uFilth;
${WORLD_LIGHT_GLSL}
vec4 gMap = vec4(1.0, 1.0, 0.0, 1.0);
vec3 gNormal = vec3(0.0, 1.0, 0.0);
float gRough = 0.9;
float gWet = 0.0;
float gDamp = 0.0;

// 枝分かれの中で読むので、縮小の度合いは先に求めた傾きで渡す
#define G_TEX(tex, uv, layer, look) textureGrad(tex, vec3((uv) * look.y, layer), gDx * look.y, gDy * look.y)
`;

const FRAGMENT_COLOR = /* glsl */ `
{
  vec2 gp = vGPos.xz;
  vec2 gDx = dFdx(gp), gDy = dFdy(gp);
  vec2 mapUv = gp * uStageXf.x + uStageXf.y;
  gMap = texture2D(uStageMap, mapUv);
  vec4 lay = texture2D(uGroundMap, mapUv);
  vec2 away = abs(mapUv - 0.5);
  float outside = smoothstep(0.47, 0.5, max(away.x, away.y));
  gMap = mix(gMap, vec4(1.0, 1.0, 0.0, 1.0), outside);
  lay = mix(lay, vec4(0.0, 0.5, 0.0, 0.0), outside);
  vec3 mac = texture2D(uMacro, gp * 0.0137).rgb;
  vec3 mac2 = texture2D(uMacro, gp * 0.083 + 0.37).rgb;
  float dist = length(vViewPosition);

  float side = (lay.r - 0.5) * ${(ROAD_REACH * 2).toFixed(1)};   // 道の縁から内側への距離(m)
  float rough = (mac2.g - 0.5) * uBaseLook.w;
  float drift = max(0.0, -uGround.w);
  float wRoad = smoothstep(-0.35, 0.35, side + rough * 0.9 + drift * ((mac.g - 0.52) * 16.0 + (mac2.g - 0.5) * 5.0 - 5.2));
  float wAlt = clamp((lay.g - 0.5 + (mac2.g - 0.5) * 0.9) * 2.2 + 0.5, 0.0, 1.0) * (1.0 - wRoad);

  vec3 col = vec3(0.0);
  vec4 dat = vec4(0.5, 0.5, 0.9, 0.5);
  #ifdef G_DATA
    // 継ぎ目は、高い所(石の頭、草の先)が勝つように混ぜる。混ざらない所は1種類しか読まない
    vec3 w = vec3((1.0 - wRoad) * (1.0 - wAlt), wAlt, wRoad);
    vec4 dB = vec4(0.5), dA = vec4(0.5), dR = vec4(0.5);
    // 一番濃い層とこれだけ開くと、高さがいくつでも下の式で重みが0になる。読まなくても絵は変わらない
    float least = max(0.003, max(w.x, max(w.y, w.z)) - 0.592);
    if (w.x > least) dB = G_TEX(uSurfData, gp, uBaseLook.x, uBaseLook);
    if (w.y > least) dA = G_TEX(uSurfData, gp, uAltLook.x, uAltLook);
    if (w.z > least) dR = G_TEX(uSurfData, gp, uRoadLook.x, uRoadLook);
    vec3 high = vec3(dB.a, dA.a, dR.a) * 0.55 + w * 1.2;
    high = max(high - (max(high.x, max(high.y, high.z)) - 0.16), 0.0) * step(0.003, w);
    w = high / max(1e-4, high.x + high.y + high.z);
    dat = dB * w.x + dA * w.y + dR * w.z;
    dat.b += uBaseLook.z * w.x + uAltLook.z * w.y + uRoadLook.z * w.z;
    vec2 far = gp * mat2(0.27, 0.11, -0.11, 0.27);
    float spread = smoothstep(9.0, 26.0, dist + (mac2.r - 0.5) * 8.0);
    // 大きさの違う同じ画像を重ねて、並びの繰り返しを消す
    #define G_LAYER(look, tint, k) if (k > 0.003) { \\
      vec3 a = vec3(0.0), b = vec3(0.0); \\
      if (spread < 1.0) a = G_TEX(uSurfColor, gp, look.x, look).rgb; \\
      if (spread > 0.0) b = textureGrad(uSurfColor, vec3(far * look.y, look.x), gDx * look.y * 0.3, gDy * look.y * 0.3).rgb; \\
      col += mix(a, b, spread) * tint * k; }
    G_LAYER(uBaseLook, uBaseTint, w.x)
    G_LAYER(uAltLook, uAltTint, w.y)
    G_LAYER(uRoadLook, uRoadTint, w.z)
  #else
    vec3 w = vec3((1.0 - wRoad) * (1.0 - wAlt), wAlt, wRoad);
    if (w.x > 0.01) col += G_TEX(uSurfColor, gp, uBaseLook.x, uBaseLook).rgb * uBaseTint * w.x;
    if (w.y > 0.01) col += G_TEX(uSurfColor, gp, uAltLook.x, uAltLook).rgb * uAltTint * w.y;
    if (w.z > 0.01) col += G_TEX(uSurfColor, gp, uRoadLook.x, uRoadLook).rgb * uRoadTint * w.z;
  #endif

  col *= mix(vec3(0.8, 0.796, 0.785), vec3(1.18, 1.172, 1.155), mac.r) * mix(0.84, 1.16, mac2.r);
  col *= mix(vec3(1.06, 1.0, 0.92), vec3(0.95, 1.0, 1.06), mac.g);

  float hard = uGround.y;
  float joint = 0.0;
  #ifdef G_DATA
  // 打ち継いだ床の目地と、1枚ごとの色の差。広い舗装でも遠近と大きさが分かる
  if (uSlab.x > 0.0) {
    vec2 at = gp / uSlab.x;
    vec2 off = (0.5 - abs(fract(at) - 0.5)) * uSlab.x;
    // 画素の大きさは縦横で大きく違う。軸ごとに見ないと、手前の線まで太くぼける
    vec2 fat = 0.014 + abs(gDx) + abs(gDy);
    vec2 line = (1.0 - smoothstep(0.3 * fat, fat, off)) * min(vec2(1.0), 0.032 / fat);
    joint = max(line.x, line.y) * w.x;
    float tone = fract(sin(dot(floor(at), vec2(12.9898, 78.233))) * 43758.5453);
    // 何枚かまとめて打ち直した所。遠くでも直線の境目が残り、広い床に奥行きが出る
    float pour = fract(sin(dot(floor(at * vec2(0.3334, 0.5) + 0.01), vec2(39.346, 11.135))) * 24634.6345);
    col *= mix(1.0, (0.87 + 0.26 * tone) * (tone > 0.9 ? 0.72 : 1.0) * (pour < 0.3 ? 0.66 : pour > 0.72 ? 1.5 : 1.0), uSlab.y * w.x) * (1.0 - 0.7 * joint);
    dat.b += ((tone - 0.5) * 0.2 + (pour - 0.5) * 0.22) * uSlab.y * w.x;
  }
  vec3 wear = texture2D(uWear, gp * 0.071).rgb;
  col *= 1.0 - wear.r * 0.62 * max(hard * w.z, uGround.w * w.x * 0.6) * (1.0 - smoothstep(30.0, 70.0, dist));
  col *= 1.0 - wear.g * 0.4 * (0.35 + 0.65 * wRoad) * step(0.05, hard + uGround.x);

  // 轍。2本ずつ、少し蛇行させる
  float lane = abs(abs(side - 3.1 + (mac.g - 0.5) * 1.6) - 0.82);
  float rut = (1.0 - smoothstep(0.1, 0.42, lane)) * wRoad * uGround.z;
  col *= 1.0 - 0.3 * rut * (0.5 + 0.5 * mac2.r);
  #endif
  // 白線。道の端と、中央の破線。擦れて所々消える
  if (hard > 0.01 && wRoad > 0.5) {
    float aa = max(0.02, fwidth(side));
    float worn = smoothstep(0.24, 0.5, mac2.g * 0.6 + dat.a * 0.35 + mac.r * 0.2);
    float cross4 = smoothstep(0.04, 0.12, abs(lay.b - 0.5) - 0.3);
    float line = 1.0 - smoothstep(0.07, 0.07 + aa, abs(side - 0.55));
    float run = lay.b > 0.5 ? gp.y : gp.x;
    float mid = 1.0 - smoothstep(0.08, 0.08 + aa, abs(side - 5.9));
    line = max(line, mid * step(fract(run / 7.0), 0.5)) * cross4;
    col = mix(col, vec3(0.5, 0.49, 0.45), line * worn * hard * 0.85);
    dat.b = mix(dat.b, 0.6, line * 0.5);
  }

  // 壁ぎわに溜まる汚れと落ち葉
  float edge = lay.a * (1.0 - outside);
  float filth = smoothstep(0.25, 0.75, edge + (mac2.g - 0.5) * 0.7);
  col = mix(col, uFilth * (0.4 + 1.3 * col), filth * 0.5);
  #ifdef G_DATA
    float litter = uGround.w * smoothstep(0.45, 0.85, edge * 0.9 + mac.g * 0.45 + (mac2.r - 0.5) * 0.4) * (1.0 - smoothstep(25.0, 45.0, dist));
    if (litter > 0.01) {
      float leaf = textureGrad(uWear, gp * 0.23, gDx * 0.23, gDy * 0.23).b;
      col = mix(col, uLeaf * (0.45 + leaf * 0.8), smoothstep(0.1, 0.35, leaf) * litter);
    }
  #endif

  float sky = gMap.g > 0.95 ? 1.0 : 0.0; // 屋根の下は濡れない
  #ifdef G_DATA
    float low = mac.r * 0.55 + (1.0 - dat.a) * 0.25 + mac2.g * 0.3 + rut * 0.16 + (1.0 - smoothstep(0.1, 1.1, abs(side - 0.1))) * 0.1 + joint * 0.14;
    // 道から離れた所の lay.b は、広い水たまりと田の深さ
    float basin = lay.b * step(side, -2.8);
    low += basin * 0.62 + step(0.55, basin) * 0.5;
    col = mix(col, vec3(0.05, 0.045, 0.03), smoothstep(0.55, 0.8, basin) * 0.7);
    float brim = 0.93 - uGround.x * (0.24 + 0.12 * uGround.x);
    // 遠くの水たまりは点の集まりに見えるので、薄くして湿った路面にまとめる
    float pool = smoothstep(brim - 0.02, brim + 0.17, low) * sky * step(0.1, uGround.x) * (1.0 - 0.45 * smoothstep(40.0, 110.0, dist));
    float damp = clamp((uGround.x * 0.6 + smoothstep(brim - 0.24, brim + 0.04, low) * 0.6) * sky, 0.0, 1.0);
    gWet = pool;
    gDamp = damp * uGround.x * (1.0 - pool);
    col *= (1.0 - 0.56 * damp) * (1.0 - 0.4 * pool);
    // 縁で粗さが中途半端になると、日差しを広く返して白い筋に見える
    gRough = mix(mix(clamp(dat.b, 0.45, 1.0), 0.3 + 0.22 * dat.b, damp * uGround.x), 0.06, smoothstep(0.36, 0.72, pool));
    float bump = (w.x * uBaseLook.w + w.y * uAltLook.w + w.z * uRoadLook.w) * (1.0 - smoothstep(20.0, 55.0, dist)) * (1.0 - pool);
    vec2 n = (dat.xy * 2.0 - 1.0) * bump;
    gNormal = normalize(vec3(n.x, 1.0, n.y));
  #else
    col *= 1.0 - 0.3 * uGround.x * sky;
  #endif
  diffuseColor.rgb = col;
}
`;

const FRAGMENT_NORMAL = /* glsl */ `
normal = normalize((viewMatrix * vec4(gNormal, 0.0)).xyz);
`;
// 環境光は共有の光で置き換え、空の画像は濡れて光る所だけで読む
const FRAGMENT_LIGHT = /* glsl */ `
#if defined( RE_IndirectDiffuse )
  irradiance = vec3(0.0);
  iblIrradiance = wAmbient(gNormal, gMap, vGPos.y) * PI;
#endif
#if defined( RE_IndirectSpecular )
{
  vec3 wEye = normalize(vGPos - cameraPosition);
  vec3 wRay = reflect(wEye, gNormal);
  wRay.y = abs(wRay.y);
  #if defined( G_DATA ) && defined( USE_ENVMAP )
  // 空の画像を読む重い道は、はっきり濡れた所だけ。縁は軽い映りで足りる
  if (gWet > 0.12) {
    // 映る先の地図を1回読み、建物の影と灯りの両方に使う
    vec3 there = texture2D(uStageMap, (vGPos.xz + wRay.xz * min(18.0, 3.4 / max(0.06, wRay.y))) * uStageXf.x + uStageXf.y).rgb;
    radiance = getIBLRadiance(geometryViewDir, normal, material.roughness) * uStageXf.w;
    radiance *= (0.18 + 0.82 * there.r) / (1.0 + dot(radiance, vec3(0.2126, 0.7152, 0.0722)));
    // 濡れた路面の灯りは、目から見て縦の筋に伸びる
    float ray = texture2D(uMacro, vec2(atan(wEye.x, wEye.z) * 1.9, 0.37 + 0.002 * length(vViewPosition))).b;
    radiance += uLampColor * there.b * (0.25 + 3.2 * ray) * (1.0 - material.roughness) * vec3(1.0, 0.78, 0.56);
  } else
  #endif
  {
    // 湿った路面は画像を読まず、空の色と近くの灯りだけをぼんやり映す
    // 目の高さから遠くを見ると、濡れた路面は空を強く返す。ここが暗いままだと広場が1枚の黒い板に見える
    float graze = 1.0 - clamp(-wEye.y, 0.0, 1.0);
    radiance = wReflect(wRay, 0.0, gMap) * (1.0 + gDamp * (1.1 + 3.4 * graze * graze * graze * graze)) + uLampColor * gMap.b * gDamp * 1.6 * vec3(1.0, 0.8, 0.6);
  }
}
#endif
`;

/** 目地の間隔(m)と、1枚ごとの色の差の強さ */
const SLAB: Partial<Record<SurfaceId, THREE.Vector2>> = {
  concrete: new THREE.Vector2(5, 1), concrete_worn: new THREE.Vector2(5, 1), asphalt: new THREE.Vector2(6, 0.85),
};

function slotTint(slot: SurfaceSlot, used: SurfaceId): THREE.Vector3 {
  const c = new THREE.Color(slot.tint);
  if (used === slot.surface) return new THREE.Vector3(c.r, c.g, c.b);
  const want = SURFACE_LOOKS[slot.surface].mean;
  const have = SURFACE_LOOKS[used].mean;
  return new THREE.Vector3((c.r * want[0]) / have[0], (c.g * want[1]) / have[1], (c.b * want[2]) / have[2]);
}

/** 平均色。照り返しの光に使う */
export function groundAlbedo(art: StageArt): [number, number, number] {
  const c = new THREE.Color(art.ground.tint);
  const mean = SURFACE_LOOKS[art.ground.surface].mean;
  return [c.r * mean[0], c.g * mean[1], c.b * mean[2]];
}

/** 舗装の染みと割れ */
export function wearSheet(renderer: THREE.WebGLRenderer): Sheet {
  const url = `${import.meta.env.BASE_URL}assets/world/tex/wear.webp`;
  return sharedSheet('wear', () => new THREE.ImageBitmapLoader().loadAsync(url), (texture) => {
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  });
}

export function groundMaterial(surfaces: SurfaceSet, own: Record<string, THREE.IUniform>): THREE.MeshStandardMaterial {
  const detailed = surfaces.data !== null;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  material.name = 'world:ground';
  material.customProgramCacheKey = () => `world-ground-${detailed}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      uSurfColor: surfaces.uniforms.uSurfColor, uSurfData: surfaces.uniforms.uSurfData, uMacro: surfaces.uniforms.uMacro,
    }, WORLD_LIGHT, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX}`);
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\n${detailed ? '#define G_DATA\n' : ''}${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', FRAGMENT_COLOR)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gRough;')
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
      .replace('#include <lights_fragment_maps>', FRAGMENT_LIGHT)
      // 水たまりの縁に映る日差しが、白い線になって目立つのを抑える
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        reflectedLight.directSpecular /= 1.0 + 1.6 * dot(reflectedLight.directSpecular, vec3(0.3333));`);
  };
  return material;
}

/** 道、建物の周り、空き地を塗り分けた、平らな地面 */
export function createGround(options: GroundOptions): Ground {
  const { renderer, art, layout, stageSize, seed, surfaces, stageMap } = options;
  const map = buildGroundMap(layout, stageMap.grid, stageSize, art, seed);
  const mapTexture = new THREE.DataTexture(map.data, map.size, map.size, THREE.RGBAFormat, THREE.UnsignedByteType);
  mapTexture.name = 'world:ground-map';
  mapTexture.minFilter = THREE.LinearFilter;
  mapTexture.magFilter = THREE.LinearFilter;
  mapTexture.needsUpdate = true;

  const detailed = surfaces.data !== null;
  const wear = detailed ? wearSheet(renderer) : null;

  const look = (slot: SurfaceSlot): { surface: SurfaceId; look: THREE.Vector4; tint: THREE.Vector3 } => {
    const used = resolveSurface(slot.surface, surfaces.ids);
    const own = SURFACE_LOOKS[used];
    return {
      surface: used,
      look: new THREE.Vector4(surfaces.layerOf(slot.surface), 1 / own.tile, 0, own.bump),
      tint: slotTint(slot, used),
    };
  };
  const base = look(art.ground);
  const alt = look(art.groundAlt);
  const road = look(art.road);
  const hardRoad = art.road.surface === 'asphalt' ? 1 : 0;
  const softRoad = SOFT.includes(art.road.surface) ? 1 : art.road.surface === 'asphalt' ? 0.45 : 0.15;
  const leafy = art.groundAlt.surface === 'grass' || art.style === 'japanese' || art.style === 'ruin' || art.style === 'alpine';
  const leafColor = art.style === 'alpine' ? '#8a5524' : art.style === 'japanese' ? '#6f5a2a' : '#5d4a2a';
  const foot = weatherOf(art);
  const snowy = art.ground.surface === 'snow';
  const own = {
    uWear: { value: wear?.texture ?? null },
    uGroundMap: { value: mapTexture },
    uBaseLook: { value: base.look },
    uAltLook: { value: alt.look },
    uRoadLook: { value: road.look },
    uBaseTint: { value: base.tint },
    uAltTint: { value: alt.tint },
    uRoadTint: { value: road.tint },
    uSlab: { value: SLAB[base.surface] ?? new THREE.Vector2(0, 0) },
    uGround: { value: new THREE.Vector4(snowy ? options.wet * 0.3 : options.wet, hardRoad, softRoad, snowy ? -1 : leafy ? 1 : 0) },
    uLeaf: { value: vec(leafColor) },
    uFilth: { value: vec(foot.foot) },
  };
  const material = groundMaterial(surfaces, own);
  const geometry = new THREE.PlaneGeometry(SPREAD, SPREAD, 24, 24);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'world:ground';
  mesh.receiveShadow = true;
  // 手前の物に隠れる所を塗らずに済むよう、不透明の最後に描く
  mesh.renderOrder = 1;
  const ready = wear ? wear.ready.catch(() => undefined) : Promise.resolve();
  const firm = (slot: SurfaceSlot): number => (SOFT.includes(slot.surface) ? 0 : 1);
  const [baseFirm, altFirm, roadFirm] = [firm(art.ground), firm(art.groundAlt), firm(art.road)];
  return {
    mesh,
    roads: map.roads,
    pools: map.pools,
    hardness(x, z): number {
      const at = (v: number): number => Math.max(0, Math.min(map.size - 1, Math.floor((v / stageMap.grid.span + 0.5) * map.size)));
      const o = (at(z) * map.size + at(x)) * 4;
      if (map.data[o]! > 127) return roadFirm;
      const alt = map.data[o + 1]! / 255;
      return baseFirm * (1 - alt) + altFirm * alt;
    },
    ready,
    dispose(): void {
      mesh.removeFromParent();
      geometry.dispose();
      material.dispose();
      mapTexture.dispose();
    },
  };
}

function vec(hex: string): THREE.Vector3 {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}
