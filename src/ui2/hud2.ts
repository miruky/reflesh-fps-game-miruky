// 試合中の画面。Match.snapshot() を読むだけで、試合へは何も返さない。
// 置き場所は hud2.css の欄(h-tl / h-tc / h-tr / h-bl / h-br / h-bc)が持つ。同じ所に出る物は hud/lanes.ts が順番に出す。
// 毎コマ呼ばれるので、変わった値だけを書く(hud/cells.ts)。動きは transform と opacity に限る。
import './hud2.css';
import type { Settings } from '../core/settings';
import { teamPalette } from '../game/teamcolors';
import type { MatchSnapshot } from '../game/match-types';
import { actionPrompt } from '../ui/hud-view';
import { emperorThemeAttr, RADIO_SPEAKER_NAMES, splitDamageNumbersForFrame, type EmperorState } from '../ui/hud-model';
import { Arms, ARMS_MARKUP, Vitals, VITALS_MARKUP } from './hud/arms';
import { Board, BOARD_MARKUP, DEATH_MARKUP, DeathCard } from './hud/board';
import { BarCell, DataCell, FadeCell, NumCell, TextCell, Toggle } from './hud/cells';
import { Announcer, CENTER_MARKUP, FEED_MARKUP, Gains, KillFeed, LOW_MARKUP, NOTICE_MARKUP, PLAYER, splitPrice } from './hud/feed';
import { Flags, FLAGS_MARKUP, type Project } from './hud/flags';
import { glyph, weaponPicture } from './hud/icons';
import { Minimap, MINIMAP_MARKUP } from './hud/minimap';
import { LEFT_MARKUP, ModePanels, TOP_MARKUP } from './hud/modes';
import { Reticle, RETICLE_MARKUP } from './hud/reticle';
import { Scope, SCOPE_MARKUP } from './hud/scope';
import { POINTS_MARKUP, POWER_MARKUP, ROGUE_MARKUP, ROUND_MARKUP, ZombiePanel } from './hud/zombie';
import { hudSide, hudUnit } from './hud-layout';

export * from '../ui/hud-model';

const FX = ['vignette', 'poisonvign', 'hurt', 'ultflash', 'whiteout', 'zbossflash', 'zreviveflash', 'kcveil', 'kcflash'] as const;

const HUD2_MARKUP = `
  ${SCOPE_MARKUP}
  ${FX.map((id) => `<div class="h-fx h-fx--${id}" data-id="${id}"${id === 'hurt' || id === 'ultflash' ? '' : ' hidden'}>${id === 'vignette' ? '<i></i>' : ''}</div>`).join('')}
  ${FLAGS_MARKUP}
  <div class="h-dmg" data-id="dmg" aria-hidden="true"></div>
  ${RETICLE_MARKUP}
  <div class="h-hint" data-id="ammohint" aria-hidden="true"></div>
  <div class="h-frame">
    <section class="h-tl">${MINIMAP_MARKUP}${ROUND_MARKUP}${LEFT_MARKUP}</section>
    <section class="h-tc">${TOP_MARKUP}${ROGUE_MARKUP}${NOTICE_MARKUP}</section>
    <section class="h-tr">${FEED_MARKUP}</section>
    <section class="h-bl">${POINTS_MARKUP}${VITALS_MARKUP}</section>
    <section class="h-bc">${POWER_MARKUP}${LOW_MARKUP}</section>
    <section class="h-br">${ARMS_MARKUP}</section>
  </div>
  ${CENTER_MARKUP}
  <div class="h-rc" data-id="rcxdoverlay" hidden>${glyph('rc')}<b data-id="rcxdtimer"></b><span><kbd>左クリック</kbd>起爆</span><span><kbd>右クリック</kbd>中止</span></div>
  ${DEATH_MARKUP}
  ${BOARD_MARKUP}
  <div class="h-final" data-id="final" hidden><div data-id="finalgun"></div><p><small>決着の一撃</small><b data-id="finalweapon"></b></p><span>クリックで飛ばす</span></div>`;

