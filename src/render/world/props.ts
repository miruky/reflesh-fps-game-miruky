import * as THREE from 'three';
import { mulberry32, type Rand } from '../../core/rng';
import type { GraphicsQuality } from '../../core/settings';
import { buildProp, type BoxSpec, type PropPlacement, type StageDef } from '../../game/stage';
import { buildDecals, decalMaterial, type Decals, type StageRoad } from './decals';
import type { Pool } from './pools';
import { PropBatch, type BuiltProps } from './props-batch';
import { coverClass, fillCover, isHouseBox } from './props-cover';
import { color, pick, placeKind, type KindContext } from './props-kinds';
import { loadPropLibrary, type PropLibrary } from './props-library';
import { createPropMaterials, loadSheet, parkPropTextures, requestCopyProgram, takePropTextures, type PropMaterials, type PropTextures } from './props-material';
import { PropDebris } from './props-debris';
import { OpenGround } from './props-space';
import { propThemeFor, type PropTheme } from './props-themes';
import { Grass, hasGrass } from './vegetation';

export interface WorldPropsOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly stage: Pick<StageDef, 'id' | 'size' | 'seed' | 'palette'>;
  readonly tier: GraphicsQuality;
  readonly boxes: readonly BoxSpec[];
  readonly propPlacements: readonly PropPlacement[];
  readonly reduceMotion: boolean;
  /** 路面の濡れ 0..1。省くと場所ごとの既定 */
  readonly wet?: number;
  /** 地面の道。草を生やさず、線や轍を引く */
  readonly roads?: readonly StageRoad[];
  readonly pools?: readonly Pool[];
  /** 地面の固さ。0 が土や草、1 が舗装。省くと全部舗装とみなす */
  readonly hardness?: (x: number, z: number) => number;
  /** 試合の明かりと描画先で、シェーダーを並行に作る。省くと最初に描く時に1つずつ作る */
  readonly compile?: (parts: THREE.Object3D) => Promise<unknown>;
}

/** この区画より近ければ細かい形で描く(m) */
const NEAR_M: Readonly<Record<GraphicsQuality, number>> = { low: 14, medium: 24, high: 32 };
const CELL_M = 46;
/** 試合中に続けて使ってよい時間 */
const BAKE_MS = 5;

/** 遮蔽物の箱。建物の一部でも、配置済みの小物でもない物 */
export function isCoverBox(b: BoxSpec): boolean {
  return !b.ghost && !b.decor && !b.legacyHorizon && !b.prop && !b.district && !b.landmarkId && !b.glbDressing;
}

/** 小物の側で描く箱。建物の側は、これに当たる箱を描かない */
export function isPropOwnedBox(b: BoxSpec, theme: PropTheme): boolean {
  if (b.ghost || b.legacyHorizon) return false;
  return b.prop === true || b.glbDressing === true || (isCoverBox(b) && !isHouseBox(b, theme));
}

/** 配置と、その配置が生んだ箱の組。stage.ts は両方を同じ順に積む */
export function groupPropBoxes(
  placements: readonly PropPlacement[], boxes: readonly BoxSpec[], palette: StageDef['palette'],
): { placement: PropPlacement; boxes: BoxSpec[] }[] {
  const props = boxes.filter((b) => b.prop === true);
  let cursor = 0;
  return placements.map((placement) => {
    const steps = Math.round(placement.rotRad / (Math.PI / 2)) & 3;
    const count = buildProp(placement.kind, 0, 0, steps, () => 0, palette).length;
    const group = props.slice(cursor, cursor + count);
    cursor += count;
    return { placement, boxes: group };
  });
}

/** 焼き上がりと、それを作った時に決まった事 */
interface Baked {
  readonly key: string;
  readonly built: BuiltProps;
  readonly placed: number;
  readonly layers: readonly number[];
  /** 箱の番号と、何に見せたか */
  readonly looks: readonly (readonly [number, string])[];
  readonly traces: Pick<Traces, 'spots' | 'feet'>;
}

