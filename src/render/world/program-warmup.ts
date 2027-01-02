import * as THREE from 'three';
import { idleTurn } from '../../core/idle-build';
import type { GraphicsQuality } from '../../core/settings';
import type { StageDef } from '../../game/stage';
import { isPcssPatched, patchPcss, unpatchPcss } from '../pcss';
import { POINT_LIGHT_SLOTS } from '../light-slots';
import { EmperorFx } from '../emperor/fx';
import { BladeFx } from '../emperor/view-fx';
import { CombatFx } from '../fx/combat-fx';
import { MuzzleFlash } from '../fx/muzzle-flash';
import { createGradePass } from '../grade';
import { BloomPass, SmaaOutputPass } from '../post-chain';
import { PostFXPass } from '../postfx';
import { isMergedPostRendererLabel, rendererLabel } from '../render-budget';
import { COMPARED_SHADOW } from '../shadow-compare';
import { createCrowdDepthMaterial, PoseTexture } from '../skinned-crowd';
import { createSoldierMaterial, type SoldierPack } from '../soldier-model';
import { sharedViewMaterials } from '../viewmodel';
import { contactMaterial, glowMaterial } from './build-world';
import { decalMaterial } from './decals';
import { groundMaterial } from './ground';
import { sampleWorldMaterials } from './materials';
import { createPropMaterials } from './props-material';
import { propThemeFor } from './props-themes';
import { blankEnvironment, skyShader } from './sky';
import { stageArtFor } from './stage-art';
import { stageLightFor } from './stage-light';
import type { SurfaceSet } from './surface-set';
import { grassMaterial, hasGrass } from './vegetation';
import { wireMaterial } from './wires';

export interface StageProgramOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly stage: Pick<StageDef, 'id'>;
  readonly tier: GraphicsQuality;
  readonly reduceMotion: boolean;
  /** 試合中に出る物の見本(createProgramSamples) */
  readonly samples: THREE.Object3D;
  /** PCSS の影を使うか */
  readonly pcss: boolean;
  /** 出撃が始まった。残りは試合側がまとめて頼む */
  stopped(): boolean;
}

/**
 * 出撃で使うシェーダーを、メニューの待ち時間に1本ずつ作る。まとめて頼むと、その間に画面を切り替えた時に、
 * 新しく要る1本が前の全部を待って止まる。作った物は keepPrograms が持ち続けるので、見本は捨ててよい。
 * ここの条件(明かりの数、霧、映り込み、描画先)が試合とずれると、別のシェーダーになって無駄になる。
 */
export async function warmMatchPrograms(options: StageProgramOptions): Promise<void> {
  const { renderer } = options;
  const lights = (): THREE.Scene => {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight();
    sun.castShadow = true;
    scene.add(new THREE.HemisphereLight(), sun);
    for (let i = 0; i < POINT_LIGHT_SLOTS; i += 1) scene.add(new THREE.PointLight());
    return scene;
  };
  const world = lights();
  world.fog = new THREE.FogExp2(0, 0.01);
  world.environment = blankEnvironment();
  const camera = new THREE.PerspectiveCamera();
  // low は後処理を通さず、画面へ直接描く
  const target = options.tier === 'low' ? null : new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const { nodes, depths, dispose } = sampleNodes(options);
  const shadows = lights();
  const jobs: (readonly [THREE.Object3D, THREE.Scene, THREE.WebGLRenderTarget | null])[] = [
    ...nodes.map((node) => [node, world, target] as const),
    ...depths.map((node) => [node, shadows, target] as const),
    ...keptEffects(options).map((node) => [node, world, target] as const),
    ...(options.tier === 'low' ? [] : keptPost(renderer)).map(([material, to]) => [new THREE.Mesh(new THREE.BufferGeometry(), material), new THREE.Scene(), to] as const),
  ];
  try {
    for (const [node, scene, to] of jobs) {
      await idleTurn();
      if (options.stopped()) return;
      const before = renderer.getRenderTarget();
      const face = renderer.getActiveCubeFace();
      const shadowType = renderer.shadowMap.type;
      // 影の読み方も Match と同じにする
      const patch = options.pcss && !isPcssPatched();
      if (patch) patchPcss();
      renderer.shadowMap.type = options.pcss ? THREE.BasicShadowMap : COMPARED_SHADOW;
      renderer.setRenderTarget(to);
      const made = renderer.compileAsync(node, camera, scene);
      renderer.setRenderTarget(before, face);
      if (patch) unpatchPcss();
      renderer.shadowMap.type = shadowType;
      await made.catch(() => undefined);
    }
  } finally {
    dispose();
    target?.dispose();
  }
}

// 自前のシェーダーは、それを使う材質が全部捨てられるとプログラムも消える。見本を持ち続けて残す
let effects: { root: THREE.Scene; skies: Set<string> } | null = null;

