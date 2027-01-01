import './style.css';
import { cancelPendingThumbs } from './render/stage-thumbs';
import * as THREE from 'three';
import { deriveReverbPreset, SoundKit, type BgmProfileKey } from './core/audio';
import { resolveMood } from './render/atmosphere';
import { gamepadCfg } from './core/gamepad';
import { Input } from './core/input';
import { GameLoop } from './core/loop';
import { AdaptiveResolution, DPR_STEPS } from './core/adaptive-resolution';
import { canRelock, carryMissionChoice, guardsUnload, shouldPauseUnlocked } from './core/app-flow';
import { loadProfile, saveProfile } from './core/profile';
import { loadSettings, resolveGraphicsTier } from './core/settings';
import { resolveRenderPixelRatio } from './render/render-budget';
import { missionById } from './game/campaign';
import type { Match, MatchConfig } from './game/match';
import { PhotoMode } from './game/photo';
import {
  applyCampaignMission,
  applyMatch,
  recordScoreAttack,
  XP_MUL_NORMAL,
  XP_MUL_ZOMBIE,
} from './game/progression';
import { stageDefFromId } from './game/biomes';
import { stageById } from './game/stages';
import { motifWeightForMission } from './game/story-audio';
import type { Hud } from './ui/hud';
import type { Hud2 } from './ui2/hud2';
import { finalKillcamClickSkips } from './ui/hud-view';
import type { MenuCallbacks, MenuSelection } from './ui/menu-contracts';
import { readLastZombiePerk, resolveCarriedPerk } from './ui/menu-contracts';
import type { MenuApi } from './ui2/types';
import type { SpaceBg } from './ui/menu-bg';
import { effectiveUiScale } from './ui2/hud-layout';
import { guardCompileAsync, keepPrograms } from './render/compile-guard';
import { allowsPrefetch, connectionHints } from './core/prefetch';
import { runWhenIdle, warmMatchAssets, warmRuntimeModules } from './render/match-warmup';

const appRoot = document.getElementById('app');
const hudRoot = document.getElementById('hud');
const menuRoot = document.getElementById('menu');
const spaceCanvas = document.getElementById('space-bg') as HTMLCanvasElement | null;
if (!appRoot || !hudRoot || !menuRoot) throw new Error('マウント先の要素が見つからない');

// W-ENZA2: ?ui2 で新UI層(モック正典)を使用。検証完了後に既定反転+?classicフォールバック予定
// W-ENZA2: 焔座v2(Claude Designモック1:1移植)を既定UIへ。旧UI(src/ui)は ?classic でフォールバック。
const USE_UI2 = !new URLSearchParams(location.search).has('classic');

// WebGLも物理エンジンも無い環境では黒画面で詰まらせず、理由を示して止める。
let fatalShown = false;
function showFatal(message: string): void {
  fatalShown = true;
  menuRoot!.hidden = false;
  menuRoot!.innerHTML =
    '<div class="menu-screen menu-fatal"><div class="fatal-panel">' +
    `<h1>起動できません</h1><p>${message}</p>` +
    '<button type="button" class="menu-start" data-id="reload">再読み込み</button></div></div>';
  const reload = menuRoot!.querySelector<HTMLButtonElement>('[data-id="reload"]');
  reload?.addEventListener('click', () => location.reload());
  reload?.focus();
}

function webglAvailable(): boolean {
  try {
    const probe = document.createElement('canvas');
    return Boolean(probe.getContext('webgl2') ?? probe.getContext('webgl'));
  } catch {
    return false;
  }
}

if (!webglAvailable()) {
  showFatal(
    'このブラウザではWebGLが使えません。設定でWebGLを有効にするか、対応ブラウザで開いてください。',
  );
  throw new Error('WebGL を初期化できない');
}

const settings = loadSettings();
const profile = loadProfile();

// 画質ティアを起動時に確定。low(=WebGL1含む)は EffectComposer を作らず素のMSAAを使う。
const hasWebGL2 = Boolean(document.createElement('canvas').getContext('webgl2'));
const graphicsTier = resolveGraphicsTier(settings.graphicsQuality, hasWebGL2);

const renderer = new THREE.WebGLRenderer({
  antialias: graphicsTier === 'low',
  alpha: false,
  stencil: false,
  powerPreference: 'high-performance',
});
guardCompileAsync(renderer);
keepPrograms(renderer);
// 失敗の記録は完成待ちになって画面を止める。調べるのは開発中だけでよい
renderer.debug.checkShaderErrors = import.meta.env.DEV;
renderer.setSize(window.innerWidth, window.innerHeight);
// 適応DPRの基準pixelRatio。試合開始時にここへ戻すことで前試合の低下段を持ち越さない
let baseDpr = resolveRenderPixelRatio(
  window.innerWidth,
  window.innerHeight,
  window.devicePixelRatio,
  graphicsTier,
);
renderer.setPixelRatio(baseDpr);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
// R15: 白飛び解消 — AgXは明部を白へ脱色させ「色が際立たない/白飛び」の主因だった。
// Khronos PBR Neutral は明部でも色相・彩度を保ちつつ緩やかにHDRロールオフするため、
// 色が際立ち白飛びしない。線形→sRGB の物理ベース出力。
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
appRoot.appendChild(renderer.domElement);
const sounds = new SoundKit();
sounds.setVolumes(
  settings.volMaster,
  settings.volSfx,
  settings.volUi,
  settings.musicVolume,
  settings.voVolume,
);
const input = new Input();
input.attach(renderer.domElement);
input.setGamepadBindings(settings.gamepadBindings);
input.setVibration(settings.gamepadVibration);
sounds.setMusicEnabled(settings.musicEnabled);

