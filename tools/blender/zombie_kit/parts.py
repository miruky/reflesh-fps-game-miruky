"""ゾンビの体。骨と寸法は兵士と同じで、服の違う体(VARIANTS)ごとに1つのメッシュにする。

頂点には材質の番号(zone)と、個体ごとに出し入れする部品の番号(bit、0はいつも出す)を持たせる。
"""

from __future__ import annotations

import math

import numpy as np

from soldier_kit.core import Kit, Ring, unit, vec
from soldier_kit.parts import (ARM, ELBOW, FORE, HAND_D, HAND_N, HAND_T, SHOULDER, UPPER, WRIST, ss, w_arm, w_head,
                               w_hips, w_leg, w_skirt, w_torso)

(SKIN, TOP, PANTS, BELT, HAIR, FLESH, BONE, EYE, GLOW, SHOE, WRAP, PLATE, HAT) = range(13)

# bit: 個体ごとに選ぶ部品
(ALWAYS, HAIR_A, HAIR_B, HEADGEAR, EXTRA, GORE, TATTER) = range(7)

HORDE = ("worker", "soldier", "farmer", "patient")
SPECIAL = ("bloat", "miasma", "shell", "brute")
VARIANTS = HORDE + SPECIAL


class Bit:
    """この中で作った部品に、出し入れの番号を付ける。"""

    def __init__(self, k: Kit, bit: int) -> None:
        self.k, self.bit = k, bit

    def __enter__(self) -> None:
        self.start = len(self.k.parts)

    def __exit__(self, *_a) -> None:
        for p in self.k.parts[self.start:]:
            p.bit = self.bit


def ragged(amount: float, z0: float, width: float, phase: float = 0.0, axis=None, origin=None):
    """裾や袖口を、不ぞろいに裂けた形にする。z0 の近くの輪だけを上下にずらす。"""

    def f(theta: float, _i: int, p: np.ndarray) -> np.ndarray:
        s = p[2] if axis is None else float((p - origin) @ axis)
        w = math.exp(-(((s - z0) / width) ** 2))
        if w < 0.05:
            return p
        t = math.sin(theta * 5 + phase) * 0.55 + math.sin(theta * 9 + phase * 2.3) * 0.45
        d = vec(0, 0, 1) if axis is None else axis
        return p + d * (t * amount * w)

    return f


def wrinkle(amount: float, scale: float, phase: float):
    def f(_t: float, _i: int, p: np.ndarray) -> np.ndarray:
        q = p * scale + phase
        d = vec(math.sin(q[2] * 1.9 + math.sin(q[1] * 1.3) * 1.7), math.sin(q[2] * 1.4 + math.sin(q[0] * 1.5) * 1.9 + 2.1), 0.0)
        return p + d * amount

    return f


def chain(*fs):
    def f(theta, i, p):
        for g in fs:
            p = g(theta, i, p)
        return p

    return f


# ── 頭 ──
EYE_Z, EYE_X = 1.672, 0.033


def face(theta: float, _i: int, p: np.ndarray) -> np.ndarray:
    x, y, z = p
    if y < 0.02:
        return p

    def g(cx, cz, sx, sz):
        return math.exp(-(((abs(x) - cx) / sx) ** 2) - (((z - cz) / sz) ** 2))

    out = 0.0
    out -= 0.026 * g(EYE_X, EYE_Z, 0.019, 0.015)      # 落ちくぼんだ眼窩
    out += 0.012 * g(0.030, 1.697, 0.030, 0.009)      # 眉の骨
    out += 0.022 * g(0.0, 1.642, 0.012, 0.014)        # 欠けた鼻
    out += 0.008 * g(0.0, 1.665, 0.010, 0.022)
    out += 0.007 * g(0.052, 1.645, 0.018, 0.014)      # ほお骨
    out -= 0.016 * g(0.048, 1.608, 0.020, 0.024)      # こけたほお
    out -= 0.028 * g(0.0, 1.603, 0.030, 0.014)        # 開いた口
    out += 0.009 * g(0.0, 1.622, 0.028, 0.006)
    out += 0.010 * g(0.0, 1.570, 0.026, 0.013)        # あご
    return p + vec(0, out, 0)


def head(k: Kit, jaw_drop: float = 0.010) -> None:
    def jaw(theta, i, p):
        p = face(theta, i, p)
        if p[1] > 0.0 and p[2] < 1.600:
            p = p + vec(0, -0.004, -jaw_drop * ss(1.600, 1.585, p[2]))
        return p

    k.loft("head", [Ring(vec(0, cy, z), hw, hh, 2.15) for z, hw, hh, cy in (
        (1.465, 0.050, 0.052, -0.012), (1.515, 0.045, 0.050, -0.008), (1.552, 0.046, 0.066, 0.008), (1.570, 0.054, 0.084, 0.014),
        (1.586, 0.058, 0.089, 0.014), (1.603, 0.063, 0.093, 0.012), (1.622, 0.069, 0.095, 0.010), (1.642, 0.075, 0.096, 0.008),
        (1.658, 0.078, 0.097, 0.006), (1.672, 0.079, 0.098, 0.004), (1.690, 0.080, 0.101, 0.002), (1.715, 0.083, 0.103, 0.0),
        (1.750, 0.083, 0.101, -0.004), (1.782, 0.071, 0.087, -0.006), (1.806, 0.049, 0.061, -0.008), (1.819, 0.016, 0.022, -0.008))],
        SKIN, "z_face", w_head, segs=(28, 14, 8), start=-math.pi / 2, shape=jaw, caps=(False, True),
        keep=(None, (0, 1, 3, 4, 6, 7, 9, 11, 13, 15), (0, 2, 6, 9, 12, 15)), density=1.9, sharp=55.0, island="com/head")
    # 濁って弱く光る目
    for s in (-1, 1):
        k.loft(f"eye{s}", [Ring(vec(s * EYE_X, y, EYE_Z), r, r) for y, r in ((0.062, 0.004), (0.068, 0.0095), (0.0745, 0.0095), (0.0795, 0.004))],
               EYE, "z_flat", "head", segs=(8, 6, 4), ref=vec(0, 0, 1), caps=(False, True), keep=(None, (0, 2, 3), (0, 2, 3)),
               island="com/eye", sharp=70.0)
    for s in (-1, 1):
        k.box(f"ear{s}", vec(s * 0.082, -0.004, 1.655), (0.014, 0.028, 0.048), SKIN, "z_skin", "head", n=3, bevel=0.006,
              segs=(8, 4, 4), lods=1, island="com/ear")
    # 歯
    for row, z, y in (("up", 1.6125, 0.083), ("lo", 1.5925 - jaw_drop * 0.7, 0.080)):
        for i in range(6):
            x = (i - 2.5) * 0.0096
            k.box(f"tooth{row}{i}", vec(x, y - abs(x) * x * 6 - abs(x) * 0.12, z), (0.0072, 0.006, 0.011 - abs(i - 2.5) * 0.001),
                  BONE, "z_bone", "head", n=4, bevel=0.002, segs=(4, 4, 4), lods=1, island="com/tooth")


