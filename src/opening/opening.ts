import './opening.css';

/** 映像がタイトルへ切り替わる時刻(秒)。ここから先の映像は黒く、音だけが続く */
export const CUT_S = 16.05;
/** 流れ始めない、または途中で止まった時に待つ長さ。過ぎたらタイトルへ進む */
const START_MS = 4000;
const STALL_MS = 2500;
/** 先読みを控えめにするブラウザでも、ここまで流れたら格納庫を読み始める(秒) */
const LATEST_S = 10;
const FADE_MS = 220;
/** 題字が決まり、カメラの引きが終わるまで */
const SETTLE_MS = { cut: 3200, quick: 1900 } as const;

/** cut=最後まで流れた、quick=飛ばした、または流せなかった */
export type Arrival = 'cut' | 'quick';

type Film = Pick<HTMLVideoElement, 'currentTime' | 'muted' | 'volume' | 'ended' | 'error' | 'pause'>;

/** 映像が今どうなっているかを見て、タイトルへ進む時を決める */
export class OpeningClock {
  private last: number;
  private movedAt: number;

  constructor(private readonly film: Film, now: number) {
    this.last = film.currentTime;
    this.movedAt = now;
  }

  /** 進む時だけ Arrival を返す。hidden=タブが裏にあり、止まっていて当然の間 */
  tick(now: number, hidden: boolean): Arrival | null {
    const { film } = this;
    const t = film.currentTime;
    if (t >= CUT_S) return 'cut';
    if (film.error || film.ended) return 'quick';
    if (hidden || t !== this.last) {
      this.last = t;
      this.movedAt = now;
      return null;
    }
    return now - this.movedAt > (t > 0 ? STALL_MS : START_MS) ? 'quick' : null;
  }
}

/**
 * 映像の続きを読み終えたか。buffered は、読んだ大きさを秒へ均等に割った見積もりのブラウザがあり、
 * 動きの激しい前半では実際より先まで読めたように見えるので、終わり近くまで待つ
 */
export function isFed(film: Pick<HTMLVideoElement, 'currentTime' | 'buffered'>): boolean {
  const { buffered, currentTime } = film;
  const end = buffered.length ? buffered.end(buffered.length - 1) : 0;
  return currentTime >= LATEST_S || end >= CUT_S;
}

const SPEAKER = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4zM16 9l5 6M21 9l-5 6"/></svg>';

/**
 * オープニング映像。ゲーム本体を読む間に見せるため、流し始めるのは index.html で、
 * ここが音、飛ばし方、タイトルへのつなぎを受け持つ。
 */
class Opening {
  private film: HTMLVideoElement | null = null;
  private box: HTMLElement | null = null;
  private sound: HTMLButtonElement | null = null;
  private arrival: Arrival | null = null;
  private join: ((how: Arrival) => void) | null = null;
  private soundAt = -1e9;
  private raf = 0;
  private done: () => void = () => {};
  private full: () => void = () => {};
  /** 映像の通信が落ち着いた時。格納庫と次の試合の先読みは、回線を取り合わないようこれを待つ */
  readonly fed: Promise<void>;
  /** 映像と題字の動きが終わった時。それまでは、画面が止まる重い準備を待たせる */
  readonly settled: Promise<void>;

