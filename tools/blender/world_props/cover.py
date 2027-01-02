"""遮蔽物と荷物。slice を持つ形は、端の金具や枠の太さを保ったまま、どんな大きさの箱にも伸ばせる。"""
import math
import random

from mathutils import Vector as V

from kit import Module


def both(name, fn, slice_=None):
    m = Module(name, slice_)
    for l in (0, 1):
        m.lod = l
        fn(m, l)
    return m


def crate(layer, trim, brace):
    def f(m, l):
        m.box((0, .5, 0), (.95, .95, .95), layer, 'x', bevel=0)
        for x in (-1, 1):
            for z in (-1, 1):
                m.box((x * .46, .5, z * .46), (.08, 1, .08), trim, 'y', bevel=.008)
        for y in (.05, .95):
            for s in (-1, 1):
                m.box((0, y, s * .485), (.84, .1, .03), trim, 'x', bevel=.006, detail=True, back=(0, 0, -s))
                m.box((s * .485, y, 0), (.03, .1, .84), trim, 'z', bevel=.006, detail=True, back=(-s, 0, 0))
        if brace:
            for s in (-1, 1):
                m.box((0, .5, s * .485), (.09, .8, .028), trim, 'y', bevel=.006, detail=True, back=(0, 0, -s))
                m.box((s * .485, .5, 0), (.028, .8, .09), trim, 'y', bevel=.006, detail=True, back=(-s, 0, 0))
        else:
            m.quad((.05, .52, .4775), .5, .15, 'tech', 'stencilA', 'z', tint=1, detail=True)
            m.quad((-.05, .6, -.4775), .5, .15, 'tech', 'stencilB', '-z', tint=1, detail=True)
        for x in (-.3, 0, .3):
            m.box((x, .985, 0), (.14, .03, .96), trim, 'z', bevel=.006, detail=True, back=(0, -1, 0))
    return f


def carton(m, l):
    m.box((0, .5, 0), (1, 1, 1), 'cardboard', bevel=.01)
    m.box((0, 1.001, 0), (1.0, .006, .09), 'canvas', tint=1, bevel=0, detail=True)
    m.box((.5, .88, 0), (.006, .24, .09), 'canvas', tint=1, bevel=0, detail=True)
    m.quad((.1, .55, .504), .5, .22, 'tech', 'fragile', 'z', detail=True)
    m.quad((-.504, .55, .1), .5, .22, 'tech', 'fragile', '-x', detail=True)


def container(m, l):
    w, h, d = 6.06, 2.59, 2.44
    hx, hz = w / 2, d / 2
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (hx - .09), h / 2, z * (hz - .09)), (.18, h, .18), 'paint', 'y', 1, .02)
            for y in (.07, h - .07):
                m.box((x * (hx - .09), y, z * (hz - .09)), (.2, .14, .2), 'paint', None, 1, .02, detail=True)
    for z in (-1, 1):
        m.box((0, .08, z * (hz - .06)), (w - .36, .16, .1), 'paint', 'x', 1, .015, back=(0, 0, -z))
        m.box((0, h - .06, z * (hz - .05)), (w - .36, .12, .08), 'paint', 'x', 1, .015, back=(0, 0, -z))
        m.box((0, h / 2, z * (hz - .085)), (w - .34, h - .26, .03), 'corr', None, 1, 0)
        m.quad((hx - .9, h - .55, z * (hz - .068)), 1.0, .3, 'tech', 'numbers', 'z' if z > 0 else '-z', tint=1, detail=True)
        m.quad((-hx + 1.1, h - .5, z * (hz - .068)), 1.1, .32, 'tech', 'stencilB', 'z' if z > 0 else '-z', tint=1, detail=True)
    m.box((0, h - .05, 0), (w - .2, .05, d - .2), 'corr', None, 1, 0)
    m.box((0, .1, 0), (w - .2, .1, d - .2), 'rubber', None, 0, 0)
    m.box((-hx + .07, h / 2, 0), (.03, h - .26, d - .34), 'corr', None, 1, 0)
    m.box((hx - .05, h / 2, 0), (.04, h - .22, d - .34), 'paint', None, 1, 0)
    for s in (-1, 1):
        m.box((hx - .024, h / 2, s * .53), (.03, h - .34, .96), 'paint', None, 1, .012)
        for z in (.3, .78):
            m.cyl((hx + .005, .12, s * z), .022, h - .24, 6, 'metal', detail=True)
            m.box((hx + .012, 1.05, s * z), (.03, .05, .2), 'metal', bevel=0, detail=True, back=(-1, 0, 0))
            for y in (.28, h - .28):
                m.box((hx + .006, y, s * z), (.03, .07, .09), 'paint', None, 1, 0, detail=True, back=(-1, 0, 0))


