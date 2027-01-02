import * as THREE from 'three';
import type { PowerUpKind } from '../game/zombie-economy';
import { Builder, COAL, DARK, GREEN, METAL, RUBBER, SAND, SLATE, STEEL, axle, ball, box, createMachineMaterial, plate, rod, slab, srgb, tube } from './machine-meshes';

// 試合の目的になる物の形。落とし物、認識票、爆弾、回収物、旗、射撃の的と、場所を示す光。
// 形は種類ごとに1つだけ作って使い回し、色と濃さが変わる光の材質だけを1個ずつ持つ。

const BRASS = srgb(0xb98a3a), BONE = srgb(0xd9cfb4), WOOD = srgb(0x7a5230), WHITE = srgb(0xe8e4da), RED = srgb(0xa62a20), YELLOW = srgb(0xd8a51e), SCREEN = srgb(0x0b1a14);

type Point = readonly [number, number];

/** 角を丸めた長方形の輪郭 */
function rounded(w: number, h: number, r: number): Point[] {
  const out: Point[] = [];
  for (const [sx, sy, from] of [[1, 1, 0], [-1, 1, 1], [-1, -1, 2], [1, -1, 3]] as const) {
    for (let i = 0; i <= 3; i += 1) {
      const a = ((from + i / 3) * Math.PI) / 2;
      out.push([sx * (w / 2 - r) + Math.cos(a) * r, sy * (h / 2 - r) + Math.sin(a) * r]);
    }
  }
  return out;
}

function skull(): Builder {
  const b = new Builder()
    .add(ball(0.2, 18, 14).scale(0.92, 0.98, 1.08), BONE, [0, 0.1, -0.02])
    .add(ball(0.12, 12, 10).scale(1.1, 0.7, 0.8), BONE, [0, -0.02, 0.12])
    .add(slab(0.2, 0.09, 0.16, 0.03), BONE, [0, -0.17, 0.09])
    .pair(() => ball(0.056, 12, 10).scale(1, 0.95, 0.6), DARK, [0.075, 0.07, 0.165])
    .pair(() => slab(0.09, 0.03, 0.07, 0.012), BONE, [0.085, 0.135, 0.17, 0, 0, -0.18])
    .add(plate([[-0.026, 0], [0.026, 0], [0, 0.06]], 0.05, 0), DARK, [0, -0.025, 0.2]);
  for (let i = 0; i < 6; i += 1) {
    const x = (i - 2.5) * 0.03;
    b.add(slab(0.024, 0.036, 0.03, 0.006), WHITE, [x, -0.088, 0.19 - x * x * 3]).add(slab(0.024, 0.03, 0.03, 0.006), WHITE, [x, -0.128, 0.18 - x * x * 3]);
  }
  return b;
}

function doubled(): Builder {
  const two: Point[] = [
    [-0.17, 0.1], [-0.08, 0.1], [-0.05, 0.16], [0.02, 0.18], [0.07, 0.14], [0.06, 0.08], [-0.17, -0.16], [-0.17, -0.25],
    [0.17, -0.25], [0.17, -0.16], [-0.03, -0.16], [0.14, 0.03], [0.17, 0.12], [0.14, 0.22], [0.04, 0.27], [-0.07, 0.26], [-0.14, 0.2],
  ];
  const bar: Point[] = [[-0.19, -0.04], [0.19, -0.04], [0.19, 0.04], [-0.19, 0.04]];
  return new Builder()
    .add(plate([...two].reverse(), 0.11, 0.016), YELLOW, [-0.19, 0.02, 0])
    .add(plate(bar, 0.1, 0.014), YELLOW, [0.19, -0.1, 0, 0, 0, Math.PI / 4])
    .add(plate(bar, 0.098, 0.014), YELLOW, [0.19, -0.1, 0, 0, 0, -Math.PI / 4]);
}

