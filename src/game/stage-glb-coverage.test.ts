import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fitStageGlbToCollision } from '../render/stage-glb-collision-fit';
import { planPropVisualsV2 } from './match';
import { buildProp, generateStage, type BoxSpec } from './stage';
import { isMissingFromStageGlb } from './stage-glb-coverage';
import { STAGES } from './stages';

const box = (over: Partial<BoxSpec>): BoxSpec => ({
  x: 0, y: 0.5, z: 0, w: 2, h: 1, d: 2, color: '#888888', emissive: false, ...over,
});

describe('isMissingFromStageGlb', () => {
  it('地区に属さない 22m3 未満の箱は GLB に無い', () => {
    expect(isMissingFromStageGlb(box({}))).toBe(true);
    expect(isMissingFromStageGlb(box({ w: 22 }))).toBe(false);
    expect(isMissingFromStageGlb(box({ district: 'bunker' }))).toBe(false);
    expect(isMissingFromStageGlb(box({ landmarkId: 'x' }))).toBe(false);
  });

  it('旧箱で描くプロップは大きさによらず残し、壊せる箱と不可視の壁は対象にしない', () => {
    expect(isMissingFromStageGlb(box({ prop: true, w: 30 }))).toBe(true);
    expect(isMissingFromStageGlb(box({ prop: true, breakable: { hp: 100 } }))).toBe(false);
    expect(isMissingFromStageGlb(box({ ghost: true }))).toBe(false);
    expect(isMissingFromStageGlb(box({ glbDressing: true }))).toBe(false);
  });
});

describe('中・高画質の表示(読込後に当たり判定へ合わせた LOD1 + 手続き描画の残り)', () => {
  it('表示面の無い当たり判定箱が、外部GLBを使うどのステージにも無い', async () => {
    const io = await glbReader();
    const invisible: string[] = [];
    for (const def of STAGES) {
      if (def.id === 'nakaniwa') continue;
      const layout = generateStage(def);
      const { skipBoxes } = planPropVisualsV2(layout.propPlacements, layout.boxes, def.palette);
      const root = await loadStage(io, `public/assets/aaa/stages/${def.id}-lod1.glb`);
      const solids = layout.boxes.filter((b) => !b.ghost && !b.decor && !b.legacyHorizon);
      fitStageGlbToCollision(root, { half: def.size / 2, solids });
      // 切り分けた箱は、元の面が GLB で見つかった時だけ置き直される
      const reopened = root.children.filter((child) => child.name === 'stage:carved-shell').length;
      expect(reopened, def.id).toBe(solids.filter((b) => b.carved).length);

      const cells = new Map<string, THREE.Vector3[]>();
      root.updateMatrixWorld(true);
      root.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        const position = node.geometry.getAttribute('position');
        const index = node.geometry.getIndex()!;
        for (let i = 0; i < index.count; i += 1) {
          const v = new THREE.Vector3().fromBufferAttribute(position, index.getX(i)).applyMatrix4(node.matrixWorld);
          const key = `${Math.floor(v.x / 4)},${Math.floor(v.z / 4)}`;
          let cell = cells.get(key);
          if (!cell) cells.set(key, (cell = []));
          cell.push(v);
        }
      });
      const drawnByGlb = (b: BoxSpec): boolean => {
        const bounds = new THREE.Box3().setFromCenterAndSize(
          new THREE.Vector3(b.x, b.y, b.z),
          new THREE.Vector3(b.w + 0.2, b.h + 0.2, b.d + 0.2),
        );
        for (let i = Math.floor(bounds.min.x / 4); i <= Math.floor(bounds.max.x / 4); i += 1) {
          for (let j = Math.floor(bounds.min.z / 4); j <= Math.floor(bounds.max.z / 4); j += 1) {
            if (cells.get(`${i},${j}`)?.some((v) => bounds.containsPoint(v))) return true;
          }
        }
        return false;
      };
      for (const b of solids) {
        if (b.breakable || skipBoxes.has(b) || isMissingFromStageGlb(b)) continue;
        if (!drawnByGlb(b)) {
          invisible.push(`${def.id} (${b.x.toFixed(1)},${b.y.toFixed(1)},${b.z.toFixed(1)}) ${b.w}x${b.h}x${b.d}`);
        }
      }
    }
    expect(invisible).toEqual([]);
  }, 60_000);

  it('車両の当たり判定の長手が、GLB の車体の長手と同じ向き', async () => {
    const io = await glbReader();
    const crossed: string[] = [];
    for (const def of STAGES) {
      if (def.id === 'nakaniwa') continue;
      const layout = generateStage(def);
      const vehicles = planPropVisualsV2(layout.propPlacements, layout.boxes, def.palette).v2Placements
        .filter(({ kind }) => kind === 'derelictcar' || kind === 'barricadecar' || kind === 'tankhull');
      if (vehicles.length === 0) continue;
      const root = await loadStage(io, `public/assets/aaa/stages/${def.id}-lod1.glb`);
      root.updateMatrixWorld(true);
      for (const { kind, cx, cz, rotRad } of vehicles) {
        const rot = Math.round(rotRad / (Math.PI / 2)) & 3;
        const body = new THREE.Box3();
        for (const b of buildProp(kind, 0, 0, rot, () => 0, def.palette)) {
          body.union(new THREE.Box3().setFromCenterAndSize(
            new THREE.Vector3(b.x, b.y, b.z), new THREE.Vector3(b.w, b.h, b.d),
          ));
        }
        const size = body.getSize(new THREE.Vector3());
        const [long, short] = size.x > size.z ? ['x', 'z'] as const : ['z', 'x'] as const;
        const ends = { front: false, back: false };
        const v = new THREE.Vector3();
        root.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const position = node.geometry.getAttribute('position');
          for (let i = 0; i < position.count; i += 1) {
            v.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
            v.x -= cx;
            v.z -= cz;
            const along = Math.abs(v[long]) / (size[long] / 2);
            if (v.y < 0.2 || v.y > 1.5 || Math.abs(v[short]) > size[short] * 0.6 || along < 0.6 || along > 1.35) continue;
            ends[v[long] > 0 ? 'front' : 'back'] = true;
          }
        });
        if (!ends.front || !ends.back) crossed.push(`${def.id} ${kind} (${cx.toFixed(1)},${cz.toFixed(1)})`);
      }
    }
    expect(crossed).toEqual([]);
  }, 60_000);
});

async function glbReader(): Promise<NodeIO> {
  await MeshoptDecoder.ready;
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
}

// ブラウザの GLTFLoader の代わりに、位置と材質名だけの Three.js メッシュへ直す
async function loadStage(io: NodeIO, path: string): Promise<THREE.Group> {
  const document = await io.read(path);
  const root = new THREE.Group();
  for (const node of document.getRoot().listNodes()) {
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const source = primitive.getAttribute('POSITION')!;
      const positions = new Float32Array(source.getCount() * 3);
      const element: number[] = [];
      for (let i = 0; i < source.getCount(); i += 1) positions.set(source.getElement(i, element), i * 3);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setIndex(Array.from(primitive.getIndices()!.getArray()!));
      const material = new THREE.MeshStandardMaterial();
      material.name = primitive.getMaterial()?.getName() ?? '';
      const mesh = new THREE.Mesh(geometry, material);
      new THREE.Matrix4().fromArray(node.getWorldMatrix())
        .decompose(mesh.position, mesh.quaternion, mesh.scale);
      root.add(mesh);
    }
  }
  return root;
}
