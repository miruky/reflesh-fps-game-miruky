// 出撃の選択。モードを選ぶとステージへ進む。背景は選んでいるステージの写真
import '../deploy.css';
import { resolveGraphicsTier, type GraphicsQuality } from '../../core/settings';
import { MODE_DEFS, MODE_IDS } from '../../game/modes';
import { scoreRecordKey } from '../../game/progression';
import type { StageDef } from '../../game/stage';
import { stagesForMode } from '../../game/stages';
import { esc, icon, mark, onPick, stagePhoto, stageThumb, type IconName } from '../kit';
import type { GameMode, ScreenMount } from '../types';
import { mountDeployBar } from './deploy-bar';
import { stageStrip } from './stage-strip';

// WebGL2 が無いと main.ts が画質を low に落とすので、同じ条件で敵の数を出す
const HAS_WEBGL2: boolean = (() => {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
})();

/** match.ts の湧き数と同じ丸め(超鬼畜は1.5倍、画質ごとに頭打ち) */
export function effectiveBotCount(botCount: number, hellMode: boolean, tier: GraphicsQuality): number {
  const cap = tier === 'high' ? Infinity : tier === 'medium' ? 28 : 16;
  return Math.min(cap, hellMode ? Math.ceil(botCount * 1.5) : botCount);
}

export function stageMetaLine(
  stage: Pick<StageDef, 'size' | 'botCount'>,
  mode: GameMode,
  hellMode: boolean,
  tier: GraphicsQuality,
): string {
  const area = `${stage.size}m四方`;
  // ゾンビと訓練場の敵の数は、ステージの値では決まらない
  if (mode === 'zombie' || mode === 'training') return area;
  return `${area}\u3000BOT 最大${effectiveBotCount(stage.botCount, hellMode, tier)}体`;
}

export function scoreBestLabel(records: Readonly<Record<string, number>>, stageId: string): string {
  const best = records[scoreRecordKey(stageId)];
  return best ? `自己ベスト ${best}キル` : '記録なし';
}

/** モードの札に使う写真と、ひと目で分かる決まり */
const MODE_CARD: Partial<Record<GameMode, { photo: string; rule: string }>> = {
  ffa: { photo: 'souko', rule: `個人戦\u3000${MODE_DEFS.ffa.scoreTarget}キル先取` },
  tdm: { photo: 'kouwan', rule: `チーム戦\u3000${MODE_DEFS.tdm.scoreTarget}キル先取` },
  dom: { photo: 'takadai', rule: `チーム戦\u3000${MODE_DEFS.dom.scoreTarget}点先取` },
  hardpoint: { photo: 'koushou', rule: `チーム戦\u3000${MODE_DEFS.hardpoint.scoreTarget}点先取` },
  killconfirm: { photo: 'yoichi', rule: `チーム戦\u3000${MODE_DEFS.killconfirm.scoreTarget}点先取` },
  snd: { photo: 'haieki', rule: `チーム戦\u3000${MODE_DEFS.snd.scoreTarget}本先取` },
  gungame: { photo: 'okujou', rule: '個人戦\u3000武器26種' },
  score: { photo: 'kyokoku', rule: 'ひとり\u3000時間制限' },
  zombie: { photo: 'z01', rule: 'ひとり\u3000ラウンド制' },
  training: { photo: 'renshujo', rule: 'ひとり\u3000無制限' },
};

/** ロビーと出撃の画面で最初に並ぶ小さい絵。開いてから取りに行くと、札が黒いまま見える */
export function warmCards(stageId: string): void {
  const now = new Image();
  now.fetchPriority = 'high';
  now.src = stageThumb(stageId);
  for (const card of Object.values(MODE_CARD)) new Image().src = stageThumb(card.photo);
}

type Step = 'mode' | 'stage';

