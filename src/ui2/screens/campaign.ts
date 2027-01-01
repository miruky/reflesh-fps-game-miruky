// W-ENZA2 キャンペーン/ブリーフィング/戦役リザルト — F6所有。
// 正典: mock03(祭壇ナビ/プレート/下帯)+mock06(詳報言語/統計カード/儀式見出し)。
// データ配線の正典: 旧 src/ui/menu.ts renderCampaign/missionChip/showBriefing/showMissionResult(読み取りのみ)。
// 旧menu.tsはimportしない(CSS副作用を避ける)ため、微小ヘルパはここへ複製している。
import '../campaign.css';
import { easeOutCubic } from '../../core/easing';
import {
  CAMPAIGN,
  missionById,
  nextMissionId,
  type MissionDef,
  type RadioLine,
  type RadioSpeaker,
} from '../../game/campaign';
import { camoName, isCamoId } from '../../game/camo';
import type { Difficulty } from '../../game/bot';
import {
  isMissionUnlocked,
  isUnlocked,
  levelFromXp,
  levelRankUpgrade,
  rankNameFor,
} from '../../game/progression';
import { PRIMARY_IDS, WEAPON_DEFS } from '../../game/weapons';
import type { CampaignProgress, ScreenMount, Ui2Host } from '../types';
import { guardEarlyActivation } from '../activation-guard';

// ── 純関数(テスト対象) ────────────────────────────────────────────────────

// 「CH1-2」形式のミッション符号
export function missionCode(m: Pick<MissionDef, 'chapterId' | 'index'>): string {
  return `${m.chapterId.toUpperCase()}-${m.index + 1}`;
}

