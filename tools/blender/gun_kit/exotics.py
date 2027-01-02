"""特殊武器(クナイ、和弓、鉄扇、火縄銃、雷の杖、手裏剣の射出器)。

動く部品の置き方は src/render/exotic-layout.ts と src/render/exotic-body.ts が持つので、寸法を変える時は両方を直す。
"""

from __future__ import annotations

import math
from typing import Callable, Iterable, Sequence

import numpy as np

from . import core
from .core import (
    BARE, FLAT, GLOW, METAL, POLY, TAU, Gun, Part, Solid, _object, beam, box, chamf, circle, lathe, limb, loft, pin, plate, post, ring, rod, rrect, sect, span,
    srgb, super_loop, tube_path,
)

P2 = tuple[float, float]
P3 = tuple[float, float, float]

core.MATS.update({
    "kuro": (0x3A3D44, 0.40, 0.72, METAL),
    "edge": (0xC4C8CD, 0.22, 0.88, BARE),
    "ground": (0x8E9298, 0.30, 0.86, BARE),
    "iron": (0x2C2E33, 0.46, 0.66, METAL),
    "gold": (0xC4923A, 0.27, 0.92, BARE),
    "golddim": (0x8A6428, 0.36, 0.88, BARE),
    "silverin": (0xA9ADB2, 0.30, 0.90, BARE),
    "urushi": (0x141317, 0.20, 0.10, POLY),
    "shu": (0x8E2418, 0.26, 0.06, POLY),
    "rattan": (0xC3A873, 0.56, 0.00, POLY),
    "cordred": (0x7C1D19, 0.82, 0.00, POLY),
    "cordnavy": (0x23293F, 0.84, 0.00, POLY),
    "cordpale": (0xB7A88C, 0.84, 0.00, POLY),
    "star": (0x858A93, 0.28, 0.84, METAL),
    "leather": (0x33211B, 0.66, 0.00, POLY),
    "paper": (0x16283C, 0.68, 0.00, POLY),
    "paperback": (0x1A2230, 0.70, 0.00, POLY),
    "bamboo": (0x9A7A45, 0.42, 0.00, POLY),
    "stock": (0x6B331A, 0.34, 0.00, core.WOOD),
    "ember": (0xFF6A1E, 0.60, 0.0, GLOW),
    "string": (0xD8D0BC, 0.70, 0.0, GLOW),
    "bolt": (0x9CC6FF, 0.40, 0.0, GLOW),
    "moon": (0xDCE6FF, 0.40, 0.0, GLOW),
    "wind": (0x66DDFF, 0.50, 0.0, GLOW),
})


# ── 道具 ──

def cat(points: Sequence[Sequence[float]], n: int) -> list[tuple[float, ...]]:
    """通る点から、なめらかな曲線の n+1 点"""
    p = [np.array(q, dtype=float) for q in points]
    p = [2 * p[0] - p[1], *p, 2 * p[-1] - p[-2]]
    out = []
    spans = len(p) - 3
    for i in range(n + 1):
        t = i / n * spans
        k = min(int(t), spans - 1)
        u = t - k
        a, b, c, d = p[k:k + 4]
        out.append(tuple(0.5 * ((2 * b) + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3)))
    return out


def helix(r: float, z0: float, z1: float, turns: float, wire: float, seg: int = 6, per: int = 14, x: float = 0, y: float = 0, a0: float = 0.0, r1: float | None = None) -> Solid:
    n = max(3, round(abs(turns) * per))
    rr = r if r1 is None else r1
    pts = [(x + (r + (rr - r) * i / n) * math.cos(a0 + TAU * turns * i / n), y + (r + (rr - r) * i / n) * math.sin(a0 + TAU * turns * i / n), z0 + (z1 - z0) * i / n) for i in range(n + 1)]
    return tube_path(pts, wire, seg)


def torus(radius: float, wire: float, seg: int = 24, sides: int = 8, flat: float = 1.0) -> Solid:
    """Z を軸にした輪。flat は Z 方向の厚みの比"""
    v, f = [], []
    for i in range(seg):
        a = TAU * i / seg
        for j in range(sides):
            b = TAU * j / sides
            q = radius + wire * math.cos(b)
            v.append((q * math.cos(a), q * math.sin(a), wire * math.sin(b) * flat))
    for i in range(seg):
        for j in range(sides):
            k, m = (i + 1) % seg, (j + 1) % sides
            f.append((i * sides + j, k * sides + j, k * sides + m, i * sides + m))
    s = Solid(np.array(v), f)
    return s if core.volume(s) > 0 else Solid(s.v, [tuple(reversed(q)) for q in f])


def sheet(g: Gun, polys: Iterable[Sequence[P3]], facing: P3 | Callable[[np.ndarray], Sequence[float]], mat: str, color: int | None = None) -> None:
    """面に貼る薄い模様。facing の側から見える向きに揃える"""
    v: list[P3] = []
    f: list[tuple[int, ...]] = []
    for poly in polys:
        if len(poly) < 3:
            continue
        p = np.array(poly, dtype=float)
        n = np.zeros(3)
        for i in range(1, len(p) - 1):
            n += np.cross(p[i] - p[0], p[i + 1] - p[0])
        if np.linalg.norm(n) < 1e-9:
            continue
        want = np.array(facing(p.mean(0)) if callable(facing) else facing, dtype=float)
        if n.dot(want) < 0:
            p = p[::-1]
        f.append(tuple(range(len(v), len(v) + len(p))))
        v += [tuple(q) for q in p]
    if f:
        g.parts.append(Part(None, _object(Solid(np.array(v), f)), mat, g.node, 1.0, color, 1.0, 1.0))


def strip(points: Sequence[P2], width: float | Callable[[float], float], closed: bool = False) -> list[list[P2]]:
    """平面の線を、幅のある四角の並びにする"""
    p = [np.array(q, dtype=float) for q in points]
    n = len(p)
    sides = []
    for i in range(n):
        a = p[i - 1] if i > 0 or closed else p[i]
        b = p[(i + 1) % n] if i < n - 1 or closed else p[i]
        d = b - a
        d = d / max(1e-9, np.linalg.norm(d))
        w = (width(i / (n - 1)) if callable(width) else width) / 2
        m = np.array((-d[1], d[0])) * w
        sides.append((p[i] + m, p[i] - m))
    out = []
    for i in range(n if closed else n - 1):
        (a0, a1), (b0, b1) = sides[i], sides[(i + 1) % n]
        out.append([tuple(a0), tuple(a1), tuple(b1), tuple(b0)])
    return out


def clip(poly: Sequence[P2], region: Sequence[P2]) -> list[P2]:
    """反時計回りの凸な region で切り取る"""
    out = [tuple(q) for q in poly]
    for i in range(len(region)):
        ax, ay = region[i]
        bx, by = region[(i + 1) % len(region)]

        def side(q: P2) -> float:
            return (bx - ax) * (q[1] - ay) - (by - ay) * (q[0] - ax)
        src, out = out, []
        for k in range(len(src)):
            a, b = src[k], src[(k + 1) % len(src)]
            sa, sb = side(a), side(b)
            if sa >= 0:
                out.append(a)
            if (sa >= 0) != (sb >= 0):
                t = sa / (sa - sb)
                out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
        if len(out) < 3:
            return []
    return out


# 雷文(四角い渦)の1つ分。単位の四角の中の線
FRET = [(0.0, 0.0), (0.92, 0.0), (0.92, 1.0), (0.14, 1.0), (0.14, 0.34), (0.62, 0.34), (0.62, 0.66), (0.40, 0.66)]


def fret_ring(g: Gun, r: float, z0: float, z1: float, count: int, mat: str = "gold", x: float = 0, y: float = 0, lift: float = 0.0003, width: float = 0.13) -> None:
    """筒に巻いた雷文"""
    def wrap(q: P2) -> P3:
        a = TAU * q[0] / count
        return (x + (r + lift) * math.cos(a), y + (r + lift) * math.sin(a), z0 + (z1 - z0) * q[1])
    polys = []
    for i in range(count):
        for a, b in zip(FRET, FRET[1:]):
            lo = (min(a[0], b[0]) - width / 2, min(a[1], b[1]) * 0.86 + 0.07 - width / 2)
            hi = (max(a[0], b[0]) + width / 2, max(a[1], b[1]) * 0.86 + 0.07 + width / 2)
            steps = max(1, math.ceil((hi[0] - lo[0]) * 2))
            for s in range(steps):
                u0 = lo[0] + (hi[0] - lo[0]) * s / steps
                u1 = lo[0] + (hi[0] - lo[0]) * (s + 1) / steps
                polys.append([wrap((i + u0, lo[1])), wrap((i + u1, lo[1])), wrap((i + u1, hi[1])), wrap((i + u0, hi[1]))])
    sheet(g, polys, lambda c: (c[0] - x, c[1] - y, 0), mat)


def rivet(g: Gun, r: float, h: float, mat: str = "gold", seg: int = 12) -> Solid:
    return lathe([(0.0, -h * 0.5), (r, -h * 0.5), (r, h * 0.2), (r * 0.72, h * 0.75), (0.0, h)], 0, 0, seg)


def spiral(cx: float, cy: float, r0: float, r1: float, a0: float, turns: float, n: int = 44) -> list[P2]:
    return [(cx + (r0 + (r1 - r0) * (i / n) ** 1.15) * math.cos(a0 + TAU * turns * i / n), cy + (r0 + (r1 - r0) * (i / n) ** 1.15) * math.sin(a0 + TAU * turns * i / n)) for i in range(n + 1)]


# ── クナイ ──

KUNAI_ROLL = -46.0  # 刃の平を、持ち手の目の側へ向ける


def _kunai_half(t: float) -> float:
    """刃の根元(0)から先(1)までの半幅"""
    if t < 0.17:
        u = t / 0.17
        return 0.0084 + 0.0206 * (u * u * (3 - 2 * u))
    u = (t - 0.17) / 0.83
    return max(0.00025, 0.029 * (0.72 * (1 - u) + 0.28 * (1 - u ** 1.9)))


