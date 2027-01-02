// 試合の結果。勝敗 → 上位3人 → 経験値 → 順位表の順に見せる。クリックか決定で次へ飛ばせる。
import '../result.css';
import { easeOutCubic } from '../../core/easing';
import type { ScoreRow } from '../../game/match-types';
import type { MedalId } from '../../game/medals';
import { rankNameFor } from '../../game/progression';
import { guardEarlyActivation } from '../activation-guard';
import { gunVars, GUN_IDS } from '../hud/guns';
import { medalArt } from '../hud/icons';
import { bar, esc, fmtInt, stagePhoto, stageThumb } from '../kit';
import type { MatchProgress, MatchResult, Profile, ScreenMount } from '../types';
import { highlightRows, medalRows, newsRows, nextRankInfo, scoreLine, statCells, taskRows, verdictOf, weaponRows, xpLabel } from './result-data';

type Phase = 'verdict' | 'top' | 'earn' | 'sum';
/** 経験値の行が1つずつ出る間隔と、数字が回り切るまでの長さ */
const ROW_MS = 120;
const COUNT_MS = 800;
/** 撃ち合いの最中に試合が終わる。出た直後の押下は、飛ばすつもりの物ではない */
const GRACE_MS = 450;
const TABLE_ROWS = 12;

const gunPicture = (id: string): string => (GUN_IDS.includes(id) ? `<i class="r-gunpic" style="${gunVars(id)}"></i>` : '');
const ratio = (r: ScoreRow): string => (r.deaths > 0 ? r.kills / r.deaths : r.kills).toFixed(1);

/** 表に入る人数まで。自分が下位にいる時は、最後の行を自分に譲る */
function topRows(rows: readonly ScoreRow[]): { row: ScoreRow; place: number }[] {
  const all = rows.map((row, i) => ({ row, place: i + 1 }));
  const head = all.slice(0, TABLE_ROWS);
  const you = all.find((r) => r.row.isPlayer);
  return you && you.place > TABLE_ROWS ? [...head.slice(0, -1), you] : head;
}

function table(rows: readonly { row: ScoreRow; place: number }[], side: string, title: string): string {
  const body = rows
    .map(({ row: r, place }) => `<tr${r.isPlayer ? ' class="is-you"' : ''}><td>${place}</td><th>${esc(r.name)}</th><td>${r.kills}</td><td>${r.deaths}</td><td>${ratio(r)}</td></tr>`)
    .join('');
  return `<table data-side="${side}"><thead><tr><th>${title}</th><td>キル</td><td>デス</td><td>K/D</td></tr></thead><tbody>${body}</tbody></table>`;
}

export function tablesHtml(result: MatchResult): string {
  const { rows } = result;
  if (result.zombieRound !== undefined || rows.length < 2) return '';
  if (result.teamScores) {
    const mine = topRows(rows.filter((r) => r.isAlly));
    const foe = topRows(rows.filter((r) => !r.isAlly));
    return table(mine, 'mine', `自軍<b>${result.teamScores.mine}</b>`) + table(foe, 'foe', `敵軍<b>${result.teamScores.enemy}</b>`);
  }
  const all = rows.slice(0, TABLE_ROWS * 2).map((row, i) => ({ row, place: i + 1 }));
  const first = table(all.slice(0, TABLE_ROWS), 'ffa', '名前');
  return all.length > TABLE_ROWS ? first + table(all.slice(TABLE_ROWS), 'ffa', '名前') : first;
}

function statsHtml(result: MatchResult, progress: MatchProgress): string {
  return `<dl class="r-stats">${statCells(result, progress)
    .map(
      (s) =>
        `<div${s.gun !== undefined ? ' class="is-gun"' : ''}><dt>${esc(s.label)}</dt><dd>${s.gun !== undefined ? gunPicture(s.gun) : ''}<b>${esc(s.value)}</b>${s.unit ? `<small>${s.unit}</small>` : ''}</dd>` +
        `<dd class="r-sub">${s.best ? '<em>自己ベスト</em>' : ''}${esc(s.sub ?? '')}</dd></div>`,
    )
    .join('')}</dl>`;
}

