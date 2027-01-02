// 試合から来るお知らせの文を、画面に出す短い日本語へ直す。1行に収まらない説明は sub へ分ける。

export type NoticeTone = 'plain' | 'good' | 'bad' | 'gold' | 'open' | 'open-ally';
export interface Notice {
  readonly text: string;
  readonly sub?: string;
  readonly tone: NoticeTone;
  /** 大きいほど、順番待ちがあふれた時に残る */
  readonly rank: number;
  /** 画面中央の大きい字で出す */
  readonly big?: boolean;
}

export const STREAKS = [
  { name: 'RC-XD', label: '自走爆弾', icon: 'rc', cost: 325 },
  { name: 'UAV', label: '偵察機', icon: 'uav', cost: 425 },
  { name: 'HUNTER KILLER', label: '追尾ドローン', icon: 'hk', cost: 525 },
  { name: 'CARE PACKAGE', label: '補給投下', icon: 'care', cost: 550 },
  { name: 'COUNTER UAV', label: '妨害電波', icon: 'cuav', cost: 600 },
  { name: 'LIGHTNING STRIKE', label: '空爆', icon: 'bolt', cost: 750 },
  { name: 'SENSOR TURRET', label: '自動砲台', icon: 'turret', cost: 800 },
] as const;
/** ストリークを使うキーは 3 から 9 */
export const STREAK_KEY_BASE = 3;

const streakIndex = (name: string): number => STREAKS.findIndex((s) => s.name === name);
const streakLabel = (name: string): string => STREAKS[streakIndex(name)]?.label ?? name;

/** 帝王モードの技名と、大題字やキルの欄で出す物。ここで出すと二重になる */
const SHOWN_ELSEWHERE = new Set([
  '雷帝・神獣降臨', '黒帝・シュヴァルツヴァルト', '黒雷帝、降臨', '黒技奥伝・真月', '月花雷轟', '極雷絶滅', '黒雷・天壊', '残刃・大破斬',
  '風神・極大手裏剣', '影分身・万刃繚乱', '月落とし', '神風・天空舞', '業火滅世', '神鳴八雷', '虚像世界', '阿修羅降臨',
  'RC-XD DEPLOYED', 'BOSS ROUND', '餓鬼の大群、来襲',
]);

const FIXED: Readonly<Record<string, Notice>> = {
  'CARE PACKAGE INBOUND': { text: '補給を投下した', tone: 'good', rank: 1 },
  'CARE PACKAGE: ストリーク +500': { text: 'キルストリーク +500', tone: 'good', rank: 1 },
  'UAV ONLINE': { text: '偵察機が上空に入った', tone: 'good', rank: 2 },
  'LIGHTNING STRIKE INBOUND': { text: '空爆を要請した', tone: 'good', rank: 2 },
  'COUNTER UAV ONLINE': { text: '敵のレーダーを妨害中', tone: 'good', rank: 2 },
  'SENSOR TURRET: ここには置けない': { text: 'ここには置けない', tone: 'bad', rank: 2 },
  'SETBACK!': { text: '相手の武器を1つ戻した', tone: 'good', rank: 3 },
  オーバードライブ発動: { text: 'オーバードライブ', tone: 'gold', rank: 3 },
  ラウンド勝利: { text: 'ラウンド勝利', tone: 'good', rank: 9, big: true },
  ラウンド敗北: { text: 'ラウンド敗北', tone: 'bad', rank: 9, big: true },
  巨躯来襲: { text: '巨躯来襲', sub: 'ボスラウンド', tone: 'bad', rank: 9, big: true },
  '巨躯を撃破！': { text: '巨躯を撃破', tone: 'gold', rank: 4 },
  '大群を殲滅！': { text: '大群を殲滅', tone: 'gold', rank: 4 },
  爆弾がドロップした: { text: '爆弾が落ちた', tone: 'bad', rank: 5 },
  'インスタキル！': { text: 'インスタキル', sub: '一撃で倒せる', tone: 'gold', rank: 5 },
  '2倍ポイント！': { text: '2倍ポイント', tone: 'gold', rank: 5 },
  'ヌーク！': { text: 'ニューク', sub: '敵を一掃した', tone: 'gold', rank: 5 },
  'カーペンター(修復対象なし、ボーナスのみ)': { text: 'カーペンター', sub: 'ボーナスポイント', tone: 'good', rank: 3 },
  '弾薬満タン！': { text: '弾薬満タン', tone: 'good', rank: 5 },
};

/** 画面に出さない文は null */
export function noticeFor(raw: string): Notice | null {
  if (SHOWN_ELSEWHERE.has(raw) || /^ラウンド \d+$/.test(raw)) return null;
  const fixed = FIXED[raw];
  if (fixed) return fixed;

  const ready = /^(.+) READY$/.exec(raw);
  if (ready) {
    const i = streakIndex(ready[1]!);
    return { text: `${streakLabel(ready[1]!)} 使用可能`, sub: i < 0 ? undefined : `${i + STREAK_KEY_BASE} キー`, tone: 'gold', rank: 4 };
  }
  const received = /^CARE PACKAGE: (.+) RECEIVED$/.exec(raw);
  if (received) return { text: `${streakLabel(received[1]!)}を入手`, tone: 'good', rank: 3 };
  const step = /^RANK (\d+\/\d+) → (.+)$/.exec(raw);
  if (step) return { text: step[2]!, sub: `${step[1]!.replace('/', ' / ')}`, tone: 'gold', rank: 4 };
  const planted = /^爆弾設置: (.+)サイト$/.exec(raw);
  if (planted) return { text: `${planted[1]!}に爆弾が設置された`, tone: 'gold', rank: 6 };
  const moved = /^(.+?) → (.+)$/.exec(raw);
  if (moved) return { text: moved[1]!, sub: moved[2]!, tone: 'plain', rank: 5 };

  const [text, sub] = raw.split(/\s*—+\s*/, 2) as [string, string?];
  const tone: NoticeTone = /奪われた|見つかった|使えない/.test(text) ? 'bad' : /制圧した|取得|撃破|解除/.test(text) ? 'good' : 'plain';
  return { text: text.replace(/！$/, ''), sub, tone, rank: /拠点|爆弾/.test(text) ? 5 : 2 };
}

/** 得点の内訳を足す時に、行として見せる名前。撃破と勲章は別の場所に出るので null */
export function scoreReason(label: string): string | null {
  const names: Readonly<Record<string, string>> = { 制圧: '制圧', CONFIRMED: 'タグを回収', DENIED: '味方のタグを守った', 達人撃破: '達人を撃破', ケアパッケージ: '補給を回収' };
  return names[label] ?? null;
}
