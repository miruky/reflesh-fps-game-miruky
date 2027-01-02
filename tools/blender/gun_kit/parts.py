"""どの銃にも出てくる部品。寸法は実物の約1.2倍(手の大きさに合わせてある)。"""

from __future__ import annotations

import math
from typing import Sequence

from .core import (
    Gun, Solid, beam, box, chamf, circle, lathe, limb, obround, pin, plate, post, rod, rrect, sect, slotx, sloty, span, tube_path,
)

BORE = 0.012


def rail(g: Gun, z0: float, z1: float, y: float, mat: str = "alu2", x: float = 0.0, roll: float = 0.0, k: float = 1.0, foot: float = 0.0) -> None:
    """ピカティニー。y は歯の上の面。roll は銃身を中心に回す角度(度)。foot は下へ伸ばす台の高さ"""
    def put(s: Solid) -> Solid:
        s = s.move(x, y, 0)
        return s.turn(rz=roll, at=(0, BORE, 0)) if roll else s
    f, b = min(z0, z1), max(z0, z1)
    g.add(put(sect([(-0.0092 * k, -0.0092 * k - foot), (0.0092 * k, -0.0092 * k - foot), (0.0092 * k, -0.0052 * k), (-0.0092 * k, -0.0052 * k)], f, b)), mat, 0.0007, reach=0.03)
    pitch = 0.0118 * k
    n = max(2, round((b - f) / pitch))
    step = (b - f) / n
    tooth = [(-0.0098, -0.0074), (0.0098, -0.0074), (0.0128, -0.0044), (0.0128, -0.0024), (0.0104, 0), (-0.0104, 0), (-0.0128, -0.0024), (-0.0128, -0.0044)]
    if roll:
        # 横と下のレールは遠くて小さいので、歯の角を減らす
        tooth = [(-0.0098, -0.0074), (0.0098, -0.0074), (0.0128, -0.0034), (0.0100, 0), (-0.0100, 0), (-0.0128, -0.0034)]
    under = abs(abs(roll) - 180) < 1
    tooth = [(a * k, c * k) for a, c in tooth]
    for i in range(n):
        c = f + (i + 0.5) * step
        g.add(put(sect(tooth, c - step * 0.28, c + step * 0.28)), mat, 0.0 if under else 0.0005, reach=0.05)


def screw(g: Gun, side: int, x: float, y: float, z: float, r: float = 0.0042, mat: str = "steel", hexed: bool = True) -> None:
    """側面のねじ。x は面の位置"""
    x0, x1 = x - side * 0.001, x + side * 0.0014
    cut = [pin(r * 0.52, x + side * 0.0004, x + side * 0.004, y, z, 6)] if hexed else [box(0.004, r * 1.9, r * 0.32, x + side * 0.0024, y, z).turn(rx=(z * 9000) % 180, at=(0, y, z))]
    g.add(pin(r, min(x0, x1), max(x0, x1), y, z, 12), mat, 0.0005, cut=cut, reach=1)


def pins(g: Gun, half: float, spots: Sequence[Sequence[float]], mat: str = "steel", out: float = 0.0012) -> None:
    """左右に抜けるピン。spots = (z, y, 半径)"""
    for z, y, r in spots:
        g.add(pin(r, -half - out, half + out, y, z, 12), mat, 0.0005, reach=1)


