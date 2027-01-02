import * as THREE from 'three';
import { mulberry32, type Rand } from '../../core/rng';
import type { BoxSpec, PropKind, PropPlacement, StageDef } from '../../game/stage';
import { color, pick } from './props-kinds';
import type { PropTheme } from './props-themes';
import { OpenGround } from './props-space';
import { stageArtFor } from './stage-art';
import { useFastLight, WORLD_LIGHT, WORLD_LIGHT_GLSL } from './world-light';

/** 絵の中の場所(px)。pack_decals.py と対。左上が原点 */
const RECTS = {
  crackA: [0, 0, 512, 512], crackB: [512, 0, 512, 512], crackLong: [1024, 0, 512, 256], tyres: [1024, 256, 512, 256], oil: [1536, 0, 512, 512],
  stain: [0, 512, 512, 512], scorch: [512, 512, 512, 512], leavesA: [1024, 512, 512, 512], leavesB: [1536, 512, 512, 512],
  drain: [0, 1024, 256, 256], manhole: [256, 1024, 256, 256], hatch: [0, 1280, 256, 256], patch: [256, 1280, 256, 256],
  arrow: [512, 1024, 256, 256], number: [768, 1024, 256, 256], stop: [512, 1280, 256, 256], entry: [768, 1280, 256, 256],
  stripes: [1024, 1024, 256, 256], lineWhite: [1280, 1024, 64, 256], lineYellow: [1344, 1024, 64, 256], crossing: [1408, 1024, 128, 256], helipad: [1024, 1280, 256, 256],
  drift: [1536, 1024, 512, 512],
  graffitiA: [0, 1536, 512, 256], graffitiB: [0, 1792, 512, 256], stencilA: [512, 1536, 512, 256], stencilB: [512, 1792, 512, 256],
  bullets: [1536, 1536, 256, 256], moss: [1536, 1792, 256, 256], runs: [1792, 1792, 256, 256], litter: [1920, 1664, 128, 128],
  shadeSide: [1792, 1536, 128, 128], shadeCore: [1824, 1536, 64, 8], shadeCorner: [1920, 1536, 128, 128], shadeDot: [1792, 1664, 128, 128],
} as const satisfies Record<string, readonly [number, number, number, number]>;
type Tile = keyof typeof RECTS;

const SHEET = 2048;
const POSTERS = 12;

function rectOf(tile: Tile | number): readonly [number, number, number, number] {
  return typeof tile === 'number' ? [1024 + (tile % 4) * 128, 1536 + Math.floor(tile / 4) * 170, 128, 170] : RECTS[tile];
}

export interface DecalOptions {
  readonly stage: Pick<StageDef, 'id' | 'size' | 'seed'>;
  readonly boxes: readonly BoxSpec[];
  readonly propPlacements: readonly PropPlacement[];
  readonly theme: PropTheme;
  readonly ground: OpenGround;
  readonly roads: readonly StageRoad[];
  hardness(x: number, z: number): number;
  /** 物が寄せてある所。下を汚す */
  readonly spots: readonly { readonly x: number; readonly z: number }[];
  /** 床に置いた小さな物。影の地図のずれで浮いて見えるので、足元に陰を敷く */
  readonly feet: readonly { readonly x: number; readonly y: number; readonly z: number; readonly w: number; readonly d: number; readonly yaw: number }[];
  /** 接地の陰を敷く箱。建物の側が描く箱は向こうが敷く */
  owns(box: BoxSpec): boolean;
  ownerOf(box: BoxSpec): number | undefined;
}

/** 道1本。ground-map.ts の Road と同じ形 */
export interface StageRoad {
  readonly axis: 'x' | 'z';
  readonly center: number;
  readonly half: number;
}

interface Look {
  readonly tint?: THREE.Color;
  readonly alpha?: number;
  readonly rough?: number;
}

type Corner = readonly [number, number, number];

/** 四角を1つのメッシュへ積む。描く順は積んだ順になる */
class Quads {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly uv: number[] = [];
  private readonly look: number[] = [];
  private readonly index: number[] = [];
  readonly owned = new Map<number, [number, number][]>();
  count = 0;

