import type { Horde } from './horde';
import type { AiWorld, Walker } from './world';
import { Stream } from './stream';

const GRAVITY = 18;
const REACH = 3.9;
const BRACE_S = 0.55;
const CHARGE_S = 1.35;
const CHARGE_TURN = 1.1; // 突進中に曲がれる角速度(rad/s)。横へ避ければ行き過ぎる
const SWING_S = 0.44; // 振りかぶってから当たるまで
const LEAP_V = 7.4;
const HOP_MAX = 2.3; // 跳んで上がれる高さ(m)
const MAX_POINTS = 40;
const SNAG_R = 4; // つかえた所を避ける半径と、覚えておく長さ
const SNAG_S = 14;
const WALK_CHECK_S = 2.5;

export type BruteState = 'stalk' | 'circle' | 'brace' | 'charge' | 'swing' | 'recover' | 'crouch' | 'leap' | 'roar' | 'daze';

export interface BruteSense {
  x: number;
  feetY: number;
  z: number;
  /** 追う相手の足元。いなければ chase が false */
  chase: boolean;
  tx: number;
  ty: number;
  tz: number;
  /** 追う相手がいない時の行き先 */
  goal: boolean;
  gx: number;
  gz: number;
  grounded: boolean;
  blocked: boolean;
  speed: number;
  hp01: number;
}

/** 巨躯の頭。間合いを計り、溜めてから突進し、大きく振り、跳んで叩きつける */
export class Brute implements Walker {
  /** 進みたい速度(m/s)と、向きたい方向 */
  wishX = 0;
  wishZ = 0;
  faceX = 0;
  faceZ = 1;
  /** 腰を落とす量 0..1 */
  crouch = 0;
  /** 正なら、この速さで跳ぶ(1ティックだけ) */
  jumpV = 0;
  /** この一瞬に当てる、この一瞬に着地の衝撃が出る */
  strike = false;
  slam = false;
  /** 大振りの進み。振っていなければ -1 */
  swing01 = -1;
  sprint = false;
  state: BruteState = 'stalk';

  private readonly rand: Stream;
  private t: number;
  private stateS = 0;
  private lenS = 0;
  private nextIn: number;
  private side: number;
  private weave: number;
  private weaveRate: number;
  private combo = 0;
  private hp = 1;
  private hurtS = 9;
  private raged = false;
  private hopIn = 0;
  private stuckS = 0;
  private dodgeIn = 0;
  private dodgeSide = 1;
  private bumpS = 0;
  readonly path = new Float32Array(MAX_POINTS * 2);
  private waiting = false; // 頼んだ道がまだ届いていない
  private wanted = false; // 待つ間に要らなくなったら false
  private n = 0;
  private i = 0;
  private planIn = 0;
  private retry = 0;
  private direct = true;
  /** 道の地図は人の背で作ってあるので、背がつかえた所を覚えて避ける */
  private readonly snags = [{ x: 0, z: 0, until: -1 }, { x: 0, z: 0, until: -1 }];
  private readonly mark = { at: -9, x: 0, z: 0 };
  private readonly snagged = {
    at: (x: number, z: number): number =>
      this.snags.some((q) => q.until > this.t && Math.hypot(q.x - x, q.z - z) < SNAG_R) ? 30 : 0,
  };
  private wanderIn = 0;
  private wander = 0;

  constructor(private readonly seed: number, private readonly world: AiWorld | null, private readonly pack: Horde | null) {
    const rand = (this.rand = new Stream(seed));
    this.t = rand.range(0, 9);
    this.side = rand.sign();
    this.weave = rand.range(0.25, 0.6);
    this.weaveRate = rand.range(1, 1.9);
    this.nextIn = rand.range(0.4, 1.6);
  }

  reset(): void {
    this.go('stalk');
    this.nextIn = this.rand.range(0.4, 1.6);
    this.hp = 1;
    this.raged = false;
    this.combo = 0;
    this.stuckS = 0;
    this.n = this.i = 0;
    this.wanted = false;
    this.planIn = 0;
    this.crouch = 0;
    this.swing01 = -1;
  }

  arrive(points: number): void {
    this.n = this.wanted ? points : 0;
    this.i = 0;
    this.waiting = false;
  }

