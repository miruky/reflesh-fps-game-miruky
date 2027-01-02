import * as THREE from 'three';
import type { PointLightSlots } from '../light-slots';
import { DECAL_TILE, FX_TILE } from './atlas';
import { FxDecals } from './decals';
import { FX_SHAPE, FxParticles } from './particles';
import { FxShells, type ShellKind } from './shells';

/** 当たった物の種類。散る物と弾痕と音が変わる */
export type FxSurface = 'concrete' | 'metal' | 'wood' | 'dirt' | 'sand' | 'grass' | 'snow' | 'glass' | 'water' | 'flesh';

interface SurfaceLook {
  /** 粉塵の色(線形) */
  dust: readonly [number, number, number];
  /** 破片の色(線形) */
  chip: readonly [number, number, number];
  decal: readonly number[];
  /** 弾痕の半径(m)。絵の余白を含む */
  decalRadius: number;
}

const LOOK: Record<FxSurface, SurfaceLook> = {
  concrete: { dust: [0.62, 0.59, 0.54], chip: [0.44, 0.42, 0.39], decal: [DECAL_TILE.concreteA, DECAL_TILE.concreteB], decalRadius: 0.19 },
  metal: { dust: [0.3, 0.3, 0.31], chip: [0.2, 0.2, 0.22], decal: [DECAL_TILE.metalA, DECAL_TILE.metalB], decalRadius: 0.16 },
  wood: { dust: [0.42, 0.35, 0.27], chip: [0.5, 0.36, 0.22], decal: [DECAL_TILE.woodA, DECAL_TILE.woodB], decalRadius: 0.17 },
  dirt: { dust: [0.24, 0.17, 0.11], chip: [0.12, 0.08, 0.05], decal: [DECAL_TILE.dirtA, DECAL_TILE.dirtB], decalRadius: 0.14 },
  sand: { dust: [0.6, 0.47, 0.31], chip: [0.42, 0.32, 0.2], decal: [DECAL_TILE.dirtA, DECAL_TILE.dirtB], decalRadius: 0.15 },
  grass: { dust: [0.2, 0.17, 0.1], chip: [0.09, 0.13, 0.04], decal: [DECAL_TILE.dirtA, DECAL_TILE.dirtB], decalRadius: 0.13 },
  snow: { dust: [0.82, 0.86, 0.92], chip: [0.8, 0.85, 0.92], decal: [DECAL_TILE.snowA], decalRadius: 0.16 },
  glass: { dust: [0.6, 0.66, 0.7], chip: [0.7, 0.82, 0.88], decal: [DECAL_TILE.glassA, DECAL_TILE.glassB], decalRadius: 0.2 },
  water: { dust: [0.62, 0.7, 0.76], chip: [0.7, 0.8, 0.86], decal: [], decalRadius: 0 },
  flesh: { dust: [0.1, 0.006, 0.005], chip: [0.09, 0.005, 0.005], decal: [], decalRadius: 0 },
};

const FIRE_SMOKE = [0.075, 0.068, 0.062] as const;
const TAU = Math.PI * 2;
const NO_FLOOR = -1e6;
const UP = new THREE.Vector3(0, 1, 0);

/** 撃ち合いで出る粒子、弾痕、薬莢、閃光をまとめて持つ */
export class CombatFx {
  readonly particles = new FxParticles();
  readonly decals = new FxDecals();
  readonly shells = new FxShells();
  /** 出す粒の量。低画質では減らす */
  density = 1;
  /** 血しぶきを出すか(設定) */
  blood = true;
  /** 画面が大きく光る演出を弱める(設定) */
  calm = false;
  lightSlots: PointLightSlots | null = null;

  private seed = 0x2f6e2b1;
  private readonly dir = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly bitangent = new THREE.Vector3();
  private readonly ray = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private bursts = 0;
  private ground = NO_FLOOR;
  /** 次に出す粉を遅らせる秒 */
  private wait = 0;
  private readonly eye = new THREE.Vector3();
  // 遠くの当たりは、そのままでは数画素で見えない。離れるほど大きく描く
  private zoom = 1;
  private readonly soil: [number, number, number] = [0.3, 0.25, 0.18];
  private soilMix = 0;
  private readonly mixed: [number, number, number] = [0, 0, 0];

  constructor(scene: THREE.Scene) {
    scene.add(this.particles.mesh, this.decals.mesh, this.shells.mesh);
  }

