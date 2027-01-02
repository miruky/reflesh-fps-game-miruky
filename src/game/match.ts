import RAPIER from '../sim';
import * as THREE from 'three';
import { ESCORT_BULLET_MUL, StoryEngine, type StoryHost } from './story-engine';
import { SoundKit, botSoundProfile, weaponSound } from '../core/audio';
import { Input } from '../core/input';
import { mulberry32, type Rand } from '../core/rng';
import { RADAR_RANGE_M, resolveGraphicsTier, type GraphicsQuality, type Settings } from '../core/settings';
import { projectileGeometry, projectileMaterial } from '../render/fx/projectiles';
import { CARGO_ARRIVE_S, CRATE_FALL_S, StreakCraft, type CrateView } from '../render/streak-craft';
import { ZoneFlag, lightShaft, propMesh, removeGlow, zoneMark } from '../render/objective-props';
import { Effects } from '../render/effects';
import type { FxSurface } from '../render/fx/combat-fx';
import type { ShellKind } from '../render/fx/shells';
import { Spring } from '../core/spring';
import { shotFeel } from './gunfeel';
import { CameraRecoil, type RecoilStep } from './recoil';
import { loadGunModels } from '../render/gun-assets';
import { ViewModel } from '../render/viewmodel';
import { setCompileContext, trimPrograms } from '../render/compile-guard';
import { launchMark } from '../core/launch-marks';
import { gpuSettled, showEverything } from '../render/first-draw';
import { PointLightSlots } from '../render/light-slots';
import { EmperorFx } from '../render/emperor/fx';
import { EmperorEnvApplier } from '../render/emperor/env';
import { HUE } from '../render/emperor/palette';
import { EmperorOverlay } from '../ui2/emperor-overlay';
import { ZombieDirector } from './zombie-director';
import { chasesWithoutSight } from './mission-rules';
import { groundBelow, hasStandingRoom } from './stand-point';
import { createPhysicsWorld, warmUpPhysics } from './physics-world';
import { TrainingRange } from './training-range';
import {
  PLAYER_FEET_OFFSET,
  ULT_ON_DAMAGE_PER_HP,
  hitToi,
  type ColliderTag,
  type DarkSlashWave,
  type RayHitLike,
  type TrainingTarget,
} from './match-contracts';
export {
  PLAYER_FEET_OFFSET,
  ULT_ON_DAMAGE_PER_HP,
  hitToi,
  type ColliderTag,
  type DarkSlashWave,
  type RayHitLike,
  type TrainingTarget,
} from './match-contracts';
import {
  ACQUIRE_CONE_DEG,
  adsSensScale,
  aimAssistDelta,
  AIM_PARTS,
  DRONE_AIM_PARTS,
  TANK_AIM_PARTS,
  TURRET_AIM_PARTS,
  type PartOffset,
  bulletBendFraction,
  BULLET_MAG_CONE_DEG,
  BULLET_MAG_MAX_DEG,
  BULLET_MAG_CONE_SCOPED_DEG,
  BULLET_MAG_MAX_SCOPED_DEG,
  SNIPER_SNAP_CONE_DEG,
  CLASS_AA_MUL,
  distanceFactor,
  MOUSE_AA_SCALE,
  PART_PULL_SCALE,
  rankAimPoints,
  SLOWDOWN_CONE_DEG,
  slowdownFactor,
  snapPulse,
  wrapAngle,
  type AimPart,
} from './aimassist';
import { applyAttachments } from './attachments';
import { resolveOpticId, OPTIC_SPECS } from './optics';
import {
  coneOffset,
  damageAtDistance,
  partFromHitHeight,
  partMultiplier,
  penetrationFactor,
  type HitPart,
} from './ballistics';
import { breathStep, BREATH_MAX_S, lissajousSway, swayAmp, SWAY_AMP_DEG } from './scope';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import {
  Bot,
  BOT_NAMES,
  HIP_OFFSET_Y,
  KIND_TUNING,
  tuningFor,
  ZOMBIE_KCC_LOD_NEAR_M,
  ZOMBIE_CLIMB_MAX_H,
  type BotKind,
  type Difficulty,
  type BotContext,
  type BotTier,
  type BotTuning,
  type HumanoidCrowdPose,
} from './bot';
import { BotField, type Candidate } from './ai/field';
import type { Mind } from './ai/mind';
import { missionSkill, skillFor } from './ai/skill';
import type { Goal } from './ai/world';
import { HumanoidCrowdRenderer, HUMANOID_CROWD_INSTANCED } from '../render/humanoid-crowd';
import type { MissionDef } from './campaign';
import { deriveSurfaceMaterials, surfaceFromColor } from './materials';
import { closestApproach } from './whizz';
import { Atmosphere, resolveMood } from '../render/atmosphere';
import { createGradePass } from '../render/grade';
import { BloomPass, prewarmPostChain, SmaaOutputPass } from '../render/post-chain';
import { PostFXPass } from '../render/postfx';
import { N8AOPass } from 'n8ao';
import { GodRaysPass } from '../render/godrays';
import { AdsDofPass } from '../render/dof';
import { patchPcss, unpatchPcss, isPcssPatched } from '../render/pcss';
import '../render/shadow-facing';
import { COMPARED_SHADOW } from '../render/shadow-compare';
import { ShadowReuse } from '../render/shadow-reuse';
import { AutoExposure } from '../render/exposure';
import { buildWorld, type World } from '../render/world/build-world';
import { buildWorldProps, type WorldProps } from '../render/world/props';
import { shoreGround } from '../render/world/skyline';
import { blankEnvironment } from '../render/world/sky';
import { requestStagePrograms, StageLook } from '../render/world/stage-look';
import { sunLightColor } from '../render/world/world-light';
import { EnemyAssetPipeline, enemyVariantFor, type EnemyAssetAuditSnapshot } from '../render/enemy-asset-pipeline';
import { ZombieHorde } from '../render/zombie-horde';
import type { SoldierInput } from '../render/soldier-rig';
import {
  isMergedPostRendererLabel,
  isSoftwareRendererLabel,
  rendererLabel,
  supportsAdvancedRendering,
  supportsN8aoRendering,
} from '../render/render-budget';
import {
  freezeStaticMatrices,
  separateInstancedDepth,
  splitDoubleSided,
} from '../render/static-scene';
import { KillcamController, FK_WIN_POST } from './killcam';
import { gunModelsFor, programSamplesFor, reachableWeapons } from './program-samples';
import {
  bossNameOf,
  botDisplayName,
  DuelLedger,
  ggRankUpNotice,
  interactKeyLabel,
  objectiveView,
  plateScores,
  scoreboardBots,
  sndCarrierIsPlayer,
  WaypointBoard,
} from './match-hud-view';
import { selectHighlights } from './highlights';
import { ChaseNav, NavGrid } from './nav';
import { pickSignaller, runOutTo, squadSpot } from './match-opening';
import { Finale, finaleKind, type FinaleShow } from './finale';
import { CaptureCredit, killsScore, matchOutcome } from './match-outcome';
import type { MissionSummary } from './progression';
import {
  MedalTracker,
  medalRank,
  type KillCtx,
  type MedalEvent,
  type MedalTier,
} from './medals';
import {
  explosionDamage,
  flashIntensity,
  GRENADE_KINDS,
  GRENADE_SPECS,
  GrenadeProjectile,
  type GrenadeKind,
  type SurfaceRaycast,
  trajectoryPoints,
  previewDurationS,
} from './grenades';
import {
  banjinStormYaw,
  blastReaches,
  pierceTargets,
  projectilePart,
  recordTrainingShot,
  sweepProjectile,
  type ShotCast,
  type TagOf,
  type TrainingHits,
} from './shot-rules';
import {
  DominationState,
  ENEMY_TEAM,
  GG_BOT_RANK_TUNING,
  GG_LADDER,
  GunGameState,
  HardpointState,
  KillConfirmState,
  MODE_DEFS,
  PLAYER_TEAM,
  ScoreBoard,
  TrainingStats,
  type ModeDef,
  type TeamId,
  type ZoneSnapshot,
} from './modes';
import { applyGravityStep, CAPSULE_RADIUS, Player } from './player';
import {
  
  
  
  
  
  
  
  POINTS,
  
  
  
  
  rollPowerUp,
  POWERUP_ROUND_CAP,
  
  
  
  
  
  
  
  
  
  
  SHELL_FRONT_REDUCTION,
  
  
  
  type ZombiePerkId,
  
  
  
  
} from './zombie-economy';
import {
  weaponIdByName,
  equippedCamoFor,
  applyCamoStats,
  DARK_MATTER_PROJECTILE_COLOR,
} from './camo';
import { loadProfile } from '../core/profile';
import {
  generateStage,
  type BoxSpec,
  type BuildingKind,
  type StageDef,
  type StageLayout,
  type MoodId,
} from './stage';
import { resolveZoneCenter } from './zone-placement';
import { StreakManager, STREAK_DEFS, type StreakIndex } from './scorestreaks';
import { canOpenCrate, countsAsPerson } from './streak-rules';
import { blinkEnd, carePackageSpot, turretSpot } from './streak-placement';
import type { ImpactMaterial, SurfaceMaterial } from './materials';
import { teamPalette, type TeamPalette } from './teamcolors';
import { Weapon, WEAPON_DEFS, SECONDARY_IDS, type WeaponClass, type WeaponDef } from './weapons';

// ── R54-W1 F1: match.ts分割リレー第1段 — 純関数クラスタを機能別モジュールへ抽出 ──
// 実装は weather.ts / match-helpers.ts へ「移動のみ」。既存のimport元
// (hud/menu/main/テスト8本)を無破壊にするため、公開面はここから re-export して維持する
// (match-golden.test.ts がこの表面を固定している)。
export { rollWeather } from './weather';
export type { WeatherKind } from './weather';
export {
  spawnDistScore,
  hotspotEma,
  bowChargeMultiplier,
  fanPelletYaw,
  minigunNextRpm,
  EXT_MAG_EXCLUDED_IDS,
  PAP_CAMO_BY_TIER,
  applyHellTuning,
  papInteractSealed,
  ninjaHp300Eligible,
  permanentDarkEmperorEligible,
  instaKillApplies,
  papTierAfterWallBuy,
  applyHellTierTuning,
  emperorChargeStageFor,
  isCrowdEligible,
  crowdSlotAction,
  applyMissionDifficultyTuning,
  splitRadioLines,
  resolveNaturalBotKind,
  shadowLodFlags,
  zombieHordeRanks,
  refundRound,
  shurikenDiscLife,
} from './match-helpers';
export { ckCamPos, ckSpeedAt, fkIsStale } from './killcam';
import { rollWeather } from './weather';
import type { WeatherKind } from './weather';
import {
  missionFields,
  spawnDistScore,
  hotspotEma,
  bowChargeMultiplier,
  fanPelletYaw,
  minigunNextRpm,
  
  
  
  
  ninjaHp300Eligible,
  permanentDarkEmperorEligible,
  instaKillApplies,
  
  applyHellTierTuning,
  emperorChargeStageFor,
  
  
  applyMissionDifficultyTuning,
  resolveNaturalBotKind,
  shadowLodFlags,
  DARK_SLASH_MAX,
  DARK_SLASH_RADIUS,
  HOSTILE_SLASH_DAMAGE,
  refundRound,
  shurikenDiscLife,
  nearestPartByTrueAngle,
  sniperPiercesAll,
  sniperWallDamageFactor,
  SNIPER_PIERCE_MAX_LEGS,
  SNIPER_WALL_PROBE_M,
} from './match-helpers';




/** 人や武器など組み込みの材質に足す、空の映り込みだけでは足りない分の明るさ */
const HEMI_FILL = 0.3;

const DEG = Math.PI / 180;
/** 準備がステージの質感の画像を待つ上限。通信が遅ければ平均色で始め、届いた順に絵が入る */
const STAGE_ASSET_WAIT_MS = 4000;
/** 兵士とゾンビの素材を待つ上限。回線が途中で止まると fetch は終わらないので、簡易人形で始めて届いたら差し替える */
const ACTOR_ASSET_WAIT_MS = 15_000;
/** 霞みを弱める割合。300m先の大型建築の輪郭が空に残る濃さにする */
const FAR_CLARITY = 0.7;
/** 持っていく銃のモデルを待つ上限 */
const GUN_WAIT_MS = 4000;
// R55 W-C3 [9]: ミニマップに登録する箱の最小フットプリント面積(m²)。buildProp() の
// 幹/支柱/竹稈など小物(prop:true だが decor:true ではない=幹は構造的に「幹単体」で
// 別途 decor:true の樹冠が上に乗る等)を w*d が小さいという理由だけで弾き、微小装飾の
// 矩形アイコンでミニマップが埋まる問題を解消する(中型建物/大型障害だけを残す)。
// 6m² ≈ 2m×3m 程度の小屋/大型什器サイズが下限の目安(電柱1m×1m/街灯1m×1m/竹0.2m×0.2m等は除外)。
const MINIMAP_MIN_AREA = 6;
const METAL_DISTRICTS = new Set<BuildingKind>(['refinery', 'station', 'tower']);

/** 箱の材質を、色と用途から決める。弾が当たった時に散る物と跡に使う */
function boxSurface(spec: BoxSpec): FxSurface | undefined {
  if (spec.glazing) return 'glass';
  const low = spec.y + spec.h / 2 < 0.45 && spec.w * spec.d > 40;
  if (low) return undefined; // 床の一部。場所の床の材質に従う
  const kind = surfaceFromColor(spec.color);
  const small = spec.w * spec.d < 30 && spec.h < 4;
  if (kind === 'sand' || kind === 'dirt') return spec.breakable || small ? 'wood' : 'concrete';
  if (kind === 'grass' || kind === 'wood') return 'metal'; // 緑や青に塗った箱は、鉄の塗装
  if (kind === 'snow') return 'concrete';
  return spec.district && METAL_DISTRICTS.has(spec.district) ? 'metal' : kind;
}

/** 着弾音の材質。水と体は、近い音の物で鳴らす */
const soundOf = (s: FxSurface): ImpactMaterial => (s === 'water' ? 'sand' : s === 'flesh' ? 'dirt' : s);

/** 遮蔽物の見た目ごとの材質(props-cover の RECIPES の名前) */
const MADE_OF: ReadonlyMap<string, FxSurface> = new Map(([
  ['metal', 'containers hvac uld tanks coal skipSoil skipRock barrels girders pipes rack shed cold booth'],
  ['wood', 'crates cratesBig cartons lumber logs deck planterWood stalls'],
  ['sand', 'sacks hesco straw'],
  ['dirt', 'tarps tent'],
  ['concrete', 'jerseys bricks blocks stones sandstones plinth wall tower boulders gabion planter planterPaint dock hut ibc'],
] as const).flatMap(([made, looks]) => looks.split(' ').map((look) => [look, made] as const)));

function shellKind(def: WeaponDef): ShellKind | null {
  if (def.class === 'launcher' || def.class === 'exotic' || def.shape === 'revolver' || def.shape === 'fists') return null;
  if (def.class === 'shotgun') return 'shotgun';
  if (def.class === 'pistol' || def.class === 'smg') return 'pistol';
  return def.class === 'sniper' || def.class === 'marksman' ? 'heavy' : 'rifle';
}

interface ShotHit {
  damage: number;
  headshot: boolean;
  point: THREE.Vector3;
  part: HitPart;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
/** 杖の雷が着弾して弾けている秒数 */
const STAFF_BURST_S = 0.34;
/** 作り置きの矢が向いている方 */
const ARROW_AHEAD = new THREE.Vector3(0, 0, -1);
const EXOTIC_HOLD_FIRE_IDS = new Set(['banjin-smg', 'fujin-fan', 'gouen-musket', 'shinkirou-sniper']);
const LOOK_BASE = 0.0022;
// ゲームパッドのヒップファイア時アシストゲート(マウスはADS時のみ、パッドは常時BO3準拠)
const HIP_GATE = 0.4;
// -1..1へクランプ(移動入力のORブレンド用)
const clampUnit = (v: number): number =>
  !Number.isFinite(v) ? 0 : v < -1 ? -1 : v > 1 ? 1 : v;
const PITCH_LIMIT = (89 * Math.PI) / 180;
const LEAN_ROLL = 0.2;
// ウォールラン時の視点ロール量(壁側へ傾ける)
const WALLRUN_VIEW_ROLL = 0.16;
// 高速移動でFOVを最大このぶん広げる(度)
const FOV_SPEED_KICK = 12;
// トラウマ式カメラシェイク。trauma^2 に比例して各軸を揺らす
/** 持ち替えで、前の銃を下げる時間(秒) */
const HOLSTER_S = 0.1;
/** 決着してからキルカメラへ移るまで(秒) */
const CLOSING_S = 1.25;
/** 始まりに、並んだ仲間が前へ走る時間(秒) */
const SQUAD_RUN_S = 2.2;
/** 走り出た仲間に、プレイヤーの所へ戻らせない時間(秒)。短いと、出てすぐ引き返してくる */
const SQUAD_LEAD_S = 10;
/** 走りながら引き金を引いてから、銃を構え直して撃てるまで(秒) */
const SPRINT_OUT_S: Record<WeaponClass, number> = {
  pistol: 0.06, smg: 0.07, exotic: 0.07, ar: 0.09, shotgun: 0.09, br: 0.1, marksman: 0.11, lmg: 0.13, sniper: 0.13, launcher: 0.13,
};
/** 撃ち終えてから走りへ戻るまで(秒)。短いと、単発の銃を1発撃つたびに構え直しになる */
const SPRINT_BACK_S = 0.28;
/** 倒した体が床に着くまで(秒) */
const BODY_LANDS_S = 0.72;
/** 手を離れた投げ物が、手元から射線へ寄り切るまで(秒) */
const TOSS_JOIN_S = 0.24;
const SHAKE_DECAY = 2.5;
const SHAKE_PITCH = 0.05;
const SHAKE_YAW = 0.05;
const SHAKE_ROLL = 0.07;
// アルティメット(オーバードライブ + グラビティスラム)。メーターは死亡しても消えない
const ULT_PASSIVE_PER_S = 1 / 110; // 何もしなくても約110秒で満タン
const ULT_ON_KILL = 0.12;
const ULT_ON_CAPTURE = 0.12;
const OVERDRIVE_DURATION = 6;
const OVERDRIVE_SPEED_MUL = 1.35;
const OVERDRIVE_RESIST = 0.5;
const SLAM_RADIUS = 8;
const SLAM_DAMAGE = 220;
// 本体中心がこのYを下回ったら「床を抜けた」とみなし救済する。床下面は-2(厚化後)、
// 正規地形は Y>=0 のみ。-8 は足元≈-9mで誤検出余地ゼロ(無限落下の構造的封じ込め)
const VOID_Y = -8;
const MELEE_RANGE = 2.2;
// R29: プレイヤー追従シャドウボックスの半径(m)。マップサイズ非依存の影テクセル密度を保つ
const SHADOW_FOLLOW_HALF = 70;
const MELEE_DAMAGE = 75;
const MELEE_COOLDOWN = 0.8;
// ── クナイ(ニンジャ・ダガー)専用パラメータ(素手=id 'fists' 装備時のみ) ──
const DAGGER_MELEE_RANGE = 3.2; // 薙ぎ払いのリーチ(拳の 2.6 より広い)
const DAGGER_MELEE_CONE = 0.34; // 前方コーンの内積しきい値(約±70°=広い薙ぎ払い)
// ── 黒技・シュヴァルツヴァルト(M ウルト: fists装備時のみ) ──
const SCHWARZWALD_DAMAGE = 800;     // 発動時の全域ダメージ(遮蔽無視)
const DARK_EMPEROR_DURATION = 300;  // 黒帝モードの持続秒(5分)
const DARK_EMPEROR_MUL_MELEE = 3;   // 通常攻撃/薙ぎ払いのダメージ倍率
const DARK_EMPEROR_MUL_BLINK = 3;   // ブリンク斬撃のダメージ倍率
const DARK_EMPEROR_MUL_SLAM = 4;    // ダイブスラムのダメージ倍率
const DARK_EMPEROR_MUL_ULTS = 2;    // F/B/N ウルトのダメージ倍率
const DARK_BLINK_RANGE = 10;        // 黒帝中のブリンク射程(通常7→10m)
const DARK_EMPEROR_COLOR = 0x1a0030;// 黒帝中の三日月/衝撃波の暗色
const DARK_SLASH_SPEED = 160; // R31: スナイパー級=マップ端まで約3秒
const DARK_SLASH_RANGE = 800; // R31: エリアどこからどこでも届く(描画距離と同値)
const DARK_SLASH_DAMAGE = 350;    // ダメージ(固定) — ③黒雷帝強化: 250→350
// ── ⑤ 雷帝/黒雷帝 AoE 攻撃 ──
const LIGHTNING_AOE_RADIUS = 7;           // 通常攻撃 AoE 半径(m)
const LIGHTNING_AOE_DAMAGE = 180;         // 通常攻撃 AoE ダメージ
const LIGHTNING_AOE_RADIUS_CHARGED = 22;  // 溜め最大時 AoE 半径
const LIGHTNING_AOE_AIM_RANGE = 60;       // 照準先レイキャストの最大距離(m)
const KOKURAITEI_AOE_DAMAGE = 300;        // 黒雷帝通常攻撃 AoE ダメージ — ③: 220→300
// ── 黒雷帝バフ ──
const KOKURAITEI_SPEED_MUL = 1.15;       // 移動速度+15%
const KOKURAITEI_DAMAGE_RESIST = 0.3;    // 被ダメ-30%
// ── 雷帝溜め最大: 超範囲多段落雷 ──
const RAITEI_CHARGE_COUNT_MIN = 12;      // 落雷本数(最小)
const RAITEI_CHARGE_COUNT_MAX = 16;      // 落雷本数(最大)
const RAITEI_CHARGE_SCATTER_R = 40;      // 散布半径(m)
const RAITEI_CHARGE_DMG = 120;           // 各落雷ダメージ(雷帝)
const RAITEI_CHARGE_DURATION = 1.2;      // 全落雷が落ちきるまでの秒数
const RAITEI_CHARGE_HIT_MAX = 3;         // 同一敵への最大ヒット回数
const RAITEI_CHARGE_IMPACT_R = 7;        // 各落雷の命中半径(m)
const KOKURAITEI_CHARGE_DMG = 150;       // 各落雷ダメージ(黒雷帝)
const SHINGETSU_DAMAGE = 1500;    // 真月 ステージ全体ダメージ
const SHINGETSU_CHARGE_S = 0.4;   // 真月 溜め秒数
const BLINK_RANGE = 7; // ブリンク斬撃の瞬間移動距離(m)。壁の手前で停止
const BLINK_DAMAGE = 130; // ブリンク斬撃で経路上の敵を切り裂くダメージ
const BLINK_RADIUS = 1.8; // ブリンク経路(線分)の判定太さ(m)
const BLINK_COOLDOWN = 0; // ブリンク斬撃のクールダウン(0=即連発。神化仕様)
const GOKURAI_GATHER_S = 1.1; // 極雷絶滅の溜めと静寂
const WIND_SHURIKEN_SPEED = 35; // m/s(45mを約1.3秒で駆け抜ける)
const WIND_SHURIKEN_RANGE = 45;
const NINJA_ULT_RADIUS = 12; // 素手ウルトの衝撃波半径(接地でも即発動)
const NINJA_ULT_DAMAGE = 260; // 素手ウルト衝撃波の中心ダメージ
const BOT_VIEW_DISTANCE = 60;
const BOT_VIEW_CONE_COS = Math.cos((75 * Math.PI) / 180);
// ── ① 戦闘引力(battle gravitation)──
// 直近の戦闘イベント(キル/発砲/被弾)位置のEMAを非交戦botの徘徊目標に供給する。
const HOTSPOT_DECAY_S = 10; // 最後の戦闘イベントからこの秒数でホットスポット失効
// 警戒中の拡張視野(半角95度)。全周検知は廃止し、警戒は「音源へ振り向く」調査行動で表現
const BOT_ALERT_CONE_COS = Math.cos((95 * Math.PI) / 180);
// スプリント/スライドの足音が聞こえる距離。しゃがみ/歩きは無音=背後忍び寄りが可能
const FOOTSTEP_HEAR_DIST = 8;
const BOT_FALLOFF = { start: 14, end: 40, minFactor: 0.6 };
export { PLAYER_NAME } from './match-helpers';
import { PLAYER_NAME } from './match-helpers';
const ZONE_RADIUS = 3.5;
const SPECTATE_RADIUS = 5.5;
const SPECTATE_HEIGHT = 3;
// 復帰までの2.5秒より長くして、途中で観戦の映像へ切り替わらないようにする
const KILLCAM_S = 2.6;
/** 倒れてから、自分の目のまま崩れ落ちる秒 */
const DEATH_FALL_S = 0.5;
const CAM_UP = new THREE.Vector3(0, 1, 0); // lookAt行列のワールド上方向
const CAM_BACK = new THREE.Vector3(0, 0, 1);
const ALERT_RADIUS = 35;
const ALERT_RADIUS_SUPPRESSED = 9;
// クッキング限界の直前で強制投擲し、手元爆発はさせない
const COOK_SAFETY_S = 0.25;
const FIRE_TICK_S = 0.5;


// ── R16 spot-time 知覚FSM(matchが積分する。calcSpotRateはraycast無しで毎フレーム)──
const BOT_CENTRAL_COS = Math.cos((22 * Math.PI) / 180); // 中心視野(この内側でconeFactor=1)
const SPOTTED_TH = 0.9; // 発見メータがこの値でSPOTTED(=combat)
const LOST_TH = 0.15; // この値まで下がるとLOST(=patrol)
const SPOT_DECAY = 0.55; // 非可視時の発見メータ減衰(/s)
const ENGAGE_GRACE_S = 0.6; // 見失い直後に lkp へ撃ち/寄り続ける猶予
const PAIN_SECTOR_COS = Math.cos((120 * Math.PI) / 180); // humanoid被弾時の±120°扇形(=-0.5)
const SPOT_CANDS = 3; // 遮蔽を調べる候補の数(近い順)
const SPOT_HEAD_SCRATCH = new THREE.Vector3();
const SPOT_EYE_SCRATCH = new THREE.Vector3();
const RAY_SCRATCH = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }); // rapier は値を写し取るので1本で足りる
function aimRay(origin: THREE.Vector3, dir: THREE.Vector3): RAPIER.Ray {
  const { origin: o, dir: d } = RAY_SCRATCH;
  o.x = origin.x;
  o.y = origin.y;
  o.z = origin.z;
  d.x = dir.x;
  d.y = dir.y;
  d.z = dir.z;
  return RAY_SCRATCH;
}
const SMOKE_A = new THREE.Vector3();
const SMOKE_B = new THREE.Vector3();
const BOT_SHOT_HEAR_M = 42;
// 敵の手榴弾。体力100の相手を1発では倒さず、逃げる時間も長めに取る
const BOT_FRAG = { ...GRENADE_SPECS.frag, name: '敵のフラグ', maxDamage: 78, radius: 6.5 };
const PLAYER_UID = -2; // 発見候補のプレイヤー識別(-1はBot既定の「対象なし」と衝突させない)
const ALERT_SPOT_MUL = 3.5; // 銃声を聞いた(alert)時の発見加速。既存モードの初弾遅延を+0.3s以内に保つ
const PAIN_SPOT_MUL = 5; // 撃たれた(pain)時は基準×この係数で即発見に近づける


// キルカメラの「KILLED BY」カードに出す、倒した相手の武器/機種ラベル
function killcamWeaponFor(killer: Bot): string {
  switch (killer.kind) {
    case 'humanoid': {
      const p = killer.tier === 'boss' ? 'ボス・' : killer.tier === 'elite' ? '精鋭・' : '';
      return `${p}アサルト`;
    }
    case 'drone':
      return 'ドローン機銃';
    case 'tank':
      return '戦車砲';
    case 'turret':
      return '固定砲台';
    case 'zombie':
      return 'ゾンビの爪';
    case 'master':
      return '達人・アサルト';
    case 'giant':
      return '巨躯の一撃'; // 巨躯は近接のみ(updateGiantは発砲経路を持たない)
    default: {
      const _exhaustive: never = killer.kind;
      return _exhaustive;
    }
  }
}


// ★1 影LOD: 全モードでプレイヤー最近接この体数のみ castShadow=true(影DCを一定に保つ)
const SHADOW_CASTER_CAP = 8;
// ★8 アニメLOD発動距離(この距離を超えたbotはsyncMeshのsin群をスキップ)
const ANIM_LOD_DIST_M = 50;
// F8 手裏剣discの飛行速度(m/s)。fireShurikenDiscのvelと寿命クランプの単一の真実
const SHURIKEN_DISC_SPEED = 60;
// ★4a aimAssistTarget粗ゲート用: AIM_PARTS/DRONE/TANK/TURRET全kindのdy絶対値の最大。
// 中心(bot.position)基準のレンジ/コーン判定にこの分だけマージンを持たせ、部位オフセットで
// 本来ヒットし得た候補を誤って弾かないことを保証する。
// V-W1レビュー: 全巨躯ゾンビはhead dy=0.88×1.35=1.188 が最大(TANKの1.0を上回る)→1.2に拡大
const AIM_PART_DY_MARGIN_M = 1.2;

// V-W1レビューC: スケール付きゾンビ(全巨躯 tuning.scale=1.35)は頭コライダーが scale 倍の
// 高さ/半径で生成される(bot.ts)ため、エイムアシストの head 部位オフセットも同倍率にしないと
// スナップ点が「胴カプセル上端と頭下端の隙間」へ落ちて頭に乗らない。scale値ごとに1回だけ
// 派生配列を生成してキャッシュ(head以外=胴カプセルは無スケールなので dy 据え置き)。
const scaledZombieAimPartsCache = new Map<number, readonly PartOffset[]>();
function zombieAimPartsForScale(scale: number): readonly PartOffset[] {
  if (scale === 1) return AIM_PARTS;
  let parts = scaledZombieAimPartsCache.get(scale);
  if (!parts) {
    parts = AIM_PARTS.map((p) => (p.part === 'head' ? { ...p, dy: p.dy * scale } : p));
    scaledZombieAimPartsCache.set(scale, parts);
  }
  return parts;
}
// snapshot() で中身が無い時に渡す空配列。毎コマ作らない(書き込まれたら例外になる)
const NO_ITEMS = Object.freeze([]) as never[];
const NO_SWAY = Object.freeze({ x: 0, y: 0 });
// ★5 ホットパス用スクラッチ(bot.getPositionInto の受け皿。逐次利用のみ=エイリアス無し)
const BOT_POS_SCRATCH = new THREE.Vector3();
const NAV_FROM_SCRATCH = new THREE.Vector3();
const NAV_TO_SCRATCH = new THREE.Vector3();
// T7 ホットループGC節約: bot.position系の一時差分ベクトル(足音オクルージョン判定・スタン
// スパーク位置)専用スクラッチ。他の用途と時分割共有しない(同フレーム内で使い切って捨てる値のみ)
// ★V-D修正: 黒転フォグlerp用スクラッチ(per-frameアロケ排除)
const KOKURAI_FOG_SCRATCH = new THREE.Color();
const KOKURAI_FOG_TARGET = new THREE.Color(0x0a0114);
const HOT_DIFF_SCRATCH = new THREE.Vector3();
// T7: bot.alertPos/lkp/lastTargetEye は Vector3|null の永続フィールド。既存インスタンスが
// あれば copy で使い回し、null のときだけ新規確保する(初回のみアロケーション、以降ゼロ割り当て)
function reuseVec3(cur: THREE.Vector3 | null, src: THREE.Vector3): THREE.Vector3 {
  if (cur) {
    cur.copy(src);
    return cur;
  }
  return src.clone();
}

// ── 試合の公開型(実体は match-types.ts — R54-W1 F1で型のみ移動、ランタイム影響ゼロ) ──
export type {
  MatchConfig,
  FeedEntry,
  MomentEvent,
  DamageNumber,
  ScoreRow,
  ZoneView,
  MatchResult,
  MatchSnapshot,
} from './match-types';
import type {
  MatchConfig,
  FeedEntry,
  MomentEvent,
  DamageNumber,
  ScoreRow,
  ZoneView,
  MatchResult,
  MatchSnapshot,
} from './match-types';

interface RayNormalHitLike extends RayHitLike {
  normal?: { x: number; y: number; z: number };
}

// R54 音響2: 音源方位と視線の内積<0=背後。dirToSourceは符号だけを使うため正規化不要
// (Match本体はWebGL依存のため、配線から抽出した純関数として単体テストする)
export function isBehindListener(forward: THREE.Vector3, dirToSource: THREE.Vector3): boolean {
  return forward.dot(dirToSource) < 0;
}

interface SmokeZone {
  pos: THREE.Vector3;
  radius: number;
  until: number;
}

// spot-time知覚の発見候補(距離+コーンを通過した最も近い敵対エンティティ)
interface SpotCand {
  eye: THREE.Vector3; // 目/頭の位置(発見完了で targetEye として供給)
  dist: number;
  coneDot: number; // bot facing との内積(視野中心度)
  isPlayer: boolean;
  uid: number; // プレイヤーは PLAYER_UID(-2)
}

interface FirePatch {
  pos: THREE.Vector3;
  radius: number;
  until: number;
  tickIn: number;
  crackleIn: number;
}

interface ThrownGrenade {
  projectile: GrenadeProjectile;
  mesh: THREE.Mesh;
  /** 投げたボット。自機の手榴弾には無い */
  by?: Bot;
  /** 射線から見た、手の位置。弾道は目の前から始まるので、そのまま描くと画面の真ん中に大きく出る */
  hand?: THREE.Vector3;
  age: number;
}

// BF5簡易破壊可能プロップ: buildStageScene でコライダーを生成し登録。見た目は World.breakables。
// 'world' タグのままにして既存の弾道/爆発/視線ロジックと整合させ、
// breakableProps マップで HP 管理+破壊演出を担う。
interface BreakableProp {
  spec: BoxSpec;
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  pos: THREE.Vector3; // ワールド中心座標(body.translation()の静的キャッシュ)
  colorHex: number;   // THREE 16進数色(デブリ演出用)
  w: number;
  h: number;
  d: number;
  hp: number;
  maxHp: number;
}


export class Match {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private readonly viewProjectionScratch = new THREE.Matrix4();
  private readonly viewFrustumScratch = new THREE.Frustum();

  over = false;
  timeLeft: number;

  private readonly physics: RAPIER.World;
  private readonly tags = new Map<number, ColliderTag>();
  private readonly notBoundary = (c: RAPIER.Collider): boolean =>
    this.tags.get(c.handle)?.kind !== 'boundary';
  // perceive の候補。観測者ごとに書き直す(targetEye として渡した先は、そのBOTの更新中しか読まない)
  private readonly spotCands: SpotCand[] = [];
  private readonly spotPool: readonly SpotCand[] = Array.from({ length: SPOT_CANDS }, () => ({
    eye: new THREE.Vector3(),
    dist: 0,
    coneDot: 0,
    isPlayer: false,
    uid: 0,
  }));
  private readonly player: Player;
  private readonly bots: Bot[] = [];
  // R54-F2: ゾンビ系サブシステム(状態+進行はZombieDirectorが単独所有)
  private zombie!: ZombieDirector;
  // R100: updateBotsの個体ごとのContext/コールバック生成を廃止。Bot.updateは同期的に
  // コールバックを消費するため、現在個体だけ差し替える1組のスクラッチで安全に再利用できる。
  private botUpdateBot: Bot | null = null;
  /** 人型の頭脳(訓練場には無い) */
  private field: BotField | null = null;
  // `?enemyaudit` の無遮蔽近接撮影中に、実戦AIが撮影者を倒して
  // カメラ/リスポーンを動かさないためのquery-onlyゲート。通常URLからは
  // public debugフックが呼ばれないため false のまま。AI/物理更新自体は継続する。
  private enemyAuditCombatSuppressed = false;
  private stageAuditBotsHidden = false;
  // `?armaudit` の意味フレーム撮影だけが設定する。undefined=実Weapon状態、0..1=その
  // reloadRatioでViewModelを保持。PNG保存時間で高速リロード後半を失わないための描画専用値で、
  // 弾数・Weapon・入力・ゲーム進行は一切変更しない。
  private armAuditReloadRatio: number | undefined;
  private readonly botUpdateOnShoot = (origin: THREE.Vector3, dir: THREE.Vector3): void => {
    if (this.enemyAuditCombatSuppressed) return;
    if (this.botUpdateBot) this.botShoot(this.botUpdateBot, origin, dir);
  };
  private readonly botUpdateOnMelee = (bot: Bot): void => {
    if (this.enemyAuditCombatSuppressed) return;
    if (this.story.escortMelee(bot)) return;
    const { mind } = bot;
    // 達人の刀は、狙っている相手がボットならボットを、自機なら自機を斬る
    if (mind && (bot.kind === 'humanoid' || !mind.tgt.isPlayer)) this.botPunch(bot, mind);
    else this.zombie.zombieMelee(bot);
  };
  private readonly botUpdateContext: BotContext = {
    targetEye: null,
    objective: null,
    tuning: tuningFor('normal', 'normal'),
    rand: () => this.rand(),
    onShoot: this.botUpdateOnShoot,
    onMelee: this.botUpdateOnMelee,
    onSlam: (bot) => this.giantSlam(bot),
  };
  private readonly weapons: [Weapon, Weapon];
  private activeIndex = 0;
  private readonly effects: Effects;
  private readonly emperorFx: EmperorFx;
  private readonly emperorEnv: EmperorEnvApplier;
  private readonly emperorOverlay: EmperorOverlay | null;
  private readonly viewModel: ViewModel;
  private readonly rand: Rand;
  private readonly playerSpawns: THREE.Vector3[];
  private readonly botSpawns: THREE.Vector3[];
  private meleeCooldown = 0;
  private adsLatch = false;
  private lastLookDX = 0;
  private lastLookDY = 0;
  private elapsed = 0;

  // ── ① 戦闘引力: ホットスポット追跡 ──
  private readonly hotspotPos = new THREE.Vector3();  // 直近戦闘位置のEMA
  private hotspotLastT = -Infinity;                    // 最後の戦闘イベント elapsed
  // ── ③ 発砲ブリップ ──
  private readonly _fireBlips: Array<{ x: number; z: number; spawnedAt: number; botUid: number }> = [];
  private readonly _fireBlipLastT = new Map<number, number>(); // botUid → 最後のブリップ elapsed

  private readonly modeDef: ModeDef;
  private readonly scores: ScoreBoard;
  private readonly domination: DominationState | null;
  private readonly zoneCenters = new Map<string, THREE.Vector3>();
  private readonly zoneRings = new Map<string, ReturnType<typeof zoneMark>>();
  private readonly zoneFlags = new Map<string, ZoneFlag>();
  // ── ハードポイント ──
  private readonly hardpointState: HardpointState | null;
  private readonly hardpointZonePositions: THREE.Vector3[] = [];
  private hardpointRing: ReturnType<typeof zoneMark> | null = null;
  // ── キルコンファーム ──
  private readonly kcState: KillConfirmState | null;
  private kcDogTagEntities: Array<{ id: number; group: THREE.Group; isEnemy: boolean; spawnedAt: number }> = [];
  // ── ガンゲーム ──
  private readonly ggState: GunGameState | null;
  private ggRankUpFlash = false;  // このフレームにランクアップした(snapshot消費型)
  private ggSetback = false;      // このフレームに setback した(snapshot消費型)
  private kcEvent: 'confirmed' | 'denied' | null = null;
  private announcements: string[] = [];
  private deathPos: THREE.Vector3 | null = null;
  private orbitAngle = 0;
  private killer: Bot | null = null;
  private killcamTimer = 0;
  // ── R11 シネマティック・キルカメラ / ジュース の内部状態 ──
  private killcamWeaponLabel: string | null = null; // killした相手の武器/機種ラベル
  private killcamDistM = 0; // killer→player 水平距離(m)
  private killcamFlash = 0; // 突入白フラッシュ 0..1
  private deathVeil = 0; // 遷移黒幕 0..1(無条件減衰)
  private postfxActive = false; // PostFX(medium/high)有効
  private atmosphere: Atmosphere | null = null; // 映画的アトモスフィア(草/フォグ/粒子/遠景)
  private world: World | null = null;
  private worldProps: WorldProps | null = null;
  private enemyAssetPipeline: EnemyAssetPipeline | null = null;
  /** ゾンビの骨入りの群れ。読めなかった時は null のままで、簡易な群れが残る */
  private zombieHorde: ZombieHorde | null = null;
  private postfx: PostFXPass | null = null; // ジュース専用PostFX(被弾パルス・enable-gate)
  private baseDpr = 0; // 動的DPRの基準(初回setで確定=main.tsが設定した実効pixelRatio)
  private resScale = 1; // 現在の解像度スケール 0.6..1
  private hitFlashEnv = 0; // 被弾フラッシュのエンベロープ 0..1
  private cinemaEnv = 0; // R54-F7: シネマカメラ中のDOF風(uCinema)封筒 0..1
  private maxKillDistM = 0; // R54-F7: プレイヤーのキル最長水平距離(m)。ハイライト用
  private postfxGrade = 0; // 常時グレードはGradePassへ統合。PostFXのidleゲート互換用
  private darkAuraEnv = 0; // R27: 黒帝オーラビネット封筒 0..1(黒帝中のみ > 0)
  private readonly hitDir = new THREE.Vector2(0, 0); // R20: 被弾方向(画面空間の単位ベクトル・平滑)
  // キルカメラ補間: 死亡時に固定するアンカー + 現在の補間カメラ姿勢(exp damping)
  private readonly killcamAnchorHead = new THREE.Vector3(); // 死亡時のkiller頭位置(固定)
  private readonly killcamAnchorPos = new THREE.Vector3(); // 死亡時のkiller胴位置(固定)
  private killcamElapsedS = 0; // キルカメラ開始からの経過秒
  private killcamArc = 0; // 弧の累積方位(角度を積分=arcSpeed低下で真に減速・段差なし)
  private killcamCamActive = false; // このフレームでキルカメラがカメラを所有しているか
  private prevKillcamCamActive = false; // 前フレームのカメラ所有(bail検出用)
  private killcamSeeded = false; // 現在姿勢を一人称からシードしたか
  private readonly killcamCurPos = new THREE.Vector3();
  private readonly killcamCurQuat = new THREE.Quaternion();
  private killcamFov = 60;
  private readonly fallFrom = new THREE.Vector3();
  private readonly fallQuat = new THREE.Quaternion();
  // scratch(GC回避)
  private readonly _kcTarget = new THREE.Vector3();
  private readonly _kcLook = new THREE.Vector3();
  private readonly _kcM4 = new THREE.Matrix4();
  private readonly _kcQuat = new THREE.Quaternion();
  private crouchLatch = false;
  private readonly colors: TeamPalette;
  private bestStreak = 0;
  private playerCaptures = 0;
  private readonly hpCredit = new CaptureCredit();
  private nav: NavGrid | null = null;
  private zombieNav: ChaseNav | null = null;
  private readonly playerWeaponKills: Record<string, number> = {};
  // カモチャレンジ用: 武器IDごとのプレイヤーキル/ヘッドショットキル(近接・投擲は対象外)
  private readonly playerKillsByWeapon: Record<string, number> = {};
  private readonly playerHsByWeapon: Record<string, number> = {};

  // ── 素手(武器なし)の格闘状態 ──
  private punchStep = 0; // ラッシュコンボの段(0..3)
  private punchWindowS = 0; // コンボ継続の残り秒。切れたら1段目へ戻る
  private slamPending = false; // ダイブスラム降下中(着地で衝撃波)
  private slamStartY = 0; // 降下開始高さ(ダメージスケール用)
  private slamCooldownS = 0; // ダイブスラムの再発動クールダウン(連打支配の防止)
  private blinkCooldownS = 0; // ADSブリンク斬撃の再発動クールダウン
  private punchMotion = 0; // クナイ斬撃モーションサイクル(0=右薙ぎ/1=左薙ぎ/2=突き)
  // ── 黒技・シュヴァルツヴァルト ──
  private darkEmperorTimer = 0; // 黒帝モードの残り秒(0=非発動)
  // ── 黒帝通常攻撃: 黒い斬撃波 ──
  private darkSlashWaves: DarkSlashWave[] = [];
  // ── 黒技奥伝・真月 ──
  private shingetsuPhase: 'idle' | 'charge' | 'release' = 'idle';
  private shingetsuTimer = 0;
  // ── ⑤ 雷帝/黒雷帝モード ──
  private raiteiMode = false;      // N ウルト発動後に永続
  private kokuraiteiMode = false;  // M 3連押し(1.5s内)で永続
  // ── ② 溜め攻撃 ──
  private chargeTimer = 0;         // 保持秒数(0=非溜め)
  private chargeTickTimer = 0;     // 溜め中の音周期カウントダウン
  private isCharging = false;      // 溜め中フラグ
  // ── ④ 常闇カモ ──
  private tokoyamiActive = false;  // 常闇カモ装備中(darkEmperorTimer を永続化)
  // ── 雷帝溜め多段落雷キュー ──
  private raiteiChargeStrikes: Array<{
    t: number;
    center: THREE.Vector3;
    hitCounts: Map<number, number>;
    dmg: number;
  }> = [];
  // ── ポーズ遷移検出(雷帝ハム自動停止) ──
  private _prevFramePlaying = true;
  // ── 月花雷轟 / 極雷絶滅 ──
  private geppaRaigouTimer = 0;    // 嵐演出残り秒
  private geppaRaigouDmgTimer = 0; // 波状ダメージ周期
  private gokuraiZetsumetsuTimer = 0; // 極雷演出残り秒
  private gokuraiReleasePending = false;
  // ── triple-M 黒雷帝化(即時発動+連打カウント方式。遅延ディスパッチは廃止) ──
  private mPressTimestamps: number[] = []; // 直近の M キー押し時刻(秒, this.elapsed 基準)
  private mTripleArmed = false;    // 窓内の1押し目が実際にウルトを発動した(=ゲージ満タンだった)か
  // ── R33 黒雷帝 ambient pack ──
  private kokuraiThunderTimer = 0;  // 遠方落雷(視覚)タイマー
  private kokuraiBlackInTimer = 0;  // 発動黒転ビネットスパイク残り秒(0.6s→0)
  // A4-F08: 雷帝/黒雷帝中の環境雷鳴ハム(3-6s間隔)
  private raiteiHumNextS = 0;

  // ── R44a/R45a 配線タイマー・状態変数 ──
  private lastBlinkElapsed = -Infinity;  // ブリンク時刻(this.elapsed秒ベース)
  private reloadKillBit = false;         // リロード完了後1.5s内フラグ
  private reloadKillTimer = 0;           // 残り秒
  private prevMagAmmo = 0;              // 前フレームのマガジン残弾
  private prevSliding = false;           // スライド立ち下がり検出
  private prevWallRunning = false;       // 壁走り立ち下がり検出
  private prevGrounded = true;           // 着地検出用
  private slideSparksTimer = 0;          // スライドスパーク間隔
  private wallRunSparksTimer = 0;        // 壁走りスパーク間隔
  private playerFootstepTimer = 0;       // プレイヤー足音間隔
  private darkVoidPulseTimer = 0;        // 暗黒チャージパルス間隔

  // ── 特殊兵装 溜め攻撃 / Mウルト ──
  private exoticHoldFireTimer = 0;
  private exoticHoldFireCharging = false;
  private exoticHoldFireActive = false;
  private exoticHoldFireWeapon: Weapon | null = null; // 溜めを始めた銃
  private shuraChargeTimer = 0;
  private shuraChargeTickTimer = 0;
  private shuraRampageTimer = 0;
  private shuraRampageFireTimer = 0;
  private tenraiMaxChargeFired = false;
  private banjinKagemaiTimer = 0;
  private banjinKagemaiDmgTimer = 0;
  private gekkouMoonTimer = 0;
  private gekkouMoonPos: THREE.Vector3 | null = null;
  private shinkirouKyozouTimer = 0;
  private shuraKourinTimer = 0;
  private shuraKourinDmgTimer = 0;
  private exoticDamageBoost = 1;

  // ── 風神・極大手裏剣(B ウルト): 発射中の手裏剣エンティティ ──
  private windShuriken: {
    ids: number[]; // 描いている刃の番号
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    traveled: number;
    hitSet: Set<number>; // 貫通済みbot.uid(多段ヒット防止)
  } | null = null;

  // ── 雷帝・神獣降臨(N ウルト): 3秒間の落雷+麒麟疾走 ──
  private lightningBeastTimer = 0; // 残り演出秒(>0で発動中)
  private lightningBeastDamageTimer = 0; // 波状ダメージ(0.5s周期)

  private grenadeKind: GrenadeKind;
  private readonly grenadeCounts: Record<GrenadeKind, number>;
  private cooking = false;
  private cookTimer = 0;
  private thrown: ThrownGrenade[] = [];
  private smokeZones: SmokeZone[] = [];
  private firePatches: FirePatch[] = [];
  private whiteout = 0;

  // ── ロケット弾体(業火RL) ──
  private readonly darkRocketMat = new THREE.MeshStandardMaterial({ color: 0x010103, emissive: 0x17001f, emissiveIntensity: 0.32, roughness: 0.38, metalness: 0.74 });
  private readonly _rocketDir = new THREE.Vector3();
  private rockets: Array<{
    mesh: THREE.Mesh;
    offset: THREE.Vector3; // 砲口と視線の線のずれ。撃った直後だけ、砲口から出たように見せる
    pos: THREE.Vector3;
    from: THREE.Vector3; // 当たり判定をまだ済ませていない区間の始点
    vel: THREE.Vector3;
    timer: number;
    damage: number;
  }> = [];

  // ── R33 特殊武器 弾体/状態 ──
  // 月光弓
  private readonly bowArrowGeo = new THREE.CylinderGeometry(0.005, 0.003, 0.36, 6, 1);
  private readonly bowArrowMat = new THREE.MeshBasicMaterial({
    color: 0xffffff, transparent: true, opacity: 0.95,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  private readonly darkBowArrowMat = new THREE.MeshBasicMaterial({
    color: DARK_MATTER_PROJECTILE_COLOR, transparent: true, opacity: 0.96,
    blending: THREE.NormalBlending, depthWrite: false,
  });
  private readonly bowStreakMat = new THREE.MeshBasicMaterial({
    color: 0x6d86a8, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  private bowProjectiles: Array<{
    mesh: THREE.Mesh; trailGroup: THREE.Group;
    /** 手元と共有の形で出しているか。向きの基準が違い、材質を捨てない */
    real: boolean;
    /** 見た目だけを弓から出すためのずれ。当たりは pos で見る */
    lag: THREE.Vector3;
    pos: THREE.Vector3; from: THREE.Vector3; vel: THREE.Vector3;
    damage: number; timer: number; def: Weapon['def'];
  }> = [];
  /** 刺さって残っている矢。古い物から消える */
  private stuckArrows: Array<{ mesh: THREE.Mesh; left: number }> = [];
  private bowChargeTimer = 0;
  private bowCharging = false;
  private bowChargeTickTimer = 0;
  // 天雷杖
  private readonly staffBoltGeo = new THREE.SphereGeometry(0.14, 10, 8);
  private readonly staffBoltMat = new THREE.MeshBasicMaterial({
    color: 0xbbbbff, transparent: true, opacity: 0.92,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  private readonly darkStaffBoltMat = new THREE.MeshBasicMaterial({
    color: 0x050008, transparent: true, opacity: 0.97,
    blending: THREE.NormalBlending, depthWrite: false,
  });
  /** 着弾して弾けている雷。mesh は共有の形なので捨てない */
  private staffBursts: Array<{ mesh: THREE.Mesh; left: number; size: number }> = [];
  private staffProjectiles: Array<{
    mesh: THREE.Mesh; sparkGroup: THREE.Group;
    /** 手元と共有の光で出しているか。材質を捨てない */
    real: boolean;
    /** 見た目だけを宝珠から出すためのずれ。当たりは pos で見る */
    lag: THREE.Vector3;
    pos: THREE.Vector3; from: THREE.Vector3; vel: THREE.Vector3;
    damage: number; aoeRadius: number; timer: number; def: Weapon['def'];
  }> = [];
  private staffChargeTimer = 0;
  private staffChargeTickTimer = 0;
  // 修羅ミニガン
  private minigunCurrentRpm = 0;
  private minigunSpinWasActive = false;
  // R59①: トリガーを離してからの経過秒。MINIGUN_HOLD_GRACE_S(0.8s)未満はバレル回転を維持し、
  // 再押下で即発射できる(実ミニガンのバレル慣性)。Infinity=猶予外(初期状態/武器切替後)
  private minigunSinceReleasedS = Infinity;
  // スタン追跡(天雷杖AoE)
  private readonly botStunUntil = new WeakMap<import('./bot').Bot, number>();
  // 手裏剣ディスク visual(life=F8: hitscan着弾距離でクランプした飛行寿命s)
  private shurikenDiscs: Array<{
    group: THREE.Group; pos: THREE.Vector3; vel: THREE.Vector3; timer: number; life: number;
    /** 手元と共有の形で出している手裏剣。捨てない */
    star: THREE.Mesh | null;
  }> = [];

  private feed: FeedEntry[] = [];
  private hits: Array<'hit' | 'head' | 'kill' | 'snipe' | 'limb'> = [];
  private hitExpand = 0; // ヒットマーカー拡大の減衰値
  private damageNumbers: DamageNumber[] = [];

  // ── R6 ストーリーモード状態(mission が無ければ未使用) ──
  private readonly mission: MissionDef | null;
  private readonly modifierSet: ReadonlySet<string>;
  // ── R54-F3: ストーリー/ミッション/S&D は story-engine.ts の StoryEngine へ分離 ──
  private story!: StoryEngine;
  // ── R53-W3 M3: MK.III HUD/黒雷帝層/InstancedMesh配線 ──
  private uiHeat = 0; // snapshot.uiHeat(setCombatHeatと同値の露出)
  private moments: MomentEvent[] = []; // snapshot.moments(ドレイン方式)
  private chargeStage: 0 | 1 | 2 | 3 = 0; // 溜め段(0.5/1.2/2.2s閾値)
  private blinkComboUntil = -Infinity; // ブリンク後0.6sの雷転斬ウィンドウ(elapsed基準)
  private blinkChain: number[] = []; // 3s内3連ブリンク検知(elapsed記録)
  private skyFogBase: { color: number; density: number } | null = null; // 黒転前のfog退避
  private katanaVeinsOn = false; // 刀身雷脈(kokurai累計100キル)の適用済みフラグ
  private incoming: number[] = [];
  private readonly fragWarn = { angle: 0, dist: 0, fuseS: 0 };
  private tookDamage = false;
  private shakeTrauma = 0; // 0..1 カメラシェイクの蓄積
  private readonly recoil = new CameraRecoil();
  private readonly punchRoll = new Spring(30, 0.45);
  /** 着地で頭が沈む(縦の向き) */
  private readonly landNod = new Spring(15, 0.75);
  private punchFov = 0;
  private sprintOutS = 0;
  private sprintBackS = 0;
  // 構え直しの間に引いて離した引き金。構え終えたら1発だけ撃つ
  private fireWishS = 0;
  // 固定更新の間の目の動き。無いと、60Hzより速い画面でも景色が60Hzで進む
  private readonly eyeAt = new THREE.Vector3();
  private readonly eyeStep = new THREE.Vector3();
  private readonly eyeErr = new THREE.Vector3();
  private readonly _eyeNow = new THREE.Vector3();
  private eyeTracked = false;
  private slideRoll = 0;
  private eyeAhead = 0;
  private shownPunchFov = 0; // いまの camera.fov に足してある分
  private headAmp = 0;
  private headPhase = 0;
  private headY = 0;
  private headRoll = 0;
  private sinceShotS = 99;
  private smokeDue = 0;
  private readonly shellQueue: { kind: ShellKind; inS: number }[] = [];
  private stageSurfaceWall: SurfaceMaterial = 'concrete';
  private wallDistance = Infinity;
  private wallProbeTick = 0;
  private readonly _muzzleAt = new THREE.Vector3();
  private readonly _panAt = new THREE.Vector3();
  private readonly _shellAt = new THREE.Vector3();
  private readonly _shellVel = new THREE.Vector3();
  private readonly _shellRight = new THREE.Vector3();
  private ultCharge = 0; // 0..1 アルティメットの充填量(死亡で消えない)
  private ultActive = 0; // オーバードライブの残り秒数
  private ultReadyNotified = false; // 準備完了音を鳴らし終えたか(立ち上がり検出用)
  // エイムアシスト/スコープの状態
  private readonly _aimScratch = new THREE.Vector3(); // 可視判定の候補点に使い回す(GC節約)
  private aimAssistEngaged = false;
  private aimAssistTargetDir: THREE.Vector3 | null = null; // 弾道補正用の対象方向(無ければnull)
  private aimAssistTargetAngle = 0; // 照準と対象のなす角(rad)
  private aimAssistTargetDist = 0; // 対象までの距離(m)
  private scopeSway = { x: 0, y: 0 }; // レティクル視差用の揺れ(度、100%)
  // snapshot() が毎コマ書き込む入れ物。作り直さない
  private readonly snapshotOut = {} as MatchSnapshot;
  private readonly scopeOut = { sway: { x: 0, y: 0 }, steady: false, breath01: 0 };
  private readonly bearingsOut: Array<{ angle: number; dist: number }> = [];
  private readonly waypoints = new WaypointBoard();
  private readonly duel = new DuelLedger();
  private readonly bearingPool: Array<{ angle: number; dist: number }> = [];
  private readonly alliesOut: Array<{ relX: number; relZ: number }> = [];
  private readonly allyPool: Array<{ relX: number; relZ: number }> = [];
  private breathMeter = BREATH_MAX_S; // 息止めの残量(秒)
  private breathSteady = false; // 息止めが効いている
  private prevScopeProgress = 0; // scope-in立ち上がり検出用
  private adsRustled = false;
  private heartbeatTimer = 0; // 瀕死の心音の次の拍までの残り秒数
  private scopeRangeM = 0; // スコープのレンジファインダー(照準中心までの距離m)
  private adsEntryElapsed = 0; // ADS開始からの経過秒(クイックスコープ無揺れ窓の判定)
  private snapPulseDone = false; // 覗き込み時のスナップ補正を撃ったか(1回限り制御)
  /** 仲間が合図を出すまでの秒。Infinity なら済んだか、出さない */
  private signalIn = Infinity;
  /** 始まりに目の前から走り出す仲間 */
  private readonly squad: Bot[] = [];
  private closingS = CLOSING_S; // 決着の直後、遅くした今の画面を見せる残り秒
  private finale: Finale | null = null;
  private holsterS = 0; // 前の銃を下げ終えるまでの残り秒
  private holsterAds = 0;
  private hitFreezeS = 0; // 倒した瞬間に手元の銃だけを止める残り秒
  private smolderClock = 0;
  private readonly smolderAt = new THREE.Vector3();
  private readonly smolderLast = new WeakMap<Bot, THREE.Vector3>();
  private scoreEvents: Array<{ label: string; xp: number }> = []; // スコア獲得トースト(消費型)
  // ── R30 制圧/天候 ──
  private nearBulletLog: number[] = []; // bulletCrack近弾時刻(制圧判定用)
  private suppressEnv = 0;              // uSuppress エンベロープ 0..1
  // R30 動的天候: configシード決定論の 晴60%/濃霧20%/雨20%(ゾンビは常に'clear')
  private weatherKind: WeatherKind = 'clear';
  private rainPoints: THREE.Points | null = null;
  private rainTimeUniform: { value: number } | null = null;
  private readonly tracker: MedalTracker; // メダル検出(純ロジック)
  private medals: MedalEvent[] = []; // メダル取得イベント(消費型)
  private medalXpTotal = 0; // 試合中のメダルXP累計(リザルトで1回だけ計上)
  private lastAdsStartMs = 0; // ADS開始時刻(クイックスコープ判定)
  private lastAlive = true; // プレイヤー生存の前フレーム値(死亡の立ち下がり検出)
  // ── リアル化(描画) ──
  private readonly lightSlots: PointLightSlots;
  private released = false; // dispose済み。準備の途中で片付けられた時に描かない
  private composer: EffectComposer | null = null; // medium/high のみ(low は素のレンダラ)
  private envRT: THREE.WebGLRenderTarget | null = null; // 空から焼いたIBL(per-Matchで解放)
  // WebGLコンテキストを失うと焼いた中身が消えるので、焼き直しの手順を残す
  rebakeEnvironment: () => void = () => undefined;
  /** ステージの材質、地面、空、光 */
  private look: StageLook | null = null;
  private readonly sunDir = new THREE.Vector3(); // 太陽方向の単一の真実(空/日光/影を駆動)
  // R29: プレイヤー追従シャドウ(巨大マップで影を常に鮮明に保つ)
  private sunLight: THREE.DirectionalLight | null = null;
  private shadowReuse: ShadowReuse | null = null;
  private hemiLight: THREE.HemisphereLight | null = null; // V30: 天候の環境光補正用
  private shadowTexelWorld = 0.05; // シャドウ1テクセルのワールドサイズ(スナップ用)
  // R29修正: 光空間スナップ用の直交基底(sunDirから1回だけ計算してbuildStageSceneで保存)
  private readonly shadowRight = new THREE.Vector3(1, 0, 0);
  private readonly shadowUp = new THREE.Vector3(0, 0, 1);
  // ── R22 新レンダリングパス(high tierのみ) ──
  private _n8aoPass: N8AOPass | null = null;
  private _godRaysPass: GodRaysPass | null = null;
  private _adsDofPass: AdsDofPass | null = null;
  // AutoExposure: 全tier有効(コストゼロ)
  private readonly _autoExposure = new AutoExposure();
  private _prevShadowType: THREE.ShadowMapType = THREE.PCFSoftShadowMap;
  private _pcssPatched = false;
  private readonly _advancedRendering: boolean;
  private readonly _n8aoRendering: boolean;
  /** GPU が無く、CPU で描いている */
  private readonly softwareRendering: boolean;
  // AutoExposure: indoor検出用タイマー・平滑値・scratch
  private _indoorCheckTimer = 0;
  private _indoor01 = 0;
  private readonly _autoExpFwd = new THREE.Vector3();
  // GodRays: mood別太陽強度
  private _sunIntensity = 0.35;
  private readonly _sunWorld = new THREE.Vector3(); // scratch(毎フレームGC回避)
  // AdsDofPass: 焦点距離(0.25s更新)
  private _dofFocusDist = 30;
  private _dofFocusTimer = 0;
  // ウォッチドッグ: 実描画フレーム間隔 EMA + 恒久降格ステート
  private _wdEma = 0.0166;     // ~60fps 初期値(閾値 0.022 未満)
  private _wdOverAccum = 0;    // EMA > 22ms の連続秒数
  private _wdStep = 0;         // 0=full, 1=dof off, 2=godrays off, 3=ao-low
  private _wdNextStepAt = 0;   // 次の降格を許可する elapsed(秒)

  // ── R16 spot-time知覚: setup時にpaletteから保持(Matchはpalette非保持=fog/ambientが必要)──
  private stageFogDensity = 0;
  private stageAmbient = 1;
  private botFrameIdx = 0; // uid%8 のLOSバケット(観測者を間引いてO(N^2)castRayを~1/8に。botCount増員対応)
  // ★4 レーダーbearingsのplayerCanSee(raycast)をuid%4で間引くフレームインデックスと可視キャッシュ
  private bearingsFrameIdx = 0;
  private readonly bearingVisCache = new Map<number, boolean>();
  // ★6 scoreboardのdirtyフラグ+0.2sスロットルキャッシュ(毎フレームの構築+ソートを撃退)
  private scoreboardDirty = true;
  private scoreboardNextAt = 0;
  private scoreboardCache: ScoreRow[] = [];
  private botShadowLodTimer = 0; // ★1 近接影LODの周期トグル(全モード共通。0.25s)
  private playerDowns = 0;

  // ── BO2 スコアストリーク ──
  private readonly streakManager = new StreakManager();
  private uavTimer = 0;         // UAV 残り秒(0=非活動)
  private uavSweepTimer = 0;    // 次の UAV スナップショットまでの残り秒
  private uavEnemySnap: Array<{ x: number; z: number; snappedAt: number }> = [];
  // 支援の機体と自走爆弾の見た目
  private readonly streakCraft: StreakCraft;
  // Hunter-Killer: 軽量エンティティ(フルBotを使わない)
  private readonly hkEntities: Array<{
    view: number; // StreakCraft の弾の番号
    pos: THREE.Vector3;
    vel: THREE.Vector3;
    targetUid: number; // bot.uid (dead になっても位置追跡に使う)
    targetLastPos: THREE.Vector3;
    timer: number;
    phase: 'rise' | 'dive';
  }> = [];
  // Lightning Strike: 遅延爆発キュー
  private readonly lightningQueue: Array<{ pos: THREE.Vector3; fireAt: number }> = [];
  // Sensor Turret: PLAYER_TEAM turret の uid → 有効期限 elapsed
  private readonly streakTurretExpiry = new Map<number, number>();
  // ── RC-XD: 遠隔操作ラジコン爆弾 ──
  private rcxdActive = false;
  private rcxdTimer = 0;
  private readonly rcxdPos = new THREE.Vector3();
  private rcxdYaw = 0;
  private rcxdVelY = 0;
  private turretKills = 0; // player.kills のうち、置いた番人が取った分
  private fireNeedsRelease = false; // RC-XDの発動/起爆で使ったクリックは、離すまで発砲に回さない
  // ── Care Package: クレート投下 ──
  private readonly carePackageCrates: Array<{
    view: CrateView;
    pos: THREE.Vector3;
    dropTimer: number;   // 着地までの経過
    openTimer: number;   // 30s 自動消滅カウントダウン
    landed: boolean;
  }> = [];
  // ── Counter UAV: 索敵妨害 ──
  private cauavTimer = 0;
  // 足音: bot uid → 歩行��積距離(ストライドトリガー用)
  private readonly botStepPhase = new Map<number, number>();
  private stageSurfaceFloor: SurfaceMaterial = 'concrete';
  // ミニマップ用ボックスデータ(setupMinimap()/snapshot()で参照)。
  // breakable プロップには handle フィールドを追加し破壊時に動的削除する。
  private readonly minimapBoxData: Array<{ x: number; z: number; w: number; d: number; handle?: number }> = [];
  // 破壊可能プロップ: handle → BreakableProp(buildStageSceneで登録、破壊時に削除)
  private readonly breakableProps = new Map<number, BreakableProp>();
  private readonly ownedStageMaterials: THREE.Material[] = [];
  // 破壊済みハンドルセット(MatchSnapshot経由でHUDへ公開=将来のミニマップ連携用)
  private readonly destroyedPropHandles = new Set<number>();

  // ── 訓練場 ──
  private readonly trainingRange: TrainingRange;
  private trainingStats: TrainingStats | null = null;

  // R54-W1 F4: humanoid群InstancedMesh(normal/elite humanoidの遠景描画を11DCへ畳む)。
  // zombieモードではnull(そちらはzombie-director所有のZombieCrowdRendererが担当)
  private humanoidCrowd: HumanoidCrowdRenderer | null = null;

  // ── ファイナルキルカム: 実装は killcam.ts KillcamController(R54-W1 F1分割)。
  // Match は所有+委譲のみ。deps は全て遅延クロージャ=フィールド初期化順に依存しない
  private readonly killcam = new KillcamController({
    getScene: () => this.scene,
    getCamera: () => this.camera,
    getAllyColor: () => this.colors.ally,
    playerAvatar: () => this.enemyAssetPipeline?.playerAvatar() ?? null,
    getPlayer: () => this.player,
    getBots: () => this.bots,
    getAdsProgress: () => this.activeWeapon.adsProgress,
    isZombie: () => this.config.mode === 'zombie',
    playHit: () => this.sounds.hit(),
    reduceMotion: () => this.settings.reduceMotion,
    updateEffects: (dt: number) => this.effects.update(dt),
    updateAtmosphere: (dt: number) => this.atmosphere?.update(dt, this.camera.position),
    tracer: (from: THREE.Vector3, to: THREE.Vector3, color: number) =>
      this.effects.tracer(from, to, color, color === DARK_MATTER_PROJECTILE_COLOR),
    blockedToMid: (rayOrg: THREE.Vector3, toMid: THREE.Vector3, dist: number) => {
      const hit = this.castRay(rayOrg, toMid, dist, null);
      return hit !== null && this.tags.get(hit.collider.handle)?.kind !== 'boundary';
    },
    clearance: (from, dir, max) => this.openWay(from, dir, max),
    focusOn: (at) => this.lookFrom(at),
    // R55 ④: 一人称キルカム(killer=プレイヤー)は武器を表示、三人称シネマ(killer=bot)は
    // 非表示(viewModelはカメラの子のため、カメラが三人称位置へ動くと銃が浮いて映るのを防ぐ)
    setViewmodelVisible: (v: boolean) => { this.viewModel.root.visible = v; },
    // R55 W-C3 [26]: カメラが実際に一人称FPSビューを描画中か(RC-XD操縦中/旧来の死亡三人称
    // killcam中はカメラを別システムが所有し、camera.fov/位置はプレイヤーの実効姿勢ではない)。
    // これを実配線しない場合 killcam.ts 側は getPlayer().alive のみへフォールバックし、
    // RC-XD操縦中(alive=trueのまま)は保護対象外になってしまう(recordFrameのeye/yaw/pitch/fov
    // 保護ゲート=fkLast* が本来の目的を果たさない)。
    isFpsView: () => !this.rcxdActive && !this.killcamCamActive && this.player.alive,
    // R55 W-C4 [3]: 一人称ファイナルキルカム開始時、スコープADS中に決着キルしていると
    // ViewModelがY方向へ沈めた「覗き込み退避ポーズ」で凍結しており、一人称再生で武器が
    // 大きく沈んだまま数秒露出する。adsProgress=0/scopeReveal01=0 の1回updateで中立(hip)
    // ポーズへ収束させてから表示する(ViewModel.updateは既存公開API、姿勢は次フレーム再生で維持)。
    // R55 W-C5 [15]: キル瞬間のADS率(killcamが補間して渡す)で武器を構える。これにより
    // 一人称再生の望遠FOV(録画fov=ADSズーム)と銃の構えが整合する。scopeReveal01は0固定
    // (スコープ武器を再び沈めて隠さない=DOMスコープはkillcam開始時に閉じている前提)。
    updateViewmodelReplayPose: (adsRatio, dt) => {
      this.viewModel.update(dt, {
        adsProgress: Math.max(0, Math.min(1, adsRatio)),
        mouseDX: 0,
        mouseDY: 0,
        moveFactor: 0,
        grounded: true,
        reloadRatio: null,
        raiseRatio: 0,
        motionScale: 1,
        alive: true,
        scopeReveal01: 0,
        sprinting: false,
        scopeWeapon: false,
      });
    },
    replayViewmodelShot: () => {
      this.viewModel.fire(this.activeWeapon.def.scope === true, true);
    },
    replayEnemyShot: (uid) => {
      this.enemyAssetPipeline?.notifyReplayShot(uid);
    },
    bulletWake: (at, dir) => this.effects.combat.bulletWake(at, dir),
    killHit: (at, dir) => this.effects.hitPuff(at, dir, 1, true),
  });

  constructor(
    readonly config: MatchConfig,
    private readonly settings: Settings,
    private readonly input: Input,
    private readonly sounds: SoundKit,
    aspect: number,
    private readonly renderer: THREE.WebGLRenderer,
    knownMedals: Set<string>,
  ) {
    this.tracker = new MedalTracker(knownMedals);
    this.timeLeft = config.durationS;
    // 訓練場: 時間無制限(Infinity <= 0 は常に false なので時間切れ判定を透過する)
    if (config.mode === 'training') this.timeLeft = Infinity;
    this.mission = config.mission ?? null;
    this.modifierSet = new Set(config.mission?.modifiers ?? []);
    this.colors = teamPalette(settings.teamPaletteId);
    const seed = config.seed ?? Date.now() % 0xffffffff;
    this.rand = mulberry32(seed);
    warmUpPhysics();
    this.physics = createPhysicsWorld();
    // R29: エリア超拡大(280-360m)+遠景シルエット(size*1.2-1.5)に合わせ描画距離を800へ
    this.camera = new THREE.PerspectiveCamera(settings.fov, aspect, 0.05, 800);
    this.camera.rotation.order = 'YXZ';
    // シーン自体は動かない。切っておかないと、動かない物まで毎フレーム全部の行列が掛け直される
    this.scene.matrixAutoUpdate = false;
    this.scene.add(this.camera);

    // PCSS: high tier の場合、マテリアル生成前にシェーダチャンクへパッチする。
    // buildStageScene より先に行わないとコンパイル済みシェーダへは反映されない。
    const _graphicsTier = resolveGraphicsTier(settings.graphicsQuality, renderer.capabilities.isWebGL2);
    this._advancedRendering = _graphicsTier === 'high' && supportsAdvancedRendering(renderer);
    this._n8aoRendering = _graphicsTier === 'high' && supportsN8aoRendering(renderer);
    this.softwareRendering = isSoftwareRendererLabel(rendererLabel(renderer));
    if (this._advancedRendering && !isPcssPatched()) {
      this._prevShadowType = renderer.shadowMap.type;
      patchPcss();
      renderer.shadowMap.type = THREE.BasicShadowMap;
      this._pcssPatched = true;
    } else if (!this._advancedRendering) {
      this._prevShadowType = renderer.shadowMap.type;
      renderer.shadowMap.type = COMPARED_SHADOW;
    }

    const layout = generateStage(config.stage);
    this.playerSpawns = layout.playerSpawns.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.botSpawns = layout.botSpawns.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    // R30 天候ロール: buildStageScene 前に確定する(雨の日の路面の濡れは、地面を作る時に決まるため)。
    // ゾンビは既存ムード優先=天候ロール無し('clear' のまま)。
    if (config.mode !== 'zombie' && config.mode !== 'training') this.weatherKind = rollWeather(config.stage.seed);
    this.buildStageScene(layout);
    // ミニマップ用ボックスデータは buildStageScene 内で ghost/decor 除外しながら登録済み
    // ステージの床材質(足音に使用)
    const surfaces = deriveSurfaceMaterials(config.stage.palette);
    this.stageSurfaceFloor = surfaces.floor;
    this.stageSurfaceWall = surfaces.wall;

    const spawn = this.playerSpawns[0] ?? new THREE.Vector3();
    // モディファイアをプレイヤーの個体設定へ反映(低重力/HP自然回復なし)
    const playerOpts: { regenPerS?: number; gravityScale?: number; maxHp?: number } = {};
    if (this.modifierSet.has('no-regen')) playerOpts.regenPerS = 0;
    if (this.modifierSet.has('low-gravity')) playerOpts.gravityScale = 0.55;
    // クナイ(ニンジャ)装備は接近戦で撃たれ弱い分、体力を 300 へ引き上げてインファイトを成立させる。
    // HUD/スナップショットの maxHp は player.maxHp を参照するため自動追従する。
    // V31修正: ガンゲームはラダー武器強制のためHP300を適用しない(純粋な銃勝負)
    // R54-W1 Q1: S&Dはノーリスポーン戦術モードのため、HP300タンク化+黒雷帝キットの
    // 組み合わせが成立してしまう不公平を避け対象外にする(下のisNinja/kit有効化も同様)
    if (ninjaHp300Eligible(config.primaryId, config.mode)) playerOpts.maxHp = 300;
    if (config.hellMode) playerOpts.regenPerS = 12.5;
    this.player = new Player(this.physics, spawn, { ...playerOpts, boundsHalf: config.stage.size / 2 });
    this.physics.joinCrowd(this.player.collider, true); // ゾンビの群れがプレイヤーへ重ならない
    // Every large stage opens toward its central landmark.  Previously only
    // the training range did this, so corner spawns looked straight along an
    // empty map edge and the stage-defining castle/port/temple sat off-screen.
    // This changes only the initial view; mouse/controller input takes over
    // immediately and player position/collision remain untouched.
    {
      const toCenter = new THREE.Vector3(-spawn.x, 0, -spawn.z);
      if (toCenter.lengthSq() > 0.0001) {
        const forward = toCenter.normalize();
        this.player.yaw = Math.atan2(-forward.x, -forward.z);
      }
    }
    this.tags.set(this.player.collider.handle, { kind: 'player' });
    this.trainingRange = new TrainingRange({
      scene: this.scene,
      physics: this.physics,
      tags: this.tags,
      playerSpawns: this.playerSpawns,
      onImpact: (damage, headshot, point) => {
        this.damageNumbers.push({
          amount: Math.round(damage),
          world: point.clone(),
          kind: headshot ? 'head' : 'body',
        });
        this.hits.push(headshot ? 'head' : 'hit');
        if (headshot) this.sounds.headshot();
        else this.sounds.hit(1 + THREE.MathUtils.clamp((damage - 12) / 90, 0, 0.45));
      },
    });

    // ガンゲーム: ラダー1段目の武器を強制使用(config.primaryId は無視)
    const primaryId = config.mode === 'gungame' ? (GG_LADDER[0] ?? 'kawasemi-pistol') : config.primaryId;
    const primaryBase = WEAPON_DEFS[primaryId] ?? WEAPON_DEFS['kaede-ar']!;
    const primaryDef = applyAttachments(primaryBase, config.mode === 'gungame' ? [] : config.attachments);
    // 副武器: 指定があり SECONDARY_IDS に含まれていればそれを、無ければ拳銃G16(旧スズメ、id:suzume)
    const secId =
      config.secondaryId && SECONDARY_IDS.includes(config.secondaryId) ? config.secondaryId : 'suzume';
    const secDef = WEAPON_DEFS[secId] ?? WEAPON_DEFS['suzume']!;
    // 副武器defも per-Match のクローンにする(applyAttachments が deep-clone を返す)。
    // ゾンビ経済のパーク(スピードコーラ/ダブルタップ)が def.rpm/reloadMs を直接補正するため、
    // 共有の WEAPON_DEFS を掴んだままだと購入がグローバル定義を汚染し全モードへ波及する
    // ゴールド/ダイヤ/ダークマター迷彩の性能ボーナスを適用。
    // ダークマターだけは最終報酬として基礎ダメージも 1.5 倍になる。
    // 装備中カモに応じて上乗せ。ガンゲームはラダー強制武器のため除外。applyCamoStatsは元defを
    // 変更せずコピーを返す(通常/未装備カモは同一参照素通し=ゼロコスト)。
    const camoProfile = config.mode === 'gungame' ? null : loadProfile();
    const primaryFinal = camoProfile
      ? applyCamoStats(primaryDef, equippedCamoFor(primaryId, camoProfile) ?? '')
      : primaryDef;
    const secClone = applyAttachments(secDef, []);
    const secFinal = camoProfile
      ? applyCamoStats(secClone, equippedCamoFor(secId, camoProfile) ?? '')
      : secClone;
    this.weapons = [new Weapon(primaryFinal), new Weapon(secFinal)];
    this.sounds.prepareWeapons([weaponSound(primaryFinal), weaponSound(secFinal)]);

    this.grenadeKind = config.grenade;
    this.grenadeCounts = {
      frag: GRENADE_SPECS.frag.carry,
      smoke: GRENADE_SPECS.smoke.carry,
      flash: GRENADE_SPECS.flash.carry,
      incendiary: GRENADE_SPECS.incendiary.carry,
    };

    this.modeDef = MODE_DEFS[config.mode];
    this.scores = new ScoreBoard(this.modeDef.scoreTarget);

    // R54-F2: ZombieDirector を接続(host=遅延getter/委譲メソッドの束。移動のみ・挙動不変)
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    this.zombie = new ZombieDirector({
      get player() { return self.player; },
      get sounds() { return self.sounds; },
      get announcements() { return self.announcements; },
      get config() { return self.config; },
      get bots() { return self.bots; },
      get scene() { return self.scene; },
      get tags() { return self.tags; },
      get tracker() { return self.tracker; },
      get weapons() { return self.weapons; },
      get rand() { return self.rand; },
      get effects() { return self.effects; },
      get settings() { return self.settings; },
      get activeWeapon() { return self.activeWeapon; },
      get incoming() { return self.incoming; },
      get feed() { return self.feed; },
      get elapsed() { return self.elapsed; },
      get moments() { return self.moments; },
      get physics() { return self.physics; },
      get viewModel() { return self.viewModel; },
      get renderer() { return self.renderer; },
      get worldMaterial() { return self.look?.kit.opaque ?? null; },
      get over() { return self.over; },
      get input() { return self.input; },
      get activeIndex() { return self.activeIndex; },
      addShake: (a) => self.addShake(a),
      notePlayerDeath: (k) => self.notePlayerDeath(k ?? null),
      hurtPlayer: (bot, damage, weapon) => self.hurtByBot(bot, damage, bot.position, weapon, 0.18),
      applyBotDamage: (bot, damage, point, headshot, weaponName, grantUlt, scopeKill, srcClass) =>
        self.applyBotDamage(bot, damage, point, headshot, weaponName, grantUlt, scopeKill, srcClass),
      spawnBot: (name, spawn, color, team, tuning, tier, kind) =>
        self.spawnBot(name, spawn, color, team, tuning, tier, kind),
      emitMedals: (ev) => self.emitMedals(ev),
      castRay: (o, d, t, e, p) => self.castRay(o, d, t, e, p),
      refillGrenades: () => self.refillGrenades(),
      isInView: (p) => self.isInView(p),
      haptic: (d, w, s) => self.haptic(d, w, s),
      addUltCharge: (a) => self.addUltCharge(a),
      snapToGround: (o) => self.snapToGround(o),
      incomingAngle: (s) => self.incomingAngle(s),
      setTookDamage: (v) => { self.tookDamage = v; },
      setShakeTrauma: (v) => { self.shakeTrauma = v; },
      setDeathPos: (v) => { self.deathPos = v; },
      setKiller: (v) => { self.killer = v; },
      setKillcamTimer: (v) => { self.killcamTimer = v; },
      setDeathVeil: (v) => { self.deathVeil = v; },
      setAdsLatch: (v) => { self.adsLatch = v; },
    });

    this.story = new StoryEngine(this.makeStoryHost());
    if (config.mode !== 'training') this.field = this.makeField(layout.boxes, seed);

    if (this.mission) {
      // 最初のstep前は足場の判定に何も映らないので、先に取り込む
      this.physics.updateSceneQueries();
      this.story.setupMission(this.mission);
    } else if (config.mode === 'zombie') {
      // ゾンビ: 通常のBOTは湧かせず、ディレクタが初回updateでラウンド1を開始する
      this.physics.updateSceneQueries(); // step前でも配置レイが地形に当たるようにする
      this.zombie.setupZombie();
    } else if (config.mode === 'training') {
      // 訓練場: ボットなし。的エンティティを生成する
      this.trainingStats = new TrainingStats();
      this.trainingRange.spawn();
      // 的方向へ初期yaw設定(spawn → マップ中心ベクトルをプレイヤー前方へ)
      // player.ts の forward = (-sin yaw, 0, -cos yaw) より yaw = atan2(-fwd.x, -fwd.z)
      {
        const tSpawn = this.playerSpawns[0] ?? new THREE.Vector3();
        const toC = new THREE.Vector3(-tSpawn.x, 0, -tSpawn.z);
        if (toC.lengthSq() > 0.0001) {
          const fwdN = toC.normalize();
          this.player.yaw = Math.atan2(-fwdN.x, -fwdN.z);
        }
      }
    } else {
      // 通常対戦: チーム戦は人数の少ない側にプレイヤーが入る。
      // R30修正: スポーン点数を超えた分が同一座標へ折り返して重なり、kinematic同士が
      // 押し出せず永久スタックするバグを根治。使用済み位置(プレイヤー初期位置含む)から
      // 1.2m未満の候補は決定論的なリングオフセットでずらして配置する。
      // tier別パフォーマンスクランプ(low:16/medium:28/high:設定値。config読み込み点でMath.min)
      const rawBotCount = config.stage.botCount;
      // 超鬼畜: 湧き数+50%(tierパフォーマンス上限の内側で増える=low/mediumは頭打ち維持)
      const hellBotCount = config.hellMode ? Math.ceil(rawBotCount * 1.5) : rawBotCount;
      const botCount =
        _graphicsTier === 'high'
          ? hellBotCount
          : _graphicsTier === 'medium'
            ? Math.min(28, hellBotCount)
            : Math.min(16, hellBotCount);
      const allyCount = this.modeDef.teamBased ? Math.floor((botCount - 1) / 2) : 0;
      const placed: THREE.Vector3[] = [this.player.position];
      const MIN_GAP = 1.2;
      let squad = 0;
      this.physics.updateSceneQueries(); // 置く前に、地形へ当たるかを調べられるようにする
      for (let i = 0; i < botCount; i += 1) {
        const name = botDisplayName(i, BOT_NAMES);
        const team = this.modeDef.teamBased ? (i < allyCount ? PLAYER_TEAM : ENEMY_TEAM) : i + 1;
        const isAlly = team === PLAYER_TEAM;
        const spawnList = isAlly ? this.playerSpawns : this.botSpawns;
        // ④ FFA系: 初期配置の1/3をプレイヤー近隣(60-120m)に優先(外周孤立防止)
        let effectiveSpawnList = spawnList;
        if (!isAlly && !this.modeDef.teamBased) {
          const nearTarget = Math.ceil(botCount / 3);
          if (i < nearTarget) {
            const pPos = this.player.position;
            const nearSpawns = this.botSpawns.filter((s) => {
              const d = s.distanceTo(pPos);
              return d >= 60 && d <= 120;
            });
            if (nearSpawns.length > 0) effectiveSpawnList = nearSpawns;
          }
        }
        const at = (i + (isAlly ? 1 : 0)) % effectiveSpawnList.length;
        const base = effectiveSpawnList[at] ?? new THREE.Vector3();
        // プレイヤーと同じ所から出る仲間は、目の前に並べて一緒に走り出させる
        const beside = isAlly && at === 0 ? squadSpot(squad++, base, this.player.yaw) : null;
        const botSpawn = beside && this.canSpawnAt(beside) ? beside : base.clone();
        // 既配置と近すぎる限りリング状にずらす(半径2.5mずつ拡大・角度は決定論)
        // 36bot増員対応: ring上限を6→12に拡大(最大30m分散で重複を確実に解消)
        for (let ring = 1; ring <= 12; ring += 1) {
          const tooClose = placed.some(
            (p) => Math.hypot(p.x - botSpawn.x, p.z - botSpawn.z) < MIN_GAP,
          );
          if (!tooClose && this.canSpawnAt(botSpawn)) break;
          const a = i * 1.7 + ring * 0.9;
          botSpawn.set(base.x + Math.cos(a) * 2.5 * ring, base.y, base.z + Math.sin(a) * 2.5 * ring);
        }
        placed.push(botSpawn.clone());
        // hellMode/allGiantMode: kind selection for enemy humanoid slots
        // R51: デフォルト(トグルOFF)の自然湧きはチーム系モードのみ(個人戦はゼロ)。
        // トグルON(allGiant/hell)は個人戦でも従来どおり作動(明示的オプトインのため)
        const botKind: BotKind = isAlly
          ? 'humanoid'
          : resolveNaturalBotKind(
              () => this.rand(),
              this.modeDef.teamBased,
              config.hellMode ?? false,
              config.allGiantMode ?? false,
              config.difficulty, // R60①: 達人は精鋭(hard)選択時のみ自然湧き
            );
        // 超鬼畜倍率は spawnBot 内(KIND_TUNING合成後)で一元適用する(二重掛け防止)
        // キルフィード/スコアボードで一目で分かるよう、達人/巨躯は種名を表示名にする
        const displayName = botKind === 'master' ? '達人' : botKind === 'giant' ? '巨躯' : name;
        const bot = this.spawnBot(
          displayName,
          botSpawn,
          isAlly ? this.colors.ally : this.colors.enemy,
          team,
          tuningFor('normal', config.difficulty),
          'normal',
          botKind,
        );
        if (beside) this.squad.push(bot);
      }
    }

    // BOTは直進しかしないので、拠点戦とゾンビでは壁を回り込む経路場を使う
    if (config.mode === 'zombie') {
      // 登れる高さの箱は壁にせず、今まで通りよじ登らせる
      this.zombieNav = new ChaseNav(layout.boxes, config.stage.size, ZOMBIE_CLIMB_MAX_H - 0.1);
    } else if (config.mode === 'dom' || config.mode === 'hardpoint' || config.mode === 'snd') {
      this.nav = new NavGrid(layout.boxes, config.stage.size);
    }
    this.domination = config.mode === 'dom' ? new DominationState(['A', 'B', 'C']) : null;
    if (this.domination) this.buildZones(layout.boxes);
    this.hardpointState = config.mode === 'hardpoint' ? new HardpointState(5) : null;
    if (this.hardpointState) this.buildHardpointZones(layout.boxes);
    this.kcState = config.mode === 'killconfirm' ? new KillConfirmState() : null;
    this.ggState = config.mode === 'gungame' ? new GunGameState() : null;

    this.effects = new Effects(this.scene);
    this.killcam.attach();
    // 投げ物とロケットの材質を、準備中に作らせるための置物
    const warm = new THREE.Mesh(projectileGeometry('rocket'), projectileMaterial());
    warm.visible = false;
    this.scene.add(warm);
    this.streakCraft = new StreakCraft(this.scene, this.effects.combat, this.colors.ally);
    // S&D: 初回の攻撃側はプレイヤーの側。ラウンドの頭でストリークを片付けるので、その後に作る
    if (config.mode === 'snd') this.story.initSnd();
    this.emperorFx = new EmperorFx(this.scene, this.settings.reduceMotion);
    this.emperorFx.waveSpeed = DARK_SLASH_SPEED;
    this.emperorFx.waveRange = DARK_SLASH_RANGE;
    this.effects.emperorFx = this.emperorFx;
    this.emperorEnv = new EmperorEnvApplier(this.scene);
    // 元から暗い面では、周りを沈める量を控えて敵が見えるようにする
    const stageMood = resolveMood(config.stage.palette);
    this.emperorEnv.strength = stageMood === 'night' ? 0.3 : stageMood === 'dusk' ? 0.65 : 1;
    // DOM の無い所(テスト)では画面の演出を作らない
    this.emperorOverlay = typeof document === 'undefined' || !document.body ? null : new EmperorOverlay(this.settings.reduceMotion);
    this.viewModel = new ViewModel(this.camera);
    this.viewModel.setWeapon(this.activeWeapon.def);
    this.activeWeapon.raise();
    // 最初の1挺は構え終えた状態で渡し、出撃した瞬間から撃てるようにする。起こす動きは beginOpening の見た目だけ
    this.activeWeapon.raiseRemainingMs = 0;
    // R53-W3 M3: 刀身雷脈(黒雷帝キル累計100の恒久報酬)。main.tsが profile.kokuraiKillsTotal
    // (=summary.kokuraiKills の生涯積算=実キル数)を渡す。既達なら試合開始時から適用
    if ((config.kokuraiKillsBase ?? 0) >= 100) {
      this.katanaVeinsOn = true;
      this.viewModel.setKatanaVeins(true);
    }

    this.buildComposer(_graphicsTier);

    // R30: 遠方戦場アンビエンスは対戦モードのみ(zombie=不気味さ優先/story=演出優先で無し)。
    // quiesce() が自動停止するため後始末はここでは不要
    if (this.config.mode !== 'zombie' && this.config.mode !== 'training' && !this.mission) {
      this.sounds.startDistantBattle();
    }
    // R30 天候適用(ロールはコンストラクタ冒頭で確定済み。zombieは常に'clear'=no-op)
    this.applyWeather();

    // 常闇カモ装備中(かつ gungame/training/snd 以外): 試合開始から黒帝モード永続
    // R54-W1 Q1: S&D除外(HP300ゲートと対称。ノーリスポーン戦術モードでの不公平を防ぐ)
    if (this.isNinja && permanentDarkEmperorEligible(config.mode)) {
      const profile = loadProfile();
      const fistsCamo = equippedCamoFor('fists', profile);
      if (fistsCamo === 'tokoyami') {
        this.tokoyamiActive = true;
        this.darkEmperorTimer = Infinity;
        this.viewModel.setKunaiDarkMode(true);
      }
    }

    this.lightSlots = new PointLightSlots(this.scene);
    this.effects.lightSlots = this.lightSlots;
    this.lightCombatFx();
    this.emperorFx.lightSlots = this.lightSlots;
    this.finale = this.newFinale();
    setCompileContext(this.scene, {
      target: () => this.composer?.readBuffer ?? null,
      prepare: () => this.lightSlots.sync(),
    });
  }

  /** 煙と薬莢を照らす光を、場所の太陽と空から決める。設定に合わせて粒の量も決める */
  private lightCombatFx(): void {
    const fx = this.effects.combat;
    fx.density = this.settings.graphicsQuality === 'low' ? 0.6 : 1;
    fx.blood = this.settings.blood;
    fx.calm = this.settings.reduceMotion;
    fx.setSoil(new THREE.Color(this.config.stage.palette.floor));
    const { sunLight: sun, hemiLight: hemi } = this;
    if (!sun || !hemi) return;
    const sunColor = sun.color.clone().multiplyScalar(sun.intensity / Math.PI);
    const sky = hemi.color.clone().lerp(hemi.groundColor, 0.35).multiplyScalar(hemi.intensity / Math.PI).addScalar(0.03);
    fx.setLight(sunColor.clone().multiplyScalar(0.8).add(sky), this.sunDir, sunColor, sky);
  }

  /**
   * 試合中に使うプログラムを、本番と同じ描画先と明かりの数で全部作り、隠れている物まで1コマ描いておく。
   * ここで漏れた物は、初めて画面に出た瞬間に数十ms止まる。
   */
  async prepareRendering(): Promise<void> {
    // CPU で描く機械では、プログラム1本に0.5秒前後かかる。使わない物まで作ると1分近く始まらないので、映る物だけにする
    const warm = !this.softwareRendering;
    // three は異方性つきの画像を初めて送る時にGPUへ上限を聞き、返事を待って70msほど止まる。先に聞いておく
    this.renderer.capabilities.getMaxAnisotropy();
    const guns = gunModelsFor(this.config, this.weapons.map((weapon) => weapon.def));
    const gunsReady = loadGunModels(guns.must);
    const allGuns = gunsReady.then(() => loadGunModels(guns.rest));
    const undo: (() => void)[] = [];
    try {
      const composer = this.composer;
      let postReady: Promise<void> | null = null;
      const compile = (): Promise<unknown> => this.renderer.compileAsync(this.scene, this.camera).catch(() => undefined);
      if (warm) {
        const samples = programSamplesFor(this.config);
        this.scene.add(samples.root);
        undo.push(() => samples.dispose());
        // ゾンビ群は平常時count=0で開始するため、準備の間だけ1体分を有効化する。
        this.zombie.setZombieCrowdPrewarm(true);
        this.emperorFx.prewarm();
        undo.push(() => { this.zombie.setZombieCrowdPrewarm(false); this.emperorFx.clear(); });
        if (this.isNinja) undo.push(this.viewModel.prewarmDarkBlade());
        // シェーダー作りが一番長いので、画像と銃を待つ間に進める
        void compile();
        postReady = composer && prewarmPostChain(this.renderer, composer, () => this.composer === composer);
      }
      launchMark('compile');
      const actorsReady = this.loadActors();
      if (this.look) {
        // 質感の画像が遅ければ平均色で始め、届いた順に絵が入る
        await Promise.race([this.look.ready, new Promise((done) => setTimeout(done, STAGE_ASSET_WAIT_MS))]);
        await requestStagePrograms(this.renderer);
        // 待つ間に試合が捨てられたら何もしない
        if (!this.look) return;
        this.rebakeEnvironment();
      }
      launchMark('look');
      // 届かなければ手続きの形の銃で始める
      await Promise.race([gunsReady, new Promise((done) => setTimeout(done, GUN_WAIT_MS))]);
      if (this.released) return;
      const [held, other] = this.activeIndex === 0 ? this.weapons : [this.weapons[1]!, this.weapons[0]!];
      undo.push(this.viewModel.prewarm(held!.def, other ? [other.def] : []));
      const compiled = warm && compile();
      launchMark('guns');
      await actorsReady;
      const standIns = warm && this.humanoidCrowd && compile();
      launchMark('actors');
      await Promise.all([compiled, standIns, postReady, warm && this._adsDofPass?.prewarmDepth(this.renderer)]);
      launchMark('compiled');
      // 質感の画像と小物の形が間に合えば一緒に用意する。遅れても平均色と箱で見える
      const until = performance.now() + STAGE_ASSET_WAIT_MS;
      const plans = allGuns.then(() => this.planLaterGuns(until));
      await Promise.race([Promise.all([this.look?.ready, this.worldProps?.ready, plans]), new Promise((done) => setTimeout(done, STAGE_ASSET_WAIT_MS))]);
      launchMark('assets');
      if (warm) {
        const removeSoldiers = this.enemyAssetPipeline?.addWarmupSoldiers();
        const removeZombies = this.zombieHorde?.addWarmup();
        undo.push(() => { removeSoldiers?.(); removeZombies?.(); });
      }
      await this.drawEverythingOnce(warm);
    } finally {
      for (const step of undo.reverse()) step();
    }
  }

  /** 兵士かゾンビのモデル。読み終えるまでと、読めなかった時は、簡易人形のまま試合を進める */
  private async loadActors(): Promise<void> {
    const quality = resolveGraphicsTier(this.settings.graphicsQuality, this.renderer.capabilities.isWebGL2);
    const night = resolveMood(this.config.stage.palette) === 'night';
    const loading: Promise<unknown>[] = [];
    // 任務には、兵士とゾンビの両方が出るものがある
    if (this.config.mode === 'zombie' || missionFields(this.mission, 'zombie')) {
      const horde = new ZombieHorde(this.scene, this.renderer, this.camera, { quality, night, sun: () => this.sunLight });
      this.zombieHorde = horde;
      loading.push(horde.load().then((ready) => {
        if (!ready || this.zombieHorde !== horde) return;
        this.zombie.zombieCrowd?.dispose(this.scene);
        this.zombie.zombieCrowd = null;
      }));
    }
    if (this.config.mode !== 'zombie') {
      const pipeline = new EnemyAssetPipeline(this.scene, this.renderer, this.camera, {
        colors: this.colors,
        playerTeam: PLAYER_TEAM,
        quality,
        night,
        sun: () => this.sunLight,
        probe: (from, dir, max) => {
          const hit = this.castRay(from, dir, max, null, (c) => this.solidGeometry(c));
          return hit ? hitToi(hit) : max;
        },
      });
      this.enemyAssetPipeline = pipeline;
      for (const bot of this.bots) this.registerEnemyAssetBot(bot);
      loading.push(pipeline.load().then((report) => {
        if (this.enemyAssetPipeline !== pipeline) return;
        this.scene.userData.enemyAssetReport = report;
        globalThis.dispatchEvent?.(new CustomEvent('hibana:enemy-assets', { detail: report }));
      }));
    }
    await Promise.race([Promise.all(loading), new Promise((done) => setTimeout(done, ACTOR_ASSET_WAIT_MS))]);
    // 兵士のモデルが出るなら、代わりの簡易人形の群れは作らない(シェーダーが5本減る)
    const standIns = HUMANOID_CROWD_INSTANCED && this.config.mode !== 'zombie' && !this.enemyAssetPipeline?.isReady;
    if (standIns && !this.released) this.humanoidCrowd = new HumanoidCrowdRenderer(this.scene);
  }

  /** 描画先を失って戻った後に、手元に控えの無い絵を作り直す。画像から詰め直し終えたら解決する */
  async restoreGraphics(): Promise<void> {
    const filled = Promise.all([this.look?.restore(), this.worldProps?.restore()]);
    this.rebakeEnvironment();
    await filled;
  }

  /** ガンゲームとゾンビで途中に手に入る銃の握り方を、始まる前に少しずつ解いておく */
  private async planLaterGuns(until: number): Promise<void> {
    for (const id of reachableWeapons(this.config)) {
      // 間に合わなかった分は、持った時に解く
      if (this.released || performance.now() > until) return;
      const def = id ? WEAPON_DEFS[id] : undefined;
      if (!def) continue;
      this.viewModel.planAhead(applyAttachments(def, []));
      await new Promise((done) => setTimeout(done, 0));
    }
  }

  /**
   * 準備の最後に、全部の物と全部の後処理を1回ずつ描いて、初めて描く時の止まりをここで済ませる。
   * hidden が false なら、始まった時に見える物だけを描く。
   */
  private async drawEverythingOnce(hidden: boolean): Promise<void> {
    if (this.released) return;
    if (!hidden) {
      this.frame(0, false);
      this.render();
      launchMark('drawn');
      await gpuSettled(this.renderer);
      return;
    }
    const restore = showEverything(this.scene);
    const passes = this.composer?.passes ?? [];
    const enabled = passes.map((pass) => pass.enabled);
    // 後処理のざらつきの時計を進めないよう、経過0秒として描く
    const draw = (): void => {
      if (this.composer) this.composer.render(0);
      else this.renderer.render(this.scene, this.camera);
    };
    try {
      for (const pass of passes) pass.enabled = true;
      this.lightSlots.sync();
      draw();
    } finally {
      passes.forEach((pass, i) => { pass.enabled = enabled[i] ?? true; });
      restore();
    }
    // 平常時は画面へ出す最後の処理が変わるので、いつもの組み合わせでも描く
    draw();
    this.renderer.setRenderTarget(null);
    this.renderer.clear();
    launchMark('drawn');
    await gpuSettled(this.renderer);
  }

  // ポストプロセス: medium/high のみ Render→Bloom→Grade→SMAA→Output の最小構成。
  // low(WebGL1含む)は composer を作らず render() が素のレンダラへフォールバックする。
  private buildComposer(tier: GraphicsQuality): void {
    if (tier === 'low') {
      this.postfxActive = false; // low: シェーダPostFX無し(CSSフォールバックのみ)
      // AutoExposure: low tier でも有効(コストゼロ)
      this._autoExposure.configure({ baseExposure: this.look?.light.exposure ?? 1 });
      return;
    }
    this.postfxActive = true;
    const p = this.config.stage.palette;
    const size = this.renderer.getSize(new THREE.Vector2());
    const composer = new EffectComposer(this.renderer);
    // alpha は使わないので、1画素の大きさを半分にする。Apple GPU では画像の往復が後処理の重さのほとんどを占める
    if (isMergedPostRendererLabel(rendererLabel(this.renderer))) {
      for (const { texture } of [composer.readBuffer, composer.writeBuffer]) {
        texture.format = THREE.RGBFormat;
        texture.internalFormat = 'R11F_G11F_B10F';
      }
    }

    // AutoExposure: baseExposure を現行パレットの露出値で初期化(全tier共通)
    this._autoExposure.configure({ baseExposure: this.look?.light.exposure ?? 1 });

    const bloom = new BloomPass(
      new THREE.Vector2(size.x, size.y),
      p.bloomStrength ?? 0.5, // strength: 真の発光体だけ拾う控えめな値
      0.4, // radius
      // threshold: 0.85 では昼の明部(明るい床/壁/箱の天面)まで滲んで白いグレアになり
      // 「眩しくて見にくい」主因になっていた。0.9 へ上げて真に高輝度なものだけ滲ませる。
      // ネオン/信号灯など発光演出は各パレットが明示 threshold(yoichi0.7/haieki0.8/neon0.85)を持つ。
      p.bloomThreshold ?? 0.9, // threshold
    );
    // ステージ別の仕上げの色(HDR空間=bloom後/SMAA前)
    const grade = createGradePass(this.look!.grade, {
      reduceMotion: this.settings.reduceMotion,
      width: size.x,
      height: size.y,
    });
    // SMAA と Output(ACES+exposure+sRGB を renderer から自動適用)。一致を確かめた環境では1段にまとめる
    const merged = isMergedPostRendererLabel(rendererLabel(this.renderer))
      ? new SmaaOutputPass(size.x, size.y)
      : null;
    if (merged) {
      grade.bloom = bloom.detach();
      grade.target = merged.input;
    }
    const output = merged ? [merged] : [new SMAAPass(size.x, size.y), new OutputPass()];

    if (tier === 'high') {
      const dof = new AdsDofPass(this.scene, this.camera as THREE.PerspectiveCamera);
      dof.setSize(size.x, size.y);
      this._adsDofPass = dof;

      // ムード別太陽強度を算出して保持(毎フレーム setIntensity に渡す)
      this._sunIntensity = this._resolveSunIntensity(resolveMood(p));

      if (this._n8aoRendering) {
        // ── HIGH完全系: N8AO(RenderPass代替) + 深度連携GodRays ──
        const n8ao = new N8AOPass(this.scene, this.camera, size.x, size.y);
        n8ao.configuration.aoRadius = 2.0;
        n8ao.configuration.distanceFalloff = 0.4;
        n8ao.configuration.intensity = 2.5;
        n8ao.configuration.halfRes = true;
        n8ao.configuration.depthAwareUpsampling = true;
        n8ao.configuration.transparencyAware = true;
        n8ao.configuration.gammaCorrection = false;
        n8ao.setQualityMode('Medium');
        this._n8aoPass = n8ao;
        composer.addPass(n8ao);

        const godRays = new GodRaysPass();
        godRays.setSize(size.x, size.y);
        this._godRaysPass = godRays;
        const n8aoDepth = n8ao.beautyRenderTarget.depthTexture;
        composer.readBuffer.depthTexture = n8aoDepth;
        composer.readBuffer.depthBuffer = true;
        composer.writeBuffer.depthTexture = n8aoDepth;
        composer.writeBuffer.depthBuffer = true;
        composer.addPass(godRays);
      } else {
        // ANGLE Metal等の既知不安定系。PCSS/高密度ステージ/DOF/高品質Gradeは維持し、
        // scene基幹だけRenderPassへすることで黒画面とAOの大きな固定コストを除去する。
        composer.addPass(new RenderPass(this.scene, this.camera));
      }
      composer.addPass(bloom);
      composer.addPass(grade);
      grade.reader = dof;
      dof.target = merged?.input ?? null;
      if (merged && this._n8aoPass === null) {
        // DOF のコマは2枚のバッファが入れ替わり、場面を描く先も毎回変わるので、両方に深度を付ける
        for (const buffer of [composer.readBuffer, composer.writeBuffer]) buffer.depthTexture = new THREE.DepthTexture(buffer.width, buffer.height);
        dof.useSceneDepth();
      }
      composer.addPass(dof); // bloom後/SMAA前(dof.ts の推奨位置)
      for (const pass of output) composer.addPass(pass);
      // ジュース専用PostFX(被弾パルスの赤tint+収差)。表示空間(トーンマッピング後)・被弾時のみenable
      const postfxH = new PostFXPass();
      postfxH.setParams({
        vigInner: 0.95, // 静的グレードはgradePassが持つ=ここは実質パススルー
        vigOuter: 1.0,
        grain: 0,
        aberration: 0,
        desat: 0,
        hitPulse: 0,
        hitTint: [1, 0.32, 0.28],
        enabled: false, // hitPulse>0 のフレームだけ有効化(idleコストゼロ)
      });
      // Teal & Orangeは直前のGradePassへ統合済み。被弾等が無い平常時はこの追加パスを止める。
      postfxH.setGrade(0);
      this.postfxGrade = 0;
      composer.addPass(postfxH);
      merged?.attachPostfx(postfxH);
      this.postfx = postfxH;
    } else {
      // ── MID TIER: 既存チェーン(変更なし) ──
      composer.addPass(new RenderPass(this.scene, this.camera));
      composer.addPass(bloom);
      composer.addPass(grade);
      for (const pass of output) composer.addPass(pass);
      // ジュース専用PostFX(被弾パルスの赤tint+収差)。表示空間(トーンマッピング後)・被弾時のみenable
      const postfxM = new PostFXPass();
      postfxM.setParams({
        vigInner: 0.95, // 静的グレードはgradePassが持つ=ここは実質パススルー
        vigOuter: 1.0,
        grain: 0,
        aberration: 0,
        desat: 0,
        hitPulse: 0,
        hitTint: [1, 0.32, 0.28],
        enabled: false, // hitPulse>0 のフレームだけ有効化(idleコストゼロ)
      });
      composer.addPass(postfxM);
      merged?.attachPostfx(postfxM);
      this.postfx = postfxM;
    }

    this.emperorEnv.bindGrade(grade.uniforms);
    this.composer = composer;
  }

  /** ムード別の GodRays 太陽強度を返す(仕様: 晴れ0.35/夕0.45/夜0.12/曇0.08) */
  private _resolveSunIntensity(mood: MoodId): number {
    switch (mood) {
      case 'day':      return 0.35;
      case 'dusk':     return 0.45;
      case 'night':    return 0.12;
      case 'overcast': return 0.08;
      case 'snow':     return 0.20; // 冬の淡い日差し
      default:         return 0.35;
    }
  }

  // R12軽量化(適応): スパイク時に実解像度を段階的に下げてfps床を維持する。
  // main.ts のフレーム時間EMAが呼ぶ。base=main.tsが設定した実効pixelRatio、s∈[0.6,1]。
  // renderer/composer の setPixelRatio がCSSサイズから内部RTを再確保する(自前setSize禁止)
  setResolutionScale(s: number): void {
    if (this.baseDpr === 0) this.baseDpr = this.renderer.getPixelRatio();
    const clamped = Math.max(0.6, Math.min(1, s));
    if (Math.abs(clamped - this.resScale) < 0.02) return;
    this.resScale = clamped;
    const pr = this.baseDpr * clamped;
    this.renderer.setPixelRatio(pr);
    this.composer?.setPixelRatio(pr);
    // 建物の細部を描く距離も、解像度に合わせて縮める
    this.world?.setDetailScale(clamped);
  }

  /** ウィンドウ/DPI変更時に動的スケールの基準を更新し、旧画面のDPRを持ち越さない。 */
  setBasePixelRatio(dpr: number): void {
    this.baseDpr = Math.max(0.5, Math.min(2, dpr));
    const pr = this.baseDpr * this.resScale;
    this.renderer.setPixelRatio(pr);
    this.composer?.setPixelRatio(pr);
  }

  get activeWeapon(): Weapon {
    return this.weapons[this.activeIndex] ?? this.weapons[0]!;
  }

  // クナイ(ニンジャ・ダガー)ロードアウトか。HP300・素手ウルト衝撃波の分岐に使う
  // (装備の切替に依らずロードアウト単位で成立させたいので primaryId で判定する)。
  private get isNinja(): boolean {
    // V31修正: ガンゲームはロードアウト無視のラダー戦のためニンジャ系を全て無効化
    return this.config.primaryId === 'fists' && this.config.mode !== 'gungame';
  }

  private buildStageScene(layout: StageLayout): void {
    const { boxes, propPlacements } = layout;
    // R12軽量化: 画質ティアを1回だけ算出して影/フォグ/草へ配線(hoist)
    const tier = resolveGraphicsTier(
      this.settings.graphicsQuality,
      this.renderer.capabilities.isWebGL2,
    );
    const palette = this.config.stage.palette;
    const size = this.config.stage.size;
    const look = new StageLook({
      renderer: this.renderer,
      tier,
      stage: this.config.stage,
      layout: { boxes },
      reduceMotion: this.settings.reduceMotion,
      rain: this.weatherKind === 'rain',
    });
    this.look = look;
    this.scene.background = null;
    this.scene.fog = new THREE.FogExp2(look.applied.fog, look.applied.fogDensity * FAR_CLARITY);
    // R16: calcSpotRate(霧/暗所ほど発見が遅い)用にpaletteの霧密度・環境光を保持する
    // (Matchはpaletteを持たずthis.colorsのみ格納し、fog/ambientは適用後に破棄するため)
    this.stageFogDensity = palette.fogDensity;
    this.stageAmbient = palette.ambientIntensity;

    // 空、日光、影、霧の明るい側を、1本の向きがまとめて決める
    this.sunDir.copy(look.sunDir);
    // 光空間スナップ用の直交基底を sunDir から算出して保存(frame()で毎フレーム流用)。
    // shadowRight = worldUp × sunDir の正規化(光の right 軸)。
    // shadowUp    = sunDir × shadowRight の正規化(光の up 軸)。
    // これにより shadow snap をワールド XZ でなく「影テクセルグリッド面」で行い snap 誤差をゼロ化。
    this.shadowRight.crossVectors(new THREE.Vector3(0, 1, 0), this.sunDir).normalize();
    if (this.shadowRight.lengthSq() < 0.0001) this.shadowRight.set(1, 0, 0); // sunDir≒真上の edge case
    this.shadowUp.crossVectors(this.sunDir, this.shadowRight).normalize();

    // 人、武器、小物の陰が潰れないようにする光。建物と地面は world-light.ts の光で描き、これは使わない
    const hemi = new THREE.HemisphereLight(look.applied.hemiSky, look.applied.hemiGround, HEMI_FILL * Math.PI);
    this.scene.add(hemi);
    this.hemiLight = hemi; // V30: 天候(濃霧)の環境光減衰をライトへ届かせるため保持
    const sun = new THREE.DirectionalLight(sunLightColor(look.light), look.light.sunPower);
    sun.position.copy(this.sunDir).multiplyScalar(size); // 見える太陽と影方向を一致させる
    sun.castShadow = true;
    // R12軽量化: mediumは1024²。highは追従範囲±70mを2560²で覆い、
    // PCSSと接地影を併用して近景輪郭を保ちながら影RTの負荷を抑える。
    // ★3 hell/全巨躯モードは巨躯54体で影パス負荷が最大化するため、highでも2048²へ抑える
    // (VRAM 64MB→16MB・影フラグメント1/4。±70m追従ボックスで14.6px/m=中距離でも輪郭維持)
    // R51-4b: ゾンビモードも同種の高密度群像(108体規模)のため heavyHorde 扱いに含める
    const heavyHorde =
      (this.config.hellMode ?? false) ||
      (this.config.allGiantMode ?? false) ||
      this.config.mode === 'zombie';
    // PCSSの柔らかいカーネルと接地影レイヤにより、2560²でも近景輪郭を保てる。
    // 3072²比で影RTの画素/VRAMを約31%削減。ソフトウェア描画は1024²へ安全降格する。
    const highShadow = tier === 'high' && this._advancedRendering;
    const shadowRes = highShadow ? (heavyHorde ? 2048 : 2560) : 1024;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.bias = -0.0005; // シャドウアクネ除去
    sun.shadow.normalBias = 0.02; // ピーターパン(浮き影)防止
    sun.shadow.radius = 2; // PCFカーネル拡大(ほぼ0コストで柔らかく)
    // R29: エリア超拡大(280-360m)対応=ステージ全体を1枚で覆う方式をやめ、
    // プレイヤー追従シャドウボックス(±70m)へ。マップがどれだけ大きくても影の
    // テクセル密度が一定(high通常時2560/140m≈18px/m)。中心はテクセルグリッドへ
    // スナップし、移動時のシャドウシマーを防ぐ(frame()で毎フレーム追従)。
    const half = SHADOW_FOLLOW_HALF;
    sun.shadow.camera.left = -half;
    sun.shadow.camera.right = half;
    sun.shadow.camera.top = half;
    sun.shadow.camera.bottom = -half;
    sun.shadow.camera.far = size * 2.2;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;
    this.shadowReuse = new ShadowReuse(this.renderer, sun);
    this.shadowTexelWorld = (half * 2) / shadowRes; // ★3 実解像度と同期(snap誤差防止)

    const floorBody = this.physics.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    // 当たり判定の上面は Y=0 のまま、下面を -2 へ倍化して高速落下のトンネリングを物理的に封じる
    const floorCollider = this.physics.createCollider(
      RAPIER.ColliderDesc.cuboid(size / 2 + 1, 1.0, size / 2 + 1).setTranslation(0, -1, 0),
      floorBody,
    );
    this.tags.set(floorCollider.handle, { kind: 'world' });
    this.scene.add(look.ground.mesh);

    // 小物、遮蔽物、植物、路面の跡。受け持つ箱は建物側では描かない
    const worldProps = buildWorldProps({
      renderer: this.renderer, stage: this.config.stage, tier, boxes, propPlacements, reduceMotion: this.settings.reduceMotion,
      wet: this.weatherKind === 'rain' ? 0.95 : look.light.wet,
      roads: look.ground.roads,
      pools: look.ground.pools,
      hardness: look.ground.hardness,
      compile: (parts) => this.renderer.compileAsync(parts, this.camera, this.scene),
    });
    this.worldProps = worldProps;
    this.scene.add(worldProps.root);

    // 建物、遮蔽物、場外の景色。見た目は当たり判定の箱から直接作る
    look.kit.opaque.userData.shared = true;
    const world = buildWorld({ stage: this.config.stage, layout, tier, art: look.art, materials: look.kit, skip: worldProps.ownedBoxes, roads: look.ground.roads, pools: look.ground.pools });
    this.world = world;
    if (look.light.lamp > 0.05 && world.glow) look.lightFrom(world.glow);
    shoreGround(look.ground.mesh, this.config.stage, look.art);
    this.scene.add(world.root);
    this.scene.userData.worldBuild = world.stats;
    this.scene.userData.worldLandmarks = world.root.userData.landmarks;
    this.scene.userData.worldDistricts = world.root.userData.districts;

    // ghost === true のボックスはコライダーのみ生成し描画をスキップ(不可視境界=開放境界対応)。
    // stage.ts/StageDef 側が ghost フラグを追加する。防御的読み取りで型拡張に依存しない。
    for (const spec of boxes) {
      const isGhost = (spec as { ghost?: boolean }).ghost === true;
      const isDecor = (spec as { decor?: boolean }).decor === true;
      // 旧BoxSpec遠景は矩形の板/積み木に見えるうえ、到達不能なのにRapierコライダーまで
      // 生成していた。R64の連続地形+固有遠景へ完全移行し、レイアウト互換のデータだけ残す。
      if ((spec as { legacyHorizon?: boolean }).legacyHorizon === true) continue;
      const brkSpec = (spec as { breakable?: { hp: number } }).breakable;
      const isBreakable = !isGhost && brkSpec !== undefined;

      // ── 破壊可能プロップ: 個別メッシュ+個別マテリアル+個別コライダーで生成 ──
      // マージ描画から除外し破壊時にそのメッシュだけ scene.remove できる。
      // draw call 増は +~35 個/ステージ(仕様許容範囲内)。
      if (isBreakable) {
        const body = this.physics.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation(spec.x, spec.y, spec.z),
        );
        const collider = this.physics.createCollider(
          RAPIER.ColliderDesc.cuboid(spec.w / 2, spec.h / 2, spec.d / 2),
          body,
        );
        this.tags.set(collider.handle, { kind: 'world', surface: boxSurface(spec), box: spec });
        this.breakableProps.set(collider.handle, {
          spec,
          body,
          collider,
          pos: new THREE.Vector3(spec.x, spec.y, spec.z),
          colorHex: parseInt(spec.color.slice(1), 16),
          w: spec.w,
          h: spec.h,
          d: spec.d,
          hp: brkSpec.hp,
          maxHp: brkSpec.hp,
        });
        if (!isDecor && spec.w * spec.d >= MINIMAP_MIN_AREA) {
          this.minimapBoxData.push({ x: spec.x, z: spec.z, w: spec.w, d: spec.d, handle: collider.handle });
        }
        continue;
      }

      if (!isGhost && !isDecor && spec.w * spec.d >= MINIMAP_MIN_AREA) {
        this.minimapBoxData.push({ x: spec.x, z: spec.z, w: spec.w, d: spec.d });
      }

      // ghost の有無にかかわらず物理コライダーは常に生成(不可視境界はプレイヤー/ボットを止める)
      const body = this.physics.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(spec.x, spec.y, spec.z),
      );
      const collider = this.physics.createCollider(
        RAPIER.ColliderDesc.cuboid(spec.w / 2, spec.h / 2, spec.d / 2),
        body,
      );
      // ghost 壁は 'boundary' タグ: KCC/ブリンクは物理で止まるが弾/斬撃/視線は素通りする
      this.tags.set(collider.handle, isGhost ? { kind: 'boundary' } : { kind: 'world', surface: boxSurface(spec), box: spec });
    }

    const staticRoots = [look.ground.mesh, world.root];
    for (const root of staticRoots) freezeStaticMatrices(root);
    const instancedDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    separateInstancedDepth(staticRoots, instancedDepth);
    this.ownedStageMaterials.push(instancedDepth, ...splitDoubleSided(staticRoots));
    this.buildAtmosphere(this.config.stage.palette, this.config.stage.size);
    // ステージパレットから床/遮蔽物の材質を推定し、足音・着弾音のテクスチャを決める
    this.sounds.setSurfaceMaterial(deriveSurfaceMaterials(this.config.stage.palette));
    // 空気中の粒子。当たり判定は持たない。low では作らない
    this.atmosphere = new Atmosphere(
      this.scene,
      this.renderer,
      palette,
      resolveMood(palette),
      tier,
      this.settings.reduceMotion,
      mulberry32(this.config.stage.seed ^ 0x0a7),
    );
  }

  // R30 天候の適用(ロール自体はコンストラクタで rollWeather 済み)。
  // 濃霧: 索敵の fogDensity 2.2倍 + ambient微減(スナイパー戦の変化。AI索敵はfog連動=R29係数で自然変化)。
  // 雨: fog 1.3倍 + 雨ストリーク粒子(路面の濡れは buildStageScene の StageLook が担う)。
  private applyWeather(): void {
    if (this.weatherKind === 'clear') return;
    const palette = this.config.stage.palette;
    this.stageFogDensity = palette.fogDensity * (this.weatherKind === 'fog' ? 2.2 : 1.3);
    // 見た目の霧は、遠景の建物の形が残る濃さで止める。索敵の計算は上の値を使う
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density *= this.weatherKind === 'fog' ? 1.5 : 1.15;
    }
    if (this.weatherKind === 'fog') {
      this.stageAmbient *= 0.85;
      // V30修正: stageAmbientはAI索敵専用フィールドで照明に届かない。HemisphereLightへも適用
      if (this.hemiLight) this.hemiLight.intensity *= 0.85;
    } else {
      this.buildRainParticles();
    }
  }

  // R30 雨粒子: stage.ts の ParticleKind を変更せずに standalone THREE.Points で実装。
  private buildRainParticles(): void {
    const tier = resolveGraphicsTier(
      this.settings.graphicsQuality,
      this.renderer.capabilities.isWebGL2,
    );
    if (tier === 'low') return;
    const count = tier === 'high' ? 800 : 500;
    const sz = this.config.stage.size * 1.1;
    const pos = new Float32Array(count * 3);
    // 決定論的散布(stage.seed派生)。Math.randomを避けアセットレス決定論の流儀に合わせる
    const rng = mulberry32((this.config.stage.seed ^ 0xb4177) >>> 0);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (rng() - 0.5) * sz;
      pos[i * 3 + 1] = rng() * 20;
      pos[i * 3 + 2] = (rng() - 0.5) * sz;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const timeUniform = { value: 0 };
    this.rainTimeUniform = timeUniform;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: timeUniform,
        uCamPos: { value: new THREE.Vector3() },
        uBoxSz: { value: sz },
        uBoxH: { value: 20 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime, uBoxSz, uBoxH;
        uniform vec3 uCamPos;
        varying float vDist;
        void main() {
          vec3 p = position;
          p.y = mod(p.y - uTime * 7.0, uBoxH);
          p.xz = mod(p.xz - uCamPos.xz + uBoxSz * 0.5, uBoxSz) - uBoxSz * 0.5;
          p += uCamPos;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vDist = -mv.z;
          gl_Position = projectionMatrix * mv;
          float depth = max(vDist, 0.1);
          gl_PointSize = clamp(22.0 * (120.0 / depth), 1.0, 6.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vDist;
        void main() {
          vec2 uv = gl_PointCoord - 0.5;
          float e = uv.x * uv.x * 4.0 + uv.y * uv.y * 0.25;
          if (e > 0.25) discard;
          float alpha = (1.0 - e / 0.25) * 0.35 * clamp(1.0 - vDist / 60.0, 0.0, 1.0);
          gl_FragColor = vec4(0.78, 0.86, 0.96, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    this.rainPoints = new THREE.Points(geo, mat);
    this.scene.add(this.rainPoints);
  }

  // 当たり判定を持たない装飾。グラデ天球・床グリッド・外周ライトバー・
  // 四隅ビーコンでアリーナに空気感を足す。フェアネスには影響しない。
  private buildAtmosphere(palette: StageDef['palette'], size: number): void {
    const look = this.look!;
    this.visibleSkyUniforms = look.sky.uniforms;
    this.scene.add(look.sky.mesh);
    this.renderer.toneMappingExposure = look.light.exposure;

    this.rebakeEnvironment = (): void => {
      const old = this.envRT;
      this.envRT = look.sky.bakeEnvironment();
      this.scene.environment = this.envRT.texture;
      old?.dispose();
    };
    this.scene.environment = blankEnvironment(); // 空の画像を読み終えてから prepareRendering が焼く
    this.scene.environmentIntensity = 1;

    // 四隅の小型ビーコンだけを残す。旧外周ライトバーはステージ幅(310m級)を
    // 1本の発光ジオメトリで結んでいたため、遠近投影で空を横断する巨大な赤い斜線に
    // 見えていた。境界表現は建築・フォグ・遠景へ任せ、レーザー状の発光線を作らない。
    const accentGlow = new THREE.MeshStandardMaterial({
      color: palette.accent,
      emissive: new THREE.Color(palette.accent),
      emissiveIntensity: palette.emissiveAccent ? 0.48 : 0.2,
      roughness: 0.55,
      envMapIntensity: 0.35,
    });
    const half = size / 2;
    const beaconGeo = new THREE.CylinderGeometry(0.1, 0.13, 5, 8);
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const beacon = new THREE.Mesh(beaconGeo, accentGlow);
        beacon.position.set(sx * (half - 1.2), 2.5, sz * (half - 1.2));
        this.scene.add(beacon);
      }
    }
  }

  // ドミネーションの拠点を点対称に配置する。リングは所有チームの色に追従する
  private buildZones(boxes: StageLayout['boxes']): void {
    const size = this.config.stage.size;
    const positions: Array<[string, number, number]> = [
      ['A', -size * 0.3, size * 0.12],
      ['B', 0, 0],
      ['C', size * 0.3, -size * 0.12],
    ];
    for (const [id, rawX, rawZ] of positions) {
      // 中央の B をずらすときは、A と C を結ぶ向きを避けて距離を偏らせない
      const center = this.zoneSpot(rawX, rawZ, boxes, id === 'B');
      const { x, z } = center;
      this.zoneCenters.set(id, center);

      // 路面の表示(床から約6cm)より上に置く
      const ring = zoneMark(ZONE_RADIUS, this.zoneColor(null));
      ring.position.set(x, center.y + 0.1, z);
      const flag = new ZoneFlag(this.zoneColor(null));
      flag.root.position.copy(center);
      this.scene.add(ring, flag.root);
      this.zoneRings.set(id, ring);
      this.zoneFlags.set(id, flag);
    }
  }

  // 拠点の中心が建物に埋まるステージでは、入れる場所へ寄せる
  private zoneSpot(x: number, z: number, boxes: StageLayout['boxes'], middle: boolean): THREE.Vector3 {
    const center = resolveZoneCenter(x, z, boxes, ZONE_RADIUS, middle ? [0.6, -0.24] : undefined);
    const from = this.playerSpawns[0];
    if (!this.nav || !from) return center;
    let at = center;
    if (!this.nav.reachable(from.x, from.z, center.x, center.z)) {
      const spot = this.nav.openSpot(center.x, center.z, ZONE_RADIUS, from);
      at = resolveZoneCenter(spot.x, spot.z, boxes, ZONE_RADIUS);
    }
    this.nav.prepare(at.x, at.z);
    return at;
  }

  private zoneColor(owner: TeamId | null): number {
    if (owner === null) return 0xb9c2cc;
    return owner === PLAYER_TEAM ? this.colors.ally : this.colors.enemy;
  }

  // ── ハードポイント ─────────────────────────────────────────────────────────────────────

  /** ハードポイントのゾーン座標を決定論的に配置し、最初のリングを生成する */
  private buildHardpointZones(boxes: StageLayout['boxes']): void {
    const size = this.config.stage.size;
    // 5カ所を決定論的に配置(ドミネーション3拠点と同じ係数感)
    const raw: Array<[number, number]> = [
      [-size * 0.28,  size * 0.1 ],
      [ size * 0.18, -size * 0.22],
      [ size * 0.3,   size * 0.15],
      [-size * 0.15,  size * 0.28],
      [ 0,            0           ],
    ];
    this.hardpointZonePositions.length = 0;
    for (const [x, z] of raw) {
      this.hardpointZonePositions.push(this.zoneSpot(x, z, boxes, x === 0 && z === 0));
    }

    const ring = zoneMark(ZONE_RADIUS, 0xffd700);
    const pos = this.hardpointZonePositions[0]!;
    ring.position.set(pos.x, pos.y + 0.1, pos.z);
    this.hardpointRing = ring;
    this.scene.add(ring);
  }

  private updateHardpoint(dt: number): void {
    const state = this.hardpointState;
    if (!state) return;

    const zonePos = this.hardpointZonePositions[state.currentZoneIndex];
    if (!zonePos) return;

    // ゾーン内の在中人数を集計
    const presence = new Map<TeamId, number>();
    const countEntity = (pos: THREE.Vector3, team: TeamId) => {
      const dx = pos.x - zonePos.x;
      const dz = pos.z - zonePos.z;
      if (Math.hypot(dx, dz) < ZONE_RADIUS && Math.abs(pos.y - zonePos.y) < 3) {
        presence.set(team, (presence.get(team) ?? 0) + 1);
      }
    };
    if (this.player.alive) countEntity(this.player.position, PLAYER_TEAM);
    for (const bot of this.bots) {
      if (bot.alive && countsAsPerson(bot)) countEntity(bot.getPositionInto(BOT_POS_SCRATCH), bot.team);
    }

    const { points } = state.update(dt, presence, (_from, to) => {
      const newPos = this.hardpointZonePositions[to];
      const names = ['HP-1', 'HP-2', 'HP-3', 'HP-4', 'HP-5'];
      this.announcements.push(`ハードポイント移動 → ${names[to] ?? to + 1}`);
      if (this.hardpointRing && newPos) {
        this.hardpointRing.position.set(newPos.x, newPos.y + 0.1, newPos.z);
      }
    });
    for (const [team, n] of points) this.scores.add(team, n);

    // リングの色を占拠状態に同期
    if (this.hardpointRing) {
      const mat = this.hardpointRing.material;
      const snap = state.snapshot();
      if (snap.contested) {
        mat.color.setHex(0xffffff);
        mat.opacity = 0.95;
      } else if (snap.owner === PLAYER_TEAM) {
        mat.color.setHex(this.colors.ally);
        mat.opacity = 0.8;
      } else if (snap.owner === ENEMY_TEAM) {
        mat.color.setHex(this.colors.enemy);
        mat.opacity = 0.8;
      } else {
        mat.color.setHex(0xffd700);
        mat.opacity = 0.65;
      }
    }

    // プレイヤーが占拠に貢献した場合の個人の制圧回数
    const dx = this.player.position.x - zonePos.x;
    const dz = this.player.position.z - zonePos.z;
    const inside =
      this.player.alive && !!points.get(PLAYER_TEAM) && Math.hypot(dx, dz) < ZONE_RADIUS;
    if (this.hpCredit.tick(state.snapshot().owner === PLAYER_TEAM, inside)) {
      this.playerCaptures += 1;
      this.scoreEvents.push({ label: '制圧', xp: 150 });
    }
  }

  /** ハードポイントのsnapshotフィールド群を返す(snapshot()のスプレッドで使用) */
  private buildHardpointSnap(): {
    hardpointZoneAngle?: number;
    hardpointZoneRelX?: number;
    hardpointZoneRelZ?: number;
    hardpointOwner?: 'mine' | 'enemy' | null;
    hardpointContested?: boolean;
    hardpointTimeLeft?: number;
    hardpointPreview?: boolean;
  } {
    if (!this.hardpointState) return {};
    const snap = this.hardpointState.snapshot();
    const pos = this.hardpointZonePositions[snap.zoneIndex];
    const side = (t: TeamId | null): 'mine' | 'enemy' | null =>
      t === null ? null : t === PLAYER_TEAM ? 'mine' : 'enemy';
    const base = {
      hardpointOwner: side(snap.owner),
      hardpointContested: snap.contested,
      hardpointTimeLeft: snap.timeUntilRotation,
      hardpointPreview: snap.timeUntilRotation <= 10,
    };
    if (!pos) return base;
    const relX = pos.x - this.player.position.x;
    const relZ = pos.z - this.player.position.z;
    let angle: number | undefined;
    if (this.player.alive) {
      const worldAngle = Math.atan2(relX, relZ);
      const forwardAngle = Math.atan2(-Math.sin(this.player.yaw), -Math.cos(this.player.yaw));
      // V30修正: 減算順が逆で矢印が左右ミラーしていた。既存レーダー規約(右が正)に統一
      angle = wrapAngle(forwardAngle - worldAngle);
    }
    return { ...base, hardpointZoneRelX: relX, hardpointZoneRelZ: relZ, hardpointZoneAngle: angle };
  }

  // ── キルコンファーム ───────────────────────────────────────────────────────────────────

  private updateKillConfirm(dt: number): void {
    if (!this.kcState) return;

    // 期限切れタグを削除
    const expired = this.kcState.pruneExpired(this.elapsed);
    for (const id of expired) this.removeDogTagEntity(id);

    // プレイヤーがタグを自動回収(alive時のみ)
    if (this.player.alive) {
      const res = this.kcState.tryCollect(PLAYER_TEAM, {
        x: this.player.position.x,
        z: this.player.position.z,
      });
      if (res) {
        this.removeDogTagEntity(res.id);
        this.scores.add(PLAYER_TEAM, res.points);
        this.kcEvent = res.event === 'confirm' ? 'confirmed' : 'denied';
        if (res.event === 'confirm') {
          this.scoreEvents.push({ label: 'CONFIRMED', xp: res.points });
          this.sounds.capture();
          this.addUltCharge(ULT_ON_CAPTURE);
          this.playerCaptures += 1;
        } else {
          this.scoreEvents.push({ label: 'DENIED', xp: res.points });
        }
      }
    }

    // ボットが近傍タグを自動回収
    for (const bot of this.bots) {
      if (!bot.alive || !countsAsPerson(bot)) continue;
      const res = this.kcState.tryCollect(bot.team, { x: bot.position.x, z: bot.position.z });
      if (res) {
        this.removeDogTagEntity(res.id);
        this.scores.add(bot.team, res.points);
      }
    }

    // ドッグタグのボブ + 消える直前の点滅アニメ
    for (const entity of this.kcDogTagEntities) {
      entity.group.position.y = 0.45 + Math.sin(this.elapsed * 2.5 + entity.id * 0.7) * 0.1;
      entity.group.rotation.y += dt * 1.2;
      const age = this.elapsed - entity.spawnedAt;
      if (age > 25) entity.group.visible = Math.sin(this.elapsed * 14) > -0.3;
    }
  }

  /** ボットが死亡した際にキルコンファームのドッグタグをスポーンする */
  private spawnDogTag(bot: Bot): void {
    if (!this.kcState) return;
    const id = this.kcState.spawnTag(
      { x: bot.position.x, y: bot.position.y, z: bot.position.z },
      bot.team,
      this.elapsed,
    );
    const isEnemyTag = bot.team !== PLAYER_TEAM; // 敵チームのタグ = 金
    const group = this.buildDogTagMesh(isEnemyTag);
    group.position.set(bot.position.x, bot.position.y + 0.45, bot.position.z);
    this.scene.add(group);
    this.kcDogTagEntities.push({ id, group, isEnemy: isEnemyTag, spawnedAt: this.elapsed });
  }

  /** プレイヤーが死亡した際に味方タグをスポーンする */
  private spawnPlayerDogTag(): void {
    if (!this.kcState) return;
    const id = this.kcState.spawnTag(
      { x: this.player.position.x, y: this.player.position.y, z: this.player.position.z },
      PLAYER_TEAM,
      this.elapsed,
    );
    const group = this.buildDogTagMesh(false); // 味方タグ = 赤
    group.position.set(this.player.position.x, this.player.position.y + 0.45, this.player.position.z);
    this.scene.add(group);
    this.kcDogTagEntities.push({ id, group, isEnemy: false, spawnedAt: this.elapsed });
  }

  /** 認識票。敵の物は金、味方の物は赤 */
  private buildDogTagMesh(isEnemyTag: boolean): THREE.Group {
    const color = isEnemyTag ? 0xffc53a : 0xff3b2e;
    const light = lightShaft(0.1, 2.4, color, 0.55, 0.8);
    light.position.y = -0.4;
    const plates = propMesh('tag', color);
    plates.scale.setScalar(1.25);
    return new THREE.Group().add(plates, light);
  }

  private removeDogTagEntity(id: number): void {
    const idx = this.kcDogTagEntities.findIndex((e) => e.id === id);
    if (idx < 0) return;
    const entity = this.kcDogTagEntities[idx]!;
    entity.group.removeFromParent();
    removeGlow(entity.group.children[1] as THREE.Mesh);
    this.kcDogTagEntities.splice(idx, 1);
  }

  private updateZones(dt: number): void {
    if (!this.domination) return;
    const presence = new Map<string, Map<TeamId, number>>();
    for (const zone of this.domination.zones) {
      const center = this.zoneCenters.get(zone.id);
      if (!center) continue;
      const counts = new Map<TeamId, number>();
      const countEntity = (pos: THREE.Vector3, team: TeamId) => {
        const dx = pos.x - center.x;
        const dz = pos.z - center.z;
        // 大半は軸1本で外れる(hypot は |dx|,|dz| を下回らない)
        if (Math.abs(dx) >= ZONE_RADIUS || Math.abs(dz) >= ZONE_RADIUS) return;
        if (Math.hypot(dx, dz) < ZONE_RADIUS && pos.y < center.y + 3) {
          counts.set(team, (counts.get(team) ?? 0) + 1);
        }
      };
      if (this.player.alive) countEntity(this.player.position, PLAYER_TEAM);
      for (const bot of this.bots) {
        if (bot.alive && countsAsPerson(bot)) countEntity(bot.getPositionInto(BOT_POS_SCRATCH), bot.team);
      }
      presence.set(zone.id, counts);
    }

    const points = this.domination.update(dt, presence, (zone, event) => {
      if (event === 'captured') {
        const mine = zone.owner === PLAYER_TEAM;
        this.announcements.push(mine ? `${zone.id}拠点を制圧した` : `${zone.id}拠点を奪われた`);
        if (mine) {
          this.sounds.capture();
          this.addUltCharge(ULT_ON_CAPTURE);
          // プレイヤー自身が圏内にいた制圧だけを個人成績に数える
          const center = this.zoneCenters.get(zone.id);
          if (
            center &&
            this.player.alive &&
            Math.hypot(this.player.position.x - center.x, this.player.position.z - center.z) <
              ZONE_RADIUS
          ) {
            this.playerCaptures += 1;
            this.scoreEvents.push({ label: '制圧', xp: 150 });
          }
        } else this.sounds.zoneLost();
      } else {
        this.announcements.push(`${zone.id}拠点が中立化された`);
        this.sounds.zoneLost();
      }
    });
    for (const [team, n] of points) this.scores.add(team, n);

    // リングの見た目を所有状態に同期する
    for (const zone of this.domination.zones) {
      const ring = this.zoneRings.get(zone.id);
      if (!ring) continue;
      const { material } = ring;
      material.color.setHex(this.zoneColor(zone.owner));
      this.zoneFlags.get(zone.id)?.setColor(this.zoneColor(zone.owner));
      material.opacity = zone.contested || zone.capturingTeam !== null ? 0.95 : 0.65;
    }
  }

  /** 画面が開いた瞬間に1回だけ。銃を起こして槓桿を引き、仲間が合図する。入力も撃てる時期も待たせない */
  beginOpening(): void {
    this.signalIn = 0.15;
    for (const mate of this.squad) {
      const to = runOutTo(mate.position, this.player.position, this.player.yaw, (from, dir, max) => this.openWay(from, dir, max));
      mate.escortWaypoints = [to];
      if (!mate.mind) continue;
      // 最初の1手を「プレイヤーに付いていく」で始めさせない。走り出しの間は目的の割り当ても待たせる
      Object.assign(mate.mind.goal, { kind: 'route', x: to.x, z: to.z, r: 3 });
      mate.mind.orderAt = SQUAD_RUN_S;
    }
    if (this.settings.reduceMotion) return;
    const plan = this.viewModel.ready();
    if (plan) this.sounds.reload(plan.seconds * 1000, plan.cues, weaponSound(this.activeWeapon.def).family);
  }

  private tickOpening(dt: number): void {
    this.signalIn -= dt;
    if (this.signalIn > 0) return;
    const pipeline = this.enemyAssetPipeline;
    const mates = this.modeDef.teamBased ? this.bots.filter((b) => b.team === PLAYER_TEAM && b.hasExternalVisual) : [];
    const mate = pipeline && pickSignaller(this.player.eyePosition, this.player.yaw, mates);
    if (mate) pipeline.signal(mate.uid, this.player.eyePosition);
    // 別の方を向いていたら、3秒までは待って選び直す
    this.signalIn = mate || !pipeline || mates.length === 0 || this.elapsed > 3 ? Infinity : 0.25;
  }

  /** 走り出しの行き先を外して、いつもの判断に任せる */
  private releaseSquad(): void {
    for (const mate of this.squad) mate.escortWaypoints = null;
    if (this.elapsed > SQUAD_LEAD_S) this.squad.length = 0;
  }

  // 固定60Hzで呼ばれるゲームロジック本体
  update(dt: number): void {
    if (this.over) {
      this.closingS -= dt;
      // R56 W3 #2: キルカム trailing window(over後もFK_WIN_POST秒間だけelapsed/
      // killcam.tickRecordを継続)。主経路は tickKillcamTrailing() へ移設済み
      // (main.ts が mode==='playing'&&over 検出の次フレームで mode を'finalkillcam'へ
      // 切り替え、以後 update() を呼ばなくなるため、この分岐は定常フレームレートでは
      // 実質到達しない=旧来は死コードだった)。update() が万一呼ばれるケースに備えた
      // 保険としてロジックはそのまま残す(tickKillcamTrailing と同一条件)。
      if (
        this.config.mode !== 'zombie' &&
        this.killcam.killElapsed !== -Infinity &&
        this.elapsed <= this.killcam.killElapsed + FK_WIN_POST
      ) {
        this.elapsed += dt;
        this.killcam.tickRecord(this.elapsed);
      }
      return;
    }
    this.elapsed += dt;
    if (this.signalIn < Infinity) this.tickOpening(dt);
    if (this.squad.length > 0 && this.elapsed > SQUAD_RUN_S) this.releaseSquad();
    this.finale?.watch();
    this.tracker.tick(dt);
    // ゾンビは「ダウンするまで無限ウェーブ」。共通試合タイマーで強制終了させない(致命バグ回避)。
    // over は zombieMelee のプレイヤー死亡でのみ立てる(handleRespawns)。timeLeftはHUD非表示。
    // R53-W2 M2b: S&Dも SndRound が時間管理(live 90s/fuse 45s)のため共通タイマー対象外
    if (this.config.mode !== 'zombie' && this.config.mode !== 'snd') {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) {
        this.timeLeft = 0;
        // R14: 時間到達と同フレームに目的が達成される場合(extract/eliminate等)を敗北にしないよう、
        // 失敗確定の前にミッションを一度評価して勝利を拾う(updateMission自身が pending 以外で早期return)
        if (this.mission && this.story.missionOutcome === 'pending') this.story.updateMission(dt);
        // ミッションは時間到達で勝敗確定: survive/defend は勝利、その他の目的は時間切れ=失敗
        if (this.mission && this.story.missionOutcome === 'pending') {
          const k = this.mission.objective.kind;
          // 護衛は対象が残っていれば勝ち(経過秒の丸め誤差で届かないことがある)
          this.story.missionOutcome = k === 'survive' || k === 'defend' || this.story.escortBot?.alive ? 'won' : 'lost';
        }
        this.over = true;
        return;
      }
    }

    // ③ 期限切れ発砲ブリップの削除(1秒経過。先頭から順に古い順なので前方trimのみ)
    if (this._fireBlips.length > 0) {
      const cutoff = this.elapsed - 1.0;
      let trimEnd = 0;
      while (trimEnd < this._fireBlips.length && (this._fireBlips[trimEnd]?.spawnedAt ?? 0) < cutoff) {
        trimEnd++;
      }
      if (trimEnd > 0) this._fireBlips.splice(0, trimEnd);
    }
    this.meleeCooldown = Math.max(0, this.meleeCooldown - dt);
    this.whiteout = Math.max(0, this.whiteout - dt / 3.2);
    // R45a: リロードキルビット減衰
    if (this.reloadKillTimer > 0) {
      this.reloadKillTimer = Math.max(0, this.reloadKillTimer - dt);
      if (this.reloadKillTimer <= 0) this.reloadKillBit = false;
    }

    // 瀕死(HP25%未満)で心音が鳴り、HPが低いほど速くなる
    const hpRatio = this.player.hp / this.player.maxHp;
    if (this.player.alive && hpRatio > 0 && hpRatio < 0.25) {
      this.heartbeatTimer -= dt;
      if (this.heartbeatTimer <= 0) {
        this.sounds.heartbeat();
        this.heartbeatTimer = 0.48 + (hpRatio / 0.25) * (0.9 - 0.48);
      }
    } else {
      this.heartbeatTimer = 0;
    }

    this.updateUltimate(dt);
    const weapon = this.activeWeapon;

    // ADS: ホールドまたはトグル(アクセシビリティ設定)。RC-XD操縦中は右クリックをキャンセルに使うためADS無効
    if (!this.rcxdActive && this.settings.adsToggle && this.input.adsPressed()) {
      this.adsLatch = !this.adsLatch;
    }
    const wantAds = !this.rcxdActive && (this.settings.adsToggle ? this.adsLatch : this.input.adsDown());

    // しゃがみ: ホールドまたはトグル(アクセシビリティ設定)。
    // wasPressedは消費型なので1回だけ読む
    const crouchPressed = this.input.wasPressed('crouch');
    // 素手で空中の「しゃがみ」はダイブスラム入力なので、しゃがみトグルを反転させない
    // (着地後に意図せずしゃがみ固定になる干渉を防ぐ)
    const slamIntent = weapon.def.id === 'fists' && !this.player.grounded;
    if (this.settings.crouchToggle && crouchPressed && !slamIntent) {
      this.crouchLatch = !this.crouchLatch;
    }
    const daggers = weapon.def.shape === 'fists';
    this.readTrigger(dt, weapon, daggers);
    // キーのデジタル±1とゲームパッドのアナログ量をORブレンド(-1..1へクランプ)
    // RC-XD操縦中はWASDをRC車体へ横取りするためプレイヤー移動を0化する
    const moveInput = {
      x: this.rcxdActive ? 0 : clampUnit(
        this.input.gpMoveX + (this.input.isDown('right') ? 1 : 0) - (this.input.isDown('left') ? 1 : 0),
      ),
      z: this.rcxdActive ? 0 : clampUnit(
        this.input.gpMoveZ + (this.input.isDown('forward') ? 1 : 0) - (this.input.isDown('back') ? 1 : 0),
      ),
      jumpPressed: this.rcxdActive ? false : this.input.wasPressed('jump'),
      crouch: this.rcxdActive ? false : (this.settings.crouchToggle ? this.crouchLatch : this.input.isDown('crouch')),
      crouchPressed: this.rcxdActive ? false : crouchPressed,
      sprint: this.rcxdActive || this.sprintBackS > 0 ? false : this.input.isDown('sprint'),
      lean: this.rcxdActive ? 0 : (this.config.mode === 'zombie' || this.nearCarePackage()
        ? -(this.input.isDown('leanleft') ? 1 : 0)
        : (this.input.isDown('leanright') ? 1 : 0) - (this.input.isDown('leanleft') ? 1 : 0)),
    };
    this.player.update(dt, moveInput, weapon.adsProgress, this.sounds);
    // 目の前の壁までの距離。銃を引く見た目だけに使うので、3刻みに1回でよい
    if ((this.wallProbeTick = (this.wallProbeTick + 1) % 3) === 0) {
      const wall = this.castRay(this.player.eyePosition, this.cameraForward(), 1.6, this.player.body, (c) => this.tags.get(c.handle)?.kind === 'world');
      this.wallDistance = wall ? hitToi(wall) : Infinity;
    }
    // 移動由来のカメラシェイク(着地・ブースト)+ビューモデルの着地インパルス
    if (this.player.landImpact > 6) {
      // 普通の着地は細かい揺れではなく、膝で受ける沈みで見せる
      this.addShake(Math.min(0.5, Math.max(0, this.player.landImpact - 7) * 0.05));
      this.landNod.punch(-Math.min(0.05, this.player.landImpact * 0.0028));
      this.viewModel.applyLandBob(Math.min(1, this.player.landImpact / 18));
      // R44a: 着地衝撃エフェクト
      if (!this.killcamCamActive) {
        this.effects.landingShockwave(
          new THREE.Vector3(this.player.position.x, this.player.position.y - PLAYER_FEET_OFFSET, this.player.position.z),
          Math.min(1, this.player.landImpact / 24),
          this.settings.reduceMotion,
          this.stageSurfaceFloor,
        );
      }
    }
    if (this.player.justBoosted) this.addShake(0.12);
    // ── R44a/R45a: 状態遷移検出 ──
    {
      const nowSliding = this.player.sliding;
      const nowWallRunning = this.player.wallRunning;
      const nowGrounded = this.player.grounded;
      if (this.prevSliding && !nowSliding && !this.killcamCamActive) this.tracker.onSlideEnd();
      if (this.prevWallRunning && !nowWallRunning && !this.killcamCamActive) this.tracker.onWallRunEnd();
      if (!this.prevGrounded && nowGrounded && !this.killcamCamActive) this.tracker.onLand();
      this.prevSliding = nowSliding;
      this.prevWallRunning = nowWallRunning;
      this.prevGrounded = nowGrounded;
    }
    // ── R44a: スライドスパーク(10Hz) ──
    if (this.player.sliding && this.player.alive && !this.killcamCamActive) {
      this.slideSparksTimer -= dt;
      if (this.slideSparksTimer <= 0) {
        this.slideSparksTimer = 0.10;
        const slideDir = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
        this.effects.slideSparks(
          new THREE.Vector3(this.player.position.x, this.player.position.y - PLAYER_FEET_OFFSET, this.player.position.z),
          slideDir, this.settings.reduceMotion, this.stageSurfaceFloor,
        );
      }
    } else {
      this.slideSparksTimer = 0;
    }
    // ── R44a: 壁走りスパーク(8Hz) ──
    if (this.player.wallRunning && this.player.alive && !this.killcamCamActive) {
      this.wallRunSparksTimer -= dt;
      if (this.wallRunSparksTimer <= 0) {
        this.wallRunSparksTimer = 0.125;
        const wallNormal = new THREE.Vector3(Math.cos(this.player.yaw), 0, Math.sin(this.player.yaw));
        this.effects.wallRunSparks(this.player.position.clone(), wallNormal, this.settings.reduceMotion);
      }
    } else {
      this.wallRunSparksTimer = 0;
    }
    // ── R45a: プレイヤー足音 ──
    if (this.player.alive && this.player.grounded && !this.player.sliding && !this.killcamCamActive) {
      const pSpeed = this.player.sprinting ? 1.0 : this.player.crouching ? 0.3 : 0.6;
      const pInterval = this.player.sprinting ? 0.28 : this.player.crouching ? 0.6 : 0.40;
      const pMoving = Math.abs(moveInput.x) > 0.05 || Math.abs(moveInput.z) > 0.05;
      if (pMoving) {
        this.playerFootstepTimer -= dt;
        if (this.playerFootstepTimer <= 0) {
          this.playerFootstepTimer = pInterval;
          const fVariant: 'dark' | 'raitei' | undefined =
            this.darkEmperorTimer > 0 ? 'dark' : this.raiteiMode ? 'raitei' : undefined;
          this.sounds.footstep(pSpeed, false, fVariant);
        }
      } else {
        this.playerFootstepTimer = 0;
      }
    } else {
      this.playerFootstepTimer = 0;
    }

    this.handleWeaponSwitch();
    this.handleMelee();
    if (this.config.mode === 'zombie') this.zombie.handleZombieInteract();
    this.handleGrenadeInput(dt);

    // ── 素手(武器なし)の技: コンボ窓の減衰と、空中しゃがみ→ダイブスラム ──
    this.punchWindowS = Math.max(0, this.punchWindowS - dt);
    this.slamCooldownS = Math.max(0, this.slamCooldownS - dt);
    this.blinkCooldownS = Math.max(0, this.blinkCooldownS - dt);
    const fists = weapon.def.id === 'fists';
    if (
      fists &&
      crouchPressed &&
      !this.player.grounded &&
      !this.slamPending &&
      this.slamCooldownS <= 0 &&
      this.player.alive &&
      this.player.forceDive() // 実際に降下を開始できた時だけ装填
    ) {
      this.slamPending = true;
      this.slamStartY = this.player.position.y;
      this.sounds.punchWhoosh(); // 降下開始の風切り
    }
    // 着地はplayer側のdiveLandedを1回だけ消費。ジャンプでキャンセルした降下・
    // 奈落リスポーン・死亡では発火しない(接地/死亡で装填だけ静かに解除)
    const dived = this.player.consumeDiveLanded();
    if (this.slamPending && (dived || this.player.grounded || !this.player.alive)) {
      if (dived && this.player.alive && this.activeWeapon.def.id === 'fists') {
        this.doDiveSlam();
        this.slamCooldownS = 0.15; // 神化仕様: ほぼ連発可(装填の空白のみ残す)
      }
      this.slamPending = false;
    }

    // クナイは走りながら振れる
    const sprintBlocksFire = this.sprintOutS > 0 || (this.player.sprinting && !daggers);
    const wantsShot = this.triggerDown() || this.fireWishS > 0;
    // 引き金の予約が残っていると、倒れた後や RC-XD の操縦中に銃が勝手に鳴る
    if (!this.player.alive || this.rcxdActive) weapon.dropTrigger();
    this.prevMagAmmo = weapon.magazine.rounds; // R45a: 発射直前残弾キャプチャ
    const events = weapon.update(
      dt * 1000,
      {
        trigger: wantsShot && this.player.alive && !sprintBlocksFire && !this.cooking && !this.rcxdActive && !this.exoticHoldFireCharging && this.shuraRampageTimer <= 0, // V37: 溜め中・乱射中の空撃ち弾薬消費を止める
        ads: wantAds && this.player.alive && !this.cooking && !this.rcxdActive,
        reloadPressed: !this.rcxdActive && this.input.wasPressed('reload'),
      },
      {
        moveFactor: this.player.moveFactor,
        airborne: !this.player.grounded,
        crouched: this.player.crouching,
        sliding: this.player.sliding,
        wallRunning: this.player.wallRunning,
      },
    );
    for (const event of events) {
      if (event.type === 'fired') {
        this.fireWishS = 0;
        // 素手(クナイ): 弾を出さず斬撃へ差し替える。
        // ADS(右クリック)構え中の左クリック=ブリンク斬撃(短距離テレポート斬り)。
        // それ以外は薙ぎ払いコンボ(空中しゃがみ=ダイブスラム / スライド中=スライドキック)。
        if (weapon.def.id === 'fists') {
          if (weapon.adsProgress > 0.5 && this.blinkCooldownS <= 0) {
            this.doBlinkStrike();
          } else if (!this.isCharging) {
            // isCharging=true 中は doPunch をスキップ(updateChargeAttack が管理)
            this.doPunch();
          }
          continue;
        }
        // ロケットランチャー: ヒットスキャン無し。弾体エンティティを発射して終わり。
        if (weapon.def.class === 'launcher') {
          // 反動は弾を出した後に乗せる(先に乗せると、この弾が照準より上へ飛ぶ)。以下の分岐も同じ
          this.fireRocket();
          this.kickView(event.recoil);
          this.viewModel.fire(false);
          this.shotAftermath(weapon.def);
          this.sounds.rocketLaunch();
          this.alertBots(ALERT_RADIUS);
          continue;
        }
        // ── R33 特殊武器分岐 ──
        if (weapon.def.special === 'fan') {
          if (this.exoticHoldFireCharging) { continue; }
          this.fireFanShot(event.spreadRad);
          this.kickView(event.recoil);
          this.viewModel.fire(false);
          this.addShake(0.04 * (1 - 0.6 * weapon.adsProgress));
          this.sounds.fanWhoosh();
          this.alertBots(ALERT_RADIUS);
          continue;
        }
        if (weapon.def.special === 'staff') {
          this.fireStaffBolt();
          this.kickView(event.recoil);
          this.viewModel.fire(false);
          this.addShake(0.07);
          this.sounds.staffFire(); // 配線: 専用の雷放出音へ置換(汎用shot(dmr)を廃止)
          this.alertBots(ALERT_RADIUS);
          continue;
        }
        if (weapon.def.special === 'beam') {
          if (this.exoticHoldFireCharging) { continue; }
          this.fireBeam(event.spreadRad);
          this.kickView(event.recoil);
          this.viewModel.fire(false);
          this.addShake(0.06);
          this.sounds.beamFire();
          this.alertBots(ALERT_RADIUS);
          continue;
        }
        if (weapon.def.special === 'minigun') {
          if (this.shuraRampageTimer > 0) { continue; }
          if (this.minigunCurrentRpm >= 400) {
            const prob = this.minigunCurrentRpm / weapon.def.rpm;
            if (Math.random() < prob) {
              this.fireShot(event.spreadRad);
              this.kickView(event.recoil, 0.3);
              this.viewModel.fire(false);
              this.shotAftermath(weapon.def);
              this.sounds.shot(weapon.def.soundProfile, { weapon: weaponSound(weapon.def), ammoLeft: weapon.magazine.rounds });
            } else {
              // F2: 確率ゲートで発射しなかったfireイベントの弾を返却(無音消費の根治)
              weapon.magazine.rounds = refundRound(weapon.magazine.rounds, weapon.magazine.capacity);
            }
            this.alertBots(ALERT_RADIUS);
          } else {
            // F2: スピンアップ中(<400rpm)は発砲しないのに弾だけ減っていた。返却する
            weapon.magazine.rounds = refundRound(weapon.magazine.rounds, weapon.magazine.capacity);
          }
          continue;
        }
        if (weapon.def.special === 'shuriken') {
          if (this.exoticHoldFireCharging) { continue; }
          // F8: hitscanの着弾点までで手裏剣discの飛行を打ち切る(命中後の貫通飛翔を防ぐ)
          const discHit = this.fireShot(event.spreadRad);
          this.fireShurikenDisc(discHit);
          this.kickView(event.recoil);
          this.viewModel.fire(false);
          this.sounds.shurikenThrow();
          this.alertBots(ALERT_RADIUS_SUPPRESSED);
          continue;
        }
        if (weapon.def.special === 'bow') {
          if (weapon.adsProgress > 0.3) {
            // ADS保持: チャージ開始
            this.bowCharging = true;
            this.bowChargeTimer = 0;
            this.bowChargeTickTimer = 0;
            this.viewModel.setBowCharge(0);
          } else {
            // 即時弱射(ノーチャージ)
            this.fireBowArrow(0);
            this.kickView(event.recoil);
            this.viewModel.fire(false);
            this.sounds.bowRelease();
            this.alertBots(ALERT_RADIUS_SUPPRESSED);
          }
          continue;
        }
        if (weapon.def.id === 'gouen-musket' && this.exoticHoldFireCharging) { continue; }
        this.fireShot(event.spreadRad);
        this.kickView(event.recoil);
        this.viewModel.fire(weapon.def.scope === true);
        this.shotAftermath(weapon.def);
        if (weapon.def.suppressed) this.sounds.shotSuppressed(weapon.def.soundProfile);
        else this.sounds.shot(weapon.def.soundProfile, { weapon: weaponSound(weapon.def), ammoLeft: weapon.magazine.rounds });
        if (weapon.def.scope === true) this.sounds.bolt(); // ボルト操作の2段音
        this.alertBots(weapon.def.suppressed ? ALERT_RADIUS_SUPPRESSED : ALERT_RADIUS);
      } else if (event.type === 'reload-start') {
        this.story.reloads += 1;
        this.sounds.reload(event.durationMs, this.viewModel.reloadCues(event.kind === 'empty'), weaponSound(weapon.def).family);
        // F5: リロード開始で弓チャージを確実に解除(チャージ表示/引き絞りの残留を防ぐ)
        this.bowCharging = false;
        this.bowChargeTimer = 0;
        this.viewModel.setBowCharge(0);
      } else if (event.type === 'reload-finish') {
        // R45a: リロード完了
        this.reloadKillBit = true;
        this.reloadKillTimer = 1.5;
        this.tracker.onReloadDone();
      } else if (event.type === 'dryfire') {
        this.sounds.dryfire();
        this.viewModel.dryFire();
      }
    }
    this.updateShells(dt);

    // ── R33 月光弓チャージ更新 ──
    if (this.bowCharging && !this.player.alive) {
      // 死体から矢が出ないように、溜めは死亡で捨てる
      this.bowCharging = false;
      this.bowChargeTimer = 0;
      this.viewModel.setBowCharge(0);
    }
    if (this.bowCharging && this.activeWeapon.def.special === 'bow') {
      this.bowChargeTimer = Math.min(1.2, this.bowChargeTimer + dt);
      this.viewModel.setBowCharge(this.bowChargeTimer / 1.2);
      this.bowChargeTickTimer -= dt;
      if (this.bowChargeTickTimer <= 0 && !this.settings.reduceMotion) {
        this.bowChargeTickTimer = 0.18;
        this.sounds.bowStringTension(this.bowChargeTimer / 1.2);
        // R44a: 月光弓チャージフェーズエフェクト
        if (!this.killcamCamActive) {
          this.effects.gekkouMoonPhaseCharge(
            this.player.eyePosition.clone(),
            this.bowChargeTimer / 1.2,
            this.settings.reduceMotion,
          );
        }
      }
      if (!this.input.fireDown()) {
        // trigger離し → 発射
        const charge = this.bowChargeTimer;
        this.fireBowArrow(charge);
        this.viewModel.fire(weapon.def.scope === true);
        this.sounds.bowRelease();
        this.alertBots(ALERT_RADIUS_SUPPRESSED);
        this.bowCharging = false;
        this.bowChargeTimer = 0;
        this.viewModel.setBowCharge(0);
      } else if (this.bowChargeTimer >= 1.2) {
        // 最大チャージ到達: 満月の矢(charge special)
        this.fireGekkouFullMoon();
        this.bowCharging = false;
        this.bowChargeTimer = 0;
        this.viewModel.setBowCharge(0);
      }
    }
    // ── R33 天雷杖チャージ(ADS時間でaoeRadius拡大) ──
    if (weapon.def.special === 'staff') {
      const adsHeld = weapon.adsProgress > 0.3;
      this.staffChargeTimer = adsHeld
        ? Math.min(0.8, this.staffChargeTimer + dt)
        : Math.max(0, this.staffChargeTimer - dt * 2);
      this.viewModel.setStaffCharge(this.staffChargeTimer / 0.8);
      this.viewModel.setExoticCharge('tenrai-staff', this.staffChargeTimer / 0.8);
      // F7: チャージ中に0.15s周期でstaffChargeTick音
      if (adsHeld && this.staffChargeTimer > 0) {
        this.staffChargeTickTimer -= dt;
        if (this.staffChargeTickTimer <= 0) {
          this.staffChargeTickTimer = 0.15;
          this.sounds.staffChargeTick(this.staffChargeTimer / 0.8);
        }
        // 最大チャージ(0.8s)到達: 天罰(charge special)
        if (this.staffChargeTimer >= 0.8 && !this.tenraiMaxChargeFired) {
          this.tenraiMaxChargeFired = true;
          this.fireTenraiTenbatsu();
        }
      } else {
        this.staffChargeTickTimer = 0;
        this.tenraiMaxChargeFired = false;
      }
    } else {
      this.staffChargeTimer = 0;
      this.staffChargeTickTimer = 0;
    }
    // ── R33 修羅スピンアップ/ダウン ──
    if (weapon.def.special === 'minigun') {
      const triggerHeld = this.triggerDown() && this.player.alive && !this.player.sprinting;
      // R59①: スピン維持猶予を配線(minigunNextRpm 第4引数、R54-F8' E2で設計済み・未配線だった)。
      // 離した直後0.8sはRPMを保留=指切り/リロード確認で回転を失わない「本物のミニガン」挙動
      this.minigunSinceReleasedS = triggerHeld ? 0 : this.minigunSinceReleasedS + dt;
      const prevRpm = this.minigunCurrentRpm;
      this.minigunCurrentRpm = minigunNextRpm(
        this.minigunCurrentRpm,
        dt,
        triggerHeld,
        this.minigunSinceReleasedS,
      );
      this.viewModel.setMinigunSpin(this.minigunCurrentRpm / 1800);
      if (prevRpm < 50 && this.minigunCurrentRpm >= 50 && !this.minigunSpinWasActive) {
        this.sounds.minigunSpin(true);
        this.minigunSpinWasActive = true;
      }
      if (!triggerHeld && this.minigunSpinWasActive && this.minigunCurrentRpm < 50) {
        this.minigunSpinWasActive = false;
        this.sounds.minigunSpin(false);
      }
    } else if (this.minigunCurrentRpm > 0) {
      // 武器切替中は猶予なしで即減衰(従来挙動)。猶予状態も破棄して持ち帰りを防ぐ
      this.minigunSinceReleasedS = Infinity;
      this.minigunCurrentRpm = minigunNextRpm(this.minigunCurrentRpm, dt, false);
      this.viewModel.setMinigunSpin(this.minigunCurrentRpm / 1800);
      // F6: 切替後スピンダウン完了時に音/フラグを同期
      if (this.minigunSpinWasActive && this.minigunCurrentRpm < 50) {
        this.minigunSpinWasActive = false;
        this.sounds.minigunSpin(false);
      }
    }

    // スコープの揺れ(視覚のみ・弾道は汚さない)と息止めメーター。
    // 揺れはオーバーレイのフレーム視差に使い、ピン留めの照準点は常に真。
    const scopedNow = weapon.def.scope === true && weapon.adsProgress > 0.5 && this.player.alive;
    // ADS開始からの経過(クイックスコープの無揺れ/スナップ窓に使う)。非スコープでリセット
    if (scopedNow) {
      this.adsEntryElapsed += dt;
    } else {
      this.adsEntryElapsed = 0;
      this.snapPulseDone = false;
    }
    const holding = scopedNow && this.input.isDown('holdBreath');
    const breath = breathStep(this.breathMeter, dt, holding);
    this.breathMeter = breath.meter;
    const wasSteady = this.breathSteady;
    this.breathSteady = breath.steady;
    // 覗き込み直後の約0.37sは揺れ0(クイックスコープの特権)。息止め中も0。それ以外は
    // 通常揺れで、息切れ(meter===0)では倍化して「止めすぎの罰」を見せる(全て視覚専用)
    const base = scopedNow && !this.settings.reduceMotion && !this.breathSteady ? SWAY_AMP_DEG : 0;
    const amp = this.adsEntryElapsed < 0.37 ? 0 : swayAmp(this.breathMeter, base);
    this.scopeSway = lissajousSway(this.elapsed, amp);
    if (this.breathSteady && !wasSteady) this.sounds.holdBreath();
    // scope-inの2段オーディオ: 50%で構え上げ、85%でレンズを目へ押し当てるスナップ音
    const scopeProg = weapon.def.scope ? weapon.adsProgress : 0;
    if (this.prevScopeProgress < 0.5 && scopeProg >= 0.5) this.sounds.scopeIn();
    if (this.prevScopeProgress < 0.85 && scopeProg >= 0.85) this.sounds.lensSnap();
    // 覗き込み開始時刻を記録(クイックスコープ=覗いてすぐ撃つ、の判定に使う)
    if (this.prevScopeProgress <= 0.02 && scopeProg > 0.02) this.lastAdsStartMs = performance.now();
    this.prevScopeProgress = scopeProg;
    // 覗かない照準の構えと解き(途中で戻しても鳴り続けないよう、上下で閾値を分ける)
    if (!weapon.def.scope) {
      if (!this.adsRustled && weapon.adsProgress > 0.35) {
        this.adsRustled = true;
        this.sounds.adsRustle(true);
      } else if (this.adsRustled && weapon.adsProgress < 0.2) {
        this.adsRustled = false;
        this.sounds.adsRustle(false);
      }
    }

    this.updateGrenades(dt);
    this.updateRockets(dt);
    this.updateBowProjectiles(dt);
    this.updateStaffProjectiles(dt);
    this.updateShurikenDiscs(dt);
    this.updateFirePatches(dt);
    if (this.smokeZones.length > 0) {
      this.smokeZones = this.smokeZones.filter((zone) => zone.until > this.elapsed);
    }
    this.updateZones(dt);
    this.updateHardpoint(dt);
    this.updateKillConfirm(dt);

    if (!this.player.alive && this.killcamTimer > 0) this.killcamTimer -= dt;
    // 遷移黒幕/突入フラッシュは死亡ゲート外で無条件減衰(リスポーン後の黒画面固着を防ぐ)
    this.deathVeil = Math.max(0, this.deathVeil - dt * 4);
    this.killcamFlash = Math.max(0, this.killcamFlash - dt * 5.5);
    this.zombie.zombieReviveFlash = Math.max(0, this.zombie.zombieReviveFlash - dt * 2.5);
    // キルカメラのカメラ姿勢を固定dtで前進(時間前進はここ1箇所に集約=冪等)
    this.advanceKillcam(dt);

    // BO2 スコアストリーク: UAV/HK/LS/Turret は死亡中も進行(タイマー凍結防止)。
    // 入力受付(発動キー)は updateStreaks 内で alive ゲート済み。
    if (this.config.mode !== 'zombie') {
      this.updateStreaks(dt);
    }
    this.updateWindShuriken(dt);
    this.updateLightningBeast(dt);
    this.updateDarkEmperor(dt);
    this.updateKokuraitei(dt); // R33 黒雷帝 ambient pack
    this.updateChargeAttack(dt);
    this.updateExoticHoldFireCharge(dt);
    this.updateShuraCharge(dt);
    this.updateBanjinKagemai(dt);
    this.updateGekkouMoon(dt);
    this.updateShuraKourin(dt);
    this.updateShinkirouKyozou(dt);
    this.updateRaiteiChargeStrikes();
    this.updateGeppaRaigou(dt);
    this.updateGokuraiZetsumetsu(dt);
    this.updateDarkSlashWaves(dt);
    this.updateShingetsu(dt);
    this.updateBots(dt);
    this.physics.step();
    // 次の step まで位置は変わらない。ここで1回だけ読んで、以降の参照をすべて控えで済ませる
    this.player.holdPosition();
    for (const bot of this.bots) bot.holdPosition();
    this.trackEye();
    this.syncCamera();
    this.handleRespawns();
    // ★1 影LOD(全モード): プレイヤー最近接8体のみcastShadow=true。
    // mapSize churnを避けるため0.25s周期トグル(旧: ゾンビモード限定運用を一般化)
    this.botShadowLodTimer -= dt;
    if (this.botShadowLodTimer <= 0) {
      this.updateBotShadowLOD();
      // R51-4e: 群衆ランクも同じ0.25s周期に相乗り(ゾンビモードのみ意味を持つ)
      if (this.config.mode === 'zombie') this.zombie.updateZombieHordeRank();
      this.botShadowLodTimer = 0.25;
    }
    if (this.config.mode === 'zombie') this.zombie.updateZombieDirector(dt);
    if (this.config.mode === 'training') this.trainingRange.update(dt);
    if (this.config.mode === 'zombie') {
      this.zombie.updateZombieShopProximity();
      this.zombie.updateZombieBoxAnim(dt);
      this.zombie.updateZombiePowerUps(dt);
      this.zombie.updateMiasmaClouds(dt);
    }

    // ファイナルキルカム: 3 tick ごと 20 Hz でキーフレームをリングバッファへ記録
    if (this.config.mode !== 'zombie') {
      this.killcam.tickRecord(this.elapsed);
    }

    // プレイヤー死亡の立ち下がりでメダル連続系をリセット(復讐対象=直近のkiller)
    if (this.lastAlive && !this.player.alive) {
      this.tracker.onPlayerDeath(this.killer?.uid ?? null);
      // クイックリバイブ: ゾンビモードでチャージがあれば即その場復活
      // (position はカプセル中心。respawnAt は足元座標を期待するため足元へ変換して
      // 「その場」復活させる=中心のまま渡すと約1m浮いた位置に湧いて落下する)
      if (this.config.mode === 'zombie' && this.zombie.zombieQuickReviveCharges > 0) {
        this.zombie.zombieQuickReviveCharges -= 1;
        this.zombie.zombieRevivePlayerInPlace('自己復活');
      } else if (this.config.mode === 'zombie' && this.zombie.zombieCharmReviveAvailable) {
        // R53-W2: revive charm(不屈の守り札) — quick-reviveが尽きている場合のみのフォールバック
        this.zombie.zombieCharmReviveAvailable = false;
        this.zombie.zombieRevivePlayerInPlace('守り札の加護で復活！');
      }
    }
    this.lastAlive = this.player.alive;

    if (this.mission) {
      // ミッションは目的達成/失敗で終了(先取スコアは無効)
      this.story.updateMission(dt);
      if (this.story.missionOutcome !== 'pending') this.over = true;
    } else if (this.config.mode === 'snd') {
      // R53-W2 M2b: S&Dはラウンド機(snd.ts)が時間と勝敗を管理(先取スコアは無効)
      this.story.updateSnd(dt);
    } else if (this.scores.winner() !== null) {
      // 先取スコア到達で試合終了
      this.over = true;
    }

    // 動的BGMの交戦度: 視認交戦+被弾トラウマ+低HPで高まる
    let heat = this.aimAssistEngaged ? 0.4 : 0;
    heat += Math.min(1, this.shakeTrauma) * 0.3;
    heat += Math.min(1, 1 - this.player.hp / this.player.maxHp) * 0.3;
    // ゾンビ: ラウンドが進むほど恐怖から高揚へ。最低でも 0.2+round/12 の底上げで常時緊張感を出す
    if (this.config.mode === 'zombie') heat = Math.max(heat, 0.2 + this.zombie.zombieRound / 12);
    this.uiHeat = Math.min(1, heat); // R53-W3 M3: MK.III Adaptive HUDへ露出(snapshot.uiHeat)
    this.sounds.setCombatHeat(this.uiHeat);
    // R53-W3 M3: ゾンビ群InstancedMeshへ姿勢を反映(tick末尾=全bot更新後に1回)
    this.zombie.feedZombieCrowd();
    // R54-W1 F4: humanoid群InstancedMeshも同タイミングで自己修復+姿勢反映
    this.feedHumanoidCrowd();
    this.enemyAssetPipeline?.update(dt);
    this.zombieHorde?.update(dt, this.bots);
    // `?stageaudit` のステージ証跡だけ、個体rigと両Crowdの描画を隠す。
    // 各更新がvisibilityを正規状態へ戻すため、tick末尾で再適用する。
    this.applyStageAuditBotVisibility();
    // 瀕死の聴覚こもり(差分ガードはSoundKit側。死亡中は解除して観戦を明瞭に)
    this.sounds.setHealthState(this.player.alive ? this.player.hp / this.player.maxHp : 1);
  }

  // R54-W1 F4: humanoid群InstancedMeshの自己修復ループ+姿勢feed(tick末尾に1回)。
  // eligible = 生存 && humanoid && normal/elite && 影キャスター(最近接8体)でない
  // && FKキルカム非再生。死亡/FK開始/影昇格のどの遷移でも同フレームでObject3D経路へ
  // 収束する(死亡FX・FkPose API・articulated影は全て個体rig前提のまま無改修)。
  private readonly humanoidPoseScratch: HumanoidCrowdPose = {
    x: 0, y: 0, z: 0, rigLiftY: 0, heading: 0, walkPhase: 0, walkAmp: 0,
    anim: 0, flinch: 0, glow: 0, elite: false, colorHex: 0xffffff, visible: false,
  };
  private feedHumanoidCrowd(): void {
    const crowd = this.humanoidCrowd;
    if (!crowd) return;
    const swapOutAll = this.killcam.playing || this.over;
    for (const b of this.bots) {
      const eligible =
        !swapOutAll &&
        b.alive &&
        b.kind === 'humanoid' &&
        (b.tier === 'normal' || b.tier === 'elite') &&
        !b.hasExternalVisual &&
        b.tuning.scale === 1 && // 巨躯(group.scale拡大)はcompose式がscale非対応=個体経路
        !b.shadowCasting;
      if (b.crowdSlot >= 0 && !eligible) {
        crowd.release(b.crowdSlot);
        b.setCrowdSlot(-1);
      } else if (b.crowdSlot < 0 && eligible) {
        b.setCrowdSlot(crowd.acquire()); // 満杯なら-1=個体経路のまま(次tickで再試行)
      }
      if (b.crowdSlot >= 0) {
        b.getHumanoidCrowdPose(this.humanoidPoseScratch);
        crowd.pose(b.crowdSlot, this.humanoidPoseScratch);
      }
    }
    crowd.commit();
  }

  // R54-W1 F4: over遷移(タイムアップ経路はupdate()が早期returnしfeedが走らない)と
  // FKキルカム再生開始を確実に拾うための全解放。idempotent(全slot=-1なら何もしない)
  private releaseHumanoidCrowdAll(): void {
    const crowd = this.humanoidCrowd;
    if (!crowd) return;
    let changed = false;
    for (const b of this.bots) {
      if (b.crowdSlot >= 0) {
        crowd.release(b.crowdSlot);
        b.setCrowdSlot(-1);
        changed = true;
      }
    }
    if (changed) crowd.commit();
  }

  // 描画フレームごとの処理。視点操作はフレームレートに追従させる
  /** 決着の余韻が済み、キルカメラか結果へ移ってよいか */
  get closed(): boolean {
    return this.over && this.closingS <= 0;
  }

  frame(realDt: number, playing: boolean, ahead = 0): void {
    // 決着した瞬間から、だんだん時間を遅くする
    const dt = this.over && playing && !this.settings.reduceMotion
      ? realDt * Math.max(0.16, 1 - (1 - this.closingS / CLOSING_S) * 3.5)
      : realDt;
    // ④ ポーズ音対策: playing→paused 遷移で雷帝ハムを停止、paused→playing で復元
    if (this._prevFramePlaying && !playing) {
      // ゲームが一時停止: 雷帝ハムを消音
      if (this.raiteiMode || this.kokuraiteiMode) this.sounds.setLightningHum(false);
      // R33: 黒雷帝遠雷スケジューラをポーズ中は一時停止
      if (this.kokuraiteiMode) this.sounds.pauseKokuraiThunder();
    } else if (!this._prevFramePlaying && playing) {
      // ゲーム再開: 雷帝/黒雷帝中ならハムを再開
      if (this.raiteiMode || this.kokuraiteiMode) this.sounds.setLightningHum(true);
      // R33: 黒雷帝遠雷スケジューラをポーズ解除後に再開
      if (this.kokuraiteiMode) this.sounds.resumeKokuraiThunder();
    }
    this._prevFramePlaying = playing;

    // R54-W1 F4: over中はupdate()が早期returnしfeedが走らないため、ここで群slotを
    // 全解放して個体rig(Object3D)へ戻す。FKキルカムのFkPose適用/記録リプレイは
    // 個体rig前提なので、この解放が無いと群像が凍結表示+killerが不可視になる
    if (this.over) this.releaseHumanoidCrowdAll();
    if (this.over && playing) this.finale?.close(dt);

    if (playing && !this.over) {
      const weapon = this.activeWeapon;
      // ADS感度はズーム倍率に追従(焦点距離パリティ)+ユーザー倍率。高倍率スコープが速すぎない
      const adsScale = adsSensScale(
        this.settings.fov,
        weapon.def.adsFovScale,
        this.settings.adsSensMul,
        weapon.adsProgress,
      );
      let k = LOOK_BASE * this.settings.sensitivity * adsScale;
      // 既定はマウスを上へ動かすと上を向く。invertYで上下を入れ替える
      const pitchDir = this.settings.invertY ? 1 : -1;

      // エイムアシスト(R8: BO2準拠)。全武器適用・スローダウン主体・吸着は微量。
      // 「先にブレーキ(広円錐10°)、中心で微引き(狭円錐5°)」の2段構え。RAAは廃止。
      this.aimAssistEngaged = false;
      this.aimAssistTargetDir = null;
      const gp = this.input.lastDevice === 'gamepad';
      const assistActive =
        this.settings.aimAssist && this.player.alive && (weapon.adsProgress > 0.5 || gp);
      const target = assistActive ? this.aimAssistTarget(weapon.def.range) : null;
      // スローダウンと吸着の両方を同じgateで滑らかに立ち上げる(0.5境界での段差防止)
      const adsGate = THREE.MathUtils.smoothstep(weapon.adsProgress, 0.5, 1);
      const gate = Math.max(adsGate, gp ? HIP_GATE : 0);
      // クラス別倍率(拡散武器ほど弱い)とデバイス倍率(マウスは弱い摩擦だけ)
      const classMul = CLASS_AA_MUL[weapon.def.class];
      const deviceMul = gp ? 1 : MOUSE_AA_SCALE;
      let slow = 1;
      if (target) {
        // ヒップ(パッド非ADS)は控えめ、ADSでしっかり粘る(BO2の当て感)。
        // ヒップにはclassMulを重ねない(乗算3段で体感ゼロ化していたのを是正)
        const hip = gp && weapon.adsProgress < 0.3;
        const maxSlow = hip
          ? 0.45 * this.settings.aimAssistStrength * gate * deviceMul
          : 0.6 * this.settings.aimAssistStrength * gate * classMul * deviceMul;
        slow = slowdownFactor(target.angle, SLOWDOWN_CONE_DEG * DEG, maxSlow);
      }
      k *= slow;

      // マウス
      const yawBefore = this.player.yaw;
      this.player.yaw -= this.input.mouseDX * k;
      // ピッチはアシスト適用後に一度だけクランプする
      let pitch = this.player.pitch + pitchDir * this.input.mouseDY * k;
      // ゲームパッド(感度は独立。ADS減速slowとadsScaleのみ共有)
      const gpK = adsScale * slow;
      const gpPitchDir = this.settings.gamepadInvertY ? 1 : -1;
      this.player.yaw -= this.input.gpYawBase * gpK;
      pitch += gpPitchDir * this.input.gpPitchBase * gpK;

      // 反動。自分で抑えた分は、撃ち終えた後に戻さない。
      // RecoilStepの規約はyaw正=右。rotation.yは正で左回りなので符号を反転する
      this.recoil.steer(yawBefore - this.player.yaw, pitch - this.player.pitch);
      const kicked = this.recoil.update(dt);
      this.player.yaw -= kicked.yaw;
      pitch += kicked.pitch;

      // 微プルは狭円錐(5°)内のみ。フリック中(強い入力)はアシスト完全カット(break-free)
      if (target && target.angle < ACQUIRE_CONE_DEG * DEG) {
        const inputMag =
          Math.hypot(this.input.mouseDX, this.input.mouseDY) + this.input.gpLookMag * 40;
        const inputDamp = THREE.MathUtils.clamp(1 - inputMag / 40, 0, 1);
        // 部位別プル係数: 頭/脚への引き込みは弱め(head0.9/chest1.0/waist0.8/limb0.6)
        const strength =
          this.settings.aimAssistStrength *
          gate *
          inputDamp *
          PART_PULL_SCALE[target.part] *
          classMul *
          deviceMul;
        const delta = aimAssistDelta({
          curYaw: this.player.yaw,
          curPitch: pitch,
          tgtYaw: target.yaw,
          tgtPitch: target.pitch,
          angleRad: target.angle,
          distanceM: target.dist,
          dtS: dt,
          strength,
          maxRangeM: weapon.def.range,
        });
        this.player.yaw += delta.dYaw;
        pitch += delta.dPitch;
        this.aimAssistEngaged = true;
        // 弾道補正/スナップは通常武器では頭ではなく胸(中心質量)に固定する。磁力による自動
        // ヘッドショット化を防ぎ、頭はあくまで“狙えば寄る”ソフトプルの範疇に留める。
        // R59④ SR(sniperクラス)のみ“クロスヘアに最も近い可視部位”へ — 頭が明確に近ければ
        // 頭に吸着する(胴へ引っ張られる違和感の根治。真の角度比較なので頭常勝にはならない)
        const eyeNow = this.player.eyePosition;
        const bp = target.bot.position;
        const chest = this._aimScratch.set(
          bp.x - eyeNow.x,
          bp.y + 0.15 - eyeNow.y,
          bp.z - eyeNow.z,
        );
        const chestDist = chest.length();
        let aimDir =
          chestDist > 1e-4 ? chest.clone().multiplyScalar(1 / chestDist) : target.dir.clone();
        let aimDist = chestDist;
        if (weapon.def.class === 'sniper') {
          const np = this.sniperNearestPartAim(target.bot, weapon.def.range);
          if (np) {
            aimDir = np.dir;
            aimDist = np.dist;
          }
        }
        this.aimAssistTargetDir = aimDir;
        this.aimAssistTargetAngle = Math.acos(
          THREE.MathUtils.clamp(this.cameraForward().dot(aimDir), -1, 1),
        );
        this.aimAssistTargetDist = aimDist;
        // スコープ覗き込み直後の窓(0.4s以内)で対象が索敵円錐内なら、1回だけスナップ補正
        // (通常=胸へ、SR=最近接部位へ)。スコープADS時に限定することで、非スコープ武器/
        // ゲームパッドの腰だめで毎フレーム発火して胴ロック化する不具合を防ぐ(クイックスコープ専用)。
        if (
          weapon.def.scope === true &&
          weapon.adsProgress > 0.5 &&
          !this.snapPulseDone &&
          this.adsEntryElapsed < 0.4 &&
          target.angle < ACQUIRE_CONE_DEG * DEG
        ) {
          const aimYaw = Math.atan2(-aimDir.x, -aimDir.z);
          const aimPitch = Math.asin(THREE.MathUtils.clamp(aimDir.y, -1, 1));
          const dYaw = wrapAngle(aimYaw - this.player.yaw);
          const dPitch = aimPitch - pitch;
          const err = Math.hypot(dYaw, dPitch);
          if (err > 1e-6) {
            const f = snapPulse(err, this.settings.aimAssistStrength) / err;
            this.player.yaw += dYaw * f;
            pitch += dPitch * f;
          }
          this.snapPulseDone = true;
        }
      }
      this.player.pitch = THREE.MathUtils.clamp(pitch, -PITCH_LIMIT, PITCH_LIMIT);
      this.lastLookDX = this.input.mouseDX;
      this.lastLookDY = this.input.mouseDY;
    } else {
      this.lastLookDX = 0;
      this.lastLookDY = 0;
    }

    this.shakeTrauma = Math.max(0, this.shakeTrauma - dt * SHAKE_DECAY);
    this.punchRoll.update(dt);
    this.landNod.update(dt);
    this.punchFov *= Math.exp(-dt / 0.07);
    this.updateHeadBob(dt);
    this.streakCraft.frame(dt);
    this.slideRoll += ((this.player.sliding ? 0.045 : 0) - this.slideRoll) * (1 - Math.exp(-dt * (this.player.sliding ? 16 : 9)));
    for (const flag of this.zoneFlags.values()) flag.frame(dt);
    this.syncCamera();
    this.leadCamera(dt, playing ? ahead : this.eyeAhead);

    const weapon = this.activeWeapon;
    // 速度に応じてFOVを広げ、スピード感を出す。ADSは従来どおり絞る。
    // 画面揺れ軽減(アクセシビリティ)時は速度由来のFOV変化を無効化する
    // ADS中はキックを打ち消し、覗き込み倍率を速度に依らず一定に保つ
    const speedFov =
      this.player.alive && !this.settings.reduceMotion
        ? this.player.fovSpeedKick01 * FOV_SPEED_KICK * (1 - weapon.adsProgress)
        : 0;
    // 息止め中はスコープをさらに約1割ズームインし、精密射撃の実利を与える
    const breathZoom = weapon.def.scope === true && this.breathSteady ? 0.9 : 1;
    const targetFov =
      (this.settings.fov + speedFov) *
      (1 - (1 - weapon.def.adsFovScale) * weapon.adsProgress) *
      breathZoom;
    // キルカメラ中は advanceKillcam が FOV を唯一所有する(望遠パンチと競合させない)
    if (!this.killcamCamActive && !this.rcxdActive) {
      // 撃った瞬間の広がりは、なめらかに追う画角とは別に足す(混ぜると鈍る)
      const base = this.camera.fov - this.shownPunchFov;
      const punch = this.punchFov * (targetFov / this.settings.fov);
      const fov = base + (targetFov - base) * Math.min(1, dt * 14) + punch;
      this.shownPunchFov = punch;
      if (Math.abs(this.camera.fov - fov) > 0.004) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      } else this.shownPunchFov = this.camera.fov - base;
    } else this.shownPunchFov = 0;

    // クッキング中は投擲軌道をプレビューする
    if (this.cooking && this.player.alive) {
      const spec = GRENADE_SPECS[this.grenadeKind];
      const origin = this.grenadeOrigin();
      const velocity = this.cameraForward().multiplyScalar(spec.throwSpeed);
      const previewS = previewDurationS(spec, this.cookTimer);
      this.effects.showTrajectory(trajectoryPoints(spec, origin, velocity, this.grenadeRaycast, previewS));
    } else {
      this.effects.hideTrajectory();
    }

    // 観戦カメラをゆっくり回す。銃の表示はviewModel側でscopeReveal/aliveから決める
    this.orbitAngle += dt * 0.5;
    // 銃を長く見せてから鋭くスコープへ切り替える(BO2: レンズが迫ってからブラックアウト)
    const scopeReveal = weapon.def.scope && weapon.def.special !== 'bow'
      ? THREE.MathUtils.smoothstep(weapon.adsProgress, 0.7, 0.9)
      : 0;

    // レンジファインダー: 照準中心レイで、見ている地点までの距離を測る
    // R14: ネイティブ狙撃に加え、後付け倍率光学(adsOpticActiveと同条件)でもレンジファインダーを動かす
    // (旧: def.scope限定で、ACOG/可変/サーマル/DMRのオーバーレイは常に -- M 表示だった)
    const opticMagnified = OPTIC_SPECS[resolveOpticId(weapon.def)]?.magnified === true;
    if (
      (weapon.def.scope === true || opticMagnified) &&
      weapon.adsProgress > 0.5 &&
      this.player.alive
    ) {
      const hit = this.castRay(
        this.player.eyePosition,
        this.cameraForward(),
        weapon.def.range,
        this.player.body,
      );
      this.scopeRangeM = hit ? hitToi(hit) : 0;
    } else {
      this.scopeRangeM = 0;
    }

    // 倒した瞬間だけ、手元の銃の動きを止めて重さを出す。世界、カメラ、音、火花は止めない
    const vmDt = this.hitFreezeS > 0 ? 0 : dt;
    this.hitFreezeS = Math.max(0, this.hitFreezeS - dt);

    // 持ち替え: 前の銃を下げてから、次の銃を出す。構え直しの時間(撃てない時間)は変えない
    let raise = weapon.raiseRatio;
    let vmAds = weapon.adsProgress;
    if (this.holsterS > 0) {
      this.holsterS -= dt;
      raise = 1 - Math.max(0, this.holsterS) / HOLSTER_S;
      vmAds = this.holsterAds * (1 - raise);
      if (this.holsterS <= 0) this.viewModel.setWeapon(weapon.def);
    } else raise = Math.min(1, (raise * weapon.def.switchMs) / Math.max(1, weapon.def.switchMs - HOLSTER_S * 1000));

    this.viewModel.update(vmDt, {
      adsProgress: vmAds,
      mouseDX: this.lastLookDX,
      mouseDY: this.lastLookDY,
      moveFactor: this.player.moveFactor,
      grounded: this.player.grounded,
      reloadRatio: this.armAuditReloadRatio ?? (weapon.reloading ? weapon.reloadRatio : null),
      reloadEmpty: weapon.reloadingEmpty,
      raiseRatio: raise,
      throwing: this.cooking ? this.grenadeKind : null,
      motionScale: this.settings.reduceMotion ? 0.25 : 1,
      alive: this.player.alive && !this.rcxdActive, // V31: RC操縦ビューに銃が浮かないように
      scopeReveal01: scopeReveal,
      sprinting: this.player.sprinting && this.player.grounded,
      sliding: this.player.sliding,
      strafe: this.player.localMove.x,
      forward: this.player.localMove.z,
      riseSpeed: this.player.riseSpeed,
      eyeSpeed: this.player.eyeSpeed,
      stride: this.player.stridePhase,
      wallDistance: this.wallDistance,
      scopeWeapon: weapon.def.scope === true && weapon.def.special !== 'bow',
    });
    this.effects.update(dt);
    this.updateEmperorVisuals(dt);
    // 映画的アトモスフィア(草の風/環境パーティクル/グラウンドフォグ/グレインの時間前進)
    this.atmosphere?.update(dt, this.camera.position);
    this.world?.update(this.camera.position, (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.renderer.domElement.height);
    this.worldProps?.update(dt, this.camera.position);
    this.look?.update(dt);
    // ジュース: 被弾フラッシュのエンベロープ→PostFX(被弾/低HP/キル時のみ有効化=idleコストゼロ)
    if (this.tookDamage) this.hitFlashEnv = 1;
    this.hitFlashEnv = Math.max(0, this.hitFlashEnv - dt * 3.5);
    // R20 rank4: このフレームの被弾角(incomingAngle群)の平均を画面空間の単位方向へ。赤パルスを
    // 被弾側へ寄せる。sin=右が正 / cos=正面が上(HUDと同じ極性)。パルス減衰中は最後の方向を保持
    if (this.incoming.length > 0) {
      let sx = 0;
      let sy = 0;
      for (const a of this.incoming) {
        sx += Math.sin(a);
        sy += Math.cos(a);
      }
      this.hitDir.set(sx, sy);
      if (this.hitDir.lengthSq() > 1e-6) this.hitDir.normalize();
    }
    // 黒帝オーラ封筒: 黒帝発動中にフェードイン(2.5/s)、非発動時フェードアウト(2/s)
    if (this.darkEmperorTimer > 0) {
      this.darkAuraEnv = Math.min(1, this.darkAuraEnv + dt * 2.5);
    } else {
      this.darkAuraEnv = Math.max(0, this.darkAuraEnv - dt * 2.0);
    }
    // R30 制圧封筒: 近弾連続時に立ち上がり、フレームごとに減衰
    this.suppressEnv = Math.max(0, this.suppressEnv - dt * 3.0);
    // R54-F7: シネマカメラ(死亡キルカム)所有中は周辺ソフト+浅ビネット(uCinema)を掛ける。
    // 静的な焦点表現のため reduceMotion ではゲートしない(色/ぼかしのみ・時間脈動なし)
    const cinemaTarget = this.killcamCamActive ? 1 : 0;
    this.cinemaEnv += (cinemaTarget - this.cinemaEnv) * Math.min(1, dt * 5);
    if (cinemaTarget === 0 && this.cinemaEnv < 0.002) this.cinemaEnv = 0;
    if (this.postfx) {
      const rm = this.settings.reduceMotion;
      const pulse = rm ? 0 : this.hitFlashEnv * 0.75;
      const healthRatio = this.player.alive ? this.player.hp / this.player.maxHp : 1;
      // 低HP封筒(38%以下で立ち上がり0→1)。脱色は色変化のみ(省モーション非侵襲・持続で有効化)
      const lowHpEnv = this.player.alive
        ? Math.max(0, Math.min(1, (0.38 - healthRatio) / 0.38))
        : 0;
      const suppress = rm ? 0 : this.suppressEnv;
      // R33 黒雷帝ビネット封筒: 発動スパイク(0.6s) → idle呼吸(0.07-0.10)
      let kokuraiVal = 0;
      if (this.kokuraiBlackInTimer > 0) {
        this.kokuraiBlackInTimer = Math.max(0, this.kokuraiBlackInTimer - dt);
        const spikeFrac = this.kokuraiBlackInTimer / 0.6;
        // reduceMotion時はスパイク半減。0.07(idle bed)へ向かって減衰
        kokuraiVal = 0.07 + spikeFrac * 0.78 * (rm ? 0.5 : 1.0);
      } else if (this.kokuraiteiMode) {
        // idle呼吸: 0.07-0.10。reduceMotion時は固定0.08
        kokuraiVal = 0.07 + (rm ? 0.01 : 0.03 * Math.abs(Math.sin(this.elapsed * 0.8)));
      }
      // idleゲート: grade>0(high tier)は常時enabled。それ以外は封筒ゼロ時コストゼロ
      this.postfx.enabled =
        this.postfxGrade > 0 || pulse > 0.002 || lowHpEnv > 0.01
        || this.darkAuraEnv > 0.01 || suppress > 0.002 || kokuraiVal > 0.001
        || this.cinemaEnv > 0.002; // R54-F7
      this.postfx.setHitPulse(pulse);
      this.postfx.setCombat(this.hitDir.x, this.hitDir.y, healthRatio, rm ? 0 : 1);
      this.postfx.setTime(this.elapsed);
      this.postfx.setDarkAura(this.darkAuraEnv);
      this.postfx.setSuppress(suppress);
      this.postfx.setKokurai(kokuraiVal); // R33
      this.postfx.setCinema(this.cinemaEnv); // R54-F7
    }
    // R30 雨パーティクル: 時間ユニフォームとカメラ位置を毎フレーム更新
    if (this.rainTimeUniform) this.rainTimeUniform.value = this.elapsed;
    if (this.rainPoints) {
      const mat = this.rainPoints.material as THREE.ShaderMaterial;
      (mat.uniforms['uCamPos']!.value as THREE.Vector3).copy(this.camera.position);
    }

    // ── AutoExposure: 全tier有効(コストゼロ・CPU only) ──
    // camera forward を取得し、indoor01(天井有無の指数平滑値)と合わせて更新する。
    this.camera.getWorldDirection(this._autoExpFwd);
    this.renderer.toneMappingExposure = this._autoExposure.update(dt, this._autoExpFwd, this._indoor01);

    // Indoor 検出: 0.25s ごとにプレイヤー頭上へ上向きレイ(world限定・~25m)を飛ばし
    // 天井の有無を検出する。指数平滑 tau≈3s で緩やかに推移させる。
    this._indoorCheckTimer -= dt;
    if (this._indoorCheckTimer <= 0) {
      this._indoorCheckTimer = 0.25;
      const eyePos = this.player.alive ? this.player.eyePosition : this.camera.position;
      const rawIndoor = this.castRay(
        eyePos,
        new THREE.Vector3(0, 1, 0),
        25,
        this.player.body,
        (col) => this.tags.get(col.handle)?.kind === 'world',
      ) ? 1 : 0;
      // alpha = 1 - exp(-dt_check / tau) = 1 - exp(-0.25 / 3)
      const indoorAlpha = 1 - Math.exp(-0.25 / 3);
      this._indoor01 += indoorAlpha * (rawIndoor - this._indoor01);
      // R54 音響2: 既存の屋根判定(AutoExposure用)をそのまま音響側(残響/こもり)へ流用
      this.sounds.setIndoor01(this._indoor01);
    }

    // ── R29: プレイヤー追従シャドウ(±70mの影ボックスがプレイヤーと共に動く) ──
    // 中心をシャドウテクセルの「光空間グリッド」へスナップしてエッジシマーをゼロ化。
    // ワールドXZではなく shadowRight/shadowUp(sunDirから算出した直交基底)の投影面でスナップする。
    this.centerShadow(this.player.position);

    // ── High tier 専用パス更新 ──
    if (this._godRaysPass !== null) {
      // GodRays: 太陽ワールド位置 = カメラ位置 + sunDir × (stage.size * 3)
      const stageSz = this.config.stage.size;
      this._sunWorld.copy(this.camera.position).addScaledVector(this.sunDir, stageSz * 3);
      this._godRaysPass.setSun(this._sunWorld, this.camera);
      this._godRaysPass.setIntensity(this._sunIntensity);
    }

    if (this._adsDofPass !== null) {
      const wp = this.activeWeapon;
      // スコープ武器(def.scope===true)は DOF 無効(全画面スコープ演出と干渉するため)
      const ads01 = wp.def.scope === true ? 0 : wp.adsProgress;
      // 焦点距離を 0.25s ごとに更新(照準中心レイ流用)
      this._dofFocusTimer -= dt;
      if (this._dofFocusTimer <= 0) {
        this._dofFocusTimer = 0.25;
        if (ads01 > 0.01 && this.player.alive) {
          const dofHit = this.castRay(
            this.player.eyePosition,
            this.cameraForward(),
            200,
            this.player.body,
          );
          this._dofFocusDist = dofHit ? Math.min(200, Math.max(0.5, hitToi(dofHit))) : 30;
        }
      }
      this._adsDofPass.update(ads01, this._dofFocusDist, dt);
    }

    // ── ウォッチドッグ: high tier のみ、実描画フレームEMA > 22ms(≒45fps)が
    // 2.5s 続いたら段階的降格(DOF→GodRays→AO-Low の 3 段)。
    // main.ts の adaptResolution(DPR 削減)と独立して動作する。
    // N8AOPass は "シーンを描く唯一のパス" なので絶対に無効化しない。
    if (this._wdStep < 3 && (this._n8aoPass !== null || this._godRaysPass !== null)) {
      this._wdEma += (dt - this._wdEma) * 0.06; // ~0.5s平滑(main.ts adaptResolution と同方式)
      if (this._wdEma > 0.022) {
        this._wdOverAccum += dt;
      } else {
        this._wdOverAccum = 0; // 閾値を下回ったらリセット(連続超過のみ発火)
      }
      if (this._wdOverAccum > 2.5 && this.elapsed > this._wdNextStepAt) {
        this._wdStep++;
        this._wdNextStepAt = this.elapsed + 2.0; // 次の降格は 2 秒後以降
        this._wdOverAccum = 0;
        const emaMs = (this._wdEma * 1000).toFixed(1);
        switch (this._wdStep) {
          case 1:
            // forceDisable で以後の update() 内 enabled 上書きを封じる
            if (this._adsDofPass) this._adsDofPass.forceDisable();
            console.info(`[watchdog] step1: AdsDofPass disabled (EMA ${emaMs}ms)`);
            break;
          case 2:
            if (this._godRaysPass) this._godRaysPass.enabled = false;
            this.world?.setDetailScale(0.8);
            console.info(`[watchdog] step2: GodRaysPass disabled (EMA ${emaMs}ms)`);
            break;
          case 3:
            this._n8aoPass?.setQualityMode('Low');
            this.world?.setDetailScale(0.7);
            console.info(`[watchdog] step3: N8AO → Low quality (EMA ${emaMs}ms)`);
            break;
          default:
            break;
        }
      }
    }
  }

  private centerShadow(p: THREE.Vector3): void {
    if (!this.sunLight) return;
    // 影の画素の倍数で動かすと、影の縁が揺れない。2mほどまとめて動かすと、建物の影を描き直す回数も減る
    const g = this.shadowTexelWorld * Math.max(1, Math.round(2 / this.shadowTexelWorld));
    // 光空間右/上軸へ投影 → グリッドスナップ → ワールド座標へ復元
    const rSnapped = Math.round(p.dot(this.shadowRight) / g) * g;
    const uSnapped = Math.round(p.dot(this.shadowUp) / g) * g;
    const snapX = rSnapped * this.shadowRight.x + uSnapped * this.shadowUp.x;
    const snapY = rSnapped * this.shadowRight.y + uSnapped * this.shadowUp.y;
    const snapZ = rSnapped * this.shadowRight.z + uSnapped * this.shadowUp.z;
    this.sunLight.position.set(
      snapX + this.sunDir.x * this.config.stage.size,
      snapY + this.sunDir.y * this.config.stage.size,
      snapZ + this.sunDir.z * this.config.stage.size,
    );
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.target.updateMatrixWorld();
  }

  /** from から dir へ、地形に当たるまでの距離。人には当たらない */
  private openWay(from: THREE.Vector3, dir: THREE.Vector3, max: number): number {
    const hit = this.castRay(from, dir, max, null, (col) => this.tags.get(col.handle)?.kind === 'world');
    return hit ? hitToi(hit) : max;
  }

  /** カメラがプレイヤーから離れた時に、影と近くの作り込みを映す所へ合わせる */
  private lookFrom(at: THREE.Vector3): void {
    this.centerShadow(at);
    this.world?.update(this.camera.position, (2 * Math.tan((this.camera.fov * Math.PI) / 360)) / this.renderer.domElement.height);
    this.worldProps?.update(0, this.camera.position);
  }

  // キルカメラのカメラ姿勢を固定dtで前進する(update()から呼ぶ)。
  // 被写体は「倒した相手(killer)」。一人称からOTS三人称へexp dampingで滑らかに引き、
  // killerの正面を三分割で捉える。killerが4m以上動く/倒れると観戦へbail(冪等)。
  private advanceKillcam(dt: number): void {
    const killer = this.killer;
    const active =
      !this.player.alive &&
      this.killcamTimer > 0 &&
      this.deathPos !== null &&
      killer !== null &&
      killer.alive &&
      killer.position.distanceTo(this.killcamAnchorPos) <= 4;
    this.killcamCamActive = active;
    // bail検出(killerが4m超離脱): キルカメラ→観戦のハードカットが起きるフレームを
    // 黒幕で一瞬隠す。以降シネマHUDも killcamCamActive で連動して消える(乖離解消)
    if (this.prevKillcamCamActive && !active && !this.player.alive && this.killcamTimer > 0) {
      this.deathVeil = Math.max(this.deathVeil, 0.6);
    }
    this.prevKillcamCamActive = active;
    if (!active || !killer || !this.deathPos) return;
    this.killcamElapsedS += dt;
    const rm = this.settings.reduceMotion;
    const head = killer.headPosition();
    // victim(死亡地点)側から killer 正面を捉える方向
    this._kcLook.set(this.deathPos.x - killer.position.x, 0, this.deathPos.z - killer.position.z);
    if (this._kcLook.lengthSq() < 0.01) this._kcLook.set(0, 0, 1);
    this._kcLook.normalize();
    // 緩やかな弧(終盤slow)。角度は積分するのでarcSpeed低下=真の減速(方位に段差なし)。
    // reduceMotionは弧なしの静止ショット
    const arcSpeed = rm ? 0 : this.killcamTimer < 0.7 ? 0.12 : 0.4;
    this.killcamArc += arcSpeed * dt;
    const arc = this.killcamArc;
    const dist = 3.5;
    const dirX = this._kcLook.x * Math.cos(arc) - this._kcLook.z * Math.sin(arc);
    const dirZ = this._kcLook.x * Math.sin(arc) + this._kcLook.z * Math.cos(arc);
    this._kcTarget.set(head.x + dirX * dist, head.y + 0.4, head.z + dirZ * dist);
    // 壁抜け防止: killer頭→カメラ目標へレイ、world/boundary遮蔽なら手前へ寄せる
    const dcx = this._kcTarget.x - head.x;
    const dcy = this._kcTarget.y - head.y;
    const dcz = this._kcTarget.z - head.z;
    const camDist = Math.hypot(dcx, dcy, dcz);
    if (camDist > 0.1) {
      const inv = 1 / camDist;
      this._kcLook.set(dcx * inv, dcy * inv, dcz * inv);
      const hit = this.castRay(head, this._kcLook, camDist, this.player.body);
      if (hit) {
        const t = this.tags.get(hit.collider.handle);
        if (t === undefined || t.kind === 'world' || t.kind === 'boundary') {
          const safe = Math.max(0.6, hitToi(hit) - 0.15);
          this._kcTarget.set(head.x + this._kcLook.x * safe, head.y + this._kcLook.y * safe, head.z + this._kcLook.z * safe);
        }
      }
    }
    // 頭を真ん中に置くと、足元が切れて構えた銃も見えない
    this._kcLook.set(head.x, head.y - 0.7, head.z);
    this._kcM4.lookAt(this._kcTarget, this._kcLook, CAM_UP);
    this._kcQuat.setFromRotationMatrix(this._kcM4);
    if (!this.killcamSeeded) {
      // 一人称からシード(引く演出の起点)
      this.killcamSeeded = true;
      const eye = this.player.eyePosition;
      const fwd = this.cameraForward();
      this.killcamCurPos.copy(eye);
      this._kcM4.lookAt(eye, this._kcTarget.clone().set(eye.x + fwd.x, eye.y + fwd.y, eye.z + fwd.z), CAM_UP);
      this.killcamCurQuat.setFromRotationMatrix(this._kcM4);
      this.killcamFov = this.camera.fov;
      this.fallFrom.copy(eye);
      this.fallQuat.copy(this.killcamCurQuat);
      // シード後に本来の目標を再設定(上でtargetを一時流用したため)
      this._kcTarget.set(head.x + dirX * dist, head.y + 0.4, head.z + dirZ * dist);
    }
    if (!rm && this.killcamElapsedS < DEATH_FALL_S) {
      // まず自分の目のまま崩れ落ちる。倒した相手の方へ顔が向く
      const t = this.killcamElapsedS / DEATH_FALL_S;
      const down = t * t;
      const floor = this.deathPos.y - PLAYER_FEET_OFFSET + 0.34;
      this.killcamCurPos.copy(this.fallFrom);
      this.killcamCurPos.y += (Math.min(this.fallFrom.y, floor) - this.fallFrom.y) * down;
      this._kcM4.lookAt(this.killcamCurPos, head, CAM_UP);
      this._kcQuat.setFromRotationMatrix(this._kcM4);
      this.killcamCurQuat.copy(this.fallQuat).slerp(this._kcQuat, 0.45 * t * (2 - t));
      this.killcamCurQuat.multiply(this._kcQuat.setFromAxisAngle(CAM_BACK, 0.38 * down));
      return;
    }
    const k = rm ? 1 : 1 - Math.exp(-4.4 * dt);
    this.killcamCurPos.lerp(this._kcTarget, k);
    this.killcamCurQuat.slerp(this._kcQuat, k);
    this.killcamFov += (46 - this.killcamFov) * (rm ? 1 : Math.min(1, dt * 3));
  }

  private syncCamera(): void {
    // RC-XD操縦中: 車体の斜め後上方からローアングルで前方を向くドライバーズビュー
    if (this.rcxdActive) {
      const { carAt, carHeading } = this.streakCraft;
      const fwdDir = new THREE.Vector3(-Math.sin(carHeading), 0, -Math.cos(carHeading));
      // カメラ位置: RC後方1.2m + 上方0.55m
      const behind = fwdDir.clone().multiplyScalar(-1.2);
      this.camera.position.copy(carAt).add(new THREE.Vector3(0, 0.55, 0)).add(behind);
      // 注視点: RC前方2mの接地高さ付近
      const lookAt = carAt.clone().addScaledVector(fwdDir, 2).add(new THREE.Vector3(0, 0.12, 0));
      this.camera.lookAt(lookAt);
      if (Math.abs(this.camera.fov - 80) > 0.01) {
        this.camera.fov = 80;
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    // キルカメラ: advanceKillcam(固定dt)が算出した姿勢をコピー+決定論的手ブレのみ
    if (this.killcamCamActive) {
      this.camera.position.copy(this.killcamCurPos);
      this.camera.quaternion.copy(this.killcamCurQuat);
      if (!this.settings.reduceMotion) {
        // 微細な手持ちカメラ風の揺れ(elapsed駆動=決定論的)
        this.camera.rotation.z += Math.sin(this.elapsed * 1.7) * 0.006;
        this.camera.rotation.x += Math.sin(this.elapsed * 2.3 + 1.1) * 0.004;
      }
      if (Math.abs(this.camera.fov - this.killcamFov) > 0.01) {
        this.camera.fov = this.killcamFov;
        this.camera.updateProjectionMatrix();
      }
      return;
    }
    // 死亡だがキルカメラ非該当(自爆/落下/killer不在/bail): 観戦オービット
    if (!this.player.alive && this.deathPos) {
      const focus = this.deathPos.clone().setY(this.deathPos.y + 1);
      this.camera.position.set(
        this.deathPos.x + Math.cos(this.orbitAngle) * SPECTATE_RADIUS,
        this.deathPos.y + SPECTATE_HEIGHT,
        this.deathPos.z + Math.sin(this.orbitAngle) * SPECTATE_RADIUS,
      );
      this.camera.lookAt(focus);
      return;
    }
    const eye = this.player.eyePosition;
    this.camera.position.copy(eye);
    this.camera.rotation.y = this.player.yaw;
    this.camera.rotation.x = this.player.pitch;
    this.camera.rotation.z =
      -this.player.lean * LEAN_ROLL +
      (this.settings.reduceMotion ? 0 : this.player.wallRunTilt * WALLRUN_VIEW_ROLL);
    // トラウマ式カメラシェイク。揺れ軽減設定では無効、設定倍率で強さを調整。
    // 乱数ではなく滑らかな多重正弦にして、ガクつかない自然な揺れにする
    const shakeScale = this.settings.reduceMotion ? 0 : this.settings.screenShake;
    this.camera.rotation.x += this.landNod.value * shakeScale;
    this.camera.rotation.z += (this.punchRoll.value + this.slideRoll) * shakeScale + this.headRoll;
    // 頭の上下は数cmなので、照準の先は変わらない
    this.camera.position.y += this.headY;
    if (this.shakeTrauma > 0 && shakeScale > 0) {
      const t = this.shakeTrauma * this.shakeTrauma * shakeScale;
      const n = (seed: number): number =>
        (Math.sin(this.elapsed * 37 + seed) + 0.6 * Math.sin(this.elapsed * 61 + seed * 1.7)) * 0.62;
      this.camera.rotation.x += n(1) * t * SHAKE_PITCH;
      this.camera.rotation.y += n(13) * t * SHAKE_YAW;
      this.camera.rotation.z += n(27) * t * SHAKE_ROLL;
    }
  }

  // V31: ケアパッケージ至近ではEを開封専用にする(リーン右との物理キー衝突回避)
  private nearCarePackage(): boolean {
    if (this.carePackageCrates.length === 0) return false;
    const p = this.player.position;
    for (const crate of this.carePackageCrates) {
      if (crate.landed && canOpenCrate(p, crate.pos)) return true;
    }
    return false;
  }

  private handleWeaponSwitch(): void {
    if (this.cooking) return;
    if (this.rcxdActive) return; // V31: RC操縦中は本体を凍結
    // ガンゲーム: セカンダリへの切り替えを禁止(ラダー武器のみ)
    if (this.config.mode === 'gungame') {
      this.input.consumeWheel();
      return;
    }
    let target: number | null = null;
    if (this.input.wasPressed('weapon1')) target = 0;
    if (this.input.wasPressed('weapon2')) target = 1;
    const wheel = this.input.consumeWheel();
    if (wheel !== 0) target = (this.activeIndex + 1) % 2;
    if (target !== null && target !== this.activeIndex) {
      const before = this.activeWeapon;
      this.activeIndex = target;
      this.recoil.reset();
      this.shellQueue.length = 0;
      const { adsProgress } = before;
      this.activeWeapon.raise();
      this.sounds.cancelReload();
      this.sounds.weaponSwap(weaponSound(this.activeWeapon.def).family);
      // 特殊な武器は、持った瞬間から溜めや光の絵が付くので、すぐに替える
      if (before.def.class === 'exotic' || this.activeWeapon.def.class === 'exotic' || before.def.shape === 'fists' || this.activeWeapon.def.shape === 'fists') {
        this.holsterS = 0;
        this.viewModel.setWeapon(this.activeWeapon.def);
      } else if (this.holsterS <= 0) {
        this.holsterS = HOLSTER_S;
        this.holsterAds = adsProgress;
      }
      this.adsLatch = false;
      // F1: 弓チャージを切替時にリセット
      this.bowCharging = false;
      this.bowChargeTimer = 0;
      this.viewModel.setBowCharge(0);
    }
  }

  private handleMelee(): void {
    if (this.input.wasPressed('inspect') && this.player.alive && !this.activeWeapon.reloading && !this.player.sprinting) this.viewModel.inspect();
    if (!this.input.wasPressed('melee') || this.meleeCooldown > 0 || !this.player.alive) return;
    if (this.rcxdActive) return; // V31: RC操縦中は本体を凍結
    if (this.cooking) return;
    this.meleeCooldown = MELEE_COOLDOWN;
    this.viewModel.strike();
    this.sounds.melee();
    const shove = this.settings.reduceMotion ? 0 : this.settings.screenShake;
    this.punchRoll.punch(-0.02);
    this.punchFov = Math.min(3, this.punchFov + 1.6 * shove);

    const origin = this.player.eyePosition;
    const dir = this.cameraForward();
    const hit = this.castRay(origin, dir, MELEE_RANGE, this.player.body);
    if (!hit) return;
    const tag = this.tags.get(hit.collider.handle);
    if (tag?.kind === 'bot' && tag.bot.alive && tag.bot.team !== PLAYER_TEAM) {
      const point = origin.clone().addScaledVector(dir, hitToi(hit));
      this.applyBotDamage(tag.bot, MELEE_DAMAGE, point, false, '近接');
      this.viewModel.swingHit();
      this.addShake(0.42);
      this.punchRoll.punch(0.035);
    }
  }

  private handleGrenadeInput(dt: number): void {
    // ガンゲーム: グレネード無効(純粋な銃勝負)
    if (this.config.mode === 'gungame') return;
    // V31修正: RC-XD操縦中は投擲を封じる(軌道がRCカメラ方向へ乖離するため)
    if (this.rcxdActive) return;
    // 投擲物の切替。クッキング中は不可
    if (!this.cooking && this.input.wasPressed('grenadeswitch')) {
      const index = GRENADE_KINDS.indexOf(this.grenadeKind);
      this.grenadeKind = GRENADE_KINDS[(index + 1) % GRENADE_KINDS.length]!;
      this.sounds.uiClick();
    }

    if (
      !this.cooking &&
      this.input.wasPressed('grenade') &&
      this.player.alive &&
      this.grenadeCounts[this.grenadeKind] > 0
    ) {
      this.cooking = true;
      this.cookTimer = 0;
      // 強制投擲後にキーを離した分の古いリリースを持ち越さない。
      // キーが押されている今、残っているリリースは必ず過去のもの
      if (this.input.isDown('grenade')) this.input.wasReleased('grenade');
      this.sounds.pinPull();
    }

    if (!this.cooking) return;

    // 構え中に倒されたら、その場に落とす
    if (!this.player.alive) {
      this.releaseGrenade(2);
      return;
    }

    this.cookTimer += dt;
    const spec = GRENADE_SPECS[this.grenadeKind];
    const forced = spec.cookable && this.cookTimer >= spec.fuseS - COOK_SAFETY_S;
    // 一時停止中に離すと立ち下がりは残らないので、押していないことでも投げる
    if (forced || this.input.wasReleased('grenade') || !this.input.isDown('grenade')) {
      this.releaseGrenade(spec.throwSpeed);
    }
  }

  private grenadeOrigin(): THREE.Vector3 {
    const origin = this.player.eyePosition;
    origin.addScaledVector(this.cameraForward(), 0.35);
    origin.y -= 0.1;
    return origin;
  }

  private releaseGrenade(speed: number): void {
    const spec = GRENADE_SPECS[this.grenadeKind];
    const cooked = spec.cookable ? this.cookTimer : 0;
    const velocity = this.cameraForward().multiplyScalar(speed);
    const projectile = new GrenadeProjectile(spec, this.grenadeOrigin(), velocity, cooked);
    const mesh = new THREE.Mesh(projectileGeometry(this.grenadeKind), projectileMaterial());
    mesh.castShadow = true;
    const hand = this.viewModel.throwWorldPosition(new THREE.Vector3()).sub(projectile.position);
    mesh.position.copy(projectile.position).add(hand);
    this.scene.add(mesh);
    this.thrown.push({ projectile, mesh, hand, age: 0 });
    this.grenadeCounts[this.grenadeKind] -= 1;
    this.cooking = false;
    this.cookTimer = 0;
    this.sounds.throwWhoosh();
    this.viewModel.toss();
  }

  // 投げた者の体。頭の脇から放るので、除かないと手元で本人に当たって止まる
  private grenadeOwner: RAPIER.RigidBody | null = null;
  private readonly grenadeRaycast: SurfaceRaycast = (origin, dir, maxDist) => {
    const hit = this.castRayWithNormal(origin, dir, maxDist, this.grenadeOwner ?? this.player.body);
    if (!hit || !hit.normal) return null;
    return { distance: hitToi(hit), normal: hit.normal };
  };

  // 弾体・爆風・貫通ビーム用のレイ(自分の体は除く)
  private readonly shotCast: ShotCast = (origin, dir, maxToi, predicate) =>
    this.castRay(origin, dir, maxToi, this.player.body, predicate);

  private readonly tagOf: TagOf = (handle) => this.tags.get(handle);

  // 訓練場の的のうち、damageAt が正を返した物(爆風・範囲技用)
  private trainingHitsIn(
    damageAt: (body: THREE.Vector3, head: THREE.Vector3, target: TrainingTarget) => number,
  ): TrainingHits {
    const hits: TrainingHits = new Map();
    if (!this.trainingStats) return hits;
    for (const tag of this.tags.values()) {
      if (tag.kind !== 'trainingTarget' || tag.part !== 'body' || tag.target.isDown) continue;
      const b = tag.target.bodyCollider.translation();
      const h = tag.target.headCollider.translation();
      const body = new THREE.Vector3(b.x, b.y, b.z);
      const damage = damageAt(body, new THREE.Vector3(h.x, h.y, h.z), tag.target);
      if (damage > 0) hits.set(tag.target, { damage, headshot: false, point: body });
    }
    return hits;
  }

  private damageTrainingTargets(hits: TrainingHits): void {
    for (const [target, hit] of hits) {
      if (hit.headshot) this.player.headshots += 1;
      this.trainingStats?.addDamage(this.elapsed, hit.damage);
      this.trainingRange.applyDamage(target, hit.damage, hit.headshot, hit.point);
    }
  }

  // 訓練場の1射ぶん(どの的にも当たらなければ外れ)
  private creditTrainingShot(hits: TrainingHits): void {
    if (!this.trainingStats) return;
    recordTrainingShot(this.trainingStats, [...hits.values()]);
    this.damageTrainingTargets(hits);
  }

  private countShotFired(): void {
    this.player.shotsFired += 1;
    if (this.trainingStats) this.trainingStats.shotsFired += 1;
  }

  private updateGrenades(dt: number): void {
    const kept: ThrownGrenade[] = [];
    for (const item of this.thrown) {
      this.grenadeOwner = item.by?.body ?? null;
      const exploded = item.projectile.update(dt, this.grenadeRaycast);
      this.grenadeOwner = null;
      const rolled = item.mesh.position.distanceTo(item.projectile.position);
      if (rolled > 1e-5) {
        const v = item.projectile.velocity;
        const flat = Math.hypot(v.x, v.z) || 1;
        item.mesh.rotateOnWorldAxis(this._rocketDir.set(v.z / flat, 0, -v.x / flat), Math.min(0.5, rolled * 1.9));
      }
      item.mesh.position.copy(item.projectile.position);
      item.age += dt;
      if (item.hand) {
        const aside = Math.max(0, 1 - item.age / TOSS_JOIN_S);
        item.mesh.position.addScaledVector(item.hand, aside * aside);
        // 実物大だと飛んでいる間に見失う
        item.mesh.scale.setScalar(1.35 - 0.35 * aside);
      }
      if (item.projectile.bounced) {
        const { pan, distance } = this.panAndDistance(item.projectile.position);
        this.sounds.bounce(pan, distance);
      }
      if (!exploded) {
        kept.push(item);
        continue;
      }
      this.scene.remove(item.mesh);
      if (item.by) {
        const at = item.projectile.position;
        const { pan, distance } = this.panAndDistance(at);
        this.blastFx(at, BOT_FRAG.radius * 0.5);
        this.sounds.explosion(pan, distance);
        this.botBlast(item.by, at);
        continue;
      }
      this.detonate(item.projectile);
    }
    this.thrown = kept;
    const warn = kept.length > 0 ? this.nearestFrag() : undefined;
    if (warn) this.sounds.fragWarn(Math.sin(warn.angle), warn.dist, warn.fuseS);
  }

  private detonate(projectile: GrenadeProjectile): void {
    const spec = projectile.spec;
    const point = projectile.position.clone();
    const { pan, distance } = this.panAndDistance(point);

    if (spec.kind === 'frag') {
      this.blastFx(point, spec.radius * 0.5);
      this.sounds.explosion(pan, distance);
      this.applyExplosionDamage(spec, point);
    } else if (spec.kind === 'smoke') {
      this.effects.smokeCloud(point, spec.radius, spec.effectDurationS);
      this.sounds.smokePop(pan, distance);
      this.smokeZones.push({
        pos: point,
        radius: spec.radius,
        until: this.elapsed + spec.effectDurationS,
      });
    } else if (spec.kind === 'flash') {
      this.effects.combat.flashbang(point);
      this.sounds.explosion(pan, distance + 25);
      this.applyFlash(spec, point);
    } else {
      // 焼夷: 接地点に火災を残す
      const down = this.castRayWithNormal(point, new THREE.Vector3(0, -1, 0), 6, this.player.body);
      const groundY = down ? point.y - hitToi(down) : point.y;
      const ground = new THREE.Vector3(point.x, groundY + 0.02, point.z);
      this.blastFx(point, 1.6);
      this.effects.firePatch(ground, spec.radius, spec.effectDurationS);
      this.sounds.explosion(pan, distance + 15);
      this.firePatches.push({
        pos: ground,
        radius: spec.radius,
        until: this.elapsed + spec.effectDurationS,
        tickIn: 0,
        crackleIn: 0,
      });
    }
  }

  // 爆心からの視線が通っているかを判定する。遮蔽物に隠れていれば爆風は届かない
  private explosionReaches(point: THREE.Vector3, target: THREE.Vector3): boolean {
    return blastReaches(this.shotCast, this.tagOf, point, target);
  }

  private applyExplosionDamage(spec: (typeof GRENADE_SPECS)['frag'], point: THREE.Vector3): void {
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const center = bot.position;
      const dist = Math.min(center.distanceTo(point), bot.headPosition().distanceTo(point));
      const damage = explosionDamage(spec, dist);
      if (damage <= 0 || !this.explosionReaches(point, center)) continue;
      bot.blastFrom = point;
      this.applyBotDamage(bot, damage, center, false, spec.name);
    }
    this.damageTrainingTargets(this.trainingHitsIn((body, head) => {
      const damage = explosionDamage(spec, Math.min(body.distanceTo(point), head.distanceTo(point)));
      return damage > 0 && this.explosionReaches(point, body) ? damage : 0;
    }));

    if (this.player.alive) {
      const dist = this.player.position.distanceTo(point);
      const damage = explosionDamage(spec, dist);
      // F5: training モードはプレイヤー被弾だけをスキップ(関数 return しないことでプロップ破壊ループを継続)
      if (damage > 0 && this.explosionReaches(point, this.player.position) && this.config.mode !== 'training') {
        const died = this.player.takeDamage(damage);
        // 至近爆発は耳鳴り(世界の音が一瞬遠のく)
        if (dist < 6) this.sounds.tinnitus((6 - dist) / 6);
        this.tookDamage = true;
        this.haptic(110, 0.5, 0.55);
        this.addShake(Math.min(0.7, damage * 0.01));
        this.addUltCharge(damage * ULT_ON_DAMAGE_PER_HP);
        this.incoming.push(this.incomingAngle(point));
        this.sounds.hurt();
        this.tracker.onPlayerDamaged();
        this.sounds.playerBodyHit(Math.sin(this.incomingAngle(point)), Math.min(1, damage / 100));
        if (died) {
          this.feed.push({
            killer: PLAYER_NAME,
            victim: PLAYER_NAME,
            weapon: spec.name,
            headshot: false,
          });
          this.sounds.death();
          this.notePlayerDeath();
        }
      }
    }

    // 破壊可能プロップへの爆発ダメージ: 100%適用(距離減衰あり・LOS不問)
    for (const [handle, prop] of this.breakableProps) {
      const dist = prop.pos.distanceTo(point);
      if (dist > spec.radius) continue;
      const dmg = explosionDamage(spec, dist);
      if (dmg > 0) this.applyPropDamage(handle, dmg);
    }
  }

  private applyFlash(spec: (typeof GRENADE_SPECS)['flash'], point: THREE.Vector3): void {
    if (this.player.alive) {
      const eye = this.player.eyePosition;
      const toFlash = point.clone().sub(eye);
      const dist = toFlash.length();
      const viewDot = this.cameraForward().dot(toFlash.normalize());
      const occluded = !this.explosionReaches(point, eye);
      const intensity = flashIntensity(dist, spec.radius, viewDot, occluded);
      if (intensity > 0) {
        this.whiteout = Math.max(this.whiteout, intensity);
        this.sounds.flashRing(intensity);
      }
    }
    for (const bot of this.bots) {
      if (!bot.alive) continue;
      const head = bot.headPosition();
      const dist = head.distanceTo(point);
      if (dist >= spec.radius || !this.explosionReaches(point, head)) continue;
      // BOTは常に爆心の方を向いていたとみなして全力で食らわせる
      const intensity = flashIntensity(dist, spec.radius, 1, false);
      bot.blind = Math.max(bot.blind, spec.effectDurationS * intensity);
    }
  }

  // ── 破壊可能プロップ: ダメージ適用 + HP50%以下でヒビ色 ──────────────────────
  // rawDamage: 武器ダメージの50% or 爆発ダメージ100%。呼び出し側で係数適用済みで渡す。
  private applyPropDamage(handle: number, rawDamage: number): void {
    const prop = this.breakableProps.get(handle);
    if (!prop) return;
    prop.hp -= rawDamage;

    // HP50%以下でヒビ色
    const crackAt = prop.maxHp * 0.5;
    if (prop.hp > 0 && prop.hp <= crackAt && prop.hp + rawDamage > crackAt) {
      this.world?.breakables.crack(prop.spec);
      this.worldProps?.crack(prop.spec, 1);
    }

    if (prop.hp <= 0) this.destroyProp(prop);
  }

  // ── 破壊可能プロップ: 破壊処理(演出+物理+メッシュ消去) ──────────────────────
  private destroyProp(prop: BreakableProp): void {
    const { pan, distance } = this.panAndDistance(prop.pos);

    // 壊れた物と同じ材質の破片を飛ばす
    if (!this.worldProps?.shatter(prop.spec)) this.effects.debrisBurst(prop.pos, prop.colorHex, prop.w, prop.h, prop.d);
    // (b) 壊れた物の材質で鳴らす
    this.sounds.impactSurface(soundOf(this.surfaceAt(prop.collider.handle, 0)), pan, distance);

    // (c) 見た目を消す
    this.world?.breakables.remove(prop.spec);
    this.worldProps?.remove(prop.spec);

    // (d) コライダー/剛体除去: removeRigidBody が付属コライダーも一括解放
    this.tags.delete(prop.collider.handle);
    this.physics.removeRigidBody(prop.body);

    // (e) 追跡セット更新
    this.destroyedPropHandles.add(prop.collider.handle);
    this.breakableProps.delete(prop.collider.handle);
    this.field?.director.map.world.removeAt(prop.pos.x, prop.pos.y, prop.pos.z);

    // (f) ミニマップデータから削除(minimapBoxes()を通じてHUDが次回 setupMinimap で反映)
    const idx = this.minimapBoxData.findIndex((b) => b.handle === prop.collider.handle);
    if (idx >= 0) this.minimapBoxData.splice(idx, 1);
  }

  private updateFirePatches(dt: number): void {
    const kept: FirePatch[] = [];
    for (const patch of this.firePatches) {
      if (patch.until <= this.elapsed) continue;
      patch.crackleIn -= dt;
      if (patch.crackleIn <= 0) {
        const { pan, distance } = this.panAndDistance(patch.pos);
        this.sounds.fireCrackle(pan, distance);
        patch.crackleIn = 0.12 + this.rand() * 0.2;
      }

      patch.tickIn -= dt;
      if (patch.tickIn <= 0) {
        patch.tickIn = FIRE_TICK_S;
        const spec = GRENADE_SPECS.incendiary;
        const tickDamage = spec.maxDamage * FIRE_TICK_S;
        for (const bot of this.bots) {
          if (bot.alive && bot.team !== PLAYER_TEAM && this.insidePatch(patch, bot.position)) {
            this.applyBotDamage(bot, tickDamage, bot.position, false, spec.name);
          }
        }
        this.damageTrainingTargets(this.trainingHitsIn((body) => (this.insidePatch(patch, body) ? tickDamage : 0)));
        if (this.player.alive && this.insidePatch(patch, this.player.position) && this.config.mode !== 'training') {
          const died = this.player.takeDamage(tickDamage);
          this.tookDamage = true;
          this.haptic(70, 0.35, 0.3); // 燃焼ダメージは弱く連続的に
          this.addShake(0.06);
          this.addUltCharge(tickDamage * ULT_ON_DAMAGE_PER_HP);
          this.incoming.push(this.incomingAngle(patch.pos));
          this.sounds.hurt();
          this.tracker.onPlayerDamaged();
          this.sounds.playerBodyHit(Math.sin(this.incomingAngle(patch.pos)), Math.min(1, tickDamage / 100));
          if (died) {
            this.feed.push({
              killer: PLAYER_NAME,
              victim: PLAYER_NAME,
              weapon: spec.name,
              headshot: false,
            });
            this.sounds.death();
            this.notePlayerDeath();
          }
        }
      }
      kept.push(patch);
    }
    this.firePatches = kept;
  }

  private insidePatch(patch: FirePatch, position: THREE.Vector3): boolean {
    const dx = position.x - patch.pos.x;
    const dz = position.z - patch.pos.z;
    const dy = position.y - patch.pos.y;
    return Math.hypot(dx, dz) < patch.radius + 0.4 && dy > -1 && dy < 2.2;
  }

  private panAndDistance(source: THREE.Vector3): { pan: number; distance: number } {
    const eye = this.player.eyePosition;
    const toSource = source.clone().sub(eye);
    const distance = toSource.length();
    const rightDir = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const pan = THREE.MathUtils.clamp(toSource.normalize().dot(rightDir), -1, 1);
    return { pan, distance };
  }

  // R54 音響2: 音源が視線の後方にあるか(音源方位と視線の内積<0)。
  // enemyFootstep/enemyShotの「背後は少しこもる」定位材料
  private isBehindPlayer(source: THREE.Vector3): boolean {
    const eye = this.player.eyePosition;
    return isBehindListener(this.cameraForward(), source.clone().sub(eye));
  }

  private incomingAngle(source: THREE.Vector3): number {
    const eye = this.player.eyePosition;
    const flat = source.clone().sub(eye).setY(0).normalize();
    const forwardFlat = this.cameraForward().setY(0).normalize();
    const cross = forwardFlat.x * flat.z - forwardFlat.z * flat.x;
    return Math.atan2(cross, forwardFlat.dot(flat));
  }

  // 射線は yaw/pitch から直接導出する。カメラ姿勢(シェイクやリーンのロール)に
  // 依存させないことで、カメラシェイク中でも弾はクロスヘアどおりに飛ぶ
  private cameraForward(): THREE.Vector3 {
    const cp = Math.cos(this.player.pitch);
    return new THREE.Vector3(
      -Math.sin(this.player.yaw) * cp,
      Math.sin(this.player.pitch),
      -Math.cos(this.player.yaw) * cp,
    );
  }

  // ゲームパッド使用時のみ触覚フィードバック。input.vibrate は設定offで自動的に無音
  private haptic(durationMs: number, weak: number, strong: number): void {
    if (this.input.lastDevice === 'gamepad') this.input.vibrate(durationMs, weak, strong);
  }

  // ── ロケット弾体(業火RL) ──

  private fireRocket(): void {
    if (!this.player.alive) return;
    if (this.rockets.length >= 6) return; // 同時上限6
    this.haptic(120, 0.4, 0.8);

    // 発射基点: 視線基点から前方オフセット
    const fwd = this.cameraForward();
    const origin = this.player.eyePosition.clone().add(fwd.clone().multiplyScalar(0.5));
    const vel = fwd.clone().multiplyScalar(55); // 55 m/s 直進

    // 弾頭メッシュ(縦長シリンダーを進行方向に沿わせる)
    const darkMatter = this.activeWeapon.def.masteryCamo === 'dark-matter';
    const mesh = new THREE.Mesh(projectileGeometry('rocket'), darkMatter ? this.darkRocketMat : projectileMaterial());
    const offset = this.viewModel.muzzleWorldPosition(new THREE.Vector3()).sub(origin);
    offset.addScaledVector(fwd, -offset.dot(fwd));
    mesh.position.copy(origin).add(offset);
    this.effects.combat.rocketLaunch(mesh.position, fwd);
    // シリンダーはデフォルト Y 軸。進行方向(vel)へ向ける
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vel.clone().normalize());
    this.scene.add(mesh);

    this.rockets.push({
      mesh,
      offset,
      pos: origin,
      from: this.player.eyePosition.clone(),
      vel,
      timer: 0,
      damage: this.activeWeapon.def.damage,
    });
    this.countShotFired();
  }

  private updateRockets(dt: number): void {
    const ROCKET_SPEC = { radius: 15, selfDamage: 220, name: '業火RL' } as const;
    const SELF_FACTOR = 0.35;
    const SELF_RADIUS = 10; // 自爆半径(爆発半径15mより小さく=自殺リスク軽減)
    const MAX_LIFE = 8; // 8秒で自爆
    const kept: typeof this.rockets = [];

    for (const r of this.rockets) {
      r.timer += dt;
      // 直進移動(重力なし)
      r.pos.addScaledVector(r.vel, dt);
      const aside = Math.max(0, 1 - r.timer / 0.22);
      r.mesh.position.copy(r.pos).addScaledVector(r.offset, aside * aside);
      const speed = r.vel.length();
      r.mesh.rotateY(dt * 9);
      this.effects.combat.rocketTrail(r.mesh.position, this._rocketDir.copy(r.vel).multiplyScalar(1 / speed), speed * dt);

      // この刻みで通った区間を丸ごと調べる。初回は目の位置からなので、目の前の壁や敵も拾う
      const swept = sweepProjectile(this.shotCast, this.tagOf, r.from, r.pos, false);
      r.from.copy(r.pos);

      let detonated = swept !== null;
      if (swept) r.pos.copy(swept.burst);

      if (!detonated) {
        // ボットへの接触チェック。壁越しに近いだけの敵では起爆しない(壁の手前で爆ぜて誰にも届かなくなる)
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          if (r.pos.distanceTo(bot.position) < 0.7 && this.explosionReaches(r.pos, bot.position)) {
            detonated = true;
            break;
          }
        }
      }

      if (!detonated && r.timer >= MAX_LIFE) detonated = true;

      if (!detonated) {
        kept.push(r);
        continue;
      }

      // ── 起爆処理 ──
      const point = r.pos.clone();
      const { pan, distance } = this.panAndDistance(point);
      const under = this.groundBelow(point, 3);
      this.effects.rocketBlast(point, ROCKET_SPEC.radius, under?.point ?? null, under?.normal);
      this.sounds.explosion(pan, distance);
      if (distance < 25) this.sounds.rocketSubBoom(pan, distance);

      // ボットへの爆発ダメージ
      let hitBot = false;
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        const center = bot.position;
        const dist = Math.min(center.distanceTo(point), bot.headPosition().distanceTo(point));
        if (dist > ROCKET_SPEC.radius) continue;
        const dmg = r.damage * Math.max(0, 1 - dist / ROCKET_SPEC.radius);
        if (dmg <= 0 || !this.explosionReaches(point, center)) continue;
        bot.blastFrom = point;
        this.applyBotDamage(bot, dmg, center, false, ROCKET_SPEC.name, true, false, 'launcher');
        hitBot = true;
      }
      const targetHits = this.trainingHitsIn((body, head) => {
        const dist = Math.min(body.distanceTo(point), head.distanceTo(point));
        const dmg = r.damage * Math.max(0, 1 - dist / ROCKET_SPEC.radius);
        return dmg > 0 && this.explosionReaches(point, body) ? dmg : 0;
      });
      if (hitBot || targetHits.size > 0) this.player.shotsHit += 1;
      this.creditTrainingShot(targetHits);

      // 自爆ダメージ(0.35倍で自殺しにくく)
      if (this.player.alive) {
        const selfDist = this.player.position.distanceTo(point);
        // 近接爆風シェイク(ダメージ判定不問・距離比例)
        const blastShake = Math.max(0, 1 - selfDist / ROCKET_SPEC.radius) * 0.55;
        if (blastShake > 0.01) this.addShake(blastShake);
        if (selfDist < SELF_RADIUS && this.explosionReaches(point, this.player.position)) {
          // 自爆は迷彩バフで増やさない。報酬強化がプレイヤーへの罰へ反転しないよう基礎値固定。
          const rawDmg = ROCKET_SPEC.selfDamage * Math.max(0, 1 - selfDist / SELF_RADIUS);
          const selfDmg = rawDmg * SELF_FACTOR;
          if (selfDmg > 0 && this.config.mode !== 'training') {
            const died = this.player.takeDamage(selfDmg);
            if (selfDist < 4) this.sounds.tinnitus((4 - selfDist) / 4);
            this.tookDamage = true;
            this.haptic(120, 0.6, 0.7);
            this.addShake(Math.min(0.7, selfDmg * 0.012));
            this.addUltCharge(selfDmg * ULT_ON_DAMAGE_PER_HP);
            this.incoming.push(this.incomingAngle(point));
            this.sounds.hurt();
            this.tracker.onPlayerDamaged();
            this.sounds.playerBodyHit(Math.sin(this.incomingAngle(point)), Math.min(1, selfDmg / 100));
            if (died) {
              this.feed.push({
                killer: PLAYER_NAME,
                victim: PLAYER_NAME,
                weapon: ROCKET_SPEC.name,
                headshot: false,
              });
              this.sounds.death();
              this.notePlayerDeath();
            }
          }
        }
      }

      // ロケット爆発による破壊可能プロップへのダメージ(100%適用・距離減衰あり)
      for (const [handle, prop] of this.breakableProps) {
        const dist = prop.pos.distanceTo(point);
        if (dist > ROCKET_SPEC.radius) continue;
        const dmg = r.damage * Math.max(0, 1 - dist / ROCKET_SPEC.radius);
        if (dmg > 0) this.applyPropDamage(handle, dmg);
      }

      // メッシュ後始末
      this.scene.remove(r.mesh);
    }
    this.rockets = kept;
  }

  private clearRockets(): void {
    for (const r of this.rockets) {
      this.scene.remove(r.mesh);
    }
    this.rockets = [];
  }

  // ── R33 特殊武器メソッド ──────────────────────────────────────────────────

  private fireBowArrow(chargeS: number): void {
    if (!this.player.alive) return;
    if (this.bowProjectiles.length >= 8) return;
    const fwd = this.cameraForward();
    const origin = this.player.eyePosition.clone().addScaledVector(fwd, 0.4);
    const vel = fwd.clone().multiplyScalar(100); // 強化: 矢速80→100m/s(偏差撃ちの負担軽減)
    const darkMatter = this.activeWeapon.def.masteryCamo === 'dark-matter';
    const shaft = darkMatter ? null : this.viewModel.thrown('arrow');
    const mesh = shaft ?? new THREE.Mesh(
      this.bowArrowGeo,
      (darkMatter ? this.darkBowArrowMat : this.bowArrowMat).clone(),
    );
    const lag = new THREE.Vector3();
    if (shaft) {
      this.viewModel.muzzleWorldPosition(lag).sub(origin);
      const streak = new THREE.Mesh(this.bowArrowGeo, this.bowStreakMat);
      streak.rotation.x = Math.PI / 2;
      streak.scale.set(1, 4, 1);
      streak.position.z = 0.9;
      shaft.add(streak);
    }
    mesh.quaternion.setFromUnitVectors(shaft ? ARROW_AHEAD : WORLD_UP, fwd.clone().normalize());
    mesh.position.copy(origin).add(lag);
    this.scene.add(mesh);
    const trailGroup = new THREE.Group();
    this.scene.add(trailGroup);
    const damageMultiplier = bowChargeMultiplier(chargeS);
    const damage = this.activeWeapon.def.damage * damageMultiplier;
    this.bowProjectiles.push({
      mesh, trailGroup, real: shaft !== null, lag, pos: origin.clone(), from: this.player.eyePosition.clone(), vel, damage, timer: 0,
      def: this.activeWeapon.def, // 着弾前に持ち替えても、撃った弓の記録と倍率を使う
    });
    this.addShake(0.06 * (0.5 + chargeS / 1.2 * 0.5));
    this.countShotFired();
  }

  private strikeWithArrow(
    arrow: { damage: number; def: Weapon['def'] },
    bot: Bot,
    point: THREE.Vector3,
    part: HitPart,
  ): void {
    const head = part === 'head';
    this.player.shotsHit += 1;
    if (head) this.player.headshots += 1;
    const dmg = arrow.damage * partMultiplier(part, arrow.def.headshotMultiplier);
    this.applyBotDamage(bot, dmg, point, head, arrow.def.name, true, false, arrow.def.class);
    this.effects.hitPuff(point, point.clone().sub(this.player.eyePosition).normalize(), 1.1, head);
    if (head) this.sounds.headshot();
  }

  private arrowLands(vel: THREE.Vector3, point: THREE.Vector3, surface: FxSurface): void {
    const dir = vel.clone().normalize();
    this.effects.combat.impact(point, dir.clone().negate(), surface, dir, 0.6, false);
  }

  /** 当たった所に矢を残す。見た目だけで、当たり判定は無い */
  private stickArrow(mesh: THREE.Mesh, vel: THREE.Vector3, point: THREE.Vector3): void {
    mesh.clear();
    mesh.position.copy(point).addScaledVector(vel.clone().normalize(), -0.19);
    this.stuckArrows.push({ mesh, left: 9 });
    if (this.stuckArrows.length > 12) this.scene.remove(this.stuckArrows.shift()!.mesh);
  }

  private updateBowProjectiles(dt: number): void {
    for (const a of this.stuckArrows) a.left -= dt;
    while (this.stuckArrows.length > 0 && this.stuckArrows[0]!.left <= 0) this.scene.remove(this.stuckArrows.shift()!.mesh);
    const GRAVITY = 3.5;
    const MAX_LIFE = 6;
    const kept: typeof this.bowProjectiles = [];
    for (const p of this.bowProjectiles) {
      p.timer += dt;
      p.vel.y -= GRAVITY * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos).addScaledVector(p.lag, Math.max(0, 1 - p.timer / 0.25));
      if (p.vel.length() > 0.001) {
        p.mesh.quaternion.setFromUnitVectors(p.real ? ARROW_AHEAD : WORLD_UP, p.vel.clone().normalize());
      }
      // この刻みで通った区間を丸ごと調べる(初回は目の位置から)。当たりが無ければ中心距離で補う
      const swept = sweepProjectile(this.shotCast, this.tagOf, p.from, p.pos, true);
      p.from.copy(p.pos);
      const targetHits: TrainingHits = new Map();
      let detonated = swept !== null;
      if (swept?.tag?.kind === 'bot') {
        const { bot, part } = swept.tag;
        this.strikeWithArrow(p, bot, swept.point, projectilePart(part, bot.kind, swept.point.y - bot.position.y));
      } else if (swept?.tag?.kind === 'trainingTarget') {
        const head = swept.tag.part === 'head';
        const damage = p.damage * (head ? p.def.headshotMultiplier : 1);
        targetHits.set(swept.tag.target, { damage, headshot: head, point: swept.point });
        this.arrowLands(p.vel, swept.point, 'wood');
      } else if (swept) {
        this.arrowLands(p.vel, swept.point, swept.tag?.kind === 'world' ? swept.tag.surface ?? 'dirt' : 'dirt');
        if (p.real) this.stickArrow(p.mesh, p.vel, swept.point);
      }
      if (!detonated) {
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          if (p.pos.distanceTo(bot.position) < 0.55 && this.explosionReaches(p.pos, bot.position)) {
            this.strikeWithArrow(p, bot, p.pos.clone(), partFromHitHeight(p.pos.y - bot.position.y, HIP_OFFSET_Y));
            detonated = true;
            break;
          }
        }
      }
      if (!detonated && p.timer >= MAX_LIFE) detonated = true;
      if (detonated) {
        if (targetHits.size > 0) this.player.shotsHit += 1;
        this.creditTrainingShot(targetHits);
        if (!this.stuckArrows.some((a) => a.mesh === p.mesh)) this.scene.remove(p.mesh);
        for (const child of p.trailGroup.children) {
          (child as THREE.Line).geometry.dispose();
          ((child as THREE.Line).material as THREE.Material).dispose();
        }
        this.scene.remove(p.trailGroup);
        if (!p.real) (p.mesh.material as THREE.Material).dispose();
      } else {
        kept.push(p);
      }
    }
    this.bowProjectiles = kept;
  }

  private clearBowProjectiles(): void {
    for (const a of this.stuckArrows) this.scene.remove(a.mesh);
    this.stuckArrows = [];
    for (const p of this.bowProjectiles) {
      this.scene.remove(p.mesh);
      if (!p.real) (p.mesh.material as THREE.Material).dispose();
      for (const child of p.trailGroup.children) {
        (child as THREE.Line).geometry?.dispose();
        ((child as THREE.Line).material as THREE.Material)?.dispose();
      }
      this.scene.remove(p.trailGroup);
    }
    this.bowProjectiles = [];
  }

  /** 風が土ぼこりを上げる床。宙にいる間は上げない */
  private gustFloor(): number {
    return this.player.grounded ? this.player.position.y - PLAYER_FEET_OFFSET : -Infinity;
  }

  private fireFanShot(spreadRad: number): void {
    if (!this.player.alive) return;
    const weapon = this.activeWeapon;
    const origin = this.player.eyePosition;
    const scopedShot = weapon.adsProgress > 0.85;
    const muzzle = scopedShot
      ? origin.clone().addScaledVector(this.cameraForward(), 0.4)
      : this.viewModel.muzzleWorldPosition(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const base = this.cameraForward();
    const HALF_SPAN_RAD = weapon.def.pelletSpreadDeg * DEG; // F6: def駆動(鉄扇=24°)へ。ハードコード撤去
    const results = new Map<Bot, ShotHit>();
    const trainingResults: TrainingHits = new Map();
    for (let i = 0; i < weapon.def.pellets; i += 1) {
      const yawOff = fanPelletYaw(i, weapon.def.pellets, HALF_SPAN_RAD) + (Math.random() - 0.5) * spreadRad * 0.3;
      const dir = base.clone().addScaledVector(right, Math.tan(yawOff)).normalize();
      this.tracePellet(origin, dir, muzzle, results, trainingResults, i);
    }
    this.effects.fanWind(muzzle, base, this.gustFloor());
    this.countShotFired();
    // 何人を貫いても1射の命中は1(命中率を100%以下にする)
    if (results.size > 0 || trainingResults.size > 0) this.player.shotsHit += 1;
    this.creditTrainingShot(trainingResults);
    let kills = 0;
    for (const [bot, result] of results) {
      if (result.headshot) this.player.headshots += 1;
      if (this.applyBotDamage(bot, result.damage, result.point, result.headshot, weapon.def.name, true, false, weapon.def.class)) kills += 1;
    }
    if (kills >= 2) {
      const out: MedalEvent[] = [];
      this.tracker.onCollateral(kills, out);
      this.emitMedals(out);
    }
  }

  private fireStaffBolt(): void {
    if (!this.player.alive) return;
    if (this.staffProjectiles.length >= 5) return;
    const fwd = this.cameraForward();
    const origin = this.player.eyePosition.clone().addScaledVector(fwd, 0.5);
    const vel = fwd.clone().multiplyScalar(70); // 強化: 雷球40→70m/s(中距離の実用化)
    const darkMatter = this.activeWeapon.def.masteryCamo === 'dark-matter';
    const bolt = darkMatter ? null : this.viewModel.thrown('bolt');
    const mesh = bolt ?? new THREE.Mesh(this.staffBoltGeo, this.darkStaffBoltMat.clone());
    const lag = new THREE.Vector3();
    if (bolt) {
      this.viewModel.muzzleWorldPosition(lag).sub(origin);
      const core = new THREE.Mesh(this.staffBoltGeo, this.staffBoltMat);
      core.scale.setScalar(0.11);
      bolt.add(core);
    }
    mesh.position.copy(origin).add(lag);
    this.scene.add(mesh);
    const sparkGroup = new THREE.Group();
    this.scene.add(sparkGroup);
    const weapon = this.activeWeapon;
    const charged = this.staffChargeTimer >= 0.8;
    const aoeRadius = 3 * (charged ? 2.5 : 1); // 強化: 完全チャージ倍率1.5→2.5(=半径7.5m)
    // R33: 完全チャージ弾はAoE300(基礎160)
    const boltDamage = charged ? weapon.def.damage * (300 / 160) : weapon.def.damage;
    this.staffProjectiles.push({
      mesh, sparkGroup, real: bolt !== null, lag, pos: origin.clone(), from: this.player.eyePosition.clone(), vel,
      damage: boltDamage, aoeRadius, timer: 0, def: weapon.def,
    });
    this.countShotFired();
  }

  /** 稲妻の向きを毎回変え、目へ向けて光らせる */
  private crackle(mesh: THREE.Mesh, size: number): void {
    mesh.quaternion.copy(this.camera.quaternion);
    if (!this.settings.reduceMotion) mesh.rotateZ(Math.random() * Math.PI * 2);
    mesh.scale.setScalar(size);
  }

  private updateStaffProjectiles(dt: number): void {
    for (const b of this.staffBursts) {
      b.left -= dt;
      const k = Math.max(0, b.left / STAFF_BURST_S);
      if (k > 0) this.crackle(b.mesh, b.size * k * (1.35 - 0.35 * k));
      else this.scene.remove(b.mesh);
    }
    if (this.staffBursts.length > 0) this.staffBursts = this.staffBursts.filter((b) => b.left > 0);
    const MAX_LIFE = 8;
    const kept: typeof this.staffProjectiles = [];
    for (const p of this.staffProjectiles) {
      p.timer += dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos).addScaledVector(p.lag, Math.max(0, 1 - p.timer / 0.3));
      if (p.real) this.crackle(p.mesh, 2.6 + 1.2 * Math.random());
      else p.mesh.scale.setScalar(1 + 0.08 * Math.sin(p.timer * 22));
      // この刻みで通った区間を丸ごと調べる(初回は目の位置から)。当たりが無ければ中心距離で補う
      const swept = sweepProjectile(this.shotCast, this.tagOf, p.from, p.pos, true);
      p.from.copy(p.pos);
      let direct: Bot | null = swept?.tag?.kind === 'bot' ? swept.tag.bot : null;
      const directTarget = swept?.tag?.kind === 'trainingTarget' ? swept.tag.target : null;
      let exploded = swept !== null;
      if (swept) p.pos.copy(swept.burst);
      if (!exploded) {
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          if (p.pos.distanceTo(bot.position) < 0.7 && this.explosionReaches(p.pos, bot.position)) {
            exploded = true;
            direct = bot;
            break;
          }
        }
      }
      if (!exploded && p.timer >= MAX_LIFE) exploded = true;
      if (exploded) {
        const point = p.pos.clone();
        let hitBot = false;
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          const dist = bot.position.distanceTo(point);
          if (bot !== direct && (dist > p.aoeRadius || !this.explosionReaches(point, bot.position))) continue;
          // 直撃した敵は定義どおりの威力。距離で弱まるのは巻き込みだけ
          const dmg = bot === direct ? p.damage : p.damage * Math.max(0, 1 - dist / p.aoeRadius);
          if (dmg > 0) {
            this.applyBotDamage(bot, dmg, bot.position.clone(), false, p.def.name, true, false, p.def.class);
            this.botStunUntil.set(bot, this.elapsed + 0.5);
            hitBot = true;
          }
        }
        const targetHits = this.trainingHitsIn((body, _head, target) => {
          if (target === directTarget) return p.damage;
          const splash = p.damage * Math.max(0, 1 - body.distanceTo(point) / p.aoeRadius);
          return splash > 0 && this.explosionReaches(point, body) ? splash : 0;
        });
        if (hitBot || targetHits.size > 0) this.player.shotsHit += 1;
        this.creditTrainingShot(targetHits);
        this.effects.staffAoe(point, p.aoeRadius);
        const { pan, distance } = this.panAndDistance(point);
        this.sounds.staffImpact();
        if (distance < 25) this.sounds.explosion(pan, distance);
        this.addShake(0.12 * (1 - Math.min(1, distance / 20)));
        if (p.real) {
          p.mesh.position.copy(point);
          this.staffBursts.push({ mesh: p.mesh, left: STAFF_BURST_S, size: Math.min(34, p.aoeRadius * 7) });
        } else {
          this.scene.remove(p.mesh);
          (p.mesh.material as THREE.Material).dispose();
        }
        this.scene.remove(p.sparkGroup);
      } else {
        kept.push(p);
      }
    }
    this.staffProjectiles = kept;
  }

  private clearStaffProjectiles(): void {
    for (const b of this.staffBursts) this.scene.remove(b.mesh);
    this.staffBursts = [];
    for (const p of this.staffProjectiles) {
      this.scene.remove(p.mesh);
      if (!p.real) (p.mesh.material as THREE.Material).dispose();
      this.scene.remove(p.sparkGroup);
    }
    this.staffProjectiles = [];
  }

  private fireBeam(spreadRad: number): void {
    if (!this.player.alive) return;
    const weapon = this.activeWeapon;
    const origin = this.player.eyePosition;
    const scopedShot = weapon.def.scope === true && weapon.adsProgress > 0.85;
    const muzzle = scopedShot
      ? origin.clone().addScaledVector(this.cameraForward(), 0.4)
      : this.viewModel.muzzleWorldPosition(new THREE.Vector3());
    const base = this.cameraForward();
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const { yaw: yOff, pitch: pOff } = coneOffset(spreadRad, Math.random);
    const dir = base.clone()
      .addScaledVector(right, Math.tan(yOff))
      .addScaledVector(up, Math.tan(pOff))
      .normalize();
    const results = new Map<Bot, ShotHit>();
    const trainingResults: TrainingHits = new Map();
    for (let tick = 0; tick < 3; tick += 1) {
      this.tracePellet(origin, dir, muzzle, results, trainingResults, tick);
    }
    // ビームライン描画(penetration先も含め遠くまで)
    const reach = weapon.def.range;
    const hitResult = this.castRay(origin, dir, reach, this.player.body);
    const hitPoint = hitResult
      ? origin.clone().addScaledVector(dir, hitToi(hitResult))
      : origin.clone().addScaledVector(dir, reach);
    this.effects.beamLine(muzzle, hitPoint, weapon.def.masteryCamo === 'dark-matter');
    this.countShotFired();
    if (results.size > 0 || trainingResults.size > 0) this.player.shotsHit += 1;
    this.creditTrainingShot(trainingResults);
    let kills = 0;
    for (const [bot, result] of results) {
      if (result.headshot) this.player.headshots += 1;
      if (this.applyBotDamage(bot, result.damage, result.point, result.headshot, weapon.def.name, true, scopedShot, weapon.def.class)) kills += 1;
    }
    if (kills >= 2) {
      const out: MedalEvent[] = [];
      this.tracker.onCollateral(kills, out);
      this.emitMedals(out);
    }
  }

  /** 手裏剣を1枚飛ばす(見た目だけ)。turn は左右への開き。手元と同じ形で飛ばせたら true */
  private fireShurikenDisc(hitPoint: THREE.Vector3 | null = null, turn = 0): boolean {
    if (this.shurikenDiscs.length >= 28) {
      const old = this.shurikenDiscs.shift();
      if (old) this.dropShurikenDisc(old);
    }
    const dir = this.cameraForward().applyAxisAngle(WORLD_UP, turn);
    const darkMatter = this.activeWeapon.def.masteryCamo === 'dark-matter';
    const star = darkMatter ? null : this.viewModel.thrown('star');
    const pos = this.player.eyePosition.clone().addScaledVector(dir, 0.3);
    let group: THREE.Group;
    if (star) {
      // 当たりは撃った瞬間に決まっている。見た目だけを、円盤の口から着弾点へ飛ばす
      const goal = hitPoint ?? pos.clone().addScaledVector(dir, 60);
      this.viewModel.muzzleWorldPosition(pos);
      dir.copy(goal).sub(pos).normalize();
      group = new THREE.Group();
      star.rotation.x = -0.55;
      star.scale.setScalar(1.3);
      group.add(star);
      group.position.copy(pos);
      group.lookAt(goal);
      this.scene.add(group);
    } else {
      group = this.effects.shurikenDiscFly(pos, dir, darkMatter);
    }
    const vel = dir.multiplyScalar(SHURIKEN_DISC_SPEED);
    // F8: fireShot(hitscan)の着弾点があれば飛行時間=距離/速度でクランプ(無ければ従来0.5s)
    const life = shurikenDiscLife(hitPoint ? hitPoint.distanceTo(pos) : null, SHURIKEN_DISC_SPEED);
    this.shurikenDiscs.push({ group, pos: pos.clone(), vel, timer: 0, life, star });
    return star !== null;
  }

  private dropShurikenDisc(d: (typeof this.shurikenDiscs)[number]): void {
    if (!d.star) {
      for (const child of d.group.children) {
        (child as THREE.Line).geometry?.dispose();
        ((child as THREE.Line).material as THREE.Material)?.dispose();
      }
    }
    this.scene.remove(d.group);
  }

  private updateShurikenDiscs(dt: number): void {
    const kept: typeof this.shurikenDiscs = [];
    for (const d of this.shurikenDiscs) {
      d.timer += dt;
      d.pos.addScaledVector(d.vel, dt);
      d.group.position.copy(d.pos);
      if (d.star) d.star.rotation.y -= dt * 46;
      else d.group.rotation.z += dt * 28;
      if (d.timer < d.life) kept.push(d);
      else this.dropShurikenDisc(d);
    }
    this.shurikenDiscs = kept;
  }

  private clearShurikenDiscs(): void {
    for (const d of this.shurikenDiscs) this.dropShurikenDisc(d);
    this.shurikenDiscs = [];
  }

  // F8: 最至近のbot着弾点を返す(手裏剣discの飛行打ち切りに使う。非ヒットはnull)
  private fireShot(spreadRad: number): THREE.Vector3 | null {
    if (!this.player.alive) return null;
    this.player.shotsFired += 1;
    if (this.trainingStats) this.trainingStats.shotsFired += 1;
    this.haptic(55, 0.15, 0.4); // 発砲のリコイル振動(トリガー1引きにつき1回)
    const weapon = this.activeWeapon;
    const origin = this.player.eyePosition;
    // スコープ覗き込み中は銃が引っ込んで隠れるため、トレーサーは視線基点から出す
    const scopedShot = weapon.def.scope === true && weapon.adsProgress > 0.85;
    const muzzle = scopedShot
      ? origin.clone().addScaledVector(this.cameraForward(), 0.4)
      : this.viewModel.muzzleWorldPosition(new THREE.Vector3());
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const pelletSpreadRad = weapon.def.pelletSpreadDeg * DEG;

    // ペレット武器は1発の命中・部位を集約して扱う
    const results = new Map<Bot, ShotHit>();
    const trainingResults = this.config.mode === 'training'
      ? new Map<TrainingTarget, { damage: number; headshot: boolean; point: THREE.Vector3 }>()
      : undefined;

    // 基準方向を1回だけ算出。バレットマグネティズムで対象が極近ならわずかに寄せる。
    // 曲げ角は強度に加えて距離でも減衰させ、遠距離での過剰な自動命中を防ぐ。
    // スコープ覗き込み中(クイックスコープ成立後)はやや広く強く吸い込む(BO2の当て感)
    const magConeDeg = scopedShot ? BULLET_MAG_CONE_SCOPED_DEG : BULLET_MAG_CONE_DEG;
    const magMaxDeg = scopedShot ? BULLET_MAG_MAX_SCOPED_DEG : BULLET_MAG_MAX_DEG;
    let base = this.cameraForward();
    if (this.aimAssistTargetDir && this.aimAssistTargetAngle <= magConeDeg * DEG) {
      const maxBend =
        magMaxDeg *
        DEG *
        this.settings.aimAssistStrength *
        distanceFactor(this.aimAssistTargetDist, weapon.def.range);
      const frac = bulletBendFraction(this.aimAssistTargetAngle, maxBend);
      if (frac > 0) base = base.lerp(this.aimAssistTargetDir, frac).normalize();
    }

    // ── スナイパースナップアシスト ──
    // scope武器のADS完全時(adsProgress>0.85)に ~1.2° 円錐内の可視ターゲットを胸へスナップ。
    // 「絶対当たる」: 手動照準が円錐内なら必ず胴体に当たる。ヘッド誘導なし=公平感(胴スナップ)。
    // BO2アシスト/バレットマグネティズムとは独立した追加層。距離999m有効。
    // botには影響なし: fireShot はプレイヤー専用。gungame/training でも同条件。
    // V32修正: エイムアシスト設定を尊重(マグネティズムと同じトグル規約)
    if (scopedShot && this.settings.aimAssist) {
      const snapCand = this.aimAssistTarget(weapon.def.range);
      // A2-3: 200m超では実効コーンを 4m横断相当の角度に上限。遠距離スナップを適切に絞る
      const effSnapConeRad = snapCand
        ? Math.min(SNIPER_SNAP_CONE_DEG * DEG, Math.atan(4 / snapCand.dist))
        : SNIPER_SNAP_CONE_DEG * DEG;
      if (snapCand && snapCand.angle <= effSnapConeRad) {
        if (weapon.def.class === 'sniper') {
          // R59④: 胴固定スナップを廃止 — クロスヘアと真の角度が最小の“可視”部位へ。
          // 頭が明確に近ければ頭に当たる(狙いの正当な報酬)、胴が近ければ従来どおり胴。
          // 部位ごとに可視判定済みなので壁に吸われるケースもない(旧chestBlockedを包含)
          const np = this.sniperNearestPartAim(snapCand.bot, weapon.def.range);
          base = (np ? np.dir : snapCand.dir).clone().normalize();
        } else {
          const bp = snapCand.bot.position;
          const chest = new THREE.Vector3(bp.x, bp.y + 0.15, bp.z);
          // V32修正: 胸点が遮蔽されている(頭出しだけの敵)なら可視エイム点へフォールバック
          // (胸へ曲げて壁に吸われる=「絶対当たる」の逆効果を防ぐ)
          const chestBlocked = this.castRay(
            origin,
            chest.clone().sub(origin).normalize(),
            origin.distanceTo(chest) - 0.4,
            this.player.body,
            (c) => {
              const k = this.tags.get(c.handle)?.kind;
              return k === 'world' || k === 'boundary';
            },
          );
          if (chestBlocked) {
            base = snapCand.dir.clone().normalize(); // 可視部位(頭出し等)へのスナップ
          } else {
            const snapVec = chest.clone().sub(origin);
            const snapLen = snapVec.length();
            if (snapLen > 1e-4) base = snapVec.multiplyScalar(1 / snapLen);
          }
        }
      }
    }

    for (let i = 0; i < weapon.def.pellets; i += 1) {
      const offset = coneOffset(spreadRad + pelletSpreadRad, Math.random);
      const dir = base
        .clone()
        .addScaledVector(right, Math.tan(offset.yaw))
        .addScaledVector(up, Math.tan(offset.pitch))
        .normalize();
      this.tracePellet(origin, dir, muzzle, results, trainingResults, i);
    }

    if (results.size > 0 || (trainingResults?.size ?? 0) > 0) this.player.shotsHit += 1;
    if (trainingResults) this.creditTrainingShot(trainingResults);

    let kills = 0;
    // F8: 最至近のbot着弾点(手裏剣discのスナップ先)
    let nearestHit: THREE.Vector3 | null = null;
    let nearestHitD2 = Infinity;
    for (const [bot, result] of results) {
      if (result.headshot) this.player.headshots += 1;
      if (
        this.applyBotDamage(
          bot,
          result.damage,
          result.point,
          result.headshot,
          weapon.def.name,
          true,
          weapon.def.scope === true,
          weapon.def.class,
          result.part,
        )
      ) {
        kills += 1;
      }
      const hd2 = result.point.distanceToSquared(origin);
      if (hd2 < nearestHitD2) {
        nearestHitD2 = hd2;
        nearestHit = result.point;
      }
      // F7: 手裏剣命中スパーク音+着弾エフェクト
      if (weapon.def.special === 'shuriken') {
        this.sounds.shurikenHit();
        this.effects.shurikenImpact(result.point);
      }
    }
    if (nearestHit) {
      const at = this.panAndDistance(nearestHit);
      this.sounds.fleshImpact(at.pan, at.distance);
    }
    // 1トリガーで2体以上 = コラテラル(ショットガンのペレット拡散、R59③からはSRの
    // 敵貫通連鎖でも成立=一直線の敵を1発で撃ち抜くとコラテラルメダルが自然に乗る)
    if (kills >= 2) {
      const out: MedalEvent[] = [];
      this.tracker.onCollateral(kills, out);
      this.emitMedals(out);
    }
    return nearestHit;
  }

  // 1本の弾道を追う。世界ジオメトリに当たった場合は貫通力の範囲で壁を抜ける。
  // 通常武器: 従来どおり壁1枚のみ・bot/標的ヒットで停止(挙動不変)。
  // R59③ SR(sniperクラス): 何にヒットしても停止しない — 敵は減衰なしで貫通して後ろの敵へ
  // 連鎖(部位判定は各ヒットごと)、壁は枚数無制限(累積減衰に下限0.35)、死体/訓練標的/味方も
  // 素通し。跳弾はなし。bot側の射撃レイ(botFire)は不変=プレイヤー専用の爽快感。
  private tracePellet(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    muzzle: THREE.Vector3,
    results: Map<Bot, ShotHit>,
    trainingResults?: Map<TrainingTarget, { damage: number; headshot: boolean; point: THREE.Vector3 }>,
    pelletIndex = 0,
  ): void {
    const weapon = this.activeWeapon;
    // 散弾の1粒は、当たった跡も散る物も小さい
    const pelletScale = weapon.def.pellets > 1 ? 0.35 : 1;
    const pierceAll = sniperPiercesAll(weapon.def.class);
    const maxLegs = pierceAll ? SNIPER_PIERCE_MAX_LEGS : 2;
    let from = origin.clone();
    let tracerFrom = muzzle;
    let remainingRange = weapon.def.range;
    let traveled = 0;
    let damageFactor = 1;
    // R59③: 貫通済みコライダーの恒久除外セット。同一bot(胴→頭)の多重ヒットと
    // ゼロ前進による無限ループを構造的に防ぐ(maxLegs上限と二重の安全網)
    const pierced = new Set<number>();

    // 契約(line ~537): boundary(ghost壁)は弾/視線/斬撃が素通りする。predicateでレイから
    // 完全に除外し、境界の奥にある本当の着弾(またはレンジ切れ)まで貫通させる
    // (playerCanSee/hasLineOfSightと同じ除外原則。以前はboundaryヒットで弾道を打ち切って
    // いたため、この関数だけ契約上の「素通り」に反していた=R57 ⑥任意LOW)
    const passRay = (c: RAPIER.Collider): boolean =>
      this.tags.get(c.handle)?.kind !== 'boundary' && !pierced.has(c.handle);

    for (let leg = 0; leg < maxLegs; leg += 1) {
      const hit = this.castRayWithNormal(from, dir, remainingRange, this.player.body, passRay);
      const end = hit
        ? from.clone().addScaledVector(dir, hitToi(hit))
        : from.clone().addScaledVector(dir, remainingRange);
      // 散弾は数本だけ光らせる。全部光ると、束の線に見える
      if (pelletIndex % 3 === 0) {
        const suppressed = this.viewModel.suppressed;
        this.effects.tracer(
          tracerFrom,
          end,
          weapon.def.tracerColor,
          weapon.def.masteryCamo === 'dark-matter',
          true,
          suppressed ? 0.35 : 1,
        );
      }
      if (leg === 0 && weapon.def.class === 'sniper') this.effects.combat.vapor(tracerFrom, end);
      this.killcam.recordShot(tracerFrom, end, weapon.def.tracerColor, this.elapsed, true);
      if (!hit) return;
      const toi = hitToi(hit);

      // SR連鎖: 非worldヒットを素通しして弾道を継続する共通処理
      const advanceThrough = (): void => {
        traveled += toi;
        remainingRange = Math.max(0, remainingRange - toi);
        from = end.clone().addScaledVector(dir, 0.01);
        tracerFrom = from;
      };

      const tag = this.tags.get(hit.collider.handle);
      if (tag?.kind === 'trainingTarget' && !tag.target.isDown && trainingResults) {
        const distance = traveled + toi;
        const base = damageAtDistance(weapon.def.damage, distance, weapon.def.falloff);
        // damageFactor(壁減衰)はSRの連鎖時のみ適用(通常武器の従来挙動=満額を不変に保つ)
        const damage =
          base *
          (tag.part === 'head' ? (weapon.def.headshotMultiplier ?? 2) : 1) *
          (pierceAll ? damageFactor : 1);
        const entry = trainingResults.get(tag.target) ?? { damage: 0, headshot: false, point: end };
        entry.damage += damage;
        entry.headshot = entry.headshot || tag.part === 'head';
        entry.point = end;
        trainingResults.set(tag.target, entry);
        if (!pierceAll) return;
        // 訓練標的も貫通対象(後ろの標的へ連鎖)
        pierced.add(tag.target.bodyCollider.handle);
        pierced.add(tag.target.headCollider.handle);
        advanceThrough();
        continue;
      }
      if (tag?.kind === 'bot' && tag.bot.alive) {
        if (tag.bot.team === PLAYER_TEAM) {
          // 味方への誤射はダメージなし。通常武器は弾が止まる(従来)、SRは素通しで奥へ
          if (!pierceAll) return;
        } else {
          const distance = traveled + toi;
          let part: HitPart = tag.part;
          // 高さによる部位再分類は人型のみ。戦車/ドローン等は車体下部が「脚」扱いで
          // 減衰しないようbody満額を維持する(弱点=headコライダーは別枠で成立)
          if (part === 'body' && (tag.bot.kind === 'humanoid' || tag.bot.kind === 'master' || tag.bot.kind === 'giant')) {
            part = partFromHitHeight(end.y - tag.bot.position.y, HIP_OFFSET_Y);
          }
          const base = damageAtDistance(weapon.def.damage, distance, weapon.def.falloff);
          const damage = base * partMultiplier(part, weapon.def.headshotMultiplier) * damageFactor;
          const entry = results.get(tag.bot) ?? {
            damage: 0,
            headshot: false,
            point: end,
            part,
          };
          entry.damage += damage;
          entry.headshot = entry.headshot || part === 'head';
          if (part === 'head') entry.part = part;
          entry.point = end;
          results.set(tag.bot, entry);
          if (!pierceAll) return;
        }
        // SR: このbotの全コライダーを除外して継続=胴→頭の二重ヒット防止+後ろの敵へ連鎖
        // (敵体の貫通はダメージ減衰なし=コラテラルの爽快感を最大化)
        pierced.add(tag.bot.bodyCollider.handle);
        pierced.add(tag.bot.headCollider.handle);
        for (const c of tag.bot.extraColliders) pierced.add(c.handle);
        advanceThrough();
        continue;
      }

      if (tag?.kind !== 'world' || !hit.normal) {
        // 死体など非worldタグ: 通常武器は停止(従来)、SRは素通し
        if (!pierceAll) return;
        pierced.add(hit.collider.handle);
        advanceThrough();
        continue;
      }
      const surface = this.surfaceAt(hit.collider.handle, hit.normal.y);
      this.effects.impact(end, new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z), surface, dir, pelletScale);
      const ip = this.panAndDistance(end);
      this.sounds.impactSurface(soundOf(surface), ip.pan, ip.distance);

      // 破壊可能プロップへのダメージ: 武器ダメージの50%を適用
      this.applyPropDamage(hit.collider.handle, weapon.def.damage * 0.5);

      if (!pierceAll && (leg > 0 || weapon.def.penetrationM <= 0)) return;

      // 壁の厚みを反対側から測る。通常武器は貫通力以下なら減衰した弾が抜ける(1枚のみ)。
      // SRは4.5m(SNIPER_WALL_PROBE_M)まで計測して分厚いスラブも撃ち抜く。back面が
      // 見つからない厚み(地形/山)は弾が地中に埋まる=そこで停止
      const maxDepth = pierceAll
        ? Math.max(weapon.def.penetrationM, SNIPER_WALL_PROBE_M)
        : weapon.def.penetrationM;
      const probe = end.clone().addScaledVector(dir, maxDepth);
      const back = this.castRayWithNormal(
        probe,
        dir.clone().negate(),
        maxDepth - 0.005,
        this.player.body,
        passRay,
      );
      if (!back || !back.normal) return;
      const thickness = maxDepth - hitToi(back);
      if (pierceAll) {
        // 累積係数に下限0.35: 壁N枚後も致命傷が残る(黒鷲180×0.35=63、HS 119.7=頭OSK維持)
        damageFactor = sniperWallDamageFactor(damageFactor, thickness, weapon.def.penetrationM);
      } else {
        const factor = penetrationFactor(thickness, maxDepth);
        if (factor <= 0) return;
        damageFactor *= factor;
      }

      const exit = probe.clone().addScaledVector(dir, -hitToi(back));
      this.effects.impact(exit, new THREE.Vector3(back.normal.x, back.normal.y, back.normal.z), surface, dir.clone().negate(), pelletScale);
      traveled += toi + thickness;
      remainingRange = Math.max(0, remainingRange - toi - thickness);
      from = exit.clone().addScaledVector(dir, 0.01);
      tracerFrom = from.clone();
    }
  }

  // 戻り値: このダメージでBOTが倒れたか(コラテラル集計に使う)
  private applyBotDamage(
    bot: Bot,
    damage: number,
    point: THREE.Vector3,
    headshot: boolean,
    weaponName: string,
    grantUlt = true,
    scopeKill = false,
    srcClass: WeaponClass | null = null,
    part: HitPart = headshot ? 'head' : 'body',
  ): boolean {
    // takeDamage前の満タン判定(one-shotメダル用)
    const fullHp = bot.hp >= bot.maxHp;
    let finalDamage = damage;
    if (this.exoticDamageBoost > 1 && srcClass !== null) {
      finalDamage *= this.exoticDamageBoost;
    }
    // painDir: humanoidが被弾方向へ振り向く材料(bot→射手=プレイヤー)。tank/turret/droneは
    // 全周維持なので影響なし、方向不明経路も takeDamage 側で全周フォールバック
    const toShooter = this.player.eyePosition.clone().sub(bot.position);
    // R53-W2: ゾンビ経済のダメージ修飾は一箇所に集約(旧zombiePerkDamageMulは
    // compose一本化で撤去。double-tap/PaPのダメージ倍率は武器def.damage自体に
    // 焼き込み済みなのでここでは触れない=二重計上を避ける)
    if (bot.kind === 'zombie') {
      if (bot.tier === 'boss' && this.zombie.zombieCharmEffect?.bossDamageMultiplier) {
        finalDamage *= this.zombie.zombieCharmEffect.bossDamageMultiplier;
      }
      if (bot.zombieVariant === 'shell' && !headshot && bot.facingDot(toShooter) > 0.3) {
        finalDamage *= 1 - SHELL_FRONT_REDUCTION;
        this.sounds.shellHit();
      }
      // ★V-A MEDIUM修正: インスタキルはボス非適用(instaKillApplies参照。nukeと対称)
      if (instaKillApplies(this.zombie.zombieInstaKillTimer, bot.tier)) {
        finalDamage = Math.max(finalDamage, bot.hp + 1);
      }
    }
    bot.shamble?.wound(point.y - bot.position.y + 0.8, finalDamage, bot.maxHp);
    this.duel.deal(bot.uid, Math.min(finalDamage, bot.hp));
    const died = bot.takeDamage(finalDamage, toShooter, part);
    if (died) this.duel.forget(bot.uid);
    // ゾンビ経済: 命中+10 / キル+60 / HSキル+110 / 近接キル+130 / ボスキル+500ボーナス
    if (bot.kind === 'zombie') {
      // R54 音響2: 被弾/死亡ボイス(距離カリング/スロットルはSoundKit側で内蔵)
      const zv = this.panAndDistance(bot.position);
      this.sounds.zombieVocal(died ? 'death' : 'hurt', zv.pan, zv.distance, bot.uid % 3);
      if (died) {
        this.zombie.zombieKills += 1;
        // ★V一括修正: charm解放条件(bossdmg=ボス10体)の入力。summary.zombieBossKillsへ供給
        if (bot.tier === 'boss') this.zombie.zombieBossKillCount += 1;
        const isMelee = ['近接', 'ブリンク斬撃', 'ダイブスラム', '黒帝斬撃', '雷帝斬撃'].includes(weaponName);
        let gain = isMelee ? POINTS.melee : headshot ? POINTS.hskill : POINTS.kill;
        if (bot.tier === 'boss') gain += 500;
        const added = this.zombie.addZombiePoints(gain);
        if (added > 0) this.zombie.zombiePointFloats.push({ amount: added, world: point.clone() });
        // ボス撃破: 大演出
        if (bot.tier === 'boss') {
          const bossPos = bot.position.clone();
          bossPos.y += 0.5;
          this.effects.deathBurst(bossPos, 0xff2200);
          this.effects.deathBurst(bossPos, 0xff6600);
          const groundPos = bot.position.clone();
          this.effects.shockwaveRing(groundPos, 6.0, 0xff2200);
          this.effects.explosion(bossPos, 2.5);
          this.addShake(0.8);
          this.announcements.push('巨躯を撃破！');
          if (this.zombie.zombieBossBot === bot) this.zombie.zombieBossBot = null;
        }
        // R53-W2: 特殊ゾンビ変種の死亡演出+累計メダル
        if (bot.zombieVariant === 'blast') {
          this.zombie.zombieVariantBlastExplode(bot.position.clone());
        } else if (bot.zombieVariant === 'miasma') {
          this.zombie.zombieVariantMiasmaBurst(bot.position.clone());
        }
        if (bot.zombieVariant) {
          this.zombie.zombieVariantKillCount += 1;
          if (this.zombie.zombieVariantKillCount === 100) {
            const variantOut: MedalEvent[] = [];
            this.tracker.emitManual('variant-100', variantOut);
            this.emitMedals(variantOut);
          }
        }
        // R53-W2: キル時パワーアップドロップ判定(ラウンド内上限あり)
        if (this.zombie.zombiePowerUpRoundCount < POWERUP_ROUND_CAP) {
          const kind = rollPowerUp(Math.random);
          if (kind) {
            this.zombie.zombiePowerUpRoundCount += 1;
            this.zombie.spawnZombiePowerUp(kind, bot.position.clone());
          }
        }
      } else {
        this.zombie.addZombiePoints(POINTS.hit);
      }
    }
    const pushed = toShooter.normalize().negate();
    if (bot.kind === 'tank' || bot.kind === 'drone' || bot.kind === 'turret') this.effects.combat.armorHit(point, pushed);
    else {
      this.effects.hitPuff(point, pushed, died ? 1.5 : 1, headshot);
      if (srcClass !== null && (died || headshot)) this.splashWall(point, pushed);
    }
    const emperorKit = this.activeKit();
    if (emperorKit !== 'none' && !died) this.emperorFx.hit(emperorKit, point);
    // ヘッドショットは短いきらめきと微カメラキックで差別化
    if (headshot) {
      this.effects.headshotFlare(point);
      this.addShake(0.05);
      this.scoreEvents.push({ label: 'ヘッドショット', xp: 25 });
    }
    if (died && !this.settings.reduceMotion) this.hitFreezeS = Math.max(this.hitFreezeS, headshot ? 0.045 : 0.036);
    this.damageNumbers.push({
      amount: Math.round(finalDamage),
      world: point.clone(),
      kind: died ? 'kill' : headshot ? 'head' : 'body',
    });
    // ① 戦闘引力: bot被弾/キルイベント記録(プレイヤーが交戦中の位置へ群れを引き寄せる)
    if (this.config.mode !== 'zombie' && !this.mission) {
      this.recordCombatPos(point);
    }
    if (died) {
      this.haptic(150, 0.5, 0.75); // キル確定の手応え
      // R54-F7: キル水平距離を計測(ハイライト「ロングショット」+キルカム武器バナー用)
      const killDistM = Math.round(
        Math.hypot(bot.position.x - this.player.position.x, bot.position.z - this.player.position.z),
      );
      this.maxKillDistM = Math.max(this.maxKillDistM, killDistM);
      // ファイナルキルカム: プレイヤーのキルを記録(武器名+距離はシネマ帯バナーが消費)
      if (!this.decided() && this.config.mode !== 'zombie') {
        this.killcam.noteKill(true, -1, this.bots.indexOf(bot), this.elapsed, weaponName, killDistM);
      }
      this.scoreboardDirty = true; // ★6 キル確定は即時反映
      this.player.kills += 1;
      this.player.streak += 1;
      this.noteMissionKill(bot);
      this.bestStreak = Math.max(this.bestStreak, this.player.streak);
      this.playerWeaponKills[weaponName] = (this.playerWeaponKills[weaponName] ?? 0) + 1;
      // カモチャレンジ: 表示名→武器IDの逆引きで武器別キル/HSキルを記録(近接/投擲は null=対象外)
      const camoWeaponId = weaponIdByName(weaponName);
      if (camoWeaponId) {
        this.playerKillsByWeapon[camoWeaponId] = (this.playerKillsByWeapon[camoWeaponId] ?? 0) + 1;
        if (headshot) {
          this.playerHsByWeapon[camoWeaponId] = (this.playerHsByWeapon[camoWeaponId] ?? 0) + 1;
        }
      }
      // クナイ(fists)カモ: 近接/ダイブスラム/黒帝斬撃/ブリンク斬撃/雷帝斬撃のキルを専用カウンタへ
      const isMeleeKill = ['近接', 'ダイブスラム', '黒帝斬撃', 'ブリンク斬撃', '雷帝斬撃'].includes(weaponName);
      if (isMeleeKill) {
        this.playerKillsByWeapon['fists'] = (this.playerKillsByWeapon['fists'] ?? 0) + 1;
        // ブリンク斬撃: headshots スロットを blink-slash キルカウンタとして流用
        if (weaponName === 'ブリンク斬撃') {
          this.playerHsByWeapon['fists'] = (this.playerHsByWeapon['fists'] ?? 0) + 1;
        }
      }
      if (countsAsPerson(bot)) {
        this.addKillScore(PLAYER_TEAM);
        this.spawnDogTag(bot);
      }
      this.hits.push(scopeKill ? 'snipe' : 'kill');
      this.feed.push({ killer: PLAYER_NAME, victim: bot.name, weapon: weaponName, headshot });
      this.scoreEvents.push({ label: 'キル', xp: 100 });
      if (bot.kind === 'master') {
        this.scoreEvents.push({ label: '達人撃破', xp: 500 });
      }
      // ガンゲーム: ランク進行(スコアストリーク/アナウンサーの前に処理してthis.overを確定させる)
      if (this.config.mode === 'gungame') {
        this.ggOnPlayerKill(bot, weaponName === '近接');
      }
      // BO2 スコアストリーク: ゾンビ/ガンゲーム/トレーニングモードは無効
      // T2: トレーニングは自動蘇生標的の無限キルで容易にバンクが貯まってしまい、
      // 無敵化(HK)やRC-XD凍結等の未設計な相互作用を起こすため明示的に除外する
      if (
        this.config.mode !== 'zombie' &&
        this.config.mode !== 'gungame' &&
        this.config.mode !== 'training'
      ) {
        this.announceStreakReady(this.streakManager.addScore(headshot ? 125 : 100));
      }
      if (scopeKill) this.sounds.snipeKill();
      else this.sounds.killPitchTier(Math.min(this.player.streak, 5));
      // 連続キルのアナウンサー(マイルストーンのみ。HUDのバナーと閾値を揃える)
      const callouts: Record<number, string> = {
        3: 'TRIPLE KILL',
        4: 'MULTI KILL',
        5: 'RAMPAGE',
        7: 'UNSTOPPABLE',
        10: 'GODLIKE',
      };
      const callout = callouts[this.player.streak];
      if (callout) this.sounds.announceStreak(callout, this.settings.announcerVolume);
      // R30 ストリークスティンガー(Valorant式マイルストーン音)
      if (this.player.streak === 5)       this.sounds.streakStinger(1);
      else if (this.player.streak === 10) this.sounds.streakStinger(2);
      else if (this.player.streak === 15) this.sounds.streakStinger(3);
      else if (this.player.streak === 20) this.sounds.streakStinger(4);
      else if (this.player.streak === 25) this.sounds.streakStinger(5);
      this.botDeathFx(bot);
      // ③ 黒雷帝中のキル演出: 対象位置に黒雷柱+雷鳴小
      // ※ 真の「黒い雷柱」は effects.kokuraiteiKillColumn(pos) として別担当へ依頼
      if (this.kokuraiteiMode) {
        const killPos = new THREE.Vector3(bot.position.x, bot.position.y, bot.position.z);
        // R53-W3 M3: キル演出のtier格差(雑魚/精鋭/ボスで柱・スティングが変わる)
        if (bot.tier !== 'normal') {
          this.emperorFx.column(
            new THREE.Vector3(killPos.x, killPos.y - PLAYER_FEET_OFFSET, killPos.z),
            bot.tier === 'boss' ? 1.8 : 1,
          );
        }
        this.sounds.lightningStrikeAoE(false);
        this.sounds.kokuraiKillLayer(this.player.streak); // R33: 紫電レイヤ + マルチキル轟音
        this.sounds.kokuraiKillTierSting(bot.tier);
        // 帝威: 25m内のキルは周辺(キル地点10m)の敵を怯えさせる
        if (killPos.distanceTo(this.player.position) <= 25) {
          this.applyEmperorFear(killPos, 10);
        }
        // R53-W3 M3: 刀身雷脈 — 累計(前試合まで=kokuraiKillsBase + 今試合=実キル数)100到達。
        // ★V-D HIGH修正: tracker.counts['kokurai-kill']はメダル発火回数(初キルの1回のみ≒試合数)で
        // キル数ではない。在match寄与は tracker.kokuraiKillCount(本当のキル数)を使う
        if (!this.katanaVeinsOn) {
          const total = (this.config.kokuraiKillsBase ?? 0) + this.tracker.kokuraiKillCount;
          if (total >= 100) {
            this.katanaVeinsOn = true;
            this.viewModel.setKatanaVeins(true);
            this.announcements.push('黒雷百殺 — 刀身に雷脈が刻まれた');
          }
        }
      } else if (this.raiteiMode && this.isNinja) {
        // R53-W3 M3: 雷帝キルの氷青スティング(黒雷帝優先=else側)
        this.sounds.raiteiKillSting();
      }
      if (grantUlt) this.addUltCharge(ULT_ON_KILL);

      // ── メダル検出(銃キルのみ scope/距離系を有効化。grenade/melee/slam は srcClass=null)──
      const isGun = srcClass !== null;
      const toBot = this.player.position.clone().sub(bot.position).setY(0);
      const fromBehind = toBot.dot(bot.facing()) < -0.3;
      // R57 ⑥修正2: 黒雷帝は activateKokuraitei() が darkEmperorTimer=Infinity を
      // 併せて立てるため、旧来の生フラグ(darkEmperorTimer>0 / raiteiMode / kokuraiteiMode)は
      // 黒雷帝中に3つとも真になり、メダルctxだけ dark系+kokurai系が二重発火していた
      // (効果/SFX/HUDは既に activeKit() で排他済み=非対称だった箇所)。
      // activeKit() の排他優先度(kokuraitei > dark > raitei)へ揃え、
      // 黒雷帝キルは kokuraiteiActive のみが立つようにする。
      const kit = this.activeKit();
      const ctx: KillCtx = {
        victimName: bot.name,
        victimId: bot.uid,
        headshot,
        weaponName,
        weaponClass: srcClass, // 銃以外は null=武器クラス系のメダルを出さない
        scopeWeapon: isGun && this.activeWeapon.def.scope === true,
        adsProgress: isGun ? this.activeWeapon.adsProgress : 0,
        adsAgeMs: performance.now() - this.lastAdsStartMs,
        distM: this.player.eyePosition.distanceTo(bot.position),
        victimFullHp: fullHp,
        bulletsThisShot: this.activeWeapon.def.pellets,
        fromBehind,
        grounded: this.player.grounded,
        sliding: this.player.sliding,
        wallRunning: this.player.wallRunning,
        ultActive: this.ultActive > 0,
        streak: this.player.streak,
        // R45a: 新フィールド
        crouching: this.player.crouching && !this.player.sliding,
        sprinting: this.player.sprinting,
        blinkAgeMs: (this.elapsed - this.lastBlinkElapsed) * 1000,
        reloadKillBit: this.reloadKillBit,
        magAmmoBeforeKill: isGun ? this.prevMagAmmo : undefined, // V-FINAL: 近接キルでのlast-bullet誤爆防止
        darkEmperorActive: kit === 'dark',
        raiteiActive: kit === 'raitei',
        kokuraiteiActive: kit === 'kokuraitei',
        hellMode: this.config.hellMode ?? false,
        botKind: bot.kind,
        matchKillCount: this.player.kills - this.turretKills, // 50/100撃破ちょうどのメダルを番人の撃破で飛ばさない
        matchElapsed: this.elapsed,
        playerHpRatio: this.player.alive ? this.player.hp / this.player.maxHp : 0,
      };
      const out: MedalEvent[] = [];
      this.tracker.onKill(ctx, out);
      this.emitMedals(out);
    } else {
      this.hits.push(headshot ? 'head' : 'hit');
      const scoped = this.activeWeapon.def.scope === true && this.activeWeapon.adsProgress > 0.5;
      if (headshot) this.sounds.headshot();
      else if (scoped) this.sounds.scopeBodyHit();
      else this.sounds.hit(1 + THREE.MathUtils.clamp((damage - 12) / 90, 0, 0.45));
    }
    return died;
  }

  /** 撃たれた体のすぐ後ろに壁があれば、血の跡を付ける */
  private splashWall(point: THREE.Vector3, dir: THREE.Vector3): void {
    if (!this.effects.combat.blood) return;
    const hit = this.castRayWithNormal(point, dir, 2.2, this.player.body, (c) => this.tags.get(c.handle)?.kind === 'world');
    if (!hit?.normal) return;
    const toi = hitToi(hit);
    this.effects.combat.bloodOnWall(
      point.clone().addScaledVector(dir, toi),
      new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      toi,
    );
  }

  // eliminate-count の撃破数。撃ったのがプレイヤーでも味方でも番人でも数える
  private noteMissionKill(victim: Bot): void {
    if (!this.mission || victim.team !== ENEMY_TEAM || !countsAsPerson(victim)) return;
    this.story.missionKills += 1;
    if (victim.tier === 'boss') this.story.missionBossKills += 1; // bossOnly判定(c10m5)用
  }

  private announceStreakReady(newly: readonly StreakIndex[]): void {
    for (const idx of newly) {
      const def = STREAK_DEFS[idx];
      if (def) {
        this.sounds.prepareStreaks();
        this.announcements.push(def.name + ' READY');
        this.sounds.announceMedal(1, this.settings.announcerVolume);
      }
    }
  }

  // メダルイベントを消費: HUD用に積み、XP累計・スコアトースト・アナウンサーを処理する
  private emitMedals(events: MedalEvent[]): void {
    if (events.length === 0) return;
    const tierLevel: Record<MedalTier, number> = { bronze: 1, silver: 2, gold: 3, platinum: 4 };
    let top: MedalEvent | null = null;
    for (const m of events) {
      this.medals.push(m);
      // ヘッドショットはフィードのアイコン専用。XP(headshots×25で別計上)もトーストも
      // アナウンスも対象外にする(headshotはここでは積まない=二重計上を避ける)
      if (m.id === 'headshot') continue;
      this.medalXpTotal += m.xp;
      this.scoreEvents.push({ label: m.name, xp: m.xp });
      if (!top || medalRank(m.id) > medalRank(top.id)) top = m;
    }
    if (top) {
      const vol = this.settings.announcerVolume;
      // 初解放はファンファーレ+読み上げ、以降はWebAudioスティングのみ(announceStreakと非衝突)。
      // R51-3: ゾンビは無限ラウンドで同じ実績を再達成し続けるため、非firstUnlockのスティングは
      // ゾンビモード中のみ抑制する(HUD側もバッジ非表示・左フィードのみに揃えてある)。
      // firstUnlockのファンファーレ+読み上げは非ゾンビと同じく常に鳴らす
      if (top.firstUnlock) this.sounds.announceUnlock(top.name, vol);
      else if (this.config.mode !== 'zombie') this.sounds.announceMedal(tierLevel[top.tier], vol);
    }
  }

  // ═══════════════════════════════════════════════════════════════════
  // R53-W2: PaP compose一本化 + 特殊ゾンビ変種 + パワーアップ + 特殊ラウンド + お守り
  // ═══════════════════════════════════════════════════════════════════

  // ゾンビ経済のポイント加算を一箇所に集約(double powerup中は×2)。
  // 命中/キル/ボスボーナス/rushクリア/nuke/carpenterの全てがここを通る。
  private smokeBlocks(a: THREE.Vector3, b: THREE.Vector3): boolean {
    for (const zone of this.smokeZones) {
      if (segmentDistance(a, b, zone.pos) < zone.radius * 0.75) return true;
    }
    return false;
  }

  // ── BO2 スコアストリーク: 入力受付 + 各ストリークの毎フレーム処理 ────────────────
  private updateStreaks(dt: number): void {
    const vol = this.settings.announcerVolume;
    if (!this.input.fireDown()) this.fireNeedsRelease = false;

    // ── RC-XD: 操縦中フレーム処理 ────
    if (this.rcxdActive) {
      this.rcxdTimer -= dt;
      const RCXD_SPEED = 18; // m/s
      const RCXD_TURN_RATE = 2.8; // rad/s
      const fwdInput = (this.input.isDown('forward') ? 1 : 0) - (this.input.isDown('back') ? 1 : 0);
      const turnInput = (this.input.isDown('right') ? 1 : 0) - (this.input.isDown('left') ? 1 : 0);
      // yaw は正で左回りなので、右入力は引く
      if (turnInput !== 0) this.rcxdYaw -= turnInput * RCXD_TURN_RATE * dt;
      const moveDir = new THREE.Vector3(-Math.sin(this.rcxdYaw), 0, -Math.cos(this.rcxdYaw));
      if (fwdInput !== 0) {
        const checkDir = moveDir.clone().multiplyScalar(fwdInput > 0 ? 1 : -1);
        const wallHit = this.castRay(
          this.rcxdPos.clone().add(new THREE.Vector3(0, 0.1, 0)),
          checkDir,
          0.5,
          this.player.body, // 壁際では足元から出るので、自分の体では止めない
        );
        if (!wallHit) {
          this.rcxdPos.addScaledVector(moveDir, fwdInput * RCXD_SPEED * dt);
        }
      }
      // 接地スナップ。床が0.3m以上下にある(または届かない)間は落ちる
      const groundHit = this.castRay(
        this.rcxdPos.clone().add(new THREE.Vector3(0, 1.5, 0)),
        new THREE.Vector3(0, -1, 0),
        3,
        this.player.body,
      );
      const groundY = groundHit ? this.rcxdPos.y + 1.5 - hitToi(groundHit) + 0.09 : -Infinity;
      if (groundY >= this.rcxdPos.y - 0.3) {
        this.rcxdPos.y = groundY;
        this.rcxdVelY = 0;
      } else {
        this.rcxdVelY = applyGravityStep(this.rcxdVelY, 1, dt);
        this.rcxdPos.y = Math.max(groundY, this.rcxdPos.y + this.rcxdVelY * dt);
      }
      const moving = Math.sign(fwdInput) * RCXD_SPEED;
      this.streakCraft.moveCar(this.rcxdPos, this.rcxdYaw, moving, Math.sign(turnInput));
      this.sounds.rcMotor(Math.abs(moving) / RCXD_SPEED);
      // 起爆: 左クリック or タイムアウト
      const detonate = this.triggerDown() || this.rcxdTimer <= 0;
      // 中止: 右クリック(ADS) or 奈落。ポインタロックの有無は見ない(パッド操作はロックを持たない)
      const cancel = this.input.adsPressed() || this.rcxdPos.y < VOID_Y;
      if (detonate) {
        this.detonateRcxd();
      } else if (cancel) {
        this.cancelRcxd();
      }
    }

    // ── キー入力 → 対応ストリークを tryConsume (生存中・RC-XD非操縦中のみ) ────
    // T2: トレーニングはバンクが常に空のはずだが「空だから安全」という暗黙依存を断ち、
    // 発動ゲート自体にもモード除外を明示する
    if (this.player.alive && !this.rcxdActive && this.config.mode !== 'training') {
      type StreakAction = 'streak1' | 'streak2' | 'streak3' | 'streak4' | 'streak5' | 'streak6' | 'streak7';
      const activationMap: Array<[StreakAction, StreakIndex]> = [
        ['streak1', 0],  // RC-XD 325
        ['streak2', 1],  // UAV 425
        ['streak3', 2],  // Hunter-Killer 525
        ['streak4', 3],  // Care Package 550
        ['streak5', 4],  // Counter UAV 600
        ['streak6', 5],  // Lightning Strike 750
        ['streak7', 6],  // Sensor Turret 800
      ];
      for (const [action, idx] of activationMap) {
        if (this.input.wasPressed(action)) {
          // RC-XD(idx=0): 既に操縦中なら不可
          if (idx === 0 && this.rcxdActive) continue;
          // HK(idx=2): 標的不在なら消費しない(バンクを無駄に使わない)
          if (idx === 2 && !this.findNearestEnemyBot()) continue;
          if (this.streakManager.tryConsume(idx)) {
            this.activateStreak(idx, vol);
          }
        }
      }
    }

    // ── UAV: タイマー減算 + 4 秒ごとにスナップ更新 ────
    if (this.uavTimer > 0) {
      this.uavTimer = Math.max(0, this.uavTimer - dt);
      this.uavSweepTimer -= dt;
      if (this.uavSweepTimer <= 0) {
        this.uavSweepTimer = 4;
        // 敵の現在位置をスナップショット
        this.uavEnemySnap = [];
        for (const bot of this.bots) {
          if (bot.alive && bot.team !== PLAYER_TEAM) {
            this.uavEnemySnap.push({
              x: bot.position.x,
              z: bot.position.z,
              snappedAt: this.elapsed,
            });
          }
        }
      }
    }

    // ── Hunter-Killer: エンティティ更新 ────
    const HK_SPEED = 28;     // m/s
    const HK_IMPACT_DIST = 2.2; // m (この距離で爆発)
    const HK_RADIUS = 6;    // 爆発半径(m)
    const HK_MAX_DMG = 220;
    for (let i = this.hkEntities.length - 1; i >= 0; i -= 1) {
      const hk = this.hkEntities[i]!;
      hk.timer -= dt;

      // フェーズ判定
      if (hk.phase === 'rise' && hk.timer <= 9.5) {
        hk.phase = 'dive';
        hk.vel.set(0, 0, 0);
      }
      if (hk.phase === 'rise') {
        hk.vel.set(0, 14, 0);
      } else {
        // ターゲットが生きていれば追いかける。先に倒されたら近い敵へ移る(復活した相手は追わない)
        let target = this.bots.find((b) => b.uid === hk.targetUid && b.alive);
        if (!target) {
          target = this.findNearestEnemyBot(hk.pos) ?? undefined;
          hk.targetUid = target?.uid ?? -1;
        }
        if (target) hk.targetLastPos.copy(target.position);
        const toTarget = hk.targetLastPos.clone().sub(hk.pos);
        // 離れている間は頭上を飛び、近づいたら上から突っ込む
        toTarget.y += THREE.MathUtils.clamp((Math.hypot(toTarget.x, toTarget.z) - 7) * 0.7, 0, 11);
        const dist = toTarget.length();
        if (dist > 0.1) {
          // 行き過ぎて揺れないよう、1tickの移動は残り距離まで
          hk.vel.copy(toTarget.normalize().multiplyScalar(Math.min(HK_SPEED, dist / dt)));
        } else {
          hk.vel.set(0, 0, 0);
        }
      }

      // 位置更新
      hk.pos.addScaledVector(hk.vel, dt);
      this.streakCraft.moveMissile(hk.view, hk.pos);

      // 命中判定 or タイムアウト
      const target = this.bots.find((b) => b.uid === hk.targetUid && b.alive);
      const distToTarget = target ? hk.pos.distanceTo(target.position) : Infinity;
      // 狙う敵が残っていなければ、最後の位置に着いた時点で爆発する
      const arrived = hk.phase === 'dive' && !target && hk.pos.distanceTo(hk.targetLastPos) < 0.6;
      if (distToTarget < HK_IMPACT_DIST || arrived || hk.timer <= 0) {
        // 爆発
        const ep = this.panAndDistance(hk.pos);
        this.blastFx(hk.pos, 4.5);
        this.sounds.explosion(ep.pan, ep.distance);
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          const d = hk.pos.distanceTo(bot.position);
          if (d >= HK_RADIUS || !this.explosionReaches(hk.pos.clone(), bot.position)) continue;
          bot.blastFrom = hk.pos;
          this.applyBotDamage(bot, HK_MAX_DMG * (1 - d / HK_RADIUS), bot.position, false, 'HUNTER KILLER');
        }
        // クリーンアップ
        this.streakCraft.endMissile(hk.view);
        this.hkEntities.splice(i, 1);
      }
    }

    // ── Lightning Strike: 遅延爆発キュー ────
    const LS_RADIUS = 8;
    const LS_MAX_DMG = 180;
    for (let i = this.lightningQueue.length - 1; i >= 0; i -= 1) {
      const ls = this.lightningQueue[i]!;
      if (this.elapsed < ls.fireAt) continue;
      const ep = this.panAndDistance(ls.pos);
      this.blastFx(ls.pos, 9);
      this.effects.combat.earthBurst(ls.pos, 9);
      this.sounds.explosion(ep.pan, ep.distance);
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        const d = Math.min(ls.pos.distanceTo(bot.position), ls.pos.distanceTo(bot.headPosition()));
        if (d >= LS_RADIUS || !this.explosionReaches(ls.pos.clone(), bot.position)) continue;
        bot.blastFrom = ls.pos;
        this.applyBotDamage(bot, LS_MAX_DMG * (1 - d / LS_RADIUS), bot.position, false, 'LIGHTNING STRIKE');
      }
      this.lightningQueue.splice(i, 1);
    }

    // ── Sensor Turret: 有効期限チェック ────
    for (const [uid, expiresAt] of this.streakTurretExpiry) {
      if (this.elapsed >= expiresAt) {
        const bot = this.bots.find((b) => b.uid === uid && b.alive);
        if (bot) bot.takeDamage(9999, undefined);
        this.streakTurretExpiry.delete(uid);
      }
    }

    // ── Counter UAV: タイマー減算 ────
    if (this.cauavTimer > 0) {
      this.cauavTimer = Math.max(0, this.cauavTimer - dt);
    }

    // ── Care Package: 落下アニメ + 自動消滅 ────
    for (let i = this.carePackageCrates.length - 1; i >= 0; i -= 1) {
      const crate = this.carePackageCrates[i]!;
      if (!crate.landed) {
        crate.dropTimer += dt;
        if (crate.dropTimer >= CARGO_ARRIVE_S + CRATE_FALL_S) {
          crate.landed = true;
          const ep = this.panAndDistance(crate.pos);
          this.effects.combat.landing(crate.pos, 1.6, 'dirt');
          this.sounds.enemyLand(ep.pan, ep.distance);
        }
      } else {
        crate.openTimer -= dt;
        if (crate.openTimer <= 0) {
          this.disposeCarePackageCrate(i);
        }
      }
    }

    // ── Care Package: E キーで開封 ────
    // ★V-B CRITICAL修正: wasPressed() は読み取りと同時に押下を消費する。近接クレートが
    // 無いのに毎tick消費すると、後段の collect(story)/S&D設置 のE押下が永遠に届かず
    // c9m3/c10m3 がクリア不能になる(B-F1)。nearCarePackage() を先に短絡させ、
    // クレート非近接時は wasPressed を評価しない(=未消費で後段へ渡す)。
    if (
      this.player.alive &&
      this.config.mode !== 'zombie' &&
      this.nearCarePackage() &&
      this.input.wasPressed('interact')
    ) {
      const pp = this.player.position;
      for (let i = this.carePackageCrates.length - 1; i >= 0; i -= 1) {
        const crate = this.carePackageCrates[i]!;
        if (!crate.landed) continue;
        if (!canOpenCrate(pp, crate.pos)) continue;
        // ランダム報酬: 50%でストリーク付与、50%でストリークの点+500
        const roll = Math.random();
        if (roll < 0.5) {
          // ランダムなストリーク1種をバンクへ付与
          const preferIdx = Math.floor(Math.random() * 7) as StreakIndex;
          const granted = this.streakManager.forceBankOne(preferIdx);
          const def = granted !== null ? STREAK_DEFS[granted] : undefined;
          if (def) {
            this.sounds.prepareStreaks();
            this.announcements.push(`CARE PACKAGE: ${def.name} RECEIVED`);
            this.sounds.announceMedal(1, vol);
          }
        } else {
          // 試合の得点(勝敗)ではなく、ストリークの点を渡す
          this.scoreEvents.push({ label: 'ケアパッケージ', xp: 500 });
          this.announcements.push('CARE PACKAGE: ストリーク +500');
          this.sounds.announceMedal(1, vol);
          this.announceStreakReady(this.streakManager.addScore(500));
        }
        this.disposeCarePackageCrate(i);
        break;
      }
    }

    // 終了した UAV のスナップをクリア
    if (this.uavTimer <= 0) {
      this.streakCraft.setUav(false);
      if (this.uavEnemySnap.length > 0) this.uavEnemySnap = [];
    }
  }

  // ── RC-XD ヘルパー ────────────────────────────────────────────────────────────────────
  private spawnRcxd(): void {
    const fwd = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
    // 正面1.5m。壁が近ければ手前に出す(中に出すと接地の判定で壁の上まで登る)
    const wall = this.castRay(this.player.position, fwd, 1.9, this.player.body, (c) => this.solidGeometry(c));
    this.rcxdPos.copy(this.player.position).addScaledVector(fwd, wall ? Math.max(0, hitToi(wall) - 0.4) : 1.5);
    this.rcxdYaw = this.player.yaw;
    // 接地させる
    const down = this.castRay(
      this.rcxdPos.clone().add(new THREE.Vector3(0, 1, 0)),
      new THREE.Vector3(0, -1, 0),
      3,
      this.player.body,
    );
    if (down) this.rcxdPos.y = this.rcxdPos.y + 1 - hitToi(down) + 0.09;

    this.streakCraft.setCar(true, this.rcxdPos, this.rcxdYaw);
    this.rcxdActive = true;
    this.rcxdTimer = 30;
    this.rcxdVelY = 0;
    this.fireNeedsRelease = this.input.fireDown();
    // 手元の溜めは捨てる(操縦中に本体から矢や溜め撃ちが出ないように)
    this.isCharging = false;
    this.chargeTimer = 0;
    this.resetChargeStage();
    this.bowCharging = false;
    this.bowChargeTimer = 0;
    this.viewModel.setBowCharge(0);
    this.exoticHoldFireActive = false;
    this.exoticHoldFireCharging = false;
    this.exoticHoldFireTimer = 0;
    this.viewModel.setExoticCharge(this.activeWeapon.def.id, 0);
    this.announcements.push('RC-XD DEPLOYED');
  }

  private detonateRcxd(): void {
    if (!this.rcxdActive) return;
    const pos = this.rcxdPos.clone();
    const ep = this.panAndDistance(pos);
    this.blastFx(pos, 3);
    this.sounds.explosion(ep.pan, ep.distance);
    // 爆発ダメージ: 半径5m / 最大220ダメージ
    const RADIUS = 5;
    const MAX_DMG = 220;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const d = pos.distanceTo(bot.position);
      if (d >= RADIUS || !this.explosionReaches(pos.clone(), bot.position)) continue;
      bot.blastFrom = pos;
      this.applyBotDamage(bot, MAX_DMG * (1 - d / RADIUS), bot.position, false, 'RC-XD');
    }
    // 自爆ダメージ: 近すぎると自分も巻き込まれる(半径2m以内で50ダメ)
    const selfDist = pos.distanceTo(this.player.position);
    if (selfDist < 2 && this.player.alive) {
      this.player.hp = Math.max(1, this.player.hp - 50);
    }
    this.cleanupRcxd();
  }

  private cancelRcxd(): void {
    if (!this.rcxdActive) return;
    // 自壊(小さな爆発のみ・ダメージなし)
    const pos = this.rcxdPos.clone();
    const ep = this.panAndDistance(pos);
    this.effects.explosion(pos, 0.5);
    this.sounds.explosion(ep.pan, ep.distance * 1.5);
    this.cleanupRcxd();
  }

  private cleanupRcxd(): void {
    this.streakCraft.setCar(false);
    if (this.rcxdActive) {
      this.fireNeedsRelease = this.input.fireDown();
      this.sounds.rcMotor(null);
    }
    this.rcxdActive = false;
    this.rcxdTimer = 0;
  }

  /** 走っている時に引き金を引いたら、走りをやめて銃を構え直す */
  private readTrigger(dt: number, weapon: Weapon, daggers: boolean): void {
    this.sprintOutS = Math.max(0, this.sprintOutS - dt);
    this.sprintBackS = Math.max(0, this.sprintBackS - dt);
    this.fireWishS = Math.max(0, this.fireWishS - dt);
    if (daggers || this.rcxdActive || this.cooking || !this.player.alive || weapon.reloading || !this.triggerDown()) return;
    this.sprintBackS = SPRINT_BACK_S;
    if (this.player.sprinting) {
      this.sprintOutS = SPRINT_OUT_S[weapon.def.class];
      this.viewModel.hurryUp();
    }
    if (this.sprintOutS > 0) this.fireWishS = this.sprintOutS + 0.05;
  }

  /** 固定更新の直後に呼ぶ。前の刻みで見せた先と今の目がずれた分は、少しずつ戻す */
  private trackEye(): void {
    if (!this.player.alive) {
      this.eyeTracked = false;
      return;
    }
    const now = this.player.getEyePositionInto(this._eyeNow);
    if (!this.eyeTracked || now.distanceToSquared(this.eyeAt) > 9) {
      // 瞬間移動や復帰は、そのまま切り替える
      this.eyeTracked = true;
      this.eyeErr.set(0, 0, 0);
      this.eyeStep.set(0, 0, 0);
    } else {
      // 見せていた割合だけ直す。60Hzの画面では先送りが0なので、何も残らない
      this._rocketDir.copy(this.eyeAt).add(this.eyeStep).sub(now).multiplyScalar(this.eyeAhead);
      this.eyeErr.add(this._rocketDir).clampLength(0, 0.25);
      this.eyeStep.subVectors(now, this.eyeAt);
    }
    this.eyeAt.copy(now);
  }

  /** ahead は、最後の固定更新から今までに過ぎた割合。その分だけ目を先へ進める */
  private leadCamera(dt: number, ahead: number): void {
    if (!this.eyeTracked || this.killcamCamActive || this.rcxdActive || this.over) return;
    this.eyeAhead = ahead;
    this.eyeErr.multiplyScalar(Math.exp(-dt / 0.03));
    const lead = this._eyeNow.copy(this.eyeStep).multiplyScalar(ahead);
    const far = lead.length();
    // 滑り込みは1刻みに1m以上進む。壁の中を見せない
    if (far > 0.3) lead.multiplyScalar(Math.max(0, this.openWay(this.eyeAt, this._rocketDir.copy(lead).divideScalar(far), far + 0.25) - 0.25) / far);
    this.camera.position.add(lead).add(this.eyeErr);
  }

  private triggerDown(): boolean {
    return this.input.fireDown() && !this.fireNeedsRelease;
  }

  // 地形だけを通すレイ/形状の述語(境界の見えない壁を含む)
  private solidGeometry(collider: RAPIER.Collider): boolean {
    const kind = this.tags.get(collider.handle)?.kind;
    return kind === 'world' || kind === 'boundary';
  }

  // S&D のラウンド頭: 前ラウンドのストリークを持ち越さない(番人は StoryEngine が片付ける)
  private resetRoundStreaks(): void {
    this.uavTimer = 0;
    this.uavEnemySnap = [];
    this.cauavTimer = 0;
    this.cleanupRcxd();
    this.hkEntities.length = 0;
    this.lightningQueue.length = 0;
    this.streakTurretExpiry.clear();
    for (let i = this.carePackageCrates.length - 1; i >= 0; i -= 1) this.disposeCarePackageCrate(i);
    this.streakCraft.clear();
    // 敵全体に効く技の残りを、並び直したばかりの敵に当てない
    this.gokuraiZetsumetsuTimer = 0;
    this.gokuraiReleasePending = false;
    this.geppaRaigouTimer = 0;
    this.lightningBeastTimer = 0;
    this.raiteiChargeStrikes = [];
    this.gekkouMoonTimer = 0;
    this.gekkouMoonPos = null;
    this.banjinKagemaiTimer = 0;
    this.shuraKourinTimer = 0;
    this.shinkirouKyozouTimer = 0;
    this.exoticDamageBoost = 1;
  }

  // ── Care Package ヘルパー ─────────────────────────────────────────────────────────────
  private spawnCarePackage(): void {
    // 照準方向へ最大8m。壁の手前・今いる階の床に落とす
    const dropCenter = carePackageSpot(this.physics, this.player.position, this.player.yaw, (c) =>
      this.solidGeometry(c),
    );
    const pos = new THREE.Vector3().copy(dropCenter);
    this.carePackageCrates.push({
      view: this.streakCraft.dropCrate(pos, this.cameraForward()),
      pos,
      dropTimer: 0,
      openTimer: 30,
      landed: false,
    });
    const heard = this.panAndDistance(pos);
    this.sounds.cargoPass(heard.pan, heard.distance);
    this.announcements.push('CARE PACKAGE INBOUND');
    this.sounds.announceMedal(1, this.settings.announcerVolume);
  }

  private disposeCarePackageCrate(index: number): void {
    const crate = this.carePackageCrates[index];
    if (!crate) return;
    this.streakCraft.removeCrate(crate.view);
    this.carePackageCrates.splice(index, 1);
  }

  // ── 各ストリークの発動 ────────────────────────────────────────────────────────────────
  // idx:  0=RC-XD(325) / 1=UAV(425) / 2=HK(525) / 3=CarePackage(550)
  //       4=CounterUAV(600) / 5=Lightning(750) / 6=SensorTurret(800)
  private activateStreak(idx: StreakIndex, vol: number): void {
    if (idx === 0) {
      // RC-XD: 遠隔操作爆走ラジコン爆弾
      this.spawnRcxd();
    } else if (idx === 1) {
      // UAV
      this.uavTimer = 25;
      this.streakCraft.setUav(true, this.player.position);
      this.uavSweepTimer = 0; // 即座に1回スナップ
      this.sounds.announceStreak('Friendly UAV inbound.', vol);
      this.announcements.push('UAV ONLINE');
    } else if (idx === 2) {
      // Hunter-Killer: 最寄り敵へ自動誘導
      const nearest = this.findNearestEnemyBot();
      if (!nearest) return; // 敵がいないと発動不可(バンクは消費済み)
      const startPos = this.player.eyePosition.clone().add(new THREE.Vector3(0, 0.3, 0));
      this.sounds.missileLaunch(0, 1);
      this.hkEntities.push({
        view: this.streakCraft.launch(startPos),
        pos: startPos.clone(),
        vel: new THREE.Vector3(0, 14, 0),
        targetUid: nearest.uid,
        targetLastPos: nearest.position.clone(),
        timer: 10,
        phase: 'rise',
      });
    } else if (idx === 3) {
      // Care Package: 照準前方へクレート投下
      this.spawnCarePackage();
    } else if (idx === 4) {
      // Counter UAV: 30秒間 索敵妨害(spotRate×0.3 + alertBots半径×0.5)
      this.cauavTimer = 30;
      this.announcements.push('COUNTER UAV ONLINE');
      this.sounds.announceStreak('Counter UAV online.', vol);
    } else if (idx === 5) {
      // Lightning Strike: プレイヤーの正面方向に 3 発
      const yaw = this.player.yaw;
      const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      const center = this.player.position.clone().addScaledVector(fwd, 35);
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      const offsets = [
        new THREE.Vector3(0, 0, 0),
        right.clone().multiplyScalar(4),
        right.clone().multiplyScalar(-4),
      ];
      for (let i = 0; i < offsets.length; i += 1) {
        const pos = center.clone().add(offsets[i]!);
        // 地面の高さを取得
        const down = this.castRay(new THREE.Vector3(pos.x, pos.y + 10, pos.z), new THREE.Vector3(0, -1, 0), 20, null);
        pos.y = down ? pos.y + 10 - hitToi(down) + 0.1 : pos.y;
        this.lightningQueue.push({ pos, fireAt: this.elapsed + 1.5 + i * 0.2 });
      }
      const strikes = this.lightningQueue.slice(-offsets.length).map(({ pos, fireAt }) => ({ pos, inS: fireAt - this.elapsed }));
      this.streakCraft.strike(strikes[0]!.pos, fwd, strikes);
      this.sounds.jetPass(0);
      for (const { pos, inS } of strikes) {
        const heard = this.panAndDistance(pos);
        this.sounds.bombFall(heard.pan, heard.distance, inS - 0.95);
      }
      this.announcements.push('LIGHTNING STRIKE INBOUND');
    } else if (idx === 6) {
      // Sensor Turret: 正面2.5m(塞がっていれば手前か横)に設置
      const spot = turretSpot(this.physics, this.player.position, this.player.yaw, (c) =>
        this.solidGeometry(c),
      );
      if (!spot) {
        this.streakManager.forceBankOne(idx); // 消費した分を戻す
        this.announcements.push('SENSOR TURRET: ここには置けない');
        return;
      }
      const bot = this.spawnBot(
        'センサータレット',
        spot,
        this.colors.ally,
        PLAYER_TEAM,
        tuningFor('normal', this.config.difficulty),
        'normal',
        'turret',
      );
      // 60秒後に自動消滅
      this.streakTurretExpiry.set(bot.uid, this.elapsed + 60);
    }
  }

  // 生存している最近傍の敵ボットを返す
  private findNearestEnemyBot(from = this.player.position): Bot | null {
    let best: Bot | null = null;
    let bestDist = Infinity;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const d = from.distanceTo(bot.position);
      if (d < bestDist) { bestDist = d; best = bot; }
    }
    return best;
  }

  private updateBots(dt: number): void {
    // 足音: スプリント/スライド中のプレイヤーが至近にいると敵が振り向く。
    // 歩き/しゃがみは無音なので、静かに近づけば背後を取れる
    const noisy = this.player.alive && (this.player.sprinting || this.player.sliding);
    const playerPos = this.player.position;
    const playerEye = this.player.alive ? this.player.eyePosition : null;
    this.botFrameIdx = (this.botFrameIdx + 1) % 8; // 今フレームにLOSを走らせる観測者バケット(36bot増員対応)
    if (this.zombieNav && this.player.grounded) this.zombieNav.standAt(playerPos.y - PLAYER_FEET_OFFSET);
    this.botUpdateContext.climbTopY = this.zombieNav?.climbTopY;
    const { field } = this;
    if (field) this.showField(field, dt, noisy);
    for (const bot of this.bots) {
      // ★5/R100 プレイヤー距離二乗を1回だけ算出。比較だけの経路でsqrtを行わない。
      const botDistToPlayerSq = bot.getPositionInto(BOT_POS_SCRATCH).distanceToSquared(playerPos);
      // ★8 遠距離(>50m)アニメLOD: syncMeshのsway/呼吸sin群をスキップ(位置/向きのみ同期)
      bot.animLod = botDistToPlayerSq > ANIM_LOD_DIST_M * ANIM_LOD_DIST_M;
      // ★ ゾンビアニメ半減LOD: 25-50mはuid%2バケットで更新を間引く
      bot.animHalfLod =
        bot.kind === 'zombie' &&
        !bot.animLod &&
        botDistToPlayerSq > ZOMBIE_KCC_LOD_NEAR_M * ZOMBIE_KCC_LOD_NEAR_M;
      if (
        noisy &&
        bot.alive &&
        bot.team !== PLAYER_TEAM &&
        botDistToPlayerSq < FOOTSTEP_HEAR_DIST * FOOTSTEP_HEAR_DIST
      ) {
        bot.alert = Math.max(bot.alert, 1.5);
        bot.alertPos = reuseVec3(bot.alertPos, playerPos);
      }
      let targetEye: THREE.Vector3 | null = null;
      if (bot.alive && field && bot.mind) field.tick(bot, bot.mind, dt);
      else if (bot.alive) {
        if (chasesWithoutSight(bot.kind, this.mission?.objective.kind)) {
          // 近接群れ: LOSレイを一切撃たず、生存プレイヤー(護衛中は近い方)を直接ターゲット
          // S&Dの爆弾持ちの巨躯だけは、近くにいない相手を追わずにサイトへ向かう
          const carrying = bot.uid === this.story.sndRound?.carrierUid;
          targetEye = carrying && botDistToPlayerSq > 12 * 12
            ? null
            : this.story.meleeTargetEye(bot, playerEye);
        } else if (bot.blind <= 0) {
          targetEye = this.perceive(bot, dt); // spot-time知覚FSMで積分してから供給
        }
      }
      // ガンゲーム: botランクに応じてdamage/burstPauseを段階テーブルで近似する
      let effectiveTuning = bot.tuning;
      if (this.ggState && bot.kind === 'humanoid') {
        const rank = this.ggState.getBotRank(bot.uid);
        const rankTune = GG_BOT_RANK_TUNING[rank - 1];
        if (rankTune) {
          effectiveTuning = { ...bot.tuning, ...rankTune };
        }
      }
      // ── R33 天雷杖スタン: スタン中は bot.update をスキップ(倒れる動きと復活の秒読みは止めない) ──
      const stunUntil = this.botStunUntil.get(bot) ?? 0;
      if (bot.alive && this.elapsed < stunUntil) {
        if (Math.random() < dt * 6 && !this.settings.reduceMotion) {
          // T7: new Vector3(0,1,0)の使い捨て確保→既存CAM_UP定数を再利用。位置はスクラッチ経由
          // (staffStunSpark は同期的に読むだけで参照を保持しない=使い回し安全)
          this.effects.staffStunSpark(HOT_DIFF_SCRATCH.copy(bot.position).addScaledVector(CAM_UP, 0.5));
        }
        continue;
      }
      // R33 虚像世界: 発動中は敵全体の時間を×0.1へスロー(移動・射撃とも減速)
      const kyozouSlowMul = this.shinkirouKyozouTimer > 0 && bot.team !== PLAYER_TEAM ? 0.1 : 1;
      this.botUpdateBot = bot;
      this.botUpdateContext.targetEye = targetEye;
      this.botUpdateContext.objective = bot.alive && !bot.mind ? this.navObjective(bot, playerPos) : null;
      this.botUpdateContext.tuning = effectiveTuning;
      bot.update(dt * kyozouSlowMul, this.botUpdateContext);
      // 死亡ボットの足音フェーズを即解放(生存ボットのみが足音を持つ)
      if (!bot.alive) {
        this.botStepPhase.delete(bot.uid);
        continue;
      }
      // 敵の体の動きの音(跳ぶ、着地、滑り込み、弾倉の交換)
      const cue = bot.kind === 'drone' || bot.kind === 'turret' || bot.kind === 'tank' ? null : this.sounds.botCue(bot.uid, bot.motion);
      if (cue && this.player.alive && botDistToPlayerSq < 30 * 30) {
        const at = this.panAndDistance(bot.position);
        const eye = this.player.eyePosition;
        const to = HOT_DIFF_SCRATCH.copy(bot.position).sub(eye);
        const d = to.length();
        let occluded = false;
        if (d > 0.5) {
          const hit = this.castRay(eye, to.normalize(), d - 0.3, this.player.body);
          if (hit) {
            const tag = this.tags.get(hit.collider.handle);
            occluded = tag === undefined || tag.kind === 'world';
          }
        }
        this.sounds.enemyMove(cue, at.pan, at.distance, botSoundProfile(bot.kind, bot.tier, enemyVariantFor(bot.uid, bot.team)), occluded);
      }

      // ── 敵足音 ── (生存ボットのみ。遠距離25m超/歩行ゼロはスキップ)
      if (bot.alive && this.player.alive) {
        // ★5 ループ先頭の距離を再利用(bot.updateは物理stepまで translation を変えない)
        if (botDistToPlayerSq < 30 * 30 && bot.horizSpeedMps > 0.1 && bot.motion.grounded && bot.motion.action !== 'slide') {
          const prev = this.botStepPhase.get(bot.uid) ?? 0;
          const next = prev + bot.horizSpeedMps * dt * kyozouSlowMul; // V37: 虚像世界スロー中は足音ケイデンスも同期
          this.botStepPhase.set(bot.uid, next % 2.2);
          if (next >= 2.2) {
            // ストライドイベント発火
            const sp = this.panAndDistance(bot.position);
            // 遮蔽判定: プレイヤー視点からのレイキャスト(一歩ごとに1回のみ)
            const eye = this.player.eyePosition;
            // T7: ストライド毎(頻度は低いが継続発生)のclone().sub()をスクラッチへ
            // (castRayは同期的にx/y/zを読むだけで参照を保持しない=使い回し安全)
            const toBotDir = HOT_DIFF_SCRATCH.copy(bot.position).sub(eye);
            const d = toBotDir.length();
            let occluded = false;
            if (d > 0.5) {
              const hit = this.castRay(eye, toBotDir.normalize(), d - 0.3, this.player.body);
              if (hit) {
                const tag = this.tags.get(hit.collider.handle);
                occluded = tag === undefined || tag.kind === 'world';
              }
            }
            const isZombie = bot.kind === 'zombie';
            // 走っている兵は大きく遠くまで、歩きは控えめに
            const intensity = isZombie ? Math.min(1, 0.6 + bot.horizSpeedMps * 0.08) : bot.horizSpeedMps > 3.8 ? 0.85 : 0.5;
            // R54 音響2: 背後判定(内積の符号だけを見るのでtoBotDirの正規化有無は無関係)
            const behind = isBehindListener(this.cameraForward(), toBotDir);
            this.sounds.enemyFootstep(sp.pan, sp.distance, this.stageSurfaceFloor, intensity, occluded, behind);
          }
        } else if (!bot.alive || bot.horizSpeedMps < 0.05) {
          this.botStepPhase.delete(bot.uid);
        }
      }
    }
    this.botUpdateBot = null;
  }

  // spot-time 知覚FSM。生の可視性(距離+コーン+LOS)をゲートに calcSpotRate(raycast無し)で
  // 発見メータを毎フレーム積分し、0.9でSPOTTED(=combat)して初めて targetEye を供給する。
  // これにより「高速で視界の端を横切っただけでは即バレしない」を保証する(下の数値参照)。
  private perceive(bot: Bot, dt: number): THREE.Vector3 | null {
    const cands = this.nearestConeCandidates(bot); // 安価な距離+コーン前段ゲート(ray無し)
    let cand: SpotCand | null = null;
    let rawVisible = false;
    if (cands.length > 0) {
      // 前回の対象がまだコーン内なら継続、無ければ最至近。LOSは uid%8 バケットで間引く(36bot増員対応)
      let cached: SpotCand | null = null;
      for (const c of cands) {
        if (c.uid !== bot.lastCandidateUid) continue;
        cached = c;
        break;
      }
      const runLos = bot.uid % 8 === this.botFrameIdx || cached === null;
      if (runLos) {
        // 近い順にLOSを試し、最初に通った候補を採用(遮蔽された最至近に固着しない)
        for (const c of cands) {
          if (this.hasLineOfSight(bot, c)) {
            cand = c;
            rawVisible = true;
            break;
          }
        }
        if (cand === null) cand = cached ?? cands[0]!; // 全て遮蔽=対象保持(rawVisible=false)
        bot.lastRawVisible = rawVisible;
        if (rawVisible) bot.lastTargetEye = reuseVec3(bot.lastTargetEye, cand.eye);
      } else {
        cand = cached; // 非担当フレームは前回可視候補を再利用
        rawVisible = bot.lastRawVisible;
      }
      if (cand && bot.lastCandidateUid !== cand.uid) {
        bot.spotAwareness *= 0.4; // 対象切替で覚醒を移譲しない(FFA/TDMの千里眼防止)
        bot.lastCandidateUid = cand.uid;
      }
    } else {
      bot.lastRawVisible = false;
    }

    if (rawVisible && cand) {
      bot.spotAwareness = Math.min(1.3, bot.spotAwareness + this.calcSpotRate(bot, cand) * dt);
      bot.lkp = reuseVec3(bot.lkp, cand.eye);
      bot.engageGrace = ENGAGE_GRACE_S;
      // 発見途中(SPOTTED未満)は脅威方向へ振り向かせて自然に気づかせる(視線が外れて発見が止まらない)
      if (bot.spotAwareness < SPOTTED_TH && bot.alert <= 0) {
        bot.alert = 1.0;
        bot.alertPos = reuseVec3(bot.alertPos, cand.eye);
      }
    } else {
      bot.spotAwareness = Math.max(0, bot.spotAwareness - SPOT_DECAY * dt);
      bot.engageGrace = Math.max(0, bot.engageGrace - dt);
    }

    // FSM遷移
    if (bot.spotAwareness >= SPOTTED_TH) bot.aiState = 'combat';
    else if (bot.spotAwareness <= LOST_TH) bot.aiState = 'patrol';
    else if (bot.aiState === 'combat') bot.aiState = 'search';

    // targetEye供給: combat かつ 生可視 → 実位置(壁ハック防止)。
    // 見失い直後は engageGrace の間だけ lkp へ撃ち/寄り続ける(自然な追撃、千里眼にはしない)
    if (bot.aiState === 'combat' && rawVisible && cand) return cand.eye;
    if (bot.aiState !== 'patrol' && bot.engageGrace > 0 && bot.lkp) return bot.lkp;
    return null;
  }

  // 距離+コーンだけで最も近い敵対候補を選ぶ(ray無し)。painDir扇形はhumanoid限定、
  // tank/turret/droneは従来どおりpain全周(R8ボスが背面射撃へ反撃できる非回帰保証)。
  private nearestConeCandidates(bot: Bot): readonly SpotCand[] {
    const cands = this.spotCands;
    cands.length = 0;
    const head = bot.getHeadPositionInto(SPOT_HEAD_SCRATCH);
    const facing = bot.facing();
    if (this.player.alive && bot.team !== PLAYER_TEAM) {
      this.considerSpot(bot, facing, head, this.player.getEyePositionInto(SPOT_EYE_SCRATCH), true, PLAYER_UID);
    }
    const escort = this.story.escortBot;
    for (const other of this.bots) {
      if (other === bot || !other.alive || other.team === bot.team) continue;
      // 燼骸を撃ち返すのは護衛対象だけ
      if (other.kind === 'zombie' && bot !== escort) continue;
      this.considerSpot(bot, facing, head, other.getHeadPositionInto(SPOT_EYE_SCRATCH), false, other.uid);
    }
    return cands;
  }

  // R16修正: 最至近だけにLOSを引くと遮蔽物越しの最至近に固着し露出した遠方敵を無視する。
  // 近い順の上位3候補を残し、perceive が近い順にLOSを試して最初に通った候補を採る。
  // 全観測者×全対象で呼ばれるので、明らかに外れる相手は Math.hypot より先に落とす
  // (1e-9 は丸めの余裕。境目の相手は必ず下の正確な判定へ回す)
  private considerSpot(
    bot: Bot,
    facing: THREE.Vector3, // 水平(y=0)
    head: THREE.Vector3,
    eye: THREE.Vector3,
    isPlayer: boolean,
    uid: number,
  ): void {
    const cands = this.spotCands;
    const viewDist = bot.tuning.viewDistM;
    const dx = eye.x - head.x;
    const dy = eye.y - head.y;
    const dz = eye.z - head.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    const reach = cands.length < SPOT_CANDS ? viewDist : cands[SPOT_CANDS - 1]!.dist;
    if (distSq > reach * reach * (1 + 1e-9)) return;
    const minCos = bot.alert > 0 ? BOT_ALERT_CONE_COS : BOT_VIEW_CONE_COS;
    if (bot.pain <= 0 && facing.x * dx + facing.z * dz < (minCos - 1e-9) * Math.sqrt(distSq)) return;
    const dist = Math.hypot(dx, dy, dz);
    if (dist >= viewDist || dist < 1e-3) return;
    const inv = 1 / dist;
    const dot = facing.x * dx * inv + facing.y * dy * inv + facing.z * dz * inv;
    let ok: boolean;
    if (bot.pain > 0) {
      ok =
        bot.kind === 'humanoid' && bot.painDir
          ? bot.painDir.x * dx * inv + bot.painDir.y * dy * inv + bot.painDir.z * dz * inv >
            PAIN_SECTOR_COS
          : true; // tank/turret/drone or 方向不明 = 全周(無反応化を絶対に避ける)
    } else {
      ok = dot > minCos;
    }
    if (!ok) return;
    let at = cands.length;
    while (at > 0 && cands[at - 1]!.dist > dist) at -= 1;
    if (at >= SPOT_CANDS) return;
    const cand = cands.length < SPOT_CANDS ? this.spotPool[cands.length]! : cands.pop()!;
    cand.eye.copy(eye);
    cand.dist = dist;
    cand.coneDot = dot;
    cand.isPlayer = isPlayer;
    cand.uid = uid;
    for (let i = cands.length; i > at; i -= 1) cands[i] = cands[i - 1]!;
    cands[at] = cand;
  }

  // 候補への遮蔽レイ1本(距離/コーンは呼び出し側で通過済み)。スモークも遮る。
  private hasLineOfSight(bot: Bot, cand: SpotCand): boolean {
    const head = bot.getHeadPositionInto(SPOT_HEAD_SCRATCH);
    if (this.smokeBlocks(head, cand.eye)) return false;
    const to = SPOT_EYE_SCRATCH.copy(cand.eye).sub(head);
    const dist = to.length();
    if (dist < 1e-3) return true;
    const dir = to.multiplyScalar(1 / dist);
    // boundary(ghost壁)は視線を遮蔽しない(演出系=除外原則)
    const hit = this.castRay(head, dir, dist - 0.2, bot.body, this.notBoundary);
    if (hit === null) return true;
    const tag = this.tags.get(hit.collider.handle);
    if (cand.isPlayer) return tag?.kind === 'player';
    return tag?.kind === 'bot' && tag.bot.uid === cand.uid;
  }

  // 発見速度(/s)。raycast無し=毎フレーム安価に呼べる。base=1/spotTimeSを、距離・視野中心度・
  // プレイヤー移動速度・霧/暗所で減衰し、銃声(alert)/被弾(pain)で加速する。
  private calcSpotRate(bot: Bot, cand: SpotCand): number {
    const base = 1 / Math.max(0.2, bot.tuning.spotTimeS);
    const distFactor = THREE.MathUtils.clamp(1 - cand.dist / Math.max(1, bot.tuning.viewDistM), 0.1, 1);
    // 視野中心度: 中心(cos22°)で1、周辺(cos75°)で0.25へlerp、外は0(alert/pain中のみ0.35拾う)
    let coneFactor: number;
    if (cand.coneDot >= BOT_CENTRAL_COS) coneFactor = 1;
    else if (cand.coneDot > BOT_VIEW_CONE_COS)
      coneFactor = THREE.MathUtils.mapLinear(cand.coneDot, BOT_VIEW_CONE_COS, BOT_CENTRAL_COS, 0.25, 1);
    else coneFactor = bot.alert > 0 || bot.pain > 0 ? 0.35 : 0;
    const moveFactor = cand.isPlayer ? this.playerSpotMoveFactor() : 1;
    // R16修正: 係数40は過大で中距離でも敵が実質盲目化(撃たれるまで撃ち返さない)する重大回帰だった。
    // 距離減衰は distFactor が担うので fogFactor は霧/暗所の緩やかな追加減衰に留め、下限0.35で
    // 中距離(10〜25m)を数秒で発見できるようにする(視覚フォグとの1000倍乖離を解消)
    // R29再校正: fogDensity が約半減したため係数 2.5→5.0 へ戻し実効発見速度を従来相当に維持する。
    const fogFactor =
      Math.max(0.35, Math.exp(-cand.dist * this.stageFogDensity * 5.0)) * Math.max(0.5, this.stageAmbient);
    let rate = base * distFactor * coneFactor * moveFactor * fogFactor;
    if (bot.alert > 0) rate *= ALERT_SPOT_MUL; // 銃声を聞いた=戦闘文脈では素早く発見
    if (bot.pain > 0) rate = Math.max(rate, base * PAIN_SPOT_MUL); // 撃たれた=即発見に近づく
    // カウンターUAV: 索敵能力を×0.3まで減衰(プレイヤーが見つかりにくくなる)
    if (cand.isPlayer && this.cauavTimer > 0) rate *= 0.3;
    return rate;
  }

  // プレイヤーの移動状態で発見速度が変わる。高速移動ほど速く見つかるが「即」ではない
  // (積分が数フレーム要るため)。静止/しゃがみは遅く=背後の忍び寄りが成立する。
  private playerSpotMoveFactor(): number {
    if (!this.player.alive) return 1;
    if (this.player.sliding) return 2.0;
    if (this.player.wallRunning) return 1.5;
    if (this.player.sprinting) return 1.6;
    const moving = this.player.speed > 0.5;
    if (this.player.crouching) return moving ? 0.4 : 0.12;
    return moving ? 1.0 : 0.18;
  }

  // エイムアシスト対象: 視認できる敵のうち、照準に最も近い(なす角が最小の)1体。
  // 索敵円錐・射程・スモーク・遮蔽をすべて満たすものだけを返す
  // 敵ごとに頭/胸/腰/脚の複数候補点を生成し、照準に角度的に最も近い「可視」部位へ吸着する。
  // 胴中心固定の旧方式を廃し、狙った部位(頭含む)に寄るのでヘッドショットが取りやすい。
  private aimAssistTarget(
    maxRange: number,
  ): {
    dir: THREE.Vector3;
    yaw: number;
    pitch: number;
    angle: number;
    dist: number;
    bot: Bot;
    part: AimPart;
  } | null {
    const eye = this.player.eyePosition;
    const forward = this.cameraForward();
    let best: {
      dir: THREE.Vector3;
      yaw: number;
      pitch: number;
      angle: number;
      dist: number;
      bot: Bot;
      part: AimPart;
    } | null = null;
    // 索敵はスローダウン用の広円錐(10°)まで。微プルは呼び出し側が5°で別途ゲートする
    let bestAngle = SLOWDOWN_CONE_DEG * DEG;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const base = bot.position; // カプセル中心(新規ベクトル)
      // ★4a 軽量化: rankAimPoints(候補配列を新規生成)を呼ぶ前の粗ゲート。新規オブジェクト生成
      // ゼロで「レンジ外」「コーン外」を即skipする。AIM_PARTS系のdy最大絶対値(TANK head dy=1.0)を
      // 安全マージンとして両判定に加算し、部位オフセットぶんで本来ヒットし得た候補を誤って
      // 弾かないことを保証する(挙動不変)。コーン側は近距離ほどマージン角が発散して自然に
      // ノーガード化する(asinで距離依存の安全角を厳密に算出)ため近接での取りこぼしも無い。
      const gdx = base.x - eye.x;
      const gdy = base.y - eye.y;
      const gdz = base.z - eye.z;
      const gDistSq = gdx * gdx + gdy * gdy + gdz * gdz;
      const gEffRange = maxRange + AIM_PART_DY_MARGIN_M;
      if (gDistSq > gEffRange * gEffRange) continue; // レンジ外
      const gDist = Math.sqrt(gDistSq);
      if (gDist > 1e-3) {
        const marginDenom = Math.max(gDist - AIM_PART_DY_MARGIN_M, 0.05);
        const marginRad = Math.min(Math.PI / 2, Math.asin(Math.min(1, AIM_PART_DY_MARGIN_M / marginDenom)));
        const coneCos = Math.cos(bestAngle + marginRad);
        const dot = forward.x * gdx + forward.y * gdy + forward.z * gdz;
        if (dot < gDist * coneCos) continue; // コーン外(bestAngleは走査中に狭まるので毎回再評価)
      }
      // 機体種に合った部位候補で、角度の近い順に可視が取れるまで走査=最近接の可視部位
      const parts = this.aimPartsFor(bot);
      const ranked = rankAimPoints(eye, forward, base, parts, maxRange);
      for (const cand of ranked) {
        // rankedはeff(角度-頭バイアス)順なのでangleは単調でない。より近い部位を
        // 取り逃さないよう、円錐外の候補はbreakせずcontinueでスキップする
        if (cand.angle >= bestAngle) continue;
        const pt = this._aimScratch.set(cand.point.x, cand.point.y, cand.point.z);
        if (this.smokeBlocks(eye, pt)) continue;
        if (!this.playerCanSee(eye, pt, bot)) continue;
        bestAngle = cand.angle;
        best = {
          dir: new THREE.Vector3(cand.dir.x, cand.dir.y, cand.dir.z),
          yaw: Math.atan2(-cand.dir.x, -cand.dir.z),
          pitch: Math.asin(THREE.MathUtils.clamp(cand.dir.y, -1, 1)),
          angle: cand.angle,
          dist: cand.dist,
          bot,
          part: cand.part,
        };
        break; // このbotの最近接“可視”部位が確定
      }
    }
    return best;
  }

  // 機体種ごとの部位候補テーブル(aimAssistTarget と sniperNearestPartAim の単一の真実)
  private aimPartsFor(bot: Bot): readonly PartOffset[] {
    return bot.kind === 'drone'
      ? DRONE_AIM_PARTS
      : bot.kind === 'tank'
        ? TANK_AIM_PARTS
        : bot.kind === 'turret'
          ? TURRET_AIM_PARTS
          : bot.kind === 'zombie' && bot.tuning.scale !== 1
            ? zombieAimPartsForScale(bot.tuning.scale) // 全巨躯: 頭スナップをスケール追従
            : AIM_PARTS; // humanoid, zombie, master, giant -> AIM_PARTS
  }

  // R59④: SRの吸着点=クロスヘアと“真の角度”が最小の可視部位(頭が明確に近い時だけ頭)。
  // rankAimPoints の head バイアス(+0.4°)は微プルのタイブレーク用で、吸着に使うと遠距離
  // (≈100m超)で頭が常勝=自動HS化するため、ここでは真の角度で選び直す。可視判定は部位ごと
  // (頭出しだけの敵は頭へ、胴だけ見える敵は胴へ=壁に吸われない)
  private sniperNearestPartAim(
    bot: Bot,
    maxRange: number,
  ): { dir: THREE.Vector3; angle: number; dist: number; part: AimPart } | null {
    const eye = this.player.eyePosition;
    const forward = this.cameraForward();
    const ranked = rankAimPoints(eye, forward, bot.position, this.aimPartsFor(bot), maxRange);
    const visible = ranked.filter((cand) => {
      const pt = this._aimScratch.set(cand.point.x, cand.point.y, cand.point.z);
      return !this.smokeBlocks(eye, pt) && this.playerCanSee(eye, pt, bot);
    });
    const best = nearestPartByTrueAngle(visible);
    if (!best) return null;
    return {
      dir: new THREE.Vector3(best.dir.x, best.dir.y, best.dir.z),
      angle: best.angle,
      dist: best.dist,
      part: best.part,
    };
  }

  // プレイヤー視点からpointが見えるか(botCanSeeのプレイヤー版)。
  // 自分のコライダーは除外し、最初に当たったのが対象botなら可視
  private playerCanSee(eye: THREE.Vector3, point: THREE.Vector3, bot: Bot): boolean {
    const to = SPOT_EYE_SCRATCH.copy(point).sub(eye);
    const dist = to.length();
    if (dist < 0.2) return true;
    const dir = to.multiplyScalar(1 / dist);
    // 契約(line ~537): boundary(ghost壁)は視線を遮蔽しない。hasLineOfSight(botCanSee)と
    // 同じ除外原則をplayerCanSeeにも揃える(R57 ⑥任意LOW: 従来はここだけ非対称だった)
    const hit = this.castRay(eye, dir, dist - 0.2, this.player.body, this.notBoundary);
    if (hit === null) return true;
    const tag = this.tags.get(hit.collider.handle);
    return tag?.kind === 'bot' && tag.bot === bot;
  }

  /** ① 戦闘引力: キル/発砲/被弾イベントの位置をEMAで記録(~10秒減衰) */
  private recordCombatPos(pos: THREE.Vector3): void {
    // 10秒以上戦闘が無ければ古い重心を引きずらずリセット(hotspotEmaのprev=null経路)
    const fresh =
      Number.isFinite(this.hotspotLastT) && this.elapsed - this.hotspotLastT < HOTSPOT_DECAY_S;
    const next = hotspotEma(
      fresh ? { x: this.hotspotPos.x, z: this.hotspotPos.z } : null,
      { x: pos.x, z: pos.z },
    );
    this.hotspotPos.set(next.x, pos.y, next.z);
    this.hotspotLastT = this.elapsed;
  }

  /** ③ ミニマップ発砲ブリップのスナップショット計算(プレイヤー相対座標 + age01) */
  private computeFireBlips(): ReadonlyArray<{ relX: number; relZ: number; age01: number }> {
    if (this.config.mode === 'zombie' || this.config.mode === 'training') return NO_ITEMS;
    if (this._fireBlips.length === 0) return NO_ITEMS;
    const px = this.player.position.x;
    const pz = this.player.position.z;
    const out: Array<{ relX: number; relZ: number; age01: number }> = [];
    for (const b of this._fireBlips) {
      const age = this.elapsed - b.spawnedAt;
      if (age <= 1.0) {
        out.push({ relX: b.x - px, relZ: b.z - pz, age01: age });
      }
    }
    return out;
  }

  // ドミネーションでは自チームが持っていない最寄り拠点へ、
  // TDMの味方BOTはプレイヤーの近くへ向かわせる

  // ── R54-F3: StoryEngine への遅延クロージャDI(F2のZombieHostと同方式) ──
  private makeStoryHost(): StoryHost {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return {
      get player() { return self.player; },
      get sounds() { return self.sounds; },
      get bots() { return self.bots; },
      get mission() { return self.mission; },
      get modifierSet() { return self.modifierSet; },
      get scene() { return self.scene; },
      get config() { return self.config; },
      get input() { return self.input; },
      get effects() { return self.effects; },
      get tracker() { return self.tracker; },
      get colors() { return self.colors; },
      get botSpawns() { return self.botSpawns; },
      get playerSpawns() { return self.playerSpawns; },
      get announcements() { return self.announcements; },
      get feed() { return self.feed; },
      get incoming() { return self.incoming; },
      get weapons() { return self.weapons; },
      get activeWeapon() { return self.activeWeapon; },
      get streakManager() { return self.streakManager; },
      get darkSlashWaves() { return self.darkSlashWaves; },
      get ultCharge() { return self.ultCharge; },
      set ultCharge(v: number) { self.ultCharge = v; },
      get ultReadyNotified() { return self.ultReadyNotified; },
      set ultReadyNotified(v: boolean) { self.ultReadyNotified = v; },
      get tookDamage() { return self.tookDamage; },
      set tookDamage(v: boolean) { self.tookDamage = v; },
      get deathVeil() { return self.deathVeil; },
      set deathVeil(v: number) { self.deathVeil = v; },
      get over() { return self.over; },
      set over(v: boolean) { self.over = v; },
      spawnBot: (name, spawn, color, team, tuning, tier, kind) =>
        self.spawnBot(name, spawn, color, team, tuning, tier, kind),
      pickSpawn: (candidates, enemies, occupants) => self.pickSpawn(candidates, enemies, occupants),
      notePlayerDeath: (killer) => self.notePlayerDeath(killer),
      aliveEnemyCount: () => self.aliveEnemyCount(),
      addShake: (v) => self.addShake(v),
      emitMedals: (events) => self.emitMedals(events),
      refillGrenades: () => self.refillGrenades(),
      incomingAngle: (source) => self.incomingAngle(source),
      disposeDarkSlashWave: (w) => self.disposeDarkSlashWave(w),
      hostilesOf: (team) => self.hostilesOf(team),
      resetRoundStreaks: () => self.resetRoundStreaks(),
      groundAt: (x, fromY, z) => groundBelow(self.physics, x, fromY, z),
      hasStandingRoom: (x, floorY, z) => hasStandingRoom(self.physics, x, floorY, z),
      nearestOpen: (x, z) => self.field?.director.map.nav.nearestOpen(x, z) ?? null,
    };
  }

  // 目標が壁の向こうなら、回り込むための経由点に差し替える
  private navObjective(bot: Bot, playerPos: THREE.Vector3): THREE.Vector3 | null {
    const p = bot.getPositionInto(NAV_FROM_SCRATCH);
    if (bot.kind === 'zombie') {
      // 直進できるなら null を返し、標的そのものを追わせる
      const via = this.player.alive
        ? this.zombieNav?.waypoint(p.x, p.z, playerPos.x, playerPos.z, this.elapsed)
        : null;
      return via ? NAV_TO_SCRATCH.set(via.x, playerPos.y, via.z) : null;
    }
    const goal = this.objectiveFor(bot);
    const walks = bot.kind !== 'drone' && bot.kind !== 'tank' && bot.kind !== 'turret';
    const via = goal && walks ? this.nav?.waypoint(p.x, p.z, goal.x, goal.z) : null;
    return goal && via ? NAV_TO_SCRATCH.set(via.x, goal.y, via.z) : goal;
  }

  private objectiveFor(bot: Bot): THREE.Vector3 | null {
    // R53-W2 M2b: S&D — 攻撃側はサイト/ドロップボムへ、守備側はサイト警戒/解除へ(StoryEngineへ委譲)
    const sndObjective = this.story.sndObjectiveFor(bot);
    if (sndObjective !== undefined) return sndObjective;
    if (this.domination) {
      let best: THREE.Vector3 | null = null;
      let bestDist = Infinity;
      for (const zone of this.domination.zones) {
        if (zone.owner === bot.team && !zone.contested) continue;
        const center = this.zoneCenters.get(zone.id);
        if (!center) continue;
        const dist = bot.position.distanceTo(center);
        if (dist < bestDist) {
          bestDist = dist;
          best = center;
        }
      }
      return best;
    }
    // ハードポイント: 常にアクティブゾーンへ向かわせる(占拠or防衛)
    if (this.hardpointState) {
      return this.hardpointZonePositions[this.hardpointState.currentZoneIndex] ?? null;
    }
    // キルコンファーム: 15m以内の最寄りタグへ向かわせる(無ければ交戦優先=null)
    if (this.kcState) {
      let best: THREE.Vector3 | null = null;
      let bestDist = 15;
      for (const entity of this.kcDogTagEntities) {
        const dx = entity.group.position.x - bot.position.x;
        const dz = entity.group.position.z - bot.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist < bestDist) {
          bestDist = dist;
          best = entity.group.position.clone();
        }
      }
      return best;
    }
    return null;
  }

  private makeField(boxes: StageLayout['boxes'], seed: number): BotField {
    const { config } = this;
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const self = this;
    return new BotField(
      {
        boxes,
        size: config.stage.size,
        seed,
        difficulty: this.botSkill,
        playerTeam: PLAYER_TEAM,
        hunts: !this.mission,
        solo: !this.mission && !this.modeDef.teamBased,
        oneLife: this.modifierSet.has('one-life'),
      },
      {
        get bots() { return self.bots; },
        smokeBlocks: (ax, ay, az, bx, by, bz) =>
          this.smokeZones.length > 0 && this.smokeBlocks(SMOKE_A.set(ax, ay, az), SMOKE_B.set(bx, by, bz)),
        candidates: (bot) => this.nearestConeCandidates(bot),
        // 気付いた後に頭脳の反応の遅れが別に乗るので、その分だけ早く気付かせる。潜入任務の見つかりやすさは変えない
        spotRate: (bot, cand: Candidate) =>
          this.calcSpotRate(bot, cand as SpotCand) * (this.mission?.objective.kind === 'infiltrate' ? 1 : 1.6),
        order: (bot, goal) => this.orderFor(bot, goal),
        throwGrenade: (mind, x, y, z, vx, vy, vz) => this.botThrow(mind, x, y, z, vx, vy, vz),
      },
    );
  }

  /** 任務では任務の難しさ、ほかは試合の難しさ */
  private get botSkill(): Difficulty {
    const { mission, config } = this;
    return mission ? missionSkill(mission.difficulty, config.missionDifficulty ?? 'normal') : config.difficulty;
  }

  /** 自機、手榴弾、形勢を頭脳に見せる */
  private showField(field: BotField, dt: number, noisy: boolean): void {
    const { director } = field;
    const view = director.player;
    const { player } = this;
    const eye = player.getEyePositionInto(SPOT_EYE_SCRATCH);
    if (dt > 0) {
      view.vx = view.alive ? THREE.MathUtils.clamp((eye.x - view.x) / dt, -24, 24) : 0;
      view.vz = view.alive ? THREE.MathUtils.clamp((eye.z - view.z) / dt, -24, 24) : 0;
    }
    view.aliveS = player.alive ? view.aliveS + dt : 0;
    view.alive = player.alive;
    view.x = eye.x;
    view.y = eye.y;
    view.z = eye.z;
    view.feetY = player.position.y - PLAYER_FEET_OFFSET;
    view.fx = -Math.sin(player.yaw);
    view.fz = -Math.cos(player.yaw);
    director.grenades.length = 0;
    for (const { projectile } of this.thrown) {
      if (projectile.spec.kind !== 'frag') continue;
      const { x, y, z } = projectile.position;
      director.grenades.push({ x, y, z, fuseS: projectile.fuseRemainingS, radius: projectile.spec.radius });
    }
    if (this.modeDef.teamBased) {
      const lead = (this.scores.get(PLAYER_TEAM) - this.scores.get(ENEMY_TEAM)) / Math.max(6, this.modeDef.scoreTarget * 0.2);
      director.setLead(PLAYER_TEAM, lead);
      director.setLead(ENEMY_TEAM, -lead);
    }
    director.hot.x = this.hotspotPos.x;
    director.hot.z = this.hotspotPos.z;
    director.hot.at = this.hotspotLastT;
    field.begin(dt, this.elapsed);
    if (noisy) field.footsteps();
  }

  /** 人型に目的を渡す。無ければ、頭脳が自分で行き先を選ぶ */
  private orderFor(bot: Bot, goal: Goal): void {
    goal.kind = 'none';
    const at = bot.getPositionInto(NAV_FROM_SCRATCH);
    const site = this.story.sndObjectiveFor(bot);
    if (site) {
      const { sndRound, sndBombDropPos } = this.story;
      const attacks = this.story.sndIsAttacker(bot.team);
      const pickup = attacks && sndBombDropPos !== null && sndRound?.carrierUid === null;
      // 爆弾を持つ者と、解除に最も近い者は爆弾のそばを離れない。ほかは少し離れて守る
      const hands = attacks
        ? sndRound?.carrierUid === bot.uid
        : sndRound?.phase === 'planted' && this.nearestOfTeam(bot.team, site) === bot;
      goal.kind = pickup ? 'pickup' : hands ? 'site' : 'zone';
      goal.r = pickup ? 1 : hands ? 4 : 11;
      goal.x = site.x;
      goal.z = site.z;
      return;
    }
    if (this.domination) {
      let best = Infinity;
      for (const zone of this.domination.zones) {
        const c = this.zoneCenters.get(zone.id);
        if (!c) continue;
        const d = Math.hypot(c.x - at.x, c.z - at.z);
        const mine = zone.owner === bot.team && !zone.contested;
        // 取った拠点には4人に1人だけ残り、ほかは次の拠点へ向かう。同じ拠点に固まらないよう個体ごとに好みを持つ
        const guard = bot.uid % 4 === 0;
        const taste = ((bot.uid * 31 + zone.id.charCodeAt(0) * 17) % 40);
        const cost = d + taste + (mine ? (guard ? 15 : 400) : 0);
        if (cost >= best) continue;
        best = cost;
        goal.kind = 'zone';
        goal.x = c.x;
        goal.z = c.z;
        goal.r = mine ? 10 : ZONE_RADIUS;
      }
      return;
    }
    if (this.hardpointState) {
      const c = this.hardpointZonePositions[this.hardpointState.currentZoneIndex];
      if (!c) return;
      goal.kind = 'zone';
      goal.x = c.x;
      goal.z = c.z;
      // 3人に1人は外側で入り口を押さえる
      goal.r = bot.uid % 3 === 0 ? 11 : ZONE_RADIUS;
      return;
    }
    if (this.kcState) {
      let best = 18;
      for (const { group } of this.kcDogTagEntities) {
        const d = Math.hypot(group.position.x - at.x, group.position.z - at.z);
        if (d >= best) continue;
        best = d;
        goal.kind = 'pickup';
        goal.x = group.position.x;
        goal.z = group.position.z;
        goal.r = 1;
      }
      if (goal.kind !== 'none') return;
    }
    if (bot.team === PLAYER_TEAM && this.modeDef.teamBased && this.player.alive && !this.mission && !this.squad.includes(bot) && this.escorts(bot, at)) {
      goal.kind = 'follow';
      goal.x = this.player.position.x;
      goal.z = this.player.position.z;
      goal.r = 7;
    }
  }

  /** 自機に付く味方は近い方から3人まで。付いた者は少し離れても付き続ける */
  private escorts(bot: Bot, at: THREE.Vector3): boolean {
    const p = this.player.position;
    const mine = Math.hypot(at.x - p.x, at.z - p.z) - (bot.mind?.goal.kind === 'follow' ? 8 : 0);
    if (mine > 45) return false;
    let nearer = 0;
    for (const o of this.bots) {
      if (o === bot || !o.alive || o.team !== PLAYER_TEAM || !o.mind) continue;
      const q = o.mind.body;
      if (Math.hypot(q.x - p.x, q.z - p.z) - (o.mind.goal.kind === 'follow' ? 8 : 0) < mine) nearer += 1;
    }
    return nearer < 3;
  }

  private nearestOfTeam(team: TeamId, to: THREE.Vector3): Bot | null {
    let best: Bot | null = null;
    let bestD = Infinity;
    for (const b of this.bots) {
      if (!b.alive || b.team !== team || !b.mind) continue;
      const d = Math.hypot(b.mind.body.x - to.x, b.mind.body.z - to.z);
      if (d >= bestD) continue;
      best = b;
      bestD = d;
    }
    return best;
  }

  /** 巨躯が跳んで着地した衝撃。当たるかどうかは onMelee の側で決める */
  private giantSlam(bot: Bot): void {
    const at = HOT_DIFF_SCRATCH.set(bot.position.x, bot.feetY + 0.05, bot.position.z);
    const { pan, distance } = this.panAndDistance(at);
    if (distance > 45) return;
    this.effects.landingShockwave(at, 1, this.settings.reduceMotion);
    this.sounds.rocketSubBoom(pan, distance);
    if (distance < 14) this.addShake(0.3 * (1 - distance / 14));
  }

  /** 自機に届きそうな敵の手榴弾 */
  private nearestFrag(): MatchSnapshot['fragWarn'] {
    if (!this.player.alive) return undefined;
    const { fragWarn: out } = this;
    out.dist = BOT_FRAG.radius + 2;
    let found: GrenadeProjectile | null = null;
    for (const { by, projectile } of this.thrown) {
      if (!by || by.team === PLAYER_TEAM) continue;
      const dist = projectile.position.distanceTo(this.player.position);
      if (dist >= out.dist) continue;
      found = projectile;
      out.dist = dist;
    }
    if (!found) return undefined;
    out.angle = this.incomingAngle(found.position);
    out.fuseS = found.fuseRemainingS;
    return out;
  }

  private botThrow(mind: Mind, x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
    const by = this.bots.find((b) => b.uid === mind.uid);
    if (!by) return;
    const projectile = new GrenadeProjectile(BOT_FRAG, new THREE.Vector3(x, y, z), new THREE.Vector3(vx, vy, vz), 0.9);
    const mesh = new THREE.Mesh(projectileGeometry('frag'), projectileMaterial());
    mesh.scale.setScalar(1.35);
    mesh.castShadow = true;
    mesh.position.copy(projectile.position);
    this.scene.add(mesh);
    this.thrown.push({ projectile, mesh, by, age: 0 });
  }

  /** ボットの手榴弾。敵味方の区別は投げた者から見て決める */
  private botBlast(by: Bot, point: THREE.Vector3): void {
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === by.team) continue;
      const center = bot.position;
      const damage = explosionDamage(BOT_FRAG, Math.min(center.distanceTo(point), bot.headPosition().distanceTo(point)));
      if (damage <= 0 || !this.explosionReaches(point, center)) continue;
      if (bot.takeDamage(damage, point.clone().sub(center))) this.creditBotKill(by, bot);
    }
    if (by.team !== PLAYER_TEAM && this.player.alive) {
      const dist = this.player.position.distanceTo(point);
      const damage = explosionDamage(BOT_FRAG, dist);
      if (damage > 0 && this.explosionReaches(point, this.player.position)) {
        this.hurtByBot(by, damage, point, BOT_FRAG.name, Math.min(0.7, damage * 0.01));
      }
    }
    for (const [handle, prop] of this.breakableProps) {
      const damage = explosionDamage(BOT_FRAG, prop.pos.distanceTo(point));
      if (damage > 0) this.applyPropDamage(handle, damage);
    }
  }

  /** 人型の殴り。振り切った瞬間に、目の前の相手へ当てる */
  private botPunch(bot: Bot, mind: Mind): void {
    const { tgt, body } = mind;
    const dx = tgt.x - body.x;
    const dz = tgt.z - body.z;
    const d = Math.hypot(dx, dz);
    const ahead = (-Math.sin(bot.headingYaw) * dx - Math.cos(bot.headingYaw) * dz) / (d || 1);
    if (d > 2.3 || ahead < 0.5 || Math.abs(tgt.y - body.eyeY) > 1.6) return;
    const damage = bot.tuning.damage * (bot.kind === 'master' ? 2 : 3);
    if (tgt.isPlayer) {
      if (this.player.alive) this.hurtByBot(bot, damage, bot.position, '銃床', 0.3);
      return;
    }
    const victim = this.bots.find((b) => b.uid === tgt.uid);
    if (victim?.alive && victim.takeDamage(damage, bot.position.sub(victim.position))) this.creditBotKill(bot, victim);
  }

  /** ボットの攻撃が自機に当たった。weapon が null なら持っている銃の名前 */
  private hurtByBot(bot: Bot, damage: number, from: THREE.Vector3, weapon: string | null, shake: number): void {
    const died = this.player.takeDamage(damage);
    this.duel.take(bot.uid, damage);
    this.tookDamage = true;
    this.haptic(110, 0.5, 0.55);
    this.addShake(shake);
    this.addUltCharge(damage * ULT_ON_DAMAGE_PER_HP);
    this.sounds.hurt();
    const angle = this.incomingAngle(from);
    this.incoming.push(angle);
    // 撃たれた側へ頭が振れる。どちらから来たかが、印を見る前に分かる
    this.punchRoll.punch(-Math.sin(angle) * Math.min(0.02, 0.007 + damage * 0.0003));
    this.tracker.onPlayerDamaged();
    this.sounds.playerBodyHit(Math.sin(angle), Math.min(1, damage / 100));
    if (this.config.mode !== 'zombie' && !this.mission) this.recordCombatPos(from);
    if (!died) return;
    bot.kills += 1;
    this.addKillScore(bot.team);
    this.spawnPlayerDogTag();
    // 倒した武器の名前は、昇格で次の銃へ替わる前に取る
    const gun = this.ggState ? WEAPON_DEFS[this.ggState.getWeaponIdAt(this.ggState.getBotRank(bot.uid))]?.name : undefined;
    if (this.ggState) this.ggOnBotKill(bot, null);
    this.feed.push({ killer: bot.name, victim: PLAYER_NAME, weapon: weapon ?? gun ?? 'ボットAR', headshot: false });
    this.sounds.death();
    this.notePlayerDeath(bot);
  }

  /** 決着の後か。後に起きた撃破で、決着の録画を上書きしない(S&Dはラウンド終了の4秒間も撃ち合いが続く) */
  private decided(): boolean {
    return this.over || (this.story.sndRound?.isResolved ?? (!this.mission && this.scores.winner() !== null));
  }

  private creditBotKill(bot: Bot, victim: Bot): void {
    const decided = this.decided();
    // 番人は道具: 壊しても撃破や得点は付かず、番人の撃破は置いたプレイヤーの撃破になる
    if (countsAsPerson(victim)) {
      if (!countsAsPerson(bot) && bot.team === PLAYER_TEAM) {
        this.player.kills += 1;
        this.turretKills += 1;
      } else {
        bot.kills += 1;
      }
      this.addKillScore(bot.team);
      this.spawnDogTag(victim);
      this.noteMissionKill(victim);
      if (!decided && this.config.mode !== 'zombie') {
        const distM = Math.round(
          Math.hypot(victim.position.x - bot.position.x, victim.position.z - bot.position.z),
        );
        this.killcam.noteKill(
          false, this.bots.indexOf(bot), this.bots.indexOf(victim), this.elapsed,
          killcamWeaponFor(bot), distM,
        );
      }
    }
    this.scoreboardDirty = true;
    // ガンゲーム: bot-bot キルのランク進行(killer rankUp, victim rankDown は近接のみ。bot間は近接なし)
    const ggWepName2 = this.ggState ? (WEAPON_DEFS[this.ggState.getWeaponIdAt(this.ggState.getBotRank(bot.uid))]?.name ?? 'ボットAR') : 'ボットAR';
    if (this.ggState) this.ggOnBotKill(bot, victim);
    this.feed.push({
      killer: bot.name,
      victim: victim.name,
      weapon: ggWepName2,
      headshot: false,
    });
    this.tracker.onFeed(false); // 他者のキルは自分の連続フィード(QuadFeed)を分断する
    this.botDeathFx(victim);
  }

  private botShoot(bot: Bot, origin: THREE.Vector3, dir: THREE.Vector3): void {
    const tuning = bot.tuning;
    const power = tuning.damage * bot.shotDamageMul;
    const director = this.field?.director;
    const sting = director && bot.mind ? bot.mind.skill.power * director.sting : 1;
    if (director) {
      if (bot.mind || bot.team !== PLAYER_TEAM) director.fairShot(bot.mind, origin.x, origin.y, origin.z, dir, power * sting);
      director.noise(bot.uid, bot.team, origin.x, origin.z, BOT_SHOT_HEAR_M);
    }
    // 射程は索敵距離に合わせる(elite/bossが遠距離で見えても弾が届かない不整合を解消)
    const range = Math.max(BOT_VIEW_DISTANCE, tuning.viewDistM);
    const hit = this.castRayWithNormal(origin, dir, range, bot.body);
    const end = hit
      ? origin.clone().addScaledVector(dir, hitToi(hit))
      : origin.clone().addScaledVector(dir, range);
    // 弾の判定は目の高さから出る。炎と光の筋だけを、構えた銃の先から出す
    const barrel = origin.clone().addScaledVector(dir, 0.72);
    barrel.y -= 0.22;
    this.enemyAssetPipeline?.muzzle(bot.uid, barrel);
    this.effects.tracer(
      barrel,
      end,
      bot.team === PLAYER_TEAM ? this.colors.allyTracer : this.colors.enemyTracer,
    );
    const gap = this.camera.position.distanceTo(origin);
    if (gap < 90) this.effects.combat.muzzleFlash(barrel, dir, 1 + Math.min(1.4, gap / 45));
    if (hit?.normal && gap < 120) {
      const struck = this.tags.get(hit.collider.handle);
      if (struck?.kind === 'world') {
        // 遠くの着弾は小さくて見えないので、手前だけ出す
        const near = this.camera.position.distanceTo(end);
        if (near < 45) {
          const surface = this.surfaceAt(hit.collider.handle, hit.normal.y);
          this.effects.impact(end, new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z), surface, dir, near < 18 ? 0.8 : 0.5);
          // すぐ横の壁に刺さる音で、どこを狙われているかが分かる
          if (near < 16) {
            const ip = this.panAndDistance(end);
            this.sounds.impactSurface(soundOf(surface), ip.pan, ip.distance, false);
          }
        }
      }
    }
    if (this.config.mode !== 'zombie') {
      this.killcam.recordShot(
        origin,
        end,
        bot.team === PLAYER_TEAM ? this.colors.allyTracer : this.colors.enemyTracer,
        this.elapsed,
        false,
        bot.uid,
      );
    }

    // 発砲音は方向と距離をつけて鳴らす。敵弾のみ遮蔽レイ1本で「壁越しのこもり」を判定
    const { pan, distance } = this.panAndDistance(origin);
    let occluded = false;
    if (bot.team !== PLAYER_TEAM && this.player.alive) {
      const eye = this.player.eyePosition;
      const toEar = eye.clone().sub(origin);
      const earDist = toEar.length();
      if (earDist > 1) {
        const block = this.castRay(origin, toEar.normalize(), earDist - 0.4, bot.body);
        // 世界ジオメトリ(壁/障害物)に遮られている時だけこもらせる
        if (block) {
          const bt = this.tags.get(block.collider.handle);
          occluded = bt === undefined || bt.kind === 'world';
        }
      }
      // 弾のwhizz: 頭部至近(2.5m)を通過した弾のかすめ音(超近接2m以内の発砲は除外)。
      // プレイヤーに命中した弾は被弾音が鳴るのでニアミス音は重ねない
      const hitPlayer = hit ? this.tags.get(hit.collider.handle)?.kind === 'player' : false;
      const segLen = end.distanceTo(origin);
      const ca = closestApproach(origin, dir, segLen, eye);
      if (!hitPlayer && ca.dist < 2.5 && ca.along > 2) {
        const at = origin.clone().addScaledVector(dir, ca.along);
        const wp = this.panAndDistance(at);
        this.sounds.bulletWhizz(wp.pan, 1 - ca.dist / 2.5);
      }
      // R30 bulletCrack: 1.5m 以内の至近弾にクラック音 + 制圧エンベロープ更新
      if (!hitPlayer && ca.dist < 1.5 && ca.along > 2) {
        const atCrack = origin.clone().addScaledVector(dir, ca.along);
        const wpc = this.panAndDistance(atCrack);
        this.sounds.bulletCrack(wpc.pan, 1 - ca.dist / 1.5);
        const nowSec = this.elapsed;
        this.nearBulletLog.push(nowSec);
        const cutoff = nowSec - 1.2;
        while (this.nearBulletLog.length > 0 && this.nearBulletLog[0]! < cutoff) {
          this.nearBulletLog.shift();
        }
        const n = this.nearBulletLog.length;
        if (n >= 3) {
          this.sounds.suppressionWhoosh(Math.min(1, n / 6));
          this.suppressEnv = Math.min(1, this.suppressEnv + 0.35);
        }
      }
    }
    // R54 音響2: 背後判定(音源方位と視線の内積<0)
    this.sounds.enemyShot(pan, distance, occluded, this.isBehindPlayer(origin), {
      profile: botSoundProfile(bot.kind, bot.tier, enemyVariantFor(bot.uid, bot.team)),
      uid: bot.uid,
      ally: bot.team === PLAYER_TEAM && this.config.mode !== 'ffa',
    });

    // ① 戦闘引力: 発砲イベント記録(敵botのみ・ゾンビ除外)
    if (bot.team !== PLAYER_TEAM && this.config.mode !== 'zombie' && !this.mission) {
      this.recordCombatPos(origin);
    }
    // ③ 発砲ブリップ追加(敵botのみ・スロットル0.5s/bot)
    if (bot.team !== PLAYER_TEAM && this.config.mode !== 'zombie' && this.config.mode !== 'training') {
      const lastBlip = this._fireBlipLastT.get(bot.uid) ?? -Infinity;
      if (this.elapsed - lastBlip >= 0.5) {
        this._fireBlipLastT.set(bot.uid, this.elapsed);
        this._fireBlips.push({ x: origin.x, z: origin.z, spawnedAt: this.elapsed, botUid: bot.uid });
      }
    }

    if (!hit) return;
    const tag = this.tags.get(hit.collider.handle);
    director?.whizz(bot.team, origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, hitToi(hit));
    const damage = damageAtDistance(power, hitToi(hit), BOT_FALLOFF);

    // 戦車の主砲: 着弾点で炸裂し、直撃しなくても至近のプレイヤーへスプラッシュが入る
    if (bot.kind === 'tank' && bot.team !== PLAYER_TEAM) {
      this.blastFx(end, 2.8);
      const boom = this.panAndDistance(end);
      this.sounds.explosion(boom.pan, boom.distance);
      const splashD = this.player.alive ? this.player.position.distanceTo(end) : Infinity;
      if (splashD < 3.2 && tag?.kind !== 'player' && this.config.mode !== 'training') {
        const died = this.player.takeDamage(14);
        this.duel.take(bot.uid, 14);
        this.tookDamage = true;
        this.addShake(0.25);
        this.addUltCharge(14 * ULT_ON_DAMAGE_PER_HP);
        this.incoming.push(this.incomingAngle(end));
        this.sounds.hurt();
        this.tracker.onPlayerDamaged();
        this.sounds.playerBodyHit(Math.sin(this.incomingAngle(end)), Math.min(1, 14 / 100));
        // スプラッシュ死も直撃と同じ死亡処理(キルカメラ/死亡音/フィード/キル加算)
        if (died) {
          bot.kills += 1;
          this.addKillScore(bot.team);
          this.spawnPlayerDogTag();
          this.feed.push({ killer: bot.name, victim: PLAYER_NAME, weapon: '戦車砲', headshot: false });
          this.sounds.death();
          this.notePlayerDeath(bot);
        }
      }
    }

    if (tag?.kind === 'player' && this.player.alive) {
      // 味方の流れ弾はダメージにしない
      if (bot.team === PLAYER_TEAM) return;
      if (this.config.mode === 'training') return;
      this.hurtByBot(bot, damage * sting, origin, null, 0.16);
      return;
    }

    if (tag?.kind === 'bot' && tag.bot.alive && tag.bot.team !== bot.team) {
      // painDir: 被弾したbotが射手(bot)方向へ振り向く材料(victim→attacker)
      // 護衛対象は避けも隠れもしないので、そのままだと精鋭1人に数秒で倒される
      const dealt = tag.bot === this.story.escortBot ? damage * ESCORT_BULLET_MUL : damage;
      if (tag.bot.takeDamage(dealt, bot.position.clone().sub(tag.bot.position))) this.creditBotKill(bot, tag.bot);
    }
  }

  // キルを取ったチームのスコアを進める。ドミネーション/ハードポイント/キルコンファーム/ガンゲームはキル直接加算なし
  private addKillScore(team: TeamId): void {
    if (killsScore(this.config.mode)) {
      this.scores.add(team, 1);
    }
  }

  // ── ガンゲーム: プレイヤーがキルを取ったとき ──────────────────────────────────────────
  private ggOnPlayerKill(killedBot: Bot, isMelee: boolean): void {
    if (!this.ggState) return;
    // ランクアップ
    const { newRank, isWin } = this.ggState.playerRankUp();
    this.ggRankUpFlash = true;

    // setback: メレーキルされた bot のランクダウン(BO2仕様)
    if (isMelee) {
      this.ggState.botRankDown(killedBot.uid);
      this.ggSetback = true;
      this.announcements.push('SETBACK!');
    }

    // 武器切替(ランク20は fists なのでそのまま)
    // T3: WEAPON_DEFS の生参照ではなく applyAttachments(base, []) のクローンを使う
    // (switchPrimaryWeapon等と同じ流儀。def変異系機能(ext-mag等)がWEAPON_DEFS本体を
    // 書き換えてしまう将来の波及を断つ)
    const newWeaponId = this.ggState.getWeaponIdAt(newRank);
    const newBaseDef = WEAPON_DEFS[newWeaponId] ?? WEAPON_DEFS['kaede-ar']!;
    const newDef = applyAttachments(newBaseDef, []);
    const newWeapon = new Weapon(newDef);
    this.recoil.reset();
    newWeapon.raise();
    (this.weapons as Weapon[])[0] = newWeapon;
    if (this.activeIndex !== 0) this.activeIndex = 0;
    this.viewModel.setWeapon(newWeapon.def);
    this.adsLatch = false;

    // ランクアップアナウンス(R53-W3 M3: MK.IIIモーメント併用)
    const notice = ggRankUpNotice(newRank, isWin, newDef.name);
    if (notice) {
      this.moments.push({ kind: 'ggrank', title: notice.momentTitle, sub: 'RANK' });
      this.announcements.push(notice.announcement);
    }
    this.sounds.announceMedal(1, this.settings.announcerVolume);

    // 勝利判定: ランク20で1キル
    if (isWin) {
      this.over = true;
    }
  }

  // ── ガンゲーム: bot がキルを取ったとき ────────────────────────────────────────────────
  private ggOnBotKill(killer: Bot, _victim: Bot | null): void {
    if (!this.ggState) return;
    const { isWin } = this.ggState.botRankUp(killer.uid);
    if (isWin) {
      this.over = true;
    }
  }

  // killerは敵BOTに倒された場合のみ。自爆や火災ではキルカメラを出さない
  private notePlayerDeath(killer: Bot | null = null): void {
    // P-H確証バグ修正: トグル設定時のラッチが死亡でリセットされず、リスポーン直後に
    // しゃがみ/ADSが継続していた
    this.crouchLatch = false;
    this.adsLatch = false;
    // R53-W3 M3: 死亡で溜め段/ブリンク連携ウィンドウを解除(視覚残留防止)
    this.resetChargeStage();
    this.blinkComboUntil = -Infinity;
    // ★V-D修正: 3連ブリンクのチェーンも死亡でクリア(2連→死亡→即リスポーン1回で
    // 放電ノヴァが早期暴発するのを防ぐ)
    this.blinkChain.length = 0;
    // 訓練場: プレイヤーは無敵なので呼ばれないはずだが念のためガード
    if (this.config.mode === 'training') return;
    this.scoreboardDirty = true; // ★6 デス(相手キル)確定は即時反映
    // BO2 スコアストリーク: 死亡でprogress リセット (バンク保持)
    this.streakManager.onDeath();
    // RC-XD操縦中に死亡した場合は強制終了(本体は無防備という仕様)
    if (this.rcxdActive) this.cancelRcxd();
    this.deathPos = this.player.position;
    this.orbitAngle = this.player.yaw + Math.PI / 2;
    this.killer = killer;
    this.duel.settle(killer);
    this.killcamTimer = killer ? KILLCAM_S : 0;
    // 倒れる所を見せたいので、暗転は薄く
    this.deathVeil = killer && !this.settings.reduceMotion ? 0.3 : 0.85;
    if (killer) {
      // アンカーを固定(killerが動いても構図が破綻しないよう死亡時の姿勢を凍結)
      this.killcamAnchorHead.copy(killer.headPosition());
      this.killcamAnchorPos.copy(killer.position);
      this.killcamWeaponLabel = killcamWeaponFor(killer);
      const dx = killer.position.x - this.player.position.x;
      const dz = killer.position.z - this.player.position.z;
      this.killcamDistM = Math.round(Math.hypot(dx, dz));
      // ファイナルキルカム: ボットのキルを記録(武器ラベル+距離はシネマ帯バナーが消費)。
      // 得点は先に入っているので、この撃破で決まったのか、同じコマの別の撃破で決まっていたのかを分ける
      const late = this.decided() && this.killcam.killElapsed === this.elapsed;
      if (!late && this.config.mode !== 'zombie') {
        this.killcam.noteKill(
          false, this.bots.indexOf(killer), -1, this.elapsed,
          this.killcamWeaponLabel ?? undefined, this.killcamDistM,
        );
      }
      this.killcamElapsedS = 0;
      this.killcamArc = 0;
      this.prevKillcamCamActive = false;
      this.killcamSeeded = false; // 現在のカメラ姿勢を一人称からシードし直す
    } else {
      this.killcamWeaponLabel = null;
    }
  }

  // 銃声を「聞かせる」。全周検知にはせず、音源方向への警戒(調査行動)を与える
  // カウンターUAV発動中は警戒伝播半径を半減(本家の敵ミニマップ妨害に相当するbot戦翻案)
  private alertBots(radius: number): void {
    const effectiveRadius = this.cauavTimer > 0 ? radius * 0.5 : radius;
    const pos = this.player.position;
    if (this.field && (radius === ALERT_RADIUS || radius === ALERT_RADIUS_SUPPRESSED)) {
      // 銃弾がそばを通った敵は頭を下げる
      const eye = this.player.getEyePositionInto(SPOT_EYE_SCRATCH);
      const dir = this.cameraForward();
      this.field.horde.rouse();
      this.field.director.whizz(PLAYER_TEAM, eye.x, eye.y, eye.z, dir.x, dir.y, dir.z, 90);
    }
    for (const bot of this.bots) {
      if (bot.alive && bot.team !== PLAYER_TEAM && bot.position.distanceTo(pos) < effectiveRadius) {
        bot.alert = 4;
        bot.alertPos = reuseVec3(bot.alertPos, pos);
        if (bot.mind && !bot.mind.tgt.visible) bot.mind.hear(pos.x, pos.z, true);
      }
    }
  }

  /** 撃った反動を視点へ渡す。実際に動かすのは frame()(30〜50msかけて入れる) */
  private kickView(step: RecoilStep, scale = 1): void {
    const def = this.activeWeapon.def;
    this.recoil.kick(step, def.recoilRecoveryPerS, 60 / def.rpm, scale);
  }

  /** 撃った後の、弾に関わらない反応: 画面の跳ね、銃口の煙、薬莢 */
  private shotAftermath(def: WeaponDef): void {
    const feel = shotFeel(def);
    const ads = this.activeWeapon.adsProgress;
    const calm = this.settings.reduceMotion ? 0 : this.settings.screenShake;
    // 狙っている時は、的を見失わないよう弱める
    this.addShake(feel.trauma * (1 - 0.6 * ads));
    this.punchFov = Math.min(3, this.punchFov + feel.fov * (1 - 0.45 * ads) * calm);
    this.punchRoll.punch(feel.roll * (Math.sin(this.elapsed * 91.7) > 0 ? 1 : -1) * (1 - 0.5 * ads));
    if (this.killcamCamActive) return;
    const scoped = def.scope === true && ads > 0.85;
    const fwd = this.cameraForward();
    const muzzle = this.viewModel.muzzleWorldPosition(this._muzzleAt);
    if (!scoped) {
      // 連射で煙が濃くなる。毎発は出さず、視界を塞がない
      const heat = this.viewModel.barrelHeat;
      const heavy = def.class === 'shotgun' || def.class === 'sniper' || def.class === 'launcher' || def.class === 'marksman';
      this.smokeDue += heavy ? 3 : 0.45 + heat * 0.5;
      const size = heavy ? 1.9 : 1;
      while (this.smokeDue >= 1) {
        this.smokeDue -= 1;
        this.effects.combat.muzzleSmoke(muzzle, fwd, (heavy ? 1 : 0.35 + heat * 0.65) * (1 - 0.6 * ads), size);
      }
      if (this.viewModel.panWorldPosition(this._panAt)) {
        // 黒色火薬: 銃口の先に濃い煙が残り、火皿からも上がる
        for (let i = 0; i < 4; i += 1) this.effects.combat.muzzleSmoke(muzzle, fwd, 1, 2.4);
        for (let i = 0; i < 2; i += 1) this.effects.combat.muzzleSmoke(this._panAt, WORLD_UP, 0.9, 0.8);
      }
    }
    this.sinceShotS = 0;
    const kind = shellKind(def);
    // ボルトとポンプは、次の弾を込める時に出る
    if (kind) this.shellQueue.push({ kind, inS: def.scope === true && def.rpm < 100 ? 0.42 : def.class === 'shotgun' && def.mode === 'semi' && def.rpm < 120 ? 0.3 : 0 });
  }

  /** 遅れて出る薬莢と、撃ち終えた銃口から立ち上る煙 */
  private updateShells(dt: number): void {
    this.sinceShotS += dt;
    for (let i = this.shellQueue.length - 1; i >= 0; i -= 1) {
      const item = this.shellQueue[i]!;
      item.inS -= dt;
      if (item.inS > 0) continue;
      this.shellQueue.splice(i, 1);
      this.throwShell(item.kind);
    }
    const heat = this.viewModel.barrelHeat;
    if (heat > 0.25 && this.sinceShotS > 0.12 && this.sinceShotS < 1.6 && this.player.alive && !this.killcamCamActive && this.activeWeapon.adsProgress < 0.6) {
      this.smokeDue += dt * 16 * heat;
      while (this.smokeDue >= 1) {
        this.smokeDue -= 1;
        this.effects.combat.muzzleSmoke(this.viewModel.muzzleWorldPosition(this._muzzleAt), WORLD_UP, 0.12 + heat * 0.2, 0.6);
      }
    }
  }

  private throwShell(kind: ShellKind): void {
    if (this.killcamCamActive || !this.player.alive) return;
    const fwd = this.cameraForward();
    const right = this._shellRight.set(-fwd.z, 0, fwd.x).normalize();
    const at = this.viewModel.ejectWorldPosition(this._shellAt);
    // 覗いている時に、画面の真ん中を横切らせない
    at.addScaledVector(right, 0.03);
    const vel = this._shellVel.copy(right).multiplyScalar(2.5 + this.effects.combat.rnd() * 1.3);
    vel.y += 1.3 + this.effects.combat.rnd() * 0.9;
    vel.addScaledVector(fwd, -0.25 - this.effects.combat.rnd() * 0.5);
    this.player.addVelocityTo(vel);
    let floor = this.player.position.y - PLAYER_FEET_OFFSET;
    if (!this.player.grounded) floor = this.groundBelow(at, 30)?.point.y ?? floor;
    this.effects.combat.ejectShell(at, vel, floor, kind);
  }

  /** 真下の床。無ければ null */
  private groundBelow(point: THREE.Vector3, reach: number): { point: THREE.Vector3; normal: THREE.Vector3 } | null {
    const from = point.clone().setY(point.y + 0.15);
    const hit = this.castRayWithNormal(from, new THREE.Vector3(0, -1, 0), reach, this.player.body, (c) => this.tags.get(c.handle)?.kind === 'world');
    if (!hit?.normal) return null;
    return {
      point: new THREE.Vector3(from.x, from.y - hitToi(hit), from.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
    };
  }

  /** 爆発の見た目。近いほど画面が揺れる */
  private blastFx(point: THREE.Vector3, radius: number): void {
    const ground = this.groundBelow(point, Math.max(1.2, radius * 0.7));
    this.effects.explosion(point, radius, ground?.point ?? null, ground?.normal);
    const away = this.camera.position.distanceTo(point);
    const near = 1 - away / (radius * 6);
    if (near > 0) this.addShake(Math.min(0.8, near * (0.4 + radius * 0.08)));
    // すぐ近くでは耳がやられる。重ねて呼んでも、音の側が二重に鳴らさない
    const deaf = 1 - away / (radius * 1.4);
    if (deaf > 0 && this.player.alive) this.sounds.tinnitus(deaf);
  }

  /** 当たった物の種類。箱ごとに分かっていればそれを、無ければ場所の床と壁の材質を使う */
  private surfaceAt(handle: number, normalY: number): FxSurface {
    const tag = this.tags.get(handle);
    if (tag?.kind === 'world') {
      // 見えている物が分かる時は、箱の色より先にそれで決める
      const look = tag.box && this.worldProps?.lookOf(tag.box);
      const made = (look && MADE_OF.get(look)) ?? tag.surface;
      if (made) return made;
    }
    return normalY > 0.65 ? this.stageSurfaceFloor : this.stageSurfaceWall;
  }

  // 歩きに合わせた頭の揺れ。足音と同じ位相で動かす
  private updateHeadBob(dt: number): void {
    const p = this.player;
    const scale = this.settings.reduceMotion ? 0 : Math.min(1, this.settings.screenShake);
    const want = p.alive && p.grounded && !p.sliding ? p.moveFactor * (1 - 0.85 * this.activeWeapon.adsProgress) * scale : 0;
    this.headAmp += (want - this.headAmp) * (1 - Math.exp(-dt * 9));
    this.headPhase += (p.stridePhase - this.headPhase) * (1 - Math.exp(-dt * 30));
    const wide = p.sprinting ? 1.5 : 1;
    this.headY = -Math.cos(this.headPhase * 2) * 0.011 * this.headAmp * wide;
    this.headRoll = Math.sin(this.headPhase) * 0.0035 * this.headAmp * wide;
  }

  // カメラシェイクのトラウマを加算する(0..1で頭打ち)
  private addShake(amount: number): void {
    this.shakeTrauma = Math.min(1, this.shakeTrauma + amount);
  }

  // 倒した瞬間の、体の側の演出
  private botDeathFx(bot: Bot): void {
    const point = bot.position.clone();
    if (bot.kind === 'tank' || bot.kind === 'drone' || bot.kind === 'turret') {
      point.y += 0.4;
      this.effects.deathBurst(point, bot.team === PLAYER_TEAM ? this.colors.ally : this.colors.enemy);
      this.effects.explosion(point, bot.kind === 'tank' ? 4.5 : 1.6);
      return;
    }
    const kit = this.activeKit();
    if (kit !== 'none' && bot.team !== PLAYER_TEAM) {
      this.emperorFx.kill(kit, point.clone().setY(point.y + 0.4));
    }
    const ground = this.groundBelow(point, 3);
    if (ground) this.effects.combat.bodyFall(ground.point, BODY_LANDS_S);
    const fell = this.panAndDistance(bot.position);
    this.sounds.bodyFall(fell.pan, fell.distance, bot.kind);
  }

  private addUltCharge(amount: number): void {
    this.ultCharge = Math.min(1, this.ultCharge + amount);
  }

  // アルティメットの充填・発動・オーバードライブ持続。player.update前に呼ぶ
  private updateUltimate(dt: number): void {
    // ガンゲーム: ウルト無効(純粋な銃勝負)
    if (this.config.mode === 'gungame') return;
    // V31修正: RC-XD操縦中は本体からのウルト発動を封じる(視点と発生位置が乖離するため)
    if (this.rcxdActive) return;
    // 死亡中はオーバードライブを終了し、バフを残さない(ゲージ自体は維持)。
    // 落下死などnotePlayerDeathを通らない経路も含めて確実に解除する。
    // 黒帝モードは死亡で解除しない(解除条件は300秒経過 or 試合終了のみ。
    // タイマー減算は updateDarkEmperor が死亡ゲート外で継続する)
    if (!this.player.alive) {
      this.ultActive = 0;
      this.player.speedMul = this.zombie.zombiePerkMoveMul;
      this.player.damageResist = 0;
      return;
    }

    this.ultCharge = Math.min(1, this.ultCharge + dt * ULT_PASSIVE_PER_S);
    // 訓練場: ウルトは常に即満タン(練習用)
    if (this.config.mode === 'training') this.ultCharge = 1;

    // M(ult4)はゲージ状態に関係なく毎フレーム1回だけ読む(wasPressed は消費型のため
    // 二重読みは不可)。即時動作はゲージ満タン時のみだが、triple-M の連打カウントは
    // 2押し目以降ゲージ 0 でも継続する必要がある(1押し目の発動で全消費されるため)。
    // killcam/alive/fists ガードは従来の ult4 経路と同一(alive は本メソッド冒頭で return 済み)。
    const mPressed = this.isNinja && this.input.wasPressed('ult4') && !this.killcamCamActive;
    const nPressed = this.isNinja && this.input.wasPressed('ult3') && !this.killcamCamActive;
    const isExoticEquipped = !this.isNinja && this.activeWeapon.def.class === 'exotic';
    const exoticMPressed = isExoticEquipped && this.input.wasPressed('ult4') && !this.killcamCamActive;
    let nUltFired = false;
    let mUltFired = false;

    if (this.ultCharge >= 1 && this.ultActive <= 0 && !this.cooking) {
      if (this.input.wasPressed('ultimate')) {
        this.activateUltimate();
      } else if (this.isNinja && this.input.wasPressed('ult2')) {
        // B: 風神・極大手裏剣(fists装備時のみ。ゲージ全消費)
        this.activateWindShuriken();
      } else if (nPressed) {
        nUltFired = true;
        if (this.raiteiMode) {
          // N: 雷帝中→月花雷轟(マップ全域嵐)
          this.activateGeppaRaigou();
        } else {
          // N: 雷帝・神獣降臨(初回 → raiteiMode 永続化)
          this.activateLightningBeast();
        }
      } else if (mPressed) {
        // M: 通常動作を即時発動(入力遅延ゼロ)。黒雷帝化は registerMPress が追加発動する
        mUltFired = true;
        if (this.kokuraiteiMode) {
          // M: 黒雷帝中→極雷絶滅
          this.activateGokuraiZetsumetsu();
        } else if (this.darkEmperorTimer > 0) {
          // M: 黒帝中→真月
          this.activateShingetsu();
        } else {
          // M: シュヴァルツヴァルト
          this.activateSchwarzwald();
        }
      } else if (exoticMPressed) {
        this.activateExoticUlt(this.activeWeapon.def.id);
      }
    }
    // triple-M 黒雷帝化: 1.5s 内の3押し(1押し目がウルト発動済み=armed)で追加発動
    if (mPressed) this.registerMPress(mUltFired);
    // triple-N 黒雷帝化(黒帝中限定): 黒帝になるとMは真月に取られるため、Nの3連打でも到達できる救済経路
    if (nPressed && this.darkEmperorTimer > 0 && !this.kokuraiteiMode) this.registerNPress(nUltFired);

    // ③ 黒雷帝バフ: 移動+15% / 被ダメ-30%。ult上書きと非衝突(乗算スタック)
    const kokuraiSpeedMul = this.kokuraiteiMode ? KOKURAITEI_SPEED_MUL : 1;
    const kokuraiResist = this.kokuraiteiMode ? KOKURAITEI_DAMAGE_RESIST : 0;
    const shuraKourinSpeedMul = this.shuraKourinTimer > 0 ? 1.3 : 1; // 阿修羅降臨: 移動+30%
    if (this.ultActive > 0) {
      this.ultActive = Math.max(0, this.ultActive - dt);
      this.player.speedMul = OVERDRIVE_SPEED_MUL * this.zombie.zombiePerkMoveMul * kokuraiSpeedMul * shuraKourinSpeedMul;
      this.player.damageResist = Math.max(OVERDRIVE_RESIST, kokuraiResist);
    } else {
      this.player.speedMul = this.zombie.zombiePerkMoveMul * kokuraiSpeedMul * shuraKourinSpeedMul;
      this.player.damageResist = kokuraiResist;
    }

    // 準備完了音は永続フラグで立ち上がりを検出する。戦闘(キル/制圧/被弾)で
    // 充填されるのはupdateUltimateより後なので、ローカル変数では取りこぼす。
    // 発動でフラグを倒し、オーバードライブ中・死亡中は鳴らさない
    if (!this.ultReadyNotified && this.ultCharge >= 1 && this.ultActive <= 0) {
      this.sounds.ultReady();
      this.ultReadyNotified = true;
    }
  }

  // ── クナイ(ニンジャ・ダガー)の技 ──────────────────────────────
  // 薙ぎ払いコンボ: 45→63→90(3段目は重い)。スライド中は一撃90のスライドキック。
  // 拳より広いリーチ(DAGGER_MELEE_RANGE)+前方扇状で、コーン内の敵を複数まとめて斬る。
  private doPunch(): void {
    if (!this.player.alive) return;
    // コンボ進行(0.8s窓=rpm480の連撃に合わせて延長)。スライドキックは常に最終段扱い
    this.punchStep = this.player.sliding ? 3 : this.punchWindowS > 0 ? Math.min(this.punchStep + 1, 3) : 1;
    this.punchWindowS = 0.8;
    const darkMul = this.darkEmperorTimer > 0 ? DARK_EMPEROR_MUL_MELEE : 1;
    const dmg = (this.punchStep >= 3 ? 90 : this.punchStep === 2 ? 63 : 45) * darkMul;

    // 3連モーション巡回(右薙ぎ→左薙ぎ→突き)。スライドキックは突き固定
    const motion = this.player.sliding ? 2 : this.punchMotion;
    if (!this.player.sliding) this.punchMotion = (this.punchMotion + 1) % 3;
    // R45a: 黒帝/黒雷帝中は暗黒斬撃音
    if (this.darkEmperorTimer > 0) {
      this.sounds.kunaiSlashDark(motion);
    } else {
      this.sounds.kunaiSlash(motion);
    }
    this.viewModel.fire(false, false, motion); // 斬りの振り抜きアニメ(モーション別・マズルフラッシュなし)
    this.addShake(this.punchStep >= 3 ? 0.08 : 0.03);
    // 静かな攻撃: 銃声アラートは出さず、至近の敵だけが気づく
    this.alertBots(5);

    // 前方の広いコーン内の敵を「複数まとめて」斬る(薙ぎ払い)。リーチは機体の大きさで補正
    // (戦車は車体が巨大なので中心距離では密着しても届かないため)。
    // 黒帝モード中: 黒刀への変形に合わせてリーチを 7.0m へ拡大、コーンも 0.22 へ広げる。
    const isDark = this.darkEmperorTimer > 0;
    const baseReach = isDark ? 7.0 : DAGGER_MELEE_RANGE;
    const meleeCone = isDark ? 0.22 : DAGGER_MELEE_CONE;
    const eye = this.player.eyePosition;
    const fwd = this.cameraForward();
    const swingKit = this.activeKit();
    // 大太刀は左に寝かせて構えるので、左右の順が小刀と逆になる
    const arc = isDark && motion < 2 ? 1 - motion : motion;
    if (swingKit !== 'none') this.emperorFx.slash(swingKit, eye, fwd, arc, baseReach);
    let hitAny = false;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const reach = baseReach + (bot.kind === 'tank' ? 2.2 : bot.kind === 'turret' ? 0.5 : 0);
      const to = bot.position.sub(eye);
      const dist = to.length();
      if (dist > reach) continue;
      to.normalize();
      if (fwd.dot(to) < meleeCone) continue;
      // 遮蔽判定: 薄い壁・コンテナ越しに斬れないようにする(handleMeleeと同じ流儀)
      const hit = this.castRay(eye, to, dist - 0.1, this.player.body);
      if (hit) {
        const tag = this.tags.get(hit.collider.handle);
        if (!(tag?.kind === 'bot' && tag.bot === bot)) continue;
      }
      const point = bot.position;
      point.y += 0.3;
      // R53-W3 M3: 雷転斬 — ブリンク後0.6s内の近接ヒットは×1.5+専用スパークFX
      // (帝王状態限定。ウィンドウは最初のヒットで消費=1回だけの読み合い)
      let hitDmg = dmg;
      if (this.elapsed < this.blinkComboUntil && this.activeKit() !== 'none') {
        this.blinkComboUntil = -Infinity;
        hitDmg = Math.round(dmg * 1.5);
        this.emperorFx.raiten(point);
        this.announcements.push('雷転斬');
      }
      // weaponName '近接' で既存の近接メダル/チャレンジ経路に乗る
      this.applyBotDamage(bot, hitDmg, point, false, '近接');
      hitAny = true;
    }
    if (hitAny) {
      this.viewModel.swingHit();
      this.sounds.punchHit(this.punchStep); // A4-F07: コンボステップ連動の打撃音
      this.haptic(70, 0.4, 0.5);
    }

    // ── kit 排他: kokuraitei > dark(timer>0) > raitei ──
    const kit = this.activeKit();
    if (kit === 'dark' || kit === 'kokuraitei') {
      // 黒帝/黒雷帝: 視線方向へ黒い斬撃波を発射
      // tilt=0=水平(右薙ぎ/左薙ぎ)、tilt=π/2=垂直(突き)
      const slashTilt = motion === 2 ? Math.PI / 2 : 0;
      this.spawnDarkSlashWave(slashTilt);
    }
    // 雷帝/黒雷帝: 各スウィングに AoE 雷撃を追加(dark のみでは出さない)
    if ((kit === 'raitei' || kit === 'kokuraitei') && this.player.alive) {
      this.spawnLightningAoE(LIGHTNING_AOE_RADIUS);
    }
  }

  // ── ブリンク斬撃(ADS+左クリック) ──────────────────────────────
  // 前方(水平)へ短距離テレポートし、経路上の敵を切り裂く。壁は castRay で手前停止、
  // テレポートは水平と、歩いて上がれる段差の分だけ=床/天井抜け・OOBを構造的に回避する。クールダウン付き。
  private doBlinkStrike(): void {
    if (!this.player.alive) return;
    this.blinkCooldownS = BLINK_COOLDOWN;
    this.punchStep = 0; // ブリンク後は薙ぎ払いコンボをリセット
    this.punchWindowS = 0;
    const isDarkMode = this.darkEmperorTimer > 0;
    const blinkRange = isDarkMode ? DARK_BLINK_RANGE : BLINK_RANGE;
    const blinkDmg = BLINK_DAMAGE * (isDarkMode ? DARK_EMPEROR_MUL_BLINK : 1);
    const blinkColor = isDarkMode ? DARK_EMPEROR_COLOR : this.activeWeapon.def.tracerColor;

    // 進行方向は視線の水平成分。真上/真下を向いていても水平の一貫した方向を確保する
    const dir = this.cameraForward().setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
    dir.normalize();

    const start = this.player.position; // body中心(fresh vector)
    // 壁の手前で停止(壁抜け防止)。V18修正: 敵が壁の手前に立つと最近接ヒットが敵になり壁を
    // 見逃して7m貫通・場外テレポートしていた。filterPredicateでワールドgeometryのみを対象に
    // レイキャストし、敵の背後にある壁でも確実に手前停止させる。
    // boundary(ghost壁)もブリンク停止に含める(境界エスケープ防止は絶対維持)。
    const hit = this.castRay(
      start,
      dir,
      blinkRange + CAPSULE_RADIUS,
      this.player.body,
      (c) => { const k = this.tags.get(c.handle)?.kind; return k === 'world' || k === 'boundary'; },
    );
    let dist = blinkRange;
    if (hit) dist = Math.max(0, hitToi(hit) - CAPSULE_RADIUS - 0.05);
    // 上のレイより低い箱の中へは移らず、低い段差なら上に乗る
    const end = blinkEnd(this.physics, start, dir, dist, (c) => this.solidGeometry(c));
    dist = Math.hypot(end.x - start.x, end.z - start.z);

    // 帝王中は斬撃の残り香と裂け目、通常は三日月と残像
    const eyeY = this.player.eyePosition.y;
    const blinkKit = this.activeKit();
    const departFeet = new THREE.Vector3(start.x, start.y - PLAYER_FEET_OFFSET + 0.05, start.z);
    const arriveFeet = new THREE.Vector3(end.x, end.y - PLAYER_FEET_OFFSET + 0.05, end.z);
    if (blinkKit !== 'none') {
      this.emperorFx.blink(blinkKit, departFeet, arriveFeet);
      this.emperorOverlay?.speed(blinkKit);
    } else {
      const blinkMid = new THREE.Vector3((start.x + end.x) / 2, eyeY, (start.z + end.z) / 2);
      this.effects.crescentSlash(blinkMid, dir, blinkColor);
      this.effects.blinkGhosts(
        new THREE.Vector3(start.x, eyeY - 0.1, start.z),
        new THREE.Vector3(end.x, eyeY - 0.1, end.z),
        blinkColor,
      );
      this.effects.impactRing(arriveFeet, blinkColor);
    }
    // R45a: 黒帝中はブリンク斬撃音も暗黒バリアント
    if (this.darkEmperorTimer > 0) {
      this.sounds.kunaiSlashDark(2);
    } else {
      this.sounds.kunaiSlash(2); // 突き音=ブリンクの刺突
    }
    this.sounds.punchHit(3); // A4-F07: ブリンクは常に最終段の重打音
    this.tracker.onBlink(); // R45a
    this.lastBlinkElapsed = this.elapsed; // R45a
    if (this.kokuraiteiMode) this.sounds.kokuraiBlinkTeleport();
    else if (this.raiteiMode) this.sounds.raiteiBlinkTeleport();
    this.addShake(0.12);
    this.haptic(90, 0.5, 0.6);
    this.alertBots(6);
    this.viewModel.fire(false, false, 2);
    // R53-W3 M3: ブリンク連携(帝王状態限定) — 雷転斬ウィンドウ0.6s+3s内3連で自動放電ノヴァ
    if (this.activeKit() !== 'none') {
      this.blinkComboUntil = this.elapsed + 0.6;
      this.blinkChain.push(this.elapsed);
      while (this.blinkChain.length > 0 && this.blinkChain[0]! < this.elapsed - 3) this.blinkChain.shift();
      if (this.blinkChain.length >= 3) {
        this.blinkChain.length = 0;
        const novaPos = new THREE.Vector3(end.x, end.y, end.z);
        this.emperorFx.nova(arriveFeet);
        this.emperorOverlay?.cut();
        this.sounds.lightningStrikeAoE(true);
        this.addShake(this.settings.reduceMotion ? 0.25 : 0.6);
        this.announcements.push('雷連環・放電');
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          if (bot.position.distanceTo(novaPos) > 8) continue;
          const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
          this.applyBotDamage(bot, 150, point, false, '雷連環・放電', false);
        }
      }
    }

    // 経路(始点→終点の線分)から BLINK_RADIUS 以内の敵を切り裂く
    const segLen = Math.max(1e-4, dist);
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const bp = bot.position;
      const t = THREE.MathUtils.clamp(bp.clone().sub(start).dot(dir), 0, segLen);
      const cx = start.x + dir.x * t;
      const cz = start.z + dir.z * t;
      const dx = bp.x - cx;
      const dz = bp.z - cz;
      if (dx * dx + dz * dz > BLINK_RADIUS * BLINK_RADIUS) continue;
      if (Math.abs(bp.y - start.y) > 2.0) continue; // 高さ方向は緩く許容
      const point = new THREE.Vector3(bp.x, bp.y + 0.3, bp.z);
      this.applyBotDamage(bot, blinkDmg, point, false, 'ブリンク斬撃');
    }

    // テレポート。setNext… で移すと7mを1コマで走った扱いになり、触れた相手が同じ勢いで押し飛ばされる
    this.player.body.setTranslation(end, true);
  }

  // ダイブスラム: 空中でしゃがみ→終端速度で急降下し、着地の衝撃波で周囲にダメージ
  private doDiveSlam(): void {
    const center = this.player.position;
    const fallH = Math.max(0, this.slamStartY - center.y);
    // その場ホップの即死化を防ぐ: 低空(1.5m未満)は威力35%に減衰。高く飛ぶほど痛い
    const heightMul = fallH < 1.5 ? 0.35 : 1;
    const dmg = Math.min(300, (110 + fallH * 25) * heightMul);
    const radius = 9; // ドロップ(ダイブスラム)の衝撃波範囲を拡大(旧6→9)
    const ground = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);
    const isDarkMode = this.darkEmperorTimer > 0;
    const slamMul = isDarkMode ? DARK_EMPEROR_MUL_SLAM : 1;
    const slamKit = this.activeKit();
    if (slamKit !== 'none') {
      this.emperorFx.slam(slamKit, ground, radius);
    } else {
      this.effects.explosion(ground, radius * 0.55);
      // 神化演出: 地を走るリング+放射クラック+小型土煙+飛散火花(判定は不変)
      this.effects.shockwaveRing(ground, radius, this.colors.ally);
      this.effects.smokeCloud(ground, radius * 0.4, 0.6);
      this.effects.slamSparks(ground, this.activeWeapon.def.tracerColor);
    }
    this.sounds.groundPound();
    this.addShake(0.65);
    this.haptic(220, 0.8, 1.0);
    // 轟音: 銃声同等に周囲へ響く(無音のAoEにしない)
    this.alertBots(18);
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const dist = bot.position.distanceTo(center);
      if (dist > radius) continue;
      // グレネード/アルトと同じ遮蔽規約: 壁越しには効かない
      if (!this.explosionReaches(center, bot.position)) continue;
      const scaled = dmg * (1 - (dist / radius) * 0.5); // 中心ほど痛い
      const scaledFinal = scaled * slamMul;
      // アルティメット同様、スラムキルでのアルト自己充填はしない
      this.applyBotDamage(bot, scaledFinal, bot.position, false, 'ダイブスラム', false);
    }
  }

  // グラビティスラムで周囲の敵を吹き飛ばし、オーバードライブを起動する
  private activateUltimate(): void {
    // クナイ(ニンジャ): オーバードライブではなく、接地でも即発動する大衝撃波(ジャンプ不要)
    if (this.isNinja) {
      this.activateNinjaShockwave();
      return;
    }
    this.ultCharge = 0;
    this.ultActive = OVERDRIVE_DURATION;
    this.ultReadyNotified = false;
    this.tracker.onUltActivate('f'); // R45a
    const center = this.player.position;
    // 演出はカメラの内側で生成すると裏面カリングで消えるため、足元の地面で炸裂
    // させて衝撃波・土煙が周囲に広がって見えるようにする。画面側の閃光はHUDが
    // ultActiveの立ち上がりから出す(reduceMotion尊重)。判定は胴中心のまま
    const ground = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);
    this.effects.explosion(ground, SLAM_RADIUS * 0.6);
    this.effects.deathBurst(ground, this.colors.ally);
    this.effects.overdriveActivateAura(ground);
    const { pan, distance } = this.panAndDistance(center);
    this.sounds.explosion(pan, distance);
    this.sounds.ultActivate();
    this.addShake(0.6);
    this.announcements.push('オーバードライブ発動');
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (bot.position.distanceTo(center) < SLAM_RADIUS && this.explosionReaches(center, bot.position)) {
        // スラムのキルでアルトを再充填しない(自己還元の連鎖を防ぐ)
        this.applyBotDamage(bot, SLAM_DAMAGE, bot.position, false, 'グラビティスラム', false);
      }
    }
  }

  // 素手ウルト: オーバードライブを起動せず、接地状態からでも即座に周囲へ大衝撃波を放つ。
  // ダイブスラムより広い半径・高ダメージ。ジャンプは不要(その場で発動)。
  private activateNinjaShockwave(): void {
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.tracker.onUltActivate('f'); // R45a
    const center = this.player.position;
    const darkBoost = this.darkEmperorTimer > 0 ? DARK_EMPEROR_MUL_ULTS : 1;
    // 演出はカメラ内側だと裏面カリングで消えるため、足元の地面で炸裂させて衝撃波を広げる
    const ground = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);
    this.emperorFx.shockwave(ground, NINJA_ULT_RADIUS, new THREE.Color(this.colors.ally), this.darkEmperorTimer > 0, this.cameraForward().setY(0).normalize());
    this.emperorOverlay?.title('zanjin');
    const { pan, distance } = this.panAndDistance(center);
    this.sounds.explosion(pan, distance);
    this.sounds.groundPound();
    this.sounds.ultActivate();
    this.addShake(0.75);
    this.haptic(240, 0.85, 1.0);
    this.announcements.push('残刃・大破斬');
    // 轟音は銃声同等に響かせる(無音のAoEにしない)
    this.alertBots(26);
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const dist = bot.position.distanceTo(center);
      if (dist > NINJA_ULT_RADIUS) continue;
      // グレネード/スラムと同じ遮蔽規約: 壁越しには効かない
      if (!this.explosionReaches(center, bot.position)) continue;
      const scaled = NINJA_ULT_DAMAGE * darkBoost * (1 - (dist / NINJA_ULT_RADIUS) * 0.4); // 中心ほど痛い
      // ウルト同様、衝撃波キルでのアルト自己充填はしない(自己還元の連鎖を防ぐ)
      this.applyBotDamage(bot, scaled, bot.position, false, 'グラビティスラム', false);
    }
  }

  // ── 風神・極大手裏剣(B ウルト) ──────────────────────────────
  // 特大の4枚刃風手裏剣を正面へ発射。直進45m・経路半径3m内の敵へ400ダメージ(貫通・
  // 1体1ヒット)。トレイルは風の光跡、終端で爆発演出。全メッシュはper-call生成→
  // 到達/破棄時に確実にdisposeする(HKエンティティと同じ流儀)。
  private activateWindShuriken(): void {
    if (this.windShuriken) return; // 飛行中の二重発動は不可(ゲージも消費しない)
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.tracker.onUltActivate('b'); // R45a

    // 発射方向は視線の水平成分(ブリンクと同じ流儀)
    const dir = this.cameraForward().setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
    dir.normalize();

    const startPos = this.player.position; // fresh vector(body中心)
    startPos.y += 0.2;
    const ids = this.emperorFx.shuriken(
      startPos,
      dir,
      WIND_SHURIKEN_SPEED,
      WIND_SHURIKEN_RANGE,
      new THREE.Color(this.activeWeapon.def.tracerColor),
      this.darkEmperorTimer > 0,
    );
    this.viewModel.hurl();
    this.emperorOverlay?.title('fujin');
    this.windShuriken = {
      ids,
      pos: startPos.clone(),
      dir: dir.clone(),
      traveled: 0,
      hitSet: new Set<number>(),
    };

    this.sounds.kunaiWindShuriken();
    this.addShake(this.settings.reduceMotion ? 0.1 : 0.3);
    this.haptic(160, 0.6, 0.8);
    this.announcements.push('風神・極大手裏剣');
    this.alertBots(30);
  }

  // 風神手裏剣の毎フレーム更新(移動・経路ヒット・終端処理)。刃と風は出した時点でGPUが動かす
  private updateWindShuriken(dt: number): void {
    const s = this.windShuriken;
    if (!s) return;

    const SHURIKEN_RADIUS = 3.0;
    const SHURIKEN_DAMAGE = 400 * (this.darkEmperorTimer > 0 ? DARK_EMPEROR_MUL_ULTS : 1);

    const move = WIND_SHURIKEN_SPEED * dt;
    s.pos.addScaledVector(s.dir, move);
    s.traveled += move;

    // 経路ヒット(貫通・1体1回)。水平3m筒+高さ±2.5mの寛容判定
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (s.hitSet.has(bot.uid)) continue;
      const bp = bot.position;
      const dx = bp.x - s.pos.x;
      const dz = bp.z - s.pos.z;
      if (dx * dx + dz * dz > SHURIKEN_RADIUS * SHURIKEN_RADIUS) continue;
      if (Math.abs(bp.y - s.pos.y) > 2.5) continue;
      s.hitSet.add(bot.uid);
      const point = new THREE.Vector3(bp.x, bp.y + 0.3, bp.z);
      // ウルト系はキルでのゲージ自己充填をしない(既存流儀)
      this.applyBotDamage(bot, SHURIKEN_DAMAGE, point, false, '風神手裏剣', false);
      this.effects.hitPuff(point);
    }

    // 射程到達で終端の風の爆ぜ
    if (s.traveled >= WIND_SHURIKEN_RANGE) {
      this.emperorFx.endShuriken(s.ids, s.pos, new THREE.Color(this.activeWeapon.def.tracerColor));
      this.windShuriken = null;
    }
  }

  // ── 雷帝・神獣降臨(N ウルト) ──────────────────────────────
  // 3秒の天変地異: 画面フラッシュ→周囲14mへジグザグ落雷連打(0.1s周期)→雷の麒麟が
  // 前方へ疾走→0.5s周期の波状ダメージ(6波×80≈480)。全メッシュは3秒で確実にdispose。
  private activateLightningBeast(): void {
    if (this.lightningBeastTimer > 0) return; // 発動中の重ね掛け不可
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.lightningBeastTimer = 3.0;
    this.lightningBeastDamageTimer = 0;

    const center = this.player.position;
    this.emperorFx.activateRaitei(new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z), this.player.yaw);
    this.emperorOverlay?.title('raitei');
    this.addShake(this.settings.reduceMotion ? 0.3 : 1.0);
    this.sounds.kunaiLightningBeast();
    this.haptic(300, 0.9, 1.0);
    this.announcements.push('雷帝・神獣降臨');
    this.alertBots(40);
    // 雷帝モード永続化
    this.raiteiMode = true;
    this.viewModel.setKunaiLightningMode(true);
    this.sounds.setLightningHum(true);
    this.sounds.setRaiteiAura(true); // R45a
    this.tracker.onUltActivate('n'); // R45a
    // R53-W3 M3: 帝王モーメント+BGM転調(黒雷帝が優先=既に降臨済みなら上書きしない)
    if (!this.kokuraiteiMode) {
      this.moments.push({ kind: 'emperor', title: '雷帝', tone: 'ice' });
      this.sounds.setEmperorBgm(this.darkEmperorTimer > 0 ? 'dark' : 'raitei');
    }
  }

  // ── 黒技・シュヴァルツヴァルト(M ウルト: fists装備時のみ) ──
  // ゲージ全消費。アリーナ全域の敵に遮蔽無視の超絶ダメージ + 300秒の黒帝モード起動。
  // killcam中は発動不可(既存ウルト規約に従う)。
  private activateSchwarzwald(): void {
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.darkEmperorTimer = DARK_EMPEROR_DURATION;

    const center = this.player.position;
    const ground = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);

    // 発動演出: 時間が沈み、吸い込みから黒炎と墨が地を走る
    this.emperorFx.activateDark(ground, this.cameraForward().setY(0).normalize());
    this.emperorOverlay?.title('kokutei');
    this.sounds.schwarzwald();
    this.sounds.setDarkEmperorAura(true); // R45a
    this.addShake(this.settings.reduceMotion ? 0.35 : 1.1);
    this.haptic(400, 1.0, 1.0);
    this.announcements.push('黒帝・シュヴァルツヴァルト');
    this.alertBots(60); // 全域に銃声情報を伝播

    // アリーナ全域の敵を全消費(遮蔽無視=究極技の特権)
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, SCHWARZWALD_DAMAGE, point, false, '黒技・シュヴァルツヴァルト', false);
    }

    // 黒帝モード起動: viewModel の常時黒オーラを点灯(setKunaiDarkMode 契約)
    this.viewModel.setKunaiDarkMode(true);
    // R53-W3 M3: 帝王モーメント+BGM転調(黒雷帝が優先)
    if (!this.kokuraiteiMode) {
      this.moments.push({ kind: 'emperor', title: '黒帝', tone: 'violet' });
      this.sounds.setEmperorBgm('dark');
    }
  }

  // M ウルト3連押し(1.5s内)の検出: 通常動作(シュヴァルツヴァルト/真月/極雷絶滅)の
  // 即時発動とは独立に押下時刻を数え、3押し目で黒雷帝モードを「追加」発動する。
  // armed 条件: 窓内の1押し目が実際にウルトを発動していた(=ゲージ満タンだった)こと。
  // 2押し目以降はゲージ 0 でも数える(1押し目の発動で全消費されるため)。
  // 追加のゲージ消費はなく、既に黒雷帝なら activateKokuraitei 冒頭ガードで何もしない。
  // 黒帝中の N 3連打(1.5s窓)で黒雷帝化。M側と同じ armed 規約(1押し目が実発動していること)
  private nPressTimestamps: number[] = [];
  private nTripleArmed = false;

  private registerNPress(ultFired: boolean): void {
    const now = this.elapsed;
    this.nPressTimestamps = this.nPressTimestamps.filter((t) => now - t <= 1.5);
    if (this.nPressTimestamps.length === 0) this.nTripleArmed = false;
    this.nPressTimestamps.push(now);
    if (this.nPressTimestamps.length === 1) this.nTripleArmed = ultFired;
    if (this.nPressTimestamps.length >= 3) {
      const armed = this.nTripleArmed;
      this.nPressTimestamps = [];
      this.nTripleArmed = false;
      if (armed) this.activateKokuraitei();
    }
  }

  private registerMPress(ultFired: boolean): void {
    const now = this.elapsed;
    // 1.5s より古いスタンプを除去。窓が切れていたら armed 状態もリセット
    this.mPressTimestamps = this.mPressTimestamps.filter((t) => now - t <= 1.5);
    if (this.mPressTimestamps.length === 0) this.mTripleArmed = false;
    this.mPressTimestamps.push(now);
    if (this.mPressTimestamps.length === 1) this.mTripleArmed = ultFired;
    if (this.mPressTimestamps.length >= 3) {
      const armed = this.mTripleArmed;
      this.mPressTimestamps = [];
      this.mTripleArmed = false;
      if (armed) this.activateKokuraitei();
    }
  }

  // 黒雷帝モード永続化(triple-M からの追加発動専用)。
  // ゲージは1押し目の通常ウルトで消費済みのため、ここでは追加消費しない。
  private activateKokuraitei(): void {
    if (this.kokuraiteiMode) return; // 再入は no-op
    this.kokuraiteiMode = true;
    // 黒帝モードも永続化
    this.darkEmperorTimer = Infinity;
    this.viewModel.setKunaiDarkMode(true);
    this.viewModel.setKunaiLightningMode(true, true);
    this.sounds.setLightningHum(true);
    this.sounds.startKokuraiThunder(); // R33: 遠雷アンビエンス開始
    // R33: 発動黒転ビネットスパイク(0.6s)
    this.kokuraiBlackInTimer = 0.6;
    const center = this.player.position;
    const ground = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);
    // ③ 発動演出: 溜め → 静寂 → 黒い太陽と雷柱の解放 → 余韻
    this.emperorFx.activateKokurai(ground, this.player.yaw);
    this.emperorOverlay?.title('kokurai');
    this.sounds.kokuraiWorldBreathe(); // R45a: 黒雷帝固有降臨サウンド
    this.sounds.setDarkEmperorAura(true); // R45a
    this.addShake(this.settings.reduceMotion ? 0.6 : 1.8); // 強化: 0.4/1.2 → 0.6/1.8
    this.haptic(600, 1.0, 1.0); // 強振動
    this.announcements.push('黒雷帝、降臨');
    this.sounds.announceStreak('黒雷帝、降臨', this.settings.announcerVolume);
    this.alertBots(60);
    // R53-W3 M3: 「世界が変わる」降臨 — モーメント/BGM転調/敵の怯え/空の黒転開始
    this.moments.push({ kind: 'emperor', title: '黒雷帝', tone: 'violet' });
    this.sounds.setEmperorBgm('kokuraitei');
    this.applyEmperorFear(this.player.position, 30);
    this.beginKokuraiSkyTurn();
    // 全域敵に黒帝ダメージ
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, SCHWARZWALD_DAMAGE, point, false, '黒技・黒雷帝降臨', false);
    }
  }

  // R53-W3 M3: 帝威の怯え — 中心から radius 内の敵へ applyFear(bot.ts契約:
  // humanoid系=後退+命中率低下1.2〜2.0s / zombie=0.4s硬直)。boss/turretは怯えない威厳を残す
  private applyEmperorFear(center: THREE.Vector3, radius: number): void {
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (bot.tier === 'boss' || bot.kind === 'turret') continue;
      if (bot.position.distanceTo(center) > radius) continue;
      bot.applyFear(bot.kind === 'zombie' ? 0.4 : 1.2 + Math.random() * 0.8);
    }
  }

  // R53-W3 M3: 可視空の黒転(黒雷帝の特権)。envSky/IBLは不可侵(鉄則) — applySkyの
  // uniform化された可視空のみを (0.16,0.5)→(0.06,0.3) へ遷移させ、fogも紫黒へ寄せる。
  // reduceMotionは即時遷移(updateKokuraiSkyTurnがlerpを担う)
  private kokuraiSkyTurn01 = 0; // 0=通常空, 1=黒転完了
  private visibleSkyUniforms: { uSkyScale: { value: number }; uSkyClamp: { value: number } } | null = null;

  // 可視空の減光uniformを直接更新(黒雷帝の黒転専用。envSkyには一切触れない)
  private setVisibleSkyDim(scale: number, clampMax: number): void {
    if (!this.visibleSkyUniforms) return;
    this.visibleSkyUniforms.uSkyScale.value = scale;
    this.visibleSkyUniforms.uSkyClamp.value = clampMax;
  }
  private beginKokuraiSkyTurn(): void {
    if (this.scene.fog instanceof THREE.FogExp2 && !this.skyFogBase) {
      this.skyFogBase = { color: this.scene.fog.color.getHex(), density: this.scene.fog.density };
    }
    if (this.settings.reduceMotion) this.kokuraiSkyTurn01 = 1; // 即時(脈動なしの一方向契約)
  }

  // ★V-D修正: 黒転完了後(t=1)の毎フレーム再適用を settled フラグで停止(他システムは
  // fog/可視空uniformを毎フレーム触らないため、完了後の再適用自体が冗長だった)
  private kokuraiSkySettled = false;

  private updateKokuraiSkyTurn(dt: number): void {
    if (!this.kokuraiteiMode) return;
    if (this.kokuraiSkyTurn01 >= 1) {
      if (!this.kokuraiSkySettled) {
        this.applyKokuraiSkyValues(1);
        this.kokuraiSkySettled = true;
      }
      return;
    }
    this.kokuraiSkyTurn01 = Math.min(1, this.kokuraiSkyTurn01 + dt / 1.2); // 1.2sで完了
    this.applyKokuraiSkyValues(this.kokuraiSkyTurn01);
  }

  private applyKokuraiSkyValues(t: number): void {
    const sky = this.look?.sky;
    if (sky) this.setVisibleSkyDim(sky.baseScale * (1 - 0.62 * t), sky.baseClamp * (1 - 0.6 * t));
    if (this.scene.fog instanceof THREE.FogExp2 && this.skyFogBase) {
      // ★V-D修正: per-frameアロケ排除(黒転lerp中の毎フレーム new THREE.Color ×2 → スクラッチ)
      KOKURAI_FOG_SCRATCH.set(this.skyFogBase.color);
      this.scene.fog.color.copy(KOKURAI_FOG_SCRATCH).lerp(KOKURAI_FOG_TARGET, t);
      this.scene.fog.density = this.skyFogBase.density * (1 + 0.15 * t);
    }
  }

  // 月花雷轟: N ウルト(雷帝中)。演出中の再入は不可(ゲージも消費しない)
  private activateGeppaRaigou(): void {
    if (this.geppaRaigouTimer > 0) return;
    this.tracker.onUltActivate('n'); // R45a
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.geppaRaigouTimer = 4.0;
    this.geppaRaigouDmgTimer = 0;
    const center = this.player.position;
    const stageR = (this.config.stage.size ?? 100) * 0.7;
    this.emperorFx.thunderBloom(new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z), stageR, 4.0);
    this.emperorOverlay?.title('geppa');
    this.sounds.geppaRaigou();
    this.addShake(this.settings.reduceMotion ? 0.5 : 1.5);
    this.haptic(400, 1.0, 1.0);
    this.announcements.push('月花雷轟');
    this.alertBots(80);
    // 全域に波状ダメージ(4sで分散: 即時+2発)
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, 400, point, false, '月花雷轟', false);
    }
  }

  // 極雷絶滅: M ウルト(黒雷帝中)。演出中の再入は不可(ゲージも消費しない)
  private activateGokuraiZetsumetsu(): void {
    if (this.gokuraiZetsumetsuTimer > 0) return;
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.gokuraiZetsumetsuTimer = 4.0;
    this.gokuraiReleasePending = true;
    const center = this.player.position;
    const feet = new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z);
    this.emperorFx.gather(feet, this.player.yaw, GOKURAI_GATHER_S);
    this.emperorOverlay?.title('gokurai');
    this.sounds.gokuraiZetsumetsu();
    this.addShake(this.settings.reduceMotion ? 0.2 : 0.5);
    this.haptic(600, 1.0, 1.0);
    this.announcements.push('極雷絶滅');
    this.alertBots(80);
    // 溜めの間は敵が身をすくめる
    this.applyEmperorFear(center, 200);
  }

  // 静寂の後の解放。全域全敵を即死させる
  private releaseGokurai(): void {
    this.gokuraiReleasePending = false;
    const center = this.player.position;
    const targets = this.bots.filter((b) => b.alive && b.team !== PLAYER_TEAM);
    this.emperorFx.eradicate(
      new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z),
      this.player.yaw,
      targets
        .slice()
        .sort((a, b) => a.position.distanceToSquared(center) - b.position.distanceToSquared(center))
        .map((b) => {
          const p = b.position;
          return new THREE.Vector3(p.x, p.y - PLAYER_FEET_OFFSET, p.z);
        }),
    );
    this.addShake(this.settings.reduceMotion ? 0.6 : 2.0);
    // 巨躯は HP が20万に達するので、固定値ではなく体力の4倍で確実に倒す(表示も桁外れにしない)
    for (const bot of targets) {
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, Math.max(bot.hp, bot.maxHp) * 4, point, false, '極雷絶滅', false);
    }
  }

  // 溜め攻撃の毎フレーム更新(黒帝/雷帝/黒雷帝モード中 fists 専用)
  // R53-W3 M3: 溜め段閾値0.5/1.2/2.2s(chargeStageFor)。段3(黒雷・天壊)は黒雷帝のみ到達可能
  private chargeMaxS(): number {
    return this.activeKit() === 'kokuraitei' ? 2.2 : 1.2;
  }
  private chargeStageFor(timer: number): 0 | 1 | 2 | 3 {
    return emperorChargeStageFor(timer);
  }
  private resetChargeStage(): void {
    if (this.chargeStage !== 0) {
      this.chargeStage = 0;
      this.viewModel.setEmperorChargeStage(0);
    }
  }

  private updateChargeAttack(dt: number): void {
    if (!this.isNinja || !this.player.alive || this.activeWeapon.def.id !== 'fists') {
      if (this.isCharging) {
        this.isCharging = false;
        this.chargeTimer = 0;
        this.resetChargeStage();
      }
      return;
    }
    // 黒帝/雷帝/黒雷帝のいずれかで溜め可能(純雷帝のみでも溜め22m雷が撃てる)
    if (this.darkEmperorTimer <= 0 && !this.raiteiMode && !this.kokuraiteiMode) {
      if (this.isCharging) {
        this.isCharging = false;
        this.chargeTimer = 0;
        this.resetChargeStage();
      }
      return;
    }
    const adsActive = this.activeWeapon.adsProgress > 0.5;
    const fireHeld =
      this.triggerDown() &&
      this.player.alive &&
      !this.player.sprinting &&
      !this.cooking &&
      !this.rcxdActive;

    if (!this.isCharging) {
      // 新規プレス開始
      if (fireHeld && !adsActive) {
        this.isCharging = true;
        this.chargeTimer = 0;
        this.chargeTickTimer = 0;
      }
      return;
    }

    // 溜め中
    if (fireHeld && !adsActive) {
      const maxS = this.chargeMaxS();
      this.chargeTimer = Math.min(maxS, this.chargeTimer + dt);
      // R53-W3 M3: 溜め段の閾値跨ぎ(段ごとに1回だけ viewModel+音を発火)
      const stage = this.chargeStageFor(this.chargeTimer);
      if (stage > this.chargeStage) {
        this.chargeStage = stage;
        this.viewModel.setEmperorChargeStage(stage);
        this.sounds.emperorChargeStage(stage as 1 | 2 | 3);
        const kit = this.activeKit();
        if (kit !== 'none') {
          const p = this.player.position;
          p.y -= PLAYER_FEET_OFFSET;
          this.emperorFx.chargeStage(kit, stage as 1 | 2 | 3, p, this.cameraForward());
        }
      }
      this.chargeTickTimer -= dt;
      if (this.chargeTickTimer <= 0) {
        this.chargeTickTimer = 0.15;
        this.sounds.chargeAttackTick(this.chargeTimer / maxS);
      }
      // 吸い込み(0.1s毎)
      const chargingKit = this.activeKit();
      if (chargingKit !== 'none' && !this.killcamCamActive) {
        this.darkVoidPulseTimer -= dt;
        if (this.darkVoidPulseTimer <= 0) {
          this.darkVoidPulseTimer = 0.1;
          const p = this.player.position;
          p.y -= PLAYER_FEET_OFFSET;
          this.emperorFx.charging(chargingKit, p, Math.min(1, this.chargeTimer / maxS));
        }
      }
    } else {
      // リリース
      const ratio = Math.min(1, this.chargeTimer / 1.2);
      // R53-W3 M3: リリース時点の段(天壊判定)を控えてから状態リセット
      const releasedStage = this.chargeStageFor(this.chargeTimer);
      this.isCharging = false;
      this.chargeTimer = 0;
      this.resetChargeStage();
      if (ratio >= 0.3) {
        const kit = this.activeKit();
        if (kit !== 'none') {
          const p = this.player.position;
          p.y -= PLAYER_FEET_OFFSET;
          this.emperorFx.release(kit, p, ratio, this.cameraForward());
        }
        // 溜め斬撃解放(段3=黒雷・天壊は黒雷帝限定でspawnChargeSlashWave側が強化)
        this.spawnChargeSlashWave(ratio, releasedStage === 3);
        this.sounds.chargeAttackRelease();
      }
      // ratio<0.3(タップ)は何もしない: 押下フレームの fired イベントで doPunch 済みのため、
      // ここで doPunch を呼ぶと1タップで二重パンチになる
    }
  }

  // 溜め斬撃波を生成(ratio=0-1 溜め比率) — kit 排他による分岐。
  // R53-W3 M3: tenkai=true(溜め段3=2.2s保持、黒雷帝限定)は「黒雷・天壊」— 既存の
  // 横薙ぎ+超範囲落雷に加え、ダメージ×1.5+周囲8柱+軽ノックバック(怯えで表現+微displace)
  private spawnChargeSlashWave(ratio: number, tenkai = false): void {
    if (!this.player.alive) return;
    const kit = this.activeKit();

    // ── raitei kit: 斬撃波なし → 超範囲多段落雷(最大charge時) or スケール単発落雷 ──
    if (kit === 'raitei') {
      this.addShake(0.2 + ratio * 0.6);
      this.alertBots(20);
      if (ratio >= 1.0 - 0.01) {
        // 溜め最大: 超範囲落雷(12-16本 / 1.2s)
        this.spawnRaiteiChargeLightning(RAITEI_CHARGE_SCATTER_R, RAITEI_CHARGE_DMG);
      } else {
        // 中途リリース: 拡大単発AoE(半径を ratio でスケール)
        const r = LIGHTNING_AOE_RADIUS + (LIGHTNING_AOE_RADIUS_CHARGED - LIGHTNING_AOE_RADIUS) * ratio;
        this.spawnLightningAoE(r);
      }
      return;
    }

    // ── dark / kokuraitei kit: 横薙ぎ斬撃波 ──
    const dir = this.cameraForward();
    const origin = this.player.eyePosition.clone();
    const lenM = 4.2 * 2 * (1 + ratio * 9); // 最大: 4.2*2*10 = 84m
    // 上限超過時: 最古を排除
    if (this.darkSlashWaves.length >= DARK_SLASH_MAX) {
      const oldest = this.darkSlashWaves.shift()!;
      this.disposeDarkSlashWave(oldest);
    }
    const group = this.effects.darkSlashWave(origin, dir, 0, lenM / 2, this.player.position.y - PLAYER_FEET_OFFSET, kit === 'kokuraitei' ? 'kokuraitei' : 'dark');
    // 黒雷帝は横薙ぎ dmg×4、通常は×3。天壊(段3)はさらに×1.5
    const dmgMul = (kit === 'kokuraitei' ? 4 : 3) * (tenkai && kit === 'kokuraitei' ? 1.5 : 1);
    const slashDmg = DARK_SLASH_DAMAGE * dmgMul * ratio;
    this.darkSlashWaves.push({
      group,
      pos: origin.clone(),
      dir: dir.clone(),
      traveled: 0,
      hitSet: new Set(),
      smokeTimer: 0,
      chargeScale: ratio,
      // 横薙ぎの刃の横幅/2 = 刃に沿った当たり
      hitRadius: lenM / 2,
      dmgOverride: slashDmg,
    });
    this.addShake(0.3 + ratio * 0.7);
    this.alertBots(20);
    // 黒雷帝: 溜め最大時に横薙ぎ+超範囲落雷の両方
    if (kit === 'kokuraitei' && ratio >= 1.0 - 0.01) {
      this.spawnRaiteiChargeLightning(RAITEI_CHARGE_SCATTER_R, KOKURAITEI_CHARGE_DMG);
    }
    // R53-W3 M3: 黒雷・天壊(段3リリース) — 世界を割る画: プレイヤー周囲8本の黒雷柱リング
    // +14m内の敵に軽ノックバック(1.2m displace+怯え)。ダメージ本体は上のsweep×1.5が担う
    if (tenkai && kit === 'kokuraitei') {
      const center = this.player.position;
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2;
        this.emperorFx.column(
          new THREE.Vector3(center.x + Math.cos(a) * 6, center.y - PLAYER_FEET_OFFSET, center.z + Math.sin(a) * 6),
          1.2,
          i * 0.03,
        );
      }
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        if (bot.tier === 'boss' || bot.kind === 'turret') continue;
        const d = bot.position.distanceTo(center);
        if (d > 14 || d < 0.5) continue;
        // 軽ノックバック: 中心から1.2m押し出し(blinkToが内部状態も整合させる)
        const push = bot.position.clone().sub(center).setY(0).normalize().multiplyScalar(1.2);
        const x = bot.position.x + push.x;
        const z = bot.position.z + push.z;
        if (hasStandingRoom(this.physics, x, bot.feetY, z)) bot.blinkTo(x, bot.feetY, z);
        bot.applyFear(bot.kind === 'zombie' ? 0.4 : 1.2);
      }
      this.announcements.push('黒雷・天壊');
      this.emperorOverlay?.title('tenkai');
      this.addShake(this.settings.reduceMotion ? 0.5 : 1.4);
      this.haptic(400, 1.0, 1.0);
    }
  }

  // 月花雷轟: 4秒嵐の継続タイマー管理 + 0.33s 毎に 100dmg の波状ダメージ(~1200 total)
  private updateGeppaRaigou(dt: number): void {
    if (this.geppaRaigouTimer <= 0) return;
    this.geppaRaigouTimer -= dt;
    this.geppaRaigouDmgTimer -= dt;
    if (this.geppaRaigouDmgTimer <= 0) {
      this.geppaRaigouDmgTimer = 0.33;
      const center = this.player.position;
      const stageR = (this.config.stage.size ?? 100) * 0.7;
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        if (bot.position.distanceTo(center) > stageR + 10) continue;
        const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
        this.applyBotDamage(bot, 100, point, false, '月花雷轟', false);
      }
    }
    if (this.geppaRaigouTimer <= 0) {
      this.geppaRaigouTimer = 0;
      this.geppaRaigouDmgTimer = 0;
    }
  }

  // 極雷絶滅: 4秒演出タイマー管理(エフェクトは effects.gokuraiZetsumetsuEffect が自己完結)
  private updateGokuraiZetsumetsu(dt: number): void {
    if (this.gokuraiZetsumetsuTimer <= 0) return;
    this.gokuraiZetsumetsuTimer -= dt;
    if (this.gokuraiReleasePending && this.gokuraiZetsumetsuTimer <= 4.0 - GOKURAI_GATHER_S) this.releaseGokurai();
    if (this.gokuraiZetsumetsuTimer <= 0) this.gokuraiZetsumetsuTimer = 0;
  }

  // ⑤ 雷帝/黒雷帝 AoE 雷撃スポーン(doPunch/溜め解放から呼ぶ)。
  // 落雷中心は自分の足元ではなく「照準先」: カメラ前方へ castRay(最大60m、world+boundary)
  // した命中点。空振り時は eye+fwd*60 の地面投影(下向きレイの着地点、無ければ bot 高さ相当
  // =プレイヤー胴体中心の高さ)を中心にする。
  // L10仕様: 落雷は「上空からの一撃」であるため、中心半径内の敵には遮蔽(壁)越しでも命中する。
  // これは意図された仕様であり、遮蔽判定は追加しない。
  private spawnLightningAoE(radius: number): void {
    if (!this.player.alive) return;
    const eye = this.player.eyePosition;
    const fwd = this.cameraForward();
    const aimHit = this.castRay(
      eye,
      fwd,
      LIGHTNING_AOE_AIM_RANGE,
      this.player.body,
      (c) => { const k = this.tags.get(c.handle)?.kind; return k === 'world' || k === 'boundary'; },
    );
    const center = eye.clone().addScaledVector(fwd, aimHit ? hitToi(aimHit) : LIGHTNING_AOE_AIM_RANGE);
    if (!aimHit) {
      // 空振り: 落下点を地面へ投影。地面が見つからなければプレイヤー胴体中心の高さを採用
      const downHit = this.castRay(
        center,
        new THREE.Vector3(0, -1, 0),
        120,
        this.player.body,
        (c) => this.tags.get(c.handle)?.kind === 'world',
      );
      center.y = downHit ? center.y - hitToi(downHit) : this.player.position.y;
    }
    const dmg = this.kokuraiteiMode ? KOKURAITEI_AOE_DAMAGE : LIGHTNING_AOE_DAMAGE;
    this.emperorFx.strike(center, radius, this.kokuraiteiMode ? 'kokuraitei' : 'raitei');
    this.sounds.lightningStrikeAoE(radius >= 20);
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (bot.position.distanceTo(center) > radius) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, dmg, point, false, '雷帝斬撃', false);
    }
  }

  // 黒帝モードの毎フレーム更新: タイマー減算 + 足元黒煙エミッタ
  private updateDarkEmperor(dt: number): void {
    if (this.darkEmperorTimer <= 0) return;
    // 常闇カモ(tokoyami)による永続化: tokoyamiActive=true または Infinity のまま減算しない
    if (!this.tokoyamiActive && isFinite(this.darkEmperorTimer)) {
      this.darkEmperorTimer = Math.max(0, this.darkEmperorTimer - dt);
    }

    if (this.darkEmperorTimer <= 0) this.endDarkEmperor();
  }

  // 黒帝モード解除: エミッタ停止 + viewModel通知 + バフリセット
  private endDarkEmperor(): void {
    this.darkEmperorTimer = 0;
    this.viewModel.setKunaiDarkMode(false);
    this.sounds.setDarkEmperorAura(false); // R45a
    // R53-W3 M3: 黒帝終了後のBGM(雷帝が残っていれば雷帝層、なければ通常へ復帰)。
    // 黒雷帝は darkEmperorTimer=Infinity で endDarkEmperor に到達しない(永続契約)
    this.sounds.setEmperorBgm(this.raiteiMode ? 'raitei' : null);
  }

  // R33 黒雷帝の毎フレーム演出: 移動トレイル + 遠方落雷スケジューラ
  private updateKokuraitei(dt: number): void {
    this.updateKokuraiSkyTurn(dt); // R53-W3 M3: 空の黒転lerp(黒雷帝中のみ進行)
    // A4-F08: 雷帝/黒雷帝中のハム音(3-6s間隔)。kokuraitei限定ブロックの前で両モードをカバー
    if ((this.raiteiMode || this.kokuraiteiMode) && this.player.alive) {
      this.raiteiHumNextS -= dt;
      if (this.raiteiHumNextS <= 0) {
        this.raiteiHumNextS = 3 + Math.random() * 3;
        this.sounds.raiteiHumTick();
      }
    }

    if (!this.kokuraiteiMode) return;

    // ③a 遠方落雷スケジューラ(視覚): 8-15s 間隔でマップ遠方に黒雷柱
    if (this.player.alive && !this.killcamCamActive) {
      this.kokuraiThunderTimer -= dt;
      if (this.kokuraiThunderTimer <= 0) {
        this.kokuraiThunderTimer = 8 + Math.random() * 7;
        const angle = Math.random() * Math.PI * 2;
        const dist = 60 + Math.random() * 60;
        const base = this.player.position;
        const stageSize = (this.config.stage.size ?? 100) * 0.7;
        const strikePos = new THREE.Vector3(
          THREE.MathUtils.clamp(base.x + Math.cos(angle) * dist, -stageSize, stageSize),
          base.y,
          THREE.MathUtils.clamp(base.z + Math.sin(angle) * dist, -stageSize, stageSize),
        );
        this.emperorFx.column(strikePos.setY(strikePos.y - PLAYER_FEET_OFFSET), 1.3);
        // 距離減衰パン(プレイヤーの向きに対する相対方位から計算)
        const relAngle = angle - this.player.yaw;
        this.sounds.rumbleDistantThunder(Math.sin(relAngle) * 0.70);
      }
    }
  }

  // 帝王の演出の時間を進め、場面の明るさと色、画面の縁へ反映する
  private updateEmperorVisuals(dt: number): void {
    const kit = this.activeKit();
    const mode = kit === 'none' || !this.player.alive || this.over ? 'none' : kit;
    this.emperorFx.setMode(mode);
    if (mode !== 'none' && dt > 0) {
      const feet = this.player.position;
      feet.y -= PLAYER_FEET_OFFSET;
      this.emperorFx.ambient(feet, this.player.moveFactor * 5, dt);
      if (mode !== 'raitei') this.smolderEnemies(dt);
    }
    this.emperorFx.update(dt, this.camera.position);
    this.emperorEnv.apply(this.emperorFx.env);
    this.emperorOverlay?.setMode(mode);
  }

  // 黒帝の目には敵の輪郭が燃えて見える(近い敵だけ、0.16秒ごと)
  private smolderEnemies(dt: number): void {
    this.smolderClock -= dt;
    if (this.smolderClock > 0) return;
    const step = 0.14 - this.smolderClock;
    this.smolderClock = 0.14;
    const forward = this.cameraForward().setY(0).normalize();
    const eye = this.player.position;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const p = bot.position;
      if (p.distanceToSquared(eye) > 40 * 40) continue;
      // 前回の位置との差で炎を敵の動きに付ける
      let last = this.smolderLast.get(bot);
      if (!last) this.smolderLast.set(bot, (last = p.clone()));
      const vx = THREE.MathUtils.clamp((p.x - last.x) / step, -9, 9);
      const vz = THREE.MathUtils.clamp((p.z - last.z) / step, -9, 9);
      last.copy(p);
      this.emperorFx.smolder(this.smolderAt.set(p.x, p.y - PLAYER_FEET_OFFSET, p.z), forward, vx, vz);
    }
  }

  // ── kit 排他解決: 優先度 kokuraitei > dark(timer>0) > raitei ──
  private activeKit(): 'kokuraitei' | 'dark' | 'raitei' | 'none' {
    if (this.kokuraiteiMode) return 'kokuraitei';
    if (this.darkEmperorTimer > 0) return 'dark';
    if (this.raiteiMode) return 'raitei';
    return 'none';
  }

  // 雷帝溜め最大: 照準先を中心に scatter 半径内へ多段落雷をスケジューリング
  private spawnRaiteiChargeLightning(scatterR: number, dmgPerStrike: number): void {
    if (!this.player.alive) return;
    // 照準先を計算(spawnLightningAoE と同じロジック)
    const eye = this.player.eyePosition;
    const fwd = this.cameraForward();
    const aimHit = this.castRay(
      eye, fwd, LIGHTNING_AOE_AIM_RANGE, this.player.body,
      (c) => { const k = this.tags.get(c.handle)?.kind; return k === 'world' || k === 'boundary'; },
    );
    const center = eye.clone().addScaledVector(fwd, aimHit ? hitToi(aimHit) : LIGHTNING_AOE_AIM_RANGE);
    if (!aimHit) {
      const downHit = this.castRay(
        center, new THREE.Vector3(0, -1, 0), 120, this.player.body,
        (c) => this.tags.get(c.handle)?.kind === 'world',
      );
      center.y = downHit ? center.y - hitToi(downHit) : this.player.position.y;
    }

    const count = RAITEI_CHARGE_COUNT_MIN +
      Math.floor(this.rand() * (RAITEI_CHARGE_COUNT_MAX - RAITEI_CHARGE_COUNT_MIN + 1));
    const hitCounts = new Map<number, number>();
    for (let i = 0; i < count; i++) {
      const t = this.elapsed + (i / count) * RAITEI_CHARGE_DURATION;
      const angle = this.rand() * Math.PI * 2;
      const dist = this.rand() * scatterR;
      const strikeCenter = new THREE.Vector3(
        center.x + Math.cos(angle) * dist,
        center.y,
        center.z + Math.sin(angle) * dist,
      );
      this.raiteiChargeStrikes.push({ t, center: strikeCenter, hitCounts, dmg: dmgPerStrike });
    }
    this.addShake(this.settings.reduceMotion ? 0.4 : 0.9);
    this.alertBots(40);
    this.sounds.lightningStrikeAoE(true); // 大落雷音で開幕
  }

  // 雷帝溜め多段落雷: 時刻 t に達したものから順次発火
  private updateRaiteiChargeStrikes(): void {
    if (this.raiteiChargeStrikes.length === 0) return;
    const now = this.elapsed;
    const pending: typeof this.raiteiChargeStrikes = [];
    for (const strike of this.raiteiChargeStrikes) {
      if (now >= strike.t) {
        // V33: 発火時に接地スナップ(メガマップの高低差/建物階層でボルトが浮く・埋まるのを防ぐ)
        const groundHit = this.castRay(
          new THREE.Vector3(strike.center.x, strike.center.y + 12, strike.center.z),
          new THREE.Vector3(0, -1, 0),
          60,
          null,
          (c) => this.tags.get(c.handle)?.kind === 'world',
        );
        if (groundHit && groundHit.timeOfImpact !== undefined) {
          strike.center.y = strike.center.y + 12 - groundHit.timeOfImpact;
        }
        // 視覚+音
        this.emperorFx.strike(strike.center, RAITEI_CHARGE_IMPACT_R, this.kokuraiteiMode ? 'kokuraitei' : 'raitei');
        this.sounds.lightningStrikeAoE(false); // 各1本=小音
        // ダメージ(同一敵は最大 RAITEI_CHARGE_HIT_MAX 回まで)
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          // XZ円柱+縦許容(3D球だと別階層の敵を系統的に外す)
          const dxz = Math.hypot(bot.position.x - strike.center.x, bot.position.z - strike.center.z);
          if (dxz > RAITEI_CHARGE_IMPACT_R || Math.abs(bot.position.y - strike.center.y) > 6) continue;
          const hits = strike.hitCounts.get(bot.uid) ?? 0;
          if (hits >= RAITEI_CHARGE_HIT_MAX) continue;
          strike.hitCounts.set(bot.uid, hits + 1);
          const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
          this.applyBotDamage(bot, strike.dmg, point, false, '雷帝斬撃', false);
        }
      } else {
        pending.push(strike);
      }
    }
    this.raiteiChargeStrikes = pending;
  }

  // 雷帝降臨の波状ダメージ(絵は発動時に出し切る)
  private updateLightningBeast(dt: number): void {
    if (this.lightningBeastTimer <= 0) return;
    this.lightningBeastTimer -= dt;

    const BEAST_RADIUS = 14;
    const WAVE_DAMAGE = 80 * (this.darkEmperorTimer > 0 ? DARK_EMPEROR_MUL_ULTS : 1); // 6波×80≈480(演出3秒に集中する高密度DoT)
    const WAVE_INTERVAL = 0.5;
    const center = this.player.position;

    // 波状ダメージ(0.5s周期・遮蔽規約あり・中心ほど痛い)
    this.lightningBeastDamageTimer += dt;
    if (this.lightningBeastDamageTimer >= WAVE_INTERVAL) {
      this.lightningBeastDamageTimer = 0;
      this.addShake(this.settings.reduceMotion ? 0.12 : 0.45);
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        const dist = bot.position.distanceTo(center);
        if (dist > BEAST_RADIUS) continue;
        if (!this.explosionReaches(center, bot.position)) continue;
        const scaled = WAVE_DAMAGE * (1 - (dist / BEAST_RADIUS) * 0.35);
        this.applyBotDamage(bot, scaled, bot.position, false, '雷帝降臨', false);
      }
    }
    if (this.lightningBeastTimer <= 0) this.lightningBeastTimer = 0;
  }

  // ── 黒帝斬撃波 ──────────────────────────────────────────────────
  private spawnDarkSlashWave(tiltRad: number): void {
    if (!this.player.alive) return;
    const dir = this.cameraForward();
    const origin = this.player.eyePosition.clone();

    // 上限超過時: 最古エンティティを排除
    if (this.darkSlashWaves.length >= DARK_SLASH_MAX) {
      const oldest = this.darkSlashWaves.shift()!;
      this.disposeDarkSlashWave(oldest);
    }

    const kit = this.activeKit();
    const group = this.effects.darkSlashWave(origin, dir, tiltRad, 2.6, this.player.position.y - PLAYER_FEET_OFFSET, kit === 'kokuraitei' ? 'kokuraitei' : 'dark');
    this.darkSlashWaves.push({
      group,
      pos: origin.clone(),
      dir: dir.clone(),
      traveled: 0,
      hitSet: new Set(),
      smokeTimer: 0,
      hitRadius: DARK_SLASH_RADIUS,
    });
    this.sounds.darkSlash();
  }

  private updateDarkSlashWaves(dt: number): void {
    if (this.darkSlashWaves.length === 0) return;
    const remaining: DarkSlashWave[] = [];
    for (const w of this.darkSlashWaves) {
      const move = DARK_SLASH_SPEED * dt;
      w.pos.addScaledVector(w.dir, move);
      w.traveled += move;
      w.group.position.copy(w.pos);
      // 飛翔中の回転は廃止 → 向き(tilt)を保持し「鋭い斬線」が向きを保つ

      // 前方に壁があれば手前で終端
      const wallHit = this.castRay(
        w.pos.clone().addScaledVector(w.dir, -0.3),
        w.dir,
        DARK_SLASH_SPEED * dt + 1.0,
        null,
        (c) => this.tags.get(c.handle)?.kind === 'world',
      );
      if (wallHit) {
        // 黒斬撃が破壊可能プロップに命中した場合は HP を削る(壁で止まる動作は変わらない)
        this.applyPropDamage(wallHit.collider.handle, DARK_SLASH_DAMAGE);
        const waveId = w.group.userData.waveId as number | undefined;
        if (waveId !== undefined) this.emperorFx.endWave(waveId, w.pos);
        this.disposeDarkSlashWave(w);
        continue;
      }

      // R53-W2 M2b: 敵対斬撃(帝王編ボス)はプレイヤーのみを判定して bot ループへ入らない
      if (w.hostile) {
        if (!w.hitPlayer && this.player.alive) {
          const pp = this.player.position;
          const dxp = pp.x - w.pos.x;
          const dzp = pp.z - w.pos.z;
          if (dxp * dxp + dzp * dzp <= w.hitRadius * w.hitRadius && Math.abs(pp.y - w.pos.y) <= 2.5) {
            w.hitPlayer = true;
            const dmg = w.dmgOverride ?? HOSTILE_SLASH_DAMAGE;
            const died = this.player.takeDamage(dmg);
            this.tookDamage = true;
            this.addShake(0.22);
            this.incoming.push(this.incomingAngle(w.pos));
            this.sounds.hurt();
            this.tracker.onPlayerDamaged();
            this.sounds.playerBodyHit(Math.sin(this.incomingAngle(w.pos)), Math.min(1, dmg / 100));
            this.effects.hitPuff(new THREE.Vector3(pp.x, pp.y + 0.3, pp.z));
            if (died) {
              this.feed.push({
                killer: w.hostileOwnerName ?? 'クロガネ',
                victim: PLAYER_NAME,
                weapon: '黒雷斬撃',
                headshot: false,
              });
              this.sounds.death();
              this.notePlayerDeath(this.story.bossPhaseRef);
            }
          }
        }
        if (w.traveled >= DARK_SLASH_RANGE) {
          this.disposeDarkSlashWave(w);
          continue;
        }
        remaining.push(w);
        continue;
      }

      // ヒットボックス: 水平半径 w.hitRadius + 高さ±2.5m の円柱
      const hitRadius = w.hitRadius;
      const slashDmg = w.dmgOverride ?? DARK_SLASH_DAMAGE;
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        if (w.hitSet.has(bot.uid)) continue;
        const bp = bot.position;
        const dx = bp.x - w.pos.x;
        const dz = bp.z - w.pos.z;
        if (dx * dx + dz * dz > hitRadius * hitRadius) continue;
        if (Math.abs(bp.y - w.pos.y) > 2.5) continue;
        w.hitSet.add(bot.uid);
        const point = new THREE.Vector3(bp.x, bp.y + 0.3, bp.z);
        this.applyBotDamage(bot, slashDmg, point, false, '黒帝斬撃', false);
        this.effects.hitPuff(point);
      }

      if (w.traveled >= DARK_SLASH_RANGE) {
        this.disposeDarkSlashWave(w);
        continue;
      }
      remaining.push(w);
    }
    this.darkSlashWaves = remaining;
  }

  private disposeDarkSlashWave(w: DarkSlashWave): void {
    this.scene.remove(w.group);
  }

  private disposeAllDarkSlashWaves(): void {
    for (const w of this.darkSlashWaves) this.disposeDarkSlashWave(w);
    this.darkSlashWaves = [];
  }



  // ── 黒技奥伝・真月 ──────────────────────────────────────────────
  private activateShingetsu(): void {
    if (this.shingetsuPhase !== 'idle') return;
    if (!this.player.alive) return;
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    this.shingetsuPhase = 'charge';
    this.shingetsuTimer = SHINGETSU_CHARGE_S;
    this.sounds.shingetsuCharge();
    this.emperorFx.moonrise(this.player.eyePosition, this.player.yaw, SHINGETSU_CHARGE_S);
    this.emperorOverlay?.title('shingetsu');
    this.addShake(this.settings.reduceMotion ? 0.1 : 0.25);
  }

  private updateShingetsu(dt: number): void {
    if (this.shingetsuPhase === 'idle') return;

    if (this.shingetsuPhase === 'charge') {
      this.shingetsuTimer -= dt;
      if (this.shingetsuTimer <= 0) {
        this.shingetsuPhase = 'idle';
        this.releaseShingetsu();
      }
    }
  }

  private releaseShingetsu(): void {
    if (!this.player.alive) return;
    const center = this.player.position.clone();
    const stageRadius = this.config.stage.size / 2 + 8;

    this.emperorFx.moonfall(new THREE.Vector3(center.x, center.y - PLAYER_FEET_OFFSET, center.z), stageRadius);
    this.emperorOverlay?.cut();
    this.addShake(this.settings.reduceMotion ? 0.4 : 1.4);

    // 全敵を一撃(遮蔽無視=奥伝の特権)
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, SHINGETSU_DAMAGE, point, false, '黒技奥伝・真月', false);
    }

    this.sounds.shingetsuRelease();
    this.haptic(600, 1.0, 1.0);
    this.announcements.push('黒技奥伝・真月');
    this.alertBots(80);
  }

  // 飛行中の手裏剣を捨てる(試合破棄の経路)
  private disposeWindShuriken(): void {
    this.windShuriken = null;
  }

  private refillGrenades(): void {
    this.grenadeCounts.frag = GRENADE_SPECS.frag.carry;
    this.grenadeCounts.smoke = GRENADE_SPECS.smoke.carry;
    this.grenadeCounts.flash = GRENADE_SPECS.flash.carry;
    this.grenadeCounts.incendiary = GRENADE_SPECS.incendiary.carry;
  }

  private handleRespawns(): void {
    // reserved: このフレームで確保済みのスポーン位置。同フレーム複数リスポーンで
    // 同一地点を選ばないよう pickSpawn へ渡し、occupancy チェックの起点にする。
    const reserved: THREE.Vector3[] = [];
    // R51-4d: 生存中の全キャラ位置(チーム不問)は実際にpickSpawnが必要になった時だけ構築する。
    // VOID_Y発火も死亡リスポーンも無い通常フレーム(ゾンビ大群でも大半のフレームがこれ)では
    // .position(新規Vector3)を全alive分呼ぶだけ無駄だったため、遅延構築+メモ化にする。
    let allAliveCache: THREE.Vector3[] | null = null;
    const allAlive = (): THREE.Vector3[] => {
      if (!allAliveCache) {
        allAliveCache = [];
        if (this.player.alive) allAliveCache.push(this.player.position);
        for (const b of this.bots) if (b.alive) allAliveCache.push(b.position);
      }
      return allAliveCache;
    };

    // ── 奈落セーフティネット(無限落下の構造的封じ込め)──
    // 床抜けはレベル設計でなくエンジン由来のアーティファクトなので、K/D・ストリークを
    // 罰さず非致死で安全スポーンへ再配置する。物理ステップ後の最新座標で判定する。
    if (this.player.alive && this.player.position.y < VOID_Y) {
      const sp = this.pickSpawn(
        this.playerSpawns,
        this.hostilesOf(PLAYER_TEAM),
        [...allAlive(), ...reserved],
      );
      this.player.respawnAt(sp);
      reserved.push(sp);
      for (const weapon of this.weapons) weapon.resupply();
      this.refillGrenades();
    }
    for (const bot of this.bots) {
      if (bot.alive && bot.getPositionInto(BOT_POS_SCRATCH).y < VOID_Y) {
        const spawns = bot.team === PLAYER_TEAM ? this.playerSpawns : this.botSpawns;
        const sp = this.pickSpawn(
          spawns,
          this.hostilesOf(bot.team),
          [...allAlive(), ...reserved],
        );
        bot.respawnAt(sp);
        reserved.push(sp);
      }
    }

    if (!this.player.alive && this.player.respawnIn <= 0) {
      if (this.config.mode === 'zombie') {
        // ゾンビはダウン=無限ウェーブ終了(復活しない)。over は zombie の唯一の終了条件
        this.playerDowns += 1;
        this.over = true;
      } else {
        const sp = this.pickSpawn(
          this.respawnPoints(PLAYER_TEAM),
          this.hostilesOf(PLAYER_TEAM),
          [...allAlive(), ...reserved],
        );
        this.player.respawnAt(sp);
        this.faceField();
        // 倒した相手の映像から自分の目へ切り替わる所を、短い暗転でつなぐ
        this.deathVeil = Math.max(this.deathVeil, 0.7);
        reserved.push(sp);
        // リスポーンでは両武器の弾倉を満タンに補給し、投擲物も初期装備へ戻す
        for (const weapon of this.weapons) weapon.resupply();
        this.recoil.reset();
        this.activeWeapon.raise();
        this.refillGrenades();
        this.shakeTrauma = 0;
        this.deathPos = null;
        this.killer = null;
        this.killcamTimer = 0;
      }
    }
    // ストーリー/ゾンビでは敵を復活させない(撃破で波/ラウンドが確実に減る。ゾンビはディレクタが管理)。
    // R53-W2 M2b: S&Dはノーリスポーン(復活はラウンド替わりの startSndRound が行う)
    if (!this.mission && this.config.mode !== 'snd') {
      for (const bot of this.bots) {
        if (!bot.alive && bot.respawnIn <= 0 && bot.kind !== 'zombie' && bot.kind !== 'turret') {
          const sp = this.pickSpawn(
            this.respawnPoints(bot.team),
            this.hostilesOf(bot.team),
            [...allAlive(), ...reserved],
          );
          bot.respawnAt(sp);
          reserved.push(sp);
        }
      }
    }
  }

  // ── R6 キャンペーン: 敵生成・波・目的進行 ───────────────────────
  // Bot生成の3点セット(コライダーtag登録+scene追加+配列push)を共有する
  private registerEnemyAssetBot(bot: Bot): void {
    if (bot.kind === 'humanoid' || bot.kind === 'master' || bot.kind === 'giant') {
      this.enemyAssetPipeline?.register(bot);
    }
  }

  private spawnBot(
    name: string,
    spawn: THREE.Vector3,
    color: number,
    team: number,
    tuning: BotTuning,
    tier: BotTier,
    kind: BotKind = 'humanoid',
  ): Bot {
    // 機体種の個体差(HP/速度/索敵)を合成。tankボス=2200HP等はここで乗る
    const merged: BotTuning = { ...tuning, ...KIND_TUNING[kind] };
    if (kind === 'giant') merged.damage *= skillFor(this.botSkill).punch;
    if (tier === 'boss') {
      // ボスは階層HPを下回らない(ドローンボスが60HP化するのを防ぐ)。
      // 戦車ボスはeasyでは手加減する(初章の理不尽化を防ぐ)
      merged.maxHp = Math.max(merged.maxHp, tuning.maxHp);
      if (kind === 'tank' && this.config.difficulty === 'easy') merged.maxHp = 1400;
    }
    // 超鬼畜: 敵側のみ倍率適用。全spawn経路(対戦/ミッション波/ゾンビ)が
    // この漏斗を通るため、ここ一箇所で全モードへ効く
    // T1: ゾンビboss tier のみ HP倍率対象外(applyHellTierTuning側で分岐。damage/speedは維持)
    let finalTuning =
      this.config.hellMode && team !== PLAYER_TEAM ? applyHellTierTuning(merged, tier, kind) : merged;
    // R53-W2 M2b: ミッション難易度(MN2契約)。hellの後に乗算(hellと重なるのは意図=両方選んだ強度)。
    // starRateは既存基準のまま=難易度で星を変えない設計判断(数値根拠は関数コメント)
    if (this.mission && team !== PLAYER_TEAM) {
      finalTuning = applyMissionDifficultyTuning(finalTuning, this.config.missionDifficulty);
    }
    const bot = new Bot(this.physics, name, spawn, color, finalTuning, team, tier, kind);
    this.tags.set(bot.bodyCollider.handle, { kind: 'bot', bot, part: 'body' });
    this.tags.set(bot.headCollider.handle, { kind: 'bot', bot, part: 'head' });
    // 追加コライダー(tankの砲塔など)もbody部位として登録する
    for (const c of bot.extraColliders) this.tags.set(c.handle, { kind: 'bot', bot, part: 'body' });
    this.scene.add(bot.group);
    this.bots.push(bot);
    this.field?.enroll(bot, this.botSkill);
    // ミッション波などprepareRendering後の動的spawnも同じ表示経路へ収束させる。
    this.registerEnemyAssetBot(bot);
    return bot;
  }

  // 波進行(wave-clear)の生存カウント。常設タレットは「設置物」であり波の構成員では
  // ないため除外する(遠くの砲台を掃除しないと次波が湧かない詰まりを防ぐ)
  private aliveEnemyCount(): number {
    let n = 0;
    for (const b of this.bots) {
      if (b.alive && b.team === ENEMY_TEAM && countsAsPerson(b)) n += 1;
    }
    return n;
  }

  // ── R16 BO2式ラウンド制ゾンビディレクタ ─────────────────────────
  // 同時生存上限をtierへ連動させる(多数描画/物理予算を守る主レバー)
  // tier別パフォーマンスクランプ: low上限40/medium上限84/high=設定値のまま(Math.minで保護)
  private isInView(pos: THREE.Vector3): boolean {
    this.viewProjectionScratch.multiplyMatrices(
      this.camera.projectionMatrix,
      this.camera.matrixWorldInverse,
    );
    return this.viewFrustumScratch
      .setFromProjectionMatrix(this.viewProjectionScratch)
      .containsPoint(pos);
  }

  // ゾンビ近接: 何体密着していても、グローバル間隔 + プレイヤーi-frameで律速し、
  // 同フレームに5体×22=110で即死させない(BO2の複数被弾でも一撃死しない設計)
  // (b)垂直差・(c)LOSチェック追加: オブジェクト上のプレイヤーへの誤ヒットを防ぐ
  private updateBotShadowLOD(): void {
    const alive: Bot[] = [];
    const d2: number[] = [];
    const cam = this.camera.position;
    for (const b of this.bots) {
      if (!b.alive || b.hasExternalVisual) continue; // 兵士の影はまとめ描きの側が選ぶ
      alive.push(b);
      d2.push(b.getPositionInto(BOT_POS_SCRATCH).distanceToSquared(cam)); // ★5 割り当てゼロ
    }
    const flags = shadowLodFlags(d2, SHADOW_CASTER_CAP);
    for (let i = 0; i < alive.length; i += 1) alive[i]!.setCastShadow(flags[i]!);
  }

  // 指定チームから見た敵対エンティティの現在位置一覧
  private hostilesOf(team: TeamId): THREE.Vector3[] {
    const positions = this.bots.filter((b) => b.alive && b.team !== team).map((b) => b.position);
    if (team !== PLAYER_TEAM && this.player.alive) positions.push(this.player.position);
    return positions;
  }

  // 敵の湧き地点はマップの内側に多く、味方は端だけにある。目標が1か所しかないハードポイントでは
  // この差で味方がほとんど占拠できないので、両チームが同じ地点の中から選ぶ
  private respawnPoints(team: TeamId): THREE.Vector3[] {
    if (this.hardpointState) return [...this.playerSpawns, ...this.botSpawns];
    return team === PLAYER_TEAM ? this.playerSpawns : this.botSpawns;
  }

  // 敵から最も離れた地点に湧く。occupants(生存中の全キャラ+このフレームで既に確保済みの
  // スポーン位置)との最小距離が MIN_SPAWN_GAP 未満の候補は除外し、同フレーム同時リスポーンで
  // 複数 bot が同じ地点に重なるスタックバグを根治する。全候補が占有済みのフォールバックでは
  // 敵最遠の地点に決定論的な小オフセットを加えて重なりを散らす。
  /** 復帰した時の向き。倒れた時の向きのままだと、目の前が壁のことがある */
  private faceField(): void {
    const eye = this.player.eyePosition;
    let tx = -eye.x;
    let tz = -eye.z;
    let near = Infinity;
    for (const at of this.hostilesOf(PLAYER_TEAM)) {
      const d = Math.hypot(at.x - eye.x, at.z - eye.z);
      if (d < near) { near = d; tx = at.x - eye.x; tz = at.z - eye.z; }
    }
    const goal = Math.atan2(-tx, -tz);
    const dir = new THREE.Vector3();
    let best = -Infinity;
    for (let i = 0; i < 16; i += 1) {
      const turn = (i / 16) * Math.PI * 2;
      const yaw = goal + turn;
      dir.set(-Math.sin(yaw), 0, -Math.cos(yaw));
      const score = this.openWay(eye, dir, 24) / 24 + 0.7 * Math.cos(turn);
      if (score > best) { best = score; this.player.yaw = yaw; }
    }
    this.player.pitch = 0;
  }

  private pickSpawn(
    candidates: THREE.Vector3[],
    enemies: THREE.Vector3[],
    occupants: THREE.Vector3[] = [],
  ): THREE.Vector3 {
    const MIN_SPAWN_GAP = 1.5; // 生存キャラ・直前スポーンからの必要最小距離(m)。巨躯2体の幅より広い
    // occupants には足元と体の中心が混ざる。高さごと比べると、背の高い巨躯の真上が空きに見える
    const gapTo = (o: THREE.Vector3, p: THREE.Vector3): number =>
      Math.abs(o.y - p.y) > 2.5 ? Infinity : Math.hypot(o.x - p.x, o.z - p.z);
    let best: THREE.Vector3 | null = null;
    let bestScore = -Infinity;
    let fallback: THREE.Vector3 | null = null;
    let fallbackScore = -Infinity;
    for (const c of candidates) {
      // ② BO2式スポーンスコアリング: 敵から40-70mを最高点(旧: 敵最遠スコア)
      const nearEnemy = enemies.length
        ? Math.min(...enemies.map((e) => e.distanceTo(c)))
        : 55; // 敵ゼロは中距離リスポーンとして扱う
      const score = spawnDistScore(nearEnemy);
      const minOcc = occupants.length
        ? Math.min(...occupants.map((o) => gapTo(o, c)))
        : Infinity;
      if (minOcc >= MIN_SPAWN_GAP && score > bestScore) {
        bestScore = score;
        best = c;
      }
      if (score > fallbackScore) {
        fallbackScore = score;
        fallback = c;
      }
    }
    if (best) return best;
    // 全候補が近接占有 → 最高スコア地点の周囲へ安全間隔の螺旋隊形を作る。
    // 旧±0.4m jitterはCapsule直径より小さく、同時復帰時に手足/カメラが重なっていた。
    const base = fallback ?? candidates[0] ?? new THREE.Vector3();
    const phase = this.rand() * Math.PI * 2;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const ring = Math.floor(attempt / 6) + 1;
      const angle = phase + (attempt % 6) * (Math.PI / 3);
      const radius = MIN_SPAWN_GAP * (1.35 + (ring - 1) * 0.9);
      const candidate = new THREE.Vector3(
        base.x + Math.cos(angle) * radius,
        base.y,
        base.z + Math.sin(angle) * radius,
      );
      const clear = occupants.every((occupant) => gapTo(occupant, candidate) >= MIN_SPAWN_GAP);
      if (clear && this.canSpawnAt(candidate)) return candidate;
    }
    // 極端な人数でも必ず同一点には戻さず、最後の外周へ出す。
    const last = new THREE.Vector3(
      base.x + Math.cos(phase) * MIN_SPAWN_GAP * 4,
      base.y,
      base.z + Math.sin(phase) * MIN_SPAWN_GAP * 4,
    );
    return this.canSpawnAt(last) ? last : base.clone();
  }

  /** 足元 point に立てるか。ステージの外と、建物や箱の中は不可 */
  private canSpawnAt(point: THREE.Vector3): boolean {
    const edge = this.config.stage.size / 2 - 0.5;
    return Math.abs(point.x) < edge && Math.abs(point.z) < edge && hasStandingRoom(this.physics, point.x, point.y, point.z);
  }

  private castRay(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxToi: number,
    exclude: RAPIER.RigidBody | null,
    predicate?: (collider: RAPIER.Collider) => boolean,
  ): RayHitLike | null {
    const ray = aimRay(origin, dir);
    return this.physics.castRay(
      ray,
      maxToi,
      true,
      undefined,
      undefined,
      undefined,
      exclude ?? undefined,
      predicate,
    ) as unknown as RayHitLike | null;
  }

  private castRayWithNormal(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxToi: number,
    exclude: RAPIER.RigidBody | null,
    predicate?: (collider: RAPIER.Collider) => boolean,
  ): RayNormalHitLike | null {
    const ray = aimRay(origin, dir);
    return this.physics.castRayAndGetNormal(
      ray,
      maxToi,
      true,
      undefined,
      undefined,
      undefined,
      exclude ?? undefined,
      predicate,
    ) as unknown as RayNormalHitLike | null;
  }

  // 毎コマ呼ぶので入れ物は使い回す(150項目を超えるオブジェクトを作り直すと1回で6KB以上になる)。
  // 受け取る側はその場で読み終え、次のコマへ持ち越さないこと。全項目を毎回書くこと。
  snapshot(): MatchSnapshot {
    const weapon = this.activeWeapon;
    // R13: 光学ID→OpticSpecを解決(HUDレティクル種別/倍率オーバーレイ判定)。
    // adsOpticActiveはdef.scope(ネイティブ狙撃)とは独立で、後付け倍率光学のADS時に立つ
    const opticId = resolveOpticId(weapon.def);
    const optic = OPTIC_SPECS[opticId];
    const spec = GRENADE_SPECS[this.grenadeKind];
    const cookWindow = spec.fuseS - COOK_SAFETY_S;
    const out = this.snapshotOut;
    out.hp = Math.ceil(this.player.hp);
    out.maxHp = this.player.maxHp;
    out.alive = this.player.alive;
    out.respawnIn = Math.max(0, this.player.respawnIn);
    out.ammo = weapon.magazine.rounds;
    out.reserve = weapon.magazine.reserve;
    out.magSize = weapon.magazine.capacity;
    out.weaponName = weapon.def.name;
    out.weaponSlot = this.activeIndex === 0 ? 'PRIMARY' : 'SECONDARY';
    out.fireMode =
      weapon.def.mode === 'auto'
        ? 'フルオート'
        : weapon.def.mode === 'semi'
          ? '単発'
          : 'バースト';
    out.reloading = weapon.reloading;
    out.reloadRatio = weapon.reloadRatio;
    out.spreadRad = weapon.currentSpreadRad({
      moveFactor: this.player.moveFactor,
      airborne: !this.player.grounded,
      crouched: this.player.crouching,
      sliding: this.player.sliding,
      wallRunning: this.player.wallRunning,
    });
    out.adsProgress = weapon.adsProgress;
    out.kills = this.player.kills;
    out.deaths = this.player.deaths;
    out.streak = this.player.streak;
    // W4C C-2: S&D はラウンド状態機械が時間を管理する(共有timeLeftは凍結)ため、
    // 上部タイマーへ現フェーズ残時間(=攻撃側の設置期限/ヒューズ)を流す
    out.timeLeft = this.story.sndRound ? this.story.sndRound.phaseTimeLeft : this.timeLeft;
    out.yaw = this.player.yaw;
    out.fov = this.camera.fov;
    out.over = this.over;
    out.speed = this.player.speed;
    out.sliding = this.player.sliding;
    out.wallRunning = this.player.wallRunning;
    out.airborne = !this.player.grounded && this.player.alive;
    out.reduceMotion = this.settings.reduceMotion;
    out.radarEnabled = this.settings.radarEnabled;
    out.ultCharge = this.ultCharge;
    out.ultActive = this.ultActive > 0;
    out.scopedWeapon = weapon.def.scope === true && weapon.def.special !== 'bow';
    out.opticId = opticId;
    out.adsOpticActive = !!optic?.magnified && weapon.adsProgress > 0.5;
    out.sightStyle = optic?.reticleKind ?? 'dot';
    const scope = this.scopeOut;
    scope.sway = this.settings.reduceMotion ? NO_SWAY : this.scopeSway;
    scope.steady = this.breathSteady;
    scope.breath01 = this.breathMeter / BREATH_MAX_S;
    out.scope = scope;
    out.aimAssistEngaged = this.aimAssistEngaged;
    out.rangeM = this.scopeRangeM;
    out.zoomX = Math.round((1 / weapon.def.adsFovScale) * 10) / 10;
    out.reticleStyle = this.settings.reticleStyle;
    out.reticleColor = this.settings.reticleColor;
    out.weaponId = weapon.def.id;
    out.grenadeName = spec.name;
    out.grenadeCount = this.grenadeCounts[this.grenadeKind];
    out.cookRatio = this.cooking && spec.cookable ? Math.min(1, this.cookTimer / cookWindow) : 0;
    out.whiteout = this.whiteout;
    out.modeName = this.modeDef.name;
    out.teamBased = this.modeDef.teamBased;
    // ガンゲーム: score = rank(1-26) をオーバーライド。S&D はラウンド先取数
    const plate = plateScores(
      this.story.sndMatch,
      this.ggState ? this.ggState.getPlayerRank() : this.scores.get(PLAYER_TEAM),
      this.ggState ? this.ggState.topBotRank(this.bots.map((b) => b.uid)) : this.enemyTopScore(),
    );
    out.scoreMine = plate.scoreMine;
    out.scoreEnemy = plate.scoreEnemy;
    out.scoreTarget = this.modeDef.scoreTarget;
    const zones = this.zoneViews();
    out.zones = zones;
    out.announcements = this.announcements.length > 0 ? this.announcements : NO_ITEMS;
    out.spectating = !this.player.alive && this.deathPos !== null;
    out.killcam =
      !this.player.alive && this.killcamTimer > 0 && this.killer?.alive ? this.killer.name : null;
    out.killcamRatio =
      !this.player.alive && this.killcamTimer > 0 ? this.killcamTimer / KILLCAM_S : 0;
    out.killcamWeapon =
      !this.player.alive && this.killcamTimer > 0 && this.killer?.alive
        ? this.killcamWeaponLabel
        : null;
    out.killcamDistM = this.killcamDistM;
    out.killcamFlash = this.killcamFlash;
    out.deathVeil = this.deathVeil;
    out.killcamFinal = this.killcamCamActive && this.killcamTimer < 0.7;
    out.killcamCamActive = this.killcamCamActive;
    out.fkCinematicActive = this.killcam.playing;
    // R54-F7: 最終キルの武器名(SNAPSHOT_KEYSへ意図的追加済み。未発生=undefined)
    out.fkWeaponName = this.killcam.weaponName ?? undefined;
    out.lowHp01 = this.player.alive
      ? Math.max(0, Math.min(1, (0.3 - this.player.hp / this.player.maxHp) / 0.3))
      : 0;
    out.postfxActive = this.postfxActive;
    out.feed = this.feed.length > 0 ? this.feed : NO_ITEMS;
    out.hits = this.hits.length > 0 ? this.hits : NO_ITEMS;
    out.hitExpandRad = this.hitExpand;
    out.damageNumbers = this.damageNumbers.length > 0 ? this.damageNumbers : NO_ITEMS;
    out.incoming = this.incoming.length > 0 ? this.incoming : NO_ITEMS;
    out.fragWarn = this.nearestFrag();
    out.tookDamage = this.tookDamage;
    out.scoreboard = this.scoreboard();
    out.scoreEvents = this.scoreEvents.length > 0 ? this.scoreEvents : NO_ITEMS;
    // レーダー無効時はLoSレイキャストを省く(HUDも空配列で参照しない)
    out.enemyBearings = this.settings.radarEnabled ? this.computeEnemyBearings() : NO_ITEMS;
    out.medals = this.medals.length > 0 ? this.medals : NO_ITEMS;
    // ── R6 ストーリー(非ストーリーでは undefined) ──
    out.missionId = this.mission?.id;
    out.objectiveText = this.mission ? this.story.objectiveText() : undefined;
    out.objectiveProgress01 = this.mission ? this.story.objectiveProgress01() : undefined;
    out.waveIndex = this.mission ? this.story.waveIndex : undefined;
    out.waveTotal = this.mission ? this.mission.waves.length : undefined;
    out.bossHp01 = this.mission
      ? this.story.bossHp01()
      : this.config.mode === 'zombie' && this.zombie.zombieBossBot?.alive
        ? this.zombie.zombieBossBot.hp / this.zombie.zombieBossBot.maxHp
        : undefined;
    out.bossName = this.mission ? bossNameOf(this.bots) : undefined;
    // ── R53-W3 M3: MK.III HUD(Fable#3消費。uiHeatは全モード供給) ──
    out.uiHeat = this.uiHeat;
    out.moments = this.moments.length > 0 ? this.moments : NO_ITEMS;
    const kit = this.isNinja ? this.activeKit() : 'none';
    out.emperorState = kit === 'none' ? null : kit;
    // ── R53-W2 M2b: ストーリー帝王編(mission時のみ) ──
    out.radioLine = this.mission ? this.story.radioCurrent : undefined;
    out.detect01 = this.mission?.objective.kind === 'infiltrate' ? this.story.maxEnemySpotAwareness() : undefined;
    out.bossPhase =
      this.mission?.bossPhases && this.mission.bossPhases.length > 0 && this.story.bossPhaseIdx > 0
        ? { idx: this.story.bossPhaseIdx, total: this.mission.bossPhases.length }
        : undefined;
    // ── R53-W2 M2b: S&D(mode==='snd'のみ。H2契約: sndScore=[自,敵]・先取4) ──
    out.sndPhase = this.story.sndRound?.phase;
    out.sndScore = this.story.sndMatch
      ? [this.story.sndMatch.scoreOf(PLAYER_TEAM), this.story.sndMatch.scoreOf(ENEMY_TEAM)]
      : undefined;
    out.sndBombTimer =
      this.story.sndRound?.phase === 'planted' ? this.story.sndRound.phaseTimeLeft : undefined;
    out.sndProgress01 =
      this.story.sndPlayerHolding === 'plant'
        ? this.story.sndRound?.plantProgress01
        : this.story.sndPlayerHolding === 'defuse'
          ? this.story.sndRound?.defuseProgress01
          : undefined;
    out.sndProgressKind = this.story.sndPlayerHolding ?? undefined;
    out.sndCarrierIsPlayer = this.story.sndRound
      ? sndCarrierIsPlayer(this.story.sndRound, this.player.alive)
      : undefined;
    out.interactPrompt = this.mission ? (this.story.interactPrompt() ?? undefined) : undefined;
    // 拠点も爆破地点も無い試合では必ず空になるので、作らない
    const objective = this.domination || this.story.sndRound
      ? objectiveView({
          domZones: this.domination ? zones : NO_ITEMS,
          zoneCenters: this.zoneCenters,
          story: this.story,
          player: this.player,
          interactKey: interactKeyLabel(this.input.lastDevice, this.settings.gamepadBindings.interact),
        })
      : null;
    out.objectiveMarkers = objective?.objectiveMarkers;
    out.duel = this.player.alive ? undefined : this.duel.result;
    out.sndPrompt = objective?.sndPrompt;
    // ── R16 ゾンビ(mode!=='zombie'では undefined)──
    out.zombieRound = this.config.mode === 'zombie' ? this.zombie.zombieRound : undefined;
    out.zombieKills = this.config.mode === 'zombie' ? this.zombie.zombieKills : undefined;
    out.zombiePoints = this.config.mode === 'zombie' ? this.zombie.zombiePoints : undefined;
    out.playerDowns = this.config.mode === 'zombie' ? this.playerDowns : undefined;
    out.zombieShopPrompt = this.config.mode === 'zombie'
      ? (this.zombie.zombieShopPrompt ?? undefined)
      : this.player.alive && !this.rcxdActive && this.nearCarePackage()
        ? { label: '補給箱を開ける', canAfford: true, cost: 0 }
        : undefined;
    out.zombiePerks = this.config.mode === 'zombie' ? Array.from(this.zombie.zombiePerkStacks.keys()) : undefined;
    out.zombiePerkStacks = this.config.mode === 'zombie' ? (Object.fromEntries(this.zombie.zombiePerkStacks.entries()) as Partial<Record<ZombiePerkId, number>>) : undefined;
    out.zombieQuickReviveCharges = this.config.mode === 'zombie' ? this.zombie.zombieQuickReviveCharges : undefined;
    out.zombieBossFlash = this.config.mode === 'zombie' && this.zombie.zombieBossFlash > 0 ? this.zombie.zombieBossFlash : undefined;
    const floats = this.zombie.zombiePointFloats;
    out.zombiePointFloats = this.config.mode === 'zombie' ? (floats.length > 0 ? floats : NO_ITEMS) : undefined;
    out.zombieReviveFlash = this.config.mode === 'zombie' && this.zombie.zombieReviveFlash > 0 ? this.zombie.zombieReviveFlash : undefined;
    // ── R53-W2 Pack-a-Punch/パワーアップ/特殊ラウンド/毒霧 ──
    out.papTier = this.config.mode === 'zombie' ? (this.zombie.zombiePapTiers.get(this.activeWeapon) ?? 0) : undefined;
    // W4D: zombiePowerUps は HUD が意図的に未描画(3Dビーコンで視認)のため供給を停止
    // (毎レンダフレームの配列アロケ浪費を根絶。snapshot型のoptionalフィールドは温存)
    out.activePowerUps = this.config.mode === 'zombie' ? this.zombie.zombieActivePowerUpsSnap() : undefined;
    out.specialRound = this.config.mode === 'zombie' ? this.zombie.zombieSpecialRound : undefined;
    out.poison01 = this.config.mode === 'zombie' ? this.zombie.zombiePoison01 : undefined;
    // R54-F5 輪廻: 供給はZombieDirector(非rogue時undefined=HUD不活性)
    out.rogue = this.config.mode === 'zombie' ? this.zombie.rogueSnap() : undefined;
    out.darkEmperorS = this.isNinja && this.darkEmperorTimer > 0 && isFinite(this.darkEmperorTimer) ? Math.ceil(this.darkEmperorTimer) : (this.isNinja && this.darkEmperorTimer > 0 ? 1 : undefined);
    out.darkEmperorPermanent = this.isNinja && !isFinite(this.darkEmperorTimer) ? true : undefined;
    out.raiteiMode = this.isNinja && this.raiteiMode ? true : undefined;
    out.kokuraiteiMode = this.isNinja && this.kokuraiteiMode ? true : undefined;
    out.chargeRatio = this.isNinja && this.isCharging
      ? Math.min(1, this.chargeTimer / this.chargeMaxS()) // R53-W3 M3: 黒雷帝は2.2s(天壊)満充填
      : this.exoticHoldFireCharging
        ? Math.min(1, this.exoticHoldFireTimer / 1.2)
        : this.shuraRampageTimer > 0 ? 1
          : this.shuraChargeTimer > 0 ? this.shuraChargeTimer
            : undefined;
    // 修羅スピンアップRPMゲージ(minigun装備+スピン>0のみ供給。0..1=currentRpm/def.rpm)
    out.minigunSpin01 =
      weapon.def.special === 'minigun' && this.minigunCurrentRpm > 0
        ? Math.min(1, this.minigunCurrentRpm / weapon.def.rpm)
        : undefined;
    // T7: minigun(修羅)/fan(風神扇)はADSでスコープに入らずブレース姿勢のまま
    // なので、HUD側の全画面クロスヘアを消さない。shapeは他武器と共有され非一意なため、
    // 一意な special で判定する。W1-D1実査: 蜃気楼(beam)は正規のscope-in経路
    // (scopeReveal→root非表示)を持ち閉塞バグと無関係=対象外。真の第二被害者は風神扇
    out.adsKeepsCrosshair = weapon.def.special === 'minigun' || weapon.def.special === 'fan' || weapon.def.special === 'bow';
    // ── BO2 スコアストリーク ──
    out.streakProgress = this.streakManager.state.progress;
    out.streakBanked = this.streakManager.state.banked;
    out.streakUavActive = this.uavTimer > 0;
    out.streakUavTimeLeft = this.uavTimer;
    out.streakRcxdActive = this.rcxdActive;
    out.streakRcxdTimeLeft = this.rcxdTimer;
    out.streakCauavActive = this.cauavTimer > 0;
    out.streakCauavTimeLeft = this.cauavTimer;
    // ── ミニマップ ──
    out.fireBlips = this.computeFireBlips();
    out.minimapEnemies = this.computeMinimapEnemies();
    out.minimapAllies = this.computeMinimapAllies();
    out.minimapStageSize = this.config.stage.size;
    // R57 ⑥修正3: ミニマップの障害物ボックスはワールド絶対座標で保持される一方、
    // 敵/味方ドット(minimapEnemies/minimapAllies)はプレイヤー相対(relX/relZ)。
    // hud2側の相対化にプレイヤーのworld座標が必要なため snapshot へ追加する
    out.playerX = this.player.position.x;
    out.playerZ = this.player.position.z;
    // ── ハードポイント ──
    const hardpoint = this.hardpointState ? this.buildHardpointSnap() : null;
    out.hardpointZoneAngle = hardpoint?.hardpointZoneAngle;
    out.hardpointZoneRelX = hardpoint?.hardpointZoneRelX;
    out.hardpointZoneRelZ = hardpoint?.hardpointZoneRelZ;
    out.hardpointOwner = hardpoint?.hardpointOwner;
    out.hardpointContested = hardpoint?.hardpointContested;
    out.hardpointTimeLeft = hardpoint?.hardpointTimeLeft;
    out.hardpointPreview = hardpoint?.hardpointPreview;
    const hardpointAt = this.hardpointState ? this.hardpointZonePositions[this.hardpointState.currentZoneIndex] : undefined;
    out.waypoints = this.waypoints.collect({
      zones: this.domination ? zones : NO_ITEMS,
      zoneCenters: this.zoneCenters,
      hardpoint: hardpointAt ? { at: hardpointAt, owner: hardpoint?.hardpointOwner ?? null } : null,
      snd: this.story.sndRound ? (objective?.objectiveMarkers ?? NO_ITEMS) : NO_ITEMS,
      player: this.player.position,
      story: this.mission
        ? {
            kind: this.mission.objective.kind,
            exit: this.story.exfilPos,
            items: this.story.collectItems,
            escort: this.story.escortBot,
            boss: this.mission.objective.kind === 'assassinate' ? (this.bots.find((b) => b.tier === 'boss') ?? null) : null,
          }
        : null,
    });
    // ── キルコンファーム ──
    out.kcEvent = this.kcState ? this.kcEvent : undefined;
    out.kcTagPositions = this.kcState ? this.kcDogTagEntities.map((e) => ({
      relX: e.group.position.x - this.player.position.x,
      relZ: e.group.position.z - this.player.position.z,
      isEnemy: e.isEnemy,
    })) : undefined;
    // ── ガンゲーム ──
    const gun = this.ggState ? this.buildGunGameSnap() : null;
    out.ggRank = gun?.ggRank;
    out.ggWeaponName = gun?.ggWeaponName;
    out.ggRankUpFlash = gun?.ggRankUpFlash;
    out.ggSetback = gun?.ggSetback;
    out.ggTop3 = gun?.ggTop3;
    // ── 訓練場 ──
    out.trainingStats = this.config.mode === 'training' && this.trainingStats ? {
      dps: this.trainingStats.dps(this.elapsed),
      accuracy: this.trainingStats.accuracy(),
      hsRate: this.trainingStats.hsRate(),
      streak: this.trainingStats.consecutiveHits,
    } : undefined;
    // 破壊済み breakable プロップのハンドルセット(HUD ミニマップ将来連携用)
    out.destroyedPropHandles = this.destroyedPropHandles;
    out.hellMode = this.config.hellMode ?? false;
    // 渡した配列は受け取る側の物になる。空の配列は渡していないので作り直さない
    if (this.feed.length > 0) this.feed = [];
    if (this.hits.length > 0) this.hits = [];
    if (this.damageNumbers.length > 0) this.damageNumbers = [];
    if (this.incoming.length > 0) this.incoming = [];
    this.tookDamage = false;
    if (this.announcements.length > 0) this.announcements = [];
    if (this.scoreEvents.length > 0) this.scoreEvents = [];
    if (this.medals.length > 0) this.medals = [];
    if (this.moments.length > 0) this.moments = []; // R53-W3 M3: medalsと同じドレイン(snapshot渡し→次tickでクリア)
    if (this.zombie.zombiePointFloats.length > 0) this.zombie.zombiePointFloats = [];
    this.kcEvent = null;
    this.ggRankUpFlash = false;
    this.ggSetback = false;
    return out;
  }

  private buildGunGameSnap(): Partial<MatchSnapshot> {
    if (!this.ggState) return {};
    const playerRank = this.ggState.getPlayerRank();
    const weaponId = this.ggState.getWeaponIdAt(playerRank);
    const weaponName = WEAPON_DEFS[weaponId]?.name ?? weaponId;

    // top3: プレイヤー + ボット全員のランクを降順で上位3エントリ
    type Entry = { name: string; rank: number; isPlayer: boolean };
    const entries: Entry[] = [{ name: 'YOU', rank: playerRank, isPlayer: true }];
    for (const b of this.bots) {
      if (b.team !== PLAYER_TEAM) { // V31修正: FFAでは全botがteam=i+1のため==1だと先頭1体しか出ない
        entries.push({ name: b.name, rank: this.ggState.getBotRank(b.uid), isPlayer: false });
      }
    }
    entries.sort((a, b) => b.rank - a.rank);
    const top3 = entries.slice(0, 3) as ReadonlyArray<Entry>;

    return {
      ggRank: playerRank,
      ggWeaponName: weaponName,
      ggRankUpFlash: this.ggRankUpFlash,
      ggSetback: this.ggSetback,
      ggTop3: top3,
    };
  }

  // レーダー用: 視認できている敵(LoS・煙で遮られていない)の、自機の向きを基準にした
  // 相対方位(rad, 0=正面・右が正)と水平距離。透視にならないよう必ず視認判定を通す。
  // HUD側は cx=sin(angle), cy=-cos(angle) で描くため、右が正になるよう forwardAngle - 方位 とする
  private computeEnemyBearings(): Array<{ angle: number; dist: number }> {
    const out = this.bearingsOut;
    let count = 0;
    if (!this.player.alive) {
      out.length = 0;
      return out;
    }
    this.bearingsFrameIdx = (this.bearingsFrameIdx + 1) % 4;
    const px = this.player.position.x;
    const pz = this.player.position.z;
    const eye = this.player.eyePosition;
    const forwardAngle = Math.atan2(-Math.sin(this.player.yaw), -Math.cos(this.player.yaw));
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const aim = bot.getPositionInto(BOT_POS_SCRATCH); // ★5 割り当てゼロ(旧: new×2/bot)
      const dx = aim.x - px;
      const dz = aim.z - pz;
      const dist = Math.hypot(dx, dz);
      if (dist > RADAR_RANGE_M) continue;
      aim.y += 0.15;
      if (this.smokeBlocks(eye, aim)) continue;
      // ★4 playerCanSee(raycast)はuid%4バケットの担当フレームのみ実行し、
      // 非担当フレームは前回可視値を再利用(レーダー表示は最大4フレーム=67ms遅延で視認不能)
      let visible: boolean;
      const cached = this.bearingVisCache.get(bot.uid);
      if (bot.uid % 4 === this.bearingsFrameIdx || cached === undefined) {
        visible = this.playerCanSee(eye, aim, bot);
        this.bearingVisCache.set(bot.uid, visible);
      } else {
        visible = cached;
      }
      if (!visible) continue;
      const entry = (this.bearingPool[count] ??= { angle: 0, dist: 0 });
      entry.angle = wrapAngle(forwardAngle - Math.atan2(dx, dz));
      entry.dist = dist;
      out[count] = entry;
      count += 1;
    }
    out.length = count;
    return out;
  }

  // ── ミニマップ用データ ────────────────────────────────────────────────────────────────

  /** ミニマップ上の敵ドット(UAV スナップショット)を返す。プレイヤー相対座標 */
  private computeMinimapEnemies(): Array<{ relX: number; relZ: number; opacity: number }> {
    if (this.uavTimer <= 0) return NO_ITEMS;
    const px = this.player.position.x;
    const pz = this.player.position.z;
    return this.uavEnemySnap.map((s) => ({
      relX: s.x - px,
      relZ: s.z - pz,
      opacity: Math.max(0, 1 - (this.elapsed - s.snappedAt) / 4),
    }));
  }

  /** ミニマップ上の味方ドットを返す。プレイヤー相対座標 */
  private computeMinimapAllies(): Array<{ relX: number; relZ: number }> {
    const px = this.player.position.x;
    const pz = this.player.position.z;
    const out = this.alliesOut;
    let count = 0;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team !== PLAYER_TEAM) continue;
      const bp = bot.getPositionInto(BOT_POS_SCRATCH); // ★5 割り当てゼロ
      const entry = (this.allyPool[count] ??= { relX: 0, relZ: 0 });
      entry.relX = bp.x - px;
      entry.relZ = bp.z - pz;
      out[count] = entry;
      count += 1;
    }
    out.length = count;
    return out;
  }

  /** ミニマップ背景描画用ボックスデータ(HUD が初期化時に一度だけ参照する) */
  minimapBoxes(): ReadonlyArray<{ x: number; z: number; w: number; d: number }> {
    return this.minimapBoxData;
  }

  // FFAでは首位の敵スコア、チーム戦では敵チームスコア
  private enemyTopScore(): number {
    if (this.modeDef.teamBased) return this.scores.get(ENEMY_TEAM);
    let best = 0;
    for (const bot of this.bots) {
      if (countsAsPerson(bot)) best = Math.max(best, this.scores.get(bot.team));
    }
    return best;
  }

  private zoneViews(): ZoneView[] {
    if (this.domination) {
      const side = (team: TeamId | null): 'mine' | 'enemy' | null =>
        team === null ? null : team === PLAYER_TEAM ? 'mine' : 'enemy';
      return this.domination.zones.map((zone): ZoneView => {
        const snap: ZoneSnapshot = zone.snapshot();
        return {
          id: snap.id,
          owner: side(snap.owner),
          progress: snap.progress,
          capturing: side(snap.capturingTeam),
          contested: snap.contested,
        };
      });
    }
    if (this.hardpointState) {
      const snap = this.hardpointState.snapshot();
      const side = (team: TeamId | null): 'mine' | 'enemy' | null =>
        team === null ? null : team === PLAYER_TEAM ? 'mine' : 'enemy';
      return [{
        id: 'HP',
        owner: side(snap.owner),
        progress: 0,
        capturing: null,
        contested: snap.contested,
      }];
    }
    return NO_ITEMS;
  }

  scoreboard(): ScoreRow[] {
    // ★6 dirtyフラグ+0.2sスロットル: 毎フレームの配列構築+sortをキャッシュで撃退。
    // kill/death funnelがdirtyを立てれば即時再構築、それ以外も0.2sで必ず追随。
    // 試合終了(over)後は常に最新(リザルト画面の確定値を保証)
    if (!this.over && !this.scoreboardDirty && this.elapsed < this.scoreboardNextAt) {
      return this.scoreboardCache;
    }
    const rows: ScoreRow[] = [
      {
        name: PLAYER_NAME,
        kills: this.player.kills,
        deaths: this.player.deaths,
        isPlayer: true,
        isAlly: true,
      },
      // 番人は設置物なので行を持たない
      ...scoreboardBots(this.config.mode, this.bots.filter(countsAsPerson)).map((bot) => ({
        name: bot.name,
        kills: bot.kills,
        deaths: bot.deaths,
        isPlayer: false,
        isAlly: bot.team === PLAYER_TEAM,
      })),
    ];
    this.scoreboardCache = rows.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    this.scoreboardDirty = false;
    this.scoreboardNextAt = this.elapsed + 0.2;
    return this.scoreboardCache;
  }

  // ── ファイナルキルカム(実装は killcam.ts へ分割 — R54-W1 F1) ──────────────

  /**
   * match.over 確定後に main.ts から1回だけ呼ぶ。
   * 条件を満たせば再生状態をセットアップして true、対象外なら false を返す。
   * ガード判定(canStart)→Match側の演出クリーンアップ→再生初期化(begin)の順は分割前と同一
   * (ガード失敗でリザルト直行する場合に pauseCombatLoops 等の副作用を残さない)。
   */
  startFinalKillcam(): boolean {
    if (!this.killcam.canStart(this.elapsed)) return false;
    // ─── ガード通過確定: 以下は副作用クリーンアップ ───
    this.clearStage();
    // R57 ⑥修正1: over検出〜mode切替が同一フレーム内で起こるため、この直後
    // main.ts は match.frame() を二度と呼ばなくなる(frame()内の
    // `if (this.over) releaseHumanoidCrowdAll()` 安全網が到達不能になる経路)。
    // 時間切れ/?fkdemo等、feedHumanoidCrowd()到達前にoverが立つ経路では群slotが
    // 未解放のまま個体rigへ戻らず、キルカム中に群像が終了時位置で凍結表示+
    // 再現リグ(killer/victim)が不可視になる。ここで確実に全解放する
    // (score-victory等の経路は既にfeedHumanoidCrowd/frame()側で解放済みのため
    // 冪等=無害)。
    this.releaseHumanoidCrowdAll();
    this.enemyAssetPipeline?.beginReplay();
    this.killcam.begin();
    return true;
  }

  /** 飛んでいる物、支援、画面の演出を片付ける。録画と表彰に、凍ったまま映り込ませない */
  private clearStage(): void {
    // V33: キルカムに遠雷/ハムと黒転ビネットを持ち込まない
    this.sounds.pauseCombatLoops(true);
    this.postfx?.setKokurai(0);
    // 飛んでいる支援の機体と補給箱を、凍結表示させない
    this.hkEntities.length = 0;
    this.cleanupRcxd();
    for (let i = this.carePackageCrates.length - 1; i >= 0; i -= 1) this.disposeCarePackageCrate(i);
    this.streakCraft.clear();
    // 同様に飛行中の風神手裏剣・疾走中の雷麒麟・黒帝斬撃波も凍結表示させない
    this.disposeWindShuriken();
    this.disposeAllDarkSlashWaves();
    this.emperorFx.clear();
    this.emperorEnv.restore();
    this.emperorOverlay?.setMode('none');
    this.lightningBeastTimer = 0;
    // ロケット弾体も凍結表示させない
    this.clearRockets();
    this.clearBowProjectiles();
    this.clearStaffProjectiles();
    this.clearShurikenDiscs();
    this.bowCharging = false;
    this.bowChargeTimer = 0;
    // V26修正: 真月の溜め(0.4s)中に試合が決まると deathVeil=0.72 がファイナルキルカムへ
    // 凍結され画面が暗いままになる。キルカム開始時に演出ベールを必ずリセットする
    this.deathVeil = 0;
    this.whiteout = 0;
    this.shingetsuPhase = 'idle';
  }

  /** 録画を終える。飛ばした時も、最後まで見た時も呼ぶ */
  endFinalKillcam(): void {
    this.killcam.stop();
  }

  /** 最後の場面を始める。このモードで見せる物が無いか、用意できていなければ null */
  startFinale(): FinaleShow | null {
    const kind = finaleKind(this.config.mode, this.mission ? this.missionWon : null);
    if (!kind || !this.finale) return null;
    // 先に片付ける。あとにすると、表彰の明かりに借りた光源の枠まで消してしまう
    this.clearStage();
    const show = this.finale.start(this.result(), kind);
    if (!show) return null;
    this.releaseHumanoidCrowdAll();
    this.viewModel.root.visible = false;
    this.killcamCamActive = false;
    this.cinemaEnv = 0;
    if (this.postfx) {
      this.postfx.setCinema(0);
      this.postfx.setHitPulse(0);
      this.postfx.setCombat(0, 0, 1, 0);
      this.postfx.setSuppress(0);
      this.postfx.setDarkAura(0);
      this.postfx.enabled = this.postfxGrade > 0;
    }
    return show;
  }

  /** 最後の場面を進める。終わったら true */
  advanceFinale(dt: number): boolean {
    this.effects.update(dt);
    this.atmosphere?.update(dt, this.camera.position);
    this.look?.update(dt);
    return this.finale?.advance(dt) ?? true;
  }

  /** 表彰の i 番目の人の足元。画面の文字を添えるため */
  finaleFoot(i: number): THREE.Vector3 | null {
    return this.finale?.footOf(i) ?? null;
  }

  private newFinale(): Finale {
    const { config } = this;
    return new Finale({
      mode: config.mode,
      teamBased: this.modeDef.teamBased,
      playerTeam: PLAYER_TEAM,
      half: config.stage.size / 2,
      night: resolveMood(config.stage.palette) === 'night',
      camera: this.camera,
      sun: this.sunDir,
      lights: this.lightSlots,
      spawns: [...this.playerSpawns, ...this.botSpawns],
      avoid: () => [...this.zoneCenters.values()].map((c) => [c.x, c.z, ZONE_RADIUS] as const),
      landmarks: () => (this.scene.userData.worldLandmarks as [number, number, number][] | undefined) ?? [],
      bots: () => this.bots,
      player: () => this.player,
      pipeline: () => this.enemyAssetPipeline,
      crowd: (dt) => this.zombieHorde?.update(dt, this.bots),
      clear: (from, dir, max) => this.openWay(from, dir, max),
      reduceMotion: () => this.settings.reduceMotion,
      mow: (ax, az, bx, bz, half) => this.worldProps?.mow(ax, az, bx, bz, half),
      look: (at, dt, covered, focus) => {
        this.lookFrom(at);
        this.camera.getWorldDirection(this._autoExpFwd);
        this.renderer.toneMappingExposure = this._autoExposure.update(dt, this._autoExpFwd, covered ? 1 : 0);
        this._adsDofPass?.update(focus > 0 ? 0.55 : 0, focus, dt);
        if (this._godRaysPass !== null) this._godRaysPass.setSun(this._sunWorld.copy(this.camera.position).addScaledVector(this.sunDir, config.stage.size * 3), this.camera);
      },
    });
  }

  /**
   * R56 W3 #2: キルカム trailing window(over直後 FK_WIN_POST 秒だけ記録を継続する)を
   * finalkillcam 経路から直接駆動する。
   *
   * 根本原因: main.ts は `mode==='playing' && match.over` を検出した次の rAF で
   * mode を 'finalkillcam' へ切り替え、以後は固定 60Hz ティック(update())を一切
   * 呼ばなくなる(effects/atmosphere の二重更新を防ぐゲート)。GameLoop の
   * accumulator は 1 フレームぶんしか溜まらない定常状態では over が立ったティックの
   * 直後に即座に空になるため、update() 冒頭の over 分岐(trailing 記録ロジック)は
   * 通常フレームレートでは一度も実行されない=事実上の死コードだった(実機計測で
   * match.elapsed が over 後まったく前進しないことを確認済み)。結果、録画バッファは
   * キル瞬間でほぼ止まり、スロー再生後半(kill〜kill+CK_WIN_POST)が
   * fkFindFrames の「最終フレームへクランプ」フォールバックにより静止画になる。
   *
   * 本メソッドは main.ts の finalkillcam 分岐(advanceFinalKillcam 呼び出しの直前)から
   * 毎フレーム呼ばれ、update() 内の同ロジックと同一の条件で記録だけを継続する
   * (物理/AI/スコアには一切触れない=記録専用。二重 effects.update を避けるため
   * updateEffects/updateAtmosphere もここでは呼ばない)。update() 内の over 分岐は
   * 将来 update() が呼ばれるケースに備えた保険としてそのまま残す。
   */
  tickKillcamTrailing(dt: number): void {
    if (
      this.config.mode !== 'zombie' &&
      this.killcam.killElapsed !== -Infinity &&
      this.elapsed <= this.killcam.killElapsed + FK_WIN_POST
    ) {
      this.elapsed += dt;
      this.killcam.tickRecord(this.elapsed);
    }
  }

  /** finalKillcam 中に毎フレーム呼ぶ。完了(窓を抜けた)なら true、継続なら false を返す。 */
  advanceFinalKillcam(dt: number): boolean {
    const done = this.killcam.advance(dt);
    this.finale?.seek();
    // 実時間dtではなく録画カーソルの進行量を使う。0.2×スローと
    // キル瞬間フリーズの間も、発砲/死亡骨アニメが背景と分離しない。
    this.enemyAssetPipeline?.update(this.killcam.replayDeltaS);
    // R54-F7: final killcam 中は frame() が呼ばれない(main.tsの二重update防止ゲート)ため、
    // uCinema 封筒と postfx.enabled のidleゲートをここで所有する。完了時は必ず0へ戻す
    if (this.postfx) {
      this.cinemaEnv = done ? 0 : Math.min(1, this.cinemaEnv + dt * 4);
      this.postfx.setCinema(this.cinemaEnv);
      this.postfx.enabled = this.postfxGrade > 0 || this.cinemaEnv > 0.002;
    }
    return done;
  }

  /** main.ts が読むキル瞬間フラッシュ値(旧 public field の読み取り互換getter)。 */
  get fkFlash(): number {
    return this.killcam.fkFlash;
  }

  /** R54-F7: 最終キルの武器名/距離(シネマ帯バナー。main.ts が showFinalKillcam へ渡す)。 */
  get fkWeaponName(): string | null {
    return this.killcam.weaponName;
  }

  get fkKillDistM(): number {
    return this.killcam.killDistM;
  }

  /** R55 ④: 直近のファイナルキルカムが一人称か(killer=プレイヤー)。
   * main.ts が Hud2.setFinalKillcamFirstPerson へ渡し、クロスヘア表示を切り替える。 */
  get fkFirstPerson(): boolean {
    return this.killcam.firstPerson;
  }

  /**
   * R55 ④ デバッグ専用フック: 直近の生存botをプレイヤーが倒したことにし、試合を即座に
   * 終了させる(=最終キルカム一人称分岐の実機目視確認用)。本番の通常導線からは呼ばれない
   * ── main.ts が URL に `?fkdemo` を含むときのみ window.__fkDemo() 経由で呼ぶ想定。
   * ゾンビ/既にover/生存bot不在なら何もせず false を返す。
   */
  debugForceFinalKill(preferredVictimUid?: number): boolean {
    if (this.config.mode === 'zombie' || this.over) return false;
    // チーム戦で味方配列が先に並ぶ場合も、プレイヤーの決着キルは
    // 必ず敵を選ぶ。これでBlender敵兵の死亡clipも実キルカム経路を通る。
    const preferred = preferredVictimUid === undefined
      ? null
      : this.bots.find((bot) =>
        bot.uid === preferredVictimUid && bot.alive && bot.team !== PLAYER_TEAM) ?? null;
    const victim = preferred ?? this.bots.find((b) => b.alive && b.team !== PLAYER_TEAM);
    if (!victim) return false;
    const distM = Math.round(
      Math.hypot(
        victim.position.x - this.player.position.x,
        victim.position.z - this.player.position.z,
      ),
    );
    this.killcam.noteKill(true, -1, this.bots.indexOf(victim), this.elapsed, this.activeWeapon.def.name, distM);
    this.over = true;
    return true;
  }

  /** Read-only scene truth for the `?enemyaudit` headless-browser harness. */
  debugEnemyAssetSnapshot(): (EnemyAssetAuditSnapshot & {
    killcamPlaying: boolean;
    killcamFirstPerson: boolean;
  }) | null {
    const snapshot = this.enemyAssetPipeline?.debugSnapshot();
    return snapshot ? {
      ...snapshot,
      killcamPlaying: this.killcam.playing,
      killcamFirstPerson: this.killcam.firstPerson,
    } : null;
  }

  private applyStageAuditBotVisibility(): void {
    if (!this.stageAuditBotsHidden) return;
    for (const bot of this.bots) bot.group.visible = false;
    this.humanoidCrowd?.setVisible(false);
    this.enemyAssetPipeline?.setVisible(false);
    this.zombie.zombieCrowd?.setVisible(false);
    this.zombieHorde?.setVisible(false);
  }

  /**
   * `?stageaudit` 専用。全BotのAI/物理/当たり判定はそのまま進め、
   * 個体Object3Dとhumanoid/zombie crowdの可視性だけを無効化する。
   */
  debugPrepareStageAudit(): void {
    this.stageAuditBotsHidden = true;
    this.applyStageAuditBotVisibility();
  }

  /**
   * `?stageaudit` の固定証跡専用。監査用に指定座標へ安全に再配置し、
   * target を正面に据える。通常プレイでは stageAuditBotsHidden が立たないため
   * 呼び出しても何も変更しない。
   */
  debugSetStageAuditPose(
    x: number,
    z: number,
    targetX: number,
    targetZ: number,
  ): ReturnType<Match['debugStageAuditSnapshot']> {
    if (!this.stageAuditBotsHidden) return null;
    if (![x, z, targetX, targetZ].every(Number.isFinite)) return null;
    const dx = targetX - x;
    const dz = targetZ - z;
    if (dx * dx + dz * dz < 1e-6) return null;
    this.player.respawnAt(new THREE.Vector3(x, 0, z));
    const invLength = 1 / Math.hypot(dx, dz);
    this.player.yaw = Math.atan2(-dx * invLength, -dz * invLength);
    this.player.pitch = 0;
    this.shakeTrauma = 0;
    this.syncCamera();
    return this.debugStageAuditSnapshot();
  }

  /** Read-only partner for debugSetStageAuditPose; never exposed without `?stageaudit`. */
  debugStageAuditSnapshot(): {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    grounded: boolean;
  } | null {
    if (!this.stageAuditBotsHidden) return null;
    const position = this.player.position;
    return {
      x: position.x,
      y: position.y,
      z: position.z,
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      grounded: this.player.grounded,
    };
  }

  /**
   * `?armaudit` 専用。実R入力の成立確認後、ViewModelだけを意味のある進捗率へ保持する。
   * nullで直ちに実Weapon状態へ戻す。main.tsは同クエリ時だけこのメソッドを公開する。
   */
  debugSetArmAuditReloadRatio(ratio: number | null): number | null {
    if (ratio === null) {
      this.armAuditReloadRatio = undefined;
      return null;
    }
    if (!Number.isFinite(ratio)) return null;
    this.armAuditReloadRatio = THREE.MathUtils.clamp(ratio, 0, 1);
    return this.armAuditReloadRatio;
  }

  /** `?armaudit` only: calibrate the rendered support-hand pose without changing gameplay. */
  debugSetArmAuditLeftHandDelta(
    delta: readonly [number, number, number, number, number, number] | null,
  ): readonly [number, number, number, number, number, number] | null {
    return this.viewModel.debugSetArmAuditLeftHandDelta(delta);
  }

  /**
   * `?enemyaudit` 専用。物理/AI/アニメは進めたままBotの弾丸と近接命中だけを
   * 抑制し、長時間の14clip撮影中にプレイヤー死亡で構図が変わるのを防ぐ。
   * main.tsは同クエリを明示したヘッドレス監査の固定更新前にのみ呼ぶ。
   */
  debugPrepareEnemyAssetAudit(): void {
    if (this.config.mode === 'zombie') return;
    this.enemyAuditCombatSuppressed = true;
    if (this.player.alive) this.player.hp = this.player.maxHp;
  }

  /** `?enemyaudit` 専用。兵士1体に動きを取らせる。null で元に戻す */
  debugSoldierPose(uid: number, pose: Partial<SoldierInput> | null): boolean {
    return this.enemyAssetPipeline?.debugPose(uid, pose) ?? false;
  }

  debugSoldierLod(lod: number | null): void {
    this.enemyAssetPipeline?.debugForceLod(lod);
  }

  /** R54-F7 フォトモード: ステージ一辺(m)。自由飛行カメラのAABBクランプ基準。 */
  get stageSize(): number {
    return this.config.stage.size;
  }

  /** R54-F7 フォトモード: フィルタが効く環境か(low tier は PostFX 非搭載=false)。 */
  get photoFilterAvailable(): boolean {
    return this.postfx !== null;
  }

  /**
   * R54-F7 フォトモード・フィルタ(0=なし/1=ノワール/2=ビビッド/3=帝王)。
   * photo 中は update()/frame() が停止し idleゲートが再計算されないため、
   * postfx.enabled の所有をここで行う(退出時は必ず 0 で呼ばれ grade 基準へ復帰)。
   */
  setPhotoFilter(mode: 0 | 1 | 2 | 3): void {
    if (!this.postfx) return;
    this.postfx.setPhoto(mode);
    if (mode > 0) this.postfx.enabled = true;
    else this.postfx.enabled = this.postfxGrade > 0;
  }

  // R58-F W3: フォトモード用 — viewmodel(銃+腕)はカメラ子のため自由カメラでも画面右下に
  // 映り込み構図を塞ぐ。enterPhoto で隠し exitPhoto で戻す(killcam の setViewmodelVisible と同じ操作)。
  setViewmodelVisibleForPhoto(v: boolean): void {
    this.viewModel.root.visible = v;
  }


  // 描画。composer(medium/high)があればそれ、無ければ素のレンダラ。
  render(): void {
    this.lightSlots.sync();
    this.zombie.zombieCrowd?.prepareDraw(this.camera);
    this.humanoidCrowd?.prepareDraw(this.camera);
    this.effects.sync(this.camera, this.renderer.domElement.height);
    this.enemyAssetPipeline?.prepareDraw(this.camera);
    this.zombieHorde?.prepareDraw(this.camera);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  // リサイズ。アスペクト更新は必須。composerがあればパスの解像度も合わせる
  resize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.composer?.setSize(width, height);
  }

  get missionWon(): boolean {
    return this.story.missionOutcome === 'won';
  }

  /**
   * `?realbench` 専用の計測安定化。R100計測中にプレイヤー死亡→リザルトUIへ遷移すると、
   * ゾンビ群負荷ではなく画面構築時間を測ってしまう。main.ts がクエリを確認した固定更新直前
   * にだけ呼び、通常プレイからは到達不能にする。各tickでHPを戻すだけなのでAI/物理/描画/
   * 発砲/被弾演出/敵密度はそのまま維持される。
   */
  debugBenchmarkKeepPlayerAlive(): void {
    if (this.config.mode === 'zombie' && this.player.alive) this.player.hp = this.player.maxHp;
  }

  // ストーリー時のミッション要約(applyCampaignMission へ渡す)。非ストーリーは null。
  missionSummary(): MissionSummary | null {
    if (!this.mission) return null;
    return this.story.missionSummary(this.result().summary);
  }

  result(): MatchResult {
    const rows = this.scoreboard();
    const { won, draw, rated } = matchOutcome({
      mode: this.config.mode,
      over: this.over,
      teamBased: this.modeDef.teamBased,
      missionWon: this.mission ? this.story.missionOutcome === 'won' : null,
      sndWon:
        this.config.mode === 'snd' && this.story.sndMatch
          ? this.story.sndMatch.matchWinner() === PLAYER_TEAM
          : null,
      mine: this.scores.get(PLAYER_TEAM),
      enemy: this.scores.get(ENEMY_TEAM),
      topIsPlayer: rows[0]?.isPlayer ?? false,
    });
    return {
      rows,
      won,
      ...(draw && { draw }),
      accuracy: this.player.shotsFired > 0 ? this.player.shotsHit / this.player.shotsFired : 0,
      headshots: this.player.headshots,
      modeName: this.modeDef.name,
      stage: { id: this.config.stage.id, name: this.config.stage.name },
      // R53-W2 M2b: S&Dのチームスコアはキル先取ではなくラウンド先取(SndMatch)を表示する
      teamScores:
        this.config.mode === 'snd' && this.story.sndMatch
          ? { mine: this.story.sndMatch.scoreOf(PLAYER_TEAM), enemy: this.story.sndMatch.scoreOf(ENEMY_TEAM) }
          : this.modeDef.teamBased
            ? { mine: this.scores.get(PLAYER_TEAM), enemy: this.scores.get(ENEMY_TEAM) }
            : null,
      summary: {
        won,
        ...(draw && { draw }),
        rated,
        kills: this.player.kills,
        deaths: this.player.deaths,
        headshots: this.player.headshots,
        shotsFired: this.player.shotsFired,
        shotsHit: this.player.shotsHit,
        captures: this.playerCaptures,
        ults: this.tracker.ultSkillKillCount,
        bestStreak: this.bestStreak,
        weaponKills: { ...this.playerWeaponKills },
        killsByWeapon: { ...this.playerKillsByWeapon },
        hsByWeapon: { ...this.playerHsByWeapon },
        unlockedMedals: [...this.tracker.newlyUnlocked],
        medalCounts: { ...this.tracker.counts },
        medalXp: this.medalXpTotal,
        // ★V一括修正: ゾンビ統計(charm解放)+黒雷帝キル実数(刀身雷脈)を summary へ供給。
        // progression.accumulateMatch がこれらを profile へ積算する(未供給時は0扱いだった)
        zombieRound: this.config.mode === 'zombie' ? this.zombie.zombieRound : undefined,
        zombieStartRound: this.config.mode === 'zombie' ? this.config.zombieStartRound : undefined,
        zombieRoundsCleared: this.config.mode === 'zombie' ? this.zombie.zombieRoundsCleared : undefined,
        zombieBossKills: this.config.mode === 'zombie' ? this.zombie.zombieBossKillCount : undefined,
        zombiePerksHeld:
          this.config.mode === 'zombie'
            ? Array.from(this.zombie.zombiePerkStacks.entries())
                .filter(([, stacks]) => stacks > 0)
                .map(([id]) => id)
            : undefined,
        kokuraiKills: this.tracker.kokuraiKillCount > 0 ? this.tracker.kokuraiKillCount : undefined,
      },
      // R45a: ゾンビモード結果
      zombieRound: this.config.mode === 'zombie' ? this.zombie.zombieRound : undefined,
      zombiePoints: this.config.mode === 'zombie' ? this.zombie.zombiePointsEarned : undefined,
      // R53-W2 M2b: ゾンビAAR用の追加行(menu側が消費)
      papTierMax:
        this.config.mode === 'zombie' && this.zombie.zombiePapTierMax > 0
          ? this.zombie.zombiePapTierMax
          : undefined,
      specialZombieKills: this.config.mode === 'zombie' ? this.zombie.zombieVariantKillCount : undefined,
      // R54-F5 輪廻: リザルト(到達R/取得カード列)。非rogue時undefined
      rogue: this.config.mode === 'zombie' ? this.zombie.rogueResult() : undefined,
      sndScore: this.story.sndMatch
        ? [this.story.sndMatch.scoreOf(PLAYER_TEAM), this.story.sndMatch.scoreOf(ENEMY_TEAM)]
        : undefined,
      // R54-F7: ハイライトカード(既存統計のみから選定。リプレイ基盤なし=軽量)
      highlights: selectHighlights({
        bestStreak: this.bestStreak,
        maxKillDistM: this.maxKillDistM,
        headshots: this.player.headshots,
        kills: this.player.kills,
        accuracy: this.player.shotsFired > 0 ? this.player.shotsHit / this.player.shotsFired : 0,
        medalCounts: this.tracker.counts,
      }),
    };
  }

  projectToScreen(
    world: THREE.Vector3,
    width: number,
    height: number,
  ): { x: number; y: number; behind: boolean } {
    const projected = world.clone().project(this.camera);
    return {
      x: ((projected.x + 1) / 2) * width,
      y: ((1 - projected.y) / 2) * height,
      behind: projected.z > 1,
    };
  }

  // ── ゾンビ経済: ショップ構築 ──────────────────────────────────────────
  private snapToGround(origin: THREE.Vector3): number {
    const down = new THREE.Vector3(0, -1, 0);
    const hit = this.castRay(origin, down, 40, this.player.body);
    return hit ? origin.y - hitToi(hit) : 0;
  }

  // 決定論的な接地点探索: 基準角の周辺(±0.22/±0.44rad)を走査し、最も低い接地Yの候補を選ぶ。
  // 障害物の天面(高所)にラック/自販機が乗って実質購入不能になるのを避ける。
  // レイキャストのみでコライダーは一切足さない=ゾンビのナビ/スタックに影響ゼロ
  dispose(): void {
    this.released = true;
    this.finale?.dispose();
    this.finale = null;
    this.lightSlots.dispose();
    this.hkEntities.length = 0;
    this.killcam.dispose();
    this.cleanupRcxd();
    this.carePackageCrates.length = 0;
    this.streakCraft.dispose();
    // クナイウルト: 飛行中の風神手裏剣・疾走中の雷麒麟・黒帝斬撃波を解放
    this.disposeWindShuriken();
    this.disposeAllDarkSlashWaves();
    // R53-W2 M2b: ストーリー回収物+S&Dボム/サイトリング+無線状態を解放(StoryEngineへ委譲)
    this.story.dispose();
    this.lightningBeastTimer = 0;
    if (this.darkEmperorTimer > 0) this.endDarkEmperor();
    this.darkEmperorTimer = 0;
    this.raiteiMode = false;
    this.kokuraiteiMode = false;
    this.sounds.setLightningHum(false); // 雷帝ハムのループ音を停止(リスタート時の残留防止)
    this.sounds.setRaiteiAura(false);
    this.sounds.stopKokuraiThunder();   // R33: 遠雷スケジューラ停止
    this.sounds.setEmperorBgm(null);    // R53-W3 M3: 帝王BGM層を通常へ復帰(試合終了/quit)
    this.sounds.setBgmStem(null);       // R54 音響2: 排他BGMステム(設置/狂乱/物語/決闘)を畳む
    this.zombie.dispose(); // R54-F2: ゾンビ系リソース解放(crowd/ショップ/ドア/毒霧/ドロップ/プール/箱演出)
    this.zombie.zombieCrowd = null;
    this.humanoidCrowd?.dispose(this.scene); // R54-W1 F4: humanoid群InstancedMeshの解放
    this.humanoidCrowd = null;
    this.kokuraiThunderTimer = 0;       // R33
    this.kokuraiBlackInTimer = 0;       // R33
    this.raiteiChargeStrikes = []; // 多段落雷キューを空にする
    this._prevFramePlaying = true; // ポーズ検出フラグをリセット
    this.isCharging = false;
    this.chargeTimer = 0;
    this.exoticHoldFireTimer = 0;
    this.exoticHoldFireCharging = false;
    this.exoticHoldFireActive = false;
    this.shuraChargeTimer = 0;
    this.shuraChargeTickTimer = 0;
    this.shuraRampageTimer = 0;
    this.shuraRampageFireTimer = 0;
    this.tenraiMaxChargeFired = false;
    this.banjinKagemaiTimer = 0;
    this.banjinKagemaiDmgTimer = 0;
    this.gekkouMoonTimer = 0;
    this.gekkouMoonPos = null;
    this.shinkirouKyozouTimer = 0;
    this.shuraKourinTimer = 0;
    this.shuraKourinDmgTimer = 0;
    this.exoticDamageBoost = 1;
    this.geppaRaigouTimer = 0;
    this.geppaRaigouDmgTimer = 0;
    this.gokuraiZetsumetsuTimer = 0;
    this.gokuraiReleasePending = false;
    this.tokoyamiActive = false;
    this.mPressTimestamps = [];
    this.mTripleArmed = false;
    this.nPressTimestamps = [];
    this.nTripleArmed = false;
    this.viewModel.setKunaiLightningMode(false);
    // scene.traverse/Bot.disposeより先に外部リグを切り離し、clone骨→共有sourceの順で解放する。
    this.enemyAssetPipeline?.dispose();
    this.enemyAssetPipeline = null;
    this.zombieHorde?.dispose();
    this.zombieHorde = null;
    this.world?.dispose();
    this.world = null;
    this.worldProps?.dispose();
    this.worldProps = null;
    this.look?.dispose();
    this.look = null;
    this.visibleSkyUniforms = null;
    this.atmosphere?.dispose(); // 草/フォグ/粒子/遠景/リムライトを解放(scene.traverse前)
    this.atmosphere = null;
    // R30 雨パーティクル解放
    if (this.rainPoints) {
      this.scene.remove(this.rainPoints);
      this.rainPoints.geometry.dispose();
      (this.rainPoints.material as THREE.Material).dispose();
      this.rainPoints = null;
      this.rainTimeUniform = null;
    }
    // ドッグタグエンティティを解放(scene.traverse前に削除してからgeometry/material解放)
    for (const entity of this.kcDogTagEntities) {
      entity.group.removeFromParent();
      removeGlow(entity.group.children[1] as THREE.Mesh);
    }
    this.kcDogTagEntities.length = 0;
    // ── R22 新パスの解放 ──
    // AdsDofPass/GodRaysPass は composer.passes ループで一括 dispose されるため明示呼び出し不要
    this._adsDofPass = null;
    this._godRaysPass = null;
    // N8AOPass は dispose() を持たないため、内部 RT/マテリアル/FSQuad を明示破棄する
    if (this._n8aoPass) {
      const n = this._n8aoPass;
      n.beautyRenderTarget.depthTexture?.dispose();
      n.beautyRenderTarget.dispose();
      n.writeTargetInternal?.dispose();
      n.readTargetInternal?.dispose();
      n.accumulationRenderTarget?.dispose();
      n.depthDownsampleTarget?.dispose();
      n.transparencyRenderTargetDWFalse?.dispose();
      n.transparencyRenderTargetDWTrue?.depthTexture?.dispose();
      n.transparencyRenderTargetDWTrue?.dispose();
      n.effectShaderQuad?.material?.dispose();
      n.effectShaderQuad?.dispose();
      n.poissonBlurQuad?.material?.dispose();
      n.poissonBlurQuad?.dispose();
      n.effectCompositerQuad?.material?.dispose();
      n.effectCompositerQuad?.dispose();
      n.accumulationQuad?.material?.dispose();
      n.accumulationQuad?.dispose();
      n.depthDownsampleQuad?.material?.dispose();
      n.depthDownsampleQuad?.dispose();
      n.depthCopyPass?.material?.dispose();
      n.depthCopyPass?.dispose();
      n.bluenoise?.dispose();
      this._n8aoPass = null;
    }

    this.shadowReuse?.dispose();
    this.shadowReuse = null;

    // PCSS: このMatchがパッチを適用していた場合のみ復元する(連戦冪等性)
    if (this._pcssPatched) {
      unpatchPcss();
      this.renderer.shadowMap.type = this._prevShadowType;
      this._pcssPatched = false;
    } else if (this.renderer.shadowMap.type === COMPARED_SHADOW) {
      this.renderer.shadowMap.type = this._prevShadowType;
    }

    this.effects.dispose();
    this.emperorFx.dispose();
    this.emperorOverlay?.dispose();
    this.viewModel.dispose();
    for (const item of this.thrown) this.scene.remove(item.mesh);
    this.thrown = [];
    this.clearRockets();
    this.clearBowProjectiles();
    this.clearStaffProjectiles();
    this.clearShurikenDiscs();
    this.darkRocketMat.dispose();
    this.bowArrowGeo.dispose();
    this.bowArrowMat.dispose();
    this.darkBowArrowMat.dispose();
    this.bowStreakMat.dispose();
    this.staffBoltGeo.dispose();
    this.staffBoltMat.dispose();
    this.darkStaffBoltMat.dispose();
    // ポストプロセスとIBLを解放(scene.traverseの前。怠ると再戦ごとにVRAMリーク)
    if (this.composer) {
      for (const pass of this.composer.passes) pass.dispose?.();
      this.composer.dispose();
      this.composer = null;
    }
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    this.scene.environment = null;
    // 箱が全部壊されてシーンに残っていない材質と、影用の材質
    for (const material of this.ownedStageMaterials) material.dispose();
    this.ownedStageMaterials.length = 0;
    // 再戦のたびにGPUメモリが積み上がらないよう、シーン内の
    // ジオメトリとマテリアルを明示的に解放する(共有分の二重disposeは無害)
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line) {
        // ★V-C修正(防御): userData.shared=true のジオメトリ/マテリアルはモジュール寿命の
        // 共有資産(zombie-crowd正準ジオメトリ/共有マテリアル等)なので解放しない。
        // 現状はtraverse前にremove済みで到達しないが、順序変更に対する二重の守り
        if (obj.geometry.userData.shared !== true) obj.geometry.dispose();
        const material = obj.material;
        if (Array.isArray(material)) {
          for (const m of material) {
            const ownedMaps = m.userData.ownedMaps as THREE.Texture[] | undefined;
            for (const texture of ownedMaps ?? []) texture.dispose();
            if (m.userData.shared !== true) m.dispose();
          }
        } else {
          const ownedMaps = material.userData.ownedMaps as THREE.Texture[] | undefined;
          for (const texture of ownedMaps ?? []) texture.dispose();
          if (material.userData.shared !== true) material.dispose();
        }
        // InstancedMeshのinstanceMatrixはgeometry.dispose()では解放されないため明示的に
        if (obj instanceof THREE.InstancedMesh) obj.dispose();
      } else if (obj instanceof THREE.Light) {
        // DirectionalLightの影マップ(2048²のRT)はLightShadow.dispose()でのみ解放される
        const light = obj as THREE.Light & { shadow?: { dispose?: () => void } };
        light.shadow?.dispose?.();
      }
    });
    this.trainingRange.dispose();
    // ★ ゾンビメッシュプールを解放(scene.traverseの外にいるため明示的に dispose が必要)
    for (const bot of this.zombie.zombiePool) {
      bot.dispose();
    }
    this.zombie.zombiePool.length = 0;
    this.physics.free();
    trimPrograms(this.renderer);
  }

  // ── 特殊兵装: 月光弓 満月の矢 ──────────────────────────────────
  private fireGekkouFullMoon(): void {
    const origin = this.player.eyePosition.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(
      new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'),
    );
    const wall = this.castRay(origin, dir, 120, this.player.body);
    this.effects.gekkouFullMoon(
      this.viewModel.muzzleWorldPosition(new THREE.Vector3()),
      origin.clone().addScaledVector(dir, wall ? hitToi(wall) : 90),
    );
    this.sounds.gekkouFullMoonSound();
    this.viewModel.fire(true);
    this.addShake(0.18);
    this.alertBots(ALERT_RADIUS_SUPPRESSED);
    // 貫通hitscan ×3本 各200dmg
    const BASE_DMG = this.activeWeapon.def.damage;
    for (let i = 0; i < 3; i++) {
      const spread = (i - 1) * 0.015;
      const spreadDir = dir.clone().applyEuler(new THREE.Euler(spread, spread * 0.5, 0));
      spreadDir.normalize();
      this.fireExoticBeamRay(origin, spreadDir, BASE_DMG, 600, '月光弓');
    }
  }

  // ── 特殊兵装: 天雷杖 天罰 ──────────────────────────────────────
  private fireTenraiTenbatsu(): void {
    const origin = this.player.eyePosition.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(
      new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'),
    );
    // 照準点(60m以内の着弾点)へ天雷を落とす
    const aimHit = this.castRay(origin, dir, 60, this.player.body);
    const center = origin.clone().addScaledVector(dir, aimHit ? hitToi(aimHit) : 30);
    const radius = 12;
    this.viewModel.fire(false);
    this.effects.tenraiTenbatsu(center, radius, this.settings.reduceMotion);
    this.sounds.tenraiTenbatsuSound();
    this.addShake(0.25);
    this.alertBots(ALERT_RADIUS);
    const dmg = this.activeWeapon.def.damage * 5; // 桁外れ: 基礎160の5倍(迷彩倍率も継承)
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (bot.position.distanceTo(center) <= radius) {
        this.applyBotDamage(bot, dmg, bot.position.clone(), false, '天雷杖', true, false, 'exotic');
        this.botStunUntil.set(bot, this.elapsed + 2.0);
      }
    }
    this.damageTrainingTargets(this.trainingHitsIn((body) => (body.distanceTo(center) <= radius ? dmg : 0)));
  }

  // ── 特殊兵装: 貫通ビームhitscan共通 ─────────────────────────────
  private fireExoticBeamRay(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    damage: number,
    range: number,
    weaponName = '特殊兵装',
    grantUlt = true,
    srcClass: WeaponClass | null = 'exotic',
    stopAtWorld = false,
  ): void {
    // V37: 万刃/修羅は壁で止まる(満月の矢/蜃気楼は全貫通=仕様)
    for (const hit of pierceTargets(this.shotCast, this.tagOf, origin, dir, range, stopAtWorld)) {
      if (hit.kind === 'bot') {
        this.applyBotDamage(hit.bot, damage, hit.point, false, weaponName, grantUlt, false, srcClass);
      } else {
        this.damageTrainingTargets(new Map([[hit.target, { damage, headshot: false, point: hit.point }]]));
      }
    }
  }

  // ── 特殊兵装: hold-fire溜めチャージ更新 ──────────────────────────
  private updateExoticHoldFireCharge(dt: number): void {
    const weapon = this.activeWeapon;
    // 溜めは始めた銃のもの。持ち替えた刻みと構え直しの間は捨てる(切替以外の入れ替えも拾う)
    const owner = this.exoticHoldFireWeapon ?? weapon;
    const swapped = weapon !== owner || weapon.raiseRemainingMs > 0;
    this.exoticHoldFireWeapon = weapon;
    if (swapped || !EXOTIC_HOLD_FIRE_IDS.has(weapon.def.id) || !this.player.alive || this.killcamCamActive) {
      // 武器替え/死亡/killcam中は溜め状態を破棄(リスポーン直後の暴発防止)
      if (this.exoticHoldFireCharging || this.exoticHoldFireActive) {
        this.exoticHoldFireCharging = false;
        this.exoticHoldFireActive = false;
        this.exoticHoldFireTimer = 0;
        this.viewModel.setExoticCharge(owner.def.id, 0);
      }
      return;
    }

    const triggerDown = this.triggerDown();
    if (triggerDown && !this.exoticHoldFireActive) {
      this.exoticHoldFireActive = true;
      this.exoticHoldFireTimer = 0;
    }
    if (this.exoticHoldFireActive) {
      if (triggerDown) {
        this.exoticHoldFireTimer += dt;
        if (this.exoticHoldFireTimer >= 0.25) {
          this.exoticHoldFireCharging = true;
        }
        if (this.exoticHoldFireCharging) {
          this.viewModel.setExoticCharge(weapon.def.id, Math.min(1, this.exoticHoldFireTimer / 1.2));
        }
      } else {
        if (this.exoticHoldFireCharging && this.exoticHoldFireTimer >= 0.25) {
          this.fireExoticHoldFireRelease(weapon.def.id, Math.min(1, this.exoticHoldFireTimer / 1.2));
        }
        this.exoticHoldFireActive = false;
        this.exoticHoldFireCharging = false;
        this.exoticHoldFireTimer = 0;
        this.viewModel.setExoticCharge(weapon.def.id, 0);
      }
    }
  }

  // ── 特殊兵装: hold-fire溜め発射 ──────────────────────────────────
  private fireExoticHoldFireRelease(weaponId: string, charge01: number): void {
    const weapon = this.activeWeapon;
    const origin = this.player.eyePosition.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(
      new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'),
    );
    const isMax = charge01 >= 0.99;
    // 溜めている間に込め直しが始まる。筒先に手がある時は、手元の火を出さない
    if (!weapon.reloading) {
      this.viewModel.fire(false);
      if (weaponId === 'gouen-musket') this.shotAftermath(weapon.def);
    }
    switch (weaponId) {
      case 'banjin-smg': {
        if (isMax) {
          this.sounds.banjinStormSound();
          this.addShake(0.15);
          const pellets = 16;
          let shown = true;
          for (let i = 0; i < pellets; i++) {
            const angle = banjinStormYaw(i, pellets);
            shown = this.fireShurikenDisc(null, angle) && shown;
            const spreadDir = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
            this.fireExoticBeamRay(origin, spreadDir, weapon.def.damage * charge01 * 2, 60, '万刃', true, 'exotic', true);
          }
          if (!shown) this.effects.banjinStorm(origin, dir);
        } else {
          for (let i = 0; i < 3; i++) {
            this.fireShurikenDisc(null, (i - 1) * 0.02);
            this.fireExoticBeamRay(origin, dir, weapon.def.damage * charge01 * 2, 60, '万刃', true, 'exotic', true);
          }
          this.addShake(0.05);
        }
        this.alertBots(ALERT_RADIUS_SUPPRESSED);
        break;
      }
      case 'fujin-fan': {
        this.effects.fujinTyphoon(this.viewModel.muzzleWorldPosition(new THREE.Vector3()), dir, this.gustFloor(), 12 + charge01 * 8);
        this.sounds.fujinTyphoonSound();
        this.addShake(0.12);
        const fanRange = 12 + charge01 * 8;
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          const toBotDir = bot.position.clone().sub(origin).normalize();
          const dot = toBotDir.dot(dir);
          const dist = bot.position.distanceTo(origin);
          if (dot > 0.5 && dist <= fanRange) {
            const dmg = weapon.def.damage * charge01 * 10;
            this.applyBotDamage(bot, dmg, bot.position.clone(), false, '風神扇', true, false, 'exotic');
            this.botStunUntil.set(bot, this.elapsed + 0.8 * charge01);
          }
        }
        this.damageTrainingTargets(this.trainingHitsIn((body) => {
          const to = body.clone().sub(origin);
          return to.length() <= fanRange && to.normalize().dot(dir) > 0.5 ? weapon.def.damage * charge01 * 10 : 0;
        }));
        this.alertBots(ALERT_RADIUS);
        break;
      }
      case 'gouen-musket': {
        // 照準先の着弾点(120m以内)に大爆風
        const aimHit = this.castRay(origin, dir, 120, this.player.body);
        const target = origin.clone().addScaledVector(dir, aimHit ? hitToi(aimHit) : 120);
        this.effects.gouenBlast(target, 6 + charge01 * 6, this.groundBelow(target, 6)?.point ?? null);
        this.sounds.gouenBlastSound();
        this.addShake(0.3 * charge01);
        const blastR = 6 + charge01 * 6;
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          if (bot.position.distanceTo(target) <= blastR) {
            const dmg = weapon.def.damage * charge01 * 3; // 桁外れ: 基礎の最大3倍
            this.applyBotDamage(bot, dmg, bot.position.clone(), false, '業炎銃', true, false, 'exotic');
          }
        }
        this.damageTrainingTargets(this.trainingHitsIn((body) =>
          body.distanceTo(target) <= blastR ? weapon.def.damage * charge01 * 3 : 0));
        // 爆心に延焼床
        this.firePatches.push({
          pos: target.clone(),
          radius: blastR * 0.6,
          until: this.elapsed + 3 * charge01,
          tickIn: 0,
          crackleIn: 0,
        });
        this.alertBots(ALERT_RADIUS);
        break;
      }
      case 'shinkirou-sniper': {
        const yawFrom = this.player.yaw - 0.3 * charge01;
        const yawTo = this.player.yaw + 0.3 * charge01;
        this.effects.shinkirouSweep(origin, yawFrom, yawTo);
        this.sounds.shinkirouSweepSound();
        this.addShake(0.1);
        const sweepSteps = 7;
        for (let i = 0; i < sweepSteps; i++) {
          const yaw = yawFrom + (yawTo - yawFrom) * (i / (sweepSteps - 1));
          const sweepDir = new THREE.Vector3(0, 0, -1).applyEuler(
            new THREE.Euler(this.player.pitch, yaw, 0, 'YXZ'),
          );
          this.fireExoticBeamRay(origin, sweepDir, weapon.def.damage * charge01 * 3, 600, '蜃気楼');
        }
        this.alertBots(ALERT_RADIUS);
        break;
      }
    }
  }

  // ── 特殊兵装: 修羅チャージ(ADS+fire hold) ───────────────────────
  private updateShuraCharge(dt: number): void {
    const weapon = this.activeWeapon;
    if (weapon.def.special !== 'minigun' || !this.player.alive || this.killcamCamActive) {
      // 武器替え/死亡/killcam中は溜め・連撃とも破棄
      if (this.shuraChargeTimer > 0 || this.shuraRampageTimer > 0) {
        this.shuraChargeTimer = 0;
        this.shuraRampageTimer = 0;
        this.shuraRampageFireTimer = 0;
        this.exoticDamageBoost = 1;
        this.viewModel.setExoticCharge('shura-lmg', 0);
      }
      return;
    }
    if (this.shuraRampageTimer > 0) {
      this.shuraRampageTimer -= dt;
      this.exoticDamageBoost = this.shuraRampageTimer > 0 ? 1.5 : 1;
      this.shuraRampageFireTimer -= dt;
      if (this.shuraRampageFireTimer <= 0 && this.shuraRampageTimer > 0) {
        this.shuraRampageFireTimer = 0.05;
        const rampageOrigin = this.player.eyePosition.clone();
        const rampageDir = new THREE.Vector3(0, 0, -1).applyEuler(
          new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'),
        );
        const spread = Math.sin(this.elapsed * 97.3) * 0.02; // 決定論スプレッド(乱数不使用)
        const spreadDir = rampageDir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spread);
        this.fireExoticBeamRay(rampageOrigin, spreadDir, weapon.def.damage, 360, '修羅', true, 'exotic', true);
        this.sounds.shot('lmg');
        this.effects.shuraRampage(rampageOrigin);
      }
      if (this.shuraRampageTimer <= 0) {
        this.shuraRampageTimer = 0;
        this.exoticDamageBoost = 1;
        this.viewModel.setExoticCharge('shura-lmg', 0);
      }
      return;
    }
    const adsHeld = weapon.adsProgress > 0.3 && this.triggerDown();
    if (adsHeld) {
      // 仕様: ADS-hold 1.0s で阿修羅連撃
      this.shuraChargeTimer = Math.min(1, this.shuraChargeTimer + dt);
      this.viewModel.setExoticCharge('shura-lmg', this.shuraChargeTimer);
      this.shuraChargeTickTimer -= dt;
      if (this.shuraChargeTickTimer <= 0) {
        this.shuraChargeTickTimer = 0.2;
        this.sounds.staffChargeTick(this.shuraChargeTimer);
      }
      if (this.shuraChargeTimer >= 1) {
        this.shuraRampageTimer = 4.0;
        this.shuraRampageFireTimer = 0;
        this.exoticDamageBoost = 1.5;
        this.effects.shuraRampage(this.player.eyePosition.clone());
        this.sounds.shuraRampageSound();
        this.announcements.push('阿修羅連撃');
        this.addShake(0.3);
        this.shuraChargeTimer = 0;
        this.viewModel.setExoticCharge('shura-lmg', 0);
      }
    } else {
      if (this.shuraChargeTimer > 0) {
        this.shuraChargeTimer = Math.max(0, this.shuraChargeTimer - dt * 2);
        this.viewModel.setExoticCharge('shura-lmg', this.shuraChargeTimer);
      }
    }
  }

  // ── 特殊兵装: 影分身・万刃繚乱 持続更新(4秒間0.4s毎に可視全敵へ150) ──
  private updateBanjinKagemai(dt: number): void {
    if (this.banjinKagemaiTimer <= 0) return;
    if (!this.player.alive) {
      this.banjinKagemaiTimer = 0; // 死亡で打ち切る(死亡をまたぐのは黒帝だけ)
      return;
    }
    this.banjinKagemaiTimer = Math.max(0, this.banjinKagemaiTimer - dt);
    this.banjinKagemaiDmgTimer -= dt;
    if (this.banjinKagemaiDmgTimer > 0) return;
    this.banjinKagemaiDmgTimer = 0.4;
    const eye = this.player.eyePosition;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const toBot = bot.position.clone().sub(eye);
      const dist = toBot.length();
      // 可視判定: world遮蔽が無い敵のみ(boundaryは視線を通す)
      const losHit = this.castRay(eye, toBot.clone().normalize(), Math.max(0.1, dist - 0.3), this.player.body,
        (c) => this.tags.get(c.handle)?.kind === 'world');
      if (losHit) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.emperorFx.bladeStorm(point);
      this.applyBotDamage(bot, 150, point, false, '影分身・万刃繚乱', false);
    }
    this.alertBots(ALERT_RADIUS_SUPPRESSED);
  }

  // ── 特殊兵装: 月落とし 着弾更新(発動2秒後に照準点30m圏へ5000) ──
  private updateGekkouMoon(dt: number): void {
    if (this.gekkouMoonTimer <= 0) return;
    this.gekkouMoonTimer -= dt;
    if (this.gekkouMoonTimer > 0) return;
    this.gekkouMoonTimer = 0;
    const center = this.gekkouMoonPos;
    this.gekkouMoonPos = null;
    if (!center) return;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      if (bot.position.distanceTo(center) > 30) continue;
      const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
      this.applyBotDamage(bot, 5000, point, false, '月落とし', false);
    }
    this.addShake(this.settings.reduceMotion ? 0.3 : 0.7);
    this.alertBots(80);
  }

  // ── 特殊兵装: 蜃気楼 虚像世界 持続更新 ─────────────────────────
  private updateShinkirouKyozou(dt: number): void {
    if (this.shinkirouKyozouTimer <= 0) return;
    const before = this.shinkirouKyozouTimer;
    this.shinkirouKyozouTimer -= dt;
    // 0.5秒ごとに、敵から虚像を剥がす
    if (Math.floor(before * 2) !== Math.floor(this.shinkirouKyozouTimer * 2)) {
      for (const bot of this.bots) {
        if (!bot.alive || bot.team === PLAYER_TEAM) continue;
        const p = bot.position;
        this.emperorFx.afterimage(new THREE.Vector3(p.x, p.y - PLAYER_FEET_OFFSET, p.z));
      }
    }
    if (this.shinkirouKyozouTimer > 0) {
      this.exoticDamageBoost = 1.5;
    } else {
      this.shinkirouKyozouTimer = 0;
      this.exoticDamageBoost = 1;
    }
  }

  // ── 特殊兵装: 阿修羅降臨 持続更新(5秒間0.15s毎に最寄り可視敵へ自動120) ──
  private updateShuraKourin(dt: number): void {
    if (this.shuraKourinTimer <= 0) return;
    if (!this.player.alive) {
      this.shuraKourinTimer = 0;
      return;
    }
    this.shuraKourinTimer = Math.max(0, this.shuraKourinTimer - dt);
    this.shuraKourinDmgTimer -= dt;
    if (this.shuraKourinDmgTimer > 0) return;
    this.shuraKourinDmgTimer = 0.15;
    const eye = this.player.eyePosition;
    let nearest: Bot | null = null;
    let nearestDist = Infinity;
    for (const bot of this.bots) {
      if (!bot.alive || bot.team === PLAYER_TEAM) continue;
      const dist = bot.position.distanceTo(eye);
      if (dist >= nearestDist) continue;
      const toBot = bot.position.clone().sub(eye);
      const losHit = this.castRay(eye, toBot.clone().normalize(), Math.max(0.1, dist - 0.3), this.player.body,
        (c) => this.tags.get(c.handle)?.kind === 'world');
      if (losHit) continue;
      nearest = bot;
      nearestDist = dist;
    }
    if (nearest) {
      const point = new THREE.Vector3(nearest.position.x, nearest.position.y + 0.3, nearest.position.z);
      this.emperorFx.asuraStrike(point);
      this.applyBotDamage(nearest, 120, point, false, '阿修羅降臨', false);
    }
  }

  // ── 特殊兵装: Mウルト発動ルーター(ゲージ全消費 + TTS/バナー告知) ──
  private activateExoticUlt(weaponId: string): void {
    if (this.ultCharge < 1) return;
    this.ultCharge = 0;
    this.ultReadyNotified = false;
    const origin = this.player.eyePosition.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(
      new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'),
    );
    const announce = (label: string): void => {
      this.announcements.push(label);
      this.sounds.announceStreak(label, this.settings.announcerVolume);
    };
    switch (weaponId) {
      case 'banjin-smg': {
        // 影分身・万刃繚乱: 4秒間0.4s毎に可視全敵へ150(updateBanjinKagemai)
        const kagemaiFeet = this.player.position;
        kagemaiFeet.y -= PLAYER_FEET_OFFSET;
        this.emperorFx.shadowStorm(kagemaiFeet, this.cameraForward().setY(0).normalize());
        this.emperorOverlay?.title('kagemai');
        this.sounds.banjinKagemaiSound();
        this.banjinKagemaiTimer = 4.0;
        this.banjinKagemaiDmgTimer = 0;
        announce('影分身・万刃繚乱');
        this.addShake(0.3);
        break;
      }
      case 'gekkou-bow': {
        // 月落とし: 照準点へ2秒後に着弾、30m圏5000(updateGekkouMoon)
        const aimHit = this.castRay(origin, dir, 200, this.player.body);
        const aimPt = origin.clone().addScaledVector(dir, aimHit ? hitToi(aimHit) : 100);
        const ground = groundBelow(this.physics, aimPt.x, aimPt.y + 2, aimPt.z);
        this.emperorFx.moondrop(new THREE.Vector3(aimPt.x, ground ?? aimPt.y, aimPt.z), 2.0, origin.distanceTo(aimPt));
        this.emperorOverlay?.title('tsukiotoshi');
        this.sounds.gekkouTsukiotoshiSound();
        this.gekkouMoonTimer = 2.0;
        this.gekkouMoonPos = aimPt;
        announce('月落とし');
        this.addShake(0.2);
        break;
      }
      case 'fujin-fan': {
        // 神風・天空舞: 全敵の足元に竜巻 + 1500 + 1.5sスタン
        const windFeet = this.player.position;
        windFeet.y -= PLAYER_FEET_OFFSET;
        this.emperorFx.shockwave(windFeet, 16, HUE.wind, false);
        this.emperorOverlay?.title('kamikaze');
        this.sounds.fujinKamikazeSound();
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          this.emperorFx.whirl(new THREE.Vector3(bot.position.x, bot.position.y - PLAYER_FEET_OFFSET, bot.position.z));
          const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
          this.applyBotDamage(bot, 1500, point, false, '神風・天空舞', false);
          this.botStunUntil.set(bot, Math.max(this.botStunUntil.get(bot) ?? 0, this.elapsed + 1.5));
        }
        announce('神風・天空舞');
        this.addShake(0.5);
        this.alertBots(80);
        break;
      }
      case 'gouen-musket': {
        // 業火滅世: 前方60m×幅20mの回廊に2000 + 延焼床
        this.emperorOverlay?.title('gouka');
        this.sounds.gouenMesseSound();
        const fwdH = new THREE.Vector3(dir.x, 0, dir.z).normalize();
        const right = new THREE.Vector3().crossVectors(fwdH, new THREE.Vector3(0, 1, 0)).normalize();
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          const toBot = new THREE.Vector3(bot.position.x - origin.x, 0, bot.position.z - origin.z);
          const along = fwdH.dot(toBot);
          if (along < 0 || along > 60) continue;
          if (Math.abs(right.dot(toBot)) > 10) continue;
          const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
          this.applyBotDamage(bot, 2000, point, false, '業火滅世', false);
        }
        // 回廊に沿って延焼床(足元高さ)
        const foot = this.player.position.clone();
        foot.y -= PLAYER_FEET_OFFSET;
        // V37修正: 第1パッチを12mから(半径8.4mの判定内に術者が入り自己延焼していた)
        this.emperorFx.inferno(foot, fwdH, right);
        for (let d = 12; d <= 60; d += 12) {
          this.firePatches.push({
            pos: foot.clone().addScaledVector(fwdH, d),
            radius: 8,
            until: this.elapsed + 4,
            tickIn: 0,
            crackleIn: 0,
          });
        }
        announce('業火滅世');
        this.addShake(0.5);
        this.alertBots(80);
        break;
      }
      case 'tenrai-staff': {
        // 神鳴八雷: 全敵の頭上へ落雷、各2500
        const positions: THREE.Vector3[] = [];
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          positions.push(bot.position.clone());
        }
        positions.slice(0, 16).forEach((at, i) => {
          this.emperorFx.strike(new THREE.Vector3(at.x, at.y - PLAYER_FEET_OFFSET, at.z), 5, 'raitei', i * 0.045, 46);
        });
        this.emperorOverlay?.title('hachirai');
        this.sounds.tenraiHachiraiSound();
        for (const bot of this.bots) {
          if (!bot.alive || bot.team === PLAYER_TEAM) continue;
          const point = new THREE.Vector3(bot.position.x, bot.position.y + 0.3, bot.position.z);
          this.applyBotDamage(bot, 2500, point, false, '神鳴八雷', false);
        }
        announce('神鳴八雷');
        this.addShake(0.6);
        this.alertBots(80);
        break;
      }
      case 'shinkirou-sniper': {
        // 虚像世界: 6秒間 敵全体速度×0.1スロー + 自ダメージ×1.5バフ
        const mirageFeet = this.player.position;
        mirageFeet.y -= PLAYER_FEET_OFFSET;
        this.emperorFx.mirage(mirageFeet, this.cameraForward().setY(0).normalize());
        this.emperorOverlay?.title('kyozou');
        this.sounds.shinkirouKyozouSound();
        this.shinkirouKyozouTimer = 6.0;
        this.exoticDamageBoost = 1.5;
        announce('虚像世界');
        this.addShake(0.25);
        break;
      }
      case 'shura-lmg': {
        // 阿修羅降臨: 5秒間0.15s毎に最寄り可視敵へ自動120 + 移動+30%
        const asuraFeet = this.player.position;
        asuraFeet.y -= PLAYER_FEET_OFFSET;
        this.emperorFx.asura(asuraFeet, this.cameraForward().setY(0).normalize());
        this.emperorOverlay?.title('asura');
        this.sounds.shuraKourinSound();
        this.shuraKourinTimer = 5.0;
        this.shuraKourinDmgTimer = 0;
        announce('阿修羅降臨');
        this.addShake(0.3);
        break;
      }
    }
  }
}

// 線分abと点pの最短距離
function segmentDistance(a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3): number {
  const ab = b.clone().sub(a);
  const lengthSq = ab.lengthSq();
  if (lengthSq < 1e-9) return a.distanceTo(p);
  const t = THREE.MathUtils.clamp(p.clone().sub(a).dot(ab) / lengthSq, 0, 1);
  return a.clone().addScaledVector(ab, t).distanceTo(p);
}
