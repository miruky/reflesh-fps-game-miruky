// 戦績。階級と通算の成績、課題、勲章の図鑑
import '../career.css';
import { dailiesFor, dateStringFromSeed, refreshDailiesDate, todayDateSeed } from '../../game/dailies';
import { MEDAL_TOTAL, medalList, type MedalTier } from '../../game/medals';
import { CHALLENGES, levelFromXp, rankFromRating, rankNameFor } from '../../game/progression';
import { WEAPON_DEFS } from '../../game/weapons';
import { medalName } from '../hud/medal-names';
import { bar, esc, fmtInt, icon, mark, onPick } from '../kit';
import type { Profile, ScreenMount } from '../types';

type Page = 'record' | 'tasks' | 'medals';
const PAGES: readonly (readonly [Page, string])[] = [['record', '成績'], ['tasks', '課題'], ['medals', 'メダル']];

/** 一度も撃っていない、死んでいない時は割り算をしない */
export function careerFigures(stats: Profile['stats']): { winRate: string; kd: string; accuracy: string; headshot: string } {
  const pct = (a: number, b: number, digits: number): string => (b > 0 ? `${((a / b) * 100).toFixed(digits)}%` : '-');
  return {
    winRate: pct(stats.wins, stats.matches, 0),
    kd: stats.deaths > 0 ? (stats.kills / stats.deaths).toFixed(2) : String(stats.kills),
    accuracy: pct(stats.shotsHit, stats.shotsFired, 1),
    headshot: pct(stats.headshots, stats.kills, 0),
  };
}

function recordHtml(p: Profile): string {
  const { stats, records } = p;
  const f = careerFigures(stats);
  const big = (label: string, value: string): string => `<div><dd>${value}</dd><dt>${label}</dt></div>`;
  const line = (label: string, value: string): string => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
  const top = Object.entries(p.weaponStats)
    .map(([id, s]) => ({ name: WEAPON_DEFS[id]?.name ?? '', kills: s.kills }))
    .filter((w) => w.name !== '' && w.kills > 0)
    .sort((a, b) => b.kills - a.kills)
    .slice(0, 5);
  return (
    `<dl class="m-bigs">${big('K/D', f.kd)}${big('勝率', f.winRate)}${big('命中率', f.accuracy)}</dl>` +
    `<div class="m-recordcols"><dl class="m-lines">${line('試合', fmtInt(stats.matches))}${line('勝利', fmtInt(stats.wins))}${line('キル', fmtInt(stats.kills))}${line('デス', fmtInt(stats.deaths))}${line('ヘッドショット', `${fmtInt(stats.headshots)}${stats.kills > 0 ? `<small>${f.headshot}</small>` : ''}`)}${line('拠点の制圧', fmtInt(stats.captures))}</dl>` +
    `<dl class="m-lines">${line('1試合の最多キル', fmtInt(records.mostKills))}${line('最多連続キル', fmtInt(stats.bestStreak))}${line('最長の連勝', fmtInt(records.bestWinStreak))}${line('今の連勝', fmtInt(records.currentWinStreak))}${line('ゾンビの最高ラウンド', fmtInt(p.bestZombieRound ?? 0))}${line('倒したゾンビ', fmtInt(p.zombieKills ?? 0))}</dl></div>` +
    (top.length
      ? `<h2 class="m-subhead">よく使う武器</h2><ul class="m-topguns">${top.map((w) => `<li><span>${esc(w.name)}</span>${bar(w.kills / top[0]!.kills, 'bone')}<b>${fmtInt(w.kills)}</b></li>`).join('')}</ul>`
      : '')
  );
}

function tasksHtml(p: Profile): string {
  const seed = todayDateSeed();
  refreshDailiesDate(p.daily, dateStringFromSeed(seed));
  const row = (name: string, now: number, goal: number, xp: number, done: boolean): string =>
    `<li class="${done ? 'done' : ''}"><span class="m-taskname">${esc(name)}</span><span class="m-tasknum">${fmtInt(done ? goal : Math.min(now, goal))}/${fmtInt(goal)}</span>` +
    `<span class="m-taskxp">${done ? icon('check') : `${fmtInt(xp)} XP`}</span>${bar(done ? 1 : now / Math.max(1, goal))}</li>`;
  const end = new Date();
  const left = Math.ceil((new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() - end.getTime()) / 60000);
  return (
    `<h2 class="m-subhead">今日の課題<small>残り${Math.floor(left / 60)}時間${left % 60}分</small>${p.daily.streakDays > 0 ? `<small>${p.daily.streakDays}日連続</small>` : ''}</h2>` +
    `<ul class="m-tasklist">${dailiesFor(seed).map((d, i) => row(d.label, p.daily.progress[i] ?? 0, d.target, d.rewardXp, p.daily.claimed[i] === true)).join('')}</ul>` +
    `<h2 class="m-subhead">通算の課題<small>${CHALLENGES.filter((c) => p.completedChallenges.includes(c.id)).length}/${CHALLENGES.length}</small></h2>` +
    `<ul class="m-tasklist two">${CHALLENGES.map((c) => {
      const [now, goal] = c.progress(p.stats, p.weaponKills);
      return row(c.desc, now, goal, c.xp, p.completedChallenges.includes(c.id));
    }).join('')}</ul>`
  );
}

