import * as THREE from 'three';
import type { WeaponDef } from '../../game/weapons';
import { POSE_SIZE } from './hand-model';
import { KEY_SIZE, HandActor, packKey, sampleTrack, type TrackKey } from './hand-rig';
import { CYLINDER_SWING, holdKunai, resolveWeaponHands, THROW_AT, throwGrip, type WeaponHands } from './hand-grips';
import {
  buildCycleTimeline, buildNockTimeline, buildReloadTimeline, type Carry, type ReloadCue, type ReloadTimeline,
} from './hand-reload';
import { buildReadyTimeline, type ReadyPlan } from './hand-ready';
import { HandProps } from './hand-props';
import { BOW_DRAW } from '../exotic-layout';
import { projectileGeometry, projectileMaterial } from '../fx/projectiles';
import type { GrenadeKind } from '../../game/grenades';

/** 武器1挺分の手の段取り。銃の組み立て時に一度だけ解いて使い回す。 */
export interface HandPlan {
  readonly hands: WeaponHands;
  readonly tactical: ReloadTimeline | null;
  readonly empty: ReloadTimeline | null;
  readonly cycle: ReturnType<typeof buildCycleTimeline>;
  /** 弓だけ: 放してから次の矢をつがえるまで */
  readonly nock: ReloadTimeline | null;
  /** 出撃して最初の1回だけの構え */
  readonly ready: ReadyPlan;
  /** 手を持たせる親。片手で振る武器だけ、柄と左手のノードに分かれる。 */
  readonly rightParent: THREE.Object3D;
  readonly leftParent: THREE.Object3D;
}

export function planHands(def: WeaponDef, gun: THREE.Object3D, shape: string): HandPlan {
  const hands = resolveWeaponHands(def, gun, shape);
  const pistol = shape === 'pistol' || shape === 'machine-pistol';
  return {
    hands,
    tactical: buildReloadTimeline(hands, false, pistol),
    empty: buildReloadTimeline(hands, true, pistol),
    cycle: gun.getObjectByName('vm:bolt') ? buildCycleTimeline(hands) : null,
    nock: buildNockTimeline(hands),
    ready: buildReadyTimeline(hands, pistol),
    ...handParents(gun),
  };
}

/** 片手で振る武器は、左右の手を別々の親へ持たせる。 */
export const handParents = (gun: THREE.Object3D): Pick<HandPlan, 'rightParent' | 'leftParent'> => ({
  rightParent: gun.getObjectByName('vm:fistGrip') ?? gun.getObjectByName('vm:swing') ?? gun,
  leftParent: gun.getObjectByName('vm:fistLHand') ?? gun.getObjectByName('vm:guard') ?? gun,
});
/** クナイを振る時、肘が手について動く割合 */
const KUNAI_ELBOW_FOLLOW = 0.6;
const LOOSE_PARENTS = new Set(['vm:fistGrip', 'vm:fistLHand', 'vm:swing', 'vm:guard']);

export interface HandFrame {
  readonly reloadRatio: number | null;
  readonly reloadEmpty: boolean;
  /** 引き金を引いた直後に1、すぐ0へ戻る。 */
  readonly trigger: number;
  /** 弓の引き絞り(0..1)。 */
  readonly bowDraw: number;
  /** 投げようとしている物。無ければ null */
  readonly throwing?: GrenadeKind | null;
}

/** 投げ物の手を前へ振り切るまでの秒 */
const THROW_S = 0.11;
let heldKey: number[] | null = null;

const RELEASE_S = 0.16; // リロードを中断した時、手と弾倉を元へ戻す時間
const MAG_SIZE = 7;

/** 左右の手と、手が持つ物を毎フレーム動かす。表示側は結果の銃の傾きだけを受け取る。 */
export class FirstPersonHands {
  readonly left = new HandActor(-1);
  readonly right = new HandActor(1);
  /** 銃全体の傾き: x,y,z,rx,ry,rz */
  readonly gunOffset = [0, 0, 0, 0, 0, 0];
  /** 手が動かしている可動部の量。null の間は表示側の発砲アニメに任せる。 */
  charge: number | null = null;
  forend = 0;
  cylinder = 0;

