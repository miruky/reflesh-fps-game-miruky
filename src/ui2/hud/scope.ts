// 倍率のある照準器を覗いた時の画面。形は style.css の sc-* と rk-* が持ち、ここは開き具合と揺れだけを渡す。
import type { MatchSnapshot } from '../../game/match-types';
import { clampN } from '../../ui/hud-model';
import { DataCell, TextCell, Toggle } from './cells';
import { reticleColor } from './reticle';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** 十字の目盛り [中心からの距離, 長さの半分] */
const TICKS: readonly (readonly [number, number])[] = [[16, 2.4], [32, 1.8], [48, 1.2]];

export const SCOPE_MARKUP = `
<div class="hud-scope" data-id="scope" hidden>
  <div class="sc-back"></div>
  <div class="sc-mask"></div>
  <div class="sc-frame">
    <div class="sc-glass"><i class="sc-grid"></i></div>
    <svg class="sc-frame-svg" viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      <circle class="sc-ring" r="95"></circle>
      <circle class="sc-chroma sc-c" r="95"></circle>
      <circle class="sc-chroma sc-m" r="95"></circle>
      <g class="sc-brackets">
        <polyline points="-40,-26 -40,-40 -26,-40"></polyline>
        <polyline points="40,-26 40,-40 26,-40"></polyline>
        <polyline points="-40,26 -40,40 -26,40"></polyline>
        <polyline points="40,26 40,40 26,40"></polyline>
      </g>
      <g class="sc-cardinals">
        <line x1="0" y1="-95" x2="0" y2="-88"></line>
        <line x1="0" y1="95" x2="0" y2="88"></line>
        <line x1="-95" y1="0" x2="-88" y2="0"></line>
        <line x1="95" y1="0" x2="88" y2="0"></line>
      </g>
    </svg>
    <div class="sc-glint" data-id="scopeglint"></div>
    <div class="sc-readout"><span data-id="scoperange">0</span><i>m</i><span data-id="scopezoom">3.1</span><i>倍</i></div>
    <div class="sc-breath"><i data-id="scopebreath"></i></div>
  </div>
  <svg class="sc-cross" viewBox="-100 -100 200 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <defs>
      <g id="sc-marks">
        <line x1="-92" y1="0" x2="-2.5" y2="0"></line>
        <line x1="2.5" y1="0" x2="92" y2="0"></line>
        <line x1="0" y1="-92" x2="0" y2="-2.5"></line>
        <line x1="0" y1="2.5" x2="0" y2="92"></line>
        <line x1="-3" y1="20" x2="3" y2="20"></line>
        <line x1="-5" y1="34" x2="5" y2="34"></line>
        <line x1="-7" y1="48" x2="7" y2="48"></line>
      </g>
    </defs>
    <g class="rk rk-mildot">
      <circle class="sc-refring-halo" r="60"></circle>
      <circle class="sc-refring" r="60"></circle>
      <use href="#sc-marks" class="sc-halo"></use>
      <use href="#sc-marks" class="sc-core"></use>
      <circle class="sc-dot-halo" r="1.6"></circle>
      <circle class="sc-dot" r="0.7"></circle>
    </g>
    <g class="rk rk-chevron">
      <path class="sc-halo" d="M0,-2 L7,10 L0,6 L-7,10 Z"></path>
      <path class="sc-core" d="M0,-2 L7,10 L0,6 L-7,10 Z"></path>
      <line class="sc-core" x1="0" y1="22" x2="0" y2="30"></line>
      <line class="sc-core" x1="0" y1="40" x2="0" y2="46"></line>
    </g>
    <g class="rk rk-circle-dot">
      <circle class="sc-refring-halo" r="34" fill="none"></circle>
      <circle class="sc-refring" r="34" fill="none"></circle>
      <line class="sc-core" x1="-46" y1="0" x2="-40" y2="0"></line>
      <line class="sc-core" x1="46" y1="0" x2="40" y2="0"></line>
      <line class="sc-core" x1="0" y1="-46" x2="0" y2="-40"></line>
      <line class="sc-core" x1="0" y1="46" x2="0" y2="40"></line>
      <circle class="sc-dot-halo" r="1.8"></circle>
      <circle class="sc-dot" r="0.9"></circle>
    </g>
    <g class="rk rk-thermal">
      <line class="sc-halo" x1="-30" y1="0" x2="-6" y2="0"></line>
      <line class="sc-halo" x1="6" y1="0" x2="30" y2="0"></line>
      <line class="sc-halo" x1="0" y1="-30" x2="0" y2="-6"></line>
      <line class="sc-halo" x1="0" y1="6" x2="0" y2="30"></line>
      <line class="sc-core" x1="-30" y1="0" x2="-6" y2="0"></line>
      <line class="sc-core" x1="6" y1="0" x2="30" y2="0"></line>
      <line class="sc-core" x1="0" y1="-30" x2="0" y2="-6"></line>
      <line class="sc-core" x1="0" y1="6" x2="0" y2="30"></line>
      <circle class="sc-dot" r="0.9"></circle>
    </g>
    <g class="rk rk-dsr">
      <line class="sc-dsr-halo" x1="-92" y1="0" x2="-4" y2="0"></line>
      <line class="sc-dsr-halo" x1="4" y1="0" x2="92" y2="0"></line>
      <line class="sc-dsr-halo" x1="0" y1="-92" x2="0" y2="-4"></line>
      <line class="sc-dsr-halo" x1="0" y1="4" x2="0" y2="92"></line>
      <line class="sc-dsr-line" x1="-92" y1="0" x2="-4" y2="0"></line>
      <line class="sc-dsr-line" x1="4" y1="0" x2="92" y2="0"></line>
      <line class="sc-dsr-line" x1="0" y1="-92" x2="0" y2="-4"></line>
      <line class="sc-dsr-line" x1="0" y1="4" x2="0" y2="92"></line>
      <line class="sc-dsr-tick" x1="-10" y1="-1.5" x2="-10" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="-20" y1="-3" x2="-20" y2="3"></line>
      <line class="sc-dsr-tick" x1="-30" y1="-1.5" x2="-30" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="-40" y1="-3" x2="-40" y2="3"></line>
      <line class="sc-dsr-tick" x1="-50" y1="-1.5" x2="-50" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="-60" y1="-3" x2="-60" y2="3"></line>
      <line class="sc-dsr-tick" x1="-70" y1="-1.5" x2="-70" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="-80" y1="-2" x2="-80" y2="2"></line>
      <line class="sc-dsr-tick" x1="10" y1="-1.5" x2="10" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="20" y1="-3" x2="20" y2="3"></line>
      <line class="sc-dsr-tick" x1="30" y1="-1.5" x2="30" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="40" y1="-3" x2="40" y2="3"></line>
      <line class="sc-dsr-tick" x1="50" y1="-1.5" x2="50" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="60" y1="-3" x2="60" y2="3"></line>
      <line class="sc-dsr-tick" x1="70" y1="-1.5" x2="70" y2="1.5"></line>
      <line class="sc-dsr-tick" x1="80" y1="-2" x2="80" y2="2"></line>
      <line class="sc-dsr-hold" x1="-4" y1="20" x2="4" y2="20"></line>
      <line class="sc-dsr-hold" x1="-6" y1="34" x2="6" y2="34"></line>
      <line class="sc-dsr-hold" x1="-8" y1="48" x2="8" y2="48"></line>
      <circle class="sc-dsr-center-halo" r="2"></circle>
      <circle class="sc-dsr-center" r="1"></circle>
    </g>
    <circle class="sc-lock" r="5"></circle>
  </svg>
</div>`;

