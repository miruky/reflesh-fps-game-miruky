import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameLoop } from './loop';

const queue = new Map<number, FrameRequestCallback>();
let lastId = 0;
let now = 0;

// 予約されたフレームを1つ進める。予約が無ければ false
function step(): boolean {
  const next = queue.entries().next().value;
  if (!next) return false;
  queue.delete(next[0]);
  now += 20;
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
});
