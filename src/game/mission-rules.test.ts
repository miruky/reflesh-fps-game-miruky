import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { stageDefFromId } from './biomes';
import { allMissions, type MissionDef } from './campaign';
import { blinkCandidates, chasesWithoutSight, collectSpots, waveSpawnPoint } from './mission-rules';
import { generateStage } from './stage';
import { groundBelow, hasStandingRoom } from './stand-point';
import { stageById } from './stages';

function spawnsOf(mission: MissionDef) {
  const def = stageDefFromId(mission.stageId) ?? stageById(mission.stageId);
  const layout = generateStage(def);
  const spawns = layout.botSpawns.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  // 人型の胴体(半径0.35m)が障害物に掛からない
  const hasRoom = (p: THREE.Vector3): boolean =>
    !layout.boxes.some(
      (b) =>
        Math.abs(p.x - b.x) < b.w / 2 + 0.35 &&
        Math.abs(p.z - b.z) < b.d / 2 + 0.35 &&
        b.y + b.h / 2 > p.y + 0.05 &&
        b.y - b.h / 2 < p.y + 1.65,
    );
  return { spawns, size: def.size, hasRoom };
}

const flatGap = (a: THREE.Vector3, b: THREE.Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

describe('回収物の置き場', () => {
  it('全ての回収ミッションで、回収物どうしが拾える距離より離れている', () => {
    const missions = allMissions().filter((m) => m.objective.kind === 'collect');
    expect(missions.length).toBeGreaterThan(0);
    for (const mission of missions) {
      const spots = collectSpots(spawnsOf(mission).spawns, mission.objective.count!);
      expect(spots.length).toBe(mission.objective.count);
      spots.forEach((a, i) => {
        for (const b of spots.slice(i + 1)) expect(a.distanceTo(b), mission.id).toBeGreaterThan(2.2);
      });
    }
  });

  it('出現点より数が多くても重ねない', () => {
    const spawns = [new THREE.Vector3(10, 0, 0), new THREE.Vector3(-10, 0, 0)];
    const spots = collectSpots(spawns, 5);
    expect(new Set(spots.map((s) => `${s.x},${s.z}`)).size).toBe(5);
  });
});

describe('波の出現点', () => {
  it('防衛・生存の全ミッションで、どの敵も砲台と障害物に重ならずに出る', () => {
    const missions = allMissions().filter((m) => m.objective.kind === 'defend' || m.objective.kind === 'survive');
    expect(missions.length).toBeGreaterThanOrEqual(15);
    for (const mission of missions) {
      const { spawns, size, hasRoom } = spawnsOf(mission);
      const turrets = [spawns[0]!, spawns[2]!];
      const total = mission.waves.reduce((n, w) => n + w.enemies.reduce((m, g) => m + g.count, 0), 0);
      let cursor = 0;
      for (let i = 0; i < total; i += 1) {
        const { point, next } = waveSpawnPoint(spawns, turrets, cursor, size / 2 - 5, hasRoom);
        for (const t of turrets) expect(flatGap(point, t), `${mission.id} #${i}`).toBeGreaterThanOrEqual(1.5);
        expect(hasRoom(point), `${mission.id} #${i}`).toBe(true);
        cursor = next;
      }
    }
  });

  const SPAWNS = [new THREE.Vector3(1, 0, 1), new THREE.Vector3(2, 0, 2), new THREE.Vector3(3, 0, 3)];

  it('砲台が無ければ出現点を順に使う', () => {
    const first = waveSpawnPoint(SPAWNS, [], 0, 50, () => true);
    expect(first.point).toEqual(SPAWNS[0]);
    expect(waveSpawnPoint(SPAWNS, [], first.next, 50, () => true).point).toEqual(SPAWNS[1]);
  });

  it('空きが見つからない時は、砲台でない出現点に出して先へ進む', () => {
    const { point, next } = waveSpawnPoint(SPAWNS, [SPAWNS[0]!], 7, 50, () => false);
    expect(SPAWNS.slice(1)).toContainEqual(point);
    expect(next).toBe(8);
  });
});

describe('ボスの転移先の候補', () => {
  it('四隅と四辺のどこにいても、全方位でステージ内に収まり、プレイヤーに重ならない', () => {
    const size = 68;
    const edge = 33;
    for (const px of [-edge, 0, edge]) {
      for (const pz of [-edge, 0, edge]) {
        for (let yaw = 0; yaw < Math.PI * 2; yaw += Math.PI / 12) {
          const spots = blinkCandidates(px, pz, yaw, 6, size);
          expect(spots.length).toBeGreaterThan(0);
          for (const s of spots) {
            expect(Math.max(Math.abs(s.x), Math.abs(s.z))).toBeLessThanOrEqual(size / 2 - 2);
            expect(Math.hypot(s.x - px, s.z - pz)).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });
});

describe('知覚を通さず追う敵', () => {
  it('潜入中の燼骸だけは、見つかるまで追わない', () => {
    expect(chasesWithoutSight('zombie', 'infiltrate')).toBe(false);
    expect(chasesWithoutSight('zombie', 'escort')).toBe(true);
    expect(chasesWithoutSight('zombie', undefined)).toBe(true);
    expect(chasesWithoutSight('giant', 'infiltrate')).toBe(true);
    expect(chasesWithoutSight('humanoid', undefined)).toBe(false);
  });
});

describe('足場の判定', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  function worldWithBox(): RAPIER.World {
    const world = new RAPIER.World({ x: 0, y: -18, z: 0 });
    const fixed = (x: number, y: number, z: number, hx: number, hy: number, hz: number): void => {
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
      world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz), body);
    };
    fixed(0, -1, 0, 30, 1, 30); // 床(上面0)
    fixed(8, 2, 0, 2, 2, 2); // 高さ4の箱
    world.step();
    return world;
  }

  it('床と箱の上面を返し、物の中からは返さない', () => {
    const world = worldWithBox();
    expect(groundBelow(world, 0, 2.5, 0)).toBeCloseTo(0, 3);
    expect(groundBelow(world, 8, 6, 0)).toBeCloseTo(4, 3);
    expect(groundBelow(world, 8, 2.5, 0)).toBeNull();
    world.free();
  });

  it('胴体が障害物に掛かる場所は立てない', () => {
    const world = worldWithBox();
    expect(hasStandingRoom(world, 0, 0, 0)).toBe(true);
    expect(hasStandingRoom(world, 5.8, 0, 0)).toBe(false);
    world.free();
  });
});
