// 焼いた音の発音管理。分類ごとの本数と全体48本を守り、足りなければ
// いちばん価値の低い声を 30ms で引く。
import { interaural } from './spatial';

export type Cat = 'own' | 'tail' | 'foley' | 'enemy' | 'etail' | 'impact' | 'foot' | 'expl' | 'warn' | 'ui' | 'amb' | 'music' | 'ult';

export const CAT_LIMIT: Readonly<Record<Cat, number>> = {
  own: 8,
  tail: 3,
  foley: 8,
  enemy: 12,
  etail: 6,
  impact: 6,
  foot: 8,
  expl: 4,
  warn: 4,
  ui: 8,
  amb: 10,
  music: 20,
  ult: 10,
};
export const MAX_VOICES = 48;

/** 大きな音の間に引っ込める音の種類。bed は環境音、soft は細かい音、guns は他者の銃声、parts は自分の銃の機構と尾。 */
export type Duck = 'bed' | 'soft' | 'guns' | 'parts';
const DUCK_BY_CAT: Readonly<Partial<Record<Cat, Duck>>> = { impact: 'soft', etail: 'soft', enemy: 'guns' };
const DUCK_SHARE: Readonly<Record<Duck, number>> = { bed: 1, soft: 0.65, guns: 0.5, parts: 0 };
// 足音、命中音、被弾の向きを聞き分ける帯。carve() はここを銃声の脇役から抜く
const CARVE_HZ = 2600;
const CARVE_Q = 0.55;

export interface PlayOpts {
  cat: Cat;
  out: AudioNode;
  gain?: number;
  rate?: number;
  delayS?: number;
  pan?: number;
  /** 低域通過(Hz)。聞き分けられない 12000 以上は付けない。 */
  lpHz?: number;
  /** 残響の送り先と量 */
  send?: AudioNode | null;
  wet?: number;
  /** 大きいほど残る */
  priority?: number;
  /** 立ち上がりの丸め(秒) */
  attackS?: number;
  /** 両耳の時間差で定位する(近くの大事な音だけ) */
  itd?: boolean;
  loop?: boolean;
  offsetS?: number;
  /** 省くと分類で決まる */
  duck?: Duck;
}

export interface Voice {
  readonly cat: Cat;
  readonly score: number;
  readonly src: AudioBufferSourceNode;
  readonly gain: GainNode;
  readonly baseGain: number;
  startsAt: number;
  endsAt: number;
  done: boolean;
}

export const voiceScore = (priority: number, gain: number): number =>
  priority * 24 + 20 * Math.log10(Math.max(1e-4, gain));

/** 12ms で target へ沈め、holdS 保ってから rest へ戻す。 */
function dip(p: AudioParam, rest: number, target: number, now: number, holdS: number, releaseS: number): void {
  if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(now);
  else {
    p.cancelScheduledValues(now);
    p.setValueAtTime(p.value, now);
  }
  p.linearRampToValueAtTime(target, now + 0.012);
  p.setValueAtTime(target, now + 0.012 + holdS);
  p.linearRampToValueAtTime(rest, now + 0.012 + holdS + releaseS);
}

export class Mixer {
  private voices: Voice[] = [];
  private itdLive = 0;
  private readonly ducks: { out: AudioNode; group: Duck; node: GainNode; notch: BiquadFilterNode | null }[] = [];
  private duckDepth = 0;
  private duckUntil = 0;
  private carveDepth = 0;
  private carveUntil = 0;
  /** 累計(検査用) */
  readonly stats = { started: 0, stolen: 0, dropped: 0, peak: 0 };

  constructor(private readonly ctx: BaseAudioContext) {}

  get active(): number {
    this.prune(this.ctx.currentTime);
    return this.voices.length;
  }

  private prune(now: number): void {
    const list = this.voices;
    let n = 0;
    for (let i = 0; i < list.length; i += 1) {
      const v = list[i]!;
      if (!v.done && v.endsAt > now) list[n++] = v;
    }
    list.length = n;
  }

