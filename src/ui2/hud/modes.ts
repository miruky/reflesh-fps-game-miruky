// モードごとの表示。上中央の得点と時間、拠点、ハードポイント、爆弾、訓練、ボス、左上の目標とガンゲームの順位。
import type { MatchSnapshot } from '../../game/match-types';
import { GG_LADDER } from '../../game/modes';
import { detectMeterTier, sndPipStates, SND_WIN_TARGET } from '../../ui/hud-model';
import { esc } from '../kit';
import { BarCell, DataCell, NumCell, RingCell, TextCell, Toggle } from './cells';
import { glyph } from './icons';

export const TOP_MARKUP = `
  <div class="h-score" data-id="teamscore">
    <span class="h-side is-mine"><small data-id="labelmine"></small><b data-id="scoremine">0</b><i><u data-id="barmine"></u></i></span>
    <span class="h-time" data-id="timer">0:00</span>
    <span class="h-side is-foe"><i><u data-id="barfoe"></u></i><b data-id="scoreenemy">0</b><small data-id="labelfoe"></small></span>
  </div>
  <div class="h-goal" data-id="scoretarget"></div>
  <div class="h-zones" data-id="zones" hidden></div>
  <div class="h-hill" data-id="hpindicator" hidden><b data-id="hpchip"></b><span>移動まで</span><em data-id="hptime"></em></div>
  <div class="h-snd" data-id="snd" hidden>
    <span class="h-pips is-mine" data-id="sndpipsmine"></span><b data-id="sndphase"></b><span class="h-pips is-foe" data-id="sndpipsenemy"></span>
    <div class="h-bomb" data-id="sndbomb" hidden>${glyph('bomb')}<em data-id="sndbombtime"></em></div>
  </div>
  <div class="h-carrier" data-id="sndcarrier" hidden>${glyph('bomb')}<span>爆弾を持っている</span></div>
  <dl class="h-training" data-id="training" hidden>
    <div><dt>毎秒ダメージ</dt><dd data-id="tr-dps"></dd></div><div><dt>命中率</dt><dd data-id="tr-acc"></dd></div>
    <div><dt>ヘッドショット率</dt><dd data-id="tr-hs"></dd></div><div><dt>連続命中</dt><dd data-id="tr-streak"></dd></div>
  </dl>
  <div class="h-boss" data-id="boss" hidden>
    <div><b data-id="boss-name"></b><span data-id="bossphases"></span></div>
    <i class="h-bar-lg"><s data-id="boss-ghost"></s><u data-id="boss-bar"></u></i>
  </div>`;

export const LEFT_MARKUP = `
  <div class="h-mission" data-id="mission" hidden>
    <b data-id="obj-text"></b>
    <i class="h-bar-sm"><u data-id="obj-bar"></u></i>
    <span data-id="obj-wave"></span>
  </div>
  <div class="h-detect" data-id="detect" hidden>
    <svg viewBox="-20 -20 40 40" aria-hidden="true"><circle class="h-ring-bed" r="17" pathLength="100"/><circle class="h-ring-run" data-id="detectarc" r="17" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/></svg>
    ${glyph('eye')}<span data-id="detecttext"></span>
  </div>
  <div class="h-gg" data-id="gg" hidden>
    <div class="h-gg-now"><b data-id="ggrank"></b><span data-id="ggweapon"></span></div>
    <i class="h-bar-sm"><u data-id="ggbar"></u></i>
    <ol data-id="ggtop3"></ol>
  </div>`;

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const SND_PHASES = { buy: '準備', live: '交戦中', planted: '設置済み', roundEnd: '決着' } as const;

interface ZoneCell {
  tone: DataCell;
  busy: Toggle;
  fill: BarCell;
  by: DataCell;
}

export class ModePanels {
  private readonly cells: Record<string, TextCell> = {};
  private readonly toggles: Record<string, Toggle> = {};
  private readonly bars: Record<string, BarCell> = {};
  private readonly time: NumCell;
  private readonly timeTone: DataCell;
  private readonly lead: DataCell;
  private readonly rounds: DataCell;
  private readonly hillTone: DataCell;
  private readonly hillHurry: Toggle;
  private readonly bombTime: NumCell;
  private readonly bombHurry: Toggle;
  private readonly detectTone: DataCell;
  private readonly detectRun: RingCell;
  private readonly zonesEl: HTMLElement;
  private zoneCells: ZoneCell[] = [];
  private readonly lists = new Map<string, string>();

