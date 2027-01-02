import * as THREE from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAWeightsShader } from 'three/addons/shaders/SMAAShader.js';
import { POSTFX_GLSL, type PostFXPass } from './postfx';

// 画面いっぱいの half float を書いて読み直す往復が、後処理のGPU時間のほとんどを占める(計算は軽い)。
// そこで three の UnrealBloom / SMAA / Output と同じ計算を、少ない描画の回数と小さい画像で行う。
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
    for (const rt of [this.renderTargetBright, ...this.renderTargetsHorizontal, ...this.renderTargetsVertical]) rt.depthBuffer = false;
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

const VERTEX = /* glsl */ `
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const HEADER = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D tColor; // 表示の色
vec3 colorAt(ivec2 p) {
  return texelFetch(tColor, clamp(p, ivec2(0), textureSize(tColor, 0) - 1), 0).rgb;
}
`;

// SMAAEdgesShader と同じ判定
const EDGES_FRAGMENT = /* glsl */ `${HEADER}
out vec2 outEdges;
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
  outEdges = edges * step(0.5 * m, d); // 左の辺、上の辺
}`;

// SMAAWeightsShader の輪郭をたどる関数は、three のものをそのまま使う(tDiffuse は輪郭の画像)。
// 輪郭を読む所だけは edgesAt に替える
const SMAA_LIB = SMAAWeightsShader.fragmentShader
  .split('vec4 SMAABlendingWeightCalculationPS')[0]!
  .replaceAll('texture2D( edgesTex, texcoord, 0.0 )', 'edgesAt( texcoord )');

// SMAA の2段目(重み)と3段目(混ぜる)を1回で行い、画面へ出す。輪郭に触れない画素は色を読むだけで
// 終わる。重みは自分と下と右の画素のぶんが要るので、輪郭の上でだけ求める。
// 位置は画素の番号から求めるので、どちらの画素から計算しても同じ値になる。
const RESOLVE_FRAGMENT = /* glsl */ `${HEADER}
#define varying in
#define texture2D(image, uv, lod) textureLod(image, uv, lod)
vec2 edgesAt(vec2 uv);
${SMAA_LIB}
out vec4 outColor;
#ifdef USE_POSTFX
${POSTFX_GLSL}
#endif

// 探索は、1回の読み取りで4つの画素の輪郭を読み分けるため、線形補間の割合(1/32の倍数)を見る。
// 8bitの画像の補間は誤差が乗り、そのままでは表を引く位置がずれるので丸める
vec2 edgesAt(vec2 uv) {
  return floor(textureLod(tDiffuse, uv, 0.0).rg * 32.0 + 0.5) / 32.0;
}

// 画素 p の上の辺の重み(元の rg)
vec2 weightTop(ivec2 p) {
  vec2 at = vec2(p) + 0.5;
  vec2 end = vec2(-16.25, 17.25) + at.x;
  vec2 d;
  vec2 c = vec2(SMAASearchXLeft(tDiffuse, tSearch, (at + vec2(-0.25, 0.125)) * resolution, end.x * resolution.x), (at.y + 0.25) * resolution.y);
  d.x = c.x;
  float e1 = edgesAt(c).r;
  c.x = SMAASearchXRight(tDiffuse, tSearch, (at + vec2(1.25, 0.125)) * resolution, end.y * resolution.x);
  d.y = c.x;
  d = d / resolution.x - at.x;
  c.y -= resolution.y;
  // three の SMAASampleLevelZeroOffset は float(ivec2(1, 0)) を掛けるので、縦にも1画素ずれる
  float e2 = edgesAt(c + resolution).r;
  return SMAAArea(tArea, sqrt(abs(d)), e1, e2, 0.0);
}
// 画素 p の左の辺の重み(元の ba)
vec2 weightLeft(ivec2 p) {
  vec2 at = vec2(p) + 0.5;
  vec2 end = vec2(-15.75, 14.75) + at.y;
  vec2 d;
  vec2 c = vec2((at.x - 0.25) * resolution.x, SMAASearchYUp(tDiffuse, tSearch, (at + vec2(-0.125, 0.25)) * resolution, end.x * resolution.y));
  d.x = c.y;
  float e1 = edgesAt(c).g;
  c.y = SMAASearchYDown(tDiffuse, tSearch, (at + vec2(-0.125, -1.25)) * resolution, end.y * resolution.y);
  d.y = c.y;
  d = d / resolution.y - at.y;
  c.y -= resolution.y;
  float e2 = edgesAt(c).g; // 同じ理由で、こちらはずれない
  return SMAAArea(tArea, sqrt(abs(d)), e1, e2, 0.0);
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
    if (e.g > 0.0) a.x = weightTop(p).r;
    if (eBelow > 0.0) a.y = weightTop(below).g;
    if (e.r > 0.0) a.z = weightLeft(p).r;
    if (eRight > 0.0) a.w = weightLeft(right).g;
    if (a.x + a.y + a.z + a.w >= 1e-5) {
      vec2 o = vec2(a.w > a.z ? a.w : -a.z, a.y > a.x ? -a.y : a.x);
      if (abs(o.x) > abs(o.y)) o.y = 0.0;
      else o.x = 0.0;
      float s = max(abs(o.x), abs(o.y));
      vec3 mixed = mix(pow(c, vec3(2.2)), pow(colorAt(p + ivec2(sign(o))), vec3(2.2)), s);
      c = pow(mixed, vec3(1.0 / 2.2));
    }
  }
  #ifdef USE_POSTFX
  c = postfx(c);
  #endif
  outColor = vec4(c, 1.0);
}`;

/** SMAA の3段を2回の描画で行う最後の段。表示の色を GradePass か DOF が {@link input} へ直接書く。 */
export class SmaaOutputPass extends SMAAPass {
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
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
    });
    this.edgesRT = new THREE.WebGLRenderTarget(width, height, {
      format: THREE.RGFormat,
      depthBuffer: false,
    });
    this.uniforms = {
      tColor: { value: this.input.texture },
      tDiffuse: { value: this.edgesRT.texture },
      tArea: { value: this.areaTexture },
      tSearch: { value: this.searchTexture },
      resolution: { value: new THREE.Vector2(1 / Math.floor(width), 1 / Math.floor(height)) },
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
    // 描画倍率を掛けた大きさは端数を持つ。画像は切り捨てた大きさで作られるので、画素の番号と合わせる
    (this.uniforms.resolution!.value as THREE.Vector2).set(1 / Math.floor(width), 1 / Math.floor(height));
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
