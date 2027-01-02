// 右上のキルログと、照準の下に出る得点、撃破、勲章、上のお知らせと大きい題字。
import type { FeedEntry, MatchSnapshot } from '../../game/match-types';
import { medalRank, SUPPRESS_BADGE, type MedalEvent } from '../../game/medals';
import { clampN } from '../../ui/hud-model';
import { esc } from '../kit';
import { DataCell, NumCell, TextCell, Toggle } from './cells';
import { glyph, medalArt, medalCount, weaponPicture } from './icons';
import { Lane, ScoreTally } from './lanes';
import { medalName } from './medal-names';
import { noticeFor, scoreReason, type Notice } from './notices';

export const PLAYER = 'あなた';

export const FEED_MARKUP = `<div class="h-feed" data-id="feed"></div>`;
export const NOTICE_MARKUP = `<div class="h-notice" data-id="announce" data-tone="plain"><b></b><span></span></div>`;
export const CENTER_MARKUP = `
  <div class="h-title" data-id="title" data-tone="plain" hidden><b data-id="titletext"></b><span data-id="titlesub"></span></div>
  <div class="h-gain">
    <b class="h-tally" data-id="xpribbon"></b>
    <div class="h-down" data-id="killline"><span></span><b></b></div>
    <div class="h-extra" data-id="medalstack"></div>
    <div class="h-medal" data-id="badgestack"><i></i><b></b><span></span></div>
  </div>`;

const SHOW = 'cubic-bezier(.2,.8,.2,1)';
const FEED_ROWS = 5;
const FEED_S = 5;
const FEED_OUT_S = 0.3;

const showing = (el: HTMLElement, from: string, ms: number, still: boolean): void => {
  el.animate([{ opacity: 0, transform: still ? 'none' : from }, { opacity: 1, transform: 'none' }], { duration: ms, easing: SHOW });
};
const hiding = (el: HTMLElement, ms: number): Animation => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });

/** 右上のキルログ */
export class KillFeed {
  private readonly rows: { el: HTMLElement; age: number; leaving: boolean }[] = [];

  constructor(private readonly layer: HTMLElement) {}

  push(entry: FeedEntry, side: (name: string) => 'ally' | 'foe' | '', still: boolean): void {
    const row = document.createElement('div');
    const mine = entry.killer === PLAYER || entry.victim === PLAYER;
    row.className = mine ? 'h-row is-mine' : 'h-row';
    const self = entry.killer === entry.victim;
    row.innerHTML =
      (self ? '' : `<b data-side="${side(entry.killer)}">${esc(entry.killer)}</b>`) +
      weaponPicture(entry.weapon) +
      (entry.headshot ? glyph('head', 'h-headmark') : '') +
      `<b data-side="${side(entry.victim)}">${esc(entry.victim)}</b>`;
    this.layer.appendChild(row);
    this.rows.push({ el: row, age: 0, leaving: false });
    while (this.rows.length > FEED_ROWS) this.rows.shift()!.el.remove();
    showing(row, 'translateX(30%)', 120, still);
  }

  step(dt: number): void {
    for (let i = this.rows.length - 1; i >= 0; i -= 1) {
      const row = this.rows[i]!;
      row.age += dt;
      if (!row.leaving && row.age > FEED_S) {
        row.leaving = true;
        hiding(row.el, FEED_OUT_S * 1000);
      }
      if (row.age > FEED_S + FEED_OUT_S) {
        row.el.remove();
        this.rows.splice(i, 1);
      }
    }
  }

  clear(): void {
    this.rows.length = 0;
    this.layer.textContent = '';
  }
}