  private plan: HandPlan | null = null;
  private magazine: THREE.Object3D | undefined;
  private arrows: THREE.Object3D[] = [];
  private readonly props = new HandProps();
  private readonly restLeft = new Array<number>(KEY_SIZE).fill(0);
  private readonly restRight = new Array<number>(KEY_SIZE).fill(0);
  private sword = false;
  private readonly one = [0];
  private cycleT = -1;
  private cycleDuration = 1;
  private pumpT = -1;
  private nockT = -1;
  /** 作り置きの弓の矢。手に持つ間だけ、同じ形をこちらで見せる */
  private arrow: THREE.Mesh | null = null;
  private release = 0;
  private wasReloading = false;
  /** 左手を銃から離して、投げ物を構えている割合 */
  private held = 0;
  private throwS = 0;
  private bomb: THREE.Mesh | null = null;
  /** 最初の構えの経過(秒)。-1 なら出していない */
  private readyS = -1;
  private readonly fromLeft = new Array<number>(KEY_SIZE).fill(0);
  private readonly fromRight = new Array<number>(KEY_SIZE).fill(0);
  private readonly fromGun = [0, 0, 0, 0, 0, 0];
  private readonly fromMagazine = new Array<number>(MAG_SIZE).fill(0);
  private kunai: THREE.Object3D | undefined;
  private readonly _hand = new THREE.Matrix4();
  private readonly _contact = new THREE.Matrix4();
  private readonly _place = new THREE.Matrix4();
  private readonly _p = new THREE.Vector3();
  private readonly _q = new THREE.Quaternion();
  private readonly _s = new THREE.Vector3(1, 1, 1);
  private readonly _elbow = new THREE.Vector3();
  private readonly _m = new THREE.Matrix4();

  equip(plan: HandPlan, gun: THREE.Object3D): void {
    this.settle();
    this.plan = plan;
    this.magazine = gun.getObjectByName('vm:magazine');
    this.arrows = [];
    gun.traverse((n) => { if (n.name.startsWith('vm:arrow')) this.arrows.push(n); });
    const own = gun.userData.exotic ? this.arrows[0]?.children[0] : undefined;
    this.arrow = own instanceof THREE.Mesh ? new THREE.Mesh(own.geometry, own.material) : null;
    plan.rightParent.add(this.right.mesh);
    plan.leftParent.add(this.left.mesh);
    packKey(plan.hands.left, this.restLeft);
    this.sword = false;
    this.kunai = plan.hands.sword ? gun.getObjectByName('vm:kunai') : undefined;
    if (this.kunai) holdKunai(this.kunai, false);
    packKey(plan.hands.right, this.restRight);
    this.apply(0);
  }

  /** クナイが長い刀に替わっている間は、順手に持ち直す */
  holdSword(on: boolean): void {
    if (this.sword === on || !this.plan) return;
    this.sword = on;
    if (this.kunai) holdKunai(this.kunai, on);
    packKey((on && this.plan.hands.sword) || this.plan.hands.right, this.restRight);
  }

  /** 途中の動きをすべて捨てて静止状態へ戻す。武器の切替で前の銃に残さないために使う。 */
  private settle(): void {
    this.props.hideAll();
    if (this.magazine) {
      this.magazine.position.set(0, 0, 0);
      this.magazine.quaternion.identity();
    }
    for (const a of this.arrows) a.visible = true;
    this.cycleT = -1;
    this.pumpT = -1;
    this.nockT = -1;
    this.arrow?.removeFromParent();
    this.release = 0;
    this.wasReloading = false;
    this.readyS = -1;
    this.charge = null;
    this.forend = 0;
    this.cylinder = 0;
    this.gunOffset.fill(0);
  }

  /** リロード音を鳴らす時点。手が弾倉を抜く・挿す・槓桿を戻す瞬間に合わせる。 */
  reloadCues(empty: boolean): readonly ReloadCue[] | undefined {
    return (empty ? this.plan?.empty : this.plan?.tactical)?.cues;
  }

  /** 最初の構えを始める。音を合わせる時点を返す */
  ready(): ReadyPlan | null {
    if (!this.plan) return null;
    this.readyS = 0;
    return this.plan.ready;
  }

  get readying(): boolean {
    return this.readyS >= 0;
  }

