"""小物アトラスの割り付け。Blender 側(build_world_props.py)と画像側(pack_textures.py)が同じ表を読む。

1層は512px。種類は3つ。
  tile    繰り返し模様。metres は1回ぶんの長さ
  unique  Poly Haven のモデル専用の絵(UV 0..1)
  quad    256px の専用の絵を4つ詰めた層
gray=True の層は無彩色に直してあり、頂点の色で塗り分ける(錆などの色つきの所は塗らない)。
"""

TILES = [
    # name, source, metres, options
    ('wood', 'brown_planks_09', 1.2, {}),
    ('woodDark', 'wood_planks_grey', 1.2, {'rot': 1, 'mean': 0.36}),
    ('timber', 'rough_wood', 0.9, {'rot': 1}),
    ('plankPaint', 'distressed_painted_planks', 1.6, {'rot': 1, 'gray': True, 'keep': 0.3}),
    ('paint', 'green_metal_rust', 1.6, {'gray': True, 'keep': 0.16, 'metal': 0.0}),
    ('rust', 'rust_coarse_01', 1.6, {'metal': 0.35}),
    ('corr', 'container_side', 2.6, {'gray': True, 'keep': 9}),
    ('corrRust', 'worn_corrugated_iron', 1.6, {'metal': 0.5}),
    ('concrete', 'concrete_wall_008', 2.4, {'sat': 0.35, 'mean': 0.62}),
    ('concreteOld', 'concrete_wall_006', 2.4, {'sat': 0.6, 'mean': 0.46, 'flat': 0.5}),
    ('rock', 'rock_boulder_dry', 2.0, {'sat': 0.5, 'mean': 0.55, 'flat': 0.6}),
    ('masonry', 'japanese_stone_wall', 2.0, {'mean': 0.5, 'flat': 0.6}),
    ('sandstone', 'japanese_stone_wall', 2.6, {'mean': 0.5, 'tint': (1.13, 1.02, 0.86), 'flip': True, 'flat': 0.7}),
    ('brick', 'red_brick_03', 1.5, {}),
    ('plaster', 'clay_plaster', 2.5, {'sat': 0.15, 'mean': 0.64, 'flat': 0.7}),
    ('burlap', 'hessian_230', 0.5, {}),
    ('canvas', 'rough_linen', 0.9, {'gray': True, 'keep': 9, 'mean': 0.62}),
    ('barkPine', 'pine_bark', 1.0, {}),
    ('barkSmooth', 'sakura_bark', 1.0, {'mean': 0.4, 'tint': (0.93, 1.0, 1.02)}),
    ('tread', 'metal_plate', 1.2, {'sat': 0.25, 'mean': 0.4, 'metal': 0.6}),
    ('shutter', 'painted_metal_shutter', 1.4, {'gray': True, 'keep': 9, 'mean': 0.62, 'metal': 0.2}),
    ('plywood', 'plywood', 2.4, {}),
    ('rubber', None, 1.0, {}),
    ('soil', 'leaves_forest_ground', 1.5, {}),
    ('metal', None, 1.5, {}),
    ('cardboard', None, 1.0, {}),
    ('glass', None, 1.0, {}),
]

DRAWN = ['posters', 'boards', 'tech', 'cloth']

UNIQUES = [
    # name, model, 絵の名前に含まれる語, options
    ('barrel', 'barrel_03', '', {'gray': True, 'keep': 9, 'mean': 0.5}),
    ('wineBarrel', 'wine_barrel_01', '', {}),
    ('substation', 'utility_box_02', '', {}),
    ('generator', 'portable_generator', '', {}),
    ('aircon', 'exterior_aircon_unit', 'unit_01', {}),
    ('coveredCar', 'covered_car', '', {}),
    ('streetLamp', 'street_lamp_01', '', {}),
    ('bench', 'painted_wooden_bench', '', {}),
    ('milCrate', 'old_military_crate', '', {}),
    ('jersey', 'concrete_road_barrier', '', {}),
    ('stump', 'tree_stump_01', '', {}),
    ('crateHero', 'wooden_crate_02', '', {}),
]

