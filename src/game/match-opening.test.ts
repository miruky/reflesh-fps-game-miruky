import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { pickSignaller, runOutTo, squadSpot } from './match-opening';

const V = THREE.Vector3;
const mate = (uid: number, x: number, z: number, alive = true): { uid: number; alive: boolean; position: THREE.Vector3 } => ({ uid, alive, position: new V(x, 0, z) });

describe('始まりの仲間の並び', () => {
  it.each([0, 0.7, Math.PI / 2, -2.2])('向き %d でも、全員がプレイヤーの前に、重ならずに並ぶ', (yaw) => {
    const spawn = new V(10, 0, -4);
    const spots = [0, 1, 2, 3, 4].map((i) => squadSpot(i, spawn, yaw)!);
    for (const at of spots) {
      const ahead = (at.x - spawn.x) * -Math.sin(yaw) + (at.z - spawn.z) * -Math.cos(yaw);
      expect(ahead).toBeGreaterThan(2);
    }
    for (let i = 0; i < spots.length; i += 1) for (let j = i + 1; j < spots.length; j += 1) expect(spots[i]!.distanceTo(spots[j]!)).toBeGreaterThan(1.2);
    expect(squadSpot(5, spawn, yaw)).toBeNull();
  });

  it('走っていく先は、今より前で、横の開きが同じ側', () => {
    const player = new V(3, 0, 5);
    for (const yaw of [0, 1.1, -2]) {
      const from = squadSpot(0, player, yaw)!;
      const to = runOutTo(from, player, yaw, (_f, _d, max) => max);
      const local = (p: THREE.Vector3): [number, number] => {
        const dx = p.x - player.x, dz = p.z - player.z;
        return [dx * Math.cos(yaw) - dz * Math.sin(yaw), -dx * Math.sin(yaw) - dz * Math.cos(yaw)];
      };
      expect(local(to)[1]).toBeCloseTo(24);
      expect(local(to)[0]).toBeCloseTo(local(from)[0] * 1.25);
    }
  });

  it('壁があれば手前で止まり、すぐ前が壁なら動かない', () => {
    const player = new V(0, 0, 0);
    const from = squadSpot(0, player, 0)!;
    const short = runOutTo(from, player, 0, () => 12);
    expect(short.distanceTo(from)).toBeCloseTo(10);
    expect(short.z).toBeLessThan(from.z);
    expect(runOutTo(from, player, 0, () => 1).distanceTo(from)).toBe(0);
  });
});

describe('合図を出す仲間', () => {
  const eye = new V(0, 1.6, 0);
  it('前にいて近い者を選び、後ろ、遠い者、倒れた者は選ばない', () => {
    expect(pickSignaller(eye, 0, [mate(1, 0, 6), mate(2, -1, -40), mate(3, -1, -5, false)])).toBeNull();
    expect(pickSignaller(eye, 0, [mate(1, -1, -9), mate(2, -1, -5)])?.uid).toBe(2);
  });
  it('銃で隠れる右より、左の者を先に選ぶ', () => {
    expect(pickSignaller(eye, 0, [mate(1, 2, -5), mate(2, -2, -6)])?.uid).toBe(2);
  });
});
