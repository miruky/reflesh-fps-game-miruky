// 下の左右。左は体力と帝王モードの状態、右は銃と弾、投げ物、大技、ストリーク。
import type { MatchSnapshot } from '../../game/match-types';
import { clampPapTier, deriveEmperorState, type EmperorState, type Mk3Snapshot } from '../../ui/hud-model';
import { BarCell, DataCell, NumCell, RingCell, TextCell, Toggle } from './cells';
import { gunVars } from './guns';
import { glyph, grenadeGlyph } from './icons';
import { STREAKS, STREAK_KEY_BASE } from './notices';

export const VITALS_MARKUP = `
  <div class="h-emperor" data-id="darkemperor" hidden><b data-id="emperorname"></b><em data-id="detimer"></em></div>
  <div class="h-vitals" data-id="vitals">
    <b data-id="hp">100</b>
    <i class="h-hpbar"><s data-id="hpghost"></s><u data-id="hpbarfill"></u></i>
  </div>`;

export const ARMS_MARKUP = `
  <div class="h-streaks" data-id="streaks">
    <div class="h-next" data-id="bo2ssnext"><span data-id="nexticon"></span><i class="h-bar-sm"><u data-id="streakbar"></u></i></div>
    ${STREAKS.map((s, i) => `<div class="h-streak" data-id="bo2slot${i}" hidden>${glyph(s.icon)}<b>${STREAK_KEY_BASE + i}</b></div>`).reverse().join('')}
  </div>
  <div class="h-gun" data-id="gunpic"></div>
  <div class="h-ammo">
    <div class="h-ult" data-id="ult">
      <svg viewBox="-20 -20 40 40" aria-hidden="true"><circle class="h-ring-bed" r="17" pathLength="100"/><circle class="h-ring-run" data-id="ultring" r="17" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg>
      ${glyph('drive')}<b data-id="ultlabel">F</b>
    </div>
    <div class="h-nade" data-id="grenade"><span data-id="gname"></span><b data-id="gcount">0</b></div>
    <div class="h-mag"><b data-id="ammo">0</b><span data-id="reserve"></span><i class="h-magbar"><u data-id="ammopips"></u></i></div>
  </div>
  <div class="h-gunname"><span class="h-pap" data-id="pappips"></span><b data-id="weapon"></b><span data-id="mode"></span></div>`;

const EMPERORS: Readonly<Record<EmperorState, string>> = { dark: '黒帝', raitei: '雷帝', kokuraitei: '黒雷帝' };
/** 満タンのまま、この秒数が過ぎたら体力を薄くする */
const REST_S = 2;
const LOW_HP = 0.3;

export class Vitals {
  private readonly hp: NumCell;
  private readonly fill: BarCell;
  private readonly ghost: BarCell;
  private readonly rest: Toggle;
  private readonly low: Toggle;
  private readonly emperor: Toggle;
  private readonly emperorState: DataCell;
  private readonly emperorName: TextCell;
  private readonly emperorTime: TextCell;
  private full = 0;

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.hp = new NumCell(get('hp'));
    this.fill = new BarCell(get('hpbarfill'));
    this.ghost = new BarCell(get('hpghost'));
    this.rest = new Toggle(get('vitals'), 'is-rest');
    this.low = new Toggle(get('vitals'), 'is-low');
    this.emperor = new Toggle(get('darkemperor'));
    this.emperorState = new DataCell(get('darkemperor'), 'state');
    this.emperorName = new TextCell(get('emperorname'));
    this.emperorTime = new TextCell(get('detimer'));
  }

  update(snap: MatchSnapshot, dt: number): EmperorState | null {
    const ratio = snap.maxHp > 0 ? snap.hp / snap.maxHp : 0;
    this.hp.set(Math.max(0, Math.ceil(snap.hp)));
    this.fill.set(ratio);
    this.ghost.set(ratio);
    this.full = ratio >= 0.999 ? this.full + dt : 0;
    this.rest.set(this.full > REST_S);
    this.low.set(snap.alive && ratio <= LOW_HP);

    const state = snap.alive ? deriveEmperorState(snap as Mk3Snapshot) : null;
    this.emperor.set(state !== null);
    if (state) {
      this.emperorState.set(state);
      this.emperorName.set(EMPERORS[state]);
      const left = state === 'dark' && !snap.darkEmperorPermanent ? (snap.darkEmperorS ?? 0) : 0;
      this.emperorTime.set(left > 0 ? String(Math.ceil(left)) : '');
    }
    return state;
  }

  reset(): void {
    this.full = REST_S + 1;
  }
}

