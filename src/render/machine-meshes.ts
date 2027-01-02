import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ドローン、戦車、固定砲台の形。動く部分ごとに1つのメッシュへまとめ、色は頂点に持たせる。
// チーム色は帯と目(センサー)だけに付け、車体は塗らない。

/** 1枚の絵が覆う長さ(m) */
const TILE_M = 1.5;
const TEX = 256;

export type Rgb = readonly [number, number, number];
export const srgb = (hex: number): Rgb => new THREE.Color(hex).toArray() as unknown as Rgb;
export const METAL = srgb(0x3a3d41), DARK = srgb(0x1f2124), RUBBER = srgb(0x17181a), STEEL = srgb(0x6d7075);
export const SAND = srgb(0x8d7c5c), COAL = srgb(0x47433c), GREEN = srgb(0x5f6f63), SLATE = srgb(0x3f4a48);

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 974711) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** つなぎ目の出ない、なめらかな乱れ(0..1)。cells は1枚に入る山の数 */
function noise(u: number, v: number, cells: number, seed: number): number {
  const x = u * cells, y = v * cells;
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const at = (a: number, b: number): number => hash((ix + a) % cells, (iy + b) % cells, seed);
  return (at(0, 0) * (1 - sx) + at(1, 0) * sx) * (1 - sy) + (at(0, 1) * (1 - sx) + at(1, 1) * sx) * sy;
}

let paintTexture: THREE.DataTexture | null = null;

/** 塗装の絵。迷彩の斑、薄れ、雨だれ、擦り傷を、頂点の色に掛ける明るさで持つ。全部の機械で共有する */
function machinePaint(): THREE.DataTexture {
  if (paintTexture) return paintTexture;
  const data = new Uint8Array(TEX * TEX * 4);
  const step = (a: number, b: number, x: number): number => Math.min(1, Math.max(0, (x - a) / (b - a)));
  for (let y = 0; y < TEX; y += 1) {
    for (let x = 0; x < TEX; x += 1) {
      const u = x / TEX, v = y / TEX;
      const blotch = step(0.52, 0.56, noise(u, v, 5, 1) * 0.68 + noise(u, v, 13, 2) * 0.32);
      const fade = noise(u, v, 3, 3) * 0.5 + noise(u, v, 29, 4) * 0.5;
      const streak = step(0.62, 0.95, noise(u, v * 0.25, 40, 5)) * step(0.35, 0.8, noise(u, v, 6, 6));
      const grit = hash(x, y, 7);
      const scratch = step(0.93, 0.97, noise(u, v, 64, 8)) * step(0.5, 0.7, noise(u, v, 9, 9));
      const k = (1 - blotch * 0.42) * (0.84 + fade * 0.24) * (1 - streak * 0.28) * (0.96 + grit * 0.08) + scratch * 0.35;
      const o = (y * TEX + x) * 4;
      // 汚れは少し茶色に寄せる
      data[o] = Math.min(255, 196 * k * (1 + streak * 0.10));
      data[o + 1] = Math.min(255, 196 * k);
      data[o + 2] = Math.min(255, 196 * k * (1 - streak * 0.14));
      data[o + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, TEX, TEX);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  paintTexture = texture;
  return texture;
}

/** 車体の材質。明るさの変化(被弾)を個体ごとに持つので、共有しない */
export function createMachineMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map: machinePaint(), vertexColors: true, roughness: 0.62, metalness: 0.22, emissive: 0xa09484, emissiveIntensity: 0,
  });
}

export function createEyeMaterial(team: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x0d0f13, emissive: team, emissiveIntensity: 0.9, roughness: 0.3 });
}

type Place = readonly [x: number, y: number, z: number, rx?: number, ry?: number, rz?: number];
const M = new THREE.Matrix4();
const E = new THREE.Euler();
const Q = new THREE.Quaternion();
const P = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);

/** 形を色つきで集めて、最後に1つへまとめる */
export class Builder {
  private readonly parts: THREE.BufferGeometry[] = [];

