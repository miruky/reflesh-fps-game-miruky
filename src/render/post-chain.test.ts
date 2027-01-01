import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGradePass } from './grade';
import { BloomPass, SmaaOutputPass } from './post-chain';
import { PostFXPass } from './postfx';
import mainSource from '../main.ts?raw';

const grade = {
  tint: [1, 1, 1] as [number, number, number],
  contrast: 1,
  saturation: 1,
  vignette: 0.1,
  vignetteR: 0.8,
  grain: 0.01,
  chroma: 0.2,
};

class ScenePass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
  }
  override render(): void {}
}

function build(merge = true) {
  let target: THREE.WebGLRenderTarget | null = null;
  const draws: { material: string; target: THREE.WebGLRenderTarget | null }[] = [];
  const renderer = {
    toneMappingExposure: 1.2,
    autoClear: true,
    outputColorSpace: THREE.SRGBColorSpace,
    toneMapping: THREE.NeutralToneMapping,
    getClearColor: () => {},
    getClearAlpha: () => 1,
    setClearColor: () => {},
    clear: () => {},
    getPixelRatio: () => 1,
    getSize: (v: THREE.Vector2) => v.set(1280, 720),
    getRenderTarget: () => target,
    setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
      target = rt;
    },
    render: (mesh: THREE.Mesh) => {
      draws.push({ material: (mesh.material as THREE.Material).name, target });
    },
  } as unknown as THREE.WebGLRenderer;
  const composer = new EffectComposer(renderer);
  const bloom = new BloomPass(new THREE.Vector2(1280, 720), 0.5, 0.4, 0.9);
  const color = createGradePass(grade, { width: 1280, height: 720 });
  const output = new SmaaOutputPass(1280, 720);
  const postfx = new PostFXPass();
  if (merge) {
    color.bloom = bloom.detach();
    color.target = output.input;
    output.attachPostfx(postfx);
  }
  postfx.setParams({
    vigInner: 0.95,
    vigOuter: 1,
    grain: 0,
    aberration: 0,
    desat: 0,
    hitPulse: 0,
    hitTint: [1, 0.3, 0.3],
    enabled: false,
  });
  const rest = merge ? [output] : [new SMAAPass(1280, 720), new OutputPass()];
  for (const pass of [new ScenePass(), bloom, color, ...rest, postfx]) composer.addPass(pass);
  const frame = () => {
    draws.length = 0;
    composer.render(0.016);
    return draws.filter((d) => d.target === null || d.target.width === 1280);
  };
  return { composer, color, output, postfx, frame };
}

describe('後処理の描画のまとめ', () => {
  beforeEach(() => {
    vi.stubGlobal('Image', class {});
  });

  it('普段はフル解像の描画が3回だけで、最後が画面へ出る', () => {
    const { composer, output, frame } = build();
    const before = composer.readBuffer;
    const draws = frame();
    expect(draws.map((d) => d.material)).toEqual(['HibanaGrade', 'SmaaEdges', 'SmaaOutput']);
    expect(draws[0]?.target).toBe(output.input);
    expect(draws[2]?.target).toBeNull();
    expect(composer.readBuffer).toBe(before);
  });

  it('まとめない環境では three の段をそのまま通す(bloomの加算、グレード、SMAA 3段、Output)', () => {
    const { color, frame } = build(false);
    expect(frame()).toHaveLength(6);
    expect(color.material.defines).not.toHaveProperty('USE_BLOOM');
  });

  it('隣の画素を読まない PostFX は SMAA+Output にまとめ、色収差やぼかしが要る時だけ別に描く', () => {
    const { postfx, frame } = build();
    postfx.enabled = true;
    postfx.setSuppress(0.8);
    expect(frame().map((d) => d.material)).toEqual(['HibanaGrade', 'SmaaEdges', 'SmaaOutputPostFX']);
    for (const set of [
      () => postfx.setHitPulse(0.5),
      () => postfx.setCombat(0, 0, 1, 0.4, 1),
      () => postfx.setCinema(0.5),
    ]) {
      postfx.setHitPulse(0);
      postfx.setCombat(0, 0, 1, 0, 1);
      postfx.setCinema(0);
      set();
      const draws = frame();
      expect(draws).toHaveLength(4);
      expect(draws[2]).toMatchObject({ material: 'SmaaOutput' });
      expect(draws[2]?.target).not.toBeNull();
      expect(draws[3]?.target).toBeNull();
    }
  });

  it('DOF が動くコマだけ、グレードは composer の中間バッファへ渡す', () => {
    const { color, output, frame } = build();
    const dof = new ScenePass();
    color.reader = dof;
    dof.enabled = true;
    expect(frame()[0]?.target).not.toBe(output.input);
    dof.enabled = false;
    expect(frame()[0]?.target).toBe(output.input);
  });

  it('解像度の変更に全部の描画先が追従する', () => {
    const { composer, output } = build();
    composer.setPixelRatio(0.5);
    expect([output.input.width, output.input.height]).toEqual([640, 360]);
    expect([output.edgesRT.width, output.edgesRT.height]).toEqual([640, 360]);
  });

  it('SmaaOutput に書いた表示の変換が main.ts の設定と一致している', () => {
    expect(mainSource).toContain('renderer.toneMapping = THREE.NeutralToneMapping');
    expect(mainSource).toContain('renderer.outputColorSpace = THREE.SRGBColorSpace');
  });
});
