"""葉の板の絵16枚を 2048px 1枚に並べる。写した物(leaf_cards.py)と、描いた物(竹、桜、椰子、稲、蔦、小枝)。

  python3 pack_leaves.py <写した物の置き場> <出力先>
"""
import math
import os
import random
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

SRC, OUT = sys.argv[1:3]
S = 512
TILES = ['fir', 'pine', 'broad', 'bush', 'maple', 'sakura', 'bamboo', 'fern', 'azalea', 'flowers', 'grass', 'dry', 'reed', 'hedge', 'palm', 'ivy']
rnd = random.Random(20)
nrnd = np.random.default_rng(20)


def load(name):
    return np.asarray(Image.open(os.path.join(SRC, name + '.png')).convert('RGBA')).astype(np.float32) / 255


def crop(im, pad=4):
    ys, xs = np.nonzero(im[..., 3] > .1)
    return im[max(0, ys.min() - pad):ys.max() + pad, max(0, xs.min() - pad):xs.max() + pad]


def fit(im, w, h):
    pre = im.copy()
    pre[..., :3] *= pre[..., 3:]
    r = cv2.resize(pre, (w, h), interpolation=cv2.INTER_AREA)
    a = np.maximum(r[..., 3:], 1e-4)
    r[..., :3] = np.where(r[..., 3:] > 1e-3, r[..., :3] / a, 0)
    return r


def blank():
    return np.zeros((S, S, 4), np.float32)


def over(dst, im, x, y):
    """左上 (x, y) に重ねる"""
    h, w = im.shape[:2]
    x0, y0, x1, y1 = max(0, x), max(0, y), min(S, x + w), min(S, y + h)
    if x1 <= x0 or y1 <= y0:
        return
    s = im[y0 - y:y1 - y, x0 - x:x1 - x]
    d = dst[y0:y1, x0:x1]
    a = s[..., 3:]
    d[..., :3] = np.where(a + d[..., 3:] > 1e-4, (s[..., :3] * a + d[..., :3] * d[..., 3:] * (1 - a)) / np.maximum(a + d[..., 3:] * (1 - a), 1e-4), 0)
    d[..., 3:] = a + d[..., 3:] * (1 - a)


def lum(c):
    return c @ np.array([.3, .59, .11], np.float32)


def recolor(im, dark, light, mix=1.0, lo=.05, hi=.5):
    """明るさだけ残して、暗い色から明るい色へ塗り直す"""
    t = np.clip((lum(im[..., :3]) - lo) / (hi - lo), 0, 1)[..., None]
    c = np.array(dark, np.float32) * (1 - t) + np.array(light, np.float32) * t
    o = im.copy()
    o[..., :3] = im[..., :3] * (1 - mix) + c * mix
    return o


def draw_shapes(fn, scale=3):
    im = Image.new('RGBA', (S * scale, S * scale), (0, 0, 0, 0))
    fn(ImageDraw.Draw(im), scale, im)
    return np.asarray(im.resize((S, S), Image.LANCZOS)).astype(np.float32) / 255


def leaf_poly(x, y, ang, length, width, curl=0.0, tip=.62):
    pts = []
    n = 8
    for side in (1, -1):
        rng = range(n + 1) if side == 1 else range(n, -1, -1)
        for i in rng:
            t = i / n
            w = width * math.sin(math.pi * t ** tip) * .5
            a = ang + curl * t
            cx, cy = x + math.cos(a) * length * t, y + math.sin(a) * length * t
            pts.append((cx - math.sin(a) * w * side, cy + math.cos(a) * w * side))
    return pts


def vary(rgb, k=.16):
    f = 1 + (rnd.random() - .5) * 2 * k
    g = 1 + (rnd.random() - .5) * k
    return tuple(int(max(0, min(255, c * f * (g if i == 0 else 1)))) for i, c in enumerate(rgb)) + (255,)


