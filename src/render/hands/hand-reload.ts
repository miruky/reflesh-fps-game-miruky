import * as THREE from 'three';
import { OPEN_POSE, lerpPose, type HandPose } from './hand-model';
import {
  blendKey, handTrack, movedKey, type HandKey, type TrackKey,
} from './hand-rig';
import type { WeaponHands } from './hand-grips';
import { ARROW_X, ARROW_Y, BOW_DRAW, SHAFT_Z } from '../exotic-layout';

/**
 * リロードの段取り。0=開始、1=完了。
 *
 * 手が先に動き、弾倉や弾はその手に貼り付いて動く。別々に動かすと、掴んでいるはずの
 * 物が指の間を滑るため。挿し終わるのは必ず0.65より前(装弾が確定する時点)にする。
 */

export type PropKind = 'shell' | 'loader' | 'box' | 'rocket' | 'rod' | 'arrow';

export interface Carry {
  /** 運ぶ物。magazine は銃の弾倉そのもの、他は手だけが持つ小物。 */
  readonly what: 'magazine' | PropKind;
  readonly from: number;
  readonly to: number;
  /** 手がこの置き方の時に、物が本来の位置へ収まる。 */
  readonly contact: HandKey;
  readonly hand: 'left' | 'right';
  /** 小物の収まる位置と向き。 */
  readonly place?: { readonly p: THREE.Vector3; readonly q: THREE.Quaternion };
}

/** 可動部の動き。値は後退量(m)、cylinder だけは開き具合(0..1)。 */
export interface PartTrack { readonly part: 'charge' | 'forend' | 'cylinder'; readonly keys: readonly TrackKey[] }

export interface ReloadCue { readonly at: number; readonly kind: 'out' | 'in' | 'close' }

export interface ReloadTimeline {
  readonly left: readonly TrackKey[];
  readonly right?: readonly TrackKey[];
  readonly carries: readonly Carry[];
  readonly parts: readonly PartTrack[];
  /** 銃全体の傾き: x,y,z,rx,ry,rz */
  readonly gun: readonly TrackKey[];
  readonly cues: readonly ReloadCue[];
}

type Six = readonly [number, number, number, number, number, number];
const ZERO: Six = [0, 0, 0, 0, 0, 0];
const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const IDENTITY = new THREE.Quaternion();
/** 装弾は0.65で確定する。そこから中断しても弾は入っているので、見た目もそれまでに挿し終える。 */
const LOADED_BY = 0.64;

const half = (pose: HandPose): number[] => lerpPose([], pose, OPEN_POSE, 0.55);
const gunTrack = (keys: readonly (readonly [number, Six, boolean?])[]): TrackKey[] =>
  keys.map(([t, values, flow]) => ({ t, values, flow: flow === true }));
const scalar = (keys: readonly (readonly [number, number, boolean?])[]): TrackKey[] =>
  keys.map(([t, value, flow]) => ({ t, values: [value], flow: flow === true }));

const BELT_ELBOW = v(-0.34, -0.72, 0.52);
const belt = (key: HandKey, pose: HandPose = key.pose): HandKey => ({
  p: v(-0.17, -0.52, 0.2),
  q: new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.7, 0.3, 0.5)).multiply(key.q),
  pose,
  elbow: BELT_ELBOW,
});

interface Tail { readonly left?: HandKey; readonly keys: { t: number; key: HandKey; flow?: boolean }[]; readonly right?: TrackKey[]; readonly parts: PartTrack[]; readonly cues: ReloadCue[] }

