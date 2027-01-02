import RAPIER from '../sim';
import * as THREE from 'three';
import type { SoundKit } from '../core/audio';
import { Spring } from '../core/spring';
import { MOVE_SPEEDS } from './player-speeds';
export { MOVE_SPEEDS } from './player-speeds';

export const CAPSULE_RADIUS = 0.35;
export const CAPSULE_HALF = 0.6; // 円柱部の半分。全高 2*(0.6+0.35)=1.9m
const CENTER_TO_FEET = CAPSULE_HALF + CAPSULE_RADIUS;
const EYE_STAND = 1.62;
const EYE_CROUCH = 1.08;
const EYE_SLIDE = 0.88;

const WALK_SPEED = MOVE_SPEEDS.walk;
const SPRINT_SPEED = MOVE_SPEEDS.sprint;
const CROUCH_SPEED = 4.8;
const ADS_SPEED_FACTOR = 0.6;
// 走り出しは約0.15秒、止まるのは約0.12秒。速さの上限は変えずに、滑る感じだけを無くす
const GROUND_ACCEL = 62;
const GROUND_BRAKE = 80;
// 空中はQuake系の射影加速で運動量を保ちつつ強い空中制御を効かせる(BO3風)
const AIR_ACCEL = 16;
const AIR_WISH_SPEED = SPRINT_SPEED; // 見ている方向への加速の頭打ち(SPRINT連動で自動2倍)
const AIR_MAX_SPEED = MOVE_SPEEDS.airMax; // 水平速度のソフト上限(スライドジャンプの運動量を空中で長く維持)
// 上限超過分の減衰率。ストレイフの加速(near-cap で ~3.4m/s/フレーム)を上回る強さにして、
// 空中加速が上限の2倍(80m/s)まで暴走しないようにする。
// 比例調整: 旧(AIR_DRAG=24, cap=13)→新(cap=40)で同比率 ≈ 8。
// スライドジャンプ(92m/s)の余剰速度が約0.5秒で cap 付近まで自然に減衰する値。
const AIR_DRAG = 8;
const GRAVITY = 18;
// 下向き終端速度。24/60 = 0.4m/frame で snapToGround(0.4) と床コライダー半厚(0.5)の
// 両方を下回るため、長距離落下しても床スイープがスラブを飛び越さない(トンネリング防止)
export const MAX_FALL_SPEED = 24;
const JUMP_VELOCITY = 6.4;
const THRUST_JUMP_VELOCITY = 4.5; // R33調整: 9→4.5(上昇力のみ抑制)
const SLIDE_JUMP_VELOCITY = 6.9; // スライドジャンプはやや高く跳ぶ
const AIR_JUMPS = 1; // 接地・壁取り付きで戻る空中ジャンプ回数
export const COYOTE_TIME = 0.15; // 0.1→0.15 強化(Titanfall2式コヨーテ拡張)
export const COYOTE_EDGE_WINDOW = 0.05; // 窓の終端50msがエッジブースト発動域
export const EDGE_BOOST = 0.08; // エッジブースト: 水平速度+8%
const JUMP_BUFFER = 0.12;
const FALL_DAMAGE_THRESHOLD = 24; // 速度スケール(WALK×2)に合わせ引き上げ(理不尽落下死防止)
const FALL_DAMAGE_MULT = 4;
const REGEN_DELAY = 4;
const REGEN_PER_SECOND = 25;

const SLIDE_BOOST = MOVE_SPEEDS.slide; // パワースライド開始時の加速(×10: マップ5倍対応)
const SLIDE_MIN_SPEED = 3.0; // スライド終端速度
const SLIDE_DURATION = 0.85;
const SLIDE_STEER = 6;
const SLIDE_ENTER_SPEED = WALK_SPEED * 0.9;
const SLIDE_COOLDOWN = 0.25; // 連続スライドの最小間隔
const SLIDE_BUFFER = 0.22; // 着地の直前に押したしゃがみを、着地したら滑り込みにする
/** 段差で目の高さを追い付かせる速さ(秒)。無いと、階段で1刻みに20cmずつ跳ねる */
const STEP_EASE_S = 0.05;

const WALLRUN_DURATION = 1.5;
const WALLRUN_SPEED = 15; // ダッシュ2倍(SPRINT×2)に整合
const WALLRUN_GRAVITY = 0.18; // 重力係数。小さいほどゆっくり落ちる
const WALLRUN_MIN_SPEED = 3.0; // 取り付きに必要な水平速度
const WALLRUN_STICK = 1.2; // 壁へ押し付ける速度
const WALLRUN_DETECT = 0.32; // カプセル表面からの壁検出距離
const WALLRUN_COOLDOWN = 0.3; // 離脱後の再取り付き禁止時間
const WALLRUN_FALL_CAP = 2; // ウォールラン中の最大落下速度
const WALLRUN_TILT_SPEED = 8; // 視点ロールの追従速度
const WALLRUN_STEP_STRIDE = 2.2; // R54 音響2: wallRunKick()の周期間隔(m。footstepのstride 2.3に準拠)
const WALLJUMP_UP = 10; // ~×1.5 (気持ちよく)
const WALLJUMP_PUSH = 8; // ~×1.5 (気持ちよく)

const LEAN_OFFSET = 0.38;
const LEAN_SPEED = 9;

const MANTLE_REACH = 0.95;
const MANTLE_MAX_CLIMB = 1.55;
const MANTLE_MIN_CLIMB = 0.45;
const MANTLE_DURATION = 0.34;

