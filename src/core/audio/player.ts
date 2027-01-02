// 焼いた音の鳴らし方。どの関数も、焼き上がっていなければ false を返して
// 呼び出し側の合成音に任せる。音量は既定の設定(全体0.8/SE0.8/UI0.6)での峰(dBFS)で書く。
import type { StreakSoundKind } from './synth/streak';
import type { ImpactMaterial, SurfaceMaterial } from '../../game/materials';
import type { SoundBank } from './bank';
import { db } from './dsp';
import type { Cat, Mixer, PlayOpts, Voice } from './mixer';
import { airCutoffHz, bandMix, distanceGain, spatialize, SPEED_OF_SOUND } from './spatial';
import { GUNS, type GunClass, type TailClass } from './synth/guns';
import type { FeedbackKind, UiKind } from './synth/feedback';
import type { DrumKind } from './synth/drums';
import type { Gait } from './synth/world';
import type { ReloadFamily, ReloadPhase } from './synth/reload';
import type { SpecialKind } from './synth/special';
import type { BotCue } from './bot-cue';
import type { StingKind } from './synth/sting';
import type { ZombieVocalKind } from './zombie-voice';
import { reloadGroups } from './recipes';

/** voice はメニューの音の音量に左右されない声(無線)、blast は近い爆発の出口。 */
export type BusName = 'own' | 'sfx' | 'ui' | 'amb' | 'blast' | 'voice';

export interface PlayerHost {
  ctx: BaseAudioContext;
  bank: SoundBank;
  mixer: Mixer;
  buses: Record<BusName, AudioNode>;
  verb: AudioNode | null;
  rng: () => number;
  indoor: () => number;
  floor: () => SurfaceMaterial;
}

// 既定の設定で出力に出る倍率(バス×全体)
const BUS_DEFAULT: Readonly<Record<BusName, number>> = { own: 0.64, sfx: 0.64, ui: 0.48, amb: 0.32, blast: 0.64, voice: 0.8 };

/** 峰がほぼ 1 のバッファを、指定の峰(dBFS)で出すための倍率。 */
export const levelFor = (dbfs: number, bus: BusName): number => db(dbfs) / (0.98 * BUS_DEFAULT[bus]);

const SUPP_CLASS: Readonly<Record<GunClass, 'ar' | 'smg' | 'pistol'>> = {
  ar: 'ar', br: 'ar', lmg: 'ar', marksman: 'ar', sniper: 'ar', shotgun: 'ar', launcher: 'ar',
  smg: 'smg', pistol: 'pistol', magnum: 'pistol',
};

// 各打点がバッファの中で鳴る位置(秒)。cue の時刻に打点が合うように前へずらす。
const HIT_AT: Readonly<Record<ReloadPhase, number>> = { out: 0.012, drop: 0.005, in: 0.078, close: 0.163 };
const HIT_AT_BY: Partial<Record<ReloadFamily, Partial<Record<ReloadPhase, number>>>> = {
  sniper: { close: 0.248 },
  lmg: { in: 0.126 },
  pan: { in: 0.126 },
  shells: { out: 0.11, in: 0.032, close: 0.068 },
  cylinder: { close: 0.036, out: 0.02 },
  musket: { in: 0.11, close: 0.07 },
  rocket: { close: 0.005 },
  staff: { out: 0.01, in: 0.01, close: 0.01 },
  bow: { out: 0.1, in: 0.01, close: 0.17 },
};
// 命中は撃った瞬間に決まるので、そのまま鳴らすと自分の銃声の一打目に重なって消える。
// 遅れとは感じない長さだけ後ろへずらす。うめき声は、向きを知らせる着弾の一打に席を譲る
const FB_DELAY: Readonly<Partial<Record<FeedbackKind, number>>> = { hit: 0.03, head: 0.018, kill: 0.018, hurt: 0.07 };
// 狙撃と散弾は一打目が長いので、命中音はさらに後ろへ、少し大きく置く
const HEAVY_HIT = { delayS: 0.04, db: 4 } as const;
const FB_CARVE: Readonly<Partial<Record<FeedbackKind, number>>> = { hit: 6, head: 6, kill: 6, body: 9 };
const DROPS_MAGAZINE: ReadonlySet<ReloadFamily> = new Set(['rifle', 'smg', 'pistol', 'sniper', 'lmg']);

interface BotVoices { bodies: Voice[]; tail: Voice[]; tailAt: number }

