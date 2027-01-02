"""一人称の銃の部品。座標はゲームの銃と同じ(+X=右、+Y=上、-Z=銃口、m)で、Blender の軸へは直さない。"""

from __future__ import annotations

import math
import os
import time
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Callable, Iterable, Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

TAU = math.tau
P2 = tuple[float, float]

# 種類の番号。画面側(src/render/fx/gun-baked.ts)と同じ並び
METAL, POLY, WOOD, BARE, FLAT, GLOW = range(6)

# 名前: (sRGB, 粗さ, 金属, 種類)。BARE は迷彩を塗らない金属、FLAT は穴や刻印、GLOW は少し光る目印
MATS: dict[str, tuple[int, float, float, int]] = {
    "alu": (0x565450, 0.50, 0.62, METAL),
    "alu2": (0x4B4946, 0.46, 0.66, METAL),
    "steel": (0x67645F, 0.34, 0.84, METAL),
    "blued": (0x55524E, 0.31, 0.80, METAL),
    "park": (0x5F5D55, 0.58, 0.60, METAL),
    "grey": (0x85827C, 0.44, 0.66, METAL),
    "silver": (0xB6B3AD, 0.28, 0.94, METAL),
    "tan": (0xA58C68, 0.56, 0.34, METAL),
    "tan2": (0x8C7859, 0.58, 0.30, METAL),
    "od": (0x5F6748, 0.60, 0.14, METAL),
    "barrel": (0x56534E, 0.31, 0.86, METAL),
    "poly": (0x3A3835, 0.80, 0.00, POLY),
    "poly2": (0x454340, 0.75, 0.00, POLY),
    "polytan": (0x9C8766, 0.76, 0.00, POLY),
    "polyod": (0x565F42, 0.76, 0.00, POLY),
    "polygrey": (0x676560, 0.72, 0.00, POLY),
    "rubber": (0x292826, 0.93, 0.00, POLY),
    "wood": (0x6E4526, 0.44, 0.00, WOOD),
    "wood2": (0x50301B, 0.40, 0.00, WOOD),
    "woodred": (0x763A1D, 0.34, 0.00, WOOD),
    "bright": (0x94918B, 0.24, 0.95, BARE),
    "worn": (0x625F5A, 0.30, 0.90, BARE),
    "dark": (0x1E1D1B, 0.45, 0.60, BARE),
    "brass": (0xA8823A, 0.30, 0.90, BARE),
    "copper": (0x8A4F32, 0.34, 0.85, BARE),
    "hole": (0x070606, 0.95, 0.00, FLAT),
    "ink": (0xA09E98, 0.70, 0.00, FLAT),
    "inkdim": (0x5C5A55, 0.70, 0.00, FLAT),
    "red": (0xA5281E, 0.55, 0.0, FLAT),
    "lens": (0x141A33, 0.06, 0.0, BARE),
    "amber": (0xFFAB1E, 0.5, 0.0, GLOW),
    "glow": (0xFFFFFF, 0.5, 0.0, GLOW),
}


@dataclass
class Solid:
    v: np.ndarray
    f: list[tuple[int, ...]]

    def move(self, x: float = 0.0, y: float = 0.0, z: float = 0.0) -> "Solid":
        return Solid(self.v + np.array((x, y, z)), self.f)

    def turn(self, rx: float = 0.0, ry: float = 0.0, rz: float = 0.0, at: Sequence[float] = (0, 0, 0)) -> "Solid":
        """度。X、Y、Z の順に掛ける"""
        m = np.array((Matrix.Rotation(math.radians(rz), 3, "Z") @ Matrix.Rotation(math.radians(ry), 3, "Y") @ Matrix.Rotation(math.radians(rx), 3, "X")))
        a = np.array(at, dtype=float)
        return Solid((self.v - a) @ m.T + a, self.f)

    def flip(self) -> "Solid":
        """左右の鏡像"""
        return Solid(self.v * np.array((-1.0, 1.0, 1.0)), [tuple(reversed(f)) for f in self.f])

    def warp(self, fn: Callable[[float, float, float], Sequence[float]]) -> "Solid":
        return Solid(np.array([fn(*p) for p in self.v], dtype=float), self.f)