def trigger(g: Gun, mat: str = "alu", z: float = 0.0, w: float = 0.015, blade: str = "steel", guard: bool = True) -> None:
    """引き金と用心金。引き金の先は (z=0.035, y=-0.06)"""
    if guard:
        outer = [(-0.014, -0.040), (-0.014, -0.058), (-0.004, -0.0735), (0.010, -0.0775), (0.046, -0.0775), (0.058, -0.070), (0.064, -0.056), (0.064, -0.040)]
        inner = [(-0.009, -0.030), (-0.009, -0.0565), (-0.001, -0.0690), (0.011, -0.0725), (0.045, -0.0725), (0.054, -0.066), (0.059, -0.054), (0.059, -0.030)]
        g.add(plate([(a + z, b) for a, b in outer], w), mat, 0.0014, seg=2, cut=[plate([(a + z, b) for a, b in inner], 0.1)])
    g.add(plate([(a + z, b) for a, b in [(0.040, -0.034), (0.037, -0.046), (0.0315, -0.056), (0.0255, -0.0635), (0.030, -0.0645), (0.0385, -0.0575), (0.0450, -0.046), (0.0475, -0.034)]], 0.0078), blade, 0.0016, seg=2)


def grip_ar(g: Gun, mat: str = "poly", lean: float = 1.0, w: float = 0.040, style: str = "modern") -> None:
    """後ろへ傾いた握り。右手の掌は (y=-0.112, z=0.092) のあたり"""
    rows = [
        (-0.028, 0.050, 0.120, w - 0.008, 4.0), (-0.046, 0.052, 0.116, w - 0.005, 3.6), (-0.060, 0.0535, 0.108, w - 0.003), (-0.072, 0.0545, 0.1085, w - 0.001),
        (-0.088, 0.0585, 0.1145, w), (-0.106, 0.0640, 0.1225, w + 0.0008), (-0.126, 0.0705, 0.1310, w + 0.0006), (-0.146, 0.0770, 0.1390, w),
        (-0.160, 0.0815, 0.1455, w - 0.001), (-0.168, 0.0850, 0.1475, w - 0.004),
    ]
    g.add(limb(rows, 18, 2.9), mat, 0.0, angle=60)
    if style == "modern":
        # 後ろの滑り止めの畝と、側面の張り板
        for i in range(7):
            y = -0.078 - i * 0.0108
            zb = 0.1105 + (-0.078 - y) * 0.42
            g.add(box(w * 0.62, 0.0052, 0.0052, 0, y, zb), mat, 0.0013, reach=1)
        side = [(0.067, -0.078), (0.099, -0.078), (0.120, -0.139), (0.088, -0.146)]
        g.add(plate(side, 0.0022, -w / 2 - 0.0002), "rubber", 0.0009, mirror=True)
        for k in range(5):
            y = -0.088 - k * 0.0112
            g.add(box(0.0016, 0.0030, 0.026, -w / 2 - 0.0014, y, 0.0835 - (y + 0.088) * 0.36), mat, 0.0006, mirror=True, reach=1)
    g.add(beam([(0.085, -0.1725, -0.1655, w - 0.005, 5), (0.148, -0.1725, -0.1655, w - 0.005, 5)], 14), "rubber", 0.0, angle=60)


def _bent(top: float, bottom: float, bend: float):
    return lambda y: -bend * ((top - y) / (top - bottom)) ** 2


