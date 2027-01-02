// 設定の全項目。並び、範囲、保存先はここだけで決める(settings.test.ts が全部の項目を数える)
import type { PadAction } from '../../core/gamepad';
import { DEFAULT_BINDINGS, type Action } from '../../core/input';
import {
  GRAPHICS_QUALITIES, MATCH_LENGTHS, RETICLE_COLORS, RETICLE_STYLES, SETTING_BOUNDS,
  type GamepadResponseCurve, type GraphicsQuality, type Settings,
} from '../../core/settings';
import { TEAM_PALETTES } from '../../game/teamcolors';

interface RowBase {
  readonly label: string;
  /** 名前だけでは分からない項目にだけ付ける。選んだ時に右へ出す */
  readonly note?: string;
}
export interface SliderRow extends RowBase {
  readonly kind: 'slider';
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly fmt: (v: number) => string;
  readonly get: (s: Settings) => number;
  readonly set: (s: Settings, v: number) => void;
}
export interface SelectRow extends RowBase {
  readonly kind: 'select';
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly get: (s: Settings) => string;
  readonly set: (s: Settings, v: string) => void;
}
export interface CheckRow extends RowBase {
  readonly kind: 'check';
  readonly get: (s: Settings) => boolean;
  readonly set: (s: Settings, v: boolean) => void;
}
export interface ActionRow extends RowBase {
  readonly kind: 'action';
  readonly button: string;
  readonly action: 'reset' | 'export' | 'import';
}
/** パッドのボタンの割り当て。配置の選択と、操作ごとの行をまとめて出す */
export interface RebindRow extends RowBase {
  readonly kind: 'rebind';
}
export type RowSpec = SliderRow | SelectRow | CheckRow | ActionRow | RebindRow;
export interface TabSpec {
  readonly id: string;
  readonly label: string;
  readonly rows: readonly RowSpec[];
}

type KeysOf<T> = { [K in keyof Settings]: Settings[K] extends T ? K : never }[keyof Settings];
type NumKey = KeysOf<number>;
type BoolKey = KeysOf<boolean>;

export const fmtPct = (v: number): string => String(Math.round(v * 100));
export const fmtNum = (v: number): string => String(Number(v.toFixed(2)));

const slider = (key: NumKey, label: string, min: number, max: number, step: number, fmt = fmtNum, note?: string): SliderRow => ({
  kind: 'slider', label, min, max, step, fmt,
  get: (s) => s[key] as number,
  set: (s, v) => {
    (s as unknown as Record<string, number>)[key] = v;
  },
  ...(note ? { note } : {}),
});
const pct = (key: NumKey, label: string, note?: string): SliderRow => slider(key, label, 0, 1, 0.05, fmtPct, note);
const check = (key: BoolKey, label: string, note?: string): CheckRow => ({
  kind: 'check', label,
  get: (s) => s[key] as boolean,
  set: (s, v) => {
    (s as unknown as Record<string, boolean>)[key] = v;
  },
  ...(note ? { note } : {}),
});
const select = <K extends keyof Settings>(
  key: K, label: string, options: SelectRow['options'], parse: (v: string) => Settings[K], note?: string,
): SelectRow => ({
  kind: 'select', label, options,
  get: (s) => String(s[key]),
  set: (s, v) => {
    s[key] = parse(v);
  },
  ...(note ? { note } : {}),
});
const named = (list: readonly { readonly id: string; readonly name: string }[]): SelectRow['options'] =>
  list.map((x) => ({ value: x.id, label: x.name }));
const pad = SETTING_BOUNDS;

const QUALITY: Record<GraphicsQuality, string> = { low: '低', medium: '中', high: '高' };
const CURVE: Record<GamepadResponseCurve, string> = { linear: '一定', exponential: '中央を細かく', dynamic: '細かく速く' };

