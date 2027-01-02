import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WEAPON_DEFS } from '../game/weapons';
import { DARK_STROKES, KUNAI_STROKES, Swing } from './exotic-motion';
import { ViewModel } from './viewmodel';

type Pose = [number, number, number, number, number, number];
const at = (swing: Swing): Pose => swing.sample(0, [0, 0, 0, 0, 0, 0]);
const run = (swing: Swing, seconds: number): void => { for (let i = 0; i < Math.round(seconds * 480); i += 1) swing.update(1 / 480); };

describe('クナイの振り', () => {
  it('振り始めに姿勢が飛ばず、終わると構えへ戻る', () => {
    for (const stroke of [...KUNAI_STROKES, ...DARK_STROKES]) {
      const swing = new Swing();
      swing.start(stroke);
      expect(Math.hypot(...at(swing))).toBe(0);
      run(swing, 2);
      expect(swing.active).toBe(false);
      expect(Math.hypot(...at(swing))).toBe(0);
    }
  });

  it('連打しても、前の一振りの続きから次が始まる', () => {
    const swing = new Swing();
    swing.start(KUNAI_STROKES[0]!);
    run(swing, 0.125);
    const before = at(swing);
    swing.start(KUNAI_STROKES[1]!);
    at(swing).forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 6));
  });

  it('命中すると正面で止まり、空振りは奥まで流れて遅く戻る', () => {
    const miss = new Swing();
    const hit = new Swing();
    for (const s of [miss, hit]) s.start(KUNAI_STROKES[0]!);
    hit.hit();
    run(hit, 0.045);
    const held = at(hit)[0];
    run(hit, 0.03);
    expect(at(hit)[0]).toBeCloseTo(held, 3);
    run(miss, 0.1);
    expect(at(miss)[4]).toBeGreaterThan(at(hit)[4] + 0.5);
    let missS = 0.1;
    let hitS = 0.075;
    while (miss.active) { miss.update(1 / 480); missS += 1 / 480; }
    while (hit.active) { hit.update(1 / 480); hitS += 1 / 480; }
    expect(hitS).toBeLessThan(missS - 0.05);
  });
});

describe('和弓のつがえ直し', () => {
  const state = {
    adsProgress: 0, mouseDX: 0, mouseDY: 0, moveFactor: 0, grounded: true, reloadRatio: null,
    raiseRatio: 0, motionScale: 1, alive: true, scopeReveal01: 0, sprinting: false,
  };

  it('放すと矢が消え、次を撃てるまでに弦へ戻る', () => {
    const vm = new ViewModel(new THREE.PerspectiveCamera());
    const def = WEAPON_DEFS['gekkou-bow']!;
    vm.setWeapon(def);
    vm.update(1 / 60, state);
    const shaft = vm.root.getObjectByName('vm:arrowShaft')!;
    const hand = vm.root.getObjectByName('vm:rightHand')!;
    const rest = hand.position.clone();
    vm.fire(false);
    vm.update(1 / 60, state);
    expect(shaft.visible).toBe(false);
    expect(hand.position.distanceTo(rest)).toBeGreaterThan(0.1);
    for (let t = 0; t < 60 / def.rpm; t += 1 / 60) vm.update(1 / 60, state);
    expect(shaft.visible).toBe(true);
    expect(hand.position.distanceTo(rest)).toBeLessThan(1e-3);
    vm.dispose();
  });
});
