"""島ごとに、高さ、明るさ、粗さ、2色目の混ぜ具合を描く。

色そのものは持たない。布や金属の色は、実行時に兵種と所属の表から頂点ごとに渡す(1枚の絵で全員を塗れる)。
detail は 1.0 が「表の色そのまま」で、汚れや擦れでその前後に振れる。
"""

from __future__ import annotations

import math
from dataclasses import dataclass

import numpy as np

DETAIL_SCALE = 1.6  # detail をこの値で割って 0..1 の絵に入れる


# ── 乱れ ──
def _hash(ix: np.ndarray, iy: np.ndarray, iz: np.ndarray, seed: int) -> np.ndarray:
    h = (ix.astype(np.int64) * 374761393 + iy.astype(np.int64) * 668265263 + iz.astype(np.int64) * 2147483647 + seed * 974711) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h = h ^ (h >> 16)
    return (h & 0xFFFFFF).astype(np.float32) / 0xFFFFFF


def value3(p: np.ndarray, seed: int) -> np.ndarray:
    """-1..1 のなめらかな乱れ。"""
    i = np.floor(p)
    f = (p - i).astype(np.float32)
    f = f * f * f * (f * (f * 6 - 15) + 10)
    ix, iy, iz = i[..., 0], i[..., 1], i[..., 2]
    def corner(a: int, b: int, c: int) -> np.ndarray:
        return _hash(ix + a, iy + b, iz + c, seed)
    x00 = corner(0, 0, 0) * (1 - f[..., 0]) + corner(1, 0, 0) * f[..., 0]
    x10 = corner(0, 1, 0) * (1 - f[..., 0]) + corner(1, 1, 0) * f[..., 0]
    x01 = corner(0, 0, 1) * (1 - f[..., 0]) + corner(1, 0, 1) * f[..., 0]
    x11 = corner(0, 1, 1) * (1 - f[..., 0]) + corner(1, 1, 1) * f[..., 0]
    y0 = x00 * (1 - f[..., 1]) + x10 * f[..., 1]
    y1 = x01 * (1 - f[..., 1]) + x11 * f[..., 1]
    return (y0 * (1 - f[..., 2]) + y1 * f[..., 2]) * 2 - 1


def fbm(p: np.ndarray, seed: int, octaves: int = 3, gain: float = 0.5) -> np.ndarray:
    total = np.zeros(p.shape[:-1], np.float32)
    amp, norm = 1.0, 0.0
    q = p
    for k in range(octaves):
        total += value3(q, seed + k * 17) * amp
        norm += amp
        amp *= gain
        q = q * 2.03 + 11.7
    return total / norm


