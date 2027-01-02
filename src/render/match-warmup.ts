// 出撃で必ず使う素材を、タイトルやメニューで待っている間に取っておく。
// ここではキャッシュへ入れるだけで、展開や生成は試合側がする(順番や中身は変わらない)。
import { fetchIntoCache, preloadModules } from '../core/prefetch';
import type * as THREE from 'three';
import type { GraphicsQuality } from '../core/settings';
import type { MatchConfig } from '../game/match-types';

export interface MatchIntent {
  readonly stageId: string;
  readonly mode: string;
  /** 持っていく武器。分からない時は銃を先に取らない */
  readonly weapons?: readonly string[];
  readonly attachments?: readonly string[];
}

const done = new Set<string>();

function once(key: string, job: () => Promise<void>): Promise<void> {
  if (done.has(key)) return Promise.resolve();
  done.add(key);
  // モジュールの取得に失敗した時は、次の機会にもう一度試す
  return job().catch(() => void done.delete(key));
}

/** 出撃の準備の最初に使う小さなシェーダー。場面のシェーダーと重ならないよう、メニューのうちに作る */
export async function warmStagePrograms(renderer: THREE.WebGLRenderer): Promise<void> {
  await once('programs', async () => void (await (await import('./world/stage-look')).requestStagePrograms(renderer)));
}

export interface GpuWarmOptions {
  readonly renderer: THREE.WebGLRenderer;
  readonly tier: GraphicsQuality;
  readonly reduceMotion: boolean;
  readonly pcss: boolean;
  /** 出撃が始まったら true */
  stopped(): boolean;
}

let warming: Promise<void> | null = null;

/** 選んでいる場所の画像をGPUへ送り、試合のシェーダーを作っておく。素材を取り終えてから呼ぶ */
export async function warmMatchGpu(intent: MatchIntent, options: GpuWarmOptions): Promise<void> {
  // 選び直しが続いても、前の分が終わってから次を始める
  await warming;
  if (options.stopped()) return;
  const { renderer, tier } = options;
  const run = async (): Promise<void> => {
    const look = await import('./world/stage-look');
    await look.requestStagePrograms(renderer);
    if (options.stopped()) return;
    await look.warmStageLook(renderer, { id: intent.stageId }, tier);
    const [{ createProgramSamples, reachableCamos }, { loadProfile }, fx, emperor, { idleTurn }, { warmMatchPrograms }] = await Promise.all([
      import('../game/program-samples'), import('../core/profile'), import('./fx/atlas'), import('./emperor/atlas'),
      import('../core/idle-build'), import('./world/program-warmup'),
    ]);
    while (!(fx.prewarmFxAtlas(4) && emperor.prewarmEmperorAtlas(4))) await idleTurn();
    const [primaryId = '', secondaryId] = intent.weapons ?? [];
    const camos = reachableCamos({ mode: intent.mode as MatchConfig['mode'], primaryId, secondaryId }, loadProfile());
    const key = ['gpu', tier, options.reduceMotion, intent.stageId, ...camos].join(':');
    if (done.has(key)) return;
    const samples = createProgramSamples(camos);
    await warmMatchPrograms({ ...options, stage: { id: intent.stageId }, samples: samples.root });
    samples.dispose();
    if (!options.stopped()) done.add(key);
  };
  // 失敗しても、出撃の時に作られる
  const job = run().catch((error: unknown) => console.warn('試合の用意を先に済ませられなかった', error));
  warming = job;
  await job;
  if (warming === job) warming = null;
}

/** 出撃を押した直後に、ステージの画像の展開を始める */
export async function decodeMatchAssets(renderer: THREE.WebGLRenderer, stageId: string, tier: GraphicsQuality): Promise<void> {
  (await import('./world/stage-look')).decodeStageLook(renderer, { id: stageId }, tier);
}

/** 試合の3D素材。条件は Match が実際に読むものに合わせる。 */
export async function warmMatchAssets(intent: MatchIntent, tier: GraphicsQuality): Promise<void> {
  const jobs: Promise<void>[] = [
    once(`stage:${tier}:${intent.stageId}`, async () => {
      const { prefetchStageLook } = await import('./world/stage-look');
      await prefetchStageLook({ id: intent.stageId }, tier);
    }),
    once(`keyart:${intent.stageId}`, async () => {
      const { stagePhoto } = await import('../ui2/kit');
      await fetchIntoCache(stagePhoto(intent.stageId));
    }),
    once('hud-guns', () => fetchIntoCache(`${import.meta.env.BASE_URL}assets/hud/guns.webp`)),
    once('props', async () => {
      const { loadPropLibrary } = await import('./world/props-library');
      await loadPropLibrary();
    }),
    once(`prop-sheets:${tier === 'low'}`, async () => {
      const { PROP_FILES, propUrl } = await import('./world/props-library');
      const sheets = PROP_FILES.filter((name) => name.endsWith('.webp') && !(tier === 'low' && name.includes('relief')));
      await Promise.all(sheets.map((name) => fetchIntoCache(propUrl(name))));
    }),
  ];
  if (intent.mode !== 'zombie') {
    jobs.push(
      once('enemies', async () => {
        const { prefetchEnemyAssets } = await import('./enemy-asset-pipeline');
        await prefetchEnemyAssets();
      }),
    );
  }
  if (intent.weapons?.length) jobs.push(warmGuns(intent.weapons, intent.attachments ?? []));
  await Promise.all(jobs);
}

/** 持っていく銃のモデル。取った物は gun-assets が覚えているので、選び直しても重ねて取らない */
async function warmGuns(weapons: readonly string[], attachments: readonly string[]): Promise<void> {
  try {
    const [{ WEAPON_DEFS }, { resolveModelKey }, guns] = await Promise.all([
      import('../game/weapons'), import('./viewmodel'), import('./gun-assets'),
    ]);
    // 素手はどの装備でも抜ける
    const keys: string[] = [...weapons, 'fists'].flatMap((id) => (WEAPON_DEFS[id] ? [resolveModelKey(WEAPON_DEFS[id])] : []));
    if (attachments.length > 0) keys.push(guns.ATTACHMENT_MODEL);
    await guns.prefetchGunModels(keys);
  } catch {
    // 出撃時に取り直す
  }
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
