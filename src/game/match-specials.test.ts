// ストリーク/番人/RC-XD/補給箱/ブリンクの挙動テスト。
// 実 Match は WebGL を要するので、prototype を持つ素のオブジェクトに必要な状態だけを載せて
// 実メソッドを走らせる(物理は実 Rapier)。
import { beforeAll, describe, expect, it, vi } from 'vitest';
import RAPIER from '../sim';
import * as THREE from 'three';
import { Match } from './match';
import { CaptureCredit } from './match-outcome';
import { ENEMY_TEAM, PLAYER_TEAM, ScoreBoard } from './modes';
import { StreakManager } from './scorestreaks';

beforeAll(async () => {
  await RAPIER.init();
});

const DT = 1 / 60;
type Fields = Record<string, unknown>;

function fakeMatch(fields: Fields): Fields {
  const m = Object.create(Match.prototype) as Fields;
  // activeWeapon のように prototype 側が getter の名前もあるので、代入せず定義する
  // 爆発の見た目は、床や壁を探す光線とカメラが要るので省く
  for (const [key, value] of Object.entries<unknown>({ groundBelow: () => null, blastFx: () => undefined, splashWall: () => undefined, ...fields })) {
    Object.defineProperty(m, key, { value, writable: true, enumerable: true, configurable: true });
  }
  return m;
}

function call(m: Fields, name: string, ...args: unknown[]): unknown {
  return (m[name] as (...a: unknown[]) => unknown).apply(m, args);
}

// どのメソッドを呼んでも何もしない代役(音・演出)
function silent(): unknown {
  // 入れ子(effects.combat など)の先も、同じ代役にする
  const quiet: unknown = new Proxy(() => undefined, { get: () => quiet });
  return quiet;
}

/** 床+指定の箱だけのワールド。箱は [中心x,y,z, 半幅x,y,z] */
function terrain(boxes: Array<[number, number, number, number, number, number]> = []): {
  physics: RAPIER.World;
  tags: Map<number, { kind: 'world' }>;
} {
  const physics = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const tags = new Map<number, { kind: 'world' }>();
  for (const [x, y, z, hx, hy, hz] of [[0, -1, 0, 60, 1, 60] as const, ...boxes]) {
    const c = physics.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z));
    tags.set(c.handle, { kind: 'world' });
  }
  physics.step();
  return { physics, tags };
}

function insideBox(p: { x: number; z: number }, x: number, z: number, half: number): boolean {
  return Math.abs(p.x - x) < half && Math.abs(p.z - z) < half;
}

// updateStreaks が読むものを一式そろえる。held は押しっぱなしの操作名、fire は左クリック
function streakMatch(extra: Fields = {}): Fields & { held: Set<string>; mouse: { fire: boolean } } {
  const held = new Set<string>();
  const mouse = { fire: false };
  const m = fakeMatch({
    held,
    mouse,
    input: {
      locked: true,
      isDown: (a: string) => held.has(a),
      wasPressed: () => false,
      adsPressed: () => false,
      fireDown: () => mouse.fire,
    },
    settings: { announcerVolume: 1 },
    config: { mode: 'tdm' },
    player: { alive: true, hp: 100, yaw: 0, position: new THREE.Vector3(0, 0.95, 0) },
    activeWeapon: { def: { id: 'kaede-ar' } },
    viewModel: silent(),
    sounds: silent(),
    effects: silent(),
    streakCraft: silent(),
    scene: new THREE.Scene(),
    bots: [],
    announcements: [],
    scoreEvents: [],
    scores: new ScoreBoard(40),
    streakManager: new StreakManager(),
    elapsed: 0,
    uavTimer: 0,
    uavEnemySnap: [],
    cauavTimer: 0,
    hkEntities: [],
    lightningQueue: [],
    streakTurretExpiry: new Map<number, number>(),
    carePackageCrates: [],
    rcxdActive: false,
    rcxdTimer: 0,
    rcxdYaw: 0,
    rcxdVelY: 0,
    rcxdPos: new THREE.Vector3(),
    panAndDistance: () => ({ pan: 0, distance: 1 }),
    explosionReaches: () => true,
    // 下向きのレイは y=0 の床に当たる
    castRay: (origin: THREE.Vector3, dir: THREE.Vector3, max: number) =>
      dir.y < 0 && origin.y <= max ? { toi: origin.y } : null,
    ...extra,
  });
  return m as Fields & { held: Set<string>; mouse: { fire: boolean } };
}

