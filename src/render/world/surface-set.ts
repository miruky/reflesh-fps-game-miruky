import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { GraphicsQuality } from '../../core/settings';
import { idleTurn } from '../../core/idle-build';
import { takeBitmap } from '../../core/prefetch';
import { offscreen, requestOffscreenPrograms } from '../compile-guard';
import { SURFACE_IDS, type StageArt, type SurfaceId } from './contract';
import { SURFACE_LOOKS } from './materials-table';

/** どのステージでも小物が使う質感。art に無くても必ず読む */
const COMMON: readonly SurfaceId[] = [
  'concrete', 'wood_plank', 'metal_painted', 'metal_rust', 'rock', 'foliage',
];
/** 1ステージで読む種類の上限。1種類でGPUメモリ約7MB */
export const MAX_SURFACES = 14;

export function surfacesFor(art: StageArt): SurfaceId[] {
  const slots = [
    art.ground, art.groundAlt, art.road, art.wall, art.wallAlt, art.trim,
    art.roof, art.floorInside, art.cover,
  ].map((slot) => slot.surface);
  return [...new Set([...slots, ...COMMON])].slice(0, MAX_SURFACES);
}

/** 読み込んでいない質感を、近い物で代用する。色の差は tint で埋める */
export function resolveSurface(id: SurfaceId, loaded: readonly SurfaceId[]): SurfaceId {
  if (loaded.includes(id)) return id;
  const seen = new Set<SurfaceId>([id]);
  const queue = [...SURFACE_LOOKS[id].fallback];
  for (let next = queue.shift(); next; next = queue.shift()) {
    if (loaded.includes(next)) return next;
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...SURFACE_LOOKS[next].fallback);
  }
  return loaded[0]!;
}

const COLOR_SIZE: Readonly<Record<GraphicsQuality, number>> = { low: 512, medium: 1024, high: 1024 };
const DATA_SIZE = 512;
const ANISOTROPY: Readonly<Record<GraphicsQuality, number>> = { low: 2, medium: 4, high: 8 };

const PACK_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
// 画像は上の行が先なので、縦を返して uv の上を画像の上に合わせる
const PACK_COLOR = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tSrc, vec2(vUv.x, 1.0 - vUv.y)).rgb, 1.0); }`;
// 白黒の画像を4分割して、法線xy、粗さ、高さを入れてある。圧縮で色の解像度が半分になるのを避けるため
const PACK_DATA = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
float q(vec2 cell, vec2 uv) { return texture2D(tSrc, (cell + clamp(uv, 0.001, 0.999)) * 0.5).g; }
void main() {
  vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
  gl_FragColor = vec4(q(vec2(0, 0), uv), q(vec2(1, 0), uv), q(vec2(0, 1), uv), q(vec2(1, 1), uv));
}`;

function texUrl(name: string): string {
  return `${import.meta.env.BASE_URL}assets/world/tex/${name}.webp`;
}

const AS_IS: ImageBitmapOptions = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
const colorOptions = (tier: GraphicsQuality): ImageBitmapOptions =>
  tier === 'low' ? { ...AS_IS, resizeWidth: COLOR_SIZE.low, resizeHeight: COLOR_SIZE.low, resizeQuality: 'high' } : AS_IS;

/** このステージで読む質感の画像と、展開の仕方 */
export function surfaceImages(art: StageArt, tier: GraphicsQuality): [url: string, options: ImageBitmapOptions][] {
  return [
    [texUrl('macro'), AS_IS],
    ...surfacesFor(art).flatMap((id): [string, ImageBitmapOptions][] => [
      [texUrl(`${id}_c`), colorOptions(tier)],
      ...(tier === 'low' ? [] : [[texUrl(`${id}_d`), AS_IS] as [string, ImageBitmapOptions]]),
    ]),
  ];
}

interface PackPrograms {
  readonly color: THREE.ShaderMaterial;
  readonly data: THREE.ShaderMaterial;
  readonly ready: Promise<unknown>;
}
const packs = new WeakMap<THREE.WebGLRenderer, PackPrograms>();

/** 画像を配列へ詰める塗り。試合をまたいで使い回す */
export function packProgramsFor(renderer: THREE.WebGLRenderer): PackPrograms {
  const known = packs.get(renderer);
  if (known) return known;
  const pack = (fragmentShader: string): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null } },
      vertexShader: PACK_VERTEX,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.NoBlending,
    });
  const color = pack(PACK_COLOR), data = pack(PACK_DATA);
  const made = { color, data, ready: requestOffscreenPrograms(renderer, [color, data]) };
  packs.set(renderer, made);
  return made;
}

/** 前の試合が置いていった1組。同じ場所でもう一度始める時に、読み直しと詰め直しを省く */
let parked: SurfaceSet | null = null;