def kunai(g: Gun) -> None:
    z0, z1 = -0.176, -0.500

    def roll(s: Solid) -> Solid:
        return s.turn(rz=KUNAI_ROLL)

    rows = []
    for i in range(27):
        t = (i / 26) ** 1.05
        w = _kunai_half(t)
        r = 0.0076 if t < 0.17 else 0.0076 - 0.0062 * ((t - 0.17) / 0.83) ** 1.1
        r = min(r, w * 0.9)
        e = min(0.0066, w * 0.46)
        q = r * (e / w) * 0.92
        rows.append((z0 + (z1 - z0) * t, w, r, e, q, t))
    with g.on("blade"):
        # 鎬の立った身
        core_loops = [[(r, 0.0, z), (q, w - e, z), (-q, w - e, z), (-r, 0.0, z), (-q, -(w - e), z), (q, -(w - e), z)] for z, w, r, e, q, _ in rows]
        g.add(roll(loft(core_loops)), "kuro", 0.0, angle=22, reach=0.030)
        # 研ぎ出した刃。身より明るい
        for s in (1, -1):
            g.add(roll(loft([[(q, s * (w - e), z), (0.0, s * w, z), (-q, s * (w - e), z)] for z, w, r, e, q, _ in rows])), "edge", 0.0, angle=22, reach=0.035)
        # 鎬の峰と、刃との境の筋
        for face in (1, -1):
            ridge, line = [], []
            for a, b in zip(rows[3:], rows[4:]):
                lift = 0.00022
                ridge.append([(face * (a[2] + lift), -0.0007, a[0]), (face * (a[2] + lift), 0.0007, a[0]), (face * (b[2] + lift), 0.0007, b[0]), (face * (b[2] + lift), -0.0007, b[0])])
                for s in (1, -1):
                    def at(row, k):
                        y = (row[1] - row[3]) * k
                        return (face * (row[2] + (row[4] - row[2]) * k + lift), s * y, row[0])
                    line.append([at(a, 0.93), at(a, 1.0), at(b, 1.0), at(b, 0.93)])
            turn = math.radians(KUNAI_ROLL)
            put = lambda polys: [[(x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), z) for x, y, z in p] for p in polys]  # noqa: E731
            want = (face * math.cos(turn), face * math.sin(turn), 0)
            sheet(g, put(ridge), want, "ground")
            sheet(g, put(line), want, "ground")
        # 口金の段
        g.add(lathe([(0.0092, -0.190), (0.0124, -0.183), (0.0132, -0.172), (0.0132, -0.160)], 0, 0, 16), "kuro", 0.0006)
    with g.on("glow"):
        # 身に彫った細い樋。色は今のモードに合わせて変わる
        for face in (1, -1):
            turn = math.radians(KUNAI_ROLL)
            polys = []
            use = [r for r in rows if 0.10 <= r[5] <= 0.66]
            for s in (1, -1):
                for n, (a, b) in enumerate(zip(use, use[1:])):
                    def at(row, k, n=n):
                        y = (row[1] - row[3]) * k
                        return (face * (row[2] + (row[4] - row[2]) * k + 0.0003), s * y, row[0])
                    ta, tb = n / (len(use) - 1), (n + 1) / (len(use) - 1)
                    wa, wb = 0.075 * (1 - ta * 0.75), 0.075 * (1 - tb * 0.75)
                    ca, cb = 0.50 - 0.26 * ta ** 2, 0.50 - 0.26 * tb ** 2
                    polys.append([at(a, ca - wa), at(a, ca + wa), at(b, cb + wb), at(b, cb - wb)])
            polys = [[(x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), z) for x, y, z in p] for p in polys]
            sheet(g, polys, (face * math.cos(turn), face * math.sin(turn), 0), "glow")
    # 柄: 茎に紐を隙間なく巻き、両端を金具で留める
    g.add(lathe([(0.0112, -0.168), (0.0118, -0.150), (0.0112, -0.040), (0.0108, -0.024)], 0, 0, 14), "leather", 0.0, angle=60)
    g.add(helix(0.0124, -0.157, -0.036, 17, 0.0036, 6, 12), "cordred", 0.0, angle=80)
    for a in (0.0, math.pi):
        pts = [(0.0158 * math.cos(a + math.sin(i * 1.1) * 0.34), 0.0158 * math.sin(a + math.sin(i * 1.1) * 0.34), -0.153 + i * 0.0139) for i in range(9)]
        g.add(tube_path(pts, 0.0017, 5), "cordnavy", 0.0, angle=80)
    g.add(lathe([(0.0126, -0.168), (0.0154, -0.166), (0.0154, -0.158), (0.0138, -0.156)], 0, 0, 18), "golddim", 0.0006)
    g.add(lathe([(0.0138, -0.037), (0.0152, -0.035), (0.0152, -0.027), (0.0112, -0.021), (0.0, -0.021)], 0, 0, 18), "kuro", 0.0006)
    # 柄頭の輪
    g.add(torus(0.0188, 0.0044, 28, 8).turn(ry=90).turn(rz=KUNAI_ROLL).move(0, 0, 0.0005), "kuro", 0.0, angle=60, reach=0.03)
    g.add(torus(0.0188, 0.0016, 28, 6).turn(ry=90).turn(rz=KUNAI_ROLL).move(0.0044 * math.cos(math.radians(KUNAI_ROLL)), 0.0044 * math.sin(math.radians(KUNAI_ROLL)), 0.0005), "edge", 0.0, angle=60, reach=1)
    _kuro_odachi(g)
    g.meta = {"muzzle": (-0.03, -0.50), "bare": -0.5, "r": 0.01, "rail": (0, 0), "under": None, "sight": 0, "eject": (0, 0, 0)}


def _kuro_odachi(g: Gun) -> None:
    """黒帝の間だけクナイに替わる大太刀。刃は下、切先は -Z"""
    off = 4.0
    z0, z1 = -0.184, -1.590
    n = 46

    def shape(t: float) -> tuple[float, float, float, float]:
        h = 0.0560 - 0.0150 * t
        thick = 0.0072 - 0.0026 * t
        mid = 0.006 + 0.030 * t * t
        return h, thick, mid, 0.0105
    rows = []
    for i in range(n + 1):
        t = i / n
        h, k, mid, ha = shape(t)
        top, low = mid + h / 2, mid - h / 2
        # 切先: 刃が峰へ向けて反り上がる
        u = max(0.0, (t - 0.935) / 0.065)
        low = low + (top - 0.004 - low) * u ** 1.9
        rows.append((z0 + (z1 - z0) * t, top, low, max(0.0006, k * (1 - 0.8 * u * u)), ha, t, u))
    with g.on("dark", (off, 0, 0)):
        loops = []
        for z, top, low, k, ha, t, u in rows:
            h = top - low
            s = low + h * 0.60
            loops.append([(off, top, z), (off - k * 0.72, top - h * 0.10, z), (off - k, s, z), (off - k * 0.34, low + h * 0.14, z), (off, low, z), (off + k * 0.34, low + h * 0.14, z), (off + k, s, z), (off + k * 0.72, top - h * 0.10, z)])
        g.add(loft(loops), "ink0", 0.0, angle=14, reach=0.05)
        # 棒樋
        for sx in (1, -1):
            polys = []
            for a, b in zip(rows[2:40], rows[3:41]):
                def on(row, v):
                    z, top, low, k, *_ = row
                    h = top - low
                    return (off + sx * (k * (0.72 + 0.28 * (0.90 - v) / 0.30) + 0.0003), low + h * v, z)
                polys.append([on(a, 0.68), on(a, 0.82), on(b, 0.82), on(b, 0.68)])
            sheet(g, polys, (sx, 0, 0), "groove")
        # 鍔とはばき
        g.add(lathe([(0.0, -0.172), (0.036, -0.172), (0.0385, -0.1755), (0.0385, -0.1785), (0.036, -0.182), (0.0, -0.182)], 0, 0, 8, math.pi / 8).move(off), "iron", 0.0010, cut=[post(0.0062, -0.03, 0.03, sx * 0.024, 0, 10).turn(rx=90).move(off, 0, -0.177) for sx in (1, -1)])
        g.add(ring(0.0372, 0.0396, -0.1792, -0.1748, off, 0, 8).turn(rz=22.5, at=(off, 0, 0)), "golddim", 0.0005)
        g.add(sect(chamf(0.0160, 0.0600, 0.0060, off, 0.006), -0.184, -0.206, chamf(0.0148, 0.0580, 0.0060, off, 0.006)), "golddim", 0.0012)
    with g.on("darkEdge", (off, 0, 0)):
        # 刃文。濃い光の刃先と、揺れる匂い口
        for sx in (1, -1):
            hot, mist = [], []
            for a, b in zip(rows[1:], rows[2:]):
                def on(row, v):
                    z, top, low, k, ha, t, u = row
                    h = top - low
                    d = min(0.60, v)
                    x = k * 0.34 * (d / 0.14) if d < 0.14 else k * (0.34 + 0.66 * (d - 0.14) / 0.46)
                    return (off + sx * (x + 0.0004), low + h * v, z)

                def wave(t):
                    return 0.19 + 0.055 * math.sin(t * 61) + 0.035 * math.sin(t * 143 + 1.3) + 0.02 * math.sin(t * 277)
                hot.append([on(a, -0.03), on(a, 0.055), on(b, 0.055), on(b, -0.03)])
                mist.append([on(a, 0.055), on(a, wave(a[5])), on(b, wave(b[5])), on(b, 0.055)])
            sheet(g, hot, (sx, 0, 0), "violethot")
            sheet(g, mist, (sx, 0, 0), "violet")


core.MATS.update({
    "ink0": (0x1B1A22, 0.30, 0.55, METAL),
    "groove": (0x09080D, 0.60, 0.30, FLAT),
    "violet": (0x5A18B4, 0.5, 0.0, FLAT),
    "violethot": (0xC46BFF, 0.5, 0.0, FLAT),
})


# ── 和弓 ──

BOW_Z = -0.125
BOW_T = [(0.0, 0.0), (0.12, 0.006), (0.26, 0.026), (0.39, 0.060), (0.49, 0.083), (0.56, 0.089)]
BOW_B = [(0.0, 0.0), (-0.11, 0.007), (-0.21, 0.030), (-0.30, 0.062), (-0.365, 0.082), (-0.41, 0.089)]


def _limb_row(path: list[tuple[float, ...]], i: int, k: float, seg: int = 12) -> list[P3]:
    a = np.array(path[max(0, i - 1)])
    b = np.array(path[min(len(path) - 1, i + 1)])
    d = (b - a) / max(1e-9, np.linalg.norm(b - a))
    nrm = np.array((-d[1], d[0]))
    t = i / (len(path) - 1)
    hx, hz = 0.0118 * (1 - 0.42 * t) * k, 0.0094 * (1 - 0.40 * t) * k
    y, z = path[i]
    return [(px, y + nrm[0] * pz, BOW_Z + z + nrm[1] * pz) for px, pz in super_loop(hx, hz, 3.0, seg)]


