// 爆発・着弾・足音・薬莢・装備の擦れ・弾の通過。
import {
  between, comb, env, filter, finish, len, mix, modal, normalize, onePoleLp, pink, rng, saturate,
  shape, softLimit, sweep, tone, white, wobble, zeros, bell, brown, type Rng, type Partial1,
} from '../dsp';
import type { ImpactMaterial, SurfaceMaterial } from '../../../game/materials';

/** 短い雑音の粒(砂利、破片、雪の結晶)。 */
function grains(
  x: Float32Array,
  sr: number,
  r: Rng,
  count: number,
  from: number,
  to: number,
  hzLo: number,
  hzHi: number,
  gain: number,
  tau: number,
): Float32Array {
  for (let i = 0; i < count; i += 1) {
    const m = len(tau * 6, sr);
    const g = white(m, r);
    filter(g, sr, 'bp', between(r, hzLo, hzHi), between(r, 1.5, 4));
    env(g, sr, between(r, tau * 0.5, tau), 0.0002);
    const u = r();
    mix(x, g, gain * between(r, 0.35, 1), (from + u * u * (to - from)) * sr);
  }
  return x;
}

function noiseHit(n: number, sr: number, r: Rng, type: 'lp' | 'bp' | 'hp', hz: number, q: number, tau: number, attack = 0.0003, start = 0): Float32Array {
  const x = white(n, r);
  filter(x, sr, type, hz, q);
  return env(x, sr, tau, attack, start);
}

function thump(n: number, sr: number, f0: number, f1: number, tau: number, start = 0, attack = 0.001): Float32Array {
  const s = Math.round(start * sr);
  const x = zeros(n);
  let p = 0;
  for (let i = s; i < n; i += 1) {
    const t = (i - s) / sr;
    p += (f1 + (f0 - f1) * Math.exp(-t / (tau * 0.6))) / sr;
    x[i] = Math.sin(2 * Math.PI * p) * (1 - Math.exp(-t / attack)) * Math.exp(-t / tau);
  }
  return x;
}

// ── 爆発 ──
export function renderExplosion(far: boolean, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(far ? 3.2 : 2.9, sr);
  if (far) {
    const x = zeros(n);
    const body = pink(n, r);
    sweep(body, sr, 'lp', (t) => 400 + 2600 * Math.exp(-t / 0.08), 0.6);
    env(body, sr, 0.22, 0.014);
    mix(x, body, 1.3);
    mix(x, thump(n, sr, 70, 30, 0.45, 0, 0.012), 0.6);
    mix(x, thump(n, sr, 210, 96, 0.26, 0, 0.01), 0.5);
    // 遠くで空気が割れる中域。距離の鈍さは鳴らす側の低域通過に任せる
    const split = pink(n, r);
    sweep(split, sr, 'bp', (t) => 320 + 900 * Math.exp(-t / 0.1), 0.6);
    env(split, sr, 0.24, 0.008);
    mix(x, split, 1.5);
    const roll = brown(n, r);
    filter(roll, sr, 'lp', 420, 0.6);
    const f = between(r, 2, 3.4);
    shape(roll, sr, (t) => (1 - Math.exp(-t / 0.08)) * Math.exp(-t / 0.85) * (1 + 0.4 * Math.sin(t * f * 6.283)));
    mix(x, roll, 1.1);
    return finish([x], sr, 0.98, 0.25)[0]!;
  }
  const x = zeros(n);
  // 衝撃波(立ち上がり 0、持続 4ms)
  const T = 0.004;
  for (let i = 0; i < Math.min(n, len(T * 6, sr)); i += 1) {
    const u = i / sr / T;
    x[i] = (1 - u) * Math.exp(-1.4 * u) * 1.4;
  }
  mix(x, noiseHit(n, sr, r, 'hp', 1800, 0.7, 0.012, 0.0001), 0.85);
  const body = white(n, r);
  mix(body, pink(n, r), 1.2);
  sweep(body, sr, 'lp', (t) => 200 + 2300 * Math.exp(-t / 0.09), 0.8);
  env(body, sr, 0.15, 0.0015);
  mix(x, body, 1.15);
  mix(x, thump(n, sr, 95, 28, 0.35), 0.7);
  // 小さなスピーカーでも爆ぜて聞こえる中域の「バリッ」
  const crunch = white(n, r);
  sweep(crunch, sr, 'bp', (t) => 420 + 1500 * Math.exp(-t / 0.12), 0.7);
  env(crunch, sr, 0.2, 0.001);
  mix(x, crunch, 1.5);
  normalize([x], 0.9);
  saturate(x, 3.8, 0.2);
  mix(x, thump(n, sr, 95, 30, 0.3), 0.34);
  // 胸を押す帯。30〜60Hz だけでは、出せる機材でしか爆発に聞こえない
  mix(x, thump(n, sr, 240, 84, 0.2), 0.5);
  mix(x, thump(n, sr, 380, 150, 0.09), 0.24);
  mix(x, crunch, 0.55);
  // 降ってくる破片
  grains(x, sr, r, 14 + Math.floor(r() * 9), 0.12, 1.3, 600, 5200, 0.34, 0.012);
  for (let i = 0; i < 5; i += 1) {
    mix(x, thump(len(0.18, sr), sr, between(r, 120, 260), between(r, 60, 100), 0.03), between(r, 0.06, 0.18), between(r, 0.2, 1.3) * sr);
  }
  // 尾(RT60 2.5秒の轟き)
  const tail = brown(n, r);
  mix(tail, pink(n, r), 0.35);
  sweep(tail, sr, 'lp', (t) => 220 + 1500 * Math.exp(-t / 0.35), 0.6);
  shape(tail, sr, (t) => (1 - Math.exp(-t / 0.05)) * Math.exp((-6.91 * t) / 2.5));
  mix(x, tail, 0.75);
  // 峰だけが高い爆発は画面の大きさに負ける。最初の半秒を潰して厚くする
  normalize([x], 1.75);
  softLimit(x, 0.5);
  return finish([x], sr, 0.98, 0.3)[0]!;
}

