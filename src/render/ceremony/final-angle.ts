// 決着の録画を外から見る時の、カメラの置き場所。撃った側と撃たれた側が両方見え、壁にめり込まない所を選ぶ。
import * as THREE from 'three';

/** from から dir(長さ1)へ、壁や床に当たるまでの距離。無ければ max */
export type Clearance = (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
export type FinalAngleKind = 'shoulder' | 'side' | 'reverse';
export interface FinalAngle {
  readonly kind: FinalAngleKind;
  readonly side: 1 | -1;
  /** 撃った側から撃たれた側への水平の向き */
  readonly along: THREE.Vector3;
  /** 体格の倍率。巨躯の後ろでは離れる */
  readonly size: number;
}

const MARGIN = 0.3;
const SUBJECT = 0.45; // 体の厚みの分は、体に当たる前に着いたと見なす

/** 撃った側の頭 a、撃たれた側の頭 b から、カメラの位置と見る点を出す */
export function placeFinalAngle(angle: FinalAngle, a: THREE.Vector3, b: THREE.Vector3, at: THREE.Vector3, look: THREE.Vector3): void {
  const { along: u, side, size } = angle;
  const rx = -u.z * side, rz = u.x * side; // 進む向きの右(side=1)か左
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  if (angle.kind === 'side') {
    const out = Math.max(4.4, d * 0.9 + 1.6) * Math.min(1.4, size);
    at.set((a.x + b.x) / 2 + rx * out - u.x * d * 0.12, Math.max(a.y, b.y) + 0.35, (a.z + b.z) / 2 + rz * out - u.z * d * 0.12);
    look.set((a.x + b.x) / 2, (a.y + b.y) / 2 - 0.55, (a.z + b.z) / 2);
    return;
  }
  const near = angle.kind === 'shoulder' ? a : b;
  const far = angle.kind === 'shoulder' ? b : a;
  const way = angle.kind === 'shoulder' ? -1 : 1;
  const tele = teleOf(d);
  const back = 2.35 * size * tele, out = 0.98 * size * (0.68 + tele * 0.32);
  at.set(near.x + u.x * way * back + rx * out, near.y + 0.16 * size, near.z + u.z * way * back + rz * out);
  // 手前の背中を端へ寄せ、奥の相手を中央の少し横に置く
  const lean = Math.min(2.4, d * 0.09);
  look.set(far.x - rx * lean, far.y - 0.45, far.z - rz * lean);
}

const _at = new THREE.Vector3();
const _look = new THREE.Vector3();
const _dir = new THREE.Vector3();

/** p から q までが空いているか。slack は q の手前で当たってもよい長さ */
export function seesPoint(p: THREE.Vector3, q: THREE.Vector3, slack: number, clear: Clearance): boolean {
  const d = p.distanceTo(q);
  if (d < 1e-3) return true;
  return clear(p, _dir.subVectors(q, p).divideScalar(d), d) >= d - slack;
}

/** 決着の瞬間の2人の頭の位置から選ぶ。start は録画の始まりの撃った側の位置 */
export function pickFinalAngle(a: THREE.Vector3, b: THREE.Vector3, start: THREE.Vector3, size: number, clear: Clearance): FinalAngle {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  const along = d > 0.05 ? new THREE.Vector3((b.x - a.x) / d, 0, (b.z - a.z) / d) : new THREE.Vector3(0, 0, 1);
  const base: Record<FinalAngleKind, number> = {
    shoulder: 1,
    // 近い撃ち合いは横から、2人の間が空きすぎると点になるので使わない
    side: d > 3 && d < 11 ? 1.1 : d < 18 ? 0.55 : -1,
    reverse: d < 30 ? 0.7 : 0.3,
  };
  let best: FinalAngle | null = null;
  let bestScore = -Infinity;
  for (const kind of ['shoulder', 'side', 'reverse'] as const) {
    for (const side of [1, -1] as const) {
      const angle: FinalAngle = { kind, side, along, size };
      placeFinalAngle(angle, a, b, _at, _look);
      const anchor = kind === 'reverse' ? b : a;
      let score = base[kind];
      const gap = _at.distanceTo(anchor);
      const free = clear(anchor, _dir.subVectors(_at, anchor).divideScalar(Math.max(1e-3, gap)), gap + MARGIN);
      // 壁に押されて寄った分だけ下げる。半分より寄るなら使わない
      score -= free >= gap + MARGIN ? 0 : free < gap * 0.55 ? 3 : 1.2 * (1 - free / gap);
      if (!seesPoint(_at, b, SUBJECT, clear)) score -= 1.6;
      if (!seesPoint(_at, a, SUBJECT, clear)) score -= 1.2;
      if (kind !== 'shoulder' && !seesPoint(_at, start, SUBJECT, clear)) score -= 0.25;
      if (score > bestScore) { bestScore = score; best = angle; }
    }
  }
  return best!;
}

/** anchor から at までの途中に壁があれば、その手前まで引き寄せる */
export function pullIn(anchor: THREE.Vector3, at: THREE.Vector3, clear: Clearance): void {
  const d = at.distanceTo(anchor);
  if (d < 1e-3) return;
  const free = clear(anchor, _dir.subVectors(at, anchor).divideScalar(d), d + MARGIN) - MARGIN;
  if (free < d) at.copy(anchor).addScaledVector(_dir, Math.max(0.35, free));
}

/** 遠い撃ち合いほど下がって望遠で撮る倍率。手前の大きさを保ったまま、奥の相手が大きくなる */
const teleOf = (d: number): number => 1 + Math.min(1, Math.max(0, d - 14) / 30) * 1.6;

/** 画角の倍率。near は手前の体までの実際の距離で、壁で下がれなかった分だけ広く撮る */
export function finalLens(kind: FinalAngleKind, near: number, size: number): number {
  return kind === 'side' ? 1 : Math.min(1, Math.max(0.34, (2.1 * size) / Math.max(0.1, near)));
}

/** 縦長の画面では左右が切れるので、その分だけ縦の画角を広げる(度) */
export function widenFov(fov: number, aspect: number, needed: number): number {
  if (aspect >= needed) return fov;
  return Math.min(80, (Math.atan((Math.tan((fov * Math.PI) / 360) * needed) / Math.max(0.4, aspect)) * 360) / Math.PI);
}
