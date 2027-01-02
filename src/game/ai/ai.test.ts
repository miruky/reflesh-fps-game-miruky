import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import RAPIER from '../../sim';
import { Bot, DIFFICULTY, tuningFor, type BotContext, type Difficulty } from '../bot';
import { PLAYER_TEAM } from '../modes';
import type { SolidBox } from './box-world';
import { Brute, type BruteSense } from './brute';
import { AiDirector, GRENADE_GRAVITY } from './director';
import { BotField, type Candidate } from './field';
import { Horde, type ZombieSense } from './horde';
import type { Mind } from './mind';
import { missionSkill, SKILLS } from './skill';
import { mixSeed, Stream } from './stream';
import { TacticalMap } from './tactical-map';

beforeAll(async () => {
  await RAPIER.init();
});

const SIZE = 60;
const box = (x: number, z: number, w: number, h: number, d: number): SolidBox => ({ x, y: h / 2, z, w, h, d });
const BOXES: SolidBox[] = [
  { x: 0, y: -0.5, z: 0, w: SIZE, h: 1, d: SIZE },
  box(-8, 0, 3, 2.6, 3), box(8, 2, 3, 2.6, 3), box(0, 9, 5, 1.1, 1), box(0, -9, 5, 1.1, 1), box(-14, 12, 1, 2.6, 6), box(15, -11, 6, 2.6, 1),
];

/** 5対5を、箱だけの広場で戦わせる。自機はいない */
function skirmish(seed: number, seconds: number, difficulty: Difficulty = 'hard', each?: (bots: Bot[], now: number, field: BotField) => void, lob: () => void = () => {}): Bot[] {
  const world = new RAPIER.World();
  for (const b of BOXES) world.createCollider(RAPIER.ColliderDesc.cuboid(b.w / 2, b.h / 2, b.d / 2).setTranslation(b.x, b.y, b.z));
  const bots: Bot[] = [];
  const at = (b: Bot) => b.headPosition();
  const field = new BotField(
    { boxes: BOXES, size: SIZE, seed, difficulty, playerTeam: PLAYER_TEAM, hunts: true },
    {
      bots,
      smokeBlocks: () => false,
      throwGrenade: lob,
      candidates: (bot): Candidate[] => bots
        .filter((o) => o.alive && o.team !== bot.team && bot.facing().dot(at(o).sub(at(bot)).normalize()) > 0.3)
        .map((o, i) => ({ uid: o.uid, isPlayer: false, dist: at(o).distanceTo(at(bot)) + i * 1e-6, eye: at(o) }))
        .sort((a, b) => a.dist - b.dist),
      spotRate: () => 3,
      order: (_bot, goal) => { goal.kind = 'none'; },
    },
  );
  field.director.player.alive = false;
  const rand = new Stream(seed);
  for (let i = 0; i < 10; i += 1) {
    const team = i % 2 === 0 ? PLAYER_TEAM : PLAYER_TEAM + 1;
    const bot = new Bot(world, `b${i}`, new THREE.Vector3((i - 5) * 4, 0, i % 2 === 0 ? -24 : 24), 0xffffff, tuningFor('normal', difficulty), team);
    bots.push(bot);
    field.enroll(bot, difficulty);
  }
  const hurt = (from: Bot, victim: Bot | undefined, damage: number): void => {
    victim?.takeDamage(damage, at(from).sub(at(victim)));
  };
  let by = bots[0]!;
  const ctx: BotContext = {
    targetEye: null,
    objective: null,
    tuning: DIFFICULTY[difficulty],
    rand: () => rand.next(),
    onShoot: (from, dir) => hurt(by, bots.find((o) => o.alive && o.team !== by.team && at(o).sub(from).normalize().dot(dir) > 0.9995), 14),
    onMelee: () => hurt(by, bots.find((o) => o.alive && o.team !== by.team && at(o).distanceTo(at(by)) < 2.3), 42),
  };
  const dt = 1 / 60;
  for (let t = 1; t <= seconds * 60; t += 1) {
    field.begin(dt, t * dt);
    bots.forEach((b, i) => {
      if (b.corpseCleared) b.respawnAt(new THREE.Vector3((i - 5) * 4, 0, i % 2 === 0 ? -24 : 24));
      if (b.mind && b.alive) field.tick(b, b.mind, dt);
      by = b;
      b.update(dt, ctx);
    });
    world.step();
    each?.(bots, t * dt, field);
  }
  world.free();
  return bots;
}
const director = (boxes: readonly SolidBox[] = BOXES, size = SIZE): AiDirector =>
  new AiDirector({ boxes, size, seed: 4, difficulty: 'hard', playerTeam: PLAYER_TEAM, hunts: true }, { smokeBlocks: () => false, throwGrenade: () => {} });
