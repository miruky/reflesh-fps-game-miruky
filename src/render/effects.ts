import * as THREE from 'three';
import { EffectPool } from './effect-pool';
import { CombatFx, type FxSurface } from './fx/combat-fx';
import type { PowerUpKind } from '../game/zombie-economy';
import type { PointLightSlots } from './light-slots';
import { lightShaft, propMesh, removeGlow } from './objective-props';
import type { EmperorFx } from './emperor/fx';
import type { EmperorKind } from './emperor/palette';

interface Timed<T> {
  obj: T;
  life: number;
  maxLife: number;
}

// ── R53-W2: 瘴気ゾンビ(miasma)撃破の毒雲 ──
// zombie-economy.ts にも同名/同値の定数があるが、render層をgame層の定数に
// 依存させないためここでは独立してローカル定義する(値は揃える契約)。
const MIASMA_DURATION_S = 6; // 寿命(秒)。zombie-economy.MIASMA_DURATION_S と同値
const MIASMA_RADIUS_M = 4; // 目安半径(m)。zombie-economy.MIASMA_RADIUS_M と同値
const MIASMA_MAX = 4; // 同時アクティブ上限(超過時は最古を強制リサイクル)
const MIASMA_LAYER_MAX = 4; // 3〜5層 → 固定4層(pool再利用のため子要素数は固定にする)
const MIASMA_PARTICLE_MAX = 5; // 浮遊粒子少量。reduceMotion時は0

// ── R53-W2: パワーアップ・ビーコン(kind別発光色) ──
const POWERUP_BEACON_COLORS: Record<PowerUpKind, number> = {
  insta: 0xff3b2e,
  double: 0xffc53a,
  nuke: 0x9dff6a,
  maxammo: 0x4a9bff,
  carpenter: 0xff9a45,
};

const MOON_SPARK = new THREE.Color(0x9fbcff);
const EMBER = new THREE.Color(0xff8a2a);

// 平面の形(輪・円・菱形)は視点からは表か裏の片方しか見えないので1回の描画で足りる。
// 指定しないと裏と表の2回に分けられ、そのたびに材質が作り直し扱いになる。立体には使わない
const FLAT_BOTH_SIDES = { side: THREE.DoubleSide, forceSinglePass: true } as const;

// 試合前のコンパイルに演出と手元の武器のシェーダーを含めるための見本。大きさ0・透明で何も塗らない。
// 読み込み時に1つだけ作る(試合ごとに作ると、UUIDの生成で試合と共有する乱数が進む)
const flatSample = new THREE.Group();
flatSample.visible = false;
flatSample.scale.setScalar(0);
{
  const geometry = new THREE.CircleGeometry(0.06, 8);
  const params = { transparent: true, opacity: 0, depthWrite: false, ...FLAT_BOTH_SIDES };
  flatSample.add(
    new THREE.Mesh(geometry, new THREE.MeshBasicMaterial(params)),
    new THREE.Mesh(geometry, new THREE.MeshStandardMaterial(params)), // 照準のレンズ
    new THREE.Line(geometry, new THREE.LineDashedMaterial({ transparent: true, opacity: 0 })), // 投擲の軌道
  );
  // 試合終了時に場の物をまとめて解放する処理が、全試合で使うこの見本を捨てないようにする
  geometry.userData.shared = true;
  for (const child of flatSample.children) ((child as THREE.Mesh).material as THREE.Material).userData.shared = true;
}

// トレーサー・弾痕・爆発・スモークなど、寿命つき演出のプール管理。
// ステージ切替時はclearで全て破棄する。
export class Effects {
  /** 短命の演出の材質と形の使い回し */
  private readonly pool = new EffectPool();
  private tracers: Timed<THREE.Line>[] = [];
  private blasts: Timed<THREE.Mesh>[] = [];
  private flames: Timed<THREE.Group>[] = [];
  private sparks: Timed<THREE.Group>[] = [];
  private flares: Timed<THREE.Mesh>[] = [];
  private rings: Timed<THREE.Mesh>[] = []; // 素手ウルトの拡大衝撃リング/刃閃フラッシュ
  private streaks: Timed<THREE.Group>[] = []; // 素手ウルトの放射状クラック斬撃
  private crescents: Timed<THREE.Mesh>[] = []; // ブリンク三日月斬撃(per-callジオメトリ)
  private impactRings: Timed<THREE.Mesh>[] = []; // ブリンク着地/落雷の小衝撃リング
  private darkPuffs: Timed<THREE.Mesh>[] = [];               // 黒帝オーラ煙(足元低頻度)
  private gokuraiColumns: Timed<THREE.Group>[] = [];         // 雷帝落雷柱
  private shurikenTrails: Timed<THREE.Group>[] = [];          // B ult モーションブレード残像
  private overdriveAuras: Timed<THREE.Mesh>[] = [];           // オーバードライブ 金オーラ
  // ── R33 特殊武器エフェクト ──
  private bowArrowFX: Timed<THREE.Group>[] = [];   // 月光弓 矢跡/命中
  private staffBoltFX: Timed<THREE.Group>[] = [];  // 天雷杖 雷球/AoE
  private beamLines: Timed<THREE.Line>[] = [];      // 蜃気楼ビーム
  private shurikenFX: Timed<THREE.Group>[] = [];   // 手裏剣 disc/衝撃
  // ── R34 特殊武器溜め/ウルトエフェクト ──
  private banjinBladesFX: Timed<THREE.Group>[] = [];    // 千刃嵐 銀十字ブレードストリーム
  private tenraiBoltFX: Timed<THREE.Group>[] = [];      // 天罰 落雷スケジューラ
  private shinkirouSweepFX: Timed<THREE.Group>[] = [];  // 千里眼閃 掃引ビーム+残像
  private shuraRampageFX: Timed<THREE.Group>[] = [];    // 阿修羅連撃 弾嵐オーラ
  private shuraKourinFX: Timed<THREE.Group>[] = [];     // 阿修羅降臨 3頭6腕
  // ── R35 エフェクト追加プール ──
  // ── R53-W2 追加プール ──
  private miasmaActive: Timed<THREE.Group>[] = [];  // 瘴気毒雲(アクティブ)
  private miasmaFree: THREE.Group[] = [];           // 同、再利用待ち(inactive)
  private trajectoryLine: THREE.Line | null = null;
  private readonly puffGeometry = new THREE.SphereGeometry(0.09, 8, 6);
  private readonly cloudGeometry = new THREE.SphereGeometry(1, 10, 8);
  private readonly blastGeometry = new THREE.SphereGeometry(1, 12, 10);
  private readonly sparkGeometry = new THREE.BoxGeometry(0.05, 0.05, 0.05);
  // 単位リング(外半径1)。scale で任意半径へ拡大する共有ジオメトリ
  private readonly ringGeometry = new THREE.RingGeometry(0.8, 1.0, 44);
  // 単位クラック(長手Z=1)。scale.z で伸長する共有ジオメトリ
  private readonly streakGeometry = new THREE.BoxGeometry(0.04, 0.02, 1);

  /** 撃ち合いの粒子、弾痕、薬莢 */
  readonly combat: CombatFx;
  private slots: PointLightSlots | null = null;
  private readonly tint = new THREE.Color();
  private readonly back = new THREE.Vector3();
  /** 帝王の演出。試合が持ち込む */
  emperorFx: EmperorFx | null = null;

  /**
   * 飛ぶ黒い斬撃波。戻り値は位置と寿命を呼び出し側が持つための目印で、描くのは帝王の演出。
   * userData.waveId を endWave に渡すと途中で消える。
   */
  darkSlashWave(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    tiltRad: number,
    halfWidth = 2.6,
    floorY: number | null = null,
    kind: EmperorKind = 'dark',
  ): THREE.Group {
    const group = new THREE.Group();
    group.position.copy(origin);
    this.scene.add(group);
    group.userData.waveId = this.emperorFx?.wave(kind, origin, dir, tiltRad, halfWidth, floorY);
    return group;
  }

  /** 転移の残り香 */
  darkSlashSmoke(pos: THREE.Vector3): void {
    this.emperorFx?.vanish(pos);
  }

  /** 黒い雷柱 */
  kokuraiteiKillColumn(pos: THREE.Vector3): void {
    this.emperorFx?.column(pos);
  }

  constructor(private readonly scene: THREE.Scene) {
    scene.add(flatSample);
    this.combat = new CombatFx(scene);
  }

  /** 火の光もプログラムの明かりの数に入るので、数を一定に保つ側へ届ける */
  get lightSlots(): PointLightSlots | null {
    return this.slots;
  }

  set lightSlots(slots: PointLightSlots | null) {
    this.slots = slots;
    this.combat.lightSlots = slots;
  }

  /** 描く直前に呼ぶ。この間に出た粒子をGPUへ送る */
  sync(camera: THREE.PerspectiveCamera, heightPx: number): void {
    this.combat.sync(camera, heightPx, this.scene.fog);
  }

  /** 弾の光の筋。own は自分の弾(手前から奥へ飛ぶので、細く控えめにする) */
  tracer(from: THREE.Vector3, to: THREE.Vector3, color: number, darkMatter = false, own = false, strength = 1): void {
    if (darkMatter) {
      this.combat.tracer(from, to, 0.012, 0, 0.02, 0.022, 3.4, 0.85, true);
      return;
    }
    const c = this.tint.setHex(color);
    if (own) this.combat.tracer(from, to, c.r, c.g, c.b, 0.019, 7, strength);
    else this.combat.tracer(from, to, c.r, c.g, c.b, 0.024, 4.5, 0.9 * strength);
  }