/** 出撃の時に main が渡す、この試合の説明 */
export interface MatchInfo {
  /** 任務。place が題、mode が場所の名前になる */
  mission?: boolean;
  /** 自軍と敵軍に分かれて戦う */
  team?: boolean;
  place: string;
  mode: string;
  goal: string;
}

/** 1回の呼び出しで進める時間の上限。タブを離れていた間の分を一度に流さない */
const MAX_STEP_S = 0.1;

export class Hud2 {
  private readonly el: Record<string, HTMLElement> = {};
  private readonly minimap: Minimap;
  private readonly scope: Scope;
  private readonly reticle: Reticle;
  private readonly flags: Flags;
  private readonly modes: ModePanels;
  private readonly zombie: ZombiePanel;
  private readonly vitals: Vitals;
  private readonly arms: Arms;
  private readonly feed: KillFeed;
  private readonly gains: Gains;
  private readonly announcer: Announcer;
  private readonly death: DeathCard;
  private readonly board: Board;
  private readonly fx: Record<(typeof FX)[number], FadeCell>;
  private readonly dead: Toggle;
  private readonly driving: Toggle;
  private readonly aiming: Toggle;
  private readonly inZombie: Toggle;
  private readonly reading: Toggle;
  private readonly paused: Toggle;
  private readonly picking: Toggle;
  private last: MatchSnapshot | null = null;
  private height = 720;
  private readonly finalCam: DataCell;
  private readonly prompt: Toggle;
  private readonly promptKey: TextCell;
  private readonly promptText: TextCell;
  private readonly promptCost: TextCell;
  private readonly promptPoor: Toggle;
  private readonly hold: Toggle;
  private readonly holdBar: BarCell;
  private readonly radio: Toggle;
  private readonly radioWho: TextCell;
  private readonly radioText: TextCell;
  private readonly rc: Toggle;
  private readonly rcLeft: NumCell;
  private sides = new Map<string, 'ally' | 'foe'>();
  private sidesFrom = -1;
  private info: MatchInfo = { place: '', mode: '', goal: '' };
  private emperor: EmperorState | null = null;
  private damageNumbers = false;
  private wide = 0.5;
  private unit = 1;
  private side = 0;
  private sized = '';
  private lastT = 0;
  private hurtRest = 0;
  private ultWas = false;

  constructor(private readonly root: HTMLElement) {
    root.classList.add('u2-hud');
    root.innerHTML = HUD2_MARKUP;
    for (const node of root.querySelectorAll<HTMLElement>('[data-id]')) this.el[node.dataset.id!] = node;
    const get = (id: string): HTMLElement => this.el[id]!;
    this.minimap = new Minimap(root);
    this.scope = new Scope(root);
    this.reticle = new Reticle(root, new TextCell(get('ammohint')), new DataCell(get('ammohint'), 'tone'));
    this.flags = new Flags(get('flags'));
    this.modes = new ModePanels(root);
    this.zombie = new ZombiePanel(root);
    this.vitals = new Vitals(root);
    this.arms = new Arms(root);
    this.feed = new KillFeed(get('feed'));
    this.gains = new Gains(root);
    this.announcer = new Announcer(root);
    this.death = new DeathCard(root);
    this.board = new Board(root);
    this.fx = Object.fromEntries(FX.filter((id) => id !== 'hurt' && id !== 'ultflash').map((id) => [id, new FadeCell(get(id))])) as typeof this.fx;
    this.dead = new Toggle(root, 'is-dead');
    this.driving = new Toggle(root, 'is-driving');
    this.aiming = new Toggle(root, 'is-aiming');
    this.inZombie = new Toggle(root, 'is-zombie');
    this.reading = new Toggle(root, 'is-board');
    this.paused = new Toggle(root, 'is-paused');
    this.picking = new Toggle(root, 'is-picking');
    this.finalCam = new DataCell(root, 'final');
    this.prompt = new Toggle(get('zbuy'));
    this.promptKey = new TextCell(get('promptkey'));
    this.promptText = new TextCell(get('prompttext'));
    this.promptCost = new TextCell(get('promptcost'));
    this.promptPoor = new Toggle(get('zbuy'), 'is-poor');
    this.hold = new Toggle(get('sndprogress'));
    this.holdBar = new BarCell(get('sndprogressfill'));
    this.radio = new Toggle(get('radio'));
    this.radioWho = new TextCell(get('radiospeaker'));
    this.radioText = new TextCell(get('radiotext'));
    this.rc = new Toggle(get('rcxdoverlay'));
    this.rcLeft = new NumCell(get('rcxdtimer'));
  }

