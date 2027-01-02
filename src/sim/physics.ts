import { core, init, io, refreshViews, skip, SKIP_LEN } from './core';

// 試合の当たり判定。Rapier と同じ名前と使い方で、使う分だけを持つ。
// 形は箱・縦のカプセル・球、体は「動かない」と「位置を指定して動かす」の2種類だけ。

export { init };

export interface Vector {
  x: number;
  y: number;
  z: number;
}
export interface Rotation extends Vector {
  w: number;
}

/** 問い合わせで除く物(値は Rapier と同じ) */
export const QueryFilterFlags = {
  EXCLUDE_FIXED: 1,
  EXCLUDE_KINEMATIC: 2,
  ONLY_KINEMATIC: 5,
  ONLY_FIXED: 6,
} as const;
const USE_GROUPS = 1 << 16; // ここから下は lib.rs と world.rs の印と同じ
const HOLD_STEPS = 1 << 17;
const NO_ID = -1;
const PRESS_RATE = 0.2; // 押し返され具合が1コマで変わる割合
const MAX_STEP_BODIES = 600; // IO に一度に並ぶ体の数(1体6個)

export class Cuboid {
  readonly halfExtents: Vector;
  constructor(hx: number, hy: number, hz: number) {
    this.halfExtents = { x: hx, y: hy, z: hz };
  }
}
export class Capsule {
  constructor(
    /** 変えるのは Collider.setHalfHeight だけ */
    public halfHeight: number,
    readonly radius: number,
  ) {}
}
export class Ball {
  constructor(readonly radius: number) {}
}
export type Shape = Cuboid | Capsule | Ball;

interface RawShape {
  round: number;
  hx: number;
  hy: number;
  hz: number;
  r: number;
}
function rawShape(s: Shape): RawShape {
  if (s instanceof Cuboid) return { round: 0, hx: s.halfExtents.x, hy: s.halfExtents.y, hz: s.halfExtents.z, r: 0 };
  return { round: 1, hx: 0, hy: s instanceof Capsule ? s.halfHeight : 0, hz: 0, r: s.radius };
}

export class Ray {
  constructor(
    readonly origin: Vector,
    readonly dir: Vector,
  ) {}
}

export class RigidBodyDesc {
  translation: Vector = { x: 0, y: 0, z: 0 };
  rotation: Rotation = { x: 0, y: 0, z: 0, w: 1 };
  private constructor(readonly moves: boolean) {}
  static fixed(): RigidBodyDesc {
    return new RigidBodyDesc(false);
  }
  static kinematicPositionBased(): RigidBodyDesc {
    return new RigidBodyDesc(true);
  }
  setTranslation(x: number, y: number, z: number): this {
    this.translation = { x, y, z };
    return this;
  }
  setRotation(q: Rotation): this {
    this.rotation = q;
    return this;
  }
}

export class ColliderDesc {
  translation: Vector = { x: 0, y: 0, z: 0 };
  groups = ~0;
  private constructor(readonly shape: Shape) {}
  static cuboid(hx: number, hy: number, hz: number): ColliderDesc {
    return new ColliderDesc(new Cuboid(hx, hy, hz));
  }
  static capsule(halfHeight: number, radius: number): ColliderDesc {
    return new ColliderDesc(new Capsule(halfHeight, radius));
  }
  static ball(radius: number): ColliderDesc {
    return new ColliderDesc(new Ball(radius));
  }
  setTranslation(x: number, y: number, z: number): this {
    this.translation = { x, y, z };
    return this;
  }
  setCollisionGroups(groups: number): this {
    this.groups = groups;
    return this;
  }
}

// 傾きは扱わない(当たり判定を回すのは戦車の向きだけ)
function yawOf(q: Rotation): { cos: number; sin: number } {
  if (Math.abs(q.x) + Math.abs(q.z) > 1e-6) throw new Error('当たり判定は Y 軸まわりにしか回せない');
  return { cos: q.w * q.w - q.y * q.y, sin: 2 * q.w * q.y };
}

export class RigidBody {
  /** @internal */ readonly colliders: Collider[] = [];
  /** @internal */ pending = false;
  /** 群れに押し返されて進めていない度合い(0〜1)。歩く側はこのぶん力を抜く */
  pressed = 0;
  private fromX = 0;
  private fromZ = 0;
  private x: number;
  private y: number;
  private z: number;
  private cos = 1;
  private sin = 0;
  private nx: number;
  private ny: number;
  private nz: number;
  private nextCos = 1;
  private nextSin = 0;