/** 空の銃の仕上げ: 槓桿やスライドを引いて放す。引かない銃は支持位置へ戻るだけ。 */
function finish(hands: WeaponHands, empty: boolean, from: number, last: HandKey): Tail {
  const charge = empty ? hands.charge : undefined;
  const back: [number, number, number] = [-0.05, -0.02, 0];
  if (!charge) {
    return {
      keys: [
        { t: from + 0.1, key: blendKey(last, hands.left, 0.5, OPEN_POSE, back), flow: true },
        { t: Math.min(0.97, from + 0.24), key: hands.left },
      ],
      parts: [], cues: [{ at: from, kind: 'close' }],
    };
  }
  const grab = Math.max(0.74, from + 0.08);
  const pulled = grab + 0.06;
  const part: PartTrack = {
    part: 'charge',
    keys: scalar([[grab + 0.012, 0], [pulled, charge.travel], [pulled + 0.018, charge.travel], [pulled + 0.042, 0]]),
  };
  const rear = movedKey(charge.key, charge.key.p, [0, 0, charge.travel]);
  const cues: ReloadCue[] = [{ at: pulled + 0.035, kind: 'close' }];
  if (charge.hand === 'right') {
    return {
      keys: [
        { t: from + 0.08, key: blendKey(last, hands.left, 0.55, OPEN_POSE, back), flow: true },
        { t: from + 0.19, key: hands.left },
      ],
      right: handTrack([
        { t: grab - 0.1, key: hands.right },
        { t: grab - 0.045, key: blendKey(hands.right, charge.key, 0.55, half(charge.key.pose), [0.03, 0.01, 0.01]), flow: true },
        { t: grab, key: charge.key },
        { t: pulled, key: rear },
        { t: pulled + 0.018, key: rear },
        { t: pulled + 0.06, key: blendKey(rear, hands.right, 0.5, half(hands.right.pose), [0.028, 0, 0.01]), flow: true },
        { t: Math.min(0.98, pulled + 0.12), key: hands.right },
      ]),
      parts: [part], cues,
    };
  }
  return {
    keys: [
      { t: (from + grab) / 2, key: blendKey(last, charge.key, 0.5, OPEN_POSE, [-0.08, 0.03, 0.02]), flow: true },
      { t: grab, key: charge.key },
      { t: pulled, key: rear },
      { t: pulled + 0.018, key: { ...rear, pose: half(rear.pose) } },
      { t: pulled + 0.085, key: blendKey(rear, hands.left, 0.5, OPEN_POSE, [-0.075, 0, 0]), flow: true },
      { t: Math.min(0.985, pulled + 0.165), key: hands.left },
    ],
    parts: [part], cues,
  };
}

function magazineTimeline(hands: WeaponHands, empty: boolean, pistol: boolean): ReloadTimeline {
  const load = hands.load!;
  const c = hands.loadCenter!;
  const pan = hands.style === 'pan';
  const k = empty && hands.charge ? 0.88 : 1;
  const axis = hands.loadAxis!;
  const travel = hands.loadTravel!;
  const out = (d: number, x = 0, turn: [number, number, number] = [0, 0, 0]): HandKey =>
    movedKey(load, c, [-axis.x * d + x, -axis.y * d, -axis.z * d], turn);
  const open = { ...load, pose: half(load.pose) };
  const waiting = pan
    ? movedKey(load, c, [-0.26, -0.5, 0.14], [0.2, 0, 0.9], BELT_ELBOW)
    : movedKey(load, c, [-0.14, -0.44, 0.13], [0.5, 0.2, -0.35], BELT_ELBOW);
  const inserted = 0.615 * k;
  const last = pan ? movedKey(open, c, [-0.02, 0.05, 0.01]) : movedKey(open, c, [-0.035, -0.02, 0.01]);
  const tail = finish(hands, empty, inserted + 0.06, last);
  const clear: [number, number, number] = pan ? [-0.03, 0.03, 0.02] : [-0.045, -0.02, 0.02];
  const roll = pan ? 0.1 : pistol ? -0.3 : -0.34;
  const held: Six = pan ? [-0.03, 0.03, 0.02, -0.16, 0.06, roll]
    : pistol ? [-0.05, 0.1, -0.02, 0.2, 0.1, roll] : [-0.055, 0.115, 0.01, 0.12, 0.06, roll];
  const add = (d: Six): Six => held.map((x, i) => x + d[i]!) as unknown as Six;
  const settle = empty && hands.charge ? 0.97 : 0.9;
  return {
    left: handTrack([
      { t: 0, key: hands.left },
      { t: 0.085 * k, key: blendKey(hands.left, load, 0.5, OPEN_POSE, clear), flow: true },
      { t: 0.165 * k, key: load },
      { t: 0.195 * k, key: load },
      { t: 0.26 * k, key: out(travel * 0.95), flow: true },
      { t: 0.375 * k, key: waiting },
      { t: 0.43 * k, key: waiting },
      { t: 0.55 * k, key: out(travel * 0.98, -0.006, pan ? [0, 0, 0.1] : [0.08, 0, -0.05]), flow: true },
      { t: 0.575 * k, key: out(travel * 0.72), flow: true },
      { t: inserted, key: load },
      { t: inserted + 0.025, key: load },
      { t: inserted + 0.06, key: last, flow: true },
      ...tail.keys,
    ]),
    ...(tail.right ? { right: tail.right } : {}),
    carries: [{ what: 'magazine', from: 0.18 * k, to: inserted + 0.02, contact: load, hand: 'left' }],
    parts: tail.parts,
    gun: gunTrack([
      [0, ZERO],
      [0.15 * k, held],
      [0.19 * k, held],
      [0.225 * k, add([0, -0.012, 0, -0.03, 0, -0.03])],
      [0.33 * k, add([0.01, -0.01, 0, 0.02, 0, 0.06])],
      [0.54 * k, held],
      [inserted - 0.012, held],
      [inserted + 0.014, add([0, 0.016, 0, 0.045, 0, 0.02])],
      [inserted + 0.07, add([0, -0.004, 0, 0, 0, 0.04])],
      ...(empty && hands.charge ? [[0.75, [-0.02, 0.035, -0.06, 0.06, 0.04, hands.charge.hand === 'left' ? 0.16 : 0.2]] as const, [0.8, [-0.02, 0.03, -0.045, 0.08, 0.04, hands.charge.hand === 'left' ? 0.18 : 0.22]] as const, [0.845, [-0.02, 0.032, -0.07, 0.04, 0.04, hands.charge.hand === 'left' ? 0.14 : 0.17]] as const] : []),
      [settle, ZERO],
    ]),
    cues: [{ at: 0.19 * k, kind: 'out' }, { at: inserted, kind: 'in' }, ...tail.cues],
  };
}