function nuke(): Builder {
  const b = new Builder()
    .add(tube(0.15, 0.17, 0.3, 18), GREEN, [0, 0, 0]).add(ball(0.17, 18, 12).scale(1, 0.95, 1), GREEN, [0, -0.15, 0])
    .add(tube(0.07, 0.15, 0.2, 18), GREEN, [0, 0.25, 0]).add(tube(0.175, 0.175, 0.035, 18), YELLOW, [0, 0.06, 0]).add(tube(0.177, 0.177, 0.03, 18), DARK, [0, -0.02, 0])
    .add(ball(0.05, 10, 8), STEEL, [0, -0.31, 0]).add(tube(0.15, 0.15, 0.06, 18), METAL, [0, 0.38, 0]);
  for (let i = 0; i < 4; i += 1) b.add(plate([[0.06, 0.14], [0.2, 0.28], [0.2, 0.42], [0.06, 0.42]], 0.02, 0.005).rotateY((i * Math.PI) / 2), METAL, [0, 0, 0]);
  return b;
}

function ammoCan(): Builder {
  const b = new Builder()
    .add(slab(0.46, 0.27, 0.24, 0.02), GREEN, [0, -0.06, 0]).add(slab(0.48, 0.05, 0.26, 0.016), GREEN, [0, 0.09, 0])
    .add(box(0.3, 0.02, 0.246), YELLOW, [0, -0.02, 0]).add(box(0.3, 0.012, 0.247), YELLOW, [0, -0.06, 0])
    .add(slab(0.03, 0.09, 0.1, 0.008), METAL, [0.245, 0.06, 0]).add(slab(0.2, 0.02, 0.03, 0.008), METAL, [0, 0.135, 0]);
  for (let i = 0; i < 5; i += 1) {
    const x = (i - 2) * 0.078;
    b.add(tube(0.026, 0.028, 0.17, 10), BRASS, [x, 0.19, 0.02]).add(tube(0.006, 0.022, 0.07, 10), srgb(0x9c5a34), [x, 0.31, 0.02]);
  }
  return b;
}

const hammer = (): Builder => new Builder()
  .add(tube(0.026, 0.034, 0.5, 10), WOOD, [0, -0.08, 0]).add(tube(0.037, 0.037, 0.1, 10), RUBBER, [0, -0.3, 0])
  .add(slab(0.12, 0.09, 0.08, 0.014), STEEL, [0, 0.19, 0]).add(tube(0.05, 0.05, 0.1, 14).rotateZ(Math.PI / 2), STEEL, [0.12, 0.19, 0]).add(tube(0.058, 0.058, 0.03, 14).rotateZ(Math.PI / 2), METAL, [0.18, 0.19, 0])
  .pair(() => plate([[-0.06, -0.03], [-0.2, -0.1], [-0.22, -0.06], [-0.06, 0.04]], 0.022, 0.005).translate(0, 0.19, 0), STEEL, [0, 0, 0.02]);

/** 鎖のついた2枚の認識票 */
function dogTag(): Builder {
  const b = new Builder()
    .add(plate(rounded(0.17, 0.3, 0.06), 0.014, 0.004), WHITE, [-0.035, -0.02, 0.016, 0, 0.16, 0.16])
    .add(plate(rounded(0.17, 0.3, 0.06), 0.014, 0.004), WHITE, [0.045, -0.03, -0.014, 0, -0.14, -0.2]);
  for (let i = 0; i < 4; i += 1) b.add(box(0.1, 0.011, 0.004), COAL, [-0.042 + i * 0.006, 0.03 - i * 0.036, 0.027, 0, 0.16, 0.16]);
  for (let i = 0; i < 18; i += 1) {
    const a = (i / 18) * Math.PI * 2;
    b.add(ball(0.011, 6, 5), STEEL, [Math.sin(a) * 0.1, 0.2 + Math.cos(a) * 0.1, Math.sin(a * 2) * 0.01]);
  }
  return b;
}

