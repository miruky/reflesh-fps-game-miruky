"""lobby.blend の光を2層に分けて焼き、模型を書き出す。

  Blender -b <出力>/lobby.blend -P tools/blender/lobby/bake_lobby.py -- --out <出力> [--samples 96] [--beams-only]
"""
import argparse
import math
import sys

import bmesh
import bpy
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('--out', required=True)
ap.add_argument('--samples', type=int, default=96)
ap.add_argument('--atlas', type=int, default=4096)
ap.add_argument('--light', type=int, default=2048)
ap.add_argument('--beams-only', action='store_true')
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])
S = bpy.context.scene
S.cycles.samples = A.samples
S.render.bake.view_from = 'ACTIVE_CAMERA'
props, struct, beams = (bpy.data.objects[n] for n in ('props', 'struct', 'beams'))
COLD_NAMES = {'outside', 'skyl', 'skyr', 'rim'}
LIGHTS = [o for o in bpy.data.objects if o.type == 'LIGHT']


def layer_of(o):
    return o.get('layer') or ('cold' if o.name.split('.')[0] in COLD_NAMES else 'warm')


def bake(obj, name, size, kind, passes):
    im = bpy.data.images.new(name, size, size, float_buffer=True, alpha=True)
    im.colorspace_settings.name = 'Linear Rec.709'
    for slot in obj.material_slots:
        nt = slot.material.node_tree
        n = nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage')
        n.name = 'BAKE'
        n.image = im
        u = nt.nodes.get('BAKEUV') or nt.nodes.new('ShaderNodeUVMap')
        u.name = 'BAKEUV'
        u.uv_map = 'Bake'
        nt.links.new(u.outputs[0], n.inputs[0])
        nt.nodes.active = n
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(type=kind, pass_filter=passes, margin=6, margin_type='EXTEND', use_clear=True, uv_layer='Bake', target='IMAGE_TEXTURES')
    im.filepath_raw = f'{A.out}/{name}.exr'
    im.file_format = 'OPEN_EXR'
    im.save()
    return im


CELL = 12


def beam_cells(obj):
    """梁の面1枚ずつに、焼く絵の小さなマスを割り当てる。あとで角の色を頂点へ写す"""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    uv = me.uv_layers.get('Bake') or me.uv_layers.new(name='Bake')
    me.uv_layers.active = uv
    cols = math.ceil(math.sqrt(len(me.polygons)))
    size = cols * CELL
    for i, p in enumerate(me.polygons):
        x, y = (i % cols) * CELL, (i // cols) * CELL
        for k, li in enumerate(p.loop_indices):
            cx, cy = ((1, 1), (CELL - 1, 1), (CELL - 1, CELL - 1), (1, CELL - 1))[k % 4]
            uv.data[li].uv = ((x + cx) / size, (y + cy) / size)
    return cols, size


def beam_colors(obj, name, image, cols, size):
    buf = np.empty(size * size * 4, np.float32)
    image.pixels.foreach_get(buf)
    buf = buf.reshape(size, size, 4)
    me = obj.data
    at = me.color_attributes.new(name=f'_{name.upper()}', type='FLOAT_COLOR', domain='CORNER')
    for i, p in enumerate(me.polygons):
        x, y = (i % cols) * CELL, (i // cols) * CELL
        for k, li in enumerate(p.loop_indices):
            cx, cy = ((3, 3), (CELL - 4, 3), (CELL - 4, CELL - 4), (3, CELL - 4))[k % 4]
            patch = buf[y + cy - 1:y + cy + 2, x + cx - 1:x + cx + 2, :3].mean((0, 1))
            # 8bit に収めるため、明るさを2乗根で詰める(lobby-shaders.ts の beam で戻す)
            at.data[li].color = (*np.sqrt(np.clip(patch, 0, 1)), 1)


cells = beam_cells(beams)
for layer in ('cold', 'warm'):
    for o in LIGHTS:
        o.hide_render = layer_of(o) != layer
    bpy.data.objects['tube'].hide_render = layer == 'cold'
    if not A.beams_only:
        bake(props, f'props-{layer}', A.atlas, 'COMBINED', {'DIRECT', 'INDIRECT', 'DIFFUSE', 'GLOSSY', 'TRANSMISSION'})
        bake(struct, f'light-{layer}', A.light, 'DIFFUSE', {'DIRECT', 'INDIRECT'})
    beam_colors(beams, layer, bake(beams, f'beams-{layer}', cells[1], 'COMBINED', {'DIRECT', 'INDIRECT', 'DIFFUSE', 'GLOSSY'}), *cells)
    print('BAKED', layer, flush=True)
beams.data.uv_layers.remove(beams.data.uv_layers['Bake'])

# 書き出し。UVMap=タイル、Bake=光。梁は頂点色2層
for o in list(bpy.data.objects):
    if o not in (props, struct, beams):
        bpy.data.objects.remove(o)
while len(props.data.uv_layers) > 1:
    props.data.uv_layers.remove(next(u for u in props.data.uv_layers if u.name != 'Bake'))
m = bpy.data.materials.new('props')
for s_ in props.material_slots:
    s_.material = m
for o in (props, struct, beams):
    for s_ in o.material_slots:
        nt = s_.material.node_tree
        if nt:
            for n in list(nt.nodes):
                if n.type == 'TEX_IMAGE':
                    nt.nodes.remove(n)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.export_scene.gltf(filepath=f'{A.out}/hangar-raw.glb', export_format='GLB', use_selection=True, export_materials='EXPORT', export_image_format='NONE', export_vertex_color='NONE', export_attributes=True, export_normals=True, export_yup=True)
print('DONE', flush=True)
