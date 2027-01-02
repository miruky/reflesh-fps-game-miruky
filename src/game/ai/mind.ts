import { wrapAngle } from '../aimassist';
import type { BotTier, BotTuning } from '../bot';
import { ACT_COUNT, ACT_NAMES, Act, type ActId, type ActName } from './acts';
import { Aim, Trigger } from './aim';
import { Legs } from './legs';
import { rollPersonality, type Personality } from './personality';
import type { Skill } from './skill';
import { Stream, mixSeed } from './stream';
import { EYE_CROUCH, type CoverSpot, type Perch } from './tactical-map';
import type { AiWorld, Goal } from './world';

/** 体から頭脳へ渡す、いまの体の状態 */
export interface BodyState {
  x: number;
  y: number;
  z: number;
  feetY: number;
  eyeY: number;
  vx: number;
  vz: number;
  grounded: boolean;
  /** 進もうとして阻まれている */
  blocked: boolean;
  hp01: number;
  /** 駆け足の速さ(m/s) */
  speed: number;
  blind: boolean;
  feared: boolean;
}

/** 頭脳から体への指示 */
export interface MindOut {
  wishX: number;
  wishZ: number;
  faceYaw: number;
  crouch: number;
  lean: number;
  sprint: boolean;
  aim01: number;
  /** 0=跳ばない。正なら上向きの速さ */
  hopV: number;
  hop: 'jump' | 'dodge' | 'vault' | 'climb';
  slide: boolean;
  /** この一瞬に弾を出す */
  shoot: boolean;
  sidearm: boolean;
  /** 弾の散らばりの倍率 */
  spreadMul: number;
  melee: boolean;
}

export interface Target {
  uid: number;
  isPlayer: boolean;
  /** 目の位置 */
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** 相手の向き */
  fx: number;
  fz: number;
  visible: boolean;
  seenAt: number;
  sinceVisible: number;
}

type HopReason = 'step' | 'cover' | 'fight' | 'corner' | 'evade' | 'run';

const COVER_R = 17;
const MAX_NEAR = 96;
const NEAR = new Int32Array(MAX_NEAR);
const POINT = { x: 0, z: 0 };
const GRAVITY = 18;
const JUMP_V = 5.9;
const HOP_GAP_S = 4; // 続けて跳ばない最短の間隔
const BLADE_ONLY_M = 4; // 刀を持つ者が、撃たずに斬りに行く間合い

function near(d: number, at: number, width: number): number {
  const q = (d - at) / width;
  return Math.exp(-q * q);
}

/** 人型1体の頭脳。think() で行動を選び、control() が毎ティック手足へ翻訳する */
export class Mind {
  readonly p: Personality;
  readonly seed: number;
  readonly legs: Legs;
  readonly aim: Aim;
  readonly trigger: Trigger;
  readonly out: MindOut = {
    wishX: 0, wishZ: 0, faceYaw: 0, crouch: 0, lean: 0, sprint: false, aim01: 0,
    hopV: 0, hop: 'jump', slide: false, shoot: false, sidearm: false, spreadMul: 1, melee: false,
  };
  readonly body: BodyState = {
    x: 0, y: 0, z: 0, feetY: 0, eyeY: 0, vx: 0, vz: 0, grounded: true, blocked: false, hp01: 1, speed: 6.8, blind: false, feared: false,
  };
  readonly tgt: Target = {
    uid: -1, isPlayer: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, fx: 0, fz: 1, visible: false, seenAt: -99, sinceVisible: 0,
  };
  readonly goal: Goal = { kind: 'none', x: 0, z: 0, r: 3 };
  /** 仲間を避ける向き。world.crowd が書く */
  readonly avoid = { x: 0, z: 0 };
  world: AiWorld | null = null;
  /** 次に、巡回の行き先を決める / 目的を見直す / 考える / 周りを見る / 仲間に知らせる時刻 */
  private goalAt = 0;
  orderAt = 0;
  thinkAt = 0;
  lookAt = 0;
  reportAt = 0;
  /** 目で追っている相手。気付く前の、ちらりと見えた相手も含む */
  watching = -1;
  inSight = false;
  unseenS = 99;
  spotRate = 0;
  urgent = true;
  act: ActId = Act.patrol;
  actS = 0;
  /** 逃げ続ける(追跡任務の標的) */
  fleeMode = false;
  private blade = false;
  /** 二段跳びができる(精鋭と達人) */
  doubleJumps = false;
  /** 制圧されている強さ 0..1 */
  suppressed = 0;
  /** 直近に受けた弾の向き(自分から撃った相手へ) */
  readonly heard = { x: 0, z: 0, at: -99, loud: false };
  throwLeft = 0;
  meleeLeft = 0;
  /** 生きて動いているか。体が毎ティック書く */
  active = true;
  /** 最後に自機へ弾を飛ばした時刻 */
  shotAtPlayerAt = -99;
  private lastAct: ActId = Act.patrol;
  private readonly rand: Stream;
  private readonly trait: Stream;
  private readonly scores = new Float32Array(ACT_COUNT);
  private now = 0;
  private lockS = 0;
  private lenS = 0;
  private phase = 0;
  private phaseS = 0;
  private gx = 0;
  private gz = 0;
  private cover = -1;
  private lastCover = -1;
  private peeks = 0;
  private peekKind = 0;
  private peekShift = 0;
  private hurtS = 99;
  private hits = 0;
  private hitDirX = 0;
  private hitDirZ = 0;
  private reaction = 0;
  private hopIn = 0;
  private hopChanceIn = 0;
  private slideIn = 0;
  private meleeIn = 0;
  private throwAt = { x: 0, y: 0, z: 0 };
  private perch: Perch | null = null;
  private perchI = 0;
  private mood = 0;
  private curiousAt = 0; // この時刻までは、音がしても見に行かない
  private glance = 0;
  private glanceYaw = 0;
  private glanceIn = 1;
  private avoidIn = 0;
  private lineIn = 0;
  private lineFree = true;
  private aimHead = false;
  private nextPauseAt = 4;
  private arrived = false;
  private orbit: number;

  constructor(seed: number, order: number, readonly uid: number, readonly team: number, public skill: Skill, tier: BotTier) {
    this.seed = mixSeed(seed, order, 0);
    this.trait = new Stream(mixSeed(seed, order, 1));
    this.rand = new Stream(mixSeed(seed, order, 2));
    this.p = rollPersonality(this.trait, order, tier);
    this.legs = new Legs(this.rand);
    this.aim = new Aim(new Stream(mixSeed(seed, order, 3)));
    this.trigger = new Trigger(this.p, this.rand);
    this.orbit = this.trait.range(0, Math.PI * 2);
    this.hopIn = this.trait.range(2, 9);
    this.nextPauseAt = this.trait.range(3, 12);
  }

  /** 達人になる。隠れず、間合いを詰めて回り込み、刀を振る */
  takeBlade(): void {
    const { p } = this;
    const { weights: w } = p;
    this.doubleJumps = true;
    this.blade = true;
    p.range = 5;
    p.aggr = 0.95;
    p.patience = 0.2;
    p.jumpy = Math.max(p.jumpy, 0.7);
    p.slidey = Math.max(p.slidey, 0.7);
    for (const a of [Act.peek, Act.crouchFire, Act.holdAngle, Act.suppress, Act.relocate, Act.perch, Act.flee, Act.backpedal]) w[a] = 0.2;
    w[Act.rush] = 2.2;
    w[Act.circle] = 1.9;
    w[Act.melee] = 1.6;
  }

  get actName(): ActName {
    return ACT_NAMES[this.act]!;
  }

  /** 計測用。今の行動の名前と、進もうとしている速さ */
  get actionName(): string {
    return this.actName;
  }

  get wishSpeed(): number {
    return Math.hypot(this.out.wishX, this.out.wishZ);
  }

  respawn(yaw: number): void {
    this.legs.reset();
    this.aim.reset(yaw);
    this.trigger.reset();
    this.tgt.visible = false;
    this.tgt.seenAt = -99;
    this.tgt.uid = -1;
    this.heard.at = -99;
    this.suppressed = 0;
    this.hits = 0;
    this.hurtS = 99;
    this.cover = -1;
    this.perch = null;
    this.throwLeft = 0;
    this.meleeLeft = 0;
    this.mood = 0;
    this.act = Act.patrol;
    this.lockS = 0;
    this.lenS = 0;
    this.urgent = true;
    this.goalAt = 0;
    this.orderAt = 0;
    this.watching = -1;
    this.inSight = false;
    this.unseenS = 99;
    this.shotAtPlayerAt = -99;
    this.arrived = false;
    this.body.vx = 0;
    this.body.vz = 0;
    this.hopIn = Math.max(this.hopIn, 2);
  }

