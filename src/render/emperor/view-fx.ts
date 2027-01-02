// 手元の演出。黒刀にまとう黒い炎と火の粉、刃と腕を這う枝分かれの稲妻を、描画2回で出す。
// 板と帯の形は作り置きで、動きは頂点シェーダーが時刻から作る(毎フレームの転送なし)。
import * as THREE from 'three';
import { createNoiseTexture } from './atlas';
import { premultipliedBlend } from './sprites';
import type { EmperorKind } from './palette';

const FLAMES = 34;
const EMBERS = 22;
const ARCS = 8;
const ARC_SEGMENTS = 22;

const FLAME_VERT = /* glsl */ `
attribute vec4 iSeed; // 刃の上の位置, 乱数, 乱数, 0=炎 1=火の粉
uniform float uTime;
uniform vec3 uBase;
uniform vec3 uTip;
uniform float uSize;
varying vec2 vUv;
varying vec3 vInfo;

void main() {
  float ember = iSeed.w;
  float life = mix(0.34 + iSeed.y * 0.3, 0.6 + iSeed.y * 0.8, ember);
  float phase = uTime / life + iSeed.z;
  float age = fract(phase);
  float cycle = floor(phase);
  float along = fract(iSeed.x + cycle * 0.381);
  vec3 p = mix(uBase, uTip, along);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  // 炎は上へ昇り、振り遅れて手前へ少し流れる
  mv.y += age * mix(0.035, 0.22, ember);
  mv.x += sin(uTime * 5.0 + iSeed.y * 40.0 + age * 5.0) * 0.007 * (1.0 + ember * 2.0);
  float grow = sin(3.14159 * min(1.0, age * 0.85 + 0.1));
  // 刃先ほど細く
  float size = uSize * (0.55 + iSeed.y * 0.75) * grow * (1.0 - along * along * 0.45);
  if (ember > 0.5) {
    mv.xy += position.xy * 0.0085 * (1.0 - age);
  } else {
    float lean = (iSeed.y - 0.5) * 0.7;
    vec2 q = vec2(position.x * size, (position.y + 0.38) * size * 2.5);
    mv.xy += vec2(cos(lean) * q.x - sin(lean) * q.y, sin(lean) * q.x + cos(lean) * q.y);
  }
  vUv = uv;
  vInfo = vec3(age, iSeed.y * 13.0 + cycle, ember);
  gl_Position = projectionMatrix * mv;
}
`;

const FLAME_FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform vec3 uRim;
uniform vec3 uCore;
uniform vec3 uHot;
varying vec2 vUv;
varying vec3 vInfo;

