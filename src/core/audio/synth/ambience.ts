// 環境音。bed は途切れずに回る空気音、point は時々鳴る点の音。
import {
  between, bell, brown, comb, env, filter, finish, len, mix, modal, normalize, onePoleLp, pink, reverb, rng, shape,
  sweep, tone, white, zeros, type Rng,
} from '../dsp';

export const BED_NAMES = [
  'wind', 'howl', 'hollow', 'waves', 'stream', 'lapping', 'lava', 'fire', 'crowd', 'city', 'machine', 'leaves',
  'insects', 'frogs', 'rumble', 'elec', 'vent',
] as const;
export type BedName = (typeof BED_NAMES)[number];

export const POINT_NAMES = [
  'gull', 'bird', 'uguisu', 'hawk', 'crow', 'owl', 'dog', 'chime', 'bell', 'temple', 'drip', 'creak', 'chain', 'clank',
  'steam', 'zap', 'bubble', 'rockfall', 'bamboo', 'horn', 'foghorn', 'siren', 'jet', 'beep', 'static', 'sizzle',
  'geta', 'icecrack', 'hammer', 'splash', 'thunder', 'flag', 'eruption', 'flies',
] as const;
export type PointName = (typeof POINT_NAMES)[number];

export const BED_SECONDS = 6;

/** 末尾を先頭へ等パワーで重ねて、継ぎ目のないループにする。 */
function loopable(x: Float32Array, n: number): Float32Array {
  const out = x.slice(0, n);
  const fade = x.length - n;
  for (let i = 0; i < fade; i += 1) {
    const a = (i / fade) * (Math.PI / 2);
    out[i] = x[i]! * Math.sin(a) + x[n + i]! * Math.cos(a);
  }
  return out;
}

/** ループ長の整数分の一で揺れる包絡(継ぎ目で段差が出ない)。 */
const lfo = (t: number, cycles: number, phase = 0): number =>
  0.5 - 0.5 * Math.cos((2 * Math.PI * cycles * t) / BED_SECONDS + phase);

function scatter(x: Float32Array, r: Rng, count: number, make: () => Float32Array, gain: number): void {
  for (let i = 0; i < count; i += 1) {
    const g = make();
    mix(x, g, gain * between(r, 0.3, 1), r() * Math.max(1, x.length - g.length));
  }
}

