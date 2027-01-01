import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyProfile } from '../game/progression';
import { readLastZombiePerk } from '../ui/menu-contracts';
import { Menu2 } from '../ui2/menu2';
import { saveProfile } from './profile';
import { DEFAULT_SETTINGS, saveSettings } from './settings';
import { writeStorage } from './storage';

describe('保存できない環境', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('記録・設定・兵装の保存は例外を出さず、通知は1回だけ', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const menu = Menu2.prototype as unknown as { saveLoadout(): void };

    expect(saveProfile(emptyProfile())).toBe(false);
    expect(() => saveSettings({ ...DEFAULT_SETTINGS })).not.toThrow();
    expect(() => menu.saveLoadout.call({ selection: {} })).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('localStorage に触れただけで例外が出ても、出撃の準備が止まらない', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get: () => {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(readLastZombiePerk()).toBeNull();
      expect(writeStorage('k', 'v')).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original);
      else Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });
});
