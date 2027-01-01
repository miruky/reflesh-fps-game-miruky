import { afterEach, describe, expect, it, vi } from 'vitest';
import hud from './hud.ts?raw';
import hud2 from '../ui2/hud2.ts?raw';
import type { ObjectiveMarker } from '../game/match-types';
import {
  clampToSquare,
  deathLines,
  fillScoreRows,
  finalKillcamClickSkips,
  guideMarker,
  minimapPoint,
  minimapRotation,
  pickScoreRows,
  scoreboardCapacity,
  shopPromptView,
} from './hud-view';

describe('ミニマップの向き', () => {
  const yaws = [0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (deg * Math.PI) / 180);

  it('どの向きでも、前方10mは上、右手10mは右に出る', () => {
    for (const yaw of yaws) {
      const forward = minimapPoint(-Math.sin(yaw) * 10, -Math.cos(yaw) * 10, yaw, 1);
      const right = minimapPoint(Math.cos(yaw) * 10, -Math.sin(yaw) * 10, yaw, 1);
      expect(forward.x).toBeCloseTo(0);
      expect(forward.y).toBeCloseTo(-10);
      expect(right.x).toBeCloseTo(10);
      expect(right.y).toBeCloseTo(0);
    }
  });

  it('両HUDの canvas 回転は同じ関数を通る', () => {
    expect(minimapRotation(1.25)).toBe(1.25);
    for (const source of [hud, hud2]) {
      expect(source).toContain('ctx.rotate(minimapRotation(yaw));');
      expect(source).not.toContain('ctx.rotate(-yaw);');
    }
  });

  it('枠外の地点は向きを保って縁へ寄せる', () => {
    expect(clampToSquare({ x: 200, y: -100 }, 100)).toEqual({ x: 100, y: -50 });
    expect(clampToSquare({ x: 30, y: 40 }, 100)).toEqual({ x: 30, y: 40 });
  });
});

describe('目標への案内矢印', () => {
  const marker = (label: string, relZ: number, tone: ObjectiveMarker['tone']): ObjectiveMarker => ({
    label,
    relX: 0,
    relZ,
    tone,
  });

  it('未確保のうち最寄りを指し、正面は0・背後はπ', () => {
    const ahead = guideMarker([marker('A', -5, 'mine'), marker('B', -20, 'neutral')], 0);
    expect(ahead?.marker.label).toBe('B');
    expect(ahead?.distM).toBeCloseTo(20);
    expect(ahead?.angle).toBeCloseTo(0);
    expect(guideMarker([marker('C', 8, 'enemy')], 0)?.angle).toBeCloseTo(Math.PI);
  });

  it('爆弾があれば地点より優先する', () => {
    const guide = guideMarker([marker('A', -1, 'neutral'), marker('爆弾', -30, 'bomb')], 0);
    expect(guide?.marker.label).toBe('爆弾');
  });
});

describe('死亡画面の文', () => {
  it('復活がある時は秒数を出す', () => {
    expect(deathLines(2.46, undefined, '戦死')).toEqual({
      title: '戦死',
      sub: 'リスポーンまで 2.5 秒',
    });
  });

  it('S&D の待ち時間(Infinity)は文字にしない', () => {
    expect(deathLines(Number.POSITIVE_INFINITY, undefined, '戦死').sub).toBe('次のラウンドで復帰');
  });

  it('ゾンビは復活を約束せず、到達ラウンドを出す', () => {
    expect(deathLines(2.5, 7, '戦死')).toEqual({ title: '全滅', sub: '到達ラウンド 7' });
  });
});

