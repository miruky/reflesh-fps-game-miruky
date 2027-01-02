import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BladeFx } from './emperor/view-fx';
import type { ModelKey, WeaponDef } from '../game/weapons';
import { classDefault, OPTIC_SPECS, resolveOpticId } from '../game/optics';
// R58: シルエット型 + SHAPE_SPECS + painter toolkit を weapon-shapes/ へ分割(Phase C 並列衝突ゼロ化)。
// viewmodel は SHAPE_SPECS を保持せず import で解決する(値・座標は不変=視覚不変)。
import {
  SHAPE_SPECS,
  SHAPE_PAINTERS,
  chamferBox,
  col,
  setColor,
  PAL,
  type Silhouette,
  type DetailSpec,
  type ShadeMode,
  type PainterCtx,
  type Movable,
  stripUv,
} from './weapon-shapes';
// 旧 viewmodel.ts で定義していたシルエット型の再export(既存 import 互換維持)。
export type {
  Silhouette,
  ScopeSpec,
  DetailSpec,
  ShadeMode,
  FeedKind,
  HandguardKind,
  StockKind,
  MuzzleDevice,
  AccentBand,
} from './weapon-shapes';
import {
  CAMO_VISUALS,
  equippedCamoFor,
  isKnownCamoId,
  type CamoId,
  type CamoVisual,
} from '../game/camo';
import { loadProfile } from '../core/profile';
import {
  ARROW_X, ARROW_Y, BOW_Z, FAN_RADIUS, FAN_RIBS, bowLimbGeometry, fanAngle, fanLeafGeometry, layoutBow, layoutFan,
} from './exotic-layout';
import { CYLINDER_SWING, FirstPersonHands, handParents, planHands, type HandPlan } from './hands/first-person-hands';
import type { ReadyPlan } from './hands/hand-ready';
import { releaseHandResources, getHandMaterial } from './hands/hand-mesh';
import { layKunai } from './hands/hand-grips';
import { applyGunFill, applyGunSurface, BARREL_HEAT } from './fx/gun-surface';
import { bevelBox, latheZ, prismX, rodZ } from './weapon-shapes/solids';
import { decorateSides, decorateTop, type DecorColors, type DecorSpec } from './weapon-shapes/detail';
import { MuzzleFlash } from './fx/muzzle-flash';
import { GunMotion, type GunMotionInput } from './gun-motion';
import { gunModel } from './gun-assets';
import { assembleBakedGun, type BakedOptic } from './baked-gun';
import { assembleExotic, darkEdgeGeometry, isExoticShape, thrownGeometry } from './exotic-body';
import { DARK_STROKES, ExoticMotion, KUNAI_STROKES, orbGlowGeometry, Swing, SwingRibbon } from './exotic-motion';
import { applyBakedSurface, BakedGunMaterial, GUN_GLOW } from './fx/gun-baked';
import type { GrenadeKind } from '../game/grenades';

const HIP_POSITION = new THREE.Vector3(0.24, -0.22, -0.5);
// ADS 収束座標。X/Z は全武器共通、Y は武器ごとに resolveSightY で動的算出する
// (各銃のサイト=ビード/アイアン/レフレックス/スコープ をカメラ空間 Y=0 の射線へ載せる)。
const ADS_X = 0;
const ADS_Z = -0.42;
// R53-W1 F1/F2: 据え撃ちブレースポーズ(ADS収束を中央でなく右下オフセットへ差し替える)。
// 対象は resolveSightY=0(中央射線基準)かつ「大型シルエット+ADSで精度が変わらない
// (spreadAdsDeg≒spreadHipDeg / adsFovScale=1)」武器 = 修羅(minigun)/風神扇(war-fan)。
// 通常の (ADS_X, -resolveSightY, ADS_Z) へ収束させると、この2形状は前面ジオメトリが
// カメラ光軸へ完全に一致し、しかもバレルクラスタ/扇骨がカメラのごく至近(数cm〜十数cm)
// まで迫るため画面のほぼ全域を覆う(実測: 修羅の後端リング(半径0.157m)は現状の
// ADS収束だとカメラ空間 z≈-0.068 まで迫り角半径69°=画面全域を覆う)。
// このブレース値 (0.30,-0.30,-0.30) は実ジオメトリを角度計算で検証済み:
//   修羅   : 後端リング/グリップはカメラ背面(near-plane超)へ抜けて非描画。前端リング
//            の画面中心からの最近接距離は約11.2°(腰だめ時の前端リング5.8°より広い)。
//   風神扇 : 要(ピボット)含む全リブが画面中心から26°以上。腰だめの前端相当(9.0°)を上回る。
// resolveSightY はどちらも 0 のまま不変(サイト契約は据え置き)。adsProgress の値自体も
// 不変のため、阿修羅連撃などのチャージ判定(adsProgress>0.3 && fireDown)には無関係。
const BRACE_ADS_TARGET = new THREE.Vector3(0.30, -0.30, -0.30);
const LOWERED_OFFSET = -0.35;
/** 作り置きの火縄銃の火皿 */
const PAN = [0.0262, 0.021, -0.012] as const;
// 銃身・マズルの基準高さ(全シルエット共通)。トレーサー原点もこの高さに乗る
const BARREL_Y = 0.012;
// R51: アイアンサイト微調整(ユーザー要望「ドットをもう少し浮かせて」)。
// IRON_POST_Y = post機(fixed/flip/ghost)の狙点Y(旧0.062→新0.075)。
// BEAD_FLOAT = bead機(SG/musket)の狙点Y上乗せ量(旧beadY式に一律加算)。
// 両定数は buildGunBody(実ジオメトリ)と resolveSightY(契約値)の双方で参照し、
// ドリフトを構造的に防ぐ(どちらか片方だけ変更すると照準がズレるため)。
const IRON_POST_Y = 0.075;
const BEAD_FLOAT = 0.008;
// R59: 火縄銃のビード狙点Y。旧式(BARREL_Y+0.020*0.6+BEAD_FLOAT=0.032)はレシーバ(火挟座)実上端
// 0.041(chamferBox は bevel 分外へ拡張: h0.072+2*0.005)より低く、射線コリドーが自分のレシーバを
// 貫通していた(全レイ遮蔽の実測)。レシーバ実上端+余裕へ持ち上げる。buildGunBody(musket 早期分岐の
// 焼きビード)と resolveSightY(musket 短絡)の両方がこの定数を参照=ドリフト構造排除。
const MUSKET_BEAD_Y = 0.05;
// R58 サイト位置を動かす外装の狙点Y(単一真実源)。キャリーハンドル内蔵アイアンは
// レシーバより高い位置に狙点が来る(FAMAS/SG-512)。buildGunBody(焼きドットY)と
// resolveSightY(ADS収束契約値)が同じ CARRY_HANDLE_SIGHT_Y / sightYOverride を参照して
// ドリフトを構造的に排除する。Phase B は carryHandle を立てる武器が無いので dormant(従来値のまま)。
const CARRY_HANDLE_SIGHT_Y = 0.116;
// R57⑧: 全光学サイト(reflex/holo/rmr/pico/canted/delta/hybrid)のレティクルドットを、
// アイアンの浮遊マイクロドット(SphereGeometry r0.0021 ≒ 視覚直径0.0042)と同格の極小プレーン
// ドットへ統一する共有定数。旧値は housing ごとに 0.008〜0.012 とバラつき、かつアイアンより
// 大きく視界を塞いでいた(ユーザー: 「アイアンの小ドットが最強・全サイトそれに揃えて」)。
// 加算(reflexDot)材だが小径・低エネルギーなので bloom閾値0.9 を超えない(むしろ縮小で減少)。
const OPTIC_DOT_SIZE = 0.0046;
/** 照準の点が、照準器の真ん中から動いてよい幅(m)。機械式照準の点は支えが無いので狭くする */
const IRON_DOT_REACH = 0.007;

// マズルフラッシュは銃口のごく近くに置くため、高金属度・低粗さのダイヤ迷彩へ
// PointLight が直撃すると、鏡面反射 + 加算フラッシュ + Bloom が同時に増幅される。
// 迷彩本体の質感を落とさず「発砲している瞬間」だけ光量を制御する単一真実源。
// 標準値は従来と完全同値。ダイヤだけ光エネルギーを大幅に下げつつ、短く小さい
// フラッシュを残して射撃フィードバック自体は失わない。
export interface MuzzleFlashProfile {
  readonly hipDurationS: number;
  readonly scopedDurationS: number;
  readonly lightIntensity: number;
  readonly meshOpacity: number;
  readonly meshScale: number;
}

const STANDARD_MUZZLE_FLASH: MuzzleFlashProfile = Object.freeze({
  hipDurationS: 0.045,
  scopedDurationS: 0.03,
  lightIntensity: 5.5,
  meshOpacity: 1,
  meshScale: 1.0,
});

const DIAMOND_MUZZLE_FLASH: MuzzleFlashProfile = Object.freeze({
  hipDurationS: 0.026,
  scopedDurationS: 0.018,
  lightIntensity: 0.45,
  meshOpacity: 0.32,
  meshScale: 0.68,
});

export function resolveMuzzleFlashProfile(camo: CamoId | null): MuzzleFlashProfile {
  return camo === 'diamond' ? DIAMOND_MUZZLE_FLASH : STANDARD_MUZZLE_FLASH;
}

// classDefault は optics.ts の単一真実源から import(shape 解決を viewmodel/match/optics で共有)。

// R58: 3Dモデリング用の細粒度キー解決。modelKey(実在武器ごと)優先→shape(粗粒度)→クラス既定。
// resolveDetail は依然 def.shape(粗粒度)基準=視覚不変。SHAPE_SPECS/SHAPE_PAINTERS だけがこの
// 細粒度キーで引かれる(Phase B は逐語コピー=同一寸法、Phase C が固有シルエットへ改修)。
export function resolveModelKey(def: WeaponDef): ModelKey {
  return def.modelKey ?? def.shape ?? classDefault(def.class);
}

// def から行を引く。Record<Union,V> 索引なので noUncheckedIndexedAccess でも undefined にならない。
function resolveSilhouette(def: WeaponDef): Silhouette {
  return SHAPE_SPECS[resolveModelKey(def)];
}

// R58 F1: 一体型サプレッサ機(MP5SD 等)か。armory の muzzle スロットゲートが参照し、サプ/コンペを
// 選択肢から除去/無効化する(装着効果ゼロ・射程ペナルティだけ乗るトラップ + 造形二重化を防ぐ)。
export function weaponHasIntegralSuppressor(def: WeaponDef): boolean {
  return resolveSilhouette(def).integralSuppressor === true;
}

// シルエット行(寸法)から「造形ディテール」を導出する純関数。Silhouette の optional
// 上書きがあれば優先し、無ければクラス/形状から決める。既存17行を1文字も触らずに
// 新ディテールが乗る(後方互換)。enum を増やさず bool/既存enumで表現しswitch改修を避ける。

function resolveDetail(sil: Silhouette, def: WeaponDef): DetailSpec {
  const cls = def.class;
  const shape = def.shape ?? classDefault(cls);
  const isPistolShape = shape === 'pistol' || shape === 'machine-pistol' || shape === 'revolver';
  // アッパー/ロア分割シームを持つ系統(AR/精密/LMG/BR)
  const split = cls === 'ar' || cls === 'sniper' || cls === 'marksman' || cls === 'lmg' || cls === 'br';
  const ejectionPort = sil.ejectionPort ?? (!isPistolShape && !sil.cylinder && sil.feed !== 'none');
  const charging: DetailSpec['charging'] =
    sil.chargingHandle ??
    (sil.boltHandle
      ? 'side'
      : cls === 'ar' || cls === 'br'
        ? 'rear'
        : cls === 'smg' && shape !== 'pdw'
          ? 'side'
          : 'none');
  const railTop: DetailSpec['railTop'] =
    // R58 フレーム: 上部パンマグ(DP-28)は天面レールと干渉するためレール無しを強制(未使用時は従来通り)。
    sil.topMag === 'pan'
      ? 'none'
      : sil.railTop ??
        (sil.scope
          ? 'short'
          : sil.handguard === 'rail' || cls === 'ar' || cls === 'lmg'
            ? 'full'
            : cls === 'smg' || cls === 'br'
              ? 'short'
              : 'none');
  const iron: DetailSpec['iron'] =
    sil.ironSight ??
    (shape === 'shotgun-double'
      ? 'bead'
      : shape === 'shotgun-pump'
        ? 'bead'
        : shape === 'shotgun-auto'
          ? 'ghost'
          : sil.scope
            ? 'none'
            : cls === 'ar' || cls === 'lmg'
              ? 'flip'
              : cls === 'pistol'
                ? 'fixed'
                : 'fixed');
  const grip: DetailSpec['grip'] =
    sil.gripStyle ??
    (shape === 'revolver'
      ? 'wood'
      : shape === 'shotgun-double'
        ? 'wood'
        : cls === 'pistol'
          ? 'pistol'
          : cls === 'smg'
            ? 'smg'
            : 'ar');
  const barrelProfile: DetailSpec['barrelProfile'] =
    sil.barrelProfile ??
    (shape === 'dsr-bp'
      ? 'shroud'
      : cls === 'sniper' || cls === 'marksman'
        ? 'fluted'
        : cls === 'lmg'
          ? 'heavy'
          : 'plain');
  const ventSlots = sil.ventSlots ?? (shape === 'dsr-bp' ? 4 : cls === 'lmg' ? 5 : 0);
  return {
    receiverStyle: sil.receiverStyle ?? (split ? 'split' : 'mono'),
    ejectionPort,
    charging,
    railTop,
    iron,
    grip,
    barrelProfile,
    slide: sil.slide ?? (shape === 'pistol' || shape === 'machine-pistol'),
    hammer: sil.hammer ?? (shape === 'revolver' || shape === 'shotgun-double'),
    ventSlots,
    brassDeflector: ejectionPort && cls !== 'shotgun',
    accentEmissive: sil.accentEmissive ?? true,
  };
}

// R59 SIGHT-CORE: 非 ar/lmg シルエット行(shotgun/smg/pistol .ts は並行担当のため本ラウンドでは
// 行編集不可)への暫定 sightY 上書きテーブル。painter 造形が既定狙点の射線コリドー
// (|x|<0.006, |y-sightY|<0.006, 眼→バレル前端)を塞ぐ機を「遮蔽物の上から覗く」高さへ持ち上げる。
// 実測遮蔽(コリドー全数検証):
//   shotgun-auto  (AA-12/fukurou) 低平トップハンドル barTop=0.105 → 0.112
//   shotgun-double(USAS/raijin)   三角キャリングハンドル+照門塊 top=0.1445 → 0.152
//   smg-uzi       (Uzi/mozu)      トップカバー後照星ガード top≈0.0705 → 0.08
//   pistol-cz75   (CZ75/kawasemi) 露出スパーハンマー・パッド top≈0.095 → 0.104
// 将来 MODEL-FLOAT のシルエット行が空いたら各 .ts の Silhouette.sightY へ移設する(挙動同一)。
const MODEL_SIGHT_Y: Partial<Record<ModelKey, number>> = {
  'shotgun-auto': 0.112,
  'shotgun-double': 0.152,
  'smg-uzi': 0.08,
  'pistol-cz75': 0.104,
};

// R58 フレーム: サイト位置を動かす外装(キャリーハンドル等)の狙点Yオーバーライド。
// buildGunBody(焼きドット/耳/装着光学ハウジングY)と resolveSightY(契約値)が同一関数を参照=
// ドリフト構造排除。未指定は null を返し、従来のアイアン/ビードYが使われる。
// R59 優先順位: Silhouette.sightY(データ駆動) > MODEL_SIGHT_Y(暫定テーブル) > carryHandle 既定。
// carryHandle 機(FAMAS/SG550)は R59 で sil.sightY=0.152 を明示(ハンドル上端 0.144 の上から覗く。
// 旧 0.116 はハンドルトンネル内=「サイト見づらすぎ」のユーザー報告を受けた持ち上げ)。
export function sightYOverride(sil: Silhouette, modelKey?: ModelKey): number | null {
  if (sil.sightY !== undefined) return sil.sightY;
  if (modelKey !== undefined) {
    const v = MODEL_SIGHT_Y[modelKey];
    if (v !== undefined) return v;
  }
  if (sil.carryHandle && sil.carryHandle !== 'none') return CARRY_HANDLE_SIGHT_Y;
  return null;
}

function assertNever(x: never): never {
  throw new Error(`unexpected variant: ${String(x)}`);
}

// ── 共有マテリアル(頂点カラー系統) ─────────────────────────────────────
// バケツ方式: 系統ごとに1マテリアルへ merge するため、アルベドは頂点カラーで焼く。
// metalVC/polishVC/polyVC/glassThin/glassScope/reflexDot は全銃で1度だけ生成(userData.shared=true)。
// accent は emissive 帯用に tracerColor ごとにキャッシュ。腕・手は銃と明確に分離した多材質。
// 銃はカメラ近接(near 0.05)なので envMapIntensity/emissiveIntensity を抑えて近接Bloomハロを回避。
// ③透過根治: レンズは depthWrite:false の薄透過材へ分割。glassThin=レフレックス開口レンズ
// (ほぼ素通し)、glassScope=倍率スコープ管(やや色付き)。両 DoubleSide で覗き方向不問。
interface SharedMats {
  metalVC: THREE.MeshStandardMaterial; // レシーバ/バレル/レール/greeble(艶消し鋼)
  polishVC: THREE.MeshStandardMaterial; // ボルト/光学リング/銃口crown/シリンダ(研磨鋼)
  polyVC: THREE.MeshStandardMaterial; // ポリマー/木部/グリップ
  glassThin: THREE.MeshBasicMaterial; // 素通しレンズ(reflex/holo/rmr 等・透過・merge除外)
  glassScope: THREE.MeshStandardMaterial; // スコープ管レンズ(倍率・透過・merge除外)
  reflexDot: THREE.MeshBasicMaterial; // 赤ドット(加算・merge除外)
}
function vcMat(metalness: number, roughness: number, kind: 'metal' | 'poly' = 'metal'): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness,
    roughness,
    envMapIntensity: 0.3,
  });
  applyGunSurface(m, kind);
  m.userData.shared = true;
  return m;
}

let sharedMats: SharedMats | null = null;
const accentCache = new Map<number, THREE.MeshStandardMaterial>();

/** 丸い芯と、淡いにじみ */
function roundDotTexture(): THREE.DataTexture {
  const n = 32;
  const px = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i += 1) {
    const r = Math.hypot((i % n) + 0.5 - n / 2, Math.floor(i / n) + 0.5 - n / 2) / (n / 2);
    const core = 1 - THREE.MathUtils.smoothstep(r, 0.5, 0.66);
    const halo = Math.max(0, 1 - r) * 0.5;
    px.fill(255, i * 4, i * 4 + 3);
    px[i * 4 + 3] = Math.round(255 * Math.min(1, core + halo));
  }
  const texture = new THREE.DataTexture(px, n, n);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** 全部の銃と手で使い回す材質。シェーダーを先に作るための一覧で、捨ててはいけない */
export function sharedViewMaterials(): THREE.Material[] {
  return [...Object.values(getShared()), getHandMaterial()];
}

function getShared(): SharedMats {
  if (!sharedMats) {
    // 素通しレンズ: depthWrite:false でレンズ越しの背後ジオメトリを塞がない。ほぼ透明の
    // 薄い寒色ティント。DoubleSide で接眼/対物どちらから見ても描画する。
    const glassThin = new THREE.MeshBasicMaterial({
      color: 0x8fb8e0,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true, // 平面なので1回の描画で同じ絵になる
    });
    glassThin.userData.shared = true;
    // スコープ管レンズ: 素通しより濃いが depthWrite:false で背後を透かす。envMap を抑え
    // 近接Bloomハロを回避。color は arm hex(0x2b2e34/0x161820)と衝突させない(テスト保護)。
    const glassScope = new THREE.MeshStandardMaterial({
      color: 0x233348,
      roughness: 0.05,
      metalness: 0.4,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      envMapIntensity: 0.12,
      side: THREE.DoubleSide,
      forceSinglePass: true, // 平面なので1回の描画で同じ絵になる
    });
    glassScope.userData.shared = true;
    // R14: 全光学のドット印を赤・小型・高透過へ(旧: 水色0x7ad1ff/opacity0.68で大きく視界を塞いだ)。
    // 加算合成なので赤でも芯は明るく残るが、透過を上げて背後の標的を隠さない
    // Fix-2: opacity 0.55→0.72(暗ステージでの視認性向上)
    const reflexDot = new THREE.MeshBasicMaterial({
      color: 0xff2a1c,
      map: roundDotTexture(),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true, // 平面なので1回の描画で同じ絵になる
    });
    reflexDot.userData.shared = true;
    sharedMats = {
      metalVC: vcMat(0.55, 0.42),
      polishVC: vcMat(0.85, 0.26),
      polyVC: vcMat(0.0, 0.7, 'poly'),
      glassThin,
      glassScope,
      reflexDot,
    };
  }
  return sharedMats;
}

// ── R25 武器カモ(プロシージャル)────────────────────────────────────────
// 主要メタル/ポリマー材質(metalVC/polyVC)を、カモ定義(camo.ts)に基づく
// onBeforeCompile の軽量ノイズGLSLで置き換える。研磨(polish)/レンズ/発光帯は
// 素のまま残してコントラストを保つ。カモ材はカモIDごとに1枚をモジュールキャッシュし
// (userData.shared=true)、disposeShared で他の共有材と同時に解放する。
// 銃キャッシュのキーにカモIDが入るため、材の差し替え・復元は不要(元本を汚さない)。

// 全カモ材で共有する時刻uniform(ダークマター等の脈動アニメ用)。描画直前に
// mesh.onBeforeRender が進めるので、本編ViewModelとARMORYプレビューの両方で動く。
const CAMO_TIME = { value: 0 };
const tickCamoTime = (): void => {
  CAMO_TIME.value = performance.now() * 0.001;
};

function glslColor(hex: number): string {
  const c = new THREE.Color(hex);
  return `vec3(${c.r.toFixed(5)}, ${c.g.toFixed(5)}, ${c.b.toFixed(5)})`;
}

// パターン本体。camoCol(必須)と camoEmissiveMul(任意・既定1.0)を組み立てる。
// 色・周波数はGLSL定数として焼き込む(uniform管理不要・clone安全)。
function camoPatternGLSL(v: CamoVisual): string {
  const A = glslColor(v.colorA);
  const B = glslColor(v.colorB);
  const C = glslColor(v.colorC);
  const S = v.scale.toFixed(2);
  switch (v.pattern) {
    case 'blotch':
      // 迷彩斑: 2周波の値ノイズで主/副/差し色を島状に混ぜる
      return `
        float n1 = camoNoise(vCamoPos * ${S});
        float n2 = camoNoise(vCamoPos * ${S} * 2.63 + 17.3);
        vec3 camoCol = mix(${A}, ${B}, smoothstep(0.42, 0.58, n1));
        camoCol = mix(camoCol, ${C}, smoothstep(0.60, 0.74, n2));`;
    case 'stripe':
      // 縞(タイガー/ネオン): ノイズで歪ませたsin縞。縞側(B)を発光対象にする
      return `
        float w = vCamoPos.z * ${S} + (camoNoise(vCamoPos * ${S} * 0.9) - 0.5) * 2.4;
        float band = smoothstep(0.35, 0.65, 0.5 + 0.5 * sin(w * 6.2832));
        vec3 camoCol = mix(${A}, ${B}, band);
        float n2 = camoNoise(vCamoPos * ${S} * 2.1 + 31.7);
        camoCol = mix(camoCol, ${C}, smoothstep(0.66, 0.80, n2));
        camoEmissiveMul = band;`;
    case 'facet':
      // 結晶(jingai のひび割れ): セル状ファセット+氷白の稜線。面ごとに明度が割れる。
      // ※ダイヤは銀色スタッド専用パターンへ移行済み。facet は jingai 専用に残す。
      return `
        vec3 cell = floor(vCamoPos * ${S});
        float f = camoHash(cell);
        vec3 fr = fract(vCamoPos * ${S});
        float edge = smoothstep(0.0, 0.12, min(min(fr.x, fr.y), fr.z))
                   * smoothstep(0.0, 0.12, min(min(1.0 - fr.x, 1.0 - fr.y), 1.0 - fr.z));
        vec3 camoCol = mix(${C}, mix(${A}, ${B}, f), edge);
        camoEmissiveMul = 1.0 - 0.5 * edge;`;
    case 'diamond-stud':
      // 金の台座に、ブリリアントカットの石を六方に敷き詰める。面の向きは石ごとに計算し、
      // 中の照り返しは見る向きで変わる。石が数画素より小さくなる距離では、平らな白金へ溶かす。
      return `
        vec3 gemAn = abs(vCamoN);
        vec3 gemT = vec3(0.0, 0.0, 1.0);
        vec3 gemB = vec3(0.0, 1.0, 0.0);
        vec2 gemQ = vCamoPos.zy;
        float gemHi = max(gemAn.x, max(gemAn.y, gemAn.z));
        if (gemAn.x < gemHi) {
          if (gemAn.y >= gemHi) { gemB = vec3(1.0, 0.0, 0.0); gemQ = vCamoPos.zx; }
          else { gemT = vec3(1.0, 0.0, 0.0); gemQ = vCamoPos.xy; }
        }
        float gemPx = max(length(dFdx(vCamoPos)), length(dFdy(vCamoPos))) * ${S};
        camoGemDetail = 1.0 - smoothstep(0.17, 0.38, gemPx);
        gemQ *= ${S};
        const vec2 GEM_R = vec2(1.0, 1.7320508);
        vec2 gemA = mod(gemQ, GEM_R) - GEM_R * 0.5;
        vec2 gemC = mod(gemQ - GEM_R * 0.5, GEM_R) - GEM_R * 0.5;
        vec2 gemG = dot(gemA, gemA) < dot(gemC, gemC) ? gemA : gemC;
        float gemId = camoHash(vec3(floor((gemQ - gemG) * 2.0 + 0.5), 7.0));
        float gemD = length(gemG) / 0.475;
        float gemAa = gemPx * 1.4;
        // 石を並べるのは平らな面だけ。細い丸棒と面取りの帯は磨いた金にして、銃の輪郭を残す
        float gemBend = length(fwidth(vCamoN)) / max(length(fwidth(vCamoPos)), 1e-5);
        camoGemFlat = (1.0 - smoothstep(18.0, 34.0, gemBend)) * (1.0 - camoEdge);
        camoStudMask = 1.0 - smoothstep(1.0 - gemAa, 1.0 + gemAa, gemD);
        float gemTurn = atan(gemG.y, gemG.x) + gemId * 0.35;
        float gemMain = (floor(gemTurn * 1.2732395) + 0.5) * 0.7853982;
        float gemHalf = (floor(gemTurn * 2.5464791) + 0.5) * 0.3926991;
        float gemPav = (floor(gemTurn * 1.2732395 + 0.5)) * 0.7853982;
        float gemOct = gemD * cos(gemTurn - gemMain);
        float gemTable = 1.0 - step(0.50, gemOct);
        float gemRim = step(0.82, gemD) * (1.0 - gemTable);
        float gemTilt = mix(mix(0.58, 0.96, gemRim), 0.0, gemTable);
        float gemDir = mix(gemMain, gemHalf, gemRim) - gemId * 0.35;
        vec3 gemN = normalize(vCamoN);
        gemT = normalize(gemT - gemN * dot(gemT, gemN));
        gemB = normalize(gemB - gemN * dot(gemB, gemN) - gemT * dot(gemB, gemT));
        vec2 gemLean = vec2(camoHash(vec3(gemId * 91.0, 1.0, 3.0)), camoHash(vec3(gemId * 57.0, 5.0, 2.0))) * 0.16 - 0.08;
        camoGemN = normalize(gemN * cos(gemTilt) + (gemT * (cos(gemDir) + gemLean.x) + gemB * (sin(gemDir) + gemLean.y)) * max(sin(gemTilt), 0.25));
        // 石の底で跳ね返った光。色ごとに少しずらして、虹色の火を出す
        vec3 gemEye = normalize(normalize(vViewPosition) * normalMatrix);
        float gemDeep = gemPav - gemId * 0.35;
        vec3 gemBack = normalize(gemN * 0.72 + (gemT * cos(gemDeep) + gemB * sin(gemDeep)) * 0.69);
        vec3 gemRay = reflect(-gemEye, gemBack);
        float gemWave = dot(gemRay, vec3(5.3, 7.1, 6.2)) + gemId * 6.2832 + step(0.24, gemOct) * 1.9 + gemRim * 2.3;
        vec3 gemFire = pow(0.5 + 0.5 * sin(vec3(gemWave, gemWave + 0.26, gemWave + 0.52)), vec3(2.4));
        vec3 gemCol = ${C} * (0.95 + 1.5 * gemFire);
        vec3 gemFar = ${C} * (1.25 + 0.4 * camoNoise(vCamoPos * 31.0));
        vec3 gemGold = mix(${A}, ${B}, 0.5 + 0.3 * camoNoise(vCamoPos * 23.0 + 7.3));
        vec3 camoCol = mix(gemFar, mix(gemGold * 0.9, gemCol, camoStudMask), camoGemDetail);
        camoCol = mix(${B} * 1.5, camoCol, camoGemFlat);
        camoStudMask = mix(0.8, camoStudMask, camoGemDetail) * camoGemFlat;
        camoGlint = smoothstep(0.80, 1.0, gemFire.g) * camoStudMask * camoGemDetail;
        camoEmissiveMul = 0.0;`;
    case 'pulse':
      // 脈動(溶岩/ダークマター): 流動するノイズ脈+時間で明滅する発光(uCamoTime)
      return `
        float n1 = camoNoise(vCamoPos * ${S} + vec3(0.0, 0.0, uCamoTime * 0.15));
        float vein = 1.0 - smoothstep(0.04, 0.16, abs(n1 - 0.5));
        float n2 = camoNoise(vCamoPos * ${S} * 2.2 + 11.1);
        vec3 camoCol = mix(${A}, ${B}, vein);
        camoCol = mix(camoCol, ${C}, vein * smoothstep(0.5, 0.8, n2));
        camoEmissiveMul = vein * (0.55 + 0.45 * sin(uCamoTime * 2.4 + n2 * 6.2832));`;
    case 'void':
      // 黒帝系ダークマター。明るい紫の面を作らず、黒曜石母材の内部に細い裂け目だけを流す。
      return `
        float voidFlow = camoNoise(vCamoPos * ${S} + vec3(0.0, uCamoTime * 0.08, uCamoTime * 0.12));
        float voidRift = 1.0 - smoothstep(0.018, 0.095, abs(voidFlow - 0.5));
        float voidGrain = camoNoise(vCamoPos * ${S} * 2.7 + vec3(13.7, 4.1, uCamoTime * -0.05));
        float voidCore = voidRift * smoothstep(0.72, 0.94, voidGrain);
        vec3 camoCol = mix(${A}, ${B}, 0.16 + voidGrain * 0.24 + voidRift * 0.34);
        camoCol = mix(camoCol, ${C}, voidCore * 0.42);
        camoEmissiveMul = voidRift * (0.12 + voidCore * 0.34);`;
    case 'solid':
      // 単色(ゴールド): 微ノイズの色むら+まれなハイライト班のみ
      return `
        float n1 = camoNoise(vCamoPos * ${S});
        vec3 camoCol = mix(${A}, ${B}, n1 * 0.35);
        camoCol = mix(camoCol, ${C}, smoothstep(0.78, 0.96, camoNoise(vCamoPos * ${S} * 1.7 + 5.0)));`;
    case 'circuit':
      // 回路脈(R53-W2 PaP鍛神 pap1/pap3): 二重ノイズの発光脈を暗基板に通す。時間非依存
      // (静的)。交点(vein1*vein2)をハイライト色Cで明るくし「基板ジャンクション」感を出す
      return `
        float n1 = camoNoise(vCamoPos * ${S});
        float vein1 = 1.0 - smoothstep(0.02, 0.09, abs(n1 - 0.5));
        float n2 = camoNoise(vCamoPos * ${S} * 1.7 + 23.1);
        float vein2 = 1.0 - smoothstep(0.02, 0.08, abs(n2 - 0.5));
        vec3 camoCol = mix(${A}, ${B}, clamp(vein1 + vein2 * 0.7, 0.0, 1.0));
        camoCol = mix(camoCol, ${C}, vein1 * vein2);
        camoEmissiveMul = clamp(vein1 * 0.85 + vein2 * 0.5, 0.0, 1.0);`;
    default:
      return 'vec3 camoCol = diffuseColor.rgb;';
  }
}

// 石の芯の瞬き。周りが受けている光の量に掛けるので、暗い所で石だけが光ることはない
function camoSparkleGLSL(sparkle: number): string {
  return `
{
  float gemLit = dot(reflectedLight.directDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular + reflectedLight.indirectDiffuse, vec3(0.34));
  reflectedLight.directSpecular += vec3(1.0, 0.97, 0.92) * camoGlint * min(gemLit, 0.9) * ${(sparkle * 9).toFixed(3)};
}`;
}

