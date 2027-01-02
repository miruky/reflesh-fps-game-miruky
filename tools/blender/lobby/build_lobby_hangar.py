"""ロビーの格納庫を組んで <出力>/lobby.blend に置く。次は bake_lobby.py、最後に finish-lobby.sh。

  Blender -b -P tools/blender/lobby/build_lobby_hangar.py -- --src <Poly Haven の素材フォルダ> --out <出力> [--preview]

光は2層に分けて焼く。cold=扉の外の光、warm=天井と作業台の灯。タイトルは cold だけ、ロビーで warm を点ける。
座標は three に合わせた (x, y=高さ, z=手前が+) で書き、g() で Blender に直す。
"""
import argparse
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector

ap = argparse.ArgumentParser()
ap.add_argument('--src', required=True)
ap.add_argument('--out', required=True)
ap.add_argument('--samples', type=int, default=96)
ap.add_argument('--atlas', type=int, default=4096)
ap.add_argument('--light', type=int, default=2048)
ap.add_argument('--preview', action='store_true')
ap.add_argument('--font', default='')
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])
os.makedirs(A.out, exist_ok=True)
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = 'CYCLES'
S.cycles.device = 'GPU'
pref = bpy.context.preferences.addons['cycles'].preferences
pref.compute_device_type = 'METAL'
pref.get_devices()
for d in pref.devices:
    d.use = d.type != 'CPU'
S.cycles.samples = A.samples
S.cycles.use_adaptive_sampling = False
S.render.bake.view_from = 'ACTIVE_CAMERA'
S.cycles.max_bounces = 6
S.cycles.sample_clamp_indirect = 6
S.world = bpy.data.worlds.new('w')
S.world.use_nodes = True
S.world.node_tree.nodes['Background'].inputs[1].default_value = 0.0


def g(x, y, z):
    return Vector((x, -z, y))


STRUCT, PROPS, BEAMS, COLD, WARM = [], [], [], [], []


def link(obj):
    S.collection.objects.link(obj)
    return obj


def image(path, color=True):
    im = bpy.data.images.load(path, check_existing=True)
    im.colorspace_settings.name = 'sRGB' if color else 'Non-Color'
    return im


