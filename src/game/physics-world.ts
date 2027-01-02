import RAPIER from '../sim';

let makeWorld = (): RAPIER.World => new RAPIER.World({ x: 0, y: -9.81, z: 0 });
let loading: Promise<void> | null = null;

/**
 * 当たり判定の計算を使えるようにする。専用の計算(native/sim-core)を使えないブラウザでは、
 * その時だけ Rapier を読み込んで代わりに使う。どちらも使えなければ失敗する。
 */
export function loadPhysics(): Promise<void> {
  loading ??= RAPIER.init()
    .catch(async () => {
      const [rapier, { rapierWorldFactory }] = await Promise.all([
        import('@dimforge/rapier3d-compat'),
        import('../sim/rapier-fallback'),
      ]);
      await rapier.default.init();
      makeWorld = rapierWorldFactory(rapier.default);
    })
    .catch((error: unknown) => {
      loading = null; // 通信の失敗なら、次の出撃でやり直せるようにする
      throw error;
    });
  return loading;
}

/** 試合の当たり判定の世界。動かない箱と、位置を指定して動かす体だけが入る */
export function createPhysicsWorld(): RAPIER.World {
  return makeWorld();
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