// 頂点カラーで焼いた擬似AO(下暗上明)を保ったままアルベドをカモ柄へ差し替える。
// 位置は銃ローカル(vCamoPos)なので柄は武器に固定され、決定論で再現される。
function camoShaderPatch(
  shader: { uniforms: Record<string, { value: unknown }>; vertexShader: string; fragmentShader: string },
  v: CamoVisual,
): void {
  shader.uniforms.uCamoTime = CAMO_TIME;
  const sparkle = v.sparkle ?? 0;
  const studSurface = v.pattern === 'diamond-stud';
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>\nvarying vec3 vCamoPos;${studSurface ? '\nvarying vec3 vCamoN;' : ''}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\nvCamoPos = position;${studSurface ? '\nvCamoN = normal;' : ''}`);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
varying vec3 vCamoPos;
uniform float uCamoTime;
float camoEmissiveMul = 1.0;
float camoPaint = 1.0;
${studSurface ? `uniform mat3 normalMatrix;
varying vec3 vCamoN;
float camoStudMask = 0.0;
float camoGemDetail = 0.0;
float camoGemFlat = 0.0;
float camoEdge = 0.0;
float camoGlint = 0.0;
vec3 camoGemN = vec3(0.0, 0.0, 1.0);` : ''}
float camoHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float camoNoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = camoHash(i);
  float n100 = camoHash(i + vec3(1.0, 0.0, 0.0));
  float n010 = camoHash(i + vec3(0.0, 1.0, 0.0));
  float n110 = camoHash(i + vec3(1.0, 1.0, 0.0));
  float n001 = camoHash(i + vec3(0.0, 0.0, 1.0));
  float n101 = camoHash(i + vec3(1.0, 0.0, 1.0));
  float n011 = camoHash(i + vec3(0.0, 1.0, 1.0));
  float n111 = camoHash(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z);
}`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
{
${camoPatternGLSL(v)}
  float camoLum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
  float camoShade = clamp(camoLum * 3.6, 0.35, 1.3);
  diffuseColor.rgb = camoCol * camoShade;${studSurface ? `
  // 晴天・マズルフラッシュ・HDR環境反射が重なってもアルベドが白へ飽和しない最終安全弁。
  // 鏡面ハイライトはroughness/metalness側に残るため、立体的な銀スタッドは失わない。
  diffuseColor.rgb = min(diffuseColor.rgb, vec3(0.68));` : ''}
}`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
totalEmissiveRadiance *= camoEmissiveMul;`,
    );
  if (studSurface) {
    // 面ごとの向きで映り込みを割る。石は鏡に近く、台座の金はやや粗い
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\nnormal = normalize(mix(normal, normalize(normalMatrix * camoGemN) * faceDirection, 0.8 * camoStudMask * camoGemDetail));',
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, mix(0.22, mix(0.30, mix(0.30, 0.12, camoStudMask), camoGemDetail), camoGemFlat), camoPaint);',
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.92, camoPaint);',
      )
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>${camoSparkleGLSL(sparkle)}`);
  }
}

// clone しても柄が生き残るカモ材。WeaponPreview は setWeapon 時に material.clone() で
// プレビュー専用複製を作るため、Material.copy が運ばない onBeforeCompile を
// clone() のオーバーライドで再構成する。customProgramCacheKey でプログラムを
// カモIDごとに分離(同一シェーダ文字列は three が自動共有)。
export class CamoStandardMaterial extends THREE.MeshStandardMaterial {
  readonly camoVisualId: CamoId;

  constructor(visual: CamoVisual, base?: THREE.MeshStandardMaterial, readonly baked = false) {
    super();
    if (base) this.copy(base);
    this.camoVisualId = visual.id;
    this.vertexColors = !baked;
    this.metalness = visual.metalness;
    this.roughness = visual.roughness;
    this.emissive = new THREE.Color(visual.emissive);
    this.emissiveIntensity = visual.emissiveIntensity;
    // R55: diamond等の「鏡面ギラつき」カモのみ envMapIntensity を引き上げる。未指定なら
    // base(metalVC, 0.3)からの継承をそのまま使う=他の全カモは無変更
    if (visual.envMapIntensity !== undefined) this.envMapIntensity = visual.envMapIntensity;
    this.onBeforeCompile = (shader) => {
      if (baked) {
        // 表面の下地を先に作り、その上へ迷彩を塗る
        camoShaderPatch(shader, visual);
        applyBakedSurface(shader, true);
        return;
      }
      camoShaderPatch(shader, visual);
      applyGunFill(shader);
    };
  }

  override clone(): this {
    return new CamoStandardMaterial(CAMO_VISUALS[this.camoVisualId], this, this.baked) as this;
  }

  override customProgramCacheKey(): string {
    return `camo:${this.camoVisualId}${this.baked ? ':baked' : ''}`;
  }
}

// カモIDごとに1枚だけ生成してモジュール共有(disposeSharedで解放)。
// メタル/ポリマー両バケツが同じ材を使う(質感はカモ定義側が決める)。
const camoMatCache = new Map<string, CamoStandardMaterial>();

function getCamoMaterial(camoId: CamoId, baked = false): CamoStandardMaterial {
  const key = baked ? `${camoId}:baked` : camoId;
  let m = camoMatCache.get(key);
  if (!m) {
    m = new CamoStandardMaterial(CAMO_VISUALS[camoId], getShared().metalVC, baked);
    m.userData.shared = true;
    camoMatCache.set(key, m);
  }
  return m;
}

let bakedMat: BakedGunMaterial | null = null;
function getBakedMaterial(): BakedGunMaterial {
  if (!bakedMat) {
    bakedMat = new BakedGunMaterial();
    bakedMat.userData.shared = true;
  }
  return bakedMat;
}

// プロファイルから装備カモを解決する(未解除・不正は camo.ts が null に落とす)。
// localStorage の無い環境(テスト/SSR)でも安全に null を返す。
function resolveEquippedCamo(weaponId: string): CamoId | null {
  try {
    return equippedCamoFor(weaponId, loadProfile());
  } catch {
    return null;
  }
}

// 弾色の目印。光りすぎると玩具に見えるので、塗料が少し光るくらいにする
const ACCENT_GLOW = 0.16;
function getAccent(color: number): THREE.MeshStandardMaterial {
  let m = accentCache.get(color);
  if (!m) {
    m = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: ACCENT_GLOW,
      roughness: 0.5,
      metalness: 0.1,
      envMapIntensity: 0.3,
    });
    m.userData.shared = true;
    accentCache.set(color, m);
  }
  return m;
}

// 共有シングルトン+accentキャッシュを一度だけ解放(二重freeなし・冪等)。
function disposeShared(): void {
  if (sharedMats) {
    sharedMats.metalVC.dispose();
    sharedMats.polishVC.dispose();
    sharedMats.polyVC.dispose();
    sharedMats.glassThin.dispose();
    sharedMats.glassScope.dispose();
    sharedMats.reflexDot.map?.dispose();
    sharedMats.reflexDot.dispose();
    sharedMats = null;
  }
  bakedMat?.dispose();
  bakedMat = null;
  for (const m of accentCache.values()) m.dispose();
  accentCache.clear();
  for (const m of camoMatCache.values()) m.dispose();
  camoMatCache.clear();
}

// 和弓: 弓は前、弦は射手側。つがえた矢の筈(z≈-0.035)が弦に触れる位置で決める。

// ── ジオメトリ toolkit(頂点カラーを焼く) ───────────────────────────────
// gun ローカル座標系: -Z が前方、BARREL_Y が銃身中心高さ。
// 稲妻の帯を目へ向ける計算の使い回し
const _bbAxis = new THREE.Vector3(0, 0, 1);
const _bbSide = new THREE.Vector3();
const _bbEye = new THREE.Vector3();
const _bbBasis = new THREE.Matrix4();
// ── 銃本体ビルダ(ARMORY 3Dプレビューと共用) ──────────────────────────
// 一人称腕(sleeve/glove)は含めない、純粋な銃メッシュ + トレーサー原点muzzle。
// camoId: 省略(undefined)=プロファイルの装備カモを自動解決(ARMORYプレビューも
// これで反映される)、null=カモなし、CamoId=明示適用。
export function buildGunBody(
  def: WeaponDef,
  camoId?: string | null,
): { gun: THREE.Group; muzzle: THREE.Object3D } {
  const baked = buildBakedGun(def, camoId);
  if (baked) return baked;
  const gun = new THREE.Group();

  // 素手(id/shape='fists')は「クナイ(ニンジャ・ダガー)」を握る。銃は描かず、
  // 細身の刃+切先+鍔+柄(柄巻き)+柄頭リングを低ポリ+頂点カラーで組む。
  // FPVの腕は ViewModel.buildGun 側が右手グリップとして追加する。
  // resolveSightY('fists')=0 契約は不変。右クリック時も刃は射線の右下へ残し、
  // 画面中央を腕や刃で塞がない。
  // 早期分岐は merge toolkit を通さず(近接は1体描画なので寛容)。
  if (def.shape === 'fists') {
    const { metalVC } = getShared();
    const accent = getAccent(def.tracerColor); // 刃紋/柄巻きの発光帯(tracerColor)
    const C_DARK  = 0x181c22; // 峰・鍔の漆黒
    const C_GRIP  = 0x0e1014; // 柄(最暗)
    const blade = new THREE.Group();
    // steel=頂点カラー鋼、glow=accent発光(頂点カラー不要)
    // bladeCore=true のメッシュは黒帝モード中に setKunaiDarkMode が非表示にし、黒刀に差し替える
    const steel = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      color: number,
      shade: ShadeMode,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      bladeCore = false,
    ): void => {
      setColor(geo, col(color), shade);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.castShadow = false;
      if (bladeCore) m.userData.kunaiBladeCore = true;
      blade.add(m);
    };
    const glow = (
      geo: THREE.BufferGeometry,
      px: number,
      py: number,
      pz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      kunaiGlow = false,
    ): void => {
      const m = new THREE.Mesh(geo, accent);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.castShadow = false;
      // setKunaiDarkMode がこのフラグで刃紋メッシュを特定し、emissive を切り替える
      if (kunaiGlow) m.userData.kunaiGlow = true;
      blade.add(m);
    };
    // 模型が届くまでの簡単な形。四角錐の刃、短い柄、人差し指を通す輪。寸法は gun_kit の kunai に合わせる
    steel(new THREE.ConeGeometry(0.0262, 0.3, 4, 1, false, Math.PI / 4), metalVC, C_DARK, 'machined', 0, 0, -0.34, -Math.PI / 2, 0, 0, true);
    steel(new THREE.CylinderGeometry(0.0262, 0.011, 0.02, 4, 1, false, Math.PI / 4), metalVC, C_DARK, 'flat', 0, 0, -0.18, -Math.PI / 2, 0, 0, true);
    for (const x of [-0.011, 0.011]) glow(new THREE.BoxGeometry(0.0016, 0.0016, 0.12), x, 0.0125, -0.265, 0.05, 0, 0, true);
    steel(new THREE.CylinderGeometry(0.0144, 0.0144, 0.08, 10), metalVC, C_GRIP, 'gradY', 0, 0, -0.128, Math.PI / 2, 0, 0);
    steel(new THREE.TorusGeometry(0.0212, 0.005, 8, 20), metalVC, C_DARK, 'gradY', 0, 0, -0.062, 0, Math.PI / 2, 0);
    blade.name = FIST_KUNAI;
    blade.position.set(0.02, -0.05, 0);
    blade.rotation.set(-0.12, 0.06, 0);
    gun.add(blade);

    const fistsCamo: CamoId | null =
      camoId === undefined
        ? resolveEquippedCamo(def.id)
        : camoId !== null && isKnownCamoId(camoId)
          ? camoId
          : null;
    if (fistsCamo) {
      const cm = getCamoMaterial(fistsCamo);
      blade.traverse((node) => {
        if (node instanceof THREE.Mesh && node.userData.kunaiBladeCore === true) {
          node.material = cm;
          node.onBeforeRender = tickCamoTime; // V33: 時間アニメ系カモ(ダークマター等)を刃でも進める
        }
      });
    }

    const muzzleF = new THREE.Object3D();
    muzzleF.position.set(0, -0.03, -0.5);
    gun.add(muzzleF);
    return { gun, muzzle: muzzleF };
  }

  // ── shuriken-hand: 手甲(小手)+甲上ホルダー+浮遊十字手裏剣3枚 ────────────────
  if (def.shape === 'shuriken-hand') {
    const { metalVC, polishVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_GAUNT = 0x343944;
    const C_DARK2 = 0x111418;
    const C_STEEL2 = 0x30383e;
    // 手甲本体(背板)
    const plates: THREE.BufferGeometry[] = [chamferBox(0.096, 0.072, 0.168, 0.008)];
    for (let i = 0; i < 4; i += 1) {
      plates.push(bevelBox(0.07, 0.006, 0.03, 0.002).translate(0, 0.043, -0.06 + i * 0.037));
      for (const x of [-0.044, 0.044] as const) plates.push(rodZ(0.0045, 0.006, 10).rotateX(-Math.PI / 2).translate(x, 0.041, -0.06 + i * 0.037));
    }
    const gauntlet = mergeSolids(plates);
    setColor(gauntlet, col(C_GAUNT), 'machined');
    const gauntletM = new THREE.Mesh(gauntlet, metalVC);
    gauntletM.position.set(0, -0.02, 0.0);
    gun.add(gauntletM);
    // リストガード
    const wristGuard = new THREE.BoxGeometry(0.098, 0.016, 0.032);
    setColor(wristGuard, col(C_DARK2), 'flat');
    const wgm = new THREE.Mesh(wristGuard, metalVC);
    wgm.position.set(0, -0.02, 0.090);
    gun.add(wgm);
    // アクセントライン
    const accentLine2 = new THREE.BoxGeometry(0.082, 0.003, 0.120);
    setColor(accentLine2, col(def.tracerColor), 'flat');
    const alm = new THREE.Mesh(accentLine2, accent);
    alm.position.set(0, 0.018, 0.01);
    gun.add(alm);
    // ホルダーハブ
    const hub = new THREE.CylinderGeometry(0.026, 0.028, 0.020, 12);
    setColor(hub, col(C_STEEL2), 'edgeHi');
    const hubm = new THREE.Mesh(hub, polishVC);
    hubm.position.set(0, 0.010, -0.10);
    hubm.rotation.set(Math.PI / 2, 0, 0);
    gun.add(hubm);
    // 浮遊手裏剣 3枚
    for (let si = 0; si < 3; si += 1) {
      const starZ    = -0.08 - si * 0.028;
      const baseRot  = si * (Math.PI / 12);
      const isFront  = si === 0;
      for (let bi3 = 0; bi3 < 4; bi3 += 1) {
        const bAngle = (bi3 / 4) * Math.PI + baseRot;
        const bladeW = isFront ? 0.152 : (si === 1 ? 0.136 : 0.122);
        const bladeH = isFront ? 0.024 : (si === 1 ? 0.021 : 0.018);
        const bladeD = isFront ? 0.011 : 0.009;
        const tip = bladeW / 2;
        const blade = prismX([[-tip, 0], [-tip * 0.56, bladeH / 2], [tip * 0.56, bladeH / 2], [tip, 0], [tip * 0.56, -bladeH / 2], [-tip * 0.56, -bladeH / 2]], bladeD, bladeD * 0.4);
        blade.rotateY(Math.PI / 2);
        if (isFront) {
          setColor(blade, col(def.tracerColor), 'flat');
          const bm4 = new THREE.Mesh(blade, accent);
          bm4.name = 'vm:shurikenBlade';
          bm4.userData.shurikenBaseZ = starZ;
          bm4.position.set(0, 0, starZ);
          bm4.rotation.set(0, 0, bAngle);
          gun.add(bm4);
        } else {
          setColor(blade, col(C_STEEL2), 'flat');
          const bm4b = new THREE.Mesh(blade, metalVC);
          bm4b.position.set(0, 0, starZ);
          bm4b.rotation.set(0, 0, bAngle);
          gun.add(bm4b);
        }
      }
      // 中心リング
      const cRing = new THREE.TorusGeometry(0.020, 0.005, 7, 14);
      setColor(cRing, col(isFront ? def.tracerColor : C_DARK2), 'flat');
      const crm2 = new THREE.Mesh(cRing, isFront ? accent : metalVC);
      crm2.position.set(0, 0, starZ);
      crm2.rotation.set(Math.PI / 2, 0, 0);
      gun.add(crm2);
    }
    // 手首グリップ
    const grip2 = new THREE.CylinderGeometry(0.030, 0.028, 0.160, 10);
    setColor(grip2, col(C_GAUNT), 'gradY');
    const grm2 = new THREE.Mesh(grip2, metalVC);
    grm2.position.set(0, -0.05, 0.06);
    grm2.rotation.set(Math.PI / 2, 0, 0);
    gun.add(grm2);
    const shurikenCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (shurikenCamo) {
      const cm4 = getCamoMaterial(shurikenCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && node.material === metalVC) {
          node.material = cm4;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を万刃でも進める
        }
      });
    }
    const muzzleSH = new THREE.Object3D();
    muzzleSH.position.set(0, 0, -0.22);
    gun.add(muzzleSH);
    return { gun, muzzle: muzzleSH };
  }

  // ── bow-japanese: 上長下短の非対称和弓+籐巻き+矢羽根付き矢 ───────────────────
  if (def.shape === 'bow-japanese') {
    const { polishVC, polyVC, metalVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_BOW    = 0x3a2a18;
    const C_BOW_HI = 0x5a3e24;
    const C_ARROW  = 0x1a1a22;
    const C_TADO   = 0x8a6a38;
    // 弓身は握りから弭までひと続き。位置と反りは layoutBow が決める
    for (const [name, tint] of [['vm:limbT', C_BOW], ['vm:limbB', C_BOW_HI]] as const) {
      const limb = bowLimbGeometry(name);
      setColor(limb, col(tint), 'gradY');
      const lm = new THREE.Mesh(limb, polyVC);
      lm.name = name;
      gun.add(lm);
    }
    for (const name of ['vm:strT', 'vm:strB'] as const) {
      const string = new THREE.BoxGeometry(0.0026, 1, 0.0026);
      setColor(string, col(def.tracerColor), 'flat');
      const stringMesh = new THREE.Mesh(string, accent);
      stringMesh.name = name;
      gun.add(stringMesh);
    }
    // 握り(グリップ)
    const grip3 = new THREE.BoxGeometry(0.030, 0.082, 0.026);
    setColor(grip3, col(C_BOW), 'flat');
    const grm3 = new THREE.Mesh(grip3, polyVC);
    grm3.name = 'vm:bowGrip';
    grm3.position.set(0, 0, BOW_Z);
    gun.add(grm3);
    // 籐巻き(5帯)
    for (let ti = 0; ti < 5; ti += 1) {
      const tY = -0.036 + ti * 0.018;
      const tado = new THREE.BoxGeometry(0.032, 0.009, 0.028);
      setColor(tado, col(C_TADO), 'flat');
      const tdm = new THREE.Mesh(tado, polyVC);
      tdm.position.set(0, tY, BOW_Z + 0.001);
      gun.add(tdm);
    }
    // 矢シャフト
    const shaft = new THREE.CylinderGeometry(0.006, 0.006, 0.44, 8);
    setColor(shaft, col(C_ARROW), 'gradY');
    const shm = new THREE.Mesh(shaft, metalVC);
    shm.name = 'vm:arrowShaft';
    shm.position.set(ARROW_X, ARROW_Y, 0);
    shm.rotation.set(Math.PI / 2, 0, 0);
    gun.add(shm);
    // 矢羽根 3枚(120°間隔)
    for (let fi = 0; fi < 3; fi += 1) {
      const fa = (fi / 3) * Math.PI * 2;
      const feather = new THREE.BoxGeometry(0.034, 0.002, 0.060);
      setColor(feather, col(0x882222), 'flat');
      const fm = new THREE.Mesh(feather, polyVC);
      fm.position.set(ARROW_X + Math.cos(fa) * 0.011, ARROW_Y + Math.sin(fa) * 0.011, 0);
      fm.rotation.set(Math.PI / 2, 0, fa);
      fm.name = 'vm:arrowFletch';
      gun.add(fm);
    }
    // 矢じり
    const tip = new THREE.ConeGeometry(0.008, 0.042, 8);
    setColor(tip, col(0x888888), 'edgeHi');
    const tm = new THREE.Mesh(tip, metalVC);
    tm.name = 'vm:arrowTip';
    tm.position.set(ARROW_X, ARROW_Y, 0);
    tm.rotation.set(Math.PI / 2, 0, 0);
    gun.add(tm);
    layoutBow(gun, 0);
    const bowCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (bowCamo) {
      const cm5 = getCamoMaterial(bowCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && (node.material === polyVC || node.material === metalVC || node.material === polishVC)) {
          node.material = cm5;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を月光弓でも進める
        }
      });
    }
    const muzzleBow = new THREE.Object3D();
    muzzleBow.position.set(0, 0.01, -0.49);
    gun.add(muzzleBow);
    return { gun, muzzle: muzzleBow };
  }

  // ── war-fan: 扇骨9本+扇面パネル+房飾りの鉄扇 ─────────────────────────────
  if (def.shape === 'war-fan') {
    const { metalVC, polishVC, polyVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_FRAME = 0x1e2430;
    const C_PIVOT = 0x505868;
    const C_GOLD  = 0xb8822a;
    // 軸ピン(要)
    const pivotCore = new THREE.CylinderGeometry(0.013, 0.015, 0.036, 12);
    setColor(pivotCore, col(C_PIVOT), 'edgeHi');
    const pcm = new THREE.Mesh(pivotCore, polishVC);
    pcm.position.set(0, 0, 0.04);
    pcm.rotation.set(Math.PI / 2, 0, 0);
    gun.add(pcm);
    // 要の飾りリング
    for (const oz of [-0.022, 0.022] as const) {
      const ring = new THREE.TorusGeometry(0.014, 0.004, 8, 14);
      setColor(ring, col(C_GOLD), 'edgeHi');
      const rfm = new THREE.Mesh(ring, polishVC);
      rfm.position.set(0, 0, 0.04 + oz);
      gun.add(rfm);
    }
    // 柄(把)
    const handle = new THREE.BoxGeometry(0.022, 0.112, 0.022);
    setColor(handle, col(C_FRAME), 'gradY');
    const hm = new THREE.Mesh(handle, metalVC);
    hm.position.set(0, -0.062, 0.04);
    gun.add(hm);
    // 柄巻き帯
    for (let bi2 = 0; bi2 < 2; bi2 += 1) {
      const band = new THREE.CylinderGeometry(0.014, 0.013, 0.014, 10);
      setColor(band, col(C_GOLD), 'flat');
      const bm3 = new THREE.Mesh(band, metalVC);
      bm3.position.set(0, -0.028 - bi2 * 0.040, 0.04);
      bm3.rotation.set(Math.PI / 2, 0, 0);
      gun.add(bm3);
    }
    // 房飾り: 小球+3本の紐
    const tasselSphere = new THREE.SphereGeometry(0.012, 10, 8);
    setColor(tasselSphere, col(C_GOLD), 'edgeHi');
    const tsm = new THREE.Mesh(tasselSphere, polishVC);
    tsm.position.set(0, -0.130, 0.04);
    gun.add(tsm);
    for (let ci2 = 0; ci2 < 3; ci2 += 1) {
      const cord = new THREE.CylinderGeometry(0.0016, 0.0010, 0.028, 4);
      setColor(cord, col(C_GOLD), 'flat');
      const cm6 = new THREE.Mesh(cord, metalVC);
      cm6.position.set((ci2 - 1) * 0.009, -0.150, 0.04);
      gun.add(cm6);
    }
    // 骨9本: テーパ CylinderGeometry
    for (let i = 0; i < FAN_RIBS; i += 1) {
      const angle = fanAngle(i);
      const isEdge = i === 0 || i === FAN_RIBS - 1;
      const isMid = i === (FAN_RIBS - 1) / 2;
      const place = (mesh: THREE.Mesh, name: string, at: number, radius: number, lift: number): void => {
        mesh.name = name;
        mesh.userData.fanBaseAngle = at;
        mesh.userData.fanRadius = radius;
        mesh.userData.fanLift = lift;
        gun.add(mesh);
      };
      const rib = new THREE.CylinderGeometry(isEdge ? 0.003 : 0.002, isEdge ? 0.006 : 0.0045, FAN_RADIUS, 6, 1);
      setColor(rib, col(isEdge ? C_PIVOT : isMid ? def.tracerColor : C_FRAME), 'gradY');
      place(new THREE.Mesh(rib, isMid ? accent : metalVC), 'vm:fanRib', angle, FAN_RADIUS / 2, 0);
      if (isEdge || isMid) {
        const tipBall = new THREE.SphereGeometry(isEdge ? 0.007 : 0.005, 8, 6);
        setColor(tipBall, col(C_GOLD), 'edgeHi');
        place(new THREE.Mesh(tipBall, polishVC), 'vm:fanTip', angle, FAN_RADIUS, 0);
      }
      if (i < FAN_RIBS - 1) {
        const leaf = fanLeafGeometry();
        setColor(leaf, col(def.tracerColor).multiplyScalar(0.34), 'gradY');
        place(new THREE.Mesh(leaf, polyVC), 'vm:fanLeaf', (angle + fanAngle(i + 1)) / 2, 0, -0.004);
      }
    }
    layoutFan(gun, 0);
    const fanCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (fanCamo) {
      const cm3 = getCamoMaterial(fanCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && (node.material === metalVC || node.material === polyVC)) {
          node.material = cm3;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を風神扇でも進める
        }
      });
    }
    const muzzleFan = new THREE.Object3D();
    muzzleFan.position.set(0, 0, -0.28);
    gun.add(muzzleFan);
    return { gun, muzzle: muzzleFan };
  }

  // ── musket: 木製銃床(カルカ溝)+火挟(サーペンタイン)+火皿+帯金3本の火縄銃 ─────
  // 早期分岐で火縄銃固有ジオメトリを組む。
  // R51: bead sightY=BARREL_Y+0.020*0.6+BEAD_FLOAT=0.032(旧0.024からドットを浮かせる)。
  if (def.shape === 'musket') {
    const { metalVC, polishVC, polyVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_WOOD   = 0x5b3d24;
    const C_WOOD_D = 0x3a2a16;
    const C_STEEL3 = 0x22262e;
    const C_BRASS  = 0x8a6a2c;
    const BARREL_Y_M = BARREL_Y;
    // 木製前床
    const forestock = chamferBox(0.038, 0.054, 0.52, 0.006);
    setColor(forestock, col(C_WOOD), 'gradY');
    const fsm = new THREE.Mesh(forestock, polyVC);
    fsm.position.set(0, BARREL_Y_M - 0.012, -0.24);
    gun.add(fsm);
    // カルカ溝(右側面の縦溝)
    const ramrodGroove = new THREE.BoxGeometry(0.003, 0.010, 0.46);
    setColor(ramrodGroove, col(C_WOOD_D), 'flat');
    const rggm = new THREE.Mesh(ramrodGroove, polyVC);
    rggm.position.set(0.022, BARREL_Y_M - 0.022, -0.24);
    gun.add(rggm);
    // 木製ストック(後床)
    const stock = chamferBox(0.048, 0.076, 0.130, 0.007);
    setColor(stock, col(C_WOOD), 'gradY');
    const stk = new THREE.Mesh(stock, polyVC);
    stk.position.set(0, -0.020, 0.100);
    gun.add(stk);
    // グリップネック
    const neck = chamferBox(0.036, 0.056, 0.068, 0.005);
    setColor(neck, col(C_WOOD), 'gradY');
    const nm3 = new THREE.Mesh(neck, polyVC);
    nm3.position.set(0, -0.010, 0.040);
    gun.add(nm3);
    // レシーバ(火挟座)
    const guard = prismX([[-0.03, 0.01], [-0.03, -0.012], [-0.018, -0.026], [0.03, -0.026], [0.046, -0.006], [0.038, -0.004], [0.026, -0.019], [-0.015, -0.019], [-0.022, -0.009], [-0.022, 0.01]], 0.012, 0.002);
    const lock: THREE.BufferGeometry[] = [
      chamferBox(0.062, 0.072, 0.28, 0.005),
      guard.translate(0, -0.044, 0.02),
      prismX([[0.004, 0.012], [-0.002, -0.004], [-0.008, -0.014], [-0.002, -0.014], [0.009, 0], [0.012, 0.012]], 0.006, 0.0015).translate(0, -0.046, 0.022),
    ];
    // 地板と、留めのねじ
    for (const side of [-1, 1] as const) {
      lock.push(prismX([[-0.11, 0.006], [-0.085, 0.022], [0.07, 0.022], [0.1, 0.002], [0.075, -0.02], [-0.085, -0.018]], 0.004, 0.0015).translate(side * 0.037, 0, 0));
      for (const z of [-0.08, -0.01, 0.065] as const) lock.push(rodZ(0.0055, 0.005, 12).rotateY(Math.PI / 2).translate(side * 0.0395, 0, z));
    }
    const receiver = mergeSolids(lock);
    setColor(receiver, col(C_STEEL3), 'machined');
    const rcvm = new THREE.Mesh(receiver, metalVC);
    rcvm.position.set(0, 0, 0);
    gun.add(rcvm);
    // バレル(超長銃身)
    // 八角の銃身、口の開いた銃口、目当ての座
    const octagon = (r: number): Array<[number, number]> => Array.from({ length: 8 }, (_, i) => {
      const a = ((i + 0.5) / 8) * Math.PI * 2;
      return [Math.cos(a) * r, Math.sin(a) * r];
    });
    const barrelGeo = mergeSolids([
      prismX(octagon(0.0142), 0.5, 0.001).rotateY(Math.PI / 2),
      latheZ([[0.012, 0.012], [0.0172, 0.006], [0.0172, -0.012], [0.0158, -0.014], [0.009, -0.014], [0.0085, 0.004]], 8).translate(0, 0, -0.248),
      bevelBox(0.008, 0.006, 0.014, 0.0015).translate(0, 0.0148, 0.2),
    ]);
    setColor(barrelGeo, col(C_STEEL3), 'gradY');
    const bgm = new THREE.Mesh(barrelGeo, metalVC);
    bgm.position.set(0, BARREL_Y_M, -0.26);
    gun.add(bgm);
    // 銃身帯金 3本
    for (let bi4 = 0; bi4 < 3; bi4 += 1) {
      const bz = -0.06 - bi4 * 0.16;
      const band = mergeSolids([bevelBox(0.052, 0.022, 0.018, 0.004), bevelBox(0.054, 0.024, 0.004, 0.0015)]);
      setColor(band, col(C_BRASS), 'flat');
      const bdm = new THREE.Mesh(band, polishVC);
      bdm.position.set(0, BARREL_Y_M - 0.018, bz);
      gun.add(bdm);
    }
    // 火挟(サーペンタイン): 下部ピン
    const serpPin = new THREE.CylinderGeometry(0.006, 0.006, 0.024, 8);
    setColor(serpPin, col(C_STEEL3), 'machined');
    const spm = new THREE.Mesh(serpPin, polishVC);
    spm.position.set(0.034, 0.020, 0.050);
    spm.rotation.set(0, 0, Math.PI / 2);
    gun.add(spm);
    // 蛇胴(S字中央)
    const serpBody = new THREE.BoxGeometry(0.008, 0.042, 0.012);
    setColor(serpBody, col(C_STEEL3), 'machined');
    const sbgm = new THREE.Mesh(serpBody, polishVC);
    sbgm.position.set(0.036, 0.042, 0.050);
    sbgm.rotation.set(0, 0, 0.3);
    gun.add(sbgm);
    // 火縄挟み頭部(上端クランプ)
    const serpHead = new THREE.BoxGeometry(0.012, 0.018, 0.016);
    setColor(serpHead, col(C_BRASS), 'edgeHi');
    const shm3 = new THREE.Mesh(serpHead, polishVC);
    shm3.position.set(0.030, 0.074, 0.052);
    gun.add(shm3);
    // 火皿(フラッシュパン)
    const pan = chamferBox(0.028, 0.010, 0.022, 0.003);
    setColor(pan, col(C_BRASS), 'flat');
    const panm = new THREE.Mesh(pan, polishVC);
    panm.position.set(0.040, BARREL_Y_M + 0.002, 0.01);
    gun.add(panm);
    // 火蓋
    const panLid = new THREE.BoxGeometry(0.030, 0.004, 0.020);
    setColor(panLid, col(C_BRASS), 'flat');
    const plm = new THREE.Mesh(panLid, polishVC);
    plm.position.set(0.040, BARREL_Y_M + 0.009, 0.01);
    gun.add(plm);
    // アクセント帯
    const accentBand = new THREE.BoxGeometry(0.064, 0.012, 0.060);
    setColor(accentBand, col(def.tracerColor), 'flat');
    const acbm = new THREE.Mesh(accentBand, accent);
    acbm.position.set(0, 0.0, 0.06);
    gun.add(acbm);
    // ビード照準: bead Y = MUSKET_BEAD_Y(resolveSightY 契約)
    // R49: BO3スタイルの浮遊マイクロドットへ統一(旧brassビード球+太い琥珀点を置換)。
    // R50: ベゼルリングはユーザー要望で撤去(円形不要、ドットのみ)。
    // R51: BEAD_FLOAT を加算しドットを浮かせる(視界改善)。
    // R59: 旧 0.032 はレシーバ上端 0.036 より低く射線が自分のレシーバを貫通 → 0.046 へ(定数共有)。
    const beadY = MUSKET_BEAD_Y;
    const microMusket = getAccent(0xff3b1a);
    const microM = new THREE.Mesh(new THREE.SphereGeometry(0.0019, 8, 6), microMusket);
    microM.userData.aimDot = IRON_DOT_REACH;
    microM.position.set(0, beadY, -0.156);
    gun.add(microM);
    // カモ適用
    const musketCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (musketCamo) {
      const ccm7 = getCamoMaterial(musketCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && (node.material === metalVC || node.material === polyVC)) {
          node.material = ccm7;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を火縄銃でも進める
        }
      });
    }
    // muzzle z < 0 契約
    const muzzleMusket = new THREE.Object3D();
    muzzleMusket.position.set(0, BARREL_Y_M, -0.53);
    gun.add(muzzleMusket);
    return { gun, muzzle: muzzleMusket };
  }

  // ── lightning-staff: 節付き握り革+螺旋銘+爪3本がクリスタルを掴む天雷杖 ────────
  if (def.shape === 'lightning-staff') {
    const { metalVC, polishVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_STAFF = 0x1a1e28;
    const C_RING  = 0x404858;
    const C_CLAW  = 0x505f72;
    // シャフト本体
    const staffBody = new THREE.CylinderGeometry(0.016, 0.012, 0.72, 10);
    setColor(staffBody, col(C_STAFF), 'gradY');
    const stm6 = new THREE.Mesh(staffBody, metalVC);
    stm6.position.set(0, 0, -0.18);
    stm6.rotation.set(Math.PI / 2, 0, 0);
    gun.add(stm6);
    // 握り革の節(竹節): 4個
    for (let ni = 0; ni < 4; ni += 1) {
      const nodeZ = 0.06 - ni * 0.048;
      const node = new THREE.TorusGeometry(0.020, 0.006, 8, 14);
      setColor(node, col(C_RING), 'edgeHi');
      const nm2 = new THREE.Mesh(node, polishVC);
      nm2.position.set(0, 0, nodeZ);
      gun.add(nm2);
    }
    // 螺旋の銘: シャフト上に小ボックスを螺旋状に配置
    const spiralN = 10;
    for (let si2 = 0; si2 < spiralN; si2 += 1) {
      const t  = si2 / spiralN;
      const sa = t * Math.PI * 3.5;
      const sz = -0.02 - t * 0.44;
      const groove = new THREE.BoxGeometry(0.003, 0.003, 0.014);
      setColor(groove, col(C_RING), 'flat');
      const gm2 = new THREE.Mesh(groove, polishVC);
      gm2.position.set(Math.cos(sa) * 0.018, Math.sin(sa) * 0.018, sz);
      gm2.rotation.set(Math.PI / 2, sa + Math.PI / 2, 0);
      gun.add(gm2);
    }
    // クリスタルベースリング
    const crystalBase = new THREE.TorusGeometry(0.028, 0.007, 8, 16);
    setColor(crystalBase, col(C_RING), 'edgeHi');
    const cbm = new THREE.Mesh(crystalBase, polishVC);
    cbm.position.set(0, 0, -0.50);
    gun.add(cbm);
    // 先端金具爪 3本
    for (let ci3 = 0; ci3 < 3; ci3 += 1) {
      const ca = (ci3 / 3) * Math.PI * 2;
      const claw = new THREE.BoxGeometry(0.007, 0.006, 0.062);
      setColor(claw, col(C_CLAW), 'machined');
      const clm = new THREE.Mesh(claw, polishVC);
      clm.position.set(Math.cos(ca) * 0.034, Math.sin(ca) * 0.034, -0.48);
      clm.rotation.set(-Math.PI / 7, 0, ca + Math.PI / 2);
      gun.add(clm);
    }
    // 八面体クリスタル(tracerColor発光)
    const crystal = new THREE.OctahedronGeometry(0.04, 0);
    setColor(crystal, col(def.tracerColor), 'flat');
    const crystalMat = accent.clone();
    crystalMat.transparent = true;
    crystalMat.opacity = 0.9;
    const crm3 = new THREE.Mesh(crystal, crystalMat);
    crm3.name = 'vm:crystal';
    crm3.position.set(0, 0, -0.54);
    crm3.rotation.set(Math.PI / 4, Math.PI / 4, 0);
    gun.add(crm3);
    // 中間リング × 2
    for (let ri = 0; ri < 2; ri += 1) {
      const ring2 = new THREE.TorusGeometry(0.022, 0.006, 8, 16);
      setColor(ring2, col(C_RING), 'edgeHi');
      const rm4 = new THREE.Mesh(ring2, polishVC);
      rm4.position.set(0, 0, -0.10 - ri * 0.18);
      gun.add(rm4);
    }
    const staffCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (staffCamo) {
      const ccm = getCamoMaterial(staffCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && (node.material === metalVC || node.material === polishVC)) {
          node.material = ccm;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を天雷杖でも進める
        }
      });
    }
    const muzzleSt = new THREE.Object3D();
    muzzleSt.position.set(0, 0, -0.57);
    gun.add(muzzleSt);
    return { gun, muzzle: muzzleSt };
  }

  // ── minigun: 正六角配置の6バレル+銃口リング+ハンドル+給弾ベルト箱 ──────────────
  if (def.shape === 'minigun') {
    const { metalVC, polishVC, polyVC } = getShared();
    const accent = getAccent(def.tracerColor);
    const C_BODY   = 0x1e2430;
    const C_BARREL = 0x14171e;
    const C_RING   = 0x404858;
    const C_HANDLE = 0x191c22;
    const bs2 = def.bodyScale ?? 1.6;
    // レシーバ本体
    const recBodyMG = chamferBox(0.16 * bs2, 0.16 * bs2, 0.52 * bs2, 0.012 * bs2);
    setColor(recBodyMG, col(C_BODY), 'machined');
    const rbm = new THREE.Mesh(recBodyMG, metalVC);
    rbm.position.set(0, 0, -0.06 * bs2);
    gun.add(rbm);
    // アクセントライン
    const recAccent = new THREE.BoxGeometry(0.162 * bs2, 0.012, 0.40 * bs2);
    setColor(recAccent, col(def.tracerColor), 'flat');
    const racm = new THREE.Mesh(recAccent, accent);
    racm.position.set(0, 0.085 * bs2, -0.06 * bs2);
    gun.add(racm);
    // バレルクラスター Group(vm:barrel)
    const barrelGroup = new THREE.Group();
    barrelGroup.name = 'vm:barrel';
    const rMG = 0.070 * bs2;
    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2;
      const bx = Math.cos(angle) * rMG;
      const by = Math.sin(angle) * rMG;
      const bz = -(0.28 + 0.09) * bs2;
      const barrelMG = new THREE.CylinderGeometry(0.018 * bs2, 0.020 * bs2, 0.50 * bs2, 8);
      setColor(barrelMG, col(C_BARREL), 'gradY');
      const bmg = new THREE.Mesh(barrelMG, metalVC);
      bmg.position.set(bx, by, bz);
      bmg.rotation.set(Math.PI / 2, 0, 0);
      barrelGroup.add(bmg);
      // バレル前端の銃口リング
      const muzzleRing = new THREE.TorusGeometry(0.019 * bs2, 0.005 * bs2, 6, 12);
      setColor(muzzleRing, col(C_RING), 'edgeHi');
      const mrm = new THREE.Mesh(muzzleRing, polishVC);
      mrm.position.set(bx, by, bz - 0.252 * bs2);
      barrelGroup.add(mrm);
    }
    gun.add(barrelGroup);
    // 前端リング
    const frontRing = new THREE.TorusGeometry(0.098 * bs2, 0.015 * bs2, 8, 20);
    setColor(frontRing, col(C_RING), 'edgeHi');
    const frm = new THREE.Mesh(frontRing, polishVC);
    frm.position.set(0, 0, -0.57 * bs2);
    gun.add(frm);
    // 後端リング
    const rearRing = new THREE.TorusGeometry(0.098 * bs2, 0.015 * bs2, 8, 20);
    setColor(rearRing, col(C_RING), 'edgeHi');
    const rrm = new THREE.Mesh(rearRing, polishVC);
    rrm.position.set(0, 0, 0.22 * bs2);
    gun.add(rrm);
    // 中間アクセントリング
    const accentRingMG = new THREE.TorusGeometry(0.092 * bs2, 0.007 * bs2, 8, 20);
    setColor(accentRingMG, col(def.tracerColor), 'flat');
    const armg = new THREE.Mesh(accentRingMG, accent);
    armg.position.set(0, 0, -0.12 * bs2);
    gun.add(armg);
    // 給弾ベルト箱
    const ammoBox = chamferBox(0.082 * bs2, 0.124 * bs2, 0.145 * bs2, 0.008 * bs2);
    setColor(ammoBox, col(C_BODY), 'gradY');
    const abm = new THREE.Mesh(ammoBox, polyVC);
    abm.position.set(0, -0.145 * bs2, -0.01 * bs2);
    gun.add(abm);
    // ベルトコネクタ
    const beltConn = new THREE.BoxGeometry(0.030 * bs2, 0.030 * bs2, 0.035 * bs2);
    setColor(beltConn, col(C_RING), 'flat');
    const bcm = new THREE.Mesh(beltConn, polishVC);
    bcm.position.set(0, -0.07 * bs2, -0.015 * bs2);
    gun.add(bcm);
    // ハンドル(グリップ)
    const handleGeo = chamferBox(0.052 * bs2, 0.110 * bs2, 0.056 * bs2, 0.006 * bs2);
    setColor(handleGeo, col(C_HANDLE), 'gradY');
    const hgm = new THREE.Mesh(handleGeo, polyVC);
    hgm.position.set(0, -0.130 * bs2, 0.14 * bs2);
    hgm.rotation.set(0.30, 0, 0);
    gun.add(hgm);
    // マウントアーム
    const mountArm = new THREE.BoxGeometry(0.042 * bs2, 0.042 * bs2, 0.168 * bs2);
    setColor(mountArm, col(C_BODY), 'gradY');
    const mam = new THREE.Mesh(mountArm, metalVC);
    mam.position.set(0, 0.052 * bs2, 0.26 * bs2);
    gun.add(mam);
    const minigunCamo: CamoId | null =
      camoId === undefined ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
    if (minigunCamo) {
      const ccm = getCamoMaterial(minigunCamo);
      gun.traverse((node) => {
        if (node instanceof THREE.Mesh && (node.material === metalVC || node.material === polyVC)) {
          node.material = ccm;
          node.onBeforeRender = tickCamoTime; // 時間アニメ系カモ(pap2等)を修羅でも進める
        }
      });
    }
    const muzzleMG = new THREE.Object3D();
    muzzleMG.position.set(0, 0, -0.62 * bs2);
    gun.add(muzzleMG);
    return { gun, muzzle: muzzleMG };
  }

  const sil = resolveSilhouette(def);
  const det = resolveDetail(sil, def);
  const bs = def.bodyScale ?? sil.bodyScale;
  const r = sil.receiver;
  const gauge = sil.barrelGauge;
  const recD = r.d * bs;
  const recHalf = recD / 2;
  const barLen = sil.barrelLen * bs;
  const barCenterZ = -(recHalf + 0.1 * bs);
  const barFrontZ = barCenterZ - barLen / 2;
  const barR = Math.max(0.006, gauge * 0.5);
  // R58 E1: 拳銃系(拳銃/機関拳銃/リボルバー)ゲート。ライフル式の保護ウイング(耳=クワガタ)を
  // 抑止し、スライド延長/リアノッチ接地/シリンダー膨出を分岐する。他クラス(ライフル等)は不変。
  const shp = def.shape ?? classDefault(def.class);
  const isPistolFamily = shp === 'pistol' || shp === 'machine-pistol' || shp === 'revolver';
  const attachments = def.attachmentIds ?? [];
  const extendedMag = attachments.includes('extended');
  // R57⑦: クイックマガジンは短縮弾倉として描き分ける(拡張=延長 / クイック=短小)。
  const quickMag = attachments.includes('quick');
  // R58 F1: 一体型サプレッサ機(MP5SD)は着脱サプ/コンペを描かない。一体サプ前面から二重に
  // 突出する造形(+コンペ半埋込)を抑止し、装着効果ゼロで射程-15%だけ食らうトラップを断つ
  // (armory 側の muzzle スロットゲートが装着自体も防ぐ=stat 面のトラップも消える)。
  const suppressor = attachments.includes('suppressor') && !sil.integralSuppressor;
  // R57⑦: コンペンセイター(muzzleスロット)を銃口の有孔ブレーキとして描く。サプレッサ
  // (長い滑らかな筒)とは一目で区別できる短い上面ポート付きデバイス。両立時はサプレッサ優先。
  const compensator =
    attachments.includes('compensator') && !suppressor && !sil.integralSuppressor;

  const { metalVC, polishVC, polyVC, glassThin, glassScope, reflexDot } = getShared();
  const accent = getAccent(def.tracerColor);

  // R25 カモ: 装備カモ(または明示指定)を主要メタル/ポリマーバケツへ適用。
  // fists は上の早期分岐で戻っているためここには来ない(=カモ対象外)。
  const camo: CamoId | null =
    camoId === undefined
      ? resolveEquippedCamo(def.id)
      : camoId !== null && isKnownCamoId(camoId)
        ? camoId
        : null;
  const camoMat = camo ? getCamoMaterial(camo) : null;

  // ⑤ BO3寒色化パレット。R58: 値は weapon-shapes/toolkit.ts の PAL(単一真実源)から取る
  // (painter と generic-pass が同一色を使う)。ローカル別名は既存の全参照を無改変で維持するため据置。
  const C_BASE = PAL.BASE;
  const C_DARK = PAL.DARK;
  const C_BARREL = PAL.BARREL;
  const C_RAIL = PAL.RAIL;
  const C_RIM = PAL.RIM;
  const C_GROOVE = PAL.GROOVE;
  const C_POLISH = PAL.POLISH;
  const C_POLISH_HI = PAL.POLISH_HI;
  const C_POLY = PAL.POLY;
  const C_GRIP = PAL.GRIP;
  const C_WOOD = PAL.WOOD;
  const C_WOOD_HI = PAL.WOOD_HI;
  const C_BRASS = PAL.BRASS;

  // 系統別バケツ(merge して1マテリアル・1メッシュへ)。accentFamは発光帯の行き先。
  const metalParts: THREE.BufferGeometry[] = [];
  const polishParts: THREE.BufferGeometry[] = [];
  const polyParts: THREE.BufferGeometry[] = [];
  const accentParts: THREE.BufferGeometry[] = [];
  const temps: THREE.BufferGeometry[] = [];
  const accentFam = det.accentEmissive ? accentParts : metalParts;

  // 可動ノード(name='vm:*', rest=identity)。系統バケツを持ち最後にmergeしてGroupへ。
  // Movable 型は weapon-shapes/toolkit.ts が単一定義(PainterCtx.newMovable と共有)。
  const movables: Movable[] = [];
  const newMovable = (name: string): Movable => {
    const mv: Movable = { group: new THREE.Group(), metal: [], polish: [], poly: [] };
    mv.group.name = name;
    movables.push(mv);
    return mv;
  };

  // スクラッチ + 単位テンプレ(merge後まとめて破棄)
  const eul = new THREE.Euler();
  const q = new THREE.Quaternion();
  const vPos = new THREE.Vector3();
  const vScale = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const cyl8 = new THREE.CylinderGeometry(1, 1, 1, 8);
  const cyl16 = new THREE.CylinderGeometry(1, 1, 1, 16);
  const tplTemps: THREE.BufferGeometry[] = [unitBox, cyl8, cyl16];

  // 単位テンプレを位置・スケール・回転で焼く(indexed→非indexed正規化して頂点カラー付与)
  const bake = (
    family: THREE.BufferGeometry[],
    tpl: THREE.BufferGeometry,
    color: number,
    px: number,
    py: number,
    pz: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    shade: ShadeMode = 'gradY',
  ): void => {
    eul.set(rx, ry, rz);
    q.setFromEuler(eul);
    vPos.set(px, py, pz);
    vScale.set(sx, sy, sz);
    m4.compose(vPos, q, vScale);
    // 箱と丸棒は、実寸で面取りしてから回す(拡大で作ると面取りが歪む)
    let g: THREE.BufferGeometry;
    if (tpl === unitBox) {
      const w = Math.abs(sx), h = Math.abs(sy), d = Math.abs(sz);
      const min = Math.min(w, h, d);
      g = bevelBox(w, h, d, min < 0.0035 ? min * 0.25 : Math.min(0.0022, min * 0.22));
      m4.compose(vPos, q, vScale.set(1, 1, 1));
    } else {
      g = rodZ(Math.abs(sx), Math.abs(sy), tpl === cyl16 ? 20 : 12);
      g.rotateX(-Math.PI / 2);
      m4.compose(vPos, q, vScale.set(1, 1, sx === 0 ? 1 : sz / sx));
    }
    g.applyMatrix4(m4);
    setColor(g, col(color), shade);
    family.push(g);
    temps.push(g);
  };
  // 実寸ジオメトリ(chamferBox/cone/torus/sphere)を所有・配置(スケール1)
  const bakeAt = (
    family: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    color: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    shade: ShadeMode = 'gradY',
  ): void => {
    eul.set(rx, ry, rz);
    q.setFromEuler(eul);
    vPos.set(px, py, pz);
    vScale.set(1, 1, 1);
    m4.compose(vPos, q, vScale);
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    stripUv(g);
    g.applyMatrix4(m4);
    setColor(g, col(color), shade);
    family.push(g);
    temps.push(g);
  };
  const boxP = (
    family: THREE.BufferGeometry[],
    color: number,
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
    rx = 0,
    ry = 0,
    rz = 0,
    shade: ShadeMode = 'gradY',
  ): void => bake(family, unitBox, color, px, py, pz, w, h, d, rx, ry, rz, shade);
  const tubeZ = (
    family: THREE.BufferGeometry[],
    color: number,
    radius: number,
    len: number,
    px: number,
    py: number,
    pz: number,
    round = false,
    shade: ShadeMode = 'gradY',
  ): void =>
    bake(family, round ? cyl16 : cyl8, color, px, py, pz, radius, len, radius, Math.PI / 2, 0, 0, shade);
  const coneZ = (
    family: THREE.BufferGeometry[],
    color: number,
    rBack: number,
    rFront: number,
    len: number,
    px: number,
    py: number,
    pz: number,
    shade: ShadeMode = 'gradY',
  ): void => {
    const g = new THREE.CylinderGeometry(rFront, rBack, len, 10);
    bakeAt(family, g, color, px, py, pz, Math.PI / 2, 0, 0, shade);
  };
  // 上面ピカティニーレール。歯は1本ずつ面取りして、溝を形で作る
  const railTeeth = (z0: number, len: number, y: number, width: number): void => {
    const n = Math.max(3, Math.floor(len / 0.0098));
    for (let i = 0; i < n; i += 1) {
      const zz = z0 - len / 2 + (i + 0.5) * (len / n);
      bakeAt(metalParts, bevelBox(width, 0.0056, (len / n) * 0.56, 0.0014), C_RAIL, 0, y, zz, 0, 0, 0, 'flat');
    }
  };
  const buildRailTop = (len: number, z0: number, yTop: number, width: number): void => {
    boxP(metalParts, C_RAIL, width * 0.72, 0.007, len, 0, yTop, z0, 0, 0, 0, 'flat');
    railTeeth(z0, len, yTop + 0.0045, width);
  };
  // 発光アクセントライン: tracerColor を accentFam(発光帯の merge 先=DC不変)へ flat で焼く細帯。
  // 背稜スパイン/マグウェルリップなど「線」で銃を締める演出に使う。
  const accentLine = (w: number, h: number, d: number, x: number, y: number, z: number): void =>
    boxP(accentFam, def.tracerColor, w, h, d, x, y, z, 0, 0, 0, 'flat');

  // ── レシーバ(面取りヒーロー面) + 上稜線リムハイライト + 分割シーム + マグウェル ──
  // ヒーロー面は machined(削り出し鋼)で塗り、至近の主面に稜線ハイライトを立てる。
  // R58 フレーム: receiverStyle='tube'(MP5/Uzi 円筒アッパー)は角箱ヒーロー面を出さず
  // painter が円筒レシーバを描く(未使用時=従来の角箱)。dormant(Phase B に tube 武器は無い)。
  if (det.receiverStyle !== 'tube') {
    bakeAt(metalParts, chamferBox(r.w, r.h, recD, 0.005), C_BASE, 0, 0, 0, 0, 0, 0, 'machined');
  }
  const railW = Math.min(0.05, r.w * 0.56);
  boxP(metalParts, C_DARK, railW * 0.7, 0.008, recD * 0.9, 0, r.h / 2 + 0.0005, 0, 0, 0, 0, 'flat');
  // 照準線が低い銃(散弾銃など)は、歯が狙いを塞ぐので平らなままにする
  if (det.railTop === 'none' && !det.slide && !sil.cylinder && det.receiverStyle !== 'tube' && resolveSightY(def) > r.h / 2 + 0.018) {
    railTeeth(0, recD * 0.88, r.h / 2 + 0.0048, railW);
  }
  if (det.receiverStyle === 'split') {
    boxP(metalParts, C_GROOVE, r.w + 0.001, 0.004, recD * 0.84, 0, 0.006, 0, 0, 0, 0, 'flat');
  }
  // 弾色の目印。光る線を長く引くと玩具に見えるので、機関部の後ろに小さく置く
  if (det.railTop !== 'full') {
    accentLine(0.008, 0.002, 0.014, 0, r.h / 2 + 0.003, recHalf - 0.04);
  }
  // マグウェルリップ: 着脱弾倉系の給弾口を発光帯で縁取る(底面共面を避け -r.h/2-0.004 へ)
  if (sil.feed === 'mag-curved' || sil.feed === 'mag-straight' || sil.feed === 'box' || sil.feed === 'drum') {
    accentLine(r.w * 0.72, 0.004, 0.06, 0, -r.h / 2 - 0.004, sil.feedZ ?? -0.03);
  }
  if (det.grip === 'ar' && sil.feed !== 'none' && sil.feed !== 'belt' && sil.feed !== 'tube') {
    bakeAt(metalParts, chamferBox(r.w + 0.012, 0.05, 0.06, 0.004), C_DARK, 0, -r.h / 2 + 0.006, -0.02);
  }

  // ⑤ 装甲ディテール(縦リブ+装甲プレート+発光シーム)。metalParts/accentFam へ merge=DC不変。
  // det.grip==='ar' ゲートで pistol/revolver/dual/fists/smg を除外(長物のみ)。排莢ポートは
  // 右面なので装甲リブは左面へ寄せて重複を避ける。頂点微増のみ(+DC ゼロ)。
  if (det.grip === 'ar') {
    for (let i = 0; i < 3; i += 1) {
      boxP(metalParts, C_RIM, 0.004, r.h * 0.5, 0.006, -(r.w / 2 + 0.002), 0.006, -recD * 0.16 + i * 0.05, 0, 0, 0, 'flat');
    }
    bakeAt(metalParts, chamferBox(r.w + 0.006, 0.018, recD * 0.3, 0.003), C_POLISH, 0, -r.h / 2 + 0.004, -recD * 0.2, 0, 0, 0, 'flat');
  }

  // ── バレル + プロファイル ──
  if (sil.twinBarrel) {
    const off = barR + 0.004;
    for (const sy of [1, -1] as const) {
      tubeZ(metalParts, C_BARREL, barR, barLen, 0, BARREL_Y + sy * off, barCenterZ, true);
    }
    boxP(metalParts, C_RIM, 0.006, 0.004, barLen * 0.92, 0, BARREL_Y + off + barR, barCenterZ, 0, 0, 0, 'flat');
    bakeAt(metalParts, chamferBox(r.w * 0.9, r.h * 0.72, 0.05, 0.004), C_DARK, 0, BARREL_Y, -recHalf + 0.012);
  } else {
    bakeAt(metalParts, latheZ([[0, barLen / 2], [barR, barLen / 2], [barR, -barLen / 2 + 0.0012], [barR - 0.0012, -barLen / 2], [barR * 0.55, -barLen / 2]], 20), C_BARREL, 0, BARREL_Y, barCenterZ);
    bakeAt(metalParts, latheZ([[barR * 0.55, -barLen / 2], [barR * 0.55, -barLen / 2 + 0.025], [0, -barLen / 2 + 0.025]], 14), C_GROOVE, 0, BARREL_Y, barCenterZ, 0, 0, 0, 'flat');
    // 銃身の付け根の帯とピン
    for (const k of [0.18, 0.46] as const) {
      tubeZ(metalParts, C_DARK, barR + 0.0028, 0.009, 0, BARREL_Y, barFrontZ + barLen * k, true);
    }
    if (det.barrelProfile === 'fluted') {
      const flN = 6;
      for (let i = 0; i < flN; i += 1) {
        const a = (i / flN) * Math.PI * 2;
        boxP(
          metalParts,
          C_GROOVE,
          0.003,
          0.003,
          barLen * 0.55,
          Math.cos(a) * barR * 0.92,
          BARREL_Y + Math.sin(a) * barR * 0.92,
          barCenterZ,
          0,
          0,
          0,
          'flat',
        );
      }
    } else if (det.barrelProfile === 'heavy') {
      tubeZ(metalParts, C_DARK, barR + 0.008, barLen * 0.5, 0, BARREL_Y, barCenterZ + barLen * 0.22, true);
    }
  }

  // ── ハンドガード ──
  switch (sil.handguard) {
    case 'none':
      break;
    case 'slim': {
      bakeAt(metalParts, chamferBox(gauge + 0.014, gauge + 0.014, barLen * 0.62, 0.004), C_DARK, 0, BARREL_Y, barCenterZ + barLen * 0.12);
      for (const sx of [-1, 1] as const) {
        for (let i = 0; i < 3; i += 1) {
          boxP(metalParts, C_GROOVE, 0.003, gauge * 0.6, 0.012, sx * (gauge * 0.5 + 0.008), BARREL_Y, barCenterZ + (i - 1) * 0.03, 0, 0, 0, 'flat');
        }
      }
      break;
    }
    case 'rail': {
      bakeAt(metalParts, chamferBox(gauge + 0.02, gauge + 0.02, barLen * 0.7, 0.004), C_DARK, 0, BARREL_Y, barCenterZ + barLen * 0.05);
      for (const sx of [-1, 1] as const) {
        for (let i = 0; i < 3; i += 1) {
          boxP(metalParts, C_GROOVE, 0.004, 0.01, 0.03, sx * (gauge * 0.5 + 0.012), BARREL_Y, barCenterZ + (i - 1) * 0.045, 0, 0, 0, 'flat');
        }
      }
      break;
    }
    case 'wood': {
      bakeAt(polyParts, chamferBox(gauge + 0.022, gauge + 0.022, barLen * 0.7, 0.006), C_WOOD, 0, BARREL_Y - 0.004, barCenterZ + barLen * 0.1);
      boxP(polyParts, C_WOOD_HI, gauge * 0.5, 0.004, barLen * 0.6, 0, BARREL_Y + gauge * 0.5, barCenterZ + barLen * 0.1, 0, 0, 0, 'flat');
      break;
    }
    case 'shroud': {
      bakeAt(metalParts, chamferBox(gauge + 0.03, gauge + 0.03, barLen * 0.85, 0.005), C_DARK, 0, BARREL_Y, barCenterZ);
      const vn = Math.max(3, det.ventSlots || 5);
      for (let i = 0; i < vn; i += 1) {
        const zz = barCenterZ - barLen * 0.32 + (i * (barLen * 0.64)) / (vn - 1);
        for (const sx of [-1, 1] as const) {
          boxP(metalParts, C_GROOVE, 0.004, gauge * 0.9, 0.01, sx * (gauge * 0.5 + 0.014), BARREL_Y, zz, 0, 0, 0, 'flat');
        }
      }
      break;
    }
    case 'vented': {
      bakeAt(metalParts, chamferBox(gauge + 0.034, gauge + 0.03, barLen * 0.8, 0.005), C_DARK, 0, BARREL_Y, barCenterZ);
      const vn = Math.max(3, det.ventSlots || 4);
      for (let i = 0; i < vn; i += 1) {
        const zz = barCenterZ - barLen * 0.3 + (i * (barLen * 0.6)) / (vn - 1);
        boxP(metalParts, C_GROOVE, gauge + 0.04, 0.006, 0.014, 0, BARREL_Y + 0.006, zz, 0, 0, 0, 'flat');
        boxP(metalParts, C_GROOVE, gauge + 0.04, 0.006, 0.014, 0, BARREL_Y - 0.01, zz, 0, 0, 0, 'flat');
      }
      for (const sx of [-1, 1] as const) {
        boxP(metalParts, C_RIM, 0.006, 0.012, barLen * 0.7, sx * (gauge + 0.02), BARREL_Y + 0.012, barCenterZ, 0, 0, 0, 'flat');
      }
      break;
    }
    default:
      assertNever(sil.handguard);
  }

  // ── 上面レール ──
  if (det.railTop !== 'none') {
    const railLen = det.railTop === 'full' ? recD * 0.7 : recD * 0.34;
    buildRailTop(railLen, -recD * 0.1, r.h / 2 + 0.006, r.w * 0.6);
  }

  // ── アイアンサイト(scope機は省略=光学優先) ──
  // R49: BO3参考画像スタイルへ統一 — 極小浮遊ドット(赤橙)。旧・前照星の黒ポスト箱+
  // 太い琥珀ビードは視界を塞ぐ主因だったため撤去し、支柱なしで浮かぶマイクロドットへ置換。
  // R50: ベゼルリングはユーザー要望で全撤去(円形不要)。フレームは「耳」2本が担う —
  // 参考画像に寄せて長く・細く(h0.065/w0.005、ロール0.34→0.18でほぼ垂直)、先端+基部に琥珀点。
  // R57⑧ 二重ドット根絶: 着脱光学(reflex/holo/… = OPTIC_SPECS)またはレガシー telescopic を
  // 装着している時はアイアンのビード/前照星ドット・耳を一切描かず、光学のドット「だけ」を出す
  // (アイアンと光学のドットが中央付近で重なる二重表示を構造的に排除する)。光学未装着時のみ
  // アイアンのドットを出す。resolveSightY も同条件で光学側sightYを返すため、ADS収束Yは常に
  // 「実際に描画されている唯一のサイト」と一致する(サイト契約: buildGunBody↔resolveSightY双方向)。
  const ironSuppressedByOptic =
    OPTIC_SPECS[resolveOpticId(def)] !== undefined || attachments.includes('telescopic');
  if (!sil.scope && !ironSuppressedByOptic) {
    const amberMat = getAccent(0xffab1e); // 琥珀ファイバ(耳のアクセント。shared+disposeSharedで解放)
    const microMat = getAccent(0xff3b1a); // BO3風・浮遊マイクロドット(赤橙、照準点=着弾点)
    const amberDot = (x: number, y: number, z: number, r: number): void => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), amberMat);
      d.position.set(x, y, z);
      gun.add(d);
    };
    const microDot = (x: number, y: number, z: number, r: number): void => {
      const d = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), microMat);
      d.userData.aimDot = IRON_DOT_REACH;
      d.position.set(x, y, z);
      gun.add(d);
    };
    // R59 SIGHT-CORE: 持ち上げ狙点(sil.sightY / MODEL_SIGHT_Y / carryHandle)の解決。
    // buildGunBody(焼きドット/耳Y)・光学ハウジングY・resolveSightY が同一関数=3点整合。
    const ovSight = sightYOverride(sil, resolveModelKey(def));
    if (det.iron === 'bead' && ovSight === null) {
      if (def.shape === 'launcher') {
        // ランチャー: マウンティングポスト+浮遊マイクロドット(R50: アパーチャリングは撤去=円形不要)。
        // ADS時にドット(y=0.088)が射線へ来る — resolveSightY 0.088 と一致させること。
        // これにより太い発射筒がカメラより下に逃げ、ドット越しに視界が通る。
        const RING_Y = 0.088;
        const RING_Z = -recHalf * 0.35; // レシーバ前方寄りの位置
        // マウンティングポスト(レシーバ天板 r.h/2 〜 ドット下 RING_Y-0.012 で止め、ドットを浮かせる)
        boxP(metalParts, C_DARK, 0.009, RING_Y - 0.012 - r.h / 2, 0.009, 0, (r.h / 2 + RING_Y - 0.012) / 2, RING_Z);
        // 浮遊マイクロドット(着弾点の直感的な目安)
        microDot(0, RING_Y, RING_Z - 0.005, 0.0021);
      } else {
        // ショットガン等: バレル上の前照星(R49: 浮遊マイクロドット。resolveSightY契約は
        // 個別Meshのマイクロドット中心Yで満たす)。R50: リング撤去(円形不要、ドットのみ)。
        // Fix-7: SG3種(shotgun-pump/double)の bead Y を +0.016 引き上げ(レシーバ上端突出を解消)
        // R51: BEAD_FLOAT を加算しドットを浮かせる(視界改善。musket早期分岐と同一定数)。
        const isSgBead = def.shape === 'shotgun-pump' || def.shape === 'shotgun-double'
          || (!def.shape && def.class === 'shotgun');
        const beadY = BARREL_Y + gauge * 0.6 + (isSgBead ? 0.016 : 0) + BEAD_FLOAT;
        const amberZ = barFrontZ + 0.024;
        microDot(0, beadY, amberZ, 0.0021);
      }
    } else if (det.iron !== 'none') {
      // R49: 前照星の黒ポスト箱+太い琥珀ビードを撤去し、支柱なしで浮かぶマイクロドットへ統一
      // (BO3参考画像スタイル)。狙点=resolveSightY IRON_POST_Y に一致・凍結(x0/z0.14 は不変)。
      // R51: ユーザー要望「ドットをもう少し浮かせて」— 0.062→IRON_POST_Y(0.075)。
      // R59: 持ち上げ機(FAMAS/SG550/SCAR-H/AA-12/USAS/DP-29 等)は ovSight の高さで
      // 「遮蔽物の上から覗く」。bead 機でも ovSight があればこの post 様式で描く(USAS)。
      const dotY = ovSight ?? IRON_POST_Y;
      microDot(0, dotY, 0.14, 0.0021);
      // R58 E1: 拳銃系は狙点マイクロドット(z0.14 契約=不変)の直下へ「リアノッチ塊」を接地させ、
      // 銃口寄りに小フロントブレードを立てる(ライフル式の耳=クワガタの代替)。塊は装飾(metalParts
      // へ merge=+0DC)でドットYには一切触れない=サイト契約維持。フロントブレードは開放スライド式のみ
      // 本体が描く(revolver は painter=paintGp100 が高ブレードを描くため二重にしない)。
      if (isPistolFamily) {
        const notchZ = 0.14; // 狙点ドットZ(契約)
        // リアノッチ土台: レシーバ/スライド後端 → ドット直下 を橋渡しして浮遊ドットを接地
        // (CZ75 等の持ち上げ機は土台が自動で高くなり「フレーム上のリアサイトタワー」になる)
        const baseBot = Math.min(r.h / 2 - 0.004, dotY - 0.03);
        const baseTop = dotY - 0.006;
        const baseCz = (notchZ + recHalf) / 2;
        const baseDepth = notchZ - recHalf + 0.02;
        // R59: 持ち上げ拳銃(CZ75=露出ハンマー越え 0.104)は土台が自動で高くなるため、幅を絞って
        // 「リアサイトタワー」化(標的の遮蔽面積を減らす)。標準機(0.075)は従来幅=視覚不変。
        const baseW = dotY > 0.09 ? r.w * 0.4 : r.w * 0.6;
        boxP(metalParts, C_DARK, baseW, baseTop - baseBot, baseDepth, 0, (baseTop + baseBot) / 2, baseCz, 0, 0, 0, 'flat');
        // 後ろの面の滑り止め
        for (let i = 0; i < 6; i += 1) {
          const y = baseTop - 0.006 - i * 0.0056;
          if (y < baseBot + 0.004) break;
          boxP(metalParts, C_RAIL, baseW * 0.78, 0.0022, 0.0016, 0, y, baseCz + baseDepth / 2, 0, 0, 0, 'flat');
        }
        // 角ノッチの左右壁(ドットを挟む極小2ポスト。ライフル式の長い耳ではない小塊)
        for (const sx of [-1, 1] as const) {
          boxP(metalParts, 0x6a7e9a, 0.007, 0.012, 0.014, sx * 0.014, dotY - 0.003, notchZ, 0, 0, 0, 'flat');
        }
        // フロントブレード(スライド式のみ。銃口寄りのスライド上に立つ細い前照星)
        if (!sil.cylinder) {
          boxP(metalParts, C_DARK, 0.006, 0.018, 0.01, 0, BARREL_Y + 0.03, barFrontZ + 0.03, 0, 0, 0, 'flat');
        }
      } else if (dotY >= 0.1) {
        // ── R59 リアタワー耳(大きく持ち上げた機: FAMAS/SG550/SCAR-H/AA-12/USAS/DP-29) ──
        // 遮蔽物(キャリーハンドル/パンマグ/レシーバハンプ)の上に立つ後照星タワー。狙点ドット(z0.14)
        // を挟む2本の細い照門耳+レシーバ天面まで届く支柱+耳をつなぐ下部ブリッジで確実に「接地」させる。
        // 耳内側面 x≈0.0115 / ブリッジ上端 dotY-0.0195 は射線コリドー(|x|<0.006, |y-dotY|<0.006)の外。
        const towerX = 0.0145;
        const earPy = dotY - 0.005;
        for (const sx of [-1, 1] as const) {
          // 支柱: レシーバ天面 → 耳下部(z=0.14 はどの持ち上げ機でもレシーバ天面の上=必ず接地)
          boxP(metalParts, 0x6a7e9a, 0.006, earPy - 0.02 - r.h / 2, 0.01, sx * towerX, (r.h / 2 + earPy - 0.02) / 2, 0.14);
          // 照門耳(クワガタ様式のまま短く。先端がわずかに開くロール 0.10)
          boxP(metalParts, 0x6a7e9a, 0.006, 0.05, 0.012, sx * towerX, earPy, 0.14, 0, 0, sx * 0.10);
          // 琥珀点: 基部(ブリッジ端)+ 先端(耳の開き先)— 既存耳と同じ 2+2 構成
          amberDot(sx * (towerX - 0.001), dotY - 0.016, 0.137, 0.0024);
          amberDot(sx * (towerX + 0.0025), earPy + 0.025, 0.137, 0.0024);
        }
        // 下部ブリッジ(左右タワーを繋ぐ照門座。ドット直下=コリドー外)
        boxP(metalParts, C_DARK, towerX * 2 + 0.006, 0.005, 0.012, 0, dotY - 0.022, 0.14, 0, 0, 0, 'flat');
      } else {
        // ── 前方ウイング耳(従来のクワガタ様式=標準機) ──
        // R50: 長く(h 0.065)・細く、R51: 耳X ±0.038。R59 接地の根治:
        //  (1) 耳列の z を「バレル前端より 0.03 内側」へクランプ(小型機で耳が銃口より前へ
        //      浮いていた=何にも繋がらない棒に見えた)。
        //  (2) 左右の基部支柱を繋ぐ「クロスバー」をバレル/ハンドガード上面に追加し、
        //      サイトブロックとして本体へ物理的に接続(旧: 支柱がバレル脇の空中で終端)。
        //  (3) 耳をわずかに厚く(w0.005→0.006 / d0.008→0.011)・ロール 0.18→0.14 でほぼ垂直へ
        //      (「曲がった薄板」に見える問題の緩和)。
        // full-rail機は耳を少し上げて上端レール線に枠を揃える(+0.006)。
        const earPy = dotY - 0.005 + (det.railTop === 'full' ? 0.006 : 0);
        const earZ = Math.max(-recD - 0.006, barFrontZ + 0.03);
        const crossY = BARREL_Y + gauge * 0.5 + 0.0035;
        boxP(metalParts, 0x6a7e9a, 0.082, 0.007, 0.012, 0, crossY, earZ); // 接地クロスバー
        for (const sx of [-1, 1] as const) {
          // 基部支柱(クロスバー端 → 耳基部)。耳と同じ幅/奥行で一体に見せる。
          boxP(metalParts, 0x6a7e9a, 0.006, earPy - crossY, 0.011, sx * 0.038, (crossY + earPy) / 2, earZ);
          // Fix-1: 後照星耳は明るいミリタリーグレー(0x6a7e9a)= 暗ステージでも照門が読める
          boxP(metalParts, 0x6a7e9a, 0.006, 0.065, 0.011, sx * 0.038, earPy, earZ, 0, 0, sx * 0.14);
          amberDot(sx * 0.031, dotY - 0.011, earZ - 0.003, 0.0024);
          amberDot(sx * 0.0425, earPy + 0.032, earZ - 0.003, 0.0024);
        }
      }
    }
  }

  // ── グリップ + トリガーガード ──
  {
    const wood = det.grip === 'wood';
    // 指の当たりと、後ろの張り出しを持つ輪郭。座標は握りの中心から(後ろが+z)
    bakeAt(polyParts, prismX([
      [-0.027, 0.066], [-0.025, 0.044], [-0.029, 0.03], [-0.025, 0.012], [-0.029, -0.004], [-0.025, -0.022], [-0.029, -0.038],
      [-0.027, -0.066], [0.028, -0.07], [0.031, -0.062], [0.024, -0.02], [0.027, 0.026], [0.034, 0.052], [0.043, 0.066],
    ], 0.056, 0.01), wood ? C_WOOD : C_GRIP, 0, -0.1, 0.1, -0.3, 0, 0);
    // 滑り止めの張り板
    for (const sx of [-1, 1] as const) {
      bakeAt(polyParts, prismX([[-0.018, 0.034], [-0.02, -0.046], [0.018, -0.05], [0.018, 0.03]], 0.0022, 0.0008), wood ? C_WOOD_HI : C_POLY, sx * 0.0283, -0.1, 0.1, -0.3, 0, 0);
      if (wood) continue;
      for (let row = 0; row < 8; row += 1) {
        for (let k = 0; k < 4; k += 1) {
          const ly = 0.024 - row * 0.009;
          const lz = -0.012 + k * 0.0085 + (row % 2) * 0.003;
          boxP(polyParts, C_GRIP, 0.0018, 0.0036, 0.0036, sx * 0.0297, -0.1 + ly * 0.955 + lz * 0.296, 0.1 - ly * 0.296 + lz * 0.955, -0.3 + Math.PI / 4, 0, 0, 'flat');
        }
      }
    }
    boxP(metalParts, C_DARK, 0.04, 0.009, 0.052, 0, -0.1715, 0.121, -0.3, 0, 0, 'flat');
    // 引き金と用心金
    bakeAt(metalParts, prismX([[0.004, 0.012], [0.0, -0.002], [-0.002, -0.014], [-0.009, -0.02], [-0.004, -0.02], [0.006, -0.012], [0.01, 0.0], [0.012, 0.012]], 0.007, 0.0018), C_POLISH, 0, -0.04, 0.035);
    bakeAt(metalParts, prismX([
      [-0.034, 0.02], [-0.034, -0.014], [-0.022, -0.028], [0.05, -0.028], [0.066, -0.018], [0.062, -0.012], [0.048, -0.021],
      [-0.019, -0.021], [-0.027, -0.012], [-0.027, 0.02],
    ], 0.012, 0.002), C_DARK, 0, -0.046, 0.026);
    // 弾倉止め
    if (sil.feed !== 'none') {
      for (const sx of [-1, 1] as const) {
        boxP(metalParts, C_POLISH, 0.005, 0.009, 0.014, sx * (r.w / 2 + 0.001), -r.h / 2 + 0.016, 0.026, 0, 0, 0, 'flat');
      }
    }
  }

  // 拳銃は弾倉がグリップ内に収まるため feed:'none' だが、リロードでは
  // 弾倉本体が必要。グリップ内部に収納した可動マガジンを別ノードにし、
  // restでは底板だけが見え、下降時にグリップから引き出される構造にする。
  if (sil.magInGrip && sil.feed === 'none') {
    const mv = newMovable('vm:magazine');
    bakeAt(
      mv.poly,
      chamferBox(0.038, 0.105, 0.044, 0.003),
      C_POLY,
      0,
      -0.122,
      0.1,
      0.3,
      0,
      0,
    );
    boxP(mv.metal, C_RIM, 0.044, 0.009, 0.05, 0, -0.174, 0.116, 0.3, 0, 0, 'flat');
    for (let i = 0; i < 3; i += 1) {
      boxP(mv.poly, C_GROOVE, 0.039, 0.004, 0.038, 0, -0.114 - i * 0.018, 0.108, 0.3, 0, 0, 'flat');
    }
  }

  // ── 給弾部(着脱弾倉/フォアエンドは可動 vm:*) ──
  switch (sil.feed) {
    case 'mag-curved':
    case 'mag-straight': {
      const mv = newMovable('vm:magazine');
      // R57⑦: 拡張=延長 / クイック=短小 / 無=標準 の3段で弾倉長を描き分ける。
      const curved = sil.feed === 'mag-curved';
      const h = curved ? (extendedMag ? 0.18 : quickMag ? 0.1 : 0.13) : (extendedMag ? 0.2 : quickMag ? 0.11 : 0.15);
      const cy = curved ? (extendedMag ? -0.135 : quickMag ? -0.095 : -0.11) : (extendedMag ? -0.145 : quickMag ? -0.1 : -0.12);
      const z0 = sil.feedZ ?? (curved ? -0.04 : -0.02);
      const len = curved ? 0.062 : 0.056;
      const width = curved ? 0.042 : 0.038;
      // 下へ行くほど前へ曲がる輪郭。t=0が口、1が底
      const top = cy + h * 0.5;
      const bend = (t: number): number => (curved ? -0.046 * t * t * (h / 0.13) : 0);
      const steps = [0, 0.2, 0.4, 0.6, 0.8, 1];
      const outline = (front: number, rear: number): Array<[number, number]> => [
        ...steps.map((t): [number, number] => [front + bend(t), top - h * t]),
        ...steps.map((t): [number, number] => [rear + bend(t), top - h * t]).reverse(),
      ];
      bakeAt(mv.poly, prismX(outline(-len / 2, len / 2), width, 0.004), C_POLY, 0, 0, z0);
      // 側面の補強の畝と、残弾の穴
      for (const dz of [-0.014, 0.008] as const) {
        bakeAt(mv.poly, prismX(outline(dz - 0.0035, dz + 0.0035).map(([z, y]): [number, number] => [z, THREE.MathUtils.clamp(y, top - h + 0.012, top - 0.018)]), width + 0.004, 0.0018), C_POLY, 0, 0, z0);
      }
      for (let i = 0; i < 4; i += 1) {
        const t = 0.3 + i * 0.15;
        boxP(mv.metal, C_GROOVE, width + 0.0012, 0.0042, 0.0042, 0, top - h * t, z0 + len * 0.36 + bend(t), 0, 0, 0, 'flat');
      }
      // 底板
      const slope = Math.atan(curved ? 0.092 * (h / 0.13) / h : 0);
      boxP(mv.metal, C_DARK, width + 0.006, 0.012, len + 0.008, 0, top - h - 0.004, z0 + bend(1), -slope, 0, 0, 'flat');
      break;
    }
    case 'horizontal': {
      const mv = newMovable('vm:magazine');
      bakeAt(mv.poly, chamferBox(0.05, 0.03, 0.16 * bs, 0.004), C_POLY, 0, 0.055, barCenterZ + 0.02);
      for (let i = 0; i < 5; i += 1) {
        boxP(mv.poly, C_GROOVE, 0.05, 0.004, 0.006, 0, 0.07, barCenterZ - 0.05 + i * 0.025, 0, 0, 0, 'flat');
      }
      break;
    }
    case 'drum': {
      const mv = newMovable('vm:magazine');
      tubeZ(mv.poly, C_POLY, 0.07, 0.05, 0, -0.12, sil.feedZ ?? -0.02, true);
      for (const a of [0.6, 2.2] as const) {
        boxP(mv.metal, C_RIM, 0.11, 0.006, 0.03, 0, -0.12, (sil.feedZ ?? -0.02) + 0.026, 0, 0, a, 'flat');
      }
      break;
    }
    case 'box': {
      const mv = newMovable('vm:magazine');
      bakeAt(mv.poly, chamferBox(0.068, 0.12, 0.078, 0.005), C_POLY, 0, -0.105, sil.feedZ ?? -0.05);
      boxP(mv.metal, C_RIM, 0.07, 0.01, 0.08, 0, -0.05, sil.feedZ ?? -0.05, 0, 0, 0, 'flat');
      break;
    }
    case 'belt': {
      bakeAt(metalParts, chamferBox(0.09, 0.11, 0.13, 0.005), C_DARK, 0, -0.1, -0.05);
      for (let i = 0; i < 4; i += 1) {
        boxP(polishParts, C_BRASS, 0.012, 0.016, 0.012, 0.012 - i * 0.008, -0.03 - i * 0.006, -0.1 - i * 0.004, 0, 0, 0.3, 'flat');
      }
      break;
    }
    case 'tube': {
      tubeZ(metalParts, C_BARREL, 0.015, 0.22 * bs, 0, -0.025, -0.24 * bs, true);
      const mv = newMovable('vm:forend');
      bakeAt(mv.poly, chamferBox(0.055, 0.045, 0.12, 0.006), C_POLY, 0, -0.03, -0.16);
      for (let i = 0; i < 4; i += 1) {
        boxP(mv.poly, C_GROOVE, 0.057, 0.004, 0.008, 0, -0.008, -0.2 + i * 0.026, 0, 0, 0, 'flat');
      }
      break;
    }
    case 'none':
      break;
    default:
      assertNever(sil.feed);
  }

  // ── ストック ──
  const stockZ = recHalf + 0.05 * bs;
  switch (sil.stock) {
    case 'none':
      break;
    case 'fixed': {
      const wood = det.grip === 'wood';
      bakeAt(
        wood ? polyParts : metalParts,
        prismX([[-0.066, 0.04], [-0.064, -0.04], [-0.02, -0.042], [0.06, -0.05], [0.065, 0.036], [0.05, 0.044]], 0.059, 0.009),
        wood ? C_WOOD : C_DARK, 0, -0.018, stockZ + 0.04,
      );
      // 肩当ての板と溝
      bakeAt(polyParts, prismX([[-0.007, 0.046], [-0.007, -0.052], [0.005, -0.05], [0.01, -0.02], [0.01, 0.02], [0.005, 0.044]], 0.06, 0.005), C_POLY, 0, -0.016, stockZ + 0.108);
      for (let i = 0; i < 5; i += 1) boxP(polyParts, C_GROOVE, 0.052, 0.003, 0.002, 0, 0.008 - i * 0.012, stockZ + 0.1182, 0, 0, 0, 'flat');
      if (det.barrelProfile === 'fluted') {
        boxP(metalParts, C_DARK, 0.03, 0.02, 0.08, 0, 0.03, stockZ + 0.03);
      }
      break;
    }
    case 'folding': {
      bakeAt(metalParts, chamferBox(0.04, 0.05, 0.09, 0.005), C_DARK, 0.035, -0.01, stockZ);
      tubeZ(metalParts, C_POLISH, 0.0085, 0.056, 0.035, -0.01, stockZ - 0.046, true);
      for (const dz of [-0.02, 0.02] as const) boxP(metalParts, C_GROOVE, 0.042, 0.03, 0.006, 0.035, -0.01, stockZ + dz, 0, 0, 0, 'flat');
      break;
    }
    case 'skeleton': {
      bakeAt(metalParts, prismX([[-0.07, 0.036], [-0.07, 0.016], [0.05, 0.02], [0.05, -0.04], [-0.05, -0.044], [-0.07, -0.056], [0.068, -0.062], [0.068, 0.036]], 0.034, 0.004), C_DARK, 0, 0, stockZ + 0.05);
      boxP(polyParts, C_POLY, 0.044, 0.104, 0.012, 0, -0.012, stockZ + 0.122);
      break;
    }
    // R58 新ストック(wire=ワイヤー枠 / thumbhole=サムホール / wood=木製固定)。
    // Phase B は本体で描かず painter が固有ストックを描く(未使用時=視覚不変)。case を用意して
    // assertNever を満たす(型に stock 値を足したので switch を網羅させる)。
    case 'wire':
    case 'thumbhole':
    case 'wood':
      break;
    default:
      assertNever(sil.stock);
  }
  // スリングループ(静的・長物のみ)
  if (sil.stock !== 'none') {
    const loop = new THREE.TorusGeometry(0.008, 0.0025, 6, 10);
    bakeAt(metalParts, loop, C_DARK, -(r.w / 2), -0.02, stockZ - 0.02, Math.PI / 2, 0, 0, 'flat');
  }

  // ── 排莢ポート(右面インセット) + ボルト面 + ブラスデフレクタ ──
  if (det.ejectionPort) {
    const px = r.w / 2 + 0.001;
    const pz = -recD * 0.12;
    boxP(metalParts, C_GROOVE, 0.004, 0.027, 0.056, px - 0.0005, 0.01, pz, 0, 0, 0, 'flat');
    for (const dy of [-0.016, 0.016] as const) boxP(metalParts, C_BASE, 0.006, 0.0045, 0.064, px, 0.01 + dy, pz, 0, 0, 0, 'flat');
    for (const dz of [-0.031, 0.031] as const) boxP(metalParts, C_BASE, 0.006, 0.036, 0.0045, px, 0.01, pz + dz, 0, 0, 0, 'flat');
    tubeZ(polishParts, C_POLISH_HI, 0.0085, 0.044, px - 0.004, 0.01, pz, true);
    boxP(metalParts, C_DARK, 0.004, 0.01, 0.058, px + 0.0015, -0.012, pz, 0, 0, -0.5, 'flat');
    if (det.brassDeflector) {
      boxP(metalParts, C_RIM, 0.014, 0.02, 0.02, px + 0.004, 0.006, pz + 0.03, 0, -0.5, 0, 'flat');
    }
  }

  // ── チャージング/ボルトハンドル(可動) ──
  if (det.charging === 'rear') {
    const mv = newMovable('vm:charging');
    boxP(mv.polish, C_POLISH, 0.04, 0.014, 0.014, 0, r.h / 2 + 0.006, recHalf - 0.02, 0, 0, 0, 'flat');
    boxP(mv.polish, C_POLISH, 0.012, 0.012, 0.05, 0, r.h / 2 + 0.006, recHalf + 0.005, 0, 0, 0, 'flat');
  } else if (det.charging === 'side') {
    const mv = newMovable(sil.boltHandle ? 'vm:bolt' : 'vm:charging');
    // R58 A5: ロッド/ノブの x を r.w/2 相対にする(旧・固定 0.05/0.066 は受け幅非追従で MP5SD 等の細身
    // 受け(半幅0.033)でノブが約3cm浮いた)。generic AR(r.w0.075)では従来値と完全一致=視覚不変。
    const sideX = r.w / 2 + 0.0125;
    boxP(mv.polish, C_POLISH, 0.012, 0.012, 0.04, sideX, 0.012, 0.06, 0, 0, 0, 'flat');
    boxP(mv.polish, C_POLISH, 0.016, 0.008, 0.008, r.w / 2 + 0.005, 0.012, 0.06, 0, 0, 0, 'flat');
    const knob = new THREE.SphereGeometry(0.012, 14, 10);
    bakeAt(mv.polish, knob, C_POLISH_HI, r.w / 2 + 0.0285, 0.012, 0.06, 0, 0, 0, 'flat');
  }

  // ── 一体型光学(スコープ)── ③透過根治
  // 主筒を openEnded 化(接眼キャップ除去)、ベゼル/前アクセントを中空アニュラス(RingGeometry)
  // へ差し替えて bore 中心を開放。接眼→透明glassR→開放bore→透明glassF→ワールド の視軸を通す。
  // 座標(s.y)不変で resolveSightY 契約に無影響。glassScope+renderOrder=2 で近接ソート安定。
  if (sil.scope) {
    const s = sil.scope;
    // openEnded 主筒(キャップ無し)。共有 cyl16 は openEnded=false のため fresh を焼く(temps 経由で dispose)。
    const tube = new THREE.CylinderGeometry(s.r, s.r, s.len, 16, 1, true);
    bakeAt(metalParts, tube, C_DARK, 0, s.y, -0.02, Math.PI / 2, 0, 0, 'gradY');
    // 前後ベゼルは中空アニュラス(既定XY面=±Z向き・無回転)。polishParts へ merge=+0DC。
    for (const zz of [-0.02 - s.len / 2 + 0.01, -0.02 + s.len / 2 - 0.01] as const) {
      const bezel = new THREE.RingGeometry(s.r - 0.001, s.r + 0.006, 20);
      bakeAt(polishParts, bezel, C_POLISH, 0, s.y, zz, 0, 0, 0, 'flat');
    }
    // タレット(上/横)は bore を塞がない位置なのでソリッドのまま。
    for (const zz of [-0.03, 0.03] as const) {
      boxP(metalParts, C_DARK, 0.03, 0.04, 0.022, 0, s.y - 0.03, zz);
    }
    boxP(polishParts, C_POLISH, 0.02, 0.022, 0.024, 0, s.y + s.r, -0.02);
    boxP(polishParts, C_POLISH, 0.024, 0.02, 0.02, s.r, s.y, -0.02);
    const frontZ = -0.02 - s.len / 2;
    // 前アクセントリングも中空アニュラス(accentFam へ merge)。bore 中心を開放。
    const accRing = new THREE.RingGeometry(s.r - 0.001, s.r + 0.006, 20);
    bakeAt(accentFam, accRing, def.tracerColor, 0, s.y, frontZ + 0.004, 0, 0, 0, 'flat');
    // レンズ(glassScope・透過・renderOrder=2)。CircleGeometry の最初=対物 glassF(=s.y)を維持。
    const glassF = new THREE.Mesh(new THREE.CircleGeometry(s.r * 0.86, 20), glassScope);
    glassF.rotation.y = Math.PI;
    glassF.position.set(0, s.y, frontZ - 0.001);
    glassF.renderOrder = 2;
    const glassR = new THREE.Mesh(new THREE.CircleGeometry(s.r * 0.82, 20), glassScope);
    glassR.position.set(0, s.y, -0.02 + s.len / 2 + 0.001);
    glassR.renderOrder = 2;
    gun.add(glassF, glassR);
  }

  // ── アクセント帯(tracerColor・弱emissive) ──
  switch (sil.accentBand) {
    case 'receiver': {
      // R58 A2: 受け背の発光帯。旧・固定 z0.03-0.13 は recHalf≤0.13(d≤0.26: UZI/PM12/MCX 等)で後端が
      // レシーバ後面(recHalf)と同一平面になり後方へ琥珀発光パネルが露出した。後端を recHalf 内へクランプ
      // する(recHalf>0.13 の広い受けは rear=0.13 で従来と完全一致=視覚不変。narrow のみ前方へ詰める)。
      const rear = recHalf <= 0.13 ? recHalf - 0.014 : 0.13;
      const front = rear - 0.02;
      boxP(accentFam, def.tracerColor, r.w + 0.0016, 0.0028, rear - front, 0, 0.028, (rear + front) / 2, 0, 0, 0, 'flat');
      break;
    }
    case 'handguard':
      boxP(accentFam, def.tracerColor, gauge + 0.016, 0.008, Math.min(0.026, barLen * 0.4), 0, BARREL_Y + gauge * 0.6, barCenterZ, 0, 0, 0, 'flat');
      break;
    case 'stock':
      boxP(accentFam, def.tracerColor, 0.04, 0.014, 0.06, 0, 0.0, recHalf + 0.06 * bs, 0, 0, 0, 'flat');
      break;
    case 'slide':
      boxP(accentFam, def.tracerColor, r.w + 0.004, 0.008, Math.min(0.022, recD * 0.5), 0, r.h / 2 - 0.004, -recD * 0.12, 0, 0, 0, 'flat');
      break;
    default:
      assertNever(sil.accentBand);
  }

  // ── 回転シリンダ(可動 vm:cylinder) + エジェクターロッド ──
  // ピボット(bore中心)を group.position に置き、パーツはピボット基準ローカルで焼く。
  // rest(rotation=0)は従来と同一の見た目で、回転はローカルZ軸で in-place に回る。
  if (sil.cylinder) {
    const mv = newMovable('vm:cylinder');
    // R58 E1: シリンダーを拡大(半径0.032→0.040 / 長0.05→0.070)し frame 上端へ膨出させて
    // 「6連薬室」感を出す(旧: frame に埋没して細く小さくリボルバー胴に見えなかった)。ピボットYを
    // -0.01→0.006 へ上げて上端がレシーバ天面(r.h/2=0.04)より突出=胴が判る。回転(vm:cylinder)/
    // エジェクターロッドの構造は不変。サイト契約には無影響(dot/notch は別ジオメトリ)。
    mv.group.position.set(0, 0.006, 0.04);
    // R58-F: シリンダー本体は mv.metal(=カモ対象)へ。旧 mv.polish だと gold/diamond 装備時に
    // 拡径した主役級の胴だけ黒鋼のまま浮く(カモ乗り漏れ)。6条フルートは polish 維持=削り出し感。
    tubeZ(mv.metal, C_POLISH, 0.040, 0.070, 0, 0, 0, true);
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      boxP(mv.polish, C_GROOVE, 0.005, 0.005, 0.070, Math.cos(a) * 0.032, Math.sin(a) * 0.032, 0, 0, 0, 0, 'flat');
    }
    tubeZ(metalParts, C_DARK, 0.006, barLen * 0.7, 0, BARREL_Y - gauge * 0.6, barCenterZ, true);
  }
  if (det.hammer) {
    boxP(polishParts, C_POLISH_HI, 0.01, 0.02, 0.014, 0, r.h / 2 + 0.004, recHalf - 0.01);
  }

  // ── 拳銃スライド(可動 vm:slide) + セレーション + サイト ──
  // R58 E1: スライドをバレル銃口近く(barFrontZ)まで前方延長し露出バレルを覆う(近代セミオート化。
  // 旧: recD*0.92 で受け筒しか覆わずバレルが 65% 裸で突出=拳銃に見えなかった)。revolver は det.slide=
  // false のため対象外(バレル+アンダーラグ維持)。93R(pistol-93r)はベレッタ開放式=上面から露出バレル
  // を見せる(paint93r)ので天面を低く抑えて barrel を上へ逃がす(=開放スライド維持)。他は barrel を
  // 内包する閉鎖スライド。バレル中心Y(BARREL_Y)を跨ぐ高さにして側面から裸バレルが見えないようにする。
  if (det.slide) {
    const mv = newMovable('vm:slide');
    const openSlide = resolveModelKey(def) === 'pistol-93r';
    const slideFrontZ = barFrontZ + 0.018; // 銃口をわずかに残す
    const slideRearZ = recHalf * 0.88; // 後端(旧位置踏襲)
    const slideLen = slideRearZ - slideFrontZ;
    const slideCz = (slideRearZ + slideFrontZ) / 2;
    const slideTop = openSlide ? BARREL_Y + 0.006 : r.h / 2 + 0.007;
    const slideBot = BARREL_Y - barR + 0.002; // バレル下端をわずかに残す
    const slideCy = (slideTop + slideBot) / 2;
    bakeAt(mv.metal, chamferBox(r.w + 0.006, slideTop - slideBot, slideLen, 0.004), C_BASE, 0, slideCy, slideCz, 0, 0, 0, 'machined');
    // 後方セレーション(グリップ寄り。天面近くの横溝)
    for (let i = 0; i < 6; i += 1) {
      boxP(mv.metal, C_GROOVE, r.w + 0.008, 0.02, 0.004, 0, slideTop - 0.006, recHalf * 0.5 - i * 0.01, 0, 0, 0, 'flat');
    }
    // 後端の板と撃針の蓋
    bakeAt(mv.metal, chamferBox(r.w - 0.012, (slideTop - slideBot) * 0.78, 0.004, 0.0012), C_DARK, 0, slideCy, slideRearZ + 0.001, 0, 0, 0, 'flat');
    tubeZ(mv.metal, C_POLISH, 0.006, 0.003, 0, BARREL_Y, slideRearZ + 0.004, true);
    // 前方の滑り止め
    for (let i = 0; i < 4; i += 1) {
      boxP(mv.metal, C_GROOVE, r.w + 0.0075, slideTop - slideBot - 0.012, 0.0028, 0, slideCy, slideFrontZ + 0.022 + i * 0.008, 0, 0, 0, 'flat');
    }
    // 前後の小サイト土台(スライド上の後方ドブテイル/前方ブレード座)。狙点ドット/リアノッチは本体パスが描く。
    boxP(mv.metal, C_DARK, 0.008, 0.01, 0.008, 0, slideTop + 0.006, -recD * 0.42);
    boxP(mv.metal, C_DARK, 0.02, 0.012, 0.01, 0, slideTop + 0.006, recHalf * 0.7);
  }

  // ── マズルデバイス / サプレッサ(muzzle.z 契約: サプレッサで前進) ──
  let muzzleZ: number;
  if (suppressor) {
    const suppZ = barFrontZ - 0.06 * bs;
    bakeAt(metalParts, latheZ([[barR, 0.074], [0.022, 0.07], [0.026, 0.066], [0.026, -0.066], [0.0235, -0.07], [0.009, -0.07], [0.008, -0.05]], 24), C_DARK, 0, BARREL_Y, suppZ);
    for (const dz of [0.052, 0.044, -0.044, -0.052] as const) {
      bakeAt(metalParts, latheZ([[0.0256, 0.0025], [0.0272, 0.0012], [0.0272, -0.0012], [0.0256, -0.0025]], 24), C_POLISH, 0, BARREL_Y, suppZ + dz, 0, 0, 0, 'flat');
    }
    muzzleZ = suppZ - 0.075;
  } else {
    switch (sil.muzzle) {
      case 'none': {
        // 可視マズルクラウン: バレル外径よりわずかに太い研磨リング(edgeHi)で銃口を縁取る。
        // round=false(cyl8)で頂点半減。旧 barR*0.7 はバレル内部埋没で不可視だった
        bakeAt(polishParts, latheZ([[barR * 0.96, 0.008], [barR * 1.1, 0.006], [barR * 1.1, -0.0045], [barR * 0.94, -0.006], [barR * 0.6, -0.006], [barR * 0.55, -0.001]], 20), C_POLISH_HI, 0, BARREL_Y, barFrontZ, 0, 0, 0, 'edgeHi');
        muzzleZ = barFrontZ - 0.01 * bs;
        break;
      }
      case 'brake': {
        bakeAt(metalParts, chamferBox(gauge * 2.4, gauge * 2.0, 0.085, 0.004), C_DARK, 0, BARREL_Y, barFrontZ - 0.042);
        boxP(metalParts, C_GROOVE, gauge * 1.6, 0.006, 0.02, 0, BARREL_Y + gauge * 1.02, barFrontZ - 0.028, 0, 0, 0, 'flat');
        boxP(metalParts, C_GROOVE, gauge * 1.6, 0.006, 0.02, 0, BARREL_Y + gauge * 1.02, barFrontZ - 0.06, 0, 0, 0, 'flat');
        boxP(metalParts, C_GROOVE, 0.006, gauge * 1.3, 0.05, -gauge * 1.24, BARREL_Y, barFrontZ - 0.042, 0, 0, 0, 'flat');
        boxP(metalParts, C_GROOVE, 0.006, gauge * 1.3, 0.05, gauge * 1.24, BARREL_Y, barFrontZ - 0.042, 0, 0, 0, 'flat');
        // 可視マズルクラウン(cyl8・edgeHi 研磨リム)。ブレーキ本体前端の銃口を縁取る
        tubeZ(polishParts, C_POLISH_HI, barR * 1.02, 0.012, 0, BARREL_Y, barFrontZ - 0.004, false, 'edgeHi');
        muzzleZ = barFrontZ - 0.1;
        break;
      }
      case 'flash': {
        // 消炎器: 中空の筒と、前へ開いた4本の爪
        const fr = gauge * 0.62;
        bakeAt(metalParts, latheZ([[barR * 0.9, 0.012], [fr, 0.008], [fr, -0.012], [fr - 0.0015, -0.0135], [fr * 0.55, -0.0135], [fr * 0.5, 0.004]], 20), C_DARK, 0, BARREL_Y, barFrontZ - 0.008);
        for (let i = 0; i < 4; i += 1) {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          boxP(metalParts, C_DARK, fr * 0.42, fr * 0.62, 0.026, Math.sin(a) * fr * 0.68, BARREL_Y + Math.cos(a) * fr * 0.68, barFrontZ - 0.033, 0, 0, -a, 'flat');
        }
        muzzleZ = barFrontZ - 0.05;
        break;
      }
      case 'shroud': {
        tubeZ(metalParts, C_DARK, gauge + 0.01, 0.05, 0, BARREL_Y, barFrontZ - 0.025, true);
        muzzleZ = barFrontZ - 0.06;
        break;
      }
      default:
        muzzleZ = barFrontZ - 0.01 * bs;
        assertNever(sil.muzzle);
    }
  }
  // machine-pistol コンペンセイター(slide持ち・裸口のとき)
  if (det.slide && sil.muzzle === 'none' && !suppressor) {
    boxP(metalParts, C_DARK, gauge * 1.4, gauge * 1.2, 0.02, 0, BARREL_Y, barFrontZ - 0.01);
  }
  // R57⑦: コンペンセイター(muzzleアタッチメント)= 銃口先の有孔ブレーキ。サプレッサの長い滑らか
  // な筒とは別形状(短い箱本体+上面3ポート+左右ベント+研磨クラウン)で「付けた」ことが一目で判る。
  // metalParts/polishParts へ merge するため +0DC。muzzle 原点も僅かに前進させる。
  if (compensator) {
    const compZ = barFrontZ - 0.03 * bs;
    bakeAt(metalParts, chamferBox(gauge * 2.1, gauge * 1.9, 0.06 * bs, 0.004), C_DARK, 0, BARREL_Y, compZ);
    for (let i = 0; i < 3; i += 1) {
      boxP(metalParts, C_GROOVE, gauge * 1.5, 0.005, 0.008, 0, BARREL_Y + gauge * 0.95, compZ - 0.018 + i * 0.018, 0, 0, 0, 'flat');
    }
    for (const sx of [-1, 1] as const) {
      boxP(metalParts, C_GROOVE, 0.005, gauge * 1.1, 0.03, sx * gauge * 1.05, BARREL_Y, compZ, 0, 0, 0, 'flat');
    }
    tubeZ(polishParts, C_POLISH_HI, barR * 1.05, 0.012, 0, BARREL_Y, compZ - 0.032 * bs, false, 'edgeHi');
    muzzleZ = Math.min(muzzleZ, compZ - 0.04 * bs);
  }
  // R58 F4: painter 固有マズル(FAMAS 一体ハイダー/AWM 多ポートブレーキ/MP5SD 一体サプ/SVD スリット
  // ハイダー)は painter フックより前で muzzleZ が確定するため、その前端よりトレーサ/マズルフラッシュ
  // 原点が造形内部に埋没する。muzzleExtend で原点を造形前端まで前方(-Z)へ延長する。サプ/コンペ装着時は
  // painter マズルが skip される=延長不要(アタッチ側の muzzleZ を使う)。常に前方へ足すだけ=z<0 契約は不変。
  if (!suppressor && !compensator && sil.muzzleExtend) {
    muzzleZ -= sil.muzzleExtend;
  }

  // ── 着脱式光学(OPTIC_SPECS.housing 別)── ③スコープ種類を倍増
  // 共有ヘルパ: openEnded 筒 + 中空アニュラス + glassScope レンズの倍率スコープ管を焼く。
  // 筒/リング/マウントは metalParts/polishParts/accentFam へ merge(+0DC)、レンズのみ透明add。
  const mountedScopeTube = (
    sy: number,
    tr: number,
    tlen: number,
    cz = 0,
    accentColor = def.tracerColor,
  ): void => {
    const tube = new THREE.CylinderGeometry(tr, tr, tlen, 16, 1, true);
    bakeAt(metalParts, tube, C_DARK, 0, sy, cz, Math.PI / 2, 0, 0, 'gradY');
    for (const zz of [cz - tlen / 2 + 0.008, cz + tlen / 2 - 0.008] as const) {
      const ring = new THREE.RingGeometry(tr - 0.001, tr + 0.005, 18);
      bakeAt(polishParts, ring, C_POLISH, 0, sy, zz, 0, 0, 0, 'flat');
    }
    boxP(metalParts, C_DARK, tr * 1.3, 0.02, tlen * 0.42, 0, sy - tr - 0.012, cz, 0, 0, 0, 'flat');
    const acc = new THREE.RingGeometry(tr - 0.001, tr + 0.005, 18);
    bakeAt(accentFam, acc, accentColor, 0, sy, cz - tlen / 2 + 0.001, 0, 0, 0, 'flat');
    const lensF = new THREE.Mesh(new THREE.CircleGeometry(tr * 0.85, 18), glassScope);
    lensF.rotation.y = Math.PI;
    lensF.position.set(0, sy, cz - tlen / 2 - 0.001);
    lensF.renderOrder = 2;
    const lensR = new THREE.Mesh(new THREE.CircleGeometry(tr * 0.8, 18), glassScope);
    lensR.position.set(0, sy, cz + tlen / 2 + 0.001);
    lensR.renderOrder = 2;
    gun.add(lensF, lensR);
  };
  // 素通しドット窓: reflexDot は「最初かつ唯一の PlaneGeometry」を維持(ドリフトテスト保護)。
  // レンズは glassThin CircleGeometry(dot より前に Plane を出さない)。y は sy 固定。
  const reflexDotWindow = (sy: number, lensR: number, dotS: number, dz: number, square = 0): void => {
    // 四角い枠には、辺が枠に沿う4角形のレンズを張る
    const lens = new THREE.Mesh(
      square > 0 ? new THREE.CircleGeometry(square * Math.SQRT2, 4, Math.PI / 4) : new THREE.CircleGeometry(lensR, 18),
      glassThin,
    );
    lens.position.set(0, sy, dz);
    lens.renderOrder = 2;
    const dot = new THREE.Mesh(new THREE.PlaneGeometry(dotS, dotS), reflexDot);
    dot.position.set(0, sy, dz - 0.008);
    dot.renderOrder = 3;
    dot.userData.aimDot = lensR * 0.9;
    gun.add(lens, dot);
  };
  // 全着脱 housing は sil.scope===null ガード配下(内蔵scope機は上流で構築済み=二重build回避)。
  if (sil.scope === null) {
    const om = OPTIC_SPECS[resolveOpticId(def)];
    if (om) {
      // R58 E1後続/R59: 持ち上げ機(sil.sightY/テーブル/carryHandle)は装着光学も同じ狙点Yへ
      // マウントする(resolveSightY と同一の sightYOverride 参照=描画Y↔ADS収束Yドリフト無し。
      // 遮蔽物の下に光学が潜って不可視/遮蔽になる問題の根治)。
      const sy = sightYOverride(sil, resolveModelKey(def)) ?? om.sightY;
      switch (om.housing) {
        case 'reflex': {
          // 開口フレーム(底レール+上リム+左右ピラー)。bore を塞がず素通し。
          boxP(metalParts, C_DARK, 0.05, 0.01, 0.05, 0, sy - 0.026, 0.05, 0, 0, 0, 'flat');
          boxP(metalParts, C_DARK, 0.05, 0.006, 0.05, 0, sy + 0.022, 0.05, 0, 0, 0, 'flat');
          for (const sx of [-1, 1] as const) {
            boxP(metalParts, C_DARK, 0.006, 0.05, 0.05, sx * 0.023, sy - 0.002, 0.05, 0, 0, 0, 'flat');
          }
          reflexDotWindow(sy, 0.018, OPTIC_DOT_SIZE, 0.05, 0.021); // R57⑧: アイアン風の極小ドットへ統一
          break;
        }
        case 'holo': {
          // ホロサイト: 横長フード+後方エミッタ+四角スクリーン(PlaneGeometry)。
          boxP(metalParts, C_DARK, 0.07, 0.012, 0.055, 0, sy - 0.03, 0.05, 0, 0, 0, 'flat');
          boxP(metalParts, C_DARK, 0.012, 0.05, 0.055, -0.032, sy, 0.05, 0, 0, 0, 'flat');
          boxP(metalParts, C_DARK, 0.008, 0.05, 0.055, 0.031, sy, 0.05, 0, 0, 0, 'flat');
          boxP(metalParts, C_DARK, 0.07, 0.006, 0.012, 0, sy + 0.026, 0.03, 0, 0, 0, 'flat');
          const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.04), glassThin);
          screen.position.set(0, sy, 0.05);
          screen.renderOrder = 2;
          // R57⑧: 他光学ドットと共にアイアン風の極小ドット(OPTIC_DOT_SIZE)へ統一。
          // 旧0.012は突出して大きく視界を塞いだ(ユーザー: アイアンの小ドットに揃える)。
          const dot = new THREE.Mesh(new THREE.PlaneGeometry(OPTIC_DOT_SIZE, OPTIC_DOT_SIZE), reflexDot);
          dot.position.set(0, sy, 0.045);
          dot.renderOrder = 3;
          dot.userData.aimDot = 0.02;
          // 点を囲む輪。絵は点と同じ材質を使い、芯の色だけを拾わせる
          const halo = new THREE.Mesh(new THREE.RingGeometry(0.0092, 0.0101, 40), reflexDot);
          (halo.geometry.getAttribute('uv') as THREE.BufferAttribute).array.fill(0.5);
          halo.renderOrder = 3;
          dot.add(halo);
          gun.add(screen, dot);
          break;
        }
        case 'rmr': {
          // ピコ(ミニRMR): フレームのみ ×0.62 縮小、レティクル/レンズ中心は sy 固定。
          const f = 0.62;
          boxP(metalParts, C_DARK, 0.032, 0.008, 0.032, 0, sy - 0.016 * f, 0.05, 0, 0, 0, 'flat');
          for (const sx of [-1, 1] as const) {
            boxP(metalParts, C_DARK, 0.005, 0.03 * f, 0.03, sx * 0.014, sy, 0.05, 0, 0, 0, 'flat');
          }
          boxP(metalParts, C_DARK, 0.032, 0.005, 0.01, 0, sy + 0.016 * f, 0.045, 0, 0, 0, 'flat');
          reflexDotWindow(sy, 0.011, OPTIC_DOT_SIZE, 0.05, 0.0115); // R57⑧: アイアン風の極小ドットへ統一
          break;
        }
        case 'delta': {
          // デルタ(プリズム)サイト: コンパクト本体+上レール+etchedレティクル。
          // R59: 旧・中実 chamferBox(0.038,0.05,0.05)が照準面 sy を跨ぎ、ADS射線を全武器で
          // 完全に塞いでいた(コリドー全数検証 9/9 遮蔽)→ 底ベース+左右プリズム胴+上レールの
          // 開放「窓」構造へ再構成(bore |x|<0.012, |y-sy|<0.021 を開放)。
          boxP(metalParts, C_DARK, 0.038, 0.014, 0.05, 0, sy - 0.028, 0.05, 0, 0, 0, 'flat'); // 底ベース
          for (const sx of [-1, 1] as const) {
            boxP(metalParts, C_DARK, 0.007, 0.05, 0.05, sx * 0.0155, sy - 0.003, 0.05, 0, 0, 0, 'flat'); // プリズム胴(左右)
          }
          boxP(metalParts, C_RIM, 0.038, 0.006, 0.05, 0, sy + 0.024, 0.05, 0, 0, 0, 'flat'); // 上レール
          // R13: レンズ/ドットは筐体の射手側面(z≈0.075)より手前へ。ソリッド箱に潜ると
          // 不透明筐体が先に深度を書き、depthTestでドット断片が破棄されて見えなくなる
          reflexDotWindow(sy, 0.014, OPTIC_DOT_SIZE, 0.09); // R57⑧: アイアン風の極小ドットへ統一
          break;
        }
        case 'canted': {
          // カンテッド(副照準): 傾き意匠の小型ハウジング。ADS整合のため dot は sy 中心。
          // R59: 旧・中実 chamferBox(0.03,0.03,0.04, ロール0.5)が照準面 sy を跨ぎ全武器で射線を
          // 塞いでいた → 開放Cフレーム(ロールした底ベース+垂直サイドピラー+ロールした上フード)。
          boxP(metalParts, C_DARK, 0.028, 0.01, 0.04, 0, sy - 0.02, 0.055, 0, 0, 0.5, 'flat'); // 底ベース(傾き)
          boxP(metalParts, C_DARK, 0.006, 0.034, 0.04, 0.0145, sy - 0.002, 0.055, 0, 0, 0, 'flat'); // サイドピラー
          boxP(metalParts, C_DARK, 0.026, 0.005, 0.04, 0, sy + 0.019, 0.055, 0, 0, 0.5, 'flat'); // 上フード(傾き)
          // R13: dz を筐体の射手側面(z≈0.075)より手前へ出しドット埋没(深度オクルージョン)を回避
          reflexDotWindow(sy, 0.01, OPTIC_DOT_SIZE, 0.088); // R57⑧: アイアン風の極小ドットへ統一
          break;
        }
        case 'acog': {
          mountedScopeTube(sy, 0.024, 0.13);
          break;
        }
        case 'variable': {
          mountedScopeTube(sy, 0.026, 0.16);
          const magRing = new THREE.RingGeometry(0.026, 0.032, 16);
          bakeAt(polishParts, magRing, C_POLISH_HI, 0, sy, 0.03, 0, 0, 0, 'flat');
          break;
        }
        case 'thermal': {
          // リコン/暗視スコープ: 素通し倍率管 + 上面センサフード + 琥珀エミッタ。全画面フィルタは
          // HUD 側(sightStyle==='thermal')が担当、ここは housing + 熱センサ発光を表現。
          mountedScopeTube(sy, 0.024, 0.12);
          boxP(metalParts, C_DARK, 0.05, 0.02, 0.05, 0, sy + 0.03, -0.02, 0, 0, 0, 'flat');
          // R13: 琥珀の熱センサ発光。accentFam(固定tracerColor)ではtintが無効化されるため、
          // 単色emissive材(getAccent・非merge・shared+disposeShared解放)で対物リングを灯す
          const amberRing = new THREE.Mesh(
            new THREE.RingGeometry(0.014, 0.023, 18),
            getAccent(typeof om.tint === 'number' ? om.tint : 0xffb060),
          );
          amberRing.position.set(0, sy, -0.062);
          amberRing.rotation.y = Math.PI;
          gun.add(amberRing);
          break;
        }
        case 'hybrid': {
          // ハイブリッド: 前方に赤ドット窓(照準面=sy)、後方に倍率マグ管を同軸配置。
          boxP(metalParts, C_DARK, 0.045, 0.01, 0.04, 0, sy - 0.024, -0.02, 0, 0, 0, 'flat');
          for (const sx of [-1, 1] as const) {
            boxP(metalParts, C_DARK, 0.005, 0.045, 0.04, sx * 0.021, sy, -0.02, 0, 0, 0, 'flat');
          }
          reflexDotWindow(sy, 0.016, OPTIC_DOT_SIZE, -0.02); // R57⑧: アイアン風の極小ドットへ統一
          mountedScopeTube(sy, 0.02, 0.07, 0.06);
          break;
        }
        case 'scope':
          // 内蔵スコープ: 上流の sil.scope 分岐で構築済み(ここでは何もしない)。
          break;
        default:
          break;
      }
    }
  }
  // ── 着脱テレスコピック(レジストリ外レガシー・倍率マグ)── ③透過根治
  // 主筒 openEnded + 前後リング中空アニュラス + glassScope レンズで覗いて背後が透ける。
  if (attachments.includes('telescopic') && sil.scope === null) {
    // R58 E1後続/R59: 持ち上げ機はテレスコピックも同じ狙点Yへ(resolveSightY と同一参照)
    const ty = sightYOverride(sil, resolveModelKey(def)) ?? 0.08;
    const tr = 0.026;
    const tube = new THREE.CylinderGeometry(tr, tr, 0.14, 16, 1, true);
    bakeAt(metalParts, tube, C_DARK, 0, ty, 0.0, Math.PI / 2, 0, 0, 'gradY');
    for (const zz of [-0.06, 0.06] as const) {
      const ring = new THREE.RingGeometry(tr - 0.002, tr + 0.006, 18);
      bakeAt(polishParts, ring, C_POLISH, 0, ty, zz, 0, 0, 0, 'flat');
    }
    const gf = new THREE.Mesh(new THREE.CircleGeometry(tr * 0.86, 18), glassScope);
    gf.rotation.y = Math.PI;
    gf.position.set(0, ty, -0.069);
    gf.renderOrder = 2;
    const gr = new THREE.Mesh(new THREE.CircleGeometry(tr * 0.82, 18), glassScope);
    gr.position.set(0, ty, 0.069);
    gr.renderOrder = 2;
    gun.add(gf, gr);
  }
  // R58 F5: 既にフォアグリップ造形(painter の折りたたみ/固定垂直グリップ)を持つ機(MP7/TMP 等)は
  // 着脱グリップの固定座標焼きを描かない。ハンドガード下から分離浮遊 + painter グリップとの二重を防ぐ。
  const hasOwnForegrip =
    sil.foldingForegrip === true || (sil.foregripStyle !== undefined && sil.foregripStyle !== 'none');
  if (!hasOwnForegrip && (attachments.includes('vertical') || attachments.includes('angled'))) {
    const angled = attachments.includes('angled');
    bakeAt(polyParts, chamferBox(0.04, 0.09, 0.05, 0.005), C_POLY, 0, -0.085, -0.2 * bs, angled ? 0.5 : 0, 0, 0);
    gun.userData.foregripPost = new THREE.Vector3(0, -0.085, -0.2 * bs);
  }

  // ── R58 固有外装 painter フック(merge直前) ──
  // 共有パス(receiver/barrel/handguard/feed/stock/muzzle/sight/optic)を全て描いた後、
  // ModelKey 固有の「非サイト外装」を painter が足す(Phase B は SHAPE_PAINTERS 全空=no-op=視覚不変)。
  // painter は ctx の bake系/chamferBox/PAL/寸法/buckets/newMovable だけで描く。サイト系ジオメトリ
  // (ドット/レンズ/耳)は上の本体パスが所有し順序を保つ(契約テスト=「最初の PlaneGeometry」等に依存)。
  const painter = SHAPE_PAINTERS[resolveModelKey(def)];
  if (painter) {
    const ctx: PainterCtx = {
      metalParts, polishParts, polyParts, accentParts, accentFam, temps,
      bake, bakeAt, boxP, tubeZ, coneZ, buildRailTop, accentLine, newMovable,
      chamferBox, col, C: PAL,
      bs, gauge, barR, barLen, recD, recHalf, barCenterZ, barFrontZ, BARREL_Y, r,
      gun, def, sil, det, camoId: camo,
    };
    painter(ctx);
  }

  // ── 表面の小物と刻印(組み上がった形を測って、空いている面に付ける) ──
  {
    const colors: DecorColors = { body: C_BASE, dark: C_GROOVE, polish: C_POLISH, ink: 0x9a9ea6 };
    const spec: DecorSpec = {
      name: def.id.toUpperCase().replace(/-(AR|BR|SMG|SG|DMR|LMG|SNIPER|PISTOL|REVOLVER|PDW|MK|RL|AM)$/, ''),
      serial: serialOf(def.id),
      trigger: !det.slide && !sil.cylinder,
      front: -recHalf - barLen * 0.5,
      rear: recHalf,
    };
    const sink = (metal: THREE.BufferGeometry[], polish: THREE.BufferGeometry[]) => ({
      put: (family: 'metal' | 'polish', g: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rx = 0): void =>
        // 研磨の部品が無い銃は、小物のために描画を増やさず黒い金属に混ぜる
        bakeAt(family === 'metal' || polish.length === 0 ? metal : polish, g, color, x, y, z, rx, 0, 0, 'flat'),
    });
    const slide = movables.find((mv) => mv.group.name === 'vm:slide');
    if (slide) decorateSides([slide.metal, metalParts, polyParts], { ...spec, front: barFrontZ }, colors, sink(slide.metal, slide.polish));
    else {
      decorateSides([metalParts, polyParts], spec, colors, sink(metalParts, polishParts));
      // 照準線が低い銃と、筒の覗き口を持つ銃は、狙いの下に余裕が無ければ上を飾らない
      decorateTop([metalParts, polyParts], -recHalf - barLen * 0.4, recHalf, resolveSightY(def), colors, sink(metalParts, polishParts));
    }
  }

  // ── 系統別に1メッシュへ畳む + 可動Groupを追加 ──
  // カモ装備時はメタル/ポリマーバケツのみカモ材へ(研磨/発光帯/レンズは素のまま)。
  const addFamily = (parts: THREE.BufferGeometry[], material: THREE.Material, parent: THREE.Object3D): void => {
    if (parts.length === 0) return;
    const merged = mergeGeometries(parts, false);
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, material);
    // 脈動カモ(uCamoTime)は描画側を問わず onBeforeRender で時刻を進める
    if (material instanceof CamoStandardMaterial) mesh.onBeforeRender = tickCamoTime;
    parent.add(mesh);
  };
  addFamily(metalParts, camoMat ?? metalVC, gun);
  addFamily(polishParts, polishVC, gun);
  addFamily(polyParts, camoMat ?? polyVC, gun);
  addFamily(accentParts, accent, gun);
  for (const mv of movables) {
    addFamily(mv.metal, camoMat ?? metalVC, mv.group);
    addFamily(mv.polish, polishVC, mv.group);
    addFamily(mv.poly, camoMat ?? polyVC, mv.group);
    gun.add(mv.group);
  }
  // 焼き込みに使った一時ジオメトリ + テンプレを破棄(merge後は不要)
  for (const t of temps) t.dispose();
  for (const t of tplTemps) t.dispose();

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, BARREL_Y, muzzleZ);
  gun.add(muzzle);
  return { gun, muzzle };
}

/** 着脱できる照準器の、作り置きの形と点。点は枠より射手の側に置く(枠の奥だと隠れる) */
const BAKED_OPTICS: Partial<Record<string, BakedOptic>> = {
  reflex: { part: 'optic-reflex', dot: { z: 0.010, reach: 0.0162, window: [0.0172, 0.0172], lensZ: 0.001 } },
  holo: { part: 'optic-holo', dot: { z: 0.022, reach: 0.02, window: [0.0216, 0.0176], lensZ: 0.0, halo: true } },
  rmr: { part: 'optic-rmr', dot: { z: 0.002, reach: 0.0099, window: [0.0112, 0.0112], lensZ: -0.006 } },
  delta: { part: 'optic-delta', dot: { z: 0.018, reach: 0.0126, window: 0.0158, lensZ: 0.012 } },
  canted: { part: 'optic-canted', dot: { z: 0.016, reach: 0.009, window: 0.0125, lensZ: 0.008 } },
  hybrid: { part: 'optic-hybrid', dot: { z: -0.018, reach: 0.0144, window: [0.0160, 0.0165], lensZ: -0.034 }, tube: [[0.062, 0.0184], [-0.002, 0.0184]] },
  acog: { part: 'optic-acog', tube: [[0.064, 0.0209], [-0.068, 0.0209]] },
  variable: { part: 'optic-variable', tube: [[0.082, 0.0219], [-0.088, 0.0250]] },
  thermal: { part: 'optic-thermal', tube: [[0.062, 0.0209], [-0.064, 0.0209]] },
};

/** 作り置きの銃。まだ読めていない銃と、作り置きの無い銃は null */
function buildBakedGun(def: WeaponDef, camoId?: string | null): { gun: THREE.Group; muzzle: THREE.Object3D } | null {
  const model = gunModel(resolveModelKey(def));
  if (!model) return null;
  const om = OPTIC_SPECS[resolveOpticId(def)];
  const telescopic = (def.attachmentIds ?? []).includes('telescopic');
  const scoped = resolveSilhouette(def).scope !== null;
  const optic = scoped ? null : (om ? BAKED_OPTICS[om.housing] : telescopic ? BAKED_OPTICS.variable : null) ?? null;
  const extras = gunModel('attachments');
  // 付属品がまだ届いていない時は、全部を手続きの形で組む
  if (!extras && (def.attachmentIds ?? []).length > 0) return null;
  const camo = camoId === undefined ? resolveEquippedCamo(def.id) : camoId !== null && isKnownCamoId(camoId) ? camoId : null;
  const { glassThin, glassScope, reflexDot } = getShared();
  const mats = {
    surface: camo ? getCamoMaterial(camo, true) : getBakedMaterial(),
    lens: glassScope, window: glassThin, dot: reflexDot, iron: getAccent(0xff3b1a), tick: camo ? tickCamoTime : null,
  };
  if (isExoticShape(def.shape)) return assembleExotic(def.shape, model, mats, getAccent(def.tracerColor));
  return assembleBakedGun(def, model, extras, mats, resolveSightY(def), optic, !scoped && def.shape !== 'minigun');
}

/** 面取りした部品を1つの形にまとめる(描画を増やさない) */
function mergeSolids(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  for (const g of parts) g.deleteAttribute('uv');
  const merged = mergeGeometries(parts, false)!;
  for (const g of parts) g.dispose();
  return merged;
}

/** 刻印の番号。銃ごとに決まった5桁 */
function serialOf(id: string): string {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return `RF-${String((h >>> 0) % 100000).padStart(5, '0')}`;
}

// ADS 収束 Y を武器ごとに算出する純関数。buildGunBody のサイト焼き座標の「鏡写し」であり、
// ADS 時に各銃のサイトがカメラ空間 Y=0(画面中央=射線)へ載るよう root.position.y=-sightY を作る。
// 返す各値は buildGunBody の対応ジオメトリと必ず一致させること(片方だけ動かすと照準がずれる):
//   fists                    → 0                    (拳のみ・サイト無し)
//   built-in scope           → sil.scope.y          (buildGunBody 「一体型光学」 tubeZ(…, s.y, …))
//   reflex 着脱               → 0.08                 (buildGunBody 着脱 reflex dot.position.set(0, 0.08, …))
//   telescopic 着脱(scope無)  → 0.08                (buildGunBody 着脱 telescopic tubeZ(…, 0.08, …))
//   iron bead                → BARREL_Y + gauge*0.6 + BEAD_FLOAT (buildGunBody アイアンサイト bead microDot(…, beadY, …). R51でBEAD_FLOAT(+0.008)を加算)
//   iron post(fixed/flip/ghost)→ IRON_POST_Y(0.075)  (buildGunBody 前照星 microDot(0, IRON_POST_Y, 0.14, …)。R51でユーザー要望によりドットを浮かせる(旧0.062))
//   launcher ghost-ring        → 0.088               (buildGunBody launcher: amberDot(0, 0.088, …) ゴーストリング中心。R51では変更なし)
//   R59 持ち上げ機             → sightYOverride      (sil.sightY / MODEL_SIGHT_Y / carryHandle。bead機(USAS)でも優先=post様式へ)
export function resolveSightY(def: WeaponDef): number {
  if (def.shape === 'fists') return 0;
  // R33 特殊形状(早期分岐): 照準線を射線中心(0)に固定してADS時に武器ジオメトリが射線へ寄る。
  if (def.shape === 'shuriken-hand') return 0; // 手裏剣
  if (def.shape === 'lightning-staff') return 0; // 天雷杖(F10)
  if (def.shape === 'minigun') return 0; // ミニガン(F4)
  if (def.shape === 'bow-japanese') return 0; // 和弓(F11)
  if (def.shape === 'war-fan') return 0; // 鉄扇
  const sil = resolveSilhouette(def);
  // R58 E1: 火縄銃(musket)は buildGunBody が早期分岐でビードのみ描き、光学ハウジング/
  // ironSuppressedByOptic へ未到達。optics.ts で musket を光学非適合にした(幻レティクル根絶)ため、
  // ここでも装着光学を無視し常に物理ビードY(MUSKET_BEAD_Y)を返す。
  // これで光学装着時に OPTIC_SPECS(0.08)へドリフトしていた48mmズレを構造的に排除する(ADS収束Y=焼きビードY)。
  // R59: 旧 0.032 は火挟座レシーバ(上端0.036)を射線が貫通していたため 0.046 へ(定数は焼きビードと共有)。
  if (def.shape === 'musket') return MUSKET_BEAD_Y;
  // R58 E1後続/R59: 持ち上げ機(sil.sightY / MODEL_SIGHT_Y / carryHandle)は、アイアン狙点も
  // 装着光学マウントも同じ高さへ上がる(buildGunBody の焼きドット/耳/ハウジングと同一の
  // sightYOverride を参照=描画Y↔ADS収束Yの3点が構造的に一致・ドリフト無し)。
  // 持ち上げ機は内蔵 scope を持たない(scope 機に sightY を設定しない契約)ので scope 機と干渉しない。
  const ovCarry = sightYOverride(sil, resolveModelKey(def));
  if (ovCarry !== null) return ovCarry;
  // 光学(内蔵スコープ/着脱reflex/holo/…)は OPTIC_SPECS.sightY を単一真実源に。
  // 内蔵スコープは resolveOpticId が shape から scope-dmr/sniper/dsr を最優先で返す。
  // R58 E1: このルックアップを launcher 短絡より上へ移動。launcher に着脱光学を付けたとき
  // 光学の sightY(0.08)が有効になりドリフトが消える(旧: 0.088 短絡が光学を無視=8mmズレ)。
  const om = OPTIC_SPECS[resolveOpticId(def)];
  if (om) return om.sightY;
  // ランチャー: 光学未装着時のゴーストリングサイト中心(0.088)。ADS時に筒/レシーバを射線より
  // 下へ逃がして視界を通す。resolveOpticId==='iron'(光学無)時のみのフォールバック。
  if (def.shape === 'launcher') return 0.088;
  // レジストリ外(iron/telescopic レガシー)のフォールバック。
  const attachments = def.attachmentIds ?? [];
  if (attachments.includes('telescopic')) return 0.08;
  const det = resolveDetail(sil, def);
  if (det.iron === 'bead') {
    // Fix-7: SG3種(shotgun-pump/double) の bead sightY を +0.016 引き上げ(0.036→0.052)
    // R51: BEAD_FLOAT(+0.008) を加算しドットを浮かせる(buildGunBody bead分岐と同一定数)
    const resolvedShape = def.shape ?? classDefault(def.class);
    const isSgShape = resolvedShape === 'shotgun-pump' || resolvedShape === 'shotgun-double';
    return BARREL_Y + sil.barrelGauge * 0.6 + (isSgShape ? 0.016 : 0) + BEAD_FLOAT;
  }
  // R58 フレーム: carryHandle 機(FAMAS/SG550)は内蔵アイアン/装着光学ともハンドル最上面へ上がる。
  // buildGunBody の前照星ドット/光学housingも同じ sightYOverride を使うため 3点が構造的に一致。
  // (carryHandle 機は上流の ovCarry で返済済み=ここへは到達しない)
  // R51: iron post(fixed/flip/ghost)機の狙点。ユーザー要望「もう少しドットを浮かせて」で 0.062→IRON_POST_Y。
  return IRON_POST_Y;
}

/** サイト契約(resolveSightY)を変えず、巨大特殊形状だけ安全な画面位置へ逃がす。 */
export function resolveViewmodelAdsTarget(def: WeaponDef): THREE.Vector3 {
  if (def.shape === 'minigun' || def.shape === 'war-fan') return BRACE_ADS_TARGET.clone();
  if (def.shape === 'lightning-staff') return new THREE.Vector3(0.17, -0.13, -0.62);
  if (def.shape === 'fists') return new THREE.Vector3(0.18, -0.18, -0.49);
  if (def.shape === 'bow-japanese') return new THREE.Vector3(0.1, -0.09, -0.54);
  return new THREE.Vector3(ADS_X, -resolveSightY(def), ADS_Z);
}

export interface VisualRecoilProfile {
  readonly back: number;
  readonly pitch: number;
  readonly yaw: number;
  readonly roll: number;
}

/** ゲームプレイ照準には触れない、腕と銃だけの小さな視覚反動。 */
export function resolveVisualRecoilProfile(def: WeaponDef): VisualRecoilProfile {
  if (def.shape === 'fists') return { back: 0, pitch: 0, yaw: 0, roll: 0 };
  if (def.scope === true || def.class === 'sniper') {
    return { back: 0.18, pitch: 0.22, yaw: 0.012, roll: 0.018 };
  }
  if (def.shape === 'pistol' || def.shape === 'revolver' || def.shape === 'machine-pistol') {
    return { back: 0.038, pitch: 0.075, yaw: 0.006, roll: 0.009 };
  }
  if (def.shape === 'lightning-staff' || def.shape === 'bow-japanese') {
    return { back: 0.028, pitch: 0.05, yaw: 0.004, roll: 0.006 };
  }
  if (def.class === 'shotgun' || def.class === 'lmg' || def.class === 'launcher') {
    return { back: 0.065, pitch: 0.12, yaw: 0.007, roll: 0.011 };
  }
  return { back: 0.045, pitch: 0.09, yaw: 0.005, roll: 0.008 };
}

/** 発射炎の大きさ。1で幅およそ26cm */
function muzzleFlashSize(def: WeaponDef): number {
  switch (def.class) {
    case 'smg': return 0.82;
    case 'pistol': return def.damage >= 60 ? 1.3 : 1;
    case 'lmg': case 'br': return 1.16;
    case 'marksman': return 1.25;
    case 'shotgun': return 1.8;
    case 'sniper': return 2;
    case 'launcher': return 1.9;
    default: return 1;
  }
}

// 可動ノード(buildGunBody が name='vm:*' の Group として分離)の参照束。
// setWeapon で一度だけ引き、毎フレーム探索しない。全て optional(その銃に無ければ undefined)。
interface MovableRig {
  slide?: THREE.Object3D; // 拳銃スライド(前後)
  bolt?: THREE.Object3D; // ボルトアクション(側面ハンドル)
  charging?: THREE.Object3D; // チャージングハンドル(AR/SMG)
  magazine?: THREE.Object3D; // 着脱弾倉(リロードで落下)
  cylinder?: THREE.Object3D; // 回転シリンダ(発砲で回る)
  forend?: THREE.Object3D; // ポンプ・フォアエンド(前後)
  // R53-W1 F3: 修羅(ミニガン)バレルクラスタ(スピンで回る)。setWeapon時に一度だけ捕捉し、
  // 毎フレームの gun.traverse 検索(旧実装)を廃す。
  barrel?: THREE.Object3D;
  shurikenBlades?: THREE.Object3D[];
  crystal?: THREE.Mesh;
}

// ── クナイ(素手)右クリック・ガード構え ──────────────────────────────────
// 通常は順手で刃を前方(-Z)へ。右クリックでは両手を僅かに広げて刃を右下に斜め保持し、
// 中央の射線を空ける。旧逆手ポーズは右腕と刃が画面中央へ縦に立って視界を塞いだため廃止。
// rest=buildGunBody/buildGun の実値、ads=ガード目標値をこの表に集約する。
// 銃(非fists)は該当 vm:* ノードを持たないため完全に非干渉。射線(muzzle)/resolveSightY 契約も不変。
interface FistPose {
  name: string;
  rest: { p: [number, number, number]; r: [number, number, number] };
  ads: { p: [number, number, number]; r: [number, number, number] };
}
const FIST_KUNAI = 'vm:kunai';
const FIST_GRIP = 'vm:fistGrip';
const FIST_POSES: FistPose[] = [
  // クナイと右手は共通グリップの子。モーション中も相対変換が絶対に変わらない。
  { name: FIST_GRIP, rest: { p: [-0.02, 0.05, -0.05], r: [0, 0, 0] }, ads: { p: [-0.1, 0.06, -0.06], r: [0.05, 0.3, 0.3] } },
  // 左ガードは右の柄手と完全に分離。掌をクナイ側へ向けた半握りを画面左に出し、
  // 二重腕/一本の太い腕に見えるシルエットとHUD下への隠れを同時に防ぐ。
  { name: 'vm:fistLHand', rest: { p: [-0.27, -0.13, -0.2], r: [0, 0, 0] }, ads: { p: [-0.21, -0.11, -0.19], r: [0.04, -0.1, -0.2] } },
];

// 黒帝モード専用の腰だめ構え(darkHip)。右クリックは既存 FIST_POSES.ads へ収束する。
// _darkPoseBlend(0→1)で 0.25s かけて FIST_POSES.rest → darkHip へ遷移する。
interface DarkPose {
  name: string;
  darkHip: { p: [number, number, number]; r: [number, number, number] };
  darkAds?: { p: [number, number, number]; r: [number, number, number] };
}
const DARK_POSES: DarkPose[] = [
  // 刀+右手を一体で水平構えへ。柄だけが手から抜ける旧独立ポーズを廃止。
  { name: FIST_GRIP,         darkHip: { p: [0.10, -0.11, -0.02], r: [0.22, 1.29, -0.30] }, darkAds: { p: [0.05, -0.025, -0.01], r: [-0.1, 0.32, -0.26] } },
  // 左手は刀身へ重ねず、左下へ引いておく。
  { name: 'vm:fistLHand',    darkHip: { p: [-0.56, -0.44, -0.1], r: [0, 0, 0.16] }, darkAds: { p: [-0.4, -0.2, -0.16], r: [0.04, -0.1, 0.1] } },
];
// ノード名 → darkHip の高速引き(update ループで毎フレーム使う・モジュール初期化時に構築)
const DARK_POSE_MAP = new Map<string, DarkPose>();
for (const dp of DARK_POSES) DARK_POSE_MAP.set(dp.name, dp);

// R53 帝王溜め3段ポーズ(加算デルタの最大値=段3「黒雷・天壊」の大上段。刀を天へ掲げる)。
// スイングデルタと同じ加算チャネルなので rest/darkHip/ADS/resolveSightY 契約に無干渉。
// 段→レベル: 0=0 / 1=0.3(浅い引き) / 2=0.6(満ちる) / 3=1.0(大上段)。
// M3配線: 溜め経過 0.5/1.2/2.2s の閾値跨ぎで setEmperorChargeStage(1|2|3)、リリース/中断で 0。
const EMPEROR_CHARGE_MAX = new Map<string, { p: [number, number, number]; r: [number, number, number] }>([
  [FIST_GRIP, { p: [0.02, 0.12, 0.05], r: [-1.15, -0.2, 0.25] }],
  ['vm:fistLHand', { p: [0.02, 0.04, 0], r: [-0.3, 0, 0] }],
]);
const EMPEROR_STAGE_LEVEL = [0, 0.3, 0.6, 1.0] as const;

// R53 白芯雷脈の共有マテリアル(モジュール寿命・全ブレードで1個。disposeSharedとは独立の
// 恒久キャッシュだが、userData.shared=true により全dispose経路でスキップされる=二重解放なし)
let katanaVeinMat: THREE.MeshBasicMaterial | null = null;
function getKatanaVeinMat(): THREE.MeshBasicMaterial {
  if (!katanaVeinMat) {
    katanaVeinMat = new THREE.MeshBasicMaterial({
      color: 0xeaf6ff, // 白芯(僅かに氷青)
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    katanaVeinMat.userData.shared = true;
  }
  return katanaVeinMat;
}

// R55根治(ユーザー報告「黒雷帝/雷帝の刀の周りの雷がダサい直線二本」):
// 雷帝/黒雷帝の刀身沿い電気ライン(_buildLightningBladeMeshes)・白芯雷脈(_addKatanaVeins)は
// いずれも「刀身に沿う直線(BoxGeometry/PlaneGeometry)を2-3本並べる」実装で、本当にただの
// まっすぐな棒にしか見えなかった(R51/R52で稲妻ジグザグ化したのは別系統の5本TubeGeometry
// アーク_buildLightningArcMeshesであり、しかもkokuraitei中はdarkMode優先でその5本は非表示
// になる=常時見えていたのはこの直線の方だった)。
// 以下はランダムウォーク+両端テーパーで「不規則に折れ曲がり、付け根/切先で自然に収束する」
// 稲妻/脈の中心線を作る共通ヘルパー(交互+/-のジグザグではなく累積ランダムウォークなので
// 構造的に左右非対称になる)。z軸に沿った3D中心線(電気アーク/白芯雷脈=TubeGeometry用)と、
// ローカルXY平面のみの2D中心線(ビルボード稲妻リボン用)の双方から使う。
function buildZigzagCenterline(
  zStart: number, zEnd: number, baseX: number, baseY: number,
  ampX: number, ampY: number, segs: number,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  let driftX = 0;
  let driftY = 0;
  for (let s = 0; s <= segs; s += 1) {
    const t = s / segs;
    const taper = Math.sin(Math.PI * t); // 付け根(t=0)/切先(t=1)で0へ収束
    driftX = THREE.MathUtils.clamp(driftX + (Math.random() - 0.5) * ampX, -ampX, ampX);
    driftY = THREE.MathUtils.clamp(driftY + (Math.random() - 0.5) * ampY, -ampY, ampY);
    pts.push(new THREE.Vector3(
      baseX + driftX * taper,
      baseY + driftY * taper,
      THREE.MathUtils.lerp(zStart, zEnd, t),
    ));
  }
  return pts;
}

// 3D折れ線点列 → 直線(LineCurve3)連結の CurvePath から極細 TubeGeometry を生成する
// (CatmullRomではなく折れの効いた稲妻/脈の見た目にするための共通処理)。
function zigzagPointsToTube(pts: THREE.Vector3[], radius: number, radialSegments = 3): THREE.TubeGeometry {
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let s = 0; s < pts.length - 1; s += 1) {
    const a = pts[s];
    const b = pts[s + 1];
    if (a && b) path.add(new THREE.LineCurve3(a, b));
  }
  return new THREE.TubeGeometry(path, Math.max(1, pts.length - 1), radius, radialSegments, false);
}

// カメラ正対ビルボード上の稲妻リボン(2D)を生成する。ローカルXY平面内で
// ランダムウォーク+両端テーパーの中心線を作り、その両側へ厚み分オフセットした
// 三角ストリップを張る。onBeforeRenderでメッシュ全体をカメラへ正対させれば、
// 平面内に描いたジグザグ形状はそのまま画面上でジグザグに見える(=「棒状ノイズ根治の
// ビルボード」という既存手法を維持したまま、直線ではなく稲妻の形そのものを作れる)。
function buildBoltRibbonGeometry(length: number, thickness: number, segs: number): THREE.BufferGeometry {
  const half = length / 2;
  const amp = length * (0.05 + Math.random() * 0.05); // 稲妻: 中心線からの振れ幅
  const centerline = buildZigzagCenterline(-half, half, 0, 0, 0, amp, segs)
    .map((p) => ({ x: p.z, y: p.y })); // z成分をリボンの長さ軸(ローカルX相当)として使い回す
  const positions: number[] = [];
  const indices: number[] = [];
  const w = thickness / 2;
  for (let i = 0; i < centerline.length; i += 1) {
    const p = centerline[i]!;
    const prev = centerline[Math.max(0, i - 1)]!;
    const next = centerline[Math.min(centerline.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const invLen = 1 / (Math.hypot(dx, dy) || 1);
    const nx = -dy * invLen;
    const ny = dx * invLen;
    positions.push(p.x + nx * w, p.y + ny * w, 0);
    positions.push(p.x - nx * w, p.y - ny * w, 0);
  }
  for (let i = 0; i < segs; i += 1) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

// カメラ直付けの一人称武器モデル。procedural な銃本体に一人称腕を足し、
// スウェイ・ボブ・リコイルキック・リロードを手続きで動かす。
interface GunEntry { readonly gun: THREE.Group; readonly muzzle: THREE.Object3D; readonly plan: HandPlan }

/** 共有していない形と材質を返す */
function disposeGun(gun: THREE.Object3D): void {
  gun.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    if (node.geometry.userData.shared !== true) node.geometry.dispose();
    const mat = node.material as THREE.Material;
    if (mat.userData.shared !== true) mat.dispose();
  });
}

export class ViewModel {
  readonly root = new THREE.Group();

  private gun: THREE.Group | null = null;
  private muzzle = new THREE.Object3D();
  private readonly flash = new MuzzleFlash();
  private readonly motion = new GunMotion();
  private flashLight: THREE.PointLight;
  private flashProfile = STANDARD_MUZZLE_FLASH;
  private readonly cache = new Map<string, GunEntry>();
  private readonly handPlans = new Map<string, HandPlan>();

  // ADS 収束オフセット。setWeapon で adsY=-resolveSightY(def) をキャッシュし、
  // adsTarget=(ADS_X, adsY, ADS_Z) を毎フレーム lerp 先に使う(_pos はスクラッチで alloc 回避)。
  private adsY = -0.142;
  private readonly adsTarget = new THREE.Vector3(ADS_X, -0.142, ADS_Z);
  private readonly _pos = new THREE.Vector3();

  // クナイを振る時の、体ごとの小さな押し出し
  private kickZ = 0;
  private kickRot = 0;
  /** 覗き込みから戻る途中の割合。0=覗いていく 1=戻っていく */
  private adsLeaving = 0;
  private lastAds = 0;
  private readonly aimDots: { node: THREE.Object3D; rest: THREE.Vector3; reach: number }[] = [];
  private readonly aimMatrix = new THREE.Matrix4();
  private readonly aimInverse = new THREE.Matrix4();
  private readonly aimAt = new THREE.Vector3();
  private flashSize = 1;
  private lightS = 0;
  /** 銃身の熱 0..1 */
  private heat = 0;
  private readonly hands = new FirstPersonHands();
  // `?armaudit` only: a temporary local-space offset used to calibrate the support
  // hand from real screenshots.  Normal gameplay never sets this value.
  private armAuditLeftHandDelta: readonly [number, number, number, number, number, number] | null = null;
  private flashTimer = 0;
  private flashLife = 1;
  // ボルト閉鎖の二段演出。発砲キックの後、わずかに逆回転して落ち着く
  private counterKickTimer = 0;
  // R53-W2: PaP改造演出(playPapUpgradeAnim)。武器が沈む→(非reduceMotion時のみ)発光
  // パルス→戻る。fire/reload可動ノード契約(rest=identity)には触れず、root一時オフセット+
  // アクセント材emissiveIntensity操作のみで表現する(rig.*ノードは不変)。
  private _papAnimTimer = 0; // 残り秒数(0=非活性)
  private _papAnimDuration = 0; // このアニメの総尺(進捗計算の分母)
  private _papAnimReduced = false; // true=短縮(0.5s)+パルス省略
  // アクセント材参照(tracerColorキャッシュ)。setWeapon毎に再取得。PaPパルスの対象。
  private _accentMat: THREE.MeshStandardMaterial | null = null;
  // クナイ斬撃の横キック(右薙ぎ=正/左薙ぎ=負のロール。fire(variation)で加算)
  private kickSide = 0;
  // 呼吸スウェイ位相(~0.295 Hz サイン波。ADS 収束でゼロ収束)
  private breathPhase = 0;
  // サプレッサー装着状態キャッシュ(setWeapon 時に更新。fire() フラッシュ減光で参照)
  private isSuppressed = false;
  private flashPeak = 0;
  private fxSeed = 0x3c6ef372;
  // 試合の乱数と分ける。見た目の乱数を混ぜると、撃った数で弾の散らばりが変わる
  private readonly fxRandom = (): number => {
    this.fxSeed = (Math.imul(this.fxSeed, 1664525) + 1013904223) | 0;
    return (this.fxSeed >>> 0) / 4294967296;
  };
  private readonly motionIn: GunMotionInput = {
    ads: 0, mouseDX: 0, mouseDY: 0, moveFactor: 0, grounded: true, motionScale: 1,
  };
  // 可動ノード(vm:*)の参照 + メカアニメ状態。root には触れずローカルのみ動かす(スコープイン非干渉)。
  private rig: MovableRig = {};
  // クナイ(素手)ガードポーズの対象ノード束。非fistsでは空(該当ノードが無いため)。
  private fistNodes: { node: THREE.Object3D; pose: FistPose }[] = [];
  private shotIntervalS = 1; // ボルト・ポンプ操作を次弾までに終わらせるための間隔
  private mechTimer = 0; // slide/bolt/charging/forend の1サイクル残時間(0.16s)
  private cylTarget = 0; // シリンダ目標角(発砲ごとに -60°)
  private cylCur = 0; // シリンダ現在角(補間)

  // ── スイングアニメーション(クナイ専用) ──────────────────────────────────
  private readonly swing = new Swing();
  private ribbon!: SwingRibbon;
  private readonly bladeBase = new THREE.Vector3();
  private readonly bladeTip = new THREE.Vector3();
  private readonly armEnd = new THREE.Vector3();
  private readonly gripPose: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  private readonly swingPose: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  private exotic: ExoticMotion | null = null;
  private readonly exoticIn = { ads: 0, bow: 0, staff: 0, charge: 0, raise: 0, reload: null as number | null };
  /** 扇、火縄銃、射出器の溜め */
  private _exoticCharge01 = 0;
  /** 火縄銃の火皿の閃き。銃口の炎と同じ形と材質 */
  private readonly panFlash = new THREE.Mesh(this.flash.mesh.geometry, this.flash.mesh.material);

  // ── 黒帝モード ───────────────────────────────────────────────────────────
  private _darkMode = false;
  // 刀構えブレンド係数。0=通常クナイ構え(FIST_POSES.rest), 1=黒帝刀構え(DARK_POSES.darkHip)
  // update()内で _darkMode に追従して 0.25s lerp。解除でも 0.25s かけてクナイ構えへ戻る。
  private _darkPoseBlend = 0;
  /** 刀にまとわせる炎と稲妻 */
  private readonly _bladeFx = new BladeFx();
  // 黒帝モードで追加した黒刀グループ(THREE.Group)またはリムメッシュ。disposal で traverse する
  private _darkOverlayMeshes: THREE.Object3D[] = [];

  // ── 雷帝/黒雷帝モード ──────────────────────────────────────────────────────
  private _lightningMode = false;
  private _kokuraiteiMode = false; // dark + lightning combined
  private _arcFlickerTimer = 0;    // blade arc flicker cycle
  private _lightningOverlayMeshes: THREE.Object3D[] = [];
  // ── R33 特殊武器 状態フィールド ──────────────────────────────────────────
  private _bowCharge01 = 0;       // 月光弓チャージ 0-1
  private _staffCharge01 = 0;     // 天雷杖チャージ 0-1
  // R53 帝王溜め段(0=非溜め)。レベルは段目標へ平滑追従し、fistNodesへ加算ポーズを乗せる
  private _emperorChargeStage: 0 | 1 | 2 | 3 = 0;
  private _emperorChargeLevel = 0;
  // 段3の刀身発光ブースト対象(base=適用時点の元opacity。段0/武器切替で復元=R24キャッシュ教訓)
  private _chargeGlowMats: { mat: THREE.MeshBasicMaterial; base: number }[] = [];
  // R53 恒久報酬: 黒刀/雷刀の白芯雷脈(kokurai-100キル)。ブレード構築時に反映される
  private _katanaVeinsOn = false;
  // R54-F8' E5: クロガネ套装「黒鋼の残響」(ch10クリア特典)。優先: kuroganeStyle > 通常雷刀色。
  // profile.kuroganeStyleフラグの読取・設定はmatch/menu側(M-EMP配線)。
  private _kuroganeStyleOn = false;
  // R54-F8' E2: 修羅の相(0-3)。段2=バレル微発光/段3=赤熱(オーバーレイ方式 —
  // バレル本体は共有マテリアル(metalVC)のため直接mutateしない)
  private _shuraPhase: 0 | 1 | 2 | 3 = 0;
  private _shuraGlowMesh: THREE.Mesh | null = null;
  private _minigunBarrelRot = 0;  // 修羅バレル回転角 (rad)
  private _minigunSpin01 = 0;     // 修羅スピン度合い 0-1 (スムース)
  // Fix-5: 万刃 ADS-z 制御用チャージ保存(setExoticCharge → update 橋渡し)
  private _banjinCharge01 = 0;

  constructor(camera: THREE.Camera) {
    camera.add(this.root);
    this.root.position.copy(HIP_POSITION);

    this.flashLight = new THREE.PointLight(0xffa04a, 0, 9, 1.25);

    this.ribbon = new SwingRibbon(this._darkEdgeMaterial());
    this.root.add(this.ribbon.mesh);
    this.panFlash.frustumCulled = false;
    this.panFlash.renderOrder = 9;
    this.panFlash.visible = false;
    this.panFlash.rotation.x = Math.PI / 2;
    this.panFlash.scale.set(0.5, 0.5, 0.17);

    this.root.add(this._bladeFx.group);
  }

  setWeapon(def: WeaponDef): void {
    if (this.gun) this.root.remove(this.gun);
    // 装備カモを解決してキャッシュキーに含める(ARMORYで変更→次のsetWeaponで反映)。
    // キー分離により材の差し替え/復元は不要=共有マテリアルの元本を汚さない(R24教訓)。
    // R53-W2: PaP鍛神(def.papCamo)は選択カモより優先(matchがクローンdefに積む契約。
    // camo.ts の通常解放ラダーとは無関係のシステム付与カモ)。camo変数へ折り込むだけで
    // キャッシュキーも自動分離される(R33教訓通り、キー変更=見た目変更)。
    const camo = def.papCamo ?? resolveEquippedCamo(def.id);
    this.flashProfile = resolveMuzzleFlashProfile(camo);
    // 直前の武器で発生した数十msの残光を、新しい銃口へ付け替えて表示しない。
    // 光量プロファイルも同時に切り替わるため、ここで視覚・光源・タイマーを原子的に消灯する。
    this.flashTimer = 0;
    this.flash.set(1, false);
    this.flashLight.intensity = 0;
    this.heat = 0;
    const entry = this.entryOf(def, camo);
    this.exotic?.settle();
    this.swing.stop();
    this.ribbon.mesh.visible = false;
    this.gun = entry.gun;
    this.exotic = this.gun.userData.exotic && def.shape !== 'fists' ? new ExoticMotion(this.gun, this._darkEdgeMaterial()) : null;
    this.panFlash.removeFromParent();
    this.panFlash.visible = false;
    if (def.shape === 'musket' && this.exotic) {
      this.panFlash.position.set(PAN[0], PAN[1], PAN[2]);
      this.gun.add(this.panFlash);
    }
    GUN_GLOW.value = 1;
    this._exoticCharge01 = 0;
    this.muzzle = entry.muzzle;
    this.root.add(this.gun);
    this.muzzle.add(this.flash.mesh);
    BARREL_HEAT.uMuzzle.value.copy(this.muzzle.position);
    // R53-W2: PaP改造演出(playPapUpgradeAnim)の発光パルス対象。tracerColorは全形状で必須
    // フィールドなので常に解決できる(fists含む)。武器切替のたびに再取得すれば十分安全。
    this._accentMat = getAccent(def.tracerColor);
    this.flashLight.color.setHex(this.exotic?.shape === 'lightning-staff' ? 0x8fa8ff : 0xffa04a);
    // 銃口から少し離す。すぐ前に置くと、銃の先だけが白く飛ぶ
    // 杖だけは、宝珠の光として爪と柄の内側を照らす
    if (this.exotic?.shape === 'lightning-staff') this.flashLight.position.set(0, 0.05, 0.1);
    else this.flashLight.position.set(0, 0.06, -0.38);
    this.muzzle.add(this.flashLight);
    this.captureRig();
    this.hands.equip(entry.plan, entry.gun);
    this.shotIntervalS = 60 / Math.max(1, def.rpm);
    // 腰だめの位置と銃口の長さを足すと、目から銃口の先までの距離になる
    this.motion.equip(def, resolveVisualRecoilProfile(def), -HIP_POSITION.z - this.muzzle.position.z);
    this.flashSize = muzzleFlashSize(def);
    // サプレッサー装着状態をキャッシュ(fire() フラッシュ減光で参照する)
    this.isSuppressed = !!def.suppressed || (def.attachmentIds ?? []).includes('suppressor');
    // 各武器のサイト高さを ADS 収束 Y へ反映(attachmentIds 可変にも追従)。キャッシュ両経路後。
    this.adsY = -resolveSightY(def);
    // R53-W1 F1/F2: 修羅(minigun)/風神扇(war-fan)は通常の中央収束だと前面ジオメトリが
    // 画面のほぼ全域を覆うため、専用の据え撃ちブレース位置へ差し替える(BRACE_ADS_TARGET
    // 直上のコメント参照)。resolveSightY 契約(adsY 自体)は不変 = 他武器・他契約に無干渉。
    this.adsTarget.copy(resolveViewmodelAdsTarget(def));
    // 黒帝モード状態保持: 武器切替を跨いで _darkMode=true を維持。fists再装備でビジュアル再適用。
    if (this._darkMode) {
      this._removeDarkRimOverlay(); // 古い銃のリムオーバーレイを削除
      if (def.shape === 'fists') {
        this._applyDarkModeVisuals();
      }
    }
    // 雷帝/黒雷帝モード状態保持: 武器切替を跨いで維持。fists再装備でビジュアル再適用。
    if (this._lightningMode) {
      this._removeLightningOverlay();
      if (def.shape === 'fists') {
        this._applyLightningModeVisuals();
      }
    }
  }

  private entryOf(def: WeaponDef, camo: CamoId | null): GunEntry {
    const key = `${def.id}:${(def.attachmentIds ?? []).join(',')}:${camo ?? ''}`;
    let entry = this.cache.get(key);
    if (!entry) {
      entry = this.buildGun(def, camo);
      this.cache.set(key, entry);
    }
    return entry;
  }

  /**
   * 試合の準備中に、持っていく銃を全部組んでおく(初めて持ち替えた時に止まらないように)。
   * 読み終えた作り置きのモデルがあれば、先に組んだ手続きの銃と入れ替える。
   * 戻り値を呼ぶまで全部を場面に置いたままにするので、その間に1回描けば GPU への転送も済む。
   */
  prewarm(active: WeaponDef, others: readonly WeaponDef[]): () => void {
    const old = [...this.cache.values()];
    this.cache.clear();
    this.setWeapon(active); // 手は新しい銃へ移る。古い銃を片付けるのはその後
    for (const { gun } of old) disposeGun(gun);
    const shelf = new THREE.Group();
    shelf.visible = false;
    for (const def of others) {
      const { gun } = this.entryOf(def, def.papCamo ?? resolveEquippedCamo(def.id));
      // 主武器と同じ銃も並ぶ。手に持っている物を棚へ移すと、素手に見えてしまう
      if (gun !== this.gun) shelf.add(gun);
    }
    // クナイや特殊兵装は手続きの形のまま。その材質も、ここで一緒に作らせる
    const { metalVC, polishVC, polyVC } = getShared();
    const dot = new THREE.BoxGeometry(1e-5, 1e-5, 1e-5);
    setColor(dot, new THREE.Color(0), 'flat');
    for (const m of [metalVC, polishVC, polyVC]) shelf.add(new THREE.Mesh(dot, m));
    this.root.add(shelf);
    return () => {
      shelf.clear();
      shelf.removeFromParent();
      dot.dispose();
    };
  }

  // 可動ノード参照を一度だけ引き、メカ状態をrest(identity変形)へ戻す。銃はキャッシュ
  // 再利用されるため、切替時に前回のslide後退/シリンダ角が残らないよう明示リセットする。
  private captureRig(): void {
    const g = this.gun;
    const shurikenBlades: THREE.Object3D[] = [];
    let crystal: THREE.Mesh | undefined;
    if (g) {
      g.traverse((node) => {
        if (node.name === 'vm:shurikenBlade' && node.userData.shurikenBaseZ !== undefined) shurikenBlades.push(node);
        if (node.name === 'vm:crystal' && node instanceof THREE.Mesh) crystal = node;
      });
    }
    this.aimDots.length = 0;
    g?.traverse((node) => {
      const reach = node.userData.aimDot as number | undefined;
      if (reach === undefined) return;
      const rest = (node.userData.aimRest ??= node.position.clone()) as THREE.Vector3;
      node.visible = false;
      this.aimDots.push({ node, rest, reach });
    });
    const magazine = g?.getObjectByName('vm:magazine');
    this.rig = g
      ? {
          slide: g.getObjectByName('vm:slide'),
          bolt: g.getObjectByName('vm:bolt'),
          charging: g.getObjectByName('vm:charging'),
          magazine,
          cylinder: g.getObjectByName('vm:cylinder'),
          forend: g.getObjectByName('vm:forend'),
          barrel: g.getObjectByName('vm:barrel'),
          shurikenBlades,
          crystal,
        }
      : {};
    // R53: 帝王溜め段は武器切替で必ず解除(発光ブーストの復元も含む — キャッシュ越境防止)
    this.setEmperorChargeStage(0);
    // R54-F8' E2: 修羅の相も武器切替で解除(キャッシュ銃に残った旧グローを消灯)
    if (this._shuraGlowMesh) {
      (this._shuraGlowMesh.material as THREE.MeshBasicMaterial).opacity = 0;
      this._shuraGlowMesh.visible = false;
    }
    this._shuraGlowMesh = null;
    this._shuraPhase = 0;
    // クナイガードポーズ対象を捕捉(該当ノードが無い銃では空=非干渉)。restへ復帰させておく。
    this.fistNodes = [];
    if (g) {
      for (const pose of FIST_POSES) {
        const node = g.getObjectByName(pose.name);
        if (node) {
          node.position.set(pose.rest.p[0], pose.rest.p[1], pose.rest.p[2]);
          node.rotation.set(pose.rest.r[0], pose.rest.r[1], pose.rest.r[2]);
          this.fistNodes.push({ node, pose });
        }
      }
    }
    this.mechTimer = 0;
    this.cylTarget = 0;
    this.cylCur = 0;
    if (this.rig.slide) this.rig.slide.position.z = 0;
    if (this.rig.bolt) this.rig.bolt.position.z = 0;
    if (this.rig.charging) this.rig.charging.position.z = 0;
    if (this.rig.forend) this.rig.forend.position.z = 0;
    if (this.rig.magazine) {
      this.rig.magazine.position.set(0, 0, 0);
      this.rig.magazine.rotation.set(0, 0, 0);
    }
    if (this.rig.cylinder) {
      this.rig.cylinder.rotation.z = 0;
      const saved = this.rig.cylinder.userData.restPosition as THREE.Vector3 | undefined;
      if (saved) this.rig.cylinder.position.copy(saved);
      else this.rig.cylinder.userData.restPosition = this.rig.cylinder.position.clone();
    }
  }

  // 銃本体を組み、その実形状から左右の手の握りとリロードの段取りを解く。手そのものは
  // 全武器で1組を使い回し、装備した銃の子へ付け替える(ADS・反動・スウェイへ自然に追従する)。
  private buildGun(def: WeaponDef, camo: CamoId | null = null): GunEntry {
    const { gun, muzzle } = buildGunBody(def, camo);
    if (def.shape === 'fists') {
      // クナイと右手は同じ親に載せ、斬撃や溜めで柄だけが手から抜けるのを防ぐ
      const grip = new THREE.Group();
      grip.name = FIST_GRIP;
      gun.add(grip);
      const kunai = gun.getObjectByName(FIST_KUNAI);
      gun.updateWorldMatrix(true, true);
      if (kunai) {
        grip.attach(kunai);
        layKunai(kunai);
      }
      const guard = new THREE.Group();
      guard.name = 'vm:fistLHand';
      gun.add(guard);
    }
    return { gun, muzzle, plan: this.handPlanOf(def, gun) };
  }

  /** 握り方は形だけで決まる。作り置きの銃は、迷彩や改造が違っても解き直さない */
  private handPlanOf(def: WeaponDef, gun: THREE.Group): HandPlan {
    const shape = def.shape ?? classDefault(def.class);
    if (gun.userData.baked !== true) return planHands(def, gun, shape);
    const key = `${def.id}:${(def.attachmentIds ?? []).join(',')}`;
    const known = this.handPlans.get(key);
    if (known) return { ...known, ...handParents(gun) };
    const plan = planHands(def, gun, shape);
    this.handPlans.set(key, plan);
    return plan;
  }

  /** 途中で手に入る銃の握り方を先に解いておく。銃そのものは持った時に組む */
  planAhead(def: WeaponDef): void {
    const baked = buildBakedGun(def, null);
    if (!baked) return;
    this.handPlanOf(def, baked.gun);
    // 共有の形は残し、付属品と点のためだけに作った形を返す
    disposeGun(baked.gun);
  }

  // variation: クナイ斬撃モーション(0=右薙ぎ / 1=左薙ぎ / 2=突き)。fists専用で他武器は未指定
  fire(scoped = false, flash = true, variation?: number): void {
    this.hands.cancelReady();
    if (variation !== undefined) {
      // クナイ3連モーション: 小さな root 揺れ + fistNodes スイングアニメーション開始
      // ━ root 揺れは従来より抑え気味(スイングオフセットが主役)
      const v = ((variation % 3) + 3) % 3;
      if (v === 0) {
        // 右薙ぎ: 右ロール + 軽い前キック
        this.kickZ = Math.min(0.05, this.kickZ + 0.03);
        this.kickRot = Math.min(0.08, this.kickRot + 0.05);
        this.kickSide = Math.min(0.06, this.kickSide + 0.04);
      } else if (v === 1) {
        // 左薙ぎ: 左ロール + 軽い前キック
        this.kickZ = Math.min(0.05, this.kickZ + 0.03);
        this.kickRot = Math.min(0.08, this.kickRot + 0.05);
        this.kickSide = Math.max(-0.06, this.kickSide - 0.04);
      } else {
        // 突き: 前キック
        this.kickZ = Math.min(0.08, this.kickZ + 0.07);
        this.kickRot = Math.min(0.07, this.kickRot + 0.05);
        this.kickSide *= 0.5;
      }
      // 連打では、前の一振りが止まった所から次へつなぐ。大太刀は少し重く
      this.startSwing(v);
      return;
    }
    const shape = this.gun?.userData.exotic as string | undefined;
    // 弓と扇は火薬の反動を持たない。自分の動きだけで返す
    if (shape !== 'bow-japanese' && shape !== 'war-fan') this.motion.fire();
    this.exotic?.fire();
    // flash=false は素手パンチ等の非発砲キック(マズルフラッシュを出さない)
    if (flash) {
      const profile = this.flashProfile;
      this.flashLife = this.flashTimer = scoped ? profile.scopedDurationS : profile.hipDurationS;
      const quiet = this.isSuppressed ? 0.3 : 1;
      // 火薬を使わない武器は炎を出さない。杖は光だけを返す
      if (shape && shape !== 'musket') this.flashTimer = 0;
      this.flash.start(this.fxRandom, this.flashSize * profile.meshScale * (this.isSuppressed ? 0.45 : 1), profile.meshOpacity * quiet);
      this.lightS = 0;
      this.flashPeak = profile.lightIntensity * this.flashSize * quiet * (0.8 + this.fxRandom() * 0.4);
      if (shape && shape !== 'musket' && shape !== 'lightning-staff') this.flashPeak = 0;
      else this.heat = Math.min(1, this.heat + Math.min(0.06, this.shotIntervalS * 0.3) * (this.shotIntervalS < 0.14 ? 1 : 0.4));
    }
    // スコープ武器のみ、約180ms後にボルト閉鎖の小さな揺り戻しを入れる
    if (scoped) this.counterKickTimer = 0.18;
    // メカニカル・サイクル: slide/bolt/charging/forend の後退→復帰。シリンダは1発分回す。
    // 発砲時のみ起動(flash=false のパンチは除外)。root非関与でスコープインへ非干渉。
    if (flash) {
      this.mechTimer = 0.16;
      if (this.rig.cylinder) this.cylTarget -= Math.PI / 3;
      this.hands.fire(this.shotIntervalS);
    }
  }

  // 着地の瞬間に呼ぶ。強さ(0..1)に応じて銃が一度沈んで戻る
  applyLandBob(strength: number): void {
    this.motion.land(THREE.MathUtils.clamp(strength, 0, 1));
  }

  /** 弾が無いまま引き金を引いた */
  dryFire(): void {
    this.motion.dryFire();
    this.mechTimer = 0.06;
  }

  /** 出撃して最初の1回だけの構え。見た目だけで、撃てる時期は変えない */
  ready(): ReadyPlan | null {
    return this.hands.ready();
  }

  /** 走りの構えから、急いで銃を起こす */
  hurryUp(): void {
    this.motion.hurry();
  }

  /** 銃を眺める。撃つ、覗く、走ると途中でやめる */
  inspect(): void {
    this.motion.inspect();
  }

  /** 近接攻撃。炎も機関部も動かさない */
  strike(): void {
    this.hands.cancelReady();
    if (this.fistNodes.length) this.startSwing(2);
    else this.motion.strike();
  }

  /** 投げ物を投げた。クナイの時は空いた左手で投げる */
  toss(): void {
    this.hands.cancelReady();
    if (this.fistNodes.length) this.startSwing(4);
    else {
      this.motion.toss();
      this.hands.toss();
    }
  }

  /** 投げ物が手を離れる所(世界の座標) */
  throwWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.hands.throwPoint(out);
  }

  /** 大きな手裏剣を放つ */
  hurl(): void {
    if (this.fistNodes.length) this.startSwing(3);
  }

  /** 今の一振りが当たった。刃が敵で止まる */
  swingHit(): void {
    this.swing.hit();
  }

  private startSwing(kind: number): void {
    this.swing.start((this._darkMode ? DARK_STROKES : KUNAI_STROKES)[kind]!);
  }

  /** 火縄銃の火皿。他の銃では false */
  panWorldPosition(out: THREE.Vector3): boolean {
    if (!this.panFlash.parent) return false;
    this.panFlash.getWorldPosition(out);
    return true;
  }

  get inspecting(): boolean {
    return this.motion.inspecting;
  }

  /** 銃身の熱 0..1。銃口の煙の濃さに使う */
  get barrelHeat(): number {
    return this.heat;
  }

  get suppressed(): boolean {
    return this.isSuppressed;
  }

  muzzleWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return this.muzzle.getWorldPosition(out);
  }

  /** 飛んでいく矢、手裏剣、雷の玉。形も材質も手元の武器と共有なので、捨ててはいけない。まだ読めていない時は null */
  thrown(kind: 'arrow' | 'star' | 'bolt'): THREE.Mesh | null {
    if (kind === 'bolt') return new THREE.Mesh(orbGlowGeometry(), this._darkEdgeMaterial());
    const model = gunModel(kind === 'arrow' ? 'bow-japanese' : 'shuriken-hand');
    return model ? new THREE.Mesh(thrownGeometry(model, kind), getBakedMaterial()) : null;
  }

  /** 薬莢が出る所。銃の右側、機関部のあたり */
  ejectWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    const port = this.gun?.userData.eject as THREE.Vector3 | undefined;
    if (port) out.copy(port);
    else out.set(0.03, BARREL_Y + 0.012, Math.min(0.02, this.muzzle.position.z * 0.12));
    return this.gun ? this.gun.localToWorld(out) : this.root.getWorldPosition(out);
  }

  // 試合破棄時に呼ぶ。キャッシュ済みの非アクティブな銃(切替で外した方)は
  // シーングラフから外れていてMatch.disposeのtraverseに拾われないため、
  // ここで全キャッシュとフラッシュメッシュのGPU資源を明示的に解放する。
  // geometry は常に、material は固有(非shared)のみ解放。共有シングルトンと
  // accentキャッシュは最後に1度だけ解放(二重freeなし)。2回呼んでも例外なし。
  dispose(): void {
    this.hands.dispose(); // 共有の手を銃から外してから、銃ごとの資源を返す
    releaseHandResources();
    for (const entry of this.cache.values()) disposeGun(entry.gun);
    this.cache.clear();
    this.flash.dispose();
    // メニューに置く銃も同じ値を読む
    BARREL_HEAT.uHeat.value = 0;
    this.ribbon.dispose();
    this._bladeFx.dispose();
    this._darkEdgeMat?.dispose();
    // ダークリムオーバーレイ解放
    this._removeDarkRimOverlay();
    // 雷帝/黒雷帝オーバーレイ解放
    this._removeLightningOverlay();
    disposeShared();
  }

  // 照準の点は、銃が跳ねても弾の行き先(画面の真ん中)に留まる。腰だめでは、宙に浮いて見えるので隠す
  private placeAimDots(ads: number): void {
    if (this.aimDots.length === 0 || !this.gun) return;
    const shown = ads > 0.5;
    if (shown) {
      this.root.updateMatrix();
      this.gun.updateMatrix();
      this.aimMatrix.multiplyMatrices(this.root.matrix, this.gun.matrix);
      this.aimInverse.copy(this.aimMatrix).invert();
    }
    for (const { node, rest, reach } of this.aimDots) {
      node.visible = shown;
      if (!shown) continue;
      const depth = this.aimAt.copy(rest).applyMatrix4(this.aimMatrix).z;
      const off = this.aimAt.set(0, 0, depth).applyMatrix4(this.aimInverse).sub(rest).setZ(0);
      const far = off.length();
      if (far > reach) off.multiplyScalar(reach / far);
      node.position.copy(rest).add(off);
    }
  }

  update(
    dt: number,
    state: {
      adsProgress: number;
      mouseDX: number;
      mouseDY: number;
      moveFactor: number;
      grounded: boolean;
      reloadRatio: number | null; // 0..1、リロード中以外はnull
      reloadEmpty?: boolean; // 撃ち切ってからのリロード。槓桿やスライドを引く
      raiseRatio: number; // 1=構え直し開始直後、0=構え完了
      motionScale: number; // 画面揺れ軽減で1未満になる
      alive: boolean; // 死亡中は銃を隠す
      scopeReveal01: number; // スコープ覗き込み度。1に近いほど銃を引っ込めて隠す
      scopeWeapon?: boolean; // スコープ武器: ADSでスコープが目へ飛び込む所作を出す
      throwing?: GrenadeKind | null; // 投げようとしている物
    } & Partial<Omit<GunMotionInput, 'ads' | 'cooking'>>,
  ): void {
    const ads = state.adsProgress;

    // クナイの刀身の揺れに使う位相
    this.breathPhase += dt * 0.295;
    const kickDecay = Math.exp(-dt * 12.0);
    this.kickZ *= kickDecay;
    this.kickRot *= kickDecay;
    this.kickSide *= Math.exp(-dt * 14.0); // 横キックは少し速く戻す(斬撃の切れ味)
    this.swing.update(dt);
    const lit = this.flashTimer > 0;
    this.flash.set(1 - this.flashTimer / this.flashLife, lit);
    // 半分まで縮めると、覗いた時に銃の後ろへ隠れて一度も見えない
    if (lit) this.flash.mesh.scale.setScalar(1 - 0.15 * ads);
    this.panFlash.visible = lit && this.panFlash.parent !== null;
    this.flashTimer = Math.max(0, this.flashTimer - dt);
    // 炎の板より長く、すっと落ちていく光
    const light = this.lightS < 0.09 ? this.flashPeak * Math.exp(-this.lightS / 0.024) : 0;
    this.flashLight.intensity = light + (this.exotic?.shape === 'lightning-staff' ? this._staffCharge01 * 0.5 : 0);
    this.lightS += dt;
    this.heat = Math.max(0, this.heat - dt * (0.1 + this.heat * 0.16));
    BARREL_HEAT.uHeat.value = this.heat;

    let landDip = 0;
    // R53-W2 PaP改造演出: 前後15%を沈み込み/復帰にease、中間は沈んだまま保持。
    // reduceMotion時は _papAnimReduced=true でパルス(papPulse)を0に固定するのみ
    // (沈み込み/復帰自体は同じ式のまま短尺(0.5s)で完了する)。
    let papPulse = 0;
    if (this._papAnimTimer > 0 && this._papAnimDuration > 0) {
      const t = 1 - this._papAnimTimer / this._papAnimDuration;
      const sinkIn = THREE.MathUtils.smoothstep(t, 0, 0.15);
      const sinkOut = 1 - THREE.MathUtils.smoothstep(t, 0.82, 1.0);
      landDip += 0.12 * Math.min(sinkIn, sinkOut);
      if (!this._papAnimReduced) {
        const pulseWindow =
          THREE.MathUtils.smoothstep(t, 0.12, 0.2) * (1 - THREE.MathUtils.smoothstep(t, 0.78, 0.86));
        papPulse = pulseWindow * (0.5 + 0.5 * Math.sin(t * Math.PI * 2 * 6));
      }
      this._papAnimTimer = Math.max(0, this._papAnimTimer - dt);
    }
    // 火花的発光パルス: 既存アクセント材(getAccent)のemissiveIntensityを一時的に押し上げる。
    // 基準値0.5 + 最大0.25(peak 0.75 < bloom閾値0.9)。papPulse=0の間は常に基準値へ戻す
    // (タイマー満了後の最終フレームは既にpapPulse=0で書き込み済み=明示リセット不要)。
    if (this._accentMat && (this._papAnimTimer > 0 || papPulse > 0)) {
      this._accentMat.emissiveIntensity = ACCENT_GLOW + papPulse * 0.55;
    }
    if (this.exotic) {
      const { exoticIn } = this;
      exoticIn.ads = ads;
      exoticIn.bow = this._bowCharge01;
      exoticIn.staff = this._staffCharge01;
      exoticIn.charge = this._exoticCharge01;
      exoticIn.raise = state.raiseRatio;
      exoticIn.reload = state.reloadRatio;
      this.exotic.update(dt, exoticIn);
    }
    GUN_GLOW.value = 1 + papPulse * 2.4 + (this.exotic?.glow ?? 0);
    // ボルト閉鎖の揺り戻し(発砲から約180ms、終盤に逆回転)
    let counterKick = 0;
    if (this.counterKickTimer > 0) {
      this.counterKickTimer = Math.max(0, this.counterKickTimer - dt);
      counterKick = -Math.sin((1 - this.counterKickTimer / 0.18) * Math.PI) * 0.04;
    }

    // ── メカニカル可動ノード(vm:*)アニメ ──
    // root には一切触れずローカルオフセットのみ。scopeWeapon の横スイープ/Zラッシュ/カントは
    // root 操作なので非干渉(可動ノードは gun 配下で root に追従するだけ)。rest は 0 で復帰する。
    if (this.mechTimer > 0) this.mechTimer = Math.max(0, this.mechTimer - dt);
    const mechCyc = this.mechTimer > 0 ? Math.sin((1 - this.mechTimer / 0.16) * Math.PI) : 0;
    const mechBack = mechCyc * 0.02; // 最大2cm後退
    const { hands } = this;
    if (hands.readying && (ads > 0.02 || state.sliding === true || state.raiseRatio > 0 || !state.alive)) hands.cancelReady();
    hands.update(dt, {
      reloadRatio: state.reloadRatio,
      reloadEmpty: state.reloadEmpty === true,
      trigger: mechCyc,
      bowDraw: this._bowCharge01,
      throwing: state.throwing ?? null,
    });
    // 手が槓桿やボルトを引いている間は手に従い、それ以外は発砲の後退だけを見せる
    const pulled = hands.charge;
    if (this.rig.slide) this.rig.slide.position.z = pulled ?? mechBack;
    if (this.rig.bolt) this.rig.bolt.position.z = pulled ?? 0;
    if (this.rig.charging) this.rig.charging.position.z = pulled ?? mechBack * 0.7;
    if (this.rig.forend) this.rig.forend.position.z = hands.forend;
    if (this.rig.cylinder) {
      this.cylCur += (this.cylTarget - this.cylCur) * Math.min(1, dt * 12);
      this.rig.cylinder.rotation.z = this.cylCur;
      const rest = this.rig.cylinder.userData.restPosition as THREE.Vector3;
      this.rig.cylinder.position.set(
        rest.x - CYLINDER_SWING * hands.cylinder,
        rest.y - 0.014 * Math.sin(hands.cylinder * Math.PI * 0.5),
        rest.z,
      );
    }
    if (this.armAuditLeftHandDelta) hands.nudgeLeft(this.armAuditLeftHandDelta);

    // 覗く時は素早く構えて最後に据わり、戻す時はすぐ動き出して最後に緩む。
    // 途中で向きが変わっても飛ばないよう、2つの曲線を混ぜる割合を動かす。両端はどちらも0と1で一致する。
    // 弾の散らばりは素のadsで決まるので、ここは見た目だけ
    const going = ads < this.lastAds - 1e-5 ? 1 : ads > this.lastAds + 1e-5 ? 0 : this.adsLeaving;
    this.adsLeaving += (going - this.adsLeaving) * (1 - Math.exp(-dt * 22));
    this.lastAds = ads;
    const entering = 1 - Math.pow(1 - ads, 3.6);
    const leaving = ads * ads * (3 - 2 * ads);
    const adsVis = entering + (leaving - entering) * this.adsLeaving;

    // 黒帝刀構えブレンド: _darkMode時に 0.25s(lerp≈dt*4)かけて darkHipポーズへ遷移。
    // 解除でも同速で通常クナイ構えへ戻る。_darkPoseBlend は fistNodes ループ内で使用する。
    const _darkPoseTarget = this._darkMode ? 1.0 : 0.0;
    this._darkPoseBlend += (_darkPoseTarget - this._darkPoseBlend) * Math.min(1, dt * 4);

    // クナイ(素手)ガード構え: rest↔ads を adsVis で補間 + スイングオフセット加算。
    // スイングは加算デルタなので rest/ガード/resolveSightY 契約に無干渉。
    // 黒帝中は rest を DARK_POSES.darkHip へブレンドした上で ADS 補間する。
    if (this.fistNodes.length) {
      this.hands.holdSword(this._darkMode);
      const p = adsVis;
      // 黒帝刀構え用呼吸ゆらぎ: 大太刀の刀先が僅かに揺れる(~0.21Hz, 振幅0.008rad)。
      // ADS 収束と _darkPoseBlend の積でゼロへ収束させる(resolveSightY 契約を守る)。
      const darkBreathRot =
        this._darkMode
          ? Math.sin(this.breathPhase * 0.7 + 0.5) * 0.008 * (1 - adsVis) * this._darkPoseBlend
          : 0;
      for (const { node, pose } of this.fistNodes) {
        const dark = this._darkPoseBlend > 0 ? DARK_POSE_MAP.get(node.name) : undefined;
        const rp = pose.rest.p;
        const rr = pose.rest.r;
        // 長い刀を覗く構えへは、替わった瞬間に切り替える(刃ごと入れ替わるので継ぎ目は見えない)
        const { p: ap, r: ar } = (this._darkMode && dark?.darkAds) || pose.ads;
        // 黒帝中: rest をdarkHip へブレンドしてから ads 収束補間
        let rpx = rp[0], rpy = rp[1], rpz = rp[2];
        let rrx = rr[0], rry = rr[1], rrz = rr[2];
        if (dark) {
          const dh = dark.darkHip;
          const b = this._darkPoseBlend;
          rpx += (dh.p[0] - rp[0]) * b;
          rpy += (dh.p[1] - rp[1]) * b;
          rpz += (dh.p[2] - rp[2]) * b;
          rrx += (dh.r[0] - rr[0]) * b;
          rry += (dh.r[1] - rr[1]) * b;
          rrz += (dh.r[2] - rr[2]) * b;
        }
        const bx = rpx + (ap[0] - rpx) * p;
        const by = rpy + (ap[1] - rpy) * p;
        const bz = rpz + (ap[2] - rpz) * p;
        const brx = rrx + (ar[0] - rrx) * p;
        const bry = rry + (ar[1] - rry) * p;
        const brz = rrz + (ar[2] - rrz) * p;
        const gripped = node.name === FIST_GRIP;
        const sd = gripped ? this.swing.sample(0, this.swingPose) : this.swing.other(this.swingPose);
        // 黒帝中かつ刀ノードには呼吸ゆらぎ(X軸回転)を加算して刀先が微動する演出を加える
        const breathAdd = gripped ? darkBreathRot : 0;
        // R53 帝王溜め段: 加算デルタ(段レベルに平滑追従)。ADS中は縮退(照準契約優先)
        const emp = EMPEROR_CHARGE_MAX.get(node.name);
        const el = this._emperorChargeLevel * (1 - p);
        const ex = emp ? emp.p[0] * el : 0;
        const ey = emp ? emp.p[1] * el : 0;
        const ez = emp ? emp.p[2] * el : 0;
        const erx = emp ? emp.r[0] * el : 0;
        const ery = emp ? emp.r[1] * el : 0;
        const erz = emp ? emp.r[2] * el : 0;
        node.position.set(bx + sd[0] + ex, by + sd[1] + ey, bz + sd[2] + ez);
        node.rotation.set(brx + sd[3] + breathAdd + erx, bry + sd[4] + ery, brz + sd[5] + erz);
        if (gripped) {
          const g = this.gripPose;
          g[0] = bx + ex; g[1] = by + ey; g[2] = bz + ez;
          g[3] = brx + breathAdd + erx; g[4] = bry + ery; g[5] = brz + erz;
        }
      }
      // 溜めレベルの平滑追従+段3域(level>0.6)の刀身発光ブースト(base比+30%まで、opacity≤1)
      const empTarget = EMPEROR_STAGE_LEVEL[this._emperorChargeStage];
      this._emperorChargeLevel += (empTarget - this._emperorChargeLevel) * Math.min(1, dt * 10);
      if (this._chargeGlowMats.length) {
        const k = Math.max(0, (this._emperorChargeLevel - 0.6) / 0.4);
        for (const { mat, base } of this._chargeGlowMats) {
          mat.opacity = Math.min(1, base * (1 + 0.3 * k));
        }
      }
    }

    const pos = this._pos.lerpVectors(HIP_POSITION, this.adsTarget, adsVis);
    // BO2 DSR: 所作を「順序化」する。同時進行だとZラッシュが支配して正面から
    // 迫って見えるため、(1)右で構える→(2)右から中央へ横スイープ→(3)中央到達後に
    // スコープが目へ飛び込む→(4)ブラックアウト、の順に時間帯を分ける
    let scopeSlide = 0;
    if (state.scopeWeapon) {
      // X/Yはquintを使わず専用カーブ: 開始位置は腰だめよりさらに右(+0.12)で
      // ads 10〜68% をかけて中央へスイープ(それまで銃は明確に画面右にいる)
      const sweep = THREE.MathUtils.smoothstep(ads, 0.1, 0.68);
      scopeSlide = 1 - sweep;
      pos.x = THREE.MathUtils.lerp(HIP_POSITION.x + 0.12, ADS_X, sweep);
      // Y は武器ごとの adsY(=-sightY)へ収束させる。ADS_POSITION.y 固定だとサイトが
      // 画面中央からずれ、scopeReveal01 越えで上下スナップが出ていた
      pos.y = THREE.MathUtils.lerp(
        HIP_POSITION.y - 0.02,
        this.adsY,
        THREE.MathUtils.smoothstep(ads, 0.12, 0.7),
      );
      // Z ラッシュは中央到達後(58→74%がピーク)に発火: スコープが目へ飛び込み、
      // そのまま 70-90% のブラックアウト→スコープ画面へ繋がる
      const bell =
        THREE.MathUtils.smoothstep(ads, 0.58, 0.74) *
        (1 - THREE.MathUtils.smoothstep(ads, 0.74, 0.9));
      pos.z -= 0.2 * bell;
      pos.y += 0.05 * bell;
    }
    const motionIn = this.motionIn;
    motionIn.ads = adsVis;
    motionIn.mouseDX = state.mouseDX;
    motionIn.mouseDY = state.mouseDY;
    motionIn.moveFactor = state.moveFactor;
    motionIn.grounded = state.grounded;
    motionIn.motionScale = state.motionScale;
    motionIn.sprinting = state.sprinting;
    motionIn.sliding = state.sliding;
    motionIn.strafe = state.strafe;
    motionIn.forward = state.forward;
    motionIn.riseSpeed = state.riseSpeed;
    motionIn.eyeSpeed = state.eyeSpeed;
    motionIn.stride = state.stride;
    motionIn.wallDistance = state.wallDistance;
    motionIn.cooking = state.throwing != null;
    if (state.reloadRatio !== null || state.raiseRatio > 0) this.motion.cancelInspect();
    const move = this.motion.update(dt, motionIn);
    // 構え直し: 右下から銃口を下げたまま上がり、少し行き過ぎて据わる
    const low = state.raiseRatio;
    const rise = low * low * (3 - 2 * low);
    const settle = Math.sin(Math.min(1, low / 0.45) * Math.PI) * (low < 0.45 ? 1 : 0);
    pos.x += move.x + 0.05 * rise;
    // スコープを覗き込むほど銃を下げ、完全に覗いたらDOMスコープのため非表示にする
    pos.y += move.y + LOWERED_OFFSET * rise + 0.008 * settle - 0.55 * state.scopeReveal01 - landDip;
    pos.z += this.kickZ + move.z;
    this.root.position.copy(pos);
    this.root.visible = state.alive && state.scopeReveal01 < 0.95;

    let rotX = this.kickRot * 0.6 + counterKick - 0.62 * rise + 0.035 * settle + move.rx;
    // スコープ武器のADSで銃身をわずかに前へ倒す(スコープ接眼の所作)
    if (state.scopeWeapon) rotX += adsVis * 0.13;
    // 横滑り中は右担ぎのカント(傾き)+銃口をやや内向きに。中央到達で水平へ戻る
    const offset = this.hands.gunOffset;
    const rotZ = -0.16 * scopeSlide + offset[5]!;
    const slideYaw = 0.1 * scopeSlide;
    // 手の段取りに合わせた銃の傾き(弾倉口を見せる・挿した反動で跳ねる)
    this.root.position.x += offset[0]!;
    this.root.position.y += offset[1]!;
    this.root.position.z += offset[2]!;
    rotX += offset[3]!;
    // 構える途中で一度だけ銃が傾いて戻る
    const roll = Math.sin(adsVis * Math.PI) * 0.07;
    this.root.rotation.set(
      rotX,
      slideYaw + offset[4]! + move.ry + 0.3 * rise,
      rotZ + this.kickSide * 0.7 + move.rz + 0.32 * rise - roll,
    );

    this.placeAimDots(adsVis);

    // 刃の軌跡と帝王の刀の毎フレーム更新
    this.updateRibbon();
    this._updateEmperorBlade(dt);
    // R33 修羅バレル回転。R53-W1 F3: captureRig で捕捉済みの参照を使い、毎フレームの
    // traverse 検索を廃す(MovableRigの流儀。setWeapon 時に一度だけ引く)。
    if (this._minigunSpin01 > 0.01 && this.rig.barrel) {
      this._minigunBarrelRot += dt * this._minigunSpin01 * 26;
      this.rig.barrel.rotation.z = this._minigunBarrelRot;
    }
    // Fix-5: 万刃 ADS時ディスクz引き込み。腰だめ z=-0.12 → ADS z=+0.04 で視界クリア化。
    // setExoticCharge の charge オフセット(-c*0.06)と加算して update() が毎フレーム統合制御する。
    if (this.rig.shurikenBlades) {
      for (const blade of this.rig.shurikenBlades) {
        const baseZ = typeof blade.userData.shurikenBaseZ === 'number'
          ? blade.userData.shurikenBaseZ as number
          : -0.12;
        blade.position.z = THREE.MathUtils.lerp(baseZ, 0.04, adsVis) - this._banjinCharge01 * 0.06;
      }
    }
    // Fix-8: 天雷杖クリスタル ADS透過 (vm:crystal は tenrai-staff のみ存在)。
    // opacity 0.9(腰だめ) → 0.16(ADS) で輪郭を残しつつ視界確保。transparent=true は生成時に設定済み。
    if (this.rig.crystal) {
      const mat = this.rig.crystal.material as THREE.MeshStandardMaterial;
      if (mat.transparent) mat.opacity = THREE.MathUtils.lerp(this.exotic ? 0.5 : 0.9, 0.16, adsVis);
    }
  }

  private updateRibbon(): void {
    const kunai = this.swing.active ? this.gun?.getObjectByName(FIST_KUNAI) : undefined;
    if (!kunai) {
      this.ribbon.mesh.visible = false;
      return;
    }
    // クナイは握りに固定されているので、刃の両端は握りの座標で決まる
    kunai.updateMatrix();
    this.bladeBase.set(0, 0.006, this._darkMode ? -0.5 : -0.24).applyMatrix4(kunai.matrix);
    this.bladeTip.set(0, this._darkMode ? 0.03 : 0, this._darkMode ? -1.58 : -0.5).applyMatrix4(kunai.matrix);
    this.ribbon.update(this.swing, this.gripPose, this.bladeBase, this.bladeTip);
  }

  // 雷刀の帯を明滅させ、刀身と腕の炎と稲妻を今のモードに合わせる
  private _updateEmperorBlade(dt: number): void {
    if (this._lightningMode || this._kokuraiteiMode) {
      this._arcFlickerTimer -= dt;
      if (this._arcFlickerTimer <= 0) {
        this._arcFlickerTimer = 0.05 + Math.random() * 0.04;
        const lb = this.gun?.getObjectByName('vm:lightningBlade');
        lb?.traverse((child) => {
          if (!(child instanceof THREE.Mesh)) return;
          const mat = child.material as THREE.MeshBasicMaterial;
          if (mat.userData['isArcLine'] !== true) return;
          const base = this._kokuraiteiMode ? 0.35 : 0.38;
          mat.opacity = Math.min(1, base + Math.random() * 0.25);
        });
      }
    }
    const kind = this._effectiveKokuraitei() && (this._darkMode || this._lightningMode)
      ? 'kokuraitei'
      : this._darkMode
        ? 'dark'
        : this._lightningMode
          ? 'raitei'
          : 'none';
    const kunai = kind === 'none' ? null : this.gun?.getObjectByName(FIST_KUNAI) ?? null;
    if (kunai) this._bladeFx.setArm(this.hands.right.mesh.position, this.hands.right.forearmEnd(0.26, this.armEnd), kunai);
    this._bladeFx.update(dt, kind, kunai, this.root, this._darkMode);
  }

  // ── R33 特殊武器 公開セッター ────────────────────────────────────────────────
  setBowCharge(charge01: number): void {
    this._bowCharge01 = Math.max(0, Math.min(1, charge01));
    if (!this.gun || this.exotic) return;
    const pull = this._bowCharge01;
    layoutBow(this.gun, pull);
    for (const name of ['vm:strT', 'vm:strB']) {
      const string = this.gun.getObjectByName(name);
      if (!(string instanceof THREE.Mesh)) continue;
      const mat = string.material as THREE.MeshStandardMaterial;
      if (mat.emissive) mat.emissiveIntensity = pull * 0.75;
    }
  }

  setStaffCharge(charge01: number): void {
    this._staffCharge01 = Math.max(0, Math.min(1, charge01));
    if (this.rig.crystal) {
      const mat = this.rig.crystal.material as THREE.MeshStandardMaterial;
      if (mat.emissive) mat.emissiveIntensity = 0.1 + this._staffCharge01 * 0.75;
    }
  }

  /** 手の動きに合わせてリロード音を鳴らすための時点(0..1)。 */
  reloadCues(empty: boolean): ReturnType<FirstPersonHands['reloadCues']> {
    return this.hands.reloadCues(empty);
  }

  /** Query-only support-hand calibration hook. Null restores the authored pose. */
  debugSetArmAuditLeftHandDelta(
    delta: readonly [number, number, number, number, number, number] | null,
  ): readonly [number, number, number, number, number, number] | null {
    if (delta === null) {
      this.armAuditLeftHandDelta = null;
      return null;
    }
    if (delta.length !== 6 || delta.some((value) => !Number.isFinite(value))) return null;
    this.armAuditLeftHandDelta = [...delta] as const;
    return this.armAuditLeftHandDelta;
  }

  setMinigunSpin(spin01: number): void {
    this._minigunSpin01 = Math.max(0, Math.min(1, spin01));
  }

  /**
   * R53-W2: Pack-a-Punch改造演出。match が改造購入時に呼ぶ契約。
   * 約2.5秒: 武器が沈む→(非reduceMotion時のみ)アクセント材の火花的発光パルス→戻る。
   * reduceMotion=true時は0.5秒へ短縮しパルスは省略(沈み込み+復帰のみ)。
   * fire/reload可動ノード契約(rig.*ノードのrest=identity)には一切触れず、root一時
   * オフセット(update内のpapDip)とアクセント材emissiveIntensityの操作のみで完結する。
   * 呼び出し時点でタイマーが残っていても即座に上書き(再購入で演出をやり直す)。
   */
  playPapUpgradeAnim(reduceMotion = false): void {
    this._papAnimDuration = reduceMotion ? 0.5 : 2.5;
    this._papAnimTimer = this._papAnimDuration;
    this._papAnimReduced = reduceMotion;
  }

  /**
   * 特殊武器7種の溜め視覚を統一APIで制御する。
   * 'gekkou-bow'      → setBowCharge (vm:strT/B, vm:limbT/B, vm:arrowShaft/Tip)
   * 'tenrai-staff'    → setStaffCharge (vm:crystal emissiveIntensity)
   * 'shura-lmg'       → setMinigunSpin
   * 'fujin-fan'       → vm:fanRib の fan spread を広げる + emissive
   * 'banjin-smg'      → vm:shurikenBlade の emissive + Z 浮上
   * 'gouen-musket'    → 非黒 emissive 材を全輝度引き上げ (tracerColor 0xff4400)
   * 'shinkirou-sniper'→ 非黒 emissive 材を全輝度引き上げ (tracerColor 0x00eecc)
   */
  setExoticCharge(weaponId: string, charge01: number): void {
    const c = Math.max(0, Math.min(1, charge01));
    switch (weaponId) {
      case 'gekkou-bow':
        this.setBowCharge(c);
        return;
      case 'tenrai-staff':
        this.setStaffCharge(c);
        return;
      case 'shura-lmg':
        this.setMinigunSpin(c);
        return;
      default:
        break;
    }
    if (!this.gun) return;
    if (this.exotic) {
      // 手続きの形と違い、光と開き具合は update が決める
      this._exoticCharge01 = c;
      return;
    }
    // fan: vm:fanRib の spread + emissive
    if (weaponId === 'fujin-fan') {
      layoutFan(this.gun, c);
      this.gun.traverse((child) => {
        if (child.name !== 'vm:fanRib' || !(child instanceof THREE.Mesh)) return;
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat.emissive) mat.emissiveIntensity = 0.5 + c * 0.35;
      });
      return;
    }
    // banjin: vm:shurikenBlade の emissive を更新。Z は update() で ads01+charge 統合制御(Fix-5)
    if (weaponId === 'banjin-smg') {
      this._banjinCharge01 = c; // update() の ADS-z lerp で使用
      for (const child of this.rig.shurikenBlades ?? []) {
        if (!(child instanceof THREE.Mesh)) continue;
        const mat = child.material as THREE.MeshStandardMaterial;
        if (mat.emissive) mat.emissiveIntensity = 0.5 + c * 0.42;
      }
      return;
    }
    // gouen-musket / shinkirou-sniper: accent材(非黒 emissive)を輝度引き上げ
    this.gun.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const mat = child.material as THREE.MeshStandardMaterial;
      if (!(mat instanceof THREE.MeshStandardMaterial)) return;
      if (mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) return;
      if (child.userData.exoticEmissiveBase === undefined) {
        child.userData.exoticEmissiveBase = mat.emissiveIntensity;
      }
      const base = child.userData.exoticEmissiveBase as number;
      mat.emissiveIntensity = base + c * 0.4;
    });
  }

  // ── 黒帝モード API ─────────────────────────────────────────────────────────
  // 公開メソッド: match.ts 側から呼ぶ(Schwarzwald 発動時 active=true)。
  // active 時: 暗黒の煙オーラ + 刃紋を深紫 emissive へ切替 + 暗紫リムオーバーレイ。
  // 非 active 時: 即時通常へ復帰。武器切替を跨いでも _darkMode 状態を保持し、
  // fists 再装備で自動再適用する(setWeapon が担当)。dispose 完全。
  setKunaiDarkMode(active: boolean): void {
    if (this._darkMode === active) return;
    this._darkMode = active;
    // 黒雷帝: dark + lightning 同時発動時はコンバインドビジュアルへ
    if (active && this._lightningMode) {
      this._removeLightningOverlay();
      if (this.gun) {
        const kunai = this.gun.getObjectByName(FIST_KUNAI);
        if (kunai && !kunai.getObjectByName('vm:lightningBlade')) {
          // R55-WC2根治(LOW①): isKokuraitei決め打ち(true固定)を共通判定
          // _effectiveKokuraitei() に置換(_applyLightningModeVisuals側と一致させる)。
          this._buildLightningBladeMeshes(kunai, this._effectiveKokuraitei());
        }
      }
    }
    if (active) {
      this._applyDarkModeVisuals();
    } else {
      this._removeDarkRimOverlay();
      // R55-WC根治(HIGH③回帰): 黒帝発動中に雷帝(raitei)が併存すると、直前に
      // _buildLightningBladeMeshes(kunai, true) が黒刀サイズ(0.86m/z-0.62)で
      // vm:lightningBlade を構築している。黒帝だけが終了して雷帝が継続する場合、
      // 何もせず _restoreKunaiGlow を呼ぶと同メソッド末尾の再構築ガード
      // (!kunai.getObjectByName('vm:lightningBlade'))が「既に存在する」ため素通りし、
      // 黒刀サイズのまま実刀身(通常雷刀0.30m/z-0.34)と食い違う「浮いた棒」が残る。
      // ここで先に撤去してガードを発火させ、_restoreKunaiGlow → _applyLightningModeVisuals
      // 経由で現在の刀身サイズ(_darkMode は直前で既に false 済み)へ確実に再構築させる。
      if (this._lightningMode) this._removeLightningOverlay();
      this._restoreKunaiGlow();
    }
  }

  // R55-WC2根治(LOW②): 黒帝/雷帝の「実質的にkokuraitei扱いすべきか」の判定を
  // 一箇所に集約する。_kokuraiteiMode(明示的な黒雷帝発動フラグ)に加え、
  // dark + lightning が併存(黒帝と雷帝が別経路で同時発動)している場合も
  // 見た目上は黒雷帝と同じ紫系ビジュアルにする。setKunaiDarkMode の決め打ち(true固定)と
  // _applyLightningModeVisuals の _kokuraiteiMode 直読みがそれぞれ独立に判定していたため、
  // 武器切替でどちらの経路が再適用されるかによって色が反転するバグがあった。
  private _effectiveKokuraitei(): boolean {
    return this._kokuraiteiMode || (this._darkMode && this._lightningMode);
  }

  // 雷帝モード API: match.ts 側から呼ぶ(raiteiMode 発動時 active=true)。
  // kokuraitei=true のとき黒刀 + 紫/青縁の黒雷帝ビジュアル。
  setKunaiLightningMode(active: boolean, kokuraitei = false): void {
    if (this._lightningMode === active && this._kokuraiteiMode === kokuraitei) return;
    const wasActive = this._lightningMode;
    this._lightningMode = active;
    this._kokuraiteiMode = kokuraitei;
    if (active) {
      // R55-WC2根治(MEDIUM): トリプルN経由で雷帝→黒雷帝へ遷移する等、稼働中に
      // kokuraitei判定だけが変わるケースでは、_applyLightningModeVisuals が
      // 「vm:lightningBladeが既にあれば再構築しない/kunaiGlowが既に着色済みなら
      // 再着色しない」という冪等ガードを持つため、旧モード色(氷青)のリボンが
      // そのまま残ってしまう。稼働中の切替(wasActive=true)では一旦クリーンに
      // 撤去してから再構築し、新しい _effectiveKokuraitei() 判定の色を必ず反映させる。
      if (wasActive) {
        this._removeLightningOverlay();
        this._restoreKunaiGlowLightning();
      }
      this._applyLightningModeVisuals();
    } else {
      this._removeLightningOverlay();
      this._restoreKunaiGlowLightning();
    }
  }

  private _applyLightningModeVisuals(): void {
    if (!this.gun) return;
    const kunai = this.gun.getObjectByName(FIST_KUNAI);
    if (!kunai) return;
    // R55-WC2根治(LOW②): _kokuraiteiMode直読みではなく共通判定 _effectiveKokuraitei() を使う
    // (setKunaiDarkMode 経由の決め打ちと一致させ、武器切替での色反転を防ぐ)。
    const isKokuraitei = this._effectiveKokuraitei();
    if (!isKokuraitei && !this._darkMode) {
      kunai.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || !node.userData.kunaiGlow) return;
        if (node.userData.lightningOrigMat) return;
        const origMat = node.material as THREE.MeshStandardMaterial;
        const lm = origMat.clone();
        // R54-F8' E5: クロガネ套装 — 黒鋼の刀身+赤い残響(通常雷刀の氷青より優先)
        if (this._kuroganeStyleOn) {
          lm.emissive.setHex(0x8b0f14);
          lm.emissiveIntensity = 0.55;
          lm.color.setHex(0x0a0a0c);
        } else {
          lm.emissive.setHex(0x55bbff);
          lm.emissiveIntensity = 0.8;
          lm.color.setHex(0x002244);
        }
        lm.userData.shared = false;
        node.userData.lightningOrigMat = origMat;
        node.userData.lightningMat = lm;
        node.material = lm;
      });
    }
    if (!kunai.getObjectByName('vm:lightningBlade')) {
      this._buildLightningBladeMeshes(kunai, isKokuraitei);
    }
    if (isKokuraitei) {
      this.ribbon.setColor(0x6600bb);
    } else {
      this.ribbon.setColor(0x55bbff);
    }
  }

  // ── R53 帝王溜め段 API(M3配線: 溜め時間 0.5/1.2/2.2s の閾値跨ぎで 1|2|3、
  // リリース/中断/死亡で 0。音は sounds.emperorChargeStage(stage) を同じ跨ぎで1回)──
  setEmperorChargeStage(stage: 0 | 1 | 2 | 3): void {
    if (stage === this._emperorChargeStage) return;
    this._emperorChargeStage = stage;
    this._bladeFx.setBoost(stage);
    if (stage > 0 && this._chargeGlowMats.length === 0 && this.gun) {
      // 段3域の発光ブースト対象を1回だけ収集: 黒刀エッジ/コア+雷刀ビルボードライン。
      // R55確証[7]根治: R55新設の雷刀ビルボードリボン(makeArcLine, mat.userData.isArcLine=true。
      // 電弧フリッカー(_updateLightningArcFlicker系, 0.05-0.09sごとにopacity乱数上書き)が専有)
      // も同じ理由で対象外にする(実マーキングは material.userData 側。viewmodel.test.ts の
      // arcLineHexes ヘルパも同じ material.userData.isArcLine を参照)。
      for (const name of ['vm:darkBlade', 'vm:lightningBlade']) {
        const g = this.gun.getObjectByName(name);
        if (!g) continue;
        g.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const mat = node.material as THREE.Material;
          if (!(mat instanceof THREE.MeshBasicMaterial) || !mat.transparent) return;
          if (node.parent?.name === 'vm:katanaVeins') return; // 雷脈は常時一定輝度
          if (mat.userData.isArcLine === true) return; // 電弧フリッカーが専有(二重書き込み禁止)
          this._chargeGlowMats.push({ mat, base: mat.opacity });
        });
      }
    }
    if (stage === 0 && this._chargeGlowMats.length) {
      for (const { mat, base } of this._chargeGlowMats) mat.opacity = base;
      this._chargeGlowMats = [];
    }
  }

  // ── R53 恒久報酬: 刀身の白芯雷脈(kokurai-100 キル達成で progression/M3 が呼ぶ)──
  // 黒刀(vm:darkBlade)/雷刀(vm:lightningBlade)の構築時に反映され、後から on にした場合も
  // 既存ブレードへ即時追加する。off で除去(共有マテリアルは dispose しない)。
  setKatanaVeins(on: boolean): void {
    if (this._katanaVeinsOn === on) return;
    this._katanaVeinsOn = on;
    if (!this.gun) return;
    for (const name of ['vm:darkBlade', 'vm:lightningBlade']) {
      const g = this.gun.getObjectByName(name);
      if (!g) continue;
      const existing = g.getObjectByName('vm:katanaVeins');
      // R55 W-C3根治(MEDIUM[15]): _darkMode中(黒帝+雷帝併存)は vm:darkBlade 側が
      // 同一寸法(0.86m/z-0.62)の雷脈を既に提供する(_buildLightningBladeMeshes L4435と
      // 同一ガード)。vm:lightningBlade 側も darkMode 中は 0.86m 実寸で構築される(L4378-4379)ため、
      // ここで isDark=false(0.30m基準)の雷脈を追加すると刀身寸法と食い違う雷脈が二重描画される。
      const skipAdd = name === 'vm:lightningBlade' && this._darkMode;
      if (on && !existing && !skipAdd) {
        this._addKatanaVeins(g as THREE.Group, name === 'vm:darkBlade');
      } else if (!on && existing) {
        existing.traverse((node) => {
          if (node instanceof THREE.Mesh) node.geometry.dispose();
        });
        g.remove(existing);
      }
    }
  }

  // 白芯雷脈本体: 刀身に沿う極細の白青ライン2本(「脈」の揺らぎを示す)。
  // R55根治: 旧実装はBoxGeometryの完全な直線2本(僅かな傾き差のみ)で「直線二本」に
  // 見えていた。ランダムウォーク+両端テーパーの折れ線TubeGeometryに変え、刀身に
  // 沿って自然にうねる血管状の脈にする(振幅は稲妻アークよりずっと小さく=脈らしい
  // 微細な揺らぎに留める)。共有マテリアル(userData.shared=true)なので
  // 個体/オーバーレイのdispose経路で保護される。
  private _addKatanaVeins(bladeGroup: THREE.Group, isDark: boolean): void {
    const veins = new THREE.Group();
    veins.name = 'vm:katanaVeins';
    // R55-WC2根治(LOW④): コメントを実装値に一致させる。
    // 黒刀は全長0.86m(z -0.19..-1.05, 中心z-0.62)、雷刀(クナイ)は全長0.30m(z -0.19..-0.49, 中心z-0.34)
    const len = isDark ? 0.86 : 0.30;
    const cz = isDark ? -0.62 : -0.34;
    const y = isDark ? 0.012 : 0.008;
    const mat = getKatanaVeinMat();
    for (let i = 0; i < 2; i += 1) {
      const segLen = len * (1 - i * 0.18);
      const half = segLen / 2;
      const baseX = i === 0 ? 0.006 : -0.005;
      const baseY = y + i * 0.006;
      const ampX = segLen * 0.012; // 脈の揺らぎ: 稲妻より小振幅
      const ampY = segLen * 0.008;
      const pts = buildZigzagCenterline(cz - half, cz + half, baseX, baseY, ampX, ampY, 6);
      const vein = new THREE.Mesh(zigzagPointsToTube(pts, 0.0016), mat);
      vein.renderOrder = 9;
      veins.add(vein);
    }
    bladeGroup.add(veins);
  }

  // ── R54-F8' E5: クロガネ套装のトグル(M-EMP配線: 試合開始時にprofile.kuroganeStyleを反映。
  // 雷刀色の再適用のため、雷モード中に切替えた場合はオーバーレイ再構築を強制する)
  setKuroganeStyle(on: boolean): void {
    if (this._kuroganeStyleOn === on) return;
    this._kuroganeStyleOn = on;
    if (this._lightningMode) {
      // 雷モード中: 一旦剥がして再適用(lightningOrigMat復元→再クローン)で色系を切替
      this._removeLightningOverlay();
      this._restoreKunaiGlowLightning();
      this._applyLightningModeVisuals();
    }
  }

  // ── R54-F8' E2: 修羅の相の視覚(0=消灯/2=微発光/3=赤熱)。バレルは共有マテリアルのため
  // 加算オーバーレイ(半透明シリンダ)方式 — DC+1のみ、共有材のmutateなし。
  // M-EMP配線: shuraPhaseFor(連続ヒット数)の変化時に呼ぶ。武器切替でsetWeaponが自然に破棄。
  setShuraPhase(phase: 0 | 1 | 2 | 3): void {
    if (phase === this._shuraPhase) return;
    this._shuraPhase = phase;
    const barrel = this.gun?.getObjectByName('vm:barrel');
    if (!barrel) { this._shuraGlowMesh = null; return; }
    let mesh = barrel.getObjectByName('vm:shuraGlow') as THREE.Mesh | undefined;
    if (!mesh) {
      // バレル束(半径~0.07×bs2、長さ0.5×bs2)を包む薄い発光筒。bs2はバレル群実寸から推定不要 —
      // 親グループのローカルで固定寸(minigunのbs2=1.6実寸に合わせる)
      const geo = new THREE.CylinderGeometry(0.155, 0.155, 0.78, 12, 1, true);
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff5522,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mat.userData.shared = false;
      mesh = new THREE.Mesh(geo, mat);
      mesh.name = 'vm:shuraGlow';
      mesh.rotation.x = Math.PI / 2;
      mesh.position.set(0, 0, -0.59); // バレル群中心(bz≈-0.59×bs2相当)
      barrel.add(mesh);
    }
    this._shuraGlowMesh = mesh;
    const mat = mesh.material as THREE.MeshBasicMaterial;
    // 段0/1=消灯、段2=微発光(橙)、段3=赤熱(実効≤0.55: opacity 0.42×加算)
    const opacity = phase >= 3 ? 0.42 : phase === 2 ? 0.16 : 0;
    mat.opacity = opacity;
    mat.color.setHex(phase >= 3 ? 0xff2a10 : 0xff7a30);
    mesh.visible = opacity > 0;
  }

  // R55根治(ユーザー報告「黒雷帝/雷帝の刀の周りの雷がダサい直線二本で超変」):
  // 旧実装は PlaneGeometry(0.90×0.005) の完全な直線ビルボードを3枚、刀の実寸を無視した
  // 固定位置(z=-0.63・全長0.90)に貼っていた。小刀(雷刀, 実長0.30m)の場合は切先(-0.504)
  // をはるかに超えて浮いた直線になり、黒刀(1.4m大太刀)でもただの真っすぐな棒にしか
  // 見えなかった(稲妻ジグザグ化されていた_buildLightningArcMeshesの5本は別系統かつ
  // kokuraitei中はdarkMode優先で非表示になるため、常時見えていたのはこちらの直線だった)。
  // 今回: (1) 表示中の刀身実寸(darkMode=黒刀0.86m/通常=雷刀0.30m。白芯雷脈と同じ実測値)
  // に長さ・中心zを追従させ「浮き」を解消、(2) buildBoltRibbonGeometry のランダムウォーク
  // 折れ線ビルボードへ差し替え、直線ではなく不規則な稲妻ジグザグにする(ビルボードは
  // カメラへ正対する平面内に形状を描くため、稲妻ジグザグはそのまま平面内の形として維持
  // され「棒状ノイズ根治」のビルボード手法とも両立する)。
  private _buildLightningBladeMeshes(kunai: THREE.Object3D, isKokuraitei: boolean): void {
    const group = new THREE.Group();
    group.name = 'vm:lightningBlade';
    // darkMode中は黒刀(vm:darkBlade, 全長0.86m実効/中心z-0.62)が表示中の刀身、
    // それ以外は雷刀=小刀(全長0.30m/中心z-0.34)が表示中の刀身(白芯雷脈と同じ実測値)。
    const bladeLen = this._darkMode ? 0.86 : 0.30;
    const bladeCenterZ = this._darkMode ? -0.62 : -0.34;
    const makeArcLine = (color: number, opacity: number, posY: number): THREE.Mesh => {
      // 刀身長の78-95%をカバーする範囲でランダム化した稲妻リボン(3本が同一形状に
      // ならないようにする)。onBeforeRender ビルボードで常にカメラへ正対
      const len = bladeLen * (0.78 + Math.random() * 0.17);
      const thickness = 0.006 + Math.random() * 0.004;
      const segs = 9 + Math.floor(Math.random() * 4); // 9-12分割の折れ線稲妻
      const geo = buildBoltRibbonGeometry(len, thickness, segs);
      const mat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      mat.userData.shared = false;
      mat.userData.isArcLine = true;
      const arcMesh = new THREE.Mesh(geo, mat);
      arcMesh.position.set(0, posY, bladeCenterZ);
      arcMesh.renderOrder = 8;
      arcMesh.onBeforeRender = (_r2, _s2, cam): void => {
        // 長い向きは刃に沿わせたまま、幅だけを目へ向ける
        if (!arcMesh.parent) return;
        _bbEye.setFromMatrixPosition(cam.matrixWorld);
        arcMesh.parent.worldToLocal(_bbEye).sub(arcMesh.position);
        _bbSide.crossVectors(_bbEye, _bbAxis).normalize();
        _bbEye.crossVectors(_bbAxis, _bbSide);
        arcMesh.quaternion.setFromRotationMatrix(_bbBasis.makeBasis(_bbAxis, _bbSide, _bbEye));
        arcMesh.updateMatrix();
        arcMesh.matrixWorld.multiplyMatrices(arcMesh.parent.matrixWorld, arcMesh.matrix);
      };
      return arcMesh;
    };
    if (isKokuraitei) {
      group.add(makeArcLine(0x7700cc, 0.55, -0.030));
      group.add(makeArcLine(0x5500aa, 0.40, -0.020));
      group.add(makeArcLine(0x88aaff, 0.35, 0.034));
    } else if (this._kuroganeStyleOn) {
      // R54-F8' E5: クロガネ套装 — 赤亀裂ライン(氷青の代替、輝度は同等以下)
      group.add(makeArcLine(0xdd2233, 0.60, -0.030));
      group.add(makeArcLine(0xff5544, 0.40, -0.020));
      group.add(makeArcLine(0xcc1122, 0.35, 0.034));
    } else {
      group.add(makeArcLine(0x88ddff, 0.60, -0.030));
      group.add(makeArcLine(0xaaeeff, 0.45, -0.020));
      group.add(makeArcLine(0x66ccff, 0.35, 0.034));
    }
    // R53 恒久報酬: 雷脈が解放済みなら雷刀にも白芯ラインを乗せる。
    // R55-WC2根治(LOW③・二重描画): darkMode中(黒帝+雷帝併存)は vm:darkBlade 側の
    // _buildDarkBladeMeshes が既に同寸法(isDark=true, 0.86m/z-0.62)の白芯雷脈を
    // 追加済みのため、ここで vm:lightningBlade 側にも同一寸法・同一位置で追加すると
    // 完全に重なる二重描画になる。darkMode中は lightningBlade 側の追加をスキップし、
    // 通常時(!darkMode)のみ雷刀サイズ(0.30m/z-0.34)で追加する。黒帝解除時は
    // vm:lightningBlade が再構築される経路(setKunaiDarkMode→_restoreKunaiGlow→
    // _applyLightningModeVisuals)を通るため、その時点で _darkMode=false となり
    // 正しく再生成される。
    if (this._katanaVeinsOn && !this._darkMode) this._addKatanaVeins(group, false);
    kunai.add(group);
    this._lightningOverlayMeshes.push(group);
  }

  private _removeLightningOverlay(): void {
    for (const obj of this._lightningOverlayMeshes) {
      obj.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        node.geometry.dispose();
        const mat = node.material as THREE.Material;
        if (mat.userData.shared !== true) mat.dispose();
      });
      obj.parent?.remove(obj);
    }
    this._lightningOverlayMeshes = [];
  }

  // 雷モード刃紋 material を通常へ戻す + トレイルカラー復帰。
  // R24イディオム(_restoreKunaiGlow と同型): セカンダリを構えたまま雷帝表示を解除すると
  // キャッシュ内のクナイが雷マテリアルのまま残るため、現在の gun だけでなく
  // 武器キャッシュ全体を走査して復元する(冪等)。
  private _restoreKunaiGlowLightning(): void {
    const targets: THREE.Object3D[] = [];
    if (this.gun) {
      const held = this.gun.getObjectByName(FIST_KUNAI);
      if (held) targets.push(held);
    }
    for (const entry of this.cache.values()) {
      const cached = entry.gun.getObjectByName(FIST_KUNAI);
      if (cached && !targets.includes(cached)) targets.push(cached);
    }
    for (const kunai of targets) {
      kunai.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || !node.userData.kunaiGlow) return;
        if (!node.userData.lightningOrigMat) return;
        const lm = node.userData.lightningMat as THREE.Material | undefined;
        if (lm) lm.dispose();
        node.material = node.userData.lightningOrigMat as THREE.Material;
        node.userData.lightningOrigMat = undefined;
        node.userData.lightningMat = undefined;
      });
    }
    if (!this._darkMode) this.ribbon.setColor(0x8ab4ff);
  }

  // 刃紋を深紫 emissive へ切替 + 元刃非表示 + 超長黒刀メッシュ追加 + トレイルカラー変更
  private _applyDarkModeVisuals(): void {
    if (!this.gun) return;
    const kunai = this.gun.getObjectByName(FIST_KUNAI);
    if (!kunai) return;
    // 刃紋(userData.kunaiGlow=true)の material をクローンして深紫 emissive に(復元用に origMat を保存)
    kunai.traverse((node) => {
      if (!(node instanceof THREE.Mesh) || !node.userData.kunaiGlow) return;
      if (node.userData.origMat) return; // 既に切替済み(重複適用防止)
      const origMat = node.material as THREE.MeshStandardMaterial;
      const dm = origMat.clone();
      dm.emissive.setHex(0x6a00b0);
      dm.emissiveIntensity = 0.9;
      dm.color.setHex(0x2a0040);
      dm.userData.shared = false; // clone は個別 dispose が必要
      node.userData.origMat = origMat;
      node.userData.darkMat = dm;
      node.material = dm;
    });
    // 刀身コアメッシュ(kunaiBladeCore=true / kunaiGlow=true)を非表示にして黒刀に差し替える
    kunai.traverse((node) => {
      if (!(node instanceof THREE.Mesh)) return;
      if (!node.userData.kunaiBladeCore && !node.userData.kunaiGlow) return;
      if (node.userData.darkHidden) return; // 既に非表示(重複防止)
      node.visible = false;
      node.userData.darkHidden = true;
    });
    // 超長黒刀メッシュを追加(既に追加済みの場合はスキップ)
    if (!kunai.getObjectByName('vm:darkBlade')) {
      this._buildDarkBladeMeshes(kunai);
    }
    // トレイルカラーを黒紫へ
    this.ribbon.setColor(0x6a00b0);
  }

  // 黒刀の縁の材質は作り直さない(材質を捨てるとシェーダーも捨てられ、次の発動で止まる)
  private _darkEdgeMat: THREE.MeshBasicMaterial | null = null;
  private _darkEdgeMaterial(): THREE.MeshBasicMaterial {
    if (!this._darkEdgeMat) {
      this._darkEdgeMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
      });
      this._darkEdgeMat.userData.shared = true;
    }
    return this._darkEdgeMat;
  }

  /** 試合の準備で黒刀の縁のシェーダーを作っておく。戻り値で片付ける */
  prewarmDarkBlade(): () => void {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9), 3));
    const mesh = new THREE.Mesh(geometry, this._darkEdgeMaterial());
    this.root.add(mesh);
    return () => {
      this.root.remove(mesh);
      geometry.dispose();
    };
  }

  // 大型黒刀メッシュ群を 'vm:darkBlade' Group として kunai に追加する。
  // 刀身(0x0a0812/低metalness高rough/NormalBlending)+深紫エミシブエッジ+暗紫リムオーバーレイ。
  // 刃先は約1.4m(大太刀)・幅1.2倍。Group ごと _darkOverlayMeshes へ積んで一括 dispose。
  private _buildDarkBladeMeshes(kunai: THREE.Object3D): void {
    const group = new THREE.Group();
    group.name = 'vm:darkBlade';
    const model = gunModel('fists');
    const edgeShape = model && darkEdgeGeometry(model, 0.9);
    const bladeShape = model?.parts.get('dark');
    if (edgeShape && bladeShape) {
      group.add(new THREE.Mesh(bladeShape, getBakedMaterial()));
      const light = new THREE.Mesh(edgeShape, this._darkEdgeMaterial());
      light.renderOrder = 6;
      group.add(light);
      if (this._katanaVeinsOn) this._addKatanaVeins(group, true);
      kunai.add(group);
      this._darkOverlayMeshes.push(group);
      return;
    }

    const part = (geometry: THREE.BufferGeometry, hex: number, gain: number, y: number, z: number, rx = 0, ry = 0): THREE.BufferGeometry => {
      const g = geometry.index ? geometry.toNonIndexed() : geometry;
      if (g !== geometry) geometry.dispose();
      if (rx !== 0 || ry !== 0) g.applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)));
      g.translate(0, y, z);
      const color = new THREE.Color(hex).multiplyScalar(gain);
      const count = g.getAttribute('position').count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i += 1) color.toArray(colors, i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      return g;
    };
    const merge = (parts: THREE.BufferGeometry[]): THREE.BufferGeometry => {
      const merged = mergeGeometries(parts, false)!;
      for (const p of parts) p.dispose();
      return merged;
    };

    // 漆黒の刀身: ガード直後(-0.19)から切先(-1.59)まで。全長1.4mの大太刀
    const steel = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.05,
      roughness: 0.9,
      envMapIntensity: 0.08,
    });
    steel.userData.shared = false;
    const body = new THREE.Mesh(
      merge([
        part(new THREE.BoxGeometry(0.026, 0.058, 0.90), 0x0a0812, 1, 0.006, -0.64),
        part(new THREE.BoxGeometry(0.016, 0.065, 0.82), 0x060408, 1, 0.006, -0.60),
        part(new THREE.ConeGeometry(0.036, 0.50, 4), 0x0a0812, 1, 0.006, -1.34, Math.PI / 2, Math.PI / 4),
      ]),
      steel,
    );
    group.add(body);

    // 深紫の縁: 下縁の線と明るい芯、上縁の薄い線。濃さは色に焼き込む
    const edgeMat = this._darkEdgeMaterial();
    const edge = new THREE.Mesh(
      merge([
        part(new THREE.BoxGeometry(0.016, 0.004, 0.90), 0x6a00b0, 0.9, -0.026, -0.63),
        part(new THREE.BoxGeometry(0.008, 0.002, 0.90), 0xb430ff, 0.72, -0.027, -0.63),
        part(new THREE.BoxGeometry(0.012, 0.003, 0.88), 0x5500cc, 0.5, 0.033, -0.63),
        part(new THREE.PlaneGeometry(0.016, 0.90), 0x5500aa, 0.55, 0.035, -0.64, Math.PI / 2),
        part(new THREE.PlaneGeometry(0.016, 0.90), 0x5500aa, 0.55, -0.019, -0.64, Math.PI / 2),
      ]),
      edgeMat,
    );
    edge.renderOrder = 6;
    group.add(edge);

    // R53 恒久報酬: 雷脈が解放済みなら黒刀にも白芯ラインを乗せる
    if (this._katanaVeinsOn) this._addKatanaVeins(group, true);
    kunai.add(group);
    this._darkOverlayMeshes.push(group);
  }

  // 刃紋 material を通常色へ戻す + 刀身コアメッシュを再表示 + トレイルカラー復帰。
  // V24修正: 黒帝終了時にセカンダリを構えているとキャッシュ内のクナイが紫のまま残るため、
  // 現在の gun だけでなく武器キャッシュ全体を走査して復元する(冪等)。
  private _restoreKunaiGlow(): void {
    const targets: THREE.Object3D[] = [];
    if (this.gun) {
      const held = this.gun.getObjectByName(FIST_KUNAI);
      if (held) targets.push(held);
    }
    for (const entry of this.cache.values()) {
      const cached = entry.gun.getObjectByName(FIST_KUNAI);
      if (cached && !targets.includes(cached)) targets.push(cached);
    }
    for (const kunai of targets) {
      // 刃紋マテリアル復元
      kunai.traverse((node) => {
        if (!(node instanceof THREE.Mesh) || !node.userData.kunaiGlow) return;
        if (!node.userData.origMat) return;
        const dm = node.userData.darkMat as THREE.Material | undefined;
        if (dm) dm.dispose();
        node.material = node.userData.origMat as THREE.Material;
        node.userData.origMat = undefined;
        node.userData.darkMat = undefined;
      });
      // 刀身コアメッシュの可視性を復元(kunaiBladeCore または kunaiGlow で非表示にしたもの)
      kunai.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) return;
        if (!node.userData.darkHidden) return;
        node.visible = true;
        node.userData.darkHidden = undefined;
      });
    }
    // トレイルカラー: 雷帝モードが残っていれば雷帝色へ、そうでなければ通常色へ
    const trailColor = this._kokuraiteiMode ? 0x6600bb : this._lightningMode ? 0x55bbff : 0x8ab4ff;
    this.ribbon.setColor(trailColor);
    // 黒帝解除後も雷帝が継続する場合: 雷帝ビジュアルを再適用
    if (this._lightningMode && this.gun) {
      const kunai = this.gun.getObjectByName(FIST_KUNAI);
      if (kunai && !kunai.getObjectByName('vm:lightningBlade')) {
        this._applyLightningModeVisuals();
      }
    }
  }

  // 黒刀グループ(_darkOverlayMeshes)を全削除して GPU 資源を解放。
  // _darkOverlayMeshes は THREE.Object3D(Group 含む)なので traverse して Mesh を dispose する。
  private _removeDarkRimOverlay(): void {
    for (const obj of this._darkOverlayMeshes) {
      disposeGun(obj);
      obj.parent?.remove(obj);
    }
    this._darkOverlayMeshes = [];
  }
}