def material(name, tex=None, color=(0.5, 0.5, 0.5), rough=0.6, metal=0.0, tint=None, emission=None, uv='UVMap', bump=True, fixed_rough=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Base Color'].default_value = (*color, 1)
    if emission:
        b.inputs['Emission Color'].default_value = (*emission[0], 1)
        b.inputs['Emission Strength'].default_value = emission[1]
    if tex:
        uvn = nt.nodes.new('ShaderNodeUVMap')
        uvn.uv_map = uv
        base = f'{A.src}/textures/{tex}/{tex}'
        t = nt.nodes.new('ShaderNodeTexImage')
        t.image = image(base + '_Diffuse.jpg')
        nt.links.new(uvn.outputs[0], t.inputs[0])
        out = t.outputs[0]
        if tint:
            mix = nt.nodes.new('ShaderNodeMix')
            mix.data_type = 'RGBA'
            mix.blend_type = 'MULTIPLY'
            mix.inputs[0].default_value = 1
            hsv = nt.nodes.new('ShaderNodeHueSaturation')
            hsv.inputs['Saturation'].default_value = tint[1]
            nt.links.new(out, hsv.inputs['Color'])
            nt.links.new(hsv.outputs[0], mix.inputs[6])
            mix.inputs[7].default_value = (*tint[0], 1)
            out = mix.outputs[2]
        nt.links.new(out, b.inputs['Base Color'])
        r = f'{base}_Rough.jpg'
        if fixed_rough is not None:
            b.inputs['Roughness'].default_value = fixed_rough
        elif os.path.exists(r):
            rt = nt.nodes.new('ShaderNodeTexImage')
            rt.image = image(r, False)
            nt.links.new(uvn.outputs[0], rt.inputs[0])
            nt.links.new(rt.outputs[0], b.inputs['Roughness'])
        n = f'{base}_nor_gl.jpg'
        if bump and os.path.exists(n):
            ntx = nt.nodes.new('ShaderNodeTexImage')
            ntx.image = image(n, False)
            nm = nt.nodes.new('ShaderNodeNormalMap')
            nm.uv_map = uv
            nt.links.new(uvn.outputs[0], ntx.inputs[0])
            nt.links.new(ntx.outputs[0], nm.inputs['Color'])
            nt.links.new(nm.outputs[0], b.inputs['Normal'])
    return m


def mesh_obj(name, verts, faces, mat, uvs=None, group=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([g(*v) for v in verts], [], faces)
    me.materials.append(mat)
    if uvs:
        layer = me.uv_layers.new(name='UVMap')
        i = 0
        for f, fuv in zip(faces, uvs):
            for k in range(len(f)):
                layer.data[i].uv = fuv[k]
                i += 1
    me.update()
    o = link(bpy.data.objects.new(name, me))
    if group is not None:
        group.append(o)
    return o


def quad(name, a, b, c, d, mat, su, sv, group=None, sub=0):
    """a→b が u、a→d が v。su, sv はその長さ(m)をタイルの大きさで割った数"""
    return mesh_obj(name, [a, b, c, d], [(0, 1, 2, 3)], mat, [[(0, 0), (su, 0), (su, sv), (0, sv)]], group)


def box(name, size, at, mat, group=None, rot=0.0, bevel=0.0, tile=1.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=(size[0], size[2], size[1]), verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', profile=0.6)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        n = f.normal
        ax = max(range(3), key=lambda i: abs(n[i]))
        u, v = [(1, 2), (0, 2), (0, 1)][ax]
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co[u] / tile, lp.vert.co[v] / tile)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    o = link(bpy.data.objects.new(name, me))
    o.matrix_world = Matrix.Translation(g(*at)) @ Matrix.Rotation(rot, 4, 'Z')
    if group is not None:
        group.append(o)
    return o


def beam(a, b, w, h, mat, group=BEAMS):
    """a から b へ渡す角材。頂点に光を焼くので、長い物は約1.2mごとに割る"""
    va, vb = g(*a), g(*b)
    d = vb - va
    length = d.length
    d.normalize()
    up = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((0, 1, 0))
    s = d.cross(up).normalized()
    t = s.cross(d).normalized()
    n = max(1, round(length / 1.2))
    vs, fs = [], []
    for i in range(n + 1):
        c = va + d * (length * i / n)
        vs += [c + s * w / 2 + t * h / 2, c - s * w / 2 + t * h / 2, c - s * w / 2 - t * h / 2, c + s * w / 2 - t * h / 2]
    for i in range(n):
        k = i * 4
        for j in range(4):
            fs.append((k + j, k + (j + 1) % 4, k + 4 + (j + 1) % 4, k + 4 + j))
    fs += [(3, 2, 1, 0), (n * 4, n * 4 + 1, n * 4 + 2, n * 4 + 3)]
    me = bpy.data.meshes.new('beam')
    me.from_pydata(vs, [], fs)
    me.materials.append(mat)
    me.update()
    o = link(bpy.data.objects.new('beam', me))
    group.append(o)
    return o


CACHE = {}


def tone(m, sat=0.5, val=0.85):
    """小物の色を落として、場面の主役(兵士と銃)より目立たないようにする"""
    nt = m.node_tree
    b = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b or not b.inputs['Base Color'].links:
        return
    src = b.inputs['Base Color'].links[0].from_socket
    h = nt.nodes.new('ShaderNodeHueSaturation')
    h.inputs['Saturation'].default_value = sat
    h.inputs['Value'].default_value = val
    nt.links.new(src, h.inputs['Color'])
    nt.links.new(h.outputs[0], b.inputs['Base Color'])


def prop(name, at, rot=0.0, scale=1.0, tris=3000, weight=1.0, tip=None, lay=None, keep=None):
    """Poly Haven の模型を1つ置く。tris まで減らす。weight は焼く絵の細かさ"""
    if name not in CACHE:
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=f'{A.src}/models/{name}/{name}.gltf')
        new = [o for o in bpy.data.objects if o not in before]
        meshes = [o for o in new if o.type == 'MESH']
        for o in meshes:
            mw = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = mw
        for o in new:
            if o.type != 'MESH':
                bpy.data.objects.remove(o)
        bpy.ops.object.select_all(action='DESELECT')
        for o in meshes:
            o.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        if len(meshes) > 1:
            bpy.ops.object.join()
        src = bpy.context.view_layer.objects.active
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        lo = Vector([min(v.co[i] for v in src.data.vertices) for i in range(3)])
        hi = Vector([max(v.co[i] for v in src.data.vertices) for i in range(3)])
        off = Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z))
        src.data.transform(Matrix.Translation(-off))
        for slot in src.material_slots:
            tone(slot.material)
        src.hide_render = True
        src.hide_set(True)
        CACHE[name] = src
    src = CACHE[name]
    o = link(src.copy())
    o.data = src.data.copy()
    o.hide_render = False
    o.hide_set(False)
    tris = round(tris * (0.8 if weight >= 1.3 else 0.62 if weight >= 1 else 0.48))
    count = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if count > tris:
        md = o.modifiers.new('d', 'DECIMATE')
        md.ratio = tris / count
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier='d')
    m = Matrix.Translation(g(*at)) @ Matrix.Rotation(rot, 4, 'Z')
    if lay:
        m = m @ Matrix.Rotation(lay[0], 4, lay[1]) @ Matrix.Translation((0, 0, lay[2] if len(lay) > 2 else 0))
    o.matrix_world = m @ Matrix.Diagonal((scale, scale, scale, 1))
    o['weight'] = weight
    PROPS.append(o)
    return o


# ── 材質 ─────────────────────────────────────────────
M_FLOOR = material('floor', 'concrete_floor_worn_001', tint=((0.62, 0.62, 0.64), 0.5))
M_WALL = material('wall', 'corrugated_iron_02', tint=((0.9, 0.95, 1.0), 0.6))
M_KICK = material('kick', 'concrete_wall_007', tint=((0.55, 0.56, 0.58), 0.3))
M_DOOR = material('door', 'box_profile_metal_sheet', tint=((0.5, 0.56, 0.6), 0.0))
M_STEEL = material('steel', color=(0.075, 0.085, 0.09), rough=0.55, metal=0.0)
M_CRANE = material('crane', color=(0.42, 0.2, 0.03), rough=0.5)
M_BENCH = material('bench', 'rusty_painted_metal', tint=((0.34, 0.37, 0.38), 0.15))
M_TOP = material('top', 'blue_metal_plate', tint=((0.5, 0.52, 0.55), 0.25))
M_MAT = material('mat', color=(0.016, 0.018, 0.02), rough=0.8)
M_BRASS = material('brass', color=(0.72, 0.47, 0.18), rough=0.28, metal=1.0)
M_COPPER = material('copper', color=(0.62, 0.27, 0.14), rough=0.32, metal=1.0)
M_HELI = material('heli', 'blue_metal_plate', tint=((0.36, 0.38, 0.33), 0.12), fixed_rough=0.5)
M_GLASS = material('glass', color=(0.01, 0.013, 0.016), rough=0.06)
M_RUBBER = material('rubber', color=(0.02, 0.02, 0.02), rough=0.8)
M_LAMP = material('lampglow', color=(1, 1, 1), emission=((1.0, 0.76, 0.5), 6))
M_TUBE = material('tubeglow', color=(1, 1, 1), emission=((1.0, 0.86, 0.7), 5))
M_PAINT = material('paint', 'concrete_floor_worn_001', tint=((3.2, 2.5, 0.9), 0.2))
M_PAINTW = material('paintw', 'concrete_floor_worn_001', tint=((3.0, 3.0, 2.9), 0.1))

