import type { SoundProfile } from '../../game/weapons';
import type { MoodId, StagePalette } from '../../game/stage';
import type { ImpactMaterial, SurfaceMaterial, SurfaceSet } from '../../game/materials';
import type { PowerUpKind } from '../../game/zombie-economy';
import { AmbienceEngine, deriveAmbientProfile, ZombieHordeBed } from '../ambience';
import { fillBrownNoise, makeSeamlessLoop } from '../ambience';
import { StageAirPlayer } from './air';
import { BotCueTracker, type BotCue, type BotCueMotion } from './bot-cue';
import { SoundBank } from './bank';
import { Mixer } from './mixer';
import { battleBeat, matchStart, menuBar, podiumHit, resultSting, type Drum } from './music';
import type { DrumKind } from './synth/drums';
import { BakedPlayer } from './player';
import { coreGroups, footGroups, reloadGroups, streakGroups, zombieGroups } from './recipes';
import type { SpecialKind } from './synth/special';
import { zombieVocalRecipe, type ZombieVocalKind } from './zombie-voice';
import { gunClassFor, type WeaponSound } from './weapon-sound';
import type { ReloadFamily } from './synth/reload';

export { zombieVocalRecipe, type ZombieVocalKind } from './zombie-voice';
export { weaponSound, gunClassFor, botSoundProfile, type WeaponSound } from './weapon-sound';
export type { BotCue, BotCueMotion } from './bot-cue';

// ── 人間ライクなアナウンサー音声(③) ─────────────────────────────────
// アセット禁止のため SpeechSynthesis を使うが、OS既定のロボット声任せをやめ、
// 端末ローカルの高品位音声を選び、コール内容ごとに自然なプロソディを与える。
// 声選定/テキスト正規化/プロソディは副作用ゼロの純関数に切り出してテスト可能にする。

// SpeechSynthesisVoice を構造的に受ける最小形(テスト用に組み立てやすく)
export interface VoiceLike {
  name: string;
  lang: string;
  localService: boolean;
  default?: boolean;
}

export interface Prosody {
  pitch: number;
  rate: number;
}

// 人間ぽい既知良声(macOS/Windows同梱の自然合成)を加点する名前パターン
const KNOWN_GOOD =
  /siri|samantha|alex|enhanced|premium|natural|aria|jenny|guy|daniel|allison|ava|tom|serena|karen|moira/i;
// espeak/compact等のロボット声、google/*online*等のクラウド声(静的制約に反する)を減点
const ROBOTIC_OR_CLOUD = /espeak|compact|google|online|robosoft|android|festival/i;

// 声の良さを採点する。加点: 既知良声+50 / 端末ローカル+40 / en-US+20・en-*+10。
// 減点: 英語以外-30 / ロボット・クラウド-60。
export function scoreVoice(v: VoiceLike): number {
  let s = 0;
  if (KNOWN_GOOD.test(v.name)) s += 50;
  if (v.localService) s += 40;
  if (v.lang === 'en-US') s += 20;
  else if (v.lang.startsWith('en')) s += 10;
  else s -= 30;
  if (ROBOTIC_OR_CLOUD.test(v.name)) s -= 60;
  return s;
}

// 最高得点の声を返す。同点は先勝ち(安定)。空なら null。
// ジェネリクスで元の SpeechSynthesisVoice 参照をそのまま返せるようにする。
export function pickBestVoice<T extends VoiceLike>(voices: ReadonlyArray<T>): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const v of voices) {
    const sc = scoreVoice(v);
    if (sc > bestScore) {
      bestScore = sc;
      best = v;
    }
  }
  return best;
}

// 読み上げテキストの正規化。既知ラベルは語間カンマで“間”を作り、未知は小文字化。
const TTS_OVERRIDE: Record<string, string> = {
  'DOUBLE KILL': 'double, kill',
  'TRIPLE KILL': 'triple, kill',
  'MULTI KILL': 'multi, kill',
  'KILL CHAIN': 'kill, chain',
  'POINT BLANK': 'point, blank',
  GODLIKE: 'god, like',
  RAMPAGE: 'rampage',
  UNSTOPPABLE: 'unstoppable',
};
export function normalizeTts(label: string, emphasize: boolean): string {
  const override = TTS_OVERRIDE[label];
  if (override !== undefined) return override;
  const lower = label.toLowerCase();
  // emphasizeでも既にカンマを含むものはそのまま。未知ラベルは素直に小文字読み
  return emphasize ? lower : lower;
}

// コール内容ごとの基準ピッチ/レート(ジッタ無し・テスト可能)
const STREAK_PROSODY: Record<string, Prosody> = {
  'DOUBLE KILL': { pitch: 0.95, rate: 1.22 },
  'TRIPLE KILL': { pitch: 0.92, rate: 1.2 },
  'MULTI KILL': { pitch: 0.9, rate: 1.25 },
  RAMPAGE: { pitch: 0.85, rate: 1.3 },
  UNSTOPPABLE: { pitch: 0.78, rate: 1.12 },
  GODLIKE: { pitch: 0.66, rate: 0.95 },
};
export function prosodyBase(label: string): Prosody {
  return STREAK_PROSODY[label] ?? { pitch: 0.78, rate: 1.05 };
}
// 基準に毎回±数%の微ジッタを乗せて機械反復感を消す。pitch∈[0,2]/rate∈[0.1,10]にクランプ。
export function prosodyFor(label: string): Prosody {
  const b = prosodyBase(label);
  const pitch = Math.min(2, Math.max(0, b.pitch + (Math.random() - 0.5) * 0.06));
  const rate = Math.min(10, Math.max(0.1, b.rate + (Math.random() - 0.5) * 0.08));
  return { pitch, rate };
}

// ═══════════════════════════════════════════════════════════════════
// R9 サウンドv2: ミキシング/リバーブ/銃声レイヤリングの純関数・定数群。
// 全て副作用ゼロでvitest対象。実数値はラウドネスバランス表(設計書)で一度だけ調律。
// ═══════════════════════════════════════════════════════════════════

// 世界の音(他者の銃声・爆発など)を束ねるコンプレッサー。立ち上がりは打撃を潰さない 10ms。
export const COMPRESSOR_PARAMS = {
  threshold: -14,
  knee: 6,
  ratio: 3,
  attack: 0.01,
  release: 0.2,
} as const;

// DynamicsCompressor はしきい値に応じて勝手に音量を持ち上げる。その分(Chrome 実測)を引く。
export const MAKEUP_DB = { world: 4.53, limiter: 1.14, music: 4.25 } as const;
export const LIMITER_THRESHOLD_DB = -2;
export const WORLD_LIFT_DB = 1.5;
// 最終段の天井。標本の峰を -1.8dBFS で頭打ちにして、標本の間の峰も -1dBTP 以下に保つ
export const CEILING = 0.81;

/** 0.66 までは素通しで、その上は天井へなめらかに寄せる。 */
export function ceilingCurve(points = 2048): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(points);
  const knee = 0.66;
  const room = CEILING - knee;
  for (let i = 0; i < points; i += 1) {
    const x = (i / (points - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    curve[i] = Math.sign(x) * y;
  }
  return curve;
}

export function dbToGain(db: number): number {
  return Math.pow(10, db / 20);
}

// WaveShaper用の共有カーブ(曲線データのみ共有し、ノードはボイス毎に生成する。
// ノード自体を共有すると同時発音がシェイパー内で混ざり相互変調してしまう)
export function makeTanhCurveData(k: number, n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const norm = Math.tanh(k);
  for (let i = 0; i < n; i += 1) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(k * x) / norm;
  }
  return c;
}

// 非対称カーブ: 正側は軟圧縮、負側は強くtanh。非対称性が偶数次倍音を生み、
// サブベースの「見えない基音」を小型スピーカーでも知覚させる(missing fundamental)
export function makeAsymCurveData(n = 2048): Float32Array<ArrayBuffer> {
  const c = new Float32Array(n);
  const norm = Math.tanh(3.5);
  for (let i = 0; i < n; i += 1) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = x >= 0 ? 1 - Math.pow(1 - x, 1.5) : -Math.tanh(-3.5 * x) / norm;
  }
  return c;
}

// ── プロシージャル・リバーブ(ConvolverNode用IRの合成) ──────────────
const SPECIAL_GROUPS: Readonly<Record<NonNullable<WeaponSound['special']>, readonly SpecialKind[]>> = {
  bow: ['bow', 'bowdraw'],
  fan: ['fan'],
  staff: ['staff', 'staffcharge', 'staffhit'],
  beam: ['beam'],
  minigun: ['minigun', 'spinup', 'spindown'],
  shuriken: ['shuriken'],
};

export type ReverbPreset = 'outdoor' | 'canyon' | 'indoor' | 'dead';

export const REVERB_PRESETS: Record<
  ReverbPreset,
  { durationS: number; t60: number; preDelayS: number; wet: number; ret: number }
> = {
  outdoor: { durationS: 1.0, t60: 0.8, preDelayS: 0.012, wet: 0.2, ret: 0.6 },
  canyon: { durationS: 1.8, t60: 1.8, preDelayS: 0.045, wet: 0.4, ret: 0.7 },
  indoor: { durationS: 0.7, t60: 0.28, preDelayS: 0.003, wet: 0.32, ret: 0.65 },
  dead: { durationS: 0.35, t60: 0.12, preDelayS: 0.002, wet: 0.08, ret: 0.5 },
};

// R54 音響2: 屋内/屋外の残響クロスフェード(0=ステージプリセット素の値、1=屋内寄り)。
// v=0 は wet/ret/lpf/longMul がプリセット既定と厳密一致(既存挙動不変)。
// 単一コンボルバのまま return 側の性格(戻り量/暗さ/ロングテール)を混ぜる設計で、
// IR差し替え(setReverbのWebKitグリッチ回避手順)を跨がずに滑らかな出入りを作る。
export function indoorReverbBlend(
  v01: number,
  preset: ReverbPreset,
): { wet: number; ret: number; lpfHz: number; longMul: number } {
  const v = Math.max(0, Math.min(1, v01));
  const base = REVERB_PRESETS[preset];
  const ind = REVERB_PRESETS.indoor;
  const baseLongMul = preset === 'dead' || preset === 'indoor' ? 0.4 : 1;
  return {
    wet: base.wet + (ind.wet - base.wet) * v,
    ret: base.ret + (ind.ret - base.ret) * v,
    lpfHz: 5200 - 2000 * v,
    longMul: baseLongMul + (0.4 - baseLongMul) * v,
  };
}

// インパルス応答の合成: プリディレイ(先頭ゼロ埋め=DelayNode不要)→初期反射タップ→
// 指数減衰ノイズテール(250Hz実LPのbassMix+時変ダンピング8k→1.2kで空気吸収を再現)→
// エネルギー正規化(Σx²=1)。rng注入で決定的テストが可能。
export function renderImpulse(
  sr: number,
  durationS: number,
  t60: number,
  preDelayS: number,
  bassMix = 0.18,
  rng: () => number = Math.random,
): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] {
  const len = Math.max(8, Math.floor(sr * durationS));
  const pre = Math.min(len - 4, Math.floor(sr * preDelayS));
  const tauHi = t60 / 6.908; // t60 = 減衰-60dBの時間
  const tauLo = tauHi * 1.7;
  const a250 = 1 - Math.exp((-2 * Math.PI * 250) / sr);
  const out: [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] = [
    new Float32Array(len),
    new Float32Array(len),
  ];
  for (let ci = 0; ci < 2; ci += 1) {
    const ch = out[ci]!;
    let lp = 0;
    let damp = 0;
    for (let i = pre; i < len; i += 1) {
      const t = (i - pre) / sr;
      const w = rng() * 2 - 1;
      lp += a250 * (w - lp);
      const s = w * Math.exp(-t / tauHi) + bassMix * lp * Math.exp(-t / tauLo) * 3;
      // 時変ダンピング: テールほど暗く(8kHz→1.2kHz)
      const cutoff = 8000 - 6800 * Math.min(1, t / durationS);
      const ad = 1 - Math.exp((-2 * Math.PI * cutoff) / sr);
      damp += ad * (s - damp);
      ch[i] = damp;
    }
    // スパース初期反射(5〜80ms、L/Rで位置をずらし広がりを作る)
    const taps = 6;
    for (let k = 0; k < taps; k += 1) {
      const tt = 0.005 + (0.075 * (k + (ci === 1 ? 0.5 : 0))) / taps + rng() * 0.004;
      const idx = pre + Math.floor(tt * sr);
      if (idx < len) ch[idx]! += (0.5 - (0.35 * k) / taps) * (rng() < 0.5 ? -1 : 1);
    }
    // エネルギー正規化(convolver.normalize=trueと併用でクリップ余地を断つ)
    let e = 0;
    for (let i = 0; i < len; i += 1) e += ch[i]! * ch[i]!;
    const norm = e > 0 ? 1 / Math.sqrt(e) : 1;
    for (let i = 0; i < len; i += 1) ch[i]! *= norm;
  }
  return out;
}

// ステージ→空間プリセットの導出。手書きIDマップ優先、生成ステージはパレットの
// 霧/太陽/夜市属性から推定(snowバイオームはfog>=0.022で全域dead=雪の吸音)
const STAGE_REVERB: Record<string, ReverbPreset> = {
  kyokoku: 'canyon',
  saisekiba: 'canyon',
  koushou: 'indoor',
  kairou: 'indoor',
  haieki: 'indoor',
  setsugen: 'dead',
};

export function deriveReverbPreset(def: {
  id: string;
  maxHeight: number;
  palette: StagePalette;
}): ReverbPreset {
  const mapped = STAGE_REVERB[def.id];
  if (mapped) return mapped;
  const p = def.palette;
  if (p.emissiveAccent === true && (p.elevation ?? 50) < 20) return 'indoor';
  if (p.fogDensity >= 0.022 && (p.turbidity ?? 3) < 3) return 'dead';
  if (p.fogDensity <= 0.011 && (p.elevation ?? 0) >= 50 && def.maxHeight >= 5) return 'canyon';
  return 'outdoor';
}

// ── 銃声4層エンジン(SHOT_PROFILESデータ駆動) ────────────────────────
// L1メカ(ボルト/ガスの金属トランジェント) → L2ボディ(爆圧。WaveShaperで圧) →
// L3クラック(超音速衝撃波) → L4テール(残響へ流す余韻)。プロファイル追加時は
// Record網羅でtscが漏れを検出する。サブ層(kind:'sub')は基音<=0.45+asym必須の規律。
export interface ShotLayerSpec {
  kind: 'mech' | 'body-noise' | 'body-tone' | 'sub' | 'crack' | 'tail';
  durationS: number;
  gain: number;
  // tone系(body-tone/sub)
  freq?: number;
  endFreq?: number;
  oscType?: OscillatorType;
  detuneRangeCents?: number;
  // noise系(mech/body-noise/crack/tail)
  filterHz?: number;
  filterType?: BiquadFilterType;
  q?: number;
  delayS?: number;
  attackS?: number;
  drive?: number;
  curve?: 'tanh' | 'asym';
  wet?: number;
  wetLong?: number;
  optional?: boolean; // 連射間引き/ノード予算超過時に落とす層
}

export interface ShotProfileSpec {
  layers: ShotLayerSpec[];
  duckDb: number; // 発砲時にBGM/環境音を沈める深さ
  duckHoldS: number;
}

export const SHOT_PROFILES: Record<SoundProfile, ShotProfileSpec> = {
  ar: {
    duckDb: -6,
    duckHoldS: 0.04,
    layers: [
      { kind: 'mech', durationS: 0.004, filterHz: 3400, filterType: 'bandpass', q: 10, gain: 0.3, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.09, filterHz: 1900, filterType: 'lowpass', gain: 0.5, drive: 6 },
      { kind: 'body-tone', durationS: 0.08, freq: 140, endFreq: 58, oscType: 'triangle', gain: 0.42, drive: 4, detuneRangeCents: 25 },
      { kind: 'crack', durationS: 0.02, filterHz: 1600, filterType: 'bandpass', q: 10, gain: 0.4, attackS: 0.001 },
      { kind: 'tail', durationS: 0.35, filterHz: 800, filterType: 'lowpass', gain: 0.2, delayS: 0.01, wet: 0.25, optional: true },
    ],
  },
  smg: {
    duckDb: -5,
    duckHoldS: 0.03,
    layers: [
      { kind: 'mech', durationS: 0.003, filterHz: 4200, filterType: 'bandpass', q: 10, gain: 0.26, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.055, filterHz: 2400, filterType: 'lowpass', gain: 0.42, drive: 5 },
      { kind: 'body-tone', durationS: 0.05, freq: 175, endFreq: 75, oscType: 'triangle', gain: 0.34, detuneRangeCents: 30 },
      { kind: 'tail', durationS: 0.22, filterHz: 900, filterType: 'lowpass', gain: 0.14, wet: 0.2, optional: true },
    ],
  },
  br: {
    duckDb: -6,
    duckHoldS: 0.04,
    layers: [
      { kind: 'mech', durationS: 0.004, filterHz: 3200, filterType: 'bandpass', q: 10, gain: 0.32, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.085, filterHz: 2000, filterType: 'lowpass', gain: 0.5, drive: 6 },
      { kind: 'body-tone', durationS: 0.075, freq: 150, endFreq: 62, oscType: 'triangle', gain: 0.42, detuneRangeCents: 25 },
      { kind: 'crack', durationS: 0.02, filterHz: 1500, filterType: 'bandpass', q: 9, gain: 0.42, attackS: 0.001 },
      { kind: 'tail', durationS: 0.4, filterHz: 800, filterType: 'lowpass', gain: 0.2, delayS: 0.01, wet: 0.28, optional: true },
    ],
  },
  lmg: {
    duckDb: -6,
    duckHoldS: 0.05,
    layers: [
      { kind: 'mech', durationS: 0.005, filterHz: 2900, filterType: 'bandpass', q: 8, gain: 0.32, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.11, filterHz: 1700, filterType: 'lowpass', gain: 0.56, drive: 8 },
      { kind: 'body-tone', durationS: 0.1, freq: 120, endFreq: 46, oscType: 'sawtooth', gain: 0.42, drive: 5, detuneRangeCents: 20 },
      { kind: 'crack', durationS: 0.022, filterHz: 1400, filterType: 'bandpass', q: 8, gain: 0.4, attackS: 0.001 },
      { kind: 'tail', durationS: 0.5, filterHz: 700, filterType: 'lowpass', gain: 0.24, delayS: 0.012, wet: 0.3, optional: true },
    ],
  },
  shotgun: {
    duckDb: -6,
    duckHoldS: 0.06,
    layers: [
      { kind: 'mech', durationS: 0.005, filterHz: 3000, filterType: 'bandpass', q: 6, gain: 0.34, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.16, filterHz: 1500, filterType: 'lowpass', gain: 0.6, drive: 8 },
      { kind: 'sub', durationS: 0.16, freq: 95, endFreq: 38, oscType: 'sine', gain: 0.45, drive: 6, curve: 'asym' },
      // 散弾スプレー: クラックの代わりに微小ノイズ3連(散らばる「バラッ」)
      { kind: 'crack', durationS: 0.015, filterHz: 2400, filterType: 'bandpass', q: 4, gain: 0.16, delayS: 0.012, optional: true },
      { kind: 'crack', durationS: 0.015, filterHz: 2800, filterType: 'bandpass', q: 4, gain: 0.13, delayS: 0.028, optional: true },
      { kind: 'tail', durationS: 0.55, filterHz: 650, filterType: 'lowpass', gain: 0.26, delayS: 0.015, wet: 0.3 },
    ],
  },
  pistol: {
    duckDb: -5,
    duckHoldS: 0.03,
    layers: [
      { kind: 'mech', durationS: 0.003, filterHz: 4200, filterType: 'bandpass', q: 12, gain: 0.3, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.06, filterHz: 2300, filterType: 'lowpass', gain: 0.4, drive: 5 },
      { kind: 'body-tone', durationS: 0.055, freq: 190, endFreq: 85, oscType: 'triangle', gain: 0.34, detuneRangeCents: 30 },
      { kind: 'tail', durationS: 0.25, filterHz: 900, filterType: 'lowpass', gain: 0.15, wet: 0.22, optional: true },
    ],
  },
  marksman: {
    duckDb: -6,
    duckHoldS: 0.05,
    layers: [
      { kind: 'mech', durationS: 0.004, filterHz: 3000, filterType: 'bandpass', q: 12, gain: 0.36, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.1, filterHz: 1600, filterType: 'lowpass', gain: 0.55, drive: 8 },
      { kind: 'body-tone', durationS: 0.1, freq: 125, endFreq: 50, oscType: 'triangle', gain: 0.45, drive: 5, detuneRangeCents: 20 },
      { kind: 'crack', durationS: 0.022, filterHz: 1450, filterType: 'bandpass', q: 10, gain: 0.5, attackS: 0.001 },
      { kind: 'tail', durationS: 0.55, filterHz: 700, filterType: 'lowpass', gain: 0.24, delayS: 0.012, wet: 0.3, optional: true },
    ],
  },
  // DSR/スナイパー: 「ドゥーン!」の重厚な衝撃。R14でさらに重量化 —
  // 重ボディ2層(基音+深いブーム)+非対称歪みサブ(深度UP)+鋭いクラック→巨大ロングテール。
  // ※sub層はgain<=0.45規律(小型スピーカー保護)を守り、重さはbody-tone/tailで稼ぐ。
  dmr: {
    duckDb: -11, // より深くダック=一撃の存在感を増す
    duckHoldS: 0.1,
    layers: [
      { kind: 'mech', durationS: 0.004, filterHz: 2800, filterType: 'bandpass', q: 14, gain: 0.54, attackS: 0.001 },
      { kind: 'body-noise', durationS: 0.2, filterHz: 1050, filterType: 'lowpass', gain: 0.8, drive: 12 },
      { kind: 'body-tone', durationS: 0.3, freq: 95, endFreq: 38, oscType: 'sine', gain: 0.82, drive: 8, curve: 'asym' },
      // 追加: 更に低い基音のブーム(谷を転がる重い余韻。subでなくbody-toneなので厚みを出せる)
      { kind: 'body-tone', durationS: 0.36, freq: 60, endFreq: 24, oscType: 'sine', gain: 0.6, drive: 6, curve: 'asym', detuneRangeCents: 12 },
      { kind: 'sub', durationS: 0.14, freq: 40, endFreq: 16, oscType: 'sine', gain: 0.45, drive: 6, curve: 'asym' },
      { kind: 'crack', durationS: 0.026, filterHz: 1200, filterType: 'bandpass', q: 13, gain: 0.68, attackS: 0.001 },
      { kind: 'tail', durationS: 1.35, filterHz: 520, filterType: 'lowpass', gain: 0.36, delayS: 0.015, wet: 0.36, wetLong: 0.66 },
    ],
  },
};

// 発砲プラン: 連射(前発<0.08s)の奇数発とノード予算超過時にoptional層を間引く。
// 乱数を持たない決定的関数(変奏はSoundKit側のjitterに限定)なのでテスト可能。
export function planShot(
  spec: ShotProfileSpec,
  rapid: boolean,
  evenShot: boolean,
  voiceCount: number,
): ShotLayerSpec[] {
  const dropOptional = (rapid && !evenShot) || voiceCount > 300;
  return dropOptional ? spec.layers.filter((l) => l.optional !== true) : spec.layers;
}

// ── 敵弾の統一距離モデル ────────────────────────────────────────────
// att: 緩い減衰+床0.15(遠距離でも索敵キューを残す) / airLpHz: 空気吸収 /
// arrivalDelayS: 音速遅延(距離感の主役) / wetMul: 遠いほど残響優勢
export function enemyShotParams(
  distance: number,
  occluded = false,
): { att: number; airLpHz: number; arrivalDelayS: number; wetMul: number } {
  const d = Math.max(0, distance);
  let att = Math.max(0.15, Math.pow(10 / Math.max(10, d), 0.8));
  let airLpHz = Math.max(300, 6500 * Math.exp(-0.03 * d));
  if (occluded) {
    airLpHz *= 0.35;
    att *= 0.6;
  }
  return {
    att,
    airLpHz,
    arrivalDelayS: Math.min(0.25, d * 0.0029),
    wetMul: Math.min(0.5 + d * 0.05, 2.5),
  };
}

// ── 低HPの聴覚演出(ローパス閾値)と動的BGM理論 ──────────────────────
export function healthCutoffHz(hpRatio: number): number {
  const r = Math.max(0, Math.min(1, hpRatio));
  return r >= 0.3 ? 20000 : 800 + Math.pow(r / 0.3, 1.6) * 19200;
}

// Dm–B♭–F–C進行(D2=73.42Hz基準、半音オフセット)。物悲しくも推進力のある王道
export const BGM_PROGRESSION: readonly (readonly number[])[] = [
  [0, 3, 7],
  [8, 12, 15],
  [3, 7, 10],
  [10, 14, 17],
];
export const BGM_ROOT_HZ = 73.42; // D2

// 第3引数 rootHz でムード毎の調(基準周波数)を切替。既存の2引数呼び出しは D2 基準で無影響。
export function bgmNoteHz(semitone: number, octave = 0, rootHz = BGM_ROOT_HZ): number {
  return rootHz * Math.pow(2, semitone / 12 + octave);
}

// ── R54 音響2: 統一動機「帝王の指紋」= ♭II(ナポリ和音)借用 ──────────────
// 黒雷帝BGM(emperor-kokurai)のナポリ進行を全プロファイル共通の動機として輸出する。
// ♭II6(ナポリ6度: B♭・E♭・G = 半音8/13/17)は根音Dに対する古典的な「暗転の予兆」。
export const NEAPOLITAN_BAR: readonly number[] = [8, 13, 17];

// 最終小節(4小節進行の4小節目)を motifWeight01 で段階的にナポリ化する純関数。
// w=0 は progression の素の和音と参照同一(バイト同値=既存挙動不変)。
// 段階は声部連結(voice-leading)で滑らかに:
//   w<1/3: 素の和音 / 1/3≤w<2/3: 中声のみ♭2(+12)へ寄せた暗転 / w≥2/3: ♭II6 [8,13,17]
// 3和音以外(将来の拡張)には中間段を持たず w≥2/3 で全置換する。
export function barFor(
  bar: number,
  motifWeight01: number,
  progression: readonly (readonly number[])[] = BGM_PROGRESSION,
): readonly number[] {
  const n = progression.length;
  const idx = ((bar % n) + n) % n;
  const base = progression[idx]!;
  const w = Math.max(0, Math.min(1, motifWeight01));
  if (w < 1 / 3 || idx !== n - 1) return base;
  if (base.length !== 3) return w >= 2 / 3 ? NEAPOLITAN_BAR : base;
  if (w < 2 / 3) return [base[0]!, 13, base[2]!];
  return NEAPOLITAN_BAR;
}

// ── R54 音響2: 排他BGMステム ──────────────────────────────────────────
// 試合状況レイヤ(設置/狂乱/物語動機/ボス決闘)を1本だけ、専用Gain(bgmComp手前)へ差し込む。
export type BgmStemId = 'snd-planted' | 'zombie-madness' | 'story-motif' | 'boss-duel';
export const BGM_STEM_IDS: readonly BgmStemId[] = [
  'snd-planted',
  'zombie-madness',
  'story-motif',
  'boss-duel',
];

// ステム専用Gainの目標値。強度0でも床0.35で薄く鳴る(存在は消えない)
export function stemTargetGain(intensity01: number): number {
  const v = Math.max(0, Math.min(1, intensity01));
  return 0.9 * (0.35 + 0.65 * v);
}

// ── R54 音響2: 後方減衰(頭部遮蔽の近似) ──────────────────────────────
// 後方の音源は -3dB + 高域を15%絞る(方向知覚の補助。遮蔽occludedとは独立に併用可)
export const BEHIND_GAIN_MUL = 0.708;
export const BEHIND_LP_MUL = 0.85;

// combat-heatに応じた各レイヤーの音量(0..1)。
// R16: 「ヒーリング脱却」の抜本改訂。heat=0 で既に“完成された駆動トラック”が鳴り、
// heat は密度/攻撃性のみを増やす設計へ。
//  - pad は 0.18 起点の薄いベッドに更に降格(主張させない)。
//  - bass/perc は 0.55 起点で heat=0 から芯のあるグルーヴ。
//  - hat/arp は起点を上げて早く立つ(0.4/0.5 起点)=探索中も推進力。
//  - sub は新設の sub-drone 層のスケール(0.55→1.0 単調)。低heatから軍事的な地響き。
//  - lead は歪みリードの全体指標(閾値を h-0.6/0.2 → h-0.3/0.25 へ前倒し)。実際の
//    立ち上がり heat は profile.leadStartHeat が個別に決める(tickBgm 参照)。
export function layerGains(heat: number): {
  pad: number;
  bass: number;
  perc: number;
  hat: number;
  arp: number;
  sub: number;
  lead: number;
} {
  const c = (x: number): number => Math.max(0, Math.min(1, x));
  const h = c(heat);
  return {
    pad: 0.18 + 0.28 * h, // ベッド(更に降格)。0.18→0.46
    bass: 0.55 + 0.45 * h, // 駆動ベースは常時。0.55→1.0
    perc: 0.55 + 0.45 * h, // 3層パンチキック/スネアも常時。0.55→1.0
    hat: c(0.4 + h * 0.6), // 早く立つ。0.4→1.0
    arp: c(0.5 + h * 0.5), // クールな旋律のアルペジオを常時。0.5→1.0
    sub: 0.55 + 0.45 * h, // sub-drone 層。0.55→1.0(単調)
    lead: c((h - 0.3) / 0.25), // 歪みリード指標(heat>0.3で立ち上がり、0.55で満杯)
  };
}

// ═══════════════════════════════════════════════════════════════════
// ステージ/ムード別 BGM プロファイル(BO3系の軍事エレクトロニカ)。
// 「移調だけ」に潰れないよう {rootHz, padType, arpType, bpm帯} を各ムードで違えて
// 音色/リズムで識別させる。全キー(MoodId + 'night-neon')網羅で tsc が漏れを検出する。
// ═══════════════════════════════════════════════════════════════════
export type BgmProfileKey = MoodId | 'night-neon' | 'zombie' | 'emperor-kokurai';

export interface BgmProfile {
  progression: readonly (readonly number[])[]; // rootからの半音オフセット3和音×4小節
  rootHz: number;
  bpmBase: number; // 静(heat=0)のBPM
  bpmRange: number; // 交戦(heat=1)で bpmBase+bpmRange まで加速
  padType: OscillatorType;
  bassType: OscillatorType;
  arpType: OscillatorType;
  leadType: OscillatorType;
  leadDrive: number; // 0=リード無効。>0で歪みリード層を高heat時に鳴らす
  hatBrightHz: number; // ハイハットのHPF中心(明るさ)
  padWet: number; // パッド→リバーブ手動sendの量(0=無し、≤0.09)
  halfTimeKickBelowHeat?: number; // この heat 未満で kick を half-time(beatInBar===0のみ)化
  sparse?: boolean; // snow: kick/hat/arpを半減し half-time の冷たい間合いに
  bassMode?: 'root' | 'drive'; // drive=chord[0]の8分連打(低heatからグルーヴを出す)
  lpQ?: number; // パッドLPのレゾナンス(ムード音色識別)
  // ── R16 攻撃的音色設計(ヒーリング脱却) ──
  kickDrive: number; // 3層パンチキックのボディ tanh 飽和量(パンチの芯)
  subMode: 'drone' | 'off'; // 'drone'=oct0 saw×2→LPF→tanh の sub-drone 層を鳴らす
  subDrive: number; // sub-drone の tanh 歪み量(倍音を生み小型スピーカーでも地響きを知覚)
  leadStartHeat: number; // 歪みリードが立ち上がり始める heat(profile 個別の攻撃性)
  riserEnabled: boolean; // 戦況/ラウンドの高揚エッジでライザーを鳴らすか
  snareSnap: number; // スネア上の超高域トランジェント量(0=無し..1=鋭い)
}

// 進行(rootからの半音オフセット)。ムード毎に和声色を変え、移調のみの反復を避ける。
const PROG_DAY: readonly (readonly number[])[] = [
  [0, 4, 7], // I(長三和音の明るい持ち上げ)
  [5, 9, 12], // IV
  [7, 11, 14], // V
  [2, 5, 9], // ii → 解決感
];
const PROG_NIGHT: readonly (readonly number[])[] = [
  [0, 3, 7], // i
  [10, 13, 17], // ♭VII
  [5, 8, 12], // iv
  [7, 10, 14], // v
];
const PROG_OVERCAST: readonly (readonly number[])[] = [
  [0, 3, 7], // i(灰色の停滞)
  [5, 8, 12], // iv
  [0, 3, 7], // i
  [8, 12, 15], // VI
];
const PROG_SNOW: readonly (readonly number[])[] = [
  [0, 7, 12], // 開離した5度+オクターブ=冷たい空白
  [3, 10, 15],
  [5, 12, 17],
  [7, 14, 19],
];
const PROG_NEON: readonly (readonly number[])[] = [
  [0, 3, 7], // i(催眠的に反復するネオンのドライブ)
  [0, 3, 7], // i
  [8, 11, 15], // VI
  [10, 13, 17], // VII
];
// ゾンビ: 半音クラスタ(0,1)と三全音(6)を含む不協和で不穏さを作る。解決させず、
// heat上昇でグルーヴ/リードが露出しても和声は終始「病んだ」ままにする。
const PROG_ZOMBIE: readonly (readonly number[])[] = [
  [0, 1, 6], // 短2度クラスタ + 増4度(悪魔の音程)
  [11, 0, 5], // 半音でぶつける
  [8, 11, 3], // 増和音めいた宙吊り
  [7, 10, 2], // 沈み込む(解決しない)
];
// R53 黒雷帝: 「病んだ」ゾンビと違い、荘厳な滅び(ナポリの♭II威圧+短調)。
// 帝が世界を統べる重圧 — 解決しないが崩れもしない、玉座の和声。
const PROG_EMPEROR: readonly (readonly number[])[] = [
  [0, 3, 7], // i(黒い玉座)
  [1, 5, 8], // ♭II(ナポリ的威圧 — 半音上から見下ろす)
  [7, 10, 14], // v(嵐の遠雷)
  [8, 12, 15], // ♭VI(暗い荘厳)
];

export const BGM_PROFILES: Record<BgmProfileKey, BgmProfile> = {
  // 昼: 明るい長調リフト(E2)でも sub-drone とパンチキックで「爽やか止まり」を回避。
  day: {
    progression: PROG_DAY,
    rootHz: 82.41, // E2
    bpmBase: 84,
    bpmRange: 52,
    padType: 'sawtooth',
    bassType: 'triangle',
    arpType: 'square',
    leadType: 'square',
    leadDrive: 0.8,
    hatBrightHz: 7000,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 0.8,
    kickDrive: 2.6,
    subMode: 'drone',
    subDrive: 1.8,
    leadStartHeat: 0.35,
    riserEnabled: true,
    snareSnap: 0.55,
  },
  // 夕: 物悲しい進行(D2)でも駆動ベース+sub-droneで推進力を持たせ、湿っぽさを断つ。
  dusk: {
    progression: BGM_PROGRESSION,
    rootHz: 73.42, // D2
    bpmBase: 78,
    bpmRange: 54,
    padType: 'sawtooth',
    bassType: 'triangle',
    arpType: 'sine',
    leadType: 'sawtooth',
    leadDrive: 1.1,
    hatBrightHz: 6400,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 1.0,
    kickDrive: 2.4,
    subMode: 'drone',
    subDrive: 1.9,
    leadStartHeat: 0.35,
    riserEnabled: true,
    snareSnap: 0.45,
  },
  // 夜: 緊迫。C2の暗い進行+drive bass(8分連打)+square arp+歪みリードで攻撃的。
  night: {
    progression: PROG_NIGHT,
    rootHz: 65.41, // C2
    bpmBase: 94,
    bpmRange: 50,
    padType: 'sawtooth',
    bassType: 'sawtooth',
    arpType: 'square',
    leadType: 'sawtooth',
    leadDrive: 1.4,
    hatBrightHz: 8200,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 1.7,
    kickDrive: 3.2,
    subMode: 'drone',
    subDrive: 2.4,
    leadStartHeat: 0.28,
    riserEnabled: true,
    snareSnap: 0.7,
  },
  // 曇: 沈鬱(B1)だが sawパッド+sub-drone+高heatリードで「暗く重い推進」へ尖らせる。
  overcast: {
    progression: PROG_OVERCAST,
    rootHz: 61.74, // B1
    bpmBase: 78,
    bpmRange: 48,
    padType: 'sawtooth',
    bassType: 'sawtooth',
    arpType: 'triangle',
    leadType: 'sawtooth',
    leadDrive: 0.9,
    hatBrightHz: 5200,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 0.6,
    kickDrive: 2.8,
    subMode: 'drone',
    subDrive: 2.1,
    leadStartHeat: 0.42,
    riserEnabled: true,
    snareSnap: 0.5,
  },
  // 雪: 疎(G2・開離和音・half-time)の冷たい個性は保つが、パンチキックと鋭いスネアで
  // 「治癒」感を断つ。sub-drone は空白を埋めないよう off にして austere な間合いを守る。
  snow: {
    progression: PROG_SNOW,
    rootHz: 98.0, // G2
    bpmBase: 68,
    bpmRange: 42,
    padType: 'triangle',
    bassType: 'sine',
    arpType: 'triangle',
    leadType: 'sawtooth',
    leadDrive: 0.7,
    hatBrightHz: 9000,
    padWet: 0.09,
    sparse: true,
    bassMode: 'drive',
    lpQ: 0.6,
    kickDrive: 2.2,
    subMode: 'off',
    subDrive: 1.5,
    leadStartHeat: 0.4,
    riserEnabled: false,
    snareSnap: 0.35,
  },
  // 夜市(ネオン): 最も攻撃的。A1の深い基準+反復進行+drive bass+高leadDrive+高hat。
  'night-neon': {
    progression: PROG_NEON,
    rootHz: 55.0, // A1
    bpmBase: 100,
    bpmRange: 54,
    padType: 'sawtooth',
    bassType: 'sawtooth',
    arpType: 'sawtooth',
    leadType: 'sawtooth',
    leadDrive: 1.7,
    hatBrightHz: 9500,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 2.1,
    kickDrive: 3.6,
    subMode: 'drone',
    subDrive: 2.6,
    leadStartHeat: 0.24,
    riserEnabled: true,
    snareSnap: 0.85,
  },
  // ゾンビ: 地を這う超低音(46.25Hz)の sub-drone を土台に、半音クラスタの不穏なベッド。
  // heat(=ラウンド進行)が上がるほど groove が露出→ホラー→高揚(早いリード+ライザー)。
  zombie: {
    progression: PROG_ZOMBIE,
    rootHz: 46.25, // ≈F#1: 不穏な地響き
    bpmBase: 64, // 低heatは重く遅い間合い
    bpmRange: 44, // 64→108(ラウンド進行で加速)
    padType: 'sawtooth',
    bassType: 'sawtooth',
    arpType: 'square',
    leadType: 'sawtooth',
    leadDrive: 2.4,
    hatBrightHz: 5800,
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 1.8,
    kickDrive: 3.8,
    subMode: 'drone',
    subDrive: 2.6,
    leadStartHeat: 0.15, // 早い段階から歪みリードで高揚へ
    riserEnabled: true,
    snareSnap: 0.75,
    halfTimeKickBelowHeat: 0.2, // A4-F17: heat<0.2は1拍目のみキック(half-time)
  },
  // R53 黒雷帝転調: 永続黒雷帝の「世界が変わった」を音楽で示す専用プロファイル。
  // E1(41.2Hz)の超低ドローン+疎な雷パーカッション(half-time)+ナポリ進行の荘厳。
  // heat床0.6は tickBgm 側(emperorBgmState==='kokuraitei')で適用される。
  'emperor-kokurai': {
    progression: PROG_EMPEROR,
    rootHz: 41.2, // E1: 全プロファイル最深。玉座の地鳴り
    bpmBase: 72,
    bpmRange: 40,
    padType: 'sawtooth',
    bassType: 'sawtooth',
    arpType: 'triangle', // 雷紋の冷たい残光
    leadType: 'sawtooth',
    leadDrive: 1.8,
    hatBrightHz: 4800, // 暗いハット(高域を絞り黒い空気感)
    padWet: 0.09,
    bassMode: 'drive',
    lpQ: 2.0,
    kickDrive: 3.4,
    subMode: 'drone',
    subDrive: 2.8, // 最重の地響き
    leadStartHeat: 0.30,
    riserEnabled: true,
    snareSnap: 0.6,
    halfTimeKickBelowHeat: 0.45, // 低heatは玉座の重い間合い(雷鳴の間隔)
  },
};