def smooth(a: float, b: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


@dataclass
class Canvas:
    """1つの島の描き先。P / N は組み上げた兵士の中での位置と向き。"""

    P: np.ndarray
    N: np.ndarray
    pu: np.ndarray
    pv: np.ndarray
    mask: np.ndarray
    lo: np.ndarray
    hi: np.ndarray
    ppm: float
    opts: dict
    seed: int

    def __post_init__(self) -> None:
        shape = self.pu.shape
        self.height = np.zeros(shape, np.float32)
        self.detail = np.ones((*shape, 3), np.float32)
        self.rough = np.full(shape, 0.8, np.float32)
        self.second = np.zeros(shape, np.float32)
        # 面の曲がりがきつい所(角)。塗装の剥げと、布の擦れに使う
        n = self.N
        du = np.linalg.norm(np.diff(n, axis=1, append=n[:, -1:]), axis=2)
        dv = np.linalg.norm(np.diff(n, axis=0, append=n[-1:]), axis=2)
        self.edge = np.clip(blur(du + dv, max(1, int(self.ppm * 0.0025))) * 3.0, 0, 1)

    def shade(self, k: np.ndarray | float, tint: tuple[float, float, float] = (1, 1, 1)) -> None:
        self.detail *= (np.asarray(k, np.float32)[..., None] if isinstance(k, np.ndarray) else k) * np.array(tint, np.float32)

    def mix_tint(self, amount: np.ndarray, color: tuple[float, float, float]) -> None:
        a = np.clip(amount, 0, 1)[..., None]
        self.detail = self.detail * (1 - a) + np.array(color, np.float32) * a


def blur(a: np.ndarray, r: int) -> np.ndarray:
    """箱ぼかし2回。"""
    if r < 1:
        return a
    out = a.astype(np.float32)
    for _ in range(2):
        for axis in (0, 1):
            pad = [(r + 1, r) if k == axis else (0, 0) for k in range(out.ndim)]
            c = np.cumsum(np.pad(out, pad, mode="edge"), axis=axis)
            n = 2 * r + 1
            hi = np.take(c, np.arange(n, c.shape[axis]), axis=axis)
            lo = np.take(c, np.arange(0, c.shape[axis] - n), axis=axis)
            out = (hi - lo) / n
    return out


# ── 布 ──
def camo(c: Canvas, strength: float = 1.0) -> np.ndarray:
    """2色の迷彩の混ぜ具合。位置で決めるので、縫い目をまたいでも柄がつながる。

    表の2色に加えて、濃い小枝の形と明るい斑を detail 側に描き、4色に見せる。
    """
    if strength <= 0:
        return np.zeros_like(c.pu)
    p = c.P * np.array((1.0, 1.0, 0.74))
    warp = np.stack([value3(p * 30, 91), value3(p * 30, 92), value3(p * 30, 93)], -1) * 0.010
    big = fbm((p + warp) * 14, 31, 2)
    small = fbm((p + warp * 1.8) * 37, 37, 2)
    a = smooth(0.02, 0.05, big + small * 0.55)
    b = smooth(0.16, 0.19, fbm((p + warp) * 27, 53, 2)) * 0.5
    twig = smooth(0.25, 0.28, fbm((p + warp * 2.2) * np.array((34, 34, 22)), 77, 2))
    fleck = smooth(0.27, 0.30, fbm((p + warp) * 41, 83, 2)) * (1 - twig)
    c.shade(1 - (twig * 0.40 - fleck * 0.17) * strength)
    return np.clip(a + b * (1 - a), 0, 1) * strength


def weave(c: Canvas, pitch: float, depth: float) -> None:
    """リップストップの格子と糸目。"""
    k = math.tau / pitch
    grid = np.maximum(np.cos(c.pu * k), np.cos(c.pv * k))
    c.height += smooth(0.90, 1.0, grid) * depth
    thread = np.cos(c.pu * k * 4) * np.cos(c.pv * k * 4)
    c.height += thread * depth * 0.25
    c.shade(1 + smooth(0.90, 1.0, grid) * 0.05 + thread * 0.03)


def stitch(c: Canvas, d: np.ndarray, along: np.ndarray, gap: float = 0.0045, seam: bool = True) -> None:
    """d=0 の線に沿う縫い目。d は線からの距離(m)。"""
    if seam:
        c.height -= np.exp(-((d / 0.0016) ** 2)) * 0.0012
        c.shade(1 - np.exp(-((d / 0.0024) ** 2)) * 0.38)
    for off in (-0.005, 0.005) if seam else (0.0,):
        line = np.exp(-(((d - off) / 0.0009) ** 2)) * smooth(-0.2, 0.3, np.cos(along * math.tau / gap))
        c.height += line * 0.0006
        c.shade(1 + line * 0.28)


def folds(c: Canvas, amount: float, size: float, dir_v: float = 1.0) -> None:
    """布のしわ。尾根を歪ませ、関節の近く(opts['joints'] の pv)で深く細かくする。"""
    joints = c.opts.get("joints", ())
    near = np.zeros_like(c.pv)
    for at, width, gain in joints:
        near = np.maximum(near, np.exp(-(((c.pv - at) / width) ** 2)) * gain)
    amp = amount * (0.35 + near)
    q = c.P * np.array((1, 1, 1))
    warp = fbm(q * 9, c.seed + 3, 2)
    warp2 = fbm(q * 17, c.seed + 5, 2)
    # 手足をぐるりと回る向きのしわ。縦の周波数を高く、横を低くする
    coord = np.stack((c.P[..., 0] * 5 + warp * 0.9, c.P[..., 1] * 5 + warp2 * 0.6, c.pv / size * dir_v + warp * 1.7 + warp2 * 0.5), -1)
    ridge = 1 - np.abs(value3(coord, c.seed + 11)) * 1.9
    ridge2 = 1 - np.abs(value3(coord * np.array((1.6, 1.6, 2.1)) + 7, c.seed + 13)) * 1.9
    broad = fbm(q * 13, c.seed + 19, 2)
    h = (np.clip(ridge, -0.6, 1) * 0.62 + np.clip(ridge2, -0.6, 1) * 0.16 + broad * 0.70) * amp
    c.height += h
    # 谷は暗く、山は擦れて少し明るい
    c.shade(1 + np.clip(h / max(amount, 1e-6), -1.2, 1.2) * 0.19)
    c.rough -= np.clip(h / max(amount, 1e-6), 0, 1) * 0.04


def grime(c: Canvas, dust: float = 0.35, seed: int = 400) -> None:
    """地面に近いほど土がつき、全体に雨と汗の染みが乗る。"""
    z = c.P[..., 2]
    n = fbm(c.P * 14, seed, 3)
    low = smooth(0.62, 0.02, z + n * 0.16) * dust
    c.mix_tint(low * 0.62, (1.12, 0.98, 0.76))
    blotch = smooth(0.15, 0.62, fbm(c.P * 7.5, seed + 9, 3))
    c.shade(1 - blotch * 0.20)
    c.rough += low * 0.08


def uniform(c: Canvas) -> None:
    o = c.opts
    c.rough[:] = 0.86
    c.second = camo(c)
    weave(c, 0.0062, 0.00022)
    folds(c, o.get("fold", 0.0042), o.get("size", 0.050))
    for at in o.get("seams_u", ()):
        u = c.lo[0] + (c.hi[0] - c.lo[0]) * at
        stitch(c, c.pu - u, c.pv)
    for at in o.get("seams_v", ()):
        stitch(c, c.pv - at, c.pu)
    for hem in o.get("hems", ()):
        stitch(c, c.pv - hem, c.pu, seam=False)
        c.height += smooth(0.004, 0.0, np.abs(c.pv - hem) - 0.010) * 0.0008
    grime(c, o.get("dust", 0.55))


def nylon(c: Canvas) -> None:
    """防弾ベスト、ポーチ、背のうの厚い布。MOLLE の帯は opts['molle'] の pv の範囲に張る。"""
    o = c.opts
    c.rough[:] = 0.82
    c.second = camo(c, o.get("camo", 0.0))
    k = math.tau / 0.0024
    th = np.cos(c.pu * k) * np.cos(c.pv * k)
    c.height += th * 0.00010
    c.shade(1 + th * 0.05 + fbm(c.P * 60, c.seed, 2) * 0.05)
    c.height += fbm(c.P * 18, c.seed + 2, 2) * o.get("sag", 0.0016)
    span = o.get("molle")
    if span:
        v0, v1 = span
        pitch = 0.038
        t = (c.pv - v0) / pitch
        row = t - np.floor(t)
        inside = (c.pv > v0) & (c.pv < v1)
        band = smooth(0.10, 0.16, row) * smooth(0.80, 0.74, row) * inside
        c.height += band * 0.0022
        # 帯を縫い止めた所は沈む
        col = np.cos(c.pu * math.tau / 0.038)
        tack = smooth(0.965, 0.995, col) * band
        c.height -= tack * 0.0019
        c.shade(1 + band * 0.07 - tack * 0.20)
        lip = np.exp(-(((row - 0.80) / 0.05) ** 2)) * inside
        c.shade(1 - lip * 0.42)
        ribs = np.cos(c.pv * math.tau / 0.0028) * band
        c.height += ribs * 0.00015
    for at, kind in o.get("lines", ()):  # ふた、ファスナー、縫い目
        d = c.pv - at
        wave = fbm(c.P * 24, c.seed + 4, 1) * 0.0012
        if kind == "flap":
            c.height += smooth(0.0012, -0.0012, d + wave) * -0.0022
            c.shade(1 - np.exp(-(((d + wave + 0.0015) / 0.003) ** 2)) * 0.5)
            stitch(c, d - 0.007, c.pu, seam=False)
        elif kind == "zip":
            teeth = np.cos(c.pu * math.tau / 0.003)
            z = np.exp(-((d / 0.0026) ** 2))
            c.height += z * 0.0012 * (0.6 + 0.4 * teeth) - np.exp(-((np.abs(d) - 0.006) / 0.0015) ** 2) * 0.0009
            c.shade(1 - z * 0.45 * (0.7 + 0.3 * teeth))
            c.rough -= z * 0.3
        else:
            stitch(c, d, c.pu, seam=kind == "seam")
    # ふち取りのテープ
    wear = c.edge * smooth(-0.1, 0.5, fbm(c.P * 40, c.seed + 6, 2))
    c.shade(1 + wear * 0.30)
    grime(c, o.get("dust", 0.35))


def webbing(c: Canvas) -> None:
    """帯、ベルト、スリング。"""
    c.rough[:] = 0.78
    ribs = np.cos(c.pv * math.tau / 0.0032)
    cross = np.cos(c.pu * math.tau / 0.0016)
    c.height += ribs * 0.00016 + cross * 0.00005
    w = c.hi[0] - c.lo[0]
    c.shade(1 + ribs * 0.07 + fbm(c.P * 50, c.seed, 2) * 0.08)
    for f in (0.06, 0.44, 0.56, 0.94):
        stitch(c, c.pu - (c.lo[0] + w * f), c.pv, seam=False)
    wear = c.edge * 0.25
    c.shade(1 + wear)
    grime(c, 0.25)


def leather(c: Canvas) -> None:
    """手袋とブーツ。opts['kind'] で縫い目とつま先の擦れを変える。"""
    o = c.opts
    c.rough[:] = o.get("rough", 0.66)
    grain = fbm(c.P * 260, c.seed, 2)
    pore = fbm(c.P * 120, c.seed + 5, 2)
    c.height += grain * 0.00012 + pore * 0.0002
    crease = 1 - np.abs(fbm(c.P * np.array((20, 46, 46)), c.seed + 7, 2)) * 2.4
    c.height += np.clip(crease, 0, 1) * o.get("crease", 0.0009)
    c.shade(1 + grain * 0.06 + np.clip(crease, 0, 1) * 0.10)
    for at in o.get("seams_v", ()):
        stitch(c, c.pv - at, c.pu)
    scuff = smooth(0.1, 0.55, fbm(c.P * 34, c.seed + 9, 3)) * (0.25 + c.edge)
    c.shade(1 + scuff * 0.45)
    c.rough += scuff * 0.14
    if o.get("laces"):
        # 前面の靴ひも。正面を向いた所だけに描く
        side = np.abs(c.P[..., 0]) - 0.1085
        climb = c.P[..., 2] - c.P[..., 1] * 0.8
        front = smooth(0.15, 0.45, np.maximum(c.N[..., 1], c.N[..., 2] * (c.P[..., 1] > 0.0)))
        front = front * smooth(o["laces"], o["laces"] - 0.004, np.abs(side)) * smooth(-0.050, -0.040, climb)
        lace = np.zeros_like(side)
        for sign in (1, -1):
            t = (climb + sign * side * 0.55) / 0.022
            lace = np.maximum(lace, smooth(0.17, 0.10, np.abs(t - np.floor(t) - 0.5)))
        lace = lace * front
        c.height += lace * 0.0024 - front * 0.0008
        c.shade(1 + lace * 0.55 - front * 0.34)
    grime(c, o.get("dust", 0.9))


def sole(c: Canvas) -> None:
    c.rough[:] = 0.9
    t = np.cos(c.pu * math.tau / 0.016)
    lug = smooth(0.0, 0.3, t)
    c.height += lug * 0.0025
    c.shade(0.85 + lug * 0.2 + fbm(c.P * 50, c.seed, 2) * 0.1)
    grime(c, 1.0)


def hard(c: Canvas) -> None:
    """塗装した樹脂と金属(ヘルメット、膝当て、無線機)。角の塗装が剥げる。"""
    o = c.opts
    c.rough[:] = o.get("rough", 0.58)
    c.second = camo(c, o.get("camo", 0.0))
    speck = fbm(c.P * 330, c.seed, 2)
    c.height += speck * 0.00010 + fbm(c.P * 24, c.seed + 2, 2) * 0.0002
    c.shade(1 + speck * 0.05 + fbm(c.P * 11, c.seed + 3, 3) * 0.10)
    chip = smooth(0.30, 0.52, c.edge * 0.9 + fbm(c.P * 62, c.seed + 4, 3) * 0.42)
    c.shade(1 + chip * o.get("chip", 0.42))
    c.rough -= chip * 0.12
    c.height -= chip * 0.00025
    scratch = smooth(0.90, 0.97, 1 - np.abs(value3(c.P * np.array((20, 190, 130)), c.seed + 6)))
    scratch *= smooth(0.2, 0.5, fbm(c.P * 12, c.seed + 8, 2))
    c.shade(1 + scratch * 0.16)
    for at, *_ in o.get("lines", ()):
        d = c.pv - at
        g = np.exp(-((d / 0.0013) ** 2))
        c.height -= g * 0.0014
        c.shade(1 - g * 0.55)
    grime(c, o.get("dust", 0.3))


def helmet_cover(c: Canvas) -> None:
    """布のカバーをかぶせたヘルメット。pu / pv は頂点を中心にした平面。"""
    c.rough[:] = 0.84
    c.second = camo(c)
    weave(c, 0.0058, 0.0002)
    c.height += fbm(c.P * 21, c.seed + 2, 2) * 0.0011
    r = np.hypot(c.pu, c.pv)
    ang = np.arctan2(c.pv, c.pu)
    for a in (0.0, math.pi / 2, math.pi, -math.pi / 2):
        d = r * np.sin(ang - a)
        ahead = np.cos(ang - a) > 0
        stitch(c, np.where(ahead & (r > 0.02), d, 1.0), r)
    hem = np.exp(-(((r - c.hi[0] + 0.016) / 0.004) ** 2))
    c.height += hem * 0.0014
    c.shade(1 - np.exp(-(((r - c.hi[0] + 0.023) / 0.003) ** 2)) * 0.35)
    tab = smooth(0.0045, 0.003, np.abs(np.abs(c.pu) - 0.045)) * smooth(0.03, 0.026, np.abs(c.pv + 0.02))
    c.height += tab * 0.0018
    grime(c, 0.2)


def knit(c: Canvas) -> None:
    """目出し帽と首巻き。opts['eyes'] があれば、目の穴から肌を出す。"""
    c.rough[:] = 0.9
    x, z = np.abs(c.P[..., 0]), c.P[..., 2]
    front = (c.P[..., 1] > 0.035) * (1.0 if c.opts.get("eyes") else 0.0)
    d = np.hypot((x - 0.030) / 1.35, (z - 1.671) / 0.50) - 0.030
    hole = smooth(0.0018, -0.0018, d) * front
    k = math.tau / 0.0042
    rib = np.cos(c.pu * k) * (1 - hole)
    c.height += rib * 0.00022 + np.cos(c.pv * k * 1.3) * 0.0001 * (1 - hole)
    c.shade(1 + rib * 0.07 + fbm(c.P * 70, c.seed, 2) * 0.08)
    c.height += fbm(c.P * np.array((26, 26, 44)), c.seed + 2, 3) * c.opts.get("fold", 0.0018) * (1 - hole)
    if c.opts.get("eyes"):
        rim = np.exp(-(((d - 0.003) / 0.0028) ** 2)) * front
        c.height += rim * 0.0016 - hole * 0.001
        c.second = np.maximum(c.second, hole)
        c.shade(1 - rim * 0.18)
        # 眼窩の陰、上下のまぶた、眼
        ex, ez = (x - 0.0315) / 0.0145, (z - 1.6695) / 0.0049
        eye = smooth(1.06, 0.92, np.hypot(ex, ez)) * hole
        iris = smooth(1.05, 0.85, np.hypot((x - 0.0315) / 0.0054, (z - 1.6700) / 0.0054)) * eye
        socket = smooth(2.4, 0.9, np.hypot(ex, (z - 1.674) / 0.0125)) * hole
        lash = np.exp(-(((np.hypot(ex, ez) - 1.05) / 0.16) ** 2)) * hole * smooth(-0.6, 0.4, ez)
        brow = smooth(0.0042, 0.0022, np.abs(z - 1.6835 + np.abs(x - 0.031) * 0.10)) * smooth(0.019, 0.015, np.abs(x - 0.031)) * hole
        c.shade(1 - socket * 0.46 - hole * 0.10)
        c.mix_tint(eye, (0.98, 1.04, 1.10))
        c.mix_tint(iris, (0.10, 0.09, 0.08))
        c.shade(1 - lash * 0.7)
        c.mix_tint(brow * 0.75, (0.13, 0.11, 0.10))
        c.rough -= hole * 0.35
        c.rough -= eye * 0.35
    grime(c, 0.0)


def gun(c: Canvas) -> None:
    """銃の金属と樹脂。角は地金が出て明るく、握る所はつやが出る。"""
    o = c.opts
    c.rough[:] = o.get("rough", 0.46)
    fine = fbm(c.P * 420, c.seed, 2)
    c.height += fine * 0.00007
    c.shade(1 + fine * 0.05 + fbm(c.P * 20, c.seed + 2, 3) * 0.14)
    chip = smooth(0.34, 0.60, c.edge + fbm(c.P * 85, c.seed + 4, 2) * 0.35)
    c.shade(1 + chip * o.get("chip", 0.95))
    c.rough -= chip * 0.16
    for at, width in o.get("slots", ()):  # 放熱の溝やネジの線
        t = (c.pv - c.lo[1]) / at
        g = smooth(width, width * 0.7, np.abs(t - np.floor(t) - 0.5))
        side = smooth(0.3, 0.7, np.abs(c.N[..., 0]) if o.get("side") else np.ones_like(g))
        c.height -= g * side * 0.002
        c.shade(1 - g * side * 0.62)
    if o.get("grip"):
        d = np.cos((c.pu + c.pv) * math.tau / 0.006) * np.cos((c.pu - c.pv) * math.tau / 0.006)
        c.height += smooth(-0.1, 0.4, d) * 0.0006
        c.shade(1 + d * 0.07)
        c.rough += 0.12
    if o.get("wood"):
        ring = np.sin((c.P[..., 2] * 260 + fbm(c.P * np.array((40, 5, 60)), c.seed + 7, 2) * 7))
        c.shade(1 + ring * 0.13)
        c.rough[:] = 0.55
    grime(c, 0.0)
    c.mix_tint(smooth(0.25, 0.7, fbm(c.P * 16, c.seed + 9, 3)) * 0.18, (1.3, 1.15, 0.92))


def lens(c: Canvas) -> None:
    c.rough[:] = 0.12
    smear = fbm(c.P * 30, c.seed, 3)
    c.shade(1 + smear * 0.12)
    c.rough += smooth(0.1, 0.6, smear) * 0.16


def accent(c: Canvas) -> None:
    """所属の色を出す布。中ほどに反射の帯が1本入る。"""
    c.rough[:] = 0.74
    v = (c.pv - c.lo[1]) / (c.hi[1] - c.lo[1])
    k = math.tau / 0.0035
    c.height += np.cos(c.pu * k) * np.cos(c.pv * k) * 0.0001 + fbm(c.P * 30, c.seed, 2) * 0.0010
    c.shade(0.92 + fbm(c.P * 26, c.seed + 2, 2) * 0.12)
    c.second = smooth(0.10, 0.07, np.abs(v - 0.5))
    for at in (0.10, 0.90):
        stitch(c, c.pv - (c.lo[1] + (c.hi[1] - c.lo[1]) * at), c.pu, seam=False)
    grime(c, 0.0)


def light(c: Canvas) -> None:
    c.rough[:] = 0.4
    c.second[:] = 1


def patch(c: Canvas) -> None:
    """記章。十字と、刺しゅうのふち。"""
    c.rough[:] = 0.86
    u = (c.pu - c.lo[0]) / (c.hi[0] - c.lo[0]) - 0.5
    v = (c.pv - c.lo[1]) / (c.hi[1] - c.lo[1]) - 0.5
    cross = np.maximum(
        smooth(0.11, 0.09, np.abs(u)) * smooth(0.33, 0.31, np.abs(v)),
        smooth(0.11, 0.09, np.abs(v)) * smooth(0.33, 0.31, np.abs(u)),
    )
    edge = smooth(0.40, 0.43, np.maximum(np.abs(u), np.abs(v)))
    c.second = np.maximum(cross, edge)
    c.height += c.second * 0.0008 + np.cos(c.pu * math.tau / 0.0018) * 0.00012
    grime(c, 0.0)


PAINTERS = {
    f.__name__: f
    for f in (uniform, nylon, webbing, leather, sole, hard, helmet_cover, knit, gun, lens, accent, light, patch)
}
