import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { installHeadlessDom } from '../../game/headless-match';
import { createProgramSamples } from '../../game/program-samples';
import { POINT_LIGHT_SLOTS } from '../light-slots';
import { COMPARED_SHADOW } from '../shadow-compare';
import { warmMatchPrograms } from './program-warmup';

interface Asked {
  readonly materials: string[];
  readonly lights: number;
  readonly shadow: THREE.ShadowMapType;
}

async function warm(stopAfter = Infinity): Promise<{ asked: Asked[]; renderer: THREE.WebGLRenderer }> {
  const asked: Asked[] = [];
  const renderer = {
    shadowMap: { type: THREE.PCFSoftShadowMap },
    getContext: () => ({ getExtension: () => null, getParameter: () => '' }),
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    setRenderTarget: () => undefined,
    compileAsync: (node: THREE.Object3D, _camera: THREE.Camera, scene: THREE.Scene) => {
      const materials: string[] = [];
      node.traverse((o) => { if (o instanceof THREE.Mesh) materials.push((o.material as THREE.Material).name); });
      asked.push({ materials, lights: scene.children.filter((l) => l instanceof THREE.PointLight).length, shadow: renderer.shadowMap.type });
      return Promise.resolve(node);
    },
  } as unknown as THREE.WebGLRenderer;
  const samples = createProgramSamples([]);
  await warmMatchPrograms({
    renderer, stage: { id: 'kunren' }, tier: 'medium', reduceMotion: false, samples: samples.root, pcss: false, stopped: () => asked.length >= stopAfter,
  });
  samples.dispose();
  return { asked, renderer };
}

describe('メニューで試合のシェーダーを作っておく', () => {
  beforeAll(installHeadlessDom);

  it('地面、建物、小物、兵士、銃と手、演出、後処理までを、試合と同じ明かりと影の種類で頼む', async () => {
    const { asked, renderer } = await warm();
    const names = new Set(asked.flatMap((a) => a.materials));
    for (const name of ['world:ground', 'world:opaque', 'world:props', 'world:leaves', 'world:decals', 'soldier', 'soldier-fade', 'hibana:muzzle-flash']) {
      expect(names, name).toContain(name);
    }
    expect(asked.length).toBeGreaterThan(50);
    expect(asked[0]!.lights).toBe(POINT_LIGHT_SLOTS);
    expect(new Set(asked.map((a) => a.shadow))).toEqual(new Set([COMPARED_SHADOW]));
    expect(renderer.shadowMap.type).toBe(THREE.PCFSoftShadowMap);
  });

  it('出撃が始まったら、残りは頼まない', async () => {
    expect((await warm(3)).asked).toHaveLength(3);
  });
});
