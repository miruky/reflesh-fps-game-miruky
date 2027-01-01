import * as THREE from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAWeightsShader } from 'three/addons/shaders/SMAAShader.js';
import { HALF_GLSL } from './grade';
import { POSTFX_GLSL, type PostFXPass } from './postfx';

// 画面いっぱいの half float を書いて読み直す往復が、後処理のGPU時間のほとんどを占める(計算は軽い)。
// そこで計算式と順番は three の UnrealBloom / SMAA / Output のまま、描画の回数と1画素の重さだけを減らす。
// 使える環境は render-budget.ts の isMergedPostRendererLabel が決める。

type Uniforms = Record<string, THREE.IUniform>;

/** 準備中に一度描いておく組。描画先の形式ごとに別のパイプラインになるので、行き先も持つ。 */
export type PrewarmDraw = readonly [THREE.Material, THREE.WebGLRenderTarget | null];

const BLUR_X = new THREE.Vector2(1, 0);
const BLUR_Y = new THREE.Vector2(0, 1);

/** 半解像の bloom。 */
export class BloomPass extends UnrealBloomPass {
  private detached = false;

  /**
   * 場面へ加算するフル解像の描画をやめ、画像だけを作る。足すのは受け取った側(GradePass)で行う。
   * 加算の強さは alpha に入っている。
   */
  detach(): THREE.Texture {
    this.detached = true;
    return this.renderTargetsHorizontal[0]!.texture;
  }

  // EffectComposer はフル解像で呼んでくるので、ここで半分にする
  override setSize(width: number, height: number): void {
    super.setSize(Math.ceil(width * 0.5), Math.ceil(height * 0.5));
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    if (!this.detached) {
      super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      return;
    }
    (this.highPassUniforms as Uniforms).tDiffuse!.value = readBuffer.texture;
    this.draw(renderer, this.materialHighPassFilter, this.renderTargetBright);
    let input = this.renderTargetBright;
    for (let i = 0; i < this.nMips; i += 1) {
      const blur = this.separableBlurMaterials[i]!;
      const h = this.renderTargetsHorizontal[i]!;
      const v = this.renderTargetsVertical[i]!;
      blur.uniforms.colorTexture!.value = input.texture;
      blur.uniforms.direction!.value = BLUR_X;
      this.draw(renderer, blur, h);
      blur.uniforms.colorTexture!.value = h.texture;
      blur.uniforms.direction!.value = BLUR_Y;
      this.draw(renderer, blur, v);
      input = v;
    }
    this.compositeMaterial.uniforms.bloomRadius!.value = this.radius;
    this.draw(renderer, this.compositeMaterial, this.renderTargetsHorizontal[0]!);
  }

  prewarm(): PrewarmDraw[] {
    const rt = this.renderTargetBright;
    return [this.materialHighPassFilter, ...this.separableBlurMaterials, this.compositeMaterial].map(
      (m) => [m, rt] as const,
    );
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    material: THREE.Material,
    target: THREE.WebGLRenderTarget,
  ): void {
    this.fsQuad.material = material;
    renderer.setRenderTarget(target);
    this.fsQuad.render(renderer);
  }
}

// SMAAWeightsShader の頂点シェーダと同じ varying
const VERTEX = /* glsl */ `
in vec3 position;
in vec2 uv;
uniform vec2 resolution;
out vec2 vUv;
out vec2 vPixcoord;
out vec4 vOffset[3];
void main() {
  vUv = uv;
  vPixcoord = uv / resolution;
  vOffset[0] = uv.xyxy + resolution.xyxy * vec4(-0.25, 0.125, 1.25, 0.125);
  vOffset[1] = uv.xyxy + resolution.xyxy * vec4(-0.125, 0.25, -0.125, -1.25);
  vOffset[2] = vec4(vOffset[0].xz, vOffset[1].yw) + vec4(-2.0, 2.0, -2.0, 2.0) * resolution.xxyy * 8.0;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D tColor; // rg
uniform sampler2D tBlue; // b
vec3 colorAt(ivec2 p) {
  p = clamp(p, ivec2(0), textureSize(tColor, 0) - 1);
  return vec3(texelFetch(tColor, p, 0).rg, texelFetch(tBlue, p, 0).r);
}
`;