def _bow_limb(g: Gun, node: str, pts: list[P2], bands: Sequence[tuple[float, float, str]]) -> None:
    n = 60
    path = cat(pts, n)
    with g.on(node, (0, 0, BOW_Z)):
        g.add(loft([_limb_row(path, i, 1.0) for i in range(0, n + 1, 2)]), "urushi", 0.0, angle=50, reach=0.05)
        # 籐を巻いた所。1周ごとに浅い溝を残す
        fine = cat(pts, n * 6)
        for at, length, mat in bands:
            i0, i1 = round((at - length / 2) * n * 6), round((at + length / 2) * n * 6)
            turns = max(2, round((i1 - i0) / 3))
            loops = []
            for k in range(turns * 2 + 1):
                i = round(i0 + (i1 - i0) * k / (turns * 2))
                loops.append(_limb_row(fine, max(1, min(n * 6 - 1, i)), 1.17 if k % 2 else 1.07, 12))
            g.add(loft(loops), mat, 0.0, angle=30, reach=1)
        # 弭。弦の輪が掛かる段
        s = 1 if pts[-1][0] > 0 else -1
        y, z = pts[-1]
        g.add(lathe([(0.0066, -0.016), (0.0076, -0.010), (0.0076, -0.004), (0.0046, 0.0), (0.0062, 0.005), (0.0052, 0.016), (0.0, 0.026)], 0, 0, 12).turn(rx=-90 * s + 8).move(0, y, BOW_Z + z), "gold", 0.0, angle=45)


def bow(g: Gun) -> None:
    red, pale = "shu", "rattan"
    top = [(0.155, 0.110, pale), (0.255, 0.030, red), (0.315, 0.030, red), (0.400, 0.026, pale), (0.470, 0.024, red), (0.545, 0.024, pale), (0.615, 0.022, red), (0.685, 0.022, pale), (0.755, 0.022, red), (0.825, 0.022, pale), (0.890, 0.022, red), (0.935, 0.018, pale)]
    low = [(0.200, 0.030, red), (0.275, 0.030, pale), (0.365, 0.030, red), (0.455, 0.030, pale), (0.545, 0.028, red), (0.635, 0.028, pale), (0.725, 0.028, red), (0.815, 0.028, pale), (0.900, 0.026, red)]
    _bow_limb(g, "vm:limbT", BOW_T, top)
    _bow_limb(g, "vm:limbB", BOW_B, low)
    # 握り: 革を巻き、上下を金具で締める
    rows = []
    for i in range(21):
        y = -0.052 + 0.094 * i / 20
        k = 1.0 + 0.05 * (i % 2)
        rows.append([(px, y, BOW_Z + 0.001 + pz) for px, pz in super_loop(0.0142 * k, 0.0128 * k, 2.6, 16)])
    g.add(loft(rows), "leather", 0.0, angle=30, reach=0.03)
    for y in (-0.055, 0.043):
        g.add(loft([[(px, y + d, BOW_Z + 0.001 + pz) for px, pz in super_loop(0.0156 * k, 0.0142 * k, 2.6, 16)] for d, k in ((-0.004, 0.92), (-0.0025, 1.0), (0.0025, 1.0), (0.004, 0.92))]), "gold", 0.0, angle=30)
    with g.on("string", (1, 0, 0)):
        # 長さ1。画面側が弭と矢筈の間へ伸ばす
        g.add(rod(0.00115, -0.5, 0.5, 0, 0, 6).turn(rx=90).move(1, 0, 0), "string", 0.0, angle=80, reach=30)
    with g.on("vm:arrowShaft", (2, 0, 0)):
        ax = 2.0
        g.add(rod(0.0036, 0.215, -0.215, ax, 0, 10), "bamboo", 0.0, angle=60, reach=0.06)
        for z in (-0.13, 0.03):
            g.add(lathe([(0.0036, z - 0.004), (0.0044, z - 0.001), (0.0044, z + 0.001), (0.0036, z + 0.004)], ax, 0, 10), "bamboo", 0.0, angle=60, reach=1)
        for z, mat in ((-0.192, "shu"), (-0.204, "gold"), (0.118, "shu"), (0.205, "shu")):
            g.add(rod(0.0042, z - 0.005, z + 0.005, ax, 0, 10), mat, 0.0005, reach=1)
        g.add(lathe([(0.0036, 0.212), (0.0045, 0.216), (0.0045, 0.226), (0.0, 0.226)], ax, 0, 10), "shu", 0.0005, cut=[box(0.0026, 0.02, 0.010, ax, 0, 0.2275)])
    with g.on("vm:arrowTip", (3, 0, 0)):
        # 平根の鏃
        prof = [(0.016, 0.0030, 0.0030), (0.004, 0.0032, 0.0030), (0.0, 0.0044, 0.0032), (-0.006, 0.0110, 0.0026), (-0.020, 0.0100, 0.0024), (-0.038, 0.0062, 0.0018), (-0.056, 0.0004, 0.0004)]
        g.add(loft([[(3 + w, 0, z), (3, t, z), (3 - w, 0, z), (3, -t, z)] for z, w, t in prof]).turn(rz=35, at=(3, 0, 0)), "ground", 0.0, angle=14, reach=0.03)
        g.add(lathe([(0.0040, 0.030), (0.0050, 0.026), (0.0050, 0.014), (0.0036, 0.010)], 3, 0, 10), "gold", 0.0005)
    with g.on("vm:arrowFletch", (4, 0, 0)):
        # 鷹の羽を3枚。斑を縞で描く
        for i in range(3):
            bars = []
            for k in range(9):
                z0, z1 = -0.050 + k * 0.0111, -0.050 + (k + 1) * 0.0111

                def height(z: float) -> float:
                    return 0.0165 * min(1.0, (z + 0.054) / 0.030) * (1 if z < 0.036 else max(0.25, 1 - (z - 0.036) / 0.022))
                h0, h1 = height(z0), height(z1)
                slab = loft([[(4 - 0.0005, 0.0030, z0), (4 + 0.0005, 0.0030, z0), (4 + 0.0002, 0.0034 + h0, z0 + 0.005), (4 - 0.0002, 0.0034 + h0, z0 + 0.005)], [(4 - 0.0005, 0.0030, z1), (4 + 0.0005, 0.0030, z1), (4 + 0.0002, 0.0034 + h1, z1 + 0.005), (4 - 0.0002, 0.0034 + h1, z1 + 0.005)]])
                bars.append((slab.turn(rz=120 * i + 30, at=(4, 0, 0)), 0xD6CCB4 if k % 3 else 0x3A281C))
            for slab, color in bars:
                g.add(slab, "cordpale", 0.0, color=color, reach=1)
    g.meta = {"muzzle": (0.01, -0.49), "bare": -0.49, "r": 0.005, "rail": (0, 0), "under": None, "sight": 0, "eject": (0, 0, 0)}


# ── 鉄扇 ──

FAN_RADIUS = 0.235
FAN_RIBS = 9
FAN_ANGLE = 120.0
LEAF_IN, LEAF_OUT = 0.086, 0.2292
FOLD = 0.0044


def _polar(deg: float, r: float) -> P2:
    a = math.radians(deg)
    return (math.sin(a) * r, math.cos(a) * r)


def _wind() -> list[tuple[list[list[P2]], str]]:
    """扇の面いっぱいに描く風の渦。要が原点"""
    gold: list[list[P2]] = []
    pale: list[list[P2]] = []
    thin: list[list[P2]] = []

    def swirl(deg: float, r: float, size: float, tail: float, way: int, wide: float) -> None:
        cx, cy = _polar(deg, r)
        a0 = math.radians(90 - deg) + (0.3 if way > 0 else math.pi - 0.3)
        core_pts = spiral(cx, cy, size * 0.08, size, a0, 1.9 * way, 54)
        # 渦の外から、扇の弧に沿って尾を引く
        ex, ey = core_pts[-1]
        r_end, d_end = math.hypot(ex, ey), math.degrees(math.atan2(ex, ey))
        dx, dy = ex - core_pts[-2][0], ey - core_pts[-2][1]
        flow = 1 if dx * math.cos(math.radians(d_end)) - dy * math.sin(math.radians(d_end)) > 0 else -1
        tail_pts = [_polar(d_end + flow * tail * (i / 26), r_end - (r_end - r) * 0.55 * (i / 26) ** 1.5 + 0.004 * math.sin(i / 26 * 5)) for i in range(1, 27)]
        pts = core_pts + tail_pts
        gold.extend(strip(pts, lambda t: wide * (0.35 + 1.0 * math.sin(math.pi * min(1, t * 1.05)) ** 0.8) * (1 if t < 0.97 else 0.4)))
        inner = spiral(cx, cy, size * 0.20, size * 0.80, a0 + 0.9, 1.25 * way, 40)
        pale.extend(strip(inner, lambda t: wide * 0.30 * math.sin(math.pi * (0.08 + 0.9 * t))))
        for k in range(2):
            d0 = d_end + flow * (4 + 5 * k)
            lane = [_polar(d0 + flow * tail * 0.72 * (i / 20), r_end + 0.008 + 0.0075 * k - (r_end - r) * 0.5 * (i / 20) ** 1.5) for i in range(21)]
            thin.extend(strip(lane, lambda t: wide * 0.26 * math.sin(math.pi * (0.05 + 0.9 * t))))
    swirl(-36, 0.166, 0.030, 34, 1, 0.0046)
    swirl(6, 0.190, 0.026, 30, -1, 0.0042)
    swirl(33, 0.150, 0.033, 42, -1, 0.0048)
    swirl(-12, 0.128, 0.019, 30, 1, 0.0034)
    swirl(52, 0.200, 0.016, 26, -1, 0.0030)
    swirl(-55, 0.208, 0.014, 22, 1, 0.0028)
    return [(gold, "gold"), (pale, "wind"), (thin, "silverin")]