  // 見た目の乱数は試合の乱数と分ける。混ぜると、煙の量で弾の散らばりが変わる
  rnd(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  private span(a: number, b: number): number {
    return a + (b - a) * this.rnd();
  }

  private count(n: number, scale = 1): number {
    const want = n * scale * this.density;
    const whole = Math.floor(want);
    return whole + (this.rnd() < want - whole ? 1 : 0);
  }

  /** axis を中心に、ばらけた向きの単位ベクトルを dir へ入れる */
  private scatter(axis: THREE.Vector3, spread: number): THREE.Vector3 {
    this.basis(axis);
    const a = this.rnd() * TAU;
    const r = Math.sqrt(this.rnd()) * spread;
    return this.dir.copy(axis).addScaledVector(this.tangent, Math.cos(a) * r).addScaledVector(this.bitangent, Math.sin(a) * r).normalize();
  }

  private basis(axis: THREE.Vector3): void {
    this.tangent.set(Math.abs(axis.y) > 0.9 ? 1 : 0, Math.abs(axis.y) > 0.9 ? 0 : 1, 0).cross(axis).normalize();
    this.bitangent.crossVectors(axis, this.tangent);
  }

  // ── 着弾 ──

  /**
   * 弾が物に当たった。incoming は弾の進む向き。scale は散弾の1粒なら 1/3 ほどにする。
   * hole=false なら弾痕を残さない。
   */
  impact(point: THREE.Vector3, normal: THREE.Vector3, surface: FxSurface, incoming: THREE.Vector3, scale = 1, hole = true): void {
    const look = LOOK[surface];
    if (hole && look.decal.length > 0) {
      const tile = look.decal[Math.floor(this.rnd() * look.decal.length)]!;
      this.decals.add(point, normal, tile, look.decalRadius * (0.55 + 0.45 * Math.sqrt(scale)) * this.span(0.85, 1.15), 22, 1, this.rnd() * TAU);
    }
    this.ground = normal.y > 0.6 ? point.y : NO_FLOOR;
    this.zoom = this.zoomAt(point);
    // 跳ね返る向きと面の向きの間へ散る
    const out = this.ray.copy(incoming).addScaledVector(normal, -2 * incoming.dot(normal)).lerp(normal, 0.55).normalize();
    if (surface === 'metal') this.metalHit(point, out, scale);
    else if (surface === 'water') this.splash(point, scale);
    else if (surface === 'glass') this.glassHit(point, out, scale);
    else if (surface === 'dirt' || surface === 'sand' || surface === 'grass' || surface === 'snow') this.softHit(point, normal, look, surface, scale);
    else this.hardHit(point, out, normal, look, surface === 'wood', scale);
    this.ground = NO_FLOOR;
    this.zoom = 1;
  }

  private zoomAt(at: THREE.Vector3): number {
    return Math.min(2.6, Math.max(1, this.eye.distanceTo(at) / 13));
  }

  /** 舞い上がる土の色を、場所の床の色へ寄せる */
  setSoil(color: THREE.Color): void {
    this.soil[0] = color.r;
    this.soil[1] = color.g;
    this.soil[2] = color.b;
    this.soilMix = 0.6;
  }

  private earth(base: readonly [number, number, number], gain: number): readonly [number, number, number] {
    const k = this.soilMix;
    for (let i = 0; i < 3; i += 1) this.mixed[i] = base[i]! * (1 - k) + this.soil[i]! * gain * k;
    return this.mixed;
  }

  private dustPuff(at: THREE.Vector3, axis: THREE.Vector3, color: readonly [number, number, number], spread: number, speed: number, size: number, life: number, alpha: number, gravity: number, drag: number, thick = false): void {
    const d = this.scatter(axis, spread);
    const p = this.particles.begin();
    const v = speed * this.span(0.6, 1.3) * this.zoom;
    size *= this.zoom;
    p.x = at.x + d.x * 0.03; p.y = at.y + d.y * 0.03; p.z = at.z + d.z * 0.03;
    p.vx = d.x * v; p.vy = d.y * v; p.vz = d.z * v;
    p.life = life * this.span(0.75, 1.25); p.delay = this.wait;
    p.size0 = size * 0.22; p.size1 = size * this.span(0.8, 1.25);
    p.drag = drag; p.gravity = gravity;
    const k = this.span(0.85, 1.12);
    p.r = color[0] * k; p.g = color[1] * k; p.b = color[2] * k;
    p.floor = this.ground;
    const other = this.rnd() < 0.5;
    p.alpha = alpha; p.tile = thick ? (other ? FX_TILE.billowA : FX_TILE.billowB) : other ? FX_TILE.dustA : FX_TILE.dustB;
    if (thick) p.stretch = 0.12;
    p.rotation = this.rnd() * TAU; p.spin = this.span(-0.9, 0.9);
    this.particles.push();
  }

  private chips(at: THREE.Vector3, axis: THREE.Vector3, color: readonly [number, number, number], n: number, tileA: number, tileB: number, size: number, speed: number, floor: number): void {
    for (let i = 0; i < n; i += 1) {
      const d = this.scatter(axis, 0.95);
      const p = this.particles.begin();
      const v = speed * this.span(0.35, 1.25);
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = d.y * v + speed * 0.2; p.vz = d.z * v;
      p.life = this.span(0.35, 0.75);
      p.size0 = p.size1 = size * this.span(0.45, 1.3);
      p.drag = 0.8; p.gravity = 12; p.floor = floor;
      const k = this.span(0.65, 1.35);
      p.r = color[0] * k; p.g = color[1] * k; p.b = color[2] * k;
      p.tile = this.rnd() < 0.5 ? tileA : tileB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-22, 22);
      p.stretch = 0.75;
      this.particles.push();
    }
  }

  private sparks(at: THREE.Vector3, axis: THREE.Vector3, n: number, speed: number, life: number, spread: number, length: number, width = 0.006): void {
    for (let i = 0; i < n; i += 1) {
      const d = this.scatter(axis, spread);
      const p = this.particles.begin();
      const v = speed * this.span(0.35, 1.3);
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = d.y * v; p.vz = d.z * v;
      p.life = life * this.span(0.45, 1.3);
      p.size0 = width * this.span(0.7, 1.3); p.size1 = width * 0.35;
      p.drag = 2.4; p.gravity = 9;
      p.r = 1; p.g = this.span(0.42, 0.68); p.b = this.span(0.1, 0.26);
      p.tile = FX_TILE.streak; p.additive = 1;
      p.shape = FX_SHAPE.streak; p.stretch = length * this.span(0.5, 1.4);
      this.particles.push();
    }
  }

  private glow(at: THREE.Vector3, size: number, life: number, alpha: number, r: number, g: number, b: number, tile: number = FX_TILE.glow): void {
    const p = this.particles.begin();
    p.x = at.x; p.y = at.y; p.z = at.z;
    p.life = life; p.size0 = size; p.size1 = size * 1.25;
    p.r = r; p.g = g; p.b = b; p.alpha = alpha;
    p.tile = tile; p.additive = 1; p.rotation = this.rnd() * TAU; p.floor = this.ground;
    this.particles.push();
  }

  /** 面から細く噴き出す粉。丸い粉だけだと、綿が付いたように見える */
  private jet(at: THREE.Vector3, axis: THREE.Vector3, color: readonly [number, number, number], n: number, spread: number, speed: number, width: number, length: number, life: number, alpha: number, gravity = 3): void {
    for (let i = 0; i < n; i += 1) {
      const d = this.scatter(axis, spread);
      const p = this.particles.begin();
      const v = speed * this.span(0.5, 1.3) * this.zoom;
      const long = length * this.span(0.6, 1.3) * this.zoom;
      p.x = at.x + d.x * long * 0.3; p.y = at.y + d.y * long * 0.3; p.z = at.z + d.z * long * 0.3;
      p.vx = d.x * v; p.vy = d.y * v; p.vz = d.z * v;
      p.life = life * this.span(0.7, 1.3); p.size0 = width * 0.35 * this.zoom; p.size1 = width * this.span(0.8, 1.3) * this.zoom;
      p.drag = 4; p.gravity = gravity;
      const k = this.span(0.8, 1.15);
      p.r = color[0] * k; p.g = color[1] * k; p.b = color[2] * k; p.alpha = alpha;
      p.tile = this.rnd() < 0.5 ? FX_TILE.dustA : FX_TILE.dustB;
      p.shape = FX_SHAPE.streak; p.stretch = long;
      this.particles.push();
    }
  }

