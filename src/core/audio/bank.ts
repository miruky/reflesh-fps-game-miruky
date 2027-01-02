// 焼いた AudioBuffer の置き場と焼く順番。AudioContext が無くても焼ける。
// 主スレッドは鍵を送って受け取った配列を AudioBuffer に写すだけ。
import { groupKeys, variantCount } from './recipes';

export interface BakeWorker {
  postMessage(message: { key: string }): void;
  onmessage: ((e: MessageEvent<BakeReply>) => void) | null;
  onerror: ((e: unknown) => void) | null;
  terminate(): void;
}

export interface BakeReply {
  key: string;
  sr?: number;
  ch?: Float32Array[];
  error?: string;
}

const IN_FLIGHT = 2;

function defaultWorker(): BakeWorker | null {
  if (typeof Worker === 'undefined' || typeof AudioBuffer === 'undefined') return null;
  try {
    return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }) as unknown as BakeWorker;
  } catch {
    return null;
  }
}

export class SoundBank {
  private worker: BakeWorker | null = null;
  private started = false;
  private dead = false;
  private readonly ready = new Map<string, AudioBuffer[]>();
  private readonly partial = new Map<string, (AudioBuffer | undefined)[]>();
  private readonly urgent: string[] = [];
  private readonly later: string[] = [];
  private readonly queued = new Set<string>();
  private inFlight = 0;
  private readonly last = new Map<string, number>();
  private totalBytes = 0;

  constructor(private readonly makeWorker: () => BakeWorker | null = defaultWorker) {}

  get bytes(): number {
    return this.totalBytes;
  }

  get pending(): number {
    return this.urgent.length + this.later.length + this.inFlight;
  }

  /** 組を焼く列へ入れる。urgent は今の列より先に回す。 */
  request(groups: readonly string[], urgent = false): void {
    if (this.dead) return;
    const front: string[] = [];
    for (const group of groups) {
      if (this.ready.has(group)) continue;
      if (this.queued.has(group)) {
        if (urgent) this.promote(group, front);
        continue;
      }
      const keys = groupKeys(group);
      if (keys.length === 0) continue;
      this.queued.add(group);
      (urgent ? front : this.later).push(...keys);
    }
    if (front.length > 0) this.urgent.unshift(...front);
    this.pump();
  }

  private promote(group: string, front: string[]): void {
    const prefix = `${group}/`;
    for (const list of [this.later, this.urgent]) {
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const key = list[i]!;
        if (!key.startsWith(prefix) || key.slice(prefix.length).includes('/')) continue;
        list.splice(i, 1);
        front.push(key);
      }
    }
  }

  private pump(): void {
    if (this.dead || (this.urgent.length === 0 && this.later.length === 0)) return;
    if (!this.started) {
      this.started = true;
      this.worker = this.makeWorker();
      if (!this.worker) {
        this.dead = true;
        this.urgent.length = 0;
        this.later.length = 0;
        return;
      }
      this.worker.onmessage = (e) => this.receive(e.data);
      this.worker.onerror = () => {
        this.dead = true;
        this.worker?.terminate();
        this.worker = null;
      };
    }
    while (this.inFlight < IN_FLIGHT) {
      const key = this.urgent.shift() ?? this.later.shift();
      if (key === undefined) break;
      this.inFlight += 1;
      this.worker!.postMessage({ key });
    }
  }

  private receive(reply: BakeReply): void {
    this.inFlight -= 1;
    const cut = reply.key.lastIndexOf('/');
    const group = reply.key.slice(0, cut);
    const index = Number(reply.key.slice(cut + 1));
    // release() した後に届いた分は捨てる
    if (this.queued.has(group) && reply.ch && reply.sr && reply.ch[0]) {
      const buffer = new AudioBuffer({ length: reply.ch[0].length, numberOfChannels: reply.ch.length, sampleRate: reply.sr });
      for (let c = 0; c < reply.ch.length; c += 1) buffer.copyToChannel(reply.ch[c] as Float32Array<ArrayBuffer>, c);
      let list = this.partial.get(group);
      if (!list) {
        list = new Array<AudioBuffer | undefined>(variantCount(group));
        this.partial.set(group, list);
      }
      // 手放してすぐ頼み直すと同じ鍵が2回届くので、置き換える分は引く
      const old = list[index];
      if (old) this.totalBytes -= old.length * old.numberOfChannels * 4;
      list[index] = buffer;
      this.totalBytes += buffer.length * buffer.numberOfChannels * 4;
      // 1本でも届けば鳴らせる
      this.ready.set(group, list.filter((b): b is AudioBuffer => b !== undefined));
      if (this.ready.get(group)!.length === list.length) {
        this.partial.delete(group);
        this.queued.delete(group);
      }
    }
    this.pump();
  }

  /** 直前と同じ変種を避けて1本選ぶ。まだ焼けていなければ null(急ぎの列へ回す)。 */
  pick(group: string, random: () => number): AudioBuffer | null {
    const list = this.ready.get(group);
    if (!list || list.length === 0) {
      this.request([group], true);
      return null;
    }
    const n = list.length;
    const previous = this.last.get(group) ?? -1;
    let i = Math.floor(random() * (previous >= 0 && n > 1 ? n - 1 : n));
    if (previous >= 0 && n > 1 && i >= previous) i += 1;
    i = Math.min(n - 1, Math.max(0, i));
    this.last.set(group, i);
    return list[i]!;
  }

  /** 添字を指定して取り出す(足の左右など)。 */
  at(group: string, index: number): AudioBuffer | null {
    const list = this.ready.get(group);
    if (!list || list.length === 0) {
      this.request([group], true);
      return null;
    }
    return list[((index % list.length) + list.length) % list.length]!;
  }

  has(group: string): boolean {
    return this.ready.has(group);
  }

  /** 前方一致する組を手放す(ステージの環境音など)。 */
  release(prefix: string, keep: ReadonlySet<string> = new Set()): void {
    const drop = (group: string): boolean => group.startsWith(prefix) && !keep.has(group);
    for (const [group, list] of this.ready) {
      if (!drop(group)) continue;
      for (const b of list) this.totalBytes -= b.length * b.numberOfChannels * 4;
      this.ready.delete(group);
      this.partial.delete(group);
    }
    for (const group of [...this.queued]) if (drop(group)) this.queued.delete(group);
    for (const list of [this.urgent, this.later]) {
      for (let i = list.length - 1; i >= 0; i -= 1) if (drop(list[i]!.slice(0, list[i]!.lastIndexOf('/')))) list.splice(i, 1);
    }
  }

  dispose(): void {
    this.dead = true;
    this.worker?.terminate();
    this.worker = null;
    this.ready.clear();
    this.partial.clear();
    this.queued.clear();
    this.urgent.length = 0;
    this.later.length = 0;
    this.totalBytes = 0;
  }
}