/** 照準の下に出る、自分のしたこと */
export class Gains {
  private readonly tally = new ScoreTally();
  private readonly tallyEl: HTMLElement;
  private readonly tallyText: NumCell;
  private readonly tallyOn: Toggle;
  private readonly line: HTMLElement;
  private readonly verb: TextCell;
  private readonly who: TextCell;
  private readonly lineTone: DataCell;
  private lineLeft = 0;
  private readonly extra: HTMLElement;
  private extras: string[] = [];
  private extraLeft = 0;
  private readonly medal: HTMLElement;
  private readonly medalParts: readonly HTMLElement[];
  private readonly medals = new Lane<MedalEvent>({ max: 3, gap: 0.12, rush: 0.85 });
  private medalOut: Animation | null = null;

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.tallyEl = get('xpribbon');
    this.tallyText = new NumCell(this.tallyEl, (n) => `+${n.toLocaleString('en-US')}`);
    this.tallyOn = new Toggle(this.tallyEl, 'is-on');
    this.line = get('killline');
    this.verb = new TextCell(this.line.querySelector('span')!);
    this.who = new TextCell(this.line.querySelector('b')!);
    this.lineTone = new DataCell(this.line, 'kind');
    this.extra = get('medalstack');
    this.medal = get('badgestack');
    this.medalParts = [this.medal.querySelector('i')!, this.medal.querySelector('b')!, this.medal.querySelector('span')!];
  }

  update(snap: MatchSnapshot, dt: number): void {
    const still = snap.reduceMotion;
    const zombie = snap.zombieRound !== undefined;
    let gained = 0;
    for (const event of snap.scoreEvents) {
      gained += event.xp;
      const reason = scoreReason(event.label);
      if (reason) this.addExtra(reason, still);
    }
    // ゾンビはポイントの増減を左下に出すので、ここでは経験値を出さない
    if (gained > 0 && !zombie) {
      this.tally.add(gained);
      this.tallyText.set(this.tally.sum);
      if (!still) this.tallyEl.animate([{ transform: 'scale(1.18)' }, { transform: 'none' }], { duration: 120, easing: SHOW });
    }
    this.tallyOn.set(this.tally.step(dt));

    for (const entry of snap.feed) {
      if (entry.killer === PLAYER && entry.victim !== PLAYER && !zombie) this.showKill(entry, still);
    }
    if (this.lineLeft > 0) {
      this.lineLeft -= dt;
      if (this.lineLeft <= 0) hiding(this.line, 200);
    }
    if (this.extraLeft > 0) {
      this.extraLeft -= dt;
      if (this.extraLeft <= 0) {
        this.extras = [];
        hiding(this.extra, 200);
      }
    }
    this.takeMedals(snap.medals, zombie, still);
    this.stepMedal(dt, still);
  }

  private showKill(entry: FeedEntry, still: boolean): void {
    this.verb.set(entry.headshot ? 'ヘッドショット' : 'キル');
    this.lineTone.set(entry.headshot ? 'head' : '');
    this.who.set(entry.victim);
    this.lineLeft = 2;
    for (const a of this.line.getAnimations()) a.cancel();
    this.line.animate([{ opacity: 0, transform: still ? 'none' : 'translateY(40%)' }, { opacity: 1, transform: 'none' }], { duration: 120, easing: SHOW, fill: 'forwards' });
  }

  /** 小さい理由と、絵を出さない勲章。1行に2つまで */
  private addExtra(text: string, still: boolean): void {
    this.extras = [...this.extras.filter((t) => t !== text), text].slice(-2);
    this.extra.textContent = this.extras.join('　');
    this.extraLeft = 1.6;
    for (const a of this.extra.getAnimations()) a.cancel();
    this.extra.animate([{ opacity: 0, transform: still ? 'none' : 'translateY(40%)' }, { opacity: 1, transform: 'none' }], { duration: 120, easing: SHOW, fill: 'forwards' });
  }

  private takeMedals(events: readonly MedalEvent[], zombie: boolean, still: boolean): void {
    if (events.length === 0) return;
    for (const m of [...events].sort((a, b) => medalRank(b.id) - medalRank(a.id))) {
      const quiet = (SUPPRESS_BADGE.has(m.id) || zombie) && !m.firstUnlock;
      if (quiet) {
        // 頭と距離の印は撃破の行で分かる
        if (m.id !== 'headshot' && !/^(zombie-kill|.*-specialist)$/.test(m.id)) this.addExtra(medalName(m.id, m.name), still);
        continue;
      }
      // 連続撃破は数が上がるたびに出し直す。1つ前の数は待たせない
      if (medalCount(m.id, m.combo) > 0) {
        this.medals.drop((waiting) => medalCount(waiting.id, waiting.combo) > 0);
        const now = this.medals.current;
        if (now && medalCount(now.id, now.combo) > 0) {
          this.medals.replace(m, 1.4);
          this.drawMedal(m, still);
          continue;
        }
      }
      this.medals.push(m, 1.4, medalRank(m.id) + (m.firstUnlock ? 50 : 0));
    }
  }

  private stepMedal(dt: number, still: boolean): void {
    const change = this.medals.step(dt);
    if (change === 'show') this.drawMedal(this.medals.current!, still);
    else if (change === 'hide') this.medalOut = hiding(this.medal, 220);
  }

  private drawMedal(m: MedalEvent, still: boolean): void {
    this.medalOut?.cancel();
    this.medalOut = null;
    const [art, name, sub] = this.medalParts;
    art!.innerHTML = medalArt(m);
    name!.textContent = medalName(m.id, m.name);
    sub!.textContent = m.firstUnlock ? '初めて獲得' : '';
    for (const a of this.medal.getAnimations()) a.cancel();
    this.medal.animate([{ opacity: 0, transform: still ? 'none' : 'scale(1.3)' }, { opacity: 1, transform: 'none' }], { duration: 140, easing: SHOW, fill: 'forwards' });
  }

  clear(): void {
    this.tally.clear();
    this.tallyOn.set(false);
    this.medals.clear();
    this.extras = [];
    this.lineLeft = 0;
    this.extraLeft = 0;
    for (const el of [this.line, this.extra, this.medal]) for (const a of el.getAnimations()) a.cancel();
  }
}