def _ccw(p: Sequence[P2]) -> list[P2]:
    a = sum(p[i][0] * p[(i + 1) % len(p)][1] - p[(i + 1) % len(p)][0] * p[i][1] for i in range(len(p)))
    return list(p) if a > 0 else list(reversed(p))


def _extrude(loop_a: np.ndarray, loop_b: np.ndarray) -> Solid:
    """loop_a から見て loop_b の側へ伸ばす。loop_a は、伸びる向きの後ろから見て時計回り"""
    n = len(loop_a)
    f: list[tuple[int, ...]] = [tuple(reversed(range(n))), tuple(range(n, 2 * n))]
    f += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return Solid(np.concatenate((loop_a, loop_b)), f)


def sect(pts: Sequence[P2], z0: float, z1: float, pts2: Sequence[P2] | None = None) -> Solid:
    """断面 (x, y) を Z に伸ばす。pts2 を渡すと z1 側がその断面になる"""
    lo, hi = min(z0, z1), max(z0, z1)
    a, b = (pts, pts2 or pts) if z0 <= z1 else (pts2 or pts, pts)
    if _ccw(a) != list(a):
        a = list(reversed(a))
        b = list(reversed(b))
    return _extrude(np.array([(x, y, lo) for x, y in a]), np.array([(x, y, hi) for x, y in b]))


def plate(pts: Sequence[P2], w: float, x: float = 0.0) -> Solid:
    """横から見た輪郭 (z, y) を X に伸ばす"""
    p = _ccw(pts)
    # (z, y) が反時計回りの時、+X から見ると時計回りになる
    p = list(reversed(p))
    return _extrude(np.array([(x - w / 2, y, z) for z, y in p]), np.array([(x + w / 2, y, z) for z, y in p]))


def box(w: float, h: float, d: float, x: float = 0.0, y: float = 0.0, z: float = 0.0) -> Solid:
    return sect([(x - w / 2, y - h / 2), (x + w / 2, y - h / 2), (x + w / 2, y + h / 2), (x - w / 2, y + h / 2)], z - d / 2, z + d / 2)


