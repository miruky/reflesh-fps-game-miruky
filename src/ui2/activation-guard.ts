// 結果画面は出た直後に先頭ボタンへフォーカスが乗るので、ジャンプ(Space や ×)の連打が
// そのまま決定になる。表示してすぐのキーとパッドからの決定だけを捨てる。
export const ACTIVATION_GRACE_MS = 700;

// キーボードとパッドから起こした click は detail が 0。マウスは 1 以上
export function isEarlyActivation(clickDetail: number, sinceMountMs: number): boolean {
  return clickDetail === 0 && sinceMountMs < ACTIVATION_GRACE_MS;
}

// container はボタンの親。捕捉段階で止めるので、ボタン側の処理まで届かない
export function guardEarlyActivation(container: EventTarget, signal: AbortSignal): void {
  const mountedAt = performance.now();
  container.addEventListener(
    'click',
    (event) => {
      if (!isEarlyActivation((event as MouseEvent).detail, performance.now() - mountedAt)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    { capture: true, signal },
  );
}