/** 上のお知らせ1行と、画面中央上の大きい題字 */
export class Announcer {
  private readonly notices = new Lane<Notice>({ max: 3, gap: 0.1, rush: 1.1 });
  private readonly titles = new Lane<Notice>({ max: 2, gap: 0.2, rush: 1.6 });
  private readonly notice: HTMLElement;
  private readonly noticeTone: DataCell;
  private readonly noticeText: TextCell;
  private readonly noticeSub: TextCell;
  private readonly title: HTMLElement;
  private readonly titleOn: Toggle;
  private readonly titleTone: DataCell;
  private readonly titleText: TextCell;
  private readonly titleSub: TextCell;
  private titleOut = 0;

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.notice = get('announce');
    this.noticeTone = new DataCell(this.notice, 'tone');
    this.noticeText = new TextCell(this.notice.querySelector('b')!);
    this.noticeSub = new TextCell(this.notice.querySelector('span')!);
    this.title = get('title');
    this.titleOn = new Toggle(this.title);
    this.titleTone = new DataCell(this.title, 'tone');
    this.titleText = new TextCell(get('titletext'));
    this.titleSub = new TextCell(get('titlesub'));
  }

  pushTitle(text: string, sub: string | undefined, tone: Notice['tone'], hold = 2): void {
    this.titles.push({ text, sub, tone, rank: 9 }, hold, 9);
  }

  update(snap: MatchSnapshot, dt: number): void {
    const still = snap.reduceMotion;
    for (const raw of snap.announcements) {
      const notice = noticeFor(raw);
      if (!notice) continue;
      if (notice.big) this.titles.push(notice, 2.2, notice.rank);
      else {
        // 同じ場所の知らせは新しい方だけ残す
        this.notices.drop((waiting) => waiting.text === notice.text);
        this.notices.push(notice, 2.2, notice.rank);
      }
    }
    // 帝王モードの題字は emperor-overlay、供物と段は上のお知らせが出す
    for (const m of snap.moments ?? []) {
      if (m.kind === 'round') this.titles.push({ text: `ラウンド ${m.title}`, tone: 'bad', rank: 8 }, 2.2, 8);
      else if (m.kind === 'special' || m.kind === 'rankup') this.titles.push({ text: m.title, sub: m.sub, tone: m.kind === 'special' ? 'bad' : 'gold', rank: 9 }, 2, 9);
    }

    // 供物の札は題字と同じ高さまで下がるので、選び終わるまで待つ
    const t = this.titles.step(dt, snap.rogue?.pick !== undefined);
    if (t === 'show') {
      const now = this.titles.current!;
      this.titleTone.set(now.tone);
      this.titleText.set(now.text);
      this.titleSub.set(now.sub ?? '');
      this.titleOn.set(true);
      this.titleOut = 0;
      for (const a of this.title.getAnimations()) a.cancel();
      showing(this.title, 'scale(1.12)', 180, still);
    } else if (t === 'hide') {
      hiding(this.title, 250);
      this.titleOut = 0.25;
    }
    if (this.titleOut > 0) {
      this.titleOut -= dt;
      if (this.titleOut <= 0) this.titleOn.set(false);
    }

    // 開始の題字は画面の4割を使う。お知らせまで重ねると読めないので、消えるまで待つ
    const n = this.notices.step(dt, this.titles.current?.tone.startsWith('open') === true);
    if (n === 'show') {
      const now = this.notices.current!;
      this.noticeTone.set(now.tone);
      this.noticeText.set(now.text);
      this.noticeSub.set(now.sub ?? '');
      for (const a of this.notice.getAnimations()) a.cancel();
      this.notice.animate([{ opacity: 0, transform: still ? 'none' : 'translateY(-40%)' }, { opacity: 1, transform: 'none' }], { duration: 140, easing: SHOW, fill: 'forwards' });
    } else if (n === 'hide') hiding(this.notice, 200);
  }

  clear(): void {
    this.notices.clear();
    this.titles.clear();
    this.titleOn.set(false);
    this.titleOut = 0;
    for (const el of [this.notice, this.title]) for (const a of el.getAnimations()) a.cancel();
  }
}

/** 下中央。操作の案内と無線の字幕 */
export const LOW_MARKUP = `
  <div class="h-radio" data-id="radio" hidden><b data-id="radiospeaker"></b><p data-id="radiotext"></p></div>
  <div class="h-prompt" data-id="zbuy" hidden><kbd data-id="promptkey"></kbd><span data-id="prompttext"></span><em data-id="promptcost"></em>
    <i class="h-bar-sm" data-id="sndprogress"><u data-id="sndprogressfill"></u></i></div>`;

/** 「楓AR  1200pt」のような案内を、名前と値段に分ける */
export function splitPrice(text: string): { text: string; price: number } {
  const m = /^(.*?)\s+(\d+)pt(.*)$/.exec(text);
  return m ? { text: (m[1]! + m[3]!).trim(), price: clampN(Number(m[2]), 0, 1e6) } : { text, price: 0 };
}
