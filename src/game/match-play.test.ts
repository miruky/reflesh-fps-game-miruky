import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import RAPIER from '../sim';
import { stageDefFromId } from './biomes';
import { tuningFor, type Bot } from './bot';
import { headlessMatch, type HeadlessMatch } from './headless-match';
import type { MatchConfig } from './match-types';
import type { Match } from './match';
import type { Player } from './player';
import { generateStage } from './stage';
import { groundBelow, hasStandingRoom } from './stand-point';
import type { StoryEngine } from './story-engine';
import { missionById } from './campaign';
import { stageById } from './stages';
import type { Weapon } from './weapons';

// 本物の試合を描画なしで動かし、担当をまたぐ所の約束を確かめる

const play = (over: Partial<MatchConfig>): Promise<HeadlessMatch> =>
  headlessMatch({
    stage: stageById('souko'), mode: 'tdm', primaryId: 'kaede-ar', attachments: [], grenade: 'frag', difficulty: 'normal', durationS: 300, seed: 1, ...over,
  });

const story = (id: string): Promise<HeadlessMatch> => {
  const mission = missionById(id)!;
  const { primaryId, difficulty, durationS } = mission;
  return play({ stage: stageDefFromId(mission.stageId)!, mode: 'story', primaryId, difficulty, durationS, mission });
};

interface Insides {
  physics: Parameters<typeof groundBelow>[0];
  player: Player;
  bots: Bot[];
  hurtByBot(bot: Bot, damage: number, from: unknown, weapon: string | null, shake: number): void;
}

/** 建物や箱の中にいる人の場所 */
const buried = (match: Match): string[] => {
  const { physics, player, bots } = match as unknown as Insides;
  return [player, ...bots]
    .map((who) => who.position)
    .filter((p) => groundBelow(physics, p.x, p.y, p.z) === null)
    .map((p) => `${p.x.toFixed(1)},${p.z.toFixed(1)}`);
};

let giants: HeadlessMatch;

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // 素材を読めない知らせ
  // 全員が巨躯なら、自機は立っているだけで何度も殴り倒される
  giants = await play({ allGiantMode: true });
  giants.run(60 * 45);
}, 60_000);

describe('撃破と得点の数え方', () => {
  it('巨躯に殴り倒された分も、相手の撃破と得点になる', () => {
    const { match } = giants;
    const rows = match.scoreboard();
    const sum = (pick: (r: (typeof rows)[number]) => number): number => rows.reduce((s, r) => s + pick(r), 0);
    expect(rows.find((r) => r.isPlayer)!.deaths).toBeGreaterThan(0);
    expect(sum((r) => r.kills)).toBe(sum((r) => r.deaths));
    expect(match.result().teamScores!.enemy).toBe(sum((r) => (r.isAlly ? 0 : r.kills)));
  });
});

describe('倒れた後', () => {
  it('スタン中に倒した敵も、すぐに倒れ始める', async () => {
    const { match, run } = await play({});
    const { bots, botStunUntil } = match as unknown as Insides & { botStunUntil: WeakMap<Bot, number> };
    run(30);
    const bot = bots.find((b) => b.team !== 0)!;
    botStunUntil.set(bot, 2.5);
    bot.takeDamage(9999);
    const { dyingTimer } = bot as unknown as { dyingTimer: number };
    run(30);
    expect((bot as unknown as { dyingTimer: number }).dyingTimer).toBeCloseTo(dyingTimer - 0.5, 1);
  });

  it('怯えたまま倒れた敵は、復活したら怯えていない', async () => {
    const { match } = await play({});
    const bot = (match as unknown as Insides).bots.find((b) => b.team !== 0)!;
    bot.applyFear(2);
    bot.takeDamage(9999);
    bot.respawnAt(bot.position);
    expect(bot.feared).toBe(false);
  });
});