function keptEffects({ stage, tier, reduceMotion }: StageProgramOptions): THREE.Object3D[] {
  if (!effects) {
    const root = new THREE.Scene();
    new CombatFx(root);
    new EmperorFx(root, reduceMotion);
    root.add(new BladeFx().group, new MuzzleFlash().mesh);
    effects = { root, skies: new Set() };
  }
  const light = stageLightFor(stage);
  const sky = skyShader(light, tier);
  const key = Object.keys(sky.defines!).join();
  if (!effects.skies.has(key)) {
    effects.skies.add(key);
    effects.root.add(new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({ ...sky, uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog) })));
  }
  return effects.root.children;
}

let post: [THREE.Material, THREE.WebGLRenderTarget | null][] | null = null;

/** 後処理の段。Match.buildComposer と同じ組み合わせにする */
function keptPost(renderer: THREE.WebGLRenderer): [THREE.Material, THREE.WebGLRenderTarget | null][] {
  if (post) return post;
  const buffer = new THREE.WebGLRenderTarget(8, 8, { type: THREE.HalfFloatType });
  const bloom = new BloomPass(new THREE.Vector2(8, 8), 0.5, 0.4, 0.9);
  const grade = createGradePass({ tint: [1, 1, 1], contrast: 1, saturation: 1, vignette: 0.2, vignetteR: 0.92, grain: 0.025, chroma: 0 }, { width: 8, height: 8 });
  const postfx = new PostFXPass();
  const merged = isMergedPostRendererLabel(rendererLabel(renderer)) ? new SmaaOutputPass(8, 8) : null;
  if (merged) {
    grade.bloom = bloom.detach();
    grade.target = merged.input;
    merged.attachPostfx(postfx);
  }
  post = [bloom.prewarm(), grade.prewarm(buffer), merged?.prewarm(buffer) ?? [], postfx.prewarm()].flat() as typeof post & object;
  return post;
}

function sampleNodes(options: StageProgramOptions): { nodes: THREE.Object3D[]; depths: THREE.Object3D[]; dispose(): void } {
  const { stage, tier, reduceMotion, samples } = options;
  const art = stageArtFor(stage);
  const detailed = tier !== 'low';
  const texture = new THREE.Texture();
  const shape = (colors: 0 | 3 | 4): THREE.BufferGeometry => {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    if (colors) geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(24 * colors), colors));
    return geometry;
  };
  const plain = shape(0), rgb = shape(3), rgba = shape(4);
  const surfaces = { data: detailed ? {} : null, uniforms: {} } as unknown as SurfaceSet;
  const props = createPropMaterials(
    detailed, texture, propThemeFor(stage.id).weather, reduceMotion,
  );
  const pack = { color: texture, normal: texture, mask: texture } as unknown as SoldierPack;
  const poses = new PoseTexture(1, 1);
  const soldierUniforms = { uSoldierLook: { value: new THREE.Vector2() }, uSoldierPalette: { value: texture }, uSoldierMask: { value: texture } };
  const [opaque, cutout, window] = sampleWorldMaterials(surfaces, art);
  const meshes: [THREE.Material, THREE.BufferGeometry, ('crowd' | 'tinted')?][] = [
    [groundMaterial(surfaces, {}), plain], [opaque!, rgb], [cutout!, rgb], [window!, plain], [props.solid, plain], [props.leaf, plain],
    [decalMaterial(texture, 0), plain],
    ...(hasGrass(tier, propThemeFor(stage.id).grass) ? [[grassMaterial({}), plain] as [THREE.Material, THREE.BufferGeometry]] : []),
    [createSoldierMaterial(pack, poses, soldierUniforms, false), plain, 'crowd'],
    [createSoldierMaterial(pack, poses, soldierUniforms, true), plain, 'crowd'],
    [new THREE.MeshStandardMaterial({ roughness: 0.9 }), plain, 'tinted'],
    [glowMaterial(), rgb], [contactMaterial(), rgba], ...(detailed ? [[wireMaterial(), rgb] as [THREE.Material, THREE.BufferGeometry]] : []),
  ];
  // 影の地図は、材質の面の向きと絵を写した深度の材質で描かれる
  const crowdDepth = createCrowdDepthMaterial(poses, 'soldier', { value: 0 });
  crowdDepth.side = THREE.BackSide;
  crowdDepth.map = texture;
  const solidDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.BackSide });
  const depths: typeof meshes = [[solidDepth, plain], [props.leafDepth, plain], [crowdDepth, plain, 'crowd']];
  const node = ([material, geometry, kind]: (typeof meshes)[number]): THREE.Object3D => {
    if (!kind) return new THREE.Mesh(geometry, material);
    const mesh = new THREE.InstancedMesh(geometry, material, 1);
    if (kind === 'tinted') mesh.setColorAt(0, new THREE.Color());
    return mesh;
  };
  return {
    nodes: [...meshes.map(node), ...sharedViewMaterials().map((material) => new THREE.Mesh(rgb, material)), ...samples.children],
    depths: depths.map(node),
    dispose(): void {
      for (const [material] of [...meshes, ...depths]) material.dispose();
      props.dispose();
      for (const geometry of [plain, rgb, rgba]) geometry.dispose();
      for (const t of [texture, poses.texture]) t.dispose();
    },
  };
}
