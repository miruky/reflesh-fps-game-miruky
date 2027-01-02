// 武器の影絵。public/assets/hud/guns.webp に全武器を並べてあり、マスクとして使うので色は CSS で決まる。
import { weaponIdByName } from '../../game/camo';

/** 絵の並びは6列7行。1コマは横3:縦1(hud2.css の .h-gunpic と対) */
const COLS = 6;

/** 武器ID → [コマの番号, コマの中の幅(192のうち)] */
const SHEET: Readonly<Record<string, readonly [number, number]>> = {
  'kaede-ar': [0, 130], 'tsubaki-smg': [1, 124], 'yamasemi-dmr': [2, 192], 'hiiragi-sg': [3, 192], 'miyama-br': [4, 181], 'kumagera-lmg': [5, 192],
  'kasasagi-ar': [6, 168], 'ginyanma-ar': [7, 143], 'akatsuki-ar': [8, 146], 'tobikuma-ar': [9, 156], 'shinonome-ar': [10, 143], 'hayabusa-smg': [11, 81],
  'sasameki-smg': [12, 149], 'enaga-pdw': [13, 112], 'mozu-smg': [14, 117], 'kagerou-br': [15, 122], 'shirasagi-mk': [16, 192], 'hibari-mk': [17, 192],
  'raicho-sniper': [18, 192], 'shirayuki-sniper': [19, 192], 'fukurou-sg': [20, 165], 'raijin-sg': [21, 157], 'tsuchigumo-lmg': [22, 172], 'raitei-lmg': [23, 173],
  suzume: [24, 94], 'kawasemi-pistol': [25, 85], 'taka-revolver': [26, 94], kogarashi: [27, 84], fists: [28, 139], 'gouka-rl': [29, 192],
  'sigi-sniper': [30, 176], 'aoshigi-sg': [31, 192], 'kurowashi-am': [32, 192], 'mukudori-br': [33, 160], 'misago-pistol': [34, 109], 'banjin-smg': [35, 126],
  'gekkou-bow': [36, 122], 'fujin-fan': [37, 64], 'gouen-musket': [38, 191], 'tenrai-staff': [39, 192], 'shinkirou-sniper': [40, 177], 'shura-lmg': [41, 171],
};

/** 相手の武器は種類の名前でしか分からない。近い形を当てる */
const KINDS: readonly (readonly [RegExp, string])[] = [
  [/アサルト|AR$/, 'akatsuki-ar'],
  [/機銃/, 'tsuchigumo-lmg'],
  [/刀|斬|刃/, 'fists'],
];

export function gunIdFor(weaponName: string): string | null {
  const id = weaponIdByName(weaponName);
  if (id && SHEET[id]) return id;
  return KINDS.find(([re]) => re.test(weaponName))?.[1] ?? null;
}

/** 影絵の要素に、どの武器かを書く。大きさは CSS の --gh(高さ)で決まる */
export function gunVars(id: string): string {
  const [index, width] = SHEET[id] ?? SHEET['kaede-ar']!;
  return `--gw:${(width / 192).toFixed(3)};--gx:${index % COLS};--gy:${Math.floor(index / COLS)}`;
}

export const GUN_IDS: readonly string[] = Object.keys(SHEET);