def span(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> Solid:
    return box(abs(x1 - x0), abs(y1 - y0), abs(z1 - z0), (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)


def lathe(prof: Sequence[P2], x: float = 0.0, y: float = 0.0, seg: int = 20, turn: float = 0.0) -> Solid:
    """(半径, z) の並びを Z 軸まわりに回す。半径0の点は軸の上に1点だけ置く。後ろ(+z)から前(-z)でも逆でもよい"""
    v: list[tuple[float, float, float]] = []
    rows: list[list[int]] = []
    for r, z in prof:
        if r < 1e-6:
            rows.append([len(v)])
            v.append((x, y, z))
            continue
        rows.append(list(range(len(v), len(v) + seg)))
        v += [(x + r * math.cos(turn + TAU * i / seg), y + r * math.sin(turn + TAU * i / seg), z) for i in range(seg)]
    f: list[tuple[int, ...]] = []
    for a, b in zip(rows, rows[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            if len(a) == 1 and len(b) == 1:
                break
            if len(a) == 1:
                f.append((a[0], b[i], b[j]))
            elif len(b) == 1:
                f.append((a[j], a[i], b[0]))
            else:
                f.append((a[j], a[i], b[i], b[j]))
    if len(rows[0]) > 1:
        f.append(tuple(rows[0]))
    if len(rows[-1]) > 1:
        f.append(tuple(reversed(rows[-1])))
    s = Solid(np.array(v, dtype=float), f)
    return s if volume(s) > 0 else Solid(s.v, [tuple(reversed(t)) for t in f])


def volume(s: Solid) -> float:
    t = 0.0
    for f in s.f:
        for i in range(1, len(f) - 1):
            t += float(np.dot(s.v[f[0]], np.cross(s.v[f[i]], s.v[f[i + 1]])))
    return t / 6


def ring(r0: float, r1: float, z0: float, z1: float, x: float = 0.0, y: float = 0.0, seg: int = 24) -> Solid:
    """中の抜けた輪"""
    prof = [(r0, z0), (r1, z0), (r1, z1), (r0, z1)]
    v = [(x + r * math.cos(TAU * i / seg), y + r * math.sin(TAU * i / seg), z) for r, z in prof for i in range(seg)]
    f = [(k * seg + (i + 1) % seg, k * seg + i, ((k + 1) % 4) * seg + i, ((k + 1) % 4) * seg + (i + 1) % seg) for k in range(4) for i in range(seg)]
    s = Solid(np.array(v), f)
    return s if volume(s) > 0 else Solid(s.v, [tuple(reversed(q)) for q in f])


def rod(r: float, z0: float, z1: float, x: float = 0.0, y: float = 0.0, seg: int = 16, r2: float | None = None) -> Solid:
    return lathe([(r, z0), (r if r2 is None else r2, z1)], x, y, seg)


def pin(r: float, x0: float, x1: float, y: float, z: float, seg: int = 12) -> Solid:
    """X 向きの丸棒"""
    return rod(r, x0, x1, 0, 0, seg).turn(ry=90).move(0, y, z)


def post(r: float, y0: float, y1: float, x: float, z: float, seg: int = 12, r2: float | None = None) -> Solid:
    """Y 向きの丸棒"""
    return rod(r, -y1, -y0, 0, 0, seg, r2=r2).turn(rx=90).move(x, 0, z) if r2 is None else lathe([(r, -y0), (r2, -y1)], 0, 0, seg).turn(rx=90).move(x, 0, z)


def rrect(w: float, h: float, r: float, n: int = 3, cx: float = 0.0, cy: float = 0.0) -> list[P2]:
    """角の丸い四角"""
    r = min(r, w / 2 - 1e-5, h / 2 - 1e-5)
    out: list[P2] = []
    for sx, sy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n)
            out.append((cx + sx * (w / 2 - r) + r * math.cos(a), cy + sy * (h / 2 - r) + r * math.sin(a)))
    return out


def chamf(w: float, h: float, c: float, cx: float = 0.0, cy: float = 0.0, c2: float | None = None) -> list[P2]:
    """上の角を c、下の角を c2 だけ斜めに落とした四角"""
    d = c if c2 is None else c2
    x, y = w / 2, h / 2
    return [(cx + a, cy + b) for a, b in ((-x + d, -y), (x - d, -y), (x, -y + d), (x, y - c), (x - c, y), (-x + c, y), (-x, y - c), (-x, -y + d))]


def circle(r: float, seg: int = 20, cx: float = 0.0, cy: float = 0.0, a0: float = 0.0, a1: float = 360.0) -> list[P2]:
    full = abs(a1 - a0 - 360) < 1e-6
    n = seg if full else seg + 1
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / seg)), cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / seg))) for i in range(n)]


def obround(length: float, h: float, n: int = 4) -> list[P2]:
    """横に長い小判形"""
    r = h / 2
    k = max(0.0, length / 2 - r)
    return [(k + r * math.cos(a), r * math.sin(a)) for a in np.linspace(-math.pi / 2, math.pi / 2, n + 1)] + [
        (-k + r * math.cos(a), r * math.sin(a)) for a in np.linspace(math.pi / 2, math.pi * 1.5, n + 1)
    ]


def slotx(length: float, h: float, z: float, y: float, x0: float = -0.1, x1: float = 0.1, turn: float = 0.0, n: int = 4) -> Solid:
    """左右に抜ける小判形の穴(くり抜き用)。縦長にもできる"""
    if h > length:
        length, h, turn = h, length, turn + 90
    return plate(obround(length, h, n), x1 - x0, 0).turn(rx=-turn).move((x0 + x1) / 2, y, z)


def sloty(length: float, w: float, z: float, x: float, y0: float, y1: float, n: int = 4) -> Solid:
    """上下に抜ける小判形の穴(くり抜き用)。横長にもできる"""
    if w > length:
        return plate(obround(w, length, n), y1 - y0, 0).turn(rz=90).turn(ry=90).move(x, (y0 + y1) / 2, z)
    return plate(obround(length, w, n), y1 - y0, 0).turn(rz=90).move(x, (y0 + y1) / 2, z)


