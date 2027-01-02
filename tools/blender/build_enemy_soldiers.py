"""兵士の3Dモデルと絵を作る。

  blender --background --python tools/blender/build_enemy_soldiers.py -- [--preview DIR] [--size 2048] [--no-export]

形と絵は soldier_kit/ が numpy だけで組み立て、ここでは Blender で次の3つをする。
  1. 組み上げた兵士の中で陰(AO)を焼く
  2. 骨と効き方を付けて glTF に書き出す(部品ごとに1つのメッシュ。兵種は manifest の組み合わせで決まる)
  3. 確認用の絵を描く(--preview)
仕上げの圧縮は tools/blender/finish-soldiers.mjs がする。
"""

from __future__ import annotations

import argparse
import importlib
import json
import math
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parents[1]
sys.path.insert(0, str(HERE))
from soldier_kit import atlas, core, paint, parts  # noqa: E402

for module in (core, paint, parts, atlas):
    importlib.reload(module)

OUTPUT = PROJECT / "public/assets/aaa/enemies"
WORK = HERE / "work/soldiers"
PALETTE = json.loads((PROJECT / "src/render/soldier-palette.json").read_text())
ZONES = PALETTE["zones"]


def args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--size", type=int, default=2048)
    p.add_argument("--preview", type=Path)
    p.add_argument("--variants", default=",".join(parts.VARIANTS))
    p.add_argument("--sides", default="enemy")
    p.add_argument("--views", default="front,back")
    p.add_argument("--lod", type=int, default=0)
    p.add_argument("--no-export", action="store_true")
    p.add_argument("--no-ao", action="store_true")
    p.add_argument("--clay", action="store_true")
    p.add_argument("--work", type=Path, default=WORK)
    p.add_argument("--aside", action="store_true")
    p.add_argument("--gap", type=float, default=1.35)
    p.add_argument("--res", type=lambda s: tuple(int(x) for x in s.split("x")), default=(1500, 1000))
    return p.parse_args(argv)


def log(*a) -> None:
    print(f"[soldier {time.perf_counter() - T0:6.1f}s]", *a, flush=True)


T0 = time.perf_counter()


def assemble() -> tuple[dict[tuple[str, int], list[core.Part]], dict[str, core.Island]]:
    islands: dict[str, core.Island] = {}
    built: dict[tuple[str, int], list[core.Part]] = {}
    for lod in range(3):
        for module in parts.MODULES:
            k = core.Kit(lod, islands)
            parts.build(k, module)
            built[module, lod] = k.parts
    return built, islands


def make_object(name: str, chosen: list[core.Part], islands: dict[str, core.Island], size: int) -> bpy.types.Object:
    verts, faces, uvs, zones, normals, weights = [], [], [], [], [], []
    for part in chosen:
        base = len(verts)
        verts.extend(part.verts.tolist())
        zones.extend([part.zone] * len(part.verts))
        weights.extend(part.weights)
        isl = islands[part.island]
        for face, uv, ns in zip(part.faces, part.uvs, atlas.corner_normals(part)):
            faces.append([base + i for i in face])
            # Blender は絵の下を v=0 とする
            uvs.extend((u, 1 - v) for u, v in (atlas.atlas_uv(isl, c, size) for c in uv))
            normals.extend(ns.tolist())
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    layer = mesh.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", np.array(uvs, np.float32).ravel())
    attr = mesh.attributes.new("_ZONE", "FLOAT", "POINT")
    attr.data.foreach_set("value", np.array(zones, np.float32))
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


def make_armature() -> bpy.types.Object:
    data = bpy.data.armatures.new("ARM_Soldier")
    arm = bpy.data.objects.new("ARM_Soldier", data)
    bpy.context.scene.collection.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for name, head, parent in parts.BONES:
        b = data.edit_bones.new(name)
        b.head = Vector(head)
        b.tail = Vector(head) + Vector((0, 0, 0.05))  # 向きは使わない。位置だけを渡す
        b.parent = made.get(parent)
        made[name] = b
    bpy.ops.object.mode_set(mode="OBJECT")
    return arm


