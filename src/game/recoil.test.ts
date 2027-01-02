import { describe, expect, it } from 'vitest';
import { CameraRecoil, RecoilTracker, type RecoilStep } from './recoil';

const pattern = [
  { yaw: 0, pitch: 0.01 },
  { yaw: 0.002, pitch: 0.008 },
  { yaw: 0.004, pitch: 0.006 },
];

describe('RecoilTracker', () => {
  it('パターンに沿って進み、末尾以降は末尾を繰り返す', () => {
    const tracker = new RecoilTracker(pattern);
    expect([0, 1, 2, 3].map(() => tracker.kick())).toEqual([pattern[0], pattern[1], pattern[2], pattern[2]]);
  });

  it('繰り返す所を決めると、そこから先を回る', () => {
    const tracker = new RecoilTracker(pattern, 1);
    expect([0, 1, 2, 3, 4].map(() => tracker.kick())).toEqual([
      pattern[0], pattern[1], pattern[2], pattern[1], pattern[2],
    ]);
  });

  it('resetで先頭に戻る', () => {
    const tracker = new RecoilTracker(pattern);
    tracker.kick();
    tracker.kick();
    tracker.reset();
    expect(tracker.kick()).toEqual(pattern[0]);
  });

  it('空のパターンは拒否する', () => {
    expect(() => new RecoilTracker([])).toThrow();
  });
});

describe('CameraRecoil', () => {
  const DT = 1 / 120;
  const STEP: RecoilStep = { yaw: 0.001, pitch: 0.005 };

  /** 10発撃ち、撃っている間は毎コマ pull だけ自分で下げ、1秒待つ。照準の高さの記録を返す */
  function fire(pull: number): { peak: number; end: number; low: number } {
    const recoil = new CameraRecoil();
    let pitch = 0;
    let peak = 0;
    let low = 0;
    for (let i = 0; i < 220; i += 1) {
      const firing = i < 100;
      if (firing && i % 10 === 0) recoil.kick(STEP, 6, 0.083);
      if (firing && pull) {
        recoil.steer(0, -pull);
        pitch -= pull;
      }
      pitch += recoil.update(DT).pitch;
      peak = Math.max(peak, pitch);
      low = Math.min(low, pitch);
    }
    return { peak, end: pitch, low };
  }

  it('跳ねは1コマで飛ばさず、50ms以内に入れ切る', () => {
    const recoil = new CameraRecoil();
    recoil.kick(STEP, 6, 0.083);
    const first = recoil.update(DT).pitch;
    let total = first;
    for (let i = 0; i < 5; i += 1) total += recoil.update(DT).pitch;
    expect(first).toBeLessThan(STEP.pitch * 0.6);
    expect(total).toBeGreaterThan(STEP.pitch * 0.9);
  });

  it('何もしなければ、撃つ前の所へ戻る', () => {
    const { peak, end } = fire(0);
    expect(peak).toBeGreaterThan(0.02);
    expect(Math.abs(end)).toBeLessThan(peak * 0.02);
  });

  it('自分で抑えた分は戻さない(照準が的の下へ落ちない)', () => {
    // 反動とちょうど釣り合う引き方
    const { end, low } = fire(STEP.pitch / 10);
    expect(Math.abs(end)).toBeLessThan(0.006);
    expect(low).toBeGreaterThan(-0.006);
  });

  it('長く撃っても、上がる量は頭打ちになる', () => {
    const recoil = new CameraRecoil();
    const at: number[] = [];
    let pitch = 0;
    for (let i = 0; i < 1200; i += 1) {
      if (i % 10 === 0) recoil.kick(STEP, 6, 0.083);
      pitch += recoil.update(DT).pitch;
      if (i === 599 || i === 1199) at.push(pitch);
    }
    expect(at[1]! - at[0]!).toBeLessThan(0.002);
  });
});
