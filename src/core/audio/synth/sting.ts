// 試合の出来事を知らせる短い音(勲章、陣地、補給、扉、波の始まりなど)。
import { between, bell, env, filter, finish, len, mix, modal, pink, rng, saturate, shape, sweep, tone, white, wobble, zeros, type Rng } from '../dsp';

export const STING_KINDS = [
  'medal', 'streak', 'capture', 'lost', 'unlock', 'deny', 'smoke', 'mantle',
  'pickup', 'upgrade', 'door', 'horde',
] as const;
export type StingKind = (typeof STING_KINDS)[number];
/** ゾンビでしか鳴らない物(そのモードに入る時に焼く)。 */
export const ZOMBIE_STINGS: readonly StingKind[] = ['pickup', 'upgrade', 'door', 'horde'];

/** 金管風の和音。開きながら立ち上がる。 */
function brass(sr: number, dur: number, freqs: readonly number[], open = 2600): Float32Array {
  const n = len(dur, sr);
  const x = zeros(n);
  freqs.forEach((f, i) => {
    mix(x, tone(n, sr, f * 0.997, i * 0.17, 'saw'), 0.5 / freqs.length);
    mix(x, tone(n, sr, f * 1.003, i * 0.41, 'saw'), 0.5 / freqs.length);
  });
  sweep(x, sr, 'lp', (t) => 500 + open * (1 - Math.exp(-t / 0.035)) * Math.exp(-t / (dur * 0.7)), 0.9);
  shape(x, sr, (t) => (1 - Math.exp(-t / 0.012)) * (t < dur * 0.45 ? 1 : Math.exp(-(t - dur * 0.45) / (dur * 0.17))));
  return x;
}

/** 鐘。倍音を少し外して金属の硬さを出す。 */
function chime(sr: number, dur: number, f: number, start = 0): Float32Array {
  const n = len(dur + start, sr);
  const tau = dur * 0.22;
  return modal(n, sr, [
    { f, a: 0.6, tau },
    { f: f * 2.004, a: 0.25, tau: tau * 0.6 },
    { f: f * 2.76, a: 0.16, tau: tau * 0.4 },
    { f: f * 5.4, a: 0.07, tau: tau * 0.18 },
  ], start);
}

function thump(sr: number, f0: number, f1: number, tau: number, start = 0): Float32Array {
  const n = len(tau * 6 + start, sr);
  const s = start;
  const x = tone(n, sr, (t) => f1 + (f0 - f1) * Math.exp(-Math.max(0, t - s) / (tau * 0.4)));
  env(x, sr, tau, 0.001, start);
  return x;
}

function click(sr: number, r: Rng, hz: number): Float32Array {
  const x = white(len(0.012, sr), r);
  filter(x, sr, 'hp', hz);
  env(x, sr, 0.0018, 0.0001);
  return x;
}