def mag_box(
    g: Gun, z: float, depth: float = 0.072, w: float = 0.029, top: float = -0.020, bottom: float = -0.200, bend: float = 0.040,
    mat: str = "poly2", style: str = "poly", lean: float = 0.0, floor: str | None = None,
) -> None:
    """着脱弾倉。z は口の中心。下へ行くほど bend だけ前へ曲がる"""
    f = _bent(top, bottom, bend)
    shift = lambda y: f(y) + (top - y) * math.tan(math.radians(lean))
    ys = [top + (bottom + 0.010 - top) * t / 8 for t in range(9)]

    def strip(a: float, b: float, y0: float = 1, y1: float = -1) -> list[tuple[float, float]]:
        rows = [min(max(y, y1), y0) for y in ys]
        rows = sorted(set(round(y, 5) for y in rows), reverse=True)
        return [(z + a + shift(y), y) for y in rows] + [(z + b + shift(y), y) for y in reversed(rows)]
    with g.on("vm:magazine"):
        d = depth / 2
        body = plate(strip(-d, d), w)
        g.add(body, mat, 0.0032 if style != "steel" else 0.0024, seg=2)
        if style == "poly":
            # 前後の帯、側面の斜めの滑り止め、残弾の窓
            g.add(plate(strip(-d - 0.0016, -d + 0.011, -0.055), w * 0.74), mat, 0.0014)
            for i in range(8):
                y = top - 0.046 - i * 0.0155
                if y < bottom + 0.028:
                    break
                g.add(plate([(z - d * 0.62 + shift(y), y), (z + d * 0.30 + shift(y), y + 0.005), (z + d * 0.30 + shift(y), y + 0.0118), (z - d * 0.62 + shift(y), y + 0.0068)], w + 0.0026), mat, 0.0009, reach=0.03)
            g.add(plate(strip(d * 0.50, d * 0.66, -0.060, bottom + 0.03), w + 0.0006), "dark", 0.0003)
        elif style == "steel":
            for a in (-0.28, 0.16):
                g.add(plate(strip(depth * a - 0.0048, depth * a + 0.0048, top - 0.04, bottom + 0.022), w + 0.0036), mat, 0.0016)
            g.add(plate(strip(-d - 0.001, -d + 0.004, top - 0.03), w * 0.5), mat, 0.0012)
        elif style == "ak":
            g.add(plate(strip(-d - 0.0030, -d + 0.006, top - 0.03, bottom + 0.02), w * 0.52), mat, 0.0014)
            g.add(plate(strip(d - 0.006, d + 0.0026, top - 0.03, bottom + 0.02), w * 0.62), mat, 0.0014)
            for i in range(6):
                y = top - 0.05 - i * 0.0185
                if y < bottom + 0.03:
                    break
                g.add(box(w + 0.0032, 0.0062, depth * 0.66, 0, y, z + shift(y)).turn(rx=-math.degrees(math.atan(2 * bend * (top - y) / (top - bottom) ** 2)), at=(0, y, z + shift(y))), mat, 0.0016, reach=0.03)
        elif style == "clear":
            for i in range(7):
                y = top - 0.045 - i * 0.017
                if y < bottom + 0.03:
                    break
                g.add(pin(0.0052, -w / 2 - 0.0004, w / 2 + 0.0004, y, z + shift(y) - d * 0.1, 10), "brass", 0.0004, reach=1)
        tilt = math.degrees(math.atan(2 * bend / (top - bottom))) + lean
        g.add(box(w + 0.0075, 0.0135, depth + 0.0100, 0, 0, 0).turn(rx=-tilt).move(0, bottom + 0.0045, z + shift(bottom)), floor or ("rubber" if style == "poly" else mat), 0.0028, seg=2)


def barrel(g: Gun, z0: float, z1: float, r: float = 0.0098, mat: str = "barrel", y: float = BORE, steps: Sequence[tuple[float, float]] = (), seg: int = 18, hollow: bool = True) -> None:
    """銃身。z0 が根元、z1 が銃口。steps = (z, 半径) で太さを変える"""
    prof = [(r, z0)]
    last = r
    for z, q in steps:
        prof += [(last, z + 0.0006), (q, z - 0.0006)]
        last = q
    prof += [(last, z1 + 0.0012), (last - 0.0012, z1)]
    if hollow:
        prof += [(0.0052, z1), (0.0048, z1 + 0.03), (0, z1 + 0.03)]
    g.add(lathe(prof, 0, y, seg), mat, 0.0, reach=0.03)


def hole(g: Gun, z: float, r: float, y: float = BORE, x: float = 0.0) -> None:
    """銃口の奥の暗がり"""
    g.add(rod(r, z, z + 0.002, x, y, 12), "hole", 0.0, reach=1)


