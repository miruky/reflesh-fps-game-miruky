import { describe, expect, it, vi } from 'vitest';
import type { UiNav } from '../core/input';
import { Menu2 } from './menu2';

describe('出撃の準備中のメニュー', () => {
  it('パッドの戻るを受け付けない', () => {
    const backAction = vi.fn();
    const menu = {
      root: { hidden: false, getAttribute: (name: string) => (name === 'aria-busy' ? 'true' : null) },
      loading: (Menu2.prototype as unknown as { loading(): boolean }).loading,
      active: null,
      focusables: () => [],
      backAction,
    };
    Menu2.prototype.handleGamepad.call(menu as unknown as Menu2, { back: true } as UiNav);
    expect(backAction).not.toHaveBeenCalled();
  });
});
