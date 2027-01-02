import * as THREE from 'three';
import { ATLAS_GRID, fxAtlasTexture } from './atlas';

/**
 * 煙、火花、破片、火球、曳光弾を1回の描画で出す粒子。
 * 生まれた時刻と初速だけをGPUへ送り、動きは頂点シェーダーが時刻から計算する。
 * 送るのは出した瞬間の分だけで、飛んでいる間のCPUの仕事と転送は無い。
 */
export const FX_PARTICLE_CAPACITY = 1400;

const STRIDE = 24;

/** 板の向き */
export const FX_SHAPE = {
  sprite: 0, // いつもこちらを向く
  streak: 1, // 進む向きに伸びる。stretch が長さ(m)
  tracer: 2, // 銃口から着弾点まで走る光。stretch が長さ、reach が飛ぶ距離
  ground: 3, // 地面に寝かせる
} as const;

export interface FxParticle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** 秒 */
  life: number;
  /** 出るまでの待ち時間(秒) */
  delay: number;
  size0: number;
  size1: number;
  /** 空気抵抗。大きいほどすぐ止まる */
  drag: number;
  gravity: number;
  r: number; g: number; b: number;
  alpha: number;
  tile: number;
  /** 0=塗り重ね 1=光の足し算 */
  additive: number;
  rotation: number;
  spin: number;
  shape: number;
  /** 伸びる板では長さ(m)。それ以外では薄れ始める時点(寿命の割合、0なら0.35) */
  stretch: number;
  /** これより下へは落ちない高さ。tracer では飛ぶ距離 */
  floor: number;
  /** 0より大きいと、濃い所が燃えて見え、時間とともに黒い煙へ変わる */
  heat: number;
  /** 出始めにかける時間の割合 */
  fadeIn: number;
}

function blank(): FxParticle {
  return {
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, delay: 0, size0: 0.1, size1: 0.1, drag: 0, gravity: 0,
    r: 1, g: 1, b: 1, alpha: 1, tile: 0, additive: 0, rotation: 0, spin: 0, shape: FX_SHAPE.sprite, stretch: 0,
    floor: -1e6, heat: 0, fadeIn: 0,
  };
}

