// 枝分かれする稲妻の帯。折れ方は頂点シェーダーが種と時刻から作るので、出す時に1回書くだけ。
// 枝は親の折れ線の上の点を同じ式で求めてから生やすので、ちらついても離れない。
import * as THREE from 'three';
import { premultipliedBlend } from './sprites';

const STRIDE = 32;
const SEGMENTS = 28;

export class BoltSpec {
  readonly from = new THREE.Vector3();
  readonly to = new THREE.Vector3();
  life = 0.35;
  delay = 0;
  width = 0.25;
  jitter = 0.8;
  seed = 0;
  /** 1秒に折れ方が変わる回数。0で固定 */
  flicker = 24;
  readonly core = new THREE.Color(1, 1, 1);
  coreAlpha = 1;
  readonly glow = new THREE.Color(0.2, 0.4, 1);
  /** 1で芯が下の色を隠す(黒い稲妻) */
  dark = 0;
  /** 伸びきるまでの秒 */
  grow = 0.05;
  /** 先へ行くほど細くする量 */
  taper = 0.4;
  glowGain = 1;

  reset(): this {
    this.life = 0.35;
    this.delay = 0;
    this.width = 0.25;
    this.jitter = 0.8;
    this.seed = 0;
    this.flicker = 24;
    this.core.setRGB(1, 1, 1);
    this.coreAlpha = 1;
    this.glow.setRGB(0.2, 0.4, 1);
    this.dark = 0;
    this.grow = 0.05;
    this.taper = 0.4;
    this.glowGain = 1;
    return this;
  }
}

const VERT = /* glsl */ `
attribute vec4 iA;
attribute vec4 iB;
attribute vec4 iP;
attribute vec4 iC;
attribute vec4 iG;
attribute vec4 iQ;
attribute vec4 iR;
attribute vec4 iS;
uniform float uTime;
varying vec2 vUv;
varying vec4 vCore;
varying vec4 vGlow;
varying vec4 vInfo;

float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float noise1(float x) {
  float i = floor(x);
  float f = x - i;
  return mix(hash1(i), hash1(i + 1.0), f * f * (3.0 - 2.0 * f)) * 2.0 - 1.0;
}
vec3 boltPoint(vec3 a, vec3 b, float s, float seed, float jitter) {
  vec3 dir = b - a;
  float len = length(dir);
  dir /= max(len, 1e-4);
  vec3 u = normalize(cross(dir, abs(dir.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 v = cross(dir, u);
  float env = pow(max(0.0, sin(3.14159265 * s)), 0.6);
  float du = noise1(s * 5.0 + seed) + noise1(s * 13.0 + seed * 1.7) * 0.5 + noise1(s * 31.0 + seed * 2.3) * 0.22;
  float dv = noise1(s * 5.0 + seed + 41.0) + noise1(s * 13.0 + seed * 1.7 + 7.0) * 0.5 + noise1(s * 31.0 + seed * 2.3 + 3.0) * 0.22;
  return mix(a, b, s) + (u * du + v * dv) * jitter * env;
}

void main() {
  float t = uTime - iA.w;
  float life = iB.w;
  if (t < 0.0 || t > life || life <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float step_ = iP.w > 0.0 ? floor(t * iP.w) : 0.0;
  float seed = iP.z + step_ * 7.31;
  vec3 a = iA.xyz;
  vec3 b = iB.xyz;
  if (iQ.w >= 0.0) {
    float parentSeed = iR.w + step_ * 7.31;
    a = boltPoint(iQ.xyz, iR.xyz, iQ.w, parentSeed, iS.x);
  }
  float s = position.x;
  float s2 = s < 0.98 ? s + 0.02 : s - 0.02;
  vec4 p0 = modelViewMatrix * vec4(boltPoint(a, b, s, seed, iP.y), 1.0);
  vec4 p1 = modelViewMatrix * vec4(boltPoint(a, b, s2, seed, iP.y), 1.0);
  vec3 along = (p1.xyz - p0.xyz) * (s < 0.98 ? 1.0 : -1.0);
  vec3 side = cross(normalize(along + vec3(0.0, 1e-5, 0.0)), normalize(p0.xyz));
  side = length(side) > 1e-4 ? normalize(side) : vec3(1.0, 0.0, 0.0);
  float width = iP.x * mix(1.0, 1.0 - iS.z, s);
  // 遠くでも1画素より細くしない
  width = max(width, -p0.z * 0.0045);
  p0.xyz += side * position.y * width;
  gl_Position = projectionMatrix * p0;
  float age = t / life;
  float flick = 0.75 + 0.25 * hash1(step_ + iP.z);
  float fade = (1.0 - smoothstep(0.45, 1.0, age)) * flick;
  vUv = vec2(s, position.y);
  vCore = vec4(iC.rgb, iC.a * fade);
  vGlow = vec4(iG.rgb * iS.w, fade);
  vInfo = vec4(iS.y > 0.0 ? t / iS.y : 2.0, iG.a, 0.0, 0.0);
}
`;

