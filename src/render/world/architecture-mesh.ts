import * as THREE from 'three';
import { SURFACE_INDEX, type SurfaceId, type SurfaceSlot } from './contract';

/** 塗り1つ。色は線形の掛け算、s は SURFACE_INDEX の番号 */
export interface Paint {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly s: number;
}

const scratchColor = new THREE.Color();

export function paintOf(slot: SurfaceSlot): Paint {
  return paint(slot.surface, slot.tint);
}

export function paint(surface: SurfaceId, tint = '#ffffff'): Paint {
  scratchColor.set(tint);
  return { r: scratchColor.r, g: scratchColor.g, b: scratchColor.b, s: SURFACE_INDEX[surface] };
}

export function shade(p: Paint, k: number): Paint {
  return { r: p.r * k, g: p.g * k, b: p.b * k, s: p.s };
}

export function tinted(p: Paint, hex: string, mix: number): Paint {
  scratchColor.set(hex);
  return {
    r: p.r + (scratchColor.r - p.r) * mix,
    g: p.g + (scratchColor.g - p.g) * mix,
    b: p.b + (scratchColor.b - p.b) * mix,
    s: p.s,
  };
}

/** 材質だけ替えて色はそのまま */
export function resurface(p: Paint, surface: SurfaceId): Paint {
  return { r: p.r, g: p.g, b: p.b, s: SURFACE_INDEX[surface] };
}

/**
 * 壁に貼る面の座標系。u は壁に沿った水平、v は高さ(ワールドのy)、d は壁の面から外へ。
 * U×(0,1,0)=N になる向きで作るので、u0<u1, v0<v1 の順に出した面は必ず外を向く。
 */
export interface Frame {
  readonly x: number;
  readonly z: number;
  readonly ux: number;
  readonly uz: number;
  readonly nx: number;
  readonly nz: number;
  /** 隣の壁と模様がつながるように足す u のずれ */
  readonly uo: number;
}

export function frameAt(x: number, z: number, nx: number, nz: number): Frame {
  const ux = nz;
  const uz = -nx;
  return { x, z, ux, uz, nx, nz, uo: x * ux + z * uz };
}

export const enum Face {
  Front = 1,
  Left = 2,
  Right = 4,
  Top = 8,
  Bottom = 16,
  Back = 32,
  /** 壁に付けた箱で見える5面 */
  Wall = 31,
  All = 63,
}

const GROW = 1.7;

/** 角の落としのうち、遠くで描くのをやめる太さまで(m)。太い物は遠くでも形が分かる */
const SOFT_MAX = 0.036;
/** 距離で太さを保つか消すかを決める、細い棒の太さまで(m) */
const BAR_MAX = 0.4;
/** 細い形の太さの1目盛り(m)。角の落としと、棒 */
export const THIN_SOFT = 0.001;
export const THIN_BAR = 0.004;
/** 縮める量は太さとの比で持つ。太さ1つ分がこの目盛り */
export const THIN_STEPS = 32;

/**
 * 頂点を貯める入れ物。1頂点32バイト(位置12、法線4、uv8、色と材質4、細い形の縮め方4)。
 * 縮め方の xyz は、細い形を平らに戻す向きと量(太さとの比)。w は太さで、正なら角の落とし、負なら棒。
 */
export class MeshSink {
  pos = new Float32Array(3 * 1024);
  nor = new Int8Array(4 * 1024);
  uv = new Float32Array(2 * 1024);
  col = new Uint8Array(4 * 1024);
  thin = new Int8Array(4 * 1024);
  idx = new Uint32Array(6 * 1024);
  verts = 0;
  indices = 0;
  /** 角の落としだけの三角形。遠くでは描かない */
  soft = new Uint32Array(0);
  softIndices = 0;
  private softening = false;

  get triangles(): number {
    return (this.indices + this.softIndices) / 3;
  }

