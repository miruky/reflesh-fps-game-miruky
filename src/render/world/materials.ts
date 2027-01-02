import * as THREE from 'three';
import type { GraphicsQuality } from '../../core/settings';
import { SURFACE_IDS, type StageArt, type WorldMaterials } from './contract';
import { THIN_BAR, THIN_SOFT, THIN_STEPS } from './architecture-mesh';
import { cutoutSheet } from './cutout';
import { parkSurfaces, takeSurfaces, type SurfaceSet } from './surface-set';
import { leanVaryings, useFastLight, WORLD_LIGHT, WORLD_LIGHT_GLSL } from './world-light';

export interface WorldMaterialOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly tier: GraphicsQuality;
  readonly art: StageArt;
  /** 床の濡れ具合 0..1。壁と上向きの面にも効く */
  readonly wetness?: number;
  /** 灯りの強さ。昼の面では、外の明るさに負けて窓の灯りが目立たない */
  readonly lamp?: number;
}

export interface WorldMaterialKit extends WorldMaterials {
  readonly surfaces: SurfaceSet;
  /** 画像がGPUに載るまで待つ。試合を見せる前に待つこと */
  readonly ready: Promise<void>;
}

/** 上向きの面に積もる物(雪、砂、苔)と、壁の足元の汚れ */
export interface SurfaceWeather {
  readonly top: string;
  readonly topAmount: number;
  readonly foot: string;
  readonly footAmount: number;
  /** 雨だれの濃さ */
  readonly streak: number;
}

export function weatherOf(art: StageArt): SurfaceWeather {
  const ground = art.ground.surface;
  if (ground === 'snow' || art.groundAlt.surface === 'snow') {
    return { top: '#dfe6ee', topAmount: 0.85, foot: '#cdd6e0', footAmount: 0.55, streak: 0.55 };
  }
  switch (art.style) {
    case 'desert':
      return { top: '#b99a70', topAmount: 0.35, foot: '#a98960', footAmount: 0.6, streak: 0.3 };
    case 'japanese':
      return { top: '#4a5230', topAmount: 0.32, foot: '#3d3a2a', footAmount: 0.6, streak: 0.7 };
    case 'ruin':
      return { top: '#47502f', topAmount: 0.36, foot: '#38352a', footAmount: 0.7, streak: 1 };
    case 'infernal':
      return { top: '#3a3330', topAmount: 0.35, foot: '#2a2320', footAmount: 0.75, streak: 0.9 };
    case 'alpine':
    case 'european':
      return { top: '#4b4f3a', topAmount: 0.22, foot: '#3a372e', footAmount: 0.55, streak: 0.8 };
    default:
      return { top: '#6b675c', topAmount: 0.2, foot: '#3f3a32', footAmount: 0.55, streak: 0.9 };
  }
}

/** 画像が無くても、試合と同じシェーダーになる見本。surfaces は data の有無だけを見る */
export function sampleWorldMaterials(surfaces: SurfaceSet, art: StageArt): THREE.MeshStandardMaterial[] {
  return [opaqueMaterial(surfaces, art, 0, false), cutoutMaterial(new THREE.Texture()), windowMaterial(art, 1)];
}

/** 棒の太さがこれを切ったら描かない(画素) */
const BAR_GONE = 0.3;

const VERTEX_PARS = /* glsl */ `
#ifdef USE_INSTANCING
  attribute float instanceSurf;
  #define W_SURF instanceSurf
#else
  attribute float surf;
  attribute vec4 thin;
  uniform float uPixel;
  #define W_SURF surf
#endif
varying vec3 vWUvId;    // 面のuv(1m=1)、質感の番号
varying vec3 vWAt;      // ワールドの位置
varying vec3 vWNor;
`;