export function takeSurfaces(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, art: StageArt): SurfaceSet {
  const kept = parked;
  parked = null;
  if (kept?.fits(renderer, tier, art)) {
    kept.hurry();
    return kept;
  }
  kept?.dispose();
  return new SurfaceSet(renderer, tier, art);
}

/** メニューのうちに1組作っておく。画像は1枚ずつ、空き時間に送る */
export function warmSurfaces(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, art: StageArt): Promise<void> {
  if (!parked?.fits(renderer, tier, art)) {
    parked?.dispose();
    parked = new SurfaceSet(renderer, tier, art, true);
  }
  return parked.ready;
}

/** 試合の後始末。中身がそろっていれば、次の試合のために1組だけ残す */
export function parkSurfaces(set: SurfaceSet): void {
  if (!set.reusable) return set.dispose();
  if (parked !== set) parked?.dispose();
  parked = set;
}

export function hasParkedSurfaces(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, art: StageArt): boolean {
  return parked?.fits(renderer, tier, art) ?? false;
}

/**
 * ステージで使う質感を、1組の配列テクスチャに詰めた物。建物、小物、地面が同じ組を読むので、
 * 材質を切り替えずにまとめて描ける。読み込みが終わるまでは平均色で描ける。
 */
export class SurfaceSet {
  readonly ids: readonly SurfaceId[];
  /** 色(sRGB) */
  readonly color: THREE.WebGLArrayRenderTarget;
  /** 法線xy、粗さ、高さ。low では作らない */
  readonly data: THREE.WebGLArrayRenderTarget | null;
  /** 大きな周期のむら(rg)と雨だれ(b) */
  readonly macro: THREE.Texture;
  readonly uniforms: {
    readonly uSurfColor: THREE.IUniform;
    readonly uSurfData: THREE.IUniform;
    readonly uMacro: THREE.IUniform;
    /** 層の番号、1mあたりの繰り返し、金属、粗さ */
    readonly uSurfA: THREE.IUniform<THREE.Vector4[]>;
    /** 代用した時の色合わせ(rgb)、凹凸の強さ */
    readonly uSurfB: THREE.IUniform<THREE.Vector4[]>;
    readonly uSurfGrime: THREE.IUniform<number[]>;
  };
  /** 画像が全部GPUに載ったら解決する。1枚も読めなくても、平均色のまま解決する */
  readonly ready: Promise<void>;
  private disposed = false;
  private failed = false;
  private turns: Promise<void> = Promise.resolve();

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    readonly tier: GraphicsQuality,
    art: StageArt,
    private calm = false,
  ) {
    this.ids = surfacesFor(art);
    const aniso = Math.min(ANISOTROPY[tier], renderer.capabilities.getMaxAnisotropy());
    const array = (size: number, srgb: boolean): THREE.WebGLArrayRenderTarget => {
      const target = new THREE.WebGLArrayRenderTarget(size, size, this.ids.length, { depthBuffer: false });
      const t = target.texture;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.minFilter = THREE.LinearMipmapLinearFilter;
      t.magFilter = THREE.LinearFilter;
      t.anisotropy = aniso;
      t.generateMipmaps = false;
      return target;
    };
    this.color = array(COLOR_SIZE[tier], true);
    this.data = tier === 'low' ? null : array(DATA_SIZE, false);
    this.macro = new THREE.Texture();
    this.macro.wrapS = this.macro.wrapT = THREE.RepeatWrapping;
    this.macro.minFilter = THREE.LinearMipmapLinearFilter;
    this.macro.flipY = false;

    const a: THREE.Vector4[] = [];
    const b: THREE.Vector4[] = [];
    const grime: number[] = [];
    for (const id of SURFACE_IDS) {
      const use = resolveSurface(id, this.ids);
      const look = SURFACE_LOOKS[use];
      const want = SURFACE_LOOKS[id];
      a.push(new THREE.Vector4(this.ids.indexOf(use), 1 / look.tile, want.metal, want.rough - look.rough));
      const match = (i: 0 | 1 | 2): number => (use === id ? 1 : Math.min(2.2, want.mean[i] / look.mean[i]));
      b.push(new THREE.Vector4(match(0), match(1), match(2), look.bump));
      grime.push(want.grime);
    }
    this.uniforms = {
      uSurfColor: { value: this.color.texture },
      uSurfData: { value: this.data?.texture ?? null },
      uMacro: { value: this.macro },
      uSurfA: { value: a },
      uSurfB: { value: b },
      uSurfGrime: { value: grime },
    };
    this.fillMeans();
    this.ready = this.load();
  }

  /** ステージの中の番号(配列の層) */
  layerOf(id: SurfaceId): number {
    return this.ids.indexOf(resolveSurface(id, this.ids));
  }

  /** 配列の中身はGPUにしか無いので、描画先を失って戻った後は画像から詰め直す */
  async reload(): Promise<void> {
    if (this.disposed) return;
    this.fillMeans();
    await this.load();
  }

  /** 描画先を失うと配列の中身は消える。その時は使い回せない */
  fits(renderer: THREE.WebGLRenderer, tier: GraphicsQuality, art: StageArt): boolean {
    return this.reusable && this.renderer === renderer && this.tier === tier
      && surfacesFor(art).join() === this.ids.join()
      && (renderer.properties.get(this.color.texture) as { __webglTexture?: WebGLTexture }).__webglTexture !== undefined;
  }

  get reusable(): boolean {
    return !this.failed && !this.disposed;
  }

  /** 空き時間を待たずに、残りをすぐ送る */
  hurry(): void {
    this.calm = false;
  }

  private turn(): Promise<void> {
    if (!this.calm) return Promise.resolve();
    return (this.turns = this.turns.then(() => (this.calm && !this.disposed ? idleTurn() : undefined)));
  }

  dispose(): void {
    this.disposed = true;
    this.color.dispose();
    this.data?.dispose();
    this.macro.dispose();
  }

  private fillMeans(): void {
    this.withTarget(() => {
      const color = new THREE.Color();
      this.ids.forEach((id, layer) => {
        const look = SURFACE_LOOKS[id];
        this.renderer.setRenderTarget(this.color, layer);
        this.renderer.setClearColor(color.setRGB(...look.mean), 1);
        this.renderer.clear(true, false, false);
        if (this.data) {
          this.renderer.setRenderTarget(this.data, layer);
          this.renderer.setClearColor(color.setRGB(0.5, 0.5, look.rough), 0.5);
          this.renderer.clear(true, false, false);
        }
      });
    });
    this.buildMipmaps();
  }

  private async load(): Promise<void> {
    const quad = new FullScreenQuad();
    const { color: packColor, data: packData, ready: packed } = packProgramsFor(this.renderer);
    const draw = (
      bitmap: ImageBitmap, material: THREE.ShaderMaterial, target: THREE.WebGLArrayRenderTarget, layer: number, srgb: boolean,
    ): void => {
      const source = new THREE.Texture(bitmap as unknown as HTMLImageElement);
      source.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      source.flipY = false;
      source.generateMipmaps = false;
      source.minFilter = THREE.LinearFilter;
      source.needsUpdate = true;
      material.uniforms.tSrc!.value = source;
      quad.material = material;
      this.withTarget(() => {
        this.renderer.setRenderTarget(target, layer);
        quad.render(this.renderer);
      });
      source.dispose();
      bitmap.close();
    };
    const jobs: Promise<unknown>[] = this.ids.flatMap((id, layer) => {
      const one = (kind: 'c' | 'd'): Promise<void> =>
        Promise.all([takeBitmap(texUrl(`${id}_${kind}`), kind === 'c' ? colorOptions(this.tier) : AS_IS), packed]).then(async ([bitmap]) => {
          await this.turn();
          if (this.disposed) return bitmap.close();
          if (kind === 'c') draw(bitmap, packColor, this.color, layer, true);
          else if (this.data) draw(bitmap, packData, this.data, layer, false);
        });
      return this.data ? [one('c'), one('d')] : [one('c')];
    });
    jobs.push(
      takeBitmap(texUrl('macro'), AS_IS).then((bitmap) => {
        if (this.disposed) return bitmap.close();
        this.macro.image = bitmap;
        this.macro.needsUpdate = true;
      }),
    );
    const results = await Promise.allSettled(jobs);
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    if (failed.length > 0) console.warn('ステージの質感を読めなかった', failed.map((r) => String(r.reason)));
    if (!this.disposed) this.buildMipmaps();
    this.failed = failed.length > 0;
    quad.dispose();
  }

  private buildMipmaps(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    for (const target of this.data ? [this.color, this.data] : [this.color]) {
      const handle = (this.renderer.properties.get(target.texture) as { __webglTexture?: WebGLTexture }).__webglTexture;
      if (!handle) continue;
      this.renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, handle);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      this.renderer.state.unbindTexture();
    }
  }

  private withTarget(job: () => void): void {
    const r = this.renderer;
    const target = r.getRenderTarget();
    const layer = r.getActiveCubeFace();
    const clear = r.getClearColor(new THREE.Color());
    const alpha = r.getClearAlpha();
    const auto = r.autoClear;
    r.autoClear = false;
    offscreen(r, job);
    r.autoClear = auto;
    r.setClearColor(clear, alpha);
    r.setRenderTarget(target, layer);
  }
}
