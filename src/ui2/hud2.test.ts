// 試合中の画面の決まり。見た目ではなく、間違えると嘘を表示する所だけを確かめる
import { describe, expect, it } from 'vitest';
import type { MatchSnapshot } from '../game/match-types';
import { DuelLedger, WaypointBoard, type WaypointSource } from '../game/match-hud-view';
import { MODE_DEFS } from '../game/modes';
import { STAGES } from '../game/stages';
import { WEAPON_DEFS } from '../game/weapons';
import { Board } from './hud/board';
import { edgePoint } from './hud/flags';
import { splitPrice } from './hud/feed';
import { GUN_IDS, gunIdFor } from './hud/guns';
import { Lane, ScoreTally } from './hud/lanes';
import { ModePanels } from './hud/modes';
import { noticeFor, scoreReason } from './hud/notices';
import { strongestHit } from './hud/reticle';
import { ZombiePanel } from './hud/zombie';
import { matchBrief } from './match-info';

describe('順番待ち', () => {
  const lane = () => new Lane<string>({ max: 2, gap: 0.2, rush: 0.5 });

  it('後ろが待っている時だけ早めに切り上げ、間を空けて次を出す', () => {
    const l = lane();
    l.push('a', 2);
    expect(l.step(0)).toBe('show');
    expect(l.step(0.6)).toBeNull();
    l.push('b', 2);
    expect(l.step(0.1)).toBe('hide');
    expect(l.step(0.1)).toBeNull();
    expect(l.step(0.15)).toBe('show');
    expect(l.current).toBe('b');
  });

  it('あふれたら価値の低い物から捨てる', () => {
    const l = lane();
    l.push('大事', 1, 5);
    l.push('ふつう', 1, 1);
    l.push('次', 1, 3);
    l.step(0);
    expect([l.current, l.size]).toEqual(['大事', 1]);
  });

  it('止められている間は新しい物を出さない', () => {
    const l = lane();
    l.push('a', 1);
    expect(l.step(1, true)).toBeNull();
    expect(l.step(0)).toBe('show');
  });
});

describe('得点の合算', () => {
  it('間が空いたら0から数え直す', () => {
    const t = new ScoreTally(1);
    t.add(100);
    t.step(0.5);
    t.add(25);
    expect(t.sum).toBe(125);
    expect(t.step(1.1)).toBe(false);
    t.add(50);
    expect(t.sum).toBe(50);
  });
});

describe('命中の印', () => {
  it('同じコマの命中は、いちばん強い1つだけにする', () => {
    expect(strongestHit([], false)).toBeNull();
    expect(strongestHit(['hit', 'head'], false)).toEqual({ kind: 'head', weak: false });
    expect(strongestHit(['head', 'kill'], true)).toEqual({ kind: 'headkill', weak: false });
  });
});

describe('目標の旗', () => {
  it('画面の中ならその場所、外なら向きを保って縁に置く', () => {
    expect(edgePoint(100, 50, false, 400, 200)).toEqual({ x: 100, y: 50, off: false });
    expect(edgePoint(800, 100, false, 400, 200)).toEqual({ x: 400, y: 50, off: true });
  });

  it('真後ろの目標は左右が裏返って写るので、戻して下の縁に置く', () => {
    const p = edgePoint(100, -50, true, 400, 200);
    expect(p.off).toBe(true);
    expect(p.x).toBeLessThan(0);
    expect(p.y).toBeGreaterThan(0);
  });

  it('拠点の旗は持ち主と塗りを映し、次のコマに前の目標を残さない', () => {
    const board = new WaypointBoard();
    const base = { zones: [], zoneCenters: new Map(), hardpoint: null, snd: [], player: { x: 0, z: 0 }, story: null } as unknown as WaypointSource;
    const at = { x: 1, y: 0, z: 2 };
    const got = board.collect({ ...base, zones: [{ id: 'A', owner: 'enemy', progress: 0.4 }], zoneCenters: new Map([['A', at]]) } as unknown as WaypointSource);
    expect(got[0]).toMatchObject({ label: 'A', tone: 'enemy', progress: 0.4, x: 1, z: 2 });
    expect(board.collect(base)).toHaveLength(0);
  });
});

describe('倒された相手との撃ち合い', () => {
  it('倒した相手に与えた分は、次の撃ち合いへ持ち越さない', () => {
    const d = new DuelLedger();
    d.deal(1, 100);
    d.forget(1);
    d.deal(1, 30);
    d.take(1, 100.4);
    d.settle({ uid: 1, hp: 70, maxHp: 100 });
    expect(d.result).toEqual({ dealt: 30, taken: 100, killerHp01: 0.7 });
    d.settle({ uid: 1, hp: 100, maxHp: 100 });
    expect(d.result).toMatchObject({ dealt: 0, taken: 0 });
  });
});