// 面の向きは頂点で決める。1画素ごとに微分から求めるより軽く、面の境でちらつかない。
// 渡す値は少なくする。ステージは三角形が多く、渡す値の数が効く
const VERTEX_MAIN = /* glsl */ `
{
  vec4 wPos = vec4(transformed, 1.0);
  vec3 wNor = objectNormal;
  vec2 wUvM = uv;
  #ifdef USE_INSTANCING
    vec3 wScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
    vec3 wAxis = abs(objectNormal);
    // 1m の形を引き伸ばして置いても、模様の大きさが変わらないようにする
    wUvM *= wAxis.y > 0.707 ? wScale.xz : wAxis.x > wAxis.z ? wScale.zy : wScale.xy;
    wNor = mat3(instanceMatrix) * (objectNormal / max(wScale * wScale, vec3(1e-6)));
    wPos = instanceMatrix * wPos;
    wUvM += fract(instanceMatrix[3].xz * 0.137) * 8.0;
  #endif
  wPos = modelMatrix * wPos;
  wNor = normalize(mat3(modelMatrix) * wNor);
  vWUvId = vec3(wUvM, W_SURF);
  vWAt = wPos.xyz;
  vWNor = wNor;
}
`;

// 1画素より細い面は点線になってちらつく。角の落としは元の角へ戻し、棒は1画素の太さを保ち、さらに細ければ消す
const VERTEX_THIN = /* glsl */ `
#ifndef USE_INSTANCING
{
  float wide = thin.w > 0.0 ? thin.w * ${THIN_SOFT} : -thin.w * ${THIN_BAR};
  float px = wide / (uPixel * distance(cameraPosition, (modelMatrix * vec4(transformed, 1.0)).xyz));
  float flat01 = thin.w > 0.0 ? 1.0 - smoothstep(0.88, 1.0, px) : 1.0 - max(1.0, 1.05 / px) * step(${BAR_GONE}, px);
  transformed += thin.xyz * (wide / ${THIN_STEPS.toFixed(1)}) * flat01;
}
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
uniform highp sampler2DArray uSurfColor;
#ifdef W_DATA
uniform highp sampler2DArray uSurfData;
#endif
uniform sampler2D uMacro;
uniform vec4 uTop;
uniform vec4 uFoot;
uniform vec3 uWeather; // 濡れ、雨だれ、むらの強さ
uniform vec4 uSurfA[W_COUNT];
uniform vec4 uSurfB[W_COUNT];
uniform float uSurfGrime[W_COUNT];
varying vec3 vWUvId;
varying vec3 vWAt;
varying vec3 vWNor;
#define vNormal ((viewMatrix * vec4(vWNor, 0.0)).xyz)
// 質感の性質は三角形の中で変わらない。頂点から渡さず、番号から引く
vec3 wUv;      // 質感のuv、上向き度
vec4 wLook;    // 層、金属、粗さの補正、凹凸
vec4 wTint;    // 代用した時の色合わせ、汚れの付きやすさ
vec3 wMacro;   // 面に沿った距離(大きなむら用)、ワールドの高さ
${WORLD_LIGHT_GLSL}
vec4 wMap = vec4(1.0);
vec4 wData = vec4(0.5, 0.5, 0.8, 0.5);
float wNear = 0.0;
float wWet = 0.0;
#ifdef W_DATA
mat3 wFrame(vec3 eye, vec3 n, vec2 uv) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(uv), st1 = dFdy(uv);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 t = q1p * st0.x + q0p * st1.x;
  vec3 b = q1p * st0.y + q0p * st1.y;
  float det = max(dot(t, t), dot(b, b));
  float s = det == 0.0 ? 0.0 : inversesqrt(det);
  return mat3(t * s, b * s, n);
}
#endif
`;

