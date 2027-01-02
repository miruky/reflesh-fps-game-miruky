import { afterEach, describe, expect, it, vi } from 'vitest';
import { StageAirPlayer } from './air';
import { SoundBank, type BakeReply, type BakeWorker } from './bank';
import { BotCueTracker } from './bot-cue';
import { CAT_LIMIT, MAX_VOICES, Mixer } from './mixer';
import { energyDb } from './dsp';
import { GUN_CLASSES, MATERIALS, allGroups, coreGroups, footGroups, groupKeys, reloadGroups, renderKey, variantCount, zombieGroups } from './recipes';
import { bandMix, spatialize } from './spatial';
import { STAGE_AIR } from './stage-ambience';
import { STAGES } from '../../game/stages';

const param = () => ({
  value: 1,
  setValueAtTime: vi.fn(),
  setTargetAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  cancelScheduledValues: vi.fn(),
  cancelAndHoldAtTime: vi.fn(),
});
const node = () => ({ connect: vi.fn(), disconnect: vi.fn() });
function fakeContext() {
  const gains: ReturnType<typeof param>[] = [];
  const ctx = {
    currentTime: 0,
    createBufferSource: () => ({ ...node(), buffer: null, playbackRate: param(), loop: false, start: vi.fn(), stop: vi.fn(), onended: null }),
    createGain: () => {
      const gain = param();
      gains.push(gain);
      return { ...node(), gain };
    },
    createStereoPanner: () => ({ ...node(), pan: param() }),
    createBiquadFilter: () => ({ ...node(), type: '', frequency: param(), Q: param(), gain: param() }),
  };
  return { ctx: ctx as unknown as BaseAudioContext, gains };
}
const buffer = { duration: 1, sampleRate: 48000 } as AudioBuffer;
const out = node() as unknown as AudioNode;

describe('発音の管理', () => {
  it('分類ごとの本数と全体の本数を超えない', () => {
    const mixer = new Mixer(fakeContext().ctx);
    for (let i = 0; i < 40; i += 1) mixer.play(buffer, { cat: 'enemy', out, priority: 3 });
    expect(mixer.active).toBe(CAT_LIMIT.enemy);
    for (const cat of ['own', 'foley', 'impact', 'foot', 'expl', 'ui', 'music'] as const) {
      for (let i = 0; i < 30; i += 1) mixer.play(buffer, { cat, out, priority: 3 });
    }
    expect(mixer.active).toBeLessThanOrEqual(MAX_VOICES);
  });

  it('満杯の時は価値の低い声を落とし、高い声は残す', () => {
    const mixer = new Mixer(fakeContext().ctx);
    const strong = Array.from({ length: CAT_LIMIT.foot }, () => mixer.play(buffer, { cat: 'foot', out, priority: 8 }));
    expect(mixer.play(buffer, { cat: 'foot', out, priority: 1 })).toBeNull();
    expect(mixer.stats.dropped).toBe(1);
    const newer = mixer.play(buffer, { cat: 'foot', out, priority: 9 });
    expect(newer).not.toBeNull();
    expect(mixer.stats.stolen).toBe(1);
    expect(strong.length).toBe(CAT_LIMIT.foot);
  });

  it('撃ち合いで満杯でも、手榴弾の警告と命中音は必ず鳴る', () => {
    const mixer = new Mixer(fakeContext().ctx);
    for (const [cat, priority] of [['own', 9], ['enemy', 5], ['etail', 2], ['impact', 7], ['foot', 8], ['foley', 7], ['music', 6], ['amb', 0], ['expl', 8]] as const) {
      for (let i = 0; i < CAT_LIMIT[cat]; i += 1) mixer.play(buffer, { cat, out, priority });
    }
    expect(mixer.active).toBe(MAX_VOICES);
    expect(mixer.play(buffer, { cat: 'warn', out, gain: 0.2, priority: 10 })).not.toBeNull();
    expect(mixer.play(buffer, { cat: 'ui', out, gain: 0.5, priority: 10 })).not.toBeNull();
  });

  it('深く沈めている最中の浅い指示では持ち上げない', () => {
    const { ctx, gains } = fakeContext();
    const mixer = new Mixer(ctx);
    mixer.duckInput(out, 'bed');
    mixer.duck(12, 0.4, 1);
    mixer.duck(3, 0.05, 0.2);
    expect(gains[0]!.linearRampToValueAtTime).toHaveBeenCalledTimes(2);
    expect(gains[0]!.linearRampToValueAtTime.mock.calls[0]![0]).toBeCloseTo(Math.pow(10, -12 / 20), 5);
  });
});

