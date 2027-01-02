import type { Difficulty } from '../game/bot';
import { CAMPAIGN } from '../game/campaign';
import { writeStorage } from './storage';
import { isCamoId, isKunaiCamoId, isRewardCamoId, type CamoId } from '../game/camo';
import {
  emptyDailyState,
  emptyProfile,
  isCharmId,
  type CharmId,
  type DailyState,
  type Profile,
} from '../game/progression';

const KEY = 'hibana.profile.v1';

// 外部から来たJSONを安全にProfileへ起こす。欠けたフィールドは初期値で埋め、
// 数値はNaNや負数を弾く。クラウドセーブ代替のインポートでも使う
export function parseProfile(raw: string): Profile {
  const base = emptyProfile();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return base;
  }
  if (typeof data !== 'object' || data === null) return base;
  const source = data as Record<string, unknown>;

  const num = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;

  base.xp = num(source.xp, 0);
  base.rating = num(source.rating, 1000);

  if (typeof source.stats === 'object' && source.stats !== null) {
    const stats = source.stats as Record<string, unknown>;
    for (const key of Object.keys(base.stats) as Array<keyof Profile['stats']>) {
      base.stats[key] = num(stats[key], 0);
    }
  }

  if (typeof source.records === 'object' && source.records !== null) {
    const records = source.records as Record<string, unknown>;
    for (const key of Object.keys(base.records) as Array<keyof Profile['records']>) {
      base.records[key] = num(records[key], 0);
    }
    // R48「敗北をなかったことに」: 過去の敗北で0に戻された連勝を最高記録から復元する
    // 一度きりのマイグレーション(以後は敗北でリセットされないため自然に単調増加)
    if (base.records.currentWinStreak < base.records.bestWinStreak) {
      base.records.currentWinStreak = base.records.bestWinStreak;
    }
  }

  if (Array.isArray(source.completedChallenges)) {
    base.completedChallenges = source.completedChallenges.filter(
      (id): id is string => typeof id === 'string',
    );
  }

  if (typeof source.weaponKills === 'object' && source.weaponKills !== null) {
    for (const [name, count] of Object.entries(source.weaponKills as Record<string, unknown>)) {
      const value = num(count, 0);
      if (value > 0) base.weaponKills[name] = value;
    }
  }

  // ── カモ: 武器ID別統計(kills/headshots)。旧セーブは空で開始(後方互換) ──
  if (typeof source.weaponStats === 'object' && source.weaponStats !== null) {
    for (const [id, raw2] of Object.entries(source.weaponStats as Record<string, unknown>)) {
      if (typeof raw2 !== 'object' || raw2 === null) continue;
      const s = raw2 as Record<string, unknown>;
      const kills = num(s.kills, 0);
      const headshots = num(s.headshots, 0);
      if (kills > 0 || headshots > 0) base.weaponStats[id] = { kills, headshots };
    }
  }

  // ── カモ: 選択中カモ(weaponId→camoId)。既知のカモIDのみ採用 ──
  if (typeof source.selectedCamos === 'object' && source.selectedCamos !== null) {
    for (const [id, val] of Object.entries(source.selectedCamos as Record<string, unknown>)) {
      // 通常カモ + クナイ専用カモ(常闇等)を両方受け入れる
      if (typeof val === 'string' && (isCamoId(val) || isKunaiCamoId(val))) base.selectedCamos[id] = val;
    }
  }

  if (Array.isArray(source.unlockedMedals)) {
    base.unlockedMedals = source.unlockedMedals.filter((id): id is string => typeof id === 'string');
  }

  if (typeof source.medalCounts === 'object' && source.medalCounts !== null) {
    for (const [id, count] of Object.entries(source.medalCounts as Record<string, unknown>)) {
      const value = num(count, 0);
      if (value > 0) base.medalCounts[id] = value;
    }
  }

  // ── キャンペーン進行(壊れた/旧形式の値が来ても安全に正規化) ──
  if (typeof source.campaign === 'object' && source.campaign !== null) {
    const camp = source.campaign as Record<string, unknown>;
    if (Array.isArray(camp.clearedMissions)) {
      base.campaign.clearedMissions = camp.clearedMissions.filter(
        (id): id is string => typeof id === 'string',
      );
    }
    if (Array.isArray(camp.unlockedChapters)) {
      const chapters = camp.unlockedChapters.filter((id): id is string => typeof id === 'string');
      // 第1章は常に解放(softlock回避)
      if (!chapters.includes('ch1')) chapters.push('ch1');
      base.campaign.unlockedChapters = chapters;
    }
    // R54-F6: 隠し章chB「歴戦の間」=ch10制覇で解放。通常の章連鎖pushは「章クリアの瞬間」
    // にしか走らないため、chB追加以前にch10を制覇済みの旧セーブはロード正規化で遡及付与する
    // (以後のクリアは progression.ts の既存 nextChapterId 連鎖が同じ結果を出す)
    const ch10 = CAMPAIGN.find((c) => c.id === 'ch10');
    if (
      ch10 &&
      !base.campaign.unlockedChapters.includes('chB') &&
      ch10.missions.every((m) => base.campaign.clearedMissions.includes(m.id))
    ) {
      base.campaign.unlockedChapters.push('chB');
    }
    if (typeof camp.missionBests === 'object' && camp.missionBests !== null) {
      const diffs = ['easy', 'normal', 'hard', 'oni'];
      for (const [id, raw2] of Object.entries(camp.missionBests as Record<string, unknown>)) {
        if (typeof raw2 !== 'object' || raw2 === null) continue;
        const b = raw2 as Record<string, unknown>;
        const t = b.bestTimeS;
        const st = b.stars;
        const df = b.difficulty;
        if (typeof t !== 'number' || !Number.isFinite(t) || t < 0) continue;
        if (typeof st !== 'number' || !Number.isFinite(st)) continue;
        if (typeof df !== 'string' || !diffs.includes(df)) continue;
        base.campaign.missionBests[id] = {
          bestTimeS: t,
          stars: Math.max(0, Math.min(3, Math.round(st))),
          difficulty: df as Difficulty,
        };
      }
    }
  }

  // ── スコアアタック自己ベスト(正の数のみ採用) ──
  if (typeof source.scoreRecords === 'object' && source.scoreRecords !== null) {
    for (const [key, val] of Object.entries(source.scoreRecords as Record<string, unknown>)) {
      const value = num(val, 0);
      if (value > 0) base.scoreRecords[key] = value;
    }
  }

  // ── デイリーチャレンジ状態(旧セーブは emptyDailyState で補完) ──
  if (typeof source.daily === 'object' && source.daily !== null) {
    base.daily = parseDailyState(source.daily as Record<string, unknown>);
  }

  // ── R53-W2: ゾンビ統計(charm解放条件の入力)。旧セーブは0で開始(後方互換) ──
  base.bestZombieRound = num(source.bestZombieRound, 0);
  base.zombieKills = num(source.zombieKills, 0);
  base.zombieBossKills = num(source.zombieBossKills, 0);
  base.zombiePerkSetCompleted = source.zombiePerkSetCompleted === true;
  // ★V-D HIGH修正(R53): 黒雷帝キル生涯累計(刀身雷脈=100キル判定)。旧セーブは0で開始
  base.kokuraiKillsTotal = num(source.kokuraiKillsTotal, 0);

  // ── R53-W2: お守り(charm)。既知のCharmIdのみ採用、equippedは未解放なら無効化 ──
  if (typeof source.charms === 'object' && source.charms !== null) {
    const c = source.charms as Record<string, unknown>;
    const unlocked: CharmId[] = Array.isArray(c.unlocked)
      ? c.unlocked.filter((id): id is CharmId => typeof id === 'string' && isCharmId(id))
      : [];
    let equipped: CharmId | null = null;
    if (typeof c.equipped === 'string' && isCharmId(c.equipped) && unlocked.includes(c.equipped)) {
      equipped = c.equipped;
    }
    base.charms = { unlocked, equipped };
  }

  // ── R53-W2: 称号(rankNameForとは別の実績由来の呼称)。文字列のみ採用 ──
  if (Array.isArray(source.titles)) {
    base.titles = source.titles.filter((t): t is string => typeof t === 'string');
  }

  // ── R53-W2: 報酬カモ(camo.ts REWARD_CAMO_IDS: jingai/shinrai)。kill数条件の
  // CAMO_TIERSとは別枠。既知の報酬カモIDのみ採用する ──
  if (Array.isArray(source.unlockedRewardCamos)) {
    base.unlockedRewardCamos = source.unlockedRewardCamos.filter(
      (id): id is CamoId => typeof id === 'string' && isCamoId(id) && isRewardCamoId(id),
    );
  }

  return base;
}