// 音声アセットを一切持たず、Web Audio APIで全効果音を合成する。
// AudioContextはブラウザの自動再生制限のため最初の操作時に生成する。
// ── R33 Sランク武器サウンドスペック(純データ・テスト可能) ──────────────────
// 弓の発射音: 弦の解放ブリオン(hi-pass)+矢の風切り(sweep down)の2層構成。
export const BOW_RELEASE_SPEC = {
  stringSlapHz: 2400,      // 弦が前腕を弾く高域成分(hi-pass)
  slapGain: 0.28,
  slapDurationS: 0.032,
  windStartHz: 4800,       // 矢が空気を切り裂く風切り開始Hz
  windEndHz: 900,          // sweep先の低域(遠ざかり感)
  windGain: 0.18,
  windDurationS: 0.14,
} as const;

// 扇の風切り音: 水平スイング時の広域ホワイトノイズ帯域sweep。
export const FAN_WHOOSH_SPEC = {
  startHz: 1200,            // sweep開始(高)
  endHz: 380,               // sweep先(低)
  gain: 0.34,
  durationS: 0.22,
  filterType: 'bandpass' as BiquadFilterType,
  q: 0.7,
} as const;

// ミニガンスピン音: スピンアップ(up=true)とスピンダウン(up=false)の2フェーズ。
// toneはsawtooth低域ドローン。noiseBurstは機械ブレード風ハイパスノイズ。
export const MINIGUN_SPIN_SPEC = {
  droneStartHz: 55,         // スピンアップ開始Hz
  droneEndHz: 220,          // スピンアップ最高Hz
  droneDownStartHz: 220,    // スピンダウン開始Hz
  droneDownEndHz: 30,       // スピンダウン終了Hz
  droneDurationS: 0.9,
  bladeHz: 3600,
  bladeGain: 0.18,
  bladeDurationS: 0.8,
  droneGain: 0.38,
} as const;

// 天雷杖の発射音: 高周波チャージ(下降sweep)→放電クラック+低い残響。
// match側の天雷杖発射(special:'staff')から呼ばれる。
export const STAFF_FIRE_SPEC = {
  chargeFreqHz: 2800,      // チャージ帯(高域)
  chargeSweepHz: 600,      // sweep先(チャージ収束=低域)
  chargeGain: 0.22,
  chargeDurationS: 0.08,
  crackFreqHz: 4200,       // 放電クラックの中心Hz(チャージより高い=瞬発感)
  crackGain: 0.44,
  crackDurationS: 0.022,
  rumbleFreqHz: 72,        // 低い余韻サブ
  rumbleEndFreqHz: 28,
  rumbleGain: 0.32,
  rumbleDurationS: 0.38,
} as const;

// ─── R34 特殊武器溜め/ウルト音スペック ─────────────────────────────────────

// 千刃嵐: 金属風切り+カオス帯
export const BANJIN_STORM_SPEC = {
  metalHz: 3800,
  metalGain: 0.34,
  metalDurationS: 0.42,
  wooshHz: 1800,
  wooshEndHz: 400,
  wooshGain: 0.28,
  wooshDurationS: 0.35,
} as const;

// 満月の矢: 荘厳な弦音+月柱低域
export const GEKKOU_FULL_MOON_SPEC = {
  stringHz: 1200,
  stringGain: 0.26,
  stringDurationS: 0.06,
  pillarFreqHz: 180,
  pillarEndFreqHz: 60,
  pillarGain: 0.38,
  pillarDurationS: 0.8,
  novaFreqHz: 240,
  novaGain: 0.44,
  novaDurationS: 0.5,
} as const;

// 大颶風: 嵐の低域ドローン+ガスト
export const FUJIN_TYPHOON_SPEC = {
  stormLowHz: 80,
  stormHighHz: 320,
  stormGain: 0.42,
  stormDurationS: 1.2,
  gustHz: 1600,
  gustEndHz: 300,
  gustGain: 0.30,
  gustDurationS: 0.9,
} as const;

// 大業火弾: 低域ブーム+クラックル
export const GOUEN_BLAST_SPEC = {
  boomFreqHz: 60,
  boomEndFreqHz: 18,
  boomGain: 0.72,
  boomDurationS: 0.5,
  crackleHz: 2200,
  crackleGain: 0.36,
  crackleDurationS: 0.7,
} as const;

// 天罰: 連続雷鳴+クラック
export const TENRAI_TENBATSU_SPEC = {
  thunderFreqHz: 95,
  thunderEndHz: 28,
  thunderGain: 0.55,
  thunderDurationS: 0.6,
  crackHz: 4800,
  crackGain: 0.38,
  crackDurationS: 0.04,
} as const;

// 千里眼閃: 高周波上昇sweep
export const SHINKIROU_SWEEP_SPEC = {
  startHz: 3200,
  endHz: 6800,
  gain: 0.36,
  durationS: 0.65,
  filterType: 'bandpass' as BiquadFilterType,
  q: 1.2,
} as const;

// 阿修羅連撃: 連射帯域ノイズ+低域パルス
export const SHURA_RAMPAGE_SPEC = {
  rapidHz: 1400,
  rapidGain: 0.32,
  rapidDurationS: 1.1,
  bassFreqHz: 85,
  bassEndFreqHz: 40,
  bassGain: 0.38,
  bassDurationS: 1.0,
} as const;

// 影分身・万刃繚乱: 分身召喚+手裏剣嵐音
export const BANJIN_KAGEMAI_SPEC = {
  shadowFreqHz: 220,
  shadowEndHz: 55,
  shadowGain: 0.44,
  shadowDurationS: 0.8,
  shurikenHz: 4200,
  shurikenGain: 0.28,
  shurikenDurationS: 0.5,
} as const;

// 月落とし: 落下→衝撃
export const GEKKOU_TSUKIOTOSHI_SPEC = {
  fallFreqHz: 340,
  fallEndHz: 60,
  fallGain: 0.36,
  fallDurationS: 0.9,
  impactFreqHz: 45,
  impactEndHz: 15,
  impactGain: 0.75,
  impactDurationS: 0.6,
} as const;

// 神風・天空舞: マップ嵐ドローン+渦音
export const FUJIN_KAMIKAZE_SPEC = {
  maelstromLowHz: 65,
  maelstromHighHz: 280,
  maelstromGain: 0.45,
  maelstromDurationS: 3.5,
  vortexHz: 1400,
  vortexEndHz: 320,
  vortexGain: 0.28,
  vortexDurationS: 2.0,
} as const;

// 業火滅世: 業火低域ドローン+炎噴出
export const GOUEN_MESSE_SPEC = {
  infernoFreqHz: 72,
  infernoEndHz: 22,
  infernoGain: 0.62,
  infernoDurationS: 3.5,
  blazeHz: 1800,
  blazeEndHz: 600,
  blazeGain: 0.35,
  blazeDurationS: 2.5,
} as const;

// 神鳴八雷: 8重落雷(時差あり)
export const TENRAI_HACHIRAI_SPEC = {
  thunderFreqHz: 88,
  thunderEndHz: 24,
  thunderGain: 0.65,
  thunderDurationS: 0.7,
  crackHz: 5200,
  crackGain: 0.42,
  crackDurationS: 0.03,
  staggerS: 0.12,
} as const;

// 虚像世界: 時間逆転+シマー
export const SHINKIROU_KYOZOU_SPEC = {
  reverseFreqHz: 880,
  reverseEndHz: 2200,
  reverseGain: 0.30,
  reverseDurationS: 1.2,
  shimmerHz: 3400,
  shimmerEndHz: 1200,
  shimmerGain: 0.18,
  shimmerDurationS: 0.8,
} as const;

// 阿修羅降臨: 太鼓連打+オーラドローン
export const SHURA_KOURIN_SPEC = {
  taikoFreqHz: 72,
  taikoEndHz: 30,
  taikoGain: 0.80,
  taikoDurationS: 0.3,
  taikoCount: 4,
  taikoStepS: 0.18,
  auraDroneHz: 48,
  auraDroneEndHz: 28,
  auraDroneGain: 0.28,
  auraDroneDurationS: 3.0,
} as const;

// ── 音響祭 R32+ 新規スペック定数 ─────────────────────────────────────────────

// 黒雷帝世界の呼吸(kokuraiWorldBreathe)スペック
export const KOKURAI_WORLD_BREATHE_SPEC = {
  duckDb: -22,
  duckHoldS: 0.40,
  duckReleaseS: 0.90,
  preRumbleStartHz: 30,
  preRumbleEndHz: 18,
  mainImpactStartHz: 18,
  mainImpactEndHz: 7,
  mainImpactGain: 0.68,
  mainImpactDrive: 16,
  crackHz: 4800,
  wetTail: 0.5,
  tailDurationS: 2.8,
} as const;

// 黒帝心臓音オーラ(setDarkEmperorAura)スペック
export const DARK_EMPEROR_AURA_SPEC = {
  beat1FreqHz: 55,
  beat1EndHz: 36,
  beat1Gain: 0.30,
  beat1Drive: 6,
  beat2DelayS: 0.20,
  intervalMinS: 1.1,
  intervalMaxS: 1.5,
} as const;

// 雷帝オーラ(setRaiteiAura)スペック
export const RAITEI_AURA_SPEC = {
  osc1Hz: 220,
  osc1HpHz: 9000,
  osc1Gain: 0.016,
  osc2Hz: 330,
  osc2HpHz: 11000,
  osc2Gain: 0.009,
  lfoHz: 0.28,
} as const;

// ── R57②: メニューSE(uiMove/Select/Back/Equip/Tab/Launch)の合成スペック ──
// 周波数/長さ/音色/gainを6種で明確に分けて聞き分けられるようにする(純データ=テスト可能)。
export const MENU_SFX_SPECS = {
  move:   { freqHz: 1500, endFreqHz: 1250,   durationS: 0.028, type: 'sine',     gain: 0.11 },
  select: { freqHz: 880,  endFreqHz: 1318.5, durationS: 0.16,  type: 'triangle', gain: 0.22 },
  back:   { freqHz: 700,  endFreqHz: 380,    durationS: 0.09,  type: 'sine',     gain: 0.18 },
  equip:  { freqHz: 190,  endFreqHz: 85,     durationS: 0.13,  type: 'square',   gain: 0.30 },
  tab:    { freqHz: 950,  endFreqHz: 1200,   durationS: 0.03,  type: 'square',   gain: 0.14 },
  launch: { freqHz: 150,  endFreqHz: 900,    durationS: 0.48,  type: 'sawtooth', gain: 0.34 },
} as const;
export type MenuSfxId = keyof typeof MENU_SFX_SPECS;

// ── R57②: BO2選択画面風メニューBGMのスペック ────────────────────────────
// 試合用の動的BGM(Dm–B♭–F–C進行, tickBgm)とは完全に別系統。i–bVIの2小節ヴァンプで
// 温かいシンセpad+低いパルス+疎なアルペジオ+控えめなビートを回す(healing系の眠さを避ける)。
export const MENU_BGM_SPEC = {
  bpm: 84,
  beatsPerBar: 4,
  bars: [
    { padHz: [146.83, 174.61, 220.0], bassHz: 36.71 }, // Dm
    { padHz: [116.54, 146.83, 174.61], bassHz: 58.27 }, // B♭
    { padHz: [98.0, 146.83, 196.0], bassHz: 49.0 }, // Gm
    { padHz: [110.0, 164.81, 220.0], bassHz: 55.0 }, // A
  ],
  padGain: 0.045,
  padAttackS: 0.35,
  padDetuneCents: 6,
  bassGain: 0.16,
  bassAccentGain: 0.24,
  arpGain: 0.07,
  hatGain: 0.05,
  kickGain: 0.12,
  fadeInS: 1.2,
  fadeOutS: 0.7,
} as const;

// ═══════════════════════════════════════════════════════════════════
// R53-W2 コンテンツ拡張(ゾンビ拡充/ストーリー帝王編/S&D)の音API群。
// 純関数・定数は副作用ゼロでテスト可能に切り出す(既存 prosodyFor 等の流儀を踏襲)。
// ═══════════════════════════════════════════════════════════════════

// PowerUpKind は game/zombie-economy.ts を単一の真実として import する(型の二重定義防止)

// 無線話者。kuroganeのみ電子的歪み(kuroganePhase/Defeatと同系統の黒雷帝トーン)
export type RadioSpeaker = 'kagerou' | 'homura' | 'hibana' | 'kurogane' | 'rei';

// 話者ごとの基準プロソディ(kurogane=低pitch/遅rate、homura=速め)
const RADIO_PROSODY: Record<RadioSpeaker, Prosody> = {
  kagerou: { pitch: 0.85, rate: 1.0 },
  homura: { pitch: 1.05, rate: 1.18 },
  hibana: { pitch: 1.15, rate: 1.02 },
  kurogane: { pitch: 0.52, rate: 0.8 },
  // R54: アナウンサー'rei'(令) — 落ち着いた司令部の声。ストリーク告知を統一する
  rei: { pitch: 0.9, rate: 1.05 },
};
export function radioProsodyBase(speaker: RadioSpeaker): Prosody {
  return RADIO_PROSODY[speaker];
}
// 基準に微ジッタを乗せて機械反復感を消す(prosodyForと同じクランプ規約)
export function radioProsodyFor(speaker: RadioSpeaker): Prosody {
  const b = radioProsodyBase(speaker);
  const pitch = Math.min(2, Math.max(0, b.pitch + (Math.random() - 0.5) * 0.05));
  const rate = Math.min(10, Math.max(0.1, b.rate + (Math.random() - 0.5) * 0.06));
  return { pitch, rate };
}

// R54-W1 Q3: 無線TTS(speechSynthesis)の一時停止/再開(純ロジック)。Chromeはpause()後の
// resume()で取りこぼす既知の癖があるため、例外時はcancel()へ安全側フォールバックする
// (発話が途中で消えるだけで致命ではない。無音のまま固まるより安全)。
// 手動確認項目(自動テストでは speechSynthesis 実体を再現できないため): ① ラジオ台詞再生中に
// ポーズすると台詞が止まる ② 再開すると台詞が続く(または自然に途切れる) ③ 長時間ポーズ後の
// 再開でも例外/無限沈黙にならない(Chrome/Firefox/Safariで確認)。
export function applySpeechPause(
  synth: { pause: () => void; resume: () => void; cancel: () => void },
  paused: boolean,
): void {
  try {
    if (paused) synth.pause();
    else synth.resume();
  } catch {
    try {
      synth.cancel();
    } catch {
      /* noop: 復帰不能でも致命ではない(次の発話が新規cancel付きで上書きする) */
    }
  }
}

// 無線スケルチ(radioBeep)の話者別音色。kuroganeのみ歪み(電子的な硬さ)
export const RADIO_SQUELCH_SPECS: Record<
  RadioSpeaker,
  { carrierHz: number; noiseHz: number; q: number; drive?: number; curve?: 'tanh' | 'asym' }
> = {
  kagerou: { carrierHz: 1800, noiseHz: 3200, q: 4 },
  homura: { carrierHz: 2200, noiseHz: 3800, q: 5 },
  hibana: { carrierHz: 2600, noiseHz: 4200, q: 6 },
  kurogane: { carrierHz: 1200, noiseHz: 2600, q: 3, drive: 6, curve: 'asym' },
  // R54: アナウンサー'rei' — 明瞭寄りの中庸帯域(司令部回線のクリーンさ)
  rei: { carrierHz: 2000, noiseHz: 3500, q: 5 },
};

const DEFAULT_RELOAD_CUES = [
  { at: 0, kind: 'out' }, { at: 0.5, kind: 'in' }, { at: 0.95, kind: 'close' },
] as const;

export class SoundKit {
  private ctx: AudioContext | null = null;
  private prepared: AudioContext | null = null; // prewarm() が先に開いた出力先。ensure() が引き取る
  private watching = false;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private masterVol = 0.8;
  private sfxVol = 0.8;
  private uiVol = 0.6;

  // ── R9 ミキシングv2のノード群 ──
  private tinnitusDuck: GainNode | null = null; // 至近爆発の一時的な世界ダッキング
  private healthLp: BiquadFilterNode | null = null; // 瀕死時のこもり(SFXのみ)
  private duckBus: GainNode | null = null; // 発砲/爆発でBGMを沈めるサイドチェイン風
  private ambBus: GainNode | null = null; // アンビエンス(コンプ迂回)
  // リバーブ: 量子化wetバス3本 → convolverStage(ステージプリセット) と
  // longSend → convolverLong(DSR専用ロングテール) の2系統のみ(CPU上限)
  private wetLow: GainNode | null = null;
  private wetMid: GainNode | null = null;
  private wetHigh: GainNode | null = null;
  private reverbInput: GainNode | null = null;
  private convolverStage: ConvolverNode | null = null;
  private reverbLpf: BiquadFilterNode | null = null;
  private reverbReturn: GainNode | null = null;
  private longSend: GainNode | null = null;
  private convolverLong: ConvolverNode | null = null;
  private longReturn: GainNode | null = null;
  private wetMaster: GainNode | null = null;
  private irCache = new Map<ReverbPreset, AudioBuffer>();
  private presetWet = REVERB_PRESETS.outdoor.wet; // 未指定ボイスの自動ウェット量
  private currentPreset: ReverbPreset = 'outdoor';
  private lowSpec = false; // 低スペック省電力(ロングテール無効・短IR)

  // 発音台帳(時刻ベース。onended非依存でノード予算の縮退判定に使う)
  private voiceLog: number[] = [];
  // 変奏用の乱数(テストで注入可能)
  private rng: () => number = Math.random;
  private tanhCurve: Float32Array<ArrayBuffer> | null = null;
  private asymCurve: Float32Array<ArrayBuffer> | null = null;
  private lastShotS = 0; // 連射判定(0.08s)
  private shotParity = false; // 連射間引きの偶奇トグル
  private lastExplosionS = 0; // 爆発の0.08sスロットル
  private lastWhizzS = 0;
  /** 直前に鳴らした時刻。0=自分の弾、1=周りの弾 */
  private lastImpactS = [0, 0];
  private _darkEmperorAuraActive = false;   // 黒帝心臓音オーラの動作フラグ
  private _darkEmperorAuraTimer = 0;         // scheduleBlackEmperorHeartbeat setTimeout ハンドル
  private _raiteiAuraOscNodes: OscillatorNode[] = []; // 雷帝オーラ: 停止が必要なOsc
  private _raiteiAuraAllNodes: AudioNode[] = [];      // 雷帝オーラ: disconnect が必要な全ノード
  private _raiteiAuraOut: GainNode | null = null;     // 雷帝オーラ: 一時停止で絞る出口
  private lastDarkSlashS = 0; // 黒帝斬撃波の連打スロットル(~0.06s)
  private _lastLightningStrikeS = 0; // 雷帝AoEの連打スロットル(~0.1s)
  private _lightningHumOsc: OscillatorNode | null = null;
  private _lightningHumGain: GainNode | null = null;
  private lastEnemyFootstepS = 0; // 敵足音の全体スロットル(~0.03s)
  private lastBulletCrackS = 0;   // bulletCrack スロットル(0.05s)
  private lastSuppressionS = 0;   // suppressionWhoosh スロットル(0.15s)
  private distantBattleActive = false;
  private distantBattleTimer = 0; // scheduleDistantBoom の setTimeout ハンドル
  private _kokuraiThunderActive = false; // 黒雷帝遠雷アンビエンスの動作フラグ
  private _kokuraiThunderTimer = 0;      // scheduleKokuraiThunder の setTimeout ハンドル
  private tinnitusUntilS = 0;
  private sunk = false; // 決着の後、戦場の音を沈めている間
  private duckRecoverTarget = 1; // 低HP時はBGM復帰を抑える
  private lastHealthCutoff = 20000;
  // R53-W2: 高頻度呼び出しの安全弁スロットル(甲殻ヒット/S&Dティック)
  private lastShellHitS = 0;
  private lastPlantTickS = 0;
  private lastFuseTickS = 0;
  // R53-W2: radioSpeak の末尾beepを onend/onerror で発火するための世代カウンタ。
  // quiesce()で世代を進めることで、孤児コールバックが後からメニューでbeepを鳴らす事故を防ぐ(R14教訓)
  private radioSpeakGen = 0;
  // 長尺ボイス(>0.5s)の登録簿。quiesce()で確実に止める(耳鳴り/フラッシュ等の鳴り残り防止)
  private longVoices = new Set<AudioScheduledSourceNode>();
  private surface: SurfaceSet = { floor: 'concrete', wall: 'concrete' };

  // ── 焼いた音 ──
  private readonly bank = new SoundBank();
  private mixer: Mixer | null = null;
  private baked: BakedPlayer | null = null;
  private readonly botCues = new BotCueTracker();
  private air: StageAirPlayer | null = null;
  private ownBus: GainNode | null = null; // 自分の銃と手元の音(コンプ迂回)
  private blastBus: GainNode | null = null; // 近い爆発(コンプと耳鳴りの沈み込みを迂回)
  private speechVoice = false; // 端末の読み上げ声を使う(既定は無線の合図音)
  private sting: GainNode | null = null;
  private urgency = false;
  private stingUntilS = 0;
  private lastHurtS = 0;

  // ── アンビエンス ──
  private ambience: AmbienceEngine | null = null;
  private ambLoopBuffer: AudioBuffer | null = null;

  // 選定済みアナウンサー音声(端末ローカルの高品位声)。無ければ読み上げせずジングルへ
  private announcerVoice: SpeechSynthesisVoice | null = null;
  private voiceListenerBound = false;
  private speakTimer = 0; // 遅延読み上げのタイマ(quiesceで破棄)

  // ── 動的BGM(combat-heat連動のアダプティブ・レイヤー。音源ファイル不要) ──
  private bgmBus: GainNode | null = null;
  private bgmComp: DynamicsCompressorNode | null = null; // BGM専用グルーコンプ(duckBus前)
  // R54 音響2の状態: BGM/VO音量・排他ステム・動機の重み・屋内度・SE用スロットル/ループ
  private musicVol = 0.8; // 実効値は bgmGainNow() / menuGainNow()
  private voVol = 1;
  private bgmStemGainNode: GainNode | null = null;
  private bgmStemPlaying: BgmStemId | null = null;
  private bgmStemIntensity = 1;
  private bgmStemFadeOutUntil = 0; // >0=フェードアウト完了予定時刻(tickBgmが到達時に内容を畳む)
  private bgmMotifWeight = 0;
  private indoor01 = 0;
  private lastZombieVocalS = 0;
  private lastWallKickS = 0;
  private slideSrc: AudioBufferSourceNode | null = null;
  private slideGain: GainNode | null = null;
  private hordeBed: ZombieHordeBed | null = null;
  private combatHeat = 0; // 0(静)..1(交戦)
  private musicEnabled = true;
  private nextBeatTime = 0; // look-aheadスケジューラの次拍時刻(ctx基準)
  private beatIndex = 0;
  private bgmStopped = true; // stopBgm()の冪等ガード
  private prevHeat = 0; // ライザーのエッジ検出用(tick末で1回だけ更新)
  private lastRiserS = 0; // ライザーのクールダウン(連発防止)
  private profileKey: BgmProfileKey = 'day'; // 現在のステージ/ムード別プロファイル
  private profile: BgmProfile = BGM_PROFILES.day;
  // R53 帝王BGM転調: kokuraitei=専用プロファイルへ切替、dark/raitei=tickBgmで差し込みレイヤ。
  // M3配線: 帝王状態遷移時(activateKokuraitei/黒帝発動/雷帝永続化/試合dispose)に
  // sounds.setEmperorBgm('kokuraitei'|'dark'|'raitei'|null) を呼ぶ。null=通常復帰。
  private emperorBgmState: 'dark' | 'raitei' | 'kokuraitei' | null = null;
  private emperorPrevProfileKey: BgmProfileKey | null = null; // kokuraitei転調前のステージキー

  // R57②: メニューSE/BO2風メニューBGM。試合の動的BGM(bgmBus/tickBgm)とは完全独立の専用系統。
  // menuBgmVoiceBus(musicVolume追従・setVolumesで更新) → menuBgmFade(start/stop専用フェード) → master
  private menuBgmVoiceBus: GainNode | null = null;
  private menuBgmFade: GainNode | null = null;
  private menuBgmActive = false;
  private menuBgmTimer = 0; // _scheduleMenuBgmBar の setTimeout ハンドル(次小節をチェーン)
  private menuBgmBarIndex = 0;
  private menuBgmNextBarTime = 0; // ctx時刻の絶対アキュムレータ(setTimeoutのjitter/ドリフト対策)

  /**
   * 出力先だけ先に開く。開くのに数百ミリ秒かかることがあり、最初の操作の中で開くと画面が止まる。
   * 鳴らすための配線は ensure() が行う(それまでは今まで通り何も鳴らず、乱数も使わない)。
   */
  prewarm(): void {
    // 焼くのは出力先が無くてもできるので、タイトルの間に始める
    this.bank.request(coreGroups());
    if (this.ctx || this.prepared || typeof AudioContext === 'undefined') return;
    this.prepared = new AudioContext();
  }

  /** 止まっている出力先を起こす。Safari は通話や他のアプリの音で 'interrupted' になる */
  private wake(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    ctx.resume().catch(() => undefined);
  }

