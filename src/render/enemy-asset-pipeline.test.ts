import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import manifestText from '../../public/assets/aaa/enemies/manifest.json?raw';
import { createBotMotion } from '../game/bot-motion';
import type { EnemyVisualState } from '../game/bot';
import {
  EnemyAssetPipeline, enemyVariantFor, prefetchEnemyAssets, rimStrength, selectEnemyLod, type SoldierTarget, type SoldierWorld,
} from './enemy-asset-pipeline';
import { paletteRow, parseSoldierManifest, SOLDIER_VARIANTS, soldierPalette } from './soldier-model';
import { SOLDIER_BONES } from './soldier-rig';

const MANIFEST = JSON.parse(manifestText) as Record<string, unknown>;

const runtime = vi.hoisted(() => ({ loadScene: vi.fn(), dispose: vi.fn() }));
vi.mock('./gltf-runtime.js', () => ({ createGltfRuntime: () => runtime }));

/** 部品の名前と骨だけが本物の、箱の兵士 */
function makeScene(drop?: string): THREE.Group {
  const root = new THREE.Group();
  const bones = SOLDIER_BONES.map((name) => Object.assign(new THREE.Bone(), { name }));
  root.add(...bones);
  const skeleton = new THREE.Skeleton(bones);
  const names = new Set(Object.values(MANIFEST.variants as Record<string, string[]>).flat()).add('prop');
  for (const name of names) {
    if (name === drop) continue;
    const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    const n = geometry.getAttribute('position').count;
    const weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i += 1) weights[i * 4] = 1;
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint16Array(n * 4), 4));
    geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4));
    geometry.setAttribute('_zone', new THREE.BufferAttribute(new Float32Array(n), 1));
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
    mesh.userData.module = name;
    mesh.bind(skeleton, new THREE.Matrix4());
    root.add(mesh);
  }
  return root;
}

class Target implements SoldierTarget {
  readonly group = new THREE.Group();
  readonly motion = createBotMotion();
  readonly aimDir = new THREE.Vector3(0, 0, -1);
  readonly tier = 'normal';
  readonly enemyVisualFloorOffsetY = -0.8;
  readonly enemyVisualScale = 1;
  external: THREE.Object3D | null = null;
  state: Partial<EnemyVisualState> = {};
  constructor(readonly uid: number, readonly team: number, z = -10, readonly kind = 'humanoid') {
    this.group.position.set(uid * 0.3, 0.8, z);
  }
  getEnemyVisualState(out: EnemyVisualState): void {
    Object.assign(out, this.state);
  }
  setExternalEnemyVisual(root: THREE.Object3D | null): void {
    this.external = root;
  }
}

function setup(world: Partial<SoldierWorld> = {}, compile: () => Promise<unknown> = async () => undefined): {
  pipe: EnemyAssetPipeline; scene: THREE.Scene; sent: THREE.Texture[]; step: (n?: number, dt?: number) => void;
} {
  const sent: THREE.Texture[] = [];
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.1, 300);
  camera.position.set(0, 1.6, 0);
  camera.updateMatrixWorld(true);
  const renderer = { compileAsync: compile, capabilities: {}, initTexture: (t: THREE.Texture) => sent.push(t) } as unknown as THREE.WebGLRenderer;
  const pipe = new EnemyAssetPipeline(scene, renderer, camera, {
    colors: { enemy: 0xff0000, ally: 0x0000ff }, playerTeam: 0, quality: 'high', ...world,
  });
  return {
    pipe, scene, sent,
    step: (n = 1, dt = 1 / 60) => {
      for (let i = 0; i < n; i += 1) {
        pipe.update(dt);
        pipe.prepareDraw();
      }
    },
  };
}

