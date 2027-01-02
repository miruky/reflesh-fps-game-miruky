import * as THREE from 'three';
import type { DebrisSample } from './props-debris';
import type { PropLibrary, PropModule, PropPart } from './props-library';
import type { PropMaterials } from './props-material';

/** 1つの小物の置き方 */
export interface PropPlace {
  readonly module: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw?: number;
  /** 前後の傾き、左右の傾き(ラジアン) */
  readonly pitch?: number;
  readonly roll?: number;
  /** 出来上がりの大きさ(m)。省くと作った時の大きさ */
  readonly size?: readonly [number, number, number];
  /** 塗装の色。塗り分ける層だけに効く */
  readonly paint?: THREE.Color;
  /** 全体の明るさ。1 がそのまま */
  readonly shade?: number;
  /** 壊せる箱の番号 */
  readonly owner?: number;
  /** 層の差し替え(元の名前 → 先の名前) */
  readonly swap?: Readonly<Record<string, string>>;
  /** 葉の色 */
  readonly leaf?: THREE.Color;
  /** 当たり判定の無い散らかし。遠くでは描かない */
  readonly loose?: boolean;
}

interface Range {
  readonly sheet: Sheet;
  /** 番号の先頭と数 */
  readonly index: readonly [number, number];
  readonly vertex: readonly [number, number];
}

/** 焼き込んだメッシュ1つ。区画の細かい形か、数区画ぶんの粗い形 */
interface Sheet {
  readonly mesh: THREE.Mesh;
  readonly leaf: boolean;
  triangles: number;
}

/** 近くにいる間だけ、粗い形から抜いておく番号の並び */
interface Hole {
  readonly attribute: THREE.BufferAttribute;
  readonly start: number;
  readonly kept: Uint16Array | Uint32Array;
  /** kept のうち、遠くでも残す先頭の数 */
  readonly lead: number;
}

interface Cell {
  readonly box: THREE.Box3;
  readonly sheets: Sheet[];
  readonly holes: Hole[];
  /** 0=細かい形、1=粗い形、2=粗い形から散らかしを抜いた物 */
  level: 0 | 1 | 2;
}

const WHITE = new THREE.Color(1, 1, 1);

const NOTHING: PropPart = [0, 0, 0, 0];

/** 粗い形をまとめる区画の数(縦横) */
const REGION = 3;
/** これより小さい物は、粗い形で描く距離では数画素しかないので描かない(m) */
const TINY = 0.4;
/** 散らかしのうち、遠くでも残す大きさ(m) */
const LARGE = 1.8;

/**
 * 置いた小物を、区画ごとの細かい形と、区画をいくつかまとめた粗い形へ焼き込む。
 * 描画呼び出しは小物の数ではなく、近くの区画の数で決まる。
 */
export class PropBatch {
  private readonly cells = new Map<number, PropPlace[]>();
  private readonly used = new Set<number>();
  private count = 0;
  /** この後に足す物が散らかしかどうか */
  loose = false;

  constructor(private readonly lib: PropLibrary, private readonly cellSize: number) {}

  get placed(): number {
    return this.count;
  }

  has(module: string): boolean {
    return this.lib.modules.has(module);
  }

  module(name: string): PropModule {
    const m = this.lib.modules.get(name);
    if (!m) throw new Error(`小物の形が無い: ${name}`);
    return m;
  }

  /** 作った時の大きさ */
  sizeOf(name: string): [number, number, number] {
    const { lo, hi } = this.module(name);
    return [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];
  }

  add(place: PropPlace): void {
    const m = this.module(place.module);
    const key = (Math.floor(place.x / this.cellSize) + 64) * 128 + Math.floor(place.z / this.cellSize) + 64;
    const list = this.cells.get(key);
    const [w, h, d] = place.size ?? this.sizeOf(place.module);
    const put = this.loose && Math.max(w, h, d) < LARGE ? { ...place, loose: true } : place;
    if (list) list.push(put);
    else this.cells.set(key, [put]);
    this.count += 1;
    for (const part of [m.parts[0], m.parts[1]]) {
      for (let v = part[0]; v < part[0] + part[1]; v += 1) {
        this.used.add(this.layerOf(this.lib.u8[v * 20 + 6]!, place.swap));
      }
    }
  }

