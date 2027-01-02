"""小物アトラスを作る。使い方: python3 pack_textures.py <Poly Havenの置き場> <字体の置き場> <出力先>

置き場は t/<id>/{diff,nor,rough,arm}.* と m/<id>/textures/*。どちらも公式の配布元から取った CC0 の絵。
出力は2048pxの絵が色3枚と凹凸3枚。1枚に512pxの層が16。
  色    RGB=色、A=255-127*金属らしさ(0を避けるのは、透明な所の色が保存時に消えるため)
  凹凸  R,G=法線のxy、B=粗さ
"""
import glob
import math
import os
import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

sys.path.insert(0, os.path.dirname(__file__))
import layers as L  # noqa: E402

SRC, FONTS, OUT = sys.argv[1:4]
N = 512
rng = np.random.default_rng(7)


def load(path, size=N):
    return np.asarray(Image.open(path).convert('RGB').resize((size, size), Image.LANCZOS), np.float32) / 255


def lum(c):
    return c @ np.array([0.2126, 0.7152, 0.0722], np.float32)


def regrade(c, opt):
    """塗り分ける層は無彩色へ、そうでない層は明るさと彩度だけ揃える"""
    l = lum(c)[..., None]
    if opt.get('gray'):
        mean = opt.get('mean', 0.6)
        med = np.median(c.reshape(-1, 3), axis=0)
        diff = np.abs(c / (l + 0.02) - med / (lum(med) + 0.02)).sum(-1, keepdims=True)
        keep = np.clip((diff - opt['keep'] * 2) / 0.5, 0, 1)
        g = np.clip(l / max(1e-3, float(np.median(l))) * mean, 0, 1)
        return g * (1 - keep) + np.clip(c * 1.1, 0, 1) * keep
    if 'flat' in opt:
        # 大きな染みは、並べて貼ると同じ形が繰り返して目立つ
        wide = np.stack([cv2.GaussianBlur(np.tile(c[..., i], (3, 3)), (0, 0), 56)[N:N * 2, N:N * 2] for i in range(3)], -1)
        c = c * (1 - opt['flat'] + opt['flat'] * c.reshape(-1, 3).mean(0) / np.maximum(wide, 1e-3))
        l = lum(c)[..., None]
    if 'sat' in opt:
        c = l + (c - l) * opt['sat']
    if 'tint' in opt:
        c = c * np.array(opt['tint'], np.float32)
    if 'mean' in opt:
        c = np.clip(c * (opt['mean'] / max(1e-3, float(c.mean()))), 0, 1)
    return c


def rotate(c, n):
    """90度回す。法線の向きも一緒に回す"""
    c = np.rot90(c, 1).copy()
    if n is not None:
        n = np.rot90(n, 1).copy()
        x, y = n[..., 0] * 2 - 1, n[..., 1] * 2 - 1
        n[..., 0], n[..., 1] = (-y + 1) / 2, (x + 1) / 2
    return c, n


