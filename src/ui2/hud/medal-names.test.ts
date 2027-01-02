import { describe, expect, it } from 'vitest';
import { medalList } from '../../game/medals';
import { medalName } from './medal-names';

describe('メダルの名前', () => {
  const shown = medalList().map((m) => ({ id: m.id, name: medalName(m.id, m.name) }));

  it('英字や略語のまま画面に出る物が無い', () => {
    expect(shown.filter((m) => /[A-Za-z]{2,}|HS|QS/.test(m.name.replace(/\d+m/, '')))).toEqual([]);
  });

  it('一覧で見分けが付くよう、同じ名前を2つ作らない', () => {
    const seen = new Map<string, string[]>();
    for (const m of shown) seen.set(m.name, [...(seen.get(m.name) ?? []), m.id]);
    expect([...seen].filter(([, ids]) => ids.length > 1)).toEqual([]);
  });
});