def uld(m, l):
    w, h, d = 2.0, 1.62, 1.53
    m.box((0, h / 2, 0), (w - .06, h - .06, d - .06), 'metal', bevel=0)
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (w / 2 - .035), h / 2, z * (d / 2 - .035)), (.07, h, .07), 'metal', 'y', bevel=.01)
    for y in (.04, h - .04, h * .55):
        for z in (-1, 1):
            m.box((0, y, z * (d / 2 - .02)), (w - .1, .07, .05), 'metal', 'x', bevel=.008, detail=True)
        for x in (-1, 1):
            m.box((x * (w / 2 - .02), y, 0), (.05, .07, d - .1), 'metal', 'z', bevel=.008, detail=True)
    m.quad((0, h * .76, d / 2 - .026), 1.0, .5, 'tech', 'uld', 'z', detail=True)
    m.quad((0, h * .76, -d / 2 + .026), 1.0, .5, 'tech', 'uld', '-z', detail=True)
    m.box((0, h * .28, d / 2 - .03), (w - .3, h * .42, .02), 'canvas', None, 1, 0)


JERSEY = [(.30, 0), (.30, .09), (.27, .13), (.155, .36), (.12, .92), (.09, 1.0)]


def jersey(m, l):
    half, n = 1.2, len(JERSEY)
    prof = JERSEY if not l else [JERSEY[0], JERSEY[1], JERSEY[3], JERSEY[5]]
    ring = [(x, y) for x, y in prof] + [(-x, y) for x, y in prof[::-1]]
    k = len(ring)
    stations = [(-half, .94), (-half + .04, 1), (half - .04, 1), (half, .94)] if not l else [(-half, 1), (half, 1)]
    verts, faces = [], []
    for z, s in stations:
        verts += [(x * s, y * (1 if y < .01 else (.985 + .015 * (s == 1))), z) for x, y in ring]
    for i in range(len(stations) - 1):
        for j in range(k):
            faces.append((i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j))
    faces += [tuple(range(k)), tuple(range((len(stations) - 1) * k, len(stations) * k))]
    m.mesh(verts, faces, 'concrete', smooth=30, grain='z')
    for z in (-.62, .62):
        for s in (-1, 1):
            m.box((s * .285, .05, z), (.06, .1, .26), 'rubber', bevel=0, detail=True)
        m.tube([(-.05, .98, z - .07), (-.05, 1.05, z - .04), (-.05, 1.05, z + .04), (-.05, .98, z + .07)], .012, 5, 'rust', detail=True)


def hazard_end(m, l):
    """防護壁の端に付ける黄黒の板"""
    for s in (-1, 1):
        m.quad((s * .172, .62, 0), .8, .2, 'tech', 'hazard', 'x' if s > 0 else '-x')


def block(m, l):
    m.box((0, .5, 0), (1, 1, 1), 'concrete', bevel=.035, seg=1)
    for s in (-.25, .25):
        m.tube([(s - .05, .98, 0), (s - .05, 1.05, 0), (s + .05, 1.05, 0), (s + .05, .98, 0)], .014, 5, 'rust', detail=True)