/** 最後に遊んだ面の焼き上がり。もう一度同じ面へ出る時に使い回す。場所を取るので1面ぶんだけ持つ */
let parked: Baked | null = null;

function takeBaked(key: string): Baked | null {
  const kept = parked;
  parked = null;
  if (kept?.key === key) return kept;
  kept?.built.dispose();
  return null;
}

function parkBaked(baked: Baked): void {
  parked?.built.dispose();
  baked.built.group.removeFromParent();
  parked = baked;
}

export class WorldProps {
  readonly root = new THREE.Group();
  /** 形と絵が全部載るまで。読めない時は箱のまま解決する */
  readonly ready: Promise<void>;
  /** こちらで描く箱。建物の側へ渡して二重に描かせない */
  readonly ownedBoxes: ReadonlySet<BoxSpec>;
  private readonly owners = new Map<BoxSpec, number>();
  private looks: ReadonlyMap<BoxSpec, string> = new Map();
  private readonly gone = new Set<number>();
  private readonly cracks = new Map<number, number>();
  private readonly eye = new THREE.Vector3(Infinity, 0, 0);
  private built: BuiltProps | null = null;
  private baked: Baked | null = null;
  private decals: Decals | null = null;
  private grass: Grass | null = null;
  private debris: PropDebris | null = null;
  private materials: PropMaterials | null = null;
  private textures: PropTextures | null = null;
  private stand: THREE.InstancedMesh | null;
  private samples: THREE.Group | null = null;
  private readonly standIndex = new Map<number, number>();
  private disposed = false;
  private clock = 0;

  constructor(private readonly options: WorldPropsOptions) {
    this.root.name = 'world:props-root';
    const theme = propThemeFor(options.stage.id);
    options.boxes.forEach((b, i) => { if (isPropOwnedBox(b, theme)) this.owners.set(b, i); });
    this.ownedBoxes = new Set(this.owners.keys());
    this.stand = this.buildStandIns();
    if (this.stand) this.root.add(this.stand);
    this.ready = this.load().catch((error: unknown) => {
      console.warn('小物の形を読めなかったので、箱のまま描く', error);
    });
  }

  owns(box: BoxSpec): boolean {
    return this.owners.has(box);
  }

  /** その箱を何に見せているか(RECIPES の名前)。読み終わるまでは無い */
  lookOf(box: BoxSpec): string | undefined {
    return this.looks.get(box);
  }

  /** 壊れかけ。0..1 */
  crack(box: BoxSpec, amount: number): void {
    const id = this.owners.get(box);
    if (id === undefined) return;
    this.cracks.set(id, amount);
    this.built?.crack(id, amount);
  }

  /** 壊れた箱を消し、同じ材質の破片を飛ばす。こちらで描いていない箱なら false */
  shatter(box: BoxSpec): boolean {
    const id = this.owners.get(box);
    if (id === undefined || !this.built || !this.debris || !this.built.owns(id)) return false;
    const pieces = Math.round(Math.min(26, 10 + box.w * box.h * box.d * 7) * (this.options.reduceMotion ? 0.5 : 1));
    this.debris.burst(box, { x: box.w, y: box.h, z: box.d }, this.built.sample(id, pieces));
    return true;
  }

  remove(box: BoxSpec): void {
    const id = this.owners.get(box);
    if (id === undefined || this.gone.has(id)) return;
    this.gone.add(id);
    this.built?.remove(id);
    this.decals?.remove(id);
    const slot = this.standIndex.get(id);
    if (this.stand && slot !== undefined) {
      this.stand.setMatrixAt(slot, new THREE.Matrix4().makeScale(0, 0, 0));
      this.stand.instanceMatrix.needsUpdate = true;
    }
  }

  /** 表彰の立ち位置からカメラまでの草を抜く */
  mow(ax: number, az: number, bx: number, bz: number, half: number): void {
    this.grass?.mow(ax, az, bx, bz, half);
  }

