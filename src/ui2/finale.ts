// 決着の文字と、表彰の名札。描画の上に載せるだけで、操作は受けない。
import './finale.css';
import type { FinaleCard } from '../game/finale';
import type { MatchResult } from '../game/match-types';
import { esc } from './kit';
import { scoreLine, verdictOf } from './screens/result-data';

export type VerdictTone = 'won' | 'lost' | 'even';
export interface VerdictText {
  readonly text: string;
  readonly tone: VerdictTone;
  /** 両軍の点か、1つの数字 */
  readonly score: { readonly a: number; readonly b: number } | { readonly label: string; readonly n: number } | null;
}

/** 決着の瞬間に出す言葉と数字。任務は達成か失敗か */
export function verdictText(result: MatchResult, missionWon: boolean | null): VerdictText {
  if (missionWon !== null) return { text: missionWon ? '任務達成' : '任務失敗', tone: missionWon ? 'won' : 'lost', score: null };
  const text = verdictOf(result);
  const tone: VerdictTone = text === '勝利' ? 'won' : text === '敗北' || text === '全滅' ? 'lost' : 'even';
  if (result.zombieRound !== undefined) return { text, tone, score: { label: 'ラウンド', n: result.zombieRound } };
  const { a, b } = scoreLine(result);
  return { text, tone, score: b === null ? { label: 'キル', n: a } : { a, b } };
}

function cardHtml(card: FinaleCard): string {
  const why = card.reasons.map((r) => `<span>${esc(r)}</span>`).join('');
  return (
    `<li data-place="${card.place}" data-side="${card.side}"${card.isPlayer ? ' class="is-you"' : ''}><div>` +
    (why || card.place === 1 ? `<p class="f-why">${card.place === 1 && why ? '<b>MVP</b>' : ''}${why}</p>` : '') +
    `<p class="f-name">${esc(card.name)}</p>${card.kills > 0 ? `<p class="f-kills"><b>${card.kills}</b>キル</p>` : ''}</div></li>`
  );
}

const CUT_MS = 280;

export class FinaleLayer {
  private readonly root = document.createElement('div');
  private readonly words: HTMLElement;
  private readonly list: HTMLElement;
  private readonly cut = document.createElement('canvas');
  private fade: Animation | null = null;
  private cards: HTMLElement[] = [];
  private leaving: Animation | null = null;

  constructor(parent: HTMLElement) {
    this.root.id = 'finale';
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.cut.className = 'f-cut';
    this.cut.hidden = true;
    this.root.appendChild(this.cut);
    this.root.insertAdjacentHTML('beforeend', '<div class="f-shade"></div><div class="f-words"></div><ol class="f-cards"></ol>');
    this.words = this.root.querySelector<HTMLElement>('.f-words')!;
    this.list = this.root.querySelector<HTMLElement>('.f-cards')!;
    parent.appendChild(this.root);
  }

  /** 勝敗を大きく出す */
  verdict({ text, tone, score }: VerdictText): void {
    const row =
      score === null
        ? ''
        : 'b' in score
          ? `<p class="f-score"><b data-side="mine">${score.a}</b><i></i><b data-side="foe">${score.b}</b></p>`
          : `<p class="f-score"><span>${score.label}</span><b>${score.n}</b></p>`;
    this.words.innerHTML = `<h2>${text}</h2>${row}`;
    this.list.replaceChildren();
    this.cards = [];
    this.root.dataset.tone = tone;
    this.root.toggleAttribute('data-mission', score === null);
    this.root.dataset.step = 'verdict';
    this.root.hidden = false;
  }

  /** 録画の間は、文字をどける */
  rest(): void {
    this.root.dataset.step = 'rest';
  }

  /** 最後の場面。勝敗は結果画面の見出しの所へ移し、名札があれば並べる */
  scene(cards: readonly FinaleCard[] | null): void {
    this.list.innerHTML = (cards ?? []).map(cardHtml).join('');
    this.cards = [...this.list.children] as HTMLElement[];
    this.root.dataset.step = 'podium';
    this.root.hidden = false;
  }

  /** i 番目の名札を、画面の左からの位置へ置く。高さは揃えたまま */
  place(i: number, x: number): void {
    const card = this.cards[i];
    if (card) card.style.transform = `translateX(${x.toFixed(1)}px)`;
  }

  /**
   * いま描いた1コマを覚えて上に載せ、次の場面の上で薄くしていく。
   * 描画先は描いた直後しか読めないので、描画と同じ処理の中で呼ぶこと。
   */
  crossfade(from: HTMLCanvasElement, ms = CUT_MS): void {
    const scale = Math.min(1, 1920 / Math.max(1, from.width));
    const w = Math.max(1, Math.round(from.width * scale)), h = Math.max(1, Math.round(from.height * scale));
    if (this.cut.width !== w || this.cut.height !== h) {
      this.cut.width = w;
      this.cut.height = h;
    }
    const ctx = this.cut.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(from, 0, 0, w, h);
    this.root.hidden = false;
    this.cut.hidden = false;
    this.fade?.cancel();
    this.fade = this.cut.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, easing: 'ease-in-out', fill: 'forwards' });
    this.fade.onfinish = () => this.dropCut();
  }

  private dropCut(): void {
    this.fade?.cancel();
    this.fade = null;
    this.cut.hidden = true;
    // 大きな絵を持ち続けない
    this.cut.width = this.cut.height = 1;
  }

  /** 結果画面が開くのに合わせて、文字を薄くして消す */
  leave(): void {
    if (this.root.hidden || this.root.dataset.step === 'rest') {
      this.clear();
      return;
    }
    const out = this.root.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'linear' });
    out.onfinish = () => this.clear();
    this.leaving = out;
  }

  clear(): void {
    if (this.leaving) {
      this.leaving.onfinish = null;
      this.leaving.cancel();
      this.leaving = null;
    }
    this.dropCut();
    this.root.hidden = true;
    delete this.root.dataset.step;
    this.words.replaceChildren();
    this.list.replaceChildren();
    this.cards = [];
  }
}
