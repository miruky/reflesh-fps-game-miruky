// main.ts の画面遷移のうち、DOM や試合の中身に触れずに決まる判定。
export type AppMode = 'menu' | 'playing' | 'paused' | 'result' | 'finalkillcam' | 'photo';

// ポインタロックが無いままでは視点も射撃も一時停止もできないので止める。パッドはロック無しで遊べる
export function shouldPauseUnlocked(state: {
  mode: AppMode;
  locked: boolean;
  gamepad: boolean;
  matchOver: boolean;
}): boolean {
  return state.mode === 'playing' && !state.locked && !state.gamepad && !state.matchOver;
}

// 画面のクリックでロックを取り直してよいか
export function canRelock(mode: AppMode, locked: boolean, matchOver: boolean): boolean {
  return (mode === 'playing' || mode === 'photo') && !locked && !matchOver;
}

// 再読み込みやタブを閉じる操作を確認する場面(試合が失われる間)
export function guardsUnload(mode: AppMode): boolean {
  return mode !== 'menu' && mode !== 'result';
}

// 同じ任務の再挑戦は前回の選択を引き継ぐ。別の任務へは持ち越さない
export function carryMissionChoice<T>(
  sameMission: boolean,
  next: T | undefined,
  previous: T | undefined,
): T | undefined {
  return next ?? (sameMission ? previous : undefined);
}