  /** 途中でやめて、今の形から短く元の握りへ戻す */
  cancelReady(): void {
    if (this.readyS < 0) return;
    this.readyS = -1;
    this.letGo();
  }

  // 今の形を覚えて、短い時間で次の形へ寄せ始める
  private letGo(): void {
    this.wasReloading = false;
    this.release = 1;
    copyInto(this.left.key, this.fromLeft);
    copyInto(this.right.key, this.fromRight);
    copyInto(this.gunOffset, this.fromGun);
    this.storeMagazine();
  }

  /** 発砲後の手動操作(ボルト・ポンプ)を始める。intervalS は次弾までの間隔。 */
  fire(intervalS: number): void {
    this.cancelReady();
    if (!this.plan || this.wasReloading) return;
    if (this.plan.cycle) {
      this.cycleT = 0;
      this.cycleDuration = Math.min(1, intervalS * 0.86);
    }
    if (this.plan.nock) {
      this.nockT = 0;
      this.cycleDuration = Math.min(1.15, intervalS * 0.94);
    }
    if (this.plan.hands.leftOnForend) {
      this.pumpT = 0;
      this.cycleDuration = Math.min(0.62, intervalS * 0.8);
    }
  }

  update(dt: number, frame: HandFrame): void {
    const plan = this.plan;
    if (!plan) return;
    if (this.readyS >= 0) {
      this.readyS += dt;
      if (frame.reloadRatio !== null) this.cancelReady();
      else if (this.readyS >= plan.ready.seconds) this.readyS = -1;
    }
    const readying = this.readyS >= 0;
    const timeline = readying ? plan.ready : frame.reloadEmpty ? plan.empty : plan.tactical;
    const t = readying ? this.readyS / plan.ready.seconds : frame.reloadRatio;
    const { left, right } = this;
    this.charge = null;
    this.forend = 0;
    this.cylinder = 0;
    this.props.hideAll();
    this.arrow?.removeFromParent();
    if (t !== null && timeline) {
      this.cycleT = -1;
      this.pumpT = -1;
      this.nockT = -1;
      this.wasReloading = true;
      sampleTrack(timeline.left, t, left.key);
      if (timeline.right) sampleTrack(timeline.right, t, right.key);
      else copyInto(this.restRight, right.key);
      sampleTrack(timeline.gun, t, this.gunOffset);
      for (const part of timeline.parts) {
        const value = sampleTrack(part.keys, t, this.one)[0]!;
        if (part.part === 'charge') this.charge = value;
        else this[part.part] = value;
      }
      this.carry(timeline.carries, t);
    } else {
      if (this.wasReloading) this.letGo();
      copyInto(this.restLeft, left.key);
      copyInto(this.restRight, right.key);
      this.gunOffset.fill(0);
      for (const a of this.arrows) a.visible = true;
      this.manual(dt, frame.bowDraw);
    }
    if (this.release > 0) {
      this.release = Math.max(0, this.release - dt / RELEASE_S);
      const k = this.release * this.release * (3 - 2 * this.release);
      mixInto(left.key, this.fromLeft, k);
      mixInto(right.key, this.fromRight, k);
      for (let i = 0; i < 6; i += 1) this.gunOffset[i] = this.gunOffset[i]! + (this.fromGun[i]! - this.gunOffset[i]!) * k;
      if (t === null) this.restoreMagazine(k);
    }
    if (frame.bowDraw > 0 && plan.hands.style === 'bow') {
      right.key[2]! += frame.bowDraw * BOW_DRAW;
      right.key[7 + POSE_SIZE + 2]! += frame.bowDraw * 0.12;
    }
    left.key[2]! += this.forend;
    this.holdBomb(dt, frame.reloadRatio === null ? (frame.throwing ?? null) : null);
    this.apply(plan.hands.trigger ? frame.trigger : 0);
  }

  /** 投げた。左手を前へ振り切ってから銃へ戻す */
  toss(): void {
    this.throwS = THROW_S;
    if (this.bomb) this.bomb.visible = false;
  }

  /** 投げ物が手を離れる所(世界の座標) */
  throwPoint(out: THREE.Vector3): THREE.Vector3 {
    const { mesh } = this.left;
    mesh.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(mesh.matrixWorld);
  }

