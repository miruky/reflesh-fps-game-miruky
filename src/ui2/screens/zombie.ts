// ゾンビの出撃。開始ラウンド、お守り、輪廻
import '../deploy.css';
import { saveProfile } from '../../core/profile';
import { CHARM_IDS, type CharmId } from '../../game/progression';
import { stagesForMode } from '../../game/stages';
import { zombieTotal } from '../../game/zombie';
import { CHARMS } from '../../game/zombie-economy';
import { esc, icon, stagePhoto, stageThumb } from '../kit';
import type { ScreenMount } from '../types';
import { mountDeployBar } from './deploy-bar';
import { stageStrip } from './stage-strip';

export const ROUND_PRESETS = [1, 10, 25, 50, 100, 200, 300, 500, 999] as const;

/** お守りの札の絵。守り札の輪郭に、効き目を表す印を1つ */
const CHARM_ART: Readonly<Record<CharmId, string>> = {
  startpt: '<path d="M32 30v20M22 40h20"/>',
  revive: '<path d="M32 52S18 43 18 34a7 7 0 0 1 14-2 7 7 0 0 1 14 2c0 9-14 18-14 18z"/>',
  bossdmg: '<path d="M22 50 42 30M42 50 22 30M40 28h4v4M24 28h-4v4"/>',
  perkcarry: '<path d="M26 28h12v8l6 14H20l6-14zM26 28h-2M38 28h2"/>',
};
const charmArt = (id: CharmId): string =>
  `<svg class="m-charm-art" viewBox="0 0 64 72" aria-hidden="true"><path class="m-charm-card" d="M16 14 32 6l16 8v52H16z"/><path d="M32 6V1M26 14h12"/>${CHARM_ART[id]}</svg>`;

