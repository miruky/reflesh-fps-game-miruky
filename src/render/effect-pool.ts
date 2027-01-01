import * as THREE from 'three';

// 同じ種類を取っておく上限。超えた分はその場で捨てる(最大級の演出を2回重ねても収まる数)
const KEEP_MAX = 512;

type Poolable = THREE.Material | THREE.BufferGeometry;

/**
 * 寿命の短い演出の材質と形を取っておいて使い回す。
 * 捨てて作り直すと、初めて描くたびにシェーダー情報の組み直しとGPUバッファの確保が走る。
 * three は UUID を Math.random(試合と共有)で作るので、使い回す時も作った時と同じだけ乱数を進める。
 */
export class EffectPool {
  private readonly owned = new Map<Poolable, { key: string; idle: boolean }>();
  private readonly idle = new Map<string, Poolable[]>();
  private readonly shapes = new Map<string, THREE.BufferGeometry>();
  private readonly sharedShapes = new Set<Poolable>();

  meshMaterial(params: THREE.MeshBasicMaterialParameters): THREE.MeshBasicMaterial {
    return this.material('mesh', params, () => new THREE.MeshBasicMaterial(params));
  }

  lineMaterial(params: THREE.LineBasicMaterialParameters): THREE.LineBasicMaterial {
    return this.material('line', params, () => new THREE.LineBasicMaterial(params));
  }

  dashedMaterial(params: THREE.LineDashedMaterialParameters): THREE.LineDashedMaterial {
    return this.material('dashed', params, () => new THREE.LineDashedMaterial(params));
  }

  /** 呼び出し側が setFromPoints でちょうど count 個の点を入れる線の形 */
  lineGeometry(count: number): THREE.BufferGeometry {
    const key = `points${count}`;
    const geometry = this.take(key) as THREE.BufferGeometry | undefined;
    if (!geometry) return this.adopt(key, new THREE.BufferGeometry());
    geometry.uuid = THREE.MathUtils.generateUUID();
    // 前の点から求めた範囲を残すと、画面内かの判定を誤る
    geometry.boundingSphere = null;
    geometry.boundingBox = null;
    return geometry;
  }

  ring(inner: number, outer: number, segments: number, arc = Math.PI * 2): THREE.BufferGeometry {
    return this.shape(`ring:${inner}:${outer}:${segments}:${arc}`, () => new THREE.RingGeometry(inner, outer, segments, 1, 0, arc));
  }

  box(width: number, height: number, depth: number): THREE.BufferGeometry {
    return this.shape(`box:${width}:${height}:${depth}`, () => new THREE.BoxGeometry(width, height, depth));
  }

  /** 引き取ったら true。false の物は呼び出し側で dispose する */
  release(item: Poolable): boolean {
    if (this.sharedShapes.has(item)) return true;
    const state = this.owned.get(item);
    if (!state) return false;
    if (state.idle) return true;
    let list = this.idle.get(state.key);
    if (!list) this.idle.set(state.key, (list = []));
    if (list.length >= KEEP_MAX) {
      this.owned.delete(item);
      return false;
    }
    state.idle = true;
    list.push(item);
    return true;
  }

  dispose(): void {
    for (const item of this.owned.keys()) item.dispose();
    for (const shape of this.sharedShapes) shape.dispose();
    this.owned.clear();
    this.idle.clear();
    this.shapes.clear();
    this.sharedShapes.clear();
  }

  private material<T extends THREE.Material>(kind: string, params: THREE.MeshBasicMaterialParameters, make: () => T): T {
    // 面の向きと透過はシェーダーの組み合わせを変えるので、混ぜない
    const key = `${kind}:${params.side ?? THREE.FrontSide}:${params.forceSinglePass === true}:${params.transparent === true}`;
    const material = this.take(key) as T | undefined;
    if (!material) return this.adopt(key, make());
    material.uuid = THREE.MathUtils.generateUUID();
    // 指定の無い項目は、作りたての値に戻す
    material.setValues({
      color: 0xffffff,
      opacity: 1,
      blending: THREE.NormalBlending,
      depthWrite: true,
      ...params,
    } as THREE.MaterialParameters);
    return material;
  }

  private take(key: string): Poolable | undefined {
    const item = this.idle.get(key)?.pop();
    if (item) this.owned.get(item)!.idle = false;
    return item;
  }

  private adopt<T extends Poolable>(key: string, item: T): T {
    this.owned.set(item, { key, idle: false });
    return item;
  }

  private shape(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
    const found = this.shapes.get(key);
    if (found) {
      THREE.MathUtils.generateUUID(); // 作らなくても、作った時と同じだけ乱数を進める
      return found;
    }
    const shape = make();
    this.shapes.set(key, shape);
    this.sharedShapes.add(shape);
    return shape;
  }
}