// UI実装は排他的に遅延読み込みする。既定のUI2起動でクラシックHUD/宇宙背景の
// JS・CSS・Threeジオメトリを評価せず、?classic時だけ別チャンクを取得する。
let hud: Hud | Hud2;
let spaceBg: SpaceBg | null = null;
if (USE_UI2) {
  const { Hud2 } = await import('./ui2/hud2');
  hud = new Hud2(hudRoot);
} else {
  const [{ Hud }, { SpaceBg }] = await Promise.all([import('./ui/hud'), import('./ui/menu-bg')]);
  hud = new Hud(hudRoot);
  spaceBg = spaceCanvas ? new SpaceBg(spaceCanvas) : null;
}

// シネマティックキルカム用レターボックス(canvas上・HUD下)
const letterboxEl = document.createElement('div');
letterboxEl.id = 'ck-letterbox';
Object.assign(letterboxEl.style, {
  position: 'fixed',
  inset: '0',
  pointerEvents: 'none',
  zIndex: '5',
  opacity: '0',
  transition: 'opacity 0.1s',
});
const lbBarStyle = 'position:absolute;left:0;right:0;background:#000;height:10%;';
const lbTop = document.createElement('div');
lbTop.setAttribute('style', lbBarStyle + 'top:0');
const lbBot = document.createElement('div');
lbBot.setAttribute('style', lbBarStyle + 'bottom:0');
letterboxEl.appendChild(lbTop);
letterboxEl.appendChild(lbBot);
document.body.appendChild(letterboxEl);

// UIスケールはzoomで反映する。投影座標(ダメージ数値など)は
// ズーム後の座標系で算出するため、HUDへ渡す画面サイズも同じ倍率で割る
function uiScale(): number {
  return effectiveUiScale(settings.uiScale, window.innerWidth, window.innerHeight);
}
function applyUiScale(): void {
  const scale = String(uiScale());
  hudRoot!.style.setProperty('zoom', scale);
  hudRoot!.style.setProperty('--ui-scale', scale);
}
applyUiScale();

// UIのアクセント色は :root の data-accent で切り替える。既定の ember は
// 素の :root が持つので属性を外す
function applyAccent(): void {
  const root = document.documentElement;
  if (settings.uiAccent === 'ember') root.removeAttribute('data-accent');
  else root.setAttribute('data-accent', settings.uiAccent);
}
applyAccent();