def chunk(seed, layer, rough=.13, cuts=2, squash=1.0):
    """角の欠けた石"""
    import bmesh

    def f(m, l):
        r = random.Random(seed)
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        if not l:
            bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=cuts, use_grid_fill=True)
        for v in bm.verts:
            c = v.co
            edge = sum(1 for a in c if abs(abs(a) - .5) < .01)
            pull = {1: .0, 2: .05, 3: .11}.get(edge, 0) * (1 if not l else .5)
            n = V((r.random() - .5, r.random() - .5, r.random() - .5)) * rough * (1 if not l else .3)
            v.co = c * (1 - pull) + n
            v.co.y = (v.co.y + .5) * squash
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        m.add_bm(bm, layer, None, 0, 0, 42)
    return f


def hesco(m, l):
    r = random.Random(3)
    n = 1 if l else 3
    for face in range(4):
        grid = []
        for i in range(n + 1):
            y = 1 - i / n
            row = []
            for j in range(n + 1):
                x = j / n - .5
                bulge = .47 + .03 * math.cos(x * math.pi) * math.sin(max(.1, y) * math.pi)
                p = (x * .94, y, bulge)
                for _ in range(face):
                    p = (p[2], p[1], -p[0])
                row.append(p)
            grid.append(row)
        m.cloth(grid, 'burlap', double=False)
    # 金網
    for face in range(4):
        def t(p):
            for _ in range(face):
                p = (p[2], p[1], -p[0])
            return p
        for x in (-.47, -.16, .16, .47):
            m.tube([t((x, 0, .5)), t((x, 1.02, .5))], .006, 3, 'metal', detail=True, caps=False)
        for y in (.05, .35, .65, 1.0):
            m.tube([t((-.49, y, .5)), t((.49, y, .5))], .006, 3, 'metal', detail=True, caps=False)
    g = [[((c / 3 - .5) * .94, .96 + .09 * math.sin(math.pi * c / 3) * math.sin(math.pi * q / 3) + r.random() * .02, (q / 3 - .5) * .94) for c in range(4)] for q in range(4)]
    m.cloth(g, 'soil', double=False)


def sandbag(m, l):
    import bmesh
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    if not l:
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=1, use_grid_fill=True)
    for v in bm.verts:
        q = V(v.co) * 2
        two = max(.01, q.length)
        inf = max(abs(a) for a in q)
        q = q * (.35 * inf / two + .65) if not l else q * .93
        sag = 1 - .18 * (abs(q.x) > .6)
        v.co = V((q.x * .29, (q.y * sag + 1) * .09, q.z * .17))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    m.add_bm(bm, 'burlap', 'x', 0, 0, 80)
    m.box((.275, .09, 0), (.03, .05, .1), 'burlap', bevel=0, detail=True)


def tarp(seed):
    """ロープで縛った、布をかぶせた荷"""
    def f(m, l):
        r = random.Random(seed)
        seg = 12 if l else 32
        rows = [(1.0, .30), (.985, .62), (.93, .86), (.8, .95), (.45, .985), (.16, 1.0), (.0, 1.05)] if not l else [(1.0, .4), (.9, .9), (.0, 1.04)]
        phase = [r.random() * 6.28 for _ in range(4)]
        grid = []
        for y, k in rows[::1]:
            row = []
            for s in range(seg + 1):
                a = 2 * math.pi * s / seg
                ca, sa = math.cos(a), math.sin(a)
                p = 7
                rad = (abs(ca) ** p + abs(sa) ** p) ** (-1 / p)
                fold = (math.sin(a * 9 + phase[0]) * .5 + math.sin(a * 17 + phase[1]) * .3) * .035 * (1 - y) ** .8
                lump = (math.sin(a * 2 + phase[2]) + math.sin(a * 3 + phase[3])) * .03 * y
                row.append((ca * rad * .5 * (k + fold), max(0, y + (lump if y > .5 and k > .3 else 0) - (.07 if k > .9 and .9 < y < .99 else 0)), sa * rad * .5 * (k + fold)))
            grid.append(row)
        m.cloth(grid, 'canvas', tint=1, double=False, metres=.9)
        for x in (-.28, .24):
            pts = [(x, .02, .52), (x, .5, .505), (x, .93, .47), (x + .01, 1.01, .2), (x - .01, 1.01, -.2), (x, .93, -.47), (x, .5, -.505), (x, .02, -.52)]
            m.tube(pts, .011, 4, 'burlap', detail=True, caps=False)
        m.tube([(-.525, .42, .5), (.525, .42, .5)], .01, 4, 'burlap', detail=True, caps=False)
        m.tube([(-.525, .42, -.5), (.525, .42, -.5)], .01, 4, 'burlap', detail=True, caps=False)
    return f