  /** 使っている層。並びがそのまま絵の配列の層になる */
  layers(): number[] {
    return [...this.used].sort((a, b) => a - b);
  }

  build(materials: PropMaterials): BuiltProps {
    const steps = this.buildInSteps(materials);
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
    }
  }

  /** 1面で0.3秒ほどかかる。試合中に作る時は、区画ごとに区切って間に描画を挟む */
  *buildInSteps(materials: PropMaterials): Generator<void, BuiltProps> {
    const layers = this.layers();
    const remap = new Uint8Array(256);
    layers.forEach((from, to) => { remap[from] = to; });
    const group = new THREE.Group();
    group.name = 'world:props';
    const owners = new Map<number, Range[]>();
    const sheets: Sheet[] = [];
    const regions = new Map<number, { key: number; places: readonly PropPlace[] }[]>();
    const cells = new Map<number, Cell>();
    const make = (batches: readonly (readonly PropPlace[])[], part: 0 | 1 | 2 | 3) => this.bakeSheet(batches, part, materials, remap, group, owners, sheets);
    for (const [key, places] of this.cells) {
      const cell: Cell = { box: new THREE.Box3(), sheets: [], holes: [], level: 1 };
      for (const part of [0, 2] as const) {
        const made = make([places], part);
        if (!made) continue;
        made.sheet.mesh.visible = false;
        cell.sheets.push(made.sheet);
        cell.box.union(made.sheet.mesh.geometry.boundingBox!);
      }
      cells.set(key, cell);
      const region = Math.floor(Math.floor(key / 128) / REGION) * 128 + Math.floor((key % 128) / REGION);
      const list = regions.get(region);
      if (list) list.push({ key, places });
      else regions.set(region, [{ key, places }]);
      yield;
    }
    for (const list of regions.values()) {
      // 遠くで抜く物を後ろへ寄せておくと、番号の並びの前半だけを残せば済む
      for (const c of list) c.places = [...c.places.filter((p) => !p.loose), ...c.places.filter((p) => p.loose)];
      for (const part of [1, 3] as const) {
        const made = make(list.map((c) => c.places), part);
        if (!made) continue;
        const attribute = made.sheet.mesh.geometry.index!;
        made.spans.forEach(([start, count], i) => {
          if (count === 0) return;
          const lead = list[i]!.places.reduce((n, p) => n + (p.loose ? 0 : this.partOf(p, part)[3]), 0);
          cells.get(list[i]!.key)!.holes.push({ attribute, start, kept: (attribute.array as Uint16Array).slice(start, start + count), lead });
        });
        yield;
      }
    }
    return new BuiltProps(group, [...cells.values()], owners, sheets, layers.map((l) => this.lib.layers[l]!));
  }

  private layerOf(layer: number, swap: PropPlace['swap']): number {
    const to = swap?.[this.lib.layers[layer]!];
    return to === undefined ? layer : this.lib.layers.indexOf(to);
  }

  private partOf(p: PropPlace, as: 0 | 1 | 2 | 3): PropPart {
    const m = this.module(p.module);
    if (as === 1 && Math.max(m.hi[0] - m.lo[0], m.hi[1] - m.lo[1], m.hi[2] - m.lo[2]) < TINY) return NOTHING;
    return m.parts[as];
  }

  /** part は 0=細かい形、1=粗い形、2=細かい葉、3=粗い葉。spans は batches ごとの番号の範囲 */
  private bakeSheet(
    batches: readonly (readonly PropPlace[])[], part: 0 | 1 | 2 | 3, materials: PropMaterials, remap: Uint8Array,
    group: THREE.Group, owners: Map<number, Range[]>, sheets: Sheet[],
  ): { sheet: Sheet; spans: [number, number][] } | null {
    const leaf = part >= 2;
    // 細かい形の後ろに粗い形も並べ、影はそちらで描く。影の地図の1画素は細かい凹凸より大きい
    const layers: readonly (0 | 1 | 2 | 3)[] = part === 0 ? [0, 1] : [part];
    let vertices = 0;
    let indices = 0;
    for (const places of batches) {
      for (const p of places) {
        for (const as of layers) {
          const d = this.partOf(p, as);
          vertices += d[1];
          indices += d[3];
        }
      }
    }
    if (indices === 0) return null;
    const sink: Sink = {
      position: new Float32Array(vertices * 3),
      normal: new Int8Array(vertices * 4),
      uv: leaf ? new Uint16Array(vertices * 2) : new Int16Array(vertices * 2),
      tint: new Uint8Array(vertices * 4),
      fx: leaf ? null : new Uint8Array(vertices * 4),
      index: vertices > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
    };
    const box = new THREE.Box3();
    const geometry = new THREE.BufferGeometry();
    const mesh = new THREE.Mesh(geometry, leaf ? materials.leaf : materials.solid);
    const sheet: Sheet = { mesh, leaf, triangles: 0 };
    const spans: [number, number][] = [];
    let v = 0;
    let i = 0;
    for (const [as, places] of layers.flatMap((l) => batches.map((b) => [l, b] as const))) {
      const from = i;
      for (const p of places) {
        const d = this.partOf(p, as);
        if (d[3] === 0) continue;
        this.bake(sink, this.module(p.module), d, p, v, i, remap, box);
        if (p.owner !== undefined) {
          const entry: Range = { sheet, index: [i, d[3]], vertex: [v, d[1]] };
          const list = owners.get(p.owner);
          if (list) list.push(entry);
          else owners.set(p.owner, [entry]);
        }
        v += d[1];
        i += d[3];
      }
      spans.push([from, i - from]);
    }
    if (part === 0) this.shadowBy(mesh, spans);
    sheet.triangles = (part === 0 ? spans[0]![1] : indices) / 3;
    geometry.setAttribute('position', new THREE.BufferAttribute(sink.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(sink.normal, 4, true));
    geometry.setAttribute('uv', new THREE.BufferAttribute(sink.uv, 2, leaf));
    geometry.setAttribute(leaf ? 'aLeaf' : 'aTint', new THREE.BufferAttribute(sink.tint, 4, true));
    if (sink.fx) geometry.setAttribute('aFx', new THREE.BufferAttribute(sink.fx, 4));
    geometry.setIndex(new THREE.BufferAttribute(sink.index, 1));
    geometry.boundingBox = box;
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    mesh.name = leaf ? 'world:prop-leaves' : 'world:prop-cell';
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    if (leaf) mesh.customDepthMaterial = materials.leafDepth;
    group.add(mesh);
    sheets.push(sheet);
    return { sheet, spans };
  }

  /** 画面には前半の細かい形、影の地図には後半の粗い形を描く */
  private shadowBy(mesh: THREE.Mesh, [fine, coarse]: readonly [number, number][]): void {
    const { geometry } = mesh;
    geometry.setDrawRange(fine![0], fine![1]);
    mesh.onBeforeShadow = () => geometry.setDrawRange(coarse![0], coarse![1]);
    mesh.onAfterShadow = () => geometry.setDrawRange(fine![0], fine![1]);
  }

  private bake(
    sink: Sink, m: PropModule, part: PropPart, p: PropPlace, v0: number, i0: number,
    remap: Uint8Array, box: THREE.Box3,
  ): void {
    const { s16, u8, s8, index, metres, means } = this.lib;
    const yaw = p.yaw ?? 0;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const cp = Math.cos(p.pitch ?? 0);
    const sp = Math.sin(p.pitch ?? 0);
    const cr = Math.cos(p.roll ?? 0);
    const sr = Math.sin(p.roll ?? 0);
    const tilted = (p.pitch ?? 0) !== 0 || (p.roll ?? 0) !== 0;
    const fit = [0, 1, 2].map((a) => axisFit(m, a as 0 | 1 | 2, p.size?.[a]));
    const [fx, fy, fz] = fit as [Fit, Fit, Fit];
    // 同じ形でも模様の位置をずらして、並べた時のそろいすぎを消す
    const seed = hash(p.x, p.z, p.y);
    const offU = seed % 1;
    const offV = (seed * 7.31) % 1;
    const shade = (p.shade ?? 1) * (0.9 + 0.2 * ((seed * 3.7) % 1));
    const paint = p.paint ?? WHITE;
    const warm = 1 + (((seed * 13.1) % 1) - 0.5) * 0.06;
    const leafTint = p.leaf ?? WHITE;
    // ここは1面で数十万頂点を回るので、配列と箱は手元の変数で扱う
    const { position, normal, uv, tint, fx: extra } = sink;
    const q = m.q;
    const swapped = new Int16Array(256).fill(-1);
    let { x: minX, y: minY, z: minZ } = box.min;
    let { x: maxX, y: maxY, z: maxZ } = box.max;
    for (let k = 0; k < part[1]; k += 1) {
      const src = part[0] + k;
      const h = src * 10;
      const b = src * 20;
      const px = stretch(fx, s16[h]! * q);
      const py = stretch(fy, s16[h + 1]! * q);
      const pz = stretch(fz, s16[h + 2]! * q);
      let lx = px;
      let ly = py;
      let lz = pz;
      let nx = (s8[b + 8]! / 127) * fx.normal;
      let ny = (s8[b + 9]! / 127) * fy.normal;
      let nz = (s8[b + 10]! / 127) * fz.normal;
      if (tilted) {
        let t = ly * cp - lz * sp;
        lz = ly * sp + lz * cp;
        ly = t;
        t = lx * cr - ly * sr;
        ly = lx * sr + ly * cr;
        lx = t;
        t = ny * cp - nz * sp;
        nz = ny * sp + nz * cp;
        ny = t;
        t = nx * cr - ny * sr;
        ny = nx * sr + ny * cr;
        nx = t;
      }
      const at = v0 + k;
      const at3 = at * 3;
      const at4 = at * 4;
      const wx = lx * cos + lz * sin + p.x;
      const wy = ly + p.y;
      const wz = -lx * sin + lz * cos + p.z;
      position[at3] = wx;
      position[at3 + 1] = wy;
      position[at3 + 2] = wz;
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;
      let len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      // 向きの無い頂点はシェーダーで NaN になり、ブルームで画面全体が黒く抜ける
      if (!(len > 0.05)) {
        nx = 0;
        ny = 1;
        nz = 0;
        len = 1;
      }
      normal[at4] = Math.round(((nx * cos + nz * sin) / len) * 127);
      normal[at4 + 1] = Math.round((ny / len) * 127);
      normal[at4 + 2] = Math.round(((-nx * sin + nz * cos) / len) * 127);
      const ao = u8[b + 11]!;
      if (!extra) {
        uv[at * 2] = Math.round((s16[h + 6]! / 2048) * 65535);
        uv[at * 2 + 1] = Math.round((s16[h + 7]! / 2048) * 65535);
        const tone = (ao / 255) * shade * 0.5 * 255;
        tint[at4] = clampByte(leafTint.r * tone);
        tint[at4 + 1] = clampByte(leafTint.g * tone);
        tint[at4 + 2] = clampByte(leafTint.b * tone);
        tint[at4 + 3] = u8[b + 18]!;
        continue;
      }
      const layer = u8[b + 6]!;
      let to = swapped[layer]!;
      if (to < 0) {
        to = this.layerOf(layer, p.swap);
        swapped[layer] = to;
      }
      const code = u8[b + 7]!;
      if (code === 255) {
        uv[at * 2] = Math.round(s16[h + 6]! / 2);
        uv[at * 2 + 1] = Math.round(s16[h + 7]! / 2);
      } else {
        const metre = metres[to]!;
        const u = code % 3;
        const w = (code - u) / 3;
        uv[at * 2] = Math.round(((u === 0 ? px : u === 1 ? py : pz) / metre + offU) * 1024);
        uv[at * 2 + 1] = Math.round(((w === 0 ? px : w === 1 ? py : pz) / metre + offV) * 1024);
      }
      const painted = u8[b + 16]! > 0;
      const k2 = painted ? (shade * 127.5) / means[to]! : shade * 127.5;
      tint[at4] = clampByte((painted ? paint.r : warm) * k2);
      tint[at4 + 1] = clampByte((painted ? paint.g : 1) * k2);
      tint[at4 + 2] = clampByte((painted ? paint.b : 2 - warm) * k2);
      tint[at4 + 3] = ao;
      extra[at4] = remap[to]!;
      extra[at4 + 1] = painted ? 1 : 0;
      extra[at4 + 2] = u8[b + 17]!;
    }
    box.min.set(minX, minY, minZ);
    box.max.set(maxX, maxY, maxZ);
    const order = sink.index;
    for (let k = 0; k < part[3]; k += 1) order[i0 + k] = index[part[2] + k]! + v0;
  }
}