  update(dt: number, camera: THREE.Vector3): void {
    this.clock += dt;
    if (this.materials) this.materials.time.value = this.clock;
    this.debris?.update(dt);
    if (!this.built || this.eye.distanceToSquared(camera) < 1) return;
    this.eye.copy(camera);
    this.built.setDetail(camera, NEAR_M[this.options.tier]);
  }

  get stats(): { placed: number; near: number; far: number; decals: number } {
    const t = this.built?.triangles ?? { near: 0, far: 0 };
    return { placed: this.placed, ...t, decals: this.decals?.count ?? 0 };
  }

  private placed = 0;

  /** 描画先を失って戻った後に呼ぶ */
  async restore(): Promise<void> {
    await this.textures?.reload().catch((error: unknown) => console.warn('小物の絵を読み直せなかった', error));
  }

  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    if (this.built && this.baked) parkBaked(this.baked);
    this.decals?.dispose();
    this.grass?.dispose();
    this.debris?.dispose();
    this.materials?.dispose();
    if (this.textures) parkPropTextures(this.textures);
    this.dropStandIns();
    this.dropSamples();
  }

  private async load(): Promise<void> {
    const { renderer, tier, stage, reduceMotion, wet } = this.options;
    const theme = propThemeFor(stage.id);
    requestCopyProgram(renderer);
    const leaves = loadSheet(renderer, 'leaves.webp', tier);
    const marks = loadSheet(renderer, 'decals.webp', tier);
    // 読めなかった時は絵なしで出す。待つのは後なので、失敗はここで受けておく
    const missing = (what: string) => () => console.warn(`${what}の絵を読めなかった`);
    const sheets = Promise.all([leaves.ready.catch(missing('葉')), marks.ready.catch(missing('路面の跡'))]);
    const dampness = wet ?? theme.weather.wet;
    this.materials = createPropMaterials(tier !== 'low', leaves.texture, { ...theme.weather, wet: dampness }, reduceMotion);
    const roads = this.options.roads ?? [];
    const hardness = this.options.hardness ?? (() => 1);
    if (hasGrass(tier, theme.grass)) {
      this.grass = new Grass({
        stage, tier, boxes: this.options.boxes, roads, pools: this.options.pools ?? [], hardness, grass: theme.grass, leaves: leaves.texture, time: this.materials.time, reduceMotion,
      });
      this.root.add(this.grass.mesh);
    }
    // 形が試合の途中で届いても新しいシェーダーを作らずに済むよう、同じ塗りの見本を先に置いておく
    this.samples = programSamples(this.materials, decalMaterial(marks.texture, dampness));
    this.root.add(this.samples);
    // 試合の側が明かりと描画先を決め終えてから頼む
    const compiled = Promise.resolve().then(() => (this.disposed ? undefined : this.options.compile?.(this.root))).catch(() => undefined);
    const library = await loadPropLibrary();
    if (this.disposed) return;
    const baked = await this.bakeStage(library, this.materials, renderer);
    if (!baked) return;
    const { built, traces: { spots, feet } } = baked;
    const decals = buildDecals({
      stage, boxes: this.options.boxes, propPlacements: this.options.propPlacements, theme, roads, spots, feet, hardness,
      ground: new OpenGround(this.options.boxes, stage.size / 2),
      owns: (b) => this.owners.has(b), ownerOf: (b) => (b.breakable ? this.owners.get(b) : undefined),
    }, marks.texture, dampness);
    await Promise.all([this.textures?.ready, sheets, compiled]);
    if (this.disposed) {
      built.dispose();
      decals.dispose();
      return;
    }
    this.built = built;
    this.baked = baked;
    this.decals = decals;
    for (const [id, amount] of this.cracks) built.crack(id, amount);
    for (const id of this.gone) {
      built.remove(id);
      decals.remove(id);
    }
    this.root.add(decals.mesh);
    this.debris = new PropDebris(this.materials.solid);
    this.root.add(this.debris.mesh);
    for (const child of built.group.children) child.matrixAutoUpdate = false;
    built.group.matrixAutoUpdate = false;
    this.root.add(built.group);
    this.eye.set(Infinity, 0, 0);
    this.dropStandIns();
    this.dropSamples();
  }

  /** 置く物を決めて焼き込む。直前と同じ面なら、前の焼き上がりを元の姿に戻して使う */
  private async bakeStage(library: PropLibrary, materials: PropMaterials, renderer: THREE.WebGLRenderer): Promise<Baked | null> {
    const { stage, tier, boxes, propPlacements } = this.options;
    const key = JSON.stringify([stage.id, stage.size, stage.seed, stage.palette, tier, boxes, propPlacements]);
    const old = takeBaked(key);
    const textures = (layers: readonly number[]): void => {
      this.textures = takePropTextures(renderer, tier, [...layers], library.means);
      materials.use(this.textures);
    };
    const show = ({ placed, looks }: Pick<Baked, 'placed' | 'looks'>): void => {
      this.placed = placed;
      this.looks = new Map(looks.map(([i, look]) => [boxes[i]!, look]));
    };
    if (old) {
      show(old);
      textures(old.layers);
      old.built.renew(materials);
      return old;
    }
    const batch = new PropBatch(library, CELL_M);
    const { spots, feet, looks } = furnish(batch, propThemeFor(stage.id), this.options, (b) => (b?.breakable ? this.owners.get(b) : undefined));
    const at = new Map(boxes.map((b, i) => [b, i]));
    const made = { key, placed: batch.placed, layers: batch.layers(), looks: [...looks].map(([b, look]) => [at.get(b)!, look] as const), traces: { spots, feet } };
    show(made);
    textures(made.layers);
    const built = await this.bake(batch.buildInSteps(materials));
    return built && { ...made, built };
  }

  /** 試合が始まった後に形が届いた時だけ、数msごとに描画へ譲りながら作る。途中で試合が終わったら null */
  private async bake(steps: Generator<void, BuiltProps>): Promise<BuiltProps | null> {
    let until = performance.now() + BAKE_MS;
    for (;;) {
      const step = steps.next();
      if (step.done) return step.value;
      if (this.clock === 0 || performance.now() < until) continue;
      await new Promise((done) => setTimeout(done, 0));
      if (this.disposed) return null;
      until = performance.now() + BAKE_MS;
    }
  }

  /** 読み終わるまでの代わり。当たり判定のある所が見えないままにならないようにする */
  private buildStandIns(): THREE.InstancedMesh | null {
    const list = [...this.owners].filter(([b]) => !b.decor);
    if (list.length === 0) return null;
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9 }), list.length,
    );
    const m = new THREE.Matrix4();
    const tint = new THREE.Color();
    list.forEach(([b, id], i) => {
      mesh.setMatrixAt(i, m.makeScale(b.w, b.h, b.d).setPosition(b.x, b.y, b.z));
      mesh.setColorAt(i, tint.set(b.color).lerp(new THREE.Color('#6b665c'), 0.6));
      this.standIndex.set(id, i);
    });
    mesh.receiveShadow = true;
    return mesh;
  }

  private dropStandIns(): void {
    if (!this.stand) return;
    this.stand.removeFromParent();
    this.stand.geometry.dispose();
    (this.stand.material as THREE.Material).dispose();
    this.stand.dispose();
    this.stand = null;
  }

  private dropSamples(): void {
    if (!this.samples) return;
    this.samples.removeFromParent();
    for (const mesh of this.samples.children as THREE.Mesh[]) {
      mesh.geometry.dispose();
      if (mesh.material !== this.materials?.solid && mesh.material !== this.materials?.leaf) (mesh.material as THREE.Material).dispose();
    }
    this.samples = null;
  }
}

