// 結果の上位3人に出す兵士の立ち姿(public/assets/hud/soldier-1〜3.webp、755x900、背景は透明)を、ロビーの兵士から焼く。
// 兵士か銃の見た目を変えたら実行する。
//   node tools/capture/soldiers.mjs
import path from 'node:path';
import { installEncoder, ROOT, saveDataUrl, withGame } from './harness.mjs';

const SHOTS = [
  { gun: 'kaede-ar', yaw: -0.18, t: 0.4 },
  { gun: 'akatsuki-ar', yaw: 0.34, t: 2.1 },
  { gun: 'tsubaki-smg', yaw: -0.5, t: 3.3 },
];

await withGame(async (page) => {
  await installEncoder(page);
  await page.waitForTimeout(2500);
  const urls = await page.evaluate(async (shots) => {
    // 二重に読むと別の three になって混ざらないので、ゲームが読んだ物と同じ URL を使う
    const three = performance.getEntriesByType('resource').map((e) => e.name).find((name) => /\/three\.js|three\.module/.test(name));
    const THREE = await import(three);
    const { loadLobbyAssets } = await import('/src/render/lobby/lobby-assets.ts');
    const { LobbySoldier } = await import('/src/render/lobby/lobby-soldier.ts');
    const { buildLobbyGun, fetchLobbyGun } = await import('/src/render/lobby/lobby-weapon.ts');
    const [W, H] = [1510, 1800];
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setSize(W, H, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    const assets = await loadLobbyAssets(renderer, 'high');
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xaec4d4, 0x2a2420, 1.5));
    for (const [color, power, ...at] of [[0xfff1dd, 3.4, 2.2, 3, 3.2], [0x8fd4ff, 5, -3, 2.4, -2.2], [0xffb488, 3.2, 3, 2, -2.6]]) {
      const light = new THREE.DirectionalLight(color, power);
      light.position.set(...at);
      scene.add(light);
    }
    const soldier = new LobbySoldier(assets.soldier);
    scene.add(soldier.root);
    const camera = new THREE.PerspectiveCamera(22, W / H, 0.1, 30);
    const small = document.createElement('canvas');
    small.width = 755;
    small.height = 900;
    const g = small.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const urls = [];
    for (const { gun, yaw, t } of shots) {
      const pick = { weaponId: gun, attachments: [] };
      await fetchLobbyGun(pick);
      soldier.hold(buildLobbyGun(pick), pick, true);
      for (let i = 0; i < 40; i += 1) soldier.update(t / 20, true);
      soldier.root.rotation.y = yaw;
      // 腰から上を写す。下は画面の札に隠れる
      camera.position.set(0, 1.32, 3.3);
      camera.lookAt(0, 1.27, 0);
      renderer.render(scene, camera);
      g.clearRect(0, 0, 755, 900);
      g.drawImage(canvas, 0, 0, 755, 900);
      urls.push(window.__encode(small, { quality: 0.86, limit: 60 * 1024 }));
    }
    return urls;
  }, SHOTS);
  urls.forEach((url, i) => saveDataUrl(path.join(ROOT, `public/assets/hud/soldier-${i + 1}.webp`), url));
}, { width: 1280, height: 720 });
