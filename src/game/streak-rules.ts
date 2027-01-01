// ストリーク/番人/補給箱の判定(Match と StoryEngine が共有する純関数)。
import type { BotKind } from './bot';

// 番人は bot の一覧に入るが設置物。得点・順位表・占拠・爆弾・撃破目標では人として数えない
export function countsAsPerson(bot: { kind: BotKind }): boolean {
  return bot.kind !== 'turret';
}

const CRATE_OPEN_RADIUS_M = 2.5;
const CRATE_OPEN_HEIGHT_M = 2;

// 補給箱を開けられる距離。案内の表示・Eの横取り・実際の開封で同じ条件を使う。
// player は体の中心、crate は箱の底なので、高さは水平距離と分けて見る
export function canOpenCrate(
  player: { x: number; y: number; z: number },
  crate: { x: number; y: number; z: number },
): boolean {
  return (
    Math.hypot(crate.x - player.x, crate.z - player.z) <= CRATE_OPEN_RADIUS_M &&
    Math.abs(crate.y - player.y) <= CRATE_OPEN_HEIGHT_M
  );
}
