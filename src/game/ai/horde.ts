import type { ZombieVariant } from '../zombie-economy';
import type { BoxWorld } from './box-world';
import { Stream, mixSeed } from './stream';

const LEAPS_AT_ONCE = 2;
const BRUTES_AT_ONCE = 2;
const LEAP_V = 4.9;
const LEAP_AIR_S = (2 * LEAP_V) / 18;
const LEAP_WIND_S = 0.42;
const CRAWL_RATE = 0.06; // 初めから這っている割合
const STRIKE_S = 0.28; // 腕を振りかぶってから当たるまで
const CHARGE_WIND_S = 0.55;
const CHARGE_S = 1.25;
const ELBOW_M = 0.85; // 隣の個体と空ける間
const ELBOW_V = 3.2;
const CROWD_M = 14; // この距離より近い個体どうしだけ、押し合いを見る

/** 群れ全体で分け合う物。同時に飛びかかる数と、銃声への興奮 */
export class Horde {
  now = 0;
  excitedUntil = -1;
  private readonly leaps: number[] = [];
  private readonly engaged = new Map<number, number>();
  private order = 0;
  private readonly near: ZombieMind[] = [];
  private tick = 0;

  constructor(private readonly seed: number, readonly world: BoxWorld) {}

  enroll(): ZombieMind {
    this.order += 1;
    return new ZombieMind(this, this.order, mixSeed(this.seed, this.order, 91));
  }

  begin(now: number): void {
    this.now = now;
    while (this.leaps.length > 0 && this.leaps[0]! < now) this.leaps.shift();
    // 倒れた個体と遠ざかった個体を外す
    this.tick += 1;
    const { near } = this;
    let n = 0;
    for (const m of near) {
      if (m.seenAt < now - 0.1) m.listed = false;
      else near[n++] = m;
    }
    near.length = n;
  }

  /** 隣と重ならないよう押し合い、前が詰まっていれば横へ回って標的を囲む */
  jostle(m: ZombieMind, s: ZombieSense): void {
    m.seenAt = this.now;
    m.px = s.x;
    m.pz = s.z;
    if (s.dist > CROWD_M) {
      m.pushX = m.pushZ = 0;
      return;
    }
    if (!m.listed) {
      m.listed = true;
      this.near.push(m);
    }
    if ((this.tick + m.id) % 2 !== 0) return;
    let px = 0;
    let pz = 0;
    let left = 0;
    let right = 0;
    for (const o of this.near) {
      if (o === m) continue;
      let dx = m.px - o.px;
      let dz = m.pz - o.pz;
      const d2 = dx * dx + dz * dz;
      if (d2 > 2.6) continue;
      let d = Math.sqrt(d2);
      if (d < 0.02) {
        // 同じ点に重なったら、番号で決めた向きへ離す
        dx = Math.sin(m.id * 2.4);
        dz = Math.cos(m.id * 2.4);
        d = 1;
      }
      if (d < ELBOW_M) {
        const k = (1 - d / ELBOW_M) / d;
        px += dx * k;
        pz += dz * k;
      }
      const ahead = -(dx * s.dirX + dz * s.dirZ);
      if (ahead > 0.3) {
        if (-dx * -s.dirZ - dz * s.dirX > 0) right += 1;
        else left += 1;
      }
    }
    const l = Math.hypot(px, pz);
    const k = l > 1 ? ELBOW_V / l : ELBOW_V;
    m.pushX = px * k;
    m.pushZ = pz * k;
    if (s.dist < 6 && left + right > 0 && s.ty - s.y < 1.7) {
      const way = (right > left ? -1 : right < left ? 1 : m.id % 2 === 0 ? 1 : -1) * Math.min(2.4, 1 + (left + right) * 0.35);
      m.pushX += -s.dirZ * way;
      m.pushZ += s.dirX * way;
    }
  }

  /** 銃声。しばらく足が速くなる */
  rouse(): void {
    this.excitedUntil = this.now + 2.2;
  }

  /** 巨躯が標的の懐へ入る枠。取れなければ周りを回って待つ */
  engage(key: number): boolean {
    const { engaged, now } = this;
    let busy = 0;
    for (const [k, until] of engaged) if (k !== key && until > now) busy += 1;
    if (busy >= BRUTES_AT_ONCE) return false;
    engaged.set(key, now + 1.5);
    return true;
  }

  takeLeap(): boolean {
    if (this.leaps.length >= LEAPS_AT_ONCE) return false;
    this.leaps.push(this.now + 1.6);
    return true;
  }
}

export interface ZombieSense {
  x: number;
  y: number;
  z: number;
  /** 進みたい向き(水平、長さ1) */
  dirX: number;
  dirZ: number;
  /** 標的までの水平距離と、標的の目の高さ */
  dist: number;
  tx: number;
  ty: number;
  tz: number;
  /** 直進できず、回り込んでいる */
  detour: boolean;
  rank: number;
  runs: boolean;
  grounded: boolean;
  climbing: boolean;
  reach: number;
  variant: ZombieVariant | null;
}