  /** 毎ティック。進む速度と、跳ぶか、当てるかを決める */
  step(dt: number, s: BruteSense): void {
    const { rand } = this;
    this.t += dt;
    this.stateS += dt;
    this.nextIn -= dt;
    this.hopIn -= dt;
    this.dodgeIn -= dt;
    this.hurtS += dt;
    if (s.hp01 < this.hp - 0.004) this.hurtS = 0;
    this.hp = s.hp01;
    this.jumpV = 0;
    this.strike = this.slam = this.sprint = false;
    this.swing01 = -1;
    let crouch = 0;
    this.wishX = this.wishZ = 0;

    const dx = s.tx - s.x;
    const dz = s.tz - s.z;
    const dist = s.chase ? Math.hypot(dx, dz) : Infinity;
    const ux = s.chase && dist > 1e-3 ? dx / dist : this.faceX;
    const uz = s.chase && dist > 1e-3 ? dz / dist : this.faceZ;
    const speed = s.speed * (this.raged ? 1.12 : 1);
    if (!s.chase && this.state !== 'leap' && this.state !== 'stalk') this.go('stalk');

    switch (this.state) {
      case 'stalk':
        this.stalk(dt, s, dist, speed);
        break;
      case 'circle': {
        // 横へ回りながら間合いを計る
        if (s.blocked && this.dodgeIn <= 0) {
          this.side = -this.side;
          this.dodgeIn = 0.5;
        }
        const pull = Math.max(-0.9, Math.min(0.9, (dist - 8) * 0.25));
        this.wish((-uz * this.side + ux * pull) * 0.5, (ux * this.side + uz * pull) * 0.5, speed);
        this.face(ux, uz);
        if (this.stateS > this.lenS) this.commit(s, dist);
        break;
      }
      case 'brace':
        crouch = 0.75;
        this.face(ux, uz);
        // 半歩下がって溜める。この間に横へ逃げられる
        this.wish(-ux * 0.12, -uz * 0.12, speed);
        if (this.stateS >= BRACE_S) this.go('charge');
        break;
      case 'charge': {
        const cross = this.faceX * uz - this.faceZ * ux;
        const turn = Math.max(-CHARGE_TURN * dt, Math.min(CHARGE_TURN * dt, cross));
        const c = Math.cos(turn);
        const q = Math.sin(turn);
        this.face(this.faceX * c - this.faceZ * q, this.faceX * q + this.faceZ * c);
        this.wish(this.faceX, this.faceZ, Math.min(14, s.speed * 1.6));
        this.sprint = true;
        crouch = 0.15;
        if (dist < 5.4) this.swing01 = Math.min(1, (5.4 - dist) / 2.5); // 駆け込みざまに振る
        this.bumpS = s.blocked ? this.bumpS + dt : 0;
        if (dist <= 2.9) {
          this.strike = true;
          this.go('recover', 0.6);
        } else if (this.bumpS > 0.07 && this.stateS > 0.2) {
          this.go('daze', 1.3); // 壁にぶつかった。撃ち込む隙
          this.noteSnag(s);
        }
        else if (this.stateS > CHARGE_S || (this.stateS > 0.25 && this.faceX * ux + this.faceZ * uz < 0)) this.go('recover', 0.7);
        break;
      }
      case 'swing':
        this.swing01 = Math.min(1, this.stateS / this.lenS);
        this.face(ux, uz);
        this.wish(ux, uz, dist > 2.4 ? speed * 0.35 : 0);
        if (this.combo >= 0 && this.stateS >= SWING_S * (this.combo > 0 ? 0.8 : 1)) {
          if (dist <= REACH + 0.2) this.strike = true;
          this.combo = this.combo === 0 && rand.chance(this.raged ? 0.55 : 0.35) ? -1 : -2;
        }
        if (this.stateS >= this.lenS) {
          if (this.combo === -1 && dist < REACH + 1) {
            this.go('swing');
            this.combo = 1;
          } else this.go('recover', rand.range(0.35, 0.6));
        }
        break;
      case 'recover':
        crouch = 0.25 * (1 - this.stateS / this.lenS);
        this.face(ux, uz);
        this.wish(ux * 0.1, uz * 0.1, speed);
        if (this.stateS < this.lenS) break;
        this.nextIn = rand.range(0.7, 2) * (this.raged ? 0.7 : 1);
        if (rand.chance(0.45)) this.go('circle', rand.range(0.7, 1.6));
        else this.go('stalk');
        break;
      case 'daze':
        crouch = 0.6;
        if (this.stateS > this.lenS) this.go('stalk');
        break;
      case 'crouch':
        crouch = 1;
        this.face(ux, uz);
        if (this.stateS < 0.5) break;
        this.leapAt(s, dist, ux, uz);
        break;
      case 'leap':
        this.wishX = this.flyX;
        this.wishZ = this.flyZ;
        if (s.grounded && this.stateS > 0.2) {
          this.slam = true;
          if (dist <= 4.4) this.strike = true;
          this.go('recover', 0.85);
        } else if (this.stateS > 2.5) this.go('stalk');
        break;
      case 'roar':
        crouch = 0.2;
        this.face(ux, uz);
        if (this.stateS > this.lenS) this.commit(s, dist);
        break;
    }
    this.crouch = crouch;
  }

