import type RapierModule from '@dimforge/rapier3d-compat';
import { Ball, Capsule, type ColliderDesc, type RigidBodyDesc, type Shape, type World } from './physics';

// 専用の計算(wasm simd128)を使えない古いブラウザ向けの控え。Rapier の世界を、physics.ts の
// World と同じ使い方で渡す。必要になった時だけ main.ts から読み込む。

type Rapier = typeof RapierModule;

export function rapierWorldFactory(R: Rapier): () => World {
  const shapeOf = (s: Shape) =>
    s instanceof Ball ? new R.Ball(s.radius)
      : s instanceof Capsule ? new R.Capsule(s.halfHeight, s.radius)
        : new R.Cuboid(s.halfExtents.x, s.halfExtents.y, s.halfExtents.z);

  return () => {
    const world = new R.World({ x: 0, y: -9.81, z: 0 });
    // 述語を渡していない問い合わせで、衝突候補ごとに空の関数へ呼び戻されるのを防ぐ
    const { colliders, step } = world;
    const wrap = colliders.castClosure.bind(colliders);
    colliders.castClosure = ((f?: Parameters<typeof wrap>[0]) => (f ? wrap(f) : undefined)) as typeof colliders.castClosure;
    // 力で動く体は無く、接触の組は誰も使わない。固定物を登録し終えたら、組を探す側を空にする
    world.step = (...args) => {
      step.apply(world, args);
      world.step = step;
      world.broadPhase.free();
      world.broadPhase = new R.BroadPhase();
    };
    const { createRigidBody, createCollider, createCharacterController, intersectionWithShape } = world;
    Object.assign(world, {
      createRigidBody: (d: RigidBodyDesc) => {
        const { x, y, z } = d.translation;
        const desc = d.moves ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.fixed();
        const body = createRigidBody.call(world, desc.setTranslation(x, y, z).setRotation(d.rotation));
        return Object.assign(body, { pressed: 0 });
      },
      createCollider: (d: ColliderDesc, parent?: Parameters<typeof createCollider>[1]) => {
        const { x, y, z } = d.translation;
        const desc = new R.ColliderDesc(shapeOf(d.shape)).setTranslation(x, y, z).setCollisionGroups(d.groups);
        return createCollider.call(world, desc, parent);
      },
      createCharacterController: (gap: number) =>
        Object.assign(createCharacterController.call(world, gap), { holdOnSteps: () => {} }),
      joinCrowd: () => {},
      intersectionWithShape: (...args: Parameters<typeof intersectionWithShape>) => {
        args[2] = shapeOf(args[2] as unknown as Shape);
        return intersectionWithShape.apply(world, args);
      },
      rayBlocked: (...[ray, max, flags, groups, body]: Parameters<World['rayBlocked']>) =>
        (world as unknown as World).castRay(ray, max, true, flags, groups, undefined, body) !== null,
    });
    return world as unknown as World;
  };
}
