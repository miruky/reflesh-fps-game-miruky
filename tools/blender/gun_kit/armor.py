"""ロビーの兵士が着る当世具足。体は build_lobby_soldier.py、こちらは骨ごとに1つの固い部品。

座標は兵士の休めの姿勢そのまま(+X=兵士の左、+Y=上、+Z=前、m)。付ける骨は src/render/lobby/lobby-armor.ts が持つ。
"""

from __future__ import annotations

import math
from typing import Callable, Sequence

import numpy as np

from .core import BARE, GLOW, METAL, POLY, TAU, Gun, Solid, lathe, loft, rod, tube_path, volume
from . import core
from .exotics import cat, torus

V = Callable[[float, float], Sequence[float]]

core.MATS.update({
    "lacquer": (0x101114, 0.24, 0.12, POLY),
    "lacquer2": (0x17181C, 0.34, 0.16, POLY),
    "lame": (0x1A1B20, 0.36, 0.42, METAL),
    "odoshi": (0x8C1F14, 0.78, 0.00, POLY),
    "odoshidark": (0x4A110C, 0.84, 0.00, POLY),
    "clothnavy": (0x1B2031, 0.88, 0.00, POLY),
    "clothblack": (0x131417, 0.90, 0.00, POLY),
    "crest": (0xB07C28, 0.22, 1.00, BARE),
    "fitting": (0x8A6428, 0.36, 0.88, BARE),
    "redinside": (0x5E120C, 0.40, 0.05, POLY),
    "eye": (0xFF4416, 0.50, 0.00, GLOW),
})


def unit(p) -> np.ndarray:
    p = np.array(p, dtype=float)
    return p / max(1e-9, np.linalg.norm(p))


def shell(f: V, nu: int, nv: int, thick: float, out: Callable[[np.ndarray], Sequence[float]] | None = None) -> Solid:
    """面 f(s, t) に厚みを付けた板。out は表の向き"""
    p = np.array([[f(i / nu, j / nv) for j in range(nv + 1)] for i in range(nu + 1)], dtype=float)
    du = np.gradient(p, axis=0)
    dv = np.gradient(p, axis=1)
    n = np.cross(du, dv)
    n /= np.maximum(1e-9, np.linalg.norm(n, axis=2, keepdims=True))
    if out is not None:
        mid = p.reshape(-1, 3)
        want = np.array([out(q) for q in mid]).reshape(p.shape)
        if (n * want).sum() < 0:
            n = -n
    q = p - n * thick
    verts = np.concatenate((p.reshape(-1, 3), q.reshape(-1, 3)))
    w = nv + 1
    off = (nu + 1) * w
    faces = []
    for i in range(nu):
        for j in range(nv):
            a, b, c, d = i * w + j, (i + 1) * w + j, (i + 1) * w + j + 1, i * w + j + 1
            faces += [(a, b, c, d), (off + d, off + c, off + b, off + a)]
    rim = [(i, 0) for i in range(nu + 1)] + [(nu, j) for j in range(1, nv + 1)] + [(i, nv) for i in range(nu - 1, -1, -1)] + [(0, j) for j in range(nv - 1, 0, -1)]
    for (i, j), (k, m) in zip(rim, rim[1:] + rim[:1]):
        a, b = i * w + j, k * w + m
        faces.append((b, a, off + a, off + b))
    s = Solid(verts, faces)
    return s if volume(s) > 0 else Solid(s.v, [tuple(reversed(x)) for x in faces])


def cords(g: Gun, f: V, us: Sequence[float], t0: float, t1: float, out: Callable[[np.ndarray], np.ndarray], r: float = 0.0021, mat: str = "odoshi") -> None:
    """板から板へ渡る縅の緒。2本ずつ並べて、面から少し浮かせる"""
    for u in us:
        pts = []
        for k in range(4):
            t = t0 + (t1 - t0) * k / 3
            p = np.array(f(u, t), dtype=float)
            pts.append(tuple(p + unit(out(p)) * (r * 0.5 + 0.0012 * math.sin(math.pi * k / 3))))
        g.add(tube_path(pts, r, 5), mat, 0.0, angle=80, reach=1)


