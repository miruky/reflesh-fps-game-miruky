// メニュー全体の入れ物。背景(3Dの格納庫か写真)、上のタブ、下の戻るを持ち、中身だけを画面ごとに差し替える。
import './menu.css';
import type { SoundKit } from '../core/audio';
import type { Input, UiNav } from '../core/input';
import type { Settings } from '../core/settings';
import { noteStored, writeChanges } from '../core/storage';
import { ATTACHMENT_DEFS } from '../game/attachments';
import type { MissionDef } from '../game/campaign';
import { GRENADE_KINDS } from '../game/grenades';
import type { MatchResult } from '../game/match-types';
import { MODE_IDS } from '../game/modes';
import { levelFromXp, rankNameFor, type CampaignProgress, type MatchProgress, type Profile } from '../game/progression';
import { STAGES } from '../game/stages';
import { WEAPON_DEFS } from '../game/weapons';
import type { LobbyView } from '../render/lobby/lobby-views';
import { prewarmEmperorAtlas } from '../render/emperor/atlas';
import { prewarmFxAtlas } from '../render/fx/atlas';
import { prewarmHandGeometry } from '../render/hands/hand-mesh';
import { readLastZombiePerk, resolveCarriedPerk, type MenuCallbacks, type MenuSelection } from '../ui/menu-contracts';
import type { SpaceBg } from '../ui/menu-bg';
import { nextInDirection, type Direction } from './focus-move';
import { bar, esc, icon } from './kit';
import { mountArmory } from './screens/armory';
import { mountBriefing, mountCampaign, mountMissionResult } from './screens/campaign';
import { mountCareer } from './screens/career';
import { mountDeploy } from './screens/deploy';
import { mountHub } from './screens/hub';
import { mountPause } from './screens/options';
import { mountResult } from './screens/result';
import { mountOptions } from './screens/settings';
import { mountTitle } from './screens/title';
import { mountZombie } from './screens/zombie';
import type { MenuApi, MenuScene, Screen2Handle, Screen2Id, ScreenMount, ScreenOpenOpts, Ui2Host } from './types';

const LOADOUT_KEY = 'hibana.loadout.v1'; // 旧UIと同じ場所
/** モードごとに選べるステージが、銃ごとに付く装着品が決まっている */
const LOADOUT_GROUPS = [['mode', 'stageId'], ['primaryId', 'attachments']] as const;

interface ScreenSpec {
  readonly mount: ScreenMount;
  /** 後ろの3Dの構図。none は写真か試合の絵が覆う */
  readonly view: LobbyView;
  /** 上のタブのどれに当たるか。無い画面ではタブを出さない */
  readonly tab?: string;
  /** 下の戻るボタンの data-id。無い画面では出さない */
  readonly back?: string;
  /** 止めた試合の絵の上に載る画面。背景を透かす */
  readonly match?: true;
}

const SCREENS: Record<Screen2Id, ScreenSpec> = {
  title: { mount: mountTitle, view: 'title' },
  hub: { mount: mountHub, view: 'hub', tab: 'home' },
  deploy: { mount: mountDeploy, view: 'none', tab: 'versus', back: 'back-to-hub' },
  armory: { mount: mountArmory, view: 'armory', tab: 'armory', back: 'back-to-hub' },
  campaign: { mount: mountCampaign, view: 'none', tab: 'campaign', back: 'back-to-hub' },
  zombie: { mount: mountZombie, view: 'none', tab: 'zombie', back: 'back-to-hub' },
  career: { mount: mountCareer, view: 'career', tab: 'career', back: 'back-to-hub' },
  options: { mount: mountOptions, view: 'options', tab: 'options', back: 'back-to-hub' },
  briefing: { mount: mountBriefing, view: 'none', back: 'brief-back' },
  'mission-result': { mount: mountMissionResult, view: 'none' },
  pause: { mount: mountPause, view: 'none', match: true },
  result: { mount: mountResult, view: 'none' },
};

