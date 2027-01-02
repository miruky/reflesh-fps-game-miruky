import * as THREE from 'three';
import type { Bot, Difficulty } from '../bot';
import { PLAYER_TEAM } from '../modes';
import { AiDirector, type DirectorHost, type DirectorOptions } from './director';
import { Horde } from './horde';
import { Brute } from './brute';
import type { Mind } from './mind';
import { mixSeed } from './stream';
import type { Goal } from './world';

const SPOTTED = 0.9; // 発見メータがこの値で相手に気付く
const LOST = 0.15;
const FADE = 0.55; // 見えていない間に発見メータが減る速さ(1/s)
const LOSE_S = 0.35; // 視線が切れてから、見失ったと認めるまで
const CHASE_S = 0.3; // 角を曲がった相手の位置を、まだ追える時間
const REPORT_S = 0.3; // 見つけた敵を隊へ知らせる間隔
const ORDER_S = 0.4; // 目的を見直す間隔
const STEP_HEAR_M = 13;

/** 視界に入った相手。距離と視野だけを満たし、遮蔽はまだ調べていない */
export interface Candidate {
  uid: number;
  isPlayer: boolean;
  dist: number;
  eye: { x: number; y: number; z: number };
}

export interface FieldHost extends DirectorHost {
  readonly bots: readonly Bot[];
  /** 視野に入った敵を近い順に */
  candidates(bot: Bot): readonly Candidate[];
  /** 発見メータの進む速さ(1/s) */
  spotRate(bot: Bot, cand: Candidate): number;
  /** その個体の目的を goal に書く。無ければ kind を none にする */
  order(bot: Bot, goal: Goal): void;
}

/** 試合のボット群と頭脳をつなぐ。見る、覚える、目的を渡す、音を届ける */
export class BotField {
  readonly director: AiDirector;
  readonly horde: Horde;
  private readonly byUid = new Map<number, Bot>();
  private readonly downed = new Set<number>();
  private readonly seed: number;
  private brutes = 0;

  constructor(options: DirectorOptions, private readonly host: FieldHost) {
    this.seed = options.seed;
    this.director = new AiDirector(options, host);
    this.horde = new Horde(mixSeed(options.seed, 79), this.director.map.world);
  }

  /** 湧いた個体に頭脳か、燼骸や巨躯の身のこなしを割り当てる。機械は元の動きのまま */
  enroll(bot: Bot, difficulty: Difficulty): void {
    if (bot.kind === 'zombie' && bot.tier !== 'boss') bot.shamble = this.horde.enroll();
    if (bot.kind === 'giant') {
      this.brutes += 1;
      bot.brute = new Brute(mixSeed(this.seed, this.brutes, 83), this.director, this.horde);
    }
    if (bot.kind !== 'humanoid' && bot.kind !== 'master') return;
    const at = bot.position;
    bot.mind = this.director.enroll(bot.uid, bot.team, difficulty, bot.tier, at.x, at.z);
    if (bot.kind === 'master') bot.mind.takeBlade();
    bot.mind.respawn(bot.headingYaw);
  }

  release(bot: Bot): void {
    if (!bot.mind) return;
    this.director.drop(bot.uid);
    bot.mind = null;
  }

  /** 全員を動かす前に呼ぶ */
  begin(dt: number, now: number): void {
    const { byUid, downed, director } = this;
    byUid.clear();
    for (const b of this.host.bots) {
      if (!b.alive) {
        if (b.mind && !downed.has(b.uid)) {
          downed.add(b.uid);
          b.mind.active = false;
          director.fell(b.uid, b.team, b.mind.body.x, b.mind.body.z);
        }
        continue;
      }
      byUid.set(b.uid, b);
      if (!b.mind) continue;
      if (!b.mind.active) {
        b.mind.active = true;
        downed.delete(b.uid);
      }
    }
    director.beginTick(dt, now);
    this.horde.begin(now);
  }

  /** 1体の目と頭を進める。bot.update の前に呼ぶ */
  tick(bot: Bot, mind: Mind, dt: number): void {
    const { director } = this;
    if (director.now >= mind.orderAt) {
      mind.orderAt = director.now + ORDER_S;
      this.host.order(bot, mind.goal);
    }
    if (bot.blind > 0) mind.lose();
    else this.look(bot, mind, dt);
    director.consider(mind);
  }

