// 照準、命中の印、被弾の方向、照準の下の輪(リロード、投げ物、溜め)。
import type { MatchSnapshot } from '../../game/match-types';
import { RETICLE_COLORS } from '../../core/settings';
import { crosshairAdsFade } from '../../ui/hud-model';
import { DataCell, RingCell, TextCell, Toggle } from './cells';
import { glyph } from './icons';

/** 「アクセント」は画面の強調色ではなく、どの面でも読める骨白にする */
export const reticleColor = (id: string): string =>
  id === 'accent' ? '#edeae3' : (RETICLE_COLORS.find((c) => c.id === id)?.value ?? '#edeae3');

export const RETICLE_MARKUP = `
  <div class="h-cross" data-id="crosshair" aria-hidden="true">
    <i class="h-bar h-bar--t" data-id="cht"></i><i class="h-bar h-bar--b" data-id="chb"></i>
    <i class="h-bar h-bar--l" data-id="chl"></i><i class="h-bar h-bar--r" data-id="chr"></i>
    <i class="h-shape"></i>
  </div>
  <div class="h-hits" data-id="hitmarker" aria-hidden="true">
    ${['hit', 'head', 'kill', 'headkill'].map((k) => `<div class="h-hit h-hit--${k}"><i></i><i></i><i></i><i></i>${k === 'headkill' ? '<b></b>' : ''}</div>`).join('')}
  </div>
  <svg class="h-incoming" data-id="incoming" viewBox="-200 -200 400 400" aria-hidden="true">
    ${Array.from({ length: 6 }, () => '<g class="h-arc" opacity="0"><path d="M-85 -159A180 180 0 0 1 85 -159A1205 1205 0 0 0 -85 -159Z"/><path d="M0 -192 9 -180H-9Z"/></g>').join('')}
  </svg>
  <div class="h-fragwarn" data-id="fragwarn" aria-hidden="true">
    <svg viewBox="-30 -30 60 60"><circle class="h-fragwarn-bed" r="22"/><circle class="h-fragwarn-run" data-id="fragfuse" r="22" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" transform="rotate(-90)"/><path data-id="fragarrow" d="M0 -31 7 -23H-7Z"/></svg>
    ${glyph('frag')}
  </div>
  <svg class="h-ring" data-id="reload" viewBox="-20 -20 40 40" aria-hidden="true">
    <circle class="h-ring-bed" r="16" pathLength="100"/><circle class="h-ring-run" data-id="reloadfill" r="16" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
  </svg>
  <svg class="h-charge" data-id="chargegauge" viewBox="-50 -50 100 100" aria-hidden="true">
    <path class="h-ring-bed" d="M-31.800 31.800A45 45 0 0 0 31.800 31.800" pathLength="100"/>
    <path class="h-ring-run" data-id="chargefill" d="M-31.800 31.800A45 45 0 0 0 31.800 31.800" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100"/>
  </svg>`;

export type HitKind = 'hit' | 'head' | 'kill' | 'headkill';
/** 保持と消えの長さ(ms) */
const HIT_TIMES: Readonly<Record<HitKind, readonly [number, number]>> = {
  hit: [70, 110],
  head: [90, 140],
  kill: [190, 210],
  headkill: [190, 210],
};

/** 1コマに起きた命中から、いちばん強い1つを選ぶ */
export function strongestHit(hits: MatchSnapshot['hits'], headKill: boolean): { kind: HitKind; weak: boolean } | null {
  if (hits.length === 0) return null;
  if (hits.includes('kill') || hits.includes('snipe')) return { kind: headKill ? 'headkill' : 'kill', weak: false };
  if (hits.includes('head')) return { kind: 'head', weak: false };
  return { kind: 'hit', weak: !hits.includes('hit') };
}

/** 被弾の弧。撃たれた向きを世界の角度で覚え、振り向くと弧も回る */
export class IncomingArcs {
  private static readonly LIFE = 1;
  private static readonly FADE = 0.4;
  /** これより近い向きは同じ相手とみなして延ばす */
  private static readonly MERGE = 0.38;
  private readonly arcs: { el: Element; world: number; age: number; deg: number; alpha: number }[];

  constructor(layer: Element) {
    this.arcs = [...layer.querySelectorAll('.h-arc')].map((el) => ({ el, world: 0, age: Infinity, deg: NaN, alpha: 0 }));
  }

  add(angle: number, yaw: number): void {
    const world = angle - yaw;
    let slot = this.arcs[0]!;
    for (const arc of this.arcs) {
      if (arc.age < IncomingArcs.LIFE && Math.abs(wrap(arc.world - world)) < IncomingArcs.MERGE) {
        arc.world = world;
        arc.age = 0;
        return;
      }
      if (arc.age > slot.age) slot = arc;
    }
    slot.world = world;
    slot.age = 0;
  }

