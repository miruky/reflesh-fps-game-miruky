import * as THREE from 'three';

const ANCHOR_DECLARE = 'IncidentLight directLight;\n';
const ANCHOR_SHADOW = 'directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]';

// 太陽に背を向けた面は、影の値が何であっても直接光が0になる。トゥーンとクリアコートは
// 別の向きや段階で光を足すので、これまでどおり影を読む。
const DECLARE = `
#if ( defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG ) ) && ! defined( USE_CLEARCOAT )
	#define SUN_SIDE dot( geometryNormal, directLight.direction ) > 0.0
#else
	#define SUN_SIDE true
#endif
`;

/** 直接光が0になる面では、影の地図を16回(high は最大21回)読むのを飛ばす。結果は同じ。 */
export function skipShadowOnAwayFaces(chunk: string): string {
  if (chunk.includes('SUN_SIDE') || !chunk.includes(ANCHOR_DECLARE) || !chunk.includes(ANCHOR_SHADOW)) return chunk;
  return chunk
    .replace(ANCHOR_DECLARE, ANCHOR_DECLARE + DECLARE)
    .replace(ANCHOR_SHADOW, ANCHOR_SHADOW.replace('receiveShadow )', 'receiveShadow && SUN_SIDE )'));
}

THREE.ShaderChunk.lights_fragment_begin = skipShadowOnAwayFaces(THREE.ShaderChunk.lights_fragment_begin);
