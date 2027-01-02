// 左上の地図。自機を中心に、向いている方を上にして描く。
import type { MatchSnapshot, Waypoint } from '../../game/match-types';
import { clampToSquare, minimapPoint, minimapRotation } from '../../ui/hud-view';
import { TextCell, Toggle } from './cells';

interface Box {
  x: number;
  z: number;
  w: number;
  d: number;
  handle?: number;
}

export const MINIMAP_MARKUP = `
  <div class="h-map" data-id="minimapwrap">
    <canvas data-id="minimap" width="240" height="240"></canvas>
    <b class="h-map-uav" data-id="mmuav" hidden></b>
    <b class="h-map-jam" data-id="bo2cauav" hidden></b>
  </div>`;

/** 地図の端までの距離(m)。狭い面で全体が入りすぎず、広い面で点が潰れない範囲に収める */
export function mapRadius(stageSize: number): number {
  return Math.min(42, Math.max(24, stageSize * 0.4));
}

export const TONE_COLORS: Record<Waypoint['tone'], string> = { neutral: '#edeae3', mine: '#58c1e6', enemy: '#ff3d4f', bomb: '#ffb35c' };

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly shown: Toggle;
  private readonly uav: Toggle;
  private readonly uavText: TextCell;
  private readonly jam: Toggle;
  private readonly jamText: TextCell;
  /** 建物だけの絵。毎コマの線引きを避けて、回して貼るだけにする */
  private readonly walls = document.createElement('canvas');
  private wallsScale = 0;
  private wallsOrigin = 0;
  private wallsBroken = -1;
  private boxes: readonly Box[] = [];
  private radius = 30;
  private foe = '#ff3d4f';
  private ally = '#58c1e6';

  constructor(root: HTMLElement) {
    const get = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.canvas = get('minimap') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext?.('2d') ?? null;
    this.shown = new Toggle(get('minimapwrap'));
    this.uav = new Toggle(get('mmuav'));
    this.uavText = new TextCell(get('mmuav'));
    this.jam = new Toggle(get('bo2cauav'));
    this.jamText = new TextCell(get('bo2cauav'));
  }

  setup(boxes: readonly Box[], stageSize: number): void {
    this.boxes = boxes;
    this.radius = mapRadius(stageSize);
    this.wallsScale = 0;
  }

  setColors(ally: string, foe: string): void {
    this.ally = ally;
    this.foe = foe;
  }

  resize(cssPx: number, dpr: number): void {
    const size = Math.max(120, Math.round(cssPx * Math.min(2, dpr)));
    if (this.canvas.width === size) return;
    this.canvas.width = size;
    this.canvas.height = size;
    this.wallsScale = 0;
  }

  show(on: boolean): void {
    this.shown.set(on);
  }

  private drawWalls(scale: number, broken: ReadonlySet<number>): void {
    this.wallsScale = scale;
    this.wallsBroken = broken.size;
    let reach = 10;
    for (const b of this.boxes) reach = Math.max(reach, Math.abs(b.x) + b.w / 2, Math.abs(b.z) + b.d / 2);
    this.wallsOrigin = Math.ceil(reach * scale) + 2;
    const size = this.wallsOrigin * 2;
    this.walls.width = size;
    this.walls.height = size;
    const ctx = this.walls.getContext('2d');
    if (!ctx) return;
    ctx.translate(this.wallsOrigin, this.wallsOrigin);
    // 地面
    ctx.fillStyle = 'rgba(237,234,227,0.07)';
    ctx.fillRect(-reach * scale, -reach * scale, reach * scale * 2, reach * scale * 2);
    ctx.fillStyle = 'rgba(237,234,227,0.3)';
    for (const b of this.boxes) {
      if (b.handle !== undefined && broken.has(b.handle)) continue;
      ctx.fillRect((b.x - b.w / 2) * scale, (b.z - b.d / 2) * scale, b.w * scale, b.d * scale);
    }
    // 輪郭は塗りの後に重ね、隣り合う箱の境も読めるようにする
    ctx.strokeStyle = 'rgba(237,234,227,0.5)';
    ctx.lineWidth = Math.max(1, scale * 0.09);
    for (const b of this.boxes) {
      if (b.w < 1.2 && b.d < 1.2) continue;
      if (b.handle !== undefined && broken.has(b.handle)) continue;
      ctx.strokeRect((b.x - b.w / 2) * scale, (b.z - b.d / 2) * scale, b.w * scale, b.d * scale);
    }
  }

  update(snap: MatchSnapshot, points: readonly Waypoint[]): void {
    const ctx = this.ctx;
    if (!ctx || !this.shown.on) return;
    const size = this.canvas.width;
    const half = size / 2;
    const scale = half / this.radius;
    const unit = size / 240;
    const { yaw } = snap;
    if (this.wallsScale !== scale || this.wallsBroken !== snap.destroyedPropHandles.size) this.drawWalls(scale, snap.destroyedPropHandles);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(16,21,26,0.68)';
    ctx.fillRect(0, 0, size, size);

    const cos = Math.cos(minimapRotation(yaw));
    const sin = Math.sin(minimapRotation(yaw));
    ctx.setTransform(cos, sin, -sin, cos, half, half);
    ctx.drawImage(this.walls, -snap.playerX * scale - this.wallsOrigin, -snap.playerZ * scale - this.wallsOrigin);

    // 向いている方の広がり
    ctx.setTransform(1, 0, 0, 1, half, half);
    const spread = Math.tan((Math.min(110, snap.fov * 1.25) * Math.PI) / 360);
    ctx.fillStyle = 'rgba(237,234,227,0.1)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-spread * half, -half);
    ctx.lineTo(spread * half, -half);
    ctx.fill();

    const dot = (relX: number, relZ: number, r: number, edge: number): void => {
      const px = (relX * cos - relZ * sin) * scale;
      const py = (relX * sin + relZ * cos) * scale;
      const far = Math.max(Math.abs(px), Math.abs(py));
      const k = far > half - edge ? (half - edge) / far : 1;
      ctx.beginPath();
      ctx.arc(px * k, py * k, r, 0, Math.PI * 2);
      ctx.fill();
    };

    if (snap.kcTagPositions) {
      for (const tag of snap.kcTagPositions) {
        ctx.fillStyle = tag.isEnemy ? '#edeae3' : this.ally;
        const p = minimapPoint(tag.relX, tag.relZ, yaw, scale);
        if (Math.max(Math.abs(p.x), Math.abs(p.y)) < half - 4) ctx.fillRect(p.x - 2.5 * unit, p.y - 3.5 * unit, 5 * unit, 7 * unit);
      }
    }
    ctx.fillStyle = this.ally;
    for (const ally of snap.minimapAllies) dot(ally.relX, ally.relZ, 4 * unit, 5 * unit);

    ctx.fillStyle = this.foe;
    for (const foe of snap.enemyBearings) {
      const x = Math.sin(foe.angle) * foe.dist * scale;
      const y = -Math.cos(foe.angle) * foe.dist * scale;
      if (Math.max(Math.abs(x), Math.abs(y)) > half) continue;
      ctx.beginPath();
      ctx.arc(x, y, 4.2 * unit, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const foe of snap.minimapEnemies) {
      ctx.globalAlpha = foe.opacity;
      dot(foe.relX, foe.relZ, 4.2 * unit, 5 * unit);
    }
    for (const blip of snap.fireBlips) {
      const left = 1 - blip.age01;
      if (left <= 0) continue;
      ctx.globalAlpha = left;
      dot(blip.relX, blip.relZ, 4.2 * unit, 5 * unit);
    }
    ctx.globalAlpha = 1;

    // 目標は枠の外でも縁に出す
    if (points.length > 0) {
      const r = Math.round(11 * unit);
      ctx.font = `700 ${Math.round(20 * unit)}px "Reflesh Num", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const point of points) {
        const at = clampToSquare(minimapPoint(point.x - snap.playerX, point.z - snap.playerZ, yaw, scale), half - r - 2);
        // 小さい字は、半端な位置に描くと潰れて読めない
        at.x = Math.round(at.x);
        at.y = Math.round(at.y);
        ctx.fillStyle = point.tone === 'mine' ? this.ally : point.tone === 'enemy' ? this.foe : TONE_COLORS[point.tone];
        ctx.fillRect(at.x - r, at.y - r, r * 2, r * 2);
        ctx.fillStyle = '#10151a';
        ctx.fillText(point.label.charAt(0), at.x, at.y + unit);
      }
    }

    // 自機
    ctx.fillStyle = '#edeae3';
    ctx.strokeStyle = 'rgba(16,21,26,0.9)';
    ctx.lineWidth = 1.5 * unit;
    ctx.beginPath();
    ctx.moveTo(0, -9 * unit);
    ctx.lineTo(6.5 * unit, 7 * unit);
    ctx.lineTo(0, 3.5 * unit);
    ctx.lineTo(-6.5 * unit, 7 * unit);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();

    // 北
    const north = clampToSquare({ x: sin * size, y: -cos * size }, half - 9 * unit);
    ctx.fillStyle = 'rgba(237,234,227,0.85)';
    ctx.font = `700 ${Math.round(13 * unit)}px "Reflesh Text", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('北', north.x, north.y);

    this.uav.set(snap.streakUavActive);
    if (snap.streakUavActive) this.uavText.set(`偵察機 ${Math.ceil(snap.streakUavTimeLeft)}`);
    this.jam.set(snap.streakCauavActive);
    if (snap.streakCauavActive) this.jamText.set(`妨害 ${Math.ceil(snap.streakCauavTimeLeft)}`);
  }
}
