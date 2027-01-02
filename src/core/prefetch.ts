// 出撃で必ず取りに行くものを、タイトルやメニューの待ち時間に取っておくための小道具。
// 取った本体はHTTPキャッシュに入り、出撃時の同じURLの取得がそれを使う。

export interface ConnectionHints {
  readonly saveData?: boolean;
  readonly effectiveType?: string;
}

/** 節約設定や遅い回線では、頼まれていない通信をしない。 */
export function allowsPrefetch(hints: ConnectionHints | undefined): boolean {
  return !hints?.saveData && !/[23]g/.test(hints?.effectiveType ?? '');
}

/**
 * 画面に出す物は、遅い回線でも読む。
 * effectiveType は見積もりで、機械が混んでいるだけで 3g に落ちるため、節約設定と 2g の時だけ止める。
 */
export function allowsBackdrop(hints: ConnectionHints | undefined): boolean {
  return !hints?.saveData && !/2g/.test(hints?.effectiveType ?? '');
}

export function connectionHints(): ConnectionHints | undefined {
  return (globalThis.navigator as (Navigator & { connection?: ConnectionHints }) | undefined)
    ?.connection;
}

/**
 * 本文を読み切ってキャッシュへ入れる。失敗しても出撃時に取り直すので黙って捨てる。
 * 素材の取得に force-cache は使わない。期限の切れた古い控えも使い、公開し直した中身が届かなくなる
 */
export async function fetchIntoCache(url: string): Promise<void> {
  try {
    const response = await fetch(url, { priority: 'low' });
    if (response.ok) await response.arrayBuffer();
  } catch {
    // 通信できなければ何もしない
  }
}

/** import() より前にモジュールを取って解析しておく。実行はしない。 */
export function preloadModules(hrefs: readonly string[], doc: Document = document): void {
  for (const href of hrefs) {
    if (doc.head.querySelector(`link[href="${href}"]`)) continue;
    const link = doc.createElement('link');
    link.rel = 'modulepreload';
    link.crossOrigin = '';
    link.href = href;
    doc.head.appendChild(link);
  }
}

// メニューで取った画像の中身。最後に選んだ場所の分だけ持ち、出撃で読み出しを待たずに展開を始める
let heldFor = '';
const held = new Map<string, Promise<Blob>>();

async function fetchBlob(url: string, priority: RequestPriority = 'auto'): Promise<Blob> {
  const response = await fetch(url, { priority });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.blob();
}

/** 画像の中身を取って持っておく。group が変わったら前の分は捨てる。失敗した物は出撃時に取り直す */
export async function holdImages(group: string, urls: readonly string[]): Promise<void> {
  if (heldFor !== group) held.clear();
  heldFor = group;
  await Promise.all(urls.map((url) => {
    let job = held.get(url);
    if (!job) {
      job = fetchBlob(url, 'low');
      held.set(url, job);
      job.catch(() => held.delete(url));
    }
    return job.then(() => undefined, () => undefined);
  }));
}

const keyOf = (url: string, options: ImageBitmapOptions): string => `${url}|${options.resizeWidth ?? ''}`;
const decode = async (url: string, options: ImageBitmapOptions): Promise<ImageBitmap> =>
  createImageBitmap(await (held.get(url) ?? fetchBlob(url)), options);
const ahead = new Map<string, Promise<ImageBitmap>>();

/** 出撃を押した時に呼ぶ。試合を組み立てて主スレッドが塞がっている間に、裏で展開を進める */
export function decodeAhead(images: readonly (readonly [url: string, options: ImageBitmapOptions])[]): void {
  dropDecoded();
  for (const [url, options] of images) {
    const job = decode(url, options);
    job.catch(() => undefined);
    ahead.set(keyOf(url, options), job);
  }
}

/** 展開済みなら受け取り、無ければここで読む */
export function takeBitmap(url: string, options: ImageBitmapOptions): Promise<ImageBitmap> {
  const key = keyOf(url, options);
  const job = ahead.get(key);
  if (!job) return decode(url, options);
  ahead.delete(key);
  return job.catch(() => decode(url, options));
}

/** 使われなかった分を捨てる */
export function dropDecoded(): void {
  for (const job of ahead.values()) void job.then((bitmap) => bitmap.close(), () => undefined);
  ahead.clear();
}
