"""stage.ts の PropKind の形と、手元に置く小さな物。原点は buildProp() の中心、寸法は当たり判定に合わせる。"""
import math
import random

import bmesh

from mathutils import Vector as V

import layers as L
from cover import both
from kit import Module, bounds, import_model, place_model


# ── 乗り物 ──
SEDAN = [
    (-2.0, .78, .55, .57, .74), (-1.9, .88, .84, .86, .8), (-1.28, .92, .90, .93, .8), (-.66, .92, .90, 1.27, .64),
    (.28, .92, .88, 1.30, .64), (.98, .91, .86, .90, .78), (1.82, .86, .74, .79, .74), (2.0, .74, .5, .53, .7),
]
VAN = [
    (-2.0, .84, .84, .9, .8), (-1.93, .93, .93, 1.24, .82), (-1.2, .95, .93, 1.3, .8), (.2, .95, .93, 1.3, .8), (.9, .95, .92, 1.28, .78),
    (1.52, .94, .9, .95, .8), (1.9, .9, .72, .78, .78), (2.0, .8, .46, .5, .74),
]


def section(w, belt, roof, rw):
    return [(w * .88, .24), (w * .99, .46), (w, belt - .08 if belt > .6 else belt - .02), (w * .97, belt), (w * rw if roof > belt + .1 else w * .93, roof), (w * rw * .45, roof + .025), (0, roof + .03)]


def wheel(m, x, z, r, w, flat=0, detail=True):
    s = 1 if z > 0 else -1
    m.cyl((x, r - flat, z - w / 2), r, w, 14, 'rubber', axis='z')
    m.cyl((x, r - flat, z + s * (w / 2 - .01) - .01), r * .58, .02, 10, 'metal', axis='z', detail=detail)
    m.cyl((x, r - flat, z + s * (w / 2 + .004) - .01), r * .2, .02, 6, 'rubber', axis='z', detail=True)


def car(stations, part, glass_rows, lx=2.0, van=False):
    """part: 0=全体、-1=後ろ半分、1=前半分"""
    def f(m, l):
        cut = .0
        st = []
        for a, b in zip(stations, stations[1:]):
            st.append(a)
            if part and a[0] < cut < b[0]:
                t = (cut - a[0]) / (b[0] - a[0])
                st.append(tuple(p + (q - p) * t for p, q in zip(a, b)))
        st.append(stations[-1])
        if part:
            st = [s for s in st if (s[0] <= cut + 1e-6 if part < 0 else s[0] >= cut - 1e-6)]
        xs = [s[0] for s in st]

        def pick(i, k):
            if i < 0:
                return ('rubber', 0)
            a, b = st[i], st[i + 1]
            side = a[2] + .1 < a[3] or b[2] + .1 < b[3]
            slope = abs(a[3] - b[3]) > .2
            if k == 3 and side and not (van and a[0] < .1 and abs(a[0]) > .1 and glass_rows == 1 and a[0] < -1.0):
                return ('glass', 0)
            if k >= 4 and slope and max(a[3], b[3]) > 1.1:
                return ('glass', 0)
            return ('paint', 1)
        m.loft([(s[0], section(*s[1:])) for s in st], pick, 30)
        # 床下の影と骨
        m.box(((xs[0] + xs[-1]) / 2, .24, 0), (xs[-1] - xs[0] - .2, .1, 1.5), 'rubber', bevel=0)
        for x in (-1.26, 1.28):
            if not xs[0] <= x <= xs[-1]:
                continue
            for z in (-1, 1):
                m.cyl((x, .33, z * .90 - .025), .40, .05, 16, 'rubber', axis='z')
                wheel(m, x, z * .86, .32, .2, .02 if (x > 0) == (z > 0) else .07)
        for z in (-1, 1):
            zz = z * .935
            face = 'z' if z > 0 else '-z'
            for x, y0, y1 in ((-.62, .3, .86), (.28, .3, .86), (.96, .3, .8)):
                if xs[0] < x < xs[-1]:
                    m.box((x, (y0 + y1) / 2, z * .914), (.014, y1 - y0, .02), 'rubber', bevel=0, detail=True)
            for x in (-.48, .42):
                if xs[0] < x < xs[-1]:
                    m.box((x, .74, z * .928), (.16, .025, .02), 'metal', bevel=.004, detail=True)
            if xs[0] < .9 < xs[-1]:
                m.box((.9, .95, z * .97), (.1, .1, .14), 'paint', None, 1, .02, detail=True)
            for x0, x1, y0, y1 in ((-.66, -1.26, 1.27, .92), (-.66, -.66, 1.27, .9), (.26, .98, 1.29, .88)):
                if xs[0] <= x0 <= xs[-1] and xs[0] <= x1 <= xs[-1]:
                    m.tube([(x0, y0, z * .62), (x1, y1, z * .87)], .025, 4, 'paint', 1, detail=True, caps=False)
            m.box(((xs[0] + xs[-1]) / 2, .3, z * .86), (xs[-1] - xs[0] - .5, .07, .1), 'rubber', bevel=.01, detail=True)
        if xs[-1] > 1.5:
            m.box((1.97, .42, 0), (.14, .18, 1.62), 'rubber', bevel=.03)
            m.quad((2.005, .62, 0), .9, .13, 'tech', 'grilleCar', 'x')
            for z in (-1, 1):
                m.quad((1.99, .63, z * .62), .26, .16, 'tech', 'headlight', 'x')
            m.quad((2.045, .42, 0), .34, .17, 'tech', 'plate', 'x', detail=True)
            if not part:
                m.box((.93, .9, .2), (.02, .02, .5), 'rubber', rot=(0, 20, 0), bevel=0, detail=True)
        if xs[0] < -1.5:
            m.box((-1.98, .42, 0), (.14, .18, 1.62), 'rubber', bevel=.03)
            for z in (-1, 1):
                m.quad((-1.985, .68, z * .66), .2, .2, 'tech', 'taillight', '-x')
            m.quad((-2.0, .7, 0), .34, .17, 'tech', 'plate', '-x', detail=True)
    return f


def barricade(side):
    """半分の車に板と土のうを積んだ、道をふさぐ車。中心は半分の箱の中心"""
    base = car(VAN if side > 0 else SEDAN, side, 1, van=side > 0)

    def f(m, l):
        n0 = len(m.lods[l])
        base(m, l)
        # 車の半分(長さ2.0)を、箱の長さ2.4へ伸ばして中心を合わせる
        for t in m.lods[l][n0:]:
            for i, r in enumerate(t):
                x, y, z = r[0]
                t[i] = ((x * 1.18 - side * 1.16, y * .93, z), *r[1:])
        r = random.Random(4 + side)
        for z in (-1, 1):
            m.box((0, .62, z * .985), (1.9, .3, .035), 'wood', 'x', bevel=.006, rot=(0, 0, 3 * z), detail=True)
            m.box((.1, .98, z * .97), (1.7, .24, .035), 'timber', 'x', bevel=.006, rot=(0, 0, -4), detail=True)
        for i in range(4):
            m.box((-.7 + i * .46 + r.random() * .05, 1.2, (r.random() - .5) * .5), (.44, .15, .3), 'burlap', 'x', bevel=.05, rot=(0, r.random() * 24 - 12, 0), detail=True)
    return f


def truck_cab(mil):
    def f(m, l):
        # 当たり判定 2.0 x 2.5 x 2.5。車体の前は -x
        w, tint = 1.16, 1
        st = [(-1.0, w * .96, 1.1, 1.14, .9), (-.93, w, 1.42, 1.47, .94), (-.55, w, 1.48, 2.36, .86), (.5, w, 1.46, 2.42, .88), (.72, w, 1.46, 2.38, .88)]
        if mil:
            st = [(-1.0, w * .8, 1.0, 1.2, .9), (-.94, w * .84, 1.24, 1.32, .9), (-.28, w * .9, 1.34, 1.42, .9), (.02, w, 1.4, 2.34, .9), (.72, w, 1.4, 2.4, .92)]

        def sec(w, belt, roof, rw):
            return [(w * .96, .55), (w, .8), (w, belt), (w * rw if roof > belt + .1 else w * .96, roof), (w * .4, roof + .05), (0, roof + .055)]

        def pick(i, k):
            if i < 0:
                return ('paint', 1)
            a, b = st[i], st[i + 1]
            if k == 2 and (a[3] > a[2] + .3 and b[3] > b[2] + .3 or abs(a[3] - b[3]) > .5):
                return ('glass', 0)
            if k >= 3 and abs(a[3] - b[3]) > .5:
                return ('glass', 0)
            return ('paint', tint)
        m.loft([(s[0], sec(*s[1:])) for s in st], pick, 30)
        m.box((-.12, .6, 0), (1.7, .3, 1.0), 'rubber', bevel=0)
        for z in (-1, 1):
            wheel(m, -.25, z * 1.0, .5, .3)
            m.box((-.25, 1.06, z * 1.07), (1.15, .08, .24), 'paint', 'x', 1, .02, detail=True)
            m.box((-.72, 1.72, z * 1.26), (.05, .36, .2), 'rubber', bevel=.02, detail=True)
            m.tube([(-.6, 1.4, z * 1.14), (-.72, 1.5, z * 1.26), (-.72, 1.9, z * 1.26)], .014, 4, 'rubber', detail=True)
            m.quad((-1.005, .84, z * .86), .26, .26, 'tech', 'headlight', '-x')
            m.box((.1, 1.25, z * 1.17), (.18, .03, .03), 'metal', bevel=.005, detail=True)
            m.box((.48, .74, z * 1.02), (.46, .06, .22), 'tread', bevel=.01, detail=True)
        m.box((-1.0, .55, 0), (.18, .26, 2.3), 'rubber' if not mil else 'paint', 'z', 1 if mil else 0, .03)
        # 前の柱、窓の縁、ワイパー
        (x0, y0), (x1, y1) = ((-.28, 1.42), (.02, 2.34)) if mil else ((-.93, 1.47), (-.55, 2.36))
        w0, w1 = (w * .8, w * .88) if mil else (w * .93, w * .85)
        for z in (-1, 1):
            m.tube([(x0, y0, z * w0), (x1, y1, z * w1)], .045, 4, 'paint', 1, caps=False)
            m.tube([(x0 - .02, y0 + .03, z * .35), (x0 + (x1 - x0) * .55 - .02, y0 + (y1 - y0) * .55, z * .35 + .42)], .011, 4, 'rubber', detail=True)
            m.tube([(-.5 if not mil else .06, 1.44, z * 1.13), (-.5 if not mil else .06, 2.3, z * 1.0)], .035, 4, 'paint', 1, detail=True, caps=False)
            m.tube([(.52, 1.44, z * 1.13), (.52, 2.34, z * 1.0)], .05, 4, 'paint', 1, detail=True, caps=False)
        m.tube([(x0, y0, -w0), (x0, y0, w0)], .035, 4, 'rubber', detail=True, caps=False)
        if mil:
            m.tube([(x0, y0, 0), (x1, y1, 0)], .03, 4, 'paint', 1, detail=True, caps=False)
        m.quad((-1.004, .98, 0), 1.1, .26, 'tech', 'grilleCar', '-x')
        m.quad((-1.094, .55, 0), .4, .2, 'tech', 'plateB' if mil else 'plate', '-x', detail=True)
        m.box((.84, 1.5, .8), (.14, 1.6, .14), 'metal', 'y', bevel=.02, detail=True)
        m.box((.86, .72, 0), (.28, .22, .9), 'rubber', bevel=0)
    return f


