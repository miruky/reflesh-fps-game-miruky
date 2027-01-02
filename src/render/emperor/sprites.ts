// GPUだけで動く板の粒子。出す時に発生時刻と初速を1回書き込み、位置は頂点シェーダーが時刻から求める。
// 乗算済みアルファの1材質で、板ごとに「重ねる」と「足す」を切り替える(足す板はアルファを0で出す)。
import * as THREE from 'three';

export const SpriteMode = {
  /** 常にカメラを向く */
  face: 0,
  /** 進む向きへ引き伸ばす */
  stretch: 1,
  /** 地面に寝かせる */
  ground: 2,
  /** 足元を固定して立てる */
  upright: 3,
  /** 中心の周りを回りながら半径が変わる(vx=始めの半径, vy=上昇速度, vz=終わりの半径) */
  orbit: 4,
} as const;

const STRIDE = 28;

/** 次に出す1枚の指定。使い回すので、出すたびに reset してから必要な所だけ書く。 */
export class SpriteSpec {
  x = 0;
  y = 0;
  z = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  life = 1;
  delay = 0;
  s0 = 1;
  s1 = 1;
  rot = 0;
  spin = 0;
  r = 1;
  g = 1;
  b = 1;
  a = 1;
  r2 = 1;
  g2 = 1;
  b2 = 1;
  add = 1;
  tile = 0;
  mode = 0;
  gravity = 0;
  drag = 0;
  /** stretch/upright では縦横比、orbit では角速度 */
  stretch = 1;
  /** 0より大きいと雑音で燃え尽きる */
  dissolve = 0;
  /** 0より大きいと中心から外へ描き足す(秒) */
  reveal = 0;
  fadeIn = 0.08;

  reset(): this {
    this.x = this.y = this.z = this.vx = this.vy = this.vz = 0;
    this.life = 1;
    this.delay = 0;
    this.s0 = this.s1 = 1;
    this.rot = this.spin = 0;
    this.r = this.g = this.b = this.a = 1;
    this.r2 = this.g2 = this.b2 = 1;
    this.add = 1;
    this.tile = 0;
    this.mode = 0;
    this.gravity = this.drag = 0;
    this.stretch = 1;
    this.dissolve = this.reveal = 0;
    this.fadeIn = 0.08;
    return this;
  }

  at(x: number, y: number, z: number): this {
    this.x = x;
    this.y = y;
    this.z = z;
    return this;
  }

  vel(x: number, y: number, z: number): this {
    this.vx = x;
    this.vy = y;
    this.vz = z;
    return this;
  }

  /** 外側の色と芯の色(線形) */
  paint(outer: THREE.Color, core: THREE.Color = outer, alpha = 1, add = 1): this {
    this.r = outer.r;
    this.g = outer.g;
    this.b = outer.b;
    this.r2 = core.r;
    this.g2 = core.g;
    this.b2 = core.b;
    this.a = alpha;
    this.add = add;
    return this;
  }

  size(from: number, to: number = from): this {
    this.s0 = from;
    this.s1 = to;
    return this;
  }
}

