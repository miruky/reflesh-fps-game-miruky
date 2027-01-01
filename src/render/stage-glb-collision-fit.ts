import * as THREE from 'three';

type Volume = Readonly<Record<'x' | 'y' | 'z' | 'w' | 'h' | 'd', number>>;

/** 当たり判定の正本。GLB の面のうち、これに対応が無くて通り抜けて見える物を読込後に取り除く。 */
export interface StageCollision {
  /** 遊べる範囲の半径(外周の透明壁の内面) */
  readonly half: number;
  /** 不可視の外周壁を除く当たり判定箱 */
  readonly solids: ReadonlyArray<Volume & {
    /** 階段の開口のために切り分けた箱。GLB は original の形を描いている */
    readonly carved?: { readonly original: Volume; readonly voids: readonly Volume[] };
  }>;
}

// 外周の岩や外壁に使う材質。遊べる範囲へ張り出した分を外へ寄せる
const BOUNDARY_MATERIALS = ['terrain', 'wall', 'wall_alt'];
const CORNER_TOLERANCE = 0.05;

interface Part {
  readonly mesh: THREE.Mesh;
  readonly material: string;
  /** ワールド座標。3つで1頂点 */
  readonly points: Float32Array;
  readonly index: Uint32Array;
}

function readParts(root: THREE.Object3D): Part[] {
  const parts: Part[] = [];
  const v = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh) || Array.isArray(node.material)) return;
    const position = node.geometry.getAttribute('position');
    if (!position) return;
    const points = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i += 1) {
      v.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld).toArray(points, i * 3);
    }
    const source = node.geometry.getIndex();
    const index = new Uint32Array(source?.count ?? position.count);
    for (let i = 0; i < index.length; i += 1) index[i] = source ? source.getX(i) : i;
    const material = /^HBMAT_[^_]+_(.+)$/.exec(node.material.name)?.[1] ?? '';
    parts.push({ mesh: node, material, points, index });
  });
  return parts;
}

// 位置が一致する頂点をつないだ、ひと続きの塊ごとの頂点番号と外接箱
function components(part: Part): Array<{ vertices: number[]; bounds: THREE.Box3 }> {
  const { points, index } = part;
  const parent = new Int32Array(points.length / 3);
  const first = new Map<string, number>();
  for (let i = 0; i < parent.length; i += 1) {
    const key = `${Math.round(points[i * 3]! * 100)},${Math.round(points[i * 3 + 1]! * 100)},${Math.round(points[i * 3 + 2]! * 100)}`;
    const same = first.get(key);
    if (same === undefined) first.set(key, i);
    parent[i] = same ?? i;
  }
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i + 2 < index.length; i += 3) {
    const a = find(index[i]!);
    parent[find(index[i + 1]!)] = a;
    parent[find(index[i + 2]!)] = a;
  }
  const byRoot = new Map<number, { vertices: number[]; bounds: THREE.Box3 }>();
  const v = new THREE.Vector3();
  for (let i = 0; i < parent.length; i += 1) {
    const root = find(i);
    let component = byRoot.get(root);
    if (!component) byRoot.set(root, (component = { vertices: [], bounds: new THREE.Box3() }));
    component.vertices.push(i);
    component.bounds.expandByPoint(v.fromArray(points, i * 3));
  }
  return [...byRoot.values()];
}

// 支えの無い発光板の下へ生成側が足す「地面からの支え板」(tools/blender/a23/orphan.py)。当たり判定は無い
function supportFins(glow: THREE.Box3): THREE.Box3[] {
  const { min, max } = glow;
  if (min.y <= 0.06) return [];
  const ex = max.x - min.x;
  const ez = max.z - min.z;
  const half = Math.max(0.3, Math.min(ex, ez) * 0.6) / 2;
  const cx = (min.x + max.x) / 2;
  const cz = (min.z + max.z) / 2;
  const alongX = new THREE.Box3(new THREE.Vector3(min.x, 0, cz - half), new THREE.Vector3(max.x, min.y, cz + half));
  const alongZ = new THREE.Box3(new THREE.Vector3(cx - half, 0, min.z), new THREE.Vector3(cx + half, min.y, max.z));
  // 正方形の板は、頂点の丸めで生成時の長い方の軸が分からない
  if (Math.abs(ex - ez) < CORNER_TOLERANCE) return [alongX, alongZ];
  return ex > ez ? [alongX] : [alongZ];
}