  // ── 知覚からの入力 ──────────────────────────────

  /** 相手が見えている間、毎ティック呼ぶ */
  see(uid: number, isPlayer: boolean, x: number, y: number, z: number, vx: number, vz: number, fx: number, fz: number): void {
    const t = this.tgt;
    if (t.uid !== uid) {
      t.sinceVisible = 0;
      this.aim.drop();
      this.urgent = true;
      this.react(t.visible ? 1.25 : 1);
    } else if (!t.visible) {
      const gone = this.now - t.seenAt;
      // 待ち構えていた所へ出てきた相手には速い
      this.react(this.act === Act.holdAngle ? 0.65 : gone < 1.2 ? 0.5 : gone < 4 ? 0.8 : 1);
      t.sinceVisible = 0;
      this.urgent = true;
    }
    t.uid = uid;
    t.isPlayer = isPlayer;
    t.x = x;
    t.y = y;
    t.z = z;
    t.vx = vx;
    t.vz = vz;
    t.fx = fx;
    t.fz = fz;
    t.visible = true;
    t.seenAt = this.now;
  }

  /** 相手が見えなくなった */
  lose(): void {
    if (!this.tgt.visible) return;
    this.tgt.visible = false;
    this.aim.drop();
    this.urgent = true;
  }

  forget(): void {
    this.tgt.visible = false;
    this.tgt.uid = -1;
    this.tgt.seenAt = -99;
    this.urgent = true;
    // 倒した後に周りを見る癖
    if (this.p.checksAround) this.glanceIn = 0;
    this.mood = Math.min(0.25, this.mood + 0.1);
  }

  /** 音を聞いた。遠いほど方向も距離もぼやける */
  hear(x: number, z: number, loud: boolean): void {
    const d = Math.hypot(x - this.body.x, z - this.body.z);
    const blur = Math.min(7, d * 0.12);
    if (this.now - this.heard.at > 1.5 && !this.tgt.visible) this.urgent = true;
    this.heard.x = x + this.rand.range(-blur, blur);
    this.heard.z = z + this.rand.range(-blur, blur);
    this.heard.at = this.now;
    this.heard.loud = loud;
  }

  /** 弾が命中した。(dx,dz) は撃った相手の向き */
  hurt(dx: number, dz: number, damage01: number): void {
    this.hits = this.hurtS < 0.9 ? this.hits + 1 : 1;
    this.hurtS = 0;
    this.hitDirX = dx;
    this.hitDirZ = dz;
    this.suppressed = Math.min(1, this.suppressed + 0.3 + damage01);
    this.mood = Math.max(-0.3, this.mood - 0.08);
    this.urgent = true;
    if (!this.tgt.visible && (dx !== 0 || dz !== 0)) {
      this.heard.x = this.body.x + dx * 14;
      this.heard.z = this.body.z + dz * 14;
      this.heard.at = this.now;
      this.heard.loud = true;
    }
  }

  /** 弾が近くをかすめた */
  nearMiss(): void {
    this.suppressed = Math.min(1, this.suppressed + 0.16);
  }

  mateDown(): void {
    this.mood = Math.max(-0.3, this.mood - 0.12);
  }

  private react(mul: number): void {
    const { skill, p } = this;
    const behind = this.hurtS < 0.6 ? 1.15 : 1;
    this.reaction = Math.max(0.18, this.rand.gauss(skill.reactionS, skill.reactionSd) * p.reactMul * mul * behind);
  }

  /** 今の行動をあきらめて選び直す */
  giveUp(): void {
    this.lockS = 0;
    this.lenS = 0;
    this.urgent = true;
  }

  /** 撃ち合いの最中か(音楽や向きの判断に使う) */
  get fighting(): boolean {
    return this.tgt.visible || this.now - this.tgt.seenAt < 1.2;
  }

  // ── 考える ──────────────────────────────

  /** 行動を見直す。呼ぶ間隔は世界(director)が重要度で決める */
  think(): void {
    this.urgent = false;
    const { scores, tgt, body, world, p, skill } = this;
    scores.fill(0);
    const lost = this.now - tgt.seenAt;
    const known = tgt.uid !== -1 && lost < 4 + p.patience * 6;
    const d = Math.hypot(tgt.x - body.x, tgt.z - body.z);
    const threat = this.nearGrenade();
    const aggr = Math.max(0, Math.min(1, p.aggr + this.mood + (world ? world.lead(this.team) * 0.12 : 0)));
    const ammo = this.trigger.ammo01;
    const goal = this.goal;
    const gd = goal.kind === 'none' ? 0 : Math.hypot(goal.x - body.x, goal.z - body.z);
    const away = goal.kind !== 'none' && gd > goal.r;
    const held = goal.kind === 'site' || goal.kind === 'zone';

    if (threat) {
      this.begin(Act.evade, 0.9);
      return;
    }
    if (this.fleeMode || body.feared) {
      if (this.act !== Act.flee || this.actS > this.lenS) {
        this.begin(Act.flee, 1.6);
        this.takeCover('flee'); // 前の隠れ場所は、相手の側にあることが多い
      }
      return;
    }
    if (body.blind) {
      this.begin(Act.pause, 0.8);
      return;
    }
    // 手が離せない動きの途中
    if (this.throwLeft > 0 || this.meleeLeft > 0) return;
    const keep = this.actS < this.lockS && !(this.hits >= 2 && this.hurtS < 0.2);
    if (keep) return;
    // 爆弾の設置と解除の間は持ち場を離れない
    if (goal.kind === 'site' && !away && !tgt.visible) {
      if (this.act !== Act.defend || this.actS > this.lenS) this.begin(Act.defend, this.rand.range(3, 6));
      return;
    }

    if (known) this.scoreFight(d, lost, aggr, ammo, away, gd, held);
    else if (goal.kind === 'route') scores[Act.march] = 1;
    else {
      const sound = this.now - this.heard.at;
      if (sound < 5 && this.now > this.curiousAt) scores[Act.investigate] = (this.heard.loud ? 0.72 : 0.6) * (0.6 + 0.7 * aggr) * (goal.kind === 'none' ? 1 : 0.35);
      const mate = world?.squad(this.team).nearest(body.x, body.z, this.now, 5, 0.3 + p.reactMul * 0.3, 55);
      if (mate) scores[Act.assist] = 0.75 * (goal.kind === 'none' || goal.kind === 'follow' ? 1 : 0.4) * (0.7 + skill.tactics * 0.3);
      if (ammo < 0.55) scores[Act.reload] = 0.9 * (1 - ammo);
      if (goal.kind === 'follow') scores[Act.follow] = 0.85;
      else if (away) scores[Act.objective] = 0.95;
      else if (goal.kind !== 'none') scores[Act.defend] = 0.95;
      else scores[Act.patrol] = 0.5;
      if (this.now > this.nextPauseAt && goal.kind !== 'follow' && goal.kind !== 'pickup') scores[Act.pause] = 0.42 + 0.35 * (1 - skill.level / 3);
      if (world && world.map.perches.length > 0 && goal.kind === 'none') scores[Act.perch] = p.weights[Act.perch]! > 1.5 ? 0.4 : 0.05;
    }
    this.pick();
  }

