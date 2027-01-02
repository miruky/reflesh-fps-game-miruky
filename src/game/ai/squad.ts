// 同じチームの目と耳。見つけた敵を少し遅れて分け合い、回り込みや制圧の役が重ならないようにする。

const CONTACTS = 12;
const DANGER_CELL = 8;
const DANGER_S = 14;

export interface Contact {
  uid: number;
  isPlayer: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  /** 最後に誰かが見た時刻 */
  at: number;
  by: number;
}

export type SquadRole = 'flank' | 'suppress' | 'grenade' | 'rush';

const ROLE_MAX: Record<SquadRole, number> = { flank: 2, suppress: 2, grenade: 1, rush: 3 };

/** 仲間が倒された辺りの危なさ。経路の手間に足す */
class DangerField {
  private readonly n: number;
  private readonly until: Float32Array;
  now = 0;

  constructor(private readonly half: number) {
    this.n = Math.ceil((half * 2) / DANGER_CELL) + 1;
    this.until = new Float32Array(this.n * this.n);
  }

  private cell(x: number, z: number): number {
    const i = Math.max(0, Math.min(this.n - 1, Math.floor((x + this.half) / DANGER_CELL)));
    const j = Math.max(0, Math.min(this.n - 1, Math.floor((z + this.half) / DANGER_CELL)));
    return j * this.n + i;
  }

  mark(x: number, z: number): void {
    this.until[this.cell(x, z)] = this.now + DANGER_S;
  }

  at(x: number, z: number): number {
    const left = this.until[this.cell(x, z)]! - this.now;
    return left > 0 ? 1.2 * (left / DANGER_S) + 0.3 : 0;
  }
}

export class Squad {
  readonly contacts: Contact[] = Array.from({ length: CONTACTS }, () => ({
    uid: -1, isPlayer: false, x: 0, y: 0, z: 0, vx: 0, vz: 0, at: -99, by: -1,
  }));
  readonly danger: DangerField;
  lastGrenadeAt = -99;
  private readonly roles: Record<SquadRole, { uid: number; until: number }[]> = {
    flank: [], suppress: [], grenade: [], rush: [],
  };

  constructor(readonly team: number, half: number) {
    this.danger = new DangerField(half);
  }

  report(uid: number, isPlayer: boolean, x: number, y: number, z: number, vx: number, vz: number, now: number, by: number): void {
    let slot = this.contacts[0]!;
    for (const c of this.contacts) {
      if (c.uid === uid) {
        slot = c;
        break;
      }
      if (c.at < slot.at) slot = c;
    }
    slot.uid = uid;
    slot.isPlayer = isPlayer;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = vx;
    slot.vz = vz;
    slot.at = now;
    slot.by = by;
  }

  forget(uid: number): void {
    for (const c of this.contacts) if (c.uid === uid) c.at = -99;
  }

  /** (x,z) にいちばん近い、maxAge 秒以内の知らせ。伝わるまでの遅れ delay より新しい物は含めない */
  nearest(x: number, z: number, now: number, maxAge: number, delay: number, reach: number): Contact | null {
    let best: Contact | null = null;
    let bestD = reach * reach;
    for (const c of this.contacts) {
      const age = now - c.at;
      if (age > maxAge || age < delay) continue;
      const d = (c.x - x) ** 2 + (c.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  }

  /** 役の枠を取る。既に持っていれば延ばす */
  claim(role: SquadRole, uid: number, now: number, holdS: number): boolean {
    const list = this.roles[role];
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const r = list[i]!;
      if (r.uid === uid) {
        r.until = now + holdS;
        return true;
      }
      if (r.until < now) list.splice(i, 1);
    }
    if (list.length >= ROLE_MAX[role]) return false;
    list.push({ uid, until: now + holdS });
    return true;
  }

  open(role: SquadRole, now: number): boolean {
    let busy = 0;
    for (const r of this.roles[role]) if (r.until >= now) busy += 1;
    return busy < ROLE_MAX[role];
  }

  active(role: SquadRole, now: number): boolean {
    for (const r of this.roles[role]) if (r.until >= now) return true;
    return false;
  }

  release(role: SquadRole, uid: number): void {
    for (const r of this.roles[role]) if (r.uid === uid) r.until = -1;
  }
}
