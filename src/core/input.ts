import {
  AX,
  BO3_DEFAULT,
  GP,
  TRIGGER_ADS,
  TRIGGER_FIRE,
  applyCurve,
  scaledRadialDeadzone,
  type GamepadBinding,
  type GamepadBindings,
  type GamepadCfg,
  type PadAction,
} from './gamepad';

export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'jump'
  | 'crouch'
  | 'sprint'
  | 'reload'
  | 'melee'
  | 'inspect'
  | 'weapon1'
  | 'weapon2'
  | 'grenade'
  | 'grenadeswitch'
  | 'leanleft'
  | 'leanright'
  | 'ultimate'
  | 'ult2'
  | 'ult3'
  | 'ult4'
  | 'holdBreath'
  | 'scoreboard'
  | 'streak1'
  | 'streak2'
  | 'streak3'
  | 'streak4'
  | 'streak5'
  | 'streak6'
  | 'streak7'
  | 'interact';

export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  jump: ['Space'],
  crouch: ['KeyC', 'ControlLeft'],
  sprint: ['ShiftLeft'],
  reload: ['KeyR'],
  melee: ['KeyV'],
  inspect: ['KeyT'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  grenade: ['KeyG'],
  grenadeswitch: ['KeyH'],
  streak1: ['Digit3'],
  streak2: ['Digit4'],
  streak3: ['Digit5'],
  streak4: ['Digit6'],
  streak5: ['Digit7'],
  streak6: ['Digit8'],
  streak7: ['Digit9'],
  interact: ['KeyE'],
  leanleft: ['KeyQ'],
  // Eは補給箱・ストーリー目標等の操作専用。右リーンとの同時発火を構造的に避ける。
  leanright: ['KeyX'],
  ultimate: ['KeyF'],
  ult2: ['KeyB'], // 風神・極大手裏剣(fists装備時のみ)
  ult3: ['KeyN'], // 雷帝・神獣降臨(fists装備時のみ)
  ult4: ['KeyM'], // 黒技・シュヴァルツヴァルト(fists装備時のみ)
  // 息止めはスプリントキーと共有。覗き込み中のみ参照する(ADS中はスプリント不可)
  holdBreath: ['ShiftLeft'],
  scoreboard: ['Tab'],
};

// 右スティックの基準角速度(rad/s)。sens 2.5 で約150°/s
const GP_LOOK_RATE = (60 * Math.PI) / 180;

// トラックパッドは慣性で1秒ほどホイール入力が流れ続けるので、途切れるまでを1操作にまとめる
const WHEEL_GAP_MS = 150;

// 試合中でもブラウザに渡すキー(再読み込み・全画面・開発者ツール)
const BROWSER_KEYS: ReadonlySet<string> = new Set(['F5', 'F11', 'F12']);

// 一部ブラウザの型に playEffect が無いため最小形で受ける
interface HapticActuatorLike {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
}

// メニュー(トップページ含む)をコントローラだけで操作するためのUIナビ信号(エッジ/リピート)
export interface UiNav {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  confirm: boolean; // ×
  back: boolean; // ○
  tabPrev: boolean; // L1
  tabNext: boolean; // R1
}

const NO_NAV: UiNav = {
  up: false,
  down: false,
  left: false,
  right: false,
  confirm: false,
  back: false,
  tabPrev: false,
  tabNext: false,
};

export class Input {
  mouseDX = 0;
  mouseDY = 0;
  wheelDelta = 0;

  // ── ゲームパッド(公開): match が毎フレーム読む ──
  gpMoveX = 0; // 左スティック横(-1..1)
  gpMoveZ = 0; // 左スティック前後(前=+)
  gpYawBase = 0; // 右スティック由来の素のヨー角速度*dt(rad)
  gpPitchBase = 0; // 同ピッチ(invert/adsは frame 側で適用)
  gpLookMag = 0; // 右スティック量(0..1, エイムアシスト判定)
  lastDevice: 'keyboard' | 'gamepad' = 'keyboard';

  private readonly down = new Set<string>();
  private readonly pressed = new Set<string>();
  private readonly released = new Set<string>();
  private readonly mouseDown = [false, false, false];
  private readonly mousePressed = [false, false, false];
  private bindings = DEFAULT_BINDINGS;
  private lastWheelMs = -Infinity;