describe('順位表の行', () => {
  const rows = (playerRank: number) =>
    Array.from({ length: 29 }, (_, i) => ({ name: `n${i + 1}`, isPlayer: i + 1 === playerRank }));

  it('圏外の自分は最終行に順位付きで残る', () => {
    const shown = pickScoreRows(rows(29), 15);
    expect(shown).toHaveLength(15);
    expect(shown[13]?.rank).toBe(14);
    expect(shown[14]).toMatchObject({ rank: 29, pinned: true, row: { isPlayer: true } });
  });

  it('圏内なら上から順、収まる時は全員', () => {
    expect(pickScoreRows(rows(3), 15).map((e) => e.rank)).toEqual(
      Array.from({ length: 15 }, (_, i) => i + 1),
    );
    expect(pickScoreRows(rows(29), 40)).toHaveLength(29);
  });

  it('行数は画面の高さで決まる', () => {
    expect(scoreboardCapacity(720)).toBe(13);
    expect(scoreboardCapacity(1080)).toBe(21);
    expect(scoreboardCapacity(200)).toBe(8);
  });
});

describe('ゾンビの購入案内', () => {
  it('[E] 付きの文言はキー枠に任せて文から外す', () => {
    expect(shopPromptView({ label: '[E] ドア開放 750pt', canAfford: false, cost: 750 })).toEqual({
      key: true,
      text: 'ドア開放 750pt',
    });
  });

  it('押しても何も起きない表示にはキーを出さない', () => {
    expect(shopPromptView({ label: '供物を選べ(残り9秒)', canAfford: false, cost: 0 }).key).toBe(
      false,
    );
    expect(
      shopPromptView({ label: '鍛神台は封印されている — ゲートを開放せよ', canAfford: false, cost: 0 })
        .key,
    ).toBe(false);
    expect(shopPromptView({ label: '供物『疾風』 — 移動+', canAfford: true, cost: 0 }).key).toBe(true);
  });
});

describe('試合をまたぐ案内の描き直し', () => {
  it('reset は案内の文と一緒に、描き直しを省くための控えも消す', () => {
    for (const source of [hud, hud2]) {
      expect(source).toMatch(/zbuy\.textContent = '';\s+delete zbuy\.dataset\.label;/);
    }
  });
});

describe('ファイナルキルカム中のHUD', () => {
  it('開始直後のクリックではスキップしない', () => {
    expect(finalKillcamClickSkips(1300, 1000)).toBe(false);
    expect(finalKillcamClickSkips(1600, 1000)).toBe(true);
  });

  it('再生中はHUDを伏せ、死亡カードを出すクラスは付けない', () => {
    for (const source of [hud, hud2]) {
      expect(source).toContain("this.root.style.visibility = 'hidden';");
    }
    expect(hud).not.toContain("classList.add('killcam-active')");
    expect(hud2).not.toContain("classList.add('killcam-active')");
    // reset は両HUDとも伏せた表示を戻す
    expect(hud2).toContain('this.releaseFinalKillcamHud();');
    expect(hud).toContain('this.releaseFinalKillcamHud();');
  });
});

describe('順位表の描き直し', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('中身が同じコマは行を作り直さない', () => {
    let made = 0;
    const node = () => ({ className: '', textContent: '', classList: { add() {} }, append() {} });
    vi.stubGlobal('window', { innerHeight: 1080 });
    vi.stubGlobal('document', { createElement: () => ((made += 1), node()) });
    const rows: unknown[] = [];
    const body = {
      set innerHTML(_: string) {
        rows.length = 0;
      },
      get firstChild() {
        return rows[0] ?? null;
      },
      appendChild: (row: unknown) => rows.push(row),
    } as unknown as HTMLElement;
    const row = { name: 'A', kills: 1, deaths: 0, isPlayer: true, isAlly: true };
    const snap = { teamBased: true, scoreboard: [row] };

    fillScoreRows(body, snap, 1080, true);
    const once = made;
    fillScoreRows(body, snap, 1080, true);
    expect(made).toBe(once);

    fillScoreRows(body, { ...snap, scoreboard: [{ ...row, kills: 2 }] }, 1080, true);
    expect(made).toBe(once * 2);

    rows.length = 0; // 外で空にされた
    fillScoreRows(body, { ...snap, scoreboard: [{ ...row, kills: 2 }] }, 1080, true);
    expect(made).toBe(once * 3);

    // 指定しない呼び出し(classic)は毎回作り直す
    fillScoreRows(body, { ...snap, scoreboard: [{ ...row, kills: 2 }] }, 1080);
    expect(made).toBe(once * 4);
  });
});
