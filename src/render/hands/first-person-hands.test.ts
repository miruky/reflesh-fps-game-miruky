import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import { WEAPON_DEFS, type WeaponDef } from '../../game/weapons';
import { buildGunBody } from '../viewmodel';
import { FirstPersonHands, planHands, type HandFrame, type HandPlan } from './first-person-hands';
import { POSE_SIZE, handCapsules, measureSolids, solidDistance, type HandSide } from './hand-model';
import { getHandGeometry, releaseHandResources } from './hand-mesh';
import { KEY_SIZE, sampleTrack, type HandKey, type TrackKey } from './hand-rig';

interface Case { readonly id: string; readonly def: WeaponDef; readonly gun: THREE.Object3D; readonly plan: HandPlan }

const CASES: readonly Case[] = Object.values(WEAPON_DEFS).map((def) => {
  const { gun } = buildGunBody(def);
  return { id: def.id, def, gun, plan: planHands(def, gun, def.shape ?? 'rifle') };
});
const caseOf = (id: string): Case => CASES.find((c) => c.id === id)!;
const timelines = (c: Case) => [c.plan.tactical, c.plan.empty].flatMap((t) => (t ? [t] : []));
const IDLE: HandFrame = { reloadRatio: null, reloadEmpty: false, trigger: 0, bowDraw: 0 };
const WHOLE = new THREE.Box3(new THREE.Vector3(-0.4, -0.6, -1.4), new THREE.Vector3(0.4, 0.5, 0.6));

afterAll(() => releaseHandResources());

/** 手の各節の表面から銃の表面までの距離。負は食い込み。 */
function clearances(c: Case, side: HandSide, key: HandKey): number[] {
  const solids = measureSolids(c.gun, WHOLE, { cell: 0.006 });
  return handCapsules(side, key).slice(0, 19).map(({ a, b, r }) => {
    let best = 9;
    for (let i = 0; i <= 4; i += 1) {
      const p = a.clone().lerp(b, i / 4);
      best = Math.min(best, solidDistance(solids, p.x, p.y, p.z) - r);
    }
    return best;
  });
}