/** 小物に使う塗りを1つずつ持つ、大きさの無い三角形 */
function programSamples({ solid, leaf, leafDepth }: PropMaterials, decals: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  for (const material of [solid, leaf, decals]) {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(3 * size), size));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.castShadow = material !== decals;
    if (material === leaf) mesh.customDepthMaterial = leafDepth;
    group.add(mesh);
  }
  return group;
}

export function buildWorldProps(options: WorldPropsOptions): WorldProps {
  return new WorldProps(options);
}

const DRESSED: ReadonlySet<string> = new Set(['kunren', 'renshujo']);

/** 置く物を全部決める。乱数はステージの種からだけ引くので、同じ面はいつも同じ並びになる */
export function furnish(
  batch: PropBatch, theme: PropTheme, options: Pick<WorldPropsOptions, 'stage' | 'tier' | 'boxes' | 'propPlacements'>,
  ownerOf: KindContext['ownerOf'],
): Traces {
  const { boxes, propPlacements, stage } = options;
  const rand = mulberry32(stage.seed ^ 0x5e7d11);
  const ctx: KindContext = { batch, rand, theme, ownerOf };
  const ground = new OpenGround(boxes, stage.size / 2);
  const feet: Foot[] = [];

  for (const group of groupPropBoxes(propPlacements, boxes, stage.palette)) placeKind(group.placement, group.boxes, ctx);
  dressing(ctx, boxes, stage.id);

  let last: string | undefined;
  const looks = new Map<BoxSpec, string>();
  const covers = boxes.filter((b) => isCoverBox(b) && !isHouseBox(b, theme));
  for (const box of covers) {
    last = fillCover(box, ctx, last);
    looks.set(box, last);
    batch.loose = true;
    surround(ctx, box, ground, last, feet);
    batch.loose = false;
  }
  batch.loose = true;
  litter(ctx, boxes, ground, rand);
  return { spots: leftovers(ctx, boxes, ground, stage.size, feet), feet, looks };
}

