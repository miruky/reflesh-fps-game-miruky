// 黒帝・雷帝・黒雷帝の演出の組み立て。粒子・稲妻・斬撃・麒麟・空の5種類の描画だけで作り、
// 場面の明るさと色は env に出して、呼び出し側が照明と後処理へ反映する。
import * as THREE from 'three';
import type { PointLightSlots } from '../light-slots';
import { createAtlasTexture, createNoiseTexture, TILE } from './atlas';
import { BoltLayer, BoltSpec, createBoltMaterial } from './bolts';
import { Kirin } from './kirin';
import { HUE, type EmperorKind } from './palette';
import { SkyOmen } from './sky-omen';
import { SlashLayer, SlashSpec, createSlashMaterial } from './slashes';
import { createSpriteMaterial, SpriteLayer, SpriteMode, SpriteSpec } from './sprites';

const UP = new THREE.Vector3(0, 1, 0);
const TAU = Math.PI * 2;

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

/** 場面へ掛ける調整。1と0が素の見た目 */
export interface EmperorEnv {
  /** 太陽と空の明るさへ掛ける */
  light: number;
  readonly tint: THREE.Color;
  saturation: number;
  contrast: number;
  /** ビネットへ足す */
  vignette: number;
  readonly fog: THREE.Color;
  fogMix: number;
}

interface Mood {
  light: number;
  tint: readonly [number, number, number];
  saturation: number;
  contrast: number;
  vignette: number;
  fog: number;
  fogMix: number;
  sky: number;
  eclipse: number;
  crack: number;
  /** 空で渦を巻く光の腕 */
  arms: number;
}

const MOODS: Record<'none' | EmperorKind, Mood> = {
  none: { light: 1, tint: [1, 1, 1], saturation: 1, contrast: 1, vignette: 0, fog: 0x000000, fogMix: 0, sky: 0, eclipse: 0, crack: 0, arms: 0 },
  dark: { light: 0.66, tint: [0.93, 0.84, 1.04], saturation: 0.78, contrast: 1.1, vignette: 0.16, fog: 0x0d0316, fogMix: 0.4, sky: 0.93, eclipse: 0, crack: 0, arms: 1 },
  raitei: { light: 0.66, tint: [0.9, 0.96, 1.1], saturation: 0.94, contrast: 1.07, vignette: 0.07, fog: 0x0b1830, fogMix: 0.25, sky: 0.98, eclipse: 0, crack: 0.5, arms: 0.22 },
  kokuraitei: { light: 0.45, tint: [0.96, 0.83, 1.05], saturation: 0.86, contrast: 1.13, vignette: 0.2, fog: 0x0a0114, fogMix: 0.55, sky: 0.94, eclipse: 1, crack: 0.42, arms: 0 },
};

const SKY_COLORS: Record<EmperorKind, { base: THREE.Color; edge: THREE.Color; hot: THREE.Color }> = {
  dark: { base: new THREE.Color(0x0c0318), edge: new THREE.Color(0x6a1fd0), hot: new THREE.Color(0xc07bff) },
  raitei: { base: new THREE.Color(0x0e1828), edge: new THREE.Color(0x24589f), hot: new THREE.Color(0xd8f0ff) },
  kokuraitei: { base: new THREE.Color(0x06010c), edge: new THREE.Color(0x7a20d8), hot: new THREE.Color(0xffc860) },
};

interface Pulse {
  age: number;
  attack: number;
  hold: number;
  release: number;
  amount: number;
}

function pulseLevel(p: Pulse): number {
  if (p.age < p.attack) return p.amount * (p.age / p.attack);
  if (p.age < p.attack + p.hold) return p.amount;
  const t = (p.age - p.attack - p.hold) / Math.max(1e-3, p.release);
  return t >= 1 ? 0 : p.amount * (1 - t) * (1 - t);
}

const ORIGIN = new THREE.Vector3();

export class EmperorFx {
  private readonly time = { value: 0 };
  private readonly atlas = createAtlasTexture();
  private readonly noise = createNoiseTexture();
  private readonly spriteMaterial = createSpriteMaterial(this.atlas, this.noise, this.time);
  private readonly boltMaterial = createBoltMaterial(this.time);
  private readonly slashMaterial = createSlashMaterial(this.noise, this.time);
  /** 地面の模様 */
  readonly ground = new SpriteLayer(192, this.spriteMaterial, 1, 'emperor-ground');
  /** 下の色を隠すもの(墨、黒煙、灰) */
  readonly smoke = new SpriteLayer(768, this.spriteMaterial, 2, 'emperor-smoke');
  /** 光るもの */
  readonly glow = new SpriteLayer(1536, this.spriteMaterial, 5, 'emperor-glow');
  readonly bolts = new BoltLayer(192, this.boltMaterial, 4, 'emperor-bolts');
  readonly slashes = new SlashLayer(64, this.slashMaterial, 3, 'emperor-slashes');
  readonly kirin = new Kirin(this.noise, this.time);
  readonly sky = new SkyOmen(this.noise);
  readonly env: EmperorEnv = {
    light: 1,
    tint: new THREE.Color(1, 1, 1),
    saturation: 1,
    contrast: 1,
    vignette: 0,
    fog: new THREE.Color(0, 0, 0),
    fogMix: 0,
  };
  lightSlots: PointLightSlots | null = null;
  /** 飛ぶ斬撃波の速さと当たりの届く距離(呼び出し側の判定に合わせる) */
  waveSpeed = 160;
  waveRange = 800;

