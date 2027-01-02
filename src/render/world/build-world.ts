import * as THREE from 'three';
import type { GraphicsQuality } from '../../core/settings';
import type { BoxSpec, StageDef, StageLayout } from '../../game/stage';
import { CellGrid, ContactShade, dressArchitecture, dressBreakables, OpenCells } from './architecture';
import { SolidField } from './architecture-boxes';
import { makeKit } from './architecture-kit';
import { dressGroves } from './architecture-groves';
import { dressMasts } from './architecture-masts';
import { MeshSink } from './architecture-mesh';
import { dressSpans } from './architecture-spans';
import type { StageArt, WorldMaterials } from './contract';
import type { Road } from './ground-map';
import { dressGround } from './groundworks';
import { dressLandmarks } from './landmarks';
import type { Pool } from './pools';
import { dressSkyline } from './skyline';
import { WireSink } from './wires';
import { WORLD_LIGHT } from './world-light';

export interface WorldOptions {
  readonly stage: Pick<StageDef, 'id' | 'size' | 'seed' | 'palette'>;
  readonly layout: Pick<StageLayout, 'boxes' | 'districtPlacements' | 'landmarkPlacements'> & Partial<Pick<StageLayout, 'housePlacements'>>;
  readonly tier: GraphicsQuality;
  readonly art: StageArt;
  readonly materials: WorldMaterials;
  /** 小物の担当が描く箱 */
  readonly skip?: ReadonlySet<BoxSpec>;
  /** 地面の絵に描いた道。縁石を沿わせる */
  readonly roads?: readonly Road[];
  /** 地面の絵に描いた水。田の畦を沿わせる */
  readonly pools?: readonly Pool[];
}

/** 壊せる箱。全部で1つの頂点の並びにまとめ、壊れた箱の分だけを書き換える */
export class BreakableMesh {
  constructor(
    private readonly geometry: THREE.BufferGeometry | null,
    private readonly ranges: ReadonlyMap<BoxSpec, readonly [number, number]>,
  ) {}

  /** ひびが入った色にする */
  crack(spec: BoxSpec): void {
    this.edit(spec, 'color', (data, i) => {
      data[i] = data[i]! * 0.42;
      data[i + 1] = data[i + 1]! * 0.38;
      data[i + 2] = data[i + 2]! * 0.34;
    });
  }

  /** 1点に潰して消す */
  remove(spec: BoxSpec): void {
    this.edit(spec, 'position', (data, i) => {
      data[i] = 0;
      data[i + 1] = -50;
      data[i + 2] = 0;
    });
  }

  private edit(spec: BoxSpec, name: 'position' | 'color', change: (data: THREE.TypedArray, i: number) => void): void {
    const range = this.ranges.get(spec);
    const attribute = this.geometry?.getAttribute(name);
    if (!range || !attribute) return;
    const buffer = attribute instanceof THREE.InterleavedBufferAttribute ? attribute.data : (attribute as THREE.BufferAttribute);
    const stride = attribute instanceof THREE.InterleavedBufferAttribute ? attribute.data.stride : attribute.itemSize;
    for (let i = range[0]; i < range[1]; i += 1) change(buffer.array as THREE.TypedArray, i * stride);
    buffer.addUpdateRange(range[0] * stride, (range[1] - range[0]) * stride);
    buffer.needsUpdate = true;
  }
}

interface DetailCell {
  readonly mesh: THREE.Mesh;
  readonly box: THREE.Box3;
}

/** 落とした角が1画素を切って平らになる太さ(m)。MeshSink が遠くで省く角のうち一番太い物 */
const SOFT_EDGE = 0.036;