def hair(k: Kit, long: bool) -> None:
    """まばらに抜け残った髪。"""
    def cap(s: float, t: float) -> np.ndarray:
        a = s * math.tau
        c, si = math.cos(a), math.sin(a)
        front = max(0.0, c)
        low = 1.742 if c > 0.6 else (1.585 if long else 1.648) * (1 - front) + 1.742 * front
        jag = math.sin(a * 11) * 0.018 + math.sin(a * 17 + 1) * 0.014 + math.sin(a * 5 + 2) * 0.012
        zc, rz = 1.712, 0.119
        phi = t * math.acos(max(-1.0, min(1.0, (low + jag * t - zc) / rz)))
        sp = math.sin(phi)
        flare = 1.0 + (0.16 if long else 0.0) * t * t
        return vec(0.093 * sp * si * flare, 0.112 * sp * c * flare - 0.005, zc + math.cos(phi) * rz)

    name = "hairL" if long else "hairS"
    k.sheet(name, cap, HAIR, "z_hair", w_head, grid=((20, 6), (12, 3), (8, 2)), wrap=True, polar=0, thick=0.004,
            density=0.9, island=f"com/{name}")


# ── 手足 ──
def hands(k: Kit, scale: float = 1.0) -> None:
    k.push(np.stack((HAND_D, HAND_N, HAND_T), 1) * (scale * 0.93), WRIST)
    k.box("palm", vec(0.040, 0.0, 0.0), (0.084, 0.028, 0.076), SKIN, "z_skin", "hand_r", axis="x", n=3.2, bevel=0.010,
          segs=(10, 6, 4), mirror=True, island="com/palm")
    for i, t in enumerate((0.028, 0.0095, -0.0095, -0.028)):
        reach = (0.0, 0.007, 0.002, -0.012)[i]
        pts = [vec(d, n, t * (1 + d * 2)) for d, n in ((0.074, 0.0), (0.105 + reach, 0.006), (0.126 + reach, 0.024), (0.135 + reach, 0.046))]
        k.tube(f"finger{i}", pts, [0.0115, 0.0106, 0.0090, 0.0045], SKIN, "z_skin", "hand_r", segs=(6, 4, 4),
               keep=(None, (0, 2, 3), (0, 3)), caps=(False, True), mirror=True, lods=2, island="com/finger")
    k.tube("thumb", [vec(0.018, 0.004, 0.032), vec(0.046, 0.020, 0.052), vec(0.070, 0.038, 0.056)], [0.015, 0.011, 0.005],
           SKIN, "z_skin", "hand_r", segs=(6, 4, 4), caps=(False, True), mirror=True, lods=2, island="com/finger")
    if k.lod == 2:
        k.box("mitt", vec(0.104, 0.016, 0.0), (0.056, 0.024, 0.066), SKIN, "z_skin", "hand_r", axis="x", n=3, segs=(4, 4, 4), mirror=True, island="com/palm")
    k.pop()


def droop(s: float) -> np.ndarray:
    """肩の付け根は少し下げて、胴の肩の線になじませる。"""
    return vec(-0.012, 0, -0.016) * max(0.0, 1.0 - max(0.0, s) / 0.08)


def arm_rings(a: float, b: float, thick: float, rows):
    thick *= 1.18
    return [Ring(SHOULDER + ARM * s + droop(s), ra * thick, rb * thick, 2.1) for s, ra, rb in rows if a <= s <= b]


ARM_ROWS = ((-0.055, 0.024, 0.026), (-0.020, 0.043, 0.045), (0.030, 0.050, 0.051), (0.100, 0.046, 0.047), (0.170, 0.042, 0.044),
            (0.240, 0.034, 0.035), (0.285, 0.037, 0.039), (0.330, 0.039, 0.040), (0.390, 0.035, 0.036), (0.460, 0.027, 0.028),
            (0.515, 0.022, 0.022), (0.548, 0.020, 0.016))


