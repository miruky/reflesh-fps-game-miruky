// 銃の部品の形。面取りの帯は両隣の面の法線をつないで渡すので、少ない三角形で角の照り返しが出る。
// どれも非indexedで position と normal だけを持つ。
import * as THREE from 'three';

type V = [number, number, number];

class Mesh3 {
  private readonly p: number[] = [];
  private readonly n: number[] = [];

  /** 表裏は、渡した法線の向きに合わせて決める */
  tri(a: V, b: V, c: V, na: V, nb: V = na, nc: V = na): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-18) return;
    const out = cx * (na[0] + nb[0] + nc[0]) + cy * (na[1] + nb[1] + nc[1]) + cz * (na[2] + nb[2] + nc[2]);
    if (out >= 0) {
      this.p.push(...a, ...b, ...c);
      this.n.push(...na, ...nb, ...nc);
    } else {
      this.p.push(...a, ...c, ...b);
      this.n.push(...na, ...nc, ...nb);
    }
  }

  quad(a: V, b: V, c: V, d: V, na: V, nb: V = na, nc: V = na, nd: V = na): void {
    this.tri(a, b, c, na, nb, nc);
    this.tri(a, c, d, na, nc, nd);
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    return g;
  }
}

/** 12の稜をすべて面取りした箱(44三角形) */
export function bevelBox(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  const half: V = [Math.abs(w) / 2, Math.abs(h) / 2, Math.abs(d) / 2];
  const b = Math.min(bevel, half[0] * 0.8, half[1] * 0.8, half[2] * 0.8);
  const m = new Mesh3();
  // 角(s)の、軸 axis の面の上の点
  const at = (s: V, axis: number): V => {
    const out: V = [0, 0, 0];
    for (let i = 0; i < 3; i += 1) out[i] = s[i]! * (i === axis ? half[i]! : half[i]! - b);
    return out;
  };
  const nm = (axis: number, sign: number): V => {
    const out: V = [0, 0, 0];
    out[axis] = sign;
    return out;
  };
  const signs = [-1, 1];
  for (let a = 0; a < 3; a += 1) {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    for (const sa of signs) {
      const c = (su: number, sv: number): V => {
        const s: V = [0, 0, 0];
        s[a] = sa; s[u] = su; s[v] = sv;
        return at(s, a);
      };
      m.quad(c(-1, -1), c(1, -1), c(1, 1), c(-1, 1), nm(a, sa));
    }
    // 軸 a に沿う4本の稜
    for (const su of signs) {
      for (const sv of signs) {
        const s0: V = [0, 0, 0];
        const s1: V = [0, 0, 0];
        s0[a] = -1; s1[a] = 1;
        s0[u] = s1[u] = su;
        s0[v] = s1[v] = sv;
        const nu = nm(u, su);
        const nv = nm(v, sv);
        m.quad(at(s0, u), at(s1, u), at(s1, v), at(s0, v), nu, nu, nv, nv);
      }
    }
  }
  for (const x of signs) {
    for (const y of signs) {
      for (const z of signs) {
        const s: V = [x, y, z];
        m.tri(at(s, 0), at(s, 1), at(s, 2), nm(0, x), nm(1, y), nm(2, z));
      }
    }
  }
  return m.build();
}

/** 丸みの大きい箱(握り、床尾、弾倉の外側など) */
export function roundBox(w: number, h: number, d: number, radius: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2] as const;
  const r = Math.min(radius, half[0] * 0.9, half[1] * 0.9, half[2] * 0.9);
  const lines = half.map((e) => [-e, -e + r * 0.42, -e + r, e - r, e - r * 0.42, e]);
  const m = new Mesh3();
  const project = (p: V): [V, V] => {
    const inner: V = [0, 0, 0];
    for (let i = 0; i < 3; i += 1) inner[i] = THREE.MathUtils.clamp(p[i]!, -(half[i]! - r), half[i]! - r);
    const dx = p[0] - inner[0], dy = p[1] - inner[1], dz = p[2] - inner[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    const n: V = [dx / len, dy / len, dz / len];
    return [[inner[0] + n[0] * r, inner[1] + n[1] * r, inner[2] + n[2] * r], n];
  };
  for (let a = 0; a < 3; a += 1) {
    const u = (a + 1) % 3;
    const v = (a + 2) % 3;
    for (const sa of [-1, 1]) {
      for (let i = 0; i < 5; i += 1) {
        for (let j = 0; j < 5; j += 1) {
          const c = (iu: number, iv: number): [V, V] => {
            const p: V = [0, 0, 0];
            p[a] = sa * half[a]!; p[u] = lines[u]![iu]!; p[v] = lines[v]![iv]!;
            return project(p);
          };
          const q = [c(i, j), c(i + 1, j), c(i + 1, j + 1), c(i, j + 1)] as const;
          m.quad(q[0][0], q[1][0], q[2][0], q[3][0], q[0][1], q[1][1], q[2][1], q[3][1]);
        }
      }
    }
  }
  return m.build();
}

/**
 * 横から見た輪郭([z, y] の並び)を幅 width で押し出し、両側の縁を面取りする。
 * 握り、弾倉、床尾、引き金のような、箱では作れない形に使う。
 */
