import { describe, expect, it } from 'vitest';
import { Menu2 } from './menu2';
import { mountArmory } from './screens/armory';
import { mountBriefing, mountCampaign, mountMissionResult } from './screens/campaign';
import { mountDeploy } from './screens/deploy';
import { mountCareer } from './screens/career';
import { campaignRatio, mountHub, nextMission, visibleChapters } from './screens/hub';
import { mountPause } from './screens/options';
import { mountResult } from './screens/result';
import { mountOptions } from './screens/settings';
import { mountTitle } from './screens/title';
import { mountZombie } from './screens/zombie';
import { emptyProfile } from '../game/progression';

describe('メニューの契約', () => {
  it('main.ts が呼ぶ口が旧メニューと揃っている', () => {
    const api = [
      'showMain',
      'showPause',
      'showResult',
      'showMissionResult',
      'showBriefing',
      'handleGamepad',
      'hide',
      'attachBg',
    ] as const;
    for (const name of api) {
      expect(typeof Menu2.prototype[name], name).toBe('function');
    }
  });

  it('全部の画面が mount を持つ', () => {
    for (const [name, fn] of Object.entries({
      mountTitle,
      mountHub,
      mountDeploy,
      mountArmory,
      mountCampaign,
      mountBriefing,
      mountMissionResult,
      mountZombie,
      mountCareer,
      mountOptions,
      mountPause,
      mountResult,
    })) {
      expect(typeof fn, name).toBe('function');
    }
  });

  it('次の任務と進み具合は、見えている章だけで数える', () => {
    const fresh = emptyProfile();
    const first = nextMission(fresh);
    expect(first).not.toBeNull();
    // 秘匿の章は、開くまで数にも出さない
    expect(visibleChapters(fresh).some((c) => c.id === 'chB')).toBe(false);
    fresh.campaign.clearedMissions.push(first!.id);
    expect(nextMission(fresh)?.id).not.toBe(first!.id);
    expect(campaignRatio(fresh)).toEqual({ cleared: 1, total: 60 });
  });
});
