// 武器の定義から、鳴らす銃声の分類とリロードの手触りを決める。
import type { SoundProfile, WeaponDef } from '../../game/weapons';
import type { GunClass } from './synth/guns';
import type { ReloadFamily } from './synth/reload';

export interface WeaponSound {
  cls: GunClass;
  family: ReloadFamily;
  /** 撃つたびに手動で送る(ポンプ) */
  pump: boolean;
  /** 撃つたびに手動で送る(ボルト) */
  bolt: boolean;
  /** 弾倉容量(最後の2割で機構音を変える) */
  magSize: number;
  /** 弓・扇・杖など、専用の音を持つ兵装 */
  special?: NonNullable<WeaponDef['special']>;
}

export function gunClassFor(profile: SoundProfile): GunClass {
  return profile === 'dmr' ? 'sniper' : profile;
}

const PUMP_IDS: ReadonlySet<string> = new Set(['hiiragi-sg', 'aoshigi-sg']);

type SoundedDef = Pick<WeaponDef, 'id' | 'class' | 'soundProfile' | 'special' | 'scope' | 'magazineSize'>;

// 発砲のたびに呼ぶので定義ごとに覚えておく
const cache = new WeakMap<SoundedDef, WeaponSound>();

export function weaponSound(def: SoundedDef): WeaponSound {
  let hit = cache.get(def);
  if (!hit) {
    hit = describe(def);
    cache.set(def, hit);
  }
  return hit;
}

function describe(def: SoundedDef): WeaponSound {
  let cls = gunClassFor(def.soundProfile);
  if (def.class === 'launcher') cls = 'launcher';
  else if (def.id === 'taka-revolver' || def.id === 'gouen-musket') cls = 'magnum';

  let family: ReloadFamily = 'rifle';
  if (def.special === 'bow') family = 'bow';
  else if (def.special === 'staff' || def.special === 'beam' || def.special === 'fan') family = 'staff';
  else if (def.class === 'launcher') family = 'rocket';
  else if (def.id === 'gouen-musket') family = 'musket';
  else if (def.id === 'taka-revolver') family = 'cylinder';
  else if (PUMP_IDS.has(def.id)) family = 'shells';
  else if (def.id === 'raitei-lmg') family = 'pan';
  else if (def.class === 'lmg') family = 'lmg';
  else if (def.class === 'sniper') family = 'sniper';
  else if (def.class === 'smg') family = 'smg';
  else if (def.class === 'pistol') family = 'pistol';

  return {
    cls,
    family,
    pump: PUMP_IDS.has(def.id),
    bolt: def.scope === true && def.class === 'sniper',
    magSize: def.magazineSize,
    special: def.special,
  };
}

/** 敵の兵種(見た目)と格から銃声を決める。弾道や威力には関わらない。 */
export function botSoundProfile(kind: string, tier: string, variant: string): SoundProfile {
  if (kind === 'turret') return 'lmg';
  if (kind === 'drone') return 'smg';
  if (kind === 'tank') return 'shotgun';
  if (tier === 'boss') return 'lmg';
  if (tier === 'elite') return 'br';
  switch (variant) {
    case 'breacher':
      return 'br';
    case 'scout':
    case 'medic':
      return 'smg';
    case 'marksman':
      return 'marksman';
    case 'support':
      return 'lmg';
    default:
      return 'ar';
  }
}