function isCornerOf(box: THREE.Box3, points: Float32Array, vertex: number): boolean {
  return (['x', 'y', 'z'] as const).every((axis, i) => {
    const value = points[vertex * 3 + i]!;
    return Math.abs(value - box.min[axis]) < CORNER_TOLERANCE || Math.abs(value - box.max[axis]) < CORNER_TOLERANCE;
  });
}

const boxOf = (v: Volume, grow = 0): THREE.Box3 => new THREE.Box3().setFromCenterAndSize(
  new THREE.Vector3(v.x, v.y, v.z), new THREE.Vector3(v.w + grow, v.h + grow, v.d + grow),
);

// 生成側の MeshBuilder と同じ、面の向きに沿った平面投影の UV
function shellPiece(box: Volume, uvScale: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(box.w + 0.025, box.h + 0.025, box.d + 0.025).translate(box.x, box.y, box.z);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < position.count; i += 1) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    if (Math.abs(normal.getX(i)) > 0.5) uv.setXY(i, -z * uvScale, 1 - y * uvScale);
    else if (Math.abs(normal.getZ(i)) > 0.5) uv.setXY(i, x * uvScale, 1 - y * uvScale);
    else uv.setXY(i, x * uvScale, 1 + z * uvScale);
  }
  // 元のメッシュは接線を持つ。無いと法線マップの向きが周りと食い違う
  geometry.computeTangents();
  return geometry;
}

// 階段の開口。切る前の形の面を消し、切り分けた箱を同じ材質で置き直す
function openStairways(root: THREE.Object3D, parts: readonly Part[], collision: StageCollision): void {
  const pieces = new Map<NonNullable<StageCollision['solids'][number]['carved']>, Volume[]>();
  for (const solid of collision.solids) {
    if (!solid.carved) continue;
    const list = pieces.get(solid.carved);
    if (list) list.push(solid);
    else pieces.set(solid.carved, [solid]);
  }
  if (pieces.size === 0) return;
  const cuts = [...pieces].map(([carved, boxes]) => ({
    boxes,
    original: boxOf(carved.original, 0.025),
    voids: carved.voids.map((hole) => boxOf(hole, 0.12)),
    material: null as THREE.Material | null,
  }));
  const voids = cuts.flatMap((cut) => cut.voids);
  const solids = collision.solids.map((solid) => boxOf(solid, 0.12));
  const point = new THREE.Vector3();
  for (const part of parts) {
    const index = part.mesh.geometry.getIndex();
    const source = index ? Array.from(index.array) : Array.from(part.index);
    const kept: number[] = [];
    for (let i = 0; i + 2 < source.length; i += 3) {
      const triangle = [source[i]!, source[i + 1]!, source[i + 2]!];
      const cut = cuts.find((c) => triangle.every((vertex) => isCornerOf(c.original, part.points, vertex)));
      if (cut) {
        cut.material = part.mesh.material as THREE.Material;
        continue;
      }
      // 開口の中に残る窓枠などの飾り。当たり判定を描いている面は残す
      const inside = (box: THREE.Box3) =>
        triangle.every((vertex) => box.containsPoint(point.fromArray(part.points, vertex * 3)));
      if (voids.some(inside) && !solids.some(inside)) continue;
      kept.push(...triangle);
    }
    if (kept.length < source.length) part.mesh.geometry.setIndex(kept);
  }
  for (const cut of cuts) {
    if (!cut.material) continue;
    const uvScale = (cut.material.userData.hibanaUvScale as number | undefined) ?? 0.12;
    for (const box of cut.boxes) {
      const mesh = new THREE.Mesh(shellPiece(box, uvScale), cut.material);
      mesh.name = 'stage:carved-shell';
      root.add(mesh);
    }
  }
}

