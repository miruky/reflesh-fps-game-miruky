// 帝王の空。視点を包むドームに、渦巻く雲、黒い太陽、空の裂け目、遠雷の明滅を描く。
// 不透明な物より奥にあるので、建物には隠れる。出ていない間は描画しない。
import * as THREE from 'three';
import { premultipliedBlend } from './sprites';

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform sampler2D uNoise;
uniform float uTime;
uniform float uAmount;
uniform float uEclipse;
uniform float uCrack;
uniform float uSwirl;
uniform float uArms;
uniform vec3 uOmen;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uBase;
uniform vec3 uEdge;
uniform vec3 uHot;
uniform vec3 uFlashDir;
uniform float uFlash;
varying vec3 vDir;

void main() {
  vec3 d = normalize(vDir);
  float horizon = smoothstep(0.0, 0.16, d.y);
  if (horizon <= 0.0) discard;
  float towards = dot(d, uOmen);
  vec2 local = vec2(dot(d, uRight), dot(d, uUp));
  float r = acos(clamp(towards, -1.0, 1.0));
  float theta = atan(local.y, local.x) / 6.2831853;
  // 中心へ近いほど巻き込む
  float twist = uSwirl * 0.16 / (r + 0.22);
  vec2 uvA = vec2(theta * 3.0 + twist + uTime * 0.012, r * 0.9 - uTime * 0.035);
  vec2 uvB = vec2(theta * 5.0 + twist * 1.7 - uTime * 0.02, r * 2.1 - uTime * 0.06);
  float n1 = texture2D(uNoise, uvA).r;
  float n2 = texture2D(uNoise, uvB).g;
  float cloud = smoothstep(0.38, 0.72, n1 * 0.68 + n2 * 0.42);
  float lit = cloud * (1.0 - smoothstep(0.1, 1.4, r));
  vec3 base = uBase * (0.35 + cloud * 1.1);
  vec3 glow = uEdge * lit * (0.35 + smoothstep(0.55, 0.75, n2) * 0.9);
  float alpha = uAmount * horizon * mix(0.86, 0.96, cloud);

  if (uArms > 0.001) {
    // 中心へ落ちていく光の腕。根元ほど明るく、雲の濃い所だけを照らす
    float spin = theta * 6.2831853 * 3.0 + log(r + 0.05) * 5.2 + uTime * 0.42 + (n2 - 0.5) * 1.8;
    float arm = pow(0.5 + 0.5 * sin(spin), 3.0) * (1.0 - smoothstep(0.15, 1.9, r)) * smoothstep(0.05, 0.2, r);
    float veins = smoothstep(0.58, 0.86, texture2D(uNoise, vec2(theta * 4.0 + twist * 1.3, r * 1.5 - uTime * 0.09)).b);
    glow += (uEdge * (0.3 + cloud * 1.15) * arm + mix(uEdge, uHot, 0.55) * veins * arm * 1.3) * uArms;
    // 渦の底は光を返さない
    float pit = (1.0 - smoothstep(0.06, 0.17, r)) * min(uArms, 1.0);
    float lip = exp(-abs(r - 0.15) * 34.0) * (0.55 + n1 * 0.9);
    glow = glow * (1.0 - pit) + uHot * lip * uArms * 0.9;
    base *= 1.0 - pit;
    alpha = mix(alpha, uAmount * horizon, pit);
  }

  if (uEclipse > 0.001) {
    // 溜めで値が1を超えても、円の大きさと覆う濃さは上限で止める
    float disc = 0.14 * min(uEclipse, 1.3);
    float ang = theta * 6.0;
    float stream = texture2D(uNoise, vec2(ang * 0.5, r * 1.6 - uTime * 0.16)).r;
    float rays = texture2D(uNoise, vec2(theta * 11.0 + uTime * 0.03, uTime * 0.05 + 0.5)).g;
    float out_ = max(0.0, r - disc);
    float corona = exp(-out_ * (12.0 - stream * 7.0)) * (0.35 + stream * 1.3);
    // 細長く伸びる光芒
    float spikes = exp(-out_ * 5.0) * smoothstep(0.52, 0.8, rays) * 0.75;
    float edge = exp(-abs(r - disc) * 150.0);
    float inside = 1.0 - smoothstep(disc - 0.004, disc, r);
    glow = mix(glow + (uHot * (edge * 1.5 + spikes * 0.55) + uEdge * (corona * 0.9 + spikes)) * uEclipse, vec3(0.0), inside);
    base = mix(base, vec3(0.0), inside);
    alpha = mix(alpha, min(uEclipse, 1.0) * horizon, inside);
  }
  if (uCrack > 0.001) {
    vec2 q = local * 1.15;
    float warp = texture2D(uNoise, q * 0.9 + 0.31).r - 0.5;
    float ridge = texture2D(uNoise, q * 1.35 + warp * 0.35).b;
    float reach = uCrack * 1.5;
    float line = smoothstep(0.9, 0.995, ridge) * (1.0 - smoothstep(reach - 0.25, reach, r)) * smoothstep(0.1, 0.16, r);
    glow += mix(uEdge, uHot, smoothstep(0.97, 1.0, ridge)) * line * (0.8 + 0.4 * sin(uTime * 7.0 + r * 30.0));
  }
  if (uFlash > 0.001) {
    float near = exp(-(1.0 - dot(d, uFlashDir)) * 22.0);
    glow += uHot * near * uFlash * (0.25 + cloud * 0.9);
  }
  alpha = clamp(alpha, 0.0, 1.0);
  gl_FragColor = vec4(base * alpha + glow * uAmount * horizon, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export class SkyOmen {
  readonly mesh: THREE.Mesh;
  readonly uniforms = {
    uNoise: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAmount: { value: 0 },
    uEclipse: { value: 0 },
    uCrack: { value: 0 },
    uSwirl: { value: 1 },
    uArms: { value: 0 },
    uOmen: { value: new THREE.Vector3(0, 0.5, -1).normalize() },
    uRight: { value: new THREE.Vector3(1, 0, 0) },
    uUp: { value: new THREE.Vector3(0, 1, 0) },
    uBase: { value: new THREE.Color(0.02, 0.01, 0.04) },
    uEdge: { value: new THREE.Color(0.45, 0.1, 0.9) },
    uHot: { value: new THREE.Color(1, 0.75, 0.35) },
    uFlashDir: { value: new THREE.Vector3(0, 0.4, -1).normalize() },
    uFlash: { value: 0 },
  };

  constructor(noise: THREE.Texture) {
    this.uniforms.uNoise.value = noise;
    const material = new THREE.ShaderMaterial({
      name: 'emperor-sky',
      uniforms: this.uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      side: THREE.BackSide,
      fog: false,
    });
    premultipliedBlend(material);
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(600, 24, 16), material);
    this.mesh.name = 'emperor-sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -20;
    this.mesh.visible = false;
  }

  /** 黒い太陽と渦の中心。水平の向き(yaw)と仰角で置く */
  aim(yaw: number, elevation: number): void {
    const omen = this.uniforms.uOmen.value.set(
      -Math.sin(yaw) * Math.cos(elevation),
      Math.sin(elevation),
      -Math.cos(yaw) * Math.cos(elevation),
    );
    const right = this.uniforms.uRight.value.set(0, 1, 0).cross(omen).normalize();
    this.uniforms.uUp.value.crossVectors(omen, right).normalize();
  }

  sync(camera: THREE.Vector3): void {
    this.mesh.visible = this.uniforms.uAmount.value > 0.003;
    if (this.mesh.visible) this.mesh.position.copy(camera);
  }

  prewarm(): void {
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
