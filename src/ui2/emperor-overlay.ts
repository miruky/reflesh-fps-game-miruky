// 帝王の画面の演出。発動の題字(筆文字)、画面の縁の墨と稲妻、速度線、黒帯。
// HUD より下の層に置き、CSS の transform と opacity だけで動かす(canvas の上で filter は使わない)。
import './emperor-overlay.css';
import { EMPEROR_TITLES, type TitleId } from './emperor-titles';

type Mode = 'none' | 'dark' | 'raitei' | 'kokuraitei';

const SVG = 'http://www.w3.org/2000/svg';
const W = 1600;
const H = 900;

// 見た目専用の決まった乱数
function seeded(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const f = (v: number): string => v.toFixed(1);

/** 縁から内へ巻き込む墨の房 */
export function inkEdgePath(seed: number): string {
  const rand = seeded(seed);
  let d = '';
  for (let side = 0; side < 2; side += 1) {
    const x0 = side === 0 ? 0 : W;
    const dir = side === 0 ? 1 : -1;
    for (let i = 0; i < 11; i += 1) {
      const y = (i / 10) * H + (rand() - 0.5) * 60;
      const reach = 40 + rand() * rand() * 190;
      const thick = 16 + rand() * 46;
      const bend = (rand() - 0.5) * 150;
      d += `M${f(x0)} ${f(y - thick)}`;
      d += `Q${f(x0 + dir * reach * 0.55)} ${f(y - thick * 0.35)} ${f(x0 + dir * reach)} ${f(y + bend)}`;
      d += `Q${f(x0 + dir * reach * 0.4)} ${f(y + thick * 0.4)} ${f(x0)} ${f(y + thick)}Z`;
      // 飛び散る雫
      for (let k = 0; k < 3; k += 1) {
        const dx = x0 + dir * (reach * (0.6 + rand() * 0.9));
        const dy = y + bend * rand() + (rand() - 0.5) * 70;
        const r = 1.5 + rand() * 6;
        d += `M${f(dx - r)} ${f(dy)}a${f(r)} ${f(r)} 0 1 0 ${f(r * 2)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-r * 2)} 0Z`;
      }
    }
  }
  return d;
}

/** 四隅から縁を走る稲妻 */
export function boltEdgePath(seed: number): string {
  const rand = seeded(seed);
  let d = '';
  const run = (x: number, y: number, angle: number, steps: number, depth: number): void => {
    let cx = x;
    let cy = y;
    d += `M${f(cx)} ${f(cy)}`;
    for (let i = 0; i < steps; i += 1) {
      const a = angle + (rand() - 0.5) * 1.5;
      const len = 18 + rand() * 38;
      cx += Math.cos(a) * len;
      cy += Math.sin(a) * len;
      d += `L${f(cx)} ${f(cy)}`;
      if (depth < 1 && rand() < 0.3) {
        run(cx, cy, angle + (rand() < 0.5 ? -0.9 : 0.9), 3, depth + 1);
        d += `M${f(cx)} ${f(cy)}`;
      }
    }
  };
  run(0, 40, 0.16, 11, 0);
  run(30, 0, 1.45, 8, 0);
  run(W, 60, Math.PI - 0.2, 10, 0);
  run(W - 20, 0, 1.7, 7, 0);
  run(0, H - 30, -0.16, 9, 0);
  run(W, H - 50, Math.PI + 0.18, 9, 0);
  return d;
}

/** 題字の後ろに引く縦の一筆 */
export function brushPath(seed: number): string {
  const rand = seeded(seed);
  const left: string[] = [];
  const right: string[] = [];
  const steps = 26;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const y = 20 + t * 560;
    const width = (62 + Math.sin(t * Math.PI) * 26) * (t > 0.8 ? 1 - (t - 0.8) * 3.4 : 1) * (t < 0.06 ? 0.55 + t * 7 : 1);
    const mid = 100 + Math.sin(t * 5.3) * 9 + (rand() - 0.5) * 8;
    left.push(`${f(mid - width - rand() * 13)} ${f(y)}`);
    right.push(`${f(mid + width + rand() * 13)} ${f(y + (rand() - 0.5) * 12)}`);
  }
  let d = `M${left.join('L')}L${right.reverse().join('L')}Z`;
  // かすれた毛先
  for (let i = 0; i < 9; i += 1) {
    const x = 50 + i * 12 + rand() * 6;
    const len = 24 + rand() * 80;
    d += `M${f(x)} 500L${f(x + 6)} 500L${f(x + 2)} ${f(540 + len)}Z`;
  }
  for (let i = 0; i < 40; i += 1) {
    const x = 100 + (rand() - 0.5) * 210;
    const y = rand() * 620;
    const r = 0.8 + rand() * rand() * 7;
    d += `M${f(x - r)} ${f(y)}a${f(r)} ${f(r)} 0 1 0 ${f(r * 2)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-r * 2)} 0Z`;
  }
  return d;
}

