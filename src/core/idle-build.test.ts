import { describe, expect, it } from 'vitest';
import { IdleBuild } from './idle-build';

describe('IdleBuild: 待ち時間に少しずつ進める計算', () => {
  const build = (made: { count: number }) => new IdleBuild(function* () {
    made.count += 1;
    let sum = 0;
    for (let i = 1; i <= 5; i += 1) {
      sum += i;
      yield;
    }
    return sum;
  });

  it('時間が来たら休み、続きから進めて1回で作り終える', () => {
    const made = { count: 0 };
    const job = build(made);
    let t = 0;
    const clock = () => (t += 1);
    let turns = 0;
    while (!job.advance(2, clock)) turns += 1;
    expect(turns).toBeGreaterThan(1);
    expect(job.get()).toBe(15);
    expect(made.count).toBe(1);
  });

  it('進めていなくても、途中まででも、get は最後まで作る', () => {
    const made = { count: 0 };
    const job = build(made);
    job.advance(0);
    expect(job.get()).toBe(15);
    expect(job.get()).toBe(15);
    expect(made.count).toBe(1);
  });
});
