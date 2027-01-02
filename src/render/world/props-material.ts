import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { GraphicsQuality } from '../../core/settings';
import { offscreen, requestOffscreenPrograms } from '../compile-guard';
import { propUrl } from './props-library';
import { sharedSheet, type Sheet } from './shared-sheet';
import { leanVaryings, useFastLight, WORLD_LIGHT, WORLD_LIGHT_GLSL } from './world-light';

/** 天気と場所が小物に残す物 */
export interface PropWeather {
  /** 上向きの面に積もる物(雪、砂、灰、苔)の色と量 */
  readonly top: string;
  readonly topAmount: number;
  /** 濡れ具合 0..1 */
  readonly wet: number;
  /** 灯りの強さ。夜は1、昼は弱い */
  readonly glow: number;
}

const SHEET = 2048;
const TILE = 512;
/** 1枚に縦横4つずつ並べてある */
const PER_SHEET = 16;
const ANISOTROPY: Readonly<Record<GraphicsQuality, number>> = { low: 2, medium: 4, high: 8 };

async function loadBitmap(name: string): Promise<ImageBitmap> {
  const response = await fetch(propUrl(name));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

/** 一時的な失敗なら、もう1回で直る */
const loadBitmapTwice = (name: string): Promise<ImageBitmap> => loadBitmap(name).catch(() => loadBitmap(name));

const COPY_VERTEX = /* glsl */ `
uniform vec2 uCell;
varying vec2 vUv;
void main() {
  // 画像は上の行が先なので縦を返す
  vUv = (uCell + vec2(uv.x, 1.0 - uv.y)) * ${(TILE / SHEET).toFixed(3)};
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const COPY_FRAGMENT = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = texture2D(tSrc, vUv); }`;

/** 絵を1枚ずつ層へ写す塗り。読み込みの前に頼んでおける */
export interface CopyProgram {
  readonly material: THREE.ShaderMaterial;
  /** GPU側で作り終えたら解決する */
  readonly ready: Promise<unknown>;
}

const copyPrograms = new WeakMap<THREE.WebGLRenderer, CopyProgram>();

/** 試合をまたいで使い回す。出撃の準備が場面のシェーダーを頼むより先に呼ぶ */
export function requestCopyProgram(renderer: THREE.WebGLRenderer): CopyProgram {
  const known = copyPrograms.get(renderer);
  if (known) return known;
  const material = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uCell: { value: new THREE.Vector2() } },
    vertexShader: COPY_VERTEX,
    fragmentShader: COPY_FRAGMENT,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    blending: THREE.NoBlending,
  });
  const program = { material, ready: requestOffscreenPrograms(renderer, [material]) };
  copyPrograms.set(renderer, program);
  return program;
}

/** 前の試合の1組。同じ場所でもう一度始める時に使い回す */
let parked: PropTextures | null = null;

export function takePropTextures(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, layers: readonly number[], means: readonly number[]): PropTextures {
  const kept = parked;
  parked = null;
  if (kept?.fits(renderer, tier, layers)) return kept;
  kept?.dispose();
  return new PropTextures(renderer, tier, layers, means);
}

export function parkPropTextures(textures: PropTextures): void {
  if (!textures.reusable) return textures.dispose();
  if (parked !== textures) parked?.dispose();
  parked = textures;
}

/** 凹凸の絵の、平らな面の値(法線の2つ、粗さ)。シェーダーの pRelief の初期値と同じ */
const FLAT_RELIEF = [0.5, 0.5, 0.72] as const;

/** 今の描画先を1色で塗る */
function clearTo(renderer: THREE.WebGLRenderer, [r, g, b]: readonly [number, number, number]): void {
  const color = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  renderer.setClearColor(new THREE.Color(r, g, b), 1);
  renderer.clear(true, false, false);
  renderer.setClearColor(color, alpha);
}