  constructor() {
    this.fed = new Promise((resolve) => { this.full = resolve; });
    this.settled = new Promise((resolve) => { this.done = resolve; });
    const film = typeof window === 'undefined' ? undefined : (window as { opening?: HTMLVideoElement }).opening;
    const box = film && document.getElementById('opening');
    if (!film || !box) {
      this.full();
      this.done();
      return;
    }
    this.film = film;
    this.box = box;
    const { dataset } = document.documentElement;
    window.onpointerdown = window.onkeydown = null;
    this.addButtons(box);
    box.addEventListener('click', this.onClick);
    window.addEventListener('keydown', this.onKey, true);
    document.addEventListener('visibilitychange', this.onVisible);
    const clock = new OpeningClock(film, performance.now());
    const loop = (now: number): void => {
      if (this.sound) this.sound.hidden = !film.muted;
      if (isFed(film)) this.full();
      const how = clock.tick(now, document.hidden);
      if (how) this.arrive(how);
      else this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    // 本体を読んでいる間に、飛ばすつもりで押された
    if ('pressed' in dataset) this.arrive('quick');
    delete dataset.pressed;
  }

  /** 映像が画面を覆っている間 */
  get covering(): boolean {
    return this.box !== null && !this.box.hidden;
  }

  /** タイトルが出来たら呼ぶ。映像が無ければ false */
  onArrive(join: (how: Arrival) => void): boolean {
    if (!this.covering) return false;
    this.join = join;
    if (this.arrival) this.reveal();
    return true;
  }

  skip(): void {
    this.arrive('quick');
  }

  /** タイトルを待たずに外す。起動できない理由を見せる時に使う */
  close(): void {
    this.skip();
    if (this.covering) this.reveal();
  }

  /** タイトルを離れたら、残りの音を引かせる */
  hush(): void {
    if (this.arrival && !this.covering) this.done();
    const { film } = this;
    if (!film) return;
    this.film = null;
    const from = film.volume;
    const t0 = performance.now();
    const fade = (now: number): void => {
      const k = Math.max(0, 1 - (now - t0) / FADE_MS);
      film.volume = from * k;
      if (k > 0) {
        requestAnimationFrame(fade);
        return;
      }
      film.pause();
      // 読み終えた映像を手放す
      film.replaceChildren();
      film.removeAttribute('src');
      film.load();
      film.remove();
    };
    requestAnimationFrame(fade);
  }

  private arrive(how: Arrival): void {
    if (this.arrival) return;
    this.arrival = how;
    this.full();
    cancelAnimationFrame(this.raf);
    window.removeEventListener('keydown', this.onKey, true);
    document.removeEventListener('visibilitychange', this.onVisible);
    this.film?.style.setProperty('visibility', 'hidden');
    for (const button of this.box?.querySelectorAll('button') ?? []) button.remove();
    if (how === 'quick') this.hush();
    else this.film?.addEventListener('ended', () => this.hush(), { once: true });
    // タイトルが出来ていなければ、黒いまま待つ
    if (this.join) this.reveal();
  }

  private reveal(): void {
    this.box!.hidden = true;
    (window as { opening?: HTMLVideoElement }).opening = undefined;
    const how = this.arrival ?? 'quick';
    this.join?.(how);
    this.join = null;
    window.setTimeout(this.done, SETTLE_MS[how]);
  }

  private unmute(): void {
    const { film } = this;
    if (!film) return;
    film.muted = false;
    this.soundAt = performance.now();
  }

  private addButtons(box: HTMLElement): void {
    const make = (id: string, html: string): HTMLButtonElement => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.op = id;
      button.innerHTML = html;
      box.append(button);
      return button;
    };
    this.sound = make('sound', `${SPEAKER}クリックで音を出す`);
    this.sound.hidden = true;
    make('skip', 'スキップ');
  }

  /** 最初のクリックは音を出し、音が出ていれば飛ばす */
  private readonly onClick = (ev: MouseEvent): void => {
    ev.stopPropagation();
    const skip = (ev.target as Element).closest('[data-op="skip"]') !== null;
    if (!skip && this.film?.muted) this.unmute();
    // 続けて押した2回目で、始まったばかりの音ごと飛ばさない
    else if (skip || performance.now() - this.soundAt > 700) this.skip();
  };

  private readonly onKey = (ev: KeyboardEvent): void => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.key === 'Tab') return;
    ev.stopImmediatePropagation();
    // ボタンを選んでいる時は、そのボタンを押したことにする
    const onButton = (document.activeElement as HTMLElement | null)?.dataset.op !== undefined;
    if (ev.repeat || ev.key === 'Shift' || (onButton && (ev.key === 'Enter' || ev.key === ' '))) return;
    ev.preventDefault();
    this.skip();
  };

  private readonly onVisible = (): void => {
    if (document.hidden) this.film?.pause();
    else void this.film?.play().catch(() => this.skip());
  };
}

export const opening = new Opening();
