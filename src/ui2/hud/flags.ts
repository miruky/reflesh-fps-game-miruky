// 世界の中に立つ目標の旗。画面の外にある時は縁へ寄せて向きを示す。
import * as THREE from 'three';
import type { MatchSnapshot, Waypoint } from '../../game/match-types';
import { BarCell, DataCell, NumCell, TextCell, Toggle } from './cells';
import { glyph, type GlyphName } from './icons';

export type Project = (world: THREE.Vector3) => { x: number; y: number; behind: boolean };

const ICONS: Partial<Record<Waypoint['icon'], GlyphName>> = { bomb: 'bomb', item: 'item', exit: 'flag', guard: 'guard', target: 'aim' };
const MAX_FLAGS = 6;

export const FLAGS_MARKUP = `<div class="h-flags" data-id="flags" aria-hidden="true">${Array.from(
  { length: MAX_FLAGS },
  () => '<div class="h-flag" hidden><div class="h-flag-box"><i class="h-flag-fill"></i><b></b><span></span></div><em></em><u></u></div>',
).join('')}</div>`;

/** 画面の外にある点を、中心から見た向きを保って縁へ寄せる */
export function edgePoint(
  dx: number,
  dy: number,
  behind: boolean,
  limX: number,
  limY: number,
): { x: number; y: number; off: boolean } {
  // 背中側の点は左右も上下も裏返って写る
  const x = behind ? -dx : dx;
  const y = behind ? Math.abs(dy) + limY : dy;
  const k = Math.max(Math.abs(x) / limX, Math.abs(y) / limY);
  return behind || k > 1 ? { x: x / k, y: y / k, off: true } : { x, y, off: false };
}

interface Flag {
  readonly root: HTMLElement;
  readonly shown: Toggle;
  readonly tone: DataCell;
  readonly letter: TextCell;
  readonly art: HTMLElement;
  readonly artKind: DataCell;
  readonly fill: BarCell;
  readonly dist: NumCell;
  readonly arrow: HTMLElement;
  readonly off: Toggle;
  /** 矢が下を向く時は、距離を箱の上へ逃がす */
  readonly below: Toggle;
  x: number;
  y: number;
  alpha: number;
  turn: number;
  icon: string;
}

export class Flags {
  private readonly flags: Flag[];
  private readonly at = new THREE.Vector3();

  constructor(layer: HTMLElement) {
    this.flags = [...layer.querySelectorAll<HTMLElement>('.h-flag')].map((root) => ({
      root,
      shown: new Toggle(root),
      tone: new DataCell(root, 'tone'),
      letter: new TextCell(root.querySelector('b')!),
      art: root.querySelector('span')!,
      artKind: new DataCell(root, 'icon'),
      fill: new BarCell(root.querySelector('.h-flag-fill')!, 60),
      dist: new NumCell(root.querySelector('em')!, (m) => `${m}m`),
      arrow: root.querySelector('u')!,
      off: new Toggle(root, 'is-off'),
      below: new Toggle(root, 'is-below'),
      x: NaN,
      y: NaN,
      alpha: NaN,
      turn: NaN,
      icon: '',
    }));
  }

  update(points: readonly Waypoint[], snap: MatchSnapshot, w: number, h: number, u: number, side: number, project: Project): void {
    for (let i = 0; i < this.flags.length; i += 1) {
      const flag = this.flags[i]!;
      const point = snap.alive && !snap.streakRcxdActive ? points[i] : undefined;
      if (!point) {
        flag.shown.set(false);
        continue;
      }
      const meters = Math.round(Math.hypot(point.x - snap.playerX, point.z - snap.playerZ));
      // 輪の中に立っている間は、上の表示だけで分かる
      if (point.icon === 'zone' && meters < 4) {
        flag.shown.set(false);
        continue;
      }
      flag.shown.set(true);
      flag.tone.set(point.tone);
      flag.dist.set(meters);
      flag.fill.set(point.progress);
      if (point.icon !== flag.icon) {
        flag.icon = point.icon;
        const name = ICONS[point.icon];
        flag.art.innerHTML = name ? glyph(name) : '';
        flag.artKind.set(name ? 'art' : '');
      }
      flag.letter.set(ICONS[point.icon] ? '' : point.label);

      const p = project(this.at.set(point.x, point.y, point.z));
      const edge = edgePoint(p.x - w / 2, p.y - h / 2, p.behind, w / 2 - side - 30 * u, h / 2 - 190 * u);
      // 左右の下の隅は体力と弾の場所なので、縁の旗はその上で止める
      if (edge.off && Math.abs(edge.x) > w / 2 - side - 420 * u) edge.y = Math.min(edge.y, 170 * u);
      const x = Math.round(w / 2 + edge.x);
      const y = Math.round(h / 2 + edge.y);
      if (x !== flag.x || y !== flag.y) {
        flag.x = x;
        flag.y = y;
        flag.root.style.transform = `translate(${x}px,${y}px)`;
      }
      flag.off.set(edge.off);
      if (edge.off) {
        const turn = Math.round((Math.atan2(edge.x, -edge.y) * 180) / Math.PI / 5) * 5;
        if (turn !== flag.turn) {
          flag.turn = turn;
          flag.arrow.style.transform = `rotate(${turn}deg)`;
        }
      }
      flag.below.set(edge.off && Math.abs(flag.turn) > 115);
      // 照準に重なる時と覗いている時は、敵が見えるように薄くする
      const near = Math.hypot(edge.x, edge.y) < 120 * u;
      const alpha = snap.adsProgress > 0.5 ? 0.25 : near ? 0.35 : 1;
      if (alpha !== flag.alpha) {
        flag.alpha = alpha;
        flag.root.style.opacity = String(alpha);
      }
    }
  }
}