const TABS: readonly { readonly id: string; readonly label: string; readonly screen: Screen2Id }[] = [
  { id: 'home', label: '出撃', screen: 'hub' },
  { id: 'armory', label: '装備', screen: 'armory' },
  { id: 'versus', label: '対戦', screen: 'deploy' },
  { id: 'campaign', label: 'キャンペーン', screen: 'campaign' },
  { id: 'zombie', label: 'ゾンビ', screen: 'zombie' },
  { id: 'career', label: '戦績', screen: 'career' },
];

/** 押すと前へ戻る物。音を分けるために使う */
const BACK_IDS: ReadonlySet<string> = new Set(['back-to-hub', 'brief-back', 'to-campaign', 'resume', 'menu', 'quit']);
/** 押すと戦いが始まる物 */
const LAUNCH_IDS: ReadonlySet<string> = new Set(['start', 'hub-start', 'armory-start', 'deploy-mission', 'next-mission', 'retry-mission']);

const PRESSABLE = 'button,select,input,[role="button"]';
const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), select, input:not([type="hidden"]), [tabindex]:not([tabindex="-1"])';

// 文字を打つ欄では Esc も矢印も奪わない
const TEXT_ENTRY_INPUT_TYPES: ReadonlySet<string> = new Set([
  'text', 'search', 'number', 'email', 'password', 'tel', 'url', 'date', 'time', 'datetime-local', 'month', 'week',
]);

function defaultSelection(): MenuSelection {
  return {
    stageId: STAGES[0]?.id ?? 'kunren',
    mode: 'ffa',
    primaryId: 'kaede-ar',
    attachments: [],
    grenade: 'frag',
    difficulty: 'normal',
    secondaryId: 'suzume',
    hellMode: false,
    allGiantMode: false,
    rogueRun: false,
    missionDifficulty: 'normal',
  };
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : 0);

export class Menu2 implements MenuApi {
  private readonly frame: HTMLElement;
  private readonly back: HTMLElement;
  private readonly top: HTMLElement;
  private readonly foot: HTMLElement;
  private stage: HTMLElement;
  private active: { id: Screen2Id; handle: Screen2Handle } | null = null;
  private titleDismissed = false;
  private readonly selection: MenuSelection = defaultSelection();
  private briefing: { stageId: string; mode: string } | null = null;
  private photoSrc: string | null = null;
  private readonly host: Ui2Host;