  /** 弾が物に当たった。incoming は弾の進む向き */
  impact(point: THREE.Vector3, normal: THREE.Vector3, surface: FxSurface = 'concrete', incoming: THREE.Vector3 | null = null, scale = 1): void {
    this.combat.impact(point, normal, surface, incoming ?? this.back.copy(normal).negate(), scale);
  }

  /** 弾や刃が体に当たった。dir は攻撃の進む向き */
  hitPuff(point: THREE.Vector3, dir: THREE.Vector3 | null = null, strength = 1, head = false): void {
    this.combat.bodyHit(point, dir ?? this.back.set(0, 0.3, 1).normalize(), strength, head);
  }

  /** 頭に当たった時の、短い白いきらめき */
  headshotFlare(point: THREE.Vector3): void {
    this.combat.ping(point);
  }

  /** 爆発。radius は見た目の大きさ(m)。ground は真下の床で、渡すと床を走る輪と焦げ跡が出る */
  explosion(point: THREE.Vector3, radius: number, ground: THREE.Vector3 | null = null, groundNormal?: THREE.Vector3): void {
    this.combat.explosion(point, radius, ground, groundNormal);
  }

  /** ロケット弾の爆発。radius は効く範囲なので、見た目の火球はそれより小さくする */
  rocketBlast(point: THREE.Vector3, radius: number, ground: THREE.Vector3 | null = null, groundNormal?: THREE.Vector3): void {
    this.combat.explosion(point, Math.min(6.4, 1.8 + radius * 0.3), ground, groundNormal);
  }

  /** 色つきの火花の束 */
  deathBurst(point: THREE.Vector3, color: number): void {
    this.combat.burst(point, this.tint.setHex(color), 14);
  }