// アプリ内の揺れ軽減設定をルートクラスへ反映し、CSSアニメも止める
// 実効reduceMotion = アプリ内設定 OR OSの prefers-reduced-motion。
// CSSは@mediaでOSを見るが、JS/WebGL駆動の演出(宇宙背景・被弾クロマ)はここで統合する
function effectiveReduceMotion(): boolean {
  return (
    settings.reduceMotion ||
    (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  );
}
function applyMotion(): void {
  const rm = effectiveReduceMotion();
  document.documentElement.classList.toggle('reduce-motion', rm);
  spaceBg?.setReduceMotion(rm);
}
applyMotion();

let match: Match | null = null;
let matchConstructor: typeof import('./game/match').Match | null = null;
let gameRuntimePromise: Promise<typeof import('./game/match').Match> | null = null;
let launching = false;
let chromaTimer = 0; // 被弾クロマアベの後始末タイマー(連続被弾で積み重ねない)
let mode: 'menu' | 'playing' | 'paused' | 'result' | 'finalkillcam' | 'photo' = 'menu';
let photoMode: PhotoMode | null = null; // R54-F7: フォトモード(mode==='photo' 中のみ非null)
// ファイナルキルカム中はポインタロックを解いていて Input がクリックを拾わないため、直接受ける
let fkStartedMs = 0;
let fkClicked = false;
window.addEventListener('pointerdown', () => {
  if (mode === 'finalkillcam' && finalKillcamClickSkips(performance.now(), fkStartedMs)) {
    fkClicked = true;
  }
});
let combatLoopsPaused = false; // 戦闘ループ音の一時停止状態(遷移時のみAPIを叩く)
let lastSelection: MenuSelection | null = null;
let activeMissionId: string | null = null; // ストーリー進行中のミッションID(なければ通常戦)

// 物理エンジンと約1万行の試合ランタイムはタイトル/装備画面では不要なので、最初の
// 出撃時にだけ同時取得する。Promiseを共有して連打やリスタートでも二重初期化しない。
async function ensureGameRuntime(): Promise<typeof import('./game/match').Match> {
  if (matchConstructor) return matchConstructor;
  if (!gameRuntimePromise) {
    gameRuntimePromise = Promise.all([
      import('@dimforge/rapier3d-compat'),
      import('./game/match'),
    ]).then(async ([rapier, runtime]) => {
      await rapier.default.init();
      matchConstructor = runtime.Match;
      return runtime.Match;
    });
  }
  try {
    return await gameRuntimePromise;
  } catch (error) {
    // 一時的な通信失敗後に再試行できるよう、失敗Promiseをキャッシュし続けない。
    gameRuntimePromise = null;
    throw error;
  }
}

function setLaunchLoading(visible: boolean): void {
  document.documentElement.classList.toggle('runtime-loading', visible);
  menuRoot!.setAttribute('aria-busy', String(visible));
}

// 共通の出撃処理。configを組んでMatchを起動しHUD/ロックへ遷移する
async function launch(config: MatchConfig): Promise<void> {
  if (launching) return;
  launching = true;
  cancelPendingThumbs(); // V32: 試合中のサムネ生成ヒッチ防止(メニュー復帰時に自動再キュー)
  // AudioContextの解錠はユーザージェスチャの同期区間で済ませ、遅延import後に失効させない。
  sounds.ensure();
  setLaunchLoading(true);
  // 本体の読込や組み立てと並行して、この試合の素材も取り始める(展開と適用は試合側)
  void warmMatchAssets(
    { stageId: config.stage.id, mode: config.mode },
    resolveGraphicsTier(settings.graphicsQuality, hasWebGL2),
  );
  let MatchRuntime: typeof import('./game/match').Match;
  try {
    MatchRuntime = await ensureGameRuntime();
  } catch {
    setLaunchLoading(false);
    launching = false;
    showFatal('ゲーム本体の読み込みに失敗しました。通信環境を確認して、もう一度お試しください。');
    return;
  }
  try {
    // reduceMotionは共有settingsを書き換えない(保存設定/SYSTEMチェックボックスの汚染防止)。
    // MatchはこれまでどおりsettingsのreduceMotion(アプリ設定)を参照する。OSのprefers-
    // reduced-motionはCSS(@media)側で尊重される
    // リスタート経路の二重起動防止→ステージの空間残響→環境音ベッドの順に音場を用意
    sounds.stopAmbience();
    // ★V-D MEDIUM修正: 前試合のdisposeは音場セットアップの「前」に行う。前試合が黒雷帝で
    // 終わっていると dispose→setEmperorBgm(null) が退避プロファイル(前ステージ曲)を復元する
    // ため、後置きだと新ステージの setMusicProfile を上書きして曲を取り違える(「次のミッション」経路)
    match?.dispose();
    // 適応DPRの状態を初期化(前試合の解像度スケール段を持ち越さない)。共有rendererの
    // pixelRatioも基準へ戻す(これを怠ると新試合のcomposerが低下値を継承し複利で劣化する)
    resolution.reset();
    baseDpr = resolveRenderPixelRatio(
      window.innerWidth,
      window.innerHeight,
      window.devicePixelRatio,
      graphicsTier,
    );
    renderer.setPixelRatio(baseDpr);
    sounds.setReverb(deriveReverbPreset(config.stage));
    // BGMをステージのムード別プロファイルへ。ゾンビは専用の不穏→高揚プロファイル、
    // 夜市yoichiのみネオン特化。それ以外はステージのムード。かっこいい軍事エレクトロニカ
    const bgmMood = resolveMood(config.stage.palette);
    const bgmKey: BgmProfileKey =
      config.mode === 'zombie'
        ? 'zombie'
        : bgmMood === 'night' && config.stage.id === 'yoichi'
          ? 'night-neon'
          : bgmMood;
    sounds.setMusicProfile(bgmKey, motifWeightForMission(config.mission));
    sounds.startAmbience(config.stage);
    const starting = new MatchRuntime(
      config,
      settings,
      input,
      sounds,
      window.innerWidth / window.innerHeight,
      renderer,
      new Set<string>(profile.unlockedMedals),
    );
    match = starting;
    await starting.prepareRendering();
    if (match !== starting) return; // 準備中に破棄された
    hud.reset();
    // BO2 ミニマップ: 試合ごとにステージのボックスデータをセットアップ
    hud.setupMinimap(match.minimapBoxes(), config.stage.size);
    hud.show();
    spaceBg?.stop(); // 出撃中はメニュー背景の宇宙レンダラを止める(RAF/GPU圧迫防止)
    menu.hide();
    input.flushEdges();
    mode = 'playing';
    input.requestLock(renderer.domElement);
  } catch (error) {
    console.error('試合の初期化に失敗しました', error);
    match?.dispose();
    match = null;
    sounds.quiesce();
    showFatal('試合の初期化に失敗しました。ページを再読み込みして、もう一度お試しください。');
  } finally {
    setLaunchLoading(false);
    launching = false;
  }
}

function startMatch(selection: MenuSelection): void {
  if (launching) return; // 準備中の出撃の選択内容を書き換えない
  lastSelection = selection;
  activeMissionId = null;
  // gen-* のプロシージャルIDも解決できるようフォールバックさせる
  const stage = stageDefFromId(selection.stageId) ?? stageById(selection.stageId);
  // R54-F5 輪廻(ローグラン): 95R拳銃(旧ミサゴ、id:misago-pistol)のみ・R1固定・救済系オプション無効(純度優先v1)。
  // 排他はUI(menu)でも無効化するが、転記段階でも構造的に落とす(二重の安全)
  const rogue = selection.mode === 'zombie' && selection.rogueRun === true;
  // お守りと継承パークは出撃の入口(出撃画面・武器庫・再出撃)で食い違わないよう、ここで毎回決める
  const charm = rogue ? undefined : (profile.charms?.equipped ?? undefined);
  launch({
    stage,
    mode: selection.mode,
    primaryId: rogue ? 'misago-pistol' : selection.primaryId,
    attachments: rogue ? [] : selection.attachments,
    grenade: selection.grenade,
    difficulty: selection.difficulty,
    durationS: settings.matchLengthS,
    scoreAttack: selection.mode === 'score',
    secondaryId: rogue ? 'misago-pistol' : selection.secondaryId,
    rogueRun: rogue,
    zombieStartRound: rogue ? undefined : selection.zombieStartRound,
    hellMode: rogue ? false : (selection.hellMode ?? false),
    allGiantMode: rogue ? false : (selection.allGiantMode ?? false),
    // R53-W2 M2b: MN2凍結契約の転記(お守り/継承パーク。ゾンビモードのみ効果)
    charm,
    carriedPerk: resolveCarriedPerk(charm, readLastZombiePerk()),
    // ★V-D HIGH修正: medalCounts['kokurai-kill']は「初キルメダルの発火回数≒試合数」で
    // キル数ではない。刀身雷脈(黒雷百殺=100キル)の基底は生涯キル累計を使う
    kokuraiKillsBase: profile.kokuraiKillsTotal ?? 0,
  });
}

// ストーリー・ミッションを起動する。武器は自由選択(省略時=支給武器)
let activeMissionPrimary: string | null = null; // リトライ時に選択武器を引き継ぐ
let activeMissionDifficulty: 'easy' | 'normal' | 'hard' | undefined; // 同じく難易度
function startMission(
  missionId: string,
  primaryId?: string,
  missionDifficulty?: 'easy' | 'normal' | 'hard',
): void {
  const mission = missionById(missionId);
  if (!mission || launching) return;
  // 別ミッションへ移る時は前回の選択武器を持ち越さない(支給武器を黙って上書きしない)。
  // 同一ミッションのリトライのみ選択を引き継ぐ
  if (missionId !== activeMissionId) activeMissionPrimary = null;
  activeMissionDifficulty = carryMissionChoice(
    missionId === activeMissionId,
    missionDifficulty,
    activeMissionDifficulty,
  );
  activeMissionId = missionId;
  activeMissionPrimary = primaryId ?? activeMissionPrimary ?? mission.primaryId;
  lastSelection = null;
  const stage = stageDefFromId(mission.stageId) ?? stageById(mission.stageId);
  launch({
    stage,
    mode: 'story',
    primaryId: activeMissionPrimary,
    attachments: [],
    grenade: 'frag',
    difficulty: mission.difficulty,
    durationS: mission.durationS,
    mission,
    // R53-W2 M2b: ブリーフィング難易度(MN2凍結契約。undefined=normal扱い)
    missionDifficulty: activeMissionDifficulty,
    // ★V一括修正: 帝王システムはストーリーでも発動する(c10はfists支給)ため、
    // 刀身雷脈の生涯累計はミッション経路にも供給する
    kokuraiKillsBase: profile.kokuraiKillsTotal ?? 0,
  });
}

// ── R54-F7 フォトモード遷移 ─────────────────────────────────────────
// 入場はポーズ画面のボタンのみ。試合は main が update()/frame() を呼ばないことで
// 「構造的に」凍結する(物理/AI/弾は進まない)。render() だけ再開して自由カメラで映す。
function enterPhoto(): void {
  if (!match || mode !== 'paused') return;
  mode = 'photo';
  menu.hide();
  hud.hide(); // HUDルートを非表示(ポーズ復帰時に exitPhoto が戻す)
  photoMode = new PhotoMode({
    camera: match.camera,
    input,
    stageSize: match.stageSize,
    canvas: renderer.domElement,
    filterAvailable: match.photoFilterAvailable,
    setFilter: (m) => match?.setPhotoFilter(m),
    reduceMotion: effectiveReduceMotion(),
    onExit: leavePhoto,
  });
  // R58-F W3: viewmodel(銃+腕)はカメラ子のため自由カメラでも右下に映り込む → フォト中は隠す
  match.setViewmodelVisibleForPhoto(false);
  photoMode.enter();
  input.requestLock(renderer.domElement);
}

function exitPhoto(): void {
  if (!photoMode) return;
  photoMode.dispose(); // フィルタ0復帰+DOM解除+fov復元(姿勢は次のsyncCameraが取り戻す)
  photoMode = null;
  match?.setViewmodelVisibleForPhoto(true); // R58-F W3: フォト退出でviewmodel復元
  // フォト中に押されたキーの立ち上がり残骸(SPACE=jump等)を再開後の試合へ漏らさない
  for (const a of [
    'jump',
    'crouch',
    'sprint',
    'forward',
    'back',
    'left',
    'right',
    'weapon1',
    'weapon2',
    'grenade',
    'streak1',
    'streak2',
    'interact',
  ] as const) {
    input.wasPressed(a);
  }
  hud.show();
  mode = 'paused';
  menu.showPause();
}

// ロック中は解除すれば onLockChange が退出させる。ロックが無ければ直接抜ける
function leavePhoto(): void {
  if (input.locked) input.exitLock();
  else exitPhoto();
}

// direct=true はロックを待たずに戻る(パッドはロックを取れないことがある)。
// マウス操作ではロックが取れてから onLockChange が再開させる
function resumeFromPause(direct: boolean): void {
  sounds.ensure();
  if (direct && mode === 'paused') {
    input.flushEdges();
    mode = 'playing';
    menu.hide();
  }
  input.requestLock(renderer.domElement);
}

const menuCallbacks: MenuCallbacks = {
  onStart: startMatch,
  onStartMission: startMission,
  onResume: () => resumeFromPause(input.lastDevice === 'gamepad'),
  onRestart: () => {
    if (activeMissionId) startMission(activeMissionId);
    else if (lastSelection) startMatch(lastSelection);
  },
  onQuit: () => {
    // 準備中の試合を破棄すると、描画の準備が終わらなくなり操作を受け付けなくなる
    if (launching) return;
    match?.dispose();
    match = null;
    sounds.quiesce(); // 音の後始末を単一路に集約(残響テール/BGM/環境音/瀕死こもり)
    hud.hide();
    mode = 'menu';
    spaceBg?.start(); // メニューへ戻ったら宇宙背景を再開
    menu.showMain();
  },
  onPhoto: () => enterPhoto(),
  onSettingsChanged: () => {
    sounds.setVolumes(
      settings.volMaster,
      settings.volSfx,
      settings.volUi,
      settings.musicVolume,
      settings.voVolume,
    );
    applyUiScale();
    applyAccent();
    applyMotion();
    input.setGamepadBindings(settings.gamepadBindings);
    input.setVibration(settings.gamepadVibration);
    sounds.setMusicEnabled(settings.musicEnabled);
  },
};
const menu: MenuApi = USE_UI2
  ? new (await import('./ui2/menu2')).Menu2(
      menuRoot,
      settings,
      profile,
      menuCallbacks,
      input,
      sounds,
    )
  : new (await import('./ui/menu')).Menu(menuRoot, settings, profile, menuCallbacks, input);

// 初回はメニュー表示なので宇宙背景を起動する(ui2ではspaceBg=nullのため自然に不使用)
spaceBg?.start();
// メニューへ宇宙背景を渡す(ページ連動カメラ/DoF風/初回focus即送出はattachBg内で駆動)
if (spaceBg) menu.attachBg(spaceBg);

// ── 待ち時間の先読み ──
// タイトルやメニューで操作を待つ間に、出撃で必ず使うものを取っておく。節約設定や遅い回線では取らない
function warmForNextMatch(): void {
  if (launching || (mode !== 'menu' && mode !== 'result') || !allowsPrefetch(connectionHints())) return;
  warmRuntimeModules();
  const intent = menu.peekIntent?.();
  if (intent) {
    void warmMatchAssets(intent, resolveGraphicsTier(settings.graphicsQuality, hasWebGL2));
  }
}
let warmTimer = 0;
menuRoot.addEventListener(
  'click',
  () => {
    // 選び直している間は取らず、落ち着いた時の選択を取る
    window.clearTimeout(warmTimer);
    warmTimer = window.setTimeout(warmForNextMatch, 300);
  },
  true,
);
runWhenIdle(() => {
  warmForNextMatch();
  return true;
});
// 通信を伴わない組み立て(一人称の手の形)は、回線の条件に関係なく少しずつ済ませる
runWhenIdle((budgetMs) => menu.prewarm?.(budgetMs) ?? true);

input.onLockChange((locked) => {
  // R54-F7: フォトモード中のロック離脱(ESC)=フォト終了→ポーズへ復帰
  if (!locked && mode === 'photo') {
    exitPhoto();
    return;
  }
  // ファイナルキルカム中はロック離脱でもポーズしない(再生を継続させる)
  if (!locked && mode === 'playing' && match && !match.over) {
    mode = 'paused';
    menu.showPause();
  } else if (locked && mode === 'paused') {
    mode = 'playing';
    menu.hide();
  }
});

window.addEventListener('resize', () => {
  applyUiScale();
  baseDpr = resolveRenderPixelRatio(
    window.innerWidth,
    window.innerHeight,
    window.devicePixelRatio,
    graphicsTier,
  );
  renderer.setPixelRatio(baseDpr * DPR_STEPS[resolution.step]!);
  match?.setBasePixelRatio(baseDpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (match) match.resize(window.innerWidth, window.innerHeight);
  // 一時停止中は描画を止めているので、作り直された canvas を一度だけ描き直す
  if (match && mode === 'paused') match.render();
});

// タブ非表示中はRAFが止まりループ経由のpauseAmbienceが届かないため、ここで直接沈める。
// 復帰時はループの既存配線(playing中はpauseAmbience(false))が次フレームで戻す
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    sounds.pauseAmbience(true);
    sounds.pauseCombatLoops(true);
    combatLoopsPaused = true; // 次に playing になったフレームで戻す
  }
});