// PAR秒 → 「m:ss」
// R55 W-C5[14]: 旧実装は端数秒を分離後に丸めており、s=119.6のようなケースで
// 秒側が60に達し「1:60」を出力しうるバグがあった。先に全体を丸めてから分秒へ
// 分解することで繰り上げが必ず分側へ反映されるようにする。
export function fmtPar(s: number): string {
  const total = Math.max(0, Math.round(s));
  const m = Math.floor(total / 60);
  const r = total % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

// 戦役合計(旧menu.ts campaignTotalsの複製 — 章増減に自動追従)
export function campaignTotals(campaign: readonly { missions: readonly unknown[] }[]): {
  missions: number;
  starsMax: number;
} {
  const missions = campaign.reduce((sum, c) => sum + c.missions.length, 0);
  return { missions, starsMax: missions * 3 };
}

// 報酬id → 表示名(未知idはnull=非表示。旧menu.tsの複製)
export function missionRewardLabel(rewardId: string | undefined): string | null {
  if (!rewardId || !isCamoId(rewardId)) return null;
  return camoName(rewardId);
}

// 星3つ分の on/off 配列
export function starRow(stars: number): boolean[] {
  return [0, 1, 2].map((i) => i < stars);
}

// 出演者(無線劇)の重複除去
export function radioCast(radio: readonly { speaker: RadioSpeaker }[] | undefined): RadioSpeaker[] {
  const seen: RadioSpeaker[] = [];
  for (const line of radio ?? []) {
    if (!seen.includes(line.speaker)) seen.push(line.speaker);
  }
  return seen;
}

const DIFFICULTIES: Array<{ id: Difficulty; label: string }> = [
  { id: 'easy', label: '新兵' },
  { id: 'normal', label: '兵士' },
  { id: 'hard', label: '精鋭' },
];

const MOD_LABELS: Record<string, string> = {
  'one-life': '一機限り',
  'low-gravity': '低重力',
  'no-regen': '自然回復なし',
  'dense-fog': '濃霧',
  'elite-swarm': '精鋭過多',
};

// 無線劇話者(識別色は試合内無線と同一 — src/ui/hud.ts RADIO_SPEAKER_COLORS と同値を保つ)
export const SPEAKERS: Record<RadioSpeaker, { name: string; color: string }> = {
  kagerou: { name: '司令・カゲロウ', color: '#9fb8c9' },
  homura: { name: 'ホムラ', color: '#19e6ff' },
  hibana: { name: 'ヒバナ', color: '#ff817b' },
  kurogane: { name: 'クロガネ', color: '#b07cff' },
};

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// 締めの無線。勝利と同時に試合が終わるので、戦果の画面で読ませる
export function debriefHtml(radio: readonly RadioLine[] | undefined, won: boolean): string {
  const lines = won ? (radio ?? []).filter((line) => line.at.event === 'objective-done') : [];
  if (lines.length === 0) return '';
  const rows = lines
    .map((line) => {
      const speaker = SPEAKERS[line.speaker];
      return `<p style="border-color:${speaker.color}"><b style="color:${speaker.color}">${esc(speaker.name)}</b>${esc(line.text)}</p>`;
    })
    .join('');
  return `<div class="u2c-debrief">${rows}</div>`;
}

// 0→目標値のカウントアップ(旧menu.ts countUpの複製。要素が外れたら止まる)
function countUp(host: Ui2Host, el: HTMLElement, to: number, durationMs = 750): void {
  if (host.reducedMotion() || to <= 0) {
    el.textContent = to.toLocaleString('en-US');
    return;
  }
  const start = performance.now();
  const tick = (now: number): void => {
    if (!el.isConnected) return;
    const p = Math.min(1, (now - start) / durationMs);
    el.textContent = Math.round(easeOutCubic(p) * to).toLocaleString('en-US');
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function starsHtml(stars: number, big: boolean): string {
  const cells = starRow(stars)
    .map((on, i) => `<span class="u2c-star${on ? ' on' : ''}" style="--i:${i}"></span>`)
    .join('');
  return `<span class="${big ? 'u2c-stars-big' : 'u2c-stars'}" role="img" aria-label="評価 ${stars} / 3">${cells}</span>`;
}

// 下帯(mock03逐語)。戻る導線ボタンが data-id="back-to-hub" 契約。
// R59②: 旧実装は左下の裸テキストボタン(高さ21px・面/枠なし)で導線が沈んでいた。
// 全画面共通の「右下=Esc+メニューへ/戻る」プレート(.u2-menubtn/ui2.css)へ統一し、
// 左のヒント群にはⒷバッジを純表示で残す(ゲームパッドBはmenu2のbackAction経由で実動)。
function hintbarHtml(note: string, backLabel: string): string {
  return `
    <div class="u2c-hintbar">
      <div class="u2c-hints">
        <span><span class="u2c-key accent">A</span> 選択</span>
        <span><span class="u2c-key">B</span> 戻る</span>
      </div>
      <span class="u2c-hint-note">${esc(note)}</span>
      <div class="u2c-hints"><span>OPERATION <span style="color:#b08a66">//</span> CINDER</span><button type="button" class="u2-menubtn" data-id="back-to-hub"><span class="u2-key-esc">Esc</span>${esc(backLabel)}</button></div>
    </div>`;
}

function backdropHtml(): string {
  return `
    <div class="u2c-fog" aria-hidden="true"></div>
    <div class="u2c-scanline" aria-hidden="true"></div>
    <div class="u2c-vignette" aria-hidden="true"></div>`;
}

// ── 戦役(章・ミッション一覧) ──────────────────────────────────────────────
export const mountCampaign: ScreenMount = (host, root) => {
  root.classList.add('u2-campaign');
  // R55 W-C2[MEDIUM]: 他画面(hub/result/options等)同型の省モーション連動クラス。
  root.classList.toggle('u2c-reduce', host.reducedMotion());
  const camp = host.profile.campaign;
  const totalStars = Object.values(camp.missionBests).reduce((s, b) => s + b.stars, 0);
  const cleared = camp.clearedMissions.length;

  // R55: ★/前章制圧を条件にした章・ミッションのLOCKED表示を撤廃。全章・全ミッションを
  // 常に選択可能として描画する(ユーザー要望「面倒なので」)。★自体は任意の実績として
  // starsHtmlで表示だけ継続する。
  // W-C[18]: 秘匿章(全ミッションが未解放=chB「歴戦の間」)は、ch10全クリアで解放されるまで
  // 一覧から隠す(ネタバレ/実績先食いの防止)。通常章(ch1-ch10)は⑤どおり常に全解放なので
  // 必ず可視。解放済み or 1つでもクリア済みの章は表示する。
  // R55 W-C4[LOW]: campaignTotals()より前に定義する(ヘッダの合計ミッション数/★上限を
  // 可視章のみで集計させ、chB総数がch10クリア前にリークするのを防ぐため)。
  const chapterVisible = (chapter: (typeof CAMPAIGN)[number]): boolean =>
    chapter.missions.some(
      (m) => isMissionUnlocked(host.profile, m.id) || camp.clearedMissions.includes(m.id),
    );
  const { missions: totalMissions, starsMax } = campaignTotals(CAMPAIGN.filter(chapterVisible));

  // 次の任務 = 解放済みの最初の未制圧ミッション(所属章も併せて記憶し、右レールの
  // 「作戦概要」に進行中の章loreを表示する — 常に第1章loreが出る不具合の修正)
  let nextMission: MissionDef | null = null;
  let nextChapter: (typeof CAMPAIGN)[number] | null = null;
  for (const ch of CAMPAIGN) {
    for (const m of ch.missions) {
      if (!camp.clearedMissions.includes(m.id) && isMissionUnlocked(host.profile, m.id)) {
        nextMission = m;
        nextChapter = ch;
        break;
      }
    }
    if (nextMission) break;
  }

  const chaptersHtml = CAMPAIGN.filter(chapterVisible).map((chapter, ci) => {
    const chClear = chapter.missions.filter((m) => camp.clearedMissions.includes(m.id)).length;
    const rows = chapter.missions
      .map((mission) => {
        const best = camp.missionBests[mission.id];
        const stars = best ? best.stars : 0;
        const reward = missionRewardLabel(mission.rewardId);
        // 報酬バッジ有無でbuttonの子要素数が3/4にブレるとGrid暗黙配置で★列がズレるため、
        // 常に単一のtail要素へ包んでbuttonの子を3つ(code/name/tail)に固定する
        const tail = `${reward ? `<span class="u2c-mission-reward">特別報酬 ${esc(reward)}</span>` : ''}${starsHtml(stars, false)}`;
        return `
          <button type="button" class="u2c-mission" data-mission="${esc(mission.id)}">
            <span class="u2c-mission-code">${missionCode(mission)}</span>
            <span class="u2c-mission-name">${esc(mission.title)}<small>${esc(mission.subtitle)}</small></span>
            <span class="u2c-mission-tail">${tail}</span>
          </button>`;
      })
      .join('');
    return `
      <section class="u2c-chapter" style="--i:${ci}">
        <div class="u2c-chapter-head">
          <span class="u2c-chapter-no">${esc(chapter.id.toUpperCase())}</span>
          <span class="u2c-chapter-title">${esc(chapter.title)}</span>
          <span class="u2c-chapter-sub">${esc(chapter.subtitle)}</span>
          <span class="u2c-chapter-prog"><b>${chClear}</b>/${chapter.missions.length}
            <span class="u2c-growbar"><i style="--grow:${(chClear / Math.max(1, chapter.missions.length)).toFixed(3)}"></i></span>
          </span>
        </div>
        <div class="u2c-missions">${rows}</div>
      </section>`;
  }).join('');

  const railHtml = `
    <div class="u2c-rail">
      ${
        nextMission
          ? `
        <div class="u2c-plate">
          <span class="u2c-plate-kicker">次の任務\u3000NEXT SORTIE</span>
          <span class="u2c-next-name">${esc(nextMission.title)}</span>
          <span class="u2c-next-sub">${missionCode(nextMission)}\u3000·\u3000${esc(nextMission.subtitle)}\u3000·\u3000規定 ${fmtPar(nextMission.parTimeS)}</span>
          <button type="button" class="u2c-cta" data-id="next-briefing">ブリーフィングへ<span class="u2c-spur"></span><span class="u2c-shine"></span></button>
        </div>`
          : `
        <div class="u2c-plate">
          <span class="u2c-plate-kicker">戦役完遂\u3000ALL CLEAR</span>
          <p>全ミッションを制圧済み。★の取りこぼしを狩りに行こう。</p>
        </div>`
      }
      <div class="u2c-plate">
        <span class="u2c-plate-kicker">作戦概要\u3000OPERATION</span>
        <p>${esc((nextChapter ?? CAMPAIGN[CAMPAIGN.length - 1])?.lore ?? '')}</p>
      </div>
    </div>`;

  // R56 W2: フルードステージ(menu2.tsが'campaign'をFLUID_SCREENSへ登録済み=常時フルード)
  // 向けのアンカーグループ化。0-sizeラッパー方式(hubで実証済み)で子のモック座標(px)は
  // 一切変えず、各グループを対応する角へ transform:scale(var(--u2s,1)) で追随させる。
  // 左群(見出し+章リスト)は .u2c-chapters が top と bottom の両方を持つため、
  // ラッパーに height:1080px だけ明示して containing block の高さを確定させる
  // (width は明示しない=0のまま。子は全てleft基点のため無影響。右群と重ならない)。
  // 右群(次の任務レール)は top+right+width のみで bottom を使わないため、
  // 高さ明示は不要な純粋0-sizeラッパーで足りる(hubの右上ステータス群と同型)。
  root.innerHTML = `
    ${backdropHtml()}
    <div style="position:absolute;left:0;top:0;height:1080px;transform-origin:top left;transform:scale(var(--u2s, 1));">
    <div class="u2c-head">
      <span class="u2c-kicker">戦役\u3000/\u3000OPERATION CINDER</span>
      <span class="u2c-title">軌道に灯る火種</span>
      <div class="u2c-rule"></div>
      <div class="u2c-progressline">制圧 <b>${cleared}</b>/${totalMissions}\u3000·\u3000★ <b>${totalStars}</b>/${starsMax}
        <span class="u2c-growbar"><i style="--grow:${(cleared / Math.max(1, totalMissions)).toFixed(3)}"></i></span>
      </div>
    </div>
    <div class="u2c-chapters" data-id="chapter-list">${chaptersHtml}</div>
    </div>
    <div style="position:absolute;right:0;top:0;transform-origin:top right;transform:scale(var(--u2s, 1));">${railHtml}</div>
    ${hintbarHtml(`CINDER 鎮圧作戦 · 制圧率 ${Math.round((cleared / Math.max(1, totalMissions)) * 100)}%`, 'メニューへ')}
  `;

  root.querySelectorAll<HTMLButtonElement>('[data-mission]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = missionById(btn.dataset.mission ?? '');
      // W-C[18]: 秘匿章の防御(万一ロック中の行が描画されてもプレイさせない)
      if (m && isMissionUnlocked(host.profile, m.id)) host.open('briefing', { mission: m });
    });
  });
  root
    .querySelector<HTMLButtonElement>('[data-id="next-briefing"]')
    ?.addEventListener('click', () => {
      if (nextMission) host.open('briefing', { mission: nextMission });
    });
  root
    .querySelector<HTMLButtonElement>('[data-id="back-to-hub"]')
    ?.addEventListener('click', () => host.back());

  return {
    dispose: () => {
      root.classList.remove('u2-campaign', 'u2c-reduce');
      root.innerHTML = '';
    },
  };
};

