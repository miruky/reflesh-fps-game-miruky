"""兵士の体と装備。部品(module)ごとに作り、兵種は部品の組み合わせで決まる。"""

from __future__ import annotations

import math

import numpy as np

from .core import Kit, Ring, rot, unit, vec

# 頂点に持たせる番号。色は実行時の表(soldier-palette.ts)がこの並びで持つ
(UNIFORM, VEST, HELMET, GEAR, BOOT, GLOVE, HEAD, METAL, POLYMER, LENS, ACCENT, LIGHT, PAD, PATCH, STRAP, CLOTH) = range(16)

ARM = unit(vec(0.643, 0.05, -0.764))
SHOULDER = vec(0.182, -0.012, 1.435)
UPPER, FORE = 0.285, 0.255
ELBOW = SHOULDER + ARM * UPPER
WRIST = SHOULDER + ARM * (UPPER + FORE)
# 手の向き: D=指の付け根の方、N=手のひらの向き、T=親指の側
HAND_D = ARM
HAND_T = unit(vec(0, 1, 0) - ARM * ARM[1])
HAND_N = unit(np.cross(HAND_T, HAND_D))
HIP, KNEE, ANKLE, BALL = vec(0.094, 0.0, 0.925), vec(0.104, 0.012, 0.500), vec(0.108, -0.012, 0.095), vec(0.122, 0.125, 0.028)
WEAPON = vec(0.0, 0.42, 1.25)
MAGAZINE = WEAPON + vec(0, 0.085, 0.030)
PROP = vec(-0.30, 0.42, 1.25)

BONES: tuple[tuple[str, np.ndarray, str | None], ...] = (
    ("pelvis", vec(0, 0, 0.975), None),
    ("spine_01", vec(0, -0.004, 1.085), "pelvis"),
    ("spine_02", vec(0, -0.012, 1.235), "spine_01"),
    ("neck", vec(0, -0.012, 1.485), "spine_02"),
    ("head", vec(0, 0.004, 1.575), "neck"),
    ("clavicle_l", vec(-0.03, -0.005, 1.425), "spine_02"),
    ("upper_arm_l", SHOULDER * vec(-1, 1, 1), "clavicle_l"),
    ("forearm_l", ELBOW * vec(-1, 1, 1), "upper_arm_l"),
    ("hand_l", WRIST * vec(-1, 1, 1), "forearm_l"),
    ("clavicle_r", vec(0.03, -0.005, 1.425), "spine_02"),
    ("upper_arm_r", SHOULDER, "clavicle_r"),
    ("forearm_r", ELBOW, "upper_arm_r"),
    ("hand_r", WRIST, "forearm_r"),
    ("thigh_l", HIP * vec(-1, 1, 1), "pelvis"),
    ("shin_l", KNEE * vec(-1, 1, 1), "thigh_l"),
    ("foot_l", ANKLE * vec(-1, 1, 1), "shin_l"),
    ("toe_l", BALL * vec(-1, 1, 1), "foot_l"),
    ("thigh_r", HIP, "pelvis"),
    ("shin_r", KNEE, "thigh_r"),
    ("foot_r", ANKLE, "shin_r"),
    ("toe_r", BALL, "foot_r"),
    ("weapon", WEAPON, None),
    ("magazine", MAGAZINE, "weapon"),
    ("prop", PROP, None),
)

VARIANTS: dict[str, tuple[str, ...]] = {
    "rifleman": ("body", "mask", "helmet", "goggles", "headset", "vest", "pouches", "belt", "elbowpads", "kneepads", "pack_small", "gun_rifle"),
    "breacher": ("body", "mask", "helmet", "shield", "vest", "heavy", "pouches", "belt", "elbowpads", "kneepads", "gun_breacher"),
    "scout": ("body", "mask", "scarf", "cap", "headset", "rig", "belt", "pack_small", "gun_carbine"),
    "marksman": ("body", "mask", "scarf", "boonie", "rig", "belt", "kneepads", "gun_marksman"),
    "support": ("body", "mask", "helmet", "eyewear", "headset", "vest", "heavy_arms", "belt", "elbowpads", "kneepads", "pack_big", "gun_support"),
    "medic": ("body", "mask", "helmet", "eyewear", "headset", "vest", "pouches", "belt", "kneepads", "pack_medic", "gun_carbine"),
}


def ss(a: float, b: float, x: float) -> float:
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


# ── 骨の効き方 ──
def w_torso(p: np.ndarray) -> dict[str, float]:
    z = p[2]
    a, b, c = ss(0.99, 1.10, z), ss(1.13, 1.27, z), ss(1.455, 1.515, z)
    w = {"pelvis": 1 - a, "spine_01": a * (1 - b), "spine_02": b * (1 - c), "neck": c}
    side = ss(0.085, 0.165, abs(p[0])) * ss(1.30, 1.42, z) * (1 - c)
    if side > 0:
        w = {k: v * (1 - side * 0.65) for k, v in w.items()}
        w["clavicle_r" if p[0] > 0 else "clavicle_l"] = side * 0.65
    return w


def w_vest(p: np.ndarray) -> dict[str, float]:
    b = ss(1.02, 1.20, p[2])
    return {"spine_01": 1 - b, "spine_02": b}


def w_arm(p: np.ndarray) -> dict[str, float]:
    s = float((p - SHOULDER) @ ARM)
    a, b, c = ss(-0.055, 0.05, s), ss(UPPER - 0.05, UPPER + 0.045, s), ss(UPPER + FORE - 0.03, UPPER + FORE + 0.01, s)
    return {"clavicle_r": 1 - a, "upper_arm_r": a * (1 - b), "forearm_r": b * (1 - c), "hand_r": c * b}


def w_leg(p: np.ndarray) -> dict[str, float]:
    z = p[2]
    hip = ss(0.965, 0.845, z)
    knee = ss(0.555, 0.445, z)
    ankle = ss(0.15, 0.085, z)
    return {"pelvis": 1 - hip, "thigh_r": hip * (1 - knee), "shin_r": knee * (1 - ankle), "foot_r": ankle}


def w_hips(p: np.ndarray) -> dict[str, float]:
    z, x = p[2], p[0]
    leg = ss(0.95, 0.83, z) * ss(0.015, 0.09, abs(x)) * 0.75
    top = ss(1.0, 1.08, z) * 0.5
    return {"pelvis": (1 - leg) * (1 - top), "spine_01": top * (1 - leg), "thigh_r" if x > 0 else "thigh_l": leg}


def w_skirt(p: np.ndarray) -> dict[str, float]:
    z, x = p[2], p[0]
    leg = ss(0.985, 0.875, z) * (0.30 + 0.42 * ss(0.01, 0.10, abs(x)))
    right = ss(-0.07, 0.07, x)
    return {"pelvis": 1 - leg, "thigh_r": leg * right, "thigh_l": leg * (1 - right)}


def w_boot(p: np.ndarray) -> dict[str, float]:
    up = ss(0.12, 0.21, p[2])
    toe = ss(0.085, 0.155, p[1]) * (1 - up)
    return {"shin_r": up, "foot_r": (1 - up) * (1 - toe), "toe_r": toe}


def w_head(p: np.ndarray) -> dict[str, float]:
    h = ss(1.50, 1.585, p[2])
    c = ss(1.475, 1.44, p[2])
    return {"head": h, "neck": (1 - h) * (1 - c), "spine_02": c}


# ── 体 ──
def lumps(amount: float, scale: float, phase: float):
    """布の形を少しだけ崩す。位置で決めるので LOD が変わっても同じ形になる。"""

    def f(_theta: float, _ring: int, p: np.ndarray) -> np.ndarray:
        q = p * scale + phase
        d = vec(
            math.sin(q[2] * 1.9 + math.sin(q[1] * 1.3) * 1.7) * math.cos(q[1] * 1.1),
            math.sin(q[2] * 1.6 + math.sin(q[0] * 1.5) * 1.9 + 2.1) * math.cos(q[0] * 1.2),
            0.0,
        )
        return p + d * amount

    return f


def hip_shade(p: np.ndarray, n: np.ndarray) -> np.ndarray:
    """股の継ぎ目で、腰と腿の陰を同じ向きへ寄せる。"""
    w = ss(0.79, 0.87, p[2]) * ss(0.99, 0.93, p[2]) * 0.92
    shared = vec(p[0] / 0.0296, (p[1] + 0.006) / 0.0146, 0.0)
    ln = np.linalg.norm(shared)
    return n if ln < 1e-6 else n * (1 - w) + shared / ln * w