def bamboo(d, k, im):
    for _ in range(30):
        x, y = rnd.uniform(70, 442), rnd.uniform(20, 300)
        ang = math.pi / 2 + rnd.uniform(-1.0, 1.0)
        L = rnd.uniform(60, 140)
        ex, ey = x + math.cos(ang) * L, y + math.sin(ang) * L
        d.line([(x * k, y * k), (ex * k, ey * k)], fill=vary((112, 118, 62)), width=int(2.2 * k))
        for i in range(8):
            t = .25 + .75 * i / 7
            px, py = x + math.cos(ang) * L * t, y + math.sin(ang) * L * t
            a = ang + (1 if i % 2 else -1) * rnd.uniform(.25, .8)
            a = a * .7 + (math.pi / 2) * .3
            ln = rnd.uniform(62, 112)
            poly = leaf_poly(px, py, a, ln, rnd.uniform(9, 14), rnd.uniform(-.2, .2), .5)
            col = vary((84, 112, 46) if rnd.random() < .8 else (128, 134, 66), .2)
            d.polygon([(p[0] * k, p[1] * k) for p in poly], fill=col)
            d.line([(px * k, py * k), ((px + math.cos(a) * ln * .9) * k, (py + math.sin(a) * ln * .9) * k)], fill=tuple(int(c * 1.18) if i < 3 else 255 for i, c in enumerate(col[:3])) + (255,), width=k)


def twig(d, k, x, y, ang, length, w, depth, tips, col=(74, 58, 48)):
    steps = 5
    for i in range(steps):
        nx, ny = x + math.cos(ang) * length / steps, y + math.sin(ang) * length / steps
        d.line([(x * k, y * k), (nx * k, ny * k)], fill=vary(col, .12), width=max(1, int(w * (1 - i / steps * .5) * k)))
        tips.append((nx, ny, depth))
        x, y = nx, ny
        ang += rnd.uniform(-.22, .22)
        if depth and rnd.random() < .85:
            twig(d, k, x, y, ang + rnd.choice((-1, 1)) * rnd.uniform(.4, .95), length * rnd.uniform(.45, .68), w * .62, depth - 1, tips, col)


def sakura(d, k, im):
    tips = []
    for a in (-2.15, -1.8, -1.4, -1.05):
        twig(d, k, 256, 500, a + rnd.uniform(-.1, .1), 262, 6, 2, tips)
    for x, y, dep in tips:
        for _ in range(5 if dep < 2 else 1):
            cx, cy = x + rnd.gauss(0, 15), y + rnd.gauss(0, 15)
            r = rnd.uniform(6.5, 10)
            base = vary(rnd.choice([(247, 214, 224), (240, 190, 207), (252, 232, 238), (233, 168, 192)]), .05)
            rot = rnd.random() * 6.28
            for p in range(5):
                a = rot + p * 2 * math.pi / 5
                px, py = cx + math.cos(a) * r * .55, cy + math.sin(a) * r * .55
                d.ellipse([(px - r * .5) * k, (py - r * .5) * k, (px + r * .5) * k, (py + r * .5) * k], fill=base)
            d.ellipse([(cx - r * .2) * k, (cy - r * .2) * k, (cx + r * .2) * k, (cy + r * .2) * k], fill=(190, 92, 122, 255))
    for x, y, dep in tips:
        if rnd.random() < .12:
            d.polygon([(p[0] * k, p[1] * k) for p in leaf_poly(x, y, rnd.random() * 6.28, 22, 9)], fill=vary((138, 104, 62)))


def star(x, y, a, r):
    """楓の葉。切れ込みの深い5つの先"""
    pts = []
    for i, (th, ln) in enumerate(((-2.35, .55), (-1.95, .3), (-1.25, .86), (-.72, .36), (0, 1.0), (.72, .36), (1.25, .86), (1.95, .3), (2.35, .55))):
        pts.append((x + math.cos(a + th) * r * ln, y + math.sin(a + th) * r * ln))
    return pts