export class BakedPlayer {
  private motorVoice: Voice | null = null;
  private ownTail: Voice[] = [];
  private readonly bots = new Map<number, BotVoices>();
  private reloadVoices: Voice[] = [];
  private lastShellS = 0;
  private footSide = 0;
  private minigunCount = 0;
  private heavyGun = false;
  private lastBounceS = -1;
  private lastBounceM = 0;
  private nextFragWarnS = 0;

  constructor(private readonly h: PlayerHost) {}

  private pick(group: string): AudioBuffer | null {
    return this.h.bank.pick(group, this.h.rng);
  }

  private play(buffer: AudioBuffer, cat: Cat, bus: BusName, opts: Omit<PlayOpts, 'cat' | 'out'>): Voice | null {
    return this.h.mixer.play(buffer, { cat, out: this.h.buses[bus], ...opts });
  }

  private vary(spreadDb = 1): number {
    return db((this.h.rng() * 2 - 1) * spreadDb);
  }

  private rate(spread = 0.03): number {
    return 1 + (this.h.rng() * 2 - 1) * spread;
  }

  private tailMix(): readonly (readonly ['out' | 'in', number])[] {
    const v = this.h.indoor();
    if (v < 0.25) return [['out', 1]];
    if (v > 0.75) return [['in', 1]];
    const t = (v - 0.25) / 0.5;
    return [['out', Math.cos((t * Math.PI) / 2)], ['in', Math.sin((t * Math.PI) / 2)]];
  }

  // ── 自分の銃 ──
  ownShot(cls: GunClass, opts: { rapid: boolean; lowAmmo?: boolean; pump?: boolean }): boolean {
    const body = this.pick(`gun/${cls}/close`);
    if (!body) return false;
    const spec = GUNS[cls];
    this.heavyGun = spec.tail === 'heavy';
    const rate = this.rate();
    const level = levelFor(spec.peakDb, 'own') * (opts.rapid ? 1 : db(1.5)) * this.vary(0.8);
    this.h.mixer.duck(5, 0.07, 0.3);
    this.play(body, 'own', 'own', { gain: level, rate, priority: 9 });
    const mech = this.pick(`gun/${cls}/mech`);
    if (mech) {
      this.play(mech, 'own', 'own', {
        gain: levelFor(spec.peakDb - (opts.lowAmmo ? 7 : 11), 'own') * this.vary(),
        rate: rate * (opts.lowAmmo ? 1.05 : 1),
        delayS: this.h.rng() * 0.004,
        priority: 8,
        duck: 'parts',
      });
    }
    this.playOwnTail(spec.tail, spec.peakDb);
    if (opts.pump) {
      const pump = this.pick('gun/shotgun/pump');
      if (pump) this.play(pump, 'foley', 'own', { gain: levelFor(-14, 'own'), delayS: 0.06, rate: this.rate(), priority: 7 });
    }
    if (cls !== 'launcher' && cls !== 'magnum') this.shell(cls === 'shotgun' ? 'shot' : 'brass', opts.pump ? 0.52 : 0.32);
    return true;
  }

  private playOwnTail(tc: TailClass, peakDb: number): void {
    for (const v of this.ownTail) this.h.mixer.stop(v, 0.06);
    this.ownTail.length = 0;
    for (const [where, w] of this.tailMix()) {
      const buf = this.pick(`tail/${tc}/${where}`);
      if (!buf) continue;
      const full = levelFor(peakDb - 12, 'own') * w;
      const v = this.play(buf, 'tail', 'own', { gain: full, priority: 5, duck: 'parts' });
      if (!v) continue;
      // 次の弾がすぐ来る間は短く控えめに、途切れたら長い尾が開く
      const g = v.gain.gain;
      g.setValueAtTime(full * 0.5, v.startsAt);
      g.setValueAtTime(full * 0.5, v.startsAt + 0.11);
      g.linearRampToValueAtTime(full, v.startsAt + 0.22);
      this.ownTail.push(v);
    }
  }

  // ── 特殊兵装と近接 ──
  special(kind: SpecialKind, dbfs: number, opts: { rate?: number; delayS?: number; cat?: Cat; priority?: number; duckDb?: number } = {}): boolean {
    const buf = this.pick(`special/${kind}`);
    if (!buf) return false;
    if (opts.duckDb) this.h.mixer.duck(opts.duckDb, 0.08, 0.35);
    this.play(buf, opts.cat ?? 'own', 'own', { gain: levelFor(dbfs, 'own') * this.vary(0.8), rate: (opts.rate ?? 1) * this.rate(), delayS: opts.delayS, priority: opts.priority ?? 8 });
    return true;
  }

