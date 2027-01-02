/** Blender で作った小物の形(tools/blender/world_props)を読む。並びは build.py と対 */

/** 頂点の先頭、頂点の数、番号の先頭、番号の数 */
export type PropPart = readonly [number, number, number, number];

export interface PropModule {
  readonly name: string;
  /** 位置の1目盛り(m) */
  readonly q: number;
  readonly lo: readonly [number, number, number];
  readonly hi: readonly [number, number, number];
  /** 引き伸ばす時に太さを保つ端の幅。0 の軸は全体を伸ばす */
  readonly slice: readonly [number, number, number];
  /** 近景、遠景、近景の葉、遠景の葉 */
  readonly parts: readonly [PropPart, PropPart, PropPart, PropPart];
}

interface Header {
  readonly version: number;
  readonly layers: readonly string[];
  readonly metres: readonly number[];
  readonly means: readonly number[];
  readonly stride: number;
  readonly vertices: number;
  readonly indices: number;
  readonly modules: Record<string, Omit<PropModule, 'name'>>;
}

export interface PropLibrary {
  readonly layers: readonly string[];
  /** 模様1回分の長さ(m) */
  readonly metres: readonly number[];
  /** 平均の明るさ(リニア)。塗り分ける色をこれで割る */
  readonly means: readonly number[];
  readonly modules: ReadonlyMap<string, PropModule>;
  /** 20バイトずつの頂点を、幅の違う3つの見方で読む */
  readonly s16: Int16Array;
  readonly u8: Uint8Array;
  readonly s8: Int8Array;
  readonly index: Uint16Array;
}

export const VERTEX_BYTES = 20;

export function parsePropLibrary(buffer: ArrayBuffer): PropLibrary {
  const size = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, size))) as Header;
  if (head.version !== 1 || head.stride !== VERTEX_BYTES) throw new Error('小物の形の版が合わない');
  const at = 4 + size;
  const bytes = head.vertices * VERTEX_BYTES;
  return {
    layers: head.layers,
    metres: head.metres,
    means: head.means,
    modules: new Map(Object.entries(head.modules).map(([name, m]) => [name, { name, ...m }])),
    s16: new Int16Array(buffer, at, bytes / 2),
    u8: new Uint8Array(buffer, at, bytes),
    s8: new Int8Array(buffer, at, bytes),
    index: new Uint16Array(buffer, at + bytes, head.indices),
  };
}

export const PROP_ASSET_DIR = 'assets/world/props/';
export const PROP_FILES = [
  'props.bin',
  ...[0, 1, 2].flatMap((i) => [`props-color-${i}.webp`, `props-relief-${i}.webp`]),
  'leaves.webp', 'decals.webp',
] as const;

export function propUrl(name: string): string {
  return `${import.meta.env.BASE_URL}${PROP_ASSET_DIR}${name}`;
}

let shared: Promise<PropLibrary> | null = null;

/** 形は試合をまたいで同じなので、1回だけ読んで持っておく */
export function loadPropLibrary(): Promise<PropLibrary> {
  shared ??= (async () => {
    const response = await fetch(propUrl('props.bin'));
    if (!response.ok || !response.body) throw new Error(`props.bin: ${response.status}`);
    const plain = response.body.pipeThrough(new DecompressionStream('gzip'));
    return parsePropLibrary(await new Response(plain).arrayBuffer());
  })().catch((error: unknown) => {
    shared = null;
    throw error;
  });
  return shared;
}
