import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { BODY, HEAD, LIMB } from './ballistics';
import type { Bot } from './bot';
import type { ColliderTag, TrainingTarget } from './match-contracts';
import { ENEMY_TEAM, PLAYER_TEAM, TrainingStats } from './modes';
import {
  banjinStormYaw,
  blastReaches,
  pierceTargets,
  projectilePart,
  recordTrainingShot,
  sweepProjectile,
  type ShotCast,
} from './shot-rules';

beforeAll(async () => {
  await RAPIER.init();
});

// 目の高さ y=1 で -Z へ撃つ射撃場。敵は胴(半径0.4のカプセル)と頭の球を持つ
function range() {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const tags = new Map<number, ColliderTag>();
  const add = (desc: RAPIER.ColliderDesc, tag: ColliderTag): RAPIER.Collider => {
    const c = world.createCollider(desc);
    tags.set(c.handle, tag);
    return c;
  };
  const bot = (z: number, team = ENEMY_TEAM, alive = true): Bot => {
    const b = { team, alive, extraColliders: [] } as unknown as Bot & {
      bodyCollider: RAPIER.Collider;
      headCollider: RAPIER.Collider;
    };
    const part = (desc: RAPIER.ColliderDesc, p: typeof BODY | typeof HEAD) =>
      add(desc, { kind: 'bot', bot: b, part: p });
    Object.assign(b, {
      bodyCollider: part(RAPIER.ColliderDesc.capsule(0.5, 0.4).setTranslation(0, 1, z), BODY),
      headCollider: part(RAPIER.ColliderDesc.ball(0.22).setTranslation(0, 1.9, z), HEAD),
    });
    return b;
  };
  const wall = (z: number, thickness: number, kind: 'world' | 'boundary' = 'world') =>
    add(RAPIER.ColliderDesc.cuboid(3, 3, thickness / 2).setTranslation(0, 1, z), { kind });
  const cast: ShotCast = (origin, dir, maxToi, predicate) => {
    world.step(); // 直前に足したコライダーもレイの対象にする
    return world.castRay(
      new RAPIER.Ray(origin, dir), maxToi, true, undefined, undefined, undefined, undefined, predicate,
    );
  };
  return { cast, tagOf: (h: number) => tags.get(h), add, bot, wall };
}

const at = (z: number, y = 1): THREE.Vector3 => new THREE.Vector3(0, y, z);
const FORWARD = new THREE.Vector3(0, 0, -1);

describe('sweepProjectile(弾体が通った区間の判定)', () => {
  it('撃った直後の区間にいる1m先の敵に当たる', () => {
    const r = range();
    const enemy = r.bot(-1);
    const hit = sweepProjectile(r.cast, r.tagOf, at(0), at(-1.7), true);
    expect(hit?.tag?.kind === 'bot' && hit.tag.bot).toBe(enemy);
    expect(hit?.point.z).toBeCloseTo(-0.6, 2);
    expect(hit?.burst.z).toBeCloseTo(-0.5, 2);
  });

  it('目の前0.6mの薄い壁で止まり、奥の敵には届かない', () => {
    const r = range();
    r.wall(-0.75, 0.3);
    r.bot(-8);
    const hit = sweepProjectile(r.cast, r.tagOf, at(0), at(-1.7), true);
    expect(hit?.tag?.kind).toBe('world');
    expect(hit?.point.z).toBeCloseTo(-0.6, 2);
  });

  it('味方と倒れた敵は素通りする', () => {
    const r = range();
    r.bot(-2, PLAYER_TEAM);
    r.bot(-4, ENEMY_TEAM, false);
    const enemy = r.bot(-6);
    const hit = sweepProjectile(r.cast, r.tagOf, at(0), at(-10), true);
    expect(hit?.tag?.kind === 'bot' && hit.tag.bot).toBe(enemy);
  });

  it('境界の壁は passBoundary なら素通り、そうでなければ当たる', () => {
    const r = range();
    r.wall(-2, 0.3, 'boundary');
    expect(sweepProjectile(r.cast, r.tagOf, at(0), at(-5), true)).toBeNull();
    expect(sweepProjectile(r.cast, r.tagOf, at(0), at(-5), false)?.tag?.kind).toBe('boundary');
  });

  it('密着して当たっても、起爆位置は撃った点より後ろへ回らない', () => {
    const r = range();
    r.bot(0);
    const hit = sweepProjectile(r.cast, r.tagOf, at(0), at(-1), true);
    expect(hit?.burst.distanceTo(at(0))).toBeCloseTo(0, 6);
  });
});

