import * as THREE from 'three';

/**
 * 銃の表面。1枚256pxの手続きの模様(素材なし)と、法線の変わり方(面取りの帯ほど大きい)から、
 * 金属の擦れた縁、樹脂のざらつき、木目、細かい傷を作る。撃ち続けた銃身の赤熱もここ。
 */
const SIZE = 256;
/** 模様1枚が覆う長さ(m) */
export const TILE_M = 0.07;

/** 撃ち続けた銃身の熱。uHeat は 0..1、uMuzzle は銃口の位置(銃の座標) */
export const BARREL_HEAT = {
  uHeat: { value: 0 },
  uMuzzle: { value: new THREE.Vector3(0, 0, -1) },
};

let texture: THREE.DataTexture | null = null;

/** r=粒 g=細い傷 b=樹脂の粒の高さ a=むら。上下左右がつながる */
export function gunTexture(): THREE.DataTexture {
  if (texture) return texture;
  let seed = 0x51f0aa3d;
  const rnd = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lattice = (cells: number): ((u: number, v: number) => number) => {
    const grid = Float32Array.from({ length: cells * cells }, rnd);
    return (u, v) => {
      const x = u * cells;
      const y = v * cells;
      const ix = Math.floor(x);
      const iy = Math.floor(y);
      const fx = x - ix;
      const fy = y - iy;
      const sx = fx * fx * (3 - 2 * fx);
      const sy = fy * fy * (3 - 2 * fy);
      const at = (i: number, j: number): number => grid[((j + cells) % cells) * cells + ((i + cells) % cells)]!;
      const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
      const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
      return a + (b - a) * sy;
    };
  };
  const n4 = lattice(4);
  const n9 = lattice(9);
  const n21 = lattice(21);
  const n64 = lattice(64);
  const scratch = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < 46; i += 1) {
    // 持ち運びで付く傷は、銃の前後に近い向きが多い
    const angle = (rnd() - 0.5) * (rnd() < 0.75 ? 0.5 : 2.6);
    const length = 12 + rnd() * rnd() * 130;
    const power = 0.25 + rnd() * 0.75;
    let x = rnd() * SIZE;
    let y = rnd() * SIZE;
    for (let s = 0; s < length; s += 0.5) {
      const edge = Math.min(1, s / 8, (length - s) / 8);
      const at = ((Math.floor(y) + SIZE * 4) % SIZE) * SIZE + ((Math.floor(x) + SIZE * 4) % SIZE);
      scratch[at] = Math.max(scratch[at]!, power * edge);
      x += Math.cos(angle) * 0.5;
      y += Math.sin(angle) * 0.5;
    }
  }
  // 樹脂の粒: 少しずらした格子に丸い山を置く
  const CELLS = 42;
  const jitter = Float32Array.from({ length: CELLS * CELLS * 3 }, rnd);
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const u = x / SIZE;
      const v = y / SIZE;
      const i = y * SIZE + x;
      const cu = u * CELLS;
      const cv = v * CELLS;
      let bump = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const gx = Math.floor(cu) + dx;
          const gy = Math.floor(cv) + dy;
          const k = (((gy + CELLS) % CELLS) * CELLS + ((gx + CELLS) % CELLS)) * 3;
          const d = Math.hypot(gx + 0.2 + jitter[k]! * 0.6 - cu, gy + 0.2 + jitter[k + 1]! * 0.6 - cv);
          bump = Math.max(bump, 1 - d / (0.42 + jitter[k + 2]! * 0.3));
        }
      }
      const blotch = n4(u, v) * 0.45 + n9(u, v) * 0.33 + n21(u, v) * 0.22;
      data[i * 4] = 255 * Math.min(1, Math.max(0, 0.5 + (rnd() - 0.5) * 0.5 + (n64(u, v) - 0.5) * 0.5));
      data[i * 4 + 1] = 255 * scratch[i]!;
      data[i * 4 + 2] = 255 * Math.sqrt(Math.max(0, bump));
      data[i * 4 + 3] = 255 * Math.min(1, Math.max(0, (blotch - 0.5) * 1.7 + 0.5));
    }
  }
  texture = new THREE.DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  texture.userData.shared = true;
  return texture;
}

