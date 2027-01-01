import {
  GLSL3,
  MathUtils,
  Vector2,
  Vector3,
  type Material,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import type { Pass } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { GradeParams } from '../game/stage';

// Apple GPU が half float の中間バッファへ書く時と同じ丸め(0方向への切り捨て)。描画をまとめて
// 中間バッファを省いても、前と同じ画素の値になるようにする。
export const HALF_GLSL = /* glsl */ `
vec2 toHalf(vec2 v) { return uintBitsToFloat(floatBitsToUint(v) & 0xffffe000u); }
vec3 toHalf(vec3 v) { return uintBitsToFloat(floatBitsToUint(v) & 0xffffe000u); }
`;

// ── 映画的カラーグレード(フルスクリーンポスト) ──
// composer 順: Render → Bloom → Grade → SMAA+Output。Grade は Output(Neutral+sRGB)
// より前段=線形HDR空間で走る。ムード別の色調(ティント/コントラスト/彩度)、周辺減光(ビネット)、
// レンズの色収差、フィルムグレインを一括で乗せてフィールドごとの「作品性」を作る。
export const GRADE_SHADER = {
  name: 'HibanaGrade',
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec3 uTint;
    uniform float uContrast;
    uniform float uSat;
    uniform float uVignette;
    uniform float uVignetteR;
    uniform float uGrain;
    uniform float uChroma;
    uniform float uTealOrange;
    uniform float uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;
    // 2枚組の描画先(rg と b)なら使わない alpha の帯域が要らない。1枚の描画先なら outColor だけが残る
    layout(location = 0) out highp vec4 outColor;
    layout(location = 1) out highp float outBlue;

    #ifdef USE_BLOOM
    uniform sampler2D tBloom;
    ${HALF_GLSL}
    // 場面の1画素に bloom を足した値
    vec3 lit(ivec2 p) {
      ivec2 size = textureSize(tDiffuse, 0);
      p = clamp(p, ivec2(0), size - 1);
      vec4 b = texture2D(tBloom, vUv + vec2(p - ivec2(gl_FragCoord.xy)) / vec2(size));
      return toHalf(texelFetch(tDiffuse, p, 0).rgb + b.rgb * b.a);
    }
    // half のテクスチャの線形補間と同じ計算。p は左下、右下、左上、右上で、f は 1/256 単位の位置。
    // Apple GPU は4つの積を最大の桁から17bitで切って足し、四捨五入で half にする(実測で全て一致)。
    float mixHalf(vec4 p, uvec2 f) {
      uvec2 h = uvec2(packHalf2x16(p.xy), packHalf2x16(p.zw));
      uvec4 v = uvec4(h.x & 0xffffu, h.x >> 16, h.y & 0xffffu, h.y >> 16);
      uvec4 w = uvec4(256u - f.x, f.x, 256u - f.x, f.x) * uvec4(uvec2(256u - f.y), uvec2(f.y));
      ivec4 e = ivec4(v >> 10);
      uvec4 m = ((v & 1023u) | 1024u) * w * uvec4(greaterThan(e, ivec4(0)));
      ivec4 top = (e + ivec4(floatBitsToUint(vec4(w)) >> 23) - 127) * ivec4(greaterThan(m, uvec4(0u)));
      int t = max(max(top.x, top.y), max(top.z, top.w));
      ivec4 s = e - t + 7;
      m = (m << uvec4(max(s, 0))) >> uvec4(clamp(-s, 0, 31));
      uint sum = m.x + m.y + m.z + m.w;
      if (sum == 0u) return 0.0;
      int r = int(floatBitsToUint(float(sum)) >> 23) - 137;
      sum = ((sum + (1u << uint(r - 1))) >> uint(r)) << uint(r);
      return float(sum) * uintBitsToFloat(uint(t + 79) << 23);
    }
    // lit の結果を uv で補間して読む(色収差は1チャンネルずつ違う場所を読む)
    float litAt(vec2 uv, int channel) {
      vec2 t = uv * vec2(textureSize(tDiffuse, 0)) - 0.5;
      ivec2 i = ivec2(floor(t));
      vec2 f = (t - vec2(i)) * 256.0;
      uvec2 q = uvec2(f) + uvec2(step(0.5, fract(f)));
      return mixHalf(vec4(
        lit(i)[channel], lit(i + ivec2(1, 0))[channel],
        lit(i + ivec2(0, 1))[channel], lit(i + ivec2(1, 1))[channel]
      ), q);
    }
    #endif

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 uv = vUv;
      vec2 d = uv - 0.5;
      // レンズ色収差: 中心から放射状にRチャンネルを外、Bを内へずらす(端ほど強い)
      vec2 off = d * (uChroma / uResolution) * dot(d, d) * 4.0;
      vec3 c;
      c.r = texture2D(tDiffuse, uv + off).r;
      c.g = texture2D(tDiffuse, uv).g;
      c.b = texture2D(tDiffuse, uv - off).b;
      #ifdef USE_BLOOM
      vec4 bloom = texture2D(tBloom, uv);
      if (bloom.r + bloom.g + bloom.b > 0.0) {
        c = vec3(litAt(uv + off, 0), lit(ivec2(gl_FragCoord.xy)).g, litAt(uv - off, 2));
      }
      #endif

      // ムードティント
      c *= uTint;
      // コントラスト(18%グレーを軸に伸縮)
      c = (c - 0.18) * uContrast + 0.18;
      // 彩度
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(luma), c, uSat);
      // 同じHDRパス内で寒色の影と暖色の光を僅かに分離する。別PostFXを常時1枚
      // 回さず、立体感と素材の色分離だけを増やす。
      float shadowMask = 1.0 - smoothstep(0.08, 0.52, luma);
      float lightMask = smoothstep(0.28, 1.1, luma);
      c *= mix(vec3(1.0), vec3(0.90, 1.025, 1.065), shadowMask * uTealOrange);
      c *= mix(vec3(1.0), vec3(1.065, 1.015, 0.91), lightMask * uTealOrange);
      // 周辺減光(中央は uVignetteR まで無減光。vignetteR を高めに保ち中央を広く残す)
      float vig = smoothstep(uVignetteR, uVignetteR - 0.45, length(d));
      c *= mix(1.0, vig, uVignette);
      // フィルムグレイン(uTime を混ぜてフレーム毎に更新。reduceMotion では uTime 停止=静止粒状)
      float g = (hash(vUv * uResolution + uTime) - 0.5) * uGrain;
      c += g;

      outColor = vec4(c, 1.0);
      outBlue = c.b;
    }
  `,
};

// uTime を composer の deltaTime で自走させる ShaderPass。reduceMotion のときは
// 加算を止めてグレインを静止させる。uResolution は composer のリサイズで追従。
export class GradePass extends ShaderPass {
  /** 次に色を読む段の入力(2枚組)。無ければ composer の中間バッファへ書く。 */
  target: WebGLRenderTarget | null = null;
  /** この段が動くコマだけは、色を composer の中間バッファで渡す(DOF)。 */
  reader: Pass | null = null;
  private readonly animate: boolean;

  constructor(
    animate: boolean,
    width: number,
    height: number,
    params: GradeParams,
    tealOrange: number,
  ) {
    super({
      name: GRADE_SHADER.name,
      uniforms: {
        tDiffuse: { value: null },
        tBloom: { value: null },
        uTint: { value: new Vector3(params.tint[0], params.tint[1], params.tint[2]) },
        uContrast: { value: params.contrast },
        uSat: { value: params.saturation },
        uVignette: { value: params.vignette },
        uVignetteR: { value: params.vignetteR },
        uGrain: { value: params.grain },
        uChroma: { value: params.chroma },
        uTealOrange: { value: tealOrange },
        uTime: { value: 0 },
        uResolution: { value: new Vector2(width, height) },
      },
      vertexShader: GRADE_SHADER.vertexShader,
      fragmentShader: GRADE_SHADER.fragmentShader,
    });
    this.material.glslVersion = GLSL3;
    this.animate = animate;
  }

  /** bloom の加算をこの段で一緒に行う。 */
  set bloom(texture: Texture) {
    this.uniforms.tBloom!.value = texture;
    this.material.defines.USE_BLOOM = '';
  }

  override render(
    renderer: WebGLRenderer,
    writeBuffer: WebGLRenderTarget,
    readBuffer: WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    if (this.animate) {
      const t = this.uniforms.uTime;
      // 1000秒でラップさせて float 精度の劣化を避ける
      if (t) t.value = (t.value + deltaTime) % 1000;
    }
    const target = this.reader?.enabled ? null : this.target;
    this.needsSwap = target === null;
    super.render(renderer, target ?? writeBuffer, readBuffer, deltaTime, maskActive);
  }

  prewarm(buffer: WebGLRenderTarget): [Material, WebGLRenderTarget][] {
    return [buffer, this.target ?? buffer].map((target) => [this.material, target]);
  }

  override setSize(width: number, height: number): void {
    const r = this.uniforms.uResolution;
    if (r) (r.value as Vector2).set(width, height);
  }
}

// GradeParams から表示前段のグレードパスを生成する。
// opts.reduceMotion=true でグレインを静止、width/height はビネット/収差/グレインの
// アスペクト補正に使う(composer のリサイズでも setSize が追従)。
export function createGradePass(
  params: GradeParams,
  opts: { reduceMotion?: boolean; width?: number; height?: number; tealOrange?: number } = {},
): GradePass {
  return new GradePass(
    !opts.reduceMotion,
    opts.width ?? 1,
    opts.height ?? 1,
    params,
    MathUtils.clamp(opts.tealOrange ?? 0, 0, 1),
  );
}
