import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LAST_ZOMBIE_PERK_KEY, readLastZombiePerk } from '../ui/menu-contracts';
import { applyAttachments } from './attachments';
import type { Bot } from './bot';
import { applyMatch, emptyProfile, type MatchSummary } from './progression';
import { Weapon, WEAPON_DEFS } from './weapons';
import { ZombieDirector, type ZombieHost } from './zombie-director';
import { SHELL_FRONT_REDUCTION, type ShopSlot } from './zombie-economy';
import { ROGUE_META_KEY } from './roguerun';

// 呼ばれるだけの音・演出は何でも受ける
const noop = <T>(): T => new Proxy({}, { get: () => () => undefined }) as T;

function makeHost(overrides: Record<string, unknown> = {}) {
  const player = {
    alive: true,
    hp: 100,
    maxHp: 100,
    yaw: 0,
    position: new THREE.Vector3(),
    eyePosition: new THREE.Vector3(0, 1.6, 0),
    takeDamage(d: number) {
      this.hp -= d;
      return this.hp <= 0;
    },
  };
  const pistol = (): Weapon => new Weapon(applyAttachments(WEAPON_DEFS['misago-pistol']!, []));
  const host = {
    player,
    weapons: [pistol(), pistol()] as [Weapon, Weapon],
    activeIndex: 0,
    get activeWeapon(): Weapon {
      return this.weapons[this.activeIndex]!;
    },
    config: { mode: 'zombie-test', difficulty: 'normal', stage: { size: 100 } } as Record<string, unknown>,
    sounds: noop(),
    effects: noop(),
    viewModel: noop(),
    tracker: noop(),
    settings: { graphicsQuality: 'low' },
    renderer: { capabilities: { isWebGL2: true } },
    input: { wasPressed: () => true },
    scene: new THREE.Scene(),
    announcements: [] as string[],
    moments: [],
    incoming: [] as number[],
    feed: [],
    bots: [] as Bot[],
    tags: new Map(),
    rand: () => 0.42,
    addShake: () => undefined,
    setTookDamage: () => undefined,
    setAdsLatch: () => undefined,
    emitMedals: () => undefined,
    incomingAngle: () => 0,
    notePlayerDeath: () => undefined,
    hurtPlayer: () => undefined,
    applyBotDamage: (() => false) as ZombieHost['applyBotDamage'],
    spawnBot: () => ({ uid: 1, tuning: { damage: 0 } }),
    castRay: () => null,
    snapToGround: () => 0,
    isInView: () => false,
    ...overrides,
  };
  return { host, director: new ZombieDirector(host as unknown as ZombieHost) };
}

// プレイヤーの足元に台を1つだけ置く
function standAt(director: ZombieDirector, slot: Partial<ShopSlot>): void {
  director.zombieShopLayout = { slots: [{ slotIndex: 0, cost: 0, ...slot } as ShopSlot] };
  director.zombieShopGroups.length = 0;
  director.zombieShopGroups.push(new THREE.Group());
}

function fakeStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('ヌークと変種の爆風', () => {
  function surround() {
    const { host, director } = makeHost();
    const bots = Array.from({ length: 7 }, (_, i) => ({
      uid: i,
      kind: 'zombie',
      tier: 'normal',
      alive: true,
      hp: 100,
      zombieVariant: i < 5 ? 'blast' : i === 5 ? 'miasma' : 'shell',
      position: new THREE.Vector3(1, 0, 0),
    }));
    host.bots.push(...(bots as unknown as Bot[]));
    // match.ts の applyBotDamage と同じく、盾持ちは正面の被弾を軽減し、倒れた変種は director へ死亡演出を頼む
    host.applyBotDamage = (bot, damage) => {
      const b = bot as unknown as (typeof bots)[number];
      if (!b.alive) return false;
      b.hp -= b.zombieVariant === 'shell' ? damage * (1 - SHELL_FRONT_REDUCTION) : damage;
      if (b.hp > 0) return false;
      b.alive = false;
      if (b.zombieVariant === 'blast') director.zombieVariantBlastExplode(b.position);
      else if (b.zombieVariant === 'miasma') director.zombieVariantMiasmaBurst(b.position);
      return true;
    };
    return { host, director, bots };
  }

  it('ヌークは盾持ちも含めて全滅させ、自爆個体に囲まれていてもHPは減らず、毒霧も残らない', () => {
    const { host, director, bots } = surround();
    director.zombieCollectPowerUp('nuke');
    expect(bots.every((b) => !b.alive)).toBe(true);
    expect(host.player.hp).toBe(100);
    expect(director.zombieMiasmaClouds).toHaveLength(0);
  });

  it('普通に倒した時の爆風では従来どおり減る', () => {
    const { host, bots } = surround();
    host.applyBotDamage(bots[0] as unknown as Bot, 1000, new THREE.Vector3(), false, 'テスト');
    expect(host.player.hp).toBeLessThan(100);
  });
});

