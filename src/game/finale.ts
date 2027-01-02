// 決着から結果画面までの見た目。勝敗、得点、記録には触れない。
//   閉じる瞬間(世界が遅くなる) → 最後のキルの録画(killcam.ts) → 表彰か、倒れた場所からの引き
import * as THREE from 'three';
import { enemyVariantFor, type EnemyAssetPipeline } from '../render/enemy-asset-pipeline';
import type { PointLightSlots } from '../render/light-slots';
import { ARC, LINE, StandSearch, standSpots, type StandProbe } from '../render/ceremony/stand-search';
import { VictoryScene, type Tone } from '../render/ceremony/victory-scene';
import type { Bot } from './bot';
import { honorsOf, StreakLog, type Fighter, type Honor } from './honors';
import { PLAYER_NAME } from './match-helpers';
import { scoreboardBots } from './match-hud-view';
import type { MatchResult } from './match-types';
import type { GameMode } from './modes';
import { countsAsPerson } from './streak-rules';

/** プレイヤーの兵士に使う装備の番号。録画に映る姿と揃える */
const PLAYER_UID = -1;
/** 1コマで場所探しに使ってよい時間(ミリ秒) */
const SEARCH_MS = 1.2;
const STREAK_EVERY = 6;

export interface FinaleCard extends Honor {
  readonly side: 'mine' | 'foe' | 'ffa';
}
/** 画面に出す物。rise は人を並べず、場所だけを見せる */
export type FinaleShow = { readonly kind: 'podium'; readonly cards: readonly FinaleCard[] } | { readonly kind: 'rise' };

export interface FinaleDeps {
  readonly mode: GameMode;
  readonly teamBased: boolean;
  readonly playerTeam: number;
  readonly half: number;
  readonly night: boolean;
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.Vector3;
  readonly lights: PointLightSlots;
  readonly spawns: readonly THREE.Vector3[];
  /** 拠点の輪の中心と半径 */
  avoid(): (readonly [number, number, number])[];
  landmarks(): readonly (readonly [number, number, number])[];
  bots(): readonly Bot[];
  player(): { readonly kills: number; readonly deaths: number; readonly position: THREE.Vector3 };
  pipeline(): EnemyAssetPipeline | null;
  /** 遅い時間で、ゾンビの群れの動きを進める */
  crowd(dt: number): void;
  clear(from: THREE.Vector3, dir: THREE.Vector3, max: number): number;
  reduceMotion(): boolean;
  /** a から b までの草を抜く。稲や葦の中では足元が隠れる */
  mow(ax: number, az: number, bx: number, bz: number, half: number): void;
  /** 影、遠近、露出を今のカメラに合わせる */
  look(at: THREE.Vector3, dt: number, covered: boolean, focus: number): void;
}

/** その試合の最後に何を見せるか。null なら結果画面へそのまま進む */
export function finaleKind(mode: GameMode, missionWon: boolean | null): 'podium' | 'solo' | 'rise' | null {
  if (mode === 'training') return null;
  if (mode === 'zombie') return 'rise';
  if (missionWon !== null || mode === 'story') return missionWon ? 'solo' : null;
  return mode === 'score' ? 'solo' : 'podium';
}