/** 設置する爆弾。鞄の中に束ねた火薬と、番号盤、配線 */
function charge(): Builder {
  const b = new Builder()
    .add(slab(0.5, 0.11, 0.34, 0.02), DARK, [0, 0.055, 0])
    .add(slab(0.5, 0.03, 0.34, 0.012), DARK, [0, 0.27, -0.2, 1.15])
    .add(slab(0.15, 0.05, 0.12, 0.01), METAL, [0.13, 0.13, 0.06]).add(box(0.11, 0.006, 0.03), SCREEN, [0.13, 0.157, 0.025])
    .add(tube(0.006, 0.006, 0.26, 6), STEEL, [0.21, 0.28, -0.12]).add(ball(0.016, 8, 6), RED, [0.21, 0.41, -0.12])
    .add(slab(0.2, 0.02, 0.03, 0.006), RUBBER, [0, 0.07, 0.185]);
  for (let i = 0; i < 4; i += 1) b.add(axle(0.034, 0.24, 12), i % 2 ? RED : SAND, [-0.1, 0.14, -0.1 + i * 0.07]);
  for (const x of [-0.17, -0.04]) b.add(slab(0.025, 0.012, 0.3, 0.004), DARK, [x, 0.177, 0]);
  for (let r = 0; r < 3; r += 1) for (let c = 0; c < 3; c += 1) b.add(box(0.018, 0.008, 0.014), WHITE, [0.1 + c * 0.03, 0.158, 0.055 + r * 0.02]);
  for (const [i, color] of [RED, YELLOW, srgb(0x2f66b0)].entries()) b.add(new THREE.TorusGeometry(0.07, 0.006, 5, 12, Math.PI), color, [0.03, 0.14, -0.05 + i * 0.04, 0, 0.3, 0]);
  return b;
}

/** 回収する機密の箱。開いた蓋の画面が点いている */
const intel = (): Builder => new Builder()
  .add(slab(0.5, 0.12, 0.34, 0.03), SLATE, [0, -0.06, 0]).add(slab(0.5, 0.3, 0.05, 0.02), SLATE, [0, 0.13, -0.18, -0.28])
  .add(slab(0.44, 0.012, 0.28, 0.004), DARK, [0, 0.004, 0]).add(slab(0.2, 0.014, 0.13, 0.004), METAL, [-0.1, 0.012, 0.03])
  .pair(() => slab(0.05, 0.05, 0.02, 0.006), STEEL, [0.16, -0.04, 0.175]).add(slab(0.16, 0.025, 0.03, 0.008), RUBBER, [0, -0.06, 0.19])
  .pair(() => slab(0.03, 0.14, 0.36, 0.01), METAL, [0.235, -0.06, 0]);

/** 供物の札。木の板に金具と紐、正面に彫った印 */
function charm(): Builder {
  const wood: Point[] = [[-0.19, -0.3], [0.19, -0.3], [0.19, 0.22], [0, 0.34], [-0.19, 0.22]];
  const b = new Builder().add(plate(wood, 0.045, 0.008), WOOD, [0, 0, 0]).add(plate(wood.map(([x, y]) => [x * 0.86, y * 0.9] as const), 0.056, 0.004), BONE, [0, -0.005, 0])
    .add(new THREE.TorusGeometry(0.045, 0.008, 6, 16), BRASS, [0, 0.36, 0]).add(tube(0.005, 0.005, 0.18, 5), RED, [0.03, 0.46, 0, 0, 0, -0.35]).add(tube(0.005, 0.005, 0.18, 5), RED, [-0.03, 0.46, 0, 0, 0, 0.35]);
  for (const z of [0.029, -0.029]) {
    b.add(new THREE.TorusGeometry(0.1, 0.012, 4, 24), RED, [0, 0.02, z]).add(box(0.2, 0.018, 0.006), RED, [0, 0.02, z]).add(box(0.018, 0.2, 0.006), RED, [0, 0.02, z])
      .add(box(0.16, 0.014, 0.006), DARK, [0, -0.16, z]).add(box(0.12, 0.014, 0.006), DARK, [0, -0.2, z]);
  }
  return b;
}

/** 旗の竿と、重しの入った台 */
function pole(): Builder {
  const b = new Builder()
    .add(tube(0.024, 0.032, POLE_M, 10), STEEL, [0, POLE_M / 2, 0]).add(ball(0.05, 10, 8), BRASS, [0, POLE_M + 0.03, 0])
    .add(tube(0.06, 0.075, 0.5, 12), METAL, [0, 0.25, 0]).add(tube(0.3, 0.34, 0.07, 18), COAL, [0, 0.035, 0]);
  for (let i = 0; i < 3; i += 1) {
    const a = (i * Math.PI * 2) / 3;
    b.add(rod(0.016, 0.016, 0.62, 6).rotateX(-0.72).translate(0, 0.24, 0.3).rotateY(a), METAL, [0, 0, 0]);
    b.add(slab(0.26, 0.12, 0.16, 0.04), SAND, [Math.sin(a + 1) * 0.36, 0.06, Math.cos(a + 1) * 0.36, 0, a + 1, 0]);
  }
  return b;
}