  private look(bot: Bot, mind: Mind, dt: number): void {
    const { director, host, byUid } = this;
    const { tgt } = mind;
    if (director.takeLook(mind)) {
      const cands = host.candidates(bot);
      const keep = mind.watching;
      const found = this.firstClear(mind, cands, keep);
      if (found) {
        if (found.uid !== keep) bot.spotAwareness *= 0.4; // 相手が替わったら、気付き直す
        mind.watching = found.uid;
        mind.spotRate = host.spotRate(bot, found);
        mind.inSight = true;
      } else {
        mind.inSight = false;
        // 見えていないが視野にはいる相手を、次も先に調べる
        if (cands.length === 0) mind.watching = -1;
      }
      bot.lastRawVisible = mind.inSight;
    }

    const isPlayer = mind.watching === PLAYER;
    const other = isPlayer || mind.watching < 0 ? null : byUid.get(mind.watching) ?? null;
    const there = isPlayer ? director.player.alive : other !== null;
    if (mind.inSight && there) {
      mind.unseenS = 0;
      bot.spotAwareness = Math.min(1.3, bot.spotAwareness + mind.spotRate * dt);
    } else {
      mind.unseenS += dt;
      if (mind.unseenS > LOSE_S) bot.spotAwareness = Math.max(0, bot.spotAwareness - FADE * dt);
    }
    bot.aiState = bot.spotAwareness >= SPOTTED ? 'combat' : bot.spotAwareness <= LOST ? 'patrol' : bot.aiState === 'combat' ? 'search' : bot.aiState;

    if (there && bot.spotAwareness >= SPOTTED && mind.unseenS < LOSE_S) {
      const again = tgt.uid === mind.watching && tgt.visible;
      if (mind.inSight || mind.unseenS < CHASE_S) {
        if (isPlayer) {
          const p = director.player;
          mind.see(PLAYER, true, p.x, p.y, p.z, p.vx, p.vz, p.fx, p.fz);
        } else if (other) {
          const o = other.mind?.body;
          const at = other.getPositionInto(AT);
          const yaw = other.headingYaw + other.motion.aimYaw;
          mind.see(other.uid, false, at.x, at.y + other.headOffsetY, at.z, o?.vx ?? 0, o?.vz ?? 0, -Math.sin(yaw), -Math.cos(yaw));
        }
      }
      if (!again || director.now >= mind.reportAt) {
        mind.reportAt = director.now + REPORT_S;
        director.spotted(mind);
      }
      return;
    }
    if (mind.inSight && there && !tgt.visible && director.now - mind.heard.at > 1) {
      // 視野の端で何かが動いた。そちらを向いて確かめる
      const x = isPlayer ? director.player.x : other!.getPositionInto(AT).x;
      const z = isPlayer ? director.player.z : AT.z;
      mind.hear(x, z, false);
    }
    mind.lose();
  }

  /** 見通せる相手を1人選ぶ。今の相手がまだ見えるなら、少し近いだけの相手には替えない */
  private firstClear(mind: Mind, cands: readonly Candidate[], keep: number): Candidate | null {
    const { body } = mind;
    const { director } = this;
    const near = cands[0]?.dist ?? 0;
    let held = -1;
    for (let i = 0; i < cands.length; i += 1) if (cands[i]!.uid === keep && cands[i]!.dist <= near * 1.8 + 3) held = i;
    for (let i = held >= 0 ? -1 : 0; i < cands.length; i += 1) {
      if (i === held) continue;
      const c = cands[i < 0 ? held : i]!;
      if (director.sight(body.x, body.eyeY, body.z, c.eye.x, c.eye.y, c.eye.z)) return c;
    }
    return null;
  }

  /** 自機の足音。走っている時だけ、壁越しにも近くの敵へ届く */
  footsteps(): void {
    const { player, minds } = this.director;
    for (const m of minds) {
      if (!m.active || m.team === PLAYER_TEAM || m.tgt.visible) continue;
      if (this.director.now - m.heard.at < 0.8) continue;
      if ((m.body.x - player.x) ** 2 + (m.body.z - player.z) ** 2 < STEP_HEAR_M * STEP_HEAR_M) m.hear(player.x, player.z, false);
    }
  }
}

/** 発見候補での自機の番号 */
export const PLAYER = -2;
const AT = new THREE.Vector3();