// ── 着弾 ──
export function renderImpact(mat: ImpactMaterial, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(mat === 'metal' ? 0.42 : 0.3, sr);
  const x = zeros(n);
  switch (mat) {
    case 'concrete':
      mix(x, noiseHit(n, sr, r, 'hp', 3000, 0.7, 0.0015, 0.0001), 0.9);
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 1800, 0.2), 1.1, 0.02), 1.5);
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 620, 0.15), 1.2, 0.014), 0.8);
      mix(x, thump(n, sr, 230, 130, 0.014), 0.28);
      grains(x, sr, r, 12, 0.015, 0.22, 2200, 7000, 0.42, 0.004);
      break;
    case 'metal': {
      mix(x, noiseHit(n, sr, r, 'hp', 2500, 0.7, 0.002, 0.0001), 0.8);
      const base = wobble(r, 1, 0.14);
      mix(x, modal(n, sr, [420, 1130, 2250, 3710, 5390].map((f, i): Partial1 => ({
        f: wobble(r, f * base, 0.04),
        a: [0.5, 0.75, 0.55, 0.3, 0.16][i]!,
        tau: between(r, 0.04, 0.09) * (i < 2 ? 1 : 0.6),
        phase: r() * 6,
      }))));
      if (r() < 0.4) {
        // 跳弾の「キューン」
        const m = len(0.3, sr);
        const f0 = between(r, 2600, 4200);
        const ric = tone(m, sr, (t) => f0 * Math.exp(-t / 0.28) + 400 + 60 * Math.sin(t * 190));
        env(ric, sr, 0.09, 0.01);
        mix(x, ric, 0.28, 0.012 * sr);
      }
      break;
    }
    case 'wood':
      mix(x, noiseHit(n, sr, r, 'hp', 2600, 0.7, 0.002, 0.0001), 0.7);
      mix(x, modal(n, sr, [
        { f: wobble(r, 180, 0.15), a: 0.9, tau: 0.035 },
        { f: wobble(r, 310, 0.15), a: 0.7, tau: 0.03 },
        { f: wobble(r, 740, 0.2), a: 0.4, tau: 0.014 },
      ]));
      mix(x, noiseHit(n, sr, r, 'bp', 1500, 0.9, 0.014), 1.1);
      grains(x, sr, r, 8, 0.01, 0.14, 1800, 4800, 0.4, 0.004);
      break;
    case 'dirt':
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 480, 0.2), 0.7, 0.045, 0.0006), 1.7);
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 1900, 0.2), 0.9, 0.012, 0.0003), 0.8);
      mix(x, thump(n, sr, 210, 110, 0.022), 0.35);
      grains(x, sr, r, 14, 0.02, 0.22, 900, 3600, 0.4, 0.005);
      break;
    case 'grass':
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 520, 0.2), 0.8, 0.035, 0.0006), 1.3);
      mix(x, thump(n, sr, 200, 110, 0.02), 0.28);
      grains(x, sr, r, 14, 0.002, 0.12, 2600, 7000, 0.55, 0.005);
      break;
    case 'sand':
      mix(x, noiseHit(n, sr, r, 'lp', wobble(r, 900, 0.2), 0.6, 0.09, 0.008), 1.6);
      grains(x, sr, r, 24, 0.02, 0.25, 2500, 6000, 0.1, 0.003);
      break;
    case 'snow':
      mix(x, thump(n, sr, 190, 105, 0.016), 0.25);
      mix(x, noiseHit(n, sr, r, 'bp', 900, 0.7, 0.022, 0.0008), 0.9);
      grains(x, sr, r, 22, 0.002, 0.1, 1200, 3200, 0.5, 0.0035);
      break;
    case 'glass':
      // 割れる瞬間の鋭い音と、あとから落ちる破片
      mix(x, noiseHit(n, sr, r, 'hp', 5200, 0.7, 0.003, 0.0001), 1.1);
      mix(x, modal(n, sr, [2680, 3910, 5640, 7820].map((f, i): Partial1 => ({
        f: wobble(r, f, 0.09),
        a: [0.5, 0.42, 0.3, 0.18][i]!,
        tau: between(r, 0.02, 0.055),
        phase: r() * 6,
      }))));
      mix(x, noiseHit(n, sr, r, 'bp', 1700, 1, 0.012), 0.7);
      grains(x, sr, r, 20, 0.03, 0.27, 3600, 9200, 0.4, 0.006);
      break;
    default: {
      const _exhaustive: never = mat;
      return _exhaustive;
    }
  }
  return finish([x], sr, 0.95, 0.02)[0]!;
}