  // ── ゲームパッド(内部) ──
  private gpBindings: GamepadBindings = BO3_DEFAULT;
  private readonly gpActive = new Set<Action>(); // 押下中(毎ポーリング再構築)
  private readonly gpPressed = new Set<Action>(); // 立ち上がり(蓄積・読取で消費)
  private readonly gpReleased = new Set<Action>(); // 立ち下がり(蓄積・読取で消費)
  private readonly gpPrevPad = new Map<PadAction, boolean>();
  private readonly gpPrevButtons: boolean[] = [];
  private gpFire = false;
  private gpAds = false;
  private gpAdsPressed = false;
  private gpPrevPause = false;
  private gpPausePressed = false;
  private vibrationEnabled = true; // 設定で切替。false なら vibrate() は無音
  private rebindCb: ((b: GamepadBinding) => void) | null = null;

  // ── UIナビ(メニューのコントローラ操作) ──
  private readonly navHeld: Record<string, number> = {};
  private navConfirmPrev = false;
  private navBackPrev = false;
  private navTabLPrev = false;
  private navTabRPrev = false;
  private uiNav: UiNav = { ...NO_NAV };

  attach(target: HTMLElement): void {
    window.addEventListener('keydown', (e) => {
      this.lastDevice = 'keyboard';
      // 試合中は Ctrl+D や Ctrl+S などのブラウザ操作を起こさせない。
      // メニュー表示中(ロック外)は文字入力とTabによるフォーカス移動を妨げない
      if (
        this.locked &&
        !e.metaKey &&
        !BROWSER_KEYS.has(e.code) &&
        (e.ctrlKey || Object.values(this.bindings).some((codes) => codes.includes(e.code)))
      ) {
        e.preventDefault();
      }
      this.down.add(e.code);
      if (!e.repeat) this.pressed.add(e.code);
    });
    // ロック状態の切替をまたいで単発入力を持ち越さない。
    // メニューで押したキーやクリックが復帰直後に発火するのを防ぐ。
    // 押しっぱなしのキーはkeyupで自然に消えるためdownは消さない。
    document.addEventListener('pointerlockchange', () => this.flushEdges());
    window.addEventListener('keyup', (e) => {
      if (this.down.delete(e.code)) this.released.add(e.code);
      // macOS は Cmd を押している間に離したキーの keyup を送らない。押したままのキーは繰り返しの入力で戻る
      if (e.code === 'MetaLeft' || e.code === 'MetaRight') this.down.clear();
    });
    window.addEventListener('blur', () => {
      this.down.clear();
      for (let i = 0; i < 3; i += 1) this.mouseDown[i] = this.mousePressed[i] = false;
    });
    // ロックしていないクリック(メニューの操作)でも、パッドからマウスへ持ち替えたと分かるようにする
    window.addEventListener('mousedown', () => {
      this.lastDevice = 'keyboard';
    });
    target.addEventListener('mousedown', (e) => {
      if (!this.locked) return;
      this.lastDevice = 'keyboard';
      this.mouseDown[e.button] = true;
      this.mousePressed[e.button] = true;
    });
    window.addEventListener('mouseup', (e) => {
      this.mouseDown[e.button] = false;
      // 横のボタンは離した時にブラウザの「戻る」「進む」になり、試合ごとページを離れてしまう
      if (e.button === 3 || e.button === 4) e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaY === 0) return;
        // メニューで始まった慣性が試合へ流れ込むことがあるので、ロック外の入力でも時刻は進める
        const flowing = e.timeStamp - this.lastWheelMs < WHEEL_GAP_MS;
        this.lastWheelMs = e.timeStamp;
        if (this.locked && !flowing) this.wheelDelta += Math.sign(e.deltaY);
      },
      { passive: true },
    );
    target.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get locked(): boolean {
    return document.pointerLockElement !== null;
  }

  requestLock(target: HTMLElement): void {
    if (this.locked) return;
    // 拒否は pointerlockerror で扱う。Promise を返すブラウザで未処理の拒否を出さない
    const pending = target.requestPointerLock() as unknown as Promise<void> | undefined;
    pending?.catch(() => undefined);
  }

  exitLock(): void {
    if (this.locked) document.exitPointerLock();
  }

