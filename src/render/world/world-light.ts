import * as THREE from 'three';
import { SKY_IMAGES } from './sky-table';
import type { StageLight } from './stage-light';

type Rgb = readonly [number, number, number];

/** three の uniforms の複製を通り抜けて、全材質で同じ値を共有するための素の入れ物 */
interface Shared4 { x: number; y: number; z: number; w: number }
interface Shared3 { x: number; y: number; z: number }

/** 霧の共有値。太陽の側の色の比(rgb)と、もやの濃さ、もやの薄れ方、太陽の向き */
const fogShared = {
  fogSun: { value: { x: 1, y: 1, z: 1 } as Shared3 },
  fogAway: { value: { x: 1, y: 1, z: 1 } as Shared3 },
  fogMist: { value: { x: 0, y: 0.3, z: 0, w: 0 } as Shared4 },
};

const FOG_PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogRel;
#endif
`;
// 目からの向きと距離を、世界の座標の向きで渡す
const FOG_VERTEX = /* glsl */ `
#ifdef USE_FOG
  vFogRel = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;
#endif
`;
const FOG_PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform vec3 fogSun;
  uniform vec3 fogAway;
  uniform vec4 fogMist;
  varying vec3 vFogRel;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  float fogAmount( vec3 rel, float dist ) {
    #ifdef FOG_EXP2
      float x = fogDensity * dist;
      // 手前は澄んだまま、遠くから霞み始める
      float s = x * x / ( x + 0.3 );
    #else
      float s = 3.0 * smoothstep( fogNear, fogFar, dist );
    #endif
    // 地面に溜まるもや。視線に沿った濃さの合計は、高さの指数なので式で求まる
    float h = fogMist.y * rel.y;
    float along = abs( h ) < 1e-3 ? 1.0 : ( 1.0 - exp( - clamp( h, -12.0, 12.0 ) ) ) / h;
    s += fogMist.x * dist * exp( - fogMist.y * max( cameraPosition.y, 0.0 ) ) * along;
    return 1.0 - exp( - s );
  }
  vec3 fogTint( vec3 dir ) {
    float k = 0.5 + 0.5 * dot( dir.xz, fogMist.zw );
    // 画面へ直接描く時(low)だけ、three は霧の色を sRGB で渡してくる
    vec3 base = linearToOutputTexel( vec4( 0.5 ) ).r > 0.6 ? sRGBTransferEOTF( vec4( fogColor, 1.0 ) ).rgb : fogColor;
    return base * mix( fogAway, fogSun, k * k * k );
  }
#endif
`;
const FOG_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
{
  float fogDist = length( vFogRel );
  vec3 fogCol = fogTint( vFogRel / max( fogDist, 1e-3 ) );
  #if defined( TONE_MAPPING )
    fogCol = toneMapping( fogCol );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, linearToOutputTexel( vec4( fogCol, 1.0 ) ).rgb, fogAmount( vFogRel, fogDist ) );
}
#endif
`;

/**
 * 組み込みの霧を、太陽の側だけ明るく、地面に溜まる霧へ差し替える。
 * three は材質を作る時に uniforms を複製するが、素のオブジェクトは参照のまま渡るので、全材質が同じ値を見る。
 */
function installFog(): void {
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex = FOG_PARS_VERTEX;
  chunk.fog_vertex = FOG_VERTEX;
  chunk.fog_pars_fragment = FOG_PARS_FRAGMENT;
  chunk.fog_fragment = FOG_FRAGMENT;
  Object.assign(THREE.UniformsLib.fog, fogShared);
  for (const shader of Object.values(THREE.ShaderLib)) {
    if ('fogDensity' in shader.uniforms) Object.assign(shader.uniforms, fogShared);
  }
}
installFog();

/** ステージの材質が共有する光。試合の前に applyStageLight で入れる */
export const WORLD_LIGHT = {
  /** 空と照り返しの光(球面調和の1次)。向きの法線 n に対し c + x*n.x + y*n.y + z*n.z */
  uAmbC: { value: new THREE.Vector3(0.3, 0.3, 0.3) },
  uAmbX: { value: new THREE.Vector3() },
  uAmbY: { value: new THREE.Vector3(0.2, 0.2, 0.2) },
  uAmbZ: { value: new THREE.Vector3() },
  /** 映り込みの空。真上、地平線、地面 */
  uSkyUp: { value: new THREE.Vector3(0.2, 0.25, 0.35) },
  uSkySide: { value: new THREE.Vector3(0.4, 0.42, 0.45) },
  uSkyDown: { value: new THREE.Vector3(0.08, 0.08, 0.08) },
  uLampColor: { value: new THREE.Vector3() },
  /** 屋根の下の光と、屋根の下で残す空の光の割合 */
  uIndoor: { value: new THREE.Vector4(0.1, 0.09, 0.08, 0.3) },
  uStageMap: { value: null as THREE.Texture | null },
  /** 1/幅、ずれ、灯りの高さ、水面に映る空の明るさの比 */
  uStageXf: { value: new THREE.Vector4(1 / 400, 0.5, 2.6, 1) },
  /** 1m 先で1画素が覆う幅(m)。細い形を距離で平らにするのに使う。毎コマ World.update が入れる */
  uPixel: { value: 0.0015 },
};

const LUMA: Rgb = [0.2126, 0.7152, 0.0722];
const luma = (c: Rgb): number => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** 空の青さを抑えてから、影の色を掛ける。強いまま使うと画面全体が青緑に寄る */
function shade(c: Rgb, keep: number, tint: THREE.Color, gain: number): Rgb {
  const l = luma(c);
  return [
    (l + (c[0] - l) * keep) * tint.r * gain,
    (l + (c[1] - l) * keep) * tint.g * gain,
    (l + (c[2] - l) * keep) * tint.b * gain,
  ];
}
const AMBIENT_SATURATION = 0.72;

/** 画面の色で選んだ太陽の色は、光の計算では濃く出すぎるので、白へ寄せる */
export function sunLightColor(light: Pick<StageLight, 'sun'>): THREE.Color {
  const c = new THREE.Color(light.sun);
  const top = Math.max(c.r, c.g, c.b);
  return c.multiplyScalar(1 / top).lerp(new THREE.Color(1, 1, 1), 0.34);
}

/** 空の明るい所を、色を保ったまま詰める。sky.ts の断片シェーダーと同じ式 */
export const SKY_SHOULDER = 1.05;

function evenTint(hex: string): THREE.Color {
  const c = new THREE.Color(hex);
  return c.multiplyScalar(1 / Math.max(0.05, luma([c.r, c.g, c.b])));
}

export interface AppliedLight {
  readonly fog: THREE.Color;
  readonly fogDensity: number;
  /** 上と下から受ける光。人や武器など、組み込みの材質の半球光に使う */
  readonly hemiSky: THREE.Color;
  readonly hemiGround: THREE.Color;
}

/** もやの濃さ1の時の、1mあたりの濃さ */
const MIST_DENSITY = 0.0062;
const MIST_FALLOFF = 0.22;

/**
 * 空の画像と太陽から、全材質が使う光を決める。
 * @param ground 地面の色(線形)。照り返しに使う
 */
export function applyStageLight(light: StageLight, sunDir: THREE.Vector3, ground: Rgb): AppliedLight {
  const image = SKY_IMAGES[light.sky];
  const tint = evenTint(light.ambientTint);
  const g = light.ambient;
  const c = shade(image.mean, AMBIENT_SATURATION, tint, g);
  const up = shade(image.up, AMBIENT_SATURATION, tint, g * 2);
  const side = shade(image.toward, AMBIENT_SATURATION * 1.3, tint, g * 2);
  const sunColor = sunLightColor(light);
  const sunUp = (light.sunPower * Math.max(0, sunDir.y)) / Math.PI;
  const glow = new THREE.Color(light.glow);
  const flat = Math.hypot(sunDir.x, sunDir.z) || 1;
  const grey = luma(ground);
  const bounce = [sunColor.r, sunColor.g, sunColor.b].map((s, i) => {
    // 地面の色をそのまま返すと、日陰の壁まで土の色に染まる
    const albedo = grey + (ground[i]! - grey) * 0.3;
    return albedo * (s * sunUp + c[i]! + up[i]!) * 0.74 + [glow.r, glow.g, glow.b][i]! * 0.12;
  }) as [number, number, number];
  const w = WORLD_LIGHT;
  w.uAmbC.value.set(c[0] + bounce[0] * 0.5, c[1] + bounce[1] * 0.5, c[2] + bounce[2] * 0.5);
  w.uAmbY.value.set(up[0] - bounce[0] * 0.5, up[1] - bounce[1] * 0.5, up[2] - bounce[2] * 0.5);
  w.uAmbX.value.set(...side).multiplyScalar(sunDir.x / flat);
  w.uAmbZ.value.set(...side).multiplyScalar(sunDir.z / flat);

  const view = new THREE.Color(light.viewTint);
  const seen = (rgb: Rgb): Rgb => shade(rgb, 0.75, view, light.view);
  w.uSkyUp.value.set(...shade(image.zenith, 0.8, tint, g));
  w.uSkySide.value.set(...shade(image.horizon, 0.8, tint, g * 0.8));
  w.uSkyDown.value.set(...bounce);
  w.uStageXf.value.w = light.view / Math.max(0.01, g);

  // 霧は地平線の空と同じ色にして、遠景が空へ溶けるようにする
  const haze = new THREE.Color(light.hazeTint).lerp(new THREE.Color(1, 1, 1), 0.2);
  const soften = (rgb: Rgb): Rgb => {
    const s = seen(rgb);
    const k = 1 / (1 + luma(s) * SKY_SHOULDER);
    return [s[0] * k * haze.r, s[1] * k * haze.g, s[2] * k * haze.b];
  };
  const mean = soften(image.horizon);
  // 太陽の側の霧は明るいが、手前の日陰まで白く見えないところで止める
  const bright = soften(image.horizonSun);
  const cap = Math.min(1, (luma(mean) * 1.7) / luma(bright));
  const toSun: Rgb = [bright[0] * cap, bright[1] * cap, bright[2] * cap];
  const away = soften(image.horizonAway);
  const ratio = (v: Rgb): Shared3 => ({
    x: v[0] / Math.max(1e-3, mean[0]), y: v[1] / Math.max(1e-3, mean[1]), z: v[2] / Math.max(1e-3, mean[2]),
  });
  Object.assign(fogShared.fogSun.value, ratio(toSun));
  Object.assign(fogShared.fogAway.value, ratio(away));
  Object.assign(fogShared.fogMist.value, {
    x: light.mist * MIST_DENSITY, y: MIST_FALLOFF, z: sunDir.x / flat, w: sunDir.z / flat,
  });

  return {
    fog: new THREE.Color(...mean),
    fogDensity: -Math.log(1 - Math.min(0.95, light.haze)) / 100,
    hemiSky: new THREE.Color(c[0] + up[0], c[1] + up[1], c[2] + up[2]),
    hemiGround: new THREE.Color(...bounce),
  };
}

export function applyLamps(light: StageLight, windowGlow: string): void {
  // 灯りの色も、そのままでは照らした所が橙色一色になる
  const glow = new THREE.Color(windowGlow).lerp(new THREE.Color(1, 0.9, 0.78), 0.5);
  WORLD_LIGHT.uLampColor.value.set(glow.r, glow.g, glow.b).multiplyScalar(light.lamp * 0.75);
  // 屋根の下は、外から回り込む光と灯りを足す。昼は外の光が勝つので、灯りの色に染めない
  const warm = glow.lerp(new THREE.Color(0.8, 0.82, 0.85), 0.45);
  const tint = evenTint(light.ambientTint);
  const day = light.ambient * light.indoor * 0.95;
  const lit = light.lamp * 0.06;
  WORLD_LIGHT.uIndoor.value.set(warm.r * lit + tint.r * day, warm.g * lit + tint.g * day, warm.b * lit + tint.b * day, 0.25);
}

/** 材質の断片シェーダーへ足す関数。ステージの地図は stage-map.ts が作る */
export const WORLD_LIGHT_GLSL = /* glsl */ `
uniform vec3 uAmbC;
uniform vec3 uAmbX;
uniform vec3 uAmbY;
uniform vec3 uAmbZ;
uniform vec3 uSkyUp;
uniform vec3 uSkySide;
uniform vec3 uSkyDown;
uniform vec3 uLampColor;
uniform vec4 uIndoor;
uniform sampler2D uStageMap;
uniform vec4 uStageXf;
/** 面の向き n が受ける光(白い面の明るさ)。map は stage-map の値、y は高さ */
vec3 wAmbient(vec3 n, vec4 map, float y) {
  float inside = smoothstep(0.4, -0.5, y - map.g * 40.0);
  float open = mix(map.r, 1.0, clamp(0.12 + y * 0.06, 0.0, 1.0));
  vec3 sky = max(uAmbC + n.x * uAmbX + n.y * uAmbY + n.z * uAmbZ, vec3(0.0));
  float h = y - uStageXf.z;
  float lamp = map.b * 3.0 * exp2(-h * h * (h > 0.0 ? 0.11 : 0.04)) * (0.85 + 0.15 * n.y);
  lamp *= 1.7 / (1.0 + 0.45 * lamp); // 灯りが重なる軒下が、橙に飛ばないようにする
  return sky * mix(open, uIndoor.w * (0.4 + map.r), inside) + uIndoor.rgb * inside + uLampColor * lamp * (1.0 - 0.42 * inside);
}
/** 荒い面の映り込み。空の画像を読まずに、上、地平線、地面の3色で済ませる */
vec3 wReflect(vec3 r, float y, vec4 map) {
  float inside = smoothstep(0.4, -0.5, y - map.g * 40.0);
  vec3 c = mix(uSkySide, uSkyUp, smoothstep(0.02, 0.7, r.y));
  c = mix(uSkyDown, c, smoothstep(-0.25, 0.1, r.y)) * mix(0.35 + 0.65 * map.r, 0.2, inside);
  return c + uLampColor * map.b * 0.6;
}
`;

/**
 * 面の多いステージの材質だけが使う、軽い照り返しの式。three の GGX は1灯ごとに平方根と割り算が重なって重い。
 * 鏡面は D と V・F をまとめた近似、環境の映り込みは1回散乱だけにする。
 */
const FAST_LIGHT = /* glsl */ `#include <lights_physical_pars_fragment>
#undef RE_Direct
#undef RE_IndirectSpecular
void RE_Direct_World(
  const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal,
  const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  vec3 irradiance = saturate(dot(geometryNormal, directLight.direction)) * directLight.color * RECIPROCAL_PI;
  vec3 halfDir = normalize(directLight.direction + geometryViewDir);
  float nh = saturate(dot(geometryNormal, halfDir));
  float lh = saturate(dot(directLight.direction, halfDir));
  float a = material.roughness * material.roughness;
  float d = nh * nh * (a * a - 1.0) + 1.00001;
  float gloss = a * a / (d * d * max(0.1, lh * lh) * (a * 4.0 + 2.0));
  // 低い太陽を箱の天面越しに見ると桁違いに明るくなり、画面が白く抜ける
  reflectedLight.directSpecular += min(irradiance * material.specularColor * gloss, vec3(0.7));
  reflectedLight.directDiffuse += irradiance * material.diffuseColor;
}
void RE_IndirectSpecular_World(
  const in vec3 radiance, const in vec3 irradiance, const in vec3 clearcoatRadiance, const in vec3 geometryPosition,
  const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material, inout ReflectedLight reflectedLight
) {
  vec3 f = EnvironmentBRDF(geometryNormal, geometryViewDir, material.specularColor, material.specularF90, material.roughness);
  reflectedLight.indirectSpecular += radiance * f;
  reflectedLight.indirectDiffuse += irradiance * RECIPROCAL_PI * material.diffuseColor * (1.0 - f.g);
}
#define RE_Direct RE_Direct_World
#define RE_IndirectSpecular RE_IndirectSpecular_World
`;

/**
 * 頂点から画素へ渡す値を減らす。ステージは1コマに30万枚を超える三角形を描くので、渡す値の数がそのまま重さになる。
 * 目からの向きは、世界の位置 at から画素ごとに求め直せる。
 */
export function leanVaryings(shader: { vertexShader: string; fragmentShader: string }, at: string): void {
  const fog = THREE.ShaderChunk.fog_pars_fragment.replace('varying vec3 vFogRel;', `#define vFogRel (${at} - cameraPosition)`);
  shader.vertexShader = shader.vertexShader
    .replace('varying vec3 vViewPosition;', '')
    .replace('vViewPosition = - mvPosition.xyz;', '')
    .replace('#include <fog_pars_vertex>', '')
    .replace('#include <fog_vertex>', '');
  shader.fragmentShader = shader.fragmentShader
    .replace('varying vec3 vViewPosition;', '')
    .replace('#include <common>', `#include <common>\n#define vViewPosition (-(viewMatrix * vec4(${at}, 1.0)).xyz)`)
    .replace('#include <fog_pars_fragment>', fog);
}

export function useFastLight(fragmentShader: string): string {
  return fragmentShader.replace('#include <lights_physical_pars_fragment>', FAST_LIGHT);
}