const FRAGMENT_COLOR = /* glsl */ `
{
  int wId = int(vWUvId.z + 0.5);
  vec4 wA = uSurfA[wId];
  vec4 wB = uSurfB[wId];
  wUv = vec3(vWUvId.xy * wA.y, vWNor.y);
  wLook = vec4(wA.x, wA.z, wA.w, wB.w);
  wTint = vec4(wB.rgb, uSurfGrime[wId]);
  wMacro = vec3(abs(vWNor.y) > 0.7 ? vWAt.xz : vec2(dot(vWAt.xz, vec2(vWNor.z, -vWNor.x)), vWAt.y), vWAt.y);
  vec3 wUvw = vec3(wUv.xy, floor(wLook.x + 0.5));
  vec3 wCol = texture(uSurfColor, wUvw).rgb * wTint.rgb;
  // 壁は、1m 手前の地面の値を使う。壁の中の値を読むと裏の部屋の暗さが出る
  wMap = texture2D(uStageMap, (vWAt.xz + vWNor.xz * 1.3) * uStageXf.x + uStageXf.y);
  float wInside = smoothstep(0.4, -0.5, vWAt.y - wMap.g * 40.0);
  #ifdef W_DATA
    wData = texture(uSurfData, wUvw);
  #endif
  vec3 wMac = texture2D(uMacro, wMacro.xy * 0.031).rgb;
  float wWall = 1.0 - smoothstep(0.35, 0.7, abs(wUv.z));
  // 大きな周期の明るさと色のむら。同じ模様の繰り返しを目立たなくする
  wCol *= mix(vec3(1.0), mix(vec3(0.74, 0.735, 0.72), vec3(1.24, 1.235, 1.22), wMac.r), uWeather.z);
  wCol *= mix(vec3(1.045, 1.0, 0.945), vec3(0.955, 1.0, 1.05), wMac.g);
  #ifdef W_DATA
  if (wWall * wTint.w > 0.01) {
    float wStreak = texture2D(uMacro, vec2(wMacro.x * 0.113, wMacro.y * 0.047)).b;
    wCol *= 1.0 - wStreak * (0.35 + 0.65 * wMac.g) * 0.5 * uWeather.y * wWall * wTint.w;
  }
  #endif
  // 壁は下ほど周りに遮られて暗い。窪みも暗くして、石や板の凹凸を近くで読めるようにする
  wCol *= mix(1.0, 0.86 + 0.19 * smoothstep(0.0, 15.0, wMacro.z), wWall);
  #ifdef W_DATA
    wCol *= 0.84 + 0.32 * wData.a;
  #endif
  float wFoot = wWall * (1.0 - smoothstep(0.05, 0.5 + wMac.g * 1.5, wMacro.z)) * uFoot.a;
  wCol = mix(wCol, uFoot.rgb * (0.55 + wCol * 1.2), wFoot * (0.45 + 0.55 * wMac.r));
  // 上向きの面に積もる物は、凹んだ所から先に溜まる
  float wTop = smoothstep(0.55, 0.85, wUv.z) * uTop.a * (1.0 - wInside);
  wTop *= smoothstep(1.0 - uTop.a, 1.25 - uTop.a * 0.55, wMac.g * 0.75 + (1.0 - wData.a) * 0.35);
  wCol = mix(wCol, uTop.rgb, wTop);
  wWet = uWeather.x * mix(0.35, 1.0, smoothstep(0.5, 0.9, wUv.z)) * (1.0 - wInside);
  wCol *= 1.0 - 0.28 * wWet;
  // 塗装の黒い箱も埃をかぶるので、真っ黒にはしない
  diffuseColor.rgb = diffuseColor.rgb * wCol + 0.012;
  // 白い塗装は日なたで白飛びするので、明るい所だけ抑える
  diffuseColor.rgb /= 1.0 + 0.7 * max(0.0, dot(diffuseColor.rgb, vec3(0.3333)) - 0.34);
}
`;

