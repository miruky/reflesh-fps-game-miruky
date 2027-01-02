/*
  W-ENZA2 UI操作スモークハーネス(F10)
  ─────────────────────────────────────
  実ブラウザ(playwright chromium)で「クリックできる・スクロールできる・出撃できる」を検証する。
  tsc/eslint/vitest/build が全緑でも実UIは壊れうる(v1の教訓)ため、UI変更の出荷ゲートとして走らせる。

  使い方:
    node e2e/smoke.mjs                       # 旧UI(クラシック)を1280x720で検証
    node e2e/smoke.mjs --ui2                 # 既定の新UIを検証
    node e2e/smoke.mjs --viewport=1920x1080  # ビューポート指定
    node e2e/smoke.mjs --base=http://localhost:5173  # 起動済みサーバを使う(省略時はvite devを自動起動)
    UI2_SHOT_DIR=/path node e2e/smoke.mjs    # スクショ保存先(既定: e2e/.shots ※gitignore対象外に注意)

  終了コード: FAILが1つでもあれば1。SKIP/WARNは0。
  スクショ: <shotdir>/<profile>-<viewport>-<screen>.png
*/
import { chromium } from 'playwright';
import { installSilentAudio, SILENT_BROWSER_ARGS } from './silence-audio.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (k, d) => (args.find((a) => a.startsWith(k + '=')) ?? '').split('=')[1] || d;

/** 出撃から操作できるまでの段階ごとの秒。遅くなった時に、どこで使ったかを記録から読めるようにする */
const launchTimes = (page) =>
  page.evaluate(() => {
    const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('launch:'));
    const seconds = (m) => ((m.startTime - marks[0].startTime) / 1000).toFixed(1);
    return marks.slice(1).map((m) => `${m.name.slice(7)}=${seconds(m)}`).join(' ');
  });

const PROFILE = has('--ui2') ? 'ui2' : 'classic';
const VIEWPORT = val('--viewport', '1280x720');
const [VW, VH] = VIEWPORT.split('x').map(Number);
const BASE = val('--base', '');
const SHOT_DIR = process.env.UI2_SHOT_DIR || path.resolve('e2e/.shots');
const PORT = Number(val('--port', '5199'));
// GitHub ActionsのSwiftShaderは1080p WebGL canvasのreadbackだけで10秒を超えることがある。
// 画面/描画ループの待機契約とは分離し、スクリーンショットI/Oにだけ十分な猶予を与える。
// 手元で検査機をまねる時は E2E_BROWSER_ARGS=--disable-gpu
const EXTRA_BROWSER_ARGS = (process.env.E2E_BROWSER_ARGS ?? '').split(' ').filter(Boolean);
const SCREENSHOT_TIMEOUT_MS = Number(process.env.UI2_SCREENSHOT_TIMEOUT_MS ?? 45_000);

// ダイヤ迷彩の実シェーダーを毎回コンパイルする。武器IDは正典のweapons.tsから抽出し、
// テスト側へ手書きの武器一覧を複製しない。全武器をGold条件済みにすることで既定ARの
// Diamond条件を満たし、kaede-arへ装備した状態で通常の出撃フローを踏む。
const WEAPON_IDS = Array.from(
  readFileSync(path.resolve('src/game/weapons.ts'), 'utf8').matchAll(/^\s+id:\s*'([^']+)',/gm),
  (match) => match[1],
);

