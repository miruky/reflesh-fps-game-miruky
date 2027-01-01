import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ShadowReuse } from './shadow-reuse';

type ShadowRender = THREE.WebGLShadowMap['render'];

function setup() {
  const listeners = new Map<string, () => void>();
  const drawn: THREE.Object3D[][] = [];
  const draw = vi.fn<ShadowRender>((lights, scene) => {
    for (const light of lights as THREE.DirectionalLight[]) {
      light.shadow.map ??= {} as THREE.WebGLRenderTarget;
      light.shadow.updateMatrices(light);
    }
    const list: THREE.Object3D[] = [];
    const visit = (node: THREE.Object3D): void => {
      if (node.castShadow) list.push(node);
      node.children.forEach(visit);
    };
    visit(scene);
    drawn.push(list);
  });
  const makeShadowMap = (render: ShadowRender) =>
    ({ enabled: true, autoUpdate: true, needsUpdate: false, type: THREE.PCFSoftShadowMap, render }) as unknown as THREE.WebGLShadowMap;
  const renderer = {
    shadowMap: makeShadowMap(draw),
    domElement: {
      addEventListener: (type: string, fn: () => void) => listeners.set(type, fn),
      removeEventListener: (type: string) => listeners.delete(type),
    },
  } as unknown as THREE.WebGLRenderer;
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  sun.position.set(0, 50, 0);
  sun.shadow.camera.left = sun.shadow.camera.bottom = -20;
  sun.shadow.camera.right = sun.shadow.camera.top = 20;
  sun.shadow.camera.updateProjectionMatrix();
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  box.castShadow = true;
  scene.add(sun, sun.target, box);
  const camera = new THREE.PerspectiveCamera();
  const reuse = new ShadowReuse(renderer, sun);
  const render = (lights: THREE.Light[] = [sun]): void => {
    scene.updateMatrixWorld();
    renderer.shadowMap.render(lights, scene, camera);
  };
  // 1回目で地図ができ、2回目で比べる元がそろう
  render();
  render();
  draw.mockClear();
  return { renderer, scene, sun, box, reuse, render, draw, drawn, listeners, makeShadowMap };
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
    expect(s.draw).toHaveBeenCalledTimes(1);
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

  it('インスタンスの個数と行列の変化で描き直す', () => {
    const s = setup();
    const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 4);
    crates.castShadow = true;
    crates.frustumCulled = false;
    s.scene.add(crates);
    s.render();
    s.draw.mockClear();
    crates.count = 3;
    s.render();
    crates.instanceMatrix.needsUpdate = true;
    s.render();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(2);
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
    expect(s.draw).not.toHaveBeenCalled();
    far.position.x = 5;
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(1);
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
    s.render();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(3);
  });

  it('GPUの復帰で作り直された shadowMap にも付け直し、描き直す', () => {
    const s = setup();
    const fresh = s.makeShadowMap(s.draw);
    (s.renderer as { shadowMap: THREE.WebGLShadowMap }).shadowMap = fresh;
    s.listeners.get('webglcontextrestored')?.();
    s.render();
    s.render();
    expect(s.draw).toHaveBeenCalledTimes(1);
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