def flash_hider(g: Gun, z0: float, z1: float, r: float = 0.0135, mat: str = "steel", y: float = BORE, prongs: int = 5, kind: str = "cage") -> None:
    """z0 が根元、z1 が先"""
    length = z0 - z1
    prof = [(r * 0.86, z0), (r * 0.86, z0 - length * 0.16), (r, z0 - length * 0.22), (r, z1 + 0.0015), (r - 0.0015, z1), (r * 0.56, z1), (r * 0.56, z0 - length * 0.24), (0, z0 - length * 0.24)]
    cuts: list[Solid] = []
    if kind == "cage":
        for i in range(prongs):
            a = 360 * i / prongs + 90
            cuts.append(sloty(length * 0.52, r * 0.42, 0, 0, r * 0.5, r * 1.4).turn(rz=a - 90).move(0, y, z0 - length * 0.60))
    elif kind == "prong":
        for i in range(3):
            cuts.append(box(r * 0.5, r * 1.2, length * 0.7, 0, r * 0.85, z1 + length * 0.30).turn(rz=120 * i).move(0, y, 0))
    elif kind == "brake":
        for i in range(3):
            zz = z0 - length * (0.36 + 0.20 * i)
            cuts.append(box(r * 3, r * 1.05, length * 0.11, 0, y + r * 0.1, zz))
    g.add(lathe(prof, 0, y, 20), mat, 0.0007, cut=cuts, reach=0.03)
    hole(g, z0 - length * 0.30, r * 0.55, y)


def suppressor_body(g: Gun, z0: float, z1: float, r: float, mat: str = "alu", y: float = BORE, seg: int = 24, rings: bool = True) -> None:
    prof = [(r * 0.72, z0), (r, z0 - 0.006), (r, z1 + 0.004), (r - 0.003, z1), (r * 0.34, z1), (r * 0.34, z1 + 0.02), (0, z1 + 0.02)]
    g.add(lathe(prof, 0, y, seg), mat, 0.0009, reach=0.018)
    if rings:
        for z in (z0 - 0.018, z0 - 0.026, z1 + 0.018):
            g.add(lathe([(r - 0.001, z + 0.0026), (r + 0.0013, z + 0.0016), (r + 0.0013, z - 0.0016), (r - 0.001, z - 0.0026)], 0, y, seg), mat, 0.0, reach=0.05)


def sling_loop(g: Gun, x: float, y: float, z: float, mat: str = "steel", r: float = 0.008) -> None:
    import math as m
    pts = [(x, y + r * m.cos(m.radians(a)), z + r * 1.3 * m.sin(m.radians(a))) for a in range(-20, 341, 40)]
    g.add(tube_path(pts, 0.0017, 6), mat, 0.0, angle=60, reach=1)