function parseDailyState(raw: Record<string, unknown>): DailyState {
  const base = emptyDailyState();
  const isYYYYMMDD = (v: unknown): v is string =>
    typeof v === 'string' && /^\d{8}$/.test(v);
  if (isYYYYMMDD(raw.currentDate)) base.currentDate = raw.currentDate;
  if (isYYYYMMDD(raw.lastClearDate)) base.lastClearDate = raw.lastClearDate;
  // '' は空文字(初期値)として許容する
  if (raw.lastClearDate === '') base.lastClearDate = '';

  if (typeof raw.streakDays === 'number' && Number.isFinite(raw.streakDays) && raw.streakDays >= 0) {
    base.streakDays = Math.floor(raw.streakDays);
  }

  // progress / claimed は長さ3のタプル
  if (Array.isArray(raw.progress) && raw.progress.length >= 3) {
    const p = raw.progress as unknown[];
    for (const i of [0, 1, 2] as const) {
      const v = p[i];
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        base.progress[i] = v;
      }
    }
  }

  if (Array.isArray(raw.claimed) && raw.claimed.length >= 3) {
    const c = raw.claimed as unknown[];
    for (const i of [0, 1, 2] as const) {
      if (typeof c[i] === 'boolean') base.claimed[i] = c[i] as boolean;
    }
  }

  return base;
}

