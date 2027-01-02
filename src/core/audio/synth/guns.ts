// 銃声を焼く。層は 衝撃波(Friedlander) + 破裂雑音 + 胴 + 低音 + 機構 + 尾。
// 合流後にまとめて歪ませて「1つの爆発」にする。
import {
  between, comb, env, filter, finish, finishLoud, fade, len, mix, modal, normalize, onePoleLp, pink, rng,
  saturate, scale, shape, sweep, tone, white, wobble, zeros, type Rng, type Partial1,
} from '../dsp';

export const GUN_CLASSES = [
  'ar', 'smg', 'br', 'lmg', 'marksman', 'sniper', 'shotgun', 'pistol', 'magnum', 'launcher',
] as const;
export type GunClass = (typeof GUN_CLASSES)[number];
export type TailClass = 'light' | 'rifle' | 'heavy';

export interface GunSpec {
  blastT: number; // 衝撃波の正圧時間(秒)
  blast: number;
  crackHp: number;
  crackTau: number;
  crack: number;
  body0: number; // 胴の中心周波数の始点
  body1: number; // 終点
  bodyTau: number;
  body: number;
  low0: number;
  low1: number;
  lowTau: number;
  low: number;
  mech: number;
  mechPitch: number;
  drive: number;
  /** 立ち上がりの「パキッ」(歪ませた後に足す) */
  snap: number;
  /** 空気が裂けて残る帯。中心(Hz)、長さ(秒)、強さ。銃の性格はここに一番出る */
  ripHz: number;
  ripTau: number;
  rip: number;
  /** 打撃のあとに残る音の割合。連射銃で大きくすると弾と弾の隙間が埋まり、足音や警告が聞こえなくなる */
  hang: number;
  /** 焼いた1発の聞こえの大きさ(dB) */
  loud: number;
  /** 距離1mでの峰(dBFS)。自分の銃の再生音量になる。 */
  peakDb: number;
  length: number;
  nWave: boolean;
  pellets: number;
  tail: TailClass;
}

