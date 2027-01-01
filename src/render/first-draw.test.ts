import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { drawPieceByPiece, showEverything } from './first-draw';

describe('showEverything: 準備の1コマだけ全部を描かせる', () => {
  it('隠れた物、画面外の物、0個の群れ、LODを描ける状態にし、戻すと元通り', () => {
    const scene = new THREE.Scene();
    const hidden = new THREE.Group();
    hidden.visible = false;
    const mesh = new THREE.Mesh();
    hidden.add(mesh);
    const crowd = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 4);
    crowd.count = 0;
    const lod = new THREE.LOD();
    scene.add(hidden, crowd, lod);

    const restore = showEverything(scene);
    expect([hidden.visible, mesh.frustumCulled, crowd.count, lod.autoUpdate]).toEqual([true, false, 1, false]);
    crowd.computeBoundingSphere(); // 描くと three が測って覚える
    restore();
    expect([hidden.visible, mesh.frustumCulled, crowd.count, lod.autoUpdate]).toEqual([false, true, 0, true]);
    expect(crowd.boundingSphere).toBeNull();
  });

  it('隠れた親を表示しても、隠れていた光は灯さない(明かりの数が変わると別のプログラムになる)', () => {
    const scene = new THREE.Scene();
    const gun = new THREE.Group();
    gun.visible = false;
    const flash = new THREE.PointLight();
    gun.add(flash);
    const sun = new THREE.DirectionalLight();
    scene.add(gun, sun);

    const restore = showEverything(scene);
    expect([gun.visible, flash.visible, sun.visible]).toEqual([true, false, true]);
    restore();
    expect([gun.visible, flash.visible, sun.visible]).toEqual([false, true, true]);
  });
});

describe('drawPieceByPiece: 試合中に届いたモデルを分けてGPUへ送る', () => {
  it('1コマに画像1枚か部品1つだけを、見えない大きさで描き、最後に元の姿へ戻す', async () => {
    const root = new THREE.Group();
    root.visible = false;
    const map = new THREE.Texture();
    const near = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }));
    const far = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map }));
    far.visible = false; // 遠景用の段。まだ一度も描かれていない
    root.add(near, far);

    const sent: THREE.Texture[] = [];
    const frames: string[] = [];
    await drawPieceByPiece(root, { initTexture: (texture) => { sent.push(texture); } }, async () => {
      const drawn = [near, far].filter((mesh) => root.visible && mesh.visible && mesh.layers.isEnabled(0));
      frames.push(drawn.map((mesh) => `${mesh === near ? '近' : '遠'}${root.scale.x}`).join());
    });

    expect(sent).toEqual([map]);
    expect(frames).toEqual(['', '近0', '遠0']);
    expect([near.visible, far.visible, near.layers.mask, far.layers.mask, root.scale.x]).toEqual([true, false, 1, 1, 1]);
  });
});
