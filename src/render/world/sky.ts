import * as THREE from 'three';
import { idleTurn } from '../../core/idle-build';
import { takeBitmap } from '../../core/prefetch';
import type { GraphicsQuality } from '../../core/settings';
import { offscreen, requestOffscreenPrograms } from '../compile-guard';
import { SKY_IMAGES, type SkyId } from './sky-table';
import type { StageLight } from './stage-light';
import { SKY_SHOULDER, sunLightColor } from './world-light';

/** 画像の縦の並び。0.6乗で、よく見える地平線の近くに画素を多く割く */
const CURVE = 0.6;
const BELOW = 2;
const ELEVATION_SPAN = 90 + BELOW;

/** 仰角(度)から画像の縦の位置 0..1(下が地平線) */
export function skyV(elevation: number): number {
  return Math.pow(Math.max(0, Math.min(1, (elevation + BELOW) / ELEVATION_SPAN)), CURVE);
}

function domeGeometry(): THREE.BufferGeometry {
  const columns = 48;
  // 地平線の近くほど細かく分ける
  const rows = [-90, -12, -2, 0, 2, 4.5, 8, 12, 17, 23, 30, 38, 47, 57, 68, 79, 90];
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  rows.forEach((elevation, r) => {
    const e = THREE.MathUtils.degToRad(elevation);
    for (let c = 0; c <= columns; c += 1) {
      const a = (c / columns) * Math.PI * 2;
      position.push(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
      uv.push(c / columns, skyV(elevation));
      if (r > 0 && c > 0) {
        const i = r * (columns + 1) + c;
        index.push(i, i - 1, i - columns - 2, i, i - columns - 2, i - columns - 1);
      }
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

const VERTEX = /* glsl */ `
uniform float uTurn;
varying vec2 vUv;
varying vec3 vDir;
#include <fog_pars_vertex>
void main() {
  vDir = position;
  vUv = vec2(uv.x + uTurn, uv.y);
  vec4 mvPosition = viewMatrix * vec4(position * 400.0 + cameraPosition, 1.0);
  #include <fog_vertex>
  gl_Position = projectionMatrix * mvPosition;
  // いつも一番奥。手前の物に隠れる所は塗らない
  gl_Position.z = gl_Position.w;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uSky;
uniform vec3 uFill;      // 画像を読むまでの色
uniform float uLoaded;
uniform vec3 uTint;
uniform float uSkyScale;
uniform float uSkyClamp;
uniform float uSaturation;
uniform vec3 uSunDir;
uniform vec3 uSunColor;  // 太陽か月の円盤
uniform float uSunSize;
uniform vec3 uGlow;
uniform float uTime;
varying vec2 vUv;
varying vec3 vDir;
#include <common>
#include <fog_pars_fragment>
#ifdef SKY_AURORA
uniform sampler2D uMacro;
#endif
void main() {
  vec3 dir = normalize(vDir);
  vec3 enc = texture2D(uSky, vUv).rgb;
  // 明るい所ほど目を詰めて 8bit に入れてあるので、元の明るさへ戻す
  vec3 sky = mix(uFill, enc / (1.0 - 0.92 * enc), uLoaded);
  float l = dot(sky, vec3(0.2126, 0.7152, 0.0722));
  sky = mix(vec3(l), sky, uSaturation) * uTint * uSkyScale;
  #ifndef SKY_BAKE
    sky /= 1.0 + dot(sky, vec3(0.2126, 0.7152, 0.0722)) * ${SKY_SHOULDER.toFixed(2)};
    float toSun = dot(dir, uSunDir);
    #ifdef SKY_NIGHT
      // 星。雲の明るい所では見えない
      vec2 cell = vUv * vec2(520.0, 210.0);
      vec2 id = floor(cell);
      vec3 h = fract(vec3(id.xyx) * vec3(0.1031, 0.1030, 0.0973));
      h += dot(h, h.yxz + 33.33);
      h = fract((h.xxy + h.yzz) * h.zyx);
      vec2 at = fract(cell) - 0.3 - 0.4 * h.xy;
      float star = step(0.955, h.z) * smoothstep(0.018, 0.0, dot(at, at)) * smoothstep(0.06, 0.3, dir.y);
      sky += vec3(0.75, 0.82, 1.0) * star * (0.25 + h.x) * (1.0 - smoothstep(0.3, 1.2, l)) * 0.55;
    #endif
    #ifdef SKY_AURORA
      float a = vUv.x * 2.0;
      float wave = texture2D(uMacro, vec2(a * 0.5 + uTime * 0.0016, 0.21)).r;
      float fold = texture2D(uMacro, vec2(a * 3.0 - uTime * 0.004, 0.63)).g;
      float baseLine = 0.16 + wave * 0.3;
      float up = dir.y - baseLine;
      float curtain = smoothstep(0.0, 0.03, up) * exp(-max(up, 0.0) * 6.5) * (0.35 + 0.9 * fold) * smoothstep(0.35, 0.65, wave + 0.12);
      sky += mix(vec3(0.05, 0.85, 0.5), vec3(0.35, 0.25, 0.8), smoothstep(0.02, 0.3, up)) * curtain * 0.42;
    #endif
    float disc = smoothstep(uSunSize, uSunSize + 0.00012, toSun);
    float halo = exp((toSun - 1.0) * 260.0) * 0.35 + exp((toSun - 1.0) * 26.0) * 0.12;
    sky += uSunColor * halo;
  #endif
  // 溶岩や高炉の照り返し。地平線の低い雲だけを染める
  sky += uGlow * exp(-max(dir.y, 0.0) * 5.5) * 0.34;
  sky = min(sky, vec3(uSkyClamp));
  #ifndef SKY_BAKE
    sky += uSunColor * disc;
  #endif
  gl_FragColor = vec4(sky, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #if defined( USE_FOG ) && !defined( SKY_BAKE )
  {
    vec3 fogCol = fogTint(dir);
    #if defined( TONE_MAPPING )
      fogCol = toneMapping(fogCol);
    #endif
    // 地平線は霧の色で閉じる。遠くの物が消える色と同じにしないと、境目に線が出る
    float band = 1.0 - smoothstep(0.0, 0.14, dir.y);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, linearToOutputTexel(vec4(fogCol, 1.0)).rgb, band * band * 0.9);
  }
  #endif
}
`;

export interface SkyOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly tier: GraphicsQuality;
  readonly light: StageLight;
  readonly sunDir: THREE.Vector3;
  /** 地面の照り返しの色。空の映り込みの下半分に使う */
  readonly ground: THREE.Color;
  readonly reduceMotion: boolean;
  /** 大きなむらの画像。オーロラの形に使う */
  readonly macro: THREE.Texture;
}

const BLOOM_SAFE = 0.86;

// 画像は上の行が先なので、縦を返して読む
const FRAGMENT_TOP_DOWN = FRAGMENT.replace('texture2D(uSky, vUv)', 'texture2D(uSky, vec2(vUv.x, 1.0 - vUv.y))');

/** 見える空のシェーダー。uniform の中身は場所ごとに入れる */
export function skyShader(light: Pick<StageLight, 'night'>, tier: GraphicsQuality): THREE.ShaderMaterialParameters {
  const night = light.night !== undefined && tier !== 'low';
  return {
    defines: { ...(night ? { SKY_NIGHT: '' } : {}), ...(night && light.night === 'aurora' ? { SKY_AURORA: '' } : {}) },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT_TOP_DOWN,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: true,
  };
}

/**
 * 写真の空。1回読むだけなので、大気を計算する空より軽い。
 * 同じ画像から、金属や水たまりに映る環境も焼く。
 */
export class StageSky {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  /** 見える空の明るさ。モードの演出がここを沈める */
  readonly uniforms: { readonly uSkyScale: { value: number }; readonly uSkyClamp: { value: number } };
  readonly baseScale: number;
  readonly baseClamp = BLOOM_SAFE;
  readonly ready: Promise<void>;
  private readonly picture: SkyPicture;
  private readonly time = { value: 0 };

  constructor(private readonly options: SkyOptions) {
    const { light, sunDir, tier } = options;
    const image = SKY_IMAGES[light.sky];
    this.picture = takeSkyPicture(light.sky, tier);
    const tint = new THREE.Color(light.viewTint);
    this.baseScale = light.view;
    this.uniforms = { uSkyScale: { value: light.view }, uSkyClamp: { value: BLOOM_SAFE } };
    const night = light.night !== undefined;
    const sun = sunLightColor(light).multiplyScalar(night ? 0.9 : Math.min(1.6, light.sunPower * 0.42));
    const material = new THREE.ShaderMaterial({
      name: 'world:sky',
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uSky: { value: this.picture.texture },
        uFill: { value: new THREE.Vector3(...image.horizon) },
        uLoaded: { value: 0 },
        uTint: { value: new THREE.Vector3(tint.r, tint.g, tint.b) },
        ...this.uniforms,
        uSaturation: { value: 1 },
        uSunDir: { value: sunDir.clone() },
        uSunColor: { value: new THREE.Vector3(sun.r, sun.g, sun.b) },
        // 雲の多い空では円盤を出さない
        uSunSize: { value: light.sunPower < 2 && !night ? 2 : night ? 0.99992 : 0.99997 },
        uGlow: { value: new THREE.Vector3() },
        uTurn: { value: skyTurn(light.sky, sunDir) },
        uTime: this.time,
        uMacro: { value: options.macro },
      },
      ...skyShader(light, tier),
    });
    const glow = new THREE.Color(light.glow);
    (material.uniforms.uGlow!.value as THREE.Vector3).set(glow.r, glow.g, glow.b);
    this.mesh = new THREE.Mesh(domeGeometry(), material);
    this.mesh.name = 'world:sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    this.ready = this.picture.ready.then((loaded) => { material.uniforms.uLoaded!.value = loaded ? 1 : 0; });
  }

  update(dt: number): void {
    if (!this.options.reduceMotion) this.time.value += dt;
  }

  /** 空の映り込み。画像を読み終えてから呼ぶ */
  bakeEnvironment(): THREE.WebGLRenderTarget {
    const { renderer, light, ground } = this.options;
    const { pmrem, scene, dome, floor } = envBakerFor(renderer);
    const source = this.mesh.material.uniforms;
    for (const [key, uniform] of Object.entries(dome.uniforms)) uniform.value = source[key]!.value as unknown;
    dome.uniforms.uSkyScale!.value = light.ambient;
    dome.uniforms.uSkyClamp!.value = 2.4;
    dome.uniforms.uSaturation!.value = 0.62;
    floor.color.set(ground);
    return offscreen(renderer, () => pmrem.fromScene(scene, 0, 0.1, 1000));
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    parkSkyPicture(this.picture);
  }
}

export function skyUrl(id: SkyId): string {
  return `${import.meta.env.BASE_URL}assets/world/sky/${id}.webp`;
}

/** 画像の太陽の位置を、ステージの太陽の向きへ合わせる横のずれ */
export function skyTurn(id: SkyId, sunDir: THREE.Vector3): number {
  const at = Math.atan2(sunDir.x, sunDir.z) / (Math.PI * 2);
  return SKY_IMAGES[id].sunU - at;
}

export function skyImage(id: SkyId, tier: GraphicsQuality): [url: string, options: ImageBitmapOptions] {
  return [skyUrl(id), {
    colorSpaceConversion: 'none',
    ...(tier === 'low' ? { resizeWidth: 2048, resizeHeight: 512, resizeQuality: 'high' as const } : {}),
  }];
}

/** 空の絵。前の試合の物か、メニューで読んでおいた物を1枚だけ取っておき、次の試合で使い回す */
interface SkyPicture {
  readonly id: SkyId;
  readonly low: boolean;
  readonly texture: THREE.Texture;
  /** 読めたら true */
  readonly ready: Promise<boolean>;
  dropped: boolean;
}
let parkedSky: SkyPicture | null = null;

function openSkyPicture(id: SkyId, tier: GraphicsQuality): SkyPicture {
  const texture = new THREE.Texture();
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.flipY = false;
  const picture: SkyPicture = {
    id, low: tier === 'low', texture, dropped: false,
    ready: takeBitmap(...skyImage(id, tier)).then((bitmap) => {
      if (picture.dropped) {
        bitmap.close();
        return false;
      }
      texture.image = bitmap as unknown as HTMLImageElement;
      texture.needsUpdate = true;
      return true;
    }, (error: unknown) => {
      console.warn('空の画像を読めなかった', id, error);
      dropSkyPicture(picture);
      return false;
    }),
  };
  return picture;
}

function dropSkyPicture(picture: SkyPicture): void {
  picture.dropped = true;
  picture.texture.dispose();
  if (parkedSky === picture) parkedSky = null;
}

export function hasParkedSky(id: SkyId, tier: GraphicsQuality): boolean {
  return parkedSky?.id === id && parkedSky.low === (tier === 'low');
}

function takeSkyPicture(id: SkyId, tier: GraphicsQuality): SkyPicture {
  const kept = parkedSky;
  if (kept && !hasParkedSky(id, tier)) dropSkyPicture(kept);
  parkedSky = null;
  return kept && !kept.dropped ? kept : openSkyPicture(id, tier);
}

function parkSkyPicture(picture: SkyPicture): void {
  if (picture.dropped) return;
  if (parkedSky && parkedSky !== picture) dropSkyPicture(parkedSky);
  parkedSky = picture;
}

/** メニューのうちに読んで、GPUへ送っておく */
export async function warmSky(renderer: THREE.WebGLRenderer, id: SkyId, tier: GraphicsQuality): Promise<void> {
  if (!hasParkedSky(id, tier)) parkSkyPicture(openSkyPicture(id, tier));
  const picture = parkedSky!;
  if (!(await picture.ready)) return;
  await idleTurn();
  if (parkedSky === picture) renderer.initTexture(picture.texture);
}

let blankEnv: THREE.Texture | null = null;

/** 映り込みを焼くまでの代わり。大きさと種類が同じなので、先に作ったシェーダーを焼いた後もそのまま使える */
export function blankEnvironment(): THREE.Texture {
  if (!blankEnv) {
    blankEnv = new THREE.WebGLRenderTarget(768, 1024, { type: THREE.HalfFloatType, depthBuffer: false }).texture;
    blankEnv.mapping = THREE.CubeUVReflectionMapping;
  }
  return blankEnv;
}

interface EnvBaker {
  readonly pmrem: THREE.PMREMGenerator;
  readonly scene: THREE.Scene;
  readonly dome: THREE.ShaderMaterial;
  readonly floor: THREE.MeshBasicMaterial;
  readonly ready: Promise<unknown>;
}
const bakers = new WeakMap<THREE.WebGLRenderer, EnvBaker>();

/** 映り込みを焼く道具。シェーダーを作り直さないよう、試合をまたいで使い回す */
export function envBakerFor(renderer: THREE.WebGLRenderer): EnvBaker {
  const known = bakers.get(renderer);
  if (known) return known;
  const keys = [...Object.keys(THREE.UniformsLib.fog), ...FRAGMENT.matchAll(/^uniform \w+ (\w+);/gm)].map((m) => (typeof m === 'string' ? m : m[1]!));
  const dome = new THREE.ShaderMaterial({
    name: 'world:sky',
    uniforms: Object.fromEntries([...keys, 'uTurn'].map((key) => [key, { value: null }])),
    defines: { SKY_BAKE: '' },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT_TOP_DOWN,
    side: THREE.DoubleSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(domeGeometry(), dome);
  sky.frustumCulled = false;
  const floor = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(60, 24), floor);
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = -1.2;
  scene.add(sky, disc);
  const pmrem = new THREE.PMREMGenerator(renderer);
  // ぼかしの塗りは PMREMGenerator の中にしか無い。焼く時に作ると主スレッドが止まるので、先に作らせて頼む
  const inner = pmrem as unknown as {
    _setSize?(size: number): void; _allocateTargets?(): THREE.WebGLRenderTarget; _blurMaterial?: THREE.Material | null;
  };
  inner._setSize?.(256);
  inner._allocateTargets?.().dispose();
  const made = {
    pmrem, scene, dome, floor,
    ready: requestOffscreenPrograms(renderer, [dome, floor, ...(inner._blurMaterial ? [inner._blurMaterial] : [])]),
  };
  bakers.set(renderer, made);
  return made;
}
