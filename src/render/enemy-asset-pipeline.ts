import * as THREE from 'three';
import { fetchIntoCache } from '../core/prefetch';
import { createBotMotion, type BotMotion } from '../game/bot-motion';
import type { EnemyVisualState } from '../game/bot';
import { CrowdView } from './crowd-draw';
import type { GltfRuntime } from './gltf-runtime.js';
import { twice } from './pack-files';
import { CrowdBatch, createCrowdDepthMaterial, PoseTexture, registerCrowd } from './skinned-crowd';
import {
  createSoldierMaterial, loadSoldierPack, paletteRow, parseSoldierManifest, SOLDIER_VARIANTS, soldierFile, soldierPalette,
  type SoldierPack, type SoldierSide, type SoldierUniforms, type SoldierVariant,
} from './soldier-model';
import { pickFall, SoldierFall, type FallCause, type FallStyle } from './soldier-fall';
import {
  createSoldierInput, SOLDIER_BONE_COUNT, SOLDIER_JOINTS, SOLDIER_POSE, SoldierRig, wrapAngle, writeSoldierPose, type SoldierInput, type SoldierStance,
} from './soldier-rig';

// 兵士(人型、達人、巨躯)の見た目。全員を同じモデルのまとめ描きで描き、遠くでも近くでも同じ兵士に見せる。
// 読み込みに失敗した時は何もせず、元の簡易人形(bot.ts、humanoid-crowd.ts)がそのまま残る。

const MANIFEST = soldierFile('assets/aaa/enemies/manifest.json');
const LIVE_ROWS = 72;
const CORPSES = 14;
const SHADOWS = 20;
/** 影を落とす体の数の目安。まとめて1回で描くので、数を増やしても呼び出しは増えない */
const SHADOW_BODIES = 14;
/** 倒れてから薄れ始めるまでと、消えるまで */
const CORPSE_STAY_S = 7;
const CORPSE_FADE_S = 1.1;
const AVATAR_UID = -1;
const LOD_KEEP = 1.08; // 境目で行ったり来たりしないための遊び

export type SoldierQuality = 'low' | 'medium' | 'high';
const LOD_DISTANCE: Record<SoldierQuality, readonly [number, number]> = {
  low: [4, 14], medium: [9, 27], high: [12, 35],
};

/** 兵士の見た目が Bot から読むもの */
export interface SoldierTarget {
  readonly uid: number;
  readonly team: number;
  readonly kind: string;
  readonly tier: string;
  readonly group: THREE.Group;
  readonly motion: BotMotion;
  readonly aimDir: THREE.Vector3;
  readonly enemyVisualFloorOffsetY: number;
  readonly enemyVisualScale: number;
  getEnemyVisualState(out: EnemyVisualState): void;
  setExternalEnemyVisual(root: THREE.Object3D | null): void;
  /** 装備の組。無ければ uid から決まる */
  readonly variant?: SoldierVariant;
}

export interface SoldierWorld {
  /** 敵と味方の目印の色 */
  readonly colors: { readonly enemy: number; readonly ally: number };
  readonly playerTeam: number;
  readonly quality: SoldierQuality;
  /** 暗いステージ。敵が闇に溶けないように少しだけ持ち上げる */
  readonly night?: boolean;
  /** 影を落とす太陽 */
  readonly sun?: () => THREE.DirectionalLight | null;
  /** p から dir(長さ1)へ max まで。壁や床までの距離 */
  readonly probe?: (p: THREE.Vector3, dir: THREE.Vector3, max: number) => number;
}

export interface EnemyAssetLoadReport {
  readonly ready: boolean;
  readonly actors: number;
  readonly errors: readonly string[];
}

export interface SoldierSnapshot {
  readonly uid: number;
  readonly team: number;
  readonly side: SoldierSide;
  readonly variant: SoldierVariant;
  readonly alive: boolean;
  readonly visible: boolean;
  readonly lod: number;
  readonly distanceM: number;
  readonly action: string;
  readonly replay: boolean;
}

export interface EnemyAssetAuditSnapshot {
  readonly ready: boolean;
  readonly drawn: number;
  readonly corpses: number;
  readonly actors: readonly SoldierSnapshot[];
}

export function enemyVariantFor(uid: number, team: number): SoldierVariant {
  const n = SOLDIER_VARIANTS.length;
  return SOLDIER_VARIANTS[(((Math.trunc(uid) * 5 + Math.trunc(team) * 3) % n) + n) % n]!;
}

/** 距離から細かさを選ぶ。前の段から離れる時だけ、少し余分に動いてから替える */
export function selectEnemyLod(distance: number, [near, far]: readonly [number, number], previous: number): number {
  const a = near * (previous === 0 ? LOD_KEEP : 1);
  const b = far * (previous === 1 ? LOD_KEEP : 1);
  return distance < a ? 0 : distance < b ? 1 : 2;
}