  private hardHit(at: THREE.Vector3, out: THREE.Vector3, normal: THREE.Vector3, look: SurfaceLook, wood: boolean, scale: number): void {
    const s = Math.sqrt(scale);
    // 撃った面から噴き出す濃い粉
    this.jet(at, out, look.dust, this.count(5, scale), 0.55, 5.5, 0.07 * s, 0.34 * s, 0.17, 0.9);
    for (let i = this.count(2, scale); i > 0; i -= 1) this.dustPuff(at, out, look.dust, 0.35, this.span(1.5, 4), 0.3 * s, 0.45, 0.7, 0.5, 6, true);
    // その後に残る薄い粉
    this.dustPuff(at, normal, look.dust, 0.25, 0.8, 0.7 * s, 1.15, 0.3, -0.05, 2);
    if (wood) this.chips(at, out, look.chip, this.count(7, scale), FX_TILE.splinter, FX_TILE.splinter, 0.045, 3.6, NO_FLOOR);
    else {
      this.chips(at, out, look.chip, this.count(9, scale), FX_TILE.chipA, FX_TILE.chipB, 0.024, 5.2, NO_FLOOR);
      if (this.rnd() < 0.55 * scale) this.sparks(at, out, 2, 7, 0.12, 0.8, 0.12);
    }
    this.glow(at, 0.07 * s, 0.045, 0.55, 1, 0.72, 0.4);
  }

  private metalHit(at: THREE.Vector3, out: THREE.Vector3, scale: number): void {
    this.sparks(at, out, this.count(13, scale), 10, 0.24, 0.9, 0.34, 0.007 * this.zoom);
    // 床まで落ちて跳ねる、長く残る火の粉
    this.sparks(at, out, this.count(4, scale), 4.5, 0.7, 1.1, 0.1, 0.007 * this.zoom);
    this.glow(at, 0.24 * Math.sqrt(scale) * this.zoom, 0.06, 0.9, 1, 0.74, 0.42, this.rnd() < 0.5 ? FX_TILE.starA : FX_TILE.starB);
    this.dustPuff(at, out, LOOK.metal.dust, 0.4, 0.8, 0.26 * Math.sqrt(scale), 0.6, 0.32, -0.3, 3);
  }

  private glassHit(at: THREE.Vector3, out: THREE.Vector3, scale: number): void {
    this.chips(at, out, LOOK.glass.chip, this.count(10, scale), FX_TILE.shard, FX_TILE.shard, 0.045, 3.4, NO_FLOOR);
    this.dustPuff(at, out, LOOK.glass.dust, 0.5, 1.2, 0.26 * Math.sqrt(scale), 0.5, 0.28, 0.6, 3);
    this.glow(at, 0.08, 0.05, 0.4, 0.8, 0.95, 1);
  }

  // 土、砂、雪は、細い柱になって噴き上がる
  private softHit(at: THREE.Vector3, normal: THREE.Vector3, look: SurfaceLook, surface: FxSurface, scale: number): void {
    const s = Math.sqrt(scale);
    const axis = this.spot.copy(normal).lerp(UP, 0.45).normalize();
    const dust = this.earth(look.dust, 1.25);
    this.jet(at, axis, dust, this.count(7, scale), 0.42, 5.2, 0.07 * s, 0.34 * s, 0.24, 0.95, 12);
    for (let i = this.count(3, scale); i > 0; i -= 1) this.dustPuff(at, axis, dust, 0.3, this.span(1.6, 4), 0.28 * s, 0.6, 0.8, 5.5, 2.2, true);
    this.dustPuff(at, axis, dust, 0.6, 0.6, 0.8 * s, 1.5, 0.45, 0.1, 2);
    this.chips(at, axis, look.chip, this.count(8, scale), FX_TILE.chipA, FX_TILE.chipB, surface === 'sand' || surface === 'snow' ? 0.011 : 0.018, 3.8, normal.y > 0.6 ? at.y : NO_FLOOR);
  }

  splash(at: THREE.Vector3, scale: number): void {
    const s = Math.sqrt(scale);
    for (let i = this.count(5, scale); i > 0; i -= 1) {
      const d = this.scatter(UP, 0.28);
      const p = this.particles.begin();
      const v = this.span(2, 4.6) * s;
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = d.y * v; p.vz = d.z * v;
      p.life = this.span(0.4, 0.75); p.size0 = 0.05 * s; p.size1 = 0.26 * s;
      p.drag = 1; p.gravity = 11; p.r = 0.72; p.g = 0.82; p.b = 0.88; p.alpha = 0.7;
      p.tile = FX_TILE.droplets; p.rotation = this.rnd() * TAU; p.spin = this.span(-2, 2);
      this.particles.push();
    }
    const p = this.particles.begin();
    p.x = at.x; p.y = at.y + 0.015; p.z = at.z;
    p.life = 0.8; p.size0 = 0.05; p.size1 = 0.55 * s; p.r = 0.75; p.g = 0.84; p.b = 0.9; p.alpha = 0.3;
    p.tile = FX_TILE.ring; p.shape = FX_SHAPE.ground; p.additive = 0.4;
    this.particles.push();
  }

  // ── 体への当たり ──

  /** 弾が体に当たった。dir は弾の進む向き。血を切っている時は、服のほこりだけを出す */
  bodyHit(at: THREE.Vector3, dir: THREE.Vector3, strength: number, head: boolean): void {
    const back = this.ray.copy(dir).negate();
    // 手の届く近さでは、同じ大きさの霧が胴をまるごと隠す
    this.zoom = this.zoomAt(at) * Math.min(1, 0.45 + this.eye.distanceTo(at) * 0.13);
    const big = head ? 1.4 : 1;
    // 服から出るほこり。血だけだと、赤い絵の具に見える
    this.dustPuff(at, back, [0.3, 0.27, 0.23], 0.5, 1.6, 0.26, 0.34, 0.34, 0.4, 5);
    if (!this.blood) {
      this.dustPuff(at, back, [0.34, 0.32, 0.3], 0.55, 1.5, 0.24 * big, 0.38, 0.5, 1.2, 5);
      this.zoom = 1;
      return;
    }
    const mist = LOOK.flesh.dust;
    // 手前へ薄く、向こう側へ濃く抜ける霧
    this.dustPuff(at, back, mist, 0.5, 1.4, 0.2 * big, 0.3, 0.55, 1.2, 5);
    this.dustPuff(at, dir, mist, 0.3, 3, 0.3 * big, 0.34, 0.6, 1.2, 5);
    this.jet(at, dir, mist, this.count(head ? 5 : 3, strength), 0.42, 5.5, 0.05 * big, 0.3 * big, 0.24, 0.85, 7);
    this.jet(at, back, mist, this.count(head ? 3 : 1.5, strength), 0.8, 3.4, 0.03 * big, 0.16 * big, 0.22, 0.85, 8);
    // 飛び散る粒。落ちる向きへ伸ばす
    for (let i = this.count(head ? 11 : 6, strength); i > 0; i -= 1) {
      const d = this.scatter(this.rnd() < 0.62 ? dir : back, 0.85);
      const p = this.particles.begin();
      const v = this.span(1.6, 5.5);
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = d.y * v + 0.8; p.vz = d.z * v;
      p.life = this.span(0.3, 0.6); p.size0 = p.size1 = this.span(0.004, 0.009) * this.zoom;
      p.drag = 1.2; p.gravity = 12; p.r = 0.085; p.g = 0.004; p.b = 0.004;
      p.tile = FX_TILE.streak; p.shape = FX_SHAPE.streak; p.stretch = this.span(0.03, 0.09) * this.zoom;
      this.particles.push();
    }
    this.zoom = 1;
  }

