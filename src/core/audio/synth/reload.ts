// 武器ごとのリロード音。打点(抜く・落ちる・差す・閉じる)を1本ずつ焼き、
// 再生の時刻は手の動きの cue に合わせる。
import {
  between, bell, env, filter, finish, len, mix, modal, pink, rng, shape, sweep, tone, white, wobble, zeros, type Rng,
} from '../dsp';

export const RELOAD_FAMILIES = [
  'rifle', 'smg', 'pistol', 'sniper', 'lmg', 'pan', 'shells', 'cylinder', 'rocket', 'musket', 'staff', 'bow',
] as const;
export type ReloadFamily = (typeof RELOAD_FAMILIES)[number];
export type ReloadPhase = 'out' | 'drop' | 'in' | 'close';

/** 金属の打ち合わせ: 短い雑音 + 不揃いな共鳴。 */
function clack(x: Float32Array, sr: number, r: Rng, at: number, pitch: number, gain: number, ring = 0.012): Float32Array {
  const n = x.length;
  const click = white(n, r);
  filter(click, sr, 'hp', 1800 * pitch);
  env(click, sr, 0.0016, 0.00005, at);
  mix(x, click, gain * 0.9);
  mix(x, modal(n, sr, [
    { f: wobble(r, 1150 * pitch, 0.08), a: 0.55, tau: ring, phase: r() * 6 },
    { f: wobble(r, 2350 * pitch, 0.08), a: 0.45, tau: ring * 0.8, phase: r() * 6 },
    { f: wobble(r, 3900 * pitch, 0.08), a: 0.3, tau: ring * 0.55, phase: r() * 6 },
    { f: wobble(r, 5800 * pitch, 0.08), a: 0.16, tau: ring * 0.4, phase: r() * 6 },
  ], at), gain);
  return x;
}

/** 重い当たり(箱や機関部が座る音)。 */
function clunk(x: Float32Array, sr: number, r: Rng, at: number, hz: number, gain: number): Float32Array {
  const n = x.length;
  mix(x, modal(n, sr, [
    { f: wobble(r, hz, 0.08), a: 0.8, tau: 0.028 },
    { f: wobble(r, hz * 2.35, 0.08), a: 0.4, tau: 0.018 },
  ], at), gain);
  const body = white(n, r);
  filter(body, sr, 'lp', hz * 7, 0.8);
  env(body, sr, 0.006, 0.0002, at);
  mix(x, body, gain * 0.9);
  return x;
}

/** こすれ(抜き差しや遊底の滑り)。 */
function scrape(x: Float32Array, sr: number, r: Rng, at: number, dur: number, from: number, to: number, gain: number): Float32Array {
  const m = len(dur, sr);
  const s = white(m, r);
  sweep(s, sr, 'bp', (t) => from + (to - from) * (t / dur), 2.2);
  bell(s, 0.6);
  // 細かい段つき(擦れ)
  const rate = between(r, 180, 320);
  shape(s, sr, (t) => 0.7 + 0.3 * Math.abs(Math.sin(t * rate * Math.PI)));
  return mix(x, s, gain * 1.6, at * sr);
}

function cloth(x: Float32Array, sr: number, r: Rng, at: number, dur: number, gain: number): Float32Array {
  const s = pink(len(dur, sr), r);
  filter(s, sr, 'hp', 1400);
  filter(s, sr, 'lp', 4500);
  bell(s, 0.4);
  return mix(x, s, gain * 2, at * sr);
}

interface FamilyTone { pitch: number; heft: number }
const TONES: Record<ReloadFamily, FamilyTone> = {
  rifle: { pitch: 1, heft: 1 },
  smg: { pitch: 1.2, heft: 0.75 },
  pistol: { pitch: 1.35, heft: 0.55 },
  sniper: { pitch: 0.82, heft: 1.2 },
  lmg: { pitch: 0.72, heft: 1.5 },
  pan: { pitch: 0.78, heft: 1.4 },
  shells: { pitch: 0.95, heft: 0.9 },
  cylinder: { pitch: 1.25, heft: 0.7 },
  rocket: { pitch: 0.6, heft: 1.6 },
  musket: { pitch: 0.85, heft: 1 },
  staff: { pitch: 1, heft: 1 },
  bow: { pitch: 1, heft: 1 },
};