void main() {
  float age = vInfo.x;
  if (vInfo.z > 0.5) {
    float d = length(vUv - 0.5) * 2.0;
    float a = max(0.0, 1.0 - d) * (1.0 - age);
    if (a < 0.01) discard;
    gl_FragColor = vec4(uHot * a * 1.6, 0.0);
  } else {
    float x = (vUv.x - 0.5) * 2.0;
    float y = vUv.y;
    vec2 n = texture2D(uNoise, vec2(vUv.x * 0.7, vUv.y * 0.55) + vec2(vInfo.y * 0.17, -uTime * 1.5)).rg - 0.5;
    x += n.x * 1.5 * y;
    float width = pow(max(0.0, 1.0 - y), 0.8) * smoothstep(0.0, 0.28, y) * 0.95;
    float m = width - abs(x) - (n.y + 0.06) * 0.75 * y;
    float body = smoothstep(0.02, 0.09, m);
    float a = body * (1.0 - age * age) * 0.94;
    if (a < 0.01) discard;
    float inner = smoothstep(0.22, 0.32, m + n.x * 0.35);
    vec3 color = mix(uRim, uCore, inner);
    // 縁は少し光を足し、芯は下を隠す
    gl_FragColor = vec4(color * a, a * mix(0.55, 1.0, inner));
  }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ARC_VERT = /* glsl */ `
attribute vec4 iSeed; // 乱数, 始点(0..1), 終点(0..1), 0=刃 1=腕
uniform float uTime;
uniform vec3 uBase;
uniform vec3 uTip;
uniform vec3 uArmA;
uniform vec3 uArmB;
varying vec2 vUv;
varying float vFade;

float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float noise1(float x) {
  float i = floor(x);
  float f = x - i;
  return mix(hash1(i), hash1(i + 1.0), f * f * (3.0 - 2.0 * f)) * 2.0 - 1.0;
}

void main() {
  float rate = 13.0 + iSeed.x * 11.0;
  float step_ = floor(uTime * rate + iSeed.x * 17.0);
  float seed = iSeed.x * 91.0 + step_ * 7.31;
  // 何回かに一度は消えて、這い回るように見せる
  float on = step(0.3, hash1(seed * 0.37));
  vec3 a = iSeed.w > 0.5 ? uArmA : uBase;
  vec3 b = iSeed.w > 0.5 ? uArmB : uTip;
  float from = fract(iSeed.y + hash1(seed) * 0.35);
  float to = min(1.0, from + iSeed.z);
  vec3 va = (modelViewMatrix * vec4(mix(a, b, from), 1.0)).xyz;
  vec3 vb = (modelViewMatrix * vec4(mix(a, b, to), 1.0)).xyz;
  vec3 along = normalize(vb - va + vec3(0.0, 1e-5, 0.0));
  vec3 side = normalize(cross(along, normalize(va)) + vec3(1e-5));
  vec3 other = cross(along, side);
  float s = position.x;
  float env = sin(3.14159 * s);
  float amp = iSeed.w > 0.5 ? 0.04 : 0.028;
  float du = noise1(s * 6.0 + seed) + noise1(s * 17.0 + seed * 1.3) * 0.5;
  float dv = noise1(s * 6.0 + seed + 31.0) + noise1(s * 17.0 + seed * 1.3 + 9.0) * 0.5;
  vec3 p = mix(va, vb, s) + (side * du + other * dv) * amp * (0.35 + env * 0.65);
  float width = 0.0062 * (1.0 - s * 0.5) * on;
  p += side * position.y * width;
  vUv = vec2(s, position.y);
  vFade = on * (0.65 + 0.35 * hash1(step_ + iSeed.x));
  gl_Position = projectionMatrix * vec4(p, 1.0);
}
`;

const ARC_FRAG = /* glsl */ `
uniform vec3 uArc;
uniform vec3 uArcCore;
varying vec2 vUv;
varying float vFade;

void main() {
  float d = abs(vUv.y);
  float core = smoothstep(0.34, 0.12, d);
  float glow = exp(-d * d * 5.0) * (1.0 - smoothstep(0.75, 1.0, d));
  vec3 color = (uArcCore * core + uArc * glow * 0.8) * vFade;
  gl_FragColor = vec4(color, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const LOOK: Record<EmperorKind, { flame: boolean; arcs: boolean; rim: number; core: number; hot: number; arc: number; arcCore: number }> = {
  dark: { flame: true, arcs: false, rim: 0x8a22ff, core: 0x0a0212, hot: 0xd09aff, arc: 0x7b1cff, arcCore: 0xe8d0ff },
  raitei: { flame: false, arcs: true, rim: 0x3fc4ff, core: 0x06203a, hot: 0xbfeaff, arc: 0x2f8cff, arcCore: 0xf0fbff },
  kokuraitei: { flame: true, arcs: true, rim: 0x8a22ff, core: 0x08020e, hot: 0xffd27a, arc: 0xffb640, arcCore: 0xfff2d8 },
};

const quad = (): THREE.PlaneGeometry => new THREE.PlaneGeometry(1, 1);

function flameGeometry(): THREE.InstancedBufferGeometry {
  const base = quad();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(base.getIndex());
  geometry.setAttribute('position', base.getAttribute('position'));
  geometry.setAttribute('uv', base.getAttribute('uv'));
  const total = FLAMES + EMBERS;
  const seed = new Float32Array(total * 4);
  for (let i = 0; i < total; i += 1) {
    const ember = i >= FLAMES;
    seed[i * 4] = ember ? Math.random() : (i + Math.random()) / FLAMES;
    seed[i * 4 + 1] = Math.random();
    seed[i * 4 + 2] = Math.random();
    seed[i * 4 + 3] = ember ? 1 : 0;
  }
  geometry.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geometry.instanceCount = total;
  return geometry;
}

function arcGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const positions = new Float32Array((ARC_SEGMENTS + 1) * 2 * 3);
  const index: number[] = [];
  for (let i = 0; i <= ARC_SEGMENTS; i += 1) {
    const s = i / ARC_SEGMENTS;
    positions.set([s, -1, 0, s, 1, 0], i * 6);
    if (i < ARC_SEGMENTS) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const seed = new Float32Array(ARCS * 4);
  for (let i = 0; i < ARCS; i += 1) {
    const arm = i >= 5;
    seed[i * 4] = Math.random();
    seed[i * 4 + 1] = arm ? Math.random() * 0.4 : i / 5;
    seed[i * 4 + 2] = arm ? 0.5 + Math.random() * 0.4 : 0.3 + Math.random() * 0.4;
    seed[i * 4 + 3] = arm ? 1 : 0;
  }
  geometry.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seed, 4));
  geometry.instanceCount = ARCS;
  return geometry;
}

/**
 * 刀と腕にまとわせる炎と稲妻。手元のモデルの子に置き、matrix を刀の位置へ毎フレーム合わせる。
 */
export class BladeFx {
  readonly group = new THREE.Group();
  private readonly flames: THREE.Mesh;
  private readonly arcs: THREE.Mesh;
  private readonly noise = createNoiseTexture();
  private readonly time = { value: 0 };
  private readonly base = { value: new THREE.Vector3(0, 0.01, -0.22) };
  private readonly tip = { value: new THREE.Vector3(0, 0.008, -1.5) };
  private readonly armA = { value: new THREE.Vector3(0.004, -0.005, -0.07) };
  private readonly armB = { value: new THREE.Vector3(0.07, -0.13, 0.24) };
  private readonly size = { value: 0.06 };
  private readonly rim = { value: new THREE.Color() };
  private readonly core = { value: new THREE.Color() };
  private readonly hot = { value: new THREE.Color() };
  private readonly arc = { value: new THREE.Color() };
  private readonly arcCore = { value: new THREE.Color() };
  private kind: EmperorKind | 'none' = 'none';
  private boost = 0;
  private readonly inverse = new THREE.Matrix4();

  constructor() {
    this.group.name = 'vm:emperorFx';
    this.group.matrixAutoUpdate = false;
    const flameMaterial = new THREE.ShaderMaterial({
      name: 'emperor-blade-flame',
      uniforms: {
        uNoise: { value: this.noise },
        uTime: this.time,
        uBase: this.base,
        uTip: this.tip,
        uSize: this.size,
        uRim: this.rim,
        uCore: this.core,
        uHot: this.hot,
      },
      vertexShader: FLAME_VERT,
      fragmentShader: FLAME_FRAG,
    });
    premultipliedBlend(flameMaterial);
    const arcMaterial = new THREE.ShaderMaterial({
      name: 'emperor-blade-arcs',
      uniforms: {
        uTime: this.time,
        uBase: this.base,
        uTip: this.tip,
        uArmA: this.armA,
        uArmB: this.armB,
        uArc: this.arc,
        uArcCore: this.arcCore,
      },
      vertexShader: ARC_VERT,
      fragmentShader: ARC_FRAG,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    premultipliedBlend(arcMaterial);
    this.flames = new THREE.Mesh(flameGeometry(), flameMaterial);
    this.flames.name = 'vm:emperorFlames';
    this.flames.renderOrder = 8;
    this.arcs = new THREE.Mesh(arcGeometry(), arcMaterial);
    this.arcs.name = 'vm:emperorArcs';
    this.arcs.renderOrder = 9;
    for (const mesh of [this.flames, this.arcs]) {
      mesh.frustumCulled = false;
      mesh.visible = false;
      this.group.add(mesh);
    }
  }

  get mode(): EmperorKind | 'none' {
    return this.kind;
  }

  /** 前腕の両端。刀の節と同じ親の座標で渡す */
  setArm(wrist: THREE.Vector3, elbow: THREE.Vector3, kunai: THREE.Object3D): void {
    kunai.updateMatrix();
    const inverse = this.inverse.copy(kunai.matrix).invert();
    this.armA.value.copy(wrist).applyMatrix4(inverse);
    this.armB.value.copy(elbow).applyMatrix4(inverse);
  }

  /** 溜めの段(0..3)。炎を大きくする */
  setBoost(stage: number): void {
    this.boost = stage;
  }

  /**
   * kind が 'none' なら消す。kunai は刀の節、root はこの group の親。
   * longBlade は黒刀(大太刀)を出しているか。
   */
  update(dt: number, kind: EmperorKind | 'none', kunai: THREE.Object3D | null, root: THREE.Object3D, longBlade: boolean): void {
    this.kind = kunai ? kind : 'none';
    if (this.kind === 'none' || !kunai) {
      this.flames.visible = false;
      this.arcs.visible = false;
      return;
    }
    const look = LOOK[this.kind];
    this.time.value = (this.time.value + dt) % 600;
    this.flames.visible = look.flame;
    this.arcs.visible = look.arcs;
    this.rim.value.setHex(look.rim);
    this.core.value.setHex(look.core);
    this.hot.value.setHex(look.hot);
    this.arc.value.setHex(look.arc);
    this.arcCore.value.setHex(look.arcCore);
    // 黒刀は切先が上へ反っている
    this.tip.value.set(0, longBlade ? 0.034 : 0, longBlade ? -1.5 : -0.5);
    this.size.value = (longBlade ? 0.055 : 0.032) * (1 + this.boost * 0.28);
    // 刀の節から root までの変換を掛け合わせる
    const matrix = this.group.matrix.identity();
    for (let node: THREE.Object3D | null = kunai; node && node !== root; node = node.parent) {
      node.updateMatrix();
      matrix.premultiply(node.matrix);
    }
    this.group.matrixWorldNeedsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const mesh of [this.flames, this.arcs]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.noise.dispose();
  }
}
