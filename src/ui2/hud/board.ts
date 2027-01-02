// 倒された時の札と、Tab で開く順位表。
import type { MatchSnapshot, ScoreRow } from '../../game/match-types';
import { pickScoreRows } from '../../ui/hud-view';
import { esc, fmtInt } from '../kit';
import { BarCell, DataCell, TextCell, Toggle } from './cells';
import { weaponPicture } from './icons';

export const DEATH_MARKUP = `
  <div class="h-death" data-id="death" hidden>
    <div class="h-card" data-id="kccard">
      <div class="h-card-who"><small data-id="deathtitle">倒された</small><b data-id="kcname"></b><i class="h-hpbar"><u data-id="kchp"></u></i></div>
      <div class="h-card-gun"><div data-id="kcgun"></div><p><span data-id="kcweapon"></span><em data-id="kcdist"></em></p></div>
      <dl data-id="duel"><div><dt>与えた</dt><dd data-id="dealt"></dd></div><div><dt>受けた</dt><dd data-id="taken"></dd></div></dl>
    </div>
    <p class="h-respawn"><span data-id="respawn"></span><b data-id="respawnleft"></b></p>
    <i class="h-bar-sm h-respawnbar"><u data-id="kctimer"></u></i>
  </div>`;

export const BOARD_MARKUP = `
  <div class="h-board" data-id="scoreboard" hidden>
    <header><b data-id="scoremode"></b><span data-id="scoregoal"></span><em data-id="scoretime"></em></header>
    <div data-id="scorerows"></div>
  </div>`;

export class DeathCard {
  private readonly on: Toggle;
  private readonly card: Toggle;
  private readonly duelOn: Toggle;
  private readonly hpOn: Toggle;
  private readonly title: TextCell;
  private readonly name: TextCell;
  private readonly weapon: TextCell;
  private readonly dist: TextCell;
  private readonly dealt: TextCell;
  private readonly taken: TextCell;
  private readonly hp: BarCell;
  private readonly gun: HTMLElement;
  private readonly wait: TextCell;
  private readonly left: TextCell;
  private readonly bar: BarCell;
  private readonly barOn: Toggle;
  private gunName = '';
  private killer = '';
  private longest = 0;

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.on = new Toggle(get('death'));
    this.card = new Toggle(get('kccard'), 'has-killer');
    this.duelOn = new Toggle(get('duel'));
    this.hpOn = new Toggle(get('kchp').parentElement!);
    this.title = new TextCell(get('deathtitle'));
    this.name = new TextCell(get('kcname'));
    this.weapon = new TextCell(get('kcweapon'));
    this.dist = new TextCell(get('kcdist'));
    this.dealt = new TextCell(get('dealt'));
    this.taken = new TextCell(get('taken'));
    this.hp = new BarCell(get('kchp'));
    this.gun = get('kcgun');
    this.wait = new TextCell(get('respawn'));
    this.left = new TextCell(get('respawnleft'));
    this.bar = new BarCell(get('kctimer'));
    this.barOn = new Toggle(get('kctimer').parentElement!);
  }

  update(snap: MatchSnapshot): void {
    this.on.set(!snap.alive);
    if (snap.alive) {
      this.killer = '';
      this.longest = 0;
      return;
    }
    // 名前はキルカメラの間しか来ないので、札では覚えておく
    if (snap.killcam) this.killer = snap.killcam;
    const weapon = snap.killcamWeapon ?? '';
    const by = this.killer !== '';
    this.card.set(by);
    if (snap.zombieRound !== undefined) {
      this.title.set('ゲームオーバー');
      this.name.set(`ラウンド${Math.max(1, snap.zombieRound)}まで到達`);
    } else {
      this.title.set(by ? 'あなたを倒した敵' : '倒れた');
      this.name.set(by ? this.killer : '自滅');
    }
    if (by && weapon !== this.gunName) {
      this.gunName = weapon;
      this.gun.innerHTML = weapon ? weaponPicture(weapon) : '';
    }
    this.weapon.set(by ? weapon : '');
    this.dist.set(by ? `${snap.killcamDistM}m` : '');
    const { duel } = snap;
    this.duelOn.set(by && duel !== undefined);
    this.hpOn.set(by && duel !== undefined);
    if (duel) {
      this.dealt.set(String(duel.dealt));
      this.taken.set(String(duel.taken));
      this.hp.set(duel.killerHp01);
    }
    if (Number.isFinite(snap.respawnIn) && snap.zombieRound === undefined) {
      this.longest = Math.max(this.longest, snap.respawnIn);
      this.wait.set('復帰まで');
      this.left.set(String(Math.max(0, Math.ceil(snap.respawnIn))));
      this.bar.set(this.longest > 0 ? 1 - snap.respawnIn / this.longest : 1);
      this.barOn.set(true);
    } else {
      this.wait.set(snap.zombieRound !== undefined ? '' : '次のラウンドで復帰');
      this.left.set('');
      this.barOn.set(false);
    }
  }

  reset(): void {
    this.on.set(false);
    this.killer = '';
    this.longest = 0;
  }
}