def hvac(m, l):
    w, h, d = 1.6, 1.3, 1.1
    m.box((0, h / 2 + .03, 0), (w - .02, h - .06, d - .02), 'paint', None, 1, .02)
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (w / 2 - .08), .03, z * (d / 2 - .08)), (.12, .08, .12), 'rubber', bevel=0, detail=True)
            m.box((x * (w / 2 - .02), h / 2, z * (d / 2 - .02)), (.045, h - .04, .045), 'paint', None, 1, .008, detail=True)
    m.box((0, h - .02, 0), (w, .05, d), 'paint', None, 1, .012)
    for x in (-.4, .4):
        m.quad((x, h * .55, d / 2 + .002), .66, .66, 'tech', 'fan', 'z', tint=1)
        m.cyl((x, h + .002, 0), .3, .06, 12, 'paint', 1, detail=True)
        m.quad((x, h + .066, 0), .54, .54, 'tech', 'fan', 'y', tint=1, detail=True)
    m.quad((0, h * .52, -d / 2 - .002), 1.3, .8, 'tech', 'louver', '-z', tint=1)
    m.quad((w / 2 + .002, h * .52, 0), .8, .8, 'tech', 'louver', 'x', tint=1)
    m.quad((-w / 2 - .002, h * .66, .2), .36, .36, 'tech', 'gauges', '-x')
    m.quad((-w / 2 - .002, h * .62, -.24), .2, .2, 'tech', 'highVolt', '-x', detail=True)
    m.tube([(-w / 2, .22, -.34), (-w / 2 - .07, .22, -.34), (-w / 2 - .07, .02, -.34)], .035, 7, 'metal', detail=True)


def planter(layer, wood):
    def f(m, l):
        t = .09
        for s in (-1, 1):
            m.box((0, .5, s * (.5 - t / 2)), (1, 1, t), layer, 'x' if wood else None, 1 if layer == 'plankPaint' else 0, .018)
            m.box((s * (.5 - t / 2), .5, 0), (t, 1, 1 - 2 * t), layer, 'z' if wood else None, 1 if layer == 'plankPaint' else 0, .018)
        m.box((0, .97, .5 - t * .5), (1.03, .09, t * 1.4), layer, 'x', 1 if layer == 'plankPaint' else 0, .015, detail=True)
        m.box((0, .97, -.5 + t * .5), (1.03, .09, t * 1.4), layer, 'x', 1 if layer == 'plankPaint' else 0, .015, detail=True)
        m.box((.5 - t * .5, .97, 0), (t * 1.4, .09, 1 - t * 2.4), layer, 'z', 1 if layer == 'plankPaint' else 0, .015, detail=True)
        m.box((-.5 + t * .5, .97, 0), (t * 1.4, .09, 1 - t * 2.4), layer, 'z', 1 if layer == 'plankPaint' else 0, .015, detail=True)
        m.box((0, .88, 0), (1 - 2 * t, .02, 1 - 2 * t), 'soil', bevel=0)
    return f


def wall(layer, cap, capless=False):
    """笠石のある低い壁。1x1x1 を伸ばして使う"""
    def f(m, l):
        m.box((0, .46, 0), (1, .92, 1), layer, bevel=.01)
        if not capless:
            m.box((0, .96, 0), (1.06, .085, 1.06), cap, bevel=.022)
        m.box((0, .04, 0), (1.04, .08, 1.04), cap, bevel=.015, detail=True)
    return f