/** 小物の絵のうち、その面で使う層だけを1組の配列に詰める。1枚ずつ切り替えないので、まとめて描ける */
export class PropTextures {
  readonly color: THREE.WebGLArrayRenderTarget;
  readonly relief: THREE.WebGLArrayRenderTarget | null;
  readonly ready: Promise<void>;
  private disposed = false;
  private filled = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly tier: GraphicsQuality,
    /** 元の層の番号。並び順が配列の層になる */
    private readonly layers: readonly number[],
    /** 元の層ごとの平均の明るさ(リニア)。絵が読めない層をこれで塗る */
    private readonly means: readonly number[],
    private readonly program: CopyProgram = requestCopyProgram(renderer),
  ) {
    const size = tier === 'low' ? TILE / 2 : TILE;
    const anisotropy = Math.min(ANISOTROPY[tier], renderer.capabilities.getMaxAnisotropy());
    const array = (srgb: boolean): THREE.WebGLArrayRenderTarget => {
      const target = new THREE.WebGLArrayRenderTarget(size, size, Math.max(1, layers.length), { depthBuffer: false });
      const t = target.texture;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = anisotropy;
      t.generateMipmaps = false;
      return target;
    };
    this.color = array(true);
    this.relief = tier === 'low' ? null : array(false);
    this.ready = this.load();
  }

  /** 配列の中身はGPUにしか無いので、描画先を失って戻った後は画像から詰め直す */
  async reload(): Promise<void> {
    if (!this.disposed) await this.load();
  }

  get reusable(): boolean {
    return this.filled && !this.disposed;
  }

  /** 描画先を失うと配列の中身は消える。その時は使い回せない */
  fits(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, layers: readonly number[]): boolean {
    return this.reusable && this.renderer === renderer && this.tier === tier && this.layers.join() === layers.join()
      && (renderer.properties.get(this.color.texture) as { __webglTexture?: WebGLTexture }).__webglTexture !== undefined;
  }

  dispose(): void {
    this.disposed = true;
    this.color.dispose();
    this.relief?.dispose();
  }

  private async load(): Promise<void> {
    this.filled = false;
    let whole = true;
    const sheets = [...new Set(this.layers.map((l) => Math.floor(l / PER_SHEET)))];
    const quad = new FullScreenQuad();
    const { material, ready } = this.program;
    quad.material = material;
    const copy = async (kind: 'color' | 'relief', sheet: number, target: THREE.WebGLArrayRenderTarget): Promise<void> => {
      const name = `props-${kind}-${sheet}.webp`;
      const [bitmap] = await Promise.all([loadBitmapTwice(name).catch((error: unknown) => {
        console.warn(`${name} を読めなかったので、平均の色で塗る`, error);
        return null;
      }), ready]);
      if (this.disposed) return bitmap?.close();
      const r = this.renderer;
      const before = r.getRenderTarget();
      const layer = r.getActiveCubeFace();
      const fill = (paint: (from: number) => void): void => {
        this.layers.forEach((from, to) => {
          if (Math.floor(from / PER_SHEET) !== sheet) return;
          r.setRenderTarget(target, to);
          paint(from);
        });
        r.setRenderTarget(before, layer);
      };
      if (!bitmap) whole = false;
      if (!bitmap) return fill((from) => clearTo(r, kind === 'color' ? [this.means[from]!, this.means[from]!, this.means[from]!] : FLAT_RELIEF));
      const source = new THREE.Texture(bitmap as unknown as HTMLImageElement);
      source.colorSpace = target.texture.colorSpace;
      source.flipY = false;
      source.premultiplyAlpha = false;
      source.generateMipmaps = false;
      source.minFilter = THREE.LinearFilter;
      source.needsUpdate = true;
      material.uniforms.tSrc!.value = source;
      fill((from) => {
        (material.uniforms.uCell!.value as THREE.Vector2).set(from % 4, Math.floor((from % PER_SHEET) / 4));
        offscreen(r, () => quad.render(r));
      });
      source.dispose();
      bitmap.close();
    };
    try {
      await Promise.all(sheets.flatMap((s) => [
        copy('color', s, this.color),
        ...(this.relief ? [copy('relief', s, this.relief)] : []),
      ]));
      if (!this.disposed) this.buildMipmaps();
      this.filled = whole;
    } finally {
      quad.dispose();
    }
  }

  private buildMipmaps(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    for (const target of this.relief ? [this.color, this.relief] : [this.color]) {
      const handle = (this.renderer.properties.get(target.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
      if (!handle) continue;
      this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, handle);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      this.renderer.state.unbindTexture();
    }
  }
}

