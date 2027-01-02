import type { BotTier, Difficulty } from '../bot';
import type { PathStyle } from '../nav';
import type { SolidBox } from './box-world';
import { Mind } from './mind';
import { skillFor, type Skill } from './skill';
import { Squad } from './squad';
import { Stream, mixSeed } from './stream';
import { TacticalMap } from './tactical-map';
import type { AiWorld, Goal, LiveGrenade, PlayerView, Walker } from './world';

const THINKS_PER_TICK = 5;
const THINKS_MAX = 9;
const LOOK_RAYS = 24; // 1ティックに引く視線の上限
const PATHS_PER_TICK = 2;
const PATH_NODES = 600; // 1ティックに道探しで調べるマスの上限。残りは次のティックへ回す
const SHOOT_HOLD_S = 1.5; // 撃つのをやめてから枠を空けるまで
const SHOOT_TURN_S = 6; // 1人が枠を占める長さ
const GRENADE_SPEED = 15.5; // 近くへ投げる速さ。遠い時は GRENADE_SPEED_MAX まで強く投げる
const GRENADE_SPEED_MAX = 20.5;
/** 水平に d、上に h だけ離れた所へ届く、いちばん遅い速さ */
const lobSpeed = (d: number, h: number): number => Math.sqrt(GRENADE_GRAVITY * (h + Math.hypot(h, d)));
export const GRENADE_GRAVITY = 18;
const LOOK_S = [1 / 15, 1 / 8, 1 / 3] as const;
const THINK_S = [0.13, 0.24, 0.5] as const;

export interface DirectorHost {
  /** 煙などで遮られるか */
  smokeBlocks(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  throwGrenade(mind: Mind, x: number, y: number, z: number, vx: number, vy: number, vz: number): void;
}

export interface DirectorOptions {
  boxes: readonly SolidBox[];
  size: number;
  seed: number;
  difficulty: Difficulty;
  /** 自機のチーム番号 */
  playerTeam: number;
  /** 目的の無い敵を自機や激戦地へ寄せるか(対戦だけ。任務では持ち場の周りを巡回させる) */
  hunts: boolean;
  /** 全員が敵の対戦。自機も狙われる的の1つなので、同時に撃てる人数と痛さの上限を緩める */
  solo?: boolean;
  /** 一度倒れたら終わりの任務。撃てる人数と痛さの上限を下げる */
  oneLife?: boolean;
}

const ONE_LIFE_PAIN = 0.55;
// 自機に当てた弾の痛さ。個人戦は狙われる相手が散る分だけ重くし、チーム戦は集まって来る分だけ軽くする
const SOLO_STING = 1.25;
const TEAM_STING = 0.76;

interface Fireteam {
  x: number;
  z: number;
  until: number;
}

interface Shooter {
  uid: number;
  lastAt: number;
  since: number;
}

/** 試合に1つ。全員の頭脳に世界を見せ、考える順番、撃つ人数、跳ぶ人数を仕切る */
export class AiDirector implements AiWorld {
  now = 0;
  readonly map: TacticalMap;
  readonly player: PlayerView = { alive: false, x: 0, y: 0, z: 0, feetY: 0, vx: 0, vz: 0, fx: 0, fz: 1, aliveS: 0 };
  readonly grenades: LiveGrenade[] = [];
  readonly style: PathStyle = { seed: 0, spread: 0, watcher: null, danger: null, maxNodes: 2200 };
  readonly minds: Mind[] = [];
  readonly skill: Skill;
  /** 激戦地。対戦で目的の無い者が向かう */
  readonly hot = { x: 0, z: 0, at: -99 };
  /** このティックに引いた視線の数 */
  rays = 0;
  private paths = 0;
  private nodes = 0;
  private walker: Walker | null = null; // 探している途中の道を待つ者
  /** 自機に当てた弾の痛さの倍率(Skill.power にさらに掛ける) */
  readonly sting: number;
  private readonly shooterCap: number;
  private readonly painCap: number; // 自機が1秒に受ける銃弾の上限(HP)
  private thinks = 0;
  private airborne = 0;
  private hops = 0;
  private hopAt = 0;
  private alive = 0;
  private readonly rand: Stream;
  private readonly squads = new Map<number, Squad>();
  private readonly teams = new Map<number, Fireteam>();
  private readonly orders = new Map<number, number>();
  private readonly anchors = new Map<number, { x: number; z: number }>();
  private readonly shooters: Shooter[] = [];
  private readonly coverOwner: Int32Array;
  private readonly coverUntil: Float32Array;
  private readonly leads = new Map<number, number>();
  private readonly noiseAt = new Map<number, number>();
  private taken = 0;