  step(dt: number, yaw: number): void {
    for (const arc of this.arcs) {
      if (arc.age === Infinity) continue;
      arc.age += dt;
      const left = IncomingArcs.LIFE - arc.age;
      const alpha = Math.round(Math.min(1, Math.max(0, left / IncomingArcs.FADE)) * 20) / 20;
      if (alpha !== arc.alpha) {
        arc.alpha = alpha;
        arc.el.setAttribute('opacity', String(alpha));
      }
      if (alpha === 0) {
        arc.age = Infinity;
        continue;
      }
      const deg = Math.round(((wrap(arc.world + yaw) * 180) / Math.PI) * 2) / 2;
      if (deg === arc.deg) continue;
      arc.deg = deg;
      arc.el.setAttribute('transform', `rotate(${deg})`);
    }
  }

  clear(): void {
    for (const arc of this.arcs) {
      if (arc.age === Infinity) continue;
      arc.age = Infinity;
      arc.alpha = 0;
      arc.el.setAttribute('opacity', '0');
    }
  }
}

/** 近くに落ちた敵の手榴弾。照準の周りに向きと残り時間を出す */
class FragWarning {
  /** 照準からの距離(u)。下に来た時、リロードの字と得点の間に収まる */
  private static readonly REACH = 104;
  private static readonly FUSE_S = 3;
  private readonly on: Toggle;
  private readonly near: Toggle;
  private readonly fuse: RingCell;
  private readonly arrow: Element;
  private last = '';

  constructor(private readonly el: HTMLElement) {
    this.on = new Toggle(el, 'on');
    this.near = new Toggle(el, 'is-near');
    this.fuse = new RingCell(el.querySelector<SVGElement>('[data-id="fragfuse"]')!);
    this.arrow = el.querySelector('[data-id="fragarrow"]')!;
  }

  update(warn: MatchSnapshot['fragWarn'], u: number): void {
    this.on.set(warn !== undefined);
    if (!warn) return;
    // 走れば抜けられる距離か、もう間に合わないか
    this.near.set(warn.fuseS < 0.8 || warn.dist < 3);
    this.fuse.set(Math.min(1, warn.fuseS / FragWarning.FUSE_S));
    const deg = Math.round((warn.angle * 180) / Math.PI);
    const a = (deg * Math.PI) / 180;
    const reach = FragWarning.REACH * u;
    const at = `translate(${Math.round(Math.sin(a) * reach)}px,${Math.round(-Math.cos(a) * reach)}px)`;
    if (at === this.last) return;
    this.last = at;
    this.el.style.transform = at;
    this.arrow.setAttribute('transform', `rotate(${deg})`);
  }

  clear(): void {
    this.on.set(false);
  }
}

