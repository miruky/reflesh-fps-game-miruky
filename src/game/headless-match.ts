// テスト専用。画面も音も無い所で、本物の Match を動かす(製品からは読み込まない)
import type * as THREE from 'three';
import type { SoundKit } from '../core/audio';
import { Input } from '../core/input';
import { DEFAULT_SETTINGS } from '../core/settings';
import type { Match } from './match';
import type { MatchConfig } from './match-types';

export const TICK_S = 1 / 60;

/** 何を呼んでも何も起きない置物。数として読まれたら 0 */
function inert(own: Record<PropertyKey, unknown> = {}): unknown {
  const it: unknown = new Proxy(function () {}, {
    get(_t, key) {
      if (key in own) return own[key];
      if (key === Symbol.toPrimitive) return () => 0;
      if (key === Symbol.iterator) return function* () {};
      return key === 'then' ? undefined : it;
    },
    set(_t, key, value) {
      own[key] = value;
      return true;
    },
    apply: () => it,
    construct: () => it as object,
    has: () => true,
  });
  return it;
}

const pixels = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray((w * h * 4) | 0) });

function element(tag: string): unknown {
  const ctx = inert({
    createImageData: (w: number, h: number) => pixels(w, h),
    getImageData: (_x: number, _y: number, w: number, h: number) => pixels(w, h),
    measureText: () => ({ width: 10 }),
  });
  return inert({
    tagName: tag, width: 1, height: 1, children: [], isConnected: false,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
    querySelector: () => null, querySelectorAll: () => [], getAttribute: () => null, toDataURL: () => '',
    getBoundingClientRect: () => ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
  });
}

/** Match が触る DOM の代わりを置く。テストの先頭で1回呼ぶ */
export function installHeadlessDom(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (g.document) return;
  const store = new Map<string, string>();
  g.document = {
    createElement: element, createElementNS: (_ns: string, tag: string) => element(tag),
    documentElement: element('html'), body: element('body'), head: element('head'),
    addEventListener() {}, removeEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
    hidden: false, visibilityState: 'visible', pointerLockElement: null, fonts: { load: async () => [] },
  };
  g.window = globalThis;
  g.self = globalThis;
  g.addEventListener = g.removeEventListener = g.dispatchEvent = () => {};
  g.location = { search: '', href: 'http://localhost/', hash: '', pathname: '/' };
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
  };
  g.fetch = async () => {
    throw new Error('offline');
  };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => {};
  g.ImageData = class {
    constructor(readonly data: unknown, readonly width: number, readonly height = 0) {}
  };
  g.Image = class {
    addEventListener() {}
  };
  g.OffscreenCanvas = class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      return inert();
    }
  };
}

function renderer(): THREE.WebGLRenderer {
  return inert({
    capabilities: { isWebGL2: true, maxTextures: 16, maxTextureSize: 8192, maxSamples: 4, getMaxAnisotropy: () => 1, precision: 'highp' },
    domElement: element('canvas'),
    getPixelRatio: () => 1,
    getSize: (v: THREE.Vector2) => v.set(1280, 720),
    getDrawingBufferSize: (v: THREE.Vector2) => v.set(1280, 720),
    shadowMap: { enabled: true, type: 2, autoUpdate: true },
    info: { render: {}, memory: {}, programs: [] },
    extensions: { has: () => true, get: () => ({}) },
  }) as THREE.WebGLRenderer;
}

export interface HeadlessMatch {
  readonly match: Match;
  readonly input: Input;
  /** キーを押す / 離す(KeyW など) */
  key(code: string, down: boolean): void;
  /** n ティック進める。決着したら止まる */
  run(ticks: number, each?: (tick: number) => void): void;
}

/** 本物の試合を作る。画質は low(ボット16体まで) */
export async function headlessMatch(config: MatchConfig): Promise<HeadlessMatch> {
  installHeadlessDom();
  const [{ Match }, { loadPhysics }] = await Promise.all([import('./match'), import('./physics-world')]);
  await loadPhysics();
  const input = new Input();
  const settings = { ...structuredClone(DEFAULT_SETTINGS), graphicsQuality: 'low' as const };
  const match = new Match(config, settings, input, inert() as SoundKit, 16 / 9, renderer(), new Set());
  const keys = input as unknown as { down: Set<string>; pressed: Set<string>; released: Set<string> };
  return {
    match,
    input,
    key(code, down) {
      if (down && !keys.down.has(code)) {
        keys.down.add(code);
        keys.pressed.add(code);
      } else if (!down && keys.down.delete(code)) keys.released.add(code);
    },
    run(ticks, each) {
      for (let i = 0; i < ticks && !match.over; i += 1) {
        each?.(i);
        match.update(TICK_S);
        match.frame(TICK_S, true);
        match.snapshot();
        input.endTick();
        input.endFrame();
      }
    },
  };
}
