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

export function connectionHints(): ConnectionHints | undefined {
  return (globalThis.navigator as (Navigator & { connection?: ConnectionHints }) | undefined)
    ?.connection;
}

/** 本文を読み切ってキャッシュへ入れる。失敗しても出撃時に取り直すので黙って捨てる。 */
export async function fetchIntoCache(url: string, cache: RequestCache = 'force-cache'): Promise<void> {
  try {
    const response = await fetch(url, { cache, priority: 'low' });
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
