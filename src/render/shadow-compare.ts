import * as THREE from 'three';

/**
 * 影の縁のぼかしを、深さのテクスチャの比較つき読み取り4回で済ませる読み方。
 * three の PCFSoft は、色に詰めた深さを1画素あたり16回読み、両端に端数、中央に1の重みを付けて平均する。
 * 隣り合う2つを重みの比の所で1回で読めば、同じ平均が4回で求まる。
 *
 * 使っていない PCFShadowMap の枠を差し替えるので、ロビーなどほかの場面の影は元のまま。
 * この種類を選んだ時の影の地図は、ShadowReuse が深さだけで作る。
 */
export const COMPARED_SHADOW = THREE.PCFShadowMap;

const PARS = '#ifdef USE_SHADOWMAP\n';
const UNIFORM = 'uniform sampler2D directionalShadowMap[';
const SIGNATURE = 'float getShadow( sampler2D shadowMap,';
const BRANCH = '#if defined( SHADOWMAP_TYPE_PCF )\n';
const NEXT = '#elif defined( SHADOWMAP_TYPE_PCF_SOFT )';

const TYPE = /* glsl */ `
#ifdef SHADOWMAP_TYPE_PCF
	#define SHADOW_SAMPLER highp sampler2DShadow
#else
	#define SHADOW_SAMPLER sampler2D
#endif
`;

const FOUR_TAPS = /* glsl */ `
			vec2 texel = vec2( 1.0 ) / shadowMapSize;
			vec2 f = fract( shadowCoord.xy * shadowMapSize + 0.5 );
			vec2 base = shadowCoord.xy - f * texel;
			vec2 w0 = 2.0 - f;
			vec2 w1 = 1.0 + f;
			vec2 near = base + ( 1.0 / w0 - 1.0 ) * texel;
			vec2 far = base + ( f / w1 + 1.0 ) * texel;
			shadow = (
				w0.x * w0.y * texture( shadowMap, vec3( near, shadowCoord.z ) ) +
				w1.x * w0.y * texture( shadowMap, vec3( far.x, near.y, shadowCoord.z ) ) +
				w0.x * w1.y * texture( shadowMap, vec3( near.x, far.y, shadowCoord.z ) ) +
				w1.x * w1.y * texture( shadowMap, vec3( far, shadowCoord.z ) )
			) * ( 1.0 / 9.0 );

		`;

export function useComparedShadow(chunk: string): string {
  const from = chunk.indexOf(BRANCH);
  const to = chunk.indexOf(NEXT);
  if (chunk.includes('SHADOW_SAMPLER') || from < 0 || to < from) return chunk;
  if (![PARS, UNIFORM, SIGNATURE].every((anchor) => chunk.includes(anchor))) return chunk;
  return (chunk.slice(0, from + BRANCH.length) + FOUR_TAPS + chunk.slice(to))
    .replace(PARS, PARS + TYPE)
    .replace(UNIFORM, UNIFORM.replace('sampler2D', 'SHADOW_SAMPLER'))
    .replace(SIGNATURE, SIGNATURE.replace('sampler2D', 'SHADOW_SAMPLER'));
}

THREE.ShaderChunk.shadowmap_pars_fragment = useComparedShadow(THREE.ShaderChunk.shadowmap_pars_fragment);
