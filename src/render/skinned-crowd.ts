import * as THREE from 'three';
import { uploadInstances } from './crowd-draw';

// 骨で動く体を、InstancedMesh のまとめ描きで何十体も描く部品。兵士にもゾンビにも使える。
//
// 使い方
//   1. PoseTexture を作り、1行に1つの姿勢(全部の骨の行列)を書く。毎コマ計算した姿勢でも、
//      bakeClips() で先に焼いたアニメの全コマでもよい。
//   2. CrowdBatch に形(頂点に skinIndex / skinWeight を持つ)と、patchSkinning を当てた材質を渡す。
//   3. 毎コマ begin() → put() を体の数だけ → end()。put には行の番号と、次の行への混ぜ具合を渡す。

/** 骨1本は3画素。行列の上3行を、そのまま RGBA に入れる。 */
const TEXELS = 3;

/** 1行が1つの姿勢。骨の行列は「元の姿勢での頂点の位置 → 体の中の位置」。 */
export class PoseTexture {
  readonly texture: THREE.DataTexture;
  readonly data: Float32Array<ArrayBuffer>;
  private readonly stride: number;

  constructor(readonly bones: number, readonly rows: number) {
    this.stride = bones * TEXELS * 4;
    this.data = new Float32Array(this.stride * rows);
    this.texture = new THREE.DataTexture(
      this.data, bones * TEXELS, rows, THREE.RGBAFormat, THREE.FloatType,
    );
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
    for (let row = 0; row < rows; row += 1) this.reset(row);
  }

  /** その行の先頭。骨 b の行列は offset + b * 12 から12個 */
  offset(row: number): number {
    return row * this.stride;
  }

  reset(row: number): void {
    const { data } = this;
    let o = this.offset(row);
    for (let b = 0; b < this.bones; b += 1, o += 12) {
      data.fill(0, o, o + 12);
      data[o] = data[o + 5] = data[o + 10] = 1;
    }
  }

  setMatrix(row: number, bone: number, m: THREE.Matrix4): void {
    const { data } = this;
    const e = m.elements;
    const o = this.offset(row) + bone * 12;
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 4; c += 1) data[o + r * 4 + c] = e[c * 4 + r]!;
    }
  }

  /** 描き始める前に送り終える。描いている途中で送ると、GPUの描画が一度途切れて画面全体を読み書きし直す */
  commit(renderer?: Pick<THREE.WebGLRenderer, 'initTexture'>): void {
    this.texture.needsUpdate = true;
    renderer?.initTexture(this.texture);
  }

  dispose(): void {
    this.texture.dispose();
  }
}

export interface BakedClip {
  readonly name: string;
  readonly firstRow: number;
  readonly frames: number;
  readonly fps: number;
  readonly loop: boolean;
}

/** 時刻から、読む2行と混ぜ具合を出す。out = [行, 次の行, 混ぜ具合] */
export function clipRows(clip: BakedClip, timeS: number, out: Float32Array | number[]): void {
  const last = clip.frames - 1;
  let f = Math.max(0, timeS * clip.fps);
  if (clip.loop) f %= clip.frames;
  else if (f > last) f = last;
  const a = Math.floor(f);
  out[0] = clip.firstRow + a;
  out[1] = clip.firstRow + (clip.loop ? (a + 1) % clip.frames : Math.min(last, a + 1));
  out[2] = f - a;
}

/** glTF などの AnimationClip を全コマ焼く。体の根(root)は焼いている間だけ動かし、後で戻す。 */
export function bakeClips(
  mesh: THREE.SkinnedMesh,
  root: THREE.Object3D,
  clips: readonly { clip: THREE.AnimationClip; loop: boolean }[],
  fps = 30,
): { poses: PoseTexture; clips: BakedClip[] } {
  const { skeleton } = mesh;
  const baked: BakedClip[] = [];
  let rows = 0;
  for (const { clip, loop } of clips) {
    // 繰り返す動きは、最後のコマが最初と同じなので焼かない
    const frames = Math.max(1, Math.round(clip.duration * fps) + (loop ? 0 : 1));
    baked.push({ name: clip.name, firstRow: rows, frames, fps, loop });
    rows += frames;
  }
  const poses = new PoseTexture(skeleton.bones.length, rows);
  const mixer = new THREE.AnimationMixer(root);
  const matrix = new THREE.Matrix4();
  const toRoot = new THREE.Matrix4();
  clips.forEach(({ clip }, i) => {
    const info = baked[i]!;
    const action = mixer.clipAction(clip).play();
    for (let f = 0; f < info.frames; f += 1) {
      action.time = Math.min(clip.duration, f / fps);
      mixer.update(0);
      root.updateMatrixWorld(true);
      toRoot.copy(root.matrixWorld).invert();
      skeleton.bones.forEach((bone, b) => {
        matrix.multiplyMatrices(toRoot, bone.matrixWorld)
          .multiply(skeleton.boneInverses[b]!)
          .multiply(mesh.bindMatrix);
        poses.setMatrix(info.firstRow + f, b, matrix);
      });
    }
    action.stop();
  });
  mixer.uncacheRoot(root);
  poses.commit();
  return { poses, clips: baked };
}

