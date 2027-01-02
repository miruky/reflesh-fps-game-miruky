// 試合の結果の画面に出す中身。表示の作りから切り離して、数え方だけをここに置く。
import { dailiesFor } from '../../game/dailies';
import { MEDAL_TOTAL, medalDisplay, medalList, type MedalTier } from '../../game/medals';
import type { MatchResult } from '../../game/match-types';
import { MODE_DEFS } from '../../game/modes';
import { levelRankUpgrade, rankNameFor, type MatchProgress, type Profile } from '../../game/progression';
import { WEAPON_DEFS } from '../../game/weapons';
import { medalName } from '../hud/medal-names';

export type Verdict = '勝利' | '敗北' | '引き分け' | '全滅' | '終了';

/** ゾンビと訓練には勝敗が無い */
export function verdictOf(result: MatchResult): Verdict {
  if (result.zombieRound !== undefined) return '全滅';
  if (result.modeName === MODE_DEFS.training.name || result.modeName === MODE_DEFS.score.name) return '終了';
  if (result.draw) return '引き分け';
  return result.won ? '勝利' : '敗北';
}

/** 題字の横の点数。チーム戦は両軍、爆破は取った本数、個人戦は自分のキル */
export function scoreLine(result: MatchResult): { a: number; b: number | null; kind: 'team' | 'snd' | 'solo' } {
  if (result.sndScore) return { a: result.sndScore[0], b: result.sndScore[1], kind: 'snd' };
  if (result.teamScores) return { a: result.teamScores.mine, b: result.teamScores.enemy, kind: 'team' };
  const you = result.rows.find((r) => r.isPlayer);
  return { a: you?.kills ?? result.summary.kills, b: null, kind: 'solo' };
}

export interface Stat {
  readonly label: string;
  readonly value: string;
  readonly unit?: string;
  readonly sub?: string;
  /** この数字で自己ベストを更新した */
  readonly best?: boolean;
  /** 影絵を出す武器 */
  readonly gun?: string;
}

// captures の中身はキルコンファームだけタグの回収数
const captureLabel = (result: MatchResult): string => (result.modeName === MODE_DEFS.killconfirm.name ? 'タグ回収' : '確保');

export function statCells(result: MatchResult, progress: Pick<MatchProgress, 'newRecords'>): Stat[] {
  const you = result.rows.find((r) => r.isPlayer);
  const kills = you?.kills ?? result.summary.kills;
  const deaths = you?.deaths ?? result.summary.deaths;
  const best = (...names: string[]): boolean => progress.newRecords.some((r) => names.some((n) => r.startsWith(n)));
  const aim: Stat = { label: '命中率', value: String(Math.round(result.accuracy * 100)), unit: '%', sub: `ヘッドショット ${result.headshots}` };
  const down: Stat = {
    label: 'キル',
    value: String(kills),
    sub: `最多連続 ${result.summary.bestStreak}`,
    best: best('1試合最多キル', 'スコアアタック'),
  };
  const out: Stat[] = [];
  if (result.zombieRound !== undefined) {
    out.push({ label: '到達ラウンド', value: String(result.zombieRound), best: best('到達ラウンド') }, down);
    if (result.zombiePoints !== undefined) out.push({ label: '得たポイント', value: result.zombiePoints.toLocaleString('en-US') });
    out.push(aim);
    if (result.specialZombieKills !== undefined) out.push({ label: '変異体', value: String(result.specialZombieKills) });
    if (result.papTierMax) out.push({ label: '銃の強化', value: String(result.papTierMax), unit: '段' });
  } else {
    out.push(down, { label: 'デス', value: String(deaths) }, { label: 'K/D', value: (deaths > 0 ? kills / deaths : kills).toFixed(2) }, aim);
    if (result.summary.captures > 0) out.push({ label: captureLabel(result), value: String(result.summary.captures) });
  }
  const top = weaponRows(result)[0];
  if (top) out.push({ label: 'いちばん使った銃', value: top.name, sub: `${top.kills}キル`, gun: top.id });
  return out;
}

export interface WeaponRow {
  readonly id: string;
  readonly name: string;
  readonly kills: number;
  readonly headshots: number;
}

export function weaponRows(result: MatchResult): WeaponRow[] {
  const { killsByWeapon, hsByWeapon, weaponKills } = result.summary;
  return Object.entries(killsByWeapon ?? weaponKills ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id, kills]) => ({ id, name: WEAPON_DEFS[id]?.name ?? (id === 'fists' ? '近接' : id), kills, headshots: hsByWeapon?.[id] ?? 0 }));
}