  /** 機械(戦車、ドローン、番人)への当たり */
  armorHit(at: THREE.Vector3, dir: THREE.Vector3, scale = 1): void {
    this.metalHit(at, this.ray.copy(dir).negate(), scale);
  }

  /** 後ろの壁に付く血 */
  bloodOnWall(point: THREE.Vector3, normal: THREE.Vector3, distance: number): void {
    if (!this.blood) return;
    this.decals.add(point, normal, this.rnd() < 0.5 ? DECAL_TILE.bloodA : DECAL_TILE.bloodB, this.span(0.16, 0.26) + distance * 0.09, 20, 0.85, this.rnd() * TAU);
  }

  /** 倒れた体が床に着いた時の土ぼこり。inS は着くまでの秒 */
  bodyFall(at: THREE.Vector3, inS = 0, color: readonly [number, number, number] = LOOK.concrete.dust): void {
    this.wait = inS;
    this.ground = at.y;
    const dust = this.earth(color, 1.1);
    for (let i = this.count(6); i > 0; i -= 1) {
      const a = this.rnd() * TAU;
      this.spot.set(Math.cos(a), 0.12, Math.sin(a));
      this.dustPuff(at, this.spot, dust, 0.2, 2, 0.42, 0.9, 0.2, -0.06, 3.2);
    }
    this.wait = 0;
    this.ground = NO_FLOOR;
  }

  // ── 銃口 ──

  /** 敵や味方の銃口の炎。手元の銃は viewmodel が持つ */
  muzzleFlash(at: THREE.Vector3, dir: THREE.Vector3, scale: number): void {
    this.glow(at, 0.2 * scale, 0.05, 0.85, 1, 0.62, 0.26, this.rnd() < 0.5 ? FX_TILE.starA : FX_TILE.starB);
    this.glow(at, 0.34 * scale, 0.06, 0.34, 1, 0.5, 0.18);
    const p = this.particles.begin();
    const len = 0.42 * scale;
    p.x = at.x + dir.x * len * 0.5; p.y = at.y + dir.y * len * 0.5; p.z = at.z + dir.z * len * 0.5;
    p.vx = dir.x * 0.5; p.vy = dir.y * 0.5; p.vz = dir.z * 0.5;
    p.life = 0.05; p.size0 = p.size1 = 0.075 * scale;
    p.r = 1; p.g = 0.56; p.b = 0.2; p.alpha = 0.9;
    p.tile = FX_TILE.tongue; p.additive = 1; p.shape = FX_SHAPE.streak; p.stretch = len;
    this.particles.push();
  }

  /** 銃口から流れる煙。amount 0..1 */
  muzzleSmoke(at: THREE.Vector3, dir: THREE.Vector3, amount: number, size = 1): void {
    const d = this.scatter(dir, 0.16);
    const p = this.particles.begin();
    const v = this.span(0.9, 2.2) * (0.4 + amount * 0.6);
    p.x = at.x + d.x * 0.05; p.y = at.y + d.y * 0.05; p.z = at.z + d.z * 0.05;
    p.vx = d.x * v; p.vy = d.y * v; p.vz = d.z * v;
    p.life = this.span(0.45, 0.8); p.size0 = 0.022 * size; p.size1 = this.span(0.14, 0.24) * size;
    p.drag = 4; p.gravity = -0.45; p.r = 0.52; p.g = 0.51; p.b = 0.5;
    p.alpha = 0.08 + amount * 0.1; p.fadeIn = 0.14;
    p.tile = this.rnd() < 0.5 ? FX_TILE.dustA : FX_TILE.dustB;
    p.rotation = this.rnd() * TAU; p.spin = this.span(-1.2, 1.2);
    this.particles.push();
  }

  /**
   * 弾の光の筋。銃口から着弾点まで走る。近い壁でも2コマは見えるよう、短い距離では遅くする。
   */
  tracer(from: THREE.Vector3, to: THREE.Vector3, r: number, g: number, b: number, width: number, length: number, alpha: number, dark = false): void {
    const d = this.dir.copy(to).sub(from);
    const distance = d.length();
    if (distance < 1.2) return;
    d.multiplyScalar(1 / distance);
    const len = Math.min(length, distance * 0.7);
    const speed = Math.min(340, (distance + len * 0.4) / 0.04);
    const p = this.particles.begin();
    p.x = from.x; p.y = from.y; p.z = from.z;
    p.vx = d.x * speed; p.vy = d.y * speed; p.vz = d.z * speed;
    p.life = (distance + len * 0.4) / speed;
    p.size0 = p.size1 = width;
    p.r = r; p.g = g; p.b = b; p.alpha = alpha;
    p.tile = FX_TILE.streak; p.additive = dark ? 0 : 1;
    p.shape = FX_SHAPE.tracer; p.stretch = len; p.floor = distance;
    this.particles.push();
  }

  /** 飛んでいる弾の後ろに残る空気の揺れ(重い弾だけ) */
  vapor(from: THREE.Vector3, to: THREE.Vector3): void {
    const d = this.spot.copy(to).sub(from);
    const distance = Math.min(60, d.length());
    d.normalize();
    for (let s = 1.5; s < distance; s += 2.2 + s * 0.12) {
      const p = this.particles.begin();
      p.x = from.x + d.x * s; p.y = from.y + d.y * s; p.z = from.z + d.z * s;
      p.vx = d.x * 1.2; p.vy = d.y * 1.2 + 0.06; p.vz = d.z * 1.2;
      p.life = this.span(0.35, 0.6); p.size0 = 0.014; p.size1 = 0.05;
      p.drag = 2; p.r = 0.72; p.g = 0.74; p.b = 0.78; p.alpha = 0.17;
      p.tile = FX_TILE.dustB; p.shape = FX_SHAPE.streak; p.stretch = 2.6 + s * 0.12;
      this.particles.push();
    }
  }

