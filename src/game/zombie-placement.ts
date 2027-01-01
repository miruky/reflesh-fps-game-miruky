// ゾンビ面の置き物(ショップ・供物の台座)の場所選び。地形の調べ方は呼び出し側が渡す(純関数)。

export interface Spot {
  x: number;
  y: number;
  z: number;
}

const SHOP_FLOOR_MAX_Y = 0.5; // これより高い所(箱や屋根の上)は手が届きにくい
const SHOP_ANGLE_OFFSETS = [0, 0.22, -0.22, 0.44, -0.44, 0.66, -0.66, 0.88, -0.88];
const SHOP_RADIUS_OFFSETS = [0, -2, 2, -4, 4];

/**
 * 原点を中心とする半径 radius の基準角から、地形と重ならない床の高さの地点を探す。
 * 角度1段あたりの移動は数十mになるので、先に半径を小さくずらして設計位置の近くに留める。
 * 床の高さで置ける所が無ければ、重ならない中で最も低い地点(それも無ければ最も低い地点)。
 */
export function pickShopSpot(
  baseAngle: number,
  radius: number,
  groundY: (x: number, z: number) => number,
  blocked: (x: number, y: number, z: number) => boolean,
): Spot {
  let open: Spot | null = null;
  let lowest: Spot | null = null;
  for (const da of SHOP_ANGLE_OFFSETS) {
    for (const dr of SHOP_RADIUS_OFFSETS) {
      const x = Math.cos(baseAngle + da) * (radius + dr);
      const z = Math.sin(baseAngle + da) * (radius + dr);
      const spot = { x, y: groundY(x, z), z };
      if (!blocked(spot.x, spot.y, spot.z)) {
        if (spot.y <= SHOP_FLOOR_MAX_Y) return spot;
        if (!open || spot.y < open.y) open = spot;
      }
      if (!lowest || spot.y < lowest.y) lowest = spot;
    }
  }
  return open ?? lowest!;
}

const PEDESTAL_TURNS = [0, 1, -1, 2, -2, 3, -3, 4].map((k) => (k * Math.PI) / 4);
const PEDESTAL_DISTS = [4, 3, 2.5];
const PEDESTAL_GAP = 1.8;

/**
 * 供物の台座を横一列に置ける向きと距離を、正面4mから順に探す。
 * groundAt は置ける地点の高さを返し、置けなければ null。どの並びも置けなければ null。
 */
export function planPedestalSpots(
  origin: { x: number; z: number },
  yaw: number,
  count: number,
  half: number,
  groundAt: (x: number, z: number) => number | null,
): Spot[] | null {
  const mid = (count - 1) / 2;
  const clamp = (v: number): number => Math.min(half, Math.max(-half, v));
  // マップの隅では、境界の内側を起点にしないと台座が寄せられて重なる
  const ox = clamp(origin.x);
  const oz = clamp(origin.z);
  for (const turn of PEDESTAL_TURNS) {
    const fx = -Math.sin(yaw + turn);
    const fz = -Math.cos(yaw + turn);
    for (const dist of PEDESTAL_DISTS) {
      const spots: Spot[] = [];
      for (let i = 0; i < count; i += 1) {
        const x = clamp(ox + fx * dist - fz * (i - mid) * PEDESTAL_GAP);
        const z = clamp(oz + fz * dist + fx * (i - mid) * PEDESTAL_GAP);
        if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 1)) break; // 境界へ寄せられて重なる並び
        const y = groundAt(x, z);
        if (y === null) break;
        spots.push({ x, y, z });
      }
      if (spots.length === count) return spots;
    }
  }
  return null;
}
