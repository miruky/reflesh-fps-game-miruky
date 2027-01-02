import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeClips, clipRows, PoseTexture } from './skinned-crowd';
import { FALL_STYLES, pickFall, SoldierFall, type FallCause } from './soldier-fall';
import {
  createSoldierInput, SOLDIER_BONE_COUNT, SOLDIER_JOINTS as J, SOLDIER_POSE, SoldierRig, writeSoldierPose,
  type SoldierInput,
} from './soldier-rig';

const DT = 1 / 60;
const { rot, pos } = SOLDIER_POSE;

function checkPose(name: string): void {
  for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1) {
    for (let i = 0; i < 9; i += 1) expect(Number.isFinite(rot[b * 9 + i]!), `${name} 骨${b}`).toBe(true);
    for (let i = 0; i < 3; i += 1) expect(Math.abs(pos[b * 3 + i]!), `${name} 骨${b}の位置`).toBeLessThan(4);
    // 列の長さが1から外れると、体が伸び縮みして見える
    for (let c = 0; c < 3; c += 1) {
      expect(Math.hypot(rot[b * 9 + c]!, rot[b * 9 + 3 + c]!, rot[b * 9 + 6 + c]!), `${name} 骨${b}の長さ`).toBeCloseTo(1, 2);
    }
  }
}

function settle(change: Partial<SoldierInput>, seconds = 1.5): SoldierRig {
  const rig = new SoldierRig();
  const input = Object.assign(createSoldierInput(), { grounded: true }, change);
  rig.reset(input.yaw);
  for (let t = 0; t < seconds; t += DT) rig.update(input, DT);
  return rig;
}

const headTop = (): number => pos[J.HEAD * 3 + 1]! + 0.1;

describe('兵士の動き', () => {
  const cases: Record<string, Partial<SoldierInput>> = {
    立ち: {}, 構え: { aim: 1, combat: 1 }, 走り: { vz: -4 }, 全力: { vz: -6.8, sprint: true }, 後ずさり: { vz: 3, aim: 1 },
    横: { vx: 3.4, aim: 1 }, しゃがみ: { crouch: 1 }, 傾き: { lean: 1, aim: 1 }, 真横を狙う: { aimYaw: 1.9, aimPitch: 0.8, aim: 1 },
    滑り込み: { action: 'slide', actionS: 0.3, actionLenS: 0.72, vz: -8, crouch: 1 },
    跳躍: { action: 'jump', actionS: 0.2, vy: 4, grounded: false }, 落下: { action: 'fall', actionS: 0.5, vy: -7, grounded: false },
    着地: { action: 'land', actionS: 0.05, actionLenS: 0.18 }, 乗り越え: { action: 'vault', actionS: 0.2, actionLenS: 0.5, grounded: false },
    よじ登り: { action: 'climb', actionS: 0.3, actionLenS: 0.9, grounded: false }, 横っ跳び: { action: 'dodge', actionS: 0.1, actionLenS: 0.4, grounded: false, vx: 6 },
    装填: { reload: 0.5 }, 投げ: { thrown: 0.55 }, 近接: { melee: 0.4 },
  };
  it.each(Object.entries(cases))('%s で骨が壊れない', (name, change) => {
    settle(change);
    checkPose(name);
  });

  it('頭の高さが当たり判定に合う', () => {
    settle({ aim: 1, combat: 1 });
    expect(headTop()).toBeGreaterThan(1.55);
    expect(headTop()).toBeLessThan(1.85);
    settle({ crouch: 1, aim: 1, combat: 1 });
    expect(headTop()).toBeGreaterThan(0.98);
    expect(headTop()).toBeLessThan(1.32);
  });

  it.each([['歩き', 1.8], ['走り', 4], ['全力', 6.8]])('%s で、地面に付いた足が滑らない', (_, speed) => {
    const rig = new SoldierRig();
    const input = Object.assign(createSoldierInput(), { grounded: true, vz: -speed, sprint: speed > 5, combat: 1 });
    rig.reset(0);
    for (let t = 0; t < 2; t += DT) rig.update(input, DT);
    const slips: number[] = [];
    let last: number[] | null = null;
    for (let t = 0, z = 0; t < 2; t += DT) {
      rig.update(input, DT);
      z -= speed * DT;
      const now = [0, 1].map((s) => pos[J.FOOT[s as 0 | 1] * 3 + 2]! + z);
      const low = [0, 1].map((s) => pos[J.FOOT[s as 0 | 1] * 3 + 1]! < 0.115);
      if (last) for (const s of [0, 1]) if (low[s]) slips.push(Math.abs(now[s]! - last[s]!) / DT);
      last = now;
    }
    slips.sort((a, b) => a - b);
    expect(slips.length).toBeGreaterThan(10);
    expect(slips[slips.length >> 1]!).toBeLessThan(speed * 0.3);
  });
});