  add(source: THREE.BufferGeometry, color: Rgb, [x, y, z, rx = 0, ry = 0, rz = 0]: Place): this {
    const geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();
    geometry.applyMatrix4(M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), ONE));
    const position = geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
    const n = position.count;
    const colors = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i += 1) {
      const ny = normal.getY(i);
      // 下を向いた面ほど暗く。空の光だけが当たる面との差を付ける
      const shade = 0.80 + 0.20 * ny;
      colors[i * 3] = color[0] * shade;
      colors[i * 3 + 1] = color[1] * shade;
      colors[i * 3 + 2] = color[2] * shade;
      const ax = Math.abs(normal.getX(i)), ay = Math.abs(ny), az = Math.abs(normal.getZ(i));
      const px = position.getX(i), py = position.getY(i), pz = position.getZ(i);
      uv[i * 2] = (ax > ay && ax > az ? pz : px) / TILE_M;
      uv[i * 2 + 1] = (ay >= ax && ay >= az ? pz : py) / TILE_M;
    }
    for (const name of Object.keys(geometry.attributes)) if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.morphAttributes = {};
    this.parts.push(geometry);
    return this;
  }

  /** 左右対称に置く。回転は x の軸だけ対称になる */
  pair(make: () => THREE.BufferGeometry, color: Rgb, [x, y, z, rx = 0, ry = 0, rz = 0]: Place): this {
    return this.add(make(), color, [x, y, z, rx, ry, rz]).add(make(), color, [-x, y, z, rx, -ry, -rz]);
  }

  mesh(material: THREE.Material, cast = true): THREE.Mesh {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = cast;
    mesh.userData.noShadow = !cast;
    return mesh;
  }
}

export const box = (x: number, y: number, z: number): THREE.BufferGeometry => new THREE.BoxGeometry(x, y, z);
export const tube = (r0: number, r1: number, length: number, sides = 12): THREE.BufferGeometry => new THREE.CylinderGeometry(r0, r1, length, sides);
/** 前後(z)に寝かせた筒。r0 が前 */
export const rod = (r0: number, r1: number, length: number, sides = 12): THREE.BufferGeometry => tube(r0, r1, length, sides).rotateX(-Math.PI / 2);
export const axle = (r: number, length: number, sides = 14): THREE.BufferGeometry => tube(r, r, length, sides).rotateZ(Math.PI / 2);
export const ball = (r: number, w = 14, h = 10): THREE.BufferGeometry => new THREE.SphereGeometry(r, w, h);

/** 角を落とした板。点は [横, 縦] で、奥行き depth に押し出して中央へそろえる */
export function plate(points: readonly (readonly [number, number])[], depth: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, steps: 1,
  });
  geometry.translate(0, 0, -depth / 2 + bevel);
  return geometry;
}
/** 横から見た形([前後 z, 高さ y])を左右へ押し出す */
export const side = (points: readonly (readonly [number, number])[], width: number, bevel: number): THREE.BufferGeometry =>
  plate(points.map(([z, y]) => [-z, y] as const), width, bevel).rotateY(Math.PI / 2);
/** 上から見た形([左右 x, 前後 z])を上下へ押し出す */
export const top = (points: readonly (readonly [number, number])[], height: number, bevel: number): THREE.BufferGeometry =>
  plate(points.map(([x, z]) => [x, -z] as const), height, bevel).rotateX(-Math.PI / 2);
export const slab = (x: number, y: number, z: number, bevel = 0.03): THREE.BufferGeometry =>
  top([[-x / 2, -z / 2], [x / 2, -z / 2], [x / 2, z / 2], [-x / 2, z / 2]], y, Math.min(bevel, y * 0.45, x * 0.45, z * 0.45));

export type MachineRank = 'normal' | 'elite' | 'boss';

export interface MachineLook {
  /** チーム色。帯と目だけに使う */
  readonly team: number;
  readonly ally: boolean;
  readonly rank: MachineRank;
}

export interface MachineParts {
  readonly hull: THREE.MeshStandardMaterial;
  readonly eye: THREE.MeshStandardMaterial;
}

const materials = (look: MachineLook): MachineParts => ({ hull: createMachineMaterial(), eye: createEyeMaterial(look.team) });
const coats = ({ ally, rank }: MachineLook): { main: Rgb; second: Rgb } => {
  if (rank === 'boss') return { main: ally ? SLATE : COAL, second: DARK };
  return ally ? { main: GREEN, second: SLATE } : { main: SAND, second: COAL };
};

