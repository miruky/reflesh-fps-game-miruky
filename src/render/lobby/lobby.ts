// メニューの後ろで動く格納庫。試合と同じ WebGLRenderer を借り、出撃の直前に stop() で全部返す。
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { GraphicsQuality } from '../../core/settings';
import type { GrenadeKind } from '../../game/grenades';
import type { LobbyAssets } from './lobby-assets';
import {
  beamMaterial, blurMaterial, createLobbyUniforms, floorMaterial, outputMaterial, pointMaterial,
  propsMaterial, shaftMaterial, skyMaterial, wallMaterial,
} from './lobby-shaders';
import { isSoftwareRendererLabel, rendererLabel } from '../render-budget';
import { GunSprites } from './gun-sprites';
import { LobbySoldier } from './lobby-soldier';
import { ARRIVE_HIT, ARRIVE_POSE, ARRIVE_S, BENCH, LOBBY_POSES, easeView, soldierShift, viewFov, type LobbyPose, type LobbyView } from './lobby-views';
import { buildLobbyGrenade, buildLobbyGun, fetchLobbyGun, samePick, type BuiltGun, type LobbyWeaponPick } from './lobby-weapon';

export type { LobbyView } from './lobby-views';
export type { LobbyWeaponPick } from './lobby-weapon';

/** 台の上に出す物。銃か投擲物 */
export type BenchPick = LobbyWeaponPick | { readonly grenade: GrenadeKind };

const VIEW_S = 0.55;
const FRAME_S = 1 / 62;
/** これより間のあくコマが SLOW_FRAMES 回続いたら、静止画に切り替える */
const SLOW_MS = 180;
const SLOW_FRAMES = 4;
const WHITE = new THREE.Color(1, 1, 1);
const WALL_TINT = new THREE.Color(1, 1, 1);
/** 天井の灯。tools/blender/lobby の lamp と同じ位置 */
const LAMPS: readonly (readonly [number, number])[] = [-6.5, -11.5, -16.5, -21.5, -26.5].flatMap((z) =>
  [-3.4, 4].filter((x) => !(x === -3.4 && z === -16.5)).map((x) => [x, z] as const));

interface LobbyOptions {
  readonly tier: GraphicsQuality;
  readonly reducedMotion: () => boolean;
}

export class Lobby {
  private stage: Stage | null = null;
  private loading: Promise<void> | null = null;
  private generation = 0;
  private view: LobbyView = 'title';
  private hold: LobbyWeaponPick | null = null;
  private bench: BenchPick | null = null;
  private acc = 0;
  private drawnAt = 0;
  private slow = 0;
  private tooSlow = false;
  /** 場面が画面に出た時と、片付けた時に呼ぶ。下敷きの静止画の出し入れに使う */
  onShown: ((shown: boolean) => void) | null = null;
  readonly sprites: GunSprites;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly options: LobbyOptions,
  ) {
    this.sprites = new GunSprites(renderer);
  }

  get shown(): boolean {
    return this.stage?.drawn === true;
  }

  /** 素材を読んで組み立てる。描き始めるのは frame() */
  start(): Promise<void> {
    if (this.stage || this.loading) return this.loading ?? Promise.resolve();
    this.tooSlow ||= isSoftwareRendererLabel(rendererLabel(this.renderer));
    if (this.tooSlow) return Promise.resolve();
    const generation = ++this.generation;
    this.loading = (async () => {
      const { loadLobbyAssets } = await import('./lobby-assets');
      const guns = Promise.all([this.hold && fetchLobbyGun(this.hold), this.bench && 'weaponId' in this.bench && fetchLobbyGun(this.bench)]);
      const assets = await loadLobbyAssets(this.renderer, this.options.tier);
      await guns;
      if (generation !== this.generation) {
        assets.dispose();
        return;
      }
      const stage = new Stage(this.renderer, this.options, assets);
      const { hold } = this;
      stage.setView(this.view, true);
      stage.setHold(hold, true);
      stage.setBench(this.bench, true);
      await stage.compile();
      if (generation !== this.generation) {
        stage.dispose();
        return;
      }
      // 作っている間に選び直された画面と銃は、ここまで届いていない
      stage.setView(this.view, true);
      if (!samePick(hold, this.hold)) stage.setHold(this.hold, true);
      stage.setBench(this.bench, true);
      this.stage = stage;
    })()
      .catch((error: unknown) => {
        // 背景が出ないだけでメニューは使える。下敷きの静止画が残る
        console.warn('ロビーの場面を読み込めませんでした', error);
      })
      .finally(() => {
        if (generation === this.generation) this.loading = null;
      });
    return this.loading;
  }

  setView(view: LobbyView, cut = false): void {
    this.view = view;
    this.stage?.setView(view, cut || this.options.reducedMotion());
  }

  arrive(): void {
    if (!this.options.reducedMotion()) this.stage?.arrive();
  }

  /** 兵士が持つ銃 */
  setHold(pick: LobbyWeaponPick): void {
    if (samePick(this.hold, pick)) return;
    this.hold = pick;
    void this.whenRead(pick, () => this.hold === pick && this.stage?.setHold(pick, false));
  }

  setBench(pick: BenchPick | null): void {
    this.bench = pick;
    void this.whenRead(pick, () => this.bench === pick && this.stage?.setBench(pick, false));
  }

  /** 形を読み終えてから差し替える。それまでは前の銃を出しておく */
  private async whenRead(pick: BenchPick | null, swap: () => unknown): Promise<void> {
    const wait = pick && 'weaponId' in pick ? fetchLobbyGun(pick) : null;
    if (wait) await wait;
    swap();
  }

  /** 台の上の物を回す(px) */
  spin(dx: number, dy: number): void {
    this.stage?.spin(dx, dy);
  }

  pointer(x: number, y: number): void {
    this.stage?.look.set(x, y);
  }

  resize(): void {
    this.stage?.resize();
  }

  frame(dt: number): void {
    const stage = this.stage;
    if (!stage || this.view === 'none') return;
    // 速い画面でも1秒60回で足りる。残りの時間は GPU を休ませる
    this.acc += dt;
    if (this.acc < (stage.settled ? FRAME_S * 2 : FRAME_S) && stage.drawn) return;
    const step = Math.min(this.acc, 0.1);
    this.acc = 0;
    const first = !stage.drawn;
    stage.render(step);
    if (first) this.onShown?.(true);
    const now = performance.now();
    this.slow = !first && now - this.drawnAt > SLOW_MS ? this.slow + 1 : 0;
    this.drawnAt = now;
    if (this.slow >= SLOW_FRAMES) {
      // GPU が無い機械では1コマに1秒かかり、クリックも通らなくなる。静止画に任せる
      this.tooSlow = true;
      this.stop();
    }
  }

  /** 出撃の前に呼ぶ。GPU に置いた物を全部片付ける */
  stop(): void {
    this.generation += 1;
    this.loading = null;
    this.sprites.stop();
    if (!this.stage) return;
    this.stage.dispose();
    this.stage = null;
    this.onShown?.(false);
  }
}

