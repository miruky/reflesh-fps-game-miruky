// 特殊兵装と近接の音。火薬の層は使わず、弦・風・放電・回転で作る。
import { between, bell, comb, env, filter, finish, len, mix, modal, pink, rng, saturate, shape, sweep, tone, white, wobble, zeros, type Rng } from '../dsp';

export const SPECIAL_KINDS = [
  'bow', 'bowdraw', 'fan', 'staff', 'staffcharge', 'staffhit', 'beam', 'minigun', 'spinup', 'spindown', 'shuriken', 'swing', 'punch',
] as const;
export type SpecialKind = (typeof SPECIAL_KINDS)[number];

/** 短い火花を不規則に並べる(放電)。 */
function crackle(n: number, sr: number, r: Rng, count: number, fromS: number, toS: number, hpHz: number): Float32Array {
  const x = zeros(n);
  for (let i = 0; i < count; i += 1) {
    const u = r();
    const bit = white(len(between(r, 0.0012, 0.006), sr), r);
    env(bit, sr, between(r, 0.0006, 0.002), 0.0001);
    mix(x, bit, between(r, 0.35, 1) * (1 - u * 0.6), (fromS + u * (toS - fromS)) * sr);
  }
  filter(x, sr, 'hp', hpHz, 0.7);
  return x;
}

function bow(sr: number, r: Rng): Float32Array {
  const n = len(0.75, sr);
  const f = wobble(r, 112, 0.04);
  // 弦は少しだけ倍音がずれる
  const x = modal(n, sr, [1, 2.01, 3.03, 4.06, 5.1, 6.16].map((h, i) => ({ f: f * h, a: 0.8 / (i + 1), tau: 0.16 / (1 + i * 0.35) })));
  const slap = white(len(0.03, sr), r);
  filter(slap, sr, 'hp', 2600);
  env(slap, sr, 0.004, 0.0001);
  mix(x, slap, 0.9);
  const limb = modal(n, sr, [{ f: wobble(r, 310, 0.05), a: 0.5, tau: 0.03 }, { f: wobble(r, 780, 0.05), a: 0.25, tau: 0.018 }]);
  mix(x, limb);
  const air = white(len(0.34, sr), r);
  sweep(air, sr, 'bp', (t) => 900 + 2600 * Math.exp(-t / 0.09), 1.4);
  bell(air, 0.18);
  mix(x, air, 0.55, 0.012 * sr);
  // 澄んだ余韻
  mix(x, modal(n, sr, [{ f: 880, a: 0.07, tau: 0.22 }, { f: 1318, a: 0.045, tau: 0.16 }], 0.012));
  return x;
}

function bowDraw(sr: number, r: Rng): Float32Array {
  const n = len(0.22, sr);
  const x = zeros(n);
  // きしみ: 細かな滑り出しの連なり
  let t = 0.004;
  while (t < 0.17) {
    const grain = white(len(0.006, sr), r);
    filter(grain, sr, 'bp', between(r, 900, 2100), 7);
    env(grain, sr, 0.0018, 0.0002);
    mix(x, grain, between(r, 0.4, 1), t * sr);
    t += between(r, 0.006, 0.016);
  }
  mix(x, modal(n, sr, [{ f: wobble(r, 240, 0.06), a: 0.05, tau: 0.08 }]));
  bell(x, 0.55);
  return x;
}

function fan(sr: number, r: Rng): Float32Array {
  const n = len(0.5, sr);
  const x = pink(n, r);
  const peak = wobble(r, 1900, 0.12);
  sweep(x, sr, 'bp', (t) => 260 + peak * Math.exp(-(((t - 0.11) / 0.085) ** 2)), 1.6);
  shape(x, sr, (t) => Math.exp(-(((t - 0.12) / 0.09) ** 2)));
  const body = white(n, r);
  filter(body, sr, 'lp', 240);
  shape(body, sr, (t) => Math.exp(-(((t - 0.13) / 0.07) ** 2)));
  mix(x, body, 0.9);
  // 刃が鳴る薄い金属音
  mix(x, modal(n, sr, [{ f: wobble(r, 3150, 0.03), a: 0.16, tau: 0.09 }, { f: wobble(r, 4720, 0.03), a: 0.11, tau: 0.06 }], 0.07));
  return x;
}