X, ZN, ZF, H, R = 12.0, 9.0, -32.0, 7.2, 10.2  # 幅の半分、手前、奥、軒、棟

# ── 床と線 ───────────────────────────────────────────
quad('floor', (-X, 0, ZN), (X, 0, ZN), (X, 0, ZF - 6), (-X, 0, ZF - 6), M_FLOOR, 2 * X / 3.2, (ZN - ZF + 6) / 3.2, STRUCT)


def stripe(a, b, w, mat):
    va, vb = Vector((a[0], a[1])), Vector((b[0], b[1]))
    d = (vb - va).normalized()
    n = Vector((-d.y, d.x)) * w / 2
    p = [va + n, va - n, vb - n, vb + n]
    vs = [(q.x, 0.004, q.y) for q in p]
    o = mesh_obj('line', vs, [(0, 1, 2, 3)], mat, [[(q.x / 3.2, -q.y / 3.2) for q in p]], STRUCT)
    if o.data.polygons[0].normal.z < 0:
        o.data.flip_normals()


for sx in (-4.4, 4.9):
    stripe((sx, 9), (sx, -31), 0.12, M_PAINT)
stripe((0.25, -3.2), (0.25, -31), 0.16, M_PAINTW)
for k in range(9):
    stripe((-4.2 + k * 0.5, -26.0), (-3.7 + k * 0.5, -27.2), 0.2, M_PAINT)
    stripe((0.4 + k * 0.5, -26.0), (0.9 + k * 0.5, -27.2), 0.2, M_PAINT)

def number(txt, size, at, mat):
    cu = bpy.data.curves.new('num', 'FONT')
    cu.body = txt
    cu.size = size
    cu.font = bpy.data.fonts.load(A.font) if A.font else cu.font
    o = link(bpy.data.objects.new('num', cu))
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    bpy.data.objects.remove(o)
    me.materials.clear()
    me.materials.append(mat)
    while me.uv_layers:
        me.uv_layers.remove(me.uv_layers[0])
    uv = me.uv_layers.new(name='UVMap')
    me.transform(Matrix.Translation(g(at[0], 0.004, at[1])))
    for lp in me.loops:
        co = me.vertices[lp.vertex_index].co
        uv.data[lp.index].uv = (co.x / 3.2, co.y / 3.2)
    o = link(bpy.data.objects.new('line', me))
    STRUCT.append(o)


number('07', 2.7, (-2.75, -5.1), M_PAINTW)

# ── 壁、屋根 ─────────────────────────────────────────
T = 2.4
for s in (-1, 1):
    a, b = (s * X, 1.1, ZN), (s * X, 1.1, ZF)
    if s > 0:
        a, b = b, a
    L = ZN - ZF
    quad('wall', a, b, (b[0], H, b[2]), (a[0], H, a[2]), M_WALL, L / T, (H - 1.1) / T, STRUCT)
    a, b = (s * (X - 0.12), 0, a[2]), (s * (X - 0.12), 0, b[2])
    quad('kick', a, b, (b[0], 1.1, b[2]), (a[0], 1.1, a[2]), M_KICK, L / 2.4, 1.1 / 2.4, STRUCT)
    quad('sill', (a[0], 1.1, a[2]), (b[0], 1.1, b[2]), (s * X, 1.1, b[2]), (s * X, 1.1, a[2]), M_KICK, L / 2.4, 0.05, STRUCT)
    e, r = (s * X, H), (0, R)
    w = math.hypot(X, R - H)
    if s > 0:
        quad('roof', (X, H, ZF), (X, H, ZN), (0, R, ZN), (0, R, ZF), M_WALL, L / T, w / T, STRUCT)
    else:
        quad('roof', (-X, H, ZN), (-X, H, ZF), (0, R, ZF), (0, R, ZN), M_WALL, L / T, w / T, STRUCT)
# 奥の壁。扉の開口は x -8..8、高さ 6.2
DW, DH = 8.0, 6.2
mesh_obj('back', [(-X, 0, ZF), (-DW, 0, ZF), (-DW, DH, ZF), (DW, DH, ZF), (DW, 0, ZF), (X, 0, ZF), (X, H, ZF), (0, R, ZF), (-X, H, ZF)],
         [(0, 1, 2, 8), (2, 3, 7, 8), (3, 6, 7), (4, 5, 6, 3)], M_WALL,
         [[(p[0] / T, p[1] / T) for p in q] for q in (
             [(-X, 0), (-DW, 0), (-DW, DH), (-X, H)], [(-DW, DH), (DW, DH), (0, R), (-X, H)], [(DW, DH), (X, H), (0, R)], [(DW, 0), (X, 0), (X, H), (DW, DH)])], STRUCT)
