import { OPEN_POSE, lerpPose, type HandPose } from './hand-model';
import { blendKey, handTrack, movedKey, type TrackKey } from './hand-rig';
import type { WeaponHands } from './hand-grips';
import type { PartTrack, ReloadCue, ReloadTimeline } from './hand-reload';

/**
 * 出撃して最初の1回だけの構え。下から銃を起こし、槓桿やスライドを引いて放す。0=開始、1=完了。
 * 見た目だけで、撃てるかどうかには関わらない。撃つ、覗く、装填するのどれでもすぐやめられる。
 */
export interface ReadyPlan extends ReloadTimeline { readonly seconds: number }

type Six = readonly [number, number, number, number, number, number];
const ZERO: Six = [0, 0, 0, 0, 0, 0];
/** 画面の下、右へ銃口を下げた所。持ち替えの構え直しと同じ向きから上がってくる */
const LOW: Six = [0.05, -0.34, 0.02, -0.62, 0.3, 0.32];

const half = (pose: HandPose): number[] => lerpPose([], pose, OPEN_POSE, 0.55);
const gunTrack = (keys: readonly (readonly [number, Six, boolean?])[]): TrackKey[] =>
  keys.map(([t, values, flow]) => ({ t, values, flow: flow === true }));
const scalar = (keys: readonly (readonly [number, number])[]): TrackKey[] => keys.map(([t, value]) => ({ t, values: [value] }));

export function buildReadyTimeline(hands: WeaponHands, pistol: boolean): ReadyPlan {
  const still = handTrack([{ t: 0, key: hands.left }, { t: 1, key: hands.left }]);
  const { charge } = hands;

  if (hands.leftOnForend) {
    const pumped: PartTrack = { part: 'forend', keys: scalar([[0.44, 0], [0.56, 0.06], [0.62, 0.06], [0.74, 0]]) };
    return {
      seconds: 0.92, left: still, carries: [], parts: [pumped],
      gun: gunTrack([
        [0, LOW], [0.34, [-0.03, 0.05, -0.01, 0.16, 0.05, -0.2]], [0.44, [-0.03, 0.05, -0.01, 0.14, 0.05, -0.22]],
        [0.57, [-0.025, 0.035, 0.035, 0.22, 0.05, -0.19]], [0.74, [-0.02, 0.03, -0.022, 0.08, 0.03, -0.1]], [1, ZERO],
      ]),
      cues: [{ at: 0.55, kind: 'out' }, { at: 0.73, kind: 'close' }],
    };
  }

  if (hands.style === 'cylinder') {
    // 開いた回転弾倉を、手首の返しで閉じる
    return {
      seconds: 0.8, left: still, carries: [],
      parts: [{ part: 'cylinder', keys: scalar([[0, 1], [0.44, 1], [0.54, 0]]) }],
      gun: gunTrack([
        [0, LOW], [0.34, [-0.05, 0.06, -0.01, 0.24, 0.1, 0.42]], [0.44, [-0.05, 0.062, -0.01, 0.24, 0.1, 0.5]],
        [0.55, [-0.03, 0.05, -0.02, 0.12, 0.04, -0.24]], [0.7, [-0.015, 0.02, -0.01, 0.05, 0.02, -0.1]], [1, ZERO],
      ]),
      cues: [{ at: 0.54, kind: 'close' }],
    };
  }

  if (!charge) {
    // 引く物が無い武器は、少し行き過ぎて据わるだけ
    return {
      seconds: 0.62, left: still, carries: [], parts: [], cues: [],
      gun: gunTrack([[0, LOW], [0.58, [-0.012, 0.018, -0.02, 0.06, 0.02, -0.05]], [1, ZERO]]),
    };
  }

  const grab = 0.4;
  const pulled = 0.53;
  const let_ = 0.57;
  const shut = 0.63;
  const rear = movedKey(charge.key, charge.key.p, [0, 0, charge.travel]);
  const parts: PartTrack[] = [{ part: 'charge', keys: scalar([[grab + 0.02, 0], [pulled, charge.travel], [let_, charge.travel], [shut, 0]]) }];
  const cues: ReloadCue[] = [{ at: shut - 0.01, kind: 'close' }];
  const right = charge.hand === 'right';
  // 右手で引く時は左へ、左手で引く時は右へ寝かせて、動く所を画面の内側へ向ける
  const lay = right ? 0.26 : pistol ? 0.14 : -0.26;
  const held: Six = pistol ? [-0.045, 0.05, 0.03, 0.14, 0.16, lay] : [-0.035, 0.055, -0.01, 0.13, 0.08, lay];
  const back: Six = [held[0], held[1] - 0.012, held[2] + 0.03, held[3] + 0.05, held[4], held[5] * 1.1];
  const snap: Six = [held[0] * 0.8, held[1] * 0.75, held[2] - 0.03, held[3] - 0.07, held[4] * 0.8, held[5] * 0.8];
  const gun = gunTrack([[0, LOW], [0.34, held], [grab + 0.02, held], [pulled, back], [let_, back], [shut + 0.015, snap], [1, ZERO]]);
  if (right) {
    return {
      seconds: 1.02, left: still, carries: [], parts, cues, gun,
      right: handTrack([
        { t: 0, key: hands.right }, { t: 0.2, key: hands.right },
        { t: 0.32, key: blendKey(hands.right, charge.key, 0.55, half(charge.key.pose), [0.03, 0.01, 0.01]), flow: true },
        { t: grab, key: charge.key }, { t: pulled, key: rear }, { t: let_, key: rear },
        { t: 0.72, key: blendKey(rear, hands.right, 0.5, half(hands.right.pose), [0.028, 0, 0.01]), flow: true },
        { t: 0.9, key: hands.right },
      ]),
    };
  }
  return {
    seconds: pistol ? 0.9 : 1.05, carries: [], parts, cues, gun,
    left: handTrack([
      { t: 0, key: hands.left }, { t: 0.14, key: hands.left },
      { t: 0.28, key: blendKey(hands.left, charge.key, 0.5, OPEN_POSE, [-0.07, 0.02, 0.02]), flow: true },
      { t: grab, key: charge.key }, { t: pulled, key: rear },
      { t: let_, key: { ...rear, pose: half(rear.pose) } },
      { t: 0.74, key: blendKey(rear, hands.left, 0.5, OPEN_POSE, [-0.075, 0, 0]), flow: true },
      { t: 0.94, key: hands.left },
    ]),
  };
}