/** 散弾を1発ずつ込める。込めた数ではなく、手の往復を見せるための回数。 */
function shellTimeline(hands: WeaponHands, empty: boolean): ReloadTimeline {
  const port = hands.load!;
  const c = hands.loadCenter!;
  const rounds = 3;
  const first = 0.07;
  const step = (LOADED_BY - first) / (rounds - 1 + 0.72);
  const end = first + step * rounds;
  const ready = movedKey(port, c, [-0.008, -0.045, 0.055], [-0.35, 0, 0]);
  const pocket = { ...movedKey(port, c, [-0.11, -0.3, 0.16], [-0.6, 0.2, -0.3]), elbow: v(-0.32, -0.66, 0.5) };
  const keys: { t: number; key: HandKey; flow?: boolean }[] = [{ t: 0, key: hands.left }];
  const carries: Carry[] = [];
  const cues: ReloadCue[] = [];
  for (let i = 0; i < rounds; i += 1) {
    const s = first + step * i;
    keys.push(
      { t: s + step * 0.06, key: pocket },
      { t: s + step * 0.56, key: ready, flow: true },
      { t: s + step * 0.74, key: port },
      { t: s + step * 0.84, key: movedKey(port, c, [-0.012, -0.03, -0.006]), flow: true },
    );
    carries.push({ what: 'shell', from: s + step * 0.05, to: s + step * 0.72, contact: port, hand: 'left', place: { p: c.clone(), q: IDENTITY.clone() } });
    cues.push({ at: s + step * 0.72, kind: 'in' });
  }
  keys.push({ t: end + 0.08, key: hands.left });
  const held: Six = [-0.04, 0.105, 0.01, 0.1, 0.05, -0.5];
  const parts: PartTrack[] = [];
  const gun: (readonly [number, Six, boolean?])[] = [[0, ZERO], [0.13, held]];
  for (let i = 0; i < rounds; i += 1) {
    const t = first + step * (i + 0.74);
    gun.push([t - step * 0.12, held], [t + step * 0.08, [held[0], held[1] + 0.008, held[2] - 0.008, held[3] + 0.025, held[4], held[5] + 0.015]]);
  }
  gun.push([end + 0.01, held]);
  if (empty) {
    parts.push({ part: 'forend', keys: scalar([[0.83, 0], [0.88, 0.06], [0.9, 0.06], [0.95, 0]]) });
    gun.push([0.82, [-0.01, 0.03, 0, 0.04, 0, -0.1]], [0.885, [-0.01, 0.025, 0.02, 0.07, 0, -0.08]], [0.945, [0, 0.01, -0.006, 0.02, 0, -0.03]]);
    cues.push({ at: 0.88, kind: 'out' }, { at: 0.945, kind: 'close' });
  }
  gun.push([0.995, ZERO]);
  return { left: handTrack(keys), carries, parts, gun: gunTrack(gun), cues };
}