const VERTEX_PARS = /* glsl */ `
attribute vec4 aTint; // 塗り(リニア、1.0=2倍まで)、陰
attribute vec4 aFx;   // 層、塗り分け、発光、壊れ具合
varying vec3 vPUv;
varying vec4 vPTint;
varying vec3 vPFx;
varying vec4 vPAt;    // ワールドの位置、上向き度
`;
const VERTEX_MAIN = /* glsl */ `
vPUv = vec3(uv * (1.0 / 1024.0), aFx.x);
vPTint = vec4(aTint.rgb * 2.0, aTint.a);
vPFx = vec3(aFx.y, aFx.z / 255.0, aFx.w / 255.0);
vPAt = vec4(transformed, objectNormal.y);
`;
const FRAGMENT_PARS = /* glsl */ `
uniform highp sampler2DArray uPropColor;
#ifdef P_RELIEF
uniform highp sampler2DArray uPropRelief;
#endif
uniform vec4 uPropTop;
uniform vec2 uPropSky; // 濡れ、灯り
varying vec3 vPUv;
varying vec4 vPTint;
varying vec3 vPFx;
varying vec4 vPAt;
${WORLD_LIGHT_GLSL}
float pMetal = 0.0;
vec4 pRelief = vec4(0.5, 0.5, 0.72, 1.0);
vec3 pLight = vec3(0.0);
#ifdef P_RELIEF
mat3 pFrame(vec3 eye, vec3 n, vec2 uv) {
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
  vec3 pAt = vec3(vPUv.xy, floor(vPUv.z + 0.5));
  vec4 pCol = texture(uPropColor, pAt);
  #ifdef P_RELIEF
    pRelief = texture(uPropRelief, pAt);
  #endif
  pMetal = clamp((1.0 - pCol.a) * 2.008, 0.0, 1.0);
  // 塗装の層は無彩色。錆のように色の付いた所には塗らない
  float pHi = max(pCol.r, max(pCol.g, pCol.b));
  float pSat = (pHi - min(pCol.r, min(pCol.g, pCol.b))) / max(pHi, 0.01);
  float pPaint = mix(1.0, 1.0 - smoothstep(0.16, 0.42, pSat), vPFx.x);
  vec3 c = pCol.rgb * mix(vec3(1.0), vPTint.rgb, pPaint);
  #ifdef P_RELIEF
  // 撃たれた所は、模様の暗い筋に沿って割れて中が見える
  if (vPFx.z > 0.01) {
    vec2 g = vPUv.xy * 7.0;
    g += 0.22 * sin(g.yx * 3.1) + 0.09 * sin(g.yx * 9.7 + 1.3);
    vec2 cell = floor(g);
    float near = 9.0, next = 9.0;
    for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = fract(sin(vec2(dot(cell + o, vec2(127.1, 311.7)), dot(cell + o, vec2(269.5, 183.3)))) * 43758.5);
      float d = length(o + h - fract(g));
      if (d < near) { next = near; near = d; } else next = min(next, d);
    }
    float edge = next - near + 0.05 * pRelief.g;
    float crack = 1.0 - smoothstep(0.02, 0.065, edge);
    c = mix(c, c * 0.14, crack * vPFx.z);
    // 割れ口の縁は塗装が欠けて明るい
    c = mix(c, c * 1.5 + 0.03, (smoothstep(0.065, 0.09, edge) - smoothstep(0.1, 0.16, edge)) * vPFx.z * 0.6);
    c *= 1.0 - 0.25 * vPFx.z;
  }
  #endif
  pLight = min(c * vec3(1.0, 0.88, 0.7) * (vPFx.y * uPropSky.y * 1.7), vec3(0.85));
  // 足元の土ぼこりと、上に積もる物
  c *= mix(0.66, 1.0, smoothstep(0.0, 0.55, vPAt.y + (pRelief.b - 0.6) * 0.5));
  float pUp = smoothstep(0.45, 0.85, vPAt.w) * uPropTop.a;
  pUp *= smoothstep(1.0 - uPropTop.a, 1.35 - uPropTop.a, 0.35 + pRelief.g + (pRelief.b - 0.5) * 0.6) * (1.0 - step(0.02, vPFx.y));
  c = mix(c, uPropTop.rgb, pUp);
  pMetal *= 1.0 - pUp;
  pRelief.b = mix(pRelief.b, 0.92, pUp);
  float pWet = uPropSky.x * mix(0.45, 1.0, smoothstep(0.3, 0.9, vPAt.w)) * (1.0 - pUp * 0.6);
  c *= 1.0 - 0.3 * pWet;
  pRelief.b = mix(pRelief.b, pRelief.b * 0.5, pWet);
  // 黒い塗装や布も埃をかぶる。真っ黒だと日陰で形が消え、白は日なたで飛ぶ
  c = c * mix(0.72, 1.0, vPTint.a) + 0.014;
  diffuseColor.rgb = c / (1.0 + 0.8 * max(0.0, dot(c, vec3(0.3333)) - 0.3));
}
`;
const FRAGMENT_NORMAL = /* glsl */ `
#ifdef P_RELIEF
{
  float pNear = 1.0 - smoothstep(22.0, 46.0, vViewPosition.z);
  if (pNear > 0.01) {
    vec2 pN = (pRelief.xy * 2.0 - 1.0) * pNear;
    vec3 pBent = pFrame(-vViewPosition, normal, vPUv.xy) * vec3(pN, sqrt(max(0.05, 1.0 - dot(pN, pN))));
    normal = pBent / max(length(pBent), 1e-3);
  }
}
#endif
`;

