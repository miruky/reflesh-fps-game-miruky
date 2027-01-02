// Match が HUD とリザルトへ渡す表示用の値を決める純関数群。
import { glyphFor, type GamepadBinding } from '../core/gamepad';
import type { BotTier } from './bot';
import type { MatchSnapshot, ObjectiveMarker, Waypoint, ZoneView } from './match-types';
import { ENEMY_TEAM, GG_LADDER, PLAYER_TEAM, type GameMode, type TeamId } from './modes';
import { isWithinSndSite, type SndPhase, type SndSite } from './snd';

type Point = { x: number; z: number };

/** 上部スコア。S&D の勝敗はキル数ではなくラウンド先取で決まる。 */
export function plateScores(
  snd: { scoreOf(team: TeamId): number } | null,
  mine: number,
  enemy: number,
): { scoreMine: number; scoreEnemy: number } {
  return snd
    ? { scoreMine: snd.scoreOf(PLAYER_TEAM), scoreEnemy: snd.scoreOf(ENEMY_TEAM) }
    : { scoreMine: mine, scoreEnemy: enemy };
}

/** プレイヤー(uid=-1)がまだ爆弾を持っているか。設置後も carrierUid は残る。 */
export function sndCarrierIsPlayer(
  round: { phase: SndPhase; carrierUid: number | null },
  alive: boolean,
): boolean {
  return alive && round.carrierUid === -1 && (round.phase === 'buy' || round.phase === 'live');
}

/** 名前の数より多く出る時は2巡目から番号を付け、キルログで見分けられるようにする。 */
export function botDisplayName(index: number, names: readonly string[]): string {
  const base = names[index % names.length] ?? `BOT-${index}`;
  const lap = Math.floor(index / names.length);
  return lap === 0 ? base : `${base}${lap + 1}`;
}

/** スコアボードに行を持つ bot。ゾンビは湧いて消える的なので並べない。 */
export function scoreboardBots<T extends { team: TeamId }>(
  mode: GameMode,
  bots: readonly T[],
): readonly T[] {
  return mode === 'zombie' ? bots.filter((bot) => bot.team === PLAYER_TEAM) : bots;
}

/** ガンゲームで1キルした時の段の告知。勝利のキルは段が進まず、そのまま試合終了へ移るので無し。 */
export function ggRankUpNotice(
  newRank: number,
  isWin: boolean,
  weaponName: string,
): { momentTitle: string; announcement: string } | null {
  if (isWin) return null;
  return {
    momentTitle: String(newRank),
    announcement: `RANK ${newRank}/${GG_LADDER.length} → ${weaponName}`,
  };
}

export function bossNameOf(
  bots: ReadonlyArray<{ tier: BotTier; alive: boolean; name: string }>,
): string | undefined {
  return bots.find((bot) => bot.tier === 'boss' && bot.alive)?.name;
}

/** 操作案内に出すキー名。パッド操作中は割り当てたボタンを出す。 */
export function interactKeyLabel(
  device: 'keyboard' | 'gamepad',
  pad: readonly GamepadBinding[],
): string {
  const bound = device === 'gamepad' ? pad[0] : undefined;
  return bound ? glyphFor(bound) : 'E';
}

export interface ObjectiveSource {
  domZones: ReadonlyArray<Pick<ZoneView, 'id' | 'owner'>>;
  zoneCenters: ReadonlyMap<string, Point>;
  story: {
    sndRound: { phase: SndPhase; attackTeam: TeamId; carrierUid: number | null } | null;
    sndSites: readonly SndSite[] | null;
    sndPlantedSite: SndSite | null;
    sndBombDropPos: Point | null;
  };
  player: { position: Point; alive: boolean };
  interactKey: string;
}

/** ドミネーション拠点と S&D 地点の位置(自機相対)、設置/解除の操作案内。 */
export function objectiveView(src: ObjectiveSource): {
  objectiveMarkers?: ObjectiveMarker[];
  sndPrompt?: { kind: 'plant' | 'defuse'; key: string };
} {
  const { player } = src;
  const marker = (label: string, at: Point, tone: ObjectiveMarker['tone']): ObjectiveMarker => ({
    label,
    relX: at.x - player.position.x,
    relZ: at.z - player.position.z,
    tone,
  });

  const { sndRound: round, sndSites: sites, sndPlantedSite, sndBombDropPos } = src.story;
  if (round && sites) {
    if (round.phase === 'roundEnd') return {};
    const attacking = round.attackTeam === PLAYER_TEAM;
    const planted = round.phase === 'planted' ? sndPlantedSite : null;
    const markers = planted
      ? [marker(planted.id, planted.center, 'bomb')]
      : sites.map((site) => marker(site.id, site.center, 'neutral'));
    // 落ちた爆弾の場所は拾える側にだけ見せる
    if (!planted && sndBombDropPos && attacking) {
      markers.push(marker('爆弾', sndBombDropPos, 'bomb'));
    }

    let kind: 'plant' | 'defuse' | null = null;
    if (player.alive) {
      if (
        round.phase === 'live' &&
        round.carrierUid === -1 &&
        sites.some((site) => isWithinSndSite(site, player.position))
      ) {
        kind = 'plant';
      } else if (planted && !attacking && isWithinSndSite(planted, player.position)) {
        kind = 'defuse';
      }
    }
    return {
      objectiveMarkers: markers,
      sndPrompt: kind ? { kind, key: src.interactKey } : undefined,
    };
  }

  const zones = src.domZones.flatMap((zone) => {
    const center = src.zoneCenters.get(zone.id);
    return center ? [marker(zone.id, center, zone.owner ?? 'neutral')] : [];
  });
  return zones.length > 0 ? { objectiveMarkers: zones } : {};
}