def lames(g: Gun, make: Callable[[int], V], count: int, nu: int, out, thick: float, cols: Sequence[float], gap: float = 0.10, mat: str = "lame", first: str | None = None) -> None:
    """緒でつないだ小札の段。下の段ほど外へ開く"""
    for k in range(count):
        f = make(k)
        g.add(shell(f, nu, 3, thick, out), first if k == 0 and first else mat, 0.0008, angle=40, reach=0.05)
        # 上の縁に沿う赤い緒
        edge = [tuple(np.array(f(i / nu, 0.0)) + unit(out(np.array(f(i / nu, 0.0)))) * 0.0006) for i in range(nu + 1)]
        g.add(tube_path(edge, 0.0021, 5), "odoshidark", 0.0, angle=80, reach=1)
        if k < count - 1:
            cords(g, f, cols, 0.30, 1.04, out)


# ── 兜と面頬 ──

def _bowl(grow: float, front: float, side: float, back: float, zc: float = 1.700) -> V:
    def f(s: float, t: float):
        a = s * TAU
        c, si = math.cos(a), math.sin(a)
        edge = (front if c > 0 else back) * c * c + side * si * si
        top = 0.128 + grow
        phi = t * math.acos(max(-1.0, min(1.0, (edge - zc) / top)))
        sp = math.sin(phi) ** 0.94
        return ((0.108 + grow) * sp * si, zc + math.cos(phi) * top, (0.127 + grow) * sp * c - 0.002)
    return f


