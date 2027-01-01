// 弾体・爆風・貫通ビームの当たり判定と、射撃の数え方。
// 物理世界とタグ表は呼び出し側から受け取り、ここは状態を持たない。

import type RAPIER from '@dimforge/rapier3d-compat';
import type * as THREE from 'three';
import { partFromHitHeight, type HitPart } from './ballistics';
import { HIP_OFFSET_Y, type Bot, type BotKind } from './bot';
import { hitToi, type ColliderTag, type RayHitLike, type TrainingTarget } from './match-contracts';
import { PLAYER_TEAM, type TrainingStats } from './modes';

export type ShotCast = (
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxToi: number,
  predicate: (collider: RAPIER.Collider) => boolean,
) => RayHitLike | null;

export type TagOf = (handle: number) => ColliderTag | undefined;

// 爆発する弾は面の少し手前で起爆させる。面の上ちょうどだと、遮蔽判定が当たった壁自身で塞がる
const BURST_STANDOFF_M = 0.1;
const PIERCE_MAX_HITS = 64;

export interface SweepHit {
  tag: ColliderTag | undefined;
  point: THREE.Vector3;
  burst: THREE.Vector3;
}

// 弾体がこの刻みで進んだ from→to を丸ごと調べる。味方と倒れた敵は素通り
export function sweepProjectile(
  cast: ShotCast,
  tagOf: TagOf,
  from: THREE.Vector3,
  to: THREE.Vector3,
  passBoundary: boolean,
): SweepHit | null {
  const dir = to.clone().sub(from);
  const dist = dir.length();
  if (dist < 1e-6) return null;
  dir.divideScalar(dist);
  const hit = cast(from, dir, dist, (c) => {
    const tag = tagOf(c.handle);
    if (tag?.kind === 'boundary') return !passBoundary;
    if (tag?.kind === 'bot') return tag.bot.alive && tag.bot.team !== PLAYER_TEAM;
    return true;
  });
  if (!hit) return null;
  const toi = hitToi(hit);
  return {
    tag: tagOf(hit.collider.handle),
    point: from.clone().addScaledVector(dir, toi),
    burst: from.clone().addScaledVector(dir, Math.max(0, toi - BURST_STANDOFF_M)),
  };
}

// 爆心から target まで地形に遮られていないか。体は数えない
// (爆心を含む体に当たって打ち切ると、その奥の壁を見落とす)
export function blastReaches(
  cast: ShotCast,
  tagOf: TagOf,
  from: THREE.Vector3,
  target: THREE.Vector3,
): boolean {
  const dir = target.clone().sub(from);
  const dist = dir.length();
  if (dist < 0.01) return true;
  dir.divideScalar(dist);
  return !cast(from, dir, Math.max(0, dist - 0.15), (c) => tagOf(c.handle)?.kind === 'world');
}

export type PierceHit =
  | { kind: 'bot'; bot: Bot; point: THREE.Vector3 }
  | { kind: 'trainingTarget'; target: TrainingTarget; point: THREE.Vector3 };

// 貫通ビームが当たる相手を手前から順に返す。当たった物は除外して進む
// (体や壁の中からレイを撃ち直すと、同じ物に当たり続けて先へ進めない)
export function pierceTargets(
  cast: ShotCast,
  tagOf: TagOf,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  range: number,
  stopAtWorld: boolean,
): PierceHit[] {
  const out: PierceHit[] = [];
  const passed = new Set<number>();
  const from = origin.clone();
  let remaining = range;
  for (let i = 0; i < PIERCE_MAX_HITS && remaining > 0; i += 1) {
    const hit = cast(
      from,
      dir,
      remaining,
      (c) => !passed.has(c.handle) && tagOf(c.handle)?.kind !== 'boundary',
    );
    if (!hit) break;
    const toi = hitToi(hit);
    from.addScaledVector(dir, toi);
    remaining -= toi;
    passed.add(hit.collider.handle);
    const tag = tagOf(hit.collider.handle);
    if (tag?.kind === 'world' && stopAtWorld) break;
    if (tag?.kind === 'bot') {
      for (const c of [tag.bot.bodyCollider, tag.bot.headCollider, ...tag.bot.extraColliders]) {
        passed.add(c.handle);
      }
      if (tag.bot.alive && tag.bot.team !== PLAYER_TEAM) {
        out.push({ kind: 'bot', bot: tag.bot, point: from.clone() });
      }
    } else if (tag?.kind === 'trainingTarget') {
      passed.add(tag.target.bodyCollider.handle);
      passed.add(tag.target.headCollider.handle);
      if (!tag.target.isDown) {
        out.push({ kind: 'trainingTarget', target: tag.target, point: from.clone() });
      }
    }
  }
  return out;
}

// 矢の当たった部位。人型だけ、胴の当たり判定の下側を脚にする(弾丸と同じ規則)
export function projectilePart(part: HitPart, kind: BotKind, relativeY: number): HitPart {
  const humanShaped = kind === 'humanoid' || kind === 'master' || kind === 'giant';
  return part === 'body' && humanShaped ? partFromHitHeight(relativeY, HIP_OFFSET_Y) : part;
}

// 千刃嵐の i 枚目の左右角(±45度に等間隔)。偶数枚だと正面が空くので、中央の2枚は正面へ揃える
export function banjinStormYaw(i: number, count: number): number {
  const span = Math.PI / 2;
  const step = span / (count - 1);
  const angle = i * step - span / 2;
  return Math.abs(angle) <= step / 2 + 1e-9 ? 0 : angle;
}

export type TrainingHits = Map<
  TrainingTarget,
  { damage: number; headshot: boolean; point: THREE.Vector3 }
>;

// 訓練場の1射ぶんを数える。何枚の的に当てても命中とHSは1回(命中率とHS率を100%以下にする)
export function recordTrainingShot(
  stats: TrainingStats,
  hits: readonly { headshot: boolean }[],
): void {
  if (hits.length === 0) {
    stats.addMiss();
    return;
  }
  stats.shotsHit += 1;
  stats.consecutiveHits += 1;
  if (hits.some((h) => h.headshot)) stats.headshots += 1;
}