describe('予約した引き金', () => {
  it('撃てるようになる前に倒れたら、倒れたまま撃たない', async () => {
    const { match, input, run } = await play({ primaryId: 'yamasemi-dmr' });
    const { player, activeWeapon: weapon } = match as unknown as Insides & { activeWeapon: Weapon };
    const mouse = input as unknown as { mouseDown: boolean[] };
    run(120);
    mouse.mouseDown[0] = true;
    run(2);
    mouse.mouseDown[0] = false;
    const { rounds } = weapon.magazine;
    // 次の弾が撃てる直前に引いて離す。すぐ後に倒れる
    run(Math.floor(3600 / weapon.def.rpm) - 4);
    mouse.mouseDown[0] = true;
    run(1);
    mouse.mouseDown[0] = false;
    player.takeDamage(1e6);
    run(30);
    expect(player.alive).toBe(false);
    expect(weapon.magazine.rounds).toBe(rounds);
  });
});

describe('巨躯の一撃', () => {
  it('選んだ難しさに合わせて重くなる', async () => {
    const hit = async (difficulty: 'easy' | 'normal' | 'hard'): Promise<number> => {
      const { match } = await play({ allGiantMode: true, difficulty });
      const bots = (match as unknown as Insides).bots;
      return bots.find((b) => b.kind === 'giant')!.tuning.damage;
    };
    const [easy, normal, hard] = [await hit('easy'), await hit('normal'), await hit('hard')];
    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
  });
});

describe('湧く場所', () => {
  it.each(['chikurin', 'sakyuu', 'kouwan'])('爆破戦のラウンド頭で、誰も建物の中から始まらない: %s', async (id) => {
    const { match, run } = await play({ stage: stageById(id), mode: 'snd' });
    run(1);
    expect(buried(match)).toEqual([]);
  });

  it('巨躯が立っている地点へ、次の人を重ねて湧かせない', () => {
    const inside = giants.match as unknown as Insides & { pickSpawn(c: unknown[], e: unknown[], o: unknown[]): { x: number; z: number } };
    const giant = inside.bots.find((b) => b.alive && b.kind === 'giant')!;
    const at = giant.position;
    const feet = at.clone().setY(groundBelow(inside.physics, at.x, at.y, at.z) ?? 0);
    for (let i = 0; i < 8; i += 1) {
      const spawn = inside.pickSpawn([feet], [], [at]);
      expect(Math.hypot(spawn.x - at.x, spawn.z - at.z)).toBeGreaterThan(1.3);
    }
  });
});

describe('黒雷・天壊の押し出し', () => {
  it('敵を宙へ浮かせず、壁の中へも押し込まない', async () => {
    const { match, run } = await play({ primaryId: 'fists' });
    run(60);
    const inside = match as unknown as Insides & { activeKit(): string; spawnChargeSlashWave(ratio: number, tenkai: boolean): void };
    inside.activeKit = () => 'kokuraitei';
    const { physics, player, bots } = inside;
    const foes = bots.filter((b) => b.alive && b.team !== 0 && b.kind === 'humanoid' && b.tier !== 'boss');
    const stands = (x: number, z: number): boolean => {
      const floor = groundBelow(physics, x, 1.3, z);
      return floor !== null && Math.abs(floor) < 0.1 && hasStandingRoom(physics, x, floor, z);
    };
    // 押された先(1.2m)が空いている所と、壁や箱に当たる所を、面のあちこちから集める
    const open: number[][] = [];
    const walled: number[][] = [];
    for (let k = 0; k < 4000; k += 1) {
      const cx = ((k * 37) % 200) - 100;
      const cz = ((k * 71) % 190) - 95;
      const a = k * 0.7;
      const r = 3 + (k % 9);
      const at = (d: number): [number, number] => [cx + Math.cos(a) * d, cz + Math.sin(a) * d];
      if (!stands(cx, cz) || !stands(...at(r))) continue;
      (stands(...at(r + 1.2)) ? open : walled).push([cx, cz, ...at(r)]);
    }
    expect(walled.length).toBeGreaterThan(5);
    let pushed = 0;
    for (const [cx, cz, x, z] of [...open.slice(0, 12), ...walled.slice(0, 12)] as [number, number, number, number][]) {
      for (const other of foes) other.blinkTo(200 + other.uid * 3, 0, 200);
      player.respawnAt(new THREE.Vector3(cx, 0, cz));
      foes[0]!.blinkTo(x, 0, z);
      physics.step();
      const from = foes[0]!.position;
      inside.spawnChargeSlashWave(1, true);
      const to = foes[0]!.position;
      expect(Math.abs(to.y - from.y)).toBeLessThan(0.05);
      expect(stands(to.x, to.z)).toBe(true);
      if (to.distanceTo(from) > 1) pushed += 1;
    }
    expect(pushed).toBeGreaterThan(8);
  });
});