// R12軽量化(適応DPR): 判断は core/adaptive-resolution.ts
const resolution = new AdaptiveResolution();
function adaptResolution(dt: number, nowMs: number): void {
  if (!match || mode !== 'playing') return;
  const scale = resolution.sample(dt, nowMs);
  if (scale !== null) match.setResolutionScale(scale);
}

/** リザルト画面へ遷移する共通処理(通常終了 / ファイナルキルカム後のどちらからも呼ぶ) */
function showResult(): void {
  mode = 'result';
  hud.hide();
  sounds.stopCombatLoops();
  const result = match!.result();
  if (activeMissionId) {
    const ms = match!.missionSummary();
    if (ms) {
      // ストーリーモードは常に非ゾンビ → XP_MUL_NORMAL
      const cp = applyCampaignMission(profile, ms, XP_MUL_NORMAL);
      saveProfile(profile);
      menu.showMissionResult(result, cp);
    } else {
      // ストーリー途中離脱のフォールバック(非ゾンビ → XP_MUL_NORMAL)
      menu.showResult(result, applyMatch(profile, result.summary, XP_MUL_NORMAL));
    }
  } else {
    const isZombie = lastSelection?.mode === 'zombie';
    // R35: ゾンビ×25 / 通常×500(progression.tsの定数)。超鬼畜モードはさらに×2
    // (旧spec「通常50→鬼畜100」の比率を新基礎値に対して維持)
    // 選択ではなく試合に適用された値を見る(輪廻は超鬼畜を外して始める)
    const isHell = match!.config.hellMode === true;
    const xpMul = (isZombie ? XP_MUL_ZOMBIE : XP_MUL_NORMAL) * (isHell ? 100 : 1);
    const isScore = lastSelection?.mode === 'score';
    const summary = isScore ? { ...result.summary, rated: false } : result.summary;
    const progress = applyMatch(profile, summary, xpMul, lastSelection?.mode);
    if (isScore && lastSelection) {
      recordScoreAttack(profile, lastSelection.stageId, result.summary.kills, progress);
    }
    saveProfile(profile);
    menu.showResult(result, progress);
  }
}