const ticks = (m: Fields, n: number): void => {
  for (let i = 0; i < n; i += 1) call(m, 'updateStreaks', DT);
};

describe('補給箱の+500', () => {
  it('チームの得点は増やさず、ストリークの点として入る', () => {
    const interact = { once: true };
    const m = streakMatch({
      carePackageCrates: [
        { landed: true, pos: new THREE.Vector3(0, 0, 0), openTimer: 30, view: {} },
      ],
    });
    (m.input as { wasPressed: (a: string) => boolean }).wasPressed = (a) => a === 'interact' && interact.once;
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.9);
    ticks(m, 1);
    roll.mockRestore();
    const scores = m.scores as ScoreBoard;
    expect(scores.get(PLAYER_TEAM)).toBe(0);
    expect(scores.winner()).toBeNull();
    expect((m.streakManager as StreakManager).state.progress).toBe(500);
    expect(m.announcements).toContain('RC-XD READY');
    expect((m.carePackageCrates as unknown[]).length).toBe(0);
  });
});

describe('RC-XD', () => {
  it('右入力で右へ曲がる', () => {
    const m = streakMatch({ rcxdActive: true, rcxdTimer: 30, rcxdPos: new THREE.Vector3(0, 0.09, 0) });
    m.held.add('forward');
    m.held.add('right');
    ticks(m, 30);
    // yaw=0 の車の右は +x
    expect((m.rcxdPos as THREE.Vector3).x).toBeGreaterThan(0.5);
  });

  it('射撃を押したまま出しても起爆せず、離して押し直すと起爆する', () => {
    const m = streakMatch();
    m.mouse.fire = true;
    call(m, 'spawnRcxd');
    ticks(m, 30);
    expect(m.rcxdActive).toBe(true);
    m.mouse.fire = false;
    ticks(m, 1);
    m.mouse.fire = true;
    ticks(m, 1);
    expect(m.rcxdActive).toBe(false);
    // 起爆に使ったクリックを押し続けても銃は撃たない
    ticks(m, 5);
    expect(call(m, 'triggerDown')).toBe(false);
    m.mouse.fire = false;
    ticks(m, 1);
    m.mouse.fire = true;
    expect(call(m, 'triggerDown')).toBe(true);
  });

  it('縁を越えたら下の床まで落ち、平らな床では高さが変わらない', () => {
    // x<0 は高さ5.85の台、x>=0 は地面
    const castRay = (origin: THREE.Vector3, dir: THREE.Vector3, max: number) => {
      const ground = origin.x < 0 ? 5.85 : 0;
      return dir.y < 0 && origin.y - ground <= max ? { toi: Math.max(0, origin.y - ground) } : null;
    };
    const over = streakMatch({ rcxdActive: true, rcxdTimer: 30, rcxdPos: new THREE.Vector3(0.5, 5.94, 0), castRay });
    ticks(over, 120);
    expect((over.rcxdPos as THREE.Vector3).y).toBeCloseTo(0.09, 2);
    const flat = streakMatch({ rcxdActive: true, rcxdTimer: 30, rcxdPos: new THREE.Vector3(-3, 5.94, 0), castRay });
    ticks(flat, 120);
    expect((flat.rcxdPos as THREE.Vector3).y).toBeCloseTo(5.94, 2);
  });
});