/** 床に置いた小さな物の足元。接地の陰を敷く */
interface Foot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  readonly yaw: number;
}

interface Traces {
  /** 物を寄せた所。下を汚す */
  readonly spots: readonly { readonly x: number; readonly z: number }[];
  readonly feet: readonly Foot[];
  readonly looks: ReadonlyMap<BoxSpec, string>;
}

const ROWS: ReadonlySet<string> = new Set(['milCrate', 'jerry', 'sandbag', 'propane', 'cone', 'crateHero', 'potClay', 'potPlant', 'plasticCrate', 'bucket', 'cement', 'suitcase', 'extinguisher', 'tub']);

/** 誰かがいた跡。腰より低い物だけを、開けた地面に数個ずつ寄せて置く。返すのは、汚れを敷く場所 */
function leftovers(ctx: KindContext, boxes: readonly BoxSpec[], ground: OpenGround, size: number, feet: Foot[]): { x: number; z: number }[] {
  const { batch, rand, theme } = ctx;
  const low = theme.clutter.filter((m) => batch.has(m) && batch.sizeOf(m)[1] <= TOO_TALL && m !== 'lifebuoy');
  const strewn = theme.strewn.filter((m) => batch.has(m));
  const plants = theme.plants.filter((m) => batch.has(m));
  // 並べて置いてあっておかしくない物だけを列にする
  const rows = low.filter((m) => ROWS.has(m));
  const anchors = boxes.filter((b) => !b.ghost && !b.decor && !b.legacyHorizon && b.y - b.h / 2 < 0.4 && b.h > 0.7 && Math.max(b.w, b.d) > 1.5);
  const spots: { x: number; z: number }[] = [];
  const half = size / 2 - 3;
  const want = Math.round((size / 300) ** 2 * 190);
  const put = (module: string, x: number, z: number, yaw: number, scale = 1): void => {
    const [w, h, d] = batch.sizeOf(module);
    if (!ground.free(x, z, Math.max(w, d) * 0.5 * scale)) return;
    const y = ground.floor(x, z);
    if (h * scale > 0.2) feet.push({ x, y, z, w: w * scale, d: d * scale, yaw });
    batch.add({
      module, x, y, z, yaw, paint: color(pick(rand, theme.paints)), shade: 0.85 + rand() * 0.25,
      ...(scale === 1 ? {} : { size: [w * scale, h * scale, d * scale] as const }),
    });
  };
  for (let tries = 0; tries < want * 4 && spots.length < want; tries += 1) {
    let x = (rand() * 2 - 1) * half;
    let z = (rand() * 2 - 1) * half;
    if (rand() < 0.62 && anchors.length > 0) {
      const b = anchors[Math.floor(rand() * anchors.length)]!;
      const along = rand() < 0.5;
      const out = (rand() < 0.5 ? -1 : 1) * (0.9 + rand() * 2.6);
      x = b.x + (along ? (rand() - 0.5) * b.w : Math.sign(out) * b.w / 2 + out);
      z = b.z + (along ? Math.sign(out) * b.d / 2 + out : (rand() - 0.5) * b.d);
    } else if (rand() < 0.3) {
      // 四隅は出現地点で、最初に目に入る。足元は空けて、少し先に置く
      const a = rand() * 6.28;
      const away = 6 + rand() * 12;
      x = Math.sign(x) * (half - 15) + Math.cos(a) * away;
      z = Math.sign(z) * (half - 15) + Math.sin(a) * away;
    }
    if (!ground.free(x, z, 0.8)) continue;
    spots.push({ x, z });
    const turn = rand() * 6.28;
    const roll = rand();
    if (roll < 0.3 && plants.length > 0) {
      const module = pick(rand, plants);
      const n = 2 + Math.floor(rand() * 4);
      for (let i = 0; i < n; i += 1) {
        const a = turn + i * 2.4;
        // 身を隠せる高さにしない
        const scale = Math.min(1, 0.58 / batch.sizeOf(module)[1]) * (0.75 + rand() * 0.3);
        put(module, x + Math.cos(a) * 0.42 * i ** 0.6, z + Math.sin(a) * 0.42 * i ** 0.6, rand() * 6.28, scale);
      }
    } else if (roll < 0.42 && rows.length > 0) {
      const module = pick(rand, rows);
      const step = Math.max(...batch.sizeOf(module)) + 0.06;
      const n = 2 + Math.floor(rand() * 4);
      for (let i = 0; i < n; i += 1) {
        const at = step * (i - n / 2) + rand() * 0.12;
        const off = (rand() - 0.5) * 0.16;
        put(module, x + Math.cos(turn) * at - Math.sin(turn) * off, z + Math.sin(turn) * at + Math.cos(turn) * off, turn + (rand() - 0.5) * 0.3);
      }
    } else if (low.length > 0) {
      const n = 2 + Math.floor(rand() * 3);
      for (let i = 0; i < n; i += 1) {
        const a = turn + i * 2.1 + rand() * 0.5;
        put(pick(rand, low), x + Math.cos(a) * 0.55 * i ** 0.7, z + Math.sin(a) * 0.55 * i ** 0.7, turn + (rand() - 0.5) * 1.2);
      }
    }
    for (let i = 0; i < 4 && strewn.length > 0; i += 1) {
      const a = rand() * 6.28;
      const r = 0.6 + rand() * 2.2;
      put(pick(rand, strewn), x + Math.cos(a) * r, z + Math.sin(a) * r, rand() * 6.28);
    }
  }
  const bits = strewn.filter((m) => m !== 'leafPile' && m !== 'cable');
  for (let i = 0; i < want * 2 && bits.length > 0; i += 1) {
    const x = (rand() * 2 - 1) * half;
    const z = (rand() * 2 - 1) * half;
    if (ground.free(x, z, 0.3)) put(pick(rand, bits), x, z, rand() * 6.28);
  }
  return spots;
}