def arm(k: Kit, sleeve: float, thick: float = 1.0, loose: float = 1.22, cloth: int = TOP, side: int = 0, name: str = "arm") -> None:
    """sleeve は肩からの袖の長さ(0=袖なし)。その先は素肌。side は -1=左だけ 1=右だけ 0=両方"""
    mirror = side == 0

    def place(rings):
        if side == -1:
            return [Ring(r.c * vec(-1, 1, 1), r.hw, r.hh, r.n) for r in rings]
        return rings

    weights = w_arm if side != -1 else lambda p: {b[:-2] + "_l": v for b, v in w_arm(p * vec(-1, 1, 1)).items()}
    ref = vec(0, 1, 0)
    k.loft(f"{name}_skin", place(arm_rings(-0.06, 0.6, thick, ARM_ROWS)), SKIN, "z_skin", weights, segs=(12, 8, 5), ref=ref,
           start=math.pi, keep=(None, (0, 2, 4, 5, 6, 8, 10, 11), (0, 3, 5, 8, 11)), mirror=mirror, caps=(True, False),
           island="com/armskin", density=0.9, shape=wrinkle(0.0018, 52, 1.0), sharp=80.0)
    if sleeve <= 0:
        return
    rows = [r for r in ARM_ROWS if r[0] < sleeve - 0.015]
    s_end = sleeve
    last = min(ARM_ROWS, key=lambda r: abs(r[0] - sleeve))
    rows += [(s_end - 0.012, last[1], last[2]), (s_end, last[1] * 1.04, last[2] * 1.04)]
    loose = 1.0 + (loose - 1.0) * 0.6
    rings = [Ring(SHOULDER + ARM * s + droop(s), ra * thick * 1.18 * (1.02 if s < 0.06 else loose), rb * thick * 1.18 * (1.02 if s < 0.06 else loose), 2.1)
             for s, ra, rb in rows]
    n = len(rings)
    k.loft(f"{name}_sleeve", place(rings), cloth, "z_cloth", weights, segs=(12, 8, 5), ref=ref, start=math.pi, mirror=mirror,
           keep=(None, tuple(sorted({0, 2, 4, n - 3, n - 1} & set(range(n)))), tuple(sorted({0, 2, n - 1}))),
           caps=(True, False), island=f"com/sleeve{int(sleeve * 100)}", sharp=80.0,
           shape=chain(wrinkle(0.004, 44, 2.0), ragged(0.024, float(s_end), 0.012, 1.4, ARM if side != -1 else ARM * vec(-1, 1, 1),
                                                          SHOULDER if side != -1 else SHOULDER * vec(-1, 1, 1))),
           opts={"tear": 0.55})


LEG_ROWS = ((0.915, 0.088, 0.002, 0.070, 0.080), (0.850, 0.094, 0.002, 0.078, 0.086), (0.760, 0.098, 0.003, 0.068, 0.074),
            (0.660, 0.101, 0.007, 0.058, 0.064), (0.560, 0.103, 0.012, 0.048, 0.052), (0.500, 0.104, 0.014, 0.050, 0.055),
            (0.440, 0.104, 0.006, 0.047, 0.052), (0.370, 0.105, -0.006, 0.052, 0.060), (0.290, 0.106, -0.012, 0.043, 0.049),
            (0.200, 0.107, -0.012, 0.032, 0.036), (0.105, 0.108, -0.012, 0.030, 0.034), (0.070, 0.108, -0.010, 0.032, 0.036))


def legs(k: Kit, hem: float, thick: float = 1.0, loose: float = 1.16, cloth: int = PANTS, skin: bool = True) -> None:
    """hem はズボンの裾の高さ。"""
    thick *= 1.14
    if skin:
        k.loft("leg_skin", [Ring(vec(x, y, z), hw * thick, hh * thick, 2.2) for z, x, y, hw, hh in LEG_ROWS], SKIN, "z_skin",
               w_leg, segs=(11, 8, 5), start=math.pi * 0.95, keep=(None, (0, 2, 4, 5, 6, 7, 9, 10, 11), (0, 3, 5, 8, 11)),
               mirror=True, island="com/legskin", density=0.6)
    rows = [r for r in LEG_ROWS if r[0] > hem + 0.03]
    near = min(LEG_ROWS, key=lambda r: abs(r[0] - hem))
    rows += [(hem + 0.022, near[1], near[2], near[3], near[4]), (hem, near[1], near[2], near[3] * 1.04, near[4] * 1.04)]
    n = len(rows)
    k.loft("pant", [Ring(vec(x, y, z), hw * thick * loose, hh * thick * loose, 2.25) for z, x, y, hw, hh in rows], cloth, "z_cloth",
           w_leg, segs=(14, 9, 6), start=math.pi * 0.95, mirror=True,
           keep=(None, tuple(sorted({0, 1, 3, 4, 5, 6, n - 3, n - 1} & set(range(n)))), tuple(sorted({0, 2, 4, n - 1} & set(range(n))))),
           island=f"com/pant{int(hem * 100)}", shape=chain(wrinkle(0.005, 38, 2.3), ragged(0.030, hem, 0.018, 0.7)),
           opts={"tear": 0.45, "low": True, "hem": hem}, sharp=75.0)


def feet(k: Kit, kind: str) -> None:
    shoe = kind == "boot"
    zone, paint = (SHOE, "z_leather") if shoe else (SKIN, "z_skin")
    w, hgt = (1.0, 1.0) if shoe else (0.78, 0.72)
    rows = ((-0.080, 0.040, 0.030, 0.030), (-0.060, 0.050, 0.040, 0.044), (-0.020, 0.056, 0.046, 0.050), (0.040, 0.050, 0.038, 0.052),
            (0.110, 0.034, 0.030, 0.055), (0.165, 0.022, 0.022, 0.052), (0.190, 0.012, 0.012, 0.030))
    k.loft(f"{kind}", [Ring(vec(0.112 + max(0, y) * 0.08, y, z if shoe else z * 0.75), hw * w, h * hgt, 2.6) for y, z, h, hw in rows],
           zone, paint, lambda p: {"toe_r": 1.0} if p[1] > 0.12 else {"foot_r": 1.0}, segs=(12, 8, 5), ref=vec(0, 0, 1),
           start=-math.pi / 2, caps=(True, True), mirror=True, keep=(None, (0, 2, 3, 4, 6), (0, 2, 4, 6)), island=f"com/{kind}")
    if shoe:
        k.loft("shaft", [Ring(vec(0.108, -0.010, z), hw, hh, 2.1) for z, hw, hh in ((0.055, 0.044, 0.056), (0.13, 0.043, 0.050), (0.20, 0.047, 0.053))],
               SHOE, "z_leather", w_leg, segs=(12, 8, 5), mirror=True, island="com/shaft")