  /** 飛んでいるロケットの噴射と煙。1刻み進んだ区間を埋める。撃った本人の目の前は煙らせない */
  rocketTrail(at: THREE.Vector3, dir: THREE.Vector3, moved: number): void {
    const flame = this.particles.begin();
    flame.x = at.x - dir.x * 0.5; flame.y = at.y - dir.y * 0.5; flame.z = at.z - dir.z * 0.5;
    flame.vx = dir.x * 24; flame.vy = dir.y * 24; flame.vz = dir.z * 24;
    flame.life = 0.05; flame.size0 = 0.17; flame.size1 = 0.05;
    flame.r = 1; flame.g = 0.6; flame.b = 0.24; flame.alpha = 0.95;
    flame.tile = FX_TILE.tongue; flame.additive = 1; flame.shape = FX_SHAPE.streak; flame.stretch = this.span(0.7, 1.2);
    this.particles.push();
    if (this.eye.distanceToSquared(at) < 16) return;
    const n = Math.min(3, Math.max(1, Math.round(moved / 0.42)));
    for (let i = 0; i < n; i += 1) {
      const back = 0.55 + (moved * (i + this.rnd())) / n;
      this.spot.copy(at).addScaledVector(dir, -back);
      this.dustPuff(this.spot, this.ray.copy(dir).negate(), [0.52, 0.51, 0.5], 0.5, 1.6, 0.62, 1.25, 0.5, -0.12, 2.4, true);
    }
  }

  /** ロケットを撃った時、筒の前後へ吹き出す煙 */
  rocketLaunch(muzzle: THREE.Vector3, dir: THREE.Vector3): void {
    for (let i = this.count(3); i > 0; i -= 1) this.dustPuff(muzzle, dir, [0.56, 0.55, 0.53], 0.5, this.span(3, 8), 0.45, 0.45, 0.24, -0.1, 4.5, true);
    this.spot.copy(muzzle).addScaledVector(dir, -2.2);
    for (let i = this.count(9); i > 0; i -= 1) this.dustPuff(this.spot, this.ray.copy(dir).negate(), [0.56, 0.55, 0.53], 0.5, this.span(3, 10), 1, 1.1, 0.5, -0.1, 3.5, true);
  }

  /** 決着の弾を追うカメラで、弾の後ろへ広がる空気の輪と筋 */
  bulletWake(at: THREE.Vector3, dir: THREE.Vector3): void {
    for (let i = 0; i < 2; i += 1) {
      const p = this.particles.begin();
      const ring = i === 0;
      p.x = at.x - dir.x * 0.03; p.y = at.y - dir.y * 0.03; p.z = at.z - dir.z * 0.03;
      p.life = ring ? 0.13 : 0.4; p.size0 = ring ? 0.01 : 0.006; p.size1 = ring ? 0.22 : 0.03;
      p.r = 0.8; p.g = 0.84; p.b = 0.9; p.alpha = ring ? 0.07 : 0.26;
      p.tile = ring ? FX_TILE.ring : FX_TILE.dustB; p.additive = ring ? 0.5 : 0;
      if (!ring) { p.vx = dir.x * 0.4; p.vy = dir.y * 0.4; p.vz = dir.z * 0.4; p.shape = FX_SHAPE.streak; p.stretch = 1.1; }
      this.particles.push();
    }
  }

  /** 頭に当たった時の短いきらめき */
  ping(at: THREE.Vector3): void {
    this.glow(at, 0.2, 0.07, 0.8, 1, 0.86, 0.6, FX_TILE.starA);
  }

  /** 燃えている床の照り返し */
  groundGlow(at: THREE.Vector3, radius: number, lifeS: number): void {
    const p = this.particles.begin();
    p.x = at.x; p.y = at.y + 0.03; p.z = at.z;
    p.life = lifeS; p.size0 = radius * 0.9; p.size1 = radius; p.fadeIn = 0.03; p.stretch = 0.85;
    p.r = 0.9; p.g = 0.3; p.b = 0.06; p.alpha = 0.42; p.additive = 1;
    p.tile = FX_TILE.dustB; p.shape = FX_SHAPE.ground;
    this.particles.push();
    this.decals.add(at, UP, DECAL_TILE.scorchA, radius * 1.1, lifeS + 14, 0.8, this.rnd() * TAU);
  }

  ejectShell(pos: THREE.Vector3, vel: THREE.Vector3, floorY: number, kind: ShellKind): number {
    return this.shells.eject(pos, vel, floorY, kind, this.span(-1, 1), this.span(-0.4, 0.4), this.span(-1, 1), this.span(16, 32));
  }

  // ── 爆発 ──

  /**
   * 爆発。radius は見た目の大きさ(m)。ground を渡すと、床を走る輪と焦げ跡が出る。
   * 1m以下は、物が壊れた時の土ぼこりだけにする。
   */
  explosion(at: THREE.Vector3, radius: number, ground: THREE.Vector3 | null = null, groundNormal: THREE.Vector3 = UP): void {
    if (radius < 1) {
      this.puffOfDust(at, radius);
      return;
    }
    const R = Math.min(radius, 10);
    // 同じ瞬間に何発も重なった時は、後の方ほど粒を減らす
    const k = 1 / (1 + this.bursts * 0.5);
    this.bursts += 1;
    const floor = ground ? ground.y : at.y - 0.4;
    const shine = this.calm ? 0.4 : 1;

    // 閃光
    this.ground = floor;
    this.glow(at, R * 1.15, 0.09, 0.7 * shine, 1, 0.74, 0.42);
    this.glow(at, R * 0.75, 0.06, 0.9 * shine, 1, 0.88, 0.66, FX_TILE.starB);
    this.ground = NO_FLOOR;

    // 火球: 燃えた芯が、黒い煙へ変わりながら一気に膨らむ
    for (let i = this.count(13, k); i > 0; i -= 1) {
      const d = this.scatter(UP, 1.6);
      const p = this.particles.begin();
      const v = R * this.span(1, 3.5);
      p.x = at.x + d.x * R * 0.08; p.y = at.y + d.y * R * 0.08; p.z = at.z + d.z * R * 0.08;
      p.vx = d.x * v; p.vy = d.y * v * 0.8 + R * 0.7; p.vz = d.z * v;
      p.life = this.span(0.45, 1); p.size0 = R * 0.17; p.size1 = R * this.span(0.34, 0.62);
      p.drag = 7.5; p.gravity = -1.4;
      p.r = FIRE_SMOKE[0]; p.g = FIRE_SMOKE[1]; p.b = FIRE_SMOKE[2];
      p.alpha = 0.95; p.heat = this.span(0.85, 1.15);
      p.tile = this.rnd() < 0.5 ? FX_TILE.billowA : FX_TILE.billowB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-1.4, 1.4); p.stretch = 0.35;
      p.floor = floor;
      this.particles.push();
    }