describe('ハンターキラー', () => {
  const missile = () => ({
    view: 0,
    pos: new THREE.Vector3(0, 8, 0),
    vel: new THREE.Vector3(),
    targetUid: 1,
    targetLastPos: new THREE.Vector3(0, 1, -12),
    timer: 9,
    phase: 'dive',
  });
  const enemy = (uid: number, alive: boolean, x: number) => ({
    uid,
    alive,
    team: ENEMY_TEAM,
    kind: 'humanoid',
    position: new THREE.Vector3(x, 1, -12),
  });

  it('標的が先に倒れたら別の敵へ向かう', () => {
    const hk = missile();
    const m = streakMatch({ hkEntities: [hk], bots: [enemy(1, false, 0), enemy(2, true, 30)] });
    ticks(m, 3);
    expect(hk.targetUid).toBe(2);
    expect(hk.vel.x).toBeGreaterThan(0);
  });

  it('敵がいなければ最後の位置に着いた時点で消える', () => {
    const m = streakMatch({ hkEntities: [missile()], bots: [enemy(1, false, 0)] });
    ticks(m, 90); // 約14mを28m/s。時間切れ(9秒)より十分早い
    expect((m.hkEntities as unknown[]).length).toBe(0);
  });
});

describe('死亡中の特殊ウルト', () => {
  for (const [name, timer] of [
    ['updateShuraKourin', 'shuraKourinTimer'],
    ['updateBanjinKagemai', 'banjinKagemaiTimer'],
  ] as const) {
    it(`${name} は死亡で打ち切る`, () => {
      const applyBotDamage = vi.fn();
      const m = fakeMatch({
        [timer]: 4,
        shuraKourinDmgTimer: 0,
        banjinKagemaiDmgTimer: 0,
        player: { alive: false, eyePosition: new THREE.Vector3(0, 1.6, 0) },
        bots: [{ alive: true, team: ENEMY_TEAM, position: new THREE.Vector3(0, 1, -5) }],
        tags: new Map(),
        castRay: () => null,
        alertBots: () => undefined,
        applyBotDamage,
      });
      call(m, name, DT);
      expect(applyBotDamage).not.toHaveBeenCalled();
      expect(m[timer]).toBe(0);
    });
  }
});

