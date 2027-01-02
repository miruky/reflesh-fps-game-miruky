// 音楽と演出に使う打楽器と低い金管。音程のある物は A2(110Hz)で焼き、再生速度で合わせる。
import {
  between, bell, env, filter, finish, len, mix, modal, normalize, pink, rng, saturate, shape, softLimit, sweep, tone, white, zeros,
} from '../dsp';

export const DRUM_KINDS = [
  'kick', 'taiko', 'rim', 'snare', 'hat', 'ohat', 'tom', 'crash', 'boom', 'riser', 'brass', 'braam',
] as const;
export type DrumKind = (typeof DRUM_KINDS)[number];

export function renderDrum(kind: DrumKind, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const noise = (n: number, type: 'lp' | 'bp' | 'hp', hz: number, q: number, tau: number, attack = 0.0002): Float32Array => {
    const x = white(n, r);
    filter(x, sr, type, hz, q);
    return env(x, sr, tau, attack);
  };
  const drop = (n: number, f0: number, f1: number, ft: number, tau: number, attack = 0.001): Float32Array => {
    const x = tone(n, sr, (t) => f1 + (f0 - f1) * Math.exp(-t / ft));
    return env(x, sr, tau, attack);
  };
  switch (kind) {
    case 'kick': {
      const n = len(0.42, sr);
      const x = drop(n, 160, 46, 0.032, 0.13);
      mix(x, noise(n, 'bp', 3400, 1.2, 0.004), 0.5);
      saturate(x, 2.2, 0.15);
      mix(x, drop(n, 90, 40, 0.05, 0.17), 0.4);
      return finish([x], sr, 0.95, 0.03)[0]!;
    }
    case 'taiko': {
      const n = len(1.1, sr);
      const x = drop(n, 130, 72, 0.045, 0.3, 0.002);
      mix(x, modal(n, sr, [
        { f: 72, a: 0.7, tau: 0.38 },
        { f: 114, a: 0.4, tau: 0.2 },
        { f: 163, a: 0.25, tau: 0.13 },
        { f: 221, a: 0.14, tau: 0.08 },
      ]));
      mix(x, noise(n, 'lp', 1400, 0.8, 0.025), 1.3);
      mix(x, noise(n, 'bp', 2600, 2, 0.006), 0.5);
      saturate(x, 1.8, 0.1);
      // 皮の張りと撥の当たり。無いと小さなスピーカーで拍が消える
      mix(x, modal(n, sr, [
        { f: 236, a: 0.42, tau: 0.1 },
        { f: 372, a: 0.26, tau: 0.06, phase: 1 },
      ]));
      mix(x, noise(n, 'bp', 900, 0.8, 0.03), 2.2);
      normalize([x], 1.5);
      softLimit(x, 0.5);
      return finish([x], sr, 0.95, 0.1)[0]!;
    }
    case 'rim': {
      const n = len(0.12, sr);
      const x = modal(n, sr, [
        { f: 820, a: 0.6, tau: 0.018 },
        { f: 1740, a: 0.5, tau: 0.012 },
        { f: 3100, a: 0.3, tau: 0.008 },
      ]);
      mix(x, noise(n, 'hp', 3000, 0.7, 0.003), 0.8);
      return finish([x], sr, 0.9, 0.02)[0]!;
    }
    case 'snare': {
      const n = len(0.4, sr);
      const x = zeros(n);
      mix(x, drop(n, 260, 180, 0.02, 0.06), 0.8);
      mix(x, noise(n, 'bp', 2400, 0.7, 0.095), 1.5);
      mix(x, noise(n, 'hp', 6000, 0.7, 0.05), 0.6);
      saturate(x, 1.6, 0.1);
      return finish([x], sr, 0.92, 0.04)[0]!;
    }
    case 'hat':
    case 'ohat': {
      const n = len(kind === 'hat' ? 0.09 : 0.36, sr);
      const x = zeros(n);
      for (const f of [318, 454, 533, 662, 801, 1047]) mix(x, tone(n, sr, f * 3.1, r(), 'square'), 0.16);
      mix(x, white(n, r), 0.5);
      filter(x, sr, 'hp', 7200, 0.9);
      filter(x, sr, 'hp', 6000, 0.7);
      env(x, sr, kind === 'hat' ? 0.018 : 0.11, 0.0005);
      return finish([x], sr, 0.85, 0.02)[0]!;
    }
    case 'tom': {
      const n = len(0.55, sr);
      const x = drop(n, 190, 108, 0.035, 0.16, 0.0015);
      mix(x, noise(n, 'bp', 900, 1, 0.03), 0.6);
      saturate(x, 1.5, 0.1);
      return finish([x], sr, 0.92, 0.05)[0]!;
    }
    case 'crash': {
      const n = len(2.2, sr);
      const x = white(n, r);
      filter(x, sr, 'hp', 3200, 0.7);
      for (let i = 0; i < 14; i += 1) {
        mix(x, modal(n, sr, [{ f: between(r, 2800, 9500), a: between(r, 0.05, 0.14), tau: between(r, 0.2, 0.7), phase: r() * 6 }]));
      }
      env(x, sr, 0.55, 0.003);
      return finish([x], sr, 0.85, 0.3)[0]!;
    }
    case 'boom': {
      const n = len(2.4, sr);
      const x = drop(n, 84, 41, 0.14, 0.42, 0.004);
      mix(x, noise(n, 'lp', 260, 0.7, 0.3, 0.004), 2);
      mix(x, noise(n, 'lp', 2400, 0.7, 0.04, 0.001), 0.7);
      saturate(x, 2, 0.18);
      // 30〜80Hz だけだと、ノートPCやイヤホンでは大技が無音に近くなる。胸と耳に届く帯を歪ませた後に足す
      mix(x, drop(n, 300, 118, 0.1, 0.32, 0.002), 0.75);
      mix(x, noise(n, 'bp', 520, 0.6, 0.3, 0.002), 2.6);
      mix(x, noise(n, 'bp', 2300, 0.7, 0.05, 0.0006), 1.8);
      filter(x, sr, 'hp', 32, 0.7);
      normalize([x], 1.9);
      softLimit(x, 0.45);
      return finish([x], sr, 0.95, 0.4)[0]!;
    }
    case 'riser': {
      const n = len(1.8, sr);
      const x = pink(n, r);
      sweep(x, sr, 'bp', (t) => 240 * Math.pow(24, t / 1.8), 1.6);
      shape(x, sr, (t) => (t / 1.8) ** 2.2);
      const up = tone(n, sr, (t) => 55 * Math.pow(4, t / 1.8), 0, 'saw');
      sweep(up, sr, 'lp', (t) => 200 + 3000 * (t / 1.8) ** 2, 1.2);
      shape(up, sr, (t) => (t / 1.8) ** 2);
      mix(x, up, 0.45);
      return finish([x], sr, 0.9, 0.015)[0]!;
    }
    case 'brass':
    case 'braam': {
      const big = kind === 'braam';
      const dur = big ? 2.6 : 1.3;
      const n = len(dur, sr);
      const x = zeros(n);
      const root = big ? 55 : 110;
      // 少しずつ音程のずれた鋸波を重ねて、開いていくフィルタで「吹き上がり」を作る
      for (const [ratio, amp] of [[1, 0.5], [1.006, 0.45], [0.994, 0.45], [2.003, 0.25], [1.498, 0.18], [big ? 0.5 : 3.01, big ? 0.35 : 0.08]] as const) {
        mix(x, tone(n, sr, (t) => root * ratio * (1 + 0.004 * Math.sin(t * 31 * ratio)), r(), 'saw'), amp);
      }
      const attack = big ? 0.09 : 0.05;
      sweep(x, sr, 'lp', (t) => (big ? 260 : 420) + (big ? 2300 : 2800) * (1 - Math.exp(-t / attack)) * Math.exp(-t / (dur * 0.34)), 1.1);
      shape(x, sr, (t) => (1 - Math.exp(-t / (attack * 0.6))) * (t < dur * 0.55 ? 1 - 0.35 * (t / (dur * 0.55)) : 0.65 * Math.exp(-(t - dur * 0.55) / (dur * 0.14))));
      saturate(x, big ? 2.6 : 1.7, 0.12);
      if (big) {
        const hit = noise(n, 'lp', 900, 0.7, 0.12, 0.002);
        mix(x, hit, 0.8);
        mix(x, drop(n, 70, 34, 0.1, 0.6, 0.003), 0.5);
      }
      const air = pink(n, r);
      filter(air, sr, 'bp', 1400, 0.7);
      bell(air, 0.2);
      mix(x, air, big ? 0.35 : 0.18);
      return finish([x], sr, 0.9, 0.12)[0]!;
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}