function cylinderTimeline(hands: WeaponHands): ReloadTimeline {
  const load = hands.load!;
  const c = hands.loadCenter!;
  const pushOut = { ...movedKey(load, c, [-0.012, 0.005, 0.004]), pose: half(load.pose) };
  const pocket = belt(load);
  const held: Six = [-0.06, 0.1, -0.02, 0.34, 0.16, -0.2];
  const dump: Six = [-0.05, 0.13, 0.02, 0.85, 0.12, -0.1];
  return {
    left: handTrack([
      { t: 0, key: hands.left },
      { t: 0.12, key: pushOut },
      { t: 0.17, key: movedKey(pushOut, c, [-0.03, -0.008, 0]), flow: true },
      { t: 0.34, key: pocket },
      { t: 0.4, key: pocket },
      { t: 0.53, key: movedKey(load, c, [-0.006, 0, 0.075]), flow: true },
      { t: 0.6, key: load },
      { t: 0.64, key: load },
      { t: 0.69, key: movedKey({ ...load, pose: half(load.pose) }, c, [-0.045, 0, 0.03]), flow: true },
      { t: 0.755, key: movedKey(pushOut, c, [-0.02, 0, 0]) },
      { t: 0.8, key: movedKey(pushOut, c, [0.028, 0.006, 0]), flow: true },
      { t: 0.95, key: hands.left },
    ]),
    carries: [{ what: 'loader', from: 0.37, to: 0.63, contact: load, hand: 'left', place: { p: c.clone().add(v(0, 0, 0.05)), q: IDENTITY.clone() } }],
    parts: [{ part: 'cylinder', keys: scalar([[0.11, 0], [0.18, 1], [0.755, 1], [0.805, 0]]) }],
    gun: gunTrack([[0, ZERO], [0.12, held], [0.18, held], [0.29, dump], [0.35, dump], [0.5, held], [0.6, held], [0.62, [held[0], held[1], held[2] - 0.01, held[3] - 0.03, held[4], held[5]]], [0.75, held], [0.81, [held[0], held[1], held[2], held[3], held[4], held[5] + 0.12]], [0.96, ZERO]]),
    cues: [{ at: 0.15, kind: 'out' }, { at: 0.6, kind: 'in' }, { at: 0.8, kind: 'close' }],
  };
}

/** 弾帯の箱・榴弾・槊杖など、銃の外から物を運んでくる装填。 */
function carryTimeline(hands: WeaponHands, kind: PropKind, place: { p: THREE.Vector3; q: THREE.Quaternion }, empty: boolean): ReloadTimeline {
  const load = hands.load!;
  const c = hands.loadCenter!;
  const axis = hands.loadAxis!;
  const travel = hands.loadTravel!;
  const pocket = belt(load);
  const before = movedKey(load, c, [-axis.x * travel, -axis.y * travel, -axis.z * travel]);
  const last = movedKey({ ...load, pose: half(load.pose) }, c, [-0.04, -0.02, 0.02]);
  const strokes = kind === 'rod' ? 3 : 1;
  const keys: { t: number; key: HandKey; flow?: boolean }[] = [
    { t: 0, key: hands.left },
    { t: 0.1, key: blendKey(hands.left, pocket, 0.45, OPEN_POSE, [-0.05, 0, 0]), flow: true },
    { t: 0.22, key: pocket },
    { t: 0.27, key: pocket },
    { t: 0.42, key: before, flow: strokes === 1 },
  ];
  const cues: ReloadCue[] = [{ at: 0.1, kind: 'out' }];
  for (let i = 0; i < strokes; i += 1) {
    const s = 0.42 + (0.19 / strokes) * i;
    if (i > 0) keys.push({ t: s, key: before });
    keys.push({ t: s + (0.19 / strokes) * (strokes === 1 ? 1 : 0.55), key: load });
    cues.push({ at: s + (0.19 / strokes) * (strokes === 1 ? 0.95 : 0.5), kind: 'in' });
  }
  const tail = finish(hands, empty, 0.68, last);
  keys.push({ t: 0.64, key: load }, { t: 0.68, key: last, flow: true }, ...tail.keys);
  // 銃口から込める物は、銃を手元へ引き寄せて銃口を近づける
  const held: Six = kind === 'rocket' ? [-0.02, -0.1, 0.34, 0.3, 0.2, -0.12]
    : kind === 'rod' ? [-0.05, -0.37, 0.18, 0.84, 0.2, -0.14]
      : hands.heavy ? [-0.03, -0.03, 0.02, 0.03, 0.04, -0.16] : [-0.045, 0.09, 0.01, 0.1, 0.05, -0.3];
  return {
    left: handTrack(keys),
    ...(tail.right ? { right: tail.right } : {}),
    carries: [{ what: kind, from: 0.24, to: kind === 'rod' ? 0.66 : 0.625, contact: load, hand: 'left', place }],
    parts: tail.parts,
    gun: gunTrack([[0, ZERO], [0.16, held], [0.56, held], [0.625, [held[0], held[1] + 0.01, held[2] + 0.008, held[3] + 0.02, held[4], held[5]]], [0.7, held], [0.95, ZERO]]),
    cues: [...cues, ...tail.cues],
  };
}

