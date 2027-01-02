// 航空支援と自走爆弾の音。通り過ぎる物は、音の高さと明るさの移り変わりで速さを出す。
import { between, brown, env, filter, finish, len, mix, pink, rng, saturate, shape, sweep, tone, white, wobble, zeros, type Rng } from '../dsp';

export const STREAK_KINDS = ['jet', 'missile', 'bomb', 'cargo', 'motor'] as const;
export type StreakSoundKind = (typeof STREAK_KINDS)[number];

/** 頭上を抜ける戦闘機。1.15秒で真上に来る */
function jet(sr: number, r: Rng): Float32Array {
  const n = len(3.6, sr);
  const x = zeros(n);
  const over = 1.15;
  const near = (t: number, w: number): number => 1 / (1 + ((t - over) / w) ** 2);
  const roar = pink(n, r);
  sweep(roar, sr, 'lp', (t) => 260 + 5200 * near(t, 0.28) + 700 * near(t, 1.1), 0.7);
  shape(roar, sr, (t) => (t < over ? near(t, 0.34) : 0.25 * near(t, 0.34) + 0.75 * near(t, 0.9)));
  mix(x, roar, 1.5);
  // 裂くような高い音は、抜けた瞬間に半分の高さまで落ちる
  const tear = white(n, r);
  sweep(tear, sr, 'bp', (t) => 1500 + 2100 / (1 + Math.exp((t - over) * 7)), 1.6);
  shape(tear, sr, (t) => near(t, 0.2));
  mix(x, tear, 0.9);
  const low = brown(n, r);
  filter(low, sr, 'lp', 130, 0.8);
  shape(low, sr, (t) => near(t - 0.25, 0.8));
  mix(x, low, 1.6);
  return saturate(x, 1.5);
}

/** 誘導弾。点火の一撃のあと、噴射が遠ざかる */
function missile(sr: number, r: Rng): Float32Array {
  const n = len(2.1, sr);
  const x = zeros(n);
  const kick = white(len(0.3, sr), r);
  filter(kick, sr, 'lp', 900, 0.8);
  env(kick, sr, 0.07, 0.002);
  mix(x, kick, 1.5);
  const burn = pink(n, r);
  sweep(burn, sr, 'bp', (t) => 1700 * Math.exp(-t * 0.9) + 320, 0.7);
  shape(burn, sr, (t) => Math.min(1, t / 0.05) * Math.exp(-t * 1.5));
  mix(x, burn, 1.8);
  const hiss = white(n, r);
  filter(hiss, sr, 'hp', 3200, 0.7);
  shape(hiss, sr, (t) => Math.min(1, t / 0.03) * Math.exp(-t * 3.2));
  mix(x, hiss, 0.4);
  return saturate(x, 1.4);
}

/** 落ちてくる爆弾の風切り音 */
function bomb(sr: number, r: Rng): Float32Array {
  const n = len(0.95, sr);
  const x = tone(n, sr, (t) => 1750 - 1050 * t, 0);
  const air = white(n, r);
  sweep(air, sr, 'bp', (t) => 2600 - 1300 * t, 3);
  mix(x, air, 1.4);
  shape(x, sr, (t) => Math.min(1, t / 0.35) ** 1.6 * Math.min(1, (0.95 - t) / 0.03));
  return x;
}

/** 物資を運ぶ回転翼機。近づき、止まって落とし、去る */
function cargo(sr: number, r: Rng): Float32Array {
  const n = len(4.6, sr);
  const x = zeros(n);
  const gust = pink(n, r);
  filter(gust, sr, 'bp', 420, 0.7);
  // 羽根が空気をたたく回数で揺らす
  shape(gust, sr, (t) => 0.45 + 0.55 * Math.max(0, Math.sin(t * Math.PI * 2 * 23)) ** 2);
  mix(x, gust, 1.6);
  const whine = tone(n, sr, (t) => 318 + 14 * Math.sin(t * 2.1), 0, 'saw');
  filter(whine, sr, 'bp', 900, 0.9);
  mix(x, whine, 0.22);
  const second = tone(n, sr, (t) => 331 - 10 * Math.sin(t * 1.7), 0, 'saw');
  filter(second, sr, 'bp', 760, 0.9);
  mix(x, second, 0.2);
  return shape(x, sr, (t) => Math.min(1, t / 1.2) ** 1.5 * Math.min(1, (4.6 - t) / 2.4) ** 1.3);
}

/** 自走爆弾のモーター。くり返して鳴らすので、頭と尻をなめらかにつなぐ */
function motor(sr: number, r: Rng): Float32Array {
  const n = len(1, sr);
  const f = Math.round(wobble(r, 186, 0.02));
  const x = zeros(n);
  // 1秒にちょうど整数回ゆれる高さだけを使うと、つなぎ目が出ない
  for (const [k, a] of [[1, 0.55], [2, 0.34], [3, 0.26], [5, 0.14], [8, 0.1]] as const) mix(x, tone(n, sr, () => f * k, between(r, 0, 1)), a);
  for (let i = 0; i < n; i += 1) x[i]! *= 0.82 + 0.18 * Math.sin((i / n) * Math.PI * 2 * 31);
  return saturate(x, 1.8);
}

export function renderStreak(kind: StreakSoundKind, sr: number, seed: number): Float32Array {
  const x = { jet, missile, bomb, cargo, motor }[kind](sr, rng(seed));
  const loops = kind === 'motor';
  return finish([x], sr, 0.98, loops ? 0 : 0.02, loops ? 0 : 0.0003)[0]!;
}
