// 焼く音の台帳。鍵は「組/…/変種番号」。Worker もテストもここだけを通る。
import { rng } from './dsp';
import { GUNS, GUN_CLASSES, renderClose, renderFar, renderMech, renderMid, renderSuppressed, renderTail, type GunClass, type TailClass } from './synth/guns';
import { renderCrack, renderExplosion, renderFlesh, renderFootstep, renderGear, renderImpact, renderShell, renderWarn, renderWhizz, type Gait, type ShellGround, type ShellKind } from './synth/world';
import { RELOAD_FAMILIES, renderReload, type ReloadFamily, type ReloadPhase } from './synth/reload';
import { FEEDBACK_KINDS, UI_KINDS, renderChatter, renderFeedback, renderSquelch, renderUi, type FeedbackKind, type UiKind } from './synth/feedback';
import { DRUM_KINDS, renderDrum, type DrumKind } from './synth/drums';
import { renderVocal } from './synth/creature';
import { SPECIAL_KINDS, renderSpecial, type SpecialKind } from './synth/special';
import { STREAK_KINDS, renderStreak, type StreakSoundKind } from './synth/streak';
import { STING_KINDS, ZOMBIE_STINGS, renderSting, type StingKind } from './synth/sting';
import { BED_NAMES, POINT_NAMES, renderBed, renderPoint, type BedName, type PointName } from './synth/ambience';
import { ZOMBIE_VOCAL_KINDS, zombieVocalRecipe, type ZombieVocalKind } from './zombie-voice';
import type { ImpactMaterial, SurfaceMaterial } from '../../game/materials';

export interface Rendered {
  sr: number;
  ch: Float32Array[];
}

export const MATERIALS: readonly SurfaceMaterial[] = ['concrete', 'metal', 'sand', 'dirt', 'snow', 'grass', 'wood'];
export const IMPACT_MATERIALS: readonly ImpactMaterial[] = [...MATERIALS, 'glass'];
export const CHATTER_SECONDS = [0.6, 1.0, 1.5, 2.2] as const;
/** 消音器の付く銃の分類。ほかは pistol/smg/ar のいちばん近い音を使う。 */
export const SUPPRESSED_CLASSES = ['ar', 'smg', 'pistol'] as const;

const hash = (s: string): number => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** 組ごとの変種の数。無い組は 0。 */
export function variantCount(group: string): number {
  const [head, a, b] = group.split('/');
  switch (head) {
    case 'gun':
      return b === 'close' ? 6 : b === 'mech' ? 4 : b === 'mid' ? 6 : b === 'far' ? 6 : b === 'supp' ? 6 : b === 'pump' ? 3 : 0;
    case 'tail':
      return 3;
    case 'expl':
      return 3;
    case 'impact':
      return 5;
    case 'flesh':
      return 4;
    case 'foot':
      return b === 'land' ? 3 : 6;
    case 'shell':
      return 4;
    case 'gear':
      return 3;
    case 'warn':
      return a === 'clink' ? 4 : 1;
    case 'crack':
    case 'whizz':
      return 4;
    case 'reload':
      return 2;
    case 'fb':
      return a === 'death' || a === 'heart' ? 1 : 3;
    case 'ui':
      return a === 'click' || a === 'move' ? 2 : 1;
    case 'radio':
      return a === 'open' || a === 'close' ? 1 : 2;
    case 'drum':
      return a === 'hat' || a === 'taiko' || a === 'snare' ? 3 : 1;
    case 'zombie':
      return 2;
    case 'sting':
      return 1;
    case 'special':
      return a === 'minigun' ? 4 : a === 'spinup' || a === 'spindown' ? 1 : 3;
    case 'bed':
    case 'streak':
      return 1;
    case 'point':
      return 3;
    default:
      return 0;
  }
}

