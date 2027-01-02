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

describe('キーだけで進めた時のメニューの音', () => {
  it('タイトルを抜けた最初のキーで鳴り始める', () => {
    const sounds = { ensure: vi.fn(), menuBgmStart: vi.fn() };
    const proto = Menu2.prototype as unknown as { startAudio(): void; onKey(ev: object): void };
    const menu = { root: { hidden: false }, loading: () => false, active: { id: 'hub' }, audioOn: false, sounds, startAudio: proto.startAudio };
    proto.onKey.call(menu, { key: 'Escape', defaultPrevented: true });
    expect(sounds.ensure).not.toHaveBeenCalled();
    proto.onKey.call(menu, { key: 'Enter', defaultPrevented: true });
    proto.onKey.call(menu, { key: 'Enter', defaultPrevented: true });
    expect(sounds.ensure).toHaveBeenCalledTimes(1);
    expect(sounds.menuBgmStart).toHaveBeenCalledTimes(1);
  });
});

describe('メニューのタブ', () => {
  it('CapsLock が入っていても Q と E で替わる', () => {
    vi.stubGlobal('HTMLInputElement', class {});
    const stepTab = vi.fn();
    const proto = Menu2.prototype as unknown as { onKey(ev: object): void };
    const menu = { root: { hidden: false }, loading: () => false, active: { id: 'hub' }, startAudio: () => undefined, stepTab };
    proto.onKey.call(menu, { key: 'Q', code: 'KeyQ' });
    proto.onKey.call(menu, { key: 'E', code: 'KeyE' });
    vi.unstubAllGlobals();
    expect(stepTab.mock.calls).toEqual([[-1], [1]]);
  });
});