  /** @internal */
  constructor(
    private readonly w: number,
    readonly handle: number,
    readonly moves: boolean,
    at: Vector,
    q: Rotation,
  ) {
    this.x = this.nx = at.x;
    this.y = this.ny = at.y;
    this.z = this.nz = at.z;
    ({ cos: this.cos, sin: this.sin } = yawOf(q));
    this.nextCos = this.cos;
    this.nextSin = this.sin;
  }
  isFixed(): boolean {
    return !this.moves;
  }
  isKinematic(): boolean {
    return this.moves;
  }
  translation(): Vector {
    return { x: this.x, y: this.y, z: this.z };
  }
  /** すぐにその場所へ移す */
  setTranslation(at: Vector, _wakeUp?: boolean): void {
    this.x = this.nx = at.x;
    this.y = this.ny = at.y;
    this.z = this.nz = at.z;
    this.pending = false;
    core.body_set(this.w, this.handle, this.x, this.y, this.z, this.cos, this.sin);
  }
  /** 次の step で移る場所 */
  setNextKinematicTranslation(at: Vector): void {
    this.nx = at.x;
    this.ny = at.y;
    this.nz = at.z;
    this.pending = true;
  }
  setNextKinematicRotation(q: Rotation): void {
    ({ cos: this.nextCos, sin: this.nextSin } = yawOf(q));
    this.pending = true;
  }
  /** @internal 次の場所へ移り、計算側へ渡す値を io の i から並べる */
  advance(i: number): void {
    this.pending = false;
    this.fromX = this.x;
    this.fromZ = this.z;
    this.x = this.nx;
    this.y = this.ny;
    this.z = this.nz;
    this.cos = this.nextCos;
    this.sin = this.nextSin;
    io[i] = this.handle;
    io[i + 1] = this.x;
    io[i + 2] = this.y;
    io[i + 3] = this.z;
    io[i + 4] = this.cos;
    io[i + 5] = this.sin;
  }
  /** @internal 群れの押し分けで、計算側が io の i に置いた場所へ移る */
  settle(i: number): void {
    const goX = this.x - this.fromX;
    const goZ = this.z - this.fromZ;
    const back = (goX * (this.x - io[i]!) + goZ * (this.z - io[i + 2]!)) / (goX * goX + goZ * goZ + 1e-9);
    this.pressed += Math.min(1, Math.max(0, back)) * PRESS_RATE;
    this.x = this.nx = io[i]!;
    this.y = this.ny = io[i + 1]!;
    this.z = this.nz = io[i + 2]!;
  }
  /** @internal 体から見た位置を世界の位置にする */
  place(v: Vector): Vector {
    return {
      x: this.x + v.x * this.cos + v.z * this.sin,
      y: this.y + v.y,
      z: this.z + v.z * this.cos - v.x * this.sin,
    };
  }
}

export class Collider {
  private enabled = true;
  /** @internal */
  constructor(
    private readonly w: number,
    readonly handle: number,
    readonly shape: Shape,
    private readonly body: RigidBody | null,
    private offset: Vector,
    private groups: number,
  ) {}
  parent(): RigidBody | null {
    return this.body;
  }
  translation(): Vector {
    return this.body ? this.body.place(this.offset) : { ...this.offset };
  }
  /** 体から見た位置を変える(体に付いている判定だけ) */
  setTranslationWrtParent(at: Vector): void {
    this.offset = { x: at.x, y: at.y, z: at.z };
    this.reshape();
  }
  /** カプセルの長さを変える(しゃがみ) */
  setHalfHeight(h: number): void {
    if (this.shape instanceof Capsule) this.shape.halfHeight = h;
    this.reshape();
  }
  private reshape(): void {
    const { x, y, z } = this.offset;
    core.col_reshape(this.w, this.handle, rawShape(this.shape).hy, x, y, z);
  }
  isEnabled(): boolean {
    return this.enabled;
  }
  setEnabled(on: boolean): void {
    this.enabled = on;
    core.col_enable(this.w, this.handle, on ? 1 : 0);
  }
  collisionGroups(): number {
    return this.groups;
  }
  setCollisionGroups(groups: number): void {
    this.groups = groups;
    core.col_groups(this.w, this.handle, groups);
  }
}

export interface RayColliderHit {
  readonly collider: Collider;
  readonly timeOfImpact: number;
}
export interface RayColliderIntersection extends RayColliderHit {
  readonly normal: Vector;
}
export interface PointColliderProjection {
  readonly collider: Collider;
  readonly point: Vector;
}
type Predicate = (collider: Collider) => boolean;

