import * as THREE from 'three';

/** これより近い決着では、弾を追っても一瞬で着くので使わない(m) */
const MIN_DISTANCE_M = 16;
/** 当たった後の再生の速さ。倒れる所は遅く始め、だんだん普通の速さへ */
export const settleSpeed = (sinceHitS: number): number => Math.min(1, 0.22 + sinceHitS * sinceHitS * 0.9);
/** 撃った瞬間を本人の目で見せてから、弾へ移るまで(秒) */
export const BULLET_CAM_DELAY_S = 0.11;

const UP = new THREE.Vector3(0, 1, 0);
const smooth = (t: number): number => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

export interface BulletCamPose {
  readonly position: THREE.Vector3;
  readonly look: THREE.Vector3;
  fov: number;
  roll: number;
}

/** 追い始めてからの割合 u(0..1)に、弾が進んだ割合。銃口を離れる所はゆっくり、途中は速く、着く直前に少し遅く */
export function bulletTravel(u: number, distance: number): number {
  const lead = Math.min(0.3, 1.8 / distance);
  if (u <= 0.3) return lead * (u / 0.3) ** 1.5;
  const k = (Math.min(1, u) - 0.3) / 0.7;
  return lead + (1 - lead) * (k * k * (2.2 - 1.2 * k));
}

/**
 * 決着の弾を追うカメラ。弾のすぐ後ろを飛び、当たった後は相手の斜め前で倒れる所を見せる。
 * 弾の通り道は壁が無いと分かっているので、追う間は壁に埋まらない。
 */
export class BulletCam {
  readonly mesh: THREE.Mesh;
  readonly pose: BulletCamPose = { position: new THREE.Vector3(), look: new THREE.Vector3(), fov: 50, roll: 0 };
  get sinceHitS(): number {
    return this.after;
  }

  /** 弾の今の位置と、進む向き */
  readonly at = new THREE.Vector3();
  readonly dir = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly rest = new THREE.Vector3();
  private readonly leave = new THREE.Vector3();
  private distance = 0;
  private duration = 1;
  private age = 0;
  private after = 0;
  private bodyY = 0;
  private spin = 0;

  constructor() {
    const profile = [[0, 0.022], [0.0032, 0.0165], [0.0052, 0.008], [0.0058, 0], [0.0058, -0.017], [0.0048, -0.0215], [0, -0.0215]];
    const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 14);
    // 先端を -Z へ。lookAt した時に進む向きへ先が向く
    geometry.rotateX(Math.PI / 2);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: 0xa88468, roughness: 0.38, metalness: 0.55, emissive: 0x2a1c12, emissiveIntensity: 0.6 }),
    );
    this.mesh.name = 'hibana:killcam-bullet';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
  }

  static wants(from: THREE.Vector3, to: THREE.Vector3): boolean {
    return from.distanceTo(to) >= MIN_DISTANCE_M;
  }

  /** blocked は、相手の胸から delta だけ離れた所までに壁があるか */
  start(from: THREE.Vector3, to: THREE.Vector3, bodyY: number, blocked: (at: THREE.Vector3, toward: THREE.Vector3, distance: number) => boolean): void {
    this.from.copy(from);
    this.to.copy(to);
    this.dir.copy(to).sub(from);
    this.distance = this.dir.length();
    this.dir.multiplyScalar(1 / this.distance);
    this.side.crossVectors(this.dir, UP).normalize();
    this.duration = Math.min(1.6, 0.95 + this.distance / 130);
    this.age = this.after = this.spin = 0;
    this.bodyY = bodyY;
    // 当たった後に止まる所。左右のうち、壁の無い方を選ぶ
    for (const way of [1, -1, 0]) {
      this.rest.copy(this.dir).setY(0).normalize().multiplyScalar(way === 0 ? -3.2 : -2.5).addScaledVector(this.side, way * 2.3);
      this.rest.y += 0.35;
      const reach = this.rest.length();
      if (way === 0 || !blocked(to, this.leave.copy(this.rest).multiplyScalar(1 / reach), reach + 0.25)) break;
    }
    this.mesh.visible = true;
    this.place(0);
  }

  /** 弾を進める。着いたら true */
  fly(dt: number): boolean {
    this.age += dt;
    const u = Math.min(1, this.age / this.duration);
    this.spin += dt * 34;
    this.place(u);
    if (u < 1) return false;
    this.mesh.visible = false;
    this.leave.copy(this.pose.position);
    return true;
  }

  private place(u: number): void {
    const { pose } = this;
    this.at.copy(this.from).addScaledVector(this.dir, bulletTravel(u, this.distance) * this.distance);
    const gone = smooth(Math.min(1, u * 1.4));
    pose.position.copy(this.at)
      .addScaledVector(this.dir, -mix(0.2, 0.44, gone))
      .addScaledVector(this.side, mix(0.13, 0.06, gone));
    pose.position.y += mix(0.035, 0.05, gone);
    pose.look.copy(this.at).addScaledVector(this.dir, mix(0.1, 6, gone));
    pose.fov = mix(34, 62, gone);
    pose.roll = mix(-0.22, 0, gone);
    this.mesh.position.copy(this.at);
    // 実物大のままだと、少し離れただけで点になる
    this.mesh.scale.setScalar(mix(1, 1.7, gone));
    this.mesh.lookAt(pose.look.x - this.dir.x * 50, pose.look.y - this.dir.y * 50, pose.look.z - this.dir.z * 50);
    this.mesh.rotateZ(this.spin);
    this.mesh.updateMatrixWorld();
  }

  /** 当たった後。相手の斜め前へ回り込む */
  settle(dt: number): void {
    this.after += dt;
    const { pose } = this;
    const k = 1 - Math.exp(-this.after * 3.4);
    pose.position.copy(this.to).setY(this.bodyY).add(this.rest);
    pose.position.lerpVectors(this.leave, pose.position, k);
    pose.look.copy(this.to);
    pose.look.y = mix(this.to.y, this.bodyY, k);
    pose.fov = mix(62, 44, k);
    pose.roll = 0;
  }

  stop(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
