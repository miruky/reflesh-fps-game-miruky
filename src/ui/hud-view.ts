// 旧HUDと焔座HUD(hud2)が共有する、表示内容を決める小さな関数群。
import type { MatchSnapshot, ObjectiveMarker, ScoreRow } from '../game/match-types';

// ── ミニマップ ──────────────────────────────────────────────────────────

/** 地図を回す角度(canvas の rotate に渡す)。自機の前が常に上になる。 */
export function minimapRotation(yaw: number): number {
  return yaw;
}

/** 自機相対のワールド座標を、回した地図上の中心からのずれへ変換する。 */
export function minimapPoint(
  relX: number,
  relZ: number,
  yaw: number,
  scale: number,
): { x: number; y: number } {
  const a = minimapRotation(yaw);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return { x: (relX * cos - relZ * sin) * scale, y: (relX * sin + relZ * cos) * scale };
}

/** 枠の外の点は、中心から見た向きを保ったまま縁へ寄せる。 */
export function clampToSquare(p: { x: number; y: number }, half: number): { x: number; y: number } {
  const far = Math.max(Math.abs(p.x), Math.abs(p.y));
  return far <= half ? p : { x: (p.x * half) / far, y: (p.y * half) / far };
}

const MARKER_COLORS: Record<ObjectiveMarker['tone'], string> = {
  neutral: '#F5D06B',
  mine: '#8FDBFF',
  enemy: '#D24545',
  bomb: '#FF6B2B',
};