// ── ?perfhud=1: 軽量な自己計測オーバーレイ(既定OFF・出荷安全) ─────────────────
// R53 T5: 軽量化計画(perf work)の前提となるフレームタイム計測ハーネス。
// クエリが無ければ PERFHUD_ON=false のままで、リングバッファ書き込み含め
// 以下のperfhud関連コードは一切実行されない(DOM生成もされない)。
const PERFHUD_ON = new URLSearchParams(window.location.search).get('perfhud') === '1';
// 専用実測ハーネスだけが付けるクエリ。通常URLではfalseで、ゲームバランスへ影響しない。
const REALBENCH_ON = new URLSearchParams(window.location.search).has('realbench');
const ENEMY_AUDIT_ON = new URLSearchParams(window.location.search).has('enemyaudit');
const STAGE_AUDIT_ON = new URLSearchParams(window.location.search).has('stageaudit');
const ARM_AUDIT_ON = new URLSearchParams(window.location.search).has('armaudit');
const PERFHUD_BUF_SIZE = 256;
const perfhudBuf = PERFHUD_ON ? new Float32Array(PERFHUD_BUF_SIZE) : null;
let perfhudIdx = 0;
let perfhudFilled = 0;
let perfhudAcc = 0;
let perfhudLastNow = PERFHUD_ON ? performance.now() : 0;
// ゾンビ戦の参考値: レーダー可視(radarEnabled設定+射程+LOS)な敵数の概算。
// 真の総alive数はmatch.tsに専用アクセサが無いため未提供(-1=非対象/非表示)。
let perfhudZombieRound = -1;
let perfhudZombieVisible = -1;
let perfhudPlayerX = Number.NaN;
let perfhudPlayerZ = Number.NaN;
let perfhudEl: HTMLDivElement | null = null;
if (PERFHUD_ON) {
  perfhudEl = document.createElement('div');
  perfhudEl.id = 'perfhud';
  document.body.appendChild(perfhudEl);
}