def stall(front):
    """屋台。中は板で塞いである(当たり判定が箱なので、抜けられそうに見せない)"""
    def f(m, l):
        w, h, d = 2.4, 2.4, 1.6
        for x in (-1, 1):
            for z in (-1, 1):
                m.box((x * (w / 2 - .05), h / 2, z * (d / 2 - .05)), (.09, h, .09), 'timber', 'y', bevel=.01)
        m.box((0, .47, 0), (w - .12, .9, d - .12), 'wood', 'x', bevel=0)
        m.box((0, .96, 0), (w, .07, d), 'timber', 'x', bevel=.012)
        m.box((0, 1.62, 0), (w - .2, 1.3, d - .34), 'woodDark', 'x', bevel=0)
        for s in (-1, 1):
            r = random.Random(s + 5)
            x = -w / 2 + .3
            while x < w / 2 - .25 and not l:
                k = r.random()
                hh = .14 + r.random() * .2
                if k < .5:
                    m.lathe([(.05, 0), (.055, hh * .6), (.02, hh * .85), (.02, hh)], 6, 'glass', c=(x, .995, s * (d / 2 - .1)))
                else:
                    m.box((x, .995 + hh * .35, s * (d / 2 - .1)), (.16, hh * .7, .13), 'cardboard' if k < .75 else 'plankPaint', tint=1, bevel=.006)
                x += .2 + r.random() * .16
            m.quad((0, 1.98, s * (d / 2 - .02)), w - .3, .46, 'cloth', front, 'z' if s > 0 else '-z', emis=40)
            m.quad((-.5, 1.42, s * (d / 2 - .166)), .8, .3, 'posters', 'menu', 'z' if s > 0 else '-z', detail=True)
            m.quad((.66, 1.42, s * (d / 2 - .166)), .26, .36, 'posters', 'beer', 'z' if s > 0 else '-z', detail=True)
        rise = .2
        for s in (-1, 1):
            grid = [[(x * (w / 2 + .1), h + rise, 0) for x in (-1, 0, 1)], [(x * (w / 2 + .1), h + .03, s * (d / 2)) for x in (-1, 0, 1)], [(x * (w / 2 + .1), h - .16, s * (d / 2 + .12)) for x in (-1, 0, 1)]]
            m.cloth(grid, 'cloth', 'awning')
        for x in (-1, 1):
            m.lathe([(.001, .3), (.07, .3), (.075, .28), (.12, .24), (.14, .15), (.12, .06), (.075, .02), (.07, 0), (.001, 0)], 8, 'plaster', c=(x * (w / 2 - .18), h - .42, d / 2 + .04), emis=150, detail=True)
    return f


def shed(m, l):
    """シャッターの下りた小屋"""
    w, h, d = 3.0, 2.8, 2.4
    m.box((0, h / 2, 0), (w - .06, h - .08, d - .06), 'corr', None, 1, 0)
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (w / 2 - .05), h / 2, z * (d / 2 - .05)), (.1, h - .04, .1), 'paint', 'y', 1, .01)
    m.box((0, .07, 0), (w, .14, d), 'concrete', bevel=.015)
    m.box((0, h - .05, 0), (w + .12, .1, d + .12), 'corrRust', None, 0, .01)
    m.box((0, 1.15, d / 2 - .015), (w - .7, 2.1, .04), 'shutter', None, 1, 0)
    m.box((0, 2.27, d / 2), (w - .6, .18, .12), 'paint', 'x', 1, .015)
    m.box((0, .17, d / 2 + .012), (w - .7, .05, .05), 'metal', bevel=.008, detail=True)
    for x in (-1, 1):
        m.box((x * (w / 2 - .32), 1.2, d / 2 + .005), (.06, 2.16, .07), 'metal', 'y', bevel=.008, detail=True)
    m.quad((.2, 2.52, d / 2 + .004), 1.5, .28, 'boards', 'soko', 'z', emis=20)
    m.box((-.1, 1.05, -d / 2 + .01), (.95, 2.0, .05), 'paint', None, 1, .012)
    m.box((.26, 1.02, -d / 2 - .03), (.03, .12, .05), 'metal', bevel=.005, detail=True)
    m.quad((-.1, 1.6, -d / 2 - .018), .5, .16, 'boards', 'gate', '-z', detail=True)
    m.quad((w / 2 - .024, 1.7, .3), .7, .7, 'tech', 'louver', 'x', tint=1)
    m.quad((-w / 2 + .024, 1.5, -.2), .5, .7, 'posters', 'safety', '-x', detail=True)
    m.box((w / 2 - .3, 2.45, d / 2 + .08), (.2, .09, .16), 'metal', bevel=.01, detail=True)
    m.quad((w / 2 - .3, 2.4, d / 2 + .163), .16, .05, 'plaster', None, 'z', emis=180, detail=True)