def head(g: Gun) -> None:
    centre = np.array((0.0, 1.69, 0.0))

    def out(p):
        return p - centre
    bowl = _bowl(0.0, 1.722, 1.706, 1.690)
    g.add(shell(lambda s, t: bowl(s, 0.02 + t * 0.98), 40, 10, 0.004, out), "lacquer", 0.0, angle=50, reach=0.06)
    # 筋兜の筋と、天辺の金物
    lift = _bowl(0.0008, 1.722, 1.706, 1.690)
    for i in range(20):
        u = (i + 0.5) / 20
        g.add(tube_path([lift(u, 0.12 + 0.88 * k / 9) for k in range(10)], 0.0015, 5), "lame", 0.0, angle=80, reach=0.06)
    g.add(lathe([(0.0, -0.002), (0.021, -0.002), (0.0205, 0.003), (0.015, 0.0055), (0.0135, 0.0095), (0.008, 0.0105), (0.0, 0.0105)], 0, 0, 20).turn(rx=-90).move(0, 1.8275, -0.002), "fitting", 0.0006)
    rim = [lift(i / 48, 1.0) for i in range(49)]
    g.add(tube_path(rim, 0.0032, 6), "lame", 0.0, angle=80, reach=0.06)

    # 眉庇
    def visor(s: float, t: float):
        a = (s - 0.5) * 2.15
        b = np.array(bowl((a / TAU) % 1.0, 1.0))
        d = math.cos(a * 1.28) ** 0.7 if abs(a * 1.28) < math.pi / 2 else 0.0
        reach = 0.006 + 0.050 * d
        return (b[0] + math.sin(a) * 0.5 * reach * t, b[1] + 0.003 - 0.34 * reach * t - 0.05 * reach * t * t, b[2] + math.cos(a) * reach * t)
    g.add(shell(visor, 24, 4, 0.0034, lambda p: (0, 1, 0.2)), "lacquer", 0.0008, angle=40, reach=0.05)
    g.add(tube_path([tuple(np.array(visor(i / 24, 1.0)) + (0, -0.001, 0)) for i in range(25)], 0.0026, 6), "fitting", 0.0, angle=80, reach=0.05)

    # 前立: 左右の長さが違う細い三日月
    tilt = math.radians(-11)
    loops = []
    n = 44
    for i in range(n + 1):
        t = i / n
        a = math.radians(-214 + 262 * t)
        w = 0.0178 * math.sin(math.pi * min(1.0, max(0.0, t))) ** 0.72 + 0.0004
        r = 0.112 + 0.022 * t
        k = 0.0030 * (w / 0.018) ** 0.5 + 0.0003
        ring = []
        for rr, zz in ((r + w, 0.0), (r, k), (r - w, 0.0), (r, -k)):
            x, y = math.cos(a) * rr * 0.98, math.sin(a) * rr
            ring.append((x, 1.868 + y * math.cos(tilt) - zz * math.sin(tilt), 0.126 + y * math.sin(tilt) * 1.0 + zz))
        loops.append(ring)
    g.add(loft(loops), "crest", 0.0, angle=20, reach=0.05)
    g.add(rod(0.0165, -0.004, 0.006, 0, 0, 24).move(0, 1.752, 0.126), "fitting", 0.0008)
    g.add(torus(0.0118, 0.0016, 24, 6).move(0, 1.752, 0.1325), "crest", 0.0, angle=60, reach=1)

    # 𩊱: 首の後ろと横を守る4段
    def guard(k: int) -> V:
        def f(s: float, t: float):
            a = math.radians(66 + 228 * s)
            y0, y1 = 1.708 - 0.0235 * k, 1.708 - 0.0235 * k - 0.031
            grow = 0.0085 * k + 0.013 * t
            # 後ろほど下へ長く、外へ開く
            back = max(0.0, -math.cos(a))
            return ((0.117 + grow * 1.15) * math.sin(a), y0 + (y1 - y0) * t - back * 0.006 * k, (0.131 + grow) * math.cos(a) - 0.004)
        return f
    lames(g, guard, 4, 28, out, 0.0030, [0.05 + 0.9 * i / 15 for i in range(16)], mat="lacquer2")
    # 吹返
    for s in (1, -1):
        def wing(u: float, t: float, s=s):
            a = math.radians(66)
            bx, bz = 0.1175 * math.sin(a), 0.131 * math.cos(a) - 0.004
            bend = u * 1.25
            return (s * (bx + 0.044 * math.sin(bend) * 0.92 + 0.006 * u), 1.711 - 0.046 * t * (1 - 0.18 * u), bz + 0.012 * math.sin(u * math.pi) + 0.004 * u - 0.018 * u * u)
        g.add(shell(wing, 8, 4, 0.0030, lambda p: (0, 0, 1)), "lacquer", 0.0007, angle=40, reach=0.04)
        c = np.array(wing(0.62, 0.5))
        g.add(torus(0.0105, 0.0016, 22, 6).turn(ry=s * 24).move(float(c[0]), float(c[1]), float(c[2]) + 0.0026), "crest", 0.0, angle=60, reach=1)

    # 面頬: 鼻から下を覆う鉄の面。口は固く結ぶ
    def face(s: float, t: float):
        a = (s - 0.5) * 3.62
        c, si = math.cos(a), math.sin(a)
        y = 1.672 - 0.122 * t
        jaw = 1 - 0.20 * max(0.0, (t - 0.42) / 0.58) ** 1.5 * (0.4 + 0.6 * abs(si))
        x = 0.0845 * jaw * si
        z = 0.012 + 0.1000 * jaw * (abs(c) ** 0.92 if c > 0 else -(abs(c) ** 0.92) * 0.5)
        d = 0.0
        d += 0.026 * math.exp(-(x / 0.0150) ** 2) * math.exp(-((y - 1.650) / 0.0145) ** 2)      # 鼻
        d += 0.011 * math.exp(-(x / 0.0110) ** 2) * math.exp(-((y - 1.668) / 0.0120) ** 2)
        d += 0.0095 * math.exp(-((abs(x) - 0.040) / 0.0135) ** 2) * math.exp(-((y - 1.645) / 0.0125) ** 2)  # 頬
        d -= 0.0060 * math.exp(-((abs(x) - 0.030 - (1.650 - y) * 0.30) / 0.0060) ** 2) * math.exp(-((y - 1.618) / 0.022) ** 2)  # 口の脇の深い皺
        d -= 0.0060 * math.exp(-(x / 0.034) ** 2) * math.exp(-((y - 1.6115 + 9.0 * x * x) / 0.0036) ** 2)  # 結んだ口
        d += 0.0035 * math.exp(-(x / 0.030) ** 2) * math.exp(-((y - 1.6020) / 0.0050) ** 2)
        d += 0.0100 * math.exp(-(x / 0.0200) ** 2) * math.exp(-((y - 1.5760) / 0.0120) ** 2)      # あご
        # 頬の上の縁は目の下から耳へ切り上げる
        y += 0.018 * (1 - t) * min(1.0, abs(si)) ** 2 - 0.010 * (1 - t) * math.exp(-((abs(x) - 0.032) / 0.018) ** 2)
        n = unit((si, 0, max(0.15, c)))
        return (x + n[0] * d * 0.55, y, z + d)
    g.add(shell(face, 52, 30, 0.0030, lambda p: p - np.array((0, 1.61, -0.02))), "lacquer", 0.0, angle=58, reach=0.05)
    g.add(tube_path([tuple(np.array(face(i / 52, 0.0)) + (0, 0.0005, 0.0004)) for i in range(53)], 0.0021, 6), "fitting", 0.0, angle=80, reach=0.05)
    # ひげの代わりの、頬に打った金の線
    for s in (1, -1):
        for j in range(3):
            pts = []
            for k in range(7):
                u = 0.5 + s * (0.085 + 0.155 * k / 6)
                t = 0.300 + 0.090 * j - 0.055 * (k / 6) ** 1.6 * (2.2 - j * 0.5)
                p = np.array(face(u, t))
                pts.append(tuple(p + unit(p - np.array((0, 1.61, -0.02))) * 0.0006))
            g.add(tube_path(pts, 0.0011, 4), "fitting", 0.0, angle=80, reach=1)

    # 黒い遮光板の奥で、眼だけが細く光る
    for s in (1, -1):
        def slit(u: float, t: float, s=s):
            a = 0.115 + 0.30 * u
            y = 1.6635 + 0.0085 * u + (t - 0.5) * 0.0066 * math.sin(math.pi * (0.06 + 0.90 * u)) ** 0.7
            return (s * math.sin(a) * 0.0935, y, math.cos(a) * 0.1235 + 0.0065)
        g.add(shell(slit, 10, 2, 0.0012, lambda p: (0, 0, 1)), "eye", 0.0, angle=60, reach=1)

    # 垂: のど元の3段
    def throat(k: int) -> V:
        def f(s: float, t: float):
            a = (s - 0.5) * 2.5
            y0 = 1.553 - 0.0235 * k
            return ((0.072 + 0.010 * k + 0.008 * t) * math.sin(a), y0 - 0.030 * t - 0.010 * abs(math.sin(a)) * -0.6, 0.030 + (0.083 + 0.010 * k + 0.009 * t) * math.cos(a))
        return f
    lames(g, throat, 3, 18, lambda p: (p[0], 0, p[2] - 0.02), 0.0028, [0.08 + 0.84 * i / 9 for i in range(10)], mat="lacquer2")