// vPixcoord と、両側へたどり始める位置(vOffset)の組。たどる向きの座標は隣の画素と同じはずだが、
// varying の補間は画素によって1ulp違い、SMAA の距離の平方根がそれを拡大する。輪郭の画像に下位2bitを
// 残しておき、隣の画素の値を自分の値から正確に復元する。
const STARTS_GLSL = /* glsl */ `
// 輪郭がある画素は1〜64、無い画素は0
float packStarts(vec3 v) {
  ivec3 k = floatBitsToInt(v) & 3;
  return float(1 + k.x + k.y * 4 + k.z * 16) / 255.0;
}
vec3 unpackStarts(float packed, vec3 own) {
  int k = int(packed * 255.0 + 0.5) - 1;
  ivec3 bits = floatBitsToInt(own);
  return intBitsToFloat(bits + ((ivec3(k, k >> 2, k >> 4) - bits + 1) & 3) - 1);
}
`;

// SMAAEdgesShader と同じ判定
const EDGES_FRAGMENT = /* glsl */ `${HEADER}
uniform vec2 resolution;
in vec2 vPixcoord;
in vec4 vOffset[3];
out vec2 outEdges;
${STARTS_GLSL}
float delta(vec3 c, ivec2 p) {
  vec3 t = abs(c - colorAt(p));
  return max(max(t.r, t.g), t.b);
}
void main() {
  outEdges = vec2(0.0);
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 c = colorAt(p);
  vec2 d = vec2(delta(c, p + ivec2(-1, 0)), delta(c, p + ivec2(0, 1)));
  vec2 edges = step(vec2(0.1), d);
  if (edges.x + edges.y == 0.0) return;
  float m = max(d.x, d.y);
  m = max(m, delta(c, p + ivec2(1, 0)));
  m = max(m, delta(c, p + ivec2(0, -1)));
  m = max(m, delta(c, p + ivec2(-2, 0)));
  m = max(m, delta(c, p + ivec2(0, 2)));
  // r は左の辺で縦に、g は上の辺で横にたどる
  outEdges = edges * step(0.5 * m, d) * vec2(
    packStarts(vec3(vPixcoord.y, vOffset[1].yw)),
    packStarts(vec3(vPixcoord.x, vOffset[0].xz))
  );
}`;

// SMAAWeightsShader の輪郭をたどる関数は、three のものをそのまま使う(tDiffuse は輪郭の画像)。
// 輪郭を読む所だけは edgesAt に替える
const SMAA_LIB = SMAAWeightsShader.fragmentShader
  .split('vec4 SMAABlendingWeightCalculationPS')[0]!
  .replaceAll('texture2D( edgesTex, texcoord, 0.0 )', 'edgesAt( texcoord )');