def body(k: Kit) -> None:
    k.loft(
        "torso",
        [Ring(vec(0, cy, z), hw, hh, n) for z, hw, hh, cy, n in (
            (0.950, 0.158, 0.112, 0.000, 2.3), (1.000, 0.156, 0.112, 0.000, 2.3), (1.060, 0.152, 0.110, 0.002, 2.4),
            (1.120, 0.153, 0.111, 0.004, 2.5), (1.190, 0.162, 0.116, 0.005, 2.5), (1.270, 0.171, 0.120, 0.004, 2.5),
            (1.340, 0.176, 0.119, 0.000, 2.5), (1.395, 0.172, 0.112, -0.006, 2.4), (1.435, 0.154, 0.099, -0.010, 2.3),
            (1.465, 0.122, 0.087, -0.012, 2.1), (1.490, 0.089, 0.078, -0.012, 2.0), (1.520, 0.071, 0.071, -0.008, 2.0),
        )],
        UNIFORM, "uniform", w_torso, segs=(24, 14, 10), start=-math.pi / 2,
        keep=(None, (0, 2, 4, 6, 7, 8, 9, 11), (0, 4, 6, 8, 11)),
        density=0.80, shape=lumps(0.0035, 30, 0.3), opts={"size": 0.06, "fold": 0.0035, "dust": 0.2, "seams_u": (0.5,)},
    )
    k.loft("collar", [Ring(vec(0, cy, z), hw, hh, 2.1) for z, hw, hh, cy in (
        (1.456, 0.112, 0.090, -0.012), (1.470, 0.104, 0.089, -0.011), (1.498, 0.087, 0.084, -0.008), (1.528, 0.080, 0.081, -0.003), (1.530, 0.073, 0.074, -0.003))],
        UNIFORM, "uniform", lambda p: {"spine_02": 0.6, "neck": 0.4} if p[2] < 1.49 else {"spine_02": 0.25, "neck": 0.75},
        segs=(20, 12, 8), start=-math.pi / 2, keep=(None, (0, 2, 3, 4), (0, 2, 3)), density=0.8, shape=lumps(0.002, 44, 0.9),
        opts={"size": 0.03, "fold": 0.0016, "dust": 0.0, "seams_u": (0.5,), "hems": (0.066,)})
    # 上着のすそ。腰と腿の継ぎ目を隠す
    k.loft("skirt", [Ring(vec(0, cy, z), hw, hh, n) for z, hw, hh, cy, n in (
        (0.862, 0.182, 0.118, -0.006, 2.6), (0.856, 0.1965, 0.1345, -0.006, 2.6), (0.890, 0.1920, 0.1335, -0.006, 2.6),
        (0.930, 0.1830, 0.1300, -0.006, 2.5), (0.975, 0.1700, 0.1215, -0.005, 2.4), (1.010, 0.1600, 0.1140, -0.002, 2.4))],
        UNIFORM, "uniform", w_skirt, segs=(26, 16, 10), start=-math.pi / 2, keep=(None, (0, 1, 3, 5), (1, 3, 5)),
        density=0.72, shape=lumps(0.0042, 31, 3.1), opts={"size": 0.045, "fold": 0.0050, "dust": 0.3, "seams_u": (0.5,), "hems": (0.030,)})
    k.loft(
        "hips",
        [Ring(vec(0, cy, z), hw, hh, n) for z, hw, hh, cy, n in (
            (0.800, 0.070, 0.050, -0.004, 2.2), (0.835, 0.120, 0.078, -0.002, 2.4), (0.875, 0.150, 0.092, -0.002, 2.5),
            (0.925, 0.154, 0.096, -0.002, 2.5), (0.980, 0.150, 0.104, -0.004, 2.4),
        )],
        UNIFORM, "uniform", w_hips, segs=(24, 14, 10), start=-math.pi / 2, keep=(None, (0, 1, 2, 4), (1, 2, 4)),
        density=0.5, shape=lumps(0.003, 34, 1.1), opts={"size": 0.05, "fold": 0.0045, "seams_u": (0.5,)}, soft=hip_shade,
    )
    legs = (
        (0.915, 0.090, 0.004, 0.066, 0.076), (0.870, 0.096, 0.004, 0.083, 0.092), (0.800, 0.099, 0.003, 0.089, 0.100),
        (0.720, 0.101, 0.006, 0.084, 0.093), (0.640, 0.102, 0.009, 0.078, 0.086), (0.570, 0.103, 0.012, 0.073, 0.080),
        (0.530, 0.104, 0.014, 0.071, 0.077), (0.495, 0.104, 0.013, 0.070, 0.076), (0.460, 0.104, 0.008, 0.070, 0.077),
        (0.400, 0.105, 0.000, 0.071, 0.080), (0.330, 0.106, -0.006, 0.070, 0.078), (0.275, 0.107, -0.010, 0.071, 0.078),
        (0.240, 0.107, -0.011, 0.073, 0.080), (0.210, 0.108, -0.012, 0.063, 0.070), (0.190, 0.108, -0.012, 0.050, 0.056),
    )
    k.loft(
        "leg", [Ring(vec(x, y, z), hw, hh, 2.25) for z, x, y, hw, hh in legs],
        UNIFORM, "uniform", w_leg, segs=(18, 11, 8), start=math.pi * 0.95,
        keep=(None, (0, 2, 4, 6, 7, 8, 10, 12, 14), (0, 2, 5, 7, 9, 12, 14)),
        mirror=True, shape=lumps(0.0042, 38, 2.3), soft=hip_shade,
        opts={"size": 0.046, "fold": 0.0060, "dust": 0.95, "seams_u": (0.5,),
              "joints": ((0.04, 0.10, 0.5), (0.42, 0.11, 0.85), (0.70, 0.07, 1.0))},
    )
    arm = (
        (-0.062, 0.050, 0.052), (-0.025, 0.066, 0.068), (0.015, 0.071, 0.072), (0.055, 0.069, 0.070), (0.100, 0.064, 0.065),
        (0.155, 0.059, 0.060), (0.205, 0.056, 0.057), (0.245, 0.055, 0.056), (0.285, 0.054, 0.056), (0.325, 0.054, 0.055),
        (0.370, 0.052, 0.053), (0.420, 0.049, 0.050), (0.470, 0.0445, 0.0455), (0.505, 0.0395, 0.0405), (0.540, 0.030, 0.027),
    )
    k.loft(
        "sleeve", [Ring(SHOULDER + ARM * s, a, b, 2.1) for s, a, b in arm],
        UNIFORM, "uniform", w_arm, segs=(16, 10, 7), start=math.pi, ref=vec(0, 1, 0),
        keep=(None, (0, 1, 3, 5, 7, 8, 9, 11, 14), (0, 2, 5, 8, 11, 14)),
        mirror=True, shape=lumps(0.0035, 46, 4.2), caps=(True, False),
        opts={"size": 0.033, "fold": 0.0052, "dust": 0.15, "seams_u": (0.5,),
              "joints": ((0.08, 0.05, 0.5), (0.36, 0.075, 1.0), (0.55, 0.05, 0.6))},
    )
    # 腿のポケット
    k.box("pocket", vec(0.186, 0.004, 0.665), (0.036, 0.135, 0.170), UNIFORM, "nylon", "thigh_r",
          n=5, bevel=0.012, segs=(12, 8, 4), caps=(True, True), mirror=True, lods=2, density=0.9,
          opts={"camo": 1.0, "lines": ((0.145, "flap"),), "dust": 0.5, "sag": 0.003})
    boots(k)
    hands(k)


def boots(k: Kit) -> None:
    k.push(rot(z=-7), vec(0.108, -0.008, 0) - rot(z=-7) @ vec(0.108, 0, 0))
    foot = (
        (-0.082, 0.050, 0.022, 0.026), (-0.068, 0.056, 0.036, 0.042), (-0.030, 0.064, 0.042, 0.052), (0.015, 0.064, 0.0435, 0.052),
        (0.060, 0.056, 0.046, 0.043), (0.100, 0.047, 0.0495, 0.034), (0.140, 0.041, 0.0490, 0.028), (0.172, 0.037, 0.0415, 0.0225),
        (0.192, 0.033, 0.0250, 0.0150),
    )

    def flat(_t: float, _i: int, p: np.ndarray) -> np.ndarray:
        # いちばん粗い形には靴底が無いので、足の裏を地面まで下ろす
        return vec(p[0], p[1], max(p[2], 0.016)) if k.lod < 2 or p[2] > 0.03 else vec(p[0], p[1], 0.002)

    k.loft("foot", [Ring(vec(0.110 + (0.004 if y > 0.08 else 0), y, z), hw, hh, 2.5) for y, z, hw, hh in foot],
           BOOT, "leather", w_boot, segs=(14, 9, 6), start=-math.pi / 2, caps=(True, True), ref=vec(0, 0, 1),
           keep=(None, (0, 1, 3, 5, 7, 8), (0, 2, 5, 8)), mirror=True, shape=flat, opts={"kind": "boot", "dust": 1.0, "laces": 0.021})
    k.loft("shaft", [Ring(vec(0.108, y, z), hw, hh, 2.1) for z, y, hw, hh in (
        (0.060, 0.004, 0.040, 0.050), (0.100, 0.000, 0.0435, 0.054), (0.140, -0.006, 0.045, 0.053), (0.185, -0.010, 0.050, 0.057),
        (0.232, -0.012, 0.055, 0.062), (0.242, -0.012, 0.050, 0.057))],
        BOOT, "leather", w_boot, segs=(14, 9, 6), start=-math.pi / 2, keep=(None, (0, 2, 4, 5), (0, 2, 4)), mirror=True,
        opts={"kind": "boot", "dust": 0.8, "laces": 0.021, "seams_v": (0.16,)})
    k.loft("sole", [Ring(vec(0.110 + (0.004 if y > 0.08 else 0), y * 1.03, 0.0125), (hw + 0.0035) * (0.93 if y > 0.15 else 1), 0.0115, 4) for y, _z, hw, _h in foot],
           PAD, "sole", w_boot, segs=(8, 8, 4), start=-math.pi * 0.875, caps=(True, True), ref=vec(0, 0, 1),
           keep=(None, (0, 1, 3, 5, 7, 8), (0, 2, 5, 8)), mirror=True, density=0.5, lods=2)
    k.pop()


GRIP_IN_HAND = (0.076, 0.031)  # 握った棒の中心。手の D と N の向きの距離