def irons(g: Gun, sy: float, zf: float, zr: float, y0: float, y0r: float | None = None, mat: str = "alu2", kind: str = "flip", half: float = 0.0115) -> None:
    """機械式照準。sy=照準線、zf/zr=前後の位置、y0=載せる面。真ん中は、狙いの点が見えるように必ず開けておく"""
    yr = y0 if y0r is None else y0r
    # 倒せる型は箱の台に、固定の型は受け筒へじかに立てる
    up = 0.006 if kind == "flip" else -0.0030

    def window(lo: float, hi: float, z: float) -> list[Solid]:
        return [span(-0.0078, 0.0078, lo + 0.010, hi - 0.0035, z - 0.03, z + 0.03)] if hi - lo > 0.022 else []
    with g.on("irons"):
        if kind == "flip":
            for z, base in ((zf, y0), (zr, yr)):
                g.add(box(0.0265, 0.0085, 0.024, 0, base + 0.0040, z), mat, 0.0012)
                g.add(pin(0.0036, -0.0148, 0.0148, base + 0.0066, z + 0.006, 10), "steel", 0.0005, reach=1)
        # 前: 支柱と、両側の覆い
        top = sy - 0.0085
        g.add(plate([(zf - 0.006, y0 + up), (zf + 0.007, y0 + up), (zf + 0.0035, top - 0.010), (zf - 0.0035, top - 0.010)], 0.0125 if top - y0 < 0.030 else 0.0230), mat, 0.0010, cut=window(y0, top - 0.010, zf))
        g.add(box(0.0030, 0.0120, 0.0030, 0, top - 0.006, zf), "steel", 0.0006)
        wing = [(half - 0.0055, y0 + up), (half + 0.0035, y0 + up), (half + 0.0050, sy - 0.006), (half + 0.0020, sy + 0.0060), (half - 0.0004, sy + 0.0055), (half + 0.0018, sy - 0.007)]
        g.add(sect(wing, zf - 0.0055, zf + 0.0055), mat, 0.0009, mirror=True)
        g.add(box(0.0016, 0.0030, 0.0022, half + 0.0016, sy + 0.0012, zf + 0.0058), "amber", 0.0, mirror=True, reach=1)
        # 後ろ: 低い照門と、薄い耳
        g.add(plate([(zr - 0.005, yr + up), (zr + 0.006, yr + up), (zr + 0.0035, sy - 0.0100), (zr - 0.0030, sy - 0.0100)], 0.0240), mat, 0.0010, cut=[box(0.0095, 0.02, 0.03, 0, sy - 0.0030, zr), *window(yr, sy - 0.0130, zr)])
        ear = [(0.0098, yr + up), (0.0128, yr + up), (0.0140, sy - 0.004), (0.0126, sy + 0.0010), (0.0108, sy + 0.0010), (0.0108, sy - 0.006)]
        g.add(sect(ear, zr - 0.0036, zr + 0.0036), mat, 0.0008, mirror=True)
        g.add(box(0.0015, 0.0026, 0.0012, 0.0118, sy - 0.0045, zr + 0.0038), "amber", 0.0, mirror=True, reach=1)