/** 灯籠の列、列車、車両、墓標。stage-dressing.ts が足した当たり判定に合わせる */
function dressing(ctx: KindContext, boxes: readonly BoxSpec[], stageId: string): void {
  const { batch, theme, rand } = ctx;
  const parts = boxes.filter((b) => b.glbDressing);
  for (const b of parts) {
    const bottom = b.y - b.h / 2;
    const at = { x: b.x, y: bottom, z: b.z };
    if (b.w > 15) {
      const n = Math.round(b.w / 10);
      for (let i = 0; i < n; i += 1) {
        batch.add({
          module: 'train', ...at, x: b.x - b.w / 2 + (b.w / n) * (i + 0.5), size: [b.w / n - 0.16, b.h, b.d],
          paint: color(pick(rand, ['#5d3a2c', '#3f4a4c', '#6b5a3c'])),
        });
      }
    } else if (b.w < 0.9 && Math.abs(b.w - b.d) < 0.01) {
      batch.add({ module: 'lanternTall', ...at, size: [1.04, b.h, 1.04], shade: theme.rock });
    } else if (b.d <= 0.2) {
      if (bottom < 0.1) batch.add({ module: 'gravestone', ...at, shade: theme.rock });
    } else if (bottom < 0.1) {
      batch.add({
        module: 'apc', ...at, size: [b.w, b.h * 1.47, b.d],
        paint: color(DRESSED.has(stageId) ? theme.tank : stageId === 'kuko' ? '#b8402c' : pick(rand, theme.cars)),
      });
    }
  }
}