  add(
    corners: readonly Corner[], n: Corner, tile: Tile | number, look: Look = {},
    owner?: number, flip = false,
  ): void {
    const [x, y, w, h] = rectOf(tile);
    // 隣の絵が滲まないよう、縁を1画素あける
    const u0 = (x + 1) / SHEET;
    const u1 = (x + w - 1) / SHEET;
    const v0 = (y + 1) / SHEET;
    const v1 = (y + h - 1) / SHEET;
    const uv = [flip ? u1 : u0, v1, flip ? u0 : u1, v1, flip ? u0 : u1, v0, flip ? u1 : u0, v0];
    const base = this.position.length / 3;
    const t = look.tint;
    corners.forEach((c, i) => {
      this.position.push(...c);
      this.normal.push(n[0] * 127, n[1] * 127, n[2] * 127, (look.rough ?? 0.85) * 127);
      this.uv.push(uv[i * 2]! * 65535, uv[i * 2 + 1]! * 65535);
      this.look.push((t?.r ?? 1) * 255, (t?.g ?? 1) * 255, (t?.b ?? 1) * 255, (look.alpha ?? 1) * 255);
    });
    if (owner !== undefined) {
      const list = this.owned.get(owner);
      const range: [number, number] = [this.index.length, 6];
      if (list) list.push(range);
      else this.owned.set(owner, [range]);
    }
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
    this.count += 1;
  }

  /** 地面に寝かせる。yaw は絵の上が向く方角 */
  floor(tile: Tile | number, x: number, y: number, z: number, w: number, d: number, yaw: number, look?: Look, owner?: number): void {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const at = (px: number, pz: number): [number, number, number] => [x + px * c + pz * s, y, z - px * s + pz * c];
    this.add([at(-w / 2, d / 2), at(w / 2, d / 2), at(w / 2, -d / 2), at(-w / 2, -d / 2)], [0, 1, 0], tile, look, owner);
  }

  /** 壁に貼る。n は壁の外向き */
  wall(tile: Tile | number, x: number, y: number, z: number, nx: number, nz: number, w: number, h: number, tilt: number, look?: Look, owner?: number): void {
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    const at = (a: number, b: number): [number, number, number] => {
      const along = a * c - b * s;
      return [x + nz * along, y + a * s + b * c, z - nx * along];
    };
    this.add([at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)], [nx, 0, nz], tile, look, owner);
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(Int8Array.from(this.normal), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(Uint16Array.from(this.uv), 2, true));
    g.setAttribute('aLook', new THREE.BufferAttribute(Uint8Array.from(this.look), 4, true));
    g.setIndex(this.index);
    g.computeBoundingSphere();
    return g;
  }
}

export function decalMaterial(texture: THREE.Texture, wet: number): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, metalness: 0, transparent: true, depthWrite: false,
    // 傾きで効く方のずらしは、低い物の上まで透けて出るので使わない
    polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4,
  });
  material.name = 'world:decals';
  material.customProgramCacheKey = () => 'world-decals';
  const own = { uDecals: { value: texture }, uDecalWet: { value: wet } };
  material.defines = { ...material.defines, USE_UV: '' };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, WORLD_LIGHT, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aLook;\nattribute vec4 normalLook; // 粗さは、使っていない法線の4つ目に入れてある\nvarying vec4 vLook;\nvarying vec4 vDecalAt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLook = aLook;\nvDecalAt = vec4(position, normalLook.w);');
    shader.fragmentShader = useFastLight(shader.fragmentShader)
      .replace('#include <common>', `#include <common>\nuniform sampler2D uDecals;\nuniform float uDecalWet;\nvarying vec4 vLook;\nvarying vec4 vDecalAt;\n${WORLD_LIGHT_GLSL}`)
      .replace('#include <color_fragment>', `
        vec4 decal = texture2D(uDecals, vUv);
        diffuseColor = vec4(decal.rgb * vLook.rgb, decal.a * vLook.a);
        if (diffuseColor.a < 0.03) discard;
        bool dDark = max(diffuseColor.r, max(diffuseColor.g, diffuseColor.b)) < 0.085;`)
      // 陰や染みのような暗い跡は何層も重なる。太陽と影の地図を読んでも見た目が変わらないので、空の光だけで塗る
      .replace('#include <lights_fragment_begin>', 'if (!dDark) {\n#include <lights_fragment_begin>')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // 濡れた跡に映る太陽は一点に集まり、ブルームで白く飛ぶ
        reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.5));
      } else {
        vec3 dN = (vec4(normal, 0.0) * viewMatrix).xyz;
        vec4 dMap = texture2D(uStageMap, (vDecalAt.xz + dN.xz * 0.9) * uStageXf.x + uStageXf.y);
        reflectedLight.indirectDiffuse = diffuseColor.rgb * wAmbient(dN, dMap, vDecalAt.y) * 1.8;
      }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vDecalAt.w * (1.0 - 0.45 * uDecalWet);')
      .replace('#include <lights_fragment_maps>', `{
        vec3 dN = (vec4(normal, 0.0) * viewMatrix).xyz;
        vec4 dMap = texture2D(uStageMap, (vDecalAt.xz + dN.xz * 0.9) * uStageXf.x + uStageXf.y);
        #if defined( RE_IndirectDiffuse )
          irradiance = vec3(0.0);
          iblIrradiance = wAmbient(dN, dMap, vDecalAt.y) * PI;
        #endif
        #if defined( RE_IndirectSpecular )
          radiance = wReflect(reflect(normalize(vDecalAt.xyz - cameraPosition), dN), vDecalAt.y, dMap);
        #endif
      }`);
  };
  return material;
}

