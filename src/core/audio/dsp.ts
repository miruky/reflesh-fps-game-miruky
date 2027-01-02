// 自前の信号処理。Worker の中で Float32Array に焼くための部品で、AudioContext に依存しない。
export type Rng = () => number;

/** 種から決まる擬似乱数(同じ種なら同じ音が焼ける)。 */
export function rng(seed: number): Rng {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const between = (r: Rng, lo: number, hi: number): number => lo + r() * (hi - lo);
export const wobble = (r: Rng, v: number, amount: number): number => v * (1 + (r() * 2 - 1) * amount);
export const db = (d: number): number => Math.pow(10, d / 20);
export const len = (sec: number, sr: number): number => Math.max(1, Math.round(sec * sr));
export const zeros = (n: number): Float32Array => new Float32Array(n);

/** src を offset(サンプル)の位置へ gain を掛けて足す。はみ出しは切る。 */
export function mix(dst: Float32Array, src: Float32Array, gain = 1, offset = 0): Float32Array {
  const o = Math.round(offset);
  const start = Math.max(0, -o);
  const end = Math.min(src.length, dst.length - o);
  for (let i = start; i < end; i += 1) dst[i + o]! += src[i]! * gain;
  return dst;
}

export function scale(x: Float32Array, g: number): Float32Array {
  for (let i = 0; i < x.length; i += 1) x[i]! *= g;
  return x;
}

export function white(n: number, r: Rng): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i += 1) x[i] = r() * 2 - 1;
  return x;
}

/** 1/f に近い雑音(Paul Kellet の近似)。 */
export function pink(n: number, r: Rng): Float32Array {
  const x = new Float32Array(n);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  for (let i = 0; i < n; i += 1) {
    const w = r() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046;
    b1 = 0.963 * b1 + w * 0.2965164;
    b2 = 0.57 * b2 + w * 1.0526913;
    x[i] = (b0 + b1 + b2 + w * 0.1848) * 0.25;
  }
  return x;
}

export function brown(n: number, r: Rng): Float32Array {
  const x = new Float32Array(n);
  let b = 0;
  for (let i = 0; i < n; i += 1) {
    b = (b + 0.02 * (r() * 2 - 1)) / 1.02;
    x[i] = b * 3.5;
  }
  return x;
}

// ── 双二次フィルタ(RBJ) ──
export type FilterType = 'lp' | 'hp' | 'bp' | 'peak' | 'lowshelf' | 'highshelf';

interface Coefs { b0: number; b1: number; b2: number; a1: number; a2: number }

export function coefs(type: FilterType, f: number, q: number, sr: number, gainDb = 0): Coefs {
  const w = (2 * Math.PI * Math.min(Math.max(f, 10), sr * 0.45)) / sr;
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const alpha = sw / (2 * q);
  const A = Math.pow(10, gainDb / 40);
  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;
  switch (type) {
    case 'lp':
      b0 = (1 - cw) / 2;
      b1 = 1 - cw;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case 'hp':
      b0 = (1 + cw) / 2;
      b1 = -(1 + cw);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case 'bp':
      // 帯域の中心で 0dB
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cw;
      a2 = 1 - alpha;
      break;
    case 'peak':
      b0 = 1 + alpha * A;
      b1 = -2 * cw;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cw;
      a2 = 1 - alpha / A;
      break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 - (A - 1) * cw + s);
      b1 = 2 * A * (A - 1 - (A + 1) * cw);
      b2 = A * (A + 1 - (A - 1) * cw - s);
      a0 = A + 1 + (A - 1) * cw + s;
      a1 = -2 * (A - 1 + (A + 1) * cw);
      a2 = A + 1 + (A - 1) * cw - s;
      break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * alpha;
      b0 = A * (A + 1 + (A - 1) * cw + s);
      b1 = -2 * A * (A - 1 + (A + 1) * cw);
      b2 = A * (A + 1 + (A - 1) * cw - s);
      a0 = A + 1 - (A - 1) * cw + s;
      a1 = 2 * (A - 1 - (A + 1) * cw);
      a2 = A + 1 - (A - 1) * cw - s;
      break;
    }
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** その場で掛ける。 */
export function filter(
  x: Float32Array,
  sr: number,
  type: FilterType,
  f: number,
  q = 0.707,
  gainDb = 0,
): Float32Array {
  const c = coefs(type, f, q, sr, gainDb);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const v = x[i]!;
    const y = c.b0 * v + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** 中心周波数が時間で動くフィルタ(16サンプルごとに係数を更新)。 */
export function sweep(
  x: Float32Array,
  sr: number,
  type: FilterType,
  freqAt: (t: number) => number,
  q = 0.707,
): Float32Array {
  let c = coefs(type, freqAt(0), q, sr);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    if ((i & 15) === 0 && i > 0) c = coefs(type, freqAt(i / sr), q, sr);
    const v = x[i]!;
    const y = c.b0 * v + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2;
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    x[i] = y;
  }
  return x;
}