  private scoreFight(d: number, lost: number, aggr: number, ammo: number, away: boolean, gd: number, held: boolean): void {
    const { scores: s, tgt, body, world, p, skill } = this;
    const vis = tgt.visible;
    const h = body.hp01;
    const low = 1 - h;
    const sup = this.suppressed;
    const squad = world?.squad(this.team) ?? null;
    const hasGun = tgt.isPlayer ? (world?.mayShootPlayer(this.uid) ?? true) : true;
    const shootMul = hasGun ? 1 : 0.4;
    const moveMul = hasGun ? 1 : 1.5;
    const cover = world ? this.findCover('peek') : -1;
    const C = cover >= 0 ? 1 : 0;
    const perched = this.perch !== null && this.act === Act.perch;
    const tied = held && !away; // 拠点の中で戦っている
    if (vis) {
      s[Act.peek] = 0.95 * C * (0.55 + 0.45 * low + 0.3 * sup) * (d > 7 ? 1 : 0.35) * shootMul;
      s[Act.strafe] = (0.3 + 0.55 * near(d, 12, 11)) * shootMul;
      s[Act.circle] = 0.75 * near(d, 6.5, 4.5) * (0.5 + 0.5 * h) * shootMul;
      s[Act.crouchFire] = 0.55 * near(d, 24, 13) * (1 - sup) * (0.6 + p.crouchy) * shootMul;
      s[Act.rush] = 0.9 * aggr * near(d, p.range + 9, 10) * (h > 0.5 ? 1 : 0.4) * (squad?.open('rush', this.now) ?? true ? 1 : 0.2) * (tied ? 0.3 : 1);
      s[Act.backpedal] = 0.85 * low * (d < 15 ? 1 : 0.3) + (d < p.range * 0.45 ? 0.35 : 0);
      s[Act.advance] = world ? 0.85 * aggr * (d > p.range * 1.3 ? 1 : 0.25) * skill.tactics * moveMul * (tied ? 0.3 : 1) : 0;
      s[Act.flank] = world && squad!.open('flank', this.now) ? 0.62 * skill.tactics * (d > 12 && d < 48 ? 1 : 0.15) * moveMul * (tied ? 0 : 1) : 0;
      s[Act.relocate] = world ? 0.9 * sup * (this.hits >= 2 ? 1.3 : 0.7) + (hasGun ? 0 : 0.4) : 0;
      s[Act.melee] = d < 3 ? 1.1 + (ammo < 0.1 ? 0.5 : 0) : d < 5 && ammo <= 0 ? 0.9 : 0;
      s[Act.flee] = world && h < 0.34 ? 1.05 * (1 - aggr * 0.6) * (0.5 + sup * 0.6) : 0;
      s[Act.suppress] = hasGun ? 0 : 0.45;
      if (this.mayLob(d)) s[Act.grenade] = 0.72;
      if (perched) s[Act.perch] = d > 9 ? 1.2 : 0.2;
      if (d > 32 && away) s[Act.objective] = 0.75;
    } else {
      s[Act.suppress] = lost < 2.6 && ammo > 0.4 && d > 8 && (squad?.open('suppress', this.now) ?? true) ? 0.62 : 0;
      s[Act.holdAngle] = (0.3 + 0.5 * p.patience) * (C ? 1.1 : 0.75) * (lost < 5 ? 1 : 0.6);
      s[Act.peek] = lost < 3 ? 0.6 * C : 0;
      s[Act.search] = (0.25 + 0.95 * aggr) * Math.min(1, 0.45 + lost * 0.25) * (h > 0.4 ? 1 : 0.5) * (tied ? 0.35 : 1);
      s[Act.flank] = world && squad!.open('flank', this.now) ? 0.55 * skill.tactics * (d > 10 && d < 48 ? 1 : 0.2) * (tied ? 0 : 1) : 0;
      s[Act.advance] = world ? 0.9 * aggr * (d > p.range ? 1 : 0.35) * skill.tactics * (tied ? 0.3 : 1) : 0;
      s[Act.relocate] = world ? 0.7 * sup + 0.15 : 0;
      s[Act.flee] = world && h < 0.3 ? 0.7 * (1 - aggr * 0.6) : 0;
      if (perched) s[Act.perch] = 1;
      if (away) s[Act.objective] = 0.6 + Math.min(0.35, lost * 0.08);
      else if (tied) s[Act.defend] = 0.7;
      if (this.goal.kind === 'follow') s[Act.follow] = 0.35 + Math.min(0.4, gd / 60);
      if (lost > 0.6 && lost < 6 && this.mayLob(d)) s[Act.grenade] = 0.8;
    }
    // 弾切れは近ければ拳銃か殴り、離れていれば隠れて込め直す
    if (ammo < p.reloadAt || ammo <= 0) {
      const dry = ammo <= 0 ? 1 : 0;
      s[Act.reload] = (vis ? (dry ? 1.3 : 0.35) : 1.05) * (1 - ammo) * (d < 6 && vis ? 0.35 : 1);
    }
  }

  /** 手榴弾を投げてよい間合いと間隔か */
  private mayLob(d: number): boolean {
    const gap = this.skill.grenadeGapS;
    const squad = this.world?.squad(this.team);
    return gap > 0 && squad !== undefined && d > 9 && d < 22 && this.body.grounded
      && this.now - squad.lastGrenadeAt > gap && squad.open('grenade', this.now);
  }

  /** 点の高い方から、くじ引きで1つ選ぶ */
  private pick(): void {
    const { scores, rand, p } = this;
    const current = this.act;
    let a = -1;
    let b = -1;
    let c = -1;
    for (let i = 0; i < ACT_COUNT; i += 1) {
      if (scores[i]! <= 0) continue;
      let v = scores[i]! * p.weights[i]! * rand.range(0.85, 1.15);
      if (i === current) v *= this.actS > this.lenS ? 0.8 : 1.25;
      else if (i === this.lastAct) v *= 0.78;
      scores[i] = v;
      if (a < 0 || v > scores[a]!) {
        c = b;
        b = a;
        a = i;
      } else if (b < 0 || v > scores[b]!) {
        c = b;
        b = i;
      } else if (c < 0 || v > scores[c]!) c = i;
    }
    if (a < 0) {
      this.begin(Act.patrol, 4);
      return;
    }
    const bar = scores[a]! * 0.75;
    const wb = b >= 0 && scores[b]! >= bar ? scores[b]! : 0;
    const wc = c >= 0 && scores[c]! >= bar ? scores[c]! : 0;
    let r = rand.next() * (scores[a]! + wb + wc);
    let chosen = a;
    r -= scores[a]!;
    if (r > 0 && wb > 0) {
      chosen = b;
      r -= wb;
    }
    if (r > 0 && wc > 0) chosen = c;
    // 途中の行動は続ける。終わっていれば同じ行動でも入り直す
    if (chosen === current && this.actS < this.lenS) return;
    this.enter(chosen as ActId);
  }

  private begin(act: ActId, lenS: number, lockS = lenS * 0.6): void {
    if (act !== this.act) this.lastAct = this.act;
    this.act = act;
    this.actS = 0;
    this.lenS = lenS;
    this.lockS = lockS;
    this.phase = 0;
    this.phaseS = 0;
    this.arrived = false;
    if (act !== Act.perch) this.perch = null;
  }

  private enter(act: ActId): void {
    const { rand, p, tgt, body, world } = this;
    const squad = world?.squad(this.team);
    switch (act) {
      case Act.peek: {
        this.begin(act, rand.range(3.5, 8), 1.1);
        this.takeCover('peek');
        this.peeks = Math.round(rand.range(2, 4.5));
        // 出る途中で見つかっているなら、先に一度撃つ
        this.phase = 0;
        return;
      }
      case Act.strafe:
        this.begin(act, rand.range(0.9, 2.8), 0.6);
        return;
      case Act.circle:
        this.begin(act, rand.range(1, 2.2), 0.6);
        this.peekShift = rand.sign();
        return;
      case Act.crouchFire:
        this.begin(act, rand.range(0.9, 2), 0.7);
        return;
      case Act.rush:
        squad?.claim('rush', this.uid, this.now, 3);
        this.begin(act, rand.range(1.6, 3.4), 0.9);
        return;
      case Act.backpedal:
        this.begin(act, rand.range(1, 2.4), 0.7);
        return;
      case Act.reload:
        this.trigger.startReload();
        this.begin(act, Math.max(0.8, this.trigger.reloadLeft + 0.15), 0.5);
        this.takeCover('hide');
        return;
      case Act.flank: {
        const g = this.flankPoint();
        if (!g || !squad?.claim('flank', this.uid, this.now, 9)) {
          this.enter(Act.advance);
          return;
        }
        this.begin(act, rand.range(5, 10), 1.6);
        return;
      }
      case Act.suppress:
        squad?.claim('suppress', this.uid, this.now, 3);
        this.begin(act, rand.range(1.4, 3.4) * (p.burstMul > 1.5 ? 1.4 : 1), 0.8);
        return;
      case Act.advance:
        this.begin(act, 4.5, 0.9);
        if (!this.takeCover('advance')) this.begin(tgt.visible ? Act.strafe : Act.search, 2, 0.5);
        return;
      case Act.holdAngle:
        this.begin(act, rand.range(1.8, 3) + p.patience * 4, 1);
        this.takeCover('hide');
        return;
      case Act.search:
        this.begin(act, rand.range(5, 9), 1.2);
        this.gx = tgt.x + tgt.vx * 0.5;
        this.gz = tgt.z + tgt.vz * 0.5;
        this.peeks = Math.round(rand.range(2, 3.6));
        return;
      case Act.grenade: {
        if (!world?.mayThrow(this, tgt.x, tgt.y - 1.5, tgt.z) || !squad?.claim('grenade', this.uid, this.now, 3)) {
          this.enter(Act.holdAngle);
          return;
        }
        this.begin(act, 1.3, 1.3);
        // 落ちてから数m転がるので、手前へ放る
        const short = 2 / Math.max(4, Math.hypot(tgt.x - body.x, tgt.z - body.z));
        this.throwAt.x = tgt.x + (body.x - tgt.x) * short + rand.range(-1.6, 1.6);
        this.throwAt.y = tgt.y - 1.5;
        this.throwAt.z = tgt.z + (body.z - tgt.z) * short + rand.range(-1.6, 1.6);
        this.throwLeft = 0.95;
        return;
      }
      case Act.perch:
        if (this.pickPerch()) return;
        this.enter(Act.patrol);
        return;
      case Act.assist: {
        const c = squad?.nearest(body.x, body.z, this.now, 6, 0.3, 60);
        if (!c) {
          this.begin(Act.patrol, 2, 0.4);
          return;
        }
        this.begin(act, rand.range(3, 6), 1);
        const a = this.orbit + rand.range(-0.8, 0.8);
        this.gx = c.x + Math.cos(a) * p.range * 0.7;
        this.gz = c.z + Math.sin(a) * p.range * 0.7;
        return;
      }
      case Act.relocate:
        this.begin(act, rand.range(1, 2.6), 0.6);
        if (!this.takeCover('hide')) this.cover = -1;
        return;
      case Act.melee:
        this.begin(act, 1.2, 0.3);
        return;
      case Act.flee:
        this.begin(act, rand.range(2.4, 4.4), 1.2);
        this.takeCover('flee');
        return;
      case Act.investigate:
        this.begin(act, rand.range(4, 8), 1);
        this.gx = this.heard.x;
        this.gz = this.heard.z;
        this.phaseS = rand.range(0.25, 0.9) * (1.2 - p.aggr * 0.6);
        return;
      case Act.defend:
        this.begin(act, rand.range(4, 9), 1);
        return;
      case Act.pause:
        this.begin(act, rand.range(0.5, 1.5) * (1 + p.patience * 0.5), 0.3);
        this.nextPauseAt = this.now + rand.range(7, 18);
        if (this.trigger.ammo01 < 0.7) this.trigger.startReload();
        return;
      case Act.patrol:
        this.begin(act, rand.range(4, 8), 0.5);
        return;
      default:
        this.begin(act, rand.range(3, 6), 0.4);
    }
  }

