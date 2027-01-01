import RAPIER from '@dimforge/rapier3d-compat';

/**
 * 試合の物理世界を作る。結果は素の World と同じで、要らない仕事を2つ省く。
 *
 * 1. rapier の JS 側は、述語を渡していない問い合わせでも空の関数を wasm へ渡すため、
 *    衝突候補1つごとに JS へ呼び戻される(群れの中では1ティック数万回)。述語が無い時は
 *    本当に渡さない(空の関数は「全部通す」と同じ意味)。
 * 2. step は動く剛体と固定物の接触の組を毎回探すが、ここには dynamic の剛体もセンサーも
 *    無く、見つけた組は誰も使わない(移動とレイは query pipeline が別に持つ木を使う)。
 *    固定物を登録し終えた最初の step の後で、接触の組を探す側だけを空の物に替える。
 *    dynamic の剛体やセンサーを使うようになったら、この入れ替えは外すこと。
 */
export function createPhysicsWorld(): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  const { colliders } = world;
  const wrap = colliders.castClosure.bind(colliders);
  colliders.castClosure = ((f?: Parameters<typeof wrap>[0]) => (f ? wrap(f) : undefined)) as typeof colliders.castClosure;
  const { step } = world;
  world.step = (...args) => {
    step.apply(world, args);
    world.step = step;
    world.broadPhase.free();
    world.broadPhase = new RAPIER.BroadPhase();
  };
  return world;
}

let warmed = false;

/**
 * wasm の関数は初めて呼ばれた時に翻訳される。試合の最初のティックで固まらないよう、
 * 準備中に捨てる世界を1つ動かして一通り呼んでおく(試合の世界には触らない)。
 */
export function warmUpPhysics(): void {
  if (warmed) return;
  warmed = true;
  const world = createPhysicsWorld();
  world.timestep = 1 / 60;
  const fixed = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz), body);
  };
  fixed(0, -1, 0, 30, 1, 30);
  for (let i = 0; i < 24; i += 1) fixed((i % 6) * 4 - 10, 0.2 + (i % 3) * 0.6, Math.floor(i / 6) * 5 - 8, 0.8, 0.2 + (i % 3) * 0.6, 0.8);
  const walkers = Array.from({ length: 3 }, (_, i) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(i * 0.9 - 11, 0.9, -9),
    );
    const collider = world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.35), body);
    world.createCollider(RAPIER.ColliderDesc.ball(0.22).setTranslation(0, 1, 0), body);
    const controller = world.createCharacterController(0.05);
    controller.enableAutostep(0.4, 0.3, true);
    controller.enableSnapToGround(0.4);
    return { body, collider, controller };
  });
  world.updateSceneQueries();
  for (let tick = 0; tick < 3; tick += 1) {
    walkers.forEach(({ body, collider, controller }, i) => {
      const a = i + tick * 0.05;
      const p = body.translation();
      controller.computeColliderMovement(collider, { x: Math.cos(a) * 0.08, y: -0.01, z: Math.sin(a) * 0.08 });
      const m = controller.computedMovement();
      controller.computedGrounded();
      body.setNextKinematicTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
      const ray = new RAPIER.Ray(p, { x: Math.cos(a), y: 0, z: Math.sin(a) });
      world.castRay(ray, 40, true, undefined, undefined, undefined, body);
      world.castRay(ray, 40, true, undefined, undefined, undefined, body, () => true);
      world.castRayAndGetNormal(ray, 40, true, undefined, undefined, undefined, body);
    });
    world.step();
  }
  world.intersectionWithShape({ x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 0, w: 1 }, new RAPIER.Capsule(0.5, 0.3));
  for (const { controller } of walkers) world.removeCharacterController(controller);
  world.free();
}