const FRAGMENT_ROUGH = /* glsl */ `
#ifdef W_DATA
  roughnessFactor = clamp(wData.b + wLook.z, 0.16, 1.0);
#else
  roughnessFactor = 0.85;
#endif
roughnessFactor *= 1.0 - 0.42 * wWet;
`;
const FRAGMENT_METAL = /* glsl */ `metalnessFactor = wLook.y;`;
const FRAGMENT_NORMAL = /* glsl */ `
#ifdef W_DATA
{
  // 遠くの凹凸は画素より細かく、ちらつくだけなので消す
  wNear = wLook.w * (1.0 - smoothstep(24.0, 60.0, vViewPosition.z));
  if (wNear > 0.01) {
    vec2 wN = (wData.xy * 2.0 - 1.0) * wNear;
    normal = normalize(wFrame(-vViewPosition, normal, wUv.xy) * vec3(wN, sqrt(max(0.05, 1.0 - dot(wN, wN)))));
  }
}
#endif
`;

// 環境光は、面の向きとステージの地図から求める。空の画像を4回読む元の計算より軽く、軒下や室内が暗くなる
const FRAGMENT_LIGHT = /* glsl */ `
{
  vec3 wN = (vec4(normal, 0.0) * viewMatrix).xyz;
  #if defined( RE_IndirectDiffuse )
    irradiance = vec3(0.0);
    iblIrradiance = wAmbient(wN, wMap, vWAt.y + vWNor.y * 0.4) * (0.8 + 0.25 * wData.a) * PI;
  #endif
  #if defined( RE_IndirectSpecular )
    radiance = wReflect(reflect(normalize(vWAt - cameraPosition), wN), vWAt.y, wMap);
  #endif
}
`;