def image_from(name: str, rgb: np.ndarray, srgb: bool) -> bpy.types.Image:
    h, w = rgb.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = "sRGB" if srgb else "Non-Color"
    buf = np.ones((h, w, 4), np.float32)
    buf[..., :3] = rgb
    img.pixels.foreach_set(buf[::-1].ravel())
    img.update()
    return img


def encode_srgb(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def deselect() -> None:
    bpy.context.view_layer.update()
    for o in bpy.context.view_layer.objects:
        if o is not None:
            o.select_set(False)


def bake_ao(built, islands, size: int) -> np.ndarray:
    """兵種ごとに組み上げた姿で、部品の陰を焼く。

    胸当てや膝当ての下の体は、それを着けない兵種では表に出る。全部着けた陰だけだと
    そこが黒く残るので、どの兵種でも隣にある部品だけで焼いた陰も作り、濃さに下限を付ける。
    """
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "METAL"
    scene.cycles.device = "GPU"
    scene.cycles.samples = 48
    scene.render.bake.margin = 6
    scene.render.bake.use_clear = False
    if scene.world is None:
        scene.world = bpy.data.worlds.new("W")
    scene.world.light_settings.distance = 0.28
    full: list[tuple[list[str], list[str]]] = []
    done: set[str] = set()
    for modules in parts.VARIANTS.values():
        body = [m for m in modules if not m.startswith("gun_")]
        for group in (body, [m for m in modules if m.startswith("gun_")]):
            full.append((group, [m for m in group if m not in done]))
            done.update(group)
    alone = []
    for m in sorted(done):
        shared = set.intersection(*(set(v) for v in parts.VARIANTS.values() if m in v))
        alone.append(([k for k in shared if k.startswith("gun_") == m.startswith("gun_")], [m]))
    return np.maximum(bake_groups(built, islands, size, full), bake_groups(built, islands, size, alone) * 0.66)


def bake_groups(built, islands, size: int, groups: list[tuple[list[str], list[str]]]) -> np.ndarray:
    """groups は (一緒に置く部品, そのうち焼く部品) の並び"""
    res = size // 2
    img = bpy.data.images.new("AO", res, res, alpha=False, float_buffer=True)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(np.ones(res * res * 4, np.float32))
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = img
    mat.node_tree.nodes.active = node
    for group, fresh in groups:
        if not fresh:
            continue
        objs = {}
        for m in group:
            objs[m] = make_object(f"ao:{m}", built[m, 0], islands, size)
            objs[m].data.materials.append(mat)
        deselect()
        for m in fresh:
            objs[m].select_set(True)
        bpy.context.view_layer.objects.active = objs[fresh[0]]
        bpy.ops.object.bake(type="AO")
        for o in objs.values():
            bpy.data.objects.remove(o, do_unlink=True)
    buf = np.empty(res * res * 4, np.float32)
    img.pixels.foreach_get(buf)
    ao = buf.reshape(res, res, 4)[::-1, :, 0]
    return np.repeat(np.repeat(ao, 2, 0), 2, 1)


def preview(a, built, islands, size: int, images: dict[str, bpy.types.Image]) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = a.res
    scene.view_settings.view_transform = "AgX"
    world = scene.world or bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.70, 0.80, 1)
    world.node_tree.nodes["Background"].inputs[1].default_value = 0.75
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy, sun.data.angle = 3.6, 0.03
    sun.data.color = (1.0, 0.94, 0.85)
    scene.collection.objects.link(sun)
    floor = bpy.data.meshes.new("floor")
    floor.from_pydata([(-20, -20, 0), (20, -20, 0), (20, 20, 0), (-20, 20, 0)], [], [(0, 1, 2, 3)])
    fo = bpy.data.objects.new("floor", floor)
    fm = bpy.data.materials.new("floor")
    fm.use_nodes = True
    fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.20, 0.20, 0.19, 1)
    fm.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    floor.materials.append(fm)
    scene.collection.objects.link(fo)
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.lens = 70
    scene.collection.objects.link(cam)
    scene.camera = cam

    def material(side: str, variant: str, zone: str) -> bpy.types.Material:
        pal = PALETTE["sides"][side]
        team = {"enemy": "#c84b3c", "ally": "#3f7fd4"}.get(side, "#cc0a1a")
        if zone in ("accent", "light"):
            pair = [team, "#e8e4d8" if zone == "accent" else team]
        else:
            pair = pal["variants"].get(variant, {}).get(zone) or pal["base"][zone]
        m = bpy.data.materials.new(f"{side}:{variant}:{zone}")
        m.use_nodes = True
        nt = m.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        lin = [tuple(((int(h[i:i + 2], 16) / 255 + 0.055) / 1.055) ** 2.4 for i in (1, 3, 5)) + (1,) for h in pair]
        if a.clay:
            bsdf.inputs["Base Color"].default_value = (0.5, 0.5, 0.5, 1) if zone != "lens" else (0.05, 0.05, 0.06, 1)
            return m

        def tex(key: str):
            n = nt.nodes.new("ShaderNodeTexImage")
            n.image = images[key]
            return n.outputs[0]

        def mixer(kind: str, fac, x, y):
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
        base = mixer("MIX", sep.outputs[1], lin[0], lin[1])
        scaled = mixer("MULTIPLY", 1.0, tex("color"), (paint.DETAIL_SCALE,) * 3 + (1,))
        nt.links.new(mixer("MULTIPLY", 1.0, base, scaled), bsdf.inputs["Base Color"])
        nt.links.new(sep.outputs[0], bsdf.inputs["Roughness"])
        bsdf.inputs["Metallic"].default_value = {"metal": 0.55}.get(zone, 0.0)
        flip = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(tex("normal"), flip.inputs[0])
        join = nt.nodes.new("ShaderNodeCombineColor")
        nt.links.new(flip.outputs[0], join.inputs[0])
        inv = nt.nodes.new("ShaderNodeMath")
        inv.operation = "SUBTRACT"
        inv.inputs[0].default_value = 1
        nt.links.new(flip.outputs[1], inv.inputs[1])
        nt.links.new(inv.outputs[0], join.inputs[1])
        nt.links.new(flip.outputs[2], join.inputs[2])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(join.outputs[0], nm.inputs["Color"])
        nt.links.new(nm.outputs[0], bsdf.inputs["Normal"])
        if zone == "light":
            bsdf.inputs["Emission Color"].default_value = lin[0]
            bsdf.inputs["Emission Strength"].default_value = 4
        return m

    a.preview.mkdir(parents=True, exist_ok=True)
    variants = a.variants.split(",")
    for side in a.sides.split(","):
        objs = []
        gap = a.gap
        for i, variant in enumerate(variants):
            chosen = [p for m in parts.VARIANTS[variant] for p in built[m, a.lod]]
            o = make_object(f"pv:{variant}", chosen, islands, size)
            for z in ZONES:
                o.data.materials.append(material(side, variant, z))
            if a.aside:
                group = o.vertex_groups["weapon"].index
                extra = o.vertex_groups["magazine"].index if "magazine" in o.vertex_groups else -1
                for v in o.data.vertices:
                    if any(g.group in (group, extra) for g in v.groups):
                        v.co = Vector((v.co.y - 0.42, 0.30, v.co.z - 0.62))
            index = []
            for part in chosen:
                index.extend([part.zone] * len(part.faces))
            o.data.polygons.foreach_set("material_index", index)
            o.location.x = (i - (len(variants) - 1) / 2) * gap
            objs.append(o)
            log(variant, "tris", sum(len(f) - 2 for p in chosen for f in p.faces))
        width = gap * len(variants)
        for view in a.views.split(","):
            name, _, zoom = view.partition("@")
            yaw = {"front": 0, "back": 180, "side": 90, "left": -90, "three": 35, "rear": 145}[name]
            for o in objs:
                o.rotation_euler.z = math.radians(-yaw)
            target = Vector((0, 0, 0.93))
            dist = max(3.6, width * 1.95)
            if zoom:
                z, d, x = (float(t) for t in (zoom.split(":") + ["0"])[:3])
                target, dist = Vector((x, 0, z)), d
            cam.location = target + Vector((0.0, dist, 0.10 * dist))
            cam.rotation_euler = (target - cam.location).to_track_quat("-Z", "Y").to_euler()
            sun.rotation_euler = (math.radians(50), 0, math.radians(150))
            scene.render.filepath = str(a.preview / f"{side}-{name}{'-' + zoom.replace(':', '_') if zoom else ''}-lod{a.lod}.png")
            bpy.ops.render.render(write_still=True)
            log("preview", scene.render.filepath)
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)


