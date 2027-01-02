// 毎コマ走る書き込み口。前に書いた値を手元に持ち、変わった時だけ DOM に触る。
// textContent や dataset を読み戻すと文字列が毎回作られるので、DOM からは読まない。

export class TextCell {
  private last = '';
  constructor(readonly el: HTMLElement) {
    this.last = el.textContent ?? '';
  }
  set(value: string): void {
    if (value === this.last) return;
    this.last = value;
    this.el.textContent = value;
  }
}

/** 数が変わった時だけ文字にする */
export class NumCell {
  private last = Number.NaN;
  constructor(
    readonly el: HTMLElement,
    private readonly format: (n: number) => string = String,
  ) {}
  /** 変わったら true */
  set(value: number): boolean {
    if (value === this.last) return false;
    this.last = value;
    this.el.textContent = this.format(value);
    return true;
  }
}

/** クラスか hidden の入り切り */
export class Toggle {
  private last: boolean | null = null;
  constructor(
    readonly el: Element,
    /** 空なら hidden。true で見せる */
    private readonly name = '',
  ) {}
  set(on: boolean): boolean {
    if (on === this.last) return false;
    this.last = on;
    if (this.name === '') (this.el as HTMLElement).hidden = !on;
    else this.el.classList.toggle(this.name, on);
    return true;
  }
  get on(): boolean {
    return this.last === true;
  }
}

/** data-* の値。空文字で属性を外す */
export class DataCell {
  private last: string | null = null;
  constructor(
    readonly el: HTMLElement,
    private readonly name: string,
  ) {}
  set(value: string): boolean {
    if (value === this.last) return false;
    this.last = value;
    if (value === '') delete this.el.dataset[this.name];
    else this.el.dataset[this.name] = value;
    return true;
  }
}

/** 0〜1 の棒。transform だけを書き、見て分からない差では書かない */
export class BarCell {
  private last = -1;
  constructor(
    readonly el: HTMLElement,
    private readonly steps = 400,
  ) {}
  set(ratio: number): boolean {
    const k = Math.round(Math.min(1, Math.max(0, ratio)) * this.steps) / this.steps;
    if (k === this.last) return false;
    this.last = k;
    this.el.style.transform = `scaleX(${k})`;
    return true;
  }
}

/** 画面いっぱいの色。0 の時は描画の層ごと外す */
export class FadeCell {
  private last = 0;
  constructor(readonly el: HTMLElement) {
    el.hidden = true;
  }
  set(alpha: number): void {
    const a = Math.round(Math.min(1, Math.max(0, alpha)) * 100) / 100;
    if (a === this.last) return;
    if (this.last === 0) this.el.hidden = false;
    else if (a === 0) this.el.hidden = true;
    this.last = a;
    if (a > 0) this.el.style.opacity = String(a);
  }
}

/** SVG の輪の進み。pathLength=100 の円に使う */
export class RingCell {
  private last = -1;
  constructor(readonly el: SVGElement) {}
  set(ratio: number): void {
    const k = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
    if (k === this.last) return;
    this.last = k;
    this.el.setAttribute('stroke-dashoffset', String(100 - k));
  }
}