describe('倒れ方', () => {
  const cause: FallCause = { side: 0.3, vr: 0.5, vf: 2, vy: 0, head: false, blast: false, seed: 0.37 };
  function start(style: (typeof FALL_STYLES)[number]): { fall: SoldierFall; poses: PoseTexture } {
    settle({ aim: 1, combat: 1, vz: -2 }, 0.8);
    const poses = new PoseTexture(SOLDIER_BONE_COUNT, 2);
    writeSoldierPose(poses, 0, rot, pos, true);
    const fall = new SoldierFall();
    fall.begin(poses, 0, cause, style, 0);
    return { fall, poses };
  }

  it.each(FALL_STYLES)('%s は壊れずに地面へ落ち着き、何度再生しても同じ形になる', (style) => {
    const { fall, poses } = start(style);
    for (let t = 0; t < 6; t += DT) {
      fall.seek(t);
      fall.write(poses, 1);
      for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1) if (b !== J.PROP) expect(pos[b * 3 + 1]!).toBeGreaterThan(-0.12);
    }
    checkPose(style);
    expect(fall.asleep).toBe(true);
    expect(pos[J.PELVIS * 3 + 1]!).toBeLessThan(0.45);
    const first = poses.data.slice();
    fall.seek(0.2);
    fall.seek(6);
    fall.write(poses, 1);
    expect(poses.data).toEqual(first);
  });

  it('爆風、走っている時、頭、背中で倒れ方が変わる', () => {
    expect(pickFall({ ...cause, blast: true })).toBe('blown');
    expect(pickFall({ ...cause, vf: 6, seed: 0.1 })).toBe('dive');
    const seen = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      for (const side of [0, 1.5, 3.1, -1.5]) for (const head of [false, true]) seen.add(pickFall({ ...cause, vf: 0, side, head, seed: i / 20 }));
    }
    expect(seen.size).toBeGreaterThanOrEqual(7);
  });
});