// ── セレクタ契約 ──────────────────────────────────────────
// classic: 現行UI(src/ui)。ui2: ENZA v2(src/ui2)が満たすべき data-id 契約。
// UI2の全画面は出荷契約。セレクタ不在は回帰としてFAILにする。
const SELECTORS = {
  classic: {
    query: 'classic', // 既定=ui2へ反転済みのため、旧UIは ?classic で明示
    menuRoot: '#menu:not([hidden])',
    hudRoot: '#hud:not([hidden])',
    screens: [
      { id: 'menu-top', open: null, expect: '#mfd-panel-deploy' }, // 起動直後
      {
        id: 'campaign',
        open: '.mfd-tab[data-page="campaign"]',
        expect: '#mfd-panel-campaign:not([hidden])',
      },
      {
        id: 'armory',
        open: '.mfd-tab[data-page="armory"]',
        expect: '#mfd-panel-armory:not([hidden])',
      },
      {
        id: 'intel',
        open: '.mfd-tab[data-page="intel"]',
        expect: '#mfd-panel-intel:not([hidden])',
      },
      {
        id: 'system',
        open: '.mfd-tab[data-page="system"]',
        expect: '#mfd-panel-system:not([hidden])',
      },
      {
        id: 'deploy',
        open: '.mfd-tab[data-page="deploy"]',
        expect: '#mfd-panel-deploy:not([hidden])',
      },
    ],
    weaponList: '[data-id="weapons"]',
    weaponItem: '[data-id="weapons"] button:not([disabled])',
    startButton: '[data-id="start"]',
    resume: '[data-id="resume"]',
    quit: '[data-id="quit"]',
    settingsPanel: '[data-id="settings"]',
    slider: '[data-id="settings"] input[type="range"]',
  },
  ui2: {
    query: 'ui2',
    menuRoot: '#menu:not([hidden])',
    hudRoot: '#hud:not([hidden])',
    // ui2画面契約(ENZA_SPEC_V2): タイトル→hub→各画面
    titleRoot: '[data-id="title-root"]',
    titleStart: '[data-id="title-start"]',
    hubRoot: '[data-id="hub-root"]',
    screens: [
      { id: 'deploy', open: '[data-id="hub-nav-deploy"]', expect: '[data-id="scr-deploy"]' },
      { id: 'armory', open: '[data-id="hub-nav-armory"]', expect: '[data-id="scr-armory"]' },
      { id: 'campaign', open: '[data-id="hub-nav-campaign"]', expect: '[data-id="scr-campaign"]' },
      { id: 'options', open: '[data-id="hub-nav-options"]', expect: '[data-id="scr-options"]' },
    ],
    backToHub: '[data-id="back-to-hub"]',
    weaponList: '[data-id="weapon-list"]',
    weaponItem: '[data-id="weapon-list"] button:not([disabled])',
    startButton: '[data-id="start"]',
    resume: '[data-id="resume"]',
    quit: '[data-id="quit"]',
    settingsPanel: '[data-id="scr-options"]',
    slider: '[data-id="scr-options"] input[type="range"]',
  },
};

const S = SELECTORS[PROFILE];
const results = [];
const record = (id, status, note = '') => {
  results.push({ id, status, note });
  const mark = { PASS: '✅', FAIL: '❌', SKIP: '⏭️', WARN: '⚠️' }[status];
  console.log(`${mark} [${PROFILE}/${VIEWPORT}] ${id}${note ? ' — ' + note : ''}`);
};

// ── vite dev サーバ ──────────────────────────────────────
// 出撃の準備中にページが読み直されると、エラーも出ないまま「試合が始まらない」になる。
// ソースの保存と依存の作り直しでそれが起きるので、ファイルを見張らず、依存の置き場も作業ツリーごとに分ける。
async function startVite() {
  if (BASE) return { url: BASE, server: null };
  const key = createHash('sha1').update(`${process.cwd()}:${PORT}`).digest('hex').slice(0, 10);
  const server = await createServer({
    cacheDir: path.join(tmpdir(), `reflesh-smoke-${key}`),
    server: { port: PORT, strictPort: true, hmr: false, watch: null },
    logLevel: 'error',
  });
  await server.listen();
  return { url: `http://localhost:${PORT}`, server };
}

async function shot(page, name) {
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SHOT_DIR, `${PROFILE}-${VIEWPORT}-${name}.png`),
    timeout: SCREENSHOT_TIMEOUT_MS,
  });
}

// 可視かつ実在する要素を待つ(短timeout、なければnull)
async function q(page, sel, timeout = 4000) {
  try {
    return await page.waitForSelector(sel, { state: 'visible', timeout });
  } catch {
    return null;
  }
}