def loft(loops: Sequence[Sequence[Sequence[float]]]) -> Solid:
    """同じ点数の輪をつなぐ"""
    v = np.array([p for loop in loops for p in loop], dtype=float)
    n = len(loops[0])
    f: list[tuple[int, ...]] = [tuple(reversed(range(n)))]
    for k in range(len(loops) - 1):
        f += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]
    f.append(tuple(range((len(loops) - 1) * n, len(loops) * n)))
    s = Solid(v, f)
    return s if volume(s) > 0 else Solid(v, [tuple(reversed(t)) for t in f])


def super_loop(hw: float, hd: float, n: float, seg: int) -> list[P2]:
    out = []
    for i in range(seg):
        a = TAU * (i + 0.5) / seg
        c, s = math.cos(a), math.sin(a)
        out.append((math.copysign(abs(c) ** (2 / n), c) * hw, math.copysign(abs(s) ** (2 / n), s) * hd))
    return out


def limb(rows: Sequence[Sequence[float]], seg: int = 16, n: float = 3.0) -> Solid:
    """上から下への握り。rows = (y, zの前, zの後, 幅[, 角の鋭さ])"""
    loops = []
    for row in rows:
        y, zf, zb, w = row[:4]
        e = row[4] if len(row) > 4 else n
        loops.append([(px, y, (zf + zb) / 2 + pz) for px, pz in super_loop(w / 2, abs(zb - zf) / 2, e, seg)])
    return loft(loops)


def beam(rows: Sequence[Sequence[float]], seg: int = 16, n: float = 3.0) -> Solid:
    """前から後ろへの棒。rows = (z, yの下, yの上, 幅[, 角の鋭さ])"""
    loops = []
    for row in rows:
        z, lo, hi, w = row[:4]
        e = row[4] if len(row) > 4 else n
        loops.append([(px, (lo + hi) / 2 + py, z) for px, py in super_loop(w / 2, abs(hi - lo) / 2, e, seg)])
    return loft(loops)


def tube_path(pts: Sequence[Sequence[float]], r: float, seg: int = 10) -> Solid:
    """折れ線に沿う丸棒(針金の床尾、負い紐の環など)"""
    p = [Vector(q) for q in pts]
    loops = []
    up = Vector((0.0, 0.0, 1.0))
    for i, c in enumerate(p):
        d = ((p[min(i + 1, len(p) - 1)] - c).normalized() + (c - p[max(i - 1, 0)]).normalized()).normalized()
        if abs(d.dot(up)) > 0.95:
            up = Vector((1.0, 0.0, 0.0))
        ex = d.cross(up).normalized()
        ey = ex.cross(d).normalized()
        up = ey
        # 曲がり角では、太さが変わらないように広げる
        a = (p[min(i + 1, len(p) - 1)] - c).normalized() if i < len(p) - 1 else d
        k = 1 / max(0.5, abs(a.dot(d)))
        loops.append([tuple(c + (ex * math.cos(TAU * j / seg) + ey * math.sin(TAU * j / seg)) * r * (k if 0 < i < len(p) - 1 else 1)) for j in range(seg)])
    return loft(loops)


@dataclass
class Part:
    solid: Solid | None
    obj: bpy.types.Object
    mat: str
    node: str
    reach: float
    color: int | None
    shade: float
    limit: float