export function prismX(points: ReadonlyArray<readonly [number, number]>, width: number, bevel: number): THREE.BufferGeometry {
  const pts = points.map(([z, y]) => new THREE.Vector2(z, y));
  if (THREE.ShapeUtils.isClockWise(pts)) pts.reverse();
  const count = pts.length;
  const hw = width / 2;
  const b = Math.min(bevel, hw * 0.8);
  // 反時計回りの辺の外向き法線
  const edgeN = pts.map((p, i) => {
    const q = pts[(i + 1) % count]!;
    return new THREE.Vector2(q.y - p.y, p.x - q.x).normalize();
  });
  const inset = pts.map((p, i) => {
    const a = edgeN[(i + count - 1) % count]!;
    const c = edgeN[i]!;
    const k = b / Math.max(0.35, 1 + a.dot(c));
    return new THREE.Vector2(p.x - (a.x + c.x) * k, p.y - (a.y + c.y) * k);
  });
  // 浅い角は法線を混ぜて、曲面に見せる
  const normalAt = (edge: number, vertex: number): V => {
    const other = edgeN[vertex === edge ? (edge + count - 1) % count : (edge + 1) % count]!;
    const own = edgeN[edge]!;
    const n = own.dot(other) > 0.72 ? own.clone().add(other).normalize() : own;
    return [0, n.y, n.x];
  };
  const p3 = (x: number, p: THREE.Vector2): V => [x, p.y, p.x];
  const m = new Mesh3();
  const faces = THREE.ShapeUtils.triangulateShape(inset, []);
  for (const side of [-1, 1]) {
    const nx: V = [side, 0, 0];
    for (const f of faces) m.tri(p3(side * hw, inset[f[0]!]!), p3(side * hw, inset[f[1]!]!), p3(side * hw, inset[f[2]!]!), nx);
    for (let i = 0; i < count; i += 1) {
      const j = (i + 1) % count;
      const ni = normalAt(i, i);
      const nj = normalAt(i, j);
      m.quad(p3(side * hw, inset[i]!), p3(side * hw, inset[j]!), p3(side * (hw - b), pts[j]!), p3(side * (hw - b), pts[i]!), nx, nx, nj, ni);
    }
  }
  for (let i = 0; i < count; i += 1) {
    const j = (i + 1) % count;
    const ni = normalAt(i, i);
    const nj = normalAt(i, j);
    m.quad(p3(hw - b, pts[i]!), p3(hw - b, pts[j]!), p3(-(hw - b), pts[j]!), p3(-(hw - b), pts[i]!), ni, nj, nj, ni);
  }
  return m.build();
}

/**
 * [半径, z] の並びをZ軸まわりに回した形。後ろ(+z)から前(-z)へ並べる。
 * 短い区間は面取りとして扱い、両隣の法線をつなぐ。
 */
export function latheZ(profile: ReadonlyArray<readonly [number, number]>, segments: number): THREE.BufferGeometry {
  const seg = profile.length - 1;
  const ns: Array<[number, number]> = [];
  const len: number[] = [];
  for (let i = 0; i < seg; i += 1) {
    const dr = profile[i + 1]![0] - profile[i]![0];
    const dz = profile[i + 1]![1] - profile[i]![1];
    const l = Math.hypot(dr, dz) || 1;
    len.push(l);
    ns.push([-dz / l, dr / l]);
  }
  const short = (i: number): boolean => len[i]! < 0.0032 && i > 0 && i < seg - 1;
  const m = new Mesh3();
  const cos: number[] = [];
  const sin: number[] = [];
  for (let s = 0; s <= segments; s += 1) {
    const a = (s / segments) * Math.PI * 2;
    cos.push(Math.cos(a));
    sin.push(Math.sin(a));
  }
  for (let i = 0; i < seg; i += 1) {
    const [r0, z0] = profile[i]!;
    const [r1, z1] = profile[i + 1]!;
    const a = short(i) ? ns[i - 1]! : ns[i]!;
    const c = short(i) ? ns[i + 1]! : ns[i]!;
    for (let s = 0; s < segments; s += 1) {
      const p = (r: number, z: number, k: number): V => [r * cos[k]!, r * sin[k]!, z];
      const n = (v: [number, number], k: number): V => [v[0] * cos[k]!, v[0] * sin[k]!, v[1]];
      const t = s + 1;
      if (r0 > 1e-5) m.tri(p(r0, z0, s), p(r0, z0, t), p(r1, z1, t), n(a, s), n(a, t), n(c, t));
      if (r1 > 1e-5) m.tri(p(r0, z0, s), p(r1, z1, t), p(r1, z1, s), n(a, s), n(c, t), n(c, s));
    }
  }
  return m.build();
}

/** 両端を面取りした円柱。長さはZ方向 */
export function rodZ(radius: number, length: number, segments: number, chamfer = radius * 0.18): THREE.BufferGeometry {
  const c = Math.min(chamfer, radius * 0.6, length * 0.4, 0.003);
  const h = length / 2;
  return latheZ([[0, h], [radius - c, h], [radius, h - c], [radius, -h + c], [radius - c, -h], [0, -h]], segments);
}

/**
 * 前後に長い部品(機関部、被筒、床尾)の胴。断面の上の角を大きく落とし、下半分を一段細くする。
 * 外寸は w×h×d の箱と同じ。
 */
export function hullZ(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  const x = w / 2;
  const y = h / 2;
  const top = Math.min(0.012, w * 0.2, h * 0.2);
  const step = Math.min(0.0032, w * 0.05);
  const waist = -h * 0.08;
  const low = Math.min(0.006, h * 0.1);
  const g = prismX([
    [-x + step + low, -y], [x - step - low, -y], [x - step, -y + low], [x - step, waist - step * 1.4], [x, waist],
    [x, y - top], [x - top, y], [-x + top, y], [-x, y - top], [-x, waist], [-x + step, waist - step * 1.4], [-x + step, -y + low],
  ], d, bevel);
  // 断面(z, y)を(x, y)へ向ける
  g.rotateY(Math.PI / 2);
  return g;
}
