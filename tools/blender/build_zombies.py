"""ゾンビの3Dモデルと絵を作る。

  blender --background --python tools/blender/build_zombies.py -- [--preview DIR] [--variants worker,brute]

soldier_kit の形の道具と、兵士と同じ骨を使う。仕上げの圧縮は finish-zombies.mjs がする。
"""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from soldier_kit import atlas, core, paint as base_paint  # noqa: E402
from soldier_kit.parts import BONES  # noqa: E402
from zombie_kit import paint, parts  # noqa: E402,F401

WORK = HERE / "work/zombies"
T0 = time.perf_counter()


def log(*a) -> None:
    print(f"[zombie {time.perf_counter() - T0:6.1f}s]", *a, flush=True)


def args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--size", type=int, default=2048)
    p.add_argument("--preview", type=Path)
    p.add_argument("--variants", default=",".join(parts.VARIANTS))
    p.add_argument("--no-export", action="store_true")
    p.add_argument("--work", type=Path, default=WORK)
    return p.parse_args(argv)


def assemble():
    islands: dict[str, core.Island] = {}
    built = {}
    for lod in range(3):
        for module in parts.VARIANTS:
            k = core.Kit(lod, islands)
            parts.build(k, module)
            built[module, lod] = k.parts
    return built, islands


def make_object(name, chosen, islands, size):
    verts, faces, uvs, zones, bits, normals, weights = [], [], [], [], [], [], []
    for part in chosen:
        base = len(verts)
        verts.extend(part.verts.tolist())
        zones.extend([part.zone] * len(part.verts))
        bits.extend([getattr(part, "bit", 0)] * len(part.verts))
        weights.extend(part.weights)
        isl = islands[part.island]
        for face, uv, ns in zip(part.faces, part.uvs, atlas.corner_normals(part)):
            faces.append([base + i for i in face])
            uvs.extend((u, 1 - v) for u, v in (atlas.atlas_uv(isl, c, size) for c in uv))
            normals.extend(ns.tolist())
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.uv_layers.new(name="UVMap").data.foreach_set("uv", np.array(uvs, np.float32).ravel())
    for key, values in (("_ZONE", zones), ("_BIT", bits)):
        mesh.attributes.new(key, "FLOAT", "POINT").data.foreach_set("value", np.array(values, np.float32))
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.normals_split_custom_set(normals)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    groups: dict[str, dict[float, list[int]]] = {}
    for i, w in enumerate(weights):
        top = sorted(w.items(), key=lambda kv: -kv[1])[:4]
        total = sum(v for _, v in top)
        for bone, v in top:
            groups.setdefault(bone, {}).setdefault(round(v / total, 4), []).append(i)
    for bone, by_value in groups.items():
        g = obj.vertex_groups.new(name=bone)
        for value, ids in by_value.items():
            g.add(ids, value, "REPLACE")
    return obj


