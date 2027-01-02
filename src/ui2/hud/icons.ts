// HUD の絵。24x24、塗りだけで描き、色は文字の色に従う。線画より小さくても形が残る。
import type { MedalEvent } from '../../game/medals';
import { gunIdFor, gunVars } from './guns';

const GLYPHS = {
  // ストリーク
  rc: '<path d="M2 15l2-5h8.500L15 5.500h3.500v2H16.300L15 10h5.500L22 15v3h-1.700a3 3 0 0 0-5.800 0H9.700a3 3 0 0 0-5.800 0H2z"/><circle cx="6.800" cy="18.800" r="2.200"/><circle cx="17.400" cy="18.800" r="2.200"/>',
  uav: '<path d="M12 1.500 13.400 8 23 12v2.200l-9.400-1.800-.4 5.800 2.800 2v1.600l-4-1.200-4 1.200v-1.600l2.800-2-.4-5.800L1 14.200V12l9.600-4z"/>',
  hk: '<path d="M8.500 9 5.800 6.300l1-1L9.500 8h5l2.700-2.700 1 1L15.500 9v6l2.700 2.700-1 1L14.500 16h-5l-2.700 2.700-1-1L8.500 15z"/><path fill-rule="evenodd" d="M5 1.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7zm0 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM19 1.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7zm0 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM5 15.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7zm0 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3zM19 15.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7zm0 2a1.500 1.500 0 1 0 0 3 1.500 1.500 0 0 0 0-3z"/>',
  care: '<path d="M2 9.500C2 4.500 6.500 1.500 12 1.500s10 3 10 8h-4.700a2.500 2.500 0 0 0-3-.9 2.500 2.500 0 0 0-4.600 0 2.500 2.500 0 0 0-3 .9z"/><path d="M4.200 10.500h1.600L9 15h6l3.200-4.500h1.600L16.500 15.200V22h-9v-6.800z"/>',
  cuav: '<path d="M10.800 9h2.400L15.500 22h-7z"/><path d="M5.700 2.600 7 4a5.500 5.500 0 0 0 0 7l-1.300 1.400a7.500 7.500 0 0 1 0-9.800zM18.300 2.600 17 4a5.500 5.500 0 0 1 0 7l1.300 1.400a7.500 7.500 0 0 0 0-9.800z"/><path d="M2.700 20.300 20.300 2.700l1 1L3.700 21.300z"/>',
  bolt: '<path d="M14 1 4.500 13.500H10L8 23l11.500-13.500H13.500z"/>',
  turret: '<path d="M3 5.500h10V3h3v2.500h6.500v3H16V11H3zM9 12h4.500L18 22h-3.300l-3.200-6.500L8.300 22H5z"/>',
  // 投げ物と大技
  frag: '<path d="M9.500 2h5.700l4.300 5-1.600 1.200L14.800 5V7.300a7.300 7.300 0 1 1-5.300 0z"/>',
  smoke: '<path d="M10 1.500h4V4h-4zM8 5h8v3H8zM8 9.500h8v8H8zM8 19h8v3.500H8zM17.500 3.500 21 2l.6 1.400-3.500 1.500z"/>',
  flash: '<path d="M10 1.500h4V4h-4zM8 5h8v17.500H8z"/><path d="M1.500 9.300 6.500 11v1.500l-5 1.700zM22.500 9.300l-5 1.700v1.500l5 1.700zM2.700 3.700l1.100-1.100 3 3.700-.7.700zM21.300 3.700l-1.100-1.100-3 3.700.7.700z"/>',
  fire: '<path d="M13 1c.6 4 6.500 6.500 6.500 13A7.500 7.500 0 0 1 12 22.500 7.500 7.500 0 0 1 4.500 15c0-3.300 1.800-5.200 3.200-7.300.4 1.700 1 2.600 2 3.300C10.800 8 11.500 4.500 13 1zm-.8 12c-1.800 1.700-2.700 2.800-2.700 4.500a2.700 2.700 0 0 0 5.400 0c0-1.900-1.400-2.800-2.700-4.500z" fill-rule="evenodd"/>',
  drive: '<path d="M12 1.500 22 11v3.500h-4.200L12 9l-5.800 5.500H2V11zM12 11.500l10 9.500v1.500h-5.500L12 18.300l-4.500 4.200H2V21z"/>',
  // キルログ
  head: '<path fill-rule="evenodd" d="M12 1a6.800 6.800 0 1 1 0 13.600A6.800 6.800 0 0 1 12 1zm0 3.800a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"/><path d="M1.800 23c.2-4.800 3.200-7.200 7-7.700l3.200 2.200 3.200-2.200c3.800.5 6.800 2.900 7 7.700z"/>',
  skull: '<path fill-rule="evenodd" d="M12 1.500c-5.300 0-9 3.700-9 8.700 0 3.200 1.400 5.300 3.300 6.400V21h2.900v-2.500h1.700V21h2.200v-2.500h1.700V21h2.900v-4.400c1.900-1.100 3.300-3.200 3.300-6.400 0-5-3.700-8.700-9-8.700zM8.500 9a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600zm7 0a2.300 2.300 0 1 1 0 4.600 2.300 2.300 0 0 1 0-4.600z"/>',
  blade: '<path d="M22.500 1.500 21 7.500 9.700 18.200l-3.900-3.900L16.500 3zM4.700 15.200l4.100 4.100-1.200 1.200-1.200-1.100-3 3-1.800-1.800 3-3-1.100-1.200z"/>',
  blast: '<path d="m12 1 2.300 6 5-4-2.200 6 6.400.400-5.500 3.300 4.500 4.500-6.300-.9.200 6.400L12 17.500 7.600 22.700l.2-6.400-6.300.9L6 12.700.5 9.400 6.900 9l-2.200-6 5 4z"/>',
  // 目標
  bomb: '<path d="M4 9h12v13H4z"/><path d="M8 9V4.500h6.500L18 1l1.500 1.500-4.200 4H10V9zM20 4.800l2.500 1-.7 1.700-2.300-1z"/>',
  flag: '<path d="M4 1.500h2.500V3H20l-3.800 5L20 13H6.500v9.500H4z"/>',
  aim: '<path fill-rule="evenodd" d="M11 1h2v2.600A8.500 8.500 0 0 1 20.400 11H23v2h-2.600a8.500 8.500 0 0 1-7.400 7.400V23h-2v-2.600A8.500 8.500 0 0 1 3.600 13H1v-2h2.600A8.500 8.500 0 0 1 11 3.600zm1 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zm0 4a2.500 2.500 0 1 1 0 5 2.500 2.500 0 0 1 0-5z"/>',
  item: '<path d="M4 3h16v18H4zm3 3v4h10V6zm0 7v2h10v-2zm0 4v2h6v-2z" fill-rule="evenodd"/>',
  guard: '<path d="M12 1.500 21 5v7c0 5-3.500 8.500-9 10.500C6.500 20.500 3 17 3 12V5z"/>',
  eye: '<path fill-rule="evenodd" d="M12 4.500c5 0 8.800 3.200 11 7.500-2.200 4.300-6 7.500-11 7.500S3.200 16.300 1 12c2.200-4.300 6-7.500 11-7.500zm0 3a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9z"/>',
  // パーク
  jug: '<path d="M9 1.500h6v5H9zM12 7.500c5 0 8.500 3 8.500 7.200S17 22.500 12 22.500s-8.500-3.600-8.500-7.800S7 7.500 12 7.500zm-1.300 3.700v2.600H8v2.400h2.700v2.600h2.600v-2.600H16v-2.400h-2.700v-2.600z" fill-rule="evenodd"/>',
  speed: '<path d="M1 4h4l7 8-7 8H1l7-8zM12 4h4l7 8-7 8h-4l7-8z"/>',
  twin: '<path d="M5 10h5.500v12H5zM13.500 10H19v12h-5.500zM5 8.500C5 5 6.300 2.800 7.700 1.500c1.500 1.300 2.800 3.500 2.800 7zM13.500 8.500c0-3.500 1.300-5.700 2.700-7C17.700 2.800 19 5 19 8.500z"/>',
  run: '<path d="M5 2h7v9l9 4.500V20H3v-4zM14 3h8v2h-8zM14 6.500h6v2h-6z"/>',
  cross: '<path d="M8.500 2h7v6.500H22v7h-6.500V22h-7v-6.500H2v-7h6.500z"/>',
  mag: '<path d="M5 2h11l3 20H8zm3.400 4 .5 3h5.800l-.5-3zm1 6 .5 3h5.800l-.5-3z" fill-rule="evenodd"/>',
  // 勲章の中の印
  star: '<path d="m12 1.500 3.200 7 7.600.8-5.700 5.100 1.700 7.500L12 18l-6.800 3.900 1.700-7.500L1.200 9.300l7.600-.8z"/>',
  crown: '<path d="M1.500 5.500 7 11l5-8.500L17 11l5.500-5.500L20 18H4zM4 20h16v2.500H4z"/>',
  wing: '<path d="M1 4c7 0 13 2 22 2-2 3-5 4.300-8 4.700 1.700.7 3 .8 4.500.7-2 2.700-4.800 3.700-7.500 3.700 1 .8 2 1 3 1-4.500 4.500-11 2-14-12.100z"/>',
} as const;
export type GlyphName = keyof typeof GLYPHS;

