import * as THREE from 'three';
import { applyGunFill, BARREL_HEAT, gunTexture, SOFTEN, TILE_M } from './gun-surface';

/**
 * 作り置きの銃(public/assets/aaa/guns)の表面。金属、樹脂、木、刻印を点の値で描き分けるので、
 * 材質は全挺で1つ、描画は動く部品ごとに1回で済む。
 *   _base = 色(平方根で詰めてある) + 遠い遮り
 *   _surf = 粗さ、金属、(種類x2+面取り)/16、近い遮り(汚れの溜まる所)
 * 種類の番号は tools/blender/gun_kit/core.py と同じ並び。
 */
export const GUN_GLOW = { value: 1 };

const VERTEX = /* glsl */ `
attribute vec4 _base;
attribute vec4 _surf;
varying vec4 vBase;
varying vec4 vSurf;
varying vec3 vGunP;
varying vec3 vGunN;
`;

const COMMON = /* glsl */ `
varying vec4 vBase;
varying vec4 vSurf;
varying vec3 vGunP;
varying vec3 vGunN;
uniform sampler2D uGunTex;
uniform float uHeat;
uniform vec3 uMuzzle;
uniform float uGunGlow;
float gunHeight = 0.0;
float gunRough = 0.5;
float gunMetal = 0.0;
float gunGlow = 0.0;
float gunPaint = 0.0;
float gunShade = 1.0;
float gunEdge = 0.0;
vec2 gunPlane(vec3 p, vec3 n) {
  return n.z > n.x && n.z > n.y ? p.xy : n.x > n.y ? p.zy : p.zx;
}
vec3 gunBump(vec3 surfPos, vec3 surfNormal, float height) {
  vec3 sx = dFdx(surfPos);
  vec3 sy = dFdy(surfPos);
  vec3 r1 = cross(sy, surfNormal);
  vec3 r2 = cross(surfNormal, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dFdx(height) * r1 + dFdy(height) * r2);
  return normalize(abs(det) * surfNormal - grad);
}
`;

const SURFACE = /* glsl */ `
{
  vec3 an = abs(vGunN);
  vec3 dx = dFdx(vGunP);
  vec3 dy = dFdy(vGunP);
  vec2 uv = gunPlane(vGunP, an) * ${(1 / TILE_M).toFixed(3)};
  vec2 gx = gunPlane(dx, an) * ${(1 / TILE_M).toFixed(3)};
  vec2 gy = gunPlane(dy, an) * ${(1 / TILE_M).toFixed(3)};
  vec4 fine = textureGrad(uGunTex, uv, gx, gy);
  float code = floor(vSurf.b * 16.0 + 0.5);
  float kind = floor(code * 0.5);
  float edge = code - kind * 2.0;
  float isPoly = float(kind == 1.0);
  float isWood = float(kind == 2.0);
  float isFlat = float(kind > 3.5);
  float isMetal = (1.0 - isPoly) * (1.0 - isWood) * (1.0 - isFlat);
  gunPaint = float(kind < 2.5);
  float ao = vBase.a;
  // 面取りの帯の塗りを、むらを付けて剥がす
  vec4 broad = textureGrad(uGunTex, uv * 0.31 + 0.37, gx * 0.31, gy * 0.31);
  float rub = edge * smoothstep(0.30, 0.72, broad.a * 0.75 + fine.a * 0.35) * smoothstep(0.35, 0.8, ao);
  float grime = smoothstep(0.96, 0.5, vSurf.a) * (0.45 + 0.7 * fine.a);
  vec3 tint = vBase.rgb * vBase.rgb;
  float scratch = fine.g * smoothstep(0.35, 0.75, fine.a);

  vec3 metal = tint * (0.84 + 0.32 * fine.a + 0.08 * (fine.r - 0.5));
  vec3 bare = mix(vec3(0.42, 0.41, 0.39), tint * 2.0, 0.4);
  metal = mix(metal, bare, clamp(rub * 0.8 + edge * 0.30 + scratch * 0.18, 0.0, 1.0));
  vec3 resin = tint * (0.90 + 0.17 * fine.a) * (0.95 + 0.10 * fine.r);
  resin = mix(resin, resin * 1.7 + vec3(0.018, 0.017, 0.015), clamp(rub * 0.6 + edge * 0.28, 0.0, 1.0));
  vec4 grain = textureGrad(uGunTex, uv * vec2(0.09, 0.8), gx * vec2(0.09, 0.8), gy * vec2(0.09, 0.8));
  float ring = smoothstep(0.25, 0.8, grain.a);
  vec3 timber = tint * mix(0.48, 1.45, ring) * (0.86 + 0.28 * fine.r);
  timber = mix(timber, timber * 1.5 + 0.01, rub * 0.5);

  vec3 c = metal * isMetal + resin * isPoly + timber * isWood + tint * isFlat;
  c = mix(c, c * 0.34 + vec3(0.0045, 0.004, 0.0032), grime * 0.85 * (1.0 - isFlat));
  diffuseColor.rgb = c;
  gunShade = (0.62 + 0.38 * ao) * (1.0 - 0.45 * grime) * (1.0 + 0.5 * rub);
  gunHeight = (fine.b * 0.00005 * isPoly + (grain.a + fine.r * 0.2) * 0.00008 * isWood);
  gunRough = vSurf.r + isMetal * ((fine.a - 0.5) * 0.22 + (fine.r - 0.5) * 0.12 - rub * 0.12 - scratch * 0.08)
    + isPoly * ((fine.a - 0.5) * 0.16 - edge * 0.10) + isWood * (0.16 * (1.0 - ring) - 0.08) + grime * 0.22;
  gunMetal = clamp(vSurf.g + isMetal * rub * 0.25 - grime * 0.35, 0.0, 1.0);
  gunGlow = float(kind == 5.0);
  gunEdge = edge;
}`;

