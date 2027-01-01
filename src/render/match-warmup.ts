// 出撃で必ず使う素材を、タイトルやメニューで待っている間に取っておく。
// ここではキャッシュへ入れるだけで、展開や生成は試合側がする(順番や中身は変わらない)。
import { preloadModules } from '../core/prefetch';
import type { GraphicsQuality } from '../core/settings';

export interface MatchIntent {
  readonly stageId: string;
  readonly mode: string;
}

const done = new Set<string>();

function once(key: string, job: () => Promise<void>): Promise<void> {
  if (done.has(key)) return Promise.resolve();
  done.add(key);
  // モジュールの取得に失敗した時は、次の機会にもう一度試す
  return job().catch(() => void done.delete(key));
}

/** 試合の3D素材。条件は Match が実際に読むものに合わせる。 */
export async function warmMatchAssets(intent: MatchIntent, tier: GraphicsQuality): Promise<void> {
  if (tier === 'low') return;
  const jobs = [
    once(`stage:${tier}:${intent.stageId}`, async () => {
      const { prefetchStageAssets } = await import('./aaa-asset-pipeline');
      await prefetchStageAssets(intent.stageId, tier);
    }),
  ];
  if (intent.mode !== 'zombie' && intent.mode !== 'training') {
    jobs.push(
      once('enemies', async () => {
        const { prefetchEnemyAssets } = await import('./enemy-asset-pipeline');
        await prefetchEnemyAssets();
      }),
    );
  }
  await Promise.all(jobs);
}

/** 試合の本体(match と物理)。ビルド時に index.html へ書いた一覧を使う。開発中は空。 */
export function warmRuntimeModules(doc: Document = document): void {
  const list = doc.querySelector<HTMLMetaElement>('meta[name="hibana-runtime-chunks"]')?.content;
  if (!list) return;
  preloadModules(
    list.split(' ').map((file) => `${import.meta.env.BASE_URL}${file}`),
    doc,
  );
}

/** 空き時間に step を少しずつ呼び、true が返ったら終える。 */
export function runWhenIdle(step: (budgetMs: number) => boolean): void {
  const next = (): void => {
    const run = (remaining: number): void => {
      if (!step(Math.min(8, Math.max(4, remaining)))) next();
    };
    if (typeof requestIdleCallback === 'function') {
      requestIdleCallback((deadline) => run(deadline.timeRemaining()), { timeout: 500 });
    } else {
      setTimeout(() => run(8), 16);
    }
  };
  next();
}