// ── ブリーフィング ────────────────────────────────────────────────────────
export const mountBriefing: ScreenMount = (host, root, opts) => {
  const mission = opts?.mission;
  if (!mission) {
    // 契約違反ペイロードは戦役へ退避(ハングさせない)。host.open()をmount関数の
    // 実行中(=Menu2.openの同期呼び出しスタック内)に再入すると this.active の
    // 追跡が壊れdispose()が永久に呼ばれなくなる(R55-WC[LOW])ため、現在のopen()
    // 呼び出しがスタックを抜けてから走らせる。
    queueMicrotask(() => host.open('campaign'));
    return { dispose: () => undefined };
  }
  root.classList.add('u2-campaign');
  // R55 W-C2[MEDIUM]: 他画面同型の省モーション連動クラス。
  root.classList.toggle('u2c-reduce', host.reducedMotion());

  const mods = mission.modifiers.map((m) => MOD_LABELS[m] ?? m).join(' / ') || 'なし';
  const briefLines = mission.brief.map((b, i) => `<p style="--i:${i}">${esc(b)}</p>`).join('');
  const intel = mission.intel?.length
    ? `<div class="u2c-intel"><h3>インテル\u3000INTEL</h3>${mission.intel.map((i) => `<p>${esc(i)}</p>`).join('')}</div>`
    : '';
  const cast = radioCast(mission.radio);
  const castHtml = cast.length
    ? `<div class="u2c-cast"><span class="u2c-plate-kicker u2c-cast-kicker" style="margin:0">無線劇\u3000${mission.radio?.length ?? 0}本</span>${cast
        .map(
          (s) =>
            `<span><i style="background:${SPEAKERS[s].color}"></i>${esc(SPEAKERS[s].name)}</span>`,
        )
        .join('')}</div>`
    : '';
  const reward = missionRewardLabel(mission.rewardId);

  // R56 W3: フルードステージ(menu2.tsのFLUID_SCREENSに'briefing'を登録済み=常時フルード)
  // 向けのアンカーグループ化。mountCampaign(W2)と同じ0-sizeラッパー方式だが、共有クラス
  // (.u2c-group-tl/-tr/-br)化してmountMissionResultとも共用する(campaign.css参照)。
  // .u2c-head+.u2c-brief-body=左上群、.u2c-meta=右上群、.u2c-brief-actions=右下群。
  // .u2c-hintbar は3画面共有の②バンド(W2で.u2-stage--fluid guardを追加済み・据置)。
  root.innerHTML = `
    ${backdropHtml()}
    <div class="u2c-group-tl">
    <div class="u2c-head">
      <span class="u2c-kicker">${missionCode(mission)}\u3000/\u3000出撃命令\u3000SORTIE ORDER</span>
      <span class="u2c-title">${esc(mission.title)}</span>
      <div class="u2c-rule"></div>
      <div class="u2c-progressline">${esc(mission.subtitle)}</div>
    </div>
    <div class="u2c-brief-body">
      ${briefLines}
      ${intel}
      ${castHtml}
    </div>
    </div>
    <div class="u2c-group-tr">
    <dl class="u2c-meta">
      <div class="u2c-meta-row"><dt>目的</dt><dd>${esc(mission.objective.label)}</dd></div>
      <div class="u2c-meta-row"><dt>武器</dt><dd style="flex:1"><select class="u2c-select" data-id="brief-weapon-select" aria-label="出撃武器の選択"></select></dd></div>
      <div class="u2c-meta-row"><dt>難易度</dt><dd style="display:flex;gap:8px" data-id="brief-mission-diff"></dd></div>
      <div class="u2c-meta-row"><dt>特殊条件</dt><dd>${esc(mods)}</dd></div>
      <div class="u2c-meta-row"><dt>規定時間</dt><dd class="num">${fmtPar(mission.parTimeS)}</dd></div>
      ${mission.challenge ? `<div class="u2c-meta-row"><dt>挑戦</dt><dd>${esc(mission.challenge.label)}</dd></div>` : ''}
      ${reward ? `<div class="u2c-meta-row"><dt>報酬</dt><dd style="color:var(--u2-gold)">クリアで解放: ${esc(reward)}</dd></div>` : ''}
    </dl>
    </div>
    <div class="u2c-group-br">
    <div class="u2c-brief-actions">
      <button type="button" class="u2c-quiet" data-id="brief-back">戦役へ戻る</button>
      <button type="button" class="u2c-cta" data-id="deploy-mission" data-autofocus>出撃する<span class="u2c-spur"></span><span class="u2c-shine"></span></button>
    </div>
    </div>
    ${hintbarHtml(`規定 ${fmtPar(mission.parTimeS)} · ${mission.objective.label}`, '戦役へ')}
  `;

  // 武器は自由選択(既定=支給武器)。解放済みの主武器から選べる(旧showBriefingと同一)
  const weaponSelect = root.querySelector<HTMLSelectElement>('[data-id="brief-weapon-select"]');
  if (weaponSelect) {
    const level = levelFromXp(host.profile.xp).level;
    const supplied = document.createElement('option');
    supplied.value = mission.primaryId;
    supplied.textContent = `${WEAPON_DEFS[mission.primaryId]?.name ?? mission.primaryId}(支給)`;
    weaponSelect.appendChild(supplied);
    for (const id of PRIMARY_IDS) {
      if (id === mission.primaryId || !isUnlocked('weapon', id, level)) continue;
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = WEAPON_DEFS[id]?.name ?? id;
      weaponSelect.appendChild(opt);
    }
  }

  // ミッション難易度チップ(選択は loadout.missionDifficulty へ即保存 — 旧実装と同一の永続化)
  const diffHost = root.querySelector<HTMLElement>('[data-id="brief-mission-diff"]');
  const renderDiff = (): void => {
    if (!diffHost) return;
    const cur = host.loadout.missionDifficulty ?? 'normal';
    // R55 W-C2[HIGH]: innerHTML丸ごと再構築で押した本人がDOMから消え、フォーカスがbodyへ
    // 落ちる(gamepad/キーボードで先頭へ飛ぶ)。deploy.ts renderCharmsのhadFocusパターンと同型。
    const hadFocus = diffHost.contains(document.activeElement);
    diffHost.innerHTML = DIFFICULTIES.map(
      (d) =>
        `<button type="button" class="u2c-chip${d.id === cur ? ' selected' : ''}" data-diff="${d.id}" aria-pressed="${d.id === cur}">${d.label}</button>`,
    ).join('');
    diffHost.querySelectorAll<HTMLButtonElement>('[data-diff]').forEach((btn) => {
      btn.addEventListener('click', () => {
        host.loadout.missionDifficulty = btn.dataset.diff as Difficulty;
        host.saveLoadout();
        renderDiff();
      });
    });
    if (hadFocus)
      diffHost.querySelector<HTMLElement>('.u2c-chip.selected')?.focus({ preventScroll: true });
  };
  renderDiff();

  root
    .querySelector<HTMLButtonElement>('[data-id="deploy-mission"]')
    ?.addEventListener('click', () => {
      host.callbacks.onStartMission(
        mission.id,
        weaponSelect?.value,
        host.loadout.missionDifficulty,
      );
    });
  const toCampaign = (): void => host.open('campaign');
  root
    .querySelector<HTMLButtonElement>('[data-id="brief-back"]')
    ?.addEventListener('click', toCampaign);
  root
    .querySelector<HTMLButtonElement>('[data-id="back-to-hub"]')
    ?.addEventListener('click', toCampaign);
  root
    .querySelector<HTMLButtonElement>('[data-id="deploy-mission"]')
    ?.focus({ preventScroll: true });

  return {
    dispose: () => {
      root.classList.remove('u2-campaign', 'u2c-reduce');
      root.innerHTML = '';
    },
  };
};