  reserve(verts: number, indices: number): void {
    if ((this.verts + verts) * 3 > this.pos.length) {
      const n = Math.ceil(Math.max(this.verts + verts, (this.pos.length / 3) * GROW));
      this.pos = grow(this.pos, new Float32Array(n * 3));
      this.nor = grow(this.nor, new Int8Array(n * 4));
      this.uv = grow(this.uv, new Float32Array(n * 2));
      this.col = grow(this.col, new Uint8Array(n * 4));
      this.thin = grow(this.thin, new Int8Array(n * 4));
    }
    if (this.softening) {
      if (this.softIndices + indices > this.soft.length) {
        this.soft = grow(this.soft, new Uint32Array(Math.ceil(Math.max(this.softIndices + indices, 1024, this.soft.length * GROW))));
      }
    } else if (this.indices + indices > this.idx.length) {
      this.idx = grow(this.idx, new Uint32Array(Math.ceil(Math.max(this.indices + indices, this.idx.length * GROW))));
    }
  }

  vertex(
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    u: number, v: number,
    p: Paint, ao: number,
  ): number {
    const i = this.verts;
    const i2 = i * 2;
    const i3 = i * 3;
    const i4 = i * 4;
    this.pos[i3] = x;
    this.pos[i3 + 1] = y;
    this.pos[i3 + 2] = z;
    this.nor[i4] = nx * 127;
    this.nor[i4 + 1] = ny * 127;
    this.nor[i4 + 2] = nz * 127;
    this.uv[i2] = u;
    this.uv[i2 + 1] = v;
    const k = ao * 255;
    this.col[i4] = clamp255(p.r * k);
    this.col[i4 + 1] = clamp255(p.g * k);
    this.col[i4 + 2] = clamp255(p.b * k);
    this.col[i4 + 3] = p.s;
    this.thin.fill(0, i4, i4 + 4);
    this.verts = i + 1;
    return i;
  }

  tri(a: number, b: number, c: number): void {
    if (this.softening) {
      const n = this.softIndices;
      this.soft[n] = a;
      this.soft[n + 1] = b;
      this.soft[n + 2] = c;
      this.softIndices = n + 3;
      return;
    }
    const n = this.indices;
    this.idx[n] = a;
    this.idx[n + 1] = b;
    this.idx[n + 2] = c;
    this.indices = n + 3;
  }

  /** 平らな四角。a,b,c,d は表から見て反時計回り。法線は形から求める */
  quad(
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    dx: number, dy: number, dz: number, du: number, dv: number,
    p: Paint, ka = 1, kb = ka, kc = ka, kd = ka,
  ): void {
    this.reserve(4, 6);
    const e1x = cx - ax;
    const e1y = cy - ay;
    const e1z = cz - az;
    const e2x = dx - bx;
    const e2y = dy - by;
    const e2z = dz - bz;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const a = this.vertex(ax, ay, az, nx, ny, nz, au, av, p, ka);
    this.vertex(bx, by, bz, nx, ny, nz, bu, bv, p, kb);
    this.vertex(cx, cy, cz, nx, ny, nz, cu, cv, p, kc);
    this.vertex(dx, dy, dz, nx, ny, nz, du, dv, p, kd);
    this.tri(a, a + 1, a + 2);
    this.tri(a, a + 2, a + 3);
  }

  triangle(
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    p: Paint, ka = 1, kb = ka, kc = ka,
  ): void {
    this.reserve(3, 3);
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const a = this.vertex(ax, ay, az, nx, ny, nz, au, av, p, ka);
    this.vertex(bx, by, bz, nx, ny, nz, bu, bv, p, kb);
    this.vertex(cx, cy, cz, nx, ny, nz, cu, cv, p, kc);
    this.tri(a, a + 1, a + 2);
  }

