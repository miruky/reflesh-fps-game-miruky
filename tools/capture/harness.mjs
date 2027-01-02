// 画面用の絵を、実際のゲームから焼く道具の土台。手元のソースをそのまま配り、ページ内から match や renderer に触れるようにする。
// 手元の Chrome を使う(PW_CHANNEL で変えられる)。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { installSilentAudio, SILENT_BROWSER_ARGS } from '../../e2e/silence-audio.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const HOOK = `
;globalThis.__hb = {
  get match() { return match; }, get mode() { return mode; }, get launching() { return launching; },
  settings, profile, menu, renderer, loop, startMatch, callbacks: menuCallbacks,
};`;

export const option = (name, fallback = '') =>
  (process.argv.find((a) => a.startsWith(`--${name}=`)) ?? '').slice(name.length + 3) || fallback;

let quitting;
/** ゲームを開いて fn に渡し、終わったら全部閉じる */
export async function withGame(fn, { width = 1600, height = 900, settings = {}, profile = null } = {}) {
  clearTimeout(quitting);
  // 変換結果の置き場を分ける。いつもの開発サーバや、並べて走らせた別の道具の物を書き換えない
  const cacheDir = mkdtempSync(path.join(tmpdir(), 'reflesh-capture-'));
  const server = await createServer({
    root: ROOT,
    cacheDir,
    logLevel: 'error',
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null },
    plugins: [{ name: 'capture-hook', enforce: 'pre', transform: (code, id) => (id.split('?')[0].endsWith('/src/main.ts') ? code + HOOK : undefined) }],
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      channel: process.env.PW_CHANNEL ?? 'chrome',
      headless: true,
      args: ['--use-angle=metal', '--ignore-gpu-blocklist', '--enable-gpu', '--disable-renderer-backgrounding', ...SILENT_BROWSER_ARGS],
    });
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(installSilentAudio);
    await context.addInitScript(({ settings, profile }) => {
      Element.prototype.requestPointerLock = () => Promise.resolve();
      localStorage.setItem('hibana.settings.v1', JSON.stringify(settings));
      if (profile) localStorage.setItem('hibana.profile.v1', JSON.stringify(profile));
    }, { settings: { graphicsQuality: 'high', ...settings }, profile });
    const page = await context.newPage();
    page.on('pageerror', (error) => console.error('ページのエラー:', error.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.__hb, null, { timeout: 60_000 });
    await fn(page);
  } finally {
    await browser?.close();
    // Vite は変換の途中だと閉じ終わらないことがある。待ち続けず、最後は自分で終わる
    const limit = new Promise((done) => setTimeout(done, 3000));
    await Promise.race([server.close(), limit]);
    rmSync(cacheDir, { recursive: true, force: true });
    // 続けてもう1度 withGame を呼ぶ道具があるので、次が始まったら取り消す
    quitting = setTimeout(() => process.exit(), 500).unref();
  }
}

/** ページ内の canvas を WebP にして返す関数を、ページに置く。limit を超えたら質を下げる */
export const installEncoder = (page) =>
  page.evaluate(() => {
    window.__encode = (canvas, { type = 'image/webp', quality = 0.86, limit = Infinity } = {}) => {
      for (let q = quality; ; q -= 0.03) {
        const url = canvas.toDataURL(type, q);
        if ((url.length - url.indexOf(',')) * 0.75 <= limit || q < 0.35) return url;
      }
    };
  });

export function saveDataUrl(file, url) {
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  console.log(path.relative(ROOT, file), `${(bytes.length / 1024).toFixed(0)}KB`);
}