def foliage(palette, kind, size, density):
    """小枝のまわりに葉を1枚ずつ散らす。奥の葉は暗く、手前ほど明るい"""
    def f(d, k, im):
        tips = []
        for a in (-2.9, -2.2, -1.65, -1.1, -.35, .55, 1.7, 2.6):
            twig(d, k, 256, 268, a + rnd.uniform(-.12, .12), rnd.uniform(105, 175), 4, 1, tips, (70, 58, 46))
        spots = []
        for x, y, dep in tips:
            for _ in range(density):
                spots.append((x + rnd.gauss(0, 20), y + rnd.gauss(0, 20)))
        rnd.shuffle(spots)
        n = len(spots)
        for i, (x, y) in enumerate(spots):
            if math.hypot(x - 256, y - 256) > 226 - rnd.random() * 30:
                continue
            t = i / n
            tone = .5 + .55 * t
            a = math.atan2(y - 262, x - 256) + rnd.uniform(-.9, .9)
            base = vary(rnd.choice(palette), .13)
            col = tuple(int(c * tone) for c in base[:3]) + (255,)
            r = rnd.uniform(*size)
            if kind == 'star':
                pts = star(x, y, a, r)
                d.polygon([(p[0] * k, p[1] * k) for p in pts], fill=col)
                rib = tuple(int(c * .74) for c in col[:3]) + (255,)
                for th in (-1.25, 0, 1.25):
                    d.line([(x * k, y * k), ((x + math.cos(a + th) * r * .7) * k, (y + math.sin(a + th) * r * .7) * k)], fill=rib, width=k)
            else:
                pts = leaf_poly(x, y, a, r, r * .52, rnd.uniform(-.25, .25), .75)
                d.polygon([(p[0] * k, p[1] * k) for p in pts], fill=col)
                half = pts[:9] + [(x, y)]
                d.polygon([(p[0] * k, p[1] * k) for p in half], fill=tuple(int(c * .84) for c in col[:3]) + (255,))
                d.line([(x * k, y * k), ((x + math.cos(a) * r * .88) * k, (y + math.sin(a) * r * .88) * k)], fill=tuple(min(255, int(c * 1.25)) for c in col[:3]) + (255,), width=k)
    return f


def reed(d, k, im):
    # 左半分が稲と葦、右半分が枯れ枝
    for i in range(70):
        x = rnd.uniform(40, 216)
        lean = rnd.uniform(-.3, .3)
        h = rnd.uniform(240, 490)
        col = vary(rnd.choice([(112, 138, 52), (138, 154, 66), (88, 116, 44)]), .18)
        pts = leaf_poly(x, 511, -math.pi / 2 + lean * .4, h, rnd.uniform(6, 10), lean, .35)
        pts = [(max(4, min(250, p[0])), p[1]) for p in pts]
        d.polygon([(p[0] * k, p[1] * k) for p in pts], fill=col)
    for i in range(14):
        x = rnd.uniform(60, 200)
        y = rnd.uniform(30, 150)
        for j in range(16):
            d.ellipse([(x + j * .9 - 3) * k, (y + j * 5) * k, (x + j * .9 + 4) * k, (y + j * 5 + 8) * k], fill=vary((178, 158, 84), .14))


def twigs(d, k, im):
    for a in (-1.95, -1.57, -1.2):
        twig(d, k, 384, 508, a, 210, 7, 2, [], (88, 76, 66))
    im.paste((0, 0, 0, 0), (0, 0, 262 * k, S * k))


def palm(d, k, im):
    # 根元が左、先が右
    pts = [(8 + 490 * t, 250 + 34 * math.sin(t * math.pi * .9) - 30 * t) for t in [i / 40 for i in range(41)]]
    for i in range(1, 40):
        (x, y) = pts[i]
        t = i / 40
        ln = 190 * math.sin(math.pi * min(1, .14 + t * .9)) ** .7 * (1 - .25 * t)
        for s in (-1, 1):
            a = s * (1.15 - .75 * t) + rnd.uniform(-.06, .06)
            poly = leaf_poly(x, y, a, ln * rnd.uniform(.88, 1.05), 11, s * .18, .45)
            d.polygon([(p[0] * k, p[1] * k) for p in poly], fill=vary((98, 118, 50) if rnd.random() < .85 else (150, 138, 74), .16))
    d.line([(p[0] * k, p[1] * k) for p in pts], fill=(150, 142, 84, 255), width=5 * k)


