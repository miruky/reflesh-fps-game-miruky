// メダルの表に英字や略語で入っている名前を、画面では日本語で出す
const NAMES: Readonly<Record<string, string>> = {
  'double-kill': 'ダブルキル', 'triple-kill': 'トリプルキル', 'fury-kill': '4連続キル', 'frenzy-kill': '5連続キル', 'super-kill': '6連続キル',
  'mega-kill': '7連続キル', 'ultra-kill': '8連続キル', 'kill-chain': '連続キル',
  bloodthirsty: '血に飢えた者', merciless: '情け無用', ruthless: '冷酷', relentless: '容赦なし', brutal: '蹂躙', unstoppable: '止まらない', nuclear: '殲滅者',
  'triple-feed': '一気に3人', 'quad-feed': '一気に4人', 'penta-feed': '一気に5人', 'mega-feed': '3秒で5人', 'hexa-feed': '一気に6人',
  'septa-feed': '一気に7人', 'octa-feed': '一気に8人', 'rampage-feed': '一気に10人',
  headshot: 'ヘッドショット', qhsf: 'ヘッドショット4連発', 'no-scope-hs': 'ノースコープでヘッドショット', 'qs-hs': 'クイックスコープでヘッドショット',
  'slide-hs': 'スライディングでヘッドショット', 'air-hs': '空中でヘッドショット', 'mag-all-hs': '1マガジン全弾ヘッドショット',
  'all-hs-life-5': 'ヘッドショットだけでノーデス5キル', 'all-hs-life-10': 'ヘッドショットだけでノーデス10キル', 'sharpshooter-25': 'ヘッドショット25連続',
  longshot: 'ロングショット', 'point-blank': '至近距離', 'close-extreme': '零距離', collateral: '2人抜き', revenge: 'リベンジ',
  'one-shot': '一撃必殺', 'one-shot-5': '一撃必殺5回', kaboom: '爆殺', scorched: '焼却', backstab: '背後から一突き', 'backstab-5': '背後から5回', 'stealth-5': '気づかれずに5キル',
  'no-scope': 'ノースコープ', quickscope: 'クイックスコープ', 'no-scope-10': 'ノースコープ10回', 'qs-master-10': 'クイックスコープ10回',
  skyfall: '空中キル', 'air-double': '空中で2連続キル', 'air-triple': '空中で3連続キル', 'air-snipe': '空中スナイプ', 'air-qs': '空中クイックスコープ',
  'wall-hunter': '壁走りキル', 'wall-double': '壁走りで2連続キル', 'wall-triple': '壁走りで3連続キル',
  'slide-kill': 'スライディングキル', 'slide-double': 'スライディングで2連続キル', 'slide-triple': 'スライディングで3連続キル',
  'slide-snipe': 'スライディングスナイプ', 'slide-qs': 'スライディングクイックスコープ', 'slide-air-kill': 'スライディングから空中キル',
  'blink-double': 'ブリンクで2連続キル', 'blink-triple': 'ブリンクで3連続キル', 'crouch-kill': 'しゃがみ撃ち', 'sprint-kill': '走りながらキル',
  overdrive: 'オーバードライブ', 'gravity-slam': 'グラビティスラム', 'air-slam-kill': '空中からグラビティスラム', ronin: '浪人', 'ronin-chain': '浪人の連鎖',
  'chain-god': '連鎖の神', 'chain-saver': '連鎖をつないだ', 'chain-comeback': '連鎖の復活', 'legend-run': '伝説の連鎖',
  'multi-style-5': '5通りの倒し方', 'all-class-kills': '全種類の武器でキル', 'combat-master': '5種類の武器でキル',
  'first-blood': 'ファーストブラッド', 'speed-opener': '開幕キル', 'reload-kill': 'リロード直後のキル', 'reload-3': 'リロード直後に3連続キル', 'last-bullet': '最後の1発',
  'clutch-kill': '土壇場のキル', 'low-hp-kill': '瀕死からキル', 'low-hp-20': '瀕死で20キル', 'immortal-15': '瀕死で15キル', 'immortal-25': '瀕死で25キル',
  'undying-20': 'ノーデスで20キル', 'undying-30': 'ノーデスで30キル', 'executioner-50': '1試合50キル', 'executioner-100': '1試合100キル',
  'no-damage-5': '無傷で5連続キル', 'no-damage-10': '無傷で10連続キル', 'flawless-combat': '無傷で10キル', 'ghost-25': '無傷で25キル',
  'perfect-life-5': '完璧な5連続キル', 'perfect-life-10': '完璧な10連続キル', 'perfect-life-20': '完璧な20連続キル', 'perfect-life-30': '完璧な30連続キル', 'perfect-mag-3': '無駄弾なしのマガジン3回',
  'shotgun-double': 'ショットガンで2連続キル', 'shotgun-triple': 'ショットガンで3連続キル', 'pistol-chain': 'ハンドガンで3連続キル', 'pistol-rampage': 'ハンドガンで5連続キル', 'exotic-rampage': '特殊兵装で3連続キル',
  'master-kill': '達人を撃破', 'giant-kill': '巨躯を撃破', 'giant-melee': '巨躯を近接で撃破', 'boss-slayer': 'ボスを撃破', 'kurogane-slayer': 'クロガネを撃破', 'variant-100': '変異体を100体撃破',
  'nemesis-mark': '宿敵あらわる', 'nemesis-kill': '宿敵を撃破', 'nemesis-revenge': '宿敵にリベンジ', 'tank-kill': '戦車を破壊', 'drone-kill': 'ドローンを撃墜', 'turret-kill': '砲台を破壊',
  'zombie-kill': 'ゾンビを撃破', 'zombie-master-100': 'ゾンビを100体撃破', 'survivor-10': 'ゾンビ ラウンド10', 'survivor-20': 'ゾンビ ラウンド20', 'wave-clean-5': '5ラウンド無傷',
  'pap-first': '初めての鍛神', 'pap-max': '鍛神を極めた', 'snd-ace': 'エース', 'ultimate-kill': 'アルティメットでキル',
};