  // ── main.ts が使う口 ──

  setupMinimap(boxes: ReadonlyArray<{ x: number; z: number; w: number; d: number; handle?: number }>, stageSize: number): void {
    this.minimap.setup(boxes, stageSize);
  }

  applySettings(settings: Pick<Settings, 'hudWidth' | 'damageNumbers' | 'teamPaletteId'>): void {
    this.wide = settings.hudWidth;
    this.damageNumbers = settings.damageNumbers;
    this.root.style.setProperty('--hud-wide', String(settings.hudWidth));
    // 標準は画面全体の色に合わせる。色覚の組み合わせを選んだ時は、世界の中の色と同じ物を使う
    const palette = settings.teamPaletteId === 'standard' ? null : teamPalette(settings.teamPaletteId);
    const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;
    const ally = palette ? hex(palette.allyTracer) : '#58c1e6';
    const foe = palette ? hex(palette.enemyTracer) : '#ff3d4f';
    // 表彰と結果画面も同じ色で塗る
    document.documentElement.style.setProperty('--ally', ally);
    document.documentElement.style.setProperty('--foe', foe);
    this.minimap.setColors(ally, foe);
    this.sized = '';
  }

  /** 出撃のたびに呼ぶ。開始の題字と順位表の見出しに使う */
  setMatchInfo(info: MatchInfo): void {
    this.info = info;
    // 任務の目的は左上に出続けるので、題字には重ねない
    this.announcer.pushTitle(info.place, info.mission ? info.mode : [info.mode, info.goal].filter(Boolean).join('\u3000'), info.team ? 'open-ally' : 'open', 2.6);
  }

  show(): void {
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
    this.scope.close();
    delete document.documentElement.dataset.emperor;
    this.emperor = null;
  }

  /** 止めた時点の順位表だけを出す。次の update で試合の表示に戻る */
  showPaused(): void {
    const snap = this.last;
    if (!snap) return;
    this.scope.close();
    this.paused.set(true);
    this.board.update(snap, true, this.height, this.unit, this.info.place);
  }

  reset(): void {
    this.finalCam.set('');
    this.el['final']!.hidden = true;
    this.paused.set(false);
    this.last = null;
    this.modes.reset();
    this.zombie.reset();
    this.vitals.reset();
    this.arms.reset();
    this.feed.clear();
    this.gains.clear();
    this.announcer.clear();
    this.reticle.clear();
    this.death.reset();
    this.board.reset();
    this.scope.close();
    for (const id of FX) this.fx[id]?.set(0);
    this.el['dmg']!.textContent = '';
    this.sides.clear();
    this.sidesFrom = -1;
    this.ultWas = false;
    this.hurtRest = 0;
    this.lastT = 0;
    this.emperor = null;
    delete document.documentElement.dataset.emperor;
  }

  update(snap: MatchSnapshot, width: number, height: number, project: Project, showScoreboard: boolean): void {
    const now = performance.now();
    const dt = this.lastT === 0 ? 0 : Math.min(MAX_STEP_S, (now - this.lastT) / 1000);
    this.lastT = now;
    this.measure(width, height);
    this.paused.set(false);
    this.last = snap;
    this.step(snap, dt, width, height, project, showScoreboard);
  }