/** 人に当たった湿った音。 */
export function renderFlesh(sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(0.16, sr);
  const x = zeros(n);
  mix(x, noiseHit(n, sr, r, 'lp', wobble(r, 1200, 0.15), 0.9, 0.018, 0.0006), 1.2);
  mix(x, thump(n, sr, wobble(r, 180, 0.1), 90, 0.03), 0.9);
  const wet = white(n, r);
  sweep(wet, sr, 'bp', (t) => 700 + 1600 * Math.exp(-t / 0.02), 3);
  env(wet, sr, 0.022, 0.002, 0.004);
  mix(x, wet, 1.5);
  // 服と装具を叩く高めの芯。これが無いと銃声の下に潜って聞こえない
  mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 2400, 0.12), 1.1, 0.007, 0.0002), 1.3);
  filter(x, sr, 'hp', 110);
  return finish([x], sr, 0.95, 0.015)[0]!;
}

// ── 足音 ──
export type Gait = 'walk' | 'run' | 'land';

function sole(n: number, sr: number, r: Rng, mat: SurfaceMaterial, hard: number, start: number, toe: boolean): Float32Array {
  const x = zeros(n);
  const hz = toe ? 1.25 : 1;
  const at = start;
  // 靴底の「コッ」。銃声の低音に埋もれない 300〜700Hz に芯を置く
  const knock = mat === 'snow' || mat === 'sand' ? 0.35 : mat === 'grass' || mat === 'dirt' ? 0.6 : 0.9;
  mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 430 * hz, 0.12), 1.3, 0.011 + 0.007 * hard, 0.0005, at), knock * (toe ? 0.55 : 1));
  switch (mat) {
    case 'concrete':
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 1800 * hz, 0.15), 1.1, 0.012 + 0.006 * hard, 0.0004, at), 1.15);
      mix(x, noiseHit(n, sr, r, 'hp', 3800, 0.7, 0.003, 0.0002, at), 0.3);
      mix(x, thump(n, sr, 165, 105, 0.014 + 0.008 * hard, at), toe ? 0.16 : 0.34);
      break;
    case 'metal':
      mix(x, noiseHit(n, sr, r, 'bp', wobble(r, 2100 * hz, 0.2), 1.6, 0.008, 0.0003, at), 0.8);
      mix(x, modal(n, sr, [420, 1130, 2250].map((f, i): Partial1 => ({
        f: wobble(r, f * hz, 0.07), a: [0.4, 0.34, 0.2][i]! * (0.6 + 0.6 * hard), tau: between(r, 0.035, 0.07), phase: r() * 6,
      })), at));
      mix(x, thump(n, sr, 170, 110, 0.016, at), toe ? 0.14 : 0.3);
      break;
    case 'wood':
      mix(x, modal(n, sr, [
        { f: wobble(r, 180 * hz, 0.12), a: toe ? 0.4 : 0.8, tau: 0.035 },
        { f: wobble(r, 310 * hz, 0.12), a: 0.45, tau: 0.028 },
        { f: wobble(r, 690 * hz, 0.15), a: 0.14, tau: 0.012 },
      ], at));
      mix(x, noiseHit(n, sr, r, 'bp', 1500 * hz, 1.2, 0.006, 0.0002, at), 0.7);
      break;
    case 'dirt':
      mix(x, noiseHit(n, sr, r, 'lp', wobble(r, 600 * hz, 0.2), 0.8, 0.03 + 0.02 * hard, 0.002, at), 1.5);
      mix(x, thump(n, sr, 150, 95, 0.017, at), toe ? 0.14 : 0.32);
      grains(x, sr, r, 5, at, at + 0.05, 900, 3000, 0.22, 0.004);
      break;
    case 'grass':
      mix(x, noiseHit(n, sr, r, 'lp', wobble(r, 600 * hz, 0.2), 0.8, 0.03, 0.003, at), 1.0);
      grains(x, sr, r, 5 + Math.floor(r() * 4), at, at + 0.08, 3000, 7500, 0.3, 0.004);
      mix(x, thump(n, sr, 145, 95, 0.015, at), toe ? 0.1 : 0.25);
      break;
    case 'sand':
      mix(x, noiseHit(n, sr, r, 'lp', wobble(r, 900 * hz, 0.15), 0.6, 0.05 + 0.03 * hard, 0.008, at), 1.5);
      grains(x, sr, r, 14, at + 0.005, at + 0.1, 2000, 5000, 0.08, 0.003);
      break;
    case 'snow':
      grains(x, sr, r, 10 + Math.floor(r() * 10), at, at + 0.09, 1200 * hz, 2100 * hz, 0.5, 0.004);
      mix(x, noiseHit(n, sr, r, 'lp', 900, 0.7, 0.035, 0.006, at), 0.6);
      mix(x, thump(n, sr, 145, 95, 0.015, at), toe ? 0.1 : 0.25);
      break;
    default: {
      const _exhaustive: never = mat;
      return _exhaustive;
    }
  }
  return x;
}

