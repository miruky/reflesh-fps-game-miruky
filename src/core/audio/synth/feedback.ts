// 命中・撃破・被弾・UI・無線の音。短く乾いて、銃声に埋もれない帯域に置く。
import {
  between, bell, db, env, filter, finish, len, mix, modal, pink, rng, saturate, shape, sweep, tone, white, wobble, zeros,
  type Rng,
} from '../dsp';

export const FEEDBACK_KINDS = ['hit', 'head', 'kill', 'hurt', 'death', 'heart', 'body'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

function noise(n: number, sr: number, r: Rng, type: 'lp' | 'bp' | 'hp', hz: number, q: number, tau: number, at = 0, attack = 0.0001): Float32Array {
  const x = white(n, r);
  filter(x, sr, type, hz, q);
  return env(x, sr, tau, attack, at);
}

function blip(n: number, sr: number, f0: number, f1: number, dur: number, at = 0, wave: 'sine' | 'square' | 'tri' = 'sine', attack = 0.0006): Float32Array {
  const s = Math.round(at * sr);
  const x = tone(n, sr, (t) => {
    const u = Math.max(0, Math.min(1, (t - at) / dur));
    return f0 * Math.pow(f1 / f0, u);
  }, 0, wave);
  for (let i = 0; i < n; i += 1) {
    const t = (i - s) / sr;
    x[i]! *= t < 0 || t > dur * 1.6 ? 0 : (1 - Math.exp(-t / attack)) * Math.exp(-t / (dur * 0.42));
  }
  return x;
}

export function renderFeedback(kind: FeedbackKind, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  switch (kind) {
    case 'hit': {
      // 自分の銃声と同じ瞬間に鳴る。雑音どうしでは埋もれるので、狭い帯に立つ乾いた「チッ」を芯にする
      const n = len(0.1, sr);
      const x = modal(n, sr, [
        { f: wobble(r, 2780, 0.02), a: 0.85, tau: 0.015 },
        { f: wobble(r, 4350, 0.02), a: 0.7, tau: 0.013, phase: 1 },
        { f: wobble(r, 6900, 0.02), a: 0.42, tau: 0.008, phase: 2 },
      ]);
      mix(x, noise(n, sr, r, 'bp', 5200, 3, 0.003), 1.5);
      const sq = blip(n, sr, 1250, 620, 0.04, 0, 'square');
      filter(sq, sr, 'lp', 3600, 0.8);
      mix(x, sq, 0.34);
      saturate(x, 1.3, 0.05);
      return finish([x], sr, 0.95, 0.012)[0]!;
    }
    case 'head': {
      // 兜を打つ「キンッ」
      const n = len(0.32, sr);
      const x = modal(n, sr, [
        { f: 2100, a: 0.75, tau: 0.06 },
        { f: 3170, a: 0.6, tau: 0.052 },
        { f: 4680, a: 0.24, tau: 0.035, phase: 1 },
        { f: 6950, a: 0.12, tau: 0.02, phase: 2 },
      ]);
      mix(x, noise(n, sr, r, 'hp', 7000, 0.7, 0.0025), 1.1);
      mix(x, blip(n, sr, 200, 110, 0.06), 0.75);
      return finish([x], sr, 0.95, 0.03)[0]!;
    }
    case 'kill': {
      const n = len(0.38, sr);
      const x = zeros(n);
      mix(x, noise(n, sr, r, 'hp', 3800, 0.7, 0.004), 0.5);
      mix(x, blip(n, sr, 180, 60, 0.09), 1.2);
      mix(x, blip(n, sr, 660, 990, 0.08, 0.03, 'tri'), 0.62);
      mix(x, blip(n, sr, 1320, 1980, 0.08, 0.032), 0.28);
      mix(x, modal(n, sr, [
        { f: 1980, a: 0.42, tau: 0.075 },
        { f: 2970, a: 0.3, tau: 0.055 },
        { f: 5240, a: 0.14, tau: 0.03 },
      ], 0.06));
      // 最初の一打に、命中音と同じ帯の強い「カッ」を重ねて銃声の上へ出す
      mix(x, modal(n, sr, [
        { f: 2480, a: 0.5, tau: 0.02 },
        { f: 3920, a: 0.4, tau: 0.016, phase: 1 },
      ]));
      mix(x, noise(n, sr, r, 'bp', 1500, 1, 0.03, 0.002), 0.35);
      saturate(x, 1.4, 0.05);
      return finish([x], sr, 0.95, 0.04)[0]!;
    }
    case 'body': {
      // 敵弾が自分に当たる湿った衝撃
      const n = len(0.2, sr);
      const x = zeros(n);
      mix(x, noise(n, sr, r, 'lp', 400, 0.9, 0.03, 0, 0.001), 2.4);
      mix(x, noise(n, sr, r, 'bp', 900, 1.6, 0.02, 0.004), 1.8);
      mix(x, blip(n, sr, 190, 85, 0.07), 0.8);
      saturate(x, 1.8, 0.15);
      // 服と装具を叩く音。左右の向きは低音では分からず、この帯で分かる
      mix(x, noise(n, sr, r, 'bp', 2700, 1, 0.012, 0, 0.0002), 1.9);
      mix(x, noise(n, sr, r, 'hp', 4200, 0.7, 0.004, 0, 0.0001), 0.5);
      // 連射の弾と弾の隙間に必ずどちらかが入るよう、少し遅れた二度目を置く
      mix(x, noise(n, sr, r, 'bp', 2400, 1, 0.014, between(r, 0.042, 0.052), 0.0004), 1.5);
      mix(x, noise(n, sr, r, 'lp', 700, 0.9, 0.02, 0.046, 0.001), 0.9);
      filter(x, sr, 'hp', 75);
      return finish([x], sr, 0.95, 0.02)[0]!;
    }
    case 'hurt': {
      // 息が詰まる低いうめきと衝撃
      const n = len(0.34, sr);
      const x = zeros(n);
      const base = between(r, 118, 142);
      const voice = tone(n, sr, (t) => base * (1 - 0.35 * Math.min(1, t / 0.24)) * (1 + 0.012 * Math.sin(t * 190)), 0, 'saw');
      const a = voice.slice();
      filter(a, sr, 'bp', 620, 5);
      const b = voice.slice();
      filter(b, sr, 'bp', 1080, 6);
      mix(a, b, 0.6);
      shape(a, sr, (t) => (1 - Math.exp(-t / 0.012)) * Math.exp(-t / 0.085));
      mix(x, a, 2.1);
      mix(x, noise(n, sr, r, 'bp', 1700, 1, 0.05, 0.004, 0.008), 0.35);
      mix(x, blip(n, sr, 150, 70, 0.12), 0.65);
      return finish([x], sr, 0.9, 0.03)[0]!;
    }
    case 'death': {
      const n = len(1.4, sr);
      const x = zeros(n);
      mix(x, blip(n, sr, 130, 42, 0.5, 0, 'sine', 0.002), 0.85);
      mix(x, noise(n, sr, r, 'bp', 420, 0.6, 0.12, 0, 0.002), 1.7);
      mix(x, noise(n, sr, r, 'bp', 1700, 0.8, 0.03, 0, 0.0004), 0.9);
      const fall = tone(n, sr, (t) => 300 * Math.exp(-t / 0.7) + 60, 0, 'saw');
      sweep(fall, sr, 'lp', (t) => 200 + 1400 * Math.exp(-t / 0.35), 2);
      shape(fall, sr, (t) => (1 - Math.exp(-t / 0.05)) * Math.exp(-t / 0.4));
      mix(x, fall, 0.35);
      // 倒れ込む装具
      mix(x, noise(n, sr, r, 'lp', 350, 0.8, 0.06, 0.34, 0.003), 1.1);
      mix(x, modal(n, sr, [{ f: 1400, a: 0.1, tau: 0.03 }, { f: 2800, a: 0.07, tau: 0.02 }], 0.37));
      return finish([x], sr, 0.9, 0.2)[0]!;
    }
    case 'heart': {
      const n = len(0.46, sr);
      const x = zeros(n);
      mix(x, blip(n, sr, 68, 40, 0.14, 0, 'sine', 0.004), 1.3);
      mix(x, noise(n, sr, r, 'lp', 130, 0.8, 0.035, 0, 0.004), 1.2);
      mix(x, blip(n, sr, 96, 55, 0.1, 0.22, 'sine', 0.004), 0.8);
      mix(x, noise(n, sr, r, 'lp', 160, 0.8, 0.025, 0.22, 0.003), 0.7);
      // 低音の出ない機材でも鼓動と分かるよう、胸の内側で鳴る「ドッ」を上に重ねる
      mix(x, blip(n, sr, 210, 120, 0.1, 0, 'sine', 0.003), 0.62);
      mix(x, blip(n, sr, 250, 150, 0.075, 0.22, 'sine', 0.003), 0.45);
      mix(x, noise(n, sr, r, 'bp', 430, 0.9, 0.03, 0, 0.002), 1.7);
      mix(x, noise(n, sr, r, 'bp', 520, 0.9, 0.024, 0.22, 0.002), 1.2);
      saturate(x, 1.8, 0.2);
      return finish([x], sr, 0.95, 0.04)[0]!;
    }
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}

// ── UI ──
export const UI_KINDS = ['click', 'move', 'select', 'back', 'equip', 'tab', 'launch', 'deny'] as const;
export type UiKind = (typeof UI_KINDS)[number];

export function renderUi(kind: UiKind, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const tick = (x: Float32Array, at: number, hz: number, gain: number, tau = 0.006): void => {
    mix(x, noise(x.length, sr, r, 'bp', hz, 3.5, tau * 0.35, at), gain * 2);
    mix(x, modal(x.length, sr, [
      { f: hz * 0.52, a: 0.5, tau },
      { f: hz * 0.93, a: 0.25, tau: tau * 0.7 },
    ], at), gain);
  };
  const low = (x: Float32Array, at: number, f0: number, f1: number, dur: number, gain: number): void => {
    mix(x, blip(x.length, sr, f0, f1, dur, at), gain);
  };
  const swish = (x: Float32Array, at: number, dur: number, from: number, to: number, gain: number): void => {
    const s = white(len(dur, sr), r);
    sweep(s, sr, 'bp', (t) => from * Math.pow(to / from, t / dur), 2);
    bell(s, 0.55);
    mix(x, s, gain, at * sr);
  };
  let x: Float32Array;
  switch (kind) {
    case 'click':
      x = zeros(len(0.07, sr));
      tick(x, 0, 4200, 0.9);
      low(x, 0, 240, 150, 0.025, 0.4);
      break;
    case 'move':
      x = zeros(len(0.04, sr));
      tick(x, 0, 3000, 0.6, 0.004);
      break;
    case 'select':
      x = zeros(len(0.2, sr));
      tick(x, 0, 3400, 0.9, 0.01);
      tick(x, 0.045, 2300, 0.8, 0.018);
      low(x, 0.045, 150, 80, 0.07, 0.7);
      break;
    case 'back':
      x = zeros(len(0.14, sr));
      tick(x, 0, 2300, 0.8, 0.008);
      tick(x, 0.038, 1500, 0.6, 0.012);
      low(x, 0.036, 130, 90, 0.04, 0.35);
      break;
    case 'equip':
      x = zeros(len(0.34, sr));
      swish(x, 0, 0.09, 900, 2600, 0.5);
      tick(x, 0.075, 2600, 0.9, 0.018);
      low(x, 0.08, 220, 110, 0.06, 0.6);
      tick(x, 0.17, 3800, 0.65, 0.012);
      break;
    case 'tab':
      x = zeros(len(0.12, sr));
      swish(x, 0, 0.07, 1600, 4200, 0.45);
      tick(x, 0.05, 3600, 0.55);
      break;
    case 'launch': {
      x = zeros(len(1.5, sr));
      swish(x, 0, 0.5, 250, 5200, 0.8);
      low(x, 0.46, 120, 32, 0.5, 1.5);
      mix(x, noise(x.length, sr, r, 'lp', 900, 0.7, 0.18, 0.46, 0.002), 1.4);
      tick(x, 0.46, 2100, 1.2, 0.05);
      mix(x, modal(x.length, sr, [
        { f: 220, a: 0.35, tau: 0.35 },
        { f: 331, a: 0.24, tau: 0.3 },
        { f: 442, a: 0.14, tau: 0.22 },
        { f: 1330, a: 0.05, tau: 0.25 },
      ], 0.47));
      saturate(x, 1.6, 0.1);
      break;
    }
    case 'deny':
      x = zeros(len(0.2, sr));
      for (const at of [0, 0.085]) {
        const b = tone(len(0.06, sr), sr, 150, 0, 'square');
        filter(b, sr, 'lp', 1200, 0.9);
        bell(b, 0.15);
        mix(x, b, 0.7, at * sr);
      }
      break;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
  return finish([x], sr, 0.9, 0.012)[0]!;
}

// ── 無線 ──
const VOWELS: readonly (readonly [number, number])[] = [
  [730, 1150], [300, 2250], [340, 1250], [530, 1850], [500, 900],
];

export function renderSquelch(open: boolean, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(open ? 0.14 : 0.18, sr);
  const x = zeros(n);
  if (open) {
    mix(x, noise(n, sr, r, 'bp', 2200, 0.8, 0.03, 0, 0.0004), 1.4);
    mix(x, blip(n, sr, 1720, 1720, 0.035, 0.05), 0.35);
  } else {
    mix(x, blip(n, sr, 1240, 1240, 0.03, 0), 0.35);
    mix(x, noise(n, sr, r, 'bp', 1800, 0.7, 0.045, 0.045, 0.0004), 1.5);
  }
  filter(x, sr, 'hp', 320);
  filter(x, sr, 'lp', 3600);
  return finish([x], sr, 0.9, 0.01)[0]!;
}

/** 言葉にはならない無線の声。音節の並びと抑揚だけで「誰かが報告している」と分かる。 */
export function renderChatter(seconds: number, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(seconds, sr);
  const x = zeros(n);
  const base = between(r, 104, 138);
  let at = 0.02;
  while (at < seconds - 0.08) {
    const dur = Math.min(between(r, 0.075, 0.17), seconds - at - 0.02);
    const m = len(dur, sr);
    const v = VOWELS[Math.floor(r() * VOWELS.length)]!;
    const v2 = VOWELS[Math.floor(r() * VOWELS.length)]!;
    const pitch = base * between(r, 0.86, 1.28) * (1 - 0.18 * (at / seconds));
    const glottal = tone(m, sr, (t) => pitch * (1 + 0.06 * Math.sin((t / dur) * Math.PI)) + between(r, -2, 2), r(), 'saw');
    const f1 = glottal.slice();
    sweep(f1, sr, 'bp', (t) => v[0] + (v2[0] - v[0]) * (t / dur), 6);
    const f2 = glottal;
    sweep(f2, sr, 'bp', (t) => v[1] + (v2[1] - v[1]) * (t / dur), 8);
    mix(f1, f2, 0.7);
    bell(f1, 0.3);
    mix(x, f1, 2.4, at * sr);
    if (r() < 0.6) {
      const c = noise(len(0.04, sr), sr, r, 'hp', between(r, 1800, 3400), 0.8, 0.012);
      mix(x, c, 0.35, Math.max(0, at - 0.022) * sr);
    }
    at += dur + (r() < 0.18 ? between(r, 0.1, 0.2) : between(r, 0.012, 0.05));
  }
  // 無線機の帯域と歪み
  filter(x, sr, 'hp', 380);
  filter(x, sr, 'hp', 300);
  filter(x, sr, 'lp', 3300);
  filter(x, sr, 'peak', 1700, 1, 5);
  saturate(x, wobble(r, 2.6, 0.1), 0.12);
  const hiss = pink(n, r);
  filter(hiss, sr, 'bp', 2000, 0.6);
  mix(x, hiss, db(-24));
  return finish([x], sr, 0.9, 0.012)[0]!;
}
