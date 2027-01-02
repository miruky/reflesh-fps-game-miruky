"""自動小銃の系統で使い回す、受け筒、ハンドガード、床尾の作り。"""

from __future__ import annotations

from typing import Sequence

from .core import Gun, Solid, beam, box, chamf, circle, lathe, limb, pin, plate, post, rod, rrect, sect, slotx, sloty, span, tube_path
from .parts import BORE, butt, pins, port, rail, screw, sling_loop, stock_tube


def upper(g: Gun, zf: float, zr: float, mat: str, w: float = 0.0375, top: float = 0.0400, port_z: float = -0.038, assist: bool = True, cut: Sequence[Solid] = ()) -> None:
    """上の受け筒。右に排莢口、後ろに前進補助のつまみ"""
    low = -0.0120
    s = chamf(w, top - low, 0.0085, 0, (top + low) / 2, 0.003)
    g.add(sect(s, zf, zr), mat, 0.0013, cut=[span(w / 2 - 0.007, 0.05, 0.0020, 0.0230, port_z - 0.029, port_z + 0.029), *cut])
    port(g, w / 2, 0.0125, port_z, 0.056, 0.0200)
    # 薬莢よけ
    g.add(plate([(port_z + 0.031, 0.004), (port_z + 0.050, 0.004), (port_z + 0.044, 0.026), (port_z + 0.033, 0.026)], 0.0100, w / 2 - 0.0010), mat, 0.0022, seg=2)
    if assist:
        g.add(lathe([(0.0, 0.030), (0.0088, 0.028), (0.0098, 0.024), (0.0098, 0.016), (0.0078, 0.012), (0.0078, -0.020)], 0, 0, 14).turn(ry=24).move(w / 2 + 0.002, 0.0120, port_z + 0.098), mat, 0.0006)


def lower(
    g: Gun, mat: str, mag_z: float = -0.052, mag_d: float = 0.072, zr: float = 0.140, w: float = 0.0340, well: float = -0.066,
    text: tuple[str, str] | None = None, mag_w: float = 0.029, flare: float = 0.004,
) -> None:
    """下の受け筒。弾倉の口を太らせ、引き金の上を薄くする"""
    f, b = mag_z - mag_d / 2 - 0.0075, mag_z + mag_d / 2 + 0.0075
    prof = [(f, -0.009), (f, well + 0.004), (f + 0.004, well), (b - 0.004, well - 0.005), (b, well), (b + 0.004, -0.046), (0.064, -0.046), (0.120, -0.034), (zr - 0.008, -0.028), (zr, -0.020), (zr, -0.009)]
    hole = box(mag_w + 0.002, 0.10, mag_d + 0.002, 0, well - 0.020, mag_z)
    g.add(plate(prof, w), mat, 0.0017, seg=2, cut=[hole])
    # 弾倉の口の張り出しと、側面の肉抜き
    g.add(sect([(-w / 2 - flare, well - 0.002), (w / 2 + flare, well - 0.002), (w / 2 + flare, well + 0.006), (w / 2 + 0.001, well + 0.014), (w / 2 + 0.001, -0.016), (-w / 2 - 0.001, -0.016), (-w / 2 - 0.001, well + 0.014), (-w / 2 - flare, well + 0.006)], f + 0.002, b - 0.002),
          mat, 0.0015, seg=2, cut=[hole] + [box(0.0030, 0.0240, mag_d * 0.62, sx * (w / 2 + 0.0010), well + 0.029, mag_z) for sx in (-1, 1)])
    x = w / 2
    for sx in (-1, 1):
        # 安全器
        g.add(pin(0.0080, min(sx * x, sx * (x + 0.0032)), max(sx * x, sx * (x + 0.0032)), -0.0230, 0.0700, 16), "steel", 0.0008)
        g.add(box(0.0036, 0.0062, 0.0270, sx * (x + 0.0040), -0.0230, 0.0800).turn(rx=-16, at=(0, -0.0230, 0.070)), "steel", 0.0011)
    pins(g, x, [(0.046, -0.0300, 0.0032), (0.094, -0.0170, 0.0032), (-0.100, -0.0160, 0.0042), (0.122, -0.0190, 0.0042)])
    # 左は遊底止め、右は弾倉止め
    g.add(plate([(0.000, -0.012), (0.011, -0.012), (0.011, -0.036), (0.016, -0.044), (0.000, -0.044)], 0.0040, -x - 0.0016), "steel", 0.0010)
    g.add(box(0.0044, 0.0110, 0.0150, x + 0.0014, -0.0300, 0.0080), "steel", 0.0013)
    if text:
        g.text(text[0], 0.0088, -1, -x - 0.0011, -0.0440, mag_z, "ink")
        g.text(text[1], 0.0050, -1, -x - 0.0011, -0.0530, mag_z, "inkdim")


