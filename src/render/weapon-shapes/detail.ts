// 表面の小物(ピン、ねじ、切り替えレバー、分割線、刻印)。銃ごとの寸法表は持たず、
// 組み上がった形を横から測って、平らな面が空いている所にだけ付ける。浮きもめり込みも起きない。
import * as THREE from 'three';
import { bevelBox, latheZ, prismX } from './solids';

type Family = THREE.BufferGeometry[];

const BIN = 0.012;

/** 横(±X)か上(+Y)から見た一番外の面。上から見る時は、引数の y が銃の x になる */
export class SideProbe {
  private readonly tris: number[] = [];
  // 面を前後位置で分けておく。全部を毎回調べると、銃の組み立てが目に見えて遅くなる
  private readonly bins = new Map<number, number[]>();

  constructor(families: readonly Family[], readonly side: -1 | 1, top = false) {
    for (const family of families) {
      for (const g of family) {
        const p = g.attributes.position!;
        const v = (i: number): number => (top ? p.getX(i) : p.getY(i));
        const w = (i: number): number => (top ? p.getY(i) : p.getX(i));
        for (let i = 0; i + 2 < p.count; i += 3) {
          const az = p.getZ(i), ay = v(i);
          const bz = p.getZ(i + 1), by = v(i + 1);
          const cz = p.getZ(i + 2), cy = v(i + 2);
          const area = (bz - az) * (cy - ay) - (cz - az) * (by - ay);
          if (Math.abs(area) < 1e-9) continue;
          const at = this.tris.length;
          for (let k = Math.floor(Math.min(az, bz, cz) / BIN); k <= Math.floor(Math.max(az, bz, cz) / BIN); k += 1) {
            const bin = this.bins.get(k);
            if (bin) bin.push(at);
            else this.bins.set(k, [at]);
          }
          this.tris.push(
            az, ay, w(i), bz, by, w(i + 1), cz, cy, w(i + 2),
            Math.min(az, bz, cz), Math.max(az, bz, cz), Math.min(ay, by, cy), Math.max(ay, by, cy),
          );
        }
      }
    }
  }

  at(z: number, y: number): number | null {
    const t = this.tris;
    let best: number | null = null;
    for (const i of this.bins.get(Math.floor(z / BIN)) ?? []) {
      if (z < t[i + 9]! || z > t[i + 10]! || y < t[i + 11]! || y > t[i + 12]!) continue;
      const az = t[i]!, ay = t[i + 1]!, bz = t[i + 3]!, by = t[i + 4]!, cz = t[i + 6]!, cy = t[i + 7]!;
      const area = (bz - az) * (cy - ay) - (cz - az) * (by - ay);
      const u = ((z - az) * (cy - ay) - (cz - az) * (y - ay)) / area;
      const v = ((bz - az) * (y - ay) - (z - az) * (by - ay)) / area;
      if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
      const x = t[i + 2]! + (t[i + 5]! - t[i + 2]!) * u + (t[i + 8]! - t[i + 2]!) * v;
      if (best === null || x * this.side > best * this.side) best = x;
    }
    return best;
  }

  /** 幅 dz、高さ dy の平らな面があれば、その x */
  flat(z: number, y: number, dz: number, dy: number): number | null {
    let lo = Infinity;
    let hi = -Infinity;
    const nz = Math.max(2, Math.ceil(dz / 0.008));
    for (let i = 0; i <= nz; i += 1) {
      for (let j = 0; j <= 2; j += 1) {
        const x = this.at(z - dz / 2 + (dz * i) / nz, y - dy / 2 + (dy * j) / 2);
        if (x === null) return null;
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
        if (hi - lo > 0.0007) return null;
      }
    }
    return this.side < 0 ? lo : hi;
  }

  /** 望みの場所の近くで、空いている平らな面を探す */
  find(z: number, y: number, dz: number, dy: number, reachZ = 0.05, reachY = 0.02): { x: number; y: number; z: number } | null {
    for (const ky of [0, 1, -1, 2, -2]) {
      for (const kz of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
        const pz = z + (kz * reachZ) / 4;
        const py = y + (ky * reachY) / 2;
        const x = this.flat(pz, py, dz, dy);
        if (x !== null) return { x, y: py, z: pz };
      }
    }
    return null;
  }
}

