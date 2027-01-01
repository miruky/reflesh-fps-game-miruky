import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SoundKit } from '../core/audio';
import { Player, type MoveInput } from './player';

beforeAll(async () => {
  await RAPIER.init();
});

const DT = 1 / 60;
const sounds = new Proxy({}, { get: () => () => {} }) as unknown as SoundKit;
const input = (over: Partial<MoveInput> = {}): MoveInput => ({
  x: 0, z: 0, jumpPressed: false, crouch: false, crouchPressed: false, sprint: false, lean: 0, ...over,
});

// [中心x, y, z, 幅, 高さ, 奥行き]
type Cuboid = readonly [number, number, number, number, number, number];

function worldOf(cuboids: readonly Cuboid[]): RAPIER.World {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  for (const [x, y, z, w, h, d] of cuboids) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z),
      world.createRigidBody(RAPIER.RigidBodyDesc.fixed()),
    );
  }
  world.step();
  return world;
}

const floor = (half: number): Cuboid => [0, -1, 0, half * 2 + 2, 2, half * 2 + 2];
const feet = (player: Player): number => player.position.y - 0.95;

describe('よじ登りの登り先', () => {
  // 高さ3.2mの壁の手前で、足元1.9mの空中から前へ進む
  const wall: Cuboid = [0, 1.6, -2, 10, 3.2, 1];
  const mantlesAt = (extra: readonly Cuboid[]): boolean => {
    const world = worldOf([floor(30), wall, ...extra]);
    const player = new Player(world, new THREE.Vector3(0, 1.9, -1));
    world.step();
    player.update(DT, input({ z: 1 }), 0, sounds);
    return player.mantling;
  };

  it('上に床板があって体が入らない場所へは登らない', () => {
    // 下面4.5mの床板。壁の上端との隙間は1.3m
    expect(mantlesAt([[0, 4.75, -2.6, 10, 0.5, 2]])).toBe(false);
  });

  it('天井が無ければ登る', () => {
    expect(mantlesAt([])).toBe(true);
  });
});

describe('ステージの外周', () => {
  const half = 60;
  const boundary: readonly Cuboid[] = [
    [0, 12, -(half + 0.5), half * 2 + 2, 24, 1],
    [0, 12, half + 0.5, half * 2 + 2, 24, 1],
    [-(half + 0.5), 12, 0, 1, 24, half * 2 + 2],
    [half + 0.5, 12, 0, 1, 24, half * 2 + 2],
  ];

  it('外周の壁では壁走りできず、跳び続けても外へ出ない', () => {
    let farthest = 0;
    let wallRan = false;
    for (const yawIn of [0, 15, 30, 45]) {
      for (const wait of [2, 6, 12]) {
        const world = worldOf([floor(half), ...boundary]);
        const player = new Player(world, new THREE.Vector3(half - 1, 0, half - 5), { boundsHalf: half });
        let onWall = 0;
        for (let i = 0; i < 60 * 9; i += 1) {
          player.yaw = -(yawIn * Math.PI) / 180;
          let jumpPressed = i === 15;
          if (player.wallRunning) {
            wallRan = true;
            onWall += 1;
            if (onWall === wait) { jumpPressed = true; onWall = 0; }
          } else onWall = 0;
          player.update(DT, input({ x: 1, z: 1, sprint: true, jumpPressed }), 0, sounds);
          world.step();
          farthest = Math.max(farthest, Math.abs(player.position.x), Math.abs(player.position.z));
        }
      }
    }
    expect(farthest).toBeLessThanOrEqual(half - 0.35);
    expect(wallRan).toBe(false);
  });

  it('外周でない壁では壁走りできる', () => {
    const world = worldOf([floor(half), [2, 6, 0, 1, 12, 80], ...boundary]);
    const player = new Player(world, new THREE.Vector3(1, 0, 30), { boundsHalf: half });
    let wallRan = false;
    for (let i = 0; i < 180; i += 1) {
      player.yaw = -0.3;
      player.update(DT, input({ z: 1, sprint: true, jumpPressed: i === 20 }), 0, sounds);
      world.step();
      wallRan ||= player.wallRunning;
    }
    expect(wallRan).toBe(true);
  });
});

describe('落下の救済', () => {
  it('40mの足場から歩いて降りると、途中で戻されず地面に着く', () => {
    const world = worldOf([floor(40), [0, 40, 0, 6, 1, 6]]);
    const player = new Player(world, new THREE.Vector3(0, 40.5, 0));
    let highestAfterDrop = 0;
    let dropped = false;
    for (let i = 0; i < 60 * 6; i += 1) {
      player.update(DT, input({ z: 1 }), 0, sounds);
      world.step();
      if (feet(player) < 10) dropped = true;
      if (dropped) highestAfterDrop = Math.max(highestAfterDrop, feet(player));
    }
    expect(dropped).toBe(true);
    expect(highestAfterDrop).toBeLessThan(10);
    expect(feet(player)).toBeLessThan(0.2);
  });

  it('床の無い所へ落ちたら、直前に立っていた場所へ戻る', () => {
    const world = worldOf([[0, -1, 0, 6, 2, 6]]);
    const player = new Player(world, new THREE.Vector3(0, 0, 0));
    let lowest = 0;
    let returned = false;
    for (let i = 0; i < 60 * 5; i += 1) {
      player.update(DT, input({ z: lowest < -6 ? 0 : 1 }), 0, sounds);
      world.step();
      lowest = Math.min(lowest, feet(player));
      returned ||= lowest < -6 && feet(player) > -0.2;
    }
    expect(returned).toBe(true);
    expect(lowest).toBeGreaterThan(-9);
  });
});