export const GUNS: Record<GunClass, GunSpec> = {
  ar: { blastT: 0.0008, blast: 1.0, crackHp: 2500, crackTau: 0.006, crack: 0.9, body0: 1600, body1: 600, bodyTau: 0.035, body: 1.0, low0: 150, low1: 55, lowTau: 0.045, low: 0.75, mech: 0.3, mechPitch: 1, drive: 4, snap: 0.56, ripHz: 2600, ripTau: 0.02, rip: 0.5, hang: 0.14, loud: -17.6, peakDb: -6, length: 0.42, nWave: true, pellets: 1, tail: 'rifle' },
  smg: { blastT: 0.0006, blast: 0.8, crackHp: 3000, crackTau: 0.004, crack: 0.9, body0: 2200, body1: 900, bodyTau: 0.022, body: 0.95, low0: 180, low1: 80, lowTau: 0.028, low: 0.5, mech: 0.35, mechPitch: 1.18, drive: 3, snap: 0.52, ripHz: 3600, ripTau: 0.011, rip: 0.55, hang: 0.12, loud: -19.3, peakDb: -8, length: 0.32, nWave: false, pellets: 1, tail: 'light' },
  br: { blastT: 0.00105, blast: 1.05, crackHp: 2600, crackTau: 0.0065, crack: 0.85, body0: 1500, body1: 500, bodyTau: 0.048, body: 1.05, low0: 140, low1: 50, lowTau: 0.062, low: 0.9, mech: 0.32, mechPitch: 0.9, drive: 5, snap: 0.7, ripHz: 2200, ripTau: 0.026, rip: 0.52, hang: 0.24, loud: -16.8, peakDb: -5.5, length: 0.48, nWave: true, pellets: 1, tail: 'rifle' },
  lmg: { blastT: 0.001, blast: 1.0, crackHp: 2000, crackTau: 0.007, crack: 0.7, body0: 1300, body1: 450, bodyTau: 0.045, body: 1.1, low0: 130, low1: 45, lowTau: 0.06, low: 1.0, mech: 0.38, mechPitch: 0.8, drive: 5, snap: 0.55, ripHz: 1700, ripTau: 0.03, rip: 0.55, hang: 0.16, loud: -16.9, peakDb: -5.5, length: 0.46, nWave: true, pellets: 1, tail: 'rifle' },
  marksman: { blastT: 0.0011, blast: 1.15, crackHp: 2800, crackTau: 0.007, crack: 1.05, body0: 1400, body1: 450, bodyTau: 0.058, body: 1.0, low0: 130, low1: 45, lowTau: 0.075, low: 0.9, mech: 0.28, mechPitch: 0.85, drive: 5, snap: 0.66, ripHz: 2500, ripTau: 0.032, rip: 0.5, hang: 0.3, loud: -16.4, peakDb: -4.5, length: 0.55, nWave: true, pellets: 1, tail: 'rifle' },
  sniper: { blastT: 0.0015, blast: 1.25, crackHp: 2500, crackTau: 0.009, crack: 1.0, body0: 1000, body1: 300, bodyTau: 0.09, body: 1.1, low0: 100, low1: 32, lowTau: 0.14, low: 1.25, mech: 0.2, mechPitch: 0.75, drive: 6, snap: 0.8, ripHz: 2300, ripTau: 0.048, rip: 0.62, hang: 0.3, loud: -15.2, peakDb: -3, length: 0.75, nWave: true, pellets: 1, tail: 'heavy' },
  shotgun: { blastT: 0.0018, blast: 0.9, crackHp: 1500, crackTau: 0.01, crack: 0.75, body0: 900, body1: 300, bodyTau: 0.08, body: 1.25, low0: 110, low1: 40, lowTau: 0.11, low: 1.15, mech: 0.22, mechPitch: 0.72, drive: 6, snap: 0.5, ripHz: 1500, ripTau: 0.05, rip: 0.85, hang: 0.3, loud: -15.2, peakDb: -3.5, length: 0.65, nWave: false, pellets: 10, tail: 'heavy' },
  pistol: { blastT: 0.0006, blast: 0.8, crackHp: 3200, crackTau: 0.004, crack: 0.8, body0: 2000, body1: 800, bodyTau: 0.02, body: 0.9, low0: 200, low1: 90, lowTau: 0.025, low: 0.55, mech: 0.4, mechPitch: 1.08, drive: 3, snap: 0.62, ripHz: 3000, ripTau: 0.012, rip: 0.5, hang: 0.2, loud: -18.6, peakDb: -7.5, length: 0.3, nWave: false, pellets: 1, tail: 'light' },
  magnum: { blastT: 0.0012, blast: 1.1, crackHp: 2300, crackTau: 0.006, crack: 0.85, body0: 1400, body1: 450, bodyTau: 0.05, body: 1.05, low0: 150, low1: 48, lowTau: 0.08, low: 1.0, mech: 0.22, mechPitch: 0.95, drive: 5, snap: 0.85, ripHz: 2000, ripTau: 0.03, rip: 0.6, hang: 0.3, loud: -16.4, peakDb: -4, length: 0.5, nWave: false, pellets: 1, tail: 'rifle' },
  launcher: { blastT: 0.003, blast: 0.5, crackHp: 800, crackTau: 0.025, crack: 0.5, body0: 500, body1: 150, bodyTau: 0.18, body: 1.2, low0: 80, low1: 30, lowTau: 0.22, low: 1.1, mech: 0.22, mechPitch: 0.6, drive: 3, snap: 0.25, ripHz: 900, ripTau: 0.12, rip: 0.55, hang: 0.3, loud: -15.8, peakDb: -4, length: 0.95, nWave: false, pellets: 1, tail: 'heavy' },
};