function speedPath(seed: number): string {
  const rand = seeded(seed);
  let d = '';
  for (let i = 0; i < 70; i += 1) {
    const a = rand() * Math.PI * 2;
    const inner = 0.52 + rand() * 0.3;
    const outer = 1.25;
    const spread = 0.004 + rand() * 0.012;
    const p = (ang: number, r: number): string => `${f(W / 2 + Math.cos(ang) * r * W * 0.5)} ${f(H / 2 + Math.sin(ang) * r * H * 0.5)}`;
    d += `M${p(a, inner)}L${p(a - spread, outer)}L${p(a + spread, outer)}Z`;
  }
  return d;
}

function svg(className: string, viewBox: string, aspect: string): SVGSVGElement {
  const node = document.createElementNS(SVG, 'svg');
  node.setAttribute('class', className);
  node.setAttribute('viewBox', viewBox);
  node.setAttribute('preserveAspectRatio', aspect);
  return node;
}

function path(d: string, className: string): SVGPathElement {
  const node = document.createElementNS(SVG, 'path');
  node.setAttribute('d', d);
  node.setAttribute('class', className);
  return node;
}

export class EmperorOverlay {
  private readonly root: HTMLDivElement;
  private readonly edges: HTMLDivElement;
  private readonly lines: SVGSVGElement;
  private mode: Mode = 'none';
  private card: HTMLDivElement | null = null;
  private barsUntil: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly reduceMotion: boolean,
    parent: HTMLElement = document.body,
  ) {
    this.root = document.createElement('div');
    this.root.className = reduceMotion ? 'emp-ov emp-calm' : 'emp-ov';
    this.root.setAttribute('aria-hidden', 'true');

    this.edges = document.createElement('div');
    this.edges.className = 'emp-edges';
    const ink = svg('emp-ink', `0 0 ${W} ${H}`, 'none');
    ink.append(path(inkEdgePath(7), 'emp-ink-back'), path(inkEdgePath(41), 'emp-ink-front'));
    const bolts = svg('emp-bolts', `0 0 ${W} ${H}`, 'none');
    const d = boltEdgePath(23);
    bolts.append(path(d, 'emp-bolt-glow'), path(d, 'emp-bolt-core'));
    const bolts2 = svg('emp-bolts emp-bolts-b', `0 0 ${W} ${H}`, 'none');
    const d2 = boltEdgePath(91);
    bolts2.append(path(d2, 'emp-bolt-glow'), path(d2, 'emp-bolt-core'));
    this.edges.append(ink, bolts, bolts2);

    this.lines = svg('emp-speed', `0 0 ${W} ${H}`, 'none');
    this.lines.append(path(speedPath(5), 'emp-speed-lines'));

    for (const edge of ['top', 'bottom']) {
      const bar = document.createElement('div');
      bar.className = `emp-bar emp-bar-${edge}`;
      this.root.append(bar);
    }
    this.root.append(this.edges, this.lines);
    parent.append(this.root);
  }

  setMode(mode: Mode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.root.dataset.mode = mode;
  }

  title(id: TitleId): void {
    const spec = EMPEROR_TITLES[id];
    this.card?.remove();
    const card = document.createElement('div');
    card.className = `emp-title emp-${spec.rank} emp-tone-${spec.tone}`;
    if (spec.rank === 'big') {
      const brush = svg('emp-brush', '0 0 200 640', 'xMidYMid meet');
      brush.append(path(brushPath(spec.main.length * 131 + spec.main.charCodeAt(0)), 'emp-brush-ink'));
      card.append(brush);
    } else {
      const rule = document.createElement('div');
      rule.className = 'emp-rule';
      card.append(rule);
    }
    const main = document.createElement('div');
    main.className = 'emp-main';
    [...spec.main].forEach((char, i) => {
      const span = document.createElement('span');
      span.textContent = char;
      span.style.setProperty('--i', String(i));
      main.append(span);
    });
    const sub = document.createElement('div');
    sub.className = 'emp-sub';
    sub.textContent = spec.sub;
    card.append(main, sub);
    card.style.setProperty('--n', String([...spec.main].length));
    card.addEventListener('animationend', (e) => {
      if (e.target === card) card.remove();
    });
    this.root.append(card);
    this.card = card;
    if (spec.bars > 0) this.bars(spec.bars);
  }

  private bars(seconds: number): void {
    if (this.barsUntil !== null) clearTimeout(this.barsUntil);
    this.root.classList.add('emp-cine');
    this.barsUntil = setTimeout(() => {
      this.root.classList.remove('emp-cine');
      this.barsUntil = null;
    }, seconds * 1000);
  }

  /** 瞬間移動の速度線 */
  speed(mode: Mode): void {
    if (this.reduceMotion) return;
    this.lines.dataset.tone = mode;
    this.restart(this.lines, 'emp-speed-on');
  }

  /** 画面を斜めに走る一閃 */
  cut(): void {
    if (this.reduceMotion) return;
    const line = document.createElement('div');
    line.className = 'emp-cut';
    line.addEventListener('animationend', () => line.remove());
    this.root.append(line);
  }

  private restart(node: Element, name: string): void {
    node.classList.remove(name);
    void node.getBoundingClientRect();
    node.classList.add(name);
  }

  dispose(): void {
    if (this.barsUntil !== null) clearTimeout(this.barsUntil);
    this.barsUntil = null;
    this.root.remove();
  }
}
