"""形の部品(ロフト、面、箱)と、1枚の絵に詰めるための島。単位は m、+Y が前、+Z が上、+X が右。"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Sequence

import numpy as np

TAU = math.tau
Weights = "str | Callable[[np.ndarray], dict[str, float]]"


def vec(x: float, y: float, z: float) -> np.ndarray:
    return np.array((x, y, z), dtype=float)


def unit(v: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    return v / n if n > 1e-12 else v


def rot(x: float = 0.0, y: float = 0.0, z: float = 0.0) -> np.ndarray:
    """度で指定する回転。X、Y、Z の順に掛ける。"""
    a, b, c = (math.radians(t) for t in (x, y, z))
    rx = np.array(((1, 0, 0), (0, math.cos(a), -math.sin(a)), (0, math.sin(a), math.cos(a))))
    ry = np.array(((math.cos(b), 0, math.sin(b)), (0, 1, 0), (-math.sin(b), 0, math.cos(b))))
    rz = np.array(((math.cos(c), -math.sin(c), 0), (math.sin(c), math.cos(c), 0), (0, 0, 1)))
    return rz @ ry @ rx


@dataclass
class Island:
    """絵の中の1枚。pu / pv は m で、density はほかの島との細かさの比。"""

    name: str
    paint: str
    zone: int
    density: float
    opts: dict
    lod: int = 0  # 最初にこの島を作った LOD。大きさはその LOD の形だけで決める
    lo: np.ndarray = field(default_factory=lambda: np.array((1e9, 1e9)))
    hi: np.ndarray = field(default_factory=lambda: np.array((-1e9, -1e9)))
    rect: tuple[int, int, int, int] | None = None  # x, y, w, h (px、余白を除く)
    ppm: float = 0.0


@dataclass
class Part:
    name: str
    module: str
    verts: np.ndarray
    weights: list[dict[str, float]]
    faces: list[tuple[int, ...]]
    uvs: list[list[tuple[float, float]]]
    zone: int
    island: str
    sharp: float
    soft: Callable[[np.ndarray, np.ndarray], np.ndarray] | None = None  # 隣の部品と陰をつなぐための、法線の手直し


@dataclass
class Ring:
    c: np.ndarray
    hw: float
    hh: float
    n: float = 2.0
    ex: np.ndarray | None = None
    ey: np.ndarray | None = None
    twist: float = 0.0


def superellipse(theta: np.ndarray, n: float) -> tuple[np.ndarray, np.ndarray]:
    c, s = np.cos(theta), np.sin(theta)
    e = 2.0 / n
    return np.sign(c) * np.abs(c) ** e, np.sign(s) * np.abs(s) ** e


class Kit:
    """1つの LOD を組み立てる。島の大きさは LOD0 で決め、ほかの LOD は同じ場所を使う。"""

    def __init__(self, lod: int, islands: dict[str, Island]) -> None:
        self.lod = lod
        self.islands = islands
        self.parts: list[Part] = []
        self.module = ""
        self.stack: list[tuple[np.ndarray, np.ndarray]] = [(np.eye(3), np.zeros(3))]

    # ── 置き場所 ──
    def push(self, m: np.ndarray | None = None, t: np.ndarray | None = None) -> None:
        m0, t0 = self.stack[-1]
        m = np.eye(3) if m is None else m
        t = np.zeros(3) if t is None else t
        self.stack.append((m0 @ m, m0 @ t + t0))

    def pop(self) -> None:
        self.stack.pop()

    def pick(self, options: Sequence[int]) -> int:
        return options[min(self.lod, len(options) - 1)]

    def add(
        self,
        name: str,
        verts: np.ndarray,
        faces: list[tuple[int, ...]],
        uvs: list[list[tuple[float, float]]],
        zone: int,
        paint: str,
        weights,
        density: float = 1.0,
        sharp: float = 40.0,
        mirror: bool = False,
        opts: dict | None = None,
        island: str | None = None,
        soft: Callable[[np.ndarray, np.ndarray], np.ndarray] | None = None,
    ) -> None:
        m, t = self.stack[-1]
        verts = verts @ m.T + t
        key = island or f"{self.module}/{name}"
        isl = self.islands.get(key)
        if isl is None:
            isl = self.islands[key] = Island(key, paint, zone, density, opts or {}, self.lod)
        if isl.lod == self.lod:
            flat = np.array([uv for face in uvs for uv in face])
            isl.lo = np.minimum(isl.lo, flat.min(0))
            isl.hi = np.maximum(isl.hi, flat.max(0))

        def weigh(points: np.ndarray, flip: bool) -> list[dict[str, float]]:
            out = []
            for p in points:
                w = {weights: 1.0} if isinstance(weights, str) else weights(p)
                total = sum(w.values())
                w = {b: v / total for b, v in w.items() if v / total > 0.004}
                if flip:
                    w = {swap_side(b): v for b, v in w.items()}
                out.append(w)
            return out

        self.parts.append(Part(name, self.module, verts, weigh(verts, False), faces, uvs, zone, key, sharp, soft))
        if mirror:
            side = np.array((-1.0, 1.0, 1.0))
            flipped = verts * side
            self.parts.append(
                Part(
                    f"{name}.m", self.module, flipped, weigh(verts, True),
                    [tuple(reversed(f)) for f in faces], [list(reversed(u)) for u in uvs],
                    zone, key, sharp, soft and (lambda p, n: soft(p * side, n * side) * side),
                )
            )

    # ── ロフト ──
    def loft(
        self,
        name: str,
        rings: list[Ring],
        zone: int,
        paint: str,
        weights,
        segs: Sequence[int] = (18, 10, 6),
        keep: Sequence[Sequence[int] | None] = (None, None, None),
        caps: tuple[bool, bool] = (False, False),
        start: float = 0.0,
        ref: np.ndarray | None = None,
        shape: Callable[[float, int, np.ndarray], np.ndarray] | None = None,
        lods: int = 3,
        **kw,
    ) -> None:
        if self.lod >= lods:
            return
        # 輪の向き。途中の曲がりは前後の向きの平均で受ける
        centers = np.array([r.c for r in rings])
        frames: list[tuple[np.ndarray, np.ndarray]] = []
        for i, r in enumerate(rings):
            if r.ex is not None and r.ey is not None:
                frames.append((unit(r.ex), unit(r.ey)))
                continue
            a = centers[max(0, i - 1)]
            b = centers[min(len(rings) - 1, i + 1)]
            axis = unit(b - a)
            # 決めた向きが無ければ、前の輪の向きを引き継ぐ。輪ごとに選ぶと途中でねじれる
            up = ref if ref is not None else frames[-1][1] if frames else (vec(0, 1, 0) if abs(axis[1]) < 0.9 else vec(0, 0, 1))
            ex = unit(np.cross(up, axis))
            ey = unit(np.cross(axis, ex))
            if r.twist:
                c, s = math.cos(r.twist), math.sin(r.twist)
                ex, ey = ex * c + ey * s, ey * c - ex * s
            frames.append((ex, ey))

        def ring_points(i: int, theta: np.ndarray) -> np.ndarray:
            r = rings[i]
            ex, ey = frames[i]
            sx, sy = superellipse(theta, r.n)
            return r.c + np.outer(sx * r.hw, ex) + np.outer(sy * r.hh, ey)

        fine = start + np.linspace(0, TAU, 257)
        loops = [ring_points(i, fine) for i in range(len(rings))]
        peri = [float(np.linalg.norm(np.diff(p, axis=0), axis=1).sum()) for p in loops]
        big = int(np.argmax(peri))
        arc = np.concatenate(([0.0], np.cumsum(np.linalg.norm(np.diff(loops[big], axis=0), axis=1))))
        # 縦は、輪のふちが実際に進む長さの平均で測る(細る所でも絵が伸びない)
        v = [0.0]
        for i in range(1, len(rings)):
            v.append(v[-1] + float(np.linalg.norm(loops[i] - loops[i - 1], axis=1).mean()))

        rows = keep[min(self.lod, len(keep) - 1)]
        rows = list(range(len(rings))) if rows is None else [i % len(rings) for i in rows]
        s_count = self.pick(segs)
        theta = start + TAU * np.arange(s_count) / s_count
        u = np.interp(np.append(theta, start + TAU), fine, arc)
        verts: list[np.ndarray] = []
        for i in rows:
            pts = ring_points(i, theta)
            if shape is not None:
                pts = np.array([shape(float(th), i, p) for th, p in zip(theta, pts)])
            verts.extend(pts)
        faces: list[tuple[int, ...]] = []
        uvs: list[list[tuple[float, float]]] = []
        for a in range(len(rows) - 1):
            for j in range(s_count):
                j1 = (j + 1) % s_count
                lo, hi = a * s_count, (a + 1) * s_count
                faces.append((lo + j, lo + j1, hi + j1, hi + j))
                v0, v1 = v[rows[a]], v[rows[a + 1]]
                uvs.append([(u[j], v0), (u[j + 1], v0), (u[j + 1], v1), (u[j], v1)])
        for end, wanted in enumerate(caps):
            if not wanted:
                continue
            row = 0 if end == 0 else len(rows) - 1
            i = rows[row]
            base = row * s_count
            pts = np.array(verts[base:base + s_count])
            ex, ey = frames[i]
            local = np.stack(((pts - rings[i].c) @ ex, (pts - rings[i].c) @ ey), 1)
            # ふたの絵は島の外側に並べて置く
            r = rings[i]
            off = np.array((arc[-1] + 0.004 + r.hw, r.hh if end == 0 else r.hh * 3 + 0.004))
            center = len(verts)
            verts.append(pts.mean(0))
            for j in range(s_count):
                j1 = (j + 1) % s_count
                tri = (center, base + j1, base + j) if end == 0 else (center, base + j, base + j1)
                uv_c = tuple(off + local.mean(0))
                a_uv, b_uv = tuple(off + local[j1]), tuple(off + local[j])
                faces.append(tri)
                uvs.append([uv_c, a_uv, b_uv] if end == 0 else [uv_c, b_uv, a_uv])
        self.add(name, np.array(verts), faces, uvs, zone, paint, weights, **kw)

    # ── 角を落とした箱。axis の向きに伸ばす ──
    def box(
        self,
        name: str,
        c: np.ndarray,
        size: tuple[float, float, float],
        zone: int,
        paint: str,
        weights,
        axis: str = "z",
        bevel: float = 0.006,
        n: float = 7.0,
        taper: tuple[float, float] = (1.0, 1.0),
        shear: tuple[float, float] = (0.0, 0.0),
        segs: Sequence[int] = (8, 8, 4),
        caps: tuple[bool, bool] = (True, True),
        mid: int = 0,
        bulge: float = 0.0,
        flip: bool = False,
        **kw,
    ) -> None:
        sx, sy, sz = (s * 0.5 for s in size)
        if axis == "z":
            d, ex, ey, hw, hh, hl = vec(0, 0, 1), vec(1, 0, 0), vec(0, 1, 0), sx, sy, sz
        elif axis == "y":
            d, ex, ey, hw, hh, hl = vec(0, 1, 0), vec(-1, 0, 0), vec(0, 0, 1), sx, sz, sy
        else:
            d, ex, ey, hw, hh, hl = vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1), sy, sz, sx
        b = min(bevel, hw * 0.45, hh * 0.45, hl * 0.45)
        ts = [(-hl, 1), (-hl + b, 0)] + [(-hl + b + (2 * hl - 2 * b) * (i + 1) / (mid + 1), 0) for i in range(mid)] + [(hl - b, 0), (hl, 1)]
        rings = []
        for t, edge in ts:
            f = (t / hl + 1) * 0.5
            k = taper[0] + (taper[1] - taper[0]) * f + bulge * (1 - (2 * f - 1) ** 2)
            rings.append(Ring(
                c + d * t + ex * shear[0] * (f - 0.5) + ey * shear[1] * (f - 0.5),
                hw * k - b * edge, hh * k - b * edge, n, ex, ey,
            ))
        kw.setdefault("sharp", 50.0)
        keep = (None, None, None) if mid else (None, None, (0, 3))
        # 角が頂点に来るように、8角は半分ずらす
        start = -math.pi * 0.75 if self.pick(segs) == 4 else TAU / (2 * self.pick(segs)) - math.pi * 0.75
        self.loft(name, rings, zone, paint, weights, segs=segs, caps=caps, keep=keep, start=start, **kw)

    def tube(self, name: str, points: list[np.ndarray], r: float | list[float], zone: int, paint: str, weights, flat: float = 1.0, **kw) -> None:
        rr = [r] * len(points) if isinstance(r, (int, float)) else r
        rings = [Ring(p, q, q * flat) for p, q in zip(points, rr)]
        kw.setdefault("segs", (8, 6, 4))
        self.loft(name, rings, zone, paint, weights, **kw)

    # ── 1枚の面。f(s, t) は 0..1 の2つの値から位置を返す ──
    def sheet(
        self,
        name: str,
        f: Callable[[float, float], np.ndarray],
        zone: int,
        paint: str,
        weights,
        grid: Sequence[tuple[int, int]] = ((10, 10), (6, 6), (3, 3)),
        thick: float = 0.0,
        wrap: bool = False,
        polar: float | None = None,
        size: tuple[float, float] | None = None,
        lods: int = 3,
        inside: Callable[[np.ndarray, float, float], np.ndarray] | None = None,
        flip: bool = False,
        **kw,
    ) -> None:
        if self.lod >= lods:
            return
        nu, nv = grid[min(self.lod, len(grid) - 1)]
        if size is None:
            a = np.array([[f(s, t) for s in np.linspace(0, 1, 17)] for t in np.linspace(0, 1, 17)])
            size = (
                float(np.linalg.norm(np.diff(a, axis=1), axis=2).sum(1).max()),
                float(np.linalg.norm(np.diff(a, axis=0), axis=2).sum(0).max()),
            )
        su, sv = size

        def uv(s: float, t: float, out: float = 0.0) -> tuple[float, float]:
            if polar is not None:
                r = (t * sv + out) if polar == 0 else (polar + t * sv + out)
                return (r * math.cos(s * TAU), r * math.sin(s * TAU))
            du = -out if s <= 0 and not wrap else out if s >= 1 and not wrap else 0.0
            dv = -out if t <= 0 else out if t >= 1 else 0.0
            return (s * su + du, t * sv + dv)

        cols = nu if wrap else nu + 1
        verts: list[np.ndarray] = []
        index: dict[tuple[int, int], int] = {}
        pole = polar == 0
        for j in range(nv + 1):
            for i in range(cols):
                if pole and j == 0 and i > 0:
                    index[i, j] = index[0, 0]
                    continue
                index[i, j] = len(verts)
                verts.append(f(i / nu, j / nv))
        faces: list[tuple[int, ...]] = []
        uvs: list[list[tuple[float, float]]] = []

        def emit(face: list[int], uvl: list[tuple[float, float]]) -> None:
            if flip:
                face, uvl = face[::-1], uvl[::-1]
            faces.append(tuple(face))
            uvs.append(uvl)

        for j in range(nv):
            for i in range(nu):
                i1 = (i + 1) % cols
                quad = [index[i, j], index[i1, j], index[i1, j + 1], index[i, j + 1]]
                uvq = [uv(i / nu, j / nv), uv((i + 1) / nu, j / nv), uv((i + 1) / nu, (j + 1) / nv), uv(i / nu, (j + 1) / nv)]
                if pole and j == 0:
                    quad, uvq = [quad[0], quad[2], quad[3]], [uvq[0], uvq[2], uvq[3]]
                emit(quad, uvq)
        if thick > 0:
            # ふちを内側へ折り返す。裏面は見えないので作らない
            loop: list[tuple[int, int]] = []
            if wrap:
                loop = [(i, nv) for i in range(nu + 1)]
            else:
                loop = (
                    [(i, 0) for i in range(nu)] + [(nu, j) for j in range(nv)]
                    + [(i, nv) for i in range(nu, 0, -1)] + [(0, j) for j in range(nv, 0, -1)] + [(0, 0)]
                )
            def normal_at(i: int, j: int) -> np.ndarray:
                s, t, e = i / nu, j / nv, 0.02
                fs = f(min(1, s + e) if not wrap else s + e, t) - f(max(0, s - e) if not wrap else s - e, t)
                ft = f(s, min(1, t + e)) - f(s, max(0, t - e))
                n = unit(np.cross(fs, ft))
                return -n if flip else n
            lower = []
            for i, j in loop:
                p = verts[index[i % cols if wrap else i, j]]
                q = inside(p, i / nu, j / nv) if inside else p - normal_at(i, j) * thick
                lower.append(len(verts))
                verts.append(q)
            for k in range(len(loop) - 1):
                (i0, j0), (i1, j1) = loop[k], loop[k + 1]
                a, b = index[i0 % cols if wrap else i0, j0], index[i1 % cols if wrap else i1, j1]
                ua, ub = uv(i0 / nu, j0 / nv), uv(i1 / nu, j1 / nv)
                la, lb = uv(i0 / nu, j0 / nv, thick), uv(i1 / nu, j1 / nv, thick)
                if wrap:
                    face, uvl = [a, b, lower[k + 1], lower[k]], [ua, ub, lb, la]
                else:
                    face, uvl = [b, a, lower[k], lower[k + 1]], [ub, ua, la, lb]
                emit(face, uvl)
        self.add(name, np.array(verts), faces, uvs, zone, paint, weights, **kw)


def swap_side(bone: str) -> str:
    if bone.endswith("_l"):
        return bone[:-2] + "_r"
    if bone.endswith("_r"):
        return bone[:-2] + "_l"
    return bone


# ── 島を1枚に詰める ──
def pack(islands: dict[str, Island], size: int, pad: int) -> float:
    """全部が入る一番大きな細かさ(px/m)を二分探索で決め、各島の rect を埋める。"""
    items = sorted(islands.values(), key=lambda i: -float((i.hi - i.lo)[1]) * i.density)

    def attempt(ppm: float, commit: bool) -> bool:
        # 空いている高さを x ごとに持つ、単純なスカイライン詰め
        sky = np.zeros(size, dtype=int)
        for isl in items:
            w, h = (int(math.ceil(float(d) * ppm * isl.density)) + 1 for d in isl.hi - isl.lo)
            fw, fh = w + pad * 2, h + pad * 2
            if fw > size:
                return False
            best = None
            step = 4
            for x in range(0, size - fw + 1, step):
                top = int(sky[x:x + fw].max())
                if top + fh <= size and (best is None or top < best[1]):
                    best = (x, top)
            if best is None:
                return False
            x, y = best
            sky[x:x + fw] = y + fh
            if commit:
                isl.rect = (x + pad, y + pad, w, h)
                isl.ppm = ppm * isl.density
        return True

    lo, hi = 50.0, 3000.0
    for _ in range(18):
        mid = (lo + hi) * 0.5
        if attempt(mid, False):
            lo = mid
        else:
            hi = mid
    attempt(lo, True)
    return lo


def atlas_uv(isl: Island, uv: tuple[float, float], size: int) -> tuple[float, float]:
    x, y, _w, _h = isl.rect
    return ((x + 0.5 + (uv[0] - isl.lo[0]) * isl.ppm) / size, (y + 0.5 + (uv[1] - isl.lo[1]) * isl.ppm) / size)