/** 開いている間だけ組む。中身が同じなら触らない */
export class Board {
  private readonly on: Toggle;
  private readonly mode: TextCell;
  private readonly goal: TextCell;
  private readonly time: TextCell;
  private readonly lead: DataCell;
  private readonly rows: HTMLElement;
  private key = '';

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.on = new Toggle(get('scoreboard'));
    this.mode = new TextCell(get('scoremode'));
    this.goal = new TextCell(get('scoregoal'));
    this.time = new TextCell(get('scoretime'));
    this.lead = new DataCell(get('scoreboard'), 'kind');
    this.rows = get('scorerows');
  }

  get open(): boolean {
    return this.on.on;
  }

  update(snap: MatchSnapshot, show: boolean, height: number, u: number, place: string): void {
    this.on.set(show);
    if (!show) return;
    this.mode.set(snap.modeName);
    const target = Number.isFinite(snap.scoreTarget) ? `先取 ${snap.scoreTarget}` : '';
    this.goal.set([place, snap.zombieRound === undefined && snap.missionId === undefined ? target : ''].filter(Boolean).join('　'));
    const timed = snap.zombieRound === undefined && snap.trainingStats === undefined && Number.isFinite(snap.timeLeft);
    this.time.set(timed ? `${Math.floor(snap.timeLeft / 60)}:${String(Math.floor(snap.timeLeft % 60)).padStart(2, '0')}` : '');

    const solo = snap.zombieRound !== undefined || snap.missionId !== undefined || snap.trainingStats !== undefined;
    this.lead.set(solo ? 'solo' : snap.teamBased ? 'team' : 'ffa');
    // 1人用は出す数がモードごとに違うので、組んだ物どうしを比べる
    let key = solo ? soloTable(snap) : `${snap.teamBased}|${snap.scoreMine}|${snap.scoreEnemy}`;
    if (!solo) for (const r of snap.scoreboard) key += `;${r.name},${r.kills},${r.deaths}`;
    if (key === this.key) return;
    this.key = key;
    this.rows.innerHTML = solo ? key : snap.teamBased ? teamTables(snap) : table(snap.scoreboard, Math.max(6, Math.floor((height * 0.72) / (46 * u)) - 1), 'ffa', '<span>名前</span>');
  }

  reset(): void {
    this.key = '';
    this.on.set(false);
  }
}

const ratio = (r: ScoreRow): string => (r.kills / Math.max(1, r.deaths)).toFixed(1);

function table(rows: readonly ScoreRow[], max: number, side: 'mine' | 'foe' | 'ffa', head = ''): string {
  const body = pickScoreRows(rows, max)
    .map(({ row, rank }) => `<tr${row.isPlayer ? ' class="is-you"' : ''}><td>${rank}</td><th>${esc(row.name)}</th><td>${row.kills}</td><td>${row.deaths}</td><td>${ratio(row)}</td></tr>`)
    .join('');
  return `<table data-side="${side}"><thead><tr><th>${head}</th><td>キル</td><td>デス</td><td>K/D</td></tr></thead><tbody>${body}</tbody></table>`;
}

function teamTables(snap: MatchSnapshot): string {
  const mine = snap.scoreboard.filter((r) => r.isAlly);
  const foe = snap.scoreboard.filter((r) => !r.isAlly);
  return table(mine, 12, 'mine', `<span>自軍</span><b>${snap.scoreMine}</b>`) + table(foe, 12, 'foe', `<span>敵軍</span><b>${snap.scoreEnemy}</b>`);
}

function soloTable(snap: MatchSnapshot): string {
  const items: [string, string][] =
    snap.zombieRound !== undefined
      ? [['ラウンド', String(Math.max(1, snap.zombieRound))], ['キル', fmtInt(snap.zombieKills ?? 0)], ['ポイント', fmtInt(snap.zombiePoints ?? 0)], ['ダウン', String(snap.playerDowns ?? 0)]]
      : snap.trainingStats
        ? [['キル', String(snap.kills)], ['命中率', `${Math.round(snap.trainingStats.accuracy * 100)}%`], ['ヘッドショット率', `${Math.round(snap.trainingStats.hsRate * 100)}%`], ['毎秒ダメージ', String(Math.round(snap.trainingStats.dps))]]
        : [['目標', esc(snap.objectiveText ?? '')], ['キル', String(snap.kills)], ['デス', String(snap.deaths)], ['ウェーブ', (snap.waveTotal ?? 0) > 1 ? `${Math.max(1, snap.waveIndex ?? 1)} / ${snap.waveTotal}` : '']];
  const cards = snap.rogue?.cards.length ? `<p class="h-cards">${snap.rogue.cards.map((c) => `<span>${esc(c)}</span>`).join('')}</p>` : '';
  return `<dl>${items.filter(([, v]) => v !== '').map(([k, v]) => `<div${k === '目標' ? ' class="is-long"' : ''}><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>${cards}`;
}
