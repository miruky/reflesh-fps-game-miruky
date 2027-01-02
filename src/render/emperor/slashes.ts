// 三日月の斬撃。振り抜き、飛ぶ斬撃波、回る刃、空間の裂け目を1つの描画にまとめる。
// 弧の上の位置は頂点シェーダーが時刻から求める。芯を下の色を隠す黒にできる。
import * as THREE from 'three';
import { premultipliedBlend } from './sprites';

const STRIDE = 32;
const SEGMENTS = 36;

export class SlashSpec {
  readonly center = new THREE.Vector3();
  /** 弧の角度0の向き(長さが半径) */
  readonly u = new THREE.Vector3(1, 0, 0);
  /** 弧の角度90度の向き */
  readonly v = new THREE.Vector3(0, 0, 1);
  readonly velocity = new THREE.Vector3();
  life = 0.35;
  delay = 0;
  /** 半径に対する刃の幅 */
  thickness = 0.3;
  from = -1.4;
  to = 1.4;
  /** 弧を描き切る秒 */
  sweep = 0.08;
  /** 1秒あたりの半径の増え方 */
  grow = 0;
  spin = 0;
  readonly core = new THREE.Color(0, 0, 0);
  coreAlpha = 0.9;
  readonly rim = new THREE.Color(1, 1, 1);
  rimGain = 1;
  seed = 0;

  reset(): this {
    this.center.set(0, 0, 0);
    this.u.set(1, 0, 0);
    this.v.set(0, 0, 1);
    this.velocity.set(0, 0, 0);
    this.life = 0.35;
    this.delay = 0;
    this.thickness = 0.3;
    this.from = -1.4;
    this.to = 1.4;
    this.sweep = 0.08;
    this.grow = 0;
    this.spin = 0;
    this.core.setRGB(0, 0, 0);
    this.coreAlpha = 0.9;
    this.rim.setRGB(1, 1, 1);
    this.rimGain = 1;
    this.seed = 0;
    return this;
  }
}