def truck_bed(kind):
    def f(m, l):
        # 当たり判定 5.0 x 2.2 x 2.5
        m.box((0, .72, 0), (4.9, .2, .9), 'rubber', 'x', bevel=0)
        for x in (.75, 1.75) if kind != 'flat' else (1.3,):
            for z in (-1, 1):
                wheel(m, x, z * 1.0, .48, .34)
        for z in (-1, 1):
            m.box((-.9, .55, z * 1.0), (1.4, .34, .3), 'metal', 'x', bevel=.03, detail=True)
            m.box((2.3, .5, z * .9), (.03, .5, .4), 'rubber', bevel=0, detail=True)
            m.quad((2.49, .8, z * .95), .16, .16, 'tech', 'taillight', 'x', detail=True)
        m.box((2.44, .62, 0), (.1, .14, 2.3), 'metal', 'z', bevel=.01, detail=True)
        if kind == 'box':
            m.box((0, 1.56, 0), (4.9, 1.3, 2.4), 'corr', None, 1, 0)
            for x in (-1, 1):
                for z in (-1, 1):
                    m.box((x * 2.45, 1.55, z * 1.2), (.1, 1.36, .1), 'metal', 'y', bevel=.015)
            for z in (-1, 1):
                for y in (.9, 2.18):
                    m.box((0, y, z * 1.21), (4.84, .09, .08), 'metal', 'x', bevel=.012)
                m.quad((-.9, 1.62, z * 1.206), 2.2, .42, 'boards', 'soko', 'z' if z > 0 else '-z')
            for z in (-.58, .58):
                m.box((2.462, 1.54, z), (.03, 1.2, 1.1), 'paint', None, 1, .012)
                m.cyl((2.49, .96, z * .3), .018, 1.16, 5, 'metal', detail=True)
        elif kind == 'canvas':
            m.box((0, .94, 0), (4.9, .12, 2.42), 'timber', 'x', bevel=.01)
            for z in (-1, 1):
                m.box((0, 1.24, z * 1.2), (4.9, .46, .06), 'paint', 'x', 1, .012)
                for x in (-1.9, -.95, 0, .95, 1.9):
                    m.box((x, 1.24, z * 1.235), (.07, .5, .04), 'paint', 'y', 1, .008, detail=True)
            cols = 7
            g = []
            for k, (z, y) in enumerate([(1.2, 1.4), (1.19, 1.85), (1.02, 2.1), (.5, 2.2), (0, 2.22), (-.5, 2.2), (-1.02, 2.1), (-1.19, 1.85), (-1.2, 1.4)]):
                g.append([(-2.45 + 4.9 * c / (cols - 1), y - (.05 if c % 2 else 0) * (y > 1.5), z * (1 - (.03 if c % 2 else 0))) for c in range(cols)])
            m.cloth(g, 'canvas', tint=1, double=False, metres=.9)
            m.box((-2.42, 1.55, 0), (.03, 1.3, 2.3), 'canvas', None, 1, 0)
            m.box((2.3, 1.5, 0), (.04, 1.2, 2.2), 'rubber', None, 0, 0)
        else:
            m.box((0, .94, 0), (4.9, .12, 2.42), 'timber', 'x', bevel=.01)
            m.box((0, 1.5, 0), (4.5, 1.1, 2.1), 'concrete', bevel=.04)
    return f


def forklift_body(m, l):
    # 1.5 x 2.0 x 2.0(前は +z)
    m.box((0, .5, -.3), (1.1, .62, 1.3), 'paint', None, 1, .05)
    m.box((0, .72, -.78), (1.14, .7, .42), 'paint', None, 1, .09)
    m.box((0, .86, -.12), (.5, .14, .5), 'rubber', bevel=.03)
    m.box((0, 1.14, -.4), (.48, .5, .12), 'rubber', bevel=.03, rot=(-8, 0, 0))
    for x in (-.5, .5):
        m.tube([(x, .8, -.9), (x, 1.9, -.62), (x, 1.96, .3), (x, .72, .56)], .032, 6, 'paint', 1)
        wheel(m, x * 1.06, .5, .28, .2, 0)
        wheel(m, x * .96, -.68, .22, .18, 0)
        # 車輪は z 向きに作られるので、ここだけ箱で車軸を見せる
    for z in (-.55, -.28, 0, .26):
        m.box((0, 1.96, z), (1.04, .03, .05), 'paint', None, 1, .008, detail=True)
    m.tube([(0, .9, .24), (0, 1.16, .12)], .02, 5, 'rubber', detail=True)
    m.lathe([(.14, 0), (.16, .015), (.14, .03)], 10, 'rubber', c=(0, 1.15, .1), detail=True)
    m.quad((0, .74, -.992), .7, .18, 'tech', 'hazard', '-z')


def forklift_mast(m, l):
    # 1.0 x 2.5 x 0.3
    for x in (-.36, .36):
        m.box((x, 1.25, 0), (.09, 2.5, .15), 'paint', 'y', 1, .012)
        m.box((x * .72, 1.25, .01), (.05, 2.3, .1), 'metal', 'y', bevel=.006, detail=True)
        m.box((x * .7, .06, .52), (.12, .05, 1.0), 'metal', 'z', bevel=.01)
        m.box((x * .7, .4, .1), (.12, .7, .05), 'metal', 'y', bevel=.01)
    for y in (.3, .62, 2.44):
        m.box((0, y, .06), (.84, .1, .06), 'metal', 'x', bevel=.01)
    for x in (-.2, 0, .2):
        m.box((x, .86, .09), (.03, .56, .03), 'metal', 'y', bevel=0, detail=True)


def tank_hull(m, l):
    # 6.0 x 1.5 x 4.0(前は +x)
    prof = [(-2.9, .55), (-2.75, 1.25), (-2.2, 1.42), (1.5, 1.42), (2.9, .95), (2.75, .5), (2.0, .3), (-2.4, .3)]
    vs = [(x, y, z) for z in (-1.15, 1.15) for x, y in prof]
    n = len(prof)
    m.mesh(vs, [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], 'paint', 1, 25)
    for s in (-1, 1):
        z0, z1 = s * 1.2, s * 1.92
        tr = [(-2.8, .5), (-2.5, .95), (-1.9, 1.05), (2.1, 1.05), (2.8, .8), (2.75, .45), (2.1, .06), (-2.2, .06), (-2.7, .28)]
        k = len(tr)
        vs = [(x, y, z) for z in (z0, z1) for x, y in tr]
        m.mesh(vs, [tuple(range(k)), tuple(range(k, 2 * k))] + [(i, (i + 1) % k, k + (i + 1) % k, k + i) for i in range(k)], 'rubber', 0, 30)
        for i in range(6):
            m.cyl((-2.0 + i * .78, .42, s * 1.93 - .03), .32, .06, 12, 'rust', axis='z')
        m.cyl((2.35, .55, s * 1.93 - .03), .26, .06, 10, 'rust', axis='z')
        m.cyl((-2.42, .55, s * 1.93 - .03), .26, .06, 10, 'rust', axis='z')
        m.box((-.1, 1.16, s * 1.58), (5.2, .06, .84), 'paint', 'x', 1, .01)
        for i in range(0 if l else 22):
            m.box((-2.2 + i * .2, .05, s * 1.56), (.06, .05, .74), 'rust', 'z', bevel=0)
        m.box((-1.5, 1.33, s * 1.6), (1.2, .3, .6), 'paint', None, 1, .03, detail=True)
        # 前と後ろへ回り込む履板
        for i in range(0 if l else len(tr)):
            (xa, ya), (xb, yb) = tr[i], tr[(i + 1) % len(tr)]
            if min(ya, yb) < .1 and max(ya, yb) < .1 or min(ya, yb) > 1.0:
                continue
            seg = math.hypot(xb - xa, yb - ya)
            for j in range(max(1, round(seg / .2))):
                t = (j + .5) / max(1, round(seg / .2))
                m.box((xa + (xb - xa) * t, ya + (yb - ya) * t, s * 1.56), (.14, .05, .7), 'rust', 'z', bevel=0, rot=(0, 0, math.degrees(math.atan2(yb - ya, xb - xa))))
        for i in range(5):
            m.box((-1.9 + i * .98, .92, s * 1.95), (.94, .42, .03), 'paint', 'x', 1, .008, rot=(s * 3, 0, 0), detail=i % 2 == 1)
        m.tube([(2.84, .74, s * .62), (3.0, .7, s * .62), (3.0, .58, s * .62), (2.8, .56, s * .62)], .035, 5, 'rust', detail=True)
        m.box((2.3, 1.2, s * .98), (.2, .18, .2), 'paint', None, 1, .02, detail=True)
        m.cyl((-2.86, 1.0, s * .7), .09, .5, 8, 'rust', axis='z', detail=True)
        m.box((.7, 1.3, s * 1.66), (.9, .22, .46), 'timber', 'x', bevel=.02, detail=True)
    m.quad((-2.3, 1.44, 0), 1.0, 1.6, 'tech', 'louver', 'y', tint=1)
    for z in (-.8, .8):
        m.quad((2.42, 1.2, z * 1.22), .15, .15, 'tech', 'headlight', 'x', detail=True)
    # 前の傾いた装甲に、予備の履板、操縦手の窓、波よけ
    for i in range(6):
        m.box((2.28, 1.19, -.56 + i * .225), (.3, .05, .19), 'rust', 'z', bevel=.006, rot=(0, 0, -18.5), detail=True)
    m.box((1.66, 1.42, .1), (.05, .1, 2.0), 'paint', 'z', 1, .01, detail=True)
    for z in (-.55, .55):
        m.cyl((1.15, 1.42, z), .27, .05, 12, 'paint', 1, detail=True)
        m.box((1.42, 1.46, z), (.06, .08, .2), 'glass', bevel=.01, detail=True)


