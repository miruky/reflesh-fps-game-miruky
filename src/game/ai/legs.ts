import type { AiWorld, Walker } from './world';
import type { Mind } from './mind';
import type { Stream } from './stream';

const MAX_POINTS = 40;
const ARRIVE_POINT = 0.75;

/** 道をたどる足と、撃ち合いの横移動。向かう速度を mind.out に書く */
export class Legs implements Walker {
  readonly path = new Float32Array(MAX_POINTS * 2);
  private waiting = false; // 頼んだ道がまだ届いていない
  private wanted = false; // 待つ間に要らなくなったら false
  private n = 0;
  private i = 0;
  private goalX = NaN;
  private goalZ = NaN;
  private repathIn = 0;
  private peekAheadIn = 0;
  private retry = 0;
  // 撃ち合いの横移動
  private side = 0;
  private sideLeft = 0;
  private run = 0;
  private depth = 0;
  private depthLeft = 0;
  /** 進もうとして進めていない秒 */
  stuckS = 0;
  private detour = 1;
  private detourLeft = 0;
  private detours = 0; // 続けて横へ抜けた回数。多いほど長く、左右を替えながら抜ける
  private freeS = 0;
  private weaveT: number;
  private weaveIn = 0;
  private weaveOk = true;
  private readonly weaveRate: number;
  private readonly weaveAmp: number;

  constructor(private readonly rand: Stream) {
    this.weaveT = rand.range(0, 6.28);
    this.weaveRate = rand.range(0.7, 1.5);
    this.weaveAmp = rand.range(0.15, 0.5);
  }

  reset(): void {
    this.n = 0;
    this.wanted = false;
    this.goalX = NaN;
    this.sideLeft = 0;
    this.stuckS = 0;
    this.detourLeft = 0;
  }

  arrive(points: number): void {
    this.n = this.wanted ? points : 0;
    this.i = 0;
    this.waiting = false;
  }

  /** 今の道で次に曲がる点を out へ。無ければ false */
  nextPoint(out: { x: number; z: number }): boolean {
    if (this.i >= this.n) return false;
    out.x = this.path[this.i * 2]!;
    out.z = this.path[this.i * 2 + 1]!;
    return true;
  }

