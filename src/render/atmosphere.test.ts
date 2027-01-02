import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { BIOMES, generatePalette } from '../game/biomes';
import { STAGES } from '../game/stages';
import type { MoodId, StagePalette } from '../game/stage';
import {
  Atmosphere,
  resolveMood,
} from './atmosphere';

// 必須フィールドだけ与えて分類器の分岐を検証するためのパレット合成
function makePalette(over: Partial<StagePalette>): StagePalette {
  return {
    sky: '#bfe3ee',
    fog: '#c8e6e8',
    floor: '#7ba05f',
    wall: '#4e5f42',
    obstacle: '#96ad5a',
    accent: '#c94f36',
    lightColor: '#fff2cf',
    lightIntensity: 1.5,
    ambientIntensity: 0.85,
    fogDensity: 0.011,
    emissiveAccent: false,
    ...over,
  };
}

// 設計 適用マップに沿ってオーサリングした 30 ステージの期待ムード(回帰ロック)。
// z01-z10 は R16 ゾンビステージ(荒廃した溶岩/灰の戦域): z03/z09 は曇天、他は夜。
const STAGE_MOOD: Record<string, MoodId> = {
  kunren: 'day',
  souko: 'overcast',
  nakaniwa: 'day',
  kairou: 'overcast',
  kouwan: 'overcast',
  takadai: 'dusk',
  sakyuu: 'day',
  setsugen: 'snow',
  koushou: 'night',
  yoichi: 'night',
  okujou: 'day',
  saisekiba: 'overcast',
  chikurin: 'day',
  tanada: 'dusk',
  misaki: 'day',
  haieki: 'overcast',
  kyokoku: 'day',
  kohan: 'overcast',
  kuko: 'dusk',
  onsengai: 'dusk',
  z01: 'night',
  z02: 'night',
  z03: 'overcast',
  z04: 'night',
  z05: 'night',
  z06: 'night',
  z07: 'night',
  z08: 'night',
  z09: 'overcast',
  z10: 'night',
  renshujo: 'day',
};

const BIOME_MOOD: Record<string, MoodId> = {
  urban: 'day',
  industrial: 'overcast',
  desert: 'day',
  snow: 'snow',
  neon: 'night',
  verdant: 'day',
  harbor: 'overcast',
  dusk: 'dusk',
};

describe('resolveMood 分類の決定性', () => {
  it('明示ムードを最優先する', () => {
    const moods: MoodId[] = ['day', 'dusk', 'night', 'overcast', 'snow'];
    for (const m of moods) {
      expect(resolveMood(makePalette({ mood: m }))).toBe(m);
      // 明示ムードは他のシグナルを無視する(暗い空でも明示 day は day)
      expect(resolveMood(makePalette({ mood: m, sky: '#050508' }))).toBe(m);
    }
  });

  it('分類分岐: 雪 > 夜 > 夕 > 曇 > 昼', () => {
    // 雪: 深フォグ + 高明度の床
    expect(resolveMood(makePalette({ floor: '#f0f4f8', fogDensity: 0.03 }))).toBe('snow');
    // 夜(暗い空)
    expect(resolveMood(makePalette({ sky: '#101018', fogDensity: 0.02 }))).toBe('night');
    // 夜(発光アクセント + 低光量)
    expect(
      resolveMood(makePalette({ sky: '#556070', emissiveAccent: true, lightIntensity: 0.7 })),
    ).toBe('night');
    // 夕(低い太陽)
    expect(resolveMood(makePalette({ sky: '#a0b0c0', fogDensity: 0.01, elevation: 10 }))).toBe(
      'dusk',
    );
    // 曇(濁り高 + 青散乱低)
    expect(
      resolveMood(
        makePalette({ sky: '#889098', fogDensity: 0.015, elevation: 30, turbidity: 12, rayleigh: 1.0 }),
      ),
    ).toBe('overcast');
    // 昼(既定)
    expect(resolveMood(makePalette({ elevation: 50, turbidity: 4, rayleigh: 1.5 }))).toBe('day');
  });

  it('同じ入力で常に同じムード(純関数)', () => {
    for (const def of STAGES) {
      expect(resolveMood(def.palette)).toBe(resolveMood(def.palette));
    }
  });

  it('20ステージが 適用マップ通りのムードへ落ちる', () => {
    for (const def of STAGES) {
      expect(resolveMood(def.palette), def.id).toBe(STAGE_MOOD[def.id]);
    }
    // マップの網羅性(取りこぼし検出)
    expect(Object.keys(STAGE_MOOD).sort()).toEqual(STAGES.map((s) => s.id).sort());
  });

  it('mood未設定でもパレット値から既定ムードを導ける(後方互換)', () => {
    for (const def of STAGES) {
      const rest: StagePalette = { ...def.palette };
      delete rest.mood;
      const derived = resolveMood(rest);
      expect(['day', 'dusk', 'night', 'overcast', 'snow']).toContain(derived);
    }
  });

  it('8バイオームが 導出通りのムードへ落ちる(全シード決定的)', () => {
    for (const b of BIOMES) {
      for (const seed of [1, 7, 42, 1000, 65535]) {
        expect(resolveMood(generatePalette(mulberry32(seed), b)), b).toBe(BIOME_MOOD[b]);
      }
    }
  });
});

describe('Atmosphere API', () => {
  it('クラスとして export されている', () => {
    expect(typeof Atmosphere).toBe('function');
  });

  it('粒子だけを作り、遠景や建物は作らない', () => {
    const scene = new THREE.Scene();
    const atmosphere = new Atmosphere(
      scene,
      { getPixelRatio: () => 1 } as unknown as THREE.WebGLRenderer,
      makePalette({ particle: 'dust' }),
      'day',
      'medium',
      true,
      mulberry32(0x1234),
    );
    expect(scene.children.map((o) => o.type)).toEqual(['Points']);
    atmosphere.dispose();
    expect(scene.children).toHaveLength(0);
  });
});