  constructor(private readonly root: HTMLElement) {
    for (const id of ['labelmine', 'labelfoe', 'scoremine', 'scoreenemy', 'scoretarget', 'hpchip', 'hptime', 'sndphase', 'tr-dps', 'tr-acc', 'tr-hs', 'tr-streak', 'boss-name', 'obj-text', 'obj-wave', 'detecttext', 'ggrank', 'ggweapon'])
      this.cells[id] = new TextCell(this.get(id));
    for (const id of ['teamscore', 'scoretarget', 'zones', 'hpindicator', 'snd', 'sndbomb', 'sndcarrier', 'training', 'boss', 'mission', 'obj-wave', 'detect', 'gg'])
      this.toggles[id] = new Toggle(this.get(id));
    for (const id of ['barmine', 'barfoe', 'boss-bar', 'boss-ghost', 'obj-bar', 'ggbar']) this.bars[id] = new BarCell(this.get(id));
    this.time = new NumCell(this.get('timer'), clock);
    this.timeTone = new DataCell(this.get('timer'), 'tone');
    this.lead = new DataCell(this.get('teamscore'), 'lead');
    this.rounds = new DataCell(this.get('teamscore'), 'rounds');
    this.hillTone = new DataCell(this.get('hpindicator'), 'tone');
    this.hillHurry = new Toggle(this.get('hptime'), 'is-hurry');
    this.bombTime = new NumCell(this.get('sndbombtime'));
    this.bombHurry = new Toggle(this.get('sndbomb'), 'is-hurry');
    this.detectTone = new DataCell(this.get('detect'), 'tone');
    this.detectRun = new RingCell(this.get('detectarc') as unknown as SVGElement);
    this.zonesEl = this.get('zones');
  }

  private get(id: string): HTMLElement {
    return this.root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
  }

  /** 中身が変わった時だけ並びを作り直す */
  private list(id: string, key: string, html: () => string): void {
    if (this.lists.get(id) === key) return;
    this.lists.set(id, key);
    this.get(id).innerHTML = html();
  }

  reset(): void {
    this.lists.clear();
    this.zoneCells = [];
    this.zonesEl.textContent = '';
  }

  update(snap: MatchSnapshot): void {
    this.updateScore(snap);
    this.updateZones(snap);
    this.updateHill(snap);
    this.updateSnd(snap);
    this.updateTraining(snap);
    this.updateBoss(snap);
    this.updateMission(snap);
    this.updateGunGame(snap);
  }

  private updateScore(snap: MatchSnapshot): void {
    const plain = snap.missionId === undefined && snap.zombieRound === undefined && snap.trainingStats === undefined;
    this.toggles['teamscore']!.set(plain);
    const target = Number.isFinite(snap.scoreTarget) ? snap.scoreTarget : 0;
    this.toggles['scoretarget']!.set(plain && target > 0 && snap.sndPhase === undefined);
    if (!plain) return;
    this.time.set(Math.max(0, Math.floor(snap.timeLeft)));
    // 爆破の準備と決着の数秒は、残り時間ではない
    const waiting = snap.sndPhase === 'buy' || snap.sndPhase === 'roundEnd';
    this.timeTone.set(snap.timeLeft <= 30 && !waiting ? 'hurry' : '');
    this.cells['scoremine']!.set(String(snap.scoreMine));
    this.cells['scoreenemy']!.set(String(snap.scoreEnemy));
    this.cells['labelmine']!.set(snap.teamBased ? '' : '自分');
    this.cells['labelfoe']!.set(snap.teamBased ? '' : '敵の首位');
    this.lead.set(snap.scoreMine > snap.scoreEnemy ? 'mine' : snap.scoreMine < snap.scoreEnemy ? 'foe' : '');
    if (target > 0) {
      this.cells['scoretarget']!.set(`${snap.modeName}\u3000先取 ${target}`);
      this.bars['barmine']!.set(snap.scoreMine / target);
      this.bars['barfoe']!.set(snap.scoreEnemy / target);
    } else {
      this.bars['barmine']!.set(0);
      this.bars['barfoe']!.set(0);
    }
  }

  private updateZones(snap: MatchSnapshot): void {
    const { zones } = snap;
    // ハードポイントの拠点は1つだけで、すぐ下の状態表示が同じ事を言う
    const shown = zones.length > 0 && snap.hardpointTimeLeft === undefined;
    this.toggles['zones']!.set(shown);
    if (!shown) return;
    if (this.zoneCells.length !== zones.length) {
      this.zonesEl.innerHTML = zones.map((z) => `<span class="h-zone"><i></i><b>${esc(z.id)}</b></span>`).join('');
      this.zoneCells = [...this.zonesEl.children].map((el) => ({
        tone: new DataCell(el as HTMLElement, 'tone'),
        busy: new Toggle(el, 'is-busy'),
        fill: new BarCell(el.querySelector('i')!, 60),
        by: new DataCell(el as HTMLElement, 'by'),
      }));
    }
    for (let i = 0; i < zones.length; i += 1) {
      const zone = zones[i]!;
      const cell = this.zoneCells[i]!;
      cell.tone.set(zone.owner ?? '');
      cell.busy.set(zone.contested);
      cell.by.set(zone.capturing ?? '');
      cell.fill.set(zone.progress);
    }
  }

