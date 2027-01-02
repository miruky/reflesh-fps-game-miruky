import type * as THREE from 'three';
import type { GraphicsQuality } from '../core/settings';

const PIXEL_BUDGET: Record<GraphicsQuality, number> = {
  low: 2_100_000,
  medium: 3_200_000,
  high: 4_200_000,
};

/** CPU で描く時の画素数。画質の設定より、1コマの速さを優先する */
const SOFTWARE_PIXEL_BUDGET = 520_000;
/** これより下げると、HUD の下の景色が読めない */
const SOFTWARE_DPR_FLOOR = 0.5;

const DPR_CAP: Record<GraphicsQuality, number> = {
  low: 1,
  medium: 1.35,
  high: 1.6,
};

const DPR_FLOOR: Record<GraphicsQuality, number> = {
  low: 0.72,
  medium: 0.8,
  high: 0.9,
};

/**
 * Retina倍率をそのまま採用せず、画面全体の実ピクセル数を上限にする。
 * 小画面では高密度を保ち、1440p/4Kでは過剰な8M〜33Mpx描画を避ける。
 */
export function resolveRenderPixelRatio(
  width: number,
  height: number,
  devicePixelRatio: number,
  tier: GraphicsQuality,
  software = false,
): number {
  const cssPixels = Math.max(1, width) * Math.max(1, height);
  if (software) return Math.max(SOFTWARE_DPR_FLOOR, Math.min(1, Math.sqrt(SOFTWARE_PIXEL_BUDGET / cssPixels)));
  const budgetRatio = Math.sqrt(PIXEL_BUDGET[tier] / cssPixels);
  const safeDeviceRatio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0
    ? devicePixelRatio
    : 1;
  return Math.max(
    DPR_FLOOR[tier],
    Math.min(safeDeviceRatio, DPR_CAP[tier], budgetRatio),
  );
}

export function isSoftwareRendererLabel(label: string): boolean {
  return /swiftshader|software|llvmpipe|softpipe|lavapipe/i.test(label);
}

export function isN8aoProblemRendererLabel(label: string): boolean {
  // n8ao 1.10.2 はANGLE Metalでbeauty targetが黒くなる組合せがある。RenderPassを
  // 基幹にした高画質互換チェーンへ切り替え、画面全体の消失を最優先で防ぐ。
  return isSoftwareRendererLabel(label) || /angle metal renderer/i.test(label);
}

/**
 * 後処理の描画をまとめた SmaaOutputPass を使えるか。まとめた計算は、中間バッファへ書く時と線形補間の丸めを
 * Apple GPU(Metal)に合わせて元の画素と一致させている。同じGPUでもOpenGL経由では丸めが違い輪郭が変わると
 * 確かめたので、一致を実測した組合せだけで使い、ほかは three の段をそのまま通す。
 */
export function isMergedPostRendererLabel(label: string): boolean {
  return /angle metal renderer: apple/i.test(label);
}

export function rendererLabel(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  if (debug) {
    const unmasked = gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    if (typeof unmasked === 'string') return unmasked;
  }
  const fallback = gl.getParameter(gl.RENDERER);
  return typeof fallback === 'string' ? fallback : '';
}

/**
 * N8AO/PCSS/GodRaysを安全に使えるレンダラか。高画質設定そのものは保持し、
 * ソフトウェア描画時だけシーンを描く基幹パスを堅牢なRenderPassへ切り替える。
 */
export function supportsAdvancedRendering(renderer: THREE.WebGLRenderer): boolean {
  return renderer.capabilities.isWebGL2 && !isSoftwareRendererLabel(rendererLabel(renderer));
}

export function supportsN8aoRendering(renderer: THREE.WebGLRenderer): boolean {
  return renderer.capabilities.isWebGL2 && !isN8aoProblemRendererLabel(rendererLabel(renderer));
}