const ACROSS: ReadonlySet<PropKind> = new Set(['truck', 'derelictcar', 'forklift', 'barricadecar', 'tankhull']);
const ROUND: ReadonlySet<PropKind> = new Set([
  'conifer', 'broadleaf', 'deadtree', 'sakura', 'bamboo', 'streetlight', 'signboard', 'utilitypole', 'antenna', 'smokestack', 'well', 'stonelantern', 'rock', 'rubble',
]);
const TREES: ReadonlySet<PropKind> = new Set(['conifer', 'broadleaf', 'sakura', 'bamboo']);

export class Decals {
  readonly mesh: THREE.Mesh;
  private readonly owned: ReadonlyMap<number, readonly [number, number][]>;
  readonly count: number;

  constructor(quads: Quads, texture: THREE.Texture, wet: number) {
    const geometry = quads.geometry();
    // three の normal は3つ組でなければならないので、4つ組のまま別の名前でも渡す
    geometry.setAttribute('normalLook', geometry.getAttribute('normal'));
    this.mesh = new THREE.Mesh(geometry, decalMaterial(texture, wet));
    this.mesh.name = 'world:decals';
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = -1;
    this.owned = quads.owned;
    this.count = quads.count;
  }

  /** 壊れた箱の足元の陰を消す */
  remove(owner: number): void {
    const index = this.mesh.geometry.index!;
    for (const [start, count] of this.owned.get(owner) ?? []) {
      (index.array as Uint16Array).fill(0, start, start + count);
      index.addUpdateRange(start, count);
      index.needsUpdate = true;
    }
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** 路面と壁の跡を、全部で1つのメッシュに並べる */
export function buildDecals(options: DecalOptions, texture: THREE.Texture, wet: number): Decals {
  const q = new Quads();
  const rand = mulberry32(options.stage.seed ^ 0x2f6b1d);
  onGround(q, options, rand);
  onWalls(q, options, rand);
  underProps(q, options);
  return new Decals(q, texture, wet);
}

/** 舗装の上でだけ意味のある跡 */
const PAVED_ONLY: ReadonlySet<Tile> = new Set([
  'crackA', 'crackB', 'crackLong', 'patch', 'drain', 'manhole', 'hatch', 'arrow', 'number', 'stop', 'entry', 'stripes', 'lineWhite', 'lineYellow', 'crossing', 'helipad',
]);
/** 車の通る地面にだけ描く線と文字。建物の床や台の上には続かない */
const STREET_ONLY: ReadonlySet<Tile> = new Set(['patch', 'arrow', 'stop', 'lineWhite', 'lineYellow', 'crossing', 'helipad', 'tyres']);
const QUARTER = Math.PI / 2;
const LIFT = 0.008;

function onGround(q: Quads, o: DecalOptions, rand: Rand): void {
  const { theme, ground, stage, roads, spots } = o;
  const d = theme.decals;
  const half = stage.size / 2 - 3;
  const scale = (stage.size / 300) ** 2 * 1.9;
  let layer = 0;
  /** 段差をまたがない所だけに敷く */
  const lay = (tile: Tile, x: number, z: number, w: number, h: number, yaw: number, look?: Look): boolean => {
    const reach = Math.max(w, h) * 0.42;
    if (PAVED_ONLY.has(tile) && (o.hardness(x, z) < 0.7 || o.hardness(x + reach, z) < 0.5 || o.hardness(x, z + reach) < 0.5)) return false;
    const y = ground.floor(x, z);
    if (STREET_ONLY.has(tile) && (y > 0 || ground.roofed(x, z))) return false;
    for (const [dx, dz] of [[reach, 0], [-reach, 0], [0, reach], [0, -reach]] as const) {
      if (ground.floor(x + dx, z + dz) !== y) return false;
    }
    layer = (layer + 1) % 5;
    q.floor(tile, x, y + LIFT + layer * 0.0012, z, w, h, yaw, look);
    return true;
  };
  const many = (n: number, one: () => boolean): void => {
    const want = Math.round(n * scale);
    for (let tries = 0, done = 0; tries < want * 4 && done < want; tries += 1) if (one()) done += 1;
  };
  const any = (): number => (rand() * 2 - 1) * half;
  const walls = o.boxes.filter((b) => !b.ghost && !b.decor && !b.legacyHorizon && b.h > 0.8 && b.y - b.h / 2 < 0.4 && Math.max(b.w, b.d) > 1.6);
  /** 壁ぎわの点と、壁の外向き */
  const beside = (out: number): [number, number, number, number] => {
    const b = walls[Math.floor(rand() * walls.length)]!;
    const face = Math.floor(rand() * 4);
    const nx = [1, -1, 0, 0][face]!;
    const nz = [0, 0, 1, -1][face]!;
    return [
      b.x + nx * (b.w / 2 + out) + (nx === 0 ? (rand() - 0.5) * b.w * 0.9 : 0),
      b.z + nz * (b.d / 2 + out) + (nz === 0 ? (rand() - 0.5) * b.d * 0.9 : 0), nx, nz,
    ];
  };
  const inside = (x: number, z: number): boolean => Math.abs(x) < half && Math.abs(z) < half;

  // 継ぎ当ての絵はほぼ黒い。アスファルト以外に敷くと、黒い四角が浮いて見える
  const art = stageArtFor(stage);
  const tarred = (x: number, z: number): boolean =>
    (roads.some((r) => Math.abs((r.axis === 'x' ? z : x) - r.center) < r.half - 0.8) ? art.road : art.ground).surface === 'asphalt';
  many(d.marking > 0 ? 38 * d.crack : 0, () => {
    const [x, z] = [any(), any()];
    return tarred(x, z) && lay('patch', x, z, 1.4 + rand() * 2.8, 1.2 + rand() * 1.9, Math.floor(rand() * 4) * QUARTER, { alpha: 0.5 });
  });
  many(110, () => lay('stain', any(), any(), 2.5 + rand() * 6, 2.5 + rand() * 5, rand() * 6.28));
  many(110 * d.crack, () => lay(pick(rand, ['crackA', 'crackB'] as const), any(), any(), 2.2 + rand() * 3, 2.2 + rand() * 3, rand() * 6.28, { alpha: 0.85 }));
  many(58 * d.crack, () => lay('crackLong', any(), any(), 4 + rand() * 4, 2 + rand() * 1.5, rand() * 6.28, { alpha: 0.85 }));

  for (const { x, z } of spots) {
    lay('stain', x, z, 2.4 + rand() * 2, 2.2 + rand() * 2, rand() * 6.28);
    if (rand() < 0.5 * d.litter) lay('litter', x + rand() - 0.5, z + rand() - 0.5, 0.8, 0.8, rand() * 6.28);
    if (rand() < 0.3 * d.oil) lay('oil', x + rand() - 0.5, z + rand() - 0.5, 1 + rand(), 1 + rand(), rand() * 6.28, { rough: 0.3, alpha: 0.85 });
  }
  if (d.marking > 0) markings(o, rand, lay, many);
  for (const road of roads) {
    if (d.oil < 0.6) break;
    const n = Math.round((stage.size / 26) * Math.min(1.4, d.oil + d.marking * 0.5));
    for (let i = 0; i < n; i += 1) {
      const t = any();
      const side = (rand() < 0.5 ? -1 : 1) * road.half * 0.45 + (rand() - 0.5);
      const [x, z] = road.axis === 'x' ? [t, road.center + side] : [road.center + side, t];
      lay('tyres', x, z, 5 + rand() * 4, 2.3, (road.axis === 'x' ? 0 : QUARTER) + (rand() - 0.5) * 0.16, { alpha: 0.55 + rand() * 0.3 });
    }
  }
  // 道を外れて曲がった車の跡
  many(26 * d.oil, () => lay('tyres', any(), any(), 4 + rand() * 4, 2.3, rand() * 6.28, { alpha: 0.35 + rand() * 0.3 }));
  many(30 * d.oil, () => lay('oil', any(), any(), 1.1 + rand() * 2.2, 1.1 + rand() * 2, rand() * 6.28, { rough: 0.3, alpha: 0.85 }));
  for (const p of o.propPlacements) {
    if (ACROSS.has(p.kind) && rand() < Math.min(1, d.oil)) {
      lay('oil', p.cx + (rand() - 0.5) * 2, p.cz + (rand() - 0.5) * 2, 1.8 + rand() * 1.6, 1.8 + rand() * 1.4, rand() * 6.28, { rough: 0.28 });
    }
    if (TREES.has(p.kind) && d.leaves > 0) {
      const warm = theme.broadleaf.some((m) => m.startsWith('maple')) && p.kind === 'broadleaf';
      for (let i = 0; i < 4; i += 1) {
        const size = 1.5 + rand() * 1.4;
        lay(warm ? 'leavesB' : 'leavesA', p.cx + (rand() - 0.5) * 3, p.cz + (rand() - 0.5) * 3, size, size, rand() * 6.28);
      }
    }
  }
  many(12 * d.scorch, () => {
    const size = 2 + rand() * 3;
    return lay('scorch', any(), any(), size, size, rand() * 6.28, { alpha: 0.85 });
  });
  many(26 * d.drain, () => {
    const [x, z, nx, nz] = beside(0.5 + rand() * 0.5);
    return inside(x, z) && ground.free(x, z, 0.25) && lay('drain', x, z, 0.9, 0.56, nz === 0 ? QUARTER : nx, { rough: 0.5 });
  });
  many(16 * d.drain, () => {
    const x = any();
    const z = any();
    return ground.free(x, z, 0.5) && lay(rand() < 0.7 ? 'manhole' : 'hatch', x, z, 0.74, 0.74, Math.floor(rand() * 4) * QUARTER, { rough: 0.45 });
  });
  if (theme.weather.topAmount > 0.2 && d.drift < 1) {
    const moss = new THREE.Color(theme.weather.top);
    const green = moss.g > moss.r * 0.95;
    if (green) {
      many(70, () => {
        const [x, z] = beside(0.1 + rand() * 0.5);
        const size = 0.8 + rand() * 1.8;
        return inside(x, z) && lay('moss', x, z, size, size, rand() * 6.28, { alpha: 0.8 });
      });
    }
  }
  const drift = color(theme.weather.top).clone().multiplyScalar(0.8);
  many(90 * d.drift, () => {
    const [x, z] = rand() < 0.75 ? beside(0.2 + rand() * 0.9) : [any(), any()];
    const size = 1.8 + rand() * 3.6;
    return inside(x, z) && lay('drift', x, z, size * 1.3, size, rand() * 6.28, { tint: drift, alpha: 0.62 });
  });
  many(170 * d.leaves, () => {
    const [x, z] = rand() < 0.7 ? beside(0.3 + rand() * 1.2) : [any(), any()];
    const size = 1 + rand() * 1.1;
    return inside(x, z) && lay(rand() < 0.25 && theme.broadleaf.some((m) => m.startsWith('maple')) ? 'leavesB' : 'leavesA', x, z, size, size, rand() * 6.28);
  });
  many(150 * d.litter, () => {
    const [x, z] = rand() < 0.7 ? beside(0.2 + rand() * rand() * 3) : [any(), any()];
    const size = 0.5 + rand() * 0.6;
    return inside(x, z) && lay('litter', x, z, size, size, rand() * 6.28);
  });
}

/** 路面の線と文字。道の上と、大きな建物の前 */
function hash(a: number, b: number): number {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function markings(
  o: DecalOptions, rand: Rand,
  lay: (tile: Tile, x: number, z: number, w: number, h: number, yaw: number, look?: Look) => boolean,
  many: (n: number, one: () => boolean) => void,
): void {
  const { ground, stage, roads, theme } = o;
  const amount = theme.decals.marking;
  const half = stage.size / 2 - 4;
  const paint: Look = { alpha: Math.min(0.9, 0.5 + amount * 0.2), rough: 0.7 };
  for (const road of roads) {
    if (road.half < 4 && amount < 1) continue;
    const along = (t: number, side: number): [number, number] => (road.axis === 'x' ? [t, road.center + side] : [road.center + side, t]);
    const turn = road.axis === 'x' ? QUARTER : 0;
    // 中央の破線と、縁の線
    for (let t = -half; t < half; t += 7) {
      const [x, z] = along(t, 0);
      if (rand() < 0.86) lay('lineWhite', x, z, 0.26, 3.2, turn, paint);
    }
    if (amount >= 1) {
      for (let t = -half; t < half; t += 4.4) {
        for (const side of [-1, 1]) {
          const [x, z] = along(t, side * (road.half - 0.35));
          if (rand() < 0.8) lay('lineYellow', x, z, 0.34, 4.4, turn, paint);
        }
      }
    }
    for (let i = 0; i < 2 + amount * 2; i += 1) {
      const t = (rand() * 2 - 1) * half * 0.9;
      const way = rand() < 0.5 ? -1 : 1;
      const [x, z] = along(t, way * road.half * 0.48);
      const yaw = road.axis === 'x' ? (way > 0 ? -QUARTER : QUARTER) : way > 0 ? 0 : Math.PI;
      lay(pick(rand, ['arrow', 'arrow', 'stop', 'number'] as const), x, z, 1.9, 3.2, yaw, paint);
    }
    for (let i = 0; i < Math.min(2, amount); i += 1) {
      const t = (rand() * 2 - 1) * half * 0.8;
      for (let side = -road.half + 1; side < road.half - 0.4; side += 1.9) {
        const [x, z] = along(t, side);
        lay('crossing', x, z, 2.6, 1.9, turn, paint);
      }
    }
  }
  // 広場の区画線。道と同じ向きに長く引き、ところどころかすれて切れる
  if (amount >= 1) {
    const step = 23 / Math.min(1.6, amount);
    for (const axis of ['x', 'z'] as const) {
      const [tile, wide] = axis === 'x' ? (['lineWhite', 0.24] as const) : (['lineYellow', 0.3] as const);
      for (let c = -half + step * 0.6; c < half; c += step) {
        if (roads.some((r) => r.axis === axis && Math.abs(r.center - c) < r.half + 1.5)) continue;
        for (let t = -half + 4; t < half - 4; t += 4.6) {
          const [x, z] = axis === 'x' ? [t, c] : [c, t];
          if (hash(Math.floor(t / 31), Math.floor(c)) < 0.3 || rand() < 0.1 || !ground.free(x, z, 1.1)) continue;
          lay(tile, x, z, wide, 4.6, axis === 'x' ? QUARTER : 0, paint);
        }
      }
    }
  }
  // 駐車枠、番号、危険の縞
  many(3.2 * amount, () => {
    const x = (rand() * 2 - 1) * half * 0.85;
    const z = (rand() * 2 - 1) * half * 0.85;
    const turned = rand() < 0.5;
    const n = 4 + Math.floor(rand() * 3);
    if (!ground.free(x, z, 2.2)) return false;
    for (let i = 0; i < n; i += 1) {
      const a = (i - n / 2) * 2.7;
      const [px, pz] = turned ? [x, z + a] : [x + a, z];
      lay('lineWhite', px, pz, 0.2, 4.8, turned ? QUARTER : 0, paint);
      if (i < n - 1 && rand() < 0.4) lay('number', turned ? px : px + 1.35, turned ? pz + 1.35 : pz, 1, 1, turned ? QUARTER : 0, paint);
    }
    return true;
  });
  many(5 * amount, () => {
    const x = (rand() * 2 - 1) * half;
    const z = (rand() * 2 - 1) * half;
    return ground.free(x, z, 1) && lay(pick(rand, ['stripes', 'entry', 'number', 'stripes'] as const), x, z, 2.2, 2.2, Math.floor(rand() * 4) * QUARTER, paint);
  });
  if (theme.military || stage.id === 'kuko') {
    many(1, () => {
      const x = (rand() * 2 - 1) * half * 0.6;
      const z = (rand() * 2 - 1) * half * 0.6;
      return ground.free(x, z, 3.4) && lay('helipad', x, z, 7.5, 7.5, Math.floor(rand() * 4) * QUARTER, paint);
    });
  }
}

function onWalls(q: Quads, o: DecalOptions, rand: Rand): void {
  const { theme, ground, stage } = o;
  const d = theme.decals;
  const scale = (stage.size / 300) ** 2;
  // 薄くて長い壁と、平らな面を持つ大きな遮蔽物
  const walls = o.boxes.filter((b) => !b.ghost && !b.decor && !b.legacyHorizon && !b.glazing && !b.prop && !b.glbDressing && !b.breakable
    && b.h >= 2.3 && b.y - b.h / 2 < 0.5 && Math.max(b.w, b.d) >= 2.6 && !o.owns(b));
  if (walls.length === 0) return;
  const place = (n: number, tile: () => Tile | number, w: number, h: number, low: number, high: number, tilt: number, look?: Look): void => {
    const want = Math.round(n * scale);
    for (let tries = 0, done = 0; tries < want * 5 && done < want; tries += 1) {
      const b = walls[Math.floor(rand() * walls.length)]!;
      const alongX = b.w > b.d;
      const length = alongX ? b.w : b.d;
      if (length < w + 0.5) continue;
      const sign = rand() < 0.5 ? -1 : 1;
      const t = (rand() - 0.5) * (length - w - 0.4);
      const nx = alongX ? 0 : sign;
      const nz = alongX ? sign : 0;
      const x = alongX ? b.x + t : b.x + nx * (b.w / 2 + 0.012);
      const z = alongX ? b.z + nz * (b.d / 2 + 0.012) : b.z + t;
      const y = ground.floor(x + nx * 0.5, z + nz * 0.5) + low + rand() * (high - low);
      if (y + h / 2 > b.y + b.h / 2 - 0.1) continue;
      // ほかの壁や柱に食い込む所は避ける
      if (!ground.free(x + nx * 0.4, z + nz * 0.4, Math.min(0.34, w * 0.4))) continue;
      q.wall(tile(), x, y, z, nx, nz, w, h, (rand() - 0.5) * tilt, look);
      done += 1;
    }
  };
  place(26, () => 'runs', 1.6, 2.2, 1.25, 1.5, 0, { alpha: 0.75 });
  place(36 * d.poster, () => Math.floor(rand() * POSTERS), 0.62, 0.82, 1.35, 1.75, 0.08);
  place(5 * d.graffiti, () => 'graffitiA', 3.2, 1.6, 1.3, 1.5, 0.05, { alpha: 0.92 });
  place(5 * d.graffiti, () => 'graffitiB', 2.9, 1.45, 1.3, 1.5, 0.05, { alpha: 0.92 });
  place(3 * d.graffiti + 2 * d.scorch, () => 'stencilA', 2.4, 1.2, 1.5, 1.7, 0, { alpha: 0.9 });
  if (d.marking >= 1) place(5, () => 'stencilB', 2.6, 1.3, 1.6, 1.8, 0, { alpha: 0.9 });
  place(20 * d.scorch, () => 'bullets', 0.9, 0.9, 1.0, 1.9, 6.28);
}

/** 物の足元の陰。光の届かない隙間が無いと、置いた物が浮いて見える */
function underProps(q: Quads, o: DecalOptions): void {
  const { boxes, ground } = o;
  const black: Look = { alpha: 0.85 };
  for (const b of boxes) {
    if (!o.owns(b) || b.decor || b.prop || b.y - b.h / 2 > 0.3 || b.h < 0.3) continue;
    const e = Math.min(1.5, 0.5 + b.h * 0.22);
    const y = ground.floor(b.x + b.w / 2 + 0.3, b.z) + LIFT + 0.008;
    const owner = o.ownerOf(b);
    // 小屋は軒の分だけ壁が内側に入る。箱の端から敷くと、壁との間が明るく抜ける
    const inset = b.h >= 2 ? 0.17 : 0.02;
    const x0 = b.x - b.w / 2 + inset;
    const x1 = b.x + b.w / 2 - inset;
    const z0 = b.z - b.d / 2 + inset;
    const z1 = b.z + b.d / 2 - inset;
    const up = [0, 1, 0] as const;
    // 管や丸太は箱の底いっぱいに着かない。下が明るく抜けないよう、一番暗い所で埋める
    if (b.h < 2) q.add([[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], up, 'shadeCore', black, owner);
    // 2つ目までが外側の辺。上から見て左回りに並べる
    q.add([[x0, y, z1 + e], [x1, y, z1 + e], [x1, y, z1], [x0, y, z1]], up, 'shadeSide', black, owner);
    q.add([[x1, y, z0 - e], [x0, y, z0 - e], [x0, y, z0], [x1, y, z0]], up, 'shadeSide', black, owner);
    q.add([[x1 + e, y, z1], [x1 + e, y, z0], [x1, y, z0], [x1, y, z1]], up, 'shadeSide', black, owner);
    q.add([[x0 - e, y, z0], [x0 - e, y, z1], [x0, y, z1], [x0, y, z0]], up, 'shadeSide', black, owner);
    for (const [cx, cz, sx, sz] of [[x0, z0, -1, -1], [x1, z0, 1, -1], [x1, z1, 1, 1], [x0, z1, -1, 1]] as const) {
      const a: Corner = [cx, y, cz + sz * e];
      const c: Corner = [cx + sx * e, y, cz];
      const far: Corner = [cx + sx * e, y, cz + sz * e];
      q.add(sx * sz > 0 ? [a, far, c, [cx, y, cz]] : [c, far, a, [cx, y, cz]], up, 'shadeCorner', black, owner);
    }
  }
  for (const f of o.feet) q.floor('shadeDot', f.x, f.y + LIFT + 0.007, f.z, f.w * 1.7 + 0.1, f.d * 1.7 + 0.1, f.yaw, { alpha: 0.9 });
  for (const p of o.propPlacements) {
    const spread = ROUND.has(p.kind) ? (TREES.has(p.kind) || p.kind === 'deadtree' ? 2.4 : p.kind === 'rock' || p.kind === 'rubble' ? 3.6 : 1.1) : 0;
    const y = ground.floor(p.cx, p.cz) + LIFT + 0.006;
    if (spread > 0) {
      q.floor('shadeDot', p.cx, y, p.cz, spread, spread, 0, { alpha: 0.62 });
      continue;
    }
    const size = FOOTPRINT[p.kind];
    if (size) q.floor('shadeDot', p.cx, y, p.cz, size[0] * 1.75, size[1] * 1.9, Math.round(p.rotRad / QUARTER) * QUARTER, { alpha: 0.95 });
  }
}

const FOOTPRINT: Partial<Record<PropKind, readonly [number, number]>> = {
  truck: [6.6, 2.5], derelictcar: [4, 2], forklift: [1.6, 3], barricadecar: [4.8, 2.1], concretebarrier: [0.7, 2.5], tankhull: [5.4, 3.2], bench: [1.6, 0.7],
  vendingmachine: [0.9, 0.6], drumgroup: [1.7, 1.5], pallet: [1.3, 0.9], supplycrate: [1.2, 1.2], gasbottlegroup: [1.3, 1], transformer: [2.1, 1.6],
  watchpost: [2.4, 2.4], scaffold: [3, 1.4], gastank: [3.6, 3.6], watertower: [2.6, 2.6],
};
