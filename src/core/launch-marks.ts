const PREFIX = 'launch:';

/** 出撃から操作できるまでの段階の印。開発者ツールの Performance と e2e/smoke.mjs が読む */
export function launchMark(step: string): void {
  performance.mark(PREFIX + step);
}

/** 前の出撃の印を消して、新しく数え始める */
export function beginLaunchMarks(): void {
  for (const entry of performance.getEntriesByType('mark')) {
    if (entry.name.startsWith(PREFIX)) performance.clearMarks(entry.name);
  }
  launchMark('click');
}