/** 立ち上がり a・減衰 tau の包絡を掛ける(start 秒より前は無音)。 */
export function env(x: Float32Array, sr: number, tau: number, attack = 0.0002, start = 0): Float32Array {
  const s = Math.round(start * sr);
  for (let i = 0; i < x.length; i += 1) {
    if (i < s) {
      x[i] = 0;
      continue;
    }
    const t = (i - s) / sr;
    const rise = attack > 0 ? 1 - Math.exp(-t / attack) : 1;
    x[i]! *= rise * Math.exp(-t / tau);
  }
  return x;
}

export function shape(x: Float32Array, sr: number, fn: (t: number) => number): Float32Array {
  for (let i = 0; i < x.length; i += 1) x[i]! *= fn(i / sr);
  return x;
}

/** 鐘型の包絡(布擦れや風切り)。peak は山の位置(0..1)。 */
export function bell(x: Float32Array, peak = 0.35): Float32Array {
  const n = x.length;
  for (let i = 0; i < n; i += 1) {
    const u = i / (n - 1 || 1);
    const v = u < peak ? u / peak : 1 - (u - peak) / (1 - peak);
    x[i]! *= Math.sin((v * Math.PI) / 2) ** 2;
  }
  return x;
}

export function tone(
  n: number,
  sr: number,
  freqAt: number | ((t: number) => number),
  phase = 0,
  wave: 'sine' | 'tri' | 'saw' | 'square' = 'sine',
): Float32Array {
  const x = new Float32Array(n);
  const f = typeof freqAt === 'number' ? () => freqAt : freqAt;
  let p = phase;
  for (let i = 0; i < n; i += 1) {
    const dt = f(i / sr) / sr;
    p += dt;
    p -= Math.floor(p);
    if (wave === 'sine') x[i] = Math.sin(2 * Math.PI * p);
    else if (wave === 'tri') x[i] = 1 - 4 * Math.abs(p - 0.5);
    else if (wave === 'saw') x[i] = 2 * p - 1 - polyBlep(p, dt);
    else x[i] = (p < 0.5 ? 1 : -1) + polyBlep(p, dt) - polyBlep((p + 0.5) % 1, dt);
  }
  return x;
}

function polyBlep(t: number, dt: number): number {
  if (dt <= 0) return 0;
  if (t < dt) {
    const v = t / dt;
    return v + v - v * v - 1;
  }
  if (t > 1 - dt) {
    const v = (t - 1) / dt;
    return v * v + v + v + 1;
  }
  return 0;
}

export interface Partial1 { f: number; a: number; tau: number; phase?: number }

/** 減衰正弦の和(金属の打音、機構、鐘)。 */
export function modal(n: number, sr: number, parts: readonly Partial1[], start = 0): Float32Array {
  const x = new Float32Array(n);
  const s = Math.round(start * sr);
  for (const p of parts) {
    if (p.f >= sr * 0.47) continue;
    // 再帰式で正弦を回すと 1 サンプルが乗算数回で済む
    const w = (2 * Math.PI * p.f) / sr;
    const k = 2 * Math.cos(w);
    const decay = Math.exp(-1 / (p.tau * sr));
    let y1 = Math.sin((p.phase ?? 0) - w);
    let y2 = Math.sin((p.phase ?? 0) - 2 * w);
    let amp = p.a;
    for (let i = s; i < n; i += 1) {
      const y = k * y1 - y2;
      y2 = y1;
      y1 = y;
      x[i]! += y * amp;
      amp *= decay;
      if (amp < 1e-5) break;
    }
  }
  return x;
}

