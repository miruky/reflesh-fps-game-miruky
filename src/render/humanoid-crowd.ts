import * as THREE from 'three';
import {
  buildHumanoidCrowdGeometries,
  HUMANOID_CROWD_STYLE,
  HUMANOID_NODE_REST,
  type HumanoidCrowdGeometries,
  type HumanoidCrowdPose,
} from '../game/bot';
import { CrowdView, uploadInstances } from './crowd-draw';
import { makeCrowdMatrices, type ZombieCrowdMatrices } from './zombie-crowd';

// ═══ R54-W1(F4): humanoid群InstancedMeshレンダラ ═══════════════════════════════
//
// 目的: 生存中の normal/elite humanoid(PvP最大36体・ストーリー波)の描画を
// 「1体10メッシュ×36=360ドローコール」から「InstancedMesh 11本」へ畳む
// (R54計画#6 P0-a。zombie-crowd.tsで確立したパターンのhumanoid拡張)。
//
// ── ゾンビ版との差分(3つの壁の解法) ─────────────────────────────────────────
// 1. チーム色+tier発光+hitFlash: instanceColor=チーム色(diffuse)、aGlow属性=
//    「tierGlowBase + hitFlash項」で、シェーダが emissive += vInstColor×vGlow を加算。
//    個体経路の armor(emissive=チーム色×intensity)と同式。normal/eliteの
//    roughness/metalness差は armor系メッシュのtier分割(N/E)で吸収 → 計11本。
// 2. dissolve(死亡崩落): インスタンス内では実装しない(discard常時コンパイルは
//    early-Z破壊 — R11教訓)。死亡した瞬間にmatchがslotを解放し、個体rigへ
//    スワップバックする(rigは全個体が保持済み=メモリ増ゼロ。死亡FXがポップをマスク)。
// 3. ファイナルキルカム: FK開始でmatchが全humanoidをスワップアウト(シネマカット
//    境界=ポップ不可視)。FkPose APIは個体rig前提のまま無改修。
//
// ── match配線(feedHumanoidCrowd)への契約 ──────────────────────────────────
// ・instanced対象: kind==='humanoid' && (tier==='normal'||'elite') && alive
//   && !shadowCasting(最近接8体=影LODは個体経路でarticulated影を落とす)
//   && !killcam.playing。master/boss/giant/機械系/zombieは常にObject3D経路。
// ・スワップは毎フレームの自己修復ループ(eligible判定→acquire/release)で行う。
//   死亡・FK・影昇格のどの遷移でも同フレームで正しい経路に収束する。
// ・キルスイッチ: HUMANOID_CROWD_INSTANCED=false でmatchはレンダラを生成せず、
//   全humanoidが従来経路(crowdSlot=-1)。出荷直前の退避手段。
// ・計測: ?perfhud=1 のDCカウンタで before/after を確認(36体: 360→最近接8×10+11≈91DC)。
//
// ── 設計判断の記録 ──────────────────────────────────────────────────────────
// ・emissiveはvColor(=ジオメトリAO×instanceColor)ではなく専用varying vInstColor
//   (instanceColorそのもの)を使う — 個体経路のemissiveはAO非適用のため(等価性優先)。
// ・バイザー/胸帯(bodyGlow)はaGlow=0.9固定(個体経路のemissiveIntensity 0.9)。
//   glow材のdiffuse(0x0d0f13)はinstanceColorで微小にtintされるが、ほぼ黒のため不可視。
// ・gun(ライフル)は全クラス共通の1形状が既存仕様(buildMeshは武器クラス非依存)
//   → 追加判断は不要だった。固定色0x202227・instanceColorなし。

export const HUMANOID_CROWD_INSTANCED = true;
export const HUMANOID_CROWD_CAPACITY = 48; // PvP最大36+ストーリー波の余裕

// ── 正準ジオメトリ(モジュール1回)─────────────────────────────────────────────
let canonical: HumanoidCrowdGeometries | null = null;
export function humanoidCrowdGeometries(): HumanoidCrowdGeometries {
  if (!canonical) canonical = buildHumanoidCrowdGeometries();
  return canonical;
}

