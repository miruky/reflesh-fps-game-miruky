import { describe, expect, it } from 'vitest';
import {
  bossNameOf,
  botDisplayName,
  ggRankUpNotice,
  interactKeyLabel,
  objectiveView,
  plateScores,
  scoreboardBots,
  sndCarrierIsPlayer,
  type ObjectiveSource,
} from './match-hud-view';
import { GG_LADDER, GunGameState, ENEMY_TEAM, PLAYER_TEAM, type TeamId } from './modes';
import { BOT_NAMES } from './bot';

describe('上部スコア', () => {
  it('S&D はキル数ではなくラウンド先取数を出す', () => {
    const snd = { scoreOf: (team: number) => (team === PLAYER_TEAM ? 2 : 1) };
    expect(plateScores(snd, 9, 7)).toEqual({ scoreMine: 2, scoreEnemy: 1 });
    expect(plateScores(null, 9, 7)).toEqual({ scoreMine: 9, scoreEnemy: 7 });
  });
});

describe('爆弾所持の表示', () => {
  it('設置後・ラウンド終了・死亡中は出さない', () => {
    expect(sndCarrierIsPlayer({ phase: 'live', carrierUid: -1 }, true)).toBe(true);
    expect(sndCarrierIsPlayer({ phase: 'buy', carrierUid: -1 }, true)).toBe(true);
    expect(sndCarrierIsPlayer({ phase: 'planted', carrierUid: -1 }, true)).toBe(false);
    expect(sndCarrierIsPlayer({ phase: 'roundEnd', carrierUid: -1 }, true)).toBe(false);
    expect(sndCarrierIsPlayer({ phase: 'live', carrierUid: -1 }, false)).toBe(false);
    expect(sndCarrierIsPlayer({ phase: 'live', carrierUid: 3 }, true)).toBe(false);
  });
});

describe('bot の表示名', () => {
  it('28人でも全員違う名前になり、1巡目は変えない', () => {
    const names = Array.from({ length: 28 }, (_, i) => botDisplayName(i, BOT_NAMES));
    expect(new Set(names).size).toBe(28);
    expect(names.slice(0, BOT_NAMES.length)).toEqual([...BOT_NAMES]);
  });
});

describe('順位表に並ぶ bot', () => {
  const bots = [{ team: ENEMY_TEAM }, { team: ENEMY_TEAM }, { team: PLAYER_TEAM }];

  it('ゾンビは並べない', () => {
    expect(scoreboardBots('zombie', bots)).toEqual([{ team: PLAYER_TEAM }]);
    expect(scoreboardBots('ffa', bots)).toHaveLength(3);
  });
});

describe('ガンゲームの昇格告知', () => {
  it('出す数字は到達した段と同じで、分母は段数', () => {
    expect(ggRankUpNotice(2, false, 'MP')).toEqual({
      momentTitle: '2',
      announcement: `RANK 2/${GG_LADDER.length} → MP`,
    });
  });

  it('昇格させた直後の段と一致する', () => {
    const state = new GunGameState();
    const { newRank, isWin } = state.playerRankUp();
    expect(ggRankUpNotice(newRank, isWin, 'MP')?.momentTitle).toBe(String(state.getPlayerRank()));
  });

  it('勝利のキルは段が進まないので告知しない', () => {
    expect(ggRankUpNotice(GG_LADDER.length, true, 'ナイフ')).toBeNull();
  });
});

describe('ボス名', () => {
  it('生きているボスの名前を返す', () => {
    const bots = [
      { tier: 'normal' as const, alive: true, name: 'VIPER' },
      { tier: 'boss' as const, alive: true, name: '鉄槌' },
    ];
    expect(bossNameOf(bots)).toBe('鉄槌');
    expect(bossNameOf([bots[0]!])).toBeUndefined();
  });
});

describe('操作キーの表示', () => {
  it('パッド操作中は割り当てボタンを出す', () => {
    expect(interactKeyLabel('keyboard', [{ kind: 'button', index: 12 }])).toBe('E');
    expect(interactKeyLabel('gamepad', [{ kind: 'button', index: 12 }])).toBe('↑');
    expect(interactKeyLabel('gamepad', [])).toBe('E');
  });
});

