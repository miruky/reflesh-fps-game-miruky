import type { BoxSpec } from '../../game/stage';

const CELL = 8;

/** 当たり判定の箱を引いて、物を置ける地面かどうかを答える */
export class OpenGround {
  private readonly cells = new Map<number, BoxSpec[]>();

  constructor(boxes: readonly BoxSpec[], readonly half: number) {
    for (const b of boxes) {
      if (b.ghost || b.decor || b.legacyHorizon) continue;
      for (let x = Math.floor((b.x - b.w / 2) / CELL); x <= Math.floor((b.x + b.w / 2) / CELL); x += 1) {
        for (let z = Math.floor((b.z - b.d / 2) / CELL); z <= Math.floor((b.z + b.d / 2) / CELL); z += 1) {
          const key = x * 4096 + z;
          const list = this.cells.get(key);
          if (list) list.push(b);
          else this.cells.set(key, [b]);
        }
      }
    }
  }

  private at(x: number, z: number): readonly BoxSpec[] {
    return this.cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)) ?? [];
  }

  /** 足元の高さ。建物の低い床板の上なら、その上面 */
  floor(x: number, z: number): number {
    let y = 0;
    for (const b of this.at(x, z)) {
      const top = b.y + b.h / 2;
      if (top <= 0.5 && top > y && Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2) y = top;
    }
    return y;
  }

  /** 半径 r の中に、床から 1.8m までの箱が無いか */
  free(x: number, z: number, r: number): boolean {
    if (Math.abs(x) > this.half - 1 || Math.abs(z) > this.half - 1) return false;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        for (const b of this.at(x + dx * r, z + dz * r)) {
          if (b.y + b.h / 2 <= 0.5 || b.y - b.h / 2 > 1.8) continue;
          if (Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r) return false;
        }
      }
    }
    return true;
  }

  /** 高さ y の上に、別の箱が載っていないか */
  clearAbove(x: number, z: number, y: number): boolean {
    return !this.at(x, z).some((b) =>
      b.y + b.h / 2 > y + 0.05 && b.y - b.h / 2 < y + 1.2 && Math.abs(x - b.x) < b.w / 2 + 0.3 && Math.abs(z - b.z) < b.d / 2 + 0.3);
  }

  /** 頭の上に床や屋根があるか */
  roofed(x: number, z: number): boolean {
    return this.at(x, z).some((b) =>
      b.y - b.h / 2 > 1.8 && Math.abs(x - b.x) < b.w / 2 && Math.abs(z - b.z) < b.d / 2);
  }
}