def hands(k: Kit) -> None:
    k.push(np.stack((HAND_D, HAND_N, HAND_T), 1), WRIST)
    k.loft("cuff", [Ring(vec(x, 0, 0), a, b, 2.2, vec(0, 0, 1), vec(0, -1, 0)) for x, a, b in (
        (-0.062, 0.0480, 0.0490), (-0.054, 0.0505, 0.0515), (-0.018, 0.0440, 0.0400), (0.012, 0.0390, 0.0270))],
        GLOVE, "leather", "hand_r", segs=(12, 8, 5), keep=(None, None, (1, 3)), mirror=True, density=0.9,
        opts={"rough": 0.78, "dust": 0.2, "seams_v": (0.012,)})
    k.box("palm", vec(0.050, -0.001, -0.001), (0.094, 0.032, 0.088), GLOVE, "leather", "hand_r", axis="x",
          n=3.6, bevel=0.010, segs=(10, 8, 4), mirror=True, opts={"rough": 0.78, "dust": 0.2})
    for i, t in enumerate((0.0325, 0.0110, -0.0110, -0.0325)):
        r = (0.0102, 0.0108, 0.0104, 0.0092)[i]
        reach = (0.0, 0.003, 0.001, -0.006)[i]
        pts = [vec(d + reach, n, t) for d, n in ((0.084, 0.0), (0.103, 0.011), (0.106, 0.036), (0.092, 0.056), (0.070, 0.058))]
        k.tube(f"finger{i}", pts, [r, r * 1.05, r, r * 0.94, r * 0.72], GLOVE, "leather", "hand_r", segs=(7, 4, 4),
               keep=(None, (0, 2, 4), (0, 2, 4)), caps=(False, True), mirror=True, lods=2, opts={"rough": 0.8, "dust": 0.2})
    k.tube("thumb", [vec(0.024, 0.006, 0.036), vec(0.046, 0.030, 0.052), vec(0.068, 0.050, 0.050), vec(0.088, 0.060, 0.040)],
           [0.016, 0.0140, 0.0118, 0.0086], GLOVE, "leather", "hand_r", segs=(8, 5, 4), caps=(False, True), mirror=True, lods=2,
           opts={"rough": 0.8, "dust": 0.2})
    k.box("knuckle", vec(0.080, -0.017, 0.000), (0.030, 0.014, 0.080), PAD, "hard", "hand_r", axis="z", n=4, bevel=0.006,
          segs=(8, 4, 4), mirror=True, lods=1)
    if k.lod == 2:
        k.box("mitt", vec(0.092, 0.030, 0.0), (0.036, 0.058, 0.084), GLOVE, "leather", "hand_r", axis="z", n=4, segs=(4, 4, 4), mirror=True)
    k.pop()


def mask(k: Kit) -> None:
    def face(theta: float, _i: int, p: np.ndarray) -> np.ndarray:
        x, y, z = p
        if y < 0.03:
            return p
        out = 0.0
        out += 0.021 * math.exp(-((x / 0.0135) ** 2)) * math.exp(-(((z - 1.640) / 0.0155) ** 2))  # 鼻
        out += 0.010 * math.exp(-((x / 0.012) ** 2)) * math.exp(-(((z - 1.665) / 0.018) ** 2))
        out += 0.006 * math.exp(-((x / 0.040) ** 2)) * math.exp(-(((z - 1.695) / 0.010) ** 2))  # 眉
        out -= 0.010 * math.exp(-(((abs(x) - 0.032) / 0.016) ** 2)) * math.exp(-(((z - 1.670) / 0.013) ** 2))  # 眼窩
        out += 0.006 * math.exp(-((x / 0.024) ** 2)) * math.exp(-(((z - 1.583) / 0.013) ** 2))  # あご
        out += 0.004 * math.exp(-((x / 0.022) ** 2)) * math.exp(-(((z - 1.612) / 0.010) ** 2))  # 口
        return p + vec(0, out, 0)

    k.loft(
        "head",
        [Ring(vec(0, cy, z), hw, hh, 2.15) for z, hw, hh, cy in (
            (1.470, 0.064, 0.067, -0.014), (1.515, 0.060, 0.064, -0.008), (1.548, 0.061, 0.072, 0.002), (1.566, 0.060, 0.084, 0.012),
            (1.583, 0.060, 0.090, 0.014), (1.600, 0.064, 0.093, 0.012), (1.620, 0.069, 0.095, 0.010), (1.640, 0.073, 0.096, 0.008),
            (1.656, 0.0755, 0.097, 0.006), (1.672, 0.077, 0.098, 0.004), (1.690, 0.0785, 0.100, 0.002), (1.715, 0.080, 0.101, 0.0),
            (1.750, 0.079, 0.099, -0.003), (1.785, 0.067, 0.084, -0.005), (1.808, 0.045, 0.058, -0.006), (1.818, 0.016, 0.022, -0.006))],
        HEAD, "knit", w_head, segs=(28, 14, 8), start=-math.pi / 2, shape=face, caps=(False, True),
        keep=(None, (0, 1, 3, 4, 6, 7, 9, 10, 12, 14, 15), (0, 2, 5, 9, 12, 15)),
        density=1.5, opts={"eyes": True},
    )


def scarf(k: Kit) -> None:
    def wrap(theta: float, i: int, p: np.ndarray) -> np.ndarray:
        d = math.sin(theta * 3 + i * 1.3) * 0.006 + math.sin(theta * 5 - i * 2.1) * 0.004
        r = unit(vec(p[0], p[1], 0))
        front = max(0.0, r[1])
        return p + r * d + vec(0, front * 0.010, -front * front * 0.022 * (1 if i < 4 else 0.3))

    k.loft("scarf", [Ring(vec(0, cy, z), hw, hh, 2.1) for z, hw, hh, cy in (
        (1.430, 0.100, 0.096, 0.000), (1.455, 0.118, 0.116, 0.004), (1.485, 0.112, 0.116, 0.004), (1.510, 0.098, 0.106, 0.004),
        (1.538, 0.092, 0.104, 0.008), (1.560, 0.080, 0.098, 0.010))],
        CLOTH, "uniform", lambda p: {"neck": 0.5, "spine_02": 0.5} if p[2] < 1.50 else {"neck": 0.6, "head": 0.4},
        segs=(22, 12, 8), start=-math.pi / 2, shape=wrap, keep=(None, (0, 1, 3, 5), (0, 1, 3, 5)),
        density=0.9, opts={"size": 0.022, "fold": 0.006, "dust": 0.0})


# ── 頭の装備 ──
def dome(grow: float, rim: tuple[float, float, float], rz: float = 0.136, zc: float = 1.702):
    """頭を覆う丸い殻。rim は前、横、後ろのふちの高さ。"""

    def f(s: float, t: float) -> np.ndarray:
        a = s * math.tau
        c, si = math.cos(a), math.sin(a)
        side = si * si
        edge = (rim[0] if c > 0 else rim[2]) * (1 - side) + rim[1] * side
        # 耳の上は切り上げ、後ろへはなだらかに下ろす
        phi = t * math.acos(max(-1.0, min(1.0, (edge - zc) / rz)))
        sp = math.sin(phi)
        x = (0.105 + grow) * sp * (abs(si) ** 0.94) * (1 if si >= 0 else -1)
        y = (0.128 + grow) * sp * (abs(c) ** 0.97) * (1 if c >= 0 else -1) - 0.004
        return vec(x, y, zc + math.cos(phi) * (rz + grow))

    return f


def helmet(k: Kit) -> None:
    shell = dome(0.0, (1.694, 1.722, 1.632))
    k.sheet("shell", shell, HELMET, "helmet_cover", "head", grid=((28, 9), (16, 5), (10, 3)), wrap=True, polar=0.0,
            size=(0.7, 0.215), thick=0.013, density=1.15, sharp=45)
    # 側面のレール、前の暗視装置の台、後ろの電池入れ
    if True:
        k.push(rot(x=4), vec(0.109, -0.010, 1.748))
        k.box("rail", vec(0, 0, 0), (0.011, 0.118, 0.020), POLYMER, "hard", "head", axis="y", bevel=0.004, n=5, segs=(8, 4, 4),
              mirror=True, lods=2, opts={"rough": 0.55})
        k.box("rail_light", vec(0.0062, -0.006, 0.0), (0.0035, 0.050, 0.0065), LIGHT, "light", "head", axis="y", bevel=0.001, segs=(4, 4, 4), mirror=True)
        k.pop()
    k.push(rot(x=-14), vec(0, 0.118, 1.772))
    k.box("shroud", vec(0, 0.004, 0), (0.044, 0.016, 0.050), POLYMER, "hard", "head", bevel=0.005, n=5, segs=(8, 8, 4), lods=2)
    k.box("shroud_arm", vec(0, 0.014, -0.004), (0.020, 0.012, 0.026), METAL, "gun", "head", bevel=0.003, segs=(4, 4, 4), lods=1)
    k.pop()
    k.push(rot(x=12), vec(0, -0.134, 1.716))
    k.box("battery", vec(0, -0.008, 0), (0.078, 0.030, 0.052), GEAR, "nylon", "head", bevel=0.009, n=4, segs=(10, 8, 4), lods=2,
          opts={"lines": ((0.036, "flap"),), "dust": 0.0})
    k.box("strobe", vec(0, -0.026, 0.004), (0.046, 0.004, 0.0075), LIGHT, "light", "head", axis="x", bevel=0.001, segs=(4, 4, 4))
    k.pop()
    # あごひも
    for pts, nm in (
        ([vec(0.092, 0.030, 1.712), vec(0.078, 0.052, 1.640), vec(0.062, 0.075, 1.584), vec(0.0, 0.104, 1.562)], "chin_a"),
        ([vec(0.090, -0.050, 1.690), vec(0.080, 0.000, 1.630), vec(0.062, 0.070, 1.586)], "chin_b"),
    ):
        k.loft(nm, [Ring(p, 0.0020, 0.0075, 4, unit(vec(p[0] if p[0] > 0.01 else 0.02, 0.02 if p[0] > 0.01 else 0.1, 0)), vec(0, 0, 1)) for p in pts][::-1],
               STRAP, "webbing", "head", segs=(4, 4, 4), mirror=True, lods=1)