function staffTimeline(hands: WeaponHands): ReloadTimeline {
  // 支えた手を穂先側へ滑らせ、雷を練り直して戻す
  const open = { ...hands.left, pose: half(hands.left.pose) };
  const held: Six = [-0.07, 0.06, 0.02, 0.22, 0.28, -0.1];
  return {
    left: handTrack([
      { t: 0, key: hands.left }, { t: 0.12, key: open },
      { t: 0.45, key: movedKey(open, hands.left.p, [0, 0, -0.2]) },
      { t: 0.55, key: movedKey(hands.left, hands.left.p, [0, 0, -0.2]) },
      { t: 0.62, key: movedKey(hands.left, hands.left.p, [0, 0, -0.2]) },
      { t: 0.9, key: hands.left },
    ]),
    carries: [], parts: [],
    gun: gunTrack([[0, ZERO], [0.2, held], [0.62, held], [0.66, [held[0], held[1] - 0.02, held[2], held[3] - 0.08, held[4], held[5]]], [0.95, ZERO]]),
    cues: [{ at: 0.12, kind: 'out' }, { at: 0.6, kind: 'in' }, { at: 0.9, kind: 'close' }],
  };
}

function bowTimeline(hands: WeaponHands): ReloadTimeline {
  // 右肩の矢筒から1本抜き、弦につがえる
  const quiver: HandKey = {
    p: v(0.24, 0.02, 0.42),
    q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.9, 0.3, 0.2)).multiply(hands.right.q),
    pose: hands.right.pose, elbow: v(0.36, -0.3, 0.6),
  };
  return {
    left: handTrack([{ t: 0, key: hands.left }, { t: 1, key: hands.left }]),
    right: handTrack([
      { t: 0, key: hands.right },
      { t: 0.14, key: blendKey(hands.right, quiver, 0.5, OPEN_POSE, [0.06, 0, 0]), flow: true },
      { t: 0.3, key: quiver }, { t: 0.37, key: quiver },
      { t: 0.54, key: movedKey(hands.right, hands.right.p, [0.03, -0.012, 0.09], [0.1, -0.12, 0]), flow: true },
      { t: 0.63, key: hands.right }, { t: 1, key: hands.right },
    ]),
    carries: [{ what: 'arrow', from: 0.33, to: 0.63, contact: hands.right, hand: 'right', place: { p: v(ARROW_X, ARROW_Y, SHAFT_Z), q: IDENTITY.clone() } }],
    parts: [],
    gun: gunTrack([[0, ZERO], [0.25, [-0.03, -0.02, 0, 0.03, 0.06, 0.34]], [0.62, [-0.03, -0.01, 0, 0.03, 0.06, 0.3]], [0.95, ZERO]]),
    cues: [{ at: 0.32, kind: 'out' }, { at: 0.62, kind: 'in' }],
  };
}

