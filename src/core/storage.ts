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
