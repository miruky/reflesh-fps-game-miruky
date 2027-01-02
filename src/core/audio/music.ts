// 打楽器と低い金管で組む曲の部品: メニュー、戦闘の打点、試合開始と勝敗の短い曲。
// drum(音, 出力での峰の倍率, 時刻など) を呼ぶだけで、鳴らす側は知らない。
import type { DrumKind } from './synth/drums';

export interface DrumOpts {
  delayS?: number;
  rate?: number;
  pan?: number;
  lpHz?: number;
}
export type Drum = (kind: DrumKind, gain: number, opts?: DrumOpts) => void;

// brass は A2(110Hz)、braam は A1(55Hz)で焼いてある
const brassRate = (hz: number): number => hz / 110;
const braamRate = (hz: number): number => hz / 55;

/** メニュー曲 1小節ぶんの打点と金管。bar は 0 始まりの通し番号、root は小節の低音(Hz)。 */
export function menuBar(drum: Drum, lead: number, beatS: number, bar: number, root: number): void {
  const at = (beat: number): number => lead + beat * beatS;
  const phrase = bar % 4;
  drum('taiko', 0.2, { delayS: at(0), rate: 0.9 });
  drum('kick', 0.12, { delayS: at(0) });
  drum('taiko', 0.09, { delayS: at(1.5), rate: 1.15, pan: -0.3 });
  drum('kick', 0.1, { delayS: at(2) });
  drum('taiko', 0.13, { delayS: at(2.5), rate: 1.05, pan: 0.3 });
  drum('rim', 0.07, { delayS: at(1), pan: 0.2 });
  drum('rim', 0.07, { delayS: at(3), pan: -0.2 });
  for (let i = 0; i < 8; i += 1) {
    drum('hat', i % 2 === 0 ? 0.022 : 0.034, { delayS: at(i * 0.5), pan: i % 2 === 0 ? -0.35 : 0.35 });
  }
  let hz = root;
  while (hz < 70) hz *= 2;
  if (phrase === 0 || phrase === 2) {
    drum('brass', 0.1, { delayS: at(0), rate: brassRate(hz), pan: -0.25 });
    drum('brass', 0.07, { delayS: at(0), rate: brassRate(hz * 1.498), pan: 0.25 });
  }
  if (phrase === 0) drum('braam', 0.13, { delayS: at(0), rate: braamRate(hz / 2) });
  if (phrase === 3) {
    // 次の頭へ向けた太鼓の刻みと持ち上げ
    for (let i = 0; i < 4; i += 1) drum('tom', 0.06 + i * 0.022, { delayS: at(3 + i * 0.25), rate: 1.2 - i * 0.13, pan: 0.4 - i * 0.27 });
    drum('riser', 0.06, { delayS: at(4) - 1.8 });
  }
}

/** 試合開始の合図(約2秒)。 */
export function matchStart(drum: Drum): void {
  drum('boom', 0.3, { delayS: 0 });
  drum('braam', 0.24, { delayS: 0.02 });
  for (const [t, g] of [[0.42, 0.14], [0.6, 0.16], [0.78, 0.2]] as const) drum('taiko', g, { delayS: t, rate: 1 + (0.78 - t) * 0.25 });
  drum('crash', 0.07, { delayS: 0.96 });
  drum('brass', 0.15, { delayS: 0.96, rate: brassRate(146.83), pan: -0.2 });
  drum('brass', 0.12, { delayS: 0.96, rate: brassRate(220), pan: 0.2 });
  drum('kick', 0.2, { delayS: 0.96 });
}

/** 勝敗の短い曲。 */
export function resultSting(drum: Drum, outcome: 'win' | 'lose' | 'draw'): void {
  if (outcome === 'win') {
    // 上がっていく金管と太鼓の連打で締める
    const notes: readonly [number, number][] = [[0, 146.83], [0.18, 185], [0.36, 220], [0.62, 293.66]];
    for (const [t, hz] of notes) {
      drum('brass', 0.16, { delayS: t, rate: brassRate(hz) });
      drum('taiko', 0.13, { delayS: t, rate: 1.05 });
    }
    drum('brass', 0.11, { delayS: 0.62, rate: brassRate(185), pan: -0.4 });
    drum('brass', 0.11, { delayS: 0.62, rate: brassRate(220), pan: 0.4 });
    drum('boom', 0.26, { delayS: 0.62 });
    drum('crash', 0.1, { delayS: 0.62 });
    return;
  }
  if (outcome === 'draw') {
    drum('taiko', 0.18, { delayS: 0 });
    drum('brass', 0.13, { delayS: 0.05, rate: brassRate(146.83) });
    drum('brass', 0.1, { delayS: 0.05, rate: brassRate(220), pan: 0.2 });
    drum('taiko', 0.12, { delayS: 0.6 });
    return;
  }
  // 下がっていく低い金管
  drum('braam', 0.24, { delayS: 0 });
  drum('boom', 0.24, { delayS: 0 });
  for (const [t, hz] of [[0.35, 130.81], [0.8, 110], [1.3, 87.31]] as const) {
    drum('brass', 0.12, { delayS: t, rate: brassRate(hz) });
    drum('taiko', 0.09, { delayS: t, rate: 0.8 });
  }
}