  constructor(private readonly o: DirectorOptions, private readonly host: DirectorHost) {
    this.map = new TacticalMap(o.boxes, o.size, mixSeed(o.seed, 77));
    this.skill = skillFor(o.difficulty);
    this.shooterCap = Math.max(1, this.skill.shooters + (o.solo ? 2 : 0) - (o.oneLife ? 1 : 0));
    this.painCap = this.skill.damagePerS * (o.solo ? 1.5 : 1) * (o.oneLife ? ONE_LIFE_PAIN : 1);
    this.sting = o.solo ? SOLO_STING : o.hunts ? TEAM_STING : 1;
    this.rand = new Stream(mixSeed(o.seed, 78));
    this.coverOwner = new Int32Array(this.map.covers.length).fill(-1);
    this.coverUntil = new Float32Array(this.map.covers.length);
  }

  /** 新しい個体に頭脳を割り当てる。並び順が種になるので、同じ試合の種なら同じ性格になる */
  enroll(uid: number, team: number, difficulty: Difficulty, tier: BotTier, x: number, z: number): Mind {
    const order = this.orders.size;
    this.orders.set(uid, order);
    const mind = new Mind(this.o.seed, order, uid, team, skillFor(difficulty, tier), tier);
    mind.world = this;
    mind.doubleJumps = tier !== 'normal';
    mind.thinkAt = this.now + (order % 7) * 0.05;
    mind.lookAt = this.now + (order % 5) * 0.04;
    this.minds.push(mind);
    this.anchors.set(uid, { x, z });
    return mind;
  }

  drop(uid: number): void {
    const i = this.minds.findIndex((m) => m.uid === uid);
    if (i >= 0) this.minds.splice(i, 1);
  }

  // ── 1ティックの流れ ──────────────────────────────

  /** 全員を動かす前に呼ぶ。player は先に書いておく */
  beginTick(dt: number, now: number): void {
    this.now = now;
    this.rays = 0;
    this.paths = 0;
    this.nodes = PATH_NODES;
    if (this.walker) this.search(this.walker);
    this.thinks = 0;
    // 踏み切ってから足が離れるまで数コマあり、その間に次の人が跳ばないよう数えておく
    if (this.hops && now - this.hopAt > 0.1) this.hops = 0;
    this.airborne = this.hops;
    this.alive = 0;
    for (const m of this.minds) {
      if (!m.active) continue;
      this.alive += 1;
      if (!m.body.grounded) this.airborne += 1;
    }
    for (const s of this.squads.values()) s.danger.now = now;
    this.taken = Math.max(0, this.taken - this.painCap * dt);
    for (let i = this.shooters.length - 1; i >= 0; i -= 1) {
      const s = this.shooters[i]!;
      const full = this.shooters.length >= this.shooterCap;
      if (now - s.lastAt > SHOOT_HOLD_S || (full && now - s.since > SHOOT_TURN_S)) this.shooters.splice(i, 1);
    }
  }

  /** 今、周りを見る番か。近い敵と戦っている者ほど頻繁に見る */
  takeLook(m: Mind): boolean {
    if (this.now < m.lookAt || this.rays >= LOOK_RAYS) return false;
    m.lookAt = this.now + LOOK_S[this.rank(m)];
    return true;
  }