function recordsHtml(result: MatchResult, progress: MatchProgress, profile: Profile): string {
  const medals = medalRows(result.summary.medalCounts ?? {});
  const guns = weaponRows(result);
  const marks = highlightRows(result);
  const medalList = medals
    .map((m) => `<li>${medalArt({ id: m.id as MedalId, tier: m.tier, combo: 0 })}<span>${esc(m.name)}</span>${m.count > 1 ? `<b>×${m.count}</b>` : ''}</li>`)
    .join('');
  const gunList = guns
    .map((g) => {
      const total = profile.weaponStats[g.id]?.kills;
      return `<li>${gunPicture(g.id)}<span>${esc(g.name)}</span><b>${g.kills}</b><small>${total ? `通算 ${fmtInt(total)}` : ''}</small></li>`;
    })
    .join('');
  const taskList = taskRows(profile, progress)
    .map((t) => `<li${t.done ? ' class="is-done"' : ''}><span>${esc(t.label)}</span><b>${t.value}</b>${bar(t.ratio)}</li>`)
    .join('');
  return (
    `<section class="r-medals"><h2>メダル</h2>${medals.length > 0 ? `<ul class="m-scroll">${medalList}</ul>` : '<p>なし</p>'}</section>` +
    `<section class="r-guns"><h2>武器</h2>${guns.length > 0 ? `<ul class="m-scroll">${gunList}</ul>` : '<p>キルなし</p>'}` +
    (marks.length > 0 ? `<h2>見せ場</h2><dl>${marks.map((h) => `<div><dt>${esc(h.label)}</dt><dd>${esc(h.value)}</dd></div>`).join('')}</dl>` : '') +
    `</section><section class="r-tasks"><h2>課題</h2><ul class="m-scroll">${taskList}</ul></section>`
  );
}

function topHtml(result: MatchResult): string {
  // 1位を真ん中に置く
  return [1, 0, 2]
    .map((i) => {
      const r = result.rows[i];
      if (!r) return '';
      const side = result.teamScores ? (r.isAlly ? 'mine' : 'foe') : 'ffa';
      return (
        `<li data-place="${i + 1}" data-side="${side}"${r.isPlayer ? ' class="is-you"' : ''}><img src="${import.meta.env.BASE_URL}assets/hud/soldier-${i + 1}.webp" alt="" decoding="async" />` +
        `<div><b>${i + 1}</b><p>${esc(r.name)}</p><span>キル <em>${r.kills}</em>\u3000デス <em>${r.deaths}</em></span></div></li>`
      );
    })
    .join('');
}

function earnHtml(progress: MatchProgress): string {
  const { levelBefore: from, levelAfter: to } = progress;
  const delta = progress.ratingAfter - progress.ratingBefore;
  const moved = progress.rankAfter.name !== progress.rankBefore.name;
  const sr = `<p class="m-earn-sr">レート ${fmtInt(progress.ratingAfter)}${delta === 0 ? '' : `<b class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : ''}${delta}</b>`}${moved ? `\u3000${esc(progress.rankAfter.name)}へ${delta > 0 ? '昇格' : '降格'}` : ''}</p>`;
  const news = newsRows(progress);
  const next = nextRankInfo(to.level);
  return (
    `<aside class="m-earn r-earn"><p class="m-earn-total"><span>獲得</span><b data-id="xptotal">0</b>XP</p>` +
    `<ul class="m-earn-list m-scroll">${progress.xpBreakdown.map((e, i) => `<li style="--i:${i}"><span>${esc(xpLabel(e.label))}</span><b>+${fmtInt(e.xp)}</b></li>`).join('')}</ul>` +
    `<div class="m-earn-level"><span>レベル</span><b>${fmtInt(to.level)}</b>${bar(to.intoLevel / Math.max(1, to.intoLevel + to.toNext))}</div>` +
    `<p class="r-next">次のレベルまで ${fmtInt(to.toNext)}</p>${sr}` +
    (news.length > 0 ? `<ul class="m-news m-scroll">${news.map((n) => `<li><small>${n.kind}</small><span>${esc(n.text)}</span>${n.gun ? gunPicture(n.gun) : ''}</li>`).join('')}</ul>` : '') +
    `</aside>` +
    // 経験値の段だけ、左に大きく出す階級とレベル
    `<div class="r-level"><p>${esc(rankNameFor(to.level).name)}</p><span class="r-lv">レベル<b data-id="level">${fmtInt(from.level)}</b></span><span class="m-bar"><i data-id="levelbar"></i></span>` +
    `<p class="r-nextrank">${esc(next.nextName)}まで ${fmtInt(next.remain)}レベル</p>` +
    (news.length > 0 ? `<ul class="r-gets" style="--late:${progress.xpBreakdown.length * ROW_MS + COUNT_MS}ms">${news.slice(0, 6).map((n) => `<li><small>${n.kind}</small><span>${esc(n.text)}</span>${n.gun ? gunPicture(n.gun) : ''}</li>`).join('')}</ul>` : '') +
    '</div>'
  );
}

