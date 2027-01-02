// 迷彩の見本。銃に載る柄(viewmodel.ts の camoPatternGLSL)と同じ作り方を、小さい絵で描く
import { CAMO_VISUALS, type CamoId } from '../../game/camo';

const N = 72;
/** 見本の1辺に当たる銃の上の長さ(m) */
const SPAN = 0.26;
const made = new Map<CamoId, string>();

const hash = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function noise(x: number, y: number): number {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const [fx, fy] = [x - ix, y - iy];
  const [u, v] = [fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)];
  const a = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * u;
  const b = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * u;
  return a + (b - a) * v;
}
const step = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 柄の1点。[2色目の割合, 3色目の割合] */
function mixAt(pattern: string, x: number, y: number): [number, number] {
  switch (pattern) {
    case 'stripe': {
      const w = x + (noise(x * 0.9, y * 0.9) - 0.5) * 2.4;
      return [step(0.35, 0.65, 0.5 + 0.5 * Math.sin(w * Math.PI * 2)), step(0.66, 0.8, noise(x * 2.1 + 31.7, y * 2.1))];
    }
    case 'pulse':
    case 'void':
    case 'circuit': {
      const vein = 1 - step(0.03, 0.13, Math.abs(noise(x * 1.6, y * 1.6) - 0.5));
      return [vein, vein * step(0.45, 0.8, noise(x * 2.7 + 11.1, y * 2.7))];
    }
    case 'diamond-stud': {
      const d = Math.abs((x % 1) - 0.5) + Math.abs((y % 1) - 0.5);
      return [0.3, 1 - step(0.22, 0.5, d)];
    }
    case 'facet':
      return [hash(Math.floor(x), Math.floor(y)), step(0.86, 1, Math.max(Math.abs((x % 1) - 0.5), Math.abs((y % 1) - 0.5)) * 2)];
    case 'solid':
      return [noise(x, y) * 0.35, step(0.5, 1, 1 - Math.abs((x + y) / 5 - 0.5) * 2) * 0.7];
    default:
      return [step(0.42, 0.58, noise(x, y)), step(0.6, 0.74, noise(x * 2.63 + 17.3, y * 2.63))];
  }
}

export function camoPaint(id: CamoId): string {
  const ready = made.get(id);
  if (ready) return ready;
  const v = CAMO_VISUALS[id];
  const canvas = document.createElement('canvas');
  canvas.width = N;
  canvas.height = N;
  const g = canvas.getContext('2d');
  if (!g) return `#${v.colorA.toString(16).padStart(6, '0')}`;
  const img = g.createImageData(N, N);
  const rgb = (c: number): [number, number, number] => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  const [A, B, C] = [rgb(v.colorA), rgb(v.colorB), rgb(v.colorC)];
  // 鋲の柄は細かすぎて見本では潰れるので、粗くする
  const k = (v.pattern === 'diamond-stud' ? 34 : v.scale) * SPAN / N;
  for (let y = 0; y < N; y += 1) {
    for (let x = 0; x < N; x += 1) {
      const [b, c] = mixAt(v.pattern, x * k, y * k);
      for (let i = 0; i < 3; i += 1) {
        const ab = A[i]! + (B[i]! - A[i]!) * b;
        img.data[(y * N + x) * 4 + i] = ab + (C[i]! - ab) * c;
      }
      img.data[(y * N + x) * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const paint = `center / cover url(${canvas.toDataURL()})`;
  made.set(id, paint);
  return paint;
}
