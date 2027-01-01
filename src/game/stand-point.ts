import RAPIER from '@dimforge/rapier3d-compat';

// 地形と障害物(固定コライダー)だけを相手にした足場の判定。敵や自分は数えない

// 人型の敵の胴体(bot.ts と同じ寸法)
const BODY_HALF = 0.45;
const BODY_RADIUS = 0.35;

// (x, fromY, z) の真下にある足場の高さ。始点が物の中か、足場が無ければ null
export function groundBelow(world: RAPIER.World, x: number, fromY: number, z: number, maxDrop = 12): number | null {
  const ray = new RAPIER.Ray({ x, y: fromY, z }, { x: 0, y: -1, z: 0 });
  const hit = world.castRay(ray, maxDrop, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
  return hit && hit.timeOfImpact > 0.01 ? fromY - hit.timeOfImpact : null;
}

// 足場の上に人型の胴体が収まるか
export function hasStandingRoom(world: RAPIER.World, x: number, floorY: number, z: number): boolean {
  return (
    world.intersectionWithShape(
      { x, y: floorY + BODY_HALF + BODY_RADIUS + 0.05, z },
      { x: 0, y: 0, z: 0, w: 1 },
      new RAPIER.Capsule(BODY_HALF, BODY_RADIUS),
      RAPIER.QueryFilterFlags.ONLY_FIXED,
    ) === null
  );
}
