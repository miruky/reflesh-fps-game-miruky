import { afterEach, describe, expect, it, vi } from 'vitest';
import { SoundKit } from './audio';

// 接続先と停止だけを記録する最小の AudioContext
function fakeAudio() {
  const destination = { connect: () => undefined, disconnect: () => undefined };
  const toDestination: { gain: { value: number } }[] = [];
  const oscillators: { stopped: boolean }[] = [];
  const param = () => ({
    value: 1,
    setValueAtTime(v: number) {
      this.value = v;
    },
    cancelScheduledValues: () => undefined,
  });
  const node = () => ({
    connect(target: unknown) {
      if (target === destination) toDestination.push(this as unknown as { gain: { value: number } });
    },
    disconnect: () => undefined,
  });
  const ctx = {
    currentTime: 0,
    createGain: () => ({ ...node(), gain: param() }),
    createBiquadFilter: () => ({ ...node(), type: '', frequency: param() }),
    createOscillator: () => {
      const osc = {
        ...node(),
        type: '',
        frequency: param(),
        stopped: false,
        start: () => undefined,
        stop() {
          this.stopped = true;
        },
      };
      oscillators.push(osc);
      return osc;
    },
  };
  const kit = new SoundKit();
  Object.assign(kit as unknown as Record<string, unknown>, { ctx, ambBus: destination });
  return { kit, toDestination, oscillators };
}

describe('試合の後に残る音', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('一時停止中は雷帝オーラが無音になり、再開で戻る', () => {
    const { kit, toDestination } = fakeAudio();
    kit.setRaiteiAura(true);
    kit.pauseCombatLoops(true);
    expect(toDestination.map((n) => n.gain.value)).toEqual([0]);
    kit.pauseCombatLoops(false);
    expect(toDestination.map((n) => n.gain.value)).toEqual([1]);
  });

  it('stopCombatLoops は群れの声・遠方の砲声・心音・オーラを止める', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    const { kit, oscillators } = fakeAudio();
    const finalize = vi.fn();
    Object.assign(kit as unknown as Record<string, unknown>, { hordeBed: { finalize } });
    kit.startDistantBattle();
    kit.setDarkEmperorAura(true);
    kit.setRaiteiAura(true);

    kit.stopCombatLoops();

    expect(finalize).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(oscillators.length).toBeGreaterThan(0);
    expect(oscillators.every((osc) => osc.stopped)).toBe(true);
  });
});

describe('止められた出力先', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('画面へ戻った時と、次の操作で起こし直す', () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    const { kit } = fakeAudio();
    const resume = vi.fn(() => Promise.resolve());
    const ctx = Object.assign((kit as unknown as { ctx: Record<string, unknown> }).ctx, { state: 'running', resume });
    kit.ensure();
    kit.ensure();
    win.dispatchEvent(new Event('pointerdown'));
    expect(resume).not.toHaveBeenCalled();

    ctx.state = 'interrupted';
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(resume).not.toHaveBeenCalled();
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(resume).toHaveBeenCalledTimes(1);
    win.dispatchEvent(new Event('keydown'));
    expect(resume).toHaveBeenCalledTimes(2);
  });
});