/** 人の形の鉄板。当たり判定は 幅0.5・高さ1.3 の板と、半径0.18 の頭 */
function silhouette(): Builder {
  const body: Point[] = [[-0.16, 0.08], [0.16, 0.08], [0.2, 0.5], [0.25, 0.9], [0.25, 1.12], [0.19, 1.24], [0.07, 1.31], [-0.07, 1.31], [-0.19, 1.24], [-0.25, 1.12], [-0.25, 0.9], [-0.2, 0.5]];
  const head: Point[] = Array.from({ length: 18 }, (_, i) => [Math.cos((i / 18) * Math.PI * 2) * 0.155, 1.55 + Math.sin((i / 18) * Math.PI * 2) * 0.18] as const);
  const disc = (r: number): THREE.BufferGeometry => tube(r, r, 0.006, 24).rotateX(Math.PI / 2);
  const b = new Builder().add(plate(body, 0.03, 0.006), WHITE, [0, 0, 0]).add(plate(head, 0.03, 0.006), WHITE, [0, 0, 0]).add(box(0.1, 0.16, 0.026), WHITE, [0, 1.35, 0]);
  // 表と裏の両方に、胸の輪と頭の印
  for (const z of [0.017, -0.017]) {
    b.add(disc(0.15), DARK, [0, 0.98, z]).add(disc(0.115), WHITE, [0, 0.98, z * 1.18]).add(disc(0.08), DARK, [0, 0.98, z * 1.36]).add(disc(0.038), RED, [0, 0.98, z * 1.54]).add(disc(0.055), RED, [0, 1.56, z * 1.1]);
  }
  return b.pair(() => box(0.05, 0.12, 0.05), METAL, [0.12, 0.06, 0]).add(slab(0.5, 0.05, 0.1, 0.01), METAL, [0, 0.025, 0])
    .pair(() => slab(0.07, 0.04, 0.6, 0.01), METAL, [0.24, 0.02, 0]);
}

const POLE_M = 4.3;
const SHAPES = { insta: skull, double: doubled, nuke, maxammo: ammoCan, carpenter: hammer, tag: dogTag, charge, intel, charm, pole, silhouette } satisfies Record<PowerUpKind | 'tag' | 'charge' | 'intel' | 'charm' | 'pole' | 'silhouette', () => Builder>;
export type PropShape = keyof typeof SHAPES;

const geometries = new Map<string, THREE.BufferGeometry>();
const hulls = new Map<number, THREE.MeshStandardMaterial>();

/** 塗装の材質。tint は照り返しの色で、薄く光らせて遠くでも見失わないようにする */
function hull(tint: number): THREE.MeshStandardMaterial {
  let material = hulls.get(tint);
  if (!material) {
    material = createMachineMaterial();
    material.roughness = 0.45;
    material.metalness = 0.35;
    material.emissive.setHex(tint);
    material.emissiveIntensity = tint ? 0.1 : 0;
    hulls.set(tint, material);
  }
  return material;
}

/** 目的の物。形も材質も共有なので、外す時は親から離すだけでよい */
export function propMesh(shape: PropShape, tint = 0): THREE.Mesh {
  let geometry = geometries.get(shape);
  if (!geometry) {
    geometry = SHAPES[shape]().mesh(hull(0)).geometry;
    geometries.set(shape, geometry);
  }
  const mesh = new THREE.Mesh(geometry, hull(tint));
  mesh.castShadow = true;
  return mesh;
}

// ── 光 ───────────────────────────────────────────────────────────────

/** 点ごとの濃さを持つ光の材質。色と濃さは個々に変える */
export function createGlowMaterial(color: number, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, opacity, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
}

/** 位置と濃さ(0..1)の並びから、四角の面を貼る */
class GlowSheet {
  private readonly at: number[] = [];
  private readonly alpha: number[] = [];

