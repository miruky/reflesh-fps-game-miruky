import * as THREE from 'three';
import { COMPARED_SHADOW } from './shadow-compare';

type Caster = THREE.Object3D & {
  readonly isMesh?: boolean;
  readonly isLine?: boolean;
  readonly isPoints?: boolean;
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
  morphTargetInfluences?: number[];
};

/** 影を落とす物1つ(子の影も含む)の、前に描いた時の値 */
class Trace {
  numbers = new Float64Array(64);
  numberCount = 0;
  readonly refs: unknown[] = [];
  refCount = 0;
  lastNumberCount = 0;
  lastRefCount = 0;
  same = true;
  /** 今回の比べで、置き場所か姿勢が変わった */
  moved = false;
  /** 動く物。一度でも動いたらずっと動く物として扱う */
  mover = false;
  seen = -1;

  begin(): void {
    this.numberCount = 0;
    this.refCount = 0;
    this.same = true;
    this.moved = false;
  }

  /** 置き場所や姿勢の値。細かい形への切り替えのような、形だけの変化と区別する */
  noteMove(values: ArrayLike<number>): void {
    const { same } = this;
    this.same = true;
    this.noteAll(values);
    if (!this.same) this.moved = true;
    this.same &&= same;
  }

  note(value: number): void {
    const i = this.numberCount;
    this.numberCount = i + 1;
    if (this.numbers[i] === value) return;
    if (i >= this.numbers.length) this.grow();
    this.numbers[i] = value;
    this.same = false;
  }

  noteAll(values: ArrayLike<number>): void {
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

  noteRef(value: unknown): void {
    const i = this.refCount;
    this.refCount = i + 1;
    if (this.refs[i] !== value) {
      this.refs[i] = value;
      this.same = false;
    }
  }

  private grow(): void {
    const grown = new Float64Array(this.numbers.length * 2);
    grown.set(this.numbers);
    this.numbers = grown;
  }
}

const INSTANCES = [0, 0];
const SPOT = new THREE.Vector3();
const SPOT_MATRIX = new THREE.Matrix4();
const SPOT_BOX = new THREE.Box3();

/** 人1人の影が収まる半径(m)。姿勢と銃で、形の大きさより外へ出る分を見込む */
const BODY_RADIUS = 2.8;
/** 置き場所から外へ見込む余裕(m)と、影の地図の上での余裕(画素) */
const SPOT_MARGIN = 0.4;
const SPOT_PIXELS = 2;
/** 動く物の置き場所がこれより多ければ、控えは全体を写す */
const MAX_SPOTS = 48;
/**
 * 動く物の影を描き直す間隔の下限(ms)。描く先を切り替えるだけで決まった時間がかかる。
 * 影は世界に固定なので、視点がどれだけ動いても遅れて見えるのは人が歩いた分(1〜2cm)だけになる。
 * 100Hz以下の画面では毎コマ描く。
 */
const MOVER_INTERVAL = 9;

/** three が読む項目だけを持つ仮の根。Object3D を作ると乱数を1回分使ってずらしてしまう */
const rootOf = (children: THREE.Object3D[]): THREE.Scene =>
  ({ visible: true, layers: new THREE.Layers(), children }) as unknown as THREE.Scene;

/**
 * 影の地図の描き直しを、変わった分だけにする。
 * - 影を落とす物と太陽が1つも変わっていなければ、描いてある地図をそのまま使う。
 * - 人のように動く物だけが変わった時は、動かない物だけを描いた控えを写し、その上に動く物を描く。
 *   影の三角形のほとんどは建物と小物なので、毎回描くのは人の分だけになる。
 * - 1秒に100コマを超える時は、動く物だけの変化は1コマおきに描く。
 * 変わったかどうかは、影の絵を決める値(姿勢、骨、形、材質の設定)を全部比べて判断する。
 */
export class ShadowReuse {
  private shadowMap: THREE.WebGLShadowMap;
  private original: THREE.WebGLShadowMap['render'];
  private active = true;
  /** 太陽と地図の設定 */
  private readonly setup = new Trace();
  private readonly traces = new WeakMap<THREE.Object3D, Trace>();
  private trace = this.setup;
  private bones: readonly THREE.Bone[] | null = null;
  private readonly still: THREE.Object3D[] = [];
  private readonly movers: THREE.Object3D[] = [];
  private readonly lastStill: THREE.Object3D[] = [];
  private readonly lastMovers: THREE.Object3D[] = [];
  private readonly stillRoot = rootOf(this.still);
  private readonly moverRoot = rootOf(this.movers);
  /** 動かない物だけを描いた地図の控え */
  private stillMap: THREE.WebGLRenderTarget | null = null;
  private fresh = false;
  /** 動く物が影を落とす所。中心の x, y と半径を地図の画素で並べる */
  private spots = new Float32Array(MAX_SPOTS * 3);
  private spotCount = 0;
  /** 地図に今描いてある動く物の所。次に描く前に、ここだけを控えで塗り直す */
  private drawnSpots = new Float32Array(MAX_SPOTS * 3);
  private drawnCount = Infinity;
  private frame = 0;
  private stillChanged = false;
  /** 動く物が変わったのに、まだ描いていない */
  private moverChanged = false;
  private drawnAt = -Infinity;
  /** 深さだけで作った地図と、そこへ元々付いていた色の画像 */
  private readonly depthOnly = new Map<THREE.WebGLRenderTarget, THREE.Texture>();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly light: THREE.DirectionalLight,
    private readonly now: () => number = () => performance.now(),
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
    for (const list of [this.still, this.movers, this.lastStill, this.lastMovers]) list.length = 0;
    if (this.stillMap) this.release(this.stillMap);
    this.stillMap = null;
    const { shadow } = this.light;
    if (shadow.map && this.depthOnly.has(shadow.map)) {
      this.release(shadow.map);
      shadow.map = null;
    }
    this.bones = null;
  }