describe('ボットの手榴弾', () => {
  it('投げた本人に当たって手元で止まらず、狙った所の近くで爆発する', async () => {
    const { match, run } = await play({ mode: 'tdm' });
    run(60);
    const inside = match as unknown as Insides & {
      thrown: { by?: Bot; projectile: { position: THREE.Vector3 } }[];
      field: { director: { requestThrow(mind: unknown, x: number, y: number, z: number): boolean } };
    };
    const misses: number[] = [];
    for (const bot of inside.bots.filter((b) => b.alive && b.mind)) {
      const from = bot.position;
      // 体の周りで、何も遮らない向きを探す
      const dir = Array.from({ length: 12 }, (_, k) => new THREE.Vector3(Math.cos(k / 1.9), 0, Math.sin(k / 1.9))).find((d) => {
        const ray = new RAPIER.Ray({ x: from.x, y: 2.2, z: from.z }, d);
        return inside.physics.castRay(ray, 26, true, RAPIER.QueryFilterFlags.ONLY_FIXED) === null;
      });
      if (!dir) continue;
      const aim = from.clone().addScaledVector(dir, 15);
      const body = (bot.mind as unknown as { body: { x: number; eyeY: number; z: number } }).body;
      Object.assign(body, { x: from.x, eyeY: bot.headPosition().y, z: from.z });
      if (!inside.field.director.requestThrow(bot.mind, aim.x, 0, aim.z)) continue;
      const { projectile } = inside.thrown.at(-1)!;
      run(60 * 2.6);
      misses.push(Math.hypot(projectile.position.x - aim.x, projectile.position.z - aim.z));
      if (misses.length >= 4) break;
    }
    expect(misses.length).toBeGreaterThan(1);
    expect(Math.max(...misses)).toBeLessThan(6);
  });
});

describe('護衛', () => {
  it('随伴機は精鋭の銃に十数発は耐え、自機が駆けつける間がある', async () => {
    const { match, run } = await story('c9m4-ash-escort');
    run(60 * 92);
    const inside = match as unknown as Insides & { story: { escortBot: Bot }; botShoot(bot: Bot, from: THREE.Vector3, dir: THREE.Vector3): void };
    const ally = inside.story.escortBot;
    const gunner = inside.bots.find((b) => b.tier === 'elite' && b !== ally)!;
    ally.hp = ally.maxHp;
    let shots = 0;
    for (; ally.alive && shots < 60; shots += 1) {
      const chest = ally.position;
      inside.botShoot(gunner, chest.clone().setY(chest.y + 2), new THREE.Vector3(0, -1, 0)); // 横は壁のことがある
    }
    expect(shots).toBeGreaterThan(18);
    expect(shots).toBeLessThan(60);
  });
});

describe('機械の射撃', () => {
  it('ドローンの弾も、1秒に受ける量の上限に数える', async () => {
    const { match, run } = await story('c8m6-cinder-core');
    run(90);
    const inside = match as unknown as Insides & {
      botShoot(bot: Bot, from: THREE.Vector3, dir: THREE.Vector3): void;
      spawnBot(name: string, at: THREE.Vector3, color: number, team: number, tuning: Bot['tuning'], tier: 'boss', kind: 'drone'): Bot;
    };
    const { player, bots } = inside;
    const drone = inside.spawnBot('機', bots[0]!.position, 0xffffff, bots[0]!.team, tuningFor('boss', 'hard'), 'boss', 'drone');
    player.hp = player.maxHp;
    const eye = player.eyePosition;
    const from = eye.clone().add(new THREE.Vector3(0, 0.5, 1.2));
    for (let i = 0; i < 12; i += 1) inside.botShoot(drone, from, player.position.sub(from).normalize());
    expect(player.hp).toBeGreaterThan(player.maxHp * 0.6);
    expect(player.hp).toBeLessThan(player.maxHp);
  });
});

