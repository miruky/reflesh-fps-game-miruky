import * as THREE from 'three';
import type { BotKind } from './bot';
import type { ObjectiveKind } from './campaign';

// ミッション進行の座標と条件の判定(純関数)。状態は story-engine.ts が持つ

const TURRET_CLEARANCE_M = 1.5;
const BLINK_MIN_GAP_M = 3;
const BLINK_EDGE_M = 2;

// 知覚を通さずプレイヤーを追い続ける敵。潜入中の燼骸は、見つかるまで追わない
export function chasesWithoutSight(kind: BotKind, objective: ObjectiveKind | undefined): boolean {
  return kind === 'giant' || (kind === 'zombie' && objective !== 'infiltrate');
}

// 回収物の置き場。出現点を奇数番→偶数番の順に使い、足りなければ中央寄りへずらして重ねない
export function collectSpots(spawns: readonly THREE.Vector3[], count: number): THREE.Vector3[] {
  const order = [...spawns.filter((_, i) => i % 2 === 1), ...spawns.filter((_, i) => i % 2 === 0)];
  return Array.from({ length: count }, (_, i) => {
    const base = order[i % order.length] ?? new THREE.Vector3();
    const shift = Math.floor(i / Math.max(1, order.length)) * 3;
    return new THREE.Vector3(base.x - Math.sign(base.x || 1) * shift, base.y, base.z);
  });
}

// 波の敵の出現点。点が一巡したら輪状にずらし、砲台のそばと障害物の中は飛ばす
export function waveSpawnPoint(
  spawns: readonly THREE.Vector3[],
  turrets: readonly THREE.Vector3[],
  cursor: number,
  halfSize: number,
  hasRoom: (point: THREE.Vector3) => boolean,
): { point: THREE.Vector3; next: number } {
  const clear = (p: THREE.Vector3): boolean =>
    turrets.every((t) => Math.hypot(t.x - p.x, t.z - p.z) >= TURRET_CLEARANCE_M);
  for (let c = cursor; c < cursor + spawns.length * 3; c += 1) {
    const base = spawns[c % spawns.length]!;
    const wrap = Math.floor(c / spawns.length);
    // ステージ外へ出さない
    const point =
      wrap > 0
        ? new THREE.Vector3(
            THREE.MathUtils.clamp(base.x + Math.cos(c * 1.7) * 2.5 * wrap, -halfSize, halfSize),
            base.y,
            THREE.MathUtils.clamp(base.z + Math.sin(c * 1.7) * 2.5 * wrap, -halfSize, halfSize),
          )
        : base.clone();
    if (clear(point) && hasRoom(point)) return { point, next: c + 1 };
  }
  // 空きが見つからなければ、ずらさない出現点に重ねて出す
  const free = spawns.filter(clear);
  return { point: (free[cursor % Math.max(1, free.length)] ?? new THREE.Vector3()).clone(), next: cursor + 1 };
}

// ボスの転移先の候補(プレイヤーの右→左→後ろ)。ステージ内へ収め、重なるほど寄る候補は捨てる
export function blinkCandidates(
  px: number,
  pz: number,
  yaw: number,
  offset: number,
  stageSize: number,
): Array<{ x: number; z: number }> {
  const limit = stageSize / 2 - BLINK_EDGE_M;
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  return [
    [rx, rz],
    [-rx, -rz],
    [Math.sin(yaw), Math.cos(yaw)],
  ]
    .map(([dx, dz]) => ({
      x: THREE.MathUtils.clamp(px + dx! * offset, -limit, limit),
      z: THREE.MathUtils.clamp(pz + dz! * offset, -limit, limit),
    }))
    .filter((c) => Math.hypot(c.x - px, c.z - pz) >= BLINK_MIN_GAP_M);
}
