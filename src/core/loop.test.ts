import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameLoop } from './loop';

const queue = new Map<number, FrameRequestCallback>();
let lastId = 0;
let now = 0;

// 予約されたフレームを1つ進める。予約が無ければ false
function step(ms = 20): boolean {
  const next = queue.entries().next().value;
  if (!next) return false;
  queue.delete(next[0]);
  now += ms;
  next[1](now);
  return true;
}

beforeEach(() => {
  queue.clear();
  now = performance.now();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queue.set((lastId += 1), cb);
    return lastId;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => queue.delete(id));
});
afterEach(() => vi.unstubAllGlobals());

describe('GameLoop', () => {
  it('render が例外を投げても次のフレームが動く', () => {
    const render = vi.fn().mockImplementationOnce(() => {
      throw new Error('boom');
    });
    new GameLoop(() => undefined, render).start();
    expect(() => step()).toThrow('boom');
    expect(step()).toBe(true);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('フレーム内で stop したら次は来ない', () => {
    const loop: GameLoop = new GameLoop(
      () => undefined,
      () => loop.stop(),
    );
    loop.start();
    expect(step()).toBe(true);
    expect(step()).toBe(false);
  });

  it('60Hzの画面では、時刻が少し揺れても毎コマちょうど1回更新する', () => {
    const update = vi.fn();
    new GameLoop(update, () => undefined).start();
    step(1000 / 60);
    update.mockClear();
    const counts: number[] = [];
    for (let i = 0; i < 60; i += 1) {
      const before = update.mock.calls.length;
      step(1000 / 60 + (i % 2 ? 0.6 : -0.6));
      counts.push(update.mock.calls.length - before);
    }
    expect(new Set(counts)).toEqual(new Set([1]));
  });

  it('速い画面では、次の更新までの割合を描画へ渡す', () => {
    const render = vi.fn();
    new GameLoop(() => undefined, render).start();
    for (let i = 0; i < 4; i += 1) step(1000 / 240);
    const ahead = render.mock.calls.map((c) => c[1] as number);
    expect(ahead.every((a) => a >= 0 && a < 1)).toBe(true);
    expect(ahead[1]! - ahead[0]!).toBeCloseTo(0.25, 2);
  });
});