QUADS = [
    ('quadA', [('tyre', 'old_tyre', '', {}), ('trashCan', 'metal_trash_can', 'can_diff', {}), ('potClay', 'planter_pot_clay', '', {}), ('basket', 'wicker_basket_01', '', {})]),
    ('quadB', [('bucket', 'wooden_bucket_01', '', {}), ('cement', 'cement_bag', '', {}), ('trashBag', 'trashbag', '', {}), ('jerry', 'metal_jerrycan_green', '', {})]),
    ('quadC', [('toolbox', 'metal_toolbox', '', {}), ('propane', 'propane_tank', '', {}), ('extinguisher', 'korean_fire_extinguisher_01', 'body', {}), ('hydrant', 'fire_hydrant', '', {})]),
    ('quadD', [('andon', 'wooden_lantern_01', '', {}), ('lifebuoy', 'lifebuoy', '', {}), ('vase', 'ceramic_vase_02', '', {}), ('catStatue', 'concrete_cat_statue', '', {})]),
    ('quadE', [('plasticCrate', 'plastic_crate_02', '', {'gray': True, 'keep': 9, 'mean': 0.6}), ('suitcase', 'vintage_suitcase', '', {'gray': True, 'keep': 9, 'mean': 0.45}), ('can', 'can_rusted', '', {}), ('oilCan', 'Barrel_01', '', {})]),
]

LAYERS = [t[0] for t in TILES] + DRAWN + [u[0] for u in UNIQUES] + [q[0] for q in QUADS]
METRES = [t[2] for t in TILES] + [1.0] * (len(LAYERS) - len(TILES))
assert len(LAYERS) == 48, len(LAYERS)
INDEX = {n: i for i, n in enumerate(LAYERS)}

# 1つの絵の中の場所(px、左上から x, y, w, h)
DRAWN_RECTS = {
    'posters': {
        'festival': (0, 0, 128, 180), 'missing': (128, 0, 128, 180), 'travel': (256, 0, 128, 180), 'recruit': (384, 0, 128, 180),
        'film': (0, 180, 128, 180), 'notice': (128, 180, 128, 180), 'safety': (256, 180, 128, 180), 'beer': (384, 180, 128, 180),
        'tornA': (0, 360, 128, 152), 'tornB': (128, 360, 128, 152), 'menu': (256, 360, 256, 76), 'map': (256, 436, 128, 76), 'paper': (384, 436, 128, 76),
    },
    'boards': {
        'onsen': (0, 0, 512, 96), 'shokudo': (0, 96, 512, 96), 'soko': (0, 192, 512, 96),
        'ramen': (0, 288, 80, 224), 'yakitori': (80, 288, 80, 224), 'kusuri': (160, 288, 80, 224), 'sake': (240, 288, 80, 224),
        'arrowL': (320, 288, 192, 60), 'gate': (320, 348, 192, 60), 'exit': (320, 408, 96, 52), 'parking': (416, 408, 96, 52), 'roadA': (320, 460, 192, 52),
    },
    'tech': {
        'hazard': (0, 0, 512, 48), 'vending': (0, 48, 132, 336), 'fan': (132, 48, 128, 128), 'louver': (260, 48, 128, 128), 'gauges': (388, 48, 124, 128),
        'headlight': (132, 176, 64, 64), 'taillight': (196, 176, 64, 64), 'plate': (260, 176, 96, 48), 'plateB': (356, 176, 96, 48), 'grilleCar': (260, 224, 192, 48),
        'stencilA': (132, 272, 190, 56), 'stencilB': (322, 272, 190, 56), 'highVolt': (452, 176, 60, 60), 'biohazard': (132, 328, 60, 56), 'fragile': (192, 328, 130, 56), 'numbers': (322, 328, 190, 56),
        'keypad': (0, 384, 64, 128), 'screen': (64, 384, 128, 80), 'uld': (192, 384, 128, 128), 'net': (320, 384, 192, 128), 'tagRed': (64, 464, 128, 48),
    },
    'cloth': {
        'chochinRed': (0, 0, 128, 192), 'chochinWhite': (128, 0, 128, 192), 'noborA': (256, 0, 64, 256), 'noborB': (320, 0, 64, 256), 'noborC': (384, 0, 64, 256), 'noborD': (448, 0, 64, 256),
        'norenBlue': (0, 192, 256, 128), 'norenRed': (256, 256, 256, 128), 'norenIndigo': (0, 320, 256, 128), 'awning': (256, 384, 256, 128), 'banner': (0, 448, 256, 64),
    },
}


def rect_uv(layer, name):
    """u0, v0, u1, v1(vは上向き)"""
    x, y, w, h = DRAWN_RECTS[layer][name]
    e = 1.0
    return ((x + e) / 512, 1 - (y + h - e) / 512, (x + w - e) / 512, 1 - (y + e) / 512)


def quad_slot(name):
    """小さい絵の (層, u0, v0, 大きさ)"""
    for q, items in QUADS:
        for i, it in enumerate(items):
            if it[0] == name:
                return q, (i % 2) * 0.5, 0.5 - (i // 2) * 0.5, 0.5
    raise KeyError(name)