function staff(sr: number, r: Rng): Float32Array {
  const n = len(0.62, sr);
  const x = zeros(n);
  const whine = tone(len(0.06, sr), sr, (t) => 900 + 32000 * t, 0, 'saw');
  shape(whine, sr, (t) => Math.min(1, t / 0.05));
  mix(x, whine, 0.35);
  const snap = white(len(0.05, sr), r);
  filter(snap, sr, 'hp', 2400);
  env(snap, sr, 0.007, 0.0001);
  mix(x, snap, 1.3, 0.055 * sr);
  mix(x, crackle(n, sr, r, 46, 0.056, 0.34, 1500), 0.9);
  const low = tone(n, sr, (t) => 42 + 78 * Math.exp(-t / 0.08));
  env(low, sr, 0.16, 0.002, 0.055);
  mix(x, low, 0.9);
  const air = pink(n, r);
  sweep(air, sr, 'bp', (t) => 700 + 2600 * Math.exp(-t / 0.12), 0.8);
  env(air, sr, 0.14, 0.002, 0.055);
  mix(x, air, 0.9);
  saturate(x, 2.6, 0.2);
  comb(x, sr, 0.0023, 0.35, 4200);
  return x;
}

function staffCharge(sr: number, r: Rng): Float32Array {
  const n = len(0.14, sr);
  const x = crackle(n, sr, r, 14, 0.004, 0.11, 1800);
  const hum = tone(n, sr, wobble(r, 190, 0.08), 0, 'saw');
  filter(hum, sr, 'bp', 760, 2.5);
  mix(x, hum, 0.5);
  bell(x, 0.4);
  return x;
}

function staffHit(sr: number, r: Rng): Float32Array {
  const n = len(1.1, sr);
  const x = zeros(n);
  const snap = white(len(0.08, sr), r);
  env(snap, sr, 0.012, 0.0001);
  mix(x, snap, 1.4);
  mix(x, crackle(n, sr, r, 90, 0.01, 0.55, 1200), 0.8);
  const boom = tone(n, sr, (t) => 24 + 46 * Math.exp(-t / 0.18));
  env(boom, sr, 0.3, 0.002);
  mix(x, boom, 1.2);
  const roar = pink(n, r);
  sweep(roar, sr, 'lp', (t) => 260 + 3800 * Math.exp(-t / 0.14), 0.7);
  env(roar, sr, 0.26, 0.002);
  mix(x, roar, 1.4);
  saturate(x, 3.2, 0.2);
  return x;
}

function beam(sr: number, r: Rng): Float32Array {
  const n = len(0.34, sr);
  const carrier = wobble(r, 620, 0.04);
  const x = zeros(n);
  let pc = 0;
  let pm = 0;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    // 指数 6→1 の周波数変調で、開いた瞬間だけ金属的に割れる
    const index = 1 + 5 * Math.exp(-t / 0.05);
    const f = carrier * (1 + 1.1 * Math.exp(-t / 0.03));
    pm += (f * 1.41) / sr;
    pc += f / sr;
    x[i] = Math.sin(2 * Math.PI * pc + index * Math.sin(2 * Math.PI * pm)) * (1 - Math.exp(-t / 0.002)) * Math.exp(-t / 0.085);
  }
  const hiss = white(n, r);
  filter(hiss, sr, 'bp', 3600, 1.6);
  env(hiss, sr, 0.06, 0.001);
  mix(x, hiss, 0.7);
  const sub = tone(n, sr, (t) => 70 + 150 * Math.exp(-t / 0.04));
  env(sub, sr, 0.07, 0.001);
  mix(x, sub, 0.7);
  saturate(x, 1.8, 0.15);
  return x;
}

// 1分に千発を超えるので、胴だけを短く切る
function minigun(sr: number, r: Rng): Float32Array {
  const n = len(0.13, sr);
  const x = white(n, r);
  filter(x, sr, 'hp', wobble(r, 2600, 0.1));
  env(x, sr, 0.0035, 0.0001);
  const body = pink(n, r);
  sweep(body, sr, 'bp', (t) => 700 + 1200 * Math.exp(-t / 0.008), 0.9);
  env(body, sr, 0.018, 0.0002);
  mix(x, body, 1.8);
  const low = tone(n, sr, (t) => 75 + 100 * Math.exp(-t / 0.012));
  env(low, sr, 0.022, 0.0003);
  mix(x, low, 0.85);
  mix(x, modal(n, sr, [{ f: wobble(r, 2150, 0.06), a: 0.18, tau: 0.008 }, { f: wobble(r, 3900, 0.06), a: 0.1, tau: 0.006 }], 0.009));
  saturate(x, 3.4, 0.25);
  return x;
}