class Gun:
    def __init__(self, key: str, tracer: int = 0xFFFFFF) -> None:
        self.key = key
        self.tracer = tracer
        self.parts: list[Part] = []
        self.node = "body"
        self.pivots: dict[str, tuple[float, float, float]] = {}
        self.meta: dict = {}
        # 焼き上がった色を、部品ごとの式で塗り直す
        self.paint: Callable[[dict], None] | None = None

    @contextmanager
    def on(self, node: str, pivot: tuple[float, float, float] = (0, 0, 0)):
        old, self.node = self.node, node
        self.pivots[node] = pivot
        yield
        self.node = old

    def add(
        self, solid: Solid | Iterable[Solid], mat: str, bevel: float = 0.0011, seg: int = 1, cut: Iterable[Solid] = (),
        mirror: bool = False, reach: float = 0.014, color: int | None = None, shade: float = 1.0, angle: float = 32.0,
    ) -> None:
        """mirror は左右に1つずつ。cut はくり抜き。bevel=0 なら面取りせず、角だけ立てる"""
        solids = [solid] if isinstance(solid, Solid) else list(solid)
        cuts = list(cut)
        if mirror:
            for s in list(solids):
                self._emit(s.flip(), mat, bevel, seg, [c.flip() for c in cuts], reach, color, shade, angle)
        for s in solids:
            self._emit(s, mat, bevel, seg, cuts, reach, color, shade, angle)

    def _emit(self, s: Solid, mat: str, bevel: float, seg: int, cuts: list[Solid], reach: float, color: int | None, shade: float, angle: float) -> None:
        obj = _object(s)
        for c in cuts:
            tool = _object(c, hidden=True)
            m = obj.modifiers.new("cut", "BOOLEAN")
            m.operation, m.object, m.solver = "DIFFERENCE", tool, "MANIFOLD"
        if bevel > 0:
            b = obj.modifiers.new("bevel", "BEVEL")
            b.width, b.segments, b.limit_method, b.angle_limit = bevel * 1.35, seg, "ANGLE", math.radians(angle)
            b.use_clamp_overlap = True
            b.miter_outer = "MITER_SHARP"
            b.material = 1
        self.parts.append(Part(s, obj, mat, self.node, reach, color, shade, 180.0 if bevel > 0 else max(38.0, angle)))

    def text(self, body: str, size: float, side: int, x: float, y: float, z: float, mat: str = "ink", turn: float = 0.0) -> None:
        """側面の刻印。side は -1=左、1=右。(y, z) は文字の中心"""
        cu = bpy.data.curves.new("t", "FONT")
        cu.body, cu.size, cu.align_x, cu.align_y, cu.resolution_u = body, size, "CENTER", "CENTER", 1
        # 細い字は動くとちらつくので太らせる
        cu.size, cu.offset = size * 1.45, size * 0.045
        o = bpy.data.objects.new("t", cu)
        bpy.context.scene.collection.objects.link(o)
        mesh = bpy.data.meshes.new_from_object(o)
        bpy.data.objects.remove(o)
        m = Matrix.Translation((x + side * 0.00025, y, z)) @ Matrix.Rotation(math.radians(90 * side), 4, "Y") @ Matrix.Rotation(math.radians(turn), 4, "Z")
        mesh.transform(m)
        obj = bpy.data.objects.new("t", mesh)
        bpy.context.scene.collection.objects.link(obj)
        self.parts.append(Part(None, obj, mat, self.node, 1.0, None, 1.0, 1.0))


def _object(s: Solid, hidden: bool = False) -> bpy.types.Object:
    me = bpy.data.meshes.new("p")
    me.from_pydata([tuple(p) for p in s.v], [], [tuple(int(i) for i in f) for f in s.f])
    me.validate()
    for name in ("face", "edge"):
        me.materials.append(bpy.data.materials.get(name) or bpy.data.materials.new(name))
    for p in me.polygons:
        p.use_smooth = True
    o = bpy.data.objects.new("p", me)
    bpy.context.scene.collection.objects.link(o)
    o.hide_render = hidden
    return o


# ── 仕上げ: 面を取り出し、細かく割り、見えない面を捨て、陰を焼く ──

GRID = 0.021