class Stage {
  drawn = false;
  readonly look = new THREE.Vector2();
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(30, 1.78, 0.1, 90);
  private readonly mirror = new THREE.PerspectiveCamera();
  private readonly uniforms = createLobbyUniforms();
  private readonly notMirrored: THREE.Object3D[] = [];
  private readonly soldier: LobbySoldier | null;
  private readonly shade: THREE.Group;
  private readonly benchPivot = new THREE.Group();
  private readonly benchLights = new THREE.Group();
  private benchBack: THREE.Mesh | null = null;
  private readonly quad = new FullScreenQuad();
  private readonly blur = { first: blurMaterial(true), next: blurMaterial(false) };
  private readonly output = outputMaterial();
  private readonly key: THREE.DirectionalLight;
  private readonly rim: THREE.DirectionalLight;
  /** 右の後ろから差す、焚き火の色の縁 */
  private readonly ember: THREE.DirectionalLight;
  private readonly fill: THREE.HemisphereLight;
  private readonly owned: { dispose(): void }[] = [];
  private readonly targets: { main: THREE.WebGLRenderTarget; hero: THREE.WebGLRenderTarget; mirror: THREE.WebGLRenderTarget | null; down: THREE.WebGLRenderTarget[] };
  private readonly heroCamera = new THREE.PerspectiveCamera();
  private readonly heroBox = new THREE.Box3();
  private readonly screen = new THREE.Vector2();
  private readonly look2 = new THREE.Vector2();
  private readonly points: THREE.ShaderMaterial;
  private env: THREE.WebGLRenderTarget | null = null;
  private benchEnv: THREE.WebGLRenderTarget | null = null;
  private benchItem: BuiltGun | null = null;
  private benchKey = '';
  private benchIn = 1;
  private yaw = 0;
  private pitch = 0;
  private spinV = 0;
  private idle = 0;
  private time = 0;
  private viewName: LobbyView = 'title';
  private from: LobbyPose = LOBBY_POSES.title;
  private pose: Mutable = copyPose(LOBBY_POSES.title);
  private to: LobbyPose = LOBBY_POSES.title;
  private viewT = 1;
  /** 今の移動にかける秒数 */
  private viewS = VIEW_S;
  private warm = 0;
  private warmT = 1;
  private shift = 0;
  private turn = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly options: LobbyOptions,
    private readonly assets: LobbyAssets,
  ) {
    const u = this.uniforms;
    const { scene } = this;
    const own = <T extends { dispose(): void }>(x: T): T => {
      this.owned.push(x);
      return x;
    };
    const floor = own(floorMaterial(u, assets.tileFloor, assets.lightCold, assets.lightWarm, WHITE));
    const wall = own(wallMaterial(u, assets.tileWall, assets.lightCold, assets.lightWarm, WALL_TINT));
    const kick = own(wallMaterial(u, assets.tileKick, assets.lightCold, assets.lightWarm, WHITE));
    const door = own(wallMaterial(u, assets.tileDoor, assets.lightCold, assets.lightWarm, WHITE));
    const paint = own(floorMaterial(u, assets.tileFloor, assets.lightCold, assets.lightWarm, new THREE.Color(4.3, 3.4, 1.3)));
    const paintWhite = own(floorMaterial(u, assets.tileFloor, assets.lightCold, assets.lightWarm, new THREE.Color(4, 4.1, 4)));
    const beam = own(beamMaterial(u));
    const props = own(propsMaterial(u, assets.propsAll, assets.propsRatio));
    const byName: Record<string, THREE.Material> = { floor, wall, kick, door, paint, paintw: paintWhite, steel: beam, crane: beam, props };
    for (const mesh of assets.meshes) {
      const name = (mesh.material as THREE.Material).name.split('.')[0] ?? '';
      mesh.material = byName[name] ?? wall;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      if (name === 'floor' || name.startsWith('paint')) this.notMirrored.push(mesh);
      scene.add(mesh);
    }
    const sky = new THREE.Mesh(own(new THREE.PlaneGeometry(22, 12)), own(skyMaterial(u)));
    sky.position.set(0, 5.2, -37.5);
    scene.add(sky);
    this.addShafts(own);
    this.points = own(pointMaterial(u));
    this.addPoints(own);
    this.addBenchLamp(own);

    // 兵士と銃だけが受ける明かり。焼いた光の向きと色に合わせてある
    this.key = new THREE.DirectionalLight(0xffe6cc, 3.3);
    this.key.position.set(2.5, 4.3, 3.2);
    this.key.castShadow = options.tier !== 'low';
    this.key.shadow.mapSize.setScalar(1024);
    this.key.shadow.radius = 3;
    this.key.shadow.bias = -0.0006;
    this.key.shadow.normalBias = 0.012;
    Object.assign(this.key.shadow.camera, { left: -1.35, right: 1.35, top: 1.5, bottom: -1.35, near: 1, far: 9 });
    this.key.target.position.set(0, 0.95, 0);
    this.rim = new THREE.DirectionalLight(0x9cc4ff, 4.2);
    this.rim.position.set(-3.2, 3.1, -4.2);
    this.rim.target.position.set(0, 1.1, 0);
    this.fill = new THREE.HemisphereLight(0x8fb0d6, 0x3a2f26, 0.5);
    this.ember = new THREE.DirectionalLight(0xff7a34, 0);
    this.ember.position.set(3.2, 1.5, -3);
    this.ember.target.position.set(0, 1.1, 0);
    scene.add(this.key, this.key.target, this.rim, this.rim.target, this.ember, this.ember.target, this.fill);

    this.shade = this.addGroundShade(own);
    this.soldier = assets.soldier ? new LobbySoldier(assets.soldier, assets.armor) : null;
    if (this.soldier) {
      this.soldier.root.rotation.y = 0;
      scene.add(this.soldier.root);
    } else this.shade.visible = false;

    this.benchPivot.position.copy(BENCH);
    scene.add(this.benchPivot);
    this.notMirrored.push(this.shade, this.benchPivot);

    const half = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false } as const;
    const { tier } = options;
    this.targets = {
      main: screenTarget({ samples: tier === 'low' ? 0 : tier === 'medium' ? 2 : 4 }),
      hero: screenTarget({ samples: tier === 'high' ? 4 : 2 }),
      mirror: tier === 'low' ? null : screenTarget({ generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter }),
      down: DOWN.map(() => new THREE.WebGLRenderTarget(4, 4, half)),
    };
    u.uReflect.value = this.targets.mirror?.texture ?? null;
    this.resize();
    this.bakeEnvironment();
  }

  private addShafts(own: <T extends { dispose(): void }>(x: T) => T): void {
    const mat = own(shaftMaterial(this.uniforms));
    const g = own(new THREE.PlaneGeometry(1, 1));
    for (const [x, z, w, h] of [[0.4, -29, 8.5, 7], [0.4, -23, 10.5, 7], [0.5, -16.5, 13, 6.6], [0.4, -9.5, 16, 6]] as const) {
      const card = new THREE.Mesh(g, mat);
      card.position.set(x, h / 2, z);
      card.scale.set(w, h, 1);
      card.renderOrder = 3;
      this.scene.add(card);
      this.notMirrored.push(card);
    }
  }

  private addPoints(own: <T extends { dispose(): void }>(x: T) => T): void {
    const dust = this.options.tier === 'low' ? 60 : 150;
    const total = LAMPS.length + dust;
    const p = new Float32Array(total * 3);
    const tone = new Float32Array(total * 4);
    const size = new Float32Array(total);
    LAMPS.forEach(([x, z], i) => {
      p.set([x, 4.66, z], i * 3);
      tone.set([1.5, 1.05, 0.62, 0], i * 4);
      size[i] = 1.5;
    });
    // 並びは毎回同じでよい。Math.random は試合側の乱数の順を変えるので使わない
    let seed = 11;
    const next = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = LAMPS.length; i < total; i += 1) {
      const near = i % 3 === 0;
      p.set([(next() - 0.5) * (near ? 5 : 9), 0.2 + next() * 3, near ? 2.6 - next() * 4 : -2 - next() * 14], i * 3);
      const k = 0.03 + next() * 0.09;
      tone.set([0.8 * k, 0.95 * k, 1.15 * k, 1], i * 4);
      size[i] = near ? 0.006 + next() * 0.008 : 0.014 + next() * 0.026;
    }
    const g = own(new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    g.setAttribute('tone', new THREE.BufferAttribute(tone, 4));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    const cloud = new THREE.Points(g, this.points);
    cloud.frustumCulled = false;
    cloud.renderOrder = 4;
    this.scene.add(cloud);
    this.notMirrored.push(cloud);
  }

  /** 作業台の蛍光管と、銃の輪郭を出す明かり */
  private addBenchLamp(own: <T extends { dispose(): void }>(x: T) => T): void {
    const tube = new THREE.Mesh(own(new THREE.BoxGeometry(1.9, 0.045, 0.06)), own(new THREE.MeshBasicMaterial({ color: 0xffffff })));
    tube.position.set(BENCH.x, BENCH.y + 1.27, BENCH.z - 0.28);
    tube.name = 'lobby:tube';
    this.scene.add(tube);
    // 壁のクリップボードに留めた標的紙。焼いた光では半分だけ暗くなるので、上に1枚重ねる
    const paper = new THREE.Mesh(own(new THREE.PlaneGeometry(0.172, 0.226)), own(new THREE.MeshBasicMaterial({ map: own(targetSheet()) })));
    paper.position.set(BENCH.x - 0.491, BENCH.y + 0.545, BENCH.z - 0.372);
    paper.rotation.set(-0.02, 0, 0.05);
    paper.name = 'lobby:paper';
    this.scene.add(paper);
    // 板壁の上と下のすき間から奥の外光が見え、装備の画面に明るい帯を作るので、後ろに暗い板を立てる
    const back = own(new THREE.MeshBasicMaterial({ color: 0x0b0d0f }));
    this.benchBack = new THREE.Mesh(own(new THREE.PlaneGeometry(5.2, 2.6)), back);
    this.benchBack.position.set(BENCH.x, BENCH.y + 1.2, BENCH.z - 0.55);
    this.benchBack.name = 'lobby:back';
    this.scene.add(this.benchBack);
    this.benchLights.position.copy(BENCH);
    this.scene.add(this.benchLights);
  }

  private addGroundShade(own: <T extends { dispose(): void }>(x: T) => T): THREE.Group {
    const group = new THREE.Group();
    const plane = own(new THREE.PlaneGeometry(1, 1));
    const cast = own(new THREE.ShadowMaterial({ opacity: 0.44, color: 0x05070a }));
    Object.assign(cast, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
    const shadow = new THREE.Mesh(plane, cast);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.006;
    shadow.scale.setScalar(4);
    shadow.receiveShadow = true;
    const contact = own(new THREE.ShaderMaterial({
      name: 'lobby:contact',
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      // 両足の下だけを濃くする
      fragmentShader: `varying vec2 vUv;
void main() {
  vec2 p = (vUv - 0.5) * 1.5;
  float a = exp(-pow(length((p - vec2(0.13, 0.01)) * vec2(1.0, 0.62)) * 8.5, 2.0));
  float b = exp(-pow(length((p + vec2(0.13, 0.03)) * vec2(1.0, 0.62)) * 8.5, 2.0));
  float w = exp(-pow(length(p) * 3.2, 2.0));
  gl_FragColor = vec4(vec3(0.05, 0.06, 0.08), clamp(a * 0.42 + b * 0.42 + w * 0.22, 0.0, 0.66));
}`,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendSrc: THREE.SrcAlphaFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    }));
    const blob = new THREE.Mesh(plane, contact);
    blob.rotation.x = -Math.PI / 2;
    blob.position.y = 0.008;
    blob.scale.setScalar(1.5);
    blob.renderOrder = 1;
    group.add(shadow, blob);
    this.scene.add(group);
    return group;
  }

  private bakeEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = bakeCards(pmrem, HANGAR_LIGHTS, [0.035, 0.048, 0.066]);
    this.benchEnv = bakeCards(pmrem, BENCH_LIGHTS, [0.03, 0.032, 0.036]);
    pmrem.dispose();
    this.scene.environment = this.env.texture;
  }

  /** 最初の1コマで止まらないよう、使うプログラムを先に作っておく */
  async compile(): Promise<void> {
    this.renderer.setRenderTarget(this.targets.main);
    try {
      await this.renderer.compileAsync(this.scene, this.camera);
    } finally {
      this.renderer.setRenderTarget(null);
    }
  }

  setView(view: LobbyView, cut: boolean): void {
    if (view === this.viewName && !cut) return;
    this.viewName = view;
    if (view === 'none') return;
    this.from = copyPose(this.pose);
    this.to = LOBBY_POSES[view];
    this.viewS = VIEW_S;
    this.viewT = cut ? 1 : 0;
    if (cut) this.pose = copyPose(this.to);
    if (this.to.warm !== this.warm) this.warmT = cut ? 1 : 0;
    if (cut) this.warm = this.to.warm;
    if (view === 'armory') {
      this.benchIn = cut ? 1 : 0;
      this.yaw = 0;
      this.pitch = 0;
      this.idle = 0;
    }
  }

  arrive(): void {
    if (this.viewName !== 'title') return;
    this.from = copyPose(ARRIVE_POSE);
    this.viewS = ARRIVE_S;
    this.viewT = 0;
  }

  setHold(pick: LobbyWeaponPick | null, instant: boolean): void {
    if (!this.soldier || !pick) return;
    this.soldier.hold(buildLobbyGun(pick), pick, instant);
  }

  setBench(pick: BenchPick | null, instant: boolean): void {
    const key = JSON.stringify(pick);
    if (key === this.benchKey) return;
    const swap = this.benchItem !== null && pick !== null && 'weaponId' in pick && this.benchKey.includes(`"weaponId":"${pick.weaponId}"`);
    this.benchKey = key;
    this.benchItem?.dispose();
    this.benchItem = null;
    this.benchPivot.clear();
    if (!pick) return;
    const item = 'grenade' in pick ? buildLobbyGrenade(pick.grenade) : buildLobbyGun(pick, true);
    if (!item) return;
    this.benchItem = item;
    const grenade = 'grenade' in pick;
    // 銃口を右へ向け、見た目の長さをそろえる
    const scale = grenade ? 1.36 : Math.min(1.3, 0.95 / Math.max(item.size.z, item.size.y * 1.9, 0.2));
    item.root.scale.setScalar(scale);
    item.root.position.copy(item.center).multiplyScalar(-scale);
    const turn = new THREE.Group();
    turn.rotation.y = grenade ? -0.5 : -Math.PI / 2;
    turn.add(item.root);
    this.benchPivot.add(turn);
    this.benchPivot.userData.lift = (item.size.y * scale) / 2 + (grenade ? 0.03 : 0.05);
    // 部品や迷彩だけを替えた時は、置き直さずその場で差し替わって見せる
    if (!swap) {
      this.yaw = 0;
      this.pitch = 0;
      this.benchIn = instant ? 1 : 0.25;
    }
    this.idle = 0;
  }

  spin(dx: number, dy: number): void {
    this.yaw += dx * 0.008;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.006, -0.5, 0.75);
    this.spinV = dx * 0.008;
    this.idle = 0;
  }

  resize(): void {
    const size = this.renderer.getDrawingBufferSize(this.screen);
    const k = Math.min(1, Math.sqrt(MAX_PIXELS / Math.max(1, size.x * size.y)));
    const w = Math.max(4, Math.round(size.x * k));
    const h = Math.max(4, Math.round(size.y * k));
    this.targets.main.setSize(w, h);
    this.targets.mirror?.setSize(Math.ceil(w / 3), Math.ceil(h / 3));
    this.targets.down.forEach((t, i) => t.setSize(Math.ceil(w / DOWN[i]!), Math.ceil(h / DOWN[i]!)));
    this.camera.aspect = size.x / Math.max(1, size.y);
    this.output.uniforms.uAspect!.value = this.camera.aspect;
  }

  /** 兵士の息づかいしか動いていない。30コマでも見分けがつかないので、描く回数を半分にできる */
  get settled(): boolean {
    const goal = this.options.reducedMotion() ? ZERO2 : this.look;
    return this.viewT >= 1 && this.warmT >= 1 && this.viewName !== 'armory' && goal.distanceToSquared(this.look2) < 0.002;
  }

  render(dt: number): void {
    const still = this.options.reducedMotion();
    this.time += still ? 0 : dt;
    this.advance(dt, still);
    const { renderer, uniforms: u } = this;
    const armory = this.viewName === 'armory' || this.benchNear();
    if (this.soldier) {
      this.soldier.root.visible = this.viewName !== 'armory' || this.viewT < 0.6;
      if (this.soldier.root.visible) this.soldier.update(dt, still);
    }
    this.shade.visible = this.soldier?.root.visible === true;
    this.benchPivot.visible = armory && this.benchItem !== null;
    if (this.benchBack) this.benchBack.visible = armory;
    this.placeBench(dt, still);
    this.placeLights(armory);
    u.uTime.value = this.time;
    u.uWarm.value = this.warm;

    const { shadowMap } = renderer;
    const keep = { auto: shadowMap.autoUpdate, need: shadowMap.needsUpdate, exposure: renderer.toneMappingExposure };
    renderer.toneMappingExposure = this.pose.exposure;
    shadowMap.autoUpdate = false;
    const mirror = this.to.blur < 0.5 ? this.targets.mirror : null;
    // 影と映り込みはゆっくりしか変わらない。カメラが止まっている間は1コマおきに、どちらか片方だけを描き直す
    this.turn = !this.turn;
    const moving = this.viewT < 1 || !this.drawn;
    // 影を落とすのは室内の灯だけ。消えている間は要らない
    shadowMap.needsUpdate = this.warm > 0.01 && (moving || this.turn || mirror === null);
    if (mirror && (moving || !this.turn)) this.renderMirror(mirror);
    else if (!mirror) u.uReflectOn.value = 0;
    // 細かく描いた主役は後で重ねるので、こちらでは描かない
    const hero = this.renderHero(armory);
    if (hero) hero.visible = false;
    renderer.setRenderTarget(this.targets.main);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    if (hero) hero.visible = true;
    shadowMap.autoUpdate = keep.auto;
    shadowMap.needsUpdate = keep.need;
    renderer.toneMappingExposure = keep.exposure;
    this.renderOutput();
    this.drawn = true;
  }

  /**
   * 兵士と台の上の銃だけを、画面と同じ細かさで描き直す。背景は広い画面では間引いて描くので、
   * 一緒に描くと、いちばん見たい所がにじむ。
   */
  private renderHero(armory: boolean): THREE.Object3D | null {
    const { renderer, scene, camera, heroCamera: cam, screen, output } = this;
    const hero = armory && this.benchPivot.visible ? this.benchPivot : this.soldier?.root.visible ? this.soldier.root : null;
    const wanted = hero !== null && this.viewName !== 'title' && this.pose.blur < 0.2 && (armory || this.options.tier !== 'low');
    output.uniforms.uHeroOn!.value = wanted ? 1 : 0;
    if (!wanted) return null;
    camera.updateMatrixWorld();
    const box = armory ? this.heroBox.setFromObject(hero) : this.heroBox.set(HERO_MIN, HERO_MAX);
    const at = new THREE.Vector3();
    let [x0, y0, x1, y1] = [1, 1, 0, 0];
    for (let i = 0; i < 8; i += 1) {
      at.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(camera);
      x0 = Math.min(x0, at.x * 0.5 + 0.5);
      x1 = Math.max(x1, at.x * 0.5 + 0.5);
      y0 = Math.min(y0, at.y * 0.5 + 0.5);
      y1 = Math.max(y1, at.y * 0.5 + 0.5);
    }
    // 画素の並びを画面と合わせる。1画素でもずれると、また補間でにじむ
    const left = Math.max(0, Math.floor((x0 * screen.x) / 16) * 16);
    const low = Math.max(0, Math.floor((y0 * screen.y) / 16) * 16);
    const w = Math.min(screen.x - left, Math.ceil((x1 * screen.x - left) / 16) * 16);
    const h = Math.min(screen.y - low, Math.ceil((y1 * screen.y - low) / 16) * 16);
    if (w < 16 || h < 16) {
      output.uniforms.uHeroOn!.value = 0;
      return null;
    }
    const target = this.targets.hero;
    // 描く広さは毎コマ少し変わる。大きくなった時だけ作り直し、使う所だけを切り出す
    if (target.width < w || target.height < h) target.setSize(Math.max(target.width, w + 64), Math.max(target.height, h + 64));
    target.viewport.set(0, 0, w, h);
    target.scissor.set(0, 0, w, h);
    target.scissorTest = true;
    (output.uniforms.uHero!.value as THREE.Vector4).set(left / screen.x, low / screen.y, target.width / screen.x, target.height / screen.y);
    // 外側には前に広く描いた時の絵が残っている
    (output.uniforms.uHeroUsed!.value as THREE.Vector2).set(w / target.width, h / target.height);
    output.uniforms.tHero!.value = target.texture;
    // 自動の更新に任せると、置き場所が原点のまま変わらない
    cam.matrixWorldAutoUpdate = false;
    cam.matrixWorld.copy(camera.matrixWorld);
    cam.matrixWorldInverse.copy(camera.matrixWorldInverse);
    cam.near = camera.near;
    cam.far = camera.far;
    const [sx, sy] = [screen.x / w, screen.y / h];
    cam.projectionMatrix.set(sx, 0, 0, sx * (1 - (2 * left + w) / screen.x), 0, sy, 0, sy * (1 - (2 * low + h) / screen.y), 0, 0, 1, 0, 0, 0, 0, 1).multiply(camera.projectionMatrix);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    const shown = scene.children.map((o) => o.visible);
    for (const o of scene.children) if (o !== hero && !(o instanceof THREE.Light)) o.visible = false;
    const color = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, cam);
    renderer.setClearColor(color, alpha);
    scene.children.forEach((o, i) => (o.visible = shown[i]!));
    return hero;
  }

  private renderMirror(target: THREE.WebGLRenderTarget): void {
    const { camera, mirror, renderer, uniforms: u } = this;
    camera.updateMatrixWorld();
    // 床(y=0)の下に置いた鏡のカメラ。上下を返した場所から同じ画角で見上げる
    const e = camera.matrixWorld.elements;
    mirror.position.set(e[12]!, -e[13]!, e[14]!);
    mirror.up.set(e[4]!, -e[5]!, e[6]!);
    mirror.lookAt(e[12]! - e[8]!, -e[13]! + e[9]!, e[14]! - e[10]!);
    mirror.updateMatrixWorld();
    mirror.projectionMatrix.copy(camera.projectionMatrix);
    mirror.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    u.uReflectMatrix.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(mirror.projectionMatrix).multiply(mirror.matrixWorldInverse);
    const shown = this.notMirrored.map((o) => o.visible);
    for (const o of this.notMirrored) o.visible = false;
    u.uReflectOn.value = 0;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(this.scene, mirror);
    this.notMirrored.forEach((o, i) => (o.visible = shown[i]!));
    u.uReflectOn.value = 1;
  }

  private renderOutput(): void {
    const { renderer, quad, blur, output, targets } = this;
    const pass = (from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget, spread: number, mat = blur.next): void => {
      mat.uniforms.tSrc!.value = from.texture;
      (mat.uniforms.uTexel!.value as THREE.Vector2).set(spread / from.width, spread / from.height);
      quad.material = mat;
      renderer.setRenderTarget(to);
      quad.render(renderer);
    };
    const [soft, wide, c, d] = targets.down as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
    blur.first.uniforms.uBlur!.value = this.pose.blur;
    pass(targets.main, soft, 1, blur.first);
    pass(soft, wide, 1);
    pass(wide, c, 1);
    pass(c, d, 1);
    pass(d, c, 0.75);
    pass(c, wide, 0.75);
    output.uniforms.tMain!.value = targets.main.texture;
    output.uniforms.tSoft!.value = soft.texture;
    output.uniforms.tWide!.value = wide.texture;
    output.uniforms.uBlur!.value = this.pose.blur;
    output.uniforms.uTime!.value = this.time % 10;
    quad.material = output;
    renderer.setRenderTarget(null);
    quad.render(renderer);
  }

  private advance(dt: number, still: boolean): void {
    this.viewT = Math.min(1, this.viewT + dt / this.viewS);
    const k = easeView(this.viewT);
    const { from, to, pose } = this;
    for (let i = 0; i < 3; i += 1) {
      pose.at[i] = from.at[i]! + (to.at[i]! - from.at[i]!) * k;
      pose.to[i] = from.to[i]! + (to.to[i]! - from.to[i]!) * k;
      pose.focus[i] = from.focus[i]! + (to.focus[i]! - from.focus[i]!) * k;
    }
    pose.fov = from.fov + (to.fov - from.fov) * k;
    pose.blur = from.blur + (to.blur - from.blur) * k;
    pose.exposure = from.exposure + (to.exposure - from.exposure) * k;

    // 灯は点いてすぐ1度だけ落ち、それから安定する
    if (this.warmT < 1) {
      this.warmT = Math.min(1, this.warmT + dt / (still ? 0.3 : 0.62));
      const t = this.warmT;
      const flick = still ? t : t < 0.12 ? t / 0.12 * 0.7 : t < 0.26 ? 0.18 : Math.min(1, 0.45 + (t - 0.26) * 1.4);
      this.warm = to.warm > 0 ? flick * to.warm : (1 - t) * this.warm;
    }

    const cam = this.camera;
    this.look2.lerp(still ? ZERO2 : this.look, 1 - Math.exp(-dt * 3.2));
    const drift = this.viewName === 'title' ? 1 : 0.35;
    const t = this.time;
    const armory = this.viewName === 'armory';
    const px = armory ? 0.035 : 0.06;
    cam.position.set(
      pose.at[0] + Math.sin(t * 0.17) * 0.12 * drift + this.look2.x * px,
      pose.at[1] + Math.sin(t * 0.23) * 0.02 * drift - this.look2.y * px * 0.4,
      pose.at[2] + Math.cos(t * 0.13) * 0.08 * drift,
    );
    const hit = this.viewS === ARRIVE_S ? this.viewT * ARRIVE_S - ARRIVE_HIT.at : -1;
    if (hit > 0 && this.viewT < 1) {
      const m = Math.exp(-hit * 11) * ARRIVE_HIT.m;
      cam.position.x += Math.sin(hit * 190) * m;
      cam.position.y += Math.cos(hit * 230) * m;
    }
    cam.fov = viewFov(this.viewName, pose.fov, cam.aspect);
    cam.lookAt(pose.to[0], pose.to[1], pose.to[2]);
    const shift = soldierShift(this.viewName, cam.aspect);
    this.shift += (shift - this.shift) * (1 - Math.exp(-dt * 9));
    if (this.viewT === 0 || !this.drawn) this.shift = shift;
    cam.updateProjectionMatrix();
    // 画面の比ごとに兵士を右へ寄せる(見る向きは変えない)
    cam.projectionMatrix.elements[8]! -= this.shift * 2;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    (this.uniforms.uFocus.value as THREE.Vector3).fromArray(pose.focus);
    this.points.uniforms.uScale!.value = this.targets.main.height / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
  }

  private benchNear(): boolean {
    return this.viewT < 0.5 && this.from.at[0] > 1.5;
  }

  private placeBench(dt: number, still: boolean): void {
    const item = this.benchItem;
    if (!item || !this.benchPivot.visible) return;
    this.benchIn = Math.min(1, this.benchIn + dt / 0.42);
    const k = still ? 1 : easeView(this.benchIn);
    this.idle += dt;
    this.yaw += this.spinV;
    this.spinV *= Math.exp(-dt * 7);
    // 触っていない間は、ごくゆっくり左右へ振って立体を見せる
    const idle = still ? 0 : Math.sin(Math.max(0, this.idle - 0.4) * 0.5) * 0.2 * Math.min(1, this.idle);
    const lift = (this.benchPivot.userData.lift as number | undefined) ?? 0.15;
    this.benchPivot.position.set(LOBBY_POSES.armory.to[0], BENCH.y + lift + (1 - k) * 0.07, BENCH.z + 0.1);
    this.benchPivot.rotation.set(0.12 + this.pitch, this.yaw + idle - 0.3 - (1 - k) * 0.35, 0, 'YXZ');
    if (still) return;
    const t = this.time;
    for (const n of item.nodes) {
      if (n.kind === 'recip') n.node.position.z = Math.max(0, Math.sin(t * 1.1 + n.phase)) * 0.004;
      else if (n.kind === 'spin') n.node.rotation.z += dt * 0.15;
    }
  }

  /** 明かりの数はプログラムの一部なので、増減させず置き場所だけを変える */
  private placeLights(armory: boolean): void {
    const w = this.warm;
    if (armory) {
      this.key.position.set(BENCH.x + 0.5, BENCH.y + 1.15, BENCH.z + 1.5);
      this.key.target.position.copy(this.benchPivot.position);
      this.key.intensity = 4.4;
      this.key.color.setHex(0xfff4e6);
      this.rim.position.set(BENCH.x - 1.7, BENCH.y + 1, BENCH.z - 1.5);
      this.rim.target.position.copy(this.benchPivot.position);
      this.rim.intensity = 5.5;
      this.fill.intensity = 0.45;
      this.ember.intensity = 0;
    } else {
      this.key.position.set(2.5, 4.3, 3.2);
      this.key.target.position.set(0, 0.95, 0);
      this.key.intensity = 7.6 * w;
      this.key.color.setHex(0xffe6cc);
      this.rim.position.set(-3.2, 3.1, -4.2);
      this.rim.target.position.set(0, 1.1, 0);
      this.rim.intensity = 8.5;
      this.ember.intensity = 4.5 * w;
      this.fill.intensity = 0.14 + 0.5 * w;
    }
    this.scene.environment = (armory ? this.benchEnv : this.env)?.texture ?? null;
    this.scene.environmentIntensity = armory ? 0.95 : 0.16 + 0.95 * w;
    const tube = this.scene.getObjectByName('lobby:tube') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    const paper = this.scene.getObjectByName('lobby:paper') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
    paper.material.color.setRGB(0.02 + 0.5 * w, 0.024 + 0.42 * w, 0.03 + 0.31 * w);
    tube.material.color.setRGB(0.03 + 2.4 * w, 0.03 + 2 * w, 0.03 + 1.5 * w);
  }

  dispose(): void {
    this.soldier?.dispose();
    this.benchItem?.dispose();
    for (const x of this.owned) x.dispose();
    for (const m of this.assets.meshes) m.geometry.dispose();
    this.assets.dispose();
    this.targets.main.dispose();
    this.targets.hero.dispose();
    this.targets.mirror?.dispose();
    for (const t of this.targets.down) t.dispose();
    this.env?.dispose();
    this.benchEnv?.dispose();
    this.blur.first.dispose();
    this.blur.next.dispose();
    this.output.dispose();
    this.quad.dispose();
    this.key.shadow.dispose();
    this.scene.clear();
    this.renderer.setRenderTarget(null);
  }
}