  // ── 場所選び ──────────────────────────────

  /**
   * 隠れ場所を表引きで採点し、いちばん良い番号を返す(無ければ -1)。
   * peek=撃てる所 / hide=とにかく隠れる / advance=相手へ近づく / flee=離れる / post=持ち場
   */
  private findCover(why: 'peek' | 'hide' | 'advance' | 'flee' | 'post'): number {
    const { world, body, tgt, p, goal, rand } = this;
    if (!world || body.feetY > 1.6) return -1;
    const { map } = world;
    const post = why === 'post';
    const r = why === 'flee' ? 26 : why === 'advance' ? 20 : COVER_R;
    const n = map.coversNear(post ? goal.x : body.x, post ? goal.z : body.z, post ? Math.max(4, goal.r) : r, NEAR);
    const has = this.now - tgt.seenAt < 12;
    const dNow = Math.hypot(tgt.x - body.x, tgt.z - body.z);
    const tied = (goal.kind === 'zone' || goal.kind === 'site') && Math.hypot(goal.x - body.x, goal.z - body.z) <= goal.r + 2;
    let best = -1;
    let bestS = 12;
    for (let i = 0; i < n; i += 1) {
      const k = NEAR[i]!;
      const c = map.covers[k]!;
      if (!world.coverFree(k, this.uid)) continue;
      const travel = Math.hypot(c.hx - body.x, c.hz - body.z);
      if (tied && Math.hypot(c.hx - goal.x, c.hz - goal.z) > goal.r + 5) continue;
      let s = rand.range(0, 7) - travel * (why === 'hide' ? 2.2 : 1.5) - (k === this.lastCover ? 18 : 0);
      if (has) {
        const q = map.coverQuality(c, tgt.x, tgt.z);
        if (q === 0 && !post) continue;
        const d = Math.hypot(tgt.x - c.hx, tgt.z - c.hz);
        if (why === 'peek') {
          if (q < 2 || d < 5) continue;
          s += 42 + 20 * near(d, p.range * 1.15, 12);
        } else if (why === 'advance') {
          if (d > dNow - 3 || d < 4.5) continue;
          s += 30 + 20 * near(d, p.range, 10) + (q === 2 ? 14 : 0);
        } else if (why === 'flee') {
          if (d < dNow + 2) continue;
          s += 40 + Math.min(18, d - dNow) * 1.6;
        } else s += 34 + (q === 2 ? 8 : 0);
      } else s += 20;
      if (c.side !== 0) s += (c.side > 0 ? p.rightHanded : 1 - p.rightHanded) * 6;
      if (s > bestS) {
        bestS = s;
        best = k;
      }
    }
    return best;
  }

  private takeCover(why: 'peek' | 'hide' | 'advance' | 'flee' | 'post'): boolean {
    const k = this.findCover(why);
    this.lastCover = this.cover;
    this.cover = k >= 0 && this.world!.claimCover(k, this.uid) ? k : -1;
    return this.cover >= 0;
  }

  private spot(): CoverSpot | null {
    return this.cover >= 0 ? this.world?.map.covers[this.cover] ?? null : null;
  }

  /** 相手の向きの横か後ろの、立てる点 */
  private flankPoint(): boolean {
    const { world, tgt, body, rand, p } = this;
    if (!world) return false;
    // 相手が背を向けていればその背中、こちらを見ていれば横
    const toMe = Math.atan2(body.z - tgt.z, body.x - tgt.x);
    const face = Math.atan2(tgt.fz, tgt.fx);
    for (let t = 0; t < 4; t += 1) {
      const side = (t & 1) === 0 ? 1 : -1;
      const a = (rand.chance(0.6) ? toMe + side * rand.range(1.2, 2.1) : face + Math.PI + side * rand.range(0, 0.8));
      const r = rand.range(8, 15) * (0.8 + p.range / 40);
      const x = tgt.x + Math.cos(a) * r;
      const z = tgt.z + Math.sin(a) * r;
      if (Math.abs(x) > world.map.half - 3 || Math.abs(z) > world.map.half - 3 || !world.map.nav.isOpen(x, z)) continue;
      this.gx = x;
      this.gz = z;
      return true;
    }
    return false;
  }

  private pickPerch(): boolean {
    const { world, body, rand } = this;
    if (!world) return false;
    let best: Perch | null = null;
    let bestS = -Infinity;
    for (const q of world.map.perches) {
      const d = Math.hypot(q.path[0]! - body.x, q.path[1]! - body.z);
      if (d > 70) continue;
      const s = q.view * 3 - d + rand.range(0, 14);
      if (s > bestS) {
        bestS = s;
        best = q;
      }
    }
    if (!best) return false;
    this.begin(Act.perch, 40, 2);
    this.perch = best;
    this.perchI = 0;
    return true;
  }

  private nearGrenade(): { x: number; z: number } | null {
    const { world, body } = this;
    if (!world) return null;
    for (const g of world.grenades) {
      const d = Math.hypot(g.x - body.x, g.z - body.z);
      // 気付くのは近く、かつ爆発まで少し時間がある時
      if (d < g.radius * 0.9 && Math.abs(g.y - body.y) < 3 && g.fuseS < 2.6 - this.p.reactMul * 0.5) return g;
    }
    return null;
  }

  // ── 手足を動かす ──────────────────────────────

  /** 毎ティック。out に指示を書く */
  control(dt: number, tuning: BotTuning): void {
    const { out, body, tgt, world } = this;
    this.now = world ? world.now : this.now + dt;
    this.actS += dt;
    this.phaseS -= dt;
    this.hurtS += dt;
    if (this.hurtS > 1.1) this.hits = 0;
    this.suppressed = Math.max(0, this.suppressed - dt * 0.45);
    this.mood += -this.mood * Math.min(1, dt * 0.1);
    this.hopIn -= dt;
    this.slideIn -= dt;
    this.meleeIn -= dt;
    this.trigger.tick(dt);
    out.wishX = 0;
    out.wishZ = 0;
    out.crouch = 0;
    out.lean = 0;
    out.sprint = false;
    out.aim01 = 0;
    out.hopV = 0;
    out.slide = false;
    out.shoot = false;
    out.sidearm = false;
    out.spreadMul = 1;
    out.melee = false;

    const dx = tgt.x - body.x;
    const dz = tgt.z - body.z;
    const d = Math.hypot(dx, dz) || 1e-3;
    const ux = dx / d;
    const uz = dz / d;
    if (tgt.visible) {
      tgt.sinceVisible += dt;
      this.reaction -= dt;
    }
    if (this.actS > this.lenS) this.urgent = true;

    const moving = this.perform(dt, d, ux, uz);
    this.steerClear(dt);
    this.gaze(dt, d, moving, tuning);
    this.handleTrigger(dt, d, tuning);
    this.maybeHop(dt, d);
  }

