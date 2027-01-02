import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import manifest from '../../public/assets/aaa/zombies/manifest.json';
import { bakeZombieClips, ZOMBIE_CLIPS, zombieHeadAt } from './zombie-anim';
import { parseZombieManifest } from './zombie-model';

// 当たり判定の頭は足元から 1.68m、半径 0.22m
const at = new THREE.Vector3();

describe('ゾンビの動き', () => {
  it('立って動く間は、見た目の頭が当たり判定の中に留まる', () => {
    for (const name of ['idleA', 'idleB', 'walkReach', 'walkLimp', 'walkLurch', 'run', 'runStoop', 'runHobble'] as const) {
      for (let i = 0; i < 10; i += 1) {
        zombieHeadAt(name, i / 10, at);
        expect(Math.hypot(at.x, at.y - 1.68, at.z), `${name} ${i}`).toBeLessThan(0.22);
      }
    }
  });

  it('這う時は、頭が低く前へ出る', () => {
    zombieHeadAt('crawl', 0.25, at);
    expect(at.y).toBeLessThan(1.0);
    expect(-at.z).toBeGreaterThan(0.3);
  });

  it('倒れ終わりは地面の近くになる', () => {
    for (const name of ['fallBack', 'fallHead', 'fallFront', 'fallLeft', 'fallRight', 'collapse', 'crawlDie'] as const) {
      expect(zombieHeadAt(name, 1, at).y, name).toBeLessThan(0.6);
    }
  });

  it('全部の動きを焼ける', () => {
    const { poses, clips } = bakeZombieClips();
    expect(Object.keys(clips)).toHaveLength(ZOMBIE_CLIPS.length);
    poses.dispose();
  });

  it('配っている manifest を読める', () => {
    expect(parseZombieManifest(manifest).lods).toHaveLength(3);
  });
});