const RENDER: Record<StingKind, (sr: number, r: Rng) => Float32Array> = {
  medal: (sr, r) => {
    const x = zeros(len(0.6, sr));
    mix(x, chime(sr, 0.5, 1318.5), 0.8);
    mix(x, chime(sr, 0.45, 1975.5, 0.012), 0.4);
    mix(x, thump(sr, 170, 78, 0.05), 0.75);
    mix(x, click(sr, r, 3500), 0.6);
    return x;
  },
  streak: (sr, r) => {
    const x = zeros(len(0.95, sr));
    mix(x, brass(sr, 0.16, [220, 329.6, 440]), 0.9);
    mix(x, brass(sr, 0.8, [293.7, 440, 587.3], 3400), 1, 0.12 * sr);
    mix(x, thump(sr, 150, 52, 0.09), 0.9);
    mix(x, thump(sr, 150, 52, 0.14, 0.12), 1);
    mix(x, chime(sr, 0.7, 1174.7, 0.12), 0.22);
    mix(x, click(sr, r, 2500), 0.5);
    return x;
  },
  capture: (sr, r) => {
    const x = zeros(len(0.9, sr));
    mix(x, chime(sr, 0.55, 784), 0.7);
    mix(x, chime(sr, 0.7, 1174.7, 0.11), 0.75);
    mix(x, brass(sr, 0.7, [196, 293.7, 392], 1800), 0.55, 0.1 * sr);
    mix(x, thump(sr, 130, 62, 0.07), 0.6);
    mix(x, click(sr, r, 3000), 0.4);
    return x;
  },
  lost: (sr) => {
    const x = zeros(len(1.0, sr));
    mix(x, brass(sr, 0.24, [329.6, 392], 1500), 0.9);
    mix(x, brass(sr, 0.75, [246.9, 293.7], 1100), 1, 0.2 * sr);
    mix(x, thump(sr, 110, 44, 0.12), 0.8);
    mix(x, thump(sr, 95, 38, 0.18, 0.2), 0.8);
    return x;
  },
  unlock: (sr, r) => {
    const x = zeros(len(1.5, sr));
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => mix(x, chime(sr, 0.9, f, i * 0.085), 0.5));
    mix(x, brass(sr, 1.1, [261.6, 392, 523.3], 2800), 0.7, 0.3 * sr);
    mix(x, thump(sr, 140, 55, 0.12, 0.3), 0.7);
    const air = white(len(0.6, sr), r);
    filter(air, sr, 'hp', 5200);
    bell(air, 0.7);
    mix(x, air, 0.18, 0.05 * sr);
    return x;
  },
  deny: (sr, r) => {
    const x = zeros(len(0.34, sr));
    for (const [at, f] of [[0, 150], [0.12, 118]] as const) {
      const b = tone(len(0.09, sr), sr, f, 0, 'square');
      filter(b, sr, 'lp', 900);
      env(b, sr, 0.045, 0.002);
      mix(x, b, 0.8, at * sr);
      mix(x, thump(sr, 130, 60, 0.025, at), 0.6);
    }
    mix(x, click(sr, r, 1200), 0.4);
    return x;
  },
  smoke: (sr, r) => {
    const x = zeros(len(1.6, sr));
    mix(x, thump(sr, 260, 90, 0.035), 0.8);
    mix(x, click(sr, r, 1800), 0.7);
    const hiss = white(len(1.5, sr), r);
    filter(hiss, sr, 'hp', 2300);
    filter(hiss, sr, 'peak', 4200, 0.9, 4);
    shape(hiss, sr, (t) => (1 - Math.exp(-t / 0.05)) * Math.exp(-t / 0.55));
    mix(x, hiss, 0.5, 0.03 * sr);
    return x;
  },
  mantle: (sr, r) => {
    const x = zeros(len(0.42, sr));
    // 手を掛ける → 服が擦れる → 靴が蹴る
    mix(x, click(sr, r, 900), 0.8);
    mix(x, thump(sr, 210, 95, 0.02), 0.6);
    const cloth = pink(len(0.22, sr), r);
    filter(cloth, sr, 'bp', wobble(r, 900, 0.15), 0.8);
    bell(cloth, 0.45);
    mix(x, cloth, 1.5, 0.04 * sr);
    mix(x, thump(sr, 120, 58, 0.035, 0.2), 0.8);
    const scuff = white(len(0.07, sr), r);
    filter(scuff, sr, 'bp', 1900, 0.9);
    env(scuff, sr, 0.018, 0.002);
    mix(x, scuff, 0.8, 0.2 * sr);
    return x;
  },
  pickup: (sr, r) => {
    const x = zeros(len(0.75, sr));
    [880, 1174.7, 1568, 2093].forEach((f, i) => mix(x, chime(sr, 0.4, f, i * 0.05), 0.45));
    mix(x, thump(sr, 160, 70, 0.06), 0.7);
    const air = white(len(0.35, sr), r);
    sweep(air, sr, 'bp', (t) => 900 + 14000 * t, 1.5);
    bell(air, 0.6);
    mix(x, air, 0.35);
    return x;
  },
  upgrade: (sr, r) => {
    const x = zeros(len(3.0, sr));
    // 圧着 → 研磨と火花 → 仕上がりの鐘
    mix(x, thump(sr, 95, 28, 0.16), 1.3);
    const press = pink(len(0.5, sr), r);
    filter(press, sr, 'lp', 600);
    env(press, sr, 0.14, 0.006);
    mix(x, press, 1.4);
    mix(x, modal(len(0.5, sr), sr, [{ f: 410, a: 0.4, tau: 0.09 }, { f: 1130, a: 0.3, tau: 0.06 }, { f: 2270, a: 0.18, tau: 0.04 }]), 0.8);
    const grind = white(len(1.05, sr), r);
    sweep(grind, sr, 'bp', (t) => 1700 + 1900 * t + 160 * Math.sin(t * 150), 5);
    bell(grind, 0.6);
    mix(x, grind, 1.3, 0.85 * sr);
    for (let i = 0; i < 14; i += 1) mix(x, click(sr, r, 4200), between(r, 0.2, 0.65), (0.9 + r() * 0.95) * sr);
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => mix(x, chime(sr, 0.95, f, 1.95 + i * 0.08), 0.45));
    mix(x, brass(sr, 0.9, [130.8, 196, 261.6], 1700), 0.6, 1.95 * sr);
    mix(x, thump(sr, 120, 48, 0.14, 1.95), 0.9);
    return x;
  },
  door: (sr, r) => {
    const x = zeros(len(1.2, sr));
    mix(x, thump(sr, 100, 38, 0.1), 1.2);
    mix(x, modal(len(0.5, sr), sr, [{ f: 270, a: 0.45, tau: 0.08 }, { f: 760, a: 0.28, tau: 0.05 }, { f: 1830, a: 0.16, tau: 0.035 }]), 0.9);
    const drag = pink(len(0.5, sr), r);
    sweep(drag, sr, 'bp', (t) => 520 - 300 * t + 70 * Math.sin(t * 95), 2.4);
    bell(drag, 0.35);
    mix(x, drag, 2.2, 0.08 * sr);
    mix(x, thump(sr, 80, 34, 0.12, 0.55), 1);
    [523.3, 784, 1046.5].forEach((f, i) => mix(x, chime(sr, 0.5, f, 0.6 + i * 0.07), 0.3));
    return x;
  },
  horde: (sr, r) => {
    const n = len(2.2, sr);
    const x = zeros(n);
    for (const at of [0, 0.34, 0.62, 0.84]) mix(x, thump(sr, 105, 33, 0.11, at), 1);
    // 大勢の喉鳴りを重ねた地鳴り
    const growl = zeros(n);
    for (let i = 0; i < 6; i += 1) {
      const f0 = between(r, 55, 105);
      mix(growl, tone(n, sr, (t) => f0 * (1 - 0.18 * t) * (1 + 0.04 * Math.sin(t * between(r, 20, 40))), r(), 'saw'), 0.22);
    }
    sweep(growl, sr, 'bp', (t) => 420 + 260 * Math.sin(t * 2.4), 1.3);
    shape(growl, sr, (t) => Math.min(1, t / 0.5) * Math.exp(-Math.max(0, t - 1.1) / 0.35));
    mix(x, growl, 1.6);
    const rise = white(len(0.95, sr), r);
    sweep(rise, sr, 'bp', (t) => 400 + 2600 * t * t, 2);
    shape(rise, sr, (t) => (t / 0.95) ** 2);
    mix(x, rise, 0.5);
    mix(x, brass(sr, 1.1, [73.4, 77.8, 110], 1200), 0.9, 0.95 * sr);
    mix(x, thump(sr, 130, 30, 0.25, 0.95), 1.2);
    return x;
  },
};

export function renderSting(kind: StingKind, sr: number, seed: number): Float32Array {
  const x = RENDER[kind](sr, rng(seed));
  saturate(x, 1.3, 0.1);
  return finish([x], sr, 0.98, 0.03)[0]!;
}