// 向かい合う法線の間では長さが0になる画素があり、normalize が NaN を返す
const SAFE_NORMAL = THREE.ShaderChunk.normal_fragment_begin.replace('normalize( vNormal )', 'vNormal / max( length( vNormal ), 1e-3 )');

// 建物や地面と同じ空の光を使う。three の半球光と環境の画像は使わない
const WORLD_LIGHT_FRAGMENT = (at: string, ao: string): string => /* glsl */ `
{
  vec3 pN = (vec4(normal, 0.0) * viewMatrix).xyz;
  vec4 pMap = texture2D(uStageMap, (${at}.xz + pN.xz * 0.7) * uStageXf.x + uStageXf.y);
  #if defined( RE_IndirectDiffuse )
    irradiance = vec3(0.0);
    iblIrradiance = wAmbient(pN, pMap, ${at}.y) * (${ao}) * PI;
  #endif
  #if defined( RE_IndirectSpecular )
    radiance = wReflect(reflect(normalize(${at}.xyz - cameraPosition), pN), ${at}.y, pMap) * (${ao});
  #endif
}
`;

export interface PropMaterials {
  readonly solid: THREE.MeshStandardMaterial;
  readonly leaf: THREE.MeshStandardMaterial;
  /** 葉の影。抜き型のまま落とす */
  readonly leafDepth: THREE.MeshDepthMaterial;
  readonly time: THREE.IUniform<number>;
  /** 絵は、置く物が決まってから後で渡す */
  use(textures: PropTextures): void;
  dispose(): void;
}

const LEAF_WIND = /* glsl */ `
{
  float wk = aLeaf.a;
  float wt = uLeafTime;
  vec3 wp = transformed;
  float gust = 0.55 + 0.45 * sin(wt * 0.43 + wp.x * 0.05 + wp.z * 0.07);
  transformed.x += wk * gust * (0.11 * sin(wt * 1.3 + wp.x * 0.35 + wp.y * 0.6) + 0.035 * sin(wt * 4.7 + wp.z * 2.3 + wp.x * 1.9));
  transformed.z += wk * gust * (0.09 * sin(wt * 1.1 + wp.z * 0.4 + wp.y * 0.5) + 0.03 * sin(wt * 5.3 + wp.x * 2.1 + wp.y * 1.7));
}
`;