  quad(...corners: readonly (readonly [x: number, y: number, z: number, a: number])[]): this {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [x, y, z, a] = corners[i]!;
      this.at.push(x, y, z);
      this.alpha.push(1, 1, 1, a);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.at, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.alpha, 4));
    return geometry;
  }
}

function glowGeometry(key: string, make: (sheet: GlowSheet) => void): THREE.BufferGeometry {
  let geometry = geometries.get(key);
  if (!geometry) {
    const sheet = new GlowSheet();
    make(sheet);
    geometry = sheet.build();
    geometries.set(key, geometry);
  }
  return geometry;
}

/** 床の輪。inner から outer へ濃くなり、縁で切れる */
function ring(sheet: GlowSheet, inner: number, outer: number, a0: number, a1: number, y = 0, steps = 56): void {
  for (let i = 0; i < steps; i += 1) {
    const p = (i / steps) * Math.PI * 2, q = ((i + 1) / steps) * Math.PI * 2;
    sheet.quad([Math.cos(p) * inner, y, Math.sin(p) * inner, a0], [Math.cos(p) * outer, y, Math.sin(p) * outer, a1], [Math.cos(q) * outer, y, Math.sin(q) * outer, a1], [Math.cos(q) * inner, y, Math.sin(q) * inner, a0]);
  }
}

/** 向きによらず柔らかく見える光の柱。芯が濃く、縁と上へ行くほど消える */
function shaft(sheet: GlowSheet, radius: number, height: number, clear: number): void {
  const bands = clear > 0 ? [[0, clear * 0.75, 0.08, 0.08], [clear * 0.75, clear * 1.4, 0.08, 0.9], [clear * 1.4, height, 0.9, 0]] : [[0, height * 0.35, 1, 0.42], [height * 0.35, height, 0.42, 0]];
  for (let i = 0; i < 3; i += 1) {
    const a = (i * Math.PI) / 3, x = Math.cos(a) * radius, z = Math.sin(a) * radius;
    for (const s of [-1, 1]) {
      for (const [y0, y1, k0, k1] of bands as [number, number, number, number][]) {
        sheet.quad([0, y0, 0, k0], [x * s, y0, z * s, 0], [x * s, y1, z * s, 0], [0, y1, 0, k1]);
      }
    }
  }
}

const LETTERS: Record<string, readonly Point[][]> = {
  A: [[[-0.5, -0.7], [0, 0.7], [0.5, -0.7]], [[-0.3, -0.16], [0.3, -0.16]]],
  B: [[[-0.4, -0.7], [-0.4, 0.7], [0.12, 0.7], [0.36, 0.56], [0.36, 0.2], [0.12, 0.05], [-0.4, 0.05]], [[0.12, 0.05], [0.44, -0.12], [0.44, -0.54], [0.16, -0.7], [-0.4, -0.7]]],
};

/** 場所を示す光。ground は床から少し浮かせた高さに置く */
function glowMesh(geometry: THREE.BufferGeometry, color: number, opacity: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const mesh = new THREE.Mesh(geometry, createGlowMaterial(color, opacity));
  mesh.castShadow = false;
  mesh.userData.noShadow = true;
  return mesh;
}

/** 拠点の範囲。縁の線、内側へ薄れる帯、膝の高さまでの光の囲い。letter は床に描く文字 */
export function zoneMark(radius: number, color: number, letter?: string): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const geometry = glowGeometry(`zone:${radius}:${letter ?? ''}`, (sheet) => {
    ring(sheet, radius - 0.16, radius, 1, 1);
    ring(sheet, radius - 1.5, radius - 0.16, 0, 0.34);
    const steps = 56;
    for (let i = 0; i < steps; i += 1) {
      const p = (i / steps) * Math.PI * 2, q = ((i + 1) / steps) * Math.PI * 2;
      const [px, pz, qx, qz] = [Math.cos(p) * radius, Math.sin(p) * radius, Math.cos(q) * radius, Math.sin(q) * radius];
      sheet.quad([px, 0, pz, 0.34], [qx, 0, qz, 0.34], [qx, 0.75, qz, 0], [px, 0.75, pz, 0]);
    }
    for (const stroke of LETTERS[letter ?? ''] ?? []) {
      for (let i = 1; i < stroke.length; i += 1) {
        const [ax, ay] = stroke[i - 1]!, [bx, by] = stroke[i]!;
        const len = Math.hypot(bx - ax, by - ay), dx = (bx - ax) / len, dy = (by - ay) / len, w = 0.11, k = 1.5;
        const at = (x: number, y: number): [number, number, number, number] => [x * k, 0, -y * k, 0.85];
        sheet.quad(at(ax - dx * w - dy * w, ay - dy * w + dx * w), at(ax - dx * w + dy * w, ay - dy * w - dx * w), at(bx + dx * w + dy * w, by + dy * w - dx * w), at(bx + dx * w - dy * w, by + dy * w + dx * w));
      }
    }
  });
  return glowMesh(geometry, color, 0.7);
}