  /** 番が来ていれば考えさせる */
  consider(m: Mind): void {
    if (!m.urgent && this.now < m.thinkAt) return;
    const late = this.now - m.thinkAt > 0.12;
    if (this.thinks >= (m.urgent || late ? THINKS_MAX : THINKS_PER_TICK)) return;
    this.thinks += 1;
    m.thinkAt = this.now + THINK_S[this.rank(m)] * (0.85 + ((m.uid * 7) % 10) * 0.03);
    m.think();
  }

  private rank(m: Mind): 0 | 1 | 2 {
    const { player } = this;
    const dx = m.body.x - player.x;
    const dz = m.body.z - player.z;
    const d2 = dx * dx + dz * dz;
    const ahead = dx * player.fx + dz * player.fz > 0;
    if (d2 < 900 && ahead) return 0;
    if (d2 < 3600 || m.fighting) return 1;
    return 2;
  }

  // ── AiWorld ──────────────────────────────

  lead(team: number): number {
    return this.leads.get(team) ?? 0;
  }

  setLead(team: number, value: number): void {
    this.leads.set(team, Math.max(-1, Math.min(1, value)));
  }

  /** 視線はすべてここを通す */
  sight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
    this.rays += 1;
    return !this.map.world.blocked(ax, ay, az, bx, by, bz) && !this.host.smokeBlocks(ax, ay, az, bx, by, bz);
  }

  squad(team: number): Squad {
    let s = this.squads.get(team);
    if (!s) {
      s = new Squad(team, this.map.half);
      s.danger.now = this.now;
      this.squads.set(team, s);
    }
    return s;
  }

  takePath(): boolean {
    if (this.walker || this.nodes <= 0 || this.paths >= PATHS_PER_TICK) return false;
    this.paths += 1;
    return true;
  }

  findPath(who: Walker, x: number, z: number, gx: number, gz: number): void {
    if (this.map.nav.beginPath(x, z, gx, gz, this.style)) this.search(who);
    else who.arrive(0);
  }

  private search(who: Walker): void {
    const { nav } = this.map;
    const before = nav.visited;
    const done = nav.stepPath(this.nodes);
    this.nodes -= nav.visited - before;
    this.walker = done ? null : who;
    if (done) who.arrive(nav.endPath(who.path));
  }

  mayJump(): boolean {
    return this.airborne < Math.max(1, Math.floor(this.alive * 0.1));
  }

  noteJump(): void {
    this.airborne += 1;
    this.hops += 1;
    this.hopAt = this.now;
  }

  mayShootPlayer(uid: number): boolean {
    for (const s of this.shooters) {
      if (s.uid !== uid) continue;
      s.lastAt = this.now;
      return true;
    }
    if (this.shooters.length >= this.shooterCap) return false;
    this.shooters.push({ uid, lastAt: this.now, since: this.now });
    return true;
  }

  friendInLine(m: Mind, dx: number, dz: number, dist: number): boolean {
    const { body } = m;
    if (m.team === this.o.playerTeam && this.player.alive && this.inLine(body.x, body.z, dx, dz, dist, this.player.x, this.player.z, 0.9)) return true;
    for (const other of this.minds) {
      if (other === m || other.team !== m.team || !other.active) continue;
      if (Math.abs(other.body.y - body.y) > 1.6) continue;
      if (this.inLine(body.x, body.z, dx, dz, dist, other.body.x, other.body.z, 0.55)) return true;
    }
    return false;
  }

  private inLine(x: number, z: number, dx: number, dz: number, dist: number, px: number, pz: number, r: number): boolean {
    const ex = px - x;
    const ez = pz - z;
    const along = ex * dx + ez * dz;
    return along > 0.3 && along < dist && Math.abs(ex * dz - ez * dx) < r;
  }

