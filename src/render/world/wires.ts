import * as THREE from 'three';
import type { Paint } from './architecture-mesh';
import { WORLD_LIGHT } from './world-light';

type Point = readonly [number, number, number];

/** 張った線の入れ物。1本の点の並びを、目の方を向く帯にする */
export class WireSink {
  private readonly position: number[] = [];
  private readonly wire: number[] = []; // 向き、左右の符号つきの半径
  private readonly color: number[] = [];
  private readonly index: number[] = [];

  add(points: readonly Point[], r: number, p: Paint): void {
    const first = this.position.length / 3;
    points.forEach((at, i) => {
      const a = points[Math.max(0, i - 1)]!;
      const b = points[Math.min(points.length - 1, i + 1)]!;
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1;
      for (const side of [-1, 1]) {
        this.position.push(...at);
        this.wire.push((b[0] - a[0]) / len, (b[1] - a[1]) / len, (b[2] - a[2]) / len, side * r);
        this.color.push(p.r, p.g, p.b);
      }
      if (i > 0) {
        const v = first + i * 2;
        this.index.push(v - 2, v - 1, v + 1, v - 2, v + 1, v);
      }
    });
  }

  mesh(): THREE.Mesh | null {
    if (this.index.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geometry.setAttribute('wire', new THREE.Float32BufferAttribute(this.wire, 4));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    geometry.setIndex(this.index);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, wireMaterial());
    mesh.name = 'world:wires';
    return mesh;
  }
}

/**
 * 1画素より細い線は、太さを保って描くと点線になる。1画素の幅で描き、覆う割合だけ透かす。
 */
export function wireMaterial(): THREE.MeshBasicMaterial {
  // 深度を書かないと、照準中の被写界深度が空と同じ遠さとみなして、ぼかして消してしまう
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, forceSinglePass: true });
  material.name = 'world:wires';
  material.customProgramCacheKey = () => 'world-wires';
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uPixel: WORLD_LIGHT.uPixel, uAmbC: WORLD_LIGHT.uAmbC, uAmbY: WORLD_LIGHT.uAmbY });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 wire;\nuniform float uPixel;\nuniform vec3 uAmbC;\nuniform vec3 uAmbY;\nvarying vec3 vWire; // 中心からのずれ、線の太さの半分(画素)、目からの距離')
      .replace('#include <begin_vertex>', /* glsl */ `#include <begin_vertex>
        vWire.z = -(viewMatrix * vec4(position, 1.0)).z;
        float px = uPixel * max(0.05, vWire.z);
        vWire.y = abs(wire.w) / px;
        vWire.x = (vWire.y + 0.7) * sign(wire.w);
        transformed += normalize(cross(wire.xyz, position - cameraPosition) + vec3(0.0, 1e-5, 0.0)) * vWire.x * px;
        vColor *= max(uAmbC + 0.25 * uAmbY, vec3(0.0));`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWire;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        // 明るさを線形のまま混ぜると、暗い線は半分覆った画素が薄く見えて粒になる。見た目の濃さが揃うように直す
        float cover = clamp(min(vWire.x + 0.5, vWire.y) - max(vWire.x - 0.5, -vWire.y), 0.0, 1.0);
        // 決着のカメラが線の脇を通ると、太い帯になって画面をふさぐ
        cover *= smoothstep(0.6, 2.2, vWire.z);
        diffuseColor.a = 1.0 - pow(1.0 - cover, 2.2);`);
  };
  return material;
}