  private readonly attach = (): void => {
    this.shadowMap = this.renderer.shadowMap;
    if (this.shadowMap.render !== this.render) this.original = this.shadowMap.render;
    this.shadowMap.render = this.render;
    // 深さだけにした描画先は、three に任せると色の付いた形で作り直されて壊れる
    if (this.light.shadow.map && this.depthOnly.has(this.light.shadow.map)) {
      this.depthOnly.clear();
      this.light.shadow.map = null;
      this.stillMap = null;
    }
    this.forget();
  };

  private forget(): void {
    this.fresh = false;
  }

  private readonly render = (lights: THREE.Light[], scene: THREE.Scene, camera: THREE.Camera): void => {
    const { shadowMap, original, light } = this;
    const mine = this.active && lights.length === 1 && lights[0] === light;
    const first = !light.shadow.map;
    if (first && mine && shadowMap.type === COMPARED_SHADOW) {
      light.shadow.map = this.depthTarget(light.shadow.mapSize.x, light.shadow.mapSize.y);
      light.shadow.camera.updateProjectionMatrix();
    }
    // 手動更新と VSM は、比べる値が足りないので three に任せる。最初の1回も、影の範囲の行列を
    // three が地図と一緒に作るので、それまでは範囲の内か外かを決められない
    if (
      !mine || first || !light.shadow.map || !shadowMap.enabled || !shadowMap.autoUpdate || shadowMap.needsUpdate
      || !light.shadow.autoUpdate || light.shadow.needsUpdate
      || shadowMap.type === THREE.VSMShadowMap
    ) {
      if (lights.includes(light)) this.forget();
      original.call(shadowMap, lights, scene, camera);
      return;
    }
    this.compare(scene, camera, shadowMap.type);
    if (!this.stillChanged && !this.moverChanged) return;
    const now = this.now();
    if (!this.stillChanged && now - this.drawnAt < MOVER_INTERVAL) return;
    this.drawnAt = now;
    this.moverChanged = false;
    const map = light.shadow.map;
    if (this.stillChanged) {
      light.shadow.map = this.stillTarget(map);
      original.call(shadowMap, lights, this.stillRoot, camera);
      light.shadow.map = map;
    }
    // three は地図を空にしてから描く。その代わりに、動かない物の控えを写す
    const { renderer } = this;
    const { clear } = renderer;
    renderer.clear = () => this.restore(map);
    try {
      original.call(shadowMap, lights, this.moverRoot, camera);
    } finally {
      renderer.clear = clear;
    }
    [this.spots, this.drawnSpots] = [this.drawnSpots, this.spots];
    this.drawnCount = this.spotCount;
  };

  private stillTarget(map: THREE.WebGLRenderTarget): THREE.WebGLRenderTarget {
    if (this.stillMap && (this.stillMap.width !== map.width || this.stillMap.height !== map.height)) {
      this.release(this.stillMap);
      this.stillMap = null;
    }
    if (this.depthOnly.has(map)) this.stillMap ??= this.depthTarget(map.width, map.height);
    this.stillMap ??= new THREE.WebGLRenderTarget(map.width, map.height, {
      minFilter: map.texture.minFilter, magFilter: map.texture.magFilter,
    });
    return this.stillMap;
  }