const trace = (bots: Bot[]): string => bots.map((b) => `${b.mind!.p.role}:${b.position.toArray().map((v) => v.toFixed(3)).join(',')}`).join(' ');

describe('頭脳', () => {
  it('同じ種なら性格も動きも同じで、種が違えば変わる', () => {
    const a = trace(skirmish(5, 8));
    expect(trace(skirmish(5, 8))).toBe(a);
    expect(trace(skirmish(6, 8))).not.toBe(a);
  });

  it('跳躍は1体4秒以上空き、同時に跳ぶのは1割まで。動きは1種類に偏らない', () => {
    const last = new Map<number, { at: number; was: string }>();
    const acts = new Map<string, number>();
    let gap = Infinity;
    let jumps = 0;
    let most = 0;
    let rays = 0;
    skirmish(11, 90, 'hard', (bots, now, field) => {
      rays = Math.max(rays, field.director.rays);
      let up = 0;
      for (const b of bots) {
        if (!b.alive) continue;
        const { action } = b.motion;
        acts.set(b.mind!.actionName, (acts.get(b.mind!.actionName) ?? 0) + 1);
        const k = last.get(b.uid) ?? { at: -Infinity, was: '' };
        if (action === 'jump' && !b.motion.grounded) up += 1;
        if (action === 'jump' && k.was !== 'jump') {
          jumps += 1;
          gap = Math.min(gap, now - k.at);
          k.at = now;
        }
        k.was = action;
        last.set(b.uid, k);
      }
      most = Math.max(most, up);
    });
    expect(jumps).toBeGreaterThan(4);
    expect(jumps / 15).toBeLessThan(60 / 8); // 10体で90秒 = 15体分
    expect(gap).toBeGreaterThanOrEqual(4);
    expect(most).toBe(1);
    expect(rays).toBeLessThanOrEqual(24);
    const total = [...acts.values()].reduce((x, y) => x + y, 0);
    expect(acts.size).toBeGreaterThan(8);
    expect(Math.max(...acts.values()) / total).toBeLessThan(0.6);
  });

  it('しゃがんでいる間だけ頭の当たり判定が下がり、立てば元の高さに戻る', () => {
    let crouched = 0;
    let stood = 0;
    skirmish(3, 40, 'hard', (bots) => {
      for (const b of bots) {
        if (!b.alive) continue;
        const { headDrop, crouch01, grounded } = b.motion;
        const head = b.headCollider.translation().y - b.position.y;
        // 判定は物理の1ティック遅れで付いてくる
        expect(Math.abs(head - (b.headOffsetY))).toBeLessThan(0.12);
        if (crouch01 > 0.95 && grounded) {
          crouched += 1;
          expect(headDrop).toBeGreaterThan(0.45);
        } else if (crouch01 === 0) {
          stood += 1;
          expect(headDrop).toBeLessThan(0.05);
        }
        expect(b.position.y).toBeGreaterThan(0.7);
      }
    });
    expect(crouched).toBeGreaterThan(30);
    expect(stood).toBeGreaterThan(30);
  });
});

