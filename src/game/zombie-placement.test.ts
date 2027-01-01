import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ColliderTag } from './match-contracts';
import { generateStage } from './stage';
import { STAGES } from './stages';
import { ZombieDirector, type ZombieHost } from './zombie-director';
import { pickShopSpot, planPedestalSpots } from './zombie-placement';

beforeAll(async () => {
  await RAPIER.init();
});

describe('pickShopSpot', () => {
  it('基準点が空いた床ならそのまま使う', () => {
    const spot = pickShopSpot(0, 50, () => 0, () => false);
    expect(spot).toEqual({ x: 50, y: 0, z: 0 });
  });

  it('地形と重なる点は避け、近い半径へずらす', () => {
    const spot = pickShopSpot(0, 50, () => 0, (x) => x === 50);
    expect(spot).toEqual({ x: 48, y: 0, z: 0 });
  });

  it('全部重なる時は最も低い地点を返す', () => {
    const spot = pickShopSpot(0, 50, (x, z) => (x === 50 && z === 0 ? 3 : 2), () => true);
    expect(spot.y).toBe(2);
  });
});

describe('planPedestalSpots', () => {
  it('正面が空いていれば4m先に横一列で並べる', () => {
    const spots = planPedestalSpots({ x: 0, z: 0 }, 0, 3, 100, () => 0)!;
    expect(spots.map((s) => [Math.round(s.x * 10) / 10, Math.round(s.z * 10) / 10])).toEqual([[-1.8, -4], [0, -4], [1.8, -4]]);
  });

  it('正面が塞がれていれば別の向きを選ぶ', () => {
    const spots = planPedestalSpots({ x: 0, z: 0 }, 0, 3, 100, (_x, z) => (z < -1 ? null : 0))!;
    expect(spots).toHaveLength(3);
    expect(spots.every((s) => s.z >= -1)).toBe(true);
  });

  it('マップの隅でも台座どうしが重ならない', () => {
    for (let yaw = 0; yaw < Math.PI * 2; yaw += 0.1) {
      const spots = planPedestalSpots({ x: 102, z: 102 }, yaw, 3, 100, () => 0)!;
      for (const [i, a] of spots.entries()) {
        for (const b of spots.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('どこにも置けなければnull', () => {
    expect(planPedestalSpots({ x: 0, z: 0 }, 0, 3, 100, () => null)).toBeNull();
  });
});

describe('供物の台座と地形', () => {
  // 床と箱だけの場所で、足元 feetY に立って北(-z)を向いた時の台座の位置
  function pedestalsAt(boxes: [x: number, y: number, z: number, hx: number, hy: number, hz: number][], feetY: number) {
    const world = new RAPIER.World({ x: 0, y: -18, z: 0 });
    const tags = new Map<number, ColliderTag>();
    for (const [x, y, z, hx, hy, hz] of [[0, -1, 0, 60, 1, 60], ...boxes] as typeof boxes) {
      const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z));
      tags.set(collider.handle, { kind: 'world' });
    }
    world.step();
    const castRay: ZombieHost['castRay'] = (o, d, maxToi, _exclude, predicate) =>
      world.castRay(new RAPIER.Ray(o, d), maxToi, true, undefined, undefined, undefined, undefined, predicate) as ReturnType<ZombieHost['castRay']>;
    const director = new ZombieDirector({
      config: { stage: { size: 120 }, mode: 'zombie-test' },
      physics: world,
      tags,
      scene: new THREE.Scene(),
      player: { position: new THREE.Vector3(0, feetY + 1, 0), yaw: 0 },
      rand: () => 0.5,
      announcements: [],
      sounds: { uiClick: () => undefined },
      castRay,
      snapToGround: (o: THREE.Vector3) => {
        const hit = castRay(o, new THREE.Vector3(0, -1, 0), 40, null);
        return hit ? o.y - (hit as unknown as { timeOfImpact: number }).timeOfImpact : 0;
      },
    } as unknown as ZombieHost);
    director.zombieRound = 1;
    director.spawnRoguePedestals();
    const spots = director.roguePedestals.map((p) => p.group.position.clone());
    const card = new RAPIER.Cuboid(0.3, 0.9, 0.3);
    const buried = spots.filter((p) => world.intersectionWithShape({ x: p.x, y: p.y + 1.05, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, card));
    director.clearRoguePedestals();
    world.free();
    return { spots, buried };
  }

  it('高い箱の上で終えても、下の床で埋まらない所に並べる', () => {
    // 2m角の箱の上。正面4mには別の箱がある
    const { spots, buried } = pedestalsAt([[0, 1, 0, 1, 1, 1], [0, 2, -4, 6, 2, 1]], 2);
    expect(spots.length).toBeGreaterThan(0);
    expect(buried).toEqual([]);
  });

  it('カードがつかえる低い屋根の下は避ける', () => {
    const { spots, buried } = pedestalsAt([[0, 1.9, -4, 6, 0.2, 2]], 0);
    expect(buried).toEqual([]);
    expect(spots.every((p) => p.z > -2)).toBe(true);
  });
});

// match.ts のステージ構築と同じ形(床 + layout.boxes)の当たり判定を作る
function buildStageWorld(stageId: string) {
  const def = STAGES.find((s) => s.id === stageId)!;
  const world = new RAPIER.World({ x: 0, y: -18, z: 0 });
  const tags = new Map<number, ColliderTag>();
  const add = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    tags.set(world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz), body).handle, { kind: 'world' });
  };
  add(0, -1, 0, def.size / 2 + 1, 1, def.size / 2 + 1);
  for (const b of generateStage(def).boxes) {
    if ((b as { legacyHorizon?: boolean }).legacyHorizon) continue;
    add(b.x, b.y, b.z, b.w / 2, b.h / 2, b.d / 2);
  }
  return { def, world, tags };
}

describe('ゾンビ面の実配置', () => {
  const stageIds = STAGES.filter((s) => /^z\d\d$/.test(s.id)).map((s) => s.id);

  it.each(stageIds)('%s: 全ショップと箱の移動先が床の高さにあり、地形にも互いにも重ならない', (stageId) => {
    const { def, world, tags } = buildStageWorld(stageId);
    const host = {
      config: { stage: def, mode: 'zombie-test' },
      physics: world,
      tags,
      scene: new THREE.Scene(),
      snapToGround: (o: THREE.Vector3) => {
        const hit = world.castRay(new RAPIER.Ray(o, { x: 0, y: -1, z: 0 }), 40, true);
        return hit ? o.y - hit.timeOfImpact : 0;
      },
    } as unknown as ZombieHost;
    const director = new ZombieDirector(host);

    world.updateSceneQueries(); // step前。match.ts と同じ順
    director.buildZombieShop();
    world.step(); // ドアのコライダーを足した後の状態で調べる

    const spots = [...director.zombieShopGroups.map((g) => g.position), ...director.zombieBoxPositions];
    const probe = new RAPIER.Cuboid(0.45, 0.55, 0.45);
    for (const p of spots) {
      expect(p.y).toBeLessThanOrEqual(0.5);
      const hit = world.intersectionWithShape(
        { x: p.x, y: p.y + 0.65, z: p.z }, { x: 0, y: 0, z: 0, w: 1 }, probe,
        undefined, undefined, undefined, director.zombieDoorBody ?? undefined,
      );
      expect(hit, `${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBeNull();
    }
    // 箱の台は移動先0に置かれるので除いて、台どうしの間隔を見る
    const apart = [...director.zombieShopGroups.filter((_, i) => i !== director.zombieBoxGroupIdx).map((g) => g.position), ...director.zombieBoxPositions];
    for (const [i, a] of apart.entries()) {
      for (const b of apart.slice(i + 1)) expect(a.distanceTo(b)).toBeGreaterThanOrEqual(3);
    }
    world.free();
  });
});
