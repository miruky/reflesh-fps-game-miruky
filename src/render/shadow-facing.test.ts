import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { skipShadowOnAwayFaces } from './shadow-facing';

describe('skipShadowOnAwayFaces', () => {
  const patched = THREE.ShaderChunk.lights_fragment_begin;

  it('読み込んだ時点で、平行光の影だけに向きの条件が入っている', () => {
    expect(patched).toContain('receiveShadow && SUN_SIDE ) ? getShadow( directionalShadowMap[ i ]');
    expect(patched.match(/&& SUN_SIDE/g)).toHaveLength(1);
    expect(patched.match(/#define SUN_SIDE/g)).toHaveLength(2);
  });

  it('2回かけても増えず、知らない形のチャンクには触らない', () => {
    expect(skipShadowOnAwayFaces(patched)).toBe(patched);
    expect(skipShadowOnAwayFaces('void main() {}')).toBe('void main() {}');
  });
});