def fan(g: Gun) -> None:
    step = FAN_ANGLE / (FAN_RIBS - 1)
    half = step / 2
    art = _wind()
    for i in range(FAN_RIBS - 1):
        ox = 2.0 + i
        mid = (i + 0.5 - (FAN_RIBS - 1) / 2) * step
        with g.on(f"leaf{i}", (ox, 0, 0)):
            for side in (-1, 1):
                # 山折り: 骨の所で奥、真ん中で手前
                lo, hi = (-half, 0.0) if side < 0 else (0.0, half)

                def z_at(x: float, y: float) -> float:
                    a = math.degrees(math.atan2(x, y))
                    return FOLD * (1 - min(1.0, abs(a) / half))
                rings = 9
                for front in (1, -1):
                    polys = []
                    for k in range(rings):
                        r0 = LEAF_IN + (LEAF_OUT - LEAF_IN) * k / rings
                        r1 = LEAF_IN + (LEAF_OUT - LEAF_IN) * (k + 1) / rings
                        quad = [_polar(lo, r0), _polar(hi, r0), _polar(hi, r1), _polar(lo, r1)]
                        polys.append([(ox + x, y, z_at(x, y) + (0 if front > 0 else -0.0007)) for x, y in quad])
                    sheet(g, polys, (0, 0, front), "paper" if front > 0 else "paperback")
                # 天と地の縁取り
                for front, r0, r1, mat in ((1, LEAF_OUT - 0.0060, LEAF_OUT + 0.0006, "gold"), (1, LEAF_IN - 0.0006, LEAF_IN + 0.0030, "gold"), (1, LEAF_OUT - 0.0092, LEAF_OUT - 0.0078, "golddim"), (-1, LEAF_OUT - 0.0060, LEAF_OUT + 0.0006, "golddim")):
                    quad = [_polar(lo, r0), _polar(hi, r0), _polar(hi, r1), _polar(lo, r1)]
                    sheet(g, [[(ox + x, y, z_at(x, y) + (0.0003 if front > 0 else -0.0010)) for x, y in quad]], (0, 0, front), mat)
                # 絵。折り目ごとに切り分ける
                turn = math.radians(mid)
                area = [_polar(lo, LEAF_IN + 0.003), _polar(lo, LEAF_OUT - 0.010), _polar(hi, LEAF_OUT - 0.010), _polar(hi, LEAF_IN + 0.003)]
                if sum(area[k][0] * area[(k + 1) % 4][1] - area[(k + 1) % 4][0] * area[k][1] for k in range(4)) < 0:
                    area = area[::-1]
                for n, (polys, mat) in enumerate(art):
                    cut = []
                    for poly in polys:
                        local = [(x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn)) for x, y in poly]
                        part = clip(local if sum(local[k][0] * local[(k + 1) % len(local)][1] - local[(k + 1) % len(local)][0] * local[k][1] for k in range(len(local))) > 0 else local[::-1], area)
                        if len(part) >= 3:
                            cut.append([(ox + x, y, z_at(x, y) + 0.0003 + 0.0001 * n) for x, y in part])
                    sheet(g, cut, (0, 0, 1), mat)
    # 中骨と親骨。中心(半分の長さ)が原点
    h = FAN_RADIUS / 2
    with g.on("rib", (12, 0, 0)):
        x = 12.0
        blade = [(-h - 0.012, 0.0030), (-h - 0.004, 0.0052), (-h + 0.030, 0.0056), (-h + 0.085, 0.0040), (h - 0.008, 0.0024), (h - 0.006, 0.0)]
        outline = [(y, w) for y, w in blade] + [(y, -w) for y, w in reversed(blade[:-1])]
        hole = [(-h + 0.024, 0.0), (-h + 0.032, 0.0026), (-h + 0.050, 0.0022), (-h + 0.060, 0.0), (-h + 0.050, -0.0022), (-h + 0.032, -0.0026)]
        g.add(plate(outline, 0.0020).turn(ry=90).turn(rz=90).move(x, 0, 0), "iron", 0.0005, cut=[plate(hole, 0.01).turn(ry=90).turn(rz=90).move(x, 0, 0)], reach=0.05)
    with g.on("guard", (14, 0, 0)):
        x = 14.0
        wide = [(-h - 0.013, 0.0038), (-h - 0.004, 0.0074), (-h + 0.050, 0.0078), (h - 0.030, 0.0060), (h + 0.002, 0.0056), (h + 0.006, 0.0028)]
        outline = [(y, w) for y, w in wide] + [(y, -w) for y, w in reversed(wide)]
        g.add(plate(outline, 0.0046).turn(ry=90).turn(rz=90).move(x, 0, 0), "urushi", 0.0011, seg=2, reach=0.04)
        for s in (1, -1):
            inlay = [(x + s * 0.0044, -h + 0.050), (x + s * 0.0038, h - 0.030), (x + s * 0.0034, h - 0.006)]
            sheet(g, [[(a, b, 0.00262) for a, b in q] for q in strip(inlay, 0.0009)], (0, 0, 1), "gold")
        for k in range(5):
            y = -h + 0.066 + k * 0.026
            sheet(g, [[(x + a, y + b, 0.00264) for a, b in q] for q in strip(spiral(0, 0, 0.0003, 0.0030 - k * 0.0002, k, 1.6 if k % 2 else -1.6, 22), 0.0008)], (0, 0, 1), "gold")
        g.add(box(0.0126, 0.014, 0.0056, x, h - 0.002, 0), "gold", 0.0009)
    with g.on("tip", (16, 0, 0)):
        g.add(lathe([(0.0, -0.0042), (0.0034, -0.0036), (0.0046, 0.0), (0.0034, 0.0036), (0.0, 0.0042)], 16, 0, 12), "gold", 0.0, angle=70)
    # 要と柄
    py, pz = -0.020, 0.022
    g.add(rivet(g, 0.0088, 0.0052).move(0, py, pz + 0.0076), "gold", 0.0005)
    g.add(rod(0.0060, pz - 0.011, pz + 0.008, 0, py, 14), "golddim", 0.0006)
    g.add(rivet(g, 0.0088, 0.0046).turn(ry=180).move(0, py, pz - 0.0105), "gold", 0.0005)
    sheet(g, [[(a, py + b, pz + 0.0129) for a, b in q] for q in strip(spiral(0, 0, 0.0004, 0.0042, 0, 1.5, 20), 0.0010)], (0, 0, 1), "iron")
    # 扇を挟む口と、握る柄
    for z in (pz - 0.0082, pz + 0.0080):
        g.add(plate([(-0.0125, 0.010), (0.0125, 0.010), (0.0140, -0.012), (0.0096, -0.030), (-0.0096, -0.030), (-0.0140, -0.012)], 0.0030).turn(ry=90).move(0, py, z), "urushi", 0.0010)
    g.add(limb([(-0.034, 0.008, 0.036, 0.0230, 3.0), (-0.044, 0.012, 0.038, 0.0210, 2.4), (-0.085, 0.016, 0.042, 0.0212, 2.2), (-0.118, 0.014, 0.042, 0.0224, 2.2)], 18), "leather", 0.0, angle=60)
    rows = 11
    for k in range(rows):
        y = -0.050 - k * 0.0062
        zc = 0.0262 + 0.0032 * min(1, k / 5)
        for s in (1, -1):
            pts = [(0.0116 * math.cos(a), y + s * 0.0034 * math.cos(a * 2), zc + 0.0144 * math.sin(a)) for a in [TAU * j / 14 for j in range(15)]]
            if s == (1 if k % 2 else -1):
                g.add(tube_path(pts, 0.0021, 5), "cordnavy", 0.0, angle=80, reach=1)
    g.add(limb([(-0.0375, 0.0095, 0.0375, 0.0245, 2.6), (-0.0395, 0.0085, 0.0385, 0.0262, 2.6), (-0.0440, 0.0090, 0.0390, 0.0262, 2.6), (-0.0460, 0.0105, 0.0380, 0.0245, 2.6)], 18), "gold", 0.0, angle=35)
    g.add(limb([(-0.1165, 0.0130, 0.0430, 0.0246, 2.4), (-0.1185, 0.0120, 0.0440, 0.0264, 2.4), (-0.1290, 0.0130, 0.0430, 0.0250, 2.4), (-0.1330, 0.0180, 0.0380, 0.0160, 2.2)], 18), "gold", 0.0, angle=35)
    # 房
    g.add(torus(0.0042, 0.0013, 14, 6).turn(ry=90).move(0, -0.1355, 0.028), "gold", 0.0, angle=60)
    g.add(tube_path([(0, -0.138, 0.028), (0.002, -0.146, 0.029), (0.001, -0.152, 0.030)], 0.0016, 6), "cordred", 0.0, angle=80, reach=1)
    g.add(lathe([(0.0, 0.0065), (0.0045, 0.0050), (0.0056, 0.0), (0.0045, -0.0050), (0.0, -0.0065)], 0, 0, 12).turn(rx=90).move(0.001, -0.156, 0.030), "gold", 0.0, angle=70)
    for k in range(12):
        a = TAU * k / 12
        g.add(tube_path([(0.001 + 0.0030 * math.cos(a), -0.160, 0.030 + 0.0030 * math.sin(a)), (0.001 + 0.0052 * math.cos(a), -0.172, 0.031 + 0.0052 * math.sin(a)), (0.0015 + 0.0062 * math.cos(a + 0.2), -0.196 - 0.003 * (k % 3), 0.033 + 0.0062 * math.sin(a + 0.2))], 0.0014, 4), "cordred", 0.0, angle=80, reach=1)
    g.paint = _paint_paper
    g.meta = {"muzzle": (0.0, -0.28), "bare": -0.28, "r": 0.01, "rail": (0, 0), "under": None, "sight": 0, "eject": (0, 0, 0)}


def _paint_paper(nodes: dict) -> None:
    """地紙は、内が濃紺、外が青磁へ移る"""
    for name, data in nodes.items():
        if not name.startswith("leaf"):
            continue
        ox = 2.0 + int(name[4:])
        rough = data["surf"][:, :, 0]
        paint = np.abs(rough - core.MATS["paper"][1]) < 1e-4
        x = data["pos"][:, :, 0] - ox
        r = np.hypot(x, data["pos"][:, :, 1])
        t = np.clip((r - LEAF_IN) / (LEAF_OUT - LEAF_IN), 0, 1)[:, :, None] ** 1.25
        inner, outer = np.sqrt(srgb(0x0B1526)), np.sqrt(srgb(0x2F7C8C))
        mixed = inner + (outer - inner) * t
        data["base"][:, :, :3] = np.where(paint[:, :, None], mixed, data["base"][:, :, :3])


# ── 火縄銃 ──

MY = 0.012  # 銃身の中心の高さ
BARREL_R = 0.0158


def _octagon(r: float, cy: float = MY) -> list[P2]:
    return [(r * math.cos(TAU * (i + 0.5) / 8), cy + r * math.sin(TAU * (i + 0.5) / 8)) for i in range(8)]


