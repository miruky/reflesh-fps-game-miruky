import * as THREE from 'three';
import { idleTurn } from '../../core/idle-build';

export interface Sheet {
  readonly texture: THREE.Texture;
  /** 絵が入ったら解決する。読めなければ失敗する */
  readonly ready: Promise<void>;
}

const sheets = new Map<string, Sheet>();

/** どの場所でも使う絵。読み直しと送り直しを省くため、試合が終わっても捨てない */
export function sharedSheet(key: string, load: () => Promise<TexImageSource>, setup: (texture: THREE.Texture) => void): Sheet {
  const known = sheets.get(key);
  if (known) return known;
  const texture = new THREE.Texture();
  setup(texture);
  const ready = load().then((image) => {
    texture.image = image as HTMLImageElement;
    texture.needsUpdate = true;
  });
  const sheet = { texture, ready };
  sheets.set(key, sheet);
  ready.catch(() => sheets.delete(key)); // 次の試合で取り直す
  return sheet;
}

/** メニューのうちにGPUへ送る */
export async function warmSheets(renderer: THREE.WebGLRenderer, wanted: readonly Sheet[]): Promise<void> {
  for (const { texture, ready } of wanted) {
    if (!(await ready.then(() => true, () => false))) continue;
    await idleTurn();
    renderer.initTexture(texture);
  }
}