  minigunShot(): boolean {
    const buf = this.pick('special/minigun');
    if (!buf) return false;
    this.h.mixer.duck(4, 0.06, 0.25);
    this.play(buf, 'own', 'own', { gain: levelFor(-7, 'own') * this.vary(1.2), rate: this.rate(0.04), priority: 9 });
    this.minigunCount += 1;
    // 尾は数発に1回だけ開き直す(毎発だと切れ目が連なって濁る)
    if (this.minigunCount % 4 === 1) this.playOwnTail('light', -8);
    this.shell('brass', 0.3);
    return true;
  }

  suppressedShot(cls: GunClass, rapid: boolean): boolean {
    const buf = this.pick(`gun/${SUPP_CLASS[cls]}/supp`);
    if (!buf) return false;
    this.h.mixer.duck(2, 0.05, 0.2);
    this.play(buf, 'own', 'own', { gain: levelFor(-12, 'own') * (rapid ? 1 : db(1)) * this.vary(0.8), rate: this.rate(), priority: 9 });
    for (const v of this.ownTail) this.h.mixer.stop(v, 0.05);
    this.ownTail.length = 0;
    for (const [where, w] of this.tailMix()) {
      const tail = this.pick(`tail/light/${where}`);
      if (!tail) continue;
      const v = this.play(tail, 'tail', 'own', { gain: levelFor(-30, 'own') * w, lpHz: 3000, priority: 3 });
      if (v) this.ownTail.push(v);
    }
    this.shell('brass', 0.3);
    return true;
  }

  shell(kind: 'brass' | 'shot', delayS: number): void {
    const now = this.h.ctx.currentTime;
    if (now - this.lastShellS < 0.09) return;
    const floor = this.h.floor();
    const ground = floor === 'metal' ? 'metal' : floor === 'concrete' || floor === 'wood' ? 'hard' : 'soft';
    const buf = this.pick(`shell/${kind}/${ground}`);
    if (!buf) return;
    this.lastShellS = now;
    this.play(buf, 'foley', 'own', {
      gain: levelFor(-27, 'own') * this.vary(2.5),
      rate: this.rate(0.07),
      delayS: delayS + this.h.rng() * 0.18,
      pan: 0.22 + this.h.rng() * 0.25,
      priority: 1,
      duck: 'soft',
    });
  }

  // ── 他者の銃 ──
  enemyShot(pan: number, distance: number, occluded: boolean, behind: boolean, cls: GunClass, suppressed: boolean, uid: number, ally = false): boolean {
    const sp = spatialize(distance, occluded, behind);
    // 屋外の響きは焼いた尾が持つので、送るのは屋内だけ
    const wet = this.h.indoor() > 0.5 ? 0.32 : 0;
    let bot = this.bots.get(uid);
    if (!bot) {
      bot = { bodies: [], tail: [], tailAt: -1 };
      this.bots.set(uid, bot);
    }
    // 1体につき銃声は2本まで
    bot.bodies = bot.bodies.filter((v) => !v.done);
    while (bot.bodies.length >= 2) this.h.mixer.stop(bot.bodies.shift()!, 0.03);
    // 味方の銃は敵より控えめにして、狙われている方向を聞き分けやすくする
    const priority = (distance < 20 ? 5 : distance < 50 ? 4 : 3) - (ally ? 1 : 0);
    if (suppressed) {
      if (distance > 40) return true;
      const buf = this.pick(`gun/${SUPP_CLASS[cls]}/supp`);
      if (!buf) return false;
      const v = this.play(buf, 'enemy', 'sfx', { gain: levelFor(-15, 'sfx') * distanceGain(distance, 8), rate: this.rate(), pan, lpHz: sp.lpHz, delayS: sp.delayS, priority, send: this.h.verb, wet });
      if (v) bot.bodies.push(v);
      return true;
    }
    const spec = GUNS[cls];
    const base = levelFor(spec.peakDb - (ally ? 7.5 : 2), 'sfx') * sp.gain * this.vary();
    if (!ally && distance < 12 && !occluded) this.h.mixer.duck(3, 0.05, 0.22);
    let played = false;
    for (const [band, w] of bandMix(distance)) {
      const group = `gun/${cls}/${band === 'near' ? 'close' : band}`;
      const buf = this.pick(group) ?? (band === 'near' ? null : this.pick(`gun/${cls}/close`));
      if (!buf) continue;
      played = true;
      const v = this.play(buf, 'enemy', 'sfx', {
        gain: base * w,
        rate: this.rate(),
        pan: pan * 0.92,
        lpHz: band === 'far' ? Math.min(sp.lpHz, 2600) : sp.lpHz,
        delayS: sp.delayS,
        priority,
        send: this.h.verb,
        wet,
      });
      if (v) bot.bodies.push(v);
    }
    if (!played) return false;
    if (distance < 14 && !occluded) {
      const mech = this.pick(`gun/${cls}/mech`);
      if (mech) this.play(mech, 'foley', 'sfx', { gain: levelFor(-22, 'sfx') * sp.gain, pan, delayS: sp.delayS, priority: 2 });
    }
    // 尾は連射のひと区切りに1本。撃つたびに鳴らし直さない
    const now = this.h.ctx.currentTime;
    if (distance < 120 && now - bot.tailAt > 0.45) {
      bot.tailAt = now;
      for (const v of bot.tail) this.h.mixer.stop(v, 0.06);
      bot.tail.length = 0;
      for (const [where, w] of this.tailMix()) {
        const tail = this.pick(`tail/${spec.tail}/${where}`);
        if (!tail) continue;
        const v = this.play(tail, 'etail', 'sfx', {
          gain: levelFor(spec.peakDb - 15, 'sfx') * Math.pow(sp.gain, 0.7) * w,
          pan: pan * 0.5,
          lpHz: sp.lpHz * 0.7,
          delayS: sp.delayS + 0.004,
          priority: 2,
        });
        if (v) bot.tail.push(v);
      }
    }
    return true;
  }