// ── シェーダー ──
// aCrowdPose = (行A, 行B, 混ぜ具合, 自由に使う値)  aCrowdFx = 自由に使う4つの値
const SKIN_HEAD = /* glsl */ `
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec4 aCrowdPose;
attribute vec4 aCrowdFx;
uniform highp sampler2D uCrowdPoses;
mat4x3 crowdRows( const in int row ) {
  vec4 x = vec4( 0.0 ), y = vec4( 0.0 ), z = vec4( 0.0 );
  for ( int i = 0; i < 4; i ++ ) {
    float w = skinWeight[ i ];
    if ( w <= 0.0 ) continue;
    int c = int( skinIndex[ i ] + 0.5 ) * 3;
    x += w * texelFetch( uCrowdPoses, ivec2( c, row ), 0 );
    y += w * texelFetch( uCrowdPoses, ivec2( c + 1, row ), 0 );
    z += w * texelFetch( uCrowdPoses, ivec2( c + 2, row ), 0 );
  }
  return mat4x3( x.x, y.x, z.x, x.y, y.y, z.y, x.z, y.z, z.z, x.w, y.w, z.w );
}
mat4x3 crowdSkin() {
  mat4x3 m = crowdRows( int( aCrowdPose.x + 0.5 ) );
  #ifdef CROWD_BLEND
  if ( aCrowdPose.z > 0.001 ) {
    mat4x3 n = crowdRows( int( aCrowdPose.y + 0.5 ) );
    m = m * ( 1.0 - aCrowdPose.z ) + n * aCrowdPose.z;
  }
  #endif
  return m;
}
`;

function replaceOnce(source: string, find: string, put: string): string {
  if (!source.includes(find)) throw new Error(`群のシェーダー: ${find} が無い`);
  return source.replace(find, put);
}

/** 材質に骨の変形を足す。法線を使わない材質(深度)なら normals=false */
export function patchSkinning(
  shader: THREE.WebGLProgramParametersWithUniforms,
  poses: PoseTexture,
  normals: boolean,
): void {
  shader.uniforms.uCrowdPoses = { value: poses.texture };
  shader.vertexShader = replaceOnce(shader.vertexShader, 'void main() {', `${SKIN_HEAD}\nvoid main() {\n  mat4x3 crowdM = crowdSkin();`);
  if (normals) {
    shader.vertexShader = replaceOnce(
      shader.vertexShader, '#include <beginnormal_vertex>',
      'vec3 objectNormal = normalize( mat3( crowdM ) * normal );',
    );
  }
  shader.vertexShader = replaceOnce(
    shader.vertexShader, '#include <begin_vertex>',
    'vec3 transformed = crowdM * vec4( position, 1.0 );',
  );
}

export interface CrowdBatchOptions {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.Material;
  /** 影と、深度だけを描く時の材質 */
  readonly depth: THREE.Material;
  readonly capacity: number;
  readonly receiveShadow?: boolean;
  /** 影の地図にだけ描き、画面には出さない */
  readonly shadowOnly?: boolean;
}

/** 同じ形の体のまとまり。描画呼び出し1回で描く。 */
export class CrowdBatch {
  readonly mesh: THREE.InstancedMesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly pose: THREE.InstancedBufferAttribute;
  private readonly fx: THREE.InstancedBufferAttribute;
  private used = 0;
  private sent = 0;
  private changed = true;

  constructor(private readonly options: CrowdBatchOptions) {
    const { capacity } = options;
    // 頂点の配列は共有し、体ごとの値だけをこのまとまりが持つ
    this.geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(options.geometry.attributes)) {
      this.geometry.setAttribute(name, attribute);
    }
    this.geometry.setIndex(options.geometry.index);
    this.pose = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.fx = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aCrowdPose', this.pose);
    this.geometry.setAttribute('aCrowdFx', this.fx);
    this.mesh = new THREE.InstancedMesh(this.geometry, options.material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; // 体ごとの判定は put する側がする
    this.mesh.matrixAutoUpdate = false;
    this.mesh.count = 0;
    this.mesh.receiveShadow = options.receiveShadow ?? true;
    this.mesh.customDepthMaterial = options.depth;
    this.mesh.userData.crowdDepth = options.depth;
    if (options.shadowOnly) {
      this.mesh.castShadow = true;
      this.mesh.onBeforeShadow = () => { this.mesh.count = this.used; };
      this.mesh.onAfterShadow = () => { this.mesh.count = 0; };
    }
  }

  get count(): number {
    return this.used;
  }

  begin(): void {
    this.used = 0;
  }

  /** m は4x4の行列(列優先)。a,b は姿勢の行、mix は a→b の混ぜ具合 */
  put(m: ArrayLike<number>, a: number, b: number, mix: number, extra: number, fx0: number, fx1: number, fx2: number, fx3: number): void {
    const i = this.used;
    if (i >= this.options.capacity) return;
    this.used = i + 1;
    const matrix = this.mesh.instanceMatrix.array;
    for (let k = 0; k < 16; k += 1) this.write(matrix, i * 16 + k, m[k]!);
    const pose = this.pose.array, fx = this.fx.array, o = i * 4;
    this.write(pose, o, a);
    this.write(pose, o + 1, b);
    this.write(pose, o + 2, mix);
    this.write(pose, o + 3, extra);
    this.write(fx, o, fx0);
    this.write(fx, o + 1, fx1);
    this.write(fx, o + 2, fx2);
    this.write(fx, o + 3, fx3);
  }