// ── 戦役リザルト ─────────────────────────────────────────────────────────
// 進行(XP/レベル/解放)節 — 旧menu.ts progressHtmlの移植(mock06右列の言語で再構成)
function progressCardHtml(host: Ui2Host, progress: CampaignProgress): string {
  const xpRows = progress.xpBreakdown
    .map((entry, i) => {
      const daily = entry.label.startsWith('デイリー達成！');
      return `<li${daily ? ' class="daily"' : ''} style="--i:${i}"><span>${esc(entry.label)}</span><span class="xp">+${entry.xp.toLocaleString('en-US')}</span></li>`;
    })
    .join('');
  const level = progress.levelAfter;
  const xpRatio = level.toNext > 0 ? (level.intoLevel / level.toNext) * 100 : 100;
  const rankUp = levelRankUpgrade(progress.levelBefore, progress.levelAfter);
  const levelUp =
    level.level > progress.levelBefore.level
      ? `<p class="u2c-progress-note up">レベルアップ LV.${progress.levelBefore.level} → LV.${level.level}${rankUp ? ` / ${esc(rankUp.name)} へ昇位` : ''}</p>`
      : rankUp
        ? `<p class="u2c-progress-note up">${esc(rankUp.name)} へ昇位</p>`
        : '';
  const unlockRows = progress.newUnlocks
    .map((u) => `<li>${u.kind === 'weapon' ? '武器' : 'アタッチメント'}解放: ${esc(u.name)}</li>`)
    .join('');
  const camoRows = progress.newCamos.map((c) => `<li>カモ解除: ${esc(c.label)}</li>`).join('');
  // R55 W-C2[LOW]: 帝王編の章クリア報酬(特別カモ/称号)が未描画だった穴埋め。
  // 既存のunlockRows/camoRowsと同じ<li>並びへ連結するだけ(架空値は足さない)。
  const rewardCamoRows = (progress.newRewardCamos ?? [])
    .map((id) => `<li>特別報酬解除: ${esc(camoName(id))}</li>`)
    .join('');
  const titleRows = (progress.newTitles ?? [])
    .map((t) => `<li>称号解除: ${esc(t)}</li>`)
    .join('');
  const unlocks =
    unlockRows || camoRows || rewardCamoRows || titleRows
      ? `<ul class="u2c-unlocks">${unlockRows}${camoRows}${rewardCamoRows}${titleRows}</ul>`
      : '';
  const records = progress.newRecords.length
    ? `<p class="u2c-progress-note rec">自己ベスト更新 ${esc(progress.newRecords.join(' / '))}</p>`
    : '';
  const delta = progress.ratingAfter - progress.ratingBefore;
  const rankNote =
    progress.rankAfter.name === progress.rankBefore.name
      ? `SR ${progress.ratingAfter}`
      : `SR ${progress.ratingAfter} / ${progress.rankAfter.name} へ${delta > 0 ? '昇格' : '降格'}`;
  const rating =
    delta === 0
      ? `<p class="u2c-progress-note">${esc(rankNote)}</p>`
      : `<p class="u2c-progress-note">SR ${progress.ratingBefore} <span style="color:${delta > 0 ? 'var(--u2-positive)' : 'var(--u2-negative)'}">${delta > 0 ? '+' : ''}${delta}</span> → ${esc(rankNote)}</p>`;
  const titles = host.profile.titles;
  const title = titles && titles.length > 0 ? titles[titles.length - 1] : null;
  return `
    <div class="u2c-xpcard">
      <div class="u2c-xpcard-head"><span class="k">経験\u3000EXPERIENCE</span><span class="v">+${progress.xpTotal.toLocaleString('en-US')} XP</span></div>
      <ul class="u2c-xplist">${xpRows}</ul>
      <p class="u2c-xptotal">獲得<b data-id="xptotal">0</b>XP</p>
      <div class="u2c-levelrow">
        <span class="lv">LV.${level.level} ${esc(rankNameFor(level.level).name)}</span>
        ${title ? `<span class="u2c-title-badge">${esc(title)}</span>` : ''}
        <span class="u2c-xpbar"><i style="width:${xpRatio.toFixed(1)}%"></i></span>
      </div>
      ${levelUp}${unlocks}${records}${rating}
    </div>`;
}