const VERTEX = /* glsl */ `
attribute vec4 aPos;
attribute vec4 aVel;
attribute vec4 aSize;
attribute vec4 aColor;
attribute vec4 aLook;
attribute vec4 aMore;
uniform float uTime;
uniform float uPixel;
uniform vec3 uLight;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vLight;
varying vec4 vFx;

void main() {
  float age = uTime - aPos.w;
  float t = age / aVel.w;
  if (age < 0.0 || t >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float shape = floor(aMore.x);
  float fadeIn = fract(aMore.x);
  float drag = aSize.z;
  float gone = drag > 0.001 ? (1.0 - exp(-drag * age)) / drag : age;
  vec3 world = aPos.xyz + aVel.xyz * gone;
  float fall = drag > 0.001 ? (age - gone) / drag : 0.5 * age * age;
  if (shape != 2.0) {
    world.y -= aSize.w * fall;
  }
  float size = mix(aSize.x, aSize.y, 1.0 - pow(1.0 - t, 3.5));
  // 煙の板が床で切れて見えないよう、大きさの分だけ床から浮かせる
  if (shape != 2.0) world.y = max(world.y, aMore.z + (shape == 0.0 && aLook.y < 0.5 ? size * 0.66 : 0.0));
  // 板では stretch の枠を、薄れ始める時点(寿命の割合)として使う
  float hold = (shape == 0.0 || shape == 3.0) && aMore.y > 0.0 ? aMore.y : 0.35;
  float alpha = aColor.a * (fadeIn > 0.0 ? smoothstep(0.0, fadeIn, t) : 1.0) * smoothstep(1.0, hold, t);

  vec3 toEye = cameraPosition - world;
  float dist = length(toEye);
  vec2 corner = position.xy;
  vec3 offset;
  if (shape == 1.0 || shape == 2.0) {
    vec3 dir;
    float halfLen;
    if (shape == 2.0) {
      float speed = length(aVel.xyz);
      dir = aVel.xyz / speed;
      float lead = speed * age + aMore.y * 0.6;
      float head = min(lead, aMore.z);
      float tail = clamp(lead - aMore.y, 0.0, head);
      world = aPos.xyz + dir * (head + tail) * 0.5;
      halfLen = (head - tail) * 0.5;
      toEye = cameraPosition - world;
      dist = length(toEye);
      alpha = aColor.a;
    } else {
      vec3 v = aVel.xyz * exp(-drag * age) - vec3(0.0, aSize.w * gone, 0.0);
      dir = normalize(v + vec3(0.0, 1e-4, 0.0));
      halfLen = aMore.y * 0.5 * (1.0 - t * 0.6);
    }
    // 遠くの細い線がちらつかないよう、1画素より細くしない。太らせた分だけ薄くする
    float thin = dist * uPixel;
    float wide = max(size, thin);
    alpha *= size / wide;
    vec3 side = normalize(cross(dir, toEye));
    offset = dir * corner.x * halfLen + side * corner.y * wide;
  } else {
    float a = aLook.z + aLook.w * age;
    float c = cos(a);
    float s = sin(a);
    vec2 turned = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c) * size;
    if (shape == 3.0) {
      offset = vec3(turned.x, 0.0, turned.y);
    } else {
      offset = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * turned.x
        + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * turned.y;
      // 煙が目の前を塞がないよう、顔のそばでは薄くする
      alpha *= smoothstep(size * 0.25, size * 0.25 + 0.7, dist);
    }
  }
  vec2 cell = vec2(mod(aLook.x, ${ATLAS_GRID}.0), floor(aLook.x / ${ATLAS_GRID}.0));
  vUv = (cell + corner * 0.5 + 0.5) / ${ATLAS_GRID}.0;
  float heat = aMore.w * pow(1.0 - t, 2.2);
  vColor = vec4(aColor.rgb, alpha);
  vLight = mix(uLight, vec3(1.0), aLook.y);
  vec4 mv = viewMatrix * vec4(world + offset, 1.0);
  // 床に触れる所ほど薄くして、床との境目の直線を消す
  float clear = shape == 0.0 && aMore.z > -1e5 ? (world.y + offset.y - aMore.z) / (size * 0.55) : 1.0;
  vFx = vec4(aLook.y, heat, -mv.z, clear);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uFog;
uniform float uFogDensity;
varying vec2 vUv;
varying vec4 vColor;
varying vec3 vLight;
varying vec4 vFx;

void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  float alpha = tex.a * vColor.a * clamp(vFx.w, 0.0, 1.0);
  if (alpha < 0.003) discard;
  float glow = vFx.x;
  vec3 color = vColor.rgb * vLight * mix(0.35 + 0.95 * tex.r, 1.0, glow);
  color = mix(color, vec3(1.0), glow * tex.b * 0.72);
  float heat = vFx.y;
  if (heat > 0.01) {
    float burn = smoothstep(1.0 - heat, 1.05 - heat * 0.45, tex.g);
    color = mix(color, mix(vec3(0.62, 0.1, 0.012), vec3(1.0, 0.66, 0.26), burn * heat), burn);
  }
  float fog = 1.0 - exp(-uFogDensity * uFogDensity * vFx.z * vFx.z);
  color = mix(color, uFog * (1.0 - glow), fog);
  gl_FragColor = vec4(color * alpha, alpha * (1.0 - glow));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// 材質を試合ごとに作ると、three がシェーダーを作り直す。1つを使い回す
let shared: THREE.ShaderMaterial | null = null;
function material(): THREE.ShaderMaterial {
  if (!shared) {
    shared = new THREE.ShaderMaterial({
      name: 'hibana:fx-particles',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uAtlas: { value: fxAtlasTexture() },
        uTime: { value: 0 },
        uPixel: { value: 0.001 },
        uLight: { value: new THREE.Color(0.5, 0.5, 0.5) },
        uFog: { value: new THREE.Color(0, 0, 0) },
        uFogDensity: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    shared.userData.shared = true;
  }
  return shared;
}

const QUAD = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];

export class FxParticles {
  readonly mesh: THREE.Mesh;
  private readonly data = new Float32Array(FX_PARTICLE_CAPACITY * STRIDE);
  private readonly buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE, 1);
  private readonly scratch = blank();
  private readonly initial = blank();
  /** これまでに出した粒の数(検査用) */
  pushed = 0;
  private next = 0;
  private time = 0;
  private lastDeath = -1;
  private dirtyFrom = -1;
  private dirtyCount = 0;

  constructor() {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(QUAD, 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < FX_PARTICLE_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
    (['aPos', 'aVel', 'aSize', 'aColor', 'aLook', 'aMore'] as const).forEach((name, i) => {
      geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    geometry.instanceCount = FX_PARTICLE_CAPACITY;
    // 粒子の動きはGPUにしか無いので、包む球は作らない
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
    this.mesh = new THREE.Mesh(geometry, material());
    this.mesh.name = 'hibana:fx-particles';
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 8;
    this.mesh.visible = false;
  }

  /** 値を入れる器を返す。中身は毎回、初期値に戻っている */
  begin(): FxParticle {
    return Object.assign(this.scratch, this.initial);
  }

  /** begin() の器の中身を1粒として出す */
  push(): void {
    const p = this.scratch;
    const at = this.next * STRIDE;
    const d = this.data;
    const birth = this.time + p.delay;
    this.pushed += 1;
    d[at] = p.x; d[at + 1] = p.y; d[at + 2] = p.z; d[at + 3] = birth;
    d[at + 4] = p.vx; d[at + 5] = p.vy; d[at + 6] = p.vz; d[at + 7] = p.life;
    d[at + 8] = p.size0; d[at + 9] = p.size1; d[at + 10] = p.drag; d[at + 11] = p.gravity;
    d[at + 12] = p.r; d[at + 13] = p.g; d[at + 14] = p.b; d[at + 15] = p.alpha;
    d[at + 16] = p.tile; d[at + 17] = p.additive; d[at + 18] = p.rotation; d[at + 19] = p.spin;
    d[at + 20] = p.shape + Math.min(0.99, p.fadeIn); d[at + 21] = p.stretch; d[at + 22] = p.floor; d[at + 23] = p.heat;
    this.lastDeath = Math.max(this.lastDeath, birth + p.life);
    if (this.dirtyFrom < 0) this.dirtyFrom = this.next;
    this.dirtyCount = Math.min(FX_PARTICLE_CAPACITY, this.dirtyCount + 1);
    this.next = (this.next + 1) % FX_PARTICLE_CAPACITY;
  }

  setLight(color: THREE.Color): void {
    (material().uniforms.uLight!.value as THREE.Color).copy(color);
  }

  update(dt: number): void {
    this.time += dt;
    this.mesh.visible = this.time < this.lastDeath;
  }

  /** 描く直前に呼ぶ。新しく出した分だけをGPUへ送る */
  sync(camera: THREE.PerspectiveCamera, heightPx: number, fog: THREE.Scene['fog']): void {
    if (this.dirtyFrom >= 0) {
      const tail = Math.min(this.dirtyCount, FX_PARTICLE_CAPACITY - this.dirtyFrom);
      this.buffer.addUpdateRange(this.dirtyFrom * STRIDE, tail * STRIDE);
      if (tail < this.dirtyCount) this.buffer.addUpdateRange(0, (this.dirtyCount - tail) * STRIDE);
      this.buffer.needsUpdate = true;
      this.dirtyFrom = -1;
      this.dirtyCount = 0;
    }
    if (!this.mesh.visible) return;
    const u = material().uniforms;
    u.uTime!.value = this.time;
    u.uPixel!.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)) / Math.max(1, heightPx);
    if (fog instanceof THREE.FogExp2) {
      (u.uFog!.value as THREE.Color).copy(fog.color);
      u.uFogDensity!.value = fog.density;
    } else u.uFogDensity!.value = 0;
  }

  clear(): void {
    for (let i = 0; i < FX_PARTICLE_CAPACITY; i += 1) this.data[i * STRIDE + 3] = -1e6;
    this.dirtyFrom = 0;
    this.dirtyCount = FX_PARTICLE_CAPACITY;
    this.next = 0;
    this.lastDeath = -1;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
