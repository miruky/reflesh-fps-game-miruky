import * as THREE from 'three';

// 群(兵士とゾンビ)を描く直前の仕事。固定60Hzの更新では姿勢の値だけを受け取り、
// 行列の計算と転送は、実際に描くカメラに映る体の分だけをここで行う。

/** 群を描くカメラの視錐台。視点が前回と同じなら詰め直しを省ける。 */
export class CrowdView {
  private readonly current = new THREE.Matrix4();
  private readonly drawn = new THREE.Matrix4();
  private readonly frustum = new THREE.Frustum();
  private readonly sphere = new THREE.Sphere();
  private active = false;

  /** 前回から視点が変わったら true。カメラを渡さなければ全員を描く。 */
  update(camera?: THREE.Camera): boolean {
    if (!camera) {
      const changed = this.active;
      this.active = false;
      return changed;
    }
    // 子(手と銃)まではたどらず、カメラ自身だけを最新にする。
    camera.updateWorldMatrix(true, false);
    this.current.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    if (this.active && this.current.equals(this.drawn)) return false;
    this.active = true;
    this.drawn.copy(this.current);
    this.frustum.setFromProjectionMatrix(this.current);
    return true;
  }

  /** 球が画面に少しでも掛かるか。 */
  sees(x: number, y: number, z: number, radius: number): boolean {
    if (!this.active) return true;
    this.sphere.center.set(x, y, z);
    this.sphere.radius = radius;
    return this.frustum.intersectsSphere(this.sphere);
  }
}

/** 先頭から instances 体分だけを転送する。毎回0番から詰めて書き直す属性に使う。 */
export function uploadInstances(attribute: THREE.InstancedBufferAttribute, instances: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, instances * attribute.itemSize);
  attribute.needsUpdate = true;
}
