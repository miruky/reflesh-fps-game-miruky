// 装備の画面で使う言葉と、装着の決まり
import { ATTACHMENT_DEFS, ATTACHMENT_SLOTS, attachmentsForSlot, type AttachmentDef, type AttachmentSlot } from '../../game/attachments';
import type { GrenadeKind } from '../../game/grenades';
import { OPTIC_SPECS, fitsMagnified } from '../../game/optics';
import { isUnlocked } from '../../game/progression';
import type { WeaponBars, WeaponClass, WeaponDef } from '../../game/weapons';
import { weaponHasIntegralSuppressor } from '../../render/viewmodel';

export const CLASS_LABEL: Readonly<Record<WeaponClass, string>> = {
  ar: 'アサルト', smg: 'サブマシンガン', br: 'バトルライフル', marksman: 'マークスマン', sniper: 'スナイパー',
  shotgun: 'ショットガン', lmg: 'ライトマシンガン', pistol: '格闘', launcher: 'ランチャー', exotic: '特殊兵装',
};
/** 一覧の並び。主武器にある分類は必ず入れる(無いと、その分類の武器を選べなくなる) */
export const CLASS_ORDER: readonly WeaponClass[] = [
  'ar', 'smg', 'br', 'marksman', 'sniper', 'shotgun', 'lmg', 'launcher', 'pistol', 'exotic',
];
/** 武器の種類の呼び名。素手の枠だけが、拳銃と同じ分類を使っている */
export function classLabel(def: WeaponDef): string {
  return def.class === 'pistol' && def.slot === 'secondary' ? 'ハンドガン' : CLASS_LABEL[def.class];
}
export const GRENADE_LABEL: Readonly<Record<GrenadeKind, string>> = {
  frag: 'フラグ', smoke: 'スモーク', flash: 'フラッシュ', incendiary: '焼夷',
};
export const GRENADE_NOTE: Readonly<Record<GrenadeKind, string>> = {
  frag: '爆発する。長押しで時間を調整',
  smoke: '煙で見えなくする',
  flash: '敵の目をくらませる',
  incendiary: '落ちた場所がしばらく燃える',
};
export const BAR_AXES: readonly (readonly [keyof WeaponBars, string])[] = [
  ['power', '威力'], ['rate', '連射'], ['range', '射程'], ['control', '制御'], ['mobility', '機動'], ['handling', '取り回し'],
];

export function fireModeLabel(def: WeaponDef): string {
  if (def.mode === 'auto') return 'フルオート';
  return def.mode === 'burst' ? `${def.burstCount}点バースト` : '単発';
}

export function opticFits(id: string, def: WeaponDef): boolean {
  const spec = OPTIC_SPECS[id];
  if (spec?.fits) return spec.fits(def);
  return id === 'telescopic' ? fitsMagnified(def) : true;
}

/** 弾を使わない武器。装弾数は終わらない数を入れてあるだけで、部品を付ける所も無い */
export const isBladed = (def: WeaponDef): boolean => def.magazineSize >= 999;

/** その枠に付けられる物。消音器が一体の銃には銃口の部品を付けられない(射程だけ落ちて得が無い) */
export function attachmentChoices(slot: AttachmentSlot, def: WeaponDef): AttachmentDef[] {
  if (isBladed(def)) return [];
  if (slot === 'muzzle' && weaponHasIntegralSuppressor(def)) return [];
  return attachmentsForSlot(slot).filter((a) => slot !== 'sight' || opticFits(a.id, def));
}

export type SlotMap = Record<AttachmentSlot, string | null>;

export function slotMap(attachments: readonly string[]): SlotMap {
  const m = Object.fromEntries(ATTACHMENT_SLOTS.map(({ slot }) => [slot, null])) as SlotMap;
  for (const id of attachments) {
    const d = ATTACHMENT_DEFS[id];
    if (d) m[d.slot] = id;
  }
  return m;
}

/** 銃に合わない物と未解放の物を外す */
export function fitAttachments(attachments: readonly string[], def: WeaponDef, level: number): string[] {
  return ATTACHMENT_SLOTS.flatMap(({ slot }) => {
    const id = slotMap(attachments)[slot];
    const ok = id !== null && isUnlocked('attachment', id, level) && attachmentChoices(slot, def).some((a) => a.id === id);
    return ok ? [id] : [];
  });
}
