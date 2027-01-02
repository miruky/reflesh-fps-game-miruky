import * as THREE from 'three';
import { ATLAS_GRID, FX_TILE, fxAtlasTexture } from './atlas';

/**
 * 手元の銃の発射炎。正面の星、芯、前へ伸びる舌を十字に組んだ板を、1回の描画で出す。
 * 撃つたびに向き、大きさ、舌の長さを変える。
 */
const VERTEX = /* glsl */ `
attribute float part;
uniform float uAge;
uniform float uSize;
uniform float uTurn;
uniform float uLength;
uniform float uTile;
uniform float uSquash;
varying vec2 vUv;
varying float vPart;

void main() {
  vec3 p = position;
  float tile = ${FX_TILE.tongue}.0;
  if (part < 1.5) {
    // 板0=星、板1=芯の光。回して大きさを変える
    float c = cos(uTurn);
    float s = sin(uTurn);
    p.xy = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    // 撃つたびに縦横へつぶして、同じ絵に見せない
    p.xy *= vec2(uSquash, 2.0 - uSquash);
    p.xy *= uSize * (0.72 + 0.5 * uAge) * (part < 0.5 ? 1.0 : 1.5);
    tile = part < 0.5 ? uTile : ${FX_TILE.glow}.0;
  } else {
    p.xy *= uSize * (1.0 + 0.5 * uAge);
    p.z *= uSize * uLength * (0.7 + 0.6 * uAge);
  }
  vec2 cell = vec2(mod(tile, ${ATLAS_GRID}.0), floor(tile / ${ATLAS_GRID}.0));
  vUv = (cell + uv) / ${ATLAS_GRID}.0;
  vPart = part;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uAge;
uniform float uPower;
varying vec2 vUv;
varying float vPart;

void main() {
  vec4 tex = texture2D(uAtlas, vUv);
  float fade = pow(1.0 - uAge, 1.4) * uPower;
  float a = tex.a * fade * (vPart > 0.5 && vPart < 1.5 ? 0.34 : 0.95);
  // 縁は橙、中ほどは黄、芯だけ白い
  vec3 color = mix(vec3(1.0, 0.36, 0.08), vec3(1.0, 0.72, 0.34), smoothstep(0.25, 0.9, tex.a));
  color = mix(color, vec3(0.96, 0.92, 0.84), tex.b);
  gl_FragColor = vec4(color * a, 0.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

let sharedMaterial: THREE.ShaderMaterial | null = null;
function material(): THREE.ShaderMaterial {
  if (!sharedMaterial) {
    sharedMaterial = new THREE.ShaderMaterial({
      name: 'hibana:muzzle-flash',
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        uAtlas: { value: fxAtlasTexture() },
        uAge: { value: 0 },
        uSize: { value: 1 },
        uTurn: { value: 0 },
        uLength: { value: 1 },
        uTile: { value: FX_TILE.starA },
        uSquash: { value: 1 },
        uPower: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });
    sharedMaterial.userData.shared = true;
  }
  return sharedMaterial;
}

function geometry(): THREE.BufferGeometry {
  const position: number[] = [];
  const uv: number[] = [];
  const part: number[] = [];
  const index: number[] = [];
  const quad = (kind: number, corners: readonly (readonly [number, number, number])[], uvs: readonly (readonly [number, number])[]): void => {
    const at = part.length;
    corners.forEach((c, i) => {
      position.push(...c);
      uv.push(...uvs[i]!);
      part.push(kind);
    });
    index.push(at, at + 1, at + 2, at, at + 2, at + 3);
  };
  const flat = [[0, 0], [1, 0], [1, 1], [0, 1]] as const;
  const r = 0.13;
  quad(0, [[-r, -r, -0.012], [r, -r, -0.012], [r, r, -0.012], [-r, r, -0.012]], flat);
  quad(1, [[-r, -r, -0.02], [r, -r, -0.02], [r, r, -0.02], [-r, r, -0.02]], flat);
  // 舌は銃口から前へ。3枚を60度ずつ回し、どこから見ても厚みを出す
  const h = 0.05;
  for (let i = 0; i < 3; i += 1) {
    const a = (i / 3) * Math.PI;
    const x = Math.cos(a) * h;
    const y = Math.sin(a) * h;
    quad(2, [[-x, -y, 0.01], [-x, -y, -0.34], [x, y, -0.34], [x, y, 0.01]], flat);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('part', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(index);
  return g;
}

export class MuzzleFlash {
  readonly mesh = new THREE.Mesh(geometry(), material());

  constructor() {
    this.mesh.name = 'hibana:muzzle-flash';
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 9;
  }

  /** 撃った瞬間。rnd は 0..1 を返す(試合の乱数とは別のもの) */
  start(rnd: () => number, size: number, power: number): void {
    const u = material().uniforms;
    u.uSize!.value = size * (0.78 + rnd() * 0.5);
    u.uTurn!.value = rnd() * Math.PI * 2;
    u.uSquash!.value = 0.72 + rnd() * 0.56;
    u.uLength!.value = 0.65 + rnd() * 0.75;
    u.uTile!.value = rnd() < 0.5 ? FX_TILE.starA : FX_TILE.starB;
    u.uPower!.value = power;
  }

  /** age01 は 0(撃った瞬間)から 1(消える)。覗いている間は視界を塞がないよう弱める */
  set(age01: number, visible: boolean): void {
    this.mesh.visible = visible;
    material().uniforms.uAge!.value = Math.min(1, Math.max(0, age01));
  }

  dispose(): void {
    this.mesh.geometry.dispose();
  }
}