  crack(pan: number, closeness: number): boolean {
    const buf = this.pick('crack/x');
    if (!buf) return false;
    this.play(buf, 'impact', 'sfx', { gain: levelFor(-14 + closeness * 7, 'sfx') * this.vary(), rate: this.rate(0.06), pan, priority: 7 });
    return true;
  }

  whizz(pan: number, closeness: number): boolean {
    const buf = this.pick('whizz/x');
    if (!buf) return false;
    this.play(buf, 'impact', 'sfx', { gain: levelFor(-21 + closeness * 8, 'sfx'), rate: this.rate(0.15), pan, priority: 4 });
    return true;
  }

  impact(mat: ImpactMaterial, pan: number, distance: number, trimDb = 0): boolean {
    const buf = this.pick(`impact/${mat}`);
    if (!buf) return false;
    this.play(buf, 'impact', 'sfx', {
      gain: levelFor(-14 + trimDb, 'sfx') * distanceGain(distance, 6) * this.vary(2),
      rate: this.rate(0.08),
      pan,
      lpHz: airCutoffHz(distance),
      delayS: distance / SPEED_OF_SOUND,
      priority: 3,
      send: this.h.verb,
      wet: this.h.indoor() > 0.5 ? 0.12 : 0,
    });
    return true;
  }

  flesh(pan: number, distance: number): boolean {
    if (distance > 40) return true;
    const buf = this.pick('flesh/x');
    if (!buf) return false;
    this.play(buf, 'impact', 'sfx', { gain: levelFor(-17, 'sfx') * distanceGain(distance, 14), rate: this.rate(0.08), pan, delayS: distance / SPEED_OF_SOUND, priority: 5 });
    return true;
  }

  // ── 手応え ──
  feedback(kind: FeedbackKind, dbfs: number, rate = 1, pan = 0, bus: BusName = 'ui'): boolean {
    const buf = this.pick(`fb/${kind}`);
    if (!buf) return false;
    const carve = FB_CARVE[kind];
    if (carve) this.h.mixer.carve(carve, 0.08, 0.14);
    // 命中は同じティックの銃声より先に呼ばれるので、直前の1発の銃で判断する
    const heavy = kind === 'hit' && this.heavyGun;
    this.play(buf, 'ui', bus, {
      gain: levelFor(dbfs + (heavy ? HEAVY_HIT.db : 0), bus),
      rate,
      pan,
      delayS: (FB_DELAY[kind] ?? 0) + (heavy ? HEAVY_HIT.delayS : 0),
      priority: 10,
      itd: kind === 'body',
    });
    return true;
  }

  /** 出来事の知らせ。 */
  sting(kind: StingKind, dbfs: number, opts: { rate?: number; delayS?: number; pan?: number; bus?: BusName } = {}): boolean {
    const buf = this.pick(`sting/${kind}`);
    if (!buf) return false;
    const bus = opts.bus ?? 'ui';
    this.play(buf, 'ui', bus, { gain: levelFor(dbfs, bus), rate: opts.rate ?? 1, delayS: opts.delayS, pan: opts.pan, priority: 9 });
    return true;
  }