describe('コマの間のつながり', () => {
  const turn = (a: Float64Array, b: Float64Array, bone: number): number => {
    let trace = 0;
    for (let k = 0; k < 9; k += 1) trace += a[bone * 9 + k]! * b[bone * 9 + k]!;
    return Math.acos(Math.max(-1, Math.min(1, (trace - 1) / 2)));
  };

  it('走る、切り返す、しゃがむ、込める、投げる間に、骨が1コマで裏返らない', () => {
    for (let seed = 0; seed < 6; seed += 1) {
      const rig = new SoldierRig();
      const input = createSoldierInput();
      rig.reset(0);
      let last: Float64Array | null = null;
      for (let t = 0; t < 12; t += DT) {
        const part = Math.floor(t / 1.5) % 8;
        const speed = [6.8, 5, 5, 0, 1.5, 0, 0, 6.8][part]!, way = [0, 1.57, -1.57, 0, 0.8, 0, 0, 3.1][part]!;
        Object.assign(input, {
          combat: 1, yaw: Math.sin(t) * 0.8, aimYaw: Math.sin(t * 2.3) * 1.9, vx: -Math.sin(way) * speed, vz: -Math.cos(way) * speed,
          sprint: part === 0 || part === 7, aim: part === 0 || part >= 5 ? 0 : 1, crouch: part === 3 || part === 4 ? 1 : 0,
          reload: part === 5 ? (t % 1.5) / 1.5 : -1, thrown: part === 6 ? (t % 1.5) / 1.5 : -1,
        });
        rig.update(input, DT);
        if (last && t > 0.5) for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1) if (b !== J.PROP && b !== J.MAG) expect(turn(rot, last, b), `${part} 骨${b} ${t.toFixed(2)}`).toBeLessThan(1.6);
        last = rot.slice();
      }
    }
  });

  it('画面の外を走ってから映っても、足が置いて行かれない', () => {
    for (let n = 0; n < 24; n += 1) {
      const rig = new SoldierRig();
      const input = createSoldierInput();
      rig.reset(0);
      Object.assign(input, { combat: 1, vz: -6.5, sprint: true });
      for (let i = 0; i < 40 + n; i += 1) rig.update(input, DT);
      const away = 0.1 + n * 0.12;
      input.mx = input.my = 0;
      input.mz = -6.5 * away;
      rig.update(input, away);
      let last = rot.slice();
      for (let i = 0; i < 20; i += 1) {
        for (const side of [0, 1]) expect(Math.abs(pos[J.FOOT[side]! * 3 + 2]! - pos[J.PELVIS * 3 + 2]!), `${away} ${i}`).toBeLessThan(0.78);
        input.mz = -6.5 * DT;
        rig.update(input, DT);
        for (let b = 0; b < SOLDIER_BONE_COUNT; b += 1) if (b !== J.PROP && b !== J.MAG) expect(turn(rot, last, b), `${away} 骨${b}`).toBeLessThan(1.2);
        last = rot.slice();
      }
    }
  });

  it('しゃがんだ姿勢から倒れても、腰が跳ね上がらない', () => {
    for (const style of FALL_STYLES) {
      if (style === 'blown') continue;
      settle({ aim: 1, combat: 1, crouch: 1 }, 1.2);
      const poses = new PoseTexture(SOLDIER_BONE_COUNT, 2);
      writeSoldierPose(poses, 0, rot, pos, true);
      const fall = new SoldierFall();
      fall.begin(poses, 0, { side: 0.3, vr: 0, vf: 0, vy: 0, head: false, blast: false, seed: 0.6 }, style, 0);
      let low = 9, rise = 0;
      for (let t = 0.1; t < 4; t += DT) {
        fall.seek(t);
        fall.write(poses, 1);
        low = Math.min(low, pos[J.PELVIS * 3 + 1]!);
        rise = Math.max(rise, pos[J.PELVIS * 3 + 1]! - low);
      }
      expect(rise, style).toBeLessThan(0.3);
    }
  });
});

describe('骨の動きを焼く部品', () => {
  it('アニメの全コマを行に焼き、時刻から前後のコマと混ぜ具合を出す', () => {
    const bone = new THREE.Bone();
    bone.name = 'b';
    const geometry = new THREE.BufferGeometry();
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
    mesh.add(bone);
    mesh.bind(new THREE.Skeleton([bone]));
    const clip = new THREE.AnimationClip('move', 1, [new THREE.VectorKeyframeTrack('b.position', [0, 1], [0, 0, 0, 2, 0, 0])]);
    const { poses, clips } = bakeClips(mesh, mesh, [{ clip, loop: false }, { clip, loop: true }], 10);
    expect(clips.map((c) => [c.firstRow, c.frames])).toEqual([[0, 11], [11, 10]]);
    expect(poses.data[poses.offset(5) + 3]).toBeCloseTo(1, 5);
    const out = [0, 0, 0];
    clipRows(clips[0]!, 0.55, out);
    expect(out[0]).toBe(5);
    expect(out[1]).toBe(6);
    expect(out[2]).toBeCloseTo(0.5, 5);
    clipRows(clips[1]!, 1.95, out);
    expect([out[0], out[1]]).toEqual([20, 11]);
    clipRows(clips[0]!, 9, out);
    expect([out[0], out[1]]).toEqual([10, 10]);
  });
});
