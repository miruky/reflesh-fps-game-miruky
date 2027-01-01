import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld, warmUpPhysics } from './physics-world';
import { Player } from './player';

beforeAll(async () => {
  await RAPIER.init();
});

// 混み合った中を歩かせ、毎ティックの移動量・接地・レイの当たりを並べて返す
function crowdTrace(world: RAPIER.World): string[] {
  world.timestep = 1 / 60;
  const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -1, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(20, 1, 20), floor);
  const step = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(1.2, 0.15, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.15, 2), step);
  const walkers = Array.from({ length: 9 }, (_, i) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation((i % 3) * 0.85 - 0.85, 0.9, Math.floor(i / 3) * 0.85 - 0.85),
    );
    const collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.35), body);
    const controller = world.createCharacterController(0.05);
    controller.enableAutostep(0.4, 0.3, true);
    controller.enableSnapToGround(0.4);
    return { body, collider, controller };
  });
  world.updateSceneQueries();
  const out: string[] = [];
  let crate: RAPIER.RigidBody | null = null;
  for (let tick = 0; tick < 60; tick += 1) {
    // 途中で壊れる段差と、途中で現れる箱(破壊物と投下物)
    if (tick === 20) world.removeRigidBody(step);
    if (tick === 25) {
      crate = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0.4, 0.3, 0.9));
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3), crate);
    }
    if (tick === 45 && crate) world.removeRigidBody(crate);
    for (const { body, collider, controller } of walkers) {
      const p = body.translation();
      const len = Math.hypot(p.x - 0.4, p.z) || 1;
      controller.computeColliderMovement(collider, { x: ((0.4 - p.x) / len) * 0.07, y: -0.013, z: (-p.z / len) * 0.07 });
      const m = controller.computedMovement();
      body.setNextKinematicTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
      const hit = world.castRay(new RAPIER.Ray(p, { x: 1, y: 0, z: 0 }), 10, true, undefined, undefined, undefined, body);
      out.push([m.x, m.y, m.z, controller.computedGrounded(), hit?.collider.handle, hit?.timeOfImpact].join());
    }
    world.step();
  }
  return out;
}

describe('createPhysicsWorld', () => {
  it('述語を渡さない問い合わせでは、wasm へ関数を渡さない', () => {
    const world = createPhysicsWorld();
    expect(world.colliders.castClosure(undefined)).toBeUndefined();
    const passes = vi.fn(() => true);
    const collider = world.createCollider(RAPIER.ColliderDesc.ball(1));
    expect(world.colliders.castClosure(passes)(collider.handle)).toBe(true);
    expect(passes).toHaveBeenCalledWith(collider);
    world.free();
  });

  it('混み合いの移動とレイの結果が、素の rapier と1ビットも違わない', () => {
    const plain = crowdTrace(new RAPIER.World({ x: 0, y: -9.81, z: 0 }));
    expect(crowdTrace(createPhysicsWorld())).toEqual(plain);
  });

  it('準備の空回しは、あとで作る世界の結果を変えない', () => {
    const before = crowdTrace(createPhysicsWorld());
    warmUpPhysics();
    expect(crowdTrace(createPhysicsWorld())).toEqual(before);
  });
});

describe('接触の組を探さない前提', () => {
  it('src/game に dynamic の剛体・センサー・衝突イベントが無い', () => {
    const sources = import.meta.glob<string>('./*.ts', { query: '?raw', import: 'default', eager: true });
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const users = Object.entries(sources)
      .filter(([f]) => !f.endsWith('.test.ts'))
      .filter(([, text]) => /RigidBodyDesc\.dynamic|setSensor|EventQueue|contactPair|intersectionPair/.test(text))
      .map(([f]) => f);
    expect(users).toEqual([]);
  });
});

describe('holdPosition', () => {
  it('step の後に呼べば剛体と同じ位置を返し、瞬間移動にも追いつく', () => {
    const world = createPhysicsWorld();
    const player = new Player(world, new THREE.Vector3(1, 2, 3), { boundsHalf: 50 });
    const same = (): void => {
      const t = player.body.translation();
      expect(player.position.toArray()).toEqual([t.x, t.y, t.z]);
    };
    same();
    player.body.setNextKinematicTranslation({ x: 1.3, y: 2.7, z: 3.1 });
    world.step();
    player.holdPosition();
    same();
    player.body.setNextKinematicTranslation({ x: 1.6, y: 2.7, z: 3.1 });
    same(); // 予約しただけでは動かない
    world.step();
    player.holdPosition();
    same();
    player.respawnAt(new THREE.Vector3(-4, 0.1, 6));
    same();
    world.free();
  });
});