    // 四方へ突き出す土と煙の筋。丸い煙だけでは、綿菓子のように見える
    const dirt = this.earth([0.16, 0.13, 0.1], 0.5);
    const dr = dirt[0]; const dg = dirt[1]; const db = dirt[2];
    for (let i = this.count(26, k); i > 0; i -= 1) {
      const d = this.scatter(UP, 1.35);
      const p = this.particles.begin();
      // 根元が煙から離れると、葉が舞っているように見える。速く出して、すぐ止める
      const v = R * this.span(2.2, 5.5);
      const long = R * this.span(0.4, 0.95);
      const tone = this.span(0.5, 1.15);
      p.x = at.x + d.x * long * 0.4; p.y = floor + Math.abs(d.y) * long * 0.4; p.z = at.z + d.z * long * 0.4;
      p.vx = d.x * v; p.vy = Math.abs(d.y) * v * 0.7; p.vz = d.z * v;
      p.life = this.span(0.26, 0.5); p.size0 = R * 0.025; p.size1 = R * this.span(0.045, 0.11);
      p.drag = 7; p.gravity = 6;
      p.r = dr * tone; p.g = dg * tone; p.b = db * tone; p.alpha = 1;
      p.tile = this.rnd() < 0.5 ? FX_TILE.dustA : FX_TILE.dustB;
      // 火に照らされた分。無いと、夜の面で黒い羽に見える
      p.heat = this.span(0.42, 0.85);
      p.shape = FX_SHAPE.streak; p.stretch = long;
      this.particles.push();
    }