  crowd(m: Mind): void {
    const { body, avoid } = m;
    let ax = 0;
    let az = 0;
    for (const other of this.minds) {
      if (other === m || !other.active) continue;
      let dx = body.x - other.body.x;
      const dz = body.z - other.body.z;
      if (dx === 0 && dz === 0) dx = m.uid > other.uid ? 0.01 : -0.01;
      const d2 = dx * dx + dz * dz;
      if (d2 > 3.6 || Math.abs(other.body.y - body.y) > 1.5) continue;
      const d = Math.sqrt(d2);
      const push = (1.9 - d) / 1.9;
      // 正面からのすれ違いでは、そろって左へよける
      ax += (dx / d) * push + (dz / d) * push * 0.6;
      az += (dz / d) * push - (dx / d) * push * 0.6;
    }
    const { player } = this;
    if (m.team === this.o.playerTeam && player.alive) {
      const dx = body.x - player.x;
      const dz = body.z - player.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.8 && d > 1e-3) {
        ax += (dx / d) * 1.2;
        az += (dz / d) * 1.2;
      } else if (d < 26) {
        // 自機の射線の前にいたら横へ抜ける
        const along = dx * player.fx + dz * player.fz;
        const off = dx * -player.fz + dz * player.fx;
        const room = 1 + along * 0.06;
        if (along > 0.5 && Math.abs(off) < room) {
          const s = off >= 0 ? 1 : -1;
          ax += -player.fz * s * 1.3;
          az += player.fx * s * 1.3;
        }
      }
    }
    avoid.x = Math.max(-1.3, Math.min(1.3, ax));
    avoid.z = Math.max(-1.3, Math.min(1.3, az));
  }

  coverFree(index: number, uid: number): boolean {
    return this.coverUntil[index]! < this.now || this.coverOwner[index] === uid;
  }

  claimCover(index: number, uid: number): boolean {
    if (!this.coverFree(index, uid)) return false;
    this.coverOwner[index] = uid;
    this.coverUntil[index] = this.now + 7;
    return true;
  }

  /** 目的の無い時の行き先。3〜4人で同じ辺りへ向かい、点は少しずらす */
  roam(m: Mind, out: Goal): void {
    const order = this.orders.get(m.uid) ?? 0;
    const solo = m.team > 1; // 個人戦は1人ずつ別のチーム
    const key = solo ? m.team * 64 : m.team * 64 + (order >> 2);
    let t = this.teams.get(key);
    if (!t) {
      t = { x: 0, z: 0, until: -1 };
      this.teams.set(key, t);
    }
    if (this.now >= t.until || Math.hypot(t.x - m.body.x, t.z - m.body.z) < 7) this.pickArea(m, t, solo);
    const a = order * 2.4;
    const r = solo ? 0 : 2.5 + (order % 3) * 1.6;
    out.x = t.x + Math.cos(a) * r;
    out.z = t.z + Math.sin(a) * r;
    if (!this.map.nav.isOpen(out.x, out.z)) {
      out.x = t.x;
      out.z = t.z;
    }
    out.r = 3;
  }

  private pickArea(m: Mind, t: Fireteam, solo: boolean): void {
    const { rand, map, player } = this;
    t.until = this.now + rand.range(14, 26);
    const { pois } = map;
    if (!this.o.hunts) {
      const home = this.anchors.get(m.uid);
      const hx = home?.x ?? m.body.x;
      const hz = home?.z ?? m.body.z;
      this.nearPoi(hx, hz, 4, 32, t, m);
      return;
    }
    const r = rand.next();
    const foe = m.team !== this.o.playerTeam;
    if (foe && player.alive && r < this.skill.hunt + (solo ? 0.13 : 0)) {
      // 自機の正確な位置は渡さない。だいたいの方面だけ
      const a = rand.range(0, Math.PI * 2);
      const d = rand.range(8, 24);
      this.nearPoi(player.x + Math.cos(a) * d, player.z + Math.sin(a) * d, 0, 26, t, m);
      return;
    }
    if (r < 0.8 && this.now - this.hot.at < 20) {
      this.nearPoi(this.hot.x + rand.range(-14, 14), this.hot.z + rand.range(-14, 14), 0, 30, t, m);
      return;
    }
    if (pois.length === 0) return;
    let best = -Infinity;
    for (let i = 0; i < 6; i += 1) {
      const q = pois[Math.floor(rand.next() * pois.length)]!;
      const d = Math.hypot(q.x - m.body.x, q.z - m.body.z);
      const s = -Math.abs(d - 45) - Math.hypot(q.x, q.z) * 0.25 + rand.range(0, 20);
      if (s <= best) continue;
      best = s;
      t.x = q.x;
      t.z = q.z;
    }
  }

  private nearPoi(x: number, z: number, minD: number, maxD: number, t: Fireteam, m: Mind): void {
    const { pois } = this.map;
    let seen = 0;
    for (const q of pois) {
      const d = Math.hypot(q.x - x, q.z - z);
      if (d < minD || d > maxD || Math.hypot(q.x - m.body.x, q.z - m.body.z) < 6) continue;
      seen += 1;
      if (this.rand.next() * seen >= 1) continue;
      t.x = q.x;
      t.z = q.z;
    }
    if (seen > 0) return;
    const inside = this.map.half - 4;
    t.x = Math.max(-inside, Math.min(inside, x));
    t.z = Math.max(-inside, Math.min(inside, z));
  }

  // ── 出来事 ──────────────────────────────

  /** 見えている相手を隊に知らせる */
  spotted(m: Mind): void {
    const t = m.tgt;
    this.squad(m.team).report(t.uid, t.isPlayer, t.x, t.y, t.z, t.vx, t.vz, this.now, m.uid);
  }

  /** 倒れた。隊はその辺りを避け、撃った相手を忘れる */
  fell(uid: number, team: number, x: number, z: number): void {
    const squad = this.squads.get(team);
    squad?.danger.mark(x, z);
    for (const s of this.squads.values()) s.forget(uid);
    for (const m of this.minds) {
      if (m.tgt.uid === uid) m.forget();
      if (m.team === team && m.uid !== uid && Math.hypot(m.body.x - x, m.body.z - z) < 16) m.mateDown();
    }
    const i = this.shooters.findIndex((s) => s.uid === uid);
    if (i >= 0) this.shooters.splice(i, 1);
  }

  /** 銃声。撃った側でない者が聞く */
  noise(uid: number, team: number, x: number, z: number, radius: number, loud = true): void {
    if (this.now - (this.noiseAt.get(uid) ?? -9) < 0.45) return;
    this.noiseAt.set(uid, this.now);
    for (const m of this.minds) {
      if (!m.active || m.team === team || m.tgt.visible) continue;
      if ((m.body.x - x) ** 2 + (m.body.z - z) ** 2 < radius * radius) m.hear(x, z, loud);
    }
  }

  /** 弾の通り道の近くにいた敵の頭を下げさせる */
  whizz(team: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, len: number): void {
    for (const m of this.minds) {
      if (!m.active || m.team === team) continue;
      const ex = m.body.x - ox;
      const ey = m.body.y + 0.4 - oy;
      const ez = m.body.z - oz;
      const along = ex * dx + ey * dy + ez * dz;
      if (along < 1 || along > len) continue;
      const q = (ex - dx * along) ** 2 + (ey - dy * along) ** 2 + (ez - dz * along) ** 2;
      if (q < 3) m.nearMiss();
    }
  }

  /**
   * 自機へ飛ぶ弾を撃つ直前に直す。枠の無い者、画面の外からの最初の弾、
   * 1秒あたりの上限を越えた弾は、体のすぐ脇を通す(音と曳光で気付ける)。
   * 頭脳の無い機械(ドローン、砲台)は m が null で、上限だけを守らせる。
   */
  fairShot(m: Mind | null, ox: number, oy: number, oz: number, dir: { x: number; y: number; z: number }, damage: number): void {
    const { player } = this;
    if (!player.alive || m?.team === this.o.playerTeam) return;
    const ex = player.x - ox;
    const ez = player.z - oz;
    const flat = Math.hypot(dir.x, dir.z) || 1e-6;
    const ux = dir.x / flat;
    const uz = dir.z / flat;
    const along = ex * ux + ez * uz;
    if (along <= 0) return;
    const off = ex * -uz + ez * ux; // 正なら自機は弾の右側
    const y = oy + (dir.y / flat) * along;
    if (Math.abs(off) > 0.5 || y < player.feetY - 0.1 || y > player.y + 0.35) return;
    const onScreen = (-ex * player.fx - ez * player.fz) / (Math.hypot(ex, ez) || 1) > 0.5;
    const roll = ((m?.uid ?? 0) * 13 + Math.floor(this.now * 10)) % 7;
    let astray = false;
    if (m) {
      const warned = this.now - m.shotAtPlayerAt < 5;
      // 画面の外からは、気付かせる初弾のあとも、半分は脇を通す
      astray = !onScreen && (!warned || roll < 4);
      m.shotAtPlayerAt = this.now;
    }
    if (!astray && player.aliveS > 1.3 && (!m || this.mayShootPlayer(m.uid)) && this.taken + damage <= this.painCap) {
      this.taken += damage;
      return;
    }
    // 自機の中心から 0.62〜1.1m 脇へ。元から寄っていた側へ逃がす
    const side = off >= 0 ? -1 : 1;
    const shift = side * (0.62 + roll * 0.08) + off;
    dir.x = (ux * along - uz * shift) * (flat / along);
    dir.z = (uz * along + ux * shift) * (flat / along);
    const len = Math.hypot(dir.x, dir.y, dir.z);
    dir.x /= len;
    dir.y /= len;
    dir.z /= len;
  }

  mayThrow(m: Mind, x: number, y: number, z: number): boolean {
    for (const other of this.minds) {
      if (other.team === m.team && other !== m && other.active && Math.hypot(other.body.x - x, other.body.z - z) < 7) return false;
    }
    const d = Math.hypot(x - m.body.x, z - m.body.z);
    return d >= 4 && lobSpeed(d, y - m.body.eyeY - 0.1) <= GRENADE_SPEED_MAX;
  }

  requestThrow(m: Mind, x: number, y: number, z: number): boolean {
    if (!this.mayThrow(m, x, y, z)) return false;
    const { body } = m;
    const ox = body.x;
    const oy = body.eyeY + 0.1;
    const oz = body.z;
    const dx = x - ox;
    const dz = z - oz;
    const d = Math.hypot(dx, dz);
    const h = y - oy;
    const speed = Math.min(GRENADE_SPEED_MAX, Math.max(GRENADE_SPEED, lobSpeed(d, h) * 1.03));
    const v2 = speed * speed;
    const root = v2 * v2 - GRENADE_GRAVITY * (GRENADE_GRAVITY * d * d + 2 * h * v2);
    if (root < 0) return false;
    const low = Math.atan((v2 - Math.sqrt(root)) / (GRENADE_GRAVITY * d));
    const high = Math.atan((v2 + Math.sqrt(root)) / (GRENADE_GRAVITY * d));
    // 低い弾道の途中に壁があれば、山なりに越す
    const clear = this.sight(ox, oy, oz, ox + dx * 0.5, oy + Math.tan(low) * d * 0.5 - (GRENADE_GRAVITY * (d * 0.5) ** 2) / (2 * v2 * Math.cos(low) ** 2), oz + dz * 0.5);
    const a = clear ? Math.max(low, 0.18) : high;
    this.squad(m.team).lastGrenadeAt = this.now;
    this.host.throwGrenade(m, ox, oy, oz, (dx / d) * Math.cos(a) * speed, Math.sin(a) * speed, (dz / d) * Math.cos(a) * speed);
    return true;
  }
}