export const mountDeploy: ScreenMount = (host, root, opts) => {
  const ac = new AbortController();
  const sel = host.loadout;
  let step: Step = opts?.section === 'stages' ? 'stage' : 'mode';

  root.innerHTML =
    '<div class="m-safe m-deploy"><nav class="m-steps">' +
    '<button type="button" class="m-step" data-section="mode">モード</button>' +
    '<button type="button" class="m-step" data-section="stage">ステージ</button></nav>' +
    '<div class="m-deploybody" data-id="panel-body"></div></div>';
  const safe = root.querySelector<HTMLElement>('.m-safe')!;
  const body = root.querySelector<HTMLElement>('.m-deploybody')!;

  const stages = (): readonly StageDef[] => stagesForMode(sel.mode);
  const current = (): StageDef => stages().find((s) => s.id === sel.stageId) ?? stages()[0]!;
  const photo = (): void => host.setPhoto(stagePhoto(sel.stageId), stageThumb(sel.stageId));

  const setMode = (id: GameMode): void => {
    sel.mode = id;
    // モードで選べるステージが変わる
    sel.stageId = current().id;
    host.saveLoadout();
    photo();
  };

  const renderModes = (): void => {
    body.innerHTML =
      '<div class="m-modes">' +
      MODE_IDS.map((id) => {
        const card = MODE_CARD[id];
        return (
          `<button type="button" class="m-card m-mode" data-mode="${id}"><img src="${stageThumb(card?.photo ?? 'kunren')}" alt="">` +
          `<span class="m-mode-mark">${icon(id as IconName)}</span>` +
          `<span class="m-card-foot"><span class="m-mode-name">${esc(MODE_DEFS[id].name)}</span><span class="m-mode-rule">${esc(card?.rule ?? '')}</span></span></button>`
        );
      }).join('') +
      '</div><p class="m-modenote" aria-live="polite"></p>';
    const note = body.querySelector<HTMLElement>('.m-modenote')!;
    const describe = (id: string): void => {
      note.textContent = MODE_DEFS[id as GameMode]?.desc ?? '';
    };
    mark(body, 'mode', sel.mode);
    body.querySelector('.selected')?.setAttribute('data-autofocus', '');
    describe(sel.mode);
    const grid = body.querySelector<HTMLElement>('.m-modes')!;
    const over = (ev: Event): void => {
      const id = (ev.target as Element).closest<HTMLElement>('[data-mode]')?.dataset.mode;
      if (id) describe(id);
    };
    grid.addEventListener('pointerover', over);
    grid.addEventListener('focusin', over);
    grid.addEventListener('pointerleave', () => describe(sel.mode));
  };

  const meta = (): string => {
    const line = stageMetaLine(current(), sel.mode, sel.hellMode ?? false, resolveGraphicsTier(host.settings.graphicsQuality, HAS_WEBGL2));
    return sel.mode === 'score' ? `${line}\u3000${scoreBestLabel(host.profile.scoreRecords, sel.stageId)}` : line;
  };
  const refreshStage = (): void => {
    const s = current();
    const name = body.querySelector<HTMLElement>('.m-stagename');
    if (!name) return;
    name.textContent = s.name;
    body.querySelector<HTMLElement>('.m-stagesub')!.textContent = s.subtitle;
    body.querySelector<HTMLElement>('.m-stagemeta')!.textContent = meta();
  };
  const renderStages = (): void => {
    body.innerHTML =
      `<div class="m-stagehead"><span class="m-stagemode">${icon(sel.mode as IconName)}${esc(MODE_DEFS[sel.mode].name)}</span>` +
      '<h1 class="m-stagename"></h1><p class="m-stagesub"></p><p class="m-stagemeta"></p></div>';
    refreshStage();
    stageStrip(
      body,
      stages(),
      () => sel.stageId,
      (s) => (sel.mode === 'score' && host.profile.scoreRecords[scoreRecordKey(s.id)] ? `${host.profile.scoreRecords[scoreRecordKey(s.id)]}` : ''),
      (s) => {
        sel.stageId = s.id;
        host.saveLoadout();
        photo();
        refreshStage();
      },
      ac.signal,
    );
  };

  const render = (focus: boolean): void => {
    mark(safe, 'section', step);
    safe.dataset.step = step;
    if (step === 'mode') renderModes();
    else renderStages();
    if (focus) body.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  };

  sel.stageId = current().id;
  photo();
  mountDeployBar(host, safe, ac.signal, refreshStage);
  onPick(
    safe,
    'section',
    (s) => {
      // ゾンビのステージは、開始ラウンドなどと一緒に専用の画面で選ぶ
      if (s === 'stage' && sel.mode === 'zombie') {
        host.open('zombie');
        return;
      }
      step = s as Step;
      render(true);
    },
    ac.signal,
  );
  onPick(
    body,
    'mode',
    (id) => {
      if (id === 'zombie') {
        host.open('zombie');
        return;
      }
      setMode(id as GameMode);
      step = 'stage';
      render(true);
    },
    ac.signal,
  );
  render(false);

  return {
    dispose: () => ac.abort(),
    onBack() {
      if (step !== 'stage') return false;
      step = 'mode';
      render(true);
      return true;
    },
  };
};