/** 光の柱と足元の光だまり。clear は柱が濃くなり始める高さで、そこに浮かぶ物を隠さないために下を薄くする */
export function lightShaft(radius: number, height: number, color: number, opacity: number, clear = 0): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  const geometry = glowGeometry(`shaft:${radius}:${height}:${clear}`, (sheet) => {
    shaft(sheet, radius, height, clear);
    const pool = Math.max(radius * 1.6, 0.34);
    ring(sheet, 0, pool, 0.6, 0, 0.02, 24);
    ring(sheet, pool * 1.18, pool * 1.24, 0.8, 0.8, 0.02, 40);
  });
  return glowMesh(geometry, color, opacity);
}

const CLOTH_W = 1.5, CLOTH_H = 0.95, CLOTH_X = 10, CLOTH_Y = 4;

/** 風になびく旗。持ち主の色に染まる */
export class ZoneFlag {
  readonly root = new THREE.Group();
  private readonly cloth: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  private time = 0;

  constructor(color: number) {
    const geometry = new THREE.PlaneGeometry(CLOTH_W, CLOTH_H, CLOTH_X, CLOTH_Y).translate(CLOTH_W / 2 + 0.03, 0, 0);
    this.cloth = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.16, roughness: 0.92, side: THREE.DoubleSide }));
    this.cloth.castShadow = true;
    this.cloth.frustumCulled = false;
    this.cloth.position.y = POLE_M - CLOTH_H / 2 - 0.08;
    this.root.add(propMesh('pole'), this.cloth);
    this.frame(0);
  }

  setColor(color: number): void {
    const { material } = this.cloth;
    if (material.color.getHex() === color) return;
    material.color.setHex(color);
    material.emissive.setHex(color);
  }

  frame(dt: number): void {
    this.time += dt;
    const position = this.cloth.geometry.getAttribute('position') as THREE.BufferAttribute;
    const normal = this.cloth.geometry.getAttribute('normal') as THREE.BufferAttribute;
    for (let j = 0, i = 0; j <= CLOTH_Y; j += 1) {
      const v = j / CLOTH_Y;
      for (let c = 0; c <= CLOTH_X; c += 1, i += 1) {
        const u = c / CLOTH_X;
        // 竿に近い側は留まり、端ほど大きく揺れて、重みで下がる
        const reach = u * (0.35 + 0.65 * u);
        const phase = u * 6.4 - this.time * 5.2 + v * 0.9;
        const amp = 0.13 * reach;
        position.setXYZ(i, 0.03 + u * CLOTH_W * 0.95, CLOTH_H * (0.5 - v) - 0.16 * u * u + Math.sin(phase * 0.5) * 0.03 * reach, Math.sin(phase) * amp + Math.sin(phase * 2.3 + 1) * amp * 0.25);
        const slope = (Math.cos(phase) * amp * 6.4) / CLOTH_W;
        const len = Math.hypot(slope, 1);
        normal.setXYZ(i, -slope / len, 0, 1 / len);
      }
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.cloth.geometry.dispose();
    this.cloth.material.dispose();
  }
}

/** 光だけを捨てる(形は共有) */
export function removeGlow(mesh: THREE.Mesh): void {
  mesh.removeFromParent();
  (mesh.material as THREE.Material).dispose();
}