// 3x5の文字。上の行から、左の画素が上の桁
const FONT: Record<string, number[]> = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [3, 4, 4, 4, 3], D: [6, 5, 5, 5, 6], E: [7, 4, 6, 4, 7], F: [7, 4, 6, 4, 4],
  G: [3, 4, 5, 5, 3], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7], J: [1, 1, 1, 5, 2], K: [5, 5, 6, 5, 5], L: [4, 4, 4, 4, 7],
  M: [5, 7, 7, 5, 5], N: [6, 5, 5, 5, 5], O: [2, 5, 5, 5, 2], P: [6, 5, 6, 4, 4], Q: [2, 5, 5, 6, 3], R: [6, 5, 6, 5, 5],
  S: [3, 4, 2, 1, 6], T: [7, 2, 2, 2, 2], U: [5, 5, 5, 5, 7], V: [5, 5, 5, 5, 2], W: [5, 5, 7, 7, 5], X: [5, 5, 2, 5, 5],
  Y: [5, 5, 2, 2, 2], Z: [7, 1, 2, 4, 7], '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [6, 1, 2, 4, 7],
  '3': [6, 1, 2, 1, 6], '4': [5, 5, 7, 1, 1], '5': [7, 4, 6, 1, 6], '6': [3, 4, 7, 5, 7], '7': [7, 1, 2, 2, 2],
  '8': [7, 5, 7, 5, 7], '9': [7, 5, 7, 1, 6], '-': [0, 0, 7, 0, 0], '.': [0, 0, 0, 0, 2],
};
const GLYPH_PX = 0.00115;
export const textWidth = (text: string, px = GLYPH_PX): number => text.length * 4 * px - px;

/** 側面の刻印。文字の並びは、その側から見て左から右 */
export function engrave(text: string, side: -1 | 1, x: number, y: number, z: number, px = GLYPH_PX): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const total = textWidth(text, px);
  const dir = side < 0 ? 1 : -1;
  for (let i = 0; i < text.length; i += 1) {
    const rows = FONT[text[i]!];
    if (!rows) continue;
    for (let row = 0; row < 5; row += 1) {
      for (let col = 0; col < 3;) {
        if (!(rows[row]! & (4 >> col))) { col += 1; continue; }
        let end = col + 1;
        while (end < 3 && rows[row]! & (4 >> end)) end += 1;
        const plane = new THREE.PlaneGeometry((end - col) * px * 1.02, px * 1.02);
        plane.rotateY((side * Math.PI) / 2);
        const along = -total / 2 + i * 4 * px + ((col + end) / 2) * px;
        plane.translate(x + side * 0.00025, y + (2 - row) * px, z + dir * along);
        out.push(plane);
        col = end;
      }
    }
  }
  return out;
}

/** 側面から少し出た丸い部品(ピン、ねじの頭) */
export function boss(side: -1 | 1, radius: number, height: number, segments = 10): THREE.BufferGeometry {
  const c = Math.min(height * 0.6, radius * 0.25);
  const g = latheZ([[0, 0.001], [radius, 0.001], [radius, -height + c], [radius - c, -height], [0, -height]], segments);
  g.rotateY((-side * Math.PI) / 2);
  return g;
}

export interface DecorColors {
  readonly body: number;
  readonly dark: number;
  readonly polish: number;
  readonly ink: number;
}

export interface DecorSink {
  put(family: 'metal' | 'polish', geometry: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rx?: number): void;
}

export interface DecorSpec {
  /** 刻印の2行 */
  readonly name: string;
  readonly serial: string;
  /** 引き金のある銃か(切り替えレバーを付ける) */
  readonly trigger: boolean;
  /** 部品を探す前後の範囲 */
  readonly front: number;
  readonly rear: number;
}