def booth(m, l):
    """遊園地の売り場"""
    w, h, d = 2.4, 2.6, 2.4
    m.box((0, h / 2 - .05, 0), (w - .12, h - .1, d - .12), 'plankPaint', 'y', 1, 0)
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (w / 2 - .06), h / 2, z * (d / 2 - .06)), (.12, h, .12), 'plaster', 'y', bevel=.02)
    for s in (-1, 1):
        f = 'z' if s > 0 else '-z'
        m.box((0, 1.0, s * (d / 2 - .02)), (w - .3, .08, .1), 'plaster', 'x', bevel=.015)
        m.box((0, 1.55, s * (d / 2 - .055)), (w - .6, .95, .03), 'shutter', None, 0, 0)
        m.quad((0, 2.22, s * (d / 2 - .05)), w - .5, .3, 'cloth', 'awning', f)
    for s in (-1, 1):
        grid = [[(s * (w / 2 - .1), 2.5, z * (d / 2)) for z in (1, 0, -1)], [(s * (w / 2 + .12), 2.18, z * (d / 2)) for z in (1, 0, -1)]]
        m.cloth(grid, 'cloth', 'awning')
    m.box((0, h - .03, 0), (w + .12, .08, d + .12), 'plaster', bevel=.02)
    m.lathe([(w / 2 - .05, h), (w / 2 - .25, h + .16), (.5, h + .36), (.12, h + .46), (.05, h + .62), (.0, h + .7)], 12, 'plankPaint', 1, detail=True)


def pallet(m, l):
    w, h, d = 1.2, .15, .8
    if l:
        m.box((0, h / 2, 0), (w, h, d), 'wood', 'x', bevel=0)
        return
    for i in range(6):
        m.box((0, h - .011, -d / 2 + .065 + i * .134), (w, .022, .1), 'wood', 'x', bevel=.003, back=(0, -1, 0))
    for z in (-.34, 0, .34):
        m.box((0, .011, z), (w, .022, .1), 'wood', 'x', bevel=0)
        for x in (-.53, 0, .53):
            m.box((x, .075, z), (.14, .105, .1), 'timber', 'x', bevel=0)
    for x in (-.53, 0, .53):
        m.box((x, .122, 0), (.1, .012, d), 'wood', 'z', bevel=0)


def log(m, l):
    m.cyl((-.5, .5, 0), .49, 1, 9, 'barkPine', axis='x', r1=.45, cap_layer='timber')


def pipe(m, l):
    """太い管。内側は暗い"""
    # 筒は粗い形で辺の数が半分になる。口の輪と辺を揃える
    sides = 10 if l else 18
    m.cyl((-.5, .5, 0), .49, 1, 20 if l else 18, 'concreteOld', axis='x', caps=False)
    for s in (-1, 1):
        ring = [V((s * .5, .5 + .49 * math.cos(a), .49 * math.sin(a))) for a in [2 * math.pi * k / sides for k in range(sides)]]
        inner = [V((s * .5, .5 + .38 * math.cos(a), .38 * math.sin(a))) for a in [2 * math.pi * k / sides for k in range(sides)]]
        deep = [V((s * .3, p.y, p.z)) for p in inner]
        for k in range(sides):
            j = (k + 1) % sides
            for a, b, c, dd, lay in ((ring[k], ring[j], inner[j], inner[k], 'concreteOld'), (inner[k], inner[j], deep[j], deep[k], 'rubber')):
                n = (b - a).cross(dd - a).normalized()
                want = V((s, 0, 0)) if lay == 'concreteOld' else V((0, .5 - (a.y + b.y) / 2, -(a.z + b.z) / 2))
                q = (a, b, c, dd) if n.dot(want) > 0 else (a, dd, c, b)
                n = n if n.dot(want) > 0 else -n
                # 内側は丸く見えるよう、点ごとに軸へ向ける
                ns = [n] * 4 if lay == 'concreteOld' else [V((0, .5 - p.y, -p.z)).normalized() for p in q]
                m.tri((q[0], q[1], q[2]), ns[:3], [(0, 0), (.2, 0), (.2, .2)], __import__('layers').INDEX[lay], 255, 0, 0)
                m.tri((q[0], q[2], q[3]), [ns[0], ns[2], ns[3]], [(0, 0), (.2, .2), (0, .2)], __import__('layers').INDEX[lay], 255, 0, 0)
        m.fan(deep, V((s, 0, 0)), 'rubber')