function volume(box: THREE.Box3): number {
  if (box.isEmpty()) return 0;
  return (box.max.x - box.min.x) * (box.max.y - box.min.y) * (box.max.z - box.min.z);
}

function removeSupportFins(parts: readonly Part[], collision: StageCollision): void {
  const solids = collision.solids.map((s) => new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(s.x, s.y, s.z), new THREE.Vector3(s.w, s.h, s.d),
  ));
  const fins = parts
    .filter((part) => part.material === 'emissive')
    .flatMap((part) => components(part))
    .flatMap((component) => supportFins(component.bounds))
    // 大半が当たり判定で埋まっている物は本物の壁や柱
    .filter((fin) => !solids.some((solid) => volume(solid.clone().intersect(fin)) > volume(fin) * 0.5));
  if (fins.length === 0) return;
  for (const part of parts) {
    if (part.material !== 'trim') continue;
    const kept: number[] = [];
    for (let i = 0; i + 2 < part.index.length; i += 3) {
      const triangle = [part.index[i]!, part.index[i + 1]!, part.index[i + 2]!];
      if (fins.some((fin) => triangle.every((vertex) => isCornerOf(fin, part.points, vertex)))) continue;
      kept.push(...triangle);
    }
    if (kept.length < part.index.length) part.mesh.geometry.setIndex(kept);
  }
}

function pushBoundaryOutward(parts: readonly Part[], collision: StageCollision): void {
  const { half } = collision;
  const solids = collision.solids.map((s) => new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(s.x, s.y, s.z), new THREE.Vector3(s.w + 0.6, s.h + 0.6, s.d + 0.6),
  ));
  for (const part of parts) {
    if (!BOUNDARY_MATERIALS.includes(part.material)) continue;
    const moves: Array<{ vertices: number[]; delta: THREE.Vector3 }> = [];
    for (const { vertices, bounds } of components(part)) {
      const center = bounds.getCenter(new THREE.Vector3());
      const axis = Math.abs(center.x) >= Math.abs(center.z) ? 'x' : 'z';
      // 中心が外周より内側の物は、ステージの中に置かれた物
      if (Math.abs(center[axis]) < half - 0.7 || bounds.max.y <= 0.6) continue;
      const sign = Math.sign(center[axis]);
      const intrusion = half - (sign > 0 ? bounds.min[axis] : -bounds.max[axis]);
      if (intrusion <= 0.05) continue;
      // 当たり判定の箱を描いている面は動かさない
      if (solids.some((solid) => solid.containsBox(bounds))) continue;
      const delta = new THREE.Vector3();
      delta[axis] = sign * (intrusion + 0.02);
      moves.push({ vertices, delta });
    }
    if (moves.length === 0) continue;
    // 量子化された整数の属性は範囲外を表せないので、浮動小数へ作り直す
    const position = part.mesh.geometry.getAttribute('position');
    const local = new Float32Array(position.count * 3);
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i += 1) v.fromBufferAttribute(position, i).toArray(local, i * 3);
    const toLocal = new THREE.Matrix3().setFromMatrix4(part.mesh.matrixWorld).invert();
    for (const { vertices, delta } of moves) {
      delta.applyMatrix3(toLocal);
      for (const i of vertices) {
        local[i * 3] = local[i * 3]! + delta.x;
        local[i * 3 + 1] = local[i * 3 + 1]! + delta.y;
        local[i * 3 + 2] = local[i * 3 + 2]! + delta.z;
      }
    }
    part.mesh.geometry.setAttribute('position', new THREE.BufferAttribute(local, 3));
  }
}

/** 読み込んだステージ GLB の形を、当たり判定に合わせて直す(形状をその場で書き換える)。 */
export function fitStageGlbToCollision(root: THREE.Object3D, collision: StageCollision): void {
  const parts = readParts(root);
  removeSupportFins(parts, collision);
  pushBoundaryOutward(parts, collision);
  openStairways(root, parts, collision);
  for (const { mesh } of parts) {
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
  }
}
