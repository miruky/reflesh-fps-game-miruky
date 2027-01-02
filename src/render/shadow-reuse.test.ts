import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { COMPARED_SHADOW } from './shadow-compare';
import { ShadowReuse } from './shadow-reuse';

type ShadowRender = THREE.WebGLShadowMap['render'];

const SIZE = 400;

function setup(type: THREE.ShadowMapType = THREE.PCFSoftShadowMap) {
  const listeners = new Map<string, () => void>();
  const drawn: THREE.Object3D[][] = [];
  const draw = vi.fn<ShadowRender>((lights, scene) => {
    for (const light of lights as THREE.DirectionalLight[]) {
      light.shadow.map ??= new THREE.WebGLRenderTarget(SIZE, SIZE);
      light.shadow.updateMatrices(light);
    }
    const list: THREE.Object3D[] = [];
    const visit = (node: THREE.Object3D): void => {
      if (node.castShadow) list.push(node);
      node.children.forEach(visit);
    };
    visit(scene);
    // 本物と同じく、描く先を空にしてから描く
    renderer.clear();
    drawn.push(list);
  });
  const copies: number[][] = [];
  const gl = { bindFramebuffer: vi.fn(), framebufferTexture2D: vi.fn(), deleteTexture: vi.fn(), blitFramebuffer: (...at: number[]) => { copies.push(at.slice(0, 4)); } };
  const makeShadowMap = (render: ShadowRender) =>
    ({ enabled: true, autoUpdate: true, needsUpdate: false, type, render }) as unknown as THREE.WebGLShadowMap;
  const renderer = {
    clear: vi.fn(),
    getContext: () => gl,
    properties: { get: () => ({}) },
    state: { bindFramebuffer: vi.fn() },
    initRenderTarget: vi.fn(),
    getRenderTarget: () => null,
    setRenderTarget: vi.fn(),
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    shadowMap: makeShadowMap(draw),
    domElement: {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    },
  } as unknown as THREE.WebGLRenderer;
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.position.set(0, 50, 0);
  sun.shadow.mapSize.set(SIZE, SIZE);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
  sun.shadow.camera.right = sun.shadow.camera.top = 20;
  sun.shadow.camera.updateProjectionMatrix();
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  box.castShadow = true;
  scene.add(sun, sun.target, box);
  const camera = new THREE.PerspectiveCamera();
  const clock = { at: 0, step: 20 };
  const reuse = new ShadowReuse(renderer, sun, () => clock.at);
  const render = (lights: THREE.Light[] = [sun]): void => {
    clock.at += clock.step;
    scene.updateMatrixWorld();
    renderer.shadowMap.render(lights, scene, camera);
  };
  // 1回目で地図ができ、2回目で比べる元がそろう
  render();
  render();
  draw.mockClear();
  gl.bindFramebuffer.mockClear();
  copies.length = 0;
  drawn.length = 0;
  /** 描き直した回数。描き直すたびに控えを1回だけ読む側へ結び、元へ戻す */
  const redraws = (): number => gl.bindFramebuffer.mock.calls.length / 2;
  return { clock, renderer, gl, copies, redraws, scene, sun, box, reuse, render, draw, drawn, listeners, makeShadowMap };
}

