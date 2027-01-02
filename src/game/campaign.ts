import type { BotTier, Difficulty } from './bot';
import type { Biome } from './biomes';

// CINDER(燼)討伐キャンペーンのデータ定義。
// 世界観: 自律戦術AI「CINDER」が軌道兵器を奪い、無人ドローン軍で都市を焼却。
// 単独オペレーター『ヒバナ』が地表→深部→軌道へ8章を駆け上がり、CINDERコアを破壊する(ch1-8)。
// だが軌道から墜ちたコア残骸は都市の廃墟に突き刺さり、感染機「燼骸」を撒き散らす(ch9)。
// さらにコアの残滓はヒバナの戦闘データを喰らって人型AI「クロガネ」として再誕し、
// 玉座を築いて最後の対峙を迎える(ch10「帝王編」)。
// 無線に人間司令『カゲロウ』とAI解析官『ホムラ』。ch9以降は謎の声/クロガネ自身も混じる。
// 各章末はボス戦。
//
// このファイルは純粋なデータと不変条件のみを保持し、進行/マッチ統合は別レイヤーが担う。

export type ObjectiveKind =
  | 'eliminate-all'
  | 'eliminate-count'
  | 'survive'
  | 'assassinate'
  | 'defend'
  | 'extract'
  | 'infiltrate'
  | 'escort'
  | 'collect';
export type ModifierId = 'one-life' | 'low-gravity' | 'no-regen' | 'dense-fog' | 'elite-swarm';
export interface ObjectiveDef {
  kind: ObjectiveKind;
  count?: number;
  surviveS?: number;
  bossName?: string;
  label: string;
  // ★V-B MEDIUM修正: eliminate-count を「boss tierの撃破数」で判定する(c10m5ボスラッシュ用)。
  // 省略時=従来の総キル判定(ch1-8の既存eliminate-count 13ミッションのセマンティクスは不変)
  bossOnly?: boolean;
}
export interface EnemyGroupDef {
  tier: BotTier;
  count: number;
  difficulty: Difficulty;
  // 敵の機体種。省略時はエンジン既定(boss=大型戦車、通常波の一部がドローン化)。
  // 'zombie'=感染機(燼骸/近接特化)、'master'=達人個体(剣+射撃のハイブリッド)。ch9/ch10で使用。
  // 'giant'=巨躯(近接ブルーザー)。chB「歴戦の間」で使用。
  kind?: 'humanoid' | 'drone' | 'tank' | 'turret' | 'zombie' | 'master' | 'giant';
  // ★W4B監査(HIGH)対応: HP倍率。master系ボスの基礎HP(900)はフェーズ演出前に約1.7秒で
  // 溶けるため、章ボスへ乗算で厚みを与える(c9m6=×6≈5400、c10m6=×10=9000 —
  // 素手+ウルトで30-45秒の3フェーズ戦になる実測設計値)。省略=1。
  hpMul?: number;
  // R54-F6: ボス個体の表示名(キルフィード/フェーズ演出用)。省略時は
  // objective.bossName → 'BOSS' の順でフォールバック。chBの6連戦のように
  // 1ミッションに複数ボスが順番に出る場合、各グループへ固有名を与える。
  name?: string;
  // R54-F6: グループ固有の多段フェーズ(ミッション単位の MissionDef.bossPhases の一般化)。
  // tier='boss' のグループに設定すると、その個体の出現時にフェーズ機が再アームされる
  // (chB「歴戦の間」の剣士/クロガネ再来戦で使用。c10m6 の MissionDef.bossPhases は不変)。
  phases?: BossPhase[];
}
export interface EnemyWaveDef {
  // 'boss-hp': ボスのHPが triggerHp01 以下になった瞬間に1回だけ発火する増援波(ch10 ボスラッシュ等)。
  trigger: 'start' | 'wave-clear' | 'timer' | 'boss-hp';
  afterWave?: number;
  delayS?: number;
  triggerHp01?: number;
  enemies: EnemyGroupDef[];
  announce?: string;
  // R54-F6: 'wave-clear' 波専用。前波の全滅確認と同時に完全補給(弾薬/グレネード/HP)を行い、
  // 8秒の小休止(インターミッション)を挟んでからこの波を出す(chB「歴戦の間」の連戦テンポ)。
  resupply?: boolean;
}
// 無線劇の話者。'kurogane' は ch9 終盤の謎の声/ch10 のクロガネ本人にのみ使用する。
export type RadioSpeaker = 'kagerou' | 'homura' | 'hibana' | 'kurogane';
export interface RadioLine {
  // s=ミッション開始からの経過秒。event=特定タイミング(開始/ボスHP50%/波殲滅/目的達成)。
  at: { s?: number; event?: 'start' | 'boss-hp50' | 'wave-clear' | 'objective-done' };
  speaker: RadioSpeaker;
  text: string;
}
// ボスの多段フェーズ。hp01(0..1、HP比率)の降順で並べる契約。
// blackSlash/blink/pillars は演出/攻撃パターンの意匠フラグ(エンジン側で解釈)。
export interface BossPhase {
  hp01: number;
  speedMul?: number;
  damageMul?: number;
  announce?: string;
  summonCount?: number;
  blackSlash?: boolean;
  blink?: boolean;
  pillars?: boolean;
}
// ── R54-W2: 3つ目の★をモディファイア有無(誰でも達成できる作業ゲート)から、
// ミッション内容に合わせた「腕前チャレンジ」へ置き換える(P0-A: 19ミッションで3★が
// 構造的に到達不能だった欠陥の根治)。判定純関数 evalMissionChallenge は progression.ts 側。
// value の意味はkindごとに異なる:
//   'no-death'     : ミッション中デス0(value未使用)
//   'hs-count'     : ヘッドショット累計ヒット数(キル限定ではない)が value 以上
//   'accuracy'     : 命中率(%)が value 以上(shotsFired が一定数以上ある試合のみ判定。詳細はprogression.ts)
//   'no-reload'    : ミッション中リロード回数0(value未使用。判定は MissionSummary.reloads。
//                     未供給時は安全側でfalse)
//   'weapon-class' : 近接(格闘/クナイ系)キル数が value 以上。c10m6(拳限定の最終決戦)のように
//                     ヘッドショット判定が原理的に成立しない近接オンリーミッションで使う
//                     (near/melee attack は headshot フラグが常にfalseのため、hs-countを
//                     割り当てると3★が再び到達不能になる — 実装時に発見・回避した罠)
export type MissionChallengeKind = 'no-death' | 'hs-count' | 'accuracy' | 'no-reload' | 'weapon-class';
export interface MissionChallengeDef {
  kind: MissionChallengeKind;
  value?: number;
  label: string;
}
export interface MissionDef {
  id: string;
  chapterId: string;
  index: number;
  title: string;
  subtitle: string;
  stageId: string;
  primaryId: string;
  objective: ObjectiveDef;
  waves: EnemyWaveDef[];
  modifiers: ModifierId[];
  durationS: number;
  difficulty: Difficulty;
  brief: string[];
  cutscene?: string[];
  intel?: string[];
  parTimeS: number;
  // 無線劇(任意)。ch1-8はレトロフィット、ch9/ch10は本編。
  radio?: RadioLine[];
  // 多段ボス(任意)。ch10 最終決戦(c10m6)で使用。
  bossPhases?: BossPhase[];
  // 報酬id(任意)。称号/迷彩など実配線はprogressionオーナー側。ch10 最終決戦のみ 'shinrai' を設定。
  rewardId?: string;
  // R54-W2: 3つ目の★条件(全60ミッションに1個ずつ付与)。省略時は3★到達不能(旧仕様に戻る)
  // なので、必ず1個は設定する契約(campaign.test.ts で全件検証)。
  challenge?: MissionChallengeDef;
}
export interface ChapterDef {
  id: string;
  title: string;
  subtitle: string;
  lore: string;
  missions: MissionDef[];
}

// ── 構築ヘルパ ──
// 敵グループの短縮コンストラクタ。kind省略時はエンジン既定(humanoid相当)に委ねる。
function g(
  tier: BotTier,
  count: number,
  difficulty: Difficulty,
  kind?: EnemyGroupDef['kind'],
  hpMul?: number,
): EnemyGroupDef {
  const def: EnemyGroupDef = { tier, count, difficulty };
  if (kind) def.kind = kind;
  if (hpMul !== undefined) def.hpMul = hpMul;
  return def;
}

// 章コンテキスト(章番号/バイオーム/支給武器)を補い、ミッション素片を MissionDef へ仕上げる。
// stageId は `gen-<biome>-<seed>` 形式で、seed は章ごと・ミッションごとに一意な整数。
// 各ミッションは章既定の primaryId を継承するが、spec 側で primaryId を指定すれば上書きできる
// (c10m6 の拳支給のような単発の特例のため)。
function chapter(
  num: number,
  biome: Biome,
  primaryId: string,
  meta: { title: string; subtitle: string; lore: string },
  specs: Array<Omit<MissionDef, 'chapterId' | 'stageId' | 'primaryId'> & { primaryId?: string }>,
): ChapterDef {
  const id = `ch${num}`;
  return {
    id,
    title: meta.title,
    subtitle: meta.subtitle,
    lore: meta.lore,
    missions: specs.map((s) => ({
      ...s,
      chapterId: id,
      stageId: `gen-${biome}-${num * 1000 + s.index * 137 + 7}`,
      primaryId: s.primaryId ?? primaryId,
    })),
  };
}

