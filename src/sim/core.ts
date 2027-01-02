import { WASM_BASE64 } from './sim-core.wasm';

/** native/sim-core の関数。数だけをやり取りし、返り値の -1 は「無し」 */
export interface SimCore {
  readonly memory: WebAssembly.Memory;
  io_ptr(): number;
  skip_ptr(): number;
  world_new(): number;
  world_free(w: number): void;
  body_new(w: number, moves: number, x: number, y: number, z: number, cos: number, sin: number): number;
  body_set(w: number, body: number, x: number, y: number, z: number, cos: number, sin: number): void;
  body_remove(w: number, body: number): void;
  col_new(
    w: number, body: number, round: number, hx: number, hy: number, hz: number, r: number,
    ox: number, oy: number, oz: number, groups: number,
  ): number;
  col_remove(w: number, col: number): void;
  col_reshape(w: number, col: number, hy: number, ox: number, oy: number, oz: number): void;
  col_enable(w: number, col: number, on: number): void;
  col_groups(w: number, col: number, groups: number): void;
  step_begin(w: number): void;
  step_bodies(w: number, n: number): void;
  crowd_join(w: number, col: number, anchored: number): void;
  crowd_settle(w: number): number;
  ray(
    w: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number,
    flags: number, groups: number, notCol: number, notBody: number, skips: number,
  ): number;
  ray_any(
    w: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number,
    flags: number, groups: number, notCol: number, notBody: number,
  ): number;
  walk_by(
    w: number, col: number, x: number, y: number, z: number, gap: number, stepH: number, stepW: number, snap: number,
    flags: number, groups: number,
  ): number;
  overlap(
    w: number, round: number, hx: number, hy: number, hz: number, r: number, x: number, y: number, z: number,
    flags: number, groups: number, notCol: number, notBody: number, skips: number,
  ): number;
  nearest(
    w: number, x: number, y: number, z: number,
    flags: number, groups: number, notCol: number, notBody: number, skips: number,
  ): number;
}

const IO_LEN = 4096; // lib.rs の IO_LEN、SKIP_LEN と同じ
export const SKIP_LEN = 1024;

export let core!: SimCore;
/** 結果と、まとめて渡す値 */
export let io!: Float64Array;
/** 述語が断った物の番号 */
export let skip!: Uint32Array;

/**
 * wasm の記憶域が伸びると古い窓は長さ0になる。物を足す時だけでなく、問い合わせの中で木を
 * 組み直した時にも伸びるので、io と skip を読み書きする前に必ず呼ぶ。
 */
export function refreshViews(): void {
  if (io?.length) return;
  io = new Float64Array(core.memory.buffer, core.io_ptr(), IO_LEN);
  skip = new Uint32Array(core.memory.buffer, core.skip_ptr(), SKIP_LEN);
}

let loading: Promise<void> | null = null;

/** 計算を使えるようにする。SIMD の無い古いブラウザでは失敗する */
export function init(): Promise<void> {
  loading ??= (async () => {
    const bytes = Uint8Array.from(atob(WASM_BASE64), (c) => c.charCodeAt(0));
    const { instance } = await WebAssembly.instantiate(bytes);
    core = instance.exports as unknown as SimCore;
    refreshViews();
  })();
  return loading;
}