export const mountZombie: ScreenMount = (host, root) => {
  const ac = new AbortController();
  const { signal } = ac;
  const { loadout: sel, profile } = host;
  const stages = stagesForMode('zombie');
  sel.mode = 'zombie';
  if (!stages.some((s) => s.id === sel.stageId)) sel.stageId = stages[0]?.id ?? sel.stageId;
  host.saveLoadout();
  // 別のタブの記録を取り込むと中身ごと入れ替わるので、使うたびに引く
  const charms = (): NonNullable<typeof profile.charms> => (profile.charms ??= { unlocked: [], equipped: null });

  root.innerHTML =
    '<div class="m-safe m-zombie"><div class="m-stagehead"><h1 class="m-stagename"></h1>' +
    `<p class="m-stagesub"></p><p class="m-stagemeta">最高到達 <b>${profile.bestZombieRound ?? 0}</b></p></div>` +
    '<div class="m-round"><span class="m-round-label">開始ラウンド</span><div class="m-round-row">' +
    `<button type="button" data-id="zr-dec" aria-label="開始ラウンドを下げる">${icon('left')}</button>` +
    `<output class="m-round-num" aria-live="polite"></output>` +
    `<button type="button" data-id="zr-inc" aria-label="開始ラウンドを上げる">${icon('right')}</button></div>` +
    `<div class="m-round-set">${ROUND_PRESETS.map((r) => `<button type="button" data-zr="${r}">${r}</button>`).join('')}</div>` +
    '<p class="m-round-note"></p></div>' +
    '<div class="m-charms"><div class="m-charm-row"></div><p class="m-charm-note" aria-live="polite"></p>' +
    '<button type="button" class="m-btn m-rogue" role="switch" data-id="rogueRun">' +
    `${icon('wheel')}輪廻</button><p class="m-rogue-note">拳銃だけでラウンド1から。供物を選んで強くなる</p></div></div>`;
  const safe = root.querySelector<HTMLElement>('.m-safe')!;
  const q = <T extends HTMLElement>(css: string): T => root.querySelector<T>(css)!;

  const place = (): void => {
    const s = stages.find((x) => x.id === sel.stageId)!;
    q('.m-stagename').textContent = s.name;
    q('.m-stagesub').textContent = s.subtitle;
    host.setPhoto(stagePhoto(s.id), stageThumb(s.id));
  };

  const renderRound = (): void => {
    const locked = sel.rogueRun === true;
    const r = locked ? 1 : (sel.zombieStartRound ?? 1);
    q('.m-round-num').textContent = String(r);
    q('.m-round-note').textContent = `ゾンビ ${zombieTotal(r)}体`;
    q('.m-round').classList.toggle('locked', locked);
    q<HTMLButtonElement>('[data-id="zr-dec"]').disabled = locked || r <= 1;
    q<HTMLButtonElement>('[data-id="zr-inc"]').disabled = locked || r >= 999;
    root.querySelectorAll<HTMLButtonElement>('[data-zr]').forEach((b) => {
      b.disabled = locked;
      const on = Number(b.dataset.zr) === r;
      b.classList.toggle('selected', on);
      b.setAttribute('aria-pressed', String(on));
    });
  };
  const setRound = (r: number): void => {
    sel.zombieStartRound = Math.max(1, Math.min(999, r));
    host.saveLoadout();
    const focused = document.activeElement;
    renderRound();
    // 端まで来て押せなくなったら、反対の矢印へ移す
    if (focused instanceof HTMLButtonElement && focused.disabled) {
      q<HTMLButtonElement>(`[data-id="${focused.dataset.id === 'zr-dec' ? 'zr-inc' : 'zr-dec'}"]`).focus();
    }
  };
  // 押し続けると速く進む
  let hold = 0;
  const release = (): void => window.clearTimeout(hold);
  for (const [id, step] of [['zr-dec', -1], ['zr-inc', 1]] as const) {
    const b = q(`[data-id="${id}"]`);
    b.addEventListener('click', (ev) => {
      // 押し続けた後に届くクリックは数えない
      if (b.dataset.held) delete b.dataset.held;
      else setRound((sel.zombieStartRound ?? 1) + step * (ev.shiftKey ? 10 : 1));
    }, { signal });
    b.addEventListener('pointerdown', () => {
      let n = 0;
      const tick = (): void => {
        b.dataset.held = '1';
        n += 1;
        setRound((sel.zombieStartRound ?? 1) + step * (n > 30 ? 10 : 1));
        hold = window.setTimeout(tick, n > 8 ? 45 : 110);
      };
      hold = window.setTimeout(tick, 380);
    }, { signal });
  }
  window.addEventListener('pointerup', release, { signal });
  window.addEventListener('pointercancel', release, { signal });

  const charmNote = (id: CharmId | null): void => {
    const def = id ? CHARMS[id] : null;
    const open = id !== null && charms().unlocked.includes(id);
    q('.m-charm-note').innerHTML = def
      ? `<b>${esc(def.name)}</b>${open ? esc(def.description) : `解放条件\u3000${esc(def.unlockCondition)}`}`
      : '<b>お守りなし</b>';
  };
  const renderCharms = (): void => {
    const locked = sel.rogueRun === true;
    const row = q('.m-charm-row');
    row.innerHTML =
      `<button type="button" class="m-charm" data-charm="" aria-label="お守りなし"><span class="m-charm-none"></span></button>` +
      CHARM_IDS.map((id) => {
        const open = charms().unlocked.includes(id);
        // 未解放でも条件を読めるよう、押せないだけで選べるままにする
        return `<button type="button" class="m-charm${open ? '' : ' locked'}" data-charm="${id}"${open ? '' : ' aria-disabled="true"'} aria-label="${esc(CHARMS[id].name)}">${charmArt(id)}${open ? '' : icon('lock')}</button>`;
      }).join('');
    row.querySelectorAll<HTMLButtonElement>('.m-charm').forEach((b) => {
      const on = b.dataset.charm === (charms().equipped ?? '');
      b.classList.toggle('selected', on && !locked);
      b.setAttribute('aria-pressed', String(on && !locked));
      b.disabled = locked;
    });
    charmNote(locked ? null : charms().equipped);
  };
  const row = q('.m-charm-row');
  row.addEventListener('click', (ev) => {
    const b = (ev.target as Element).closest<HTMLElement>('.m-charm');
    if (!b) return;
    const id = (b.dataset.charm || null) as CharmId | null;
    charmNote(id);
    if (id !== null && !charms().unlocked.includes(id)) return;
    charms().equipped = id;
    saveProfile(profile);
    renderCharms();
    row.querySelector<HTMLElement>('.selected')?.focus({ preventScroll: true });
  }, { signal });
  const peek = (ev: Event): void => {
    const b = (ev.target as Element).closest<HTMLElement>('.m-charm');
    if (b) charmNote((b.dataset.charm || null) as CharmId | null);
  };
  row.addEventListener('pointerover', peek, { signal });
  row.addEventListener('focusin', peek, { signal });
  row.addEventListener('pointerleave', () => charmNote(charms().equipped), { signal });

  const renderRogue = (): void => q('.m-rogue').setAttribute('aria-checked', String(sel.rogueRun === true));
  place();
  stageStrip(safe, stages, () => sel.stageId, () => '', (s) => {
    sel.stageId = s.id;
    host.saveLoadout();
    place();
  }, signal);
  const deployBar = mountDeployBar(host, safe, signal, () => {});
  q('.m-rogue').addEventListener('click', () => {
    sel.rogueRun = !sel.rogueRun;
    host.saveLoadout();
    renderRogue();
    renderRound();
    renderCharms();
    deployBar.refresh();
  }, { signal });
  q('.m-round-set').addEventListener('click', (ev) => {
    const r = (ev.target as Element).closest<HTMLElement>('[data-zr]')?.dataset.zr;
    if (r) setRound(Number(r));
  }, { signal });
  renderRogue();
  renderRound();
  renderCharms();
  return {
    dispose() {
      release();
      ac.abort();
    },
  };
};