  private makeRoom(cat: Cat, score: number): boolean {
    const list = this.voices;
    let inCat = 0;
    let weakCat: Voice | null = null;
    let weakAll: Voice | null = null;
    for (const v of list) {
      if (v.cat === cat) {
        inCat += 1;
        if (!weakCat || v.score < weakCat.score || (v.score === weakCat.score && v.startsAt < weakCat.startsAt)) weakCat = v;
      }
      if (!weakAll || v.score < weakAll.score) weakAll = v;
    }
    let victim: Voice | null = null;
    if (inCat >= CAT_LIMIT[cat]) victim = weakCat;
    else if (list.length >= MAX_VOICES) victim = weakAll;
    else return true;
    // 同じ価値なら新しい音を優先する(直近の出来事のほうが情報になる)
    if (!victim || victim.score > score) {
      this.stats.dropped += 1;
      return false;
    }
    this.stats.stolen += 1;
    this.stop(victim, 0.03);
    list.splice(list.indexOf(victim), 1);
    return true;
  }

  play(buffer: AudioBuffer, opts: PlayOpts): Voice | null {
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.prune(now);
    const gainValue = opts.gain ?? 1;
    if (gainValue < 0.001) return null;
    const score = voiceScore(opts.priority ?? 1, gainValue);
    if (!this.makeRoom(opts.cat, score)) return null;
    const startsAt = now + Math.max(0, opts.delayS ?? 0);
    const duck = opts.duck ?? DUCK_BY_CAT[opts.cat];
    const out = duck ? this.duckInput(opts.out, duck) : opts.out;
    const rate = opts.rate ?? 1;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (rate !== 1) src.playbackRate.value = rate;
    if (opts.loop) src.loop = true;
    const gain = ctx.createGain();
    const attack = opts.attackS ?? 0;
    if (attack > 0) {
      gain.gain.setValueAtTime(0, startsAt);
      gain.gain.linearRampToValueAtTime(gainValue, startsAt + attack);
    } else {
      gain.gain.value = gainValue;
    }
    const nodes: AudioNode[] = [src, gain];
    let head: AudioNode = src;
    // 低い標本化周波数で焼いた音には、元から無い高域を削るフィルタを付けない
    if (opts.lpHz !== undefined && opts.lpHz < Math.min(12000, buffer.sampleRate * 0.45)) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lpHz;
      lp.Q.value = 0.5;
      head.connect(lp);
      head = lp;
      nodes.push(lp);
    }
    head.connect(gain);
    const raw = Math.max(-1, Math.min(1, opts.pan ?? 0));
    // ほぼ正面の定位は聞き分けられないのでパンを足さない
    const pan = Math.abs(raw) < 0.06 ? 0 : raw;
    let usedItd = false;
    if (opts.itd && Math.abs(pan) > 0.08 && this.itdLive < 4) {
      usedItd = true;
      this.itdLive += 1;
      this.connectItd(gain, out, pan, nodes);
    } else if (pan !== 0) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      gain.connect(p);
      p.connect(out);
      nodes.push(p);
    } else {
      gain.connect(out);
    }
    if (opts.send && (opts.wet ?? 0) > 0.001) {
      const s = ctx.createGain();
      s.gain.value = opts.wet!;
      gain.connect(s);
      s.connect(opts.send);
      nodes.push(s);
    }
    const voice: Voice = {
      cat: opts.cat,
      score,
      src,
      gain,
      baseGain: gainValue,
      startsAt,
      endsAt: opts.loop ? Number.POSITIVE_INFINITY : startsAt + (buffer.duration - (opts.offsetS ?? 0)) / rate + 0.02,
      done: false,
    };
    src.onended = () => {
      voice.done = true;
      if (usedItd) this.itdLive -= 1;
      for (const n of nodes) n.disconnect();
      src.onended = null;
    };
    src.start(startsAt, opts.offsetS ?? 0);
    this.voices.push(voice);
    this.stats.started += 1;
    if (this.voices.length > this.stats.peak) this.stats.peak = this.voices.length;
    return voice;
  }

  /** out の手前に置く引っ込め用の口。ここへつないだ音は duck() の間だけ小さくなる。 */
  duckInput(out: AudioNode, group: Duck): AudioNode {
    let hit = this.ducks.find((d) => d.out === out && d.group === group);
    if (!hit) {
      hit = { out, group, node: this.ctx.createGain(), notch: null };
      if (group === 'guns' || group === 'parts') {
        const notch = this.ctx.createBiquadFilter();
        notch.type = 'peaking';
        notch.frequency.value = CARVE_HZ;
        notch.Q.value = CARVE_Q;
        notch.gain.value = 0;
        hit.node.connect(notch);
        notch.connect(out);
        hit.notch = notch;
      } else {
        hit.node.connect(out);
      }
      this.ducks.push(hit);
    }
    return hit.node;
  }

  /** HDR の考え方: 大きな音が鳴る間だけ、小さな音の通り道を depthDb 引っ込める。 */
  duck(depthDb: number, holdS: number, releaseS: number): void {
    const now = this.ctx.currentTime;
    // 深く沈めている最中の浅い指示で持ち上げない
    if (depthDb < this.duckDepth && now < this.duckUntil) return;
    this.duckDepth = depthDb;
    this.duckUntil = now + holdS;
    for (const { group, node } of this.ducks) {
      if (DUCK_SHARE[group] > 0) dip(node.gain, 1, Math.pow(10, (-depthDb * DUCK_SHARE[group]) / 20), now, holdS, releaseS);
    }
  }

  /** 聞き分けたい音が鳴る間だけ、他者の銃声と自分の銃の脇役から中高域を depthDb 抜く。自分の銃の一打は削らない。 */
  carve(depthDb: number, holdS: number, releaseS: number): void {
    const now = this.ctx.currentTime;
    if (now < this.carveUntil && depthDb <= this.carveDepth && now + holdS < this.carveUntil + 0.05) return;
    if (now < this.carveUntil && depthDb < this.carveDepth) return;
    this.carveDepth = depthDb;
    this.carveUntil = now + holdS;
    for (const { notch } of this.ducks) {
      if (notch) dip(notch.gain, 0, -depthDb, now, holdS, releaseS);
    }
  }

  private connectItd(from: AudioNode, to: AudioNode, pan: number, nodes: AudioNode[]): void {
    const ctx = this.ctx;
    const { left, right, farLpHz } = interaural(pan);
    const merger = ctx.createChannelMerger(2);
    // 音量差は控えめにし、時間差と音色差で向きを出す
    const angle = ((pan * 0.8 + 1) * Math.PI) / 4;
    const ears = [
      { delay: left, g: Math.cos(angle) * 1.25, far: pan > 0 },
      { delay: right, g: Math.sin(angle) * 1.25, far: pan < 0 },
    ];
    ears.forEach((ear, ch) => {
      const d = ctx.createDelay(0.002);
      d.delayTime.value = ear.delay;
      const g = ctx.createGain();
      g.gain.value = ear.g;
      from.connect(d);
      let head: AudioNode = d;
      if (ear.far) {
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = farLpHz;
        lp.Q.value = 0.5;
        d.connect(lp);
        head = lp;
        nodes.push(lp);
      }
      head.connect(g);
      g.connect(merger, 0, ch);
      nodes.push(d, g);
    });
    merger.connect(to);
    nodes.push(merger);
  }

  /** 現在の音量から fadeS で引いて止める。 */
  stop(voice: Voice, fadeS = 0.03): void {
    if (voice.done) return;
    const now = this.ctx.currentTime;
    const g = voice.gain.gain;
    if (voice.startsAt > now) {
      g.cancelScheduledValues(0);
      g.setValueAtTime(0, now);
    } else if (typeof g.cancelAndHoldAtTime === 'function') {
      g.cancelAndHoldAtTime(now);
      g.linearRampToValueAtTime(0, now + fadeS);
    } else {
      g.cancelScheduledValues(now);
      g.setValueAtTime(voice.baseGain, now);
      g.linearRampToValueAtTime(0, now + fadeS);
    }
    // 引いている最中の声は本数に数えない
    voice.endsAt = now;
    try {
      voice.src.stop(now + fadeS + 0.005);
    } catch {
      /* まだ始まっていない/すでに止まっている */
    }
  }

  stopCat(cat: Cat, fadeS = 0.05): void {
    for (const v of this.voices.filter((x) => x.cat === cat)) this.stop(v, fadeS);
  }

  stopAll(fadeS = 0.06): void {
    for (const v of this.voices) this.stop(v, fadeS);
    this.voices.length = 0;
  }
}
