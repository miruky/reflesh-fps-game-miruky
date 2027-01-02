import * as THREE from 'three';
import type { GraphicsQuality } from '../core/settings';
import type {
  MoodId,
  ParticleKind,
  StagePalette,
} from '../game/stage';

// ============================================================================
// ムードプリセット
// ----------------------------------------------------------------------------
// 光、空、霧、露出は world/stage-light.ts が決める。ここは粒子だけを持つ。遠景は world/skyline.ts
// ============================================================================
export interface MoodPreset {
  particle: ParticleKind;
}

export const MOOD_PRESETS: Record<MoodId, MoodPreset> = {
  day: {
    particle: 'none',
  },
  dusk: {
    particle: 'dust',
  },
  night: {
    particle: 'firefly',
  },
  overcast: {
    particle: 'dust',
  },
  snow: {
    particle: 'snow',
  },
};

// ============================================================================
// 純ロジック(THREE非依存・テスト対象)
// ============================================================================

// #rrggbb の HSL 明度 L=(max+min)/2 を返す。色相/彩度に依らない。
export function hexLightness(hex: string): number {
  const r = Number.parseInt(hex.slice(1, 3), 16) / 255;
  const g = Number.parseInt(hex.slice(3, 5), 16) / 255;
  const b = Number.parseInt(hex.slice(5, 7), 16) / 255;
  return (Math.max(r, g, b) + Math.min(r, g, b)) / 2;
}

// パレットからムードを分類する。mood明示 > 雪 > 夜 > 夕 > 曇 > 昼。
// 既存20パレットは無改変でもここで既定ムードを得られる(後方互換)。
export function resolveMood(p: StagePalette): MoodId {
  if (p.mood) return p.mood;
  const floorL = hexLightness(p.floor);
  const skyL = hexLightness(p.sky);
  if (p.fogDensity >= 0.024 && floorL > 0.8) return 'snow';
  if (skyL < 0.22 || (p.emissiveAccent && p.lightIntensity < 0.9)) return 'night';
  const elevation = p.elevation ?? 35;
  if (elevation <= 16) return 'dusk';
  const turbidity = p.turbidity ?? 6;
  const rayleigh = p.rayleigh ?? 2;
  if (turbidity >= 9 && rayleigh < 1.2) return 'overcast';
  return 'day';
}

// tier 別の予算。low は完全ゲート(0=何も作らない)。
function particleBudget(tier: GraphicsQuality): number {
  // R12軽量化: サイズ/密度で視覚維持しつつ数を確定削減(high 1500→1100)
  return tier === 'high' ? 1100 : tier === 'medium' ? 800 : 0;
}

// ============================================================================
// GLSL 断片
// ============================================================================
const PARTICLE_VERT = /* glsl */ `
  attribute float aPhase;
  uniform float uTime;
  uniform float uFall;
  uniform vec2 uDrift;
  uniform float uBox;
  uniform vec3 uCamPos;
  uniform float uSize;
  uniform float uPulse;
  varying float vDepth;
  varying float vPhase;
  void main() {
    vPhase = aPhase;
    vec3 wpos = position;
    wpos.y -= mod(uFall * uTime + aPhase * uBox, uBox);
    wpos.x += uDrift.x * sin(uTime * 0.7 + aPhase * 6.2831);
    wpos.z += uDrift.y * cos(uTime * 0.9 + aPhase * 6.2831);
    vec3 rel = mod((wpos - uCamPos) + uBox * 0.5, uBox) - uBox * 0.5;
    vec3 world = uCamPos + rel;
    vec4 mv = modelViewMatrix * vec4(world, 1.0);
    vDepth = -mv.z;
    gl_Position = projectionMatrix * mv;
    gl_PointSize = clamp(uSize * (300.0 / max(-mv.z, 1.0)), 1.0, uSize);
    // 蛍は地面の近くだけ。空に浮くと画面のごみに見える
    if (uPulse > 1.5 && world.y > 2.6) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uFogDensity;
  uniform float uTime;
  uniform float uPulse;
  varying float vDepth;
  varying float vPhase;
  void main() {
    float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5));
    float fog = uFogDensity * vDepth;
    a *= exp(-fog * fog);
    a *= uOpacity;
    if (uPulse > 0.5 && uPulse < 1.5) {
      a *= 0.5 + 0.5 * sin(uTime * 6.0 + vPhase * 6.2831); // ember 明滅
    } else if (uPulse > 1.5) {
      a *= 0.3 + 0.7 * abs(sin(uTime * 1.2 + vPhase * 6.2831)); // firefly パルス
    }
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
  }
`;

interface ParticleSpec {
  color: string;
  fall: number;
  drift: [number, number];
  additive: boolean;
  size: number;
  opacity: number;
  pulse: number;
  box: number;
}