type Spot = { x: number; y: number; z: number };

export interface WaypointSource {
  zones: readonly ZoneView[];
  zoneCenters: ReadonlyMap<string, Spot>;
  hardpoint: { at: Spot; owner: 'mine' | 'enemy' | null } | null;
  snd: readonly ObjectiveMarker[];
  player: Point;
  story: {
    kind: string | undefined;
    exit: Spot;
    items: ReadonlyArray<{ pos: Spot }>;
    escort: { alive: boolean; position: Spot } | null;
    boss: { alive: boolean; position: Spot } | null;
  } | null;
}

/** 目標の場所を1つの並びにまとめる。毎コマ呼ばれるので、入れ物は作り直さない */
export class WaypointBoard {
  private readonly pool: Waypoint[] = [];
  private readonly out: Waypoint[] = [];

  collect(src: WaypointSource): readonly Waypoint[] {
    this.out.length = 0;
    for (const zone of src.zones) {
      const at = src.zoneCenters.get(zone.id);
      if (at) this.add(zone.id, zone.id, 'zone', at.x, at.y + 2.6, at.z, zone.owner ?? 'neutral', zone.progress);
    }
    if (src.hardpoint) {
      const { at, owner } = src.hardpoint;
      this.add('hp', '拠', 'zone', at.x, at.y + 2.6, at.z, owner ?? 'neutral', 0);
    }
    for (const m of src.snd) {
      const bomb = m.label === '爆弾';
      this.add(m.label, bomb ? '爆' : m.label, bomb ? 'bomb' : 'zone', src.player.x + m.relX, bomb ? 1.2 : 2.6, src.player.z + m.relZ, m.tone, 0);
    }
    const { story } = src;
    if (!story) return this.out;
    if (story.kind === 'extract' || story.kind === 'infiltrate') {
      this.add('exit', '脱', 'exit', story.exit.x, story.exit.y + 2, story.exit.z, 'mine', 0);
    } else if (story.kind === 'collect') {
      for (let i = 0; i < story.items.length; i += 1) {
        const { pos } = story.items[i]!;
        this.add(`item${i}`, '回', 'item', pos.x, pos.y + 1, pos.z, 'neutral', 0);
      }
    } else if (story.kind === 'escort') {
      this.add('exit', '着', 'exit', story.exit.x, story.exit.y + 2, story.exit.z, 'neutral', 0);
      if (story.escort?.alive) {
        const { position: p } = story.escort;
        this.add('escort', '護', 'guard', p.x, p.y + 1.6, p.z, 'mine', 0);
      }
    } else if (story.kind === 'assassinate' && story.boss?.alive) {
      const { position: p } = story.boss;
      this.add('boss', '標', 'target', p.x, p.y + 1.8, p.z, 'enemy', 0);
    }
    return this.out;
  }

  private add(id: string, label: string, icon: Waypoint['icon'], x: number, y: number, z: number, tone: Waypoint['tone'], progress: number): void {
    const i = this.out.length;
    const w = (this.pool[i] ??= { id, label, icon, x, y, z, tone, progress });
    w.id = id;
    w.label = label;
    w.icon = icon;
    w.x = x;
    w.y = y;
    w.z = z;
    w.tone = tone;
    w.progress = progress;
    this.out.push(w);
  }
}

/** 倒されるまでの撃ち合いを、相手ごとに足しておく。倒された時に札へ出す */
export class DuelLedger {
  private readonly dealt = new Map<number, number>();
  private readonly taken = new Map<number, number>();
  result: MatchSnapshot['duel'];

  deal(uid: number, amount: number): void {
    this.dealt.set(uid, (this.dealt.get(uid) ?? 0) + amount);
  }

  take(uid: number, amount: number): void {
    this.taken.set(uid, (this.taken.get(uid) ?? 0) + amount);
  }

  /** 倒した相手は復活して満タンに戻るので、それまでの分を捨てる */
  forget(uid: number): void {
    this.dealt.delete(uid);
  }

  settle(killer: { uid: number; hp: number; maxHp: number } | null): void {
    this.result = killer
      ? {
          dealt: Math.round(this.dealt.get(killer.uid) ?? 0),
          taken: Math.round(this.taken.get(killer.uid) ?? 0),
          killerHp01: Math.min(1, Math.max(0, killer.hp / killer.maxHp)),
        }
      : undefined;
    this.dealt.clear();
    this.taken.clear();
  }
}
