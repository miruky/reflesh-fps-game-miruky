/*
 * 兵士の見た目を、実際の試合で確かめる。
 *
 * - headless / background / muted のみ。OSの画面やフォーカスは奪わない。
 * - high/medium/low × TDM/FFA/S&D で、味方も敵も同じ兵士のモデルで描けているかを見る。
 * - high の TDM では、動きの見本と3段の細かさ、決着の録画も撮る。
 * - PNG/JSON は tools/blender/screenshots 以下(Git 管理外)だけに書く。
 *
 *   node e2e/enemy-browser-audit.mjs
 *   node e2e/enemy-browser-audit.mjs --case=tdm-high --output=/tmp/hibana-enemy-audit
 */
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { installSilentAudio, SILENT_BROWSER_ARGS } from './silence-audio.mjs';

const args = process.argv.slice(2);
const val = (key, fallback) =>
  (args.find((arg) => arg.startsWith(`${key}=`)) ?? '').split('=').slice(1).join('=') || fallback;
const output = path.resolve(val('--output', 'tools/blender/screenshots/054-enemy-browser-audit'));
const port = Number(val('--port', '5254'));
const viewportName = val('--viewport', '1440x900');
const onlyCase = val('--case', '');
const [width, height] = viewportName.split('x').map(Number);
if (!Number.isFinite(width) || !Number.isFinite(height)) throw new Error(`bad viewport: ${viewportName}`);
mkdirSync(output, { recursive: true });

const manifest = JSON.parse(readFileSync('public/assets/aaa/enemies/manifest.json', 'utf8'));
const variants = Object.keys(manifest.variants);
const files = ['manifest.json', ...manifest.lods.map((lod) => lod.url), ...Object.values(manifest.textures)];
if (variants.length !== 6 || manifest.lods.length !== 3) throw new Error('兵種は6つ、細かさは3段');

/** 動きの見本。Match.debugSoldierPose に渡す */
const poses = {
  aim: { aim: 1, combat: 1 },
  run: { vz: -4.2, combat: 1 },
  sprint: { vz: -6.8, sprint: true, combat: 1 },
  crouch: { crouch: 1, aim: 1, combat: 1 },
  slide: { action: 'slide', actionS: 0.3, actionLenS: 0.72, vz: -8, crouch: 1 },
  jump: { action: 'jump', actionS: 0.2, vy: 4, grounded: false },
  reload: { reload: 0.5, combat: 1 },
  throw: { thrown: 0.55, combat: 1 },
};

const allCases = [
  { id: 'tdm-high', mode: 'tdm', quality: 'high', deep: true },
  { id: 'tdm-medium', mode: 'tdm', quality: 'medium', deep: false },
  { id: 'ffa-high', mode: 'ffa', quality: 'high', deep: false },
  { id: 'ffa-medium', mode: 'ffa', quality: 'medium', deep: false },
  { id: 'snd-high', mode: 'snd', quality: 'high', deep: false },
  { id: 'snd-medium', mode: 'snd', quality: 'medium', deep: false },
  { id: 'tdm-low', mode: 'tdm', quality: 'low', deep: false },
];
const cases = onlyCase
  ? allCases.filter((auditCase) => auditCase.id === onlyCase)
  : allCases;
if (onlyCase && cases.length !== 1) throw new Error(`unknown audit case: ${onlyCase}`);

