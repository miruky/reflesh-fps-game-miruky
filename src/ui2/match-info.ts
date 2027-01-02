// 出撃する試合の説明。読み込みの画面と、始まりの題字が同じ物を使う。
import type { MatchConfig } from '../game/match-types';
import { MODE_DEFS, type GameMode } from '../game/modes';
import { missionArt, stagePhoto } from './kit';

export interface MatchBrief {
  mission?: boolean;
  /** 自軍と敵軍に分かれて戦う */
  team?: boolean;
  place: string;
  mode: string;
  goal: string;
  photo: string;
  tip: string;
}

const GOALS: Record<GameMode, string> = {
  ffa: `先に${MODE_DEFS.ffa.scoreTarget}人倒せ`,
  tdm: `味方と合わせて${MODE_DEFS.tdm.scoreTarget}人倒せ`,
  dom: `3つの拠点を押さえて${MODE_DEFS.dom.scoreTarget}点取れ`,
  hardpoint: `動く拠点を占拠して${MODE_DEFS.hardpoint.scoreTarget}点取れ`,
  killconfirm: `倒した敵のタグを拾って${MODE_DEFS.killconfirm.scoreTarget.toLocaleString('en-US')}点取れ`,
  snd: `爆弾を仕掛けるか、防げ\u3000${MODE_DEFS.snd.scoreTarget}本先取`,
  gungame: `${MODE_DEFS.gungame.scoreTarget}種類の武器すべてでキルを取れ`,
  ctf: `敵の旗を${MODE_DEFS.ctf.scoreTarget}回持ち帰れ`,
  score: '時間切れまで、1人でも多く倒せ',
  zombie: '倒れるまで生き残れ',
  training: '的を撃って練習',
  story: '任務を達成しろ',
};

const TIPS: readonly string[] = [
  '走りながらしゃがむとスライディング。',
  'スナイパーは、覗き込み中に左Shiftで息を止めると揺れが収まる。',
  '倒れずにキルを重ねるとキルストリークが使える。発動は3〜9キー。',
  'H でグレネードを切り替え。スモークは逃げる時にも使える。',
  '右下のゲージが満タンになったら、F でアルティメット。',
  'Tab でスコアボードを表示。',
  '迷ったら頭を狙う。少ない弾で倒せる。',
  '遠い敵は覗き込んで撃つ。近い敵は腰だめの方が速い。',
  'Q と X で体を傾けて、角から覗ける。',
];
const MODE_TIPS: Partial<Record<GameMode, readonly string[]>> = {
  dom: ['拠点は2つ押さえれば勝てる。3つ目は無理に狙わない。', '拠点の中に敵がいる間は制圧できない。'],
  hardpoint: ['拠点は60秒で移動する。早めに次の場所へ向かう。'],
  killconfirm: ['倒しただけでは点にならない。タグを拾うこと。', '味方のタグを拾うと、敵の得点を防げる。'],
  snd: ['倒れると、次のラウンドまで復活できない。', '解除中は動けない。先に周りの敵を倒す。'],
  gungame: ['近接で倒すと、相手の武器を1つ前に戻せる。'],
  zombie: ['予備の弾は無限。リロード中だけ気をつける。', '止まると囲まれる。走りながら戦う。', '最後の1体を残すと、次のラウンドまで買い物ができる。'],
  training: ['弾は無限。銃ごとの反動を試せる。'],
};

/** 同じ試合の説明は、読み込みの間ずっと同じ物にする。pick は 0 から 1 */
export function matchBrief(config: Pick<MatchConfig, 'stage' | 'mode' | 'mission' | 'rogueRun' | 'hellMode'>, pick = Math.random()): MatchBrief {
  const { stage, mode, mission } = config;
  const tips = [...(MODE_TIPS[mode] ?? []), ...(MODE_TIPS[mode] ?? []), ...TIPS];
  const tip = tips[Math.min(tips.length - 1, Math.floor(pick * tips.length))]!;
  if (mission) {
    return { mission: true, place: mission.title, mode: mission.subtitle, goal: mission.objective.label, photo: stagePhoto(missionArt(mission)), tip };
  }
  const name = config.rogueRun ? '輪廻' : MODE_DEFS[mode].name;
  return { team: MODE_DEFS[mode].teamBased && mode !== 'zombie', place: stage.name, mode: config.hellMode ? `${name}\u3000超鬼畜` : name, goal: GOALS[mode], photo: stagePhoto(stage.id), tip };
}