describe('blastReaches(爆風の遮蔽)', () => {
  it('爆心が敵の体の中でも、壁の裏へは届かない', () => {
    const r = range();
    r.bot(-2);
    r.wall(-4, 1);
    expect(blastReaches(r.cast, r.tagOf, at(-2), at(-6))).toBe(false);
  });

  it('手前に別の敵が立っていても、その奥の壁を見落とさない', () => {
    const r = range();
    r.bot(-2);
    r.wall(-4, 1);
    expect(blastReaches(r.cast, r.tagOf, at(0), at(-6))).toBe(false);
  });

  it('壁が無ければ体を越えて届く', () => {
    const r = range();
    r.bot(-2);
    expect(blastReaches(r.cast, r.tagOf, at(0), at(-6))).toBe(true);
  });
});

describe('pierceTargets(貫通ビーム)', () => {
  const zs = (r: ReturnType<typeof range>, stopAtWorld: boolean) =>
    pierceTargets(r.cast, r.tagOf, at(0), FORWARD, 60, stopAtWorld).map((h) => Math.round(h.point.z));

  it('一列の3人に1回ずつ当たる', () => {
    const r = range();
    r.bot(-8);
    r.bot(-12);
    r.bot(-16);
    expect(zs(r, false)).toEqual([-8, -12, -16]);
  });

  it('厚さ1mの壁の向こうへ抜け、stopAtWorld では壁で止まる', () => {
    const r = range();
    r.wall(-4, 1);
    r.bot(-8);
    expect(zs(r, false)).toEqual([-8]);
    expect(zs(r, true)).toEqual([]);
  });

  it('訓練場の的は胴と頭で1回だけ数え、後ろの的へ抜ける', () => {
    const r = range();
    for (const z of [-5, -10]) {
      const target = { isDown: false } as TrainingTarget;
      const part = (y: number, p: 'body' | 'head') =>
        r.add(RAPIER.ColliderDesc.cuboid(0.25, 0.4, 0.025).setTranslation(0, y, z), {
          kind: 'trainingTarget', target, part: p,
        });
      target.bodyCollider = part(0.8, 'body');
      target.headCollider = part(1.4, 'head');
    }
    expect(zs(r, false)).toEqual([-5, -10]);
  });
});

describe('projectilePart(矢の当たった部位)', () => {
  it('頭のコライダーに当たれば頭', () => {
    expect(projectilePart(HEAD, 'humanoid', 0.9)).toBe(HEAD);
  });

  it('人型は胴の下側を脚にする。戦車は胴のまま', () => {
    expect(projectilePart(BODY, 'humanoid', -0.5)).toBe(LIMB);
    expect(projectilePart(BODY, 'humanoid', 0.3)).toBe(BODY);
    expect(projectilePart(BODY, 'tank', -0.5)).toBe(BODY);
  });
});

describe('banjinStormYaw(千刃嵐の刃の角度)', () => {
  const yaws = Array.from({ length: 16 }, (_, i) => banjinStormYaw(i, 16));

  it('中央の2枚は正面へ飛ぶ', () => {
    expect(yaws.filter((a) => a === 0).length).toBe(2);
  });

  it('扇の幅は±45度のまま左右対称', () => {
    expect(Math.min(...yaws)).toBeCloseTo(-Math.PI / 4, 9);
    expect(Math.max(...yaws)).toBeCloseTo(Math.PI / 4, 9);
    expect(yaws.reduce((s, a) => s + a, 0)).toBeCloseTo(0, 9);
  });
});

describe('recordTrainingShot(訓練場の命中集計)', () => {
  it('1射で3枚の的に当てても命中とHSは1回で、100%を超えない', () => {
    const stats = new TrainingStats();
    stats.shotsFired = 1;
    recordTrainingShot(stats, [{ headshot: true }, { headshot: true }, { headshot: false }]);
    expect(stats.accuracy()).toBe(1);
    expect(stats.hsRate()).toBe(1);
    expect(stats.consecutiveHits).toBe(1);
  });

  it('外した射は連続命中を切る', () => {
    const stats = new TrainingStats();
    recordTrainingShot(stats, [{ headshot: false }]);
    recordTrainingShot(stats, []);
    expect(stats.consecutiveHits).toBe(0);
    expect(stats.shotsHit).toBe(1);
  });
});
