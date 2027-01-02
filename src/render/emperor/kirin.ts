// 雷の麒麟。管で組んだ体を雷光の材質で描き、脚は頂点シェーダーで走らせる。残像は同じ描画の複製。
import * as THREE from 'three';
import { premultipliedBlend } from './sprites';

const GHOSTS = 3;

type Part = { points: THREE.Vector3[]; radius: number[]; leg?: number; gold?: number };

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

// 正面は +Z
function parts(): Part[] {
  const list: Part[] = [
    { points: [v(0, 1.28, -1.05), v(0, 1.38, -0.55), v(0, 1.34, 0.05), v(0, 1.46, 0.62), v(0, 1.52, 0.9)], radius: [0.22, 0.48, 0.4, 0.56, 0.3] },
    { points: [v(0, 1.52, 0.7), v(0, 1.94, 1.02), v(0, 2.3, 1.16)], radius: [0.36, 0.24, 0.18] },
    { points: [v(0, 2.36, 1.08), v(0, 2.28, 1.4), v(0, 2.14, 1.72)], radius: [0.2, 0.17, 0.07] },
    { points: [v(0, 1.36, -1.0), v(0, 1.78, -1.55), v(0, 1.72, -2.15), v(0, 1.36, -2.75)], radius: [0.1, 0.09, 0.06, 0.01], gold: 1 },
  ];
  for (const side of [-1, 1]) {
    list.push(
      { points: [v(side * 0.07, 2.42, 1.14), v(side * 0.2, 2.86, 0.94), v(side * 0.44, 3.08, 0.5), v(side * 0.56, 3.02, 0.08)], radius: [0.05, 0.035, 0.022, 0.004], gold: 1 },
      { points: [v(side * 0.2, 2.84, 0.95), v(side * 0.3, 3.18, 1.02), v(side * 0.3, 3.42, 0.9)], radius: [0.028, 0.018, 0.003], gold: 1 },
      { points: [v(side * 0.06, 2.16, 1.62), v(side * 0.5, 2.2, 1.3), v(side * 0.8, 2.0, 0.6)], radius: [0.016, 0.012, 0.002], gold: 1 },
      { points: [v(side * 0.15, 2.36, 1.3), v(side * 0.17, 2.38, 1.4)], radius: [0.065, 0.012], gold: 2 },
    );
  }
  for (let i = 0; i < 8; i += 1) {
    const t = i / 7;
    const y = 2.36 - t * 0.8;
    const z = 1.04 - t * 0.72;
    const side = i % 2 === 0 ? 1 : -1;
    list.push({
      points: [v(0, y, z), v(side * 0.16, y + 0.3, z - 0.3), v(side * 0.22, y + 0.24, z - 0.72 - t * 0.2)],
      radius: [0.055, 0.032, 0.003],
      gold: 1,
    });
  }
  // 脚: 前左, 前右, 後左, 後右
  [
    [-1, 0.62],
    [1, 0.62],
    [-1, -0.72],
    [1, -0.72],
  ].forEach(([side, z], leg) => {
    const x = side! * 0.27;
    const back = z! < 0;
    list.push({
      points: [v(x, 1.34, z!), v(x * 1.1, 0.78, z! + (back ? -0.24 : 0.14)), v(x * 1.08, 0.34, z! + (back ? 0.02 : -0.04)), v(x * 1.08, 0.03, z! + 0.14)],
      radius: [0.24, 0.12, 0.075, 0.11],
      leg,
    });
  });
  return list;
}

