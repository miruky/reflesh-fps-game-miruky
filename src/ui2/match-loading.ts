// 出撃から試合が始まるまでの画面。メニューの上に全面で重ね、試合が描けたら薄れて消える。
import './match-loading.css';
import type { MatchBrief } from './match-info';
import { esc } from './kit';

const SLOW_MS = 12_000;

export class MatchLoading {
  private root: HTMLElement | null = null;
  private bar: HTMLElement | null = null;
  private slowTimer = 0;

  /** 進み具合は段ごとの目安。組み立ての間は主スレッドが塞がるので、棒は描画側だけで動く transform で伸ばす */
  show(brief: MatchBrief): void {
    this.root?.remove();
    const root = document.createElement('div');
    root.className = 'ml-root';
    root.setAttribute('role', 'status');
    root.innerHTML =
      `<img src="${esc(brief.photo)}" alt="" decoding="async" />` +
      `<div class="ml-text"><p>${esc(brief.mode)}</p><h1>${esc(brief.place)}</h1><p class="ml-goal">${esc(brief.goal)}</p></div>` +
      `<p class="ml-tip">${esc(brief.tip)}</p><div class="ml-bar"><i></i></div>`;
    document.body.appendChild(root);
    this.root = root;
    this.bar = root.querySelector<HTMLElement>('.ml-bar i');
    this.step(0.06, 200);
    requestAnimationFrame(() => root.classList.add('is-on'));
    window.clearTimeout(this.slowTimer);
    this.slowTimer = window.setTimeout(() => {
      root.querySelector('.ml-tip')!.textContent = '読み込みに時間がかかっています';
    }, SLOW_MS);
  }

  /** ratio まで ms かけて伸ばす。次の段が早く来たら、その場から続ける */
  step(ratio: number, ms: number): void {
    const { bar } = this;
    if (!bar) return;
    bar.style.transitionDuration = `${ms}ms`;
    bar.style.transform = `scaleX(${ratio})`;
  }

  hide(): void {
    const { root } = this;
    if (!root) return;
    window.clearTimeout(this.slowTimer);
    this.step(1, 120);
    this.root = null;
    this.bar = null;
    root.classList.add('is-off');
    root.addEventListener('transitionend', (e) => {
      if (e.target === root) root.remove();
    });
    window.setTimeout(() => root.remove(), 700);
  }
}