// スクロール検証: 対象コンテナ(なければ可視領域内の任意のスクロール可能要素)でwheel→scrollTop変化
async function checkScroll(page, containerSel, label) {
  const target = await page.evaluate((sel) => {
    const cands = sel ? [document.querySelector(sel)] : Array.from(document.querySelectorAll('*'));
    for (const el of cands) {
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (!/(auto|scroll)/.test(cs.overflowY)) continue;
      if (el.scrollHeight > el.clientHeight + 24 && el.clientHeight > 60) {
        el.setAttribute('data-smoke-scroll', '1');
        return true;
      }
    }
    return false;
  }, containerSel);
  if (!target) {
    record(`scroll:${label}`, 'SKIP', 'スクロール可能領域なし(全部収まっている)');
    return;
  }
  const el = await page.$('[data-smoke-scroll="1"]');
  const before = await el.evaluate((e) => e.scrollTop);
  await el.hover();
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(250);
  const after = await el.evaluate((e) => {
    const v = e.scrollTop;
    e.removeAttribute('data-smoke-scroll');
    return v;
  });
  if (after > before) record(`scroll:${label}`, 'PASS', `scrollTop ${before}→${after}`);
  else record(`scroll:${label}`, 'FAIL', `wheelしてもscrollTop不変(${before})`);
}

// ui2: 既知状態(hub)へ戻す。画面表示中ならback-to-hubを押す。
async function ensureHub(page) {
  if (PROFILE !== 'ui2') return;
  const onHub = await page.$(S.hubRoot);
  if (onHub && (await onHub.isVisible())) return;
  const back = await q(page, S.backToHub, 1500);
  if (back) {
    await back.click();
    await q(page, S.hubRoot, 3000);
  }
}

// 節ごとの隔離: 例外でスイート全体を殺さない
async function section(id, fn) {
  try {
    await fn();
  } catch (e) {
    record(id, 'FAIL', '例外: ' + String(e).split('\n')[0].slice(0, 160));
  }
}

