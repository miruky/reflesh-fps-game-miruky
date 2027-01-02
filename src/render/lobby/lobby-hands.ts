import type { WeaponDef } from '../../game/weapons';
import { WEAPON_DEFS } from '../../game/weapons';
import { classDefault } from '../../game/optics';
import { HandActor } from '../hands/hand-rig';

export interface LobbyHands {
  readonly left: HandActor;
  readonly right: HandActor;
}

/** 手の握り方を決める形。試合の ViewModel と同じ決め方 */
export function resolveHandShape(weaponId: string): { def: WeaponDef; shape: string } | null {
  const def = WEAPON_DEFS[weaponId];
  return def ? { def, shape: def.shape ?? classDefault(def.class) } : null;
}

/** 袖の長さ(m)。一人称の手の腕は画面の外まで続くので、兵士の前腕につながる所で切る */
const CUFF = 0.055;

export function createLobbyHands(): LobbyHands {
  return { left: shortSleeve(new HandActor(-1)), right: shortSleeve(new HandActor(1)) };
}

function shortSleeve(actor: HandActor): HandActor {
  const geometry = actor.mesh.geometry.clone();
  const at = geometry.getAttribute('position');
  const index = geometry.getIndex();
  if (index) {
    const keep: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      const tri = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      // 腕は手首から +Z へ伸びている
      if (tri.every((v) => at.getZ(v) < CUFF)) keep.push(...tri);
    }
    geometry.setIndex(keep);
  }
  actor.mesh.geometry = geometry;
  actor.mesh.castShadow = true;
  actor.mesh.receiveShadow = true;
  return actor;
}
