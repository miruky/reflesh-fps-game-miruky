// ロビー。左下に出撃、右上に今日の課題と次の任務、右下に今の装備
import { CAMPAIGN } from '../../game/campaign';
import { dailiesFor, dateStringFromSeed, refreshDailiesDate, todayDateSeed } from '../../game/dailies';
import { MODE_DEFS } from '../../game/modes';
import { isMissionUnlocked } from '../../game/progression';
import { STAGES } from '../../game/stages';
import { WEAPON_DEFS } from '../../game/weapons';
import { bar, esc, stageThumb } from '../kit';
import type { Profile, ScreenMount } from '../types';
import { DIFFICULTY_LABEL } from './deploy-bar';
import { GRENADE_LABEL } from './weapon-info';

/** 章が見えているか。秘匿の章は、開くまで数にも入れない */
export function visibleChapters(profile: Profile): typeof CAMPAIGN {
  const cleared = profile.campaign.clearedMissions;
  // 古い保存には unlockedChapters が無い
  const safe: Profile = profile.campaign.unlockedChapters
    ? profile
    : { ...profile, campaign: { ...profile.campaign, unlockedChapters: [] } };
  return CAMPAIGN.filter((c) => c.missions.some((m) => cleared.includes(m.id) || isMissionUnlocked(safe, m.id)));
}

export function nextMission(profile: Profile): { id: string; title: string; chapter: string; stageId: string } | null {
  const cleared = new Set(profile.campaign.clearedMissions);
  for (const ch of visibleChapters(profile)) {
    const m = ch.missions.find((x) => !cleared.has(x.id));
    if (m) return { id: m.id, title: m.title, chapter: ch.title, stageId: m.stageId };
  }
  return null;
}

export function campaignRatio(profile: Profile): { cleared: number; total: number } {
  const total = visibleChapters(profile).reduce((a, c) => a + c.missions.length, 0);
  return { cleared: Math.min(total, profile.campaign.clearedMissions.length), total };
}

export const mountHub: ScreenMount = (host, root) => {
  root.setAttribute('data-id', 'hub-root');
  const { loadout: sel, profile } = host;
  const stage = STAGES.find((s) => s.id === sel.stageId) ?? STAGES[0]!;
  const round = sel.rogueRun ? 1 : (sel.zombieStartRound ?? 1);
  const level = sel.mode === 'zombie' ? `ラウンド${round}から` : DIFFICULTY_LABEL[sel.difficulty];

  const seed = todayDateSeed();
  refreshDailiesDate(profile.daily, dateStringFromSeed(seed));
  const dailies = dailiesFor(seed);
  const done = dailies.filter((d, i) => (profile.daily.progress[i] ?? 0) >= d.target).length;
  const index = dailies.findIndex((d, i) => (profile.daily.progress[i] ?? 0) < d.target);
  const daily = dailies[index];
  const progress = Math.min(profile.daily.progress[index] ?? 0, daily?.target ?? 0);
  const mission = nextMission(profile);
  const ratio = campaignRatio(profile);

  const primary = WEAPON_DEFS[sel.primaryId];
  const secondary = WEAPON_DEFS[sel.secondaryId];

  root.innerHTML =
    '<div class="m-hub-deploy">' +
    `<button type="button" class="m-card m-sortie" data-id="hub-nav-deploy"><img src="${stageThumb(stage.id)}" alt="">` +
    `<span class="m-sortie-more">モードを変更</span>` +
    `<span class="m-sortie-text"><span class="m-sortie-mode">${esc(MODE_DEFS[sel.mode].name)}\u3000${esc(level)}</span>` +
    `<span class="m-sortie-stage">${esc(stage.name)}</span></span></button>` +
    '<button type="button" class="m-go" data-id="hub-start" data-autofocus>出撃</button></div>' +
    '<div class="m-tasks">' +
    `<button type="button" class="m-task" data-go="career"><span class="m-task-head">今日の課題<b>${done}/${dailies.length}</b></span>` +
    (daily
      ? `<span class="m-task-name">${esc(daily.label)}</span>${bar(progress / Math.max(1, daily.target))}`
      : '<span class="m-task-name">すべて達成</span>' + bar(1)) +
    '</button>' +
    (mission
      ? `<button type="button" class="m-task" data-go="campaign"><span class="m-task-head">次の任務<b>${ratio.cleared}/${ratio.total}</b></span>` +
        `<span class="m-task-name">${esc(mission.title)}</span>${bar(ratio.cleared / Math.max(1, ratio.total))}</button>`
      : '') +
    '</div>' +
    '<button type="button" class="m-hub-guns" data-go="armory" aria-label="装備を変える">' +
    `<span class="m-hub-gun">${esc(primary?.name ?? '')}</span>` +
    `<span class="m-hub-sub">${esc(secondary?.name ?? '')}\u3000${GRENADE_LABEL[sel.grenade]}<b>変更</b></span></button>`;

  root.addEventListener('click', (ev) => {
    const btn = (ev.target as Element).closest<HTMLElement>('button');
    if (!btn) return;
    if (btn.dataset.id === 'hub-start') host.deploy();
    else if (btn.dataset.id === 'hub-nav-deploy') host.open('deploy'); // ゾンビを選んでいる時も一覧へ。ほかのモードへ戻る道になる
    else if (btn.dataset.go) host.open(btn.dataset.go as 'career' | 'campaign' | 'armory');
  });
  return { dispose() {} };
};
