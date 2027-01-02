import { describe, expect, it } from 'vitest';
import { ChaseNav, NavGrid, type NavBox, type NavPoint } from './nav';

const wall: NavBox = { x: 0, y: 1.5, z: 0, w: 40, h: 3, d: 2 };

/** 経由点を追って歩かせ、壁の中を通らずに目標へ着くかを返す */
function walk(nav: NavGrid, from: NavPoint, goal: NavPoint, box: NavBox): boolean {
  const p = { ...from };
  for (let i = 0; i < 2000; i += 1) {
    const to = nav.waypoint(p.x, p.z, goal.x, goal.z) ?? goal;
    const d = Math.hypot(to.x - p.x, to.z - p.z);
    const step = Math.min(0.25, d);
    if (d > 0) {
      p.x += ((to.x - p.x) / d) * step;
      p.z += ((to.z - p.z) / d) * step;
    }
    if (Math.abs(p.x - box.x) < box.w / 2 && Math.abs(p.z - box.z) < box.d / 2) return false;
    if (Math.hypot(goal.x - p.x, goal.z - p.z) < 0.5) return true;
  }
  return false;
}

describe('NavGrid', () => {
  const nav = new NavGrid([wall], 100);

  it('長い壁の裏の目標へ、壁を通らずに回り込む', () => {
    expect(walk(nav, { x: 0, z: 10 }, { x: 0, z: -10 }, wall)).toBe(true);
  });

  it('何回かに分けて探しても、まとめて探した道と同じになる', () => {
    const fine = new NavGrid([wall], 100, 0.55, 1.4, 1);
    const watcher = { x: 30, z: -5, fx: 0, fz: 1 };
    const style = { seed: 9, spread: 1.2, watcher, maxNodes: 2400 };
    const whole = new Float32Array(80);
    const n = fine.findPath(0, 10, 0, -10, whole, style);
    const parts = new Float32Array(80);
    expect(fine.beginPath(0, 10, 0, -10, style)).toBe(true);
    let steps = 0;
    while (!fine.stepPath(50)) {
      steps += 1;
      watcher.x -= 5; // 探している間に相手が動いても、始めた時の位置で通す
    }
    expect(steps).toBeGreaterThan(3);
    expect(fine.endPath(parts)).toBe(n);
    expect(parts).toEqual(whole);
  });

  it('見通せる目標は直接向かう(経由点なし)', () => {
    expect(nav.waypoint(0, 10, 10, 10)).toBeNull();
  });

  it('壁に塞がれた目標は最寄りの空きへ向かう', () => {
    expect(nav.isFree(0, 0)).toBe(false);
    expect(nav.waypoint(30, 20, 0, 0)).not.toBeNull();
  });

  it('跨げる低い箱と頭上の箱は壁にしない', () => {
    const open = new NavGrid(
      [
        { x: 0, y: 0.15, z: 0, w: 40, h: 0.3, d: 2 },
        { x: 0, y: 3, z: 10, w: 40, h: 1, d: 2 },
      ],
      100,
    );
    expect(open.isFree(0, 0)).toBe(true);
    expect(open.isFree(0, 10)).toBe(true);
  });

  it('距離場は要る所までしか広げず、後から遠くで聞いても同じ答えを返す', () => {
    const maze: NavBox[] = Array.from({ length: 9 }, (_, i) => ({
      x: i % 2 === 0 ? -8 : 8,
      y: 1.5,
      z: i * 10 - 40,
      w: 84,
      h: 3,
      d: 2,
    }));
    const warm = new NavGrid(maze, 100);
    // 近い所から順に聞いて場を少しずつ広げた格子と、毎回作り直した格子を比べる
    for (let z = 44; z >= -44; z -= 4) {
      const fresh = new NavGrid(maze, 100);
      for (const x of [-46, -20, 3, 30, 46]) {
        expect(warm.waypoint(x, z, 20, 45)).toEqual(fresh.waypoint(x, z, 20, 45));
      }
    }
    // 先に全部広げておいた格子とも同じ
    const ready = new NavGrid(maze, 100);
    ready.prepare(20, 45);
    expect(ready.waypoint(3, -44, 20, 45)).toEqual(warm.waypoint(3, -44, 20, 45));
  });

  it('囲われた場所は到達できない', () => {
    const cage = new NavGrid(
      [
        { x: 0, y: 1.5, z: -6, w: 14, h: 3, d: 2 },
        { x: 0, y: 1.5, z: 6, w: 14, h: 3, d: 2 },
        { x: -6, y: 1.5, z: 0, w: 2, h: 3, d: 14 },
        { x: 6, y: 1.5, z: 0, w: 2, h: 3, d: 14 },
      ],
      100,
    );
    expect(cage.reachable(30, 30, 0, 0)).toBe(false);
    expect(cage.reachable(30, 30, -30, -30)).toBe(true);
  });

  it('建物に埋まった拠点は入れる場所へ寄せ、開けた拠点は動かさない', () => {
    const building = new NavGrid([{ x: 0, y: 2, z: 0, w: 12, h: 4, d: 12 }], 100);
    const from = { x: 40, z: 40 };
    const moved = building.openSpot(0, 0, 3.5, from);
    expect(Math.max(Math.abs(moved.x), Math.abs(moved.z))).toBeGreaterThan(6);
    expect(building.openSpot(25, -25, 3.5, from)).toEqual({ x: 25, z: -25 });
  });
});

describe('ChaseNav', () => {
  const container: NavBox = { x: 0, y: 1.6, z: 0, w: 8, h: 3.2, d: 6 };
  const nav = new ChaseNav([container], 100, 2.3);

  it('相手が地上にいる間は、登れない高さの箱を回り込む', () => {
    nav.standAt(0);
    expect(nav.climbTopY).toBeUndefined();
    expect(nav.waypoint(0, 12, 0, -12, 0)).not.toBeNull();
  });

  it('相手が箱の上に立ったら、まっすぐ向かって登れる高さを返す', () => {
    nav.standAt(3.2);
    expect(nav.climbTopY).toBeGreaterThanOrEqual(3.2);
    expect(nav.waypoint(0, 12, 0, 0, 1)).toBeNull();
  });

  it('地上へ降りたら元に戻る', () => {
    nav.standAt(3.2);
    nav.standAt(0);
    expect(nav.climbTopY).toBeUndefined();
    expect(nav.waypoint(0, 12, 0, -12, 2)).not.toBeNull();
  });
});