def tank_turret(m, l):
    # 2.0 x 0.8 x 2.0、原点は箱の中心の真下
    a = [(-1.0, -.7), (-.7, -1.0), (.5, -.95), (1.0, -.45), (1.0, .45), (.5, .95), (-.7, 1.0), (-1.0, .7)]
    vs = [(x, 0, z) for x, z in a] + [(x * .74 - .05, .62, z * .74) for x, z in a]
    n = len(a)
    m.mesh(vs, [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], 'paint', 1, 25)
    m.cyl((-.3, .6, .3), .26, .12, 12, 'paint', 1)
    m.cyl((-.3, .7, .3), .22, .05, 12, 'rubber', detail=True)
    m.cyl((-.25, .6, -.36), .2, .05, 12, 'paint', 1, detail=True)
    m.tube([(.0, .9, .3), (.85, .96, .3)], .022, 5, 'rubber', detail=True)
    m.box((-.1, .84, .3), (.4, .12, .09), 'rubber', bevel=.01, detail=True)
    m.box((-1.12, .3, 0), (.4, .42, 1.3), 'paint', 'z', 1, .04, detail=True)
    for s in (-1, 1):
        m.box((-.2, .22, s * .98), (.8, .26, .2), 'canvas', 'x', 1, .05, rot=(s * -18, 0, 0), detail=True)
        for i in range(3):
            m.cyl((.66 + i * .1, .32, s * (.84 - i * .09)), .04, .16, 6, 'rust', axis='x', detail=True)
    m.box((.98, .3, 0), (.3, .36, .6), 'paint', None, 1, .05)
    m.cyl((1.08, .3, 0), .17, .2, 12, 'paint', 1, axis='x')
    m.tube([(1.0, .3, 0), (2.5, .26, 0)], [.085, .07], 10, 'paint', 1)
    m.tube([(2.5, .26, 0), (2.72, .255, 0)], [.1, .1], 10, 'rust')
    m.tube([(-.8, .6, -.5), (-.9, 1.9, -.6)], .008, 3, 'rubber', detail=True)


def train(m, l):
    """貨車。1両 10 x 3.66 x 3.24。長さは slice で変える"""
    w, h, d = 10.0, 3.66, 3.24
    m.box((0, 2.2, 0), (w - .1, 2.5, d - .22), 'plankPaint', 'y', 1, 0)
    m.box((0, .9, 0), (w, .24, d - .1), 'rust', 'x', bevel=.02)
    g = [[(-w / 2 + .02 + (w - .04) * c / 2, y, z) for c in range(3)] for z, y in ((d / 2 - .04, 3.36), (d / 2 - .5, 3.56), (0, 3.65), (-d / 2 + .5, 3.56), (-d / 2 + .04, 3.36))]
    m.cloth(g, 'corrRust', double=False)
    for s in (-1, 1):
        for x in (-4.9, -3.3, -1.25, 1.25, 3.3, 4.9):
            m.box((x, 2.2, s * (d / 2 - .07)), (.14, 2.5, .1), 'rust', 'y', bevel=.012)
        m.box((0, 2.14, s * (d / 2 - .05)), (2.3, 2.3, .07), 'plankPaint', 'y', 1, .01)
        m.box((.2, 3.36, s * (d / 2 - .03)), (4.8, .1, .08), 'rust', 'x', bevel=.01)
        m.box((-.95, 2.0, s * (d / 2)), (.06, .5, .05), 'metal', 'y', bevel=.01, detail=True)
        m.tube([(-1.0, 1.2, s * d / 2), (1.0, 3.2, s * d / 2)], .02, 4, 'rust', detail=True)
        m.quad((3.0, 2.5, s * (d / 2 - .105)), 1.9, .6, 'tech', 'stencilB', 'z' if s > 0 else '-z', tint=1)
        for x in (-3.9, -2.5, 2.5, 3.9):
            m.cyl((x, .46, s * .76 - .07), .46, .14, 16, 'rust', axis='z')
            m.box((x, .62, s * 1.0), (.3, .4, .12), 'rubber', bevel=.02, detail=True)
        for x in (-3.2, 3.2):
            m.box((x, .58, s * 1.02), (2.0, .24, .1), 'rust', 'x', bevel=.02)
        m.box((0, .5, s * .7), (2.2, .5, .5), 'rust', bevel=.04)
    for s in (-1, 1):
        for z in (-.8, .8):
            m.cyl((s * (w / 2) - (.0 if s > 0 else .0), .98, z), .2, .05 * s if s > 0 else .05, 10, 'metal', axis='x', detail=True)
        for k in range(6):
            m.box((s * (w / 2 - .01), 1.3 + k * .36, 1.2), (.05, .035, .4), 'rust', bevel=0, detail=True)


def apc(m, l):
    """箱型の輸送車。当たり判定は下の箱 6.4 x 1.45 x 3.1、上の箱は x-0.77 に 2.94 x .67 x 2.46"""
    prof = [(-3.1, .55), (-3.05, 1.2), (-2.2, 1.45), (2.3, 1.45), (3.1, 1.0), (3.0, .5), (2.4, .38), (-2.7, .38)]
    n = len(prof)
    vs = [(x, y, z) for z in (-1.5, 1.5) for x, y in prof]
    m.mesh(vs, [tuple(range(n)), tuple(range(n, 2 * n))] + [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], 'paint', 1, 25)
    top = [(-2.2, 1.45), (-2.1, 2.0), (-1.9, 2.12), (.4, 2.12), (.72, 1.45)]
    k = len(top)
    vs = [(x, y, z * (1 if y < 1.5 else .86)) for z in (-1.22, 1.22) for x, y in top]
    m.mesh(vs, [tuple(range(k)), tuple(range(k, 2 * k))] + [(i, (i + 1) % k, k + (i + 1) % k, k + i) for i in range(k)], 'paint', 1, 25)
    for s in (-1, 1):
        for x in (-2.1, -.9, 1.0, 2.2):
            m.cyl((x, .58, s * 1.5 - .05), .6, .1, 14, 'rubber', axis='z')
            m.cyl((x, .55, s * 1.42 - .16), .55, .32, 16, 'rubber', axis='z')
            m.cyl((x, .55, s * 1.585 - .01), .27, .02, 8, 'paint', 1, axis='z', detail=True)
        m.box((-.1, 1.3, s * 1.53), (4.6, .16, .1), 'paint', 'x', 1, .02, detail=True)
        m.box((-1.6, 1.24, s * 1.58), (.9, .34, .14), 'rust', 'x', bevel=.03, detail=True)
        m.quad((.2, 1.0, s * 1.503), .9, .26, 'tech', 'stencilB', 'z' if s > 0 else '-z', tint=1)
        m.quad((3.07, .82, s * 1.1), .24, .24, 'tech', 'headlight', 'x')
        m.box((.62, 1.72, s * .5), (.05, .22, .5), 'glass', bevel=0, rot=(0, 0, 24))
    m.cyl((-.9, 2.1, 0), .42, .1, 14, 'paint', 1)
    m.tube([(-.6, 2.25, .1), (.7, 2.3, .1)], .03, 6, 'rubber', detail=True)
    m.box((-.75, 2.24, .1), (.5, .16, .2), 'rubber', bevel=.02, detail=True)
    m.box((3.05, .62, 0), (.16, .22, 2.6), 'paint', 'z', 1, .03)


# ── 街の物 ──
def streetlight(m, l):
    m.lathe([(.14, 0), (.14, .12), (.085, .3), (.075, .5), (.05, 4.7)], 10, 'paint', 1)
    m.tube([(0, 4.6, 0), (.05, 4.86, 0), (.22, 4.95, 0), (.5, 4.96, 0)], .04, 7, 'paint', 1)
    m.box((.46, 4.93, 0), (.72, .1, .3), 'paint', 'x', 1, .03)
    m.quad((.48, 4.878, 0), .52, .2, 'plaster', None, 'y', emis=230)
    m.box((.48, 4.868, 0), (.52, .02, .2), 'plaster', bevel=0, emis=230)
    m.box((.075, .62, 0), (.03, .3, .11), 'metal', bevel=.006, detail=True)


def light_old(src):
    bm = import_model(src, 'street_lamp_01')

    def f(m, l):
        place_model(m, bm, 'streetLamp', 260 if l else 1500, (None, 5.0, None))
        m.lathe([(.001, 0), (.11, 0), (.13, .38), (.001, .38)], 6, 'plaster', c=(0, 4.25, 0), emis=220)
    return f


def signboard(top, bottom, emis):
    def f(m, l):
        m.cyl((0, 0, 0), .06, 3.9, 8, 'paint', 1)
        m.lathe([(.16, 0), (.16, .06), (.07, .14)], 8, 'concrete', detail=True)
        # 柱が板の間に隠れる厚さにする
        m.box((0, 3.3, 0), (2.5, 1.0, .15), 'metal', 'x', bevel=.012)
        for s in (-1, 1):
            f_ = 'z' if s > 0 else '-z'
            m.quad((0, 3.56, s * .081), 2.42, .44, *top, face=f_, emis=emis)
            if len(bottom) == 1:
                m.quad((0, 3.06, s * .081), 2.42, .46, *bottom[0], face=f_, emis=emis)
            else:
                for i, b in enumerate(bottom):
                    m.quad((-.61 + i * 1.22, 3.06, s * .081), 1.18, .46, *b, face=f_, emis=emis)
        for x in (-1.1, 1.1):
            m.box((x, 3.3, 0), (.05, 1.03, .18), 'metal', 'y', bevel=.008, detail=True)
        m.box((0, .9, .07), (.2, .3, .02), 'metal', bevel=.004, detail=True)
    return f


