"""ゾンビの絵。色の絵は detail(表の色に掛ける)、mask は R=乾いた血 G=裂けて下の肌が見える所 B=陰。"""

from __future__ import annotations

import math

import numpy as np

from soldier_kit.paint import Canvas, PAINTERS, fbm, folds, smooth, stitch, value3, weave


def blood(c: Canvas, amount: float, seed: int = 700) -> None:
    """乾いた血の染みと、下へ垂れた跡。c.rough を血の量として使う。"""
    q = c.P
    warp = np.stack([value3(q * 19, seed + k) for k in range(3)], -1) * 0.022
    big = fbm((q + warp) * 7.3, seed + 3, 3)
    splat = smooth(0.24 - amount * 0.16, 0.36 - amount * 0.16, big)
    drip = smooth(0.34, 0.52, fbm((q + warp) * np.array((38.0, 38.0, 5.0)), seed + 7, 2)) * smooth(-0.15, 0.25, big)
    dots = smooth(0.52, 0.66, fbm(q * 55, seed + 11, 2)) * smooth(-0.1, 0.3, big)
    c.rough[:] = np.clip(np.maximum.reduce([splat * (0.72 + fbm(q * 31, seed + 13, 2) * 0.35), drip * 0.8, dots]), 0, 1)


def dirt(c: Canvas, dust: float) -> None:
    z = c.P[..., 2]
    low = smooth(0.75, 0.02, z + fbm(c.P * 11, 400, 3) * 0.22) * dust
    c.mix_tint(low * 0.70, (0.74, 0.58, 0.40))
    grime = smooth(0.05, 0.55, fbm(c.P * 6.2, 411, 3))
    c.mix_tint(grime * 0.45, (0.55, 0.47, 0.36))


def z_skin(c: Canvas) -> None:
    p = c.P
    warp = np.stack([value3(p * 12, 60 + k) for k in range(3)], -1) * 0.03
    mott = fbm((p + warp) * 22, 63, 3)
    c.shade(1 + mott * 0.22 + fbm(p * 120, 64, 2) * 0.08)
    # 浮いた血管
    vein = 1 - np.abs(value3((p + warp) * 34, 65))
    vein = smooth(0.86, 0.98, vein) * smooth(-0.1, 0.3, fbm(p * 9, 66, 2))
    c.mix_tint(vein * 0.55, (0.42, 0.40, 0.55))
    # あざと腐り
    bruise = smooth(0.14, 0.42, fbm((p + warp) * 10, 67, 3))
    c.mix_tint(bruise * 0.62, (0.62, 0.40, 0.52))
    rot = smooth(0.24, 0.40, fbm((p + warp) * 15, 68, 3))
    c.mix_tint(rot * 0.7, (0.50, 0.56, 0.30))
    c.height += mott * 0.0012 - vein * 0.0004 + fbm(p * 260, 69, 2) * 0.00018 - rot * 0.001
    c.second = smooth(0.46, 0.55, fbm((p + warp) * 19, 70, 3))  # 開いた傷
    c.mix_tint(c.second * 0.9, (0.45, 0.10, 0.07))
    c.height -= c.second * 0.002
    dirt(c, 0.5)
    blood(c, 0.35, 720)
    c.second = np.zeros_like(c.second)


def z_face(c: Canvas) -> None:
    z_skin(c)
    x, y, z = c.P[..., 0], c.P[..., 1], c.P[..., 2]
    front = smooth(0.03, 0.06, y)

    def spot(cx, cz, sx, sz):
        return np.exp(-(((np.abs(x) - cx) / sx) ** 4) - (((z - cz) / sz) ** 4)) * front

    c.mix_tint(spot(0.033, 1.671, 0.024, 0.018) * 0.88, (0.16, 0.08, 0.09))   # 眼窩
    c.mix_tint(spot(0.0, 1.637, 0.012, 0.007) * 0.9, (0.14, 0.05, 0.05))      # 鼻の穴
    mouth = spot(0.0, 1.603, 0.033, 0.017)
    c.mix_tint(mouth * 0.96, (0.10, 0.025, 0.02))
    lip = spot(0.0, 1.603, 0.044, 0.027) * (1 - mouth)
    c.mix_tint(lip * 0.65, (0.50, 0.18, 0.15))
    # あごから喉へ垂れた血
    chin = front * smooth(1.60, 1.575, z) * smooth(1.46, 1.54, z) * np.exp(-((x / 0.045) ** 2))
    chin *= smooth(-0.35, 0.15, fbm(c.P * np.array((70.0, 70.0, 12.0)), 91, 2))
    c.rough[:] = np.maximum(c.rough, chin)
    c.shade(1 - spot(0.047, 1.608, 0.022, 0.026) * 0.35)
    # 抜けた髪の根。細かいまだらは脳のように見えるので、なだらかに沈める
    scalp = smooth(1.715, 1.765, z - front * 0.012)
    c.mix_tint(scalp * 0.6, (0.36, 0.32, 0.29))
    c.height *= 1 - scalp * 0.75


