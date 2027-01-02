import { describe, expect, it } from 'vitest';
import { STAGES } from '../../game/stages';
import { SURFACE_IDS } from './contract';
import { MAX_SURFACES, resolveSurface, surfacesFor } from './surface-set';
import { STAGE_ART_IDS, stageArtFor } from './stage-art';

const textures = Object.keys(import.meta.glob('../../../public/assets/world/tex/*.webp', { query: '?url' })).map((path) =>
  path.slice(path.lastIndexOf('/') + 1),
);

describe('ステージの材質', () => {
  it('全ステージに美術の決めごとがある', () => {
    for (const stage of STAGES) expect(STAGE_ART_IDS).toContain(stage.id);
    expect(stageArtFor({ id: 'gen-snow-12' }).ground.surface).toBe('snow');
    expect(stageArtFor({ id: 'gen-snow-12' }).stageId).toBe('gen-snow-12');
  });

  it('画像が全種類そろっている', () => {
    for (const id of SURFACE_IDS) {
      expect(textures).toContain(`${id}_c.webp`);
      expect(textures).toContain(`${id}_d.webp`);
    }
  });

  it('枠に収まり、読んでいない質感は必ず読んだ物で代わる', () => {
    for (const stage of STAGES) {
      const art = stageArtFor(stage);
      const loaded = surfacesFor(art);
      expect(loaded.length).toBeLessThanOrEqual(MAX_SURFACES);
      for (const slot of [art.ground, art.groundAlt, art.road, art.wall, art.wallAlt, art.trim, art.roof]) {
        expect(loaded).toContain(slot.surface);
      }
      for (const id of SURFACE_IDS) expect(loaded).toContain(resolveSurface(id, loaded));
    }
  });
});