def bench_iron(m, l):
    for x in (-.58, .58):
        m.tube([(x, 0, -.2), (x, .38, -.2), (x, .41, 0), (x, .38, .2), (x, 0, .2)], .022, 6, 'paint', 1)
    for z in (-.2, -.1, 0, .1, .2):
        m.box((0, .435, z), (1.5, .035, .082), 'wood', 'x', bevel=.008)
    m.box((0, .2, 0), (1.16, .03, .03), 'paint', 'x', 1, .005, detail=True)


def bench_stone(m, l):
    m.box((0, .385, 0), (1.5, .13, .5), 'rock', bevel=.02)
    for x in (-.5, .5):
        m.box((x, .16, 0), (.24, .32, .4), 'rock', bevel=.02)


def vending(m, l):
    w, h, d = .7, 1.8, .4
    m.box((0, h / 2 + .03, 0), (w, h - .06, d), 'paint', None, 1, .012)
    m.quad((0, h / 2 + .03, d / 2 + .003), w - .03, h - .1, 'tech', 'vending', 'z', emis=150)
    for x in (-.28, .28):
        m.box((x, .03, 0), (.06, .06, .3), 'rubber', bevel=0, detail=True)
    m.quad((0, 1.2, -d / 2 - .003), .5, .5, 'tech', 'louver', '-z', tint=1, detail=True)
    m.quad((w / 2 + .003, 1.2, 0), .3, .42, 'posters', 'beer', 'x', detail=True)
    m.box((0, h - .05, d / 2 + .02), (w, .05, .05), 'paint', None, 1, .01, detail=True)


def gas_bottle(m, l):
    m.lathe([(.001, 0), (.125, 0), (.14, .03), (.14, .74), (.11, .86), (.05, .9), (.001, .9)], 12, 'paint', 1)
    m.cyl((0, .9, 0), .03, .05, 6, 'metal')
    m.tube([(-.08, .86, 0), (-.08, 1.0, 0), (.08, 1.0, 0), (.08, .86, 0)], .012, 4, 'metal', detail=True)
    m.cyl((-.05, .965, 0), .012, .1, 5, 'metal', axis='x', detail=True)
    m.quad((0, .56, .1415), .13, .13, 'tech', 'biohazard', 'z', detail=True)


def torii_post(side):
    """鳥居の柱。左右を別の物にして、片方だけ壊せるようにする"""
    def f(m, l):
        m.tube([(side * .045, 0, 0), (side * .045, .28, 0), (0, .3, 0), (-side * .05, 3.35, 0)], [.24, .22, .185, .165], 14, 'plankPaint', 1)
        m.lathe([(.26, 0), (.26, .2), (.2, .3)], 14, 'rock', c=(side * .045, 0, 0))
    return f


def torii_beam(m, l):
    m.box((0, 2.72, 0), (3.7, .24, .18), 'plankPaint', 'x', 1, .015)
    n = 2 if l else 8
    for y, w, hh, d, lay in ((3.36, 4.0, .2, .3, 'plankPaint'), (3.53, 4.4, .16, .4, 'rubber')):
        vs, fs = [], []
        for i in range(n + 1):
            t = i / n * 2 - 1
            up = .16 * abs(t) ** 2.4
            vs += [(t * w / 2, y - hh / 2 + up, -d / 2), (t * w / 2, y - hh / 2 + up, d / 2), (t * w / 2, y + hh / 2 + up, d / 2), (t * w / 2, y + hh / 2 + up, -d / 2)]
            if i:
                a, b = (i - 1) * 4, i * 4
                fs += [(a + k, a + (k + 1) % 4, b + (k + 1) % 4, b + k) for k in range(4)]
        fs += [(0, 1, 2, 3), (n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 3)]
        m.mesh(vs, fs, lay, 1 if lay == 'plankPaint' else 0, 25, 'x')
    m.box((0, 3.05, 0), (.34, .46, .1), 'woodDark', 'y', bevel=.01)
    pts = [(-1.4 + 2.8 * i / 8, 2.56 - .1 * math.sin(math.pi * i / 8), .02) for i in range(9)]
    m.tube(pts, .05, 6, 'burlap', detail=True)
    for i in (2, 4, 6):
        x = pts[i][0]
        m.cloth([[(x - .05, 2.44, .03), (x + .05, 2.44, .03)], [(x - .08, 2.2, .05), (x + .02, 2.2, .05)], [(x - .03, 1.98, .03), (x + .07, 1.98, .03)]], 'canvas')


def stone_lantern(m, l):
    m.lathe([(.25, 0), (.25, .1), (.17, .16), (.15, .3), (.12, .36), (.12, .78), (.17, .84), (.24, .9), (.24, .96), (.15, 1.0)], 6, 'rock')
    m.lathe([(.15, .98), (.15, 1.16)], 6, 'plaster', emis=170)
    for k in range(6):
        a = math.pi / 3 * k
        m.box((.15 * math.cos(a), 1.07, .15 * math.sin(a)), (.05, .2, .05), 'rock', rot=(0, -60 * k, 0), bevel=.005)
    m.lathe([(.16, 1.15), (.34, 1.14), (.35, 1.18), (.14, 1.28), (.05, 1.3), (.07, 1.35), (.05, 1.42), (.001, 1.45)], 6, 'rock')


def lantern_tall(m, l):
    """参道の大きい灯籠。当たり判定 .82 角、高さ 2.26"""
    m.lathe([(.4, 0), (.4, .16), (.3, .22), (.28, .36), (.17, .44), (.15, 1.16), (.2, 1.24), (.36, 1.34), (.36, 1.44), (.24, 1.48)], 8, 'rock')
    m.lathe([(.22, 1.46), (.22, 1.78)], 6, 'plaster', emis=170)
    for k in range(6):
        a = math.pi / 3 * k
        m.box((.22 * math.cos(a), 1.62, .22 * math.sin(a)), (.07, .34, .07), 'rock', rot=(0, -60 * k, 0), bevel=.008)
    m.lathe([(.25, 1.77), (.5, 1.75), (.52, 1.82), (.22, 1.98), (.07, 2.02), (.11, 2.09), (.08, 2.2), (.001, 2.27)], 8, 'rock')


def gravestone(m, l):
    m.box((0, .08, 0), (.66, .16, .4), 'rock', bevel=.02)
    m.box((0, .8, 0), (.22, 1.3, .14), 'rock', 'y', bevel=.02, taper=(.9, .9))
    m.box((0, 1.17, 0), (.86, .18, .13), 'rock', 'x', bevel=.02)
    m.lathe([(.25, 1.0), (.29, 1.0)], 4, 'rock', detail=True)


def well(m, l):
    m.lathe([(.78, 0), (.76, .5), (.8, .5), (.8, .6), (.58, .6), (.56, .1)], 16, 'masonry')
    m.cyl((0, .12, 0), .57, .02, 12, 'glass')


def well_roof(m, l):
    """井戸の屋根とつるべ。井戸側とは別に壊れる"""
    for z in (-.66, .66):
        m.box((0, 1.15, z), (.12, 1.3, .12), 'timber', 'y', bevel=.012)
    m.cyl((0, 1.5, -.72), .07, 1.44, 8, 'timber', axis='z')
    for s in (-1, 1):
        m.box((s * .42, 1.9, 0), (1.0, .05, 1.8), 'woodDark', 'z', bevel=.008, rot=(0, 0, -s * 30))
    m.tube([(0, 1.46, 0), (.01, .9, 0)], .014, 4, 'burlap', detail=True)
    m.lathe([(.11, .62), (.15, .9), (.14, .9), (.1, .64)], 9, 'woodDark', detail=True)


def pier(m, l):
    for x in (-2, 2):
        for z in (-.8, .8):
            m.cyl((x, 0, z), .13, 1.25, 9, 'timber', cap_layer='timber')
    for z in (-.7, .7):
        m.box((0, .66, z), (6, .12, .16), 'timber', 'x', bevel=.01)
    if l:
        m.box((0, .82, 0), (6, .14, 2), 'woodDark', 'z', bevel=0)
    else:
        r = random.Random(3)
        for i in range(20):
            m.box((-2.85 + i * .3, .82 + r.random() * .015, r.random() * .04 - .02), (.27, .13, 2.0), 'woodDark', 'z', bevel=.008)
    m.tube([(2, 1.1, .8), (2.06, 1.0, 1.0), (2.3, .6, 1.06), (2.1, .3, 1.02)], .03, 6, 'burlap', detail=True)
    for k in range(3):
        m.lathe([(.145, 0), (.16, .025), (.145, .05)], 9, 'burlap', c=(-2, 1.0 + k * .05, .8), detail=True)


def utility_pole(m, l):
    m.tube([(0, 0, 0), (0, 8.2, 0)], [.14, .095], 10, 'concreteOld')
    m.box((0, 7.08, 0), (2.0, .1, .1), 'timber', 'x', bevel=.01)
    m.box((0, 6.3, 0), (1.3, .09, .09), 'timber', 'x', bevel=.01)
    for x in (-.9, -.45, .45, .9):
        m.lathe([(.035, 7.13), (.055, 7.17), (.035, 7.21), (.055, 7.25), (.02, 7.3)], 7, 'plaster', c=(x, 0, 0), detail=True)
    m.lathe([(.001, 5.3), (.2, 5.32), (.22, 5.4), (.22, 6.0), (.2, 6.06), (.001, 6.08)], 12, 'paint', 1, c=(.36, 0, 0))
    m.box((.18, 5.7, 0), (.2, .06, .1), 'metal', bevel=.005, detail=True)
    for i in range(14):
        m.box(((1 if i % 2 else -1) * .17, 1.8 + i * .34, 0), (.14, .02, .02), 'metal', bevel=0, detail=True)
    m.quad((0, 1.9, .135), .2, .3, 'posters', 'notice', 'z', detail=True)
    m.box((0, 1.0, .0), (.27, .8, .27), 'rubber', bevel=.05, detail=True)
    m.quad((0, 1.0, .137), .26, .2, 'tech', 'hazard', 'z', rot=0, detail=True)


