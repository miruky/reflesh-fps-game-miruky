import * as THREE from 'three';
import type { BoxSpec } from './stage';

const SAMPLE = 0.5;
const STEP_HEIGHT = 0.45; // BOTが歩いて上がれる段差
const BODY_HEIGHT = 1.9;
const BODY_RADIUS = 0.35;
const SEARCH_STEP = 2;
const SEARCH_RADIUS = 20;
const ENOUGH = 0.6; // これだけ歩ければ動かさない
const ROOMY = 0.9; // 動かすときの移動先の目安

const contains = (box: BoxSpec, x: number, z: number, margin = 0): boolean =>
  Math.abs(x - box.x) < box.w / 2 + margin && Math.abs(z - box.z) < box.d / 2 + margin;

// 歩いて上がれる床の上面
function floorAt(solids: readonly BoxSpec[], x: number, z: number): number {
  let floor = 0;
  for (const box of solids) {
    const top = box.y + box.h / 2;
    if (top > floor && top <= STEP_HEIGHT && contains(box, x, z)) floor = top;
  }
  return floor;
}

/** 円内のうち、地面を歩いて立てる地点の割合。 */
export function walkableRatio(x: number, z: number, boxes: readonly BoxSpec[], radius: number): number {
  const solids = boxes.filter((box) =>
    !box.ghost && !box.legacyHorizon && contains(box, x, z, radius + BODY_RADIUS));
  let total = 0;
  let walkable = 0;
  for (let dx = -radius; dx <= radius; dx += SAMPLE) {
    for (let dz = -radius; dz <= radius; dz += SAMPLE) {
      if (Math.hypot(dx, dz) >= radius) continue;
      total += 1;
      const floor = floorAt(solids, x + dx, z + dz);
      const blocked = solids.some((box) =>
        box.y + box.h / 2 > floor + STEP_HEIGHT
        && box.y - box.h / 2 < floor + BODY_HEIGHT
        && contains(box, x + dx, z + dz, BODY_RADIUS));
      if (!blocked) walkable += 1;
    }
  }
  return total === 0 ? 0 : walkable / total;
}

/**
 * 拠点の中心を決める。建物や台で円の大半が歩けないときは、近くの空き地へずらす。
 * y はリングが床に埋まらない高さ。balance を渡すと、その向きへのずれを後回しにする
 * (両陣営の拠点からの距離を偏らせないため)。
 */
export function resolveZoneCenter(
  x: number,
  z: number,
  boxes: readonly BoxSpec[],
  radius: number,
  balance?: readonly [number, number],
): THREE.Vector3 {
  let center: readonly [number, number] = [x, z];
  if (walkableRatio(x, z, boxes, radius) < ENOUGH) {
    const length = balance ? Math.hypot(balance[0], balance[1]) : 0;
    const cost = ([dx, dz]: readonly [number, number]): number =>
      Math.hypot(dx, dz) + (length > 0 ? Math.abs(dx * balance![0] + dz * balance![1]) / length : 0);
    const offsets: Array<[number, number]> = [];
    for (let dx = -SEARCH_RADIUS; dx <= SEARCH_RADIUS; dx += SEARCH_STEP) {
      for (let dz = -SEARCH_RADIUS; dz <= SEARCH_RADIUS; dz += SEARCH_STEP) offsets.push([dx, dz]);
    }
    offsets.sort((a, b) => cost(a) - cost(b));
    for (const needed of [ROOMY, ENOUGH]) {
      const found = offsets.find(([dx, dz]) => walkableRatio(x + dx, z + dz, boxes, radius) >= needed);
      if (!found) continue;
      center = [x + found[0], z + found[1]];
      break;
    }
  }
  const [cx, cz] = center;
  const solids = boxes.filter((box) => !box.ghost && !box.legacyHorizon && contains(box, cx, cz, radius));
  // リングの内周と中心の下で、いちばん高い床に合わせる
  let y = floorAt(solids, cx, cz);
  for (let i = 0; i < 16; i += 1) {
    const angle = (i / 16) * Math.PI * 2;
    y = Math.max(y, floorAt(solids, cx + Math.cos(angle) * (radius - 0.2), cz + Math.sin(angle) * (radius - 0.2)));
  }
  return new THREE.Vector3(cx, y, cz);
}