// ── 共有マテリアル(armor N/E + glow は aGlow パッチ付き)──────────────────────
function patchGlowShader(mat: THREE.MeshStandardMaterial, key: string): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aGlow;\nvarying float vGlow;\nvarying vec3 vInstColor;',
      )
      .replace(
        '#include <begin_vertex>',
        [
          '#include <begin_vertex>',
          'vGlow = aGlow;',
          '#ifdef USE_INSTANCING_COLOR',
          'vInstColor = instanceColor.rgb;',
          '#else',
          'vInstColor = vec3(1.0);',
          '#endif',
        ].join('\n'),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vGlow;\nvarying vec3 vInstColor;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vInstColor * vGlow;',
      );
  };
  mat.customProgramCacheKey = () => key;
}

interface HumanoidCrowdMats {
  armorNormal: THREE.MeshStandardMaterial;
  armorElite: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  gun: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;
}
let crowdMats: HumanoidCrowdMats | null = null;
function sharedHumanoidCrowdMats(): HumanoidCrowdMats {
  if (!crowdMats) {
    const S = HUMANOID_CROWD_STYLE;
    // armor: 白ベース(diffuse=instanceColor×頂点AO)。emissiveはシェーダパッチが
    // vInstColor×aGlow を加算(個体経路の emissive=チーム色×intensity と同式)。
    const armorNormal = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: S.armorRoughnessNormal,
      metalness: S.armorMetalnessNormal,
      vertexColors: true,
    });
    patchGlowShader(armorNormal, 'hibana-hcrowd-armor-n');
    const armorElite = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: S.armorRoughnessElite,
      metalness: S.armorMetalnessElite,
      vertexColors: true,
    });
    patchGlowShader(armorElite, 'hibana-hcrowd-armor-e');
    const dark = new THREE.MeshStandardMaterial({
      color: 0xffffff, // instanceColor = チーム色×darkMul
      roughness: S.darkRoughness,
      metalness: S.darkMetalness,
      vertexColors: true,
    });
    const gun = new THREE.MeshStandardMaterial({
      color: S.gunColor,
      roughness: S.gunRoughness,
      metalness: S.gunMetalness,
      vertexColors: true,
    });
    const glow = new THREE.MeshStandardMaterial({
      color: S.glowColor,
      roughness: S.glowRoughness,
    });
    patchGlowShader(glow, 'hibana-hcrowd-glow');
    for (const m of [armorNormal, armorElite, dark, gun, glow]) m.userData.shared = true;
    crowdMats = { armorNormal, armorElite, dark, gun, glow };
  }
  return crowdMats;
}

// ── 行列合成(syncMesh humanoid生存分岐の鏡写し。純関数・アロケゼロ)──────────
// 式を変更する場合は必ず bot.ts syncMesh 側と同時に変更すること
// (humanoid-crowd.test.ts が実Botとの行列比較で検知する)。
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3(1, 1, 1);
const _eul = new THREE.Euler();
const _qua = new THREE.Quaternion();
const _mGroup = new THREE.Matrix4();
const _mNode = new THREE.Matrix4();

function mulNode(
  out: THREE.Matrix4,
  parent: THREE.Matrix4,
  x: number,
  y: number,
  z: number,
  rotX: number,
  rotZ: number,
): void {
  _eul.set(rotX, 0, rotZ);
  _qua.setFromEuler(_eul);
  _mNode.compose(_pos.set(x, y, z), _qua, _scl.set(1, 1, 1));
  out.multiplyMatrices(parent, _mNode);
}