def antenna(m, l):
    for k in range(3):
        a = 2 * math.pi * k / 3
        m.tube([(.2 * math.cos(a), 0, .2 * math.sin(a)), (.1 * math.cos(a), 11, .1 * math.sin(a))], .022, 4, 'paint', 1, caps=False)
    n = 7 if l else 18
    for i in range(n):
        y0, y1 = 11 * i / n, 11 * (i + 1) / n
        for k in range(3):
            a, b = 2 * math.pi * k / 3, 2 * math.pi * (k + 1) / 3
            r0, r1 = .2 - .1 * i / n, .2 - .1 * (i + 1) / n
            m.tube([(r0 * math.cos(a), y0, r0 * math.sin(a)), (r1 * math.cos(b), y1, r1 * math.sin(b))], .01, 3, 'paint', 1, caps=False)
    m.cyl((0, 11, 0), .03, 1.6, 5, 'metal')
    m.box((0, .2, 0), (.8, .4, .8), 'concrete', bevel=.03)
    for y, yaw in ((8.2, .4), (6.6, 2.6)):
        d = V((math.cos(yaw), 0, math.sin(yaw)))
        m.tube([d * .12 + V((0, y, 0)), d * .3 + V((0, y, 0)), d * .46 + V((0, y, 0))], [.05, .14, .42], 14, 'plaster', caps=True)
    m.lathe([(.07, 12.5), (.08, 12.6), (.001, 12.68)], 6, 'tech', emis=0, detail=True)
    for k in range(3):
        m.box((.2 + .1, 3 + k * 2.2, 0), (.12, .7, .08), 'plaster', bevel=.01, detail=True)


def smokestack(m, l):
    m.tube([(0, 0, 0), (0, 1.4, 0), (0, 15.4, 0), (0, 15.5, 0), (0, 16.1, 0)], [.92, .84, .6, .7, .7], 16, 'brick', metres=1.5)
    for y, t in ((12.2, 1), (9.4, 1)):
        m.tube([(0, y, 0), (0, y + 1.1, 0)], [.66 + (16 - y) * .003, .64], 16, 'paint', 1, caps=False)
    for y in (3, 6, 9, 14):
        m.cyl((0, y, 0), .86 - y * .014, .09, 16, 'rust', caps=False)
    for i in range(0 if l else 34):
        m.box((.84 - i * .007, 1.4 + i * .42, 0), (.1, .025, .36), 'rust', bevel=0)
    m.cyl((0, 16.06, 0), .5, .06, 12, 'rubber')


def gas_tank(m, l):
    # 下 3x2x3、上 4x3.5x4(y2..5.5)
    for x in (-1.3, 1.3):
        for z in (-1.3, 1.3):
            m.cyl((x, 0, z), .13, 2.6, 8, 'paint', 1)
            m.box((x, .1, z), (.6, .2, .6), 'concrete', bevel=.02)
    for s in (-1, 1):
        m.tube([(-1.3, .3, s * 1.3), (1.3, 1.9, s * 1.3)], .035, 5, 'metal', caps=False, detail=True)
        m.tube([(s * 1.3, .3, -1.3), (s * 1.3, 1.9, 1.3)], .035, 5, 'metal', caps=False, detail=True)
    m.lathe([(.001, 2.0), (1.2, 2.02), (1.75, 2.3), (1.96, 2.8), (1.98, 4.7), (1.75, 5.2), (1.2, 5.45), (.001, 5.55)], 20, 'paint', 1)
    for y in (2.8, 3.75, 4.7):
        m.lathe([(1.985, y - .04), (2.02, y), (1.985, y + .04)], 20, 'metal', detail=True)
    m.cyl((0, .0, 0), .2, 2.1, 8, 'rust')
    m.tube([(0, .5, 0), (1.5, .5, 0), (1.5, .5, 1.5)], .09, 8, 'rust')
    m.box((0, .9, 0), (1.0, 1.8, 1.0), 'paint', None, 1, .03)
    m.quad((0, 1.1, .505), .7, .5, 'tech', 'gauges', 'z')
    for i in range(0 if l else 9):
        m.box((2.06, 2.3 + i * .36, 0), (.03, .03, .42), 'metal', bevel=0)
    for z in (-.2, .2):
        m.box((2.07, 3.6, z), (.03, 3.8, .03), 'metal', 'y', bevel=0, detail=True)
    for a in (.6, 3.0):
        m.quad((1.99 * math.sin(0), 3.9, 2.0), 1.6, .6, 'tech', 'tagRed', 'z') if a < 1 else m.quad((0, 3.9, -2.0), 1.6, .6, 'tech', 'tagRed', '-z')


def water_tower(m, l):
    # 脚 1.5角 高さ5、水槽 3.5角 y5..8
    for x in (-.62, .62):
        for z in (-.62, .62):
            m.tube([(x * 1.9, 0, z * 1.9), (x * 1.15, 5, z * 1.15)], .075, 6, 'paint', 1)
    n = 2 if l else 4
    for i in range(n):
        k0, k1 = 1.9 - .75 * i / n, 1.9 - .75 * (i + 1) / n
        y0, y1 = 5 * i / n, 5 * (i + 1) / n
        for a, b in (((-1, -1), (1, -1)), ((1, -1), (1, 1)), ((1, 1), (-1, 1)), ((-1, 1), (-1, -1))):
            m.tube([(a[0] * .62 * k0, y0, a[1] * .62 * k0), (b[0] * .62 * k1, y1, b[1] * .62 * k1)], .022, 4, 'rust', caps=False)
            m.tube([(a[0] * .62 * k1, y1, a[1] * .62 * k1), (b[0] * .62 * k1, y1, b[1] * .62 * k1)], .03, 4, 'paint', 1, caps=False, detail=True)
    m.cyl((0, 0, 0), .12, 5, 8, 'rust')
    m.lathe([(.001, 4.9), (1.5, 4.95), (1.74, 5.1), (1.74, 7.5), (1.8, 7.5), (1.8, 7.58), (.9, 8.1), (.001, 8.35)], 18, 'plankPaint', 1)
    for y in (5.5, 6.3, 7.1):
        m.lathe([(1.745, y - .03), (1.775, y), (1.745, y + .03)], 18, 'rust', detail=True)
    for z in (-.18, .18):
        m.box((1.82, 3.9, z), (.03, 7.4, .03), 'metal', 'y', bevel=0, detail=True)
    for i in range(0 if l else 20):
        m.box((1.82, .5 + i * .36, 0), (.025, .025, .36), 'metal', bevel=0)


def transformer(m, l):
    # 2.0 x 1.5 x 1.5、碍子 x±.6 高さ 3.5 まで
    m.box((0, .08, 0), (2.0, .16, 1.5), 'concrete', bevel=.02)
    m.box((0, .8, 0), (1.3, 1.3, .9), 'paint', None, 1, .03)
    for s in (-1, 1):
        for i in range(0 if l else 9):
            m.box((-.56 + i * .14, .82, s * .59), (.05, 1.05, .28), 'paint', 'y', 1, .008)
        if l:
            m.box((0, .82, s * .59), (1.2, 1.05, .28), 'paint', 'y', 1, 0)
        m.box((s * .8, .7, 0), (.34, .8, .6), 'paint', None, 1, .02)
    m.cyl((-.45, 1.58, -.24), .17, .9, 12, 'paint', 1, axis='x')
    m.quad((.0, .9, .74), .28, .28, 'tech', 'highVolt', 'z')
    m.quad((.974, .78, 0), .4, .4, 'tech', 'gauges', 'x')


def insulator(m, l):
    """碍子。底が y=0、高さ 2.05"""
    prof = [(.07, 0), (.07, .1)]
    for i in range(8):
        y = .12 + i * .2
        prof += [(.05, y)] + ([] if l else [(.125, y + .035), (.12, y + .06)]) + [(.05 if not l else .1, y + .1)]
    prof += [(.05, 1.76), (.035, 1.86), (.02, 2.05), (.001, 2.05)]
    m.lathe(prof, 7 if l else 14, 'rust')


def lattice(m, l, p0, p1, w, layer, step, r=.035, tint=1):
    """四角い断面の骨組み"""
    p0, p1 = V(p0), V(p1)
    d = (p1 - p0).normalized()
    up = V((0, 1, 0)) if abs(d.y) < .9 else V((1, 0, 0))
    a = d.cross(up).normalized() * w[0] / 2
    b = d.cross(a.normalized()).normalized() * w[1] / 2
    cs = [a + b, a - b, -a - b, -a + b]
    for c in cs:
        m.tube([p0 + c, p1 + c], r * 1.5, 4, layer, tint, caps=False)
    n = max(1, round((p1 - p0).length / step / (2 if l else 1)))
    for i in range(n):
        q0, q1 = p0 + (p1 - p0) * (i / n), p0 + (p1 - p0) * ((i + 1) / n)
        for k in range(4):
            c0, c1 = cs[k], cs[(k + 1) % 4]
            m.tube([q0 + (c0 if i % 2 else c1), q1 + (c1 if i % 2 else c0)], r, 3, layer, tint, caps=False)
            m.tube([q1 + c0, q1 + c1], r, 3, layer, tint, caps=False, detail=True)


