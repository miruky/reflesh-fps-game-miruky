import type RAPIER from '../../sim';

/** 移動の結果。呼ぶ側が使い回す */
export interface MoveResult {
  x: number;
  y: number;
  z: number;
  grounded: boolean;
}

/**
 * ボットの体を (dx,dy,dz) だけ動かそうとした時に、実際に動ける量を out に書く。
 * ボットの移動の衝突はすべてここを通す。
 */
export function moveBody(
  controller: RAPIER.KinematicCharacterController,
  collider: RAPIER.Collider,
  dx: number,
  dy: number,
  dz: number,
  out: MoveResult,
  filterGroups?: number,
): void {
  WISH.x = dx;
  WISH.y = dy;
  WISH.z = dz;
  controller.computeColliderMovement(collider, WISH, undefined, filterGroups);
  const moved = controller.computedMovement();
  out.x = moved.x;
  out.y = moved.y;
  out.z = moved.z;
  out.grounded = controller.computedGrounded();
}

const WISH = { x: 0, y: 0, z: 0 };
