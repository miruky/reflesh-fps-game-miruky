// 帝王の演出が場面の明るさと色を一時的に変える所。素の値を覚えておき、終わったら戻す。
// 光の数や材質は変えないので、シェーダーの作り直しは起きない。
import * as THREE from 'three';
import type { EmperorEnv } from './fx';

type Uniform = { value: unknown };
type GradeUniforms = Partial<Record<'uTint' | 'uSat' | 'uContrast' | 'uVignette', Uniform>>;

export class EmperorEnvApplier {
  private lights: { light: THREE.Light; base: number }[] | null = null;
  private envBase = 1;
  private fogBase: THREE.Color | null = null;
  private grade: { tint: THREE.Vector3; sat: number; contrast: number; vignette: number } | null = null;
  private gradeUniforms: GradeUniforms | null = null;
  private active = false;
  /** 暗くする量の倍率(夜の面は小さくする) */
  strength = 1;

  constructor(private readonly scene: THREE.Scene) {}

  /** 後処理のグレードの素の値を覚える(low は後処理が無いので呼ばれない) */
  bindGrade(uniforms: GradeUniforms): void {
    this.gradeUniforms = uniforms;
    this.grade = {
      tint: (uniforms.uTint!.value as THREE.Vector3).clone(),
      sat: uniforms.uSat!.value as number,
      contrast: uniforms.uContrast!.value as number,
      vignette: uniforms.uVignette!.value as number,
    };
  }

  apply(env: EmperorEnv): void {
    const neutral =
      Math.abs(env.light - 1) < 0.004 &&
      Math.abs(env.tint.r - 1) < 0.004 &&
      Math.abs(env.tint.g - 1) < 0.004 &&
      Math.abs(env.tint.b - 1) < 0.004 &&
      env.fogMix < 0.004 &&
      env.vignette < 0.004;
    if (neutral) {
      if (this.active) this.restore();
      return;
    }
    if (!this.active) this.capture();
    this.active = true;
    const dimmed = 1 - (1 - env.light) * this.strength;
    for (const { light, base } of this.lights!) light.intensity = base * dimmed;
    this.scene.environmentIntensity = this.envBase * dimmed;
    const fog = this.scene.fog;
    if (fog && this.fogBase) fog.color.copy(this.fogBase).lerp(env.fog, env.fogMix);
    const g = this.grade;
    const u = this.gradeUniforms;
    if (g && u) {
      // 色味は残しつつ、暗い面では落ち込みを浅くする
      const k = 0.4 + 0.6 * this.strength;
      (u.uTint!.value as THREE.Vector3).set(g.tint.x * (1 + (env.tint.r - 1) * k), g.tint.y * (1 + (env.tint.g - 1) * k), g.tint.z * (1 + (env.tint.b - 1) * k));
      u.uSat!.value = g.sat * env.saturation;
      u.uContrast!.value = g.contrast * env.contrast;
      u.uVignette!.value = g.vignette + env.vignette * this.strength;
    }
  }

  private capture(): void {
    // 試合の準備で天候が光量を直した後の値を、最初に使う時に覚える
    if (!this.lights) {
      this.lights = [];
      for (const node of this.scene.children) {
        if (node instanceof THREE.DirectionalLight || node instanceof THREE.HemisphereLight) {
          this.lights.push({ light: node, base: node.intensity });
        }
      }
      this.envBase = this.scene.environmentIntensity;
      this.fogBase = this.scene.fog ? this.scene.fog.color.clone() : null;
    }
  }

  restore(): void {
    this.active = false;
    for (const { light, base } of this.lights ?? []) light.intensity = base;
    if (this.lights) this.scene.environmentIntensity = this.envBase;
    if (this.scene.fog && this.fogBase) this.scene.fog.color.copy(this.fogBase);
    const g = this.grade;
    const u = this.gradeUniforms;
    if (g && u) {
      (u.uTint!.value as THREE.Vector3).copy(g.tint);
      u.uSat!.value = g.sat;
      u.uContrast!.value = g.contrast;
      u.uVignette!.value = g.vignette;
    }
  }
}