/** 矢を放った後、次の矢を抜いてつがえ直す。0=放した瞬間の手の位置 */
export function buildNockTimeline(hands: WeaponHands): ReloadTimeline | null {
  if (hands.style !== 'bow') return null;
  const reload = bowTimeline(hands);
  const quiver = reload.right![2]!.values;
  const open = half(hands.right.pose);
  const loosed: HandKey = { ...movedKey(hands.right, hands.right.p, [0, 0, BOW_DRAW]), pose: open };
  const follow = movedKey({ ...hands.right, pose: open }, hands.right.p, [0.05, 0.02, BOW_DRAW + 0.07], [0.1, -0.35, 0]);
  return {
    left: reload.left,
    right: [
      ...handTrack([{ t: 0, key: loosed }, { t: 0.09, key: follow }, { t: 0.2, key: follow }]),
      { t: 0.4, values: quiver }, { t: 0.47, values: quiver },
      ...handTrack([
        { t: 0.7, key: movedKey(hands.right, hands.right.p, [0.03, -0.012, 0.09], [0.1, -0.12, 0]), flow: true },
        { t: 0.84, key: hands.right }, { t: 1, key: hands.right },
      ]),
    ],
    carries: [{ ...reload.carries[0]!, from: 0.43, to: 0.84 }],
    parts: [],
    gun: gunTrack([[0, ZERO], [0.2, ZERO], [0.42, [-0.02, -0.015, 0, 0.02, 0.04, 0.2]], [0.72, [-0.02, -0.01, 0, 0.02, 0.04, 0.16]], [0.95, ZERO]]),
    cues: [],
  };
}

function tapTimeline(hands: WeaponHands): ReloadTimeline {
  // 扇を閉じ直す・手裏剣を差し替える: 空いた左手を添えて戻す
  const touch = hands.load ?? blendKey(hands.left, hands.right, 0.55, half(hands.left.pose), [0, 0.02, -0.05]);
  const flick: Six = [-0.03, 0.02, 0.01, 0.1, 0.1, 0.3];
  return {
    left: handTrack([
      { t: 0, key: hands.left }, { t: 0.4, key: touch }, { t: 0.62, key: movedKey(touch, touch.p, [0.01, 0.004, -0.02]) }, { t: 0.95, key: hands.left },
    ]),
    carries: [], parts: [],
    gun: gunTrack([[0, ZERO], [0.3, flick], [0.6, [-0.02, 0.01, 0, 0.04, 0.04, -0.12]], [0.95, ZERO]]),
    cues: [{ at: 0.1, kind: 'out' }, { at: 0.6, kind: 'in' }],
  };
}

export function buildReloadTimeline(hands: WeaponHands, empty: boolean, pistol = false): ReloadTimeline | null {
  const box = { p: hands.loadCenter?.clone() ?? v(0, 0, 0), q: IDENTITY.clone() };
  switch (hands.style) {
    case 'magazine':
    case 'pan': return magazineTimeline(hands, empty, pistol);
    case 'shells': return shellTimeline(hands, empty);
    case 'cylinder': return cylinderTimeline(hands);
    case 'box': return carryTimeline(hands, 'box', box, empty);
    case 'rocket': return carryTimeline(hands, 'rocket', box, empty);
    case 'musket': return carryTimeline(hands, 'rod', box, false);
    case 'staff': return staffTimeline(hands);
    case 'bow': return bowTimeline(hands);
    case 'tap': return tapTimeline(hands);
    case 'none': return null;
  }
}

/** 発砲後に右手でボルトを引き直す動き(0..1)。 */
export function buildCycleTimeline(hands: WeaponHands): { right: TrackKey[]; part: TrackKey[] } | null {
  const charge = hands.charge;
  if (!charge || charge.hand !== 'right') return null;
  const rear = movedKey(charge.key, charge.key.p, [0, 0, charge.travel]);
  return {
    right: handTrack([
      { t: 0, key: hands.right }, { t: 0.12, key: hands.right },
      { t: 0.24, key: blendKey(hands.right, charge.key, 0.55, half(charge.key.pose), [0.03, 0.01, 0.01]), flow: true },
      { t: 0.36, key: charge.key }, { t: 0.5, key: rear }, { t: 0.55, key: rear }, { t: 0.68, key: charge.key },
      { t: 0.8, key: blendKey(charge.key, hands.right, 0.5, half(hands.right.pose), [0.03, 0, 0.01]), flow: true },
      { t: 0.96, key: hands.right },
    ]),
    part: scalar([[0.37, 0], [0.5, charge.travel], [0.55, charge.travel], [0.68, 0]]),
  };
}