  /** (gx,gz) へ向かう。残りの直線距離を返す */
  seek(m: Mind, dt: number, gx: number, gz: number, speed: number, arrive: number, sneaky = false): number {
    const { body, world, out } = m;
    const dx = gx - body.x;
    const dz = gz - body.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= arrive) {
      this.stuckS = 0;
      return dist;
    }
    let tx = gx;
    let tz = gz;
    const ground = body.feetY < 1.6;
    if (world && ground) {
      this.repathIn -= dt;
      const moved = Math.hypot(gx - this.goalX, gz - this.goalZ);
      // goalX が NaN(復活した、詰まった)なら moved も NaN。その時も引き直す
      if (!(moved <= 1.2) || this.repathIn <= 0) this.plan(m, world, gx, gz, dist, moved, sneaky);
      if (this.i < this.n) {
        const { path } = this;
        // 曲がり角は体が届く前に次へ向き、道なりに丸く曲がる
        while (this.i < this.n - 1 && Math.hypot(path[this.i * 2]! - body.x, path[this.i * 2 + 1]! - body.z) < ARRIVE_POINT) {
          this.i += 1;
          m.turnCorner();
        }
        this.peekAheadIn -= dt;
        if (this.peekAheadIn <= 0 && this.i < this.n - 1) {
          this.peekAheadIn = 0.14;
          if (world.map.nav.walkable(body.x, body.z, path[this.i * 2 + 2]!, path[this.i * 2 + 3]!)) this.i += 1;
        }
        const last = this.i === this.n - 1;
        const px = path[this.i * 2]!;
        const pz = path[this.i * 2 + 1]!;
        if (last && Math.hypot(px - body.x, pz - body.z) < ARRIVE_POINT) this.i = this.n;
        else {
          tx = px;
          tz = pz;
        }
      }
    }
    let ux = tx - body.x;
    let uz = tz - body.z;
    const len = Math.hypot(ux, uz) || 1;
    ux /= len;
    uz /= len;
    this.watchStuck(m, dt, ux, uz);
    if (this.detourLeft > 0) {
      this.detourLeft -= dt;
      const c = 0.35;
      const sx = -uz * this.detour;
      const sz = ux * this.detour;
      ux = ux * c + sx;
      uz = uz * c + sz;
    }
    else if (dist > 9 && len > 4) {
      // 長い直線を定規で引いたように走らない。ゆるく左右へ流れながら進む
      this.weaveT += dt * this.weaveRate;
      this.weaveIn -= dt;
      const w = Math.sin(this.weaveT) * this.weaveAmp;
      if (this.weaveIn <= 0) {
        this.weaveIn = 0.3;
        this.weaveOk = !world || !ground || world.map.nav.walkable(body.x, body.z, body.x + (ux - uz * w) * 3.2, body.z + (uz + ux * w) * 3.2);
      }
      if (this.weaveOk) {
        const x = ux - uz * w;
        const z = uz + ux * w;
        const l = Math.hypot(x, z);
        ux = x / l;
        uz = z / l;
      }
    }
    out.wishX += ux * speed;
    out.wishZ += uz * speed;
    return dist;
  }

  private plan(m: Mind, world: AiWorld, gx: number, gz: number, dist: number, moved: number, sneaky: boolean): void {
    const { body } = m;
    const { nav } = world.map;
    if (!sneaky && dist < 24 && nav.walkable(body.x, body.z, gx, gz)) {
      this.n = 0;
      this.i = 0;
      this.wanted = false;
      this.goalX = gx;
      this.goalZ = gz;
      this.repathIn = this.rand.range(0.25, 0.45);
      return;
    }
    // 道の途中で目標が少し動いただけなら、引き直しを待つ
    if (this.i < this.n && moved < 4 && this.repathIn > 0) return;
    if (this.waiting || !world.takePath()) return;
    const style = world.style;
    style.seed = m.seed + this.retry;
    style.spread = 0.8 + (1 - m.p.patience) * 0.8;
    style.danger = world.squad(m.team).danger;
    style.watcher = sneaky ? m.tgt : null;
    // 届かなければ途中までの道が返り、歩きながら引き直す
    style.maxNodes = dist > 60 ? 2400 : 1600;
    this.goalX = gx;
    this.goalZ = gz;
    this.repathIn = this.rand.range(2.4, 4.2);
    this.waiting = true;
    this.wanted = true;
    world.findPath(this, body.x, body.z, gx, gz);
  }

  /** 進めていなければ、越えるか、横へ抜けるか、道を引き直す */
  private watchStuck(m: Mind, dt: number, ux: number, uz: number): void {
    const { body } = m;
    if (body.blocked) {
      this.stuckS += dt;
      this.freeS = 0;
    } else {
      this.stuckS = Math.max(0, this.stuckS - dt * 2);
      if (this.detourLeft <= 0) this.freeS += dt;
      if (this.freeS > 2) this.detours = 0;
    }
    if (this.stuckS > 0.45 && this.detourLeft <= 0) {
      // 最初は壁ぞいに滑っている側へ。だめなら反対側へ、前より長く
      const along = body.vz * ux - body.vx * uz;
      this.detour = this.detours > 0 ? -this.detour : Math.abs(along) > 0.05 ? Math.sign(along) : this.rand.sign();
      this.detourLeft = Math.min(8, this.rand.range(0.3, 0.7) * 2 ** this.detours);
      this.detours += 1;
      if (this.stuckS > 1.2) {
        this.retry += 7919;
        this.goalX = NaN;
        m.wantHop('step');
      }
      if (this.stuckS > 2.5) {
        this.stuckS = 0;
        m.giveUp();
      }
    }
  }

  /**
   * 撃ち合いの横移動。(ux,uz) は相手の向き、lean は前後の傾き(正=前へ)。
   * 切り返しの長さをばらつかせ、時々止まったり斜めに入ったりする。
   */
  strafe(m: Mind, dt: number, ux: number, uz: number, lean: number, speed: number): void {
    const { rand } = this;
    const { body, world, out } = m;
    this.sideLeft -= dt;
    if (this.sideLeft <= 0) {
      const r = rand.next();
      this.run = this.side === 0 ? 0 : this.run + 1;
      const last = this.side || rand.sign();
      if (r < 0.1 + (m.p.plants ? 0.08 : 0)) {
        this.side = 0;
        this.sideLeft = rand.range(0.12, 0.34);
      } else {
        // 同じ向きへ続けて動くこともある。必ず反転すると読まれる
        this.side = rand.chance(0.22) ? last : -last;
        this.sideLeft = (r < 0.62 ? rand.range(0.24, 0.6) : rand.range(0.6, 1.25)) * m.p.rhythm;
      }
      if (this.side !== 0 && world && !this.roomy(m, world, -uz * this.side, ux * this.side)) this.side = -this.side;
    }
    this.depthLeft -= dt;
    if (this.depthLeft <= 0) {
      this.depthLeft = rand.range(0.4, 1.3);
      this.depth = rand.range(-0.35, 0.35);
    }
    if (body.blocked && this.sideLeft > 0.12) this.sideLeft = 0.1;
    const fwd = Math.max(-0.85, Math.min(0.85, lean + this.depth));
    let wx = -uz * this.side + ux * fwd;
    let wz = ux * this.side + uz * fwd;
    const len = Math.hypot(wx, wz);
    if (len > 1) {
      wx /= len;
      wz /= len;
    }
    out.wishX += wx * speed;
    out.wishZ += wz * speed;
  }

  /** 横へ1.7m動けるか。足場の端からも落ちないようにする */
  private roomy(m: Mind, world: AiWorld, sx: number, sz: number): boolean {
    const { body } = m;
    const x = body.x + sx * 1.7;
    const z = body.z + sz * 1.7;
    if (body.feetY > 1.6) return world.map.world.floorAt(x, z, body.feetY + 0.45) > body.feetY - 0.8;
    return world.map.nav.walkable(body.x, body.z, x, z);
  }

  get sideways(): number {
    return this.side;
  }
}