// SMAA の2段目(重み)と3段目(混ぜる)と Output を1回で行う。輪郭に触れない画素は色を読んで表示の
// 変換をするだけで終わる。重みは自分と下と右の画素のぶんが要るので、輪郭の上でだけ求める。
// 隣の画素の重みも、輪郭の画像から復元した位置でたどるので、元の2段目と同じ値になる。
const RESOLVE_FRAGMENT = /* glsl */ `${HEADER}
#define varying in
#define texture2D(image, uv, lod) textureLod(image, uv, lod)
vec2 edgesAt(vec2 uv);
${SMAA_LIB}
out vec4 outColor;
#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>
${HALF_GLSL}
${STARTS_GLSL}
#ifdef USE_POSTFX
${POSTFX_GLSL}
#endif

vec2 isEdge(ivec2 p) {
  return step(1e-4, texelFetch(tDiffuse, clamp(p, ivec2(0), textureSize(tDiffuse, 0) - 1), 0).rg);
}
// 元の輪郭画像(half)を線形補間で読んだ値。重みは8bit、結果は half への四捨五入(grade.ts の mixHalf と
// 同じ規則)。8bitの画像を GPU に補間させると精度が足りず、探索の表を引く位置がずれる。
vec2 edgesAt(vec2 uv) {
  vec2 t = uv * vec2(textureSize(tDiffuse, 0)) - 0.5;
  ivec2 i = ivec2(floor(t));
  vec2 f = (t - vec2(i)) * 256.0;
  f = floor(f) + step(0.5, fract(f));
  vec2 v = ((isEdge(i) * (256.0 - f.x) + isEdge(i + ivec2(1, 0)) * f.x) * (256.0 - f.y)
    + (isEdge(i + ivec2(0, 1)) * (256.0 - f.x) + isEdge(i + ivec2(1, 1)) * f.x) * f.y) / 65536.0;
  return uintBitsToFloat((floatBitsToUint(v) + 0x1000u) & 0xffffe000u);
}

// 上の辺の重み(元の rg)。y は画素のずれ、at はその画素の vPixcoord.x とたどり始める位置
vec2 weightTop(float y, vec3 at) {
  vec2 d;
  vec2 c = vec2(SMAASearchXLeft(tDiffuse, tSearch, vec2(at.y, vOffset[0].y + y), vOffset[2].x), vOffset[1].y + y);
  d.x = c.x;
  float e1 = edgesAt(c).r;
  c.x = SMAASearchXRight(tDiffuse, tSearch, vec2(at.z, vOffset[0].w + y), vOffset[2].y);
  d.y = c.x;
  d = d / resolution.x - at.x;
  c.y -= resolution.y;
  // three の SMAASampleLevelZeroOffset は float(ivec2(1, 0)) を掛けるので、縦にも1画素ずれる
  float e2 = edgesAt(c + resolution).r;
  return toHalf(SMAAArea(tArea, sqrt(abs(d)), e1, e2, 0.0));
}
// 左の辺の重み(元の ba)。x は画素のずれ、at はその画素の vPixcoord.y とたどり始める位置
vec2 weightLeft(float x, vec3 at) {
  vec2 d;
  vec2 c = vec2(vOffset[0].x + x, SMAASearchYUp(tDiffuse, tSearch, vec2(vOffset[1].x + x, at.y), vOffset[2].z));
  d.x = c.y;
  float e1 = edgesAt(c).g;
  c.y = SMAASearchYDown(tDiffuse, tSearch, vec2(vOffset[1].z + x, at.z), vOffset[2].w);
  d.y = c.y;
  d = d / resolution.y - at.x;
  c.y -= resolution.y;
  float e2 = edgesAt(c).g; // 同じ理由で、こちらはずれない
  return toHalf(SMAAArea(tArea, sqrt(abs(d)), e1, e2, 0.0));
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 right = ivec2(min(p.x + 1, textureSize(tDiffuse, 0).x - 1), p.y);
  ivec2 below = ivec2(p.x, max(p.y - 1, 0));
  vec3 c = colorAt(p);
  vec2 e = texelFetch(tDiffuse, p, 0).rg;
  float eRight = texelFetch(tDiffuse, right, 0).r;
  float eBelow = texelFetch(tDiffuse, below, 0).g;
  if (e.r + e.g + eRight + eBelow > 0.0) {
    vec4 a = vec4(0.0);
    vec3 atX = vec3(vPixcoord.x, vOffset[0].xz);
    vec3 atY = vec3(vPixcoord.y, vOffset[1].yw);
    if (e.g > 0.0) a.x = weightTop(0.0, atX).r;
    if (eBelow > 0.0) a.y = weightTop(float(below.y - p.y) * resolution.y, unpackStarts(eBelow, atX)).g;
    if (e.r > 0.0) a.z = weightLeft(0.0, atY).r;
    if (eRight > 0.0) a.w = weightLeft(float(right.x - p.x) * resolution.x, unpackStarts(eRight, atY)).g;
    if (a.x + a.y + a.z + a.w >= 1e-5) {
      vec2 o = vec2(a.w > a.z ? a.w : -a.z, a.y > a.x ? -a.y : a.x);
      if (abs(o.x) > abs(o.y)) o.y = 0.0;
      else o.x = 0.0;
      float s = max(abs(o.x), abs(o.y));
      vec3 mixed = mix(pow(c, vec3(2.2)), pow(colorAt(p + ivec2(sign(o))), vec3(2.2)), s);
      c = toHalf(pow(mixed, vec3(1.0 / 2.2)));
    }
  }
  // main.ts の toneMapping と outputColorSpace に合わせる
  outColor = sRGBTransferOETF(vec4(NeutralToneMapping(c), 1.0));
  #ifdef USE_POSTFX
  outColor.rgb = postfx(toHalf(outColor.rgb));
  #endif
}`;

/** SMAA と Output をまとめた最後の段。入力は GradePass か DOF が {@link input} へ直接書く。 */
export class SmaaOutputPass extends SMAAPass {
  /** HDRの色。使わない alpha の帯域を省くため rg と b の2枚に分ける(half float の精度はそのまま)。 */
  readonly input: THREE.WebGLRenderTarget;
  /** 続く PostFX。隣の画素を読まないコマは、この段でまとめて計算する。 */
  postfx: PostFXPass | null = null;
  private readonly uniforms: Uniforms;
  private readonly edges: THREE.RawShaderMaterial;
  private readonly resolve: THREE.RawShaderMaterial;
  private resolvePostfx: THREE.RawShaderMaterial | null = null;