describe('お知らせの言葉', () => {
  it('英語の内部名を画面に出さない', () => {
    expect(noticeFor('UAV READY')).toMatchObject({ text: '偵察機 使用可能', sub: '4 キー' });
    expect(noticeFor('CARE PACKAGE: LIGHTNING STRIKE RECEIVED')?.text).toBe('空爆を入手');
    expect(scoreReason('CONFIRMED')).toBe('タグを回収');
  });

  it('長い文は、見出しと説明に分ける', () => {
    expect(noticeFor('一戦目——重装戦車「鉄塊」')).toMatchObject({ text: '一戦目', sub: '重装戦車「鉄塊」' });
    expect(noticeFor('補給完了 — 8秒後、次の敵が来る')).toMatchObject({ text: '補給完了', sub: '8秒後、次の敵が来る' });
  });

  it('別の場所に大きく出る物は、二重に出さない', () => {
    expect(noticeFor('ラウンド 5')).toBeNull();
    expect(noticeFor('黒雷帝、降臨')).toBeNull();
  });

  it('店の案内から値段を分ける', () => {
    expect(splitPrice('楓AR  1200pt')).toEqual({ text: '楓AR', price: 1200 });
    expect(splitPrice('ドアを開ける')).toEqual({ text: 'ドアを開ける', price: 0 });
  });
});

describe('武器の影絵', () => {
  it('撃てる武器には全部、絵がある', () => {
    const missing = Object.values(WEAPON_DEFS).filter((w) => gunIdFor(w.name) === null).map((w) => w.id);
    expect(missing.filter((id) => !GUN_IDS.includes(id))).toEqual([]);
  });
});

describe('読み込み画面', () => {
  it('どのモードでも、地図名と勝利条件とヒントがそろう', () => {
    for (const mode of Object.values(MODE_DEFS)) {
      const b = matchBrief({ stage: STAGES[0]!, mode: mode.id }, 0.5);
      expect([b.place, b.mode, b.goal, b.tip, b.photo].every((t) => t.length > 0), mode.id).toBe(true);
    }
  });
});

/** data-id ごとに、書かれた中身だけを覚える板 */
function fakeRoot() {
  const nodes = new Map<string, HTMLElement>();
  const node = (): HTMLElement => {
    const el = { textContent: '', innerHTML: '', hidden: false, dataset: {}, style: {}, children: [], classList: { toggle: () => undefined } };
    return Object.assign(el, { querySelector: node, animate: () => ({ cancel: () => undefined }) }) as unknown as HTMLElement;
  };
  const get = (id: string): HTMLElement => {
    if (!nodes.has(id)) nodes.set(id, node());
    return nodes.get(id)!;
  };
  return { get, root: { querySelector: (q: string) => get(/"(.+)"/.exec(q)![1]!) } as unknown as HTMLElement };
}

describe('次の試合へ持ち越さない', () => {
  it('ゾンビのポイントは、始まった時の数から出す', () => {
    const { get, root } = fakeRoot();
    const panel = new ZombiePanel(root);
    const snap = (zombiePoints: number) => ({ zombieRound: 1, zombiePoints, reduceMotion: false }) as unknown as MatchSnapshot;
    panel.update(snap(500), 0.016);
    expect(get('zpointsbig').textContent).toBe('500');
    panel.update(snap(8450), 0.016);
    expect(get('zpointsbig').textContent).toBe('8,450');
    panel.reset();
    panel.update(snap(0), 0.016);
    expect(get('zpointsbig').textContent).toBe('0');
  });
});

describe('順位表の1人用の数', () => {
  it('撃破が増えなくても、開き直せば今の数になる', () => {
    const { get, root } = fakeRoot();
    const board = new Board(root);
    const training = (accuracy: number) => ({ scoreboard: [], kills: 3, deaths: 0, modeName: '訓練', trainingStats: { dps: 0, accuracy, hsRate: 0, streak: 0 } }) as unknown as MatchSnapshot;
    board.update(training(0.5), true, 1080, 1, '');
    expect(get('scorerows').innerHTML).toContain('50%');
    board.update(training(0.25), true, 1080, 1, '');
    expect(get('scorerows').innerHTML).toContain('25%');

    const mission = (objectiveText: string) => ({ scoreboard: [], kills: 3, deaths: 0, modeName: '任務', missionId: 'm', objectiveText }) as unknown as MatchSnapshot;
    board.update(mission('回収 1/3'), true, 1080, 1, '');
    board.update(mission('回収 2/3'), true, 1080, 1, '');
    expect(get('scorerows').innerHTML).toContain('回収 2/3');
  });
});

describe('残り時間の色', () => {
  it('爆破の準備と決着の数秒では、時間切れの色にしない', () => {
    const { get, root } = fakeRoot();
    const panels = new ModePanels(root);
    const tone = (sndPhase: string | undefined, timeLeft: number): string | undefined => {
      panels.update({ zones: [], timeLeft, sndPhase, scoreTarget: 4, scoreMine: 0, scoreEnemy: 0, teamBased: true, modeName: '' } as unknown as MatchSnapshot);
      return get('timer').dataset.tone;
    };
    expect(tone('buy', 5)).toBeUndefined();
    expect(tone('live', 90)).toBeUndefined();
    expect(tone('live', 20)).toBe('hurry');
    expect(tone('roundEnd', 3)).toBeUndefined();
    expect(tone(undefined, 20)).toBe('hurry');
  });
});