/** 組み立て済みのステージ。試合ごとに作り、終わりに dispose する */
export class World {
  readonly root = new THREE.Group();
  readonly stats = { buildMs: 0, triangles: 0, baseTriangles: 0, detailTriangles: 0, meshes: 0 };
  /** 提灯、看板、天井灯の形。周りを照らす場所を求めるのに使う */
  glow: THREE.BufferGeometry | null = null;
  private readonly details: DetailCell[] = [];
  private readonly edged: DetailCell[] = [];
  private pixel = 0;
  private detailScale = 1;
  private readonly owned: THREE.Material[] = [];
  private readonly last = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly reach: number, public breakables: BreakableMesh) {
    this.root.name = 'world:stage';
  }

  own(material: THREE.Material): void {
    this.owned.push(material);
  }

  add(mesh: THREE.Mesh, shadow: boolean): void {
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.root.add(mesh);
    this.stats.meshes += 1;
    const { geometry } = mesh;
    const count = geometry.index?.count ?? 0;
    this.stats.triangles += count / 3;
    const core = geometry.userData.core as number | undefined;
    if (core === undefined || core === count || !geometry.boundingBox) return;
    this.edged.push({ mesh, box: geometry.boundingBox });
    if (!shadow) return;
    // 影の地図の1画素は角の落としより大きい
    let shown = 0;
    mesh.onBeforeShadow = () => { shown = geometry.drawRange.count; geometry.setDrawRange(0, core); };
    mesh.onAfterShadow = () => geometry.setDrawRange(0, shown);
  }

  addDetail(mesh: THREE.Mesh): void {
    this.add(mesh, false);
    this.details.push({ mesh, box: mesh.geometry.boundingBox! });
  }

  /** 解像度の自動調整に合わせて、細部を描く距離を縮める */
  setDetailScale(scale: number): void {
    this.detailScale = scale;
    this.last.set(Infinity, 0, 0);
  }

  /** 近い区画だけ細部を描く。視点がほとんど動いていなければ何もしない。pixel は 1m 先の1画素の幅(m) */
  update(eye: THREE.Vector3, pixel: number = WORLD_LIGHT.uPixel.value): void {
    WORLD_LIGHT.uPixel.value = pixel;
    if (this.last.distanceToSquared(eye) < 1 && Math.abs(pixel - this.pixel) < this.pixel * 0.02) return;
    this.last.copy(eye);
    this.pixel = pixel;
    // 視点が1m動くまで見直さないので、その分だけ遠くまで描いておく
    const sharp = SOFT_EDGE / (0.88 * pixel) + 1.5;
    for (const { mesh, box } of this.edged) {
      const { geometry } = mesh;
      geometry.setDrawRange(0, box.distanceToPoint(eye) < sharp ? geometry.index!.count : geometry.userData.core as number);
    }
    const near = this.reach * this.detailScale;
    for (const { mesh, box } of this.details) {
      // 境目で出たり消えたりしないよう、消す距離は少し遠くする
      mesh.visible = box.distanceToPoint(eye) < (mesh.visible ? near + 5 : near);
    }
  }

  dispose(): void {
    this.root.traverse((node) => {
      if (node instanceof THREE.Mesh) node.geometry.dispose();
    });
    this.root.removeFromParent();
    for (const material of this.owned) material.dispose();
    this.owned.length = 0;
    this.details.length = 0;
  }
}

export function contactMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
}

// 接地の陰。uv.x が濃さ
function contactMesh(shade: ContactShade): THREE.Mesh | null {
  const { sink } = shade;
  if (sink.indices === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(sink.pos.slice(0, sink.verts * 3), 3));
  const rgba = new Uint8Array(sink.verts * 4);
  for (let i = 0; i < sink.verts; i += 1) rgba[i * 4 + 3] = sink.uv[i * 2]! * 150;
  geometry.setAttribute('color', new THREE.BufferAttribute(rgba, 4, true));
  geometry.setIndex(new THREE.BufferAttribute(sink.idx.slice(0, sink.indices), 1));
  geometry.computeBoundingSphere();
  const mesh = new THREE.Mesh(geometry, contactMaterial());
  mesh.name = 'world:contact';
  mesh.renderOrder = -1;
  return mesh;
}

/**
 * 頂点は1つのまま、描く三角形だけを4方向に分ける。
 * ステージ全体に散らばる窓や灯りを、見えない側まで毎コマ変換しないため。
 */
function quarters(geometry: THREE.BufferGeometry): THREE.BufferGeometry[] {
  const pos = geometry.getAttribute('position').array;
  const index = geometry.index!.array;
  const side = (i: number): number => (pos[index[i]! * 3]! > 0 ? 1 : 0) + (pos[index[i]! * 3 + 2]! > 0 ? 2 : 0);
  const count = [0, 0, 0, 0];
  for (let i = 0; i < index.length; i += 3) count[side(i)]! += 3;
  const out = count.map((n) => (index instanceof Uint16Array ? new Uint16Array(n) : new Uint32Array(n)));
  const at = [0, 0, 0, 0];
  const box = out.map(() => new THREE.Box3());
  const p = new THREE.Vector3();
  for (let i = 0; i < index.length; i += 3) {
    const q = side(i);
    for (let k = 0; k < 3; k += 1) {
      const v = index[i + k]!;
      out[q]![at[q]!] = v;
      at[q]! += 1;
      box[q]!.expandByPoint(p.set(pos[v * 3]!, pos[v * 3 + 1]!, pos[v * 3 + 2]!));
    }
  }
  return out.flatMap((idx, q) => {
    if (idx.length === 0) return [];
    const part = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
    part.setIndex(new THREE.BufferAttribute(idx, 1));
    part.boundingBox = box[q]!;
    part.boundingSphere = box[q]!.getBoundingSphere(new THREE.Sphere());
    return [part];
  });
}