// Rapier KCC 退化ケース対策(dimforge/rapier#485、OPEN): 水平成分が厳密に 0 の純垂直
// computeColliderMovement は、床と隙間 0 の「面一」接触では接地解決が退化し、キャラが床へ
// 沈み込む。スポーン地点は全て床天面(y=0)と面一に配置されるため「開始直後に静止したままだと
// 床抜けする」の根本原因。静止フレームのみ±この値の交互ジッタをクエリの x に注入して回避する。
// これはあくまで computeColliderMovement への「クエリ入力」であり、実移動には反映しない
// (R57: snapToGround は +ジッタ/-ジッタへ非対称応答するため、交互符号でも computedMovement の
// x/z は正味で相殺されず、そのまま適用すると静止しているはずのプレイヤーが緩やかに水平ドリフト
// する実害があった=旧コメントの「符号反転で相殺、60秒でサブmm」は誤り。修正後は idle フレームの
// moved.x/z を実移動適用の直前で必ず 0 に破棄し、床抜け防止に必要な moved.y のみ通す。よって
// 正味ドリフトは実測0mm。実移動入力があるフレームは一切触らない)。
export const KCC_IDLE_JITTER_M = 1e-4;

export interface MoveInput {
  x: number; // 右が正
  z: number; // 前が正
  jumpPressed: boolean;
  crouch: boolean;
  crouchPressed: boolean;
  sprint: boolean;
  lean: number; // -1(左)..1(右)
}

export class Player {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;

  yaw = 0;
  pitch = 0;
  hp = 100;
  // 最大HP。既定100だが、コンストラクタ opts.maxHp で上書きできる
  // (素手=ニンジャ・ダガー装備は接近戦を成立させるため 300 に引き上げる)。
  maxHp = 100;
  alive = true;
  kills = 0;
  deaths = 0;
  streak = 0;
  shotsFired = 0;
  shotsHit = 0;
  headshots = 0;
  crouching = false;
  sprinting = false;
  sliding = false;
  mantling = false;
  grounded = false;
  wallRunning = false;
  wallRunTilt = 0; // カメラロール用 -1..1(滑らかに追従)
  respawnIn = 0;
  eyeHeight = EYE_STAND;
  /** 目の高さが変わる速さ(m/s)。銃の見た目の遅れに使う */
  eyeSpeed = 0;
  /** 歩きの位相(ラジアン)。πごとに足が着く */
  stridePhase = 0;
  /** 体から見た速度。走る速さに対する割合(右が正、前が正) */
  readonly localMove = { x: 0, z: 0 };
  // 着地で膝が沈む。目の位置そのものを動かすので、弾と照準はずれない
  private readonly landing = new Spring(19, 0.62);
  // 段差を上り下りした分の、目の遅れ(m)
  private stepLag = 0;
  private slideBuffered = 0;
  lean = 0; // 滑らかに追従した現在値
  // 1フレーム単位の演出フック。matchが update 後に読み取って消費する
  landImpact = 0; // 着地した落下速度(無ければ0)
  justBoosted = false; // スラスト/スライド/壁ジャンプで加速した瞬間
  // matchが制御する一時バフ。アルティメット(オーバードライブ)中に上書きされる
  speedMul = 1; // 水平移動速度の倍率
  damageResist = 0; // 0..1 被ダメージ軽減

  private readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly vel = new THREE.Vector3();
  private velY = 0;
  private readonly heldPos = { x: 0, y: 0, z: 0 }; // holdPosition の控え
  private holdsPos = false;
  // R16: 床抜け(トンネリング)/落下の安全網。接地時に安全なbody中心位置を記録し、
  // OOB(床を突き抜けて落下)を検知したらここへ復帰させる(ゲーム破壊バグ=地面下落下の解消)
  private readonly lastGroundedPos = new THREE.Vector3();
  private hasGroundedPos = false;
  private sinceGrounded = 99;
  private jumpBuffered = 0;
  private sinceDamage = 99;
  private stepDistance = 0;
  private steps = 0;
  private slideTimer = 0;
  private slideCooldown = 0;
  private readonly slideDir = new THREE.Vector3();
  private airJumpsLeft = AIR_JUMPS;
  private wallRunTimer = 0;
  private wallRunCooldown = 0;
  private wallRunSide = 1; // 壁が右なら+1、左なら-1
  private wallRunStepDistance = 0; // R54 音響2: wallRunKick()の周期発火用(壁沿い移動距離の累積)
  private readonly wallNormal = new THREE.Vector3(); // 壁から離れる向き(水平・正規化)
  private mantleTimer = 0;
  private readonly mantleFrom = new THREE.Vector3();
  private readonly mantleTo = new THREE.Vector3();
  private diving = false; // ダイブスラム降下中(ジャンプで解除=スラム不発)
  private diveLanded = false; // ダイブのまま着地した(matchが消費してスラム発火)
  private kccJitterSign = 1; // 静止時KCCジッタの交互符号(KCC_IDLE_JITTER_M 参照)
  // ミッション・モディファイアで上書きする個体設定(既定は従来定数)
  private readonly regenDelay: number;
  private readonly regenPerS: number;
  private readonly gravityScale: number;
  // ステージの半径(外周の透明壁の内面)。未指定なら制限しない
  private readonly boundsHalf: number;

