// メニューの画面が守る型。公開面(MenuApi)は旧UI(src/ui/menu.ts)と同じ
import type { Input, UiNav } from '../core/input';
import type { Settings } from '../core/settings';
import type { Difficulty } from '../game/bot';
import type { GrenadeKind } from '../game/grenades';
import type { MissionDef } from '../game/campaign';
import type { MatchResult } from '../game/match-types';
import type { GameMode } from '../game/modes';
import type { CampaignProgress, MatchProgress, Profile } from '../game/progression';
import type { MenuCallbacks, MenuSelection } from '../ui/menu-contracts';
import type { SpaceBg } from '../ui/menu-bg';
import type { LobbyView } from '../render/lobby/lobby-views';
import type { LobbyWeaponPick } from '../render/lobby/lobby-weapon';

export type Screen2Id =
  | 'title'
  | 'hub'
  | 'deploy'
  | 'armory'
  | 'zombie'
  | 'campaign'
  | 'career'
  | 'options'
  | 'pause'
  | 'briefing'
  | 'result'
  | 'mission-result';

export interface ScreenOpenOpts {
  // deploy: 最初に開く段(ステージ選択 / ゾンビ)。options: controls=操作の割り当て、guide=操作ガイド
  section?: 'stages' | 'zombie' | 'controls' | 'guide';
  mission?: MissionDef;
  result?: MatchResult;
  progress?: MatchProgress;
  campaignProgress?: CampaignProgress;
  /** 結果画面の前に見せ終えた所。top は勝敗と上位3人(後ろに表彰の場面が残っている) */
  seen?: 'verdict' | 'top';
}

export interface Screen2Handle {
  dispose(): void;
  /** 画面固有のパッド処理。true を返すと既定の処理をしない */
  onGamepad?(nav: UiNav): boolean;
  /** 画面の中で1段戻れる時だけ true を返す。false なら前の画面へ戻る */
  onBack?(): boolean;
}

export type ScreenMount = (host: Ui2Host, root: HTMLElement, opts?: ScreenOpenOpts) => Screen2Handle;

// 出撃の選択。旧UIと同じ形で保存する
export type LoadoutState = MenuSelection;

/** メニューの後ろの3D。描けない環境では無い(下敷きの絵だけになる) */
export interface MenuScene {
  readonly shown: boolean;
  onShown: ((shown: boolean) => void) | null;
  setView(view: LobbyView, cut?: boolean): void;
  /** オープニングからタイトルへ切り替わる瞬間のカメラの引き */
  arrive(): void;
  /** 兵士が持つ銃 */
  setHold(pick: LobbyWeaponPick): void;
  /** 作業台の上に出す物 */
  setBench(pick: LobbyWeaponPick | { readonly grenade: GrenadeKind } | null): void;
  spin(dx: number, dy: number): void;
  pointer(x: number, y: number): void;
  readonly sprites: {
    peek(weaponId: string): HTMLCanvasElement | undefined;
    get(weaponId: string): Promise<HTMLCanvasElement | null>;
  };
}

export interface Ui2Host {
  readonly settings: Settings;
  readonly profile: Profile;
  readonly callbacks: MenuCallbacks;
  readonly input: Input;
  readonly scene: MenuScene | null;
  reducedMotion(): boolean;
  /** 画面を移る */
  open(id: Screen2Id, opts?: ScreenOpenOpts): void;
  back(): void;
  /** 画面いっぱいの写真。null で3Dの格納庫に戻す */
  setPhoto(src: string | null, thumb?: string): void;
  /** 出撃の選択。書き換えたら saveLoadout で残す */
  readonly loadout: LoadoutState;
  saveLoadout(): void;
  /** 今の選択のまま出撃する */
  deploy(): void;
}

// main.ts が使うメニューの公開面
export interface MenuApi {
  showMain(): void;
  showPause(): void;
  showResult(result: MatchResult, progress: MatchProgress, seen?: 'verdict' | 'top'): void;
  showMissionResult(result: MatchResult, progress: CampaignProgress, seen?: 'verdict' | 'top'): void;
  showBriefing(mission: MissionDef): void;
  handleGamepad(nav: UiNav): void;
  hide(): void;
  attachBg(bg: SpaceBg): void;
  /** 次の出撃で使いそうなステージ、モード、武器(先読み用)。旧UIは持たない */
  peekIntent?(): { stageId: string; mode: string; weapons?: readonly string[]; attachments?: readonly string[] };
  /** 試合で使う形を待ち時間に少しずつ作る。作り終えたら true */
  prewarm?(budgetMs: number): boolean;
}

export type {
  CampaignProgress,
  Difficulty,
  GameMode,
  GrenadeKind,
  Input,
  MatchProgress,
  MatchResult,
  MenuCallbacks,
  MenuSelection,
  MissionDef,
  Profile,
  Settings,
  UiNav,
};