export const mountMissionResult: ScreenMount = (host, root, opts) => {
  const result = opts?.result;
  const progress = opts?.campaignProgress;
  if (!result || !progress) {
    // R55-WC[LOW]: mount実行中の同期再入host.open()はMenu2.active追跡を壊しdisposeが
    // 永久にスキップされる。現在のopen()呼び出しがスタックを抜けてから走らせる。
    queueMicrotask(() => host.open('campaign'));
    return { dispose: () => undefined };
  }
  root.classList.add('u2-campaign');
  // R55 W-C2[MEDIUM]: 他画面同型の省モーション連動クラス。
  root.classList.toggle('u2c-reduce', host.reducedMotion());
  const mission = missionById(progress.missionId);
  const won = result.won;
  const stars = progress.stars;

  const unlockNote = progress.chapterUnlocked
    ? `<p class="u2c-note unlock">新章解放: ${esc(CAMPAIGN.find((c) => c.id === progress.chapterUnlocked)?.title ?? '')}</p>`
    : '';
  // R55 W-C3[MEDIUM-13]: 「+800 XP」の焼き込みはxpMul倍(通常500倍)後の実額と食い違う
  // 架空値だった。xpBreakdown内の実エントリから実額を引く(無ければ表示しない)。
  const firstClearBonus = progress.xpBreakdown.find((e) => e.label === '初制圧ボーナス')?.xp;
  const firstNote =
    progress.firstClear && firstClearBonus != null
      ? `<p class="u2c-note first">初制圧ボーナス +${firstClearBonus.toLocaleString('en-US')} XP</p>`
      : '';
  // R55 W-C6[17]: 挑戦達成/未達を問わず金(#f5d06b)で塗っていたのは
  // 鉄則(金=EXOTIC/経済のみ)違反。達成/未達をクラスで出し分け、CSS側で
  // 達成=熾火橙・未達=無彩色に分離する。
  const challengeNote =
    won && mission?.challenge
      ? `<p class="u2c-note challenge ${progress.challengeMet ? 'met' : 'unmet'}">${progress.challengeMet ? '挑戦達成！' : '挑戦未達'}\u3000${esc(mission.challenge.label)}</p>`
      : '';
  const nextId = mission && won ? nextMissionId(mission.id) : null;
  const nextUnlocked = nextId ? isMissionUnlocked(host.profile, nextId) : false;

  const statCards = `
    <div class="u2c-statcards">
      <div class="u2c-statcard${won ? ' ember' : ''}">
        <span class="label">記録</span>
        <span class="value">${progress.missionBest ? `${Math.floor(progress.missionBest.bestTimeS)}s` : '—'}</span>
        <span class="sub">BEST TIME · 規定 ${mission ? fmtPar(mission.parTimeS) : '—'}</span>
      </div>
      <div class="u2c-statcard">
        <span class="label">命中率</span>
        <span class="value">${(result.accuracy * 100).toFixed(1)}<span style="font-size:16px">%</span></span>
        <span class="sub">ACCURACY</span>
      </div>
      <div class="u2c-statcard">
        <span class="label">頭部命中</span>
        <span class="value">${result.headshots}</span>
        <span class="sub">HEADSHOTS</span>
      </div>
    </div>`;

  // R56 W3: フルードステージ(menu2.tsのFLUID_SCREENSに'mission-result'を登録済み=常時
  // フルード)向けのアンカーグループ化。旧u2c-band(左右flex行)は分割し、左キッカーは
  // .u2c-mr-leftと同じ左上群、右メタは.u2c-mr-railと同じ右上群へ合流する(mountBriefing
  // と共用の.u2c-group-tl/-tr/-brクラス。campaign.css参照)。.u2c-band-ruleは両端アンカー
  // が要るため、群の外(stage直下)のまま.u2-stage--fluid guardでcalc()変換する。
  root.innerHTML = `
    ${backdropHtml()}
    <div class="u2c-group-tl">
      <div class="u2c-band-left"><span class="u2c-dash"></span><span class="u2c-band-kicker">戦役詳報\u3000MISSION REPORT</span></div>
      <div class="u2c-mr-left">
      <span class="u2c-ritual${won ? '' : ' lost'}">${won ? '作戦完遂' : '作戦失敗'}</span>
      <p class="u2c-mr-mission"><b>${esc(mission?.title ?? 'ミッション')}</b>${esc(mission?.subtitle ?? '')}</p>
      ${won ? starsHtml(stars, true) : ''}
      ${unlockNote}${firstNote}${challengeNote}
      ${debriefHtml(mission?.radio, won)}
      ${statCards}
      <div class="u2c-mr-actions">
        ${nextId && nextUnlocked ? '<button type="button" class="u2c-cta" data-id="next-mission" data-autofocus>次のミッション<span class="u2c-spur"></span><span class="u2c-shine"></span></button>' : ''}
        <button type="button" class="u2c-quiet" data-id="retry-mission">もう一度</button>
        <button type="button" class="u2c-quiet" data-id="to-campaign"${nextId && nextUnlocked ? '' : ' data-autofocus'}>戦役へ戻る</button>
      </div>
    </div>
    </div>
    <div class="u2c-group-tr">
      <span class="u2c-band-meta">${mission ? `${missionCode(mission)} · ${esc(mission.title)} · 規定 ${fmtPar(mission.parTimeS)}` : 'MISSION'}</span>
      <div class="u2c-mr-rail">${progressCardHtml(host, progress)}</div>
    </div>
    <div class="u2c-band-rule"></div>
    ${hintbarHtml(won ? `評価 ★${stars}/3` : '再挑戦で雪辱を', '戦役へ')}
  `;

  const xptotal = root.querySelector<HTMLElement>('[data-id="xptotal"]');
  if (xptotal) countUp(host, xptotal, progress.xpTotal);

  const ac = new AbortController();
  guardEarlyActivation(root, ac.signal);

  if (nextId && nextUnlocked) {
    root
      .querySelector<HTMLButtonElement>('[data-id="next-mission"]')
      ?.addEventListener('click', () =>
        // ブリーフィングを経由しない直行導線でも、選択中のミッション難易度を引き継ぐ(旧実装と同一)
        host.callbacks.onStartMission(nextId, undefined, host.loadout.missionDifficulty),
      );
  }
  root
    .querySelector<HTMLButtonElement>('[data-id="retry-mission"]')
    ?.addEventListener('click', () => host.callbacks.onRestart());
  const quitToCampaign = (): void => {
    // onQuit経由でmatch破棄+音の後始末(quiesce)を必ず通す(旧実装の教訓)
    host.callbacks.onQuit();
    host.open('campaign');
  };
  root
    .querySelector<HTMLButtonElement>('[data-id="to-campaign"]')
    ?.addEventListener('click', quitToCampaign);
  root
    .querySelector<HTMLButtonElement>('[data-id="back-to-hub"]')
    ?.addEventListener('click', quitToCampaign);
  root
    .querySelector<HTMLButtonElement>(
      `[data-id="${nextId && nextUnlocked ? 'next-mission' : 'to-campaign'}"]`,
    )
    ?.focus({ preventScroll: true });

  return {
    dispose: () => {
      ac.abort();
      root.classList.remove('u2-campaign', 'u2c-reduce');
      root.innerHTML = '';
    },
  };
};