  constructor(width: number, height: number) {
    super(width, height);
    this.input = new THREE.WebGLRenderTarget(width, height, {
      count: 2,
      type: THREE.HalfFloatType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    const [color, blue] = this.input.textures as [THREE.Texture, THREE.Texture];
    color.format = THREE.RGFormat;
    blue.format = THREE.RedFormat;
    this.edgesRT = new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RGFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    this.uniforms = {
      tColor: { value: color },
      tBlue: { value: blue },
      tDiffuse: { value: this.edgesRT.texture },
      tArea: { value: this.areaTexture },
      tSearch: { value: this.searchTexture },
      resolution: { value: new THREE.Vector2(1 / width, 1 / height) },
      toneMappingExposure: { value: 1 },
    };
    this.edges = this.material('SmaaEdges', EDGES_FRAGMENT, this.uniforms);
    this.resolve = this.material('SmaaOutput', RESOLVE_FRAGMENT, this.uniforms);
  }

  /** PostFX をまとめられるようにする。uniform は PostFXPass と共有する。 */
  attachPostfx(pass: PostFXPass): void {
    this.postfx = pass;
    const own = pass.uniforms as Uniforms;
    this.resolvePostfx = this.material('SmaaOutputPostFX', RESOLVE_FRAGMENT, {
      ...own,
      ...this.uniforms,
    });
    this.resolvePostfx.defines.USE_POSTFX = '';
  }

  override setSize(width: number, height: number): void {
    super.setSize(width, height);
    this.input.setSize(width, height);
    (this.uniforms.resolution!.value as THREE.Vector2).set(1 / width, 1 / height);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
  ): void {
    const fx = this.postfx;
    const merge = fx !== null && fx.enabled && !fx.needsNeighbors;
    if (fx) fx.merged = merge;
    const screen = this.renderToScreen || merge;
    this.needsSwap = !screen;
    this.uniforms.toneMappingExposure!.value = renderer.toneMappingExposure;
    this.draw(renderer, this.edges, this.edgesRT);
    this.draw(renderer, merge ? this.resolvePostfx! : this.resolve, screen ? null : writeBuffer);
  }

  prewarm(buffer: THREE.WebGLRenderTarget): PrewarmDraw[] {
    const draws: PrewarmDraw[] = [
      [this.edges, this.edgesRT],
      [this.resolve, buffer],
      [this.resolve, null],
    ];
    if (this.resolvePostfx) draws.push([this.resolvePostfx, null]);
    return draws;
  }

  override dispose(): void {
    super.dispose();
    this.input.dispose();
    this.edges.dispose();
    this.resolve.dispose();
    this.resolvePostfx?.dispose();
  }

  private material(name: string, fragmentShader: string, uniforms: Uniforms): THREE.RawShaderMaterial {
    return new THREE.RawShaderMaterial({
      name,
      glslVersion: THREE.GLSL3,
      defines: { ...SMAAWeightsShader.defines },
      uniforms,
      vertexShader: VERTEX,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.NoBlending,
    });
  }

  private draw(
    renderer: THREE.WebGLRenderer,
    material: THREE.Material,
    target: THREE.WebGLRenderTarget | null,
  ): void {
    this.fsQuad.material = material;
    renderer.setRenderTarget(target);
    this.fsQuad.render(renderer);
  }
}

interface Prewarmable {
  prewarm?(buffer: THREE.WebGLRenderTarget): PrewarmDraw[];
}

/**
 * 後処理のプログラムとパイプラインを準備中に作る。普段は通らない組(被弾中の PostFX、ADS中の DOF)も
 * 含めるので、試合中に初めて使うコマで止まらない。画面へは左下の1画素にだけ描く。
 */
export async function prewarmPostChain(
  renderer: THREE.WebGLRenderer,
  composer: EffectComposer,
  alive: () => boolean,
): Promise<void> {
  const draws = composer.passes.flatMap(
    (pass) => (pass as Prewarmable).prewarm?.(composer.writeBuffer) ?? [],
  );
  const camera = new THREE.Camera();
  const mesh = new THREE.Mesh(new THREE.BufferGeometry());
  const saved = renderer.getRenderTarget();
  const compiling = draws.map(([material, target]) => {
    mesh.material = material;
    renderer.setRenderTarget(target);
    return renderer.compileAsync(mesh, camera);
  });
  renderer.setRenderTarget(saved);
  await Promise.all(compiling);
  if (!alive()) return; // 準備中に試合が破棄された

  const quad = new FullScreenQuad();
  const scissor = renderer.getScissor(new THREE.Vector4());
  const scissorTest = renderer.getScissorTest();
  renderer.setScissor(0, 0, 1, 1);
  renderer.setScissorTest(true);
  for (const [material, target] of draws) {
    quad.material = material;
    renderer.setRenderTarget(target);
    quad.render(renderer);
  }
  renderer.setRenderTarget(saved);
  renderer.setScissor(scissor);
  renderer.setScissorTest(scissorTest);
}