export function resultHtml(result: MatchResult, progress: MatchProgress, profile: Profile, place: string): string {
  const verdict = verdictOf(result);
  const score = scoreLine(result);
  const scoreHtml =
    score.b !== null
      ? `<p class="r-score"><b data-side="mine">${score.a}</b><i></i><b data-side="foe">${score.b}</b></p>`
      : result.zombieRound !== undefined
        ? `<p class="r-score"><span>ラウンド</span><b>${result.zombieRound}</b></p>`
        : `<p class="r-score"><span>キル</span><b>${score.a}</b></p>`;
  const where = `<p class="r-where">${[place, result.modeName].filter(Boolean).map(esc).join('\u3000')}</p>`;
  const tone = verdict === '勝利' ? 'won' : verdict === '敗北' || verdict === '全滅' ? 'lost' : 'even';
  const tables = tablesHtml(result);
  return (
    `<div class="r-root" data-tone="${tone}">` +
    `<div class="r-verdict"><h1>${verdict}</h1>${scoreHtml}${where}</div>` +
    `<ol class="r-top">${topHtml(result)}</ol>` +
    `<div class="m-safe r-main"><header class="r-head"><h1>${verdict}</h1>${scoreHtml}${where}</header>` +
    `<div class="r-sum">${statsHtml(result, progress)}` +
    (tables ? '<nav class="m-steps r-tabs"><button type="button" class="m-step" data-tab="table">順位表</button><button type="button" class="m-step" data-tab="records">メダルと課題</button></nav>' : '') +
    `<div class="r-tables" data-pane="table">${tables}</div><div class="r-records" data-pane="records">${recordsHtml(result, progress, profile)}</div></div>` +
    earnHtml(progress) +
    '<div class="m-endactions"><button type="button" class="m-btn" data-id="to-armory">装備を変える</button><button type="button" class="m-btn" data-id="menu">ロビーへ</button>' +
    '<button type="button" class="m-go" data-id="restart">もう一度</button></div></div><p class="r-skip">クリックで進む</p></div>'
  );
}

/** from から to まで、だんだん緩めながら数える。すぐ終わらせる関数を返す */
function count(el: HTMLElement, from: number, to: number, ms: number, delay: number): () => void {
  const t0 = performance.now() + delay;
  let raf = 0;
  const tick = (now: number): void => {
    const p = Math.max(0, Math.min(1, (now - t0) / ms));
    el.textContent = fmtInt(from + (to - from) * easeOutCubic(p));
    raf = p < 1 ? requestAnimationFrame(tick) : 0;
  };
  raf = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(raf);
    el.textContent = fmtInt(to);
  };
}