/** 弱点の球の目印。ぐるりと回る光の帯と、前の目 */
function weakSpot(to: Builder, r: number, y: number, z: number): Builder {
  return to.add(new THREE.TorusGeometry(r, r * 0.13, 6, 22).rotateX(Math.PI / 2), DARK, [0, y, z])
    .add(new THREE.TorusGeometry(r * 0.72, r * 0.07, 5, 18).rotateX(Math.PI / 2), DARK, [0, y + r * 0.70, z])
    .add(ball(r * 0.36, 10, 8), DARK, [0, y + r * 0.34, z - r * 0.80]);
}

// ── ドローン ──
export interface DroneMesh extends MachineParts { readonly body: THREE.Mesh[]; readonly rotors: THREE.Group[] }

export function buildDrone(look: MachineLook): DroneMesh {
  const mats = materials(look);
  const { second } = coats(look);
  const main = look.ally ? SLATE : COAL;
  const team = srgb(look.team);
  const hull = new Builder();
  // 胴は前に絞った六角の箱。上に電池、下に回転台
  hull.add(top([[-0.13, -0.38], [0.13, -0.38], [0.25, -0.16], [0.25, 0.20], [0.14, 0.36], [-0.14, 0.36], [-0.25, 0.20], [-0.25, -0.16]], 0.20, 0.035), main, [0, 0, 0])
    .add(top([[-0.10, -0.30], [0.10, -0.30], [0.17, -0.10], [0.17, 0.24], [-0.17, 0.24], [-0.17, -0.10]], 0.10, 0.03), second, [0, 0.14, 0])
    .add(slab(0.20, 0.10, 0.26, 0.02), DARK, [0, 0.22, 0.08])
    .add(box(0.17, 0.008, 0.05), team, [0, 0.274, 0.08])
    .add(tube(0.10, 0.13, 0.10), METAL, [0, 0.27, 0])
    .add(slab(0.30, 0.06, 0.34, 0.02), second, [0, -0.13, 0.02])
    .add(box(0.012, 0.20, 0.012), DARK, [0.11, 0.36, 0.26, 0.25])
    .add(box(0.012, 0.16, 0.012), DARK, [-0.11, 0.34, 0.26, 0.25]);
  for (let i = 0; i < 4; i += 1) hull.pair(() => box(0.012, 0.018, 0.16), DARK, [0.252, 0.05 - i * 0.032, 0.05]);
  // 前を向いた機銃と、弾の箱
  hull.add(slab(0.11, 0.11, 0.24, 0.02), METAL, [0, -0.25, 0.02]).add(rod(0.018, 0.022, 0.42, 10), DARK, [0, -0.25, -0.28])
    .add(rod(0.030, 0.030, 0.10, 10), METAL, [0, -0.25, -0.44]).add(slab(0.12, 0.12, 0.14, 0.02), second, [0.12, -0.24, 0.06]);
  // 脚
  hull.pair(() => box(0.018, 0.20, 0.018), METAL, [0.20, -0.22, -0.14, 0, 0, 0.35]).pair(() => box(0.018, 0.20, 0.018), METAL, [0.20, -0.22, 0.18, 0, 0, 0.35])
    .pair(() => rod(0.012, 0.012, 0.46, 6), DARK, [0.236, -0.32, 0.02]);
  const rotors: THREE.Group[] = [];
  for (let i = 0; i < 4; i += 1) {
    const a = Math.PI / 4 + (Math.PI / 2) * i;
    const sx = -Math.sin(a), sz = -Math.cos(a);
    const at = (d: number, y: number): Place => [sx * d, y, sz * d, 0, a, 0];
    hull.add(slab(0.075, 0.045, 0.52, 0.012), main, at(0.44, 0.08)).add(box(0.079, 0.049, 0.05), team, at(0.50, 0.08))
      .add(tube(0.055, 0.065, 0.12, 10), METAL, at(0.66, 0.10)).add(tube(0.035, 0.02, 0.10, 8), DARK, at(0.66, 0.0));
    hull.add(new THREE.TorusGeometry(0.275, 0.013, 5, 20).rotateX(Math.PI / 2), DARK, at(0.66, 0.15));
    for (const turn of [0, Math.PI / 2]) hull.add(box(0.55, 0.010, 0.014), DARK, [sx * 0.66, 0.135, sz * 0.66, 0, a + turn, 0]);
    const blades = new Builder().add(tube(0.028, 0.028, 0.05, 8), METAL, [0, 0, 0])
      .add(box(0.48, 0.006, 0.042), DARK, [0, 0.022, 0, 0.16]).add(box(0.05, 0.007, 0.044), team, [0.215, 0.022, 0, 0.16]).add(box(0.05, 0.007, 0.044), team, [-0.215, 0.022, 0, 0.16]);
    const rotor = new THREE.Group();
    rotor.position.set(sx * 0.66, 0.175, sz * 0.66);
    rotor.add(blades.mesh(mats.hull, false));
    rotors.push(rotor);
  }
  if (look.rank !== 'normal') hull.pair(() => slab(0.05, 0.16, 0.30, 0.015), METAL, [0.30, 0.02, 0.02, 0, 0, -0.2]).pair(() => rod(0.03, 0.03, 0.24, 8), DARK, [0.33, -0.10, -0.06]);
  const eye = weakSpot(new Builder(), 0.18, 0.45, 0).add(ball(0.065, 10, 8), DARK, [0, -0.08, -0.36]).add(box(0.16, 0.012, 0.02), DARK, [0, 0.06, -0.372]);
  hull.add(ball(0.175), METAL, [0, 0.45, 0]);
  return { ...mats, body: [hull.mesh(mats.hull), eye.mesh(mats.eye, false)], rotors };
}