def spool(m, l):
    """電線の木枠"""
    for s in (-1, 1):
        m.cyl((s * .36 - .04, .62, 0), .62, .08, 20, 'wood', axis='x')
        m.cyl((s * .405, .62, 0), .1, .02, 8, 'rust', axis='x', detail=True)
    m.cyl((-.34, .62, 0), .44, .68, 16, 'rubber', axis='x', caps=False)
    for k in range(7):
        m.cyl((-.32 + k * .092, .62, 0), .455, .05, 14, 'rubber', axis='x', caps=False, detail=True)


def ibc(m, l):
    """水や薬品の白い角タンク"""
    w, h, d = 1.2, 1.16, 1.0
    m.box((0, .07, 0), (w, .14, d), 'metal', bevel=.01)
    m.box((0, .63, 0), (w - .08, .94, d - .08), 'plaster', bevel=.07, seg=1)
    m.cyl((0, 1.09, 0), .1, .05, 10, 'rubber', detail=True)
    for k in range(6):
        for s in (-1, 1):
            m.tube([(-w / 2 + .05 + k * .22, .14, s * (d / 2 - .012)), (-w / 2 + .05 + k * .22, 1.1, s * (d / 2 - .012))], .011, 4, 'metal', detail=True, caps=False)
            m.tube([(s * (w / 2 - .012), .14, -d / 2 + .05 + k * .18), (s * (w / 2 - .012), 1.1, -d / 2 + .05 + k * .18)], .011, 4, 'metal', detail=True, caps=False)
    for y in (.38, .62, .86, 1.1):
        pts = [(-w / 2 + .01, y, -d / 2 + .01), (w / 2 - .01, y, -d / 2 + .01), (w / 2 - .01, y, d / 2 - .01), (-w / 2 + .01, y, d / 2 - .01), (-w / 2 + .01, y, -d / 2 + .01)]
        m.tube(pts, .012, 4, 'metal', detail=y != 1.1, caps=False)
    m.quad((.1, .74, d / 2 + .003), .4, .2, 'tech', 'tagRed', 'z', detail=True)


def tank(m, l):
    """横置きの燃料槽"""
    w, h, d = 3.0, 1.7, 1.5
    m.tube([(-w / 2, .95, 0), (-w / 2 + .08, .95, 0), (-w / 2 + .26, .95, 0), (w / 2 - .26, .95, 0), (w / 2 - .08, .95, 0), (w / 2, .95, 0)], [.28, .55, .74, .74, .55, .28], 18, 'paint', 1)
    for x in (-.9, .9):
        m.box((x, .2, 0), (.24, .4, 1.3), 'concrete', bevel=.02)
        m.tube([(x, .3, -.74), (x, .95, -.75), (x, 1.5, -.5), (x, 1.705, 0), (x, 1.5, .5), (x, .95, .75), (x, .3, .74)], .02, 5, 'metal', detail=True, caps=False)
    m.cyl((.2, 1.66, 0), .2, .1, 12, 'paint', 1, detail=True)
    m.tube([(-.3, 1.66, 0), (-.3, 1.86, 0), (-.3, 1.86, .5), (-.3, .2, .8)], .03, 6, 'metal', detail=True)
    # 胴の中ほどは伸ばされるので、札は伸びない端に貼る
    for s in (-1, 1):
        m.quad((s * .92, .98, s * .752), .54, .2, 'tech', 'tagRed', 'z' if s > 0 else '-z')


