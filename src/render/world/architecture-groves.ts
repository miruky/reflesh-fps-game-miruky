import { mulberry32 } from '../../core/rng';
import type { Cells } from './architecture';
import type { SolidField } from './architecture-boxes';
import { card } from './architecture-foliage';
import { shade, tinted, type Paint } from './architecture-mesh';
import type { Kit } from './architecture-kit';

/** 壁ぎわに竹を植えるステージと、株の数 */
const GROVES: Readonly<Record<string, number>> = { chikurin: 130 };
/** 葉を出す一番低い高さ(m)。これより下に葉があると、撃ち合う相手が隠れる */
const CLEAR = 3.6;

/**
 * 家と塀の際から、通りの上へしなだれる竹。稈は壁のすぐ外に立て、体が届かない所に収める。
 * 通りの両側が緑の屋根で覆われ、足元と目の高さは開いたまま残る。
 */
export function dressGroves(field: SolidField, kit: Kit, cells: Cells, stage: { readonly id: string; readonly size: number; readonly seed: number }): number {
  const want = GROVES[stage.id] ?? 0;
  if (want === 0) return 0;
  const rand = mulberry32(stage.seed ^ 0x2ba317);
  const half = stage.size / 2;
  const walls = field.solids.filter((s) => !s.spec.breakable && s.y0 < 0.3 && s.y1 > 2 && Math.max(s.spec.w, s.spec.d) > 2.4 && s.role !== 'stair' && s.role !== 'glass' && s.role !== 'dressing');
  if (walls.length === 0) return 0;
  const culm = tinted(kit.paints.leaf, '#b9c078', 0.8);
  const leaf: Paint = tinted(kit.paints.leaf, '#dfe8b8', 0.7);
  const placed: [number, number][] = [];
  for (let tries = 0; tries < want * 40 && placed.length < want; tries += 1) {
    const s = walls[Math.floor(rand() * walls.length)]!;
    const side = Math.floor(rand() * 4);
    const nx = [1, -1, 0, 0][side]!;
    const nz = [0, 0, 1, -1][side]!;
    const long = nx === 0 ? s.spec.w : s.spec.d;
    if (long < 2.4) continue;
    const t = (rand() - 0.5) * (long - 1.4);
    const x = s.spec.x + nx * (s.spec.w / 2 + 0.2) + (nx === 0 ? t : 0);
    const z = s.spec.z + nz * (s.spec.d / 2 + 0.2) + (nz === 0 ? t : 0);
    if (Math.abs(x) > half - 2 || Math.abs(z) > half - 2 || placed.some(([px, pz]) => Math.hypot(px - x, pz - z) < 5)) continue;
    const [mx, mz] = [x + nx * 1.6, z + nz * 1.6];
    // 軒や渡り廊下を突き抜けない
    if (field.near(mx - 1.5, mz - 1.5, mx + 1.5, mz + 1.5).some((o) => o !== s && o.y1 > 1.2)) continue;
    placed.push([x, z]);
    const c = cells.at(x, z);
    const n = 3 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i += 1) {
      const along = (i - (n - 1) / 2) * 0.32 + (rand() - 0.5) * 0.2;
      const bx = x + nz * along;
      const bz = z + nx * along;
      const h = 7.5 + rand() * 4.5;
      // 上ほど通りの側へ曲がる。根元は真っすぐで、目の高さでは壁から離れない
      const over = 1.1 + rand() * 1.9;
      const drift = (rand() - 0.5) * 1.6;
      const at = (k: number): [number, number, number] => {
        const q = k ** 2.4;
        return [bx + nx * over * q + nz * drift * q, h * k, bz + nz * over * q + nx * drift * q];
      };
      const tone = shade(culm, 0.62 + rand() * 0.3);
      c.base.tube(bx, 0, bz, ...at(0.5), 0.048, 4, tone, 0.7, 0.042);
      c.base.tube(...at(0.5), ...at(0.92), 0.042, 4, tone, 1, 0.02);
      const p = shade(leaf, 1.05 + rand() * 0.6);
      const from = CLEAR / h;
      const sprigs = 11;
      for (let j = 0; j < sprigs; j += 1) {
        const k = from + ((1 - from) * (j + 0.5)) / sprigs;
        const a = j * 2.4 + i * 1.7 + rand() * 0.6;
        const len = (2.3 - k * 0.9) * (0.8 + rand() * 0.4);
        const w = len * 0.42;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const fall = 0.25 - rand() * 0.55;
        // 垂れた葉先も、目の高さまでは下ろさない
        const drop = Math.max((CLEAR - 0.9 - h * k) / len, fall);
        card(c.leaf, at(k), [cs * len, drop * len, sn * len], [-sn * w * 0.85, w * 0.5, cs * w * 0.85], [cs * 0.3, 1, sn * 0.3], 'bamboo', p, 0.72 + k * 0.2, 1);
      }
    }
  }
  return placed.length;
}