const COMMON = /* glsl */ `
varying vec3 vGunP;
varying vec3 vGunN;
uniform sampler2D uGunTex;
uniform float uHeat;
uniform vec3 uMuzzle;
float gunHeight = 0.0;
float gunRough = 0.0;
float gunMetal = 0.0;
// 面の向きで、模様を貼る平面を選ぶ。勾配は選ぶ前の位置から取り、境目に筋が出ないようにする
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
  // 面取りの帯と細い丸棒は、短い距離で法線が大きく変わる。そこの塗りを剥がす
  float curve = length(fwidth(vGunN)) / max(length(fwidth(vGunP)), 1e-5);
  float edge = smoothstep(140.0, 420.0, curve);
  float rub = edge * smoothstep(0.3, 0.75, fine.a * 0.8 + fine.r * 0.3);
  // 青みの付いた元の色を、黒染めの鉄と黒い樹脂の色へ寄せる。迷彩の濃い青には触らない
  float chroma = diffuseColor.b - diffuseColor.r;
  float steel = smoothstep(0.0, 0.004, chroma) * (1.0 - smoothstep(0.15, 0.22, chroma));
  float luma = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
  diffuseColor.rgb = mix(diffuseColor.rgb, luma * vec3(1.1, 1.0, 0.88), steel * 0.9);
  #ifdef GUN_POLY
    float wood = smoothstep(0.028, 0.06, diffuseColor.r - diffuseColor.b * 1.7) * (1.0 - steel);
    vec3 resin = diffuseColor.rgb * (0.82 + 0.28 * fine.a) * (0.9 + 0.2 * fine.r);
    gunHeight = fine.b * 0.00013;
    gunRough = (fine.a - 0.5) * 0.18 - edge * 0.12;
    if (wood > 0.0) {
      vec4 grain = textureGrad(uGunTex, uv * vec2(0.09, 0.8), gx * vec2(0.09, 0.8), gy * vec2(0.09, 0.8));
      float ring = smoothstep(0.25, 0.8, grain.a);
      resin = mix(resin, diffuseColor.rgb * mix(0.55, 1.6, ring) * (0.86 + 0.28 * fine.r), wood);
      gunHeight = mix(gunHeight, (grain.a + fine.r * 0.2) * 0.00008, wood);
      gunRough = mix(gunRough, -0.3 + (1.0 - ring) * 0.16, wood);
    }
    diffuseColor.rgb = mix(resin, resin * 1.8 + 0.018, rub * 0.7);
  #else
    float scratch = fine.g * smoothstep(0.3, 0.7, fine.a);
    diffuseColor.rgb *= 0.8 + 0.36 * fine.a + 0.08 * (fine.r - 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.33, 0.315), clamp(rub * 0.85 + scratch * 0.25 + edge * 0.06, 0.0, 1.0));
    gunRough = (fine.a - 0.5) * 0.24 + (fine.r - 0.5) * 0.14 - rub * 0.12 - scratch * 0.08;
    gunMetal = rub * 0.3;
  #endif
}`;

const HEAT = /* glsl */ `
#ifndef GUN_POLY
{
  // 銃口に近く、銃身の芯に近い所ほど熱い
  float along = (vGunP.z - uMuzzle.z) / 0.3;
  float hot = uHeat * smoothstep(1.0, 0.05, along) * smoothstep(0.05, 0.022, length(vGunP.xy - uMuzzle.xy));
  totalEmissiveRadiance += vec3(0.85, 0.16, 0.025) * hot * hot * 0.75;
}
#endif`;

// 手元の銃が日なたで白く光ってにじむと、的が見えなくなる。明るい所だけ丸める
export const SOFTEN = /* glsl */ `
#ifndef GUN_SHOWCASE
{
  float peak = max(outgoingLight.r, max(outgoingLight.g, outgoingLight.b));
  if (peak > 0.55) outgoingLight *= (0.55 + 0.27 * (1.0 - exp((0.55 - peak) / 0.27))) / peak;
}
#endif`;

// 夜の面でも銃の形が読めるように、銃だけ映り込みの下限を持つ(上と左に柔らかい面光源がある想定)。
// 色に掛かる光なので、塗装が自分で光るのとは違い、面の向きと材質の差は残る。
// 空の青をそのまま受けると、黒い樹脂と黒染めの鋼が紺色に見えるので、色味だけを無彩へ寄せる
const FILL = /* glsl */ `
#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( RE_IndirectSpecular )
{
  const vec3 luma = vec3( 0.2126, 0.7152, 0.0722 );
  irradiance = mix( irradiance, vec3( dot( irradiance, luma ) ), 0.75 );
  iblIrradiance = mix( iblIrradiance, vec3( dot( iblIrradiance, luma ) ), 0.75 );
  radiance = mix( radiance, vec3( dot( radiance, luma ) ), 0.75 );
  vec3 gunR = reflect( -geometryViewDir, geometryNormal );
  float soft = 0.1 + 0.55 * smoothstep( -0.1, 0.9, gunR.y ) + 0.6 * smoothstep( 0.2, 0.95, -gunR.x );
  #ifdef GUN_SHOWCASE
    // 明かりを組んだロビーでは、下限を上げると面の明暗が消える
    soft *= 0.3;
  #endif
  radiance = max( radiance * 1.2, vec3( 0.682, 0.675, 0.665 ) * soft );
  iblIrradiance = max( iblIrradiance * 1.15, vec3( 0.474, 0.468, 0.461 ) * ( 0.45 + 0.55 * max( 0.0, geometryNormal.y ) ) );
}
#endif`;

export function applyGunFill(shader: { fragmentShader: string }): void {
  shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_maps>', FILL);
}

/** 共有の銃の材質へ、表面の描き方を足す */
export function applyGunSurface(material: THREE.MeshStandardMaterial, kind: 'metal' | 'poly'): void {
  const tex = { value: gunTexture() };
  if (kind === 'poly') material.defines = { ...material.defines, GUN_POLY: '' };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGunTex = tex;
    shader.uniforms.uHeat = BARREL_HEAT.uHeat;
    shader.uniforms.uMuzzle = BARREL_HEAT.uMuzzle;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGunP;\nvarying vec3 vGunN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGunP = position;\nvGunN = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${COMMON}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${SURFACE}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + gunRough, 0.3, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = clamp(metalnessFactor + gunMetal, 0.0, 1.0);')
      .replace('#include <normal_fragment_maps>', kind === 'poly' ? '#include <normal_fragment_maps>\nnormal = gunBump(-vViewPosition, normal, gunHeight);' : '#include <normal_fragment_maps>')
      .replace('#include <opaque_fragment>', `${SOFTEN}\n#include <opaque_fragment>`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${HEAT}`);
    applyGunFill(shader);
  };
  material.customProgramCacheKey = () => `gun-surface-${kind}`;
}