export class Scope {
  private readonly root: HTMLElement;
  private readonly shown: Toggle;
  private readonly reticle: DataCell;
  private readonly optic: DataCell;
  private readonly steady: Toggle;
  private readonly engaged: Toggle;
  private readonly reduced: Toggle;
  private readonly range: TextCell;
  private readonly zoom: TextCell;
  private readonly glint: HTMLElement;
  private readonly vars = new Map<string, string>();
  private open = false;
  private wasSteady = false;

  constructor(hud: HTMLElement) {
    const get = (id: string): HTMLElement => hud.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
    this.root = get('scope');
    this.shown = new Toggle(this.root);
    this.reticle = new DataCell(this.root, 'reticle');
    this.optic = new DataCell(this.root, 'opticClass');
    this.steady = new Toggle(this.root, 'steady');
    this.engaged = new Toggle(this.root, 'engaged');
    this.reduced = new Toggle(this.root, 'reduced');
    this.range = new TextCell(get('scoperange'));
    this.zoom = new TextCell(get('scopezoom'));
    this.glint = get('scopeglint');
    const marks = this.root.querySelector('#sc-marks');
    for (const [r, h] of TICKS) {
      for (const [x1, y1, x2, y2] of [[r, -h, r, h], [-r, -h, -r, h], [-h, r, h, r], [-h, -r, h, -r]] as const) {
        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', String(x1));
        line.setAttribute('y1', String(y1));
        line.setAttribute('x2', String(x2));
        line.setAttribute('y2', String(y2));
        marks?.appendChild(line);
      }
    }
  }