# 引き戸。左は閉じ、右は開いて、間から外の光が入る
for x0, x1, dz in ((-8.0, -4.9, 0.25), (-5.3, -2.3, 0.45), (3.2, 6.0, 0.45), (5.6, 8.2, 0.25)):
    z = ZF + dz
    quad('door', (x0, 0.05, z), (x1, 0.05, z), (x1, DH, z), (x0, DH, z), M_DOOR, (x1 - x0) / 2.2, DH / 2.2, STRUCT)
    quad('doorb', (x1, 0.05, z - 0.08), (x0, 0.05, z - 0.08), (x0, DH, z - 0.08), (x1, DH, z - 0.08), M_DOOR, 1, 2, STRUCT)
    for x in (x0, x1, (x0 + x1) / 2):
        beam((x, 0.05, z + 0.06), (x, DH, z + 0.06), 0.14, 0.1, M_STEEL)
    for y in (0.15, 2.1, 4.1, DH - 0.1):
        beam((x0, y, z + 0.06), (x1, y, z + 0.06), 0.1, 0.14, M_STEEL)
beam((-X, DH + 0.25, ZF + 0.35), (X, DH + 0.25, ZF + 0.35), 0.5, 0.42, M_STEEL)

# ── 柱と屋根の骨 ─────────────────────────────────────
for z in range(5, -32, -6):
    for s in (-1, 1):
        x = s * (X - 0.35)
        for dx in (-0.17, 0.17):
            beam((x + dx, 0, z), (x + dx, H, z), 0.28, 0.03, M_STEEL)
        beam((x, 0, z), (x, H, z), 0.03, 0.34, M_STEEL)
        beam((x, H - 0.1, z), (0, R - 0.2, z), 0.2, 0.2, M_STEEL)
    beam((-X + 0.35, H - 0.5, z), (X - 0.35, H - 0.5, z), 0.18, 0.18, M_STEEL)
    n = 10
    for i in range(n):
        x0 = -X + 0.35 + (2 * X - 0.7) * i / n
        x1 = -X + 0.35 + (2 * X - 0.7) * (i + 1) / n
        top = lambda x: H - 0.1 + (R - H - 0.1) * (1 - abs(x) / (X - 0.35))
        if i % 2 == 0:
            beam((x0, H - 0.5, z), (x1, top(x1), z), 0.09, 0.09, M_STEEL)
        else:
            beam((x0, top(x0), z), (x1, H - 0.5, z), 0.09, 0.09, M_STEEL)
for s in (-1, 1):
    for y in (3.2, 5.3):
        beam((s * (X - 0.1), y, ZN), (s * (X - 0.1), y, ZF), 0.08, 0.14, M_STEEL)
    for f in (0.25, 0.5, 0.75):
        beam((s * X * (1 - f), H + (R - H) * f - 0.12, ZN), (s * X * (1 - f), H + (R - H) * f - 0.12, ZF), 0.09, 0.14, M_STEEL)
# 天井クレーン
for s in (-1, 1):
    beam((s * 10.6, 6.05, ZN), (s * 10.6, 6.05, ZF), 0.22, 0.4, M_STEEL)
for dz in (-0.55, 0.55):
    beam((-10.6, 6.3, -17 + dz), (10.6, 6.3, -17 + dz), 0.3, 0.62, M_CRANE)
beam((1.5, 6.75, -17.8), (1.5, 6.75, -16.2), 1.2, 0.5, M_CRANE)
beam((1.5, 6.4, -17), (1.5, 4.3, -17), 0.03, 0.03, M_STEEL)
beam((1.62, 6.4, -17), (1.62, 4.3, -17), 0.03, 0.03, M_STEEL)
box('hook', (0.3, 0.42, 0.22), (1.56, 4.15, -17), M_CRANE, PROPS, bevel=0.04)