def guard(
    g: Gun, zf: float, zb: float, mat: str, w: float = 0.0450, h: float = 0.0500, cy: float = 0.0110, slots: int = 4, kind: str = "mlok",
    c: float = 0.0130, top: float | None = None, rail_mat: str | None = "alu2",
) -> None:
    """ハンドガード。zf=前、zb=後ろ"""
    ln = zb - zf
    step = ln / slots
    cuts: list[Solid] = [rod(0.0150, zf - 0.01, zf + 0.055, 0, BORE, 20)]
    if kind in ("mlok", "slim"):
        for i in range(slots):
            z = zf + step * (i + 0.5)
            cuts += [slotx(step * 0.70, 0.0090, z, cy), sloty(step * 0.70, 0.0090, z, 0, -0.08, cy)]
            for rz in (45, -45):
                cuts.append(sloty(step * 0.66, 0.0066, z, 0, 0.012, 0.06).turn(rz=rz).move(0, cy, 0))
    elif kind == "holes":
        for i in range(slots):
            z = zf + step * (i + 0.5)
            cuts += [pin(0.0070, -0.1, 0.1, cy + 0.002, z, 14), post(0.0070, -0.08, cy, 0, z, 14)]
    elif kind == "vent":
        for i in range(slots):
            cuts.append(slotx(step * 0.62, 0.0070, zf + step * (i + 0.5), cy + 0.008))
    g.add(sect(chamf(w, h, c, 0, cy), zf, zb), mat, 0.0013, cut=cuts, reach=0.022)
    t = cy + h / 2
    if rail_mat:
        rail(g, zf + 0.002, zb - 0.001, (top or t + 0.0070), rail_mat, foot=max(0.002, (top or t + 0.007) - 0.009 - t + 0.002))
    if kind == "quad":
        for rz in (90, -90, 180):
            s = (w / 2 if abs(rz) == 90 else h / 2 - (cy - BORE if rz == 180 else 0))
            rail(g, zf + 0.004, zb - 0.006, BORE + s + 0.0040, rail_mat or mat, roll=rz, k=0.92)


def comb(g: Gun, w: float, top: float, z1: float) -> None:
    """頬の当たる所の滑り止め。構えると真上から見える面なので、平らなままだと板に見える"""
    for i in range(5):
        g.add(box(w * 0.56, 0.0020, 0.0042, 0, top + 0.0002, z1 - 0.030 - i * 0.0105), "rubber", 0.0007, reach=1)


