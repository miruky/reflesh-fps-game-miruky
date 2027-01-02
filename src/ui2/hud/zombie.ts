// ゾンビの表示。ラウンド、ポイントとその増減、パーク、効果時間、輪廻の供物。
import type { MatchSnapshot } from '../../game/match-types';
import type { PowerUpKind, ZombiePerkId } from '../../game/zombie-economy';
import { POWERUP_CHIP_SPECS } from '../../ui/hud-model';
import { esc, fmtInt } from '../kit';
import { BarCell, DataCell, NumCell, TextCell, Toggle } from './cells';
import { glyph, type GlyphName } from './icons';

export const ROUND_MARKUP = `
  <div class="h-round" data-id="zombie" hidden>
    <small>ラウンド</small><b data-id="zround">1</b>
    <p><span>キル <em data-id="zkills">0</em></span><span data-id="hell" hidden>超鬼畜</span><span data-id="rogue-badge" hidden>供物 <em data-id="rogue-cards-n">0</em></span></p>
  </div>`;
export const POINTS_MARKUP = `
  <div class="h-points" data-id="zpointsplate" hidden>
    <div class="h-perks" data-id="zperks"></div>
    <div class="h-points-row"><b data-id="zpointsbig">0</b><span data-id="zpoints"></span></div>
  </div>`;
export const POWER_MARKUP = `<div class="h-powers" data-id="powerups">${(['insta', 'double'] as const)
  .map((kind) => `<div class="h-power" data-kind="${kind}" hidden><b>${esc(POWERUP_CHIP_SPECS[kind].label)}</b><em></em><i class="h-bar-sm"><u></u></i></div>`)
  .join('')}</div>`;
export const ROGUE_MARKUP = `
  <div class="h-rogue" data-id="rogue-pick" hidden>
    <p>供物を1つ選ぶ<em><span data-id="rogue-remain">0</span>秒</em></p>
    <div data-id="rogue-options"></div>
  </div>`;

const PERK_ORDER: readonly (readonly [ZombiePerkId, GlyphName])[] = [
  ['juggernog', 'jug'],
  ['speed-cola', 'speed'],
  ['double-tap', 'twin'],
  ['stamin-up', 'run'],
  ['quick-revive', 'cross'],
  ['ext-mag', 'mag'],
];
const RARITY: Readonly<Record<string, string>> = { common: '並', rare: '稀', epic: '極' };
/** 増減の数字を1つにまとめる間(秒) */
const MERGE_S = 0.35;

interface Power {
  readonly shown: Toggle;
  readonly left: NumCell;
  readonly bar: BarCell;
  readonly hurry: Toggle;
  /** 効果の始まりの長さ。棒の満タンに使う */
  full: number;
}

