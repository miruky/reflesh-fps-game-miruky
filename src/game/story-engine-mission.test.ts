import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { tuningFor, type Bot, type BotKind, type BotTier, type BotTuning } from './bot';
import { missionById, type BossPhase, type MissionDef } from './campaign';
import { PLAYER_FEET_OFFSET } from './match-contracts';
import { ENEMY_TEAM, PLAYER_TEAM } from './modes';
import { applyCampaignMission, emptyProfile, type MatchSummary } from './progression';
import { StoryEngine, type StoryHost } from './story-engine';

// ミッション進行(護衛/回収/黒雷柱/転移/波の出現)の単体テスト。敵と自分は必要な面だけ持つ

const BASE: MatchSummary = {
  won: false,
  rated: false,
  kills: 0,
  deaths: 0,
  headshots: 0,
  shotsFired: 0,
  shotsHit: 0,
  captures: 0,
  bestStreak: 0,
  weaponKills: {},
  unlockedMedals: [],
  medalCounts: {},
  medalXp: 0,
};

interface FakeBot {
  bot: Bot;
  pos: THREE.Vector3;
}

function fakeBot(name: string, spawn: THREE.Vector3, team: number, tuning: BotTuning, tier: BotTier, kind: BotKind): FakeBot {
  const pos = spawn.clone();
  const bot = {
    name,
    team,
    tier,
    kind,
    tuning,
    alive: true,
    hp: tuning.maxHp,
    maxHp: tuning.maxHp,
    spotAwareness: 0,
    hordeRank: 99,
    alertPos: null,
    escortWaypoints: null,
    bossPhaseFlags: { blackSlash: false, blink: false, pillars: false },
    get position() {
      return pos.clone();
    },
    headPosition: () => pos.clone().add(new THREE.Vector3(0, 0.88, 0)),
    takeDamage(amount: number) {
      bot.hp -= amount;
      bot.alive = bot.hp > 0;
      return !bot.alive;
    },
    blinkTo: vi.fn(),
    applyBossPhase: vi.fn(),
    setBossPhaseFlags(flags: Partial<Bot['bossPhaseFlags']>) {
      Object.assign(bot.bossPhaseFlags, flags);
    },
  };
  return { bot: bot as unknown as Bot, pos };
}

function makeGame(mission: MissionDef) {
  const bots: Bot[] = [];
  const spawned: FakeBot[] = [];
  const playerPos = new THREE.Vector3(0, PLAYER_FEET_OFFSET, 0);
  const player = {
    alive: true,
    yaw: 0,
    hp: 300,
    maxHp: 300,
    get position() {
      return playerPos.clone();
    },
    takeDamage(amount: number) {
      player.hp -= amount;
      return player.hp <= 0;
    },
  };
  const pressed = { interact: false };
  const silent = new Proxy({}, { get: () => () => undefined });
  const host = {
    player,
    sounds: silent,
    bots,
    mission,
    modifierSet: new Set<string>(),
    scene: new THREE.Scene(),
    config: { stage: { size: 68 } },
    input: { isDown: () => false, wasPressed: () => pressed.interact },
    effects: silent,
    tracker: silent,
    colors: { ally: 0, enemy: 0 },
    botSpawns: [0, 1, 2, 3, 4, 5].map((i) => new THREE.Vector3(-20 + i * 8, 0, 24)),
    playerSpawns: [new THREE.Vector3(0, 0, -28), new THREE.Vector3(3, 0, -28)],
    announcements: [],
    feed: [] as unknown[],
    incoming: [],
    weapons: [],
    darkSlashWaves: [],
    tookDamage: false,
    spawnBot: (name: string, spawn: THREE.Vector3, _c: number, team: number, tuning: BotTuning, tier: BotTier, kind: BotKind) => {
      const made = fakeBot(name, spawn, team, tuning, tier, kind);
      spawned.push(made);
      bots.push(made.bot);
      return made.bot;
    },
    aliveEnemyCount: () => bots.filter((b) => b.alive && b.team === ENEMY_TEAM).length,
    notePlayerDeath: vi.fn(),
    addShake: vi.fn(),
    emitMedals: vi.fn(),
    incomingAngle: () => 0,
    groundAt: () => 0 as number | null,
    hasStandingRoom: () => true,
    nearestOpen: () => null,
  };
  const engine = new StoryEngine(host as unknown as StoryHost);
  engine.setupMission(mission);
  const step = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) engine.updateMission(1 / 60);
  };
  return { engine, host, player, playerPos, pressed, spawned, step };
}