/** 勲章の形。価値ごとに台の形と中の印を変える */
const MEDAL_ART: Readonly<Record<MedalTier, string>> = {
  bronze: '<circle cx="32" cy="50" r="19"/><path d="M32 38v24M20 50h24"/>',
  silver: '<path d="M32 29 50 39.500v21L32 71 14 60.500v-21z"/><path d="m22 52 10-9 10 9M22 61l10-9 10 9"/>',
  gold: '<path d="m32 28 5.500 6.500 8.400-1.600.1 8.600 8 3.100-4.200 7.400 4.200 7.400-8 3.100-.1 8.600-8.400-1.600L32 76l-5.500-6.500-8.400 1.600-.1-8.600-8-3.100 4.200-7.400L10 44.600l8-3.100.1-8.600 8.400 1.600z"/><path class="f" d="m32 40 3.700 7.800 8.500 1-6.300 5.800 1.700 8.400-7.600-4.200-7.600 4.200 1.700-8.400-6.300-5.800 8.500-1z"/>',
  platinum: '<path d="M32 28 44 40l14-2-8 12 8 14-15-1-11 13-11-13-15 1 8-14-8-12 14 2z"/><path class="f" d="M36 38 24 54h8l-3 13 12-17h-8z"/>',
};

function medalsHtml(p: Profile): string {
  const got = new Set([...p.unlockedMedals, ...Object.keys(p.medalCounts)]);
  const all = medalList()
    .map((m) => ({ ...m, name: medalName(m.id, m.name), got: got.has(m.id), n: p.medalCounts[m.id] ?? 0 }))
    .sort((a, b) => Number(b.got) - Number(a.got));
  const cells = all
    .map(
      (m) =>
        `<li class="m-medal ${m.tier}${m.got ? '' : ' locked'}" data-medal="${esc(m.name)}" data-n="${m.got ? Math.max(1, m.n) : 0}"><svg viewBox="0 0 64 78" aria-hidden="true"><use href="#m-medal-${m.tier}"/></svg>${m.n > 1 ? `<b>${fmtInt(m.n)}</b>` : ''}</li>`,
    )
    .join('');
  const shapes = Object.entries(MEDAL_ART)
    .map(([tier, d]) => `<symbol id="m-medal-${tier}" viewBox="0 0 64 78"><path class="f" d="M20 2h24v20l-12 7-12-7z" opacity=".55"/><g fill="none" stroke="currentColor" stroke-width="2.600">${d}</g></symbol>`)
    .join('');
  return (
    `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><style>.f{fill:currentColor;stroke:none}</style>${shapes}</svg>` +
    `<h2 class="m-subhead">メダル<small>${all.filter((m) => m.got).length}/${MEDAL_TOTAL}</small></h2><ul class="m-medals m-scroll" tabindex="0" aria-label="メダルの一覧">${cells}</ul><p class="m-medalnote" aria-live="polite"></p>`
  );
}

export const mountCareer: ScreenMount = (host, root) => {
  const ac = new AbortController();
  const { profile } = host;
  const lv = levelFromXp(profile.xp);
  const title = profile.titles?.at(-1);
  root.innerHTML =
    '<div class="m-safe m-career"><div class="m-careerhead">' +
    `<b class="m-careerlv">${fmtInt(lv.level)}</b><div><h1>${esc(rankNameFor(lv.level).name)}</h1>` +
    `<p>レート ${fmtInt(profile.rating)} ${esc(rankFromRating(profile.rating).name)}${title ? `\u3000称号 ${esc(title)}` : ''}</p>` +
    `${bar(lv.intoLevel / Math.max(1, lv.intoLevel + lv.toNext))}<p class="m-careernext">次のレベルまで ${fmtInt(lv.toNext)} XP</p></div></div>` +
    `<nav class="m-steps">${PAGES.map(([id, label], i) => `<button type="button" class="m-step" data-page="${id}"${i === 0 ? ' data-autofocus' : ''}>${label}</button>`).join('')}</nav>` +
    '<div class="m-careerbody"></div></div>';
  const body = root.querySelector<HTMLElement>('.m-careerbody')!;
  const show = (page: Page): void => {
    mark(root, 'page', page);
    body.innerHTML = page === 'record' ? recordHtml(profile) : page === 'tasks' ? tasksHtml(profile) : medalsHtml(profile);
    // 読むだけの一覧を、キーとパッドで送る
    const list = body.querySelector<HTMLElement>('.m-medals');
    list?.addEventListener('pointerover', (ev) => {
      const cell = (ev.target as Element).closest<HTMLElement>('.m-medal');
      if (!cell) return;
      const n = Number(cell.dataset.n);
      body.querySelector('.m-medalnote')!.innerHTML = `${esc(cell.dataset.medal ?? '')}<small>${n > 0 ? `${fmtInt(n)}回` : '未獲得'}</small>`;
    });
    list?.addEventListener('keydown', (ev) => {
      const dy = ev.key === 'ArrowDown' ? 1 : ev.key === 'ArrowUp' ? -1 : 0;
      if (dy === 0 || (dy < 0 && list.scrollTop <= 0)) return;
      list.scrollBy({ top: dy * list.clientHeight * 0.5, behavior: 'smooth' });
      ev.preventDefault();
    });
  };
  onPick(root, 'page', (id) => show(id as Page), ac.signal);
  show('record');
  return {
    dispose: () => ac.abort(),
    onGamepad(nav) {
      const list = document.activeElement;
      if (!(list instanceof HTMLElement) || !list.classList.contains('m-medals') || (!nav.down && !(nav.up && list.scrollTop > 0))) return false;
      list.scrollBy({ top: (nav.down ? 1 : -1) * list.clientHeight * 0.5, behavior: 'smooth' });
      return true;
    },
  };
};