# ── 胴 ──
TORSO_ROWS = ((0.945, 0.140, 0.095, 0.000), (1.000, 0.132, 0.090, 0.000), (1.070, 0.120, 0.080, 0.000), (1.140, 0.126, 0.086, 0.004),
              (1.220, 0.146, 0.104, 0.006), (1.300, 0.162, 0.112, 0.002), (1.370, 0.166, 0.108, -0.006), (1.425, 0.166, 0.092, -0.010),
              (1.462, 0.138, 0.076, -0.012), (1.492, 0.086, 0.062, -0.012), (1.515, 0.050, 0.052, -0.010))


def torso(k: Kit, zone: int, paint: str, grow: float = 1.0, name: str = "torso", rows=TORSO_ROWS, opts=None, shape=None, **kw) -> None:
    k.loft(name, [Ring(vec(0, cy, z), hw * grow * 1.07, hh * grow * 1.07, 2.3) for z, hw, hh, cy in rows], zone, paint, w_torso,
           segs=(22, 12, 8), start=-math.pi / 2, shape=shape or wrinkle(0.0045, 31, 0.4),
           keep=(None, (0, 2, 4, 5, 6, 7, 8, 10), (0, 2, 5, 7, 10)), sharp=kw.pop("sharp", 80.0), opts=opts or {"tear": 0.5}, **kw)


def hips(k: Kit, zone: int = PANTS, grow: float = 1.0) -> None:
    k.loft("hips", [Ring(vec(0, -0.002, z), hw * grow, hh * grow, 2.4) for z, hw, hh in (
        (0.805, 0.050, 0.045), (0.845, 0.118, 0.078), (0.905, 0.148, 0.094), (0.970, 0.142, 0.096), (1.010, 0.132, 0.090))],
        zone, "z_cloth", w_hips, segs=(18, 11, 8), start=-math.pi / 2, keep=(None, (0, 1, 2, 4), (0, 2, 4)),
        island="com/hips", opts={"tear": 0.2})


def skirt(k: Kit, hem: float, zone: int, flare: float = 1.0, name: str = "skirt", tear: float = 0.4) -> None:
    rows = ((hem, 0.200, 0.140), (hem + 0.04, 0.188, 0.132), (0.86, 0.168, 0.116), (0.97, 0.140, 0.098), (1.04, 0.128, 0.088))
    k.loft(name, [Ring(vec(0, -0.004, z), hw * flare, hh * flare, 2.3) for z, hw, hh in rows], zone, "z_cloth", w_skirt,
           segs=(20, 12, 9), start=-math.pi / 2, shape=chain(wrinkle(0.006, 29, 3.0), ragged(0.018, hem, 0.012, 2.0)), sharp=75.0,
           keep=(None, (0, 2, 4), (0, 2, 4)), opts={"tear": tear, "low": True, "hem": hem}, island=f"com/{name}")


def flap(k: Kit, name: str, x: float, y: float, top: float, length: float, width: float, zone: int, bone="spine_01") -> None:
    """裂けて垂れた布。"""
    def f(s: float, t: float) -> np.ndarray:
        w = width * (1 - t * 0.75)
        return vec(x + (s - 0.5) * w + math.sin(t * 5) * 0.012, y + math.sin(s * 7 + t * 3) * 0.008 + t * 0.02 * (1 if y > 0 else -1),
                   top - t * length * (1 - 0.35 * abs(math.sin(s * 9))))

    for flip, tag in ((False, "a"), (True, "b")):
        k.sheet(f"{name}{tag}", f, zone, "z_cloth", bone, grid=((4, 3), (2, 2), (1, 1)), flip=flip, lods=2, island="com/flap",
                opts={"tear": 0.4})


def gore(k: Kit, x: float, y: float, z: float) -> None:
    """脇腹の傷と、のぞく肋。"""
    side = 1 if x > 0 else -1

    def patch(s: float, t: float) -> np.ndarray:
        a = s * math.tau
        r = t * (1 + 0.22 * math.sin(a * 5 + 1))
        px = x + math.cos(a) * 0.062 * r * side
        pz = z + math.sin(a) * 0.082 * r
        return vec(px, y * (1 - 0.18 * ((px - x) / 0.07) ** 2) + 0.004 * (1 - t), pz)

    k.sheet("wound", patch, FLESH, "z_flesh", w_torso, grid=((12, 3), (8, 2), (6, 1)), wrap=True, polar=0, flip=side > 0,
            island="com/wound")
    for i in range(3):
        zz = z + 0.038 - i * 0.036
        pts = [vec(x + side * dx, y + 0.004 + dy, zz - dx * 0.35) for dx, dy in ((-0.040, 0.004), (0.0, 0.010), (0.040, -0.002))]
        k.tube(f"rib{i}", pts, [0.0065, 0.0075, 0.005], BONE, "z_bone", w_torso, segs=(6, 4, 4), caps=(True, True), lods=2,
               island="com/rib")