  private readonly spec = new SpriteSpec();
  private readonly bolt = new BoltSpec();
  private readonly branch = new BoltSpec();
  private readonly arc = new SlashSpec();
  private mode: 'none' | EmperorKind = 'none';
  private readonly current: Mood = { ...MOODS.none, tint: [1, 1, 1] };
  private readonly dims: Pulse[] = [];
  private readonly glares: (Pulse & { color: THREE.Color })[] = [];
  private queue: { at: number; run: () => void }[] = [];
  private hush = 0;
  private eclipseBoost = 0;
  private skyFlash = 0;
  private flashAge = 0;
  private flashLife = 0;
  private flashPower = 0;
  private flashDistance = 20;
  private readonly flashColor = new THREE.Color();
  private readonly flashAt = new THREE.Vector3();
  private emberDebt = 0;
  private ashDebt = 0;
  private pyreDebt = 0;
  private farBoltIn = 1;
  private lickDebt = 0;
  private arcDebt = 0;
  private skyBoltIn = 2;
  private hitBudget = 10;
  private killBudget = 6;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly reduceMotion: boolean,
  ) {
    scene.add(this.sky.mesh, this.ground.mesh, this.smoke.mesh, this.slashes.mesh, this.bolts.mesh, this.glow.mesh, this.kirin.mesh);
  }

  get atlasTexture(): THREE.Texture {
    return this.atlas;
  }

  get noiseTexture(): THREE.Texture {
    return this.noise;
  }

  // ── 時間 ──────────────────────────────────────────────

  setMode(mode: 'none' | EmperorKind): void {
    this.mode = mode;
    if (mode !== 'none') {
      const colors = SKY_COLORS[mode];
      this.sky.uniforms.uBase.value.copy(colors.base);
      this.sky.uniforms.uEdge.value.copy(colors.edge);
      this.sky.uniforms.uHot.value.copy(colors.hot);
    }
  }

  get currentMode(): 'none' | EmperorKind {
    return this.mode;
  }

  after(delay: number, run: () => void): void {
    this.queue.push({ at: this.time.value + delay, run });
  }

  update(dt: number, camera: THREE.Vector3): void {
    this.time.value += dt;
    const now = this.time.value;
    if (this.queue.length > 0) {
      const due = this.queue.filter((q) => q.at <= now);
      if (due.length > 0) {
        this.queue = this.queue.filter((q) => q.at > now);
        for (const q of due) q.run();
      }
    }
    this.hitBudget = Math.min(10, this.hitBudget + dt * 24);
    this.killBudget = Math.min(6, this.killBudget + dt * 10);
    this.kirin.update(dt);
    this.updateEnv(dt);
    this.updateFlash(dt);
    this.ground.flush(now);
    this.smoke.flush(now);
    this.glow.flush(now);
    this.bolts.flush(now);
    this.slashes.flush(now);
    this.sky.uniforms.uTime.value = now % 1000;
    this.sky.sync(camera);
  }

  private updateEnv(dt: number): void {
    const target = MOODS[this.mode];
    const cur = this.current;
    const k = Math.min(1, dt * (this.mode === 'none' ? 1.6 : 2.6));
    const step = (a: number, b: number): number => a + (b - a) * k;
    cur.light = step(cur.light, target.light);
    cur.tint = [step(cur.tint[0], target.tint[0]), step(cur.tint[1], target.tint[1]), step(cur.tint[2], target.tint[2])];
    cur.saturation = step(cur.saturation, target.saturation);
    cur.contrast = step(cur.contrast, target.contrast);
    cur.vignette = step(cur.vignette, target.vignette);
    cur.fogMix = step(cur.fogMix, target.fogMix);
    cur.sky = step(cur.sky, target.sky);
    cur.eclipse = step(cur.eclipse, target.eclipse);
    cur.crack = step(cur.crack, target.crack);
    cur.arms = step(cur.arms, target.arms);
    if (this.mode !== 'none') this.env.fog.setHex(target.fog);

    let dim = 0;
    for (let i = this.dims.length - 1; i >= 0; i -= 1) {
      const p = this.dims[i]!;
      p.age += dt;
      const level = pulseLevel(p);
      if (level <= 0 && p.age > p.attack) this.dims.splice(i, 1);
      dim = Math.max(dim, level);
    }
    const env = this.env;
    env.light = cur.light * (1 - dim);
    env.tint.setRGB(cur.tint[0], cur.tint[1], cur.tint[2]);
    for (let i = this.glares.length - 1; i >= 0; i -= 1) {
      const p = this.glares[i]!;
      p.age += dt;
      const level = pulseLevel(p);
      if (level <= 0 && p.age > p.attack) {
        this.glares.splice(i, 1);
        continue;
      }
      env.tint.r *= 1 + p.color.r * level;
      env.tint.g *= 1 + p.color.g * level;
      env.tint.b *= 1 + p.color.b * level;
    }
    // 発動の一拍は色が抜けて、時間が沈んだように見せる
    const hush = Math.min(1, this.hush / 0.12);
    this.hush = Math.max(0, this.hush - dt);
    env.saturation = (cur.saturation - dim * 0.3) * (1 - hush * 0.88);
    env.contrast = cur.contrast + hush * 0.14;
    env.vignette = cur.vignette + dim * 0.22;
    env.fogMix = cur.fogMix;

    this.eclipseBoost = Math.max(0, this.eclipseBoost - dt * 0.6);
    this.skyFlash = Math.max(0, this.skyFlash - dt * 4);
    const u = this.sky.uniforms;
    u.uAmount.value = cur.sky < 0.004 ? 0 : cur.sky;
    u.uEclipse.value = cur.eclipse + this.eclipseBoost;
    u.uArms.value = cur.arms;
    u.uCrack.value = cur.crack + this.eclipseBoost * 0.7;
    u.uSwirl.value = 1 + this.eclipseBoost * 2.5;
    u.uFlash.value = this.skyFlash;

    // 遠くの空で光る雷
    if (this.mode === 'raitei' || this.mode === 'kokuraitei') {
      this.skyBoltIn -= dt;
      if (this.skyBoltIn <= 0) {
        this.skyBoltIn = rand(1.6, 4.5);
        this.glanceSky(rand(0, TAU), this.reduceMotion ? 0.35 : 0.9);
      }
    }
  }

  /** 空の一角を光らせる */
  glanceSky(yaw: number, power: number): void {
    this.skyFlash = power;
    this.sky.uniforms.uFlashDir.value.set(-Math.sin(yaw) * 0.92, rand(0.15, 0.45), -Math.cos(yaw) * 0.92).normalize();
  }

  /** 周りを一瞬沈める(amount は光を落とす割合) */
  dim(amount: number, attack: number, hold: number, release: number): void {
    this.dims.push({ age: 0, attack, hold, release, amount: this.reduceMotion ? amount * 0.6 : amount });
  }

  /** 画面の色を一瞬だけ持ち上げる。白飛びしない量に抑える */
  glare(color: THREE.Color, amount: number, release: number): void {
    if (this.reduceMotion) return;
    if (this.glares.length >= 2) return;
    this.glares.push({ age: 0, attack: 0.02, hold: 0.04, release, amount: Math.min(0.5, amount), color });
  }

  /** 周りを照らす光。常設の点光源の空き枠を借りる */
  light(at: THREE.Vector3, color: THREE.Color, power: number, distance: number, life: number): void {
    const left = this.flashLife > 0 ? this.flashPower * (1 - this.flashAge / this.flashLife) : 0;
    if (power < left) return;
    this.flashAt.copy(at);
    this.flashColor.copy(color);
    this.flashPower = this.reduceMotion ? power * 0.5 : power;
    this.flashDistance = distance;
    this.flashLife = life;
    this.flashAge = 0;
  }

  private updateFlash(dt: number): void {
    const light = this.lightSlots?.spare ?? null;
    if (this.flashLife <= 0) return;
    this.flashAge += dt;
    const t = this.flashAge / this.flashLife;
    if (t >= 1) {
      this.flashLife = 0;
      if (light) {
        light.color.setHex(0x000000);
        light.intensity = 0;
      }
      return;
    }
    if (!light) return;
    light.position.copy(this.flashAt);
    light.color.copy(this.flashColor);
    light.intensity = this.flashPower * (1 - t) * (1 - t);
    light.distance = this.flashDistance;
    light.decay = 1.6;
  }

  // ── 部品 ──────────────────────────────────────────────

  private s(): SpriteSpec {
    return this.spec.reset();
  }

  private emitGround(s: SpriteSpec): void {
    this.ground.emit(s, this.time.value);
  }

  private emitSmoke(s: SpriteSpec): void {
    this.smoke.emit(s, this.time.value);
  }

  private emitGlow(s: SpriteSpec): void {
    this.glow.emit(s, this.time.value);
  }

  /** 地面に広がる輪 */
  ring(at: THREE.Vector3, color: THREE.Color, from: number, to: number, life: number, delay = 0, alpha = 0.9): void {
    const s = this.s().at(at.x, at.y + 0.06, at.z).paint(color, color, alpha * 0.8).size(from, to);
    // 芯だけ少し白へ寄せる(白い帯に見えないように)
    s.r2 = color.r * 0.6 + 0.4;
    s.g2 = color.g * 0.6 + 0.4;
    s.b2 = color.b * 0.6 + 0.4;
    s.tile = TILE.ring;
    s.mode = SpriteMode.ground;
    s.life = life;
    s.delay = delay;
    s.fadeIn = 0.02;
    s.rot = rand(0, TAU);
    this.emitGround(s);
  }

  /** 中心から伸びて残る亀裂。下に黒い影を敷いて、明るい床でも読めるようにする */
  fracture(at: THREE.Vector3, color: THREE.Color, core: THREE.Color, size: number, life: number, reveal: number, delay = 0): void {
    const rot = rand(0, TAU);
    let s = this.s().at(at.x, at.y + 0.035, at.z).paint(HUE.ink, HUE.ink, 0.92, 0).size(size * 1.015);
    s.tile = TILE.crack;
    s.mode = SpriteMode.ground;
    s.life = life;
    s.delay = delay;
    s.reveal = reveal;
    s.rot = rot;
    s.fadeIn = 0;
    this.emitGround(s);
    // 光るのは裂け目の芯だけ。大きな裂け目は線も太くなるので、淡く短くする
    const big = size > 16;
    s = this.s().at(at.x, at.y + 0.045, at.z).paint(NONE, color.clone().lerp(core, 0.3), big ? 0.55 : 0.95, 1).size(size);
    s.tile = TILE.crack;
    s.mode = SpriteMode.ground;
    s.life = Math.min(life * 0.45, big ? 1.5 : 2.4);
    s.delay = delay;
    s.reveal = reveal;
    s.rot = rot;
    s.fadeIn = 0;
    this.emitGround(s);
  }

  /** 地面を走る放電の跡 */
  discharge(at: THREE.Vector3, color: THREE.Color, size: number, life: number, delay = 0): void {
    const s = this.s().at(at.x, at.y + 0.05, at.z).paint(color, HUE.white, 0.9).size(size * 0.85, size);
    s.tile = TILE.discharge;
    s.mode = SpriteMode.ground;
    s.life = life;
    s.delay = delay;
    s.reveal = 0.16;
    s.rot = rand(0, TAU);
    s.fadeIn = 0;
    this.emitGround(s);
  }

  /** 巨大な紋様 */
  sigil(at: THREE.Vector3, color: THREE.Color, core: THREE.Color, size: number, life: number, reveal: number, spin: number, delay = 0): void {
    let s = this.s().at(at.x, at.y + 0.03, at.z).paint(HUE.ink, HUE.ink, 0.75, 0).size(size * 0.98, size * 1.02);
    s.tile = TILE.sigil;
    s.mode = SpriteMode.ground;
    s.life = life;
    s.delay = delay;
    s.reveal = reveal;
    s.spin = spin;
    this.emitGround(s);
    s = this.s().at(at.x, at.y + 0.055, at.z).paint(color, core, 0.7, 1).size(size * 0.96, size);
    s.tile = TILE.sigil;
    s.mode = SpriteMode.ground;
    s.life = life;
    s.delay = delay;
    s.reveal = reveal;
    s.spin = spin;
    this.emitGround(s);
  }

  /** 四方へ飛ぶ火花 */
  sparks(at: THREE.Vector3, color: THREE.Color, count: number, speed: number, life: number, size = 0.07, gravity = 12, delay = 0): void {
    for (let i = 0; i < count; i += 1) {
      const a = rand(0, TAU);
      const up = rand(-0.15, 1);
      const flat = Math.sqrt(1 - Math.min(1, up * up));
      const v = speed * rand(0.35, 1);
      const s = this.s()
        .at(at.x, at.y, at.z)
        .vel(Math.cos(a) * flat * v, up * v, Math.sin(a) * flat * v)
        .paint(color, HUE.white)
        .size(size, size * 0.3);
      s.tile = TILE.streak;
      s.mode = SpriteMode.stretch;
      s.stretch = rand(5, 11);
      s.gravity = gravity;
      s.drag = 2.2;
      s.life = life * rand(0.5, 1);
      s.delay = delay;
      s.fadeIn = 0;
      this.emitGlow(s);
    }
  }

  /** 中心へ吸い込まれる筋 */
  suction(center: THREE.Vector3, color: THREE.Color, count: number, radius: number, time: number, delay = 0, lift = 3.5): void {
    for (let i = 0; i < count; i += 1) {
      const a = rand(0, TAU);
      const r = radius * rand(0.55, 1);
      const x = center.x + Math.cos(a) * r;
      const y = center.y + rand(-0.6, lift);
      const z = center.z + Math.sin(a) * r;
      const life = time * rand(0.6, 1);
      const s = this.s()
        .at(x, y, z)
        .vel((center.x - x) / life, (center.y - y) / life, (center.z - z) / life)
        .paint(color, HUE.white, 0.9)
        .size(0.09, 0.03);
      s.tile = TILE.streak;
      s.mode = SpriteMode.stretch;
      s.stretch = rand(9, 18);
      s.life = life;
      s.delay = delay + rand(0, time * 0.3);
      s.fadeIn = 0.4;
      this.emitGlow(s);
    }
  }

  /** 舞い上がる火の粉 */
  embers(center: THREE.Vector3, color: THREE.Color, count: number, from: number, to: number, life: number, delay = 0): void {
    for (let i = 0; i < count; i += 1) {
      const s = this.s()
        .at(center.x, center.y + rand(0, 1.2), center.z)
        .vel(rand(from * 0.4, from), rand(0.5, 2.6), rand(from, to))
        .paint(color, HUE.white)
        .size(rand(0.05, 0.13), 0.015);
      s.tile = TILE.ember;
      s.mode = SpriteMode.orbit;
      s.rot = rand(0, TAU);
      s.stretch = rand(0.4, 2.2) * (Math.random() < 0.8 ? 1 : -1);
      s.life = life * rand(0.5, 1);
      s.delay = delay + rand(0, 0.25);
      this.emitGlow(s);
    }
  }

  /** 黒い炎の舌。芯が黒く、縁が色づく */
  flame(x: number, y: number, z: number, outer: THREE.Color, core: THREE.Color, width: number, tall: number, life: number, delay: number, add: number): void {
    const s = this.s().at(x, y - width * 0.1, z).vel(0, rand(0.1, 0.5), 0).paint(outer, core, 0.95, add).size(width * 0.75, width * 1.25);
    s.tile = TILE.flame;
    s.mode = SpriteMode.upright;
    s.stretch = tall;
    s.dissolve = 0.75;
    s.life = life;
    s.delay = delay;
    s.fadeIn = 0.15;
    if (add > 0.5) this.emitGlow(s);
    else this.emitSmoke(s);
  }

  smokePuff(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, life: number, alpha = 0.7, delay = 0): void {
    const s = this.s().at(x, y, z).vel(vx, vy, vz).paint(color, HUE.abyss, alpha, 0).size(size * 0.45, size);
    s.tile = TILE.smoke;
    s.rot = rand(0, TAU);
    s.spin = rand(-0.6, 0.6);
    s.drag = 2.4;
    s.dissolve = 0.8;
    s.life = life;
    s.delay = delay;
    this.emitSmoke(s);
  }

  /** 墨の飛沫 */
  splat(x: number, y: number, z: number, size: number, life: number, delay = 0, color: THREE.Color = HUE.ink): void {
    const s = this.s().at(x, y, z).paint(color, HUE.abyss, 0.95, 0).size(size * 0.4, size);
    s.tile = TILE.splat;
    s.rot = rand(0, TAU);
    s.life = life;
    s.delay = delay;
    s.dissolve = 0.6;
    s.fadeIn = 0.02;
    this.emitSmoke(s);
  }

  /** 一点の閃き */
  burst(x: number, y: number, z: number, color: THREE.Color, size: number, life = 0.16, delay = 0, alpha = 0.9): void {
    const s = this.s().at(x, y, z).paint(color, HUE.white, alpha).size(size * 0.5, size);
    s.tile = TILE.burst;
    s.rot = rand(0, TAU);
    s.life = life;
    s.delay = delay;
    s.fadeIn = 0;
    this.emitGlow(s);
  }

  bloom(x: number, y: number, z: number, color: THREE.Color, size: number, life: number, alpha = 0.6, delay = 0): void {
    const s = this.s().at(x, y, z).paint(color, color, alpha).size(size * 0.6, size);
    s.tile = TILE.glow;
    s.life = life;
    s.delay = delay;
    s.fadeIn = 0.05;
    this.emitGlow(s);
  }

  /** from から to への稲妻。枝は幹の途中から生える */
  lightning(
    from: THREE.Vector3,
    to: THREE.Vector3,
    glow: THREE.Color,
    width: number,
    life: number,
    branches: number,
    delay = 0,
    dark = 0,
    jitter = 0.14,
  ): void {
    const len = from.distanceTo(to);
    const b = this.bolt.reset();
    b.from.copy(from);
    b.to.copy(to);
    b.width = width;
    b.jitter = len * jitter * 0.5;
    b.seed = rand(0, 100);
    b.life = life;
    b.delay = delay;
    b.glow.copy(glow);
    b.grow = Math.min(0.07, len * 0.002);
    b.dark = dark;
    if (dark > 0) {
      b.core.copy(HUE.ink);
      b.glowGain = 1.25;
      b.width = width * 1.35;
    } else {
      b.core.copy(HUE.white);
    }
    this.bolts.emit(b, this.time.value);
    for (let i = 0; i < branches; i += 1) {
      const t = rand(0.15, 0.82);
      const child = this.branch.reset();
      child.from.copy(from).lerp(to, t);
      const reach = len * rand(0.14, 0.34) * (1 - t * 0.4);
      child.to
        .copy(to)
        .sub(from)
        .normalize()
        .add(TMP.set(rand(-1, 1), rand(-0.6, 0.6), rand(-1, 1)))
        .normalize()
        .multiplyScalar(reach)
        .add(child.from);
      child.width = b.width * rand(0.34, 0.55);
      child.jitter = reach * 0.14;
      child.seed = rand(0, 100);
      child.life = life * rand(0.6, 0.9);
      child.delay = delay + 0.02;
      child.glow.copy(glow);
      child.core.copy(HUE.white);
      child.taper = 0.9;
      this.bolts.emit(child, this.time.value, b, t);
    }
  }

  /** 空からの落雷 */
  strike(at: THREE.Vector3, radius: number, kind: EmperorKind, delay = 0, height = 34): void {
    const black = kind === 'kokuraitei';
    const main = black ? HUE.violetHot : HUE.cyan;
    const second = black ? HUE.gold : HUE.blue;
    const top = TOP.set(at.x + rand(-6, 6), at.y + height, at.z + rand(-6, 6));
    const foot = FOOT.set(at.x, at.y + 0.05, at.z);
    this.lightning(top, foot, main, 0.75, 0.42, 5, delay, black ? 1 : 0, 0.13);
    this.lightning(top.add(TMP.set(rand(-2, 2), 0, rand(-2, 2))), foot, second, 0.34, 0.3, 2, delay + 0.03, 0, 0.2);
    this.burst(at.x, at.y + 0.5, at.z, main, Math.min(9, 3 + radius * 0.35), 0.16, delay);
    this.bloom(at.x, at.y + 1.2, at.z, main, Math.min(12, 4 + radius * 0.5), 0.3, 0.45, delay);
    this.discharge(at, main, Math.min(22, radius * 1.5), 1.1, delay);
    this.ring(at, main, 0.6, Math.min(30, radius * 2.1), 0.45, delay, 0.75);
    this.sparks(foot, second, 14, 13, 0.6, 0.06, 16, delay);
    for (let i = 0; i < 4; i += 1) {
      this.smokePuff(at.x + rand(-0.6, 0.6), at.y + 0.2, at.z + rand(-0.6, 0.6), rand(-3, 3), rand(0.4, 1.6), rand(-3, 3), black ? HUE.ink : HUE.ash, rand(1.2, 2.2), 0.9, 0.55, delay);
    }
    const strikeNow = (): void => {
      this.light(TMP.set(at.x, at.y + 2.5, at.z), main, 130, 30, 0.35);
      this.glare(main, 0.22, 0.2);
    };
    if (delay > 0) this.after(delay, strikeNow);
    else strikeNow();
  }

  /** 黒雷の柱。黒い芯の太い雷に金の雷が絡む */
  column(at: THREE.Vector3, scale = 1, delay = 0): void {
    const top = TOP.set(at.x + rand(-3, 3), at.y + 46, at.z + rand(-3, 3));
    const foot = FOOT.set(at.x, at.y + 0.05, at.z);
    this.lightning(top, foot, HUE.violet, 2.3 * scale, 0.95, 5, delay, 1, 0.1);
    this.lightning(top.add(TMP.set(2, 0, 1)), foot, HUE.gold, 0.55 * scale, 0.75, 3, delay + 0.04, 0, 0.17);
    const s = this.s().at(at.x, at.y - 1, at.z).paint(HUE.violet, HUE.violetHot, 0.6).size(3.8 * scale, 1.4 * scale);
    s.tile = TILE.glow;
    s.mode = SpriteMode.upright;
    s.stretch = 12;
    s.life = 0.8;
    s.delay = delay;
    s.fadeIn = 0.02;
    this.emitGlow(s);
    this.burst(at.x, at.y + 0.8, at.z, HUE.gold, 5 * scale, 0.18, delay);
    this.ring(at, HUE.violet, 0.8, 9 * scale, 0.5, delay);
    this.fracture(at, HUE.violet, HUE.gold, 6.5 * scale, 3.2, 0.12, delay);
    this.sparks(foot, HUE.gold, 12, 14, 0.8, 0.07, 15, delay);
    for (let i = 0; i < 5; i += 1) {
      const a = rand(0, TAU);
      this.flame(at.x + Math.cos(a) * 0.8, at.y, at.z + Math.sin(a) * 0.8, HUE.violet, HUE.ink, rand(0.8, 1.4) * scale, 2.4, rand(0.6, 1.1), delay + 0.08, 0.25);
    }
    for (let i = 0; i < 3; i += 1) {
      this.smokePuff(at.x, at.y + 0.4, at.z, rand(-4, 4), rand(0.5, 2), rand(-4, 4), HUE.ink, rand(1.6, 2.8) * scale, 1.4, 0.75, delay + 0.05);
    }
    const now = (): void => {
      this.light(TMP.set(at.x, at.y + 3, at.z), HUE.violet, 170, 36, 0.4);
    };
    if (delay > 0) this.after(delay, now);
    else now();
  }

  // ── 発動 ──────────────────────────────────────────────

  /** forward を渡すと、正面の細い範囲には炎を立てず敵が見えるようにする */
  activateDark(feet: THREE.Vector3, forward: THREE.Vector3 = ORIGIN): void {
    const at = feet.clone();
    const center = at.clone();
    center.y += 1.0;
    this.setMode('dark');
    this.sky.aim(forward.lengthSq() > 0.01 ? Math.atan2(-forward.x, -forward.z) : 0, 0.42);
    this.dim(0.62, 0.1, 0.32, 0.9);
    this.hush = 0.4;
    this.suction(center, HUE.violet, 70, 13, 0.34);
    this.after(0.3, () => {
      this.glare(HUE.violet, 0.3, 0.3);
      this.light(TMP.set(center.x, center.y + 3, center.z), HUE.violet, 90, 30, 0.9);
      this.ring(at, HUE.violetHot, 1, 34, 0.75);
      this.ring(at, HUE.magenta, 0.5, 20, 0.9, 0.1, 0.6);
      this.fracture(at, HUE.violet, HUE.magenta, 19, 7, 0.4);
      // 墨の筋が地面を走る
      for (let i = 0; i < 30; i += 1) {
        const a = (i / 30) * TAU + rand(-0.12, 0.12);
        const r = rand(1.0, 2.6);
        const v = rand(14, 34);
        const s = this.s()
          .at(at.x + Math.cos(a) * r, at.y + 0.04 + i * 0.0004, at.z + Math.sin(a) * r)
          .vel(Math.cos(a) * v, 0, Math.sin(a) * v)
          .paint(HUE.ink, HUE.abyss, 0.94, 0)
          .size(1.4, rand(3, 5.5));
        s.tile = TILE.brush;
        s.mode = SpriteMode.ground;
        s.rot = -a;
        s.drag = 3.4;
        s.life = rand(1.5, 2.8);
        s.delay = rand(0, 0.08);
        s.fadeIn = 0.02;
        this.emitGround(s);
      }
      // 黒い炎の輪が外へ順に立ち上がる
      for (let w = 0; w < 4; w += 1) {
        const radius = 3.4 + w * 2.8;
        const count = 9 + w * 3;
        for (let i = 0; i < count; i += 1) {
          const a = (i / count) * TAU + w * 0.4 + rand(-0.15, 0.15);
          const x = at.x + Math.cos(a) * radius;
          const z = at.z + Math.sin(a) * radius;
          if (Math.cos(a) * forward.x + Math.sin(a) * forward.z > 0.9) continue;
          this.flame(x, at.y, z, HUE.violet, HUE.ink, rand(0.9, 1.6), 1.7 + w * 0.22, rand(0.55, 0.95), w * 0.09 + rand(0, 0.05), 0.12);
          if (i % 2 === 0) this.flame(x, at.y, z, HUE.violetHot, HUE.abyss, rand(0.55, 0.9), 2.3 + w * 0.2, rand(0.4, 0.7), w * 0.09 + 0.03, 1);
        }
      }
      for (let i = 0; i < 18; i += 1) {
        const a = (i / 18) * TAU;
        this.smokePuff(at.x + Math.cos(a) * 2, at.y + 0.3, at.z + Math.sin(a) * 2, Math.cos(a) * 13, rand(0.3, 1.6), Math.sin(a) * 13, HUE.ink, rand(2, 3.4), rand(1.1, 1.8), 0.8);
      }
      for (let i = 0; i < 8; i += 1) {
        const a = rand(0, TAU);
        const r = rand(4, 9);
        this.splat(at.x + Math.cos(a) * r, at.y + rand(0.8, 3.2), at.z + Math.sin(a) * r, rand(1.0, 2.2), rand(0.3, 0.55), rand(0, 0.12));
      }
      this.embers(at, HUE.violetHot, 110, 1.5, 12, 3.2);
      this.ashfall(at, 50, 11, 3.5);
      this.sparks(center, HUE.magenta, 40, 17, 0.9, 0.06, 7);
    });
  }

  private ashfall(center: THREE.Vector3, count: number, radius: number, life: number): void {
    for (let i = 0; i < count; i += 1) {
      const a = rand(0, TAU);
      const r = rand(1.5, radius);
      const s = this.s()
        .at(center.x + Math.cos(a) * r, center.y + rand(0, 1), center.z + Math.sin(a) * r)
        .vel(rand(-0.4, 0.4), rand(0.6, 2.4), rand(-0.4, 0.4))
        .paint(HUE.ink, HUE.ash, 0.9, 0)
        .size(rand(0.08, 0.24), 0.05);
      s.tile = TILE.shard;
      s.rot = rand(0, TAU);
      s.spin = rand(-5, 5);
      s.drag = 0.5;
      s.gravity = -0.15;
      s.life = life * rand(0.5, 1);
      s.delay = rand(0, 0.4);
      this.emitSmoke(s);
    }
  }

  activateRaitei(feet: THREE.Vector3, yaw: number): void {
    const at = feet.clone();
    const forward = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    this.setMode('raitei');
    this.sky.aim(yaw, 0.62);
    this.dim(0.5, 0.08, 0.06, 0.6);
    this.glanceSky(yaw, 1);
    const impact = at.clone().addScaledVector(forward, 8);
    this.after(0.1, () => {
      this.strike(impact, 9, 'raitei', 0, 50);
      this.lightning(TOP.set(impact.x - 3, impact.y + 48, impact.z + 2), impact, HUE.gold, 0.5, 0.5, 4, 0.02);
      this.light(TMP.set(impact.x, impact.y + 3, impact.z), HUE.cyan, 260, 44, 0.55);
      this.glare(HUE.cyan, 0.45, 0.3);
      this.sparks(impact, HUE.goldHot, 40, 20, 1.0, 0.07, 14);
      this.ring(at, HUE.cyan, 0.6, 16, 0.55);
      this.discharge(at, HUE.cyan, 11, 1.4);
      // 周りへ次々に落ちる
      for (let i = 0; i < 6; i += 1) {
        const a = yaw + Math.PI / 2 + rand(-1.5, 1.5);
        const r = rand(8, 17);
        const p = new THREE.Vector3(at.x + Math.cos(a) * r, at.y, at.z - Math.sin(a) * r);
        this.strike(p, 4, 'raitei', 0.14 + i * 0.11 + rand(0, 0.05), 40);
      }
      // 足元から這い出す電弧
      for (let w = 0; w < 3; w += 1) {
        for (let i = 0; i < 7; i += 1) {
          const a = (i / 7) * TAU + w * 0.5;
          const from = TOP.set(at.x + Math.cos(a) * 0.9, at.y + 0.12, at.z + Math.sin(a) * 0.9);
          const to = FOOT.set(at.x + Math.cos(a + rand(-0.3, 0.3)) * rand(4, 8), at.y + 0.08, at.z + Math.sin(a) * rand(4, 8));
          this.lightning(from, to, i % 3 === 0 ? HUE.gold : HUE.cyan, 0.14, 0.34, 2, 0.05 + w * 0.22, 0, 0.16);
        }
      }
      this.embers(at, HUE.goldHot, 60, 1, 8, 2.2, 0.1);
    });
    // 麒麟は左脇を抜けて前へ駆ける(右の題字と照準は塞がない)
    const from = at.clone().addScaledVector(forward, -1).addScaledVector(right, -7);
    const dir = forward.clone().addScaledVector(right, 0.24).normalize();
    this.charge(from, dir, 13, 2.5);
  }

  /** 麒麟の突進と、通った跡の放電 */
  charge(from: THREE.Vector3, dir: THREE.Vector3, speed: number, duration: number): void {
    this.kirin.run(from, dir, speed, duration);
    const p = new THREE.Vector3();
    for (let i = 1; i * 0.09 < duration; i += 1) {
      const t = i * 0.09;
      p.copy(from).addScaledVector(dir, speed * t);
      this.discharge(p, i % 3 === 0 ? HUE.gold : HUE.cyan, rand(2.6, 4), 0.7, t);
      this.lightning(
        TOP.set(p.x + rand(-1.2, 1.2), p.y + rand(1.4, 3.4), p.z + rand(-1.2, 1.2)),
        FOOT.set(p.x + rand(-2, 2), p.y + 0.05, p.z + rand(-2, 2)),
        i % 2 === 0 ? HUE.cyan : HUE.blue,
        0.16,
        0.24,
        1,
        t,
        0,
        0.22,
      );
      this.sparks(p, HUE.goldHot, 4, 7, 0.6, 0.05, 10, t);
      this.bloom(p.x, p.y + 1.6, p.z, HUE.blue, 4.5, 0.35, 0.3, t);
    }
  }

  activateKokurai(feet: THREE.Vector3, yaw: number): void {
    const at = feet.clone();
    const center = at.clone();
    center.y += 1;
    this.setMode('kokuraitei');
    this.sky.aim(yaw, 0.34);
    // 溜め → 静寂 → 解放 → 余韻
    this.dim(0.72, 0.35, 0.62, 1.2);
    this.eclipseBoost = 1.1;
    const omen = this.sky.uniforms.uOmen.value.clone();
    const focus = center.clone().addScaledVector(omen, 24);
    this.suction(focus, HUE.violetHot, 90, 22, 0.75, 0, 4);
    this.suction(center, HUE.violet, 50, 14, 0.7, 0.05);
    this.sigil(at, HUE.violet, HUE.gold, 17, 9, 0.85, 0.12, 0.1);
    this.embers(at, HUE.gold, 60, 6, 1.5, 1.0, 0.1);
    this.after(0.98, () => {
      this.glare(HUE.violetHot, 0.5, 0.35);
      this.light(center, HUE.violet, 300, 60, 1.1);
      this.glanceSky(yaw, 1);
      this.ring(at, HUE.goldHot, 2, 46, 0.7);
      this.ring(at, HUE.violet, 1, 60, 1.1, 0.08, 0.8);
      this.ring(at, HUE.white, 0.5, 24, 0.45, 0.02, 0.6);
      this.fracture(at, HUE.violet, HUE.gold, 30, 9, 0.35);
      this.burst(center.x + omen.x * 20, center.y + omen.y * 20, center.z + omen.z * 20, HUE.violetHot, 22, 0.25);
      // 正面に太い柱を5本、残りを周りに
      for (let i = 0; i < 12; i += 1) {
        const front = i < 5;
        const a = yaw + Math.PI / 2 + (front ? (i - 2) * 0.36 : Math.PI + (i - 8) * 0.62);
        const r = i === 2 ? 22 : front ? rand(13, 19) : rand(10, 17);
        const p = new THREE.Vector3(at.x + Math.cos(a) * r, at.y, at.z - Math.sin(a) * r);
        this.column(p, i === 2 ? 1.7 : 1, front ? Math.abs(i - 2) * 0.07 : i * 0.03);
      }
      for (let w = 0; w < 2; w += 1) {
        const count = 16 + w * 10;
        for (let i = 0; i < count; i += 1) {
          const a = (i / count) * TAU + w;
          const r = 4 + w * 4.5;
          this.flame(at.x + Math.cos(a) * r, at.y, at.z + Math.sin(a) * r, w === 0 ? HUE.violet : HUE.gold, HUE.ink, rand(1, 1.9), 2.8, rand(0.8, 1.4), w * 0.1, 0.2);
        }
      }
      this.embers(at, HUE.gold, 90, 2, 16, 3.5);
      this.embers(at, HUE.violetHot, 90, 3, 14, 3);
      this.ashfall(at, 60, 14, 4);
      this.sparks(center, HUE.goldHot, 50, 24, 1.1, 0.08, 9);
    });
    this.after(1.35, () => {
      for (let i = 0; i < 6; i += 1) {
        const a = rand(0, TAU);
        const r = rand(22, 55);
        this.column(new THREE.Vector3(at.x + Math.cos(a) * r, at.y, at.z + Math.sin(a) * r), rand(0.9, 1.4), i * 0.16);
      }
    });
  }

  // ── 常時 ──────────────────────────────────────────────

  /** 発動中の足元の気配。moving は移動の速さ(m/s) */
  ambient(feet: THREE.Vector3, moving: number, dt: number): void {
    if (this.mode === 'none') return;
    const dark = this.mode !== 'raitei';
    const thunder = this.mode !== 'dark';
    const black = this.mode === 'kokuraitei';
    this.emberDebt += dt * (black ? 26 : 20);
    while (this.emberDebt >= 1) {
      this.emberDebt -= 1;
      const a = rand(0, TAU);
      const r = rand(1.4, 7);
      const s = this.s()
        .at(feet.x + Math.cos(a) * r, feet.y + rand(0, 0.8), feet.z + Math.sin(a) * r)
        .vel(rand(-0.3, 0.3), rand(0.5, 1.8), rand(-0.3, 0.3))
        .paint(black && Math.random() < 0.5 ? HUE.gold : dark ? HUE.violetHot : HUE.cyan, HUE.white, 0.85)
        .size(rand(0.04, 0.09), 0.01);
      s.tile = TILE.ember;
      s.life = rand(0.9, 2.2);
      this.emitGlow(s);
    }
    if (dark) {
      this.lickDebt += dt * (moving > 1 ? 13 : 7);
      while (this.lickDebt >= 1) {
        this.lickDebt -= 1;
        const a = rand(0, TAU);
        const r = rand(1.1, 2.4);
        this.flame(feet.x + Math.cos(a) * r, feet.y, feet.z + Math.sin(a) * r, HUE.violet, HUE.ink, rand(0.3, 0.65), 1.8, rand(0.4, 0.8), 0, 0.15);
        if (moving > 1 && Math.random() < 0.35) {
          const s = this.s().at(feet.x + rand(-0.5, 0.5), feet.y + 0.03, feet.z + rand(-0.5, 0.5)).paint(HUE.ink, HUE.abyss, 0.85, 0).size(0.6, rand(1.1, 1.8));
          s.tile = TILE.splat;
          s.mode = SpriteMode.ground;
          s.rot = rand(0, TAU);
          s.life = rand(1.6, 2.6);
          this.emitGround(s);
        }
      }
      // 遠巻きに立つ黒炎。足元の視界は空けておく
      this.pyreDebt += dt * 3.4;
      while (this.pyreDebt >= 1) {
        this.pyreDebt -= 1;
        const a = rand(0, TAU);
        const r = rand(11, 27);
        const w = rand(0.9, 1.9);
        this.flame(feet.x + Math.cos(a) * r, feet.y, feet.z + Math.sin(a) * r, black && Math.random() < 0.4 ? HUE.gold : HUE.violet, HUE.ink, w, 2.1, rand(0.7, 1.3), 0, 0.2);
      }
      this.ashDebt += dt * 7;
      while (this.ashDebt >= 1) {
        this.ashDebt -= 1;
        this.ashfall(feet, 1, 6, 2.6);
      }
    }
    if (thunder) {
      // 遠くの地平へ落ち続ける雷
      this.farBoltIn -= dt;
      if (this.farBoltIn <= 0) {
        this.farBoltIn = rand(0.7, 2.1) * (this.reduceMotion ? 2.5 : 1);
        const a = rand(0, TAU);
        const r = rand(55, 110);
        const x = feet.x + Math.cos(a) * r;
        const z = feet.z + Math.sin(a) * r;
        this.lightning(TOP.set(x + rand(-14, 14), feet.y + 75, z + rand(-14, 14)), FOOT.set(x, feet.y, z), black ? HUE.violetHot : HUE.cyan, 1.1, rand(0.22, 0.4), 3, 0, black ? 0.6 : 0, 0.16);
        this.glanceSky(Math.atan2(-Math.cos(a), -Math.sin(a)), this.reduceMotion ? 0.25 : 0.7);
      }
      this.arcDebt += dt * (moving > 1 ? 8 : 3.4);
      while (this.arcDebt >= 1) {
        this.arcDebt -= 1;
        const a = rand(0, TAU);
        const b = a + rand(-1.4, 1.4);
        const r = rand(0.7, 1.6);
        const far = r + rand(0.8, 2.4);
        this.lightning(
          TOP.set(feet.x + Math.cos(a) * r, feet.y + rand(0.05, 0.4), feet.z + Math.sin(a) * r),
          FOOT.set(feet.x + Math.cos(b) * far, feet.y + 0.05, feet.z + Math.sin(b) * far),
          black ? (Math.random() < 0.5 ? HUE.gold : HUE.violet) : Math.random() < 0.2 ? HUE.gold : HUE.cyan,
          0.07,
          rand(0.12, 0.24),
          1,
          0,
          0,
          0.22,
        );
        if (Math.random() < 0.3) this.discharge(TMP.set(FOOT.x, feet.y, FOOT.z), black ? HUE.violet : HUE.cyan, rand(1.2, 2.2), 0.35);
      }
    }
  }

  // ── 攻撃 ──────────────────────────────────────────────

  /** 斬りの三日月。motion 0=右薙ぎ 1=左薙ぎ 2=突き */
  slash(kind: EmperorKind, eye: THREE.Vector3, forward: THREE.Vector3, motion: number, reach: number): void {
    const right = TMP_R.crossVectors(forward, UP).normalize();
    const up = TMP_U.crossVectors(right, forward).normalize();
    const radius = Math.min(3.4, 1.4 + reach * 0.28);
    const tilt = motion === 0 ? 0.34 : motion === 1 ? -0.34 : Math.PI / 2 + 0.15;
    // 三日月は画面に向けて弓なりに立てる(奥行き方向だけに寝かせると線にしか見えない)
    const bow = FOOT.copy(right).multiplyScalar(-Math.sin(tilt)).addScaledVector(up, Math.cos(tilt));
    const a = this.arc.reset();
    a.center.copy(eye).addScaledVector(forward, 1.25).addScaledVector(bow, -0.5).addScaledVector(up, -0.18);
    a.u.copy(right).multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)).multiplyScalar(radius);
    a.v.copy(bow).multiplyScalar(0.55).addScaledVector(forward, 0.8).multiplyScalar(radius);
    a.from = motion === 1 ? Math.PI - 0.15 : 0.15;
    a.to = motion === 1 ? 0.15 : Math.PI - 0.15;
    a.life = 0.34;
    a.sweep = 0.07;
    a.grow = 0.9;
    a.thickness = 0.55;
    a.seed = rand(0, 1);
    this.styleSlash(a, kind);
    this.slashes.emit(a, this.time.value);
    // 遅れて走る細い裂け目
    a.u.multiplyScalar(1.12);
    a.v.multiplyScalar(1.12);
    a.center.addScaledVector(up, 0.07);
    a.delay = 0.035;
    a.thickness = 0.09;
    a.coreAlpha = 0;
    a.rim.copy(kind === 'raitei' ? HUE.goldHot : kind === 'dark' ? HUE.magenta : HUE.goldHot);
    a.rimGain = 1.3;
    a.life = 0.22;
    this.slashes.emit(a, this.time.value);
    // 黒の斬撃は地面にも裂け目を残す
    if (kind !== 'raitei') {
      const ground = TMP_B.set(eye.x + forward.x * 3, eye.y - 1.62, eye.z + forward.z * 3);
      this.fracture(ground, HUE.violet, HUE.magenta, 2.6, 2.6, 0.1, 0.05);
    }
    // 切っ先から飛び散る
    const tip = TMP_B.copy(eye).addScaledVector(forward, radius * 0.85).addScaledVector(right, motion === 1 ? -0.8 : 0.8).addScaledVector(up, -0.3);
    if (kind !== 'raitei') {
      for (let i = 0; i < 5; i += 1) this.splat(tip.x + rand(-0.4, 0.4), tip.y + rand(-0.3, 0.3), tip.z + rand(-0.4, 0.4), rand(0.25, 0.6), rand(0.2, 0.4), rand(0, 0.06));
      this.sparks(tip, kind === 'dark' ? HUE.violetHot : HUE.gold, 8, 7, 0.45, 0.04, 5);
    }
    if (kind !== 'dark') {
      this.lightning(
        TOP.copy(a.center).addScaledVector(a.u, 0.85).addScaledVector(a.v, 0.4),
        FOOT.copy(a.center).addScaledVector(a.u, -0.85).addScaledVector(a.v, 0.45),
        kind === 'raitei' ? HUE.cyan : HUE.violetHot,
        0.06,
        0.18,
        3,
        0,
        0,
        0.2,
      );
      this.sparks(tip, HUE.cyan, 6, 9, 0.35, 0.035, 8);
    }
  }

  private styleSlash(a: SlashSpec, kind: EmperorKind): void {
    if (kind === 'raitei') {
      a.core.copy(HUE.deepBlue);
      a.coreAlpha = 0.35;
      a.rim.copy(HUE.cyan);
      a.rimGain = 1.35;
    } else {
      a.core.copy(HUE.ink);
      a.coreAlpha = 0.93;
      a.rim.copy(kind === 'dark' ? HUE.violetHot : HUE.violet);
      a.rimGain = 1.4;
    }
  }

  /** 飛ぶ斬撃波。戻り値を endWave に渡すと消える */
  wave(kind: EmperorKind, origin: THREE.Vector3, dir: THREE.Vector3, tilt: number, halfWidth: number, floorY: number | null): number {
    // 遠くは小さくて見えないので、絵は手前の260mまで
    const speed = this.waveSpeed;
    const range = Math.min(this.waveRange, 260);
    const side = TMP_R.crossVectors(dir, UP).normalize();
    const up = TMP_U.crossVectors(side, dir).normalize();
    const a = this.arc.reset();
    a.u.copy(side).multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt)).multiplyScalar(halfWidth);
    // 後ろから見ても三日月に見えるよう、弓の背を上へ起こす
    a.v.copy(dir).multiplyScalar(0.6).addScaledVector(up, 0.8).multiplyScalar(Math.min(halfWidth * 0.62, 6));
    a.center.copy(origin).addScaledVector(a.v, -0.5);
    a.velocity.copy(dir).multiplyScalar(speed);
    a.from = 0;
    a.to = Math.PI;
    a.life = range / speed + 0.06;
    a.sweep = 0.06;
    a.thickness = 0.62;
    a.seed = rand(0, 1);
    this.styleSlash(a, kind);
    // 波は最後まで形を保つので、芯の消え始めを遅らせるために寿命を長めに取る
    a.life *= 1.5;
    const id = this.slashes.emit(a, this.time.value);
    const big = halfWidth > 4;
    const flight = range / speed;
    const p = TMP;
    for (let t = 0.02; t < flight; t += big ? 0.035 : 0.06) {
      p.copy(origin).addScaledVector(dir, speed * t);
      const spread = (Math.random() - 0.5) * halfWidth * 1.4;
      if (kind !== 'raitei') {
        this.smokePuff(p.x + side.x * spread, p.y - 0.3, p.z + side.z * spread, rand(-0.6, 0.6), rand(0.1, 0.8), rand(-0.6, 0.6), HUE.ink, rand(0.7, 1.3) * (big ? 2 : 1), rand(0.5, 0.9), 0.6, t);
        this.sparks(p, kind === 'dark' ? HUE.violetHot : HUE.gold, 2, 4, 0.5, 0.045, 5, t);
      }
    }
    if (floorY !== null) {
      for (let t = 0.05; t < flight; t += big ? 0.08 : 0.16) {
        p.copy(origin).addScaledVector(dir, speed * t);
        p.y = floorY;
        this.fracture(p, kind === 'raitei' ? HUE.cyan : HUE.violet, HUE.magenta, big ? rand(5, 8) : rand(2.2, 3.4), 3.5, 0.08, t);
      }
    }
    return id;
  }

  endWave(id: number, at: THREE.Vector3): void {
    this.slashes.kill(id);
    this.burst(at.x, at.y, at.z, HUE.violetHot, 2.4, 0.18);
    this.splat(at.x, at.y, at.z, 1.8, 0.4);
  }

  /** 黒煙を残して消える/現れる */
  vanish(at: THREE.Vector3): void {
    for (let i = 0; i < 8; i += 1) {
      this.smokePuff(at.x + rand(-0.4, 0.4), at.y + rand(-0.4, 0.8), at.z + rand(-0.4, 0.4), rand(-1.5, 1.5), rand(0.4, 2), rand(-1.5, 1.5), HUE.ink, rand(1, 2), rand(0.6, 1), 0.85);
    }
    for (let i = 0; i < 4; i += 1) this.splat(at.x + rand(-0.5, 0.5), at.y + rand(-0.2, 1), at.z + rand(-0.5, 0.5), rand(0.8, 1.6), 0.45);
    this.sparks(at, HUE.violetHot, 14, 8, 0.5, 0.05, 4);
    this.burst(at.x, at.y + 0.4, at.z, HUE.violet, 2.6, 0.18);
  }

  /** 黒帝の発動中、敵の輪郭が紫に燃える。炎は体の両脇に置き、敵の動き(vx,vz)に付いて行く */
  smolder(feet: THREE.Vector3, forward: THREE.Vector3, vx: number, vz: number): void {
    for (let i = 0; i < 2; i += 1) {
      const side = (i === 0 ? -1 : 1) * rand(0.36, 0.56);
      const width = rand(0.45, 0.68);
      const s = this.s()
        .at(feet.x - forward.z * side, feet.y + rand(0, 1.1), feet.z + forward.x * side)
        .vel(vx, rand(0.3, 0.8), vz)
        .paint(HUE.violet, HUE.violetHot, 0.95)
        .size(width * 0.75, width);
      s.tile = TILE.flame;
      s.mode = SpriteMode.upright;
      s.stretch = 2.3;
      s.dissolve = 0.75;
      s.life = rand(0.28, 0.4);
      s.fadeIn = 0.1;
      this.emitGlow(s);
    }
  }

  /** 瞬間移動の斬撃。from と to は足元 */
  blink(kind: EmperorKind, from: THREE.Vector3, to: THREE.Vector3): void {
    const glow = kind === 'raitei' ? HUE.cyan : kind === 'dark' ? HUE.violetHot : HUE.gold;
    const dir = TMP_R.subVectors(to, from);
    const len = dir.length();
    dir.normalize();
    const aheadX = to.x + dir.x * 6;
    const aheadZ = to.z + dir.z * 6;
    // 通り道に残る影
    const steps = Math.max(3, Math.min(9, Math.round(len * 1.2)));
    for (let i = 0; i < steps; i += 1) {
      const t = i / steps;
      // 着いた先は自分の目の前なので、影は手前で打ち切る
      if ((1 - t) * len < 2.5) break;
      const x = from.x + (to.x - from.x) * t;
      const y = from.y + (to.y - from.y) * t;
      const z = from.z + (to.z - from.z) * t;
      const s = this.s().at(x, y, z).paint(kind === 'raitei' ? HUE.blue : HUE.ink, glow, 0.5, kind === 'raitei' ? 1 : 0.15).size(0.9, 0.5);
      s.tile = TILE.smoke;
      s.mode = SpriteMode.upright;
      s.stretch = 2.1;
      s.dissolve = 0.9;
      s.life = 0.22 + t * 0.25;
      s.fadeIn = 0;
      this.emitSmoke(s);
      this.bloom(x, y + 1, z, glow, 1.6, 0.18 + t * 0.2, 0.25);
    }
    // 道筋の裂け目
    const a = this.arc.reset();
    const side = TMP_U.crossVectors(dir, UP).normalize();
    a.center.copy(from).lerp(to, 0.5);
    a.center.y += 1.1;
    a.u.copy(dir).multiplyScalar(len * 0.55);
    a.v.copy(side).multiplyScalar(0.55);
    a.from = Math.PI - 0.2;
    a.to = 0.2;
    a.thickness = 0.7;
    a.life = 0.35;
    a.sweep = 0.06;
    a.seed = rand(0, 1);
    this.styleSlash(a, kind);
    this.slashes.emit(a, this.time.value);
    a.v.negate();
    a.center.y -= 0.35;
    this.slashes.emit(a, this.time.value);
    for (const end of [from, to]) {
      this.ring(end, glow, 0.4, 5.5, 0.4, 0.08, end === to ? 0.5 : 0.9);
      if (kind === 'raitei') this.discharge(end, HUE.cyan, 4, 0.8);
      else this.fracture(end, HUE.violet, glow, 4.5, 2.5, 0.08);
      this.sparks(TMP.set(end.x, end.y + 0.4, end.z), glow, 12, 10, 0.5, 0.05, 10);
    }
    if (kind !== 'dark') {
      this.lightning(
        TOP.set(from.x, from.y + 1.1, from.z),
        FOOT.set(to.x, to.y + 1.0, to.z),
        kind === 'raitei' ? HUE.cyan : HUE.violet,
        0.16,
        0.32,
        4,
        0,
        kind === 'kokuraitei' ? 1 : 0,
        0.1,
      );
    }
    for (let i = 0; i < 6; i += 1) {
      this.splat(from.x + rand(-0.5, 0.5), from.y + rand(0.3, 1.8), from.z + rand(-0.5, 0.5), rand(0.5, 1.2), 0.4, 0, kind === 'raitei' ? HUE.deepBlue : HUE.ink);
    }
    this.light(TMP.set(aheadX, to.y + 3, aheadZ), kind === 'raitei' ? HUE.cyan : HUE.violetHot, 70, 16, 0.25);
  }

  /** 急降下の着地 */
  slam(kind: EmperorKind, ground: THREE.Vector3, radius: number): void {
    const glow = kind === 'raitei' ? HUE.cyan : kind === 'dark' ? HUE.violetHot : HUE.gold;
    this.ring(ground, glow, 1, radius * 2.4, 0.5);
    this.ring(ground, HUE.white, 0.5, radius * 1.4, 0.3, 0.04, 0.6);
    this.burst(ground.x, ground.y + 0.2, ground.z, glow, 3.5, 0.14);
    this.fracture(ground, kind === 'raitei' ? HUE.blue : HUE.violet, glow, radius * 1.8, 5, 0.18);
    if (kind === 'raitei') {
      this.discharge(ground, HUE.cyan, radius * 2, 1.2);
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * TAU;
        this.strike(new THREE.Vector3(ground.x + Math.cos(a) * radius * 0.7, ground.y, ground.z + Math.sin(a) * radius * 0.7), 3, kind, 0.08 + i * 0.04, 28);
      }
    } else {
      const count = 22;
      for (let i = 0; i < count; i += 1) {
        const a = (i / count) * TAU;
        const r = radius * rand(0.45, 0.8);
        this.flame(ground.x + Math.cos(a) * r, ground.y, ground.z + Math.sin(a) * r, HUE.violet, HUE.ink, rand(0.9, 1.6), 2.4, rand(0.6, 1), rand(0, 0.08), 0.15);
      }
      if (kind === 'kokuraitei') for (let i = 0; i < 4; i += 1) {
        const a = (i / 4) * TAU + 0.4;
        this.column(new THREE.Vector3(ground.x + Math.cos(a) * radius * 0.8, ground.y, ground.z + Math.sin(a) * radius * 0.8), 0.7, i * 0.05);
      }
    }
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU;
      this.smokePuff(ground.x + Math.cos(a), ground.y + 0.3, ground.z + Math.sin(a), Math.cos(a) * 12, rand(0.3, 1.5), Math.sin(a) * 12, kind === 'raitei' ? HUE.ash : HUE.ink, rand(1.4, 2.6), 1.1, 0.7);
    }
    this.sparks(ground, glow, 30, 14, 0.9, 0.07, 16);
    // 中心は自分の足元なので、高く弱く置いて手元と地面が飛ばないようにする
    this.light(TMP.set(ground.x, ground.y + 4.5, ground.z), kind === 'raitei' ? HUE.cyan : HUE.violetHot, 55, 24, 0.4);
  }

  /** 雷転斬: ブリンク直後の斬りが入った瞬間 */
  raiten(point: THREE.Vector3): void {
    this.burst(point.x, point.y, point.z, HUE.goldHot, 3.2, 0.18);
    this.sparks(point, HUE.cyan, 26, 16, 0.5, 0.05, 6);
    for (let i = 0; i < 3; i += 1) {
      this.lightning(
        TOP.set(point.x + rand(-2, 2), point.y + rand(-1, 2), point.z + rand(-2, 2)),
        FOOT.set(point.x, point.y, point.z),
        i === 0 ? HUE.gold : HUE.cyan,
        0.12,
        0.22,
        2,
        i * 0.03,
        0,
        0.24,
      );
    }
    this.light(point, HUE.cyan, 90, 16, 0.25);
  }

  /** 雷連環・放電: 3連ブリンクで周り8mを焼く */
  nova(feet: THREE.Vector3): void {
    this.ring(feet, HUE.cyan, 1, 18, 0.5);
    this.ring(feet, HUE.goldHot, 0.5, 11, 0.35, 0.05);
    this.discharge(feet, HUE.cyan, 16, 1.2);
    for (let i = 0; i < 10; i += 1) {
      const a = (i / 10) * TAU;
      this.lightning(
        TOP.set(feet.x, feet.y + 1.1, feet.z),
        FOOT.set(feet.x + Math.cos(a) * 8, feet.y + rand(0.1, 1.4), feet.z + Math.sin(a) * 8),
        i % 3 === 0 ? HUE.gold : HUE.cyan,
        0.14,
        0.34,
        2,
        rand(0, 0.05),
        0,
        0.2,
      );
    }
    this.burst(feet.x, feet.y + 1, feet.z, HUE.cyan, 7, 0.18);
    this.light(TMP.set(feet.x, feet.y + 1.5, feet.z), HUE.cyan, 180, 26, 0.4);
    this.glare(HUE.cyan, 0.3, 0.22);
  }

  /** 敵に当たった時の手応え */
  hit(kind: EmperorKind, point: THREE.Vector3): void {
    if (this.hitBudget < 1) return;
    this.hitBudget -= 1;
    if (kind !== 'raitei') {
      this.splat(point.x, point.y, point.z, rand(0.9, 1.5), 0.34);
      for (let i = 0; i < 4; i += 1) {
        const s = this.s()
          .at(point.x, point.y, point.z)
          .vel(rand(-5, 5), rand(0, 5), rand(-5, 5))
          .paint(HUE.ink, HUE.abyss, 0.95, 0)
          .size(rand(0.1, 0.22), 0.04);
        s.tile = TILE.splat;
        s.gravity = 13;
        s.rot = rand(0, TAU);
        s.life = rand(0.3, 0.55);
        this.emitSmoke(s);
      }
      this.burst(point.x, point.y, point.z, kind === 'dark' ? HUE.violetHot : HUE.gold, 1.3, 0.12);
      this.sparks(point, HUE.magenta, 5, 7, 0.35, 0.04, 8);
    }
    if (kind !== 'dark') {
      for (let i = 0; i < 2; i += 1) {
        this.lightning(
          TOP.set(point.x + rand(-0.6, 0.6), point.y + rand(-0.9, 0.9), point.z + rand(-0.6, 0.6)),
          FOOT.set(point.x + rand(-0.6, 0.6), point.y + rand(-0.9, 0.9), point.z + rand(-0.6, 0.6)),
          kind === 'raitei' ? HUE.cyan : HUE.violet,
          0.06,
          0.22,
          1,
          0,
          0,
          0.3,
        );
      }
      this.burst(point.x, point.y, point.z, kind === 'raitei' ? HUE.cyan : HUE.violetHot, 1.1, 0.12);
      this.sparks(point, HUE.cyan, 6, 9, 0.3, 0.035, 10);
    }
  }

  /** 倒した敵が墨と灰になって散る / 雷に打ち抜かれる */
  kill(kind: EmperorKind, point: THREE.Vector3): void {
    if (this.killBudget < 1) return;
    this.killBudget -= 1;
    const x = point.x;
    const y = point.y;
    const z = point.z;
    if (kind !== 'raitei') {
      for (let i = 0; i < 3; i += 1) this.splat(x + rand(-0.4, 0.4), y + rand(-0.4, 0.7), z + rand(-0.4, 0.4), rand(1.4, 2.4), rand(0.4, 0.7), i * 0.03);
      for (let i = 0; i < 6; i += 1) {
        this.smokePuff(x + rand(-0.25, 0.25), y + rand(-0.8, 0.6), z + rand(-0.25, 0.25), rand(-1, 1), rand(1.2, 3.4), rand(-1, 1), HUE.ink, rand(0.8, 1.4), rand(0.9, 1.5), 0.85, rand(0, 0.15));
      }
      for (let i = 0; i < 14; i += 1) {
        const s = this.s()
          .at(x + rand(-0.3, 0.3), y + rand(-0.8, 0.7), z + rand(-0.3, 0.3))
          .vel(rand(-3, 3), rand(1, 5), rand(-3, 3))
          .paint(HUE.ink, HUE.abyss, 0.95, 0)
          .size(rand(0.08, 0.2), 0.03);
        s.tile = TILE.shard;
        s.rot = rand(0, TAU);
        s.spin = rand(-8, 8);
        s.gravity = 3;
        s.drag = 1.2;
        s.life = rand(0.6, 1.3);
        this.emitSmoke(s);
      }
      for (let i = 0; i < 8; i += 1) {
        this.flame(x + rand(-0.4, 0.4), y - 0.9 + rand(0, 0.6), z + rand(-0.4, 0.4), HUE.violetHot, HUE.abyss, rand(0.35, 0.7), 2.2, rand(0.4, 0.8), rand(0, 0.15), 1);
      }
      this.embers(TMP.set(x, y - 0.8, z), kind === 'dark' ? HUE.violetHot : HUE.gold, 14, 0.3, 1.8, 1.6);
    }
    if (kind !== 'dark') {
      const floor = FOOT.set(x, y - 1.2, z);
      this.lightning(TOP.set(x + rand(-4, 4), y + 24, z + rand(-4, 4)), floor, kind === 'raitei' ? HUE.cyan : HUE.violet, 0.4, 0.35, 3, 0, kind === 'kokuraitei' ? 1 : 0, 0.13);
      this.discharge(floor, kind === 'raitei' ? HUE.cyan : HUE.violet, 3.2, 0.7);
      this.sparks(point, HUE.goldHot, 12, 11, 0.6, 0.05, 14);
    }
    this.burst(x, y, z, kind === 'raitei' ? HUE.cyan : HUE.violetHot, 2.4, 0.16);
  }

  // ── 溜め ──────────────────────────────────────────────

  /** 溜めの段が上がった */
  chargeStage(kind: EmperorKind, stage: 1 | 2 | 3, feet: THREE.Vector3, forward: THREE.Vector3): void {
    const glow = kind === 'raitei' ? HUE.cyan : kind === 'dark' ? HUE.violetHot : HUE.gold;
    const radius = stage === 1 ? 4 : stage === 2 ? 7 : 13;
    const s = this.s().at(feet.x, feet.y + 0.07, feet.z).paint(glow, HUE.white, 0.9).size(radius * 2, 0.8);
    s.tile = TILE.ring;
    s.mode = SpriteMode.ground;
    s.life = 0.28;
    this.emitGround(s);
    this.ring(feet, glow, 0.5, radius * 1.6, 0.4, 0.2, 0.7);
    this.fracture(feet, kind === 'raitei' ? HUE.blue : HUE.violet, glow, radius * 1.1, 2.2, 0.12, 0.2);
    this.embers(feet, glow, 12 * stage, 2.5, 0.8, 1.1, 0.15);
    // 自分の手元が白く飛ばないように、灯りは前方の離れた所へ置く。黒雷帝の金は地面が濁るので紫にする
    this.light(TMP.set(feet.x + forward.x * 7, feet.y + 3, feet.z + forward.z * 7), kind === 'raitei' ? HUE.cyan : HUE.violetHot, 60 * stage, 18, 0.3);
    this.dim(0.1 * stage, 0.06, 0.1, 0.5);
    for (let i = 0; i < stage * 4; i += 1) {
      const a = (i / (stage * 4)) * TAU;
      const r = 1.4 + stage * 0.4;
      if (kind !== 'raitei') this.flame(feet.x + Math.cos(a) * r, feet.y, feet.z + Math.sin(a) * r, HUE.violet, HUE.ink, 0.4 + stage * 0.2, 2.6, 0.7, 0.18, 0.15);
      if (kind !== 'dark') {
        this.lightning(
          TOP.set(feet.x + Math.cos(a) * r * 2.2, feet.y + 0.1, feet.z + Math.sin(a) * r * 2.2),
          FOOT.set(feet.x + Math.cos(a) * 0.9, feet.y + 0.2, feet.z + Math.sin(a) * 0.9),
          kind === 'raitei' ? HUE.cyan : HUE.violet,
          0.1,
          0.3,
          1,
          0.16,
          0,
          0.16,
        );
      }
    }
    if (stage === 3) {
      this.glanceSky(0, 1);
      this.sigil(feet, HUE.violet, HUE.gold, 11, 1.4, 0.3, 0.9);
      this.glare(HUE.violet, 0.3, 0.25);
    }
  }

  /** 溜めている間の吸い込み。0.1秒ごとに呼ぶ */
  charging(kind: EmperorKind, feet: THREE.Vector3, ratio: number): void {
    const glow = kind === 'raitei' ? HUE.cyan : kind === 'dark' ? HUE.violetHot : HUE.gold;
    this.suction(TMP_R.set(feet.x, feet.y + 0.9, feet.z), glow, 4 + Math.round(ratio * 6), 4 + ratio * 4, 0.3, 0, 2.4);
    if (kind !== 'raitei') this.smokePuff(feet.x + rand(-2, 2), feet.y + 0.1, feet.z + rand(-2, 2), 0, rand(0.5, 1.5), 0, HUE.ink, rand(0.6, 1.2), 0.6, 0.6);
    if (kind !== 'dark') {
      const a = rand(0, TAU);
      this.lightning(
        TOP.set(feet.x + Math.cos(a) * 3, feet.y + rand(0, 2), feet.z + Math.sin(a) * 3),
        FOOT.set(feet.x + Math.cos(a) * 0.8, feet.y + rand(0.2, 1), feet.z + Math.sin(a) * 0.8),
        kind === 'raitei' ? HUE.cyan : HUE.violet,
        0.05 + ratio * 0.05,
        0.14,
        1,
        0,
        0,
        0.24,
      );
    }
  }

  /** 溜めを放った瞬間 */
  release(kind: EmperorKind, feet: THREE.Vector3, ratio: number, forward: THREE.Vector3): void {
    const glow = kind === 'raitei' ? HUE.cyan : kind === 'dark' ? HUE.violetHot : HUE.gold;
    this.ring(feet, glow, 1, 8 + ratio * 14, 0.45);
    this.sparks(TMP_R.set(feet.x, feet.y + 0.6, feet.z), glow, 14 + Math.round(ratio * 20), 16, 0.7, 0.06, 9);
    const lamp = kind === 'raitei' ? HUE.cyan : HUE.violetHot;
    this.light(TMP_R.set(feet.x + forward.x * 9, feet.y + 3, feet.z + forward.z * 9), lamp, 90 + ratio * 160, 24, 0.35);
    this.glare(lamp, 0.06 + ratio * 0.1, 0.2);
  }

  // ── 必殺技 ────────────────────────────────────────────

  /** 真月の溜め: 正面に三日月が描き出され、周りが沈む */
  moonrise(eye: THREE.Vector3, yaw: number, duration: number): void {
    const forward = TMP_R.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    const side = TMP_U.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.dim(0.7, duration * 0.4, duration * 0.6, 0.5);
    const a = this.arc.reset();
    a.center.copy(eye).addScaledVector(forward, 9);
    a.center.y += 1.2;
    a.u.set(0, 3.6, 0);
    a.v.copy(side).multiplyScalar(3.6);
    a.from = -2.5;
    a.to = 2.5;
    a.sweep = duration * 0.85;
    a.life = duration + 0.25;
    a.thickness = 0.5;
    a.spin = 0.15;
    a.core.copy(HUE.ink);
    a.coreAlpha = 0.96;
    a.rim.copy(HUE.violetHot);
    a.rimGain = 1.5;
    this.slashes.emit(a, this.time.value);
    const c = a.center.clone();
    this.suction(c, HUE.violetHot, 70, 10, duration * 0.9, 0, 5);
    this.bloom(c.x, c.y, c.z, HUE.violet, 10, duration + 0.1, 0.35);
    const feet = eye.clone();
    feet.y -= 1.6;
    this.sigil(feet, HUE.violet, HUE.magenta, 12, duration + 0.6, duration * 0.8, 0.5);
  }

  /** 真月の解放: 全域を薙ぐ巨大な斬撃 */
  moonfall(feet: THREE.Vector3, radius: number): void {
    const center = feet.clone();
    center.y += 1.25;
    this.glare(HUE.violetHot, 0.45, 0.25);
    this.light(center, HUE.violet, 300, 60, 0.7);
    for (let k = 0; k < 3; k += 1) {
      const a = this.arc.reset();
      a.center.copy(center);
      a.center.y += (k - 1) * 0.28;
      const phase = (k / 3) * TAU + rand(0, 1);
      a.u.set(Math.cos(phase) * 2.4, (k - 1) * 0.06, Math.sin(phase) * 2.4);
      a.v.set(-Math.sin(phase) * 2.4, 0, Math.cos(phase) * 2.4);
      a.from = 0;
      a.to = TAU * 0.92;
      a.sweep = 0.09;
      a.grow = (radius / 2.4 - 1) / 0.55;
      a.life = 0.75;
      a.delay = k * 0.05;
      a.thickness = 0.2;
      a.spin = 2.5;
      a.seed = rand(0, 1);
      a.core.copy(HUE.ink);
      a.coreAlpha = 0.95;
      a.rim.copy(k === 1 ? HUE.white : HUE.violetHot);
      a.rimGain = 1.4;
      this.slashes.emit(a, this.time.value);
    }
    this.ring(feet, HUE.violetHot, 2, radius * 2, 0.6);
    this.fracture(feet, HUE.violet, HUE.magenta, Math.min(46, radius), 6, 0.35);
    for (let i = 0; i < 40; i += 1) {
      const a = (i / 40) * TAU;
      const r = rand(6, Math.min(28, radius));
      this.splat(center.x + Math.cos(a) * r, center.y + rand(-0.8, 1.6), center.z + Math.sin(a) * r, rand(1.2, 3), rand(0.4, 0.8), (r / radius) * 0.4);
    }
    this.embers(feet, HUE.violetHot, 120, 3, 20, 3);
    this.ashfall(feet, 60, 18, 3.5);
  }

  /** 月花雷轟: 金の花びらが舞う中を雷が降り続ける */
  thunderBloom(feet: THREE.Vector3, radius: number, duration: number): void {
    const center = feet.clone();
    this.dim(0.42, 0.25, duration - 0.9, 0.9);
    this.sigil(center, HUE.gold, HUE.goldHot, 22, duration, 0.5, 0.35);
    this.ring(center, HUE.goldHot, 1, 40, 0.8);
    for (let i = 0; i < 150; i += 1) {
      const s = this.s()
        .at(center.x, center.y + rand(0.2, 7), center.z)
        .vel(rand(2, 5), rand(-0.5, 0.4), rand(5, 18))
        .paint(Math.random() < 0.3 ? HUE.silver : HUE.gold, HUE.goldHot, 0.85)
        .size(rand(0.14, 0.34), 0.08);
      s.tile = TILE.petal;
      s.mode = SpriteMode.orbit;
      s.rot = rand(0, TAU);
      s.stretch = rand(0.9, 2.1);
      s.life = rand(duration * 0.5, duration);
      s.delay = rand(0, 0.5);
      this.emitGlow(s);
    }
    const span = Math.min(radius, 45);
    for (let i = 0; i * 0.13 < duration - 0.4; i += 1) {
      const a = rand(0, TAU);
      const r = rand(7, span);
      const p = new THREE.Vector3(center.x + Math.cos(a) * r, center.y, center.z + Math.sin(a) * r);
      this.after(0.1 + i * 0.13, () => {
        this.strike(p, rand(3, 6), 'raitei', 0, 44);
        if (i % 3 === 0) this.lightning(TOP.set(p.x, p.y + 44, p.z), p, HUE.gold, 0.6, 0.4, 3);
      });
    }
    this.after(duration - 0.5, () => {
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * TAU;
        this.strike(new THREE.Vector3(center.x + Math.cos(a) * 11, center.y, center.z + Math.sin(a) * 11), 7, 'raitei', i * 0.025, 50);
      }
      this.glare(HUE.goldHot, 0.4, 0.35);
    });
  }

  /** 極雷絶滅の溜め(静寂まで)。release 秒後に eradicate を呼ぶ */
  gather(feet: THREE.Vector3, yaw: number, release: number): void {
    const center = feet.clone();
    center.y += 1;
    this.sky.aim(yaw, 0.46);
    this.eclipseBoost = 1.7;
    this.dim(0.8, release * 0.6, release * 0.4, 1.4);
    const omen = this.sky.uniforms.uOmen.value.clone();
    const focus = center.clone().addScaledVector(omen, 20);
    this.suction(focus, HUE.violetHot, 110, 20, release * 0.75, 0, 5);
    this.suction(center, HUE.gold, 60, 16, release * 0.75, 0.05);
    this.sigil(feet, HUE.violet, HUE.gold, 26, 4.2, release * 0.8, -0.2);
    const orb = this.s().at(focus.x, focus.y, focus.z).paint(HUE.ink, HUE.violetHot, 1, 0.25).size(0.4, 7);
    orb.tile = TILE.orb;
    orb.life = release + 0.05;
    orb.spin = 2;
    this.emitGlow(orb);
  }

  eradicate(feet: THREE.Vector3, yaw: number, targets: readonly THREE.Vector3[]): void {
    const center = feet.clone();
    center.y += 1;
    this.glare(HUE.violetHot, 0.5, 0.4);
    this.light(center, HUE.violet, 340, 70, 1.3);
    this.glanceSky(yaw, 1);
    this.ring(feet, HUE.goldHot, 2, 70, 0.75);
    this.ring(feet, HUE.violet, 1, 110, 1.2, 0.08, 0.85);
    this.ring(feet, HUE.white, 1, 36, 0.4, 0, 0.6);
    this.fracture(feet, HUE.violet, HUE.gold, 44, 7, 0.4);
    const omen = this.sky.uniforms.uOmen.value;
    this.burst(center.x + omen.x * 20, center.y + omen.y * 20, center.z + omen.z * 20, HUE.goldHot, 30, 0.28);
    targets.slice(0, 18).forEach((t, i) => this.column(t, 1.1, i * 0.03));
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * TAU + 0.2;
      this.column(new THREE.Vector3(feet.x + Math.cos(a) * 15, feet.y, feet.z + Math.sin(a) * 15), 1.35, 0.1 + i * 0.02);
    }
    this.embers(feet, HUE.gold, 130, 3, 22, 3);
    this.embers(feet, HUE.violetHot, 130, 4, 18, 2.8);
    this.ashfall(feet, 80, 20, 3.5);
    this.after(0.55, () => {
      for (let i = 0; i < 10; i += 1) {
        const a = rand(0, TAU);
        const r = rand(22, 60);
        this.column(new THREE.Vector3(feet.x + Math.cos(a) * r, feet.y, feet.z + Math.sin(a) * r), rand(1.1, 1.8), i * 0.09);
      }
    });
  }

  /** 残刃・大破斬: 周囲を薙ぐ重なる刃 */
  shockwave(feet: THREE.Vector3, radius: number, color: THREE.Color, dark: boolean, forward?: THREE.Vector3): void {
    const rim = dark ? HUE.violetHot : color;
    if (forward) this.crossSlash(feet, forward, rim, dark);
    for (let k = 0; k < 6; k += 1) {
      const a = this.arc.reset();
      a.center.copy(feet);
      a.center.y += 0.35 + (k % 3) * 0.42;
      const phase = (k / 6) * TAU + rand(0, 0.6);
      const tip = rand(-0.18, 0.18);
      a.u.set(Math.cos(phase) * 2.2, tip * 2.2, Math.sin(phase) * 2.2);
      a.v.set(-Math.sin(phase) * 2.2, 0, Math.cos(phase) * 2.2);
      a.from = 0;
      a.to = 2.6;
      a.sweep = 0.1;
      a.grow = (radius / 2.2 - 1) / 0.4;
      a.spin = 7;
      a.life = 0.48;
      a.delay = k * 0.022;
      a.thickness = 0.26;
      a.seed = rand(0, 1);
      a.core.copy(dark ? HUE.ink : HUE.deepBlue);
      a.coreAlpha = dark ? 0.9 : 0.4;
      a.rim.copy(k % 2 === 0 ? rim : HUE.white);
      a.rimGain = 1.35;
      this.slashes.emit(a, this.time.value);
    }
    this.ring(feet, rim, 1, radius * 2.4, 0.45);
    this.ring(feet, HUE.white, 0.5, radius * 1.5, 0.3, 0.05, 0.6);
    this.fracture(feet, rim, HUE.white, radius * 2, 4.5, 0.2);
    this.burst(feet.x, feet.y + 0.3, feet.z, rim, 4, 0.16);
    for (let i = 0; i < 20; i += 1) {
      const a = (i / 20) * TAU;
      this.smokePuff(feet.x + Math.cos(a) * 1.5, feet.y + 0.25, feet.z + Math.sin(a) * 1.5, Math.cos(a) * radius * 2.2, rand(0.2, 1.4), Math.sin(a) * radius * 2.2, dark ? HUE.ink : HUE.dust, rand(1.6, 3), rand(0.8, 1.4), 0.6);
    }
    this.sparks(TMP_R.set(feet.x, feet.y + 0.6, feet.z), rim, 50, radius * 2.4, 0.7, 0.06, 9);
    // 手元が白く飛ばない位置へ
    if (forward) this.light(TMP_R.set(feet.x + forward.x * 7, feet.y + 3, feet.z + forward.z * 7), rim, 140, radius * 2, 0.45);
    else this.light(TMP_R.set(feet.x, feet.y + 5, feet.z), rim, 70, radius * 2, 0.45);
    this.glare(rim, 0.22, 0.22);
    this.dim(0.3, 0.04, 0.08, 0.4);
  }

  /** 目の前を十文字に断つ大きな2本の斬撃 */
  private crossSlash(feet: THREE.Vector3, forward: THREE.Vector3, rim: THREE.Color, dark: boolean): void {
    const right = TMP_R.crossVectors(forward, UP).normalize();
    const center = TMP_B.copy(feet).addScaledVector(forward, 7);
    center.y += 2.2;
    for (let k = 0; k < 2; k += 1) {
      const tilt = k === 0 ? 0.62 : Math.PI - 0.62;
      const a = this.arc.reset();
      a.u.copy(right).multiplyScalar(Math.cos(tilt)).addScaledVector(UP, Math.sin(tilt)).multiplyScalar(6.5);
      // 弧はほぼ直線に近くして、刀で断った線に見せる
      a.v.copy(right).multiplyScalar(-Math.sin(tilt)).addScaledVector(UP, Math.cos(tilt)).multiplyScalar(1.6);
      a.center.copy(center).addScaledVector(a.v, -0.7);
      a.from = 0.12;
      a.to = Math.PI - 0.12;
      a.sweep = 0.06;
      a.grow = 0.35;
      a.life = 0.6;
      a.delay = 0.04 + k * 0.1;
      a.thickness = 0.85;
      a.seed = rand(0, 1);
      a.core.copy(dark ? HUE.ink : HUE.deepBlue);
      a.coreAlpha = dark ? 0.95 : 0.6;
      a.rim.copy(k === 0 ? rim : HUE.white);
      a.rimGain = 1.5;
      this.slashes.emit(a, this.time.value);
    }
    for (let i = 0; i < 10; i += 1) this.splat(center.x + rand(-2.5, 2.5), center.y + rand(-1.4, 1.4), center.z + rand(-2.5, 2.5), rand(0.7, 1.8), rand(0.4, 0.7), rand(0.1, 0.2));
    this.sparks(center, rim, 40, 20, 0.6, 0.06, 7, 0.14);
    this.burst(center.x, center.y, center.z, rim, 5, 0.16);
  }

  /** 風神・極大手裏剣: 回る4枚の刃と風の螺旋。戻り値は着弾時に endShuriken へ渡す */
  shuriken(origin: THREE.Vector3, dir: THREE.Vector3, speed: number, range: number, color: THREE.Color, dark: boolean): number[] {
    const side = TMP_R.crossVectors(dir, UP).normalize();
    const lean = TMP_U.copy(UP).multiplyScalar(0.78).addScaledVector(dir, 0.62).normalize();
    const flight = range / speed;
    const ids: number[] = [];
    for (let k = 0; k < 4; k += 1) {
      const a = this.arc.reset();
      a.center.copy(origin);
      a.u.copy(side).multiplyScalar(2.0);
      a.v.copy(lean).multiplyScalar(2.0);
      a.velocity.copy(dir).multiplyScalar(speed);
      a.from = (k / 4) * TAU;
      a.to = a.from + 1.35;
      a.spin = 20;
      a.life = flight * 1.6;
      a.sweep = 0.05;
      a.thickness = 0.55;
      a.seed = k * 0.23;
      a.core.copy(dark ? HUE.ink : HUE.deepBlue);
      a.coreAlpha = dark ? 0.9 : 0.45;
      a.rim.copy(dark ? HUE.violetHot : color);
      a.rimGain = 1.5;
      ids.push(this.slashes.emit(a, this.time.value));
    }
    const p = TMP;
    let step = 0;
    for (let t = 0.03; t < flight; t += 0.035) {
      p.copy(origin).addScaledVector(dir, speed * t);
      // 風の輪は間引いて淡く(重なると的の模様に見える)
      if (step % 3 === 0) {
        const s = this.s().at(p.x, p.y, p.z).paint(HUE.wind, HUE.white, 0.28).size(2, 4.6);
        s.tile = TILE.ring;
        s.rot = t * 14;
        s.spin = 8;
        s.life = 0.22;
        s.delay = t;
        this.emitGlow(s);
      }
      step += 1;
      // 刃の回りを巻く風の筋(接線の向きに流すと渦に見える)
      const turn = t * 24;
      for (let k = 0; k < 2; k += 1) {
        const a = turn + k * Math.PI;
        const c = Math.cos(a);
        const n = Math.sin(a);
        const streak = this.s()
          .at(p.x + side.x * c * 2.4, p.y + n * 2.4, p.z + side.z * c * 2.4)
          .vel(-side.x * n * 9, c * 9, -side.z * n * 9)
          .paint(k === 0 ? HUE.white : HUE.wind, HUE.white, 0.48)
          .size(0.5, 0.1);
        streak.tile = TILE.brush;
        streak.mode = SpriteMode.stretch;
        streak.stretch = 5;
        streak.life = 0.24;
        streak.delay = t;
        this.emitGlow(streak);
      }
      const w = t * 30;
      this.sparks(TMP_B.set(p.x + side.x * Math.cos(w) * 1.8, p.y + Math.sin(w) * 1.8, p.z + side.z * Math.cos(w) * 1.8), dark ? HUE.violetHot : HUE.wind, 2, 4, 0.35, 0.05, 0, t);
      this.smokePuff(p.x + rand(-0.8, 0.8), p.y - 1.1, p.z + rand(-0.8, 0.8), rand(-3, 3), rand(0.2, 1), rand(-3, 3), HUE.dust, rand(1, 2), 0.7, 0.4, t);
    }
    this.sparks(origin, HUE.wind, 20, 10, 0.4, 0.05, 0);
    this.glare(HUE.wind, 0.15, 0.2);
    return ids;
  }

  endShuriken(ids: readonly number[], at: THREE.Vector3, color: THREE.Color): void {
    for (const id of ids) this.slashes.kill(id);
    const ground = at.clone();
    ground.y -= 1.2;
    this.ring(ground, HUE.wind, 1, 16, 0.45);
    this.burst(at.x, at.y, at.z, color, 8, 0.22);
    this.sparks(at, HUE.wind, 40, 18, 0.8, 0.07, 8);
    for (let i = 0; i < 12; i += 1) {
      this.smokePuff(at.x, at.y, at.z, rand(-9, 9), rand(-2, 5), rand(-9, 9), HUE.dust, rand(1.6, 3), 1.1, 0.5);
    }
    this.light(at, color, 110, 22, 0.35);
  }

  /** 月落とし: 大きな月が空から落ちて砕ける */
  moondrop(target: THREE.Vector3, fall: number, distance: number): void {
    const at = target.clone();
    // 遠くへ落とす時ほど大きくして、空に月がはっきり見えるようにする
    const far = Math.sqrt(Math.max(1, distance / 24));
    const height = 14 * far;
    for (const [tile, core, size, alpha] of [
      [TILE.orb, HUE.silver, 13 * far, 0.95],
      [TILE.glow, HUE.blue, 32 * far, 0.5],
    ] as const) {
      const s = this.s().at(at.x, at.y + height, at.z).vel(0, -height / fall, 0).paint(core, HUE.white, alpha, tile === TILE.orb ? 0.5 : 1).size(size * 0.65, size);
      s.tile = tile;
      s.life = fall + 0.03;
      s.spin = 0.8;
      this.emitGlow(s);
    }
    const beam = this.s().at(at.x, at.y, at.z).paint(HUE.blue, HUE.silver, 0.45).size(1.2 * far, 2.6 * far);
    beam.tile = TILE.glow;
    beam.mode = SpriteMode.upright;
    beam.stretch = 18;
    beam.life = fall + 0.4;
    beam.fadeIn = 0.4;
    this.emitGlow(beam);
    this.sigil(at, HUE.silver, HUE.white, 14, fall + 0.8, fall * 0.8, 0.8);
    this.dim(0.45, fall * 0.7, fall * 0.3, 0.8);
    this.after(fall, () => {
      this.ring(at, HUE.silver, 1, 30, 0.6);
      this.ring(at, HUE.blue, 0.5, 20, 0.8, 0.08);
      this.fracture(at, HUE.blue, HUE.white, 18, 5, 0.2);
      this.burst(at.x, at.y + 1.5, at.z, HUE.silver, 16 * far, 0.22);
      const pillar = this.s().at(at.x, at.y, at.z).paint(HUE.silver, HUE.white, 0.85).size(7 * far, 3 * far);
      pillar.tile = TILE.glow;
      pillar.mode = SpriteMode.upright;
      pillar.stretch = 9;
      pillar.life = 0.9;
      this.emitGlow(pillar);
      // 遠くは地面の輪が見えないので、立ち上がる衝撃の輪と月の残光で見せる
      const side = new THREE.Vector3(1, 0, 0);
      for (let k = 0; k < 3; k += 1) {
        const s = this.s().at(at.x, at.y + 2 * far, at.z).paint(k === 1 ? HUE.blue : HUE.silver, HUE.white, 0.85 - k * 0.2).size(4 * far, (34 + k * 16) * far);
        s.tile = TILE.ring;
        s.life = 0.7 + k * 0.15;
        s.delay = k * 0.1;
        s.fadeIn = 0;
        this.emitGlow(s);
        const a = this.arc.reset();
        side.set(Math.cos(k * 1.1), 0, Math.sin(k * 1.1));
        a.u.copy(side).multiplyScalar((9 + k * 4) * far);
        a.v.copy(UP).multiplyScalar((9 + k * 4) * far);
        a.center.copy(at);
        a.from = 0;
        a.to = Math.PI;
        a.sweep = 0.12;
        a.grow = 0.8;
        a.life = 0.9;
        a.delay = k * 0.07;
        a.thickness = 0.35;
        a.seed = rand(0, 1);
        a.core.copy(HUE.deepBlue);
        a.coreAlpha = 0.5;
        a.rim.copy(k === 0 ? HUE.white : HUE.silver);
        a.rimGain = 1.6;
        this.slashes.emit(a, this.time.value);
      }
      this.bloom(at.x, at.y + 3 * far, at.z, HUE.blue, 30 * far, 1.1, 0.6);
      this.sparks(TMP_R.set(at.x, at.y + 0.5, at.z), HUE.silver, 60, 22, 1.2, 0.09, 12);
      this.embers(at, HUE.silver, 60, 1, 10, 2.4);
      for (let i = 0; i < 14; i += 1) {
        const a = (i / 14) * TAU;
        this.smokePuff(at.x, at.y + 0.5, at.z, Math.cos(a) * 14, rand(0.5, 3), Math.sin(a) * 14, HUE.ash, rand(2, 4), 1.4, 0.65);
      }
      this.light(TMP_R.set(at.x, at.y + 3, at.z), HUE.silver, 260, 40, 0.6);
      this.glare(HUE.silver, 0.35, 0.3);
    });
  }

  /** 業火滅世: 前方60mを両側の炎の壁が走り、先頭を炎の三日月が薙ぐ */
  inferno(feet: THREE.Vector3, forward: THREE.Vector3, right: THREE.Vector3): void {
    const at = new THREE.Vector3();
    for (let d = 5; d <= 60; d += 3.4) {
      const delay = d * 0.011;
      for (const side of [-6, 6]) {
        at.copy(feet).addScaledVector(forward, d).addScaledVector(right, side);
        this.flame(at.x, at.y, at.z, HUE.blaze, HUE.flare, rand(1.5, 2.4), 2.6, rand(1.1, 1.8), delay, 0.3);
        this.flame(at.x + rand(-1, 1), at.y, at.z + rand(-1, 1), HUE.ink, HUE.blaze, rand(0.9, 1.5), 3, rand(1.3, 2.1), delay + 0.12, 0);
        this.smokePuff(at.x, at.y + 3, at.z, 0, rand(1.5, 3), 0, HUE.ink, rand(2, 3), 1.4, 0.55, delay + 0.25);
      }
      at.copy(feet).addScaledVector(forward, d);
      this.discharge(at, HUE.crimson, 5, 1.6, delay);
      this.sparks(at, HUE.gold, 6, 9, 1, 0.06, -2, delay);
    }
    const a = this.arc.reset();
    a.u.copy(right).multiplyScalar(6.5);
    a.v.copy(forward).multiplyScalar(1.5).addScaledVector(UP, 3.2);
    a.center.copy(feet).addScaledVector(forward, 4);
    a.center.y += 0.3;
    a.velocity.copy(forward).multiplyScalar(48);
    a.from = 0;
    a.to = Math.PI;
    a.life = 1.5;
    a.sweep = 0.08;
    a.thickness = 0.62;
    a.seed = rand(0, 1);
    a.core.copy(HUE.crimson);
    a.coreAlpha = 0.55;
    a.rim.copy(HUE.gold);
    a.rimGain = 1.5;
    this.slashes.emit(a, this.time.value);
    at.copy(feet).addScaledVector(forward, 11);
    at.y += 3;
    this.light(at, HUE.ember, 200, 34, 1);
    this.dim(0.3, 0.1, 1.4, 0.8);
    this.glare(HUE.ember, 0.16, 0.3);
  }

  /** 立った人影(影分身・虚像) */
  private silhouette(x: number, y: number, z: number, body: THREE.Color, edge: THREE.Color, alpha: number, add: number, life: number, delay: number): void {
    const s = this.s().at(x, y, z).paint(body, edge, alpha, add).size(1, 1);
    s.tile = TILE.figure;
    s.mode = SpriteMode.upright;
    s.stretch = 2;
    s.dissolve = 0.45;
    s.life = life;
    s.delay = delay;
    s.fadeIn = 0.08;
    if (add > 0.5) this.emitGlow(s);
    else this.emitSmoke(s);
  }

  /** 影分身・万刃繚乱: 取り囲む影と、外へ飛ぶ手裏剣の輪 */
  shadowStorm(feet: THREE.Vector3, forward: THREE.Vector3): void {
    const facing = Math.atan2(forward.z, forward.x);
    // 影は正面の左右に開いて並べる。照準の先は空けて敵を隠さない
    for (let i = 0; i < 8; i += 1) {
      const a = facing + (i % 2 === 0 ? 1 : -1) * (0.3 + Math.floor(i / 2) * 0.23);
      const far = i % 4 < 2 ? 6 : 8.5;
      const x = feet.x + Math.cos(a) * far;
      const z = feet.z + Math.sin(a) * far;
      for (let k = 0; k < 4; k += 1) this.silhouette(x, feet.y, z, HUE.ink, HUE.violetHot, 0.8, 0.1, 1.15, i * 0.04 + k * 0.9);
      this.bloom(x, feet.y + 1.2, z, HUE.violet, 3.2, 0.6, 0.45, i * 0.04);
    }
    const v = new THREE.Vector3();
    // 視界いっぱいに走る太刀
    for (let i = 0; i < 9; i += 1) {
      v.copy(feet).addScaledVector(forward, rand(6, 10));
      v.x += rand(-3.5, 3.5);
      v.y += rand(0.6, 2.8);
      v.z += rand(-3.5, 3.5);
      this.cut(v, rand(3, 4.5), 0.05 + i * 0.07, i % 2 === 0 ? HUE.violetHot : HUE.silver);
    }
    for (let i = 0; i < 20; i += 1) {
      const a = (i / 20) * TAU;
      v.set(Math.cos(a), 0, Math.sin(a));
      const blade = this.arc.reset();
      blade.center.copy(feet).addScaledVector(v, 2.5);
      blade.center.y += 0.8 + (i % 3) * 0.45;
      blade.u.set(0.55, 0, 0);
      blade.v.set(0, 0.12, 0.55);
      blade.velocity.copy(v).multiplyScalar(18);
      blade.from = 0;
      blade.to = TAU * 0.8;
      blade.spin = 26;
      blade.sweep = 0.03;
      blade.life = 0.8;
      blade.delay = (i % 4) * 0.05;
      blade.thickness = 0.7;
      blade.seed = rand(0, 1);
      blade.core.copy(HUE.ink);
      blade.coreAlpha = 0.9;
      blade.rim.copy(i % 2 === 0 ? HUE.silver : HUE.violetHot);
      blade.rimGain = 1.5;
      this.slashes.emit(blade, this.time.value);
    }
    this.ring(feet, HUE.violet, 1, 20, 0.6);
    this.fracture(feet, HUE.violet, HUE.silver, 13, 4, 0.25);
    this.dim(0.3, 0.1, 3.4, 0.5);
    this.glare(HUE.violet, 0.14, 0.25);
  }

  /** 敵を刻む3本の刃の線 */
  bladeStorm(at: THREE.Vector3): void {
    for (let i = 0; i < 3; i += 1) this.cut(at, 2.7, i * 0.08, i === 1 ? HUE.silver : HUE.violetHot);
    this.burst(at.x, at.y, at.z, HUE.violetHot, 2.2, 0.14);
    this.splat(at.x, at.y + rand(-0.3, 0.4), at.z, rand(0.7, 1.2), 0.35);
    this.sparks(at, HUE.violetHot, 7, 7, 0.4, 0.05, 6, 0.04);
  }

  /** 向きを問わない一太刀 */
  private cut(at: THREE.Vector3, length: number, delay: number, rim: THREE.Color): void {
    const tilt = rand(-1.2, 1.2);
    const yaw = rand(0, TAU);
    const a = this.arc.reset();
    a.u.set(Math.cos(yaw) * Math.cos(tilt), Math.sin(tilt), Math.sin(yaw) * Math.cos(tilt)).multiplyScalar(length);
    a.v.set(-Math.sin(yaw), 0, Math.cos(yaw)).multiplyScalar(0.35);
    a.center.copy(at).addScaledVector(a.v, -0.8);
    a.from = 0.1;
    a.to = Math.PI - 0.1;
    a.sweep = 0.05;
    a.life = 0.28;
    a.delay = delay;
    a.thickness = 0.8;
    a.seed = rand(0, 1);
    a.core.copy(HUE.ink);
    a.coreAlpha = 0.9;
    a.rim.copy(rim);
    a.rimGain = 1.6;
    this.slashes.emit(a, this.time.value);
  }

  /** 竜巻: 敵の足元で巻き上がる風の帯 */
  whirl(at: THREE.Vector3): void {
    for (let i = 0; i < 26; i += 1) {
      const s = this.s()
        .at(at.x, at.y + rand(0, 0.6), at.z)
        .vel(rand(0.3, 0.9), rand(1.5, 5), rand(1.6, 2.8))
        .paint(i % 3 === 0 ? HUE.white : HUE.wind, HUE.white, 0.75)
        .size(rand(0.5, 1), 0.15);
      s.tile = TILE.brush;
      s.mode = SpriteMode.orbit;
      s.rot = rand(0, TAU);
      s.stretch = rand(8, 12);
      s.life = rand(0.8, 1.5);
      s.delay = rand(0, 0.4);
      this.emitGlow(s);
    }
    this.ring(at, HUE.wind, 0.5, 6, 0.45);
    for (let i = 0; i < 5; i += 1) this.smokePuff(at.x, at.y + 0.3, at.z, rand(-3, 3), rand(1, 4), rand(-3, 3), HUE.dust, rand(1, 2), 1.1, 0.45, i * 0.06);
  }

  /** 虚像世界: 空間が揺らぐ銀の波紋と、砕けた鏡の欠片 */
  mirage(feet: THREE.Vector3, forward: THREE.Vector3): void {
    for (let i = 0; i < 4; i += 1) this.ring(feet, HUE.silver, 1, 30 + i * 8, 0.9, i * 0.12, 0.7 - i * 0.1);
    for (let i = 0; i < 4; i += 1) {
      const s = this.s().at(feet.x + forward.x * 8, feet.y + 1.7, feet.z + forward.z * 8).paint(HUE.silver, HUE.white, 0.6 - i * 0.1).size(1, 10 + i * 4);
      s.tile = TILE.ring;
      s.life = 0.75;
      s.delay = i * 0.14;
      this.emitGlow(s);
    }
    for (let i = 0; i < 80; i += 1) {
      const d = rand(3, 16);
      const s = this.s()
        .at(feet.x + forward.x * d + rand(-7, 7), feet.y + rand(0.3, 4.5), feet.z + forward.z * d + rand(-7, 7))
        .vel(rand(-0.4, 0.4), rand(-0.2, 0.5), rand(-0.4, 0.4))
        .paint(i % 2 === 0 ? HUE.silver : HUE.cyan, HUE.white, 0.85)
        .size(rand(0.16, 0.38), 0.06);
      s.tile = TILE.petal;
      s.rot = rand(0, TAU);
      s.spin = rand(-4, 4);
      s.life = rand(1.2, 3.2);
      s.delay = rand(0, 0.5);
      this.emitGlow(s);
    }
    this.dim(0.25, 0.2, 5, 0.8);
    this.glare(HUE.silver, 0.18, 0.4);
  }

  /** 遅くなった敵から剥がれる虚像 */
  afterimage(feet: THREE.Vector3): void {
    for (const side of [-1, 1]) {
      this.silhouette(feet.x + side * rand(0.5, 1), feet.y, feet.z + rand(-0.6, 0.6), HUE.blue, HUE.silver, 0.42, 1, 0.6, rand(0, 0.1));
    }
  }

  /** 阿修羅: 紅黒の闘気が立ち昇り、六本の腕のような弧が開く */
  asura(feet: THREE.Vector3, forward: THREE.Vector3): void {
    this.ring(feet, HUE.crimson, 0.5, 14, 0.5);
    this.fracture(feet, HUE.crimson, HUE.gold, 12, 5, 0.25);
    for (let w = 0; w < 10; w += 1) {
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * TAU + w * 0.5;
        this.flame(feet.x + Math.cos(a) * 2.6, feet.y, feet.z + Math.sin(a) * 2.6, HUE.crimson, HUE.ink, rand(0.6, 1.1), 2.6, 0.7, w * 0.45, 0.25);
      }
    }
    const right = TMP_R.crossVectors(forward, UP).normalize();
    for (let k = 0; k < 6; k += 1) {
      const side = k % 2 === 0 ? 1 : -1;
      const row = Math.floor(k / 2);
      const a = this.arc.reset();
      a.u.copy(right).multiplyScalar(side * 2.8).addScaledVector(UP, (row - 0.6) * 1.1);
      a.v.copy(UP).multiplyScalar(1.5).addScaledVector(right, side * -(row - 0.6) * 0.5);
      a.center.copy(feet).addScaledVector(forward, 6).addScaledVector(right, side * 2.6);
      a.center.y += 0.6 + row * 0.95;
      a.from = Math.PI * 0.72;
      a.to = 0;
      a.sweep = 0.14;
      a.life = 0.9;
      a.delay = row * 0.12;
      a.thickness = 0.55;
      a.seed = rand(0, 1);
      a.core.copy(HUE.ink);
      a.coreAlpha = 0.92;
      a.rim.copy(row === 1 ? HUE.gold : HUE.crimson);
      a.rimGain = 1.6;
      this.slashes.emit(a, this.time.value);
    }
    this.embers(feet, HUE.ember, 80, 1.5, 6, 3);
    this.light(TMP.set(feet.x + forward.x * 7, feet.y + 3, feet.z + forward.z * 7), HUE.crimson, 60, 22, 0.8);
    this.dim(0.2, 0.15, 4.2, 0.6);
    this.glare(HUE.crimson, 0.12, 0.35);
  }

  /** 阿修羅の自動斬撃 */
  asuraStrike(at: THREE.Vector3): void {
    this.cut(at, 1.5, 0, HUE.crimson);
    this.cut(at, 1.2, 0.04, HUE.gold);
    this.sparks(at, HUE.crimson, 6, 8, 0.35, 0.05, 8);
  }

  // ── 後始末 ────────────────────────────────────────────

  /** すべて消して素の見た目へ戻す */
  clear(): void {
    this.queue = [];
    this.dims.length = 0;
    this.glares.length = 0;
    this.hush = 0;
    this.eclipseBoost = 0;
    this.skyFlash = 0;
    this.flashLife = 0;
    const light = this.lightSlots?.spare;
    if (light) {
      light.color.setHex(0x000000);
      light.intensity = 0;
    }
    this.mode = 'none';
    Object.assign(this.current, MOODS.none);
    this.current.tint = [1, 1, 1];
    this.env.light = 1;
    this.env.tint.setRGB(1, 1, 1);
    this.env.saturation = 1;
    this.env.contrast = 1;
    this.env.vignette = 0;
    this.env.fogMix = 0;
    this.sky.uniforms.uAmount.value = 0;
    this.sky.mesh.visible = false;
    this.ground.clear();
    this.smoke.clear();
    this.glow.clear();
    this.bolts.clear();
    this.slashes.clear();
    this.kirin.stop();
  }

  /** 試合の準備中に、全部の材質とバッファを1回描かせる */
  prewarm(): void {
    this.ground.prewarm();
    this.smoke.prewarm();
    this.glow.prewarm();
    this.bolts.prewarm();
    this.slashes.prewarm();
    this.kirin.prewarm();
    this.sky.prewarm();
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.sky.mesh, this.ground.mesh, this.smoke.mesh, this.slashes.mesh, this.bolts.mesh, this.glow.mesh, this.kirin.mesh);
    this.ground.dispose();
    this.smoke.dispose();
    this.glow.dispose();
    this.bolts.dispose();
    this.slashes.dispose();
    this.kirin.dispose();
    this.sky.dispose();
    this.spriteMaterial.dispose();
    this.boltMaterial.dispose();
    this.slashMaterial.dispose();
    this.atlas.dispose();
    this.noise.dispose();
  }
}

const NONE = new THREE.Color(0, 0, 0);
const TMP = new THREE.Vector3();
const TMP_B = new THREE.Vector3();
const TMP_R = new THREE.Vector3();
const TMP_U = new THREE.Vector3();
const TOP = new THREE.Vector3();
const FOOT = new THREE.Vector3();