const ZERO2 = new THREE.Vector2();
/** 兵士と、手に持った銃が収まる箱 */
const HERO_MIN = new THREE.Vector3(-1.3, -0.03, -0.6);
const HERO_MAX = new THREE.Vector3(1.05, 2.12, 0.75);

/** 金属に映す明かりの板。向き(度)、高さ(度)、幅と高さ(m)、色。向きは 0 がカメラ側、180 が奥 */
type LightCard = readonly [number, number, number, number, readonly [number, number, number]];
/** 奥の扉、天井の灯、床の照り返し。正面側の暖かい1枚が、兵士の胸と銃の面を起こす */
const HANGAR_LIGHTS: readonly LightCard[] = [
  [180, 9, 2.4, 2.4, [1.5, 1.9, 2.4]],
  [40, 42, 2.4, 1, [9, 6.9, 4.9]],
  [-132, 30, 1.2, 3, [3.2, 4.4, 6.2]],
  [-32, 8, 2, 2, [1.1, 1, 0.9]],
  [6, 16, 2.4, 1.6, [2.6, 2.3, 1.9]],
  [165, 52, 0.7, 0.5, [7, 5, 3]],
  [-160, 58, 0.7, 0.5, [7, 5, 3]],
  [0, -50, 8, 5, [0.1, 0.085, 0.065]],
];
/** 台の上の銃に映す。平らな面は1方向しか映さないので、正面側に縦の明暗を何本か置き、面の中に濃淡を出す */
const BENCH_LIGHTS: readonly LightCard[] = [
  [-24, 16, 0.8, 5, [1.9, 2.05, 2.3]],
  [-4, 24, 0.5, 4, [1, 1.08, 1.2]],
  [18, 20, 1.1, 5, [2.9, 3.1, 3.4]],
  [44, 10, 0.9, 5, [0.6, 0.74, 0.95]],
  [0, 74, 5, 2.2, [10, 10, 10]],
  // 見下ろす向きに置いた銃の横の面は、水平より下を映す
  [-27, -12, 0.55, 1.1, [3, 3.1, 3.3]],
  [-54, -15, 0.9, 1.9, [0.45, 0.55, 0.7]],
  [-6, -17, 0.8, 1.9, [0.5, 0.54, 0.6]],
  [-78, 18, 1.2, 4, [2.4, 3.3, 4.8]],
  [96, 12, 1, 4, [1.6, 2, 2.8]],
  [180, 34, 4, 1.2, [3.6, 3.5, 3.3]],
  [0, -50, 6, 3, [0.1, 0.09, 0.08]],
];
function bakeCards(pmrem: THREE.PMREMGenerator, cards: readonly LightCard[], ambient: readonly [number, number, number]): THREE.WebGLRenderTarget {
  const room = new THREE.Scene();
  room.background = new THREE.Color(...ambient);
  const g = new THREE.PlaneGeometry(1, 1);
  for (const [az, el, w, h, color] of cards) {
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(...color), side: THREE.DoubleSide }));
    m.position.setFromSphericalCoords(5, THREE.MathUtils.degToRad(90 - el), THREE.MathUtils.degToRad(az));
    m.scale.set(w, h, 1);
    m.lookAt(0, 0, 0);
    room.add(m);
  }
  const target = pmrem.fromScene(room, 0.01, 0.1, 20);
  for (const m of room.children) ((m as THREE.Mesh).material as THREE.Material).dispose();
  g.dispose();
  return target;
}

