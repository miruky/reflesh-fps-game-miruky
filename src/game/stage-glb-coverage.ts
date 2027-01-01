import type { BoxSpec } from './stage';

// tools/blender/build_all_stages.py の add_layout_shell は、LOD1 では地区に属さない
// この体積(m3)未満の箱を書き出さない。中・高画質が読むのは LOD1。
const LOD1_MIN_SHELL_VOLUME = 22;

/**
 * ステージ GLB に面が無く、切り替えた後も手続き描画で残さないと見えない壁になる当たり判定箱。
 * プロップ v2 が描く箱(skipBoxes)には使わない。
 */
export function isMissingFromStageGlb(box: BoxSpec): boolean {
  if (box.ghost || box.decor || box.legacyHorizon || box.breakable || box.glbDressing) return false;
  // 旧箱で描くプロップは一部だけ壊せる組で、GLB には組ごと焼かれていない
  if (box.prop) return true;
  if (box.district || box.landmarkId || box.visualReplacement === 'souko-roof-monitor-v1') return false;
  return box.w * box.h * box.d < LOD1_MIN_SHELL_VOLUME;
}
