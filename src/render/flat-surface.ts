import * as THREE from 'three';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/**
 * 色、粗さ、金属感、発光を uniform ではなく頂点シェーダーから受け取るようにする。
 * flat で渡すので面の中で値は変わらず、uniform に同じ値を入れた時と同じ絵になる。
 * 材質だけが違うメッシュを1回の描画にまとめるために使う。
 *
 * @param declare 頂点シェーダーの先頭に足す宣言
 * @param assign  vFlatA(rgb=色, a=粗さ)と vFlatB(rgb=発光, a=金属感)へ代入する文
 */
export function patchFlatSurface(shader: Shader, declare: string, assign: string): void {
  const varyings = 'flat varying vec4 vFlatA;\nflat varying vec4 vFlatB;';
  const swap = (source: string, from: string, to: string): string => {
    if (!source.includes(from)) throw new Error(`patchFlatSurface: ${from} が見つからない`);
    return source.replace(from, to);
  };
  shader.vertexShader = swap(
    swap(shader.vertexShader, '#include <common>', `#include <common>\n${varyings}\n${declare}`),
    '#include <begin_vertex>',
    `#include <begin_vertex>\n${assign}`,
  );
  let fragment = swap(shader.fragmentShader, '#include <common>', `#include <common>\n${varyings}`);
  fragment = swap(fragment, 'vec4( diffuse, opacity )', 'vec4( vFlatA.rgb, opacity )');
  fragment = swap(fragment, 'totalEmissiveRadiance = emissive;', 'totalEmissiveRadiance = vFlatB.rgb;');
  fragment = swap(fragment, '#include <roughnessmap_fragment>', 'float roughnessFactor = vFlatA.a;');
  fragment = swap(fragment, '#include <metalnessmap_fragment>', 'float metalnessFactor = vFlatB.a;');
  shader.fragmentShader = fragment;
}