describe('爆破戦の爆弾', () => {
  it('2段に積んだコンテナの上で倒れても、味方が爆弾を拾いに行ける', async () => {
    const stage = stageById('kouwan');
    const { match, run } = await play({ stage, mode: 'snd' });
    run(30);
    const { player, bots, story } = match as unknown as Insides & { story: StoryEngine };
    const at = player.position;
    const far = (b: { x: number; z: number }): number => Math.hypot(b.x - at.x, b.z - at.z);
    const top = generateStage(stage).boxes
      .filter((b) => b.look === 'containers' && b.y + b.h / 2 > 5)
      .sort((a, b) => far(a) - far(b))[0]!;
    player.respawnAt(new THREE.Vector3(top.x, top.y + top.h / 2, top.z));
    run(20);
    expect(player.position.y).toBeGreaterThan(5);
    const round = story.sndRound!;
    expect(round.carrierUid).toBe(-1);
    // 撃ち合いで決着しないよう、敵は1人だけ残す
    const [last, ...rest] = bots.filter((b) => b.team !== 0);
    for (const b of rest) b.takeDamage(1e9);
    last!.hp = Infinity;
    player.takeDamage(1e9);
    run(60 * 30);
    expect(story.sndRound).toBe(round);
    expect(round.carrierUid).toBeGreaterThanOrEqual(0);
  });
});

describe('爆破戦の決着', () => {
  it('全滅で試合が決まったら、その撃破の録画を見せられる', async () => {
    const { match, run } = await play({ mode: 'snd' });
    const { bots, hurtByBot } = match as unknown as Insides;
    const shooter = bots.find((b) => b.team !== 0)!;
    for (let round = 0; round < 4 && !match.over; round += 1) {
      run(60 * 5);
      for (const b of bots) if (b.team === 0) b.takeDamage(1e9);
      hurtByBot.call(match, shooter, 1e9, shooter.position, null, 0);
      run(60 * 4 + 2);
    }
    expect(match.over).toBe(true);
    for (let i = 0; i < 600 && !match.closed; i += 1) match.update(1 / 60);
    expect(match.startFinalKillcam()).toBe(true);
  });
});

describe('決着の録画', () => {
  it('決着の撃破と同じコマに自機が倒れても、映すのは決着の撃破', async () => {
    const { match, run } = await play({ seed: 3 });
    const inside = match as unknown as Insides & {
      scores: { add(team: number, n: number): void; get(team: number): number; winner(): number | null };
      killcam: { fkKillerIsPlayer: boolean };
      applyBotDamage(bot: Bot, damage: number, point: THREE.Vector3, headshot: boolean, weapon: string): boolean;
    };
    run(60 * 5);
    const { bots, player, scores } = inside;
    scores.add(0, 39 - scores.get(0));
    const [last, shooter] = bots.filter((b) => b.alive && b.team !== 0);
    inside.applyBotDamage(last!, 1e6, last!.position, false, '試し');
    expect(scores.winner()).toBe(0);
    player.hp = 1;
    inside.hurtByBot(shooter!, 100, shooter!.position, null, 0);
    expect(player.alive).toBe(false);
    expect(inside.killcam.fkKillerIsPlayer).toBe(true);
  });

  it('自機が倒されて決まった試合は、その場面を映す', async () => {
    const { match, run } = await play({ seed: 3 });
    const inside = match as unknown as Insides & {
      scores: { add(team: number, n: number): void; get(team: number): number };
      killcam: { fkKillerIsPlayer: boolean; fkKillerBotIdx: number };
      applyBotDamage(bot: Bot, damage: number, point: THREE.Vector3, headshot: boolean, weapon: string): boolean;
    };
    run(60 * 5);
    const { bots, scores } = inside;
    const [last, shooter] = bots.filter((b) => b.alive && b.team !== 0);
    inside.applyBotDamage(last!, 1e6, last!.position, false, '試し');
    run(1);
    scores.add(1, 39 - scores.get(1));
    inside.hurtByBot(shooter!, 1e6, shooter!.position, null, 0);
    expect(inside.killcam.fkKillerIsPlayer).toBe(false);
    expect(inside.killcam.fkKillerBotIdx).toBe(bots.indexOf(shooter!));
  });
});