function opaqueMaterial(
  surfaces: SurfaceSet, art: StageArt, wetness: number, instanced: boolean,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true });
  material.name = instanced ? 'world:opaque-instanced' : 'world:opaque';
  const weather = weatherOf(art);
  const withAmount = (hex: string, amount: number): THREE.Vector4 => {
    const c = new THREE.Color(hex);
    return new THREE.Vector4(c.r, c.g, c.b, amount);
  };
  const own = {
    uTop: { value: withAmount(weather.top, weather.topAmount) },
    uFoot: { value: withAmount(weather.foot, weather.footAmount) },
    uWeather: { value: new THREE.Vector3(wetness, weather.streak, 1) },
  };
  const data = surfaces.data !== null;
  const defines = `#define W_COUNT ${SURFACE_IDS.length}\n${data ? '#define W_DATA\n' : ''}`;
  material.customProgramCacheKey = () => `world-opaque-${data}`;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, surfaces.uniforms, WORLD_LIGHT, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${defines}${VERTEX_PARS}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VERTEX_THIN}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`)
      .replace('#include <normal_pars_vertex>', '')
      .replace('#include <normal_vertex>', '');
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\n${defines}${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${FRAGMENT_ROUGH}`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>\n${FRAGMENT_METAL}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FRAGMENT_NORMAL}`)
      .replace('#include <normal_pars_fragment>', '')
      .replace('#include <lights_fragment_maps>', FRAGMENT_LIGHT);
    leanVaryings(shader, 'vWAt');
  };
  return material;
}

const WINDOW_VERTEX_PARS = /* glsl */ `
varying vec3 vWinPos; // 壁に沿った横、高さ、面の向きの番号
varying vec3 vWinDir; // 目から窓へ向かう線(横、上、奥)
`;
const WINDOW_VERTEX = /* glsl */ `
{
  vec3 wNor = objectNormal;
  vec4 wPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wNor = mat3(instanceMatrix) * wNor;
    wPos = instanceMatrix * wPos;
  #endif
  wPos = modelMatrix * wPos;
  wNor = normalize(mat3(modelMatrix) * wNor);
  vec3 wT = normalize(vec3(wNor.z, 0.0, -wNor.x) + vec3(1e-5, 0.0, 0.0));
  vec3 wEye = wPos.xyz - cameraPosition;
  vWinPos = vec3(dot(wPos.xyz, wT), wPos.y, dot(wPos.xyz, wNor));
  vWinDir = vec3(dot(wEye, wT), wEye.y, -dot(wEye, wNor));
}
`;
const WINDOW_FRAGMENT_PARS = /* glsl */ `
uniform vec4 uGlow; // 灯りの色、灯っている割合
varying vec3 vWinPos;
varying vec3 vWinDir;
float wPane = 1.0;
vec3 wHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}
// 窓の奥に、箱の部屋があるように見せる。板1枚で済み、重ね塗りもしない
vec3 wRoom() {
  const vec3 size = vec3(3.1, 2.8, 3.6);
  vec2 cell = floor(vWinPos.xy / size.xy);
  vec2 at = vWinPos.xy - cell * size.xy;
  vec3 h = wHash(cell + floor(vWinPos.z * 0.5) * 17.0);
  wPane = 0.3 + 0.7 * h.y;
  vec3 d = vec3(vWinDir.xy, max(vWinDir.z, 1e-3));
  vec3 t = vec3((d.x > 0.0 ? size.x - at.x : -at.x) / (abs(d.x) < 1e-4 ? 1e-4 : d.x),
                (d.y > 0.0 ? size.y - at.y : -at.y) / (abs(d.y) < 1e-4 ? 1e-4 : d.y), size.z / d.z);
  float near = min(t.x, min(t.y, t.z));
  vec3 p = vec3(at, 0.0) + d * near;
  float lit = step(h.x, uGlow.a);
  // 奥の壁、横の壁、床、天井の順に明るさを変える
  float face = near == t.z ? 0.85 : near == t.x ? 0.6 : d.y > 0.0 ? 1.0 : 0.35;
  vec2 lamp = p.xz - vec2(size.x * 0.5, size.z * 0.45);
  float fall = 1.0 / (1.0 + 0.35 * dot(lamp, lamp) + 0.5 * (size.y - p.y) * (size.y - p.y));
  vec3 wall = mix(vec3(0.62, 0.56, 0.48), vec3(0.4, 0.44, 0.46), h.y);
  // 家具の影
  float shelf = near == t.z ? step(p.y, 0.8 + 0.9 * step(0.5, fract(p.x * 0.9 + h.z * 7.0))) : 0.0;
  wall *= 1.0 - 0.55 * shelf;
  vec3 room = wall * face * (lit * uGlow.rgb * (0.55 + 1.5 * fall) * (0.6 + 0.5 * h.z) + vec3(0.012, 0.015, 0.019));
  // 半分閉じたカーテン
  float drape = step(0.55, h.z) * step(abs(at.x - size.x * 0.5), size.x * 0.5 * (0.25 + 0.75 * h.y));
  float fold = 0.75 + 0.25 * sin(at.x * 26.0);
  room = mix(room, (lit * uGlow.rgb * 0.42 + 0.01) * fold * vec3(0.8, 0.72, 0.6), drape * 0.85);
  return min(room, vec3(0.82));
}
`;

function windowMaterial(art: StageArt, lamp: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.08, metalness: 0 });
  material.name = 'world:window';
  const glow = new THREE.Color(art.windowGlow).multiplyScalar(Math.min(1, 0.16 + lamp * 0.84));
  const uGlow = { value: new THREE.Vector4(glow.r, glow.g, glow.b, art.litWindows * Math.min(1, 0.45 + lamp)) };
  material.customProgramCacheKey = () => 'world-window';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGlow = uGlow;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${WINDOW_VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${WINDOW_VERTEX}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${WINDOW_FRAGMENT_PARS}`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = wRoom();')
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.diffuseColor = vec3(0.012);\nmaterial.specularColor = vec3(0.12);',
      )
      // 曇り空をそのまま返すと、窓が白い紙に見える。1部屋ごとに映りの強さも変える
      .replace('#include <lights_fragment_maps>', '#include <lights_fragment_maps>\nradiance *= wPane / (1.0 + 0.7 * dot(radiance, vec3(0.2126, 0.7152, 0.0722)));')
      // 窓に映る太陽は一点に集まり、ブルームで建物ごと白く飛ぶ
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.5));');
  };
  return material;
}