  // 素手ウルト(残刃・大破斬)専用の衝撃波演出。center は足元(地面高さ)を渡す。
  // (1)地を走る拡大リング×2(主+追走)、(2)中心の一瞬の刃閃フラッシュ、(3)放射状に
  // 地を裂くクラック斬撃×10。全て加算・depthWrite:false・プール寿命管理で、既存fx同等の
  // 軽量予算(リング3+クラック10=1グループ)。共有ジオメトリを scale で拡大するだけ。
  shockwaveRing(center: THREE.Vector3, radius: number, color: number): void {
    const gy = center.y;
    // (1) 地面を走る拡大リング(主=太く速く/追走=薄く遅く)
    const ringSpecs = [
      { target: radius, life: 0.55, opacity: 0.92, y: 0.06 },
      { target: radius * 0.72, life: 0.78, opacity: 0.5, y: 0.05 },
    ];
    for (const rs of ringSpecs) {
      const ring = new THREE.Mesh(
        this.ringGeometry,
        this.pool.meshMaterial({
          color,
          transparent: true,
          opacity: rs.opacity,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          ...FLAT_BOTH_SIDES,
        }),
      );
      ring.position.set(center.x, gy + rs.y, center.z);
      ring.rotation.x = -Math.PI / 2;
      ring.scale.setScalar(radius * 0.18);
      ring.userData.targetScale = rs.target;
      ring.userData.baseOpacity = rs.opacity;
      this.scene.add(ring);
      this.rings.push({ obj: ring, life: rs.life, maxLife: rs.life });
    }
    // (2) 中心の刃閃(垂直の高速フラッシュリング)
    const flash = new THREE.Mesh(
      this.ringGeometry,
      this.pool.meshMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        ...FLAT_BOTH_SIDES,
      }),
    );
    flash.position.set(center.x, gy + 0.9, center.z);
    flash.scale.setScalar(0.2);
    flash.userData.targetScale = radius * 0.5;
    flash.userData.baseOpacity = 0.9;
    this.scene.add(flash);
    this.rings.push({ obj: flash, life: 0.2, maxLife: 0.2 });
    // (3) 放射状に地を裂くクラック斬撃
    const group = new THREE.Group();
    group.position.set(center.x, gy + 0.04, center.z);
    const n = 10;
    for (let i = 0; i < n; i += 1) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.25;
      const streak = new THREE.Mesh(
        this.streakGeometry,
        this.pool.meshMaterial({
          color,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      );
      streak.rotation.y = a; // 単位クラックの長手(-Z)を放射方向へ向ける
      streak.userData.len = radius * (0.7 + Math.random() * 0.3);
      streak.userData.dir = new THREE.Vector2(Math.sin(a), Math.cos(a));
      streak.scale.z = 0.01;
      group.add(streak);
    }
    this.scene.add(group);
    this.streaks.push({ obj: group, life: 0.5, maxLife: 0.5 });
  }

  // ブリンク斬撃: 三日月斬撃(加算弧×2、拡大+回転+フェード 0.15s)
  crescentSlash(pos: THREE.Vector3, dir: THREE.Vector3, color: number): void {
    const angle = Math.atan2(dir.x, dir.z);
    const specs = [
      { inner: 0.2, outer: 0.8, arc: Math.PI * 1.3, opacity: 0.92, target: 2.5, life: 0.15, tilt: Math.PI / 4 },
      { inner: 0.6, outer: 1.2, arc: Math.PI * 1.6, opacity: 0.45, target: 3.5, life: 0.18, tilt: -Math.PI / 6 },
    ];
    for (const s of specs) {
      const geo = this.pool.ring(s.inner, s.outer, 16, s.arc);
      const mat = this.pool.meshMaterial({
        color,
        transparent: true,
        opacity: s.opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        ...FLAT_BOTH_SIDES,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.rotation.set(-Math.PI / 2, 0, angle + s.tilt);
      mesh.scale.setScalar(0.3);
      mesh.userData.targetScale = s.target;
      mesh.userData.baseOpacity = s.opacity;
      this.scene.add(mesh);
      this.crescents.push({ obj: mesh, life: s.life, maxLife: s.life });
    }
  }

  // ブリンク残像: 並行ゴーストトレーサー3本(中央が濃く、両脇は薄い)
  blinkGhosts(from: THREE.Vector3, to: THREE.Vector3, color: number): void {
    const along = new THREE.Vector3().subVectors(to, from).normalize();
    const perp = new THREE.Vector3(-along.z, 0, along.x).normalize();
    const offsets = [-0.14, 0, 0.14];
    const opacities = [0.35, 0.65, 0.35];
    for (let i = 0; i < offsets.length; i += 1) {
      const f = from.clone().addScaledVector(perp, offsets[i]!);
      const t = to.clone().addScaledVector(perp, offsets[i]!);
      const geometry = this.pool.lineGeometry(2).setFromPoints([f, t]);
      const material = this.pool.lineMaterial({
        color,
        transparent: true,
        opacity: opacities[i]!,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const line = new THREE.Line(geometry, material);
      line.userData.baseOpacity = opacities[i]!;
      this.scene.add(line);
      const life = 0.1 + i * 0.02;
      this.tracers.push({ obj: line, life, maxLife: life });
    }
  }

  // ブリンク着地/落雷着弾の小衝撃リング(地面水平・拡大フェード)
  impactRing(pos: THREE.Vector3, color: number): void {
    const geo = this.pool.ring(0.5, 0.8, 24);
    const mat = this.pool.meshMaterial({
      color,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      ...FLAT_BOTH_SIDES,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    mesh.rotation.x = -Math.PI / 2;
    mesh.scale.setScalar(0.3);
    mesh.userData.targetScale = 1.4;
    mesh.userData.baseOpacity = 0.75;
    this.scene.add(mesh);
    this.impactRings.push({ obj: mesh, life: 0.22, maxLife: 0.22 });
  }

  // ダイブスラム追加火花: 放射状に飛ぶ加算シャード(既存explosionを補完)
  slamSparks(pos: THREE.Vector3, color: number): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    for (let i = 0; i < 16; i += 1) {
      const shard = new THREE.Mesh(
        this.sparkGeometry,
        this.pool.meshMaterial({
          color: i % 3 === 0 ? 0xffffff : color,
          transparent: true,
          opacity: 1,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      const a = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 10;
      shard.userData.vel = new THREE.Vector3(Math.cos(a) * spd, Math.random() * 8 + 2, Math.sin(a) * spd);
      group.add(shard);
    }
    this.scene.add(group);
    this.sparks.push({ obj: group, life: 0.65, maxLife: 0.65 });
  }

  /** 箱や柵が壊れて飛び散る。w/h/d は壊れた物の寸法(m) */
  debrisBurst(pos: THREE.Vector3, colorHex: number, w: number, h: number, d: number): void {
    const c = this.tint.setHex(colorHex);
    this.combat.debris(pos, c.r, c.g, c.b, w, h, d, pos.y - h / 2);
  }

  smokeCloud(point: THREE.Vector3, radius: number, durationS: number): void {
    this.combat.smokeScreen(point, radius, durationS);
  }

  firePatch(point: THREE.Vector3, radius: number, durationS: number): void {
    const group = new THREE.Group();
    group.position.copy(point);
    group.userData.radius = radius;
    group.userData.due = 0;
    const light = new THREE.PointLight(0xff8a3c, 9, radius * 4);
    light.position.y = 0.7;
    light.userData.peak = 9;
    group.add(light);
    this.scene.add(group);
    this.lightSlots?.add(light);
    this.flames.push({ obj: group, life: durationS, maxLife: durationS });
    this.combat.groundGlow(point, radius * 1.25, durationS);
  }

  buildBranchBolt(
    from: THREE.Vector3,
    to: THREE.Vector3,
    branches: number,
    isKokurai: boolean,
    life: number,
  ): void {
    const group = new THREE.Group();
    group.position.copy(from);
    const dir = to.clone().sub(from);
    const len = dir.length();
    const segs = 6 + Math.floor(Math.random() * 4);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const jitter = len * 0.18 * (t > 0 && t < 1 ? 1 : 0);
      pts.push(new THREE.Vector3(
        dir.x * t + (Math.random() - 0.5) * jitter,
        dir.y * t + (Math.random() - 0.5) * jitter,
        dir.z * t + (Math.random() - 0.5) * jitter,
      ));
    }

    const addLine = (points: THREE.Vector3[], color: number, opacity: number): void => {
      const geo = this.pool.lineGeometry(points.length).setFromPoints(points);
      const mat = this.pool.lineMaterial({
        color, transparent: true, opacity,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.userData.baseOpacity = opacity;
      group.add(line);
    };

    const coreColor = isKokurai ? 0x220033 : 0xffffff;
    const haloColor = isKokurai ? 0x8800ff : 0x88ddff;
    addLine(pts, coreColor, isKokurai ? 0.70 : 0.95);
    addLine(pts, haloColor, isKokurai ? 0.55 : 0.60);

    const branchCount = Math.min(branches, 2 + Math.floor(Math.random() * 3));
    for (let b = 0; b < branchCount; b++) {
      const startT = 0.2 + Math.random() * 0.5;
      const startPt = (pts[Math.floor(startT * segs)] ?? pts[0]!).clone();
      const endPt = startPt.clone().add(new THREE.Vector3(
        (Math.random() - 0.5) * len * 0.5,
        -len * (0.15 + Math.random() * 0.25),
        (Math.random() - 0.5) * len * 0.5,
      ));
      const bOpacity = 0.35 + Math.random() * 0.2;
      const bGeo = this.pool.lineGeometry(2).setFromPoints([startPt, endPt]);
      const bMat = this.pool.lineMaterial({
        color: haloColor, transparent: true, opacity: bOpacity,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const bLine = new THREE.Line(bGeo, bMat);
      bLine.userData.baseOpacity = bOpacity;
      group.add(bLine);
    }

    this.scene.add(group);
    this.pushGokuraiColumn({ obj: group, life, maxLife: life });
  }

  // ── R54-F8' E1: 雷禽(段2.5派生・雷帝)— 地を這う電撃3方向。M-EMP配線: 溜め段2リリース時
  // (雷帝kit限定)、dirYaw=照準yaw。ダメージ(RAIKIN_DMG×3方向、RAIKIN_RANGE_M)はmatch側。
  // ボルトはbuildBranchBolt=柱cap96参加。rm=中央1方向のみ(光過敏配慮)。
  raikinStrike(origin: THREE.Vector3, dirYaw: number, reduceMotion = false): void {
    this.impactRing(origin, 0x66ccff);
    const dirs = reduceMotion ? [0] : [-0.5, 0, 0.5]; // RAIKIN_SPREAD_RAD と同値(視覚は独立定義)
    for (const off of dirs) {
      const yaw = dirYaw + off;
      const dx = -Math.sin(yaw);
      const dz = -Math.cos(yaw);
      // 地表を2ホップで走る低空アーク(高さ0.3m→0.05m)
      const mid = new THREE.Vector3(origin.x + dx * 3, origin.y + 0.05, origin.z + dz * 3);
      const far = new THREE.Vector3(origin.x + dx * 6.5, origin.y + 0.05, origin.z + dz * 6.5);
      this.buildBranchBolt(new THREE.Vector3(origin.x, origin.y + 0.3, origin.z), mid, 2, false, 0.14);
      this.buildBranchBolt(new THREE.Vector3(mid.x, mid.y + 0.25, mid.z), far, 2, false, 0.12);
      this.impactRing(far, 0x44aaff);
    }
  }

  // ── R54-F8' E1: 影牙(段2.5派生・黒帝)— 0.4s遅れの追い斬撃の視覚(半径0.5×の暗ダイヤ)。
  // M-EMP配線: 溜め段2リリースの KAGEGA_DELAY_S 後、元斬撃と同軌道でダメージ×KAGEGA_MULを
  // 適用する瞬間にこれを呼ぶ。crescentsプール(Timed、per-callジオメトリ)で自己管理。
  kagegaSlash(pos: THREE.Vector3, yaw: number): void {
    const group = new THREE.Group();
    group.position.copy(pos);
    group.rotation.y = yaw;
    const makeDiamond = (len: number, thick: number, color: number, opacity: number, blending: THREE.Blending): THREE.Mesh => {
      const geo = new THREE.BufferGeometry();
      const h = len / 2;
      const t = thick / 2;
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
        -h, 0, 0, 0, t, 0, 0, -t, 0,
        h, 0, 0, 0, -t, 0, 0, t, 0,
      ]), 3));
      return new THREE.Mesh(geo, this.pool.meshMaterial({
        color, transparent: true, opacity, blending, depthWrite: false, ...FLAT_BOTH_SIDES,
      }));
    };
    const core = makeDiamond(2.1, 0.16, 0x0a0812, 0.85, THREE.NormalBlending);
    core.userData.baseOpacity = 0.85;
    group.add(core);
    const edge = makeDiamond(2.3, 0.24, 0x7800cc, 0.5, THREE.AdditiveBlending);
    edge.userData.baseOpacity = 0.5;
    edge.position.z = -0.01;
    group.add(edge);
    this.scene.add(group);
    // crescentsはTimed<Mesh>型のためGroupを直接は積めない — shuraKourinFX(Timed<Group>、
    // baseOpacityフェードtick共有)へ相乗り(寿命0.35s、per-callジオメトリはtick終了時のdispose経路)
    this.shuraKourinFX.push({ obj: group, life: 0.35, maxLife: 0.35 });
  }

  // ── R54-F8' E2: 阿修羅降臨の格上げ — 金剛後光(金の背光リング)+光条8本。
  // M-EMP配線: 阿修羅降臨の発動時、既存shuraKourin(3頭6腕)と同時に1回呼ぶ。
  // 発光は全て実効≤0.55。shuraKourinFXプール相乗り(baseOpacityフェード)。rm=後光のみ。
  asuraDescendAura(center: THREE.Vector3, reduceMotion = false): void {
    const group = new THREE.Group();
    const base = center.clone().add(new THREE.Vector3(-2, 0, -3)); // shuraKourinのBASEと同基準
    // 金剛後光: 大リング(縦向き、胴の背後)
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(3.2, 0.12, 8, 40),
      this.pool.meshMaterial({
        color: 0xffb830, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }),
    );
    halo.position.copy(base).add(new THREE.Vector3(0, 4.2, -0.6));
    halo.userData.baseOpacity = 0.5;
    group.add(halo);
    if (!reduceMotion) {
      // 光条8本(後光から放射する金のストリーク)
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2 + 0.2;
        const ray = new THREE.Mesh(this.streakGeometry, this.pool.meshMaterial({
          color: 0xffd060, transparent: true, opacity: 0.4,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        ray.position.copy(halo.position).add(new THREE.Vector3(Math.cos(a) * 2.2, Math.sin(a) * 2.2, 0));
        ray.rotation.z = a + Math.PI / 2;
        ray.scale.set(0.5, 2.4, 1);
        ray.userData.baseOpacity = 0.4;
        group.add(ray);
      }
    }
    this.scene.add(group);
    this.shuraKourinFX.push({ obj: group, life: 3.5, maxLife: 3.5 });
  }

  // B ult モーションブレード残像: 進行後方に半透明ブレード幻影を3枚重ねる
  shurikenMotionBlade(pos: THREE.Vector3, dir: THREE.Vector3, color: number): void {
    const group = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const offset = dir.clone().multiplyScalar(-(i + 1) * 0.35);
      const geo = this.pool.box(0.12, 1.6, 0.02);
      const op = 0.44 - i * 0.12;
      const mat = this.pool.meshMaterial({
        color, transparent: true, opacity: op,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const blade = new THREE.Mesh(geo, mat);
      blade.position.copy(pos).add(offset);
      blade.rotation.z = (i / 3) * Math.PI;
      blade.userData.baseOpacity = op;
      group.add(blade);
    }
    this.scene.add(group);
    this.shurikenTrails.push({ obj: group, life: 0.16, maxLife: 0.16 });
  }

  // オーバードライブ発動 金色オーラバースト
  overdriveActivateAura(pos: THREE.Vector3): void {
    const geo = this.pool.ring(0.82, 1.0, 44);
    const mat = this.pool.meshMaterial({
      color: 0xffd700, transparent: true, opacity: 0.82,
      blending: THREE.AdditiveBlending, depthWrite: false, ...FLAT_BOTH_SIDES,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(0.2);
    ring.userData.targetScale = 5.5;
    ring.userData.baseOpacity = 0.82;
    ring.position.copy(pos);
    this.scene.add(ring);
    this.overdriveAuras.push({ obj: ring, life: 0.4, maxLife: 0.4 });
    const flash = new THREE.Mesh(this.blastGeometry, this.pool.meshMaterial({
      color: 0xffc830, transparent: true, opacity: 0.52,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    flash.position.copy(pos);
    flash.scale.setScalar(0.3);
    flash.userData.targetScale = 2.8;
    this.scene.add(flash);
    this.blasts.push({ obj: flash, life: 0.25, maxLife: 0.25 });
  }

  // V33: 分岐雷の総数上限。最悪時(極雷+月花+トレイル+多段落雷の重なり)のDC/GC暴走を防ぐ。
  private pushGokuraiColumn(entry: { obj: THREE.Group; life: number; maxLife: number }): void {
    if (this.gokuraiColumns.length >= 96) {
      const oldest = this.gokuraiColumns.shift();
      if (oldest) this.disposeObject(oldest.obj);
    }
    this.gokuraiColumns.push(entry);
  }

  // 投擲軌道のプレビュー。毎フレーム差し替え、非表示はhideTrajectoryで行う
  showTrajectory(points: THREE.Vector3[]): void {
    this.hideTrajectory();
    if (points.length < 2) return;
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = this.pool.dashedMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      dashSize: 0.25,
      gapSize: 0.18,
    });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    this.scene.add(line);
    this.trajectoryLine = line;
  }

  hideTrajectory(): void {
    if (this.trajectoryLine) {
      this.disposeObject(this.trajectoryLine);
      this.trajectoryLine = null;
    }
  }

  // ── R33 特殊武器エフェクト メソッド ─────────────────────────────────────────

  /** 月光弓 命中時の白十字バースト */
  bowImpact(point: THREE.Vector3): void {
    const group = new THREE.Group();
    // リング
    const ringMat = this.pool.meshMaterial({
      color: 0xeef8ff, transparent: true, opacity: 0.75,
      blending: THREE.AdditiveBlending, depthWrite: false, ...FLAT_BOTH_SIDES,
    });
    const ring = new THREE.Mesh(this.ringGeometry, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.userData.baseOpacity = 0.75;
    group.add(ring);
    // 縦横スジ
    const hGeo = this.pool.lineGeometry(2).setFromPoints([
      new THREE.Vector3(-0.55, 0, 0), new THREE.Vector3(0.55, 0, 0),
    ]);
    const vGeo = this.pool.lineGeometry(2).setFromPoints([
      new THREE.Vector3(0, -0.55, 0), new THREE.Vector3(0, 0.55, 0),
    ]);
    const cross = { color: 0xffffff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending };
    group.add(new THREE.Line(hGeo, this.pool.lineMaterial(cross)));
    group.add(new THREE.Line(vGeo, this.pool.lineMaterial(cross)));
    group.position.copy(point);
    this.scene.add(group);
    this.bowArrowFX.push({ obj: group, life: 0.22, maxLife: 0.22 });
  }

  /** 風神扇の風。floorY は足元の高さ */
  fanWind(origin: THREE.Vector3, dir: THREE.Vector3, floorY: number): void {
    this.combat.gust(origin, dir, floorY, 7, 24 * (Math.PI / 180), 1);
  }

  /** 天雷杖 AoE 爆発エフェクト */
  staffAoe(point: THREE.Vector3, radius: number): void {
    const group = new THREE.Group();
    // リング
    const ringMat = this.pool.meshMaterial({
      color: 0xaabbff, transparent: true, opacity: 0.72,
      blending: THREE.AdditiveBlending, depthWrite: false, ...FLAT_BOTH_SIDES,
    });
    const ring = new THREE.Mesh(this.ringGeometry, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.scale.setScalar(radius * 0.15);
    ring.userData.targetScale = radius;
    ring.userData.baseOpacity = 0.72;
    group.add(ring);
    // 爆発球
    const blastMat = this.pool.meshMaterial({
      color: 0x6688ff, transparent: true, opacity: 0.16,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const blast = new THREE.Mesh(this.blastGeometry, blastMat);
    blast.scale.setScalar(radius * 0.5);
    blast.userData.baseOpacity = 0.16;
    group.add(blast);
    // 分岐雷 3 本
    for (let b = 0; b < 3; b += 1) {
      const angle = (b / 3) * Math.PI * 2 + Math.random() * 1.0;
      const endX = Math.cos(angle) * radius * 0.7;
      const endZ = Math.sin(angle) * radius * 0.7;
      const pts = [new THREE.Vector3(0, 0.2, 0), new THREE.Vector3(endX * 0.5, 0.8, endZ * 0.5), new THREE.Vector3(endX, 0, endZ)];
      const geo = this.pool.lineGeometry(pts.length).setFromPoints(pts);
      const mat = this.pool.lineMaterial({ color: 0xccddff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending });
      const line = new THREE.Line(geo, mat);
      line.userData.baseOpacity = 0.8;
      group.add(line);
    }
    group.position.copy(point);
    this.scene.add(group);
    this.staffBoltFX.push({ obj: group, life: 0.45, maxLife: 0.45 });
  }

  /** 天雷杖 スタン中スパーク */
  staffStunSpark(point: THREE.Vector3): void {
    const geo = this.pool.lineGeometry(2).setFromPoints([
      point.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.4, Math.random() * 0.4, (Math.random() - 0.5) * 0.4)),
      point.clone().add(new THREE.Vector3((Math.random() - 0.5) * 0.6, Math.random() * 0.8, (Math.random() - 0.5) * 0.6)),
    ]);
    const mat = this.pool.lineMaterial({ color: 0x88aaff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending });
    const line = new THREE.Line(geo, mat);
    line.userData.baseOpacity = 0.7;
    this.scene.add(line);
    this.tracers.push({ obj: line, life: 0.1, maxLife: 0.1 });
  }

  /** 蜃気楼 シアンビームライン */
  beamLine(from: THREE.Vector3, to: THREE.Vector3, darkMatter = false): void {
    const geo = this.pool.lineGeometry(2).setFromPoints([from, to]);
    const mat = this.pool.lineMaterial({
      color: darkMatter ? 0x09000d : 0x00ffee,
      transparent: true,
      opacity: darkMatter ? 0.9 : 0.85,
      blending: darkMatter ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const line = new THREE.Line(geo, mat);
    line.userData.baseOpacity = darkMatter ? 0.9 : 0.85;
    this.scene.add(line);
    this.beamLines.push({ obj: line, life: 0.08, maxLife: 0.08 });
  }

  /** 万刃 手裏剣ディスク飛行グループを作成し scene に追加して返す */
  shurikenDiscFly(origin: THREE.Vector3, dir: THREE.Vector3, darkMatter = false): THREE.Group {
    const group = new THREE.Group();
    // 4枚羽ディスク
    const pts: THREE.Vector3[] = [];
    for (let a = 0; a < 5; a += 1) {
      const rad = (a / 4) * Math.PI * 2;
      pts.push(new THREE.Vector3(Math.cos(rad) * 0.12, Math.sin(rad) * 0.12, 0));
    }
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({
      color: darkMatter ? 0x09000d : 0xddeeff,
      transparent: true,
      opacity: darkMatter ? 0.92 : 0.8,
      blending: darkMatter ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    const disc = new THREE.Line(geo, mat);
    disc.userData.baseOpacity = darkMatter ? 0.92 : 0.8;
    group.add(disc);
    // 十字スジ
    for (let a = 0; a < 4; a += 1) {
      const rad = (a / 4) * Math.PI * 2;
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(rad) * 0.15, Math.sin(rad) * 0.15, 0),
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: darkMatter ? 0x21002b : 0xffffff,
        transparent: true,
        opacity: darkMatter ? 0.55 : 0.6,
        blending: darkMatter ? THREE.NormalBlending : THREE.AdditiveBlending,
      });
      const spoke = new THREE.Line(lineGeo, lineMat);
      spoke.userData.baseOpacity = darkMatter ? 0.55 : 0.6;
      group.add(spoke);
    }
    group.position.copy(origin);
    if (dir.length() > 0.001) {
      group.lookAt(origin.clone().add(dir));
    }
    this.scene.add(group);
    // F3: match側が0.5s寿命を所有するため二重登録しない
    return group;
  }

  // ─── R34 特殊武器溜め攻撃エフェクト ───────────────────────────────────────

  /** 千刃嵐: 溜め放出 — 銀十字ブレード30枚が扇状ストリーム(0.8s)。EX-2: 残像尾2本+終幕shurikenBlade×6 */
  banjinStorm(origin: THREE.Vector3, dir: THREE.Vector3): void {
    const group = new THREE.Group();
    const COUNT = 30;
    const FAN = Math.PI * 0.65;
    const D = dir.clone().normalize();
    const right = new THREE.Vector3().crossVectors(D, new THREE.Vector3(0, 1, 0)).normalize();
    for (let i = 0; i < COUNT; i++) {
      const t = i / (COUNT - 1);
      const yaw = (-FAN / 2) + t * FAN;
      const dist = 1 + (i / COUNT) * 12 + Math.random() * 3;
      const bladeDir = D.clone().addScaledVector(right, Math.tan(yaw)).normalize();
      const pos = origin.clone().addScaledVector(bladeDir, dist);
      const hLen = 0.16 + Math.random() * 0.10;
      const hGeo = this.pool.lineGeometry(2).setFromPoints([
        pos.clone().addScaledVector(right, -hLen),
        pos.clone().addScaledVector(right, hLen),
      ]);
      const hLine = new THREE.Line(hGeo, this.pool.lineMaterial({
        color: 0xddeeff, transparent: true, opacity: 0.82,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      hLine.userData.baseOpacity = 0.82;
      group.add(hLine);
      const vGeo = this.pool.lineGeometry(2).setFromPoints([
        pos.clone().add(new THREE.Vector3(0, -hLen, 0)),
        pos.clone().add(new THREE.Vector3(0, hLen, 0)),
      ]);
      const vLine = new THREE.Line(vGeo, this.pool.lineMaterial({
        color: 0xffffff, transparent: true, opacity: 0.72,
        blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      vLine.userData.baseOpacity = 0.72;
      group.add(vLine);
      // EX-2: 残像尾2本(グループ内子、プール非消費)
      for (let trail = 1; trail <= 2; trail++) {
        const trailPos = pos.clone().addScaledVector(bladeDir, -trail * 0.28);
        const tOp = 0.35 - trail * 0.12;
        const tGeo = this.pool.lineGeometry(2).setFromPoints([
          trailPos.clone().addScaledVector(right, -hLen * 0.75),
          trailPos.clone().addScaledVector(right, hLen * 0.75),
        ]);
        const tLine = new THREE.Line(tGeo, this.pool.lineMaterial({
          color: 0x8899cc, transparent: true, opacity: tOp,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }));
        tLine.userData.baseOpacity = tOp;
        tLine.userData.isTrail = true;
        group.add(tLine);
      }
    }
    // EX-2: 終幕バースト用データ
    group.userData.origin = origin.clone();
    group.userData.dir = D.clone();
    group.userData.burstFired = false;
    this.scene.add(group);
    this.banjinBladesFX.push({ obj: group, life: 0.8, maxLife: 0.8 });
  }

  /** 満月の矢。impact は最初に壁へ当たる所 */
  gekkouFullMoon(from: THREE.Vector3, impact: THREE.Vector3): void {
    this.combat.moonArrow(from, impact);
    this.combat.burst(impact, MOON_SPARK, 14);
  }

  /** 大颶風。溜めた分だけ遠くまで押し流す */
  fujinTyphoon(origin: THREE.Vector3, dir: THREE.Vector3, floorY: number, reach: number): void {
    this.combat.gust(origin, dir, floorY, reach, 1, 2.6);
    this.combat.gust(origin, dir, floorY, reach * 0.6, 0.6, 1.2);
  }

  /** 大業火弾。爆発のあと、まわりの床から火が上がる */
  gouenBlast(center: THREE.Vector3, radius: number, ground: THREE.Vector3 | null = null): void {
    this.combat.explosion(center, Math.min(9, radius * 0.72), ground);
    this.combat.burst(center, EMBER, 26);
    if (!ground) return;
    for (let i = 0; i < 9; i += 1) {
      const a = (i / 9) * Math.PI * 2 + this.combat.rnd() * 0.5;
      const r = radius * (0.25 + 0.4 * this.combat.rnd());
      this.combat.flame(ground.x + Math.cos(a) * r, ground.y, ground.z + Math.sin(a) * r, 1 + this.combat.rnd() * 0.8);
    }
  }

  /** 天罰: 40m半径に20本の落雷を1.5sに分散(gokuraiColumns経由、reduceMotion=ゼロ) */
  tenraiTenbatsu(center: THREE.Vector3, radius: number, reduceMotion = false): void {
    if (reduceMotion) return;
    const COUNT = 20;
    const bolts: Array<{ t: number; pos: THREE.Vector3; fired: boolean }> = [];
    for (let i = 0; i < COUNT; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * Math.max(1, radius - 4);
      bolts.push({
        t: (i / COUNT) * 1.5,
        pos: new THREE.Vector3(
          center.x + Math.cos(angle) * r,
          center.y,
          center.z + Math.sin(angle) * r,
        ),
        fired: false,
      });
    }
    const group = new THREE.Group();
    group.userData.age = 0;
    group.userData.pendingBolts = bolts;
    this.scene.add(group);
    this.tenraiBoltFX.push({ obj: group, life: 1.8, maxLife: 1.8 });
  }

  /** 千里眼閃: シアン太ビームが90°掃引(0.7s) + 残像 */
  shinkirouSweep(origin: THREE.Vector3, yawFrom: number, yawTo: number): void {
    const REACH = 50;
    const group = new THREE.Group();
    group.userData.yawFrom = yawFrom;
    group.userData.yawTo = yawTo;
    group.userData.age = 0;
    group.userData.sweepS = 0.6;
    group.userData.origin = origin.clone();
    group.userData.reach = REACH;
    const bPts = [origin, origin.clone().add(new THREE.Vector3(Math.cos(yawFrom) * REACH, 0, Math.sin(yawFrom) * REACH))];
    const beam = new THREE.Line(
      this.pool.lineGeometry(bPts.length).setFromPoints(bPts),
      this.pool.lineMaterial({ color: 0x00ffee, transparent: true, opacity: 0.88, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    beam.userData.baseOpacity = 0.88;
    beam.name = 'sweepBeam';
    group.add(beam);
    for (let i = 1; i <= 3; i++) {
      const prevYaw = yawFrom - (yawTo - yawFrom) * i * 0.06;
      const aPts = [
        origin,
        origin.clone().add(new THREE.Vector3(Math.cos(prevYaw) * REACH, 0, Math.sin(prevYaw) * REACH)),
      ];
      const aft = new THREE.Line(
        this.pool.lineGeometry(aPts.length).setFromPoints(aPts),
        this.pool.lineMaterial({
          color: 0x00ccdd, transparent: true, opacity: 0.42 - i * 0.10,
          blending: THREE.AdditiveBlending, depthWrite: false,
        }),
      );
      aft.userData.baseOpacity = 0.42 - i * 0.10;
      aft.name = `aftBeam${i}`;
      group.add(aft);
    }
    this.scene.add(group);
    this.shinkirouSweepFX.push({ obj: group, life: 0.7, maxLife: 0.7 });
  }

  /** 阿修羅連撃: オレンジ弾嵐オーラ + 薬莢落下(1.2s) */
  shuraRampage(origin: THREE.Vector3): void {
    const group = new THREE.Group();
    for (let i = 0; i < 24; i++) {
      const yaw = (i / 24) * Math.PI * 2;
      const pitch = (Math.random() - 0.3) * 0.4;
      const len = 3 + Math.random() * 5;
      const d = new THREE.Vector3(Math.cos(yaw) * Math.cos(pitch), Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch));
      const start = origin.clone().add(new THREE.Vector3(Math.cos(yaw) * 0.3, 0.5, Math.sin(yaw) * 0.3));
      const end = start.clone().addScaledVector(d, len);
      const bl = new THREE.Line(
        this.pool.lineGeometry(2).setFromPoints([start, end]),
        this.pool.lineMaterial({ color: 0xff8800, transparent: true, opacity: 0.76, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      bl.userData.baseOpacity = 0.76;
      group.add(bl);
    }
    for (let c = 0; c < 12; c++) {
      const casing = new THREE.Mesh(this.sparkGeometry, this.pool.meshMaterial({
        color: 0xffbb44, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      casing.position.copy(origin).add(new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.8, (Math.random() - 0.5) * 0.5));
      casing.userData.baseOpacity = 0.85;
      casing.userData.vel = new THREE.Vector3(
        (Math.random() - 0.5) * 3, 2 + Math.random() * 2, (Math.random() - 0.5) * 3,
      );
      group.add(casing);
    }
    this.scene.add(group);
    this.shuraRampageFX.push({ obj: group, life: 1.2, maxLife: 1.2 });
  }

  // ─── R34 Mウルトエフェクト ────────────────────────────────────────────────

  // ─── R35 新規エフェクト API ────────────────────────────────────────────────

  /** EX-1: 月光弓月相チャージ — 三日月(c=0)→満月(c=1)リング+満月バースト */
  gekkouMoonPhaseCharge(origin: THREE.Vector3, charge01: number, reduceMotion = false): void {
    const c = Math.max(0, Math.min(1, charge01));
    const innerR = 0.3 + c * 0.55;
    const arcAngle = Math.PI * (0.5 + c * 1.5);
    const cresGeo = new THREE.RingGeometry(innerR, innerR + 0.12, 24, 1, 0, arcAngle);
    const cresMat = this.pool.meshMaterial({
      color: c > 0.8 ? 0xffffff : 0xddeeff,
      transparent: true, opacity: 0.65 + c * 0.25,
      blending: THREE.AdditiveBlending, depthWrite: false, ...FLAT_BOTH_SIDES,
    });
    const mesh = new THREE.Mesh(cresGeo, cresMat);
    mesh.position.copy(origin);
    mesh.rotation.x = -Math.PI / 2;
    mesh.userData.baseOpacity = 0.65 + c * 0.25;
    mesh.userData.targetScale = 1.0;
    this.scene.add(mesh);
    this.crescents.push({ obj: mesh, life: 0.28, maxLife: 0.28 });
    if (c >= 0.9 && !reduceMotion) {
      this.bowImpact(origin);
      const burstGeo = this.pool.ring(0.82, 1.0, 36);
      const burstMat = this.pool.meshMaterial({
        color: 0xffffff, transparent: true, opacity: 0.72,
        blending: THREE.AdditiveBlending, depthWrite: false, ...FLAT_BOTH_SIDES,
      });
      const burstRing = new THREE.Mesh(burstGeo, burstMat);
      burstRing.rotation.x = -Math.PI / 2;
      burstRing.position.copy(origin);
      burstRing.scale.setScalar(0.5);
      burstRing.userData.targetScale = 4.5;
      burstRing.userData.baseOpacity = 0.72;
      this.scene.add(burstRing);
      this.rings.push({ obj: burstRing, life: 0.35, maxLife: 0.35 });
    }
  }

  /** 滑り込みで舞う土ぼこり */
  slideSparks(pos: THREE.Vector3, dir: THREE.Vector3, reduceMotion = false, surface: FxSurface = 'concrete'): void {
    if (reduceMotion) return;
    this.combat.scuff(pos, this.back.copy(dir).negate().setY(0.25).normalize(), 1, surface);
  }

  /** 着地の土ぼこり。strength01 は落ちた強さ */
  landingShockwave(pos: THREE.Vector3, strength01: number, reduceMotion = false, surface: FxSurface = 'concrete'): void {
    this.combat.landing(pos, Math.max(0, Math.min(1, strength01)) * (reduceMotion ? 0.5 : 1), surface);
  }

  /** 壁を蹴って走る靴の土ぼこり */
  wallRunSparks(pos: THREE.Vector3, wallNormal: THREE.Vector3, reduceMotion = false): void {
    if (reduceMotion) return;
    this.combat.scuff(pos, this.back.copy(wallNormal).setY(0.3).normalize(), 0.6, 'concrete');
  }

  /** 万刃 命中スパーク */
  shurikenImpact(point: THREE.Vector3): void {
    for (let i = 0; i < 5; i += 1) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      const end = point.clone().addScaledVector(dir, 0.25 + Math.random() * 0.25);
      const geo = this.pool.lineGeometry(2).setFromPoints([point, end]);
      const mat = this.pool.lineMaterial({ color: 0xddddff, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending });
      const spark = new THREE.Line(geo, mat);
      spark.userData.baseOpacity = 0.7;
      this.scene.add(spark);
      this.tracers.push({ obj: spark, life: 0.08, maxLife: 0.08 });
    }
  }

  // ── R53-W2: ゾンビ特殊バリアント + パワーアップ + 鍛神台 演出 ──────────────

  /**
   * 瘴気ゾンビ撃破時に残る毒雲。緑の半透明スフィア3〜5層相当(固定4層、reduceMotion=1層)
   * が緩やかに膨張しながらグループごと自転し、少量の浮遊粒子(sparkGeometry流用)が
   * ゆっくり立ち上る。寿命 MIASMA_DURATION_S(6s)。同時 MIASMA_MAX(4)個キャップで、
   * 超過時は最古を強制リサイクル(hitPuff/deathBurstと同じプール流儀)。
   * 全レイヤーの opacity は≤0.30(bloom閾値0.9に対し十分安全)。
   * reduceMotion=true: 単層+粒子なし+自転なし(既存rm流儀)。
   */
  miasmaCloud(x: number, y: number, z: number, reduceMotion = false): void {
    const group = this.acquireMiasma();
    group.position.set(x, y, z);
    group.rotation.y = 0;
    group.userData.rotSpeed = reduceMotion
      ? 0
      : (0.16 + Math.random() * 0.14) * (Math.random() < 0.5 ? 1 : -1);

    const activeLayers = reduceMotion ? 1 : MIASMA_LAYER_MAX;
    let layerIdx = 0;
    for (const child of group.children) {
      if (child.userData.isMiasmaLayer !== true) continue;
      const layer = child as THREE.Mesh;
      const visible = layerIdx < activeLayers;
      layer.visible = visible;
      if (visible) {
        const angle = Math.random() * Math.PI * 2;
        const r = 0.5 + Math.random() * (MIASMA_RADIUS_M * 0.45);
        layer.position.set(Math.cos(angle) * r, Math.random() * 1.1, Math.sin(angle) * r);
        const start = 0.5 + Math.random() * 0.3;
        layer.scale.setScalar(start);
        layer.userData.startScale = start;
        layer.userData.targetScale = 1.6 + Math.random() * (MIASMA_RADIUS_M * 0.35);
        layer.userData.baseOpacity = 0.16 + Math.random() * 0.12; // ≤0.30
        const mat = layer.material as THREE.MeshBasicMaterial;
        mat.opacity = 0;
        mat.color.setHex(layerIdx % 2 === 0 ? 0x3fae5a : 0x2f8f48);
      }
      layerIdx += 1;
    }

    let particleIdx = 0;
    for (const child of group.children) {
      if (child.userData.isMiasmaParticle !== true) continue;
      const particle = child as THREE.Mesh;
      const visible = !reduceMotion && particleIdx < MIASMA_PARTICLE_MAX;
      particle.visible = visible;
      if (visible) {
        const angle = Math.random() * Math.PI * 2;
        const r = Math.random() * MIASMA_RADIUS_M * 0.6;
        particle.position.set(Math.cos(angle) * r, Math.random() * 0.4, Math.sin(angle) * r);
        particle.scale.setScalar(2 + Math.random() * 2.5);
        particle.userData.baseOpacity = 0.18 + Math.random() * 0.1; // ≤0.30
        (particle.material as THREE.MeshBasicMaterial).opacity = 0;
        (particle.userData.vel as THREE.Vector3).set(
          (Math.random() - 0.5) * 0.18,
          0.14 + Math.random() * 0.16,
          (Math.random() - 0.5) * 0.18,
        );
      }
      particleIdx += 1;
    }

    this.miasmaActive.push({ obj: group, life: MIASMA_DURATION_S, maxLife: MIASMA_DURATION_S });
  }

  // miasmaCloud用Group取得。free優先→上限未満ならnew(4層+5粒子を一度だけ構築)→
  // 上限到達時は最古のactiveを強制リサイクル(acquirePuff/acquireDeathFlashと同じ流儀)。
  private acquireMiasma(): THREE.Group {
    const free = this.miasmaFree.pop();
    if (free) {
      this.scene.add(free);
      return free;
    }
    if (this.miasmaActive.length >= MIASMA_MAX) {
      const oldest = this.miasmaActive.shift();
      if (oldest) return oldest.obj; // 既にscene上。呼び出し元(miasmaCloud)が全パラメタを上書きする
    }
    const group = new THREE.Group();
    group.userData.isMiasma = true;
    for (let i = 0; i < MIASMA_LAYER_MAX; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x3fae5a,
        transparent: true,
        opacity: 0,
        blending: THREE.NormalBlending,
        depthWrite: false,
      });
      const layer = new THREE.Mesh(this.cloudGeometry, mat);
      layer.userData.isMiasmaLayer = true;
      group.add(layer);
    }
    for (let i = 0; i < MIASMA_PARTICLE_MAX; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x8fe6a0,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const particle = new THREE.Mesh(this.sparkGeometry, mat);
      particle.userData.isMiasmaParticle = true;
      particle.userData.vel = new THREE.Vector3();
      group.add(particle);
    }
    this.scene.add(group);
    return group;
  }

  // miasma専用tick: 寿命切れでdisposeせず、scene離脱の上miasmaFreeへ回収して再利用する
  // (hitPuff/deathBurstと同じプール流儀)。膨張(scale)・フェードイン/アウト・グループ自転を処理。
  private tickMiasma(dt: number): void {
    const kept: Timed<THREE.Group>[] = [];
    for (const item of this.miasmaActive) {
      item.life -= dt;
      const group = item.obj;
      if (item.life <= 0) {
        this.scene.remove(group);
        this.miasmaFree.push(group);
        continue;
      }
      const ratio = item.life / item.maxLife;
      const age = item.maxLife - item.life;
      const fadeIn = Math.min(1, age / 1.2);
      const fadeOut = Math.min(1, ratio / 0.35);
      const envelope = fadeIn * fadeOut;
      group.rotation.y += (group.userData.rotSpeed as number) * dt;
      for (const child of group.children) {
        if (!child.visible) continue;
        const mesh = child as THREE.Mesh;
        const base = mesh.userData.baseOpacity as number;
        (mesh.material as THREE.MeshBasicMaterial).opacity = base * envelope;
        if (mesh.userData.isMiasmaLayer === true) {
          const start = mesh.userData.startScale as number;
          const target = mesh.userData.targetScale as number;
          mesh.scale.setScalar(start + (target - start) * Math.min(1, age / MIASMA_DURATION_S));
        } else if (mesh.userData.isMiasmaParticle === true) {
          mesh.position.addScaledVector(mesh.userData.vel as THREE.Vector3, dt);
        }
      }
      kept.push(item);
    }
    this.miasmaActive = kept;
  }

  /**
   * 落とし物。形と、足元から立つ光。呼び出し側が scene へ置き、毎コマ回す。
   * userData.bobAmplitude は上下の揺れ幅で、動きを減らす設定では 0。
   */
  powerUpBeacon(kind: PowerUpKind, reduceMotion = false): THREE.Group {
    const group = new THREE.Group();
    group.name = 'powerUpBeacon';
    const color = POWERUP_BEACON_COLORS[kind];
    const body = propMesh(kind, color);
    body.position.y = 0.55;
    body.scale.setScalar(1.3);
    const light = lightShaft(0.16, 4.2, color, 0.5, 1.1);
    light.position.y = -0.36;
    group.add(body, light);
    group.userData.kind = kind;
    group.userData.spinSpeed = 1.5;
    group.userData.bobAmplitude = reduceMotion ? 0 : 0.07;
    return group;
  }

  /** 形は共有なので、光の材質だけを捨てる */
  disposePowerUpBeacon(group: THREE.Group): void {
    group.removeFromParent();
    removeGlow(group.children[1] as THREE.Mesh);
  }

  /**
   * 鍛神台(Pack-a-Punch)の改造実行演出。橙火花バースト(既存 slamSparks 流用)+
   * 立ち上る発光オーブ×4(既存 blasts プールを velY 付きで再利用。寿命を段階的に
   * ずらして約2.5s持続する「光条」に見せる)。新規プール・新規ジオメトリは使わない。
   */
  papMachineGlow(x: number, y: number, z: number): void {
    this.slamSparks(new THREE.Vector3(x, y, z), 0xff9a2e);

    const RISE_LIFE = [1.0, 1.4, 1.8, 2.3] as const;
    for (let i = 0; i < RISE_LIFE.length; i += 1) {
      const mat = this.pool.meshMaterial({
        color: i % 2 === 0 ? 0xffe6a0 : 0xff9a2e,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const orb = new THREE.Mesh(this.blastGeometry, mat);
      const jitter = 0.18;
      orb.position.set(x + (Math.random() - 0.5) * jitter, y, z + (Math.random() - 0.5) * jitter);
      orb.scale.setScalar(0.05);
      orb.userData.targetScale = 0.22 + Math.random() * 0.1;
      orb.userData.velY = 1.6 + Math.random() * 0.8;
      orb.userData.baseOpacity = 0.5;
      const life = RISE_LIFE[i]!;
      this.scene.add(orb);
      this.blasts.push({ obj: orb, life, maxLife: life });
    }
  }

  /**
   * 爆裂種ゾンビの自爆演出。小型爆発(既存 explosion、半径3m相当 = zombie-economy の
   * BLAST_RADIUS_M と揃える)+ 緑がかった破片(既存 debrisBurst 流用)。
   * 新規プール・新規ジオメトリは使わない。
   */
  variantBlastFx(x: number, y: number, z: number): void {
    const pos = new THREE.Vector3(x, y, z);
    this.explosion(pos, 3);
    this.debrisBurst(pos, 0x5a8f4a, 0.4, 0.4, 0.4);
  }

  update(dt: number): void {
    this.combat.update(dt);
    this.tracers = this.tick(this.tracers, dt, (line, ratio) => {
      (line.material as THREE.LineBasicMaterial).opacity =
        ((line.userData.baseOpacity as number) ?? 0.85) * ratio;
    });
    this.tickMiasma(dt);
    this.blasts = this.tick(this.blasts, dt, (blast, ratio) => {
      const target = (blast.userData.targetScale as number) ?? 1;
      const grown = target * (1 - ratio * ratio);
      blast.scale.setScalar(Math.max(blast.scale.x, grown));
      const velY = blast.userData.velY as number | undefined;
      if (velY !== undefined) {
        // 上昇煙: 位置を上昇させ、フェードイン→フェードアウトで煙の自然な立ち上りを表現
        blast.position.y += velY * dt;
        const baseOp = (blast.userData.baseOpacity as number) ?? 0.5;
        const age = 1 - ratio;
        const fadeIn = Math.min(1, age * 8); // 寿命の12.5%でフルオパシティ
        (blast.material as THREE.MeshBasicMaterial).opacity = baseOp * fadeIn * ratio;
      } else {
        (blast.material as THREE.MeshBasicMaterial).opacity = 0.95 * ratio;
      }
    });
    this.sparks = this.tick(this.sparks, dt, (group, ratio) => {
      for (const child of group.children) {
        const mesh = child as THREE.Mesh;
        const vel = mesh.userData.vel as THREE.Vector3;
        vel.y -= 14 * dt;
        mesh.position.addScaledVector(vel, dt);
        (mesh.material as THREE.MeshBasicMaterial).opacity = ratio;
      }
    });
    this.flares = this.tick(this.flares, dt, (flare, ratio) => {
      flare.scale.setScalar(1 + (1 - ratio) * 1.5);
      (flare.material as THREE.MeshBasicMaterial).opacity = 0.95 * ratio;
    });
    this.rings = this.tick(this.rings, dt, (ring, ratio) => {
      // 誕生時(ratio=1)は小さく、寿命末(ratio→0)へ向けて target まで一気に拡大して据わる
      const target = (ring.userData.targetScale as number) ?? 1;
      const grown = target * (1 - ratio * ratio);
      ring.scale.setScalar(Math.max(ring.scale.x, grown));
      (ring.material as THREE.MeshBasicMaterial).opacity =
        ((ring.userData.baseOpacity as number) ?? 0.9) * ratio;
    });
    this.crescents = this.tick(this.crescents, dt, (mesh, ratio) => {
      // 拡大(三乗イーズ)+回転+フェードで「振り抜き」を出す
      const target = (mesh.userData.targetScale as number) ?? 2.5;
      mesh.scale.setScalar(0.3 + (target - 0.3) * (1 - ratio * ratio * ratio));
      mesh.rotation.z += dt * 2.5;
      (mesh.material as THREE.MeshBasicMaterial).opacity =
        ((mesh.userData.baseOpacity as number) ?? 0.92) * ratio;
    });
    this.impactRings = this.tick(this.impactRings, dt, (mesh, ratio) => {
      const target = (mesh.userData.targetScale as number) ?? 1.4;
      mesh.scale.setScalar(Math.max(mesh.scale.x, target * (1 - ratio * ratio)));
      (mesh.material as THREE.MeshBasicMaterial).opacity =
        ((mesh.userData.baseOpacity as number) ?? 0.75) * ratio;
    });
    this.darkPuffs = this.tick(this.darkPuffs, dt, (puff, ratio) => {
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.62 * ratio;
      puff.scale.multiplyScalar(1 + dt * 0.55); // ゆっくり膨らむ
      // KE-3/KE-4: vel指定時は位置更新(収縮・飛翔パーティクル対応)
      const vel = puff.userData.vel as THREE.Vector3 | undefined;
      if (vel) puff.position.addScaledVector(vel, dt);
    });
    this.streaks = this.tick(this.streaks, dt, (group, ratio) => {
      const grow = 1 - ratio * ratio; // 中心から外へ走る
      for (const child of group.children) {
        const mesh = child as THREE.Mesh;
        if (mesh.userData.fissure === true) {
          // fissure: 既存スケール/位置を維持しオパシティだけ明滅させる
          const t = performance.now() / 1000;
          const flicker = 0.5 + Math.sin(t * 22 + mesh.position.x) * 0.5;
          (mesh.material as THREE.MeshBasicMaterial).opacity =
            ((mesh.userData.baseOpacity as number) ?? 0.82) * ratio * Math.max(0.15, flicker);
          continue;
        }
        const len = (mesh.userData.len as number) * grow;
        const dir = mesh.userData.dir as THREE.Vector2;
        mesh.scale.z = Math.max(0.01, len);
        mesh.position.set(dir.x * len * 0.5, 0, dir.y * len * 0.5);
        (mesh.material as THREE.MeshBasicMaterial).opacity = 0.95 * ratio;
      }
    });
    this.gokuraiColumns = this.tick(this.gokuraiColumns, dt, (group, ratio) => {
      const t = performance.now() / 1000;
      const flicker = 0.75 + Math.sin(t * 28 + group.position.x + group.position.z) * 0.25;
      for (const child of group.children) {
        const mesh = child as THREE.Mesh;
        (mesh.material as THREE.MeshBasicMaterial).opacity =
          ((mesh.userData.baseOpacity as number) ?? 0.7) * ratio * flicker;
      }
    });
    this.flames = this.tick(this.flames, dt, (group, ratio) => {
      const light = group.children[0] as THREE.PointLight;
      const time = group.userData.age = ((group.userData.age as number | undefined) ?? 0) + dt;
      light.intensity = (light.userData.peak as number) * (0.8 + 0.2 * Math.sin(time * 17) * Math.sin(time * 7.3)) * Math.min(1, ratio * 5);
      // 消える間際は炎を減らしていく
      group.userData.due = (group.userData.due as number) - dt * Math.min(1, ratio * 6);
      while ((group.userData.due as number) <= 0) {
        group.userData.due = (group.userData.due as number) + 0.022;
        const a = this.combat.rnd() * Math.PI * 2;
        const r = Math.sqrt(this.combat.rnd()) * (group.userData.radius as number) * 0.85;
        this.combat.flame(group.position.x + Math.cos(a) * r, group.position.y + 0.12, group.position.z + Math.sin(a) * r, 0.5);
      }
    });
    this.shurikenTrails = this.tick(this.shurikenTrails, dt, (group, ratio) => {
      for (const child of group.children) {
        const mesh = child as THREE.Mesh;
        (mesh.material as THREE.MeshBasicMaterial).opacity =
          ((mesh.userData.baseOpacity as number) ?? 0.44) * ratio;
      }
    });
    this.overdriveAuras = this.tick(this.overdriveAuras, dt, (ring, ratio) => {
      const target = (ring.userData.targetScale as number) ?? 5.5;
      ring.scale.setScalar(Math.max(ring.scale.x, target * (1 - ratio * ratio)));
      (ring.material as THREE.MeshBasicMaterial).opacity =
        ((ring.userData.baseOpacity as number) ?? 0.82) * ratio;
    });
    // ── R33 特殊武器エフェクト tick ──
    this.bowArrowFX = this.tick(this.bowArrowFX, dt, (group, ratio) => {
      for (const child of group.children) {
        const m = child as THREE.Mesh | THREE.Line;
        if ((m as THREE.Mesh).isMesh) {
          (m.material as THREE.MeshBasicMaterial).opacity = 0.85 * ratio * ratio;
          (m as THREE.Mesh).scale.multiplyScalar(1 + dt * 3);
        } else {
          (m.material as THREE.LineBasicMaterial).opacity = 0.9 * ratio;
        }
      }
    });
    this.staffBoltFX = this.tick(this.staffBoltFX, dt, (group, ratio) => {
      const t = performance.now() / 1000;
      for (const child of group.children) {
        const mesh = child as THREE.Mesh | THREE.Line;
        const base = (mesh.userData.baseOpacity as number) ?? 0.85;
        if ((mesh as THREE.Mesh).isMesh) {
          (mesh.material as THREE.MeshBasicMaterial).opacity = base * ratio * (0.8 + 0.2 * Math.sin(t * 18));
          (mesh as THREE.Mesh).scale.multiplyScalar(1 + dt * 2.5);
        } else {
          (mesh.material as THREE.LineBasicMaterial).opacity = base * ratio;
        }
      }
    });
    this.beamLines = this.tick(this.beamLines, dt, (line, ratio) => {
      (line.material as THREE.LineBasicMaterial).opacity = (line.userData.baseOpacity as number ?? 0.9) * ratio;
    });
    this.shurikenFX = this.tick(this.shurikenFX, dt, (group, ratio) => {
      group.rotation.z += dt * 22;
      for (const child of group.children) {
        const m = child as THREE.Mesh | THREE.Line;
        const base = (m.userData.baseOpacity as number) ?? 0.8;
        if ((m as THREE.Mesh).isMesh) {
          (m.material as THREE.MeshBasicMaterial).opacity = base * ratio;
        } else {
          (m.material as THREE.LineBasicMaterial).opacity = base * ratio;
        }
      }
    });
    // ── R34 特殊武器溜め/ウルト tick ──
    this.banjinBladesFX = this.tick(this.banjinBladesFX, dt, (group, ratio) => {
      for (const child of group.children) {
        const base = (child.userData.baseOpacity as number) ?? 0.72;
        // EX-2: 残像尾は通常の半分の不透明度で早めにフェード
        const trailMul = child.userData.isTrail === true ? 0.5 : 1.0;
        ((child as THREE.Line).material as THREE.LineBasicMaterial).opacity = base * ratio * trailMul;
      }
      // EX-2: 終幕(ratio≈life<0.18s/0.8s=0.225)にshurikenMotionBlade×6を一度だけスポーン
      if (!(group.userData.burstFired as boolean) && ratio < 0.225) {
        group.userData.burstFired = true;
        const o = group.userData.origin as THREE.Vector3 | undefined;
        const d = group.userData.dir as THREE.Vector3 | undefined;
        if (o && d) {
          for (let sb = 0; sb < 6; sb++) {
            const a = (sb / 6) * Math.PI * 2;
            const sDir = d.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), a);
            this.shurikenMotionBlade(
              o.clone().add(new THREE.Vector3(Math.cos(a) * 2.0, 0.5, Math.sin(a) * 2.0)),
              sDir,
              0xddeeff,
            );
          }
        }
      }
    });
    this.tenraiBoltFX = this.tick(this.tenraiBoltFX, dt, (group, _ratio) => {
      const age = ((group.userData.age as number) ?? 0) + dt;
      group.userData.age = age;
      const pending = group.userData.pendingBolts as Array<{ t: number; pos: THREE.Vector3; fired?: boolean }> | undefined;
      if (pending) {
        for (const bolt of pending) {
          if (!bolt.fired && age >= bolt.t) {
            bolt.fired = true;
            const top = bolt.pos.clone().add(new THREE.Vector3(
              (Math.random() - 0.5) * 4, 28 + Math.random() * 4, (Math.random() - 0.5) * 4,
            ));
            this.buildBranchBolt(top, bolt.pos, 3, false, 0.4);
            this.impactRing(bolt.pos, 0x44aaff);
          }
        }
      }
      // KE-5: 反転フラッシュスケジューラ
      if (group.userData.isFlashScheduler === true) {
        const timers = group.userData.stageTimers as number[];
        const fired = group.userData.stagesFired as boolean[];
        const maxR = (group.userData.maxR as number) ?? 32;
        for (let si = 0; si < timers.length; si++) {
          if (!fired[si] && age >= timers[si]!) {
            fired[si] = true;
            const flash = new THREE.Mesh(this.blastGeometry, this.pool.meshMaterial({
              color: 0xffffff, transparent: true, opacity: 0.72,
              blending: THREE.AdditiveBlending, depthWrite: false,
            }));
            flash.position.copy(group.position);
            flash.scale.setScalar(maxR * 0.5);
            flash.userData.targetScale = maxR * 1.2;
            this.scene.add(flash);
            this.blasts.push({ obj: flash, life: 0.15, maxLife: 0.15 });
          }
        }
      }
    });
    this.shinkirouSweepFX = this.tick(this.shinkirouSweepFX, dt, (group, ratio) => {
      const age = ((group.userData.age as number) ?? 0) + dt;
      group.userData.age = age;
      const originPt = group.userData.origin as THREE.Vector3 | undefined;
      const yawFrom = group.userData.yawFrom as number ?? 0;
      const yawTo = group.userData.yawTo as number ?? 0;
      const sweepS = group.userData.sweepS as number ?? 0.6;
      const reach = group.userData.reach as number ?? 50;
      const t = Math.min(1, age / sweepS);
      const curYaw = yawFrom + (yawTo - yawFrom) * t;
      const beamObj = group.getObjectByName('sweepBeam') as THREE.Line | undefined;
      if (beamObj && originPt) {
        const bPts = [originPt, originPt.clone().add(new THREE.Vector3(Math.cos(curYaw) * reach, 0, Math.sin(curYaw) * reach))];
        beamObj.geometry.setFromPoints(bPts);
        (beamObj.material as THREE.LineBasicMaterial).opacity = 0.88 * ratio;
      }
      for (let i = 1; i <= 3; i++) {
        const aftObj = group.getObjectByName(`aftBeam${i}`) as THREE.Line | undefined;
        if (aftObj && originPt) {
          const aftBase = (aftObj.userData.baseOpacity as number) ?? 0.22;
          (aftObj.material as THREE.LineBasicMaterial).opacity = aftBase * ratio;
          const aftYaw = curYaw - (yawTo - yawFrom) * i * 0.1;
          const aPts = [originPt, originPt.clone().add(new THREE.Vector3(Math.cos(aftYaw) * reach, 0, Math.sin(aftYaw) * reach))];
          aftObj.geometry.setFromPoints(aPts);
        }
      }
    });
    this.shuraRampageFX = this.tick(this.shuraRampageFX, dt, (group, ratio) => {
      for (const child of group.children) {
        const base = (child.userData.baseOpacity as number) ?? 0.7;
        if ((child as THREE.Mesh).isMesh) {
          const vel = child.userData.vel as THREE.Vector3 | undefined;
          if (vel) {
            vel.y -= 14 * dt;
            (child as THREE.Mesh).position.addScaledVector(vel, dt);
          }
          ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = base * ratio;
        } else {
          ((child as THREE.Line).material as THREE.LineBasicMaterial).opacity = base * ratio;
        }
      }
    });
    this.shuraKourinFX = this.tick(this.shuraKourinFX, dt, (group, ratio) => {
      for (const child of group.children) {
        const base = (child.userData.baseOpacity as number) ?? 0.6;
        if ((child as THREE.Mesh).isMesh) {
          const vel = child.userData.vel as THREE.Vector3 | undefined;
          if (vel) {
            vel.y -= 9.8 * dt;
            (child as THREE.Mesh).position.addScaledVector(vel, dt);
          }
          ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = base * ratio;
        } else {
          ((child as THREE.Line).material as THREE.LineBasicMaterial).opacity = base * ratio;
        }
      }
    });
    // ── R35 追加 tick ──
  }

  clear(): void {
    this.hideTrajectory();
    this.combat.clear();
    for (const list of [
      this.tracers,
      this.blasts,
      this.flares,
      this.rings,
      this.crescents,
      this.impactRings,
      this.darkPuffs,
    ]) {
      for (const item of list) this.disposeObject(item.obj);
      list.length = 0;
    }
    for (const list of [
      this.flames, this.sparks, this.streaks, this.gokuraiColumns, this.shurikenTrails,
    ]) {
      for (const item of list) this.disposeObject(item.obj);
      list.length = 0;
    }
    for (const item of this.overdriveAuras) this.disposeObject(item.obj);
    this.overdriveAuras.length = 0;
    // R33 特殊武器エフェクト clear
    for (const list of [
      this.bowArrowFX as unknown as Timed<THREE.Object3D>[],
      this.staffBoltFX as unknown as Timed<THREE.Object3D>[],
      this.shurikenFX as unknown as Timed<THREE.Object3D>[],
    ]) {
      for (const item of list) this.disposeObject(item.obj);
      list.length = 0;
    }
    for (const item of this.beamLines) this.disposeObject(item.obj);
    this.beamLines.length = 0;
    // R34 特殊武器溜め/ウルト clear
    for (const list of [
      this.banjinBladesFX as unknown as Timed<THREE.Object3D>[],
      this.tenraiBoltFX as unknown as Timed<THREE.Object3D>[],
      this.shinkirouSweepFX as unknown as Timed<THREE.Object3D>[],
      this.shuraRampageFX as unknown as Timed<THREE.Object3D>[],
      this.shuraKourinFX as unknown as Timed<THREE.Object3D>[],
    ]) {
      for (const item of list) this.disposeObject(item.obj);
      list.length = 0;
    }
    // R53-W2: miasma 再利用プール — inactive(free)分もここで全解放(リーク禁止)。
    for (const item of this.miasmaActive) this.disposeObject(item.obj);
    this.miasmaActive.length = 0;
    for (const group of this.miasmaFree) this.disposeObject(group);
    this.miasmaFree.length = 0;
  }

  // 試合破棄時に呼ぶ。プール共有ジオメトリも含めて解放する
  dispose(): void {
    this.clear();
    this.pool.dispose();
    this.scene.remove(flatSample);
    this.combat.dispose(this.scene);
    this.puffGeometry.dispose();
    this.cloudGeometry.dispose();
    this.blastGeometry.dispose();
    this.sparkGeometry.dispose();
    this.ringGeometry.dispose();
    this.streakGeometry.dispose();
  }

  private tick<T extends THREE.Object3D>(
    list: Timed<T>[],
    dt: number,
    fade: (obj: T, ratio: number) => void,
  ): Timed<T>[] {
    const kept: Timed<T>[] = [];
    for (const item of list) {
      item.life -= dt;
      if (item.life <= 0) {
        this.disposeObject(item.obj);
        continue;
      }
      fade(item.obj, item.life / item.maxLife);
      kept.push(item);
    }
    return kept;
  }

  private disposeObject(obj: THREE.Object3D): void {
    this.scene.remove(obj);
    obj.traverse((node) => {
      if (node instanceof THREE.Mesh || node instanceof THREE.Line) {
        if (
          node.geometry !== this.puffGeometry &&
          node.geometry !== this.cloudGeometry &&
          node.geometry !== this.blastGeometry &&
          node.geometry !== this.sparkGeometry &&
          node.geometry !== this.ringGeometry &&
          node.geometry !== this.streakGeometry &&
          !this.pool.release(node.geometry)
        ) {
          node.geometry.dispose();
        }
        const material = node.material as THREE.Material;
        if (!this.pool.release(material)) material.dispose();
      }
    });
  }
}