describe('ブリンク斬撃', () => {
  it('目の前へ移った相手を、移った勢いで押し飛ばさない', async () => {
    const { match, run } = await play({ primaryId: 'fists' });
    const inside = match as unknown as Insides & { story: StoryEngine; doBlinkStrike(): void };
    const { player, bots } = inside;
    const open = (inside.story as unknown as { h: { nearestOpen(x: number, z: number): { x: number; z: number } } }).h.nearestOpen(0, 0);
    const start = new THREE.Vector3(open.x, 0.05, open.z);
    const foe = bots.find((b) => b.team !== 0)!;
    // 引き金と同じく、自機を動かした後、物理を進める前に放つ
    const blink = (): void => {
      const move = player.update;
      player.update = (...args) => {
        player.update = move;
        move.apply(player, args);
        inside.doBlinkStrike();
      };
    };
    let pushed = -1;
    for (let k = 0; k < 16 && pushed < 0; k += 1) {
      for (const b of bots) if (b.alive) b.takeDamage(1e9);
      player.respawnAt(start);
      player.yaw = (k * Math.PI) / 8;
      run(2);
      blink();
      run(1);
      const end = player.position;
      if (Math.hypot(end.x - start.x, end.z - start.z) < 3) continue;
      foe.respawnAt(new THREE.Vector3(end.x - Math.sin(player.yaw) * 0.6, start.y, end.z - Math.cos(player.yaw) * 0.6));
      foe.hp = 1e6;
      player.respawnAt(start);
      run(2);
      const from = foe.position;
      blink();
      run(3);
      pushed = Math.hypot(foe.position.x - from.x, foe.position.z - from.z);
    }
    expect(pushed).toBeGreaterThanOrEqual(0);
    expect(pushed).toBeLessThan(1);
  });
});

describe('爆破戦のラウンド替わり', () => {
  it('前のラウンドの終わりに放った全域の技は、次のラウンドの敵に当たらない', async () => {
    const { match, run } = await play({ mode: 'snd' });
    const inside = match as unknown as Insides & {
      story: StoryEngine;
      activateGokuraiZetsumetsu(): void;
      activateGeppaRaigou(): void;
      applyBotDamage(bot: Bot, damage: number, point: THREE.Vector3, headshot: boolean, weapon: string, ...rest: unknown[]): boolean;
    };
    const { bots, story: snd } = inside;
    run(60 * 2);
    for (const b of bots) if (b.team !== 0) b.takeDamage(1e9);
    run(60 * 4 - 20);
    expect(snd.sndRound!.phase).toBe('roundEnd');
    inside.activateGokuraiZetsumetsu();
    inside.activateGeppaRaigou();
    const late: string[] = [];
    const real = inside.applyBotDamage.bind(match);
    inside.applyBotDamage = (bot, damage, point, headshot, weapon, ...rest) => {
      if (snd.sndRound!.phase !== 'roundEnd') late.push(weapon);
      return real(bot, damage, point, headshot, weapon, ...rest);
    };
    run(60 * 2);
    expect(late).not.toContain('極雷絶滅');
    expect(late).not.toContain('月花雷轟');
    expect(snd.sndRound!.phase).not.toBe('roundEnd');
  });
});

describe('達人との斬り合い', () => {
  it('懐に入った達人は、銃でなく刀で来る', async () => {
    const { match, run } = await story('c10m6-kurogane-throne');
    const inside = match as unknown as Insides;
    const { player } = inside;
    const real = inside.hurtByBot.bind(match);
    let slashes = 0;
    let pointBlank = 0;
    inside.hurtByBot = (bot, damage, from, weapon, shake) => {
      if (bot.kind === 'master' && weapon) slashes += 1;
      else if (bot.kind === 'master' && bot.position.distanceTo(player.position) < 3.5) pointBlank += 1;
      real(bot, damage, from, weapon, shake);
    };
    run(60 * 90, () => {
      player.hp = player.maxHp;
      for (const bot of inside.bots) if (bot.alive && bot.kind !== 'master') bot.takeDamage(9999);
    });
    expect(slashes).toBeGreaterThan(5);
    expect(pointBlank).toBe(0);
  });
});