def ivy(d, k, im):
    shapes = [(0, -1), (.42, -.42), (1, -.2), (.55, .2), (.6, .8), (0, .5), (-.6, .8), (-.55, .2), (-1, -.2), (-.42, -.42)]
    for s in range(13):
        x = 30 + s * 37 + rnd.uniform(-10, 10)
        end = rnd.uniform(250, 505)
        y = 0
        while y < end:
            y += rnd.uniform(5, 10)
            x += rnd.uniform(-3.5, 3.5)
            for _ in range(2):
                r = rnd.uniform(9, 17) * (1 - .45 * y / 560)
                cx, cy, a = x + rnd.gauss(0, 15), y + rnd.gauss(0, 6), rnd.uniform(-.8, .8) + math.pi
                col = vary(rnd.choice([(70, 98, 38), (88, 112, 46), (54, 78, 34), (112, 126, 58)]), .15)
                d.polygon([((cx + (p[0] * math.cos(a) - p[1] * math.sin(a)) * r) * k, (cy + (p[0] * math.sin(a) + p[1] * math.cos(a)) * r) * k) for p in shapes], fill=col)
                d.line([(cx * k, cy * k), ((cx + math.sin(a) * r * .8) * k, (cy - math.cos(a) * r * .8) * k)], fill=tuple(min(255, int(c * 1.35)) for c in col[:3]) + (255,), width=k)


tiles = {}
fa = crop(load('fir_a'))
fir = blank()
b = fit(np.rot90(fa, 3), 500, 420)
over(fir, b, 4, 46)
b = fit(np.rot90(crop(load('fir_b')), 3), 430, 330)
over(fir, b, 0, 91)
tiles['fir'] = recolor(fir, (.05, .085, .035), (.33, .43, .19), .75)

pine = blank()
over(pine, fit(crop(load('pine_top')), 500, 500), 6, 6)
b = fit(crop(load('pine_top')), 380, 380)
over(pine, np.rot90(b).copy(), 66, 66)
tiles['pine'] = recolor(pine, (.05, .085, .035), (.36, .44, .2), .75)

tiles['broad'] = draw_shapes(foliage([(92, 112, 46), (78, 100, 42), (108, 124, 54), (116, 122, 62)], 'ovate', (34, 50), 2))
bush = blank()
over(bush, fit(crop(load('bush_a')), 480, 500), 16, 10)
over(bush, fit(crop(load('bush_c')), 400, 360), 60, 148)
tiles['bush'] = recolor(bush, (.07, .09, .035), (.44, .5, .22), .55)
tiles['maple'] = draw_shapes(foliage([(138, 58, 36), (150, 78, 42), (118, 44, 32), (158, 100, 52), (108, 60, 38)], 'star', (19, 29), 3))
tiles['sakura'] = draw_shapes(sakura)
tiles['bamboo'] = draw_shapes(bamboo)
fern = blank()
f = crop(load('fern_b'))
over(fern, fit(f, 500, 300), 6, 208)
over(fern, fit(crop(load('fern_c')), 460, 190), 26, 318)
tiles['fern'] = fern
az = bush.copy()
tiles['azalea'] = recolor(az, (.06, .09, .03), (.34, .42, .16), .8)
yy, xx = np.nonzero(tiles['azalea'][..., 3] > .5)


def petals(d, k, im):
    for _ in range(330):
        i = rnd.randrange(len(xx))
        cx, cy = xx[i], yy[i]
        if cy > 420 and rnd.random() < .7:
            continue
        r = rnd.uniform(6, 10)
        col = vary(rnd.choice([(196, 62, 118), (214, 92, 142), (226, 130, 168), (172, 46, 98)]), .08)
        rot = rnd.random() * 6.28
        for p in range(5):
            a = rot + p * 2 * math.pi / 5
            d.ellipse([(cx + math.cos(a) * r * .5 - r * .46) * k, (cy + math.sin(a) * r * .5 - r * .46) * k, (cx + math.cos(a) * r * .5 + r * .46) * k, (cy + math.sin(a) * r * .5 + r * .46) * k], fill=col)