export const OPTIONS_TABS: readonly TabSpec[] = [
  {
    id: 'controls',
    label: '操作',
    rows: [
      slider('sensitivity', 'マウス感度', 0.2, 3, 0.05),
      slider('adsSensMul', '覗き込み中の感度', 0.3, 1.5, 0.05, fmtNum, '普段の感度に掛ける倍率。'),
      check('invertY', '上下を反転'),
      check('adsToggle', '覗き込みを切り替え式にする', '1回押すと覗き込み、もう1回で戻る。'),
      check('crouchToggle', 'しゃがみを切り替え式にする', '1回押すとしゃがみ、もう1回で立つ。'),
      check('aimAssist', 'エイムアシスト', '照準が敵に吸い付く。マウスでは覗き込み中だけ効く。'),
      pct('aimAssistStrength', 'エイムアシストの強さ'),
    ],
  },
  {
    id: 'pad',
    label: 'パッド',
    rows: [
      slider('gamepadSensX', '横の感度', pad.gamepadSensX.min, pad.gamepadSensX.max, 0.1),
      slider('gamepadSensY', '縦の感度', pad.gamepadSensY.min, pad.gamepadSensY.max, 0.1),
      check('gamepadInvertY', 'パッドの上下を反転'),
      slider('gamepadDeadzone', 'デッドゾーン', pad.gamepadDeadzone.min, pad.gamepadDeadzone.max, 0.01, fmtNum, '触っていないのに視点が動く時は上げる。'),
      select('gamepadResponseCurve', 'スティックの反応カーブ', (Object.keys(CURVE) as GamepadResponseCurve[]).map((c) => ({ value: c, label: CURVE[c] })), (v) => v as GamepadResponseCurve, 'スティックを少し倒した時の視点の動き方。'),
      slider('gamepadResponseExp', 'カーブの強さ', pad.gamepadResponseExp.min, pad.gamepadResponseExp.max, 0.05, fmtNum, '大きいほど、細かく狙いやすい。'),
      check('gamepadVibration', '振動'),
      { kind: 'rebind', label: 'ボタンの配置', note: '下の一覧で1つずつ変えられる。' },
    ],
  },
  {
    id: 'video',
    label: '映像',
    rows: [
      slider('fov', '視野角', 60, 110, 1, fmtNum, '広げると周りが見えるが、敵は小さくなる。'),
      select('graphicsQuality', '画質', GRAPHICS_QUALITIES.map((q) => ({ value: q, label: QUALITY[q] })), (v) => v as GraphicsQuality, 'ページを読み直すと変わる。'),
      slider('uiScale', 'HUDの大きさ', 0.8, 1.3, 0.05, fmtPct),
      pct('hudWidth', 'HUDの幅', '横長の画面で、表示を左右の端へ寄せる。'),
      select('teamPaletteId', '敵と味方の色', named(TEAM_PALETTES), (v) => v, '次の試合から変わる。'),
      select('reticleStyle', '照準の形', named(RETICLE_STYLES), (v) => v),
      select('reticleColor', '照準の色', RETICLE_COLORS.map((c) => ({ value: c.id, label: c.id === 'accent' ? '標準' : c.name })), (v) => v),
      check('radarEnabled', 'ミニマップに敵を表示'),
      check('damageNumbers', 'ダメージ表示'),
      check('blood', '血しぶき', '次の試合から変わる。'),
      pct('screenShake', '画面の揺れ'),
      check('reduceMotion', '画面の動きを減らす', '点滅や揺れを抑える。'),
      check('opening', 'オープニング映像', 'ゲームを開いた時に流す。'),
    ],
  },
  {
    id: 'audio',
    label: '音',
    rows: [
      pct('volMaster', '全体の音量'),
      pct('volSfx', '効果音'),
      pct('musicVolume', '音楽'),
      pct('voVolume', 'ボイス'),
      pct('announcerVolume', '実況'),
      pct('volUi', 'メニューの音'),
      check('musicEnabled', '試合中の音楽'),
      check('speechVoice', '読み上げ', '実況と無線を、端末の音声で読み上げる。'),
    ],
  },
  {
    id: 'general',
    label: '一般',
    rows: [
      select('matchLengthS', '試合時間', MATCH_LENGTHS.map((m) => ({ value: String(m.value), label: m.label })), (v) => Number(v), '次の試合から変わる。サーチ&デストロイ、ゾンビ、射撃練習、キャンペーンには効かない。'),
      { kind: 'action', label: '記録を書き出す', button: '保存', action: 'export', note: 'レベルや戦績をファイルに保存する。' },
      { kind: 'action', label: '記録を読み込む', button: 'ファイルを選ぶ', action: 'import', note: '今の記録は、読み込んだ記録に置き換わる。' },
      { kind: 'action', label: '設定を初期値に戻す', button: '戻す', action: 'reset', note: 'ボタンの割り当ても戻る。記録は消えない。' },
    ],
  },
];

export const PAD_ACTION_ROWS: readonly (readonly [PadAction, string])[] = [
  ['fire', '射撃'], ['ads', '覗き込み'], ['jump', 'ジャンプ'], ['crouch', 'しゃがみ・スライド'],
  ['sprint', 'ダッシュ'], ['reload', 'リロード'], ['melee', '近接攻撃'], ['weaponswitch', '武器の切替'],
  ['grenade', 'グレネード'], ['grenadeswitch', 'グレネードの切替'], ['interact', '調べる・購入'], ['ultimate', 'アルティメット'],
  ['holdBreath', '息止め'], ['leanleft', '左に傾く'], ['leanright', '右に傾く'], ['scoreboard', 'スコアボード'],
];

const KEY_NAMES: Record<string, string> = { ShiftLeft: '左Shift', ControlLeft: '左Ctrl' };
const keyName = (code: string): string => KEY_NAMES[code] ?? code.replace(/^(Key|Digit)/, '');

// キーの名前は実際の割り当てから作る。マウスとEscは割り当て表に無い
export function keyGuideRows(
  bindings: Record<Action, readonly string[]> = DEFAULT_BINDINGS,
): ReadonlyArray<readonly [string, string]> {
  const keys = (action: Action): string => bindings[action].map(keyName).join(' / ');
  const each = (...actions: Action[]): string => actions.map(keys).join(' ');
  return [
    ['移動', each('forward', 'left', 'back', 'right')],
    ['ジャンプ', keys('jump')],
    ['ダッシュ・息止め', keys('sprint')],
    ['しゃがみ・スライド', keys('crouch')],
    ['左に傾く', keys('leanleft')],
    ['右に傾く', keys('leanright')],
    ['射撃', '左クリック'],
    ['覗き込み', '右クリック'],
    ['リロード', keys('reload')],
    ['近接攻撃', keys('melee')],
    ['武器を眺める', keys('inspect')],
    ['武器の切替', `${each('weapon1', 'weapon2')} / ホイール`],
    ['グレネード', keys('grenade')],
    ['グレネードの切替', keys('grenadeswitch')],
    ['調べる・購入', keys('interact')],
    ['キルストリーク', `${keys('streak1')}〜${keys('streak7')}`],
    ['アルティメット', keys('ultimate')],
    ['素手のアルティメット', each('ult2', 'ult3', 'ult4')],
    ['特殊兵装のアルティメット', keys('ult4')],
    ['スコアボード', keys('scoreboard')],
    ['一時停止', 'Esc'],
  ];
}