def tower_crane(m, l):
    lattice(m, l, (0, 0, 0), (0, 17, 0), (1, 1), 'paint', 1.1)
    m.box((0, .3, 0), (2.2, .6, 2.2), 'concrete', bevel=.04)
    lattice(m, l, (.5, 17.3, 0), (10, 17.3, 0), (.7, .6), 'paint', .9, .03)
    lattice(m, l, (-.5, 17.3, 0), (-5, 17.3, 0), (.7, .6), 'paint', 1.0, .03)
    lattice(m, l, (0, 17.4, 0), (0, 20.2, 0), (.5, .5), 'paint', 1.0, .03)
    m.box((-4.3, 16.9, 0), (1.0, 1.1, .8), 'concrete', bevel=.03)
    m.box((.75, 16.4, .5), (1.0, 1.2, .9), 'paint', None, 1, .05)
    m.box((1.15, 16.5, .5), (.24, .7, .84), 'glass', bevel=0)
    for x in (9.4, -4.4):
        m.tube([(0, 20.1, 0), (x, 17.6, 0)], .02, 4, 'rubber', caps=False)
    m.box((6.6, 16.94, 0), (.6, .16, .6), 'rust', bevel=.02)
    m.tube([(6.6, 16.9, 0), (6.6, 12.2, 0)], .016, 4, 'rubber', caps=False)
    m.box((6.6, 12.1, 0), (.26, .4, .2), 'paint', None, 1, .04)
    m.tube([(6.6, 11.9, 0), (6.6, 11.72, 0), (6.68, 11.62, 0), (6.76, 11.7, 0)], .03, 5, 'metal')


def portal_crane(m, l):
    for x in (-4, 4):
        lattice(m, l, (x, .3, -.9), (x, 8, -.35), (.5, .3), 'paint', 1.1, .04)
        lattice(m, l, (x, .3, .9), (x, 8, .35), (.5, .3), 'paint', 1.1, .04)
        m.box((x, .7, 0), (1.0, .9, 2.4), 'paint', None, 1, .05)
        for z in (-.8, .8):
            m.cyl((x - .15, .24, z), .24, .3, 12, 'rust', axis='x')
        m.quad((x + .505, .75, 0), 1.6, .24, 'tech', 'hazard', 'x')
        m.quad((x - .505, .75, 0), 1.6, .24, 'tech', 'hazard', '-x')
    m.box((0, 8.4, 0), (9.5, .78, .9), 'paint', 'x', 1, .03)
    for s in (-1, 1):
        for i in range(0 if l else 10):
            m.box((-4.3 + i * .955, 8.4, s * .47), (.07, .74, .06), 'paint', 'y', 1, .008)
        m.quad((0, 8.45, s * .456), 2.6, .5, 'tech', 'numbers', 'z' if s > 0 else '-z', tint=1)
        m.tube([(-4.7, 9.5, s * .5), (4.7, 9.5, s * .5)], .022, 4, 'metal', caps=False, detail=True)
    m.box((1.2, 9.1, 0), (1.3, .6, 1.0), 'rust', bevel=.05)
    for z in (-.2, .2):
        m.tube([(1.2, 8.0, z), (1.2, 4.9, z * .6)], .018, 4, 'rubber', caps=False)
    m.box((1.2, 4.75, 0), (.5, .36, .44), 'paint', None, 1, .05)
    m.tube([(1.2, 4.6, 0), (1.2, 4.3, 0), (1.32, 4.14, 0), (1.44, 4.26, 0)], .05, 6, 'metal')


def watchpost(m, l):
    m.box((0, 2, 0), (.34, 4, .34), 'timber', 'y', bevel=.02)
    for a in range(4):
        x, z = [(1, 1), (1, -1), (-1, -1), (-1, 1)][a]
        m.tube([(x * .14, 2.6, z * .14), (x * 1.3, 4.0, z * 1.3)], .055, 5, 'timber')
        m.box((x * 1.38, 5.2, z * 1.38), (.1, 2.0, .1), 'timber', 'y', bevel=.01)
    m.box((0, 4.15, 0), (3.0, .28, 3.0), 'woodDark', 'x', bevel=.02)
    for s in (-1, 1):
        for y in (4.7, 5.15):
            m.box((0, y, s * 1.42), (2.8, .12, .05), 'wood', 'x', bevel=.008)
            m.box((s * 1.42, y, 0), (.05, .12, 2.8), 'wood', 'z', bevel=.008)
        m.box((0, 6.5, s * .84), (3.5, .05, 1.86), 'corrRust', 'z', bevel=0, rot=(s * 20, 0, 0))
    for z in (-.2, .2):
        m.box((.32, 2.1, z), (.05, 4.3, .05), 'timber', 'y', bevel=0, detail=True)
    for i in range(0 if l else 12):
        m.box((.32, .3 + i * .33, 0), (.04, .04, .42), 'timber', 'z', bevel=0)
    m.box((0, .12, 0), (.9, .24, .9), 'concrete', bevel=.02)


def scaffold(m, l):
    for x in (-1.4, 1.4):
        for z in (-.85, .85):
            m.cyl((x, 0, z), .032, 4.5, 6, 'metal')
            m.cyl((x, 0, z), .08, .02, 6, 'metal', detail=True)
    for y in (1.0, 2.1, 3.42, 4.4):
        for z in (-.85, .85):
            m.tube([(-1.5, y, z), (1.5, y, z)], .024, 5, 'metal', caps=False)
        for x in (-1.4, 1.4):
            m.tube([(x, y, -.95), (x, y, .95)], .024, 5, 'metal', caps=False, detail=True)
    for s in (-1, 1):
        m.tube([(-1.4 * s, .1, s * .88), (1.4 * s, 2.1, s * .88)], .02, 4, 'metal', caps=False)
        m.tube([(1.4 * s, 2.1, s * .88), (-1.4 * s, 3.4, s * .88)], .02, 4, 'metal', caps=False)
    for i in range(4):
        m.box((0, 3.57, -.75 + i * .5), (3.2, .06, .44), 'wood', 'x', bevel=.008)
    m.box((0, 3.68, .98), (3.1, .16, .03), 'wood', 'x', bevel=.005, detail=True)
    g = [[(-1.42, 4.3 - r * 1.25, -.9 + .03 * math.sin(c * 2.1 + r), ) if False else (-1.42 + 2.84 * c / 5, 4.35 - r * .65, -.9 + .05 * math.sin(c * 2.1 + r)) for c in range(6)] for r in range(3)]
    m.cloth(g, 'canvas', tint=1)


def fence_steel(m, l):
    for x in (-1.98, 0, 1.98):
        m.box((x, .76, 0), (.06, 1.52, .06), 'paint', 'y', 1, .006)
    for y in (.16, 1.4):
        m.box((0, y, 0), (4.0, .045, .04), 'paint', 'x', 1, 0)
    for i in range(14 if l else 29):
        x = -1.86 + 3.72 * i / (13 if l else 28)
        m.box((x, .78, 0), (.022 if not l else .03, 1.36, .018), 'paint', 'y', 1, 0)


def fence_wood(m, l):
    r = random.Random(9)
    for x in (-1.9, -.63, .63, 1.9):
        m.box((x, .78, -.03), (.1, 1.56, .09), 'timber', 'y', bevel=.01)
    for y in (.35, 1.15):
        m.box((0, y, -.0), (4.0, .1, .04), 'timber', 'x', bevel=.005)
    n = 10 if l else 20
    for i in range(n):
        h = 1.36 + r.random() * .14
        m.box((-2 + 4 / n * (i + .5), .05 + h / 2, .045), (4 / n * .9, h, .025), 'woodDark', 'y', bevel=.004)


def fence_bamboo(m, l):
    for x in (-1.9, 0, 1.9):
        m.cyl((x, 0, -.05), .055, 1.58, 7, 'timber')
    n = 16 if l else 42
    for i in range(n):
        m.cyl((-1.95 + 3.9 * i / (n - 1), .05, .02), .036 if not l else .07, 1.4 + .05 * ((i * 7) % 3), 5, 'plywood', 0)
    for y in (.3, .85, 1.3):
        m.cyl((-2.0, y, .065), .03, 4.0, 6, 'plywood', axis='x')
        for x in (-1.2, -.4, .4, 1.2):
            m.box((x, y, .07), (.03, .09, .07), 'burlap', bevel=0, detail=True)


def fence_rail(m, l):
    """石や鉄の橋の欄干ふう。欧風の面で使う"""
    m.box((0, .12, 0), (4.0, .24, .2), 'rock', 'x', bevel=.02)
    for x in (-1.9, 1.9):
        m.box((x, .78, 0), (.2, 1.5, .2), 'rock', 'y', bevel=.02)
        m.lathe([(.14, 1.53), (.16, 1.57), (.06, 1.62), (.1, 1.7), (.001, 1.8)], 8, 'rock', c=(x, 0, 0))
    m.box((0, 1.38, 0), (3.7, .07, .05), 'rust', 'x', bevel=.008)
    m.box((0, .34, 0), (3.7, .05, .05), 'rust', 'x', bevel=.008)
    for i in range(10 if l else 20):
        x = -1.7 + 3.4 * i / (9 if l else 19)
        m.box((x, .86, 0), (.03, 1.04, .03), 'rust', 'y', bevel=0)
        m.lathe([(.001, 1.42), (.035, 1.46), (.001, 1.56)], 4, 'rust', c=(x, 0, 0), detail=True)


def rubble(seed, layer, soil):
    def f(m, l):
        r = random.Random(seed)
        # 丸く崩れた山。裾は不揃いに広がり、地面へ消える
        k, rings = (9, 3) if l else (18, 6)
        edge = [1.02 + .3 * r.random() for _ in range(k)]
        vs = [(0, .66, 0)]
        for q in range(1, rings + 1):
            e = q / rings
            for c in range(k):
                a = c / k * 2 * math.pi
                rad = e * (edge[c] * e + 1.05 * (1 - e))
                vs.append((math.cos(a) * rad, .6 * (1 - e ** 1.7) + (.14 * (r.random() - .4) if e < 1 else -.03), math.sin(a) * rad))
        fs = [(0, 1 + (c + 1) % k, 1 + c) for c in range(k)] + [tuple(1 + (rings - 1) * k + c for c in range(k))]
        for q in range(rings - 1):
            fs += [(1 + q * k + c, 1 + q * k + (c + 1) % k, 1 + (q + 1) * k + (c + 1) % k, 1 + (q + 1) * k + c) for c in range(k)]
        m.mesh(vs, fs, soil, 0, 40)
        for i in range(9 if l else 34):
            a, d = r.random() * 6.28, r.random() ** .6 * 1.02
            big = 1 if i < 14 else .5
            s = ((.2 + r.random() * .42) * big, (.1 + r.random() * .2) * big, (.18 + r.random() * .34) * big)
            y = .6 * (1 - d ** 1.7) * .95 + .08 * big
            m.box((math.cos(a) * d, y, math.sin(a) * d), s, layer if r.random() < .7 else 'concreteOld', bevel=.025, rot=(r.random() * 50 - 25, r.random() * 180, r.random() * 50 - 25))
        for i in range(5):
            a = r.random() * 6.28
            p = V((math.cos(a) * .5, .5, math.sin(a) * .5))
            m.tube([p, p + V((r.random() - .5, .3 + r.random() * .2, r.random() - .5)) * .8, p + V((r.random() - .5, .25, r.random() - .5)) * 1.5], .011, 4, 'rust', detail=True)
        m.box((.2, .74, -.1), (1.1, .05, .18), 'timber', 'x', bevel=.008, rot=(4, 35, 14), detail=True)
    return f