  /** 行動ごとの足の運び。走って向きを変える動きなら true */
  private perform(dt: number, d: number, ux: number, uz: number): boolean {
    const { out, body, tgt, p, legs, rand, goal } = this;
    const run = body.speed * p.pace;
    const lost = this.now - tgt.seenAt;
    switch (this.act) {
      case Act.strafe:
        legs.strafe(this, dt, ux, uz, (d - p.range) / 12, run * 0.86);
        out.aim01 = d > 12 ? 1 : 0.4;
        return false;
      case Act.circle: {
        const inward = d > 4.5 ? 0.35 : -0.15;
        out.wishX = (-uz * this.peekShift + ux * inward) * run * 0.95;
        out.wishZ = (ux * this.peekShift + uz * inward) * run * 0.95;
        if (body.blocked && this.phaseS <= 0) {
          this.peekShift = -this.peekShift;
          this.phaseS = 0.5;
        }
        out.aim01 = 0.3;
        return false;
      }
      case Act.crouchFire:
        out.crouch = this.actS < this.lenS - 0.25 ? 1 : 0;
        // 立ち上がりざまに横へずれ、同じ所に居続けない
        if (out.crouch === 0) legs.strafe(this, dt, ux, uz, 0, run);
        out.aim01 = 1;
        return false;
      case Act.rush: {
        const left = legs.seek(this, dt, tgt.x, tgt.z, run * (tgt.visible ? 1.08 : 1.22), 2.2);
        out.sprint = !tgt.visible || d > 13;
        if (tgt.visible && d > 6 && d < 13 && this.slideIn <= 0 && body.grounded && Math.hypot(body.vx, body.vz) > run * 0.8) {
          this.slideIn = rand.range(6, 11);
          if (rand.chance(p.slidey)) out.slide = true;
        }
        if (left < 3 || (tgt.visible && d < p.range * 0.55 + 1.5)) this.giveUp();
        out.aim01 = 0.2;
        return out.sprint;
      }
      case Act.backpedal: {
        const w = this.world;
        const back = !w || w.map.nav.walkable(body.x, body.z, body.x - ux * 2.2, body.z - uz * 2.2);
        if (!back) this.giveUp();
        legs.strafe(this, dt, ux, uz, -0.8, run * 0.85);
        out.aim01 = 0.6;
        return false;
      }
      case Act.peek:
        return this.performPeek(dt, d, ux, uz, run);
      case Act.reload:
      case Act.holdAngle:
      case Act.relocate:
      case Act.flee:
        return this.performHide(dt, d, ux, uz, run);
      case Act.flank: {
        const near2 = d < 17;
        const left = legs.seek(this, dt, this.gx, this.gz, run * (near2 ? 0.72 : 1.18), 1.5, true);
        out.sprint = !near2;
        out.crouch = near2 && !tgt.visible && p.crouchy > 0.45 ? 0.6 : 0;
        // 横を取れたら撃ち始める
        const facingMe = tgt.fx * -ux + tgt.fz * -uz;
        if (left <= 1.5 || (tgt.visible && d < 24 && facingMe < 0.5 && this.actS > 0.6) || (this.hits >= 2 && this.hurtS < 0.1)) this.giveUp();
        return !tgt.visible || out.sprint;
      }
      case Act.suppress: {
        out.crouch = p.crouchy > 0.5 ? 1 : 0;
        if (out.crouch === 0) legs.strafe(this, dt, ux, uz, 0, run * 0.4);
        out.aim01 = 1;
        return false;
      }
      case Act.advance: {
        const c = this.spot();
        if (!c) {
          this.giveUp();
          return false;
        }
        const left = legs.seek(this, dt, c.hx, c.hz, run * 1.2, 0.5);
        out.sprint = left > 2.5 && d > 9;
        this.diveIn(left, run);
        if (left <= 0.5) this.toPeek(rand.range(0.2, 0.6));
        return out.sprint || !tgt.visible;
      }
      case Act.search:
        return this.performSearch(dt, d, run, lost);
      case Act.grenade:
        out.aim01 = 0;
        return false;
      case Act.evade: {
        const g = this.nearGrenade();
        if (!g && this.actS > 0.4) this.giveUp();
        const gx = g ? body.x - g.x : -ux;
        const gz = g ? body.z - g.z : -uz;
        const gl = Math.hypot(gx, gz) || 1;
        out.wishX = (gx / gl) * run * 1.25;
        out.wishZ = (gz / gl) * run * 1.25;
        out.sprint = true;
        if (this.actS < dt * 1.5 && body.grounded) this.wantHop('evade');
        return true;
      }
      case Act.perch:
        return this.performPerch(dt, run);
      case Act.assist: {
        const left = legs.seek(this, dt, this.gx, this.gz, run * 1.15, 2);
        out.sprint = left > 8;
        if (left <= 2) this.giveUp();
        return true;
      }
      case Act.melee: {
        if (this.meleeLeft > 0) {
          out.wishX = ux * run * 0.8;
          out.wishZ = uz * run * 0.8;
        } else {
          legs.seek(this, dt, tgt.x, tgt.z, run * 1.15, 1.2);
          if (d < 2.1 && this.meleeIn <= 0 && !this.blade) {
            this.meleeLeft = 0.5;
            this.meleeIn = rand.range(1.4, 2.2);
          } else if (d > 5) this.giveUp();
        }
        return false;
      }
      case Act.investigate: {
        // まず止まって音の方を向き、それから近づく
        if (this.phaseS > 0) {
          out.crouch = p.crouchy > 0.55 ? 0.7 : 0;
          return false;
        }
        const left = legs.seek(this, dt, this.gx, this.gz, run * (0.68 + p.aggr * 0.4), 4);
        if (left <= 4) {
          // 来てみたら誰もいない。この音はもう追わない
          this.heard.at = -99;
          this.curiousAt = this.now + rand.range(5, 12);
          this.giveUp();
        }
        return true;
      }
      case Act.objective: {
        const left = legs.seek(this, dt, goal.x, goal.z, run * (d < 30 && lost < 4 ? 0.95 : 1.12), Math.max(0.6, goal.r * 0.6));
        out.sprint = left > 14 && lost > 3;
        if (left <= Math.max(0.6, goal.r * 0.6)) this.giveUp();
        return true;
      }
      case Act.defend:
        return this.performDefend(dt, run);
      case Act.follow:
        return this.performFollow(dt, run);
      case Act.march: {
        legs.seek(this, dt, goal.x, goal.z, run * 0.8, 0.5);
        return true;
      }
      case Act.pause:
        out.crouch = this.trigger.reloadLeft > 0 && p.crouchy > 0.5 ? 1 : 0;
        return false;
      default: {
        // 巡回。目的地は世界が決める
        const w = this.world;
        if (w && (this.goalAt <= this.now || this.arrived)) {
          w.roam(this, this.roamGoal);
          this.goalAt = this.now + rand.range(9, 16);
          this.arrived = false;
        }
        const g = this.roamGoal;
        if (!w) {
          this.wander(dt, run);
          return true;
        }
        const left = legs.seek(this, dt, g.x, g.z, run * (this.orbit > 2 ? 0.95 : 0.78), g.r);
        out.sprint = left > 30 && this.orbit > 4;
        if (out.sprint) {
          out.wishX *= 1.2;
          out.wishZ *= 1.2;
        }
        if (left <= g.r) {
          this.arrived = true;
          this.nextPauseAt = Math.min(this.nextPauseAt, this.now);
          this.giveUp();
        }
        return true;
      }
    }
  }

  private readonly roamGoal: Goal = { kind: 'none', x: 0, z: 0, r: 3 };
  private wanderYaw = 0;
  private wanderS = 0;

  /** 地図の無い時の徘徊 */
  private wander(dt: number, run: number): void {
    this.wanderS -= dt;
    if (this.wanderS <= 0 || this.body.blocked) {
      this.wanderYaw = this.rand.range(0, Math.PI * 2);
      this.wanderS = this.rand.range(1, 2.5);
    }
    this.out.wishX = -Math.sin(this.wanderYaw) * run * 0.7;
    this.out.wishZ = -Math.cos(this.wanderYaw) * run * 0.7;
  }