describe('番人は人として数えない', () => {
  const soldier = (over: Fields = {}) => ({
    uid: 5,
    name: 'アサギ',
    team: ENEMY_TEAM,
    kind: 'humanoid',
    tier: 'normal',
    alive: true,
    kills: 0,
    deaths: 0,
    tuning: { damage: 30, viewDistM: 60 },
    position: new THREE.Vector3(0, 1, -5),
    takeDamage: () => true,
    ...over,
  });
  const turret = (over: Fields = {}) =>
    soldier({ uid: 9, name: 'センサータレット', team: PLAYER_TEAM, kind: 'turret', ...over });

  function shootingMatch(mode: string, victim: Fields, extra: Fields = {}): Fields {
    return fakeMatch({
      config: { mode },
      mission: null,
      bots: [victim],
      story: { missionKills: 0, missionBossKills: 0 },
      player: { alive: false, kills: 0, position: new THREE.Vector3() },
      effects: silent(),
      sounds: silent(),
      tracker: silent(),
      killcam: silent(),
      duel: silent(),
      colors: {},
      elapsed: 1,
      scores: new ScoreBoard(20),
      feed: [],
      kcState: null,
      ggState: null,
      _fireBlips: [],
      _fireBlipLastT: new Map(),
      tags: new Map([[1, { kind: 'bot', bot: victim, part: 'body' }]]),
      castRayWithNormal: () => ({ collider: { handle: 1 }, toi: 5 }),
      camera: new THREE.PerspectiveCamera(),
      panAndDistance: () => ({ pan: 0, distance: 1 }),
      isBehindPlayer: () => false,
      recordCombatPos: () => undefined,
      botDeathFx: () => undefined,
      ...extra,
    });
  }
  const shoot = (m: Fields, shooter: unknown) =>
    call(m, 'botShoot', shooter, new THREE.Vector3(), new THREE.Vector3(0, 0, -1));

  it('番人の撃破は置いた本人の撃破になり、個人戦の得点と順位がそろう', () => {
    const sentry = turret();
    const m = shootingMatch('ffa', soldier({ team: 3 }));
    shoot(m, sentry);
    expect((m.player as { kills: number }).kills).toBe(1);
    expect(sentry.kills).toBe(0);
    expect((m.scores as ScoreBoard).get(PLAYER_TEAM)).toBe(1);
  });

  it('番人を壊した敵には撃破も得点も付かない', () => {
    const enemy = soldier();
    const m = shootingMatch('tdm', turret());
    shoot(m, enemy);
    expect(enemy.kills).toBe(0);
    expect((m.scores as ScoreBoard).get(ENEMY_TEAM)).toBe(0);
    expect((m.feed as unknown[]).length).toBe(1);
  });

  it('番人が倒した敵も撃破目標に入る(ボスはボス数にも)', () => {
    const m = shootingMatch('tdm', soldier({ tier: 'boss' }), { mission: {} });
    shoot(m, turret());
    expect(m.story).toEqual({ missionKills: 1, missionBossKills: 1 });
  });

  it('順位表に番人の行を出さない', () => {
    const m = fakeMatch({
      config: { mode: 'tdm' },
      over: true,
      elapsed: 0,
      player: { kills: 1, deaths: 0 },
      bots: [soldier(), turret({ deaths: 1 })],
    });
    const rows = call(m, 'scoreboard') as Array<{ name: string }>;
    expect(rows.map((r) => r.name)).not.toContain('センサータレット');
    expect(rows).toHaveLength(2);
  });

  it('個人戦の相手首位に自分の番人(=自分の得点)を混ぜない', () => {
    const scores = new ScoreBoard(20);
    scores.add(PLAYER_TEAM, 7);
    scores.add(3, 2);
    const m = fakeMatch({ modeDef: { teamBased: false }, scores, bots: [soldier({ team: 3 }), turret()] });
    expect(call(m, 'enemyTopScore')).toBe(2);
  });

  it('ハードポイントと拠点の人数に入らない', () => {
    const seen: number[] = [];
    const center = new THREE.Vector3(0, 0, -5);
    const m = fakeMatch({
      player: { alive: false, position: new THREE.Vector3(50, 1, 50) },
      bots: [turret()],
      hardpointState: {
        currentZoneIndex: 0,
        update: (_dt: number, presence: Map<number, number>) => {
          seen.push(presence.size);
          return { points: new Map() };
        },
        snapshot: () => ({ contested: false, owner: null }),
      },
      hardpointZonePositions: [center],
      hardpointRing: null,
      hpCredit: new CaptureCredit(),
      domination: {
        zones: [{ id: 'A' }],
        update: (_dt: number, presence: Map<string, Map<number, number>>) => {
          seen.push(presence.get('A')!.size);
          return new Map();
        },
      },
      zoneCenters: new Map([['A', center]]),
      zoneRings: new Map(),
      zoneFlags: new Map(),
      scores: new ScoreBoard(100),
    });
    call(m, 'updateHardpoint', DT);
    call(m, 'updateZones', DT);
    expect(seen).toEqual([0, 0]);
  });

  it('ドッグタグを回収しない', () => {
    const tryCollect = vi.fn(() => null);
    const m = fakeMatch({
      player: { alive: false },
      bots: [turret()],
      kcState: { pruneExpired: () => [], tryCollect },
      kcDogTagEntities: [],
      elapsed: 0,
    });
    call(m, 'updateKillConfirm', DT);
    expect(tryCollect).not.toHaveBeenCalled();
  });
});