const VERT = /* glsl */ `
attribute vec4 iPos;
attribute vec4 iVel;
attribute vec4 iShape;
attribute vec4 iColA;
attribute vec4 iColB;
attribute vec4 iMode;
attribute vec4 iExtra;
uniform float uTime;
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vCell;
varying vec4 vColA;
varying vec4 vColB;
varying vec4 vFx;

void main() {
  float t = uTime - iPos.w;
  float life = iVel.w;
  if (t < 0.0 || t > life || life <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float age = t / life;
  int mode = int(iMode.y + 0.5);
  float drag = iMode.w;
  float gravity = iMode.z;
  vec3 center;
  vec3 velNow;
  if (mode == 4) {
    float radius = mix(iVel.x, iVel.z, 1.0 - (1.0 - age) * (1.0 - age));
    float ang = iShape.z + iExtra.x * t;
    center = iPos.xyz + vec3(cos(ang) * radius, iVel.y * t, sin(ang) * radius);
    velNow = vec3(-sin(ang), 0.0, cos(ang)) * radius * iExtra.x;
  } else {
    float k = drag > 0.001 ? (1.0 - exp(-drag * t)) / drag : t;
    center = iPos.xyz + iVel.xyz * k - vec3(0.0, 0.5 * gravity * t * t, 0.0);
    velNow = iVel.xyz * (drag > 0.001 ? exp(-drag * t) : 1.0) - vec3(0.0, gravity * t, 0.0);
  }
  float size = mix(iShape.x, iShape.y, 1.0 - (1.0 - age) * (1.0 - age));
  float rot = (mode == 4 ? 0.0 : iShape.z) + iShape.w * t;
  vec2 corner = position.xy;
  vec4 mv;
  if (mode == 2) {
    float c = cos(rot), s = sin(rot);
    vec2 p = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    mv = viewMatrix * vec4(center + vec3(p.x, 0.0, -p.y), 1.0);
  } else if (mode == 3) {
    vec3 toCam = cameraPosition - center;
    vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x) + vec3(1e-5, 0.0, 0.0));
    float height = size * max(iExtra.x, 0.05);
    vec3 world = center + right * corner.x * size + vec3(0.0, (corner.y + 0.5) * height, 0.0);
    mv = viewMatrix * vec4(world, 1.0);
  } else {
    mv = viewMatrix * vec4(center, 1.0);
    if (mode == 1) {
      vec2 dir = (viewMatrix * vec4(velNow, 0.0)).xy;
      dir = length(dir) > 1e-4 ? normalize(dir) : vec2(0.0, 1.0);
      mv.xy += dir * corner.x * size * max(iExtra.x, 1.0) + vec2(-dir.y, dir.x) * corner.y * size;
    } else {
      float c = cos(rot), s = sin(rot);
      mv.xy += vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    }
  }
  gl_Position = projectionMatrix * mv;
  // 目の前で画面を覆う板は薄くする(地面の模様は別)
  float near = mode == 2 ? 1.0 : smoothstep(0.4, 2.2, -mv.z);
  float fadeIn = iExtra.w > 0.0 ? smoothstep(0.0, iExtra.w, age) : 1.0;
  float fadeOut = 1.0 - smoothstep(mode == 2 ? 0.7 : 0.5, 1.0, age);
  float tile = floor(iMode.x + 0.5);
  vec2 cell = vec2(mod(tile, 4.0), floor(tile / 4.0));
  vUv = (cell + uv * 0.97 + 0.015) * 0.25;
  vLocal = uv;
  vCell = cell;
  vColA = iColA;
  vColB = iColB;
  vColA.a *= fadeIn * fadeOut * near;
  // 炎のタイルは輪郭の立った塗りにする
  vFx = vec4(age, iExtra.y, iExtra.z > 0.0 ? t / iExtra.z : 2.0, tile > 2.5 && tile < 3.5 ? 1.0 + fract(iPos.x * 7.31 + iPos.z * 3.77) : 0.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform sampler2D uNoise;
uniform float uTime;
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vCell;
varying vec4 vColA;
varying vec4 vColB;
varying vec4 vFx;

void main() {
  if (vFx.w > 0.5) {
    // 燃える炎: 下は太く上は尖る形を、縦に引き伸ばした雑音の舌で削る。外の色と芯の色をくっきり塗り分ける
    float seed = vFx.w;
    vec2 q = vLocal;
    float sway = texture2D(uNoise, vec2(q.x * 0.7 + seed, q.y * 0.5 - uTime * 0.8 + seed)).r - 0.5;
    float x = q.x - 0.5 + sway * 0.55 * q.y;
    float tongue = texture2D(uNoise, vec2(q.x * 2.1 + sway * 0.5 + seed * 1.7, q.y * 0.6 - uTime * 1.5)).g - 0.5;
    float lick = texture2D(uNoise, vec2(q.x * 4.3 - seed, q.y * 1.3 - uTime * 2.6)).r - 0.5;
    float wide = 1.0 - abs(x) / max(0.02, 0.5 * sqrt(max(0.0, 1.0 - q.y * 0.86)));
    float m = wide * smoothstep(0.0, 0.16, q.y) + tongue * 1.7 * (0.25 + q.y) + lick * 0.7 * q.y - q.y * 0.86 - vFx.x * vFx.x * vFx.y * 0.9 + 0.08;
    m *= smoothstep(0.0, 0.05, 0.5 - abs(q.x - 0.5)) * (1.0 - smoothstep(0.9, 1.0, q.y));
    float body = smoothstep(0.1, 0.16, m);
    float a = body * vColA.a;
    if (a < 0.004) discard;
    float inner = smoothstep(0.3, 0.4, m + lick * 0.45 - q.y * 0.25);
    vec3 col = mix(vColA.rgb, vColB.rgb, inner);
    gl_FragColor = vec4(col * a, a * (1.0 - vColB.a));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  vec4 tex = texture2D(uAtlas, vUv);
  float mask = tex.r;
  if (vFx.z < 1.3) mask *= 1.0 - smoothstep(vFx.z - 0.08, vFx.z, tex.b);
  if (vFx.y > 0.0) {
    float edge = vFx.x * vFx.y - 0.2;
    mask *= smoothstep(edge, edge + 0.25, tex.b);
  }
  float alpha = mask * vColA.a;
  if (alpha < 0.004) discard;
  vec3 color = mix(vColA.rgb, vColB.rgb, tex.g);
  gl_FragColor = vec4(color * alpha, alpha * (1.0 - vColB.a));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function premultipliedBlend(material: THREE.ShaderMaterial): void {
  material.transparent = true;
  material.depthWrite = false;
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor;
  material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.OneFactor;
  material.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
}

export function createSpriteMaterial(atlas: THREE.Texture, noise: THREE.Texture, time: { value: number }): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    name: 'emperor-sprites',
    uniforms: { uAtlas: { value: atlas }, uNoise: { value: noise }, uTime: time },
    vertexShader: VERT,
    fragmentShader: FRAG,
  });
  premultipliedBlend(material);
  return material;
}

const quad = (): THREE.PlaneGeometry => new THREE.PlaneGeometry(1, 1);

/** 固定長の輪に書き込んでいく1枚の描画。全部が寿命を終えると描画ごと止まる。 */
export class SpriteLayer {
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
    const base = quad();
    this.geometry = new THREE.InstancedBufferGeometry();
    this.geometry.setIndex(base.getIndex());
    this.geometry.setAttribute('position', base.getAttribute('position'));
    this.geometry.setAttribute('uv', base.getAttribute('uv'));
    this.data = new Float32Array(capacity * STRIDE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, STRIDE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    const names = ['iPos', 'iVel', 'iShape', 'iColA', 'iColB', 'iMode', 'iExtra'];
    names.forEach((attr, i) => {
      this.geometry.setAttribute(attr, new THREE.InterleavedBufferAttribute(this.buffer, 4, i * 4));
    });
    this.geometry.instanceCount = 0;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = renderOrder;
    this.mesh.visible = false;
  }

  emit(spec: SpriteSpec, now: number): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    const o = i * STRIDE;
    const d = this.data;
    const birth = now + spec.delay;
    d[o] = spec.x;
    d[o + 1] = spec.y;
    d[o + 2] = spec.z;
    d[o + 3] = birth;
    d[o + 4] = spec.vx;
    d[o + 5] = spec.vy;
    d[o + 6] = spec.vz;
    d[o + 7] = spec.life;
    d[o + 8] = spec.s0;
    d[o + 9] = spec.s1;
    d[o + 10] = spec.rot;
    d[o + 11] = spec.spin;
    d[o + 12] = spec.r;
    d[o + 13] = spec.g;
    d[o + 14] = spec.b;
    d[o + 15] = spec.a;
    d[o + 16] = spec.r2;
    d[o + 17] = spec.g2;
    d[o + 18] = spec.b2;
    d[o + 19] = spec.add;
    d[o + 20] = spec.tile;
    d[o + 21] = spec.mode;
    d[o + 22] = spec.gravity;
    d[o + 23] = spec.drag;
    d[o + 24] = spec.stretch;
    d[o + 25] = spec.dissolve;
    d[o + 26] = spec.reveal;
    d[o + 27] = spec.fadeIn;
    this.high = Math.max(this.high, i + 1);
    this.expiry = Math.max(this.expiry, birth + spec.life);
    this.dirtyLo = Math.min(this.dirtyLo, i);
    this.dirtyHi = Math.max(this.dirtyHi, i);
  }

  /** 毎フレーム、描く前に呼ぶ。書き足した所だけを送り、残りが無ければ止める。 */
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

  /** 生きている板の数(テストと計測用) */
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

  /** プログラムとバッファを先に作らせる(見えない板を1枚だけ出す) */
  prewarm(): void {
    this.geometry.instanceCount = 1;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.geometry.dispose();
  }
}
