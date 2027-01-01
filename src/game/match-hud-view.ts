// Match が HUD とリザルトへ渡す表示用の値を決める純関数群。
import { glyphFor, type GamepadBinding } from '../core/gamepad';
import type { BotTier } from './bot';
import type { ObjectiveMarker, ZoneView } from './match-types';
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