# ── 手元の小物 ──
def cone(m, l):
    m.box((0, .02, 0), (.38, .04, .38), 'rubber', bevel=.008)
    m.lathe([(.14, .04), (.085, .32)], 12, 'canvas', 1)
    m.lathe([(.086, .32), (.062, .46)], 12, 'plaster')
    m.lathe([(.062, .46), (.03, .68), (.001, .69)], 12, 'canvas', 1)


def bollard(m, l):
    """岸壁の係留柱"""
    m.lathe([(.3, 0), (.3, .05), (.16, .09), (.14, .34), (.24, .4), (.25, .46), (.16, .5), (.001, .51)], 14, 'paint', 1)
    for k in range(3):
        m.lathe([(.155, .1 + k * .05), (.185, .125 + k * .05), (.155, .15 + k * .05)], 12, 'burlap', detail=True)
    m.tube([(.17, .14, 0), (.42, .03, .1), (.7, .025, -.05), (1.0, .025, .12), (1.3, .025, .02)], .026, 5, 'burlap', detail=True)


def rope_coil(m, l):
    n, turns = (8, 2) if l else (12, 3)
    for k in range(turns):
        rise = k * .18 / turns
        m.tube([((.34 - k * .03) * math.cos(a), .03 + rise, (.34 - k * .03) * math.sin(a)) for a in [2 * math.pi * i / n for i in range(n + 1)]], .05 if l else .036, 3 if l else 4, 'burlap', caps=False)
    m.tube([(.3, .03, .1), (.6, .025, .2), (.8, .025, 0)], .028, 5, 'burlap', detail=True)


def net_pile(m, l):
    r = random.Random(4)
    n = 4 if l else 9
    g = [[((c / n - .5) * 1.5, max(0, .42 * math.sin(math.pi * c / n) ** .7 * math.sin(math.pi * q / n) ** .7 + (r.random() - .5) * .09 * (0 < c < n and 0 < q < n)), (q / n - .5) * 1.1) for c in range(n + 1)] for q in range(n + 1)]
    m.cloth(g, 'tech', 'net', double=False)
    for i in range(6):
        m.lathe([(.001, 0), (.05, .03), (.05, .09), (.001, .12)], 6, 'canvas', 1, c=(r.random() * 1.0 - .5, .28 * r.random() + .1, r.random() * .7 - .35), detail=True)


def chochin(rect):
    def f(m, l):
        m.lathe([(.06, .0), (.065, .03)], 10, 'rubber', detail=True)
        prof = [(.09, .03), (.17, .2), (.17, .32), (.09, .49)] if l else [(.065, .03), (.14, .09), (.17, .2), (.17, .32), (.14, .43), (.065, .49)]
        u0, v0, u1, v1 = L.rect_uv('cloth', rect)
        seg = 6 if l else 12
        li = L.INDEX['cloth']
        for i in range(len(prof) - 1):
            for k in range(seg):
                a0, a1 = 2 * math.pi * k / seg, 2 * math.pi * (k + 1) / seg
                p = [V((prof[j][0] * math.cos(a), prof[j][1], prof[j][0] * math.sin(a))) for j, a in ((i, a0), (i + 1, a0), (i + 1, a1), (i, a1))]
                def uvof(j, t):
                    return (u0 + (u1 - u0) * ((t * 2) % 1.0001), v0 + (v1 - v0) * (prof[j][1] - .03) / .46)
                uv = [uvof(i, k / seg), uvof(i + 1, k / seg), uvof(i + 1, (k + 1) / seg), uvof(i, (k + 1) / seg)]
                n = [V((math.cos(a), 0, math.sin(a))) for a in (a0, a0, a1, a1)]
                for t in ((0, 1, 2), (0, 2, 3)):
                    m.tri([p[j] for j in t], [n[j] for j in t], [uv[j] for j in t], li, 255, 0, 190)
        m.lathe([(.065, .49), (.06, .53), (.001, .54)], 10, 'rubber')
    return f


def nobori(rect):
    def f(m, l):
        m.cyl((0, 0, 0), .016, 2.7, 5, 'metal')
        m.cyl((0, 2.6, 0), .01, .52, 4, 'metal', axis='x')
        m.lathe([(.17, 0), (.17, .07), (.06, .1)], 10, 'rubber')
        g = [[(.03 + .48 * c / 3, 2.58 - 1.84 * r / 6, .035 * math.sin(r * 1.1 + c * .9) * (c / 3)) for c in range(4)] for r in range(7)]
        m.cloth(g, 'cloth', rect)
    return f


def noren(rect):
    """1.8m 幅、上端が y=0"""
    def f(m, l):
        m.cyl((-.95, .02, 0), .016, 1.9, 5, 'timber', axis='x')
        g = [[(-.9 + 1.8 * c / 8, -.62 * r / 3, .03 * math.sin(c * 1.9 + r) * r / 3) for c in range(9)] for r in range(4)]
        m.cloth(g, 'cloth', rect)
    return f


def banner(m, l):
    g = [[(-.5 + c * .5, -2.2 * r / 5, .05 * math.sin(r * 1.2 + c)) for c in range(3)] for r in range(6)]
    m.cloth(g, 'canvas', tint=1)
    m.cyl((-.55, .02, 0), .02, 1.1, 5, 'timber', axis='x')


def trough(m, l):
    """湯の出る木の樋(高さ .55)"""
    for s in (-1, 1):
        m.box((0, .47, s * .13), (1.6, .18, .04), 'woodDark', 'x', bevel=.006)
    m.box((0, .39, 0), (1.6, .04, .26), 'woodDark', 'x', bevel=.006)
    m.box((0, .455, 0), (1.56, .01, .22), 'glass', bevel=0)
    for x in (-.6, .6):
        m.box((x, .18, 0), (.1, .38, .2), 'timber', 'y', bevel=.01)


def tub(m, l):
    m.lathe([(.19, 0), (.22, .2), (.2, .2), (.175, .03), (.001, .03)], 12, 'plywood')
    for y in (.05, .15):
        m.lathe([(.196 + y * .1, y - .012), (.204 + y * .1, y), (.196 + y * .1, y + .012)], 12, 'metal', detail=True)


def paper(m, l):
    m.cloth([[(-.1, .012, -.14), (.1, .03, -.13)], [(-.1, .02, .14), (.1, .01, .14)]], 'posters', 'paper', double=False)


def bottle(m, l):
    m.lathe([(.001, 0), (.036, .0), (.038, .15), (.014, .2), (.014, .25), (.001, .25)], 7, 'glass')


def brick_bit(m, l):
    m.box((0, .035, 0), (.21, .065, .1), 'brick', bevel=.008)


def plank_bit(m, l):
    m.box((0, .02, 0), (1.1, .03, .14), 'timber', 'x', bevel=.006)


def cable(m, l):
    n = 10 if l else 20
    m.tube([(-1.5 + 3 * i / n, .012, math.sin(i / n * 7) * .3 + math.sin(i / n * 15 + 1) * .09) for i in range(n + 1)], .011, 3 if l else 4, 'rubber', caps=False)


def lamp_post_small(m, l):
    """足元灯 .5m"""
    m.box((0, .24, 0), (.14, .48, .14), 'timber', 'y', bevel=.01)
    m.box((0, .38, 0), (.146, .14, .146), 'plaster', bevel=0, emis=200)
    m.box((0, .5, 0), (.22, .04, .22), 'woodDark', bevel=.008)


def brazier(m, l):
    """火床。火は発光の層で見せる"""
    m.lathe([(.14, 0), (.1, .1), (.24, .3), (.28, .48), (.25, .48), (.2, .34), (.001, .34)], 10, 'rust')
    r = random.Random(2)
    for i in range(3 if l else 9):
        a = r.random() * 6.28
        m.box((math.cos(a) * .1, .4 + r.random() * .05, math.sin(a) * .1), (.1, .08, .1), 'rust', rot=(r.random() * 90, r.random() * 90, 0), bevel=0, emis=235)


def luggage(m, l):
    """荷物を積んだ台車の上の鞄の山 1.0 x .8 x .7"""
    r = random.Random(12)
    for i, (x, y, z, w, h, d) in enumerate([(-.25, .16, 0, .46, .32, .6), (.25, .13, .05, .44, .26, .62), (-.22, .44, .05, .5, .24, .5), (.26, .4, -.04, .42, .28, .5), (0, .68, 0, .6, .22, .44)]):
        m.box((x, y, z), (w, h, d), 'canvas' if i % 2 else 'rubber', None, 1 if i % 2 else 0, .035, rot=(0, r.random() * 12 - 6, 0))
        m.box((x, y + h / 2 + .012, z), (.16, .02, .03), 'rubber', bevel=0, detail=True)


def luggage_cart(m, l):
    """空港の手荷物カート。1.9 x 1.0 x 0.9"""
    m.box((0, .3, 0), (1.7, .07, .86), 'tread', 'x', bevel=.008)
    for x in (-.6, .6):
        for z in (-.34, .34):
            m.cyl((x, .13, z - .04), .13, .08, 10, 'rubber', axis='z')
    for z in (-.38, .38):
        m.tube([(-.84, .3, z), (-.84, .98, z)], .022, 6, 'metal')
    m.tube([(-.84, .98, -.38), (-.84, .98, .38)], .026, 6, 'rubber')
    m.tube([(.85, .28, 0), (1.25, .1, 0)], .025, 5, 'paint', 1, detail=True)
    r = random.Random(3)
    for i, (x, y, z, w, h, d) in enumerate([(-.42, .48, 0, .5, .3, .68), (.14, .46, .04, .52, .26, .6), (.6, .5, -.03, .34, .34, .6), (-.3, .74, .03, .6, .22, .46)]):
        m.box((x, y, z), (w, h, d), 'canvas' if i % 2 else 'rubber', None, 1 if i % 2 else 0, .035, rot=(0, r.random() * 10 - 5, 0))


