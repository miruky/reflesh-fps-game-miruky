import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACTIVATION_GRACE_MS, guardEarlyActivation } from './activation-guard';

const click = (target: EventTarget, detail: number): void => {
  const event = new Event('click', { cancelable: true });
  Object.defineProperty(event, 'detail', { value: detail });
  target.dispatchEvent(event);
};

describe('結果画面の誤操作よけ', () => {
  afterEach(() => vi.restoreAllMocks());

  it('表示直後のキー/パッドの決定は捨て、少し後とマウスは通す', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const button = new EventTarget();
    const onClick = vi.fn();
    guardEarlyActivation(button, new AbortController().signal);
    button.addEventListener('click', onClick);

    click(button, 0);
    expect(onClick).not.toHaveBeenCalled();
    click(button, 1);
    expect(onClick).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1000 + ACTIVATION_GRACE_MS);
    click(button, 0);
    expect(onClick).toHaveBeenCalledTimes(2);
  });
});