/** 壁に沿って滑り、低い段を上がる歩き。1つの体に1つ */
export class KinematicCharacterController {
  private stepH = -1;
  private stepW = 0;
  private snap = -1;
  private hold = 0;
  private mx = 0;
  private my = 0;
  private mz = 0;
  private grounded = false;
  /** @internal */
  constructor(
    private readonly w: number,
    private readonly gap: number,
  ) {}
  enableAutostep(maxHeight: number, minWidth: number, _includeDynamicBodies: boolean): void {
    this.stepH = maxHeight;
    this.stepW = minWidth;
  }
  enableSnapToGround(distance: number): void {
    this.snap = distance;
  }
  /** 段の角から滑り落ちずに上がり切る。ボット用(プレイヤーは元の手触りのまま) */
  holdOnSteps(): void {
    this.hold = HOLD_STEPS;
  }
  computeColliderMovement(collider: Collider, want: Vector, filterFlags = 0, filterGroups?: number): void {
    const flags = this.hold | filterFlags | (filterGroups === undefined ? 0 : USE_GROUPS);
    this.grounded = core.walk_by(
      this.w, collider.handle, want.x, want.y, want.z, this.gap, this.stepH, this.stepW, this.snap, flags, filterGroups ?? 0,
    ) !== 0;
    refreshViews();
    this.mx = io[0]!;
    this.my = io[1]!;
    this.mz = io[2]!;
  }
  computedMovement(): Vector {
    return { x: this.mx, y: this.my, z: this.mz };
  }
  computedGrounded(): boolean {
    return this.grounded;
  }
}

export class World {
  timestep = 1 / 60;
  private readonly w: number;
  private readonly colliders = new Map<number, Collider>();
  private readonly movers: RigidBody[] = [];
  private readonly crowd = new Map<number, RigidBody>();

  constructor(_gravity?: Vector) {
    this.w = core.world_new();
    refreshViews();
  }

  createRigidBody(desc: RigidBodyDesc): RigidBody {
    const { translation: t, moves } = desc;
    const { cos, sin } = yawOf(desc.rotation);
    const body = new RigidBody(this.w, core.body_new(this.w, moves ? 1 : 0, t.x, t.y, t.z, cos, sin), moves, t, desc.rotation);
    refreshViews();
    if (moves) this.movers.push(body);
    return body;
  }

  createCollider(desc: ColliderDesc, parent?: RigidBody): Collider {
    const { translation: t, shape, groups } = desc;
    const s = rawShape(shape);
    const handle = core.col_new(this.w, parent?.handle ?? NO_ID, s.round, s.hx, s.hy, s.hz, s.r, t.x, t.y, t.z, groups);
    refreshViews();
    const collider = new Collider(this.w, handle, shape, parent ?? null, t, groups);
    this.colliders.set(handle, collider);
    parent?.colliders.push(collider);
    return collider;
  }

  removeCollider(collider: Collider, _wakeUp?: boolean): void {
    core.col_remove(this.w, collider.handle);
    this.colliders.delete(collider.handle);
  }

  removeRigidBody(body: RigidBody): void {
    core.body_remove(this.w, body.handle);
    for (const c of body.colliders) this.colliders.delete(c.handle);
    this.crowd.delete(body.handle);
    const i = this.movers.indexOf(body);
    if (i >= 0) this.movers.splice(i, 1);
  }

  createCharacterController(gap: number): KinematicCharacterController {
    return new KinematicCharacterController(this.w, gap);
  }
  removeCharacterController(_controller: KinematicCharacterController): void {}

  /** 位置は問い合わせのたびに最新なので、することが無い(Rapier の世界と入れ替えられるように残す) */
  updateSceneQueries(): void {}

  /** setNext… で予約した移動を、まとめて1回で反映する */
  step(): void {
    core.step_begin(this.w);
    refreshViews(); // これから io へ書く。前の呼び出しで記憶域が伸びていると、書いた値が届かない
    let n = 0;
    for (const body of this.movers) {
      if (!body.pending) continue;
      body.advance(n * 6);
      n += 1;
      if (n === MAX_STEP_BODIES) {
        core.step_bodies(this.w, n);
        n = 0;
      }
    }
    if (n > 0) core.step_bodies(this.w, n);
    if (this.crowd.size < 2) return;
    const pushed = core.crowd_settle(this.w);
    refreshViews();
    for (const body of this.crowd.values()) body.pressed *= 1 - PRESS_RATE;
    for (let i = 0; i < pushed; i += 1) this.crowd.get(io[i * 4]!)!.settle(i * 4 + 1);
  }

  /** 互いに重ならないよう step のたびに押し分け合う群れへ、体を入れる。anchored は押すだけで押されない */
  joinCrowd(collider: Collider, anchored = false): void {
    this.crowd.set(collider.parent()!.handle, collider.parent()!);
    core.crowd_join(this.w, collider.handle, anchored ? 1 : 0);
  }

