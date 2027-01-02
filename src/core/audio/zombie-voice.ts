// ゾンビの声の形(純関数)。実際の音とバンクの焼き付けの両方がここを読む。
export type ZombieVocalKind = 'spawn' | 'close' | 'hurt' | 'death';
export const ZOMBIE_VOCAL_KINDS: readonly ZombieVocalKind[] = ['spawn', 'close', 'hurt', 'death'];

// variant(0..2)は音域倍率 0.85/1.0/1.18 の3声(個体差)。範囲外は3で折り返す。
export function zombieVocalRecipe(
  kind: ZombieVocalKind,
  variant = 0,
): { f1: number; f1End: number; f2: number; f2End: number; durS: number; gain: number; growlHz: number } {
  const vMul = [0.85, 1, 1.18][((Math.floor(variant) % 3) + 3) % 3]!;
  switch (kind) {
    case 'spawn': // 低い呻き(現れの遠吠え)
      return { f1: 300 * vMul, f1End: 240 * vMul, f2: 900 * vMul, f2End: 760 * vMul, durS: 0.5, gain: 0.3, growlHz: 82 * vMul };
    case 'close': // 威嚇の唸り(接近。上ずるフォルマント)
      return { f1: 520 * vMul, f1End: 620 * vMul, f2: 1500 * vMul, f2End: 1750 * vMul, durS: 0.32, gain: 0.42, growlHz: 96 * vMul };
    case 'hurt': // 短い悲鳴(急落するフォルマント)
      return { f1: 640 * vMul, f1End: 430 * vMul, f2: 1800 * vMul, f2End: 1150 * vMul, durS: 0.16, gain: 0.38, growlHz: 120 * vMul };
    case 'death': // 落ちていく喉鳴り(最長)
      return { f1: 360 * vMul, f1End: 190 * vMul, f2: 1000 * vMul, f2End: 540 * vMul, durS: 0.62, gain: 0.4, growlHz: 74 * vMul };
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
}