/** 装備の擦れ(装具の金具と布)。 */
function rustle(n: number, sr: number, r: Rng, start: number, dur: number, gain: number): Float32Array {
  const m = len(dur, sr);
  const x = pink(m, r);
  filter(x, sr, 'hp', 2000);
  filter(x, sr, 'lp', 5200);
  bell(x, between(r, 0.25, 0.55));
  const out = zeros(n);
  mix(out, x, gain * 2.4, start * sr);
  mix(out, modal(n, sr, [
    { f: between(r, 2400, 3600), a: 0.07, tau: 0.006 },
    { f: between(r, 4200, 6000), a: 0.04, tau: 0.004 },
  ], start + dur * between(r, 0.2, 0.7)), gain);
  return out;
}

export function renderFootstep(mat: SurfaceMaterial, gait: Gait, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(gait === 'land' ? 0.42 : 0.28, sr);
  const x = zeros(n);
  if (gait === 'land') {
    mix(x, sole(n, sr, r, mat, 1, 0, false), 1);
    mix(x, sole(n, sr, r, mat, 1, 0.018, true), 0.8);
    mix(x, thump(n, sr, 150, 62, 0.055), 0.75);
    mix(x, rustle(n, sr, r, 0.02, 0.18, 0.55));
    mix(x, modal(n, sr, [
      { f: between(r, 900, 1500), a: 0.12, tau: 0.02 },
      { f: between(r, 2600, 3400), a: 0.1, tau: 0.012 },
    ], 0.035));
  } else {
    const run = gait === 'run';
    const toeAt = run ? between(r, 0.032, 0.045) : between(r, 0.055, 0.072);
    mix(x, sole(n, sr, r, mat, run ? 1 : 0.4, 0, false), 1);
    mix(x, sole(n, sr, r, mat, run ? 0.8 : 0.3, toeAt, true), run ? 0.65 : 0.5);
    if (run) mix(x, thump(n, sr, 150, 90, 0.022), 0.26);
    mix(x, rustle(n, sr, r, 0.012, run ? 0.11 : 0.08, run ? 0.4 : 0.22));
  }
  filter(x, sr, 'hp', 40);
  return finish([x], sr, 0.95, 0.02)[0]!;
}