/** 衝撃波: (1−t/T)·exp(−b·t/T)。超音速弾は手前に短いN波を置く。 */
function blastPulse(n: number, sr: number, T: number, b: number, nWave: boolean): Float32Array {
  const x = zeros(n);
  const lead = nWave ? Math.max(2, Math.round(0.0003 * sr)) : 0;
  for (let i = 0; i < lead; i += 1) x[i] = (1 - (2 * i) / (lead - 1 || 1)) * 0.9;
  const m = Math.min(n - lead, Math.round(T * 7 * sr));
  for (let i = 0; i < m; i += 1) {
    const u = i / sr / T;
    const rise = Math.min(1, (i + 1) / 2);
    x[i + lead]! += (1 - u) * Math.exp(-b * u) * rise;
  }
  return x;
}

function crackNoise(n: number, sr: number, s: GunSpec, r: Rng): Float32Array {
  const x = white(n, r);
  const hp = wobble(r, s.crackHp, 0.08);
  filter(x, sr, 'hp', hp, 0.8);
  filter(x, sr, 'hp', hp * 0.8, 0.6);
  // 4〜7kHz の芯(耳が「割れる」と感じる帯域)
  filter(x, sr, 'peak', wobble(r, 5200, 0.12), 1.1, 5);
  return env(x, sr, wobble(r, s.crackTau, 0.15), 0.0001);
}

function gunBody(n: number, sr: number, s: GunSpec, r: Rng): Float32Array {
  const f0 = wobble(r, s.body0, 0.08);
  const f1 = wobble(r, s.body1, 0.08);
  const at = (t: number): number => f1 + (f0 - f1) * Math.exp(-t / 0.02);
  const a = sweep(pink(n, r), sr, 'bp', at, 0.75);
  const b = sweep(white(n, r), sr, 'lp', (t) => at(t) * 1.4, 0.9);
  mix(a, b, 0.35);
  const tau = wobble(r, s.bodyTau, 0.1);
  return shape(a, sr, (t) => (1 - Math.exp(-t / 0.0002)) * ((1 - s.hang) * Math.exp(-t / tau) + s.hang * Math.exp(-t / (4 * tau))));
}

function gunLow(n: number, sr: number, s: GunSpec, r: Rng): Float32Array {
  const f0 = wobble(r, s.low0, 0.06);
  const f1 = wobble(r, s.low1, 0.06);
  const freq = (t: number): number => f1 + (f0 - f1) * Math.exp(-t / 0.027);
  const tau = wobble(r, s.lowTau, 0.08);
  const x = env(tone(n, sr, freq), sr, tau, 0.0012);
  // 胸を押す 120〜300Hz。ここが抜けると、低音はあるのに腹に来ない薄い音になる
  mix(x, env(tone(n, sr, (t) => freq(t) * 2.02, 0.25), sr, tau * 0.8, 0.0009), 0.62);
  mix(x, env(tone(n, sr, (t) => freq(t) * 3.1, 0.6), sr, tau * 0.45, 0.0007), 0.3);
  return x;
}