export function createPropMaterials(
  relief: boolean,
  leaves: THREE.Texture,
  weather: PropWeather,
  reduceMotion: boolean,
): PropMaterials {
  const top = new THREE.Color(weather.top);
  const own = {
    uPropColor: { value: null as THREE.Texture | null },
    uPropRelief: { value: null as THREE.Texture | null },
    uPropTop: { value: new THREE.Vector4(top.r, top.g, top.b, weather.topAmount) },
    uPropSky: { value: new THREE.Vector2(weather.wet, weather.glow) },
  };
  const solid = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  solid.name = 'world:props';
  solid.customProgramCacheKey = () => `world-props-${relief}`;
  solid.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, WORLD_LIGHT, own);
    const define = relief ? '#define P_RELIEF\n' : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${define}${VERTEX_PARS}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX_MAIN}`);
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\n${define}${FRAGMENT_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FRAGMENT_COLOR}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(pRelief.b, 0.14, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = pMetal;')
      .replace('#include <normal_fragment_begin>', SAFE_NORMAL)
      .replace('#include <normal_fragment_maps>', FRAGMENT_NORMAL)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = pLight;')
      // 塗装やガラスに映る太陽は一点に集まり、ブルームで車ごと白く飛ぶ
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.55));')
      .replace('#include <lights_fragment_maps>', WORLD_LIGHT_FRAGMENT('vPAt', '0.25 + 0.75 * vPTint.a'));
    leanVaryings(shader, 'vPAt.xyz');
  };

  const time: THREE.IUniform<number> = { value: 0 };
  const sway = reduceMotion ? LEAF_WIND.replace('float wk = aLeaf.a;', 'float wk = aLeaf.a * 0.35;') : LEAF_WIND;
  const uLeafMap = { value: leaves };
  const leaf = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0, side: THREE.DoubleSide });
  leaf.name = 'world:leaves';
  leaf.defines = { ...leaf.defines, USE_UV: '' };
  leaf.customProgramCacheKey = () => `world-leaves-${reduceMotion}`;
  // alphaTest を材質に書くと、影の地図の使い回しが効かなくなる。抜くのは自前の discard で行う
  leaf.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, WORLD_LIGHT, { uLeafMap, uLeafTime: time, uPropTop: own.uPropTop });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aLeaf;\nvarying vec3 vLeaf;\nvarying vec3 vLeafAt;\nuniform float uLeafTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvLeaf = aLeaf.rgb * 2.0;\n${sway}\nvLeafAt = transformed;`);
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\nuniform sampler2D uLeafMap;\nuniform vec4 uPropTop;\nvarying vec3 vLeaf;\nvarying vec3 vLeafAt;\n${WORLD_LIGHT_GLSL}`)
      .replace(
        '#include <color_fragment>',
        `vec4 leafCol = texture2D(uLeafMap, vUv);
        // 縮小した絵は葉のアルファが周りと混ざって薄くなる。縮み具合の分だけ戻して、遠くの葉を痩せさせない
        vec2 leafDx = dFdx(vUv) * 2048.0, leafDy = dFdy(vUv) * 2048.0;
        float leafLod = max(0.0, 0.5 * log2(max(dot(leafDx, leafDx), dot(leafDy, leafDy))));
        if (leafCol.a * (1.0 + leafLod * 0.28) < 0.45) discard;
        vec3 leafRgb = leafCol.rgb * vLeaf;
        // 切り抜いた写真の緑は、写真の質感の地面に置くと浮いて見えるほど濃い
        leafRgb = mix(vec3(dot(leafRgb, vec3(0.3, 0.59, 0.11))), leafRgb, 0.8) * 0.9;
        // 上を向いた葉に積もる雪。下の枝は隠れて積もらない
        float leafUp = (vec4(normalize(vNormal + vec3(0.0, 1e-4, 0.0)), 0.0) * viewMatrix).y;
        float leafTop = smoothstep(0.5, 1.0, uPropTop.a) * smoothstep(0.55, 1.15, leafUp * 0.8 + (leafCol.g - 0.16) * 2.4 + 0.45 * sin(vLeafAt.x * 3.1 + vLeafAt.y * 5.3) * sin(vLeafAt.z * 3.7));
        diffuseColor.rgb = mix(leafRgb, uPropTop.rgb, leafTop * 0.85);`,
      )
      // 葉は球の法線で丸く照らす。裏を見ても向きを返さない
      .replace('#include <normal_fragment_begin>', SAFE_NORMAL.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      .replace('#include <lights_fragment_maps>', WORLD_LIGHT_FRAGMENT('vLeafAt', '1.0'))
      // 葉は光を通すので、裏から照らされた面も明るくする
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 板1枚の葉に照り返しを付けると、木全体が白く粉を吹いて見える
        reflectedLight.directSpecular *= 0.25;
        reflectedLight.indirectSpecular *= 0.4;
        #if NUM_DIR_LIGHTS > 0
          reflectedLight.directDiffuse += directionalLights[0].color * diffuseColor.rgb * RECIPROCAL_PI
            * max(0.0, -dot(geometryNormal, directionalLights[0].direction)) * vec3(0.42, 0.5, 0.22);
        #endif`);
  };
  const leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  leafDepth.defines = { USE_UV: '' };
  leafDepth.customProgramCacheKey = () => 'world-leaves-depth';
  leafDepth.onBeforeCompile = (shader) => {
    shader.uniforms.uLeafMap = uLeafMap;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uLeafMap;')
      .replace('#include <map_fragment>', 'if (texture2D(uLeafMap, vUv).a < 0.42) discard;');
  };
  return {
    solid, leaf, leafDepth, time,
    use: (textures) => {
      own.uPropColor.value = textures.color.texture;
      own.uPropRelief.value = textures.relief?.texture ?? null;
    },
    dispose: () => {
      solid.dispose();
      leaf.dispose();
      leafDepth.dispose();
    },
  };
}

/** 葉やデカールの1枚絵。読めるまでは透明なので、何も描かれない */
export function loadSheet(renderer: THREE.WebGLRenderer, name: string, tier: GraphicsQuality, mipmaps = true): Sheet {
  const anisotropy = Math.min(ANISOTROPY[tier], renderer.capabilities.getMaxAnisotropy());
  return sharedSheet(`${name}:${anisotropy}:${mipmaps}`, () => loadBitmap(name), (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false;
    texture.premultiplyAlpha = false;
    texture.generateMipmaps = mipmaps;
    texture.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
    texture.anisotropy = anisotropy;
  });
}
