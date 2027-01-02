// 帝王の色(線形)。1を超える値はブルームで淡くにじむので、芯の細い所だけに使う。
import * as THREE from 'three';

const c = (hex: number, gain = 1): THREE.Color => new THREE.Color(hex).multiplyScalar(gain);

export const HUE = {
  ink: c(0x07020c),
  abyss: c(0x24003f),
  violet: c(0x7b1cff, 1.15),
  violetHot: c(0xc07bff, 1.35),
  magenta: c(0xff36c8, 1.1),
  white: c(0xffffff, 1.25),
  cyan: c(0x49cdff, 1.2),
  blue: c(0x1f5cff, 1.1),
  deepBlue: c(0x07164f),
  gold: c(0xffb52e, 1.15),
  goldHot: c(0xffe9a8, 1.35),
  ember: c(0xff6a1a, 1.2),
  crimson: c(0xff1f3d, 1.1),
  blaze: c(0xe02a04, 1.05),
  flare: c(0xffb020, 1.1),
  dust: c(0x6f675c),
  ash: c(0x2c2833),
  wind: c(0x8dffe0, 1.1),
  silver: c(0xc9d9ff, 1.15),
} as const;

export type EmperorKind = 'dark' | 'raitei' | 'kokuraitei';