export const mountResult: ScreenMount = (host, root, opts) => {
  const result = opts?.result;
  const progress = opts?.progress;
  if (!result || !progress) return { dispose: () => undefined };
  const ac = new AbortController();
  const { signal } = ac;
  const stage = result.stage;
  const { seen } = opts;
  if (stage && !seen) host.setPhoto(stagePhoto(stage.id), stageThumb(stage.id));
  root.innerHTML = resultHtml(result, progress, host.profile, stage?.name ?? '');
  const box = root.querySelector<HTMLElement>('.r-root')!;
  const get = (id: string): HTMLElement => box.querySelector<HTMLElement>(`[data-id="${id}"]`)!;

  // 試合の最後に見せ終えた段は繰り返さない
  const phases: Phase[] = [...(seen ? [] : (['verdict'] as const)), ...(seen !== 'top' && tablesHtml(result) && result.rows.length >= 3 ? (['top'] as const) : []), 'earn', 'sum'];
  const hold: Record<Phase, number> = {
    verdict: 1600,
    top: 3000,
    earn: progress.xpBreakdown.length * ROW_MS + COUNT_MS + 2000,
    sum: 0,
  };
  let at = -1;
  let timer = 0;
  let since = 0;
  let settle: (() => void)[] = [];

  const startEarn = (): void => {
    const rows = progress.xpBreakdown.length * ROW_MS;
    const { levelBefore: a, levelAfter: b } = progress;
    const part = (l: typeof a): number => l.intoLevel / Math.max(1, l.intoLevel + l.toNext);
    const fill = get('levelbar');
    fill.style.transform = `scaleX(${part(b)})`;
    const steps = a.level === b.level ? [part(a), part(b)] : [part(a), 1, 0, part(b)];
    const run = fill.animate(
      steps.map((k, i) => ({ transform: `scaleX(${k})`, ...(steps.length === 4 && { offset: [0, 0.5, 0.501, 1][i]! }) })),
      { duration: COUNT_MS, delay: rows, easing: 'ease-out', fill: 'backwards' },
    );
    settle = [count(get('xptotal'), 0, progress.xpTotal, rows + COUNT_MS, 0), count(get('level'), a.level, b.level, COUNT_MS, rows), () => run.finish()];
  };
  const endEarn = (): void => {
    for (const fn of settle) fn();
    settle = [];
    box.classList.add('is-counted');
  };
  const go = (next: number): void => {
    window.clearTimeout(timer);
    at = next;
    since = performance.now();
    const phase = phases[at]!;
    box.dataset.phase = phase;
    if (phase === 'earn') startEarn();
    if (phase === 'sum') {
      endEarn();
      const news = box.querySelector('.r-earn .m-news');
      news?.classList.toggle('is-long', news.scrollHeight > news.clientHeight + 2);
      guardEarlyActivation(box.querySelector('.m-endactions')!, signal);
      get('restart').focus({ preventScroll: true });
      return;
    }
    timer = window.setTimeout(() => go(at + 1), hold[phase]);
  };
  /** 次の段へ飛ばす。最後の段では何もしないので、ボタンの操作に任せる */
  const skip = (): boolean => {
    if (phases[at] === 'sum') return false;
    if (performance.now() - since > GRACE_MS) go(at + 1);
    return true;
  };

  box.addEventListener('click', skip, { signal });
  window.addEventListener(
    'keydown',
    (ev) => {
      if (phases[at] === 'sum') return;
      if (!['Enter', 'Space', 'Escape', 'NumpadEnter'].includes(ev.code)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      if (!ev.repeat) skip();
    },
    { signal, capture: true },
  );

  // ── 最後の段 ──
  const showTab = (tab: string): void => {
    box.dataset.tab = tab;
    box.querySelectorAll<HTMLElement>('.r-tabs [data-tab]').forEach((el) => {
      el.classList.toggle('selected', el.dataset.tab === tab);
      el.setAttribute('aria-pressed', String(el.dataset.tab === tab));
    });
  };
  const hasTabs = box.querySelector('.r-tabs') !== null;
  showTab(hasTabs ? 'table' : 'records');
  box.querySelector('.r-tabs')?.addEventListener(
    'click',
    (ev) => {
      const tab = (ev.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab;
      if (tab) showTab(tab);
    },
    { signal },
  );
  get('restart').addEventListener('click', () => host.callbacks.onRestart(), { signal });
  get('menu').addEventListener('click', () => host.callbacks.onQuit(), { signal });
  get('to-armory').addEventListener(
    'click',
    () => {
      // 終わった試合はまだ残っている。片付けてから装備を開く
      host.callbacks.onQuit();
      host.open('armory');
    },
    { signal },
  );

  // 動きを減らす設定では、数字の出る画面から始める
  go(host.reducedMotion() ? phases.length - 1 : 0);
  if (host.reducedMotion()) {
    get('xptotal').textContent = fmtInt(progress.xpTotal);
    get('level').textContent = fmtInt(progress.levelAfter.level);
  }

  return {
    onGamepad(nav): boolean {
      if (phases[at] !== 'sum') {
        if (nav.confirm || nav.back) skip();
        return true;
      }
      if (hasTabs && (nav.tabPrev || nav.tabNext)) {
        showTab(box.dataset.tab === 'table' ? 'records' : 'table');
        return true;
      }
      return false;
    },
    dispose(): void {
      window.clearTimeout(timer);
      for (const fn of settle) fn();
      ac.abort();
    },
  };
};