def fbm(size, octaves=5, base=4, seed=0):
    r = np.random.default_rng(seed)
    out = np.zeros((size, size), np.float32)
    amp = 1.0
    for o in range(octaves):
        k = base * 2 ** o
        g = r.random((k, k), dtype=np.float32)
        g = np.pad(g, ((0, 1), (0, 1)), mode='wrap')
        im = Image.fromarray(g).resize((size + size // k, size + size // k), Image.BICUBIC).crop((0, 0, size, size))
        out += np.asarray(im) * amp
        amp *= 0.5
    out -= out.min()
    return out / out.max()


def normal_from_height(h, strength):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strength
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * strength
    inv = 1 / np.sqrt(dx * dx + dy * dy + 1)
    return np.stack([-dx * inv * .5 + .5, -dy * inv * .5 + .5, inv * .5 + .5], -1)


def pack(c, n, rough, metal):
    col = np.dstack([c, 1 - np.broadcast_to(metal, (c.shape[0], c.shape[1])) * (127 / 255)])
    nr = np.dstack([n[..., 0], n[..., 1], np.broadcast_to(rough, (c.shape[0], c.shape[1]))])
    return col, nr


def tile_layer(name, src, opt):
    if src is None:
        return generated(name)
    d = f'{SRC}/t/{src}'
    c = load(f'{d}/diff.jpg')
    n = load(glob.glob(f'{d}/nor.*')[0])
    r = load(glob.glob(f'{d}/rough.*')[0])[..., 0] if glob.glob(f'{d}/rough.*') else load(glob.glob(f'{d}/arm.*')[0])[..., 1]
    if opt.get('rot'):
        c, n = rotate(c, n)
        r = np.rot90(r, 1).copy()
    if opt.get('flip'):
        c, r = c[:, ::-1].copy(), r[:, ::-1].copy()
        n = n[:, ::-1].copy()
        n[..., 0] = 1 - n[..., 0]
    return pack(regrade(c, opt), n, r, opt.get('metal', 0.0))


def generated(name):
    f = fbm(N, 6, 4, 3)
    g = fbm(N, 7, 32, 5)
    if name == 'rubber':
        v = 0.075 + f * 0.05 + (g - .5) * 0.02
        return pack(np.dstack([v, v, v * 1.03]), normal_from_height(g, 1.2), 0.72 + f * .2, 0)
    if name == 'metal':
        streak = np.repeat(np.random.default_rng(2).random((N, 1), np.float32), N, 1)
        v = 0.56 + (f - .5) * 0.14 + (streak - .5) * 0.06
        return pack(np.dstack([v * .98, v, v * 1.02]), normal_from_height(g * .4 + streak * .3, .8), 0.34 + f * .26, 0.85)
    if name == 'cardboard':
        v = 0.9 + (f - .5) * .16 + (g - .5) * .05
        ridge = (np.sin(np.arange(N) / N * 2 * np.pi * 90) * .5 + .5)[None, :].repeat(N, 0)
        v = v - ridge * .03
        return pack(np.clip(np.dstack([v * .62, v * .46, v * .30]), 0, 1), normal_from_height(ridge * .5 + g * .4, .5), 0.86, 0)
    # 窓の硝子。空を映す分だけ金属寄りにする。黒いままだと穴に見える
    v = 0.2 + f * 0.1
    return pack(np.dstack([v * .8, v * .95, v * 1.06]), normal_from_height(f, .4), 0.07 + f * .16, 0.55)


def font(kind, size):
    return ImageFont.truetype(f"{FONTS}/{dict(b='ZenKakuGothicNew-Black.ttf', s='IBMPlexSansJP-Bold.ttf', m='IBMPlexSansJP-Medium.ttf', n='BarlowCondensed-Bold.ttf')[kind]}", size)


class Sheet:
    """2倍で描いて縮める"""

    def __init__(self, name, bg):
        self.name, self.im = name, Image.new('RGB', (N * 2, N * 2), bg)
        self.d = ImageDraw.Draw(self.im)
        self.rough = np.full((N, N), .62, np.float32)
        self.metal = np.zeros((N, N), np.float32)

    def area(self, key):
        x, y, w, h = L.DRAWN_RECTS[self.name][key]
        return x * 2, y * 2, w * 2, h * 2

    def fill(self, key, col, inset=0):
        x, y, w, h = self.area(key)
        self.d.rectangle([x + inset, y + inset, x + w - 1 - inset, y + h - 1 - inset], fill=col)

    def text(self, key, s, fx, fy, size, col, kind='b', anchor='mm'):
        x, y, w, h = self.area(key)
        self.d.text((x + w * fx, y + h * fy), s, font=font(kind, size), fill=col, anchor=anchor)

    def vtext(self, key, s, fx, y0, size, col, step=1.05, kind='b'):
        x, y, w, h = self.area(key)
        for i, ch in enumerate(s):
            self.d.text((x + w * fx, y + h * y0 + size * step * (i + .5)), ch, font=font(kind, size), fill=col, anchor='mm')

    def finish(self, grime=.25, seed=0):
        c = np.asarray(self.im.resize((N, N), Image.LANCZOS), np.float32) / 255
        f = fbm(N, 6, 5, seed + 20)
        s = fbm(N, 6, 24, seed + 40)
        dirt = np.clip((f - .5) * 1.6, 0, 1)[..., None] * grime * 2
        c = c * (1 - dirt * np.array([.45, .55, .7], np.float32))
        scratch = (s > .78)[..., None] * grime * .5
        c = c * (1 - scratch) + np.array([.55, .52, .47], np.float32) * scratch
        return pack(np.clip(c, 0, 1), normal_from_height(f * .5 + s * .5, 1.0), np.clip(self.rough + (f - .5) * .3, .05, 1), self.metal)


def posters():
    s = Sheet('posters', (190, 180, 160))
    s.fill('festival', (186, 42, 32)); s.fill('festival', (232, 206, 150), 14); s.fill('festival', (150, 28, 26), 22)
    x, y, w, h = s.area('festival'); s.d.ellipse([x + 50, y + 60, x + w - 50, y + 60 + w - 100], fill=(240, 190, 70))
    s.vtext('festival', '夏祭', .5, .16, 92, (255, 246, 224)); s.text('festival', '八月十五日 灯篭流し', .5, .84, 21, (255, 230, 170), 's'); s.text('festival', '白波神社', .5, .92, 24, (255, 246, 224), 's')
    s.fill('missing', (226, 222, 210)); x, y, w, h = s.area('missing'); s.d.rectangle([x + 46, y + 84, x + w - 46, y + 236], fill=(96, 92, 88)); s.d.ellipse([x + 96, y + 104, x + w - 96, y + 176], fill=(150, 140, 130)); s.d.rectangle([x + 76, y + 180, x + w - 76, y + 236], fill=(58, 60, 66))
    s.text('missing', '探しています', .5, .12, 38, (170, 24, 24)); s.text('missing', '灰色の猫 鈴つき', .5, .74, 25, (40, 40, 40), 's'); s.text('missing', '見かけた方は', .5, .83, 22, (40, 40, 40), 'm'); s.text('missing', '三番倉庫まで', .5, .91, 22, (40, 40, 40), 'm')
    s.fill('travel', (38, 92, 128)); x, y, w, h = s.area('travel'); s.d.polygon([(x, y + 250), (x + 90, y + 120), (x + 150, y + 190), (x + 200, y + 110), (x + w, y + 240), (x + w, y + 290), (x, y + 290)], fill=(224, 232, 236)); s.d.rectangle([x, y + 280, x + w, y + h], fill=(22, 52, 74)); s.d.ellipse([x + 160, y + 40, x + 212, y + 92], fill=(246, 210, 120))
    s.text('travel', '湖北線', .5, .11, 46, (255, 255, 255)); s.text('travel', '雪の終点まで', .5, .86, 30, (255, 255, 255), 's'); s.text('travel', '片道 820円', .5, .94, 22, (246, 210, 120), 's')
    s.fill('recruit', (40, 48, 40)); s.fill('recruit', (196, 170, 60), 12); s.fill('recruit', (36, 44, 38), 18); s.text('recruit', '警備員', .5, .2, 62, (236, 214, 120)); s.text('recruit', '募集', .5, .4, 74, (255, 255, 255)); s.text('recruit', '夜勤あり 日払い可', .5, .62, 23, (220, 220, 210), 's'); s.text('recruit', '北門詰所', .5, .8, 34, (236, 214, 120), 's')
    s.fill('film', (18, 16, 20)); x, y, w, h = s.area('film'); s.d.polygon([(x + 20, y + 280), (x + 128, y + 60), (x + 236, y + 280)], fill=(150, 26, 30)); s.d.ellipse([x + 104, y + 120, x + 152, y + 168], fill=(240, 226, 200))
    s.text('film', '鉄塔の男', .5, .82, 46, (236, 226, 206)); s.text('film', '港座にて上映中', .5, .93, 22, (190, 60, 50), 's')
    s.fill('notice', (236, 234, 226)); x, y, w, h = s.area('notice'); s.d.rectangle([x + 10, y + 10, x + w - 10, y + 76], fill=(24, 70, 140)); s.text('notice', 'お知らせ', .5, .12, 42, (255, 255, 255))
    for i in range(9): s.d.rectangle([x + 24, y + 104 + i * 24, x + w - 24 - (i * 37) % 70, y + 112 + i * 24], fill=(120, 120, 118))
    s.fill('safety', (238, 206, 40)); x, y, w, h = s.area('safety'); s.d.polygon([(x + 128, y + 60), (x + 222, y + 220), (x + 34, y + 220)], fill=(20, 20, 20)); s.d.polygon([(x + 128, y + 92), (x + 196, y + 206), (x + 60, y + 206)], fill=(238, 206, 40)); s.text('safety', '!', .5, .45, 86, (20, 20, 20)); s.text('safety', '頭上注意', .5, .74, 50, (20, 20, 20)); s.text('safety', '保護帽着用', .5, .89, 30, (20, 20, 20), 's')
    s.fill('beer', (12, 54, 84)); x, y, w, h = s.area('beer'); s.d.rectangle([x + 84, y + 110, x + 172, y + 290], fill=(236, 170, 40)); s.d.rectangle([x + 84, y + 88, x + 172, y + 128], fill=(250, 246, 236)); s.d.arc([x + 150, y + 150, x + 214, y + 240], -90, 90, fill=(236, 200, 120), width=14); s.text('beer', '波麦酒', .5, .13, 54, (255, 255, 255)); s.text('beer', '生', .5, .58, 60, (255, 255, 255)); s.text('beer', '冷えてます', .5, .9, 32, (246, 210, 120), 's')
    for k, (c1, c2, t) in {'tornA': ((176, 168, 150), (136, 30, 30), '閉店'), 'tornB': ((170, 172, 168), (30, 66, 110), '休業')}.items():
        s.fill(k, c1); x, y, w, h = s.area(k); s.d.rectangle([x + 16, y + 20, x + w - 16, y + 110], fill=c2); s.text(k, t, .5, .22, 72, (230, 226, 214)); s.d.polygon([(x + w, y + 120), (x + w - 110, y + 180), (x + w - 60, y + h), (x + w, y + h)], fill=(120, 114, 102)); s.d.rectangle([x + 20, y + 150, x + 130, y + 158], fill=(90, 90, 90)); s.d.rectangle([x + 20, y + 176, x + 110, y + 184], fill=(90, 90, 90))
    s.fill('menu', (34, 26, 20)); s.text('menu', '焼きそば 五百', .26, .26, 30, (240, 226, 190), 's'); s.text('menu', 'たこ焼き 四百', .26, .7, 30, (240, 226, 190), 's'); s.text('menu', 'おでん 三百', .76, .26, 30, (240, 226, 190), 's'); s.text('menu', '甘酒 二百', .76, .7, 30, (240, 190, 120), 's')
    s.fill('map', (206, 214, 200)); x, y, w, h = s.area('map')
    for a in ((20, 30, 236, 44), (60, 10, 74, 140), (150, 10, 160, 140), (20, 96, 236, 104)): s.d.rectangle([x + a[0], y + a[1], x + a[2], y + a[3]], fill=(250, 250, 246))
    s.d.ellipse([x + 140, y + 84, x + 172, y + 116], fill=(206, 40, 34)); s.fill('paper', (214, 208, 190)); x, y, w, h = s.area('paper')
    for i in range(5): s.d.rectangle([x + 20, y + 24 + i * 22, x + w - 30 - (i * 53) % 90, y + 30 + i * 22], fill=(130, 126, 116))
    return s.finish(.28, 1)


def boards():
    s = Sheet('boards', (60, 56, 52))
    s.fill('onsen', (52, 34, 22)); x, y, w, h = s.area('onsen'); s.d.rectangle([x + 10, y + 10, x + w - 10, y + h - 10], outline=(150, 112, 62), width=6); s.text('onsen', '湯乃花旅館', .46, .5, 128, (238, 220, 176)); s.text('onsen', 'ゆ', .9, .5, 120, (200, 60, 44))
    s.fill('shokudo', (224, 218, 200)); s.text('shokudo', '大衆食堂', .38, .5, 124, (164, 30, 26)); s.text('shokudo', '満月', .8, .5, 118, (30, 30, 34))
    s.fill('soko', (34, 62, 96)); s.text('soko', '第三倉庫', .36, .5, 124, (236, 238, 236)); s.text('soko', 'WAREHOUSE 3', .8, .5, 72, (240, 190, 60), 'n')
    for k, t, bg, fg in (('ramen', 'らーめん', (172, 30, 26), (255, 240, 200)), ('yakitori', 'やきとり', (28, 24, 24), (240, 150, 50)), ('kusuri', 'くすり', (22, 110, 84), (246, 250, 246)), ('sake', '酒処', (228, 220, 200), (30, 28, 30))):
        s.fill(k, bg); x, y, w, h = s.area(k); s.d.rectangle([x + 6, y + 6, x + w - 6, y + h - 6], outline=fg, width=4); n = len(t); size = min(118, int(h * .86 / n)); s.vtext(k, t, .5, .5 - size * 1.05 * n / 2 / h, size, fg)
    s.fill('arrowL', (20, 92, 60)); x, y, w, h = s.area('arrowL'); s.d.polygon([(x + 20, y + h / 2), (x + 70, y + 20), (x + 70, y + 44), (x + 120, y + 44), (x + 120, y + h - 44), (x + 70, y + h - 44), (x + 70, y + h - 20)], fill=(255, 255, 255)); s.text('arrowL', '避難所', .66, .5, 66, (255, 255, 255))
    s.fill('gate', (236, 196, 30)); s.text('gate', '関係者以外立入禁止', .5, .5, 40, (20, 20, 20))
    s.fill('exit', (16, 120, 70)); s.text('exit', '出口', .5, .5, 70, (255, 255, 255)); s.fill('parking', (24, 78, 160)); s.text('parking', 'P', .5, .5, 84, (255, 255, 255), 'n')
    s.fill('roadA', (26, 84, 150)); s.text('roadA', '北港通り 2km', .5, .5, 54, (255, 255, 255), 's')
    return s.finish(.22, 2)


def tech():
    s = Sheet('tech', (70, 72, 74))
    x, y, w, h = s.area('hazard'); s.fill('hazard', (226, 178, 30))
    for i in range(-2, 22): s.d.polygon([(x + i * 64, y + h), (x + i * 64 + 32, y + h), (x + i * 64 + 32 + h, y), (x + i * 64 + h, y)], fill=(24, 24, 24))
    s.fill('vending', (206, 212, 214)); x, y, w, h = s.area('vending'); s.d.rectangle([x + 14, y + 16, x + w - 14, y + 92], fill=(196, 30, 36)); s.text('vending', '冷たい', .36, .08, 48, (255, 255, 255)); s.d.rectangle([x + 14, y + 104, x + w - 14, y + 440], fill=(238, 244, 246))
    cols = [(200, 40, 40), (40, 110, 190), (230, 170, 40), (40, 140, 80), (120, 60, 140), (30, 30, 34), (236, 236, 236), (220, 110, 40)]
    for r in range(4):
        s.d.rectangle([x + 14, y + 178 + r * 84, x + w - 14, y + 186 + r * 84], fill=(150, 156, 160))
        for c in range(7):
            cx = x + 26 + c * 31; s.d.rounded_rectangle([cx, y + 116 + r * 84, cx + 22, y + 176 + r * 84], 6, fill=cols[(r * 3 + c * 5) % 8]); s.d.rectangle([cx, y + 138 + r * 84, cx + 22, y + 150 + r * 84], fill=(250, 250, 250))
    s.d.rectangle([x + 170, y + 456, x + w - 20, y + 540], fill=(60, 64, 68)); s.d.rectangle([x + 20, y + 470, x + 150, y + 500], fill=(40, 90, 170)); s.d.rectangle([x + 30, y + 570, x + w - 30, y + 640], fill=(24, 26, 28))
    x, y, w, h = s.area('fan'); s.fill('fan', (120, 124, 124)); s.d.ellipse([x + 8, y + 8, x + w - 8, y + h - 8], fill=(22, 24, 26)); cx, cy = x + w / 2, y + h / 2
    for i in range(5):
        a = i * 2 * math.pi / 5; s.d.polygon([(cx, cy), (cx + 100 * math.cos(a), cy + 100 * math.sin(a)), (cx + 104 * math.cos(a + .6), cy + 104 * math.sin(a + .6))], fill=(58, 62, 64))
    for r in range(20, 120, 14): s.d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(140, 144, 144), width=3)
    s.d.ellipse([cx - 22, cy - 22, cx + 22, cy + 22], fill=(130, 134, 134))
    x, y, w, h = s.area('louver'); s.fill('louver', (96, 100, 100))
    for i in range(12): s.d.rectangle([x + 12, y + 14 + i * 20, x + w - 12, y + 24 + i * 20], fill=(26, 28, 30)); s.d.rectangle([x + 12, y + 24 + i * 20, x + w - 12, y + 28 + i * 20], fill=(160, 164, 164))
    x, y, w, h = s.area('gauges'); s.fill('gauges', (70, 76, 70))
    for gx, gy in ((62, 60), (186, 60)):
        s.d.ellipse([x + gx - 44, y + gy - 44, x + gx + 44, y + gy + 44], fill=(232, 232, 224), outline=(30, 30, 30), width=6); s.d.line([x + gx, y + gy, x + gx + 24, y + gy - 24], fill=(200, 30, 30), width=5)
    for i in range(5): s.d.ellipse([x + 18 + i * 46, y + 132, x + 46 + i * 46, y + 160], fill=[(210, 50, 40), (60, 190, 90), (230, 180, 40), (60, 190, 90), (40, 40, 40)][i])
    s.d.rectangle([x + 20, y + 184, x + w - 20, y + 236], fill=(30, 32, 30))
    for k, c0, c1 in (('headlight', (40, 42, 44), (222, 226, 220)), ('taillight', (30, 20, 20), (150, 22, 18))):
        x, y, w, h = s.area(k); s.fill(k, c0); s.d.ellipse([x + 12, y + 12, x + w - 12, y + h - 12], fill=c1); s.d.ellipse([x + 40, y + 40, x + w - 40, y + h - 40], fill=tuple(int(v * .7) for v in c1))
    s.fill('plate', (232, 232, 226)); s.text('plate', '港 330', .5, .24, 26, (20, 90, 50), 's'); s.text('plate', '24-16', .5, .66, 60, (20, 90, 50), 'n')
    s.fill('plateB', (230, 190, 30)); s.text('plateB', '北 480', .5, .24, 26, (20, 20, 20), 's'); s.text('plateB', '07-31', .5, .66, 60, (20, 20, 20), 'n')
    x, y, w, h = s.area('grilleCar'); s.fill('grilleCar', (26, 28, 30))
    for i in range(6): s.d.rectangle([x + 6, y + 8 + i * 15, x + w - 6, y + 13 + i * 15], fill=(104, 108, 110))
    s.fill('stencilA', (150, 151, 152)); s.text('stencilA', '取扱注意', .5, .5, 70, (224, 222, 214)); s.fill('stencilB', (150, 151, 152)); s.text('stencilB', 'K-07 1240kg', .5, .5, 66, (224, 222, 214), 'n')
    x, y, w, h = s.area('highVolt'); s.fill('highVolt', (236, 196, 30)); s.d.polygon([(x + 66, y + 14), (x + 34, y + 66), (x + 58, y + 66), (x + 46, y + 108), (x + 88, y + 50), (x + 62, y + 50)], fill=(20, 20, 20))
    x, y, w, h = s.area('biohazard'); s.fill('biohazard', (226, 120, 30)); cx, cy = x + w / 2, y + h / 2
    for i in range(3):
        a = -math.pi / 2 + i * 2 * math.pi / 3; px, py = cx + 22 * math.cos(a), cy + 22 * math.sin(a); s.d.ellipse([px - 24, py - 24, px + 24, py + 24], outline=(20, 20, 20), width=9)
    s.fill('fragile', (170, 128, 84)); s.text('fragile', 'われもの注意', .5, .5, 38, (170, 30, 26)); s.fill('numbers', (150, 151, 152)); s.text('numbers', '03 KITA', .5, .5, 84, (232, 190, 50), 'n')
    x, y, w, h = s.area('keypad'); s.fill('keypad', (52, 56, 58)); s.d.rectangle([x + 16, y + 20, x + w - 16, y + 76], fill=(60, 110, 80))
    for r in range(4):
        for c in range(3): s.d.rectangle([x + 18 + c * 32, y + 96 + r * 36, x + 42 + c * 32, y + 122 + r * 36], fill=(170, 172, 168))
    x, y, w, h = s.area('screen'); s.fill('screen', (18, 40, 46))
    for i in range(6): s.d.rectangle([x + 18, y + 18 + i * 22, x + 60 + (i * 61) % 150, y + 26 + i * 22], fill=(90, 210, 190))
    x, y, w, h = s.area('uld'); s.fill('uld', (176, 180, 182)); s.d.rectangle([x + 10, y + 10, x + w - 10, y + h - 10], outline=(110, 114, 116), width=8); s.text('uld', 'AKE 4092', .5, .3, 52, (30, 60, 120), 'n'); s.text('uld', '北空港貨物', .5, .56, 38, (30, 60, 120), 's'); s.metal[384:512, 192:320] = .5
    x, y, w, h = s.area('net'); s.fill('net', (34, 50, 44))
    for i in range(-8, 26): s.d.line([x + i * 24, y, x + i * 24 + h, y + h], fill=(112, 130, 104), width=4); s.d.line([x + i * 24 + h, y, x + i * 24, y + h], fill=(112, 130, 104), width=4)
    s.d.rectangle([x + w, y, x + w + 400, y + h], fill=(70, 72, 74)); s.fill('tagRed', (176, 30, 28)); s.text('tagRed', '火気厳禁', .5, .5, 58, (255, 255, 255))
    return s.finish(.18, 3)


def cloth():
    s = Sheet('cloth', (120, 30, 26))
    for k, bg, fg, t in (('chochinRed', (206, 44, 26), (30, 10, 8), '祭'), ('chochinWhite', (238, 214, 166), (40, 30, 26), '灯')):
        x, y, w, h = s.area(k); s.fill(k, bg)
        for i in range(14): s.d.rectangle([x, y + 30 + i * 24, x + w, y + 33 + i * 24], fill=tuple(int(v * .74) for v in bg))
        s.d.rectangle([x, y, x + w, y + 26], fill=(26, 20, 18)); s.d.rectangle([x, y + h - 26, x + w, y + h], fill=(26, 20, 18)); s.text(k, t, .5, .5, 150, fg)
    for k, bg, fg, t in (('noborA', (196, 36, 28), (255, 246, 226), '焼きたて'), ('noborB', (236, 228, 206), (24, 60, 120), '氷かき氷'), ('noborC', (24, 70, 120), (255, 255, 255), '温泉入浴'), ('noborD', (230, 176, 40), (30, 24, 20), '大売出し')):
        s.fill(k, bg); s.vtext(k, t, .5, .07, 104, fg, 1.08)
    for k, bg, fg, t in (('norenBlue', (24, 48, 96), (236, 236, 228), 'ゆ'), ('norenRed', (158, 32, 26), (246, 232, 200), '麺処'), ('norenIndigo', (30, 32, 44), (226, 220, 204), 'めし')):
        x, y, w, h = s.area(k); s.fill(k, bg); s.text(k, t, .5, .55, 190 if len(t) == 1 else 150, fg)
        for i in range(1, 4): s.d.rectangle([x + w * i / 4 - 2, y + 40, x + w * i / 4 + 2, y + h], fill=tuple(int(v * .4) for v in bg))
    x, y, w, h = s.area('awning'); s.fill('awning', (226, 218, 200))
    for i in range(0, 8, 2): s.d.rectangle([x + i * 64, y, x + i * 64 + 63, y + h], fill=(168, 38, 32))
    s.fill('banner', (30, 90, 70)); s.text('banner', '北町商店街', .5, .5, 92, (246, 240, 220))
    s.rough[:] = .9
    return s.finish(.2, 4)


def model_tex(model, want, opt, size):
    d = f'{SRC}/m/{model}/textures'
    fs = sorted(glob.glob(f'{d}/*'))
    pick = lambda keys: next((f for f in fs if want in os.path.basename(f) and any(k in os.path.basename(f) for k in keys)), None) or next((f for f in fs if any(k in os.path.basename(f) for k in keys)), None)
    c = regrade(load(pick(['diff']), size), opt)
    n = load(pick(['nor_gl']), size)
    arm = pick(['_arm'])
    if arm:
        a = load(arm, size)
        return pack(np.clip(c * (0.45 + 0.55 * a[..., :1]), 0, 1), n, a[..., 1], a[..., 2])
    r = pick(['rough'])
    m = pick(['metal'])
    return pack(c, n, load(r, size)[..., 0] if r else .7, load(m, size)[..., 0] if m else 0)


drawn = {'posters': posters, 'boards': boards, 'tech': tech, 'cloth': cloth}
out = []
for name, src, _m, opt in L.TILES:
    out.append(tile_layer(name, src, opt))
for name in L.DRAWN:
    out.append(drawn[name]())
for name, model, want, opt in L.UNIQUES:
    out.append(model_tex(model, want, opt, N))
for name, items in L.QUADS:
    col, nr = np.zeros((N, N, 4), np.float32), np.zeros((N, N, 3), np.float32)
    for i, (_k, model, want, opt) in enumerate(items):
        a, b = model_tex(model, want, opt, N // 2)
        y, x = (i // 2) * 256, (i % 2) * 256
        col[y:y + 256, x:x + 256], nr[y:y + 256, x:x + 256] = a, b
    out.append((col, nr))

os.makedirs(OUT, exist_ok=True)
for sheet in range(3):
    for kind in range(2):
        ch = 4 if kind == 0 else 3
        big = np.zeros((2048, 2048, ch), np.float32)
        for i in range(16):
            y, x = (i // 4) * N, (i % 4) * N
            big[y:y + N, x:x + N] = out[sheet * 16 + i][kind]
        im = Image.fromarray((np.clip(big, 0, 1) * 255 + .5).astype(np.uint8), 'RGBA' if ch == 4 else 'RGB')
        name = f"{OUT}/props-{'color' if kind == 0 else 'relief'}-{sheet}.webp"
        im.save(name, quality=80 if kind == 0 else 76, method=6, exact=True, **({'alpha_quality': 60} if ch == 4 else {}))
        print(name, os.path.getsize(name))
