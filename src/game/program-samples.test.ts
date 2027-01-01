import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { emptyProfile } from './progression';
import { createProgramSamples, reachableCamos } from './program-samples';

describe('reachableCamos: この試合で手にしうる迷彩', () => {
  const profile = emptyProfile();

  it('ゾンビでは鍛神の3段を必ず含む', () => {
    expect(reachableCamos({ mode: 'zombie', primaryId: 'kaede-ar', secondaryId: 'kawasemi-pistol' }, profile))
      .toEqual(expect.arrayContaining(['pap1', 'pap2', 'pap3']));
  });

  it('迷彩を付けていない対戦では何も作らない', () => {
    expect(reachableCamos({ mode: 'tdm', primaryId: 'kaede-ar', secondaryId: 'kawasemi-pistol' }, profile)).toEqual([]);
  });
});

describe('createProgramSamples', () => {
  it('片付けるとシーンから消え、材質も全部解放する', () => {
    const scene = new THREE.Scene();
    const samples = createProgramSamples(['pap1']);
    scene.add(samples.root);
    let left = 0;
    samples.root.traverse((node) => {
      const material = (node as THREE.Mesh).material as THREE.Material | undefined;
      if (!material) return;
      left += 1;
      material.addEventListener('dispose', () => { left -= 1; });
    });
    expect(left).toBeGreaterThan(10);
    samples.dispose();
    expect(left).toBe(0);
    expect(scene.children).toHaveLength(0);
  });
});