/** 拠点/爆破地点を文字付きの丸で描く。回転していない座標系で呼ぶ(文字を正立させる)。 */
export function drawObjectiveMarkers(
  ctx: CanvasRenderingContext2D,
  markers: readonly ObjectiveMarker[],
  yaw: number,
  scale: number,
  size: number,
): void {
  const center = size / 2;
  const radius = Math.max(6, size * 0.04);
  // font の代入は文書の様式を計算し直させるので、描く文字がある時だけ。
  // 揃えの指定は後に描く文字(旧HUDのUAV表示)も使うので、いつも残す
  if (markers.length > 0) ctx.font = `bold ${Math.round(radius * 1.35)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const marker of markers) {
    const p = clampToSquare(
      minimapPoint(marker.relX, marker.relZ, yaw, scale),
      center - radius - 2,
    );
    ctx.fillStyle = MARKER_COLORS[marker.tone];
    ctx.beginPath();
    ctx.arc(center + p.x, center + p.y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0B0C10';
    ctx.fillText(marker.label.charAt(0), center + p.x, center + p.y + 0.5);
  }
}

/** 方向矢印で案内する目標。爆弾があればそれ、なければ未確保の拠点のうち最寄り。 */
export function guideMarker(
  markers: readonly ObjectiveMarker[],
  yaw: number,
): { marker: ObjectiveMarker; distM: number; angle: number } | null {
  const bombs = markers.filter((m) => m.tone === 'bomb');
  const open = markers.filter((m) => m.tone !== 'mine');
  const pool = bombs.length > 0 ? bombs : open.length > 0 ? open : markers;
  let best: ObjectiveMarker | null = null;
  for (const m of pool) {
    if (!best || Math.hypot(m.relX, m.relZ) < Math.hypot(best.relX, best.relZ)) best = m;
  }
  if (!best) return null;
  const p = minimapPoint(best.relX, best.relZ, yaw, 1);
  // 0=正面、右回りが正(CSS の rotate と同じ向き)
  return { marker: best, distM: Math.hypot(p.x, p.y), angle: Math.atan2(p.x, -p.y) };
}

// ── 死亡画面 ────────────────────────────────────────────────────────────

export function deathLines(
  respawnIn: number,
  zombieRound: number | undefined,
  title: string,
): { title: string; sub: string } {
  // ゾンビは倒れた時点で試合終了
  if (zombieRound !== undefined) return { title: '全滅', sub: `到達ラウンド ${zombieRound}` };
  // S&D はラウンド中の復活がなく respawnIn が Infinity になる
  const sub = Number.isFinite(respawnIn)
    ? `リスポーンまで ${respawnIn.toFixed(1)} 秒`
    : '次のラウンドで復帰';
  return { title, sub };
}

// ── 順位表 ──────────────────────────────────────────────────────────────

/** 順位表の枠(画面高の82%)に収まる行数。 */
export function scoreboardCapacity(viewHeight: number): number {
  return Math.max(8, Math.floor((viewHeight * 0.82 - 100) / 36));
}

/** 収まらない時は上位を残し、圏外の自分は最終行に順位付きで出す。 */
export function pickScoreRows<T extends { isPlayer: boolean }>(
  rows: readonly T[],
  max: number,
): Array<{ row: T; rank: number; pinned: boolean }> {
  const all = rows.map((row, i) => ({ row, rank: i + 1, pinned: false }));
  if (all.length <= max) return all;
  const you = all.find((entry) => entry.row.isPlayer);
  if (!you || you.rank <= max) return all.slice(0, max);
  return [...all.slice(0, max - 1), { ...you, pinned: true }];
}

/** keepRows で前回作った行の中身。順位表を開いている間は毎コマ呼ばれる。 */
const filledScoreRows = new WeakMap<HTMLElement, { key: string; first: ChildNode | null }>();

export function fillScoreRows(
  body: HTMLElement,
  snap: Pick<MatchSnapshot, 'scoreboard' | 'teamBased'>,
  viewHeight: number,
  // 中身が同じなら行を作り直さない。classic は描き直し方が変わると罫線の画素がわずかに変わるので使わない
  keepRows = false,
): void {
  // 枠の max-height は vh 指定で zoom と一緒に縮むため、UI倍率1未満では実寸の画面高で数える
  const height = Math.min(viewHeight, window.innerHeight);
  const shown = pickScoreRows<ScoreRow>(snap.scoreboard, scoreboardCapacity(height));
  const key = JSON.stringify([
    snap.teamBased,
    shown.map(({ row, rank, pinned }) => [
      rank,
      pinned,
      row.name,
      row.kills,
      row.deaths,
      row.isPlayer,
      row.isAlly,
    ]),
  ]);
  const last = filledScoreRows.get(body);
  // 先頭の行も比べるのは、外で tbody を空にされた時に作り直すため
  if (keepRows && last && last.key === key && body.firstChild === last.first) return;
  body.innerHTML = '';
  for (const { row, rank, pinned } of shown) {
    const tr = document.createElement('tr');
    if (row.isPlayer) tr.className = 'score-you';
    else if (snap.teamBased && row.isAlly) tr.className = 'score-ally';
    if (pinned) tr.classList.add('score-pinned');
    const name = document.createElement('td');
    const no = document.createElement('span');
    no.className = 'hud-score-rank';
    no.textContent = String(rank);
    name.append(no, ` ${row.name}`);
    const kills = document.createElement('td');
    kills.textContent = String(row.kills);
    const deaths = document.createElement('td');
    deaths.textContent = String(row.deaths);
    tr.append(name, kills, deaths);
    body.appendChild(tr);
  }
  filledScoreRows.set(body, { key, first: body.firstChild });
}

// ── 操作案内 ────────────────────────────────────────────────────────────

/** ゾンビの購入案内。文言の「[E]」はキー枠と重なるので外す。 */
export function shopPromptView(prompt: { label: string; canAfford: boolean; cost: number }): {
  key: boolean;
  text: string;
} {
  const tag = /^\[E\]\s*/;
  // 供物の受け取りは無料で、文言に [E] を持たない
  return {
    key: tag.test(prompt.label) || (prompt.cost === 0 && prompt.canAfford),
    text: prompt.label.replace(tag, ''),
  };
}

export function sndPromptText(kind: 'plant' | 'defuse'): string {
  return kind === 'plant' ? '長押しで爆弾を設置' : '長押しで爆弾を解除';
}

/** 画面下の操作案内(1本だけ出す)。key が空ならキー枠を出さない。 */
export function actionPrompt(
  snap: Pick<MatchSnapshot, 'interactPrompt' | 'zombieShopPrompt' | 'sndPrompt'>,
): { key: string; text: string; canAfford: boolean } | null {
  const { interactPrompt, zombieShopPrompt: shop, sndPrompt } = snap;
  // Match は E を補給箱へ先に渡すので、回収や設置/解除より先に案内する
  if (shop) {
    const { key, text } = shopPromptView(shop);
    return { key: key ? 'E' : '', text, canAfford: shop.canAfford };
  }
  if (interactPrompt) return { key: 'E', text: interactPrompt.label, canAfford: true };
  return sndPrompt
    ? { key: sndPrompt.key, text: sndPromptText(sndPrompt.kind), canAfford: true }
    : null;
}

// ── ファイナルキルカム ──────────────────────────────────────────────────

/** 撃ち続けていたクリックで再生が即座に飛ばないよう、開始直後は受け付けない。 */
export function finalKillcamClickSkips(nowMs: number, startedMs: number): boolean {
  return nowMs - startedMs >= 600;
}