// ── 歪み(4倍オーバーサンプリング) ──
const OS = 4;
const TAPS = 32;
const FIR = (() => {
  const h = new Float64Array(TAPS);
  const fc = 0.5 / OS;
  let sum = 0;
  for (let i = 0; i < TAPS; i += 1) {
    const m = i - (TAPS - 1) / 2;
    const sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    const win = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (TAPS - 1));
    h[i] = sinc * win;
    sum += h[i]!;
  }
  for (let i = 0; i < TAPS; i += 1) h[i]! /= sum;
  return h;
})();

/** tanh(g·x + a) − tanh(a) を4倍で掛ける。a が偶数次倍音を足す。 */
export function saturate(x: Float32Array, drive: number, asym = 0): Float32Array {
  const n = x.length;
  const up = new Float32Array(n * OS);
  const per = TAPS / OS;
  for (let i = 0; i < n; i += 1) {
    for (let p = 0; p < OS; p += 1) {
      let y = 0;
      for (let k = 0; k < per; k += 1) {
        const j = i - k;
        if (j < 0) break;
        y += FIR[k * OS + p]! * x[j]!;
      }
      up[i * OS + p] = y * OS;
    }
  }
  const off = Math.tanh(asym);
  const norm = 1 / (Math.tanh(drive + asym) - off);
  for (let i = 0; i < up.length; i += 1) up[i] = (Math.tanh(drive * up[i]! + asym) - off) * norm;
  // 折り返しを落としてから間引く。遅れ(タップの半分×2)は詰める
  const delay = TAPS - 1;
  for (let i = 0; i < n; i += 1) {
    let y = 0;
    const center = i * OS + delay;
    for (let k = 0; k < TAPS; k += 1) {
      const j = center - k;
      if (j >= 0 && j < up.length) y += FIR[k]! * up[j]!;
    }
    x[i] = y;
  }
  return x;
}

/** 帰還の中に低域通過を持つくし形(銃身や筒の響き)。 */
export function comb(x: Float32Array, sr: number, delay: number, g: number, lpHz: number): Float32Array {
  const d = Math.max(1, Math.round(delay * sr));
  const a = 1 - Math.exp((-2 * Math.PI * lpHz) / sr);
  let lp = 0;
  for (let i = d; i < x.length; i += 1) {
    lp += a * (x[i - d]! - lp);
    x[i]! += g * lp;
  }
  return x;
}

export function onePoleLp(x: Float32Array, sr: number, f: number): Float32Array {
  const a = 1 - Math.exp((-2 * Math.PI * f) / sr);
  let y = 0;
  for (let i = 0; i < x.length; i += 1) {
    y += a * (x[i]! - y);
    x[i] = y;
  }
  return x;
}

export function dcBlock(x: Float32Array, sr: number, f = 25): Float32Array {
  return filter(x, sr, 'hp', f, 0.707);
}

export function fade(x: Float32Array, sr: number, inS: number, outS: number): Float32Array {
  const ni = Math.min(x.length, Math.round(inS * sr));
  const no = Math.min(x.length, Math.round(outS * sr));
  for (let i = 0; i < ni; i += 1) x[i]! *= i / ni;
  for (let i = 0; i < no; i += 1) x[x.length - 1 - i]! *= i / no;
  return x;
}

export function peakOf(chs: readonly Float32Array[]): number {
  let p = 0;
  for (const c of chs) {
    for (let i = 0; i < c.length; i += 1) {
      const v = Math.abs(c[i]!);
      if (v > p) p = v;
    }
  }
  return p;
}

/** 全チャンネル共通の倍率で峰を合わせる。 */
export function normalize(chs: Float32Array[], peak = 0.98): Float32Array[] {
  const p = peakOf(chs);
  if (p > 0) for (const c of chs) scale(c, peak / p);
  return chs;
}

