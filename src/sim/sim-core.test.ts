import rapier from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { mulberry32 } from '../core/rng';
import SIM from '.';
import { rapierWorldFactory } from './rapier-fallback';
import { SOURCE_SHA256 } from './sim-core.wasm';

// 面の当たり判定と同じ、軸に沿った箱だけの小さな町。段差・壁・屋根の高さが混ざる
function town(world: SIM.World): void {
  const put = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
    const body = world.createRigidBody(SIM.RigidBodyDesc.fixed().setTranslation(x, y, z));
    world.createCollider(SIM.ColliderDesc.cuboid(hx, hy, hz), body);
  };
  const rand = mulberry32(7);
  put(0, -0.5, 0, 12, 0.5, 12);
  for (const s of [-12.5, 12.5]) {
    put(s, 4, 0, 0.5, 5, 13);
    put(0, 4, s, 13, 5, 0.5);
  }
  for (let i = 0; i < 40; i += 1) {
    const h = [0.15, 0.3, 0.6, 1.5][i % 4]!;
    put(rand() * 20 - 10, h, rand() * 20 - 10, 0.3 + rand() * 1.5, h, 0.3 + rand() * 1.5);
  }
}

let worlds: [SIM.World, SIM.World];
beforeAll(async () => {
  await Promise.all([SIM.init(), rapier.init()]);
  worlds = [new SIM.World(), rapierWorldFactory(rapier)()];
  for (const w of worlds) {
    town(w);
    w.step();
  }
});