describe('継承の守り札', () => {
  it('購入時に保存した値を readLastZombiePerk で読める', () => {
    const storage = fakeStorage();
    vi.stubGlobal('localStorage', storage);
    const { director } = makeHost();
    director.zombiePoints = 10000;
    standAt(director, { kind: 'perk-machine', perkId: 'juggernog', cost: 2500 });
    director.handleZombieInteract();
    expect(readLastZombiePerk(storage)).toBe('juggernog');
  });

  it('引用符なしで保存された値も読め、知らない文字列は読まない', () => {
    const storage = fakeStorage();
    storage.setItem(LAST_ZOMBIE_PERK_KEY, 'quick-revive');
    expect(readLastZombiePerk(storage)).toBe('quick-revive');
    storage.setItem(LAST_ZOMBIE_PERK_KEY, 'not-a-perk');
    expect(readLastZombiePerk(storage)).toBeNull();
  });

  it('引き継いだ自己復活は一覧に入らず、チャージが1だけ付く', () => {
    const { director } = makeHost();
    (director as unknown as { h: { config: Record<string, unknown> } }).h.config.carriedPerk = 'quick-revive';
    vi.spyOn(director, 'buildZombieShop').mockImplementation(() => undefined);
    director.setupZombie();
    expect(director.zombiePerkStacks.has('quick-revive')).toBe(false);
    expect(director.zombieQuickReviveCharges).toBe(1);
  });
});

describe('鍛神の段階は銃1本ごと', () => {
  function buyPapOnFirst() {
    const { host, director } = makeHost();
    director.zombiePoints = 100000;
    standAt(director, { kind: 'pack-a-punch' });
    director.handleZombieInteract();
    return { host, director };
  }

  it('同じ銃を2本持って片方を改造しても、もう片方の価格と威力は変わらない', () => {
    const { host, director } = buyPapOnFirst();
    const base = WEAPON_DEFS['misago-pistol']!.damage;
    expect(host.weapons[0].def.damage).toBeGreaterThan(base);
    host.activeIndex = 1;
    director.updateZombieShopProximity();
    expect(director.zombieShopPrompt?.label).toContain('改1');
    director.recomposeAllWeapons();
    expect(host.weapons[1].def.damage).toBe(base);
  });

  it('もう一方の枠で同じ銃を買うと未改造、構えている改造銃の再購入は段階を残す', () => {
    const { host, director } = buyPapOnFirst();
    host.activeIndex = 1;
    director.switchPrimaryWeapon('misago-pistol');
    expect(director.zombiePapTiers.get(host.weapons[1]) ?? 0).toBe(0);
    host.activeIndex = 0;
    director.switchPrimaryWeapon('misago-pistol');
    expect(director.zombiePapTiers.get(host.weapons[0])).toBe(1);
  });

  it('輪廻の境地4は開始の拳銃2本とも改1で始まる', () => {
    const storage = fakeStorage();
    storage.setItem(ROGUE_META_KEY, JSON.stringify({ totalRounds: 1e6, bestRound: 30 }));
    vi.stubGlobal('localStorage', storage);
    const { host, director } = makeHost();
    host.config.rogueRun = true;
    vi.spyOn(director, 'buildZombieShop').mockImplementation(() => undefined);
    director.setupZombie();
    expect(host.weapons.map((w) => director.zombiePapTiers.get(w))).toEqual([1, 1]);
    expect(director.zombiePapTierMax).toBe(1);
  });

  it('改造した銃を手放しても最大段階は残る', () => {
    const { director } = buyPapOnFirst();
    director.switchPrimaryWeapon('kaede-ar');
    expect(director.zombiePapTierMax).toBe(1);
  });
});