describe('手榴弾', () => {
  it.each([10, 15, 20])('%i m 先の相手へ、投げる身振りだけで終わらず、足元まで届く', (far) => {
    const lands: number[] = [];
    const field = new BotField(
      { boxes: BOXES.slice(0, 1), size: SIZE, seed: 1, difficulty: 'normal', playerTeam: PLAYER_TEAM, hunts: true },
      {
        bots: [], smokeBlocks: () => false, candidates: () => [], spotRate: () => 1, order: () => {},
        throwGrenade: (_m, x, y, z, vx, vy, vz) => {
          const t = (vy + Math.sqrt(vy * vy + 2 * GRENADE_GRAVITY * y)) / GRENADE_GRAVITY;
          lands.push(Math.hypot(x + vx * t, z + vz * t - far));
        },
      },
    );
    const thrower = { team: 2, active: true, body: { x: 0, eyeY: 1.6, z: 0 } } as unknown as Mind;
    expect(field.director.requestThrow(thrower, 0, 0, far)).toBe(true);
    expect(lands).toHaveLength(1);
    expect(lands[0]).toBeLessThan(1.5);
  });
});

describe('手榴弾を投げる頻度', () => {
  it('撃ち合いの中で本当に投げ、投げる身振りだけで終わらない', () => {
    let thrown = 0;
    let acted = 0;
    for (let seed = 1; seed <= 4; seed += 1) {
      const busy = new Set<number>();
      skirmish(seed, 60, 'hard', (bots) => {
        for (const b of bots) {
          const on = (b.mind?.throwLeft ?? 0) > 0;
          if (on && !busy.has(b.uid)) acted += 1;
          if (on) busy.add(b.uid);
          else busy.delete(b.uid);
        }
      }, () => { thrown += 1; });
    }
    expect(thrown).toBeGreaterThan(8);
    expect(thrown).toBeGreaterThan(acted * 0.6); // 残りは、投げる前に倒されたか、着弾する所へ味方が入った分
  });
});

describe('難しさの段', () => {
  it('腕前のどの項目も、上の難易度ほど手強い', () => {
    for (const [i, upper] of SKILLS.entries()) {
      const lower = SKILLS[i - 1];
      if (!lower) continue;
      for (const key of ['power', 'punch', 'damagePerS', 'shooters', 'lead', 'headshot', 'hunt', 'jump', 'tactics'] as const) expect(upper[key], `${i}:${key}`).toBeGreaterThan(lower[key]);
      for (const key of ['reactionS', 'punchGapS', 'spread', 'sway', 'lagS', 'overshoot'] as const) expect(upper[key], `${i}:${key}`).toBeLessThan(lower[key]);
    }
  });
});