// ── 薬莢 ──
export type ShellKind = 'brass' | 'shot';
export type ShellGround = 'hard' | 'soft' | 'metal';

export function renderShell(kind: ShellKind, ground: ShellGround, sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(0.55, sr);
  const x = zeros(n);
  let t = 0;
  let g = 1;
  const bounces = ground === 'soft' ? 1 : 3 + Math.floor(r() * 2);
  for (let i = 0; i < bounces; i += 1) {
    if (kind === 'brass') {
      const base = between(r, 3000, 4200) * (1 + i * 0.03);
      mix(x, modal(n, sr, [
        { f: base, a: 0.8 * g, tau: ground === 'soft' ? 0.008 : 0.03, phase: r() * 6 },
        { f: base * 1.46, a: 0.45 * g, tau: ground === 'soft' ? 0.006 : 0.022, phase: r() * 6 },
        { f: base * 2.31, a: 0.18 * g, tau: 0.012, phase: r() * 6 },
      ], t));
    } else {
      mix(x, modal(n, sr, [
        { f: between(r, 850, 1100), a: 0.7 * g, tau: 0.012 },
        { f: between(r, 1700, 2200), a: 0.35 * g, tau: 0.008 },
      ], t));
    }
    mix(x, noiseHit(n, sr, r, ground === 'soft' ? 'lp' : 'bp', ground === 'soft' ? 900 : 4500, 1, ground === 'soft' ? 0.015 : 0.002, 0.0002, t), (ground === 'soft' ? 1.2 : 0.35) * g);
    if (ground === 'metal') mix(x, modal(n, sr, [{ f: wobble(r, 1150, 0.1), a: 0.25 * g, tau: 0.05 }], t));
    t += between(r, 0.07, 0.13) * Math.pow(0.72, i);
    g *= between(r, 0.4, 0.6);
  }
  return finish([x], sr, 0.9, 0.03)[0]!;
}

/** 手榴弾が跳ねる音(clink)と、足もとにある間の警告(frag)。銃声の胴より上の狭い帯に長めに響かせる。 */
export function renderWarn(kind: 'clink' | 'frag', sr: number, seed: number): Float32Array {
  const r = rng(seed);
  if (kind === 'frag') {
    // 命中音の「チッ」と違い、音程のある2連の笛。連射の胴(〜1.5kHz)より上に芯を置く
    const n = len(0.16, sr);
    const x = zeros(n);
    for (const [at, f] of [[0, 3136], [0.06, 3729]] as const) {
      mix(x, modal(n, sr, [
        { f, a: 0.8, tau: 0.045 },
        { f: f / 2, a: 0.22, tau: 0.03 },
        { f: f * 2, a: 0.3, tau: 0.03 },
      ], at));
      mix(x, noiseHit(n, sr, r, 'bp', 4200, 2, 0.003, 0.0002, at), 0.5);
    }
    saturate(x, 1.5);
    return finish([x], sr, 0.95, 0.02)[0]!;
  }
  // 鋳物の殻: 整数倍でない倍音が長く残る「カラン」と、すぐ後の小さな二度目
  const n = len(0.34, sr);
  const x = zeros(n);
  const base = wobble(r, 1480, 0.05);
  const again = between(r, 0.055, 0.085);
  for (const [at, g] of [[0, 1], [again, 0.4]] as const) {
    mix(x, modal(n, sr, [
      { f: base, a: 0.55 * g, tau: 0.045 },
      { f: base * 1.83, a: 0.6 * g, tau: 0.06, phase: 1 },
      { f: base * 2.71, a: 0.5 * g, tau: 0.05, phase: 2 },
      { f: base * 3.94, a: 0.28 * g, tau: 0.03, phase: 3 },
    ], at));
    mix(x, noiseHit(n, sr, r, 'bp', 3600, 1, 0.003, 0.0002, at), 0.7 * g);
  }
  return finish([x], sr, 0.95, 0.03)[0]!;
}