const _from = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class Finale {
  private readonly streaks = new StreakLog();
  private tick = 0;
  private search: StandSearch | null = null;
  private readonly drift: { bot: Bot; vx: number; vz: number; left: number }[] = [];
  private closing = false;
  private scene: VictoryScene | null = null;
  private rise: Rise | null = null;
  private key: THREE.PointLight | null = null;

  constructor(private readonly deps: FinaleDeps) {}

  /** 試合の更新のたびに呼ぶ。連続撃破を全員分数える */
  watch(): void {
    this.tick += 1;
    if (this.tick % STREAK_EVERY !== 0) return;
    this.count();
  }

  private count(): void {
    const me = this.deps.player();
    this.streaks.observe(PLAYER_UID, me.kills, me.deaths);
    for (const bot of this.deps.bots()) this.streaks.observe(bot.uid, bot.kills, bot.deaths);
  }

  /** 決着してから録画までの間、遅い時間で世界を動かす。体は走っていた勢いで流れ、撃たれた者は倒れ切る */
  close(dt: number): void {
    if (!this.closing) {
      this.closing = true;
      this.count();
      this.gatherDrift();
    }
    for (const it of this.drift) {
      const step = Math.min(it.left, Math.hypot(it.vx, it.vz) * dt);
      if (step <= 0) continue;
      const speed = Math.hypot(it.vx, it.vz);
      it.bot.group.position.x += (it.vx / speed) * step;
      it.bot.group.position.z += (it.vz / speed) * step;
      it.left -= step;
    }
    this.deps.pipeline()?.update(dt);
    this.deps.crowd(dt);
    this.seek();
  }

  private gatherDrift(): void {
    const eye = this.deps.camera.position;
    for (const bot of this.deps.bots()) {
      const { velX, velZ } = bot.motion;
      const speed = Math.hypot(velX, velZ);
      if (!bot.alive || speed < 0.5 || bot.group.position.distanceTo(eye) > 70) continue;
      _from.copy(bot.group.position);
      _dir.set(velX / speed, 0, velZ / speed);
      this.drift.push({ bot, vx: velX, vz: velZ, left: Math.max(0, this.deps.clear(_from, _dir, 3) - 0.5) });
    }
  }

  /** 表彰の場所を少しずつ探す。録画を見せている間も呼ぶ */
  seek(): void {
    if (this.deps.mode === 'zombie' || this.deps.mode === 'training') return;
    this.search ??= this.newSearch();
    if (!this.search.done) this.search.step(SEARCH_MS);
  }

  private newSearch(): StandSearch {
    const { sun, half, spawns } = this.deps;
    const here = this.deps.player().position;
    const probe: StandProbe = (x, y, z, dx, dy, dz, max) => this.deps.clear(_from.set(x, y, z), _dir.set(dx, dy, dz), max);
    return new StandSearch({
      spots: standSpots(half, [[here.x, here.y, here.z], ...spawns.map((p) => [p.x, p.y, p.z] as const)]),
      landmarks: this.deps.landmarks(),
      sun: [sun.x, sun.y, sun.z],
      half,
      avoid: this.deps.avoid(),
      probe,
    });
  }

  /** 最後の場面を始める。見せる物が無ければ null */
  start(result: MatchResult, kind: 'podium' | 'solo' | 'rise'): FinaleShow | null {
    if (kind === 'rise') {
      this.rise = new Rise(this.deps, this.deps.player().position);
      return { kind: 'rise' };
    }
    const pipeline = this.deps.pipeline();
    if (!pipeline?.isReady) return null;
    const cards = this.cards(result, kind);
    if (cards.length === 0) return null;
    // 途中で飛ばされて探し終えていなくても、見つかっている中で一番良い所を使う
    if (!this.search?.best) this.search?.step(8);
    const stand = this.search?.best;
    if (!stand) return null;
    const tone = toneOf(result, kind);
    for (const bot of this.deps.bots()) bot.group.visible = false;
    pipeline.beginReplay();
    this.scene = new VictoryScene(
      pipeline,
      this.deps.camera,
      stand,
      cards.map((c) => {
        const team = this.teamOf(c);
        const bot = this.deps.bots().find((b) => b.uid === c.uid);
        return { team, kind: bot?.kind ?? 'humanoid', scale: bot?.enemyVisualScale ?? 1, variant: pipeline.variantOf(c.uid) ?? enemyVariantFor(c.uid, team), won: c.won, kills: c.kills };
      }),
      tone,
      kind === 'solo' ? 2.5 : tone === 'draw' ? 2.8 : 3.2,
      this.deps.reduceMotion(),
    );
    this.lightUp(stand);
    this.deps.mow(stand.x, stand.z, stand.x - Math.sin(stand.yaw) * ARC.radius, stand.z - Math.cos(stand.yaw) * ARC.radius, LINE.half + 0.7);
    this.show(3);
    return { kind: 'podium', cards };
  }

  private teamOf(card: Fighter): number {
    return card.isPlayer ? this.deps.playerTeam : (this.deps.bots().find((b) => b.uid === card.uid)?.team ?? -1);
  }

  private cards(result: MatchResult, kind: 'podium' | 'solo'): FinaleCard[] {
    const { mode, teamBased, playerTeam } = this.deps;
    const me = this.deps.player();
    const fighters: Fighter[] = [
      { uid: PLAYER_UID, name: PLAYER_NAME, kills: me.kills, deaths: me.deaths, streak: this.streaks.best(PLAYER_UID), isPlayer: true, won: result.won },
    ];
    if (kind === 'podium') {
      for (const bot of scoreboardBots(mode, this.deps.bots().filter(countsAsPerson))) {
        // 個人戦の相手は、負けた側として扱わない
        const won = teamBased ? (bot.team === playerTeam) === result.won : true;
        fighters.push({ uid: bot.uid, name: bot.name, kills: bot.kills, deaths: bot.deaths, streak: this.streaks.best(bot.uid), isPlayer: false, won });
      }
    }
    // 護衛や潜入の任務は、1人も倒さずに達成できる
    return (kind === 'solo' ? honorsOf(fighters, 1, 0) : honorsOf(fighters)).map((h) => ({
      ...h,
      ...(kind === 'solo' && { reasons: [] }),
      side: !teamBased ? 'ffa' : this.teamOf(h) === playerTeam ? 'mine' : 'foe',
    }));
  }

  /** 正面が暗い所では、カメラの横から一つだけ照らす。枠を借りるので光源の数は変わらない */
  private lightUp(stand: { x: number; y: number; z: number; yaw: number; covered: boolean; sunny: boolean }): void {
    const light = this.deps.lights.spare;
    if (!light) return;
    const fx = -Math.sin(stand.yaw), fz = -Math.cos(stand.yaw);
    light.position.set(stand.x + fx * 4 - fz * 2.4, stand.y + 3.3, stand.z + fz * 4 + fx * 2.4);
    light.color.setHex(this.deps.night ? 0xffe2c4 : 0xfff3e6);
    light.distance = 15;
    light.intensity = this.deps.night ? 60 : stand.covered ? 44 : stand.sunny ? 14 : 30;
    this.key = light;
  }

  private show(dt: number): void {
    const { scene, rise } = this;
    if (scene) {
      const { stand } = scene;
      _from.set(stand.x, stand.y + 1, stand.z);
      this.deps.look(_from, dt, stand.covered, this.deps.camera.position.distanceTo(_from));
    } else if (rise) this.deps.look(rise.at, dt, false, 0);
  }

  /** 終わったら true */
  advance(dt: number): boolean {
    const done = this.scene?.update(dt) ?? this.rise?.update(dt) ?? true;
    if (this.rise) this.deps.crowd(dt * 0.6);
    this.show(dt);
    return done;
  }

  /** i 番目の人の足元。画面への投影に使う */
  footOf(i: number): THREE.Vector3 | null {
    return this.scene && i < this.scene.count ? this.scene.footOf(i) : null;
  }

  dispose(): void {
    this.scene?.dispose();
    this.scene = null;
    this.rise = null;
    this.drift.length = 0;
    if (this.key) {
      this.key.intensity = 0;
      this.key.color.setHex(0x000000);
      this.key = null;
    }
  }
}