# ── 腕 ──

ARM = unit((0.643, -0.764, 0.05))


def arm(g: Gun, s: int) -> None:
    """大袖。肩から上腕の外を覆う6段"""
    top = np.array((0.182, 1.435, -0.012))
    o = unit(np.array((0.764, 0.643, 0.0)) - ARM * float(np.dot(np.array((0.764, 0.643, 0.0)), ARM)))
    w = np.cross(ARM, o)

    def place(q: np.ndarray) -> tuple[float, float, float]:
        return (s * float(q[0]), float(q[1]), float(q[2]))

    def out(p):
        q = np.array((s * p[0], p[1], p[2])) - top
        n = q - ARM * float(np.dot(q, ARM))
        return place(unit(n))

    def row(k: int) -> V:
        def f(u: float, t: float):
            a = (u - 0.5) * 2.05
            along = -0.040 + 0.0335 * k + 0.043 * t
            r = 0.0860 + 0.0035 * k + 0.0095 * t
            # 面をやや平らにして、盾のように張る
            flat = 1.06 / (abs(math.cos(a)) ** 1.5 + abs(math.sin(a)) ** 1.5) ** (1 / 1.5)
            return place(top + ARM * along + o * (math.cos(a) * r * (0.55 + 0.45 * flat) + 0.004) + w * (math.sin(a) * r * 1.12 * flat))
        return f
    lames(g, row, 6, 16, out, 0.0036, [0.07 + 0.86 * i / 10 for i in range(11)], first="lacquer")
    # 冠の板の金物と、胸へ結ぶ赤い緒
    f0 = row(0)
    for u in (0.16, 0.5, 0.84):
        p = np.array(f0(u, 0.35))
        n = np.array(out(p))
        pts = [tuple(p + n * 0.0002), tuple(p + n * 0.0040)]
        g.add(tube_path(pts, 0.0062, 12), "crest", 0.0006)