export function renderBed(name: BedName, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(BED_SECONDS, sr);
  const total = n + len(0.5, sr);
  const x = zeros(total);
  const grain = (hz: number, q: number, tau: number): Float32Array => {
    const g = white(len(tau * 5, sr), r);
    filter(g, sr, 'bp', hz, q);
    return env(g, sr, tau, 0.0004);
  };
  const band = (src: Float32Array, at: (t: number) => number, q: number, amp: (t: number) => number, gain: number): void => {
    sweep(src, sr, 'bp', at, q);
    shape(src, sr, amp);
    mix(x, src, gain);
  };
  switch (name) {
    case 'wind':
      band(pink(total, r), (t) => 320 + 260 * lfo(t, 2), 0.7, (t) => 0.55 + 0.45 * lfo(t, 1, 1), 1.6);
      band(white(total, r), (t) => 1400 + 500 * lfo(t, 3, 2), 1.2, (t) => 0.2 + 0.3 * lfo(t, 2, 4), 0.18);
      break;
    case 'howl':
      band(pink(total, r), (t) => 380 + 420 * lfo(t, 1), 2.2, (t) => 0.35 + 0.65 * lfo(t, 2), 2);
      band(white(total, r), (t) => 950 + 600 * lfo(t, 2, 2), 14, (t) => lfo(t, 1, 3) ** 2, 0.5);
      band(brown(total, r), () => 140, 0.7, () => 1, 1.2);
      break;
    case 'hollow':
      band(pink(total, r), (t) => 230 + 90 * lfo(t, 1), 4, (t) => 0.5 + 0.5 * lfo(t, 2), 2.2);
      band(pink(total, r), (t) => 520 + 140 * lfo(t, 2, 1), 7, (t) => lfo(t, 1, 2), 1.4);
      break;
    case 'waves':
      // 寄せては返す波(泡は山の後ろで強くなる)
      band(pink(total, r), (t) => 260 + 900 * lfo(t, 1) ** 2, 0.5, (t) => 0.18 + 0.82 * lfo(t, 1) ** 2, 2);
      band(white(total, r), () => 3200, 0.5, (t) => lfo(t, 1, -1.2) ** 4, 0.35);
      band(brown(total, r), () => 110, 0.6, (t) => 0.4 + 0.6 * lfo(t, 1, 0.6), 1.2);
      break;
    case 'stream':
    case 'lapping': {
      const fast = name === 'stream';
      if (fast) band(white(total, r), () => 2100, 0.6, () => 0.5, 0.35);
      scatter(x, r, fast ? 420 : 90, () => {
        const m = len(between(r, 0.012, fast ? 0.035 : 0.08), sr);
        const f = between(r, fast ? 600 : 240, fast ? 2600 : 900);
        const g = tone(m, sr, (t) => f * (1 + t * 9));
        bell(g, 0.2);
        return g;
      }, fast ? 0.17 : 0.3);
      band(pink(total, r), () => (fast ? 700 : 380), 0.6, (t) => (fast ? 0.8 : lfo(t, 3) ** 2), fast ? 0.5 : 1.1);
      break;
    }
    case 'lava':
      band(brown(total, r), () => 130, 0.5, (t) => 0.7 + 0.3 * lfo(t, 3), 2.2);
      scatter(x, r, 55, () => {
        const m = len(between(r, 0.06, 0.2), sr);
        const f = between(r, 70, 240);
        const g = tone(m, sr, (t) => f * (1 + t * 4));
        bell(g, 0.75);
        return g;
      }, 0.55);
      scatter(x, r, 120, () => grain(between(r, 1800, 5000), 2, 0.004), 0.22);
      break;
    case 'fire':
      band(pink(total, r), () => 520, 0.5, (t) => 0.6 + 0.4 * lfo(t, 5), 1.2);
      scatter(x, r, 260, () => grain(between(r, 1200, 6500), between(r, 2, 6), between(r, 0.0012, 0.006)), 0.9);
      scatter(x, r, 14, () => grain(between(r, 240, 700), 3, 0.015), 1.2);
      break;
    case 'crowd': {
      // 言葉にならないざわめき(声のような音の重ね)
      for (let v = 0; v < 12; v += 1) {
        const base = between(r, 100, 230);
        const src = tone(total, sr, (t) => base * (1 + 0.14 * Math.sin(t * (2 + v * 0.37))), r(), 'saw');
        const f = between(r, 350, 1500);
        sweep(src, sr, 'bp', (t) => f * (1 + 0.35 * Math.sin(t * (7 + v) + v)), 6);
        const rate = between(r, 1.6, 4.2);
        const ph = r() * 6;
        shape(src, sr, (t) => Math.max(0, Math.sin(t * rate * 6.283 + ph)) ** 2 * (0.3 + 0.7 * lfo(t, 1 + (v % 3), v)));
        mix(x, src, 0.24);
      }
      onePoleLp(x, sr, 2200);
      band(pink(total, r), () => 600, 0.6, (t) => 0.7 + 0.3 * lfo(t, 2), 0.5);
      break;
    }
    case 'city':
      band(brown(total, r), () => 170, 0.5, (t) => 0.8 + 0.2 * lfo(t, 2), 2);
      band(pink(total, r), (t) => 500 + 300 * lfo(t, 1), 0.8, (t) => lfo(t, 1, 2) ** 3, 0.9);
      for (const f of [58, 87]) mix(x, tone(total, sr, f), 0.05);
      break;
    case 'machine':
      for (const [f, a] of [[50, 0.22], [100, 0.14], [150, 0.06], [223, 0.04]] as const) mix(x, tone(total, sr, f), a);
      band(pink(total, r), () => 420, 1.4, (t) => 0.5 + 0.5 * Math.max(0, Math.sin((t / BED_SECONDS) * 6.283 * 9)) ** 3, 1.1);
      band(white(total, r), () => 2600, 3, (t) => 0.15 + 0.1 * lfo(t, 4), 0.25);
      break;
    case 'leaves':
      band(white(total, r), (t) => 3800 + 900 * lfo(t, 2), 0.8, (t) => (0.25 + 0.75 * lfo(t, 1)) * (0.6 + 0.4 * lfo(t, 5, 2)), 0.55);
      scatter(x, r, 240, () => grain(between(r, 2600, 6500), 3, 0.005), 0.3);
      band(pink(total, r), () => 260, 0.6, (t) => 0.5 + 0.5 * lfo(t, 1), 0.7);
      break;
    case 'insects':
      for (let v = 0; v < 5; v += 1) {
        const f = between(r, 3600, 6200);
        const rate = between(r, 22, 46);
        const g = tone(total, sr, f, r());
        shape(g, sr, (t) => Math.max(0, Math.sin(t * rate * 6.283)) ** 4 * (Math.sin((t * (1 + v * 0.5) * 6.283) / 2) > 0 ? 1 : 0.08));
        mix(x, g, 0.07);
      }
      band(pink(total, r), () => 300, 0.6, () => 1, 0.4);
      break;
    case 'frogs':
      scatter(x, r, 34, () => {
        const m = len(between(r, 0.12, 0.28), sr);
        const f = between(r, 380, 760);
        const g = tone(m, sr, f, 0, 'square');
        filter(g, sr, 'bp', f * 2.4, 3);
        const pulse = between(r, 24, 40);
        shape(g, sr, (t) => Math.max(0, Math.sin(t * pulse * 6.283)) ** 2);
        bell(g, 0.4);
        return g;
      }, 0.5);
      band(white(total, r), () => 5200, 4, (t) => 0.5 + 0.5 * lfo(t, 7), 0.05);
      break;
    case 'rumble':
      band(brown(total, r), (t) => 70 + 40 * lfo(t, 1), 0.5, (t) => 0.55 + 0.45 * lfo(t, 2), 2.4);
      break;
    case 'elec':
      for (const [f, a] of [[100, 0.16], [200, 0.08], [300, 0.05], [1200, 0.008]] as const) mix(x, tone(total, sr, f), a);
      scatter(x, r, 30, () => grain(between(r, 3000, 7000), 4, 0.002), 0.25);
      break;
    case 'vent':
      band(pink(total, r), () => 240, 0.8, () => 1, 1.6);
      for (const f of [62, 124]) mix(x, tone(total, sr, f), 0.07);
      break;
    default: {
      const _exhaustive: never = name;
      return _exhaustive;
    }
  }
  filter(x, sr, 'hp', 35);
  return normalize([loopable(x, n)], 0.9)[0]!;
}