def stool(m, l):
    """屋台の丸椅子 .32 x .42"""
    m.cyl((0, .38, 0), .16, .04, 14, 'plankPaint', 1)
    for k in range(4):
        a = k * math.pi / 2 + .78
        m.tube([(math.cos(a) * .17, 0, math.sin(a) * .17), (math.cos(a) * .11, .39, math.sin(a) * .11)], .013, 5, 'metal')
    m.tube([(.16 * math.cos(a), .14, .16 * math.sin(a)) for a in [i * math.pi / 4 for i in range(9)]], .008, 4, 'metal', detail=True)


def leaf_pile(m, l):
    """吹き寄せられた落ち葉。厚さ9cm"""
    r = random.Random(7)
    n = 5 if l else 9
    for cx, cz, rad, h in ((0, 0, .62, .09), (.42, .2, .4, .06), (-.38, -.22, .34, .05)):
        vs, fs = [(cx, h, cz)], []
        for ring, (k, y) in enumerate(((1, 0),) if l else ((.55, h * .7), (1, 0))):
            for i in range(n):
                a = i * 2 * math.pi / n
                q = rad * k * r.uniform(.8, 1.15)
                vs.append((cx + math.cos(a) * q, y, cz + math.sin(a) * q * .8))
        for i in range(n):
            j = (i + 1) % n
            fs += [(0, 1 + j, 1 + i)] + ([] if l else [(1 + i, 1 + j, 1 + n + j, 1 + n + i)])
        m.mesh(vs, fs, 'soil', 0, 60)


def cart_base(m, l):
    """空港の荷台 2.6 x .42 x 1.4"""
    m.box((0, .36, 0), (2.6, .1, 1.4), 'tread', 'x', bevel=.01)
    for s in (-1, 1):
        m.box((0, .36, s * .7), (2.62, .14, .05), 'paint', 'x', 1, .01)
        for x in (-.95, .95):
            m.cyl((x, .15, s * .56 - .05), .15, .1, 10, 'rubber', axis='z')
    m.tube([(1.3, .3, 0), (1.9, .12, 0)], .03, 5, 'paint', 1)


def ph(src, model, fn):
    bm = import_model(src, model)
    return lambda m, l: fn(m, l, bm)


def models(src):
    P = place_model

    def one(model, layer=None, quad=None, t0=900, t1=160, size=None, **k):
        bm = import_model(src, model, k.pop('want', None))
        if k.pop('weld', False):
            # 絵の継ぎ目で頂点が分かれていると、減らした時に口が開く
            lo, hi = bounds(bm)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=max(hi - lo) * 2e-4)
        return lambda m, l: P(m, bm, layer, t1 if l else t0, size, quad=quad, **k)
    rock = [import_model(src, r) for r in ('namaqualand_boulder_03', 'moon_rock_02', 'moon_rock_04')]

    def boulder(i, yaw):
        return lambda m, l: P(m, rock[i], 'rock', 70 if l else 420, (2.36, 1.52, 2.36), yaw=yaw, boxify=.5, code='tile', smooth=55)
    return [
        both('rockA', boulder(0, 0)), both('rockB', boulder(1, 40)), both('rockC', boulder(2, 90)),
        both('drum', one('barrel_03', 'barrel', t0=640, t1=120, size=(.6, .9, .6), tint=1)),
        both('wineBarrel', one('wine_barrel_01', 'wineBarrel', t0=620, t1=120, size=(.66, .94, .66))),
        both('substation', one('utility_box_02', 'substation', t0=900, t1=140, size=(None, 1.5, None))),
        both('generator', one('portable_generator', 'generator', t0=760, t1=160, size=(None, .58, None))),
        both('aircon', one('exterior_aircon_unit', 'aircon', t0=900, t1=130, size=(None, .78, None), want=lambda o: 'rust' not in o.name and not o.name.endswith('_02'))),
        both('coveredCar', one('covered_car', 'coveredCar', t0=2000, t1=300, size=(4.0, 1.38, 2.0), yaw=90)),
        both('benchWood', one('painted_wooden_bench', 'bench', t0=600, t1=160, size=(1.5, None, None))),
        both('milCrate', one('old_military_crate', 'milCrate', t0=460, t1=90, size=(1.0, .5, .55))),
        both('stump', one('tree_stump_01', 'stump', t0=500, t1=130, size=(1.0, .5, 1.0))),
        both('crateHero', one('wooden_crate_02', 'crateHero', t0=1000, t1=140, size=(.9, .7, .7))),
        both('tyre', one('old_tyre', None, 'tyre', 290, 80, (.66, .22, .66))),
        both('trashCan', one('metal_trash_can', None, 'trashCan', 320, 80, (.5, .58, .5), want=lambda o: True)),
        both('potClay', one('planter_pot_clay', None, 'potClay', 210, 60, (.4, None, .4))),
        both('basket', one('wicker_basket_01', None, 'basket', 280, 60, (.5, None, None))),
        both('bucket', one('wooden_bucket_01', None, 'bucket', 260, 70, (None, .34, None))),
        both('cement', one('cement_bag', None, 'cement', 200, 60, (.62, .16, .42))),
        both('trashBag', one('trashbag', None, 'trashBag', 280, 70, (.6, .5, .6))),
        both('jerry', one('metal_jerrycan_green', None, 'jerry', 300, 80, (None, .47, None))),
        both('toolbox', one('metal_toolbox', None, 'toolbox', 300, 80, (.5, None, None))),
        both('propane', one('propane_tank', None, 'propane', 300, 80, (None, .58, None))),
        both('extinguisher', one('korean_fire_extinguisher_01', None, 'extinguisher', 300, 70, (None, .52, None), want=lambda o: True)),
        both('hydrant', one('fire_hydrant', None, 'hydrant', 900, 150, (None, .58, None))),
        both('andon', one('wooden_lantern_01', None, 'andon', 300, 70, (None, .42, None), emis=0)),
        both('lifebuoy', one('lifebuoy', None, 'lifebuoy', 300, 80, (.72, None, None))),
        both('vase', one('ceramic_vase_02', None, 'vase', 260, 60, (None, .5, None), weld=True)),
        both('catStatue', one('concrete_cat_statue', None, 'catStatue', 500, 90, (None, .44, None))),
        both('plasticCrate', one('plastic_crate_02', None, 'plasticCrate', 340, 60, (.56, .3, .38), tint=1)),
        both('suitcase', one('vintage_suitcase', None, 'suitcase', 260, 90, (.62, None, None), tint=1)),
        both('can', one('can_rusted', None, 'can', 96, 30, (.09, .13, .09))),
        both('lightOld', light_old(src)),
    ]


def all_things(src):
    S = signboard
    made = [
        both('carSedan', car(SEDAN, 0, 2)), both('carVan', car(VAN, 0, 1, van=True)), both('barricadeRear', barricade(-1)), both('barricadeFront', barricade(1)),
        both('cabCargo', truck_cab(False)), both('cabMil', truck_cab(True)), both('bedBox', truck_bed('box')), both('bedCanvas', truck_bed('canvas')),
        both('forkliftBody', forklift_body), both('forkliftMast', forklift_mast), both('tankHull', tank_hull), both('tankTurret', tank_turret),
        both('train', train, (.9, 0, 0)), both('apc', apc),
        both('streetlight', streetlight),
        both('signShop', S(('boards', 'shokudo'), [('boards', 'arrowL'), ('boards', 'parking')], 110)), both('signOnsen', S(('boards', 'onsen'), [('boards', 'arrowL'), ('boards', 'exit')], 90)),
        both('signRoad', S(('boards', 'roadA'), [('boards', 'gate')], 30)), both('signDepot', S(('boards', 'soko'), [('boards', 'gate'), ('boards', 'arrowL')], 30)),
        both('benchIron', bench_iron), both('benchStone', bench_stone), both('vending', vending), both('gasBottle', gas_bottle),
        both('toriiLeft', torii_post(-1)), both('toriiRight', torii_post(1)), both('toriiBeam', torii_beam), both('stoneLantern', stone_lantern), both('lanternTall', lantern_tall), both('gravestone', gravestone), both('well', well), both('wellRoof', well_roof), both('pier', pier),
        both('utilityPole', utility_pole), both('antenna', antenna), both('smokestack', smokestack), both('gasTank', gas_tank), both('waterTower', water_tower), both('transformer', transformer), both('insulator', insulator),
        both('towerCrane', tower_crane), both('portalCrane', portal_crane), both('watchpost', watchpost), both('scaffold', scaffold),
        both('fenceSteel', fence_steel), both('fenceWood', fence_wood), both('fenceBamboo', fence_bamboo), both('fenceRail', fence_rail),
        both('rubbleA', rubble(1, 'concrete', 'concreteOld')), both('rubbleB', rubble(2, 'brick', 'concreteOld')), both('rubbleC', rubble(3, 'sandstone', 'rock')),
        both('cone', cone), both('bollard', bollard), both('ropeCoil', rope_coil), both('netPile', net_pile),
        both('chochinRed', chochin('chochinRed')), both('chochinWhite', chochin('chochinWhite')),
        both('noboriA', nobori('noborA')), both('noboriB', nobori('noborB')), both('noboriC', nobori('noborC')), both('noboriD', nobori('noborD')),
        both('norenYu', noren('norenBlue')), both('norenRed', noren('norenRed')), both('norenMeshi', noren('norenIndigo')), both('banner', banner),
        both('trough', trough), both('tub', tub), both('paper', paper), both('bottle', bottle), both('brickBit', brick_bit), both('plankBit', plank_bit), both('cable', cable),
        both('lampSmall', lamp_post_small), both('brazier', brazier), both('luggage', luggage), both('cartBase', cart_base), both('luggageCart', luggage_cart), both('stool', stool), both('leafPile', leaf_pile),
    ]
    return made + models(src)