// rAF実dtをリングバッファへ積み、0.5秒ごとにp50/p95・draw call数・(ゾンビ戦なら)
// 参考alive数をDOMへ書き戻す。バッファ書き込み自体はO(1)で毎フレームのコストは無視できる。
function perfhudSample(realDtS: number): void {
  if (!perfhudBuf || !perfhudEl) return;
  perfhudBuf[perfhudIdx] = realDtS * 1000;
  perfhudIdx = (perfhudIdx + 1) % PERFHUD_BUF_SIZE;
  if (perfhudFilled < PERFHUD_BUF_SIZE) perfhudFilled++;
  perfhudAcc += realDtS;
  if (perfhudAcc < 0.5) return;
  perfhudAcc = 0;
  const n = perfhudFilled;
  const sorted = Array.from(perfhudBuf.subarray(0, n)).sort((a, b) => a - b);
  const pct = (q: number) => sorted[Math.min(n - 1, Math.floor(q * n))] ?? 0;
  const calls = renderer.info.render.calls;
  const zLine =
    perfhudZombieRound >= 0 ? `\nZ R${perfhudZombieRound} VIS${perfhudZombieVisible}` : '';
  const positionLine =
    Number.isFinite(perfhudPlayerX) && Number.isFinite(perfhudPlayerZ)
      ? `\npos ${perfhudPlayerX.toFixed(2)},${perfhudPlayerZ.toFixed(2)}`
      : '';
  perfhudEl.textContent = `p50 ${pct(0.5).toFixed(2)}ms  p95 ${pct(0.95).toFixed(2)}ms\ncalls ${calls}${zLine}${positionLine}`;
}

