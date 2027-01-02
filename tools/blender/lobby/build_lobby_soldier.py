"""ロビーに立つ兵士を1体、手前で見ても保つ細かさで作る。形と絵は敵の兵士と同じ soldier_kit から組む。

  Blender -b -P tools/blender/lobby/build_lobby_soldier.py -- --out <出力> [--kit <soldier_kit のある tools/blender>]
"""
import argparse
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
ap = argparse.ArgumentParser()
ap.add_argument('--out', type=Path, required=True)
ap.add_argument('--kit', type=Path, default=HERE.parent)
ap.add_argument('--size', type=int, default=2048)
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])

# 組み立て、陰の焼き、骨付けは敵の兵士の作り方をそのまま使う。末尾の main() だけは走らせない
SOURCE = A.kit / 'build_enemy_soldiers.py'
K = {'__name__': 'soldiers', '__file__': str(SOURCE)}
exec(compile(SOURCE.read_text().rsplit('\nmain()', 1)[0], str(SOURCE), 'exec'), K)
atlas, core, paint, parts = (K[n] for n in ('atlas', 'core', 'paint', 'parts'))

# 兜、面頬、袖、籠手、草摺、脛当、太刀は build_lobby_armor.py が別に作る
MODULES = ('body', 'mask', 'scarf', 'eyewear', 'vest', 'pouches', 'kneepads')
PALETTE = {
    'uniform': ('#24272d', '#181a1f'), 'vest': ('#1b1d20', '#26282b'), 'helmet': ('#1b1c1f', '#121316'),
    'gear': ('#212225', '#2c2c2c'), 'boot': ('#17161a', '#17161a'), 'glove': ('#1a1b1d', '#1a1b1d'),
    'head': ('#121316', '#9a765c'), 'metal': ('#45474b', '#45474b'), 'polymer': ('#17181a', '#17181a'),
    'lens': ('#07090c', '#07090c'), 'pad': ('#15161a', '#15161a'), 'patch': ('#1c1d1f', '#8f8a7c'),
    'strap': ('#1d1d1f', '#1d1d1f'), 'cloth': ('#7d1c13', '#4f120d'),
    # 自分の兵士には敵味方の目印を付けない
    'accent': ('#1f2022', '#26272a'), 'light': ('#101114', '#101114'),
}


def linear(code: str) -> np.ndarray:
    c = np.array([int(code[i:i + 2], 16) / 255 for i in (1, 3, 5)])
    return ((c + 0.055) / 1.055) ** 2.4


def main() -> None:
    A.out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.addons.get('cycles') or bpy.ops.preferences.addon_enable(module='cycles')
    size, pad, zones = A.size, 4, K['ZONES']
    parts.VARIANTS = {'hero': MODULES}
    islands, built = {}, {}
    for module in MODULES:
        k = core.Kit(0, islands)
        parts.build(k, module)
        built[module, 0] = k.parts
    chosen = [p for m in MODULES for p in built[m, 0]]
    ppm = core.pack(islands, size, pad)
    raster = atlas.rasterize(chosen, islands, size)
    art = atlas.paint_atlas(islands, raster, size, pad)
    ao = paint.blur(K['bake_ao'](built, islands, size), 1)

    # 色は部位ごとに決まるので、部位の番号を絵に写してから塗る
    zone = zone_map(islands, size, pad)
    low = np.array([linear(PALETTE[z][0]) for z in zones])
    high = np.array([linear(PALETTE[z][1]) for z in zones])
    second = art['second'][..., None]
    color = (low[zone] * (1 - second) + high[zone] * second) * art['detail'] * (0.45 + 0.55 * ao)[..., None]
    metal = (zone == zones.index('metal')) * 0.6
    orm = np.stack((ao, art['rough'], metal), -1)
    normal = art['normal'] * 0.5 + 0.5
    # glTF の法線は緑が上向き
    normal[..., 1] = 1 - normal[..., 1]
    for name, arr, srgb in (('color', K['encode_srgb'](color), True), ('normal', normal, False), ('orm', orm, False)):
        img = K['image_from'](name, arr, srgb)
        img.filepath_raw = str(A.out / f'soldier-{name}.png')
        img.file_format = 'PNG'
        img.save()

    arm = K['make_armature']()
    o = K['make_object']('soldier', chosen, islands, size)
    o.data.attributes.remove(o.data.attributes['_ZONE'])
    mod = o.modifiers.new('ARM', 'ARMATURE')
    mod.object = arm
    K['deselect']()
    o.select_set(True)
    arm.select_set(True)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.export_scene.gltf(
        filepath=str(A.out / 'soldier-raw.glb'), export_format='GLB', use_selection=True, export_yup=True,
        export_apply=False, export_animations=False, export_skins=True, export_materials='NONE', export_normals=True,
        export_tangents=False, export_attributes=False, export_influence_nb=4, export_all_influences=False, export_def_bones=False,
    )
    print('SOLDIER', sum(len(f) - 2 for p in chosen for f in p.faces), 'tris', round(ppm), 'px/m', flush=True)


def zone_map(islands, size: int, pad: int) -> np.ndarray:
    """島(UVのまとまり)の四角に部位の番号を塗る。余白まで塗るので縁に他の色がにじまない"""
    out = np.zeros((size, size), np.int32)
    for isl in islands.values():
        x, y, w, h = isl.rect
        out[y - pad:y + h + pad, x - pad:x + w + pad] = isl.zone
    return out


main()