  update(snap: MatchSnapshot, width: number, height: number): void {
    const t = Math.round(clampN((snap.adsProgress - 0.5) / 0.5, 0, 1) * 200) / 200;
    const on = snap.alive && (snap.scopedWeapon || snap.adsOpticActive) && t > 0;
    this.shown.set(on);
    if (!on) {
      this.open = false;
      this.wasSteady = false;
      return;
    }
    this.reticle.set(snap.sightStyle);
    // native は銃の照準器そのもので周りを黒く落とす。magnified は後付けなので銃を残す
    this.optic.set(snap.scopedWeapon ? 'native' : 'magnified');
    this.put('opacity', String(t));
    this.put('--in', String(t));
    this.put('--conv', String(1 - t));
    this.put('--scope-reticle', reticleColor(snap.reticleColor));
    this.put('--breath', String(Math.round(snap.scope.breath01 * 100) / 100));

    const lens = Math.min(width, height);
    const pxPerDeg = ((lens / 2) * (Math.PI / 180)) / Math.tan((snap.fov * Math.PI) / 360);
    const cap = lens * 0.025;
    const sway = (deg: number): string =>
      snap.reduceMotion ? '0px' : `${Math.round(clampN(deg * pxPerDeg, -cap, cap) * 10) / 10}px`;
    this.put('--swx', sway(snap.scope.sway.x));
    this.put('--swy', sway(snap.scope.sway.y));

    this.steady.set(snap.scope.steady);
    this.engaged.set(snap.aimAssistEngaged);
    this.reduced.set(snap.reduceMotion);
    // 覗いた時と息を止めた時に、レンズを光が横切る
    if (!snap.reduceMotion && (!this.open || (snap.scope.steady && !this.wasSteady))) this.shine();
    this.open = true;
    this.wasSteady = snap.scope.steady;
    this.range.set(snap.rangeM > 0 ? String(Math.round(snap.rangeM)) : '--');
    this.zoom.set(snap.zoomX.toFixed(1));
  }

  close(): void {
    this.shown.set(false);
    this.open = false;
  }

  private put(name: string, value: string): void {
    if (this.vars.get(name) === value) return;
    this.vars.set(name, value);
    this.root.style.setProperty(name, value);
  }

  private shine(): void {
    this.glint.classList.remove('show');
    void this.glint.offsetWidth;
    this.glint.classList.add('show');
  }
}
