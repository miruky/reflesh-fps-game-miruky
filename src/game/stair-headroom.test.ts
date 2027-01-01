import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { SoundKit } from '../core/audio';
import { Player } from './player';
import { carveStairHeadroom } from './stair-headroom';
import { generateStage, type BoxSpec } from './stage';
import { STAGES } from './stages';

beforeAll(async () => {
  await RAPIER.init();
});

const box = (x: number, y: number, z: number, w: number, h: number, d: number, over: Partial<BoxSpec> = {}): BoxSpec => ({
  x, y, z, w, h, d, color: '#888888', emissive: false, district: 'arena', ...over,
});

// +x へ登る12段の階段(上面 3.6m)
const stair = Array.from({ length: 12 }, (_, i) => box(i * 0.8, i * 0.3 + 0.15, 0, 0.8, 0.3, 2, { stairFlight: 'a' }));

describe('carveStairHeadroom', () => {
  const carve = (...others: BoxSpec[]) => carveStairHeadroom([...stair, ...others]).slice(stair.length);
  const covers = (boxes: readonly BoxSpec[], x: number, y: number, z: number) =>
    boxes.some((b) => Math.abs(x - b.x) < b.w / 2 && Math.abs(y - b.y) < b.h / 2 && Math.abs(z - b.z) < b.d / 2);

  it('段の上の床板を抜き、段の外は残す', () => {
    const slab = box(5, 4, 0, 20, 0.5, 10);
    const pieces = carve(slab);
    expect(covers(pieces, 5, 4, 0)).toBe(false);
    expect(covers(pieces, 5, 4, 3)).toBe(true);
    expect(covers(pieces, 13, 4, 0)).toBe(true);
    expect(pieces.every((piece) => piece.carved?.original.w === 20)).toBe(true);
  });

  it('通り道を横切る厚い壁は、頭の高さだけ開けて上下を残す', () => {
    const pieces = carve(box(4, 9, 0, 1, 18, 8));
    expect(covers(pieces, 4, 3, 0)).toBe(false);
    expect(covers(pieces, 4, 0.5, 0)).toBe(true);
    expect(covers(pieces, 4, 8, 0)).toBe(true);
  });

  it('段の端に沿うだけの壁と、別の建物の床は切らない', () => {
    const wall = box(5, 5, -1.3, 20, 10, 1);
    const other = box(5, 4, 0, 20, 0.5, 10, { district: 'hangar' });
    expect(carve(wall, other)).toEqual([wall, other]);
  });
});

describe('全ステージの階段', () => {
  const DT = 1 / 60;
  const sounds = new Proxy({}, { get: () => () => {} }) as unknown as SoundKit;

  // 段の中央を前進だけで登り、到達した足元の高さを返す
  function climb(boxes: readonly BoxSpec[], steps: readonly BoxSpec[]): number {
    const first = steps[0]!;
    const last = steps[steps.length - 1]!;
    const length = Math.hypot(last.x - first.x, last.z - first.z);
    const ux = (last.x - first.x) / length;
    const uz = (last.z - first.z) / length;
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const add = (x: number, y: number, z: number, w: number, h: number, d: number) =>
      world.createCollider(RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2).setTranslation(x, y, z));
    add(first.x, -1, first.z, 200, 2, 200);
    for (const b of boxes) {
      const near = Math.abs(b.x - first.x) - b.w / 2 < 40 && Math.abs(b.z - first.z) - b.d / 2 < 40;
      if (near && !b.legacyHorizon) add(b.x, b.y, b.z, b.w, b.h, b.d);
    }
    world.step();
    const upper = first.y > 3; // 2本目以降は下の階の床から始まる
    const back = upper ? 0 : 1.2;
    const player = new Player(world, new THREE.Vector3(
      first.x - ux * back, (upper ? first.y + 0.2 : 0.3) + 0.05, first.z - uz * back,
    ));
    let highest = 0;
    let along = -Infinity;
    let stalled = 0;
    for (let i = 0; i < 420; i += 1) {
      const p = player.position;
      const lateral = (p.x - first.x) * -uz + (p.z - first.z) * ux;
      player.yaw = Math.atan2(-(ux + uz * lateral * 0.8), -(uz - ux * lateral * 0.8));
      const reached = (p.x - first.x) * ux + (p.z - first.z) * uz;
      if (reached > along + 0.01) { along = reached; stalled = 0; } else stalled += 1;
      if (stalled > 60 || reached > length + 0.9) break;
      player.update(DT, { x: 0, z: 1, jumpPressed: false, crouch: false, crouchPressed: false, sprint: false, lean: 0 }, 0, sounds);
      world.step();
      if (player.grounded) highest = Math.max(highest, player.position.y - 0.95);
    }
    world.free();
    return highest;
  }

  it('どの階段も、歩くだけで上端まで登れる', () => {
    const blocked: string[] = [];
    let flights = 0;
    for (const def of STAGES) {
      const { boxes } = generateStage(def);
      const byFlight = new Map<string, BoxSpec[]>();
      for (const b of boxes) {
        if (b.stairFlight) byFlight.set(b.stairFlight, [...(byFlight.get(b.stairFlight) ?? []), b]);
      }
      for (const [id, steps] of byFlight) {
        flights += 1;
        const top = steps[steps.length - 1]!.y + 0.15;
        const reached = climb(boxes, steps);
        if (reached < top - 0.05) blocked.push(`${def.id} ${id} ${reached.toFixed(2)}/${top.toFixed(2)}`);
      }
    }
    expect(flights).toBeGreaterThan(50);
    expect(blocked).toEqual([]);
  }, 60_000);
});