def make_armature():
    data = bpy.data.armatures.new("ARM_Zombie")
    arm = bpy.data.objects.new("ARM_Zombie", data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for name, head, parent in BONES:
        b = data.edit_bones.new(name)
        b.head = Vector(head)
        b.tail = Vector(head) + Vector((0, 0, 0.05))
        b.parent = made.get(parent)
        made[name] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def deselect():
    bpy.context.view_layer.update()
    for o in bpy.context.view_layer.objects:
        o.select_set(False)


def bake_ao(built, islands, size):
    """体ごとに、いつも出す部品だけで陰を焼く(出し入れする部品の陰が、無い時に残らないように)。"""
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    scene.cycles.device = "GPU"
    scene.cycles.samples = 40
    scene.render.bake.margin = 5
    scene.render.bake.use_clear = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("W")
    scene.world.light_settings.distance = 0.24
    res = size // 2
    img = bpy.data.images.new("AO", res, res, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.ones(res * res * 4, np.float32))
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    mat.node_tree.nodes.active = node
    done: set[str] = set()
    for module in parts.VARIANTS:
        chosen = built[module, 0]
        # 同じ島を別の体で焼き直すと陰が混ざるので、最初に出た体で焼く
        # 腕と脚の素肌は服の内側にあり、焼くと袖の外に出た所まで黒くなるので焼かない
        fresh = [p for p in chosen if p.island not in done and p.island not in ("com/armskin", "com/legskin", "com/pant62")]
        done.update(p.island for p in fresh)
        if not fresh:
            continue
        objs = []
        for tag, group in (("bake", [p for p in fresh if not getattr(p, "bit", 0)]),
                           ("near", [p for p in chosen if not getattr(p, "bit", 0) and p not in fresh])):
            if group:
                o = make_object(f"ao:{module}:{tag}", group, islands, size)
                o.data.materials.append(mat)
                objs.append((tag, o))
        deselect()
        for tag, o in objs:
            if tag == "bake":
                o.select_set(True)
                bpy.context.view_layer.objects.active = o
        if any(t == "bake" for t, _ in objs):
            bpy.ops.object.bake(type="AO")
        for _, o in objs:
            bpy.data.objects.remove(o, do_unlink=True)
    buf = np.empty(res * res * 4, np.float32)
    img.pixels.foreach_get(buf)
    return np.repeat(np.repeat(buf.reshape(res, res, 4)[::-1, :, 0], 2, 0), 2, 1)


def image_from(name, rgb, srgb):
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    buf = np.ones((h, w, 4), np.float32)
    buf[..., :3] = rgb
    img.pixels.foreach_set(buf[::-1].ravel())
    img.update()
    return img


def paint_atlas(islands, raster, size, pad):
    detail = np.full((size, size, 3), 0.8, np.float32)
    normal = np.zeros((size, size, 3), np.float32)
    normal[..., 2] = 1
    blood = np.zeros((size, size), np.float32)
    reveal = np.zeros((size, size), np.float32)
    for isl in islands.values():
        x, y, w, h = isl.rect
        sl = (slice(y - pad, y + h + pad), slice(x - pad, x + w + pad))
        p, n, m = raster["pos"][sl].copy(), raster["nrm"][sl].copy(), raster["hit"][sl].copy()
        if not m.any():
            continue
        atlas.spread([p, n], m, pad + 2)
        n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        gx, gy = np.meshgrid(np.arange(w + 2 * pad) - pad, np.arange(h + 2 * pad) - pad)
        c = base_paint.Canvas(p, n, (gx / isl.ppm + isl.lo[0]).astype(np.float32), (gy / isl.ppm + isl.lo[1]).astype(np.float32), m,
                              isl.lo, isl.hi, isl.ppm, isl.opts, sum(map(ord, isl.name)) % 9973)
        c.rough[:] = 0
        base_paint.PAINTERS[isl.paint](c)
        slope_v, slope_u = np.gradient(c.height)
        nn = np.stack((-slope_u * isl.ppm, -slope_v * isl.ppm, np.ones_like(c.height)), -1)
        cavity = np.clip((c.height - base_paint.blur(c.height, max(2, int(isl.ppm * 0.005)))) / 0.0016, -1, 1)
        c.detail *= (1 + cavity * 0.24)[..., None]
        detail[sl], blood[sl], reveal[sl] = c.detail, c.rough, c.second
        normal[sl] = nn / np.linalg.norm(nn, axis=-1, keepdims=True)
    return detail, normal, np.clip(blood, 0, 1), np.clip(reveal, 0, 1)


def encode_srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


# 確認用の色(実行時の色は zombie-palette.ts が持つ)
PREVIEW = ("#8d9285", "#4d5a62", "#3b3a33", "#43372a", "#1d1712", "#5e1a14", "#b9ac8c", "#e8d9a0", "#d0521c", "#2b241e", "#a59a85", "#c9bb98", "#6a5f3c")


def preview(a, built, islands, size, images):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1800, 900
    world = scene.world or bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.25, 0.28, 0.36, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.8
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.color = 3.4, (1.0, 0.92, 0.82)
    sun.rotation_euler = (math.radians(50), 0, math.radians(150))
    scene.collection.objects.link(sun)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 70
    scene.collection.objects.link(cam)
    scene.camera = cam

    def lin(h):
        return tuple(((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (1, 3, 5)) + (1,)

    def material(zone):
        m = bpy.data.materials.new(f"z{zone}")
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes["Principled BSDF"]

        def tex(key):
            n = nt.nodes.new("ShaderNodeTexImage")
            n.image = images[key]
            return n.outputs[0]

        def mixer(kind, fac, x, y):
            n = nt.nodes.new("ShaderNodeMix")
            n.data_type = "RGBA"
            n.blend_type = kind
            for s, v in ((n.inputs[0], fac), (n.inputs[6], x), (n.inputs[7], y)):
                if isinstance(v, bpy.types.NodeSocket):
                    nt.links.new(v, s)
                else:
                    s.default_value = v
            return n.outputs[2]

        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex("mask"), sep.inputs[0])
        base = mixer("MIX", sep.outputs[1], lin(PREVIEW[zone]), lin(PREVIEW[5 if zone == 4 else 0]))
        base = mixer("MULTIPLY", 1.0, base, mixer("MULTIPLY", 1.0, tex("color"), (base_paint.DETAIL_SCALE,) * 3 + (1,)))
        base = mixer("MIX", sep.outputs[0], base, (0.06, 0.008, 0.005, 1))
        nt.links.new(base, bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.75
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(tex("normal"), nm.inputs["Color"])
        nt.links.new(nm.outputs[0], bsdf.inputs["Normal"])
        if zone in (7, 8):
            bsdf.inputs["Emission Color"].default_value = lin(PREVIEW[zone])
            bsdf.inputs["Emission Strength"].default_value = 1.4
        return m

    mats = [material(z) for z in range(13)]
    a.preview.mkdir(parents=True, exist_ok=True)
    names = a.variants.split(",")
    for view, yaw in (("front", 0), ("three", 40)):
        objs = []
        for i, name in enumerate(names):
            chosen = [p for p in built[name, 0] if getattr(p, "bit", 0) != 2]
            o = make_object(f"pv:{name}", chosen, islands, size)
            for m in mats:
                o.data.materials.append(m)
            index = []
            for part in chosen:
                index.extend([part.zone] * len(part.faces))
            o.data.polygons.foreach_set("material_index", index)
            o.location.x = (i - (len(names) - 1) / 2) * 0.95
            o.rotation_euler.z = math.radians(-yaw)
            objs.append(o)
        dist = max(3.4, 0.95 * len(names) * 1.6)
        cam.location = Vector((0, dist, 1.0 + 0.08 * dist))
        cam.rotation_euler = (Vector((0, 0, 0.95)) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(a.preview / f"{view}.png")
        bpy.ops.render.render(write_still=True)
        log("preview", scene.render.filepath)
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)


def export(a, built, islands, size):
    arm = make_armature()
    metrics = {}
    for lod in range(3):
        objs = []
        metrics[lod] = {}
        for module in parts.VARIANTS:
            o = make_object(f"SM_{module}", built[module, lod], islands, size)
            o["module"] = module
            o.modifiers.new("ARM", "ARMATURE").object = arm
            objs.append(o)
            metrics[lod][module] = sum(len(f) - 2 for p in built[module, lod] for f in p.faces)
        deselect()
        for o in (*objs, arm):
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        path = a.work / f"zombie-pack-lod{lod}.glb"
        bpy.ops.export_scene.gltf(
            filepath=str(path), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
            export_animations=False, export_skins=True, export_materials="NONE", export_normals=True, export_tangents=False,
            export_attributes=True, export_extras=True, export_influence_nb=4, export_all_influences=False, export_def_bones=False,
        )
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)
        log(f"lod{lod}", path.stat().st_size, metrics[lod])
    return metrics


def main():
    a = args()
    a.work.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.addons.get("cycles") or bpy.ops.preferences.addon_enable(module="cycles")
    built, islands = assemble()
    size, pad = a.size, max(3, a.size // 512)
    ppm = core.pack(islands, size, pad)
    log("islands", len(islands), f"{ppm:.0f} px/m")
    seen: set[str] = set()
    sources = []
    for lod in range(3):
        fresh = [p for m in parts.VARIANTS for p in built[m, lod] if p.island not in seen]
        # 同じ島に体の違う部品を重ねて描くと模様が崩れるので、島ごとに最初の体だけを写す
        owner: dict[str, str] = {}
        for p in fresh:
            owner.setdefault(p.island, p.module)
        sources.extend(p for p in fresh if p.module == owner[p.island])
        seen.update(owner)
    raster = atlas.rasterize(sources, islands, size)
    log("raster", f"{raster['hit'].mean():.2f}")
    detail, normal, blood, reveal = paint_atlas(islands, raster, size, pad)
    log("paint")
    ao = base_paint.blur(bake_ao(built, islands, size), 1)
    log("ao")
    images = {}
    color = encode_srgb(detail * (0.62 + 0.38 * ao)[..., None] / base_paint.DETAIL_SCALE)
    for key, arr, srgb in (("color", color, True), ("normal", normal * 0.5 + 0.5, False), ("mask", np.stack((blood, reveal, ao), -1), False)):
        images[key] = image_from(key, arr, srgb)
        images[key].filepath_raw = str(a.work / f"{key}.png")
        images[key].file_format = "PNG"
        images[key].save()
    log("textures")
    if a.preview:
        preview(a, built, islands, size, images)
    if not a.no_export:
        metrics = export(a, built, islands, size)
        (a.work / "pack.json").write_text(json.dumps({
            "bones": [b[0] for b in BONES], "variants": list(parts.VARIANTS), "triangles": metrics, "pixelsPerMeter": round(ppm),
        }, indent=2))
    log("done")


main()
