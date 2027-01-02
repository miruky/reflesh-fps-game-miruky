import type { StageDef } from '../game/stage';

/** ステージごとの絵がある面 */
export const STATIC_STAGE_THUMB_IDS = new Set([
  'kunren', 'souko', 'nakaniwa', 'kairou', 'kouwan', 'takadai', 'sakyuu', 'setsugen',
  'koushou', 'yoichi', 'okujou', 'saisekiba', 'chikurin', 'tanada', 'misaki', 'haieki',
  'kyokoku', 'kohan', 'kuko', 'onsengai',
  'z01', 'z02', 'z03', 'z04', 'z05', 'z06', 'z07', 'z08', 'z09', 'z10',
  'renshujo',
]);

export function staticStageThumbUrl(stageId: string): string | null {
  if (!STATIC_STAGE_THUMB_IDS.has(stageId)) return null;
  const base = import.meta.env.BASE_URL.endsWith('/') ? import.meta.env.BASE_URL : `${import.meta.env.BASE_URL}/`;
  return `${base}assets/stage-thumbs/${stageId}.webp`;
}

let generation = 0;

/**
 * 一覧に出す絵のURLを渡す。呼び出し元は img を画面へ足す前に呼ぶので、足し終わってから渡す。
 * 絵の無い面では呼ばない(下地の色のまま)。
 */
export function requestStageThumb(def: Pick<StageDef, 'id'>, cb: (url: string) => void): void {
  const url = staticStageThumbUrl(def.id);
  if (url === null) return;
  const asked = generation;
  queueMicrotask(() => {
    if (asked === generation) cb(url);
  });
}

/** 出撃したら、まだ渡していない絵は捨てる */
export function cancelPendingThumbs(): void {
  generation += 1;
}