  constructor(
    world: RAPIER.World,
    spawn: THREE.Vector3,
    opts?: {
      regenDelay?: number;
      regenPerS?: number;
      gravityScale?: number;
      maxHp?: number;
      boundsHalf?: number;
    },
  ) {
    this.world = world;
    this.regenDelay = opts?.regenDelay ?? REGEN_DELAY;
    this.regenPerS = opts?.regenPerS ?? REGEN_PER_SECOND;
    this.gravityScale = opts?.gravityScale ?? 1;
    this.boundsHalf = opts?.boundsHalf ?? Infinity;
    // 最大HPの上書き(素手=300)。開始HPも満タンへ揃える。respawnAt も maxHp へ復帰する
    if (opts?.maxHp !== undefined) {
      this.maxHp = opts.maxHp;
      this.hp = opts.maxHp;
    }
    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
      spawn.x,
      spawn.y + CENTER_TO_FEET,
      spawn.z,
    );
    this.body = world.createRigidBody(bodyDesc);
    this.collider = world.createCollider(
      RAPIER.ColliderDesc.capsule(CAPSULE_HALF, CAPSULE_RADIUS),
      this.body,
    );
    this.controller = world.createCharacterController(0.05);
    this.controller.enableAutostep(0.4, 0.3, true);
    this.controller.enableSnapToGround(0.4);
  }

  /** 位置を控える(Bot.holdPosition と同じ。world.step() の直後に呼ぶ) */
  holdPosition(): void {
    const t = this.body.translation();
    this.heldPos.x = t.x;
    this.heldPos.y = t.y;
    this.heldPos.z = t.z;
    this.holdsPos = true;
  }

  private bodyPos(): { readonly x: number; readonly y: number; readonly z: number } {
    return this.holdsPos ? this.heldPos : this.body.translation();
  }

  get position(): THREE.Vector3 {
    const t = this.bodyPos();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  get eyePosition(): THREE.Vector3 {
    return this.getEyePositionInto(new THREE.Vector3());
  }

  /** 割り当てをしない eyePosition */
  getEyePositionInto(out: THREE.Vector3): THREE.Vector3 {
    const t = this.bodyPos();
    const p = out.set(t.x, t.y, t.z);
    p.y += -CENTER_TO_FEET + this.eyeHeight + this.landing.value + this.stepLag;
    // リーンは視点を真横へずらす。射線も同じ点から出るため覗き撃ちが成立する
    if (this.lean !== 0) {
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      p.x += rightX * this.lean * LEAN_OFFSET;
      p.z += rightZ * this.lean * LEAN_OFFSET;
      p.y -= Math.abs(this.lean) * 0.08;
    }
    return p;
  }

  // 0(静止)から1(全力)。スプレッド計算用
  get moveFactor(): number {
    return Math.min(1, this.speed / SPRINT_SPEED);
  }

  // 現在の水平速度(m/s)
  get speed(): number {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  /** 上下の速さ(m/s、上が正) */
  get riseSpeed(): number {
    return this.velY;
  }

  /** 体の速度を足す。銃から飛び出す薬莢が、体に置いていかれないように */
  addVelocityTo(out: THREE.Vector3): void {
    out.x += this.vel.x;
    out.y += Math.max(0, this.velY);
    out.z += this.vel.z;
  }

  // 速度に応じたFOVキック量 0..1(歩き=0、スライド最大速で1)
  get fovSpeedKick01(): number {
    return THREE.MathUtils.clamp((this.speed - WALK_SPEED) / (SLIDE_BOOST - WALK_SPEED), 0, 1);
  }

  update(dt: number, input: MoveInput, adsProgress: number, sounds: SoundKit): void {
    this.landImpact = 0;
    this.justBoosted = false;

    if (!this.alive) {
      this.respawnIn -= dt;
      return;
    }

    if (this.mantling) {
      this.updateMantle(dt);
      return;
    }

    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(-forward.z, 0, forward.x);

    this.wallRunCooldown = Math.max(0, this.wallRunCooldown - dt);
    this.slideCooldown = Math.max(0, this.slideCooldown - dt);

    // eatJump / forceSprint: スライドジャンプキャンセル用の単フレームフラグ
    let eatJump = false; // trueのときジャンプバッファを充填しない(空中ジャンプ抑止)
    let forceSprint = false; // trueのときスプリント条件を入力に依らず満たす

    // ── スライド開始 / キャンセル ──
    this.slideBuffered = input.crouchPressed && !this.grounded && !this.diving ? SLIDE_BUFFER : Math.max(0, this.slideBuffered - dt);
    const landedSlide = this.slideBuffered > 0 && input.crouch && input.sprint && input.z > 0.5;
    if (
      ((input.crouchPressed && this.sprinting) || landedSlide) &&
      this.grounded &&
      !this.sliding &&
      this.slideCooldown <= 0 &&
      this.speed > SLIDE_ENTER_SPEED
    ) {
      this.sliding = true;
      this.slideTimer = 0;
      this.slideBuffered = 0;
      this.slideDir.copy(this.vel).setY(0).normalize();
      // R54 音響2: 突入時の実速度(ブースト前)/最大スライド速度 = SEのピッチ材料
      const speedAtEntry = this.speed;
      // パワースライド: 開始時に勢いを上乗せする
      const boost = Math.max(speedAtEntry, SLIDE_BOOST);
      this.vel.x = this.slideDir.x * boost;
      this.vel.z = this.slideDir.z * boost;
      sounds.slideStart(speedAtEntry / SLIDE_BOOST);
    } else if (this.sliding && input.crouchPressed) {
      // しゃがみ再入力でスライドキャンセル(再スプリント連係用)
      this.endSlide(false, sounds);
    } else if (this.sliding && input.jumpPressed && this.grounded) {
      // MW2019式スライドキャンセル: ジャンプ入力で即スプリントへ直帰(空中へは行かない)。
      // スライドジャンプ(coyote窓での跳び)とは独立。接地中のみ発動。
      // クールダウン(SLIDE_COOLDOWN 0.25s)は endSlide() が管理 → 無限スパム不可。
      this.endSlide(false, sounds);
      eatJump = true; // ジャンプ入力を消費し、下のバッファ充填を抑止
      forceSprint = true; // 入力に依らずスプリント復帰を即保証
    }

    if (this.sliding) {
      this.slideTimer += dt;
      if (this.slideTimer >= SLIDE_DURATION || !input.crouch || !this.grounded) {
        this.endSlide(false, sounds);
      }
    }

    this.crouching = input.crouch || this.sliding;
    const targetEye = this.sliding ? EYE_SLIDE : this.crouching ? EYE_CROUCH : EYE_STAND;
    // しゃがむ時は素早く、立つ時は少し重く
    const eyeBefore = this.eyeHeight;
    this.eyeHeight += (targetEye - this.eyeHeight) * (1 - Math.exp(-dt * (targetEye < this.eyeHeight ? 15 : 11)));
    this.eyeSpeed = dt > 0 ? (this.eyeHeight - eyeBefore) / dt : 0;
    this.landing.update(dt);

    // リーン: 接地・非スプリント・非スライド・非ウォールランのみ
    const leanTarget =
      this.grounded && !this.sprinting && !this.sliding && !this.wallRunning
        ? THREE.MathUtils.clamp(input.lean, -1, 1)
        : 0;
    this.lean += (leanTarget - this.lean) * Math.min(1, dt * LEAN_SPEED);
    if (Math.abs(this.lean) < 0.01 && leanTarget === 0) this.lean = 0;

    this.sprinting =
      (forceSprint || (input.sprint && input.z > 0.5)) &&
      !input.crouch &&
      !this.sliding &&
      adsProgress < 0.3 &&
      this.grounded;

    // ── ウォールラン判定(開始/継続/終了と壁沿い速度の設定)──
    this.updateWallRun(dt, forward, right, input, sounds);

    // ── 水平移動 ──
    if (this.sliding) {
      const speed = slideSpeedAt(this.slideTimer / SLIDE_DURATION) * this.speedMul;
      this.slideDir.addScaledVector(right, input.x * SLIDE_STEER * dt * 0.1).normalize();
      this.vel.x = this.slideDir.x * speed;
      this.vel.z = this.slideDir.z * speed;
    } else if (this.wallRunning) {
      // 速度は updateWallRun で設定済み
    } else if (this.grounded) {
      // バニーホップ: 着地と同時にジャンプを入力(/直前バッファ)していて十分速ければ、
      // その接地フレームの摩擦(approach)を飛ばして水平運動量を保つ。タイミング技なので
      // 再ジャンプしない通常着地では下のapproach+クランプで自然に減速する
      const bhop = (input.jumpPressed || this.jumpBuffered > 0) && this.speed > WALK_SPEED;
      if (bhop) {
        // 摩擦スキップ(velをそのまま持ち越し)。直後のジャンプ処理で打ち上がる
      } else {
        let speed = this.crouching ? CROUCH_SPEED : this.sprinting ? SPRINT_SPEED : WALK_SPEED;
        speed *= 1 - (1 - ADS_SPEED_FACTOR) * adsProgress;
        speed *= this.speedMul;

        const wish = new THREE.Vector3()
          .addScaledVector(forward, input.z)
          .addScaledVector(right, input.x);
        if (wish.lengthSq() > 1) wish.normalize();
        wish.multiplyScalar(speed);

        // 速度の差へ向けてまっすぐ寄せる(縦横を別々に寄せると、斜めだけ速く曲がる)
        const dx = wish.x - this.vel.x;
        const dz = wish.z - this.vel.z;
        const gap = Math.hypot(dx, dz);
        const braking = wish.lengthSq() < this.vel.x * this.vel.x + this.vel.z * this.vel.z;
        const step = Math.min(gap, (braking ? GROUND_BRAKE : GROUND_ACCEL) * dt);
        if (gap > 1e-6) {
          this.vel.x += (dx / gap) * step;
          this.vel.z += (dz / gap) * step;
        }
        // 地上水平クランプ: スライドキャンセル/ホップ連係で無限加速しないための安全弁
        const sp = Math.hypot(this.vel.x, this.vel.z);
        const groundMax = SPRINT_SPEED * 1.3;
        if (sp > groundMax) {
          const f = groundMax / sp;
          this.vel.x *= f;
          this.vel.z *= f;
        }
      }
    } else {
      // 空中: 運動量を保つ射影式エアアクセル + ソフト上限
      const wishX = forward.x * input.z + right.x * input.x;
      const wishZ = forward.z * input.z + right.z * input.x;
      airAccelerate(this.vel, wishX, wishZ, AIR_WISH_SPEED * this.speedMul, AIR_ACCEL, dt);
      softAirCap(this.vel, dt);
    }

    // ── ジャンプ処理(接地 / スライド / スラスト二段 / 壁蹴り)──
    this.sinceGrounded = this.grounded ? 0 : this.sinceGrounded + dt;
    // eatJump: スライドキャンセル時にジャンプ入力を消費し、バッファを充填しない
    this.jumpBuffered = eatJump
      ? Math.max(0, this.jumpBuffered - dt)
      : input.jumpPressed ? JUMP_BUFFER : Math.max(0, this.jumpBuffered - dt);
    if (this.grounded) this.airJumpsLeft = AIR_JUMPS;

    // ジャンプ系の入力はダイブを解除する(降下をキャンセルした場合スラムは不発=無コスト連打防止)
    if (input.jumpPressed) this.diving = false;

    if (this.wallRunning && input.jumpPressed) {
      // ウォールジャンプ: 壁を蹴って斜め上へ離脱し、スラストも回復
      this.velY = WALLJUMP_UP;
      this.vel.x += this.wallNormal.x * WALLJUMP_PUSH;
      this.vel.z += this.wallNormal.z * WALLJUMP_PUSH;
      this.endWallRun(WALLRUN_COOLDOWN);
      this.airJumpsLeft = AIR_JUMPS;
      this.jumpBuffered = 0;
      this.justBoosted = true;
      sounds.wallJump();
    } else if (this.jumpBuffered > 0 && this.sinceGrounded < COYOTE_TIME && !this.wallRunning) {
      // 接地ジャンプ。スライド中なら水平運動量を保ったまま打ち上げる(スライドジャンプ)
      const wasSliding = this.sliding;
      // エッジブースト(Titanfall2): コヨーテ窓の終端50msで跳んだ場合、水平速度+8%ボーナス。
      // 「遅らせ入力への報酬」として作用し、ギリギリのタイミングが気持ちよく感じる。
      const edgeBoost = this.sinceGrounded >= COYOTE_TIME - COYOTE_EDGE_WINDOW;
      this.velY = wasSliding ? SLIDE_JUMP_VELOCITY : JUMP_VELOCITY;
      this.jumpBuffered = 0;
      this.sinceGrounded = COYOTE_TIME; // 二重跳び防止(ウィンドウを即閉鎖)
      if (edgeBoost) {
        const sp = Math.hypot(this.vel.x, this.vel.z);
        if (sp > 0) {
          this.vel.x *= 1 + EDGE_BOOST;
          this.vel.z *= 1 + EDGE_BOOST;
        }
        this.justBoosted = true;
      }
      if (wasSliding) {
        this.endSlide(false, sounds);
        this.justBoosted = true;
      }
      sounds.footstep(0.5);
    } else if (
      input.jumpPressed &&
      !this.grounded &&
      !this.wallRunning &&
      this.airJumpsLeft > 0 &&
      this.sinceGrounded >= COYOTE_TIME
    ) {
      // スラスト(二段)ジャンプ
      this.velY = THRUST_JUMP_VELOCITY;
      this.airJumpsLeft -= 1;
      this.jumpBuffered = 0;
      this.justBoosted = true;
      sounds.thrust();
    }

    // マントリング: 空中で前進入力しながら正面の壁の縁を掴む(ウォールラン中は無効)
    if (
      !this.grounded &&
      !this.wallRunning &&
      input.z > 0.5 &&
      this.velY < 4 &&
      this.tryMantle(forward, sounds)
    ) {
      sounds.mantle();
      return;
    }

    // ── 重力(終端速度でクランプし、奈落落下時の床抜けを防ぐ)──
    // gravityScale はモディファイア(低重力ミッション等)で全体を弱める
    this.velY = applyGravityStep(
      this.velY,
      (this.wallRunning ? WALLRUN_GRAVITY : 1) * this.gravityScale,
      dt,
    );

    // ── 移動適用(単一 computeColliderMovement 呼び出し) ──
    // SLIDE_BOOST 92m/s → 1フレームで最大 92/60 ≈ 1.53m 移動。
    // R56 W3: かつては水平変位が 0.5m を超える場合に希望移動量を 2-4 分割し、連続で
    // computeColliderMovement を呼んでいたが、各サブステップは「同一のフレーム開始コライダー
    // 位置」から (全量/N) を毎回クエリしていた(body の実移動はループ完了後の
    // setNextKinematicTranslation まで起きないため)。壁が (全量/N) より遠いが全量より近い
    // 位置にあると、どのサブステップも単独では壁に当たらず素通り分をそのまま返し、合算すると
    // 全量分の変位が確定して壁を貫通してしまっていた(実測: SLIDE_BOOST下で gap 0.45〜1.35m の
    // 薄壁を確定的に貫通)。
    // Rapier KCC の computeColliderMovement は内部でシェイプキャストによる連続衝突判定を行う
    // ため、単一クエリで希望移動量の全量を渡しても正しく壁の手前で停止する(実Rapierで
    // gap 0.45/0.75/1.05/1.35m 全て検証済み)。よって分割を廃止し単一呼び出しに一本化する。
    // 垂直は MAX_FALL_SPEED=24(0.4m/frame) で保証済みのため元々分割不要だった。
    const hx = this.vel.x * dt;
    const hz = this.vel.z * dt;
    const vy = this.velY * dt;
    // 完全静止(水平成分が厳密に 0)の純垂直クエリは面一接触で退化し床へ沈む(rapier#485)。
    // 静止フレームのみ交互符号の極小ジッタを x に注入して回避(KCC_IDLE_JITTER_M のコメント参照)
    const idle = hx === 0 && hz === 0;
    if (idle) this.kccJitterSign = -this.kccJitterSign;
    const qx = idle ? this.kccJitterSign * KCC_IDLE_JITTER_M : hx;
    this.controller.computeColliderMovement(this.collider, { x: qx, y: vy, z: hz });
    const m = this.controller.computedMovement();
    const moved = new THREE.Vector3(m.x, m.y, m.z);
    const wasGrounded = this.grounded;
    const fallSpeed = -this.velY;
    this.grounded = this.controller.computedGrounded();

    if (this.grounded && this.velY < 0) this.velY = -0.5;
    // 頭上に当たって上昇が遮られた場合
    if (this.velY > 0 && moved.y < vy * 0.5) this.velY = 0;

    if (!wasGrounded && this.grounded) {
      if (this.diving) {
        // ダイブスラムの着地: 技としての着地なので自傷落下ダメージは免除。
        // 衝撃波の発火は match が consumeDiveLanded() で読む
        this.diving = false;
        this.diveLanded = true;
      } else if (fallSpeed > FALL_DAMAGE_THRESHOLD) {
        this.takeDamage((fallSpeed - FALL_DAMAGE_THRESHOLD) * FALL_DAMAGE_MULT);
      }
      if (fallSpeed > 6) this.landImpact = fallSpeed;
      if (fallSpeed > 3) this.landing.punch(-Math.min(0.16, 0.018 * (fallSpeed - 2)));
      sounds.footstep(Math.min(1, fallSpeed / 8), true); // 着地(歩行のヒール・トゥとは別物)
      this.airJumpsLeft = AIR_JUMPS;
    }

    // idle フレームはクエリに注入した水平ジッタ由来の moved.x/z を実移動へ反映しない。
    // ジッタはあくまで rapier#485 回避のためのクエリ入力(退化防止)であり、
    // snapToGround が +ジッタ/-ジッタへ非対称応答するため交互符号でも相殺されず、
    // 適用し続けると静止しているはずのプレイヤーが緩やかに水平ドリフトする(R57で確証)。
    // 床抜け防止に必要な垂直成分(moved.y)のみは通す。
    if (idle) {
      moved.x = 0;
      moved.z = 0;
    }

    this.stepLag *= Math.exp(-dt / STEP_EASE_S);
    if (wasGrounded && this.grounded && Math.abs(moved.y) > 0.02) this.stepLag = THREE.MathUtils.clamp(this.stepLag - moved.y, -0.45, 0.45);

    const t = this.bodyPos();
    // 壁をどう越えても場外へは出さない
    const limit = this.boundsHalf - CAPSULE_RADIUS - 0.05;
    let nx = THREE.MathUtils.clamp(t.x + moved.x, -limit, limit);
    let ny = t.y + moved.y;
    let nz = THREE.MathUtils.clamp(t.z + moved.z, -limit, limit);
    // R16 安全網: 接地していて妥当な高さなら安全なbody中心位置を記録
    if (this.grounded && ny > -3) {
      this.lastGroundedPos.set(nx, ny, nz);
      this.hasGroundedPos = true;
    }
    // OOB検知: 床(下面-2)を突き抜けて-7より下へ落ちたら安全位置へ復帰。
    // 直前の足場からの落差では判定しない(高い塔から飛び降りられなくなる)
    if (this.hasGroundedPos && ny < -7) {
      nx = this.lastGroundedPos.x;
      ny = this.lastGroundedPos.y + 0.5;
      nz = this.lastGroundedPos.z;
      this.velY = 0;
      this.vel.set(0, 0, 0);
    }
    this.body.setNextKinematicTranslation({ x: nx, y: ny, z: nz });

    // idle 中の moved.x はジッタ由来のため足音距離には混ぜない
    if (this.grounded && !this.sliding && !idle) {
      this.stepDistance += Math.hypot(moved.x, moved.z);
      const stride = this.sprinting ? 2.9 : 2.3;
      if (this.stepDistance >= stride) {
        this.stepDistance = 0;
        sounds.footstep(this.crouching ? 0.2 : this.sprinting ? 1 : 0.55);
        this.steps += 1;
      }
      this.stridePhase = (this.steps + this.stepDistance / stride) * Math.PI;
    }
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    this.localMove.x = (this.vel.x * cos - this.vel.z * sin) / SPRINT_SPEED;
    this.localMove.z = (-this.vel.x * sin - this.vel.z * cos) / SPRINT_SPEED;

    // ウォールランの視点ロールを滑らかに追従させる(壁側へ傾ける)
    const tiltTarget = this.wallRunning ? -this.wallRunSide : 0;
    this.wallRunTilt += (tiltTarget - this.wallRunTilt) * Math.min(1, dt * WALLRUN_TILT_SPEED);
    if (Math.abs(this.wallRunTilt) < 0.01 && tiltTarget === 0) this.wallRunTilt = 0;

    this.sinceDamage += dt;
    if (this.regenPerS > 0 && this.sinceDamage > this.regenDelay && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + this.regenPerS * dt);
    }
  }

  // ダイブスラム(素手技): 空中から終端速度で急降下する。着地判定・衝撃波はmatch側。
  // MAX_FALL_SPEEDに揃えることで床抜け安全性(1フレーム変位<=床半厚)を保つ。
  // 戻り値=降下を開始したか。降下中フラグはジャンプでキャンセルされ(=スラム不発)、
  // 着地で diveLanded に変換される(matchが consumeDiveLanded で1回だけ読む)
  forceDive(): boolean {
    if (!this.alive || this.grounded || this.mantling) return false;
    this.endWallRun(0);
    this.velY = -MAX_FALL_SPEED;
    this.diving = true;
    return true;
  }

  // ダイブ着地の消費読み取り(スラム発火はこの1回のみ)
  consumeDiveLanded(): boolean {
    const v = this.diveLanded;
    this.diveLanded = false;
    return v;
  }

  // スライド終了。十分に速ければクールダウン0で即連係可(スライドキャンセル・チェーン)。
  // force=true は死亡/マントル等の確実な終了で、通常クールダウンを課す。
  // sounds省略時は無音(死亡/リスポーン等の非update経路。slideStartのmaxDurS保険で漏れない)
  endSlide(force = false, sounds?: SoundKit): void {
    this.sliding = false;
    this.slideCooldown = !force && this.speed > SLIDE_BOOST * 0.85 ? 0 : SLIDE_COOLDOWN;
    sounds?.slideStop(); // R54 音響2: スライド終了(材質ループの畳み)
  }

  // ウォールランの開始・継続・終了。継続中は壁沿いの速度を設定する
  private updateWallRun(
    dt: number,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    input: MoveInput,
    sounds: SoundKit,
  ): void {
    if (this.wallRunning) {
      this.wallRunTimer += dt;
      const probe = this.wallProbe(right, this.wallRunSide);
      if (this.wallRunTimer >= WALLRUN_DURATION || this.grounded || input.z < 0.2 || probe === null) {
        this.endWallRun(WALLRUN_COOLDOWN);
        return;
      }
      this.wallNormal.copy(probe);
      // 壁面に沿う方向 = 前方ベクトルを壁平面へ射影
      const along = forward.clone().addScaledVector(this.wallNormal, -forward.dot(this.wallNormal));
      if (along.lengthSq() < 1e-4) {
        this.endWallRun(WALLRUN_COOLDOWN);
        return;
      }
      along.normalize();
      this.vel.x = along.x * WALLRUN_SPEED - this.wallNormal.x * WALLRUN_STICK;
      this.vel.z = along.z * WALLRUN_SPEED - this.wallNormal.z * WALLRUN_STICK;
      if (this.velY < -WALLRUN_FALL_CAP) this.velY = -WALLRUN_FALL_CAP;
      // R54 音響2: 壁沿いの周期的な蹴り足(内蔵0.03sスロットルで多重発火は安全)
      this.wallRunStepDistance += WALLRUN_SPEED * dt;
      if (this.wallRunStepDistance >= WALLRUN_STEP_STRIDE) {
        this.wallRunStepDistance -= WALLRUN_STEP_STRIDE;
        sounds.wallRunKick();
      }
      return;
    }

    // 開始判定: 空中・前進中・十分な水平速度・上昇中でない・クールダウン明け
    if (
      this.grounded ||
      this.wallRunCooldown > 0 ||
      input.z < 0.4 ||
      this.speed < WALLRUN_MIN_SPEED ||
      this.velY > 3
    ) {
      return;
    }
    for (const side of [1, -1] as const) {
      const normal = this.wallProbe(right, side);
      if (!normal) continue;
      this.wallRunning = true;
      this.wallRunSide = side;
      this.wallRunTimer = 0;
      this.wallRunStepDistance = 0;
      this.wallNormal.copy(normal);
      this.airJumpsLeft = AIR_JUMPS; // 壁に取り付くとスラストが回復する
      if (this.velY < 0) this.velY = 0; // 取り付き時に落下を止める
      sounds.wallRun();
      return;
    }
  }

  // 指定側に近接する垂直な壁の法線(水平・正規化)。無ければnull
  private wallProbe(right: THREE.Vector3, side: number): THREE.Vector3 | null {
    const dir = right.clone().multiplyScalar(side);
    const hit = this.castRayNormal(this.position, dir, CAPSULE_RADIUS + WALLRUN_DETECT);
    if (hit === null) return null;
    if (Math.abs(hit.normal.y) > 0.4) return null; // 床・天井は除外
    // 外周の透明壁は走れない(跳び継ぐと乗り越えられる)
    const at = this.position.addScaledVector(dir, hit.toi);
    if (Math.max(Math.abs(at.x), Math.abs(at.z)) >= this.boundsHalf - 0.05) return null;
    return hit.normal.setY(0).normalize();
  }

  private endWallRun(cooldown: number): void {
    this.wallRunning = false;
    this.wallRunCooldown = cooldown;
  }

  // 登れる縁が見つかったらマントリングを開始してtrueを返す
  private tryMantle(forward: THREE.Vector3, sounds: SoundKit): boolean {
    const center = this.position;
    const chest = center.clone();
    chest.y += 0.1;
    const wall = this.castRay(chest, forward, MANTLE_REACH);
    if (wall === null) return false;

    // 頭上が塞がっていたら登れない
    if (this.castRay(center, new THREE.Vector3(0, 1, 0), MANTLE_MAX_CLIMB) !== null) return false;

    const probeTop = center.clone();
    probeTop.y += MANTLE_MAX_CLIMB;
    probeTop.addScaledVector(forward, wall + CAPSULE_RADIUS + 0.15);
    const down = this.castRay(probeTop, new THREE.Vector3(0, -1, 0), MANTLE_MAX_CLIMB + 0.5);
    if (down === null) return false;

    const ledgeY = probeTop.y - down;
    const feetY = center.y - CENTER_TO_FEET;
    const climb = ledgeY - feetY;
    if (climb < MANTLE_MIN_CLIMB || climb > MANTLE_MAX_CLIMB) return false;
    const target = new THREE.Vector3(probeTop.x, ledgeY + CENTER_TO_FEET + 0.05, probeTop.z);
    if (Math.max(Math.abs(target.x), Math.abs(target.z)) > this.boundsHalf - CAPSULE_RADIUS) return false;
    // 上の床板などに体が入る場所へ引き上げると、そのまま動けなくなる
    if (this.capsuleBlocked(target)) return false;

    this.mantling = true;
    this.mantleTimer = 0;
    this.mantleFrom.copy(center);
    this.mantleTo.copy(target);
    this.vel.set(0, 0, 0);
    this.velY = 0;
    // マントル中は早期returnでバッファ減衰が止まるため、ここで消費しておく。
    // さもないと登り切った瞬間に持ち越したジャンプが暴発する
    this.jumpBuffered = 0;
    this.endSlide(false, sounds);
    this.endWallRun(0);
    return true;
  }

  // body中心をここに置くと固定物に重なるか(BOTの体は数えない)
  private capsuleBlocked(center: THREE.Vector3): boolean {
    return this.world.intersectionWithShape(
      { x: center.x, y: center.y + 0.02, z: center.z },
      { x: 0, y: 0, z: 0, w: 1 },
      new RAPIER.Capsule(CAPSULE_HALF, CAPSULE_RADIUS * 0.95),
      RAPIER.QueryFilterFlags.ONLY_FIXED,
    ) !== null;
  }

  private updateMantle(dt: number): void {
    this.mantleTimer += dt;
    const t = Math.min(1, this.mantleTimer / MANTLE_DURATION);
    // 先に体を持ち上げ、その後に前へ乗り出す
    const up = Math.min(1, t * 1.6);
    const fwd = Math.max(0, (t - 0.35) / 0.65);
    const x = THREE.MathUtils.lerp(this.mantleFrom.x, this.mantleTo.x, ease(fwd));
    const z = THREE.MathUtils.lerp(this.mantleFrom.z, this.mantleTo.z, ease(fwd));
    const y = THREE.MathUtils.lerp(this.mantleFrom.y, this.mantleTo.y, ease(up));
    this.body.setNextKinematicTranslation({ x, y, z });
    if (t >= 1) {
      this.mantling = false;
      this.grounded = true;
      this.airJumpsLeft = AIR_JUMPS;
    }
  }

  private castRay(origin: THREE.Vector3, dir: THREE.Vector3, maxToi: number): number | null {
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: dir.x, y: dir.y, z: dir.z },
    );
    const hit = this.world.castRay(ray, maxToi, true, undefined, undefined, undefined, this.body);
    if (hit === null) return null;
    const h = hit as unknown as { toi?: number; timeOfImpact?: number };
    return h.toi ?? h.timeOfImpact ?? 0;
  }

  private castRayNormal(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxToi: number,
  ): { toi: number; normal: THREE.Vector3 } | null {
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: dir.x, y: dir.y, z: dir.z },
    );
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxToi,
      true,
      undefined,
      undefined,
      undefined,
      this.body,
    );
    if (hit === null) return null;
    const h = hit as unknown as {
      toi?: number;
      timeOfImpact?: number;
      normal: { x: number; y: number; z: number };
    };
    return {
      toi: h.toi ?? h.timeOfImpact ?? 0,
      normal: new THREE.Vector3(h.normal.x, h.normal.y, h.normal.z),
    };
  }

  // diedをtrueで返す
  takeDamage(amount: number): boolean {
    if (!this.alive) return false;
    amount *= 1 - this.damageResist;
    this.hp -= amount;
    this.sinceDamage = 0;
    if (this.hp <= 0) {
      this.hp = 0;
      this.alive = false;
      this.deaths += 1;
      this.streak = 0;
      this.respawnIn = 2.5;
      this.sliding = false;
      this.mantling = false;
      this.wallRunning = false;
      this.wallRunTilt = 0;
      this.lean = 0;
      // 死亡中の体をBOTの弾・移動・視線の障害物にしない
      this.collider.setEnabled(false);
      return true;
    }
    return false;
  }

  respawnAt(spawn: THREE.Vector3): void {
    this.hp = this.maxHp;
    this.alive = true;
    this.velY = 0;
    this.vel.set(0, 0, 0);
    this.sinceDamage = 99;
    this.sliding = false;
    this.mantling = false;
    this.wallRunning = false;
    this.wallRunTilt = 0;
    this.wallRunCooldown = 0;
    this.slideCooldown = 0;
    this.airJumpsLeft = AIR_JUMPS;
    this.sinceGrounded = 99;
    this.jumpBuffered = 0;
    this.lean = 0;
    this.landImpact = 0;
    this.justBoosted = false;
    this.diving = false;
    this.diveLanded = false;
    this.speedMul = 1;
    this.damageResist = 0;
    // 死亡時の姿勢(スライド/しゃがみ)を持ち越して視点が湧き直後に
    // 伸び上がらないよう、視点高と移動状態も初期化する
    this.eyeHeight = EYE_STAND;
    this.stepLag = 0;
    this.slideBuffered = 0;
    this.crouching = false;
    this.sprinting = false;
    this.grounded = false;
    this.stepDistance = 0;
    this.collider.setEnabled(true);
    this.body.setTranslation({ x: spawn.x, y: spawn.y + CENTER_TO_FEET, z: spawn.z }, true);
    if (this.holdsPos) this.holdPosition();
  }
}