  private flyX = 0;
  private flyZ = 0;

  private stalk(dt: number, s: BruteSense, dist: number, speed: number): void {
    const { rand } = this;
    if (!s.chase) {
      if (s.goal && Math.hypot(s.gx - s.x, s.gz - s.z) > 1) this.walkTo(dt, s, s.gx, s.gz, speed * 0.85);
      else {
        this.wanderIn -= dt;
        if (this.wanderIn <= 0 || this.stuckS > 0.4) {
          this.wander = rand.range(0, Math.PI * 2);
          this.wanderIn = rand.range(1.5, 3.5);
          this.stuckS = 0;
        }
        this.face(Math.sin(this.wander), Math.cos(this.wander));
        this.wish(this.faceX, this.faceZ, speed * 0.4);
      }
      return;
    }
    if (!this.raged && s.hp01 < 0.5) {
      // 半分削られたら一度だけ立ち止まって吠え、以後は速く荒くなる
      this.raged = true;
      this.go('roar', 0.95);
      return;
    }
    const rise = s.ty - s.feetY;
    // 遠くから撃たれている間は、蛇行を大きくして走る
    const pressed = this.hurtS < 1.2 && dist > 9;
    this.sprint = pressed || dist > 22;
    this.walkTo(dt, s, s.tx, s.tz, speed * (this.sprint ? 1 : 0.85), pressed ? 1.5 : 1);
    if (!s.grounded) return;
    if (dist < 9 && this.direct && !(this.pack?.engage(this.seed) ?? true)) {
      this.go('circle', rand.range(0.8, 1.6));
      return;
    }
    if (dist <= REACH - 0.5 && Math.abs(rise) < 1.5) {
      this.go('swing');
      return;
    }
    // 箱の上の相手へは、跳び上がる
    if (rise > 1.1 && rise < 2.6 && dist < 6 && this.nextIn <= 0) {
      if (this.pack?.takeLeap() ?? true) this.go('crouch');
      else this.nextIn = 0.6;
      return;
    }
    if (this.nextIn > 0 || dist > 17 || dist < 4.5 || !this.direct || Math.abs(rise) > 1.1) return;
    if (rand.chance(0.35)) this.go('circle', rand.range(0.7, 1.7));
    else this.commit(s, dist);
  }

  /** 攻めに出る。同時に仕掛けるのは2体まで */
  private commit(s: BruteSense, dist: number): void {
    this.nextIn = this.rand.range(1.2, 2.8);
    const level = Math.abs(s.ty - s.feetY) < 1.1;
    if (dist < 4.5 || dist > 17 || !level || !this.direct || !(this.pack?.engage(this.seed) ?? true) || !(this.pack?.takeLeap() ?? true)) {
      this.go('stalk');
      return;
    }
    this.go(dist < 10.5 && this.rand.chance(0.42) ? 'crouch' : 'brace');
  }

  private leapAt(s: BruteSense, dist: number, ux: number, uz: number): void {
    const rise = Math.max(0, s.ty - s.feetY);
    const v = Math.max(LEAP_V, Math.sqrt(2 * GRAVITY * (rise + 0.7)));
    const air = (v + Math.sqrt(Math.max(0, v * v - 2 * GRAVITY * rise))) / GRAVITY;
    const k = Math.min(13, Math.max(2, (dist - 1.6) / air));
    this.flyX = ux * k;
    this.flyZ = uz * k;
    this.jumpV = v;
    this.go('leap');
    this.wishX = this.flyX;
    this.wishZ = this.flyZ;
  }

  private go(state: BruteState, lenS = 0): void {
    this.state = state;
    this.stateS = 0;
    this.lenS = state === 'swing' ? SWING_S + 0.2 : lenS;
    if (state === 'swing') this.combo = 0;
    this.bumpS = 0;
  }

  private wish(x: number, z: number, speed: number): void {
    this.wishX = x * speed;
    this.wishZ = z * speed;
  }

