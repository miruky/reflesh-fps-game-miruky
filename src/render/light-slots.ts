import * as THREE from 'three';

/** 銃口の光1つと、8秒燃える焼夷弾を投げ続けた時に重なりうる3つの火 */
export const POINT_LIGHT_SLOTS = 4;

const INFO = 'getPointLightInfo( pointLight, geometryPosition, directLight );';
const DIRECT =
  'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';

/**
 * 光っていない点光源は、足し込む値が0なので計算ごと飛ばす。枠を常設しても1画素の重さが増えず、
 * 撃っていない間の銃口の光の分はむしろ軽くなる。
 */
export function skipDarkPointLights(chunk: string): string {
  const info = chunk.indexOf(INFO);
  const direct = chunk.indexOf(DIRECT, info);
  if (info < 0 || direct < 0 || chunk.slice(info, direct).includes('#pragma unroll_loop_end')) return chunk;
  return (
    chunk.slice(0, info) +
    `if ( pointLight.color != vec3( 0.0 ) ) {\n\t\t${INFO}` +
    chunk.slice(info + INFO.length, direct) +
    `if ( directLight.visible ) ${DIRECT}\n\t\t}` +
    chunk.slice(direct + DIRECT.length)
  );
}
THREE.ShaderChunk.lights_fragment_begin = skipDarkPointLights(THREE.ShaderChunk.lights_fragment_begin);

/**
 * 点光源の数はプログラムの一部なので、1つ増減するだけで画面中の材質が作り直しになり数百ms止まる
 * (スコープや死亡で銃口の光が隠れる、焼夷弾で火の光が増える)。足りない分を光らない灯で埋めて数を一定に保つ。
 */
export class PointLightSlots {
  private readonly fillers: THREE.PointLight[] = [];
  private readonly lights = new Set<THREE.PointLight>();

  /** シーンに今ある点光源(銃口の光)は自動で数える。あとから足す物は add で届ける。 */
  constructor(private readonly scene: THREE.Scene) {
    scene.traverse((node) => {
      if (node instanceof THREE.PointLight) this.lights.add(node);
    });
    for (let i = 0; i < POINT_LIGHT_SLOTS; i += 1) {
      const light = new THREE.PointLight(0x000000, 0, 1);
      light.name = 'hibana:light-slot';
      this.fillers.push(light);
      scene.add(light);
    }
  }

  add(light: THREE.PointLight): void {
    this.lights.add(light);
  }

  /** 描画とコンパイルの直前に呼ぶ。 */
  sync(): void {
    let lit = 0;
    for (const light of this.lights) {
      const place = placeOf(light, this.scene);
      if (place === 'shown') lit += 1;
      else if (place === 'removed') this.lights.delete(light);
    }
    this.fillers.forEach((filler, i) => {
      filler.visible = lit + i < POINT_LIGHT_SLOTS;
    });
  }

  dispose(): void {
    for (const light of this.fillers) this.scene.remove(light);
    this.fillers.length = 0;
    this.lights.clear();
  }
}

function placeOf(light: THREE.Object3D, scene: THREE.Object3D): 'shown' | 'hidden' | 'removed' {
  let hidden = false;
  for (let node: THREE.Object3D | null = light; node; node = node.parent) {
    if (!node.visible) hidden = true;
    if (node === scene) return hidden ? 'hidden' : 'shown';
  }
  return 'removed';
}