export function renderKey(key: string): Rendered {
  const parts = key.split('/');
  const [head, a = '', b = ''] = parts;
  const v = Number(parts[parts.length - 1]);
  const seed = (hash(parts.slice(0, -1).join('/')) + v * 7919) >>> 0;
  const mono = (sr: number, x: Float32Array): Rendered => ({ sr, ch: [x] });
  switch (head) {
    case 'gun': {
      const cls = a as GunClass;
      if (b === 'close') return mono(48000, renderClose(cls, 48000, seed));
      if (b === 'mech') return mono(48000, renderMech(cls, 48000, seed));
      if (b === 'pump') return mono(32000, renderMech(cls, 32000, seed, true));
      // 中・遠は高域を落とすので低い標本化周波数で持つ
      if (b === 'mid') return mono(16000, renderMid(cls, 16000, seed));
      if (b === 'far') return mono(8000, renderFar(cls, 8000, seed));
      return mono(48000, renderSuppressed(cls, 48000, seed));
    }
    case 'tail':
      return { sr: 24000, ch: renderTail(a as TailClass, b === 'in', 24000, seed) };
    case 'expl':
      return a === 'far' ? mono(8000, renderExplosion(true, 8000, seed)) : mono(32000, renderExplosion(false, 32000, seed));
    case 'impact':
      return mono(32000, renderImpact(a as ImpactMaterial, 32000, seed));
    case 'flesh':
      return mono(32000, renderFlesh(32000, seed));
    case 'foot': {
      // 歩きと走りは偶数が左足、奇数が右足(右は少し違う種で焼く)
      return mono(32000, renderFootstep(a as SurfaceMaterial, b as Gait, 32000, seed));
    }
    case 'shell':
      return mono(32000, renderShell(a as ShellKind, b as ShellGround, 32000, seed));
    case 'warn':
      return mono(32000, renderWarn(a as 'clink' | 'frag', 32000, seed));
    case 'gear':
      return mono(32000, renderGear(a as 'ads' | 'move' | 'slide', 32000, seed));
    case 'crack':
      return mono(48000, renderCrack(48000, seed));
    case 'whizz':
      return mono(32000, renderWhizz(32000, seed));
    case 'reload':
      return mono(32000, renderReload(a as ReloadFamily, b as ReloadPhase, 32000, seed));
    case 'fb':
      return mono(32000, renderFeedback(a as FeedbackKind, 32000, seed));
    case 'ui':
      return mono(32000, renderUi(a as UiKind, 32000, seed));
    case 'radio':
      if (a === 'open' || a === 'close') return mono(24000, renderSquelch(a === 'open', 24000, seed));
      return mono(24000, renderChatter(CHATTER_SECONDS[Number(a.slice(4))] ?? 1, 24000, seed));
    case 'drum':
      return mono(32000, renderDrum(a as DrumKind, 32000, seed));
    case 'sting':
      return mono(32000, renderSting(a as StingKind, 32000, seed));
    case 'special':
      return mono(32000, renderSpecial(a as SpecialKind, 32000, seed));
    case 'streak':
      return mono(32000, renderStreak(a as StreakSoundKind, 32000, seed));
    case 'zombie':
      return mono(24000, renderVocal(zombieVocalRecipe(a as ZombieVocalKind, Number(b)), 24000, seed, a as ZombieVocalKind));
    case 'bed':
      return mono(22050, renderBed(a as BedName, 22050, seed));
    case 'point':
      return mono(22050, renderPoint(a as PointName, 22050, seed));
    default:
      throw new Error(`unknown sound key: ${key}`);
  }
}

export const groupKeys = (group: string): string[] =>
  Array.from({ length: variantCount(group) }, (_, i) => `${group}/${i}`);

export const reloadGroups = (family: ReloadFamily): string[] =>
  ['out', 'drop', 'in', 'close'].map((p) => `reload/${family}/${p}`);

/** 試合の有無に関係なく常に焼いておく組(先にある物ほど急ぐ)。 */
export function coreGroups(): string[] {
  const g: string[] = [];
  for (const u of UI_KINDS) g.push(`ui/${u}`);
  for (const k of STING_KINDS) if (!ZOMBIE_STINGS.includes(k)) g.push(`sting/${k}`);
  for (const d of DRUM_KINDS) g.push(`drum/${d}`);
  for (const f of FEEDBACK_KINDS) g.push(`fb/${f}`);
  g.push('warn/clink', 'warn/frag', 'flesh/x', 'crack/x', 'whizz/x', 'gear/ads', 'gear/move', 'gear/slide', 'special/swing', 'special/punch');
  for (const c of GUN_CLASSES) g.push(`gun/${c}/close`, `gun/${c}/mech`);
  for (const t of ['light', 'rifle', 'heavy']) g.push(`tail/${t}/out`, `tail/${t}/in`);
  for (const c of GUN_CLASSES) g.push(`gun/${c}/mid`);
  for (const f of ['rifle', 'smg', 'pistol'] as const) g.push(...reloadGroups(f));
  for (const s of ['brass', 'shot']) for (const gr of ['hard', 'soft', 'metal']) g.push(`shell/${s}/${gr}`);
  g.push('expl/near', 'expl/far', 'gun/shotgun/pump');
  for (const m of IMPACT_MATERIALS) g.push(`impact/${m}`);
  for (const c of GUN_CLASSES) g.push(`gun/${c}/far`);
  for (const c of SUPPRESSED_CLASSES) g.push(`gun/${c}/supp`);
  g.push('radio/open', 'radio/close');
  for (let i = 0; i < CHATTER_SECONDS.length; i += 1) g.push(`radio/talk${i}`);
  return g;
}

export const footGroups = (mat: SurfaceMaterial): string[] => [`foot/${mat}/walk`, `foot/${mat}/run`, `foot/${mat}/land`];

export const specialGroups = (): string[] => SPECIAL_KINDS.filter((k) => k !== 'swing' && k !== 'punch').map((k) => `special/${k}`);

export const streakGroups = (): string[] => STREAK_KINDS.map((k) => `streak/${k}`);

export const zombieGroups = (): string[] => [
  ...ZOMBIE_VOCAL_KINDS.flatMap((k) => [0, 1, 2].map((v) => `zombie/${k}/${v}`)),
  ...ZOMBIE_STINGS.map((k) => `sting/${k}`),
];

export const allGroups = (): string[] => [
  ...coreGroups(),
  ...MATERIALS.flatMap(footGroups),
  ...RELOAD_FAMILIES.filter((f) => f !== 'rifle' && f !== 'smg' && f !== 'pistol').flatMap(reloadGroups),
  ...zombieGroups(),
  ...specialGroups(),
  ...streakGroups(),
  ...BED_NAMES.map((n) => `bed/${n}`),
  ...POINT_NAMES.map((n) => `point/${n}`),
];

export { GUNS, GUN_CLASSES, type GunClass, type TailClass };
export const seededRng = rng;
