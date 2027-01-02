// @ts-expect-error 実行は node だが、@types/node は入れていない
import { readFileSync } from 'node:fs';
// @ts-expect-error 上と同じ理由
import { gunzipSync } from 'node:zlib';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildProp, generateStage, type BoxSpec, type PropKind, type PropPlacement } from '../../game/stage';
import { STAGES } from '../../game/stages';
import { PropBatch } from './props-batch';
import { isHouseBox } from './props-cover';
import { placeKind } from './props-kinds';
import { parsePropLibrary, PROP_ASSET_DIR } from './props-library';
import type { PropMaterials } from './props-material';
import { furnish, groupPropBoxes, isPropOwnedBox } from './props';
import { propThemeFor, THEMED_STAGES } from './props-themes';

const bytes = gunzipSync(readFileSync(`public/${PROP_ASSET_DIR}props.bin`)) as Uint8Array;
const library = parsePropLibrary(new Uint8Array(bytes).buffer);
const materials = {
  solid: new THREE.MeshStandardMaterial(), leaf: new THREE.MeshStandardMaterial(), leafDepth: new THREE.MeshDepthMaterial(),
} as unknown as PropMaterials;

const KINDS: readonly PropKind[] = [
  'towercrane', 'portalkrane', 'smokestack', 'gastank', 'watertower', 'transformer', 'antenna', 'truck', 'derelictcar', 'forklift',
  'barricadecar', 'concretebarrier', 'fence', 'watchpost', 'tankhull', 'scaffold', 'conifer', 'broadleaf', 'deadtree', 'bamboo',
  'sakura', 'rock', 'streetlight', 'signboard', 'bench', 'vendingmachine', 'drumgroup', 'pallet', 'torii', 'stonelantern',
  'well', 'pier', 'utilitypole', 'rubble', 'gasbottlegroup', 'supplycrate',
];

/** 1つだけ置いて、出来上がりの頂点の範囲を測る */
function extentOf(kind: PropKind, rotRad = 0): { seen: THREE.Box3; hit: THREE.Box3 } {
  const placement: PropPlacement = { kind, cx: 0, cz: 0, rotRad, scaleJitter: 1 };
  const boxes = buildProp(kind, 0, 0, Math.round(rotRad / (Math.PI / 2)) & 3, () => 0.5, STAGES[0]!.palette);
  const batch = new PropBatch(library, 1000);
  placeKind(placement, boxes, { batch, rand: () => 0.5, theme: propThemeFor('souko'), ownerOf: () => undefined });
  const built = batch.build(materials);
  const seen = new THREE.Box3();
  for (const child of built.group.children) seen.union((child as THREE.Mesh).geometry.boundingBox!);
  const hit = new THREE.Box3();
  for (const b of boxes) {
    hit.expandByPoint(new THREE.Vector3(b.x - b.w / 2, b.y - b.h / 2, b.z - b.d / 2));
    hit.expandByPoint(new THREE.Vector3(b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2));
  }
  built.dispose();
  return { seen, hit };
}

describe('小物の形', () => {
  it.each(KINDS)('%s は当たり判定を見た目で覆う', (kind) => {
    for (const turn of [0, Math.PI / 2]) {
      const { seen, hit } = extentOf(kind, turn);
      expect(seen.isEmpty()).toBe(false);
      for (const axis of ['x', 'z'] as const) {
        // 見えない所で弾が止まる幅を 25cm までに抑える
        expect(seen.min[axis]).toBeLessThan(hit.min[axis] + 0.25);
        expect(seen.max[axis]).toBeGreaterThan(hit.max[axis] - 0.25);
      }
      expect(seen.max.y).toBeGreaterThan(hit.max.y * 0.8);
    }
  });
});

describe('ステージの小物', () => {
  it('全部の面に専用の組み合わせがある', () => {
    for (const s of STAGES) expect(THEMED_STAGES).toContain(s.id);
  });

  it.each(STAGES.map((s) => [s.id, s] as const))('%s は持ち分の箱を全部埋め、描画を増やしすぎない', (_id, stage) => {
    const { boxes, propPlacements } = generateStage(stage);
    const groups = groupPropBoxes(propPlacements, boxes, stage.palette);
    expect(groups.reduce((n, g) => n + g.boxes.length, 0)).toBe(boxes.filter((b) => b.prop === true).length);

    const batch = new PropBatch(library, 46);
    const index = new Map(boxes.map((b, i) => [b, i]));
    furnish(batch, propThemeFor(stage.id), { stage, tier: 'high', boxes, propPlacements }, (b) => (b?.breakable ? index.get(b) : undefined));
    const built = batch.build(materials);
    // 長さ0の法線はシェーダーで NaN になり、画面が黒く抜ける
    for (const child of built.group.children) {
      const normal = (child as THREE.Mesh).geometry.getAttribute('normal').array as Int8Array;
      let flat = 0;
      for (let i = 0; i < normal.length; i += 4) if (normal[i] === 0 && normal[i + 1] === 0 && normal[i + 2] === 0) flat += 1;
      expect(flat).toBe(0);
    }
    for (const b of boxes) if (b.breakable && isPropOwnedBox(b, propThemeFor(stage.id))) expect(built.owns(index.get(b)!)).toBe(true);
    // どこに立っても、描くのは近くの区画と、場外まで含めた粗い形だけ
    for (const [x, z] of [[0, 0], [stage.size / 3, 0], [stage.size / 2 - 8, 8 - stage.size / 2]] as const) {
      built.setDetail(new THREE.Vector3(x, 1.6, z), 32);
      expect(built.group.children.filter((c) => c.visible).length).toBeLessThan(50);
    }
    expect(built.triangles.far).toBeLessThan(270_000);
    built.dispose();
  }, 30_000);
});

describe('建物の側に任せる箱', () => {
  const box = (w: number, h: number, d: number, breakable = false): BoxSpec => ({ x: 3, y: h / 2, z: 7, w, h, d, color: '#888888', emissive: false, breakable: breakable ? { hp: 50 } : undefined });
  const theme = propThemeFor('chikurin');

  it('長い小屋は、形を伸ばさず建物の側へ渡す', () => {
    expect(isHouseBox(box(8, 3.2, 3), theme)).toBe(true);
  });

  it('壊せる箱と低い箱は渡さない', () => {
    expect(isHouseBox(box(8, 3.2, 3, true), theme)).toBe(false);
    expect(isHouseBox(box(8, 1.4, 3), theme)).toBe(false);
  });
});