  onLockChange(handler: (locked: boolean) => void): void {
    document.addEventListener('pointerlockchange', () => handler(this.locked));
  }

  isDown(action: Action): boolean {
    return this.bindings[action].some((code) => this.down.has(code)) || this.gpActive.has(action);
  }

  // 読み取りと同時に消費する。固定タイムステップ側で取りこぼしなく拾うため、
  // フレーム境界では消さない。
  wasPressed(action: Action): boolean {
    let hit = false;
    for (const code of this.bindings[action]) {
      if (this.pressed.delete(code)) hit = true;
    }
    if (this.gpPressed.delete(action)) hit = true;
    return hit;
  }

  // キーを離した立ち下がり。読み取りと同時に消費する
  wasReleased(action: Action): boolean {
    let hit = false;
    for (const code of this.bindings[action]) {
      if (this.released.delete(code)) hit = true;
    }
    if (this.gpReleased.delete(action)) hit = true;
    return hit;
  }

  consumeWheel(): number {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  // 固定更新の合間に押して離した短いクリックも1回ぶん拾う
  fireDown(): boolean {
    return (this.mouseDown[0] ?? false) || (this.mousePressed[0] ?? false) || this.gpFire;
  }

  adsDown(): boolean {
    return (this.mouseDown[2] ?? false) || this.gpAds;
  }

  // 右クリック/L2 の立ち上がり。読み取りと同時に消費する
  adsPressed(): boolean {
    if (this.mousePressed[2]) {
      this.mousePressed[2] = false;
      return true;
    }
    if (this.gpAdsPressed) {
      this.gpAdsPressed = false;
      return true;
    }
    return false;
  }

  // 描画フレーム末に呼ぶ。マウス相対量のみリセットする
  // (高リフレッシュ画面には固定更新の無いフレームがあるので、押下はここで消さない)
  endFrame(): void {
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  // 固定更新を1回実行した直後に呼ぶ。その回で読まれなかった押下は捨てる
  // (ゲージ不足や死亡中に押したキーが、後になって発動しないように)
  endTick(): void {
    this.pressed.clear();
    this.released.clear();
    this.mousePressed.fill(false);
    this.wheelDelta = 0;
    this.gpPressed.clear();
    this.gpReleased.clear();
    this.gpAdsPressed = false;
  }

  // 試合へ戻る時に、メニューや一時停止の間の単発入力を持ち越さない。
  // 押しっぱなし(down/gpActive)は残すので、歩きながらの復帰はそのまま
  flushEdges(): void {
    this.endTick();
    this.endFrame();
  }

  // ── ゲームパッド ──────────────────────────────────────────────
  setGamepadBindings(b: GamepadBindings): void {
    this.gpBindings = b;
  }

  // 次に押されたボタンを1つ捕捉してコールバックする(リバインドUI用)。捕捉中はゲームプレイへ流さない
  captureNextButton(cb: (b: GamepadBinding) => void): void {
    this.rebindCb = cb;
  }

  cancelCapture(): void {
    this.rebindCb = null;
  }

  // Options(一時停止)の立ち上がりを消費する
  consumePausePressed(): boolean {
    const v = this.gpPausePressed;
    this.gpPausePressed = false;
    return v;
  }

  // 振動の有効/無効。設定変更時に main から伝える
  setVibration(enabled: boolean): void {
    this.vibrationEnabled = enabled;
  }

  // 対応環境のみ振動。設定offや非対応は無害に無視
  vibrate(durationMs: number, weak: number, strong: number): void {
    if (!this.vibrationEnabled) return;
    const pad = this.primaryGamepad();
    const act = pad?.vibrationActuator as HapticActuatorLike | undefined;
    if (act?.playEffect) {
      void act
        .playEffect('dual-rumble', {
          duration: durationMs,
          weakMagnitude: weak,
          strongMagnitude: strong,
        })
        .catch(() => undefined);
    }
  }

  private primaryGamepad(): Gamepad | null {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    // 'standard' マッピングを最優先。ただし一部ブラウザ/接続(Bluetoothや一部のFF/Safari)は
    // DualShock を 'standard' と報告しないことがあるため、無ければ最初の接続パッドを最善努力で
    // 採用する。DS4/DualSense はスティック/ボタンの並びが標準と一致するため実用上動作する。
    let fallback: Gamepad | null = null;
    for (const p of pads) {
      if (!p) continue;
      if (p.mapping === 'standard') return p;
      if (!fallback) fallback = p;
    }
    return fallback;
  }

  private bindingActive(gp: Gamepad, b: GamepadBinding): boolean {
    if (b.kind === 'button') return gp.buttons[b.index]?.pressed ?? false;
    return (gp.buttons[b.index]?.value ?? 0) >= b.threshold;
  }

  private neutralizeGamepad(): void {
    this.gpMoveX = 0;
    this.gpMoveZ = 0;
    this.gpYawBase = 0;
    this.gpPitchBase = 0;
    this.gpLookMag = 0;
    this.gpFire = false;
    this.gpAds = false;
    this.gpActive.clear();
    // 切断時に立ち上がり/下がりが残って復帰後に暴発しないようエッジも消す
    this.gpPressed.clear();
    this.gpReleased.clear();
    this.gpAdsPressed = false;
    this.clearUiNav();
  }

  // 毎フレーム1回ポーリングして状態を更新する(GameLoop.preTick から呼ぶ)
  pollGamepad(dt: number, cfg: GamepadCfg): void {
    const gp = this.primaryGamepad();
    if (!gp) {
      this.neutralizeGamepad();
      return;
    }

    // リバインド捕捉中: 最初に押されたボタンを拾い、ゲームプレイへは流さない
    if (this.rebindCb) {
      for (let i = 0; i < gp.buttons.length; i += 1) {
        // OPTIONS(一時停止予約)と PS は割り当て対象外。捕捉しても二重機能になるため飛ばす
        if (i === GP.OPTIONS || i === GP.PS) continue;
        const cur = gp.buttons[i]?.pressed ?? false;
        if (cur && !(this.gpPrevButtons[i] ?? false)) {
          const binding: GamepadBinding =
            i === GP.L2 || i === GP.R2
              ? { kind: 'trigger', index: i, threshold: i === GP.R2 ? TRIGGER_FIRE : TRIGGER_ADS }
              : { kind: 'button', index: i };
          this.rebindCb(binding);
          this.rebindCb = null;
          break;
        }
      }
      this.clearUiNav();
      this.snapshotButtons(gp);
      return;
    }

    // 軸がNaN/非有限を返すドライバがあり、そのままだと moveInput→velY が汚染されて
    // 「全く動けない」フリーズになる。必ず有限値へ丸める。
    const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
    const lax = fin(gp.axes[AX.LX] ?? 0);
    const lay = fin(gp.axes[AX.LY] ?? 0);
    // 左スティック → 移動(スケール付きradialデッドゾーン + 応答カーブ)
    const ld = scaledRadialDeadzone(lax, lay, cfg.deadzone);
    this.gpMoveX = fin(applyCurve(ld.x, cfg.curve, cfg.exp));
    this.gpMoveZ = -fin(applyCurve(ld.y, cfg.curve, cfg.exp)); // 上=前進=+

    // 右スティック → 視点(符号/感度/反転/ADS減速は match.frame で適用)
    const rd = scaledRadialDeadzone(
      fin(gp.axes[AX.RX] ?? 0),
      fin(gp.axes[AX.RY] ?? 0),
      cfg.deadzone,
    );
    const cx = fin(applyCurve(rd.x, cfg.curve, cfg.exp));
    const cy = fin(applyCurve(rd.y, cfg.curve, cfg.exp));
    this.gpLookMag = Math.hypot(cx, cy);
    this.gpYawBase = cx * cfg.sensX * GP_LOOK_RATE * dt;
    this.gpPitchBase = cy * cfg.sensY * GP_LOOK_RATE * dt;

    let anyInput = this.gpLookMag > 0 || Math.hypot(this.gpMoveX, this.gpMoveZ) > 0;

    // デジタル/トリガー → アクション束ね
    this.gpActive.clear();
    for (const key of Object.keys(this.gpBindings) as PadAction[]) {
      let active = false;
      for (const b of this.gpBindings[key]) {
        if (this.bindingActive(gp, b)) {
          active = true;
          break;
        }
      }
      const prev = this.gpPrevPad.get(key) ?? false;
      if (active) anyInput = true;
      this.applyPadAction(key, active, prev);
      this.gpPrevPad.set(key, active);
    }

    // Options(一時停止)はバインド対象外として個別に
    const opt = gp.buttons[GP.OPTIONS]?.pressed ?? false;
    if (opt && !this.gpPrevPause) this.gpPausePressed = true;
    this.gpPrevPause = opt;
    if (opt) anyInput = true;

    this.computeUiNav(gp, dt);
    this.snapshotButtons(gp);
    if (anyInput) this.lastDevice = 'gamepad';
  }

  // メニュー操作用のナビ信号を計算する(D-pad/左スティック=方向, ×=決定, ○=戻る, L1/R1=タブ)。
  // 方向は初回押下で即発火し、長押しで一定間隔リピートする。
  private computeUiNav(gp: Gamepad, dt: number): void {
    const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
    const lx = fin(gp.axes[AX.LX] ?? 0);
    const ly = fin(gp.axes[AX.LY] ?? 0);
    const dz = 0.55;
    const up = (gp.buttons[GP.DUP]?.pressed ?? false) || ly < -dz;
    const down = (gp.buttons[GP.DDOWN]?.pressed ?? false) || ly > dz;
    const left = (gp.buttons[GP.DLEFT]?.pressed ?? false) || lx < -dz;
    const right = (gp.buttons[GP.DRIGHT]?.pressed ?? false) || lx > dz;
    const confirm = gp.buttons[GP.CROSS]?.pressed ?? false;
    const back = gp.buttons[GP.CIRCLE]?.pressed ?? false;
    const tabPrev = gp.buttons[GP.L1]?.pressed ?? false;
    const tabNext = gp.buttons[GP.R1]?.pressed ?? false;
    this.uiNav = {
      up: this.navStep('up', up, dt),
      down: this.navStep('down', down, dt),
      left: this.navStep('left', left, dt),
      right: this.navStep('right', right, dt),
      confirm: confirm && !this.navConfirmPrev,
      back: back && !this.navBackPrev,
      tabPrev: tabPrev && !this.navTabLPrev,
      tabNext: tabNext && !this.navTabRPrev,
    };
    this.navConfirmPrev = confirm;
    this.navBackPrev = back;
    this.navTabLPrev = tabPrev;
    this.navTabRPrev = tabNext;
  }

  // 方向入力のエッジ+オートリピート。初回true→DELAY後にRATE間隔でtrue。
  private navStep(dir: string, held: boolean, dt: number): boolean {
    const prev = this.navHeld[dir] ?? 0;
    if (!held) {
      this.navHeld[dir] = 0;
      return false;
    }
    const now = prev + dt;
    this.navHeld[dir] = now;
    if (prev === 0) return true;
    const DELAY = 0.42;
    const RATE = 0.12;
    if (prev < DELAY) return false;
    return Math.floor((prev - DELAY) / RATE) !== Math.floor((now - DELAY) / RATE);
  }

  private clearUiNav(): void {
    this.uiNav = { ...NO_NAV };
    for (const k of Object.keys(this.navHeld)) this.navHeld[k] = 0;
    this.navConfirmPrev = false;
    this.navBackPrev = false;
    this.navTabLPrev = false;
    this.navTabRPrev = false;
  }

  // メニュー側が毎フレーム読む。読み取りで消費して二重発火を防ぐ。
  consumeUiNav(): UiNav {
    const n = this.uiNav;
    this.uiNav = { ...NO_NAV };
    return n;
  }

  private applyPadAction(action: PadAction, active: boolean, prev: boolean): void {
    if (action === 'fire') {
      this.gpFire = active;
      return;
    }
    if (action === 'ads') {
      if (active && !prev) this.gpAdsPressed = true;
      this.gpAds = active;
      return;
    }
    if (action === 'weaponswitch') {
      if (active && !prev) this.wheelDelta += 1; // 武器巡回をホイール経路へ注入
      return;
    }
    const a = action as Action;
    if (active) this.gpActive.add(a);
    if (active && !prev) this.gpPressed.add(a);
    if (!active && prev) this.gpReleased.add(a);
  }

  private snapshotButtons(gp: Gamepad): void {
    for (let i = 0; i < gp.buttons.length; i += 1) {
      this.gpPrevButtons[i] = gp.buttons[i]?.pressed ?? false;
    }
  }
}