/** 回転機構。from→to の回転数で、唸りと歯車の刻みを作る。 */
function spin(sr: number, r: Rng, dur: number, from: number, to: number): Float32Array {
  const n = len(dur, sr);
  const at = (t: number): number => from + (to - from) * Math.min(1, t / (dur * 0.85)) ** 0.7;
  const x = tone(n, sr, at, 0, 'saw');
  mix(x, tone(n, sr, (t) => at(t) * 2.02, 0.3, 'saw'), 0.5);
  filter(x, sr, 'lp', 2200);
  const gears = white(n, r);
  filter(gears, sr, 'bp', 3400, 2);
  let phase = 0;
  for (let i = 0; i < n; i += 1) {
    phase += (at(i / sr) * 0.35) / sr;
    gears[i]! *= Math.max(0, Math.sin(2 * Math.PI * phase)) ** 6;
  }
  mix(x, gears, 1.4);
  shape(x, sr, (t) => Math.min(1, t / 0.04) * Math.min(1, (dur - t) / (dur * 0.35)));
  return x;
}

function shuriken(sr: number, r: Rng): Float32Array {
  const n = len(0.3, sr);
  const x = modal(n, sr, [
    { f: wobble(r, 2300, 0.04), a: 0.55, tau: 0.035 },
    { f: wobble(r, 3720, 0.04), a: 0.4, tau: 0.028 },
    { f: wobble(r, 5900, 0.04), a: 0.25, tau: 0.018 },
  ]);
  const thunk = tone(n, sr, (t) => 90 + 130 * Math.exp(-t / 0.015));
  env(thunk, sr, 0.03, 0.0005);
  mix(x, thunk, 0.8);
  const tick = white(len(0.02, sr), r);
  filter(tick, sr, 'hp', 3000);
  env(tick, sr, 0.003, 0.0001);
  mix(x, tick, 0.8);
  return x;
}

function swing(sr: number, r: Rng): Float32Array {
  const n = len(0.26, sr);
  const x = white(n, r);
  const top = wobble(r, 2400, 0.15);
  sweep(x, sr, 'bp', (t) => 380 + top * Math.exp(-(((t - 0.085) / 0.05) ** 2)), 2.2);
  shape(x, sr, (t) => Math.exp(-(((t - 0.09) / 0.045) ** 2)));
  const cloth = pink(n, r);
  filter(cloth, sr, 'bp', 520, 1.2);
  bell(cloth, 0.4);
  mix(x, cloth, 0.35);
  return x;
}

// 打撃: 低い胴の当たりと、皮膚を叩く短い破裂
function punch(sr: number, r: Rng): Float32Array {
  const n = len(0.24, sr);
  const x = tone(n, sr, (t) => 62 + 150 * Math.exp(-t / 0.014));
  env(x, sr, 0.045, 0.0004);
  const smack = white(len(0.05, sr), r);
  filter(smack, sr, 'bp', wobble(r, 1700, 0.15), 0.8);
  env(smack, sr, 0.008, 0.0001);
  mix(x, smack, 2.2);
  const meat = pink(n, r);
  sweep(meat, sr, 'lp', (t) => 300 + 1500 * Math.exp(-t / 0.02), 0.9);
  env(meat, sr, 0.035, 0.0005);
  mix(x, meat, 1.6);
  saturate(x, 2.4, 0.2);
  return x;
}

export function renderSpecial(kind: SpecialKind, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const x = ((): Float32Array => {
    switch (kind) {
      case 'bow': return bow(sr, r);
      case 'bowdraw': return bowDraw(sr, r);
      case 'fan': return fan(sr, r);
      case 'staff': return staff(sr, r);
      case 'staffcharge': return staffCharge(sr, r);
      case 'staffhit': return staffHit(sr, r);
      case 'beam': return beam(sr, r);
      case 'minigun': return minigun(sr, r);
      case 'spinup': return spin(sr, r, 0.7, 45, 330);
      case 'spindown': return spin(sr, r, 0.85, 300, 38);
      case 'shuriken': return shuriken(sr, r);
      case 'swing': return swing(sr, r);
      case 'punch': return punch(sr, r);
    }
  })();
  return finish([x], sr, 0.98, 0.012)[0]!;
}
