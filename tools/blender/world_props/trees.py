"""木と草。幹は不透明の側、葉は抜き型の板。葉の法線は木の中心から外へ向け、丸い塊として照らす。"""
import math
import random

from mathutils import Matrix, Vector as V

from cover import both
from kit import import_model, place_model

TILES = ['fir', 'pine', 'broad', 'bush', 'maple', 'sakura', 'bamboo', 'fern', 'azalea', 'flowers', 'grass', 'dry', 'reed', 'hedge', 'palm', 'ivy']


def rect(tile, u0=0.0, v0=0.0, u1=1.0, v1=1.0):
    """絵の中の場所。v は上の行が0"""
    i = TILES.index(tile)
    x, y = (i % 4) / 4, (i // 4) / 4
    e = 2 / 2048
    return x + e + (.25 - 2 * e) * u0, y + e + (.25 - 2 * e) * v0, x + e + (.25 - 2 * e) * u1, y + e + (.25 - 2 * e) * v1


def card(m, root, right, up, w, h, r, center, wind=(0, 1), bend=0.0, seg=1, squash=1.0, shade=1.0, two=False):
    """root を下辺の中心にした板。up の向きへ h 伸び、bend の分だけ先が垂れる"""
    right, up = V(right).normalized(), V(up).normalized()
    u0, v0, u1, v1 = r
    rows = []
    for i in range(seg + 1):
        t = i / seg
        c = V(root) + up * h * t + V((0, -1, 0)) * bend * t * t
        rows.append((c - right * w / 2, c + right * w / 2, t))
    face = right.cross(up)
    for i in range(seg):
        a, b = rows[i], rows[i + 1]
        p = [a[0], a[1], b[1], b[0]]
        va, vb = v1 + (v0 - v1) * a[2], v1 + (v0 - v1) * b[2]
        uv = [(u0, va), (u1, va), (u1, vb), (u0, vb)]
        ns, ws = [], []
        for k, q in enumerate(p):
            n = (q - V(center))
            n.y *= squash
            n = n.normalized() if n.length > .01 else V((0, 1, 0))
            n = (n + V((0, .35, 0)) + face * 0).normalized()
            ns.append(n)
            t = a[2] if k < 2 else b[2]
            ws.append(wind[0] + (wind[1] - wind[0]) * t)
        for tri in ((0, 1, 2), (0, 2, 3)):
            m.leaves[m.lod].append([(tuple(p[j]), tuple(ns[j]), uv[j], 0, 255, 0, 0, min(1, ws[j]), min(1, shade)) for j in tri])


def rdir(r):
    z = r.random() * 2 - 1
    a = r.random() * 2 * math.pi
    q = math.sqrt(1 - z * z)
    return V((q * math.cos(a), z, q * math.sin(a)))


def frame(n, r):
    """n を向く板の、乱れた右と上"""
    a = n.cross(V((0, 1, 0)) if abs(n.y) < .9 else V((1, 0, 0))).normalized()
    b = a.cross(n).normalized()
    t = r.uniform(-.7, .7)
    return a * math.cos(t) + b * math.sin(t), b * math.cos(t) - a * math.sin(t)


def clump(m, c, rad, n, tile, size, r, shade=(.55, 1.0), wind=.5, whole=None, lodn=.28, lods=1.55):
    """葉の塊。whole があれば、その中心で照らす(木全体を1つの丸として見せる)"""
    c, whole = V(c), V(whole or c)
    k = max(3, round(n * lodn)) if m.lod else n
    s0 = size * (lods if m.lod else 1)
    for _ in range(k):
        d = rdir(r)
        q = r.random() ** .45
        p = c + V((d.x * rad[0], d.y * rad[1], d.z * rad[2])) * q * (.82 if m.lod else .92)
        out = (V((d.x, d.y * .6, d.z)) + rdir(r) * .8).normalized()
        right, up = frame(out, r)
        s = s0 * r.uniform(.8, 1.2)
        low = max(0, min(1, (p.y - (whole.y - rad[1] * 1.6)) / (rad[1] * 3.2)))
        sh = shade[0] + (shade[1] - shade[0]) * (.55 * q + .45 * low)
        card(m, p - up * s / 2, right, up, s, s, rect(tile), whole - V((0, rad[1] * .6, 0)), (wind, wind), shade=sh)


def bough(m, pts, r0, r1, bark, seg=7):
    n = len(pts)
    m.tube(pts, [r0 + (r1 - r0) * i / (n - 1) for i in range(n)], seg, bark, caps=False)


def broad(seed, tile, spread, height, bark='barkSmooth', dense=1.0):
    def f(m, l):
        r = random.Random(seed)
        lean = V((r.uniform(-.2, .2), 0, r.uniform(-.2, .2)))
        top = V((0, 2.35, 0)) + lean
        bough(m, [(0, -.05, 0), (.02, .35, 0), tuple(V((0, 1.3, 0)) + lean * .5), tuple(top)], .27, .17, bark, 9)
        for k in range(0 if l else 5):
            a = k * 2 * math.pi / 5 + r.random()
            p = V((math.cos(a) * .26, .02, math.sin(a) * .26))
            bough(m, [tuple(p * 1.9 + V((0, -.03, 0))), tuple(p * 1.1 + V((0, .1, 0))), tuple(p * .55 + V((0, .5, 0)))], .05, .1, bark, 5)
        mid = V((0, height * .68, 0)) + lean
        n = 6
        for k in range(n):
            a = k * 2 * math.pi / n + r.uniform(-.35, .35)
            e = V((math.cos(a) * spread * .6, height * (.6 + .2 * (k % 2)) + r.uniform(-.25, .25), math.sin(a) * spread * .6)) + lean
            bough(m, [tuple(top - V((0, .1 + .1 * k, 0))), tuple((top + e) / 2 + V((0, -.12, 0))), tuple(e)], .12, .035, bark, 6)
            # 葉の塊を小さく分けて、間から空と枝が見えるようにする
            clump(m, e, (spread * .42, height * .11, spread * .42), round(24 * dense), tile, 1.02, r, whole=mid)
        for k in range(3):
            a = k * 2 * math.pi / 3 + r.uniform(-.5, .5)
            e = V((math.cos(a) * spread * .28, height * r.uniform(.84, .92), math.sin(a) * spread * .28)) + lean
            bough(m, [tuple(top), tuple((top + e) / 2), tuple(e)], .1, .03, bark, 5)
            clump(m, e, (spread * .4, height * .1, spread * .4), round(20 * dense), tile, 1.02, r, whole=mid)
    return f


def fir(seed, height, base):
    def f(m, l):
        r = random.Random(seed)
        bough(m, [(0, -.05, 0), (0, height * .4, 0), (0, height * .97, 0)], .2, .02, 'barkPine', 8)
        levels = 7 if l else 15
        for i in range(levels):
            t = i / (levels - 1)
            y = 1.0 + (height - 1.25) * t ** .92
            n = 4 if l else max(4, round(7 - 3 * t))
            length = (base * (1 - t) ** .85 + .3) * (1.12 if l else 1)
            turn = r.random() * 6.28
            for k in range(n):
                a = turn + k * 2 * math.pi / n + r.uniform(-.2, .2)
                out = V((math.cos(a), .12 + .5 * t, math.sin(a))).normalized()
                side = V((-math.sin(a), r.uniform(-.28, .28), math.cos(a)))
                ln = length * r.uniform(.85, 1.12)
                # 絵は根元が左なので、横の辺を枝の向きに合わせる
                branch(m, V((0, y, 0)) + out * .03, out, side, ln, ln * (1.25 if l else 1.0), 'fir', V((0, y - ln * .9, 0)), .28 * ln, 2 if not l and ln > 1 else 1, .5 + .5 * t)
        c = V((0, height * .9, 0))
        card(m, c, (1, 0, 0), (0, 1, 0), .5, height * .13, rect('fir', .55, .2, 1, .8), c - V((0, 1, 0)), (.3, .5))
    return f


def branch(m, root, out, side, length, width, tile, center, droop, seg, shade):
    """左端が根元の絵を、out の向きへ伸ばして貼る"""
    u0, v0, u1, v1 = rect(tile)
    side = V(side).normalized()
    rows = []
    for i in range(seg + 1):
        t = i / seg
        c = root + out * length * t + V((0, -1, 0)) * droop * t * t
        rows.append((c - side * width / 2, c + side * width / 2, t))
    for i in range(seg):
        a, b = rows[i], rows[i + 1]
        p = [a[0], b[0], b[1], a[1]]
        uv = [(u0 + (u1 - u0) * a[2], v1), (u0 + (u1 - u0) * b[2], v1), (u0 + (u1 - u0) * b[2], v0), (u0 + (u1 - u0) * a[2], v0)]
        ts = [a[2], b[2], b[2], a[2]]
        ns = [((q - center).normalized() + V((0, .3, 0))).normalized() for q in p]
        for tri in ((0, 1, 2), (0, 2, 3)):
            m.leaves[m.lod].append([(tuple(p[j]), tuple(ns[j]), uv[j], 0, 255, 0, 0, .15 + .5 * ts[j], min(1, shade * (.62 + .38 * ts[j]) + .12)) for j in tri])


def pine(seed, height):
    """庭の松。幹が曲がり、葉が皿のように段になる"""
    def f(m, l):
        r = random.Random(seed)
        pts = [V((0, -.05, 0))]
        d = V((r.uniform(-.35, .35), 1, r.uniform(-.35, .35)))
        for i in range(6):
            # 当たり判定の幹(高さ3.5m、太さ0.5m)から大きく外れない範囲で曲げる
            p = pts[-1] + d * height * .135
            p.x, p.z = max(-.24, min(.24, p.x)) * (1 if p.y < 3.4 else 1.6), max(-.24, min(.24, p.z)) * (1 if p.y < 3.4 else 1.6)
            pts.append(p)
            d = V((-d.x * 1.15 + r.uniform(-.25, .25), 1, -d.z * 1.15 + r.uniform(-.25, .25)))
        bough(m, [tuple(p) for p in pts], .25, .07, 'barkPine', 9)
        pads = [(2, .95), (3, 1.35), (3, 1.15), (4, 1.3), (5, 1.05), (6, 1.0)]
        for k, (j, size) in enumerate(pads):
            a = k * 2.4 + r.random() * .6
            reach = (1.35 - .16 * k) * (0 if j == 6 else 1)
            c = pts[j] + V((math.cos(a) * reach, .32 + .1 * k * .2, math.sin(a) * reach))
            if reach:
                bough(m, [tuple(pts[j]), tuple((pts[j] + c) / 2 + V((0, .02, 0))), tuple(c)], .09, .03, 'barkPine', 5)
            n = 3 if l else 9
            for i in range(n):
                q = rdir(r)
                off = V((q.x * size * .55, abs(q.y) * .16, q.z * size * .55))
                up = V((math.cos(i * 2.1), r.uniform(-.25, .25), math.sin(i * 2.1))).normalized()
                right = up.cross(V((0, 1, 0))).normalized()
                s = size * (1.5 if l else 1.12) * r.uniform(.85, 1.15)
                card(m, c + off - up * s / 2, right, up, s, s, rect('pine'), c - V((0, size * .7, 0)), (.25, .25), shade=.62 + .38 * min(1, .4 + abs(q.y)))
            for i in range(0 if l else 4):
                b = i * 1.57 + r.random()
                right = V((math.cos(b), 0, math.sin(b)))
                card(m, c + V((0, -.12, 0)) + V((-math.sin(b), 0, math.cos(b))) * r.uniform(-.3, .3) * size, right, (0, 1, 0), size * 1.05, size * .5, rect('pine', 0, .0, 1, .5), c - V((0, size * .7, 0)), (.1, .35), shade=.8)
    return f


def dead(seed):
    def f(m, l):
        r = random.Random(seed)

        def grow(p, d, length, rad, depth):
            pts = [p]
            for _ in range(3):
                d = (d + V((r.uniform(-.25, .25), r.uniform(-.1, .2), r.uniform(-.25, .25)))).normalized()
                pts.append(pts[-1] + d * length / 3)
            bough(m, [tuple(q) for q in pts], rad, rad * .55, 'barkSmooth', max(4, 7 - depth))
            if depth >= (1 if l else 2):
                tip = pts[-1]
                for _ in range(1 if l else 2):
                    a = r.random() * 6.28
                    s = r.uniform(.8, 1.3)
                    card(m, pts[2], (math.cos(a), 0, math.sin(a)), d, s, s * 1.3, rect('reed', .52, .1, 1, 1), tip - V((0, 2, 0)), (.1, .5), shade=.85)
                return
            for i in range(3):
                a = r.random() * 6.28
                q = pts[1 + (i % 3)]
                nd = (d * .7 + V((math.cos(a), r.uniform(.15, .6), math.sin(a)))).normalized()
                grow(q, nd, length * r.uniform(.5, .68), rad * .5, depth + 1)
        bough(m, [(0, -.05, 0), (.02, .3, 0), (0, 1.0, .02)], .24, .17, 'barkSmooth', 8)
        grow(V((0, .95, .02)), V((r.uniform(-.1, .1), 1, r.uniform(-.1, .1))), 3.1, .17, 0)
        for d in (V((1, .25, 0)), V((.1, .25, 1))):
            grow(V((0, 3.0 + d.x * .4, 0)), d.normalized(), 1.5, .08, 1)
    return f


def bamboo(seed, h):
    """竹1本。当たり判定が1本ずつなので、形も1本ずつにする"""
    def f(m, l):
        r = random.Random(seed)
        lx, lz = r.uniform(-.25, .25), r.uniform(-.25, .25)

        def at(y):
            t = y / h
            return V((lx * t ** 2.5 * 3.2, y - .25 * t ** 6, lz * t ** 2.5 * 3.2))
        n = 4 if l else 14
        pts = [tuple(at(h * i / n)) for i in range(n + 1)]
        m.tube(pts, [.06 * (1 - .6 * i / n) for i in range(n + 1)], 8, 'canvas', 1, caps=False)
        for i in range(1, 0 if l else n):
            c = at(h * i / n)
            m.tube([tuple(c - V((0, .012, 0))), tuple(c + V((0, .012, 0)))], .067 * (1 - .6 * i / n), 7, 'canvas', 1, caps=False)
        k = 8 if l else 22
        for i in range(k):
            # 節ごとに枝が出て、葉は枝先で垂れる。上へ行くほど枝は短い
            t = (i + .5) / k
            y = h * (.34 + .68 * t)
            c = at(min(y, h))
            a = i * 2.4 + r.random() * .8
            out = V((math.cos(a), .1, math.sin(a)))
            s = r.uniform(.85, 1.25) * (1.15 - .45 * t) * (1.5 if l else 1)
            p = c + out * s * (.62 - .3 * t) + V((0, .12, 0))
            right, up = V((-math.sin(a), 0, math.cos(a))) * .45 + out * .9, V((0, 1, 0)) - out * r.uniform(.15, .7)
            if s > .9 and not l:
                m.tube([tuple(c), tuple(p + V((0, .05, 0)))], .008, 3, 'canvas', 1, caps=False, detail=True)
            card(m, p - V(up).normalized() * s * .6, right, up, s, s, rect('bamboo'), at(h * .55), (.9, .6), shade=.42 + .5 * t)
    return f


def palm(seed, height):
    def f(m, l):
        r = random.Random(seed)
        lean = V((r.uniform(-.5, .5), 0, r.uniform(-.5, .5)))
        pts = [tuple(V((0, height * t - .05, 0)) + lean * t ** 2.2) for t in (0, .1, .3, .5, .7, .85, 1)]
        m.tube(pts, [.27, .2, .17, .155, .145, .15, .12], 9, 'barkPine', caps=True, metres=.5)
        top = V(pts[-1])
        n = 9 if l else 19
        for i in range(n):
            a = i * 2.4
            rise = .75 - 1.15 * (i / n)
            out = V((math.cos(a), rise, math.sin(a))).normalized()
            side = V((-math.sin(a), 0, math.cos(a)))
            ln = r.uniform(1.9, 2.5)
            branch(m, top + out * .08, out, side, ln, ln * .5, 'palm', top - V((0, 2.5, 0)), 1.0 + .5 * (1 - rise), 2 if l else 4, .8)
        for i in range(0 if l else 5):
            a = i * 1.3
            m.cyl((top.x + .12 * math.cos(a), top.y - .28, top.z + .12 * math.sin(a)), .08, .15, 6, 'plywood', detail=True)
    return f


def shrub(seed, tile, w, h, n=5, dome=True):
    def f(m, l):
        r = random.Random(seed)
        k = 3 if l else n
        for i in range(k):
            a = i * math.pi / k + r.uniform(-.2, .2)
            right = V((math.cos(a), 0, math.sin(a)))
            out = V((-math.sin(a), 0, math.cos(a)))
            s = r.uniform(.85, 1.1)
            off = out * r.uniform(-.16, .16) * w
            card(m, off + V((0, -.03, 0)), right, V((0, 1, 0)) + out * r.uniform(-.35, .35), w * s, h * s, rect(tile), V((0, -h * .25, 0)), (0, .55), shade=.95)
        if dome and not l:
            for i in range(3):
                a = i * 2.1 + r.random()
                out = V((math.cos(a), .9, math.sin(a))).normalized()
                right, up = frame(out, r)
                s = w * .62
                card(m, V((math.cos(a) * w * .2, h * .58, math.sin(a) * w * .2)) - up * s / 2, right, up, s, s, rect('broad' if tile == 'bush' else tile, .05, .05, .95, .7), V((0, -h * .2, 0)), (.3, .3), shade=.9)
    return f


def tuft(tile, w, h, u0=0.0, u1=1.0):
    def f(m, l):
        for i in range(2 if l else 3):
            a = i * math.pi / (2 if l else 3) + .3
            card(m, (0, -.02, 0), (math.cos(a), 0, math.sin(a)), (0, 1, 0), w, h, rect(tile, u0, 0, u1, 1), (0, -h, 0), (0, .6))
    return f


def hedge(m, l):
    """刈り込んだ生垣。1m角を伸ばして使う"""
    r = random.Random(4)
    u0, v0, u1, v1 = rect('hedge')
    for axis, sign in ((0, 1), (0, -1), (2, 1), (2, -1), (1, 1)):
        n = V([sign if i == axis else 0 for i in range(3)])
        right = V((0, 0, -sign)) if axis == 0 else V((sign, 0, 0)) if axis == 2 else V((1, 0, 0))
        up = V((0, 1, 0)) if axis != 1 else V((0, 0, -1))
        c = V((0, .5, 0)) + n * .455
        card(m, c - up * .5, right, up, 1.0 if axis == 1 else .96, 1.0 if axis == 1 else .98, (u0, v0, u1, v1), c - n * 2 - V((0, .4, 0)), (0, 0), shade=.9)
        for _ in range(3 if l else 8):
            p = c + right * r.uniform(-.44, .44) + up * r.uniform(-.44, .44) + n * r.uniform(-.01, .05)
            rr, uu = frame((n + rdir(r) * .35).normalized(), r)
            s = r.uniform(.34, .5)
            card(m, p - uu * s / 2, rr, uu, s, s, rect('broad'), p - n * 2 - V((0, .5, 0)), (.08, .08), shade=r.uniform(.78, 1))


def ivy(m, l):
    """壁に這う蔦。上の辺が y=0、壁は -z 側"""
    r = random.Random(9)
    for i in range(1 if l else 3):
        z = .035 + i * .035
        w, h = (1.9, 1.6) if i == 0 else (1.2, 1.2 - i * .2)
        card(m, (r.uniform(-.3, .3) * (i > 0), -h, z), (1, 0, 0), (0, 1, .02), w, h, rect('ivy'), (0, -h * .5, -3), (.12, .02), shade=.8 + .1 * i)


def pot_plant(src):
    bm = import_model(src, 'planter_pot_clay')

    def f(m, l):
        place_model(m, bm, None, 80 if l else 300, (.4, None, .4), quad='potClay')
        n0 = len(m.leaves[m.lod])
        shrub(5, 'bush', .55, .46, 4, False)(m, l)
        for t in m.leaves[m.lod][n0:]:
            for i, r in enumerate(t):
                t[i] = ((r[0][0], r[0][1] + .28, r[0][2]), *r[1:])
    return f


def pot_palm(src):
    bm = import_model(src, 'planter_pot_clay')

    def f(m, l):
        place_model(m, bm, None, 80 if l else 300, (.46, None, .46), quad='potClay')
        top = V((0, .34, 0))
        r = random.Random(2)
        for i in range(5 if l else 11):
            a = i * 2.4
            out = V((math.cos(a), 1.35 - i * .1, math.sin(a))).normalized()
            branch(m, top, out, V((-math.sin(a), 0, math.cos(a))), r.uniform(.6, .85), .34, 'palm', top - V((0, .7, 0)), .25, 2, .85)
    return f


def all_trees(src):
    return [
        both('broadA', broad(3, 'broad', 2.35, 6.2)), both('broadB', broad(8, 'broad', 2.1, 5.7, 'barkPine')),
        both('mapleA', broad(12, 'maple', 2.1, 5.4)), both('mapleB', broad(15, 'maple', 1.9, 5.0)),
        both('sakuraA', broad(21, 'sakura', 2.4, 5.6)), both('sakuraB', broad(26, 'sakura', 2.2, 5.2)),
        both('firA', fir(2, 8.2, 1.75)), both('firB', fir(7, 6.8, 1.55)), both('pineA', pine(4, 5.6)), both('pineB', pine(11, 5.0)),
        both('deadA', dead(1)), both('deadB', dead(6)), both('deadC', dead(14)), both('bambooA', bamboo(1, 6.1)), both('bambooB', bamboo(5, 5.4)), both('bambooC', bamboo(9, 5.7)),
        both('palmA', palm(1, 5.6)), both('palmB', palm(8, 4.9)),
        both('bushA', shrub(1, 'bush', 1.05, .85)), both('bushB', shrub(2, 'broad', .95, .75)), both('dryBush', shrub(3, 'dry', .9, .7)), both('deadBush', tuft('reed', .6, .7, .52, 1)),
        both('azalea', shrub(4, 'azalea', .95, .75)), both('fern', shrub(5, 'fern', 1.0, .62, 4)), both('flowers', shrub(6, 'flowers', .8, .62, 4, False)), both('grassTuft', tuft('grass', .8, .62)),
        both('hedge', hedge), both('ivy', ivy), both('potPlant', pot_plant(src)), both('potPalm', pot_palm(src)),
    ]