def forearm(g: Gun, s: int) -> None:
    """篠籠手。布の上に鉄の細い板を並べ、赤い緒で締める。一人称の手と同じ作り"""
    e, h = np.array((0.3653, 1.2172, 0.0023)), np.array((0.5293, 1.0224, 0.0150))
    d = unit(h - e)
    length = float(np.linalg.norm(h - e))
    a0 = unit(np.array((0.764, 0.643, 0.0)) - d * float(np.dot(np.array((0.764, 0.643, 0.0)), d)))
    b0 = np.cross(d, a0)

    def at(along: float, a: float, r: float) -> tuple[float, float, float]:
        q = e + d * along + (a0 * math.cos(a) + b0 * math.sin(a)) * r
        return (s * float(q[0]), float(q[1]), float(q[2]))

    def out(p):
        q = np.array((s * p[0], p[1], p[2])) - e
        n = unit(q - d * float(np.dot(q, d)))
        return (s * float(n[0]), float(n[1]), float(n[2]))

    def girth(x: float) -> float:
        k = x / length
        return 0.0565 - 0.0145 * k ** 1.3 + 0.0040 * math.sin(math.pi * min(1, max(0, k * 1.4)))
    rows = []
    for i in range(12):
        x = -0.030 + (length + 0.022) * i / 11
        r = girth(max(0, x)) * (0.90 if i in (0, 11) else 1.0)
        ring = [at(x, TAU * j / 22, r) for j in range(22)]
        rows.append(ring if s > 0 else ring[::-1])
    g.add(loft(rows), "clothnavy", 0.0, angle=70, reach=0.05)
    for j in range(9):
        a = -2.05 + 4.10 * j / 8

        def slat(u: float, t: float, a=a):
            x = 0.030 + (length - 0.052) * t
            r = girth(x) + 0.0042 + 0.0016 * math.cos((u - 0.5) * math.pi)
            return at(x, a + (u - 0.5) * 0.36, r)
        g.add(shell(slat, 3, 6, 0.0034, out), "lame", 0.0007, angle=40, reach=0.05)
        for x in (0.052, length - 0.045):
            p, n = np.array(at(x, a, girth(x) + 0.0060)), np.array(out(at(x, a, 0.06)))
            g.add(tube_path([tuple(p - n * 0.001), tuple(p + n * 0.0016)], 0.0026, 8), "crest", 0.0)
    for x in (0.036, 0.086, 0.136, 0.186, length - 0.012):
        pts = [at(x + 0.004 * math.sin(a * 2), a, girth(x) + 0.0085) for a in (TAU * i / 32 for i in range(33))]
        g.add(tube_path(pts, 0.0034, 6), "odoshi", 0.0, angle=80, reach=1)

    # 肘金
    def cap(u: float, t: float):
        a = u * TAU
        r = 0.034 * t
        q = e + a0 * (0.0590 + 0.0125 * math.cos(t * math.pi / 2)) + d * (math.cos(a) * r - 0.002) + b0 * (math.sin(a) * r)
        return (s * float(q[0]), float(q[1]), float(q[2]))
    g.add(shell(lambda u, t: cap(u, 0.03 + 0.97 * t), 20, 4, 0.0034, out), "lacquer", 0.0, angle=50, reach=0.05)


# ── 腰と脚 ──

def pelvis(g: Gun) -> None:
    """帯。黒い布を2重に巻き、赤い緒を締める"""
    def band(y: float, grow: float) -> list[tuple[float, float, float]]:
        return [((0.1660 + grow) * math.sin(a), y + 0.004 * math.cos(a), (0.1260 + grow) * math.cos(a) - 0.002) for a in (TAU * i / 48 for i in range(49))]
    rows = []
    for y, r in ((0.985, 0.0), (0.992, 0.008), (1.012, 0.011), (1.018, 0.008), (1.024, 0.011), (1.044, 0.008), (1.052, 0.0)):
        rows.append(band(y, r)[:-1])
    g.add(loft(rows), "clothblack", 0.0, angle=40, reach=0.05)
    for y in (1.0035, 1.0325):
        g.add(tube_path(band(y, 0.0128), 0.0040, 6), "odoshi", 0.0, angle=80, reach=1)
    # 前の結び目と、垂れる2本の端
    for s in (1, -1):
        g.add(tube_path(cat([(0.0, 1.018, 0.137), (s * 0.018, 1.030, 0.147), (s * 0.034, 1.022, 0.146), (s * 0.020, 1.010, 0.146), (0.0, 1.016, 0.140)], 18), 0.0042, 6), "odoshi", 0.0, angle=80, reach=1)
        g.add(tube_path(cat([(0.0, 1.016, 0.140), (s * 0.010, 0.985, 0.150), (s * 0.016, 0.945, 0.147), (s * 0.014, 0.905, 0.150)], 14), 0.0038, 6), "odoshi", 0.0, angle=80, reach=1)
        g.add(lathe([(0.0, 0.0), (0.0062, 0.002), (0.0070, 0.010), (0.0086, 0.034), (0.0, 0.035)], 0, 0, 10).turn(rx=90).move(s * 0.014, 0.907, 0.150), "odoshi", 0.0, angle=60, reach=1)
    g.add(lathe([(0.0, -0.006), (0.0092, -0.006), (0.0108, 0.0), (0.0092, 0.006), (0.0, 0.006)], 0, 0, 16).move(0, 1.018, 0.146), "crest", 0.0006)


