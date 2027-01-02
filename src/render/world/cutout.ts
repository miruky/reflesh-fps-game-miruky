import * as THREE from 'three';
import { sharedSheet, type Sheet } from './shared-sheet';

/**
 * 葉と金網の画像。1枚の絵に並べてあり、uv でマス目を選ぶ(材質を1つで済ませるため)。
 * マス目の中は上が空、下が根元。fence は上下左右に続けて並べられる(1マス = 1m四方)。
 */
export const CUTOUT_CELLS = ['broad', 'ivy', 'bamboo', 'conifer', 'autumn', 'grass', 'reed', 'fence'] as const;
export type CutoutCell = (typeof CUTOUT_CELLS)[number];

/** マス目の uv の範囲 [u0, v0, u1, v1]。v は下が0 */
export function cutoutRect(cell: CutoutCell): [number, number, number, number] {
  const i = CUTOUT_CELLS.indexOf(cell);
  const u = (i % 4) / 4;
  const v = i < 4 ? 0.5 : 0;
  return [u, v, u + 0.25, v + 0.5];
}

/** 読み込みが済むまでは、何も抜かない1色で描く */
export function cutoutSheet(renderer: THREE.WebGLRenderer): Sheet {
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const load = (): Promise<HTMLImageElement> => new THREE.ImageLoader().loadAsync(`${import.meta.env.BASE_URL}assets/world/tex/cutout.webp`);
  return sharedSheet('cutout', load, (texture) => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = anisotropy;
  });
}
