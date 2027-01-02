import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BoxSpec } from '../../game/stage';
import { STAGES } from '../../game/stages';
import { findRoads } from './ground-map';
import { SKY_IMAGES } from './sky-table';
import { stageArtFor } from './stage-art';
import { rainyLight, stageLightFor, STAGE_LIGHT_IDS } from './stage-light';
import { bakeLamps, lampsFromGlow, rasterizeStage } from './stage-map';
import { surfacesFor } from './surface-set';
import { sunLightColor } from './world-light';

const MB = 1024 * 1024;
// node:fs の型が無いので、data URL の長さから大きさを求める
const files = import.meta.glob<string>('../../../public/assets/world/{tex,sky}/*.webp', { query: '?inline', import: 'default', eager: true });
const size = (path: string): number => {
  const url = files[`../../../public/assets/world/${path}.webp`];
  if (!url) throw new Error(path);
  return (url.length - url.indexOf(',') - 1) * 0.75;
};

describe('ステージの光', () => {
  it('全ステージに光の決めごとと空の画像がある', () => {
    for (const stage of STAGES) {
      expect(STAGE_LIGHT_IDS).toContain(stage.id);
      const { sky } = stageLightFor(stage);
      expect(SKY_IMAGES).toHaveProperty(sky);
      expect(size(`sky/${sky}`)).toBeLessThan(0.5 * MB);
    }
  });

  it('1面で読む画像は3MBに収まる', () => {
    for (const stage of STAGES) {
      const bytes = surfacesFor(stageArtFor(stage)).reduce((sum, id) => sum + size(`tex/${id}_c`) + size(`tex/${id}_d`), 0);
      const shared = size('tex/macro') + size('tex/wear') + size('tex/cutout');
      expect((bytes + shared + size(`sky/${stageLightFor(stage).sky}`)) / MB, stage.id).toBeLessThanOrEqual(3);
    }
  });

  it('雨の試合は路面が濡れ、晴れの面だけ日差しを弱める', () => {
    const clear = stageLightFor({ id: 'kunren' });
    const rain = rainyLight(clear);
    expect(rain.wet).toBeGreaterThanOrEqual(0.9);
    expect(rain.sky).toBe(clear.sky);
    expect(rain.sunPower).toBeLessThan(clear.sunPower);
    const night = stageLightFor({ id: 'yoichi' });
    expect(rainyLight(night).sunPower).toBe(night.sunPower);
  });

  it('太陽の色は一番強い成分が1のまま、白へ寄る', () => {
    const c = sunLightColor({ sun: '#ffbb8c' });
    expect(Math.max(c.r, c.g, c.b)).toBeCloseTo(1, 5);
    expect(c.b).toBeGreaterThan(new THREE.Color('#ffbb8c').b);
  });

  it('霧の断片を、空の色で消える作りに差し替えてある', () => {
    expect(THREE.ShaderChunk.fog_fragment).toContain('fogTint');
    expect(THREE.ShaderChunk.fog_pars_fragment).toContain('fogAmount');
  });
});

describe('ステージの地図', () => {
  const box = (x: number, z: number, w: number, d: number, h: number, y = h / 2): BoxSpec => ({ x, y, z, w, h, d, color: 0 }) as unknown as BoxSpec;
  // 左右に建物が並び、真ん中に幅24mの通りがある
  const street = [box(-32, 0, 40, 90, 8), box(32, 0, 40, 90, 8)];

  it('壁ぎわほど空が見えず、屋根の下は天井の高さが入る', () => {
    const grid = rasterizeStage([...street, box(0, 30, 12, 12, 0.4, 4)], 100, 128);
    const at = (x: number, z: number): number => Math.floor(((z + grid.span / 2) / grid.span) * 128) * 128 + Math.floor(((x + grid.span / 2) / grid.span) * 128);
    expect(grid.solid[at(-32, 0)]).toBe(1);
    expect(grid.open[at(0, 0)]!).toBeGreaterThan(grid.open[at(-11, 0)]!);
    expect(grid.ceiling[at(0, 30)]).toBeCloseTo(3.8, 5);
  });

  it('建物の間を通り抜ける帯を道にする', () => {
    const grid = rasterizeStage(street, 100, 128);
    const roads = findRoads(grid, grid.tall, 100).filter((road) => road.axis === 'z');
    expect(roads.length).toBeGreaterThan(0);
    for (const road of roads) expect(Math.abs(road.center) + road.half).toBeLessThanOrEqual(13);
  });

  it('灯りは壁の向こうへ漏れない', () => {
    const grid = rasterizeStage([box(0, 0, 1.5, 60, 8)], 60, 128);
    const baked = bakeLamps(grid, [{ x: 4, y: 2.5, z: 0, power: 1 }]);
    const at = (x: number): number => baked[64 * 128 + Math.floor(((x + grid.span / 2) / grid.span) * 128)]!;
    expect(at(4)).toBeGreaterThan(0.5);
    expect(at(-5)).toBeLessThan(0.02);
  });

  it('低い所の光る面だけが、地面の灯りになる', () => {
    const low = new THREE.PlaneGeometry(1, 1).translate(5, 2, 0);
    const high = new THREE.PlaneGeometry(1, 1).translate(5, 20, 0);
    const spots = lampsFromGlow(low);
    expect(spots).toHaveLength(1);
    expect(spots[0]!.x).toBeCloseTo(5, 1);
    expect(lampsFromGlow(high)).toHaveLength(0);
  });
});