export function renderMech(cls: GunClass, sr: number, seed: number, pump = false): Float32Array {
  const s = GUNS[cls];
  const r = rng(seed);
  const n = len(pump ? 0.55 : 0.12, sr);
  const p = s.mechPitch;
  const strike = (start: number, gain: number): Float32Array => {
    const parts: Partial1[] = [1800, 2900, 4700, 6300].map((f, i) => ({
      f: wobble(r, f * p, 0.05),
      a: [0.9, 1, 0.7, 0.45][i]! * gain,
      tau: between(r, 0.003, i < 2 ? 0.012 : 0.007),
      phase: r() * 6,
    }));
    const x = modal(n, sr, parts, start);
    const click = white(n, r);
    filter(click, sr, 'hp', 2000);
    env(click, sr, 0.0009, 0.00005, start);
    return mix(x, click, 0.9 * gain);
  };
  const x = strike(0, 1);
  // 機関銃は弾帯と遊底が遅れてもう2打鳴り、連射の間を金属音で埋める
  const belt = cls === 'lmg';
  mix(x, strike(between(r, 0.026, belt ? 0.036 : 0.05), belt ? 0.75 : 0.32));
  if (belt) mix(x, strike(between(r, 0.058, 0.072), 0.55));
  if (pump) {
    // ポンプ: 引いて戻す2打と、こすれ
    mix(x, strike(0.24, 0.9));
    mix(x, strike(0.4, 1.05));
    const slide = white(n, r);
    filter(slide, sr, 'bp', 1900, 1.2);
    shape(slide, sr, (t) => (t > 0.24 && t < 0.4 ? Math.sin(((t - 0.24) / 0.16) * Math.PI) * 0.4 : 0));
    mix(x, slide);
  }
  return finish([x], sr, 0.98, 0.006)[0]!;
}

/** 近距離(自分の銃と 20m 以内)。機構は別に焼く。 */
export function renderClose(cls: GunClass, sr: number, seed: number): Float32Array {
  const s = GUNS[cls];
  const r = rng(seed);
  const n = len(s.length, sr);
  const blast = blastPulse(n, sr, wobble(r, s.blastT, 0.12), between(r, 1.1, 1.8), s.nWave);
  if (s.pellets > 1) {
    // 散弾は微小なパルスを 0〜6ms に散らす
    scale(blast, 0.55);
    const count = 8 + Math.floor(r() * 4);
    for (let i = 0; i < count; i += 1) {
      mix(blast, blastPulse(len(0.01, sr), sr, between(r, 0.0004, 0.0012), 1.4, false), between(r, 0.25, 0.6), between(r, 0, 0.006) * sr);
    }
  }
  const crack = crackNoise(n, sr, s, r);
  const body = gunBody(n, sr, s, r);
  const low = gunLow(n, sr, s, r);

  const x = zeros(n);
  // 大きさは最後に揃うので、層の配分は大胆に揺らしてよい(連射が同じ音の繰り返しに聞こえなくなる)
  mix(x, blast, s.blast * 1.15);
  mix(x, crack, wobble(r, s.crack * 0.85, 0.2));
  mix(x, body, wobble(r, s.body * 1.25, 0.16));
  mix(x, low, wobble(r, s.low * 0.45, 0.14));
  // 銃身と筒の響きは最初の数ms の胴にだけ
  const barrel = x.slice(0, len(0.008, sr));
  const ringing = zeros(len(0.02, sr));
  mix(ringing, barrel);
  comb(ringing, sr, between(r, 0.0005, 0.0014), between(r, 0.5, 0.68), 5000);
  mix(ringing, barrel, -1);
  mix(x, ringing, 0.4);

  normalize([x], 0.9);
  saturate(x, s.drive * 0.55, 0.22);
  // 低音は歪ませた後にも足して腰を残す
  mix(x, low, s.low * 0.24);
  // 重い銃ほど胴の下を持ち上げ、うなるだけの帯は抑える
  filter(x, sr, 'peak', 210, 0.8, s.low > 0.95 ? 3.5 : s.low > 0.7 ? 2.5 : 1);
  filter(x, sr, 'hp', s.low > 0.95 ? 38 : 48, 0.7);
  // 小さいスピーカーでも「吠え」が残る帯域
  filter(x, sr, 'peak', wobble(r, Math.sqrt(s.body0 * s.body1) * 0.9, 0.08), 0.7, 5.5);
  // 割れる高域は歪みと低音に埋もれないよう、後から足す
  normalize([x], 0.8);
  mix(x, blast, s.blast * 0.4);
  const snap = white(n, r);
  filter(snap, sr, 'hp', wobble(r, s.crackHp * 1.4, 0.08), 0.7);
  filter(snap, sr, 'peak', wobble(r, 5600, 0.1), 0.9, 4);
  filter(snap, sr, 'lp', 11000, 0.6);
  env(snap, sr, s.crackTau * 0.8, 0.00005);
  mix(x, snap, wobble(r, s.snap, 0.22));
  mix(x, crack, s.crack * 0.3);
  const rip = white(n, r);
  const ripHz = wobble(r, s.ripHz, 0.1);
  sweep(rip, sr, 'bp', (t) => ripHz * (0.55 + 0.85 * Math.exp(-t / (s.ripTau * 1.5))), 0.55);
  shape(rip, sr, (t) => (1 - Math.exp(-t / 0.0006)) * ((1 - s.hang * 0.66) * Math.exp(-t / s.ripTau) + s.hang * 0.66 * Math.exp(-t / (s.ripTau * 3.5))));
  mix(x, rip, wobble(r, s.rip * 1.5, 0.22));
  if (cls === 'sniper' || cls === 'marksman') {
    // 長い銃だけの「パァン…パッ」: 弾の破裂音が地面で返る2打目
    const big = cls === 'sniper';
    const at = between(r, 0.052, 0.074);
    const slap = mix(rip.slice(0, len(0.09, sr)), crack.slice(0, len(0.03, sr)), 0.6);
    filter(slap, sr, 'lp', 4200, 0.6);
    mix(x, slap, big ? 0.4 : 0.26, at * sr);
    if (big) mix(x, slap, 0.2, (at + between(r, 0.05, 0.08)) * sr);
  }
  // 撃った直後の短い空気(連射中の「尾」はこれが担う)
  const air = white(n, r);
  sweep(air, sr, 'lp', (t) => 900 + 3200 * Math.exp(-t / 0.05), 0.6);
  filter(air, sr, 'hp', 180);
  env(air, sr, s.length * 0.16, 0.004, 0.006);
  mix(x, air, 0.13);
  // 一番上まで明るいままだと連射で耳が痛く、命中音の居場所も無くなる
  filter(x, sr, 'highshelf', 5200, 0.7, -5);
  return finishLoud(x, sr, s.loud, 0.012);
}