/** 表彰の場面に切り替わる一打。勝敗の曲は決着の瞬間に鳴らし終えている */
export function podiumHit(drum: Drum, outcome: 'win' | 'lose' | 'draw'): void {
  drum('boom', outcome === 'win' ? 0.24 : 0.18, { delayS: 0 });
  drum('taiko', 0.16, { delayS: 0, rate: outcome === 'win' ? 1 : 0.8 });
  if (outcome !== 'win') return;
  drum('crash', 0.06, { delayS: 0 });
  for (const [hz, pan] of [[146.83, 0], [220, 0.35], [293.66, -0.35]] as const) drum('brass', 0.1, { delayS: 0.02, rate: brassRate(hz), pan });
}

/** 戦闘中の1拍ぶんの打点。heat は交戦度 0..1。 */
export function battleBeat(
  drum: Drum,
  delayS: number,
  beatS: number,
  beat: number,
  bar: number,
  heat: number,
  opts: { sparse: boolean; kick: boolean; perc: number; hat: number; urgency: boolean; emperor?: 'dark' | 'raitei' | 'kokuraitei' | null },
): void {
  const inBar = beat % 4;
  if (opts.kick) drum('kick', 0.2 * opts.perc, { delayS });
  if (opts.sparse ? inBar === 2 : inBar === 1 || inBar === 3) drum('snare', 0.11 * opts.perc, { delayS });
  if (opts.hat > 0.01) {
    drum('hat', 0.03 * opts.hat, { delayS, pan: -0.3 });
    if (!opts.sparse) drum('hat', 0.019 * opts.hat, { delayS: delayS + beatS / 2, pan: 0.3 });
  }
  // 交戦が熱くなるほど太鼓が増える
  if (inBar === 0 && heat > 0.3) drum('taiko', 0.07 + 0.09 * heat, { delayS, rate: 0.95 });
  if (heat > 0.65 && inBar === 2) drum('taiko', 0.07, { delayS: delayS + beatS / 2, rate: 1.2, pan: 0.25 });
  if (heat > 0.6 && bar % 4 === 3 && inBar === 3) {
    for (let i = 0; i < 4; i += 1) drum('tom', 0.07 + i * 0.015, { delayS: delayS + (i * beatS) / 4, rate: 1.15 - i * 0.12, pan: 0.45 - i * 0.3 });
  }
  if (heat > 0.6 && bar % 8 === 0 && inBar === 0) drum('crash', 0.05, { delayS });
  // 帝王モードは打楽器の組を丸ごと重ねて、変身中だと耳で分かるようにする
  if (opts.emperor === 'dark') {
    // 黒帝: 心臓の鼓動のような太鼓2打と、2小節ごとの低い金管
    if (inBar === 0) drum('taiko', 0.17, { delayS, rate: 0.72 });
    if (inBar === 0) drum('taiko', 0.1, { delayS: delayS + beatS * 0.34, rate: 0.72 });
    if (inBar === 0 && bar % 2 === 0) drum('braam', 0.085, { delayS, rate: braamRate(55) });
  } else if (opts.emperor === 'raitei') {
    // 雷帝: 裏拍の金属打ちと、小節の終わりに駆け上がる太鼓
    drum('rim', 0.13, { delayS: delayS + beatS * 0.75, rate: 2.1, pan: inBar % 2 === 0 ? 0.4 : -0.4 });
    drum('hat', 0.035, { delayS: delayS + beatS * 0.25, rate: 1.4, pan: -0.5 });
    if (inBar === 0) drum('crash', bar % 4 === 0 ? 0.12 : 0.05, { delayS });
    if (inBar === 0 && bar % 2 === 0) drum('brass', 0.055, { delayS, rate: brassRate(440), pan: -0.2 });
    if (bar % 2 === 1 && inBar === 3) {
      for (let i = 0; i < 4; i += 1) drum('tom', 0.1 + i * 0.03, { delayS: delayS + (i * beatS) / 4, rate: 0.85 + i * 0.14, pan: -0.45 + i * 0.3 });
    }
  } else if (opts.emperor === 'kokuraitei') {
    // 黒雷帝: 8分で突き進む太鼓、毎小節の低い咆哮、裏拍の金管
    for (const half of [0, 0.5]) drum('taiko', inBar === 0 && half === 0 ? 0.2 : 0.095, { delayS: delayS + half * beatS, rate: half === 0 ? 0.82 : 1.05, pan: half === 0 ? -0.15 : 0.25 });
    if (inBar === 0) drum('braam', bar % 2 === 0 ? 0.11 : 0.065, { delayS, rate: braamRate(bar % 4 === 3 ? 58.27 : 55) });
    if (inBar === 2) drum('brass', 0.06, { delayS: delayS + beatS / 2, rate: brassRate(bar % 2 === 0 ? 220 : 233.08), pan: 0.2 });
    if (bar % 4 === 0 && inBar === 0) drum('boom', 0.12, { delayS });
  }
  if (opts.urgency) {
    // 残り時間わずか: 時計のような刻みと低い脈
    drum('rim', 0.09, { delayS, rate: 1.5, pan: 0.15 });
    drum('rim', 0.05, { delayS: delayS + beatS / 2, rate: 1.9, pan: -0.15 });
    if (inBar === 0 || inBar === 2) drum('kick', 0.12, { delayS: delayS + beatS * 0.25, rate: 0.8 });
  }
}