def spike(k: Kit, name: str, base: np.ndarray, tip: np.ndarray, r: float, bone, zone: int = BONE) -> None:
    mid = base * 0.45 + tip * 0.55 + vec(0, -r * 0.3, r * 0.3)
    k.tube(name, [base, mid, tip], [r, r * 0.6, r * 0.08], zone, "z_bone", bone, segs=(7, 5, 4), caps=(False, False), island="com/spike")


def blob(k: Kit, name: str, c: np.ndarray, rx: float, ry: float, rz: float, zone: int, paint: str, bone, **kw) -> None:
    rings = [Ring(c + vec(0, 0, rz * t), rx * q, ry * q, 2.0, vec(1, 0, 0), vec(0, 1, 0)) for t, q in (
        (-0.96, 0.28), (-0.72, 0.70), (-0.28, 0.96), (0.28, 0.96), (0.72, 0.70), (0.96, 0.28))]
    kw.setdefault("segs", (12, 8, 6))
    k.loft(name, rings, zone, paint, bone, caps=(True, True), keep=(None, None, (0, 2, 3, 5)), sharp=80.0, **kw)


# ── 体ごと ──
def common(k: Kit, hair_bits: bool = True) -> None:
    head(k)
    hands(k)
    if hair_bits:
        with Bit(k, HAIR_A):
            hair(k, False)
        with Bit(k, HAIR_B):
            hair(k, True)


def worker(k: Kit) -> None:
    """作業着。"""
    common(k)
    torso(k, TOP, "z_cloth", 1.04, opts={"tear": 0.45, "zip": True, "pockets": True}, island="worker/torso")
    hips(k, PANTS, 1.03)
    legs(k, 0.17, 1.0, 1.22)
    arm(k, 0.31, side=1, name="armR")
    arm(k, 0.53, side=-1, name="armL")
    feet(k, "boot")
    k.loft("belt", [Ring(vec(0, 0, z), 0.140, 0.097, 2.4) for z in (0.985, 1.035)], BELT, "z_leather", w_hips,
           segs=(20, 12, 8), start=-math.pi / 2, island="com/belt")
    with Bit(k, HEADGEAR):
        k.loft("cap", [Ring(vec(0, -0.006, z), hw, hh, 2.1) for z, hw, hh in (
            (1.728, 0.095, 0.115), (1.760, 0.093, 0.112), (1.800, 0.072, 0.088), (1.826, 0.020, 0.026))],
            HAT, "z_cloth", w_head, segs=(18, 10, 7), start=-math.pi / 2, caps=(False, True), island="worker/cap")
        k.box("brim", vec(0, 0.130, 1.731), (0.110, 0.075, 0.012), HAT, "z_cloth", "head", n=3, bevel=0.004, segs=(12, 8, 4), island="worker/brim")
    with Bit(k, EXTRA):
        for x in (-0.085, 0.09):
            k.box(f"tool{int(x > 0)}", vec(x, 0.102, 0.955), (0.070, 0.042, 0.10), BELT, "z_leather", "pelvis", n=5, bevel=0.01,
                  segs=(8, 8, 4), island="com/pouch")
    with Bit(k, GORE):
        gore(k, 0.075, 0.108, 1.27)
    with Bit(k, TATTER):
        flap(k, "f1", -0.10, 0.100, 1.10, 0.24, 0.11, TOP)
        flap(k, "f2", 0.07, -0.108, 1.15, 0.30, 0.13, TOP)


def soldier(k: Kit) -> None:
    """兵士崩れ。裂けた胴着と、傷んだ鉄帽。"""
    common(k)
    torso(k, TOP, "z_cloth", 1.02, opts={"tear": 0.35, "camo": True}, island="soldier/torso")
    hips(k)
    legs(k, 0.16, 1.02, 1.24)
    arm(k, 0.52, side=1, name="armR")
    arm(k, 0.22, side=-1, name="armL")
    feet(k, "boot")
    skirt(k, 0.88, TOP, 0.96, "hem")

    def vest(theta, i, p):
        # 左の脇は引きちぎられている
        if p[0] < -0.08 and p[2] < 1.20:
            p = p + vec(0, 0, 0.05 + math.sin(theta * 7) * 0.02)
        return p

    k.loft("vest", [Ring(vec(0, cy, z), hw, hh, 3.2) for z, hw, hh, cy in (
        (1.075, 0.142, 0.112, 0.0), (1.16, 0.150, 0.122, 0.006), (1.28, 0.168, 0.134, 0.004), (1.38, 0.150, 0.122, -0.006), (1.43, 0.118, 0.100, -0.01))],
        BELT, "z_leather", w_torso, segs=(22, 12, 8), start=-math.pi / 2, shape=vest, island="soldier/vest", opts={"webbing": True})
    for i, x in enumerate((-0.078, 0.0, 0.078)):
        k.box(f"pouch{i}", vec(x, 0.135, 1.145), (0.062, 0.035, 0.095), BELT, "z_leather", "spine_01", n=5, bevel=0.01,
              segs=(8, 8, 4), lods=2, island="com/pouch")
    with Bit(k, HEADGEAR):
        def dome(s, t):
            a = s * math.tau
            c, si = math.cos(a), math.sin(a)
            edge = 1.708 if c > 0.3 else 1.670
            phi = t * math.acos((edge - 1.715) / 0.125)
            sp = math.sin(phi)
            return vec(0.104 * sp * si, 0.126 * sp * c - 0.004, 1.715 + math.cos(phi) * 0.125)

        k.sheet("helmet", dome, HAT, "z_metal", w_head, grid=((22, 6), (14, 4), (8, 2)), wrap=True, polar=0, thick=0.008,
                island="soldier/helmet")
    with Bit(k, EXTRA):
        k.box("pack", vec(0.01, -0.165, 1.27), (0.23, 0.10, 0.27), BELT, "z_leather", "spine_02", n=4, bevel=0.03,
              segs=(12, 8, 4), island="soldier/pack")
    with Bit(k, GORE):
        gore(k, -0.085, 0.115, 1.06)
    with Bit(k, TATTER):
        flap(k, "f1", 0.10, 0.125, 0.99, 0.22, 0.10, BELT, "pelvis")