/** 遠い敵だけに付く縁取りの強さ。20mから効き始め、60mで25% */
export function rimStrength(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - 20) / 40));
  return 0.25 * t * t * (3 - 2 * t);
}

const baseDir = (base: string): string => (base.endsWith('/') ? base : `${base}/`);

/** 出撃で使う兵士のモデルと絵を、展開せずに先に取っておく。 */
export async function prefetchEnemyAssets(base: string = import.meta.env.BASE_URL): Promise<void> {
  const url = `${baseDir(base)}${MANIFEST}`;
  try {
    const response = await fetch(url, { priority: 'low' });
    if (!response.ok) return;
    const manifest = parseSoldierManifest(await response.json());
    const dir = url.slice(0, url.lastIndexOf('/') + 1);
    await Promise.all([...manifest.lods.map((lod) => lod.url), ...Object.values(manifest.textures)]
      .map((name) => fetchIntoCache(`${dir}${soldierFile(name)}`)));
  } catch {
    // 先読みの失敗は出撃時の通常の読込に任せる
  }
}

/** 兵種ごとの、支え手を置く握把からの距離 */
const SUPPORT: Record<SoldierVariant, number> = {
  rifleman: 0.27, breacher: 0.265, scout: 0.235, marksman: 0.28, support: 0.255, medic: 0.235,
};

interface Actor {
  readonly target: SoldierTarget;
  readonly marker: THREE.Object3D;
  readonly state: EnemyVisualState;
  readonly input: SoldierInput;
  readonly rig: SoldierRig;
  readonly row: number;
  readonly variant: number;
  readonly palette: number;
  readonly side: SoldierSide;
  x: number;
  y: number;
  z: number;
  /** 段差を上り下りする時に、体の高さをなめらかに追わせる */
  lift: number;
  /** 当たり判定の足元から、見えている地面までの差。壁や床から少し浮いて止まるため */
  sole: number;
  soleWant: number;
  seen: boolean;
  lod: number;
  /** まだ姿勢に反映していない時間 */
  owed: number;
  shots: number;
  hits: number;
  reloads: number;
  replayShots: number;
  replayShotsSeen: number;
  sinceShot: number;
  reloadLeft: number;
  flash: number;
  alive: boolean;
  posed: boolean;
  /** AI が motion を書いているか。書いていない間は位置の動きから推し量る */
  driven: boolean;
  lastActionS: number;
  /** 合図の経過(秒)と、合図を送る相手の位置。-1 なら出していない */
  signalS: number;
  signalTo: THREE.Vector3 | null;
  fall: SoldierFall | null;
  fallS: number;
  /** 倒れる姿勢を最後に書いた更新の番号 */
  shown: number;
}

interface Corpse {
  readonly fall: SoldierFall;
  readonly row: number;
  readonly matrix: THREE.Matrix4;
  variant: number;
  palette: number;
  uid: number;
  age: number;
  lod: number;
  used: boolean;
  settled: boolean;
  shown: number;
}

const newState = (): EnemyVisualState => ({
  alive: true, visible: true, aiState: 'patrol', speedMps: 0, shotSerial: 0, reloadSerial: 0, hitSerial: 0,
  hitFromBack: false, hitYaw: 0, hitHead: false, hitBlast: false, dying01: 0, killcamReplay: false, killcamDeath01: 0,
});

const MATRIX = new THREE.Matrix4();
const ORIGIN = new THREE.Vector3();
const DIRECTION = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);
/** bot.ts の倒れる演出の長さ。録画の再生では、ここまでの割合だけが渡ってくる */
const REPLAY_DEATH_S = 0.6;
const SIGNAL_S = 1.7;

