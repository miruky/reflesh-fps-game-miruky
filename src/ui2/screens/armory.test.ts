import { describe, expect, it } from 'vitest';
import { ATTACHMENT_DEFS, ATTACHMENT_SLOTS } from '../../game/attachments';
import { isUnlocked } from '../../game/progression';
import { PRIMARY_IDS, WEAPON_DEFS } from '../../game/weapons';
import { weaponHasIntegralSuppressor } from '../../render/viewmodel';
import { CLASS_LABEL, CLASS_ORDER, attachmentChoices, classLabel, fitAttachments, slotMap } from './weapon-info';

describe('装備の一覧', () => {
  it('主武器の全部が、どれかの分類に1回だけ出る', () => {
    const listed = CLASS_ORDER.flatMap((c) => PRIMARY_IDS.filter((id) => WEAPON_DEFS[id]?.class === c));
    expect([...listed].sort()).toEqual([...PRIMARY_IDS].sort());
    for (const c of CLASS_ORDER) expect(CLASS_LABEL[c]).not.toBe('');
  });
});

describe('装着の決まり', () => {
  const ar = WEAPON_DEFS['kaede-ar']!;
  const silenced = WEAPON_DEFS['sasameki-smg']!;
  const all = Object.keys(ATTACHMENT_DEFS);

  it('消音器が一体の銃には、銃口の部品を出さず、残っていても外す', () => {
    expect(weaponHasIntegralSuppressor(silenced)).toBe(true);
    expect(weaponHasIntegralSuppressor(ar)).toBe(false);
    expect(attachmentChoices('muzzle', silenced)).toEqual([]);
    expect(attachmentChoices('muzzle', ar).length).toBeGreaterThan(0);
    const muzzle = attachmentChoices('muzzle', ar)[0]!.id;
    expect(fitAttachments([muzzle], ar, 9999)).toEqual([muzzle]);
    expect(fitAttachments([muzzle], silenced, 9999)).toEqual([]);
  });

  it('弾を使わない武器には、部品を付けられない', () => {
    for (const id of ['fists', 'fujin-fan'])
      for (const { slot } of ATTACHMENT_SLOTS) expect(attachmentChoices(slot, WEAPON_DEFS[id]!), `${id} ${slot}`).toEqual([]);
  });

  it('サブの拳銃を「格闘」と呼ばない', () => {
    expect(classLabel(WEAPON_DEFS['suzume']!)).toBe('ハンドガン');
    expect(classLabel(WEAPON_DEFS['fists']!)).toBe('格闘');
  });

  it('未解放の物を外す。1つの枠には1つだけ残る', () => {
    const locked = all.filter((id) => !isUnlocked('attachment', id, 1));
    expect(locked.length).toBeGreaterThan(0);
    expect(fitAttachments(locked, ar, 1)).toEqual([]);
    const kept = fitAttachments(all, ar, 9999);
    expect(kept.length).toBe(ATTACHMENT_SLOTS.length);
    expect(Object.values(slotMap(kept)).every(Boolean)).toBe(true);
  });

  it('合わない照準は選べない', () => {
    for (const id of PRIMARY_IDS) {
      const def = WEAPON_DEFS[id]!;
      const ids = attachmentChoices('sight', def).map((a) => a.id);
      expect(fitAttachments(['telescopic'], def, 9999).includes('telescopic'), id).toBe(ids.includes('telescopic'));
    }
  });
});