/** 灯る物。目に正対する所ほど明るくして、提灯や玉に丸みを出す。1色で塗ると切り抜いた紙に見える */
export function glowMaterial(): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  material.name = 'world:glow';
  material.customProgramCacheKey = () => 'world-glow';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
      float wFacing = abs(dot(normalize(normalMatrix * normal), normalize(mvPosition.xyz)));
      vColor.rgb *= mix(vec3(0.42, 0.34, 0.28), vec3(1.06), smoothstep(0.0, 0.95, wFacing));`);
  };
  return material;
}

// 場外の海。波は高さでなく法線だけで見せる
function waterMesh(y: number, fog: string): THREE.Mesh {
  const geometry = new THREE.PlaneGeometry(1500, 1500).rotateX(-Math.PI / 2);
  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(fog).lerp(new THREE.Color('#16323c'), 0.82), roughness: 0.2, metalness: 0, envMapIntensity: 0.55,
  });
  material.customProgramCacheKey = () => 'world-water';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSea;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSea = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSea;')
      .replace('#include <normal_fragment_maps>', /* glsl */ `#include <normal_fragment_maps>
      {
        vec2 q = vSea;
        vec2 g = vec2(0.0);
        g += vec2(0.8, 0.6) * cos(dot(q, vec2(0.8, 0.6)) * 0.55 + sin(q.y * 0.11) * 2.0) * 0.035;
        g += vec2(-0.5, 0.86) * cos(dot(q, vec2(-0.5, 0.86)) * 1.1 + sin(q.x * 0.17) * 2.0) * 0.03;
        g += vec2(0.2, -0.98) * cos(dot(q, vec2(0.2, -0.98)) * 2.3 + sin(q.x * 0.31) * 1.5) * 0.02;
        g *= 1.0 - smoothstep(60.0, 320.0, vViewPosition.z) * 0.75;
        normal = normalize(normal + (viewMatrix * vec4(-g.x, 0.0, -g.y, 0.0)).xyz);
      }`);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'world:water';
  mesh.position.y = y;
  return mesh;
}

/**
 * ステージの骨組みを、当たり判定の箱から直接組み立てる。見た目と弾の当たる所がずれないことが要。
 * 小物、空、地面の質感は別の担当が同じ材質で足す。
 */
export function buildWorld(options: WorldOptions): World {
  const started = performance.now();
  const { stage, layout, tier, art, materials } = options;
  const field = new SolidField(layout.boxes, [...layout.districtPlacements, ...(layout.housePlacements ?? [])], layout.landmarkPlacements, stage.seed);
  const kit = makeKit(art, art.ground.surface === 'snow' || art.groundAlt.surface === 'snow');
  const grid = new CellGrid();
  const contact = new ContactShade();
  dressArchitecture(field, kit, grid, contact, { skip: options.skip ?? new Set(), seed: stage.seed });
  const wires = new WireSink();
  dressSpans(field, kit, grid, stage.seed, stage.size / 2, wires);
  const open = new OpenCells(grid);
  dressMasts(field, kit, open, stage, wires);
  dressGroves(field, kit, open, stage);
  if (tier !== 'low') dressGround(layout.boxes, options.roads ?? [], options.pools ?? [], kit, open, stage);

  const fragile = field.solids.filter((s) => s.spec.breakable && !options.skip?.has(s.spec));
  const dressed = dressBreakables(fragile, kit, stage.seed);
  const fragileGeometry = dressed.sink.geometry();
  const world = new World(tier === 'high' ? 56 : 42, new BreakableMesh(fragileGeometry, dressed.ranges));
  // 頂点は4つで共有しているので、壊した時の書き換えは1回で済む
  for (const [i, part] of (fragileGeometry ? quarters(fragileGeometry) : []).entries()) {
    const mesh = new THREE.Mesh(part, materials.opaque);
    mesh.name = `world:breakables:${i}`;
    world.add(mesh, true);
  }

  const glass = new MeshSink();
  const glow = new MeshSink();
  // 葉は4方向にまとめる。つたと場外の木で分け、見えない側を描かない
  const leaves = Array.from({ length: 8 }, () => new MeshSink());
  const leafOf = (x: number, z: number, far: boolean): MeshSink => leaves[(far ? 4 : 0) + (x > 0 ? 1 : 0) + (z > 0 ? 2 : 0)]!;
  for (const { cell, cx, cz } of grid.cells.values()) {
    const base = cell.base.geometry();
    if (base) {
      const mesh = new THREE.Mesh(base, materials.opaque);
      mesh.name = `world:base:${cx}:${cz}`;
      world.add(mesh, true);
      world.stats.baseTriangles += cell.base.triangles;
    }
    if (tier !== 'low') {
      const detail = cell.detail.geometry();
      if (detail) {
        const mesh = new THREE.Mesh(detail, materials.opaque);
        mesh.name = `world:detail:${cx}:${cz}`;
        world.addDetail(mesh);
        world.stats.detailTriangles += cell.detail.triangles;
      }
    }
    glass.append(cell.glass);
    glow.append(cell.glow);
    leafOf(cx, cz, false).append(cell.leaf);
  }

  for (const [name, sink, material] of [['open', open.solid, materials.opaque], ['leaf:open', open.leaf, materials.cutout]] as const) {
    const geometry = sink.geometry();
    if (!geometry) continue;
    if (sink === open.leaf) for (const extra of ['surf', 'thin']) geometry.deleteAttribute(extra);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `world:${name}`;
    world.add(mesh, false);
    world.stats.baseTriangles += sink.triangles;
  }

  const outside = dressLandmarks({ stage, kit, art, field });
  const skyline = dressSkyline({ stage, kit, art, tier, landmarks: outside.sites });
  for (const [i, sink] of [...outside.sinks, ...skyline.sinks].entries()) {
    sink.glass.dropUnseen(stage.size / 2 + 12, 90);
    glass.append(sink.glass);
    glow.append(sink.glow);
    if (sink.leaf.verts > 0) leafOf(sink.leaf.pos[0]!, sink.leaf.pos[2]!, true).append(sink.leaf);
    if (tier !== 'low') sink.base.append(sink.detail);
    sink.base.dropUnseen(stage.size / 2 + 12, 90);
    const geometry = sink.base.geometry();
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, materials.opaque);
    mesh.name = `world:far:${i}`;
    world.add(mesh, false);
  }

  leaves.forEach((sink, i) => {
    const geometry = sink.geometry();
    if (!geometry) return;
    for (const name of ['surf', 'thin']) geometry.deleteAttribute(name);
    const mesh = new THREE.Mesh(geometry, materials.cutout);
    mesh.name = `world:leaf:${i}`;
    world.add(mesh, false);
  });

  if (skyline.water !== null) {
    const water = waterMesh(skyline.water, stage.palette.fog);
    world.add(water, false);
    water.receiveShadow = false;
    world.own(water.material as THREE.Material);
  }

  const windows = glass.geometry();
  if (windows) {
    for (const name of ['surf', 'color', 'uv', 'thin']) windows.deleteAttribute(name);
    for (const [i, part] of quarters(windows).entries()) {
      const mesh = new THREE.Mesh(part, materials.window);
      mesh.name = `world:windows:${i}`;
      world.add(mesh, false);
    }
  }
  const lights = glow.geometry();
  if (lights) {
    for (const name of ['surf', 'uv', 'thin']) lights.deleteAttribute(name);
    const material = glowMaterial();
    world.own(material);
    world.glow = lights;
    for (const [i, part] of quarters(lights).entries()) {
      const mesh = new THREE.Mesh(part, material);
      mesh.name = `world:glow:${i}`;
      world.add(mesh, false);
      mesh.receiveShadow = false;
    }
  }
  const lines = tier === 'low' ? null : wires.mesh();
  if (lines) {
    world.add(lines, false);
    lines.receiveShadow = false;
    world.own(lines.material as THREE.Material);
  }
  const shade = contactMesh(contact);
  if (shade) {
    world.add(shade, false);
    shade.receiveShadow = false;
    world.own(shade.material as THREE.Material);
  }
  world.root.userData.landmarks = outside.sites.map((site) => [site.x, site.y + site.height * 0.5, site.z]);
  world.root.userData.districts = layout.districtPlacements.map((d) => [d.cx, d.cz, d.width, d.depth]);
  world.stats.buildMs = performance.now() - started;
  return world;
}
