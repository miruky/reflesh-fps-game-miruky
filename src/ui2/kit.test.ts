import { describe, expect, it } from 'vitest';
import { CAMPAIGN } from '../game/campaign';
import { STAGES } from '../game/stages';
import { missionArt, stagePhoto, stageThumb } from './kit';

const files = new Set(Object.keys(import.meta.glob('/public/assets/stage-keyart/**/*.webp')));
const has = (url: string): boolean => files.has(`/public/${url.slice(import.meta.env.BASE_URL.length)}`);

describe('ステージの写真', () => {
  it('全ステージに、全画面用と一覧用の写真がある', () => {
    for (const s of STAGES) {
      expect(has(stagePhoto(s.id)), s.id).toBe(true);
      expect(has(stageThumb(s.id)), s.id).toBe(true);
    }
  });

  it('全任務に写真が決まっていて、どれも実在するステージの物', () => {
    const ids = new Set(STAGES.map((s) => s.id));
    for (const m of CAMPAIGN.flatMap((c) => c.missions)) expect(ids.has(missionArt(m)), m.id).toBe(true);
    // 章を取り違えると全部 kunren に落ちるので、種類の数も見る
    expect(new Set(CAMPAIGN.flatMap((c) => c.missions).map(missionArt)).size).toBeGreaterThan(20);
  });
});