export function buildKirinGeometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const normal: number[] = [];
  const info: number[] = []; // 脚の番号(-1=胴), 付け根からの割合, 金色
  const index: number[] = [];
  const radial = 7;
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (const part of parts()) {
    const curve = new THREE.CatmullRomCurve3(part.points);
    const seg = Math.max(6, part.points.length * 4);
    const frames = curve.computeFrenetFrames(seg, false);
    const base = position.length / 3;
    for (let i = 0; i <= seg; i += 1) {
      const t = i / seg;
      curve.getPointAt(t, p);
      const f = t * (part.radius.length - 1);
      const k = Math.min(part.radius.length - 2, Math.floor(f));
      const radius = part.radius[k]! + (part.radius[k + 1]! - part.radius[k]!) * (f - k);
      for (let j = 0; j <= radial; j += 1) {
        const a = (j / radial) * Math.PI * 2;
        n.set(0, 0, 0)
          .addScaledVector(frames.normals[i]!, Math.cos(a))
          .addScaledVector(frames.binormals[i]!, Math.sin(a));
        position.push(p.x + n.x * radius, p.y + n.y * radius, p.z + n.z * radius);
        normal.push(n.x, n.y, n.z);
        info.push(part.leg ?? -1, t, part.gold ?? 0);
        if (i < seg && j < radial) {
          const a0 = base + i * (radial + 1) + j;
          const a1 = a0 + radial + 1;
          index.push(a0, a1, a0 + 1, a0 + 1, a1, a1 + 1);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(index);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 3));
  return geometry;
}

const VERT = /* glsl */ `
attribute vec3 aInfo;
attribute float aFade;
uniform float uTime;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vLocal;
varying vec2 vMix;

void main() {
  vec3 p = position;
  vec3 nrm = normal;
  float gallop = uTime * 10.5;
  if (aInfo.x > -0.5) {
    float leg = aInfo.x;
    float phase = gallop + (leg < 1.5 ? leg * 0.7 : 3.14159 + (leg - 2.0) * 0.7);
    vec3 hip = vec3(position.x, 1.34, leg < 1.5 ? 0.62 : -0.72);
    float swing = sin(phase) * 0.75 * smoothstep(0.0, 0.5, aInfo.y);
    float lift = max(0.0, cos(phase)) * 0.4 * smoothstep(0.35, 1.0, aInfo.y);
    vec3 r = p - hip;
    float c = cos(swing), s = sin(swing);
    r = vec3(r.x, c * r.y - s * r.z, s * r.y + c * r.z);
    p = hip + r + vec3(0.0, lift, 0.0);
    nrm = vec3(nrm.x, c * nrm.y - s * nrm.z, s * nrm.y + c * nrm.z);
  } else {
    p.y += sin(gallop * 2.0) * 0.05 + sin(gallop + p.z * 1.4) * 0.07 * aInfo.z;
    p.x += sin(gallop * 1.3 + p.z * 2.6) * 0.06 * aInfo.z;
  }
  vLocal = p;
  mat4 m = modelViewMatrix * instanceMatrix;
  vec4 mv = m * vec4(p, 1.0);
  vNormal = normalize(mat3(m) * nrm);
  vView = -mv.xyz;
  vMix = vec2(aFade, aInfo.z);
  gl_Position = projectionMatrix * mv;
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uAlpha;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vLocal;
varying vec2 vMix;

void main() {
  float facing = abs(dot(normalize(vNormal), normalize(vView)));
  // 正面を向いた画素では丸めで 1 を僅かに超え、pow が NaN になる
  float rim = pow(max(1.0 - facing, 0.0), 1.6);
  float flow = texture2D(uNoise, vec2(vLocal.z * 0.45 + uTime * 1.7, vLocal.y * 0.6 - uTime * 0.4)).b;
  float bolt = smoothstep(0.62, 0.95, flow);
  // 胴は濃い青で塗って輪郭を読ませ、縁と走る稲光だけを光らせる。角とたてがみは金、眼は白金
  float gold = min(vMix.y, 1.0);
  float eye = max(vMix.y - 1.0, 0.0);
  vec3 body = mix(vec3(0.012, 0.05, 0.22), vec3(0.18, 0.72, 1.35), rim);
  vec3 horn = mix(vec3(0.5, 0.28, 0.02), vec3(1.3, 0.98, 0.36), rim);
  vec3 color = mix(body, horn, gold) + vec3(0.75, 0.92, 1.25) * bolt * (1.0 - gold * 0.6);
  color = mix(color, vec3(3.0, 2.6, 1.4), eye);
  float a = vMix.x * uAlpha;
  float cover = mix(0.86, 0.35, gold) * (1.0 - eye * 0.5);
  gl_FragColor = vec4(color * a * mix(cover + rim * 0.2, 0.75, gold), a * cover);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class Kirin {
  readonly mesh: THREE.InstancedMesh;
  private readonly alpha = { value: 1 };
  // 直近の位置の輪(残像が後を追う)
  private readonly history: THREE.Vector3[] = Array.from({ length: GHOSTS * 2 + 1 }, () => new THREE.Vector3());
  private head = 0;
  private filled = 0;
  private readonly now = new THREE.Vector3();
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly from = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private speed = 9;
  private age = 0;
  private duration = 0;
  private trail = 0;

  constructor(noise: THREE.Texture, time: { value: number }) {
    const geometry = buildKirinGeometry();
    const fade = new Float32Array([1, 0.24, 0.12, 0.05]);
    geometry.setAttribute('aFade', new THREE.InstancedBufferAttribute(fade, 1));
    const material = new THREE.ShaderMaterial({
      name: 'emperor-kirin',
      uniforms: { uNoise: { value: noise }, uTime: time, uAlpha: this.alpha },
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.FrontSide,
    });
    premultipliedBlend(material);
    this.mesh = new THREE.InstancedMesh(geometry, material, 1 + GHOSTS);
    this.mesh.name = 'emperor-kirin';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  get active(): boolean {
    return this.duration > 0;
  }

  /** from から dir へ duration 秒駆ける */
  run(from: THREE.Vector3, dir: THREE.Vector3, speed: number, duration: number): void {
    this.from.copy(from);
    this.dir.copy(dir).setY(0).normalize();
    this.speed = speed;
    this.duration = duration;
    this.age = 0;
    this.trail = 0;
    this.filled = 0;
    this.mesh.visible = true;
    this.update(0);
  }

  /** 今の足元の位置を out に入れる */
  position(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.from).addScaledVector(this.dir, this.speed * this.age);
  }

  update(dt: number): void {
    if (this.duration <= 0) return;
    this.age += dt;
    if (this.age >= this.duration) {
      this.stop();
      return;
    }
    const appear = Math.min(1, this.age / 0.18);
    const vanish = Math.min(1, (this.duration - this.age) / 0.45);
    this.alpha.value = appear * vanish;
    const s = 1.25 * (0.6 + appear * 0.4);
    this.scale.set(s, s, s);
    this.quat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, Math.atan2(this.dir.x, this.dir.z));
    // 残像は少し前の位置に置く
    this.trail += dt;
    const now = this.position(this.now);
    now.y += Math.abs(Math.sin(this.age * 5.2)) * 0.35;
    const size = this.history.length;
    if (this.filled === 0 || this.trail >= 0.045) {
      this.trail = 0;
      this.head = (this.head + 1) % size;
      this.history[this.head]!.copy(now);
      this.filled = Math.min(size, this.filled + 1);
    }
    for (let i = 0; i <= GHOSTS; i += 1) {
      const back = Math.min(this.filled - 1, i * 2);
      const p = i === 0 ? now : this.history[(this.head - back + size) % size]!;
      this.matrix.compose(p, this.quat, this.scale);
      this.mesh.setMatrixAt(i, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  stop(): void {
    this.duration = 0;
    this.mesh.visible = false;
  }

  prewarm(): void {
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