// 滑り込み: 床を擦る帯と、砂利を噛む粒
function renderSlide(sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const dur = between(r, 0.62, 0.75);
  const n = len(dur, sr);
  const x = pink(n, r);
  filter(x, sr, 'hp', 420);
  filter(x, sr, 'lp', between(r, 2600, 3400));
  let grain = 1;
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    if (i % Math.max(1, Math.round(sr * 0.006)) === 0) grain = 0.55 + r() * 0.9;
    x[i]! *= Math.min(1, t / 0.035) * Math.pow(Math.max(0, 1 - t / dur), 1.3) * grain;
  }
  mix(x, noiseHit(n, sr, r, 'lp', 240, 0.8, 0.09, 0.008, 0.004), 0.6);
  return finish([x], sr, 0.9, 0.05)[0]!;
}

/** 装備の擦れ: ADSの出し入れ、しゃがみ、跳び、滑り込み。 */
export function renderGear(kind: 'ads' | 'move' | 'slide', sr: number, seed: number): Float32Array {
  if (kind === 'slide') return renderSlide(sr, seed);
  const r = rng(seed);
  const n = len(kind === 'ads' ? 0.16 : 0.26, sr);
  const x = zeros(n);
  const cloth = pink(n, r);
  filter(cloth, sr, 'hp', 1500);
  filter(cloth, sr, 'lp', 4000);
  bell(cloth, kind === 'ads' ? 0.35 : 0.3);
  mix(x, cloth, 2.2);
  mix(x, modal(n, sr, [
    { f: between(r, 1900, 2800), a: 0.12, tau: 0.006 },
    { f: between(r, 3900, 5600), a: 0.07, tau: 0.004 },
  ], kind === 'ads' ? 0.06 : 0.1));
  if (kind === 'move') mix(x, noiseHit(n, sr, r, 'lp', 500, 0.8, 0.04, 0.012, 0.01), 0.7);
  return finish([x], sr, 0.9, 0.02)[0]!;
}

// ── 弾の通過 ──
export function renderCrack(sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(0.11, sr);
  const x = zeros(n);
  const N = len(wobble(r, 0.00035, 0.2), sr);
  for (let i = 0; i < N; i += 1) x[i] = 1 - (2 * i) / (N - 1 || 1);
  mix(x, noiseHit(n, sr, r, 'hp', 2800, 0.7, 0.0035, 0.00005), 1.1);
  mix(x, noiseHit(n, sr, r, 'bp', between(r, 4500, 7000), 2, 0.008, 0.0002), 0.7);
  mix(x, noiseHit(n, sr, r, 'lp', 130, 0.8, 0.018, 0.001), 0.7);
  comb(x, sr, between(r, 0.0011, 0.002), 0.35, 6000);
  return finish([x], sr, 0.98, 0.012)[0]!;
}

export function renderWhizz(sr: number, seed: number): Float32Array {
  const r = rng(seed);
  const n = len(0.22, sr);
  const center = between(r, 0.06, 0.09);
  const swp = (t: number): number => 900 + 3600 / (1 + Math.exp((t - center) / 0.014));
  const x = white(n, r);
  sweep(x, sr, 'bp', swp, 5);
  shape(x, sr, (t) => Math.exp(-(((t - center) / 0.032) ** 2)));
  const whine = tone(n, sr, (t) => swp(t) * 0.42);
  shape(whine, sr, (t) => Math.exp(-(((t - center) / 0.028) ** 2)) * 0.22);
  mix(x, whine);
  onePoleLp(x, sr, 9000);
  return finish([x], sr, 0.95, 0.012)[0]!;
}