describe('置き場所の地形チェック', () => {
  const body = () => new THREE.Vector3(0, 1, 0); // 立っている体の中心(床と0.05mのすき間が空く)

  // 前方(-z)へブリンクした時の終点
  function blinkEnd(
    boxes: Array<[number, number, number, number, number, number]>,
    forward = new THREE.Vector3(0, 0, -1),
  ): { x: number; y: number; z: number } {
    const moved = vi.fn();
    const m = fakeMatch({
      ...terrain(boxes),
      player: {
        alive: true,
        yaw: 0,
        position: body(),
        eyePosition: new THREE.Vector3(0, 1.65, 0),
        body: Object.assign(new RAPIER.World({ x: 0, y: 0, z: 0 }).createRigidBody(RAPIER.RigidBodyDesc.fixed()), {
          setTranslation: moved,
        }),
      },
      darkEmperorTimer: 0,
      activeWeapon: { def: { tracerColor: 0xffffff } },
      cameraForward: () => forward.clone(),
      activeKit: () => 'none',
      elapsed: 0,
      effects: silent(),
      sounds: silent(),
      tracker: silent(),
      viewModel: silent(),
      addShake: () => undefined,
      haptic: () => undefined,
      alertBots: () => undefined,
      bots: [],
    });
    call(m, 'doBlinkStrike');
    return moved.mock.calls[0]![0] as { x: number; y: number; z: number };
  }

  it('低い箱へのブリンクは箱の手前で止まる', () => {
    // 高さ0.9mの小箱の中心が、ちょうど終点(7m先)
    const end = blinkEnd([[0, 0.45, -7, 0.3, 0.45, 0.3]]);
    // 体の半径0.3が箱(半幅0.3)に重ならない
    expect(insideBox(end, 0, -7, 0.55)).toBe(false);
    expect(end.z).toBeLessThan(-5);
    expect(end.y).toBeCloseTo(1, 2);
  });

  it('歩いて上がれる段差の床へは、縁で止まらず上に乗る', () => {
    // z=-2 から先が高さ0.35mの床
    const end = blinkEnd([[0, 0.175, -12, 5, 0.175, 10]]);
    expect(end.z).toBeCloseTo(-7, 2);
    expect(end.y).toBeCloseTo(1.35, 2);
  });

  it('壁沿いに斜めに寄るブリンクは、壁の中にも手前にも戻らず壁ぎわに着く', () => {
    // 壁の面は x=0.45。20度の角度で寄る
    const a = (20 * Math.PI) / 180;
    const end = blinkEnd([[1.45, 3, -10, 1, 3, 20]], new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)));
    expect(0.45 - end.x).toBeGreaterThan(0.3);
    expect(end.z).toBeLessThan(-0.7);
  });

  function crateAfterThrow(boxes: Array<[number, number, number, number, number, number]>): THREE.Vector3 {
    const m = streakMatch({
      ...terrain(boxes),
      player: { alive: true, yaw: 0, position: body() },
    });
    delete m.castRay;
    call(m, 'spawnCarePackage');
    return (m.carePackageCrates as Array<{ pos: THREE.Vector3 }>)[0]!.pos;
  }

  it('壁の手前で壁向きに呼んだ箱は壁の手前の床に落ちる', () => {
    const pos = crateAfterThrow([[0, 3, -1.4, 5, 3, 0.2]]); // 壁の面は z=-1.2
    expect(pos.z).toBeGreaterThan(-1.2);
    expect(pos.y).toBeCloseTo(0, 2);
  });

  it('開けた場所では8m先の床に落ちる', () => {
    const pos = crateAfterThrow([]);
    expect(pos.z).toBeCloseTo(-8, 2);
    expect(pos.y).toBeCloseTo(0, 2);
  });

  it('屋根の下で呼んだ箱は屋根に乗らない', () => {
    const pos = crateAfterThrow([[0, 4, -8, 4, 0.2, 4]]);
    expect(pos.y).toBeCloseTo(0, 2);
  });

  it('壁向きに出したRC-XDは壁の手前の床に出る', () => {
    const m = streakMatch({
      ...terrain([[0, 3, -1.4, 5, 3, 0.2]]), // 壁の面は z=-1.2
      player: { alive: true, yaw: 0, position: body() },
    });
    delete m.castRay;
    call(m, 'spawnRcxd');
    ticks(m, 30);
    const pos = m.rcxdPos as THREE.Vector3;
    expect(pos.z).toBeGreaterThan(-1.2);
    expect(pos.y).toBeCloseTo(0.09, 2);
  });

  function deployTurret(boxes: Array<[number, number, number, number, number, number]>): {
    spawnBot: ReturnType<typeof vi.fn>;
    manager: StreakManager;
  } {
    const spawnBot = vi.fn(() => ({ uid: 1 }));
    const manager = new StreakManager();
    const m = streakMatch({
      ...terrain(boxes),
      player: { alive: true, yaw: 0, position: body() },
      colors: { ally: 0 },
      config: { mode: 'tdm', difficulty: 'normal' },
      streakManager: manager,
      spawnBot,
    });
    delete m.castRay;
    call(m, 'activateStreak', 6, 1);
    return { spawnBot, manager };
  }

  it('壁向きの番人は壁や箱の外に置く', () => {
    const { spawnBot } = deployTurret([[0, 3, -1.4, 5, 3, 0.2]]);
    const at = (spawnBot.mock.calls[0] as unknown[])[1] as THREE.Vector3;
    expect(at.z).toBeGreaterThan(-1.2 + 0.35);
    expect(at.y).toBeCloseTo(0.05, 2);
  });

  it('どこにも置けなければストリークを戻す', () => {
    // 四方を0.8mの距離で囲む
    const { spawnBot, manager } = deployTurret([
      [0, 2, -1, 3, 2, 0.2],
      [0, 2, 1, 3, 2, 0.2],
      [-1, 2, 0, 0.2, 2, 3],
      [1, 2, 0, 0.2, 2, 3],
    ]);
    expect(spawnBot).not.toHaveBeenCalled();
    expect(manager.state.banked[6]).toBe(true);
  });
});