export function toneOf(result: MatchResult, kind: 'podium' | 'solo'): Tone {
  if (result.draw) return 'draw';
  if (kind === 'solo') return result.won ? 'win' : 'draw';
  return result.won ? 'win' : 'lose';
}

/** 倒れた場所から、空へ引いていく。ゾンビの終わりに使う */
class Rise {
  static readonly SECONDS = 2.4;
  readonly at = new THREE.Vector3();
  private readonly back = new THREE.Vector3(0, 0, 1);
  private high = 3.4;
  private far = 2;
  private time = 0;

  constructor(private readonly deps: FinaleDeps, from: THREE.Vector3) {
    this.at.copy(from);
    _from.copy(from).y += 1.2;
    this.high = Math.max(0.6, Math.min(3.4, deps.clear(_from, _dir.set(0, 1, 0), 5) - 0.4));
    let best = -Infinity;
    for (let i = 0; i < 16; i += 1) {
      const a = (i / 16) * Math.PI * 2;
      const x = Math.sin(a), z = Math.cos(a);
      _dir.set(x, this.high / 7, z).normalize();
      const open = (Math.min(9, deps.clear(_from, _dir, 10)) - 0.5) * Math.hypot(_dir.x, _dir.z);
      // 引いた先から見て、倒れた場所の向こうに群れが多い向きを選ぶ
      let crowd = 0;
      for (const bot of deps.bots()) {
        const dx = bot.position.x - from.x, dz = bot.position.z - from.z;
        const d = Math.hypot(dx, dz);
        if (bot.alive && d < 30 && d > 0.5) crowd += Math.max(0, -(dx * x + dz * z) / d - 0.5) / (1 + d * 0.1);
      }
      const score = Math.min(6, open) + Math.min(5, crowd * 1.5);
      if (score > best) {
        best = score;
        this.back.set(x, 0, z);
        this.far = Math.max(1.2, open);
      }
    }
  }

  update(dt: number): boolean {
    this.time += dt;
    const k = this.deps.reduceMotion() ? 1 : 1 - Math.pow(1 - Math.min(1, this.time / Rise.SECONDS), 2);
    const { camera } = this.deps;
    camera.rotation.order = 'YXZ';
    camera.position.copy(this.at).addScaledVector(this.back, this.far * (0.35 + 0.65 * k));
    camera.position.y += 1.2 + this.high * k;
    camera.lookAt(this.at.x - this.back.x * 5, this.at.y + 1.1, this.at.z - this.back.z * 5);
    camera.fov = 50;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return this.time >= Rise.SECONDS;
  }
}