  /** 遊んでいる最中に止められても、画面へ戻った時か次の操作で鳴り始めるようにする */
  private watchOutput(): void {
    if (this.watching || typeof window === 'undefined' || typeof document === 'undefined') return;
    this.watching = true;
    const wake = (): void => this.wake();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) wake();
    });
    window.addEventListener('pointerdown', wake, { capture: true, passive: true });
    window.addEventListener('keydown', wake, { capture: true, passive: true });
  }

  ensure(): void {
    this.watchOutput();
    if (this.ctx) {
      this.wake();
      this.voiceLog.length = 0;
      this.bindVoices();
      return;
    }
    this.ctx = this.prepared ?? new AudioContext();
    this.prepared = null;
    // 操作の前に開いた出力先は止まっているので、ここで起こす
    this.wake();
    this.lowSpec =
      typeof navigator !== 'undefined' && (navigator.hardwareConcurrency ?? 8) <= 4;
    // マスター段: master(音量) → limiter → 天井(真のピーク -1dBTP 以下) → 出力。
    this.master = this.ctx.createGain();
    this.master.gain.value = this.masterVol;
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = LIMITER_THRESHOLD_DB;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.08;
    const limiterTrim = this.ctx.createGain();
    limiterTrim.gain.value = dbToGain(-MAKEUP_DB.limiter);
    const ceiling = this.ctx.createWaveShaper();
    ceiling.curve = ceilingCurve();
    ceiling.oversample = 'none';
    this.master.connect(this.limiter);
    this.limiter.connect(limiterTrim);
    limiterTrim.connect(ceiling);
    ceiling.connect(this.ctx.destination);
    // 世界の音: sfxBus → compressor → tinnitusDuck(至近爆発の一時減衰) → healthLp(瀕死こもり) → master。
    // 自分の銃(ownBus)はコンプを通さず、UI音は全部を迂回して常に明瞭
    this.healthLp = this.ctx.createBiquadFilter();
    this.healthLp.type = 'lowpass';
    this.healthLp.frequency.value = 20000;
    this.healthLp.Q.value = 0.5;
    this.healthLp.connect(this.master);
    this.tinnitusDuck = this.ctx.createGain();
    this.tinnitusDuck.gain.value = 1;
    this.tinnitusDuck.connect(this.healthLp);
    this.compressor = this.ctx.createDynamicsCompressor();
    this.compressor.threshold.value = COMPRESSOR_PARAMS.threshold;
    this.compressor.knee.value = COMPRESSOR_PARAMS.knee;
    this.compressor.ratio.value = COMPRESSOR_PARAMS.ratio;
    this.compressor.attack.value = COMPRESSOR_PARAMS.attack;
    this.compressor.release.value = COMPRESSOR_PARAMS.release;
    const worldTrim = this.ctx.createGain();
    // 自動持ち上げを打ち消した上で、全体の狙い(-18 LUFS 前後)まで少し戻す
    worldTrim.gain.value = dbToGain(-MAKEUP_DB.world + WORLD_LIFT_DB);
    this.compressor.connect(worldTrim);
    worldTrim.connect(this.tinnitusDuck);
    this.sfxBus = this.ctx.createGain();
    this.sfxBus.gain.value = this.sfxVol;
    this.sfxBus.connect(this.compressor);
    this.ownBus = this.ctx.createGain();
    this.ownBus.gain.value = this.sfxVol;
    this.ownBus.connect(this.tinnitusDuck);
    // 近い爆発は耳鳴りで世界を沈めるので、同じ口を通すと爆発そのものが真っ先に消える
    this.blastBus = this.ctx.createGain();
    this.blastBus.gain.value = this.sfxVol;
    this.blastBus.connect(this.healthLp);
    this.uiBus = this.ctx.createGain();
    this.uiBus.gain.value = this.uiVol;
    this.uiBus.connect(this.master);
    // BGM: bgmBus → bgmComp(専用グルーコンプ) → duckBus(発砲で沈むサイドチェイン風) → master。
    // 専用コンプは共有マスターリミッターの手前で BGM のピークだけを纏め、銃声トランジェントを
    // マスターで潰さない。
    this.bgmBus = this.ctx.createGain();
    this.bgmBus.gain.value = this.bgmGainNow();
    this.bgmComp = this.ctx.createDynamicsCompressor();
    this.bgmComp.threshold.value = -12;
    this.bgmComp.knee.value = 6;
    this.bgmComp.ratio.value = 4;
    this.bgmComp.attack.value = 0.005;
    this.bgmComp.release.value = 0.14;
    const musicTrim = this.ctx.createGain();
    musicTrim.gain.value = dbToGain(-MAKEUP_DB.music);
    this.duckBus = this.ctx.createGain();
    this.duckBus.gain.value = 1;
    this.bgmBus.connect(this.bgmComp);
    this.bgmComp.connect(musicTrim);
    musicTrim.connect(this.duckBus);
    this.duckBus.connect(this.master);
    // アンビエンス: コンプを迂回(銃声で戦場の空気がポンピングしないように)
    this.ambBus = this.ctx.createGain();
    this.ambBus.gain.value = 0.5 * this.sfxVol;
    this.ambBus.connect(this.master);

    const len = this.ctx.sampleRate;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;

    // ── リバーブ系(send/return)。量子化wetバス3本でper-voiceノード増ゼロ ──
    this.wetMaster = this.ctx.createGain();
    this.wetMaster.gain.value = this.sfxVol;
    this.wetMaster.connect(this.master); // コンプ迂回(テールのポンピング防止)
    this.reverbInput = this.ctx.createGain();
    this.reverbInput.gain.value = 1;
    this.wetLow = this.ctx.createGain();
    this.wetLow.gain.value = 0.1;
    this.wetMid = this.ctx.createGain();
    this.wetMid.gain.value = 0.3;
    this.wetHigh = this.ctx.createGain();
    this.wetHigh.gain.value = 0.6;
    this.wetLow.connect(this.reverbInput);
    this.wetMid.connect(this.reverbInput);
    this.wetHigh.connect(this.reverbInput);
    this.convolverStage = this.ctx.createConvolver();
    this.convolverStage.normalize = true; // buffer代入前に設定(クリップ防止)
    this.reverbLpf = this.ctx.createBiquadFilter();
    this.reverbLpf.type = 'lowpass';
    this.reverbLpf.frequency.value = 5200;
    this.reverbLpf.Q.value = 0.5;
    this.reverbReturn = this.ctx.createGain();
    this.reverbReturn.gain.value = REVERB_PRESETS.outdoor.ret;
    this.reverbInput.connect(this.convolverStage);
    this.convolverStage.connect(this.reverbLpf);
    this.reverbLpf.connect(this.reverbReturn);
    this.reverbReturn.connect(this.wetMaster);
    this.convolverStage.buffer = this.buildIr('outdoor');
    // DSR専用ロングテール(モノIR+片ch遅延でステレオ幅偽装)。低スペックでは省略
    if (!this.lowSpec) {
      this.longSend = this.ctx.createGain();
      this.longSend.gain.value = 0.5;
      this.convolverLong = this.ctx.createConvolver();
      this.convolverLong.normalize = true;
      const longLen = Math.floor(this.ctx.sampleRate * 1.4);
      const longBuf = this.ctx.createBuffer(1, longLen, this.ctx.sampleRate);
      const [longIr] = renderImpulse(this.ctx.sampleRate, 1.4, 1.4, 0.03, 0.22);
      longBuf.copyToChannel(longIr.subarray(0, longLen), 0);
      this.convolverLong.buffer = longBuf;
      const widthDelay = this.ctx.createDelay(0.05);
      widthDelay.delayTime.value = 0.012;
      const widthPanL = this.ctx.createStereoPanner();
      widthPanL.pan.value = -0.5;
      const widthPanR = this.ctx.createStereoPanner();
      widthPanR.pan.value = 0.5;
      this.longReturn = this.ctx.createGain();
      this.longReturn.gain.value = 0.7;
      this.longSend.connect(this.convolverLong);
      this.convolverLong.connect(widthPanL);
      this.convolverLong.connect(widthDelay);
      widthDelay.connect(widthPanR);
      widthPanL.connect(this.longReturn);
      widthPanR.connect(this.longReturn);
      this.longReturn.connect(this.wetMaster);
    }

    this.bindVoices();
    this.buildBaked();
  }

  private buildBaked(): void {
    const ctx = this.ctx!;
    this.mixer = new Mixer(ctx);
    const voice = ctx.createGain();
    voice.connect(this.master!);
    this.baked = new BakedPlayer({
      ctx,
      bank: this.bank,
      mixer: this.mixer,
      buses: { own: this.ownBus!, sfx: this.sfxBus!, ui: this.uiBus!, amb: this.ambBus!, blast: this.blastBus!, voice },
      verb: this.reverbInput,
      rng: () => this.rng(),
      indoor: () => this.indoor01,
      floor: () => this.surface.floor,
    });
    this.air = new StageAirPlayer(ctx, this.bank, this.mixer, this.ambBus!, () => this.rng());
    this.bank.request(coreGroups());
    this.bank.request(footGroups(this.surface.floor), true);
  }

  /** 焼き終わっていない音の本数(検査と読み込み表示用)。 */
  get bankPending(): number {
    return this.bank.pending;
  }

  get bankBytes(): number {
    return this.bank.bytes;
  }

  get voiceStats(): { started: number; stolen: number; dropped: number; peak: number } | null {
    return this.mixer?.stats ?? null;
  }

  private drumTo(out: AudioNode | null): Drum {
    return (kind, gain, opts) => {
      if (out) this.baked?.drum(kind, out, gain, opts);
    };
  }

  // 短い曲の出口(BGM音量に従う)。メニュー曲のフェードとは独立
  private stingBus(): GainNode | null {
    if (!this.ctx || !this.master) return null;
    if (!this.sting) {
      this.sting = this.ctx.createGain();
      this.sting.connect(this.master);
    }
    this.sting.gain.value = this.menuGainNow();
    return this.sting;
  }

  /** 試合開始の合図。 */
  matchStartSting(): void {
    this.urgency = false;
    if (this.musicEnabled) matchStart(this.drumTo(this.stingBus()));
  }

  /** 決着の瞬間に、戦場の音を遠くへ沈める。曲と画面の音は沈めない。戻すのは quiesce か sinkWorld(false) */
  sinkWorld(on: boolean): void {
    if (!this.ctx) return;
    this.sunk = on;
    const now = this.ctx.currentTime;
    for (const [param, low, high, tau] of [
      [this.healthLp?.frequency, 420, 20000, 0.1],
      [this.tinnitusDuck?.gain, 0.4, 1, 0.16],
      [this.wetMaster?.gain, this.sfxVol * 0.5, this.sfxVol, 0.16],
    ] as const) {
      if (!param) continue;
      param.cancelScheduledValues(now);
      param.setTargetAtTime(on ? low : high, now, on ? tau : 0.05);
    }
    // 瀕死のこもりの差分の判定を、次の試合でやり直させる
    this.lastHealthCutoff = on ? 420 : 20000;
  }

  /** 表彰の場面が開く一打。 */
  podiumHit(outcome: 'win' | 'lose' | 'draw'): void {
    if (this.musicEnabled) podiumHit(this.drumTo(this.stingBus()), outcome);
  }

  /** 勝敗の短い曲。 */
  resultSting(outcome: 'win' | 'lose' | 'draw'): void {
    this.urgency = false;
    if (!this.musicEnabled || !this.ctx) return;
    resultSting(this.drumTo(this.stingBus()), outcome);
    if (this.baked && this.bank.has('drum/brass')) this.stingUntilS = this.ctx.currentTime + 2.6;
  }

  /** 残り時間わずか。戦闘BGMに時計の刻みを足す(毎フレーム呼んでよい)。 */
  setUrgency(on: boolean): void {
    if (on === this.urgency) return;
    this.urgency = on;
    if (on && this.musicEnabled) {
      const out = this.drumTo(this.stingBus());
      out('boom', 0.16);
      out('riser', 0.07);
    }
  }

  /** 今の装備の音を先に焼く。 */
  prepareWeapons(weapons: readonly WeaponSound[]): void {
    this.botCues.clear();
    // 敵の多くが持つ銃も、試合の頭から焼けているようにする
    const groups: string[] = ['gun/ar/close', 'gun/ar/mid', 'gun/ar/far', 'gun/smg/mid', 'gun/br/mid'];
    for (const w of weapons) {
      groups.push(`gun/${w.cls}/close`, `gun/${w.cls}/mech`, ...reloadGroups(w.family));
      if (w.pump) groups.push('gun/shotgun/pump');
      if (w.bolt) groups.push(...reloadGroups('sniper'));
      if (w.special) groups.push(...SPECIAL_GROUPS[w.special].map((k) => `special/${k}`));
    }
    // 前の試合だけで使った分は手放して、置き場が膨らみ続けないようにする
    const keep = new Set([...coreGroups(), ...groups]);
    this.bank.release('reload/', keep);
    this.bank.release('special/', keep);
    this.bank.request(groups, true);
  }

  /** 端末の読み上げ声を使うか(既定は使わず、無線の合図音と字幕)。 */
  setSpeechVoice(enabled: boolean): void {
    this.speechVoice = enabled;
    if (!enabled && typeof window !== 'undefined') window.speechSynthesis?.cancel();
  }

  // IR生成(プリセット毎に1回だけ。低スペックはcanyonを1.2sへ短縮)
  private buildIr(p: ReverbPreset): AudioBuffer {
    const cached = this.irCache.get(p);
    if (cached) return cached;
    const ctx = this.ctx!;
    const spec = REVERB_PRESETS[p];
    const dur = this.lowSpec && p === 'canyon' ? 1.2 : spec.durationS;
    const [l, r] = renderImpulse(ctx.sampleRate, dur, spec.t60, spec.preDelayS);
    const buf = ctx.createBuffer(2, l.length, ctx.sampleRate);
    buf.copyToChannel(l, 0);
    buf.copyToChannel(r, 1);
    this.irCache.set(p, buf);
    return buf;
  }

  // ステージの空間プリセットを切り替える(試合開始時)。WebKitのbuffer差替グリッチを
  // 避けるため、returnを一瞬絞ってから差し替えて戻す
  setReverb(p: ReverbPreset): void {
    this.currentPreset = p;
    this.presetWet = indoorReverbBlend(this.indoor01, p).wet;
    if (!this.ctx || !this.convolverStage || !this.reverbReturn) return;
    const now = this.ctx.currentTime;
    const ret = this.reverbReturn.gain;
    ret.cancelScheduledValues(now);
    ret.setTargetAtTime(0.0001, now, 0.02);
    const target = indoorReverbBlend(this.indoor01, p).ret;
    setTimeout(() => {
      if (!this.ctx || !this.convolverStage || !this.reverbReturn) return;
      this.convolverStage.buffer = this.buildIr(p);
      const t = this.ctx.currentTime;
      this.reverbReturn.gain.cancelScheduledValues(t);
      this.reverbReturn.gain.setTargetAtTime(target, t, 0.05);
      // 雪原/屋内でスナイパーだけ数秒響く矛盾を防ぐ(ロングテールも空間に従う)
      if (this.longReturn) {
        this.longReturn.gain.setValueAtTime(
          0.7 * indoorReverbBlend(this.indoor01, p).longMul,
          t,
        );
      }
    }, 60);
  }

  // R54 音響2: 屋内度(0..1)。屋根下/建屋内の判定はmatch側(M-AU)が与える。
  // εガードで毎フレーム呼び可。瀕死こもり(setHealthState)とは低い方を採用して共存する。
  setIndoor01(v: number): void {
    const t = Math.max(0, Math.min(1, v));
    if (Math.abs(t - this.indoor01) < 0.02) return;
    this.indoor01 = t;
    this.air?.setIndoor(t);
    const b = indoorReverbBlend(t, this.currentPreset);
    this.presetWet = b.wet;
    if (!this.ctx || !this.reverbReturn) return;
    const now = this.ctx.currentTime;
    this.reverbReturn.gain.setTargetAtTime(b.ret, now, 0.25);
    this.reverbLpf?.frequency.setTargetAtTime(Math.min(b.lpfHz, this.lastHealthCutoff), now, 0.25);
    this.longReturn?.gain.setTargetAtTime(0.7 * b.longMul, now, 0.25);
  }

  // 端末ローカルの高品位音声を選んでキャッシュする。Chromeは初回getVoices()が空のため
  // voiceschanged で再選定する(リスナは一度だけ登録)。クラウド声は静的制約で除外。
  private bindVoices(): void {
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || typeof synth.getVoices !== 'function') return;
    const pick = (): void => {
      const local = synth.getVoices().filter((v) => v.localService === true);
      const best = pickBestVoice(local);
      if (best) this.announcerVoice = best;
    };
    pick();
    if (!this.voiceListenerBound && typeof synth.addEventListener === 'function') {
      this.voiceListenerBound = true;
      synth.addEventListener('voiceschanged', pick);
    }
  }

  // アナウンサー発話の共通経路。良いローカル声が無ければ読み上げず(ロボット声を避ける)、
  // fallbackJingle 指定時のみ合成ジングルへ退避する。
  private speakAnnounce(
    label: string,
    vol: number,
    opts: {
      cancel?: boolean;
      delayMs?: number;
      emphasize?: boolean;
      fallbackJingle?: boolean;
      prosody?: Prosody; // R53-W2: radioSpeak等、ラベル外の任意プロソディで発話させる
      onEnd?: () => void; // R53-W2: 発話終了(またはスキップ)を通知(radioSpeakの後beep用)
    } = {},
  ): void {
    const volume = Math.max(0, Math.min(1, vol));
    if (volume <= 0) {
      opts.onEnd?.();
      return;
    }
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || !this.announcerVoice) {
      if (opts.fallbackJingle) this.streakJingle(volume);
      opts.onEnd?.();
      return;
    }
    const u = new SpeechSynthesisUtterance(normalizeTts(label, opts.emphasize ?? false));
    u.lang = 'en-US';
    u.voice = this.announcerVoice;
    const { pitch, rate } = opts.prosody ?? prosodyFor(label);
    u.pitch = pitch;
    u.rate = rate;
    u.volume = volume * this.masterVol * this.voVol;
    if (opts.onEnd) {
      const onEnd = opts.onEnd;
      u.onend = () => onEnd();
      u.onerror = () => onEnd();
    }
    if (opts.cancel) synth.cancel();
    if (opts.delayMs) {
      const delay = opts.delayMs;
      // R14: 前の予約を必ず解除してから上書き(360ms以内の連続アンロックで孤児タイマが
      // quiesce後に発火し、メニューでアンロック名を喋る事故を防ぐ)
      if (this.speakTimer) clearTimeout(this.speakTimer);
      this.speakTimer = window.setTimeout(() => synth.speak(u), delay);
    } else {
      synth.speak(u);
    }
  }

  // 音量設定は常に cancel+setValueAtTime(ダッキング等の自動化イベント残留で
  // スライダーが恒久破壊されるのを防ぐ規約)。ensure()前の呼び出しに備え全nullガード
  setVolumes(master: number, sfx: number, ui: number, music?: number, vo?: number): void {
    this.masterVol = master;
    this.sfxVol = sfx;
    this.uiVol = ui;
    // R54: 第4/5引数は省略可(旧3引数呼び出しは music/vo を変更しない=後方互換)
    if (music !== undefined) this.musicVol = Math.max(0, Math.min(1, music));
    if (vo !== undefined) this.voVol = Math.max(0, Math.min(1, vo));
    const now = this.ctx?.currentTime ?? 0;
    const setNow = (node: GainNode | null, v: number): void => {
      if (!node) return;
      node.gain.cancelScheduledValues(now);
      node.gain.setValueAtTime(v, now);
    };
    setNow(this.master, master);
    setNow(this.sfxBus, sfx);
    setNow(this.ownBus, sfx);
    setNow(this.blastBus, sfx);
    setNow(this.uiBus, ui);
    setNow(this.wetMaster, sfx);
    setNow(this.ambBus, 0.5 * sfx);
    // BGM: 停止中(メニュー等)はミュート値を上書きしない(tickBgm再開時にbgmGainNow()適用)
    if (!this.bgmStopped) setNow(this.bgmBus, this.bgmGainNow());
    // R57②: メニューBGMは常時追従(start/stopのon-off自体はmenuBgmFadeが別途持つため
    // ここで値を書き換えても再生中のフェード自動化を壊さない)
    setNow(this.menuBgmVoiceBus, this.menuGainNow());
  }

  // 戦闘中BGMの実効ゲイン。musicVolume 0.8 で統合 -25 LUFS 前後(効果音の後ろに置く)
  private bgmGainNow(): number {
    return 1.15 * this.musicVol;
  }

  // メニューBGMは戦闘と競わないので大きめ
  private menuGainNow(): number {
    return 1.9 * this.musicVol;
  }

  // 発音台帳: 現在鳴っている(+予約済みの)ボイス数。縮退梯子の判定に使う。
  // onendedに依存せず終了予定時刻で数える(コールバック喪失で恒久縮退しない)
  private liveVoices(): number {
    if (!this.ctx) return 0;
    const now = this.ctx.currentTime;
    // 発音のたびに呼ばれるので、配列を作り直さずその場で詰める
    const log = this.voiceLog;
    let n = 0;
    for (let i = 0; i < log.length; i += 1) if (log[i]! > now) log[n++] = log[i]!;
    log.length = n;
    return n;
  }

  // 変奏: v±(r*100)%のジッタ。毎発同一波形の「機械くささ」を消す要
  private jit(v: number, r: number): number {
    return v * (1 + (this.rng() - 0.5) * r);
  }

  // 発音の共通終端: (pan) → bus。sfxBus宛は量子化wetバスへも分岐(残響send)。
  // wet未指定=ステージ既定(自動ウェット)、wet:0=強制ドライ(近接ハンドリング音)
  private routeOut(
    tail: AudioNode,
    t0: number,
    durationS: number,
    opts: { pan?: number; bus?: GainNode; wet?: number; wetLong?: number },
    extras: AudioNode[],
  ): void {
    const ctx = this.ctx!;
    let out: AudioNode = tail;
    // pan=0/未指定はStereoPanner自体を省略(連射時のノード数を確実に削る)
    if (opts.pan !== undefined && opts.pan !== 0) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = opts.pan;
      out = tail.connect(pan);
      extras.push(pan); // onendedで確実に切断
    }
    const bus = opts.bus ?? this.sfxBus!;
    out.connect(bus);
    if (bus === this.sfxBus) {
      const wet = opts.wet ?? this.presetWet;
      if (wet > 0.001 && this.wetLow && this.wetMid && this.wetHigh) {
        out.connect(wet < 0.2 ? this.wetLow : wet < 0.45 ? this.wetMid : this.wetHigh);
      }
      if ((opts.wetLong ?? 0) > 0.001 && this.longSend) out.connect(this.longSend);
    }
    this.voiceLog.push(t0 + durationS + 0.05);
    if (this.voiceLog.length > 600) this.voiceLog.splice(0, 200); // 暴走時の保険
  }

  // エンベロープ: attackS指定時は 0.0001→(linear)peak→(exp)0.001 の3点式。
  // 未指定は従来同様の即時立ち上がり(既存呼び出しと等価)
  private applyEnv(gain: GainNode, peak: number, t0: number, durationS: number, attackS?: number): void {
    if (attackS && attackS > 0) {
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peak, t0 + attackS);
    } else {
      gain.gain.setValueAtTime(peak, t0);
    }
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + durationS);
  }

  // drive指定時のサチュレーション段: preGain(=drive) → WaveShaper(共有カーブ)。
  // カーブデータのみ共有しノードは毎回生成(共有ノードだと同時発音が相互変調する)
  private buildDrive(
    input: AudioNode,
    drive: number,
    curve: 'tanh' | 'asym',
    extras: AudioNode[],
  ): AudioNode {
    const ctx = this.ctx!;
    if (!this.tanhCurve) this.tanhCurve = makeTanhCurveData(3);
    if (!this.asymCurve) this.asymCurve = makeAsymCurveData();
    const pre = ctx.createGain();
    pre.gain.value = drive;
    const shaper = ctx.createWaveShaper();
    shaper.curve = curve === 'asym' ? this.asymCurve : this.tanhCurve;
    shaper.oversample = 'none'; // 規約: CPU優先。折返しは低域中心の用途で実害なし
    input.connect(pre);
    pre.connect(shaper);
    extras.push(pre, shaper); // onendedで確実に切断する(ゾンビノード防止)
    return shaper;
  }

  private noiseBurst(opts: {
    durationS: number;
    filterHz: number;
    filterType: BiquadFilterType;
    gain: number;
    pan?: number;
    delayS?: number;
    bus?: GainNode;
    q?: number;
    attackS?: number;
    filterEndHz?: number; // フィルタ中心のスイープ(whizz等)
    drive?: number;
    curve?: 'tanh' | 'asym';
    playbackJitter?: number; // 再生レートの±ジッタ(短いメカ/クラック層限定)
    wet?: number;
    wetLong?: number;
  }): void {
    if (!this.ctx || !this.noiseBuffer || !this.sfxBus) return;
    const t0 = this.ctx.currentTime + (opts.delayS ?? 0);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    if (opts.playbackJitter) src.playbackRate.value = 1 + (this.rng() - 0.5) * opts.playbackJitter;
    const filter = this.ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.frequency.setValueAtTime(opts.filterHz, t0);
    if (opts.filterEndHz) {
      filter.frequency.exponentialRampToValueAtTime(opts.filterEndHz, t0 + opts.durationS);
    }
    if (opts.q !== undefined) filter.Q.value = opts.q;
    const gain = this.ctx.createGain();
    this.applyEnv(gain, opts.gain, t0, opts.durationS, opts.attackS);
    src.connect(filter);
    const extras: AudioNode[] = [];
    let tail: AudioNode = filter;
    if (opts.drive) tail = this.buildDrive(filter, opts.drive, opts.curve ?? 'tanh', extras);
    tail.connect(gain);
    this.routeOut(gain, t0, opts.durationS, opts, extras);
    // 開始オフセットをランダム化: 同じノイズ波形の繰り返し感を無料で消す
    src.start(t0, this.rng() * 0.9);
    src.stop(t0 + opts.durationS + 0.05);
    if (opts.durationS > 0.5) this.longVoices.add(src);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
        for (const n of extras) n.disconnect();
      } catch {
        /* already disconnected */
      } finally {
        this.longVoices.delete(src);
        src.onended = null; // クロージャ解放
      }
    };
  }

  private tone(opts: {
    freq: number;
    endFreq?: number;
    durationS: number;
    type: OscillatorType;
    gain: number;
    pan?: number;
    delayS?: number;
    bus?: GainNode;
    attackS?: number;
    detuneCents?: number;
    drive?: number;
    curve?: 'tanh' | 'asym';
    wet?: number;
    wetLong?: number;
  }): void {
    if (!this.ctx || !this.sfxBus) return;
    const t0 = this.ctx.currentTime + (opts.delayS ?? 0);
    const osc = this.ctx.createOscillator();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(opts.freq, t0);
    if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(opts.endFreq, t0 + opts.durationS);
    if (opts.detuneCents) osc.detune.value = opts.detuneCents;
    const gain = this.ctx.createGain();
    this.applyEnv(gain, opts.gain, t0, opts.durationS, opts.attackS);
    const extras: AudioNode[] = [];
    let tail: AudioNode = osc;
    if (opts.drive) tail = this.buildDrive(osc, opts.drive, opts.curve ?? 'tanh', extras);
    tail.connect(gain);
    this.routeOut(gain, t0, opts.durationS, opts, extras);
    osc.start(t0);
    osc.stop(t0 + opts.durationS + 0.05);
    if (opts.durationS > 0.5) this.longVoices.add(osc);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
        for (const n of extras) n.disconnect();
      } catch {
        /* already disconnected */
      } finally {
        this.longVoices.delete(osc);
        osc.onended = null;
      }
    };
  }

  // サイドチェイン風ダッキング: 発砲/爆発の瞬間だけBGMを沈め、SFXの抜けを作る。
  // 自動化はduckBus専用(音量設定と構造的に直交)。復帰目標は低HP時のみ下がる。
  // releaseS: 回復時定数。既定0.15=通常応答。kokuraiWorldBreathe等は0.90で超長残響。
  private duck(db: number, holdS = 0.04, releaseS = 0.15): void {
    if (!this.ctx || !this.duckBus) return;
    const g = this.duckBus.gain;
    const now = this.ctx.currentTime;
    const cur = Math.min(g.value, 1);
    g.cancelScheduledValues(now);
    g.setValueAtTime(cur, now);
    g.linearRampToValueAtTime(dbToGain(db), now + 0.012);
    g.setTargetAtTime(this.duckRecoverTarget, now + 0.012 + holdS, releaseS);
  }

  // 武器クラスごとの発砲音(SHOT_PROFILESデータ駆動の4層+毎発変奏)。
  // 連射時は奇数発でoptional層を間引き、ノード予算を守る
  shot(profile: SoundProfile = 'ar', opts: { weapon?: WeaponSound; ammoLeft?: number } = {}): void {
    const spec = SHOT_PROFILES[profile];
    const now = this.ctx?.currentTime ?? 0;
    const gap = now - this.lastShotS;
    const rapid = gap < 0.08;
    this.lastShotS = now;
    this.shotParity = !this.shotParity;
    const w = opts.weapon;
    // 弾倉の最後の2割は機構の音を立てて、残りが少ないことを耳で分からせる
    const lowAmmo = w !== undefined && opts.ammoLeft !== undefined && opts.ammoLeft <= w.magSize * 0.2;
    if (w?.special === 'minigun' && this.baked?.minigunShot()) {
      this.duck(spec.duckDb, spec.duckHoldS);
      return;
    }
    if (!this.baked?.ownShot(w?.cls ?? gunClassFor(profile), { rapid: gap < 0.22, lowAmmo, pump: w?.pump })) {
      const layers = planShot(spec, rapid, this.shotParity, this.liveVoices());
      for (const l of layers) this.playShotLayer(l);
    }
    this.duck(spec.duckDb, spec.duckHoldS);
  }

  // 1層の再生: 仕様値に±ジッタを乗せ「毎発同じ音」を消す。
  // メカ/クラックの超短層のみplaybackJitterで質感も揺らす
  private playShotLayer(l: ShotLayerSpec): void {
    const delay = (l.delayS ?? 0) + this.rng() * 0.003;
    const drive = l.drive !== undefined ? this.jit(l.drive, 0.25) : undefined;
    if (l.kind === 'body-tone' || l.kind === 'sub') {
      this.tone({
        freq: this.jit(l.freq ?? 100, 0.12),
        endFreq: l.endFreq,
        durationS: this.jit(l.durationS, 0.07),
        type: l.oscType ?? 'triangle',
        gain: this.jit(l.gain, 0.1),
        delayS: delay,
        attackS: l.attackS,
        drive,
        curve: l.curve,
        detuneCents: l.detuneRangeCents ? (this.rng() * 2 - 1) * l.detuneRangeCents : undefined,
        wet: l.wet,
        wetLong: l.wetLong,
      });
    } else {
      this.noiseBurst({
        durationS: this.jit(l.durationS, 0.07),
        filterHz: this.jit(l.filterHz ?? 1500, 0.12),
        filterType: l.filterType ?? 'lowpass',
        q: l.q !== undefined ? this.jit(l.q, 0.2) : undefined,
        gain: this.jit(l.gain, 0.1),
        delayS: delay,
        attackS: l.attackS,
        drive,
        curve: l.curve,
        playbackJitter: l.durationS < 0.05 ? 0.15 : undefined,
        wet: l.wet,
        wetLong: l.wetLong,
      });
    }
  }

  // サプレッサー装着時: くぐもった4層ミニチュア(残響へもほぼ送らない=隠密)
  shotSuppressed(profile: SoundProfile = 'smg'): void {
    const now = this.ctx?.currentTime ?? 0;
    const rapid = now - this.lastShotS < 0.22;
    this.lastShotS = now;
    if (this.baked?.suppressedShot(gunClassFor(profile), rapid)) {
      this.duck(-3, 0.02);
      return;
    }
    this.noiseBurst({ durationS: 0.02, filterHz: 3600, filterType: 'bandpass', q: 8, gain: 0.22, attackS: 0.001, wet: 0.06 });
    this.noiseBurst({ durationS: 0.06, filterHz: 750, filterType: 'lowpass', gain: 0.3, wet: 0.06 });
    this.tone({ freq: 100, endFreq: 45, durationS: 0.06, type: 'sine', gain: 0.26, wet: 0.06 });
    this.duck(-3, 0.02);
  }

  // 距離と方向を持つ他者の発砲音。統一距離モデル: 緩い減衰(床0.15=索敵キュー保持)
  // +空気吸収LPF+音速到達遅延+距離連動の残響比+壁遮蔽のこもり
  enemyShot(
    pan: number,
    distance: number,
    occluded = false,
    behind = false,
    weapon: { profile?: SoundProfile; suppressed?: boolean; uid?: number; ally?: boolean } = {},
  ): void {
    const cls = gunClassFor(weapon.profile ?? 'ar');
    if (this.baked?.enemyShot(pan, distance, occluded, behind, cls, weapon.suppressed ?? false, weapon.uid ?? 0, weapon.ally ?? false)) return;
    const p = enemyShotParams(distance, occluded);
    // R54: 後方減衰(enemyFootstepと同じ規約)。占有帯域ごと絞る
    if (behind) {
      p.att *= BEHIND_GAIN_MUL;
      p.airLpHz *= BEHIND_LP_MUL;
    }
    const wet = Math.min(0.85, Math.max(this.presetWet * 0.5, this.presetWet * p.wetMul));
    // 最近接数体はフル3層、混雑時はボディ+トーンの2層へ縮退
    const full = this.liveVoices() < 250;
    if (full) {
      this.noiseBurst({
        durationS: 0.02,
        filterHz: Math.min(1500, p.airLpHz),
        filterType: 'bandpass',
        q: 8,
        gain: 0.5 * p.att,
        pan,
        delayS: p.arrivalDelayS,
        attackS: 0.001,
        wet,
      });
    }
    this.noiseBurst({
      durationS: 0.12,
      filterHz: p.airLpHz,
      filterType: 'lowpass',
      gain: 0.45 * p.att,
      pan,
      delayS: p.arrivalDelayS,
      drive: 5,
      wet,
    });
    this.tone({
      freq: 110,
      endFreq: 50,
      durationS: 0.1,
      type: 'triangle',
      gain: 0.32 * p.att,
      pan,
      delayS: p.arrivalDelayS,
      detuneCents: (this.rng() * 2 - 1) * 40,
      wet,
    });
  }

  // 弾のwhizz: 頭部至近を通過した弾のドップラー風下降スイープ(0.07sスロットル)
  bulletWhizz(pan: number, closeness: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastWhizzS < 0.07 || this.liveVoices() > 240) return;
    this.lastWhizzS = now;
    const c = Math.max(0, Math.min(1, closeness));
    if (this.baked?.whizz(pan, c)) return;
    this.noiseBurst({
      durationS: 0.11,
      filterHz: 5200,
      filterEndHz: 1400,
      filterType: 'bandpass',
      q: 2.5,
      gain: 0.1 + 0.16 * c,
      pan,
      attackS: 0.004,
      wet: 0,
    });
    this.tone({
      freq: 900,
      endFreq: 280,
      durationS: 0.08,
      type: 'sine',
      gain: 0.05 * c,
      pan,
      detuneCents: (this.rng() * 2 - 1) * 60,
      wet: 0,
    });
  }

  // BF5式弾クラック: 敵弾がプレイヤー至近(~1.5m)を通過した時のクラック/スナップ音。
  // bulletWhizz(ドップラー「ヒューン」)と役割を分け、こちらは超音速衝撃波の「バンッ/スナップ」を担当。
  // L1: 鋭い高域トランジェント(2-6kHz bandpass, ~15ms) — closeness高→帯域を絞りピーキーに。
  // L2: 低域プレッシャーバースト(~80-120Hz lowpass, ~12ms) — 弾道衝撃波の空気圧縮。
  // スロットル0.05s + ボイス予算ガード。wet:0(至近音=残響なし)。
  bulletCrack(pan: number, closeness01: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastBulletCrackS < 0.05 || this.liveVoices() > 240) return;
    this.lastBulletCrackS = now;
    const c = Math.max(0, Math.min(1, closeness01));
    if (this.baked?.crack(pan, c)) return;
    // L1: 高域クラック/スナップ(closeness高→中心Hzを上げ帯域を絞って鋭さを増す)
    this.noiseBurst({
      durationS: 0.015,
      filterHz: 2000 + c * 4000,
      filterType: 'bandpass',
      q: 3 + c * 4,
      gain: 0.25 + c * 0.40,
      pan,
      attackS: 0.0008,
      wet: 0,
    });
    // L2: 低域プレッシャー(超短・控えめ)
    this.noiseBurst({
      durationS: 0.012,
      filterHz: 80 + c * 40,
      filterType: 'lowpass',
      gain: 0.08 + c * 0.12,
      pan,
      attackS: 0.001,
      wet: 0,
    });
  }

  // 制圧射撃(近弾連続時)の圧迫音: こもった風圧(lowpassノイズのうねり)。短く控えめ。
  // スロットル0.15s + ボイス予算ガード。wet:0(体感音=残響なし)。
  suppressionWhoosh(intensity01: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastSuppressionS < 0.15 || this.liveVoices() > 230) return;
    this.lastSuppressionS = now;
    const i = Math.max(0, Math.min(1, intensity01));
    // こもった低域ノイズのうねり(圧力の風感)
    this.noiseBurst({
      durationS: 0.28 + i * 0.12,
      filterHz: 180 + i * 140,
      filterType: 'lowpass',
      gain: 0.11 + i * 0.09,
      attackS: 0.025,
      wet: 0,
    });
    // 低域トーンの圧力感(衝撃波の輪郭)
    this.tone({
      freq: 70 + i * 30,
      endFreq: 55,
      durationS: 0.22 + i * 0.08,
      type: 'sine',
      gain: 0.05 + i * 0.06,
      wet: 0,
    });
  }

  // 敵が跳んで着地した音
  enemyLand(pan: number, distance: number, occluded = false): void {
    this.baked?.enemyLand(pan, distance, this.surface.floor, occluded);
  }

  // 敵の体の状態から、鳴らす動きを拾う(毎ティック呼んでよい)
  botCue(uid: number, motion: BotCueMotion): BotCue | null {
    return this.botCues.next(uid, motion);
  }

  enemyMove(cue: BotCue, pan: number, distance: number, profile: SoundProfile = 'ar', occluded = false): void {
    const family = profile === 'smg' ? 'smg' : profile === 'pistol' ? 'pistol' : 'rifle';
    this.baked?.enemyMove(cue, pan, distance, this.surface.floor, occluded, family);
  }

  // 倒した相手が床に崩れる音。機械(浮遊機・砲台・戦車)は崩れない
  bodyFall(pan: number, distance: number, kind = ''): void {
    if (kind === 'drone' || kind === 'turret' || kind === 'tank') return;
    this.baked?.bodyFall(pan, distance, this.surface.floor, kind === 'giant');
  }

  // 弾が人に当たった湿った音(命中の手応え音とは別に、当たった場所で鳴らす)
  fleshImpact(pan: number, distance: number): void {
    this.baked?.flesh(pan, distance);
  }

  // 着弾の材質音(0.03sスロットル=ショットガン10ペレット対策)。45m超は省略
  setSurfaceMaterial(set: SurfaceSet): void {
    this.surface = set;
    const keep = new Set([...footGroups(set.floor), ...footGroups(set.wall)]);
    this.bank.release('foot/', keep);
    this.bank.request([...footGroups(set.floor)], true);
  }

  impactSurface(mat: ImpactMaterial, pan: number, distance: number, mine = true): void {
    const now = this.ctx?.currentTime ?? 0;
    const who = mine ? 0 : 1;
    // 自分の弾と周りの弾を別に数え、撃ち込まれている最中も自分の着弾を鳴らす
    if (distance > (mine ? 45 : 16) || now - this.lastImpactS[who]! < (mine ? 0.03 : 0.07) || this.liveVoices() > 220) return;
    this.lastImpactS[who] = now;
    const att = 1 / (1 + distance * 0.09);
    if (this.baked?.impact(mat, pan, distance, mine ? 0 : -3)) return;
    switch (mat) {
      case 'glass':
      case 'metal':
        // 非整数倍の2音リング=金属の共鳴
        this.tone({ freq: this.jit(1250, 0.1), durationS: 0.09, type: 'sine', gain: 0.14 * att, pan, attackS: 0.001 });
        this.tone({ freq: this.jit(1870, 0.1), durationS: 0.07, type: 'sine', gain: 0.1 * att, pan, delayS: 0.004 });
        this.noiseBurst({ durationS: 0.012, filterHz: 3000, filterType: 'highpass', gain: 0.12 * att, pan, attackS: 0.001 });
        break;
      case 'sand':
      case 'dirt':
        this.noiseBurst({ durationS: this.jit(0.05, 0.1), filterHz: this.jit(700, 0.1), filterType: 'lowpass', gain: 0.2 * att, pan });
        break;
      case 'snow':
        this.noiseBurst({ durationS: 0.06, filterHz: this.jit(1200, 0.1), filterType: 'bandpass', q: 0.8, gain: 0.16 * att, pan });
        break;
      case 'grass':
      case 'wood':
        this.tone({ freq: this.jit(480, 0.1), endFreq: 220, durationS: 0.04, type: 'triangle', gain: 0.13 * att, pan });
        this.noiseBurst({ durationS: 0.03, filterHz: 1600, filterType: 'bandpass', gain: 0.1 * att, pan });
        break;
      case 'concrete':
        this.noiseBurst({ durationS: this.jit(0.03, 0.15), filterHz: this.jit(2200, 0.12), filterType: 'bandpass', q: 2, gain: 0.16 * att, pan, attackS: 0.001 });
        this.tone({ freq: 320, endFreq: 180, durationS: 0.035, type: 'triangle', gain: 0.1 * att, pan });
        break;
      default: {
        const _exhaustive: never = mat;
        return _exhaustive;
      }
    }
  }

  // ヒット確認: BO2スタイルの乾いた"tic"。
  // square の倍音成分が銃声ボディ帯域(≤1.9kHz)を抜けてuiBusコンプ後も残る。
  // 1200→400Hz の急降下がホチキス由来の「押しつぶし」トランジェント感を作る(~60ms)。
  hit(pitch = 1): void {
    if (this.baked?.feedback('hit', -10.5, pitch)) return;
    this.tone({
      freq: 1200 * pitch,
      endFreq: 400 * pitch,
      durationS: 0.060,
      type: 'square',
      gain: 0.28,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    // 4.8kHz エアクリック(uiBus・ドライ): 戦場騒音を切り裂くトランジェントの芯
    this.noiseBurst({
      durationS: 0.008,
      filterHz: 4800,
      filterType: 'bandpass',
      q: 8,
      gain: 0.22,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // ヘッドショット: 高い"ping"(1800Hz開始)+ 倍音リング + 低い確認thump。
  // 拡張: 9000Hz q14 g0.40 超高域ティック追加+既存2本ゲインup
  headshot(): void {
    if (this.baked?.feedback('head', -7)) return;
    this.tone({ freq: 1800, endFreq: 900, durationS: 0.07, type: 'sine', gain: 0.65, attackS: 0.001, bus: this.uiBus ?? undefined }); // gain up 0.55→0.65
    this.tone({ freq: 2700, durationS: 0.05, type: 'sine', gain: 0.40, delayS: 0.022, bus: this.uiBus ?? undefined }); // gain up 0.30→0.40
    this.noiseBurst({ durationS: 0.008, filterHz: 6500, filterType: 'highpass', gain: 0.28, attackS: 0.001, bus: this.uiBus ?? undefined });
    this.tone({ freq: 240, endFreq: 120, durationS: 0.06, type: 'sine', gain: 0.35, delayS: 0.01, bus: this.uiBus ?? undefined });
    // 追加: 9000Hz q14 g0.40 超高域ティック
    this.noiseBurst({ durationS: 0.007, filterHz: 9000, filterType: 'bandpass', q: 14, gain: 0.40, attackS: 0.001, bus: this.uiBus ?? undefined });
  }

  // キル確認: BO2スタイル — 低いトーン(~220Hzベル) + 上昇スイープ(~80ms)。
  // 拡張: ベル0.13s + 330→520Hz triangle温かみ + 4500Hzエアクリック
  kill(pitch = 1): void {
    if (this.baked?.feedback('kill', -8, pitch)) return;
    // 低いベル(220Hz降下 0.13s): 「重い確定」の骨格
    this.tone({
      freq: 220 * pitch,
      endFreq: 110 * pitch,
      durationS: 0.13,
      type: 'sine',
      gain: 0.44,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    // 上昇スイープ(440→1320Hz, 80ms, delay25ms): 「確定リフト」
    this.tone({
      freq: 440 * pitch,
      endFreq: 1320 * pitch,
      durationS: 0.08,
      type: 'sine',
      gain: 0.30,
      delayS: 0.025,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    // 追加: 330→520Hz triangle 温かみ
    this.tone({
      freq: 330 * pitch,
      endFreq: 520 * pitch,
      durationS: 0.09,
      type: 'triangle',
      gain: 0.22,
      delayS: 0.01,
      bus: this.uiBus ?? undefined,
    });
    // 4500Hz エアクリック(5500→4500Hz に変更)
    this.noiseBurst({ durationS: 0.012, filterHz: 4500, filterType: 'highpass', gain: 0.12, delayS: 0.04, attackS: 0.001, bus: this.uiBus ?? undefined });
  }

  // 撃たれた瞬間だけ自分の銃と世界を遠のかせ、撃ち合いの最中でも着弾の向きを聞こえるようにする。
  // 耳鳴りと同じ口を使うので、耳鳴りの間は触らない
  private flinch(depthDb: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (!this.tinnitusDuck || this.sunk || now < this.tinnitusUntilS + 1.5) return;
    const g = this.tinnitusDuck.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(Math.pow(10, -depthDb / 20), now, 0.005);
    g.setTargetAtTime(1, now + 0.085, 0.045);
  }

  // プレイヤー被弾感: pan(-1~+1)×heaviness(0~1)で左右+重さを表現
  // lowpass 220+h×280Hz g0.18h + 750Hz bandpass g0.12h delay0.012s
  playerBodyHit(pan: number, heaviness: number): void {
    const weight = Math.max(0, Math.min(1, heaviness));
    this.flinch(5 + 3 * weight);
    if (this.baked?.feedback('body', -8 + weight * 4, 1.1 - weight * 0.2, Math.max(-1, Math.min(1, pan)) * 0.8)) return;
    const h = Math.max(0, Math.min(1, heaviness));
    const p = Math.max(-1, Math.min(1, pan));
    const lpFreq = 220 + h * 280;
    // 低域ドスッ
    this.noiseBurst({ durationS: 0.08, filterHz: lpFreq, filterType: 'lowpass', gain: 0.18 * h, pan: p, attackS: 0.002 });
    // 750Hz bandpass 肉着弾感
    this.noiseBurst({ durationS: 0.06, filterHz: 750, filterType: 'bandpass', q: 3, gain: 0.12 * h, pan: p, delayS: 0.012, attackS: 0.001 });
  }

  // Valorant式連続キルピッチラダー: tier(0-4)で半音ずつ(2^(tier/12))ピッチが上昇。
  // tier>=5はエースの和音ファンファーレ(aceChord)へフォールバック。kill()後方互換。
  killPitchTier(tier: number): void {
    const t = Math.max(0, Math.min(5, Math.floor(tier)));
    if (t >= 5) {
      this.baked?.feedback('kill', -8, Math.pow(2, 5 / 12));
      this.aceChord();
      return;
    }
    // 半音等比スケール: tier0→1.000, 1→1.059, 2→1.122, 3→1.189, 4→1.260
    this.kill(Math.pow(2, t / 12));
  }

  // エース(5キル連続)のC5-E5-G5-C6 上昇アルペジオファンファーレ
  private aceChord(): void {
    const freqs = [523, 659, 784, 1047]; // C5-E5-G5-C6
    for (let i = 0; i < freqs.length; i += 1) {
      this.tone({
        freq: freqs[i]!,
        durationS: 0.20 - i * 0.02,
        type: 'sine',
        gain: 0.38 - i * 0.05,
        delayS: i * 0.055,
        attackS: 0.001,
        bus: this.uiBus ?? undefined,
      });
    }
    // 低音サポート C3→E3(確定感の骨格)
    this.tone({
      freq: 130.81,
      endFreq: 164.81,
      durationS: 0.35,
      type: 'sine',
      gain: 0.30,
      attackS: 0.002,
      bus: this.uiBus ?? undefined,
    });
  }

  // 連続キルのアナウンサー音声。音声ファイルを持たずSpeechSynthesisで読み上げる。
  // 非対応・無音設定時は合成トーンのジングルにフォールバックする。volは0..1の設定値。
  announceStreak(label: string, vol: number): void {
    if (!this.speechVoice) {
      this.radioCue(label, 'rei', vol);
      return;
    }
    // 良い声があれば人間ライクに読み上げ、無ければ上昇ジングルへ退避する。
    // R54: プロソディはアナウンサー'rei'へ統一(ラベル毎のばらつきを排し司令部の声にする)
    this.speakAnnounce(label, vol, {
      cancel: true,
      emphasize: true,
      fallbackJingle: true,
      prosody: radioProsodyFor('rei'),
    });
  }

  // アナウンサー音声が使えない時の上昇ジングル(長三度の3音チェーン)
  private streakJingle(vol: number): void {
    const freqs = [1000, 1250, 1562];
    for (let i = 0; i < freqs.length; i += 1) {
      this.tone({
        freq: freqs[i]!,
        durationS: 0.1,
        type: 'sine',
        gain: 0.18 * vol,
        delayS: i * 0.08,
        bus: this.uiBus ?? undefined,
      });
    }
  }

  // 5/10/15/20/25キルストリーク到達時の短いスティンガー和音。
  // level 1→5 で段階的に豪華になる(音数・持続・装飾が増える)。
  // 既存 announceStreak(TTS) と非衝突(uiBus経由・cancel呼ばず)。
  streakStinger(level: number): void {
    const lv = Math.max(1, Math.min(5, Math.floor(level)));
    if (this.baked?.sting('streak', -13 + lv, { rate: 1 + (lv - 1) * 0.06, delayS: 0.12 })) {
      if (lv >= 3) this.heavy([['crash', 0.06 + lv * 0.02, 0.14]], 0);
      return;
    }
    const vol = 0.22 + lv * 0.04;
    // A5-C#6-E6-A6 の上昇アルペジオ(段階的に音数を増やす)
    const seqs: number[][] = [
      [880, 1109],                    // lv1: 2音
      [880, 1109, 1319],              // lv2: 3音
      [880, 1109, 1319, 1760],        // lv3: 4音(A6でオクターブ到達)
      [659, 880, 1109, 1319, 1760],   // lv4: 5音(E5 先頭追加)
      [659, 880, 1109, 1319, 1760],   // lv5: 同音列 + ファンファーレ装飾
    ];
    const seq = seqs[lv - 1]!;
    const durPerNote = 0.07 + lv * 0.014;
    for (let i = 0; i < seq.length; i += 1) {
      this.tone({
        freq: seq[i]!,
        durationS: durPerNote,
        type: 'sine',
        gain: vol * (1 - i * 0.08),
        delayS: i * 0.048,
        attackS: 0.001,
        bus: this.uiBus ?? undefined,
      });
    }
    // lv3+: 低音の支えで厚み(A2→E3)
    if (lv >= 3) {
      this.tone({
        freq: 220,
        endFreq: 330,
        durationS: 0.20 + lv * 0.04,
        type: 'sine',
        gain: 0.16 + lv * 0.02,
        attackS: 0.003,
        bus: this.uiBus ?? undefined,
      });
    }
    // lv5: ノイズシマー + 低音リリース(フルファンファーレ)
    if (lv >= 5) {
      this.noiseBurst({
        durationS: 0.30,
        filterHz: 6500,
        filterType: 'highpass',
        gain: 0.13,
        attackS: 0.012,
        bus: this.uiBus ?? undefined,
      });
      this.tone({
        freq: 110,
        endFreq: 138.59,
        durationS: 0.50,
        type: 'sine',
        gain: 0.28,
        delayS: 0.12,
        bus: this.uiBus ?? undefined,
      });
    }
  }

  // ── 動的BGM ──
  setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!enabled) {
      this.stopBgm();
      this.menuBgmStop(); // R57②: メニューBGMもOFF時は確実に鳴らさない
    }
  }

  // ステージ/ムード別のBGMプロファイルへ切替(試合開始時に main から配線)。
  // 同一キーは早期return。再生中に変わった場合のみ stopBgm() で拍/鳴り残しを畳み、
  // 次の tickBgm で新プロファイルのイントロから立ち上げ直す(launch時は通常bgmStopped=true)。
  // motifWeight01(省略時0)は「帝王の指紋」♭II動機の重み(barFor参照)。0=既存と同一。
  setMusicProfile(key: BgmProfileKey, motifWeight01 = 0): void {
    this.bgmMotifWeight = Math.max(0, Math.min(1, motifWeight01));
    if (key === this.profileKey) return;
    this.profileKey = key;
    this.profile = BGM_PROFILES[key];
    if (!this.bgmStopped) this.stopBgm();
  }

  // ── R54 音響2: 排他BGMステム(設置/狂乱/物語動機/ボス決闘) ──────────────
  // 内容(拍スケジュール)は tickBgm が bgmStemPlaying を見て差し込む(帝王レイヤと同形)。
  // 出力は bgmComp 手前の専用Gainで、0.8秒のクロスフェードで出入りする。
  // null 指定はフェードアウト完了まで内容を鳴らし切ってから畳む(ブツ切り防止)。
  setBgmStem(id: BgmStemId | null, intensity01 = 1): void {
    this.bgmStemIntensity = Math.max(0, Math.min(1, intensity01));
    if (!this.ctx || !this.bgmBus) {
      // ensure()前: 状態だけ持ち、ノードはtickBgm経路の初回ensureStemGain()で作る
      this.bgmStemPlaying = id;
      this.bgmStemFadeOutUntil = 0;
      return;
    }
    const g = this.ensureStemGain().gain;
    const now = this.ctx.currentTime;
    if (id) {
      this.bgmStemPlaying = id;
      this.bgmStemFadeOutUntil = 0;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(stemTargetGain(this.bgmStemIntensity), now + 0.8);
    } else if (this.bgmStemPlaying) {
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(0.0001, now + 0.8);
      this.bgmStemFadeOutUntil = now + 0.85;
    }
  }

  private ensureStemGain(): GainNode {
    if (this.bgmStemGainNode) return this.bgmStemGainNode;
    const g = this.ctx!.createGain();
    g.gain.value = 0.0001;
    g.connect(this.bgmBus!); // bgmBus→bgmComp→duckBus: ステムもBGMのグルーとダックに従う
    this.bgmStemGainNode = g;
    return g;
  }

  // ステム音色。bus≠sfxBusのためrouteOutのwet送りは掛からない(ドライなBGM内声)
  private stemVoice(
    id: BgmStemId,
    beatInBar: number,
    chord: readonly number[],
    delayS: number,
    beatDur: number,
    wide: number,
    p: BgmProfile,
  ): void {
    const bus = this.bgmStemGainNode ?? this.ensureStemGain();
    const dense = this.bgmStemIntensity > 0.6;
    switch (id) {
      case 'snd-planted': // 起爆タイマーの緊迫チック(毎拍)+小節頭の沈む脈動
        this.noiseBurst({ durationS: 0.012, filterHz: 5200, filterType: 'bandpass', q: 9, gain: 0.11, delayS, attackS: 0.0005, pan: wide, bus });
        if (dense) this.noiseBurst({ durationS: 0.01, filterHz: 6400, filterType: 'bandpass', q: 9, gain: 0.07, delayS: delayS + beatDur / 2, attackS: 0.0005, pan: -wide, bus });
        if (beatInBar === 0) this.tone({ freq: bgmNoteHz(chord[0]!, 0, p.rootHz), endFreq: bgmNoteHz(chord[0]!, 0, p.rootHz) * 0.94, durationS: beatDur * 1.4, type: 'sine', gain: 0.06, drive: 4, curve: 'asym', delayS, bus });
        break;
      case 'zombie-madness': // 三全音の不協刺し(2・4拍)+小節頭の唸り落ち
        if (beatInBar === 1 || beatInBar === 3) this.tone({ freq: bgmNoteHz(chord[0]! + 6, 1, p.rootHz), durationS: beatDur * 0.5, type: 'sawtooth', gain: 0.035, drive: 5, curve: 'tanh', detuneCents: 12, delayS, pan: wide, bus });
        if (beatInBar === 0) this.tone({ freq: bgmNoteHz(chord[0]!, 0, p.rootHz) * 0.5, endFreq: bgmNoteHz(chord[0]!, 0, p.rootHz) * 0.47, durationS: beatDur * 1.8, type: 'sawtooth', gain: 0.045, drive: 7, curve: 'asym', delayS, bus });
        break;
      case 'story-motif': // 帝王の指紋: ♭II(半音13)→根音オクターブ(12)の解決動機
        if (beatInBar === 0) this.tone({ freq: bgmNoteHz(13, 1, p.rootHz), durationS: beatDur * 1.4, type: 'triangle', gain: 0.05, attackS: 0.02, detuneCents: 5, pan: wide * 0.6, bus });
        if (beatInBar === 2) this.tone({ freq: bgmNoteHz(12, 1, p.rootHz), durationS: beatDur * 1.2, type: 'triangle', gain: 0.042, attackS: 0.02, detuneCents: -5, pan: -wide * 0.6, bus });
        break;
      case 'boss-duel': // 太鼓の二連打(1・3拍)+小節頭の完全五度ホーン
        if (beatInBar === 0 || beatInBar === 2) {
          this.tone({ freq: 96, endFreq: 40, durationS: 0.12, type: 'sine', gain: 0.1, drive: 8, curve: 'tanh', delayS, bus });
          if (dense) this.tone({ freq: 88, endFreq: 38, durationS: 0.1, type: 'sine', gain: 0.07, drive: 8, curve: 'tanh', delayS: delayS + beatDur * 0.25, bus });
        }
        if (beatInBar === 0) this.tone({ freq: bgmNoteHz(chord[0]! + 7, 1, p.rootHz), durationS: beatDur * 2.2, type: 'sawtooth', gain: 0.03, attackS: 0.08, drive: 3, curve: 'tanh', detuneCents: 8, bus });
        break;
      default: {
        const _exhaustive: never = id;
        return _exhaustive;
      }
    }
  }

  // R53 帝王BGM転調(M3配線: 帝王状態の遷移時に呼ぶ。既に同状態なら冪等)。
  // kokuraitei: ステージプロファイルを退避して 'emperor-kokurai' へ転調(世界が変わる)。
  // dark/raitei: プロファイルは維持し、tickBgm が1レイヤずつ控えめに差し込む。
  // null: kokuraitei転調を復帰(通常は永続だが、試合終了/dispose 側の掃除用)。
  setEmperorBgm(state: 'dark' | 'raitei' | 'kokuraitei' | null): void {
    if (state === this.emperorBgmState) return;
    const prev = this.emperorBgmState;
    this.emperorBgmState = state;
    if (state) this.prepareEmperor();
    if (state === 'kokuraitei') {
      if (this.profileKey !== 'emperor-kokurai') this.emperorPrevProfileKey = this.profileKey;
      this.setMusicProfile('emperor-kokurai', this.bgmMotifWeight);
    } else if (prev === 'kokuraitei') {
      if (this.emperorPrevProfileKey) this.setMusicProfile(this.emperorPrevProfileKey, this.bgmMotifWeight);
      this.emperorPrevProfileKey = null;
    }
  }

  setCombatHeat(v: number): void {
    this.combatHeat = Math.max(0, Math.min(1, v));
    // アンビエンスは交戦中に自動で沈む(エンジン側に差分ガードあり)
    this.ambience?.setHeat(this.combatHeat);
    this.air?.setHeat(this.combatHeat);
  }

  // 試合終了/離脱時に拍カウンタをリセット(再開時のノード洪水を防ぐ)。冪等
  stopBgm(): void {
    if (this.bgmStopped) return;
    this.bgmStopped = true;
    this.nextBeatTime = 0;
    this.beatIndex = 0;
    this.prevHeat = 0; // ライザーのエッジ検出をリセット(再開直後の誤発火防止)
    this.lastRiserS = 0;
    if (this.ctx && this.bgmBus && this.duckBus) {
      const now = this.ctx.currentTime;
      // パッドの鳴り残りを畳み、ダッキング残留もリセット
      this.bgmBus.gain.setTargetAtTime(0.0001, now, 0.05);
      this.duckBus.gain.cancelScheduledValues(now);
      this.duckBus.gain.setValueAtTime(1, now);
    }
  }

  // 描画フレームごとに呼ぶ look-ahead スケジューラ(BGM v2)。
  // Dm–B♭–F–C進行の上に pad/bass/perc/hat/arp が combat-heat で積み上がる
  tickBgm(): void {
    if (!this.ctx || !this.bgmBus || !this.musicEnabled) return;
    const now = this.ctx.currentTime;
    if (this.bgmStopped) {
      // 再開: ミュートを解く
      this.bgmStopped = false;
      this.prevHeat = this.combatHeat; // 再開直後の立ち上がりをライザー誤発火にしない
      this.bgmBus.gain.cancelScheduledValues(now);
      this.bgmBus.gain.setTargetAtTime(this.bgmGainNow(), now, 0.05);
    }
    // 初回/取り残し時は現在時刻へ寄せ直す(過去拍の取り戻しによるノード洪水を防ぐ)
    if (this.nextBeatTime === 0 || this.nextBeatTime < now) this.nextBeatTime = now + 0.1;
    const p = this.profile;
    // R53: 黒雷帝中はheat床0.6 — 帝の音楽は静まらない(探索中でも嵐が鳴り続ける)
    const heat =
      this.emperorBgmState === 'kokuraitei' ? Math.max(this.combatHeat, 0.6) : this.combatHeat;
    const bpm = p.bpmBase + heat * p.bpmRange;
    const beatDur = 60 / bpm;
    const g = layerGains(heat);
    const sparse = p.sparse === true;
    // 歪みリードの実効ゲインは profile.leadStartHeat から立ち上がる(g.lead は全体指標)。
    // これで zombie/night-neon は早く、day/overcast は交戦ピークでのみリードが尖る。
    const leadGain =
      p.leadDrive > 0 ? Math.max(0, Math.min(1, (heat - p.leadStartHeat) / 0.25)) : 0;
    // ライザー: 戦況/ラウンドの高揚(heat上昇エッジ)を beatループの外=tickレベルで一度検出。
    // ほとんどのフレームは0拍しか予約しないため、拍ループ内でエッジを見ると取りこぼす。
    if (p.riserEnabled && heat - this.prevHeat > 0.22) this.fireRiser();
    let made = 0;
    while (this.nextBeatTime < now + 0.2 && made < 8) {
      const delay = this.nextBeatTime - now;
      const beatInBar = this.beatIndex % 4;
      const bar = Math.floor(this.beatIndex / 4) % p.progression.length;
      const chord = barFor(bar, this.bgmMotifWeight, p.progression);
      // ステレオ幅: hats/arp/lead を拍パリティで ±0.3 に振る。キック/ベース/sub基音はセンター。
      const wide = this.beatIndex % 2 === 0 ? -0.3 : 0.3;
      // A4-F17: ゾンビBGMは heat<halfTimeKickBelowHeat でも 1拍目(beatInBar===0)のみ
      const halfTimeKick = p.halfTimeKickBelowHeat !== undefined && heat < p.halfTimeKickBelowHeat;
      const kick = g.perc > 0.01 && (!sparse || beatInBar === 0) && (!halfTimeKick || beatInBar === 0);
      if (this.baked && this.bank.has('drum/kick') && this.bank.has('drum/snare') && this.bank.has('drum/hat')) {
        battleBeat(this.drumTo(this.bgmBus), delay, beatDur, this.beatIndex, Math.floor(this.beatIndex / 4), heat, {
          sparse, kick, perc: g.perc, hat: g.hat, urgency: this.urgency, emperor: this.emperorBgmState,
        });
      } else {
        // 打楽器が焼けるまでの合成の打点(全拍のキック、2・4拍のスネア、8分のハット)
        if (kick) this.bgmKick(delay, g.perc);
        const snareHit = sparse ? beatInBar === 2 : beatInBar === 1 || beatInBar === 3;
        if (snareHit && g.perc > 0.01) {
          this.noiseBurst({ durationS: 0.05, filterHz: 1800, filterType: 'bandpass', q: 4, gain: 0.22 * g.perc, delayS: delay, bus: this.bgmBus });
          this.noiseBurst({ durationS: 0.012, filterHz: 3000, filterType: 'highpass', gain: 0.09 * g.perc, delayS: delay, attackS: 0.001, bus: this.bgmBus });
          if (p.snareSnap > 0.01) {
            this.noiseBurst({ durationS: 0.006, filterHz: 5400, filterType: 'highpass', gain: 0.07 * g.perc * p.snareSnap, delayS: delay, attackS: 0.0005, bus: this.bgmBus });
          }
        }
        if (g.hat > 0.01) {
          this.noiseBurst({ durationS: 0.02, filterHz: p.hatBrightHz, filterType: 'highpass', gain: 0.018 * g.hat, delayS: delay, pan: wide, bus: this.bgmBus });
          if (!sparse) {
            this.noiseBurst({ durationS: 0.016, filterHz: p.hatBrightHz, filterType: 'highpass', gain: 0.012 * g.hat, delayS: delay + beatDur / 2, pan: -wide, bus: this.bgmBus });
          }
        }
      }
      // ベース: drive=chord[0]の8分連打(低heatからグルーヴ)、root=1・3拍のルート。センター維持
      if (g.bass > 0.01) {
        if (p.bassMode === 'drive') {
          for (let k = 0; k < 2; k += 1) {
            this.tone({ freq: bgmNoteHz(chord[0]!, 0, p.rootHz), durationS: beatDur * 0.45, type: p.bassType, gain: 0.055 * g.bass, delayS: delay + (k * beatDur) / 2, bus: this.bgmBus });
          }
        } else if (beatInBar === 0 || beatInBar === 2) {
          this.tone({ freq: bgmNoteHz(chord[0]!, 0, p.rootHz), durationS: beatDur * 0.9, type: p.bassType, gain: 0.06 * g.bass, delayS: delay, bus: this.bgmBus });
        }
      }
      // アルペジオ(8分でコードトーン巡回。sparseは1音/拍・高オクターブ短音のFM風で冷たく)。
      // 音ごとに L/R を交互に振ってステレオの動きを作る。
      if (g.arp > 0.01) {
        const arpN = sparse ? 1 : 2;
        const arpOct = sparse ? 3 : 2;
        const arpDur = sparse ? 0.06 : 0.09;
        for (let k = 0; k < arpN; k += 1) {
          const idx = (this.beatIndex * 2 + k) % 3;
          this.tone({ freq: bgmNoteHz(chord[idx]!, arpOct, p.rootHz), durationS: arpDur, type: p.arpType, gain: 0.03 * g.arp, delayS: delay + (k * beatDur) / 2, detuneCents: sparse ? 8 : undefined, pan: (this.beatIndex + k) % 2 === 0 ? -0.3 : 0.3, bus: this.bgmBus });
        }
      }
      // 歪みリード(driveプロファイル・leadGain時、1・3拍。arp直下)。chord[2]の上オクターブ
      // (=パッドoct1の1オクターブ上)を使い協和させ、持続和音との短2度衝突を避ける。
      if (leadGain > 0.01 && (beatInBar === 0 || beatInBar === 2)) {
        this.tone({ freq: bgmNoteHz(chord[2]!, 2, p.rootHz), durationS: beatDur * 0.85, type: p.leadType, gain: 0.032 * leadGain, delayS: delay, attackS: 0.006, drive: 2 + p.leadDrive * 3, curve: 'tanh', detuneCents: (this.rng() * 2 - 1) * 6, pan: beatInBar === 0 ? -0.22 : 0.22, bus: this.bgmBus });
      }
      // ── R53 帝王差し込みレイヤ(dark/raitei。kokuraiteiは専用プロファイル側で表現)──
      // dark(黒帝): 小節頭に1回、根音の1オクターブ下の暗い脈動(黒い心臓の鼓動)。ゲイン控えめ
      if (this.emperorBgmState === 'dark' && beatInBar === 0) {
        this.tone({ freq: bgmNoteHz(chord[0]!, 0, p.rootHz) * 0.5, durationS: beatDur * 1.6, type: 'sine', gain: 0.05, drive: 6, curve: 'asym', delayS: delay, bus: this.bgmBus });
      }
      // raitei(雷帝): 3拍目に1回、氷青の高いきらめき(雷紋の残光)+極小の超高域スパーク
      if (this.emperorBgmState === 'raitei' && beatInBar === 2) {
        this.tone({ freq: bgmNoteHz(chord[2]!, 3, p.rootHz), durationS: 0.12, type: 'triangle', gain: 0.035, delayS: delay, detuneCents: 6, pan: wide, bus: this.bgmBus });
        this.noiseBurst({ durationS: 0.014, filterHz: 8500, filterType: 'highpass', gain: 0.016, delayS: delay + 0.02, attackS: 0.001, pan: -wide, bus: this.bgmBus });
      }
      // ── R54 排他ステム差し込み(フェードアウト中は鳴らし切ってから畳む) ──
      if (this.bgmStemPlaying) {
        if (this.bgmStemFadeOutUntil > 0 && now >= this.bgmStemFadeOutUntil) {
          this.bgmStemPlaying = null;
          this.bgmStemFadeOutUntil = 0;
        } else {
          this.stemVoice(this.bgmStemPlaying, beatInBar, chord, delay, beatDur, wide, p);
        }
      }
      // パッド(小節頭で3和音)+ sub-drone(小節頭で地響きの持続層)。
      // 低heat(<0.4)非sparseは半小節頭にもパッドを重ねidleの空白を埋める
      if (beatInBar === 0) {
        this.padVoice(chord, beatDur * 4, g.pad, delay);
        this.subDroneVoice(chord, beatDur * 4, g.sub, delay);
      } else if (beatInBar === 2 && heat < 0.4 && !sparse) {
        this.padVoice(chord, beatDur * 2, g.pad * 0.85, delay);
      }
      this.nextBeatTime += beatDur;
      this.beatIndex += 1;
      made += 1;
    }
    // prevHeat は tick 末で1回だけ更新(次tickのエッジ検出の基準)
    this.prevHeat = heat;
  }

  // 3層パンチキック: ビーター(アタックの芯)+ ボディ(tanh飽和のパンチ)+ サブ(重量)。
  // すべてセンター定位。profile.kickDrive がパンチの飽和量を決める。
  private bgmKick(delayS: number, perc: number): void {
    const bus = this.bgmBus ?? undefined;
    this.noiseBurst({ durationS: 0.01, filterHz: 3200, filterType: 'bandpass', q: 2, gain: 0.05 * perc, delayS, attackS: 0.0005, bus });
    this.tone({ freq: 125, endFreq: 46, durationS: 0.09, type: 'triangle', gain: 0.09 * perc, delayS, drive: this.profile.kickDrive, curve: 'tanh', bus });
    this.tone({ freq: 52, endFreq: 26, durationS: 0.14, type: 'sine', gain: 0.075 * perc, delayS, bus });
  }

  // ライザー: 上昇するノイズスイープ + 上昇サブトーン → 到達で軽いブーム。戦況の高揚を橋渡し。
  // tickBgm のエッジ検出から呼ばれ、クールダウンで連発を防ぐ。全ノードは onended/長尺登録で回収。
  private fireRiser(): void {
    if (!this.ctx || !this.bgmBus) return;
    const now = this.ctx.currentTime;
    if (now - this.lastRiserS < 3) return;
    this.lastRiserS = now;
    const p = this.profile;
    this.noiseBurst({ durationS: 1.6, filterHz: 400, filterEndHz: 6000, filterType: 'bandpass', q: 1.2, gain: 0.12, attackS: 0.8, bus: this.bgmBus });
    this.tone({ freq: bgmNoteHz(0, 0, p.rootHz), endFreq: bgmNoteHz(0, 1, p.rootHz), durationS: 1.6, type: 'sawtooth', gain: 0.05, attackS: 0.9, drive: 2, curve: 'tanh', bus: this.bgmBus });
    this.tone({ freq: 60, endFreq: 30, durationS: 0.4, type: 'sine', gain: 0.14, delayS: 1.55, drive: 3, curve: 'asym', bus: this.bgmBus });
    this.noiseBurst({ durationS: 0.5, filterHz: 2000, filterType: 'highpass', gain: 0.1, delayS: 1.55, bus: this.bgmBus });
    // A4-BGM: bgmBus 経路は routeOut が wet を無視するため、padVoice と同パターンで手動 send
    if (this.reverbInput && p.padWet > 0.001 && this.noiseBuffer) {
      const ctx = this.ctx;
      const ri = this.reverbInput;
      const t0 = now;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      src.loop = true;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(400, t0);
      filt.frequency.exponentialRampToValueAtTime(6000, t0 + 1.6);
      filt.Q.value = 1.2;
      const env = ctx.createGain();
      this.applyEnv(env, 0.12 * p.padWet, t0, 1.6, 0.8);
      src.connect(filt);
      filt.connect(env);
      env.connect(ri);
      src.start(t0, this.rng() * 0.9);
      src.stop(t0 + 1.65);
      src.onended = () => {
        try { src.disconnect(); filt.disconnect(); env.disconnect(); } catch { /* already disconnected */ } finally { src.onended = null; }
      };
    }
  }

  // パッド: コード3音×デチューン2osc。デチューン -6 を左・+6 を右の独立LPへ分けて
  // ±0.35 のステレオ幅(「広いデチューンパッド」)を作り、env/pump は L/R 共通で纏める。
  // 0.4sで立ち上げ小節末で解放。heatが上がるとLPが開いて明るくなる(戦闘の高揚)。音色/残響は
  // profile 依存: triangleパッドは低cutoffで籠らせ、lpQでレゾナンスを識別、padWetで手動send。
  private padVoice(chord: readonly number[], barDurS: number, padGain: number, delayS: number): void {
    if (!this.ctx || !this.bgmBus) return;
    const p = this.profile;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delayS;
    const beatDur = barDurS / 4;
    const triPad = p.padType === 'triangle';
    const lpFreq = (triPad ? 600 : 900) + this.combatHeat * (triPad ? 900 : 1400);
    const lpQ = p.lpQ ?? 0.4;
    // L/R 独立のLP→パンで検波前にデコリレーションを保ち、広いステレオ像を得る
    const lpL = ctx.createBiquadFilter();
    lpL.type = 'lowpass';
    lpL.frequency.value = lpFreq;
    lpL.Q.value = lpQ;
    const lpR = ctx.createBiquadFilter();
    lpR.type = 'lowpass';
    lpR.frequency.value = lpFreq;
    lpR.Q.value = lpQ;
    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.35;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.35;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.016 * padGain, t0 + 0.4);
    env.gain.setTargetAtTime(0.0001, t0 + barDurS - 0.15, 0.27);
    // 擬似サイドチェイン: kick拍(0/2)でパッドを瞬間的に凹ませポンプ感を出す(低heatの
    // 「padのみ=ヒーラー」問題への対処)。sparse(雪)は平滑に保ち冷たい間合いを壊さない。
    const pump = ctx.createGain();
    if (p.sparse === true) {
      pump.gain.value = 1;
    } else {
      const depth = 0.62;
      pump.gain.setValueAtTime(depth, t0);
      pump.gain.linearRampToValueAtTime(1, t0 + beatDur * 0.6);
      pump.gain.setValueAtTime(depth, t0 + beatDur * 2);
      pump.gain.linearRampToValueAtTime(1, t0 + beatDur * 2 + beatDur * 0.6);
    }
    lpL.connect(panL);
    lpR.connect(panR);
    panL.connect(env);
    panR.connect(env);
    env.connect(pump);
    pump.connect(this.bgmBus);
    // リバーブは手動send。bgmBus経路では routeOut の wet: が捨てられ無効なため、
    // env(ポンプ前の平滑な信号)→ send(gain=padWet)→ reverbInput を張り、onendedで
    // send.disconnect()して reverbInput への残留(音楽オフ後の残響)を断つ。
    let send: GainNode | null = null;
    if (this.reverbInput && p.padWet > 0.001) {
      send = ctx.createGain();
      send.gain.value = p.padWet;
      env.connect(send);
      send.connect(this.reverbInput);
    }
    const oscs: OscillatorNode[] = [];
    for (const semi of chord) {
      for (const det of [-6, 6]) {
        const osc = ctx.createOscillator();
        osc.type = p.padType;
        osc.frequency.value = bgmNoteHz(semi, 1, p.rootHz);
        osc.detune.value = det;
        osc.connect(det < 0 ? lpL : lpR);
        osc.start(t0);
        osc.stop(t0 + barDurS + 0.6);
        oscs.push(osc);
      }
    }
    this.voiceLog.push(t0 + barDurS + 0.65);
    const last = oscs[oscs.length - 1];
    if (last) {
      last.onended = () => {
        try {
          for (const o of oscs) o.disconnect();
          lpL.disconnect();
          lpR.disconnect();
          panL.disconnect();
          panR.disconnect();
          env.disconnect();
          pump.disconnect();
          if (send) send.disconnect();
        } catch {
          /* already disconnected */
        } finally {
          last.onended = null;
        }
      };
    }
  }

  // sub-drone: oct0 の saw×2 → HPF(subsonic除去/スピーカー保護) → LPF(heatで開く) →
  // tanh 歪み(subDriveで倍音を作り小型スピーカーでも地響きを知覚)→ 擬似サイドチェイン(DRY)。
  // 基音はセンター定位(低域は絶対に振らない)。軍事エレクトロニカの「攻撃的な床」を作る中核。
  // profile.subMode==='off'(雪の疎な間合い)では鳴らさない。全ノードは onended で確実に切断する。
  private subDroneVoice(chord: readonly number[], barDurS: number, subGain: number, delayS: number): void {
    if (!this.ctx || !this.bgmBus) return;
    const p = this.profile;
    if (p.subMode !== 'drone' || subGain <= 0.01) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + delayS;
    const beatDur = barDurS / 4;
    // HPF ~42Hz: DC/超低域の暴れを断ち、スピーカーを保護(zombie 46.25Hz の基音はほぼ通す)
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 42;
    hp.Q.value = 0.7;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 170 + this.combatHeat * 300; // heatで開いて攻撃的に
    lp.Q.value = 0.9;
    // tanh 歪み段(preGain=subDrive → 共有tanhカーブ)。onendedで pre/shaper を切断
    if (!this.tanhCurve) this.tanhCurve = makeTanhCurveData(3);
    const pre = ctx.createGain();
    pre.gain.value = p.subDrive;
    const shaper = ctx.createWaveShaper();
    shaper.curve = this.tanhCurve;
    shaper.oversample = 'none';
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(0.085 * subGain, t0 + 0.25); // A4-F05: 0.05→0.085
    env.gain.setTargetAtTime(0.0001, t0 + barDurS - 0.12, 0.3);
    // 擬似サイドチェイン(DRY): kick拍(0/2)で沈めてポンプ感=推進力。sparseは平滑
    const pump = ctx.createGain();
    if (p.sparse === true) {
      pump.gain.value = 1;
    } else {
      const depth = 0.55;
      pump.gain.setValueAtTime(depth, t0);
      pump.gain.linearRampToValueAtTime(1, t0 + beatDur * 0.55);
      pump.gain.setValueAtTime(depth, t0 + beatDur * 2);
      pump.gain.linearRampToValueAtTime(1, t0 + beatDur * 2 + beatDur * 0.55);
    }
    hp.connect(lp);
    lp.connect(pre);
    pre.connect(shaper);
    shaper.connect(env);
    env.connect(pump);
    pump.connect(this.bgmBus);
    const base = bgmNoteHz(chord[0]!, 0, p.rootHz);
    const oscs: OscillatorNode[] = [];
    for (const det of [-7, 7]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = base;
      osc.detune.value = det; // わずかなデチューンで唸りの厚み(定位はセンター)
      osc.connect(hp);
      osc.start(t0);
      osc.stop(t0 + barDurS + 0.5);
      oscs.push(osc);
    }
    this.voiceLog.push(t0 + barDurS + 0.55);
    const last = oscs[oscs.length - 1];
    if (last) {
      last.onended = () => {
        try {
          for (const o of oscs) o.disconnect();
          hp.disconnect();
          lp.disconnect();
          pre.disconnect();
          shaper.disconnect();
          env.disconnect();
          pump.disconnect();
        } catch {
          /* already disconnected */
        } finally {
          last.onended = null;
        }
      };
    }
  }

  // メダル取得スティング(WebAudioのみ・synth.cancelを呼ばないので announceStreak と共存する)。
  // level 1..4(bronze/silver/gold/platinum)でピッチ段数が増え、4は低音の余韻を重ねる。
  announceMedal(level: number, vol: number): void {
    const volume = Math.max(0, Math.min(1, vol));
    if (volume <= 0) return;
    const medalDb = -15 + 20 * Math.log10(volume);
    if (this.baked?.sting('medal', medalDb)) {
      // 段が上がるほど打点を重ねて上へ
      if (level >= 2) this.baked.sting('medal', medalDb - 2, { rate: 1.1892, delayS: 0.085 });
      if (level >= 3) this.baked.sting('medal', medalDb - 2, { rate: 1.4983, delayS: 0.17 });
      if (level >= 4) this.heavy([['braam', 0.22, 0.05]], 0);
      return;
    }
    const ladders: Record<number, number[]> = {
      1: [660, 880],
      2: [660, 880, 1047],
      3: [660, 880, 1047, 1319],
      4: [660, 880, 1047, 1319],
    };
    const seq = ladders[level] ?? ladders[2]!;
    for (let i = 0; i < seq.length; i += 1) {
      this.tone({
        freq: seq[i]!,
        durationS: 0.07,
        type: 'sine',
        gain: 0.4 * volume,
        delayS: i * 0.075,
        bus: this.uiBus ?? undefined,
      });
    }
    if (level >= 4) {
      this.tone({
        freq: 90,
        endFreq: 60,
        durationS: 0.6,
        type: 'sine',
        gain: 0.35 * volume,
        delayS: 0.05,
        bus: this.uiBus ?? undefined,
      });
    }
  }

  // メダル初解放のファンファーレ(上昇4音)+ 名称読み上げ。読み上げは cancel せずキューに積む。
  announceUnlock(name: string, vol: number): void {
    const volume = Math.max(0, Math.min(1, vol));
    if (volume <= 0) return;
    const baked = this.baked?.sting('unlock', -11 + 20 * Math.log10(volume));
    const fanfare = baked ? [] : [523, 659, 784, 1047];
    for (let i = 0; i < fanfare.length; i += 1) {
      this.tone({
        freq: fanfare[i]!,
        durationS: 0.12,
        type: 'triangle',
        gain: 0.32 * volume,
        delayS: i * 0.09,
        bus: this.uiBus ?? undefined,
      });
    }
    // 名称読み上げは cancel せずキューへ。良いローカル声が無ければファンファーレのみ。
    if (this.speechVoice) this.speakAnnounce(name, volume, { cancel: false, delayMs: 360 });
  }

  // スナイパーで仕留めた時の専用キル音(低い余韻 + 高いピン)
  snipeKill(): void {
    // 普段のキル音を低く大きく鳴らし、長い余韻の鈴を上に重ねる
    if (this.baked?.feedback('kill', -6.5, 0.84)) {
      this.baked.feedback('head', -12, 1.19);
      return;
    }
    this.tone({
      freq: 180,
      endFreq: 90,
      durationS: 0.18,
      type: 'sine',
      gain: 0.3,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 1600,
      durationS: 0.1,
      type: 'square',
      gain: 0.2,
      delayS: 0.04,
      bus: this.uiBus ?? undefined,
    });
  }

  // ボルトアクションの2段操作音(発砲直後に呼ぶ)。ラック(後退)→閉鎖(前進)の「ガチャン」
  bolt(): void {
    if (this.baked?.boltCycle(0.22)) return;
    // ラック: ボルトを引く金属のこすれ + 高めのクリック(+200ms)
    this.noiseBurst({
      durationS: 0.06,
      filterHz: 2600,
      filterType: 'bandpass',
      gain: 0.16,
      delayS: 0.2,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 1500,
      durationS: 0.03,
      type: 'square',
      gain: 0.07,
      delayS: 0.2,
      bus: this.uiBus ?? undefined,
    });
    // 閉鎖: 薬室にかみ合う重いクランク(+500ms)
    this.noiseBurst({
      durationS: 0.05,
      filterHz: 1200,
      filterType: 'lowpass',
      gain: 0.2,
      delayS: 0.5,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 360,
      endFreq: 180,
      durationS: 0.05,
      type: 'triangle',
      gain: 0.1,
      delayS: 0.5,
      bus: this.uiBus ?? undefined,
    });
  }

  // スコープ中の非キル胴ヒット専用マーカー音(高く澄んだ「キンッ」)
  scopeBodyHit(): void {
    this.tone({
      freq: 2200,
      endFreq: 2600,
      durationS: 0.06,
      type: 'square',
      gain: 0.4, // V9: DSR轟音にマスクされない音量へ
      bus: this.uiBus ?? undefined,
    });
  }

  // スコープを覗き込んだ瞬間のレンズ音(上昇する「シンッ」)
  scopeIn(): void {
    this.baked?.gear('ads', -20);
    this.noiseBurst({
      durationS: 0.05,
      filterHz: 1800,
      filterType: 'bandpass',
      gain: 0.22,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 520,
      endFreq: 880,
      durationS: 0.12,
      type: 'sine',
      gain: 0.16,
      bus: this.uiBus ?? undefined,
    });
  }

  // 急降下へ入る風切り
  punchWhoosh(): void {
    if (this.baked?.special('swing', -13, { rate: 0.72 })) return;
    this.noiseBurst({
      durationS: 0.06,
      filterHz: 900,
      filterType: 'bandpass',
      gain: 0.18,
      bus: this.sfxBus ?? undefined,
    });
  }

  // 素手: パンチ命中。step(1..3)で重くなる(3段目は低音の芯を足す)
  punchHit(step: number): void {
    // 連打の段が進むほど低く重くする
    if (this.baked?.special('punch', -9 + Math.min(3, step), { rate: 1.12 - Math.min(3, step) * 0.09, cat: 'impact', duckDb: 3 })) {
      if (step >= 3) this.tone({ freq: 120, endFreq: 55, durationS: 0.14, type: 'sine', gain: 0.4 });
      return;
    }
    this.tone({
      freq: 340 - step * 40,
      endFreq: 160,
      durationS: 0.07,
      type: 'triangle',
      gain: 0.3,
      bus: this.sfxBus ?? undefined,
    });
    if (step >= 3) {
      this.tone({ freq: 120, endFreq: 55, durationS: 0.14, type: 'sine', gain: 0.4 });
    }
  }

  // 素手: ダイブスラム着地の衝撃波(強化サブベース+土煙ノイズ+地面クラック)
  groundPound(): void {
    this.heavy([['boom', 0.5], ['taiko', 0.34, 0, 0.8]], 10);
    this.duck(-8, 0.1); // A4-F03
    this.tone({ freq: 58, endFreq: 20, durationS: 0.55, type: 'sine', gain: 0.72, drive: 5, curve: 'asym' });
    this.tone({ freq: 35, endFreq: 15, durationS: 0.4, type: 'sine', gain: 0.5, delayS: 0.04 });
    this.noiseBurst({ durationS: 0.35, filterHz: 280, filterType: 'lowpass', gain: 0.6 });
    this.noiseBurst({
      durationS: 0.1,
      filterHz: 2600,
      filterType: 'bandpass',
      gain: 0.3,
      bus: this.uiBus ?? undefined,
    });
    // 地面クラック: 高域のバースト
    this.noiseBurst({ durationS: 0.06, filterHz: 5000, filterType: 'bandpass', q: 2, gain: 0.25 });
  }

  // スコープを目に押し当てる瞬間のスナップ音(scope-in 85%)。BO2 DSRの接眼の所作
  lensSnap(): void {
    this.noiseBurst({
      durationS: 0.03,
      filterHz: 3800,
      filterType: 'bandpass',
      gain: 0.2,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 240,
      endFreq: 110,
      durationS: 0.07,
      type: 'sine',
      gain: 0.18,
      bus: this.uiBus ?? undefined,
    });
  }

  // 息を止めた合図(息を吸う柔らかいノイズ + 小さなクリック)
  holdBreath(): void {
    this.noiseBurst({
      durationS: 0.18,
      filterHz: 600,
      filterType: 'lowpass',
      gain: 0.12,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 1200,
      durationS: 0.03,
      type: 'sine',
      gain: 0.06,
      bus: this.uiBus ?? undefined,
    });
  }

  // 瀕死の心音v2: 実際の心音に近いlub-dub(強い低い一拍+弱く高い二拍目)。
  // UIバス経由=瀕死こもり(healthLp)を迂回して「体内の音」として常に明瞭
  heartbeat(): void {
    if (this.baked?.feedback('heart', -12)) return;
    this.tone({ freq: 62, endFreq: 38, durationS: 0.14, type: 'sine', gain: 0.45, drive: 5, curve: 'asym', bus: this.uiBus ?? undefined });
    this.tone({ freq: 130, endFreq: 80, durationS: 0.1, type: 'sine', gain: 0.15, bus: this.uiBus ?? undefined });
    this.tone({ freq: 92, endFreq: 55, durationS: 0.09, type: 'sine', gain: 0.28, delayS: 0.22, bus: this.uiBus ?? undefined });
  }

  // 低HPの聴覚演出: SFXをこもらせ(healthLp)、残響も同時に暗くし、BGM復帰目標を
  // 下げて心音の空間を空ける。差分ガードで通常時はイベントを発行しない
  setHealthState(hpRatio: number): void {
    const cutoff = healthCutoffHz(hpRatio);
    if (Math.abs(cutoff - this.lastHealthCutoff) < 1) return;
    this.lastHealthCutoff = cutoff;
    const prevTarget = this.duckRecoverTarget;
    this.duckRecoverTarget = hpRatio < 0.25 ? Math.min(1, 0.63 + hpRatio * 1.5) : 1;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.healthLp?.frequency.setTargetAtTime(cutoff, now, 0.08);
    this.reverbLpf?.frequency.setTargetAtTime(
      Math.min(indoorReverbBlend(this.indoor01, this.currentPreset).lpfHz, cutoff),
      now,
      0.08,
    );
    // 回復したら沈めていたBGMも戻す(直近発砲のダッキングとは競合させない)
    if (this.duckRecoverTarget > prevTarget && this.duckBus && now > this.lastShotS + 0.5) {
      this.duckBus.gain.setTargetAtTime(this.duckRecoverTarget, now, 0.3);
    }
  }

  // リロードメカ音(3イベント): カチャ(マグ解除)/ガシャ(装填)/チャンバー(閉鎖)
  // cues は手の動きから来る時点(0..1)。無い武器は従来の等間隔で鳴らす。
  reload(
    durationMs: number,
    cues: readonly { readonly at: number; readonly kind: 'out' | 'in' | 'close' }[] = DEFAULT_RELOAD_CUES,
    family: ReloadFamily = 'rifle',
  ): void {
    if (this.baked?.reload(durationMs, cues, family)) return;
    for (const cue of cues) {
      const delayS = Math.max(0, (durationMs / 1000) * cue.at);
      if (cue.kind === 'out') {
        // カチャ: 軽いラッチ解除(高域バンドパス+金属クリックトーン)
        this.noiseBurst({ durationS: 0.04, filterHz: 3400, filterType: 'bandpass', q: 5, gain: 0.26, delayS });
        this.tone({ freq: 2200, durationS: 0.025, type: 'triangle', gain: 0.10, delayS });
      } else if (cue.kind === 'in') {
        // ガシャ: マガジン装填(中域重めのガシャン)
        this.noiseBurst({ durationS: 0.07, filterHz: 1600, filterType: 'bandpass', q: 3, gain: 0.35, delayS });
        this.tone({ freq: 680, endFreq: 280, durationS: 0.06, type: 'triangle', gain: 0.18, delayS: delayS + 0.01 });
      } else {
        // チャンバー: 薬室閉鎖(低い金属音+ノイズ)
        this.noiseBurst({ durationS: 0.05, filterHz: 2800, filterType: 'bandpass', q: 4, gain: 0.32, delayS });
        this.tone({ freq: 420, endFreq: 180, durationS: 0.07, type: 'sine', gain: 0.20, delayS: delayS + 0.01 });
      }
    }
  }

  /** 持ち替えなどでリロードをやめた時、予約済みの打点を消す。 */
  cancelReload(): void {
    this.baked?.cancelReload();
  }

  // 持ち替え
  weaponSwap(family: WeaponSound['family']): void {
    this.baked?.handle(family, 0.24);
  }

  // 狙いを付ける時と解く時の布擦れ(覗き込む照準は scopeIn が鳴らす)
  adsRustle(into: boolean): void {
    this.baked?.gear('ads', into ? -23 : -27);
  }

  dryfire(): void {
    if (this.baked?.click('pistol', -17, 1.35)) return;
    this.noiseBurst({ durationS: 0.03, filterHz: 3200, filterType: 'bandpass', gain: 0.2 });
  }

  melee(): void {
    this.baked?.gear('move', -16);
    if (this.baked?.special('swing', -12)) return;
    this.noiseBurst({ durationS: 0.09, filterHz: 600, filterType: 'bandpass', gain: 0.3 });
  }

  // クナイ斬撃(3バリエーション): 金属抜き音+風切り+刃鳴り"シン"
  kunaiSlash(variation: number): void {
    const v = ((variation % 3) + 3) % 3;
    this.baked?.special('swing', -12, { rate: [1.15, 0.92, 1.3][v]! });
    if (v === 0) {
      // 右薙ぎ: 高い金属音+鋭い上昇スウィープ
      this.noiseBurst({ durationS: 0.07, filterHz: 4200, filterType: 'bandpass', q: 3, gain: 0.35 });
      this.noiseBurst({
        durationS: 0.12,
        filterHz: 2800,
        filterType: 'bandpass',
        filterEndHz: 5500,
        gain: 0.28,
      });
      this.tone({ freq: 1800, endFreq: 3200, durationS: 0.06, type: 'sine', gain: 0.18, attackS: 0.001 });
    } else if (v === 1) {
      // 左薙ぎ: 低めの重い抜き音
      this.noiseBurst({ durationS: 0.08, filterHz: 3000, filterType: 'bandpass', q: 4, gain: 0.38 });
      this.noiseBurst({
        durationS: 0.14,
        filterHz: 1800,
        filterType: 'bandpass',
        filterEndHz: 4000,
        gain: 0.3,
      });
      this.tone({ freq: 1200, endFreq: 2600, durationS: 0.07, type: 'sine', gain: 0.2, attackS: 0.001 });
    } else {
      // 突き: 鋭い金属音+刃鳴りの余韻
      this.noiseBurst({ durationS: 0.05, filterHz: 5500, filterType: 'bandpass', q: 5, gain: 0.32 });
      this.noiseBurst({
        durationS: 0.1,
        filterHz: 3500,
        filterType: 'bandpass',
        filterEndHz: 7000,
        gain: 0.25,
      });
      this.tone({ freq: 2400, endFreq: 4800, durationS: 0.09, type: 'sine', gain: 0.22, attackS: 0.001 });
      this.tone({ freq: 3600, durationS: 0.25, type: 'sine', gain: 0.08, delayS: 0.07, attackS: 0.01 });
    }
  }

  // 黒帝クナイスラッシュ: 通常slash層 + 5600Hz放電 + 260→80Hz雷鳴 + variation≥1 tail
  kunaiSlashDark(variation: number): void {
    // 通常slash層を呼ぶ
    this.kunaiSlash(variation);
    // 追加: 5600Hz bandpass q7 g0.18 放電
    this.noiseBurst({ durationS: 0.06, filterHz: 5600, filterType: 'bandpass', q: 7, gain: 0.18, attackS: 0.001 });
    // 追加: 260→80Hz g0.14 雷鳴(低い轟き)
    this.tone({ freq: 260, endFreq: 80, durationS: 0.14, type: 'sine', gain: 0.14, drive: 6, curve: 'asym' });
    // variation≥1 のとき余韻尾引き
    if (variation >= 1) {
      this.noiseBurst({ durationS: 0.25, filterHz: 2800, filterType: 'bandpass', q: 3, gain: 0.08, delayS: 0.06, attackS: 0.02 });
    }
  }

  // クナイ命中: 肉/金属で差を付ける
  kunaiHit(material: 'flesh' | 'metal'): void {
    if (material === 'metal') {
      this.tone({ freq: 480, endFreq: 220, durationS: 0.08, type: 'triangle', gain: 0.35 });
      this.noiseBurst({ durationS: 0.05, filterHz: 3800, filterType: 'bandpass', gain: 0.25 });
    } else {
      this.tone({ freq: 280, endFreq: 130, durationS: 0.07, type: 'triangle', gain: 0.3 });
      this.noiseBurst({ durationS: 0.06, filterHz: 900, filterType: 'bandpass', gain: 0.22 });
    }
  }

  // B ウルト: 風神・極大手裏剣(風の轟音+高速回転音+低い発射音)
  kunaiWindShuriken(): void {
    this.duck(-8, 0.1); // A4-F03: ウルト発動時のコンプポンプ抑制
    this.flourish([['fan', -9], ['swing', -12, 0.12, 1.2], ['swing', -12, 0.24, 1.4], ['swing', -12, 0.36, 1.6]]);
    this.noiseBurst({
      durationS: 0.6,
      filterHz: 1200,
      filterType: 'bandpass',
      filterEndHz: 400,
      gain: 0.55,
    });
    this.noiseBurst({ durationS: 0.8, filterHz: 600, filterType: 'lowpass', gain: 0.4, delayS: 0.1 });
    // 回転ヒュンヒュン(交互スウィープで高速スピン感)
    this.tone({ freq: 380, endFreq: 820, durationS: 0.15, type: 'sawtooth', gain: 0.28 });
    this.tone({ freq: 820, endFreq: 380, durationS: 0.15, type: 'sawtooth', gain: 0.28, delayS: 0.15 });
    this.tone({ freq: 380, endFreq: 820, durationS: 0.15, type: 'sawtooth', gain: 0.28, delayS: 0.3 });
    this.tone({ freq: 90, endFreq: 35, durationS: 0.4, type: 'sine', gain: 0.4, drive: 4 });
  }

  // N ウルト: 雷帝・神獣降臨(雷鳴連打+神獣の咆哮サブベース)
  kunaiLightningBeast(): void {
    this.duck(-8, 0.1); // A4-F03
    this.flourish([['staff', -8], ['staffhit', -8, 0.6, 0.85]]);
    this.tone({ freq: 55, endFreq: 18, durationS: 0.8, type: 'sine', gain: 0.7, drive: 8, curve: 'asym' });
    this.noiseBurst({ durationS: 0.12, filterHz: 4800, filterType: 'bandpass', gain: 0.6, attackS: 0.001 });
    this.noiseBurst({ durationS: 0.5, filterHz: 650, filterType: 'lowpass', gain: 0.55, delayS: 0.05 });
    // 連続雷鳴(2発目・3発目)
    this.tone({ freq: 70, endFreq: 25, durationS: 0.6, type: 'sine', gain: 0.5, drive: 6, delayS: 0.6 });
    this.noiseBurst({
      durationS: 0.1,
      filterHz: 5200,
      filterType: 'bandpass',
      gain: 0.5,
      attackS: 0.001,
      delayS: 0.6,
    });
    this.tone({ freq: 60, endFreq: 20, durationS: 0.5, type: 'sine', gain: 0.45, drive: 6, delayS: 1.4 });
    this.noiseBurst({
      durationS: 0.1,
      filterHz: 4200,
      filterType: 'bandpass',
      gain: 0.4,
      attackS: 0.001,
      delayS: 1.4,
    });
    // 神獣の咆哮(サブベース持続)
    this.tone({ freq: 45, endFreq: 28, durationS: 1.8, type: 'sawtooth', gain: 0.35, drive: 5, delayS: 0.3 });
  }

  // M ウルト: 黒技・シュヴァルツヴァルト(超低域ブーム+逆再生風スウィープ+暗いコーラス風パッド)
  schwarzwald(): void {
    this.duck(-8, 0.1); // A4-F03
    this.flourish([['fan', -10, 0, 0.6], ['staffhit', -8, 0.45, 0.7]]);
    // 超低域ブーム(非対称歪みで小型スピーカーにも芯を残す)
    this.tone({ freq: 42, endFreq: 14, durationS: 0.9, type: 'sine', gain: 0.68, drive: 8, curve: 'asym' });
    this.tone({ freq: 28, endFreq: 10, durationS: 0.7, type: 'sine', gain: 0.48, drive: 6, delayS: 0.1 });
    // 逆再生風の高域スウィープ(下降で「収束」感)
    this.noiseBurst({ durationS: 0.5, filterHz: 4800, filterType: 'bandpass', filterEndHz: 180, gain: 0.38 });
    this.noiseBurst({ durationS: 0.8, filterHz: 320, filterType: 'lowpass', gain: 0.55, delayS: 0.12 });
    // 暗いコーラス風パッド(のこぎり波の遅いスウィープ=合唱の倍音)
    this.tone({ freq: 55, endFreq: 62, durationS: 1.6, type: 'sawtooth', gain: 0.28, drive: 3, delayS: 0.2 });
    this.tone({ freq: 82, endFreq: 68, durationS: 1.4, type: 'sawtooth', gain: 0.22, drive: 2, delayS: 0.35 });
    // 金属共鳴の余韻(「黒」の質感)
    this.tone({ freq: 210, endFreq: 130, durationS: 0.6, type: 'triangle', gain: 0.18, delayS: 0.08 });
  }

  // 黒帝通常攻撃: 超低域ブーム + 重い風切りスウィープ + 金属残響尾
  // 連打破綻防止のスロットル(~0.06s)とボイス予算ガード
  darkSlash(): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastDarkSlashS < 0.06 || this.liveVoices() > 230) return;
    this.lastDarkSlashS = now;
    this.flourish([['swing', -10, 0, 0.75], ['staffhit', -17, 0.02, 1.35]]);
    // 超低域ブーム(小型スピーカー向け非対称歪み)
    this.tone({ freq: 50, endFreq: 20, durationS: 0.32, type: 'sine', gain: 0.52, drive: 6, curve: 'asym' });
    // 重い風切りノイズスウィープ(高域→低域で「斬り抜け」感)
    this.noiseBurst({ durationS: 0.28, filterHz: 3200, filterType: 'bandpass', filterEndHz: 280, gain: 0.38 });
    // 金属残響尾(「ズン」と空気を切る)
    this.tone({ freq: 180, endFreq: 60, durationS: 0.35, type: 'triangle', gain: 0.22, delayS: 0.04 });
  }

  // 真月: 溜め音(低い唸り 0.4s)
  shingetsuCharge(): void {
    this.flourish([['spinup', -15, 0, 0.6], ['staffcharge', -16, 0.1, 0.5]]);
    this.tone({ freq: 38, endFreq: 28, durationS: 0.5, type: 'sine', gain: 0.62, drive: 7, curve: 'asym' });
    this.noiseBurst({ durationS: 0.4, filterHz: 180, filterType: 'lowpass', gain: 0.35 });
    this.tone({ freq: 66, endFreq: 44, durationS: 0.4, type: 'sawtooth', gain: 0.28, drive: 4, delayS: 0.05 });
  }

  // 真月: 解放轟音(シュヴァルツヴァルト超強化版 + 余韻)
  shingetsuRelease(): void {
    this.duck(-10, 0.15); // A4-F03/F01: コンプポンプ抑制 + ×0.7 gain でポンピング防止
    this.flourish([['staffhit', -6, 0, 0.72], ['fan', -9, 0, 0.7], ['staff', -10, 0.08, 0.8]]);
    // 超低域ブーム連打(全方位を断裂させる感覚)
    this.tone({ freq: 45, endFreq: 12, durationS: 1.1, type: 'sine', gain: 0.50, drive: 10, curve: 'asym' });
    this.tone({ freq: 30, endFreq: 9,  durationS: 0.9, type: 'sine', gain: 0.36, drive: 8,  curve: 'asym', delayS: 0.05 });
    // 全域スウィープ(下降=収束の轟音)
    this.noiseBurst({ durationS: 0.7, filterHz: 6000, filterType: 'bandpass', filterEndHz: 120, gain: 0.39 });
    this.noiseBurst({ durationS: 1.1, filterHz: 380, filterType: 'lowpass', gain: 0.46, delayS: 0.08 });
    // 金属共鳴+暗黒コーラスパッド(余韻 ~1.5s)
    this.tone({ freq: 55, endFreq: 72, durationS: 1.8, type: 'sawtooth', gain: 0.21, drive: 4, delayS: 0.15 });
    this.tone({ freq: 88, endFreq: 66, durationS: 1.5, type: 'sawtooth', gain: 0.17, drive: 3, delayS: 0.3 });
    this.tone({ freq: 220, endFreq: 110, durationS: 0.8, type: 'triangle', gain: 0.14, delayS: 0.1 });
    // 金属の高域余韻「斬」
    this.noiseBurst({ durationS: 0.12, filterHz: 5500, filterType: 'bandpass', q: 6, gain: 0.22, attackS: 0.001 });
  }

  // 雷帝モード: 常時電気ヒム・ティック v2(フレーム毎に呼ぶ想定ではなく periodic tick 用)
  // v2: 放電帯域を3200Hz→7500Hz(より高い稲妻感)+720→960Hz上昇ティック追加
  raiteiHumTick(): void {
    if (this.liveVoices() > 220) return;
    // 7500Hz 放電バースト(高周波の鋭い接地雷)
    this.noiseBurst({ durationS: 0.06, filterHz: 7500, filterType: 'bandpass', q: 4, gain: 0.08, attackS: 0.002 });
    // 既存: 低域上昇ティック
    this.tone({ freq: 180, endFreq: 260, durationS: 0.05, type: 'sine', gain: 0.06 });
    // v2 追加: 720→960Hz 上昇ティック(放電前の電位上昇感)
    this.tone({ freq: 720, endFreq: 960, durationS: 0.04, type: 'sine', gain: 0.05, delayS: 0.01 });
  }

  // 雷帝/黒雷帝の常時帯電ハム(active=trueで開始・false/切替で停止)
  setLightningHum(active: boolean): void {
    if (!this.ctx) return;
    // 既存ハムを停止
    try { this._lightningHumOsc?.stop(); } catch { /* already stopped */ }
    this._lightningHumOsc?.disconnect();
    this._lightningHumGain?.disconnect();
    this._lightningHumOsc = null;
    this._lightningHumGain = null;
    if (!active || !this.sfxBus) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.value = 58;
    gain.gain.value = 0.04; // 低音量: SFX の下に沈める
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start();
    this._lightningHumOsc = osc;
    this._lightningHumGain = gain;
  }

  // 雷帝AoE雷撃音: large=trueで溜め最大(22m)版
  lightningStrikeAoE(large = false): void {
    this.heavy(large ? [['boom', 0.44], ['taiko', 0.2, 0.05, 0.7]] : [['boom', 0.22, 0, 1.2]], large ? 9 : 4);
    const now = this.ctx?.currentTime ?? 0;
    if (now - this._lastLightningStrikeS < 0.1 || this.liveVoices() > 230) return;
    this._lastLightningStrikeS = now;
    const g = large ? 1.0 : 0.65;
    // 雷撃クラック(超短バンドパスノイズ)
    this.noiseBurst({ durationS: 0.025, filterHz: 5500, filterType: 'bandpass', q: 2, gain: g * 0.6, attackS: 0.001 });
    // 空気の裂け目(高域ローパス)
    this.noiseBurst({ durationS: large ? 0.55 : 0.32, filterHz: large ? 3800 : 2800, filterType: 'lowpass', gain: g * 0.5 });
    // サブ衝撃(低域 sine)
    this.tone({ freq: large ? 55 : 75, endFreq: large ? 18 : 28, durationS: large ? 0.55 : 0.35, type: 'sine', gain: g * 0.45, drive: large ? 7 : 5, curve: 'asym' });
    if (large) {
      // 遠雷の余韻
      this.noiseBurst({ durationS: 0.9, filterHz: 420, filterType: 'lowpass', gain: 0.38, delayS: 0.06 });
      this.tone({ freq: 42, endFreq: 15, durationS: 0.7, type: 'triangle', gain: 0.3, drive: 5, delayS: 0.08 });
    }
  }

  // N ウルト(雷帝中): 月花雷轟 — 4s マップ全域嵐 天の裁き(リズミカルな5連波)
  geppaRaigou(): void {
    this.heavy([['boom', 0.34], ['boom', 0.3, 0.5], ['boom', 0.32, 1.1], ['boom', 0.34, 1.9], ['boom', 0.5, 3.0, 0.85], ['braam', 0.32, 3.0]]);
    this.duck(-8, 0.1); // A4-F03
    // 天の裁き: 5連の律動落雷(0 / 0.5 / 1.1 / 1.9 / 3.0s)
    const strikes = [0, 0.5, 1.1, 1.9, 3.0];
    for (const d of strikes) {
      this.noiseBurst({ durationS: 0.022, filterHz: 6000, filterType: 'bandpass', q: 2.5, gain: 0.65, attackS: 0.001, delayS: d });
      this.noiseBurst({ durationS: 0.7, filterHz: 2600, filterType: 'lowpass', gain: 0.58, delayS: d });
      this.tone({ freq: 50, endFreq: 16, durationS: 0.8, type: 'sine', gain: 0.60, drive: 9, curve: 'asym', delayS: d });
    }
    // 氷青ハーモニックパッド(嵐のうなり)
    this.tone({ freq: 55, endFreq: 70, durationS: 3.5, type: 'sawtooth', gain: 0.20, drive: 2.5 });
    this.tone({ freq: 82, endFreq: 65, durationS: 3.0, type: 'sawtooth', gain: 0.16, drive: 2, delayS: 0.2 });
  }

  // 極黒雷 世界の息吹(黒帝モード起動時の重圧出現音): KOKURAI_WORLD_BREATHE_SPEC準拠
  // duck(-22,0.40,0.90) → 沈黙 → 30→18Hz プレルンブル → 0.22s後: 18→7Hz超低域一撃 +
  // 4800Hzクラック → 2段サブ → のこぎりコーラス×2 → 160Hz 2.8s残響(wet0.5)
  kokuraiWorldBreathe(): void {
    this.heavy([['boom', 0.65, 0.22, 0.85], ['braam', 0.42, 0.22, 0.75], ['crash', 0.1, 0.22]], 14);
    const spec = KOKURAI_WORLD_BREATHE_SPEC;
    this.duck(spec.duckDb, spec.duckHoldS, spec.duckReleaseS);
    // プレルンブル: 30→18Hz
    this.tone({ freq: spec.preRumbleStartHz, endFreq: spec.preRumbleEndHz, durationS: 0.20, type: 'sine', gain: 0.30, drive: 8, curve: 'asym' });
    // メインインパクト: 18→7Hz(0.22s後)
    const impDelay = 0.22;
    this.tone({ freq: spec.mainImpactStartHz, endFreq: spec.mainImpactEndHz, durationS: 0.6, type: 'sine', gain: spec.mainImpactGain, drive: spec.mainImpactDrive, curve: 'asym', delayS: impDelay });
    // 4800Hz クラック
    this.noiseBurst({ durationS: 0.04, filterHz: spec.crackHz, filterType: 'bandpass', q: 6, gain: 0.55, attackS: 0.001, delayS: impDelay });
    // 2段サブ: 12→5Hz
    this.tone({ freq: 12, endFreq: 5, durationS: 1.2, type: 'sine', gain: 0.52, drive: 12, curve: 'asym', delayS: impDelay + 0.1 });
    this.tone({ freq: 9, endFreq: 3, durationS: 1.0, type: 'sine', gain: 0.40, drive: 14, curve: 'asym', delayS: impDelay + 0.28 });
    // のこぎりコーラス×2
    this.tone({ freq: 32, endFreq: 55, durationS: 2.2, type: 'sawtooth', gain: 0.18, drive: 4, delayS: impDelay + 0.35 });
    this.tone({ freq: 28, endFreq: 48, durationS: 2.0, type: 'sawtooth', gain: 0.14, drive: 3, delayS: impDelay + 0.55, detuneCents: 22 });
    // 160Hz lowpass 2.8s reverb tail (wet0.5)
    this.noiseBurst({ durationS: spec.tailDurationS, filterHz: 160, filterType: 'lowpass', gain: 0.30, delayS: impDelay + 0.4, attackS: 0.12, wet: spec.wetTail });
  }

  // M ウルト(黒雷帝中): 極雷絶滅 — 4s 終焉/虚無(沈黙→超低域一撃→長残響)
  // 改修: duckBgmOnly(-22,0.45,0.90)、サブ3層(22→8/32→12/48→18Hz)、
  //       落雷柱タイミング[0.82,1.36,2.0,2.82,3.5]でgain0.52、残響3.0s+余韻ドローン(55→80Hz saw 4.5s)
  gokuraiZetsumetsu(): void {
    this.heavy([['boom', 0.62, 0, 0.9], ['braam', 0.44], ['crash', 0.14], ['taiko', 0.3, 0.18, 0.75]], 12);
    this.duck(-22, 0.45, 0.90); // BGMを深く・長く沈める(duckBgmOnly相当)
    // サブ3層: 3段の超低域プレッシャー
    this.tone({ freq: 22, endFreq: 8,  durationS: 2.0, type: 'sine', gain: 0.56, drive: 14, curve: 'asym', delayS: 0.3 });
    this.tone({ freq: 32, endFreq: 12, durationS: 1.8, type: 'sine', gain: 0.48, drive: 12, curve: 'asym', delayS: 0.4 });
    this.tone({ freq: 48, endFreq: 18, durationS: 1.6, type: 'sine', gain: 0.40, drive: 10, curve: 'asym', delayS: 0.5 });
    // 5本の巨大落雷柱(タイミング更新・gain0.52)
    const boltTimes = [0.82, 1.36, 2.0, 2.82, 3.5];
    for (const d of boltTimes) {
      this.noiseBurst({ durationS: 0.04, filterHz: 3800, filterType: 'bandpass', q: 1.5, gain: 0.45, attackS: 0.002, delayS: d });
      this.tone({ freq: 35, endFreq: 10, durationS: 1.0, type: 'sine', gain: 0.52, drive: 8, curve: 'asym', delayS: d });
    }
    // 残響 3.0s(ロングテール拡張)
    this.noiseBurst({ durationS: 3.0, filterHz: 180, filterType: 'lowpass', gain: 0.28, delayS: 3.8, attackS: 0.3 });
    // 余韻ドローン(55→80Hz saw 4.5s: 終焉の低い唸り)
    this.tone({ freq: 55, endFreq: 80, durationS: 4.5, type: 'sawtooth', gain: 0.20, drive: 3, delayS: 3.6 });
  }

  // ── R33 黒雷帝 ambient pack ──────────────────────────────────────────────

  // 黒雷帝ブリンク転移音: バチッ(高域クラック)+変位音+遠雷ゴロ
  kokuraiBlinkTeleport(): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 228) return;
    this.flourish([['swing', -12, 0, 1.35], ['staffcharge', -14, 0, 0.8]]);
    // バチッ: 鋭い高域クラック
    this.noiseBurst({ durationS: 0.018, filterHz: 6800, filterType: 'bandpass', q: 3, gain: 0.55, attackS: 0.001 });
    // 変位音: ミッドの帯域スウィープ
    this.noiseBurst({ durationS: 0.12, filterHz: 2200, filterEndHz: 800, filterType: 'bandpass', q: 2, gain: 0.35 });
    // ゴロ小: 遠雷の低域尾
    this.tone({ freq: 65, endFreq: 28, durationS: 0.28, type: 'sine', gain: 0.30, drive: 5, curve: 'asym', delayS: 0.04 });
  }

  // 雷帝ブリンク転移音: 氷青版の鋭いクラック + 軽スウィープ + 短ゴロ
  raiteiBlinkTeleport(): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 228) return;
    this.flourish([['swing', -13, 0, 1.6], ['staffcharge', -14, 0, 1.3]]);
    // 高域クラック(氷青・黒雷帝より明るい音)
    this.noiseBurst({ durationS: 0.015, filterHz: 7200, filterType: 'bandpass', q: 4, gain: 0.42, attackS: 0.001 });
    // 変位スウィープ(明るめ)
    this.noiseBurst({ durationS: 0.10, filterHz: 2800, filterEndHz: 1200, filterType: 'bandpass', q: 2, gain: 0.28 });
    // 短ゴロ
    this.tone({ freq: 80, endFreq: 40, durationS: 0.20, type: 'sine', gain: 0.22, drive: 4, curve: 'asym', delayS: 0.03 });
  }

  // 黒雷帝発動の雷鳴3連: 近→近→遠(三連撃)
  kokuraiActivateThunder(): void {
    this.heavy([['boom', 0.5], ['boom', 0.34, 0.22, 1.1], ['taiko', 0.25, 0.55, 0.7]]);
    if (!this.ctx || !this.sfxBus) return;
    this.duck(-8, 0.1); // A4-F03
    // 1撃目: 即時・近距離クラック
    this.noiseBurst({ durationS: 0.025, filterHz: 5800, filterType: 'bandpass', q: 2, gain: 0.62, attackS: 0.001 });
    this.tone({ freq: 48, endFreq: 15, durationS: 0.55, type: 'sine', gain: 0.58, drive: 9, curve: 'asym' });
    // 2撃目: 0.22s後・近距離
    this.noiseBurst({ durationS: 0.022, filterHz: 5200, filterType: 'bandpass', q: 2, gain: 0.55, attackS: 0.001, delayS: 0.22 });
    this.tone({ freq: 52, endFreq: 18, durationS: 0.50, type: 'sine', gain: 0.50, drive: 8, curve: 'asym', delayS: 0.22 });
    // 3撃目: 0.55s後・遠雷ロール
    this.noiseBurst({ durationS: 0.8, filterHz: 200, filterType: 'lowpass', gain: 0.38, delayS: 0.55, attackS: 0.06 });
    this.tone({ freq: 38, endFreq: 14, durationS: 0.9, type: 'sine', gain: 0.32, drive: 5, curve: 'asym', delayS: 0.60 });
  }

  // 黒雷帝キル音レイヤー: 高域紫電クラック。3キル以上でace chord 雷版
  // 拡張: 魂ブーム(40→58Hz g0.20)+逆再生風スウィープ(180→3400Hz attack0.10)+streak≥3追加紫電
  kokuraiKillLayer(streak: number): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 228) return;
    // 高域クラック(紫電の細い亀裂音)
    this.noiseBurst({ durationS: 0.015, filterHz: 7500, filterType: 'bandpass', q: 4, gain: 0.22, attackS: 0.001, delayS: 0.03, bus: this.uiBus ?? undefined });
    // 魂ブーム(40→58Hz: 低域から魂が押し出される感覚)
    this.tone({ freq: 40, endFreq: 58, durationS: 0.25, type: 'sine', gain: 0.20, bus: this.uiBus ?? undefined });
    // 逆再生風スウィープ(180→3400Hz bandpass, attack0.10: エネルギーが湧き上がる感覚)
    this.noiseBurst({ durationS: 0.30, filterHz: 180, filterEndHz: 3400, filterType: 'bandpass', q: 1.5, gain: 0.15, attackS: 0.10, bus: this.uiBus ?? undefined });
    if (streak >= 3) {
      // マルチキル: 遠雷轟音を重ねる
      this.noiseBurst({ durationS: 0.025, filterHz: 4800, filterType: 'bandpass', q: 2, gain: 0.45, attackS: 0.001, delayS: 0.04, bus: this.uiBus ?? undefined });
      this.tone({ freq: 58, endFreq: 22, durationS: 0.45, type: 'sine', gain: 0.42, drive: 7, curve: 'asym', delayS: 0.04, bus: this.uiBus ?? undefined });
      // 黒雷版上昇アルペジオ(暗い和声で轟く)
      const freqs = [220, 277, 330, 440];
      for (let i = 0; i < freqs.length; i += 1) {
        this.tone({
          freq: freqs[i]!,
          endFreq: freqs[i]! * 0.70,
          durationS: 0.22 - i * 0.02,
          type: 'sawtooth',
          gain: 0.12 - i * 0.015,
          drive: 3,
          delayS: 0.06 + i * 0.045,
          bus: this.uiBus ?? undefined,
        });
      }
      // 追加紫電: より細く高い稲妻(9000Hz超高域・短い)
      this.noiseBurst({ durationS: 0.010, filterHz: 9000, filterType: 'bandpass', q: 8, gain: 0.18, attackS: 0.001, delayS: 0.08, bus: this.uiBus ?? undefined });
    }
  }

  // ── R53 帝王体験: キル柱tier差スティング/溜め段SFX/雷帝キルスティング ────────
  // M3配線: 黒雷キル時に kokuraiKillLayer(streak) と併せて撃破対象の bot.tier で呼ぶ。
  // normal=軽い追撃アクセントのみ(kokuraiKillLayerが主役)/elite=+金属的な輪撃/
  // boss=三連雷+世界罅の重低音(kokuraiteiKillColumn(pos,'boss')の三連柱と同期する設計)。
  kokuraiKillTierSting(tier: 'normal' | 'elite' | 'boss'): void {
    if (!this.ctx || !this.sfxBus) return;
    if (tier === 'elite') this.heavy([['taiko', 0.24, 0.02]], 4);
    else if (tier === 'boss') this.heavy([['boom', 0.46], ['braam', 0.32], ['boom', 0.3, 0.3, 1.1]], 10);
    if (this.liveVoices() > 225) return;
    if (tier === 'normal') {
      // 軽い紫電アクセント1本(通常キルの格は既存キルレイヤーが担う)
      this.noiseBurst({ durationS: 0.012, filterHz: 6500, filterType: 'bandpass', q: 5, gain: 0.12, attackS: 0.001, bus: this.uiBus ?? undefined });
      return;
    }
    if (tier === 'elite') {
      // 輪撃: 金属的リング(1200Hz)+中域ブーム — 精鋭を斬った手応え
      this.noiseBurst({ durationS: 0.02, filterHz: 5600, filterType: 'bandpass', q: 3, gain: 0.30, attackS: 0.001 });
      this.tone({ freq: 1200, endFreq: 880, durationS: 0.22, type: 'triangle', gain: 0.14, delayS: 0.02 });
      this.tone({ freq: 62, endFreq: 26, durationS: 0.4, type: 'sine', gain: 0.34, drive: 7, curve: 'asym', delayS: 0.02 });
      return;
    }
    // boss: 三連雷(0/0.14/0.30s)+世界罅の超低域(16→6Hz)+長い残響 — 世界が軋む
    this.duck(-9, 0.15, 0.5);
    const times = [0, 0.14, 0.30];
    for (let i = 0; i < times.length; i += 1) {
      const d = times[i]!;
      this.noiseBurst({ durationS: 0.022, filterHz: 5200 - i * 600, filterType: 'bandpass', q: 2.5, gain: 0.42 - i * 0.06, attackS: 0.001, delayS: d });
      this.tone({ freq: 50 - i * 6, endFreq: 16 - i * 3, durationS: 0.5, type: 'sine', gain: 0.42 - i * 0.05, drive: 8, curve: 'asym', delayS: d });
    }
    this.tone({ freq: 16, endFreq: 6, durationS: 1.1, type: 'sine', gain: 0.46, drive: 13, curve: 'asym', delayS: 0.34 });
    this.noiseBurst({ durationS: 1.4, filterHz: 170, filterType: 'lowpass', gain: 0.24, delayS: 0.5, attackS: 0.12, wet: 0.5 });
  }

  // 溜め段SFX(黒帝/雷帝/黒雷帝の溜め攻撃)。M3配線: 溜め経過が段閾値(0.5/1.2/2.2s)を
  // 跨いだ瞬間に stage=1/2/3 で1回ずつ呼ぶ(毎フレーム呼ばない)。
  emperorChargeStage(stage: 1 | 2 | 3): void {
    if (!this.ctx || !this.sfxBus) return;
    if (stage === 1) this.heavy([['taiko', 0.18, 0, 1.3]], 0);
    else if (stage === 2) this.heavy([['taiko', 0.25, 0, 1.05], ['brass', 0.1, 0, 1.33]], 0);
    else this.heavy([['boom', 0.3], ['braam', 0.22], ['crash', 0.08]], 5);
    if (this.liveVoices() > 228) return;
    if (stage === 1) {
      // 低い帯電ブリップ: 力が刀に集まり始める
      this.tone({ freq: 200, endFreq: 300, durationS: 0.14, type: 'sine', gain: 0.15, drive: 3 });
      return;
    }
    if (stage === 2) {
      // 中域アーク+上昇トーン: 満ちる
      this.noiseBurst({ durationS: 0.03, filterHz: 2800, filterType: 'bandpass', q: 3, gain: 0.22, attackS: 0.002 });
      this.tone({ freq: 300, endFreq: 450, durationS: 0.18, type: 'triangle', gain: 0.16, drive: 3, delayS: 0.01 });
      return;
    }
    // stage3 黒雷・天壊: 明るい上昇サープ+超高域シマー+サブの膨張 — 天へ掲げる
    this.tone({ freq: 400, endFreq: 1400, durationS: 0.5, type: 'sawtooth', gain: 0.18, drive: 4, curve: 'tanh', attackS: 0.05 });
    this.noiseBurst({ durationS: 0.35, filterHz: 5200, filterEndHz: 9000, filterType: 'bandpass', q: 2, gain: 0.12, attackS: 0.08 });
    this.tone({ freq: 40, endFreq: 58, durationS: 0.6, type: 'sine', gain: 0.28, drive: 6, curve: 'asym' });
  }

  // 雷帝キルスティング(相対的底上げ): 氷青の小型柱 — 結晶的なピング+冷たい短音+小サブ。
  // M3配線: 雷帝(非黒雷帝)状態でのキル時に呼ぶ(effects.raiteiKillColumn系と対)。
  raiteiKillSting(): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 228) return;
    this.flourish([['staffcharge', -17, 0, 1.5]]);
    this.noiseBurst({ durationS: 0.014, filterHz: 5200, filterType: 'bandpass', q: 6, gain: 0.20, attackS: 0.001, bus: this.uiBus ?? undefined });
    this.tone({ freq: 880, endFreq: 660, durationS: 0.16, type: 'triangle', gain: 0.08, delayS: 0.02, bus: this.uiBus ?? undefined });
    this.tone({ freq: 70, endFreq: 40, durationS: 0.22, type: 'sine', gain: 0.15, drive: 4, curve: 'asym', delayS: 0.02, bus: this.uiBus ?? undefined });
  }

  // 黒雷帝常時遠雷: 距離減衰した遠雷ランブル(pan=方位、0=中央)
  rumbleDistantThunder(pan: number): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 225) return;
    const g = 0.10 + this.rng() * 0.06;
    // 落雷クラック(遠距離=高域減衰)
    this.noiseBurst({ durationS: 0.022, filterHz: 2800, filterType: 'bandpass', q: 2, gain: g * 0.50, pan });
    // 低域ランブル
    this.noiseBurst({ durationS: 0.8, filterHz: 120, filterType: 'lowpass', gain: g * 0.80, pan, attackS: 0.05, wet: 0.3 });
    this.tone({ freq: 50, endFreq: 20, durationS: 0.7, type: 'sine', gain: g * 0.70, drive: 6, curve: 'asym', delayS: 0.03 });
  }

  // 黒雷帝の遠雷アンビエンス開始(3-7s 間欠スケジューラ。trial=true なら即時1発再生)
  startKokuraiThunder(): void {
    if (this._kokuraiThunderActive) return;
    this._kokuraiThunderActive = true;
    this._scheduleKokuraiThunder();
  }

  // 黒雷帝の遠雷アンビエンス停止
  stopKokuraiThunder(): void {
    this._kokuraiThunderActive = false;
    if (this._kokuraiThunderTimer) {
      clearTimeout(this._kokuraiThunderTimer);
      this._kokuraiThunderTimer = 0;
    }
  }

  // ポーズ時タイマー一時停止(フラグはそのまま)
  pauseKokuraiThunder(): void {
    if (this._kokuraiThunderTimer) {
      clearTimeout(this._kokuraiThunderTimer);
      this._kokuraiThunderTimer = 0;
    }
  }

  // ポーズ解除後タイマー再開
  resumeKokuraiThunder(): void {
    if (this._kokuraiThunderActive && !this._kokuraiThunderTimer) {
      this._scheduleKokuraiThunder();
    }
  }

  private _scheduleKokuraiThunder(): void {
    if (!this._kokuraiThunderActive || typeof window === 'undefined') return;
    const delayMs = (3 + this.rng() * 4) * 1000; // 3-7s
    this._kokuraiThunderTimer = window.setTimeout(() => {
      this._kokuraiThunderTimer = 0;
      this._fireKokuraiThunderTick();
      this._scheduleKokuraiThunder();
    }, delayMs);
  }

  private _fireKokuraiThunderTick(): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.liveVoices() > 225) return;
    const pan = (this.rng() * 2 - 1) * 0.75;
    this.noiseBurst({ durationS: 0.6, filterHz: 180, filterType: 'lowpass', gain: 0.06, pan, attackS: 0.08, wet: 0.25 });
    this.tone({ freq: 52, endFreq: 22, durationS: 0.55, type: 'sine', gain: 0.05, drive: 3, curve: 'asym', delayS: 0.02 });
  }

  // ── R33 黒雷帝 ambient pack ここまで ──────────────────────────────────────

  // ── 黒帝オーラ心臓音ループ ────────────────────────────────────────────────
  // 黒帝モード中、1.1-1.5s間隔で鼓動2打+低ハム。ambBus経由(コンプ迂回)。
  setDarkEmperorAura(active: boolean): void {
    if (active === this._darkEmperorAuraActive) return;
    this._darkEmperorAuraActive = active;
    if (active) {
      this.prepareEmperor();
      this._scheduleBlackEmperorHeartbeat();
    } else {
      if (this._darkEmperorAuraTimer) {
        clearTimeout(this._darkEmperorAuraTimer);
        this._darkEmperorAuraTimer = 0;
      }
    }
  }

  private _scheduleBlackEmperorHeartbeat(): void {
    if (!this._darkEmperorAuraActive || typeof window === 'undefined') return;
    const spec = DARK_EMPEROR_AURA_SPEC;
    const intervalMs = (spec.intervalMinS + this.rng() * (spec.intervalMaxS - spec.intervalMinS)) * 1000;
    this._darkEmperorAuraTimer = window.setTimeout(() => {
      this._darkEmperorAuraTimer = 0;
      this._fireBlackEmperorHeartbeat();
      this._scheduleBlackEmperorHeartbeat();
    }, intervalMs);
  }

  private _fireBlackEmperorHeartbeat(): void {
    if (!this.ctx || !this.ambBus) return;
    const spec = DARK_EMPEROR_AURA_SPEC;
    // 1拍目
    this.tone({ freq: spec.beat1FreqHz, endFreq: spec.beat1EndHz, durationS: 0.22, type: 'sine', gain: spec.beat1Gain, drive: spec.beat1Drive, curve: 'asym', bus: this.ambBus });
    // 2拍目(0.20s後: 少し弱め)
    this.tone({ freq: spec.beat1FreqHz * 0.90, endFreq: spec.beat1EndHz * 0.85, durationS: 0.18, type: 'sine', gain: spec.beat1Gain * 0.70, drive: spec.beat1Drive, curve: 'asym', delayS: spec.beat2DelayS, bus: this.ambBus });
    // 低いハム(55Hz 0.6s持続)
    this.tone({ freq: 55, durationS: 0.6, type: 'sine', gain: 0.06, attackS: 0.05, bus: this.ambBus });
  }

  // ── 雷帝オーラ: ハイパスのこぎり+LFO変調。ambBus経由。 ──────────────────
  // setRaiteiAura(true)でノードを生成しloop開始, false で全停止+disconnect。
  setRaiteiAura(active: boolean): void {
    if (!this.ctx || !this.ambBus) return;
    // 停止: 既存ノードを全て切る
    for (const n of this._raiteiAuraOscNodes) { try { n.stop(); } catch { /* already stopped */ } }
    this._raiteiAuraOscNodes = [];
    for (const n of this._raiteiAuraAllNodes) { try { n.disconnect(); } catch { /* already disconnected */ } }
    this._raiteiAuraAllNodes = [];
    this._raiteiAuraOut = null;
    if (!active) return;
    this.prepareEmperor();
    const ctx = this.ctx;
    const spec = RAITEI_AURA_SPEC;
    const out = ctx.createGain();
    out.connect(this.ambBus);
    this._raiteiAuraOut = out;
    this._raiteiAuraAllNodes.push(out);
    // LFO (0.28Hz sine)
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = spec.lfoHz;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.006; // lfo depth for gain modulation
    lfo.connect(lfoGain);
    this._raiteiAuraOscNodes.push(lfo);
    this._raiteiAuraAllNodes.push(lfo, lfoGain);
    // Layer 1: 220Hz saw → HPF 9000Hz → gain 0.016
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = spec.osc1Hz;
    const hpf1 = ctx.createBiquadFilter();
    hpf1.type = 'highpass';
    hpf1.frequency.value = spec.osc1HpHz;
    const g1 = ctx.createGain();
    g1.gain.value = spec.osc1Gain;
    lfoGain.connect(g1.gain);
    osc1.connect(hpf1);
    hpf1.connect(g1);
    g1.connect(out);
    osc1.start();
    this._raiteiAuraOscNodes.push(osc1);
    this._raiteiAuraAllNodes.push(hpf1, g1);
    // Layer 2: 330Hz saw → HPF 11000Hz → gain 0.009
    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.value = spec.osc2Hz;
    const hpf2 = ctx.createBiquadFilter();
    hpf2.type = 'highpass';
    hpf2.frequency.value = spec.osc2HpHz;
    const g2 = ctx.createGain();
    g2.gain.value = spec.osc2Gain;
    lfoGain.connect(g2.gain);
    osc2.connect(hpf2);
    hpf2.connect(g2);
    g2.connect(out);
    osc2.start();
    this._raiteiAuraOscNodes.push(osc2);
    this._raiteiAuraAllNodes.push(hpf2, g2);
    // start LFO
    lfo.start();
  }

  // ── R33 Sランク武器サウンド ───────────────────────────────────────────────
  // 月光弓 発射音: 弦解放スラップ(hi-pass噪音) + 矢風切りsweep の2層。
  // BOW_RELEASE_SPEC の値と一致させること。
  bowRelease(): void {
    if (this.baked?.special('bow', -8, { duckDb: 3 })) return;
    if (this.liveVoices() > 225) return;
    // 弦スラップ(hi-pass)
    this.noiseBurst({
      durationS: BOW_RELEASE_SPEC.slapDurationS,
      filterHz: BOW_RELEASE_SPEC.stringSlapHz,
      filterType: 'highpass',
      gain: BOW_RELEASE_SPEC.slapGain,
      attackS: 0.001,
    });
    // 矢風切りsweep
    this.noiseBurst({
      durationS: BOW_RELEASE_SPEC.windDurationS,
      filterHz: BOW_RELEASE_SPEC.windStartHz,
      filterEndHz: BOW_RELEASE_SPEC.windEndHz,
      filterType: 'bandpass',
      q: 1.2,
      gain: BOW_RELEASE_SPEC.windGain,
      delayS: 0.008,
    });
    // 琴・箏の三角波余韻(440/660/880Hz) + 月光パッド + シマー
    const kotoFreqs = [440, 660, 880] as const;
    for (let i = 0; i < kotoFreqs.length; i += 1) {
      this.tone({ freq: kotoFreqs[i]!, durationS: 0.45 - i * 0.08, type: 'triangle', gain: 0.06 - i * 0.015, delayS: 0.01 + i * 0.01, wet: 0.25 });
    }
    this.tone({ freq: 220, durationS: 0.6, type: 'sine', gain: 0.08, delayS: 0.02, wet: 0.30 });
    this.noiseBurst({ durationS: 0.5, filterHz: 7500, filterType: 'highpass', gain: 0.04, delayS: 0.015, attackS: 0.10, wet: 0.40 });
  }

  // 風神扇 スイング音: 広域bandpass+ノイズsweep。FAN_WHOOSH_SPEC の値と一致させること。
  fanWhoosh(): void {
    if (this.baked?.special('fan', -8, { duckDb: 3 })) return;
    if (this.liveVoices() > 225) return;
    this.noiseBurst({
      durationS: FAN_WHOOSH_SPEC.durationS,
      filterHz: FAN_WHOOSH_SPEC.startHz,
      filterEndHz: FAN_WHOOSH_SPEC.endHz,
      filterType: FAN_WHOOSH_SPEC.filterType,
      q: FAN_WHOOSH_SPEC.q,
      gain: FAN_WHOOSH_SPEC.gain,
      attackS: 0.004,
    });
    // 低域エア補強
    this.noiseBurst({
      durationS: FAN_WHOOSH_SPEC.durationS * 0.7,
      filterHz: 200,
      filterType: 'lowpass',
      gain: 0.12,
      delayS: 0.02,
    });
  }

  // 修羅 ミニガン スピンアップ/ダウン。up=true でスピンアップ、up=false でスピンダウン。
  // MINIGUN_SPIN_SPEC の値と一致させること。
  minigunSpin(up: boolean): void {
    if (this.baked?.special(up ? 'spinup' : 'spindown', -17, { cat: 'foley', priority: 7 })) return;
    if (this.liveVoices() > 225) return;
    const startHz = up ? MINIGUN_SPIN_SPEC.droneStartHz : MINIGUN_SPIN_SPEC.droneDownStartHz;
    const endHz = up ? MINIGUN_SPIN_SPEC.droneEndHz : MINIGUN_SPIN_SPEC.droneDownEndHz;
    // sawtoothドローン: 回転数を模倣
    this.tone({
      freq: startHz,
      endFreq: endHz,
      durationS: MINIGUN_SPIN_SPEC.droneDurationS,
      type: 'sawtooth',
      gain: MINIGUN_SPIN_SPEC.droneGain,
      drive: 3,
      curve: 'asym',
      attackS: 0.05,
    });
    // ブレードノイズ(hi-pass): 金属バレル摩擦感
    this.noiseBurst({
      durationS: MINIGUN_SPIN_SPEC.bladeDurationS,
      filterHz: MINIGUN_SPIN_SPEC.bladeHz,
      filterType: 'highpass',
      gain: MINIGUN_SPIN_SPEC.bladeGain,
      attackS: 0.04,
    });
  }

  // ── R33 特殊武器 audio ────────────────────────────────────────────────────

  /** 月光弓 チャージ中の弦テンション音 (charge01: 0→1) */
  bowStringTension(charge01: number): void {
    if (this.baked?.special('bowdraw', -22 + charge01 * 7, { rate: 0.85 + charge01 * 0.6, cat: 'foley', priority: 6 })) return;
    if (this.liveVoices() > 225) return;
    const freq = 420 + charge01 * 860;
    this.tone({ freq, endFreq: freq * 0.92, durationS: 0.18, type: 'triangle', gain: 0.06 + charge01 * 0.12 });
  }

  /** 天雷杖 チャージ中の放電チック音 (charge01: 0→1) */
  staffChargeTick(charge01: number): void {
    if (this.baked?.special('staffcharge', -22 + charge01 * 8, { rate: 0.8 + charge01 * 0.9, cat: 'foley', priority: 6 })) return;
    if (this.liveVoices() > 225) return;
    const f = 900 + charge01 * 1400;
    this.noiseBurst({ durationS: 0.05, filterHz: f, filterType: 'bandpass', q: 2, gain: 0.07 + charge01 * 0.1, attackS: 0.002 });
    this.tone({ freq: 80 + charge01 * 200, endFreq: 40, durationS: 0.1, type: 'sawtooth', gain: 0.06, drive: 4 });
  }

  /** 天雷杖 着弾/AoE 爆発音 */
  staffImpact(): void {
    if (this.baked?.special('staffhit', -6, { cat: 'expl', duckDb: 8 })) {
      this.duck(-6, 0.12);
      return;
    }
    if (this.liveVoices() > 225) return;
    this.duck(-6, 0.12);
    this.tone({ freq: 55, endFreq: 18, durationS: 0.5, type: 'sine', gain: 0.55, drive: 7, curve: 'asym' });
    this.noiseBurst({ durationS: 0.35, filterHz: 6000, filterType: 'highpass', gain: 0.38 });
    this.tone({ freq: 220, endFreq: 60, durationS: 0.38, type: 'sawtooth', gain: 0.25, drive: 5, delayS: 0.04 });
  }

  /** 蜃気楼 ビーム発射音 (高周波チャージ→放電) */
  beamFire(): void {
    if (this.baked?.special('beam', -9, { duckDb: 4 })) return;
    if (this.liveVoices() > 225) return;
    this.tone({ freq: 1800, endFreq: 4200, durationS: 0.06, type: 'sawtooth', gain: 0.18, drive: 3 });
    this.noiseBurst({ durationS: 0.09, filterHz: 3500, filterType: 'bandpass', q: 4, gain: 0.22 });
    this.tone({ freq: 900, endFreq: 200, durationS: 0.12, type: 'sine', gain: 0.14, delayS: 0.06 });
  }

  /** 万刃 投擲。火薬を使わない、風を切る音と金属の唸り */
  shurikenThrow(): void {
    this.lastShotS = this.ctx?.currentTime ?? 0;
    if (!this.baked?.whizz(0.18, 0.35)) {
      this.noiseBurst({ durationS: 0.07, filterHz: 2600, filterEndHz: 900, filterType: 'bandpass', q: 2, gain: 0.2 });
    }
    this.baked?.gear('move', -20);
    this.tone({ freq: 3100, endFreq: 2300, durationS: 0.07, type: 'triangle', gain: 0.06, attackS: 0.002 });
  }

  /** 万刃 命中金属スパーク音 */
  shurikenHit(): void {
    if (this.baked?.special('shuriken', -14, { cat: 'impact', priority: 6 })) return;
    if (this.liveVoices() > 225) return;
    this.noiseBurst({ durationS: 0.06, filterHz: 4800, filterType: 'highpass', gain: 0.22 });
    this.tone({ freq: 1100, endFreq: 400, durationS: 0.08, type: 'triangle', gain: 0.12 });
  }

  // 溜め攻撃チック: charge01(0..1)に応じて上昇するパルス
  chargeAttackTick(charge01: number): void {
    if (this.liveVoices() > 225) return;
    const f = 80 + charge01 * 320;
    const g = 0.08 + charge01 * 0.18;
    this.tone({ freq: f, endFreq: f * 1.4, durationS: 0.12, type: 'sine', gain: g, drive: 2 + charge01 * 4 });
    if (charge01 > 0.5) {
      this.noiseBurst({ durationS: 0.08, filterHz: 1200 + charge01 * 2800, filterType: 'bandpass', q: 3, gain: g * 0.5, attackS: 0.002 });
    }
  }

  // 溜め攻撃解放: 超横斬り放出音(darkSlash の3倍スケール)
  chargeAttackRelease(): void {
    this.heavy([['boom', 0.34], ['taiko', 0.22, 0, 1.1]], 6);
    this.duck(-8, 0.1); // A4-F03
    // 超低域ブーム
    this.tone({ freq: 35, endFreq: 10, durationS: 0.55, type: 'sine', gain: 0.72, drive: 9, curve: 'asym' });
    // 横斬りの巨大な風切り(下降スウィープ)
    this.noiseBurst({ durationS: 0.5, filterHz: 4500, filterType: 'bandpass', filterEndHz: 180, gain: 0.62 });
    this.noiseBurst({ durationS: 0.7, filterHz: 280,  filterType: 'lowpass',                  gain: 0.55, delayS: 0.06 });
    // 金属共鳴余韻
    this.tone({ freq: 160, endFreq: 50, durationS: 0.5, type: 'triangle', gain: 0.28, delayS: 0.05 });
    // 暗帝気配(低い唸り)
    this.tone({ freq: 48, endFreq: 28, durationS: 0.8, type: 'sawtooth', gain: 0.2, drive: 3, delayS: 0.1 });
  }

  // ─── R34 特殊武器溜め/ウルト音 ──────────────────────────────────────────

  /** 千刃嵐: 金属風切り+カオスノイズ */
  banjinStormSound(): void {
    this.heavy([['taiko', 0.28], ['crash', 0.09, 0.04]], 6);
    if (this.liveVoices() > 225) return;
    this.duck(-6, 0.15);
    this.noiseBurst({ durationS: BANJIN_STORM_SPEC.metalDurationS, filterHz: BANJIN_STORM_SPEC.metalHz, filterType: 'highpass', gain: BANJIN_STORM_SPEC.metalGain });
    this.noiseBurst({ durationS: BANJIN_STORM_SPEC.wooshDurationS, filterHz: BANJIN_STORM_SPEC.wooshHz, filterType: 'bandpass', filterEndHz: BANJIN_STORM_SPEC.wooshEndHz, gain: BANJIN_STORM_SPEC.wooshGain, delayS: 0.04 });
    this.tone({ freq: 280, endFreq: 80, durationS: 0.3, type: 'triangle', gain: 0.22, delayS: 0.06 });
  }

  /** 満月の矢: 荘厳な弦音+月光柱+ノヴァ衝撃+琴余韻+月光パッド+シマー */
  gekkouFullMoonSound(): void {
    this.heavy([['boom', 0.3, 0.12], ['brass', 0.1, 0, 2], ['brass', 0.08, 0, 3]], 5);
    if (this.liveVoices() > 225) return;
    this.duck(-5, 0.1);
    this.noiseBurst({ durationS: GEKKOU_FULL_MOON_SPEC.stringDurationS, filterHz: GEKKOU_FULL_MOON_SPEC.stringHz, filterType: 'bandpass', q: 3.5, gain: GEKKOU_FULL_MOON_SPEC.stringGain });
    this.tone({ freq: GEKKOU_FULL_MOON_SPEC.pillarFreqHz, endFreq: GEKKOU_FULL_MOON_SPEC.pillarEndFreqHz, durationS: GEKKOU_FULL_MOON_SPEC.pillarDurationS, type: 'sine', gain: GEKKOU_FULL_MOON_SPEC.pillarGain, delayS: 0.05 });
    this.tone({ freq: GEKKOU_FULL_MOON_SPEC.novaFreqHz, endFreq: 60, durationS: GEKKOU_FULL_MOON_SPEC.novaDurationS, type: 'sine', gain: GEKKOU_FULL_MOON_SPEC.novaGain, drive: 2, delayS: 0.6 });
    // 琴・箏の三角波余韻(440/660/880Hz) + 月光パッド + シマー
    const kotoFreqs = [440, 660, 880] as const;
    for (let i = 0; i < kotoFreqs.length; i += 1) {
      this.tone({ freq: kotoFreqs[i]!, durationS: 0.65 - i * 0.10, type: 'triangle', gain: 0.08 - i * 0.02, delayS: 0.02 + i * 0.01, wet: 0.30 });
    }
    this.tone({ freq: 220, durationS: 0.9, type: 'sine', gain: 0.10, delayS: 0.05, wet: 0.35 });
    this.noiseBurst({ durationS: 0.8, filterHz: 7500, filterType: 'highpass', gain: 0.05, delayS: 0.06, attackS: 0.15, wet: 0.45 });
  }

  /** 大颶風: 嵐の低域ドローン+ガスト+地鳴りロール+detuned第2風+高空の怒り */
  fujinTyphoonSound(): void {
    this.heavy([['boom', 0.32], ['riser', 0.08]], 6);
    if (this.liveVoices() > 225) return;
    this.duck(-5, 0.2);
    // 既存: メインストーム
    this.tone({ freq: FUJIN_TYPHOON_SPEC.stormLowHz, endFreq: FUJIN_TYPHOON_SPEC.stormHighHz, durationS: FUJIN_TYPHOON_SPEC.stormDurationS, type: 'sawtooth', gain: FUJIN_TYPHOON_SPEC.stormGain, drive: 3 });
    // 既存: ガスト
    this.noiseBurst({ durationS: FUJIN_TYPHOON_SPEC.gustDurationS, filterHz: FUJIN_TYPHOON_SPEC.gustHz, filterType: 'bandpass', filterEndHz: FUJIN_TYPHOON_SPEC.gustEndHz, gain: FUJIN_TYPHOON_SPEC.gustGain, delayS: 0.05 });
    // 地鳴りロール(超低域ランブル)
    this.noiseBurst({ durationS: 1.0, filterHz: 55, filterType: 'lowpass', gain: 0.32, attackS: 0.10 });
    this.tone({ freq: 40, endFreq: 20, durationS: 0.9, type: 'sine', gain: 0.24, drive: 5, curve: 'asym', delayS: 0.05 });
    // detuned第2風(位相の違う第2レイヤー)
    this.tone({ freq: Math.round(FUJIN_TYPHOON_SPEC.stormLowHz * 1.07), endFreq: Math.round(FUJIN_TYPHOON_SPEC.stormHighHz * 0.95), durationS: FUJIN_TYPHOON_SPEC.stormDurationS * 0.8, type: 'sawtooth', gain: FUJIN_TYPHOON_SPEC.stormGain * 0.5, drive: 2, delayS: 0.12, detuneCents: 18 });
    // 高空の怒り(高域の切り裂く嵐)
    this.noiseBurst({ durationS: 0.7, filterHz: 5500, filterType: 'highpass', gain: 0.18, delayS: 0.08, attackS: 0.06 });
  }

  /** 大業火弾: 低域ブーム+クラックル */
  gouenBlastSound(): void {
    this.heavy([['boom', 0.52], ['taiko', 0.26, 0, 0.8]], 10);
    if (this.liveVoices() > 225) return;
    this.duck(-9, 0.2);
    this.tone({ freq: GOUEN_BLAST_SPEC.boomFreqHz, endFreq: GOUEN_BLAST_SPEC.boomEndFreqHz, durationS: GOUEN_BLAST_SPEC.boomDurationS, type: 'sine', gain: GOUEN_BLAST_SPEC.boomGain, drive: 8 });
    this.noiseBurst({ durationS: GOUEN_BLAST_SPEC.crackleDurationS, filterHz: GOUEN_BLAST_SPEC.crackleHz, filterType: 'bandpass', gain: GOUEN_BLAST_SPEC.crackleGain, delayS: 0.04 });
    this.noiseBurst({ durationS: 0.8, filterHz: 380, filterType: 'lowpass', gain: 0.44, delayS: 0.08 });
  }

  /** 天罰: 連続雷鳴(3打) */
  tenraiTenbatsuSound(): void {
    this.heavy([['boom', 0.36], ['boom', 0.34, 0.5], ['boom', 0.4, 1.0, 0.85]], 7);
    if (this.liveVoices() > 225) return;
    this.duck(-7, 0.3);
    for (let i = 0; i < 3; i++) {
      const delay = i * 0.5;
      this.tone({ freq: TENRAI_TENBATSU_SPEC.thunderFreqHz, endFreq: TENRAI_TENBATSU_SPEC.thunderEndHz, durationS: TENRAI_TENBATSU_SPEC.thunderDurationS, type: 'sine', gain: TENRAI_TENBATSU_SPEC.thunderGain, drive: 6, delayS: delay });
      this.noiseBurst({ durationS: TENRAI_TENBATSU_SPEC.crackDurationS, filterHz: TENRAI_TENBATSU_SPEC.crackHz, filterType: 'bandpass', gain: TENRAI_TENBATSU_SPEC.crackGain, delayS: delay + 0.01 });
    }
  }

  /** 千里眼閃: 高周波上昇sweep */
  shinkirouSweepSound(): void {
    this.heavy([['riser', 0.1], ['taiko', 0.16, 0.5, 1.4]], 3);
    if (this.liveVoices() > 225) return;
    this.duck(-4, 0.1);
    this.noiseBurst({
      durationS: SHINKIROU_SWEEP_SPEC.durationS,
      filterHz: SHINKIROU_SWEEP_SPEC.startHz,
      filterEndHz: SHINKIROU_SWEEP_SPEC.endHz,
      filterType: SHINKIROU_SWEEP_SPEC.filterType,
      q: SHINKIROU_SWEEP_SPEC.q,
      gain: SHINKIROU_SWEEP_SPEC.gain,
    });
    this.tone({ freq: 480, endFreq: 1200, durationS: 0.5, type: 'sine', gain: 0.14 });
  }

  /** 阿修羅連撃: 連射帯域ノイズ+低域パルス */
  shuraRampageSound(): void {
    this.heavy([['taiko', 0.3], ['taiko', 0.24, 0.16, 1.15], ['taiko', 0.28, 0.32, 0.9]], 6);
    if (this.liveVoices() > 225) return;
    this.duck(-6, 0.2);
    this.noiseBurst({ durationS: SHURA_RAMPAGE_SPEC.rapidDurationS, filterHz: SHURA_RAMPAGE_SPEC.rapidHz, filterType: 'bandpass', gain: SHURA_RAMPAGE_SPEC.rapidGain });
    this.tone({ freq: SHURA_RAMPAGE_SPEC.bassFreqHz, endFreq: SHURA_RAMPAGE_SPEC.bassEndFreqHz, durationS: SHURA_RAMPAGE_SPEC.bassDurationS, type: 'sine', gain: SHURA_RAMPAGE_SPEC.bassGain, drive: 5 });
  }

  /** 影分身・万刃繚乱: 分身召喚+手裏剣嵐音 */
  banjinKagemaiSound(): void {
    this.heavy([['braam', 0.24], ['taiko', 0.22, 0.3]], 8);
    if (this.liveVoices() > 225) return;
    this.duck(-8, 0.5);
    this.tone({ freq: BANJIN_KAGEMAI_SPEC.shadowFreqHz, endFreq: BANJIN_KAGEMAI_SPEC.shadowEndHz, durationS: BANJIN_KAGEMAI_SPEC.shadowDurationS, type: 'sawtooth', gain: BANJIN_KAGEMAI_SPEC.shadowGain, drive: 5 });
    this.noiseBurst({ durationS: BANJIN_KAGEMAI_SPEC.shurikenDurationS, filterHz: BANJIN_KAGEMAI_SPEC.shurikenHz, filterType: 'highpass', gain: BANJIN_KAGEMAI_SPEC.shurikenGain, delayS: 0.3 });
  }

  /** 月落とし: 落下sweep→衝撃ブーム */
  gekkouTsukiotoshiSound(): void {
    this.heavy([['riser', 0.08], ['boom', 0.64, 1.0, 0.85], ['braam', 0.32, 1.0], ['crash', 0.1, 1.0]], 9);
    if (this.liveVoices() > 225) return;
    this.duck(-9, 0.4);
    this.tone({ freq: GEKKOU_TSUKIOTOSHI_SPEC.fallFreqHz, endFreq: GEKKOU_TSUKIOTOSHI_SPEC.fallEndHz, durationS: GEKKOU_TSUKIOTOSHI_SPEC.fallDurationS, type: 'sine', gain: GEKKOU_TSUKIOTOSHI_SPEC.fallGain });
    this.tone({ freq: GEKKOU_TSUKIOTOSHI_SPEC.impactFreqHz, endFreq: GEKKOU_TSUKIOTOSHI_SPEC.impactEndHz, durationS: GEKKOU_TSUKIOTOSHI_SPEC.impactDurationS, type: 'sine', gain: GEKKOU_TSUKIOTOSHI_SPEC.impactGain, drive: 8, delayS: 1.0 });
    this.noiseBurst({ durationS: 0.7, filterHz: 800, filterType: 'lowpass', gain: 0.48, delayS: 1.0 });
  }

  /** 神風・天空舞: マップ嵐ドローン+渦音 */
  fujinKamikazeSound(): void {
    this.heavy([['braam', 0.3], ['riser', 0.09]], 7);
    if (this.liveVoices() > 225) return;
    this.duck(-7, 0.8);
    this.tone({ freq: FUJIN_KAMIKAZE_SPEC.maelstromLowHz, endFreq: FUJIN_KAMIKAZE_SPEC.maelstromHighHz, durationS: FUJIN_KAMIKAZE_SPEC.maelstromDurationS, type: 'sawtooth', gain: FUJIN_KAMIKAZE_SPEC.maelstromGain, drive: 4 });
    this.noiseBurst({ durationS: FUJIN_KAMIKAZE_SPEC.vortexDurationS, filterHz: FUJIN_KAMIKAZE_SPEC.vortexHz, filterType: 'bandpass', filterEndHz: FUJIN_KAMIKAZE_SPEC.vortexEndHz, gain: FUJIN_KAMIKAZE_SPEC.vortexGain, delayS: 0.1 });
  }

  /** 業火滅世: 業火低域+炎噴出 */
  gouenMesseSound(): void {
    this.heavy([['boom', 0.56], ['braam', 0.38, 0.05], ['crash', 0.1], ['boom', 0.4, 0.6, 0.8]], 10);
    if (this.liveVoices() > 225) return;
    this.duck(-9, 0.8);
    this.tone({ freq: GOUEN_MESSE_SPEC.infernoFreqHz, endFreq: GOUEN_MESSE_SPEC.infernoEndHz, durationS: GOUEN_MESSE_SPEC.infernoDurationS, type: 'sawtooth', gain: GOUEN_MESSE_SPEC.infernoGain, drive: 7 });
    this.noiseBurst({ durationS: GOUEN_MESSE_SPEC.blazeDurationS, filterHz: GOUEN_MESSE_SPEC.blazeHz, filterType: 'bandpass', filterEndHz: GOUEN_MESSE_SPEC.blazeEndHz, gain: GOUEN_MESSE_SPEC.blazeGain, delayS: 0.15 });
  }

  /** 神鳴八雷: 8重落雷音(時差12連打) */
  tenraiHachiraiSound(): void {
    this.heavy(Array.from({ length: 8 }, (_, i) => ['boom', 0.24 + 0.08 * (i % 2), i * TENRAI_HACHIRAI_SPEC.staggerS, 1.1] as const), 9);
    if (this.liveVoices() > 225) return;
    this.duck(-9, 0.6);
    for (let i = 0; i < 8; i++) {
      const delay = i * TENRAI_HACHIRAI_SPEC.staggerS;
      this.tone({ freq: TENRAI_HACHIRAI_SPEC.thunderFreqHz, endFreq: TENRAI_HACHIRAI_SPEC.thunderEndHz, durationS: TENRAI_HACHIRAI_SPEC.thunderDurationS, type: 'sine', gain: TENRAI_HACHIRAI_SPEC.thunderGain * (0.7 + 0.3 * (i % 2)), drive: 7, delayS: delay });
      this.noiseBurst({ durationS: TENRAI_HACHIRAI_SPEC.crackDurationS, filterHz: TENRAI_HACHIRAI_SPEC.crackHz, filterType: 'bandpass', gain: TENRAI_HACHIRAI_SPEC.crackGain, delayS: delay + 0.005 });
    }
  }

  /** 虚像世界: 時間逆転上昇+シマー(NOT postfx) */
  shinkirouKyozouSound(): void {
    this.heavy([['riser', 0.1], ['crash', 0.07, 0.2, 0.8]], 4);
    if (this.liveVoices() > 225) return;
    this.duck(-5, 0.5);
    this.tone({ freq: SHINKIROU_KYOZOU_SPEC.reverseFreqHz, endFreq: SHINKIROU_KYOZOU_SPEC.reverseEndHz, durationS: SHINKIROU_KYOZOU_SPEC.reverseDurationS, type: 'sine', gain: SHINKIROU_KYOZOU_SPEC.reverseGain });
    this.noiseBurst({ durationS: SHINKIROU_KYOZOU_SPEC.shimmerDurationS, filterHz: SHINKIROU_KYOZOU_SPEC.shimmerHz, filterEndHz: SHINKIROU_KYOZOU_SPEC.shimmerEndHz, filterType: 'bandpass', q: 2, gain: SHINKIROU_KYOZOU_SPEC.shimmerGain, delayS: 0.2 });
  }

  /** 阿修羅降臨: 太鼓連打+皮鳴り+ひっきり音+最終打後の「シャン」+共鳴ドローン */
  shuraKourinSound(): void {
    this.heavy([...Array.from({ length: SHURA_KOURIN_SPEC.taikoCount }, (_, i) => ['taiko', 0.3, i * SHURA_KOURIN_SPEC.taikoStepS, 0.85] as const), ['braam', 0.32, SHURA_KOURIN_SPEC.taikoCount * SHURA_KOURIN_SPEC.taikoStepS]], 9);
    if (this.liveVoices() > 225) return;
    this.duck(-8, 0.4);
    for (let i = 0; i < SHURA_KOURIN_SPEC.taikoCount; i++) {
      const delay = i * SHURA_KOURIN_SPEC.taikoStepS;
      // 太鼓: g0.80 drive11
      this.tone({ freq: SHURA_KOURIN_SPEC.taikoFreqHz, endFreq: SHURA_KOURIN_SPEC.taikoEndHz, durationS: SHURA_KOURIN_SPEC.taikoDurationS, type: 'sine', gain: SHURA_KOURIN_SPEC.taikoGain, drive: 11, delayS: delay });
      // 皮鳴り(太鼓の皮共鳴: 高域バンドパス)
      this.noiseBurst({ durationS: 0.04, filterHz: 1800, filterType: 'bandpass', q: 5, gain: 0.14, attackS: 0.002, delayS: delay + 0.005 });
      // ひっきり音(引き切る上昇スウィープ)
      this.tone({ freq: 240, endFreq: 480, durationS: 0.03, type: 'triangle', gain: 0.08, delayS: delay + 0.022 });
    }
    // 最終打後の「シャン」(金属の余韻鈴音)
    const finalDelay = (SHURA_KOURIN_SPEC.taikoCount - 1) * SHURA_KOURIN_SPEC.taikoStepS + SHURA_KOURIN_SPEC.taikoDurationS;
    this.tone({ freq: 2200, durationS: 0.35, type: 'sine', gain: 0.14, delayS: finalDelay + 0.02, attackS: 0.001 });
    this.noiseBurst({ durationS: 0.08, filterHz: 4500, filterType: 'highpass', gain: 0.10, delayS: finalDelay + 0.02, attackS: 0.001 });
    // 共鳴ドローン
    this.tone({ freq: SHURA_KOURIN_SPEC.auraDroneHz, endFreq: SHURA_KOURIN_SPEC.auraDroneEndHz, durationS: SHURA_KOURIN_SPEC.auraDroneDurationS, type: 'sawtooth', gain: SHURA_KOURIN_SPEC.auraDroneGain, drive: 3, delayS: 0.2 });
  }

  // ── R54 音響2: 移動SE現代化(setSurfaceMaterialの現在材質を反映) ──────────
  // 材質→摩擦音色の共通スペック(スライド/ウォールラン系で共有)
  private scrapeSpec(mat: SurfaceMaterial): { hz: number; type: BiquadFilterType; q: number; grit: number } {
    switch (mat) {
      case 'metal':
        return { hz: 1500, type: 'bandpass', q: 2.5, grit: 1 };
      case 'concrete':
        return { hz: 900, type: 'bandpass', q: 1.1, grit: 0.8 };
      case 'wood':
        return { hz: 650, type: 'bandpass', q: 1.4, grit: 0.5 };
      case 'sand':
        return { hz: 480, type: 'lowpass', q: 0.7, grit: 0.3 };
      case 'dirt':
        return { hz: 420, type: 'lowpass', q: 0.7, grit: 0.3 };
      case 'grass':
        return { hz: 380, type: 'lowpass', q: 0.6, grit: 0.2 };
      case 'snow':
        return { hz: 1100, type: 'bandpass', q: 0.8, grit: 0.6 };
      default: {
        const _exhaustive: never = mat;
        return _exhaustive;
      }
    }
  }

  // スライド開始(材質ループ+速度ピッチ)。maxDurSは保険の自動停止(slideStop未配線でも漏れない)
  slideStart(speed01 = 1, maxDurS = 1.5): void {
    if (!this.ctx || !this.noiseBuffer || !this.sfxBus) return;
    this.slideStop(); // 二重開始はまず畳む(ノード漏れ防止)
    const sp = Math.max(0, Math.min(1, speed01));
    const spec = this.scrapeSpec(this.surface.floor);
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = 0.8 + 0.5 * sp;
    const filter = ctx.createBiquadFilter();
    filter.type = spec.type;
    filter.frequency.value = spec.hz * (0.85 + 0.45 * sp);
    filter.Q.value = spec.q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.16 + 0.1 * sp, t0 + 0.05);
    // 保険の自動停止手前でランプダウン(ブツ切り防止)
    gain.gain.setTargetAtTime(0.0001, t0 + Math.max(0.1, maxDurS - 0.1), 0.04);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    if (this.wetLow && this.presetWet > 0.001) gain.connect(this.wetLow);
    src.start(t0, this.rng() * 0.9);
    src.stop(t0 + maxDurS);
    this.voiceLog.push(t0 + maxDurS + 0.05);
    this.longVoices.add(src); // quiesce()で確実に停止
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        /* already disconnected */
      } finally {
        this.longVoices.delete(src);
        src.onended = null;
        if (this.slideSrc === src) {
          this.slideSrc = null;
          this.slideGain = null;
        }
      }
    };
    this.slideSrc = src;
    this.slideGain = gain;
    this.baked?.gear('slide', -17);
    // 滑り出しのスカッフ(材質の粒)
    this.noiseBurst({ durationS: 0.05, filterHz: spec.hz * 1.6, filterType: 'bandpass', q: spec.q, gain: 0.1 + 0.08 * spec.grit, attackS: 0.002 });
  }

  // スライド終了(80msで畳む)。未開始時は何もしない
  slideStop(): void {
    if (!this.ctx || !this.slideSrc || !this.slideGain) return;
    const now = this.ctx.currentTime;
    this.slideGain.gain.cancelScheduledValues(now);
    this.slideGain.gain.setTargetAtTime(0.0001, now, 0.03);
    try {
      this.slideSrc.stop(now + 0.15);
    } catch {
      /* already stopped */
    }
    this.slideSrc = null;
    this.slideGain = null;
  }

  // 旧API互換: 一発呼びのスライド(0.42sで自動減衰)。既存呼び出し(player.ts)は無改修で現代音色になる
  slide(): void {
    this.slideStart(0.85, 0.42);
  }

  // 乗り越え: 手つき(材質の芯+粒)→衣擦れ→体の引き上げの三段
  mantle(): void {
    if (this.baked?.sting('mantle', -17, { rate: 0.94 + this.rng() * 0.12, bus: 'own' })) return;
    const spec = this.scrapeSpec(this.surface.wall);
    this.tone({ freq: this.jit(180, 0.12), endFreq: 95, durationS: 0.05, type: 'triangle', gain: 0.2, attackS: 0.002 });
    this.noiseBurst({ durationS: 0.05, filterHz: spec.hz * 1.4, filterType: 'bandpass', q: spec.q, gain: 0.14 + 0.1 * spec.grit, attackS: 0.001 });
    // 衣擦れ(布のこすれ)
    this.noiseBurst({ durationS: 0.12, filterHz: 620, filterType: 'bandpass', q: 0.8, gain: 0.12, delayS: 0.05 });
    // 引き上げの踏み切り(遅れて低く)
    this.tone({ freq: this.jit(120, 0.1), endFreq: 60, durationS: 0.07, type: 'sine', gain: 0.16, delayS: 0.18 });
    this.noiseBurst({ durationS: 0.08, filterHz: spec.hz, filterType: spec.type, q: spec.q, gain: 0.16, delayS: 0.18 });
  }

  // スラスト(二段)ジャンプ: デチューン2発のジェット+上昇スイープ+サブの押し出し+排気の尾
  thrust(): void {
    this.tone({ freq: 200, endFreq: 560, durationS: 0.18, type: 'sawtooth', gain: 0.12, detuneCents: -9, drive: 2, curve: 'tanh' });
    this.tone({ freq: 205, endFreq: 575, durationS: 0.18, type: 'sawtooth', gain: 0.12, detuneCents: 9, drive: 2, curve: 'tanh' });
    this.noiseBurst({ durationS: 0.2, filterHz: 1200, filterEndHz: 2600, filterType: 'bandpass', q: 1.2, gain: 0.24, attackS: 0.004 });
    this.tone({ freq: 68, endFreq: 34, durationS: 0.12, type: 'sine', gain: 0.2, drive: 3, curve: 'asym' });
    this.noiseBurst({ durationS: 0.3, filterHz: 5200, filterType: 'highpass', gain: 0.05, delayS: 0.05 });
  }

  // ウォールラン取り付き: 壁材質の摩擦+最初の一蹴り
  wallRun(): void {
    const spec = this.scrapeSpec(this.surface.wall);
    this.noiseBurst({ durationS: 0.28, filterHz: spec.hz, filterType: spec.type, q: spec.q, gain: 0.15, attackS: 0.01 });
    this.wallRunKick();
  }

  // ウォールラン中の蹴り足(1歩ごと。M-AU配線用)。matを省略すると現在の壁材質
  wallRunKick(mat: SurfaceMaterial = this.surface.wall): void {
    const now = this.ctx?.currentTime ?? 0;
    if (this.liveVoices() > 200 || now - this.lastWallKickS < 0.03) return;
    this.lastWallKickS = now;
    const spec = this.scrapeSpec(mat);
    this.tone({ freq: this.jit(150, 0.15), endFreq: 80, durationS: 0.05, type: 'triangle', gain: 0.14, attackS: 0.001 });
    this.noiseBurst({ durationS: 0.035, filterHz: this.jit(spec.hz * 1.3, 0.15), filterType: 'bandpass', q: spec.q, gain: 0.1 + 0.06 * spec.grit, attackS: 0.001 });
  }

  // ウォールジャンプ: 壁材質の蹴り出し+跳躍トーン+布の風切り
  wallJump(): void {
    const spec = this.scrapeSpec(this.surface.wall);
    this.tone({ freq: 320, endFreq: 140, durationS: 0.1, type: 'triangle', gain: 0.24, drive: 2, curve: 'tanh' });
    this.noiseBurst({ durationS: 0.06, filterHz: spec.hz * 1.5, filterType: 'bandpass', q: spec.q, gain: 0.16 + 0.08 * spec.grit, attackS: 0.001 });
    this.noiseBurst({ durationS: 0.16, filterHz: 700, filterType: 'lowpass', gain: 0.1, delayS: 0.03 });
  }

  // 大技の腹に響く土台。焼いた打楽器を重ね、周りの小さな音は引っ込める
  // 帝王の技に焼いた層を重ねる: [音, 峰(dBFS), 遅れ, 速さ]
  private flourish(layers: readonly (readonly [SpecialKind, number, number?, number?])[]): void {
    for (const [kind, dbfs, delayS = 0, rate = 1] of layers) this.baked?.special(kind, dbfs, { delayS, rate, cat: 'ult', priority: 9 });
  }

  // 変身した時点で技の層を焼き始める(最初の一振りから重ねられるように)
  private prepareEmperor(): void {
    this.bank.request(['special/swing', 'special/fan', 'special/staff', 'special/staffcharge', 'special/staffhit', 'special/spinup'], true);
  }

  private heavy(layers: readonly (readonly [DrumKind, number, number?, number?])[], ducking = 8): void {
    // 圧縮を通すと大技の一撃が潰れるので、自分の銃と同じ通り道へ出す
    const out = this.ownBus;
    if (!this.baked || !out) return;
    if (ducking > 0) this.mixer?.duck(ducking, 0.25, 0.9);
    for (const [kind, gain, delayS = 0, rate = 1] of layers) this.baked.drum(kind, out, gain * 1.3, { delayS, rate, cat: 'ult' });
  }

  // アルティメット充填完了の上昇チャイム
  ultReady(): void {
    this.baked?.drum('brass', this.uiBus!, 0.3, { rate: 2.67, cat: 'ult', delayS: 0.1 });
    this.tone({ freq: 660, durationS: 0.1, type: 'sine', gain: 0.4, bus: this.uiBus ?? undefined });
    this.tone({
      freq: 990,
      durationS: 0.18,
      type: 'sine',
      gain: 0.4,
      delayS: 0.1,
      bus: this.uiBus ?? undefined,
    });
  }

  // アルティメット発動(オーバードライブ + スラム)の重低音
  ultActivate(): void {
    this.heavy([['boom', 0.55], ['braam', 0.3], ['crash', 0.1], ['taiko', 0.3]]);
    this.tone({ freq: 150, endFreq: 620, durationS: 0.4, type: 'sawtooth', gain: 0.3 });
    this.noiseBurst({ durationS: 0.5, filterHz: 820, filterType: 'lowpass', gain: 0.5 });
  }

  // ピンを抜いてクッキングを始めた合図
  pinPull(): void {
    if (this.baked?.click('smg', -15, 1.25)) return;
    this.tone({ freq: 1900, durationS: 0.04, type: 'square', gain: 0.12 });
    this.noiseBurst({ durationS: 0.04, filterHz: 4200, filterType: 'bandpass', gain: 0.15 });
  }

  throwWhoosh(): void {
    this.baked?.gear('move', -17);
    this.noiseBurst({ durationS: 0.18, filterHz: 1100, filterType: 'bandpass', gain: 0.2 });
  }

  /** ストリークが使えるようになったら呼ぶ。発動までに音を焼いておく */
  prepareStreaks(): void {
    this.bank.request(streakGroups(), true);
  }

  /** 攻撃機の一航過。1.15秒後に真上を通る */
  jetPass(pan: number): void {
    if (this.baked?.streak('jet', pan, 12, -5)) return;
    this.noiseBurst({ durationS: 1.8, filterHz: 900, filterType: 'bandpass', q: 0.6, gain: 0.3, attackS: 1 });
  }

  bombFall(pan: number, distance: number, delayS: number): void {
    this.baked?.streak('bomb', pan, distance, -15, delayS);
  }

  missileLaunch(pan: number, distance: number): void {
    if (this.baked?.streak('missile', pan, distance, -9)) return;
    this.noiseBurst({ durationS: 0.9, filterHz: 1400, filterType: 'bandpass', q: 0.8, gain: 0.3, attackS: 0.02 });
  }

  cargoPass(pan: number, distance: number): void {
    this.baked?.streak('cargo', pan, distance, -11);
  }

  rcMotor(speed01: number | null): void {
    this.baked?.motor(speed01);
  }

  // ロケット発射: バックブラスト風の低音ドンッ + 排気シューッ(2層)
  rocketLaunch(): void {
    if (this.baked?.ownShot('launcher', { rapid: false })) {
      this.noiseBurst({ durationS: 0.32, filterHz: 1800, filterType: 'bandpass', q: 1.8, gain: 0.3, attackS: 0.005 });
      this.duck(-8, 0.06);
      return;
    }
    // L1 バックブラスト衝撃体(低い爆発的ドンッ)
    this.noiseBurst({ durationS: 0.28, filterHz: 180, filterType: 'lowpass', gain: 0.72, drive: 7, attackS: 0.002 });
    // L2 排気噴射(シューッという高域噴出)
    this.noiseBurst({ durationS: 0.32, filterHz: 1800, filterType: 'bandpass', q: 1.8, gain: 0.38, attackS: 0.005 });
    // L3 低域サブ(発射の重さを感じさせる)
    this.tone({ freq: 80, endFreq: 32, durationS: 0.38, type: 'triangle', gain: 0.4, drive: 4 });
    this.duck(-8, 0.06);
  }

  // 天雷杖の発射音(F3): 高周波チャージ(下降sweep)→放電クラック+低い余韻残響。
  // match側からの呼び出し実装は別便(staffFire呼出/match.ts)に引き継ぐ。
  staffFire(): void {
    if (this.baked?.special('staff', -5, { duckDb: 6 })) {
      this.duck(-7, 0.05);
      return;
    }
    // L1 高周波チャージ(2800Hz帯域→放電前の溜め感)
    this.noiseBurst({
      durationS: STAFF_FIRE_SPEC.chargeDurationS,
      filterHz: STAFF_FIRE_SPEC.chargeFreqHz,
      filterType: 'bandpass',
      q: 6,
      gain: STAFF_FIRE_SPEC.chargeGain,
      attackS: 0.002,
    });
    // L2 放電クラック(4200Hz 高域ハイパス = 雷の「バチッ」)
    this.noiseBurst({
      durationS: STAFF_FIRE_SPEC.crackDurationS,
      filterHz: STAFF_FIRE_SPEC.crackFreqHz,
      filterType: 'highpass',
      gain: STAFF_FIRE_SPEC.crackGain,
      attackS: 0.001,
    });
    // L3 低い余韻サブ(三角波の下降グラウル=雷が地を這う余韻)
    this.tone({
      freq: STAFF_FIRE_SPEC.rumbleFreqHz,
      endFreq: STAFF_FIRE_SPEC.rumbleEndFreqHz,
      durationS: STAFF_FIRE_SPEC.rumbleDurationS,
      type: 'triangle',
      gain: STAFF_FIRE_SPEC.rumbleGain,
      drive: 3,
    });
    this.duck(-7, 0.05);
  }

  bounce(pan: number, distance: number): void {
    if (this.baked?.bounce(pan, distance)) return;
    const att = 1 / (1 + distance * 0.1);
    this.tone({ freq: 380, endFreq: 240, durationS: 0.06, type: 'triangle', gain: 0.2 * att, pan });
  }

  /** 足もとに敵の手榴弾がある間、毎ティック呼ぶ。刻みは中で間引く。 */
  fragWarn(pan: number, distance: number, fuseS: number): void {
    this.baked?.fragWarn(pan, distance, fuseS);
  }

  // 爆発v2: 体+サブ(非対称歪みで小型スピーカーにも芯)+クラック+デブリ散布+テール。
  // 0.08s内の連続爆発は簡易版(同時爆発はマスキングされるので品質損なし)
  explosion(pan: number, distance: number): void {
    const att = 1 / (1 + distance * 0.04);
    const now = this.ctx?.currentTime ?? 0;
    const simple = now - this.lastExplosionS < 0.08;
    this.lastExplosionS = now;
    if (this.baked?.explosion(pan, distance)) {
      this.duck(-9, 0.08);
      return;
    }
    const p = enemyShotParams(distance);
    // L1 体
    this.noiseBurst({
      durationS: 0.5,
      filterHz: Math.min(700, p.airLpHz),
      filterType: 'lowpass',
      gain: 0.85 * att,
      pan,
      drive: 6,
    });
    // L2 サブ(基音は0.45上限+asym歪みで倍音を作る規律)+120Hz補助+90Hz帯ノイズ
    this.tone({ freq: 60, endFreq: 24, durationS: 0.6, type: 'sine', gain: 0.45 * att, pan, drive: 5, curve: 'asym' });
    this.tone({ freq: 120, endFreq: 60, durationS: 0.5, type: 'sine', gain: 0.3 * att, pan });
    if (simple) return;
    this.noiseBurst({ durationS: 0.2, filterHz: 90, filterType: 'bandpass', q: 1.2, gain: 0.25 * att, pan });
    // L3 クラック(近距離のみ=空気の「バリッ」)
    if (distance < 40) {
      this.noiseBurst({ durationS: 0.025, filterHz: 2500, filterType: 'highpass', gain: 0.5 * att, pan, attackS: 0.001 });
    }
    // L4 デブリ散布(近いほど多く、パンを散らす)
    // A4-F20: airLpHz で遠距離のデブリ高域を減衰(空気吸収モデルに合わせる)
    const debris = distance < 25 ? 6 : 3;
    for (let i = 0; i < debris; i += 1) {
      this.noiseBurst({
        durationS: 0.03 + this.rng() * 0.03,
        filterHz: Math.min(this.jit(900 + this.rng() * 1700, 0.1), p.airLpHz),
        filterType: 'bandpass',
        q: 3,
        gain: (0.11 - 0.012 * i) * att,
        pan: Math.max(-1, Math.min(1, pan + (this.rng() - 0.5) * 0.7)),
        delayS: 0.12 + 0.09 * i + this.rng() * 0.07,
      });
    }
    // L5 テール(残響へ多めに送って戦場の「跡」を残す)
    this.noiseBurst({
      durationS: 0.7,
      filterHz: 240,
      filterType: 'lowpass',
      gain: 0.4 * att,
      pan,
      delayS: 0.08,
      wet: Math.min(0.85, this.presetWet * p.wetMul),
    });
    this.duck(-9, 0.08);
  }

  // ロケット着弾の至近低域サブブーム(explosion()に重ねる1層。25m以内のみ発火)。
  // 超低域(42→18Hz)の非対称歪みトーンで小型スピーカーにも胴体の圧を届ける。
  rocketSubBoom(pan: number, distance: number): void {
    if (distance <= 25 && this.sfxBus) this.baked?.drum('boom', this.sfxBus, 0.4 / (1 + distance * 0.06), { pan, cat: 'ult' });
    if (distance > 25) return;
    const att = 1 / (1 + distance * 0.06);
    this.tone({ freq: 44, endFreq: 18, durationS: 0.6, type: 'sine', gain: 0.52 * att, pan, drive: 8, curve: 'asym' });
    this.noiseBurst({ durationS: 0.38, filterHz: 68, filterType: 'lowpass', gain: 0.35 * att, pan, drive: 5 });
  }

  // 至近爆発の耳鳴り(tinnitus)。専用duckノードに掛けるので音量設定と競合しない
  tinnitus(strength: number): void {
    if (!this.ctx || !this.tinnitusDuck) return;
    const now = this.ctx.currentTime;
    if (now < this.tinnitusUntilS) return; // 二重発火ガード
    const s = Math.max(0, Math.min(1, strength));
    const dur = 1.2 + 1.6 * s;
    this.tinnitusUntilS = now + dur * 0.6;
    // リング音+ハイの残滓(UIバス=こもりを迂回して「耳の中」で鳴る)
    this.tone({ freq: 3600, durationS: dur, type: 'sine', gain: 0.1 + 0.1 * s, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.12, filterHz: 5500, filterType: 'highpass', gain: 0.25 * s, bus: this.uiBus ?? undefined });
    // 世界の音を一瞬遠ざけ、0.4s後から回復
    const g = this.tinnitusDuck.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.min(g.value, 1), now);
    g.setTargetAtTime(0.25, now, 0.05);
    g.setTargetAtTime(1.0, now + 0.4, 0.35);
    // 残響だけ大きく残る破綻を防ぐ(wetMasterにも同じ息継ぎ)
    if (this.wetMaster) {
      const w = this.wetMaster.gain;
      w.cancelScheduledValues(now);
      w.setValueAtTime(Math.min(w.value, this.sfxVol), now);
      w.setTargetAtTime(this.sfxVol * 0.25, now, 0.05);
      w.setTargetAtTime(this.sfxVol, now + 0.4, 0.35);
    }
    // 環境音も同じ息継ぎ(世界が遠のくのに風だけ素通しの破綻を防ぐ)
    if (this.ambBus) {
      const a = this.ambBus.gain;
      const base = 0.5 * this.sfxVol;
      a.cancelScheduledValues(now);
      a.setValueAtTime(Math.min(a.value, base), now);
      a.setTargetAtTime(base * 0.25, now, 0.05);
      a.setTargetAtTime(base, now + 0.4, 0.35);
    }
  }

  smokePop(pan: number, distance: number): void {
    const att = 1 / (1 + distance * 0.08);
    if (this.baked?.sting('smoke', -14 + 20 * Math.log10(att), { pan, bus: 'sfx' })) return;
    this.tone({ freq: 240, endFreq: 160, durationS: 0.1, type: 'triangle', gain: 0.25 * att, pan });
    this.noiseBurst({
      durationS: 1.4,
      filterHz: 2400,
      filterType: 'highpass',
      gain: 0.08 * att,
      pan,
      delayS: 0.05,
    });
  }

  // フラッシュ被弾時の耳鳴り。強度で長さと音量が変わる
  flashRing(intensity: number): void {
    if (intensity <= 0) return;
    this.tone({
      freq: 3400,
      durationS: 0.8 + intensity * 1.4,
      type: 'sine',
      gain: 0.1 + intensity * 0.12,
    });
    this.noiseBurst({
      durationS: 0.15,
      filterHz: 5000,
      filterType: 'highpass',
      gain: 0.3 * intensity,
    });
  }

  fireCrackle(pan: number, distance: number): void {
    const att = 1 / (1 + distance * 0.12);
    this.noiseBurst({
      durationS: 0.1,
      filterHz: 1800 + Math.random() * 1600,
      filterType: 'bandpass',
      gain: 0.07 * att,
      pan,
    });
  }

  // 足音v2: 材質(ステージパレット由来)×ヒール・トゥの2打。
  // variant?: 'dark'=黒帝ヒール52Hz×1.4+サブ+雷鳴、'raitei'=7000Hz接地放電追加
  footstep(intensity: number, landing = false, variant?: 'dark' | 'raitei'): void {
    const mat = this.surface.floor;
    const gait = landing ? 'land' : intensity > 0.8 ? 'run' : 'walk';
    const level = landing ? -17 + (intensity - 1) * 6 : gait === 'run' ? -21 : intensity < 0.35 ? -32 : -25;
    if (this.baked?.footstep(mat, gait, level)) {
      if (variant === 'dark') {
        this.tone({ freq: this.jit(72, 0.15), endFreq: 40, durationS: 0.08, type: 'sine', gain: 0.18 * intensity, drive: 4, curve: 'asym', attackS: 0.002, wet: 0, bus: this.ownBus ?? undefined });
      } else if (variant === 'raitei') {
        this.noiseBurst({ durationS: 0.018, filterHz: 7000, filterType: 'bandpass', q: 9, gain: 0.08 * intensity, attackS: 0.001, wet: 0, bus: this.ownBus ?? undefined });
      }
      return;
    }
    if (variant === 'dark') {
      // 黒帝ヒール: 52Hz×1.4(≈72.8Hz) drive4
      this.tone({
        freq: this.jit(52 * 1.4, 0.15),
        endFreq: 48,
        durationS: landing ? 0.07 : 0.045,
        type: 'sine',
        gain: (landing ? 0.3 : 0.2) * intensity,
        drive: 4, curve: 'asym',
        attackS: 0.002, wet: 0,
      });
      // 40→26Hz サブ
      this.tone({ freq: 40, endFreq: 26, durationS: landing ? 0.09 : 0.055, type: 'sine', gain: 0.20 * intensity, drive: 5, curve: 'asym', wet: 0 });
      // 15%確率微雷鳴
      if (this.rng() < 0.15) {
        this.noiseBurst({ durationS: 0.025, filterHz: 5500, filterType: 'bandpass', q: 5, gain: 0.06 * intensity, attackS: 0.001, wet: 0 });
      }
    } else {
      // 通常/raitei のヒール
      this.tone({
        freq: this.jit(82, 0.15),
        endFreq: 48,
        durationS: landing ? 0.07 : 0.045,
        type: 'sine',
        gain: (landing ? 0.3 : 0.2) * intensity,
        attackS: 0.002, wet: 0,
      });
      if (variant === 'raitei') {
        // 7000Hz q9 接地放電
        this.noiseBurst({ durationS: 0.018, filterHz: 7000, filterType: 'bandpass', q: 9, gain: 0.12 * intensity, attackS: 0.001, wet: 0 });
      }
    }
    this.footstepTexture(mat, intensity, 0, 1);
    if (landing) {
      this.noiseBurst({ durationS: 0.09, filterHz: 260, filterType: 'lowpass', gain: 0.22 * intensity, wet: 0 });
      return;
    }
    const toeDelay = 0.05 + this.rng() * 0.02;
    this.footstepTexture(mat, intensity * 0.55, toeDelay, 1.3);
  }

  // 材質ごとの足音テクスチャ1打分
  private footstepTexture(mat: SurfaceMaterial, intensity: number, delayS: number, hzMul: number): void {
    switch (mat) {
      case 'metal':
        this.noiseBurst({ durationS: 0.04, filterHz: this.jit(1900 * hzMul, 0.12), filterType: 'bandpass', q: 3, gain: 0.12 * intensity, delayS, wet: 0 });
        this.tone({ freq: this.jit(620 * hzMul, 0.1), durationS: 0.05, type: 'sine', gain: 0.06 * intensity, delayS, wet: 0 });
        break;
      case 'snow':
        // 圧雪の「キュッ」: 短いBPを2粒
        this.noiseBurst({ durationS: 0.035, filterHz: this.jit(1200 * hzMul, 0.15), filterType: 'bandpass', q: 0.8, gain: 0.14 * intensity, delayS, wet: 0 });
        this.noiseBurst({ durationS: 0.02, filterHz: this.jit(1500 * hzMul, 0.15), filterType: 'bandpass', q: 1, gain: 0.08 * intensity, delayS: delayS + 0.015, wet: 0 });
        break;
      case 'grass':
      case 'dirt':
        this.noiseBurst({ durationS: 0.05, filterHz: this.jit(520 * hzMul, 0.15), filterType: 'lowpass', gain: 0.16 * intensity, delayS, wet: 0 });
        break;
      case 'sand':
        this.noiseBurst({ durationS: 0.06, filterHz: this.jit(650 * hzMul, 0.15), filterType: 'lowpass', gain: 0.15 * intensity, delayS, wet: 0 });
        break;
      case 'wood':
        this.tone({ freq: this.jit(240 * hzMul, 0.12), endFreq: 140, durationS: 0.04, type: 'triangle', gain: 0.1 * intensity, delayS, wet: 0 });
        this.noiseBurst({ durationS: 0.03, filterHz: this.jit(900 * hzMul, 0.12), filterType: 'bandpass', gain: 0.08 * intensity, delayS, wet: 0 });
        break;
      case 'concrete':
        this.noiseBurst({ durationS: 0.03, filterHz: this.jit(1400 * hzMul, 0.12), filterType: 'bandpass', q: 1.5, gain: 0.12 * intensity, delayS, attackS: 0.001, wet: 0 });
        break;
      default: {
        const _exhaustive: never = mat;
        return _exhaustive;
      }
    }
  }

  // ── 空間化された敵足音 ────────────────────────────────────────────
  // pan(-1..1): 敵の方向、distance(m): 距離、mat: 床材質、intensity(0..1): 強度
  // (歩き0.5/走り1.0想定)、occluded: 壁越しのこもり。
  // BO2/Valorant級の索敵情報。自分の足音と聴き分けられるよう pitch ~0.9(重め/低め)。
  // 26m超スキップ / liveVoices>200スキップ / 全体スロットル0.03s。
  // sfxBus → 既存リバーブsendバスグラフに乗せるので「峡谷では足音も反響」が自動で成立する。
  enemyFootstep(
    pan: number,
    distance: number,
    mat: SurfaceMaterial,
    intensity: number,
    occluded: boolean,
    behind = false,
  ): void {
    // 距離カリング
    if (distance > 30) return;
    // 予算ガード + スロットル
    const now = this.ctx?.currentTime ?? 0;
    if (this.liveVoices() > 200 || now - this.lastEnemyFootstepS < 0.03) return;
    this.lastEnemyFootstepS = now;
    if (this.baked?.enemyFootstep(pan, distance, mat, intensity, occluded, behind)) return;
    if (distance > 26) return;

    // 距離減衰(仕様値: att = 1/(1 + distance*0.11))
    let att = 1 / (1 + distance * 0.11);
    // 空気吸収: enemyShotParams の airLpHz カーブを足音帯域(〜3.5kHz)に調整して流用
    //   d=0 → 3500Hz / d=10 → ~2120Hz / d=26 → ~952Hz
    let airLpHz = Math.max(600, 3500 * Math.exp(-0.05 * distance));
    // 遮蔽: 追加LPF(~1200Hz) + att 半減
    if (occluded) {
      airLpHz = Math.min(airLpHz, 1200);
      att *= 0.5;
    }
    // R54: 後方(頭部遮蔽の近似) — -3dB+高域15%減で「背中側」の知覚を作る
    if (behind) {
      att *= BEHIND_GAIN_MUL;
      airLpHz *= BEHIND_LP_MUL;
    }
    const vol = Math.max(0, Math.min(1, intensity)) * att;
    if (vol < 0.001) return;

    // sfxBus 経由でリバーブバスグラフに乗せる(ステージプリセット自動適用)
    const wet = this.presetWet;
    // 敵用: pitch ~0.9 → 全周波数を10%落として「重め/低め」に
    const hzMul = 0.9;
    // intensity>0.8(走り/着地/ゾンビ)は踏み込みの低域をわずかに増厚
    const bassBoost = intensity > 0.8 ? 1.25 : 1.0;

    // ヒール(かかとの低い芯): 自分用 82Hz の 0.9× ≈ 74Hz
    this.tone({
      freq: this.jit(74, 0.15),
      endFreq: 43,
      durationS: 0.05,
      type: 'sine',
      gain: 0.18 * vol * bassBoost,
      pan,
      attackS: 0.002,
      wet,
    });
    // 材質テクスチャ(ヒール)
    this.enemyFootstepTexture(mat, vol, 0, hzMul, airLpHz, pan, wet, bassBoost);
    // トゥ(つま先): 少し遅れて軽く(自分用と同じ遅延規約)
    const toeDelay = 0.05 + this.rng() * 0.02;
    this.enemyFootstepTexture(mat, vol * 0.5, toeDelay, hzMul * 1.3, airLpHz, pan, wet, 1.0);
  }

  // 敵用材質テクスチャ: footstepTexture を air LPF / pan / wet 対応に拡張。
  // filterHz を airLpHz でキャップして空気吸収を表現(帯域幅=距離の質感)。
  private enemyFootstepTexture(
    mat: SurfaceMaterial,
    intensity: number,
    delayS: number,
    hzMul: number,
    airLpHz: number,
    pan: number,
    wet: number,
    bassBoost: number,
  ): void {
    // bandpass / lowpass の中心周波数を airLpHz でキャップ(遠距離・遮蔽の空気吸収)
    const lpCap = (hz: number): number => Math.min(hz, airLpHz);
    switch (mat) {
      case 'metal':
        this.noiseBurst({ durationS: 0.04, filterHz: lpCap(this.jit(1900 * hzMul, 0.12)), filterType: 'bandpass', q: 3, gain: 0.12 * intensity, delayS, pan, wet });
        this.tone({ freq: this.jit(620 * hzMul, 0.1), durationS: 0.05, type: 'sine', gain: 0.06 * intensity * bassBoost, delayS, pan, wet });
        break;
      case 'snow':
        this.noiseBurst({ durationS: 0.035, filterHz: lpCap(this.jit(1200 * hzMul, 0.15)), filterType: 'bandpass', q: 0.8, gain: 0.14 * intensity, delayS, pan, wet });
        this.noiseBurst({ durationS: 0.02, filterHz: lpCap(this.jit(1500 * hzMul, 0.15)), filterType: 'bandpass', q: 1, gain: 0.08 * intensity, delayS: delayS + 0.015, pan, wet });
        break;
      case 'grass':
      case 'dirt':
        this.noiseBurst({ durationS: 0.05, filterHz: lpCap(this.jit(520 * hzMul, 0.15)), filterType: 'lowpass', gain: 0.16 * intensity * bassBoost, delayS, pan, wet });
        break;
      case 'sand':
        this.noiseBurst({ durationS: 0.06, filterHz: lpCap(this.jit(650 * hzMul, 0.15)), filterType: 'lowpass', gain: 0.15 * intensity, delayS, pan, wet });
        break;
      case 'wood':
        this.tone({ freq: this.jit(240 * hzMul, 0.12), endFreq: 126, durationS: 0.04, type: 'triangle', gain: 0.1 * intensity * bassBoost, delayS, pan, wet });
        this.noiseBurst({ durationS: 0.03, filterHz: lpCap(this.jit(900 * hzMul, 0.12)), filterType: 'bandpass', gain: 0.08 * intensity, delayS, pan, wet });
        break;
      case 'concrete':
        this.noiseBurst({ durationS: 0.03, filterHz: lpCap(this.jit(1400 * hzMul, 0.12)), filterType: 'bandpass', q: 1.5, gain: 0.12 * intensity, delayS, pan, attackS: 0.001, wet });
        break;
      default: {
        const _exhaustive: never = mat;
        return _exhaustive;
      }
    }
  }

  // ── R54 音響2: ゾンビ発声(声帯saw→フォルマントBP2本並列+息ノイズ) ──────
  // variant(0..2)は個体差の3声。0.15sスロットル+距離カリング+予算ガードで大群でも安全
  zombieVocal(kind: ZombieVocalKind, pan: number, distance: number, variant = 0): void {
    if (!this.ctx || !this.sfxBus) return;
    if (distance > 30) return;
    const now = this.ctx.currentTime;
    if (this.liveVoices() > 200 || now - this.lastZombieVocalS < 0.15) return;
    this.lastZombieVocalS = now;
    this.bank.request(zombieGroups());
    if (this.baked?.zombie(kind, variant, pan, distance)) return;
    const r = zombieVocalRecipe(kind, variant);
    const att = 1 / (1 + distance * 0.1);
    const vol = r.gain * att;
    if (vol < 0.003) return;
    // 空気吸収: 足音と同系のカーブ(声帯域〜3.8kHz起点)
    const airLpHz = Math.max(700, 3800 * Math.exp(-0.05 * distance));
    const ctx = this.ctx;
    const t0 = now;
    // 声帯源: sawの基音がフォルマント遷移に沿って揺れる
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(this.jit(r.growlHz, 0.12), t0);
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(20, this.jit(r.growlHz * (r.f1End / r.f1), 0.1)),
      t0 + r.durS,
    );
    const f1 = ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.Q.value = 4;
    f1.frequency.setValueAtTime(Math.min(airLpHz, this.jit(r.f1, 0.08)), t0);
    f1.frequency.exponentialRampToValueAtTime(Math.min(airLpHz, Math.max(60, r.f1End)), t0 + r.durS);
    const f2 = ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.Q.value = 6;
    f2.frequency.setValueAtTime(Math.min(airLpHz, this.jit(r.f2, 0.08)), t0);
    f2.frequency.exponentialRampToValueAtTime(Math.min(airLpHz, Math.max(120, r.f2End)), t0 + r.durS);
    const env = ctx.createGain();
    this.applyEnv(env, vol, t0, r.durS, 0.03);
    osc.connect(f1);
    osc.connect(f2);
    f1.connect(env);
    f2.connect(env);
    const extras: AudioNode[] = [f1, f2];
    this.routeOut(env, t0, r.durS, { pan, wet: Math.min(0.5, this.presetWet) }, extras);
    osc.start(t0);
    osc.stop(t0 + r.durS + 0.05);
    if (r.durS > 0.5) this.longVoices.add(osc);
    osc.onended = () => {
      try {
        osc.disconnect();
        env.disconnect();
        for (const n of extras) n.disconnect();
      } catch {
        /* already disconnected */
      } finally {
        this.longVoices.delete(osc);
        osc.onended = null;
      }
    };
    // 息の擦過(喉鳴り)
    this.noiseBurst({ durationS: r.durS * 0.7, filterHz: Math.min(airLpHz, r.f2), filterType: 'bandpass', q: 1.2, gain: vol * 0.35, pan, attackS: 0.02 });
  }

  hurt(): void {
    // 連続して撃たれても声が重ならないようにする
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastHurtS < 0.3) return;
    this.lastHurtS = now;
    if (this.baked?.feedback('hurt', -11, 0.94 + this.rng() * 0.12)) return;
    this.tone({ freq: 150, endFreq: 70, durationS: 0.15, type: 'sine', gain: 0.4 });
  }

  death(): void {
    this.cancelReload();
    if (this.baked?.feedback('death', -7)) return;
    this.tone({ freq: 220, endFreq: 60, durationS: 0.5, type: 'sawtooth', gain: 0.25 });
  }

  // UIクリック: 1100→750Hz降下 + 5200Hzカチッ(より明快なメカニカル感)
  uiClick(): void {
    if (this.baked?.ui('click', -18)) return;
    this.tone({
      freq: 1100,
      endFreq: 750,
      durationS: 0.04,
      type: 'sine',
      gain: 0.15,
      bus: this.uiBus ?? undefined,
    });
    // 5200Hz カチッ
    this.noiseBurst({
      durationS: 0.007,
      filterHz: 5200,
      filterType: 'bandpass',
      q: 8,
      gain: 0.12,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // ── R57②: メニュー差別化SE群(MENU_SFX_SPECS準拠・全てuiBus経由=volUi尊重) ──────
  // ナビ移動。高めの微小tick(短く控えめ、頻発しても不快でない)
  uiMove(): void {
    if (this.baked?.ui('move', -24)) return;
    const s = MENU_SFX_SPECS.move;
    this.tone({
      freq: s.freqHz,
      endFreq: s.endFreqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.006,
      filterHz: 6200,
      filterType: 'bandpass',
      q: 10,
      gain: 0.05,
      attackS: 0.0005,
      bus: this.uiBus ?? undefined,
    });
  }

  // 画面遷移/オプション確定。明るく上昇する2音のconfirm
  uiSelect(): void {
    if (this.baked?.ui('select', -14)) return;
    const s = MENU_SFX_SPECS.select;
    this.tone({
      freq: s.freqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      attackS: 0.003,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: s.endFreqHz,
      durationS: s.durationS * 0.9,
      type: s.type,
      gain: s.gain * 0.85,
      delayS: 0.06,
      attackS: 0.002,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.02,
      filterHz: 8000,
      filterType: 'highpass',
      gain: 0.06,
      delayS: 0.06,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // 戻る/キャンセル。下降する短音
  uiBack(): void {
    if (this.baked?.ui('back', -17)) return;
    const s = MENU_SFX_SPECS.back;
    this.tone({
      freq: s.freqHz,
      endFreq: s.endFreqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.015,
      filterHz: 1400,
      filterType: 'lowpass',
      gain: 0.05,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // 武器/カモ/アタッチメント装備。機械的なclack(低域の重み+高域2段の硬いカチッ)
  uiEquip(): void {
    if (this.baked?.ui('equip', -14)) return;
    const s = MENU_SFX_SPECS.equip;
    this.tone({
      freq: s.freqHz,
      endFreq: s.endFreqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      drive: 6,
      curve: 'asym',
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.01,
      filterHz: 2600,
      filterType: 'bandpass',
      q: 6,
      gain: 0.16,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.008,
      filterHz: 1800,
      filterType: 'bandpass',
      q: 5,
      gain: 0.12,
      delayS: 0.05,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // タブ/カテゴリ切替。軽いdouble-blip(デジタルなsquare)
  uiTab(): void {
    if (this.baked?.ui('tab', -19)) return;
    const s = MENU_SFX_SPECS.tab;
    this.tone({
      freq: s.freqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: s.endFreqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain * 0.8,
      delayS: 0.05,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // 出撃/デプロイ。大きめの上昇インパクト(スイープ+サブの芯+風切り+高域スパークル)
  uiLaunch(): void {
    if (this.baked?.ui('launch', -8)) return;
    const s = MENU_SFX_SPECS.launch;
    this.tone({
      freq: s.freqHz,
      endFreq: s.endFreqHz,
      durationS: s.durationS,
      type: s.type,
      gain: s.gain,
      drive: 3,
      curve: 'asym',
      attackS: 0.01,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 70,
      endFreq: 40,
      durationS: 0.22,
      type: 'sine',
      gain: 0.32,
      drive: 4,
      curve: 'asym',
      delayS: s.durationS * 0.75,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: s.durationS * 0.7,
      filterHz: 300,
      filterEndHz: 5200,
      filterType: 'bandpass',
      q: 1.2,
      gain: 0.14,
      attackS: 0.02,
      bus: this.uiBus ?? undefined,
    });
    this.noiseBurst({
      durationS: 0.05,
      filterHz: 8000,
      filterType: 'highpass',
      gain: 0.18,
      delayS: s.durationS * 0.7,
      attackS: 0.001,
      bus: this.uiBus ?? undefined,
    });
  }

  // 拠点を制圧した時の上昇音
  capture(): void {
    if (this.baked?.sting('capture', -13)) return;
    this.tone({ freq: 520, durationS: 0.1, type: 'sine', gain: 0.2, bus: this.uiBus ?? undefined });
    this.tone({
      freq: 780,
      durationS: 0.16,
      type: 'sine',
      gain: 0.2,
      delayS: 0.09,
      bus: this.uiBus ?? undefined,
    });
  }

  // 拠点を失った・中立化された時の下降音
  zoneLost(): void {
    if (this.baked?.sting('lost', -13)) return;
    this.tone({
      freq: 520,
      durationS: 0.1,
      type: 'sine',
      gain: 0.18,
      bus: this.uiBus ?? undefined,
    });
    this.tone({
      freq: 350,
      durationS: 0.18,
      type: 'sine',
      gain: 0.18,
      delayS: 0.09,
      bus: this.uiBus ?? undefined,
    });
  }

  // ── R57②: BO2選択画面風メニューBGM(MENU_BGM_SPEC準拠) ──────────────────
  // 試合の動的BGM(bgmBus/tickBgm, combat-heat連動)とは完全独立。専用バスを遅延生成し、
  // musicVolume(menuGainNow()で反映)とmusicEnabledを尊重する。ctx未生成/OFF時は安全にno-op。
  private ensureMenuBgmBus(): GainNode {
    if (this.menuBgmVoiceBus) return this.menuBgmVoiceBus;
    const ctx = this.ctx!;
    const bus = ctx.createGain();
    bus.gain.value = this.menuGainNow();
    const fade = ctx.createGain();
    fade.gain.value = 0.0001;
    bus.connect(fade);
    fade.connect(this.master!);
    this.menuBgmVoiceBus = bus;
    this.menuBgmFade = fade;
    return bus;
  }

  menuBgmStart(): void {
    if (!this.ctx || !this.musicEnabled) return; // ensure()前/OFF中は鳴らさない(no-op)
    if (this.menuBgmActive) return; // 冪等(二重startで拍が重複しない)
    this.menuBgmActive = true;
    this.ensureMenuBgmBus();
    const now = this.ctx.currentTime;
    this.menuBgmBarIndex = 0;
    // 勝敗の曲が鳴っている間は待ってから始める
    this.menuBgmNextBarTime = Math.max(now + 0.05, this.stingUntilS);
    if (this.menuBgmFade) {
      const g = this.menuBgmFade.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(1, now + MENU_BGM_SPEC.fadeInS);
    }
    this._scheduleMenuBgmBar();
  }

  menuBgmStop(): void {
    if (!this.menuBgmActive) return; // 冪等(未再生時の呼び出しでも安全)
    this.menuBgmActive = false;
    if (this.menuBgmTimer) {
      clearTimeout(this.menuBgmTimer);
      this.menuBgmTimer = 0;
    }
    if (this.ctx && this.menuBgmFade) {
      const now = this.ctx.currentTime;
      const g = this.menuBgmFade.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(Math.max(0.0001, g.value), now);
      g.linearRampToValueAtTime(0.0001, now + MENU_BGM_SPEC.fadeOutS);
    }
  }

  // 1小節分のpad/低いパルス/疎なアルペジオ/控えめなビートを合成してから次小節をチェーンする。
  // menuBgmNextBarTime(ctx時刻の絶対アキュムレータ)基準で発音するため、setTimeoutの
  // コールバック自体が多少遅れてもdelayS経由でサンプル精度の位置に鳴る(ドリフト非累積)。
  private _scheduleMenuBgmBar(): void {
    if (!this.ctx || !this.menuBgmActive) return;
    const bus = this.menuBgmVoiceBus;
    if (!bus) return;
    const spec = MENU_BGM_SPEC;
    const beatS = 60 / spec.bpm;
    const eighthS = beatS / 2;
    const sixteenthS = beatS / 4;
    const barS = beatS * spec.beatsPerBar;
    const bar = spec.bars[this.menuBgmBarIndex % spec.bars.length]!;
    const lead = Math.max(0, this.menuBgmNextBarTime - this.ctx.currentTime);
    const drums = this.baked !== null && this.bank.has('drum/taiko') && this.bank.has('drum/brass');
    if (drums) menuBar(this.drumTo(bus), lead, beatS, this.menuBgmBarIndex, bar.bassHz);

    // パッド: 小節頭に和音を伸ばす(暖かい詰め物。1音ずつ微デチューン+パン分散でコーラス感)
    bar.padHz.forEach((freq, i) => {
      const spread = (i - (bar.padHz.length - 1) / 2) * 0.22;
      this.tone({
        freq,
        durationS: barS * 1.15,
        type: 'triangle',
        gain: spec.padGain,
        attackS: spec.padAttackS,
        detuneCents: i % 2 === 0 ? spec.padDetuneCents : -spec.padDetuneCents,
        pan: spread,
        delayS: lead,
        bus,
      });
    });

    // 低いパルス: 8分音符でうねる低域(1・3拍でアクセント)
    for (let i = 0; i < spec.beatsPerBar * 2; i += 1) {
      const accent = i % 4 === 0;
      this.tone({
        freq: bar.bassHz,
        endFreq: bar.bassHz * 0.94,
        durationS: eighthS * 0.55,
        type: 'sine',
        gain: accent ? spec.bassAccentGain : spec.bassGain,
        drive: 3,
        curve: 'asym',
        delayS: lead + i * eighthS,
        bus,
      });
    }

    // アルペジオ: 16分格子を間引いたステップで和音を1オクターブ上に刺す(冷静な浮遊感)
    const arpSteps = [2, 6, 9, 13];
    arpSteps.forEach((step, idx) => {
      const freq = bar.padHz[idx % bar.padHz.length]! * 2;
      this.tone({
        freq,
        durationS: sixteenthS * 0.85,
        type: 'sine',
        gain: spec.arpGain,
        attackS: 0.004,
        pan: idx % 2 === 0 ? 0.35 : -0.35,
        delayS: lead + step * sixteenthS,
        bus,
      });
    });

    if (!drums) {
      // 控えめなビート感: 1拍目の柔らかいキック + 各拍裏のクローズハット
      this.tone({
        freq: 58,
        endFreq: 34,
        durationS: 0.18,
        type: 'sine',
        gain: spec.kickGain,
        drive: 3,
        curve: 'asym',
        delayS: lead,
        bus,
      });
      this.noiseBurst({
        durationS: 0.03,
        filterHz: 160,
        filterType: 'lowpass',
        gain: spec.kickGain * 0.4,
        attackS: 0.001,
        delayS: lead,
        bus,
      });
      for (let i = 1; i < spec.beatsPerBar * 2; i += 2) {
        this.noiseBurst({
          durationS: 0.02,
          filterHz: 7500,
          filterType: 'highpass',
          gain: spec.hatGain,
          attackS: 0.0005,
          delayS: lead + i * eighthS,
          bus,
        });
      }
    }

    this.menuBgmBarIndex += 1;
    this.menuBgmNextBarTime += barS;
    if (typeof window === 'undefined') return; // 次小節のチェーンのみ省略(今小節の発音は完了済み)
    const fireInMs = Math.max(0, (this.menuBgmNextBarTime - this.ctx.currentTime - 0.15) * 1000);
    this.menuBgmTimer = window.setTimeout(() => this._scheduleMenuBgmBar(), fireInMs);
  }

  // ── アンビエンス(プロシージャル環境音)のファサード ──────────────────
  // 4秒のブラウンノイズ・シームレスループを1回だけ生成してエンジンへ渡す
  startAmbience(stage: { id?: string; palette: StagePalette; size: number; obstacleCount: number }): void {
    if (!this.ctx || !this.ambBus) return;
    this.air?.start(stage.id ?? '');
    const loop = this.ensureAmbLoopBuffer();
    if (!loop) return;
    if (!this.ambience) {
      this.ambience = new AmbienceEngine(this.ctx, this.ambBus, loop);
    }
    this.ambience.start(deriveAmbientProfile(stage.palette, stage.size, stage.obstacleCount));
  }

  // 4秒ブラウンノイズ・シームレスループの単一生成点(アンビエンス/大群ベッドで共用)
  private ensureAmbLoopBuffer(): AudioBuffer | null {
    if (!this.ctx) return null;
    if (!this.ambLoopBuffer) {
      const sr = this.ctx.sampleRate;
      this.ambLoopBuffer = this.ctx.createBuffer(1, sr * 4, sr);
      const data = this.ambLoopBuffer.getChannelData(0);
      fillBrownNoise(data);
      makeSeamlessLoop(data, Math.floor(sr * 0.1));
    }
    return this.ambLoopBuffer;
  }

  // R54 音響2: ゾンビ大群ベッド。ZombieDirector側(M-AU)が密度(0..1)と平均距離(m)を
  // 間欠的に与える(毎フレームでも可、εガードはベッド側)。密度0が続けば自動で畳まれる
  setHordeDensity(density01: number, avgDistM: number): void {
    if (!this.ctx || !this.ambBus) return;
    if (!this.hordeBed) {
      const loop = this.ensureAmbLoopBuffer();
      if (!loop) return;
      this.hordeBed = new ZombieHordeBed(this.ctx, this.ambBus, loop);
    }
    this.hordeBed.setDensity(density01, avgDistM);
  }

  stopAmbience(): void {
    // ポーズ放置後のstaleなエンジン時計を現在へ進めてからフェード開始する
    if (this.ctx && this.ambience) this.ambience.tick(this.ctx.currentTime);
    this.ambience?.stop();
    this.air?.stop();
  }

  tickAmbience(): void {
    if (!this.ctx) return;
    this.ambience?.tick(this.ctx.currentTime);
    if (!this.air) return;
    const was = this.air.playing;
    this.air.tick(this.ctx.currentTime);
    // 焼き上がるまでは合成の風で繋ぎ、鳴り始めたら引き継ぐ
    if (!was && this.air.playing) this.ambience?.stop();
  }

  pauseAmbience(paused: boolean): void {
    this.air?.setPaused(paused);
    if (paused && this.ctx && this.ambience) this.ambience.tick(this.ctx.currentTime);
    this.ambience?.setPaused(paused);
  }

  pauseCombatLoops(paused: boolean): void {
    // R54-W1 Q3: ポーズ中は無線TTS(ラジオ台詞)も止める(main.tsがmatch pause/finalkillcam
    // 突入時にこのメソッドを呼ぶため、ここが「試合の一時停止」の集約点として自然)
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      applySpeechPause(window.speechSynthesis, paused);
    }
    if (this._lightningHumGain && this.ctx) {
      const now = this.ctx.currentTime;
      this._lightningHumGain.gain.cancelScheduledValues(now);
      this._lightningHumGain.gain.setValueAtTime(paused ? 0 : 0.04, now);
    }
    if (this._raiteiAuraOut && this.ctx) {
      const now = this.ctx.currentTime;
      this._raiteiAuraOut.gain.cancelScheduledValues(now);
      this._raiteiAuraOut.gain.setValueAtTime(paused ? 0 : 1, now);
    }
    // R54 音響2: 大群ベッドと排他ステムもポーズに追従(内容の拍スケジュールはtickBgm側)
    this.hordeBed?.setPaused(paused);
    if (this.bgmStemGainNode && this.ctx) {
      const tp = this.ctx.currentTime;
      const g = this.bgmStemGainNode.gain;
      g.cancelScheduledValues(tp);
      const target =
        !paused && this.bgmStemPlaying && this.bgmStemFadeOutUntil === 0
          ? stemTargetGain(this.bgmStemIntensity)
          : 0.0001;
      g.setTargetAtTime(target, tp, 0.1);
    }
    if (paused) {
      if (this.distantBattleTimer) {
        clearTimeout(this.distantBattleTimer);
        this.distantBattleTimer = 0;
      }
      // 黒雷帝遠雷タイマーをポーズ時に一時停止(フラグは維持)
      if (this._kokuraiThunderTimer) {
        clearTimeout(this._kokuraiThunderTimer);
        this._kokuraiThunderTimer = 0;
      }
      // 黒帝心臓音タイマーをポーズ時に一時停止(フラグは維持)
      if (this._darkEmperorAuraTimer) {
        clearTimeout(this._darkEmperorAuraTimer);
        this._darkEmperorAuraTimer = 0;
      }
    } else if (this.distantBattleActive && !this.distantBattleTimer) {
      this.scheduleDistantBoom();
    }
    // 黒雷帝遠雷: ポーズ解除後にスケジューラ再開(フラグがまだ立っている場合)
    if (!paused && this._kokuraiThunderActive && !this._kokuraiThunderTimer) {
      this._scheduleKokuraiThunder();
    }
    // 黒帝心臓音: ポーズ解除後に再開(フラグがまだ立っている場合)
    if (!paused && this._darkEmperorAuraActive && !this._darkEmperorAuraTimer) {
      this._scheduleBlackEmperorHeartbeat();
    }
  }

  // 試合が終わっても、試合を破棄するまで鳴り続ける物を止める(読み上げは途中で切らない)
  stopCombatLoops(): void {
    // 試合が終わったら、予約した銃声や打点は残さない(結果画面の手応え音は ui 分類なので残る)
    for (const cat of ['own', 'tail', 'foley', 'enemy', 'etail', 'impact', 'foot', 'expl', 'ult'] as const) this.mixer?.stopCat(cat, 0.25);
    this.baked?.reset();
    this.hordeBed?.finalize();
    this.hordeBed = null;
    this.stopDistantBattle();
    this.setLightningHum(false);
    this.stopKokuraiThunder();
    this.setDarkEmperorAura(false);
    this.setRaiteiAura(false);
  }

  // ── 遠方戦場アンビエンス(BF5式 distant battle) ─────────────────────────
  // 4-12sのランダム間欠で砲声/爆発を合成: 低域ランブル(40-80Hz)+サブトーン+確率的クラック。
  // 音量控えめ(没入の背景=戦場感の底上げ)。対戦/ゾンビモード中のみ流す想定。
  // quiesce()で自動停止するため後始末は不要。

  startDistantBattle(): void {
    if (this.distantBattleActive) return;
    this.distantBattleActive = true;
    this.scheduleDistantBoom();
  }

  stopDistantBattle(): void {
    this.distantBattleActive = false;
    if (this.distantBattleTimer) {
      clearTimeout(this.distantBattleTimer);
      this.distantBattleTimer = 0;
    }
  }

  private scheduleDistantBoom(): void {
    if (!this.distantBattleActive || typeof window === 'undefined') return;
    const delayMs = (4 + this.rng() * 8) * 1000; // 4-12s
    this.distantBattleTimer = window.setTimeout(() => {
      this.fireDistantBoom();
      this.scheduleDistantBoom(); // 次イベントをチェーン
    }, delayMs);
  }

  // 砲声1発を合成: 低域ランブル(40-80Hz)+サブトーン+確率的クラックトランジェント
  private fireDistantBoom(): void {
    if (!this.ctx || !this.sfxBus) return;
    if (this.baked?.distantBattle()) return;
    const pan = (this.rng() * 2 - 1) * 0.85;   // ランダムな方向(-0.85..0.85)
    const gain = 0.05 + this.rng() * 0.035;     // 0.05-0.085 (控えめな背景音)
    const rumbleHz = 40 + this.rng() * 40;      // 40-80Hz ランブル基音
    const dur = 0.5 + this.rng() * 0.4;         // 0.5-0.9s
    // 低域ランブル体(砲声のボディ)。wet:0.3で微かな残響尾を乗せる
    this.noiseBurst({
      durationS: dur,
      filterHz: rumbleHz * 2,
      filterType: 'lowpass',
      gain,
      pan,
      attackS: 0.04,
      wet: 0.3,
    });
    // サブトーン(衝撃波の低音芯。asymで小型スピーカーにも芯を残す)
    this.tone({
      freq: rumbleHz,
      endFreq: rumbleHz * 0.6,
      durationS: dur * 0.8,
      type: 'sine',
      gain: gain * 0.5,
      pan,
      drive: 3,
      curve: 'asym',
      wet: 0.25,
    });
    // 確率的クラックトランジェント(砲声のアタック感。~55%の確率で加える)
    if (this.rng() > 0.45) {
      this.noiseBurst({
        durationS: 0.02,
        filterHz: 1200,
        filterType: 'bandpass',
        q: 3,
        gain: gain * 0.55,
        pan,
        attackS: 0.001,
        wet: 0.2,
      });
    }
  }

  // quit/試合遷移の後始末を単一路に集約。メニュー往復でオーディオ状態を完全初期化する
  quiesce(): void {
    this.mixer?.stopAll(0.08);
    this.baked?.reset();
    this.stopBgm();
    this.menuBgmStop(); // R57②: メニューBGMも試合開始/dispose時に確実に畳む
    this.stopAmbience();
    // R54 音響2: スライドループ/大群ベッド/排他ステム/屋内残響を必ず初期状態へ畳む
    this.slideStop();
    this.hordeBed?.finalize();
    this.hordeBed = null;
    this.bgmStemPlaying = null;
    this.bgmStemFadeOutUntil = 0;
    this.indoor01 = 0;
    if (this.bgmStemGainNode && this.ctx) {
      const tq = this.ctx.currentTime;
      this.bgmStemGainNode.gain.cancelScheduledValues(tq);
      this.bgmStemGainNode.gain.setValueAtTime(0.0001, tq);
    }
    this.stopDistantBattle(); // 遠方戦場アンビエンスの setTimeout を確実に解除
    // R53: 帝王BGM転調の後始末 — 次試合が黒雷帝BGMで始まる事故を防ぐ(setMusicProfileは
    // 次のlaunchで正しいムードキーが来れば切り替わるため、状態フラグのみ落とせば安全)
    this.emperorBgmState = null;
    this.emperorPrevProfileKey = null;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      // dmrロングテール/パッドのメニュー漏れ防止(300ms後に設定値へ復帰)
      for (const node of [this.reverbReturn, this.longReturn]) {
        node?.gain.setTargetAtTime(0.0001, now, 0.05);
      }
      setTimeout(() => {
        if (!this.ctx) return;
        const t = this.ctx.currentTime;
        if (this.reverbReturn) {
          this.reverbReturn.gain.cancelScheduledValues(t);
          this.reverbReturn.gain.setValueAtTime(REVERB_PRESETS[this.currentPreset].ret, t);
        }
        if (this.longReturn) {
          this.longReturn.gain.cancelScheduledValues(t);
          this.longReturn.gain.setValueAtTime(
            this.currentPreset === 'dead' || this.currentPreset === 'indoor' ? 0.7 * 0.4 : 0.7,
            t,
          );
        }
      }, 300);
      if (this.tinnitusDuck) {
        this.tinnitusDuck.gain.cancelScheduledValues(now);
        this.tinnitusDuck.gain.setValueAtTime(1, now);
      }
      if (this.wetMaster) {
        this.wetMaster.gain.cancelScheduledValues(now);
        this.wetMaster.gain.setValueAtTime(this.sfxVol, now);
      }
      this.healthLp?.frequency.setValueAtTime(20000, now);
      // 瀕死こもりの残響側も必ず復元(差分ガードが次回の復元を弾くため、ここが唯一の機会)
      if (this.reverbLpf) {
        this.reverbLpf.frequency.cancelScheduledValues(now);
        this.reverbLpf.frequency.setValueAtTime(5200, now);
      }
    }
    // 雷帝帯電ハムを確実に停止
    this.setLightningHum(false);
    // 黒雷帝遠雷スケジューラを確実に停止
    this.stopKokuraiThunder();
    // 黒帝心臓音オーラを確実に停止
    this.setDarkEmperorAura(false);
    // 雷帝オーラを確実に停止
    this.setRaiteiAura(false);
    // 長尺ボイス(耳鳴り/フラッシュリング等)を止め、読み上げも破棄する
    for (const v of this.longVoices) {
      try {
        v.stop();
      } catch {
        /* already stopped */
      }
    }
    this.longVoices.clear();
    if (this.speakTimer) {
      clearTimeout(this.speakTimer);
      this.speakTimer = 0;
    }
    // R53-W2: radioSpeak の孤児onend/onerrorコールバックを無効化(メニューでの遅延beep防止)
    this.radioSpeakGen += 1;
    if (typeof window !== 'undefined') window.speechSynthesis?.cancel();
    this.tinnitusUntilS = 0;
    this.lastHealthCutoff = 20000;
    this.duckRecoverTarget = 1;
    this.voiceLog.length = 0;
  }

  // ═══════════════════════════════════════════════════════════════════
  // R53-W2 コンテンツ拡張API群(ゾンビ拡充/ストーリー帝王編/S&D)。
  // 全て tone()/noiseBurst() 経由(自動でvoiceLog計上+0.5s超はlongVoices登録=quiesceで確実停止)。
  // 内部で setTimeout/setInterval を新規に持つ関数は無し(fuseTick等も呼び出し側の周期呼びで
  // 加速を表現する既存 heartbeat()/raiteiHumTick() 流儀を踏襲)。radioSpeak のみ onend/onerror
  // コールバックを持つため、radioSpeakGen で quiesce() 後の孤児発火を無効化する。
  // ═══════════════════════════════════════════════════════════════════

  // ── 鍛神台(Pack-a-Punch風)改造 ──────────────────────────────────────
  // 2.5s三段: 重い機械圧着(0-0.5s)→金属研磨(0.85-1.75s)→完成チャイム(荘厳・1.95-2.5s)
  papUpgrade(): void {
    this.duck(-6, 0.15, 0.4);
    if (this.baked?.sting('upgrade', -8, { bus: 'sfx' })) return;
    // 第1段: 重い機械圧着(低域インパクト+油圧の唸り)
    this.tone({ freq: 45, endFreq: 22, durationS: 0.5, type: 'sine', gain: 0.55, drive: 9, curve: 'asym' });
    this.noiseBurst({ durationS: 0.4, filterHz: 500, filterType: 'lowpass', gain: 0.4, attackS: 0.01 });
    this.noiseBurst({ durationS: 0.06, filterHz: 1400, filterType: 'bandpass', q: 3, gain: 0.3, attackS: 0.002 });
    this.tone({ freq: 90, endFreq: 130, durationS: 0.6, type: 'sawtooth', gain: 0.18, drive: 3, delayS: 0.1 });
    // 第2段: 金属研磨(高域ノイズの持続スイープ+断続クラック火花)
    this.noiseBurst({ durationS: 0.9, filterHz: 1800, filterEndHz: 3400, filterType: 'bandpass', q: 6, gain: 0.28, delayS: 0.85, playbackJitter: 0.04 });
    this.noiseBurst({ durationS: 0.9, filterHz: 2600, filterEndHz: 4200, filterType: 'bandpass', q: 8, gain: 0.16, delayS: 0.95 });
    for (let i = 0; i < 5; i += 1) {
      this.noiseBurst({ durationS: 0.02, filterHz: 5200, filterType: 'bandpass', q: 5, gain: 0.14 * (0.5 + this.rng() * 0.5), delayS: 0.9 + i * 0.15 + this.rng() * 0.05, attackS: 0.001 });
    }
    // 第3段: 完成チャイム(荘厳な上昇和音+低音の支え)
    const chime = [523.25, 659.25, 784.0, 1046.5]; // C5-E5-G5-C6
    for (let i = 0; i < chime.length; i += 1) {
      this.tone({ freq: chime[i]!, durationS: 0.6 - i * 0.05, type: 'sine', gain: 0.32 - i * 0.03, delayS: 1.95 + i * 0.09, attackS: 0.01, wet: 0.5 });
    }
    this.tone({ freq: 130.81, endFreq: 196, durationS: 0.8, type: 'triangle', gain: 0.22, delayS: 1.95, attackS: 0.02 });
  }

  // 鍛神台: 資金不足の拒否音(短い下降ブザー)
  papDeny(): void {
    if (this.baked?.sting('deny', -17)) return;
    this.tone({ freq: 220, endFreq: 140, durationS: 0.12, type: 'square', gain: 0.22, bus: this.uiBus ?? undefined });
    this.tone({ freq: 160, endFreq: 90, durationS: 0.14, type: 'square', gain: 0.18, delayS: 0.1, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.05, filterHz: 900, filterType: 'lowpass', gain: 0.12, bus: this.uiBus ?? undefined });
  }

  // ── W4D: S&D爆弾のドロップ/拾得(緊張の要所の情報音。uiBus=常時明瞭・ワンショット) ──
  sndBombDrop(): void {
    // 落下アラーム: 下降2音+金属的な着地タップ
    this.tone({ freq: 680, endFreq: 520, durationS: 0.12, type: 'square', gain: 0.2, bus: this.uiBus ?? undefined });
    this.tone({ freq: 460, endFreq: 320, durationS: 0.16, type: 'square', gain: 0.18, delayS: 0.11, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.05, filterHz: 2200, filterType: 'bandpass', q: 4, gain: 0.16, delayS: 0.2, attackS: 0.002, bus: this.uiBus ?? undefined });
  }

  sndBombPickup(): void {
    // 拾得: 上昇2音+短いクリック(killconfirmタグ回収の音階系譜)
    this.tone({ freq: 540, endFreq: 720, durationS: 0.1, type: 'triangle', gain: 0.2, bus: this.uiBus ?? undefined });
    this.tone({ freq: 760, endFreq: 980, durationS: 0.12, type: 'triangle', gain: 0.18, delayS: 0.09, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.03, filterHz: 4200, filterType: 'bandpass', q: 5, gain: 0.1, attackS: 0.001, bus: this.uiBus ?? undefined });
  }

  // ── W4D: ドア(封印ゲート)開放 — 1750ptの解錠に相応しい重ラッチ+短い上昇チャイム ──
  doorUnlock(): void {
    if (this.baked?.sting('door', -9, { bus: 'sfx' })) return;
    // 重い閂の解除
    this.tone({ freq: 70, endFreq: 38, durationS: 0.3, type: 'sine', gain: 0.42, drive: 6, curve: 'asym' });
    this.noiseBurst({ durationS: 0.12, filterHz: 700, filterType: 'lowpass', gain: 0.26, attackS: 0.005 });
    this.noiseBurst({ durationS: 0.05, filterHz: 1800, filterType: 'bandpass', q: 4, gain: 0.2, delayS: 0.12, attackS: 0.002 });
    // 解錠チャイム(papUpgrade完成チャイムの短縮系譜: C5-G5-C6)
    const chime = [523.25, 784.0, 1046.5];
    for (let i = 0; i < chime.length; i += 1) {
      this.tone({ freq: chime[i]!, durationS: 0.42 - i * 0.06, type: 'sine', gain: 0.24 - i * 0.04, delayS: 0.28 + i * 0.08, attackS: 0.01, wet: 0.4 });
    }
  }

  // ── パワーアップ(BO2風ジングル) ─────────────────────────────────────
  powerUpPickup(kind: PowerUpKind): void {
    const rate = { insta: 1.12, double: 1, nuke: 0.62, maxammo: 0.88, carpenter: 0.78 }[kind];
    if (this.baked?.sting('pickup', -11, { rate })) {
      if (kind === 'nuke') this.heavy([['boom', 0.4, 0.4]], 8);
      return;
    }
    switch (kind) {
      case 'insta': {
        // 鋭い上昇トリル(5音)
        const seq = [880, 1046.5, 1244.5, 1568, 1975.5];
        for (let i = 0; i < seq.length; i += 1) {
          this.tone({ freq: seq[i]!, durationS: 0.09, type: 'square', gain: 0.3 - i * 0.02, delayS: i * 0.045, attackS: 0.001, bus: this.uiBus ?? undefined });
        }
        this.noiseBurst({ durationS: 0.15, filterHz: 6000, filterType: 'highpass', gain: 0.15, delayS: 0.2, bus: this.uiBus ?? undefined });
        break;
      }
      case 'double': {
        // 2音のこだま(倍加を示す反復)
        this.tone({ freq: 784, durationS: 0.1, type: 'triangle', gain: 0.3, bus: this.uiBus ?? undefined });
        this.tone({ freq: 784, durationS: 0.1, type: 'triangle', gain: 0.24, delayS: 0.14, bus: this.uiBus ?? undefined });
        this.tone({ freq: 1046.5, durationS: 0.14, type: 'triangle', gain: 0.26, delayS: 0.22, bus: this.uiBus ?? undefined });
        break;
      }
      case 'nuke': {
        // 低い爆発前振り(サイレン上昇)→sting
        this.tone({ freq: 90, endFreq: 55, durationS: 0.5, type: 'sawtooth', gain: 0.3, drive: 4, bus: this.uiBus ?? undefined });
        this.tone({ freq: 55, endFreq: 200, durationS: 0.35, type: 'sawtooth', gain: 0.22, delayS: 0.35, bus: this.uiBus ?? undefined });
        this.noiseBurst({ durationS: 0.05, filterHz: 3000, filterType: 'bandpass', gain: 0.3, delayS: 0.68, attackS: 0.001, bus: this.uiBus ?? undefined });
        break;
      }
      case 'maxammo': {
        // 機械装填音+明るいディン
        this.noiseBurst({ durationS: 0.05, filterHz: 2400, filterType: 'bandpass', q: 4, gain: 0.26, bus: this.uiBus ?? undefined });
        this.tone({ freq: 600, endFreq: 300, durationS: 0.06, type: 'triangle', gain: 0.2, delayS: 0.05, bus: this.uiBus ?? undefined });
        this.tone({ freq: 1318.5, durationS: 0.18, type: 'sine', gain: 0.3, delayS: 0.13, bus: this.uiBus ?? undefined });
        break;
      }
      case 'carpenter': {
        // 木材ハンマー打ち(3連打)+仕上げのディン
        for (let i = 0; i < 3; i += 1) {
          this.tone({ freq: 340, endFreq: 180, durationS: 0.05, type: 'triangle', gain: 0.26, delayS: i * 0.09, bus: this.uiBus ?? undefined });
          this.noiseBurst({ durationS: 0.03, filterHz: 1200, filterType: 'bandpass', gain: 0.18, delayS: i * 0.09, bus: this.uiBus ?? undefined });
        }
        this.tone({ freq: 523.25, durationS: 0.16, type: 'sine', gain: 0.22, delayS: 0.32, bus: this.uiBus ?? undefined });
        break;
      }
      default: {
        const _exhaustive: never = kind;
        return _exhaustive;
      }
    }
  }

  // パワーアップ失効の下降音(種別共通)
  powerUpExpire(): void {
    this.tone({ freq: 700, endFreq: 260, durationS: 0.35, type: 'triangle', gain: 0.22, bus: this.uiBus ?? undefined });
    this.tone({ freq: 350, endFreq: 130, durationS: 0.3, type: 'sine', gain: 0.16, delayS: 0.08, bus: this.uiBus ?? undefined });
  }

  // ── ゾンビ変異体 ────────────────────────────────────────────────────
  // 爆発体(Blast)の自爆: explosion()より軽量な中距離破裂+破片散布
  variantBlastExplode(): void {
    this.duck(-7, 0.08);
    this.noiseBurst({ durationS: 0.35, filterHz: 650, filterType: 'lowpass', gain: 0.6, drive: 5 });
    this.tone({ freq: 70, endFreq: 26, durationS: 0.4, type: 'sine', gain: 0.42, drive: 6, curve: 'asym' });
    this.noiseBurst({ durationS: 0.02, filterHz: 2600, filterType: 'highpass', gain: 0.35, attackS: 0.001 });
    for (let i = 0; i < 4; i += 1) {
      this.noiseBurst({
        durationS: 0.03 + this.rng() * 0.02,
        filterHz: this.jit(1000 + this.rng() * 1500, 0.1),
        filterType: 'bandpass',
        q: 3,
        gain: 0.09 - i * 0.01,
        pan: Math.max(-1, Math.min(1, (this.rng() * 2 - 1) * 0.6)),
        delayS: 0.08 + i * 0.05,
      });
    }
  }

  // 毒霧体(Miasma)の破裂: 湿った破裂+持続シュー音(ambience流儀=長めのnoiseBurstで自然減衰。
  // 内部ループ管理を持たないため停止APIも quiesce登録も不要)
  variantMiasmaBurst(): void {
    this.noiseBurst({ durationS: 0.09, filterHz: 500, filterType: 'lowpass', gain: 0.32, attackS: 0.005 });
    this.tone({ freq: 180, endFreq: 90, durationS: 0.12, type: 'triangle', gain: 0.18 });
    this.noiseBurst({ durationS: 1.8, filterHz: 3200, filterType: 'bandpass', q: 0.7, gain: 0.14, attackS: 0.06, delayS: 0.05 });
    this.noiseBurst({ durationS: 1.6, filterHz: 2200, filterType: 'bandpass', q: 0.9, gain: 0.08, attackS: 0.08, delayS: 0.15 });
  }

  // 甲殻体(Shell)への被弾: 硬い金属的弾き(装甲貫通できない打撃感)
  shellHit(): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastShellHitS < 0.03 || this.liveVoices() > 220) return;
    this.lastShellHitS = now;
    this.tone({ freq: 1400, endFreq: 700, durationS: 0.05, type: 'square', gain: 0.22, attackS: 0.001 });
    this.noiseBurst({ durationS: 0.02, filterHz: 4200, filterType: 'bandpass', q: 6, gain: 0.24, attackS: 0.001 });
    this.tone({ freq: 220, endFreq: 90, durationS: 0.04, type: 'triangle', gain: 0.14 });
  }

  // ── 特殊ラウンド(餓鬼の大群) ────────────────────────────────────────
  // 心拍加速(uiBus・体内音)+群れの咆哮(sfxBus・detuneコーラス+パン分散)
  specialRoundStart(): void {
    this.duck(-8, 0.2, 0.5);
    if (this.baked?.sting('horde', -7, { bus: 'sfx' })) return;
    const beatTimes = [0, 0.32, 0.58, 0.78];
    for (const t of beatTimes) {
      this.tone({ freq: 60, endFreq: 34, durationS: 0.12, type: 'sine', gain: 0.4, drive: 5, curve: 'asym', delayS: t, bus: this.uiBus ?? undefined });
    }
    const growls: { pan: number; det: number }[] = [
      { pan: -0.5, det: -20 },
      { pan: 0.2, det: 10 },
      { pan: 0.6, det: -8 },
      { pan: -0.1, det: 18 },
    ];
    for (const g of growls) {
      this.tone({ freq: 85, endFreq: 45, durationS: 1.1, type: 'sawtooth', gain: 0.16, drive: 4, detuneCents: g.det, pan: g.pan, delayS: 0.15 + this.rng() * 0.1 });
      this.noiseBurst({ durationS: 0.5, filterHz: 700, filterType: 'bandpass', q: 0.8, gain: 0.1, pan: g.pan, delayS: 0.2 + this.rng() * 0.15 });
    }
    this.noiseBurst({ durationS: 0.3, filterHz: 2200, filterType: 'bandpass', q: 1.5, gain: 0.2, delayS: 0.9 });
  }

  // 特殊ラウンド撃破: 報酬ジングル
  specialRoundClear(): void {
    const seq = [659.25, 880, 1046.5, 1318.5];
    for (let i = 0; i < seq.length; i += 1) {
      this.tone({ freq: seq[i]!, durationS: 0.14, type: 'sine', gain: 0.32 - i * 0.03, delayS: i * 0.07, attackS: 0.002, bus: this.uiBus ?? undefined });
    }
    this.noiseBurst({ durationS: 0.2, filterHz: 6500, filterType: 'highpass', gain: 0.14, delayS: 0.28, bus: this.uiBus ?? undefined });
    this.tone({ freq: 164.81, endFreq: 220, durationS: 0.4, type: 'triangle', gain: 0.2, delayS: 0.05, bus: this.uiBus ?? undefined });
  }

  // ── 無線(ストーリー帝王編) ──────────────────────────────────────────
  // 話者別スケルチ(通話開始/終了の頭出し)。無線本文は radioSpeak が既存TTSで担う
  radioBeep(speaker: RadioSpeaker): void {
    const s = RADIO_SQUELCH_SPECS[speaker];
    this.noiseBurst({ durationS: 0.05, filterHz: s.noiseHz, filterType: 'bandpass', q: s.q, gain: 0.16, attackS: 0.002, drive: s.drive, curve: s.curve, bus: this.uiBus ?? undefined });
    this.tone({ freq: s.carrierHz, durationS: 0.035, type: 'square', gain: 0.08, bus: this.uiBus ?? undefined });
  }

  // 無線発話ラッパー: 前beep→(話者プロソディで)TTS読み上げ→発話終了で後beep。
  // 発話終了は SpeechSynthesisUtterance.onend/onerror で検知(推定時間の決め打ちをしない)。
  // quiesce()で世代カウンタを進めることで、後beepの孤児コールバックを無効化する。
  radioSpeak(speaker: RadioSpeaker, text: string): void {
    // 読み上げを使わない時は、合図音と声らしい音だけを流して文は字幕に任せる
    if (!this.speechVoice) {
      if (!this.radioCue(text, speaker, 1)) this.radioBeep(speaker);
      return;
    }
    this.radioBeep(speaker);
    const gen = (this.radioSpeakGen += 1);
    this.speakAnnounce(text, 1, {
      cancel: false,
      delayMs: 120,
      prosody: radioProsodyFor(speaker),
      onEnd: () => {
        if (gen === this.radioSpeakGen) this.radioBeep(speaker);
      },
    });
  }

  // 話者ごとに声の高さ(再生速度)を変える
  private radioCue(text: string, speaker: RadioSpeaker, vol: number): boolean {
    const volume = Math.max(0, Math.min(1, vol));
    if (volume <= 0) return true;
    const rate = { kagerou: 0.9, homura: 1.1, hibana: 1.2, kurogane: 0.74, rei: 1 }[speaker];
    const seconds = this.baked?.radio(text.length, rate, -15 + 20 * Math.log10(volume * this.voVol + 1e-3)) ?? 0;
    if (seconds <= 0) return false;
    this.duck(-6, seconds * 0.8, 0.3);
    return true;
  }

  // ── S&D(設置/解除) ──────────────────────────────────────────────────
  // 設置中の断続ビープ。進捗による加速(呼び出し間隔の短縮)は呼び出し側が担う
  sndPlantTick(): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastPlantTickS < 0.02 || this.liveVoices() > 220) return;
    this.lastPlantTickS = now;
    this.tone({ freq: 1500, durationS: 0.045, type: 'square', gain: 0.16, attackS: 0.001, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.02, filterHz: 4200, filterType: 'bandpass', q: 5, gain: 0.1, bus: this.uiBus ?? undefined });
  }

  // 設置完了の全体警告ステム
  sndPlanted(): void {
    this.tone({ freq: 220, endFreq: 110, durationS: 0.5, type: 'sawtooth', gain: 0.3, drive: 4, bus: this.uiBus ?? undefined });
    this.noiseBurst({ durationS: 0.08, filterHz: 3000, filterType: 'bandpass', gain: 0.22, attackS: 0.002, bus: this.uiBus ?? undefined });
    for (let i = 0; i < 3; i += 1) {
      this.tone({ freq: 1800, durationS: 0.08, type: 'square', gain: 0.2, delayS: 0.15 + i * 0.22, bus: this.uiBus ?? undefined });
    }
  }

  // ヒューズ鼓動(urgency01: 0=平常..1=切迫)。pitch/rateの上昇は呼び出し引数で表現し、
  // 呼び出し頻度の加速(≒rate)は呼び出し側が担う(heartbeat()/raiteiHumTick()と同じ流儀)
  sndFuseTick(urgency01: number): void {
    const u = Math.max(0, Math.min(1, urgency01));
    const now = this.ctx?.currentTime ?? 0;
    if (now - this.lastFuseTickS < 0.02 || this.liveVoices() > 220) return;
    this.lastFuseTickS = now;
    const freq = 700 + u * 900; // 700→1600Hz
    this.tone({ freq, durationS: 0.05 - u * 0.02, type: 'sine', gain: 0.22 + u * 0.12, attackS: 0.001, bus: this.uiBus ?? undefined });
    if (u > 0.6) {
      this.noiseBurst({ durationS: 0.015, filterHz: 5000, filterType: 'bandpass', gain: 0.12 * u, bus: this.uiBus ?? undefined });
    }
  }

  // 解除の安堵(下降する温かい和音)
  sndDefused(): void {
    const seq = [1046.5, 880, 659.25];
    for (let i = 0; i < seq.length; i += 1) {
      this.tone({ freq: seq[i]!, durationS: 0.25, type: 'sine', gain: 0.26 - i * 0.03, delayS: i * 0.09, attackS: 0.005, bus: this.uiBus ?? undefined });
    }
    this.noiseBurst({ durationS: 0.3, filterHz: 400, filterType: 'lowpass', gain: 0.1, delayS: 0.05, bus: this.uiBus ?? undefined });
  }

  // 起爆: 既存explosion系の流用+専用サブブーム(explosion()が内部でduckするため二重duckしない)
  sndDetonate(): void {
    this.explosion(0, 6);
    this.rocketSubBoom(0, 6);
    this.tone({ freq: 34, endFreq: 12, durationS: 1.0, type: 'sine', gain: 0.5, drive: 10, curve: 'asym', delayS: 0.03 });
  }

  // ラウンド勝敗の確定ジングル
  sndRoundWin(won: boolean): void {
    if (won) {
      const seq = [659.25, 880, 1046.5, 1318.5];
      for (let i = 0; i < seq.length; i += 1) {
        this.tone({ freq: seq[i]!, durationS: 0.18, type: 'triangle', gain: 0.3 - i * 0.03, delayS: i * 0.08, attackS: 0.002, bus: this.uiBus ?? undefined });
      }
    } else {
      const seq = [523.25, 440, 349.23, 293.66];
      for (let i = 0; i < seq.length; i += 1) {
        this.tone({ freq: seq[i]!, durationS: 0.22, type: 'sawtooth', gain: 0.24 - i * 0.02, delayS: i * 0.09, attackS: 0.002, bus: this.uiBus ?? undefined });
      }
    }
  }

  // ── 帝王編ボス(黒鋼/クロガネ) ───────────────────────────────────────
  // フェーズ遷移スティング。黒雷帝(kokurai系)の系譜=低域プレッシャー一撃+電撃クラック連打
  kuroganePhase(phase: 2 | 3): void {
    const big = phase === 3;
    this.duck(big ? -14 : -10, big ? 0.3 : 0.2, 0.6);
    this.tone({ freq: big ? 26 : 34, endFreq: big ? 9 : 14, durationS: big ? 1.2 : 0.9, type: 'sine', gain: big ? 0.62 : 0.5, drive: big ? 13 : 10, curve: 'asym' });
    this.noiseBurst({ durationS: 0.03, filterHz: big ? 4400 : 3800, filterType: 'bandpass', q: 2, gain: big ? 0.5 : 0.4, attackS: 0.001 });
    const strikes = big ? [0, 0.18, 0.4] : [0, 0.22];
    for (const d of strikes) {
      this.noiseBurst({ durationS: 0.02, filterHz: 6000, filterType: 'bandpass', q: 3, gain: 0.4, attackS: 0.001, delayS: d });
    }
    this.tone({ freq: 55, endFreq: big ? 70 : 60, durationS: big ? 2.0 : 1.4, type: 'sawtooth', gain: big ? 0.24 : 0.18, drive: 3, delayS: 0.15 });
  }

  // 撃破: 終焉の長い残響(gokuraiZetsumetsu同格の重み)
  kuroganeDefeat(): void {
    this.duck(-20, 0.5, 1.2);
    this.tone({ freq: 20, endFreq: 6, durationS: 2.5, type: 'sine', gain: 0.6, drive: 14, curve: 'asym', delayS: 0.1 });
    this.noiseBurst({ durationS: 0.05, filterHz: 3200, filterType: 'bandpass', q: 1.5, gain: 0.45, attackS: 0.002, delayS: 0.1 });
    this.noiseBurst({ durationS: 4.5, filterHz: 200, filterType: 'lowpass', gain: 0.3, delayS: 0.6, attackS: 0.4, wet: 0.6 });
    this.tone({ freq: 48, endFreq: 90, durationS: 5.0, type: 'sawtooth', gain: 0.18, drive: 3, delayS: 0.8 });
    this.tone({ freq: 2200, endFreq: 400, durationS: 3.0, type: 'sine', gain: 0.12, delayS: 1.0 });
  }
}
