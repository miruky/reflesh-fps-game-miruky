// 発見候補の絞り込み(nearestConeCandidates)が、全員を調べて近い順に3人取る素朴な方法と
// 同じ候補・同じ値・同じ順になることを確かめる。
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { mulberry32 } from '../core/rng';
import { Match } from './match';
import { ENEMY_TEAM, PLAYER_TEAM } from './modes';

const cosDeg = (deg: number): number => Math.cos((deg * Math.PI) / 180);

interface FakeBot {
  uid: number;
  team: number;
  alive: boolean;
  kind: string;
  pain: number;
  alert: number;
  painDir: THREE.Vector3 | null;
  tuning: { viewDistM: number };
  head: THREE.Vector3;
  facing: () => THREE.Vector3;
  getHeadPositionInto: (out: THREE.Vector3) => THREE.Vector3;
}

function naive(bot: FakeBot, bots: FakeBot[], eye: THREE.Vector3): unknown[] {
  const f = bot.facing();
  const spots = bots
    .filter((o) => o !== bot && o.alive && o.team !== bot.team && o.kind !== 'zombie')
    .map((o) => ({ at: o.head, isPlayer: false, uid: o.uid }));
  if (bot.team !== PLAYER_TEAM) spots.unshift({ at: eye, isPlayer: true, uid: -2 });
  const out: Array<{ eye: number[]; dist: number; coneDot: number; isPlayer: boolean; uid: number }> = [];
  for (const { at, isPlayer, uid } of spots) {
    const dx = at.x - bot.head.x;
    const dy = at.y - bot.head.y;
    const dz = at.z - bot.head.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= bot.tuning.viewDistM || dist < 1e-3) continue;
    const inv = 1 / dist;
    const coneDot = f.x * dx * inv + f.y * dy * inv + f.z * dz * inv;
    const p = bot.kind === 'humanoid' ? bot.painDir : null;
    const ok =
      bot.pain > 0
        ? !p || p.x * dx * inv + p.y * dy * inv + p.z * dz * inv > cosDeg(120)
        : coneDot > cosDeg(bot.alert > 0 ? 95 : 75);
    if (ok) out.push({ eye: at.toArray(), dist, coneDot, isPlayer, uid });
  }
  return out.sort((a, b) => a.dist - b.dist).slice(0, 3);
}

describe('nearestConeCandidates', () => {
  it('総当たりで近い順に3人取った結果と、値も順番も1ビットも違わない', () => {
    const rand = mulberry32(7);
    let found = 0;
    for (let round = 0; round < 60; round += 1) {
      // 格子状に置いて、同じ距離の相手(順番が登録順で決まる)もわざと作る
      const snap = round % 2 === 0 ? 4 : 0.001;
      const at = (size: number): number => Math.round(((rand() - 0.5) * size) / snap) * snap;
      const bots = Array.from({ length: 28 }, (_, uid): FakeBot => {
        const yaw = rand() * Math.PI * 2;
        const head = new THREE.Vector3(at(90), 1.6 + at(8), at(90));
        return {
          uid,
          team: uid % 2 === 0 ? PLAYER_TEAM : ENEMY_TEAM,
          alive: rand() > 0.1,
          kind: ['humanoid', 'humanoid', 'humanoid', 'tank', 'zombie'][Math.floor(rand() * 5)]!,
          pain: rand() < 0.25 ? 1 : 0,
          alert: rand() < 0.3 ? 1 : 0,
          painDir: rand() < 0.7 ? new THREE.Vector3(rand() - 0.5, 0, rand() - 0.5).normalize() : null,
          tuning: { viewDistM: 20 + rand() * 60 },
          head,
          facing: () => new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)),
          getHeadPositionInto: (out) => out.copy(head),
        };
      });
      const eye = new THREE.Vector3(at(60), 1.6, at(60));
      const m = Object.create(Match.prototype) as Record<string, unknown>;
      m.bots = bots;
      m.story = { escortBot: null };
      m.player = { alive: true, getEyePositionInto: (out: THREE.Vector3) => out.copy(eye) };
      m.spotCands = [];
      m.spotPool = Array.from({ length: 3 }, () => ({ eye: new THREE.Vector3() }));
      const pick = m.nearestConeCandidates as (bot: FakeBot) => Array<{ eye: THREE.Vector3 }>;
      for (const bot of bots) {
        const got = pick.call(m, bot).map((c) => ({ ...c, eye: c.eye.toArray() }));
        found += got.length;
        expect(got).toEqual(naive(bot, bots, eye));
      }
    }
    expect(found).toBeGreaterThan(1500);
  });
});