describe('焼いた音の置き場', () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeBank(): { bank: SoundBank; flush: () => void; sent: string[] } {
    vi.stubGlobal('AudioBuffer', class {
      length: number;
      numberOfChannels: number;
      duration = 0.1;
      constructor(o: { length: number; numberOfChannels: number }) {
        this.length = o.length;
        this.numberOfChannels = o.numberOfChannels;
      }
      copyToChannel(): void {}
    });
    const queue: string[] = [];
    const sent: string[] = [];
    const worker: BakeWorker = {
      postMessage: ({ key }) => {
        queue.push(key);
        sent.push(key);
      },
      onmessage: null,
      onerror: null,
      terminate: () => {},
    };
    const bank = new SoundBank(() => worker);
    const flush = (): void => {
      while (queue.length > 0) {
        const key = queue.shift()!;
        worker.onmessage!({ data: { key, sr: 48000, ch: [new Float32Array(100)] } } as unknown as MessageEvent<BakeReply>);
      }
    };
    return { bank, flush, sent };
  }

  it('直前と同じ変種を続けて選ばない', () => {
    const { bank, flush } = fakeBank();
    bank.request(['gun/ar/close']);
    flush();
    let previous: AudioBuffer | null = null;
    for (let i = 0; i < 60; i += 1) {
      const b = bank.pick('gun/ar/close', Math.random);
      expect(b).not.toBeNull();
      expect(b).not.toBe(previous);
      previous = b;
    }
    expect(bank.bytes).toBe(variantCount('gun/ar/close') * 400);
  });

  it('急ぎの組は後回しの列を追い越し、手放した組の分は数えない', () => {
    const { bank, flush, sent } = fakeBank();
    bank.request(['gun/ar/close', 'bed/wind']);
    bank.request(['ui/click'], true);
    expect(bank.pick('ui/click', Math.random)).toBeNull();
    bank.release('bed/');
    flush();
    expect(sent.indexOf('ui/click/0')).toBeLessThan(sent.indexOf('gun/ar/close/5'));
    expect(bank.has('bed/wind')).toBe(false);
    expect(bank.has('ui/click')).toBe(true);
  });
});

describe('距離と遮蔽', () => {
  it('遅れは0.6秒まで、壁越しと背後は小さく暗くなる', () => {
    expect(spatialize(1000).delayS).toBe(0.6);
    const open = spatialize(20);
    const wall = spatialize(20, true);
    const back = spatialize(20, false, true);
    expect(wall.gain).toBeLessThan(open.gain);
    expect(wall.lpHz).toBeLessThan(open.lpHz);
    expect(back.gain).toBeLessThan(open.gain);
    expect(back.lpHz).toBeLessThan(open.lpHz);
  });

  it('距離帯の境目は大きさを保ったまま重なる', () => {
    for (const d of [5, 18, 20, 24, 40, 68, 72, 120]) {
      const power = bandMix(d).reduce((s, [, w]) => s + w * w, 0);
      expect(power).toBeCloseTo(1, 5);
    }
  });
});