describe('遮蔽の地図', () => {
  it('復活した直後も、詰まった直後も、壁の向こうへは道を引いて向かう', () => {
    const d = director();
    const m = d.enroll(1, 0, 'hard', 'normal', -14, 0);
    m.body.x = -14;
    const at = { x: 0, z: 0 };
    const seek = (t: number): boolean => {
      d.beginTick(1 / 60, t / 60);
      m.legs.seek(m, 1 / 60, 0, 0, 5, 1);
      return m.legs.nextPoint(at);
    };
    expect(seek(1)).toBe(true);
    m.legs.reset();
    expect(m.legs.nextPoint(at)).toBe(false);
    expect(seek(2)).toBe(true);
  });

  it('怯えたら、相手の側にある前の隠れ場所を捨てる', () => {
    const d = director();
    const foe = { x: 0, z: 20 };
    for (let uid = 1; uid <= 12; uid += 1) {
      const m = d.enroll(uid, 0, 'hard', 'normal', uid * 2 - 13, 2);
      m.body.x = uid * 2 - 13;
      m.body.z = 2;
      Object.assign(m.tgt, { uid: 99, x: foe.x, z: foe.z, seenAt: 0 });
      const gap = (c: { hx: number; hz: number }): number => Math.hypot(c.hx - foe.x, c.hz - foe.z);
      const { covers } = d.map;
      const mind = m as unknown as { cover: number };
      mind.cover = covers.reduce((best, c, k) => (gap(c) < gap(covers[best]!) ? k : best), 0);
      m.body.feared = true;
      m.think();
      if (mind.cover >= 0) expect(gap(covers[mind.cover]!)).toBeGreaterThan(Math.hypot(m.body.x - foe.x, m.body.z - foe.z));
    }
  });

  it('長い道は何ティックかに分けて探す。待つ間に倒れたら、届いた道は捨てる', () => {
    // 行き止まりの大きな囲いの裏が目的地。まっすぐ寄せると囲いの中を調べ尽くす
    const d = director([box(20, 0, 2, 3, 110), box(-20, 54, 80, 3, 2), box(-20, -54, 80, 3, 2)], 160);
    const { nav } = d.map;
    const minds = [-30, -10, 10, 30].map((z, i) => {
      const m = d.enroll(i, 0, 'hard', 'normal', -40, z);
      m.body.x = -40;
      m.body.z = z;
      return m;
    });
    const at = { x: 0, z: 0 };
    let used = 0;
    let most = 0;
    let split = 0;
    const step = nav.stepPath.bind(nav);
    nav.stepPath = (nodes) => {
      const before = nav.visited;
      const done = step(nodes);
      used += nav.visited - before;
      if (!done) split += 1;
      return done;
    };
    const tick = (t: number): void => {
      used = 0;
      d.beginTick(1 / 60, t / 60);
      for (const m of minds) m.legs.seek(m, 1 / 60, 60, 0, 5, 1);
      most = Math.max(most, used);
    };
    tick(1);
    expect(split).toBe(1);
    const first = minds[0]!.legs;
    first.reset();
    for (let t = 2; split > 0 && t <= 12; t += 1) {
      d.beginTick(1 / 60, t / 60);
      expect(first.nextPoint(at)).toBe(false);
    }
    for (let t = 13; t <= 60; t += 1) tick(t);
    expect(most).toBeLessThanOrEqual(600);
    for (const m of minds) expect(m.legs.nextPoint(at)).toBe(true);
  });

  it('隠れる所は壁の向こうの相手から見えず、覗く所からは見える', () => {
    const map = new TacticalMap(BOXES, SIZE, 1);
    expect(map.covers.length).toBeGreaterThan(12);
    let checked = 0;
    for (const c of map.covers) {
      const tx = c.hx + c.wx * 14;
      const tz = c.hz + c.wz * 14;
      if (Math.abs(tx) > 29 || Math.abs(tz) > 29 || map.coverQuality(c, tx, tz) !== 2) continue;
      if (map.world.blocked(c.px + c.wx * 3, 1.5, c.pz + c.wz * 3, tx, 1.5, tz)) continue; // 途中に別の箱
      checked += 1;
      expect(map.world.blocked(c.hx, 1, c.hz, tx, 1.5, tz)).toBe(true);
      expect(map.world.blocked(c.px, 1.62, c.pz, tx, 1.5, tz)).toBe(false);
    }
    expect(checked).toBeGreaterThan(5);
  });
});