def musket(g: Gun) -> None:
    # 八角の銃身と、柑子形の銃口
    g.add(sect(_octagon(BARREL_R * 1.10), 0.040, -0.06, _octagon(BARREL_R)), "blued", 0.0009, reach=0.03)
    g.add(sect(_octagon(BARREL_R), -0.06, -0.500, _octagon(BARREL_R * 0.90)), "blued", 0.0009, reach=0.04)
    g.add(loft([[(x, y, z) for x, y in _octagon(r)] for z, r in ((-0.492, 0.0142), (-0.500, 0.0158), (-0.508, 0.0182), (-0.520, 0.0188), (-0.527, 0.0176), (-0.529, 0.0150))]), "blued", 0.0, angle=24, reach=0.03)
    g.add(ring(0.0086, 0.0128, -0.5310, -0.5286, 0, MY, 18), "bright", 0.0005)
    g.add(rod(0.0087, -0.5295, -0.5293, 0, MY, 18), "hole", 0.0, reach=1)
    for z in (-0.487, -0.072, 0.030):
        g.add(sect(_octagon(BARREL_R * (0.985 if z < -0.3 else 1.07 if z < 0 else 1.13)), z - 0.0016, z + 0.0016), "gold", 0.0004, reach=1)
    _flames(g)
    # 目当て。照準線は y=0.050
    g.add(plate([(-0.486, 0.024), (-0.466, 0.024), (-0.470, 0.034), (-0.476, 0.0462), (-0.482, 0.0462), (-0.486, 0.034)], 0.0036), "gold", 0.0008)
    g.add(plate([(-0.066, 0.025), (-0.036, 0.025), (-0.040, 0.0500), (-0.058, 0.0500)], 0.0200), "blued", 0.0012, cut=[box(0.0070, 0.020, 0.1, 0, 0.0530, -0.05), plate([(-0.061, 0.030), (-0.041, 0.030), (-0.0445, 0.041), (-0.0545, 0.041)], 0.1)])
    g.add(box(0.0130, 0.0016, 0.0220, 0, 0.0288, -0.051), "gold", 0.0005)
    # 銃床。銃身を抱く前床から、くびれて台尻へ
    def rows(points: Sequence[Sequence[float]], seg: int = 20) -> Solid:
        return beam(points, seg, 3.0)
    fore = [(-0.478, -0.0170, 0.0100, 0.0300, 3.4), (-0.470, -0.0195, 0.0118, 0.0330, 3.4), (-0.300, -0.0230, 0.0126, 0.0356, 3.2), (-0.120, -0.0290, 0.0134, 0.0388, 3.2), (0.000, -0.0330, 0.0140, 0.0410, 3.2), (0.052, -0.0330, 0.0170, 0.0400, 3.0),
            (0.078, -0.0330, 0.0182, 0.0352, 2.8), (0.105, -0.0375, 0.0140, 0.0316, 2.6), (0.130, -0.0470, 0.0070, 0.0314, 2.5), (0.155, -0.0600, -0.0020, 0.0326, 2.6), (0.175, -0.0690, -0.0100, 0.0336, 2.8), (0.184, -0.0720, -0.0140, 0.0336, 3.0)]
    path = cat(fore[1:], 44)
    g.add(loft([[(px, (r[1] + r[2]) / 2 + py, r[0]) for px, py in super_loop(r[3] / 2, abs(r[2] - r[1]) / 2, r[4], 22)] for r in [fore[0], *path]]), "stock", 0.0, angle=50, reach=0.022)
    # 台尻の金具
    g.add(beam([(0.1820, -0.0728, -0.0128, 0.0344, 3.0), (0.1845, -0.0736, -0.0124, 0.0354, 3.0), (0.1885, -0.0736, -0.0132, 0.0350, 3.0), (0.1905, -0.0716, -0.0156, 0.0322, 3.0)], 22), "urushi", 0.0, angle=35)
    g.add(beam([(0.1806, -0.0724, -0.0126, 0.0350, 3.0), (0.1812, -0.0732, -0.0118, 0.0362, 3.0), (0.1830, -0.0738, -0.0116, 0.0362, 3.0), (0.1836, -0.0730, -0.0124, 0.0350, 3.0)], 22), "gold", 0.0, angle=35)
    # 前床の口金、帯金、目釘
    g.add(beam([(-0.4800, -0.0182, 0.0112, 0.0332, 3.4), (-0.4770, -0.0196, 0.0122, 0.0346, 3.4), (-0.4660, -0.0200, 0.0124, 0.0350, 3.4), (-0.4640, -0.0190, 0.0118, 0.0336, 3.4)], 20), "gold", 0.0, angle=35)
    for z, low, half in ((-0.385, -0.0224, 0.0352), (-0.262, -0.0252, 0.0372), (-0.140, -0.0290, 0.0392)):
        hug = [(x, y) for x, y in super_loop(half / 2, 0.0180, 3.2, 20)]
        loops = []
        for dz, k in ((-0.0060, 0.97), (-0.0050, 1.03), (-0.0012, 1.03), (0.0, 1.08), (0.0012, 1.03), (0.0050, 1.03), (0.0060, 0.97)):
            loops.append([(px * k, max(low - 0.0012, -0.0015 + py * k * ((-0.0015 - low + 0.0012) / 0.0180) if py < 0 else 0.0125 + py * 0.95 * k), z + dz) for px, py in hug])
        g.add(loft(loops), "gold", 0.0, angle=30, reach=1)
        g.add(pin(0.0022, -half / 2 - 0.0026, half / 2 + 0.0026, -0.006, z, 10), "golddim", 0.0005, reach=1)
    # かるか。込め直しの時は手が持つ
    with g.on("vm:ramrod", (0, 0, 0)):
        g.add(rod(0.0034, -0.512, -0.150, 0, -0.0275, 10, r2=0.0034), "wood", 0.0, angle=60, reach=0.06)
        g.add(lathe([(0.0, -0.5185), (0.0048, -0.5170), (0.0054, -0.5120), (0.0054, -0.5040), (0.0036, -0.5020)], 0, -0.0275, 12), "gold", 0.0, angle=40)
    for z in (-0.455, -0.300):
        g.add(ring(0.0036, 0.0062, z - 0.004, z + 0.004, 0, -0.0275, 14), "gold", 0.0005)
    _lock(g)
    # 用心金と引き金
    guard = [(-0.006, -0.0330), (-0.010, -0.0440), (0.000, -0.0550), (0.018, -0.0590), (0.040, -0.0560), (0.053, -0.0450), (0.058, -0.0325)]
    pts = [(0.0, y, z) for z, y in cat([(a, b) for a, b in guard], 18)]
    g.add(tube_path(pts, 0.0026, 8).warp(lambda x, y, z: (x * 1.9, y, z)), "gold", 0.0, angle=60, reach=0.03)
    g.add(tube_path([(0, -0.030, 0.030), (0, -0.040, 0.0285), (0, -0.0470, 0.0245), (0, -0.0505, 0.0205)], 0.0024, 8), "golddim", 0.0, angle=60, reach=1)
    g.add(lathe([(0.0, -0.0036), (0.0036, 0.0), (0.0, 0.0036)], 0, 0, 10).move(0, -0.0510, 0.0200), "golddim", 0.0, angle=80, reach=1)
    # 火縄。前床に巻いて、余りを垂らす
    for k in range(5):
        z = -0.118 + k * 0.0072
        loop = [(0.0226 * (abs(math.cos(a)) ** 0.75) * math.copysign(1, math.cos(a)), -0.0075 + 0.0252 * (abs(math.sin(a)) ** 0.75) * math.copysign(1, math.sin(a)) + (0.011 if math.sin(a) > 0.2 else 0), z + 0.0036 * a / math.pi) for a in [TAU * j / 20 for j in range(21)]]
        g.add(tube_path(loop, 0.0035, 6), "cordpale", 0.0, angle=80, reach=1, color=0xA08C66 if k % 2 else 0xB49E74)
    g.add(tube_path(cat([(0.023, 0.004, -0.088), (0.031, -0.010, -0.078), (0.033, -0.034, -0.066), (0.029, -0.062, -0.060), (0.026, -0.090, -0.064)], 14), 0.0034, 6), "cordpale", 0.0, angle=80, reach=1)
    for k in range(5):
        a = TAU * k / 5
        g.add(tube_path([(0.026, -0.089, -0.064), (0.026 + 0.004 * math.cos(a), -0.104, -0.065 + 0.004 * math.sin(a))], 0.0011, 4), "cordpale", 0.0, angle=80, reach=1)
    # 台尻の家紋
    for s in (1, -1):
        cz, cy = 0.156, -0.032
        disc = [(cz + 0.0088 * math.cos(TAU * k / 28), cy + 0.0088 * math.sin(TAU * k / 28)) for k in range(28)]
        x = s * 0.01665
        sheet(g, [[(x, y, z) for z, y in q] for q in strip(disc, 0.0012, True)], (s, 0, 0), "gold")
        for k in range(3):
            a0 = TAU * k / 3 + 0.4
            comma = [(cz + 0.0040 * math.cos(a0 + i * 0.16) * (1 + i * 0.045), cy + 0.0040 * math.sin(a0 + i * 0.16) * (1 + i * 0.045)) for i in range(12)]
            sheet(g, [[(x, y, z) for z, y in q] for q in strip(comma, lambda t: 0.0045 * (1 - t) ** 0.8 + 0.0003)], (s, 0, 0), "gold")
    g.meta = {"muzzle": (MY, -0.53), "bare": -0.53, "r": 0.0152, "rail": (0.03, 0), "under": None, "sight": 0.05, "eject": (0.03, 0.02, 0.0)}


def _flames(g: Gun) -> None:
    """銃身の上の三面に象嵌した炎。銃口へ向かって流れる"""
    def on(u: float, v: float) -> P3:
        # u は銃身を巻く長さ(0が真上)、v は z
        r = BARREL_R * (1.0 - 0.10 * (-0.06 - v) / 0.44) * math.cos(TAU / 16)
        side = 2 * r * math.tan(TAU / 16)
        a = 0 if abs(u) <= side / 2 else (1 if u > 0 else -1)
        w = u - a * side
        ang = math.pi / 2 - a * TAU / 8
        x = r * math.cos(ang) + w * math.sin(ang)
        y = r * math.sin(ang) - w * math.cos(ang)
        k = (r + 0.00028) / r
        return (x * k, MY + y * k, v)
    polys = []
    for i in range(7):
        z = -0.100 - i * 0.050
        for s in (1, -1):
            base = [(s * 0.0006, z), (s * 0.0052, z - 0.010), (s * 0.0100, z - 0.020), (s * 0.0094, z - 0.032), (s * 0.0050, z - 0.030), (s * 0.0046, z - 0.022), (s * 0.0072, z - 0.021)]
            curl = cat(base, 26)
            polys += strip(curl, lambda t: 0.0020 * math.sin(math.pi * (0.12 + 0.84 * t)) + 0.0003)
            lick = cat([(s * 0.0100, z - 0.018), (s * 0.0128, z - 0.028), (s * 0.0118, z - 0.044)], 10)
            polys += strip(lick, lambda t: 0.0016 * (1 - t) + 0.0002)
        stem = cat([(0.0, z + 0.004), (0.0016 * (-1) ** i, z - 0.018), (0.0, z - 0.040)], 10)
        polys += strip(stem, lambda t: 0.0013 * math.sin(math.pi * (0.1 + 0.85 * t)))
    sheet(g, [[on(u, v) for u, v in q] for q in polys], lambda c: (c[0], c[1] - MY, 0), "gold")