  /**
   * 深さだけを描く地図。色を描かない分だけ軽く、深さをそのまま比較つきで読める。
   * three は材質へ map.texture を渡すので、そこへ深さのテクスチャを置く。
   */
  private depthTarget(width: number, height: number): THREE.WebGLRenderTarget {
    const { renderer } = this;
    const depth = new THREE.DepthTexture(width, height);
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    depth.compareFunction = THREE.LessEqualCompare;
    const target = new THREE.WebGLRenderTarget(width, height, { depthTexture: depth });
    renderer.initRenderTarget(target);
    const gl = renderer.getContext();
    const color = target.texture;
    const { properties, state } = renderer;
    state.bindFramebuffer(gl.FRAMEBUFFER, (properties.get(target) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.deleteTexture((properties.get(color) as { __webglTexture: WebGLTexture }).__webglTexture);
    const current = renderer.getRenderTarget();
    state.bindFramebuffer(gl.FRAMEBUFFER, null);
    renderer.setRenderTarget(current, renderer.getActiveCubeFace(), renderer.getActiveMipmapLevel());
    target.texture = depth;
    this.depthOnly.set(target, color);
    return target;
  }

  private release(target: THREE.WebGLRenderTarget): void {
    const color = this.depthOnly.get(target);
    if (color) target.texture = color;
    this.depthOnly.delete(target);
    target.dispose();
  }

  private restore(map: THREE.WebGLRenderTarget): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const bufferOf = (target: THREE.WebGLRenderTarget): WebGLFramebuffer =>
      (this.renderer.properties.get(target) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer;
    const { width, height } = map;
    const planes = this.depthOnly.has(map) ? gl.DEPTH_BUFFER_BIT : gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT;
    const copy = (x0: number, y0: number, x1: number, y1: number): void => {
      if (x1 > x0 && y1 > y0) gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, planes, gl.NEAREST);
    };
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bufferOf(this.stillMap!));
    // 地図全体を写すと、建物ごと描き直すのと変わらない時間がかかる
    if (this.stillChanged || this.drawnCount > MAX_SPOTS) copy(0, 0, width, height);
    else {
      for (let i = 0; i < this.drawnCount; i += 1) {
        const x = this.drawnSpots[i * 3]!, y = this.drawnSpots[i * 3 + 1]!, r = this.drawnSpots[i * 3 + 2]!;
        copy(Math.max(0, Math.floor(x - r)), Math.max(0, Math.floor(y - r)), Math.min(width, Math.ceil(x + r)), Math.min(height, Math.ceil(y + r)));
      }
    }
    // three は読む側の結び先を、描く側と同じ物だと思っている
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bufferOf(map));
  }

  /** 影の絵を決める値を集めながら、前に描いた時と比べ、動かない物と動く物に分ける。 */
  private compare(scene: THREE.Scene, camera: THREE.Camera, type: THREE.ShadowMapType): void {
    const { light, setup } = this;
    this.frame += 1;
    this.still.length = 0;
    this.movers.length = 0;
    this.bones = null;
    this.stillChanged = false;
    this.spotCount = 0;
    setup.begin();
    setup.note(type);
    setup.note(camera.layers.mask);
    setup.note(light.shadow.mapSize.x);
    setup.note(light.shadow.mapSize.y);
    setup.noteAll(light.shadow.camera.projectionMatrix.elements);
    setup.noteAll(light.matrixWorld.elements);
    setup.noteAll(light.target.matrixWorld.elements);
    setup.noteRef(light.shadow.map);
    // 影の範囲に入らない物は three も描かないので、動いていても比べない
    light.shadow.updateMatrices(light);
    this.walk(scene, camera.layers, light.shadow.getFrustum(), false);
    if (!setup.same || !this.fresh) this.stillChanged = true;
    this.fresh = true;
    if (sync(this.still, this.lastStill)) this.stillChanged = true;
    if (sync(this.movers, this.lastMovers)) this.moverChanged = true;
  }

  private walk(object: THREE.Object3D, layers: THREE.Layers, range: THREE.Frustum, listed: boolean): void {
    if (!object.visible) return;
    let top: Trace | null = null;
    if (object.castShadow && object.layers.test(layers)) {
      const caster = object as Caster;
      if (
        (caster.isMesh || caster.isLine || caster.isPoints)
        && (!object.frustumCulled || range.intersectsObject(object))
      ) {
        // 子は three が親からたどるので、並べるのは一番上だけにし、値も一番上の物にまとめる
        if (!listed) top = this.open(object);
        this.noteCaster(caster);
      }
    }
    const children = object.children;
    for (let i = 0; i < children.length; i += 1) this.walk(children[i]!, layers, range, listed || top !== null);
    if (top) this.close(object, top);
  }

  private open(object: THREE.Object3D): Trace {
    let trace = this.traces.get(object);
    if (!trace) {
      trace = new Trace();
      this.traces.set(object, trace);
    }
    trace.begin();
    this.trace = trace;
    return trace;
  }

  private close(object: THREE.Object3D, trace: Trace): void {
    const numbers = trace.lastNumberCount === trace.numberCount && trace.lastRefCount === trace.refCount;
    const same = trace.same && numbers;
    // 前のコマにも影を落としていて、そこから動いた物
    if (trace.moved && trace.seen === this.frame - 1) trace.mover = true;
    trace.seen = this.frame;
    trace.lastNumberCount = trace.numberCount;
    trace.lastRefCount = trace.refCount;
    if (trace.mover) {
      this.movers.push(object);
      this.locate(object);
      if (!same) this.moverChanged = true;
    } else {
      this.still.push(object);
      if (!same) this.stillChanged = true;
    }
  }

  /** 動く物と、その子が影を落とす所を控える */
  private locate(object: THREE.Object3D): void {
    if (!object.visible) return;
    const caster = object as Caster;
    if (object.castShadow && (caster.isMesh || caster.isLine || caster.isPoints)) {
      const { geometry } = caster;
      if (caster instanceof THREE.SkinnedMesh) {
        SPOT_BOX.makeEmpty();
        for (const bone of caster.skeleton.bones) SPOT_BOX.expandByPoint(SPOT.setFromMatrixPosition(bone.matrixWorld));
        SPOT_BOX.getCenter(SPOT);
        this.spot(SPOT, SPOT.distanceTo(SPOT_BOX.max) + SPOT_MARGIN);
      } else {
        if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
        const { center, radius } = geometry.boundingSphere!;
        if (caster instanceof THREE.InstancedMesh) {
          const body = Math.max(BODY_RADIUS, center.length() + radius);
          const count = (caster.userData.shadowCount as number | undefined) ?? caster.count;
          for (let i = 0; i < count; i += 1) {
            caster.getMatrixAt(i, SPOT_MATRIX);
            SPOT_MATRIX.premultiply(caster.matrixWorld);
            this.spot(SPOT.setFromMatrixPosition(SPOT_MATRIX), body * SPOT_MATRIX.getMaxScaleOnAxis());
          }
        } else {
          this.spot(SPOT.copy(center).applyMatrix4(caster.matrixWorld), radius * caster.matrixWorld.getMaxScaleOnAxis() + SPOT_MARGIN);
        }
      }
    }
    for (const child of object.children) this.locate(child);
  }

  private spot(at: THREE.Vector3, radius: number): void {
    const i = this.spotCount;
    this.spotCount = i + 1;
    if (i >= MAX_SPOTS) return;
    const { camera, mapSize, matrix } = this.light.shadow;
    at.applyMatrix4(matrix);
    this.spots[i * 3] = at.x * mapSize.x;
    this.spots[i * 3 + 1] = at.y * mapSize.y;
    this.spots[i * 3 + 2] = (radius / (camera.right - camera.left)) * mapSize.x + SPOT_PIXELS;
  }

  private noteCaster(caster: Caster): void {
    const { geometry } = caster;
    const { trace } = this;
    trace.noteRef(caster);
    trace.noteRef(geometry);
    if (caster instanceof THREE.SkinnedMesh) {
      trace.mover = true;
      this.noteBones(caster.skeleton);
    }
    trace.noteMove(caster.matrixWorld.elements);
    trace.note(geometry.drawRange.start);
    trace.note(geometry.drawRange.count);
    trace.note(geometry.groups.length);
    trace.note((geometry.attributes.position as THREE.BufferAttribute | undefined)?.version ?? -1);
    trace.note(geometry.index?.version ?? -1);
    if (caster instanceof THREE.InstancedMesh) {
      INSTANCES[0] = caster.count;
      INSTANCES[1] = caster.instanceMatrix.version;
      trace.noteMove(INSTANCES);
    }
    if (caster.morphTargetInfluences) trace.noteAll(caster.morphTargetInfluences);
    trace.noteRef(caster.customDepthMaterial);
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
    for (const bone of bones) this.trace.noteMove(bone.matrixWorld.elements);
  }

  private noteMaterial(material: THREE.Material): void {
    const { trace } = this;
    trace.noteRef(material);
    trace.note(material.visible ? 1 : 0);
    trace.note(material.side);
    trace.note(material.shadowSide ?? -1);
    // 抜き型、変位、切断面を使う材質は、影の形を決める値がほかにもあるので毎回描く
    const { displacementMap } = material as THREE.MeshStandardMaterial;
    if (material.alphaTest > 0 || displacementMap || material.clippingPlanes) {
      trace.mover = true;
      trace.same = false;
    }
  }
}

/** last を now と同じ並びにする。違っていたら true */
function sync(now: readonly THREE.Object3D[], last: THREE.Object3D[]): boolean {
  let changed = now.length !== last.length;
  for (let i = 0; i < now.length; i += 1) {
    if (last[i] === now[i]) continue;
    last[i] = now[i]!;
    changed = true;
  }
  last.length = now.length;
  return changed;
}