describe('自機への射撃の公平さ', () => {
  const shoot = (fx: number, shots: number, oneLife = false): boolean[] => {
    const field = new BotField(
      { boxes: BOXES, size: SIZE, seed: 1, difficulty: 'hard', playerTeam: PLAYER_TEAM, hunts: true, oneLife },
      { bots: [], smokeBlocks: () => false, throwGrenade: () => {}, candidates: () => [], spotRate: () => 1, order: () => {} },
    );
    const { director } = field;
    Object.assign(director.player, { alive: true, x: 0, y: 1.6, z: 0, feetY: 0, vx: 0, vz: 0, fx, fz: 0, aliveS: 10 });
    const mind = director.enroll(9, PLAYER_TEAM + 1, 'hard', 'normal', 20, 0);
    const hits: boolean[] = [];
    for (let i = 0; i < shots; i += 1) {
      director.beginTick(0.1, 10 + i * 0.1);
      const dir = { x: -1, y: -0.02, z: 0 };
      director.fairShot(mind, 20, 1.6, 0, dir, 24);
      hits.push(Math.abs((dir.z / -dir.x) * 20) < 0.45);
    }
    return hits;
  };

  it('画面の外から来る最初の弾は当たらない。見えている相手の弾はそのまま', () => {
    expect(shoot(-1, 1)).toEqual([false]);
    expect(shoot(1, 1)).toEqual([true]);
  });

  it('1秒に受ける量には上限がある', () => {
    const hits = shoot(1, 30).filter(Boolean).length;
    expect(hits * 24).toBeLessThanOrEqual(SKILLS[2].damagePerS * 4 + 24);
    expect(hits).toBeLessThan(30);
  });

  it('一度倒れたら終わりの任務では、受ける量の上限が下がる', () => {
    const count = (oneLife: boolean): number => shoot(1, 30, oneLife).filter(Boolean).length;
    expect(count(true)).toBeLessThan(count(false) * 0.75);
  });

  it('最初の章の敵は、選んだ難しさより1段やさしい', () => {
    expect(missionSkill('easy', 'normal')).toBe('easy');
    expect(missionSkill('easy', 'easy')).toBe('easy');
    expect(missionSkill('easy', 'oni')).toBe('hard');
    expect(missionSkill('hard', 'normal')).toBe('normal');
  });
});

describe('燼骸の群れ', () => {
  const sense = (over: Partial<ZombieSense> = {}): ZombieSense => ({
    x: 0, y: 0.8, z: 0, dirX: 1, dirZ: 0, dist: 5, tx: 5, ty: 1.6, tz: 0,
    detour: false, rank: 0, runs: true, grounded: true, climbing: false, reach: 2.3, variant: null, ...over,
  });

  it('飛びかかる前に必ず溜め、同時に跳ぶのは2体まで', () => {
    const horde = new Horde(mixSeed(4), new TacticalMap(BOXES.slice(0, 1), SIZE, 1).world);
    const minds = Array.from({ length: 12 }, () => horde.enroll());
    let leaps = 0;
    for (let t = 0; t < 60 * 40; t += 1) {
      horde.begin(t / 60);
      let up = 0;
      minds.forEach((m, i) => {
        const before = m.state;
        m.step(1 / 60, sense({ z: i * 2, tz: i * 2, grounded: !(m.state === 'fly' && m.flyV > 0 && t % 40 !== 0) }));
        if (m.hopV > 0) {
          leaps += 1;
          expect(before).toBe('wind');
        }
        if (m.state === 'wind' || m.state === 'fly') up += 1;
      });
      expect(up).toBeLessThanOrEqual(2);
    }
    expect(leaps).toBeGreaterThan(3);
  });

  it('脚を撃たれ続けると這い、湧き直すと立つ', () => {
    const horde = new Horde(1, new TacticalMap(BOXES.slice(0, 1), SIZE, 1).world);
    const m = Array.from({ length: 8 }, () => horde.enroll()).find((q) => !q.crawls)!;
    m.wound(1.4, 60, 100);
    expect(m.crawls).toBe(false);
    m.wound(0.3, 50, 100);
    expect(m.crawls).toBe(true);
    for (let i = 0; i < 40 && m.crawls; i += 1) m.reset();
    expect(m.crawls).toBe(false);
  });
});

