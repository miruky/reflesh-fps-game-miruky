// 試合中と結果に出す武器の影絵(public/assets/hud/guns.webp)を、今の銃の形から焼き直す。銃の形を変えたら実行する。
//   node tools/capture/hud-guns.mjs
// 1コマ 192x64、6列。並びは src/game/weapons.ts の順。src/ui2/hud/guns.ts の SHEET(コマの番号と幅)も書き換える。
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installEncoder, ROOT, saveDataUrl, withGame } from './harness.mjs';

await withGame(async (page) => {
  await installEncoder(page);
  await page.waitForFunction(() => window.__hb.menu.scene?.sprites, null, { timeout: 30_000 });
  const { url, sheet, missing } = await page.evaluate(async () => {
    const { WEAPON_DEFS } = await import('/src/game/weapons.ts');
    const { sprites } = window.__hb.menu.scene;
    const [W, H, COLS] = [192, 64, 6];
    const ids = Object.keys(WEAPON_DEFS);
    const out = document.createElement('canvas');
    out.width = W * COLS;
    out.height = H * Math.ceil(ids.length / COLS);
    const g = out.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const sheet = [];
    const missing = [];
    for (const id of ids) {
      const pic = await sprites.get(id);
      if (!pic) {
        missing.push(id);
        continue;
      }
      const image = pic.getContext('2d').getImageData(0, 0, pic.width, pic.height);
      const px = image.data;
      // 照門の発光点のように本体から離れた小さな点は、影絵ではごみに見えるので消す
      const seen = new Uint8Array(pic.width * pic.height);
      for (let at = 0; at < seen.length; at += 1) {
        if (seen[at] || px[at * 4 + 3] < 20) continue;
        const part = [at];
        seen[at] = 1;
        for (let n = 0; n < part.length; n += 1) {
          const [x, y] = [part[n] % pic.width, Math.floor(part[n] / pic.width)];
          for (let j = Math.max(0, y - 1); j <= Math.min(pic.height - 1, y + 1); j += 1)
            for (let i = Math.max(0, x - 1); i <= Math.min(pic.width - 1, x + 1); i += 1) {
              const next = j * pic.width + i;
              if (seen[next] || px[next * 4 + 3] < 20) continue;
              seen[next] = 1;
              part.push(next);
            }
        }
        if (part.length < 40) for (const k of part) px[k * 4 + 3] = 0;
      }
      let [x0, x1, y0, y1] = [pic.width, 0, pic.height, 0];
      for (let y = 0; y < pic.height; y += 1)
        for (let x = 0; x < pic.width; x += 1)
          if (px[(y * pic.width + x) * 4 + 3] > 60) {
            x0 = Math.min(x0, x);
            x1 = Math.max(x1, x);
            y0 = Math.min(y0, y);
            y1 = Math.max(y1, y);
          }
      for (let k = 0; k < px.length; k += 4) {
        px[k] = px[k + 1] = px[k + 2] = 255;
        px[k + 3] = Math.min(255, px[k + 3] * 1.6);
      }
      const white = document.createElement('canvas');
      white.width = pic.width;
      white.height = pic.height;
      white.getContext('2d').putImageData(image, 0, 0);
      const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
      // 拳銃が長物と同じ長さに見えないよう、拡大には上限を置く
      const k = Math.min((W - 4) / w, (H - 4) / h, 0.62);
      const i = sheet.length;
      g.drawImage(white, x0, y0, w, h, (i % COLS) * W + 2, Math.floor(i / COLS) * H + (H - h * k) / 2, w * k, h * k);
      sheet.push([id, Math.round(w * k + 4)]);
    }
    return { url: window.__encode(out, { quality: 0.9 }), sheet, missing };
  });
  if (missing.length) throw new Error(`絵にできない武器: ${missing.join(', ')}`);
  saveDataUrl(path.join(ROOT, 'public/assets/hud/guns.webp'), url);

  const file = path.join(ROOT, 'src/ui2/hud/guns.ts');
  const source = readFileSync(file, 'utf8');
  const rows = [];
  for (let i = 0; i < sheet.length; i += 6) {
    rows.push(`  ${sheet.slice(i, i + 6).map(([id, width], k) => `${/^\w+$/.test(id) ? id : `'${id}'`}: [${i + k}, ${width}]`).join(', ')},`);
  }
  const next = source.replace(/(const SHEET: [^=]+= \{\n)[\s\S]*?(\n\};)/, (_, head, tail) => head + rows.join('\n') + tail);
  if (next === source) console.log('SHEET は変わらない');
  else writeFileSync(file, next);
}, { width: 1280, height: 720 });