def export(a, built, islands, size: int) -> dict:
    arm = make_armature()
    metrics = {}
    for lod in range(3):
        objs, tris = [], {}
        for module in parts.MODULES:
            o = make_object(f"SM_{module}", built[module, lod], islands, size)
            o["module"] = module
            mod = o.modifiers.new("ARM", "ARMATURE")
            mod.object = arm
            objs.append(o)
            tris[module] = sum(len(f) - 2 for p in built[module, lod] for f in p.faces)
        deselect()
        for o in (*objs, arm):
            o.select_set(True)
        bpy.context.view_layer.objects.active = arm
        path = a.work / f"soldier-pack-lod{lod}.glb"
        bpy.ops.export_scene.gltf(
            filepath=str(path), export_format="GLB", use_selection=True, export_yup=True, export_apply=False,
            export_animations=False, export_skins=True, export_materials="NONE", export_normals=True, export_tangents=False,
            export_attributes=True, export_extras=True, export_influence_nb=4, export_all_influences=False, export_def_bones=False,
        )
        for o in objs:
            bpy.data.objects.remove(o, do_unlink=True)
        metrics[lod] = {v: sum(tris[m] for m in mods) for v, mods in parts.VARIANTS.items()}
        log(f"lod{lod}", path.stat().st_size, metrics[lod])
    return metrics


