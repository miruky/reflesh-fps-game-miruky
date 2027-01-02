import {
  GLSL3,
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

// main.ts の toneMapping と outputColorSpace に合わせた、表示の色への変換
export const DISPLAY_GLSL = /* glsl */ `
uniform float uDisplay;
#include <tonemapping_pars_fragment>
vec3 toDisplay(vec3 c) {
  return uDisplay > 0.0 ? sRGBTransferOETF(vec4(ACESFilmicToneMapping(c), 1.0)).rgb : c;
}
`;

// ── 映画的カラーグレード(フルスクリーンポスト) ──
// composer 順: Render → Bloom → Grade → SMAA → PostFX。色調は線形HDR空間で計算し、SMAA が表示の色を
// 読めるよう、最後にこの段で ACES+sRGB まで済ませる(DOF が続くコマは DOF が済ませる)。ステージ別の色調(stage-light.ts)、周辺減光、ざらつきを1回で乗せる。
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
    uniform float uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;
    layout(location = 0) out highp vec4 outColor;
    ${DISPLAY_GLSL}

    #ifdef USE_BLOOM
    uniform sampler2D tBloom;
    // 場面の1画素に bloom を足した値
    vec3 lit(ivec2 p) {
      ivec2 size = textureSize(tDiffuse, 0);
      p = clamp(p, ivec2(0), size - 1);
      vec4 b = texture2D(tBloom, vUv + vec2(p - ivec2(gl_FragCoord.xy)) / vec2(size));
      return texelFetch(tDiffuse, p, 0).rgb + b.rgb * b.a;
    }
    #endif

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      #ifdef USE_BLOOM
      vec3 c = lit(ivec2(gl_FragCoord.xy));
      #else
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      #endif

      c *= uTint;
      // 18%グレーを軸に伸び縮みさせる。引き算だと暗い所が0を割り、色が濁る
      c = 0.18 * pow(max(c, vec3(0.0)) / 0.18, vec3(uContrast));
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = max(mix(vec3(luma), c, uSat), vec3(0.0));
      // 周辺減光(中央は uVignetteR まで無減光)
      float vig = smoothstep(uVignetteR, uVignetteR - 0.45, length(vUv - 0.5));
      c *= mix(1.0, vig, uVignette);
      // フィルムのざらつき。暗い所で目立たないよう、明るさに合わせる
      c *= 1.0 + (hash(vUv * uResolution + uTime) - 0.5) * uGrain;

      outColor = vec4(toDisplay(c), 1.0);
    }
  `,
};

// uTime を composer の deltaTime で自走させる ShaderPass。reduceMotion のときは
// 加算を止めてグレインを静止させる。uResolution は composer のリサイズで追従。
export class GradePass extends ShaderPass {
  /** 表示の色を受け取る、次の段の入力。無ければ HDR のまま composer の中間バッファへ書く。 */
  target: WebGLRenderTarget | null = null;
  /** この段が動くコマだけは、色を composer の中間バッファで渡す(DOF)。 */
  reader: Pass | null = null;
  private readonly animate: boolean;

  constructor(
    animate: boolean,
    width: number,
    height: number,
    params: GradeParams,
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
        uTime: { value: 0 },
        uDisplay: { value: 0 },
        toneMappingExposure: { value: 1 },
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
    this.uniforms.uDisplay!.value = target ? 1 : 0;
    this.uniforms.toneMappingExposure!.value = renderer.toneMappingExposure;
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
// opts.reduceMotion=true でグレインを静止、width/height はグレインの
// 補正に使う(composer のリサイズでも setSize が追従)。
export function createGradePass(
  params: GradeParams,
  opts: { reduceMotion?: boolean; width?: number; height?: number } = {},
): GradePass {
  return new GradePass(
    !opts.reduceMotion,
    opts.width ?? 1,
    opts.height ?? 1,
    params,
  );
}