describe('銃を握る手', () => {
  it('全武器で左右の手の置き方が有限値になる', () => {
    for (const { id, plan } of CASES) {
      for (const key of [plan.hands.left, plan.hands.right]) {
        expect([...key.p.toArray(), ...key.q.toArray(), ...key.elbow.toArray()].every(Number.isFinite), id).toBe(true);
        expect(key.pose, id).toHaveLength(POSE_SIZE);
        expect(key.pose.every(Number.isFinite), id).toBe(true);
        expect(key.q.length(), id).toBeCloseTo(1, 4);
      }
    }
  });

  it('全銃器で、右手も左手も指の節が3つ以上銃の表面に触れる', () => {
    for (const c of CASES) {
      if (!c.plan.hands.trigger) continue;
      for (const [side, key] of [[1, c.plan.hands.right], [-1, c.plan.hands.left]] as const) {
        const touching = clearances(c, side, key).filter((d) => d < 0.006).length;
        expect(touching, `${c.id}:${side < 0 ? 'left' : 'right'}`).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('引き金のある武器だけ、人差し指を引き金に掛ける', () => {
    const noTrigger = new Set(['fists', 'lightning-staff', 'bow-japanese', 'war-fan', 'shuriken-hand']);
    for (const { id, def, plan } of CASES) expect(plan.hands.trigger, id).toBe(!noTrigger.has(def.shape ?? ''));
  });

  it('形は左右で1つずつだけ作り、右手は左手の鏡像になる', () => {
    const left = getHandGeometry(-1).geometry;
    const right = getHandGeometry(1).geometry;
    expect(getHandGeometry(-1).geometry).toBe(left);
    const a = left.getAttribute('position');
    const b = right.getAttribute('position');
    expect(b.count).toBe(a.count);
    for (let i = 0; i < a.count; i += 97) expect(b.getX(i)).toBe(-a.getX(i));
    // 両手で毎フレーム描くので、上限を決めて増えすぎを防ぐ
    expect(left.getIndex()!.count / 3).toBeLessThan(36_000);
    const weight = left.getAttribute('skinWeight');
    for (let i = 0; i < weight.count; i += 53) {
      expect(weight.getX(i) + weight.getY(i) + weight.getZ(i) + weight.getW(i)).toBeCloseTo(1, 3);
    }
  });
});

describe('リロードの段取り', () => {
  const edges = (keys: readonly TrackKey[]) => [sampleTrack(keys, 0, []), sampleTrack(keys, 1, [])] as const;

  it('撃つ武器はすべて、通常と空の両方のリロードを持つ', () => {
    for (const { id, def, plan } of CASES) {
      if (def.shape === 'fists') continue;
      expect(plan.tactical, id).not.toBeNull();
      expect(plan.empty, id).not.toBeNull();
    }
  });

  it('手は構えから始まり構えへ戻る。銃の傾きも0へ戻る', () => {
    for (const c of CASES) {
      const rest = { left: c.plan.hands.left, right: c.plan.hands.right };
      for (const t of timelines(c)) {
        for (const [keys, key] of [[t.left, rest.left], [t.right, rest.right]] as const) {
          if (!keys) continue;
          for (const edge of edges(keys)) {
            expect(edge, c.id).toHaveLength(KEY_SIZE);
            expect(new THREE.Vector3(edge[0], edge[1], edge[2]).distanceTo(key.p), c.id).toBeLessThan(1e-6);
          }
        }
        for (const edge of edges(t.gun)) expect(Math.max(...edge.map(Math.abs)), c.id).toBeLessThan(1e-9);
        for (const part of t.parts) {
          for (const edge of edges(part.keys)) expect(Math.abs(edge[0]!), `${c.id}:${part.part}`).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('時刻は昇順で、手は1コマで飛ばない', () => {
    for (const c of CASES) {
      const seconds = Math.max(0.8, c.def.reloadTacticalMs / 1000);
      const step = 1 / (seconds * 60);
      for (const t of timelines(c)) {
        for (const keys of [t.left, t.right]) {
          if (!keys) continue;
          for (let i = 1; i < keys.length; i += 1) expect(keys[i]!.t, c.id).toBeGreaterThan(keys[i - 1]!.t);
          const at = (u: number): THREE.Vector3 => new THREE.Vector3().fromArray(sampleTrack(keys, u, []));
          let before = at(0);
          for (let u = step; u <= 1; u += step) {
            const now = at(u);
            expect(now.distanceTo(before), `${c.id}@${u.toFixed(2)}`).toBeLessThan(0.16);
            before = now;
          }
        }
      }
    }
  });

  it('弾は装弾が確定する65%より前に収まり、音の時刻は順番どおり並ぶ', () => {
    for (const c of CASES) {
      for (const t of timelines(c)) {
        const inserted = t.cues.filter((cue) => cue.kind === 'in');
        for (const cue of inserted) expect(cue.at, c.id).toBeLessThanOrEqual(0.65);
        for (const cue of t.cues) { expect(cue.at, c.id).toBeGreaterThanOrEqual(0); expect(cue.at, c.id).toBeLessThan(1); }
        expect([...t.cues].sort((a, b) => a.at - b.at), c.id).toEqual([...t.cues]);
      }
    }
  });
});

describe('FirstPersonHands', () => {
  const run = (hands: FirstPersonHands, frames: number, frame: HandFrame): void => {
    for (let i = 0; i < frames; i += 1) hands.update(1 / 60, frame);
  };
  const equipped = (id: string) => {
    const c = caseOf(id);
    const hands = new FirstPersonHands();
    hands.equip(c.plan, c.gun);
    return { ...c, hands };
  };

  it('通常の弾倉交換では弾倉が手と一緒に抜け、終わると元の位置へ戻る', () => {
    const { hands, gun } = equipped('kaede-ar');
    const magazine = gun.getObjectByName('vm:magazine')!;
    let farthest = 0;
    for (let i = 0; i <= 120; i += 1) {
      hands.update(1 / 60, { ...IDLE, reloadRatio: i / 120 });
      farthest = Math.max(farthest, magazine.position.length());
    }
    expect(farthest).toBeGreaterThan(0.15);
    hands.update(1 / 60, { ...IDLE, reloadRatio: 1 });
    expect(magazine.position.length()).toBeLessThan(1e-6);
    run(hands, 30, IDLE);
    expect(hands.left.mesh.position.distanceTo(caseOf('kaede-ar').plan.hands.left.p)).toBeLessThan(1e-6);
    hands.dispose();
  });

  it('投げ物を構えると左手が銃を離れて手に持ち、投げ終えると銃へ戻る', () => {
    const { hands, plan } = equipped('kaede-ar');
    const rest = plan.hands.left.p;
    run(hands, 30, { ...IDLE, throwing: 'frag' });
    const held = hands.left.mesh.position.clone();
    expect(held.distanceTo(rest)).toBeGreaterThan(0.25);
    const bomb = plan.leftParent.children.find((o) => o instanceof THREE.Mesh && o !== hands.left.mesh && o.scale.x === 0.68)!;
    expect(bomb.visible).toBe(true);
    expect(bomb.position.distanceTo(held)).toBeLessThan(0.2);
    hands.toss();
    expect(bomb.visible).toBe(false);
    run(hands, 5, IDLE);
    expect(hands.left.mesh.position.z).toBeLessThan(held.z - 0.1);
    run(hands, 45, IDLE);
    expect(hands.left.mesh.position.distanceTo(rest)).toBeLessThan(1e-6);
    hands.dispose();
  });

  it('弾倉を掴んでいる間、手と弾倉の相対位置は変わらない', () => {
    const { hands, gun, plan } = equipped('tobikuma-ar');
    const magazine = gun.getObjectByName('vm:magazine')!;
    const carry = plan.tactical!.carries.find((c) => c.what === 'magazine')!;
    const relative = (): THREE.Vector3 => magazine.position.clone().sub(hands.left.mesh.position)
      .applyQuaternion(hands.left.mesh.quaternion.clone().invert());
    hands.update(1 / 60, { ...IDLE, reloadRatio: carry.from });
    const first = relative();
    for (let i = 1; i <= 20; i += 1) {
      hands.update(1 / 60, { ...IDLE, reloadRatio: carry.from + ((carry.to - carry.from) * i) / 20 });
      expect(relative().distanceTo(first)).toBeLessThan(1e-5);
    }
    hands.dispose();
  });

  it('途中で中断しても、手・弾倉・銃の傾きが短時間で滑らかに戻る', () => {
    const { hands, gun, plan } = equipped('kaede-ar');
    const magazine = gun.getObjectByName('vm:magazine')!;
    hands.update(1 / 60, { ...IDLE, reloadRatio: 0.3 });
    const held = hands.left.mesh.position.clone();
    hands.update(1 / 240, IDLE);
    expect(hands.left.mesh.position.distanceTo(held)).toBeLessThan(0.05);
    run(hands, 15, IDLE);
    expect(hands.left.mesh.position.distanceTo(plan.hands.left.p)).toBeLessThan(1e-6);
    expect(magazine.position.length()).toBeLessThan(1e-6);
    expect(hands.gunOffset.every((n) => n === 0)).toBe(true);
    hands.dispose();
  });

  it('構える動きは全武器で、下から始まり、途切れずに、普段の持ち方で終わる', () => {
    for (const c of CASES) {
      const plan = c.plan.ready;
      if (!plan) continue;
      const hands = new FirstPersonHands();
      hands.equip(c.plan, c.gun);
      hands.ready();
      hands.update(1e-4, IDLE);
      const first = [...hands.gunOffset];
      expect(first[1], c.id).toBeLessThan(-0.2);
      let before = first;
      const frames = Math.ceil((plan.seconds + 0.2) * 240);
      for (let i = 0; i < frames; i += 1) {
        hands.update(1 / 240, IDLE);
        const now = [...hands.gunOffset];
        // 240Hz の1コマで飛ばない(位置 3cm、角度 0.09rad まで)
        now.forEach((v, k) => expect(Math.abs(v - before[k]!), `${c.id} ${i}`).toBeLessThan(k < 3 ? 0.03 : 0.09));
        before = now;
      }
      expect(hands.readying, c.id).toBe(false);
      expect(before.every((v) => Math.abs(v) < 1e-6), c.id).toBe(true);
      hands.dispose();
    }
  });

  it('構えの途中で撃つと、すぐに普段の持ち方へ戻り、槓桿も閉じる', () => {
    const { hands, gun, plan } = equipped('kaede-ar');
    hands.ready();
    run(hands, Math.round(plan.ready!.seconds * 60 * 0.5), IDLE);
    expect(hands.readying).toBe(true);
    hands.fire(0.1);
    expect(hands.readying).toBe(false);
    run(hands, 30, IDLE);
    expect(hands.gunOffset.every((n) => Math.abs(n) < 1e-6)).toBe(true);
    expect(hands.left.mesh.position.distanceTo(plan.hands.left.p)).toBeLessThan(1e-5);
    expect(gun.getObjectByName('vm:magazine')!.position.length()).toBeLessThan(1e-6);
    hands.dispose();
  });

  it('リロード中に武器を替えても、前の銃の弾倉も小物も残らない', () => {
    const { hands, gun } = equipped('kaede-ar');
    hands.update(1 / 60, { ...IDLE, reloadRatio: 0.3 });
    const other = caseOf('hiiragi-sg');
    hands.equip(other.plan, other.gun);
    expect(gun.getObjectByName('vm:magazine')!.position.length()).toBe(0);
    expect(gun.getObjectByName('vm:leftHand')).toBeUndefined();
    hands.update(1 / 60, { ...IDLE, reloadRatio: 0.24, reloadEmpty: true });
    hands.update(1 / 60, IDLE);
    const visible: string[] = [];
    other.gun.traverse((n) => { if (n.name.startsWith('vm:prop') && n.visible) visible.push(n.name); });
    expect(visible).toEqual([]);
    hands.dispose();
  });

  it('ボルト式は撃つたびに右手で槓桿を引き、次弾までに握りへ戻る', () => {
    const { hands, plan } = equipped('raicho-sniper');
    hands.fire(1.2);
    let pulled = 0;
    for (let i = 0; i < 72; i += 1) {
      hands.update(1 / 60, IDLE);
      pulled = Math.max(pulled, hands.charge ?? 0);
    }
    expect(pulled).toBeGreaterThan(0.02);
    expect(hands.charge).toBeNull();
    expect(hands.right.mesh.position.distanceTo(plan.hands.right.p)).toBeLessThan(1e-6);
    hands.dispose();
  });

  it('弓を引くと右手だけが手前へ下がる', () => {
    const { hands, plan } = equipped('gekkou-bow');
    hands.update(1 / 60, { ...IDLE, bowDraw: 1 });
    expect(hands.right.mesh.position.z).toBeGreaterThan(plan.hands.right.p.z + 0.1);
    expect(hands.left.mesh.position.distanceTo(plan.hands.left.p)).toBeLessThan(1e-6);
    hands.dispose();
  });

  it('解放は2回呼んでも落ちず、手が銃から外れる', () => {
    const { hands, gun } = equipped('suzume');
    hands.dispose();
    expect(() => hands.dispose()).not.toThrow();
    expect(gun.getObjectByName('vm:leftHand')).toBeUndefined();
    expect(gun.getObjectByName('vm:rightHand')).toBeUndefined();
  });
});

describe('着脱グリップ', () => {
  it('縦・斜めグリップを付けると、左手は銃の下ではなくグリップを握る', () => {
    const def = WEAPON_DEFS['tobikuma-ar']!;
    for (const id of ['vertical', 'angled'] as const) {
      const attached: WeaponDef = { ...def, attachmentIds: [id] };
      const { gun } = buildGunBody(attached);
      const post = gun.userData.foregripPost as THREE.Vector3;
      const { left } = planHands(attached, gun, def.shape ?? 'rifle').hands;
      const solids = measureSolids(gun, new THREE.Box3().setFromCenterAndSize(post, new THREE.Vector3(0.05, 0.08, 0.07)), { cell: 0.006 });
      const touching = handCapsules(-1, left).filter(({ a, b, r }) => {
        const p = a.clone().lerp(b, 0.5);
        return solidDistance(solids, p.x, p.y, p.z) - r < 0.006;
      });
      expect(touching.length, id).toBeGreaterThanOrEqual(5);
    }
  });
});
