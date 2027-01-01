import * as THREE from 'three';

// 動くキャラの行列計算を、描画結果が変わらない範囲で省く仕組み。
// three.js は隠れた節も毎コマ全部たどって行列を作り直すので、群描画に任せた体や
// 使っていないLODの骨が、更新時間の大半を占めていた。

const updateSubtree = THREE.Object3D.prototype.updateMatrixWorld;

/**
 * 隠れている間は、この節より下の行列を計算しない。
 * 次に見えた時は必ず全部を計算し直すので、描画に使う値は変わらない。
 */
export function skipMatricesWhileHidden(root: THREE.Object3D): void {
  let stale = false;
  root.updateMatrixWorld = function updateIfVisible(force?: boolean): void {
    if (!this.visible) {
      stale = true;
      return;
    }
    const full = force === true || stale;
    stale = false;
    updateSubtree.call(this, full);
  };
}

/**
 * 骨の行列を、実際に描かれる時(Skeleton.update)まで計算しない。
 * three.js は視錐台と影の判定を通ったメッシュにだけ Skeleton.update を呼ぶので、
 * 画面外で影も落とさない体の骨は計算されない。姿勢も置き場所も前回と同じなら、
 * 骨テクスチャの転送も省く。
 */
export class DeferredBones {
  private readonly parentWorld = new THREE.Matrix4();
  private posed = true;
  private version = 0;

  constructor(private readonly armature: THREE.Object3D, skeletons: Iterable<THREE.Skeleton>) {
    armature.updateMatrixWorld = () => undefined;
    for (const skeleton of skeletons) {
      let drawn = -1;
      skeleton.update = () => {
        this.flush();
        if (drawn === this.version) return;
        drawn = this.version;
        THREE.Skeleton.prototype.update.call(skeleton);
      };
    }
  }

  /** 骨の位置や向きを書き換えたら呼ぶ。 */
  markPosed(): void {
    this.posed = true;
  }

  /** 骨の行列が古ければ計算し直す。 */
  flush(): void {
    const parent = this.armature.parent;
    if (!this.posed && (!parent || this.parentWorld.equals(parent.matrixWorld))) return;
    this.posed = false;
    if (parent) this.parentWorld.copy(parent.matrixWorld);
    this.version += 1;
    updateSubtree.call(this.armature, true);
  }
}