export class ZombiePanel {
  private readonly round: Toggle;
  private readonly plate: Toggle;
  private readonly roundNo: NumCell;
  private readonly kills: NumCell;
  private readonly points: NumCell;
  private readonly gain: HTMLElement;
  private readonly perks: HTMLElement;
  private readonly hell: Toggle;
  private readonly cards: Toggle;
  private readonly cardCount: NumCell;
  private readonly rogue: Toggle;
  private readonly rogueLeft: TextCell;
  private readonly rogueOptions: HTMLElement;
  private readonly rush: DataCell;
  private readonly powers = new Map<PowerUpKind, Power>();
  private perkKey = '';
  private rogueKey = '';
  private lastPoints = NaN;
  private delta = 0;
  private deltaAge = Infinity;
  private live: Animation | null = null;

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.round = new Toggle(get('zombie'));
    this.rush = new DataCell(get('zombie'), 'kind');
    this.plate = new Toggle(get('zpointsplate'));
    this.roundNo = new NumCell(get('zround'));
    this.kills = new NumCell(get('zkills'), fmtInt);
    this.points = new NumCell(get('zpointsbig'), fmtInt);
    this.gain = get('zpoints');
    this.perks = get('zperks');
    this.hell = new Toggle(get('hell'));
    this.cards = new Toggle(get('rogue-badge'));
    this.cardCount = new NumCell(get('rogue-cards-n'));
    this.rogue = new Toggle(get('rogue-pick'));
    this.rogueLeft = new TextCell(get('rogue-remain'));
    this.rogueOptions = get('rogue-options');
    for (const el of get('powerups').children as Iterable<Element>) {
      const node = el as HTMLElement;
      this.powers.set(node.dataset.kind as PowerUpKind, {
        shown: new Toggle(node),
        left: new NumCell(node.querySelector('em')!),
        bar: new BarCell(node.querySelector('u')!),
        hurry: new Toggle(node, 'is-hurry'),
        full: 0,
      });
    }
  }

  reset(): void {
    this.perkKey = '';
    this.rogueKey = '';
    this.perks.textContent = '';
    this.lastPoints = NaN;
    this.delta = 0;
    this.deltaAge = Infinity;
    this.live?.cancel();
    for (const p of this.powers.values()) p.full = 0;
  }

  update(snap: MatchSnapshot, dt: number): void {
    const on = snap.zombieRound !== undefined;
    this.round.set(on);
    this.plate.set(on);
    this.updatePowers(snap);
    this.updateRogue(snap);
    if (!on) return;
    this.roundNo.set(Math.max(1, snap.zombieRound!));
    this.kills.set(snap.zombieKills ?? 0);
    this.hell.set(snap.hellMode === true);
    this.rush.set(snap.specialRound === 'rush' ? 'rush' : snap.bossHp01 !== undefined ? 'boss' : '');
    this.updatePoints(snap.zombiePoints ?? 0, dt, snap.reduceMotion);
    this.updatePerks(snap);
  }

  /** 増減は数字の横に1つだけ。続けて入った分は足してから出す */
  private updatePoints(points: number, dt: number, reduceMotion: boolean): void {
    this.deltaAge += dt;
    this.points.set(points);
    // 始まった時の手持ちは、増減として出さない
    const diff = Number.isNaN(this.lastPoints) ? 0 : points - this.lastPoints;
    this.lastPoints = points;
    if (diff === 0) return;
    const spend = diff < 0;
    if (this.deltaAge > MERGE_S || spend !== this.delta < 0) this.delta = 0;
    this.delta += diff;
    this.deltaAge = 0;
    this.gain.textContent = `${spend ? '−' : '+'}${fmtInt(Math.abs(this.delta))}`;
    this.gain.classList.toggle('is-spend', spend);
    this.live?.cancel();
    this.live = this.gain.animate(
      [
        { opacity: 1, transform: reduceMotion ? 'none' : 'translateX(-8%) scale(1.12)', offset: 0, easing: 'cubic-bezier(.2,.8,.2,1)' },
        { opacity: 1, transform: 'none', offset: 0.1 },
        { opacity: 1, transform: 'none', offset: 0.75 },
        { opacity: 0, transform: reduceMotion ? 'none' : 'translateY(-40%)', offset: 1 },
      ],
      { duration: 1100 },
    );
  }

  private updatePerks(snap: MatchSnapshot): void {
    const stacks = snap.zombiePerkStacks;
    const revive = snap.zombieQuickReviveCharges ?? 0;
    let key = '';
    for (const [id] of PERK_ORDER) key += `${id === 'quick-revive' ? revive : (stacks?.[id] ?? 0)},`;
    if (key === this.perkKey) return;
    this.perkKey = key;
    this.perks.innerHTML = PERK_ORDER.map(([id, name]) => {
      const n = id === 'quick-revive' ? revive : (stacks?.[id] ?? 0);
      return n > 0 ? `<span data-perk="${id}">${glyph(name)}${n > 1 ? `<b>${n}</b>` : ''}</span>` : '';
    }).join('');
  }

  private updatePowers(snap: MatchSnapshot): void {
    const active = snap.activePowerUps;
    for (const [kind, power] of this.powers) {
      let left = 0;
      if (active) for (const a of active) if (a.kind === kind) left = a.remainS;
      power.shown.set(left > 0);
      if (left <= 0) {
        power.full = 0;
        continue;
      }
      power.full = Math.max(power.full, left);
      power.left.set(Math.ceil(left));
      power.bar.set(left / power.full);
      power.hurry.set(left < 5);
    }
  }

  private updateRogue(snap: MatchSnapshot): void {
    const { rogue } = snap;
    this.cards.set(rogue !== undefined);
    if (rogue) this.cardCount.set(rogue.cards.length);
    const pick = rogue?.pick;
    this.rogue.set(pick !== undefined);
    if (!pick) return;
    this.rogueLeft.set(String(Math.max(0, Math.ceil(pick.remainS))));
    let key = '';
    for (const o of pick.options) key += `${o.id},`;
    if (key === this.rogueKey) return;
    this.rogueKey = key;
    this.rogueOptions.innerHTML = pick.options
      .map((o) => `<div class="h-offer" data-rarity="${esc(o.rarity)}"><small>${RARITY[o.rarity] ?? '並'}</small><b>${esc(o.name)}</b><span>${esc(o.desc)}</span></div>`)
      .join('');
  }
}