const TOO_TALL = 0.62;
/** 上が平らで、物を載せても浮かない作り方 */
const FLAT_TOPS: ReadonlySet<string> = new Set(['containers', 'crates', 'cratesBig', 'cartons', 'plinth', 'wall', 'blocks', 'tower', 'hvac', 'booth', 'shed', 'lumber', 'deck', 'dock']);

/** 遮蔽物の足元と上に、手元の物を寄せる */
function surround(ctx: KindContext, box: BoxSpec, ground: OpenGround, recipe: string, feet: Foot[]): void {
  const { batch, rand, theme } = ctx;
  const owner = ctx.ownerOf(box);
  const top = box.y + box.h / 2;
  const kind = coverClass(box.h);
  const small = theme.clutter.filter((m) => batch.has(m) && batch.sizeOf(m)[1] <= TOO_TALL);
  const big = theme.clutter.filter((m) => batch.has(m) && batch.sizeOf(m)[1] > TOO_TALL);
  const side = (out: number, slack: number): { x: number; z: number; yaw: number; nx: number; nz: number } => {
    const face = Math.floor(rand() * 4);
    const t = (rand() - 0.5) * slack;
    const nx = [1, -1, 0, 0][face]!;
    const nz = [0, 0, 1, -1][face]!;
    return {
      x: box.x + nx * (box.w / 2 + out) + (nx === 0 ? t * box.w : 0),
      z: box.z + nz * (box.d / 2 + out) + (nz === 0 ? t * box.d : 0),
      yaw: Math.atan2(nx, nz), nx, nz,
    };
  };
  const bundle = rand() < 0.62 ? 1 + Math.floor(rand() * 2.6) : 0;
  const spot = side(0, 0.8);
  for (let i = 0; i < bundle && small.length > 0; i += 1) {
    const module = pick(rand, small);
    const [w, , d] = batch.sizeOf(module);
    const out = Math.max(w, d) / 2 + 0.03;
    const step = i * 0.62 - bundle * 0.3;
    const x = spot.x + spot.nx * out + (spot.nx === 0 ? step : 0);
    const z = spot.z + spot.nz * out + (spot.nz === 0 ? step : 0);
    if (!ground.free(x, z, 0.16)) continue;
    const y = ground.floor(x, z);
    const yaw = spot.yaw + (rand() - 0.5) * 1.1;
    feet.push({ x, y, z, w, d, yaw });
    batch.add({
      module, x, y, z, yaw, paint: color(pick(rand, theme.paints)),
    });
  }
  // 人の背より高い遮蔽物の上は乗られないので、大きめの物を置いて輪郭を崩す
  const overX = box.x + (rand() - 0.5) * Math.max(0, box.w - 1.2);
  const overZ = box.z + (rand() - 0.5) * Math.max(0, box.d - 1.2);
  if (top > 2.1 && big.length > 0 && rand() < 0.5 && FLAT_TOPS.has(recipe) && Math.min(box.w, box.d) > 0.9 && ground.clearAbove(overX, overZ, top)) {
    const module = pick(rand, big);
    batch.add({
      module, x: overX, y: top - 0.02, z: overZ,
      yaw: rand() * 6.28, paint: color(pick(rand, theme.drums)), owner,
    });
  }
  if (kind !== 'low' && box.h >= 2.2 && theme.hang && batch.has(theme.hang) && rand() < 0.75) {
    const face = Math.floor(rand() * 4);
    for (const f of [face, (face + 1) % 4]) {
      const nx = [1, -1, 0, 0][f]!;
      const nz = [0, 0, 1, -1][f]!;
      const length = nx === 0 ? box.w : box.d;
      const lantern = theme.hang.startsWith('chochin');
      const n = Math.max(1, Math.floor(length / (lantern ? 0.85 : 2.2)));
      const y = Math.min(top, 3.0) - (lantern ? 0.72 : 0.1);
      for (let i = 0; i < n; i += 1) {
        const t = ((i + 0.5) / n - 0.5) * length;
        batch.add({
          module: theme.hang, x: box.x + nx * (box.w / 2 + 0.22) + (nx === 0 ? t : 0), y, z: box.z + nz * (box.d / 2 + 0.22) + (nz === 0 ? t : 0),
          yaw: Math.atan2(nx, nz) + (rand() - 0.5) * 0.3, paint: color(pick(rand, theme.tarps)), owner,
        });
      }
    }
  }
  if (theme.flags && rand() < 0.3) {
    const s = side(0.24, 0.7);
    if (ground.free(s.x, s.z, 0.1)) {
      batch.add({ module: pick(rand, theme.flags), x: s.x, y: ground.floor(s.x, s.z), z: s.z, yaw: s.yaw + Math.PI / 2, owner });
    }
  }
}

