import { describe, expect, it } from 'vitest';
import { CaptureCredit, killsScore, matchOutcome, type OutcomeInput } from './match-outcome';

function input(over: Partial<OutcomeInput> = {}): OutcomeInput {
  return {
    mode: 'tdm',
    over: true,
    teamBased: true,
    missionWon: null,
    sndWon: null,
    mine: 0,
    enemy: 0,
    topIsPlayer: false,
    ...over,
  };
}

describe('matchOutcome', () => {
  it('ゾンビは力尽きても勝ちにならずレートも動かない', () => {
    const r = matchOutcome(input({ mode: 'zombie', teamBased: false, topIsPlayer: true }));
    expect(r).toEqual({ won: false, draw: false, rated: false });
  });

  it('チーム戦の同点は引き分けで、レートを動かさない', () => {
    expect(matchOutcome(input({ mine: 7, enemy: 7 }))).toEqual({ won: false, draw: true, rated: false });
  });

  it('1点差は勝敗がつく', () => {
    expect(matchOutcome(input({ mine: 7, enemy: 6 }))).toEqual({ won: true, draw: false, rated: true });
    expect(matchOutcome(input({ mine: 6, enemy: 7 }))).toEqual({ won: false, draw: false, rated: true });
  });

  it('S&Dと個人戦とミッションは同点扱いにしない', () => {
    expect(matchOutcome(input({ mode: 'snd', sndWon: true })).draw).toBe(false);
    expect(matchOutcome(input({ mode: 'ffa', teamBased: false, topIsPlayer: true })).won).toBe(true);
    expect(matchOutcome(input({ mode: 'story', missionWon: true, teamBased: false })).won).toBe(true);
  });
});

describe('killsScore', () => {
  it('占拠やタグで競うモードでは撃破を得点にしない', () => {
    for (const mode of ['dom', 'hardpoint', 'killconfirm', 'gungame'] as const) expect(killsScore(mode)).toBe(false);
    for (const mode of ['tdm', 'ffa'] as const) expect(killsScore(mode)).toBe(true);
  });
});

describe('CaptureCredit(ハードポイントの制圧回数)', () => {
  it('圏内に居続けても1回だけ', () => {
    const c = new CaptureCredit();
    let n = 0;
    for (let i = 0; i < 600; i += 1) if (c.tick(true, i % 60 === 0)) n += 1;
    expect(n).toBe(1);
  });

  it('区域移動や敵の奪取のあとの占拠はもう一度数える', () => {
    const c = new CaptureCredit();
    expect(c.tick(true, true)).toBe(true);
    expect(c.tick(false, false)).toBe(false);
    expect(c.tick(true, true)).toBe(true);
  });

  it('圏外にいる占拠は数えない', () => {
    const c = new CaptureCredit();
    expect(c.tick(true, false)).toBe(false);
    expect(c.tick(true, true)).toBe(true);
  });
});
