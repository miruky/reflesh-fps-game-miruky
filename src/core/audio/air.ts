// ステージの空気。焼いた bed を回し続け、point を時々鳴らす。
import type { SoundBank } from './bank';
import type { Mixer } from './mixer';
import { levelFor } from './player';
import { stageAir, type StageAir } from './stage-ambience';

const BED_DB = -14;
const POINT_DB = -16;

export class StageAirPlayer {
  private air: StageAir | null = null;
  private beds: { src: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode }[] = [];
  private next: number[] = [];
  private readonly level: GainNode;
  private readonly lp: BiquadFilterNode;
  private heat = -1;
  private indoor = -1;
  private paused = false;

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly bank: SoundBank,
    private readonly mixer: Mixer,
    out: AudioNode,
    private readonly rng: () => number,
  ) {
    this.level = ctx.createGain();
    this.lp = ctx.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 20000;
    this.level.connect(this.lp);
    this.lp.connect(mixer.duckInput(out, 'bed'));
  }

  get playing(): boolean {
    return this.beds.length > 0;
  }

  /** このステージの音を焼く列へ回し、他のステージの分は手放す。 */
  start(stageId: string): void {
    this.stop();
    const air = stageAir(stageId);
    this.air = air;
    const beds = air.beds.map(([n]) => `bed/${n}`);
    const points = air.points.map(([n]) => `point/${n}`);
    const keep = new Set([...beds, ...points]);
    this.bank.release('bed/', keep);
    this.bank.release('point/', keep);
    this.bank.request([...beds, ...points], true);
    this.next = air.points.map(() => -1);
    this.paused = false;
    this.heat = -1;
    // 前の試合の止め方(一時停止中、屋内)を持ち越さない
    this.indoor = 0;
    const now = this.ctx.currentTime;
    this.level.gain.cancelScheduledValues(now);
    this.level.gain.setValueAtTime(1, now);
    this.lp.frequency.cancelScheduledValues(now);
    this.lp.frequency.setValueAtTime(20000, now);
  }

  tick(now: number): void {
    const air = this.air;
    if (!air || this.paused) return;
    if (this.beds.length === 0) {
      if (!air.beds.every(([n]) => this.bank.has(`bed/${n}`))) return;
      air.beds.forEach(([name, vol], i) => {
        const buffer = this.bank.at(`bed/${name}`, 0)!;
        // 同じループを左右で半周ずらして鳴らし、広がりを作る
        for (const side of [-1, 1]) {
          const src = this.ctx.createBufferSource();
          src.buffer = buffer;
          src.loop = true;
          src.playbackRate.value = side < 0 ? 0.99 : 1.01;
          const gain = this.ctx.createGain();
          gain.gain.setValueAtTime(0, now);
          gain.gain.linearRampToValueAtTime(levelFor(BED_DB, 'amb') * vol * 0.7, now + 1.5);
          const pan = this.ctx.createStereoPanner();
          pan.pan.value = side * 0.8;
          src.connect(gain);
          gain.connect(pan);
          pan.connect(this.level);
          src.start(now, ((side < 0 ? 0 : 0.5) + i * 0.17) * buffer.duration % buffer.duration);
          this.beds.push({ src, gain, pan });
        }
      });
    }
    // 毎フレーム呼ばれるので、ここではクロージャを作らない
    for (let i = 0; i < air.points.length; i += 1) {
      const point = air.points[i]!;
      const rate = point[1];
      if (this.next[i]! < 0) {
        this.next[i] = now + rate * (0.2 + this.rng());
        continue;
      }
      if (now < this.next[i]!) continue;
      this.next[i] = now + rate * (0.55 + this.rng() * 0.9);
      const buffer = this.bank.pick(`point/${point[0]}`, this.rng);
      if (!buffer) continue;
      this.mixer.play(buffer, {
        cat: 'amb',
        out: this.level,
        gain: levelFor(POINT_DB, 'amb') * point[2] * (0.5 + this.rng() * 0.7),
        rate: 0.93 + this.rng() * 0.14,
        pan: this.rng() * 1.7 - 0.85,
        lpHz: 2500 + this.rng() * 9000,
        priority: 0,
      });
    }
  }

  setHeat(v: number): void {
    const h = Math.max(0, Math.min(1, v));
    if (Math.abs(h - this.heat) < 0.04) return;
    this.heat = h;
    this.level.gain.setTargetAtTime(1 - 0.45 * h, this.ctx.currentTime, 0.6);
  }

  setIndoor(v: number): void {
    const t = Math.max(0, Math.min(1, v));
    if (Math.abs(t - this.indoor) < 0.05) return;
    this.indoor = t;
    // 屋内では外の空気がこもる
    this.lp.frequency.setTargetAtTime(20000 * Math.pow(0.07, t), this.ctx.currentTime, 0.25);
  }

  setPaused(paused: boolean): void {
    if (paused === this.paused) return;
    this.paused = paused;
    this.level.gain.setTargetAtTime(paused ? 0 : 1 - 0.45 * Math.max(0, this.heat), this.ctx.currentTime, 0.08);
  }

  stop(fadeS = 0.4): void {
    const now = this.ctx.currentTime;
    for (const b of this.beds) {
      b.gain.gain.cancelScheduledValues(now);
      b.gain.gain.setValueAtTime(b.gain.gain.value, now);
      b.gain.gain.linearRampToValueAtTime(0, now + fadeS);
      b.src.stop(now + fadeS + 0.02);
      b.src.onended = () => {
        b.src.disconnect();
        b.gain.disconnect();
        b.pan.disconnect();
      };
    }
    this.beds = [];
    this.air = null;
    this.mixer.stopCat('amb', fadeS);
  }
}
