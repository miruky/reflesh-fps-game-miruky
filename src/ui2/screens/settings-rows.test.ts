import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS } from '../../core/input';
import { DEFAULT_SETTINGS, SETTING_BOUNDS, type Settings } from '../../core/settings';
import {
  OPTIONS_TABS, PAD_ACTION_ROWS, fmtNum, fmtPct, keyGuideRows,
  type CheckRow, type SelectRow, type SliderRow,
} from './settings-rows';

const freshSettings = (): Settings => structuredClone(DEFAULT_SETTINGS) as Settings;
const rows = OPTIONS_TABS.flatMap((t) => t.rows);

describe('設定の項目', () => {
  it('変えられる設定が全部どれか1行にある', () => {
    const touched = new Set<string>();
    const spy = new Proxy(freshSettings(), {
      set(target, key, value) {
        touched.add(String(key));
        return Reflect.set(target, key, value);
      },
    });
    for (const r of rows) {
      if (r.kind === 'slider') r.set(spy, r.max);
      else if (r.kind === 'check') r.set(spy, true);
      else if (r.kind === 'select') r.set(spy, r.options[0]!.value);
    }
    // 割り当ての行は gamepadLayout と gamepadBindings を変える。uiAccent は新しい画面では使わない
    const elsewhere = ['gamepadLayout', 'gamepadBindings', 'uiAccent'];
    expect([...touched, ...elsewhere].sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort());
  });

  it('40項目あり、名前が重ならない', () => {
    expect(rows).toHaveLength(40);
    expect(new Set(rows.map((r) => r.label)).size).toBe(40);
    expect(rows.flatMap((r) => (r.kind === 'action' ? [r.action] : []))).toEqual(['export', 'import', 'reset']);
  });

  it('変えた値がそのまま読める', () => {
    for (const row of rows) {
      const s = freshSettings();
      if (row.kind === 'slider') {
        for (const v of [row.min, row.max]) {
          (row as SliderRow).set(s, v);
          expect((row as SliderRow).get(s), row.label).toBe(v);
        }
      } else if (row.kind === 'select') {
        for (const o of (row as SelectRow).options) {
          (row as SelectRow).set(s, o.value);
          expect((row as SelectRow).get(s), row.label).toBe(o.value);
        }
      } else if (row.kind === 'check') {
        for (const v of [true, false]) {
          (row as CheckRow).set(s, v);
          expect((row as CheckRow).get(s), row.label).toBe(v);
        }
      }
    }
  });

  it('初期値が範囲の中にある', () => {
    for (const row of rows) {
      if (row.kind !== 'slider') continue;
      const v = row.get(freshSettings());
      expect(v, row.label).toBeGreaterThanOrEqual(row.min);
      expect(v, row.label).toBeLessThanOrEqual(row.max);
    }
  });

  it('パッドの範囲は保存値の検証と同じ', () => {
    const at = (label: string): SliderRow => rows.find((r) => r.label === label) as SliderRow;
    for (const [label, b] of [
      ['横の感度', SETTING_BOUNDS.gamepadSensX], ['縦の感度', SETTING_BOUNDS.gamepadSensY],
      ['デッドゾーン', SETTING_BOUNDS.gamepadDeadzone], ['カーブの強さ', SETTING_BOUNDS.gamepadResponseExp],
    ] as const) {
      expect([at(label).min, at(label).max], label).toEqual([b.min, b.max]);
    }
  });

  it('数の見せ方', () => {
    expect([fmtPct(0.8), fmtPct(1), fmtPct(0)]).toEqual(['80', '100', '0']);
    expect([fmtNum(90), fmtNum(1.25), fmtNum(0.30000000000000004)]).toEqual(['90', '1.25', '0.3']);
  });
});

describe('操作の表', () => {
  const guide = new Map(keyGuideRows());

  it('割り当てのある全キーがどこかの行に出る', () => {
    const shown = [...guide.values()].join(' ').split(/[ /〜]+/);
    for (const [action, codes] of Object.entries(DEFAULT_BINDINGS)) {
      if (/^streak[2-6]$/.test(action)) continue; // 3〜9 とまとめて書く
      for (const code of codes) {
        const name = code.replace('ShiftLeft', '左Shift').replace('ControlLeft', '左Ctrl');
        expect(shown, action).toContain(name.replace(/^(Key|Digit)/, ''));
      }
    }
  });

  it('割り当てを変えると表も変わる', () => {
    expect(new Map(keyGuideRows({ ...DEFAULT_BINDINGS, reload: ['KeyT'] })).get('リロード')).toBe('T');
    expect(guide.get('移動')).toBe('W A S D');
    expect(guide.get('キルストリーク')).toBe('3〜9');
  });

  it('パッドで割り当てられる操作は16あり、重ならない', () => {
    const actions = PAD_ACTION_ROWS.map(([a]) => a);
    expect(new Set(actions).size).toBe(16);
    for (const a of actions) expect(DEFAULT_SETTINGS.gamepadBindings[a], a).toBeDefined();
  });
});
