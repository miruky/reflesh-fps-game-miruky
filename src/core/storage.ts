// サイトデータ禁止や容量超過では書き込みが例外を投げる。保存できなくても遊び続けられるようにする。
let warned = false;

export function writeStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (!warned) {
      warned = true;
      console.warn('このブラウザでは記録と設定を保存できません', error);
    }
    return false;
  }
}

type Fields = Record<string, unknown>;
/** 保存場所ごとに、このタブが最後に読むか書くかした中身 */
const seen = new Map<string, Fields>();

const plain = (value: object): Fields => JSON.parse(JSON.stringify(value)) as Fields;

/** 読み込んだ直後の中身を覚える。writeChanges は、ここからの違いだけを書く */
export function noteStored(key: string, value: object): void {
  seen.set(key, plain(value));
}

/**
 * このタブで変えた項目だけを書く。丸ごと書くと、古いまま開いているタブの保存で、ほかのタブの変更が元へ戻る。
 * groups は食い違うと困る項目の組で、どれか1つを変えたら組ごと書く。
 */
export function writeChanges(key: string, value: object, groups: readonly (readonly string[])[] = []): boolean {
  const mine = plain(value);
  const before = seen.get(key);
  seen.set(key, mine);
  const stored = before && readFields(key);
  if (!before || !stored) return writeStorage(key, JSON.stringify(mine));
  const changed = new Set(
    Object.keys({ ...before, ...mine }).filter((k) => JSON.stringify(mine[k]) !== JSON.stringify(before[k])),
  );
  for (const group of groups) if (group.some((k) => changed.has(k))) for (const k of group) changed.add(k);
  const next: Fields = { ...mine, ...stored };
  for (const k of changed) next[k] = mine[k];
  return writeStorage(key, JSON.stringify(next));
}

function readFields(key: string): Fields | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
  } catch {
    return null;
  }
}