/** ぼかしの段。元の絵の何分の1か */
const DOWN = [4, 8, 16, 32] as const;
/** これ以上は細かくしない。DOM の文字はこの上に元の細かさで載る */
const MAX_PIXELS = 1_950_000;

/**
 * 画面に出す明るさ(圧縮して sRGB)で書く8ビットの描画先。半精度の半分の帯域で済む。
 * three は XR 用の描画先にだけ、明るさの圧縮と sRGB への変換を掛けるので、その印を借りる。
 */
function screenTarget(options: THREE.RenderTargetOptions): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(4, 4, { ...options, colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8' });
  return Object.assign(target, { isXRRenderTarget: true });
}

/** 射撃場の標的紙 */
function targetSheet(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 192;
  c.height = 252;
  const g = c.getContext('2d')!;
  g.fillStyle = '#efeadd';
  g.fillRect(0, 0, 192, 252);
  g.fillStyle = '#2b2d2e';
  g.beginPath();
  g.ellipse(96, 72, 23, 29, 0, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.moveTo(34, 226);
  g.bezierCurveTo(30, 126, 52, 112, 82, 104);
  g.lineTo(110, 104);
  g.bezierCurveTo(140, 112, 162, 126, 158, 226);
  g.fill();
  g.strokeStyle = 'rgba(239, 234, 221, 0.75)';
  g.lineWidth = 2;
  for (const r of [16, 32, 48]) {
    g.beginPath();
    g.ellipse(96, 160, r * 0.8, r, 0, 0, Math.PI * 2);
    g.stroke();
  }
  // 弾の穴。真ん中に集まっている
  g.fillStyle = '#efeadd';
  for (const [x, y] of [[92, 152], [99, 158], [96, 166], [104, 149], [88, 162], [97, 70]] as const) {
    g.beginPath();
    g.arc(x, y, 3.4, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

interface Mutable extends LobbyPose {
  at: [number, number, number];
  to: [number, number, number];
  focus: [number, number, number];
  fov: number;
  blur: number;
  exposure: number;
}

function copyPose(p: LobbyPose): Mutable {
  return { ...p, at: [...p.at], to: [...p.to], focus: [...p.focus] };
}