over(tiles['azalea'], draw_shapes(petals), 0, 0)
fl = blank()
u = crop(load('ursinia'))
dark = lum(u[..., :3]) < .1
u[dark, :3] = np.array([.14, .21, .07]) * (0.8 + .4 * nrnd.random((int(dark.sum()), 1)))
over(fl, fit(u, 500, 210), 6, 300)
over(fl, fit(u[:, ::-1], 400, 170), 50, 340)
tiles['flowers'] = fl
g = blank()
for n, w, h, x in (('grass_e', 400, 480, 60), ('grass_d', 460, 360, 30), ('grass_c', 380, 430, 0), ('grass_e', 360, 400, 150), ('grass_d', 400, 300, 90), ('grass_c', 330, 360, 170)):
    im = fit(crop(load(n)), w, h)
    im[..., 3] = np.clip(im[..., 3] * 1.9, 0, 1)
    if rnd.random() < .5:
        im = im[:, ::-1]
    over(g, im, x, S - h)
# 元の絵は裏面が黒いので、明るさの下限を決めてから塗り直す
ramp = np.linspace(1, 0, S, dtype=np.float32)[:, None, None]
k = np.clip(lum(g[..., :3]), .22, .6)[..., None] / .42
green = (np.array([.20, .22, .09]) * (1 - ramp) + np.array([.42, .5, .2]) * ramp) * (.55 + .5 * k)
straw = (np.array([.3, .24, .14]) * (1 - ramp) + np.array([.72, .62, .4]) * ramp) * (.55 + .5 * k)
tiles['grass'] = np.concatenate([green, g[..., 3:]], 2).astype(np.float32)
tiles['dry'] = np.concatenate([straw, g[..., 3:]], 2).astype(np.float32)
tiles['reed'] = draw_shapes(reed)
over(tiles['reed'], draw_shapes(twigs), 0, 0)
h = blank()
over(h, fit(load('crown2'), 512, 512), 0, 0)
back = blank()
back[..., :3] = np.array([.045, .06, .025])
back[..., 3] = 1
i2 = fit(load('island'), 620, 620)[60:572, 50:562]
over(back, h, 0, 0)
over(back, i2, 0, 0)
over(back, fit(crop(load('crown')), 512, 512), 0, 0)
tiles['hedge'] = recolor(back, (.045, .065, .025), (.38, .46, .18), .7)
tiles['hedge'][..., 3] = 1
tiles['palm'] = draw_shapes(palm)
tiles['ivy'] = draw_shapes(ivy)

sheet = np.zeros((2048, 2048, 4), np.float32)
for i, n in enumerate(TILES):
    t = tiles[n].copy()
    # 抜いた所の色が縮小で滲まないよう、葉の色を外へ広げる
    solid = (t[..., 3] > .35).astype(np.uint8)
    if solid.min() == 0:
        rgb = (np.clip(t[..., :3], 0, 1) * 255).astype(np.uint8)
        rgb[solid == 0] = 0
        acc, wgt = rgb.astype(np.float32) * solid[..., None], solid.astype(np.float32)
        for s in (2, 5, 12, 40, 120):
            a2, w2 = cv2.GaussianBlur(acc, (0, 0), s), cv2.GaussianBlur(wgt, (0, 0), s)
            hole = wgt < .01
            fillc = a2 / np.maximum(w2, 1e-5)[..., None]
            ok = hole & (w2 > 1e-4)
            acc[ok] = fillc[ok]
            wgt[ok] = 1
        t[..., :3] = np.where(solid[..., None] > 0, t[..., :3], acc / 255)
        t[:2, :, 3] = t[-1:, :, 3] = 0 if n not in ('grass', 'dry', 'reed', 'fern', 'flowers') else t[-1:, :, 3]
        t[:, :2, 3] = 0
        t[:, -2:, 3] = 0
    y, x = divmod(i, 4)
    sheet[y * S:(y + 1) * S, x * S:(x + 1) * S] = t
im = Image.fromarray((np.clip(sheet, 0, 1) * 255).astype(np.uint8), 'RGBA')
im.save(os.path.join(OUT, 'leaves.webp'), quality=80, alpha_quality=70, method=6, exact=True)
print('leaves.webp', os.path.getsize(os.path.join(OUT, 'leaves.webp')), {n: round(float((tiles[n][..., 3] > .45).mean()), 2) for n in TILES})