export class EnemyAssetPipeline {
  private readonly abort = new AbortController();
  private readonly targets = new Map<number, SoldierTarget>();
  private readonly actors = new Map<number, Actor>();
  private readonly freeRows: number[] = [];
  private readonly corpses: Corpse[] = [];
  private readonly view = new CrowdView();
  private readonly group = new THREE.Group();
  private poses: PoseTexture | null = null;
  private pack: SoldierPack | null = null;
  private runtime: GltfRuntime | null = null;
  private palette: THREE.DataTexture | null = null;
  private materials: THREE.Material[] = [];
  /** [細かさ][兵種] */
  private solid: CrowdBatch[][] = [];
  private fading: CrowdBatch[] = [];
  private shadows: CrowdBatch | null = null;
  private uniforms: SoldierUniforms | null = null;
  private unhook: (() => void) | null = null;
  private loading: Promise<EnemyAssetLoadReport> | null = null;
  private disposed = false;
  private ready = false;
  private tick = 0;
  private readonly shadowBias = { value: 0 };
  private drawn = 0;
  private avatar: THREE.Group | null = null;
  private shadowRange = 24;
  private zoomBase: number;
  private debugLod: number | null = null;
  private readonly debugPoses = new Map<number, Partial<SoldierInput>>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly world: SoldierWorld,
  ) {
    this.zoomBase = Math.tan((75 * Math.PI) / 360);
    this.group.name = 'soldiers';
  }

  get isReady(): boolean {
    return this.ready && !this.disposed;
  }

  register(target: SoldierTarget): void {
    if (this.disposed) return;
    this.targets.set(target.uid, target);
    if (this.ready) this.attach(target);
  }

  unregister(target: SoldierTarget): void {
    this.targets.delete(target.uid);
    this.detach(target.uid);
  }

  load(manifestUrl?: string): Promise<EnemyAssetLoadReport> {
    this.loading ??= this.loadOnce(manifestUrl);
    return this.loading;
  }

  private async loadOnce(manifestUrl = `${baseDir(import.meta.env.BASE_URL)}${MANIFEST}`): Promise<EnemyAssetLoadReport> {
    const errors: string[] = [];
    try {
      const { signal } = this.abort;
      const manifest = await twice(async () => {
        const response = await fetch(manifestUrl, { signal });
        if (!response.ok) throw new Error(`兵士の manifest HTTP ${response.status}`);
        return parseSoldierManifest(await response.json());
      }, signal);
      const { createGltfRuntime } = await twice(() => import('./gltf-runtime.js'), signal);
      const base = baseDir(import.meta.env.BASE_URL);
      this.runtime = createGltfRuntime(this.renderer, base, {});
      const low = this.world.quality === 'low';
      const dir = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
      this.pack = await loadSoldierPack(this.runtime, manifest, dir, { half: low, anisotropy: low ? 1 : 4 }, signal);
      if (this.disposed) throw new DOMException('試合が終わった', 'AbortError');
      this.build(this.pack);
      await this.renderer.compileAsync(this.group, this.camera, this.scene);
      if (this.disposed) throw new DOMException('試合が終わった', 'AbortError');
      this.ready = true;
      for (const target of this.targets.values()) this.attach(target);
    } catch (error) {
      if (!this.disposed) errors.push(error instanceof Error ? error.message : String(error));
      this.ready = false;
      this.release();
    }
    return { ready: this.ready, actors: this.actors.size, errors };
  }

  private build(pack: SoldierPack): void {
    const poses = (this.poses = new PoseTexture(SOLDIER_BONE_COUNT, LIVE_ROWS + CORPSES));
    this.palette = soldierPalette(this.world.colors);
    this.uniforms = {
      uSoldierLook: { value: new THREE.Vector2(this.world.night ? 1.7 : 1, this.world.night ? 0.13 : 0.012) },
      uSoldierPalette: { value: this.palette },
      uSoldierMask: { value: pack.mask },
    };
    const solid = createSoldierMaterial(pack, poses, this.uniforms, false);
    const fade = createSoldierMaterial(pack, poses, this.uniforms, true);
    const depth = createCrowdDepthMaterial(poses, 'soldier', this.shadowBias);
    this.materials = [solid, fade, depth];
    this.solid = pack.shapes.map((row) => row.map((geometry) => new CrowdBatch({ geometry, material: solid, depth, capacity: LIVE_ROWS })));
    // 薄れる死体は近くでしか見分けが付かないので、中くらいの形だけで描く
    this.fading = pack.shapes[1]!.map((geometry) => new CrowdBatch({ geometry, material: fade, depth, capacity: CORPSES }));
    this.shadows = new CrowdBatch({ geometry: pack.shadow, material: solid, depth, capacity: SHADOWS, shadowOnly: true });
    for (const batch of this.batches()) this.group.add(batch.mesh);
    for (let i = LIVE_ROWS - 1; i >= 0; i -= 1) this.freeRows.push(i);
    for (let i = 0; i < CORPSES; i += 1) {
      this.corpses.push({
        fall: new SoldierFall(), row: LIVE_ROWS + i, matrix: new THREE.Matrix4(), variant: 0, palette: 0, uid: -1, age: 0, lod: 0, used: false, settled: false, shown: -1,
      });
    }
    this.unhook = registerCrowd(this.scene, this.group);
  }

  private batches(): CrowdBatch[] {
    return [...this.solid.flat(), ...this.fading, ...(this.shadows ? [this.shadows] : [])];
  }

  private attach(target: SoldierTarget): void {
    if (this.actors.has(target.uid)) return;
    const row = this.freeRows.pop();
    if (row === undefined) return; // 満員。残りは簡易人形のまま
    const giant = target.kind === 'giant', master = target.kind === 'master';
    const side: SoldierSide = giant ? 'giant' : target.team === this.world.playerTeam ? 'ally' : master ? 'master' : 'enemy';
    const variant: SoldierVariant = target.variant ?? (giant || target.tier === 'boss' ? 'breacher' : master ? 'scout' : enemyVariantFor(target.uid, target.team));
    const marker = new THREE.Object3D();
    target.setExternalEnemyVisual(marker);
    const state = newState();
    target.getEnemyVisualState(state);
    this.actors.set(target.uid, {
      target, marker, state, row, side,
      input: Object.assign(createSoldierInput(), { heavy: giant, mx: 0 }),
      rig: new SoldierRig(SUPPORT[variant]),
      variant: SOLDIER_VARIANTS.indexOf(variant),
      palette: paletteRow(side, variant),
      x: 0, y: 0, z: 0, lift: 0, sole: 0, soleWant: 0, seen: false, lod: 2, owed: 0,
      shots: state.shotSerial, hits: state.hitSerial, reloads: state.reloadSerial, replayShots: 0, replayShotsSeen: 0,
      sinceShot: 9, reloadLeft: 0, flash: 0, alive: state.alive, posed: false, driven: false, lastActionS: target.motion.actionS, signalS: -1, signalTo: null,
      fall: null, fallS: 0, shown: -1,
    });
  }

  private detach(uid: number): void {
    const actor = this.actors.get(uid);
    if (!actor) return;
    this.actors.delete(uid);
    this.freeRows.push(actor.row);
    actor.target.setExternalEnemyVisual(null);
  }

  /**
   * 録画の再生で、プレイヤーの役をする兵士。返した group の位置(足元)、向き、visible に付いて動く。
   * 倒れる動きは group.rotation.x(0..約85度)を進み具合として読む。
   */
  playerAvatar(): THREE.Group | null {
    if (!this.isReady) return null;
    if (this.avatar) return this.actors.has(AVATAR_UID) ? this.avatar : null;
    const group = new THREE.Group();
    const aimDir = new THREE.Vector3();
    this.register({
      uid: AVATAR_UID, team: this.world.playerTeam, kind: 'humanoid', tier: 'normal', group, motion: createBotMotion(), aimDir,
      enemyVisualFloorOffsetY: 0, enemyVisualScale: 1,
      setExternalEnemyVisual: () => undefined,
      getEnemyVisualState: (out) => {
        const down = Math.min(1, Math.max(0, group.rotation.x / (Math.PI * 0.475)));
        out.visible = group.visible && group.parent !== null;
        out.killcamReplay = true;
        // 渡ってくる角度はなめらかに丸めた値なので、元の進み具合へ戻す
        out.killcamDeath01 = down >= 0.999 ? 1 : 0.5 - Math.sin(Math.asin(1 - 2 * down) / 3);
      },
    });
    this.avatar = group;
    return this.actors.has(AVATAR_UID) ? group : null;
  }

  /** 前へ進めの手の合図を出させる。to は合図を送る相手の位置。見た目だけ */
  signal(uid: number, to: THREE.Vector3): void {
    const actor = this.actors.get(uid);
    if (!actor || actor.signalS >= 0) return;
    actor.signalS = 0;
    actor.signalTo = to.clone();
  }

  /** 表彰の立ち姿にする。null で戦う構えへ戻す */
  setStance(uid: number, stance: SoldierStance | null): void {
    const actor = this.actors.get(uid);
    if (actor) actor.input.stance = stance;
  }

  /** この体の兵種。表彰で同じ装備の姿を出すために使う */
  variantOf(uid: number): SoldierVariant | undefined {
    const actor = this.actors.get(uid);
    return actor && SOLDIER_VARIANTS[actor.variant];
  }

  notifyReplayShot(uid: number): void {
    const actor = this.actors.get(uid);
    if (actor) actor.replayShots += 1;
  }

  /** 決着の録画の再生を始める。それまでの出来事は再生に持ち込まない */
  beginReplay(): void {
    for (const corpse of this.corpses) corpse.used = false;
    for (const actor of this.actors.values()) {
      actor.target.getEnemyVisualState(actor.state);
      actor.shots = actor.state.shotSerial;
      actor.hits = actor.state.hitSerial;
      actor.reloads = actor.state.reloadSerial;
      actor.replayShotsSeen = actor.replayShots;
      actor.seen = false;
      actor.reloadLeft = 0;
      actor.sinceShot = 9;
      actor.fall = null;
      actor.flash = 0;
      // 撃つ直前から始まるので、構えた姿で始める
      actor.rig.reset(actor.target.group.rotation.y);
    }
  }

  /** 試合の更新のたびに1回。動きの材料を集めるだけで、姿勢は描く直前に作る */
  update(dt: number): void {
    if (!this.ready || this.disposed) return;
    const step = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    this.tick += 1;
    for (const actor of this.actors.values()) this.track(actor, step);
    for (const corpse of this.corpses) if (corpse.used) corpse.age += step;
  }

  private track(actor: Actor, dt: number): void {
    const { target, state, input } = actor;
    target.getEnemyVisualState(state);
    const { group } = target;
    const px = group.position.x, pz = group.position.z;
    const py = group.position.y + target.enemyVisualFloorOffsetY * group.scale.y;
    const replay = state.killcamReplay;
    if (!actor.seen || Math.hypot(px - actor.x, pz - actor.z) > 2.5) {
      // 湧いた、または遠くへ移った。つながりを断つ
      actor.seen = true;
      actor.x = px;
      actor.y = py;
      actor.z = pz;
      actor.lift = 0;
      input.vx = input.vy = input.vz = input.mx = input.my = input.mz = 0;
      actor.rig.reset(group.rotation.y);
      actor.posed = false;
    }
    const dx = px - actor.x, dy = py - actor.y, dz = pz - actor.z;
    actor.x = px;
    actor.y = py;
    actor.z = pz;
    // 大きい体は、体の寸法で測って同じ歩幅になるように渡す
    const scale = target.enemyVisualScale;
    input.mx += dx / scale;
    input.my += dy / scale;
    input.mz += dz / scale;
    input.yaw = group.rotation.y;
    actor.owed += dt;
    actor.sinceShot += dt;
    actor.flash = Math.max(0, actor.flash - dt * 7);
    if (actor.lastActionS !== target.motion.actionS) {
      actor.driven = true;
      actor.lastActionS = target.motion.actionS;
    }
    if (actor.driven && !replay) {
      copyMotion(input, target.motion, state);
      input.vx /= scale;
      input.vz /= scale;
    } else if (dt > 0) this.infer(actor, dx / dt / scale, dy / dt, dz / dt / scale, dt);
    // 段差で体が跳ねないよう、高さの飛びを別に持って薄めていく
    if (input.grounded && Math.abs(dy) > 0.02 && Math.abs(dy) < 0.6) actor.lift = THREE.MathUtils.clamp(actor.lift - dy * 0.85, -0.45, 0.45);
    actor.lift *= Math.exp(-13 * dt);
    if (!input.grounded) actor.soleWant = 0;
    else if ((this.tick + target.uid) % 6 === 0) this.findSole(actor);
    actor.sole += (actor.soleWant - actor.sole) * (1 - Math.exp(-14 * dt));
    input.combat = replay || state.aiState === 'combat' ? 1 : state.aiState === 'search' ? 0.75 : 0;

    if (state.shotSerial !== actor.shots || actor.replayShots !== actor.replayShotsSeen) {
      actor.shots = state.shotSerial;
      actor.replayShotsSeen = actor.replayShots;
      actor.sinceShot = 0;
      actor.rig.shot();
    }
    if (state.hitSerial !== actor.hits) {
      actor.hits = state.hitSerial;
      actor.flash = 1;
      actor.rig.struck(state.hitYaw, state.hitBlast ? 1.4 : 0.8, state.hitHead);
    }
    if (actor.signalS >= 0) this.trackSignal(actor, dt);
    const debug = this.debugPoses.get(target.uid);
    if (debug) {
      Object.assign(input, debug);
      input.mx = Number.NaN;
    }

    if (replay) {
      this.trackReplayDeath(actor, dt);
    } else {
      actor.fall = null;
      if (actor.alive && !state.alive) this.drop(actor);
      else if (!actor.alive && state.alive) actor.seen = false;
    }
    actor.alive = state.alive;
  }

  // 撃つ、倒れる、乗り越えるが始まったら、合図は途中でやめる
  private trackSignal(actor: Actor, dt: number): void {
    const { input, state } = actor;
    actor.signalS += dt;
    const busy = !state.alive || state.killcamReplay || actor.sinceShot < 0.3 || input.aim > 0.5 || input.reload >= 0 || input.action !== 'ground';
    if (busy || actor.signalS >= SIGNAL_S) actor.signalS = -1;
    input.signal = actor.signalS < 0 ? -1 : actor.signalS / SIGNAL_S;
    if (actor.signalTo) input.signalYaw = wrapAngle(Math.atan2(-(actor.signalTo.x - actor.x), -(actor.signalTo.z - actor.z)) - input.yaw);
  }

  private findSole(actor: Actor): void {
    const { probe } = this.world;
    const eye = this.camera.position;
    actor.soleWant = 0;
    if (!probe || !actor.target.group.visible || Math.hypot(actor.x - eye.x, actor.z - eye.z) > 45) return;
    ORIGIN.set(actor.x, actor.y + 0.5, actor.z);
    const gap = 0.5 - probe(ORIGIN, DOWN, 0.75);
    if (Math.abs(gap) < 0.2) actor.soleWant = gap;
  }

  /** motion を書く者がいない時(録画の再生、AIを持たない個体)に、位置の動きから推し量る */
  private infer(actor: Actor, vx: number, vy: number, vz: number, dt: number): void {
    const { input, state, target } = actor;
    const k = 1 - Math.exp(-14 * dt);
    input.vx += (vx - input.vx) * k;
    input.vz += (vz - input.vz) * k;
    input.vy += (vy - input.vy) * k;
    const speed = Math.hypot(input.vx, input.vz);
    const was = input.action;
    input.action = input.vy > 2.2 ? 'jump' : input.vy < -2.8 ? 'fall' : 'ground';
    input.actionS = was === input.action ? input.actionS + dt : 0;
    input.grounded = input.action === 'ground';
    input.sprint = speed * target.enemyVisualScale > 4.7;
    const engaged = state.killcamReplay ? 1 : state.aiState === 'combat' ? 1 : 0;
    input.aim = engaged && !input.sprint ? 1 : 0;
    input.crouch = input.lean = input.suppressed = 0;
    input.thrown = input.melee = -1;
    const { aimDir } = target;
    if (engaged && !state.killcamReplay && aimDir.lengthSq() > 0.01) {
      input.aimPitch = Math.asin(THREE.MathUtils.clamp(aimDir.y, -0.9, 0.9));
      input.aimYaw = THREE.MathUtils.clamp(wrapAngle(Math.atan2(-aimDir.x, -aimDir.z) - input.yaw), -1, 1);
    } else {
      input.aimPitch *= 1 - k;
      input.aimYaw *= 1 - k;
    }
    // 元の射撃は連射のたびに装填を数えるので、撃ち終えて少し経ってから1回だけ見せる
    if (state.reloadSerial !== actor.reloads) {
      if (state.reloadSerial % 4 === 0) actor.reloadLeft = 2.1;
      actor.reloads = state.reloadSerial;
    }
    actor.reloadLeft = Math.max(0, actor.reloadLeft - dt);
    input.reload = actor.reloadLeft > 0 && !state.killcamReplay ? 1 - actor.reloadLeft / 2.1 : -1;
  }

  /** 録画の再生中の死。時刻の割合から倒れ方を巻き戻せる */
  private trackReplayDeath(actor: Actor, dt: number): void {
    const t = actor.state.killcamDeath01;
    if (t <= 0) {
      actor.fall = null;
      return;
    }
    if (!actor.fall) {
      if (!actor.posed || !this.poses) return;
      actor.fall = new SoldierFall();
      actor.fallS = 0;
      const cause = this.causeOf(actor);
      actor.fall.begin(this.poses, actor.row, cause, pickFall(cause), 0);
    }
    actor.fallS = t < 1 ? t * REPLAY_DEATH_S : actor.fallS + dt;
  }

  private causeOf(actor: Actor): FallCause {
    const { input, state, target } = actor;
    const c = Math.cos(input.yaw), s = Math.sin(input.yaw);
    return {
      side: state.hitYaw,
      vr: c * input.vx - s * input.vz,
      vf: -(s * input.vx + c * input.vz),
      vy: THREE.MathUtils.clamp(input.vy, -6, 6) * (input.grounded ? 0 : 1),
      head: state.hitHead,
      blast: state.hitBlast,
      seed: ((target.uid * 37 + state.hitSerial * 61) % 97) / 97,
    };
  }

  /** 倒れた。体は死体として残し、Bot が別の所で復活しても消えない */
  private drop(actor: Actor, style?: FallStyle): void {
    const { poses } = this;
    if (!poses) return;
    // 画面の外にいて姿勢を作っていなければ、ここで1回作る
    if (!actor.posed) this.pose(actor);
    let corpse = this.corpses[0]!;
    for (const one of this.corpses) {
      if (!one.used) { corpse = one; break; }
      if (one.age > corpse.age) corpse = one;
    }
    const scale = actor.target.enemyVisualScale;
    const cause = this.causeOf(actor);
    corpse.matrix.copy(this.place(actor));
    const { probe } = this.world;
    let floor = 0;
    if (probe) {
      ORIGIN.set(actor.x, actor.y + 0.5, actor.z);
      const ground = probe(ORIGIN, DOWN, 12);
      if (ground < 12) floor = Math.min(0, (0.5 - ground - actor.lift - actor.sole) / scale);
    }
    corpse.fall.begin(poses, actor.row, cause, style ?? pickFall(cause), floor);
    if (probe) {
      const [hx, hz] = corpse.fall.heading();
      const c = Math.cos(actor.input.yaw), s = Math.sin(actor.input.yaw);
      DIRECTION.set(c * hx + s * hz, 0, -s * hx + c * hz);
      corpse.fall.setWall(hx, hz, probe(ORIGIN, DIRECTION, 2.6) / scale);
    }
    corpse.variant = actor.variant;
    corpse.palette = actor.palette;
    corpse.uid = actor.target.uid;
    corpse.age = 0;
    corpse.lod = actor.lod;
    corpse.used = true;
    corpse.settled = false;
    corpse.shown = -1;
  }

  private place(actor: Actor): THREE.Matrix4 {
    const scale = actor.target.enemyVisualScale;
    const yaw = actor.target.group.rotation.y;
    const c = Math.cos(yaw) * scale, s = Math.sin(yaw) * scale;
    return MATRIX.set(c, 0, s, actor.x, 0, scale, 0, actor.y + actor.lift + actor.sole, -s, 0, c, actor.z, 0, 0, 0, 1);
  }

  private pose(actor: Actor): void {
    const { rig, input } = actor;
    rig.update(input, actor.owed);
    actor.owed = 0;
    input.mx = input.my = input.mz = 0;
    writeSoldierPose(this.poses!, actor.row, SOLDIER_POSE.rot, SOLDIER_POSE.pos, rig.propHidden, rig.magHidden);
    actor.posed = true;
  }

  /** 銃口の位置(ワールド座標)。まだ描いていない体なら false で、out は変えない */
  muzzle(uid: number, out: THREE.Vector3): boolean {
    const actor = this.actors.get(uid);
    const { poses, pack } = this;
    if (!actor?.posed || !poses || !pack || actor.fall) return false;
    const { data } = poses;
    const o = poses.offset(actor.row) + SOLDIER_JOINTS.WEAPON * 12;
    const { x, y, z } = pack.muzzles[actor.variant]!;
    out.set(
      data[o]! * x + data[o + 1]! * y + data[o + 2]! * z + data[o + 3]!,
      data[o + 4]! * x + data[o + 5]! * y + data[o + 6]! * z + data[o + 7]!,
      data[o + 8]! * x + data[o + 9]! * y + data[o + 10]! * z + data[o + 11]!,
    ).applyMatrix4(this.place(actor));
    return true;
  }

  /** 描く直前に1回。映る体だけ姿勢を作り、まとめ描きの並びへ詰める */
  prepareDraw(camera: THREE.PerspectiveCamera = this.camera): void {
    const { poses, shadows } = this;
    if (!this.ready || this.disposed || !poses || !shadows) return;
    this.view.update(camera);
    for (const row of this.solid) for (const batch of row) batch.begin();
    for (const batch of this.fading) batch.begin();
    shadows.begin();
    this.drawn = 0;
    let moved = false;
    this.shadowBias.value = Math.abs(this.world.sun?.()?.shadow.bias ?? 0);
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / this.zoomBase;
    const limits = LOD_DISTANCE[this.world.quality];
    const eye = camera.matrixWorld.elements;
    const ex = eye[12]!, ey = eye[13]!, ez = eye[14]!;

    for (const actor of this.actors.values()) {
      const { target, state } = actor;
      if (!actor.seen || !target.group.visible || !state.visible || (!state.alive && !state.killcamReplay)) continue;
      const scale = target.enemyVisualScale;
      const distance = Math.hypot(actor.x - ex, actor.y + scale - ey, actor.z - ez);
      const shadow = distance < this.shadowRange && shadows.count < SHADOWS;
      const visible = this.view.sees(actor.x, actor.y + 0.95 * scale, actor.z, 1.35 * scale);
      if (!visible && !shadow) continue;
      const apparent = (distance * zoom) / scale;
      if (actor.fall) {
        if (actor.shown !== this.tick) {
          actor.shown = this.tick;
          actor.fall.seek(actor.fallS);
          actor.fall.write(poses, actor.row);
          moved = true;
        }
      } else if (!actor.posed || actor.owed > 0) {
        // 遠い体は更新2回に1回で足りる。動いた分は次の回にまとめて進む
        if (!actor.posed || apparent < 45 || (this.tick + target.uid) % 2 === 0 || actor.owed > 0.03) {
          this.pose(actor);
          moved = true;
        }
      }
      const matrix = this.place(actor).elements;
      if (shadow) shadows.put(matrix, actor.row, 0, 0, actor.palette, 0, 0, 0, 0);
      if (!visible) continue;
      actor.lod = this.debugLod ?? selectEnemyLod(apparent, limits, actor.lod);
      const rim = actor.side === 'ally' ? 0 : rimStrength(distance);
      // 帯は遠いと1画素より細くなる。距離に合わせて明るくし、所属を読めるままにする
      const lamp = 1 + Math.min(1.2, Math.max(0, distance - 15) / 40);
      this.solid[actor.lod]![actor.variant]!.put(matrix, actor.row, 0, 0, actor.palette, rim, actor.flash * 0.22, 0, lamp);
      this.drawn += 1;
    }

    for (const corpse of this.corpses) {
      if (!corpse.used) continue;
      const left = CORPSE_STAY_S + CORPSE_FADE_S - corpse.age;
      if (left <= 0) {
        corpse.used = false;
        continue;
      }
      const m = corpse.matrix.elements;
      const scale = Math.hypot(m[0]!, m[2]!);
      const visible = this.view.sees(m[12]!, m[13]! + 0.4, m[14]!, 2.2 * scale);
      const distance = Math.hypot(m[12]! - ex, m[13]! - ey, m[14]! - ez);
      const shadow = distance < this.shadowRange && left > CORPSE_FADE_S && shadows.count < SHADOWS;
      if (!visible && !shadow) continue;
      if (!corpse.settled && corpse.shown !== this.tick) {
        corpse.shown = this.tick;
        moved = true;
        corpse.fall.seek(corpse.age);
        corpse.fall.write(poses, corpse.row);
        corpse.settled = corpse.fall.asleep;
      }
      if (shadow) shadows.put(m, corpse.row, 0, 0, corpse.palette, 0, 0, 0, 0);
      if (!visible) continue;
      // 目印の灯りは、倒れてすぐに消える
      const lamp = Math.max(0, 1 - corpse.age * 1.6);
      if (left < CORPSE_FADE_S) {
        this.fading[corpse.variant]!.put(m, corpse.row, 0, 0, corpse.palette, 0, 0, 1 - left / CORPSE_FADE_S, lamp);
      } else {
        corpse.lod = selectEnemyLod((distance * zoom) / scale, limits, corpse.lod);
        this.solid[corpse.lod]![corpse.variant]!.put(m, corpse.row, 0, 0, corpse.palette, 0, 0, 0, lamp);
      }
      this.drawn += 1;
    }
    for (const row of this.solid) for (const batch of row) batch.end();
    for (const batch of this.fading) batch.end();
    shadows.end(moved);
    // 人数が増えたら影を落とす範囲を縮め、減ったら広げる。境目で点いたり消えたりしないよう少しずつ
    const max = this.world.quality === 'high' ? 48 : this.world.quality === 'medium' ? 32 : 16;
    const over = shadows.count > SHADOW_BODIES;
    this.shadowRange = Math.min(max, Math.max(10, this.shadowRange * (over ? 0.985 : shadows.count < SHADOW_BODIES - 2 ? 1.01 : 1)));
    if (moved) poses.commit(this.renderer);
  }

  /**
   * 準備の最後の1コマで、全部の形と材質を1回ずつ描かせる。戻り値を呼ぶと元に戻る。
   * 形ごとの頂点の配列も、初めて描いた時に送られて止まるため。
   */
  addWarmupSoldiers(): () => void {
    if (!this.ready) return () => undefined;
    const batches = this.batches();
    for (const batch of batches) {
      batch.begin();
      MATRIX.makeScale(1e-4, 1e-4, 1e-4);
      batch.put(MATRIX.elements, 0, 0, 0, 0, 0, 0, 0, 1);
      batch.end();
    }
    return () => {
      for (const batch of batches) {
        batch.begin();
        batch.end();
      }
    };
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  // ── 検査用。`?enemyaudit` と確認の台本だけが使う ──
  debugSnapshot(): EnemyAssetAuditSnapshot {
    return {
      ready: this.isReady,
      drawn: this.drawn,
      corpses: this.corpses.filter((corpse) => corpse.used).length,
      actors: [...this.actors.values()].map((actor) => ({
        uid: actor.target.uid, team: actor.target.team, side: actor.side, variant: SOLDIER_VARIANTS[actor.variant]!,
        alive: actor.state.alive, visible: actor.target.group.visible, lod: actor.lod,
        distanceM: this.camera.position.distanceTo(actor.target.group.position),
        action: actor.input.action, replay: actor.state.killcamReplay,
      })),
    };
  }

  /** 指定の動きを続けさせる。null で元に戻す */
  debugPose(uid: number, input: Partial<SoldierInput> | null): boolean {
    if (!this.actors.has(uid)) return false;
    if (input) this.debugPoses.set(uid, input);
    else this.debugPoses.delete(uid);
    return true;
  }

  debugForceLod(lod: number | null): void {
    this.debugLod = lod;
  }

  debugDrop(uid: number, style: FallStyle): boolean {
    const actor = this.actors.get(uid);
    if (!actor) return false;
    this.drop(actor, style);
    return true;
  }

  private release(): void {
    for (const uid of [...this.actors.keys()]) this.detach(uid);
    this.unhook?.();
    this.unhook = null;
    for (const batch of this.batches()) batch.dispose();
    this.solid = [];
    this.fading = [];
    this.shadows = null;
    for (const material of this.materials) material.dispose();
    this.materials = [];
    this.pack?.dispose();
    this.pack = null;
    this.palette?.dispose();
    this.palette = null;
    this.poses?.dispose();
    this.poses = null;
    this.runtime?.dispose();
    this.runtime = null;
    this.corpses.length = 0;
    this.avatar = null;
    this.freeRows.length = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    this.abort.abort();
    this.release();
    this.targets.clear();
  }
}

function copyMotion(input: SoldierInput, motion: BotMotion, state: EnemyVisualState): void {
  input.vx = motion.velX;
  input.vy = motion.velY;
  input.vz = motion.velZ;
  input.grounded = motion.grounded;
  input.action = motion.action;
  input.actionS = motion.actionS;
  input.actionLenS = motion.actionLenS;
  input.crouch = motion.crouch01;
  input.lean = motion.lean;
  input.aimYaw = motion.aimYaw;
  input.aimPitch = motion.aimPitch;
  input.aim = motion.aim01;
  input.sprint = motion.sprinting;
  input.reload = motion.reload01;
  input.thrown = motion.throw01;
  input.melee = motion.melee01;
  input.suppressed = motion.suppressed01;
  void state;
}
