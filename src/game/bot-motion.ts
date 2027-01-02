/**
 * ボットの体の動きの状態。AI(bot.ts)が毎ティック書き、見た目(兵士モデル、群の描画)が読む。
 * 見た目の側はここに書き込まない。角度はラジアン、距離はm、時間は秒。
 */
export type BotAction =
  | 'ground' // 立ち、歩き、走り。速さは velX / velZ で決まる
  | 'slide'
  | 'jump' // 踏み切りから頂点まで
  | 'fall'
  | 'land'
  | 'vault' // 低い障害物の乗り越え
  | 'climb' // 高い段差のよじ登り
  | 'dodge'; // 短い横っ跳び

export interface BotMotion {
  action: BotAction;
  /** action を始めてからの秒 */
  actionS: number;
  /** action の予定の長さ(秒)。決まっていない動きは 0 */
  actionLenS: number;
  /** ワールド座標の速度 */
  velX: number;
  velY: number;
  velZ: number;
  grounded: boolean;
  /** 0=立ち 1=しゃがみ */
  crouch01: number;
  /** 当たり判定の頭が、立っている時より下がっている量(m)。しゃがみ 0.54、滑り込み 0.8 */
  headDrop: number;
  /** 覗き込みの傾き。-1=左 1=右 */
  lean: number;
  /** 体の向きからの、照準のずれ(ラジアン) */
  aimYaw: number;
  aimPitch: number;
  /** 0=腰だめ 1=肩付けで狙う */
  aim01: number;
  /** 全力で走っている */
  sprinting: boolean;
  /** リロードの進み 0..1。していない時は -1 */
  reload01: number;
  /** 手榴弾を投げる動きの進み 0..1。していない時は -1 */
  throw01: number;
  /** 近接攻撃の進み 0..1。していない時は -1 */
  melee01: number;
  /** 撃たれて怯んでいる強さ 0..1 */
  suppressed01: number;
}

export function createBotMotion(): BotMotion {
  return {
    action: 'ground', actionS: 0, actionLenS: 0,
    velX: 0, velY: 0, velZ: 0, grounded: true,
    crouch01: 0, headDrop: 0, lean: 0, aimYaw: 0, aimPitch: 0, aim01: 0,
    sprinting: false, reload01: -1, throw01: -1, melee01: -1, suppressed01: 0,
  };
}

/** 動きを始める。同じ動きの途中なら何もしない */
export function beginBotAction(motion: BotMotion, action: BotAction, lenS = 0): void {
  if (motion.action === action) return;
  motion.action = action;
  motion.actionS = 0;
  motion.actionLenS = lenS;
}

/** 最後に受けた弾の、体の押され方。Bot.hit が持つ */
export interface BotHit {
  /** 当たるたびに1増える。同じ値なら同じ被弾 */
  serial: number;
  /** 当たってからの秒 */
  ageS: number;
  part: 'head' | 'body' | 'limb';
  /** 弾に押される向き(体から見て)。右が正、前が正。長さ1。向きの分からない攻撃では両方0 */
  pushRight: number;
  pushForward: number;
  /** 一番曲がった時の角度(ラジアン) */
  bend: number;
}

export function createBotHit(): BotHit {
  return { serial: 0, ageS: 99, part: 'body', pushRight: 0, pushForward: 0, bend: 0 };
}

/** のけぞりの今の強さ 0..1。40msで一番曲がり、180msかけて戻る */
export function hitBend01(hit: BotHit): number {
  const t = hit.ageS;
  if (t < 0.04) return t / 0.04;
  const back = 1 - (t - 0.04) / 0.18;
  return back > 0 ? back * back * (3 - 2 * back) : 0;
}
