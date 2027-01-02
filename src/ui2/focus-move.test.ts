import { describe, expect, it } from 'vitest';
import { nextInDirection, type Box } from './focus-move';

const box = (left: number, top: number, w = 100, h = 40): Box => ({ left, top, right: left + w, bottom: top + h });

describe('矢印キーの移動先', () => {
  // 0 1 2 / 3 4 5 の格子
  const grid = [box(0, 0), box(120, 0), box(240, 0), box(0, 60), box(120, 60), box(240, 60)];

  it('格子の中を上下左右へ1つずつ動く', () => {
    expect(nextInDirection(grid[1]!, grid, 'right')).toBe(2);
    expect(nextInDirection(grid[1]!, grid, 'left')).toBe(0);
    expect(nextInDirection(grid[1]!, grid, 'down')).toBe(4);
    expect(nextInDirection(grid[4]!, grid, 'up')).toBe(1);
  });

  it('端の先には何も無い', () => {
    expect(nextInDirection(grid[2]!, grid, 'right')).toBe(-1);
    expect(nextInDirection(grid[0]!, grid, 'up')).toBe(-1);
  });

  it('少し遠くても、同じ列にある物を選ぶ', () => {
    const list = [box(0, 200), box(300, 80)];
    expect(nextInDirection(box(0, 0), list, 'down')).toBe(0);
  });

  it('幅の違う行へも移れる', () => {
    const wide = box(0, 120, 340, 90);
    expect(nextInDirection(grid[5]!, [...grid, wide], 'down')).toBe(6);
  });
});