  /** 手榴弾が跳ねる硬い金属音。転がる間は毎ティック呼ばれる。 */
  bounce(pan: number, distance: number): boolean {
    const now = this.h.ctx.currentTime;
    if (now - this.lastBounceS < 0.09 && distance > this.lastBounceM - 1) return true;
    const clink = this.pick('warn/clink');
    if (!clink) return false;
    this.lastBounceS = now;
    this.lastBounceM = distance;
    const gain = distanceGain(distance, 9);
    if (distance < 14) this.h.mixer.carve(7, 0.08, 0.15);
    this.play(clink, 'warn', 'sfx', { gain: levelFor(-7, 'sfx') * gain * this.vary(1.5), rate: this.rate(0.05), pan, delayS: distance / SPEED_OF_SOUND, priority: 9, itd: true });
    const thud = this.pick(`impact/${this.h.floor()}`);
    if (thud && distance < 20) this.play(thud, 'impact', 'sfx', { gain: levelFor(-20, 'sfx') * gain, rate: 0.7, pan, delayS: distance / SPEED_OF_SOUND, priority: 3 });
    return true;
  }

  /** 足もとの敵の手榴弾。近いほど大きく、爆発が迫るほど刻みが詰まる。毎ティック呼んでよい。 */
  fragWarn(pan: number, distance: number, fuseS: number): boolean {
    const now = this.h.ctx.currentTime;
    if (now < this.nextFragWarnS) return true;
    const buf = this.pick('warn/frag');
    if (!buf) return false;
    this.nextFragWarnS = now + Math.max(0.13, Math.min(0.4, fuseS * 0.22));
    this.h.mixer.carve(7, 0.1, 0.12);
    this.play(buf, 'warn', 'ui', { gain: levelFor(-7 - Math.min(5, distance * 0.6), 'ui'), pan: pan * 0.85, priority: 10 });
    return true;
  }

  /** 遠くで続いている撃ち合いや着弾。環境音の一部として小さく鳴らす。 */
  distantBattle(): boolean {
    const pan = (this.h.rng() * 2 - 1) * 0.85;
    if (this.h.rng() < 0.28) {
      const buf = this.pick('expl/far');
      if (!buf) return false;
      this.play(buf, 'amb', 'amb', { gain: levelFor(-22, 'amb') * (0.5 + this.h.rng() * 0.5), rate: 0.75 + this.h.rng() * 0.2, pan, lpHz: 900 + this.h.rng() * 900, priority: 0 });
      return true;
    }
    const classes = ['ar', 'br', 'lmg', 'smg', 'marksman'] as const;
    const cls = classes[Math.floor(this.h.rng() * classes.length)]!;
    const gap = cls === 'smg' ? 0.07 : cls === 'marksman' ? 0.42 : 0.095;
    const shots = cls === 'marksman' ? 1 + Math.floor(this.h.rng() * 3) : 3 + Math.floor(this.h.rng() * 7);
    const level = levelFor(-25, 'amb') * (0.55 + this.h.rng() * 0.45);
    const lp = 1100 + this.h.rng() * 1400;
    let played = false;
    for (let i = 0; i < shots; i += 1) {
      const buf = this.pick(`gun/${cls}/far`);
      if (!buf) return played;
      this.play(buf, 'amb', 'amb', { gain: level * this.vary(2), rate: this.rate(0.04), pan, lpHz: lp, delayS: i * gap * this.rate(0.08), priority: 0 });
      played = true;
    }
    return played;
  }

  // ── 爆発 ──
  explosion(pan: number, distance: number): boolean {
    const t = Math.max(0, Math.min(1, (distance - 25) / 20));
    const parts = t <= 0 ? [['near', 1] as const] : t >= 1 ? [['far', 1] as const] : [['near', Math.cos((t * Math.PI) / 2)] as const, ['far', Math.sin((t * Math.PI) / 2)] as const];
    let played = false;
    // 近い爆発ほど周りの小さな音が長く消える
    const blast = distanceGain(distance, 16);
    this.h.mixer.duck(12 * blast, 0.3 * blast, 0.4 + 0.9 * blast);
    for (const [band, w] of parts) {
      const buf = this.pick(`expl/${band}`);
      if (!buf) continue;
      played = true;
      // 近い爆発は自分の銃声より大きくする。世界の圧縮を通すと一番大きいはずの音が頭打ちになる
      const close = distance < 16;
      this.play(buf, 'expl', close ? 'blast' : 'sfx', {
        gain: levelFor(close ? 1 : 3, close ? 'blast' : 'sfx') * distanceGain(distance, 13) * w,
        rate: this.rate(0.06),
        pan: pan * 0.8,
        lpHz: distance < 8 ? 16000 : airCutoffHz(distance),
        delayS: Math.min(0.6, distance / SPEED_OF_SOUND),
        priority: 8,
        send: this.h.verb,
        wet: 0.22,
      });
    }
    return played;
  }