def farmer(k: Kit) -> None:
    """和装の農民。短い着物と帯、ももひき、素足。"""
    common(k)
    torso(k, TOP, "z_cloth", 1.07, opts={"tear": 0.4, "kimono": True}, island="farmer/torso")
    hips(k)
    legs(k, 0.24, 0.96, 1.08)
    skirt(k, 0.66, TOP, 1.02, "kimono")
    arm(k, 0.0, name="arm")
    for s in (-1, 1):
        # 広い袖口
        def ring(a, ra, rb, dz):
            c = SHOULDER + ARM * a + vec(0, 0, dz)
            return Ring(c * vec(s, 1, 1), ra, rb, 2.1)

        weights = w_arm if s > 0 else lambda p: {b[:-2] + "_l": v for b, v in w_arm(p * vec(-1, 1, 1)).items()}
        k.loft(f"sode{s}", [ring(-0.06, 0.056, 0.062, 0), ring(0.06, 0.068, 0.078, -0.012), ring(0.18, 0.066, 0.100, -0.045),
                            ring(0.27, 0.062, 0.108, -0.062)], TOP, "z_cloth", weights, segs=(14, 9, 6), ref=vec(0, 1, 0),
               caps=(True, False), island="farmer/sode", opts={"tear": 0.5},
               shape=ragged(0.03, 0.27, 0.02, 1.0 + s, ARM * vec(s, 1, 1), SHOULDER * vec(s, 1, 1)))
    feet(k, "bare")
    k.loft("obi", [Ring(vec(0, 0, z), hw, hh, 2.4) for z, hw, hh in ((0.975, 0.146, 0.102), (1.01, 0.148, 0.104), (1.075, 0.132, 0.092))],
           BELT, "z_cloth", w_hips, segs=(20, 12, 8), start=-math.pi / 2, island="farmer/obi")
    for s in (-1, 1):
        flap(k, f"knot{s}", s * 0.028, 0.110, 0.99, 0.17, 0.045, BELT, "pelvis")
    with Bit(k, HEADGEAR):
        def kasa(s, t):
            a = s * math.tau
            r = 0.27 * t
            return vec(r * math.sin(a), r * math.cos(a) - 0.004, 1.870 - t * 0.108 - 0.006 * math.sin(a * 13) * t)

        for flip, tag in ((True, "top"), (False, "under")):
            k.sheet(f"kasa{tag}", kasa, HAT, "z_straw", "head", grid=((24, 3), (16, 2), (10, 1)), wrap=True, polar=0, flip=flip,
                    island="farmer/kasa", sharp=25.0)
    with Bit(k, EXTRA):
        k.box("basket", vec(0, -0.185, 1.24), (0.22, 0.13, 0.28), HAT, "z_straw", "spine_02", n=3, bevel=0.03, taper=(0.75, 1.05),
              segs=(12, 8, 6), island="farmer/basket")
    with Bit(k, GORE):
        gore(k, 0.060, 0.114, 1.30)
    with Bit(k, TATTER):
        flap(k, "f1", -0.09, -0.112, 0.98, 0.34, 0.12, TOP, "pelvis")


def patient(k: Kit) -> None:
    """病院着。痩せて、素足。"""
    common(k)
    thin = tuple((z, hw * 0.94, hh * 0.92, cy) for z, hw, hh, cy in TORSO_ROWS)
    torso(k, TOP, "z_cloth", 1.02, rows=thin, opts={"tear": 0.35, "gown": True}, island="patient/torso")
    skirt(k, 0.52, TOP, 1.02, "gown", tear=0.1)
    legs(k, 0.62, 0.86, 1.0, TOP)
    arm(k, 0.17, 0.88, 1.35)
    feet(k, "bare")
    with Bit(k, HEADGEAR):
        k.loft("bandage", [Ring(vec(0, 0.0, z), hw, hh, 2.15) for z, hw, hh in ((1.693, 0.085, 0.106), (1.715, 0.089, 0.110), (1.742, 0.087, 0.106))],
               WRAP, "z_wrap", w_head, segs=(20, 12, 8), start=-math.pi / 2, island="patient/bandage",
               shape=lambda t, i, p: p + vec(0, 0, -0.018 * math.cos(t + 0.8)))
    with Bit(k, EXTRA):
        k.loft("wrist", [Ring(SHOULDER + ARM * s, 0.030, 0.030, 2.1) for s in (0.40, 0.49)], WRAP, "z_wrap", w_arm,
               segs=(10, 8, 5), ref=vec(0, 1, 0), island="patient/wrist")
    with Bit(k, GORE):
        gore(k, -0.060, 0.102, 1.20)
    with Bit(k, TATTER):
        flap(k, "f1", 0.06, -0.105, 0.60, 0.14, 0.09, TOP, "pelvis")


