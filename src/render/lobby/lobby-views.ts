import * as THREE from 'three';

/** カメラの置き場所。none は写真が全面を覆う画面で、3D を描かない */
export type LobbyView = 'title' | 'hub' | 'armory' | 'career' | 'options' | 'none';

export interface LobbyPose {
  readonly at: readonly [number, number, number];
  readonly to: readonly [number, number, number];
  /** 縦の画角(度) */
  readonly fov: number;
  /** ピントの距離、ぼけない幅、ぼけの強さ */
  readonly focus: readonly [number, number, number];
  /** 画面全体のぼかし。文字を読む画面で使う */
  readonly blur: number;
  /** 天井と作業台の灯。タイトルは外の光だけ */
  readonly warm: number;
  readonly exposure: number;
}

/** 作業台の上で銃を見せる所(three の座標、m)。tools/blender/lobby の BX, BY, BZ と合わせる */
export const BENCH = new THREE.Vector3(3.15, 0.94, -0.95);

export const LOBBY_POSES: Readonly<Record<Exclude<LobbyView, 'none'>, LobbyPose>> = {
  title: { at: [-1.7, 0.5, 5.6], to: [0.5, 1.75, -8], fov: 40, focus: [6, 6, 0.01], blur: 0, warm: 0, exposure: 0.92 },
  hub: { at: [-0.1, 1.12, 4.45], to: [-0.1, 1.02, 0], fov: 30, focus: [4.45, 2.2, 0.05], blur: 0, warm: 1, exposure: 1 },
  // 台の下は脚と床、板壁の上は暗い板しか無いので、どちらも写らない所まで寄る。標的紙が左の一覧に隠れないよう、少し左から見る
  armory: { at: [3.08, 1.42, 2.35], to: [3.08, 1.3, -0.95], fov: 22.4, focus: [3.25, 0.4, 0.5], blur: 0, warm: 0.5, exposure: 1 },
  career: { at: [-0.42, 1.5, 2.1], to: [0.03, 1.5, 0], fov: 21, focus: [2.1, 0.6, 0.16], blur: 0, warm: 1, exposure: 0.95 },
  options: { at: [-2.1, 1.3, 1.4], to: [-3.9, 1.1, -8], fov: 34, focus: [4, 2, 0.1], blur: 0.72, warm: 1, exposure: 0.55 },
};

/** 見せたい物を画面の中心から右へ寄せる量(画面の幅に対する割合)。文字の置き場所は画面の比で変わる */
export function soldierShift(view: LobbyView, aspect: number): number {
  const wide = THREE.MathUtils.clamp((aspect - 1.78) / (2.39 - 1.78), 0, 1);
  if (view === 'hub') return THREE.MathUtils.lerp(0.0625, 0.0233, wide);
  if (view === 'career') return THREE.MathUtils.lerp(0.3, 0.275, wide);
  // 左の一覧と右の能力の、ちょうど間
  return view === 'armory' ? 0.097 / aspect : 0;
}

/** 縦に長い画面では左右の一覧に銃が隠れるので、その分だけ引いて写す */
export function viewFov(view: LobbyView, fov: number, aspect: number): number {
  const wide = view === 'armory' ? Math.pow(Math.max(1, 1.72 / aspect), 1.6) : 1;
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov / 2)) * wide));
}

/** theme.css の --ease-out(cubic-bezier(.2,.8,.2,1))に近い形 */
export function easeView(t: number): number {
  const k = 1 - THREE.MathUtils.clamp(t, 0, 1);
  return 1 - k * k * k * k;
}