/** 中距離(20〜70m): 過渡が潰れ、反射が目立つ。 */
export function renderMid(cls: GunClass, sr: number, seed: number): Float32Array {
  const s = GUNS[cls];
  const r = rng(seed);
  const n = len(0.55 + s.length * 0.6, sr);
  const dry = zeros(n);
  mix(dry, blastPulse(n, sr, s.blastT * 2.2, 1.6, false), s.blast * 0.5);
  mix(dry, crackNoise(n, sr, { ...s, crackHp: s.crackHp * 0.6, crackTau: s.crackTau * 1.8 }, r), s.crack * 0.35);
  mix(dry, gunBody(n, sr, { ...s, bodyTau: s.bodyTau * 1.3 }, r), s.body * 1.1);
  mix(dry, gunLow(n, sr, s, r), s.low * 0.65);
  normalize([dry], 0.9);
  saturate(dry, 2.4, 0.15);
  filter(dry, sr, 'lp', 5200, 0.6);
  const x = zeros(n);
  mix(x, dry);
  // 壁や地面の反射。遅いほど弱く、こもる
  let t = between(r, 0.028, 0.06);
  let g = 0.5;
  for (let i = 0; i < 4 && t * sr < n; i += 1) {
    const echo = dry.slice(0, len(0.09, sr));
    onePoleLp(echo, sr, 3600 - i * 700);
    mix(x, echo, g * between(r, 0.7, 1.1), t * sr);
    t += between(r, 0.035, 0.09);
    g *= 0.66;
  }
  const wash = pink(n, r);
  sweep(wash, sr, 'lp', (u) => 500 + 2600 * Math.exp(-u / 0.18), 0.6);
  env(wash, sr, 0.16 + s.lowTau * 0.8, 0.012, 0.01);
  mix(x, wash, 0.4);
  // 28人ぶん重なる音。60Hz 前後を残すと、うなりが溜まって足音と自分の銃まで沈む
  filter(x, sr, 'hp', 85, 0.8);
  return finishLoud(x, sr, -16, 0.05);
}

