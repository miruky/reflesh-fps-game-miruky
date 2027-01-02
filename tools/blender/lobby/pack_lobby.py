"""焼いた EXR を、画面側が読む絵にまとめる。

  Blender -b -P tools/blender/lobby/pack_lobby.py -- --bake <焼いた出力> --src <Poly Haven の素材フォルダ> --out <PNG の出力>

props-all  = 冷+暖を足した小物の絵(PROPS_RANGE で割って sRGB)
props-ratio= そのうち冷たい光の割合(小さい絵で足りる)
light-cold / light-warm = 壁と床に掛ける光(LIGHT_RANGE で割って sRGB)
tile-*     = 並べる絵。床は alpha に粗さ
"""
import argparse
import os
import sys

import bpy
import numpy as np

ap = argparse.ArgumentParser()
ap.add_argument('--bake', required=True)
ap.add_argument('--src', required=True)
ap.add_argument('--out', required=True)
A = ap.parse_args(sys.argv[sys.argv.index('--') + 1:])
os.makedirs(A.out, exist_ok=True)
PROPS_RANGE, LIGHT_RANGE = 1.2, 6.0  # src/render/lobby/lobby-shaders.ts と同じ値


def read(path, data=False):
    im = bpy.data.images.load(path)
    if data:
        im.colorspace_settings.name = 'Non-Color'
    w, h = im.size
    buf = np.empty(w * h * 4, np.float32)
    im.pixels.foreach_get(buf)
    bpy.data.images.remove(im)
    return buf.reshape(h, w, 4)


def write(name, rgba):
    h, w = rgba.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=True)
    im.colorspace_settings.name = 'Non-Color'
    im.alpha_mode = 'CHANNEL_PACKED'
    im.pixels.foreach_set(np.clip(rgba, 0, 1).astype(np.float32).ravel())
    im.filepath_raw = f'{A.out}/{name}.png'
    im.file_format = 'PNG'
    im.save()
    bpy.data.images.remove(im)


def srgb(x):
    x = np.clip(x, 0, 1)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055)


def linear(x):
    return np.where(x <= 0.04045, x / 12.92, np.power((x + 0.055) / 1.055, 2.4))


def smooth(a, strength):
    """光の細かい粒を均す。輪郭(明るさの段)は残す"""
    out = a.copy()
    for _ in range(strength):
        base = np.log(out + 1e-3)
        acc, tot = out.copy(), np.ones_like(out[..., :1])
        for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0), (1, 1), (-1, -1), (1, -1), (-1, 1)):
            n = np.roll(out, (dy, dx), (0, 1))
            d = np.abs(np.roll(base, (dy, dx), (0, 1)) - base).mean(-1, keepdims=True)
            w = np.exp(-d * 9)
            acc += n * w
            tot += w
        out = acc / tot
    return out


def half(a):
    return (a[::2, ::2] + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4


cold, warm = read(f'{A.bake}/props-cold.exr'), read(f'{A.bake}/props-warm.exr')
cold[..., :3] = smooth(cold[..., :3], 1)
warm[..., :3] = smooth(warm[..., :3], 1)
total = cold[..., :3] + warm[..., :3]
print('props p50/p90/p99/max', [round(float(np.percentile(total[::8, ::8], p)), 3) for p in (50, 90, 99, 99.9)])
one = np.ones_like(total[..., :1])
write('props-all', np.concatenate([srgb(total / PROPS_RANGE), one], -1))
c2, t2 = half(half(cold[..., :3])), half(half(total))
write('props-ratio', np.concatenate([c2 / np.maximum(t2, 1e-4), np.ones_like(c2[..., :1])], -1))
for layer in ('cold', 'warm'):
    a = smooth(read(f'{A.bake}/light-{layer}.exr')[..., :3], 4)
    print('light', layer, [round(float(np.percentile(a[::8, ::8], p)), 3) for p in (50, 90, 99, 99.9)])
    write(f'light-{layer}', np.concatenate([srgb(a / LIGHT_RANGE), np.ones_like(a[..., :1])], -1))


def tile(name, tex, sat, tint, size, relief=0.0, rough=False):
    d = linear(read(f'{A.src}/textures/{tex}/{tex}_Diffuse.jpg', True)[..., :3])
    lum = d @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    d = (lum[..., None] * (1 - sat) + d * sat) * np.array(tint, np.float32)
    if relief:
        # 明かりを計算しない壁に、波板の起伏を先に描いておく
        n = read(f'{A.src}/textures/{tex}/{tex}_nor_gl.jpg', True)[..., :3] * 2 - 1
        d *= np.clip(1 + (n[..., :1] * 0.75 + n[..., 1:2] * 0.35) * relief, 0.15, 2.2)
    ao = f'{A.src}/textures/{tex}/{tex}_AO.jpg'
    if os.path.exists(ao):
        d *= read(ao, True)[..., :1] ** 1.3
    a = np.ones_like(d[..., :1])
    if rough:
        a = read(f'{A.src}/textures/{tex}/{tex}_Rough.jpg', True)[..., :1]
        lo, hi = np.percentile(a, 2), np.percentile(a, 98)
        a = np.clip((a - lo) / (hi - lo), 0.02, 1)
    out = np.concatenate([d, a], -1)
    while out.shape[0] > size:
        out = half(out)
    out[..., :3] = srgb(out[..., :3])
    write(name, out)


tile('tile-floor', 'concrete_floor_worn_001', 0.5, (0.62, 0.62, 0.64), 2048, 0.5, True)
tile('tile-wall', 'corrugated_iron_02', 0.6, (0.9, 0.95, 1.0), 1024, 0.9)
tile('tile-kick', 'concrete_wall_007', 0.3, (0.55, 0.56, 0.58), 512, 0.6)
tile('tile-door', 'box_profile_metal_sheet', 0.0, (1.7, 1.9, 2.0), 1024, 0.9)
print('PACKED', flush=True)