describe('撃破のメダル判定へ渡す値', () => {
  function killCtx(srcClass: string | null, kills = 0, turretKills = 0): { weaponClass: unknown; matchKillCount: unknown } {
    const onKill = vi.fn();
    const bot = {
      uid: 5,
      name: 'アサギ',
      team: ENEMY_TEAM,
      kind: 'humanoid',
      tier: 'normal',
      hp: 100,
      maxHp: 100,
      position: new THREE.Vector3(0, 1, -5),
      facing: () => new THREE.Vector3(0, 0, 1),
      takeDamage: () => true,
    };
    const m = fakeMatch({
      config: { mode: 'training' },
      mission: null,
      story: {},
      settings: { reduceMotion: true, announcerVolume: 1 },
      player: {
        alive: true,
        kills,
        streak: 0,
        hp: 100,
        maxHp: 100,
        position: new THREE.Vector3(0, 1, 0),
        eyePosition: new THREE.Vector3(0, 1.6, 0),
      },
      activeWeapon: { def: { scope: false, pellets: 1 }, adsProgress: 0 },
      tracker: { onKill },
      effects: silent(),
      sounds: silent(),
      killcam: silent(),
      duel: silent(),
      scores: new ScoreBoard(20),
      kcState: null,
      exoticDamageBoost: 1,
      damageNumbers: [],
      hits: [],
      feed: [],
      scoreEvents: [],
      playerWeaponKills: {},
      playerKillsByWeapon: {},
      playerHsByWeapon: {},
      hitFreezeS: 0,
      maxKillDistM: 0,
      bestStreak: 0,
      ultCharge: 0,
      ultActive: 0,
      darkEmperorTimer: 0,
      raiteiMode: false,
      kokuraiteiMode: false,
      lastAdsStartMs: 0,
      lastBlinkElapsed: 0,
      elapsed: 1,
      haptic: () => undefined,
      botDeathFx: () => undefined,
      emitMedals: () => undefined,
      recordCombatPos: () => undefined,
      bots: [bot],
      turretKills,
    });
    call(m, 'applyBotDamage', bot, 200, new THREE.Vector3(), false, '近接', false, false, srcClass);
    return onKill.mock.calls[0]![0] as { weaponClass: unknown; matchKillCount: unknown };
  }

  it('銃以外は武器クラス無しで渡し、銃はそのクラスを渡す', () => {
    expect(killCtx(null).weaponClass).toBeNull();
    expect(killCtx('ar').weaponClass).toBe('ar');
  });

  it('試合の撃破数には番人の撃破を混ぜない', () => {
    // 自分52+番人3の55撃破から、もう1体倒す
    expect(killCtx('ar', 55, 3).matchKillCount).toBe(53);
  });
});
