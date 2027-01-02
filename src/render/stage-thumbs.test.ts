import { describe, expect, it, vi } from 'vitest';
import { STAGES } from '../game/stages';
import { cancelPendingThumbs, requestStageThumb, staticStageThumbUrl, STATIC_STAGE_THUMB_IDS } from './stage-thumbs';

const files = Object.keys(import.meta.glob('../../public/assets/stage-thumbs/*.webp', { query: '?url' }));

describe('ステージの絵', () => {
  it('全ステージに実在する絵がある', () => {
    expect(STATIC_STAGE_THUMB_IDS.size).toBe(STAGES.length);
    for (const stage of STAGES) {
      expect(staticStageThumbUrl(stage.id)).toMatch(new RegExp(`/assets/stage-thumbs/${stage.id}\\.webp$`));
      expect(files).toContain(`../../public/assets/stage-thumbs/${stage.id}.webp`);
    }
    expect(staticStageThumbUrl('unknown')).toBeNull();
  });

  it('img を画面へ足し終わってから渡し、出撃したら渡さない', async () => {
    const cb = vi.fn();
    requestStageThumb(STAGES[0]!, cb);
    expect(cb).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(cb).toHaveBeenCalledTimes(1);

    requestStageThumb(STAGES[0]!, cb);
    cancelPendingThumbs();
    await Promise.resolve();
    expect(cb).toHaveBeenCalledTimes(1);
  });
});