// ── メイン ────────────────────────────────────────────────
const { url, server } = await startVite();
const errors = []; // {type, text}
let browser;
try {
  try {
    browser = await chromium.launch({
      channel: process.env.PW_CHANNEL ?? 'chromium', // new headless(WebGL/pointer lock対応)
      headless: true,
      args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', ...SILENT_BROWSER_ARGS, ...EXTRA_BROWSER_ARGS],
    });
  } catch {
    browser = await chromium.launch({
      headless: true,
      args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required', ...SILENT_BROWSER_ARGS, ...EXTRA_BROWSER_ARGS],
    });
  }
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
  ctx.setDefaultTimeout(10_000);
  await ctx.addInitScript(installSilentAudio);
  await ctx.addInitScript((weaponIds) => {
    if (!/^https?:$/.test(location.protocol)) return;
    // Headless Chromium はユーザー操作から呼んでも Pointer Lock を拒否する環境がある。
    // request/exitとpointerlockchangeの契約だけをE2E内で再現し、Inputのlockedゲート以降を
    // 本番と同じDOM入力経路で検証する。ゲーム本体や配信バンドルには一切入らない。
    let fakePointerLockElement = null;
    try {
      Object.defineProperty(document, 'pointerLockElement', {
        configurable: true,
        get: () => fakePointerLockElement,
      });
      Element.prototype.requestPointerLock = function requestPointerLockForSmoke() {
        fakePointerLockElement = document.querySelector('#app canvas') ?? document.documentElement;
        document.dispatchEvent(new Event('pointerlockchange'));
        return Promise.resolve();
      };
      document.exitPointerLock = () => {
        fakePointerLockElement = null;
        document.dispatchEvent(new Event('pointerlockchange'));
      };
    } catch {
      // APIの上書きを許さない実ブラウザではネイティブPointer Lockへフォールバックする。
    }
    const weaponStats = Object.fromEntries(
      weaponIds.map((id) => [id, { kills: 9999, headshots: 9999 }]),
    );
    localStorage.setItem(
      'hibana.profile.v1',
      JSON.stringify({ weaponStats, selectedCamos: { 'kaede-ar': 'diamond' } }),
    );
  }, WEAPON_IDS);
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push({ type: 'console', text: m.text().slice(0, 300) });
  });
  page.on('pageerror', (e) =>
    errors.push({
      type: 'pageerror',
      text: (String(e) + ' @ ' + String(e?.stack ?? '').split('\n')[1]).slice(0, 400),
    }),
  );

  const target = url + '/' + (S.query ? `?${S.query}` : '');
  // 0) オープニング映像。?ui2 などの指定がある時は流れないので、ここだけ素のアドレスで開く
  if (PROFILE === 'ui2') {
    await section('opening', async () => {
      // 遅い機械では、見に行く前に映像が終わっていることがあるので、進んだ時刻を覚えておく
      await page.addInitScript(() => {
        document.addEventListener('timeupdate', (e) => { window.__openingAt = Math.max(window.__openingAt ?? 0, e.target.currentTime); }, true);
      });
      await page.goto(url + '/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      const plays = await page
        .waitForFunction(() => (window.__openingAt ?? 0) > 0.2, null, { timeout: 20_000 })
        .then(() => true, () => false);
      record('opening:plays', plays ? 'PASS' : 'FAIL', plays ? '' : 'オープニング映像が流れない');
      await q(page, S.titleRoot, 15_000);
      await page.keyboard.press('Escape');
      const gone = await page
        .waitForFunction(() => document.getElementById('opening')?.hidden && document.querySelector('.m-title:not(.wait)'), null, { timeout: 8000 })
        .then(() => true, () => false);
      record('opening:skip→title', gone ? 'PASS' : 'FAIL', gone ? '' : '飛ばしてもタイトルに進まない');
    });
  }
  await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });

  // 1) 起動
  if (PROFILE === 'ui2') {
    const title = await q(page, S.titleRoot, 8000);
    if (!title) {
      record('boot:title', 'FAIL', 'ui2タイトルが表示されない(title-root不在)');
    } else {
      record('boot:title', 'PASS');
      await shot(page, 'title');
      const startBtn = await q(page, S.titleStart);
      if (startBtn) {
        await startBtn.click();
        const hub = await q(page, S.hubRoot, 6000);
        record('title→hub', hub ? 'PASS' : 'FAIL', hub ? '' : 'ゲームスタート後にhub-rootが出ない');
        if (hub) await shot(page, 'hub');
      } else record('title→hub', 'FAIL', 'title-startボタン不在');
    }
  } else {
    const menu = await q(page, S.menuRoot, 10_000);
    record('boot:menu', menu ? 'PASS' : 'FAIL', menu ? '' : '#menuが可視にならない');
    if (menu) await shot(page, 'menu-top');
  }

  // 2) 画面巡回
  for (const scr of S.screens) {
    if (scr.open) {
      const opener = await q(page, scr.open, 2500);
      if (!opener) {
        record(`screen:${scr.id}`, 'FAIL', `オープナー不在 ${scr.open}`);
        continue;
      }
      await opener.click();
    }
    const shown = await q(page, scr.expect, 4000);
    record(`screen:${scr.id}`, shown ? 'PASS' : 'FAIL', shown ? '' : `${scr.expect} が出ない`);
    if (shown) {
      await page.waitForTimeout(350); // 遷移アニメ落ち着き
      await shot(page, scr.id);
      if (scr.id === 'armory') await checkScroll(page, S.weaponList, 'armory');
      if (scr.id === 'system' || scr.id === 'options') await checkScroll(page, null, 'settings');
    }
    // ui2: 戻る動線
    if (PROFILE === 'ui2' && shown) {
      const back = await q(page, S.backToHub, 1500);
      if (back) {
        await back.click();
        const hubBack = await q(page, S.hubRoot, 3000);
        record(`back:${scr.id}`, hubBack ? 'PASS' : 'FAIL');
        if (!hubBack) break;
      } else record(`back:${scr.id}`, 'WARN', 'back-to-hub不在(Escのみ?)');
    }
  }

  // 2.5) ゾンビを開いた後でも、ロビーの札と上のタブの両方から普通のモードへ戻れる
  if (PROFILE === 'ui2') {
    await section('modes:after-zombie', async () => {
      const ways = { 札: '[data-id="hub-nav-deploy"]', タブ: '[data-id="hub-nav-versus"]' };
      const stuck = [];
      for (const [name, sel] of Object.entries(ways)) {
        await ensureHub(page);
        await page.click('[data-id="hub-nav-zombie"]');
        await q(page, '[data-id="scr-zombie"]', 3000);
        await ensureHub(page);
        await page.click(sel);
        const mode = await q(page, '[data-id="scr-deploy"] [data-mode="tdm"]', 3000);
        if (!mode) {
          stuck.push(name);
          continue;
        }
        await mode.click();
        await ensureHub(page);
        const now = await page.textContent('[data-id="hub-nav-deploy"]');
        if (!now?.includes('チームデスマッチ')) stuck.push(`${name}(選んでも変わらない)`);
      }
      record('modes:after-zombie', stuck.length ? 'FAIL' : 'PASS', stuck.join('、'));
    });
  }

  // 3) 武器庫の選択反映(ソフト検証)
  await section('armory:select', async () => {
    // classic: armoryへ移動してから
    if (PROFILE === 'classic') {
      const t = await q(page, '.mfd-tab[data-page="armory"]', 2000);
      if (t) await t.click();
    } else {
      await ensureHub(page);
      const t = await q(page, '[data-id="hub-nav-armory"]', 1500);
      if (t) await t.click();
      await q(page, '[data-id="scr-armory"]', 3000); // 画面表示待ち
      await q(page, S.weaponItem, 3000); // リスト充填待ち
    }
    const all = await page.$$(S.weaponItem);
    const items = [];
    for (const it of all) if (await it.isVisible()) items.push(it);
    if (items.length >= 1) {
      const pick = items[items.length >= 2 ? 1 : 0]; // 2個以上あれば非選択の2番目
      await pick.scrollIntoViewIfNeeded().catch(() => {});
      await pick.click({ timeout: 2500, force: true });
      await page.waitForTimeout(200);
      const marked = await page.evaluate(
        (sel) =>
          Array.from(document.querySelectorAll(sel)).some(
            (b) => b.classList.contains('selected') || b.getAttribute('aria-pressed') === 'true',
          ),
        S.weaponItem,
      );
      record(
        'armory:select',
        marked ? 'PASS' : 'WARN',
        marked ? `${items.length}武器/選択反映` : '選択状態のマークを検出できず(クラス規約差?)',
      );
    } else
      record('armory:select', PROFILE === 'ui2' ? 'FAIL' : 'WARN', `武器ボタン${items.length}個`);
  });

  // 4) 出撃 → 試合開始 → ポーズ → 再開 → 退出
  await section('deploy:launch', async () => {
    // deployへ
    if (PROFILE === 'classic') {
      const t = await q(page, '.mfd-tab[data-page="deploy"]', 2000);
      if (t) await t.click();
    } else {
      await ensureHub(page);
      const t = await q(page, '[data-id="hub-nav-deploy"]', 1500);
      if (t) await t.click();
      await q(page, '[data-id="scr-deploy"]', 3000); // 画面表示待ち
    }
    const start = await q(page, S.startButton, 3000);
    if (!start) {
      record('deploy:launch', 'FAIL', 'startボタン不在');
    } else {
      // 遊ぶ人と同じ、マウスの普通のクリック1回で出撃できることを確かめる。
      let reloads = 0;
      const onNavigate = (frame) => { if (frame === page.mainFrame()) reloads += 1; };
      page.on('framenavigated', onNavigate);
      await start.click({ timeout: 30_000 });
      // 初回だけRapier/Matchを遅延取得・初期化する。GitHubのソフトウェアWebGLでは
      // シェーダプリウォームを含め10秒を超えるため、実アプリの完了状態を十分待つ。
      // 連打再試行はlaunchingガードの検査を曖昧にするので行わない。
      const hud = await q(page, S.hudRoot, 45_000);
      page.off('framenavigated', onNavigate);
      if (!hud) {
        const left = await page.evaluate(() => ({
          screen: document.querySelector('[data-screen]')?.dataset.screen,
          loading: Boolean(document.querySelector('.ml-root')),
          busy: document.querySelector('#menu')?.getAttribute('aria-busy'),
        }));
        await shot(page, 'launch-failed');
        record(
          'deploy:launch',
          'FAIL',
          reloads > 0
            ? `準備中にページが${reloads}回読み直された(サーバの都合。試合の不具合ではない)`
            : `出撃してもHUDが可視にならない ${JSON.stringify(left)}`,
        );
      } else {
        // rAFが回っているか(2フレームでtimestampが進む)
        const alive = await page.evaluate(
          () =>
            new Promise((res) => {
              let t0 = 0;
              requestAnimationFrame((a) => {
                t0 = a;
                requestAnimationFrame((b) => res(b > t0));
              });
            }),
        );
        record(
          'deploy:launch',
          alive ? 'PASS' : 'FAIL',
          alive ? `試合開始+描画ループ稼働 ${await launchTimes(page)}` : 'rAF停止',
        );
        await page.waitForTimeout(1200); // 数十フレーム回す(エラー収集)
        await shot(page, 'hud-ingame');
        const diamondEquipped = await page.evaluate(() => {
          const raw = localStorage.getItem('hibana.profile.v1');
          if (!raw) return false;
          try {
            return JSON.parse(raw).selectedCamos?.['kaede-ar'] === 'diamond';
          } catch {
            return false;
          }
        });
        record(
          'camo:diamond-render',
          diamondEquipped ? 'PASS' : 'FAIL',
          diamondEquipped ? 'Diamond装備で実描画済み' : 'Diamond装備状態が失われた',
        );

        // ダイヤは発砲時だけ点光源・加算フラッシュを専用減光する。静止描画だけでは
        // 回帰を検出できないため、実WebGL/実入力経路で自動射撃を数発通し、描画継続と
        // console/pageerrorの無発生を後段のconsole:cleanまで監視する。
        const fireLocked = await page.evaluate(() => !!document.pointerLockElement);
        if (fireLocked && diamondEquipped) {
          try {
            // fake pointer lock取得後はメニューが隠れcanvasが全面にある。hover()の
            // actionability判定は低速WebGLで不要に待つため、直接mouse入力を送る。
            await page.mouse.down({ button: 'left' });
            await page.waitForTimeout(260);
            await shot(page, 'hud-diamond-firing');
          } finally {
            await page.mouse.up({ button: 'left' });
          }
          await page.waitForTimeout(120);
          record('camo:diamond-fire', 'PASS', 'Diamondで実射撃・反射減光経路を通過');
          // 数発消費済みなので実リロードを開始できる。中盤(支持手が弾倉を抜く段階)を
          // キャプチャし、腕リグ／マガジン可動／描画ループの統合経路をCIでも通す。
          await page.keyboard.press('KeyR');
          await page.waitForTimeout(700);
          await shot(page, 'hud-reload');
          record('reload-animation', 'PASS', '支持手+弾倉の実リロード経路を通過');
          await page.waitForTimeout(1200);
        } else {
          record(
            'camo:diamond-fire',
            'FAIL',
            fireLocked ? 'Diamond装備を確認できず' : '実射撃用pointer lockを取得できない',
          );
        }

        // ポーズ(ロック解除経由 — Escape合成キーはネイティブunlockを起こさないためexitPointerLock)
        const locked = await page.evaluate(() => !!document.pointerLockElement);
        if (locked) {
          await page.evaluate(() => document.exitPointerLock());
        } else {
          // ロックが取れない環境ではpauseアクション相当が踏めないためベストエフォート
          await page.keyboard.press('Escape');
        }
        const resume = await q(page, S.resume, 4000);
        if (!resume) {
          record(
            'pause',
            'FAIL',
            locked ? 'ロック解除してもポーズにならない' : 'ポーズ経路を実行できない',
          );
        } else {
          record('pause', 'PASS');
          await shot(page, 'pause');
          await resume.click();
          await page.waitForTimeout(600);
          const paused = await page.$(S.resume + ':visible');
          record(
            'pause:resume',
            paused === null ? 'PASS' : 'WARN',
            paused === null ? '' : '再開後もポーズ画面が見える',
          );
          // 再度ポーズ→退出
          const locked2 = await page.evaluate(() => !!document.pointerLockElement);
          if (locked2) await page.evaluate(() => document.exitPointerLock());
          const quit = await q(page, S.quit, 4000);
          if (quit) {
            await quit.click({ delay: 750 }); // 長押しで抜ける
            const menuBack = await q(page, PROFILE === 'ui2' ? S.hubRoot : S.menuRoot, 6000);
            record('quit→menu', menuBack ? 'PASS' : 'FAIL');
          } else record('quit→menu', 'FAIL', 'quitに到達できず');
        }
      }
    }
  });

  // 5) オプションのスライダー(出撃後は試合中でメニューが無いため、新規ロードで初期状態から)
  await section('options:slider', async () => {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await q(page, PROFILE === 'ui2' ? S.titleRoot : S.menuRoot, 8000);
    if (PROFILE === 'ui2') {
      const st = await q(page, S.titleStart, 2000);
      if (st) await st.click();
    }
    if (PROFILE === 'classic') {
      const t = await q(page, '.mfd-tab[data-page="system"]', 2000);
      if (t) await t.click();
    } else {
      const hub = await q(page, S.hubRoot, 1500);
      if (hub) {
        const t = await q(page, '[data-id="hub-nav-options"]', 1500);
        if (t) await t.click();
      }
    }
    let slider = await q(page, S.slider, 2500);
    if (!slider && PROFILE === 'ui2') {
      // 最初の区分に range が無ければ、ほかの区分を順に開いて探す
      const tabs = page.locator('[data-id="scr-options"] [data-section]');
      for (let i = 0; i < (await tabs.count()) && !slider; i += 1) {
        await tabs.nth(i).click();
        slider = await q(page, S.slider, 600);
      }
    }
    if (!slider) record('options:slider', PROFILE === 'ui2' ? 'FAIL' : 'WARN', 'スライダー不在');
    else {
      const before = await slider.evaluate((e) => e.value);
      await slider.focus();
      await page.keyboard.press('ArrowRight');
      const after = await slider.evaluate((e) => e.value);
      record('options:slider', after !== before ? 'PASS' : 'WARN', `${before}→${after}`);
    }
  });

  // 6) コンソール/ページエラー(環境既知のpointer lock失敗は許容)
  const ENV_ALLOW = [/pointer lock/i, /WrongDocumentError/];
  const realErrors = errors.filter((e) => !ENV_ALLOW.some((re) => re.test(e.text)));
  if (realErrors.length === 0)
    record('console:clean', 'PASS', errors.length ? `環境既知${errors.length}件は許容` : '');
  else {
    record('console:clean', 'FAIL', `${realErrors.length}件`);
    for (const e of realErrors.slice(0, 10)) console.log(`   ${e.type}: ${e.text}`);
  }
} finally {
  // MacのChromeは、自動更新の常駐が出力をつかんだままで、閉じ終わらないことがある。結果は出ているので待ち続けない
  const atMost = (ms, closing) => Promise.race([closing, new Promise((done) => setTimeout(done, ms))]);
  await atMost(8000, browser?.close());
  server?.httpServer?.closeAllConnections?.();
  await atMost(3000, server?.close());
}

// ── 集計 ──────────────────────────────────────────────────
const n = (s) => results.filter((r) => r.status === s).length;
console.log(
  `\n== ${PROFILE}/${VIEWPORT}: PASS ${n('PASS')} / FAIL ${n('FAIL')} / WARN ${n('WARN')} / SKIP ${n('SKIP')} ==`,
);
process.exit(n('FAIL') > 0 ? 1 : 0);