  private toPeek(hideS: number): void {
    const keep = this.cover;
    this.begin(Act.peek, this.rand.range(3, 7), 1);
    this.cover = keep;
    this.peeks = Math.round(this.rand.range(2, 4.5));
    this.phase = 1;
    this.phaseS = hideS;
  }

  /** 隠れ場所に走り込む最後の一歩を、滑り込みか飛び込みにする */
  private diveIn(left: number, run: number): void {
    const { body, out, p, rand } = this;
    if (left > 4.6 || left < 2.6 || !body.grounded || Math.hypot(body.vx, body.vz) < run * 0.85) return;
    if (this.slideIn > 0) return;
    this.slideIn = rand.range(5, 10);
    if (rand.chance(p.slidey * 0.9)) out.slide = true;
    else if (rand.chance(p.jumpy * 0.7)) this.wantHop('cover');
  }

  /** 遮蔽から覗いて撃つ。0=走り込む 1=隠れる 2=顔を出す */
  private performPeek(dt: number, d: number, ux: number, uz: number, run: number): boolean {
    const { out, body, tgt, legs, rand, p } = this;
    const c = this.spot();
    if (!c || (tgt.visible && d < 4.5)) {
      this.giveUp();
      legs.strafe(this, dt, ux, uz, 0, run * 0.8);
      return false;
    }
    out.aim01 = 1;
    if (this.phase === 0) {
      const left = legs.seek(this, dt, c.hx, c.hz, run * (tgt.visible ? 1.02 : 1.15), 0.35);
      out.sprint = left > 6 && this.hurtS > 1 ? true : left > 3.5 && !tgt.visible;
      this.diveIn(left, run);
      if (left <= 0.35) {
        this.phase = 1;
        this.phaseS = rand.range(0.15, 0.7);
      } else if (this.actS > 4.5) this.giveUp();
      return out.sprint;
    }
    const rx = -c.wz;
    const rz = c.wx;
    if (this.phase === 1) {
      this.settle(c.hx + rx * this.peekShift, c.hz + rz * this.peekShift, run * 0.9);
      out.crouch = c.low || this.peekKind === 2 ? 1 : 0;
      if (this.trigger.ammo01 < 0.34 && this.trigger.reloadLeft <= 0) this.trigger.startReload();
      if (this.phaseS > 0 || this.trigger.reloadLeft > 0.25) return false;
      if (this.peeks <= 0) {
        this.giveUp();
        return false;
      }
      this.peeks -= 1;
      this.phase = 2;
      // 出方を毎回変える。0=ふつう 1=大きく横へ 2=低く 3=跳んで
      const r = rand.next();
      this.peekKind = r < 0.5 ? 0 : r < 0.72 ? 1 : r < 0.72 + p.crouchy * 0.3 ? 2 : 0;
      if (rand.chance(p.jumpy * 0.16)) this.peekKind = 3;
      // 低い壁では、出る所も左右にずらす
      if (c.side === 0) this.peekShift = Math.max(-1, Math.min(1, this.peekShift + rand.range(-0.9, 0.9)));
      this.phaseS = rand.range(0.55, 1.5) * (1 - this.suppressed * 0.4) * (this.peekKind === 1 ? 1.25 : 1);
      return false;
    }
    // 顔を出す
    const wide = this.peekKind === 1 ? 1.7 : 1;
    const px = c.hx + (c.px - c.hx) * wide + rx * this.peekShift;
    const pz = c.hz + (c.pz - c.hz) * wide + rz * this.peekShift;
    this.settle(px, pz, run * (this.peekKind === 1 ? 1 : 0.8));
    out.lean = c.side * (this.peekKind === 1 ? 0.4 : 0.9);
    out.crouch = this.peekKind === 2 && !c.low ? 1 : 0;
    if (this.peekKind === 3 && this.phaseS > 0.3 && Math.hypot(px - body.x, pz - body.z) < 0.9) {
      this.wantHop('corner');
      this.peekKind = 0;
    }
    if (this.phaseS <= 0 || (this.hits >= 2 && this.hurtS < 0.1) || this.trigger.mag <= 0) {
      this.phase = 1;
      this.phaseS = rand.range(0.3, 1.1) * (0.8 + this.suppressed * 0.8) * (1.3 - p.aggr * 0.5);
      if (!tgt.visible && this.now - tgt.seenAt > 2.5) this.peeks -= 1;
    }
    return false;
  }