export function glyph(name: GlyphName, cls = ''): string {
  return `<svg class="h-ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${GLYPHS[name]}</svg>`;
}

const GRENADES: Readonly<Record<string, GlyphName>> = { フラグ: 'frag', スモーク: 'smoke', フラッシュ: 'flash', 焼夷: 'fire' };
export const grenadeGlyph = (name: string): GlyphName => GRENADES[name] ?? 'frag';

const KILLERS: readonly (readonly [RegExp, GlyphName])[] = [
  [/斬|近接|爪|刀|一撃|スラム|裏剣/, 'blade'],
  [/RC-XD/, 'rc'],
  [/HUNTER/, 'hk'],
  [/LIGHTNING|雷/, 'bolt'],
  [/砲台|TURRET|番人/, 'turret'],
  [/焼夷|業火|炎/, 'fire'],
  [/フラグ/, 'frag'],
  [/毒/, 'skull'],
];

/** キルログと死亡の札に出す武器の絵。銃は影絵、それ以外は種類の印 */
export function weaponPicture(weaponName: string): string {
  const known = KILLERS.find(([re]) => re.test(weaponName))?.[1];
  const gun = known && !/AR|銃/.test(weaponName) ? null : gunIdFor(weaponName);
  if (gun) return `<i class="h-gunpic" style="${gunVars(gun)}"></i>`;
  return glyph(known ?? 'blast', 'h-killer');
}