SERP = (0.0262, -0.0020, 0.0420)


def _lock(g: Gun) -> None:
    """右側面の真鍮のからくり"""
    x = 0.0200
    shape = [(-0.082, 0.0010), (-0.070, 0.0085), (-0.030, 0.0100), (0.030, 0.0100), (0.066, 0.0085), (0.084, -0.0020), (0.090, -0.0110), (0.078, -0.0150), (0.050, -0.0180), (-0.020, -0.0190), (-0.060, -0.0160), (-0.076, -0.0090)]
    g.add(plate([(z, y) for z, y in shape], 0.0042, x + 0.0006), "gold", 0.0010, seg=2, reach=0.02)
    inner = [(z * 0.93 + 0.0003, (y + 0.0045) * 0.80 - 0.0045) for z, y in shape]
    sheet(g, [[(x + 0.00285, y, z) for z, y in q] for q in strip(inner, 0.0007, True)], (1, 0, 0), "golddim")
    for z, y in ((-0.068, -0.0030), (0.074, -0.0060)):
        g.add(rivet(g, 0.0032, 0.0030).turn(ry=90).move(x + 0.0030, y, z), "golddim", 0.0004)
    # 弾金。外に出た平たいばね
    spring = cat([(-0.058, -0.0125), (-0.020, -0.0150), (0.022, -0.0140), (0.044, -0.0100), (0.046, -0.0050), (0.040, -0.0030)], 18)
    for a, b in zip(spring, spring[1:]):
        pass
    g.add(tube_path([(x + 0.0052, y, z) for z, y in spring], 0.0017, 6).warp(lambda px, py, pz: (x + 0.0052 + (px - x - 0.0052) * 1.7, py, pz)), "brass", 0.0, angle=60, reach=1)
    # 軸座
    g.add(pin(0.0066, x + 0.002, x + 0.0068, SERP[1], SERP[2], 16), "golddim", 0.0006)
    # 火皿と雨覆い
    g.add(lathe([(0.0068, 0.0), (0.0086, 0.0052), (0.0092, 0.0066), (0.0074, 0.0066), (0.0056, 0.0030), (0.0, 0.0022)], 0, 0, 16).turn(rx=-90).move(0.0262, 0.0075, -0.012), "gold", 0.0, angle=35, reach=1)
    g.add(rod(0.0060, 0.0105, 0.0118, 0, 0, 14).turn(rx=-90).move(0.0262, 0, -0.012), "dark", 0.0, reach=1)
    g.add(box(0.0090, 0.0100, 0.0160, 0.0190, 0.0080, -0.012), "gold", 0.0010)
    g.add(plate([(-0.022, 0.012), (-0.002, 0.012), (-0.003, 0.0235), (-0.012, 0.0270), (-0.021, 0.0235)], 0.0016, 0.0178), "gold", 0.0006)
    with g.on("vm:panLid", (0.0262, 0.0152, -0.0250)):
        # 火蓋。軸は火皿の前
        g.add(lathe([(0.0, 0.0030), (0.0060, 0.0026), (0.0094, 0.0008), (0.0094, -0.0006), (0.0, -0.0006)], 0, 0, 16).turn(rx=-90).move(0.0262, 0.0152, -0.012), "golddim", 0.0, angle=35, reach=1)
        g.add(box(0.0060, 0.0018, 0.0110, 0.0262, 0.0152, -0.0235), "golddim", 0.0005, reach=1)
        g.add(post(0.0024, 0.0100, 0.0172, 0.0262, -0.0265, 10), "golddim", 0.0005, reach=1)
    with g.on("vm:serpentine", SERP):
        # 火挟。起きた形で作る。軸から上へ、S字の腕
        cx, cy, cz = SERP
        arm = cat([(cy, cz), (cy + 0.012, cz + 0.007), (cy + 0.026, cz + 0.006), (cy + 0.038, cz - 0.002), (cy + 0.050, cz - 0.003)], 20)
        g.add(tube_path([(cx + 0.0050, y, z) for y, z in arm], 0.0031, 8).warp(lambda px, py, pz: (cx + 0.0050 + (px - cx - 0.0050) * 0.72, py, pz)), "gold", 0.0, angle=60, reach=0.02)
        g.add(pin(0.0056, cx - 0.001, cx + 0.0084, cy, cz, 14), "gold", 0.0008)
        g.add(rivet(g, 0.0034, 0.0022).turn(ry=90).move(cx + 0.0090, cy, cz), "golddim", 0.0004)
        hy, hz = cy + 0.053, cz - 0.003
        for s in (1, -1):
            g.add(plate([(hz - 0.010, hy - 0.006), (hz + 0.007, hy - 0.006), (hz + 0.008, hy + 0.003), (hz + 0.001, hy + 0.0075), (hz - 0.009, hy + 0.0070), (hz - 0.012, hy + 0.001)], 0.0020, cx + 0.0050 + s * 0.0046), "gold", 0.0006)
        g.add(pin(0.0019, cx - 0.0010, cx + 0.0110, hy + 0.0030, hz + 0.0035, 8), "golddim", 0.0004, reach=1)
        # 挟んだ火縄。先は赤く熾っている
        rope = cat([(cx + 0.005, hy + 0.001, hz - 0.0230), (cx + 0.005, hy, hz - 0.008), (cx + 0.005, hy + 0.001, hz + 0.010), (cx + 0.008, hy - 0.004, hz + 0.026), (cx + 0.013, hy - 0.020, hz + 0.036), (cx + 0.015, hy - 0.038, hz + 0.036)], 20)
        g.add(tube_path(rope, 0.0037, 7), "cordpale", 0.0, angle=80, reach=1, color=0xB09A70)
        g.add(lathe([(0.0038, 0.004), (0.0040, 0.0), (0.0032, -0.0036), (0.0, -0.0050)], 0, 0, 10).move(cx + 0.005, hy + 0.001, hz - 0.0230), "ember", 0.0, angle=80, reach=1)
        g.add(rod(0.0040, hz - 0.0200, hz - 0.0160, cx + 0.005, hy + 0.0008, 10), "dark", 0.0, angle=80, reach=1)


# ── 雷の杖 ──

ORB_Z = -0.546