describe('拠点と爆破地点の表示', () => {
  const site = (id: 'A' | 'B', x: number) => ({ id, center: { x, z: 0 }, radius: 6 });
  const source = (over: {
    phase?: 'buy' | 'live' | 'planted' | 'roundEnd';
    attackTeam?: TeamId;
    carrierUid?: number | null;
    planted?: boolean;
    at?: number;
    alive?: boolean;
    drop?: { x: number; z: number } | null;
  }): ObjectiveSource => ({
    domZones: [],
    zoneCenters: new Map(),
    story: {
      sndRound: {
        phase: over.phase ?? 'live',
        attackTeam: over.attackTeam ?? PLAYER_TEAM,
        carrierUid: over.carrierUid === undefined ? -1 : over.carrierUid,
      },
      sndSites: [site('A', -20), site('B', 20)],
      sndPlantedSite: over.planted ? site('B', 20) : null,
      sndBombDropPos: over.drop ?? null,
    },
    player: { position: { x: over.at ?? 0, z: 2 }, alive: over.alive ?? true },
    interactKey: 'E',
  });

  it('地点は自機相対で、両方とも出る', () => {
    expect(objectiveView(source({})).objectiveMarkers).toEqual([
      { label: 'A', relX: -20, relZ: -2, tone: 'neutral' },
      { label: 'B', relX: 20, relZ: -2, tone: 'neutral' },
    ]);
  });

  it('設置案内は爆弾を持って地点にいる live 中だけ', () => {
    expect(objectiveView(source({ at: 20 })).sndPrompt).toEqual({ kind: 'plant', key: 'E' });
    expect(objectiveView(source({ at: 0 })).sndPrompt).toBeUndefined();
    expect(objectiveView(source({ at: 20, phase: 'buy' })).sndPrompt).toBeUndefined();
    expect(objectiveView(source({ at: 20, carrierUid: 4 })).sndPrompt).toBeUndefined();
    expect(objectiveView(source({ at: 20, alive: false })).sndPrompt).toBeUndefined();
  });

  it('解除案内は守備側が設置地点にいる時だけで、地点は設置先のみになる', () => {
    const defend = objectiveView(
      source({ phase: 'planted', planted: true, attackTeam: ENEMY_TEAM, at: 20 }),
    );
    expect(defend.sndPrompt).toEqual({ kind: 'defuse', key: 'E' });
    expect(defend.objectiveMarkers).toEqual([{ label: 'B', relX: 0, relZ: -2, tone: 'bomb' }]);
    expect(
      objectiveView(source({ phase: 'planted', planted: true, at: 20 })).sndPrompt,
    ).toBeUndefined();
  });

  it('落ちた爆弾は攻撃側にだけ見せる', () => {
    const drop = { x: 3, z: 4 };
    const labels = (team: TeamId) =>
      objectiveView(source({ drop, carrierUid: null, attackTeam: team })).objectiveMarkers?.map(
        (m) => m.label,
      );
    expect(labels(PLAYER_TEAM)).toContain('爆弾');
    expect(labels(ENEMY_TEAM)).not.toContain('爆弾');
  });

  it('ドミネーションは拠点の持ち主を色分けに渡す', () => {
    const view = objectiveView({
      domZones: [{ id: 'A', owner: 'enemy' }, { id: 'B', owner: null }],
      zoneCenters: new Map([
        ['A', { x: 5, z: 5 }],
        ['B', { x: -5, z: 5 }],
      ]),
      story: { sndRound: null, sndSites: null, sndPlantedSite: null, sndBombDropPos: null },
      player: { position: { x: 0, z: 0 }, alive: true },
      interactKey: 'E',
    });
    expect(view.objectiveMarkers?.map((m) => m.tone)).toEqual(['enemy', 'neutral']);
    expect(view.sndPrompt).toBeUndefined();
  });
});