/** 遠距離(70m〜): 「ドン…」。低中域と長い尾だけ。 */
export function renderFar(cls: GunClass, sr: number, seed: number): Float32Array {
  const s = GUNS[cls];
  const r = rng(seed);
  const n = len(0.9 + s.lowTau * 4, sr);
  const heavy = s.low;
  const thud = tone(n, sr, (t) => s.low1 * 1.5 + s.low0 * 0.5 * Math.exp(-t / 0.05));
  env(thud, sr, 0.06 + s.lowTau, 0.012);
  const mid = pink(n, r);
  sweep(mid, sr, 'lp', (t) => 700 + 1800 * Math.exp(-t / 0.08), 0.6);
  env(mid, sr, 0.07 + s.bodyTau, between(r, 0.008, 0.018));
  const roll = pink(n, r);
  sweep(roll, sr, 'lp', (t) => 320 + 900 * Math.exp(-t / 0.35), 0.5);
  // 山や建物に跳ね返って波打つ余韻
  const f = between(r, 2.4, 4.2);
  shape(roll, sr, (t) => Math.exp(-t / (0.22 + s.lowTau)) * (1 - Math.exp(-t / 0.05)) * (1 + 0.45 * Math.sin(t * f * 6.283)));
  const x = zeros(n);
  mix(x, thud, 0.75 * heavy);
  mix(x, mid, 1.3);
  mix(x, roll, 0.9);
  for (let i = 0; i < 2; i += 1) {
    const back = mid.slice(0, len(0.25, sr));
    onePoleLp(back, sr, 900 - i * 300);
    mix(x, back, 0.45 - i * 0.16, between(r, 0.11, 0.2) * (i + 1) * sr);
  }
  filter(x, sr, 'lp', 2500, 0.6);
  filter(x, sr, 'hp', 75, 0.8);
  return finishLoud(x, sr, -16, 0.12);
}

/** 消音器付き: 衝撃を抑え、機構が主役になる。 */
export function renderSuppressed(cls: GunClass, sr: number, seed: number): Float32Array {
  const s = GUNS[cls];
  const r = rng(seed);
  const n = len(Math.min(0.28, s.length), sr);
  const x = zeros(n);
  mix(x, blastPulse(n, sr, s.blastT * 1.6, 2, false), s.blast * 0.15);
  const puff = white(n, r);
  filter(puff, sr, 'lp', 3000, 0.7);
  filter(puff, sr, 'hp', 350);
  env(puff, sr, 0.014, 0.0012);
  mix(x, puff, 0.75);
  mix(x, gunBody(n, sr, { ...s, body0: s.body0 * 0.55, body1: s.body1 * 0.7, bodyTau: s.bodyTau * 0.7 }, r), 0.8);
  mix(x, gunLow(n, sr, { ...s, lowTau: s.lowTau * 0.6 }, r), s.low * 0.3);
  const gas = white(n, r);
  filter(gas, sr, 'bp', 1700, 0.9);
  env(gas, sr, 0.045, 0.006, 0.004);
  mix(x, gas, 0.3);
  saturate(x, 1.6, 0.1);
  mix(x, renderMech(cls, sr, seed + 31), 0.55);
  return finish([x], sr, 0.98, 0.02)[0]!;
}

const TAILS: Record<TailClass, { out: number; inn: number; outLen: number; innLen: number }> = {
  light: { out: 0.8, inn: 0.42, outLen: 0.85, innLen: 0.5 },
  rifle: { out: 1.4, inn: 0.58, outLen: 1.4, innLen: 0.65 },
  heavy: { out: 2.6, inn: 0.85, outLen: 2.2, innLen: 0.9 },
};