export function composeHumanoidCrowdMatrices(
  p: HumanoidCrowdPose,
  out: ZombieCrowdMatrices,
): void {
  // ── group(位置+heading。humanoidはvisualLift/scale非対象=normal・elite限定)──
  _eul.set(0, p.heading, 0);
  _qua.setFromEuler(_eul);
  _mGroup.compose(_pos.set(p.x, p.y, p.z), _qua, _scl.set(1, 1, 1));
  // ── rig(歩行ボブ+呼吸+被弾のけぞり)──
  const s = Math.sin(p.walkPhase);
  const swing = s * p.walkAmp * 0.8;
  const idle = 1 - Math.min(1, p.walkAmp);
  const breath = Math.sin(p.anim * 2.1) * 0.012 * idle;
  const rigY = p.rigLiftY + Math.abs(Math.cos(p.walkPhase)) * p.walkAmp * 0.04 + breath;
  const rigRotX = -(p.flinch / 0.14) * 0.18;
  _eul.set(rigRotX, 0, 0);
  _qua.setFromEuler(_eul);
  _mNode.compose(_pos.set(0, rigY, 0), _qua, _scl.set(1, 1, 1));
  out.body.multiplyMatrices(_mGroup, _mNode);
  // ── armRig(把持ポーズの微スウェイ)──
  const armRotX = Math.sin(p.anim * 1.5) * 0.05 * idle - swing * 0.12;
  const armRotZ = Math.sin(p.anim * 0.9 + 1.1) * 0.03 * idle;
  mulNode(out.arm, out.body, 0, HUMANOID_NODE_REST.armRigY, 0, armRotX, armRotZ);
  // ── 脚(逆位相スイング+接地側の膝曲げ)──
  mulNode(out.thighL, out.body, -HUMANOID_NODE_REST.legX, HUMANOID_NODE_REST.legY, 0, swing, 0);
  mulNode(out.thighR, out.body, HUMANOID_NODE_REST.legX, HUMANOID_NODE_REST.legY, 0, -swing, 0);
  const kneeL = Math.max(0, -s) * p.walkAmp;
  const kneeR = Math.max(0, s) * p.walkAmp;
  mulNode(out.shinL, out.thighL, 0, HUMANOID_NODE_REST.kneeY, 0, kneeL, 0);
  mulNode(out.shinR, out.thighR, 0, HUMANOID_NODE_REST.kneeY, 0, kneeR, 0);
}

const ZERO_M4 = new THREE.Matrix4().makeScale(0, 0, 0);
const _matScratch = makeCrowdMatrices();
const _skin = new THREE.Color();
const _dark = new THREE.Color();

// 足元基準ではなく剛体中心基準の球。銃先まで含む実測1.3m未満に余白を足してある
// (humanoid-crowd.test.ts が歩幅とのけぞりの端まで動かして確かめる)。
export const HUMANOID_CULL_CENTER_Y = 0.15;
export const HUMANOID_CULL_RADIUS = 1.7;

/** 初回だけ混ぜる見えない1体。全11本を最初のコマで一度描き、試合中に描画の準備が走らないようにする。 */
const WARMUP_SLOT = -1;

function emptyPose(): HumanoidCrowdPose {
  return {
    x: 0, y: 0, z: 0, rigLiftY: 0, heading: 0, walkPhase: 0, walkAmp: 0,
    anim: 0, flinch: 0, glow: 0, elite: false, colorHex: 0xffffff, visible: false,
  };
}

/** 同じ姿勢で描く部位の行列。複数のメッシュが1つを共有し、転送も1回で済ませる。 */
function instanceMatrices(count: number): THREE.InstancedBufferAttribute {
  const attribute = new THREE.InstancedBufferAttribute(new Float32Array(count * 16), 16);
  attribute.setUsage(THREE.DynamicDrawUsage);
  return attribute;
}

function instanceColors(count: number): THREE.InstancedBufferAttribute {
  return new THREE.InstancedBufferAttribute(new Float32Array(count * 3).fill(1), 3);
}

function instanceGlow(count: number): THREE.InstancedBufferAttribute {
  // 既定=バイザー値(armor系は描く直前に上書きする)
  const attribute = new THREE.InstancedBufferAttribute(
    new Float32Array(count).fill(HUMANOID_CROWD_STYLE.visorGlow),
    1,
  );
  attribute.setUsage(THREE.DynamicDrawUsage);
  return attribute;
}

// ── 群レンダラ本体(11本)────────────────────────────────────────────────────
// 描く順は「normalが先、eliteが後」。normal用と共通のメッシュは0番から、
// elite用だけは自分の属性を持つ。画面に映らない体と、使っていないtierは描かない。
export class HumanoidCrowdRenderer {
  private readonly bodyArmorN: THREE.InstancedMesh;
  private readonly bodyArmorE: THREE.InstancedMesh;
  private readonly bodyDark: THREE.InstancedMesh;
  private readonly bodyGlow: THREE.InstancedMesh;
  private readonly armArmorN: THREE.InstancedMesh;
  private readonly armArmorE: THREE.InstancedMesh;
  private readonly armDark: THREE.InstancedMesh;
  private readonly armGun: THREE.InstancedMesh;
  private readonly thighN: THREE.InstancedMesh;
  private readonly thighE: THREE.InstancedMesh;
  private readonly shin: THREE.InstancedMesh;
  private readonly all: THREE.InstancedMesh[];
  private readonly glowAttrs = new Map<THREE.InstancedMesh, THREE.InstancedBufferAttribute>();
  private readonly freeSlots: number[] = [];
  private readonly usedSlots: boolean[] = [];
  private readonly poses: HumanoidCrowdPose[] = [];
  private maxUsed = -1;

