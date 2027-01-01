import * as THREE from 'three';

type Caster = THREE.Object3D & {
  readonly isMesh?: boolean;
  readonly isLine?: boolean;
  readonly isPoints?: boolean;
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  morphTargetInfluences?: number[];
};

/**
 * 影を落とす物と太陽が前に描いた時から1つも変わっていなければ、影の地図を描き直しても同じ絵になる。
 * 試合の更新は60Hzで描画はそれより速いので、間のコマでは描いてある地図をそのまま使う。
 * 変わったかどうかは、影の絵を決める値(姿勢、骨、形、材質の設定)を全部比べて判断する。
 */
export class ShadowReuse {
  private shadowMap: THREE.WebGLShadowMap;
  private original: THREE.WebGLShadowMap['render'];
  private active = true;
  /** 前に描いた時の値。並び順は影を落とす物をたどる順番で決まる。 */
  private numbers = new Float64Array(8192);
  private numberCount = 0;
  private readonly refs: unknown[] = [];
  private refCount = 0;
  private same = false;
  private bones: readonly THREE.Bone[] | null = null;
  private readonly casters: THREE.Object3D[] = [];
  /**
   * 影を落とす物だけを並べた仮の根。three にシーン全体をもう一度たどらせない。
   * Object3D を作ると乱数を1回分使ってずらしてしまうので、three が読む項目だけを持たせる。
   */
  private readonly root = {
    visible: true,
    layers: new THREE.Layers(),
    children: this.casters,
  } as unknown as THREE.Scene;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly light: THREE.DirectionalLight,
  ) {
    this.shadowMap = renderer.shadowMap;
    this.original = this.shadowMap.render;
    this.attach();
    // 復帰すると three は shadowMap を作り直し、描いた地図の中身も消える
    renderer.domElement?.addEventListener('webglcontextrestored', this.attach);
  }

  dispose(): void {
    this.active = false;
    this.renderer.domElement?.removeEventListener('webglcontextrestored', this.attach);
    if (this.shadowMap.render === this.render) this.shadowMap.render = this.original;
    this.refs.length = 0;
    this.casters.length = 0;
    this.bones = null;
  }

  private readonly attach = (): void => {
    this.shadowMap = this.renderer.shadowMap;
    if (this.shadowMap.render !== this.render) this.original = this.shadowMap.render;
    this.shadowMap.render = this.render;
    this.forget();
  };

  private forget(): void {
    this.numberCount = -1;
  }

  private readonly render = (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera): void => {
    const { shadowMap, original, light } = this;
    const mine = this.active && lights.length === 1 && lights[0] === light;
    // 手動更新と VSM は、比べる値が足りないので three に任せる。最初の1回も、影の範囲の行列を
    // three が地図と一緒に作るので、それまでは範囲の内か外かを決められない
    if (
      !mine || !light.shadow.map || !shadowMap.enabled || !shadowMap.autoUpdate || shadowMap.needsUpdate
      || !light.shadow.autoUpdate || light.shadow.needsUpdate
      || shadowMap.type === THREE.VSMShadowMap
    ) {
      if (lights.includes(light)) this.forget();
      original.call(shadowMap, lights, scene, camera);
      return;
    }
    if (this.unchanged(scene, camera, shadowMap.type)) return;
    original.call(shadowMap, lights, this.root, camera);
  };

  /** 影の絵を決める値を集めながら、前に描いた時と比べる。 */
  private unchanged(scene: THREE.Scene, camera: THREE.Camera, type: THREE.ShadowMapType): boolean {
    const { light } = this;
    const numberCount = this.numberCount;
    const refCount = this.refCount;
    this.same = true;
    this.numberCount = 0;
    this.refCount = 0;
    this.casters.length = 0;
    this.bones = null;
    this.note(type);
    this.note(camera.layers.mask);
    this.note(light.shadow.mapSize.x);
    this.note(light.shadow.mapSize.y);
    this.noteAll(light.shadow.camera.projectionMatrix.elements);
    this.noteAll(light.matrixWorld.elements);
    this.noteAll(light.target.matrixWorld.elements);
    this.noteRef(light.shadow.map);
    // 影の範囲に入らない物は three も描かないので、動いていても比べない
    light.shadow.updateMatrices(light);
    this.walk(scene, camera.layers, light.shadow.getFrustum(), false);
    this.refs.length = this.refCount;
    return this.same && this.numberCount === numberCount && this.refCount === refCount;
  }

  private walk(object: THREE.Object3D, layers: THREE.Layers, range: THREE.Frustum, listed: boolean): void {
    if (!object.visible) return;
    let inside = listed;
    if (object.castShadow && object.layers.test(layers)) {
      const caster = object as Caster;
      if (
        (caster.isMesh || caster.isLine || caster.isPoints)
        && (!object.frustumCulled || range.intersectsObject(object))
      ) {
        this.noteCaster(caster);
        // 子は three が親からたどるので、並べるのは一番上だけにする
        if (!inside) this.casters.push(object);
        inside = true;
      }
    }
    const children = object.children;
    for (let i = 0; i < children.length; i += 1) this.walk(children[i]!, layers, range, inside);
  }

  private noteCaster(caster: Caster): void {
    const { geometry } = caster;
    this.noteRef(caster);
    this.noteRef(geometry);
    if (caster instanceof THREE.SkinnedMesh) this.noteBones(caster.skeleton);
    this.noteAll(caster.matrixWorld.elements);
    this.note(geometry.drawRange.start);
    this.note(geometry.drawRange.count);
    this.note(geometry.groups.length);
    this.note((geometry.attributes.position as THREE.BufferAttribute | undefined)?.version ?? -1);
    this.note(geometry.index?.version ?? -1);
    if (caster instanceof THREE.InstancedMesh) {
      this.note(caster.count);
      this.note(caster.instanceMatrix.version);
    }
    if (caster.morphTargetInfluences) this.noteAll(caster.morphTargetInfluences);
    this.noteRef(caster.customDepthMaterial);
    if (Array.isArray(caster.material)) for (const material of caster.material) this.noteMaterial(material);
    else this.noteMaterial(caster.material);
  }

  private noteBones(skeleton: THREE.Skeleton): void {
    // 骨の計算を描く直前まで遅らせている骨格は、先に計算させないと前の姿勢を読んでしまう
    if (Object.hasOwn(skeleton, 'update')) skeleton.update();
    const { bones } = skeleton;
    const last = this.bones;
    // 1体のメッシュは同じ骨を共有する
    if (last && last.length === bones.length && bones.every((bone, i) => bone === last[i])) return;
    this.bones = bones;
    for (const bone of bones) this.noteAll(bone.matrixWorld.elements);
  }

  private noteMaterial(material: THREE.Material): void {
    this.noteRef(material);
    this.note(material.visible ? 1 : 0);
    this.note(material.side);
    this.note(material.shadowSide ?? -1);
    // 抜き型、変位、切断面を使う材質は、影の形を決める値がほかにもあるので毎回描く
    const { displacementMap } = material as THREE.MeshStandardMaterial;
    if (material.alphaTest > 0 || displacementMap || material.clippingPlanes) this.same = false;
  }

  private note(value: number): void {
    const i = this.numberCount;
    this.numberCount = i + 1;
    if (this.numbers[i] === value) return;
    if (i >= this.numbers.length) this.grow();
    this.numbers[i] = value;
    this.same = false;
  }

  private noteAll(values: ArrayLike<number>): void {
    const start = this.numberCount;
    const end = start + values.length;
    while (end > this.numbers.length) this.grow();
    const { numbers } = this;
    let same = true;
    for (let i = start, j = 0; i < end; i += 1, j += 1) {
      const value = values[j]!;
      if (numbers[i] !== value) {
        numbers[i] = value;
        same = false;
      }
    }
    if (!same) this.same = false;
    this.numberCount = end;
  }

  private grow(): void {
    const grown = new Float64Array(this.numbers.length * 2);
    grown.set(this.numbers);
    this.numbers = grown;
  }

  private noteRef(value: unknown): void {
    const i = this.refCount;
    this.refCount = i + 1;
    if (this.refs[i] !== value) {
      this.refs[i] = value;
      this.same = false;
    }
  }
}