function ease(t: number): number {
  return t * t * (3 - 2 * t);
}

// 重力を1ステップ適用し、下向き終端速度 MAX_FALL_SPEED でクランプする。
// 長距離落下でも 1フレーム変位(|velY|/60)が床厚を超えずトンネリングしないための安全装置。
export function applyGravityStep(velY: number, gravityScale: number, dt: number): number {
  const v = velY - GRAVITY * gravityScale * dt;
  return v < -MAX_FALL_SPEED ? -MAX_FALL_SPEED : v;
}

// スライド速度カーブ。t=0で最大、t=1で終端速度へ線形に落ちる
export function slideSpeedAt(t01: number): number {
  const t = THREE.MathUtils.clamp(t01, 0, 1);
  return SLIDE_BOOST + (SLIDE_MIN_SPEED - SLIDE_BOOST) * t;
}

// Quake系の射影エアアクセル。見ている方向の速度成分だけを wishSpeed まで加速し、
// 直交方向の運動量は保つ。これによりストレイフでの加速と運動量維持が両立する。
export function airAccelerate(
  vel: THREE.Vector3,
  wishX: number,
  wishZ: number,
  wishSpeed: number,
  accel: number,
  dt: number,
): void {
  const len = Math.hypot(wishX, wishZ);
  if (len < 1e-4) return;
  const dx = wishX / len;
  const dz = wishZ / len;
  const current = vel.x * dx + vel.z * dz;
  const add = wishSpeed - current;
  if (add <= 0) return;
  const accelSpeed = Math.min(accel * wishSpeed * dt, add);
  vel.x += dx * accelSpeed;
  vel.z += dz * accelSpeed;
}

// 水平速度がソフト上限を超えたぶんだけゆるく引き戻す(ストレイフ蓄積の暴走防止)
export function softAirCap(vel: THREE.Vector3, dt: number): void {
  const sp = Math.hypot(vel.x, vel.z);
  if (sp <= AIR_MAX_SPEED) return;
  const target = Math.max(AIR_MAX_SPEED, sp - (sp - AIR_MAX_SPEED) * AIR_DRAG * dt);
  const f = target / sp;
  vel.x *= f;
  vel.z *= f;
}
