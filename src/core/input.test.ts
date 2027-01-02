import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gamepadCfg, GP } from './gamepad';
import { Input } from './input';
import { DEFAULT_SETTINGS } from './settings';

function fire(target: EventTarget, type: string, props: Record<string, unknown> = {}): Event {
  const event = new Event(type, { cancelable: true });
  for (const [key, value] of Object.entries(props)) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
  return event;
}

let win: EventTarget;
let doc: EventTarget & { pointerLockElement: object | null };
let canvas: EventTarget;
let input: Input;
const pad = {
  mapping: 'standard',
  axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
};
const press = (index: number, on: boolean): void => {
  pad.buttons[index] = { pressed: on, value: on ? 1 : 0 };
  input.pollGamepad(1 / 60, gamepadCfg(DEFAULT_SETTINGS));
};

beforeEach(() => {
  win = new EventTarget();
  doc = Object.assign(new EventTarget(), { pointerLockElement: {} });
  canvas = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  input = new Input();
  input.attach(canvas as unknown as HTMLElement);
});
afterEach(() => vi.unstubAllGlobals());

describe('押しっぱなしのキー', () => {
  it('Cmd を押している間に離したキーが残らない', () => {
    fire(win, 'keydown', { code: 'KeyW' });
    fire(win, 'keydown', { code: 'MetaLeft' });
    // macOS は、ここで離した W の keyup を送ってこない
    fire(win, 'keyup', { code: 'MetaLeft' });
    expect(input.isDown('forward')).toBe(false);
  });

  it('Cmd に触れただけで、まだ押しているキーは繰り返しの入力で戻る', () => {
    fire(win, 'keydown', { code: 'KeyW' });
    input.endTick();
    fire(win, 'keydown', { code: 'MetaLeft' });
    fire(win, 'keyup', { code: 'MetaLeft' });
    fire(win, 'keydown', { code: 'KeyW', repeat: true });
    expect(input.isDown('forward')).toBe(true);
    expect(input.wasPressed('forward')).toBe(false);
  });
});

describe('Input の単発入力', () => {
  it('固定更新で読まれなかった押下は endTick の後に残らない', () => {
    fire(win, 'keydown', { code: 'KeyF' });
    input.endTick();
    expect(input.wasPressed('ultimate')).toBe(false);
    expect(input.isDown('ultimate')).toBe(true);
  });

  it('固定更新の無い描画フレーム(endFrame だけ)では右クリックが残る', () => {
    fire(canvas, 'mousedown', { button: 2 });
    input.endFrame();
    input.endFrame();
    expect(input.adsPressed()).toBe(true);
  });

  it('固定更新の合間に押して離した左クリックも1回ぶん撃てる', () => {
    fire(canvas, 'mousedown', { button: 0 });
    fire(win, 'mouseup', { button: 0 });
    input.endFrame();
    expect(input.fireDown()).toBe(true);
    input.endTick();
    expect(input.fireDown()).toBe(false);
  });

  it('flushEdges はメニュー中に押したパッドのボタンを捨て、押しっぱなしは残す', () => {
    press(GP.R1, true);
    press(GP.R1, false);
    press(GP.CIRCLE, true);
    input.flushEdges();
    expect(input.wasPressed('grenade')).toBe(false);
    expect(input.wasReleased('grenade')).toBe(false);
    expect(input.isDown('crouch')).toBe(true);
    press(GP.CIRCLE, false);
  });
});

describe('Input のホイール', () => {
  it('続けて流れてくる入力は1回、間が空けば次の1回', () => {
    for (let i = 0; i < 20; i += 1) fire(win, 'wheel', { deltaY: 40, timeStamp: 1000 + i * 16 });
    expect(input.consumeWheel()).toBe(1);
    fire(win, 'wheel', { deltaY: 100, timeStamp: 2000 });
    fire(win, 'wheel', { deltaY: 100, timeStamp: 2300 });
    expect(input.consumeWheel()).toBe(2);
  });

  it('メニューから流れ込んだ慣性では持ち替えない', () => {
    doc.pointerLockElement = null;
    fire(win, 'wheel', { deltaY: 40, timeStamp: 1000 });
    doc.pointerLockElement = {};
    fire(win, 'wheel', { deltaY: 30, timeStamp: 1016 });
    expect(input.consumeWheel()).toBe(0);
  });

  it('パッドの武器切替は間引かない', () => {
    for (let i = 0; i < 2; i += 1) {
      press(GP.TRIANGLE, true);
      press(GP.TRIANGLE, false);
    }
    expect(input.consumeWheel()).toBe(2);
  });
});

describe('Input のブラウザ操作の抑止', () => {
  const prevented = (code: string, props: Record<string, unknown> = {}): boolean =>
    fire(win, 'keydown', { code, ...props }).defaultPrevented;

  it('試合中は Ctrl を含む操作を止める', () => {
    for (const code of ['KeyD', 'KeyS', 'KeyW', 'KeyR', 'KeyF']) {
      expect(prevented(code, { ctrlKey: true }), code).toBe(true);
    }
    expect(prevented('Tab')).toBe(true);
  });

  it('再読み込みや Meta の組み合わせは残す', () => {
    expect(prevented('F5', { ctrlKey: true })).toBe(false);
    expect(prevented('F12')).toBe(false);
    expect(prevented('KeyR', { metaKey: true })).toBe(false);
  });

  it('ロックしていない間(メニュー)は何も止めない', () => {
    doc.pointerLockElement = null;
    expect(prevented('KeyD', { ctrlKey: true })).toBe(false);
    expect(prevented('Tab')).toBe(false);
  });

  it('マウスを押せばパッド扱いをやめる', () => {
    press(GP.CROSS, true);
    press(GP.CROSS, false);
    expect(input.lastDevice).toBe('gamepad');
    fire(win, 'mousedown', { button: 0 });
    expect(input.lastDevice).toBe('keyboard');
  });
});