const ESCORT = missionById('c9m4-ash-escort')!;

describe('護衛', () => {
  const ally = (game: ReturnType<typeof makeGame>) => game.spawned.find((s) => s.bot.team === PLAYER_TEAM)!;

  it('目的地に着いただけでは勝たず、130秒護衛しきって勝つ', () => {
    const game = makeGame(ESCORT);
    ally(game).pos.copy(game.engine.escortGoal!);
    game.step(12);
    expect(game.engine.missionOutcome).toBe('pending');
    game.step(119);
    expect(game.engine.missionOutcome).toBe('won');
  });

  it('護衛対象が倒れたら失敗', () => {
    const game = makeGame(ESCORT);
    ally(game).bot.takeDamage(9999);
    game.step(0.1);
    expect(game.engine.missionOutcome).toBe('lost');
  });

  it('燼骸は近い方を狙い、護衛対象への爪はプレイヤーに通らない', () => {
    const game = makeGame(ESCORT);
    const escort = ally(game);
    const zombie = game.spawned.find((s) => s.bot.kind === 'zombie')!;
    const playerEye = new THREE.Vector3(0, 1.6, 0);

    zombie.pos.copy(escort.pos).add(new THREE.Vector3(0.9, 0, 0));
    expect(game.engine.meleeTargetEye(zombie.bot, playerEye)).toEqual(escort.bot.headPosition());
    const before = escort.bot.hp;
    expect(game.engine.escortMelee(zombie.bot)).toBe(true);
    expect(escort.bot.hp).toBeLessThan(before);
    // 間を置かずに重ねて削らない
    const once = escort.bot.hp;
    expect(game.engine.escortMelee(zombie.bot)).toBe(true);
    expect(escort.bot.hp).toBe(once);

    zombie.pos.copy(game.playerPos).add(new THREE.Vector3(0.9, 0, 0));
    expect(game.engine.meleeTargetEye(zombie.bot, playerEye)).toBe(playerEye);
    expect(game.engine.escortMelee(zombie.bot)).toBe(false);
  });

  it('130秒守り切ると時間の★が付く', () => {
    const game = makeGame(ESCORT);
    game.step(130.1);
    game.engine.reloads = 1; // 挑戦の★を外して時間の★だけを見る
    const summary = game.engine.missionSummary(BASE);
    expect(summary.timeS).toBeGreaterThan(ESCORT.parTimeS);
    expect(applyCampaignMission(emptyProfile(), summary).stars).toBe(2);
  });
});

describe('リロード回数', () => {
  it('要約に必ず入り、数えた分だけ増える', () => {
    for (const id of ['c2m4-fuel-line', 'c9m3-relic-salvage']) {
      const game = makeGame(missionById(id)!);
      expect(game.engine.missionSummary(BASE).reloads).toBe(0);
      game.engine.reloads += 1;
      expect(game.engine.missionSummary(BASE).reloads).toBe(1);
    }
  });
});

