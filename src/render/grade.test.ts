import { describe, expect, it } from 'vitest';
import type { GradeParams } from '../game/stage';
import { createGradePass, GRADE_SHADER } from './grade';

const params: GradeParams = {
  tint: [1, 0.98, 0.95],
  contrast: 1.1,
  saturation: 1,
  vignette: 0.1,
  vignetteR: 0.8,
  grain: 0.01,
  chroma: 0,
};

describe('仕上げの色', () => {
  it('影や明部だけを別の色へ寄せない(画面全体に青緑の幕が掛かる原因だった)', () => {
    expect(GRADE_SHADER.fragmentShader).not.toContain('shadowMask');
    expect(GRADE_SHADER.fragmentShader).not.toContain('uTealOrange');
  });

  it('ステージの決めごとをそのまま渡し、reduceMotion ではざらつきを止める', () => {
    const pass = createGradePass(params, { reduceMotion: true });
    expect(pass.uniforms.uContrast?.value).toBe(1.1);
    expect(pass.uniforms.uTint?.value.toArray()).toEqual([1, 0.98, 0.95]);
    expect(pass.uniforms.uTime?.value).toBe(0);
    pass.dispose();
  });
});