const loop = new GameLoop(
  (dt) => {
    if (mode === 'playing' && match) {
      // R100ベンチが死亡→リザルト遷移を測定しないよう、固定更新ごとに生存を保証する。
      // Match側でもゾンビ限定。クエリなしの製品プレイは分岐1回だけで完全に従来挙動。
      if (REALBENCH_ON) match.debugBenchmarkKeepPlayerAlive();
      // 6兵種×14clipの近接撮影は実戦更新より長い。監査クエリ中のみ
      // AI/物理を進めたままプレイヤーへの命中を抑制し、構図を固定する。
      if (ENEMY_AUDIT_ON) match.debugPrepareEnemyAssetAudit();
      // ステージ実機証跡のみBot描画を除外。AI/物理/コライダは稼働する。
      if (STAGE_AUDIT_ON) match.debugPrepareStageAudit();
      match.update(dt);
      // 押下の一時状態は、固定更新が一度読んだ分だけ捨てる(描画だけのフレームでは残す)
      input.endTick();
    }
  },
  (dt) => {
    if (PERFHUD_ON) {
      // GameLoopのdtは復帰スパイク対策で250msにクランプされるため、計測HUDだけは
      // performance.now()の非クランプ実時間を使う。R100の長いGPU stallも過小表示しない。
      const now = performance.now();
      perfhudSample((now - perfhudLastNow) / 1000);
      perfhudLastNow = now;
    }
    // Options(ゲームパッド)で一時停止/再開。pointer lock のジェスチャ制約で
    // 再開はベストエフォート(失敗時は画面のクリックで取り直せる)
    // finalkillcam 中は pause ボタンをスキップとして下のブロックで使うため、ここでは消費しない
    if (mode !== 'finalkillcam' && input.consumePausePressed()) {
      // R54-F7: フォト中のOptionsはフォト終了(ポーズへ戻す)
      if (mode === 'photo') {
        leavePhoto();
      } else if (mode === 'playing') {
        // R60④: 純ゲームパッドはポインタロック未取得(=非trustedでrequestLock不可)のため、
        // 従来の exitLock 経由(onLockChange発火)ではポーズできず試合が止まらなかった。
        // マウス使用時(ロック中)は従来どおり exitLock→onLockChange に委ね、ロック非保持時
        // (=ゲームパッドのみ)は直接ポーズへ遷移する。wasLocked を先に捕捉して二重遷移を防ぐ。
        const wasLocked = input.locked;
        input.exitLock();
        if (!wasLocked) {
          mode = 'paused';
          menu.showPause();
        }
      } else if (mode === 'paused') {
        // R60④: 再開もロック非依存に。requestLock はマウス照準復帰のベストエフォート
        // (ゲームパッドでは gesture 制約で失敗するが、mode は直接 playing へ戻し menu を閉じる)。
        resumeFromPause(true);
      }
    }
    // メニュー(トップページ含む)をコントローラだけで操作する
    const nav = input.consumeUiNav();
    if (fatalShown) {
      if (nav.confirm) location.reload();
    } else if (mode !== 'playing' && mode !== 'photo') menu.handleGamepad(nav);
    if (match) {
      // match.over の検出を frame() より前に持ち上げ、突入フレームで frame() を呼ばないことで
      // effects.update の二重呼び出し(frame 内 + advanceFinalKillcam 内)を防ぐ。
      // match.over は前フレームの frame() 内で true になるため、次フレーム冒頭で確実に捕捉できる。
      if (mode === 'playing' && match.over) {
        input.exitLock();
        sounds.stopAmbience(); // リザルト画面で戦場の環境音が鳴り続けないように
        // R19: ファイナルキルカムが適用できる試合かを確認してから分岐する
        if (match.startFinalKillcam()) {
          mode = 'finalkillcam';
          fkStartedMs = performance.now();
          fkClicked = false;
          // R54-F7: シネマ帯バナー(最終キルの武器名+距離)を供給
          hud.showFinalKillcam(match.fkWeaponName, match.fkKillDistM);
          // R55 ④: 一人称キルカム(killer=プレイヤー)かをHud2へ通知しクロスヘア表示を切替
          // (classic hud.ts は三人称固定のため対象外。既存の showFinalKillcam/updateFinalKillcam
          // 共有シグネチャは変更しない=Hud|Hud2ユニオン呼び出しの型互換を保つ)
          if ('setFinalKillcamFirstPerson' in hud) {
            hud.setFinalKillcamFirstPerson(match.fkFirstPerson);
          }
          letterboxEl.style.opacity = '1';
        } else {
          showResult();
        }
      }
      // finalkillcam 中は advanceFinalKillcam が effects/atmosphere を自分で進めるので
      // frame() を呼ばない(effects.update の二重呼び出しによるトレーサー早期消滅を防ぐ)。
      // photo 中も呼ばない(完全凍結の静止画をカメラだけ動かして眺める仕様)
      if (mode !== 'finalkillcam' && mode !== 'photo') match.frame(dt, mode === 'playing');
      // 動的BGM/環境音: プレイ中だけ進める。ポーズは環境音を沈め、離脱で拍をリセット
      if (mode === 'playing') {
        sounds.tickBgm();
        sounds.tickAmbience();
        sounds.pauseAmbience(false);
        if (combatLoopsPaused) {
          sounds.pauseCombatLoops(false);
          combatLoopsPaused = false;
        }
      } else {
        sounds.stopBgm();
        if (
          (mode === 'paused' || mode === 'finalkillcam' || mode === 'photo') &&
          !combatLoopsPaused
        ) {
          sounds.pauseAmbience(true);
          sounds.pauseCombatLoops(true);
          combatLoopsPaused = true;
        }
        // perfhud: プレイ中でなければ前試合のゾンビ参考値を持ち越さない
        if (PERFHUD_ON) {
          perfhudZombieRound = -1;
          perfhudZombieVisible = -1;
        }
      }
      if (mode === 'playing') {
        const snap = match.snapshot();
        const scale = uiScale();
        const uiW = window.innerWidth / scale;
        const uiH = window.innerHeight / scale;
        hud.update(
          snap,
          uiW,
          uiH,
          (world) => match!.projectToScreen(world, uiW, uiH),
          input.isDown('scoreboard'),
        );
        if (PERFHUD_ON) {
          perfhudZombieRound = snap.zombieRound ?? -1;
          perfhudZombieVisible = snap.zombieRound !== undefined ? snap.enemyBearings.length : -1;
          perfhudPlayerX = snap.playerX;
          perfhudPlayerZ = snap.playerZ;
        }
        // 被弾時の一瞬のクロマアベ(色相シフト)。競技性に配慮し省モーション時はスキップ
        if (snap.tookDamage && !effectiveReduceMotion()) {
          const el = renderer.domElement;
          el.style.transition = 'filter 0.15s';
          el.style.filter = 'saturate(1.8) hue-rotate(8deg)';
          if (chromaTimer) clearTimeout(chromaTimer);
          chromaTimer = window.setTimeout(() => {
            el.style.filter = 'none';
            chromaTimer = 0;
          }, 150);
        }
      }
      // R19: ファイナルキルカム再生フェーズ
      if (mode === 'finalkillcam') {
        // R56 W3 #2: over後は match.update() が呼ばれなくなり trailing 記録(post-kill
        // FK_WIN_POST秒ぶんのバッファ延長)が死コード化していた根治。finalkillcam中は
        // 毎フレームここから記録専用ティックを駆動する(物理/AI/スコアには触れない)。
        match.tickKillcamTrailing(dt);
        // スキップ: ジャンプ操作 / クリック / パッドのOptions
        const skipPressed = input.wasPressed('jump') || input.consumePausePressed() || fkClicked;
        const done = match.advanceFinalKillcam(dt) || skipPressed;
        // R53: ファイナルキルカムは三人称固定(R48)のためスコープ表示経路は撤去済み
        // (旧 match.fkScopeInfo 消費 → hud.updateFinalKillcam(flash, adsRatio, isScope))。
        hud.updateFinalKillcam(match.fkFlash);
        if (done) {
          letterboxEl.style.opacity = '0';
          hud.hideFinalKillcam();
          showResult();
        }
      }
      // R17: ポーズ/リザルト中はゲームを再描画しない(直前フレームで画面が静止する)。
      // ライブなWebGLキャンバスの上にポーズ幕の backdrop-filter が載ると、明るい空の
      // ステージで白く破綻する既知の禁止パターン(=白飛びバグ)を根絶する。GPUも節約。
      // R19: ファイナルキルカム中も描画継続する(再生映像のため必須)。
      // R54-F7: photo は update/frame 停止のまま render のみ再開(R17ゲートへの意図的追加)
      if (mode === 'playing' || mode === 'finalkillcam' || mode === 'photo') {
        if (mode === 'playing') adaptResolution(dt, performance.now());
        if (mode === 'photo') photoMode?.frame(dt); // 自由飛行カメラ(移動+視点)
        match.render();
        // キャプチャは render と同一タスク内が絶対条件(photo.ts afterRender の規約コメント参照)
        if (mode === 'photo') photoMode?.afterRender();
      }
    }
    input.endFrame();
  },
  (dt) => input.pollGamepad(dt, gamepadCfg(settings)),
);
loop.start();

// ── ポインタロックと描画先の喪失 ─────────────────────────────────────
// 監査クエリ中はロックを取れない headless でも試合を進める
const AUDIT_ON =
  REALBENCH_ON ||
  ENEMY_AUDIT_ON ||
  STAGE_AUDIT_ON ||
  ARM_AUDIT_ON ||
  new URLSearchParams(location.search).has('fkdemo');

function pauseMatch(): void {
  mode = 'paused';
  menu.showPause();
}