  private face(x: number, z: number): void {
    const l = Math.hypot(x, z);
    if (l < 1e-4) return;
    this.faceX = x / l;
    this.faceZ = z / l;
  }

  /** 道をたどって向かう。低い物は跳び越え、詰まったら横へ抜ける */
  private walkTo(dt: number, s: BruteSense, gx: number, gz: number, speed: number, sway = 1): void {
    const { world, path, rand, mark } = this;
    // 横へよけても先へ進めていない
    if (this.t - mark.at > WALK_CHECK_S) {
      if (this.t - mark.at < WALK_CHECK_S + 0.5 && Math.hypot(mark.x - s.x, mark.z - s.z) < 1.5) {
        this.noteSnag(s);
        this.planIn = 0;
      }
      mark.at = this.t;
      mark.x = s.x;
      mark.z = s.z;
    }
    let tx = gx;
    let tz = gz;
    this.planIn -= dt;
    if (world && s.feetY < 1.2) {
      if (this.planIn <= 0) {
        this.direct = !this.snagOnWay(s.x, s.z, gx, gz) && world.map.nav.walkable(s.x, s.z, gx, gz);
        this.planIn = rand.range(0.25, 0.4);
        if (this.direct) {
          this.n = this.i = 0;
          this.wanted = false;
        } else if (!this.waiting && world.takePath()) {
          const { style } = world;
          style.seed = this.seed + this.retry;
          style.spread = 0.8 + Math.min(3, this.retry);
          style.danger = this.snagged;
          style.watcher = null;
          style.maxNodes = this.snags.some((q) => q.until > this.t) ? 4000 : 1600;
          this.planIn = rand.range(1, 1.7);
          this.waiting = this.wanted = true;
          world.findPath(this, s.x, s.z, gx, gz);
        }
      }
      while (this.i < this.n && Math.hypot(path[this.i * 2]! - s.x, path[this.i * 2 + 1]! - s.z) < 1.1) this.i += 1;
      if (this.i < this.n) {
        tx = path[this.i * 2]!;
        tz = path[this.i * 2 + 1]!;
      }
    } else this.direct = true;
    let x = tx - s.x;
    let z = tz - s.z;
    const l = Math.hypot(x, z) || 1;
    x /= l;
    z /= l;
    this.stuckS = s.blocked ? this.stuckS + dt : Math.max(0, this.stuckS - dt * 2);
    if (s.blocked && s.grounded && this.hopIn <= 0 && this.stuckS > 0.1) this.hop(s, x, z);
    if (this.stuckS > 0.5 && this.dodgeIn <= 0) {
      this.dodgeSide = -this.dodgeSide;
      this.dodgeIn = rand.range(0.4, 0.9);
      if (this.stuckS > 1.6) {
        this.noteSnag(s);
        this.retry += 1;
        this.planIn = 0;
        this.stuckS = 0.3;
      }
    }
    let side = 0;
    if (this.dodgeIn > 0) side = this.dodgeSide * 2;
    else if (l > 5) side = Math.sin(this.t * this.weaveRate) * this.weave * sway;
    const wx = x - z * side;
    const wz = z + x * side;
    const w = Math.hypot(wx, wz);
    this.face(wx, wz);
    this.wish(wx / w, wz / w, speed);
  }

  private noteSnag(s: BruteSense): void {
    const old = this.snags[0]!.until < this.snags[1]!.until ? this.snags[0]! : this.snags[1]!;
    old.x = s.x;
    old.z = s.z;
    old.until = this.t + SNAG_S;
  }

  private snagOnWay(x: number, z: number, gx: number, gz: number): boolean {
    const dx = gx - x;
    const dz = gz - z;
    const l2 = dx * dx + dz * dz || 1;
    return this.snags.some((q) => {
      if (q.until < this.t) return false;
      const k = Math.max(0, Math.min(1, ((q.x - x) * dx + (q.z - z) * dz) / l2));
      return Math.hypot(x + dx * k - q.x, z + dz * k - q.z) < 2;
    });
  }

  private hop(s: BruteSense, x: number, z: number): void {
    const map = this.world?.map;
    if (!map) return;
    this.hopIn = 0.5;
    const top = map.world.stepTop(s.x + x * 1.15, s.z + z * 1.15, s.feetY, HOP_MAX);
    if (top === Infinity || top - s.feetY < 0.3) return;
    this.hopIn = 1.1;
    this.jumpV = Math.sqrt(2 * GRAVITY * (top - s.feetY + 0.35));
  }
}
