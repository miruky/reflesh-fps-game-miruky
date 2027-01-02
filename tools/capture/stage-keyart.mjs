// ステージの選択と読み込みに出す絵を、実際のステージから撮る。
//   node tools/capture/stage-keyart.mjs [--stages=souko,z01] [--out=フォルダ]
//   node tools/capture/stage-keyart.mjs --pick --out=フォルダ [--stages=…]   … 置き場所の候補を1枚に並べて出す
// 置き場所は stage-views.json の [x, y, z, yaw, pitch, fov](m と度。fov は縦の画角)。ステージを作り直したら撮り直す。
// 大きい絵は 1600x900 で200KB以下、見出し用は 480x270。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { installEncoder, option, ROOT, saveDataUrl, withGame } from './harness.mjs';

const VIEWS = Object.fromEntries(
  Object.entries(JSON.parse(readFileSync(new URL('./stage-views.json', import.meta.url), 'utf8'))).map(([id, [x, y, z, yaw, pitch, fov]]) => [id, { x, y, z, yaw, pitch, fov }]),
);
const pick = process.argv.includes('--pick');
const out = path.resolve(option('out', path.join(ROOT, 'public/assets/stage-keyart')));
const only = option('stages').split(',').filter(Boolean);

await withGame(
  async (page) => {
    await installEncoder(page);
    const ids = await page.evaluate(async () => (await import('/src/game/stages.ts')).STAGES.map((s) => s.id));
    for (const id of ids.filter((s) => only.length === 0 || only.includes(s))) {
      if (!pick && !VIEWS[id]) continue;
      await page.evaluate((stageId) => {
        window.__hb.startMatch({ stageId, mode: stageId.startsWith('z') ? 'zombie' : 'tdm', primaryId: 'kaede-ar', attachments: [], grenade: 'frag', difficulty: 'normal', secondaryId: 'suzume' });
      }, id);
      await page.waitForFunction(() => window.__hb.mode === 'playing' && !window.__hb.launching && window.__hb.match, null, { timeout: 90_000 });
      // 遅れて届く画像(看板、草、遠景)を待つ
      await page.waitForTimeout(4000);
      const shots = await page.evaluate(
        async ({ views, pick }) => {
          const { match: m, renderer, loop } = window.__hb;
          loop.stop();
          for (const bot of m.bots) if (bot.group) bot.group.visible = false;
          const list = [...views];
          const look = (x, y, z, tx, ty, tz, fov, name) => list.push({ x, y, z, fov, yaw: (Math.atan2(x - tx, z - tz) * 180) / Math.PI, pitch: (Math.atan2(ty - y, Math.hypot(tx - x, tz - z)) * 180) / Math.PI, name });
          if (pick) {
            const { worldLandmarks: marks = [], worldDistricts: blocks = [] } = m.scene.userData;
            for (const k of [0, 1, 2]) {
              const q = marks[k];
              if (!q) continue;
              look(q[0] * 0.3, 2.2, q[2] * 0.3, q[0], 16, q[2], 50, `mark${k}`);
              look(q[0] * -0.15 + 6, 2.2, q[2] * -0.15, q[0], 12, q[2], 34, `far${k}`);
            }
            for (const k of [0, 2, 4, 6]) {
              const b = blocks[k % Math.max(1, blocks.length)];
              if (b) look(b[0] + b[2] / 2 + 16, 2, b[1] + b[3] / 2 + 20, b[0], 6, b[1], 48, `block${k}`);
            }
            for (const [k, p] of [...m.playerSpawns.slice(0, 2), ...m.botSpawns.slice(0, 2)].entries()) look(p.x, 2.2, p.z, p.x * -0.2, 5, p.z * -0.2, 46, `spawn${k}`);
            const edge = m.config.stage.size * 0.3;
            look(edge, 13, edge, 0, 3, 0, 40, 'high');
            look(-edge, 13, -edge, 0, 3, 0, 40, 'high2');
          }
          const cam = m.camera;
          const canvas = document.createElement('canvas');
          const g = canvas.getContext('2d');
          const [w, h] = pick ? [560, 315] : [1600, 900];
          canvas.width = pick ? w * 4 : w;
          canvas.height = pick ? h * Math.ceil(list.length / 4) : h;
          g.imageSmoothingQuality = 'high';
          for (const [i, v] of list.entries()) {
            const yaw = (v.yaw * Math.PI) / 180;
            const pitch = (v.pitch * Math.PI) / 180;
            // 影と細部の出し分けは兵士の位置に付いてくるので、先に体を移す
            m.player.body.setTranslation({ x: v.x, y: v.y - 0.7, z: v.z }, true);
            m.player.yaw = yaw;
            m.player.pitch = pitch;
            for (let n = 0; n < (pick ? 2 : 24); n += 1) {
              m.frame(1 / 60, false);
              cam.position.set(v.x, v.y, v.z);
              cam.rotation.set(pitch, yaw, 0);
              if (v.fov) cam.fov = v.fov;
              cam.updateProjectionMatrix();
              cam.updateMatrixWorld();
              if (m.viewModel) m.viewModel.root.visible = false;
              m.render();
            }
            g.drawImage(renderer.domElement, (i % 4) * w, Math.floor(i / 4) * h, w, h);
            if (!pick) break;
            g.fillStyle = '#fff';
            g.font = '18px sans-serif';
            g.fillText(`${i} ${v.name ?? ''} ${[v.x, v.y, v.z, v.yaw, v.pitch].map((n) => n.toFixed(1)).join(',')}`, (i % 4) * w + 8, Math.floor(i / 4) * h + 22);
          }
          if (pick) return [window.__encode(canvas, { quality: 0.8 })];
          const small = document.createElement('canvas');
          small.width = 480;
          small.height = 270;
          const s = small.getContext('2d');
          s.imageSmoothingQuality = 'high';
          s.drawImage(canvas, 0, 0, 480, 270);
          return [window.__encode(canvas, { quality: 0.88, limit: 196 * 1024 }), window.__encode(small, { quality: 0.78, limit: 24 * 1024 })];
        },
        { views: pick ? [] : [VIEWS[id]], pick },
      );
      saveDataUrl(path.join(out, `${id}.webp`), shots[0]);
      if (shots[1]) saveDataUrl(path.join(out, 'thumb', `${id}.webp`), shots[1]);
      await page.evaluate(() => window.__hb.callbacks.onQuit());
      await page.waitForTimeout(300);
    }
  },
  { settings: { hudWidth: 50, reduceMotion: true } },
);
