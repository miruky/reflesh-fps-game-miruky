// ゾンビの声。1周期ずつ揺らした喉のパルスを、口の形が動く3つの共鳴に通し、
// 息と痰の絡みを足す。
import { between, comb, env, filter, finish, len, mix, pink, rng, saturate, shape, sweep, white, zeros, type Rng } from '../dsp';
import type { ZombieVocalKind } from '../zombie-voice';

export interface VocalShape {
  f1: number;
  f1End: number;
  f2: number;
  f2End: number;
  durS: number;
  growlHz: number;
}

/** 声の高さの動き(0..1 の経過に対する倍率)。 */
const CONTOUR: Readonly<Record<ZombieVocalKind, (u: number) => number>> = {
  // 呻き: 持ち上がってから沈む
  spawn: (u) => 0.9 + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.25)) - 0.2 * u,
  // 威嚇: 噛みつく直前に跳ね上がる
  close: (u) => 0.95 + 0.6 * u * u,
  // 悲鳴: 一瞬高く、すぐ落ちる
  hurt: (u) => 1.55 - 0.75 * Math.sqrt(u),
  // 絶命: 長く落ちていく
  death: (u) => 1.2 - 0.65 * u,
};

/** 喉の開閉。周期と強さを毎回ずらし、1つおきに弱めて濁らせる。 */
function glottal(n: number, sr: number, f0: (t: number) => number, r: Rng, rough: number): Float32Array {
  const x = zeros(n);
  let i = 0;
  let odd = false;
  while (i < n) {
    const t = i / sr;
    const period = Math.max(8, Math.round((sr / Math.max(30, f0(t))) * (1 + between(r, -rough, rough))));
    const open = Math.round(period * between(r, 0.42, 0.62));
    const close = Math.max(2, Math.round(period * 0.12));
    const amp = (1 + between(r, -2.2, 2.2) * rough) * (odd ? 1 - rough * 3.2 : 1);
    for (let k = 0; k < open && i + k < n; k += 1) x[i + k] = amp * 0.5 * (1 - Math.cos((Math.PI * k) / open));
    for (let k = 0; k < close && i + open + k < n; k += 1) x[i + open + k] = amp * Math.cos((Math.PI * k) / (2 * close));
    i += period;
    odd = !odd;
  }
  // 閉じる瞬間の勢いが声の芯になる
  let prev = 0;
  for (let k = 0; k < n; k += 1) {
    const v = x[k]!;
    x[k] = (v - prev) * 6 + v * 0.15;
    prev = v;
  }
  return x;
}

export function renderVocal(v: VocalShape, sr: number, seed: number, kind: ZombieVocalKind = 'spawn'): Float32Array {
  const r = rng(seed);
  const dur = v.durS * between(r, 1.25, 1.6);
  const n = len(dur + 0.12, sr);
  const base = v.growlHz * between(r, 0.9, 1.12);
  const u = (t: number): number => Math.min(1, t / dur);
  const wobbleHz = between(r, 4.5, 9);
  const wobblePhase = r() * 6.283;
  const contour = CONTOUR[kind];
  const f0 = (t: number): number => base * contour(u(t)) * (1 + 0.06 * Math.sin(t * wobbleHz * 6.283 + wobblePhase));
  const source = glottal(n, sr, f0, r, between(r, 0.07, 0.12));

  const breath = white(n, r);
  filter(breath, sr, 'hp', 500);
  shape(breath, sr, (t) => 0.18 + 0.22 * u(t));
  mix(source, breath, 0.55);

  // 口の開き具合がゆっくり揺れる
  const jaw = between(r, 3, 7);
  const jawPhase = r() * 6.283;
  const mouth = (t: number): number => 1 + 0.16 * Math.sin(t * jaw * 6.283 + jawPhase);
  const formant = (from: number, to: number, q: number): Float32Array => {
    const y = source.slice();
    sweep(y, sr, 'bp', (t) => (from + (to - from) * u(t)) * mouth(t), q);
    return y;
  };
  const x = zeros(n);
  mix(x, formant(v.f1, v.f1End, 6), 1.6);
  mix(x, formant(v.f2, v.f2End, 8), 1.0);
  mix(x, formant(v.f2 * 1.85, v.f2End * 1.7, 9), 0.4);
  const chest = source.slice();
  filter(chest, sr, 'lp', 240, 0.9);
  filter(chest, sr, 'lp', 240, 0.7);
  mix(x, chest, 0.5);

  // だみ声のざらつき
  const fry = between(r, 26, 46);
  shape(x, sr, (t) => 0.6 + 0.4 * Math.abs(Math.sin(t * fry * Math.PI + Math.sin(t * 11) * 1.6)));
  const attack = kind === 'hurt' || kind === 'close' ? 0.012 : 0.07;
  shape(x, sr, (t) => (1 - Math.exp(-t / attack)) * (t < dur * 0.55 ? 1 : Math.exp(-(t - dur * 0.55) / (dur * 0.17))));
  saturate(x, 1.9, 0.3);
  comb(x, sr, between(r, 0.0018, 0.0034), 0.36, 2600);

  // 喉に絡むごぼごぼ: 短い泡を散らす
  const bubbles = kind === 'hurt' ? 5 : 9 + Math.floor(r() * 7);
  for (let i = 0; i < bubbles; i += 1) {
    const bn = len(between(r, 0.014, 0.034), sr);
    const b = pink(bn, r);
    filter(b, sr, 'bp', between(r, 260, 760), 5);
    env(b, sr, 0.008, 0.002);
    mix(x, b, between(r, 0.5, 1.3), between(r, 0.02, dur * 0.85) * sr);
  }
  return finish([x], sr, 0.9, 0.04)[0]!;
}