describe('ShadowReuse', () => {
  it('何も変わらない間は影を描き直さない', () => {
    const { render, draw } = setup();
    for (let i = 0; i < 5; i += 1) render();
    expect(draw).not.toHaveBeenCalled();
  });

  it.each<[string, (s: ReturnType<typeof setup>) => void]>([
    ['物が動いた', ({ box }) => box.position.setX(1)],
    ['太陽が動いた', ({ sun }) => { sun.position.x += 0.1; sun.target.position.x += 0.1; }],
    ['物が隠れた', ({ box }) => { box.visible = false; }],
    ['影を落とさなくなった', ({ box }) => { box.castShadow = false; }],
    ['形が差し替わった', ({ box }) => { box.geometry = new THREE.BoxGeometry(2, 2, 2); }],
    ['頂点が書き換わった', ({ box }) => { box.geometry.getAttribute('position').needsUpdate = true; }],
    ['描く面が変わった', ({ box }) => { box.material.side = THREE.DoubleSide; }],
    ['材質が隠れた', ({ box }) => { box.material.visible = false; }],
    ['影を落とす物が増えた', ({ scene }) => {
      const extra = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
      extra.castShadow = true;
      scene.add(extra);
    }],
    ['地図の種類が変わった', ({ renderer }) => { renderer.shadowMap.type = THREE.BasicShadowMap; }],
  ])('%s時は1回だけ描き直す', (_, change) => {
    const s = setup();
    change(s);
    s.render();
    s.render();
    expect(s.redraws()).toBe(1);
  });

  it('骨だけが動いても描き直し、描く直前まで遅らせた骨の計算も先に済ませる', () => {
    const s = setup();
    const bone = new THREE.Bone();
    const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.add(bone);
    mesh.bind(new THREE.Skeleton([bone]));
    s.scene.add(mesh);
    s.render();
    s.render();
    s.draw.mockClear();
    bone.rotation.x = 0.3;
    s.render();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(1);

    const compute = bone.updateMatrixWorld.bind(bone);
    bone.updateMatrixWorld = () => undefined;
    mesh.skeleton.update = () => compute(true);
    bone.rotation.x = 0.6;
    s.render();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(2);
  });

  it('コマが速い時、動く物だけの変化は間を空けて描き、止まった後の姿も必ず描く', () => {
    const s = setup();
    s.box.position.x = 1;
    s.render();
    s.clock.step = 5;
    s.drawn.length = 0;
    for (let i = 0; i < 4; i += 1) { s.box.position.x += 1; s.render(); }
    expect(s.drawn).toHaveLength(2);
    s.box.position.x += 1;
    for (let i = 0; i < 4; i += 1) s.render();
    expect(s.drawn).toHaveLength(3);
    // 太陽は待たずに描く。地図と範囲の行列がずれると、影が全部ずれて見える
    s.sun.position.x += 0.1;
    s.sun.target.position.x += 0.1;
    s.render();
    expect(s.drawn).toHaveLength(5);
  });

  it('一度動いた物は控えから外し、次からはその物だけを描く', () => {
    const s = setup();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    wall.castShadow = true;
    s.scene.add(wall);
    s.render();
    s.drawn.length = 0;
    s.box.position.x = 1;
    s.render();
    expect(s.drawn).toEqual([[wall], [s.box]]);
    s.drawn.length = 0;
    s.box.position.x = 2;
    s.render();
    expect(s.drawn).toEqual([[s.box]]);
    s.drawn.length = 0;
    wall.visible = false;
    s.render();
    expect(s.drawn).toEqual([[], [s.box]]);
  });

  it('動く物の前の場所だけを、控えで塗り直す', () => {
    const s = setup();
    s.box.position.x = 1;
    s.render();
    expect(s.copies).toEqual([[0, 0, SIZE, SIZE]]);
    s.copies.length = 0;
    s.box.position.x = 9;
    s.render();
    // 40mを400画素で覆うので、1m が10画素。箱は前に x=1 にいた
    const [[x0, y0, x1, y1] = []] = s.copies;
    expect(s.copies).toHaveLength(1);
    expect((x0! + x1!) / 2).toBeCloseTo(210, -0.5);
    expect((y0! + y1!) / 2).toBeCloseTo(200, -0.5);
    expect(x1! - x0!).toBeGreaterThan(17);
    expect(x1! - x0!).toBeLessThan(40);
  });

  it('形だけが細かい形と粗い形で切り替わる物は、動く物にしない', () => {
    const s = setup();
    s.box.geometry.setDrawRange(0, 6);
    s.render();
    expect(s.drawn).toEqual([[s.box], []]);
  });

  it('隠れていた物が別の所に現れても、動く物とはみなさない', () => {
    const s = setup();
    s.box.visible = false;
    s.render();
    s.box.visible = true;
    s.box.position.x = 3;
    s.drawn.length = 0;
    s.render();
    expect(s.drawn).toEqual([[s.box], []]);
  });

  it('インスタンスの個数と行列の変化で描き直す', () => {
    const s = setup();
    const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    crates.castShadow = true;
    crates.frustumCulled = false;
    s.scene.add(crates);
    s.render();
    s.gl.bindFramebuffer.mockClear();
    crates.count = 3;
    s.render();
    crates.instanceMatrix.needsUpdate = true;
    s.render();
    s.render();
    expect(s.redraws()).toBe(2);
  });

  it('影の範囲の外で動く物のためには描き直さない', () => {
    const s = setup();
    const far = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    far.castShadow = true;
    far.position.x = 500;
    s.scene.add(far);
    s.render();
    far.position.x = 501;
    s.render();
    expect(s.redraws()).toBe(0);
    far.position.x = 5;
    s.render();
    expect(s.redraws()).toBe(1);
  });

  it('親子の両方が影を落としても、同じ物を2回描かない', () => {
    const s = setup();
    const child = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    child.castShadow = true;
    s.box.add(child);
    s.render();
    expect(s.drawn.at(-1)).toEqual([s.box, child]);
  });

  it('手動更新とほかの明かりは three に任せ、そのあと描き直す', () => {
    const s = setup();
    s.render([]);
    expect(s.draw).toHaveBeenCalledTimes(1);
    s.render([s.sun, new THREE.DirectionalLight()]);
    expect(s.draw).toHaveBeenCalledTimes(2);
    expect(s.redraws()).toBe(0);
    s.render();
    s.render();
    expect(s.redraws()).toBe(1);
  });

  it('GPUの復帰で作り直された shadowMap にも付け直し、描き直す', () => {
    const s = setup();
    const fresh = s.makeShadowMap(s.draw);
    (s.renderer as { shadowMap: THREE.WebGLShadowMap }).shadowMap = fresh;
    s.listeners.get('webglcontextrestored')?.();
    s.render();
    s.render();
    expect(s.redraws()).toBe(1);
  });

  it('比較つきで読む時は深さだけの地図を作り、GPUの復帰と片付けで手放す', () => {
    const s = setup(COMPARED_SHADOW);
    const map = s.sun.shadow.map!;
    expect(map.texture).toBe(map.depthTexture);
    s.box.position.x = 1;
    s.render();
    expect(s.sun.shadow.map).toBe(map);
    expect(s.redraws()).toBe(1);

    s.renderer.shadowMap = s.makeShadowMap(s.draw);
    s.listeners.get('webglcontextrestored')!();
    s.render();
    const next = s.sun.shadow.map!;
    expect(next).not.toBe(map);
    expect(next.texture).toBe(next.depthTexture);

    const gone = vi.fn();
    next.addEventListener('dispose', gone);
    s.reuse.dispose();
    expect(gone).toHaveBeenCalledOnce();
    expect(next.texture).not.toBe(next.depthTexture);
    expect(s.sun.shadow.map).toBeNull();
  });

  it('片付けると元の描き方へ戻る', () => {
    const s = setup();
    s.reuse.dispose();
    expect(s.renderer.shadowMap.render).toBe(s.draw);
    expect(s.listeners.size).toBe(0);
  });

  it('次の試合が先に始まっていても、片付けた側は描画を止めない', () => {
    const s = setup();
    const next = new ShadowReuse(s.renderer, new THREE.DirectionalLight());
    s.reuse.dispose();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(1);
    next.dispose();
  });
});
