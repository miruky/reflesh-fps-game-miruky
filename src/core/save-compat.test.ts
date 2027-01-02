// 本人の進み具合が消えないことの試験。save-before-night.json は、公開していた版(2f56d12)のコードに
// 試合・任務・ゾンビ・設定を積ませて、localStorage へ書かれた中身をそのまま取り出したもの。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readRogueMeta } from '../game/roguerun';
import { readLastZombiePerk, type MenuSelection } from '../ui/menu-contracts';
import { Menu2 } from '../ui2/menu2';
import { emptyProfile } from '../game/progression';
import { followProfile, loadProfile, parseProfile, replaceProfile, saveProfile } from './profile';
import { DEFAULT_SETTINGS, loadSettings, resetSettings, sanitizeSettings, saveSettings, type Settings } from './settings';
import saved from './testdata/save-before-night.json';

const store = new Map<string, string>();
const JUNK: readonly unknown[] = [null, 7, -1, 'x', '', true, [], [null, 3, 'x', {}], {}, { a: null, b: [], c: 'x' }];

beforeEach(() => {
  store.clear();
  for (const [key, value] of Object.entries(saved)) store.set(key, JSON.stringify(value));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const loadLoadout = (): Partial<MenuSelection> => {
  const selection: Partial<MenuSelection> = {};
  (Menu2.prototype as unknown as { loadLoadout(this: { selection: object }): void }).loadLoadout.call({ selection });
  return selection;
};

describe('前の版で保存した記録', () => {
  it('プロフィールは1つも欠けずに読め、保存し直しても同じ', () => {
    const before = saved['hibana.profile.v1'];
    const profile = loadProfile();
    expect(profile).toEqual(before);
    saveProfile(profile);
    expect(JSON.parse(store.get('hibana.profile.v1')!)).toEqual(before);
  });

  it('設定は割り当てまで残り、増えた項目だけ既定で埋まる', () => {
    const before = saved['hibana.settings.v1'];
    const settings = loadSettings();
    const { inspect, ...pad } = settings.gamepadBindings;
    expect(inspect).toEqual([]);
    expect({ ...settings, gamepadBindings: pad }).toEqual({
      ...before,
      blood: DEFAULT_SETTINGS.blood,
      hudWidth: DEFAULT_SETTINGS.hudWidth,
      damageNumbers: DEFAULT_SETTINGS.damageNumbers,
      speechVoice: DEFAULT_SETTINGS.speechVoice,
      opening: DEFAULT_SETTINGS.opening,
    });
  });

  it('装備、引き継ぐパーク、輪廻の累計が残る', () => {
    expect(loadLoadout()).toEqual(saved['hibana.loadout.v1']);
    expect(readLastZombiePerk()).toBe('speed-cola');
    expect(readRogueMeta(localStorage)).toEqual(saved['hibana.rogue.v1']);
  });
});

describe('同時に開いた2つのタブ', () => {
  it('後から保存したタブが、もう片方の進み具合を消さない', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const here = loadProfile();
    followProfile(here);

    const there = loadProfile();
    there.xp += 5000;
    there.campaign.clearedMissions.push('別のタブで終えた任務');
    saveProfile(there);
    win.dispatchEvent(Object.assign(new Event('storage'), { key: 'hibana.profile.v1', newValue: store.get('hibana.profile.v1') }));

    here.selectedCamos['suzume'] = 'gold';
    saveProfile(here);
    expect(loadProfile()).toEqual({ ...there, selectedCamos: { ...there.selectedCamos, suzume: 'gold' } });
  });
});

describe('古いまま開いているタブ', () => {
  const menuHere = (): { selection: MenuSelection; save(): void } => {
    const menu = { selection: { stageId: 'kunren', primaryId: 'kaede-ar', attachments: [] } as unknown as MenuSelection };
    const proto = Menu2.prototype as unknown as Record<'loadLoadout' | 'saveLoadout', () => void>;
    proto.loadLoadout.call(menu);
    return { selection: menu.selection, save: () => proto.saveLoadout.call(menu) };
  };
  /** 別のタブが書いた中身。このタブの知らない所で変わる */
  const elsewhere = (key: string, change: object): void => void store.set(key, JSON.stringify({ ...JSON.parse(store.get(key)!), ...change }));

  it('設定は、このタブで変えた項目だけを書く', () => {
    const here = loadSettings();
    elsewhere('hibana.settings.v1', { fov: 104, hudWidth: 1 });
    const written = (): unknown => JSON.parse(store.get('hibana.settings.v1')!);
    here.volMaster = 0.25;
    saveSettings(here);
    expect(written()).toMatchObject({ fov: 104, hudWidth: 1, volMaster: 0.25 });
    here.fov = 80;
    saveSettings(here);
    here.fov = 96;
    saveSettings(here);
    expect(written()).toMatchObject({ fov: 96, hudWidth: 1, volMaster: 0.25 });
  });

  it('設定を初期値に戻した時は、別のタブで変えた項目も戻る', () => {
    const here = loadSettings();
    elsewhere('hibana.settings.v1', { fov: 104 });
    Object.assign(here, DEFAULT_SETTINGS);
    resetSettings(here);
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('装備は、このタブで変えた物だけを書く', () => {
    const here = menuHere();
    elsewhere('hibana.loadout.v1', { primaryId: 'kaede-ar', attachments: ['reflex'], charm: 'revive' });
    here.selection.grenade = 'smoke';
    here.save();
    expect(loadLoadout()).toMatchObject({ primaryId: 'kaede-ar', attachments: ['reflex'], grenade: 'smoke', secondaryId: 'taka-revolver' });
  });

  it('モードとステージは、別々のタブの物を組み合わせない', () => {
    const here = menuHere();
    elsewhere('hibana.loadout.v1', { mode: 'tdm', stageId: 'souko' });
    here.selection.stageId = 'z02';
    here.save();
    expect(loadLoadout()).toMatchObject({ mode: 'zombie', stageId: 'z02' });
  });

  it('遅れた記録が届いても、進んだ方を失わない', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const here = loadProfile();
    followProfile(here);
    const old = loadProfile();
    here.xp += 9000;
    here.campaign.clearedMissions.push('このタブで終えた任務');
    saveProfile(here);
    old.xp += 500; // 公開していた版のタブは、こちらの記録を取り込まない
    saveProfile(old);
    win.dispatchEvent(Object.assign(new Event('storage'), { key: 'hibana.profile.v1', newValue: store.get('hibana.profile.v1') }));
    expect(loadProfile()).toEqual(here);
    expect(here.campaign.clearedMissions).toContain('このタブで終えた任務');
  });

  it('別のタブで記録を読み込んだ時は、少ない記録でも置き換わる', () => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const here = loadProfile();
    followProfile(here);
    expect(replaceProfile({ ...emptyProfile(), xp: 300 })).toBe(true);
    win.dispatchEvent(Object.assign(new Event('storage'), { key: 'hibana.profile.v1', newValue: store.get('hibana.profile.v1') }));
    expect(here.xp).toBe(300);
    expect(loadProfile()).toEqual({ ...emptyProfile(), xp: 300 });
  });
});

describe('別のタブから壊れた記録が届いた時', () => {
  it.each(['{"xp":12', 'null', '{}', '[]', '"x"'])('手元の記録をそのまま持つ: %s', (broken) => {
    const win = new EventTarget();
    vi.stubGlobal('window', win);
    const here = loadProfile();
    followProfile(here);
    const before = structuredClone(here);
    expect(before.xp).toBeGreaterThan(0);
    win.dispatchEvent(Object.assign(new Event('storage'), { key: 'hibana.profile.v1', newValue: broken }));
    expect(here).toEqual(before);
  });
});

describe('一部が壊れた記録', () => {
  it('プロフィールは、壊れた項目のほかを失わない', () => {
    const before = saved['hibana.profile.v1'] as Record<string, unknown>;
    for (const key of Object.keys(before)) {
      for (const junk of JUNK) {
        const loaded = parseProfile(JSON.stringify({ ...before, [key]: junk })) as unknown as Record<string, unknown>;
        for (const other of Object.keys(before)) if (other !== key) expect(loaded[other], `${key}=${JSON.stringify(junk)} で ${other}`).toEqual(before[other]);
      }
    }
  });

  it('設定は、壊れた項目のほかを失わない', () => {
    const before = loadSettings() as unknown as Record<string, unknown>;
    for (const key of Object.keys(before)) {
      if (key === 'gamepadLayout') continue; // 割り当ての元が決まらないので、両方が既定へ戻る
      for (const junk of JUNK) {
        store.set('hibana.settings.v1', JSON.stringify({ ...before, [key]: junk }));
        const loaded = loadSettings() as unknown as Record<string, unknown>;
        for (const other of Object.keys(before)) if (other !== key) expect(loaded[other], `${key}=${JSON.stringify(junk)} で ${other}`).toEqual(before[other]);
      }
    }
  });

  it('割り当ての一部だけが壊れていても、設定は残る', () => {
    const bindings = { ...saved['hibana.settings.v1'].gamepadBindings, fire: [null, 3, { kind: 'button', index: 2 }] };
    const settings = sanitizeSettings({ ...saved['hibana.settings.v1'], gamepadBindings: bindings } as unknown as Settings);
    expect(settings.fov).toBe(96);
    expect(settings.gamepadBindings.fire).toEqual([{ kind: 'button', index: 2 }]);
  });

  it('装備は、知らない武器や面を選ばない', () => {
    store.set('hibana.loadout.v1', JSON.stringify({ stageId: 'kieta-men', primaryId: 'kieta-ju', mode: 'x', attachments: [null, 'thermal', 'x'], secondaryId: 'suzume' }));
    expect(loadLoadout()).toEqual({ secondaryId: 'suzume', attachments: ['thermal'] });
    for (const junk of [null, 7, 'x', [], { attachments: 7 }]) {
      store.set('hibana.loadout.v1', JSON.stringify(junk));
      expect(loadLoadout()).toEqual({});
    }
  });

  it('読めない文字列や、触れない localStorage でも開ける', () => {
    for (const key of Object.keys(saved)) store.set(key, '{"xp":12');
    expect(loadProfile().xp).toBe(0);
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(loadLoadout()).toEqual({});
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
    });
    expect(loadProfile().xp).toBe(0);
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    expect(loadLoadout()).toEqual({});
  });
});