  private updateHill(snap: MatchSnapshot): void {
    const left = snap.hardpointTimeLeft;
    this.toggles['hpindicator']!.set(left !== undefined);
    if (left === undefined) return;
    this.hillTone.set(snap.hardpointContested ? 'contested' : (snap.hardpointOwner ?? ''));
    this.cells['hpchip']!.set(
      snap.hardpointContested ? '争奪中' : snap.hardpointOwner === 'mine' ? '確保' : snap.hardpointOwner === 'enemy' ? '敵が確保' : '無人',
    );
    this.cells['hptime']!.set(String(Math.ceil(left)));
    this.hillHurry.set(left <= 10);
  }

  private updateSnd(snap: MatchSnapshot): void {
    const phase = snap.sndPhase;
    this.toggles['snd']!.set(phase !== undefined);
    this.rounds.set(phase !== undefined ? 'on' : '');
    this.toggles['sndcarrier']!.set(phase !== undefined && snap.sndCarrierIsPlayer === true);
    if (phase === undefined) return;
    const [mine, foe] = snap.sndScore ?? [0, 0];
    const pips = (n: number): string => sndPipStates(n).map((on) => `<i${on ? ' class="is-on"' : ''}></i>`).join('');
    this.list('sndpipsmine', String(mine), () => pips(mine));
    this.list('sndpipsenemy', String(foe), () => pips(foe));
    this.cells['sndphase']!.set(phase === 'live' ? `${SND_WIN_TARGET}本先取` : SND_PHASES[phase]);
    const fuse = phase === 'planted' ? snap.sndBombTimer : undefined;
    this.toggles['sndbomb']!.set(fuse !== undefined);
    if (fuse !== undefined) {
      this.bombTime.set(Math.ceil(fuse));
      this.bombHurry.set(fuse <= 10);
    }
  }

  private updateTraining(snap: MatchSnapshot): void {
    const stats = snap.trainingStats;
    this.toggles['training']!.set(stats !== undefined);
    if (!stats) return;
    this.cells['tr-dps']!.set(String(Math.round(stats.dps)));
    this.cells['tr-acc']!.set(`${Math.round(stats.accuracy * 100)}%`);
    this.cells['tr-hs']!.set(`${Math.round(stats.hsRate * 100)}%`);
    this.cells['tr-streak']!.set(String(stats.streak));
  }

  private updateBoss(snap: MatchSnapshot): void {
    const hp = snap.bossHp01;
    this.toggles['boss']!.set(hp !== undefined);
    if (hp === undefined) return;
    this.cells['boss-name']!.set(snap.zombieRound !== undefined ? '巨躯' : (snap.bossName ?? '指揮官機'));
    this.bars['boss-bar']!.set(hp);
    this.bars['boss-ghost']!.set(hp);
    const phase = snap.bossPhase;
    this.list('bossphases', phase ? `${phase.idx}/${phase.total}` : '', () =>
      phase ? Array.from({ length: phase.total }, (_, i) => `<i${i < phase.idx ? ' class="is-on"' : ''}></i>`).join('') : '',
    );
  }

  private updateMission(snap: MatchSnapshot): void {
    const on = snap.missionId !== undefined;
    this.toggles['mission']!.set(on);
    const seen = on ? snap.detect01 : undefined;
    this.toggles['detect']!.set(seen !== undefined && seen > 0.02);
    if (seen !== undefined && seen > 0.02) {
      const tier = detectMeterTier(seen);
      this.detectTone.set(tier);
      this.detectRun.set(seen);
      this.cells['detecttext']!.set(tier === 'alert' ? '見つかった' : tier === 'wary' ? '怪しまれている' : '見られている');
    }
    if (!on) return;
    this.cells['obj-text']!.set((snap.objectiveText ?? '').replace(/\s*\(残り(\d+)s/, '\u3000残り $1秒').replace(/(\d)s\/(\d)s\)$/, '$1 / $2秒').replace(/・耐久 (\d+%)/, '\u3000耐久 $1').replace(/\)$/, '').replace(/\s*\(/, '\u3000'));
    this.bars['obj-bar']!.set(snap.objectiveProgress01 ?? 0);
    const total = snap.waveTotal ?? 0;
    this.toggles['obj-wave']!.set(total > 1);
    if (total > 1) this.cells['obj-wave']!.set(`ウェーブ ${Math.max(1, snap.waveIndex ?? 1)} / ${total}`);
  }

  private updateGunGame(snap: MatchSnapshot): void {
    const rank = snap.ggRank;
    this.toggles['gg']!.set(rank !== undefined);
    if (rank === undefined) return;
    this.cells['ggrank']!.set(`${rank} / ${GG_LADDER.length}`);
    this.cells['ggweapon']!.set(snap.ggWeaponName ?? '');
    this.bars['ggbar']!.set((rank - 1) / GG_LADDER.length);
    const top = snap.ggTop3 ?? [];
    let key = '';
    for (const e of top) key += `${e.name}|${e.rank}|${e.isPlayer ? 1 : 0};`;
    this.list('ggtop3', key, () =>
      top.map((e, i) => `<li${e.isPlayer ? ' class="is-you"' : ''}><span>${i + 1}</span><b>${esc(e.isPlayer ? 'あなた' : e.name)}</b><em>${e.rank}</em></li>`).join(''),
    );
  }
}