export class Arms {
  private readonly root: HTMLElement;
  private readonly ammo: NumCell;
  private readonly reserve: TextCell;
  private readonly mag: BarCell;
  private readonly ammoLow: Toggle;
  private readonly ammoOut: Toggle;
  private readonly melee: Toggle;
  private readonly name: TextCell;
  private readonly fireMode: TextCell;
  private readonly pap: HTMLElement;
  private readonly gun: HTMLElement;
  private readonly nade: HTMLElement;
  private readonly nadeCount: NumCell;
  private readonly nadeNone: Toggle;
  private readonly ult: DataCell;
  private readonly ultRing: RingCell;
  private readonly next: Toggle;
  private readonly nextIcon: HTMLElement;
  private readonly nextBar: BarCell;
  private readonly streaks: Toggle;
  private readonly banked: Toggle[];
  private nextIndex = -1;
  private gunId = '';
  private nadeName = '';
  private papTier = -1;

  constructor(hud: HTMLElement) {
    const get = (id: string): HTMLElement => hud.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.root = hud.querySelector<HTMLElement>('.h-br')!;
    this.ammo = new NumCell(get('ammo'));
    this.reserve = new TextCell(get('reserve'));
    this.mag = new BarCell(get('ammopips'));
    this.ammoLow = new Toggle(this.root, 'is-low');
    this.ammoOut = new Toggle(this.root, 'is-out');
    this.melee = new Toggle(this.root, 'is-melee');
    this.name = new TextCell(get('weapon'));
    this.fireMode = new TextCell(get('mode'));
    this.pap = get('pappips');
    this.gun = get('gunpic');
    this.nade = get('gname');
    this.nadeCount = new NumCell(get('gcount'));
    this.nadeNone = new Toggle(get('grenade'), 'is-none');
    this.ult = new DataCell(get('ult'), 'state');
    this.ultRing = new RingCell(get('ultring') as unknown as SVGElement);
    this.next = new Toggle(get('bo2ssnext'));
    this.nextIcon = get('nexticon');
    this.nextBar = new BarCell(get('streakbar'));
    this.streaks = new Toggle(get('streaks'));
    this.banked = STREAKS.map((_, i) => new Toggle(get(`bo2slot${i}`)));
  }

  update(snap: MatchSnapshot): void {
    this.ammo.set(snap.ammo);
    const mag = snap.magSize;
    // 予備は無限なので、弾倉の大きさを添える
    this.reserve.set(Number.isFinite(snap.reserve) ? String(snap.reserve) : mag > 0 ? String(mag) : '');
    this.mag.set(mag > 0 ? snap.ammo / mag : 0);
    this.ammoLow.set(mag > 0 && snap.ammo <= mag * 0.25);
    this.ammoOut.set(mag > 0 && snap.ammo === 0);
    this.melee.set(mag <= 0 || !Number.isFinite(mag));
    this.name.set(snap.weaponName);
    this.fireMode.set(snap.fireMode);
    if (snap.weaponId !== this.gunId) {
      this.gunId = snap.weaponId;
      this.gun.innerHTML = `<i class="h-gunpic" style="${gunVars(snap.weaponId)}"></i>`;
    }
    const tier = clampPapTier(snap.papTier);
    if (tier !== this.papTier) {
      this.papTier = tier;
      this.pap.textContent = tier > 0 ? `改${tier}` : '';
    }

    if (snap.grenadeName !== this.nadeName) {
      this.nadeName = snap.grenadeName;
      this.nade.innerHTML = glyph(grenadeGlyph(snap.grenadeName));
    }
    this.nadeCount.set(snap.grenadeCount);
    this.nadeNone.set(snap.grenadeCount <= 0);

    this.ult.set(snap.ultActive ? 'active' : snap.ultCharge >= 1 ? 'ready' : '');
    this.ultRing.set(snap.ultCharge);
    this.updateStreaks(snap);
  }

  /** 貯まった物と、次に届く1つだけを出す */
  private updateStreaks(snap: MatchSnapshot): void {
    const on = snap.zombieRound === undefined && snap.ggRank === undefined && snap.trainingStats === undefined;
    this.streaks.set(on);
    if (!on) return;
    let next = -1;
    for (let i = 0; i < STREAKS.length; i += 1) {
      const has = snap.streakBanked[i] === true;
      this.banked[i]!.set(has);
      if (next < 0 && !has && STREAKS[i]!.cost > snap.streakProgress) next = i;
    }
    this.next.set(next >= 0);
    if (next < 0) return;
    if (next !== this.nextIndex) {
      this.nextIndex = next;
      this.nextIcon.innerHTML = glyph(STREAKS[next]!.icon);
    }
    const from = next > 0 ? STREAKS[next - 1]!.cost : 0;
    this.nextBar.set((snap.streakProgress - from) / (STREAKS[next]!.cost - from));
  }

  reset(): void {
    this.gunId = '';
    this.nadeName = '';
    this.papTier = -1;
  }
}