// ── 固定砲台 ──
export interface TurretMesh extends MachineParts { readonly base: THREE.Mesh[]; readonly legs: THREE.Group[]; readonly head: THREE.Group; readonly dish: THREE.Group | null }

/** headY は旋回する頭の高さ、weakY は弱点の球の高さ(どちらも体の中心から) */
export function buildTurret(look: MachineLook, headY: number, weakY: number): TurretMesh {
  const mats = materials(look);
  const { main, second } = coats(look);
  const team = srgb(look.team);
  const legs: THREE.Group[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = (Math.PI * 2 * i) / 3;
    const leg = new THREE.Group();
    leg.rotation.y = a;
    leg.add(new Builder()
      .add(slab(0.13, 0.86, 0.11, 0.025), second, [0, -0.50, -0.34, 0.62])
      .add(tube(0.028, 0.028, 0.52, 8), STEEL, [0, -0.58, -0.16, 0.95])
      .add(box(0.135, 0.06, 0.115), team, [0, -0.38, -0.258, 0.62])
      .add(slab(0.24, 0.05, 0.32, 0.018), METAL, [0, -0.873, -0.62])
      .pair(() => tube(0.022, 0.022, 0.08, 6), STEEL, [0.08, -0.84, -0.70])
      .mesh(mats.hull, i === 0));
    legs.push(leg);
  }
  const base = new Builder()
    .add(tube(0.13, 0.17, 0.52), METAL, [0, -0.20, 0]).add(tube(0.21, 0.21, 0.07, 16), DARK, [0, -0.42, 0]).add(tube(0.25, 0.25, 0.06, 18), DARK, [0, 0.05, 0])
    .add(tube(0.22, 0.24, 0.08, 18), main, [0, 0.11, 0]).add(tube(0.10, 0.13, 0.30, 14), METAL, [0, 0.28, 0]).add(slab(0.20, 0.20, 0.10, 0.02), second, [0, -0.18, 0.18]).add(box(0.12, 0.02, 0.012), team, [0, -0.12, 0.234])
    .mesh(mats.hull);
  const head = new THREE.Group();
  head.position.y = headY;
  const body = new Builder()
    // 首を挟む二股と、前へ絞った装甲
    .pair(() => side([[-0.16, -0.24], [0.18, -0.24], [0.14, 0.12], [-0.10, 0.12]], 0.07, 0.015), second, [0.29, 0, 0])
    .add(side([[-0.40, -0.08], [-0.34, 0.12], [0.06, 0.20], [0.34, 0.15], [0.36, -0.10], [0.10, -0.16], [-0.34, -0.14]], 0.48, 0.03), main, [0, 0.03, 0])
    .pair(() => side([[-0.34, -0.06], [-0.28, 0.10], [0.10, 0.14], [0.10, -0.10]], 0.03, 0.01), second, [0.255, 0.03, -0.02])
    .pair(() => box(0.008, 0.035, 0.20), team, [0.245, 0.12, 0.18])
    .add(slab(0.17, 0.24, 0.30, 0.02), METAL, [0.37, -0.04, 0.08]).add(box(0.10, 0.05, 0.12), DARK, [0.28, 0.08, -0.04, 0, 0, -0.4])
    .add(slab(0.14, 0.07, 0.16, 0.015), DARK, [-0.12, 0.25, 0.12]).add(box(0.012, 0.30, 0.012), DARK, [0.16, 0.34, 0.26])
    .add(tube(0.11, 0.15, 0.10, 14), METAL, [0, weakY - headY - 0.16, 0]);
  for (let i = 0; i < 4; i += 1) body.add(box(0.34, 0.012, 0.02), DARK, [0, 0.13 - i * 0.045, 0.385]);
  for (const sx of [-0.10, 0.10]) {
    body.add(rod(0.026, 0.030, 0.58, 10), DARK, [sx, 0.02, -0.66]).add(rod(0.046, 0.046, 0.26, 10), METAL, [sx, 0.02, -0.52]).add(rod(0.040, 0.040, 0.09, 8), METAL, [sx, 0.02, -0.93]);
    for (let i = 0; i < 3; i += 1) body.add(rod(0.050, 0.050, 0.02, 10), DARK, [sx, 0.02, -0.44 - i * 0.07]);
  }
  body.add(ball(0.195), METAL, [0, weakY - headY, 0]);
  head.add(body.mesh(mats.hull));
  head.add(weakSpot(new Builder(), 0.2, weakY - headY, 0).add(ball(0.055, 10, 8), DARK, [0, 0.11, -0.345]).add(box(0.13, 0.02, 0.02), DARK, [0, -0.07, -0.395]).mesh(mats.eye, false));
  let dish: THREE.Group | null = null;
  if (look.rank !== 'normal') {
    dish = new THREE.Group();
    dish.position.set(-0.12, 0.36, 0.20);
    dish.add(new Builder().add(new THREE.SphereGeometry(0.19, 14, 5, 0, Math.PI * 2, 0, 0.75), METAL, [0, 0.02, 0.10, -Math.PI / 2])
      .add(tube(0.014, 0.014, 0.16, 6), STEEL, [0, -0.02, 0]).add(rod(0.008, 0.014, 0.14, 6), STEEL, [0, 0.02, -0.08]).mesh(mats.hull, false));
    head.add(dish);
  }
  return { ...mats, base: [base], legs, head, dish };
}

