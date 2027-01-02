import * as THREE from 'three';
import type { GraphicsQuality } from '../../core/settings';
import { decodeAhead, holdImages } from '../../core/prefetch';
import type { GradeParams, StageDef, StageLayout } from '../../game/stage';
import type { StageArt } from './contract';
import { cutoutSheet } from './cutout';
import { createGround, groundAlbedo, wearSheet, type Ground } from './ground';
import { createWorldMaterials, type WorldMaterialKit } from './materials';
import { loadSheet, requestCopyProgram } from './props-material';
import { warmSheets } from './shared-sheet';
import { envBakerFor, hasParkedSky, skyImage, StageSky, warmSky } from './sky';
import { stageArtFor } from './stage-art';
import { rainyLight, stageLightFor, type StageLight } from './stage-light';
import { lampsFromGlow, StageMap } from './stage-map';
import { hasParkedSurfaces, packProgramsFor, surfaceImages, warmSurfaces } from './surface-set';
import { applyLamps, applyStageLight, type AppliedLight } from './world-light';

export interface StageLookOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly tier: GraphicsQuality;
  readonly stage: StageDef;
  readonly layout: Pick<StageLayout, 'boxes'>;
  readonly reduceMotion: boolean;
  readonly rain: boolean;
}

/** ステージの材質、地面、空、光をまとめて持つ。試合ごとに作って dispose する */
export class StageLook {
  readonly art: StageArt;
  readonly light: StageLight;
  readonly sunDir: THREE.Vector3;
  readonly kit: WorldMaterialKit;
  readonly map: StageMap;
  readonly ground: Ground;
  readonly sky: StageSky;
  readonly applied: AppliedLight;
  /** 画像が全部そろったら解決する。試合を見せる前に待つ */
  readonly ready: Promise<void>;

  constructor(options: StageLookOptions) {
    const { renderer, tier, stage, layout } = options;
    const art = stageArtFor(stage);
    const light = options.rain ? rainyLight(stageLightFor(stage)) : stageLightFor(stage);
    this.art = art;
    this.light = light;
    this.sunDir = stageSunDir(stage, light);
    this.applied = applyStageLight(light, this.sunDir, groundAlbedo(art));
    applyLamps(light, art.windowGlow);
    this.map = new StageMap(layout, stage.size, light, art.litWindows, stage.seed);
    this.kit = createWorldMaterials({ renderer, tier, art, wetness: light.wet, lamp: light.lamp });
    this.ground = createGround({
      renderer, art, layout, stageSize: stage.size, seed: stage.seed, surfaces: this.kit.surfaces, stageMap: this.map, wet: light.wet,
    });
    this.sky = new StageSky({
      renderer, tier, light, sunDir: this.sunDir, ground: this.applied.hemiGround, reduceMotion: options.reduceMotion,
      macro: this.kit.surfaces.macro,
    });
    this.ready = Promise.all([this.kit.ready, this.ground.ready, this.sky.ready]).then(() => undefined);
  }

  /** 仕上げの色。周辺減光とざらつきは、敵を見落とさない程度に全ステージ共通で薄く掛ける */
  get grade(): GradeParams {
    const { tint, contrast, saturation } = this.light;
    return { tint: [...tint], contrast, saturation, vignette: 0.2, vignetteR: 0.92, grain: 0.025, chroma: 0 };
  }

  /** 建物に付いた光る物の周りも照らす。建物を組み立てた後に1回だけ呼ぶ */
  lightFrom(glow: THREE.BufferGeometry): void {
    this.map.setLamps([...this.map.lamps, ...lampsFromGlow(glow)]);
  }

  update(dt: number): void {
    this.sky.update(dt);
  }

  /** 描画先を失って戻った後に呼ぶ */
  restore(): Promise<void> {
    return this.kit.surfaces.reload();
  }

  dispose(): void {
    this.sky.dispose();
    this.ground.dispose();
    this.map.dispose();
    this.kit.dispose();
  }
}

export function stageSunDir(stage: Pick<StageDef, 'palette'>, light: StageLight): THREE.Vector3 {
  const elevation = light.elevation ?? stage.palette.elevation ?? 35;
  const azimuth = light.azimuth ?? stage.palette.azimuth ?? 170;
  return new THREE.Vector3().setFromSphericalCoords(
    1, THREE.MathUtils.degToRad(90 - elevation), THREE.MathUtils.degToRad(azimuth),
  );
}

function stageImages(stage: Pick<StageDef, 'id'>, tier: GraphicsQuality): [url: string, options: ImageBitmapOptions][] {
  return [...surfaceImages(stageArtFor(stage), tier), skyImage(stageLightFor(stage).sky, tier)];
}

/** 出撃を待つ間に、ステージの画像を先に取っておく */
export function prefetchStageLook(stage: Pick<StageDef, 'id'>, tier: GraphicsQuality): Promise<void> {
  return holdImages(stage.id, stageImages(stage, tier).map(([url]) => url));
}

/** 選んでいる場所の質感と空を、メニューのうちにGPUへ送っておく */
export async function warmStageLook(renderer: THREE.WebGLRenderer, stage: Pick<StageDef, 'id'>, tier: GraphicsQuality): Promise<void> {
  await warmSky(renderer, stageLightFor(stage).sky, tier);
  await warmSurfaces(renderer, tier, stageArtFor(stage));
  await warmSheets(renderer, [
    cutoutSheet(renderer), ...(tier === 'low' ? [] : [wearSheet(renderer)]), loadSheet(renderer, 'leaves.webp', tier), loadSheet(renderer, 'decals.webp', tier),
  ]);
}

/** 出撃を押したら、試合を組み立てるより先に呼ぶ。前の試合と同じ場所なら、質感は読み直さない */
export function decodeStageLook(renderer: THREE.WebGLRenderer, stage: Pick<StageDef, 'id'>, tier: GraphicsQuality): void {
  const art = stageArtFor(stage), { sky } = stageLightFor(stage);
  decodeAhead([
    ...(hasParkedSurfaces(renderer, tier, art) ? [] : surfaceImages(art, tier)),
    ...(hasParkedSky(sky, tier) ? [] : [skyImage(sky, tier)]),
  ]);
}

/** 試合の準備の途中で使う小さなシェーダーを、場面のシェーダーより先に頼む */
export function requestStagePrograms(renderer: THREE.WebGLRenderer): Promise<unknown> {
  return Promise.all([packProgramsFor(renderer).ready, requestCopyProgram(renderer).ready, envBakerFor(renderer).ready]);
}