# ── ヘリコプター(自作) ──────────────────────────────
def loft(name, rings, mat, seg=20, power=2.6):
    vs, fs = [], []
    for (x, y, w, h) in rings:
        for k in range(seg):
            a = 2 * math.pi * k / seg
            c, s_ = math.cos(a), math.sin(a)
            px = math.copysign(abs(c) ** (2 / power), c) * w / 2
            py = math.copysign(abs(s_) ** (2 / power), s_) * h / 2
            vs.append((x, y + py, px))
    for i in range(len(rings) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            fs.append((a, b, b + seg, a + seg))
    fs.append(tuple(range(seg))[::-1])
    fs.append(tuple((len(rings) - 1) * seg + k for k in range(seg)))
    uvs = [[(vs[i][0] / 2.2, (vs[i][1] + vs[i][2] * 0.6) / 2.2) for i in f] for f in fs]
    o = mesh_obj(name, vs, fs, mat, uvs)
    for p in o.data.polygons:
        p.use_smooth = True
    return o


parts = [
    loft('body', [(4.35, 1.22, 0.25, 0.22), (4.2, 1.25, 0.9, 0.62), (3.75, 1.36, 1.55, 1.1), (3.1, 1.52, 1.95, 1.52), (2.35, 1.72, 2.16, 1.98), (1.2, 1.75, 2.2, 2.06), (-1.4, 1.75, 2.2, 2.06), (-2.6, 1.9, 1.9, 1.8), (-3.9, 2.15, 1.1, 1.2), (-5.2, 2.28, 0.72, 0.84), (-8.4, 2.5, 0.42, 0.5), (-8.7, 2.52, 0.3, 0.36)], M_HELI),
    loft('engine', [(2.2, 2.9, 0.5, 0.16), (1.7, 2.98, 1.2, 0.5), (0.6, 3.05, 1.5, 0.66), (-1.3, 3.05, 1.5, 0.66), (-2.4, 2.9, 1.0, 0.4)], M_HELI),
    loft('fin', [(-8.0, 2.55, 0.16, 0.5), (-8.45, 3.3, 0.16, 0.9), (-8.95, 4.1, 0.14, 0.8), (-9.1, 4.5, 0.1, 0.3)], M_HELI, 10),
]
for s in (-1, 1):
    parts.append(box('door', (1.5, 1.35, 0.03), (-0.1, 1.72, s * 1.105), M_GLASS, tile=2))
    parts.append(box('window', (0.72, 0.8, 0.03), (1.75, 1.98, s * 1.1), M_GLASS, tile=2))
    parts.append(box('intake', (0.05, 0.36, 0.42), (1.66, 3.0, s * 0.42), M_GLASS, tile=2))
    parts.append(box('exhaust', (0.7, 0.3, 0.3), (-2.2, 3.0, s * 0.78), M_RUBBER, rot=s * 0.3, bevel=0.06))
    parts.append(box('tailplane', (0.55, 0.05, 1.5), (-7.7, 2.6, s * 0.8), M_HELI, tile=2.2, bevel=0.02))
    parts.append(box('strut', (0.12, 0.8, 0.12), (1.9, 0.72, s * 1.05), M_HELI, rot=0, tile=2, bevel=0.02))
# 風防
w1 = mesh_obj('shield', [(3.52, 1.9, -0.78), (3.52, 1.9, 0.78), (2.62, 2.62, 0.74), (2.62, 2.62, -0.74)], [(0, 1, 2, 3), (3, 2, 1, 0)], M_GLASS, [[(0, 0), (1, 0), (1, 1), (0, 1)]] * 2)
parts.append(w1)
for s in (-1, 1):
    parts.append(mesh_obj('sidew', [(3.45, 1.62, s * 0.99), (2.5, 1.62, s * 1.115), (2.5, 2.35, s * 1.0), (2.75, 2.35, s * 0.94)], [(0, 1, 2, 3), (3, 2, 1, 0)], M_GLASS, [[(0, 0), (1, 0), (1, 1), (0, 1)]] * 2))


def cyl(name, r, h, at, mat, axis='Y', seg=20, group=None):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=h)
    uv = bm.loops.layers.uv.new('UVMap')
    for f in bm.faces:
        for lp in f.loops:
            lp[uv].uv = (lp.vert.co.x + lp.vert.co.y, lp.vert.co.z)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    o = link(bpy.data.objects.new(name, me))
    rot = {'Y': Matrix.Identity(4), 'Z': Matrix.Rotation(math.pi / 2, 4, 'X'), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y')}[axis]
    o.matrix_world = Matrix.Translation(g(*at)) @ rot
    if group is not None:
        group.append(o)
    return o


for s in (-1, 1):
    parts.append(cyl('wheel', 0.34, 0.22, (1.9, 0.34, s * 1.2), M_RUBBER, 'Z'))
parts.append(cyl('tailw', 0.24, 0.16, (-6.9, 0.24, 0), M_RUBBER, 'Z'))
parts.append(box('tailleg', (0.1, 1.9, 0.1), (-6.95, 1.25, 0), M_HELI, bevel=0.02))
parts.append(cyl('mast', 0.11, 0.7, (-0.1, 3.6, 0), M_STEEL))
parts.append(cyl('hub', 0.32, 0.18, (-0.1, 3.95, 0), M_STEEL))
for k in range(4):
    a = math.radians(38 + 90 * k)
    n = 7
    vs, fs, uv = [], [], []
    for i in range(n + 1):
        t = i / n
        r = 0.25 + 6.6 * t
        droop = -0.62 * t * t
        for w_ in (-0.24, 0.24):
            vs.append((-0.1 + math.cos(a) * r - math.sin(a) * w_, 3.97 + droop, math.sin(a) * r + math.cos(a) * w_))
    for i in range(n):
        q = (i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2)
        fs += [q, q[::-1]]
        uv += [[(0, 0), (1, 0), (1, 1), (0, 1)]] * 2
    parts.append(mesh_obj('blade', vs, fs, M_STEEL, uv))
tr = cyl('tailrotor', 1.15, 0.02, (-9.0, 4.05, 0.28), M_STEEL, 'Z', 6)
bpy.data.objects.remove(tr)
for k in range(4):
    a = math.radians(20 + 90 * k)
    parts.append(box('tb', (0.16, 1.15, 0.02), (-8.95 + math.sin(a) * 0.6, 4.05 + math.cos(a) * 0.6, 0.3), M_STEEL))
    parts[-1].matrix_world = Matrix.Translation(g(-8.95 + math.sin(a) * 0.6, 4.05 + math.cos(a) * 0.6, 0.3)) @ Matrix.Rotation(a, 4, 'Y')
heli = Matrix.Translation(g(-5.0, 0, -15.5)) @ Matrix.Rotation(math.radians(-58), 4, 'Z')
for o in parts:
    o.matrix_world = heli @ o.matrix_world
    o['weight'] = 0.34
    PROPS.append(o)

# ── 作業台 ───────────────────────────────────────────
BX, BZ, BY = 3.15, -0.95, 0.94
box('top', (2.5, 0.05, 0.86), (BX, BY - 0.025, BZ), M_TOP, PROPS, bevel=0.006, tile=1.6)['weight'] = 1.7
box('apron', (2.44, 0.12, 0.8), (BX, BY - 0.11, BZ), M_BENCH, PROPS, tile=1.5)
for sx in (-1, 1):
    for sz in (-1, 1):
        box('leg', (0.07, BY - 0.16, 0.07), (BX + sx * 1.17, (BY - 0.16) / 2, BZ + sz * 0.36), M_BENCH, PROPS, tile=1.5)
box('shelf', (2.34, 0.03, 0.72), (BX, 0.24, BZ), M_BENCH, PROPS, tile=1.5)
# 背の板と棚
box('board', (2.5, 0.86, 0.03), (BX, BY + 0.5, BZ - 0.44), M_BENCH, PROPS, tile=1.9)['weight'] = 1.5
for x in (-1.24, 1.24):
    box('post', (0.06, 1.3, 0.06), (BX + x, BY + 0.6, BZ - 0.44), M_STEEL, PROPS)
box('rail', (2.5, 0.05, 0.05), (BX, BY + 1.22, BZ - 0.44), M_STEEL, PROPS)
box('mat', (1.5, 0.008, 0.52), (BX - 0.05, BY + 0.004, BZ + 0.1), M_MAT, PROPS, bevel=0.002)['weight'] = 2.2


def cartridge(at, lay, yaw, L=0.058, r=0.0057, stand=False):
    a = cyl('case', r, L * 0.72, (0, 0, 0), M_BRASS, 'Y', 14)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=14, radius1=r * 0.78, radius2=r * 0.12, depth=L * 0.4)
    uv = bm.loops.layers.uv.new('UVMap')
    me = bpy.data.meshes.new('tip')
    bm.to_mesh(me)
    bm.free()
    me.materials.append(M_COPPER)
    b = link(bpy.data.objects.new('tip', me))
    b.matrix_world = Matrix.Translation((0, 0, L * 0.5))
    m = Matrix.Translation(g(*at)) @ Matrix.Rotation(yaw, 4, 'Z')
    m = m @ (Matrix.Translation((0, 0, L * 0.36)) if stand else Matrix.Translation((0, 0, r)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
    for o in (a, b):
        o.matrix_world = m @ o.matrix_world
        o['weight'] = 2.0
        PROPS.append(o)


for i in range(7):
    cartridge((BX - 0.72 + i * 0.021, BY + 0.008, BZ + 0.27), True, 0.08 * (i % 3) - 0.05)
for i in range(5):
    cartridge((BX + 0.55 + random.random() * 0.14, BY + 0.008, BZ + 0.2 + random.random() * 0.1), True, random.random() * 6.3)
for i in range(6):
    cartridge((BX + 0.79 + (i % 3) * 0.022, BY, BZ + 0.16 + (i // 3) * 0.024), False, 0, stand=True)

prop('ammo_box', (BX - 0.98, BY, BZ - 0.12), 0.35, tris=2600, weight=1.6)
prop('ammo_box', (BX - 1.02, BY, BZ - 0.3), 0.1, tris=2600, weight=1.2)
prop('metal_toolbox', (BX + 0.98, BY, BZ - 0.2), -0.25, tris=4000, weight=1.4)
prop('oil_tin', (BX + 0.66, BY, BZ - 0.22), 0.6, tris=1500, weight=1.6)
prop('lubricant_spray', (BX + 0.52, BY, BZ - 0.27), 1.0, tris=1500, weight=1.6)
prop('vintage_radio_transceiver', (BX - 0.5, BY, BZ - 0.26), 0.12, scale=0.8, tris=6000, weight=1.3)
prop('binoculars', (BX - 0.02, BY, BZ - 0.28), 0.5, scale=0.8, tris=3000, weight=1.4)
prop('adjustable_wrench', (BX + 0.93, BY, BZ + 0.25), 1.2, tris=1500, weight=1.8, lay=(math.pi / 2, 'X'))
prop('screwdrivers_02', (BX + 0.85, BY, BZ + 0.06), 0.5, tris=1500, weight=1.6)
prop('metal_tool_chest', (BX - 0.72, 0.255, BZ), 0.0, tris=4000, weight=0.9)
prop('wooden_military_crate', (BX + 0.48, 0.255, BZ + 0.0), 0.02, scale=0.85, tris=5000, weight=0.9)
for i, (n, x, y, r_, sc) in enumerate((('bolt_cutters_01', 0.66, 0.46, 0.0, 0.9), ('garden_gloves_01', -0.98, 0.5, 0.2, 0.9), ('clipboard', -0.5, 0.56, 0.05, 0.8))):
    prop(n, (BX + x, BY + y, BZ - 0.4), r_, scale=sc, tris=2500, weight=1.0, lay=(math.pi / 2, 'X', -0.02))
# 台の後ろと横
prop('worn_metal_rack', (5.35, 0, -2.3), -0.5, tris=3500, weight=0.8)
prop('ammo_box', (5.2, 0.62, -2.25), 0.2, tris=1200, weight=0.6)
prop('metal_jerrycan_green', (4.95, 0, -0.9), 0.5, tris=2500, weight=0.9)
prop('metal_jerrycan_green', (5.2, 0, -1.2), 0.2, tris=2500, weight=0.8)
prop('industrial_pastic_container', (5.5, 0.62, -2.5), -0.4, scale=0.8, tris=2000, weight=0.6)
prop('old_military_crate', (5.3, 1.25, -2.35), -0.5, scale=0.7, tris=3000, weight=0.6)
prop('old_tyre', (4.85, 0.3, -3.2), 1.9, tris=1500, weight=0.5, lay=(math.pi / 2, 'X', -0.08))

# ── 左手前の山 ───────────────────────────────────────
prop('old_military_crate', (-3.1, 0, -2.3), 0.3, scale=1.15, tris=5000, weight=1.2)
prop('wooden_military_crate', (-3.05, 0.415, -2.35), 0.18, scale=0.95, tris=6000, weight=1.2)
prop('ammo_box', (-2.75, 0.815, -2.3), 0.7, tris=2000, weight=1.2)
prop('ammo_box', (-3.05, 0.815, -2.4), 0.35, tris=2000, weight=1.1)
prop('old_military_crate', (-4.3, 0, -3.1), -0.15, scale=1.2, tris=4000, weight=0.9)
prop('plastic_crate_03', (-4.25, 0.432, -3.1), 0.2, tris=4000, weight=0.8)
prop('metal_jerrycan_green', (-2.25, 0, -2.75), -0.4, tris=3000, weight=1.1)
prop('metal_jerrycan_green', (-2.02, 0, -3.0), -0.25, tris=3000, weight=1.0)
prop('portable_generator', (-5.7, 0, -2.4), 0.5, tris=7000, weight=0.8)
prop('flood_lights', (-8.2, 0, -8.6), math.radians(215), tris=9000, weight=0.6)
prop('hand_truck', (-5.6, 0, -5.2), 0.7, tris=3500, weight=0.6)
prop('Barrel_01', (-6.6, 0, -4.1), 0.3, tris=1600, weight=0.7)
prop('Barrel_01', (-7.2, 0, -3.5), 1.3, tris=1600, weight=0.6)
prop('barrel_03', (-6.95, 0, -4.75), 2.0, tris=1400, weight=0.6)

# ── 中ほどと奥 ───────────────────────────────────────
prop('covered_car', (6.9, 0, -12.5), math.radians(24), tris=7000, weight=0.55)
prop('tool_cart', (-3.6, 0, -9.0), 0.9, tris=5000, weight=0.6)
prop('old_military_compressor', (3.0, 0, -9.6), 1.1, tris=8000, weight=0.55)
prop('old_military_crate', (8.4, 0, -6.4), 0.1, scale=1.3, tris=2000, weight=0.5)
prop('wooden_military_crate', (8.4, 0.47, -6.4), 0.3, tris=2500, weight=0.5)
prop('industrial_storage_cart', (9.2, 0, -9.0), 1.5, tris=5000, weight=0.45)
for i, z in enumerate((-16.0, -18.6, -21.2)):
    prop('steel_frame_shelves_03', (10.6, 0, z), math.pi / 2, tris=3500, weight=0.4)
    for k in range(4):
        y = (0.12, 0.95, 1.72)[k % 3]
        prop(('cardboard_box_01', 'old_military_crate', 'industrial_pastic_container')[(i + k) % 3], (10.5, y, z - 0.8 + k * 0.5), 1.5 + random.random() * 0.3, scale=0.75, tris=900, weight=0.3)
for i in range(3):
    prop('Barrel_01', (-10.3, 0, -8.0 - i * 0.7), i, tris=700, weight=0.35)
    prop('barrel_03', (-9.7, 0, -8.3 - i * 0.7), i + 2, tris=700, weight=0.35)
prop('power_box_01', (11.72, 1.5, -7.0), -math.pi / 2, scale=1.4, tris=1500, weight=0.4)
prop('korean_fire_extinguisher_01', (4.75, 0, -3.9), 0.4, tris=2000, weight=0.5)
prop('old_military_crate', (4.9, 0, -24.0), 0.4, scale=1.5, tris=1200, weight=0.3)
prop('old_military_crate', (-3.4, 0, -25.0), 1.2, scale=1.5, tris=1200, weight=0.3)
# 風道
for z in (-3, -12, -21):
    o = cyl('duct', 0.34, 8.9, (-10.2, 5.1, z - 4), M_STEEL, 'Z', 18, PROPS)
    o['weight'] = 0.3

# ── 灯 ───────────────────────────────────────────────
WCOL, CCOL = (1.0, 0.77, 0.52), (0.56, 0.75, 1.0)


def light(kind, name, at, to, power, color, group, size=0.3, size_y=None, spot=1.0, blend=0.6):
    d = bpy.data.lights.new(name, kind)
    d.energy = power
    d.color = color
    if kind == 'AREA':
        d.shape = 'RECTANGLE' if size_y else 'SQUARE'
        d.size = size
        if size_y:
            d.size_y = size_y
    elif kind == 'SPOT':
        d.spot_size = spot
        d.spot_blend = blend
        d.shadow_soft_size = size
    o = link(bpy.data.objects.new(name, d))
    v = g(*to) - g(*at)
    o.matrix_world = Matrix.Translation(g(*at)) @ v.to_track_quat('-Z', 'Y').to_matrix().to_4x4()
    o['layer'] = 'cold' if group is COLD else 'warm'
    group.append(o)
    return o


LAMPS = []
for z in (-6.5, -11.5, -16.5, -21.5, -26.5):
    for x in (-3.4, 4.0):
        if (x, z) == (-3.4, -16.5):
            continue
        prop('hanging_industrial_lamp', (x, 4.55, z), 0, scale=1.0, tris=900, weight=0.35)
        beam((x, 5.9, z), (x, 7.0, z), 0.02, 0.02, M_STEEL)
        light('SPOT', 'lamp', (x, 4.5, z), (x, 0, z), 900, WCOL, WARM, 0.16, spot=math.radians(104), blend=0.7)
        LAMPS.append((x, 4.62, z))
# 兵士の足元と作業台、左の山
light('SPOT', 'hero', (2.3, 4.4, 3.4), (0, 0.6, 0), 900, (1.0, 0.8, 0.58), WARM, 0.35, spot=math.radians(46), blend=0.8)
light('AREA', 'bench', (BX, BY + 1.5, BZ + 0.15), (BX, BY, BZ), 70, (1.0, 0.8, 0.58), WARM, 1.5, 0.16)
light('SPOT', 'left', (-2.0, 4.4, 0.4), (-3.6, 0.3, -2.7), 520, WCOL, WARM, 0.3, spot=math.radians(52), blend=0.8)
light('SPOT', 'flood', (-7.6, 2.2, -9.3), (-4.9, 1.6, -14.6), 1500, (1.0, 0.82, 0.62), WARM, 0.2, spot=math.radians(70), blend=0.5)
light('SPOT', 'car', (6.6, 4.5, -9.0), (6.9, 0.6, -12.6), 700, WCOL, WARM, 0.2, spot=math.radians(70), blend=0.6)
light('AREA', 'fill', (0, 3.2, 7.5), (0, 1, 0), 60, (1.0, 0.86, 0.72), WARM, 5, 2)
# 外の光。扉の間と高い窓から
light('AREA', 'outside', (0.5, 4.6, ZF - 2.2), (0.3, 0.2, -12), 5200, CCOL, COLD, 13, 6.5)
light('AREA', 'skyl', (-X + 0.2, 6.4, -12), (0, 0, -12), 420, CCOL, COLD, 30, 0.9).data.shape = 'RECTANGLE'
light('AREA', 'skyr', (X - 0.2, 6.4, -12), (0, 0, -12), 260, CCOL, COLD, 30, 0.9).data.shape = 'RECTANGLE'
light('AREA', 'rim', (-5.5, 5.2, -4.5), (0, 0.6, 0), 190, CCOL, COLD, 3, 1.4)
box('tube', (1.9, 0.045, 0.06), (BX, BY + 1.27, BZ - 0.28), M_TUBE, None)

cam = link(bpy.data.objects.new('cam', bpy.data.cameras.new('cam')))
cam.data.sensor_fit = 'VERTICAL'
cam.data.angle = math.radians(30)


def aim(at, to):
    cam.matrix_world = Matrix.Translation(g(*at)) @ (g(*to) - g(*at)).to_track_quat('-Z', 'Y').to_matrix().to_4x4()


aim((-0.1, 1.12, 4.45), (-0.1, 1.05, 0))
S.camera = cam

if A.preview:
    sky = quad('sky', (-20, 0, ZF - 7), (20, 0, ZF - 7), (20, 14, ZF - 7), (-20, 14, ZF - 7), material('sky', color=(0, 0, 0), emission=(CCOL, 1.6)), 1, 1)
    S.render.resolution_x, S.render.resolution_y = 1720, 720
    S.view_settings.view_transform = 'Khronos PBR Neutral'
    S.cycles.use_denoising = True
    for nm, at, to, fov in (('lobby', (-0.1, 1.12, 4.45), (-0.1, 1.05, 0), 30), ('bench', (BX, 1.6, 1.35), (BX, 1.15, BZ), 28), ('title', (-2.2, 0.55, 6.5), (0.6, 1.9, -8), 42)):
        aim(at, to)
        cam.data.angle = math.radians(fov)
        S.render.filepath = f'{A.out}/preview-{nm}.png'
        bpy.ops.render.render(write_still=True)
    sys.exit(0)


# ── 焼く ─────────────────────────────────────────────
def join(objs, name):
    for o in objs:
        if o.data.uv_layers:
            o.data.uv_layers[0].name = 'UVMap'
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


def unwrap(objs, margin_px, size, angle=66):
    """実寸×重みで大きさをそろえた、重なりのない UV を作る"""
    for o in objs:
        if not o.data.uv_layers:
            o.data.uv_layers.new(name='UVMap')
        uv = o.data.uv_layers.new(name='Bake')
        o.data.uv_layers.active = uv
        w = float(o.get('weight', 1.0))
        bpy.ops.object.select_all(action='DESELECT')
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=0.0, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        uv = o.data.uv_layers['Bake']
        area3 = sum(p.area for p in o.data.polygons)
        area2 = 0.0
        for p in o.data.polygons:
            pts = [uv.data[i].uv for i in p.loop_indices]
            area2 += abs(sum(a.x * b.y - b.x * a.y for a, b in zip(pts, pts[1:] + pts[:1]))) / 2
        k = math.sqrt(area3 / max(area2, 1e-9)) * w * 0.05
        for d in uv.data:
            d.uv = d.uv * k


def pack(o, margin_px, size):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    o.data.uv_layers.active = o.data.uv_layers['Bake']
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=margin_px / size, shape_method='CONVEX')
    bpy.ops.object.mode_set(mode='OBJECT')


for o in STRUCT:
    o['weight'] = {'floor': 1.0, 'roof': 0.35, 'wall': 0.5, 'line': 0.3}.get(o.name.split('.')[0], 0.5)
unwrap(PROPS, 3, A.atlas)
unwrap(STRUCT, 3, A.light)
props = join(PROPS, 'props')
struct = join(STRUCT, 'struct')
beams = join(BEAMS, 'beams')
pack(props, 3, A.atlas)
pack(struct, 4, A.light)
bpy.ops.wm.save_as_mainfile(filepath=f'{A.out}/lobby.blend')
print('TRIS props', sum(len(p.vertices) - 2 for p in props.data.polygons), 'struct', sum(len(p.vertices) - 2 for p in struct.data.polygons), 'beams', sum(len(p.vertices) - 2 for p in beams.data.polygons))
print('BUILT', flush=True)