const VERT = /* glsl */ `
attribute vec4 iC;
attribute vec4 iU;
attribute vec4 iV;
attribute vec4 iArc;
attribute vec4 iVel;
attribute vec4 iCore;
attribute vec4 iRim;
attribute vec4 iS;
uniform float uTime;
varying vec2 vUv;
varying vec4 vCore;
varying vec4 vRim;
varying vec3 vInfo;

void main() {
  float t = uTime - iC.w;
  float life = iU.w;
  if (t < 0.0 || t > life || life <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float s = position.x;
  float edge = position.y;
  float angle = mix(iArc.x, iArc.y, s) + iVel.w * t;
  float taper = pow(max(0.0, sin(3.14159265 * s)), 0.75);
  float radius = (1.0 + iArc.w * t) * (1.0 - edge * iV.w * taper);
  vec3 p = iC.xyz + iVel.xyz * t + (iU.xyz * cos(angle) + iV.xyz * sin(angle)) * radius;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float age = t / life;
  vUv = vec2(s, edge);
  vCore = vec4(iCore.rgb, iCore.a * smoothstep(0.3, 1.4, -mv.z));
  vRim = vec4(iRim.rgb * iRim.a, smoothstep(0.2, 1.0, -mv.z));
  vInfo = vec3(age, iArc.z > 0.0 ? t / iArc.z : 2.0, iS.x);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
varying vec2 vUv;
varying vec4 vCore;
varying vec4 vRim;
varying vec3 vInfo;

void main() {
  float s = vUv.x;
  float e = vUv.y;
  if (s > vInfo.y) discard;
  float age = vInfo.x;
  vec4 n = texture2D(uNoise, vec2(s * 1.6 + vInfo.z, e * 0.7 - age * 0.5 + vInfo.z * 0.37));
  // 後ろの端から雑音でほどける
  float keep = smoothstep(age * 1.35 - 0.45, age * 1.35 - 0.2, n.r + s * 0.45);
  float fade = (1.0 - smoothstep(0.55, 1.0, age)) * keep;
  if (fade < 0.004) discard;
  // 外縁の太い刃、白く焼けた芯、墨の胴と裂け目の筋、内縁の細い光
  float rim = smoothstep(0.0, 0.04, e) * (1.0 - smoothstep(0.12, 0.34, e));
  // pow は底が負だと値が決まっておらず、GPUによっては NaN になるので掛け算で書く
  float hotAt = (e - 0.09) / 0.055;
  float hot = exp(-hotAt * hotAt);
  float halo = exp(-e * 3.0) * 0.45;
  float body = smoothstep(0.16, 0.3, e) * (1.0 - smoothstep(0.55 + n.g * 0.3, 1.0, e));
  float veins = smoothstep(0.55, 0.92, n.b) * body;
  float innerAt = (e - 0.78 - (n.r - 0.5) * 0.2) / 0.06;
  float inner = exp(-innerAt * innerAt) * 0.55;
  float tip = smoothstep(0.0, 0.08, s) * (1.0 - smoothstep(0.96, 1.0, s));
  vec3 glow = vRim.rgb * (rim * 1.25 + halo * (1.0 - body * vCore.a * 0.7) + veins * 0.9 + inner + body * 0.14);
  glow += mix(vRim.rgb, vec3(1.6), 0.6) * hot;
  vec3 color = glow * vRim.a + vCore.rgb * body;
  float alpha = body * vCore.a;
  gl_FragColor = vec4(color, alpha) * fade * tip;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSlashMaterial(noise: THREE.Texture, time: { value: number }): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    name: 'emperor-slashes',
    uniforms: { uNoise: { value: noise }, uTime: time },
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  premultipliedBlend(material);
  return material;
}

function arcGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const rows = 4;
  const positions = new Float32Array((SEGMENTS + 1) * (rows + 1) * 3);
  const index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i += 1) {
    for (let j = 0; j <= rows; j += 1) {
      const k = i * (rows + 1) + j;
      positions.set([i / SEGMENTS, j / rows, 0], k * 3);
      if (i < SEGMENTS && j < rows) {
        const n = k + rows + 1;
        index.push(k, n, k + 1, k + 1, n, n + 1);
      }
    }
  }
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}

export class SlashLayer {
  readonly mesh: THREE.Mesh;
  private readonly data: Float32Array;
  private readonly buffer: THREE.InstancedInterleavedBuffer;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly ids: Int32Array;
  private serial = 0;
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
    this.geometry = arcGeometry();
    this.data = new Float32Array(capacity * STRIDE);
    this.ids = new Int32Array(capacity);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    ['iC', 'iU', 'iV', 'iArc', 'iVel', 'iCore', 'iRim', 'iS'].forEach((attr, i) => {
      this.geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  /** 戻り値は kill に渡す番号 */
  emit(spec: SlashSpec, now: number): number {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    const o = i * STRIDE;
    const d = this.data;
    const birth = now + spec.delay;
    const c = spec.center;
    d[o] = c.x;
    d[o + 1] = c.y;
    d[o + 2] = c.z;
    d[o + 3] = birth;
    d[o + 4] = spec.u.x;
    d[o + 5] = spec.u.y;
    d[o + 6] = spec.u.z;
    d[o + 7] = spec.life;
    d[o + 8] = spec.v.x;
    d[o + 9] = spec.v.y;
    d[o + 10] = spec.v.z;
    d[o + 11] = spec.thickness;
    d[o + 12] = spec.from;
    d[o + 13] = spec.to;
    d[o + 14] = spec.sweep;
    d[o + 15] = spec.grow;
    d[o + 16] = spec.velocity.x;
    d[o + 17] = spec.velocity.y;
    d[o + 18] = spec.velocity.z;
    d[o + 19] = spec.spin;
    d[o + 20] = spec.core.r;
    d[o + 21] = spec.core.g;
    d[o + 22] = spec.core.b;
    d[o + 23] = spec.coreAlpha;
    d[o + 24] = spec.rim.r;
    d[o + 25] = spec.rim.g;
    d[o + 26] = spec.rim.b;
    d[o + 27] = spec.rimGain;
    d[o + 28] = spec.seed;
    this.serial += 1;
    this.ids[i] = this.serial;
    this.high = Math.max(this.high, i + 1);
    this.expiry = Math.max(this.expiry, birth + spec.life);
    this.mark(i);
    return this.serial;
  }

  /** 壁に当たった斬撃波などを消す。枠が再利用されていたら何もしない */
  kill(id: number): void {
    const i = this.ids.indexOf(id);
    if (i < 0) return;
    this.data[i * STRIDE + 7] = 0;
    this.mark(i);
  }

  private mark(i: number): void {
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
    this.ids.fill(0);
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