def staff(g: Gun) -> None:
    g.add(lathe([(0.0146, 0.165), (0.0150, 0.060), (0.0144, -0.150), (0.0134, -0.420), (0.0140, -0.452)], 0, 0, 12), "urushi", 0.0, angle=24, reach=0.024)
    # 石突
    g.add(lathe([(0.0150, 0.158), (0.0172, 0.161), (0.0172, 0.168), (0.0154, 0.171), (0.0160, 0.180), (0.0142, 0.188), (0.0090, 0.1925), (0.0, 0.194)], 0, 0, 16), "iron", 0.0, angle=30, reach=0.03)
    # 柄の革巻き
    g.add(helix(0.0150, 0.150, 0.046, 15, 0.0037, 6, 14), "leather", 0.0, angle=80)
    for z in (0.153, 0.042):
        g.add(lathe([(0.0146, z - 0.0044), (0.0190, z - 0.0030), (0.0190, z + 0.0030), (0.0146, z + 0.0044)], 0, 0, 18), "gold", 0.0005)
    # 杖を昇る稲妻の象嵌と、雷文の帯
    for s, (z0, z1) in enumerate(((0.018, -0.145), (-0.262, -0.392))):
        for k in range(3):
            bolt = []
            n = 11
            for i in range(n + 1):
                a = TAU * (k / 3 + 0.42 * i / n) + (0.20 if i % 2 else -0.20) + s * 0.6
                bolt.append((a, z0 + (z1 - z0) * i / n))
            polys = []
            for (a0, za), (a1, zb) in zip(bolt, bolt[1:]):
                w = 0.0023
                for h in range(3):
                    u0, u1 = h / 3, (h + 1) / 3
                    q = []
                    for u, e in ((u0, -w), (u1, -w), (u1, w), (u0, w)):
                        a = a0 + (a1 - a0) * u
                        z = za + (zb - za) * u
                        q.append((0.01522 * math.cos(a) * (1 if z > -0.2 else 0.955), 0.01522 * math.sin(a) * (1 if z > -0.2 else 0.955), z + e))
                    polys.append(q)
            sheet(g, polys, lambda c: (c[0], c[1], 0), "gold" if k else "bolt")
    for z0, z1, r in ((0.022, 0.036, 0.0151), (-0.166, -0.152, 0.0147), (-0.252, -0.238, 0.0143), (-0.412, -0.398, 0.0138)):
        fret_ring(g, r, z0, z1, 8)
        for z in (z0 - 0.0022, z1 + 0.0022):
            g.add(lathe([(r - 0.0008, z - 0.0016), (r + 0.0016, z - 0.0008), (r + 0.0016, z + 0.0008), (r - 0.0008, z + 0.0016)], 0, 0, 18), "gold", 0.0, angle=40, reach=1)
    # 首: 重ねた蓮弁
    g.add(lathe([(0.0136, -0.416), (0.0178, -0.420), (0.0178, -0.428), (0.0150, -0.433), (0.0158, -0.447), (0.0212, -0.458), (0.0224, -0.468), (0.0206, -0.476), (0.0236, -0.486), (0.0220, -0.497), (0.0, -0.499)], 0, 0, 20), "gold", 0.0, angle=28, reach=0.03)
    for row, (r0, r1, za, zb, n, a0) in enumerate(((0.0190, 0.0300, -0.462, -0.500, 8, 0.0), (0.0200, 0.0262, -0.478, -0.512, 8, math.pi / 8))):
        for k in range(n):
            a = TAU * k / n + a0
            loops = []
            for i in range(7):
                t = i / 6
                w = 0.0074 * math.sin(math.pi * (0.22 + 0.76 * t)) ** 0.8 + 0.0003
                r = r0 + (r1 - r0) * t ** 1.6
                z = za + (zb - za) * t
                h = 0.0011 * (1 - t * 0.6)
                loops.append([(r + h, -w, z), (r + h * 2.6, 0, z), (r + h, w, z), (r - h * 0.4, 0, z)])
            g.add(loft(loops).turn(rz=math.degrees(a)), "golddim" if row else "gold", 0.0, angle=20, reach=1)
    # 五鈷の爪。宝珠を囲んで先で合わさる
    for k in range(5):
        a = 360 * k / 5 + 18
        curve = cat([(0.0190, -0.488), (0.0330, -0.506), (0.0420, -0.530), (0.0410, -0.560), (0.0290, -0.590), (0.0120, -0.612), (0.0058, -0.626)], 26)
        loops = []
        for i, (r, z) in enumerate(curve):
            t = i / 26
            p, q = curve[max(0, i - 1)], curve[min(26, i + 1)]
            d = np.array((q[0] - p[0], q[1] - p[1]))
            d /= np.linalg.norm(d)
            nx, nz = -d[1], d[0]
            w = 0.0044 * (1 - t) ** 0.55 + 0.0006
            h = 0.0054 * (1 - t) ** 0.5 + 0.0007
            loops.append([(r + nx * h, 0, z + nz * h), (r, w, z), (r - nx * h * 0.7, 0, z - nz * h * 0.7), (r, -w, z)])
        g.add(loft(loops).turn(rz=a), "gold", 0.0, angle=20, reach=0.03)
        # 爪の背の棘
        g.add(loft([[(0.0400, 0.0022, -0.526), (0.0400, -0.0022, -0.526), (0.0400, 0, -0.538)], [(0.0520, 0.0003, -0.541), (0.0520, -0.0003, -0.541), (0.0520, 0, -0.5416)]]).turn(rz=a), "golddim", 0.0, angle=20, reach=1)
    with g.on("core", (0, 0, ORB_Z)):
        # 宝珠の芯。互い違いの光の棘
        for k in range(9):
            z = 1 - 2 * (k + 0.5) / 9
            r = math.sqrt(1 - z * z)
            a = k * 2.39996
            tip = np.array((r * math.cos(a), r * math.sin(a), z)) * (0.0200 if k % 2 else 0.0160)
            u = np.cross(tip, (0.3, 0.5, 0.8))
            u = u / np.linalg.norm(u) * 0.0030
            w = np.cross(tip, u)
            w = w / np.linalg.norm(w) * 0.0030
            c = np.array((0, 0, ORB_Z))
            g.add(loft([[tuple(c + u), tuple(c + w), tuple(c - u), tuple(c - w)], [tuple(c + tip + u * 0.06), tuple(c + tip + w * 0.06), tuple(c + tip - u * 0.06), tuple(c + tip - w * 0.06)]]), "bolt", 0.0, angle=10, reach=1)
    with g.on("vm:halo", (0, 0, -0.446)):
        # 雷神の連鼓。溜めるほど速く回る
        z = -0.446
        g.add(torus(0.0580, 0.0021, 48, 7).move(0, 0, z), "gold", 0.0, angle=70, reach=0.03)
        for k in range(4):
            g.add(tube_path([(0.0165, 0, z), (0.036, 0, z + 0.004), (0.0575, 0, z)], 0.0015, 6).turn(rz=90 * k + 22.5), "gold", 0.0, angle=70, reach=1)
        g.add(ring(0.0150, 0.0184, z - 0.0032, z + 0.0032, 0, 0, 20), "golddim", 0.0006)
        for k in range(8):
            a = TAU * k / 8
            cx, cy = 0.0580 * math.cos(a), 0.0580 * math.sin(a)
            g.add(lathe([(0.0096, z - 0.0064), (0.0114, z - 0.0030), (0.0118, z), (0.0114, z + 0.0030), (0.0096, z + 0.0064)], cx, cy, 16), "shu", 0.0, angle=50, reach=1)
            for s in (1, -1):
                g.add(lathe([(0.0092, z + s * 0.0060), (0.0108, z + s * 0.0064), (0.0104, z + s * 0.0080), (0.0088, z + s * 0.0080)], cx, cy, 16), "gold", 0.0, angle=35, reach=1)
                g.add(rod(0.0090, z + s * 0.0056, z + s * 0.0074, cx, cy, 16), "cordpale", 0.0, reach=1, color=0xCDBF9E)
            polys = []
            for m in range(3):
                b = TAU * m / 3 + a
                comma = [(cx + 0.0040 * (1 + 0.05 * i) * math.cos(b + 0.17 * i), cy + 0.0040 * (1 + 0.05 * i) * math.sin(b + 0.17 * i)) for i in range(11)]
                polys += strip(comma, lambda t: 0.0048 * (1 - t) ** 0.8 + 0.0002)
            for s in (1, -1):
                sheet(g, [[(x, y, z + s * 0.0077) for x, y in q] for q in polys], (0, 0, s), "dark")
    g.meta = {"muzzle": (0.0, -0.57), "bare": -0.57, "r": 0.02, "rail": (0, 0), "under": None, "sight": 0, "eject": (0, 0, 0)}


# ── 手裏剣の射出器 ──

DISC = (0.0, -0.0300, -0.1020)
DISC_R = 0.0760


def _star(r_out: float, r_in: float, r_hub: float, r_hole: float, h: float, points: int, cy: float) -> tuple[Solid, list]:
    """縁へ向かって薄くなる八方手裏剣。Y を軸に寝かせる"""
    n = points * 2
    cx, _, cz = DISC

    def loop(rs: Sequence[float], y: float, sweep: float = 0.0) -> list[P3]:
        out = []
        for i in range(n):
            a = TAU * i / n + (sweep if i % 2 == 0 else 0)
            r = rs[i % 2]
            out.append((cx + r * math.cos(a), cy + y, cz + r * math.sin(a)))
        return out
    rings = [loop((r_out, r_in), 0.0, 0.16), loop((r_hub, r_hub * 0.94), h), loop((r_hole, r_hole), h), loop((r_hole, r_hole), -h), loop((r_hub, r_hub * 0.94), -h)]
    v = [p for q in rings for p in q]
    f = [(k * n + i, k * n + (i + 1) % n, ((k + 1) % 5) * n + (i + 1) % n, ((k + 1) % 5) * n + i) for k in range(5) for i in range(n)]
    tri = []
    for q in f:
        a, b, c, d = (np.array(v[j]) for j in q)
        # 刃の面は対角で折る。先から中心へ稜線が通る
        tri += [(q[0], q[1], q[2]), (q[0], q[2], q[3])] if (q[0] % n) % 2 == 0 else [(q[0], q[1], q[3]), (q[1], q[2], q[3])]
    s = Solid(np.array(v), tri)
    if core.volume(s) < 0:
        s = Solid(s.v, [tuple(reversed(q)) for q in tri])
    outer, hub = rings[0], rings[1]
    return s, [(outer[i], outer[(i + 1) % n], hub[(i + 1) % n], hub[i]) for i in range(n)]


def _edge_band(quads: list, k: float, lift: float, flip: float = 1.0) -> list[list[P3]]:
    out = []
    for a, b, c, d in quads:
        a, b, c, d = (np.array(q, dtype=float) for q in (a, b, c, d))
        q = [a, b, b + (c - b) * k, a + (d - a) * k]
        cy = a[1]
        out.append([(p[0], cy + (p[1] - cy) * flip + lift * flip, p[2]) for p in q])
    return out