  private holdBomb(dt: number, kind: GrenadeKind | null): void {
    this.throwS = Math.max(0, this.throwS - dt);
    // 銃に左手を添えない武器では、手の置き場が銃の座標に無い
    const able = this.plan!.hands.trigger && !LOOSE_PARENTS.has(this.plan!.leftParent.name);
    const want = able && (kind || this.throwS > 0) ? 1 : 0;
    this.held += (want - this.held) * (1 - Math.exp(-dt * (this.throwS > 0 ? 34 : 17)));
    if (want === 0 && this.held < 0.004) this.held = 0;
    if (this.held === 0) {
      if (this.bomb) this.bomb.visible = false;
      return;
    }
    heldKey ??= packKey(throwGrip());
    const { key } = this.left;
    mixInto(key, heldKey, this.held);
    if (this.throwS > 0) {
      const k = Math.sin((1 - this.throwS / THROW_S) * Math.PI * 0.5);
      key[1]! += 0.08 * k;
      key[2]! -= 0.24 * k;
    }
    if (!kind) return;
    const bomb = (this.bomb ??= new THREE.Mesh(projectileGeometry(kind), projectileMaterial()));
    bomb.geometry = projectileGeometry(kind);
    bomb.frustumCulled = false;
    bomb.visible = this.held > 0.25;
    this.plan!.leftParent.add(bomb);
    // 今の手 × (握った時の手)の逆 × 握った物の位置
    this._hand.compose(this._p.set(key[0]!, key[1]!, key[2]!), this._q.set(key[3]!, key[4]!, key[5]!, key[6]!).normalize(), this._s);
    this._contact.compose(this._p.set(heldKey[0]!, heldKey[1]!, heldKey[2]!), this._q.set(heldKey[3]!, heldKey[4]!, heldKey[5]!, heldKey[6]!).normalize(), this._s).invert();
    this._hand.multiply(this._contact).multiply(this._place.makeTranslation(THROW_AT)).decompose(bomb.position, bomb.quaternion, this._p);
    bomb.scale.setScalar(0.68);
  }

  /** 検査用: 左手だけを微調整して撮る。 */
  nudgeLeft(d: readonly [number, number, number, number, number, number]): void {
    const { mesh } = this.left;
    mesh.position.x += d[0];
    mesh.position.y += d[1];
    mesh.position.z += d[2];
    mesh.rotation.set(mesh.rotation.x + d[3], mesh.rotation.y + d[4], mesh.rotation.z + d[5]);
  }

  private apply(trigger: number): void {
    const plan = this.plan!;
    this.fixElbow(this.left.key, this.restLeft, plan.leftParent, 0);
    this.fixElbow(this.right.key, this.restRight, plan.rightParent, plan.hands.sword && !this.sword ? KUNAI_ELBOW_FOLLOW : 0);
    this.left.apply();
    this.right.apply(trigger);
  }

  // 片手で振る武器では手の親ノードが振られるので、肘は銃の座標へ固定したまま親の座標へ直す。
  // follow は手と一緒に動かす割合。0だと振り切った時に手首だけが折れる
  private fixElbow(key: number[], rest: readonly number[], parent: THREE.Object3D, follow: number): void {
    if (!LOOSE_PARENTS.has(parent.name)) return;
    const o = 7 + POSE_SIZE;
    parent.updateMatrix();
    this._elbow.set(rest[o]!, rest[o + 1]!, rest[o + 2]!).applyMatrix4(this._m.copy(parent.matrix).invert());
    key[o] = THREE.MathUtils.lerp(this._elbow.x, rest[o]!, follow);
    key[o + 1] = THREE.MathUtils.lerp(this._elbow.y, rest[o + 1]!, follow);
    key[o + 2] = THREE.MathUtils.lerp(this._elbow.z, rest[o + 2]!, follow);
  }