describe('巨躯', () => {
  it('突進も跳躍も溜めてから出る。懐へ入るのは2体までで、半分削ると一度だけ吠える', () => {
    const horde = new Horde(2, new TacticalMap(BOXES.slice(0, 1), SIZE, 1).world);
    const pack = Array.from({ length: 6 }, (_, i) => ({ b: new Brute(mixSeed(3, i), null, horde), x: Math.cos(i) * 14, z: Math.sin(i) * 14, y: 0, vy: 0 }));
    const seen = { charge: 0, leap: 0, roar: 0, strike: 0 };
    for (let t = 0; t < 60 * 60; t += 1) {
      horde.begin(t / 60);
      let close = 0;
      for (const g of pack) {
        const before = g.b.state;
        const s: BruteSense = {
          x: g.x, feetY: g.y, z: g.z, chase: true, tx: 0, ty: 0, tz: 0, goal: false, gx: 0, gz: 0,
          grounded: g.y <= 0, blocked: false, speed: 8, hp01: t < 1800 ? 1 : 0.4,
        };
        g.b.step(1 / 60, s);
        if (g.b.state === 'charge' && before !== 'charge') expect(before).toBe('brace');
        if (g.b.state === 'leap' && before !== 'leap') expect(before).toBe('crouch');
        if (g.b.state !== before && g.b.state in seen) seen[g.b.state as 'charge'] += 1;
        if (g.b.strike) {
          seen.strike += 1;
          expect(Math.hypot(g.x, g.z)).toBeLessThan(4.5);
        }
        if (g.b.state === 'charge' || g.b.state === 'leap' || g.b.state === 'swing') close += 1;
        g.vy = g.b.jumpV > 0 ? g.b.jumpV : g.vy - 18 / 60;
        g.y = Math.max(0, g.y + g.vy / 60);
        if (g.y === 0) g.vy = 0;
        g.x += g.b.wishX / 60;
        g.z += g.b.wishZ / 60;
      }
      expect(close).toBeLessThanOrEqual(3); // 枠は1.5秒で空くので、入れ替わりの一瞬だけ重なる
    }
    expect(seen.charge).toBeGreaterThan(5);
    expect(seen.leap).toBeGreaterThan(5);
    expect(seen.strike).toBeGreaterThan(10);
    expect(seen.roar).toBe(6);
  });

  it('背の高さで通れない近道に引っかかったら、そこを避けて別の道を行く', () => {
    // 真ん中の門は人なら通れる。端の隙間は遠いが、巨躯でも通れる
    const wall = [box(-12, 0, 20, 4, 1), box(11, 0, 18, 4, 1), { x: 0, y: 3.2, z: 0, w: 4, h: 1.6, d: 1 }];
    const field = new BotField(
      { boxes: [BOXES[0]!, ...wall], size: SIZE, seed: 1, difficulty: 'normal', playerTeam: PLAYER_TEAM, hunts: true },
      { bots: [], smokeBlocks: () => false, throwGrenade: () => {}, candidates: () => [], spotRate: () => 1, order: () => {} },
    );
    const inWall = (x: number, z: number): boolean => Math.abs(z) < 1.1 && x > -22.5 && x < 20.5;
    const left: number[] = [];
    for (let seed = 0; seed < 6; seed += 1) {
      const brute = new Brute(seed, field.director, null);
      const at = { x: 1, z: 12 };
      let blocked = false;
      for (let t = 0; t < 60 * 30 && at.z > -8; t += 1) {
        field.director.beginTick(1 / 60, t / 60);
        brute.step(1 / 60, {
          x: at.x, feetY: 0, z: at.z, chase: true, tx: 0, ty: 0, tz: -14, goal: false, gx: 0, gz: 0, grounded: true, blocked, speed: 7, hp01: 1,
        });
        const x = at.x + brute.wishX / 60;
        const z = at.z + brute.wishZ / 60;
        blocked = inWall(x, z);
        if (!blocked) Object.assign(at, { x, z });
        else if (!inWall(x, at.z) && Math.abs(x) < 1.6) at.x = x; // 門の柱と柱の間で左右に揺れる
      }
      left.push(at.z);
    }
    expect(left.filter((z) => z > -7)).toEqual([]);
  });
});
