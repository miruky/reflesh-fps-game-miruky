import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { generateStage } from '../../game/stage';
import { STAGES } from '../../game/stages';
import { CellGrid, OpenCells } from './architecture';
import { SolidField } from './architecture-boxes';
import { dressGroves } from './architecture-groves';
import { makeKit } from './architecture-kit';
import { dressMasts } from './architecture-masts';
import { Face, frameAt, MeshSink } from './architecture-mesh';
import { buildDecals } from './decals';
import { buildGroundMap } from './ground-map';
import { dressGround } from './groundworks';
import { findPools } from './pools';
import { OpenGround } from './props-space';
import { propThemeFor } from './props-themes';
import { stageArtFor } from './stage-art';
import { rasterizeStage } from './stage-map';
import { WireSink } from './wires';

const IDS = ['tanada', 'z07', 'koushou', 'chikurin', 'takadai', 'setsugen', 'z05'];

function scene(id: string) {
  const stage = STAGES.find((s) => s.id === id)!;
  const layout = generateStage(stage);
  const art = stageArtFor(stage);
  const field = new SolidField(layout.boxes, [...layout.districtPlacements, ...layout.housePlacements], layout.landmarkPlacements, stage.seed);
  const map = buildGroundMap(layout, rasterizeStage(layout.boxes, stage.size), stage.size, art, stage.seed);
  const grid = new CellGrid();
  return { stage, layout, field, map, grid, kit: makeKit(art, art.ground.surface === 'snow' || art.groundAlt.surface === 'snow') };
}

function* points(sink: MeshSink): Generator<[number, number, number]> {
  for (let i = 0; i < sink.verts; i += 1) yield [sink.pos[i * 3]!, sink.pos[i * 3 + 1]!, sink.pos[i * 3 + 2]!];
}

describe.each(IDS)('%s の広場に足した物', (id) => {
  const { stage, layout, field, map, grid, kit } = scene(id);

  it('地面の物は足首より低い。隠れられそうに見える高さにしない', () => {
    const open = new OpenCells(grid);
    dressGround(layout.boxes, map.roads, map.pools, kit, open, stage);
    let top = 0;
    for (const [, y] of points(open.solid)) top = Math.max(top, y);
    expect(top).toBeGreaterThan(0);
    expect(top).toBeLessThan(0.22);
  });

  it('柱は、体が届かないほど遮蔽物の際に立つ', () => {
    const open = new OpenCells(grid);
    expect(dressMasts(field, kit, open, stage, new WireSink())).toBeGreaterThan(5);
    for (const [x, y, z] of points(open.solid)) {
      if (y > 2.3) continue;
      const gap = Math.min(...field.near(x - 1, z - 1, x + 1, z + 1).filter((s) => s.y1 > 1).map((s) => Math.hypot(Math.max(s.x0 - x, x - s.x1, 0), Math.max(s.z0 - z, z - s.z1, 0))));
      expect(gap).toBeLessThan(0.36);
    }
  });
});

it('竹の葉は、撃ち合う目の高さまで下りない', () => {
  const { stage, field, kit, grid } = scene('chikurin');
  const open = new OpenCells(grid);
  expect(dressGroves(field, kit, open, stage)).toBeGreaterThan(40);
  expect(open.leaf.verts).toBeGreaterThan(0);
  for (const [, y] of points(open.leaf)) expect(y).toBeGreaterThan(2.1);
});

it('水は道の上にも箱の下にも溜めず、同じステージなら同じ場所になる', () => {
  const { stage, layout, map } = scene('tanada');
  const pools = findPools(layout.boxes, map.roads, stage.id, stage.size, stage.seed);
  expect(pools).toEqual(map.pools);
  expect(pools.length).toBeGreaterThan(10);
  const ground = new OpenGround(layout.boxes, stage.size / 2);
  for (const p of pools) {
    expect(ground.free(p.x, p.z, 0.5)).toBe(true);
    for (const r of map.roads) expect(Math.abs((r.axis === 'x' ? p.z : p.x) - r.center)).toBeGreaterThan(r.half);
  }
});

it('舗装の継ぎ当て(ほぼ黒い四角)は、アスファルトの地面にだけ敷く', () => {
  const { stage, layout, map } = scene('z02');
  const ground = new OpenGround(layout.boxes, stage.size / 2);
  const decals = buildDecals({
    stage, boxes: layout.boxes, propPlacements: layout.propPlacements, theme: propThemeFor(stage.id), ground, roads: map.roads,
    hardness: () => 1, spots: [], feet: [], owns: () => false, ownerOf: () => undefined,
  }, new THREE.Texture(), 0);
  const at = decals.mesh.geometry.getAttribute('position');
  const uv = decals.mesh.geometry.getAttribute('uv');
  let found = 0;
  for (let i = 0; i < at.count; i += 4) {
    const [u, v] = [uv.getX(i) * 2048, uv.getY(i + 2) * 2048];
    if (Math.abs(u - 257) > 1 || Math.abs(v - 1281) > 1) continue;
    found += 1;
    const x = (at.getX(i) + at.getX(i + 2)) / 2;
    const z = (at.getZ(i) + at.getZ(i + 2)) / 2;
    // z02 の地面は石畳で、アスファルトなのは道だけ
    expect(map.roads.some((r) => Math.abs((r.axis === 'x' ? z : x) - r.center) < r.half)).toBe(true);
    expect(at.getY(i)).toBeLessThan(0.05);
  }
  expect(found).toBeGreaterThan(0);
});

it('場内から見える面は1つも抜かない。抜くのは外を向いた面だけ', () => {
  const half = 50;
  const top = 90;
  const sink = new MeshSink();
  const paint = makeKit(stageArtFor(STAGES[0]!), false).paints.wall;
  // 場外に向きの違う箱を並べる。高い箱の上面と、低い箱の上面も入る
  for (let i = 0; i < 40; i += 1) {
    const a = i * 0.7;
    const f = frameAt(Math.cos(a) * (80 + i), Math.sin(a) * (80 + i), Math.cos(i * 1.9), Math.sin(i * 1.9));
    sink.box(f, -6, 0, -5, 6, 6 + i * 3, 5, paint, Face.All);
  }
  const read = (): { key: string; seen: boolean }[] => Array.from({ length: sink.indices / 3 }, (_, t) => {
    const ids = [0, 1, 2].map((k) => sink.idx[t * 3 + k]!);
    const [p, q, r] = ids.map((v) => new THREE.Vector3(...[0, 1, 2].map((k) => sink.pos[v * 3 + k]!) as [number, number, number])) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const n = q.clone().sub(p).cross(r.clone().sub(p));
    let seen = false;
    for (let x = -half; x <= half; x += 10) for (let z = -half; z <= half; z += 10) for (const y of [0, 1.6, 30, top]) seen ||= n.dot(new THREE.Vector3(x, y, z).sub(p)) > 1e-3;
    return { key: ids.join(), seen };
  });
  const before = read();
  sink.dropUnseen(half, top);
  const kept = new Set(read().map((t) => t.key));
  for (const t of before) if (t.seen) expect(kept.has(t.key)).toBe(true);
  expect(kept.size).toBeLessThan(before.length * 0.8);
});
