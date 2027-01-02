"""小物の形を作る部品。座標は three と同じ Y が上、単位は m。

1つの小物(Module)は LOD0 と LOD1 の三角形を持つ。頂点ごとに層、貼り方、塗り分け、発光を持つ。
貼り方 code: 0..8 は (u軸 + 3*v軸)。ゲーム側が大きさを変えた後の位置から uv を計算するので、
引き伸ばしても模様は伸びない。255 は uv をそのまま使う。
"""
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(__file__))
import layers as L  # noqa: E402

UNIQUE = 255
V = Vector


class Module:
    def __init__(self, name, slice_=None, leaf=False):
        self.name = name
        self.slice = slice_ or (0, 0, 0)
        self.lods = [[], []]
        self.leaves = [[], []]
        self.lod = 0

    # ── 三角形を積む ──
    def tri(self, pts, nrm, uvs, layer, code, tint, emis, leaf=False, wind=(0, 0, 0)):
        rows = [(tuple(pts[i]), tuple(nrm[i]), uvs[i], layer, code, tint, emis, wind[i]) for i in range(3)]
        (self.leaves if leaf else self.lods)[self.lod].append(rows)

    def add_bm(self, bm, layer, grain=None, tint=0, emis=0, smooth=50, uv=None, layer_of=None):
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.normal_update()
        li = L.INDEX[layer] if isinstance(layer, str) else layer
        cos = math.cos(math.radians(smooth))
        uvl = bm.loops.layers.uv.active
        for f in bm.faces:
            if f.calc_area() < 1e-7:
                continue
            ns = []
            for v in f.verts:
                n = V((0, 0, 0))
                for g in v.link_faces:
                    if g is f or g.normal.dot(f.normal) >= cos:
                        n += g.normal * g.calc_area()
                ns.append(n.normalized() if n.length > 1e-9 else f.normal.copy())
            lay, code, tn = li, UNIQUE, tint
            if layer_of:
                r = layer_of(f)
                if r is None:
                    continue
                lay, tn = L.INDEX[r[0]], r[1]
            if uv == 'loops':
                uvs = [tuple(l[uvl].uv) for l in f.loops]
            else:
                code = axis_code(f.normal, grain)
                uvs = [(0, 0)] * 3
            self.tri([v.co for v in f.verts], ns, uvs, lay, code, tn, emis)
        bm.free()

    # ── 基本の形 ──
    def box(self, c, s, layer, grain=None, tint=0, bevel=0.012, rot=None, emis=0, detail=False, taper=None, seg=1, back=None):
        """back は隠れて見えない側の向き。その面は作らず、薄い板は表の縁だけを落とす"""
        if detail and self.lod:
            return
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        if back:
            bm.normal_update()
            bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.dot(V(back)) > .9], context='FACES_ONLY')
        for v in bm.verts:
            v.co = V((v.co.x * s[0], v.co.y * s[1], v.co.z * s[2]))
            if taper and v.co.y > 0:
                v.co.x *= taper[0]
                v.co.z *= taper[1]
        if bevel and not self.lod:
            b = min(bevel, min(s) * .45)
            edges = bm.edges[:]
            if back:
                thin = sum(abs(a) * b for a, b in zip(back, s)) < .06
                bm.normal_update()
                edges = [e for e in edges if len(e.link_faces) == 2 and (not thin or any(f.normal.dot(V(back)) < -.9 for f in e.link_faces))]
            bmesh.ops.bevel(bm, geom=edges, offset=b, segments=seg, profile=.5, affect='EDGES', clamp_overlap=True)
        if rot and any(rot):
            m = Euler([math.radians(a) for a in rot], 'XYZ').to_matrix()
            # 傾けた板は、木目の向きを回す前に決める
            bm.normal_update()
            self._rotated(bm, m, V(c), layer, grain, tint, emis)
            return
        bmesh.ops.translate(bm, vec=V(c), verts=bm.verts)
        self.add_bm(bm, layer, grain, tint, emis)

    def _rotated(self, bm, m, c, layer, grain, tint, emis):
        bmesh.ops.triangulate(bm, faces=bm.faces)
        bm.normal_update()
        met = L.METRES[L.INDEX[layer]]
        off = (c.x * .37 + c.z * .61) % 1
        uvl = bm.loops.layers.uv.new('u')
        for f in bm.faces:
            code = axis_code(f.normal, grain)
            for l in f.loops:
                l[uvl].uv = (l.vert.co[code % 3] / met + off, l.vert.co[code // 3] / met + off)
        for v in bm.verts:
            v.co = m @ v.co + c
        self.add_bm(bm, layer, None, tint, emis, uv='loops')

    def tube(self, pts, radii, seg, layer, tint=0, caps=True, emis=0, detail=False, smooth=True, cap_layer=None, metres=None):
        """折れ線に沿った筒"""
        if detail and self.lod:
            return
        if self.lod:
            seg = max(3, seg // 2)
        pts = [V(p) for p in pts]
        if not isinstance(radii, (list, tuple)):
            radii = [radii] * len(pts)
        met = metres or L.METRES[L.INDEX[layer]]
        rings, run = [], 0.0
        up = V((0, 1, 0)) if abs((pts[1] - pts[0]).normalized().y) < .9 else V((1, 0, 0))
        for i, p in enumerate(pts):
            d = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
            a = d.cross(up).normalized()
            b = d.cross(a).normalized()
            if i:
                run += (p - pts[i - 1]).length
            rings.append([(p + (a * math.cos(t) + b * math.sin(t)) * radii[i], (a * math.cos(t) + b * math.sin(t)), run) for t in [2 * math.pi * k / seg for k in range(seg + 1)]])
        li = L.INDEX[layer]
        girth = max(1, round(2 * math.pi * max(radii) / met)) if 2 * math.pi * max(radii) > met * .6 else 2 * math.pi * max(radii) / met
        for i in range(len(rings) - 1):
            for k in range(seg):
                q = [rings[i][k], rings[i][k + 1], rings[i + 1][k + 1], rings[i + 1][k]]
                uv = [(q[0][2] / met, k / seg * girth), (q[1][2] / met, (k + 1) / seg * girth), (q[2][2] / met, (k + 1) / seg * girth), (q[3][2] / met, k / seg * girth)]
                fn = (q[1][0] - q[0][0]).cross(q[3][0] - q[0][0])
                if fn.length < 1e-10:
                    fn = (q[2][0] - q[1][0]).cross(q[3][0] - q[1][0])
                flip = fn.dot(q[0][1] + q[1][1]) < 0
                n = [x[1] for x in q] if smooth else [(-fn if flip else fn).normalized()] * 4
                for t in ((0, 1, 2), (0, 2, 3)):
                    t = t[::-1] if flip else t
                    if area(q[t[0]][0], q[t[1]][0], q[t[2]][0]) < 1e-9:
                        continue
                    self.tri([q[j][0] for j in t], [n[j] for j in t], [uv[j] for j in t], li, UNIQUE, tint, emis)
        if caps:
            for end, ring in ((-1, rings[0]), (1, rings[-1])):
                if (ring[0][0] - ring[seg // 2][0]).length < .004:
                    continue
                d = (pts[-1] - pts[-2]).normalized() if end > 0 else (pts[0] - pts[1]).normalized()
                self.fan([r[0] for r in ring[:-1]], d, cap_layer or layer, tint, emis)

    def fan(self, loop, n, layer, tint=0, emis=0):
        code = axis_code(n, None)
        for k in range(1, len(loop) - 1):
            t = [loop[0], loop[k], loop[k + 1]]
            if (t[1] - t[0]).cross(t[2] - t[0]).dot(n) < 0:
                t = [t[0], t[2], t[1]]
            self.tri(t, [n] * 3, [(0, 0)] * 3, L.INDEX[layer], code, tint, emis)

    def cyl(self, c, r, h, seg, layer, tint=0, r1=None, axis='y', caps=True, emis=0, detail=False, cap_layer=None):
        d = V({'x': (1, 0, 0), 'y': (0, 1, 0), 'z': (0, 0, 1)}[axis])
        c = V(c)
        self.tube([c, c + d * h], [r, r if r1 is None else r1], seg, layer, tint, caps, emis, detail, cap_layer=cap_layer)

    def lathe(self, prof, seg, layer, tint=0, c=(0, 0, 0), emis=0, detail=False):
        """(半径, 高さ) を縦の軸で回す"""
        if detail and self.lod:
            return
        if self.lod:
            seg = max(5, seg // 2)
        bm = bmesh.new()
        rings = []
        for r, y in prof:
            rings.append([bm.verts.new((c[0] + r * math.cos(2 * math.pi * k / seg), c[1] + y, c[2] + r * math.sin(2 * math.pi * k / seg))) for k in range(seg)] if r > 1e-4 else [bm.verts.new((c[0], c[1] + y, c[2]))])
        met = L.METRES[L.INDEX[layer]]
        uvl = bm.loops.layers.uv.new('u')
        run = 0
        rmax = max(r for r, _ in prof)
        girth = max(1, round(2 * math.pi * rmax / met)) if 2 * math.pi * rmax > met * .6 else 2 * math.pi * rmax / met
        for i in range(len(rings) - 1):
            step = math.hypot(prof[i + 1][0] - prof[i][0], prof[i + 1][1] - prof[i][1])
            a, b = rings[i], rings[i + 1]
            for k in range(seg):
                k1 = (k + 1) % seg
                vs = [a[k % len(a)], b[k % len(b)], b[k1 % len(b)], a[k1 % len(a)]]
                us = [(k / seg * girth, run / met), (k / seg * girth, (run + step) / met), ((k + 1) / seg * girth, (run + step) / met), ((k + 1) / seg * girth, run / met)]
                seen, vv, uu = set(), [], []
                for v, u in zip(vs, us):
                    if v not in seen:
                        seen.add(v)
                        vv.append(v)
                        uu.append(u)
                if len(vv) < 3:
                    continue
                f = bm.faces.new(vv)
                for l, u in zip(f.loops, uu):
                    l[uvl].uv = u
            run += step
        self.add_bm(bm, layer, None, tint, emis, 50, uv='loops')

    def quad(self, c, w, h, layer, rect=None, face='z', emis=0, tint=0, detail=False, rot=0, flip=False, bend=0):
        """絵の一部を貼る板。face は向き(+x,-x,z,-z,y)。両面ではない"""
        if detail and self.lod:
            return
        u0, v0, u1, v1 = L.rect_uv(layer, rect) if rect else (0, 0, 1, 1)
        if flip:
            u0, u1 = u1, u0
        R, U, N = {'z': ((1, 0, 0), (0, 1, 0), (0, 0, 1)), '-z': ((-1, 0, 0), (0, 1, 0), (0, 0, -1)), 'x': ((0, 0, -1), (0, 1, 0), (1, 0, 0)), '-x': ((0, 0, 1), (0, 1, 0), (-1, 0, 0)), 'y': ((1, 0, 0), (0, 0, -1), (0, 1, 0))}[face]
        R, U, N, c = V(R), V(U), V(N), V(c)
        if rot:
            a = math.radians(rot)
            R, U = R * math.cos(a) + U * math.sin(a), U * math.cos(a) - R * math.sin(a)
        p = [c - R * w / 2 - U * h / 2, c + R * w / 2 - U * h / 2, c + R * w / 2 + U * h / 2, c - R * w / 2 + U * h / 2]
        uv = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        for t in ((0, 1, 2), (0, 2, 3)):
            self.tri([p[i] for i in t], [N] * 3, [uv[i] for i in t], L.INDEX[layer], UNIQUE, tint, emis)

    def cloth(self, grid, layer, rect=None, tint=0, emis=0, double=True, metres=None):
        """点の格子を布にする。grid[行][列]"""
        rows, cols = len(grid), len(grid[0])
        if self.lod:
            ri = sorted({0, rows // 2, rows - 1}) if rows > 2 else list(range(rows))
            ci = sorted({0, cols // 2, cols - 1}) if cols > 2 else list(range(cols))
            grid = [[grid[r][c] for c in ci] for r in ri]
            fr = [[(c / (cols - 1), r / (rows - 1)) for c in ci] for r in ri]
            rows, cols = len(grid), len(grid[0])
        else:
            fr = [[(c / (cols - 1), r / (rows - 1)) for c in range(cols)] for r in range(rows)]
        bm = bmesh.new()
        uvl = bm.loops.layers.uv.new('u')
        vs = [[bm.verts.new(V(p)) for p in row] for row in grid]
        if rect:
            u0, v0, u1, v1 = L.rect_uv(layer, rect)
        else:
            met = metres or L.METRES[L.INDEX[layer]]
            w = sum((V(grid[0][c + 1]) - V(grid[0][c])).length for c in range(cols - 1)) / met
            h = sum((V(grid[r + 1][0]) - V(grid[r][0])).length for r in range(rows - 1)) / met
            u0, v0, u1, v1 = 0, -h, w, 0
        for r in range(rows - 1):
            for c in range(cols - 1):
                ids = [(r, c), (r + 1, c), (r + 1, c + 1), (r, c + 1)]
                try:
                    f = bm.faces.new([vs[a][b] for a, b in ids])
                except ValueError:
                    continue
                for l, (a, b) in zip(f.loops, ids):
                    fu, fv = fr[a][b]
                    l[uvl].uv = (u0 + (u1 - u0) * fu, v1 + (v0 - v1) * fv)
        back = bm.copy() if double else None
        self.add_bm(bm, layer, None, tint, emis, 70, uv='loops')
        if back:
            bmesh.ops.reverse_faces(back, faces=back.faces)
            self.add_bm(back, layer, None, tint, emis, 70, uv='loops')

    def loft(self, stations, pick, smooth=35):
        """車体。stations は [(x, [(z, y)...])]。片側の断面を左右に映す。pick(区間, 帯) が (層, 塗り) か None"""
        bm = bmesh.new()
        tag = bm.faces.layers.int.new('t')
        rows = []
        for x, sec in stations:
            half = [bm.verts.new((x, y, z)) for z, y in sec]
            other = [bm.verts.new((x, y, -z)) if z > 1e-5 else half[i] for i, (z, y) in enumerate(sec)]
            rows.append((half, other))
        for i in range(len(rows) - 1):
            for side in range(2):
                a, b = rows[i][side], rows[i + 1][side]
                for k in range(len(a) - 1):
                    q = [a[k], a[k + 1], b[k + 1], b[k]]
                    q = list(dict.fromkeys(q))
                    if len(q) < 3:
                        continue
                    if side:
                        q = q[::-1]
                    try:
                        f = bm.faces.new(q)
                    except ValueError:
                        continue
                    f[tag] = i * 100 + k
        for e, rev in ((0, False), (-1, True)):
            loop = rows[e][0] + [v for v in rows[e][1][::-1] if v not in rows[e][0]]
            f = bm.faces.new(loop[::-1] if rev else loop)
            f[tag] = -1
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self.add_bm(bm, 'paint', None, 1, 0, smooth, layer_of=lambda f: pick(f[tag] // 100, f[tag] % 100) if f[tag] >= 0 else pick(-1, 0))

    def mesh(self, verts, faces, layer, tint=0, smooth=40, grain=None):
        bm = bmesh.new()
        vs = [bm.verts.new(v) for v in verts]
        for f in faces:
            bm.faces.new([vs[i] for i in f])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self.add_bm(bm, layer, grain, tint, 0, smooth)


def area(a, b, c):
    return (b - a).cross(c - a).length / 2


def axis_code(n, grain):
    a = max(range(3), key=lambda i: abs(n[i]))
    if grain is not None:
        g = 'xyz'.index(grain)
        if g != a:
            return g + 3 * (3 - g - a)
    return {0: 2 + 3 * 1, 1: 0 + 3 * 2, 2: 0 + 3 * 1}[a]


# ── Poly Haven のモデル ──
def import_model(src, model, want=None, skip=None):
    """glTF を読み、1つの bmesh にまとめて Y が上の座標で返す"""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=f'{src}/m/{model}/{model}.gltf')
    bm = bmesh.new()
    turn = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0))).to_4x4()
    objs = [o for o in bpy.data.objects if o.type == 'MESH']
    objs.sort(key=lambda o: o.name)
    for o in objs:
        if want and not want(o):
            continue
        if skip and skip(o):
            continue
        me = o.data.copy()
        me.transform(turn @ o.matrix_world)
        bm.from_mesh(me)
    return bm


def bounds(bm):
    lo = V([min(v.co[i] for v in bm.verts) for i in range(3)])
    hi = V([max(v.co[i] for v in bm.verts) for i in range(3)])
    return lo, hi


def reduce_to(bm, tris, symmetric=False):
    me = bpy.data.meshes.new('t')
    b2 = bm.copy()
    bmesh.ops.triangulate(b2, faces=b2.faces)
    n = len(b2.faces)
    b2.to_mesh(me)
    b2.free()
    if n <= tris:
        out = bmesh.new()
        out.from_mesh(me)
        return out
    o = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(o)
    md = o.modifiers.new('d', 'DECIMATE')
    md.ratio = tris / n
    md.use_collapse_triangulate = True
    dg = bpy.context.evaluated_depsgraph_get()
    out = bmesh.new()
    out.from_mesh(o.evaluated_get(dg).to_mesh())
    bpy.data.objects.remove(o)
    # 部品がばらばらの形は、辺をつぶすだけでは減りきらない。近い頂点どうしを寄せて目標まで減らす
    lo, hi = bounds(out)
    near = max(hi - lo) * .03
    while tris <= 200 and len(out.faces) > tris * 1.3 and near < max(hi - lo) * .4:
        bmesh.ops.remove_doubles(out, verts=out.verts, dist=near)
        near *= 1.25
    bmesh.ops.triangulate(out, faces=out.faces)
    return out


def place_model(m, bm, layer, tris, size=None, center=(0, 0), yaw=0, quad=None, tint=0, y=0, emis=0, boxify=0, code=None, smooth=45, fit=None, grain=None):
    """減らして、底を y に、中心を center に置く。size は (幅, 高さ, 奥行き) で None は縦横比のまま"""
    b = reduce_to(bm, tris)
    if yaw:
        bmesh.ops.rotate(b, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(yaw), 3, 'Y'), verts=b.verts)
    lo, hi = bounds(b)
    d = hi - lo
    sc = V((1, 1, 1))
    if size:
        k = [size[i] / d[i] if size[i] else None for i in range(3)]
        base = [q for q in k if q][0]
        sc = V([q if q else base for q in k])
    mid = (lo + hi) / 2
    for v in b.verts:
        p = V(((v.co.x - mid.x) * sc.x, (v.co.y - lo.y) * sc.y, (v.co.z - mid.z) * sc.z))
        if boxify:
            hw, hh, hd = d.x * sc.x / 2, d.y * sc.y / 2, d.z * sc.z / 2
            q = V((p.x / hw, (p.y - hh) / hh, p.z / hd))
            inf, two = max(abs(a) for a in q), q.length
            if inf > 1e-4:
                f = 1 + boxify * (two / inf - 1) * inf
                q *= f
                q = V([max(-1, min(1, a)) for a in q])
            p = V((q.x * hw, q.y * hh + hh, q.z * hd))
        v.co = p + V((center[0], y, center[1]))
    if code == 'tile':
        m.add_bm(b, layer, grain, tint, emis, smooth)
        return
    uvl = b.loops.layers.uv.active
    if quad:
        lay, u0, v0, s = L.quad_slot(quad)
        layer = lay
        for f in b.faces:
            for l in f.loops:
                u = l[uvl].uv
                l[uvl].uv = (u0 + (u.x % 1.0001) * s, v0 + (u.y % 1.0001) * s)
    m.add_bm(b, layer, None, tint, emis, smooth, uv='loops')


# ── 接触の陰 ──
def bake_ao(m, rays=28, reach=.9, ground=True):
    """頂点ごとに、まわりの形と地面がどれだけ空を隠すかを数える"""
    rnd = random.Random(5)
    dirs = []
    for _ in range(rays):
        z = rnd.random()
        a = rnd.random() * 2 * math.pi
        r = math.sqrt(1 - z * z)
        dirs.append((r * math.cos(a), r * math.sin(a), z))
    for li, tris in enumerate(m.lods):
        if not tris:
            continue
        pts, faces = [], []
        for t in m.lods[0]:
            k = len(pts)
            pts += [V(r[0]) for r in t]
            faces.append((k, k + 1, k + 2))
        tree = BVHTree.FromPolygons(pts, faces)
        lo = min(p.y for p in pts)
        cache = {}

        def sky(p, n):
            """p から n の側の空が見える割合"""
            a = n.cross(V((0, 1, 0)) if abs(n.y) < .9 else V((1, 0, 0))).normalized()
            b = n.cross(a)
            p = p + n * .012
            hit = 0.0
            for d in dirs:
                w = a * d[0] + b * d[1] + n * d[2]
                loc, _n, _i, dist = tree.ray_cast(p, w, reach)
                if loc is not None:
                    hit += 1 - dist / reach * .7
                elif ground and w.y < -1e-3 and (p.y - lo) / -w.y < reach:
                    # 地面の照り返しは光の式の側にあるので、ここでは半分だけ隠す
                    hit += .4 * (1 - (p.y - lo) / -w.y / reach)
            return 1 - hit / rays * 1.05

        for t in tris:
            q = [V(r[0]) for r in t]
            mid = (q[0] + q[1] + q[2]) / 3
            big = (q[1] - q[0]).cross(q[2] - q[0]).length / 2 > .03
            # 大きな面の角は隣の部材にめり込むことが多く、角だけで測ると面全体が黒くなる。面の中ほどの明るさを下限にする
            inner = 0.0
            if big:
                n = (V(t[0][1]) + V(t[1][1]) + V(t[2][1])).normalized()
                inner = max(sky(mid * .6 + c * .4, n) for c in q) * .84
            for i, r in enumerate(t):
                key = (tuple(round(x, 3) for x in r[0]), tuple(round(x, 1) for x in r[1]))
                ao = cache.get(key)
                if ao is None:
                    step = mid - q[i]
                    ao = cache[key] = max(.18, sky(q[i] + step * min(.25, .05 / max(.05, step.length)), V(r[1]).normalized()))
                t[i] = r + (max(ao, inner),)


def pack_module(m):
    """頂点をまとめて配列にする"""
    out = []
    for group in (m.lods, m.leaves):
        for tris in group:
            index, rows, idx = {}, [], []
            for t in tris:
                for r in t:
                    p, n, uv, lay, code, tint, emis, wind = r[:8]
                    ao = r[8] if len(r) > 8 else 1.0
                    key = (round(p[0], 4), round(p[1], 4), round(p[2], 4), round(n[0], 2), round(n[1], 2), round(n[2], 2), round(uv[0], 4), round(uv[1], 4), lay, code, tint, emis, round(ao, 2), round(wind, 2))
                    k = index.get(key)
                    if k is None:
                        k = index[key] = len(rows)
                        rows.append((p, n, uv, lay, code, tint, emis, ao, wind))
                    idx.append(k)
            out.append((rows, idx))
    return out