def bloat(k: Kit) -> None:
    """腹が膨れ、内側が赤く光る(倒すと爆ぜる)。"""
    head(k, 0.018)
    hands(k)
    swell = ((0.93, 0.170, 0.140, 0.015), (1.00, 0.235, 0.215, 0.045), (1.08, 0.280, 0.265, 0.060), (1.17, 0.285, 0.265, 0.055),
             (1.26, 0.250, 0.215, 0.032), (1.34, 0.205, 0.155, 0.004), (1.40, 0.190, 0.120, -0.01), (1.45, 0.140, 0.092, -0.014),
             (1.50, 0.075, 0.070, -0.012), (1.52, 0.055, 0.058, -0.01))
    k.loft("belly", [Ring(vec(0, cy, z), hw, hh, 2.0) for z, hw, hh, cy in swell], SKIN, "z_bloat", w_torso, segs=(24, 14, 9),
           start=-math.pi / 2, keep=(None, (0, 1, 2, 3, 4, 5, 7, 9), (0, 2, 4, 6, 9)), shape=wrinkle(0.007, 27, 0.3), island="bloat/belly", sharp=80.0)
    for i, (x, y, z, r) in enumerate(((0.12, 0.275, 1.15, 0.062), (-0.15, 0.245, 1.05, 0.048), (-0.03, 0.305, 1.08, 0.040),
                                       (0.19, 0.17, 1.28, 0.042), (-0.20, 0.10, 1.30, 0.055), (0.24, 0.02, 1.08, 0.058),
                                       (-0.10, -0.20, 1.24, 0.060), (0.13, -0.19, 1.10, 0.050))):
        blob(k, f"pus{i}", vec(x, y, z), r, r, r, GLOW, "z_pustule", "spine_01" if z < 1.16 else "spine_02", island="com/pustule",
             segs=(10, 7, 5))
    hips(k, PANTS, 1.10)
    legs(k, 0.30, 1.04, 1.18)
    arm(k, 0.14, 1.02, 1.3)
    feet(k, "bare")
    flap(k, "f1", -0.20, 0.16, 1.42, 0.22, 0.13, TOP, "spine_02")
    flap(k, "f2", 0.17, -0.16, 1.42, 0.34, 0.17, TOP, "spine_02")


def miasma(k: Kit) -> None:
    """背に毒の袋を負う。緑に光り、煙を引く。"""
    head(k, 0.022)
    hands(k, 1.08)
    torso(k, SKIN, "z_skin", 0.98, opts={"tear": 0.0}, island="miasma/torso")
    for i, (x, y, z, r) in enumerate(((0.10, -0.17, 1.47, 0.125), (-0.13, -0.16, 1.38, 0.105), (0.02, -0.17, 1.24, 0.085),
                                       (-0.05, -0.11, 1.56, 0.072), (0.22, -0.06, 1.44, 0.068), (-0.23, -0.04, 1.46, 0.056))):
        blob(k, f"sac{i}", vec(x, y, z), r, r * 0.92, r * 1.05, GLOW, "z_sac", "spine_02", island="com/sac")
    for i, (x, z) in enumerate(((0.06, 1.33), (-0.04, 1.14), (0.12, 1.22))):
        blob(k, f"boil{i}", vec(x, 0.112, z), 0.028, 0.028, 0.028, GLOW, "z_sac", "spine_02" if z > 1.2 else "spine_01", island="com/boil",
             segs=(8, 6, 4))
    hips(k)
    legs(k, 0.34, 0.94, 1.1)
    arm(k, 0.0, 0.96)
    feet(k, "bare")
    for i, x in enumerate((-0.11, 0.0, 0.10)):
        flap(k, f"f{i}", x, 0.102, 1.00, 0.28 + 0.06 * (i % 2), 0.09, PANTS, "pelvis")
    gore(k, 0.06, 0.110, 1.07)


def shell(k: Kit) -> None:
    """前面を骨の甲で覆う(正面の弾が効きにくい)。"""
    head(k)
    hands(k, 1.05)
    torso(k, TOP, "z_cloth", 1.0, opts={"tear": 0.6}, island="shell/torso")
    hips(k)
    legs(k, 0.28, 1.04, 1.14)
    arm(k, 0.12, 1.08, 1.25)
    feet(k, "bare")

    def plate(name, z0, z1, half, bulge, bone, y0):
        def f(s, t):
            u = s * 2 - 1
            z = z0 + (z1 - z0) * t - 0.028 * u * u * (1 - t * 2)
            w = half * (0.80 + 0.28 * t)
            return vec(u * w, y0 + bulge * (1 - u * u) - 0.05 * u * u + 0.012 * math.sin(t * math.pi), z + 0.008 * math.sin(s * 23))

        k.sheet(name, f, PLATE, "z_plate", bone, grid=((8, 3), (6, 2), (3, 1)), thick=0.018, island=f"shell/{name}", flip=True, sharp=50.0)

    plate("chest", 1.255, 1.455, 0.200, 0.065, "spine_02", 0.105)
    plate("rib", 1.135, 1.250, 0.165, 0.055, "spine_01", 0.095)
    plate("belly", 1.020, 1.130, 0.135, 0.045, "spine_01", 0.090)
    plate("groin", 0.865, 1.005, 0.095, 0.040, "pelvis", 0.100)
    # 額の骨の面。目の上と、ほおの脇
    def brow(s, t):
        a = (s - 0.5) * 2.3
        return vec(0.096 * math.sin(a), 0.108 * math.cos(a) + 0.002, 1.690 + t * 0.118 * math.cos(a * 0.55) - 0.01 * math.sin(s * 19) * t)

    k.sheet("brow", brow, PLATE, "z_plate", "head", grid=((10, 3), (6, 2), (4, 1)), thick=0.010, flip=True, island="shell/brow")
    for s in (-1, 1):
        k.box(f"cheek{s}", vec(s * 0.068, 0.070, 1.628), (0.026, 0.040, 0.085), PLATE, "z_plate", "head", n=3, bevel=0.01,
              segs=(8, 6, 4), island="shell/cheek")
        c = SHOULDER * vec(s, 1, 1)
        blob(k, f"pauldron{s}", c + vec(s * 0.035, 0.005, 0.030), 0.115, 0.105, 0.075, PLATE, "z_plate",
             "upper_arm_r" if s > 0 else "upper_arm_l", island="shell/pauldron")
        spike(k, f"horn{s}", c + vec(s * 0.05, 0.0, 0.07), c + vec(s * 0.17, -0.03, 0.22), 0.040, "upper_arm_r" if s > 0 else "upper_arm_l")
        spike(k, f"horn2{s}", c + vec(s * 0.11, 0.0, 0.04), c + vec(s * 0.26, -0.01, 0.10), 0.030, "upper_arm_r" if s > 0 else "upper_arm_l")
        k.box(f"greave{s}", vec(s * 0.106, 0.052, 0.31), (0.092, 0.040, 0.30), PLATE, "z_plate", "shin_r" if s > 0 else "shin_l",
              n=3, bevel=0.015, taper=(0.7, 1.05), segs=(8, 8, 4), island="shell/greave")
        k.box(f"knee{s}", vec(s * 0.104, 0.082, 0.50), (0.085, 0.045, 0.085), PLATE, "z_plate", "shin_r" if s > 0 else "shin_l",
              n=2.4, bevel=0.015, segs=(8, 8, 4), island="shell/knee")