interface Sink {
  readonly position: Float32Array;
  readonly normal: Int8Array;
  readonly uv: Int16Array | Uint16Array;
  readonly tint: Uint8Array;
  readonly fx: Uint8Array | null;
  readonly index: Uint16Array | Uint32Array;
}

interface Fit {
  readonly mid: number;
  readonly half: number;
  /** 端の太さ(元と、置いた後) */
  readonly edge: number;
  readonly edgeTo: number;
  /** 中央の倍率 */
  readonly scale: number;
  readonly base: number;
  readonly halfTo: number;
  readonly normal: number;
}

/** 1つの軸を、端の太さを保ったまま want の長さへ伸ばす。横は中心、縦は底を原点に保つ */
function axisFit(m: PropModule, axis: 0 | 1 | 2, want: number | undefined): Fit {
  const lo = m.lo[axis];
  const hi = m.hi[axis];
  const half = Math.max(1e-4, (hi - lo) / 2);
  const mid = (lo + hi) / 2;
  const halfTo = want === undefined ? half : want / 2;
  const edge = Math.min(m.slice[axis], half * 0.98);
  const edgeTo = edge > 0 ? Math.min(edge, halfTo * 0.8) : 0;
  const scale = (halfTo - edgeTo) / (half - edge);
  const base = axis === 1 ? (want === undefined ? mid : lo + halfTo) : want === undefined ? mid : 0;
  // 端だけが曲がる形は向きが変わらない。全体を伸ばす形は、伸ばした分だけ法線を寝かせる
  return { mid, half, edge, edgeTo, scale, base, halfTo, normal: edge > 0 ? 1 : 1 / Math.max(scale, 0.05) };
}

