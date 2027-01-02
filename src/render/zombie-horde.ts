import * as THREE from 'three';
import type { Bot } from '../game/bot';
import { hitBend01 } from '../game/bot-motion';
import { CrowdView, uploadInstances } from './crowd-draw';
import type { GltfRuntime } from './gltf-runtime.js';
import { twice } from './pack-files';
import { CrowdBatch, createCrowdDepthMaterial, PoseTexture, registerCrowd } from './skinned-crowd';
import { bakeZombieClips, type ZombieClip, type ZombieClipName } from './zombie-anim';
import {
  createZombieMaterial, hordeLookRow, HORDE_BODIES, loadZombiePack, LOOKS_PER_BODY, parseZombieManifest, SPECIAL_BODIES,
  specialLookRow, ZOMBIE_BIT, zombiePalette, type ZombiePack, type ZombieUniforms,
} from './zombie-model';

// ゾンビの見た目。全員を骨入りのまとめ描きで描く。姿勢は焼いてあるので、毎コマは行を選ぶだけ。
// 読み込みに失敗した時は何もせず、元の簡易な群れ(zombie-crowd.ts と bot.ts)が残る。

const MANIFEST = 'assets/aaa/zombies/manifest.json';
const HORDE_CAP = 128;
/** 一番細かい形で描く群れの数(全部の体を合わせて)。超える時は範囲を縮めて、近い順に残す */
const NEAR_BODIES = 9;
const NEAR_CAP = 12;
const SPECIAL_CAP = 16;
const CORPSES = 28;
const SHADOWS = 16;
const SHADOW_BODIES = 12;
const CORPSE_STAY_S = 7;
// 沈む途中は上の面だけが板のように残るので、短く済ませる
const CORPSE_SINK_S = 0.7;
const FADE_S = 0.16;
const PUFFS = 96;
/** 主の見た目の倍率。頭が当たり判定の高さに来る */
const BOSS_SCALE = 1.82;
/** 全巨躯の時の倍率 */
const GIANT_SCALE = 1.22;

export type ZombieQuality = 'low' | 'medium' | 'high';
const LOD_DISTANCE: Record<ZombieQuality, readonly [number, number]> = { low: [3, 7.5], medium: [4.5, 10], high: [6, 14] };

export interface ZombieWorld {
  readonly quality: ZombieQuality;
  readonly night: boolean;
  readonly sun?: () => THREE.DirectionalLight | null;
}

interface Actor {
  bot: Bot;
  variant: Bot['zombieVariant'];
  /** -1 なら群れ。0以上は SPECIAL_BODIES の番号 */
  special: number;
  body: number;
  row: number;
  mask: number;
  walk: ZombieClipName;
  run: ZombieClipName;
  sprint: ZombieClipName;
  swipe: ZombieClipName;
  height: number;
  width: number;
  seed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  /** 今の動きと、その中の進み(繰り返しは0..1、1回きりは秒) */
  clip: ZombieClip;
  t: number;
  /** 前の動きの行と、そこから移る残り時間 */
  from: number;
  fade: number;
  rise: number;
  hits: number;
  jolt: number;
  swing: number;
  recovery: number;
  state: string;
  stateS: number;
  alive: boolean;
  seen: number;
  bendF: number;
  bendR: number;
  flash: number;
}

interface Corpse {
  readonly matrix: THREE.Matrix4;
  clip: ZombieClip;
  age: number;
  special: number;
  body: number;
  row: number;
  mask: number;
  from: number;
  used: boolean;
}

const MATRIX = new THREE.Matrix4();
const ROWS = [0, 0, 0];

/** 個体の番号から、ばらけた 0..1 を作る */
const dice = (seed: number, salt: number): number => {
  const v = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453;
  return v - Math.floor(v);
};

function rows(clip: ZombieClip, t: number): void {
  const last = clip.frames - 1;
  let f = clip.loop ? (((t % 1) + 1) % 1) * clip.frames : Math.min(last, Math.max(0, (t / clip.seconds) * last));
  const a = Math.floor(f) % clip.frames;
  f -= Math.floor(f);
  ROWS[0] = clip.first + a;
  ROWS[1] = clip.first + (clip.loop ? (a + 1) % clip.frames : Math.min(last, a + 1));
  ROWS[2] = f;
}