def z_cloth(c: Canvas) -> None:
    o = c.opts
    p = c.P
    weave(c, 0.0065, 0.00020)
    folds(c, 0.0052, 0.052)
    c.shade(1 + fbm(p * 33, 81, 3) * 0.16)
    if o.get("camo"):
        a = smooth(0.0, 0.05, fbm(p * 15, 31, 2) + fbm(p * 39, 37, 2) * 0.5)
        c.mix_tint(a * 0.55, (0.48, 0.52, 0.34))
        c.mix_tint(smooth(0.18, 0.22, fbm(p * 27, 53, 2)) * 0.5, (0.30, 0.22, 0.14))
    if o.get("zip") or o.get("kimono") or o.get("gown"):
        front = smooth(0.02, 0.05, p[..., 1])
        if o.get("kimono"):
            # 打ち合わせの襟
            d = np.abs(np.abs(p[..., 0] - (p[..., 2] - 1.25) * 0.05) - np.clip((p[..., 2] - 1.08) * 0.20, 0.0, 0.08))
            collar = smooth(0.022, 0.016, d) * front * smooth(1.05, 1.10, p[..., 2])
            c.mix_tint(collar * 0.8, (0.42, 0.38, 0.34))
            c.height += collar * 0.002
            stripe = smooth(0.86, 0.97, np.cos(c.pu * math.tau / 0.034))
            c.shade(1 - stripe * 0.30)
        if o.get("zip"):
            stitch(c, p[..., 0] + (1 - front) * 1.0, p[..., 2])
            for x0, z0 in ((-0.082, 1.33), (0.082, 1.33)):
                bx = smooth(0.046, 0.042, np.abs(p[..., 0] - x0)) * smooth(0.046, 0.042, np.abs(p[..., 2] - z0)) * front
                c.shade(1 - bx * 0.14)
                c.height += bx * 0.002
            band = smooth(0.017, 0.012, np.abs(p[..., 2] - 1.215))
            c.mix_tint(band * 0.8, (1.35, 1.30, 0.95))
        if o.get("gown"):
            dots = smooth(0.80, 0.95, np.cos(c.pu * math.tau / 0.030) * np.cos(c.pv * math.tau / 0.030))
            c.mix_tint(dots * 0.55, (0.55, 0.68, 0.80))
    if "hem" in o:
        # 裾の縁は折り返しの陰と汚れで締める
        edge = smooth(o["hem"] + 0.075, o["hem"] + 0.008, p[..., 2])
        c.shade(1 - edge * 0.42)
        c.height += smooth(0.012, 0.004, np.abs(p[..., 2] - o["hem"] - 0.022)) * 0.0012
    dirt(c, 0.85 if o.get("low") else 0.5)
    # 裂け目。穴の中は下の肌、ふちはほつれて暗い
    tear = o.get("tear", 0.0)
    if tear > 0:
        warp = np.stack([value3(p * 40, 130 + k) for k in range(3)], -1) * 0.012
        n = fbm((p + warp) * np.array((13.0, 13.0, 8.0)), 131 + c.seed % 5, 3)
        level = 0.47 - tear * 0.20
        hole = smooth(level, level + 0.025, n)
        rim = smooth(level - 0.07, level, n) * (1 - hole)
        c.shade(1 - rim * 0.45)
        c.height += rim * 0.0012 - hole * 0.0028
        inner = fbm(p * 45, 133, 2)
        c.detail = c.detail * (1 - hole[..., None]) + (0.86 + inner * 0.30)[..., None] * np.stack(
            (np.ones_like(n), 1 - smooth(0.0, 0.3, inner) * 0.35, 1 - smooth(0.0, 0.3, inner) * 0.35), -1) * hole[..., None]
        c.second = hole
    blood(c, o.get("blood", 0.45), 700 + c.seed % 7)


def z_leather(c: Canvas) -> None:
    c.shade(1 + fbm(c.P * 38, 141, 3) * 0.22)
    c.height += fbm(c.P * 190, 142, 2) * 0.0005
    folds(c, 0.0020, 0.035)
    if c.opts.get("webbing"):
        k = math.tau / 0.044
        row = smooth(0.80, 0.96, np.cos(c.pv * k))
        c.shade(1 - row * 0.28)
        c.height += row * 0.0016
        c.height += smooth(0.93, 1.0, np.cos(c.pu * math.tau / 0.036)) * 0.001
    c.mix_tint(c.edge * 0.4, (1.4, 1.3, 1.1))
    dirt(c, 0.9)
    blood(c, 0.25, 731)