def launcher_disc(g: Gun) -> None:
    dx, dy, dz = DISC
    with g.on("vm:shurikenBlade", DISC):
        s, quads = _star(DISC_R, 0.0330, 0.0235, 0.0085, 0.0036, 8, dy)
        g.add(s, "star", 0.0, angle=12, reach=0.03)
        for flip in (1, -1):
            sheet(g, _edge_band(quads, 0.20, 0.00022, flip), (0, flip, 0), "edge")
        for y, mat in ((0.0037, "gold"), (-0.0037, "gold")):
            circ = [(dx + 0.0190 * math.cos(TAU * k / 32), dz + 0.0190 * math.sin(TAU * k / 32)) for k in range(32)]
            sheet(g, [[(a, dy + y + math.copysign(0.0002, y), b) for a, b in q] for q in strip(circ, 0.0014, True)], (0, y, 0), mat)
            small = [(dx + 0.0130 * math.cos(TAU * k / 24), dz + 0.0130 * math.sin(TAU * k / 24)) for k in range(24)]
            sheet(g, [[(a, dy + y + math.copysign(0.0002, y), b) for a, b in q] for q in strip(small, 0.0016, True)], (0, y, 0), "moon")
    # 円盤を受ける軸と歯車
    g.add(rod(0.0074, -0.0060, 0.0200, 0, 0, 16).turn(rx=90).move(dx, dy - 0.0100, dz), "gold", 0.0008)
    g.add(lathe([(0.0, 0.0062), (0.0060, 0.0054), (0.0088, 0.0022), (0.0088, 0.0), (0.0, 0.0)], 0, 0, 16).turn(rx=-90).move(dx, dy + 0.0044, dz), "gold", 0.0, angle=35, reach=1)
    with g.on("vm:gear", (dx, -0.0420, dz)):
        teeth = []
        for k in range(20):
            a = TAU * k / 20
            for d, r in ((-0.34, 0.0325), (-0.20, 0.0370), (0.20, 0.0370), (0.34, 0.0325)):
                teeth.append((r * math.cos(a + d * TAU / 20), r * math.sin(a + d * TAU / 20)))
        holes = [rod(0.0062, -0.02, 0.02, 0.0205 * math.cos(TAU * k / 5), 0.0205 * math.sin(TAU * k / 5), 12) for k in range(5)]
        g.add(Solid(*_gear(teeth, holes)), "gold", 0.0005, cut=[h.turn(rx=90).move(dx, -0.0420, dz) for h in holes], reach=0.03)
    # 枠。後ろから円盤を抱き、前は開いている
    def arc(r0: float, r1: float, y0: float, y1: float, a0: float, a1: float, n: int = 30) -> Solid:
        loops = []
        for i in range(n + 1):
            a = math.radians(a0 + (a1 - a0) * i / n)
            loops.append([(dx + r * math.cos(a), y, dz + r * math.sin(a)) for r, y in ((r0, y0), (r1, y0), (r1, y1), (r0, y1))])
        return loft(loops)
    g.add(arc(0.0800, 0.0880, -0.0430, -0.0180, -28, 208, 40), "iron", 0.0012, reach=0.024)
    g.add(arc(0.0796, 0.0886, -0.0186, -0.0160, -28, 208, 40), "gold", 0.0005, reach=0.05)
    g.add(arc(0.0796, 0.0886, -0.0450, -0.0426, -28, 208, 40), "golddim", 0.0005, reach=0.05)
    for a in range(-16, 200, 24):
        if 74 < a < 106:
            continue
        b = math.radians(a)
        g.add(rivet(g, 0.0030, 0.0026, seg=10).turn(ry=90).turn(ry=-a).move(dx + 0.0883 * math.cos(b), -0.0305, dz + 0.0883 * math.sin(b)), "gold", 0.0, angle=40, reach=1)
    for s in (1, -1):
        # 枠の先の爪
        b = math.radians(-28 if s > 0 else 208)
        px, pz = dx + 0.084 * math.cos(b), dz + 0.084 * math.sin(b)
        g.add(loft([[(px - 0.0046, -0.0440, pz), (px + 0.0046, -0.0440, pz), (px + 0.0046, -0.0170, pz), (px - 0.0046, -0.0170, pz)], [(px - 0.0040 - s * 0.006, -0.0390, pz - 0.018), (px + 0.0040 - s * 0.006, -0.0390, pz - 0.018), (px + 0.0040 - s * 0.006, -0.0210, pz - 0.018), (px - 0.0040 - s * 0.006, -0.0210, pz - 0.018)], [(px - 0.0008 - s * 0.020, -0.0310, pz - 0.040), (px + 0.0008 - s * 0.020, -0.0310, pz - 0.040), (px + 0.0008 - s * 0.020, -0.0290, pz - 0.040), (px - 0.0008 - s * 0.020, -0.0290, pz - 0.040)]]), "gold", 0.0008, angle=28)
        # 円盤の下を渡す腕
        g.add(plate([(dx, 0)] * 0 + [(-0.006, -0.0500), (0.006, -0.0500), (0.006, -0.0560), (-0.006, -0.0560)], 0.0760).move(s * 0.0450, 0, dz), "iron", 0.0012, reach=0.03)
        g.add(box(0.0060, 0.0160, 0.0130, s * 0.0826, -0.0490, dz), "iron", 0.0012)
    # 円盤の受け皿
    g.add(lathe([(0.0300, 0.0), (0.0330, 0.0020), (0.0330, 0.0070), (0.0280, 0.0086), (0.0, 0.0086)], 0, 0, 28).turn(rx=90).move(dx, -0.0480, dz), "iron", 0.0008)
    with g.on("vm:magazine"):
        # 替えの手裏剣を積んだ籠
        for k in range(7):
            y = -0.0665 - k * 0.0082
            s, quads = _star(0.0335, 0.0200, 0.0150, 0.0060, 0.0022, 8, 0.0)
            turn = k * 9.0
            g.add(s.turn(ry=turn, at=(dx, 0, dz)).move(0, y, 0), "kuro", 0.0, angle=12, reach=0.06)
            band = [[tuple(Solid(np.array([p]), []).turn(ry=turn, at=(dx, 0, dz)).move(0, y, 0).v[0]) for p in q] for q in _edge_band(quads, 0.24, 0.0002)]
            sheet(g, band, (0, 1, 0), "edge")
        g.add(rod(0.0052, 0.0590, 0.1300, 0, 0, 10).turn(rx=90).move(dx, 0, dz), "golddim", 0.0005, reach=0.05)
        for k in range(4):
            a = math.radians(45 + 90 * k)
            g.add(box(0.0062, 0.0740, 0.0040, 0, -0.0935, 0).turn(ry=45 + 90 * k + 90).move(dx + 0.0352 * math.cos(a), 0, dz - 0.0352 * math.sin(a)), "iron", 0.0009, reach=0.03)
        for y0, y1, mat in ((-0.0570, -0.0630, "golddim"), (-0.1240, -0.1310, "golddim")):
            g.add(ring(0.0310, 0.0384, y1, y0, 0, 0, 28).turn(rx=-90).move(dx, 0, dz), mat, 0.0008)
        g.add(lathe([(0.0330, 0.0), (0.0330, 0.0030), (0.0200, 0.0080), (0.0, 0.0090)], 0, 0, 24).turn(rx=90).move(dx, -0.1280, dz), "iron", 0.0007)
        g.add(rivet(g, 0.0060, 0.0050).turn(rx=90).move(dx, -0.1375, dz), "gold", 0.0, angle=40, reach=1)
    _launcher_body(g)
    g.meta = {"muzzle": (0.0, -0.22), "bare": -0.22, "r": 0.01, "rail": (0, 0), "under": None, "sight": 0, "eject": (0.05, -0.03, -0.10)}


def _gear(teeth: list[P2], _holes: list) -> tuple[np.ndarray, list]:
    s = sect(teeth, -0.0026, 0.0026).turn(rx=90).move(DISC[0], -0.0420, DISC[2])
    return s.v, s.f


def _launcher_body(g: Gun) -> None:
    # 胴。枠の後ろから握りの上まで、漆の甲に金の縁
    top = [(-0.026, -0.0180), (0.006, -0.0150), (0.050, -0.0160), (0.088, -0.0230), (0.100, -0.0330), (0.098, -0.0460), (0.070, -0.0540), (0.030, -0.0560), (-0.026, -0.0500)]
    g.add(plate(top, 0.0400), "iron", 0.0040, seg=2, reach=0.024)
    for s in (1, -1):
        lac = [(-0.014, -0.0215), (0.008, -0.0190), (0.048, -0.0200), (0.080, -0.0260), (0.089, -0.0340), (0.086, -0.0430), (0.066, -0.0490), (0.028, -0.0505), (-0.014, -0.0460)]
        g.add(plate(lac, 0.0030, s * 0.0206), "urushi", 0.0010, seg=2)
        rim = [(z * 0.955 + 0.0015, (y + 0.0350) * 0.90 - 0.0350) for z, y in lac]
        x = s * 0.02222
        sheet(g, [[(x, y, z) for z, y in q] for q in strip(rim, 0.0009, True)], (s, 0, 0), "gold")
        # 巴の紋
        cz, cy = 0.030, -0.0345
        disc = [(cz + 0.0092 * math.cos(TAU * k / 26), cy + 0.0092 * math.sin(TAU * k / 26)) for k in range(26)]
        sheet(g, [[(x, y, z) for z, y in q] for q in strip(disc, 0.0010, True)], (s, 0, 0), "gold")
        for k in range(3):
            b = TAU * k / 3 + 0.5
            comma = [(cz + 0.0042 * (1 + 0.05 * i) * math.cos(b + 0.17 * i), cy + 0.0042 * (1 + 0.05 * i) * math.sin(b + 0.17 * i)) for i in range(11)]
            sheet(g, [[(x, y, z) for z, y in q] for q in strip(comma, lambda t: 0.0050 * (1 - t) ** 0.8 + 0.0002)], (s, 0, 0), "gold")
        for z, y in ((-0.006, -0.0340), (0.074, -0.0350)):
            g.add(rivet(g, 0.0030, 0.0030, seg=10).turn(ry=90 * s).move(s * 0.0222, y, z), "gold", 0.0, angle=40, reach=1)
        # 円盤を弾く竹のばね
        g.add(tube_path([(s * 0.0240, -0.0180, 0.060), (s * 0.0330, -0.0165, 0.030), (s * 0.0400, -0.0165, 0.000), (s * 0.0430, -0.0190, -0.016)], 0.0026, 6), "bamboo", 0.0, angle=60, reach=1)
        g.add(box(0.0100, 0.0070, 0.0080, s * 0.0235, -0.0185, 0.060), "golddim", 0.0009)
    # 胴の背の、狙いの溝と小さな照星
    g.add(box(0.0080, 0.0030, 0.0700, 0, -0.0150, 0.022), "golddim", 0.0008, cut=[box(0.0030, 0.004, 0.10, 0, -0.0135, 0.022)], reach=0.03)
    for s in (1, -1):
        g.add(plate([(0.050, -0.0170), (0.062, -0.0170), (0.060, -0.0060), (0.054, -0.0060)], 0.0026, s * 0.0070), "iron", 0.0007)
        g.add(rod(0.0013, 0.0605, 0.0620, s * 0.0070, -0.0085, 8), "moon", 0.0, reach=1)
    # 握り
    rows = [(-0.0480, 0.040, 0.094, 0.0300, 3.0), (-0.0620, 0.046, 0.094, 0.0320, 2.6), (-0.0900, 0.055, 0.104, 0.0330, 2.4), (-0.1200, 0.064, 0.116, 0.0330, 2.4), (-0.1500, 0.074, 0.128, 0.0330, 2.4)]
    g.add(limb(rows, 18), "leather", 0.0, angle=60)
    for k in range(13):
        y = -0.0645 - k * 0.0064
        t = (y + 0.0480) / -0.102
        zc, zh = 0.067 + 0.034 * t, 0.0262
        for s in (1, -1):
            if s != (1 if k % 2 else -1):
                continue
            pts = [(0.0182 * math.cos(a), y + s * 0.0034 * math.cos(a * 2) + 0.0 * a, zc + zh * math.sin(a)) for a in [TAU * j / 16 for j in range(17)]]
            g.add(tube_path(pts, 0.0023, 5), "cordred", 0.0, angle=80, reach=1)
    for a, b in ((-0.0555, 0.0), (-0.1525, 1.0)):
        zc, zh = 0.0685 + 0.033 * b, 0.0270
        g.add(limb([(a + 0.0036, zc - zh * 0.97, zc + zh * 0.97, 0.0350, 2.6), (a + 0.0020, zc - zh, zc + zh, 0.0372, 2.6), (a - 0.0020, zc - zh, zc + zh, 0.0372, 2.6), (a - 0.0036, zc - zh * 0.97, zc + zh * 0.97, 0.0350, 2.6)], 18), "gold", 0.0, angle=35)
    # 引き金の代わりの、指の輪
    guard = cat([(0.040, -0.0520), (0.020, -0.0580), (0.006, -0.0720), (0.012, -0.0900), (0.034, -0.0960), (0.054, -0.0900)], 20)
    g.add(tube_path([(0, y, z) for z, y in guard], 0.0030, 8).warp(lambda x, y, z: (x * 1.7, y, z)), "iron", 0.0, angle=60, reach=0.03)
