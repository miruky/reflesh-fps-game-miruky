import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// 出撃で読むチャンクの一覧を index.html に書く。名前にハッシュが付くので、タイトルで待つ間の
// 先読み(src/render/match-warmup.ts)はこの一覧を使う
const RUNTIME_ROOTS = /(game\/match\.ts|gltf-runtime\.js|enemy-asset-pipeline\.ts)$/;
function runtimeChunkList(): Plugin {
  return {
    name: 'hibana:runtime-chunk-list',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        if (!bundle) return;
        const chunks = Object.values(bundle).flatMap((out) => (out.type === 'chunk' ? [out] : []));
        const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
        const collect = (name: string, into: Set<string>): Set<string> => {
          if (!into.has(name)) {
            into.add(name);
            for (const dep of byName.get(name)?.imports ?? []) collect(dep, into);
          }
          return into;
        };
        const atBoot = new Set<string>();
        for (const chunk of chunks) if (chunk.isEntry) collect(chunk.fileName, atBoot);
        const runtime = new Set<string>();
        for (const chunk of chunks) {
          if (RUNTIME_ROOTS.test(chunk.facadeModuleId ?? '')) collect(chunk.fileName, runtime);
        }
        const content = [...runtime].filter((name) => !atBoot.has(name)).join(' ');
        return [{ tag: 'meta', attrs: { name: 'hibana-runtime-chunks', content }, injectTo: 'head' }];
      },
    },
  };
}

export default defineConfig({
  base: process.env.HIBANA_BASE ?? '/',
  plugins: [runtimeChunkList()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // 物理エンジンと3Dライブラリは重いので別チャンクへ切り出す。
        // Vite 8(rolldown)では manualChunks は関数で指定する。
        manualChunks(id) {
          if (id.includes('@dimforge/rapier3d-compat')) return 'rapier';
          // glTF/KTX2/Draco/Meshoptはmanifestに高密度assetがある時だけ動的ロードする。
          // 汎用three chunkへ吸収するとasset 0件でも約150KB増えるため、専用chunkへ隔離。
          if (
            id.includes('node_modules/three/examples/jsm/loaders/GLTFLoader') ||
            id.includes('node_modules/three/examples/jsm/loaders/KTX2Loader') ||
            id.includes('node_modules/three/examples/jsm/loaders/DRACOLoader') ||
            id.includes('node_modules/three/examples/jsm/libs/meshopt_decoder') ||
            id.includes('node_modules/three/examples/jsm/libs/zstddec') ||
            id.includes('node_modules/three/examples/jsm/utils/SkeletonUtils') ||
            id.includes('node_modules/three/examples/jsm/utils/WorkerPool') ||
            id.includes('node_modules/three/examples/jsm/math/ColorSpaces')
          ) return 'three-assets';
          if (id.includes('node_modules/three')) return 'three';
        },
      },
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // 31面ぶんの生成や経路を通しで調べる検査があり、遅い検査機でも時間切れにしない
    testTimeout: 30_000,
  },
});
