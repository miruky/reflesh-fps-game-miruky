import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { useComparedShadow } from './shadow-compare';

describe('useComparedShadow', () => {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;

  it('three の読み方を差し替えられている(three を上げて形が変わったら、ここで気付く)', () => {
    expect(chunk).toContain('uniform SHADOW_SAMPLER directionalShadowMap[');
    expect(chunk).toContain('float getShadow( SHADOW_SAMPLER shadowMap,');
    const branch = chunk.slice(chunk.indexOf('#if defined( SHADOWMAP_TYPE_PCF )\n'), chunk.indexOf('#elif defined( SHADOWMAP_TYPE_PCF_SOFT )'));
    expect(branch.match(/texture\(/g)).toHaveLength(4);
    expect(branch).not.toContain('texture2DCompare');
  });

  it('2回掛けても、知らない形が来ても、そのまま返す', () => {
    expect(useComparedShadow(chunk)).toBe(chunk);
    expect(useComparedShadow('float getShadow() {}')).toBe('float getShadow() {}');
  });

  it('端数の付いた2回の読み取りが、PCFSoft の4つの重みと同じ平均になる', () => {
    const lit = [0.1, 0.9, 0.3, 0.6];
    const linear = (at: number): number => {
      const i = Math.min(2, Math.floor(at));
      return lit[i]! + (lit[i + 1]! - lit[i]!) * (at - i);
    };
    for (const f of [0, 0.25, 0.5, 0.99]) {
      const soft = (1 - f) * lit[0]! + lit[1]! + lit[2]! + f * lit[3]!;
      const w0 = 2 - f;
      const w1 = 1 + f;
      expect(w0 * linear(1 + 1 / w0 - 1) + w1 * linear(1 + f / w1 + 1)).toBeCloseTo(soft, 6);
    }
  });
});