beforeEach(() => {
  runtime.loadScene.mockImplementation(async () => makeScene());
  vi.stubGlobal('createImageBitmap', async () => ({ close: () => undefined, width: 4, height: 4 }));
  vi.stubGlobal('fetch', async (url: string) => new Response(url.includes('.json') ? JSON.stringify(MANIFEST) : 'x'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('兵士の決まり', () => {
  it('公開している manifest を読み、欠けた物は断る', () => {
    expect(parseSoldierManifest(MANIFEST).lods).toHaveLength(3);
    for (const broken of [
      null, { ...MANIFEST, packVersion: 1 }, { ...MANIFEST, bones: ['pelvis'] },
      { ...MANIFEST, variants: { rifleman: ['body'] } }, { ...MANIFEST, textures: { color: '../x.webp' } },
      { ...MANIFEST, lods: [{ level: 0, url: 'https://example.com/a.glb' }] },
    ]) expect(() => parseSoldierManifest(broken)).toThrow();
  });

  it('前の版で遊んだブラウザの控えには当たらない', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response(url.includes('.json') ? JSON.stringify(MANIFEST) : 'x');
    });
    await prefetchEnemyAssets('/');
    expect(calls).toHaveLength(7);
    for (const [url, init] of calls) {
      expect(url).toMatch(/\?v=2$/);
      expect(init?.cache).not.toBe('force-cache');
    }
  });

  it('続き番号の6人は全員ちがう兵種になる', () => {
    for (const team of [0, 1]) {
      expect(new Set([1, 2, 3, 4, 5, 6].map((uid) => enemyVariantFor(uid, team))).size).toBe(SOLDIER_VARIANTS.length);
    }
  });

  it('細かさは距離で3段、境目では行き来しない', () => {
    const limits = [12, 35] as const;
    expect([5, 20, 60].map((d) => selectEnemyLod(d, limits, 1))).toEqual([0, 1, 2]);
    expect(selectEnemyLod(12.5, limits, 0)).toBe(0);
    expect(selectEnemyLod(12.5, limits, 1)).toBe(1);
  });

  it('縁取りは20mまで出ず、遠くでも25%を超えない', () => {
    expect(rimStrength(5)).toBe(0);
    expect(rimStrength(20)).toBe(0);
    expect(rimStrength(40)).toBeGreaterThan(0.05);
    expect(rimStrength(500)).toBeLessThanOrEqual(0.25);
  });

  it('チーム色は腕章と灯りだけに付き、服や装備には混ざらない', () => {
    const read = (enemy: number, ally: number): Float32Array => soldierPalette({ enemy, ally }).image.data as unknown as Float32Array;
    const a = read(0xff0000, 0x0000ff), b = read(0x00ff00, 0xffff00);
    const width = a.length / 4 / (4 * SOLDIER_VARIANTS.length);
    const row = paletteRow('enemy', 'rifleman');
    let changed = 0;
    for (let x = 0; x < width; x += 1) if ([0, 1, 2].some((c) => a[(row * width + x) * 4 + c] !== b[(row * width + x) * 4 + c])) changed += 1;
    expect(changed).toBe(3); // 腕章の1色と、灯りの2色
  });
});

describe('兵士の描画', () => {
  it('味方も敵も、遠くても、同じ兵士のまとめ描きに入る', async () => {
    const { pipe, step } = setup();
    const targets = Array.from({ length: 36 }, (_, i) => new Target(i + 1, i % 2, -8 - i * 2));
    for (const target of targets) pipe.register(target);
    expect((await pipe.load()).ready).toBe(true);
    step(3);
    const snap = pipe.debugSnapshot();
    expect(snap.drawn).toBe(36);
    expect(targets.every((target) => target.external !== null)).toBe(true);
    expect(new Set(snap.actors.map((actor) => actor.lod)).size).toBe(3);
    expect(snap.actors.every((actor) => actor.side === (actor.team === 0 ? 'ally' : 'enemy'))).toBe(true);
  });

  it('骨の行列は描き始める前に1コマ1回だけ送り、誰も映らなければ送らない', async () => {
    const { pipe, sent, step } = setup();
    await pipe.load();
    sent.length = 0;
    step();
    expect(sent).toHaveLength(0);
    pipe.register(new Target(1, 1));
    step(3);
    expect(sent).toHaveLength(3);
    expect(new Set(sent).size).toBe(1);
  });

  it('更新の間のコマでは、姿勢も影も送り直さない', async () => {
    const { pipe, scene, sent, step } = setup();
    for (let uid = 1; uid <= 6; uid += 1) pipe.register(new Target(uid, uid % 2));
    await pipe.load();
    step(4);
    const versions = (): number[] => {
      const out: number[] = [];
      scene.traverse((o) => { if (o instanceof THREE.InstancedMesh) out.push(o.instanceMatrix.version); });
      return out;
    };
    const before = versions(), count = sent.length;
    pipe.prepareDraw();
    pipe.prepareDraw();
    expect(versions()).toEqual(before);
    expect(sent).toHaveLength(count);
    step();
    expect(versions()).not.toEqual(before);
    expect(sent.length).toBe(count + 1);
  });

  it('倒れた体は本人が別の所で復活しても残り、しばらくして消える', async () => {
    const { pipe, step } = setup();
    const target = new Target(1, 1);
    pipe.register(target);
    await pipe.load();
    step(5);
    target.state = { alive: false };
    step(2);
    expect(pipe.debugSnapshot()).toMatchObject({ corpses: 1, drawn: 1 });
    target.state = { alive: true };
    target.group.position.set(3, 0.8, -14);
    step(60);
    expect(pipe.debugSnapshot()).toMatchObject({ corpses: 1, drawn: 2 });
    step(10 * 60);
    expect(pipe.debugSnapshot()).toMatchObject({ corpses: 0, drawn: 1 });
  });

  it('録画の中の死は、時刻を戻すと立った姿に戻る', async () => {
    const { pipe, step } = setup();
    const target = new Target(1, 1);
    target.state = { killcamReplay: true };
    pipe.register(target);
    await pipe.load();
    step(5);
    const gun = new THREE.Vector3();
    expect(pipe.muzzle(1, gun)).toBe(true);
    target.state = { killcamReplay: true, killcamDeath01: 0.8 };
    step(5);
    expect(pipe.muzzle(1, gun)).toBe(false); // 倒れている間は撃てない
    expect(pipe.debugSnapshot().corpses).toBe(0);
    target.state = { killcamReplay: true, killcamDeath01: 0 };
    step(5);
    expect(pipe.muzzle(1, gun)).toBe(true);
  });

  it('決着の録画では、プレイヤーも兵士で出て、隠せば消える', async () => {
    const { pipe, scene, step } = setup();
    expect(pipe.playerAvatar()).toBeNull();
    await pipe.load();
    const avatar = pipe.playerAvatar()!;
    avatar.position.set(0, 0, -5);
    scene.add(avatar);
    step(3);
    expect(pipe.debugSnapshot().drawn).toBe(1);
    avatar.visible = false;
    step(1);
    expect(pipe.debugSnapshot().drawn).toBe(0);
    expect(pipe.playerAvatar()).toBe(avatar);
  });

  it.each(['部品の不足', 'シェーダーの失敗'])('%s では簡易人形のまま残す', async (why) => {
    if (why === '部品の不足') runtime.loadScene.mockImplementation(async () => makeScene('helmet'));
    const { pipe, scene } = setup({}, why === 'シェーダーの失敗' ? async () => { throw new Error('compile'); } : undefined);
    const target = new Target(1, 1);
    pipe.register(target);
    const report = await pipe.load();
    expect(report.ready).toBe(false);
    expect(report.errors).toHaveLength(1);
    expect(target.external).toBeNull();
    expect(scene.children).toHaveLength(0);
  });

  it('試合を閉じると、体を返してシーンから外れる', async () => {
    const { pipe, scene, step } = setup();
    const target = new Target(1, 1);
    pipe.register(target);
    await pipe.load();
    step(2);
    expect(scene.children).toHaveLength(1);
    pipe.dispose();
    expect(target.external).toBeNull();
    expect(scene.children).toHaveLength(0);
    step(2);
  });
});