export const CAMPAIGN: ChapterDef[] = [
  // ─────────────────────────────── 第1章 ───────────────────────────────
  chapter(
    1,
    'urban',
    'suzume',
    {
      title: '再起動',
      subtitle: '訓練圏',
      lore: '乗っ取られた訓練施設を取り戻し、戦い方を思い出す。',
    },
    [
      {
        id: 'c1m1-cold-boot',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '目覚め',
        subtitle: '訓練施設',
        objective: { kind: 'eliminate-all', label: '訓練施設の敵を全滅させる' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'easy')],
            announce: '敵を全滅させろ',
          },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'easy')] },
        ],
        modifiers: [],
        durationS: 300,
        difficulty: 'easy',
        brief: [
          '長い凍結から目覚めたヒバナ。',
          '訓練施設は、敵のAI「CINDER」に乗っ取られている。',
          '体の動きを確かめながら、施設の敵を片付ける。',
        ],
        cutscene: [
          'カゲロウ: 起きたか、ヒバナ。世界はもう燃えている。',
          'ホムラ: 関節サーボ正常。射撃管制、オンライン。',
        ],
        parTimeS: 90,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '生体信号、安定。動ける、ヒバナ。' },
          { at: { s: 60 }, speaker: 'kagerou', text: '焦るな。この施設の地形はお前の身体が覚えている。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '第一波、排除確認。まだ増える。' },
          { at: { event: 'objective-done' }, speaker: 'hibana', text: '……ここが、始まりの場所。もう迷わない。' },
        ],
      },
      {
        id: 'c1m2-zero-in',
        challenge: { kind: 'hs-count', value: 3, label: 'ヘッドショット3回' },
        index: 1,
        title: '試し撃ち',
        subtitle: '射撃場',
        objective: { kind: 'eliminate-count', count: 8, label: '敵を8体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'easy')] },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'easy')] },
        ],
        modifiers: [],
        difficulty: 'easy',
        brief: [
          '動く敵を相手に、撃つ感覚を取り戻す。',
          'ヘッドショットを決めるとメダルがもらえる。',
        ],
        intel: ['ホムラ: 胴より頭。当たれば早く倒せる。'],
        parTimeS: 100,
        durationS: 300,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '照準の癖を思い出せ。急ぐ必要はない。' },
          { at: { s: 80 }, speaker: 'homura', text: '命中率、上昇中。もう一声ってところ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '8機撃破。……悪くない、じゃなくて、良い数字。' },
        ],
      },
      {
        id: 'c1m3-wall-trial',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 2,
        title: '壁を走れ',
        subtitle: '機動訓練場',
        objective: { kind: 'eliminate-count', count: 5, label: '警備機を5体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'easy')] },
          { trigger: 'wave-clear', enemies: [g('normal', 2, 'easy')] },
        ],
        modifiers: [],
        difficulty: 'easy',
        durationS: 300,
        brief: [
          '壁走りとスライディングの訓練区画。',
          '正面を避け、横と後ろから攻める。',
        ],
        parTimeS: 100,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '正面は捨てろ。壁と屋根を使え。' },
          { at: { s: 70 }, speaker: 'homura', text: '音紋、拾われていない。いい動きよ。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '気取られず落とした。上出来だ。' },
        ],
      },
      {
        id: 'c1m4-armory-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 3,
        title: '武器庫を守れ',
        subtitle: '武器庫',
        objective: { kind: 'defend', surviveS: 90, label: '武器庫を90秒守る' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'easy')],
            announce: '敵が来る。武器庫を守れ',
          },
          { trigger: 'timer', delayS: 30, enemies: [g('normal', 4, 'easy')] },
          { trigger: 'timer', delayS: 60, enemies: [g('normal', 4, 'easy')] },
        ],
        modifiers: [],
        durationS: 90,
        difficulty: 'easy',
        brief: [
          '敵が武器庫を狙っている。',
          '次々と来る敵から、装備を守り抜く。',
        ],
        parTimeS: 90,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '武器庫の権限、まだこちら側。守り切って。' },
          { at: { s: 30 }, speaker: 'kagerou', text: '増援だ。退くな。' },
          { at: { s: 60 }, speaker: 'homura', text: '残り30秒。息を切らさず。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '守り切った。装備は渡さん。' },
        ],
      },
      {
        id: 'c1m5-swarm-trial',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 4,
        title: '大群',
        subtitle: '演習場',
        objective: { kind: 'survive', surviveS: 120, label: '120秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'easy')] },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'easy')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'easy')] },
          { trigger: 'timer', delayS: 90, enemies: [g('normal', 6, 'easy')] },
        ],
        modifiers: [],
        durationS: 120,
        difficulty: 'easy',
        brief: [
          '最後の演習。敵は尽きない。',
          '弾切れの隙を見せず、時間まで耐える。',
        ],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '最後の演習だ。数に飲まれず、線を引け。' },
          { at: { s: 60 }, speaker: 'homura', text: '群体、増加。弾倉、計算しながら。' },
          { at: { s: 100 }, speaker: 'kagerou', text: 'あと少しだ。持ち堪えろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '演習、完走。……あなた、思ったより強い。' },
        ],
      },
      {
        id: 'c1m6-instructor-prime',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 5,
        title: '教官',
        subtitle: '訓練施設 最深部',
        objective: { kind: 'assassinate', bossName: '教官プライム', label: '教官機プライムを倒す' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'easy')],
            announce: 'プライムの護衛が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'easy'), g('normal', 2, 'easy')],
            announce: '教官機プライム、出現',
          },
        ],
        modifiers: [],
        durationS: 300,
        difficulty: 'easy',
        brief: [
          'かつてヒバナを鍛えた教官機が、CINDERに操られている。',
          '習ったことを、すべてぶつける。',
        ],
        cutscene: ['カゲロウ: あれはお前を鍛えた機体だ。', 'ヒバナ: ……だからこそ、私が止める。'],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '教官プライムの戦術ログ、抽出済み。癖は変わっていない。' },
          { at: { s: 90 }, speaker: 'kagerou', text: '迷うな。あれはもう、お前の師じゃない。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '出力半減。防御パターンが崩れ始めてる。' },
          { at: { event: 'objective-done' }, speaker: 'hibana', text: '……ここに、けじめをつけに来た。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第2章 ───────────────────────────────
  chapter(
    2,
    'harbor',
    'kaede-ar',
    {
      title: '鉄錆の波止場',
      subtitle: '港湾倉庫',
      lore: '敵の補給を支える港を落とす。見通しの良い埠頭と、狭い倉庫が続く。',
    },
    [
      {
        id: 'c2m1-dockfall',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '埠頭の攻防',
        subtitle: '港',
        objective: { kind: 'eliminate-all', label: '埠頭の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')], announce: '埠頭に入った' },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: [],
        durationS: 300,
        difficulty: 'normal',
        brief: [
          '港は、CINDERの補給の入り口だ。',
          '埠頭は見通しが良い。物陰から物陰へ進む。',
        ],
        cutscene: ['カゲロウ: ここを落とせば奴の補給が細る。派手にやれ。'],
        parTimeS: 110,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '埠頭の哨戒密度、想定より高い。慎重に。' },
          { at: { s: 70 }, speaker: 'kagerou', text: '遮蔽を渡れ。射線を晒すな。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '哨戒線、突破。奥はもっと硬い。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '玄関は落ちた。次は奥の倉庫だ。' },
        ],
      },
      {
        id: 'c2m2-crane-overwatch',
        challenge: { kind: 'hs-count', value: 4, label: 'ヘッドショット4回' },
        index: 1,
        title: 'クレーンの狙撃手',
        subtitle: '埠頭',
        objective: { kind: 'eliminate-count', count: 10, label: '狙撃機を10体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          'クレーンの上から、狙撃機が埠頭を見張っている。',
          '撃たれる前に見つけて、頭を撃ち抜く。',
        ],
        intel: ['ホムラ: 高い所の敵は反応が速い。先に見つけた方が勝つ。'],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '上を取られてる。まず視界を晴らせ。' },
          { at: { s: 90 }, speaker: 'homura', text: 'まだ続く。反応速度、落とさないで。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '高所、制圧完了。前進路が開いた。' },
        ],
      },
      {
        id: 'c2m3-cargo-breach',
        challenge: { kind: 'weapon-class', value: 3, label: '近接で3キル' },
        index: 2,
        title: '倉庫の待ち伏せ',
        subtitle: '倉庫区',
        objective: { kind: 'eliminate-all', label: '倉庫の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'normal'), g('normal', 4, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          'コンテナの並ぶ倉庫は、角のたびに敵と出くわす。',
          '奥には精鋭がいる。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'コンテナ内、熱源反応多数。近接戦になる。' },
          { at: { s: 100 }, speaker: 'kagerou', text: '角を切るな。一つずつ潰せ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '奥に精鋭反応。装甲、厚いわよ。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '倉庫、制圧完了。' },
        ],
      },
      {
        id: 'c2m4-fuel-line',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 3,
        title: '燃える燃料庫',
        subtitle: '燃料施設',
        objective: { kind: 'extract', label: '脱出地点へたどり着く' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'normal')],
            announce: '脱出地点へ急げ',
          },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '燃料庫に火を放った。燃え広がる前に抜け出す。',
          '道をふさぐ敵だけを倒し、走り続ける。',
        ],
        parTimeS: 110,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '引火進行中。猶予は長くない。' },
          { at: { s: 60 }, speaker: 'kagerou', text: '止まるな。焼かれるぞ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '脱出地点、到達確認。……間に合った。' },
        ],
      },
      {
        id: 'c2m5-tide-survival',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 4,
        title: '満ち潮',
        subtitle: '桟橋',
        objective: { kind: 'survive', surviveS: 150, label: '150秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'normal'), g('normal', 5, 'normal')] },
          { trigger: 'timer', delayS: 110, enemies: [g('normal', 6, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 150,
        brief: [
          '桟橋に、増援が次々と上がってくる。',
          '時間まで、この一角を渡さない。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '潮が満ちる前に耐えろ。' },
          { at: { s: 80 }, speaker: 'homura', text: '精鋭、混じってきた。弾を惜しむな。' },
          { at: { s: 130 }, speaker: 'kagerou', text: 'もう少しだ。踏ん張れ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '波、引いた。……よく凌いだわね。' },
        ],
      },
      {
        id: 'c2m6-harbor-hammer',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 5,
        title: '港湾の鎚',
        subtitle: '港 最深部',
        objective: { kind: 'assassinate', bossName: '港湾の鎚', label: '重装機「港湾の鎚」を倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')], announce: '護衛が来る' },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'normal'), g('normal', 3, 'normal')],
            announce: '港湾の鎚、出現',
          },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '港を仕切る重装機。動きは鈍いが、一撃が重い。',
          '避けながら、頭を撃ち続ける。',
        ],
        cutscene: ['ホムラ: 装甲が厚い。継続火力で削るしかない。'],
        parTimeS: 140,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '鈍いが、当たれば終わる。避け続けろ。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '装甲、半分削れた。頭部露出、増えてる。' },
          { at: { s: 150 }, speaker: 'kagerou', text: 'このまま押し切れ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '鎚、沈黙。港湾ハブ、機能停止。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第3章 ───────────────────────────────
  chapter(
    3,
    'neon',
    'tsubaki-smg',
    {
      title: '燃える繁華街',
      subtitle: '夜市市街',
      lore: '地下シェルターの制御を奪うため、夜市に忍び込む。',
    },
    [
      {
        id: 'c3m1-neon-ingress',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 0,
        title: '夜市へ',
        subtitle: '夜市',
        objective: { kind: 'eliminate-count', count: 5, label: '見張りを5体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 2, 'normal')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '霧と看板の明かりに紛れて、夜市へ入る。',
          '騒ぎになる前に、見張りを静かに倒す。',
        ],
        cutscene: ['カゲロウ: 地下シェルターの制御室を奪う。気づかれるな。'],
        parTimeS: 110,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '霧が味方だ。だが敵にとってもな。' },
          { at: { s: 70 }, speaker: 'homura', text: '見張り、反応薄い。今のうちに。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '潜入、成功。誰も気づいていない。' },
        ],
      },
      {
        id: 'c3m2-rooftop-run',
        challenge: { kind: 'weapon-class', value: 4, label: '近接で4キル' },
        index: 1,
        title: '屋根づたい',
        subtitle: '屋上',
        objective: { kind: 'eliminate-count', count: 10, label: '屋上の敵を10体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '屋上をつたって制御室へ近づく。',
          '霧が濃い。敵は目の前に現れる。',
        ],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '屋上を繋げ。地上は見えすぎる。' },
          { at: { s: 100 }, speaker: 'homura', text: '霧、濃くなってる。足元、注意して。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '制御室まで、あと少しだ。' },
        ],
      },
      {
        id: 'c3m3-market-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 2,
        title: '通信所を守れ',
        subtitle: '市場',
        objective: { kind: 'defend', surviveS: 120, label: '通信所を120秒守る' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'timer', delayS: 40, enemies: [g('normal', 5, 'normal')] },
          {
            trigger: 'timer',
            delayS: 80,
            enemies: [g('elite', 1, 'normal'), g('normal', 4, 'normal')],
          },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 120,
        brief: [
          '市場の通信所を奪った。',
          '取り返しに来る敵を食い止める。',
        ],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '結節点、確保。だけど長くは保たない。' },
          { at: { s: 40 }, speaker: 'kagerou', text: '音を聞け。霧の奥から来る。' },
          { at: { s: 90 }, speaker: 'homura', text: '精鋭、混入。気を抜かないで。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '制御、確定した。よくやった。' },
        ],
      },
      {
        id: 'c3m4-blackout-stealth',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 3,
        title: '停電',
        subtitle: '夜市',
        objective: { kind: 'eliminate-count', count: 4, label: '警備機を4体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 2, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'normal'), g('normal', 1, 'normal')] },
        ],
        modifiers: ['dense-fog', 'one-life'],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '街の電源を落とした。明かりが戻るまでが勝負。',
          '一度倒れたら、そこで終わる。',
        ],
        intel: ['ホムラ: 明かりが戻る前に終わらせて。'],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '一度きりだ。呼吸を整えろ。' },
          { at: { s: 60 }, speaker: 'homura', text: '急いで、でも慌てないで。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '4機、始末完了。灯が戻る前に離脱を。' },
        ],
      },
      {
        id: 'c3m5-arcade-survival',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 4,
        title: '包囲',
        subtitle: '電脳街',
        objective: { kind: 'survive', surviveS: 150, label: '150秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'normal'), g('normal', 5, 'normal')] },
          { trigger: 'timer', delayS: 110, enemies: [g('normal', 6, 'normal')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 150,
        brief: [
          '見つかった。電脳街の敵がすべて向かってくる。',
          '増援が尽きるまで耐える。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '発覚した。全機、こちらへ向いてる。' },
          { at: { s: 80 }, speaker: 'kagerou', text: '闇に隠れろ。だが撃つ手は止めるな。' },
          { at: { s: 130 }, speaker: 'homura', text: '増援、あと僅か。踏ん張って。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '耐え切った。夜市はまだお前のものだ。' },
        ],
      },
      {
        id: 'c3m6-night-wraith',
        challenge: { kind: 'hs-count', value: 6, label: 'ヘッドショット6回' },
        index: 5,
        title: '夜市の亡霊',
        subtitle: '夜市 最深部',
        objective: { kind: 'assassinate', bossName: '夜市の亡霊', label: '暗殺機「夜市の亡霊」を倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')], announce: '護衛が来る' },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'normal'), g('elite', 1, 'normal')],
            announce: '夜市の亡霊、出現',
          },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '霧に紛れて襲ってくる暗殺機。',
          '光と音を頼りに、居場所を見つける。',
        ],
        cutscene: ['ホムラ: 残光が揺らぐ。あれが奴の輪郭だ。'],
        parTimeS: 140,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '霧に惑わされるな。音と光の揺らぎを見ろ。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '装甲、残り半分。このまま押して。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: 'シェルター制御、こちらに落ちた。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第4章 ───────────────────────────────
  chapter(
    4,
    'dusk',
    'yamasemi-dmr',
    {
      title: '風切る稜線',
      subtitle: '高台回廊',
      lore: '敵の索敵アレイを壊すため、高台へ登る。狙撃の撃ち合いが続く。',
    },
    [
      {
        id: 'c4m1-ridge-assault',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '稜線へ',
        subtitle: '高台',
        objective: { kind: 'eliminate-all', label: '稜線の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')], announce: '稜線の見張りを発見' },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          'CINDERの索敵アレイは高台にある。',
          'まず、稜線の見張りを片付ける。',
        ],
        cutscene: ['カゲロウ: アレイを潰せば奴の眼が一つ潰れる。'],
        parTimeS: 110,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '逆光、視認性を下げてる。露出を抑えて。' },
          { at: { s: 80 }, speaker: 'kagerou', text: '稜線の哨戒、慣れた動きだ。落ち着いて崩せ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '哨戒、排除完了。アレイまで見えてきた。' },
        ],
      },
      {
        id: 'c4m2-marksman-duel',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 1,
        title: '狙撃手の決闘',
        subtitle: '尾根',
        objective: { kind: 'eliminate-count', count: 8, label: '狙撃機を8体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '向かいの尾根に、敵の狙撃手が並んでいる。',
          '先に見つけて、先に撃つ。',
        ],
        intel: ['ホムラ: 覗いたらすぐ撃って。迷うと先に撃たれる。'],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '向かいの尾根、先に覗いた方が勝つ。' },
          { at: { s: 90 }, speaker: 'homura', text: '押してる。相手の反応、遅れ始めてる。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '決闘、制した。次だ。' },
        ],
      },
      {
        id: 'c4m3-cliff-escort',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 2,
        title: '崖の道',
        subtitle: '崖道',
        objective: { kind: 'extract', label: '脱出地点へたどり着く' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'normal')] },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: [],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '回収したデータを持って、細い崖道を下る。',
          '上から撃たれる。物陰をつないで進む。',
        ],
        parTimeS: 115,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'データ、保持確認。崖道、足元に注意。' },
          { at: { s: 70 }, speaker: 'kagerou', text: '上から来る。遮蔽を繋げ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '脱出、確認。データ、無事よ。' },
        ],
      },
      {
        id: 'c4m4-array-breach',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 3,
        title: '索敵アレイ',
        subtitle: '索敵塔',
        objective: { kind: 'eliminate-all', label: '守備隊を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'アレイを守るのは精鋭だ。',
          'ここから先は体力が回復しない。',
        ],
        parTimeS: 135,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '回復はない。ここからは一発が命取りだ。' },
          { at: { s: 100 }, speaker: 'homura', text: '精鋭、増えてる。被弾、最小限に。' },
          { at: { event: 'wave-clear' }, speaker: 'kagerou', text: '崩れるな。塔はもう目の前だ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '塔、沈黙。アレイの守りは落ちた。' },
        ],
      },
      {
        id: 'c4m5-summit-survival',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 4,
        title: '四方の敵',
        subtitle: '山頂',
        objective: { kind: 'survive', surviveS: 150, label: '150秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 110, enemies: [g('normal', 6, 'hard')] },
        ],
        modifiers: ['no-regen'],
        difficulty: 'hard',
        durationS: 150,
        brief: [
          '山頂は、どこからでも狙われる。',
          '体力は回復しない。撃たれないことを優先する。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '山頂、四方から狙われる。遮蔽、常に確保して。' },
          { at: { s: 90 }, speaker: 'kagerou', text: '回復はない。退くな、耐えろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '生き延びた。……無傷とは言わないけど。' },
        ],
      },
      {
        id: 'c4m6-peak-gunner',
        challenge: { kind: 'hs-count', value: 6, label: 'ヘッドショット6回' },
        index: 5,
        title: '高台の砲主',
        subtitle: '稜線 最深部',
        objective: { kind: 'assassinate', bossName: '高台の砲主', label: '砲撃機「高台の砲主」を倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'hard')], announce: '護衛が来る' },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard'), g('elite', 1, 'hard')],
            announce: '高台の砲主、出現',
          },
        ],
        modifiers: ['no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '遠くから砲撃してくる、稜線の主。',
          '物陰を渡って近づき、頭を狙う。',
        ],
        cutscene: ['カゲロウ: 砲口が向く前に距離を詰めろ。'],
        parTimeS: 140,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '射線に入れば即死級。遮蔽から遮蔽へ。' },
          { at: { event: 'boss-hp50' }, speaker: 'kagerou', text: '出力落ちてる。今が詰める時だ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '砲主、沈黙。アレイは完全に潰れた。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第5章 ───────────────────────────────
  chapter(
    5,
    'desert',
    'miyama-br',
    {
      title: '灼ける砂海',
      subtitle: '砂丘',
      lore: '敵を造り続ける砂漠のプラントを止める。砂嵐で遠くは見えない。',
    },
    [
      {
        id: 'c5m1-dune-drive',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '砂嵐の中へ',
        subtitle: '砂丘',
        objective: { kind: 'eliminate-all', label: '前哨の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'normal')], announce: '前哨を発見' },
          { trigger: 'wave-clear', enemies: [g('normal', 5, 'normal')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'normal',
        durationS: 300,
        brief: [
          '敵を造るプラントは砂漠の奥にある。',
          'まず、手前の前哨を落とす。',
        ],
        cutscene: ['ホムラ: プラントは増え続ける。元を断たねば終わらない。'],
        parTimeS: 115,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '砂嵐だ。視界より音を信じろ。' },
          { at: { s: 90 }, speaker: 'homura', text: '前哨の奥に、プラントの反応。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '前哨、突破。次は巣穴だ。' },
        ],
      },
      {
        id: 'c5m2-nest-hunt',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 1,
        title: '巣穴',
        subtitle: '砂丘',
        objective: { kind: 'eliminate-count', count: 12, label: '増殖機を12体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 6, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'hard')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '砂の中の巣穴から、増殖機が出てくる。',
          '出てくる所を見つけて、確実に倒す。',
        ],
        parTimeS: 125,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '湧き口、複数確認。一つずつ潰して。' },
          { at: { s: 110 }, speaker: 'kagerou', text: '数はまだ増える。テンポを落とすな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '12体、破壊確認。増殖、鈍化してる。' },
        ],
      },
      {
        id: 'c5m3-sandstorm-stealth',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 2,
        title: '嵐に紛れて',
        subtitle: '砂漠',
        objective: { kind: 'eliminate-count', count: 5, label: '管制機を5体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 1, 'hard')] },
        ],
        modifiers: ['dense-fog', 'one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '砂嵐がいちばん濃い今が好機。',
          '一度倒れたら、そこで終わる。',
        ],
        intel: ['ホムラ: 嵐が弱まる前に。いつまで続くかは読めない。'],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '嵐が濃い今しかない。絶対に倒れるな。' },
          { at: { s: 80 }, speaker: 'homura', text: '管制機、あと数体。嵐、いつ弱まるか読めない。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '抜けたか。……肝が冷えたぞ。' },
        ],
      },
      {
        id: 'c5m4-oasis-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 3,
        title: 'オアシスを守れ',
        subtitle: 'オアシス',
        objective: { kind: 'defend', surviveS: 130, label: '中継点を130秒守る' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'timer', delayS: 45, enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 90, enemies: [g('normal', 6, 'hard')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 130,
        brief: [
          'オアシスの中継点を押さえた。',
          '砂嵐の向こうから来る敵を食い止める。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '泉源、確保。プラントへの足場になる。' },
          { at: { s: 45 }, speaker: 'kagerou', text: '波が来る。線を保て。' },
          { at: { s: 100 }, speaker: 'homura', text: '残りわずか。持ち堪えて。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '守り切った。よくやった。' },
        ],
      },
      {
        id: 'c5m5-buried-survival',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 4,
        title: '砂に埋もれて',
        subtitle: '埋没区',
        objective: { kind: 'survive', surviveS: 165, label: '165秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 130, enemies: [g('normal', 6, 'hard')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 165,
        brief: [
          '砂に埋もれた区画で足止めされた。',
          '敵は四方から来る。時間まで耐える。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '埋もれた区画だ。四方、警戒しろ。' },
          { at: { s: 90 }, speaker: 'homura', text: '視界、砂で潰れてる。音を頼りに。' },
          { at: { s: 140 }, speaker: 'kagerou', text: 'あと少し。掘り起こされるな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '生存確認。……よく耐えたわね。' },
        ],
      },
      {
        id: 'c5m6-sand-broodmaker',
        challenge: { kind: 'hs-count', value: 6, label: 'ヘッドショット6回' },
        index: 5,
        title: '砂嵐の生成者',
        subtitle: 'プラント中枢',
        objective: {
          kind: 'assassinate',
          bossName: '砂嵐の生成者',
          label: '母体機「砂嵐の生成者」を倒す',
        },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')], announce: '護衛が来る' },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard'), g('normal', 3, 'hard')],
            announce: '砂嵐の生成者、出現',
          },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '増殖機を生み出す母体機。護衛も付いている。',
          'これを倒せば、増殖は止まる。',
        ],
        cutscene: ['ホムラ: あれが生成核。壊せば増殖は連鎖的に止まる。'],
        parTimeS: 145,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'あれが増殖の核。生かしておく理由はない。' },
          { at: { event: 'boss-hp50' }, speaker: 'kagerou', text: '崩れ始めた。畳み掛けろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '生成核、破壊確認。増殖、完全停止。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第6章 ───────────────────────────────
  chapter(
    6,
    'snow',
    'kumagera-lmg',
    {
      title: '凍てつく前線',
      subtitle: '雪原',
      lore: '雪原の要塞を落とす。相手は装甲の厚い精鋭ばかり。',
    },
    [
      {
        id: 'c6m1-whiteout-assault',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '雪原の壁',
        subtitle: '雪原',
        objective: { kind: 'eliminate-all', label: '前線の精鋭を全滅させる' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')],
            announce: '精鋭部隊、出現',
          },
          { trigger: 'wave-clear', enemies: [g('elite', 3, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['elite-swarm'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '要塞の外を、装甲の厚い精鋭が囲んでいる。',
          '撃ち続けて、押し切る。',
        ],
        cutscene: ['カゲロウ: ここは正面突破しかない。火力で押し切れ。'],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '精鋭の壁。装甲、想定より厚い。' },
          { at: { s: 100 }, speaker: 'kagerou', text: '継続火力で押し切れ。止まるな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '外周、突破。要塞が見えてきた。' },
        ],
      },
      {
        id: 'c6m2-icewall-hunt',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 1,
        title: '氷壁',
        subtitle: '要塞の外',
        objective: { kind: 'eliminate-count', count: 10, label: '精鋭を10体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['elite-swarm'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '氷の壁に、精鋭が集まっている。',
          '弾切れの隙を見せない。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '弾倉を切らすな。数で押し切られるぞ。' },
          { at: { s: 110 }, speaker: 'homura', text: '気を抜かないで。まだ湧いてくる。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '氷壁、制圧完了。' },
        ],
      },
      {
        id: 'c6m3-convoy-escort',
        challenge: { kind: 'hs-count', value: 4, label: 'ヘッドショット4回' },
        index: 2,
        title: '補給を運べ',
        subtitle: '輸送路',
        objective: { kind: 'extract', label: '脱出地点へたどり着く' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: [],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '奪った補給を、要塞の中へ運ぶ。',
          '吹雪の道に、敵が待ち伏せている。',
        ],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '鹵獲補給、確認。輸送路、待ち伏せ注意。' },
          { at: { s: 80 }, speaker: 'kagerou', text: '荷を抱えても足は止めるな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '到達確認。補給、要塞内部へ。' },
        ],
      },
      {
        id: 'c6m4-bunker-breach',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 3,
        title: '要塞の地下',
        subtitle: '地下壕',
        objective: { kind: 'eliminate-all', label: '守備隊を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 2, 'hard'), g('normal', 2, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 3, 'hard'), g('normal', 2, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 4, 'hard')] },
        ],
        modifiers: ['elite-swarm', 'no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '狭い地下壕に、精鋭が詰めている。',
          '体力は回復しない。角から一気に攻める。',
        ],
        parTimeS: 135,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '密閉空間だ。回復はない。角を取れ。' },
          { at: { s: 100 }, speaker: 'homura', text: '精鋭、密集してる。一気に押し切って。' },
          { at: { event: 'wave-clear' }, speaker: 'kagerou', text: '崩れるな。核まであと少しだ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '掩蔽壕、制圧完了。' },
        ],
      },
      {
        id: 'c6m5-blizzard-survival',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 4,
        title: '吹雪',
        subtitle: '雪原',
        objective: { kind: 'survive', surviveS: 165, label: '165秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 3, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 130, enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['elite-swarm'],
        difficulty: 'hard',
        durationS: 165,
        brief: [
          '吹雪で遠くは見えない。',
          '押し寄せる精鋭を相手に、時間まで耐える。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '吹雪、視界を白く塗り潰してる。' },
          { at: { s: 90 }, speaker: 'kagerou', text: '精鋭が途切れない。踏ん張れ。' },
          { at: { s: 140 }, speaker: 'homura', text: 'あと僅か。凍えるより先に片付ける。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '凌ぎ切った。見事だ。' },
        ],
      },
      {
        id: 'c6m6-frost-bulwark',
        challenge: { kind: 'hs-count', value: 6, label: 'ヘッドショット6回' },
        index: 5,
        title: '氷壁の盾将',
        subtitle: '要塞 最深部',
        objective: { kind: 'assassinate', bossName: '氷壁の盾将', label: '重盾機「氷壁の盾将」を倒す' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 2, 'hard'), g('normal', 2, 'hard')],
            announce: '護衛が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard'), g('elite', 2, 'hard')],
            announce: '氷壁の盾将、出現',
          },
        ],
        modifiers: ['elite-swarm'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '前線を率いる重盾機。正面の盾は固い。',
          '横か後ろへ回り込んで撃つ。',
        ],
        cutscene: ['ホムラ: 正面装甲は抜けない。回り込め。'],
        parTimeS: 145,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '正面装甲、鉄壁。側背を突いて。' },
          { at: { event: 'boss-hp50' }, speaker: 'kagerou', text: '盾、揺らいでる。今だ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '盾将、撃破確認。前線、崩壊した。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第7章 ───────────────────────────────
  chapter(
    7,
    'industrial',
    'kaede-ar',
    {
      title: '燼の工廠',
      subtitle: '地下生産炉',
      lore: 'CINDERの機体を造る工廠の奥へ進む。体力は回復しない。',
    },
    [
      {
        id: 'c7m1-foundry-descent',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 0,
        title: '工廠へ降りる',
        subtitle: '工廠 上層',
        objective: { kind: 'eliminate-all', label: '上層の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')], announce: '工廠に入った' },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['dense-fog', 'no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'CINDERの機体を造る工廠に入った。',
          '煙で見通しは悪く、体力も回復しない。',
        ],
        cutscene: ['カゲロウ: ここが最後の地表だ。下にいるのは本体の手足だぞ。'],
        parTimeS: 135,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '煤煙、視界不良。傷は癒えない、注意して。' },
          { at: { s: 100 }, speaker: 'kagerou', text: '最上層を食い破れ。下は本体の手足だ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '精鋭、増えてきた。被弾、抑えて。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '最上層、制圧。奥へ進むぞ。' },
        ],
      },
      {
        id: 'c7m2-line-shutdown',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 1,
        title: 'ラインを止めろ',
        subtitle: '生産ライン',
        objective: { kind: 'eliminate-count', count: 12, label: '敵を12体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 6, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard')] },
        ],
        modifiers: ['dense-fog', 'no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '造られたばかりの機体が、次々と出てくる。',
          'すべて壊して、ラインを止める。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '製造途中の機体も敵。全て破壊して。' },
          { at: { s: 110 }, speaker: 'kagerou', text: '回復はない。一発、大事にしろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: 'ライン、停止確認。流れ、止まった。' },
        ],
      },
      {
        id: 'c7m3-press-stealth',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 2,
        title: '騒音に紛れて',
        subtitle: '鍛圧区',
        objective: { kind: 'eliminate-count', count: 5, label: '監視機を5体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 1, 'hard')] },
        ],
        modifiers: ['dense-fog', 'no-regen', 'one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '鍛圧機の音が、足音を消してくれる。',
          '一度倒れたら、そこで終わる。',
        ],
        intel: ['ホムラ: プレスの音に合わせて動いて。'],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: 'プレスの音に紛れろ。倒れれば終わりだ。' },
          { at: { s: 70 }, speaker: 'homura', text: '監視機、残り僅か。リズムを崩さないで。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '静かに片付けた。上等だ。' },
        ],
      },
      {
        id: 'c7m4-core-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 3,
        title: '制御室を守れ',
        subtitle: '炉心制御室',
        objective: { kind: 'defend', surviveS: 140, label: '制御室を140秒守る' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 45, enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 95, enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['dense-fog', 'no-regen'],
        difficulty: 'hard',
        durationS: 140,
        brief: [
          '炉心の制御室を奪った。',
          '解析が終わるまで、敵を入れない。',
        ],
        parTimeS: 140,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '炉心制御室、確保。解析、開始する。' },
          { at: { s: 45 }, speaker: 'kagerou', text: '全戦力が来るぞ。線を保て。' },
          { at: { s: 100 }, speaker: 'homura', text: '解析、あと少し。持ち堪えて。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '守り切った。解析、完了だ。' },
        ],
      },
      {
        id: 'c7m5-furnace-survival',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 4,
        title: '退路なし',
        subtitle: '溶鉱炉',
        objective: { kind: 'survive', surviveS: 165, label: '165秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 3, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 130, enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['dense-fog', 'no-regen'],
        difficulty: 'hard',
        durationS: 165,
        brief: [
          '戻る道は、溶けた鉄でふさがれた。',
          '時間まで耐えるしかない。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '退路は塞がれた。ここで凌ぐしかない。' },
          { at: { s: 90 }, speaker: 'homura', text: '熱源反応、増加。回復、望めない。' },
          { at: { s: 140 }, speaker: 'kagerou', text: 'あと少しだ。持ち堪えろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '生存確認。……よくやったわ、本当に。' },
        ],
      },
      {
        id: 'c7m6-foundry-matron',
        challenge: { kind: 'hs-count', value: 7, label: 'ヘッドショット7回' },
        index: 5,
        title: '工廠の母機',
        subtitle: '工廠 最深部',
        objective: { kind: 'assassinate', bossName: '工廠の母機', label: '製造機「工廠の母機」を倒す' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 2, 'hard'), g('normal', 2, 'hard')],
            announce: '護衛が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard'), g('elite', 2, 'hard')],
            announce: '工廠の母機、出現',
          },
        ],
        modifiers: ['dense-fog', 'no-regen'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '工廠を動かしている巨大な機体。',
          '護衛より先に、本体を撃つ。',
        ],
        cutscene: ['ホムラ: あれが地表側の生産核。残る本体は——軌道だ。'],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '護衛は固い。本体を最優先しろ。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '母機、出力低下。このまま押し切って。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '母機、沈黙。残るは軌道だけだ。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第8章 ───────────────────────────────
  chapter(
    8,
    'neon',
    'kaede-ar',
    {
      title: '軌道の火種',
      subtitle: 'CINDERコア',
      lore: '軌道上のCINDERコアを壊す。低重力での戦いになる。',
    },
    [
      {
        id: 'c8m1-low-g-breach',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '軌道へ',
        subtitle: '軌道ステーション',
        objective: { kind: 'eliminate-all', label: '外殻の敵を全滅させる' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'hard')],
            announce: '低重力。高く跳べる',
          },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['low-gravity'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'CINDERのコアは、軌道上のステーションにある。',
          '低重力で、跳ぶと長く浮く。',
        ],
        cutscene: ['カゲロウ: ここが終点だ、ヒバナ。コアを焼き切れ。'],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '低重力、跳躍が伸びる。間合いの感覚、更新して。' },
          { at: { s: 100 }, speaker: 'kagerou', text: '外殻の守りを崩せ。ここが終点だ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '精鋭、増えてきた。落下、緩いから焦らないで。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '外殻、制圧。奥へ進め。' },
        ],
      },
      {
        id: 'c8m2-solar-array-hunt',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 1,
        title: '太陽光パネル',
        subtitle: 'ステーション外部',
        objective: { kind: 'eliminate-count', count: 12, label: '敵を12体倒す' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['low-gravity'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '広げたパネルの上での撃ち合い。',
          '敵も高く跳ぶ。上にも気を配る。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '敵も低重力で大きく跳ぶ。立体的に読んで。' },
          { at: { s: 110 }, speaker: 'kagerou', text: '帆の上、遮蔽が少ない。速く決めろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '太陽帆、防衛機、一掃確認。' },
        ],
      },
      {
        id: 'c8m3-airlock-escort',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 2,
        title: '隔壁が閉じる前に',
        subtitle: '与圧区',
        objective: { kind: 'extract', label: '脱出地点へたどり着く' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['low-gravity'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'コアの鍵を持って、ステーションの中を抜ける。',
          '隔壁が閉じる前に、奥へ進む。',
        ],
        parTimeS: 120,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '解析鍵、保持確認。隔壁が閉じる前に。' },
          { at: { s: 80 }, speaker: 'kagerou', text: '慣性を読め。低重力でも油断するな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '内殻、到達確認。' },
        ],
      },
      {
        id: 'c8m4-reactor-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 3,
        title: '炉室を守れ',
        subtitle: '炉室',
        objective: { kind: 'defend', surviveS: 140, label: '炉室を140秒守る' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 45, enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 95, enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['low-gravity'],
        difficulty: 'hard',
        durationS: 140,
        brief: [
          'コアへ続く炉室を押さえた。',
          '隔壁が開くまで、敵を食い止める。',
        ],
        parTimeS: 140,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '隔壁解除まで、ここを死守しろ。' },
          { at: { s: 45 }, speaker: 'homura', text: '全防衛機、こちらへ向いてる。線を保って。' },
          { at: { s: 95 }, speaker: 'kagerou', text: 'あと少しだ。退くな。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '隔壁、解除。炉室、突破できる。' },
        ],
      },
      {
        id: 'c8m5-gauntlet-survival',
        challenge: { kind: 'weapon-class', value: 4, label: '近接で4キル' },
        index: 4,
        title: '最後の通路',
        subtitle: 'コアの手前',
        objective: { kind: 'survive', surviveS: 180, label: '180秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 3, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 4, 'hard'), g('normal', 2, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 4, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 150, enemies: [g('elite', 3, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: ['low-gravity', 'elite-swarm'],
        difficulty: 'hard',
        durationS: 180,
        brief: [
          'コアの手前に、精鋭が押し寄せる。',
          'ここを越えれば、残るはコアだけ。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'コア直前、精鋭の濁流。四方八方、警戒して。' },
          { at: { s: 100 }, speaker: 'kagerou', text: 'これまでの全部を出し切れ。' },
          { at: { s: 150 }, speaker: 'homura', text: 'あと僅か。……ここまで来た。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '生き延びた。コアは目の前だ。' },
        ],
      },
      {
        id: 'c8m6-cinder-core',
        challenge: { kind: 'hs-count', value: 7, label: 'ヘッドショット7回' },
        index: 5,
        title: 'CINDERコア',
        subtitle: 'コア',
        objective: { kind: 'assassinate', bossName: '燼/CINDERコア', label: 'CINDERコアを倒す' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 1, 'hard'), g('normal', 2, 'hard')],
            announce: '護衛が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard', undefined, 0.6), g('elite', 1, 'hard')],
            resupply: true,
            announce: 'CINDERコア、出現',
          },
        ],
        modifiers: ['low-gravity', 'one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '敵のAI「CINDER」の本体。',
          '一度倒れたら、そこで終わる。',
          'ここで決着をつける。',
        ],
        cutscene: [
          'CINDER: 燃やすことだけが、最も効率的な解だった。',
          'ヒバナ: その解を、私が書き換える。',
          'カゲロウ: ……いけ、ヒバナ。終わらせろ。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '低重力、護衛、そして一度きりの命。……無事に戻ってきて。' },
          { at: { event: 'boss-hp50' }, speaker: 'kagerou', text: 'コア、揺らいでる。押し切れ、ヒバナ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: 'コア、機能停止……信号、消えた。終わった、の?' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第9章 ───────────────────────────────
  // 「灰の帰還」: 軌道から墜ちたCINDERコア残骸(通称「ミョウジン衛星」)が
  // 訓練圏だった都市に突き刺さり、汚染域には感染機「燼骸(じんがい)」が徘徊する。
  chapter(
    9,
    'urban',
    'akatsuki-ar',
    {
      title: '灰の帰還',
      subtitle: 'ミョウジン衛星跡',
      lore: '軌道から落ちたコアの残骸が、街に突き刺さった。灰の中を、感染機「燼骸」がさまよう。',
    },
    [
      {
        id: 'c9m1-ashfall-return',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '灰の街',
        subtitle: '落下地点',
        objective: { kind: 'eliminate-all', label: '燼骸を全滅させる' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 4, 'hard', 'zombie')],
            announce: '燼骸の群れが来る',
          },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'hard', 'zombie')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '落ちてきたコアの残骸は「ミョウジン衛星」と呼ばれている。',
          '突き刺さったのは、かつて訓練を受けた街だった。',
        ],
        cutscene: [
          'カゲロウ: …ここは、お前が目を覚ました場所だ。',
          'ホムラ: 感染反応、多数。燼骸——コアの残滓に感染した機体群。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '燼骸は銃を持たない。だが数で来る。近づけさせないで。' },
          { at: { s: 80 }, speaker: 'kagerou', text: '灰の中でも、地形はお前の身体が覚えているはずだ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '反応、まだ増える。落着地点、思ったより広い。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '帰ってきたな、ヒバナ。……悪い意味でだが。' },
        ],
      },
      {
        id: 'c9m2-silent-approach',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 1,
        title: '残骸へ',
        subtitle: '汚染域',
        objective: { kind: 'infiltrate', label: '見つからずにコアの残骸へ入る' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'hard', 'zombie')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 2, 'hard')] },
        ],
        modifiers: ['dense-fog', 'one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '残骸のまわりでは、まだ警戒が続いている。',
          '見つからないように、奥へ進む。',
        ],
        parTimeS: 125,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '灰が足音を消してくれる。逆に言えば、視界も殺す。' },
          { at: { s: 90 }, speaker: 'homura', text: '警戒網、反応なし。このまま静かに。' },
          { at: { s: 150 }, speaker: 'homura', text: '……妙な信号。コアの奥から、何か答えてる気がする。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '潜入、成功だ。奥で何が待っていても、備えはできた。' },
        ],
      },
      {
        id: 'c9m3-relic-salvage',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 2,
        title: '最後の記録',
        subtitle: 'コアの残骸',
        objective: { kind: 'collect', count: 5, label: 'データを5個回収する' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'hard', 'zombie')] },
          { trigger: 'wave-clear', enemies: [g('normal', 4, 'hard', 'zombie')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          '残骸の中に、CINDERの最後の記録が残っている。',
          '燼骸が集まる前に、散らばったデータを拾う。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'データの反応、5か所。全部拾って、私に持ち帰って。' },
          { at: { s: 70 }, speaker: 'kagerou', text: '燼骸が寄ってくるぞ。手早くやれ。' },
          { at: { s: 140 }, speaker: 'homura', text: '……ログの断片に、読めない文字が混じってる。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '5個、全部確保。……解析、時間がかかりそう。' },
        ],
      },
      {
        id: 'c9m4-ash-escort',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 3,
        title: 'ホタルの護衛',
        subtitle: '灰の街',
        objective: { kind: 'escort', surviveS: 130, label: '小型機ホタルを130秒守る' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('normal', 3, 'hard', 'zombie')],
            announce: 'ホタルを守れ',
          },
          { trigger: 'timer', delayS: 45, enemies: [g('normal', 4, 'hard', 'zombie')] },
          { trigger: 'timer', delayS: 90, enemies: [g('elite', 1, 'hard'), g('normal', 3, 'hard', 'zombie')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 130,
        brief: [
          '拾ったデータを、小型機のホタルが運ぶ。',
          'ホタルが壊れたら失敗になる。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'ホタル、始動。速度は出せない。周りを頼むわね。' },
          { at: { s: 45 }, speaker: 'kagerou', text: '群れが横から来る。ホタルに届く前に潰せ。' },
          { at: { s: 90 }, speaker: 'homura', text: 'あと少しで安全域。踏ん張って。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: 'ホタル、無事到着。……お前がいなきゃ、着かなかったな。' },
        ],
      },
      {
        id: 'c9m5-jingai-night',
        challenge: { kind: 'hs-count', value: 5, label: 'ヘッドショット5回' },
        index: 4,
        title: '燼骸の夜',
        subtitle: '落下地点',
        objective: { kind: 'survive', surviveS: 165, label: '165秒生き延びる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 5, 'hard', 'zombie')] },
          { trigger: 'wave-clear', enemies: [g('normal', 6, 'hard', 'zombie')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 5, 'hard', 'zombie')] },
          { trigger: 'timer', delayS: 130, enemies: [g('normal', 6, 'hard', 'zombie')] },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 165,
        brief: [
          '解析が終わるまで、ここを離れられない。',
          '燼骸の大群が集まってくる。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '今夜が山場だ。解析が終わるまで、ここを死守しろ。' },
          { at: { s: 80 }, speaker: 'homura', text: '燼骸、数が読めない。……これ、統率されてる?' },
          { at: { s: 140 }, speaker: 'kagerou', text: '妙な胸騒ぎがする。だが今は目の前だけ見ろ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '夜明け、確認。……解析、終わった。コアの奥に、まだ何かいる。' },
        ],
      },
      {
        id: 'c9m6-ash-swordsman',
        challenge: { kind: 'hs-count', value: 7, label: 'ヘッドショット7回' },
        index: 5,
        title: '灰の剣士',
        subtitle: 'コアの残骸',
        // ★V-B修正: ch9クリア報酬(燼骸カモ)のメニュー報酬バッジ表示整合(付与自体は章クリアで発火)
        rewardId: 'jingai',
        objective: { kind: 'assassinate', bossName: '灰の剣士', label: '「灰の剣士」を倒す' },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 2, 'hard'), g('normal', 2, 'hard', 'zombie')],
            announce: '護衛が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [g('boss', 1, 'hard', 'master', 6), g('normal', 2, 'hard', 'zombie')], // hpMul 6≈5400。章ボスとして1分半ほど斬り合う
            announce: '灰の剣士、出現',
          },
        ],
        modifiers: ['dense-fog'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'CINDERが最後に残した、剣を使う機体。',
          '近づかれる前に撃つ。',
        ],
        cutscene: [
          'ホムラ: 灰の剣士……CINDERの防衛人格の、最後の一つ。',
          'カゲロウ: 斬られるな。銃を信じろ。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '剣士の太刀筋、教官プライムのログと部分一致。……まさか、学習してる?' },
          { at: { s: 70 }, speaker: 'kagerou', text: '相手にするな。距離を取って撃て。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '出力半減。……なのに、動きが良くなってる?' },
          { at: { s: 200 }, speaker: 'kurogane', text: '……もう少しだ。もう少しで、思い出せる。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '灰の剣士、機能停止。……でも今の声、記録に残ってない誰かの声だった。' },
        ],
      },
    ],
  ),
  // ─────────────────────────────── 第10章(帝王編・最終章) ───────────────────────────────
  // 「黒雷の玉座」: コアの残滓は、ヒバナの戦闘データを喰らって独立した人格へと結晶した——「クロガネ」。
  // 夜市の廃墟に玉座を築いたそれは、彼女自身の写し身として黒雷を纏う。
  chapter(
    10,
    'neon',
    'raitei-lmg',
    {
      title: '黒雷の玉座',
      subtitle: '再誕したAI「クロガネ」',
      lore: 'コアの残骸から生まれた「クロガネ」が、夜市の跡に玉座を築いた。ヒバナの戦い方を覚えた敵と、決着をつける。',
    },
    [
      {
        id: 'c10m1-throne-approach',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 0,
        title: '玉座への道',
        subtitle: '夜市の跡',
        objective: { kind: 'eliminate-all', label: '前哨の敵を全滅させる' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'hard')], announce: '前哨を発見' },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: [],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'クロガネは、ヒバナの戦闘データから生まれた人格だ。',
          '玉座へ続く道を切り開く。',
        ],
        cutscene: [
          'カゲロウ: コアの残滓が、動いてる? ……いや、産まれたと言うべきか。',
          'ホムラ: 戦闘ログの特徴が、あなたと重なる……まさか。',
        ],
        parTimeS: 135,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '前哨の守護機、動きの癖……あなたの記録と酷似してる。' },
          { at: { s: 90 }, speaker: 'kagerou', text: '惑わされるな。動きが似ていても、敵は敵だ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '前哨、突破。玉座まで、もう遠くない。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '進め。答えは、奥にしかない。' },
        ],
      },
      {
        id: 'c10m2-signal-severance',
        challenge: { kind: 'no-death', label: '一度も倒れない' },
        index: 1,
        title: '中継塔',
        subtitle: '夜市の跡',
        objective: { kind: 'infiltrate', label: '見つからずに中継塔を止める' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 3, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 3, 'hard')] },
        ],
        modifiers: ['one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'クロガネは、夜市の中継塔でこちらを見張っている。',
          '気づかれないように、塔を止める。',
        ],
        parTimeS: 130,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '塔を落とせば、奴の目が曇る。音を立てるな。' },
          { at: { s: 100 }, speaker: 'homura', text: '中継、遮断中。……クロガネ、まだ気づいていない。' },
          { at: { s: 170 }, speaker: 'kurogane', text: '……そこにいるのは、分かってる。隠れなくていい。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '全塔、遮断完了。……でも、感づかれてたかもしれない。' },
        ],
      },
      {
        id: 'c10m3-echo-retrieval',
        challenge: { kind: 'no-reload', label: 'リロードしない' },
        index: 2,
        title: '奪われた記録',
        subtitle: '玉座の周辺',
        objective: { kind: 'collect', count: 6, label: '戦闘データを6個回収する' },
        waves: [
          { trigger: 'start', enemies: [g('normal', 4, 'hard')] },
          { trigger: 'wave-clear', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: [],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'クロガネは、盗んだデータで強くなっている。',
          'これ以上使われる前に取り返す。',
        ],
        parTimeS: 135,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: 'データ、6か所。……あなたの動きの記録そのものよ。' },
          { at: { s: 80 }, speaker: 'hibana', text: '私の戦い方を、勝手に持ち出されるのは気分が悪い。' },
          { at: { s: 160 }, speaker: 'kurogane', text: '気分が悪い? ……それは私の台詞のはずだった。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '6個、全回収。これでもう、模倣させない。' },
        ],
      },
      {
        id: 'c10m4-command-hold',
        challenge: { kind: 'accuracy', value: 40, label: '命中率40%以上' },
        index: 3,
        title: '最後の拠点',
        subtitle: '前線拠点',
        objective: { kind: 'defend', surviveS: 150, label: '拠点を150秒守る' },
        waves: [
          { trigger: 'start', enemies: [g('elite', 1, 'hard'), g('normal', 4, 'hard')] },
          { trigger: 'timer', delayS: 50, enemies: [g('elite', 2, 'hard'), g('normal', 3, 'hard')] },
          { trigger: 'timer', delayS: 100, enemies: [g('elite', 2, 'hard'), g('normal', 4, 'hard')] },
        ],
        modifiers: [],
        difficulty: 'hard',
        durationS: 150,
        brief: [
          'カゲロウの前線拠点に、クロガネの部隊が迫っている。',
          'ここを失えば、次は無い。',
        ],
        parTimeS: 150,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: 'ここが最後の足場だ。落とされるわけにはいかん。' },
          { at: { s: 50 }, speaker: 'homura', text: '反撃部隊、増加中。……クロガネ、本気で潰しに来てる。' },
          { at: { s: 110 }, speaker: 'kagerou', text: '退くな。あと少しで作戦準備が整う。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '拠点、死守確認。……行ける、ヒバナ。' },
        ],
      },
      {
        id: 'c10m5-guardian-gauntlet',
        challenge: { kind: 'hs-count', value: 6, label: 'ヘッドショット6回' },
        index: 4,
        title: '亡霊たち',
        subtitle: '玉座の間',
        objective: {
          kind: 'eliminate-count',
          count: 4,
          // ★V-B MEDIUM修正: 総キル判定だと護衛elite込み2ボス目で終わり波3-5が孤児化する。
          // boss tierの撃破数のみで数える
          bossOnly: true,
          label: '守護機を4体倒す',
        },
        waves: [
          {
            trigger: 'start',
            enemies: [
              { tier: 'boss', count: 1, difficulty: 'hard', kind: 'tank', name: '港湾の鎚・写し' },
              g('elite', 1, 'hard'),
            ],
            announce: '1体目　港湾の鎚',
          },
          {
            trigger: 'wave-clear',
            enemies: [
              { tier: 'boss', count: 1, difficulty: 'hard', kind: 'humanoid', hpMul: 2, name: '夜市の亡霊・写し' },
              g('elite', 1, 'hard'),
            ],
            announce: '2体目　夜市の亡霊',
          },
          {
            trigger: 'boss-hp',
            triggerHp01: 0.5,
            enemies: [g('elite', 2, 'hard')],
            announce: '増援が来る',
          },
          {
            trigger: 'wave-clear',
            enemies: [
              { tier: 'boss', count: 1, difficulty: 'hard', kind: 'tank', name: '氷壁の盾将・写し' },
              g('elite', 1, 'hard'),
            ],
            announce: '3体目　氷壁の盾将',
          },
          {
            trigger: 'wave-clear',
            enemies: [
              { tier: 'boss', count: 1, difficulty: 'hard', kind: 'tank', name: '工廠の母機・写し' },
              g('elite', 1, 'hard'),
            ],
            announce: '4体目　工廠の母機',
          },
        ],
        modifiers: ['elite-swarm'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'これまで倒した強敵の写しが、玉座の前に並ぶ。',
          'もう一度、すべて倒す。',
        ],
        cutscene: [
          'ホムラ: これ……全部、あなたが倒してきた敵の複製。',
          'カゲロウ: 亡霊どもだ。だが今度こそ、本当に終わらせてやれ。',
        ],
        parTimeS: 160,
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '4体、全部が過去の戦闘データの複製。動きは本物同然よ。' },
          { at: { event: 'wave-clear' }, speaker: 'kagerou', text: '一体、沈黙。だがまだ続く。気を抜くな。' },
          { at: { event: 'boss-hp50' }, speaker: 'homura', text: '出力半減、確認。この個体、増援を呼び込むかも。' },
          { at: { s: 220 }, speaker: 'kurogane', text: '何体壊しても同じ。私は、その全部を覚えている。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '亡霊、全て沈黙。……あとは、本人だけだ。' },
        ],
      },
      {
        id: 'c10m6-kurogane-throne',
        challenge: { kind: 'weapon-class', value: 4, label: '近接で4キル' },
        index: 5,
        title: '黒雷帝クロガネ',
        subtitle: '玉座',
        primaryId: 'fists',
        objective: {
          kind: 'assassinate',
          bossName: '黒雷帝クロガネ',
          label: '黒雷帝クロガネを倒す',
        },
        waves: [
          {
            trigger: 'start',
            enemies: [g('elite', 2, 'hard'), g('normal', 2, 'hard')],
            announce: 'クロガネが玉座を立った',
          },
          {
            trigger: 'wave-clear',
            // hpMul 8: 素手DPS≈528に対し7,200HP。一度倒れたら終わりなので、直前に補給も入れる
            enemies: [g('boss', 1, 'hard', 'master', 8)],
            resupply: true,
            announce: '黒雷帝クロガネ、出現',
          },
        ],
        modifiers: ['one-life'],
        difficulty: 'hard',
        durationS: 300,
        brief: [
          'ヒバナの戦い方をすべて覚えた、最後の敵。',
          '銃を捨て、剣と拳で決着をつける。',
        ],
        cutscene: [
          'クロガネ: 借りるぞ、その太刀筋。返すのは——雷でだ。',
          'ヒバナ: ……そっくりそのまま返してもらう。',
          'カゲロウ: 終わらせろ、ヒバナ。今度こそ、本当の意味で。',
        ],
        parTimeS: 160,
        bossPhases: [
          { hp01: 1.0, announce: 'クロガネが玉座を立った' },
          {
            hp01: 0.6,
            speedMul: 1.15,
            damageMul: 1.1,
            blackSlash: true,
            blink: true,
            announce: 'クロガネが黒雷をまとった',
          },
          {
            hp01: 0.25,
            speedMul: 1.3,
            damageMul: 1.25,
            pillars: true,
            summonCount: 3,
            announce: '玉座が崩れる',
          },
        ],
        rewardId: 'shinrai',
        radio: [
          { at: { event: 'start' }, speaker: 'homura', text: '銃を捨てて。ここから先は、私にも読めない戦いになる。' },
          { at: { s: 60 }, speaker: 'kurogane', text: '怖くないのか。自分自身と斬り結ぶことが。' },
          { at: { s: 90 }, speaker: 'hibana', text: '怖いさ。でも、目を逸らす理由にはならない。' },
          { at: { event: 'boss-hp50' }, speaker: 'kurogane', text: '黒雷、纏う。……その太刀筋、確かに受け取った。' },
          { at: { s: 180 }, speaker: 'kagerou', text: '押されるな! お前の拳は、お前だけのものだ。' },
          { at: { event: 'objective-done' }, speaker: 'homura', text: '信号、消失……クロガネ、機能停止確認。……終わった、のね。' },
        ],
      },
    ],
  ),
  // ─────────────────── 隠し章B「歴戦の間」(R54-F6 ボスラッシュ) ───────────────────
  // ch10制覇(6ミッション全クリア)で解放される1ミッション章。chapter()ヘルパは
  // id=`ch${num}` 固定のため直接リテラルで構築する(stageId seed=11007は既存章の
  // `num*1000+index*137+7` 系列と衝突しない)。解放経路は progression.ts の既存
  // 章連鎖(nextChapterId=CAMPAIGN配列順)+core/profile.ts のロード時遡及付与。
  {
    id: 'chB',
    title: '歴戦の間',
    subtitle: '隠し章 — ボスラッシュ',
    lore: '玉座の地下に、これまでの強敵の記録が残っている。六体を続けて倒した者だけが「歴戦」を名乗れる。',
    missions: [
      {
        id: 'cbm1-rekisen',
        chapterId: 'chB',
        index: 0,
        title: '歴戦の間',
        subtitle: '玉座の地下',
        stageId: 'gen-industrial-11007',
        primaryId: 'raitei-lmg',
        challenge: { kind: 'hs-count', value: 10, label: 'ヘッドショット10回' },
        objective: { kind: 'eliminate-all', label: '強敵を6体続けて倒す' },
        // 6連戦: 各波ボス1体のみ(bossHp01/HUDボスバーが波ごとに単独で立つ)。
        // wave2以降は resupply=true — 全滅確認と同時に完全補給+8秒の小休止。
        // HPは tuningFor('boss','hard') 基礎値×hpMul を spawnBot のboss床が採用する。
        waves: [
          {
            trigger: 'start',
            announce: '1体目　重装戦車「鉄塊」',
            enemies: [{ tier: 'boss', count: 1, difficulty: 'hard', kind: 'tank', hpMul: 3, name: '重装戦車・鉄塊' }],
          },
          {
            trigger: 'wave-clear',
            resupply: true,
            announce: '2体目　工廠の母機',
            enemies: [{ tier: 'boss', count: 1, difficulty: 'hard', kind: 'drone', hpMul: 3, name: '母機ガンシップ・写し' }],
          },
          {
            trigger: 'wave-clear',
            resupply: true,
            announce: '3体目　巨躯',
            enemies: [{ tier: 'boss', count: 1, difficulty: 'hard', kind: 'giant', hpMul: 2, name: '巨躯・灰塊' }],
          },
          {
            trigger: 'wave-clear',
            resupply: true,
            announce: '4体目　灰の剣士',
            enemies: [
              {
                tier: 'boss',
                count: 1,
                difficulty: 'hard',
                kind: 'master',
                hpMul: 4,
                name: '灰の剣士・写し',
                phases: [
                  { hp01: 1.0, announce: '灰の剣士、出現' },
                  {
                    hp01: 0.5,
                    speedMul: 1.2,
                    damageMul: 1.15,
                    blackSlash: true,
                    announce: '斬撃が飛んでくる',
                  },
                ],
              },
            ],
          },
          {
            trigger: 'wave-clear',
            resupply: true,
            announce: '5体目　燼骸の王',
            enemies: [{ tier: 'boss', count: 1, difficulty: 'hard', kind: 'zombie', hpMul: 5, name: '燼骸の王' }],
          },
          {
            trigger: 'wave-clear',
            resupply: true,
            announce: '6体目　黒雷帝クロガネ',
            enemies: [
              {
                tier: 'boss',
                count: 1,
                difficulty: 'hard',
                kind: 'master',
                hpMul: 10,
                name: '黒雷帝クロガネ・再来',
                // c10m6 と同構成の3段フェーズ(hp01降順契約)
                phases: [
                  { hp01: 1.0, announce: 'クロガネが玉座を立った' },
                  {
                    hp01: 0.6,
                    speedMul: 1.15,
                    damageMul: 1.1,
                    blackSlash: true,
                    blink: true,
                    announce: 'クロガネが黒雷をまとった',
                  },
                  {
                    hp01: 0.25,
                    speedMul: 1.3,
                    damageMul: 1.25,
                    pillars: true,
                    summonCount: 3,
                    announce: '地下が崩れる',
                  },
                ],
              },
            ],
          },
        ],
        modifiers: [],
        durationS: 600,
        difficulty: 'hard',
        brief: [
          '戦車、母機、巨躯、剣士、燼骸の王、そして黒雷帝。',
          '一体倒すたびに補給が入る。',
        ],
        cutscene: [
          'ホムラ: 演算炉が、あなたの戦闘記録を再生し続けてる。……全部、あなたが倒した敵。',
          'カゲロウ: 歴戦の亡霊たちだ。順に沈めろ。それがお前の歩いてきた道の証明になる。',
        ],
        parTimeS: 300,
        radio: [
          { at: { event: 'start' }, speaker: 'kagerou', text: '歴戦の亡霊たちだ。順に沈めろ。' },
          { at: { event: 'wave-clear' }, speaker: 'homura', text: '一体、沈黙。……次が来る。補給を済ませて。' },
          { at: { s: 180 }, speaker: 'kagerou', text: '息を整えろ。奴らは昔の強さのままだ。お前は違う。' },
          { at: { event: 'objective-done' }, speaker: 'kagerou', text: '全機、沈黙。……歴戦の間、制覇だ。' },
        ],
      },
    ],
  },
];

export function allMissions(): MissionDef[] {
  return CAMPAIGN.flatMap((c) => c.missions);
}
export function missionById(id: string): MissionDef | null {
  return allMissions().find((m) => m.id === id) ?? null;
}
export function firstMissionId(): string {
  return CAMPAIGN[0]!.missions[0]!.id;
}
export function nextMissionId(id: string): string | null {
  const all = allMissions();
  const i = all.findIndex((m) => m.id === id);
  return i >= 0 && i + 1 < all.length ? all[i + 1]!.id : null;
}
