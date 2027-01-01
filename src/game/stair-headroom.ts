import type { BoxSpec } from './stage';

const HEADROOM = 2.4; // 段の上面から空ける高さ。2.05m では登る途中で頭が当たる
const APPROACH = 1.4; // 登り口の手前も空ける長さ
const THIN_SLAB = 0.6; // この厚さまでの床板は、厚み全体を抜く
const MIN_PIECE = 0.05;
const BODY_HALF_WIDTH = 0.4; // 段の中央を通る体の幅の半分

// [minX, minY, minZ, maxX, maxY, maxZ]
type Bounds = [number, number, number, number, number, number];

const boundsOf = (b: BoxSpec): Bounds => [
  b.x - b.w / 2, b.y - b.h / 2, b.z - b.d / 2, b.x + b.w / 2, b.y + b.h / 2, b.z + b.d / 2,
];

const sized = (b: Bounds) => ({
  x: (b[0] + b[3]) / 2, y: (b[1] + b[4]) / 2, z: (b[2] + b[5]) / 2,
  w: b[3] - b[0], h: b[4] - b[1], d: b[5] - b[2],
});

function intersection(a: Bounds, b: Bounds): Bounds | null {
  const out = [
    Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2]),
    Math.min(a[3], b[3]), Math.min(a[4], b[4]), Math.min(a[5], b[5]),
  ] as Bounds;
  return out[3] - out[0] > 1e-4 && out[4] - out[1] > 1e-4 && out[5] - out[2] > 1e-4 ? out : null;
}

// 段の通り道。steps は登る順。halfWidth を渡すと段の中央の細い帯だけにする
function clearanceOf(steps: readonly BoxSpec[], halfWidth?: number): Bounds[] {
  const volumes = steps.map((step): Bounds => {
    const b = boundsOf(step);
    return [b[0], b[4] + 0.02, b[2], b[3], b[4] + HEADROOM, b[5]];
  });
  const [first, second] = [steps[0]!, steps[1]!];
  const dx = Math.sign(Math.round((second.x - first.x) * 10));
  const dz = Math.sign(Math.round((second.z - first.z) * 10));
  const v = volumes[0]!;
  volumes.push([
    v[0] - (dx > 0 ? APPROACH : 0), v[1], v[2] - (dz > 0 ? APPROACH : 0),
    v[3] + (dx < 0 ? APPROACH : 0), v[4], v[5] + (dz < 0 ? APPROACH : 0),
  ]);
  if (halfWidth === undefined) return volumes;
  const side = dx !== 0 ? 2 : 0;
  const center = side === 2 ? first.z : first.x;
  for (const volume of volumes) {
    volume[side] = Math.max(volume[side]!, center - halfWidth);
    volume[side + 3] = Math.min(volume[side + 3]!, center + halfWidth);
  }
  return volumes;
}

// box から cut を除いた残り(最大6個)
function subtract(box: Bounds, cut: Bounds): Bounds[] {
  if (!intersection(box, cut)) return [box];
  const pieces: Bounds[] = [];
  const rest: Bounds = [...box];
  for (const axis of [0, 2, 1]) {
    if (cut[axis]! > rest[axis]! + MIN_PIECE) {
      const piece: Bounds = [...rest];
      piece[axis + 3] = cut[axis]!;
      pieces.push(piece);
    }
    rest[axis] = Math.max(rest[axis]!, cut[axis]!);
    if (cut[axis + 3]! < rest[axis + 3]! - MIN_PIECE) {
      const piece: Bounds = [...rest];
      piece[axis] = cut[axis + 3]!;
      pieces.push(piece);
    }
    rest[axis + 3] = Math.min(rest[axis + 3]!, cut[axis + 3]!);
  }
  return pieces;
}

/**
 * stairFlight を持つ階段の上で頭がつかえる床や壁を切り欠く。
 * 対象は段と同じ建物の箱だけ。切り分けた箱は carved に元の形と開口を持つ。
 */
export function carveStairHeadroom(boxes: readonly BoxSpec[]): BoxSpec[] {
  const flights = new Map<string, BoxSpec[]>();
  for (const box of boxes) {
    if (!box.stairFlight) continue;
    const steps = flights.get(box.stairFlight);
    if (steps) steps.push(box);
    else flights.set(box.stairFlight, [box]);
  }
  const cuts = new Map<BoxSpec, Bounds[]>();
  for (const steps of flights.values()) {
    if (steps.length < 2) continue;
    const volumes = clearanceOf(steps);
    const path = clearanceOf(steps, BODY_HALF_WIDTH);
    const { district, landmarkId } = steps[0]!;
    for (const box of boxes) {
      if (box.stairFlight || box.ghost || box.decor || box.legacyHorizon) continue;
      if (box.district !== district || box.landmarkId !== landmarkId) continue;
      const bounds = boundsOf(box);
      // 段の端に沿うだけの壁は、避けて登れるので残す
      if (!path.some((volume) => intersection(bounds, volume))) continue;
      // この階段が通る範囲をひとまとめにした開口
      let cut: Bounds | null = null;
      for (const volume of volumes) {
        const hit = intersection(bounds, volume);
        if (!hit) continue;
        cut = cut
          ? [
              Math.min(cut[0], hit[0]), Math.min(cut[1], hit[1]), Math.min(cut[2], hit[2]),
              Math.max(cut[3], hit[3]), Math.max(cut[4], hit[4]), Math.max(cut[5], hit[5]),
            ]
          : hit;
      }
      if (!cut) continue;
      if (box.h <= THIN_SLAB) {
        cut[1] = bounds[1];
        cut[4] = bounds[4];
      }
      const list = cuts.get(box);
      if (list) list.push(cut);
      else cuts.set(box, [cut]);
    }
  }
  return boxes.flatMap((box) => {
    const holes = cuts.get(box);
    if (!holes) return [box];
    let pieces: Bounds[] = [boundsOf(box)];
    for (const hole of holes) pieces = pieces.flatMap((piece) => subtract(piece, hole));
    const carved = {
      original: { x: box.x, y: box.y, z: box.z, w: box.w, h: box.h, d: box.d },
      voids: holes.map(sized),
    };
    return pieces.map((piece): BoxSpec => ({ ...box, ...sized(piece), carved }));
  });
}

/** 段の並びに、1本の階段であることを記す。 */
export function asStairFlight(id: string, steps: BoxSpec[]): BoxSpec[] {
  return steps.map((step) => ({ ...step, stairFlight: id }));
}