  private readonly view = new CrowdView();
  private readonly normals: number[] = [];
  private readonly elites: number[] = [];
  private readonly drawnNormals: number[] = [];
  private readonly drawnElites: number[] = [];
  private posesChanged = true;
  private warmed = false;
  private hidden = false;

  constructor(scene: THREE.Scene) {
    const geo = humanoidCrowdGeometries();
    const mats = sharedHumanoidCrowdMats();
    // 見えない1体(WARMUP_SLOT)がnormalとeliteに1つずつ入る分の余裕
    const cap = HUMANOID_CROWD_CAPACITY + 2;
    const make = (
      g: THREE.BufferGeometry,
      m: THREE.Material,
      matrices: THREE.InstancedBufferAttribute,
      colors: THREE.InstancedBufferAttribute | null,
      glow: THREE.InstancedBufferAttribute | null,
    ): THREE.InstancedMesh => {
      // aGlow属性はジオメトリに付くため、レンダラ専有のcloneへ付与する
      // (正準ジオメトリ本体は汚さない。cloneは属性を複製するのでモジュール寿命の
      // canonicalと独立 — disposeでclone側のみ解放する)
      const geom = glow ? g.clone() : g;
      if (glow) geom.setAttribute('aGlow', glow);
      const mesh = new THREE.InstancedMesh(geom, m, 0);
      mesh.instanceMatrix = matrices;
      mesh.instanceColor = colors;
      mesh.frustumCulled = false; // 体ごとの判定は prepareDraw が行う
      mesh.castShadow = false; // 影は最近接8体のObject3D経路が担う
      mesh.receiveShadow = false;
      scene.add(mesh);
      if (glow) this.glowAttrs.set(mesh, glow);
      return mesh;
    };
    const body = instanceMatrices(cap);
    const arm = instanceMatrices(cap);
    const skin = instanceColors(cap);
    const dark = instanceColors(cap);
    const glowN = instanceGlow(cap);
    const bodyE = instanceMatrices(cap);
    const armE = instanceMatrices(cap);
    const skinE = instanceColors(cap);
    const glowE = instanceGlow(cap);
    this.bodyArmorN = make(geo.bodyArmor, mats.armorNormal, body, skin, glowN);
    this.bodyArmorE = make(geo.bodyArmor, mats.armorElite, bodyE, skinE, glowE);
    this.bodyDark = make(geo.bodyDark, mats.dark, body, dark, null);
    this.bodyGlow = make(geo.bodyGlow, mats.glow, body, skin, instanceGlow(cap));
    this.armArmorN = make(geo.armArmor, mats.armorNormal, arm, skin, glowN);
    this.armArmorE = make(geo.armArmor, mats.armorElite, armE, skinE, glowE);
    this.armDark = make(geo.armDark, mats.dark, arm, dark, null);
    this.armGun = make(geo.armGun, mats.gun, arm, null, null);
    this.thighN = make(
      geo.thigh, mats.armorNormal, instanceMatrices(cap * 2), instanceColors(cap * 2), instanceGlow(cap * 2),
    );
    this.thighE = make(
      geo.thigh, mats.armorElite, instanceMatrices(cap * 2), instanceColors(cap * 2), instanceGlow(cap * 2),
    );
    this.shin = make(geo.shin, mats.dark, instanceMatrices(cap * 2), instanceColors(cap * 2), null);
    this.all = [
      this.bodyArmorN,
      this.bodyArmorE,
      this.bodyDark,
      this.bodyGlow,
      this.armArmorN,
      this.armArmorE,
      this.armDark,
      this.armGun,
      this.thighN,
      this.thighE,
      this.shin,
    ];
    for (let i = HUMANOID_CROWD_CAPACITY - 1; i >= 0; i -= 1) this.freeSlots.push(i);
    for (let i = 0; i < HUMANOID_CROWD_CAPACITY; i += 1) {
      this.usedSlots.push(false);
      this.poses.push(emptyPose());
    }
  }

