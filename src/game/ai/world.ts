import type { PathStyle } from '../nav';
import type { Mind } from './mind';
import type { Squad } from './squad';
import type { TacticalMap } from './tactical-map';

/** 自機のうち、ボットが知ってよい外から見える情報 */
export interface PlayerView {
  alive: boolean;
  /** 目の位置 */
  x: number;
  y: number;
  z: number;
  feetY: number;
  vx: number;
  vz: number;
  /** 視線の向き(水平) */
  fx: number;
  fz: number;
  /** 出現してからの秒 */
  aliveS: number;
}

export interface LiveGrenade {
  x: number;
  y: number;
  z: number;
  fuseS: number;
  radius: number;
}

/** 目的(拠点、爆弾、タグ、付き添い)。kind が none なら自由に動く */
export interface Goal {
  kind: 'none' | 'zone' | 'pickup' | 'site' | 'follow' | 'route';
  x: number;
  z: number;
  /** この半径の中にいればよい */
  r: number;
}

/** 道を頼む側。探索は何ティックかに分かれることがあり、終わると path に道が書かれて arrive が呼ばれる */
export interface Walker {
  readonly path: Float32Array;
  arrive(points: number): void;
}

/** 頭脳から見た世界。試合(director)が実装し、単体の試験では null にする */
export interface AiWorld {
  readonly now: number;
  readonly map: TacticalMap;
  readonly player: PlayerView;
  readonly grenades: readonly LiveGrenade[];
  readonly style: PathStyle;
  /** 優勢なら正、劣勢なら負(-1..1) */
  lead(team: number): number;
  /** a から b が見えるか(煙も含む) */
  sight(ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean;
  squad(team: number): Squad;
  /** 今、道を頼んでよいか。よければ style を書いてから findPath を呼ぶ */
  takePath(): boolean;
  findPath(who: Walker, x: number, z: number, gx: number, gz: number): void;
  /** 跳んでよいか(同時に空中にいる人数の上限) */
  mayJump(): boolean;
  noteJump(): void;
  /** 自機を狙って撃つ枠を取れるか */
  mayShootPlayer(uid: number): boolean;
  /** 撃つ線の上に味方がいるか */
  friendInLine(m: Mind, dx: number, dz: number, dist: number): boolean;
  /** 近くの仲間を避ける向きを m.avoid に書く */
  crowd(m: Mind): void;
  /** 隠れ場所の取り合いを防ぐ。取れたら true */
  claimCover(index: number, uid: number): boolean;
  coverFree(index: number, uid: number): boolean;
  /** 目的の無い時に向かう所 */
  roam(m: Mind, out: Goal): void;
  /** そこへ投げて届き、味方を巻き込まないか */
  mayThrow(m: Mind, x: number, y: number, z: number): boolean;
  requestThrow(m: Mind, x: number, y: number, z: number): boolean;
}