const LIGHT = /* glsl */ `
#include <aomap_fragment>
{
  float ao = vBase.a;
  float shut = clamp(pow(dot(geometryNormal, geometryViewDir) + ao, exp2(-16.0 * material.roughness - 1.0)) - 1.0 + ao, 0.0, 1.0);
  reflectedLight.indirectDiffuse *= ao;
  reflectedLight.indirectSpecular *= shut;
  reflectedLight.directDiffuse *= 0.55 + 0.45 * ao;
  reflectedLight.directSpecular *= smoothstep(0.1, 0.75, ao);
}`;

const HEAT = /* glsl */ `
#include <emissivemap_fragment>
{
  float along = (vGunP.z - uMuzzle.z) / 0.3;
  float hot = uHeat * step(0.3, gunMetal) * smoothstep(1.0, 0.05, along) * smoothstep(0.05, 0.022, length(vGunP.xy - uMuzzle.xy));
  totalEmissiveRadiance += vec3(0.85, 0.16, 0.025) * hot * hot * 0.75;
  totalEmissiveRadiance += vBase.rgb * vBase.rgb * gunGlow * 0.3 * uGunGlow;
}`;

interface Shader { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string }

/** camo なら、色と質感の一部だけを迷彩に譲る(研磨した部品と刻印は元のまま残す) */
export function applyBakedSurface(shader: Shader, camo: boolean): void {
  shader.uniforms.uGunTex = { value: gunTexture() };
  shader.uniforms.uHeat = BARREL_HEAT.uHeat;
  shader.uniforms.uMuzzle = BARREL_HEAT.uMuzzle;
  shader.uniforms.uGunGlow = GUN_GLOW;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\n${VERTEX}`)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGunP = position;\nvGunN = normal;\nvBase = _base;\nvSurf = _surf;');
  let f = shader.fragmentShader.replace('#include <common>', `#include <common>\n${COMMON}`);
  f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE}${f.includes('camoEdge') ? '\ncamoEdge = gunEdge;' : ''}`);
  if (camo) {
    f = f
      .replace('float camoShade = clamp(camoLum * 3.6, 0.35, 1.3);', 'float camoShade = 0.42 * gunShade;\n#ifdef GUN_SHOWCASE\n  camoShade *= 1.5;\n#endif\n  vec3 gunKeep = diffuseColor.rgb;')
      .replace('diffuseColor.rgb = camoCol * camoShade;', `diffuseColor.rgb = mix(gunKeep, camoCol * camoShade, gunPaint);${f.includes('camoStudMask') ? '\n  // 石はレンズや研磨した部品には付けない\n  camoPaint = gunPaint;\n  camoStudMask *= gunPaint;\n  camoGlint *= gunPaint;' : ''}`)
      .replace('totalEmissiveRadiance *= camoEmissiveMul;', 'totalEmissiveRadiance *= camoEmissiveMul * gunPaint * (0.4 + 0.6 * vBase.a);')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(clamp(gunRough, 0.16, 1.0), clamp(roughnessFactor + (gunRough - vSurf.r) * 0.7, 0.05, 1.0), gunPaint);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(gunMetal, metalnessFactor, gunPaint);');
  } else {
    f = f
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(gunRough, 0.16, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = gunMetal;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = gunBump(-vViewPosition, normal, gunHeight);');
  }
  f = f
    .replace('#include <emissivemap_fragment>', HEAT)
    .replace('#include <aomap_fragment>', LIGHT)
    .replace('#include <opaque_fragment>', `${SOFTEN}\n#include <opaque_fragment>`);
  shader.fragmentShader = f;
  applyGunFill(shader);
  // 手前を向いた面が真っ黒に沈まないよう、下限を少し上げる
  shader.fragmentShader = shader.fragmentShader
    .replace('float soft = 0.1 +', 'float soft = 0.38 +')
    // 黒染めの鋼は色が暗いぶん、つや消しの樹脂と見分けが付かないので、映り込みだけを強める
    .replace('iblIrradiance = max(', 'radiance *= 1.0 + 0.9 * metalnessFactor * smoothstep( 0.3, 0.08, dot( diffuseColor.rgb, luma ) );\n  iblIrradiance = max(');
}

/** 複製しても(ロビーや兵装の見本)表面の描き分けが残るよう、クラスにしてある */
export class BakedGunMaterial extends THREE.MeshStandardMaterial {
  constructor() {
    super({ metalness: 1, roughness: 1, envMapIntensity: 0.3 });
    this.onBeforeCompile = (shader) => applyBakedSurface(shader, false);
    this.customProgramCacheKey = () => 'gun-baked';
  }
}

/** 作り置きの銃と同じ並びの頂点。準備中に、同じプログラムと描き方を作らせるための見本 */
export function bakedSampleGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(12), 4, true));
  for (const name of ['_base', '_surf']) g.setAttribute(name, new THREE.BufferAttribute(new Uint8Array(12), 4, true));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array([0, 1, 2]), 1));
  return g;
}
