// S&D で番人が「人」に混ざらないこと(ラウンド持ち越し・全滅判定・爆弾・撃破目標)。
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { Bot } from './bot';
import type { MissionDef } from './campaign';
import { ENEMY_TEAM, PLAYER_TEAM } from './modes';
import { SndMatch, SndRound, makeSndSites } from './snd';
import { StoryEngine, type StoryHost } from './story-engine';

function makeBot(kind: string, team: number, uid: number) {
  const bot = {
    uid,
    kind,
    team,
    alive: true,
    respawnIn: 0,
    position: new THREE.Vector3(),
    respawnAt: vi.fn(() => {
      bot.alive = true;
    }),
    takeDamage: vi.fn(() => {
      bot.alive = false;
      return true;
    }),
  };
  return bot;
}

function makeEngine(bots: ReturnType<typeof makeBot>[], over: Partial<StoryHost> = {}) {
  const host = {
    player: { alive: true, position: new THREE.Vector3(999, 0, 999), respawnAt: vi.fn(), respawnIn: 0 },
    sounds: new Proxy({}, { get: () => () => undefined }),
    bots: bots as unknown as Bot[],
    mission: null,
    config: { stage: { size: 100 } },
    hasStandingRoom: () => true,
    nearestOpen: () => null,
    scene: new THREE.Scene(),
    input: { isDown: () => false, wasPressed: () => false },
    playerSpawns: [new THREE.Vector3(-20, 0, 0)],
    botSpawns: [new THREE.Vector3(20, 0, 0)],
    announcements: [],
    weapons: [],
    activeWeapon: { raise: () => undefined },
    streakManager: { resetAll: vi.fn() },
    resetRoundStreaks: vi.fn(),
    refillGrenades: () => undefined,
    ultCharge: 0,
    ultReadyNotified: false,
    deathVeil: 0,
    ...over,
  } as unknown as StoryHost;
  const engine = new StoryEngine(host);
  engine.sndMatch = new SndMatch(PLAYER_TEAM);
  engine.sndRound = new SndRound(PLAYER_TEAM);
  engine.sndSites = makeSndSites({ x: -10, z: 5 }, { x: 10, z: -5 });
  return { engine, host };
}

describe('S&D の番人', () => {
  it('次のラウンドへ持ち越さず、設置物の片付けも呼ぶ', () => {
    const ally = makeBot('humanoid', PLAYER_TEAM, 1);
    const enemy = makeBot('humanoid', ENEMY_TEAM, 2);
    const standing = makeBot('turret', PLAYER_TEAM, 3);
    const broken = makeBot('turret', PLAYER_TEAM, 4);
    broken.alive = false;
    const { engine, host } = makeEngine([ally, enemy, standing, broken]);
    engine.startSndRound(false);
    expect(standing.alive).toBe(false);
    expect(broken.respawnAt).not.toHaveBeenCalled();
    expect(standing.respawnAt).not.toHaveBeenCalled();
    expect(ally.respawnAt).toHaveBeenCalledTimes(1);
    expect(host.resetRoundStreaks).toHaveBeenCalled();
  });

  it('番人だけが残ったら全滅と数える', () => {
    const { engine, host } = makeEngine([makeBot('turret', PLAYER_TEAM, 3)]);
    (host.player as { alive: boolean }).alive = false;
    expect(engine.sndTeamAliveCount(PLAYER_TEAM)).toBe(0);
  });

  it('落ちた爆弾を番人は拾わない', () => {
    const sentry = makeBot('turret', PLAYER_TEAM, 3);
    const { engine } = makeEngine([sentry, makeBot('humanoid', ENEMY_TEAM, 2)]);
    engine.sndRound!.update(5.1); // buy→live
    engine.sndBombDropPos = sentry.position.clone();
    engine.updateSnd(1 / 60);
    expect(engine.sndRound!.carrierUid).toBeNull();
  });
});

describe('撃破目標', () => {
  const mission = {
    id: 'c5m2-test',
    objective: { kind: 'eliminate-count', count: 12, label: '敵を倒せ' },
    waves: [],
    durationS: 300,
  } as unknown as MissionDef;

  it('数が足りなくても、敵が残っていなければ達成にする', () => {
    const { engine } = makeEngine([], {
      mission,
      modifierSet: new Set<string>(),
      aliveEnemyCount: () => 0,
      tracker: { emitManual: () => undefined } as unknown as StoryHost['tracker'],
      emitMedals: () => undefined,
    });
    engine.missionKills = 10;
    engine.updateMission(1 / 60);
    expect(engine.missionOutcome).toBe('won');
  });
});