function cutoutMaterial(texture: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.78,
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    vertexColors: true,
  });
  material.name = 'world:cutout';
  material.customProgramCacheKey = () => 'world-cutout';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, WORLD_LIGHT);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 wLeafPos;')
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        vec4 wLeafAt = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          wLeafAt = instanceMatrix * wLeafAt;
        #endif
        wLeafPos = (modelMatrix * wLeafAt).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 wLeafPos;\n${WORLD_LIGHT_GLSL}`)
      // 壁や地面と同じ空の明るさと灯りを受ける
      .replace('#include <lights_fragment_maps>', /* glsl */ `{
          vec3 wLeafN = inverseTransformDirection(normal, viewMatrix);
          // 壁を這うつたが壁の中の暗さを読まないよう、壁と同じだけ手前の値を使う
          vec2 wOut = wLeafN.xz * (1.3 / max(0.2, length(wLeafN.xz)));
          vec4 wMap = texture2D(uStageMap, (wLeafPos.xz + wOut) * uStageXf.x + uStageXf.y);
          #if defined( RE_IndirectDiffuse )
            irradiance = vec3(0.0);
            iblIrradiance = wAmbient(wLeafN, wMap, wLeafPos.y) * PI;
          #endif
          #if defined( RE_IndirectSpecular )
            radiance = vec3(0.0);
          #endif
        }`)
      // 法線が上を向いた葉を横から見ると、すれすれの角度の照り返しで白く飛ぶ
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = vec3(0.02);\nmaterial.specularF90 = 0.0;')
      // 法線は茂みの丸みの向き。裏から見た板でも裏返さない
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;')
      .replace(
        '#include <map_fragment>',
        /* glsl */ `#include <map_fragment>
        {
          // 縮小した画像では葉が痩せて消えるので、その分だけ不透明に戻す
          vec2 wTexel = vMapUv * vec2(2048.0, 1024.0);
          vec2 wDx = dFdx(wTexel), wDy = dFdy(wTexel);
          float wLod = max(0.0, 0.5 * log2(max(dot(wDx, wDx), dot(wDy, wDy))));
          diffuseColor.a *= 1.0 + wLod * 0.28;
        }`,
      )
      // 葉は光を通すので、裏から照らされた面も明るくする
      .replace(
        '#include <lights_fragment_end>',
        /* glsl */ `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * RECIPROCAL_PI
            * max(0.0, -dot(geometryNormal, directionalLights[0].direction)) * vec3(0.5, 0.62, 0.3);
        #endif`,
      );
  };
  return material;
}

/**
 * ステージの材質一式。材質の種類は、不透明、抜き、窓の3つだけにする。
 * 頂点の属性は contract.ts。窓は uv を使わず、ワールド座標から部屋の並びを決める。
 */
export function createWorldMaterials(options: WorldMaterialOptions): WorldMaterialKit {
  const { renderer, tier, art } = options;
  const wetness = options.wetness ?? 0;
  const surfaces = takeSurfaces(renderer, tier, art);
  const leaf = cutoutSheet(renderer);
  const opaque = opaqueMaterial(surfaces, art, wetness, false);
  const opaqueInstanced = opaqueMaterial(surfaces, art, wetness, true);
  const cutout = cutoutMaterial(leaf.texture);
  const cutoutInstanced = cutoutMaterial(leaf.texture);
  cutoutInstanced.name = 'world:cutout-instanced';
  const window = windowMaterial(art, options.lamp ?? 1);
  return {
    opaque,
    opaqueInstanced,
    cutout,
    cutoutInstanced,
    window,
    surfaces,
    ready: Promise.all([surfaces.ready, leaf.ready.catch(() => console.warn('葉の画像を読めなかった'))]).then(() => undefined),
    dispose(): void {
      for (const material of [opaque, opaqueInstanced, cutout, cutoutInstanced, window]) material.dispose();
      parkSurfaces(surfaces);
    },
  };
}