  /** その場に寄せる。近ければ細かく止まる */
  private settle(x: number, z: number, speed: number): void {
    const dx = x - this.body.x;
    const dz = z - this.body.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.06) return;
    const v = Math.min(speed, d * 9);
    this.out.wishX += (dx / d) * v;
    this.out.wishZ += (dz / d) * v;
  }

  /** 隠れ場所へ走り、そこで込め直す/待つ/息を整える */
  private performHide(dt: number, d: number, ux: number, uz: number, run: number): boolean {
    const { out, body, tgt, legs, rand, p } = this;
    const c = this.spot();
    const fleeing = this.act === Act.flee;
    if (!c) {
      if (this.act === Act.holdAngle) {
        out.crouch = p.crouchy > 0.4 ? 1 : 0;
        out.aim01 = 1;
        return false;
      }
      if (this.now - tgt.seenAt > 15 && !fleeing) return false;
      // 隠れる所が無ければ、撃たれた向きの横へ抜けながら下がる
      legs.strafe(this, dt, ux, uz, fleeing ? -0.95 : -0.45, run * (fleeing ? 0.95 : 0.92));
      if (!fleeing && body.grounded && this.hits >= 2 && this.actS < 0.3) this.wantHop('evade');
      return false;
    }
    const left = legs.seek(this, dt, c.hx, c.hz, run * (this.act === Act.holdAngle ? 0.9 : 1.2), 0.4);
    if (left > 0.4) {
      out.sprint = left > 3 && this.act !== Act.holdAngle;
      if (out.sprint) this.diveIn(left, run);
      if (this.actS > 6) this.giveUp();
      return out.sprint;
    }
    out.crouch = c.low || p.crouchy > 0.5 ? 1 : 0;
    out.aim01 = this.act === Act.holdAngle ? 1 : 0.4;
    if (this.act === Act.relocate) {
      if (rand.chance(0.7)) this.toPeek(rand.range(0.2, 0.7));
      else this.giveUp();
    } else if (fleeing) {
      // 逃げ切ったら込め直してから戻る
      if (this.trigger.ammo01 < 0.9) this.trigger.startReload();
      if (this.trigger.reloadLeft <= 0 && this.actS > this.lenS * 0.8) this.giveUp();
    } else if (this.act === Act.reload && this.trigger.reloadLeft <= 0) {
      if (d < 40 && this.now - tgt.seenAt < 8) this.toPeek(0.1);
      else this.giveUp();
    }
    return false;
  }

  /** 最後に見た所から先を順に見て回る */
  private performSearch(dt: number, d: number, run: number, lost: number): boolean {
    const { out, body, tgt, legs, rand, world } = this;
    const cautious = lost > 1 && Math.hypot(this.gx - body.x, this.gz - body.z) < 9;
    const left = legs.seek(this, dt, this.gx, this.gz, run * (cautious ? 0.68 : 1.1), 1.4);
    out.sprint = !cautious && left > 12;
    out.aim01 = cautious ? 0.8 : 0;
    if (tgt.visible) {
      this.giveUp();
      return false;
    }
    if (left <= 1.4) {
      if (this.phase === 0) {
        // 着いたら一度足を止めて見回す
        this.phase = 1;
        this.phaseS = rand.range(0.3, 0.8);
        this.glanceIn = 0;
      } else if (this.phaseS <= 0) {
        this.peeks -= 1;
        if (this.peeks <= 0 || !world) {
          tgt.seenAt = Math.min(tgt.seenAt, this.now - 12);
          this.giveUp();
          return false;
        }
        this.phase = 0;
        // 逃げた向きの先で、身を隠せそうな所を見に行く
        const sp = Math.hypot(tgt.vx, tgt.vz) || 1;
        const ahead = rand.range(5, 11);
        const cx = tgt.x + (tgt.vx / sp) * ahead;
        const cz = tgt.z + (tgt.vz / sp) * ahead;
        const n = world.map.coversNear(cx, cz, 9, NEAR);
        if (n > 0) {
          const c = world.map.covers[NEAR[Math.floor(rand.next() * n)]!]!;
          this.gx = c.px;
          this.gz = c.pz;
        } else this.gx = cx;
      }
    }
    if (d < 0) this.giveUp();
    return true;
  }

  private performPerch(dt: number, run: number): boolean {
    const { out, body, legs, tgt, rand } = this;
    const q = this.perch;
    if (!q) {
      this.giveUp();
      return false;
    }
    const last = q.path.length / 2 - 1;
    if (this.perchI === 0) {
      const left = legs.seek(this, dt, q.path[0]!, q.path[1]!, run * 1.05, 0.9);
      if (left <= 0.9) this.perchI = 1;
      if (this.actS > 24 || (tgt.visible && Math.hypot(tgt.x - body.x, tgt.z - body.z) < 18)) this.giveUp();
      return true;
    }
    if (this.perchI <= last) {
      const x = q.path[this.perchI * 2]!;
      const z = q.path[this.perchI * 2 + 1]!;
      const dx = x - body.x;
      const dz = z - body.z;
      const left = Math.hypot(dx, dz) || 1e-3;
      out.wishX += (dx / left) * run * 0.8;
      out.wishZ += (dz / left) * run * 0.8;
      if (left < 0.55) {
        this.perchI += 1;
        if (this.perchI > last) {
          this.actS = 0;
          this.lenS = rand.range(10, 22);
          this.lockS = 1;
        }
      }
      // 階段の途中で引っかかったら降りる
      this.phase = body.blocked ? this.phase + 1 : Math.max(0, this.phase - 1);
      if (this.phase > 90) this.giveUp();
      return true;
    }
    // 着いた。縁に構え、撃たれたら伏せるように身を低くする
    this.settle(q.x, q.z, run * 0.5);
    out.crouch = this.suppressed > 0.35 || !tgt.visible || this.trigger.resting ? 1 : this.p.crouchy > 0.6 ? 1 : 0;
    out.aim01 = 1;
    if (body.feetY < q.y - 1) this.giveUp();
    return false;
  }

  /** 拠点や爆弾の近くで、場所を変えながら構える */
  private performDefend(dt: number, run: number): boolean {
    const { out, body, legs, rand, goal, p, world } = this;
    if (this.phase === 0) {
      this.phase = 1;
      const inside = Math.max(0.8, goal.r * 0.75);
      if (!(goal.r > 2 && this.takeCover('post'))) {
        this.cover = -1;
        const a = rand.range(0, Math.PI * 2);
        const r = Math.sqrt(rand.next()) * inside;
        this.gx = goal.x + Math.cos(a) * r;
        this.gz = goal.z + Math.sin(a) * r;
        if (world && !world.map.nav.isOpen(this.gx, this.gz)) {
          this.gx = goal.x;
          this.gz = goal.z;
        }
      }
    }
    const c = this.spot();
    const inZone = c && Math.hypot(c.hx - goal.x, c.hz - goal.z) < goal.r * 0.92;
    const x = inZone ? c.hx : this.gx || goal.x;
    const z = inZone ? c.hz : this.gz || goal.z;
    const left = legs.seek(this, dt, x, z, run * 0.72, 0.5);
    if (left > 0.5) return true;
    out.crouch = p.crouchy > 0.45 || (inZone && c.low) ? 1 : 0;
    out.aim01 = 0.7;
    if (Math.hypot(body.x - goal.x, body.z - goal.z) > goal.r) this.giveUp();
    return false;
  }

  /** 自機について行く。真後ろに並ばず、射線の前にも出ない */
  private performFollow(dt: number, run: number): boolean {
    const { out, body, legs, world } = this;
    const pl = world?.player;
    if (!pl) {
      legs.seek(this, dt, this.goal.x, this.goal.z, run * 0.9, this.goal.r);
      return true;
    }
    const back = Math.atan2(-pl.fz, -pl.fx);
    const a = back + ((this.orbit / Math.PI) - 1) * 1.45;
    const r = 3.6 + (this.orbit % 1) * 3.4;
    const x = pl.x + Math.cos(a) * r + pl.vx * 0.35;
    const z = pl.z + Math.sin(a) * r + pl.vz * 0.35;
    const far = Math.hypot(pl.x - body.x, pl.z - body.z);
    const settled = this.arrived && far < 9;
    const left = legs.seek(this, dt, x, z, run * (far > 16 ? 1.35 : far > 9 ? 1.12 : 0.75), settled ? 3 : 1.2);
    this.arrived = left <= (settled ? 3 : 1.2);
    out.sprint = far > 14;
    if (this.arrived) {
      out.crouch = this.p.crouchy > 0.5 && Math.hypot(pl.vx, pl.vz) < 0.5 ? 1 : 0;
      return false;
    }
    return true;
  }

  /** 仲間とぶつからないように道をゆずり、自機の射線から外れる */
  private steerClear(dt: number): void {
    const { world, body, out, avoid } = this;
    if (!world) return;
    this.avoidIn -= dt;
    if (this.avoidIn <= 0) {
      this.avoidIn = 0.1;
      world.crowd(this);
    }
    const v = body.speed * 0.55;
    out.wishX += avoid.x * v;
    out.wishZ += avoid.z * v;
  }

  /** 体の向きと視線 */
  private gaze(dt: number, d: number, moving: boolean, tuning: BotTuning): void {
    const { out, body, tgt, aim, skill, rand } = this;
    const lost = this.now - tgt.seenAt;
    const speed = Math.hypot(out.wishX, out.wishZ);
    const travel = speed > 0.8 ? Math.atan2(-out.wishX, -out.wishZ) : out.faceYaw;
    const watch = tgt.visible || (lost < 4 + this.p.patience * 4 && !moving);
    const rate = tuning.aimSlewRadS;
    if (this.throwLeft > 0) {
      const yaw = Math.atan2(-(this.throwAt.x - body.x), -(this.throwAt.z - body.z));
      out.faceYaw = yaw;
      aim.look(dt, yaw, 0.35, rate * 1.4);
      return;
    }
    if (tgt.visible && !body.blind) {
      const pace = Math.hypot(body.vx, body.vz) / Math.max(1, body.speed);
      const unsteady = (0.7 + pace * 0.5 + this.suppressed * 0.9 + (body.hp01 < 0.35 ? 0.3 : 0)) * (body.grounded ? 1 : 2) * (out.crouch > 0.5 ? 0.7 : 1);
      const drop = this.aimHead ? 0.02 : 0.42;
      aim.track(dt, body.x, body.eyeY, body.z, tgt.x, tgt.y - drop, tgt.z, tgt.vx, tgt.vz, skill, rate * 1.5, unsteady);
      // 全力で走っている間は、体は進む向き、顔だけ相手を追う
      out.faceYaw = out.sprint ? travel : aim.yaw;
      return;
    }
    if (watch && !body.blind) {
      // 見失った所の、出てきそうな辺りに照準を置く
      const sweep = Math.sin(this.now * 0.9 + this.orbit) * Math.min(0.28, 1.6 / Math.max(4, d));
      const yaw = Math.atan2(-(tgt.x - body.x), -(tgt.z - body.z)) + sweep;
      const pitch = Math.atan2(tgt.y - 0.35 - body.eyeY, d);
      out.faceYaw = yaw;
      aim.look(dt, yaw, Math.max(-0.7, Math.min(0.7, pitch)), rate);
      return;
    }
    // 音の方を見る
    const sound = this.now - this.heard.at;
    if (sound < 2.2 && (!moving || this.act === Act.investigate)) {
      const yaw = Math.atan2(-(this.heard.x - body.x), -(this.heard.z - body.z));
      out.faceYaw = moving ? travel : yaw;
      aim.look(dt, yaw, 0, rate * 0.9);
      return;
    }
    // 何も無い時は、時々左右や後ろを見る
    this.glanceIn -= dt;
    if (this.glanceIn <= 0) {
      const still = speed < 0.8;
      this.glance = rand.range(0.35, 0.9);
      this.glanceIn = this.glance + rand.range(still ? 0.5 : 1.6, still ? 1.6 : 5);
      this.glanceYaw = rand.sign() * (rand.chance(0.16) ? rand.range(1.8, 2.8) : rand.range(0.4, 1.25));
    }
    this.glance -= dt;
    let base = travel;
    if (speed <= 0.8 && this.act === Act.defend && this.goal.kind !== 'none') {
      // 拠点では外を向く
      base = Math.atan2(-(body.x - this.goal.x), -(body.z - this.goal.z));
    } else if (speed <= 0.8 && this.perch && this.perchI > 1) base = Math.atan2(-this.perch.fx, -this.perch.fz);
    const look = this.glance > 0 ? base + this.glanceYaw : base;
    // 振り返りは体ごと、横目は首だけ
    out.faceYaw = this.glance > 0 && Math.abs(this.glanceYaw) > 1.4 && speed < 0.8 ? look : base;
    aim.look(dt, look, 0, rate * 0.75);
  }

  private handleTrigger(dt: number, d: number, tuning: BotTuning): void {
    const { out, tgt, trigger, world, body, skill, aim } = this;
    if (this.meleeLeft > 0) {
      const was = this.meleeLeft;
      this.meleeLeft = Math.max(0, was - dt);
      if (was > 0.25 && this.meleeLeft <= 0.25) out.melee = true;
      return;
    }
    if (this.throwLeft > 0) {
      const was = this.throwLeft;
      this.throwLeft = Math.max(0, was - dt);
      if (was > 0.35 && this.throwLeft <= 0.35 && world) {
        world.requestThrow(this, this.throwAt.x, this.throwAt.y, this.throwAt.z);
      }
      return;
    }
    if (trigger.mag <= 0 && trigger.reloadLeft <= 0 && !(tgt.visible && d < 6)) trigger.startReload();
    if (body.blind) return;
    if (this.act === Act.suppress && !tgt.visible) {
      this.suppressFire(dt, d, tuning);
      return;
    }
    if (!tgt.visible || this.reaction > 0 || out.sprint) return;
    if (this.blade && d < BLADE_ONLY_M) return;
    // 隠れている間と、回り込みで気付かれていない間は撃たない
    if (this.act === Act.peek && this.phase === 1) return;
    if (this.act === Act.flee && !this.fleeMode && this.spot()) return;
    if (this.act === Act.flank && this.actS < this.lenS * 0.8 && d > 12) return;
    if (this.act === Act.objective && d > 45) return;
    const size = Math.atan2(0.4, d);
    if (aim.offBy > size * 2.2 + 0.035) return;
    const sidearm = (trigger.mag <= 0 || trigger.reloadLeft > 0) && d < 9;
    if (trigger.burstLeft <= 0) {
      if (trigger.resting) return;
      if (tgt.isPlayer && world && !world.mayShootPlayer(this.uid)) return;
      this.aimHead = this.rand.chance(skill.headshot * (body.grounded ? 1 : 0.3));
    }
    this.lineIn -= dt;
    if (this.lineIn <= 0 || trigger.burstLeft <= 0) {
      this.lineIn = 0.12;
      this.lineFree = !world?.friendInLine(this, (tgt.x - body.x) / d, (tgt.z - body.z) / d, d);
    }
    if (!this.lineFree) return;
    const close = Math.max(0, Math.min(1, 1 - (d - 5) / 22));
    if (!trigger.pull(skill, tuning.burstPauseMin, tuning.burstPauseMax, close, sidearm)) return;
    const pace = Math.hypot(body.vx, body.vz) / Math.max(1, body.speed);
    out.shoot = true;
    out.sidearm = sidearm;
    // 撃ち合いの最初の弾ほど散る。動くほど、跳ぶほど当たらない
    const fresh = Math.max(0, 1 - tgt.sinceVisible / 1.6);
    out.spreadMul =
      skill.spread * (tgt.isPlayer ? 1 : 1.25) * (0.5 + 0.35 * Math.min(1, pace) + (trigger.nth === 1 ? 0.4 : 0) + fresh * 0.5 + this.suppressed * 0.4) *
      (body.grounded ? 1 : 2.2) * (out.crouch > 0.6 ? 0.75 : 1) * (sidearm ? 1.3 : 1);
    aim.kick();
  }

  /** 見えない相手の隠れ場所へ撃ち込み、頭を上げさせない */
  private suppressFire(dt: number, d: number, tuning: BotTuning): void {
    const { out, trigger, world, body, tgt, skill, rand, aim } = this;
    if (out.sprint || trigger.ammo01 < 0.2) {
      this.giveUp();
      return;
    }
    if (Math.abs(wrapAngle(Math.atan2(-(tgt.x - body.x), -(tgt.z - body.z)) - aim.yaw)) > 0.2) return;
    this.lineIn -= dt;
    if (this.lineIn <= 0) {
      this.lineIn = 0.35;
      // 目の前の壁を撃たない。味方がいても撃たない
      const k = Math.min(0.6, 5 / d);
      this.lineFree =
        !world || (world.sight(body.x, body.eyeY, body.z, body.x + (tgt.x - body.x) * k, tgt.y - 0.2, body.z + (tgt.z - body.z) * k) &&
          !world.friendInLine(this, (tgt.x - body.x) / d, (tgt.z - body.z) / d, d + 3));
      if (!this.lineFree && this.actS > 0.8) this.giveUp();
    }
    if (!this.lineFree) return;
    if (!trigger.pull(skill, tuning.burstPauseMin * 0.7, tuning.burstPauseMax * 0.7, 0.6, false)) return;
    out.shoot = true;
    out.spreadMul = rand.range(1.4, 2.2);
    aim.kick();
  }

  // ── 跳ぶ ──────────────────────────────

  /** 理由のある時だけ跳ぶ。間隔、個体の癖、全体の人数の上限を全部通った時だけ */
  wantHop(why: HopReason): boolean {
    const { body, out, world, p, rand, skill } = this;
    if (!body.grounded || this.hopIn > 0 || out.crouch > 0.8 || this.throwLeft > 0) return false;
    if (world && (!world.mayJump() || !this.headroom())) return false;
    this.hopIn = Math.max(HOP_GAP_S, rand.range(8, 15) / (0.55 + p.jumpy * 0.7 * skill.jump));
    world?.noteJump();
    const side = why === 'evade' && rand.chance(0.55);
    out.hop = side ? 'dodge' : 'jump';
    out.hopV = side ? 3.1 : why === 'step' ? JUMP_V : rand.range(0.88, 1) * JUMP_V;
    return true;
  }

  private headroom(): boolean {
    const { world, body } = this;
    return !world || !world.map.world.blocked(body.x, body.eyeY, body.z, body.x, body.eyeY + 1.3, body.z);
  }

  /** 撃ち合いの最中の不意の1回と、走っている途中の1回を決める */
  private maybeHop(dt: number, d: number): void {
    const { tgt, p, skill, rand, body, out } = this;
    this.hopChanceIn -= dt;
    if (this.hopChanceIn > 0 || this.hopIn > 0 || out.slide) return;
    this.hopChanceIn = 0.6;
    const pace = Math.hypot(body.vx, body.vz) / Math.max(1, body.speed);
    if (pace < 0.55) return;
    if (tgt.visible) {
      const act = this.act;
      if (d > 30 || d < 2 || (act !== Act.strafe && act !== Act.circle && act !== Act.rush && act !== Act.backpedal)) return;
      const pressed = this.hits > 0 && this.hurtS < 0.5;
      if (rand.chance((0.05 + p.jumpy * 0.3) * skill.jump * (pressed ? 2 : 1))) this.wantHop(pressed ? 'evade' : 'fight');
    } else if (pace > 0.9 && rand.chance((0.01 + p.jumpy * 0.075) * skill.jump)) this.wantHop('run');
  }

  /** 角を曲がる。敵が近そうなら、読まれないように跳んで出ることがある */
  turnCorner(): void {
    const { p, skill, rand } = this;
    const tense = this.now - this.tgt.seenAt < 6 || this.now - this.heard.at < 4;
    if (!this.tgt.visible && tense && rand.chance(p.jumpy * 0.45 * skill.jump)) this.wantHop('corner');
  }

  /** 目の前の低い壁を越える速さ。越えなくてよければ 0 */
  vaultSpeed(dirX: number, dirZ: number): number {
    const { world, body } = this;
    if (!world || !body.grounded) return 0;
    const w = world.map.world;
    const feet = body.feetY;
    let top = feet;
    for (const r of [0.5, 0.75]) {
      const t = w.stepTop(body.x + dirX * r, body.z + dirZ * r, feet, 1.42);
      if (t === Infinity) return 0;
      if (t > top) top = t;
    }
    const h = top - feet;
    if (h < 0.42) return 0;
    if (!w.fits(body.x + dirX * 0.75, body.z + dirZ * 0.75, top + 0.02, 1.2, 0.3)) return 0;
    return Math.sqrt(2 * GRAVITY * (h + 0.14));
  }

  /** 立ち上がれるだけの空きが頭の上にあるか */
  canStand(): boolean {
    const { world, body } = this;
    return !world || !world.map.world.blocked(body.x, body.feetY + EYE_CROUCH, body.z, body.x, body.feetY + 1.9, body.z);
  }

  get aimingHigh(): boolean {
    return this.out.aim01 > 0.5;
  }

  lastHit(): { x: number; z: number } {
    POINT.x = this.hitDirX;
    POINT.z = this.hitDirZ;
    return POINT;
  }
}