// ── 戦車 ──
export interface TankMesh extends MachineParts { readonly chassis: THREE.Mesh[]; readonly turret: THREE.Group; readonly barrel: THREE.Group }

export function buildTank(look: MachineLook): TankMesh {
  const mats = materials(look);
  const { main, second } = coats(look);
  const team = srgb(look.team);
  const hull = new Builder();
  // 車体。前は上下の斜めの装甲、後ろは機関室
  hull.add(side([[-2.10, -0.10], [-1.35, 0.42], [1.95, 0.46], [2.12, 0.10], [1.95, -0.40], [-1.70, -0.42]], 1.96, 0.05), main, [0, 0, 0])
    .pair(() => side([[-2.02, 0.10], [-1.72, 0.44], [2.02, 0.46], [2.08, 0.16]], 0.60, 0.03), main, [1.27, 0, 0])
    .pair(() => side([[-2.14, 0.00], [-1.86, 0.20], [1.90, 0.20], [2.16, -0.02], [2.02, -0.26], [1.52, -0.69], [-1.46, -0.69], [-2.02, -0.24]], 0.46, 0.04), RUBBER, [1.26, 0, 0]);
  // 履帯の板
  for (let i = 0; i < 5; i += 1) hull.pair(() => box(0.50, 0.05, 0.10), DARK, [1.26, -0.30 - i * 0.085, -1.98 + i * 0.105, 0.66]).pair(() => box(0.50, 0.05, 0.10), DARK, [1.26, -0.32 - i * 0.085, 2.00 - i * 0.105, -0.66]);
  for (let i = 0; i < 6; i += 1) {
    const z = -1.42 + i * 0.57;
    hull.pair(() => axle(0.255, 0.12, 16), METAL, [1.50, -0.42, z]).pair(() => axle(0.15, 0.15, 12), second, [1.50, -0.42, z]).pair(() => axle(0.05, 0.18, 8), STEEL, [1.50, -0.42, z]);
  }
  hull.pair(() => axle(0.23, 0.14, 10), STEEL, [1.50, -0.12, -1.86]).pair(() => axle(0.25, 0.14, 10), STEEL, [1.50, -0.13, 1.88]);
  // 側面の垂れ。1枚だけチーム色の帯を引く
  for (let i = 0; i < 5; i += 1) {
    const z = -1.56 + i * 0.78;
    hull.pair(() => slab(0.05, 0.48, 0.75, 0.015), i % 2 ? second : main, [1.585, 0.06, z]).pair(() => box(0.02, 0.05, 0.05), STEEL, [1.615, 0.24, z - 0.30]);
    hull.pair(() => box(0.02, 0.05, 0.05), STEEL, [1.615, 0.24, z + 0.30]);
  }
  hull.pair(() => box(0.012, 0.11, 0.66), team, [1.613, 0.05, 0.78]).add(box(1.30, 0.012, 0.10), team, [0, 0.475, 1.55]);
  // 前照灯、けん引かぎ、予備の履帯、操縦席のふた
  hull.pair(() => slab(0.22, 0.14, 0.14, 0.02), METAL, [0.78, 0.36, -1.52]).pair(() => box(0.16, 0.14, 0.08), STEEL, [0.62, -0.18, -2.03, 0.3])
    .add(slab(0.56, 0.07, 0.42, 0.03), second, [0.0, 0.43, -1.06]).add(box(0.30, 0.07, 0.05), DARK, [0, 0.47, -1.29]);
  for (let i = 0; i < 4; i += 1) hull.add(box(0.26, 0.07, 0.13), DARK, [-0.42 + i * 0.28, 0.20, -1.70, 0.60]);
  // 機関室の格子、排気、工具箱
  for (let i = 0; i < 7; i += 1) hull.add(box(1.30, 0.03, 0.035), DARK, [0, 0.475, 1.16 + i * 0.05]);
  hull.pair(() => slab(0.44, 0.20, 0.78, 0.03), second, [1.28, 0.55, 0.95]).pair(() => slab(0.44, 0.16, 0.56, 0.03), main, [1.28, 0.53, -0.20])
    .pair(() => rod(0.09, 0.09, 0.34), METAL, [0.66, 0.10, 2.16]).add(rod(0.025, 0.025, 1.7, 6), STEEL, [1.28, 0.49, -0.9]).add(slab(1.2, 0.22, 0.12, 0.03), second, [0, -0.06, 2.12]);
  hull.add(tube(0.84, 0.90, 0.20, 24), second, [0, 0.53, 0]);
  // 背の排熱口。弱点の位置に合わせてあるので、砲塔ではなく車体に付ける
  hull.add(slab(1.02, 0.56, 0.20, 0.03), METAL, [0, 0.98, 0.89]).add(slab(0.70, 0.34, 0.26, 0.03), second, [0, 0.60, 0.98]);
  for (let i = 0; i < 4; i += 1) hull.add(box(0.90, 0.035, 0.04), DARK, [0, 0.83 + i * 0.11, 1.01]);
  const rank = look.rank;
  if (rank !== 'normal') {
    for (let i = 0; i < 4; i += 1) hull.pair(() => slab(0.46, 0.13, 0.40, 0.02), COAL, [0.24 + (i % 2) * 0.50, 0.19 + Math.floor(i / 2) * 0.20, -1.86 + Math.floor(i / 2) * 0.30, 0.60]);
  }
  const chassis = [
    hull.mesh(mats.hull),
    new Builder().add(box(0.88, 0.46, 0.10), DARK, [0, 1.0, 0.96]).pair(() => box(0.15, 0.07, 0.02), DARK, [0.78, 0.37, -1.60]).pair(() => box(0.20, 0.05, 0.03), DARK, [1.28, 0.34, 2.08]).mesh(mats.eye, false),
  ];

  const turret = new THREE.Group();
  turret.position.set(0, 0.95, 0.1);
  const t = new Builder();
  t.add(top([[-0.42, -1.05], [0.42, -1.05], [0.92, -0.55], [0.96, 0.30], [0.72, 0.66], [-0.72, 0.66], [-0.96, 0.30], [-0.92, -0.55]], 0.52, 0.06), main, [0, 0, 0])
    .add(tube(0.78, 0.82, 0.12, 24), DARK, [0, -0.30, -0.10])
    .add(top([[-0.50, -0.42], [0.50, -0.42], [0.62, 0.48], [-0.62, 0.48]], 0.12, 0.03), second, [0, 0.29, -0.06])
    .pair(() => slab(0.44, 0.36, 0.34, 0.03), second, [0.68, 0.0, -0.84, 0, -0.78, 0])
    // 車長の塔、照準器、機銃
    .add(tube(0.25, 0.28, 0.16, 16), main, [0.34, 0.40, 0.14]).add(tube(0.22, 0.22, 0.05, 16), second, [0.34, 0.50, 0.14]);
  for (let i = 0; i < 6; i += 1) {
    const a = (i * Math.PI) / 3;
    t.add(box(0.11, 0.06, 0.03), DARK, [0.34 + Math.sin(a) * 0.262, 0.42, 0.14 + Math.cos(a) * 0.262, 0, a, 0]);
  }
  t.add(slab(0.26, 0.24, 0.26, 0.03), METAL, [-0.40, 0.44, -0.26]).add(slab(0.14, 0.14, 0.30, 0.02), METAL, [-0.30, 0.44, 0.24]).add(rod(0.022, 0.026, 0.72, 8), DARK, [-0.30, 0.47, -0.22])
    .add(slab(0.14, 0.12, 0.18, 0.02), second, [-0.17, 0.42, 0.22]).add(box(0.014, 0.95, 0.014), DARK, [0.66, 0.72, 0.52, 0.12]).add(box(0.014, 0.75, 0.014), DARK, [-0.66, 0.62, 0.52, 0.12])
    .add(tube(0.035, 0.035, 0.08, 8), METAL, [0.66, 0.28, 0.52]).add(tube(0.035, 0.035, 0.08, 8), METAL, [-0.66, 0.28, 0.52])
    .pair(() => box(0.012, 0.09, 0.46), team, [0.955, 0.10, -0.10]);
  for (let i = 0; i < 3; i += 1) t.pair(() => tube(0.05, 0.05, 0.20, 8), METAL, [0.98, 0.10 + (i % 2) * 0.10, -0.44 + i * 0.11, -1.05, 0, -0.35]);
  turret.add(t.mesh(mats.hull));
  turret.add(new Builder().add(ball(0.07, 10, 8), DARK, [0.34, 0.56, 0.14]).add(box(0.16, 0.09, 0.02), DARK, [-0.40, 0.46, -0.395]).mesh(mats.eye, false));

  const barrel = new THREE.Group();
  barrel.position.set(0, 0.05, -0.7);
  const g = new Builder()
    .add(top([[-0.30, 0.10], [-0.22, -0.46], [0.22, -0.46], [0.30, 0.10]], 0.40, 0.04), second, [0, 0, 0])
    .add(rod(0.092, 0.120, 1.02, 16), main, [0, 0, -0.92]).add(rod(0.135, 0.135, 0.36, 16), second, [0, 0, -1.30]).add(rod(0.078, 0.090, 0.90, 16), main, [0, 0, -1.88])
    .add(rod(0.090, 0.090, 0.05, 16), team, [0, 0, -2.06]).add(rod(0.112, 0.112, 0.26, 12), METAL, [0, 0, -2.38]).add(box(0.26, 0.10, 0.07), DARK, [0, 0, -2.34]).add(rod(0.060, 0.060, 0.02, 12), RUBBER, [0, 0, -2.515]);
  for (let i = 0; i < 4; i += 1) g.add(rod(0.126, 0.126, 0.025, 16), METAL, [0, 0, -0.52 - i * 0.22]);
  g.add(rod(0.03, 0.03, 0.34, 8), DARK, [0.19, 0.04, -0.56]);
  if (rank === 'boss') g.add(rod(0.045, 0.05, 1.4, 10), METAL, [0.20, -0.10, -0.90]).add(rod(0.045, 0.05, 1.4, 10), METAL, [-0.20, -0.10, -0.90]);
  barrel.add(g.mesh(mats.hull));
  turret.add(barrel);
  return { ...mats, chassis, turret, barrel };
}