export function renderReload(family: ReloadFamily, phase: ReloadPhase, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const t = TONES[family];
  const p = t.pitch;
  const heavy = t.heft;
  const x = zeros(len(phase === 'close' ? 0.46 : 0.4, sr));
  const boxy = family === 'lmg' || family === 'pan';

  if (family === 'staff') {
    const base = phase === 'out' ? 520 : phase === 'in' ? 880 : 1320;
    const slide = phase === 'out' ? -0.6 : 0.5;
    for (const [i, ratio] of [1, 1.5, 2.01, 3.03].entries()) {
      const v = tone(x.length, sr, (u) => base * ratio * (1 + slide * u), i * 0.23);
      env(v, sr, 0.13 - i * 0.02, 0.012);
      mix(x, v, 0.5 / (i + 1));
    }
    const spark = white(x.length, r);
    filter(spark, sr, 'hp', 5000);
    shape(spark, sr, (u) => (Math.sin(u * 310) > 0.6 ? Math.exp(-u / 0.09) : 0));
    mix(x, spark, 0.35);
    return finish([x], sr, 0.9, 0.04)[0]!;
  }
  if (family === 'bow') {
    if (phase === 'out') {
      scrape(x, sr, r, 0.0, 0.2, 900, 2600, 0.7);
      clack(x, sr, r, 0.19, 1.5, 0.25, 0.006);
    } else if (phase === 'in') {
      clack(x, sr, r, 0.01, 1.7, 0.6, 0.006);
      clunk(x, sr, r, 0.015, 320, 0.25);
    } else {
      // 弦のきしみ
      const creak = tone(x.length, sr, (u) => 90 + 70 * u + 8 * Math.sin(u * 60), 0, 'saw');
      filter(creak, sr, 'bp', 820, 4);
      shape(creak, sr, (u) => Math.max(0, Math.sin(Math.min(1, u / 0.34) * Math.PI)) * (0.6 + 0.4 * Math.abs(Math.sin(u * 95))));
      mix(x, creak, 2.2);
    }
    return finish([x], sr, 0.9, 0.03)[0]!;
  }

  switch (phase) {
    case 'out':
      cloth(x, sr, r, 0, 0.14, 0.5);
      if (family === 'cylinder') {
        clack(x, sr, r, 0.02, p, 0.7);
        scrape(x, sr, r, 0.03, 0.06, 1500, 900, 0.4);
        // 空薬莢がこぼれる
        for (let i = 0; i < 6; i += 1) {
          const at = between(r, 0.12, 0.3);
          mix(x, modal(x.length, sr, [
            { f: between(r, 3200, 5200), a: 0.3, tau: 0.02 },
            { f: between(r, 5600, 7800), a: 0.15, tau: 0.012 },
          ], at));
        }
      } else if (family === 'musket') {
        const powder = white(x.length, r);
        filter(powder, sr, 'bp', 4200, 0.8);
        shape(powder, sr, (u) => (u > 0.04 && u < 0.32 ? 0.5 * Math.sin(((u - 0.04) / 0.28) * Math.PI) * (0.6 + 0.4 * Math.sin(u * 700)) : 0));
        mix(x, powder);
        clack(x, sr, r, 0.03, 0.9, 0.4);
      } else if (family === 'shells') {
        // ポンプを引く
        clack(x, sr, r, 0.01, 0.85, 0.8, 0.018);
        scrape(x, sr, r, 0.025, 0.085, 2400, 1200, 0.6);
        clunk(x, sr, r, 0.11, 240, 0.75);
      } else {
        clack(x, sr, r, 0.012, p * 1.25, 0.55, 0.007);
        scrape(x, sr, r, 0.04, boxy ? 0.13 : 0.085, 1900 * p, 1100 * p, 0.55 * heavy);
        clack(x, sr, r, boxy ? 0.18 : 0.13, p * 0.8, 0.45 * heavy, 0.014);
        if (boxy) clunk(x, sr, r, 0.19, 170, 0.6);
      }
      break;
    case 'drop':
      // 落ちた弾倉が跳ねて転がる
      clunk(x, sr, r, 0.005, 210 * (p * 0.7 + 0.3), 0.9 * Math.min(1.2, heavy));
      clack(x, sr, r, 0.008, p * 0.9, 0.5, 0.022);
      clunk(x, sr, r, between(r, 0.09, 0.12), 260 * p, 0.4);
      clack(x, sr, r, between(r, 0.1, 0.13), p, 0.25, 0.016);
      clack(x, sr, r, between(r, 0.17, 0.22), p * 1.1, 0.12, 0.012);
      break;
    case 'in':
      if (family === 'shells') {
        scrape(x, sr, r, 0.0, 0.035, 1600, 2600, 0.5);
        clunk(x, sr, r, 0.032, 420, 0.55);
        clack(x, sr, r, 0.052, 1.3, 0.75, 0.008);
      } else if (family === 'musket') {
        scrape(x, sr, r, 0.0, 0.1, 1200, 2600, 0.5);
        clunk(x, sr, r, 0.11, 360, 0.5);
        scrape(x, sr, r, 0.18, 0.08, 2600, 1200, 0.45);
        clunk(x, sr, r, 0.27, 300, 0.6);
      } else {
        cloth(x, sr, r, 0, 0.09, 0.35);
        scrape(x, sr, r, 0.01, boxy ? 0.11 : 0.06, 1000 * p, 1900 * p, 0.45);
        const seat = boxy ? 0.125 : 0.075;
        clunk(x, sr, r, seat, (family === 'rocket' ? 120 : 250) * (p * 0.5 + 0.5), 1.0 * heavy);
        clack(x, sr, r, seat + 0.004, p, 0.8, 0.013);
        clack(x, sr, r, seat + 0.052, p * 1.3, 0.4, 0.007);
        if (family === 'lmg') {
          // 弾帯が揺れる
          for (let i = 0; i < 14; i += 1) {
            mix(x, modal(x.length, sr, [{ f: between(r, 2600, 5200), a: between(r, 0.08, 0.22), tau: 0.006 }], between(r, 0.17, 0.37)));
          }
        }
        if (family === 'pan') {
          for (let i = 0; i < 6; i += 1) clack(x, sr, r, 0.17 + i * 0.026, 1.5, 0.16, 0.004);
        }
      }
      break;
    case 'close':
      if (family === 'sniper') {
        // ボルト: 起こす → 引く → 押す → 倒す
        clack(x, sr, r, 0.004, 1.15, 0.6, 0.009);
        scrape(x, sr, r, 0.045, 0.07, 2300, 1300, 0.6);
        clack(x, sr, r, 0.115, 0.85, 0.75, 0.018);
        scrape(x, sr, r, 0.18, 0.065, 1200, 2300, 0.55);
        clunk(x, sr, r, 0.248, 300, 0.85);
        clack(x, sr, r, 0.3, 1.05, 0.65, 0.012);
      } else if (family === 'shells') {
        scrape(x, sr, r, 0.0, 0.07, 1100, 2500, 0.6);
        clunk(x, sr, r, 0.068, 280, 1);
        clack(x, sr, r, 0.072, 0.95, 0.9, 0.02);
      } else if (family === 'cylinder') {
        scrape(x, sr, r, 0.0, 0.035, 900, 1500, 0.35);
        clack(x, sr, r, 0.036, 1.1, 1, 0.02);
        clunk(x, sr, r, 0.038, 380, 0.5);
      } else if (family === 'musket') {
        clack(x, sr, r, 0.005, 0.9, 0.6, 0.012);
        clack(x, sr, r, 0.07, 1.2, 0.85, 0.016);
      } else if (family === 'rocket') {
        clunk(x, sr, r, 0.005, 160, 1);
        clack(x, sr, r, 0.012, 0.65, 0.8, 0.028);
        clack(x, sr, r, 0.11, 0.9, 0.6, 0.014);
      } else {
        // 引いて放す2打
        clack(x, sr, r, 0.004, p * 0.95, 0.65, 0.012);
        scrape(x, sr, r, 0.012, 0.07, 2600 * p, 1500 * p, 0.55);
        clack(x, sr, r, 0.085, p * 0.8, 0.5, 0.014);
        clunk(x, sr, r, 0.16, 260 * p, 0.9 * heavy);
        clack(x, sr, r, 0.163, p * 1.05, 1, 0.02);
      }
      break;
    default: {
      const _exhaustive: never = phase;
      return _exhaustive;
    }
  }
  filter(x, sr, 'hp', 90);
  return finish([x], sr, 0.92, 0.03)[0]!;
}