def thigh(g: Gun, s: int) -> None:
    """草摺。前から横へ回る5段"""
    def skirt(a0: float, a1: float, count: int, drop: float) -> None:
        def row(k: int) -> V:
            def f(u: float, t: float):
                a = math.radians(a0 + (a1 - a0) * u)
                grow = 0.0045 * k + 0.0120 * t
                y = 0.988 - drop * k - (drop + 0.010) * t
                # 腰の丸みに沿って、前は体の正面へ寄せる
                x = 0.052 + (0.1230 + grow) * math.sin(a)
                z = 0.002 + (0.1330 + grow) * math.cos(a)
                return (s * x, y, z)
            return f
        lames(g, row, count, 12, lambda p: (p[0] - s * 0.05, 0.0, p[2]), 0.0034, [0.10 + 0.80 * i / 6 for i in range(7)], first="lacquer")
    skirt(-16, 44, 5, 0.0440)
    skirt(52, 122, 5, 0.0440)


def shin(g: Gun, s: int) -> None:
    """脛当。縦の板を並べ、膝の上まで伸ばす"""
    k0, k1 = np.array((0.104, 0.5, 0.012)), np.array((0.108, 0.095, -0.012))

    def centre(y: float) -> np.ndarray:
        t = (0.5 - y) / 0.405
        return k0 + (k1 - k0) * t

    def girth(y: float) -> float:
        t = (0.5 - y) / 0.405
        return 0.0715 + 0.0080 * math.sin(math.pi * min(1.0, max(0.0, t * 1.5))) - 0.0110 * max(0.0, t - 0.35)

    def at(y: float, a: float, grow: float):
        c = centre(y)
        r = girth(y) + grow
        return (s * (float(c[0]) + r * 0.94 * math.sin(a)), y, float(c[2]) + r * math.cos(a) + 0.004)

    def out(p):
        c = centre(p[1])
        return (p[0] - s * c[0], 0.0, p[2] - c[2])
    for j in range(7):
        a = math.radians(-84 + 28 * j)

        def slat(u: float, t: float, a=a):
            y = 0.400 - 0.235 * t
            return at(y, a + (u - 0.5) * 0.43, 0.0042 + 0.0022 * math.cos((u - 0.5) * math.pi))
        g.add(shell(slat, 4, 6, 0.0036, out), "lame", 0.0008, angle=40, reach=0.05)
    for y in (0.372, 0.286, 0.192):
        pts = [at(y + 0.003 * math.sin(a * 2), a, 0.0095) for a in (TAU * i / 34 for i in range(35))]
        g.add(tube_path(pts, 0.0040, 6), "odoshi", 0.0, angle=80, reach=1)


# ── 胴と背中の太刀 ──