def scope(
    g: Gun, y: float, r: float, z0: float, z1: float, mount: float, obj: float | None = None, mat: str = "alu", open_bore: bool = False,
    rings: Sequence[float] | None = None, tube: float | None = None, turret_z: float | None = None,
) -> None:
    """筒の照準器。z0=接眼(後ろ)、z1=対物(前)、mount=載せる面の高さ。open_bore なら覗いて向こうが見える"""
    t = tube if tube is not None else r * 0.62
    o = obj if obj is not None else r
    ln = z0 - z1
    wall = 0.0026
    if open_bore:
        # 覗き口はほぼ同じ太さのまま前へ抜く
        prof = [(r - wall, z0), (r - 0.0008, z0), (r, z0 - 0.0008), (r, z0 - ln * 0.24), (r * 0.94, z0 - ln * 0.30), (r * 0.94, z1 + ln * 0.34), (o, z1 + ln * 0.22), (o, z1 + 0.0008), (o - 0.0008, z1), (o - wall, z1), (o - wall, z1 + ln * 0.22), (r * 0.94 - wall, z1 + ln * 0.34), (r * 0.94 - wall, z0 - ln * 0.30), (r - wall, z0 - ln * 0.24)]
        n = 24
        v, rows = [], []
        for q, z in prof:
            rows.append(len(v))
            v += [(q * math.cos(math.tau * i / n), y + q * math.sin(math.tau * i / n), z) for i in range(n)]
        import numpy as np
        f = []
        for k in range(len(prof)):
            a, b = rows[k], rows[(k + 1) % len(prof)]
            f += [(a + (i + 1) % n, a + i, b + i, b + (i + 1) % n) for i in range(n)]
        s = Solid(np.array(v), f)
        from .core import volume
        if volume(s) < 0:
            s = Solid(s.v, [tuple(reversed(q)) for q in f])
        g.add(s, mat, 0.0, reach=0.02)
    else:
        prof = [
            (r * 0.80, z0), (r * 0.97, z0), (r, z0 - 0.0016), (r, z0 - ln * 0.10), (r * 0.965, z0 - ln * 0.11), (r * 0.965, z0 - ln * 0.17), (r, z0 - ln * 0.18), (r * 0.93, z0 - ln * 0.24),
            (t, z0 - ln * 0.33), (t, z1 + ln * 0.36), (o * 0.94, z1 + ln * 0.18), (o, z1 + ln * 0.15), (o, z1 + 0.002), (o - 0.002, z1), (o - 0.0042, z1), (o - 0.0042, z1 + 0.014), (0, z1 + 0.014),
        ]
        prof = [(0, z0 - 0.006), (r * 0.80, z0 - 0.006)] + prof
        g.add(lathe(prof, 0, y, 26), mat, 0.0, reach=0.018)
        # ガラス。塗り物の色を持つ黒い鏡
        g.add(lathe([(0, z0 - 0.0046), (r * 0.55, z0 - 0.0050), (r * 0.795, z0 - 0.0062), (0, z0 - 0.0064)], 0, y, 20), "lens", 0.0, reach=0.02)
        g.add(lathe([(0, z1 + 0.0120), (o * 0.5, z1 + 0.0125), (o - 0.0044, z1 + 0.0136), (0, z1 + 0.0138)], 0, y, 20), "lens", 0.0, reach=0.02)
    # 調整つまみ
    tz = turret_z if turret_z is not None else (z0 + z1) / 2
    body = (r * 0.94 if open_bore else t)
    g.add(box(body * 1.9, body * 1.9, 0.030, 0, y, tz), mat, 0.0040, seg=2, cut=[rod(body - 0.0030, tz - 0.05, tz + 0.05, 0, y, 20)] if open_bore else ())
    for turn_ in (0, 90):
        cap = [(0.0118, -(body + 0.004)), (0.0118, -(body + 0.0125)), (0.0106, -(body + 0.0135)), (0.0106, -(body + 0.0155)), (0.0112, -(body + 0.0165)), (0.0112, -(body + 0.0205)), (0.0098, -(body + 0.0216))]
        base = lathe([(0.0128, -body * 0.6), (0.0128, -(body + 0.004)), *cap], 0, 0, 20).turn(rx=90)
        g.add(base.turn(rz=-90 * (turn_ / 90)).move(0, y, tz), mat, 0.0004, reach=0.05)
    for zz in rings if rings is not None else (z0 - ln * 0.38, z1 + ln * 0.42):
        ring = circle(body + 0.0042, 24, 0, y)
        cutr = [rod(body - 0.0008, zz - 0.03, zz + 0.03, 0, y, 24)]
        g.add(sect(ring, zz - 0.0085, zz + 0.0085), "alu2", 0.0008, cut=cutr)
        foot = y - body - 0.002
        g.add(sect([(-0.0150, mount - 0.004), (0.0150, mount - 0.004), (0.0120, mount + 0.005), (0.0085, foot), (-0.0085, foot), (-0.0120, mount + 0.005)], zz - 0.0085, zz + 0.0085), "alu2", 0.0010)
        for sx in (-1, 1):
            g.add(box(0.0055, 0.0100, 0.0110, sx * (body + 0.0052), y, zz), "alu2", 0.0010)
            g.add(post(0.0022, y - 0.007, y + 0.007, sx * (body + 0.0054), zz, 8), "steel", 0.0, reach=1)


def bipod(g: Gun, y: float, z: float, length: float = 0.16, mat: str = "steel", spread: float = 0.020, back: bool = True) -> None:
    """たたんだ二脚"""
    g.add(box(0.034, 0.014, 0.026, 0, y - 0.005, z), mat, 0.0018)
    s = 1 if back else -1
    for sx in (-1, 1):
        a = (sx * spread, y - 0.010, z)
        b = (sx * (spread + 0.004), y - 0.016, z + s * length)
        g.add(tube_path([a, tuple((p + q) / 2 for p, q in zip(a, b)), b], 0.0062, 12), mat, 0.0, angle=60, reach=0.03)
        g.add(tube_path([tuple(p + (q - p) * 0.45 for p, q in zip(a, b)), b, (b[0], b[1], b[2] + s * 0.012)], 0.0046, 10), "worn", 0.0, angle=60, reach=0.03)
        g.add(box(0.016, 0.012, 0.018, b[0], b[1], b[2] + s * 0.018), "rubber", 0.003, seg=2)