const FRAG = /* glsl */ `
varying vec2 vUv;
varying vec4 vCore;
varying vec4 vGlow;
varying vec4 vInfo;

void main() {
  if (vUv.x > vInfo.x) discard;
  float d = abs(vUv.y);
  float core = smoothstep(0.26, 0.1, d);
  float glow = exp(-d * d * 7.0) * (1.0 - smoothstep(0.75, 1.0, d));
  vec3 color = vCore.rgb * core * vCore.a + vGlow.rgb * glow * vGlow.a * (1.0 - core * vInfo.y);
  float alpha = core * vCore.a * vInfo.y;
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createBoltMaterial(time: { value: number }): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    name: 'emperor-bolts',
    uniforms: { uTime: time },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  premultipliedBlend(material);
  return material;
}

function stripGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const positions = new Float32Array((SEGMENTS + 1) * 2 * 3);
  const index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i += 1) {
    const s = i / SEGMENTS;
    positions.set([s, -1, 0, s, 1, 0], i * 6);
    if (i < SEGMENTS) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}

const TMP_A = new THREE.Vector3();

export class BoltLayer {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private next = 0;
  private high = 0;
  private expiry = 0;
  private dirtyLo = Infinity;
  private dirtyHi = -Infinity;

  constructor(
    readonly capacity: number,
    material: THREE.ShaderMaterial,
    renderOrder: number,
    name: string,
  ) {
    this.geometry = stripGeometry();
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ['iA', 'iB', 'iP', 'iC', 'iG', 'iQ', 'iR', 'iS'].forEach((attr, i) => {
      this.geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  emit(spec: BoltSpec, now: number, parent: BoltSpec | null = null, parentT = 0): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    const o = i * STRIDE;
    const d = this.data;
    const birth = now + spec.delay;
    d[o] = spec.from.x;
    d[o + 1] = spec.from.y;
    d[o + 2] = spec.from.z;
    d[o + 3] = birth;
    d[o + 4] = spec.to.x;
    d[o + 5] = spec.to.y;
    d[o + 6] = spec.to.z;
    d[o + 7] = spec.life;
    d[o + 8] = spec.width;
    d[o + 9] = spec.jitter;
    d[o + 10] = spec.seed;
    d[o + 11] = spec.flicker;
    d[o + 12] = spec.core.r;
    d[o + 13] = spec.core.g;
    d[o + 14] = spec.core.b;
    d[o + 15] = spec.coreAlpha;
    d[o + 16] = spec.glow.r;
    d[o + 17] = spec.glow.g;
    d[o + 18] = spec.glow.b;
    d[o + 19] = spec.dark;
    const from = parent ? parent.from : TMP_A.set(0, 0, 0);
    d[o + 20] = from.x;
    d[o + 21] = from.y;
    d[o + 22] = from.z;
    d[o + 23] = parent ? parentT : -1;
    const to = parent ? parent.to : TMP_A;
    d[o + 24] = to.x;
    d[o + 25] = to.y;
    d[o + 26] = to.z;
    d[o + 27] = parent ? parent.seed : 0;
    d[o + 28] = parent ? parent.jitter : 0;
    d[o + 29] = spec.grow;
    d[o + 30] = spec.taper;
    d[o + 31] = spec.glowGain;
    this.high = Math.max(this.high, i + 1);
    this.expiry = Math.max(this.expiry, birth + spec.life);
    this.dirtyLo = Math.min(this.dirtyLo, i);
    this.dirtyHi = Math.max(this.dirtyHi, i);
  }

  flush(now: number): void {
    if (this.dirtyHi >= this.dirtyLo) {
      // 描く前に更新が2回進むことがあるので、前の範囲を消さずに足す(three が送った後に消す)
      this.buffer.addUpdateRange(this.dirtyLo * STRIDE, (this.dirtyHi - this.dirtyLo + 1) * STRIDE);
      this.buffer.needsUpdate = true;
      this.dirtyLo = Infinity;
      this.dirtyHi = -Infinity;
    }
    if (this.high > 0 && now > this.expiry) {
      this.high = 0;
      this.next = 0;
      this.expiry = 0;
    }
    this.geometry.instanceCount = this.high;
    this.mesh.visible = this.high > 0;
  }

  get used(): number {
    return this.high;
  }

  clear(): void {
    this.data.fill(0);
    this.high = 0;
    this.next = 0;
    this.expiry = 0;
    this.buffer.clearUpdateRanges();
    this.buffer.needsUpdate = true;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  prewarm(): void {
    this.geometry.instanceCount = 1;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
  }
}