export function renderPoint(name: PointName, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const buf = (s: number): Float32Array => zeros(len(s, sr));
  /** 音程が動く鳴き声1節。 */
  const call = (x: Float32Array, at: number, dur: number, f0: number, f1: number, gain: number, wave: 'sine' | 'saw' | 'square' = 'sine', vib = 0): void => {
    const g = tone(len(dur, sr), sr, (t) => f0 * Math.pow(f1 / f0, t / dur) * (1 + vib * Math.sin(t * 180)), 0, wave);
    if (wave !== 'sine') filter(g, sr, 'bp', (f0 + f1) * 1.1, 2.5);
    bell(g, 0.25);
    mix(x, g, gain, at * sr);
  };
  const hiss = (x: Float32Array, at: number, dur: number, type: 'lp' | 'bp' | 'hp', hz: number, q: number, gain: number, peak = 0.3): void => {
    const g = white(len(dur, sr), r);
    filter(g, sr, type, hz, q);
    bell(g, peak);
    mix(x, g, gain, at * sr);
  };
  const ring = (x: Float32Array, at: number, freqs: readonly number[], tau: number, gain: number): void => {
    mix(x, modal(x.length, sr, freqs.map((f, i) => ({ f: f * between(r, 0.99, 1.01), a: 1 / (1 + i * 0.7), tau: tau / (1 + i * 0.45), phase: r() * 6 })), at), gain);
  };
  let x: Float32Array;
  let far = 0;
  switch (name) {
    case 'gull':
      x = buf(1.5);
      for (let i = 0; i < 3; i += 1) call(x, i * 0.36 + between(r, 0, 0.05), 0.28, 1500, 950, 0.7 - i * 0.12, 'saw', 0.03);
      far = 0.5;
      break;
    case 'bird':
      x = buf(0.7);
      for (let i = 0; i < 3 + Math.floor(r() * 3); i += 1) call(x, i * 0.09, 0.06, between(r, 2800, 4200), between(r, 3400, 5200), 0.6);
      far = 0.25;
      break;
    case 'uguisu':
      x = buf(1.5);
      call(x, 0, 0.6, 1750, 1800, 0.45);
      call(x, 0.68, 0.09, 2300, 3100, 0.65);
      call(x, 0.8, 0.07, 3200, 2500, 0.6);
      call(x, 0.9, 0.24, 2500, 2100, 0.65, 'sine', 0.02);
      far = 0.45;
      break;
    case 'hawk':
      x = buf(1.1);
      call(x, 0, 0.9, 2900, 2100, 0.6, 'saw', 0.025);
      far = 0.7;
      break;
    case 'crow':
      x = buf(1.2);
      for (let i = 0; i < 2 + Math.floor(r() * 2); i += 1) call(x, i * 0.33, 0.22, 760, 540, 0.85, 'saw', 0.07);
      far = 0.45;
      break;
    case 'owl':
      x = buf(1.6);
      call(x, 0, 0.28, 390, 370, 0.7);
      call(x, 0.46, 0.14, 380, 370, 0.5);
      call(x, 0.66, 0.5, 385, 330, 0.7);
      far = 0.5;
      break;
    case 'dog':
      x = buf(1.6);
      call(x, 0, 1.2, 420, 560, 0.4, 'saw', 0.015);
      far = 1.2;
      break;
    case 'chime':
      x = buf(2);
      for (let i = 0; i < 4; i += 1) ring(x, between(r, 0, 0.7), [[2093, 2349, 2637, 3136][Math.floor(r() * 4)]!, 5600], 0.5, 0.35);
      break;
    case 'bell':
      x = buf(3);
      ring(x, 0, [392, 783, 1044, 1760, 2350], 1.1, 0.5);
      far = 0.8;
      break;
    case 'temple':
      x = buf(4);
      ring(x, 0, [98, 196.5, 247, 351, 523], 1.8, 0.6);
      hiss(x, 0, 0.05, 'lp', 700, 0.7, 0.5, 0.1);
      far = 0.7;
      break;
    case 'drip':
      x = buf(0.5);
      call(x, 0, 0.05, between(r, 900, 1300), between(r, 1900, 2600), 0.7);
      call(x, between(r, 0.09, 0.16), 0.03, 1500, 2800, 0.2);
      far = 0.35;
      break;
    case 'creak': {
      x = buf(1.3);
      const base = between(r, 130, 260);
      const g = tone(x.length, sr, (t) => base * (1 + 0.35 * Math.sin(t * 2.6)) , 0, 'saw');
      filter(g, sr, 'bp', base * 6, 9);
      const rate = between(r, 30, 55);
      shape(g, sr, (t) => Math.max(0, Math.sin((t / 1.3) * Math.PI)) * (Math.sin(t * rate * 6.283 * (1 + 0.5 * t)) > 0.1 ? 1 : 0.1));
      mix(x, g, 1.6);
      far = 0.3;
      break;
    }
    case 'chain':
      x = buf(1);
      for (let i = 0; i < 11; i += 1) ring(x, between(r, 0, 0.6), [between(r, 1500, 3600), between(r, 4200, 6500)], 0.03, between(r, 0.12, 0.4));
      far = 0.4;
      break;
    case 'clank':
      x = buf(1.2);
      ring(x, 0, [310, 847, 1583, 2690], 0.22, 0.6);
      hiss(x, 0, 0.02, 'hp', 1800, 0.7, 0.5, 0.05);
      far = 0.9;
      break;
    case 'hammer':
      x = buf(1.4);
      for (let i = 0; i < 3; i += 1) {
        ring(x, i * 0.34, [690, 1870, 2930], 0.07, 0.6);
        hiss(x, i * 0.34, 0.015, 'hp', 2000, 0.7, 0.4, 0.05);
      }
      far = 0.8;
      break;
    case 'steam':
      x = buf(1.6);
      hiss(x, 0, 1.5, 'hp', 2400, 0.7, 0.6, 0.12);
      hiss(x, 0, 1.2, 'bp', 900, 1.5, 0.35, 0.1);
      break;
    case 'zap':
      x = buf(0.6);
      for (let i = 0; i < 5; i += 1) hiss(x, between(r, 0, 0.4), between(r, 0.008, 0.04), 'hp', between(r, 3000, 6000), 2, between(r, 0.3, 0.9), 0.05);
      ring(x, 0, [100, 200, 400], 0.09, 0.15);
      break;
    case 'bubble': {
      x = buf(0.8);
      const f = between(r, 60, 130);
      call(x, 0, 0.28, f, f * 3.2, 0.9);
      hiss(x, 0.27, 0.12, 'lp', 900, 0.7, 0.9, 0.08);
      hiss(x, 0.3, 0.4, 'hp', 2500, 0.7, 0.2, 0.15);
      break;
    }
    case 'rockfall':
      x = buf(2);
      for (let i = 0; i < 16; i += 1) {
        const at = r() * r() * 1.2;
        hiss(x, at, between(r, 0.02, 0.09), 'bp', between(r, 300, 2200), 1.4, between(r, 0.2, 0.8), 0.1);
        ring(x, at, [between(r, 90, 240)], 0.04, between(r, 0.1, 0.4));
      }
      far = 1;
      break;
    case 'bamboo':
      x = buf(0.9);
      for (let i = 0; i < 1 + Math.floor(r() * 3); i += 1) ring(x, i * between(r, 0.1, 0.2), [between(r, 420, 620), 1180, 2050], 0.06, 0.8);
      far = 0.4;
      break;
    case 'geta':
      x = buf(0.9);
      for (let i = 0; i < 3; i += 1) ring(x, i * 0.27, [between(r, 780, 950), 1650], 0.025, 0.7 - i * 0.12);
      far = 0.35;
      break;
    case 'horn':
      x = buf(0.9);
      for (const [at, dur] of [[0, 0.16], [0.24, 0.4]] as const) {
        const g = tone(len(dur, sr), sr, 415, 0, 'square');
        mix(g, tone(g.length, sr, 523, 0, 'square'), 0.8);
        filter(g, sr, 'lp', 2200);
        bell(g, 0.1);
        mix(x, g, 0.25, at * sr);
      }
      far = 1;
      break;
    case 'foghorn': {
      x = buf(3.2);
      const g = tone(x.length, sr, 87, 0, 'saw');
      mix(g, tone(g.length, sr, 87.9, 0, 'saw'), 0.9);
      filter(g, sr, 'lp', 520, 1.2);
      shape(g, sr, (t) => Math.min(1, t / 0.35) * (t < 2 ? 1 : Math.exp(-(t - 2) / 0.35)));
      mix(x, g, 0.5);
      far = 1.2;
      break;
    }
    case 'siren': {
      x = buf(4);
      const g = tone(x.length, sr, (t) => 620 + 240 * Math.sin(t * 2.2), 0, 'saw');
      filter(g, sr, 'bp', 900, 1.5);
      bell(g, 0.5);
      mix(x, g, 0.5);
      far = 1.4;
      break;
    }
    case 'jet': {
      x = buf(5);
      const g = pink(x.length, r);
      sweep(g, sr, 'bp', (t) => 1900 * Math.exp(-((t - 2) ** 2) / 5) + 180, 0.8);
      bell(g, 0.42);
      mix(x, g, 1.8);
      const whine = tone(x.length, sr, (t) => 2600 - 260 * t);
      bell(whine, 0.42);
      mix(x, whine, 0.04);
      break;
    }
    case 'beep':
      x = buf(0.9);
      call(x, 0, 0.18, 880, 880, 0.5);
      call(x, 0.28, 0.3, 660, 660, 0.5);
      far = 0.8;
      break;
    case 'static':
      x = buf(1.1);
      hiss(x, 0, 0.9, 'bp', 1900, 0.8, 0.5, 0.06);
      call(x, 0.2, 0.25, 1400, 2600, 0.12);
      call(x, 0.55, 0.2, 2200, 900, 0.1);
      comb(x, sr, 0.0013, 0.4, 3500);
      break;
    case 'sizzle':
      x = buf(1.5);
      hiss(x, 0, 1.4, 'hp', 3800, 0.7, 0.18, 0.2);
      for (let i = 0; i < 40; i += 1) hiss(x, r() * 1.3, 0.006, 'bp', between(r, 2500, 7000), 3, between(r, 0.2, 0.6), 0.05);
      break;
    case 'icecrack':
      x = buf(1.2);
      hiss(x, 0, 0.02, 'hp', 3000, 0.7, 0.8, 0.03);
      for (let i = 0; i < 9; i += 1) ring(x, i * 0.012 + r() * 0.06, [between(r, 700, 2600)], 0.03, 0.4 * Math.exp(-i * 0.25));
      call(x, 0.02, 0.35, 1600, 240, 0.25);
      far = 0.7;
      break;
    case 'splash':
      x = buf(1);
      hiss(x, 0, 0.6, 'lp', 2600, 0.6, 0.6, 0.08);
      for (let i = 0; i < 8; i += 1) call(x, between(r, 0.1, 0.7), 0.04, between(r, 600, 1300), between(r, 1500, 3000), 0.18);
      break;
    case 'thunder':
    case 'eruption': {
      x = buf(3.5);
      const g = brown(x.length, r);
      sweep(g, sr, 'lp', (t) => 120 + 900 * Math.exp(-t / 0.5), 0.6);
      shape(g, sr, (t) => (1 - Math.exp(-t / (name === 'eruption' ? 0.25 : 0.04))) * Math.exp(-t / 0.9) * (1 + 0.5 * Math.sin(t * 17 + Math.sin(t * 5))));
      mix(x, g, 1.5);
      far = 0.6;
      break;
    }
    case 'flag':
      x = buf(1.3);
      for (let i = 0; i < 6; i += 1) hiss(x, i * between(r, 0.14, 0.2), 0.1, 'lp', between(r, 900, 1700), 0.8, between(r, 0.3, 0.8), 0.15);
      break;
    case 'flies': {
      x = buf(1.8);
      const g = tone(x.length, sr, (t) => 210 + 45 * Math.sin(t * 13) + 25 * Math.sin(t * 31), 0, 'saw');
      filter(g, sr, 'bp', 900, 1.2);
      bell(g, 0.5);
      mix(x, g, 0.4);
      break;
    }
    default: {
      const _exhaustive: never = name;
      return _exhaustive;
    }
  }
  if (far > 0) {
    // 距離感: 小さな残響をかけて1chへ畳む
    const [l] = reverb(x, sr, 0.7 + far, 0.4 + far * 0.6, 3200 - far * 900, r, 0.25 + far * 0.3);
    return finish([l], sr, 0.9, 0.12)[0]!;
  }
  return finish([x], sr, 0.9, 0.05)[0]!;
}