def torso(g: Gun) -> None:
    # 肩から胸へ渡る緒と、留める金物
    for s in (1, -1):
        g.add(tube_path(cat([(s * 0.120, 1.500, 0.050), (s * 0.118, 1.470, 0.118), (s * 0.098, 1.425, 0.176), (s * 0.086, 1.395, 0.190)], 18), 0.0046, 6), "odoshi", 0.0, angle=80, reach=1)
        g.add(tube_path(cat([(s * 0.120, 1.500, 0.050), (s * 0.140, 1.490, 0.100), (s * 0.118, 1.432, 0.172), (s * 0.086, 1.395, 0.190)], 18), 0.0036, 6), "odoshidark", 0.0, angle=80, reach=1)
        g.add(lathe([(0.0, -0.005), (0.0110, -0.005), (0.0130, 0.0), (0.0110, 0.005), (0.0, 0.0065)], 0, 0, 18).move(s * 0.086, 1.395, 0.193), "crest", 0.0006)

    # 太刀。柄が右肩の上、鞘の先が左の腰へ
    a = np.array((-0.265, 1.800, -0.190))
    b = np.array((0.315, 0.745, -0.215))
    d = unit(b - a)
    side = unit(np.cross(d, (0, 0, -1)))
    back = np.cross(side, d)
    length = float(np.linalg.norm(b - a))

    def axis(x: float) -> np.ndarray:
        # ゆるい反り
        k = x / length
        return a + d * x + side * (0.040 * (1 - (2 * k - 1) ** 2) - 0.02)

    def blade(x0: float, x1: float, hw: float, ht: float, mat: str, n: int = 16, seg: int = 14, reach: float = 0.06, swell=None) -> None:
        rows = []
        for i in range(n + 1):
            x = x0 + (x1 - x0) * i / n
            c = axis(x)
            k = swell(i / n) if swell else 1.0
            rows.append([tuple(c + side * (math.cos(TAU * j / seg) * hw * k) + back * (math.sin(TAU * j / seg) * ht * k)) for j in range(seg)])
        g.add(loft(rows), mat, 0.0, angle=50, reach=reach)
    grip = 0.265
    blade(0.0, grip, 0.0190, 0.0145, "odoshidark")
    # 柄巻き。菱の目を残して交差させる
    turns = 13
    for sign in (1, -1):
        pts = []
        for i in range(turns * 8 + 1):
            t = i / (turns * 8)
            x = 0.010 + (grip - 0.022) * t
            q = sign * TAU * t * turns / 2
            pts.append(tuple(axis(x) + side * (math.cos(q) * 0.0212) + back * (math.sin(q) * 0.0166)))
        g.add(tube_path(pts, 0.0040, 5), "odoshi", 0.0, angle=80, reach=1)
    blade(-0.012, 0.008, 0.0208, 0.0162, "crest", 3, reach=0.05)
    blade(grip - 0.006, grip + 0.012, 0.0205, 0.0160, "crest", 3, reach=0.05)
    blade(grip + 0.012, grip + 0.019, 0.0440, 0.0420, "lame", 2, 24, reach=0.05)
    blade(grip + 0.0135, grip + 0.0175, 0.0455, 0.0435, "fitting", 2, 24, reach=0.05)
    blade(grip + 0.019, length, 0.0215, 0.0150, "lacquer", 26, 16, swell=lambda t: 1.0 - 0.10 * t)
    blade(grip + 0.019, grip + 0.050, 0.0228, 0.0162, "fitting", 2, 16)
    blade(length - 0.045, length + 0.004, 0.0205, 0.0146, "fitting", 3, 16)
    # 鞘に巻いた下げ緒
    for x0, turns in ((grip + 0.10, 5), (grip + 0.36, 4)):
        pts = []
        for i in range(turns * 14 + 1):
            t = i / (turns * 14)
            q = TAU * t * turns
            pts.append(tuple(axis(x0 + 0.0085 * turns * t) + side * (math.cos(q) * 0.0250) + back * (math.sin(q) * 0.0186)))
        g.add(tube_path(pts, 0.0042, 6), "odoshi", 0.0, angle=80, reach=1)
    p0, p1 = axis(grip + 0.13) + back * 0.018, axis(grip + 0.37) + back * 0.018
    low = (p0 + p1) / 2 + side * 0.060 + back * 0.010
    g.add(tube_path(cat([tuple(p0), tuple(low), tuple(p1)], 20), 0.0040, 6), "odoshi", 0.0, angle=80, reach=1)


def build(g: Gun) -> None:
    torso(g)
    with g.on("head"):
        head(g)
    with g.on("pelvis"):
        pelvis(g)
    for s, n in ((1, "l"), (-1, "r")):
        with g.on(f"upper_arm_{n}"):
            arm(g, s)
        with g.on(f"forearm_{n}"):
            forearm(g, s)
        with g.on(f"thigh_{n}"):
            thigh(g, s)
        with g.on(f"shin_{n}"):
            shin(g, s)
    g.meta = {"muzzle": (0, 0), "bare": 0, "r": 0.01, "rail": (0, 0), "under": None, "sight": 0, "eject": (0, 0, 0)}
