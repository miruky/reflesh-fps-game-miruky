// 試合の始まりの見た目。操作、撃てる時期、勝敗には関わらない。
import * as THREE from 'three';

/** 同じ湧き場所から出る仲間の並び。プレイヤーから見た右と前(m)。銃のある右手前は空けておく */
const SQUAD: readonly (readonly [right: number, ahead: number])[] = [[-2.4, 2.7], [3.7, 3.8], [-5.4, 2.1], [1.1, 7.6], [-4.2, 6.4]];

/** slot 番目の仲間が立つ所。yaw はプレイヤーの向き */
export function squadSpot(slot: number, spawn: THREE.Vector3, yaw: number): THREE.Vector3 | null {
  const at = SQUAD[slot];
  if (!at) return null;
  const s = Math.sin(yaw), c = Math.cos(yaw);
  return new THREE.Vector3(spawn.x + c * at[0] - s * at[1], spawn.y, spawn.z - s * at[0] - c * at[1]);
}

/** from から dir へ、何も無い距離(最大 max) */
export type OpenWay = (from: THREE.Vector3, dir: THREE.Vector3, max: number) => number;

/**
 * 並んだ仲間が走っていく先。プレイヤーの前へ、横の開きは保ったまま。
 * 壁の手前で止める。壁の向こうを目指すと、回り道をしてプレイヤーの目の前を横切る。
 */
export function runOutTo(from: THREE.Vector3, player: THREE.Vector3, yaw: number, open: OpenWay): THREE.Vector3 {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const side = (from.x - player.x) * -fz + (from.z - player.z) * fx;
  const way = new THREE.Vector3(player.x + fx * 24 - fz * side * 1.25 - from.x, 0, player.z + fz * 24 + fx * side * 1.25 - from.z);
  const full = way.length();
  way.divideScalar(full);
  let free = full;
  for (const off of [-0.4, 0.4]) {
    const eye = new THREE.Vector3(from.x - way.z * off, player.y - 0.35, from.z + way.x * off);
    free = Math.min(free, open(eye, way, full + 2) - 2);
  }
  return new THREE.Vector3(from.x, from.y, from.z).addScaledVector(way, Math.max(0, free));
}

export interface Comrade { readonly uid: number; readonly alive: boolean; readonly position: THREE.Vector3 }

/** 手で合図を送る仲間。プレイヤーの正面側で、いちばん近くに見えている者 */
export function pickSignaller<T extends Comrade>(eye: THREE.Vector3, yaw: number, mates: readonly T[]): T | null {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  let best: T | null = null;
  let bestScore = Infinity;
  for (const mate of mates) {
    if (!mate.alive) continue;
    const dx = mate.position.x - eye.x, dz = mate.position.z - eye.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.5 || d > 16) continue;
    const ahead = (dx * fx + dz * fz) / d;
    if (ahead < 0.72) continue;
    // 画面の右は手元の銃で隠れるので、左にいる者を先に選ぶ
    const right = (dx * -fz + dz * fx) / d;
    const score = d + Math.max(0, right) * 8;
    if (score < bestScore) { bestScore = score; best = mate; }
  }
  return best;
}