describe('パークと装着品', () => {
  it('拡張マガジンの分はパークを取っても残り、改造はその上に乗る', () => {
    const { host, director } = makeHost();
    const fitted = applyAttachments(WEAPON_DEFS['kaede-ar']!, ['extended']);
    host.weapons[0] = new Weapon({ ...fitted });
    expect(fitted.magazineSize).toBeGreaterThan(WEAPON_DEFS['kaede-ar']!.magazineSize);

    director.zombiePerkStacks.set('speed-cola', 1);
    director.recomposeAllWeapons();
    director.recomposeAllWeapons(); // 何度計算しても重ならない
    expect(host.weapons[0].def.magazineSize).toBe(fitted.magazineSize);
    expect(host.weapons[0].def.reloadTacticalMs).toBe(Math.round(fitted.reloadTacticalMs * 0.85));

    director.zombiePapTiers.set(host.weapons[0], 1);
    director.recomposeAllWeapons();
    expect(host.weapons[0].def.magazineSize).toBe(Math.ceil(fitted.magazineSize * 1.5));
  });

  it('壁で買った銃は、買った後のパークでも素の性能から計算する', () => {
    const { host, director } = makeHost();
    director.zombiePerkStacks.set('ext-mag', 1);
    director.switchPrimaryWeapon('kaede-ar');
    const mag = host.weapons[0].def.magazineSize;
    director.zombiePerkStacks.set('speed-cola', 1);
    director.recomposeAllWeapons();
    expect(host.weapons[0].def.magazineSize).toBe(mag);
  });
});

describe('開始ポイント', () => {
  it.each([
    ['startpt', 10, 4200],
    [undefined, 10, 3200],
    ['startpt', 1, 1000],
  ])('守り札=%s R%i開始は%iポイント', (charm, startRound, points) => {
    const { host, director } = makeHost();
    Object.assign(host.config, { charm, zombieStartRound: startRound });
    vi.spyOn(director, 'buildZombieShop').mockImplementation(() => undefined);
    director.setupZombie();
    director.updateZombieDirector(1 / 60);
    expect(director.zombiePoints).toBe(points);
  });
});

describe('自己復活の販売表示', () => {
  it('持っている間は買えない表示になり、使った後は戻る', () => {
    const { director } = makeHost();
    director.zombiePoints = 10000;
    standAt(director, { kind: 'perk-machine', perkId: 'quick-revive', cost: 1500 });
    director.zombieQuickReviveCharges = 1;
    director.updateZombieShopProximity();
    expect(director.zombieShopPrompt).toMatchObject({ canAfford: false, label: '自己復活(所持中)' });
    director.zombieQuickReviveCharges = 0;
    director.updateZombieShopProximity();
    expect(director.zombieShopPrompt?.canAfford).toBe(true);
  });
});

describe('途中開始の到達記録', () => {
  const summary = (over: Partial<MatchSummary>): MatchSummary => ({
    won: false, rated: true, kills: 0, deaths: 1, headshots: 0, shotsFired: 0, shotsHit: 0, captures: 0,
    bestStreak: 0, weaponKills: {}, unlockedMedals: [], medalCounts: {}, medalXp: 0, ...over,
  });
  const best = (over: Partial<MatchSummary>): number => {
    const profile = emptyProfile();
    applyMatch(profile, summary(over), 1, 'zombie');
    return profile.bestZombieRound ?? 0;
  };

  it('R25開始で1ラウンドも越えなければ記録せず、守り札も解放しない', () => {
    const profile = emptyProfile();
    applyMatch(profile, summary({ zombieRound: 25, zombieStartRound: 25, zombieRoundsCleared: 0 }), 1, 'zombie');
    expect(profile.bestZombieRound).toBe(0);
    expect(profile.charms?.unlocked).not.toContain('startpt');
  });

  it('1つ越えれば到達ラウンドを記録し、R1開始は従来どおり', () => {
    expect(best({ zombieRound: 26, zombieStartRound: 25, zombieRoundsCleared: 1 })).toBe(26);
    expect(best({ zombieRound: 1, zombieRoundsCleared: 0 })).toBe(1);
  });
});