/** 耳に近い重み(BS.1770 の K 特性に近い2段)を掛けた全体の強さ(dB)。0.4秒の窓に収まる短い音なら瞬時ラウドネスとほぼ同じ。 */
export function energyDb(x: Float32Array, sr: number): number {
  const y = x.slice();
  filter(y, sr, 'hp', 38, 0.5);
  filter(y, sr, 'highshelf', 1500, 0.71, 4);
  let e = 0;
  for (let i = 0; i < y.length; i += 1) e += y[i]! * y[i]!;
  return 10 * Math.log10(e / (0.4 * sr) + 1e-12);
}

/** knee を超えた分だけを top へなめらかに寄せる。立ち上がりの形は残る。 */
export function softLimit(x: Float32Array, knee = 0.6, top = 0.98): Float32Array {
  const room = top - knee;
  for (let i = 0; i < x.length; i += 1) {
    const v = x[i]!;
    const a = Math.abs(v);
    if (a > knee) x[i] = Math.sign(v) * (knee + room * Math.tanh((a - knee) / room));
  }
  return x;
}

/**
 * 仕上げ(銃声用): 峰ではなく聞こえの大きさを揃える。雑音の峰は引くたびに揺れるので、
 * 峰で揃えると同じ銃の1発ごとに 3dB も大きさが変わってしまう。
 */
export function finishLoud(x: Float32Array, sr: number, loudDb: number, tailFade: number): Float32Array {
  dcBlock(x, sr);
  fade(x, sr, 0, tailFade);
  // 上限で削れた分だけ小さくなるので、2回に分けて寄せる
  for (let i = 0; i < 2; i += 1) {
    scale(x, db(loudDb - energyDb(x, sr)));
    softLimit(x);
  }
  return x;
}

/** 仕上げ: 直流を落とし、末尾を絞り、峰を揃える。 */
export function finish(chs: Float32Array[], sr: number, peak = 0.98, tailFade = 0.008, headFade = 0.0003): Float32Array[] {
  for (const c of chs) {
    dcBlock(c, sr);
    // 0 から段差で始まると余分なプチ音になる
    fade(c, sr, headFade, tailFade);
  }
  return normalize(chs, peak);
}

/**
 * 小さな帰還遅延網の残響(遠くの音、雷、鐘)。入力より tail 秒長い2chを返す。
 */
export function reverb(
  x: Float32Array,
  sr: number,
  t60: number,
  tail: number,
  damp: number,
  r: Rng,
  wet = 0.5,
): [Float32Array, Float32Array] {
  const n = x.length + len(tail, sr);
  const out: [Float32Array, Float32Array] = [new Float32Array(n), new Float32Array(n)];
  const base = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0613, 0.0677, 0.0791];
  const lines = base.map((d) => {
    const size = Math.max(4, Math.round(d * sr * between(r, 0.9, 1.1)));
    return { buf: new Float32Array(size), i: 0, g: Math.pow(10, (-3 * size) / (sr * t60)), lp: 0 };
  });
  const a = 1 - Math.exp((-2 * Math.PI * damp) / sr);
  const vals = new Float32Array(lines.length);
  for (let i = 0; i < n; i += 1) {
    const dry = i < x.length ? x[i]! : 0;
    let sum = 0;
    for (let k = 0; k < lines.length; k += 1) {
      const l = lines[k]!;
      l.lp += a * (l.buf[l.i]! - l.lp);
      vals[k] = l.lp * l.g;
      sum += vals[k]!;
    }
    // Householder の混合で密度を上げる
    const h = (2 / lines.length) * sum;
    for (let k = 0; k < lines.length; k += 1) {
      const l = lines[k]!;
      l.buf[l.i] = dry * 0.35 + vals[k]! - h;
      l.i = (l.i + 1) % l.buf.length;
    }
    out[0][i] = dry + wet * (vals[0]! - vals[2]! + vals[4]! - vals[6]!);
    out[1][i] = dry + wet * (vals[1]! - vals[3]! + vals[5]! - vals[7]!);
  }
  return out;
}