const viteEntry = path.resolve('node_modules/vite/bin/vite.js');
const vite = spawn(process.execPath, [viteEntry, '--port', String(port), '--strictPort'], {
  cwd: process.cwd(),
  stdio: ['ignore', 'ignore', 'ignore'],
});
let viteExit = null;
vite.once('exit', (code, signal) => {
  viteExit = { code, signal };
});
const base = `http://localhost:${port}`;
const deadline = Date.now() + 60_000;
let viteReady = false;
while (Date.now() < deadline) {
  if (viteExit) throw new Error(`vite dev exited before readiness: ${JSON.stringify(viteExit)}`);
  try {
    const response = await fetch(base);
    if (response.ok) {
      viteReady = true;
      break;
    }
  } catch {
    // Vite起動待ち。
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
}
if (!viteReady) {
  vite.kill('SIGTERM');
  throw new Error('vite dev did not start');
}

const failures = [];
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let browser;
const results = [];
try {
  browser = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: [
      '--enable-unsafe-swiftshader',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-precise-memory-info',
      ...SILENT_BROWSER_ARGS,
    ],
  });

  for (const auditCase of cases) {
    const caseOutput = path.join(output, auditCase.id);
    mkdirSync(caseOutput, { recursive: true });
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript(installSilentAudio);
    await context.addInitScript(
      ({ mode, quality }) => {
        let fakePointerLockElement = null;
        try {
          Object.defineProperty(document, 'pointerLockElement', {
            configurable: true,
            get: () => fakePointerLockElement,
          });
          Element.prototype.requestPointerLock = function requestPointerLockForEnemyAudit() {
            fakePointerLockElement = document.querySelector('#app canvas') ?? document.documentElement;
            document.dispatchEvent(new Event('pointerlockchange'));
            return Promise.resolve();
          };
          document.exitPointerLock = () => {
            fakePointerLockElement = null;
            document.dispatchEvent(new Event('pointerlockchange'));
          };
        } catch {
          // 上書き不可環境はChromiumの実Pointer Lockへfail-open。
        }
        localStorage.setItem('hibana.profile.v1', JSON.stringify({
          xp: 99_999_999,
          weaponStats: { 'kaede-ar': { kills: 9999, headshots: 9999 } },
          selectedCamos: { 'kaede-ar': 'diamond' },
        }));
        localStorage.setItem('hibana.loadout.v1', JSON.stringify({
          stageId: 'kunren',
          mode,
          primaryId: 'kaede-ar',
          secondaryId: 'suzume',
          attachments: [],
          grenade: 'frag',
          difficulty: 'normal',
          missionDifficulty: 'normal',
          hellMode: false,
          allGiantMode: false,
          rogueRun: false,
          zombieStartRound: 1,
        }));
        localStorage.setItem('hibana.settings.v1', JSON.stringify({
          graphicsQuality: quality,
          volMaster: 0,
          volSfx: 0,
          volUi: 0,
          musicVolume: 0,
          voVolume: 0,
          masterVolume: 0,
          sfxVolume: 0,
          announcerVolume: 0,
          screenShake: 0,
          reduceMotion: false,
          radarEnabled: false,
        }));
        window.__hibanaEnemyAssetEvents = [];
        window.addEventListener('hibana:enemy-assets', (event) => {
          window.__hibanaEnemyAssetEvents.push({ at: performance.now(), detail: event.detail });
        });
      },
      { mode: auditCase.mode, quality: auditCase.quality },
    );

    const page = await context.newPage();
    const errors = [];
    const requests = [];
    const responses = [];
    const isEnemyAsset = (url) => new URL(url).pathname.includes('/assets/aaa/enemies/');
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console: ${message.text()}`);
    });
    page.on('pageerror', (error) => errors.push(`pageerror: ${String(error)}`));
    page.on('request', (request) => {
      if (isEnemyAsset(request.url())) requests.push(new URL(request.url()).pathname);
    });
    page.on('response', (response) => {
      if (isEnemyAsset(response.url())) {
        responses.push({ path: new URL(response.url()).pathname, status: response.status() });
      }
    });

    const result = {
      ...auditCase,
      ok: false,
      eventReport: null,
      initial: null,
      poseEvidence: [],
      lodEvidence: [],
      killcam: null,
      requests,
      responses,
      errors,
    };
    try {
      await page.goto(`${base}/?ui2&perfhud=1&enemyaudit=1&fkdemo=1`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.locator('[data-id="title-start"]').waitFor({ state: 'visible', timeout: 15_000 });
      await page.locator('[data-id="title-start"]').click();
      await page.locator('[data-id="hub-root"]').waitFor({ state: 'visible' });
      await page.locator('[data-id="hub-nav-deploy"]').click();
      await page.locator('[data-id="scr-deploy"]').waitFor({ state: 'visible' });
      // The legacy menu remains mounted and also owns a hidden start control.
      // Always click the launch button inside the visible UI2 deployment
      // screen; an unscoped selector can silently send the audit back through
      // the legacy title flow and leave the HUD wait hanging for a minute.
      await page
        .locator('[data-id="scr-deploy"] [data-id="start"]')
        .evaluate((element) => element.click());
      await page.locator('#hud:not([hidden])').waitFor({ state: 'visible', timeout: 60_000 });
      await page.waitForFunction(() => {
        const report = window.__hibanaEnemyAssetEvents?.at(-1)?.detail;
        // Stop immediately on a fail-open report as well. Waiting only for
        // ready=true hides the structural GLB error behind a generic timeout.
        return Boolean(report) && (
          report.ready === false || window.__hibanaEnemyAudit?.snapshot()?.ready === true
        );
      }, null, { timeout: 30_000 });
      await page.waitForTimeout(350);

      result.eventReport = await page.evaluate(() => window.__hibanaEnemyAssetEvents.at(-1)?.detail ?? null);
      result.initial = await page.evaluate(() => window.__hibanaEnemyAudit.snapshot());
      const snapshot = result.initial;
      assert(result.eventReport?.ready === true && result.eventReport.errors.length === 0,
        `兵士を読めていない: ${JSON.stringify(result.eventReport)}`);
      assert(snapshot?.ready === true && snapshot.actors.length > 0, '兵士が1人もいない');
      assert(snapshot.actors.every((actor) => variants.includes(actor.variant)), '知らない兵種がいる');
      if (auditCase.mode === 'tdm') {
        assert(new Set(snapshot.actors.map((actor) => actor.side)).size >= 2, '味方と敵の配色が分かれていない');
      }
      for (const filename of files) {
        assert(responses.some((response) => response.path.endsWith(`/enemies/${filename}`) && response.status === 200),
          `取れていない: ${filename}`);
      }
      assert(errors.length === 0, `browser errors before capture: ${errors.join('; ')}`);
      await page.screenshot({ path: path.join(caseOutput, 'integrated-match.png') });

      if (auditCase.deep) {
        const everyone = snapshot.actors.map((actor) => actor.uid);
        for (const [name, pose] of Object.entries(poses)) {
          const posed = await page.evaluate(
            ({ uids, input }) => uids.filter((uid) => window.__hibanaEnemyAudit.pose(uid, input)).length,
            { uids: everyone, input: pose },
          );
          assert(posed > 0, `${name} の見本を出せない`);
          await page.waitForTimeout(350);
          result.poseEvidence.push({ name, posed });
          await page.screenshot({ path: path.join(caseOutput, `pose-${name}.png`) });
        }
        await page.evaluate((uids) => uids.forEach((uid) => window.__hibanaEnemyAudit.pose(uid, null)), everyone);

        for (const level of [0, 1, 2]) {
          await page.evaluate((lod) => window.__hibanaEnemyAudit.lod(lod), level);
          await page.waitForTimeout(130);
          const seen = await page.evaluate(() => window.__hibanaEnemyAudit.snapshot());
          result.lodEvidence.push({ level, drawn: seen.drawn });
          await page.screenshot({ path: path.join(caseOutput, `lod-${level}.png`) });
        }
        await page.evaluate(() => window.__hibanaEnemyAudit.lod(null));

        const victim = (await page.evaluate(() => window.__hibanaEnemyAudit.snapshot()))
          .actors.find((actor) => actor.alive && actor.side !== 'ally')?.uid;
        assert(await page.evaluate((uid) => window.__fkDemo?.(uid) ?? false, victim), '決着の録画を始められない');
        await page.waitForFunction(() => window.__hibanaEnemyAudit.snapshot()?.killcamPlaying === true, null, { timeout: 8_000 });
        const until = Date.now() + 11_000;
        while (Date.now() < until && !result.killcam) {
          const replay = await page.evaluate(() => window.__hibanaEnemyAudit.snapshot());
          if (replay?.actors.some((actor) => actor.replay) && replay.drawn > 0) result.killcam = replay;
          await page.waitForTimeout(200);
        }
        assert(result.killcam, '録画の中に兵士が出ない');
        await page.screenshot({ path: path.join(caseOutput, 'killcam.png') });
      }

      assert(errors.length === 0, `browser errors: ${errors.join('; ')}`);
      result.ok = true;
    } catch (error) {
      const text = String(error);
      errors.push(`audit: ${text}`);
      failures.push(`${auditCase.id}: ${text}`);
      await page.screenshot({ path: path.join(caseOutput, 'failure.png') }).catch(() => undefined);
    }
    results.push(result);
    writeFileSync(path.join(caseOutput, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
    await context.close();
    process.stdout.write(`${result.ok && errors.length === 0 ? 'OK' : 'NG'} ${auditCase.id}\n`);
    await sleep(100);
  }
} finally {
  await browser?.close();
  vite.kill('SIGTERM');
}

const report = {
  headless: true,
  muted: true,
  viewport: viewportName,
  cases: results.length,
  passed: results.filter((result) => result.ok && result.errors.length === 0).length,
  failed: results.filter((result) => !result.ok || result.errors.length > 0).length,
  variants,
  results,
  failures,
};
writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ cases: report.cases, passed: report.passed, failed: report.failed }, null, 2));
if (report.failed > 0) process.exitCode = 1;