def port(g: Gun, x: float, y: float, z: float, length: float = 0.052, h: float = 0.020, door: bool = True, bolt: str = "bright") -> None:
    """右側の排莢口。くり抜きは胴の側で行い、ここは中の遊底と蓋"""
    g.add(rod(h * 0.46, z - length / 2, z + length / 2, x - 0.010, y, 14), bolt, 0.0, reach=0.03)
    if door:
        g.add(box(0.0022, h * 0.52, length + 0.004, x + 0.0040, y - h * 0.72, z).turn(rz=-38, at=(x, y - h * 0.5, z)), "steel", 0.0006)
        g.add(rod(0.0018, z - length / 2 - 0.004, z + length / 2 + 0.004, x + 0.0006, y - h * 0.56, 8), "steel", 0.0, reach=1)


def charging_ar(g: Gun, z: float, y: float) -> None:
    """後ろへ引く T 字の槓桿。z は機関部の後端"""
    with g.on("vm:charging"):
        g.add(box(0.0125, 0.0068, 0.060, 0, y, z - 0.020), "alu2", 0.0010)
        wing = [(-0.0060, -0.006), (-0.0235, -0.002), (-0.0245, 0.0045), (-0.0190, 0.0085), (-0.0060, 0.0090), (0.0060, 0.0090), (0.0190, 0.0085), (0.0245, 0.0045), (0.0235, -0.002), (0.0060, -0.006)]
        g.add(plate([(a[0], a[1]) for a in wing], 0.0072).turn(rz=90).turn(ry=90).move(0, y, z + 0.006), "alu2", 0.0011)
        for i in range(4):
            g.add(box(0.0010, 0.0050, 0.0080, -0.0165 - i * 0.0021, y, z + 0.0106), "steel", 0.0, mirror=True, reach=1)


def stock_tube(g: Gun, z0: float, z1: float, y: float = 0.006, r: float = 0.0152) -> None:
    """緩衝筒"""
    g.add(rod(r, z0, z1, 0, y, 18), "alu", 0.0010, reach=0.02)
    g.add(box(0.0105, 0.0100, z1 - z0 - 0.006, 0, y - r - 0.002, (z0 + z1) / 2), "alu", 0.0012)
    g.add(lathe([(r + 0.0030, z0 - 0.002), (r + 0.0030, z0 + 0.008)], 0, y, 12), "steel", 0.0008)


def butt(g: Gun, z: float, y0: float, y1: float, w: float, mat: str = "rubber", t: float = 0.012, ribs: int = 5) -> None:
    """肩当て"""
    g.add(beam([(z, y0, y1, w, 4.5), (z + t * 0.7, y0 - 0.001, y1 + 0.001, w, 4.5), (z + t, y0 + 0.003, y1 - 0.003, w - 0.006, 4.5)], 18), mat, 0.0, angle=70, reach=0.02)
    for i in range(ribs):
        y = y0 + (y1 - y0) * (i + 1) / (ribs + 1)
        g.add(box(w * 0.7, 0.0022, 0.0020, 0, y, z + t), mat, 0.0, reach=1)


def knurl(g: Gun, r: float, z0: float, z1: float, y: float, x: float = 0.0, n: int = 16, mat: str = "steel") -> None:
    """回すつまみの縦の溝"""
    for i in range(n):
        a = math.tau * i / n
        g.add(box(r * 0.16, 0.0012, abs(z1 - z0), x + math.cos(a) * r, y + math.sin(a) * r, (z0 + z1) / 2).turn(rz=math.degrees(a), at=(x + math.cos(a) * r, y + math.sin(a) * r, 0)), mat, 0.0, reach=1)