  // ── 航空支援と自走爆弾 ──
  streak(kind: Exclude<StreakSoundKind, 'motor'>, pan: number, distance: number, dbfs: number, delayS = 0): boolean {
    const buf = this.pick(`streak/${kind}`);
    if (!buf) return false;
    this.play(buf, 'expl', 'sfx', { gain: levelFor(dbfs, 'sfx') * distanceGain(distance, 24), rate: this.rate(0.03), pan: pan * 0.8, lpHz: airCutoffHz(distance * 0.5), priority: 8, delayS });
    return true;
  }

  /** 自走爆弾のモーター。speed01 が null で止める */
  motor(speed01: number | null): void {
    if (speed01 === null) {
      if (this.motorVoice) this.h.mixer.stop(this.motorVoice, 0.12);
      this.motorVoice = null;
      return;
    }
    if (!this.motorVoice || this.motorVoice.done) {
      const buf = this.pick('streak/motor');
      this.motorVoice = buf ? this.play(buf, 'foley', 'own', { gain: levelFor(-19, 'own'), loop: true, attackS: 0.08, priority: 7 }) : null;
    }
    const now = this.h.ctx.currentTime;
    this.motorVoice?.src.playbackRate.setTargetAtTime(0.62 + speed01 * 0.95, now, 0.09);
  }

  // ── 足音と装備 ──
  footstep(mat: SurfaceMaterial, gait: Gait, dbfs: number): boolean {
    this.footSide ^= 1;
    const index = gait === 'land' ? Math.floor(this.h.rng() * 3) : this.footSide + 2 * Math.floor(this.h.rng() * 3);
    const buf = this.h.bank.at(`foot/${mat}/${gait}`, index);
    if (!buf) return false;
    this.play(buf, 'foot', 'own', {
      gain: levelFor(dbfs, 'own') * this.vary(1.2),
      rate: this.rate(0.05),
      pan: gait === 'land' ? 0 : this.footSide ? 0.1 : -0.1,
      priority: 3,
      duck: 'soft',
    });
    return true;
  }

  enemyFootstep(pan: number, distance: number, mat: SurfaceMaterial, intensity: number, occluded: boolean, behind: boolean): boolean {
    // よろめき歩きのゾンビは歩きの音、速い個体だけ走りの音になる境目
    const run = intensity >= 0.8;
    if (distance > (run ? 30 : 17)) return true;
    const buf = this.pick(`foot/${mat}/${run ? 'run' : 'walk'}`);
    if (!buf) return false;
    const sp = spatialize(distance, occluded, behind, 8);
    if (distance < 14 && !occluded) this.h.mixer.carve(6, 0.09, 0.16);
    this.play(buf, 'foot', 'sfx', {
      gain: levelFor(run ? -8.5 : -12.5, 'sfx') * sp.gain * Math.max(0.4, Math.min(1.2, intensity + 0.15)) * this.vary(1.5),
      // 自分の足音より少し低く重い
      rate: 0.92 * this.rate(0.05),
      pan,
      lpHz: occluded ? sp.lpHz : Math.max(3200, sp.lpHz),
      delayS: sp.delayS,
      priority: distance < 10 ? 8 : 6,
      itd: distance < 14,
      send: this.h.verb,
      wet: this.h.indoor() > 0.5 ? 0.2 : 0,
    });
    return true;
  }

  /** 敵の着地(ジャンプや段差の後)。 */
  enemyLand(pan: number, distance: number, mat: SurfaceMaterial, occluded: boolean): boolean {
    if (distance > 30) return true;
    const buf = this.pick(`foot/${mat}/land`);
    if (!buf) return false;
    const sp = spatialize(distance, occluded, false, 8);
    this.play(buf, 'foot', 'sfx', { gain: levelFor(-7, 'sfx') * sp.gain * this.vary(1.5), rate: 0.9 * this.rate(0.06), pan, lpHz: sp.lpHz, delayS: sp.delayS, priority: distance < 10 ? 8 : 6, itd: distance < 14 });
    const gear = this.pick('gear/move');
    if (gear && distance < 16) this.play(gear, 'foley', 'sfx', { gain: levelFor(-22, 'sfx') * sp.gain, pan, delayS: sp.delayS + 0.03, priority: 3 });
    return true;
  }