export interface MedalRow {
  readonly id: string;
  readonly name: string;
  readonly tier: MedalTier;
  readonly count: number;
  readonly xp: number;
}

let tiers: Map<string, MedalTier> | null = null;

/** もらった経験値の多い順 */
export function medalRows(counts: Readonly<Record<string, number>>): MedalRow[] {
  tiers ??= new Map(medalList().map((m) => [m.id, m.tier]));
  return Object.entries(counts)
    .filter(([, n]) => n > 0)
    .map(([id, count]) => {
      const def = medalDisplay(id);
      return { id, name: medalName(id, def?.name ?? id), tier: tiers!.get(id) ?? 'bronze', count, xp: (def?.xp ?? 0) * count };
    })
    .sort((a, b) => b.xp - a.xp || b.count - a.count);
}

/** 経験値の内訳の名前を、画面の言い方にそろえる */
export function xpLabel(label: string): string {
  return label.replace(/^キル x(\d+)$/, 'キル ×$1').replace(/ x(\d+)$/, ' ×$1').replace(/^カモ解除: /, '迷彩\u3000').replace('モディファイア報酬', '特殊条件').replace('初制圧ボーナス', '初回クリア').replace('ゾンビ出撃', '試合参加').replace(/^(任務達成: |デイリー達成！)/, '課題\u3000');
}

/** この試合で目立ったこと */
export function highlightRows(result: MatchResult): { label: string; value: string }[] {
  const out = (result.highlights ?? []).map((h) => ({ label: h.label === 'フレンジキル' ? '5連続キル' : h.label, value: h.value }));
  if (result.rogue) out.push({ label: `輪廻\u3000${result.rogue.round}ラウンド`, value: result.rogue.cards.length > 0 ? result.rogue.cards.join('\u3000') : '札なし' });
  return out;
}

// ── 階級 ──
const RANK_STEPS: readonly number[] = [
  1, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000,
  9000, 9999, 10000, 20000, 30000, 40000, 50000, 60000, 70000, 80000, 90000, 99999, 100000,
];

/** 次の階級まで。レベル10万からは10万ごと */
export function nextRankInfo(level: number): { nextName: string; remain: number; progress01: number } {
  const big = level >= 100000;
  const from = big ? Math.floor(level / 100000) * 100000 : (RANK_STEPS.filter((t) => t <= level).at(-1) ?? 0);
  const to = big ? from + 100000 : (RANK_STEPS.find((t) => t > level) ?? 100000);
  return { nextName: rankNameFor(to).name, remain: to - level, progress01: (level - from) / Math.max(1, to - from) };
}

// ── 課題 ──
export interface TaskRow {
  readonly label: string;
  readonly value: string;
  readonly ratio: number;
  readonly done: boolean;
}

export function taskRows(profile: Profile, progress: Pick<MatchProgress, 'completedChallenges'>): TaskRow[] {
  const rows: TaskRow[] = [];
  const seed = Number(profile.daily?.currentDate || 0);
  if (seed > 0) {
    dailiesFor(seed).forEach((def, i) => {
      const now = Math.min(profile.daily.progress[i] ?? 0, def.target);
      const done = Boolean(profile.daily.claimed[i]) || now >= def.target;
      rows.push({ label: def.label, value: done ? '達成' : `${now} / ${def.target}`, ratio: done ? 1 : now / def.target, done });
    });
  }
  for (const c of progress.completedChallenges) rows.push({ label: c.desc, value: '達成', ratio: 1, done: true });
  const have = Object.keys(profile.medalCounts ?? {}).length;
  rows.push({ label: '集めたメダル', value: `${have} / ${MEDAL_TOTAL}`, ratio: have / MEDAL_TOTAL, done: have >= MEDAL_TOTAL });
  return rows;
}

/** 手に入れた物と更新した記録。gun があれば影絵を出す */
export interface NewsRow {
  readonly kind: string;
  readonly text: string;
  readonly gun?: string;
}

export function newsRows(progress: MatchProgress): NewsRow[] {
  const up = levelRankUpgrade(progress.levelBefore, progress.levelAfter);
  return [
    ...(up ? [{ kind: '階級', text: up.name }] : []),
    ...progress.newUnlocks.map((u) => ({ kind: u.kind === 'weapon' ? '武器' : '装着品', text: u.name, ...(u.kind === 'weapon' && { gun: u.id }) })),
    ...progress.newCamos.map((c) => ({ kind: '迷彩', text: c.label })),
    ...progress.newRecords.map((r) => ({ kind: '自己ベスト', text: r })),
  ];
}