/** 残響の尾(直接音は入れない)。左右は別の乱数で広げる。 */
export function renderTail(cls: TailClass, indoor: boolean, sr: number, seed: number): [Float32Array, Float32Array] {
  const spec = TAILS[cls];
  const rt = indoor ? spec.inn : spec.out;
  const n = len(indoor ? spec.innLen : spec.outLen, sr);
  const low = cls === 'heavy' ? 1.35 : cls === 'rifle' ? 1 : 0.65;
  const shared = rng(seed);
  // 反射面の配置は左右で共通にして、到着のずれだけ付ける
  const taps: { t: number; g: number; lp: number }[] = [];
  if (indoor) {
    const count = 10 + Math.floor(shared() * 6);
    for (let i = 0; i < count; i += 1) {
      const t = 0.003 + between(shared, 0, 0.038) * (0.4 + i / count);
      taps.push({ t, g: 0.8 * Math.exp(-t / 0.03), lp: between(shared, 2800, 7000) });
    }
  } else {
    let t = between(shared, 0.035, 0.07);
    let g = 0.85;
    const count = 4 + Math.floor(shared() * 4);
    for (let i = 0; i < count && t < 0.4; i += 1) {
      taps.push({ t, g, lp: 5200 * Math.pow(0.72, i) });
      t += between(shared, 0.03, 0.085);
      g *= between(shared, 0.46, 0.66);
    }
  }
  const make = (ch: number): Float32Array => {
    const r = rng(seed * 7 + ch * 101 + 5);
    const x = zeros(n);
    for (const tap of taps) {
      const m = len(0.06, sr);
      const burst = white(m, r);
      filter(burst, sr, 'lp', tap.lp, 0.6);
      env(burst, sr, indoor ? 0.004 : 0.011, 0.0008);
      const thud = tone(m, sr, 110 * (cls === 'light' ? 1.4 : 1));
      env(thud, sr, 0.014, 0.002);
      mix(burst, thud, 0.35 * low);
      mix(x, burst, tap.g, (tap.t + between(r, -0.004, 0.004)) * sr);
    }
    const diffuse = white(n, r);
    sweep(diffuse, sr, 'lp', (t) => 800 + (indoor ? 5200 : 6800) * Math.exp(-t / (rt * 0.28)), 0.6);
    const pre = indoor ? 0.003 : between(r, 0.02, 0.05);
    shape(diffuse, sr, (t) => {
      if (t < pre) return 0;
      // 時間がたつほど反射が重なって密になる
      const build = indoor ? 1 - Math.exp(-(t - pre) / 0.006) : 1 - Math.exp(-(t - pre) / 0.06);
      return build * Math.exp((-6.91 * (t - pre)) / rt);
    });
    mix(x, diffuse, indoor ? 0.34 : 0.26);
    const boom = pink(n, r);
    filter(boom, sr, 'lp', cls === 'heavy' ? 260 : 380, 0.6);
    shape(boom, sr, (t) => (1 - Math.exp(-t / 0.03)) * Math.exp((-6.91 * t) / (rt * 1.25)));
    mix(x, boom, 0.9 * low);
    if (indoor) {
      // 部屋の固有振動
      const modes = modal(n, sr, [
        { f: between(r, 82, 105), a: 0.16 * low, tau: rt * 0.2 },
        { f: between(r, 130, 170), a: 0.12 * low, tau: rt * 0.17 },
        { f: between(r, 195, 245), a: 0.07, tau: rt * 0.14 },
      ], 0.004);
      mix(x, modes);
    }
    filter(x, sr, 'hp', 45);
    fade(x, sr, 0, 0.18);
    return x;
  };
  const out = [make(0), make(1)] as [Float32Array, Float32Array];
  normalize(out, 0.98);
  return out;
}