function pauseIfUnlocked(gamepad: boolean): boolean {
  const matchOver = match?.over ?? true;
  if (!shouldPauseUnlocked({ mode, locked: input.locked, gamepad, matchOver })) return false;
  pauseMatch();
  return true;
}

// 読み込みが長いと出撃の操作が失効してロックを拒まれる。操作できないまま試合が進まないよう止める
document.addEventListener('pointerlockerror', () => {
  if (!AUDIT_ON) pauseIfUnlocked(input.lastDevice === 'gamepad');
});
renderer.domElement.addEventListener('mousedown', () => {
  if (canRelock(mode, input.locked, match?.over ?? true)) input.requestLock(renderer.domElement);
});
window.addEventListener('keydown', (e) => {
  // preventDefault で、同じ Esc がメニューの「戻る」(再開)にも使われないようにする
  if (e.code === 'Escape' && pauseIfUnlocked(false)) e.preventDefault();
});
// Ctrl+W などはページから止められないので、試合中に閉じる時は確認を出す
window.addEventListener('beforeunload', (e) => {
  if (AUDIT_ON || !guardsUnload(mode)) return;
  e.preventDefault();
  e.returnValue = '';
});
// GPUのリセットやスリープ復帰で描画先を失う間は止め、戻ったら空の反射を焼き直す
renderer.domElement.addEventListener('webglcontextlost', () => {
  if (mode !== 'playing') return;
  if (input.locked) input.exitLock(); // onLockChange が一時停止する
  else pauseMatch();
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  keepPrograms(renderer); // three がプログラムの一覧ごと作り直す
  match?.rebakeEnvironment();
  if (match && mode === 'paused') match.render();
});

// R55 ④ 実機目視用デバッグフック(本番無影響)。URLに ?fkdemo を付けて対戦中に devtools
// コンソールで __fkDemo() を呼ぶと、直近の生存botをプレイヤーが倒したことにして試合を
// 即座に終了させ、既存の over 検出経路でファイナルキルカム(一人称)を強制発火できる。
// ?fkdemo が無ければ window.__fkDemo は一切登録されない(完全に無害)。
if (new URLSearchParams(location.search).has('fkdemo')) {
  (window as unknown as { __fkDemo?: (victimUid?: number) => boolean }).__fkDemo = (victimUid) => {
    if (mode !== 'playing' || !match) return false;
    return match.debugForceFinalKill(victimUid);
  };
}

// Blenderステージの入口・内部を再現可能な座標から撮る実シーンQA用。
// 通常URLにはグローバル自体を登録せず、`?stageaudit` のheadless監査だけが
// プレイヤーの監査姿勢を固定できる。
if (STAGE_AUDIT_ON) {
  type StageAuditWindow = Window & {
    __hibanaStageAudit?: {
      snapshot: () => ReturnType<Match['debugStageAuditSnapshot']>;
      setPose: (
        x: number,
        z: number,
        targetX: number,
        targetZ: number,
      ) => ReturnType<Match['debugSetStageAuditPose']>;
    };
  };
  (window as StageAuditWindow).__hibanaStageAudit = {
    snapshot: () => match?.debugStageAuditSnapshot() ?? null,
    setPose: (x, z, targetX, targetZ) =>
      match?.debugSetStageAuditPose(x, z, targetX, targetZ) ?? null,
  };
}

// 全武器の手指／リロード意味フレームを撮るheadless監査専用。通常URLには
// グローバル自体が無く、Weaponの弾数・入力・ゲーム進行も変更しない。
if (ARM_AUDIT_ON) {
  type ArmAuditWindow = Window & {
    __hibanaArmAudit?: {
      setReloadRatio: (ratio: number | null) => number | null;
      setLeftHandDelta: (
        delta: readonly [number, number, number, number, number, number] | null,
      ) => readonly [number, number, number, number, number, number] | null;
    };
  };
  (window as ArmAuditWindow).__hibanaArmAudit = {
    setReloadRatio: (ratio) => match?.debugSetArmAuditReloadRatio(ratio) ?? null,
    setLeftHandDelta: (delta) => match?.debugSetArmAuditLeftHandDelta(delta) ?? null,
  };
}

// Blender敵兵の実シーンQA用。通常URLではグローバルも分岐先の処理も
// 存在せず、`?enemyaudit` を明示したheadless検証だけが読み取り/クリップ駆動を行う。
if (ENEMY_AUDIT_ON) {
  type EnemyAuditWindow = Window & {
    __hibanaEnemyAudit?: {
      snapshot: () => ReturnType<Match['debugEnemyAssetSnapshot']>;
      playClip: (
        clip: string,
        variantId?: string,
        holdS?: number,
        startAt01?: number,
        framingYawDeg?: number,
        framingDistanceM?: number,
        preferredUid?: number,
      ) => number | null;
      forceLod: (level: number, variantId?: string, holdS?: number) => number | null;
      frameActor: (
        uid: number,
        yawDeg?: number,
        distanceM?: number,
        holdS?: number,
        throughReplay?: boolean,
      ) => number | null;
    };
  };
  (window as EnemyAuditWindow).__hibanaEnemyAudit = {
    snapshot: () => match?.debugEnemyAssetSnapshot() ?? null,
    playClip: (
      clip,
      variantId,
      holdS,
      startAt01,
      framingYawDeg,
      framingDistanceM,
      preferredUid,
    ) =>
      match?.debugEnemyAssetPlayClip(
        clip,
        variantId,
        holdS,
        startAt01,
        framingYawDeg,
        framingDistanceM,
        preferredUid,
      ) ?? null,
    forceLod: (level, variantId, holdS) =>
      match?.debugEnemyAssetForceLod(level, variantId, holdS) ?? null,
    frameActor: (uid, yawDeg, distanceM, holdS, throughReplay) =>
      match?.debugEnemyAssetFrameActor(uid, yawDeg, distanceM, holdS, throughReplay) ?? null,
  };
}