describe('回収', () => {
  it('届く所でだけ案内が出て、拾うと光の柱も消える', () => {
    const game = makeGame(missionById('c9m3-relic-salvage')!);
    const item = game.engine.collectItems[0]!;
    expect(game.engine.interactPrompt()).toBeNull();
    game.playerPos.set(item.pos.x + 1.5, PLAYER_FEET_OFFSET, item.pos.z);
    expect(game.engine.interactPrompt()).not.toBeNull();
    expect(item.beacon.parent).toBe(game.host.scene);
    game.pressed.interact = true;
    game.step(1 / 60);
    expect(game.engine.missionCollected).toBe(1);
    expect(item.beacon.parent).toBeNull();
    expect(item.mesh.parent).toBeNull();
    expect(game.engine.interactPrompt()).toBeNull();
  });
});

describe('ボスの黒雷柱と転移', () => {
  const PHASES: BossPhase[] = [{ hp01: 1, pillars: true }];

  function pillarFight() {
    const game = makeGame(missionById('c10m6-kurogane-throne')!);
    const boss = fakeBot('黒雷帝クロガネ', new THREE.Vector3(0, 0, 10), ENEMY_TEAM, tuningFor('boss', 'hard'), 'boss', 'master');
    game.host.bots.push(boss.bot);
    game.engine.armBossPhases(boss.bot, PHASES);
    // 柱をプレイヤーの真下に出す
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds * 60); i += 1) game.engine.updateBossPhases(1 / 60);
    };
    return { ...game, boss, run };
  }

  it('予告の間は減らず、落ちた時に輪の中なら減る', () => {
    const fight = pillarFight();
    fight.run(0.5);
    expect(fight.player.hp).toBe(300);
    fight.run(0.6);
    expect(fight.player.hp).toBe(240);
    vi.restoreAllMocks();
  });

  it('予告の間に輪の外へ出れば当たらない', () => {
    const fight = pillarFight();
    fight.run(0.5);
    fight.playerPos.x += 3;
    fight.run(0.6);
    expect(fight.player.hp).toBe(300);
    vi.restoreAllMocks();
  });

  it('ボスを倒した後の柱は落ちない', () => {
    const fight = pillarFight();
    const empty = fight.host.scene.children.length;
    fight.run(0.5);
    expect(fight.host.scene.children.length).toBe(empty + 1);
    fight.boss.bot.takeDamage(1e6);
    fight.run(1);
    expect(fight.player.hp).toBe(300);
    expect(fight.host.scene.children.length).toBe(empty);
    vi.restoreAllMocks();
  });

  it('足場の無い側へは転移せず、次の候補に立つ', () => {
    const fight = pillarFight();
    fight.engine.armBossPhases(fight.boss.bot, [{ hp01: 1, blink: true }]);
    // yaw=0 の右は +x
    fight.host.groundAt = ((x: number) => (x > 0 ? null : 0)) as () => number | null;
    fight.run(1 / 60);
    expect(fight.boss.bot.blinkTo).toHaveBeenCalledWith(-6, 0, 0);
    vi.restoreAllMocks();
  });
});

describe('波と砲台', () => {
  it('防衛ミッションの最初の敵は砲台に重ならない', () => {
    const game = makeGame(missionById('c1m4-armory-hold')!);
    const turrets = game.spawned.filter((s) => s.bot.kind === 'turret');
    const enemies = game.spawned.filter((s) => s.bot.kind !== 'turret');
    expect(turrets.length).toBe(2);
    expect(enemies.length).toBeGreaterThan(0);
    for (const e of enemies) {
      for (const t of turrets) expect(e.pos.distanceTo(t.pos)).toBeGreaterThanOrEqual(1.5);
    }
  });
});

describe('ボスラッシュの守護機', () => {
  it('4体がそれぞれの名前で出る', () => {
    const mission = missionById('c10m5-guardian-gauntlet')!;
    const names = mission.waves.flatMap((w) => w.enemies.filter((g) => g.tier === 'boss').map((g) => g.name));
    expect(new Set(names).size).toBe(4);
    expect(names.every((n) => !!n && !n.includes('クロガネ'))).toBe(true);
  });
});