/** 燼骸1体の身のこなし。標的へ向かう動きを、癖と群れの中の位置で崩す */
export class ZombieMind {
  /** 進む向き(水平、長さ1)と、速さの倍率 */
  x = 0;
  z = 0;
  pace = 1;
  /** 群れの押し合いで足される速さ(m/s) */
  pushX = 0;
  pushZ = 0;
  px = 0;
  pz = 0;
  seenAt = -1;
  listed = false;
  /** 正なら、この速さで跳ぶ(1ティックだけ) */
  hopV = 0;
  /** 跳んでいる間の水平の速さ。0 なら普通に歩いている */
  flyV = 0;
  /** この一瞬に殴る */
  strike = false;
  /** 見た目: 余分な前傾(rad)、腕を突き出す強さ、這う強さ */
  lean = 0;
  arms = 0;
  crawl01 = 0;
  crawls = false;

  private readonly rand: Stream;
  private t = 0;
  private gait = 1;
  private sway = 0;
  private swayRate = 1;
  private burst = 1;
  private burstLeft = 0;
  private tripIn = 0;
  private trip = 0;
  private side = 1;
  private wide = 0;
  state: 'walk' | 'wind' | 'fly' | 'land' | 'chargeWind' | 'charge' = 'walk';
  private stateS = 0;
  private leapIn = 0;
  private strikeS = 0;
  private strikeIn = 0;
  private legHp = 0;
  private airY = 0;
  private fx = 0; // 突進の向き
  private fz = 0;
  private wasGrounded = true;

  constructor(private readonly horde: Horde, readonly id: number, seed: number) {
    this.rand = new Stream(seed);
    this.reset();
  }

  get world(): BoxWorld {
    return this.horde.world;
  }

  /** 腕を振る動きの進み。振っていなければ -1 */
  get swing01(): number {
    return this.strikeS > 0 ? 1 - this.strikeS / STRIKE_S : -1;
  }

  /** 湧くたびに癖を引き直す */
  reset(): void {
    const { rand } = this;
    this.t = rand.range(0, 20);
    this.gait = rand.range(0.9, 1.22);
    this.sway = rand.range(0.1, 0.42);
    this.swayRate = rand.range(1.1, 2.4);
    this.burstLeft = rand.range(1, 4);
    this.burst = 1;
    this.tripIn = rand.range(4, 16);
    this.trip = 0;
    this.side = rand.sign();
    // 4割はまっすぐ、残りは左右へ膨らんで回り込む
    this.wide = rand.chance(0.4) ? 0 : rand.range(2.5, 8);
    this.state = 'walk';
    this.stateS = 0;
    this.leapIn = rand.range(1.5, 7);
    this.strikeS = 0;
    this.strikeIn = 0;
    this.legHp = 0;
    this.crawls = rand.chance(CRAWL_RATE);
    this.crawl01 = this.crawls ? 1 : 0;
    this.lean = 0;
    this.arms = 0;
    this.flyV = 0;
    this.hopV = 0;
    this.strike = false;
    this.wasGrounded = true;
  }

  /** 撃たれた。脚に溜まった傷が深いと、立てなくなって這う */
  wound(height: number, damage: number, maxHp: number): void {
    if (height < 0.62) {
      this.legHp += damage / maxHp;
      if (this.legHp > 0.42 && !this.crawls) {
        this.crawls = true;
        this.trip = 0.6;
        this.state = 'walk';
        this.flyV = 0;
      }
    } else if (damage > maxHp * 0.3 && this.state !== 'fly') this.trip = Math.max(this.trip, 0.22);
  }