const PARTICLE_SPECS: Record<Exclude<ParticleKind, 'none'>, ParticleSpec> = {
  snow: { color: '#eef4ff', fall: 1.5, drift: [0.5, 0.4], additive: false, size: 5, opacity: 0.8, pulse: 0, box: 40 },
  dust: { color: '#b8b0a2', fall: 0.15, drift: [0.2, 0.2], additive: false, size: 4, opacity: 0.45, pulse: 0, box: 60 },
  ember: { color: '#ff8a3c', fall: -0.4, drift: [0.3, 0.3], additive: true, size: 5, opacity: 0.9, pulse: 1, box: 40 },
  firefly: { color: '#c8ff6a', fall: 0.0, drift: [0.6, 0.6], additive: true, size: 5, opacity: 0.75, pulse: 2, box: 26 },
  // ⑥ゾンビ用: 溶岩の火の粉。emberより赤く強く、下から上へ舞い上がる(fall負=上昇)。
  // 加算+ember明滅(pulse=1)で溶岩の熱を表現。色は #ff3a12(全面赤グレードを避けるため点は小さめ)。
  lava: { color: '#ff3a12', fall: -0.5, drift: [0.35, 0.4], additive: true, size: 5, opacity: 0.95, pulse: 1, box: 40 },
  // ⑥ゾンビ用: 灰。暗い温グレーがゆっくり降る(fall正・低速)。非加算で沈む陰鬱なムード。
  ash: { color: '#4a443d', fall: 0.22, drift: [0.24, 0.2], additive: false, size: 4, opacity: 0.5, pulse: 0, box: 55 },
};

// ============================================================================
// Atmosphere — フィールドごとの映画的ムードを組み立てる非干渉レイヤ
// ============================================================================
export class Atmosphere {
  private readonly scene: THREE.Scene;
  private readonly palette: StagePalette;
  private readonly reduceMotion: boolean;
  private readonly rng: () => number;
  private readonly dpr: number;

  // dispose対象と毎フレーム更新対象
  private readonly objects: THREE.Object3D[] = [];
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly timeUniforms: Array<{ value: number }> = [];
  private particleCam: { value: THREE.Vector3 } | null = null;
  private time = 0;

  constructor(
    scene: THREE.Scene,
    renderer: THREE.WebGLRenderer,
    palette: StagePalette,
    mood: MoodId,
    tier: GraphicsQuality,
    reduceMotion: boolean,
    rng: () => number,
  ) {
    this.scene = scene;
    this.palette = palette;
    this.reduceMotion = reduceMotion;
    this.rng = rng;
    this.dpr = renderer.getPixelRatio();

    // low tier は完全ゲート: 何も生成しない(モバイル安全)
    if (tier === 'low') return;

    const preset = MOOD_PRESETS[mood];
    this.buildParticles(palette.particle ?? preset.particle, particleBudget(tier));
  }

  // ── 環境パーティクル: 単一 Points + GLSL 無限wrap。CPU更新はカメラ位置のみ ──
  private buildParticles(kind: ParticleKind, budget: number): void {
    if (kind === 'none') return;
    const count = Math.floor(budget * (this.palette.particleAmount ?? 0.6));
    if (count <= 0) return;
    const spec = PARTICLE_SPECS[kind];

    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = this.rng() * spec.box;
      positions[i * 3 + 1] = this.rng() * spec.box;
      positions[i * 3 + 2] = this.rng() * spec.box;
      phases[i] = this.rng();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.geometries.push(geo);

    const uTime = { value: 0 };
    const uCamPos = { value: new THREE.Vector3() };
    this.timeUniforms.push(uTime);
    this.particleCam = uCamPos;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uCamPos,
        uColor: { value: new THREE.Color(spec.color) },
        uOpacity: { value: spec.opacity },
        uFall: { value: spec.fall },
        uDrift: { value: new THREE.Vector2(spec.drift[0], spec.drift[1]) },
        uBox: { value: spec.box },
        uSize: { value: spec.size * this.dpr },
        uFogDensity: { value: this.palette.fogDensity },
        uPulse: { value: spec.pulse },
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: spec.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.materials.push(mat);

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.scene.add(points);
    this.objects.push(points);
  }

  update(dt: number, camPos: THREE.Vector3): void {
    if (!this.reduceMotion) this.time += dt;
    for (const u of this.timeUniforms) u.value = this.time;
    if (this.particleCam) this.particleCam.value.copy(camPos);
  }

  dispose(): void {
    for (const obj of this.objects) {
      this.scene.remove(obj);
      // InstancedMeshはinstanceMatrix等のGPUバッファをdispose()で明示解放する
      // (geo/matのdisposeだけでは残り、試合ごとにVRAMがリークする)
      if (obj instanceof THREE.InstancedMesh) obj.dispose();
    }
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    this.objects.length = 0;
    this.geometries.length = 0;
    this.materials.length = 0;
    this.timeUniforms.length = 0;
    this.particleCam = null;
  }
}