const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export class Reticle {
  private readonly cross: HTMLElement;
  private readonly bars: HTMLElement[];
  private readonly shape: DataCell;
  private readonly hits: Record<HitKind, HTMLElement>;
  private readonly incoming: IncomingArcs;
  private readonly frag: FragWarning;
  private readonly ring: Toggle;
  private readonly ringTone: DataCell;
  private readonly ringRun: RingCell;
  private readonly charge: Toggle;
  private readonly chargeTone: DataCell;
  private readonly chargeRun: RingCell;
  private readonly engaged: Toggle;
  private lastColor = '';
  private lastGap = NaN;
  private lastAlpha = NaN;
  private readonly live: (Animation | undefined)[] = [];

  constructor(root: HTMLElement, private readonly hint: TextCell, private readonly hintTone: DataCell) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.cross = get('crosshair');
    this.bars = ['cht', 'chb', 'chl', 'chr'].map(get);
    this.shape = new DataCell(this.cross, 'reticle');
    this.engaged = new Toggle(this.cross, 'on-enemy');
    const layer = get('hitmarker');
    const hit = (k: HitKind): HTMLElement => layer.querySelector<HTMLElement>(`.h-hit--${k}`)!;
    this.hits = { hit: hit('hit'), head: hit('head'), kill: hit('kill'), headkill: hit('headkill') };
    this.incoming = new IncomingArcs(get('incoming'));
    this.frag = new FragWarning(get('fragwarn'));
    this.ring = new Toggle(get('reload'), 'on');
    this.ringTone = new DataCell(get('reload'), 'tone');
    this.ringRun = new RingCell(get('reloadfill') as unknown as SVGElement);
    this.charge = new Toggle(get('chargegauge'), 'on');
    this.chargeTone = new DataCell(get('chargegauge'), 'tone');
    this.chargeRun = new RingCell(get('chargefill') as unknown as SVGElement);
  }

  update(snap: MatchSnapshot, dt: number, height: number, u: number, headKill: boolean): void {
    this.updateCross(snap, height, u);
    const hit = strongestHit(snap.hits, headKill);
    if (hit) this.flashHit(hit.kind, hit.weak, snap.reduceMotion);
    for (const angle of snap.incoming) this.incoming.add(angle, snap.yaw);
    // 倒れた後は視点が自分の向きから離れるので、弧の向きが嘘になる
    if (snap.alive) this.incoming.step(dt, snap.yaw);
    else this.incoming.clear();
    this.frag.update(snap.alive ? snap.fragWarn : undefined, u);
    this.updateRing(snap);
  }

  private updateCross(snap: MatchSnapshot, height: number, u: number): void {
    this.shape.set(snap.reticleStyle);
    if (snap.reticleColor !== this.lastColor) {
      this.lastColor = snap.reticleColor;
      this.cross.style.setProperty('--reticle', reticleColor(snap.reticleColor));
    }
    // 覗き込み中はスコープの側の印に任せる。RC-XD の操縦中は撃てない
    const scoped = (snap.scopedWeapon || snap.adsOpticActive) && snap.adsProgress > 0.5;
    const fade = crosshairAdsFade(snap.adsProgress, snap.adsKeepsCrosshair === true);
    const alpha = snap.alive && !snap.streakRcxdActive && !scoped ? Math.round(fade.barOpacity * 20) / 20 : 0;
    if (alpha !== this.lastAlpha) {
      this.lastAlpha = alpha;
      this.cross.style.opacity = String(alpha);
    }
    if (alpha === 0) return;
    this.engaged.set(snap.aimAssistEngaged);
    // 広がりは実際の弾の散りと同じ角度で見せる
    const spread = (Math.tan(snap.spreadRad) / Math.tan((snap.fov * Math.PI) / 360)) * (height / 2);
    const gap = Math.round(Math.max(5 * u, 3 * u + spread) * 2) / 2;
    if (gap === this.lastGap) return;
    this.lastGap = gap;
    this.bars[0]!.style.transform = `translateY(${-gap}px)`;
    this.bars[1]!.style.transform = `translateY(${gap}px)`;
    this.bars[2]!.style.transform = `translateX(${-gap}px)`;
    this.bars[3]!.style.transform = `translateX(${gap}px)`;
  }

  private flashHit(kind: HitKind, weak: boolean, reduceMotion: boolean): void {
    const [hold, fade] = HIT_TIMES[kind];
    const total = hold + fade;
    const top = weak ? 0.55 : 1;
    const killed = kind === 'kill' || kind === 'headkill';
    const from = reduceMotion ? 1 : killed ? 1.6 : 1.25;
    const settle = Math.min(hold, killed ? 90 : 50) / total;
    // 倒した印は、次の敵へ当てた印で消さない。重ねて両方見せる
    const lane = killed ? 1 : 0;
    this.live[lane]?.cancel();
    this.live[lane] = this.hits[kind].animate(
      [
        { opacity: top, transform: `scale(${from})`, offset: 0, easing: 'cubic-bezier(.2,.9,.3,1)' },
        { opacity: top, transform: 'scale(1)', offset: settle },
        { opacity: top, transform: 'scale(1)', offset: hold / total, easing: 'ease-in' },
        { opacity: 0, transform: `scale(${killed && !reduceMotion ? 1.18 : 1})`, offset: 1 },
      ],
      { duration: total },
    );
  }

  /** 照準の下は1つだけ。投げ物 > リロード > 弾の残りの促し */
  private updateRing(snap: MatchSnapshot): void {
    const acting = snap.alive && !snap.streakRcxdActive;
    const cooking = acting && snap.cookRatio > 0;
    const reloading = acting && !cooking && snap.reloading;
    if (this.ring.set(cooking || reloading)) this.ringTone.set(cooking ? 'cook' : '');
    if (cooking) this.ringRun.set(snap.cookRatio);
    else if (reloading) this.ringRun.set(snap.reloadRatio);

    let text = '';
    let tone = '';
    if (acting && !cooking && !reloading && snap.magSize > 0 && snap.adsProgress < 0.9) {
      if (snap.ammo === 0) {
        text = snap.reserve > 0 ? 'リロード' : '弾切れ';
        tone = 'bad';
      } else if (snap.ammo <= snap.magSize * 0.25 && snap.reserve > 0) {
        text = 'リロード';
      }
    }
    this.hint.set(text);
    this.hintTone.set(tone);

    const spin = snap.minigunSpin01;
    const charge = snap.chargeRatio ?? spin;
    const charging = acting && charge !== undefined && charge > 0;
    this.charge.set(charging);
    if (charging) {
      this.chargeRun.set(charge);
      this.chargeTone.set(charge >= 1 ? 'full' : '');
    }
  }

  clear(): void {
    this.incoming.clear();
    this.frag.clear();
    for (const a of this.live) a?.cancel();
    this.ring.set(false);
    this.charge.set(false);
    this.hint.set('');
    this.lastGap = NaN;
  }
}