  /** 毎ティック。進む向きと速さ、跳ぶか、殴るかを決める */
  step(dt: number, s: ZombieSense): void {
    const { rand, horde } = this;
    this.t += dt;
    this.stateS += dt;
    this.leapIn -= dt;
    this.strikeIn -= dt;
    horde.jostle(this, s);
    this.hopV = 0;
    this.strike = false;
    this.x = s.dirX;
    this.z = s.dirZ;
    let lean = 0;
    let arms = 0;

    // 高い所から落ちた後はよろける
    if (!s.grounded && this.wasGrounded) this.airY = s.y;
    if (s.grounded && !this.wasGrounded && this.airY - s.y > 1.3 && this.state !== 'fly') this.trip = 0.5;
    this.wasGrounded = s.grounded;

    if (this.state === 'fly') {
      lean = 0.5;
      arms = 1;
      if (s.grounded && this.stateS > 0.15) {
        this.state = 'land';
        this.stateS = 0;
        this.flyV = 0;
        this.leapIn = rand.range(7, 13);
      } else if (this.stateS > 1.6) this.flyV = 0;
      if (s.dist < 1.5) this.hit(s, 0.2);
    } else if (this.state === 'land') {
      // 着地のすき
      this.pace = 0.12;
      lean = 0.55 * (1 - this.stateS / 0.75);
      if (this.stateS > 0.75) this.state = 'walk';
    } else if (this.state === 'wind') {
      // 腰を落として溜める。この間に避けられる
      this.pace = 0.06;
      lean = 0.42;
      arms = 0.5;
      if (this.stateS >= LEAP_WIND_S) {
        this.state = 'fly';
        this.stateS = 0;
        this.hopV = LEAP_V;
        this.flyV = Math.min(11, Math.max(4, (s.dist - 0.6) / LEAP_AIR_S));
      }
    } else if (this.state === 'chargeWind') {
      this.pace = 0.1;
      lean = 0.35;
      if (this.stateS >= CHARGE_WIND_S) {
        this.state = 'charge';
        this.stateS = 0;
        this.fx = s.dirX;
        this.fz = s.dirZ;
      }
    } else if (this.state === 'charge') {
      // 甲殻の突進。曲がれないので、横へ避ければ行き過ぎる
      this.x = this.fx;
      this.z = this.fz;
      this.pace = 2.5;
      lean = 0.5;
      if (this.stateS > CHARGE_S) {
        this.state = 'land';
        this.stateS = 0;
        this.leapIn = rand.range(6, 10);
      }
    } else this.walk(dt, s);

    if (this.state === 'walk' || this.state === 'charge') {
      if (this.strikeS > 0) {
        this.strikeS -= dt;
        arms = 1;
        lean += 0.12;
        this.pace *= 0.7;
        if (this.strikeS <= 0) this.hit(s, 0.35);
      } else if (this.strikeIn <= 0 && s.dist <= s.reach + 0.3 && Math.abs(s.ty - 1 - s.y) < 2) {
        this.strikeS = STRIKE_S;
        this.strikeIn = rand.range(1.2, 1.6);
      }
    }
    if (s.climbing) {
      lean = 0.1;
      arms = 1;
    }
    if (this.trip > 0) {
      this.trip -= dt;
      this.pace = 0.18;
      lean += 0.4;
    }
    this.lean += (lean - this.lean) * Math.min(1, dt * 11);
    this.arms += (arms - this.arms) * Math.min(1, dt * 13);
    this.crawl01 += ((this.crawls ? 1 : 0) - this.crawl01) * Math.min(1, dt * 5);
    if (this.crawls) this.pace *= 0.64;
    if (horde.now < horde.excitedUntil && this.state === 'walk') this.pace *= 1.06;
  }

  private hit(s: ZombieSense, slack: number): void {
    if (s.dist <= s.reach + slack) this.strike = true;
  }

  private walk(dt: number, s: ZombieSense): void {
    const { rand } = this;
    // 息切れと駆け出しの波
    this.burstLeft -= dt;
    if (this.burstLeft <= 0) {
      const fast = this.burst < 1;
      this.burst = fast ? rand.range(1.02, 1.2) : rand.range(0.72, 0.95);
      this.burstLeft = fast ? rand.range(2, 5) : rand.range(0.8, 2);
    }
    this.pace = this.gait * this.burst;
    this.tripIn -= dt;
    if (this.tripIn <= 0) {
      this.tripIn = rand.range(7, 20);
      if (s.dist > 4) this.trip = rand.range(0.25, 0.5);
    }
    // 酔ったように左右へ流れる
    const heavy = s.variant === 'miasma' ? 2.2 : 1;
    // 段や足場の上の相手へは、踏み外さないよう揺れを抑えてまっすぐ登る
    const level = Math.abs(s.ty - s.y - 0.8) < 0.9;
    let lateral = Math.sin(this.t * this.swayRate) * this.sway * heavy * Math.min(1, s.dist / 5) * (level ? 1 : 0.3);
    // 後ろの列ほど大きく膨らみ、横や背中へ回る。近づくにつれて寄せる
    if (level && !s.detour && this.wide > 0 && s.rank >= 2 && s.dist > 3.5) {
      const off = Math.min(this.wide, s.dist * 0.5);
      lateral += (this.side * off) / Math.max(4, s.dist * 0.8);
    }
    const x = s.dirX - s.dirZ * lateral;
    const z = s.dirZ + s.dirX * lateral;
    const l = Math.hypot(x, z) || 1;
    this.x = x / l;
    this.z = z / l;
    if (s.variant === 'blast' && s.dist < 8) this.pace *= 1.3; // 自爆体は最後に駆け込む
    if (this.crawls || s.detour || !s.grounded || s.climbing || this.leapIn > 0) return;
    if (!level) return;
    if (s.variant === 'shell') {
      if (s.dist > 6 && s.dist < 15 && this.clear(s)) this.begin('chargeWind');
      return;
    }
    if (s.runs && s.rank < 8 && s.dist > 3.2 && s.dist < 6.6) {
      this.leapIn = rand.range(0.6, 1.4); // 今回見送っても、しばらくは考え直さない
      if (rand.chance(0.45) && this.clear(s) && this.horde.takeLeap()) this.begin('wind');
    }
  }

  private begin(state: 'wind' | 'chargeWind'): void {
    this.state = state;
    this.stateS = 0;
  }

  private clear(s: ZombieSense): boolean {
    const w = this.horde.world;
    return !w.blocked(s.x, s.y + 0.7, s.z, s.tx, s.ty - 0.2, s.tz) && !w.blocked(s.x, s.y - 0.3, s.z, s.tx, s.ty - 1.1, s.tz);
  }
}