def _soup(part: Part, graph) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """三角形、角ごとの法線、面取りの面かどうか。広い面は格子で切って、陰が点に乗るようにする"""
    ev = part.obj.evaluated_get(graph)
    me = ev.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(me)
    ev.to_mesh_clear()
    if not bm.faces:
        bm.free()
        return np.zeros((0, 3, 3)), np.zeros((0, 3, 3)), np.zeros(0)
    pitch = GRID * part.reach / 0.014
    if part.solid is not None and pitch < 0.5:
        co = np.array([v.co[:] for v in bm.verts])
        lo, hi = co.min(0), co.max(0)
        for axis in range(3):
            n = math.ceil((hi[axis] - lo[axis]) / pitch)
            for i in range(1, n):
                at, no = [0.0, 0.0, 0.0], [0.0, 0.0, 0.0]
                # 面取りの帯を細かく割らないよう、きりの良い所を少し外す
                at[axis], no[axis] = lo[axis] + (hi[axis] - lo[axis]) * i / n + 0.000137, 1.0
                bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], dist=0.0004, plane_co=at, plane_no=no)
    bmesh.ops.triangulate(bm, faces=bm.faces[:], quad_method="BEAUTY", ngon_method="BEAUTY")
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    co = np.array([v.co[:] for v in bm.verts])
    tri = np.array([[v.index for v in f.verts] for f in bm.faces], dtype=np.int64)
    edge = np.array([float(f.material_index == 1) for f in bm.faces])
    bm.free()
    pos = co[tri]
    face = np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0])
    area = np.linalg.norm(face, axis=1)
    keep = area > 2e-10
    tri, pos, face, area, edge = tri[keep], pos[keep], face[keep], area[keep], edge[keep]
    face = face / area[:, None]
    if part.solid is None:
        return pos, np.repeat(face[:, None, :], 3, axis=1), edge * 0
    # 同じ平面の面積をまとめて重みにする。広い面の法線が、縁まで真っすぐ保たれる
    plane = np.round(np.concatenate((face * 60, (pos[:, 0] * face).sum(1)[:, None] * 4000), 1)).astype(np.int64)
    _, group = np.unique(plane, axis=0, return_inverse=True)
    weight = np.bincount(group.reshape(-1), weights=area)[group.reshape(-1)]
    flat = tri.reshape(-1)
    owner = np.repeat(np.arange(len(tri)), 3)
    if part.limit >= 180:
        acc = np.zeros((len(co), 3))
        np.add.at(acc, flat, (face * weight[:, None])[owner])
        nrm = acc[flat]
    else:
        # 角の立った所は混ぜない
        limit = math.cos(math.radians(part.limit))
        order = np.argsort(flat, kind="stable")
        starts = np.flatnonzero(np.r_[True, np.diff(flat[order]) > 0])
        nrm = np.zeros((len(flat), 3))
        for s0, s1 in zip(starts, np.r_[starts[1:], len(flat)]):
            c = order[s0:s1]
            f = owner[c]
            m = (face[f] @ face[f].T) >= limit
            nrm[c] = m @ (face[f] * weight[f][:, None])
    nrm = nrm / np.maximum(1e-12, np.linalg.norm(nrm, axis=1, keepdims=True))
    return pos, nrm.reshape(-1, 3, 3), edge


def _rays(count: int) -> np.ndarray:
    """余弦で重み付けした半球"""
    out = []
    for i in range(count):
        u = (i + 0.5) / count
        a = i * 2.399963
        r = math.sqrt(u)
        out.append((r * math.cos(a), r * math.sin(a), math.sqrt(1 - u)))
    return np.array(out)


RAYS = _rays(44)


def _frame(n: np.ndarray) -> np.ndarray:
    a = np.array((0.0, 0.0, 1.0)) if abs(n[2]) < 0.9 else np.array((1.0, 0.0, 0.0))
    t = np.cross(a, n)
    t /= np.linalg.norm(t)
    return np.stack((t, np.cross(n, t), n))