  acquire(): number {
    const slot = this.freeSlots.pop();
    if (slot === undefined) return -1;
    this.usedSlots[slot] = true;
    if (slot > this.maxUsed) this.maxUsed = slot;
    return slot;
  }

  release(slot: number): void {
    if (slot < 0 || slot >= HUMANOID_CROWD_CAPACITY || !this.usedSlots[slot]) return;
    this.usedSlots[slot] = false;
    this.freeSlots.push(slot);
    this.poses[slot]!.visible = false;
    if (slot === this.maxUsed) {
      let m = this.maxUsed - 1;
      while (m >= 0 && !this.usedSlots[m]) m -= 1;
      this.maxUsed = m;
    }
  }

  /** 姿勢の値だけを控える。行列は prepareDraw が、映る体の分だけ計算する。 */
  pose(slot: number, p: HumanoidCrowdPose): void {
    if (slot < 0 || !this.usedSlots[slot]) return;
    Object.assign(this.poses[slot]!, p);
  }

  commit(): void {
    this.posesChanged = true;
  }

  /** 描く直前に1回呼ぶ。映る体を0番から詰め、変わった分だけを転送する。 */
  prepareDraw(camera?: THREE.PerspectiveCamera): void {
    const viewChanged = this.view.update(camera);
    if (!viewChanged && !this.posesChanged) return;
    const { normals, elites } = this;
    normals.length = 0;
    elites.length = 0;
    for (let slot = 0; slot <= this.maxUsed; slot += 1) {
      const p = this.poses[slot]!;
      if (!p.visible || !this.view.sees(p.x, p.y + p.rigLiftY + HUMANOID_CULL_CENTER_Y, p.z, HUMANOID_CULL_RADIUS)) {
        continue;
      }
      (p.elite ? elites : normals).push(slot);
    }
    if (!this.warmed) {
      normals.push(WARMUP_SLOT);
      elites.push(WARMUP_SLOT);
    }
    // 視点だけが動いて映る顔ぶれが同じなら、前に送った行列がそのまま使える。
    if (!this.posesChanged && sameList(normals, this.drawnNormals) && sameList(elites, this.drawnElites)) return;
    this.posesChanged = false;
    this.warmed = true;
    copyList(normals, this.drawnNormals);
    copyList(elites, this.drawnElites);
    this.writeDrawList();
  }

  activeCount(): number {
    let c = 0;
    for (const used of this.usedSlots) if (used) c += 1;
    return c;
  }

  /** Query-gated stage screenshot audit: keep slots/pose work intact, hide rendering only. */
  setVisible(visible: boolean): void {
    this.hidden = !visible;
    for (const mesh of this.all) mesh.visible = visible;
  }

  /** 試合dispose: シーンから外しインスタンス属性+aGlow用cloneジオメトリを解放。
   * 正準ジオメトリ/共有マテリアルはモジュール寿命(有界)なので解放しない。 */
  dispose(scene: THREE.Scene): void {
    for (const mesh of this.all) {
      scene.remove(mesh);
      mesh.dispose();
      // aGlow付きメッシュはclone専有ジオメトリ(canonicalとは別実体)なので解放する
      if (this.glowAttrs.has(mesh)) mesh.geometry.dispose();
    }
  }

