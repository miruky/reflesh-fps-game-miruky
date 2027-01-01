import { describe, expect, it } from 'vitest';
import { AdaptiveResolution } from './adaptive-resolution';

/** 秒の列を順に入れ、段が変わった時刻と倍率を返す */
const run = (r: AdaptiveResolution, frames: Iterable<number>, clock = { ms: 10_000 }) => {
  const changes: Array<{ at: number; scale: number }> = [];
  for (const dt of frames) {
    clock.ms += dt * 1000;
    const scale = r.sample(dt, clock.ms);
    if (scale !== null) changes.push({ at: clock.ms, scale });
  }
  return changes;
};
/** 描画の重さ(秒)から、垂直同期で揃えられたコマ時間を作る */
const vsync = (hz: number, cost: number) => Math.max(1, Math.ceil(cost * hz - 1e-6)) / hz;
const repeat = (dt: number, seconds: number) => Array.from({ length: Math.round(seconds / dt) }, () => dt);
/** 解像度の段に応じた重さで動き続ける画面を模す */
const simulate = (r: AdaptiveResolution, hz: number, costByStep: number[], seconds: number, clock = { ms: 10_000 }) => {
  const changes: Array<{ at: number; scale: number }> = [];
  for (const end = clock.ms + seconds * 1000; clock.ms < end; ) {
    changes.push(...run(r, [vsync(hz, costByStep[r.step]!)], clock));
  }
  return changes;
};

describe('解像度の自動調整: 一時的な停止では下げない', () => {
  it('試合開始の準備で長い停止が続いても下げない(60Hz)', () => {
    // 実測は試合開始の20秒で90〜190msの停止が70〜80回。間隔がそれより詰まっても下げない
    for (const every of [9, 6]) {
      const frames = Array.from({ length: 600 }, (_, i) => (i % every === 0 ? 0.09 + (i % 5) * 0.025 : 1 / 60));
      expect(run(new AdaptiveResolution(), frames)).toEqual([]);
    }
  });

  it('40〜60msの短い停止が数コマに1回でも下げない', () => {
    const at = (base: number, every: number) =>
      Array.from({ length: Math.round(20 / base) }, (_, i) => (i % every === 0 ? 0.045 + (i % 3) * 0.005 : base));
    expect(run(new AdaptiveResolution(), at(1 / 60, 4))).toEqual([]);
    expect(run(new AdaptiveResolution(), at(1 / 165, 6))).toEqual([]);
  });

  it('50msのコマが続く重さは下げる', () => {
    expect(run(new AdaptiveResolution(), repeat(0.05, 4)).map((c) => c.scale)[0]).toBe(0.85);
  });

  it('タブ復帰の1回きりの停止では下げない', () => {
    const r = new AdaptiveResolution();
    expect(run(r, [...repeat(1 / 165, 5), 0.25, ...repeat(1 / 165, 5)])).toEqual([]);
  });

  it('本当に重い時は下げる(続けて遅い)', () => {
    const r = new AdaptiveResolution();
    expect(run(r, repeat(1 / 30, 4)).map((c) => c.scale)).toEqual([0.85, 0.72]);
    // 毎コマ飛び抜けて長くても、3コマ続けば停止ではなく重さとして数える
    expect(run(new AdaptiveResolution(), repeat(0.08, 4)).map((c) => c.scale)[0]).toBe(0.85);
  });

  it('60Hzで1回おきに間に合わない重さなら下げて、下げた段が保てれば留まる', () => {
    const r = new AdaptiveResolution();
    const changes = simulate(r, 60, [0.022, 0.015, 0.012], 8);
    expect(changes.map((c) => c.scale)).toEqual([0.85]);
    expect(r.step).toBe(1);
  });
});

describe('解像度の自動調整: 余裕がある時は戻す', () => {
  it('60Hzの画面でも、軽くなれば元の解像度へ戻る', () => {
    const r = new AdaptiveResolution();
    const clock = { ms: 10_000 };
    simulate(r, 60, [0.03, 0.022, 0.015], 10, clock);
    expect(r.step).toBe(2);
    simulate(r, 60, [0.012, 0.01, 0.008], 60, clock);
    expect(r.step).toBe(0);
  });

  it('165Hzの画面では3秒ほどで1段戻る', () => {
    const r = new AdaptiveResolution();
    const clock = { ms: 10_000 };
    simulate(r, 165, [0.03, 0.022, 0.015], 10, clock);
    const lowest = r.step;
    const from = clock.ms;
    const changes = simulate(r, 165, [0.005, 0.004, 0.003], 12, clock);
    expect(lowest).toBeGreaterThan(0);
    expect(r.step).toBe(0);
    expect(changes[0]!.at - from).toBeLessThan(5000);
  });

  it('戻すと重くなる画面では、戻す間隔を空けていく', () => {
    const r = new AdaptiveResolution();
    const changes = simulate(r, 60, [0.03, 0.015, 0.012], 600);
    const raises = changes.filter((c) => c.scale === 1).map((c) => c.at);
    const gaps = raises.slice(1).map((t, i) => t - raises[i]!);
    expect(gaps.length).toBeGreaterThan(1);
    expect(gaps[1]!).toBeGreaterThan(gaps[0]! * 1.5);
    expect(raises.length).toBeLessThanOrEqual(6); // 10分で最大6回
    // 失敗した時は1.5秒以内に下げ直す
    for (const at of raises) expect(changes.find((c) => c.at > at)!.at - at).toBeLessThan(1500);
  });

  it('長く軽かった後に重くなっても、下げた直後に戻さない', () => {
    const r = new AdaptiveResolution();
    const clock = { ms: 10_000 };
    simulate(r, 165, [0.005, 0.004, 0.003], 120, clock);
    const changes = simulate(r, 165, [0.03, 0.022, 0.015], 5, clock);
    expect(changes.map((c) => c.scale)).toEqual([0.85, 0.72]);
  });

  it('30fpsしか出ない画面では戻さない', () => {
    const r = new AdaptiveResolution();
    const changes = run(r, repeat(1 / 30, 120));
    expect(changes.every((c) => c.scale < 1)).toBe(true);
  });

  it('新しい試合は元の解像度から始める', () => {
    const r = new AdaptiveResolution();
    run(r, repeat(1 / 30, 4));
    r.reset();
    expect(r.step).toBe(0);
  });
});