  // ── 音と押し心地 ──
  private lastPointerT = -1e9;
  private lastHoverT = -1e9;
  private quietUntil = 0;
  private audioOn = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly settings: Settings,
    private readonly profile: Profile,
    private readonly callbacks: MenuCallbacks,
    private readonly input: Input,
    private readonly sounds?: SoundKit,
    private readonly scene?: MenuScene,
  ) {
    this.root.innerHTML = '';
    this.frame = document.createElement('div');
    this.frame.className = 'm-frame';
    this.frame.innerHTML =
      '<div class="m-back" aria-hidden="true"><div class="m-poster"></div><div class="m-photos"></div><div class="m-shade"></div></div>' +
      '<header class="m-top"></header><footer class="m-foot"></footer>';
    this.back = this.frame.querySelector<HTMLElement>('.m-back')!;
    this.top = this.frame.querySelector<HTMLElement>('.m-top')!;
    this.foot = this.frame.querySelector<HTMLElement>('.m-foot')!;
    this.stage = this.newStage();
    this.root.appendChild(this.frame);

    window.addEventListener('resize', () => this.applyScale());
    window.addEventListener('keydown', (ev) => this.onKey(ev));
    this.frame.addEventListener('pointerdown', () => this.onPointerDown(), true);
    this.frame.addEventListener('pointerover', (ev) => this.onHover(ev));
    this.frame.addEventListener('pointermove', (ev) => this.onPointerMove(ev), { passive: true });
    this.frame.addEventListener('click', (ev) => this.onClick(ev), true);
    this.frame.addEventListener('focusin', () => this.onFocusIn());
    this.top.addEventListener('click', (ev) => this.onTabClick(ev));
    this.foot.addEventListener('click', (ev) => {
      if ((ev.target as Element).closest('[data-id]')) this.leave();
    });
    this.applyScale();
    this.loadLoadout();

    this.host = {
      settings: this.settings,
      profile: this.profile,
      callbacks: this.callbacks,
      input: this.input,
      scene: this.scene ?? null,
      reducedMotion: () => this.reducedMotion(),
      open: (id, opts) => this.open(id, opts),
      back: () => this.open('hub'),
      setPhoto: (src, thumb) => this.setPhoto(src, thumb),
      loadout: this.selection,
      saveLoadout: () => this.saveLoadout(),
      deploy: () => this.deploy(),
    };
    if (this.scene) {
      this.scene.onShown = (shown) => this.frame.classList.toggle('m-live', shown);
    }
    this.showMain();
    this.prewarmAudio();
  }

  private reducedMotion(): boolean {
    return (
      this.settings.reduceMotion ||
      (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
    );
  }

  // タイトルを描いた後の空き時間に音の出力先を開く。最初のクリックで開くと数百ミリ秒止まる
  private prewarmAudio(): void {
    const open = (): void => this.sounds?.prewarm();
    requestAnimationFrame(() => {
      if (typeof requestIdleCallback === 'function') requestIdleCallback(open, { timeout: 1000 });
      else window.setTimeout(open, 0);
    });
  }

  // ── main.ts から呼ばれる所 ──
  showMain(): void {
    // 試合から戻った直後は格納庫をまだ読み直していない。描けるまで下敷きの絵を出す
    this.frame.classList.toggle('m-live', this.scene?.shown === true);
    this.open(this.titleDismissed ? 'hub' : 'title');
  }

  showPause(): void {
    this.open('pause');
  }

  showResult(result: MatchResult, progress: MatchProgress, seen?: 'verdict' | 'top'): void {
    this.open('result', { result, progress, ...(seen && { seen }) });
  }

  showMissionResult(result: MatchResult, progress: CampaignProgress, seen?: 'verdict' | 'top'): void {
    this.open('mission-result', { result, campaignProgress: progress, ...(seen && { seen }) });
  }

  showBriefing(mission: MissionDef): void {
    this.open('briefing', { mission });
  }

  hide(): void {
    this.disposeActive();
    this.sounds?.menuBgmStop();
    this.setPhoto(null);
    this.root.hidden = true;
  }

  /** 次の出撃で使いそうなステージ(先読み用)。作戦の説明を開いている間はその作戦のステージ */
  peekIntent(): { stageId: string; mode: string; weapons: readonly string[]; attachments: readonly string[] } {
    const { stageId, mode, primaryId, secondaryId, attachments } = this.selection;
    const at = this.briefing ?? { stageId, mode };
    return { stageId: at.stageId, mode: at.mode, weapons: [primaryId, secondaryId], attachments };
  }

  // 手の形と、火花や黒帝の絵は、計算に合わせて0.4秒ほどかかる。初回の出撃で止めないよう先に作る
  prewarm(budgetMs: number): boolean {
    return prewarmHandGeometry(budgetMs) && prewarmFxAtlas(budgetMs) && prewarmEmperorAtlas(budgetMs);
  }

  attachBg(bg: SpaceBg): void {
    bg.stop();
  }

  handleGamepad(nav: UiNav): void {
    if (this.root.hidden || this.loading()) return;
    const moved = nav.up || nav.down || nav.left || nav.right;
    if (moved || nav.confirm || nav.back || nav.tabPrev || nav.tabNext) this.setDevice('pad');
    if (this.active?.handle.onGamepad?.(nav)) return;
    if (nav.tabPrev || nav.tabNext) {
      this.stepTab(nav.tabNext ? 1 : -1);
      return;
    }
    if (nav.back) {
      this.backAction();
      return;
    }
    const list = this.focusables();
    const cur = list.find((el) => el === document.activeElement);
    if (!cur) {
      if (moved || nav.confirm) this.focusOn(this.firstFocus(list));
      return;
    }
    if ((nav.left || nav.right) && this.nudge(cur, nav.right)) return;
    if (moved) this.moveFocus(nav.up ? 'up' : nav.down ? 'down' : nav.left ? 'left' : 'right');
    else if (nav.confirm) cur.click();
  }

  // ── 画面の切り替え ──
  open(id: Screen2Id, opts?: ScreenOpenOpts): void {
    const spec = SCREENS[id];
    const mission = id === 'briefing' ? opts?.mission : undefined;
    this.briefing = mission ? { stageId: mission.stageId, mode: 'story' } : null;
    this.disposeActive();
    this.root.hidden = false;
    this.retire(this.stage);
    this.stage = this.newStage();
    this.stage.dataset.screen = id;
    this.stage.setAttribute('data-id', `scr-${id}`);
    this.frame.dataset.screen = id;
    this.frame.classList.toggle('m-over-match', spec.match === true);
    this.frame.classList.toggle('m-after-scene', opts?.seen !== undefined);
    this.renderTop(spec.tab);
    this.renderFoot(spec.back);
    if (spec.view !== 'none') this.setPhoto(null);
    this.scene?.setView(spec.view);
    const { primaryId, attachments } = this.selection;
    if (spec.view === 'title' || spec.view === 'hub' || spec.view === 'career') {
      this.scene?.setHold({ weaponId: primaryId, attachments: [...attachments] });
    }
    if (id !== 'title') this.titleDismissed = true;
    this.active = { id, handle: spec.mount(this.host, this.stage, opts) };
    this.quietUntil = now() + 250;
    // ポーズは試合の音の上に載るので、メニューの曲は鳴らさない
    if (this.audioOn && id !== 'pause') this.sounds?.menuBgmStart();
    requestAnimationFrame(() => {
      if (this.active?.id !== id) return;
      const declared = this.stage.querySelector<HTMLElement>('[data-autofocus]');
      if (declared && declared.offsetParent !== null) {
        declared.focus({ preventScroll: true });
        declared.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        return;
      }
      const focused = document.activeElement;
      if (focused && focused !== document.body && this.stage.contains(focused)) return;
      this.firstFocus(this.focusables())?.focus({ preventScroll: true });
    });
  }

  private newStage(): HTMLElement {
    const el = document.createElement('div');
    el.className = 'm-stage';
    this.frame.insertBefore(el, this.top);
    return el;
  }

  /** 前の画面を短く消してから外す。消えかけの物は操作にもテストにも見せない */
  private retire(old: HTMLElement): void {
    if (!old.firstChild || this.reducedMotion()) {
      old.remove();
      return;
    }
    old.inert = true;
    old.removeAttribute('data-id');
    old.querySelectorAll('[data-id]').forEach((el) => el.removeAttribute('data-id'));
    old.classList.add('m-leave');
    window.setTimeout(() => old.remove(), 110);
  }

  private disposeActive(): void {
    this.active?.handle.dispose();
    this.active = null;
  }

  private setPhoto(src: string | null, thumb?: string): void {
    if (src === this.photoSrc) return;
    this.photoSrc = src;
    const box = this.back.querySelector<HTMLElement>('.m-photos')!;
    const old = [...box.children] as HTMLElement[];
    const drop = (): void => {
      for (const el of old) {
        el.classList.remove('on');
        window.setTimeout(() => el.remove(), 320);
      }
    };
    if (src === null) {
      drop();
      return;
    }
    const sheet = document.createElement('div');
    sheet.className = 'm-photo';
    // 小さい絵を先に出し、大きい絵が開いたら上に重ねる。どちらも来ないうちは前の写真を残す
    const img = new Image();
    img.decoding = 'async';
    img.alt = '';
    img.src = src;
    sheet.appendChild(img);
    box.appendChild(sheet);
    const show = (): void => {
      if (this.photoSrc !== src || sheet.classList.contains('on')) return;
      sheet.classList.add('on');
      drop();
    };
    img.decode().then(() => {
      img.classList.add('on');
      show();
    }, show);
    if (!thumb) return;
    const small = new Image();
    small.src = thumb;
    small.decode().then(() => {
      sheet.style.backgroundImage = `url("${thumb}")`;
      show();
    }, () => undefined);
  }

  // ── 上のタブと下の戻る ──
  private renderTop(tab: string | undefined): void {
    this.top.hidden = tab === undefined;
    if (tab === undefined) return;
    if (!this.top.firstChild) {
      this.top.innerHTML =
        `<nav class="m-tabs"><span class="m-pad-key">L1</span>${TABS.map(
          (t) => `<button type="button" class="m-tab" data-id="hub-nav-${t.id}" data-tab="${t.id}">${t.label}</button>`,
        ).join('')}<span class="m-pad-key">R1</span></nav>` +
        '<div class="m-me"><button type="button" class="m-rank" data-tab="career" tabindex="-1"></button>' +
        `<button type="button" class="m-gear" data-id="hub-nav-options" data-tab="options" aria-label="設定">${icon('gear')}</button></div>`;
    }
    this.top.querySelectorAll<HTMLElement>('.m-tab, .m-gear').forEach((el) => {
      const on = el.dataset.tab === tab;
      el.classList.toggle('on', on);
      if (on) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    const lv = levelFromXp(this.profile.xp);
    this.top.querySelector<HTMLElement>('.m-rank')!.innerHTML =
      `<span class="m-rank-name">${esc(rankNameFor(lv.level).name)}</span><span class="m-rank-lv">${lv.level}</span>` +
      bar(lv.intoLevel / Math.max(1, lv.intoLevel + lv.toNext));
  }

  private onTabClick(ev: MouseEvent): void {
    const tab = (ev.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab;
    if (!tab) return;
    this.openTab(tab);
  }

  private openTab(tab: string): void {
    const screen = TABS.find((t) => t.id === tab)?.screen ?? (tab === 'options' ? 'options' : undefined);
    if (screen && screen !== this.active?.id) this.open(screen);
  }

  private stepTab(step: number): void {
    if (this.top.hidden || !this.active) return;
    const at = TABS.findIndex((t) => t.id === SCREENS[this.active!.id].tab);
    const next = TABS[at < 0 ? (step > 0 ? 0 : TABS.length - 1) : (at + step + TABS.length) % TABS.length];
    if (!next) return;
    this.sounds?.uiTab();
    this.open(next.screen);
  }

  private renderFoot(back: string | undefined): void {
    this.foot.hidden = back === undefined;
    this.foot.innerHTML = back
      ? `<button type="button" class="m-backbtn" data-id="${back}"><kbd class="m-key">Esc</kbd><span class="m-pad-key">○</span>戻る</button>`
      : '';
  }

  /** 下の戻る。画面の中で1段戻れる時も、ボタンは必ず画面を抜ける */
  private leave(): void {
    if (this.active?.id === 'briefing') this.open('campaign');
    else this.open('hub');
  }

  private backAction(): void {
    if (this.active?.handle.onBack?.()) return;
    // 試合の上に載る画面は、自分の中に戻るボタンを持つ
    for (const id of ['resume', 'back-to-hub', 'brief-back', 'to-campaign', 'menu', 'quit']) {
      const btn = this.frame.querySelector<HTMLElement>(`[data-id="${id}"]`);
      if (btn && btn.offsetParent !== null) {
        btn.click();
        return;
      }
    }
  }

  // ── キーとパッド ──
  /** 出撃の準備中(main が aria-busy を立てる)は、キーやパッドで画面を操作させない */
  private loading(): boolean {
    return this.root.getAttribute('aria-busy') === 'true';
  }

  private onKey(ev: KeyboardEvent): void {
    if (this.root.hidden || this.loading()) return;
    // Esc だけは操作に数えられず、音を出せない。タイトルを抜けたキーは処理済みで届く
    if (ev.key !== 'Escape') this.startAudio();
    if (ev.defaultPrevented) return;
    const t = ev.target;
    const typing = t instanceof HTMLInputElement && TEXT_ENTRY_INPUT_TYPES.has(t.type);
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      this.backAction();
      return;
    }
    const dir = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as const)[ev.key];
    if (dir) {
      this.setDevice('key');
      const cur = document.activeElement;
      // スライダーと選択肢の左右は、値を変える本来の動き
      if (cur instanceof HTMLInputElement && cur.type === 'range' && (dir === 'left' || dir === 'right')) return;
      if (cur instanceof HTMLSelectElement) return;
      ev.preventDefault();
      if (cur instanceof HTMLElement && this.frame.contains(cur)) this.moveFocus(dir);
      else this.focusOn(this.firstFocus(this.focusables()));
      return;
    }
    // key は CapsLock で大文字になるので、キーの場所で見る
    if ((ev.code === 'KeyQ' || ev.code === 'KeyE') && !ev.repeat && this.active && SCREENS[this.active.id].tab) {
      this.stepTab(ev.code === 'KeyE' ? 1 : -1);
    }
  }

  /** 左右で値が変わる部品。変えたら true */
  private nudge(cur: HTMLElement, up: boolean): boolean {
    if (cur instanceof HTMLSelectElement) {
      cur.selectedIndex = Math.max(0, Math.min(cur.options.length - 1, cur.selectedIndex + (up ? 1 : -1)));
      cur.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
    if (cur instanceof HTMLInputElement && cur.type === 'range') {
      const v = Number(cur.value) + (Number(cur.step) || 1) * (up ? 1 : -1);
      cur.value = String(Math.max(Number(cur.min), Math.min(Number(cur.max), v)));
      cur.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    if (cur.classList.contains('m-cycle')) {
      const key = up ? 'ArrowRight' : 'ArrowLeft';
      cur.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      return true;
    }
    return false;
  }

  private focusables(): HTMLElement[] {
    return Array.from(this.frame.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null && !el.closest('[inert]'),
    );
  }

  /** 画面の中身を、上のタブより先に選ぶ */
  private firstFocus(list: readonly HTMLElement[]): HTMLElement | undefined {
    return list.find((el) => this.stage.contains(el)) ?? list[0];
  }

  private moveFocus(dir: Direction): void {
    const cur = document.activeElement;
    if (!(cur instanceof HTMLElement)) return;
    const list = this.focusables().filter((el) => el !== cur);
    const next = list[nextInDirection(cur.getBoundingClientRect(), list.map((el) => el.getBoundingClientRect()), dir)];
    this.focusOn(next);
  }

  private focusOn(el: HTMLElement | undefined): void {
    if (!el) return;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private setDevice(device: 'key' | 'pad'): void {
    if (this.frame.dataset.device !== device) this.frame.dataset.device = device;
  }

  // ── ポインタ ──
  private onPointerDown(): void {
    this.lastPointerT = now();
    this.setDevice('key');
    this.startAudio();
  }

  /** ブラウザは、クリックかキーの操作があるまで音を出させない */
  private startAudio(): void {
    if (this.audioOn || !this.sounds) return;
    this.audioOn = true;
    this.sounds.ensure();
    if (this.active && this.active.id !== 'pause') this.sounds.menuBgmStart();
  }

  private onPointerMove(ev: PointerEvent): void {
    this.scene?.pointer((ev.clientX / window.innerWidth) * 2 - 1, (ev.clientY / window.innerHeight) * 2 - 1);
  }

  private onHover(ev: PointerEvent): void {
    if (ev.pointerType !== 'mouse') return;
    const btn = (ev.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
    if (!btn || btn.contains(ev.relatedTarget as Node | null) || (btn as HTMLButtonElement).disabled) return;
    const t = now();
    if (t - this.lastHoverT < 60 || t < this.quietUntil || !this.audioOn) return;
    this.lastHoverT = t;
    this.sounds?.uiMove();
  }

  private onClick(ev: MouseEvent): void {
    if (!this.sounds) return;
    const btn = (ev.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
    if (!btn || (btn as HTMLButtonElement).disabled) return;
    const id = btn.dataset.id ?? '';
    if (BACK_IDS.has(id)) this.sounds.uiBack();
    else if (LAUNCH_IDS.has(id)) this.sounds.uiLaunch();
    else if (btn.dataset.tab !== undefined || btn.dataset.section !== undefined) this.sounds.uiTab();
    else if (btn.dataset.weapon !== undefined || btn.dataset.camo !== undefined || btn.dataset.attachment !== undefined) {
      this.sounds.uiEquip();
    } else this.sounds.uiSelect();
  }

  private onFocusIn(): void {
    const t = now();
    // 画面を開いた直後の自動の移動と、クリックに伴う移動では鳴らさない
    if (t < this.quietUntil || t - this.lastPointerT < 500) return;
    this.sounds?.uiMove();
  }

  /** --u2s は、試合の上に載る画面(ポーズと結果)が寸法に使う */
  private applyScale(): void {
    const s = Math.min(window.innerWidth / 1920, window.innerHeight / 1080);
    this.frame.style.setProperty('--u2s', String(s));
  }

  // ── 出撃の選択 ──
  private deploy(): void {
    const sel = this.selection;
    this.saveLoadout();
    sel.charm = this.profile.charms?.equipped ?? undefined;
    sel.carriedPerk = resolveCarriedPerk(sel.charm, readLastZombiePerk());
    this.callbacks.onStart({ ...sel });
  }

  private loadLoadout(): void {
    try {
      const raw = localStorage.getItem(LOADOUT_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<MenuSelection>;
      const sel = this.selection;
      if (saved.stageId && STAGES.some((s) => s.id === saved.stageId)) sel.stageId = saved.stageId;
      if (saved.primaryId && WEAPON_DEFS[saved.primaryId]) sel.primaryId = saved.primaryId;
      if (saved.secondaryId && WEAPON_DEFS[saved.secondaryId]) sel.secondaryId = saved.secondaryId;
      if (saved.mode && MODE_IDS.includes(saved.mode)) sel.mode = saved.mode;
      if (saved.grenade && GRENADE_KINDS.includes(saved.grenade)) sel.grenade = saved.grenade;
      const levels = ['easy', 'normal', 'hard', 'oni'];
      if (saved.difficulty && levels.includes(saved.difficulty)) sel.difficulty = saved.difficulty;
      if (saved.missionDifficulty && levels.includes(saved.missionDifficulty)) sel.missionDifficulty = saved.missionDifficulty;
      if (typeof saved.zombieStartRound === 'number') {
        sel.zombieStartRound = Math.max(1, Math.min(999, Math.round(saved.zombieStartRound)));
      }
      if (typeof saved.hellMode === 'boolean') sel.hellMode = saved.hellMode;
      if (typeof saved.allGiantMode === 'boolean') sel.allGiantMode = saved.allGiantMode;
      if (typeof saved.rogueRun === 'boolean') sel.rogueRun = saved.rogueRun;
      const att = (saved.attachments ?? []).filter((id) => ATTACHMENT_DEFS[id]);
      if (att.length > 0) sel.attachments = att;
    } catch {
      // 壊れた保存値は初期値で開く
    } finally {
      noteStored(LOADOUT_KEY, this.selection);
    }
  }

  private saveLoadout(): void {
    writeChanges(LOADOUT_KEY, this.selection, LOADOUT_GROUPS);
  }
}