/** 両側面へ小物を付ける。一人称で見えるのは左側なので、左を多くする */
export function decorateSides(families: readonly Family[], spec: DecorSpec, colors: DecorColors, sink: DecorSink): void {
  for (const side of [-1, 1] as const) {
    const probe = new SideProbe(families, side);
    const used: Array<[number, number, number, number]> = [];
    const find = (z: number, y: number, dz: number, dy: number, reachZ = 0.06, reachY = 0.024): { x: number; y: number; z: number } | null => {
      for (const shift of [0, 0.06, -0.06]) {
        const hit = probe.find(z + shift, y, dz, dy, reachZ, reachY);
        if (!hit) continue;
        if (used.some(([uz, uy, w, h]) => Math.abs(hit.z - uz) < (dz + w) / 2 && Math.abs(hit.y - uy) < (dy + h) / 2)) continue;
        used.push([hit.z, hit.y, dz, dy]);
        return hit;
      }
      return null;
    };
    if (side < 0) {
      const w = textWidth(spec.name);
      const mark = find(-0.03, 0.012, w + 0.006, 0.016, 0.12, 0.03);
      if (mark) {
        for (const g of engrave(spec.name, side, mark.x, mark.y + 0.0045, mark.z)) sink.put('polish', g, colors.ink, 0, 0, 0);
        for (const g of engrave(spec.serial, side, mark.x, mark.y - 0.004, mark.z, GLYPH_PX * 0.75)) sink.put('polish', g, colors.ink, 0, 0, 0);
      }
      if (spec.trigger) {
        const sel = find(0.062, 0, 0.026, 0.022);
        if (sel) {
          sink.put('metal', boss(side, 0.0085, 0.002, 14), colors.dark, sel.x, sel.y, sel.z);
          sink.put('polish', bevelBox(0.003, 0.0052, 0.023, 0.001), colors.polish, sel.x + side * 0.003, sel.y, sel.z + 0.006, 0.28);
          sink.put('polish', boss(side, 0.0032, 0.0044, 8), colors.polish, sel.x, sel.y, sel.z);
          for (const [dz, dy, c] of [[-0.012, 0.006, 0xc8c8c8], [-0.012, -0.006, 0xa8221c]] as const) {
            if (probe.at(sel.z + dz, sel.y + dy) === null) continue;
            const dot = new THREE.PlaneGeometry(0.0028, 0.0028);
            dot.rotateY((side * Math.PI) / 2);
            sink.put('polish', dot, c, sel.x + side * 0.0003, sel.y + dy, sel.z + dz);
          }
        }
      }
    }
    for (const [z, y] of [[0.085, -0.022], [-0.105, -0.02], [0.02, -0.03]] as const) {
      const pin = find(z, y, 0.013, 0.013);
      if (!pin) continue;
      sink.put('polish', boss(side, 0.0048, 0.0014, 12), colors.polish, pin.x, pin.y, pin.z);
      sink.put('metal', boss(side, 0.0022, 0.0019, 8), colors.dark, pin.x, pin.y, pin.z);
    }
    for (const [z, y] of [[spec.front * 0.72, 0.012], [spec.front * 0.4, -0.004], [spec.rear * 0.8, 0.018], [-0.06, 0.03]] as const) {
      const screw = find(z, y, 0.01, 0.01, 0.05, 0.016);
      if (!screw) continue;
      sink.put('polish', boss(side, 0.0036, 0.0012, 10), colors.body, screw.x, screw.y, screw.z);
      sink.put('metal', bevelBox(0.0006, 0.0048, 0.0011, 0.0002), colors.dark, screw.x + side * 0.0013, screw.y, screw.z, z * 37);
    }
    // 部品の合わせ目
    for (const [z, y, len] of [[-0.04, -0.012, 0.09], [0.05, 0.022, 0.07], [-0.13, 0.002, 0.06], [-0.2, 0.026, 0.05]] as const) {
      const seam = find(z, y, len, 0.003, 0.04, 0.008);
      if (!seam) continue;
      sink.put('metal', bevelBox(0.0007, 0.0013, len, 0.0002), colors.dark, seam.x + side * 0.0001, seam.y, seam.z);
    }
    // 冷却や軽量化の長穴
    for (let i = 0; i < 4; i += 1) {
      const slot = find(spec.front * 0.82 + i * 0.038, 0.006, 0.03, 0.013, 0.012, 0.03);
      if (!slot) continue;
      const shape = prismX([[-0.012, -0.002], [-0.009, -0.0045], [0.009, -0.0045], [0.012, -0.002], [0.012, 0.002], [0.009, 0.0045], [-0.009, 0.0045], [-0.012, 0.002]], 0.0012, 0.0004);
      sink.put('metal', shape, colors.dark, slot.x + side * 0.0001, slot.y, slot.z);
    }
  }
}

/**
 * 上の面が平らで空いている区間に、放熱の畝とねじを並べる。一番見える面が一枚板にならないようにする。
 * 照準線(sightY)に近い面は薄い溝だけにし、塞ぐ高さには何も置かない
 */
export function decorateTop(families: readonly Family[], front: number, rear: number, sightY: number, colors: DecorColors, sink: DecorSink): void {
  const probe = new SideProbe(families, 1, true);
  let run = 0;
  for (let z = rear - 0.014; z > front; z -= 0.0105) {
    const y = probe.flat(z, 0, 0.005, 0.02);
    if (y === null || y > sightY - 0.0062) {
      run = 0;
      continue;
    }
    run += 1;
    if (y > sightY - 0.016) {
      sink.put('metal', bevelBox(0.017, 0.0005, 0.0036, 0.0001), colors.dark, 0, y + 0.0001, z);
      continue;
    }
    // 8本ごとに一区切りして、継ぎ目とねじを置く
    if (run % 9 === 0) {
      for (const x of [-0.008, 0.008] as const) {
        if (probe.flat(z, x, 0.008, 0.008) === null) continue;
        const head = boss(1, 0.0033, 0.0011, 10);
        head.rotateZ(Math.PI / 2);
        sink.put('polish', head, colors.polish, x, y, z);
      }
      continue;
    }
    sink.put('metal', bevelBox(0.019, 0.0026, 0.0052, 0.0009), colors.body, 0, y + 0.0009, z);
  }
}