def stock_slide(g: Gun, z0: float, z1: float, mat: str = "poly", w: float = 0.0270, drop: float = -0.100, tube: bool = True, y: float = 0.006, top: float = 0.0170, kind: str = "ctr") -> None:
    """緩衝筒に沿って前後に動く床尾。上は低く細くして、構えた時の視界を空ける"""
    if tube:
        stock_tube(g, z0, z1 - 0.02, y)
    a = z0 if kind == "skel" else z0 + (z1 - z0) * 0.28
    if kind == "ctr":
        prof = [(a, top), (z1, top), (z1, drop), (z1 - 0.014, drop), (z1 - 0.052, drop + 0.060), (a + 0.026, -0.026), (a, -0.018)]
        hole = [plate([(z1 - 0.014, drop + 0.026), (z1 - 0.014, -0.022), (z1 - 0.048, -0.022), (z1 - 0.040, drop + 0.060)], 0.1)]
    elif kind == "box":
        prof = [(a, top), (z1, top), (z1, drop + 0.012), (z1 - 0.030, drop + 0.008), (a + 0.010, -0.038), (a, -0.024)]
        hole = [slotx(0.050, 0.0110, z1 - 0.058, -0.030, turn=14)]
    else:
        prof = [(a, top - 0.003), (a + 0.012, top), (z1, top), (z1, drop), (z1 - 0.020, drop + 0.004), (z1 - 0.034, -0.020), (a, -0.014)]
        hole = [slotx(0.014, 0.0300, z1 - 0.016, -0.050)]
    g.add(plate(prof, w), mat, 0.0050, seg=3, cut=hole, angle=40)
    comb(g, w, top, z1)
    butt(g, z1, drop - 0.002, top + 0.001, w + 0.003)
    g.add(box(w + 0.004, 0.0050, 0.040, 0, -0.0200, a + 0.036), mat, 0.0016)
    sling_loop(g, -w / 2 - 0.0016, -0.006, a + 0.018, r=0.006)


def stock_wire(g: Gun, z0: float, z1: float, top: float = 0.010, low: float = -0.075, x: float = 0.0135, mat: str = "steel", pad: str = "rubber", r: float = 0.0042) -> None:
    """棒を曲げた骨だけの床尾"""
    for sx in (-1, 1):
        g.add(tube_path([(sx * x, top - 0.004, z0), (sx * x, top, z0 + 0.016), (sx * x, top, z1 - 0.008)], r, 10), mat, 0.0, angle=60, reach=0.03)
    g.add(tube_path([(0, top - 0.026, z0), (0, top - 0.032, z0 + 0.030), (0, low + 0.020, z1 - 0.020), (0, low + 0.006, z1 - 0.004)], r * 0.95, 10), mat, 0.0, angle=60, reach=0.03)
    g.add(beam([(z1 - 0.012, low, top + 0.008, 0.0340, 4), (z1 - 0.002, low - 0.002, top + 0.010, 0.0360, 4), (z1 + 0.006, low + 0.002, top + 0.006, 0.0320, 4)], 16), pad, 0.0, angle=60, reach=0.02)


def stock_wood(g: Gun, z0: float, z1: float, mat: str = "wood", w: float = 0.0340, top0: float = 0.016, top1: float = 0.0100, drop: float = -0.110, neck: float = -0.030, comb: float = 0.0) -> None:
    """木の床尾。首を細く絞る"""
    ln = z1 - z0
    rows = [
        (z0, neck + 0.004, top0, w * 0.86, 3.6), (z0 + ln * 0.14, neck + 0.004, top0 - 0.002, w * 0.80, 3.0), (z0 + ln * 0.30, neck - 0.010, top0 - 0.004, w * 0.84, 2.8),
        (z0 + ln * 0.48, neck - 0.030, top0 - 0.003 + comb, w * 0.94, 2.9), (z0 + ln * 0.75, drop + 0.024, top1 + comb, w, 3.1), (z1, drop, top1, w, 3.3),
    ]
    g.add(beam(rows, 20), mat, 0.0, angle=60, reach=0.02)
    g.add(beam([(z1, drop, top1, w, 3.3), (z1 + 0.007, drop - 0.001, top1 + 0.001, w, 3.3)], 20), "steel", 0.0008)


def gas_tube(g: Gun, zf: float, zb: float, y: float, r: float = 0.0072, mat: str = "steel", block: float | None = None, bw: float = 0.0220) -> None:
    """銃身の上の細い管と、銃身につながる金具"""
    g.add(rod(r, zf, zb, 0, y, 16), mat, 0.0008, reach=0.03)
    if block is not None:
        g.add(plate([(block - 0.013, BORE - 0.012), (block + 0.013, BORE - 0.012), (block + 0.013, y + r + 0.0016), (block - 0.006, y + r + 0.0016), (block - 0.013, y)], bw), mat, 0.0018, seg=2)