def srgb(hexv: int) -> np.ndarray:
    c = np.array([(hexv >> 16 & 255), (hexv >> 8 & 255), (hexv & 255)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def finish(gun: Gun) -> dict[str, dict[str, np.ndarray]]:
    clock = [time.time()]

    def lap(tag: str) -> None:
        if os.environ.get("GUN_LAP"):
            print(f"  {tag} {time.time() - clock[0]:.1f}s", flush=True)
        clock[0] = time.time()

    graph = bpy.context.evaluated_depsgraph_get()
    graph.update()
    lap(f"graph {len(gun.parts)}")
    chunks: list[tuple[str, np.ndarray, np.ndarray, np.ndarray, np.ndarray]] = []
    shades: list[np.ndarray] = []
    for part in gun.parts:
        pos, nrm, edge = _soup(part, graph)
        if len(pos) == 0:
            print(f"  ! {gun.key}: 空の部品 {part.mat} {part.node}")
            continue
        hexv, rough, metal, kind = MATS[part.mat]
        if part.mat == "glow":
            hexv = gun.tracer
        rgb = np.sqrt(srgb(part.color if part.color is not None else hexv) * part.shade)
        base = np.tile(np.append(rgb, 1.0), (len(pos), 3, 1))
        surf = np.tile(np.array((rough, metal, kind / 8, 1.0)), (len(pos), 3, 1))
        surf[:, :, 2] += edge[:, None] / 16
        chunks.append((part.node, pos, nrm, base, surf))
        # ねじや輪のような小物は、周りの広い面に染みのような陰を落とすので、遮る側には数えない
        if np.linalg.norm(pos.reshape(-1, 3).max(0) - pos.reshape(-1, 3).min(0)) > 0.036:
            shades.append(pos)
    lap(f"soup {len(chunks)}")
    names = sorted({c[0] for c in chunks}, key=lambda n: (n != "body", n))
    nodes = {n: [np.concatenate([c[i] for c in chunks if c[0] == n]) for i in range(1, 5)] for n in names}

    def tree(tris: np.ndarray) -> BVHTree:
        return BVHTree.FromPolygons(tris.reshape(-1, 3).tolist(), [(i * 3, i * 3 + 1, i * 3 + 2) for i in range(len(tris))])

    every = tree(np.concatenate(shades))
    probe = [Vector(d) for d in (RAYS[::4] * np.array((1, 1, 1))).tolist()]
    out: dict[str, dict[str, np.ndarray]] = {}
    for name, (pos, nrm, base, surf) in nodes.items():
        own = tree(pos)
        face = np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0])
        face /= np.maximum(1e-12, np.linalg.norm(face, axis=1, keepdims=True))

        # ほかの部品の中に埋まった面は捨てる。中からは、最初に当たる面が裏を向いている
        def buried(p: np.ndarray, n: np.ndarray) -> bool:
            o = Vector(p + n * 0.00035)
            f = _frame(n)
            back = 0
            for d in probe:
                w = Vector((f[0] * d.x + f[1] * d.y + f[2] * d.z))
                hit = own.ray_cast(o, w, 1.2)
                if hit[0] is None:
                    return False
                if hit[1].dot(w) > 0:
                    back += 1
            return back >= len(probe) - 1

        memo: dict[tuple, bool] = {}

        def hidden(p: np.ndarray, n: np.ndarray) -> bool:
            k = (*np.round(p, 5), *np.round(n, 2))
            if k not in memo:
                memo[k] = buried(p, n)
            return memo[k]

        keep = np.ones(len(pos), dtype=bool)
        for i in range(len(pos)):
            if surf[i, 0, 2] * 8 > 3.9:
                continue
            c = pos[i].mean(0)
            keep[i] = not (hidden(c, face[i]) and all(hidden(c + (q - c) * 0.9, face[i]) for q in pos[i]))
        pos, nrm, base, surf = pos[keep], nrm[keep], base[keep], surf[keep]
        lap(f"cull {name} {len(keep)}->{len(pos)}")

        # 陰。遠い遮りは薄く数え、近い遮りは汚れの溜まる所として別に持つ
        seen: dict[tuple, tuple[float, float]] = {}
        for i in range(len(pos)):
            for k in range(3):
                key = (*np.round(pos[i, k], 5), *np.round(nrm[i, k], 2))
                got = seen.get(key)
                if got is None:
                    n = nrm[i, k]
                    f = _frame(n / max(1e-9, np.linalg.norm(n)))
                    dirs = RAYS @ f
                    o = Vector(pos[i, k] + n * 0.0006)
                    far = near = 0.0
                    for d in dirs:
                        hit = every.ray_cast(o, Vector(d), 0.07)
                        if hit[0] is None:
                            continue
                        t = hit[3]
                        far += (1 - t / 0.07) ** 0.8
                        near += max(0.0, 1 - t / 0.009)
                    got = (1 - far / len(RAYS), 1 - near / len(RAYS))
                    seen[key] = got
                base[i, k, 3], surf[i, k, 3] = got
        # 段を粗くする。見た目は変わらず、圧縮がよく効く
        base[:, :, 3] = np.round(np.clip(base[:, :, 3], 0.12, 1) * 20) / 20
        surf[:, :, 3] = np.round(np.clip(surf[:, :, 3], 0, 1) * 8) / 8
        lap(f"ao {len(seen)}")
        out[name] = {"pos": pos, "nrm": nrm, "base": base, "surf": surf}
    return out


def clear() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