def z_hair(c: Canvas) -> None:
    x, y, z = c.P[..., 0], c.P[..., 1], c.P[..., 2]
    strands = value3(np.stack((x * 260, y * 260, z * 14), -1), 151)
    c.shade(0.88 + strands * 0.55 + fbm(c.P * 30, 152, 2) * 0.16)
    c.height += strands * 0.0016
    wobble = value3(c.P * 55, 154)
    # 分け目、抜けた所、後退したはえぎわ。どれも下の地肌を見せる
    parting = smooth(0.009, 0.003, np.abs(x - 0.028 + wobble * 0.006)) * smooth(1.765, 1.795, z)
    bald = smooth(0.24, 0.36, fbm(c.P * 14, 153, 2) + wobble * 0.08)
    front = smooth(0.035, 0.075, y)
    line = smooth(1.784, 1.752, z - value3(c.P * np.array((120.0, 120.0, 40.0)), 155) * 0.016) * front
    c.second = np.maximum.reduce([parting, bald, line * 0.9])
    c.rough[:] = 0


def z_flesh(c: Canvas) -> None:
    fiber = value3(np.stack((c.P[..., 0] * 60, c.P[..., 1] * 60, c.P[..., 2] * 230), -1), 161)
    n = fbm(c.P * 40, 162, 3)
    c.shade(1 + fiber * 0.35 + n * 0.35)
    c.mix_tint(smooth(0.15, 0.45, n) * 0.6, (0.40, 0.12, 0.10))
    c.height += fiber * 0.0012 + n * 0.002
    c.rough[:] = smooth(0.0, 0.5, fbm(c.P * 28, 163, 2)) * 0.6


def z_bone(c: Canvas) -> None:
    n = fbm(c.P * 55, 171, 3)
    c.shade(1 + n * 0.28)
    c.mix_tint(smooth(0.1, 0.45, fbm(c.P * 24, 172, 3)) * 0.6, (0.55, 0.38, 0.22))
    c.height += n * 0.0008
    c.rough[:] = smooth(0.2, 0.5, fbm(c.P * 19, 173, 3)) * 0.8


def z_plate(c: Canvas) -> None:
    z_bone(c)
    crack = smooth(0.90, 0.99, 1 - np.abs(value3(c.P * 26, 175)))
    c.shade(1 - crack * 0.55)
    c.height -= crack * 0.0016
    ridge = 0.5 + 0.5 * np.cos(c.P[..., 2] * math.tau / 0.045 + value3(c.P * 14, 176) * 2)
    c.shade(0.88 + ridge * 0.18)
    c.height += ridge * 0.0014
    c.mix_tint(c.edge * 0.5, (1.25, 1.2, 1.05))
    blood(c, 0.15, 777)


def z_wrap(c: Canvas) -> None:
    band = np.cos(c.P[..., 2] * math.tau / 0.017 + c.P[..., 0] * 40)
    c.shade(1 + band * 0.10 + fbm(c.P * 60, 181, 2) * 0.16)
    c.height += band * 0.0007
    c.shade(0.72)
    dirt(c, 0.6)
    blood(c, 0.6, 741)


def z_straw(c: Canvas) -> None:
    a = value3(np.stack((c.pu * 220, c.pv * 24, c.pv * 0), -1), 191)
    ring = np.cos(np.hypot(c.pu, c.pv) * math.tau / 0.028)
    c.shade(1 + a * 0.35 + ring * 0.14 + fbm(c.P * 16, 192, 3) * 0.3)
    c.height += a * 0.0008 + ring * 0.001
    c.rough[:] = 0


def z_metal(c: Canvas) -> None:
    c.shade(1 + fbm(c.P * 30, 201, 3) * 0.18)
    rust = smooth(0.18, 0.34, fbm(c.P * 24, 202, 3))
    c.mix_tint(rust * 0.75, (1.5, 0.72, 0.36))
    c.height += fbm(c.P * 140, 203, 2) * 0.0003 - rust * 0.0006
    c.mix_tint(c.edge * 0.6, (1.7, 1.65, 1.55))
    blood(c, 0.25, 751)


def z_pustule(c: Canvas) -> None:
    n = fbm(c.P * 48, 211, 3)
    c.shade(0.85 + n * 0.55)
    c.mix_tint(smooth(0.80, 0.97, 1 - np.abs(value3(c.P * 40, 212))) * 0.8, (0.30, 0.05, 0.03))
    c.height += n * 0.002
    c.rough[:] = 0


def z_sac(c: Canvas) -> None:
    z_pustule(c)
    c.shade(1 - smooth(0.1, 0.4, fbm(c.P * 22, 213, 2)) * 0.45)


def z_bloat(c: Canvas) -> None:
    z_skin(c)
    # 張った腹の、赤黒く透けた筋
    vein = smooth(0.88, 0.98, 1 - np.abs(value3(c.P * 17 + np.stack([value3(c.P * 9, 220 + k) for k in range(3)], -1) * 0.6, 223)))
    low = smooth(1.40, 1.22, c.P[..., 2])
    c.mix_tint(vein * low * 0.85, (0.80, 0.16, 0.10))
    c.height += vein * low * 0.0012


def z_flat(c: Canvas) -> None:
    c.rough[:] = 0


PAINTERS.update({f.__name__: f for f in (z_skin, z_face, z_cloth, z_leather, z_hair, z_flesh, z_bone, z_plate, z_wrap,
                                         z_straw, z_metal, z_pustule, z_sac, z_bloat, z_flat)})