export function serializeProfile(profile: Profile): string {
  return JSON.stringify(profile, null, 2);
}

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyProfile();
    return parseProfile(raw);
  } catch {
    return emptyProfile();
  }
}

export function saveProfile(profile: Profile): boolean {
  return writeStorage(KEY, JSON.stringify(profile));
}

/** ファイルの記録で丸ごと置き換える。ほかのタブも、少ない記録でも取り込むよう印を付ける */
export function replaceProfile(profile: Profile): boolean {
  return writeStorage(KEY, JSON.stringify({ ...profile, replaced: true }));
}

/** 別のタブが保存した記録を取り込む。古いまま持っていると、次の保存で向こうの進み具合を消す */
export function followProfile(profile: Profile): void {
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY || !e.newValue) return;
    const saved = parseProfileFile(e.newValue);
    if (!saved) return;
    // 経験値は減らない。こちらより少ないのは、取り込みをしない前の版のタブが書いた古い記録なので、書き戻す
    if (saved.xp < profile.xp && !(JSON.parse(e.newValue) as { replaced?: boolean }).replaced) saveProfile(profile);
    else Object.assign(profile, saved);
  });
}

// クラウドセーブ代替: JSONファイルとしてダウンロードさせる
export function exportProfile(profile: Profile): void {
  const blob = new Blob([serializeProfile(profile)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'hibana-profile.json';
  anchor.click();
  URL.revokeObjectURL(url);
}

// 書き出した記録でないファイルは null。parseProfile は壊れた入力も初期値にするので、
// そのまま読み込むと進行が空の記録で上書きされる
export function parseProfileFile(text: string): Profile | null {
  try {
    const raw = JSON.parse(text) as { xp?: unknown; stats?: unknown } | null;
    if (!raw || !Number.isFinite(raw.xp) || !raw.stats || typeof raw.stats !== 'object') return null;
  } catch {
    return null;
  }
  return parseProfile(text);
}

// ファイル選択ダイアログを開いてインポートする。成功時のみコールバックする
export function importProfile(onLoaded: (profile: Profile) => void, onError?: () => void): void {
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'application/json';
  picker.addEventListener('change', () => {
    const file = picker.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      const loaded = parseProfileFile(text);
      if (loaded) onLoaded(loaded);
      else onError?.();
    });
  });
  picker.click();
}