  private writeDrawList(): void {
    const { normals, elites } = this;
    const n = normals.length;
    const total = n + elites.length;
    for (let i = 0; i < total; i += 1) {
      const elite = i >= n;
      const slot = elite ? elites[i - n]! : normals[i]!;
      const p = slot === WARMUP_SLOT ? null : this.poses[slot]!;
      if (p) composeHumanoidCrowdMatrices(p, _matScratch);
      const m = p ? _matScratch : ZERO_MATRICES;
      const own = elite ? i - n : i;
      putMatrix(this.bodyDark, i, m.body);
      putMatrix(this.armDark, i, m.arm);
      putMatrix(this.shin, i * 2, m.shinL);
      putMatrix(this.shin, i * 2 + 1, m.shinR);
      if (elite) {
        putMatrix(this.bodyArmorE, own, m.body);
        putMatrix(this.armArmorE, own, m.arm);
      }
      const thigh = elite ? this.thighE : this.thighN;
      putMatrix(thigh, own * 2, m.thighL);
      putMatrix(thigh, own * 2 + 1, m.thighR);
      if (p) this.writeTint(p, i, own, elite);
    }
    this.setDrawCount(this.bodyArmorN, n);
    this.setDrawCount(this.armArmorN, n);
    this.setDrawCount(this.thighN, n * 2);
    for (const mesh of [this.bodyArmorE, this.armArmorE]) this.setDrawCount(mesh, elites.length);
    this.setDrawCount(this.thighE, elites.length * 2);
    for (const mesh of [this.bodyDark, this.bodyGlow, this.armDark, this.armGun]) this.setDrawCount(mesh, total);
    this.setDrawCount(this.shin, total * 2);
    if (total > 0) for (const mesh of [this.bodyDark, this.armDark]) uploadInstances(mesh.instanceMatrix, total);
    if (total > 0) uploadInstances(this.shin.instanceMatrix, total * 2);
    if (n > 0) uploadInstances(this.thighN.instanceMatrix, n * 2);
    if (elites.length > 0) {
      uploadInstances(this.bodyArmorE.instanceMatrix, elites.length);
      uploadInstances(this.armArmorE.instanceMatrix, elites.length);
      uploadInstances(this.thighE.instanceMatrix, elites.length * 2);
    }
  }

  /** 色と発光。並びが変わった時と被弾の光の間しか変わらないので、違う時だけ転送する。 */
  private writeTint(p: HumanoidCrowdPose, index: number, own: number, elite: boolean): void {
    // 色: armor/glow=チーム色、dark=チーム色×darkMul(個体経路の実式)
    _skin.setHex(p.colorHex);
    _dark.copy(_skin).multiplyScalar(HUMANOID_CROWD_STYLE.darkMul);
    putColor(this.bodyGlow, index, _skin);
    putColor(this.bodyDark, index, _dark);
    putColor(this.shin, index * 2, _dark);
    putColor(this.shin, index * 2 + 1, _dark);
    const thigh = elite ? this.thighE : this.thighN;
    putColor(thigh, own * 2, _skin);
    putColor(thigh, own * 2 + 1, _skin);
    if (elite) putColor(this.bodyArmorE, own, _skin);
    // aGlow: armor系=tierGlow+hitFlash項(個体経路のemissiveIntensityと同式)。
    // bodyGlow(バイザー)は固定0.9(既定値のまま=書き込み不要)
    this.putGlow(elite ? this.bodyArmorE : this.bodyArmorN, own, p.glow);
    this.putGlow(thigh, own * 2, p.glow);
    this.putGlow(thigh, own * 2 + 1, p.glow);
  }

  private setDrawCount(mesh: THREE.InstancedMesh, count: number): void {
    mesh.count = count;
    // 0体でも描画の準備だけは走るので、外しておく。
    mesh.visible = count > 0 && !this.hidden;
  }

  private putGlow(mesh: THREE.InstancedMesh, index: number, value: number): void {
    const attribute = this.glowAttrs.get(mesh)!;
    if (attribute.array[index] === Math.fround(value)) return;
    attribute.array[index] = value;
    attribute.needsUpdate = true;
  }
}

const ZERO_MATRICES: ZombieCrowdMatrices = {
  body: ZERO_M4, arm: ZERO_M4, thighL: ZERO_M4, thighR: ZERO_M4, shinL: ZERO_M4, shinR: ZERO_M4,
};

function putMatrix(mesh: THREE.InstancedMesh, index: number, matrix: THREE.Matrix4): void {
  matrix.toArray(mesh.instanceMatrix.array, index * 16);
}

function putColor(mesh: THREE.InstancedMesh, index: number, color: THREE.Color): void {
  const attribute = mesh.instanceColor!;
  const { array } = attribute;
  const at = index * 3;
  if (array[at] === Math.fround(color.r) && array[at + 1] === Math.fround(color.g) && array[at + 2] === Math.fround(color.b)) {
    return;
  }
  color.toArray(array, at);
  attribute.needsUpdate = true;
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function copyList(from: readonly number[], to: number[]): void {
  to.length = from.length;
  for (let i = 0; i < from.length; i += 1) to[i] = from[i]!;
}