describe('sim-core', () => {
  it('積んである wasm が、いまの Rust のソースから作った物', async () => {
    const files = import.meta.glob<string>(
      ['../../native/sim-core/Cargo.toml', '../../native/sim-core/src/*.rs'],
      { query: '?raw', import: 'default', eager: true },
    );
    const all = Object.entries(files).map(([f, text]) => `${f.slice('../../native/sim-core/'.length)}\0${text}\0`).sort().join('');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(all));
    const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    // 違っていたら scripts/build-sim.sh で作り直す
    expect(hex).toBe(SOURCE_SHA256);
  });

  it('レイの当たりと距離が Rapier と同じ', () => {
    const rand = mulberry32(11);
    for (let i = 0; i < 3000; i += 1) {
      const from = { x: rand() * 23 - 11.5, y: rand() * 5, z: rand() * 23 - 11.5 };
      const dir = { x: rand() - 0.5, y: rand() - 0.5, z: rand() - 0.5 };
      const len = Math.hypot(dir.x, dir.y, dir.z);
      const ray = new SIM.Ray(from, { x: dir.x / len, y: dir.y / len, z: dir.z / len });
      const [a, b] = worlds.map((w) => w.castRay(ray, 15, true)?.timeOfImpact ?? -1) as [number, number];
      expect(Math.abs(a - b), `${i}: ${a} ${b}`).toBeLessThan(1e-3);
      expect(worlds[0].rayBlocked(ray, 15)).toBe(a >= 0);
    }
  });

  it('1歩の移動が Rapier とほぼ同じで、壁にも床にもめり込まない', () => {
    const rand = mulberry32(13);
    const walkers = worlds.map((w) => {
      const body = w.createRigidBody(SIM.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 3, 0));
      const collider = w.createCollider(SIM.ColliderDesc.capsule(0.45, 0.35), body);
      const legs = w.createCharacterController(0.05);
      legs.enableAutostep(0.4, 0.3, true);
      legs.enableSnapToGround(0.4);
      return { w, body, collider, legs };
    });
    const thin = new SIM.Capsule(0.45, 0.33);
    const gaps: number[] = [];
    let at = { x: 0, y: 3, z: 0 };
    let fall = 0;
    let yaw = 0;
    for (let t = 0; t < 4000; t += 1) {
      if (t % 40 === 0) yaw = rand() * Math.PI * 2;
      fall = Math.max(-20, fall - 0.3);
      const want = { x: Math.cos(yaw) * 0.08, y: fall / 60, z: Math.sin(yaw) * 0.08 };
      const [a, b] = walkers.map(({ w, body, collider, legs }) => {
        body.setTranslation(at, true);
        w.step();
        legs.computeColliderMovement(collider, want, SIM.QueryFilterFlags.EXCLUDE_KINEMATIC);
        return legs.computedMovement();
      }) as [SIM.Vector, SIM.Vector];
      gaps.push(Math.hypot(a.x - b.x, a.z - b.z));
      at = { x: at.x + a.x, y: at.y + a.y, z: at.z + a.z };
      if (walkers[0]!.legs.computedGrounded()) fall = -0.5;
      expect(worlds[0].intersectionWithShape(at, { x: 0, y: 0, z: 0, w: 1 }, thin, SIM.QueryFilterFlags.EXCLUDE_KINEMATIC), `${t}`).toBeNull();
    }
    gaps.sort((p, q) => p - q);
    // 残りの1%強は、Rapier が壁際で足を取られて止まる所(こちらは滑り続ける)
    expect(gaps[Math.floor(gaps.length * 0.5)]).toBeLessThan(1e-4);
    expect(gaps[Math.floor(gaps.length * 0.98)]).toBeLessThan(0.01);
  });

  it('体の高さや幅にすき間を足した、ちょうどの広さの所を抜けられる', () => {
    // 段の裏は床から 2.0m と 1.7m の所が多く、プレイヤーとボットにちょうど収まる
    for (const half of [0.6, 0.45]) {
      for (const yaw of [0, 0.3]) {
        const world = new SIM.World();
        const fix = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
          world.createCollider(SIM.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z));
        };
        const tall = 2 * (half + 0.35 + 0.05);
        fix(0, -1, 0, 20, 1, 20);
        fix(0, tall + 0.5, -4, 5, 0.5, 1); // 低い天井
        for (const side of [-1, 1]) fix(side * 1.4, 2, 1, 1, 2, 1); // 幅 0.8 の通路
        const body = world.createRigidBody(SIM.RigidBodyDesc.kinematicPositionBased());
        const collider = world.createCollider(SIM.ColliderDesc.capsule(half, 0.35), body);
        const legs = world.createCharacterController(0.05);
        legs.enableAutostep(0.4, 0.3, true);
        legs.enableSnapToGround(0.4);
        const walk = (z: number): number => {
          body.setTranslation({ x: 0, y: tall / 2, z });
          for (let t = 0; t < 60; t += 1) {
            legs.computeColliderMovement(collider, { x: Math.sin(yaw) * 0.1, y: -0.013, z: Math.cos(yaw) * 0.1 });
            const m = legs.computedMovement();
            const p = body.translation();
            body.setTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
          }
          return body.translation().z - z;
        };
        expect(walk(-6.5), `天井 ${half} ${yaw}`).toBeGreaterThan(5);
        expect(walk(-0.5), `通路 ${half} ${yaw}`).toBeGreaterThan(5);
        world.free();
      }
    }
  });

  // 床の上に立つ、歩ける体。half と r はカプセルの形、step は上がれる段の高さ
  const crowd = (): { add: (x: number, z: number, half: number, r: number, step: number) => (dx: number, dz: number) => SIM.Vector; world: SIM.World } => {
    const world = new SIM.World();
    world.createCollider(SIM.ColliderDesc.cuboid(60, 1, 60).setTranslation(0, -1, 0));
    return {
      world,
      add: (x, z, half, r, step) => {
        const body = world.createRigidBody(SIM.RigidBodyDesc.kinematicPositionBased().setTranslation(x, half + r + 0.05, z));
        const collider = world.createCollider(SIM.ColliderDesc.capsule(half, r), body);
        const legs = world.createCharacterController(0.05);
        legs.enableAutostep(step, 0.2, true);
        legs.enableSnapToGround(0.4);
        legs.holdOnSteps();
        return (dx, dz) => {
          legs.computeColliderMovement(collider, { x: dx, y: -0.013, z: dz });
          const m = legs.computedMovement();
          const p = body.translation();
          const to = { x: p.x + m.x, y: p.y + m.y, z: p.z + m.z };
          body.setNextKinematicTranslation(to);
          return to;
        };
      },
    };
  };

  it('肩を並べて歩く2人が、互いの勢いを足し合って加速しない', () => {
    const { world, add } = crowd();
    const a = add(0, 0, 0.45, 0.35, 0.4);
    const b = add(0, 0.76, 0.45, 0.35, 0.4);
    let at = { x: 0, y: 0, z: 0 };
    for (let t = 0; t < 60; t += 1) {
      world.step();
      // 少しだけ寄り合い、触れたまま同じ向きへ歩く
      at = a(0.09, 0.005);
      b(0.09, -0.005);
    }
    expect(at.x).toBeGreaterThan(4.5);
    expect(at.x).toBeLessThan(6.5);
    world.free();
  });

  it('大きな体が、すれ違う人の上へ段のように上がらない', () => {
    // 斜めに寄る向きと速さ(体の丸みの肩に、段と同じ角度で当たる組)
    for (const [ang, d, v, a, v2, a2] of [
      [3.5458, 1.4617, 0.0896, 4.1224, 0.0442, 5.2883],
      [1.8573, 1.2193, 0.1441, 2.0908, 0.0193, 6.3007],
      [4.0633, 1.8436, 0.0367, 3.5649, 0.0694, 8.0278],
    ] as const) {
      const { world, add } = crowd();
      const big = add(0, 0, 0.81, 0.63, 0.75);
      const man = add(Math.cos(ang) * d, Math.sin(ang) * d, 0.45, 0.35, 0.4);
      let top = 0;
      for (let t = 0; t < 40; t += 1) {
        world.step();
        top = Math.max(top, big(Math.cos(a) * v, Math.sin(a) * v).y);
        man(Math.cos(a2) * v2, Math.sin(a2) * v2);
      }
      expect(top, `${ang}`).toBeLessThan(1.6);
      world.free();
    }
  });

  it('問い合わせの途中で記憶域が伸びても、次の step の移動が失われない', () => {
    const worlds: SIM.World[] = [];
    for (let n = 200; n < 3000; n += 100) {
      const world = new SIM.World();
      worlds.push(world);
      const body = world.createRigidBody(SIM.RigidBodyDesc.kinematicPositionBased());
      world.createCollider(SIM.ColliderDesc.ball(0.5), body);
      for (let i = 0; i < n; i += 1) world.createCollider(SIM.ColliderDesc.cuboid(0.4, 0.4, 0.4).setTranslation(i % 70, 5, i / 70));
      world.rayBlocked(new SIM.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }), 5); // ここで木を組み、記憶域が伸びうる
      body.setNextKinematicTranslation({ x: 0, y: 30, z: 0 });
      world.step();
      const down = new SIM.Ray({ x: 0, y: 40, z: 0 }, { x: 0, y: -1, z: 0 });
      expect(world.castRay(down, 20, true)?.collider.parent() === body, `${n}`).toBe(true);
    }
    for (const world of worlds) world.free();
  });

  it('重なった群れを1回の step ずつ押し分け、壁と、動かないプレイヤーには入らない', () => {
    const world = new SIM.World({ x: 0, y: -9.81, z: 0 });
    const fix = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
      world.createCollider(SIM.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z), world.createRigidBody(SIM.RigidBodyDesc.fixed()));
    };
    fix(0, -1, 0, 20, 1, 20);
    fix(1.5, 1, 0, 0.5, 2, 20); // x=1 より先が壁
    const body = (x: number, z: number, anchored: boolean): SIM.RigidBody => {
      const b = world.createRigidBody(SIM.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0.95, z));
      const c = world.createCollider(SIM.ColliderDesc.capsule(0.5, 0.4), b);
      if (!anchored) c.setCollisionGroups((0x0002 << 16) | 0xfffd);
      world.joinCrowd(c, anchored);
      return b;
    };
    const player = body(-1, 0, true);
    const pack = Array.from({ length: 30 }, (_, i) => body(0.1 + (i % 5) * 0.1, (i % 6) * 0.1, false));
    for (let t = 0; t < 120; t += 1) world.step();
    const at = pack.map((b) => b.translation());
    expect(player.translation()).toMatchObject({ x: -1, z: 0 });
    at.forEach((p, i) => {
      expect(p.x).toBeLessThan(0.601);
      expect(Math.hypot(p.x + 1, p.z)).toBeGreaterThan(0.79);
      for (const q of at.slice(i + 1)) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThan(0.75);
    });
    world.free();
  });
});