def brute(k: Kit) -> None:
    """巨躯。肩と腕が異様に太く、背に骨が突き出る。"""
    k.push(np.diag((0.90, 0.92, 0.93)), vec(0, 0.050, 0.118))
    head(k, 0.016)
    k.pop()
    rows = ((0.945, 0.160, 0.110, 0.0), (1.00, 0.158, 0.112, 0.0), (1.07, 0.160, 0.118, 0.006), (1.14, 0.185, 0.132, 0.008),
            (1.23, 0.240, 0.160, 0.006), (1.33, 0.290, 0.178, -0.006), (1.42, 0.290, 0.170, -0.022), (1.49, 0.235, 0.138, -0.030),
            (1.545, 0.150, 0.104, -0.022), (1.575, 0.080, 0.076, -0.006))
    torso(k, SKIN, "z_skin", 1.0, rows=rows, opts={"tear": 0.0}, island="brute/torso", shape=wrinkle(0.007, 24, 1.7))
    hips(k, PANTS, 1.18)
    legs(k, 0.33, 1.32, 1.10)
    for s in (-1, 1):
        rows_a = ((-0.07, 0.085, 0.090), (0.0, 0.118, 0.120), (0.09, 0.098, 0.100), (0.18, 0.080, 0.084), (0.275, 0.062, 0.064),
                  (0.36, 0.086, 0.088), (0.44, 0.082, 0.084), (0.52, 0.052, 0.050), (0.56, 0.038, 0.032))
        weights = w_arm if s > 0 else lambda p: {b[:-2] + "_l": v for b, v in w_arm(p * vec(-1, 1, 1)).items()}
        k.loft(f"bigarm{s}", [Ring((SHOULDER + ARM * a) * vec(s, 1, 1) + vec(s * 0.055 * (1 - ss(0.2, 0.5, a)), 0, 0), ra, rb, 2.1)
                              for a, ra, rb in rows_a], SKIN, "z_skin", weights, segs=(14, 10, 6), ref=vec(0, 1, 0), caps=(True, False),
               keep=(None, None, (0, 1, 3, 4, 5, 7, 8)), island="brute/arm", shape=wrinkle(0.005, 35, 2.0))
    hands(k, 1.55)
    feet(k, "bare")
    for i, (x, y, z, tx, ty, tz, r) in enumerate((
            (0.10, -0.17, 1.45, 0.20, -0.36, 1.68, 0.045), (-0.11, -0.17, 1.40, -0.24, -0.38, 1.56, 0.050),
            (0.02, -0.18, 1.30, 0.04, -0.40, 1.40, 0.040), (0.25, -0.08, 1.47, 0.44, -0.16, 1.68, 0.038),
            (-0.25, -0.08, 1.47, -0.42, -0.13, 1.70, 0.044), (0.0, -0.15, 1.18, 0.0, -0.30, 1.20, 0.030))):
        spike(k, f"spur{i}", vec(x, y, z), vec(tx, ty, tz), r, "spine_02")
    for s in (-1, 1):
        flap(k, f"f{s}", s * 0.10, 0.125, 1.02, 0.38, 0.14, PANTS, "pelvis")
    k.loft("chain", [Ring(vec(0, 0, z), 0.178, 0.132, 2.4) for z in (1.00, 1.055)], BELT, "z_leather", w_hips, segs=(20, 12, 8),
           start=-math.pi / 2, island="com/belt")
    # 裂け目の光(主だけが出す)
    with Bit(k, EXTRA):
        for i, pts in enumerate((((-0.14, 1.40), (-0.04, 1.33), (-0.07, 1.25)), ((-0.04, 1.33), (0.07, 1.30), (0.12, 1.19)),
                                 ((0.07, 1.30), (0.16, 1.40), (0.14, 1.46)), ((-0.07, 1.25), (0.0, 1.16), (-0.02, 1.07)))):
            line = [vec(x, 0.178 if z > 1.22 else 0.135 + (z - 1.07) * 0.28, z) for x, z in pts]
            k.tube(f"crack{i}", line, [0.007, 0.016, 0.005], GLOW, "z_flat", w_torso, segs=(5, 4, 4), island="com/crack", lods=2)
    with Bit(k, GORE):
        gore(k, 0.11, 0.150, 1.12)


def build(k: Kit, module: str) -> None:
    k.module = module
    globals()[module](k)