describe('焼く音の台帳', () => {
  it('全ての組が有限の値を返し、1試合で持つ量が40MB以内', { timeout: 60_000 }, () => {
    const bytes = new Map<string, number>();
    for (const group of allGroups()) {
      expect(variantCount(group), group).toBeGreaterThan(0);
      const r = renderKey(groupKeys(group)[0]!);
      let sum = 0;
      for (const ch of r.ch) {
        for (let i = 0; i < ch.length; i += 7) sum += Math.abs(ch[i]!);
        bytes.set(group, (bytes.get(group) ?? 0) + ch.length * 4 * variantCount(group));
      }
      expect(Number.isFinite(sum), group).toBe(true);
      expect(sum, group).toBeGreaterThan(0);
    }
    const of = (groups: readonly string[]): number => groups.reduce((s, g) => s + (bytes.get(g) ?? 0), 0);
    // 常駐分 + 足場2種 + 主武器の作動音 + いちばん重いステージの空気(またはゾンビの声)
    const air = Math.max(
      ...Object.values(STAGE_AIR).map((a) => of([...a.beds.map(([n]) => `bed/${n}`), ...a.points.map(([n]) => `point/${n}`)])),
    );
    const feet = MATERIALS.map((m) => of(footGroups(m))).sort((a, b) => b - a);
    const worst = of(coreGroups()) + feet[0]! + feet[1]! + of(reloadGroups('sniper')) + of(reloadGroups('lmg')) + of(zombieGroups()) + air
      + of(['special/staff', 'special/staffcharge', 'special/staffhit']);
    expect(worst).toBeLessThan(40 * 1024 * 1024);
  });

  it('同じ銃の1発ごとの聞こえの大きさが揃っている', () => {
    for (const cls of GUN_CLASSES) {
      const loud = groupKeys(`gun/${cls}/close`).map((k) => {
        const r = renderKey(k);
        return energyDb(r.ch[0]!, r.sr);
      });
      expect(Math.max(...loud) - Math.min(...loud), cls).toBeLessThan(0.6);
    }
  });

  it('全ステージに空気がある', () => {
    for (const s of STAGES) expect(STAGE_AIR[s.id], s.id).toBeDefined();
  });
});

describe('ステージの空気', () => {
  function air() {
    const { ctx, gains } = fakeContext();
    const filters: { frequency: ReturnType<typeof param> }[] = [];
    const real = ctx.createBiquadFilter.bind(ctx);
    ctx.createBiquadFilter = () => {
      const f = real();
      filters.push(f as unknown as (typeof filters)[number]);
      return f;
    };
    const bank = { release: vi.fn(), request: vi.fn(), has: () => false } as unknown as SoundBank;
    const player = new StageAirPlayer(ctx, bank, new Mixer(ctx), out, () => 0.5);
    return { player, level: gains[0]!, lp: filters[0]!.frequency };
  }

  it('屋内で終えた次の試合は、こもりの無い所から始まる', () => {
    const { player, lp } = air();
    player.start('souko');
    player.setIndoor(1);
    expect(lp.setTargetAtTime.mock.lastCall![0]).toBeLessThan(2000);
    player.stop();
    player.start('kouwan');
    expect(lp.setValueAtTime).toHaveBeenLastCalledWith(20000, 0);
    // 次の試合も屋内から始まるなら、もう一度こもらせる
    player.setIndoor(1);
    expect(lp.setTargetAtTime).toHaveBeenCalledTimes(2);
  });

  it('一時停止から抜けて終える時に、消えかけの音を持ち上げない', () => {
    const { player, level } = air();
    player.start('souko');
    player.setPaused(true);
    level.setValueAtTime.mockClear();
    player.stop();
    expect(level.setValueAtTime).not.toHaveBeenCalled();
    player.start('souko');
    expect(level.setValueAtTime).toHaveBeenLastCalledWith(1, 0);
  });
});

describe('敵の動きの音のきっかけ', () => {
  it('変わった時だけ1回返す', () => {
    const t = new BotCueTracker();
    const step = (action: string, reload01 = -1) => t.next(7, { action, reload01 });
    expect(step('ground')).toBeNull();
    expect(step('jump')).toBe('jump');
    expect(step('jump')).toBeNull();
    expect(step('fall')).toBeNull();
    expect(step('land')).toBe('land');
    expect(step('ground')).toBeNull();
    expect(step('slide')).toBe('slide');
    expect(step('ground', 0)).toBe('magOut');
    expect(step('ground', 0.3)).toBeNull();
    expect(step('ground', 0.7)).toBe('magIn');
    expect(step('ground', 0.9)).toBeNull();
    expect(step('ground', -1)).toBeNull();
  });
});