function stretch(f: Fit, value: number): number {
  const c = value - f.mid;
  const inner = f.half - f.edge;
  const a = Math.abs(c);
  if (a <= inner || f.edge === 0) return f.base + c * f.scale;
  return f.base + Math.sign(c) * (f.halfTo - (f.half - a) * (f.edgeTo / f.edge));
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function hash(x: number, z: number, y: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233 + y * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

export class BuiltProps {
  /** 壊す前の番号。使い回す時に戻す */
  private readonly broken: { array: Uint16Array | Uint32Array; start: number; kept: Uint16Array | Uint32Array; attribute: THREE.BufferAttribute | null }[] = [];
  private readonly cracked = new Set<number>();

  constructor(
    readonly group: THREE.Group,
    private readonly cells: readonly Cell[],
    private readonly owners: ReadonlyMap<number, readonly Range[]>,
    private readonly sheets: readonly Sheet[],
    private readonly layers: readonly string[],
  ) {}

  owns(owner: number): boolean {
    return this.owners.has(owner);
  }

  /** 近い区画だけ細かい形で描き、粗い形からはその区画を抜く。遠い区画は散らかしも抜く */
  setDetail(eye: THREE.Vector3, nearM: number): void {
    const farM = nearM * 2.4;
    for (const cell of this.cells) {
      const d = cell.box.distanceToPoint(eye);
      // 境目で行き来しないよう、離れる時は少し遠くまで待つ
      const level = d < (cell.level === 0 ? nearM + 4 : nearM) ? 0 : d < (cell.level === 2 ? farM - 6 : farM) ? 1 : 2;
      if (level === cell.level) continue;
      cell.level = level;
      for (const s of cell.sheets) s.mesh.visible = level === 0;
      for (const h of cell.holes) {
        const array = h.attribute.array as Uint16Array;
        const left = level === 0 ? 0 : level === 1 ? h.kept.length : h.lead;
        array.set(h.kept.subarray(0, left) as Uint16Array, h.start);
        array.fill(0, h.start + left, h.start + h.kept.length);
        h.attribute.addUpdateRange(h.start, h.kept.length);
        h.attribute.needsUpdate = true;
      }
    }
  }

  /** 壊れた物の表面から、破片の元になる点を拾う */
  sample(owner: number, count: number): DebrisSample[] {
    const fine = this.owners.get(owner)?.filter((r) => !r.sheet.leaf && this.cells.some((c) => c.sheets.includes(r.sheet))) ?? [];
    const out: DebrisSample[] = [];
    for (let i = 0; i < count && fine.length > 0; i += 1) {
      const r = fine[Math.floor(Math.random() * fine.length)]!;
      const v = r.vertex[0] + Math.floor(Math.random() * r.vertex[1]);
      const g = r.sheet.mesh.geometry;
      const uv = g.getAttribute('uv').array;
      const tint = g.getAttribute('aTint').array;
      const fx = g.getAttribute('aFx').array;
      out.push({
        uv: [uv[v * 2]!, uv[v * 2 + 1]!],
        tint: [tint[v * 4]!, tint[v * 4 + 1]!, tint[v * 4 + 2]!, tint[v * 4 + 3]!],
        fx: [fx[v * 4]!, fx[v * 4 + 1]!, 0, 0],
        layer: this.layers[fx[v * 4]!]!,
      });
    }
    return out;
  }

  /** ひびの入った見た目にする */
  crack(owner: number, amount: number): void {
    this.cracked.add(owner);
    const level = Math.round(Math.min(1, amount) * 255);
    for (const r of this.owners.get(owner) ?? []) {
      if (r.sheet.leaf) continue;
      const fx = r.sheet.mesh.geometry.getAttribute('aFx') as THREE.BufferAttribute;
      const [start, count] = r.vertex;
      for (let v = start; v < start + count; v += 1) fx.array[v * 4 + 3] = level;
      fx.addUpdateRange(start * 4, count * 4);
      fx.needsUpdate = true;
    }
  }

  /** 壊れた物を消す。番号をつぶすだけなので、ほかの物の描き方は変わらない */
  remove(owner: number): void {
    for (const r of this.owners.get(owner) ?? []) {
      const attribute = r.sheet.mesh.geometry.index!;
      const [start, count] = r.index;
      const array = attribute.array as Uint16Array;
      this.broken.push({ array, start, kept: array.slice(start, start + count), attribute });
      array.fill(0, start, start + count);
      attribute.addUpdateRange(start, count);
      attribute.needsUpdate = true;
      // 粗い形へ戻す時の控えからも消す
      for (const cell of this.cells) {
        for (const h of cell.holes) {
          if (h.attribute !== attribute || start < h.start || start >= h.start + h.kept.length) continue;
          const at = start - h.start;
          this.broken.push({ array: h.kept, start: at, kept: h.kept.slice(at, at + count), attribute: null });
          h.kept.fill(0, at, at + count);
        }
      }
    }
  }

  /** 焼き上げた直後の姿へ戻し、次の試合の塗りに替える。壊した順の逆に戻す */
  renew(materials: PropMaterials): void {
    for (const owner of this.cracked) this.crack(owner, 0);
    this.cracked.clear();
    for (const { array, start, kept, attribute } of this.broken.reverse()) {
      array.set(kept, start);
      if (!attribute) continue;
      attribute.addUpdateRange(start, kept.length);
      attribute.needsUpdate = true;
    }
    this.broken.length = 0;
    for (const cell of this.cells) {
      cell.level = 1;
      for (const s of cell.sheets) s.mesh.visible = false;
      for (const h of cell.holes) {
        (h.attribute.array as Uint16Array).set(h.kept as Uint16Array, h.start);
        h.attribute.addUpdateRange(h.start, h.kept.length);
        h.attribute.needsUpdate = true;
      }
    }
    for (const { mesh, leaf } of this.sheets) {
      mesh.material = leaf ? materials.leaf : materials.solid;
      if (leaf) mesh.customDepthMaterial = materials.leafDepth;
    }
  }

  get triangles(): { near: number; far: number } {
    const fine = new Set(this.cells.flatMap((c) => c.sheets));
    let near = 0;
    let far = 0;
    for (const s of this.sheets) {
      if (fine.has(s)) near += s.triangles;
      else far += s.triangles;
    }
    return { near, far };
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const s of this.sheets) s.mesh.geometry.dispose();
  }
}