  private write(array: THREE.TypedArray, at: number, value: number): void {
    const next = Math.fround(value);
    if (array[at] === next) return;
    array[at] = next;
    this.changed = true;
  }

  /**
   * 変わっていなければ何も送らない。描画は60Hzの更新より速いことがあり、間のコマで版を上げると影まで描き直しになる。
   * posesMoved は、姿勢のテクスチャの中身が変わったか。影を落とすまとまりにだけ要る。
   */
  end(posesMoved = false): void {
    if (!this.options.shadowOnly) this.mesh.count = this.used;
    // 0体でも three.js は材質の準備を毎回するので、隠して飛ばす
    this.mesh.visible = this.used > 0;
    this.mesh.userData.shadowCount = this.used;
    if (!this.changed && !posesMoved && this.used === this.sent) return;
    this.changed = false;
    this.sent = this.used;
    if (this.used === 0) return;
    // 影の使い回し(shadow-reuse)は instanceMatrix の版で動きを知る。姿勢だけが変わった時も上げる
    uploadInstances(this.mesh.instanceMatrix, this.used);
    uploadInstances(this.pose, this.used);
    uploadInstances(this.fx, this.used);
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
  }
}

/** 影の地図の補正量(深度の単位)。明かりの shadow.bias を毎コマ写しておく */
export interface CrowdShadowBias {
  value: number;
}

/**
 * 深度だけを描く材質(影と、狙う時のぼかし)。
 * 広い範囲を1枚で覆う太陽の影は補正が数十cm分になり、足元の影が体から離れて見える。
 * 影を落とす側を、補正の分だけ明かりへ寄せて打ち消す(足元ほど強く。体は自分の影で縞が出るので少し残す)。
 */
export function createCrowdDepthMaterial(poses: PoseTexture, key: string, bias: CrowdShadowBias, blend = false): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  if (blend) material.defines = { CROWD_BLEND: '' };
  material.blending = THREE.NoBlending;
  material.onBeforeCompile = (shader) => {
    patchSkinning(shader, poses, false);
    shader.uniforms.uCrowdBias = bias;
    shader.vertexShader = replaceOnce(shader.vertexShader, 'void main() {', 'uniform float uCrowdBias;\nvoid main() {');
    shader.vertexShader = replaceOnce(shader.vertexShader, '#include <project_vertex>', /* glsl */ `
      #include <project_vertex>
      if ( projectionMatrix[ 2 ][ 3 ] == 0.0 ) {
        float keep = mix( 0.045, 0.11, smoothstep( 0.15, 0.7, transformed.y ) );
        gl_Position.z -= max( 0.0, 2.0 * uCrowdBias + keep * projectionMatrix[ 2 ][ 2 ] );
      }
    `);
  };
  material.customProgramCacheKey = () => `crowd-depth:${key}`;
  return material;
}

/**
 * シーン全体を1つの深度の材質で描く処理(狙う時のぼかし)では、骨の変形が効かない。
 * その間だけ群を外し、群は自分の深度の材質で描き足す。
 */
export function renderDepthWithCrowds(scene: THREE.Scene, overrideDepth: THREE.Material, draw: (root: THREE.Object3D) => void): void {
  const crowds = [...((scene.userData.skinnedCrowds as Set<THREE.Object3D> | undefined) ?? [])].filter((group) => group.visible);
  for (const group of crowds) group.visible = false;
  scene.overrideMaterial = overrideDepth;
  draw(scene);
  scene.overrideMaterial = null;
  // 群だけを描く。シーンごと描くと、隠した明かりの数が変わって全材質が作り直しの確認に入る
  for (const group of crowds) {
    group.visible = true;
    const meshes = (group.children as THREE.InstancedMesh[]).filter((mesh) => !mesh.userData.noDepth);
    if (!meshes.some((mesh) => mesh.count > 0)) continue;
    const materials = meshes.map((mesh) => mesh.material);
    for (const mesh of meshes) mesh.material = mesh.userData.crowdDepth as THREE.Material;
    const skipped = group.children.filter((child) => child.userData.noDepth && child.visible);
    for (const child of skipped) child.visible = false;
    draw(group);
    for (const child of skipped) child.visible = true;
    meshes.forEach((mesh, i) => { mesh.material = materials[i]!; });
  }
}

/** renderDepthWithCrowds が見つけられるように、群の根をシーンへ登録する。 */
export function registerCrowd(scene: THREE.Scene, group: THREE.Object3D): () => void {
  const crowds = (scene.userData.skinnedCrowds ??= new Set()) as Set<THREE.Object3D>;
  crowds.add(group);
  scene.add(group);
  return () => {
    crowds.delete(group);
    group.removeFromParent();
  };
}