const CLASSES: Readonly<Record<string, string>> = {
  ar: 'アサルト', smg: 'サブマシンガン', br: 'バトルライフル', lmg: 'ライトマシンガン', pistol: 'ハンドガン', marksman: 'マークスマン',
  sniper: 'スナイパー', shotgun: 'ショットガン', launcher: 'ランチャー', exotic: '特殊兵装',
};
const FORMS: Readonly<Record<string, string>> = { 'dark-emperor': '黒帝', de: '黒帝', raitei: '雷帝', kokurai: '黒雷帝', ult: 'アルティメット', hell: '超鬼畜' };

/** 数字や武器の種類が変わるだけの並び。[id の形, 名前の作り方] */
const PATTERNS: readonly (readonly [RegExp, (a: string, b: string) => string])[] = [
  [/^chain-(\d+)$/, (n) => `${n}連続キル`],
  [/^streak-(\d+)$/, (n) => `ノーデスで${n}キル`],
  [/^mag-(\d+)$/, (n) => `1マガジンで${n}キル`],
  [/^hs-streak-(\d+)$/, (n) => `ヘッドショット${n}連続`],
  [/^hs-feed-(\d+)$/, (n) => `ヘッドショット${n}連発`],
  [/^sniper-(\d+)m$/, (n) => `${n}mスナイプ`],
  [/^qs-(\d+)m$/, (n) => `${n}mクイックスコープ`],
  [/^(\w+)-longshot-b$/, (c) => `${CLASSES[c] ?? c}で遠距離キル`],
  [/^(\w+)-specialist$/, (c) => `${CLASSES[c] ?? c}の使い手`],
  [/^(dark-emperor|raitei|kokurai|ult|hell)-(\d+)$/, (f, n) => `${FORMS[f]}で${n}連続キル`],
  [/^(dark-emperor|raitei|kokurai|hell)-nodmg$/, (f) => `${FORMS[f]}で無傷`],
  [/^(dark-emperor|raitei|kokurai|ult|hell)-kill$/, (f) => `${FORMS[f]}でキル`],
  [/^(de|raitei|kokurai)-activation-kill$/, (f) => `${FORMS[f]}の発動でキル`],
];

export function medalName(id: string, name: string): string {
  const known = NAMES[id];
  if (known) return known;
  for (const [form, make] of PATTERNS) {
    const hit = form.exec(id);
    if (hit) return make(hit[1]!, hit[2] ?? '');
  }
  return name;
}
