// 3Dの格納庫が出るまで敷いておく静止画(public/assets/lobby/poster-title, poster-hub.webp、1600x670)と、
// リンクを共有した時の絵(public/og.jpg、1200x630)を撮る。格納庫、兵士、銃、題字を変えたら実行する。
//   node tools/capture/lobby-stills.mjs [--only=posters|og]
import path from 'node:path';
import { writeFileSync } from 'node:fs';
import { installEncoder, option, ROOT, saveDataUrl, withGame } from './harness.mjs';

const only = option('only');

if (only !== 'og')
  await withGame(async (page) => {
    await installEncoder(page);
    const urls = await page.evaluate(async () => {
      window.__hb.loop.stop();
      const { Lobby } = await import('/src/render/lobby/lobby.ts');
      const lobby = new Lobby(window.__hb.renderer, { tier: 'high', reducedMotion: () => true });
      lobby.setHold({ weaponId: 'kaede-ar', attachments: [], camo: null });
      await lobby.start();
      const source = window.__hb.renderer.domElement;
      const out = document.createElement('canvas');
      out.width = 1600;
      out.height = Math.round((1600 * source.height) / source.width);
      const g = out.getContext('2d');
      g.imageSmoothingQuality = 'high';
      return ['title', 'hub'].map((view) => {
        lobby.setView(view, true);
        for (let i = 0; i < 40; i += 1) lobby.frame(0.05);
        g.drawImage(source, 0, 0, out.width, out.height);
        return window.__encode(out, { quality: 0.8, limit: 60 * 1024 });
      });
    });
    ['title', 'hub'].forEach((view, i) => saveDataUrl(path.join(ROOT, `public/assets/lobby/poster-${view}.webp`), urls[i]));
  }, { width: 2560, height: 1072 });

if (only !== 'posters')
  await withGame(async (page) => {
    await page.waitForFunction(() => document.querySelector('.m-live'), null, { timeout: 30_000 });
    await page.addStyleTag({ content: '.m-title-go { visibility: hidden !important; }' });
    await page.waitForTimeout(1200);
    const file = path.join(ROOT, 'public/og.jpg');
    const bytes = await page.screenshot({ type: 'jpeg', quality: 86 });
    writeFileSync(file, bytes);
    console.log('public/og.jpg', `${(bytes.length / 1024).toFixed(0)}KB`);
  }, { width: 1200, height: 630 });
