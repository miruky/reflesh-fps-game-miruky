import { describe, expect, it } from 'vitest';
// Match本体はWebGLが要るので、match-fk-crowd-release.test.ts と同じくソースを読んで確かめる
import matchSrc from './match.ts?raw';
import typesSrc from './match-types.ts?raw';

const between = (src: string, from: string, to: string): string => {
  const start = src.indexOf(from);
  const end = src.indexOf(to, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return src.slice(start, end);
};

describe('snapshot() は入れ物を使い回す', () => {
  const body = between(matchSrc, '  snapshot(): MatchSnapshot {', '\n  private buildGunGameSnap()');
  const keys = [...between(typesSrc, 'export interface MatchSnapshot {', '\n}').matchAll(/^ {2}(\w+)\??:/gm)]
    .map((m) => m[1]!)
    // 3Dの光で見せるので、もともと渡していない
    .filter((k) => k !== 'zombiePowerUps');

  it('全項目を毎回書く(書き忘れると前のコマの値が残る)', () => {
    // 字下げ4 = 条件の中ではなく必ず通る行
    const written = [...body.matchAll(/^ {4}out\.(\w+) =/gm)].map((m) => m[1]!);
    expect([...written].sort()).toEqual([...keys].sort());
  });

  it('オブジェクトを作り直さない', () => {
    expect(body).toContain('const out = this.snapshotOut;');
    expect(body).not.toMatch(/const snapshot(: MatchSnapshot)? = \{/);
  });
});
