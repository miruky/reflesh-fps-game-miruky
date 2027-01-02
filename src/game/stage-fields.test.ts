import { describe, expect, it } from 'vitest';
import { NavGrid } from './nav';
import { generateStage, type BoxSpec } from './stage';
import { STAGES } from './stages';

const gap = (b: BoxSpec, x: number, z: number): number =>
  Math.hypot(Math.max(0, Math.abs(b.x - x) - b.w / 2), Math.max(0, Math.abs(b.z - z) - b.d / 2));

describe('空き地に足した家と遮蔽物', () => {
  const stages = STAGES.filter((s) => s.id !== 'renshujo');

  it('湧き位置から離れていて、どの湧き位置からも全部の家の中へ歩いて行ける', () => {
    for (const def of stages) {
      const layout = generateStage(def);
      const added = layout.boxes.filter((b) => b.field && b.y + b.h / 2 > 0.3);
      expect(added.length, def.id).toBeGreaterThan(50);
      const nav = new NavGrid(layout.boxes, def.size);
      const [sx, , sz] = layout.playerSpawns[0]!;
      for (const [x, , z] of [...layout.playerSpawns, ...layout.botSpawns]) {
        expect(Math.min(...added.map((b) => gap(b, x, z))), `${def.id} ${x},${z}`).toBeGreaterThan(3);
      }
      for (const h of layout.housePlacements) {
        const inside: Array<[number, number]> = [];
        for (let x = h.cx - h.width / 2 + 1; x < h.cx + h.width / 2; x += 1) {
          for (let z = h.cz - h.depth / 2 + 1; z < h.cz + h.depth / 2; z += 1) if (nav.isFree(x, z)) inside.push([x, z]);
        }
        expect(inside.length, `${def.id} ${h.cx},${h.cz}`).toBeGreaterThan(0);
        expect(inside.every(([x, z]) => nav.reachable(x, z, sx, sz)), `${def.id} ${h.cx},${h.cz}`).toBe(true);
      }
    }
  });

  it('同じ面はいつも同じ並びになる', () => {
    const def = stages[1]!;
    expect(generateStage(def).boxes).toEqual(generateStage(def).boxes);
  });
});