  private manual(dt: number, draw: number): void {
    const plan = this.plan!;
    if (this.nockT >= 0 && plan.nock) {
      // 早く引き始めた時は、つがえ終えた所まで飛ばす
      this.nockT += dt / this.cycleDuration * (draw > 0 ? 4 : 1);
      if (this.nockT >= 1) this.nockT = -1;
      else {
        sampleTrack(plan.nock.right!, this.nockT, this.right.key);
        sampleTrack(plan.nock.gun, this.nockT, this.gunOffset);
        this.carry(plan.nock.carries, this.nockT);
      }
    }
    if (this.cycleT >= 0 && plan.cycle) {
      this.cycleT += dt / this.cycleDuration;
      if (this.cycleT >= 1) this.cycleT = -1;
      else {
        sampleTrack(plan.cycle.right, this.cycleT, this.right.key);
        this.charge = sampleTrack(plan.cycle.part, this.cycleT, this.one)[0]!;
        const sway = Math.sin(Math.min(1, this.cycleT * 1.1) * Math.PI);
        this.gunOffset[5] = 0.09 * sway;
        this.gunOffset[3] = 0.03 * sway;
      }
    }
    if (this.pumpT >= 0) {
      this.pumpT += dt / this.cycleDuration;
      if (this.pumpT >= 1) this.pumpT = -1;
      else {
        this.forend = sampleTrack(PUMP, this.pumpT, this.one)[0]!;
        this.gunOffset[3] = this.forend * 0.5;
        this.gunOffset[2] = this.forend * 0.12;
      }
    }
  }

  // 物を手に貼り付ける: 今の手 × (収まる時の手)の逆 × 収まる位置
  private carry(carries: readonly Carry[], t: number): void {
    if (this.magazine) {
      this.magazine.position.set(0, 0, 0);
      this.magazine.quaternion.identity();
    }
    const arrowInHand = carries.some((c) => c.what === 'arrow');
    for (const a of this.arrows) a.visible = !arrowInHand || t >= carries[0]!.to;
    for (const c of carries) {
      if (t < c.from || t > c.to) continue;
      const actor = c.hand === 'left' ? this.left : this.right;
      const k = actor.key;
      this._hand.compose(this._p.set(k[0]!, k[1]!, k[2]!), this._q.set(k[3]!, k[4]!, k[5]!, k[6]!).normalize(), this._s);
      this._contact.compose(c.contact.p, c.contact.q, this._s).invert();
      this._hand.multiply(this._contact);
      const target = c.what === 'magazine' ? this.magazine : c.what === 'arrow' && this.arrow ? this.arrow : this.props.get(c.what);
      if (!target) continue;
      if (c.place) this._hand.multiply(this._place.compose(c.place.p, c.place.q, this._s));
      if (c.what !== 'magazine') this.plan!.leftParent.add(target);
      this._hand.decompose(target.position, target.quaternion, this._p);
    }
  }

  private storeMagazine(): void {
    const m = this.magazine;
    if (!m) return;
    m.position.toArray(this.fromMagazine, 0);
    m.quaternion.toArray(this.fromMagazine, 3);
  }

  private restoreMagazine(k: number): void {
    const m = this.magazine;
    if (!m) return;
    const f = this.fromMagazine;
    m.position.set(f[0]! * k, f[1]! * k, f[2]! * k);
    m.quaternion.identity().slerp(this._q.set(f[3]!, f[4]!, f[5]!, f[6]!), k);
  }

  dispose(): void {
    this.bomb?.removeFromParent();
    this.bomb = null;
    this.settle();
    this.left.dispose();
    this.right.dispose();
    this.props.dispose();
    this.plan = null;
    this.magazine = undefined;
    this.arrows = [];
    this.arrow = null;
  }
}

export { CYLINDER_SWING };
const PUMP: readonly TrackKey[] = [[0, 0], [0.22, 0], [0.5, 0.058], [0.58, 0.058], [0.9, 0]].map(([t, value]) => ({ t: t!, values: [value!] }));

const copyInto = (from: readonly number[], out: number[]): void => { for (let i = 0; i < from.length; i += 1) out[i] = from[i]!; };
function mixInto(out: number[], from: readonly number[], k: number): void {
  const dot = out[3]! * from[3]! + out[4]! * from[4]! + out[5]! * from[5]! + out[6]! * from[6]!;
  for (let i = 0; i < out.length; i += 1) {
    const f = dot < 0 && i >= 3 && i < 7 ? -from[i]! : from[i]!;
    out[i] = out[i]! + (f - out[i]!) * k;
  }
}
