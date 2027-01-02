// キャンペーン。章と任務の一覧、出撃前の説明、任務の結果
import '../campaign.css';
import { easeOutCubic } from '../../core/easing';
import { CAMPAIGN, missionById, nextMissionId, type MissionDef, type RadioLine, type RadioSpeaker } from '../../game/campaign';
import { camoName, isCamoId } from '../../game/camo';
import { isMissionUnlocked, isUnlocked, levelFromXp, levelRankUpgrade } from '../../game/progression';
import { PRIMARY_IDS, WEAPON_DEFS } from '../../game/weapons';
import { guardEarlyActivation } from '../activation-guard';
import { bar, esc, fmtInt, icon, mark, missionArt, onPick, stagePhoto, stageThumb } from '../kit';
import type { CampaignProgress, Difficulty, ScreenMount, Ui2Host } from '../types';
import { DIFFICULTY_LABEL } from './deploy-bar';
import { nextMission, visibleChapters } from './hub';
import { xpLabel } from './result-data';

export function fmtPar(s: number): string {
  // 先に丸めてから分と秒に分ける。逆だと 1:60 が出る
  const total = Math.max(0, Math.round(s));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function campaignTotals(campaign: readonly { missions: readonly unknown[] }[]): { missions: number; starsMax: number } {
  const missions = campaign.reduce((sum, c) => sum + c.missions.length, 0);
  return { missions, starsMax: missions * 3 };
}

/** 報酬の表示名。知らない id は出さない */
export function missionRewardLabel(rewardId: string | undefined): string | null {
  return rewardId && isCamoId(rewardId) ? camoName(rewardId) : null;
}

export function starRow(stars: number): boolean[] {
  return [0, 1, 2].map((i) => i < stars);
}

const MOD_LABELS: Record<string, string> = {
  'one-life': '一度倒れたら失敗',
  'low-gravity': '低重力',
  'no-regen': '自然回復なし',
  'dense-fog': '濃霧',
  'elite-swarm': '精鋭が多い',
};

/** 無線の話し手。色は試合中の無線(src/ui/hud.ts)と同じ */
export const SPEAKERS: Record<RadioSpeaker, { name: string; color: string }> = {
  kagerou: { name: 'カゲロウ', color: '#9fb8c9' },
  homura: { name: 'ホムラ', color: '#19e6ff' },
  hibana: { name: 'ヒバナ', color: '#ff817b' },
  kurogane: { name: 'クロガネ', color: '#b07cff' },
};

/** 締めの無線。勝つと同時に試合が終わるので、結果の画面で読ませる */
export function debriefHtml(radio: readonly RadioLine[] | undefined, won: boolean): string {
  const lines = won ? (radio ?? []).filter((line) => line.at.event === 'objective-done') : [];
  if (lines.length === 0) return '';
  const rows = lines.map((line) => {
    const who = SPEAKERS[line.speaker];
    return `<p><b style="color:${who.color}">${esc(who.name)}</b>${esc(line.text)}</p>`;
  });
  return `<div class="m-debrief">${rows.join('')}</div>`;
}

const stars = (n: number, cls = ''): string =>
  `<span class="m-starrow ${cls}" role="img" aria-label="星 ${n} / 3">${starRow(n).map((on) => icon('star', on ? 'on' : '')).join('')}</span>`;

const chapterNo = (id: string): string => (id === 'chB' ? '外' : id.replace('ch', ''));
const chapterTitle = (id: string): string => CAMPAIGN.find((c) => c.id === id)?.title ?? '';
/** 長い題名を1行に収めるための字数。英数字は半分に数える */
const titleLen = (s: string): string => [...s].reduce((n, c) => n + (c.charCodeAt(0) < 256 ? 0.6 : 1), 0).toFixed(1);

interface StarGoal {
  readonly text: string;
  readonly stars: number;
}
/** 星を取る条件。決まりは progression.ts の applyCampaignMission と同じ */
export function starGoals(m: Pick<MissionDef, 'objective' | 'parTimeS' | 'challenge'>): StarGoal[] {
  // 時間まで耐える任務は、達成すると時間の星も一緒に付く
  const held = ['survive', 'defend', 'escort'].includes(m.objective.kind);
  return [
    { text: '任務を達成する', stars: held ? 2 : 1 },
    ...(held ? [] : [{ text: `${fmtPar(m.parTimeS)}以内に終える`, stars: 1 }]),
    ...(m.challenge ? [{ text: m.challenge.label, stars: 1 }] : []),
  ];
}

/** met が真の条件だけ星を塗る */
const goalsHtml = (m: MissionDef, met: (i: number, goal: StarGoal) => boolean): string =>
  `<ul class="m-goals">${starGoals(m)
    .map((g, i) => `<li class="${met(i, g) ? 'on' : ''}"><span>${icon('star', met(i, g) ? 'on' : '').repeat(g.stars)}</span>${esc(g.text)}</li>`)
    .join('')}</ul>`;

/** 一覧へ戻った時に同じ章と任務を開く */
let lastMission = '';

// ── 一覧 ──
export const mountCampaign: ScreenMount = (host, root) => {
  const ac = new AbortController();
  const { signal } = ac;
  const camp = host.profile.campaign;
  const chapters = visibleChapters(host.profile);
  const next = nextMission(host.profile);
  const startId = lastMission || next?.id || '';
  let chapter = chapters.find((c) => c.missions.some((m) => m.id === startId)) ?? chapters[0]!;
  const starCount = Object.values(camp.missionBests).reduce((sum, b) => sum + b.stars, 0);
  const { missions: total, starsMax } = campaignTotals(chapters);

  root.innerHTML =
    '<div class="m-safe m-camp"><nav class="m-chapters">' +
    chapters
      .map((c) => {
        const done = c.missions.filter((m) => camp.clearedMissions.includes(m.id)).length;
        return (
          `<button type="button" class="m-chapter" data-chapter="${c.id}" aria-label="${esc(c.title)}"><span>${chapterNo(c.id)}</span>` +
          `${bar(done / c.missions.length)}</button>`
        );
      })
      .join('') +
    `</nav><p class="m-camptotal">${icon('check')}<b>${Math.min(total, camp.clearedMissions.length)}</b>/${total}${icon('star', 'on')}<b>${starCount}</b>/${starsMax}</p>` +
    '<div class="m-campleft"><h1 class="m-camptitle"></h1><p class="m-camplore"></p><div class="m-missions" data-id="chapter-list"></div></div>' +
    '<aside class="m-target" aria-live="polite"></aside></div>';
  const q = <T extends HTMLElement>(css: string): T => root.querySelector<T>(css)!;

  let shown = '';
  const preview = (m: MissionDef): void => {
    if (shown === m.id) return;
    shown = m.id;
    host.setPhoto(stagePhoto(missionArt(m)), stageThumb(missionArt(m)));
    const best = camp.missionBests[m.id];
    const reward = missionRewardLabel(m.rewardId);
    q('.m-target').innerHTML =
      `<h2 style="--len:${titleLen(m.title)}">${esc(m.title)}</h2><p class="m-target-sub">${esc(m.subtitle)}</p>` +
      // 保存しているのは星の数だけなので、どの条件を満たしたかが決まる時だけ塗る
      goalsHtml(m, (i) => best?.stars === 3 || (i === 0 && (best?.stars ?? 0) > 0)) +
      (best ? `<p class="m-target-best">自己ベスト <b>${fmtPar(best.bestTimeS)}</b>\u3000${DIFFICULTY_LABEL[best.difficulty]}</p>` : '') +
      (reward ? `<p class="m-target-best">報酬\u3000迷彩「${esc(reward)}」</p>` : '');
  };

  const render = (focus: boolean): void => {
    mark(root, 'chapter', chapter.id);
    q('.m-camptitle').textContent = chapter.title;
    q('.m-camplore').textContent = chapter.lore;
    q('.m-missions').innerHTML = chapter.missions
      .map((m) => {
        const best = camp.missionBests[m.id];
        const cleared = camp.clearedMissions.includes(m.id);
        return (
          `<button type="button" class="m-mission${cleared ? ' cleared' : ''}" data-mission="${esc(m.id)}"><span class="m-mission-no">${m.index + 1}</span>` +
          `<span class="m-mission-name">${esc(m.title)}</span>${m.id === next?.id ? '<span class="m-mission-next">次</span>' : ''}${stars(best?.stars ?? 0)}</button>`
        );
      })
      .join('');
    const first = chapter.missions.find((m) => m.id === startId) ?? chapter.missions.find((m) => !camp.clearedMissions.includes(m.id)) ?? chapter.missions[0]!;
    const btn = q('.m-missions').querySelector<HTMLElement>(`[data-mission="${first.id}"]`);
    btn?.setAttribute('data-autofocus', '');
    if (focus) btn?.focus({ preventScroll: true });
    preview(first);
  };

  const list = q('.m-missions');
  let wait = 0;
  const over = (ev: Event): void => {
    const id = (ev.target as Element).closest<HTMLElement>('[data-mission]')?.dataset.mission;
    const m = id ? missionById(id) : undefined;
    window.clearTimeout(wait);
    // 通り過ぎただけの任務の写真は読まない
    if (m) wait = window.setTimeout(() => preview(m), ev.type === 'focusin' ? 0 : 90);
  };
  list.addEventListener('pointerover', over, { signal });
  list.addEventListener('focusin', over, { signal });
  onPick(list, 'mission', (id) => {
    const m = missionById(id);
    if (!m || !isMissionUnlocked(host.profile, m.id)) return;
    lastMission = m.id;
    host.open('briefing', { mission: m });
  }, signal);
  onPick(root, 'chapter', (id) => {
    chapter = chapters.find((c) => c.id === id) ?? chapter;
    lastMission = '';
    render(false);
  }, signal);
  render(false);
  return {
    dispose() {
      window.clearTimeout(wait);
      ac.abort();
    },
  };
};

// ── 出撃前の説明 ──
export const mountBriefing: ScreenMount = (host, root, opts) => {
  const mission = opts?.mission;
  if (!mission) {
    // ここは Menu2.open の途中なので、終わってから移る。途中で移ると今の画面の後始末が抜ける
    queueMicrotask(() => host.open('campaign'));
    return { dispose: () => undefined };
  }
  const ac = new AbortController();
  const { signal } = ac;
  const level = levelFromXp(host.profile.xp).level;
  host.setPhoto(stagePhoto(missionArt(mission)), stageThumb(missionArt(mission)));
  const weapons = [mission.primaryId, ...PRIMARY_IDS.filter((id) => id !== mission.primaryId && isUnlocked('weapon', id, level))];
  const reward = missionRewardLabel(mission.rewardId);
  const fact = (label: string, value: string): string => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

  root.innerHTML =
    '<div class="m-safe m-brief"><div class="m-briefhead">' +
    `<p class="m-target-place">${esc(chapterTitle(mission.chapterId))}\u3000${mission.index + 1}</p><h1 class="m-stagename" style="--len:${titleLen(mission.title)}">${esc(mission.title)}</h1><p class="m-stagesub">${esc(mission.subtitle)}</p></div>` +
    `<div class="m-brieftext">${mission.brief.map((b) => `<p>${esc(b)}</p>`).join('')}` +
    (mission.intel?.length ? `<ul>${mission.intel.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '') +
    '</div><div class="m-briefside"><dl class="m-orders">' +
    fact('目的', esc(mission.objective.label)) +
    (mission.modifiers.length ? fact('条件', mission.modifiers.map((m) => esc(MOD_LABELS[m] ?? m)).join('<br>')) : '') +
    (reward ? fact('報酬', `迷彩「${esc(reward)}」`) : '') +
    `</dl>${goalsHtml(mission, () => false)}` +
    `<label class="m-issue${weapons.length > 1 ? ' can-change' : ''}"><span class="m-gunpic"></span>` +
    '<select data-id="brief-weapon-select" aria-label="使う武器">' +
    weapons.map((id, i) => `<option value="${id}">${esc(WEAPON_DEFS[id]?.name ?? id)}${i === 0 ? '(支給)' : ''}</option>`).join('') +
    '</select></label>' +
    '<div class="m-seg" data-id="brief-mission-diff" role="radiogroup" aria-label="難易度">' +
    (Object.keys(DIFFICULTY_LABEL) as Difficulty[]).map((d) => `<button type="button" class="m-btn" data-diff="${d}">${DIFFICULTY_LABEL[d]}</button>`).join('') +
    '</div><button type="button" class="m-go" data-id="deploy-mission" data-autofocus>出撃</button></div></div>';

  const select = root.querySelector<HTMLSelectElement>('select')!;
  const pic = root.querySelector<HTMLElement>('.m-gunpic')!;
  const drawGun = (): void => {
    const id = select.value;
    void host.scene?.sprites.get(id).then((c) => {
      if (c && pic.isConnected && select.value === id) pic.replaceChildren(c);
    });
  };
  select.addEventListener('change', drawGun, { signal });
  drawGun();
  mark(root, 'diff', host.loadout.missionDifficulty ?? 'normal');
  onPick(root, 'diff', (d) => {
    host.loadout.missionDifficulty = d as Difficulty;
    host.saveLoadout();
    mark(root, 'diff', d);
  }, signal);
  root.querySelector('[data-id="deploy-mission"]')!.addEventListener('click', () => {
    host.callbacks.onStartMission(mission.id, select.value, host.loadout.missionDifficulty);
  }, { signal });
  return { dispose: () => ac.abort() };
};

// ── 任務の結果 ──
function countUp(host: Ui2Host, el: HTMLElement, to: number, durationMs = 750): void {
  if (host.reducedMotion() || to <= 0) {
    el.textContent = fmtInt(to);
    return;
  }
  const start = performance.now();
  const tick = (now: number): void => {
    if (!el.isConnected) return;
    const p = Math.min(1, (now - start) / durationMs);
    el.textContent = fmtInt(easeOutCubic(p) * to);
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function progressHtml(progress: CampaignProgress): string {
  const { levelBefore, levelAfter } = progress;
  const rankUp = levelRankUpgrade(levelBefore, levelAfter);
  const delta = progress.ratingAfter - progress.ratingBefore;
  const news = [
    ...(levelAfter.level > levelBefore.level ? [`レベル ${levelBefore.level} → ${levelAfter.level}`] : []),
    ...(rankUp ? [`階級 ${rankUp.name}`] : []),
    ...(progress.chapterUnlocked ? [`新しい章 ${CAMPAIGN.find((c) => c.id === progress.chapterUnlocked)?.title ?? ''}`] : []),
    ...progress.newUnlocks.map((u) => `${u.kind === 'weapon' ? '武器' : '装着品'} ${u.name}`),
    ...progress.newCamos.map((c) => `迷彩 ${c.label}`),
    ...(progress.newRewardCamos ?? []).map((id) => `迷彩 ${camoName(id)}`),
    ...(progress.newTitles ?? []).map((t) => `称号 ${t}`),
    ...(progress.newRecords.length ? [`自己ベスト ${progress.newRecords.join(' / ')}`] : []),
  ];
  return (
    `<div class="m-earn"><p class="m-earn-total"><span>獲得</span><b data-id="xptotal">0</b>XP</p>` +
    `<ul class="m-earn-list m-scroll">${progress.xpBreakdown.map((e) => `<li><span>${esc(xpLabel(e.label))}</span><b>+${fmtInt(e.xp)}</b></li>`).join('')}</ul>` +
    `<div class="m-earn-level"><span>レベル</span><b>${levelAfter.level}</b>${bar(levelAfter.intoLevel / Math.max(1, levelAfter.intoLevel + levelAfter.toNext))}</div>` +
    `<p class="m-earn-sr">レート ${fmtInt(progress.ratingAfter)}${delta === 0 ? '' : `<b class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : ''}${delta}</b>`}${progress.rankAfter.name === progress.rankBefore.name ? '' : `\u3000${esc(progress.rankAfter.name)}へ${delta > 0 ? '昇格' : '降格'}`}</p>` +
    (news.length ? `<ul class="m-news m-scroll">${news.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '') +
    '</div>'
  );
}

export const mountMissionResult: ScreenMount = (host, root, opts) => {
  const result = opts?.result;
  const progress = opts?.campaignProgress;
  if (!result || !progress) {
    queueMicrotask(() => host.open('campaign'));
    return { dispose: () => undefined };
  }
  const ac = new AbortController();
  const { signal } = ac;
  const mission = missionById(progress.missionId);
  const { won } = result;
  if (mission && !opts.seen) host.setPhoto(stagePhoto(missionArt(mission)), stageThumb(missionArt(mission)));
  const nextId = mission && won ? nextMissionId(mission.id) : null;
  const canNext = nextId !== null && isMissionUnlocked(host.profile, nextId);
  const met = (i: number, text: string): boolean => {
    if (!won || i === 0) return won;
    if (text === mission?.challenge?.label) return progress.challengeMet;
    return progress.stars - (progress.challengeMet ? 1 : 0) >= 2;
  };
  const fact = (label: string, value: string): string => `<div><dt>${label}</dt><dd>${value}</dd></div>`;

  root.innerHTML =
    `<div class="m-safe m-missionend${won ? '' : ' lost'}"><div class="m-endleft"><h1>${won ? '任務達成' : '任務失敗'}</h1>` +
    `<p class="m-endname"><b>${esc(mission?.title ?? '')}</b>${esc(mission?.subtitle ?? '')}</p>` +
    (won ? stars(progress.stars, 'big') : '') +
    (mission ? goalsHtml(mission, (i, g) => met(i, g.text)) : '') +
    `<dl class="m-facts">${fact('自己ベスト', progress.missionBest ? fmtPar(progress.missionBest.bestTimeS) : '-')}${fact('命中率', `${(result.accuracy * 100).toFixed(1)}%`)}${fact('ヘッドショット', String(result.headshots))}</dl>` +
    `${debriefHtml(mission?.radio, won)}</div>${progressHtml(progress)}` +
    '<div class="m-endactions"><button type="button" class="m-btn" data-id="to-campaign">任務一覧</button>' +
    `<button type="button" class="${canNext ? 'm-btn' : 'm-go'}" data-id="retry-mission"${canNext ? '' : ' data-autofocus'}>もう一度</button>` +
    (canNext ? '<button type="button" class="m-go" data-id="next-mission" data-autofocus>次の任務</button>' : '') +
    '</div></div>';

  const total = root.querySelector<HTMLElement>('[data-id="xptotal"]');
  if (total) countUp(host, total, progress.xpTotal);
  guardEarlyActivation(root, signal);
  const on = (id: string, fn: () => void): void => {
    root.querySelector(`[data-id="${id}"]`)?.addEventListener('click', fn, { signal });
  };
  on('next-mission', () => {
    if (nextId) host.callbacks.onStartMission(nextId, undefined, host.loadout.missionDifficulty);
  });
  on('retry-mission', () => host.callbacks.onRestart());
  on('to-campaign', () => {
    // 終わった試合はまだ残っている。片付けてから一覧を開く
    host.callbacks.onQuit();
    host.open('campaign');
  });
  return { dispose: () => ac.abort() };
};