  /** 壁の面に平行な四角。d は面からの出(負で奥) */
  rect(f: Frame, u0: number, v0: number, u1: number, v1: number, d: number, p: Paint, aoB = 1, aoT = aoB): void {
    if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3) return;
    this.reserve(4, 6);
    const ox = f.x + f.nx * d;
    const oz = f.z + f.nz * d;
    const ax = ox + f.ux * u0;
    const az = oz + f.uz * u0;
    const bx = ox + f.ux * u1;
    const bz = oz + f.uz * u1;
    const s0 = f.uo + u0;
    const s1 = f.uo + u1;
    const a = this.vertex(ax, v0, az, f.nx, 0, f.nz, s0, v0, p, aoB);
    this.vertex(bx, v0, bz, f.nx, 0, f.nz, s1, v0, p, aoB);
    this.vertex(bx, v1, bz, f.nx, 0, f.nz, s1, v1, p, aoT);
    this.vertex(ax, v1, az, f.nx, 0, f.nz, s0, v1, p, aoT);
    this.tri(a, a + 1, a + 2);
    this.tri(a, a + 2, a + 3);
  }

  /** 水平な四角。up=true で上向き */
  flat(f: Frame, u0: number, d0: number, u1: number, d1: number, v: number, p: Paint, up: boolean, ao0 = 1, ao1 = ao0): void {
    if (Math.abs(u1 - u0) < 1e-3 || Math.abs(d1 - d0) < 1e-3) return;
    this.reserve(4, 6);
    const ny = up ? 1 : -1;
    const P = (u: number, d: number, ao: number): number =>
      this.vertex(
        f.x + f.ux * u + f.nx * d, v, f.z + f.uz * u + f.nz * d,
        0, ny, 0, f.uo + u, d, p, ao,
      );
    const a = P(u0, d0, ao0);
    P(u1, d0, ao0);
    P(u1, d1, ao1);
    P(u0, d1, ao1);
    // U×V=N なので、u→d の順は下向き。上向きは逆順にする
    if (up) {
      this.tri(a, a + 2, a + 1);
      this.tri(a, a + 3, a + 2);
    } else {
      this.tri(a, a + 1, a + 2);
      this.tri(a, a + 2, a + 3);
    }
  }

  /** u が一定の、壁に垂直な面。right=true で +u 側を向く */
  side(f: Frame, u: number, v0: number, v1: number, d0: number, d1: number, p: Paint, right: boolean, ao0 = 1, ao1 = ao0): void {
    if (Math.abs(d1 - d0) < 1e-3 || v1 - v0 < 1e-3) return;
    this.reserve(4, 6);
    const sx = right ? f.ux : -f.ux;
    const sz = right ? f.uz : -f.uz;
    const P = (v: number, d: number, ao: number): number =>
      this.vertex(
        f.x + f.ux * u + f.nx * d, v, f.z + f.uz * u + f.nz * d,
        sx, 0, sz, f.uo + u + d, v, p, ao,
      );
    const a = P(v0, d0, ao0);
    P(v0, d1, ao1);
    P(v1, d1, ao1);
    P(v1, d0, ao0);
    if (right) {
      this.tri(a, a + 2, a + 1);
      this.tri(a, a + 3, a + 2);
    } else {
      this.tri(a, a + 1, a + 2);
      this.tri(a, a + 2, a + 3);
    }
  }

  /** 壁に付けた箱。見えない面は faces で省く */
  box(
    f: Frame,
    u0: number, v0: number, d0: number,
    u1: number, v1: number, d1: number,
    p: Paint, faces: number = Face.Wall, aoB = 1, aoT = aoB,
  ): void {
    if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3 || d1 - d0 < 1e-3) return;
    const first = this.verts;
    if (faces & Face.Front) this.rect(f, u0, v0, u1, v1, d1, p, aoB, aoT);
    if (faces & Face.Left) this.side(f, u0, v0, v1, d0, d1, p, false, aoB * 0.82, aoB);
    if (faces & Face.Right) this.side(f, u1, v0, v1, d0, d1, p, true, aoB * 0.82, aoB);
    if (faces & Face.Top) this.flat(f, u0, d0, u1, d1, v1, p, true, aoT * 0.85, aoT);
    if (faces & Face.Bottom) this.flat(f, u0, d0, u1, d1, v0, p, false, aoB * 0.6, aoB * 0.8);
    if (faces & Face.Back) {
      const g = frameAt(f.x + f.nx * d0, f.z + f.nz * d0, -f.nx, -f.nz);
      this.rect(g, -u1, v0, -u0, v1, 0, p, aoB, aoT);
    }
    this.thinBox(first, f, u0, v0, d0, u1, v1, d1);
  }

  /** 幅も出も細い箱を、棒として覚える。幅は中心へ、出は壁へ縮む */
  private thinBox(first: number, f: Frame, u0: number, v0: number, d0: number, u1: number, v1: number, d1: number): void {
    const wide = u1 - u0 < v1 - v0;
    const t = wide ? u1 - u0 : v1 - v0;
    if (t > BAR_MAX || d1 - d0 > BAR_MAX || Math.max(u1 - u0, v1 - v0) < t * 3) return;
    const uc = (u0 + u1) / 2;
    const vc = (v0 + v1) / 2;
    for (let i = first; i < this.verts; i += 1) {
      const x = this.pos[i * 3]! - f.x;
      const z = this.pos[i * 3 + 2]! - f.z;
      const u = wide ? uc - (x * f.ux + z * f.uz) : 0;
      const d = d0 - (x * f.nx + z * f.nz);
      this.bar(i, f.ux * u + f.nx * d, wide ? 0 : vc - this.pos[i * 3 + 1]!, f.uz * u + f.nz * d, t);
    }
  }

  private bar(i: number, x: number, y: number, z: number, thick: number): void {
    const w = Math.max(1, Math.round(thick / THIN_BAR));
    const unit = (w * THIN_BAR) / THIN_STEPS;
    if (thick > BAR_MAX || Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > unit * 127) return;
    this.thin.set([Math.round(x / unit), Math.round(y / unit), Math.round(z / unit), -w], i * 4);
  }

  /** 落とした角を、遠くで元の角へ戻せるようにする */
  private sharpen(first: number, f: Frame, u0: number, v0: number, u1: number, v1: number, di: number, d1: number, k: number): void {
    const near = (a: number, b: number): boolean => Math.abs(a - b) < 5e-4;
    const t = this.thin;
    const w = Math.round(k / THIN_SOFT);
    const unit = (w * THIN_SOFT) / THIN_STEPS;
    for (let i = first; i < this.verts; i += 1) {
      const x = this.pos[i * 3]! - f.x;
      const z = this.pos[i * 3 + 2]! - f.z;
      const u = x * f.ux + z * f.uz;
      const v = this.pos[i * 3 + 1]!;
      const d = x * f.nx + z * f.nz;
      const du = near(u, u0 + k) ? -k : near(u, u1 - k) ? k : 0;
      const dv = near(v, v0 + k) ? -k : near(v, v1 - k) ? k : 0;
      const dd = near(d, di) ? d1 - di : 0;
      t[i * 4] = Math.round((f.ux * du + f.nx * dd) / unit);
      t[i * 4 + 1] = Math.round(dv / unit);
      t[i * 4 + 2] = Math.round((f.uz * du + f.nz * dd) / unit);
      t[i * 4 + 3] = w;
    }
  }

  /** 正面の縁を b だけ落とした箱。近くで見る物の角に光の筋を出す */
  bevelBox(
    f: Frame,
    u0: number, v0: number, d0: number,
    u1: number, v1: number, d1: number,
    b: number, p: Paint, faces: number = Face.Wall, aoB = 1, aoT = aoB,
  ): void {
    const k = Math.min(b, (u1 - u0) * 0.3, (v1 - v0) * 0.3, d1 - d0);
    if (k < 2e-3) {
      this.box(f, u0, v0, d0, u1, v1, d1, p, faces, aoB, aoT);
      return;
    }
    const di = d1 - k;
    const L = faces & Face.Left ? k : 0;
    const R = faces & Face.Right ? k : 0;
    const T = faces & Face.Top ? k : 0;
    const B = faces & Face.Bottom ? k : 0;
    const first = this.verts;
    this.rect(f, u0 + L, v0 + B, u1 - R, v1 - T, d1, p, aoB, aoT);
    if (L) this.side(f, u0, v0 + B, v1 - T, d0, di, p, false, aoB * 0.82, aoB);
    if (R) this.side(f, u1, v0 + B, v1 - T, d0, di, p, true, aoB * 0.82, aoB);
    if (T) this.flat(f, u0 + L, d0, u1 - R, di, v1, p, true, aoT * 0.85, aoT);
    if (B) this.flat(f, u0 + L, d0, u1 - R, di, v0, p, false, aoB * 0.6, aoB * 0.8);
    const soft = k <= SOFT_MAX;
    this.softening = soft;
    if (L) this.slant(f, u0, v0 + B, di, u0 + L, v0 + B, d1, u0 + L, v1 - T, d1, u0, v1 - T, di, p, aoT);
    if (R) this.slant(f, u1 - R, v0 + B, d1, u1, v0 + B, di, u1, v1 - T, di, u1 - R, v1 - T, d1, p, aoT);
    if (T) {
      this.slant(f, u0 + L, v1 - T, d1, u1 - R, v1 - T, d1, u1 - R, v1, di, u0 + L, v1, di, p, aoT);
      if (L) this.slantTri(f, u0, v1 - T, di, u0 + L, v1 - T, d1, u0 + L, v1, di, p, aoT);
      if (R) this.slantTri(f, u1 - R, v1 - T, d1, u1, v1 - T, di, u1 - R, v1, di, p, aoT);
      if (L) this.slant(f, u0, v1 - T, d0, u0, v1 - T, di, u0 + L, v1, di, u0 + L, v1, d0, p, aoT);
      if (R) this.slant(f, u1, v1 - T, di, u1, v1 - T, d0, u1 - R, v1, d0, u1 - R, v1, di, p, aoT);
    }
    if (B) this.slant(f, u0 + L, v0, di, u1 - R, v0, di, u1 - R, v0 + B, d1, u0 + L, v0 + B, d1, p, aoB * 0.8);
    this.softening = false;
    if (soft) this.sharpen(first, f, u0, v0, u1, v1, di, d1, k);
  }

  /** (u,v,d) で指定する斜めの四角。表から見て反時計回り */
  slant(
    f: Frame,
    u0: number, v0: number, d0: number,
    u1: number, v1: number, d1: number,
    u2: number, v2: number, d2: number,
    u3: number, v3: number, d3: number,
    p: Paint, ao = 1, aoTop = ao, left = 1, right = 1,
  ): void {
    const X = (u: number, d: number): number => f.x + f.ux * u + f.nx * d;
    const Z = (u: number, d: number): number => f.z + f.uz * u + f.nz * d;
    // 斜面に沿った長さで v を取り、屋根の瓦や板が伸びないようにする
    const rise = Math.hypot((v3 + v2 - v0 - v1) / 2, (d3 + d2 - d0 - d1) / 2);
    const vb = Math.min(v0, v1);
    this.quad(
      X(u0, d0), v0, Z(u0, d0), f.uo + u0, vb,
      X(u1, d1), v1, Z(u1, d1), f.uo + u1, vb,
      X(u2, d2), v2, Z(u2, d2), f.uo + u2, vb + rise,
      X(u3, d3), v3, Z(u3, d3), f.uo + u3, vb + rise,
      p, ao * left, ao * right, aoTop * right, aoTop * left,
    );
  }

  slantTri(
    f: Frame,
    u0: number, v0: number, d0: number,
    u1: number, v1: number, d1: number,
    u2: number, v2: number, d2: number,
    p: Paint, ao = 1, aoTop = ao,
  ): void {
    const rise = Math.hypot(v2 - (v0 + v1) / 2, d2 - (d0 + d1) / 2);
    this.triangle(
      f.x + f.ux * u0 + f.nx * d0, v0, f.z + f.uz * u0 + f.nz * d0, f.uo + u0, v0,
      f.x + f.ux * u1 + f.nx * d1, v1, f.z + f.uz * u1 + f.nz * d1, f.uo + u1, v0,
      f.x + f.ux * u2 + f.nx * d2, v2, f.z + f.uz * u2 + f.nz * d2, f.uo + u2, v0 + rise,
      p, ao, ao, aoTop,
    );
  }

  /** ワールドの軸に沿った箱。中心と大きさ */
  block(x: number, y: number, z: number, w: number, h: number, d: number, p: Paint, faces: number = Face.All, aoB = 1, aoT = aoB): void {
    const f = frameAt(x, z + d / 2, 0, 1);
    this.box(f, -w / 2, y - h / 2, -d, w / 2, y + h / 2, 0, p, faces, aoB, aoT);
  }

  /**
   * 円柱や塔やドーム。profile は [半径, 高さ] を下から上へ。n は角数。
   * smooth=false で面ごとに平らな多角柱になる。
   */
  lathe(
    cx: number, cz: number, profile: ReadonlyArray<readonly [number, number]>, n: number,
    p: Paint, smooth = true, phase = 0, aoB = 1, aoT = aoB, squash = 1,
  ): void {
    const rows = profile.length;
    const v0 = profile[0]![1];
    const v1 = profile[rows - 1]![1];
    const span = Math.max(1e-3, Math.abs(v1 - v0));
    let run = 0;
    for (let r = 0; r < rows - 1; r += 1) {
      const [r0, y0] = profile[r]!;
      const [r1, y1] = profile[r + 1]!;
      const len = Math.hypot(r1 - r0, y1 - y0);
      if (len < 1e-4) continue;
      const nr = (y1 - y0) / len;
      const ny = (r0 - r1) / len;
      const a0 = aoB + (aoT - aoB) * (Math.abs(y0 - v0) / span);
      const a1 = aoB + (aoT - aoB) * (Math.abs(y1 - v0) / span);
      const girth = Math.max(r0, r1) * Math.PI * 2;
      this.reserve(n * 4, n * 6);
      for (let i = 0; i < n; i += 1) {
        const t0 = phase + (i / n) * Math.PI * 2;
        const t1 = phase + ((i + 1) / n) * Math.PI * 2;
        const c0 = Math.cos(t0);
        const s0 = Math.sin(t0) * squash;
        const c1 = Math.cos(t1);
        const s1 = Math.sin(t1) * squash;
        const tm = (t0 + t1) / 2;
        const cm = Math.cos(tm);
        const sm = Math.sin(tm);
        const nx0 = smooth ? c0 : cm;
        const nz0 = smooth ? s0 / squash : sm;
        const nx1 = smooth ? c1 : cm;
        const nz1 = smooth ? s1 / squash : sm;
        const u0 = (i / n) * girth;
        const u1 = ((i + 1) / n) * girth;
        const a = this.vertex(cx + c0 * r0, y0, cz + s0 * r0, nx0 * nr, ny, nz0 * nr, -u0, run, p, a0);
        this.vertex(cx + c1 * r0, y0, cz + s1 * r0, nx1 * nr, ny, nz1 * nr, -u1, run, p, a0);
        this.vertex(cx + c1 * r1, y1, cz + s1 * r1, nx1 * nr, ny, nz1 * nr, -u1, run + len, p, a1);
        this.vertex(cx + c0 * r1, y1, cz + s0 * r1, nx0 * nr, ny, nz0 * nr, -u0, run + len, p, a1);
        // 角度が増える向きは上から見て時計回り(z が手前)なので、外向きは逆順
        if (r0 > 1e-4) this.tri(a, a + 2, a + 1);
        if (r1 > 1e-4) this.tri(a, a + 3, a + 2);
      }
      run += len;
    }
  }

  /** 円盤。塔やドラムのふた */
  disc(cx: number, y: number, cz: number, r: number, n: number, p: Paint, up = true, phase = 0, ao = 1, squash = 1): void {
    this.reserve(n + 1, n * 3);
    const ny = up ? 1 : -1;
    const c = this.vertex(cx, y, cz, 0, ny, 0, cx, cz, p, ao);
    for (let i = 0; i < n; i += 1) {
      const t = phase + (i / n) * Math.PI * 2;
      const x = cx + Math.cos(t) * r;
      const z = cz + Math.sin(t) * r * squash;
      this.vertex(x, y, z, 0, ny, 0, x, z, p, ao);
    }
    for (let i = 0; i < n; i += 1) {
      const a = c + 1 + i;
      const b = c + 1 + ((i + 1) % n);
      if (up) this.tri(c, b, a);
      else this.tri(c, a, b);
    }
  }

  /** 2点を結ぶ管。両端のふたは無い */
  tube(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, n: number, p: Paint, ao = 1, r1 = r): void {
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    dx /= len;
    dy /= len;
    dz /= len;
    // 軸に直交する2本
    let px = Math.abs(dy) > 0.95 ? 1 : -dz;
    let py = 0;
    let pz = Math.abs(dy) > 0.95 ? 0 : dx;
    const dot = px * dx + py * dy + pz * dz;
    px -= dx * dot;
    py -= dy * dot;
    pz -= dz * dot;
    const pl = Math.hypot(px, py, pz) || 1;
    px /= pl;
    py /= pl;
    pz /= pl;
    const qx = dy * pz - dz * py;
    const qy = dz * px - dx * pz;
    const qz = dx * py - dy * px;
    this.reserve((n + 1) * 2, n * 6);
    const start = this.verts;
    for (let i = 0; i <= n; i += 1) {
      const t = (i / n) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const nx = px * c + qx * s;
      const ny = py * c + qy * s;
      const nz = pz * c + qz * s;
      const u = (i / n) * Math.PI * 2 * r;
      const at = this.vertex(ax + nx * r, ay + ny * r, az + nz * r, nx, ny, nz, u, 0, p, ao);
      this.vertex(bx + nx * r1, by + ny * r1, bz + nz * r1, nx, ny, nz, u, len, p, ao);
      this.bar(at, -nx * r, -ny * r, -nz * r, r * 2);
      this.bar(at + 1, -nx * r1, -ny * r1, -nz * r1, r1 * 2);
    }
    for (let i = 0; i < n; i += 1) {
      const a = start + i * 2;
      this.tri(a, a + 2, a + 1);
      this.tri(a + 1, a + 2, a + 3);
    }
  }

  /** 2点を結ぶ角材。断面 w×h。上の面が水平に近くなる向き */
  beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h: number, p: Paint, ao = 1): void {
    let dx = bx - ax;
    let dy = by - ay;
    let dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    dx /= len;
    dy /= len;
    dz /= len;
    let sx = -dz;
    let sz = dx;
    const sl = Math.hypot(sx, sz);
    if (sl < 1e-3) {
      sx = 1;
      sz = 0;
    } else {
      sx /= sl;
      sz /= sl;
    }
    // 上向き = 横 × 進行
    const tx = -sz * dy;
    const ty = sz * dx - sx * dz;
    const tz = sx * dy;
    const sgn = ty < 0 ? -1 : 1;
    const hx = (tx * sgn * h) / 2;
    const hy = (ty * sgn * h) / 2;
    const hz = (tz * sgn * h) / 2;
    const wx = (sx * w) / 2;
    const wz = (sz * w) / 2;
    const first = this.verts;
    const face = (ox: number, oy: number, oz: number, px: number, py: number, pz: number, width: number, k: number): void => {
      // o は面の中心へのずれ、p は面の幅の半分。表から見て反時計回りかは法線で確かめる
      const x0 = ax + ox;
      const y0 = ay + oy;
      const z0 = az + oz;
      const x1 = bx + ox;
      const y1 = by + oy;
      const z1 = bz + oz;
      const cxn = (y1 - y0) * pz - (z1 - z0) * py;
      const cyn = (z1 - z0) * px - (x1 - x0) * pz;
      const czn = (x1 - x0) * py - (y1 - y0) * px;
      const flip = cxn * ox + cyn * oy + czn * oz < 0;
      const q = flip ? -1 : 1;
      this.quad(
        x0 - px * q, y0 - py * q, z0 - pz * q, 0, 0,
        x1 - px * q, y1 - py * q, z1 - pz * q, 0, len,
        x1 + px * q, y1 + py * q, z1 + pz * q, width, len,
        x0 + px * q, y0 + py * q, z0 + pz * q, width, 0,
        p, ao * k,
      );
    };
    face(hx, hy, hz, wx, 0, wz, w, 1);
    face(-hx, -hy, -hz, wx, 0, wz, w, 0.7);
    face(wx, 0, wz, hx, hy, hz, h, 0.9);
    face(-wx, 0, -wz, hx, hy, hz, h, 0.9);
    for (let i = first; i < this.verts; i += 1) {
      const x = this.pos[i * 3]! - ax;
      const y = this.pos[i * 3 + 1]! - ay;
      const z = this.pos[i * 3 + 2]! - az;
      const along = x * dx + y * dy + z * dz;
      this.bar(i, dx * along - x, dy * along - y, dz * along - z, Math.max(w, h));
    }
  }

  /** 地面の1点を中心に、形も模様の距離もまとめて拡大する */
  scale(x: number, z: number, k: number): void {
    for (let i = 0; i < this.verts; i += 1) {
      this.pos[i * 3] = x + (this.pos[i * 3]! - x) * k;
      this.pos[i * 3 + 1] = this.pos[i * 3 + 1]! * k;
      this.pos[i * 3 + 2] = z + (this.pos[i * 3 + 2]! - z) * k;
      this.uv[i * 2] = this.uv[i * 2]! * k;
      this.uv[i * 2 + 1] = this.uv[i * 2 + 1]! * k;
      // 大きすぎて目盛りに収まらない物は、細い形として扱わない
      const w = Math.round(this.thin[i * 4 + 3]! * k);
      if (Math.abs(w) > 127) this.thin.fill(0, i * 4, i * 4 + 4);
      else this.thin[i * 4 + 3] = w;
    }
  }

  append(from: MeshSink): void {
    if (from.triangles === 0) return;
    this.reserve(from.verts, from.indices);
    this.softening = true;
    this.reserve(0, from.softIndices);
    this.softening = false;
    const v = this.verts;
    this.pos.set(from.pos.subarray(0, from.verts * 3), v * 3);
    this.nor.set(from.nor.subarray(0, from.verts * 4), v * 4);
    this.uv.set(from.uv.subarray(0, from.verts * 2), v * 2);
    this.col.set(from.col.subarray(0, from.verts * 4), v * 4);
    this.thin.set(from.thin.subarray(0, from.verts * 4), v * 4);
    for (let i = 0; i < from.indices; i += 1) this.idx[this.indices + i] = from.idx[i]! + v;
    for (let i = 0; i < from.softIndices; i += 1) this.soft[this.softIndices + i] = from.soft[i]! + v;
    this.verts += from.verts;
    this.indices += from.indices;
    this.softIndices += from.softIndices;
  }

  /** 番号は、角の落としを最後に並べる。userData.core がその手前までの数 */
  geometry(): THREE.BufferGeometry | null {
    if (this.triangles === 0) return null;
    const geometry = new THREE.BufferGeometry();
    const n = this.verts;
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, n * 3), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, n * 4), 4, true));
    geometry.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, n * 2), 2));
    const packed = new THREE.InterleavedBuffer(this.col.slice(0, n * 4), 4);
    geometry.setAttribute('color', new THREE.InterleavedBufferAttribute(packed, 3, 0, true));
    geometry.setAttribute('surf', new THREE.InterleavedBufferAttribute(packed, 1, 3, false));
    geometry.setAttribute('thin', new THREE.BufferAttribute(this.thin.slice(0, n * 4), 4));
    const count = this.indices + this.softIndices;
    const idx = n > 65535 ? new Uint32Array(count) : new Uint16Array(count);
    idx.set(this.idx.subarray(0, this.indices));
    idx.set(this.soft.subarray(0, this.softIndices), this.indices);
    geometry.userData.core = this.indices;
    geometry.setIndex(new THREE.BufferAttribute(idx, 1));
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    return geometry;
  }

  /**
   * 場内のどこから見ても裏になる三角形を抜く。half は目が動ける範囲の半分、top は目の高さの上限(m)。
   * 影は裏面で描くので、影を落とすメッシュには使わない。
   */
  dropUnseen(half: number, top: number): void {
    this.indices = this.keepSeen(this.idx, this.indices, half, top);
    this.softIndices = this.keepSeen(this.soft, this.softIndices, half, top);
  }

  private keepSeen(idx: Uint32Array, count: number, half: number, top: number): number {
    const { pos } = this;
    let kept = 0;
    for (let i = 0; i < count; i += 3) {
      const a = idx[i]! * 3;
      const b = idx[i + 1]! * 3;
      const c = idx[i + 2]! * 3;
      const ux = pos[b]! - pos[a]!, uy = pos[b + 1]! - pos[a + 1]!, uz = pos[b + 2]! - pos[a + 2]!;
      const vx = pos[c]! - pos[a]!, vy = pos[c + 1]! - pos[a + 1]!, vz = pos[c + 2]! - pos[a + 2]!;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      // 表へ一番よく回り込める隅からでも裏なら、どこからでも裏
      const best = Math.abs(nx) * half + Math.abs(nz) * half + Math.max(ny * top, ny * -2) - (nx * pos[a]! + ny * pos[a + 1]! + nz * pos[a + 2]!);
      if (best <= 0) continue;
      idx[kept] = idx[i]!;
      idx[kept + 1] = idx[i + 1]!;
      idx[kept + 2] = idx[i + 2]!;
      kept += 3;
    }
    return kept;
  }

  reset(): void {
    this.verts = 0;
    this.indices = 0;
    this.softIndices = 0;
  }
}

function grow<T extends Float32Array | Int8Array | Uint8Array | Uint32Array>(from: T, to: T): T {
  to.set(from as never);
  return to;
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/** 位置から決まる、いつも同じ乱数(0..1) */
export function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(Math.round(x * 16) | 0, 374761393) ^ Math.imul(Math.round(y * 16) | 0, 668265263) ^ Math.imul(Math.round(z * 16) | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