  /** 敵の体の動き: 踏み切り、着地、滑り込み、乗り越え、弾倉の交換。 */
  enemyMove(cue: BotCue, pan: number, distance: number, mat: SurfaceMaterial, occluded: boolean, family: ReloadFamily): boolean {
    if (cue === 'land') return this.enemyLand(pan, distance, mat, occluded);
    const reloading = cue === 'magOut' || cue === 'magIn';
    // 弾倉の音は近くでしか聞こえない(詰める好機を知らせる)
    if (distance > (reloading ? 18 : 28)) return true;
    const sp = spatialize(distance, occluded, false, 8);
    if (distance < 12 && !occluded) this.h.mixer.carve(6, 0.1, 0.16);
    const put = (group: string, cat: Cat, dbfs: number, rate = 1, at = 0): void => {
      const buf = this.pick(group);
      if (!buf) return;
      this.play(buf, cat, 'sfx', { gain: levelFor(dbfs, 'sfx') * sp.gain * this.vary(1.2), rate: rate * this.rate(0.05), pan, lpHz: sp.lpHz, delayS: sp.delayS + at, priority: distance < 10 ? 6 : 4 });
    };
    switch (cue) {
      case 'jump':
        put(`foot/${mat}/run`, 'foot', -10, 1.12);
        put('gear/move', 'foley', -16, 1.1, 0.02);
        break;
      case 'slide':
        put('gear/slide', 'foot', -8);
        put('gear/move', 'foley', -17, 0.9);
        break;
      case 'vault':
        put(`foot/${mat}/walk`, 'foot', -11, 0.8);
        put('gear/move', 'foley', -14, 0.9, 0.08);
        break;
      case 'magOut':
        put(`reload/${family}/out`, 'foley', -12);
        break;
      case 'magIn':
        put(`reload/${family}/in`, 'foley', -11);
        put(`reload/${family}/close`, 'foley', -12, 1, 0.22);
        break;
    }
    return true;
  }

  /** 倒れて体と装備が床に当たる音。 */
  bodyFall(pan: number, distance: number, mat: SurfaceMaterial, huge = false): boolean {
    if (distance > 35) return true;
    const thud = this.pick(`foot/${mat}/land`);
    if (!thud) return false;
    const sp = spatialize(distance, false, false, 8);
    const at = sp.delayS + 0.34 + this.h.rng() * 0.12;
    // 巨体は低く重い地響き
    this.play(thud, 'impact', 'sfx', { gain: levelFor(huge ? -6 : -12, 'sfx') * sp.gain * this.vary(2), rate: (huge ? 0.45 : 0.7) * this.rate(0.08), pan, lpHz: Math.min(5200, sp.lpHz), delayS: at, priority: huge ? 6 : 3 });
    const gear = this.pick('gear/move');
    if (gear) this.play(gear, 'foley', 'sfx', { gain: levelFor(-19, 'sfx') * sp.gain, rate: 0.85, pan, delayS: at - 0.16, priority: 2 });
    return true;
  }

  gear(kind: 'ads' | 'move' | 'slide', dbfs: number, delayS = 0): boolean {
    const buf = this.pick(`gear/${kind}`);
    if (!buf) return false;
    this.play(buf, 'foley', 'own', { gain: levelFor(dbfs, 'own') * this.vary(), rate: this.rate(0.08), delayS, priority: 2, duck: 'soft' });
    return true;
  }

  /** 持ち替え: 装備の擦れと、手元で部品が鳴る小さな打点。 */
  handle(family: ReloadFamily, delayS: number): void {
    this.gear('move', -17);
    const click = this.pick(`reload/${family}/close`);
    if (click) this.play(click, 'foley', 'own', { gain: levelFor(-19, 'own') * this.vary(), rate: 1.06 * this.rate(), delayS: Math.max(0, delayS - HIT_AT.close), priority: 4 });
  }

