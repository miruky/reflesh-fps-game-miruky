import { describe, expect, it, vi } from 'vitest';
import { Match } from './match';

const handleGrenadeInput = (
  Match.prototype as unknown as { handleGrenadeInput(dt: number): void }
).handleGrenadeInput;

// 煙幕(長押しで起爆が早まらない)を構えている状態
function holding(down: boolean) {
  const releaseGrenade = vi.fn();
  const match = {
    config: { mode: 'tdm' },
    rcxdActive: false,
    cooking: true,
    cookTimer: 0,
    grenadeKind: 'smoke',
    player: { alive: true },
    input: { wasPressed: () => false, wasReleased: () => false, isDown: () => down },
    releaseGrenade,
  };
  handleGrenadeInput.call(match, 1 / 60);
  return releaseGrenade;
}

describe('構えた投擲物', () => {
  it('一時停止中に離した(立ち下がりが消えた)分は、再開後に投げる', () => {
    expect(holding(false)).toHaveBeenCalledTimes(1);
  });

  it('押したままなら構え続ける', () => {
    expect(holding(true)).not.toHaveBeenCalled();
  });
});