def goggles(k: Kit) -> None:
    shell = dome(0.016, (1.694, 1.722, 1.632))

    def lens_f(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.05
        p = shell((a / math.tau) % 1.0, 0.60 + (1 - t) * 0.0)
        w = 1 - abs(s - 0.5) ** 4 * 5
        z = 1.752 + (t - 0.5) * 0.058 * w
        r = 1.0 + 0.05 * (1 - (2 * t - 1) ** 2)
        return vec(p[0] * r * 1.01, p[1] * r * 1.01, z + 0.012 * math.cos(a))

    k.sheet("lens", lens_f, LENS, "lens", "head", grid=((14, 4), (8, 2), (4, 1)), thick=0.020, density=0.9, flip=True)
    border = [lens_f(i / 10, 0.0) for i in range(11)] + [lens_f(1, 0.5)] + [lens_f(1 - i / 10, 1.0) for i in range(11)] + [lens_f(0, 0.5)]
    border.append(border[0])
    k.tube("frame", border, 0.0062, PAD, "hard", "head", segs=(6, 4, 4), keep=(None, tuple(range(0, 25, 2)), None), lods=2)
    band = dome(0.004, (1.694, 1.722, 1.632))
    pts = []
    for i in range(13):
        s = 0.17 + 0.66 * i / 12
        p = band(s, 0.66)
        pts.append(vec(p[0], p[1], 1.752 + 0.010 * math.cos((i / 12 - 0.5) * math.pi)))
    k.loft("strap", [Ring(p, 0.0026, 0.012, 4, unit(vec(p[0], p[1], 0)), vec(0, 0, 1)) for p in pts][::-1],
           STRAP, "webbing", "head", segs=(4, 4, 4), keep=(None, (0, 3, 6, 9, 12), (0, 6, 12)), lods=2)


def eyewear(k: Kit) -> None:
    """目を覆うゴーグル。"""

    def f(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.5
        drop = 0.010 * math.exp(-((a / 0.16) ** 2)) * (1 - t)
        h = 0.046 * (1 - 0.35 * abs(s * 2 - 1) ** 3)
        z = 1.672 + (t - 0.5) * h + drop
        r = 1 + 0.035 * (1 - (2 * t - 1) ** 2)
        return vec(math.sin(a) * 0.088 * r, math.cos(a) * 0.118 * r + 0.006, z)

    k.sheet("lens", f, LENS, "lens", "head", grid=((14, 4), (8, 2), (4, 1)), thick=0.016, flip=True, density=1.0)
    border = [f(i / 10, 0.0) for i in range(11)] + [f(1, 0.5)] + [f(1 - i / 10, 1.0) for i in range(11)] + [f(0, 0.5)]
    border.append(border[0])
    k.tube("frame", border, 0.0055, PAD, "hard", "head", segs=(6, 4, 4), keep=(None, tuple(range(0, 25, 2)), None), lods=2)


def shield(k: Kit) -> None:
    """突入兵の防弾面と、首を守る垂れ。"""

    def f(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.35
        z = 1.745 - t * 0.185 * (1 - 0.18 * abs(s * 2 - 1) ** 3)
        r = 1 + 0.05 * math.sin(t * math.pi)
        y = (math.cos(a) * 0.140 + 0.010) * r + 0.012 * t
        return vec(math.sin(a) * 0.124 * r, y, z)

    k.sheet("visor", f, LENS, "lens", "head", grid=((14, 7), (8, 4), (5, 2)), thick=0.008, density=0.7)
    brow = [f(i / 12, 0.0) + vec(0, 0.002, 0.004) for i in range(13)]
    k.loft("brow", [Ring(p, 0.011, 0.014, 5, unit(vec(p[0], p[1], 0)), vec(0, 0, 1)) for p in brow], POLYMER, "hard", "head",
           segs=(8, 6, 4), keep=(None, (0, 2, 4, 6, 8, 10, 12), (0, 4, 8, 12)), caps=(True, True))
    chin = [f(i / 12, 1.0) for i in range(13)]
    k.loft("chin", [Ring(p, 0.006, 0.008, 4, unit(vec(p[0], p[1], 0)), vec(0, 0, 1)) for p in chin], POLYMER, "hard", "head",
           segs=(6, 4, 4), keep=(None, (0, 3, 6, 9, 12), None), caps=(True, True), lods=2)

    def nape(s: float, t: float) -> np.ndarray:
        a = math.pi + (s - 0.5) * 2.6
        g = 1 + t * 0.20
        return vec(math.sin(a) * 0.104 * g, math.cos(a) * 0.118 * g - 0.006, 1.665 - t * 0.130)

    k.sheet("nape", nape, HELMET, "nylon", lambda p: {"head": 0.6, "neck": 0.4} if p[2] > 1.58 else {"neck": 0.6, "spine_02": 0.4},
            grid=((12, 4), (7, 2), (4, 1)), thick=0.016, opts={"camo": 1.0, "lines": ((0.02, "seam"), (0.11, "stitch")), "dust": 0.0}, density=0.8)


def headset(k: Kit) -> None:
    k.loft("cup", [Ring(vec(x, 0.000, 1.655), a, b, 2.6, vec(0, 1, 0), vec(0, 0, 1)) for x, a, b in (
        (0.066, 0.030, 0.038), (0.088, 0.034, 0.043), (0.106, 0.033, 0.042), (0.114, 0.027, 0.035))],
        PAD, "hard", "head", segs=(14, 8, 6), keep=(None, None, (1, 3)), caps=(False, True), mirror=True, density=1.0,
        opts={"rough": 0.6, "camo": 0.0})
    k.tube("mic", [vec(-0.108, 0.020, 1.640), vec(-0.098, 0.066, 1.618), vec(-0.070, 0.104, 1.606), vec(-0.036, 0.122, 1.604)],
           [0.0035, 0.003, 0.003, 0.0055], POLYMER, "hard", "head", segs=(5, 4, 4), caps=(False, True), lods=1)


def cap(k: Kit) -> None:
    """つば付きの帽子。"""
    crown = dome(-0.006, (1.716, 1.706, 1.690), rz=0.128)
    k.sheet("crown", crown, CLOTH, "helmet_cover", "head", grid=((24, 7), (14, 4), (9, 3)), wrap=True, polar=0.0,
            size=(0.66, 0.190), thick=0.008, density=1.0)

    def brim(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.0
        r = 0.120 + t * 0.072 * (1 - 0.25 * abs(s * 2 - 1) ** 2.5)
        x = math.sin(a) * (0.098 + t * 0.030 * 0.5)
        return vec(x, math.cos(a) * r - 0.004, 1.716 - t * 0.014 - (x / 0.10) ** 2 * 0.020)

    k.sheet("brim", brim, CLOTH, "nylon", "head", grid=((12, 3), (7, 2), (4, 1)), thick=0.005, flip=True,
            opts={"camo": 1.0, "lines": ((0.045, "stitch"), (0.055, "stitch")), "dust": 0.0})
    k.box("patch", vec(0, 0.112, 1.765), (0.044, 0.010, 0.028), PATCH, "patch", "head", bevel=0.002, segs=(8, 4, 4), lods=1)
    k.box("cap_light", vec(0, -0.131, 1.728), (0.040, 0.005, 0.0075), LIGHT, "light", "head", axis="x", bevel=0.001, segs=(4, 4, 4))


def boonie(k: Kit) -> None:
    """つばの広い帽子と、肩へ垂れる偽装の布。"""
    crown = dome(0.000, (1.732, 1.728, 1.722), rz=0.124)
    k.sheet("crown", crown, CLOTH, "helmet_cover", "head", grid=((24, 7), (14, 4), (9, 2)), wrap=True, polar=0.0,
            size=(0.66, 0.175), thick=0.006, density=1.0)

    def brim(s: float, t: float) -> np.ndarray:
        a = s * math.tau
        wob = math.sin(a * 2 + 0.6) * 0.012 + math.sin(a * 3) * 0.006
        r = t * 0.072
        return vec(math.sin(a) * (0.104 + r), math.cos(a) * (0.126 + r) - 0.004, 1.734 - t * (0.020 - wob) + 0.006 * (1 - t))

    k.sheet("brim", brim, CLOTH, "uniform", "head", grid=((24, 3), (14, 2), (10, 1)), wrap=True, polar=0.116, thick=0.005,
            size=(0.9, 0.074), opts={"fold": 0.0012, "size": 0.02, "dust": 0.0})

    def veil(s: float, t: float) -> np.ndarray:
        """首の後ろを覆う垂れ。下は肩に乗って広がる。"""
        a = math.pi + (s - 0.5) * 3.9
        fold = math.sin(s * 23 + t * 1.5) * 0.0065 * (0.25 + t) + math.sin(s * 11 + 1.3) * 0.006 * t
        g = 1 + 0.10 * t + 0.34 * t * t
        drop = 0.262 - 0.05 * abs(s * 2 - 1) ** 1.5 + 0.012 * math.sin(s * 17)
        r = vec(math.sin(a) * (0.101 * g + fold), math.cos(a) * (0.120 * g + fold) - 0.006, 1.728 - t * drop)
        return r

    k.sheet("veil", veil, CLOTH, "uniform", lambda p: {"head": 1.0} if p[2] > 1.60 else {"neck": 0.45, "spine_02": 0.35, "head": 0.2} if p[2] > 1.50 else {"spine_02": 0.85, "neck": 0.15},
            grid=((26, 6), (14, 4), (7, 2)), thick=0.005, size=(0.52, 0.26), density=0.8, opts={"fold": 0.0025, "size": 0.05, "dust": 0.0})
    k.box("cap_light", vec(0, -0.1285, 1.752), (0.040, 0.005, 0.0075), LIGHT, "light", "head", axis="x", bevel=0.001, segs=(4, 4, 4))


# ── 胴の装備 ──
FRONT_BEND, BACK_BEND = 1.5, 1.15


def front_y(x: float, base: float = 0.166) -> float:
    return base - FRONT_BEND * x * x


def plate(top: float, bottom: float, half: float, shoulder: float, base: float, bend: float, sign: float):
    def f(s: float, t: float) -> np.ndarray:
        cut = ss(0.66, 1.0, t)
        hw = half * (1 - cut) + shoulder * cut
        hw *= 1 - 0.10 * ss(0.20, 0.0, t)
        x = (s * 2 - 1) * hw
        belly = 0.006 * math.sin(t * math.pi)
        return vec(x, sign * (base - bend * x * x + belly - 0.010 * ss(0.75, 1.0, t)), bottom + (top - bottom) * t)

    return f


def carrier(k: Kit, half: float, base: float, bottom: float = 1.060) -> None:
    k.sheet("front", plate(1.418, bottom, half, half * 0.60, base, FRONT_BEND, 1), VEST, "nylon", w_vest, grid=((10, 9), (6, 5), (4, 3)),
            thick=0.052, flip=True, opts={"camo": 0.35, "molle": (0.035, 0.235), "lines": ((0.345, "stitch"), (0.006, "stitch")), "dust": 0.35}, sharp=50)
    k.sheet("back", plate(1.430, bottom - 0.004, half, half * 0.62, base - 0.004, BACK_BEND, -1), VEST, "nylon", w_vest,
            grid=((10, 9), (6, 5), (4, 3)), thick=0.048, density=0.85, sharp=50,
            opts={"camo": 0.35, "molle": (0.030, 0.300), "lines": ((0.350, "stitch"),), "dust": 0.3})

    def side(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.35
        e = 2 / 2.7
        c, si = math.cos(a), math.sin(a)
        return vec(0.182 * abs(c) ** e, 0.136 * abs(si) ** e * (1 if si > 0 else -1), bottom + 0.022 + t * 0.125)

    k.sheet("cummerbund", side, VEST, "nylon", w_vest, grid=((10, 3), (6, 2), (3, 1)), thick=0.020, mirror=True, density=0.85,
            opts={"camo": 0.35, "molle": (0.008, 0.120), "dust": 0.3})
    top = half * 0.44
    pts = [vec(top, base - 0.040, 1.392), vec(top + 0.006, 0.088, 1.452), vec(top + 0.014, 0.036, 1.486), vec(top + 0.016, -0.030, 1.490),
           vec(top + 0.008, -0.088, 1.462), vec(top, -base + 0.040, 1.402)]
    k.loft("strap", [Ring(p, 0.030 if 0 < i < 5 else 0.026, 0.0095, 5) for i, p in enumerate(pts)],
           VEST, "nylon", lambda p: {"spine_02": 0.72, "clavicle_r": 0.28}, segs=(8, 6, 4), ref=vec(0, 0.35, 1), mirror=True,
           keep=(None, None, (0, 2, 3, 5)), density=0.9, opts={"camo": 0.35, "dust": 0.0})
    # 肩の識別灯
    k.push(rot(x=-2), vec(top + 0.019, 0.012, 1.501))
    k.box("shoulder_light", vec(0, 0, 0), (0.020, 0.040, 0.005), LIGHT, "light", "spine_02", axis="y", bevel=0.0015, segs=(4, 4, 4), mirror=True)
    k.pop()


def admin(k: Kit, base: float) -> None:
    k.push(rot(x=4), vec(0, base + 0.008, 1.322))
    k.box("admin", vec(0, 0, 0), (0.150, 0.026, 0.082), GEAR, "nylon", w_vest, n=5, bevel=0.007, segs=(10, 8, 4), lods=2,
          opts={"lines": ((0.060, "zip"),), "dust": 0.2})
    k.box("name", vec(0, 0.0135, 0.018), (0.094, 0.004, 0.026), PATCH, "webbing", w_vest, bevel=0.001, segs=(4, 4, 4), lods=1)
    k.pop()


def mag_pouch(k: Kit, name: str, x: float, z: float, base: float, size=(0.074, 0.036, 0.120), top: bool = True) -> None:
    k.push(rot(z=-math.degrees(math.atan(2 * FRONT_BEND * x))), vec(x, front_y(x, base) + size[1] * 0.42, z))
    k.box(name, vec(0, 0, 0), size, GEAR, "nylon", w_vest, n=5.5, bevel=0.008, segs=(10, 8, 4), bulge=0.03, island="pouch/mag",
          opts={"lines": ((size[2] * 0.80, "flap"), (size[2] * 0.20, "stitch")), "dust": 0.35, "molle": None})
    if top:
        k.box(f"{name}_mag", vec(0, -0.002, size[2] * 0.5 + 0.014), (0.056, 0.022, 0.042), POLYMER, "gun", w_vest, bevel=0.004, n=5,
              segs=(8, 4, 4), lods=2, island="pouch/magtop", opts={"slots": ((0.011, 0.16),), "chip": 0.4, "rough": 0.6})
        k.tube(f"{name}_tab", [vec(0, 0.019, size[2] * 0.30), vec(0, 0.022, size[2] * 0.50), vec(0, 0.008, size[2] * 0.5 + 0.038)], 0.0075,
               STRAP, "webbing", w_vest, flat=0.22, segs=(4, 4, 4), lods=1, island="pouch/tab")
    k.pop()


def vest(k: Kit) -> None:
    base = 0.166
    carrier(k, 0.146, base)
    admin(k, base)
    # 送信機と、そこから肩へ回る線
    k.push(rot(x=-6, y=4), vec(-0.094, 0.147, 1.395))
    k.box("ptt", vec(0, 0, 0), (0.034, 0.022, 0.050), POLYMER, "hard", w_vest, bevel=0.005, segs=(8, 4, 4), lods=2)
    k.pop()
    k.tube("cable", [vec(-0.094, 0.158, 1.372), vec(-0.118, 0.150, 1.330), vec(-0.142, 0.118, 1.352), vec(-0.142, 0.060, 1.420), vec(-0.112, -0.020, 1.500), vec(-0.088, -0.030, 1.560)],
           0.0035, POLYMER, "hard", lambda p: {"spine_02": 1.0} if p[2] < 1.52 else {"spine_02": 0.5, "neck": 0.5}, segs=(5, 4, 4), lods=1)
    k.push(None, vec(-0.158, 0.095, 1.215))
    k.box("radio_pouch", vec(0, 0, 0), (0.058, 0.044, 0.130), GEAR, "nylon", w_vest, bevel=0.008, n=5, segs=(10, 8, 4), lods=3,
          opts={"lines": ((0.085, "flap"),), "dust": 0.2})
    k.box("radio", vec(0, 0, 0.078), (0.046, 0.032, 0.040), POLYMER, "hard", w_vest, bevel=0.004, segs=(8, 4, 4), lods=2, opts={"lines": ((0.02, "x"),)})
    k.tube("antenna", [vec(-0.010, 0, 0.09), vec(-0.014, -0.02, 0.19), vec(-0.016, -0.05, 0.30)], [0.0055, 0.0045, 0.0030], POLYMER, "hard", "spine_02",
           segs=(6, 4, 3), caps=(False, True))
    k.pop()


def pouches(k: Kit) -> None:
    base = 0.166
    for i, x in enumerate((-0.084, 0.0, 0.084)):
        mag_pouch(k, f"mag{i}", x, 1.128, base)
    k.push(rot(z=-62), vec(0.164, 0.072, 1.135))
    k.box("utility", vec(0, 0.0, 0), (0.086, 0.050, 0.110), GEAR, "nylon", w_vest, n=4.5, bevel=0.010, segs=(10, 8, 4),
          opts={"lines": ((0.080, "zip"),), "dust": 0.3})
    k.pop()
    k.push(rot(z=58), vec(-0.172, 0.030, 1.115))
    k.box("smoke", vec(0, 0.010, 0), (0.046, 0.044, 0.100), GEAR, "nylon", w_vest, n=3, bevel=0.010, segs=(10, 6, 4), lods=2,
          opts={"lines": ((0.070, "flap"),), "dust": 0.3})
    k.pop()


def heavy(k: Kit) -> None:
    """突入兵の追加の装甲。肩、股、襟。"""
    heavy_arms(k)
    k.push(rot(x=-3), vec(0, 0.153, 0.950))
    k.box("groin", vec(0, 0, 0), (0.170, 0.030, 0.190), VEST, "nylon", "pelvis", n=4, bevel=0.012, taper=(0.62, 1.0), segs=(10, 8, 4),
          opts={"camo": 0.35, "lines": ((0.175, "seam"), (0.012, "stitch")), "dust": 0.5})
    k.pop()
    k.loft("collar", [Ring(vec(0, cy, z), hw, hh, 2.2) for z, hw, hh, cy in (
        (1.440, 0.128, 0.110, -0.004), (1.480, 0.114, 0.112, 0.000), (1.530, 0.100, 0.110, 0.004), (1.545, 0.090, 0.100, 0.004))],
        VEST, "nylon", lambda p: {"spine_02": 0.7, "neck": 0.3}, segs=(20, 12, 8), start=-math.pi / 2, keep=(None, None, (0, 2, 3)), density=0.8,
        opts={"camo": 0.35, "lines": ((0.018, "stitch"), (0.085, "seam")), "dust": 0.0})


def heavy_arms(k: Kit) -> None:
    def pad(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.5
        along = -0.030 + t * 0.165
        ex = unit(np.cross(vec(0, 1, 0), ARM))  # 腕の外側
        if ex[0] < 0:
            ex = -ex
        ey = unit(np.cross(ARM, ex))
        r = 0.084 + 0.010 * math.sin(t * math.pi) - 0.010 * (1 - t)
        return SHOULDER + ARM * along + (ex * math.cos(a) + ey * math.sin(a)) * r * (1 - 0.10 * abs(s * 2 - 1) ** 2)

    k.sheet("shoulder", pad, VEST, "nylon", lambda p: {"upper_arm_r": 0.85, "clavicle_r": 0.15}, grid=((10, 5), (6, 3), (4, 2)), thick=0.018, mirror=True,
            opts={"camo": 0.35, "lines": ((0.014, "stitch"), (0.150, "stitch")), "dust": 0.1}, density=0.9)


def rig(k: Kit) -> None:
    """軽装の胸掛け。"""
    def panel(s: float, t: float) -> np.ndarray:
        x = (s * 2 - 1) * 0.158
        return vec(x, 0.142 - 1.62 * x * x, 1.120 + t * 0.130)

    k.sheet("panel", panel, VEST, "nylon", w_vest, grid=((10, 3), (6, 2), (4, 1)), thick=0.018, flip=True,
            opts={"camo": 0.4, "molle": (0.02, 0.12), "dust": 0.3})
    for i, x in enumerate((-0.108, -0.036, 0.036, 0.108)):
        k.push(rot(z=-math.degrees(math.atan(2 * 1.62 * x))), vec(x, 0.158 - 1.62 * x * x, 1.170))
        k.box(f"mag{i}", vec(0, 0, 0), (0.066, 0.034, 0.118), GEAR, "nylon", w_vest, n=5, bevel=0.008, segs=(10, 8, 4), bulge=0.03, island="rig/mag",
              opts={"lines": ((0.082, "flap"), (0.020, "stitch")), "dust": 0.35})
        k.pop()
    for z, y, nm in ((1.118, 0.0, "waist"),):
        k.loft(nm, [Ring(vec(0, 0.004, z + d), 0.1565 + g, 0.1150 + g, 2.5) for d, g in ((-0.020, 0.0), (-0.017, 0.004), (0.017, 0.004), (0.020, 0.0))],
               STRAP, "webbing", w_vest, segs=(20, 12, 8), start=-math.pi / 2, density=0.7, keep=(None, None, (0, 3)))
    for s in (1,):
        pts = [vec(0.112, 0.128, 1.240), vec(0.104, 0.120, 1.350), vec(0.090, 0.082, 1.448), vec(0.082, 0.020, 1.480), vec(0.076, -0.050, 1.474),
               vec(0.050, -0.116, 1.390), vec(-0.020, -0.130, 1.280), vec(-0.100, -0.108, 1.140)]
        k.loft("harness", [Ring(p, 0.019, 0.0050, 4) for p in pts], STRAP, "webbing", w_torso, segs=(4, 4, 4), ref=vec(0, 0.6, 1), mirror=True,
               keep=(None, None, (0, 2, 4, 5, 7)))
    k.push(rot(x=8), vec(0.086, 0.000, 1.4885))
    k.box("shoulder_light", vec(0, 0, 0), (0.018, 0.036, 0.005), LIGHT, "light", "spine_02", axis="y", bevel=0.0015, segs=(4, 4, 4), mirror=True)
    k.pop()
    k.push(None, vec(-0.150, 0.060, 1.245))
    k.box("radio", vec(0, 0, 0), (0.044, 0.034, 0.105), POLYMER, "hard", w_vest, bevel=0.005, segs=(8, 4, 4), lods=2, opts={"lines": ((0.07, "x"),)})
    k.tube("antenna", [vec(0, 0, 0.05), vec(-0.006, -0.02, 0.16), vec(-0.008, -0.05, 0.27)], [0.005, 0.0042, 0.003], POLYMER, "hard", "spine_02", segs=(6, 4, 3), caps=(False, True))
    k.pop()


def belt(k: Kit) -> None:
    k.loft("belt", [Ring(vec(0, -0.003, 1.004 + d), 0.1635 - d * 0.20 + g, 0.1155 - d * 0.13 + g, 2.45) for d, g in ((-0.024, 0.0), (-0.021, 0.007), (0.021, 0.007), (0.024, 0.0))],
           STRAP, "webbing", "pelvis", segs=(24, 14, 8), start=-math.pi / 2, density=0.7, keep=(None, None, (0, 2)))
    k.box("buckle", vec(0, 0.123, 1.004), (0.056, 0.012, 0.040), METAL, "gun", "pelvis", bevel=0.004, segs=(8, 4, 4), lods=2)
    for nm, x, y, a, size, lods, lines in (
        ("ifak", 0.150, -0.078, -125, (0.120, 0.058, 0.110), 3, ((0.085, "zip"),)),
        ("dump", -0.158, -0.064, 120, (0.110, 0.050, 0.130), 3, ((0.118, "flap"),)),
        ("frag", -0.150, 0.066, 52, (0.060, 0.050, 0.078), 2, ((0.050, "flap"),)),
        ("tool", 0.158, 0.060, -56, (0.046, 0.034, 0.090), 2, ((0.060, "flap"),)),
    ):
        k.push(rot(z=a), vec(x, y, 0.975))
        k.box(nm, vec(0, size[1] * 0.5 - 0.004, 0), size, GEAR, "nylon", "pelvis", n=4.2, bevel=0.010, segs=(10, 8, 4), bulge=0.03, lods=lods,
              opts={"lines": lines, "dust": 0.45, "sag": 0.003})
        k.pop()
    # 腿の拳銃
    k.push(rot(x=4, z=-4), vec(0.212, 0.012, 0.800))
    k.box("holster", vec(0, 0, 0), (0.038, 0.072, 0.165), PAD, "hard", "thigh_r", n=4, bevel=0.008, taper=(0.72, 1.0), segs=(10, 6, 4), lods=2,
          opts={"lines": ((0.11, "x"),), "dust": 0.4})
    k.box("pistol", vec(0, -0.020, 0.105), (0.026, 0.046, 0.072), POLYMER, "gun", "thigh_r", n=4, bevel=0.006, shear=(0, -0.022), segs=(8, 4, 4), lods=2,
          opts={"grip": True})
    k.pop()
    for z, nm in ((0.775, "a"), (0.845, "b")):
        r = 0.098 if nm == "b" else 0.094
        k.loft(f"leg_strap_{nm}", [Ring(vec(0.099, 0.003, z + d), r + g, r + 0.010 + g, 2.2) for d, g in ((-0.013, 0.0), (-0.011, 0.004), (0.011, 0.004), (0.013, 0.0))],
               STRAP, "webbing", "thigh_r", segs=(16, 8, 4), lods=1, density=0.6, island="belt/leg_strap")
    accents(k)


def accents(k: Kit) -> None:
    """両腕の腕章。どの兵種にも必ず付く、敵味方の目印。"""
    k.loft("armband", [Ring(SHOULDER + ARM * s, r, r + 0.001, 2.1) for s, r in ((0.096, 0.0655), (0.099, 0.0690), (0.158, 0.0655), (0.161, 0.0610))],
           ACCENT, "accent", "upper_arm_r", segs=(16, 10, 7), start=math.pi, ref=vec(0, 1, 0), mirror=True, keep=(None, None, (0, 3)), density=0.9)


def elbowpads(k: Kit) -> None:
    back = unit(-HAND_T * 0.9 - HAND_N * 0.42)
    side = np.cross(ARM, back)

    def f(s: float, t: float) -> np.ndarray:
        a, b = (s - 0.5) * 2.1, t - 0.5
        r = 0.0655 + 0.008 * math.sin(t * math.pi) * (1 - abs(s * 2 - 1) ** 2)
        return ELBOW + ARM * (b * 0.136 * (1 - 0.22 * abs(s * 2 - 1) ** 2)) + (back * math.cos(a) + side * math.sin(a)) * r

    def w(p: np.ndarray) -> dict[str, float]:
        b = ss(-0.06, 0.06, float((p - ELBOW) @ ARM))
        return {"upper_arm_r": 1 - b, "forearm_r": b}

    k.sheet("pad", f, PAD, "hard", w, grid=((8, 6), (5, 3), (3, 2)), thick=0.012, mirror=True,
            opts={"lines": ((0.034, "x"), (0.100, "x")), "dust": 0.5, "chip": 0.6, "rough": 0.60})
    for d, nm in ((-0.046, "a"), (0.048, "b")):
        k.loft(f"strap_{nm}", [Ring(ELBOW + ARM * (d + e), 0.0590 + g, 0.0600 + g, 2.1) for e, g in ((-0.011, 0), (-0.009, 0.004), (0.009, 0.004), (0.011, 0))],
               STRAP, "webbing", w, segs=(12, 8, 4), ref=vec(0, 1, 0), lods=1, mirror=True, density=0.6, island="elbowpads/strap")


def kneepads(k: Kit) -> None:
    def f(s: float, t: float) -> np.ndarray:
        a = (s - 0.5) * 2.35
        h = 0.176 * (1 - 0.16 * abs(s * 2 - 1) ** 2)
        z = 0.500 + (t - 0.5) * h
        r = 0.088 + 0.010 * math.sin(t * math.pi) + 0.004 * math.cos(a * 2)
        return vec(0.104 + math.sin(a) * r * 0.92, 0.010 + math.cos(a) * r, z)

    w = lambda p: {"shin_r": 0.55, "thigh_r": 0.45} if p[2] > 0.49 else {"shin_r": 0.8, "thigh_r": 0.2}
    k.sheet("pad", f, PAD, "hard", w, grid=((10, 6), (6, 4), (3, 2)), thick=0.016, flip=True, mirror=True,
            opts={"lines": ((0.045, "x"), (0.130, "x")), "dust": 1.0, "chip": 0.5, "rough": 0.62})

    def cap_f(s: float, t: float) -> np.ndarray:
        a, b = (s * 2 - 1), (t * 2 - 1)
        keep_round = math.sqrt(1 - 0.5 * min(1.0, a * a * b * b))
        p = f(0.5 + a * 0.30 * keep_round, 0.5 + b * 0.29 * keep_round)
        return p + vec(0, 0.011 * (1 - 0.35 * (a * a + b * b)), 0)

    k.sheet("cap", cap_f, PAD, "hard", w, grid=((8, 6), (4, 3), (2, 2)), thick=0.014, flip=True, mirror=True, lods=2,
            opts={"dust": 1.0, "chip": 0.8, "rough": 0.50})
    for z, nm in ((0.548, "a"), (0.452, "b")):
        k.loft(f"strap_{nm}", [Ring(vec(0.104, 0.008, z + d), 0.0745 + g, 0.0805 + g, 2.2) for d, g in ((-0.014, 0), (-0.012, 0.004), (0.012, 0.004), (0.014, 0))],
               STRAP, "webbing", w, segs=(14, 8, 4), lods=1, mirror=True, density=0.6, island="kneepads/strap")


# ── 背のう ──
def pack_shell(k: Kit, c: np.ndarray, size: tuple[float, float, float], zone: int, lines) -> None:
    k.box("shell", c, size, zone, "nylon", "spine_02", n=3.8, bevel=0.030, segs=(16, 10, 6), mid=2, bulge=0.05,
          opts={"lines": lines, "camo": 0.5 if zone == VEST else 0.0, "sag": 0.005, "dust": 0.35}, density=0.72)


def back_light(k: Kit, y: float, z: float) -> None:
    k.box("back_light", vec(0, y, z), (0.090, 0.006, 0.009), LIGHT, "light", "spine_02", axis="x", bevel=0.001, segs=(4, 4, 4))


def pack_small(k: Kit) -> None:
    pack_shell(k, vec(0, -0.212, 1.270), (0.250, 0.112, 0.330), GEAR, ((0.255, "zip"), (0.110, "seam")))
    k.box("pocket", vec(0, -0.276, 1.205), (0.190, 0.040, 0.165), GEAR, "nylon", "spine_02", n=4, bevel=0.016, segs=(12, 8, 4), lods=2,
          opts={"lines": ((0.120, "zip"),), "dust": 0.35, "sag": 0.003, "molle": (0.012, 0.105)})
    for x in (-0.075, 0.075):
        k.loft(f"comp{x > 0}", [Ring(vec(x, y, z), 0.011, 0.0025, 4) for y, z in ((-0.155, 1.105), (-0.262, 1.112), (-0.303, 1.200), (-0.302, 1.290), (-0.276, 1.390), (-0.200, 1.440))],
               STRAP, "webbing", "spine_02", segs=(4, 4, 4), ref=vec(0, 1, 0.3), lods=1, island="pack_small/comp")
    back_light(k, -0.2755, 1.372)


def pack_big(k: Kit) -> None:
    pack_shell(k, vec(0, -0.228, 1.270), (0.315, 0.140, 0.440), GEAR, ((0.335, "flap"), (0.160, "seam")))
    k.box("pocket", vec(0, -0.306, 1.190), (0.230, 0.042, 0.190), GEAR, "nylon", "spine_02", n=4, bevel=0.016, segs=(12, 8, 4), lods=2,
          opts={"lines": ((0.140, "zip"),), "dust": 0.4, "sag": 0.003})
    for x in (-0.182, 0.182):
        k.box(f"side{x > 0}", vec(x, -0.222, 1.170), (0.060, 0.092, 0.190), GEAR, "nylon", "spine_02", n=3.4, bevel=0.014, segs=(10, 8, 4), island="pack_big/side",
              opts={"lines": ((0.140, "flap"),), "dust": 0.4})
    k.loft("roll", [Ring(vec(x, -0.220, 1.520), r, r * 0.9, 2.1, vec(0, 1, 0), vec(0, 0, 1)) for x, r in ((-0.170, 0.030), (-0.160, 0.048), (0.0, 0.051), (0.160, 0.048), (0.170, 0.030))],
           CLOTH, "uniform", "spine_02", segs=(12, 8, 5), caps=(True, True), keep=(None, None, (0, 4)), density=0.7, opts={"fold": 0.004, "size": 0.03, "dust": 0.2})
    back_light(k, -0.302, 1.420)


def pack_medic(k: Kit) -> None:
    pack_shell(k, vec(0, -0.218, 1.260), (0.300, 0.124, 0.370), GEAR, ((0.290, "zip"), (0.070, "seam")))
    k.box("pocket", vec(0, -0.285, 1.225), (0.215, 0.034, 0.215), GEAR, "nylon", "spine_02", n=4, bevel=0.014, segs=(12, 8, 4), lods=2,
          opts={"lines": ((0.170, "zip"),), "dust": 0.3, "sag": 0.003})

    def cross(s: float, t: float) -> np.ndarray:
        return vec((0.5 - s) * 0.120, -0.3035, 1.170 + t * 0.120)

    k.sheet("cross", cross, PATCH, "patch", "spine_02", grid=((1, 1), (1, 1), (1, 1)), thick=0.003, flip=True, density=1.0)
    k.push(rot(z=-math.degrees(math.atan(2 * FRONT_BEND * 0.06))), vec(0.060, front_y(0.060) + 0.020, 1.328))
    k.sheet("cross_front", lambda s, t: vec((s - 0.5) * 0.046, 0.004, (t - 0.5) * 0.046), PATCH, "patch", "spine_02", grid=((1, 1), (1, 1), (1, 1)), thick=0.002, flip=True, lods=2, density=1.2)
    k.pop()
    back_light(k, -0.2855, 1.405)


# ── 銃。原点は握把の中ほど、+Y が銃口 ──
def gun(k: Kit, kind: str) -> None:
    w, mag = "weapon", "magazine"
    k.push(None, WEAPON)
    g = lambda name, c, size, zone=METAL, paint="gun", bone=w, **kw: k.box(name, c, size, zone, paint, bone, **{"axis": "y", "bevel": 0.004, "n": 6, "segs": (8, 8, 4), **kw})
    barrel = lambda name, y0, y1, r, z=0.062, zone=METAL, segs=(10, 6, 4), **kw: k.loft(
        name, [Ring(vec(0, y, z), q, q, 2, vec(-1, 0, 0), vec(0, 0, 1)) for y, q in ((y0, r), (y1 - 0.002, r), (y1, r * 0.8))], zone, "gun", w, segs=segs, caps=(True, True),
        keep=(None, None, (0, 2)), **kw)
    long = {"gun_rifle": 0.0, "gun_breacher": -0.07, "gun_carbine": -0.06, "gun_marksman": 0.10, "gun_support": 0.06}[kind]
    # 機関部と握把
    g("upper", vec(0, 0.055, 0.066), (0.036, 0.215, 0.044), opts={"side": True, "slots": ()})
    g("lower", vec(0, 0.040, 0.034), (0.032, 0.170, 0.034), POLYMER if kind == "gun_carbine" else METAL, n=5)
    k.push(rot(x=-16), vec(0, -0.008, -0.012))
    k.box("grip", vec(0, 0, -0.012), (0.030, 0.040, 0.100), POLYMER, "gun", w, n=3.2, bevel=0.007, segs=(10, 6, 4), opts={"grip": True, "rough": 0.62, "chip": 0.3})
    k.pop()
    k.tube("guard", [vec(0, 0.014, 0.016), vec(0, 0.018, -0.014), vec(0, 0.040, -0.022), vec(0, 0.064, -0.012), vec(0, 0.068, 0.018)], 0.0055, METAL, "gun", w,
           flat=0.5, segs=(4, 4, 4), lods=1)
    k.box("rail", vec(0, (0.405 + long - 0.050) / 2 if kind != "gun_breacher" else 0.06, 0.0915), (0.021, 0.455 + long if kind != "gun_breacher" else 0.21, 0.009), METAL, "gun", w, axis="y", bevel=0.0015, segs=(4, 4, 4), lods=2,
          opts={"slots": ((0.010, 0.22),)})
    hg0, hg1 = 0.160, 0.420 + long
    if kind == "gun_marksman":
        g("hand", vec(0, (hg0 + hg1) / 2, 0.060), (0.046, hg1 - hg0, 0.050), POLYMER, n=3.5, segs=(10, 8, 4), opts={"slots": ((0.040, 0.20),), "side": True, "rough": 0.6})
        barrel("barrel", hg1 - 0.01, 0.690, 0.0105)
        barrel("brake", 0.690, 0.745, 0.0160, opts={"slots": ((0.014, 0.18),)})
    elif kind == "gun_support":
        g("hand", vec(0, (hg0 + hg1) / 2, 0.056), (0.054, hg1 - hg0, 0.056), METAL, n=4, segs=(10, 8, 4), opts={"slots": ((0.030, 0.22),), "side": True})
        barrel("barrel", hg1 - 0.01, 0.660, 0.0125)
        barrel("brake", 0.655, 0.710, 0.0170, opts={"slots": ((0.012, 0.2),)})
        g("feed", vec(0, 0.085, 0.100), (0.050, 0.180, 0.020), METAL)
        k.box("drum", vec(-0.004, 0.085, -0.052), (0.082, 0.130, 0.125), POLYMER, "gun", mag, n=4.5, bevel=0.012, segs=(10, 8, 4), opts={"rough": 0.66, "chip": 0.5})
        k.tube("belt", [vec(-0.030, 0.085, 0.010), vec(-0.044, 0.085, 0.045), vec(-0.032, 0.085, 0.086)], 0.020, METAL, "gun", mag, flat=0.35, segs=(6, 4, 4), lods=2, opts={"slots": ((0.008, 0.2),)})
        for s, nm in ((1, "a"), (-1, "b")):
            k.tube(f"bipod_{nm}", [vec(0.012 * s, 0.440, 0.040), vec(0.024 * s, 0.330, 0.018), vec(0.030 * s, 0.250, 0.010)], [0.006, 0.0065, 0.009], METAL, "gun", w, segs=(6, 4, 4), caps=(False, True), lods=2, island="gun/bipod")
    elif kind == "gun_breacher":
        g("hand", vec(0, 0.285, 0.046), (0.048, 0.180, 0.046), POLYMER, n=3.2, segs=(10, 8, 4), opts={"slots": ((0.016, 0.30),), "rough": 0.66})
        barrel("barrel", 0.150, 0.520, 0.0135, z=0.070)
        barrel("tubemag", 0.150, 0.470, 0.0140, z=0.040)
        g("clamp", vec(0, 0.440, 0.056), (0.030, 0.022, 0.058), lods=2)
        for i in range(4):
            k.loft(f"shell{i}", [Ring(vec(0.026, 0.02 + i * 0.026, z), 0.0100, 0.0100) for z in (0.036, 0.092)], STRAP if i % 2 else METAL, "gun", w, segs=(7, 4, 4), caps=(True, True), lods=1, island=f"gun/shell{i % 2}")
    else:
        g("hand", vec(0, (hg0 + hg1) / 2, 0.061), (0.046, hg1 - hg0, 0.050), POLYMER if kind == "gun_carbine" else METAL, n=3.4, segs=(10, 8, 4),
          opts={"slots": ((0.034, 0.20),), "side": True, "rough": 0.55})
        if kind == "gun_carbine":
            barrel("suppressor", hg1 - 0.01, hg1 + 0.190, 0.0190, segs=(12, 8, 5))
        else:
            barrel("barrel", hg1 - 0.01, 0.560, 0.0095)
            barrel("brake", 0.555, 0.610, 0.0140, opts={"slots": ((0.013, 0.18),)})
    # 弾倉
    if kind in ("gun_rifle", "gun_carbine", "gun_marksman"):
        deep = {"gun_rifle": 0.170, "gun_carbine": 0.150, "gun_marksman": 0.115}[kind]
        k.push(rot(x=-9), vec(0, 0.090, 0.030))
        rings = []
        for i in range(5):
            t = i / 4
            bend = 0.030 * t * t if kind != "gun_marksman" else 0.004 * t
            rings.append(Ring(vec(0, bend, -deep * t), 0.0125, 0.0300, 6, vec(-1, 0, 0), vec(0, 1, 0)))
        k.loft("mag", rings, POLYMER, "gun", mag, segs=(8, 8, 4), start=-math.pi * 0.875, caps=(False, True), keep=(None, (0, 2, 4), (0, 4)),
               opts={"slots": ((0.028, 0.10),), "rough": 0.64, "chip": 0.45})
        k.pop()
    # 床尾
    if kind == "gun_breacher":
        k.tube("stock", [vec(0, -0.045, 0.060), vec(0, -0.120, 0.050), vec(0, -0.230, 0.030), vec(0, -0.262, 0.024)], [0.017, 0.019, 0.030, 0.032], POLYMER, "gun", w, segs=(10, 6, 4), caps=(False, True), opts={"rough": 0.66})
    else:
        barrel("buffer", -0.230, -0.050, 0.0150, z=0.060)
        g("stock", vec(0, -0.190, 0.044), (0.040, 0.150, 0.066 if kind != "gun_marksman" else 0.084), POLYMER, n=4.5, taper=(1.12, 0.82), segs=(10, 8, 4),
          opts={"rough": 0.64, "lines": (), "slots": ((0.060, 0.08),), "side": True})
        g("butt", vec(0, -0.272, 0.034), (0.038, 0.020, 0.112), PAD, paint="hard", n=4, bevel=0.005, segs=(8, 4, 4), lods=2)
    # 照準器
    if kind in ("gun_marksman", "gun_support"):
        r = 0.0165 if kind == "gun_marksman" else 0.014
        y0, y1 = (-0.045, 0.205) if kind == "gun_marksman" else (-0.010, 0.120)
        k.loft("scope", [Ring(vec(0, y, 0.128), q, q, 2, vec(-1, 0, 0), vec(0, 0, 1)) for y, q in (
            (y0, r * 1.15), (y0 + 0.045, r * 1.2), (y0 + 0.060, r * 0.85), ((y0 + y1) / 2, r * 0.85), (y1 - 0.060, r * 0.85), (y1 - 0.045, r * 1.45), (y1, r * 1.5))],
            METAL, "gun", w, segs=(12, 8, 5), caps=(True, True), keep=(None, (0, 1, 3, 5, 6), (0, 6)))
        k.loft("scope_lens", [Ring(vec(0, y, 0.128), r * 1.28, r * 1.28, 2, vec(-1, 0, 0), vec(0, 0, 1)) for y in (y1 - 0.001, y1 + 0.0012)], LENS, "lens", w, segs=(12, 8, 4), caps=(False, True), lods=2)
        g("mount", vec(0, (y0 + y1) / 2, 0.104), (0.022, 0.075, 0.026), lods=2)
        g("turret", vec(0, (y0 + y1) / 2, 0.146), (0.018, 0.020, 0.018), lods=1)
    else:
        g("sight", vec(0, 0.060, 0.120), (0.036, 0.058, 0.046), n=5, segs=(8, 6, 4), opts={"chip": 0.6})
        k.box("sight_lens", vec(0, 0.0895, 0.124), (0.026, 0.0025, 0.030), LENS, "lens", w, bevel=0.0006, n=4, segs=(8, 4, 4), lods=2)
        if kind != "gun_breacher":
            g("front_sight", vec(0, hg1 - 0.020, 0.108), (0.008, 0.016, 0.030), lods=1)
    if kind in ("gun_rifle", "gun_carbine"):
        k.push(None, vec(0.030, hg1 - 0.055, 0.070))
        barrel("torch", -0.035, 0.040, 0.0105, z=0.0, lods=2)
        k.pop()
        g("peq", vec(0, hg1 - 0.090, 0.104), (0.038, 0.060, 0.020), POLYMER, lods=2)
    if kind in ("gun_rifle", "gun_carbine", "gun_marksman"):
        k.box("ejector", vec(0.0185, 0.060, 0.070), (0.003, 0.055, 0.018), METAL, "gun", w, axis="y", bevel=0.0008, segs=(4, 4, 4), lods=1)
        k.box("charge", vec(0, -0.050, 0.080), (0.040, 0.018, 0.010), METAL, "gun", w, axis="y", bevel=0.002, segs=(4, 4, 4), lods=1)
    k.pop()


def prop(k: Kit) -> None:
    """投げる手榴弾。投げる動きの間だけ見せる。"""
    k.push(None, PROP)
    k.loft("grenade", [Ring(vec(0, 0, z), r, r) for z, r in ((-0.048, 0.014), (-0.040, 0.026), (-0.010, 0.032), (0.020, 0.028), (0.032, 0.013), (0.048, 0.012))],
           GEAR, "hard", "prop", segs=(10, 6, 4), caps=(True, True), keep=(None, None, (0, 2, 5)))
    k.pop()


def build(k: Kit, module: str) -> None:
    k.module = module
    if module.startswith("gun_"):
        gun(k, module)
    else:
        globals()[module](k)


MODULES = ("prop",) + tuple(dict.fromkeys(m for mods in VARIANTS.values() for m in mods))