    // 煙の柱
    for (let i = this.count(10, k); i > 0; i -= 1) {
      const a = this.rnd() * TAU;
      const r = Math.sqrt(this.rnd()) * R * 0.34;
      const p = this.particles.begin();
      const tone = this.span(0.06, 0.16);
      p.x = at.x + Math.cos(a) * r; p.y = at.y + this.span(0, R * 0.4); p.z = at.z + Math.sin(a) * r;
      p.vx = Math.cos(a) * this.span(0.3, 1.5) + 0.5; p.vy = this.span(1.1, 3.6) * Math.sqrt(R); p.vz = Math.sin(a) * this.span(0.3, 1.5);
      p.delay = this.span(0.02, 0.22); p.life = this.span(1.5, 3.4);
      p.size0 = R * 0.16; p.size1 = R * this.span(0.3, 0.78);
      p.drag = 1.1; p.r = tone; p.g = tone * 0.95; p.b = tone * 0.9;
      p.alpha = 0.5; p.fadeIn = 0.1; p.heat = this.rnd() < 0.3 ? 0.4 : 0; p.stretch = 0.2;
      p.tile = [FX_TILE.billowA, FX_TILE.billowB, FX_TILE.dustA][Math.floor(this.rnd() * 3)]!;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-0.5, 0.5);
      this.particles.push();
    }

    // 火の粉と破片
    this.sparks(at, UP, this.count(22, k), 9 + R * 2.2, 0.8, 1.5, 0.42, 0.011);
    for (let i = this.count(15, k); i > 0; i -= 1) {
      const d = this.scatter(UP, 1.3);
      const p = this.particles.begin();
      const v = this.span(3.5, 12) * (0.7 + R * 0.12);
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = Math.abs(d.y) * v + 2; p.vz = d.z * v;
      p.life = this.span(0.8, 1.6); p.size0 = p.size1 = this.span(0.02, 0.085);
      p.drag = 0.5; p.gravity = 12; p.floor = floor;
      const tone = this.span(0.05, 0.2);
      p.r = tone; p.g = tone * 0.92; p.b = tone * 0.85;
      p.tile = this.rnd() < 0.5 ? FX_TILE.chipA : FX_TILE.chipB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-16, 16); p.stretch = 0.8;
      this.particles.push();
    }

    if (ground) {
      // 床を走る土ぼこり
      for (let i = this.count(13, k); i > 0; i -= 1) {
        const a = this.rnd() * TAU;
        const p = this.particles.begin();
        const v = R * this.span(1.8, 5.4);
        p.x = ground.x + Math.cos(a) * R * 0.2; p.y = ground.y + R * 0.07; p.z = ground.z + Math.sin(a) * R * 0.2;
        p.vx = Math.cos(a) * v; p.vy = this.span(0.3, 1.1); p.vz = Math.sin(a) * v;
        p.life = this.span(0.7, 1.6); p.size0 = R * 0.1; p.size1 = R * this.span(0.22, 0.5);
        p.drag = 4.2; p.r = 0.36; p.g = 0.32; p.b = 0.27; p.alpha = 0.36; p.fadeIn = 0.04;
        p.tile = this.rnd() < 0.5 ? FX_TILE.dustA : FX_TILE.dustB;
        p.rotation = this.rnd() * TAU; p.spin = this.span(-0.6, 0.6); p.floor = ground.y;
        this.particles.push();
      }
      this.decals.add(ground, groundNormal, this.rnd() < 0.5 ? DECAL_TILE.scorchA : DECAL_TILE.scorchB, R * this.span(0.62, 0.8), 30, 0.95, this.rnd() * TAU);
    }
    if (!this.calm) this.lightSlots?.flash(at.x, at.y + R * 0.4, at.z, 0xff9a4a, 24 + R * 15, R * 7, 0.42);
  }

  /** 大型爆弾が吹き上げる土の柱。爆発に重ねて使う */
  earthBurst(ground: THREE.Vector3, height: number): void {
    for (let i = this.count(12); i > 0; i -= 1) {
      const a = this.rnd() * TAU;
      const lean = this.rnd() ** 1.5 * 0.34;
      const p = this.particles.begin();
      const v = height * this.span(1.1, 2.5);
      p.x = ground.x; p.y = ground.y + 0.2; p.z = ground.z;
      p.vx = Math.cos(a) * v * lean; p.vy = v; p.vz = Math.sin(a) * v * lean;
      p.life = this.span(1.3, 2.3); p.size0 = height * 0.07; p.size1 = height * this.span(0.24, 0.42);
      p.drag = 1.7; p.gravity = 7; p.floor = ground.y;
      const tone = this.span(0.06, 0.13);
      p.r = tone; p.g = tone * 0.84; p.b = tone * 0.68;
      p.alpha = 0.85; p.stretch = 0.5; p.tile = this.rnd() < 0.5 ? FX_TILE.billowA : FX_TILE.billowB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-0.5, 0.5);
      this.particles.push();
    }
  }

  private puffOfDust(at: THREE.Vector3, radius: number): void {
    const s = Math.max(0.35, radius);
    for (let i = this.count(5); i > 0; i -= 1) this.dustPuff(at, UP, LOOK.concrete.dust, 1.3, 1.8, s * 1.5, 0.9, 0.42, 0.2, 3.4);
  }

  /** 閃光弾。白い光と、細かい火花と、薄い白煙 */
  flashbang(at: THREE.Vector3): void {
    this.glow(at, this.calm ? 1.2 : 3.4, 0.14, this.calm ? 0.35 : 0.9, 0.92, 0.96, 1);
    this.glow(at, 1.3, 0.09, 0.9, 1, 1, 1, FX_TILE.starB);
    this.sparks(at, UP, this.count(22), 10, 0.4, 1.7, 0.22, 0.008);
    for (let i = this.count(7); i > 0; i -= 1) this.dustPuff(at, UP, [0.78, 0.8, 0.84], 1.6, 2.2, 1.5, 1.7, 0.4, -0.2, 3);
    if (!this.calm) this.lightSlots?.flash(at.x, at.y, at.z, 0xe8f0ff, 60, 18, 0.22);
  }

  /** 煙幕。durationS の間その場に残る */
  smokeScreen(at: THREE.Vector3, radius: number, durationS: number): void {
    const n = Math.max(14, this.count(20));
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * TAU * 2.4 + this.rnd() * 0.7;
      const d = Math.sqrt((i + 0.5) / n) * radius * 0.72;
      const p = this.particles.begin();
      const lift = this.rnd() * radius * 0.5;
      const drag = 1.6;
      p.x = at.x; p.y = at.y + 0.2; p.z = at.z;
      p.vx = Math.cos(a) * d * drag; p.vy = lift * drag; p.vz = Math.sin(a) * d * drag;
      p.life = durationS * this.span(0.94, 1.06); p.size0 = radius * 0.4; p.size1 = radius * this.span(0.52, 0.66);
      p.drag = drag; const k = this.span(0.5, 0.64);
      p.r = k; p.g = k * 1.01; p.b = k * 1.04; p.alpha = 0.92;
      p.fadeIn = 0.03; p.stretch = 0.84;
      p.tile = this.rnd() < 0.5 ? FX_TILE.billowA : FX_TILE.billowB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-0.07, 0.07);
      p.floor = at.y - radius * 0.22;
      this.particles.push();
    }
  }

  /** 燃えている床から、炎を1つと、時々煙を出す */
  flame(x: number, y: number, z: number, size: number): void {
    // 先の尖った炎の舌。濃い橙の太いものと、芯の明るい細いものを重ねる
    for (let i = 0; i < 2; i += 1) {
      const p = this.particles.begin();
      const long = size * (i === 0 ? this.span(2.2, 4.2) : this.span(1.3, 2.4));
      p.x = x + this.span(-0.12, 0.12); p.y = y + long * 0.34; p.z = z + this.span(-0.12, 0.12);
      p.vx = this.span(-0.35, 0.35); p.vy = this.span(0.9, 1.9); p.vz = this.span(-0.35, 0.35);
      p.life = this.span(0.3, 0.62); p.size0 = size * (i === 0 ? 0.85 : 0.45); p.size1 = size * 0.3;
      p.r = 1; p.g = i === 0 ? this.span(0.26, 0.38) : 0.6; p.b = i === 0 ? 0.05 : 0.2;
      p.alpha = i === 0 ? 0.5 : 0.55; p.fadeIn = 0.2;
      p.tile = FX_TILE.tongue; p.additive = 1; p.shape = FX_SHAPE.streak; p.stretch = long;
      this.particles.push();
    }
    if (this.rnd() < 0.16) {
      this.spot.set(x, y + 0.7, z);
      this.dustPuff(this.spot, UP, [0.1, 0.095, 0.09], 0.3, 1.1, 1.1, 1.8, 0.34, -0.3, 0.8);
    }
    if (this.rnd() < 0.3) {
      this.spot.set(x, y + 0.2, z);
      this.sparks(this.spot, UP, 1, 2.4, 0.9, 0.5, 0.05, 0.007);
    }
  }

  /** 箱や柵が壊れた時の大きめの破片 */
  debris(at: THREE.Vector3, r: number, g: number, b: number, w: number, h: number, d: number, floor: number): void {
    for (let i = this.count(12); i > 0; i -= 1) {
      const p = this.particles.begin();
      p.x = at.x + this.span(-0.4, 0.4) * w; p.y = at.y + this.span(-0.4, 0.4) * h; p.z = at.z + this.span(-0.4, 0.4) * d;
      p.vx = this.span(-4, 4); p.vy = this.span(1.2, 5.5); p.vz = this.span(-4, 4);
      p.life = this.span(0.8, 1.4); p.size0 = p.size1 = Math.cbrt(w * h * d) * this.span(0.05, 0.16);
      p.drag = 0.6; p.gravity = 13; p.floor = floor;
      const k = this.span(0.55, 1.1);
      p.r = r * k; p.g = g * k; p.b = b * k; p.stretch = 0.8;
      p.tile = this.rnd() < 0.4 ? FX_TILE.splinter : this.rnd() < 0.5 ? FX_TILE.chipA : FX_TILE.chipB;
      p.rotation = this.rnd() * TAU; p.spin = this.span(-12, 12);
      this.particles.push();
    }
    this.puffOfDust(at, Math.max(w, h, d) * 0.6);
  }

  /** 靴や体が床をこすった土ぼこり。dir へ流れる */
  scuff(at: THREE.Vector3, dir: THREE.Vector3, amount: number, surface: FxSurface): void {
    for (let i = this.count(2, amount); i > 0; i -= 1) this.dustPuff(at, dir, LOOK[surface].dust, 0.6, 1.3, 0.34 + amount * 0.14, 0.75, 0.3, -0.05, 3);
    if (surface === 'metal' && amount > 0.5) this.sparks(at, dir, this.count(3), 5, 0.18, 0.6, 0.12);
  }

  /** 着地。強いほど輪が大きい */
  landing(at: THREE.Vector3, strength: number, surface: FxSurface): void {
    for (let i = this.count(5 + strength * 6); i > 0; i -= 1) {
      const a = this.rnd() * TAU;
      this.spot.set(Math.cos(a), 0.08, Math.sin(a));
      this.dustPuff(at, this.spot, LOOK[surface].dust, 0.15, 1.6 + strength * 2.4, 0.4 + strength * 0.35, 0.8, 0.26 + strength * 0.12, -0.05, 3.6);
    }
  }

  /** 扇の風。左右 half(ラジアン)へ開いて走る空気の筋と、床を這う土ぼこり */
  gust(at: THREE.Vector3, dir: THREE.Vector3, floorY: number, reach: number, half: number, strength: number): void {
    const flat = Math.hypot(dir.x, dir.z);
    if (flat < 0.001) return;
    const fx = dir.x / flat, fz = dir.z / flat;
    for (let i = this.count(14, strength); i > 0; i -= 1) {
      const yaw = this.span(-half, half), c = Math.cos(yaw), s = Math.sin(yaw);
      const dx = (fx * c - fz * s) * flat, dz = (fz * c + fx * s) * flat;
      const start = this.span(0.5, 1.6), life = this.span(0.2, 0.36);
      const v = (reach * this.span(0.45, 0.85)) / life;
      const p = this.particles.begin();
      p.x = at.x + dx * start; p.y = at.y + dir.y * start + this.span(-0.3, 0.35); p.z = at.z + dz * start;
      p.vx = dx * v; p.vy = dir.y * v; p.vz = dz * v;
      p.life = life; p.size0 = 0.014; p.size1 = this.span(0.03, 0.07); p.drag = 1.6; p.fadeIn = 0.03;
      p.r = 0.74; p.g = 0.86; p.b = 0.84; p.alpha = 0.26;
      p.tile = FX_TILE.streak; p.shape = FX_SHAPE.streak; p.stretch = this.span(1.1, 2.6);
      this.particles.push();
    }
    if (at.y - floorY > 2.4) return;
    this.ground = floorY;
    for (let i = this.count(8, strength); i > 0; i -= 1) {
      const yaw = this.span(-half, half), c = Math.cos(yaw), s = Math.sin(yaw);
      this.ray.set(fx * c - fz * s, 0.05, fz * c + fx * s);
      this.spot.set(at.x, floorY + 0.14, at.z).addScaledVector(this.ray, this.span(2.8, 2.8 + reach * 0.5));
      this.dustPuff(this.spot, this.ray, this.earth(LOOK.concrete.dust, 1), 0.12, reach * 0.8, this.span(0.9, 1.8), 0.7, 0.1, -0.04, 2.6);
    }
    this.ground = NO_FLOOR;
  }

  /** 満月の矢。まっすぐ走る太い光と、しばらく残る月明かりの筋 */
  moonArrow(from: THREE.Vector3, to: THREE.Vector3): void {
    this.tracer(from, to, 0.8, 0.88, 1, 0.07, 14, 1);
    const d = this.spot.copy(to).sub(from);
    const distance = Math.min(90, d.length());
    d.normalize();
    for (let s = 0.8; s < distance; s += 1.3 + s * 0.07) {
      const p = this.particles.begin();
      p.x = from.x + d.x * s; p.y = from.y + d.y * s; p.z = from.z + d.z * s;
      p.vx = d.x * 0.6; p.vy = d.y * 0.6 + this.span(-0.05, 0.12); p.vz = d.z * 0.6;
      p.life = this.span(0.45, 0.95); p.size0 = 0.045; p.size1 = 0.006;
      p.r = 0.5; p.g = 0.64; p.b = 1; p.alpha = 0.55; p.additive = 1;
      p.tile = FX_TILE.streak; p.shape = FX_SHAPE.streak; p.stretch = 2 + s * 0.09;
      this.particles.push();
    }
    const shine = this.calm ? 0.45 : 1;
    this.zoom = this.zoomAt(to);
    this.glow(to, 1.1 * this.zoom, 0.22, 0.7 * shine, 0.66, 0.78, 1);
    this.glow(to, 0.7 * this.zoom, 0.13, 0.8 * shine, 0.86, 0.92, 1, FX_TILE.starA);
    for (let i = 0; i < 2; i += 1) {
      const p = this.particles.begin();
      p.x = to.x; p.y = to.y; p.z = to.z;
      p.life = 0.34 + i * 0.2; p.size0 = 0.1; p.size1 = (0.45 + i * 0.4) * this.zoom;
      p.r = 0.6; p.g = 0.74; p.b = 1; p.alpha = 0.4 - i * 0.16; p.additive = 1; p.tile = FX_TILE.ring;
      this.particles.push();
    }
    this.zoom = 1;
    if (!this.calm) this.lightSlots?.flash(to.x, to.y, to.z, 0xa8c4ff, 30, 12, 0.3);
  }

  /** 色つきの火花の束(機械の撃破など) */
  burst(at: THREE.Vector3, color: THREE.Color, n: number): void {
    for (let i = this.count(n); i > 0; i -= 1) {
      const d = this.scatter(UP, 1.8);
      const p = this.particles.begin();
      const v = this.span(2, 6.5);
      p.x = at.x; p.y = at.y; p.z = at.z;
      p.vx = d.x * v; p.vy = d.y * v + 1.4; p.vz = d.z * v;
      p.life = this.span(0.3, 0.7); p.size0 = 0.014; p.size1 = 0.004;
      p.drag = 1.8; p.gravity = 9; p.r = color.r; p.g = color.g; p.b = color.b; p.alpha = 0.9;
      p.tile = FX_TILE.streak; p.additive = 1; p.shape = FX_SHAPE.streak; p.stretch = 0.16;
      this.particles.push();
    }
    this.glow(at, 0.5, 0.12, 0.4, color.r, color.g, color.b);
  }

  /** 斬撃の傷 */
  slashMark(point: THREE.Vector3, normal: THREE.Vector3, turn: number): void {
    this.decals.add(point, normal, DECAL_TILE.slash, 0.42, 20, 0.9, turn);
  }

  setLight(ambient: THREE.Color, sunDir: THREE.Vector3, sun: THREE.Color, sky: THREE.Color): void {
    this.particles.setLight(ambient);
    this.shells.setLight(sunDir, sun, sky);
  }

  update(dt: number): void {
    this.bursts = Math.max(0, this.bursts - dt * 12);
    this.particles.update(dt);
    this.decals.update(dt);
    this.shells.update(dt);
    this.lightSlots?.updateFlashes(dt);
  }

  sync(camera: THREE.PerspectiveCamera, heightPx: number, fog: THREE.Scene['fog']): void {
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.particles.sync(camera, heightPx, fog);
  }

  clear(): void {
    this.particles.clear();
    this.decals.clear();
    this.shells.clear();
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.particles.mesh, this.decals.mesh, this.shells.mesh);
    this.particles.dispose();
    this.decals.dispose();
    this.shells.dispose();
  }
}