// ── 勲章 ──
/** 価値ごとの台の形 */
const PLATES: Readonly<Record<MedalEvent['tier'], string>> = {
  bronze: '<circle cx="32" cy="32" r="28"/>',
  silver: '<path d="M32 2 58 17v30L32 62 6 47V17z"/>',
  gold: '<path d="m32 1 8 9 12-2 1 12 11 4-5 8 5 8-11 4-1 12-12-2-8 9-8-9-12 2-1-12-11-4 5-8-5-8 11-4 1-12 12 2z"/>',
  platinum: '<path d="M32 0 44 12h20l-8 20 8 20H44L32 64 20 52H0l8-20-8-20h20z"/>',
};
const TIER_INK: Readonly<Record<MedalEvent['tier'], readonly [string, string]>> = {
  bronze: ['#d9986a', '#8a5233'],
  silver: ['#dfe6ea', '#8b979f'],
  gold: ['#ffd873', '#b9801f'],
  platinum: ['#c9f2ff', '#5fa6bd'],
};
const EMBLEMS: readonly (readonly [RegExp, GlyphName])[] = [
  [/dark-emperor|de-act|hell|kurogane|ch\d+-clear|legend/, 'crown'],
  [/raitei|kokurai/, 'bolt'],
  [/hs|headshot/, 'head'],
  [/longshot|sniper|^qs|scope|sharpshooter|quickscope/, 'aim'],
  [/backstab|melee|blink|ronin|slam/, 'blade'],
  [/kaboom|scorched|tank|turret|drone/, 'blast'],
  [/slide|air|wall|skyfall|sprint|crouch/, 'wing'],
  [/boss|giant|zombie|variant|survivor|wave/, 'skull'],
  [/revenge|nemesis|blood|kill/, 'skull'],
];
const MULTI: Readonly<Record<string, number>> = {
  'double-kill': 2, 'triple-kill': 3, 'fury-kill': 4, 'frenzy-kill': 5, 'super-kill': 6, 'mega-kill': 7, 'ultra-kill': 8, 'kill-chain': 9,
};
const FEEDS: Readonly<Record<string, number>> = {
  'triple-feed': 3, 'quad-feed': 4, 'penta-feed': 5, 'mega-feed': 5, 'hexa-feed': 6, 'septa-feed': 7, 'octa-feed': 8, 'rampage-feed': 10,
};

/** 勲章の中に数字で出す連続数。無ければ 0 */
export function medalCount(id: string, combo: number): number {
  return MULTI[id] ?? FEEDS[id] ?? (/^(chain|streak)-\d+$/.test(id) ? Number(id.split('-')[1]) : /^(bloodthirsty|merciless|ruthless|relentless|brutal|unstoppable|nuclear)$/.test(id) ? combo : 0);
}

export function medalArt(m: Pick<MedalEvent, 'id' | 'tier' | 'combo'>): string {
  const [light, dark] = TIER_INK[m.tier];
  const n = medalCount(m.id, m.combo);
  const mark = EMBLEMS.find(([re]) => re.test(m.id))?.[1] ?? 'star';
  const inside = n > 0
    ? `<text x="32" y="${n > 9 ? 43 : 46}" text-anchor="middle" font-size="${n > 99 ? 24 : n > 9 ? 31 : 40}">${n}</text>`
    : `<g transform="translate(17 17) scale(1.25)">${GLYPHS[mark]}</g>`;
  return (
    `<svg class="h-medalart" viewBox="-2 -2 68 68" aria-hidden="true"><g fill="${dark}">${PLATES[m.tier]}</g>` +
    `<g fill="${light}" transform="translate(4.500 4.500) scale(.86)">${PLATES[m.tier]}</g>` +
    `<g fill="#10151a" transform="translate(8.300 8.300) scale(.74)">${PLATES[m.tier]}</g><g class="h-medalmark" fill="${light}">${inside}</g></svg>`
  );
}