def straw(m, l):
    """米俵"""
    m.tube([(-.38, .26, 0), (-.34, .26, 0), (.34, .26, 0), (.38, .26, 0)], [.2, .26, .26, .2], 12, 'burlap')
    for x in (-.24, 0, .24):
        m.tube([(x - .02, .26, 0), (x + .02, .26, 0)], .275, 12, 'timber', caps=False, detail=True)


def coal_cart(m, l):
    """鉱石を積んだ台車"""
    w, h, d = 2.4, 1.3, 1.4
    m.box((0, .72, 0), (w, .8, d), 'rust', None, 0, .02, taper=(1.0, 1.0))
    for x in (-.8, 0, .8):
        for s in (-1, 1):
            m.box((x, .74, s * d / 2), (.08, .84, .05), 'rust', 'y', bevel=.01, detail=True)
    for s in (-1, 1):
        m.box((0, 1.13, s * (d / 2 - .01)), (w + .04, .07, .09), 'rust', 'x', bevel=.01)
        m.box((s * (w / 2 - .01), 1.13, 0), (.09, .07, d), 'rust', 'z', bevel=.01)
        for x in (-.7, .7):
            m.cyl((x, .2, s * .5 - .04), .2, .08, 12, 'rust', axis='z')
    m.box((0, .28, 0), (w - .3, .12, .8), 'rubber', bevel=0)
    r = random.Random(8)
    g = [[((c / 5 - .5) * (w - .14), 1.06 + .2 * math.sin(math.pi * c / 5) * math.sin(math.pi * q / 3) + (r.random() * .07 if 0 < c < 5 and 0 < q < 3 else 0), (q / 3 - .5) * (d - .14)) for c in range(6)] for q in range(4)]
    m.cloth(g, 'rock', double=False)


def all_cover():
    return [
        both('crateA', crate('wood', 'timber', True), (.14, .14, .14)), both('crateB', crate('woodDark', 'timber', False), (.14, .14, .14)), both('crateC', crate('plankPaint', 'wood', False), (.14, .14, .14)),
        both('carton', carton, (.1, .1, .1)), both('container', container, (1.9, .7, .95)), both('uld', uld, (.5, .3, .3)),
        both('jersey', jersey, (0, 0, .9)), both('hazardEnd', hazard_end), both('block', block, (.1, .1, .1)),
        both('stoneA', chunk(1, 'rock')), both('stoneB', chunk(2, 'rock')), both('stoneC', chunk(3, 'rock')), both('sandA', chunk(4, 'sandstone', .09)), both('sandB', chunk(5, 'sandstone', .09)),
        both('hesco', hesco), both('sandbag', sandbag), both('tarpA', tarp(1)), both('tarpB', tarp(2)), both('hvac', hvac, (.45, .3, .3)),
        both('planter', planter('concrete', False), (.16, .16, .16)), both('planterWood', planter('woodDark', True), (.16, .16, .16)), both('planterPaint', planter('plankPaint', True), (.16, .16, .16)),
        both('wallBrick', wall('brick', 'concrete'), (.1, .12, .1)), both('wallStone', wall('masonry', 'rock'), (.1, .12, .1)), both('wallSand', wall('sandstone', 'sandstone'), (.1, .12, .1)), both('wallConcrete', wall('concreteOld', 'concrete'), (.1, .12, .1)), both('wallPlaster', wall('plaster', 'timber'), (.1, .12, .1)),
        both('stallRed', stall('norenRed'), (.5, .9, .5)), both('stallBlue', stall('norenIndigo'), (.5, .9, .5)), both('stallYu', stall('norenBlue'), (.5, .9, .5)),
        both('shed', shed, (.9, .6, .6)), both('booth', booth, (.4, .6, .4)),
        both('pallet', pallet, (.2, .03, .1)), both('log', log), both('pipe', pipe), both('spool', spool), both('ibc', ibc, (.15, .2, .15)), both('tank', tank, (.9, .5, .4)), both('straw', straw), both('coalCart', coal_cart, (.4, .5, .3)),
    ]