  // ── 1コマ ──

  /** 画面の大きさか設定が変わった時だけ、寸法を決め直す */
  private measure(width: number, height: number): void {
    const key = `${width}x${height}`;
    if (key === this.sized) return;
    this.sized = key;
    this.height = height;
    this.unit = hudUnit(window.innerWidth, window.innerHeight);
    const scale = window.innerHeight / height;
    this.side = hudSide(window.innerWidth, window.innerHeight, this.wide, scale);
    this.minimap.resize(240 * this.unit * scale, window.devicePixelRatio || 1);
  }

  private step(snap: MatchSnapshot, dt: number, width: number, height: number, project: Project, showScoreboard: boolean): void {
    const zombie = snap.zombieRound !== undefined;
    const u = this.unit;
    this.inZombie.set(zombie);
    this.dead.set(!snap.alive);
    this.driving.set(snap.streakRcxdActive);
    this.reading.set(showScoreboard);
    this.picking.set(snap.rogue?.pick !== undefined);
    this.aiming.set(snap.adsProgress > 0.6);

    // 頭で倒した時は、キルと頭の印を合わせた物にする
    let headKill = false;
    for (const e of snap.feed) if (e.killer === PLAYER && e.headshot) headKill = true;
    this.reticle.update(snap, dt, height, u, headKill);
    this.scope.update(snap, width, height);
    this.flags.update(snap.waypoints, snap, width, height, u, this.side, project);

    this.minimap.show(!zombie && snap.trainingStats === undefined);
    this.minimap.update(snap, snap.waypoints);
    this.modes.update(snap);
    this.zombie.update(snap, dt);
    this.setEmperor(this.vitals.update(snap, dt));
    this.arms.update(snap);

    // ゾンビは倒す数が多く、相手の名前にも意味が無いので流さない
    if (snap.feed.length > 0 && !zombie) {
      this.readSides(snap);
      for (const entry of snap.feed) this.feed.push(entry, (name) => (name === PLAYER ? 'ally' : snap.teamBased ? (this.sides.get(name) ?? '') : ''), snap.reduceMotion);
    }
    this.feed.step(dt);
    this.gains.update(snap, dt);
    this.announcer.update(snap, dt);
    if (this.damageNumbers && snap.damageNumbers.length > 0) this.pushDamage(snap, project);

    this.updateFx(snap, dt);
    this.updateLow(snap);
    this.rc.set(snap.streakRcxdActive);
    if (snap.streakRcxdActive) this.rcLeft.set(Math.ceil(snap.streakRcxdTimeLeft));
    this.death.update(snap);
    this.board.update(snap, showScoreboard, height, u, this.info.place);
  }

  /** キルログの色分けに使う、名前から味方か敵かの表 */
  private readSides(snap: MatchSnapshot): void {
    if (this.sidesFrom === snap.scoreboard.length) return;
    this.sidesFrom = snap.scoreboard.length;
    this.sides = new Map(snap.scoreboard.map((r) => [r.name, r.isAlly ? 'ally' : 'foe']));
  }

  private setEmperor(state: EmperorState | null): void {
    if (state === this.emperor) return;
    this.emperor = state;
    if (state) document.documentElement.dataset.emperor = emperorThemeAttr(state);
    else delete document.documentElement.dataset.emperor;
  }

