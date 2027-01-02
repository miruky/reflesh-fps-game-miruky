import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { generateStage } from '../../game/stage';
import { STAGES } from '../../game/stages';
import { CellGrid, ContactShade, dressArchitecture } from './architecture';
import { SolidField } from './architecture-boxes';
import { makeKit } from './architecture-kit';
import { buildWorld } from './build-world';
import { WireSink } from './wires';
import { dressSpans } from './architecture-spans';
import { stageArtFor } from './stage-art';

const snowy = (art: ReturnType<typeof stageArtFor>): boolean => art.ground.surface === 'snow' || art.groundAlt.surface === 'snow';

function dress(id: string): { field: SolidField; grid: CellGrid } {
  const stage = STAGES.find((s) => s.id === id)!;
  const layout = generateStage(stage);
  const field = new SolidField(layout.boxes, [...layout.districtPlacements, ...layout.housePlacements], layout.landmarkPlacements, stage.seed);
  const art = stageArtFor(stage);
  const grid = new CellGrid();
  dressArchitecture(field, makeKit(art, snowy(art)), grid, new ContactShade(), { skip: new Set(), seed: stage.seed });
  return { field, grid };
}

/** 同じ平面で同じ向きに重なる、明るさの違う四角。どちらが手前か決まらず、動くとちらつく */
function clashes(id: string): string[] {
  const stage = STAGES.find((s) => s.id === id)!;
  const m = new THREE.MeshStandardMaterial();
  const materials = { opaque: m, cutout: m, window: m, cutoutInstanced: m, cutoutDepth: new THREE.MeshDepthMaterial() };
  const { root } = buildWorld({ stage, layout: generateStage(stage), tier: 'high', art: stageArtFor(stage), materials: materials as never });
  interface Quad { min: number[]; max: number[]; tone: number; far: boolean }
  const planes = new Map<string, Quad[]>();
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !/^world:(base|far)/.test(o.name)) return;
    const { index, attributes: { position, normal, color } } = (o as THREE.Mesh).geometry;
    if (!index || !position || !normal || !color) return;
    for (let t = 0; t + 5 < index.count; t += 6) {
      const ids = [0, 1, 2, 3, 4, 5].map((k) => index.getX(t + k));
      const at = ids.map((i) => [position.getX(i), position.getY(i), position.getZ(i)]);
      const n = [normal.getX(ids[0]!), normal.getY(ids[0]!), normal.getZ(ids[0]!)];
      const axis = n.findIndex((c) => Math.abs(c) > 0.999);
      if (axis !== 0 && axis !== 2) continue;
      const min = [0, 1, 2].map((k) => Math.min(...at.map((p) => p[k]!)));
      const max = [0, 1, 2].map((k) => Math.max(...at.map((p) => p[k]!)));
      // 軸にそった四角だけを見る
      if (max[axis]! - min[axis]! > 1e-3 || at.some((p) => p.some((c, k) => c - min[k]! > 1e-3 && max[k]! - c > 1e-3))) continue;
      const key = `${axis}${Math.sign(n[axis]!)}:${Math.round(min[axis]! * 200)}`;
      const list = planes.get(key) ?? [];
      if (list.length === 0) planes.set(key, list);
      list.push({ min, max, tone: color.getX(ids[0]!) + color.getY(ids[0]!) + color.getZ(ids[0]!), far: o.name.startsWith('world:far') });
    }
  });
  const found: string[] = [];
  for (const [key, list] of planes) {
    const [u, v] = key.startsWith('0') ? [2, 1] : [0, 1];
    list.sort((a, b) => a.min[u]! - b.min[u]!);
    list.forEach((a, i) => {
      for (let j = i + 1; j < list.length && list[j]!.min[u]! < a.max[u]!; j += 1) {
        const b = list[j]!;
        const area = (Math.min(a.max[u]!, b.max[u]!) - b.min[u]!) * Math.max(0, Math.min(a.max[v]!, b.max[v]!) - Math.max(a.min[v]!, b.min[v]!));
        if (area < (a.far ? 20 : 0.4) || Math.max(a.tone, b.tone) < Math.min(a.tone, b.tone) * (a.far ? 1.15 : 1.35)) continue;
        found.push(`${key} ${area.toFixed(1)}㎡ ${b.min.map((c) => c.toFixed(1)).join(',')}`);
      }
    });
  }
  return found;
}

describe('当たり判定の箱から組み立てる建物', () => {
  it.each(STAGES.map((s) => s.id))('%s: 人の背より低い形は、判定の面から12cmより外へ出ない', (id) => {
    const { field, grid } = dress(id);
    const over = (x: number, y: number, z: number): number => {
      let best = Infinity;
      for (const s of field.solids) {
        const dx = Math.max(s.x0 - x, 0, x - s.x1);
        const dy = Math.max(s.y0 - y, 0, y - s.y1);
        const dz = Math.max(s.z0 - z, 0, z - s.z1);
        best = Math.min(best, Math.hypot(dx, dy, dz));
        if (best < 0.12) break;
      }
      return best;
    };
    let worst = 0;
    let at = '';
    for (const { cell } of grid.cells.values()) {
      for (const sink of [cell.base, cell.detail, cell.glass, cell.glow]) {
        // 全部の頂点を見ると遅いので間引く
        for (let i = 0; i < sink.verts; i += 29) {
          const x = sink.pos[i * 3]!;
          const y = sink.pos[i * 3 + 1]!;
          const z = sink.pos[i * 3 + 2]!;
          // 足場の上の空間は、その足場からの高さで見る
          if (y > 2.2 || y < 0.05) continue;
          const d = over(x, y, z);
          if (d > worst) { worst = d; at = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`; }
        }
      }
    }
    expect(worst, at).toBeLessThanOrEqual(0.145);
  });

  it('全ステージに外から見える面があり、渡した線は頭より高い', () => {
    for (const stage of STAGES) {
      const layout = generateStage(stage);
      const field = new SolidField(layout.boxes, [...layout.districtPlacements, ...layout.housePlacements], layout.landmarkPlacements, stage.seed);
      const art = stageArtFor(stage);
      const kit = makeKit(art, snowy(art));
      const grid = new CellGrid();
      const wires = new WireSink();
      dressSpans(field, kit, grid, stage.seed, stage.size / 2, wires);
      const lines = wires.mesh()?.geometry;
      lines?.computeBoundingBox();
      let low = lines?.boundingBox?.min.y ?? Infinity;
      for (const { cell } of grid.cells.values()) {
        for (const sink of [cell.base, cell.detail, cell.glow]) {
          for (let i = 0; i < sink.verts; i += 1) low = Math.min(low, sink.pos[i * 3 + 1]!);
        }
      }
      expect(low, stage.id).toBeGreaterThan(2.6);
    }
  });

  it.each(['nakaniwa', 'kohan', 'koushou', 'z01'])('%s: 明るさの違う面どうしが、同じ平面で大きく重ならない', (id) => {
    expect(clashes(id)).toEqual([]);
  });
});
