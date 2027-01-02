"""葉の板に使う絵を、Poly Haven の植物(CC0)から真横や真上の平行投影で撮る。陰は付けず、色とアルファだけ。

  blender --background --python leaf_cards.py -- <dl/v> <出力>
"""
import math
import os
import sys

import bpy
from mathutils import Matrix, Vector

SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
os.makedirs(OUT, exist_ok=True)

# 出力名, モデル, 使う部品, 視点, 写す範囲(横の中心, 縦の中心, 幅。省くと全体)
SHOTS = [
    ('fir_a', 'fir_sapling', ['_a'], 'side', None), ('fir_b', 'fir_sapling', ['_b'], 'side', None), ('fir_top', 'fir_sapling', ['_a'], 'top', None),
    ('pine_a', 'pine_sapling_small', ['_a'], 'side', None), ('pine_b', 'pine_sapling_small', ['_b'], 'side', None), ('pine_c', 'pine_sapling_small', ['_c'], 'side', None), ('pine_top', 'pine_sapling_small', ['_a'], 'top', None),
    ('bush_a', 'searsia_lucida', ['_a_'], 'side', None), ('bush_b', 'searsia_lucida', ['_b_'], 'side', None), ('bush_c', 'searsia_lucida', ['_c_'], 'side', None), ('bush_top', 'searsia_lucida', ['_a_'], 'top', None),
    ('crown', 'jacaranda_tree', [''], 'side', (0.12, 0.66, 0.36)), ('crown2', 'jacaranda_tree', [''], 'side', (-0.2, 0.6, 0.34)),
    ('island', 'island_tree_02', [''], 'side', (0.18, 0.72, 0.5)), ('island2', 'island_tree_02', [''], 'side', (-0.22, 0.7, 0.5)),
    ('fern_b', 'fern_02', ['_b'], 'side', None), ('fern_c', 'fern_02', ['_c'], 'side', None), ('fern_top', 'fern_02', ['_b'], 'top', None),
    ('grass_e', 'grass_medium_02', ['_e'], 'side', None), ('grass_d', 'grass_medium_02', ['_d'], 'side', None), ('grass_c', 'grass_medium_02', ['_c'], 'side', None),
    ('gazania', 'flower_gazania', ['_e_', '_f_', '_g_'], 'side', None), ('ursinia', 'flower_ursinia', ['_a_'], 'side', None),
    ('shrub4', 'shrub_04', [''], 'side', None), ('shrub2', 'shrub_02', ['_a', '_b'], 'side', None), ('shrub3', 'shrub_03', [''], 'side', None),
    ('nettle', 'nettle_plant', ['tall'], 'side', None), ('twig_branch', 'dry_branches_medium_01', ['_a'], 'top', None),
]


def emission(mat):
    nt = mat.node_tree
    b = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not b:
        return
    e, t, mx = (nt.nodes.new(k) for k in ('ShaderNodeEmission', 'ShaderNodeBsdfTransparent', 'ShaderNodeMixShader'))
    for src, dst in ((b.inputs['Base Color'], e.inputs[0]), (b.inputs['Alpha'], mx.inputs[0])):
        if src.links:
            nt.links.new(src.links[0].from_socket, dst)
        else:
            dst.default_value = src.default_value
    nt.links.new(t.outputs[0], mx.inputs[1])
    nt.links.new(e.outputs[0], mx.inputs[2])
    nt.links.new(mx.outputs[0], next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL').inputs[0])


last = None
for name, model, want, view, crop in SHOTS:
    if model != last:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, model, model + '.gltf'))
        for m in bpy.data.materials:
            emission(m)
        last = model
        s = bpy.context.scene
        s.render.engine = 'CYCLES'
        s.cycles.samples = 24
        s.cycles.use_denoising = False
        s.cycles.transparent_max_bounces = 96
        s.cycles.max_bounces = 1
        s.render.film_transparent = True
        s.view_settings.view_transform = 'Standard'
        s.render.resolution_x = s.render.resolution_y = 768
        s.render.image_settings.file_format = 'PNG'
        s.render.image_settings.color_mode = 'RGBA'
        cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
        cam.data.type = 'ORTHO'
        cam.data.clip_end = 500
        s.collection.objects.link(cam)
        s.camera = cam
    lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
    for o in bpy.data.objects:
        if o.type != 'MESH':
            continue
        on = any(w in o.name + '_' for w in want)
        o.hide_render = not on
        if on:
            for c in o.bound_box:
                p = o.matrix_world @ Vector(c)
                lo, hi = Vector(map(min, lo, p)), Vector(map(max, hi, p))
    mid, d = (lo + hi) / 2, hi - lo
    if view == 'side':
        cam.location = (mid.x, lo.y - 50, mid.z)
        cam.rotation_euler = (math.pi / 2, 0, 0)
        cam.data.ortho_scale = max(d.x, d.z) * 1.02
        if crop:
            cam.location = (mid.x + crop[0] * d.x, lo.y - 50, lo.z + crop[1] * d.z)
            cam.data.ortho_scale = crop[2] * max(d.x, d.z)
    else:
        cam.location = (mid.x, mid.y, hi.z + 50)
        cam.rotation_euler = (0, 0, 0)
        cam.data.ortho_scale = max(d.x, d.y) * 1.02
    s.render.filepath = os.path.join(OUT, name + '.png')
    bpy.ops.render.render(write_still=True)
    print('撮影', name, [round(v, 2) for v in d])