  private updateFx(snap: MatchSnapshot, dt: number): void {
    const { fx } = this;
    // 後処理がある画質では、赤みをシェーダと分け合う
    fx.vignette.set(snap.alive ? snap.lowHp01 * (snap.postfxActive ? 0.7 : 1) : 0);
    fx.poisonvign.set((snap.poison01 ?? 0) * 0.8);
    fx.whiteout.set(snap.whiteout);
    fx.zbossflash.set(snap.reduceMotion ? 0 : (snap.zombieBossFlash ?? 0) * 0.5);
    fx.zreviveflash.set((snap.zombieReviveFlash ?? 0) * (snap.reduceMotion ? 0.25 : 0.6));
    fx.kcveil.set(snap.deathVeil);
    fx.kcflash.set(snap.reduceMotion ? 0 : snap.killcamFlash * 0.6);
    // 全画面の点滅は1秒に3回まで
    this.hurtRest -= dt;
    if (snap.tookDamage && snap.alive && this.hurtRest <= 0) {
      this.hurtRest = 0.34;
      this.el['hurt']!.animate([{ opacity: snap.reduceMotion ? 0.35 : 0.8 }, { opacity: 0 }], { duration: 320, easing: 'ease-out' });
    }
    if (snap.ultActive && !this.ultWas && !snap.reduceMotion) this.el['ultflash']!.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
    this.ultWas = snap.ultActive;
  }

  private updateLow(snap: MatchSnapshot): void {
    const action = snap.alive ? actionPrompt(snap) : null;
    const hold = snap.alive ? snap.sndProgress01 : undefined;
    const holding = hold !== undefined && hold > 0;
    this.prompt.set(action !== null || holding);
    if (holding) {
      this.promptKey.set('');
      this.promptText.set(snap.sndProgressKind === 'defuse' ? '解除中' : '設置中');
      this.promptCost.set('');
      this.promptPoor.set(false);
    } else if (action) {
      const { text, price } = splitPrice(action.text);
      this.promptKey.set(action.key);
      this.promptText.set(text);
      this.promptCost.set(price > 0 ? price.toLocaleString('en-US') : '');
      this.promptPoor.set(!action.canAfford);
    }
    this.hold.set(holding);
    if (holding) this.holdBar.set(hold);

    const line = snap.radioLine;
    this.radio.set(line !== undefined && line !== null);
    if (line) {
      this.radioWho.set(RADIO_SPEAKER_NAMES[line.speaker]);
      this.radioText.set(line.text);
    }
  }

  private pushDamage(snap: MatchSnapshot, project: Project): void {
    const layer = this.el['dmg']!;
    const { shown } = splitDamageNumbersForFrame(snap.damageNumbers, 8);
    for (const dn of shown) {
      const at = project(dn.world);
      if (at.behind) continue;
      const node = document.createElement('b');
      node.dataset.kind = dn.kind;
      node.textContent = String(Math.round(dn.amount));
      const place = `translate(${Math.round(at.x)}px,${Math.round(at.y)}px) translate(-50%,-50%)`;
      layer.appendChild(node);
      const rise = snap.reduceMotion ? 0 : 24 * this.unit;
      const run = node.animate(
        [{ opacity: 1, transform: place }, { opacity: 1, transform: `${place} translateY(${-rise * 0.7}px)`, offset: 0.6 }, { opacity: 0, transform: `${place} translateY(${-rise}px)` }],
        { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
      run.onfinish = () => node.remove();
    }
    while (layer.childElementCount > 24) layer.firstElementChild!.remove();
  }

  // ── 決着の映像。再生中は update() が呼ばれないので、試合中の表示は伏せる ──

  showFinalKillcam(weaponName?: string | null, distM?: number): void {
    this.scope.close();
    this.finalCam.set('third');
    this.el['final']!.hidden = false;
    this.el['finalgun']!.innerHTML = weaponName ? weaponPicture(weaponName) : '';
    this.el['finalweapon']!.textContent = weaponName ? (distM && distM > 0 ? `${weaponName}\u3000${distM}m` : weaponName) : '';
  }

  setFinalKillcamFirstPerson(firstPerson: boolean): void {
    if (firstPerson) this.finalCam.set('first');
  }

  updateFinalKillcam(flash: number): void {
    this.fx.kcflash.set(flash * 0.6);
  }

  hideFinalKillcam(): void {
    this.fx.kcflash.set(0);
    this.finalCam.set('');
    this.el['final']!.hidden = true;
    this.scope.close();
  }
}
