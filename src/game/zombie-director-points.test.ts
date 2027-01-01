import { describe, expect, it } from 'vitest';
import { ZombieDirector, type ZombieHost } from './zombie-director';

const director = () => new ZombieDirector({ config: { mode: 'ffa' } } as unknown as ZombieHost);

describe('ゾンビの獲得ポイント', () => {
  it('実際に加算した額を返す(2倍中は2倍)', () => {
    const d = director();
    expect(d.addZombiePoints(60)).toBe(60);
    d.zombieDoublePointsTimer = 10;
    expect(d.addZombiePoints(60)).toBe(120);
    expect(d.zombiePoints).toBe(180);
  });

  it('加算を止めている間は0を返す', () => {
    const d = director();
    d.zombieNukeSuppressPoints = true;
    expect(d.addZombiePoints(60)).toBe(0);
    expect(d.zombiePoints).toBe(0);
  });

  it('累計は買い物で減らない', () => {
    const d = director();
    d.addZombiePoints(500);
    d.zombiePoints -= 400;
    expect(d.zombiePoints).toBe(100);
    expect(d.zombiePointsEarned).toBe(500);
  });
});
