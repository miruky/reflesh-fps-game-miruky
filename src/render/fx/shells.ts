import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * 薬莢。投げ出された後の軌道と、床で3回跳ねて転がるまでを頂点シェーダーが時刻から計算する。
 * 全部で1回の描画。
 */
export const SHELL_CAPACITY = 40;
const STRIDE = 16;
const LIFE_S = 7;
const GRAVITY = 9.8;
const BOUNCE = 0.36;

export type ShellKind = 'rifle' | 'pistol' | 'shotgun' | 'heavy';

const SHELL_SIZE: Record<ShellKind, { len: number; radius: number; hull: number }> = {
  rifle: { len: 0.04, radius: 0.0046, hull: 0 },
  pistol: { len: 0.019, radius: 0.0048, hull: 0 },
  shotgun: { len: 0.058, radius: 0.0098, hull: 1 },
  heavy: { len: 0.066, radius: 0.0074, hull: 0 },
};

const VERTEX = /* glsl */ `
attribute float part;
attribute vec4 aPos;
attribute vec4 aVel;
attribute vec4 aSpin;
attribute vec4 aLook;
uniform float uTime;
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform vec3 uSky;
varying vec3 vColor;

vec3 about(vec3 v, vec3 k, float a) {
  float c = cos(a);
  return v * c + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - c);
}

void main() {
  float age = uTime - aPos.w;
  if (age < 0.0 || age >= ${LIFE_S.toFixed(1)}) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float floorY = aVel.w + aLook.y;
  float y = aPos.y;
  float vy = aVel.y;
  float left = age;
  float push = 1.0;
  vec2 xz = aPos.xz;
  float turned = 0.0;
  float rate = aSpin.w;
  float rest = 0.0;
  for (int i = 0; i < 4; i++) {
    // この跳ねで床に着くまでの時間
    float h = max(0.0, y - floorY);
    float hit = (vy + sqrt(vy * vy + ${(2 * GRAVITY).toFixed(1)} * h)) / ${GRAVITY.toFixed(1)};
    float step = min(left, hit);
    xz += aVel.xz * push * step;
    turned += rate * step;
    if (left <= hit) {
      y += vy * step - ${(GRAVITY / 2).toFixed(1)} * step * step;
      left = 0.0;
      break;
    }
    y = floorY;
    vy = (${GRAVITY.toFixed(1)} * hit - vy) * ${BOUNCE};
    push *= 0.55;
    rate *= 0.6;
    left -= hit;
    rest = float(i + 1) / 4.0;
  }
  if (left > 0.0) { y = floorY; rest = 1.0; }
  vec3 local = vec3(position.xy * aLook.y, position.z * aLook.x);
  // 止まる頃には寝かせる
  vec3 axis = normalize(mix(aSpin.xyz, vec3(0.0, 1.0, 0.0), smoothstep(0.25, 0.8, rest)));
  vec3 p = about(local, axis, turned);
  vec3 n = about(normal, axis, turned);
  vec3 world = vec3(xz.x, y, xz.y) + p;
  vec3 view = normalize(cameraPosition - world);
  vec3 brass = mix(vec3(0.5, 0.31, 0.11), vec3(0.36, 0.2, 0.07), part);
  vec3 base = mix(brass, vec3(0.5, 0.03, 0.02), aLook.z * (1.0 - part));
  float shine = pow(max(0.0, dot(n, normalize(uSun + view))), 24.0);
  vColor = base * (uSky * (0.75 + 0.35 * n.y) + uSunColor * max(0.0, dot(n, uSun)))
    + mix(brass, vec3(0.3), aLook.z * (1.0 - part)) * uSunColor * shine * 1.5;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
varying vec3 vColor;
void main() {
  gl_FragColor = vec4(vColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

let shared: THREE.ShaderMaterial | null = null;
function material(): THREE.ShaderMaterial {
  if (!shared) {
    shared = new THREE.ShaderMaterial({
      name: 'hibana:fx-shells',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uSun: { value: new THREE.Vector3(0.4, 0.8, 0.3).normalize() },
        uSunColor: { value: new THREE.Color(0.9, 0.85, 0.8) },
        uSky: { value: new THREE.Color(0.35, 0.38, 0.42) },
      },
    });
    shared.userData.shared = true;
  }
  return shared;
}

// 長さ1・半径1の薬莢。part=1 は底の金具(散弾は胴が赤い樹脂、底だけ真鍮)
let casing: THREE.BufferGeometry | null = null;
function casingGeometry(): THREE.BufferGeometry {
  if (casing) return casing;
  const tube = (r0: number, r1: number, z0: number, z1: number, part: number, cap: boolean): THREE.BufferGeometry => {
    const g = new THREE.CylinderGeometry(r1, r0, z1 - z0, 9, 1, !cap);
    g.rotateX(Math.PI / 2);
    g.translate(0, 0, (z0 + z1) / 2);
    g.setAttribute('part', new THREE.Float32BufferAttribute(new Array(g.attributes.position!.count).fill(part), 1));
    return g;
  };
  const parts = [
    tube(1.06, 1.06, -0.5, -0.45, 1, true),
    tube(0.86, 0.98, -0.45, -0.36, 1, false),
    tube(0.98, 0.94, -0.36, 0.28, 0, false),
    tube(0.94, 0.7, 0.28, 0.36, 0, false),
    tube(0.7, 0.7, 0.36, 0.5, 0, true),
  ];
  casing = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return casing;
}

/** 最初に床へ着くまでの秒数 */
export function shellLandingS(height: number, vy: number): number {
  return (vy + Math.sqrt(vy * vy + 2 * GRAVITY * Math.max(0, height))) / GRAVITY;
}

export class FxShells {
  readonly mesh: THREE.Mesh;
  private readonly data = new Float32Array(SHELL_CAPACITY * STRIDE);
  private readonly buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
  private next = 0;
  private time = 0;
  private lastDeath = -1;

  constructor() {
    const source = casingGeometry();
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', source.attributes.position!.clone());
    geometry.setAttribute('normal', source.attributes.normal!.clone());
    geometry.setAttribute('part', source.attributes.part!.clone());
    geometry.setIndex(source.index!.clone());
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < SHELL_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
    (['aPos', 'aVel', 'aSpin', 'aLook'] as const).forEach((name, i) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    geometry.instanceCount = SHELL_CAPACITY;
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.mesh = new THREE.Mesh(geometry, material());
    this.mesh.name = 'hibana:fx-shells';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.visible = false;
  }

  /** 床に着くまでの秒数を返す */
  eject(pos: THREE.Vector3, vel: THREE.Vector3, floorY: number, kind: ShellKind, spinX: number, spinY: number, spinZ: number, spinRate: number): number {
    const at = this.next * STRIDE;
    const d = this.data;
    const size = SHELL_SIZE[kind];
    const len = Math.hypot(spinX, spinY, spinZ) || 1;
    d[at] = pos.x; d[at + 1] = pos.y; d[at + 2] = pos.z; d[at + 3] = this.time;
    d[at + 4] = vel.x; d[at + 5] = vel.y; d[at + 6] = vel.z; d[at + 7] = floorY;
    d[at + 8] = spinX / len; d[at + 9] = spinY / len; d[at + 10] = spinZ / len; d[at + 11] = spinRate;
    d[at + 12] = size.len; d[at + 13] = size.radius; d[at + 14] = size.hull; d[at + 15] = 0;
    this.buffer.addUpdateRange(at, STRIDE);
    this.buffer.needsUpdate = true;
    this.lastDeath = this.time + LIFE_S;
    this.next = (this.next + 1) % SHELL_CAPACITY;
    return shellLandingS(pos.y - floorY, vel.y);
  }

  setLight(sunDir: THREE.Vector3, sun: THREE.Color, sky: THREE.Color): void {
    const u = material().uniforms;
    (u.uSun!.value as THREE.Vector3).copy(sunDir).normalize();
    (u.uSunColor!.value as THREE.Color).copy(sun);
    (u.uSky!.value as THREE.Color).copy(sky);
  }

  update(dt: number): void {
    this.time += dt;
    this.mesh.visible = this.time < this.lastDeath;
    material().uniforms.uTime!.value = this.time;
  }

  clear(): void {
    for (let i = 0; i < SHELL_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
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