// ── 毒の煙と赤い熱。1回の描画で全部出す ──
const PUFF_VERTEX = /* glsl */ `
attribute vec4 aAt;
attribute vec4 aTint;
varying vec2 vPuff;
varying vec4 vTint;
#include <fog_pars_vertex>
void main() {
  vPuff = position.xy * 2.0;
  vTint = aTint;
  vec4 mvPosition = modelViewMatrix * vec4( aAt.xyz, 1.0 );
  mvPosition.xy += position.xy * aAt.w;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;
const PUFF_FRAGMENT = /* glsl */ `
varying vec2 vPuff;
varying vec4 vTint;
#include <fog_pars_fragment>
void main() {
  float r = length( vPuff );
  float wisp = sin( vPuff.x * 5.0 + vPuff.y * 3.0 ) * sin( vPuff.y * 7.0 - vPuff.x * 2.0 );
  float a = vTint.a * smoothstep( 1.0, 0.15, r + wisp * 0.18 );
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( vTint.rgb, a );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}
`;

class Puffs {
  readonly mesh: THREE.Mesh;
  private readonly at = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly tint = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  used = 0;

  constructor() {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.geometry.setAttribute('position', quad.getAttribute('position'));
    this.geometry.setIndex(quad.getIndex());
    this.geometry.setAttribute('aAt', this.at);
    this.geometry.setAttribute('aTint', this.tint);
    this.material = new THREE.ShaderMaterial({
      vertexShader: PUFF_VERTEX, fragmentShader: PUFF_FRAGMENT, transparent: true, depthWrite: false, fog: true,
      uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // 全体を深度の材質で描く処理では、この材質が外れて板が原点に出るので隠す
    this.mesh.userData.noDepth = true;
    this.mesh.visible = false;
  }

  put(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    const i = this.used;
    if (i >= PUFFS) return;
    this.used = i + 1;
    this.at.array.set([x, y, z, size], i * 4);
    this.tint.array.set([r, g, b, a], i * 4);
  }

  end(): void {
    this.geometry.instanceCount = this.used;
    this.mesh.visible = this.used > 0;
    if (this.used === 0) return;
    uploadInstances(this.at, this.used);
    uploadInstances(this.tint, this.used);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

export class ZombieHorde {
  private readonly abort = new AbortController();
  private readonly actors = new Map<Bot, Actor>();
  private readonly corpses: Corpse[] = [];
  private readonly view = new CrowdView();
  private readonly group = new THREE.Group();
  private poses: PoseTexture | null = null;
  private clips = {} as Record<ZombieClipName, ZombieClip>;
  private pack: ZombiePack | null = null;
  private runtime: GltfRuntime | null = null;
  private palette: THREE.DataTexture | null = null;
  private materials: THREE.Material[] = [];
  /** [細かさ][体]。群れ4種と特殊4種 */
  private near: CrowdBatch[][] = [];
  private far: CrowdBatch | null = null;
  private shadows: CrowdBatch | null = null;
  private puffs: Puffs | null = null;
  private uniforms: ZombieUniforms | null = null;
  private unhook: (() => void) | null = null;
  private readonly shadowBias = { value: 0 };
  private shadowRange = 20;
  private readonly zoomBase = Math.tan((75 * Math.PI) / 360);
  private tick = 0;
  private nearUsed = 0;
  private nearRange = 4.5;
  private time = 0;
  private spawned = 0;
  private ready = false;
  private disposed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly world: ZombieWorld,
  ) {
    this.group.name = 'zombies';
  }

  get isReady(): boolean {
    return this.ready && !this.disposed;
  }

  async load(url = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}${MANIFEST}`): Promise<boolean> {
    try {
      const { signal } = this.abort;
      const manifest = await twice(async () => {
        const response = await fetch(url, { signal });
        if (!response.ok) throw new Error(`ゾンビの manifest HTTP ${response.status}`);
        return parseZombieManifest(await response.json());
      }, signal);
      const { createGltfRuntime } = await twice(() => import('./gltf-runtime.js'), signal);
      this.runtime = createGltfRuntime(this.renderer, import.meta.env.BASE_URL.replace(/\/?$/, '/'), {});
      const low = this.world.quality === 'low';
      const dir = url.slice(0, url.lastIndexOf('/') + 1);
      this.pack = await loadZombiePack(this.runtime, manifest, dir, { half: low, anisotropy: low ? 1 : 4 }, signal);
      if (this.disposed) throw new DOMException('試合が終わった', 'AbortError');
      this.build(this.pack);
      await this.renderer.compileAsync(this.group, this.camera, this.scene);
      if (this.disposed) throw new DOMException('試合が終わった', 'AbortError');
      this.ready = true;
    } catch (error) {
      if (!this.disposed) console.warn(error);
      this.release();
    }
    return this.isReady;
  }

  private build(pack: ZombiePack): void {
    const baked = bakeZombieClips();
    this.poses = baked.poses;
    this.clips = baked.clips;
    this.palette = zombiePalette();
    this.uniforms = {
      uZombieLook: { value: new THREE.Vector3(this.world.night ? 0.5 : 0.2, this.world.night ? 0.05 : 0.02, 0) },
      uZombiePalette: { value: this.palette },
      uZombieMask: { value: pack.mask },
      uZombieWear: { value: pack.wear },
    };
    const material = createZombieMaterial(pack, this.poses, this.uniforms);
    const depth = createCrowdDepthMaterial(this.poses, 'zombie', this.shadowBias);
    this.materials = [material, depth];
    const batch = (geometry: THREE.BufferGeometry, capacity: number, shadowOnly = false): CrowdBatch => {
      const made = new CrowdBatch({ geometry, material, depth, capacity, shadowOnly });
      this.group.add(made.mesh);
      return made;
    };
    this.near = pack.near.map((row, lod) => row.map((geometry, body) =>
      batch(geometry, body >= HORDE_BODIES.length ? SPECIAL_CAP : lod === 0 ? NEAR_CAP : HORDE_CAP)));
    this.far = batch(pack.far, HORDE_CAP);
    this.shadows = batch(pack.shadow, SHADOWS, true);
    this.puffs = new Puffs();
    this.group.add(this.puffs.mesh);
    for (let i = 0; i < CORPSES; i += 1) {
      this.corpses.push({ matrix: new THREE.Matrix4(), clip: this.clips.collapse, age: 0, special: -1, body: 0, row: 0, mask: 0, from: 0, used: false });
    }
    this.unhook = registerCrowd(this.scene, this.group);
  }

  private batches(): CrowdBatch[] {
    return [...this.near.flat(), ...(this.far ? [this.far] : []), ...(this.shadows ? [this.shadows] : [])];
  }

  /** 試合の更新のたびに1回。新しい個体を受け持ち、動きを進める */
  update(dt: number, bots: readonly Bot[]): void {
    if (!this.isReady) return;
    const step = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    this.tick += 1;
    this.time += step;
    for (const bot of bots) {
      if (bot.kind !== 'zombie') continue;
      let actor = this.actors.get(bot);
      if (!actor) {
        if (!bot.alive) continue;
        actor = this.enroll(bot);
      }
      actor.seen = this.tick;
      if (bot.alive) {
        // 使い回された個体は、湧き直しとして扱う
        if (!actor.alive || actor.variant !== bot.zombieVariant) actor = this.enroll(bot);
        actor.seen = this.tick;
        this.advance(actor, step);
      } else if (actor.alive) this.drop(actor);
      actor.alive = bot.alive;
    }
    for (const [bot, actor] of this.actors) {
      if (actor.seen === this.tick) continue;
      this.actors.delete(bot);
      bot.setExternalEnemyVisual(null);
    }
    for (const corpse of this.corpses) {
      if (!corpse.used) continue;
      corpse.age += step;
      if (corpse.age > CORPSE_STAY_S + CORPSE_SINK_S) corpse.used = false;
    }
  }

  private enroll(bot: Bot): Actor {
    this.spawned += 1;
    const seed = bot.uid * 13 + this.spawned * 7;
    const variant = bot.zombieVariant;
    const special = bot.tier === 'boss' ? SPECIAL_BODIES.indexOf('brute')
      : variant === 'blast' ? SPECIAL_BODIES.indexOf('bloat')
        : variant === 'miasma' ? SPECIAL_BODIES.indexOf('miasma')
          : variant === 'shell' ? SPECIAL_BODIES.indexOf('shell') : -1;
    const body = special >= 0 ? HORDE_BODIES.length + special : Math.floor(dice(seed, 1) * HORDE_BODIES.length);
    const has = (bit: number, chance: number, salt: number): number => (dice(seed, salt) < chance ? 1 << (bit - 1) : 0);
    const hair = dice(seed, 2);
    let mask = (hair < 0.48 ? 1 << (ZOMBIE_BIT.hairA - 1) : hair < 0.85 ? 1 << (ZOMBIE_BIT.hairB - 1) : 0)
      | has(ZOMBIE_BIT.headgear, 0.4, 3) | has(ZOMBIE_BIT.extra, special >= 0 ? (bot.tier === 'boss' ? 1 : 0) : 0.4, 4)
      | has(ZOMBIE_BIT.gore, 0.45, 5) | has(ZOMBIE_BIT.tatter, 0.7, 6);
    // 笠や鉄帽から髪が突き抜けないようにする。包帯の上には出てよい
    if (mask & (1 << (ZOMBIE_BIT.headgear - 1)) && HORDE_BODIES[body] !== 'patient') {
      mask &= ~((1 << (ZOMBIE_BIT.hairA - 1)) | (1 << (ZOMBIE_BIT.hairB - 1)));
    }
    const tone = Math.floor(dice(seed, 7) * LOOKS_PER_BODY);
    const scale = bot.tier === 'boss' ? BOSS_SCALE : bot.tuning.scale > 1 ? GIANT_SCALE : 1;
    const walks: readonly ZombieClipName[] = ['walkReach', 'walkLimp', 'walkLurch'];
    const runs: readonly ZombieClipName[] = ['run', 'runStoop', 'runHobble'], sprints: readonly ZombieClipName[] = ['sprint', 'sprintFlail', 'sprintLow'];
    const p = bot.group.position;
    const old = this.actors.get(bot);
    const actor: Actor = {
      bot, variant, special, body,
      row: special >= 0 ? specialLookRow(special) : hordeLookRow(body, tone, bot.tier === 'elite'),
      mask: mask | (body << 8),
      walk: walks[Math.floor(dice(seed, 8) * walks.length)]!,
      run: runs[Math.floor(dice(seed, 13) * runs.length)]!,
      sprint: sprints[Math.floor(dice(seed, 14) * sprints.length)]!,
      swipe: dice(seed, 9) < 0.55 ? 'swipeBoth' : 'swipeSide',
      height: scale * (special >= 0 ? 1 : 0.95 + dice(seed, 10) * 0.08),
      // 自爆する個体は横に膨らませて、遠くからも輪郭で分かるようにする
      width: scale * (special >= 0 ? (SPECIAL_BODIES[special] === 'bloat' ? 1.28 : 1) : 0.9 + dice(seed, 11) * 0.22),
      seed: dice(seed, 12),
      x: p.x, y: bot.feetY, z: p.z, yaw: bot.group.rotation.y, speed: 0,
      clip: this.clips.rise, t: 0, from: 0, fade: 0, rise: this.clips.rise.seconds,
      hits: bot.hit.serial, jolt: 0, swing: 0, recovery: 0, state: 'walk', stateS: 0, alive: true, seen: this.tick, bendF: 0, bendR: 0, flash: 0,
    };
    this.actors.set(bot, actor);
    if (!old) {
      bot.setExternalEnemyVisual(new THREE.Object3D());
      bot.detachFallbackRig();
    }
    return actor;
  }

  private play(actor: Actor, clip: ZombieClip, t: number, fade = FADE_S): void {
    if (actor.clip === clip) return;
    rows(actor.clip, actor.t);
    actor.from = ROWS[0]!;
    actor.fade = fade;
    actor.clip = clip;
    actor.t = t;
  }

  private advance(actor: Actor, dt: number): void {
    const { bot } = actor;
    const { clips } = this;
    const p = bot.group.position;
    const moved = Math.hypot(p.x - actor.x, p.z - actor.z);
    const jumped = moved > 2;
    actor.x = p.x;
    actor.y = bot.feetY;
    actor.z = p.z;
    if (dt <= 0) return;
    const k = 1 - Math.exp(-9 * dt);
    actor.speed += ((jumped ? 0 : moved / dt) - actor.speed) * k;
    const turn = THREE.MathUtils.euclideanModulo(bot.group.rotation.y - actor.yaw + Math.PI, Math.PI * 2) - Math.PI;
    actor.yaw += turn * Math.min(1, dt * 10);
    actor.fade = Math.max(0, actor.fade - dt);

    const { hit, shamble } = bot;
    if (hit.serial !== actor.hits) {
      actor.hits = hit.serial;
      actor.flash = 1;
      if (hit.part === 'head') actor.jolt = 0.25;
    }
    actor.flash = Math.max(0, actor.flash - dt * 7);
    actor.jolt = Math.max(0, actor.jolt - dt);
    const bend = hitBend01(hit) * hit.bend;
    const lean = shamble ? shamble.lean * 0.25 : 0;
    actor.bendF = hit.pushForward * bend * 1.5 + lean;
    actor.bendR = hit.pushRight * bend * 1.5 + Math.sin(this.time * 1.7 + actor.seed * 20) * 0.03;

    const state = shamble?.state ?? 'walk';
    actor.stateS = state === actor.state ? actor.stateS + dt : 0;
    actor.state = state;
    actor.rise -= dt;

    // 主は群れの頭脳を持たないので、殴った直後の待ち時間が跳ねた所を振り始めにする
    const recovery = shamble ? 0 : bot.zombieMeleeRecovery01;
    const swing = shamble?.swing01 ?? (recovery > actor.recovery + 0.5 ? 0 : -1);
    actor.recovery = recovery;
    if (swing >= 0 && actor.swing <= 0) actor.swing = clips[actor.swipe].seconds;
    actor.swing = Math.max(0, actor.swing - dt);

    const crawl = (shamble?.crawl01 ?? 0) > 0.5;
    if (actor.rise > 0 && !crawl) {
      actor.t += dt;
      return;
    }
    if (crawl) {
      this.play(actor, clips.crawl, actor.seed, 0.3);
      actor.t += moved / (clips.crawl.stride * actor.height) + dt * 0.08;
    } else if (state === 'wind' || state === 'chargeWind' || state === 'fly' || state === 'land') {
      this.play(actor, clips[state], 0, 0.1);
      actor.t = actor.stateS;
    } else if (state === 'charge') {
      this.play(actor, clips.charge, 0);
      actor.t += moved / (clips.charge.stride * actor.height);
    } else if (actor.swing > 0) {
      const clip = clips[actor.swipe];
      this.play(actor, clip, 0, 0.08);
      actor.t = clip.seconds - actor.swing;
    } else if (actor.jolt > 0 || bot.feared) {
      this.play(actor, clips.stagger, actor.seed, 0.08);
      actor.t += dt / clips.stagger.seconds;
    } else if (bot.motion.action === 'climb') {
      this.play(actor, clips.climb, actor.seed);
      actor.t += dt / clips.climb.seconds;
    } else if (actor.speed < 0.25) {
      const idle = actor.seed < 0.5 ? clips.idleA : clips.idleB;
      this.play(actor, idle, actor.seed, 0.3);
      actor.t += dt / idle.seconds;
    } else {
      const s = actor.speed / actor.height;
      // 境目で行ったり来たりしないよう、今の動きから少し越えたら替える
      const run = actor.clip === clips[actor.run], sprint = actor.clip === clips[actor.sprint];
      const clip = s > (sprint ? 3.6 : 4.1) ? clips[actor.sprint] : s > (run || sprint ? 1.9 : 2.3) ? clips[actor.run] : clips[actor.walk];
      this.play(actor, clip, actor.seed);
      // 進んだ距離で足を運ぶので、足は滑らない
      actor.t += moved / (clip.stride * actor.height);
    }
  }

  private place(actor: Actor, sink = 0): THREE.Matrix4 {
    const c = Math.cos(actor.yaw), s = Math.sin(actor.yaw);
    const w = actor.width, h = actor.height;
    return MATRIX.set(c * w, 0, s * w, actor.x, 0, h, 0, actor.y - sink, -s * w, 0, c * w, actor.z, 0, 0, 0, 1);
  }

  /** 倒れた。体は死体として残す */
  private drop(actor: Actor): void {
    let corpse = this.corpses[0]!;
    for (const one of this.corpses) {
      if (!one.used) {
        corpse = one;
        break;
      }
      if (one.age > corpse.age) corpse = one;
    }
    const { hit } = actor.bot;
    const roll = dice(actor.seed * 97 + this.spawned, 3);
    let name: ZombieClipName;
    if (actor.clip === this.clips.crawl) name = 'crawlDie';
    else if (hit.part === 'head') name = roll < 0.6 ? 'fallHead' : 'collapse';
    else if (roll < 0.18) name = 'collapse';
    else if (hit.pushRight > 0.7) name = 'fallRight';
    else if (hit.pushRight < -0.7) name = 'fallLeft';
    else name = hit.pushForward > 0.3 ? 'fallFront' : 'fallBack';
    rows(actor.clip, actor.t);
    corpse.from = ROWS[0]!;
    // 同じ向きから撃たれた体が、そろって並ばないように向きをずらす
    actor.yaw += (dice(actor.seed * 53 + this.spawned, 5) - 0.5) * 1.1;
    corpse.matrix.copy(this.place(actor));
    corpse.clip = this.clips[name];
    corpse.age = 0;
    corpse.special = actor.special;
    corpse.body = actor.body;
    corpse.row = actor.row;
    corpse.mask = actor.mask;
    corpse.used = true;
  }

  /** 描く直前に1回。映る体だけを、まとめ描きの並びへ詰める */
  prepareDraw(camera: THREE.PerspectiveCamera = this.camera): void {
    const { shadows, far, puffs, uniforms } = this;
    if (!this.isReady || !shadows || !far || !puffs || !uniforms) return;
    this.view.update(camera);
    for (const batch of this.batches()) batch.begin();
    puffs.used = 0;
    this.nearUsed = 0;
    uniforms.uZombieLook.value.z = this.time;
    this.shadowBias.value = Math.abs(this.world.sun?.()?.shadow.bias ?? 0);
    const zoom = Math.tan((camera.fov * Math.PI) / 360) / this.zoomBase;
    const [d0, d1] = LOD_DISTANCE[this.world.quality];
    const eye = camera.matrixWorld.elements;
    const ex = eye[12]!, ey = eye[13]!, ez = eye[14]!;

    for (const actor of this.actors.values()) {
      if (!actor.alive || !actor.bot.group.visible) continue;
      const h = actor.height;
      const distance = Math.hypot(actor.x - ex, actor.y + h - ey, actor.z - ez);
      const shadow = distance < this.shadowRange && shadows.count < SHADOWS;
      const visible = this.view.sees(actor.x, actor.y + 0.95 * h, actor.z, 1.4 * h);
      if (!visible && !shadow) continue;
      rows(actor.clip, actor.t);
      let a = ROWS[0]!, b = ROWS[1]!, mix = ROWS[2]!;
      if (actor.fade > 0) {
        b = a;
        a = actor.from;
        mix = 1 - actor.fade / Math.max(actor.fade, FADE_S);
      }
      const matrix = this.place(actor).elements;
      if (shadow) shadows.put(matrix, a, b, mix, actor.row, 0, 0, 0, 0);
      if (!visible) continue;
      const apparent = (distance * zoom) / h;
      const batch = this.pick(actor.special, actor.body, apparent, d0, d1);
      batch.put(matrix, a, b, mix, actor.row, actor.bendF, actor.bendR, actor.flash * 0.3, actor.mask);
      if (actor.special >= 0) this.aura(actor.special, actor.x, actor.y, actor.z, h, actor.seed, THREE.MathUtils.smoothstep(distance, 1.5, 10));
    }

    for (const corpse of this.corpses) {
      if (!corpse.used) continue;
      const m = corpse.matrix.elements;
      if (!this.view.sees(m[12]!, m[13]! + 0.4, m[14]!, 2.4 * m[5]!)) continue;
      rows(corpse.clip, corpse.age);
      let a = ROWS[0]!, b = ROWS[1]!, mix = ROWS[2]!;
      if (corpse.age < FADE_S) {
        b = a;
        a = corpse.from;
        mix = corpse.age / FADE_S;
      }
      MATRIX.copy(corpse.matrix);
      // 最後は地面へ沈めて消す
      MATRIX.elements[13] -= Math.max(0, corpse.age - CORPSE_STAY_S) / CORPSE_SINK_S * 0.55 * m[5]!;
      const distance = Math.hypot(m[12]! - ex, m[13]! - ey, m[14]! - ez);
      const apparent = (distance * zoom) / m[5]!;
      const batch = this.pick(corpse.special, corpse.body, apparent, d0, d1);
      batch.put(MATRIX.elements, a, b, mix, corpse.row, 0, 0, 0, corpse.mask);
    }
    for (const batch of this.batches()) batch.end();
    puffs.end();
    const crowded = this.nearUsed > NEAR_BODIES;
    this.nearRange = Math.min(d0, Math.max(2.6, this.nearRange * (crowded ? 0.97 : this.nearUsed < NEAR_BODIES - 2 ? 1.02 : 1)));
    const over = shadows.count > SHADOW_BODIES;
    const max = this.world.quality === 'high' ? 40 : this.world.quality === 'medium' ? 26 : 14;
    this.shadowRange = Math.min(max, Math.max(8, this.shadowRange * (over ? 0.985 : shadows.count < SHADOW_BODIES - 2 ? 1.01 : 1)));
  }

  /** 見かけの距離で細かさを選ぶ。特殊な個体は遠くても形を残す */
  private pick(special: number, body: number, apparent: number, d0: number, d1: number): CrowdBatch {
    if (apparent < Math.min(d0, this.nearRange) && (special >= 0 || this.nearUsed < NEAR_CAP)) {
      if (special < 0) this.nearUsed += 1;
      return this.near[0]![body]!;
    }
    return special < 0 && apparent >= d1 ? this.far! : this.near[1]![body]!;
  }

  /** 特殊な個体の目印。毒は立ちのぼる緑の煙、自爆は赤い熱 */
  private aura(special: number, x: number, y: number, z: number, h: number, seed: number, far: number): void {
    // 目の前では薄くする。視界と体の形を塞がない
    const dense = 0.35 + 0.65 * far;
    const puffs = this.puffs!;
    const name = SPECIAL_BODIES[special];
    if (name === 'miasma') {
      for (let i = 0; i < 5; i += 1) {
        const t = (this.time * 0.42 + i / 5 + seed) % 1;
        const a = i * 2.4 + seed * 9 + this.time * 0.5;
        puffs.put(
          x + Math.sin(a) * (0.16 + t * 0.3), y + (1.0 + t * 1.25) * h, z + Math.cos(a) * (0.16 + t * 0.3),
          (0.55 + t * 0.85) * h, 0.12, 0.42, 0.07, Math.sin(t * Math.PI) * 0.46 * dense,
        );
      }
    } else if (name === 'bloat') {
      const beat = 0.5 + 0.5 * Math.sin(this.time * 6 + seed * 9);
      puffs.put(x, y + 1.12 * h, z, (1.25 + beat * 0.2) * h, 0.75, 0.09, 0.02, (0.13 + beat * 0.12) * dense);
    } else if (name === 'brute') {
      puffs.put(x, y + 1.4 * h, z, 1.2 * h, 0.35, 0.03, 0.01, 0.13 * dense);
    }
  }

  /**
   * 準備の最後の1コマで、全部の形と材質を1回ずつ描かせる。戻り値を呼ぶと元に戻る。
   * 形ごとの頂点の配列も、初めて描いた時に送られて止まるため。
   */
  addWarmup(): () => void {
    if (!this.isReady) return () => undefined;
    const batches = this.batches();
    MATRIX.makeScale(1e-4, 1e-4, 1e-4);
    for (const batch of batches) {
      batch.begin();
      batch.put(MATRIX.elements, 0, 0, 0, 0, 0, 0, 0, 0);
      batch.end();
    }
    this.puffs!.used = 0;
    this.puffs!.put(0, -100, 0, 0.001, 0, 0, 0, 0);
    this.puffs!.end();
    return () => {
      for (const batch of batches) {
        batch.begin();
        batch.end();
      }
      if (this.puffs) {
        this.puffs.used = 0;
        this.puffs.end();
      }
    };
  }

  setVisible(on: boolean): void {
    this.group.visible = on;
  }

  /** 検査用 */
  debugSnapshot(): { actors: number; corpses: number; drawn: number } {
    return {
      actors: this.actors.size,
      corpses: this.corpses.filter((c) => c.used).length,
      drawn: this.batches().reduce((n, batch) => n + batch.count, 0) - (this.shadows?.count ?? 0),
    };
  }

  private release(): void {
    for (const bot of this.actors.keys()) bot.setExternalEnemyVisual(null);
    this.actors.clear();
    this.unhook?.();
    this.unhook = null;
    for (const batch of this.batches()) batch.dispose();
    this.near = [];
    this.far = this.shadows = null;
    this.puffs?.dispose();
    this.puffs = null;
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
    this.ready = false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    this.release();
  }
}