def skeleton() -> dict:
    """動きを作る側(soldier-rig.ts)が使う寸法。座標は glTF(右 +X、上 +Y、前 -Z)。"""
    def to(v) -> list[float]:
        return [round(float(v[0]), 5), round(float(v[2]), 5), round(-float(v[1]), 5)]

    return {
        "bones": [{"name": n, "parent": p, "at": to(h)} for n, h, p in parts.BONES],
        "handRight": {"finger": to(parts.HAND_D), "palm": to(parts.HAND_N), "thumb": to(parts.HAND_T)},
        "gripInHand": list(parts.GRIP_IN_HAND),
    }


def main() -> None:
    a = args()
    a.work.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.addons.get("cycles") or bpy.ops.preferences.addon_enable(module="cycles")
    built, islands = assemble()
    size, pad = a.size, max(3, a.size // 512)
    ppm = core.pack(islands, size, pad)
    log("islands", len(islands), f"{ppm:.0f} px/m")
    images: dict[str, bpy.types.Image] = {}
    if not a.clay:
        seen: set[str] = set()
        sources = []
        for lod in range(3):
            fresh = [p for m in parts.MODULES for p in built[m, lod] if p.island not in seen]
            sources.extend(fresh)
            seen.update(p.island for p in fresh)
        raster = atlas.rasterize(sources, islands, size)
        log("raster", f"{raster['hit'].mean():.2f}")
        art = atlas.paint_atlas(islands, raster, size, pad)
        log("paint")
        ao = np.ones((size, size), np.float32) if a.no_ao else paint.blur(bake_ao(built, islands, size), 1)
        log("ao")
        detail = art["detail"] * (0.45 + 0.55 * ao)[..., None]
        color = encode_srgb(detail / paint.DETAIL_SCALE)
        normal = art["normal"] * 0.5 + 0.5
        # 輝度は緑がいちばん細かく残る。くっきり要る迷彩の型を緑に置く
        mask = np.stack((art["rough"], art["second"], ao), -1)
        for key, arr, srgb in (("color", color, True), ("normal", normal, False), ("mask", mask, False)):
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
            "bones": [b[0] for b in parts.BONES], "variants": {k: list(v) for k, v in parts.VARIANTS.items()},
            "triangles": metrics, "pixelsPerMeter": round(ppm),
        }, indent=2))
        (a.work / "skeleton.json").write_text(json.dumps(skeleton(), indent=1))
    log("done")


main()