  castRay(
    ray: Ray, maxToi: number, _solid: boolean, filterFlags?: number, filterGroups?: number,
    excludeCollider?: Collider, excludeBody?: RigidBody, predicate?: Predicate,
  ): RayColliderHit | null {
    const collider = this.firstHit(ray, maxToi, filterFlags, filterGroups, excludeCollider, excludeBody, predicate);
    return collider && { collider, timeOfImpact: io[0]! };
  }

  castRayAndGetNormal(
    ray: Ray, maxToi: number, _solid: boolean, filterFlags?: number, filterGroups?: number,
    excludeCollider?: Collider, excludeBody?: RigidBody, predicate?: Predicate,
  ): RayColliderIntersection | null {
    const collider = this.firstHit(ray, maxToi, filterFlags, filterGroups, excludeCollider, excludeBody, predicate);
    return collider && { collider, timeOfImpact: io[0]!, normal: { x: io[1]!, y: io[2]!, z: io[3]! } };
  }

  /** 遮る物があるかだけを調べる。どれに当たったかが要らない時は castRay より速い */
  rayBlocked(ray: Ray, maxToi: number, filterFlags = 0, filterGroups?: number, excludeBody?: RigidBody): boolean {
    const { origin: o, dir: d } = ray;
    const flags = filterGroups === undefined ? filterFlags : filterFlags | USE_GROUPS;
    return core.ray_any(
      this.w, o.x, o.y, o.z, d.x, d.y, d.z, maxToi, flags, filterGroups ?? 0, NO_ID, excludeBody?.handle ?? NO_ID,
    ) !== 0;
  }

  intersectionWithShape(
    at: Vector, _rotation: Rotation, shape: Shape, filterFlags = 0, filterGroups?: number,
    excludeCollider?: Collider, excludeBody?: RigidBody, predicate?: Predicate,
  ): Collider | null {
    const s = rawShape(shape);
    const flags = filterGroups === undefined ? filterFlags : filterFlags | USE_GROUPS;
    return this.firstAllowed(predicate, (skips) => core.overlap(
      this.w, s.round, s.hx, s.hy, s.hz, s.r, at.x, at.y, at.z, flags, filterGroups ?? 0,
      excludeCollider?.handle ?? NO_ID, excludeBody?.handle ?? NO_ID, skips,
    ));
  }

  projectPoint(
    at: Vector, _solid: boolean, filterFlags = 0, filterGroups?: number,
    excludeCollider?: Collider, excludeBody?: RigidBody, predicate?: Predicate,
  ): PointColliderProjection | null {
    const flags = filterGroups === undefined ? filterFlags : filterFlags | USE_GROUPS;
    const collider = this.firstAllowed(predicate, (skips) => core.nearest(
      this.w, at.x, at.y, at.z, flags, filterGroups ?? 0,
      excludeCollider?.handle ?? NO_ID, excludeBody?.handle ?? NO_ID, skips,
    ));
    return collider && { collider, point: { x: io[0]!, y: io[1]!, z: io[2]! } };
  }

  free(): void {
    core.world_free(this.w);
    this.colliders.clear();
    this.movers.length = 0;
    this.crowd.clear();
  }

  private firstHit(
    ray: Ray, maxToi: number, filterFlags = 0, filterGroups?: number,
    excludeCollider?: Collider, excludeBody?: RigidBody, predicate?: Predicate,
  ): Collider | null {
    const { origin: o, dir: d } = ray;
    const flags = filterGroups === undefined ? filterFlags : filterFlags | USE_GROUPS;
    const groups = filterGroups ?? 0;
    const notCol = excludeCollider?.handle ?? NO_ID;
    const notBody = excludeBody?.handle ?? NO_ID;
    for (let skips = 0; skips <= SKIP_LEN; skips += 1) {
      const id = core.ray(this.w, o.x, o.y, o.z, d.x, d.y, d.z, maxToi, flags, groups, notCol, notBody, skips);
      refreshViews();
      if (id === NO_ID) return null;
      const collider = this.colliders.get(id)!;
      if (!predicate || predicate(collider)) return collider;
      skip[skips] = id;
    }
    return null;
  }

  /** 述語が通す物が出るまで、断られた物を除いて問い直す。wasm から JS の関数を呼び戻さない */
  private firstAllowed(predicate: Predicate | undefined, ask: (skips: number) => number): Collider | null {
    for (let skips = 0; skips <= SKIP_LEN; skips += 1) {
      const id = ask(skips);
      refreshViews();
      if (id === NO_ID) return null;
      const collider = this.colliders.get(id)!;
      if (!predicate || predicate(collider)) return collider;
      skip[skips] = id;
    }
    return null;
  }
}
