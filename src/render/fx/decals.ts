import * as THREE from 'three';
import { ATLAS_GRID, decalAtlasTexture } from './atlas';

/**
 * 弾痕と焦げ跡。下の面の色に「2倍の掛け算」で重ねるので、影の中でも日向でも馴染む。
 * 全部で1回の描画。古い物から順に上書きする。
 */
export const DECAL_CAPACITY = 128;
const STRIDE = 12;

const VERTEX = /* glsl */ `
attribute vec4 aPos;
attribute vec4 aTurn;
attribute vec4 aLook;
uniform float uTime;
varying vec2 vUv;
varying float vFade;

vec3 turn(vec3 v, vec4 q) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void main() {
  float age = uTime - aPos.w;
  if (age < 0.0 || age >= aLook.z) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 world = aPos.xyz + turn(vec3(position.xy * aLook.x, 0.0), aTurn);
  // 見た目の壁は当たり判定と数cmずれることがある。視線に沿って手前へ寄せれば、ずれて見えずに隠れない
  vec3 toEye = cameraPosition - world;
  world += toEye * min(0.5, (0.02 + aLook.x * 0.05) / length(toEye));
  vec2 cell = vec2(mod(aLook.y, ${ATLAS_GRID}.0), floor(aLook.y / ${ATLAS_GRID}.0));
  vUv = (cell + position.xy * 0.5 + 0.5) / ${ATLAS_GRID}.0;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  // 遠くの弾痕は点にしか見えないので消していく
  vFade = smoothstep(aLook.z, aLook.z * 0.8, age) * aLook.w * smoothstep(900.0, 500.0, -mv.z / aLook.x);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
varying vec2 vUv;
varying float vFade;

void main() {
  vec3 mark = texture2D(uAtlas, vUv).rgb;
  gl_FragColor = vec4(mix(vec3(0.5), mark, vFade), 1.0);
}
`;

let shared: THREE.ShaderMaterial | null = null;
function material(): THREE.ShaderMaterial {
  if (!shared) {
    shared = new THREE.ShaderMaterial({
      name: 'hibana:fx-decals',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uAtlas: { value: decalAtlasTexture() }, uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      // 出る色 = 絵 × 下の色 + 下の色 × 絵
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.DstColorFactor,
      blendDst: THREE.SrcColorFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    shared.userData.shared = true;
  }
  return shared;
}

const Z = new THREE.Vector3(0, 0, 1);

export class FxDecals {
  readonly mesh: THREE.Mesh;
  private readonly data = new Float32Array(DECAL_CAPACITY * STRIDE);
  private readonly buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
  private readonly face = new THREE.Quaternion();
  private readonly roll = new THREE.Quaternion();
  private next = 0;
  private time = 0;
  private lastDeath = -1;

  constructor() {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < DECAL_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
    (['aPos', 'aTurn', 'aLook'] as const).forEach((name, i) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    geometry.instanceCount = DECAL_CAPACITY;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.mesh = new THREE.Mesh(geometry, material());
    this.mesh.name = 'hibana:fx-decals';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // 半透明の中では最初に描き、煙や光より下に置く
    this.mesh.renderOrder = -5;
    this.mesh.visible = false;
  }

  add(point: THREE.Vector3, normal: THREE.Vector3, tile: number, radius: number, lifeS: number, strength: number, turn: number): void {
    const at = this.next * STRIDE;
    const d = this.data;
    this.face.setFromUnitVectors(Z, normal).multiply(this.roll.setFromAxisAngle(Z, turn));
    d[at] = point.x + normal.x * 0.006; d[at + 1] = point.y + normal.y * 0.006; d[at + 2] = point.z + normal.z * 0.006; d[at + 3] = this.time;
    d[at + 4] = this.face.x; d[at + 5] = this.face.y; d[at + 6] = this.face.z; d[at + 7] = this.face.w;
    d[at + 8] = radius; d[at + 9] = tile; d[at + 10] = lifeS; d[at + 11] = strength;
    this.buffer.addUpdateRange(at, STRIDE);
    this.buffer.needsUpdate = true;
    this.lastDeath = Math.max(this.lastDeath, this.time + lifeS);
    this.next = (this.next + 1) % DECAL_CAPACITY;
  }

  update(dt: number): void {
    this.time += dt;
    this.mesh.visible = this.time < this.lastDeath;
    material().uniforms.uTime!.value = this.time;
  }

  clear(): void {
    for (let i = 0; i < DECAL_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
    this.next = 0;
    this.lastDeath = -1;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
