// 表彰の場面。試合の中にある兵士の模型をそのまま並べ、試合のカメラをゆっくり回す。
// 新しい材質や形は作らないので、初めて映す時も止まらない。
import * as THREE from 'three';
import { createBotMotion } from '../../game/bot-motion';
import { type EnemyAssetPipeline, type SoldierTarget } from '../enemy-asset-pipeline';
import { type SoldierVariant } from '../soldier-model';
import { widenFov } from './final-angle';
import type { Stand } from './stand-search';
import { ARC } from './stand-search';
import { BEFORE, STANCES, type StanceName } from './stances';

export type Tone = 'win' | 'lose' | 'draw';

export interface PodiumFighter {
  readonly team: number;
  readonly kind: string;
  readonly variant: SoldierVariant;
  /** 体格の倍率 */
  readonly scale: number;
  readonly won: boolean;
  readonly kills: number;
}

/** 他の兵士と重ならない番号 */
const PODIUM_UID = -11;
const SETTLE_STEPS = 12;
/** 1位、2位、3位が決めの姿へ移り始める時刻(秒) */
const MOVE_AT = [0.3, 0.55, 0.7] as const;
/** 巨躯やボスはこの倍率まで大きく立つ。それ以上は画からはみ出す */
const TALLEST = 1.22;

interface Spot { readonly right: number; readonly ahead: number; readonly turn: number }
/** 1位は手前の中央、2位は1位の右手、3位は左手 */
const SPOTS: readonly Spot[] = [
  { right: 0, ahead: 0.4, turn: 0 },
  { right: 1.16, ahead: -0.16, turn: 0.22 },
  { right: -1.16, ahead: -0.16, turn: -0.22 },
];

/** 勝ち負けごとのカメラ。距離、高さ、見る高さ、回る角度は始まりから終わりへ */
const SHOTS: Readonly<Record<Tone, { dist: [number, number]; height: [number, number]; look: [number, number]; arc: [number, number]; fov: number }>> = {
  win: { dist: [4.3, 5.3], height: [0.7, 1.12], look: [1.12, 0.9], arc: [-0.34, 0.2], fov: 41 },
  lose: { dist: [4.9, 6.0], height: [1.7, 2.1], look: [0.84, 0.72], arc: [0.2, 0.06], fov: 37 },
  draw: { dist: [5.3, 5.5], height: [1.35, 1.35], look: [0.84, 0.84], arc: [-0.14, 0.14], fov: 38 },
};

export function stanceFor(place: number, tone: Tone, won: boolean, kills = 0): StanceName {
  if (tone === 'draw') return place === 1 ? 'port' : 'rest';
  if (!won) return place === 1 ? 'low' : 'bowed';
  if (tone === 'lose') return place === 1 ? 'port' : 'rest';
  return place === 1 ? (kills % 2 === 1 ? 'cheer' : 'raise') : place === 2 ? 'shoulder' : 'port';
}

const ease = (t: number): number => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 2.2);
const mix = ([a, b]: [number, number], t: number): number => a + (b - a) * t;

export class VictoryScene {
  private readonly targets: SoldierTarget[] = [];
  private readonly feet: THREE.Vector3[] = [];
  private readonly moves: { uid: number; at: number; to: StanceName }[] = [];
  private time = 0;

  constructor(
    private readonly pipeline: EnemyAssetPipeline,
    private readonly camera: THREE.PerspectiveCamera,
    readonly stand: Stand,
    fighters: readonly PodiumFighter[],
    private readonly tone: Tone,
    readonly seconds: number,
    private readonly still: boolean,
  ) {
    const s = Math.sin(stand.yaw), c = Math.cos(stand.yaw);
    fighters.forEach((fighter, i) => {
      const spot = SPOTS[i]!;
      const group = new THREE.Group();
      group.position.set(stand.x + c * spot.right - s * spot.ahead, stand.y, stand.z - s * spot.right - c * spot.ahead);
      // 両脇は少し内へ向く
      group.rotation.y = stand.yaw + spot.turn;
      const target: SoldierTarget = {
        uid: PODIUM_UID - i,
        team: fighter.team,
        kind: fighter.kind,
        tier: 'normal',
        group,
        motion: createBotMotion(),
        aimDir: new THREE.Vector3(),
        enemyVisualFloorOffsetY: 0,
        enemyVisualScale: Math.min(TALLEST, fighter.scale),
        variant: fighter.variant,
        setExternalEnemyVisual: () => undefined,
        getEnemyVisualState: (out) => {
          out.alive = true;
          out.visible = true;
          out.aiState = 'patrol';
          out.killcamReplay = false;
          out.killcamDeath01 = 0;
        },
      };
      this.targets.push(target);
      this.feet.push(group.position.clone());
      pipeline.register(target);
      const to = stanceFor(i + 1, tone, fighter.won, fighter.kills);
      pipeline.setStance(target.uid, STANCES[still ? to : BEFORE[to]]);
      if (!still) this.moves.push({ uid: target.uid, at: MOVE_AT[i]!, to });
    });
    this.place();
    // 立ち姿へ移り切ってから見せる
    for (let i = 0; i < SETTLE_STEPS; i += 1) pipeline.update(0.1);
  }

  get count(): number {
    return this.targets.length;
  }

  /** i 番目の足元 */
  footOf(i: number): THREE.Vector3 {
    return this.feet[i]!;
  }

  /** 終わったら true */
  update(dt: number): boolean {
    this.time += dt;
    while (this.moves[0] && this.time >= this.moves[0].at) {
      const { uid, to } = this.moves.shift()!;
      this.pipeline.setStance(uid, STANCES[to]);
    }
    this.place();
    this.pipeline.update(dt);
    return this.time >= this.seconds;
  }

  private place(): void {
    const { camera, stand } = this;
    const shot = SHOTS[this.tone];
    const t = this.still ? 1 : ease(this.time / this.seconds);
    const solo = this.targets.length === 1 ? 0.8 : 1;
    const dist = Math.min(ARC.radius, mix(shot.dist, t) * solo);
    const yaw = stand.yaw + (this.still ? 0.1 : mix(shot.arc, t));
    camera.rotation.order = 'YXZ';
    camera.position.set(stand.x - Math.sin(yaw) * dist, stand.y + mix(shot.height, t), stand.z - Math.cos(yaw) * dist);
    camera.up.set(0, 1, 0);
    camera.lookAt(stand.x, stand.y + mix(shot.look, t), stand.z);
    camera.fov = widenFov(shot.fov, camera.aspect, 1.5); // 3人が入るように
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  dispose(): void {
    for (const target of this.targets) this.pipeline.unregister(target);
    this.targets.length = 0;
  }
}