  // ── リロード ──
  reload(durationMs: number, cues: readonly { readonly at: number; readonly kind: 'out' | 'in' | 'close' }[], family: ReloadFamily): boolean {
    const groups = reloadGroups(family);
    if (!groups.every((g) => this.h.bank.has(g))) {
      this.h.bank.request(groups, true);
      return false;
    }
    this.cancelReload();
    const total = durationMs / 1000;
    const add = (phase: ReloadPhase, at: number, dbfs: number, pan = 0): void => {
      const buf = this.pick(`reload/${family}/${phase}`);
      if (!buf) return;
      const v = this.play(buf, 'foley', 'own', {
        gain: levelFor(dbfs, 'own') * this.vary(0.7),
        rate: this.rate(0.025),
        delayS: Math.max(0, at - (HIT_AT_BY[family]?.[phase] ?? HIT_AT[phase])),
        pan,
        priority: 7,
      });
      if (v) this.reloadVoices.push(v);
    };
    this.gear('move', -26);
    for (const cue of cues) {
      const at = total * cue.at;
      add(cue.kind, at, cue.kind === 'out' ? -15 : -13);
      if (cue.kind === 'out' && DROPS_MAGAZINE.has(family) && at + 0.42 < total) add('drop', at + 0.4, -21, -0.18);
    }
    return true;
  }

  cancelReload(): void {
    for (const v of this.reloadVoices) this.h.mixer.stop(v, 0.04);
    this.reloadVoices.length = 0;
  }

  boltCycle(delayS: number): boolean {
    const buf = this.pick('reload/sniper/close');
    if (!buf) {
      this.h.bank.request(reloadGroups('sniper'), true);
      return false;
    }
    this.play(buf, 'foley', 'own', { gain: levelFor(-14, 'own'), delayS, rate: this.rate(0.025), priority: 7 });
    return true;
  }

  click(family: ReloadFamily, dbfs: number, rate: number): boolean {
    const buf = this.pick(`reload/${family}/out`);
    if (!buf) return false;
    this.play(buf, 'foley', 'own', { gain: levelFor(dbfs, 'own'), rate, priority: 6 });
    return true;
  }

  // ── UI と無線 ──
  ui(kind: UiKind, dbfs: number): boolean {
    const buf = this.pick(`ui/${kind}`);
    if (!buf) return false;
    this.play(buf, 'ui', 'ui', { gain: levelFor(dbfs, 'ui'), rate: kind === 'move' || kind === 'click' ? this.rate(0.02) : 1, priority: 9 });
    return true;
  }

  /** 開く音→言葉にならない声→閉じる音。鳴らした長さ(秒)を返す。焼けていなければ 0。 */
  radio(textLength: number, rate: number, dbfs: number): number {
    const index = textLength < 10 ? 0 : textLength < 20 ? 1 : textLength < 36 ? 2 : 3;
    const open = this.pick('radio/open');
    const talk = this.pick(`radio/talk${index}`);
    const close = this.pick('radio/close');
    if (!open || !talk || !close) return 0;
    const level = levelFor(dbfs, 'voice');
    const talkAt = 0.11;
    const closeAt = talkAt + talk.duration / rate + 0.02;
    this.play(open, 'ui', 'voice', { gain: level * 0.8, priority: 9 });
    this.play(talk, 'ui', 'voice', { gain: level, rate, delayS: talkAt, priority: 9 });
    this.play(close, 'ui', 'voice', { gain: level * 0.8, delayS: closeAt, priority: 9 });
    return closeAt + close.duration;
  }

  drum(kind: DrumKind, out: AudioNode, gain: number, opts: { rate?: number; delayS?: number; pan?: number; cat?: Cat; lpHz?: number } = {}): boolean {
    const buf = this.pick(`drum/${kind}`);
    if (!buf) return false;
    this.h.mixer.play(buf, { cat: opts.cat ?? 'music', out, gain, rate: opts.rate, delayS: opts.delayS, pan: opts.pan, lpHz: opts.lpHz, priority: 6 });
    return true;
  }

  zombie(kind: ZombieVocalKind, variant: number, pan: number, distance: number): boolean {
    const v = ((Math.floor(variant) % 3) + 3) % 3;
    const buf = this.pick(`zombie/${kind}/${v}`);
    if (!buf) return false;
    this.play(buf, 'enemy', 'sfx', {
      gain: levelFor(kind === 'close' ? -9 : -11, 'sfx') * distanceGain(distance, 8) * this.vary(2),
      rate: this.rate(0.08),
      pan,
      lpHz: Math.max(900, airCutoffHz(distance) * 0.5),
      delayS: distance / SPEED_OF_SOUND,
      priority: kind === 'close' ? 6 : 4,
      send: this.h.verb,
      wet: 0.15,
    });
    return true;
  }

  reset(): void {
    this.motor(null);
    this.ownTail.length = 0;
    this.bots.clear();
    this.reloadVoices.length = 0;
    this.nextFragWarnS = 0;
  }
}