/** 風で壁ぎわに寄ったごみや破片 */
function litter(ctx: KindContext, boxes: readonly BoxSpec[], ground: OpenGround, rand: Rand): void {
  const { batch, theme } = ctx;
  const list = theme.strewn.filter((m) => batch.has(m));
  if (list.length === 0) return;
  const walls = boxes.filter((b) => !b.ghost && !b.decor && !b.legacyHorizon && b.y - b.h / 2 < 0.4 && b.h > 0.7);
  const want = Math.min(520, walls.length * 2);
  for (let tries = 0, done = 0; tries < want * 3 && done < want; tries += 1) {
    const b = walls[Math.floor(rand() * walls.length)]!;
    const face = Math.floor(rand() * 4);
    const nx = [1, -1, 0, 0][face]!;
    const nz = [0, 0, 1, -1][face]!;
    const out = 0.25 + rand() * rand() * 3.2;
    const x = b.x + nx * (b.w / 2 + out) + (nx === 0 ? (rand() - 0.5) * b.w : 0);
    const z = b.z + nz * (b.d / 2 + out) + (nz === 0 ? (rand() - 0.5) * b.d : 0);
    if (!ground.free(x, z, 0.2)) continue;
    const module = pick(rand, list);
    batch.add({
      module, x, y: ground.floor(x, z) + 0.004, z, yaw: rand() * 6.28,
      pitch: module === 'bottle' || module === 'can' ? Math.PI / 2 : 0, shade: 0.8 + rand() * 0.3,
    });
    done += 1;
  }
}
