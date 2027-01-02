// 物を「置く/移る」前の地形チェック(ブリンク先・補給箱の投下点・番人の設置点)。
// solid は地形(world/boundary)だけを通す述語を呼び出し元が渡す。
import RAPIER from '../sim';
import * as THREE from 'three';
import { hitToi, PLAYER_FEET_OFFSET } from './match-contracts';
import { CAPSULE_HALF, CAPSULE_RADIUS } from './player';

type Solid = (collider: RAPIER.Collider) => boolean;
type Point = { x: number; y: number; z: number };

const DOWN: Point = { x: 0, y: -1, z: 0 };

function rayToi(world: RAPIER.World, origin: Point, dir: Point, max: number, solid: Solid): number | null {
  const hit = world.castRay(
    new RAPIER.Ray(origin, dir),
    max,
    true,
    undefined,
    undefined,
    undefined,
    undefined,
    solid,
  );
  return hit ? hitToi(hit) : null;
}

function capsuleOverlaps(
  world: RAPIER.World,
  center: Point,
  halfHeight: number,
  radius: number,
  solid: Solid,
): boolean {
  return (
    world.intersectionWithShape(
      center,
      { x: 0, y: 0, z: 0, w: 1 },
      new RAPIER.Capsule(halfHeight, radius),
      undefined,
      undefined,
      undefined,
      undefined,
      solid,
    ) !== null
  );
}

// ── ブリンク ──
// 中心の高さのレイは低い箱を素通りするので、終点の体が地形に重なる間は手前へ戻す。
// 体より細く調べると、歩いては抜けられない狭いすき間へ入ってしまう
const BLINK_CHECK_RADIUS = CAPSULE_RADIUS + 0.02;
const BLINK_BACKOFF_M = 0.2;
const BLINK_STEP_UP_M = 0.4; // 歩いて上がれる段差(player.ts の autostep と同じ)は上に乗る
const STAND_GAP_M = 0.05; // player.ts のキャラクターコントローラが床や壁と空けるすき間
const WALL_CLEAR_M = CAPSULE_RADIUS + STAND_GAP_M;

/** ブリンクの終点(体の中心)。start は体の中心、dir は水平の単位ベクトル */
export function blinkEnd(
  world: RAPIER.World,
  start: Point,
  dir: Point,
  maxDist: number,
  solid: Solid,
): THREE.Vector3 {
  const free = (p: Point): boolean =>
    !capsuleOverlaps(world, { x: p.x, y: p.y + 0.02, z: p.z }, CAPSULE_HALF, BLINK_CHECK_RADIUS, solid);
  for (let dist = maxDist; dist > 0; dist -= BLINK_BACKOFF_M) {
    const end = new THREE.Vector3(start.x + dir.x * dist, start.y, start.z + dir.z * dist);
    if (free(end)) return end;
    // 壁へ斜めに寄っただけなら、戻さずに体の幅だけ壁から離す
    const near = world.projectPoint(end, true, undefined, undefined, undefined, undefined, solid);
    if (near) {
      const away = new THREE.Vector3(end.x - near.point.x, 0, end.z - near.point.z);
      const gap = away.length();
      if (gap > 0.01 && gap < WALL_CLEAR_M) {
        const aside = end.clone().addScaledVector(away, WALL_CLEAR_M / gap - 1);
        if (free(aside)) return aside;
      }
    }
    const probe = { x: end.x, y: end.y - PLAYER_FEET_OFFSET + BLINK_STEP_UP_M, z: end.z };
    const down = rayToi(world, probe, DOWN, BLINK_STEP_UP_M, solid);
    if (down === null || down < 0.001) continue; // 段が高い/物の中
    end.y += BLINK_STEP_UP_M - down + STAND_GAP_M;
    if (free(end)) return end;
  }
  return new THREE.Vector3(start.x, start.y, start.z);
}

// ── 補給箱 ──
const CRATE_DROP_M = 8;
const CRATE_HALF_M = 0.52;
const CRATE_WALL_GAP_M = 0.7; // 箱の半幅+すき間
const CRATE_PROBE_HEIGHT_M = 1.6; // 足元からの高さ(目の高さ)。高い位置から探すと屋根に乗る

/** 投下点(箱の底の座標)。center は体の中心 */
export function carePackageSpot(
  world: RAPIER.World,
  center: Point,
  yaw: number,
  solid: Solid,
): THREE.Vector3 {
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const wall = rayToi(world, center, { x: fx, y: 0, z: fz }, CRATE_DROP_M + CRATE_WALL_GAP_M, solid);
  let dist = CRATE_DROP_M;
  if (wall !== null) {
    // 壁が近くても壁の向こうへは出さない
    const nearest = Math.max(0, Math.min(1, wall - CRATE_HALF_M));
    dist = Math.min(CRATE_DROP_M, Math.max(nearest, wall - CRATE_WALL_GAP_M));
  }
  const x = center.x + fx * dist;
  const z = center.z + fz * dist;
  const feet = center.y - PLAYER_FEET_OFFSET;
  const down = rayToi(world, { x, y: feet + CRATE_PROBE_HEIGHT_M, z }, DOWN, 25, solid);
  const y = down === null || down < 0.01 ? feet : feet + CRATE_PROBE_HEIGHT_M - down;
  return new THREE.Vector3(x, y, z);
}

// ── 番人 ──
const TURRET_SPOTS: ReadonlyArray<{ turn: number; dist: number }> = [
  { turn: 0, dist: 2.5 }, // 正面
  { turn: -Math.PI / 2, dist: 1.4 }, // 右
  { turn: Math.PI / 2, dist: 1.4 }, // 左
  { turn: Math.PI, dist: 1.4 }, // 背後
];
const TURRET_WALL_GAP_M = 0.5;
const TURRET_MIN_DIST_M = 0.9; // これより近いと置いた本人の体に重なる
const TURRET_CENTER_M = 0.9; // bot.ts の番人カプセル(半高0.5+半径0.4)の中心高
const TURRET_CHECK_HALF = 0.5;
const TURRET_CHECK_RADIUS = 0.35;

/** 番人を置ける足元の座標。どこにも置けなければ null。center は体の中心 */
export function turretSpot(
  world: RAPIER.World,
  center: Point,
  yaw: number,
  solid: Solid,
): THREE.Vector3 | null {
  const feet = center.y - PLAYER_FEET_OFFSET;
  for (const spot of TURRET_SPOTS) {
    const dx = -Math.sin(yaw + spot.turn);
    const dz = -Math.cos(yaw + spot.turn);
    const wall = rayToi(world, center, { x: dx, y: 0, z: dz }, spot.dist + TURRET_WALL_GAP_M, solid);
    const dist = wall === null ? spot.dist : Math.min(spot.dist, wall - TURRET_WALL_GAP_M);
    if (dist < TURRET_MIN_DIST_M) continue;
    const x = center.x + dx * dist;
    const z = center.z + dz * dist;
    const down = rayToi(world, { x, y: feet + 1, z }, DOWN, 4, solid);
    if (down === null || down < 0.01) continue; // 足場が無い/物の中
    const y = feet + 1 - down + 0.05;
    const body = { x, y: y + TURRET_CENTER_M + 0.02, z };
    if (capsuleOverlaps(world, body, TURRET_CHECK_HALF, TURRET_CHECK_RADIUS, solid)) continue;
    return new THREE.Vector3(x, y, z);
  }
  return null;
}
