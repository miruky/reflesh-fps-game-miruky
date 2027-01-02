"""路面と壁の跡を 2048px 1枚に描く。色とアルファだけ。描くのは全部このスクリプトで、字体はOFLの物を使う。

  python3 pack_decals.py <字体の置き場> <出力先>

場所の表は decals.ts の RECTS と対。
"""
import math
import os
import random
import sys

import cv2
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

FONTS, OUT = sys.argv[1:3]
rnd = random.Random(41)
W = 2048
sheet = np.zeros((W, W, 4), np.float32)


def noise(w, h, base, octaves=5, seed=0, fall=.5):
    r = np.random.default_rng(seed)
    out = np.zeros((h, w), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        n = base * 2 ** o
        g = r.random((max(2, int(n * h / w)) + 3, n + 3)).astype(np.float32)
        big = cv2.resize(g, (int(w * (n + 3) / n), int(h * (n + 3) / n)), interpolation=cv2.INTER_CUBIC)
        out += big[:h, :w] * amp
        tot += amp
        amp *= fall
    out /= tot
    return (out - out.min()) / (out.max() - out.min())


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def grid(w, h):
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    return (x + .5) / w * 2 - 1, (y + .5) / h * 2 - 1


def put(x, y, rgb, a):
    h, w = a.shape
    sheet[y:y + h, x:x + w, :3] = rgb
    sheet[y:y + h, x:x + w, 3] = np.clip(a, 0, 1)


def flat(w, h, c):
    return np.broadcast_to(np.array(c, np.float32), (h, w, 3)).copy()


def font(name, size):
    return ImageFont.truetype(os.path.join(FONTS, name), size)


ZEN, IBM, BAR = 'ZenKakuGothicNew-Black.ttf', 'IBMPlexSansJP-Bold.ttf', 'BarlowCondensed-Bold.ttf'


def text_mask(w, h, lines, k=3):
    """(文字, 字体, 大きさ, 中心x, 中心y, 傾き, 横の伸び)"""
    out = Image.new('L', (w * k, h * k), 0)
    for s, f, size, cx, cy, rot, wide in lines:
        fo = font(f, int(size * k))
        box = fo.getbbox(s)
        im = Image.new('L', (box[2] - box[0] + 12 * k, box[3] - box[1] + 12 * k), 0)
        ImageDraw.Draw(im).text((6 * k - box[0], 6 * k - box[1]), s, font=fo, fill=255)
        im = im.resize((int(im.width * wide), im.height), Image.LANCZOS).rotate(rot, expand=True, resample=Image.BICUBIC)
        layer = Image.new('L', out.size, 0)
        layer.paste(im, (int(cx * k - im.width / 2), int(cy * k - im.height / 2)))
        out = ImageChops.lighter(out, layer)
    return np.asarray(out.resize((w, h), Image.LANCZOS)).astype(np.float32) / 255


def worn(mask, seed, keep=.55, base=10):
    """塗料のはげ。細かい欠けと大きなむら"""
    h, w = mask.shape
    n = noise(w, h, base, 5, seed, .7)
    fine = noise(w, h, 90, 2, seed + 1, .6)
    return mask * np.clip(step(1 - keep - .2, 1 - keep + .12, n * .7 + fine * .3) * .9 + .06, 0, 1)


# ── ひび ─────────────────────────────────────────
def crack_walk(d, x, y, a, n, w, k, depth=0):
    for i in range(n):
        a += rnd.gauss(0, .34)
        nx, ny = x + math.cos(a) * 9, y + math.sin(a) * 9
        ww = max(1, w * (1 - i / n * .75) * rnd.uniform(.6, 1.3))
        d.line([(x * k, y * k), (nx * k, ny * k)], fill=255, width=max(1, int(ww * k)))
        if rnd.random() < (.11 if depth < 2 else 0):
            crack_walk(d, nx, ny, a + rnd.choice((-1, 1)) * rnd.uniform(.5, 1.3), int(n * rnd.uniform(.3, .6)), w * .6, k, depth + 1)
        x, y = nx, ny


def crack_tile(w, h, starts, edge):
    k = 3
    im = Image.new('L', (w * k, h * k), 0)
    d = ImageDraw.Draw(im)
    for x, y, a, n, t in starts:
        crack_walk(d, x, y, a, n, t, k)
    m = np.asarray(im.resize((w, h), Image.LANCZOS)).astype(np.float32) / 255
    gx, gy = grid(w, h)
    fade = step(1, .72, np.maximum(np.abs(gx), np.abs(gy)))
    soft = cv2.GaussianBlur(m, (0, 0), 4) * 1.6
    a = np.clip(m * .92 + soft * edge, 0, 1) * fade
    # 縁の欠けた明るい粉を、溝の片側に置く
    light = np.clip(np.roll(m, (2, 2), (0, 1)) - m, 0, 1)
    rgb = flat(w, h, (.055, .05, .045)) + light[..., None] * .32
    return rgb, a


put(0, 0, *crack_tile(512, 512, [(256, 256, a, 34, 3.0) for a in (.3, 1.5, 2.6, 3.9, 5.1)], .32))
put(512, 0, *crack_tile(512, 512, [(20, 140, .25, 60, 3.2), (480, 400, 3.4, 46, 2.2), (200, 500, -1.2, 40, 2.0)], .28))
put(1024, 0, *crack_tile(512, 256, [(4, 120, 0, 62, 3.6), (200, 20, .9, 20, 1.6)], .3))

# ── タイヤの跡 ───────────────────────────────────
gx, gy = grid(512, 256)
px = (np.arange(512) / 512)[None]
a = np.zeros((256, 512), np.float32)
for cy, dark in ((-.55, 1.0), (.5, .85)):
    v = (gy - cy - .04 * np.sin(px * 3.1 + cy)) / .3
    band = step(1, .82, np.abs(v))
    tread = .55 + .45 * step(.1, .3, np.abs(((px * 40 + np.abs(v) * 1.8) % 1) - .5)) * step(.04, .1, np.abs(np.abs(v) - .42))
    a += band * tread * dark
a *= step(.15, .7, noise(512, 256, 5, 5, 3)) * step(1, .55, np.abs(gx)) * .78
put(1024, 256, flat(512, 256, (.05, .046, .042)), a)


# ── 油、水の染み、焦げ ───────────────────────────
def blob(w, h, seed, rough=.55, base=4, power=1.0):
    x, y = grid(w, h)
    r = np.sqrt(x * x + y * y)
    return step(0, .34, 1 - r - (noise(w, h, base, 6, seed) - .32) * rough * 1.35) ** power


o = blob(512, 512, 11, .75)
inner = blob(512, 512, 12, .5) * step(.62, .1, np.hypot(*grid(512, 512)))
drops = np.zeros((512, 512), np.float32)
for _ in range(46):
    a0, r0 = rnd.random() * 6.28, rnd.uniform(.42, .94) * 246
    cv2.circle(drops, (int(256 + math.cos(a0) * r0), int(256 + math.sin(a0) * r0)), rnd.choice((2, 2, 3, 4, 6)), rnd.uniform(.5, .9), -1, cv2.LINE_AA)
rim = np.clip(o - cv2.GaussianBlur(o, (0, 0), 9), 0, 1)
put(1536, 0, flat(512, 512, (.035, .03, .026)), np.clip(o * .58 + inner * .34 + rim * .5 + drops * .7, 0, .94))

s = blob(512, 512, 21, 1.05, 3)
edge = np.clip(s - cv2.GaussianBlur(s, (0, 0), 14), 0, 1) * 1.4
put(0, 512, flat(512, 512, (.11, .09, .07)), np.clip(s * (.22 + .28 * noise(512, 512, 7, 5, 22)) + edge * .5, 0, .7))

x, y = grid(512, 512)
r, t = np.hypot(x, y), np.arctan2(y, x)
ray = np.random.default_rng(4).random(41).astype(np.float32)
ray = np.interp((t + math.pi) / (2 * math.pi) * 40, np.arange(41), np.append(ray[:40], ray[0]))
sc = step(1, .12, r * 1.18 + (ray - .5) * .3 * r + (noise(512, 512, 7, 6, 31) - .5) * .75)
ash = step(.4, .05, r + (noise(512, 512, 10, 4, 33) - .5) * .5)
put(512, 512, flat(512, 512, (.03, .026, .024)) + (ash * .15)[..., None], np.clip(sc * (.72 + .28 * noise(512, 512, 30, 3, 35)), 0, .92))


# ── 落ち葉、紙くず ───────────────────────────────
def leaf(d, cx, cy, size, rot, col, k, kind):
    pts = []
    if kind == 0:  # 広葉
        for i in range(25):
            q = i / 24
            ww = math.sin(math.pi * q ** .8) * .36
            pts.append((q - .5, ww))
        pts += [(p[0], -p[1]) for p in reversed(pts)]
    elif kind == 1:  # 楓
        for i in range(70):
            q = i / 70 * 2 * math.pi
            rr = .2 + .32 * abs(math.cos(q * 2.5)) ** 2.2
            pts.append((math.cos(q) * rr, math.sin(q) * rr))
    else:  # 銀杏
        pts = [(-.45, 0)] + [(math.cos(q) * .46, math.sin(q) * .46) for q in [(-1.05 + 2.1 * i / 16) for i in range(17)]]
    c, s0 = math.cos(rot), math.sin(rot)
    at = lambda p: ((cx + (p[0] * c - p[1] * s0) * size) * k, (cy + (p[0] * s0 + p[1] * c) * size) * k)
    off = size * .05
    d.polygon([(a[0] + off * k, a[1] + off * k) for a in map(at, pts)], fill=(18, 14, 10, 150))
    d.polygon([at(p) for p in pts], fill=col)
    vein = tuple(int(v * .62) for v in col[:3]) + (255,)
    d.line([at((-.5, 0)), at((.42, 0))], fill=vein, width=max(1, int(size * .03 * k)))
    if kind == 0:
        for q in (-.2, 0, .2):
            for sg in (-1, 1):
                d.line([at((q, 0)), at((q + .14, sg * .22))], fill=vein, width=max(1, int(size * .018 * k)))


def scatter_leaves(x0, y0, palette, kinds, n, size):
    k = 3
    im = Image.new('RGBA', (512 * k, 512 * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    for _ in range(n):
        # 丸くそろえると、並べた時に円が見える
        a1 = rnd.random() * 6.28
        edge = .56 + .27 * math.sin(2 * a1 + y0 + x0) + .17 * math.sin(3 * a1 + x0 * .7)
        r1 = rnd.random() ** .7 * 236 * (edge if rnd.random() < .86 else 1)
        c = rnd.choice(palette)
        f = rnd.uniform(.72, 1.15)
        leaf(d, 256 + math.cos(a1) * r1, 256 + math.sin(a1) * r1, rnd.uniform(*size), rnd.random() * 6.28, tuple(int(min(255, v * f)) for v in c) + (255,), k, rnd.choice(kinds))
    q = np.asarray(im.resize((512, 512), Image.LANCZOS)).astype(np.float32) / 255
    put(x0, y0, q[..., :3], q[..., 3])


scatter_leaves(1024, 512, [(104, 76, 44), (122, 88, 48), (82, 62, 40), (110, 62, 40), (92, 84, 50)], [0, 0, 0, 1], 300, (13, 25))
scatter_leaves(1536, 512, [(146, 56, 34), (158, 82, 38), (164, 116, 48), (118, 42, 30), (104, 70, 44)], [1, 1, 2, 0], 290, (14, 27))

# ── 溝のふた、人孔のふた ─────────────────────────
k = 4
im = Image.new('RGBA', (256 * k, 256 * k), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
d.rectangle([4 * k, 20 * k, 252 * k, 236 * k], fill=(66, 62, 57, 255))
d.rectangle([10 * k, 28 * k, 246 * k, 228 * k], fill=(13, 12, 11, 255))
for i in range(13):
    xx = 16 + i * 18
    d.rectangle([xx * k, 28 * k, (xx + 8) * k, 228 * k], fill=(92, 84, 75, 255))
    d.line([(xx * k, 28 * k), (xx * k, 228 * k)], fill=(138, 130, 118, 255), width=k)
for yy in (84, 166):
    d.rectangle([10 * k, yy * k, 246 * k, (yy + 9) * k], fill=(84, 76, 68, 255))
q = np.asarray(im.resize((256, 256), Image.LANCZOS)).astype(np.float32) / 255
q[..., :3] *= (.6 + .6 * noise(256, 256, 9, 4, 51))[..., None]
put(0, 1024, q[..., :3], q[..., 3])


def manhole(x0, y0, square):
    im = Image.new('RGBA', (256 * k, 256 * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    c = 128 * k
    if square:
        d.rectangle([8 * k, 8 * k, 248 * k, 248 * k], fill=(58, 56, 53, 255))
        d.rectangle([15 * k, 15 * k, 241 * k, 241 * k], fill=(20, 19, 18, 255))
        d.rectangle([19 * k, 19 * k, 237 * k, 237 * k], fill=(88, 82, 75, 255))
        for i in range(11):
            for j in range(11):
                xx, yy = 32 + i * 19, 32 + j * 19
                if (i + j) % 2:
                    d.line([((xx - 6) * k, yy * k), ((xx + 6) * k, yy * k)], fill=(122, 114, 104, 255), width=3 * k)
                else:
                    d.line([(xx * k, (yy - 6) * k), (xx * k, (yy + 6) * k)], fill=(122, 114, 104, 255), width=3 * k)
        for yy in (34, 222):
            d.rounded_rectangle([110 * k, (yy - 5) * k, 146 * k, (yy + 5) * k], 5 * k, fill=(16, 15, 14, 255))
    else:
        for rr, col in ((122, (56, 54, 51)), (113, (20, 19, 18)), (109, (86, 80, 73)), (96, (62, 58, 53)), (92, (92, 86, 78))):
            d.ellipse([c - rr * k, c - rr * k, c + rr * k, c + rr * k], fill=col + (255,))
        for ring, n in ((78, 24), (62, 18), (46, 14)):
            for i in range(n):
                a0 = i * 2 * math.pi / n + ring
                d.arc([c - ring * k, c - ring * k, c + ring * k, c + ring * k], math.degrees(a0), math.degrees(a0 + 4.1 / n), fill=(54, 50, 46, 255), width=6 * k)
        d.ellipse([c - 32 * k, c - 32 * k, c + 32 * k, c + 32 * k], fill=(56, 52, 48, 255))
        f = font(ZEN, 21 * k)
        d.text((c, c - 13 * k), '汚水', font=f, fill=(124, 116, 106, 255), anchor='mm')
        d.text((c, c + 12 * k), 'No.27', font=font(BAR, 19 * k), fill=(124, 116, 106, 255), anchor='mm')
        for s1 in (-1, 1):
            d.rounded_rectangle([c + s1 * 101 * k - 4 * k, c - 9 * k, c + s1 * 101 * k + 4 * k, c + 9 * k], 3 * k, fill=(14, 13, 12, 255))
    q = np.asarray(im.resize((256, 256), Image.LANCZOS)).astype(np.float32) / 255
    rust = noise(256, 256, 8, 5, 52 + square)
    q[..., :3] *= (.62 + .55 * rust)[..., None]
    q[..., :3] = q[..., :3] * (1 - .4 * step(.55, .8, rust))[..., None] + np.array([.3, .17, .08]) * (.4 * step(.55, .8, rust) * .6)[..., None]
    put(x0, y0, q[..., :3], q[..., 3])


manhole(256, 1024, False)
manhole(0, 1280, True)

# 塗り直した舗装。角の丸い濃い四角と、縁の継ぎ目
x, y = grid(256, 256)
m = step(1.0, .96, np.maximum(np.abs(x), np.abs(y)) + (noise(256, 256, 12, 4, 61) - .5) * .05)
seam = m - step(.95, .9, np.maximum(np.abs(x), np.abs(y)) + (noise(256, 256, 12, 4, 61) - .5) * .05)
g = np.random.default_rng(6).random((256, 256)).astype(np.float32)
g = cv2.GaussianBlur(g, (0, 0), .8)
g = (g - g.min()) / (g.max() - g.min())
put(256, 1280, (.075 + .1 * g)[..., None] * np.array([1, .97, .93]) * (1 - seam * .6)[..., None], m * .88)

# ── 路面の文字と線 ───────────────────────────────
WHITE, YELLOW = (.72, .71, .67), (.72, .5, .1)
k = 4
im = Image.new('L', (256 * k, 256 * k), 0)
d = ImageDraw.Draw(im)
d.polygon([(128 * k, 8 * k), (196 * k, 104 * k), (152 * k, 104 * k), (152 * k, 248 * k), (104 * k, 248 * k), (104 * k, 104 * k), (60 * k, 104 * k)], fill=255)
put(512, 1024, flat(256, 256, WHITE), worn(np.asarray(im.resize((256, 256), Image.LANCZOS)).astype(np.float32) / 255, 71))
put(768, 1024, flat(256, 256, WHITE), worn(text_mask(256, 256, [('07', BAR, 236, 128, 128, 0, 1.15)]), 72))
put(512, 1280, flat(256, 256, WHITE), worn(text_mask(256, 256, [('止', ZEN, 118, 128, 66, 0, 1.5), ('まれ', ZEN, 104, 128, 190, 0, 1.1)]), 73))
put(768, 1280, flat(256, 256, WHITE), worn(text_mask(256, 256, [('搬入', ZEN, 112, 128, 70, 0, 1.0), ('ENTRY', BAR, 92, 128, 192, 0, 1.15)]), 74))
yy, xx = np.mgrid[0:256, 0:256]
st = (((xx + yy) / 64) % 1 < .5).astype(np.float32)
put(1024, 1024, flat(256, 256, YELLOW), worn(cv2.GaussianBlur(st, (0, 0), .7), 75, .6))
lane = np.zeros((256, 64), np.float32)
lane[:, 14:50] = 1
put(1280, 1024, flat(64, 256, WHITE), worn(cv2.GaussianBlur(lane, (0, 0), .7), 76, .6, 4))
lane = np.zeros((256, 64), np.float32)
lane[:, 8:24] = lane[:, 40:56] = 1
put(1344, 1024, flat(64, 256, YELLOW), worn(cv2.GaussianBlur(lane, (0, 0), .7), 77, .6, 4))
ring = np.zeros((256 * 3, 256 * 3), np.uint8)
cv2.circle(ring, (384, 384), 340, 255, 42, cv2.LINE_AA)
cv2.line(ring, (270, 230), (270, 538), 255, 56)
cv2.line(ring, (498, 230), (498, 538), 255, 56)
cv2.line(ring, (270, 384), (498, 384), 255, 56)
put(1024, 1280, flat(256, 256, WHITE), worn(cv2.resize(ring, (256, 256), interpolation=cv2.INTER_AREA).astype(np.float32) / 255, 78))

# 横断の白線4本、停止線
bars = np.zeros((256, 128), np.float32)
for i in range(4):
    bars[i * 64 + 14:i * 64 + 50, 2:126] = 1
put(1408, 1024, flat(128, 256, WHITE), worn(cv2.GaussianBlur(bars, (0, 0), .7), 79, .62))

# 吹き溜まり(砂、雪、土)。白で描き、置く時に色を掛ける
x, y = grid(512, 512)
n = noise(512, 512, 5, 6, 81)
rip = .5 + .5 * np.sin((y * 26 + n * 9 + x * 3))
dr = step(.98, .2, np.hypot(x, y) + (n - .5) * .85)
put(1536, 1024, (.74 + .26 * (rip * .5 + noise(512, 512, 60, 2, 82) * .5))[..., None] * np.ones(3), np.clip(dr * (.5 + .5 * n + .2 * rip) * 1.2, 0, 1))


# ── 落書き ───────────────────────────────────────
def spray(w, h, lines, cols, seed, drips=6):
    """縁のぼけた太い文字に、縁取り、飛沫、たれを足す"""
    rgb = np.zeros((h, w, 3), np.float32)
    al = np.zeros((h, w), np.float32)
    for (ln, off), col in zip(lines, cols):
        m = text_mask(w, h, ln)
        if off:
            m = cv2.dilate(m, np.ones((off, off), np.uint8))
        m = np.clip(cv2.GaussianBlur(m, (0, 0), 1.3) * 1.25, 0, 1)
        m *= .84 + .16 * noise(w, h, 50, 2, seed)
        rgb = rgb * (1 - m[..., None]) + np.array(col, np.float32) * m[..., None]
        al = al + m * (1 - al)
    r = np.random.default_rng(seed)
    ys, xs = np.nonzero(al > .7)
    layer = np.zeros((h, w), np.float32)
    for _ in range(drips):
        i = r.integers(len(xs))
        cv2.line(layer, (int(xs[i]), int(ys[i])), (int(xs[i]), int(min(h - 2, ys[i] + r.integers(14, 60)))), .85, 2, cv2.LINE_AA)
    for _ in range(260):
        i = r.integers(len(xs))
        cv2.circle(layer, (int(xs[i] + r.normal(0, 16)), int(ys[i] + r.normal(0, 16))), 1, float(r.uniform(.1, .5)), -1, cv2.LINE_AA)
    c = np.array(cols[-1], np.float32)
    add = layer * (1 - al)
    rgb = np.where((add > .01)[..., None], c, rgb)
    al = np.clip(al + add, 0, 1)
    al *= .55 + .45 * step(.2, .5, noise(w, h, 9, 5, seed + 3))
    return rgb, al


T1 = [('無法地帯', ZEN, 104, 256, 128, 4, 1.05)]
put(0, 1536, *spray(512, 256, [(T1, 17), (T1, 0)], [(.05, .05, .06), (.78, .2, .1)], 91))
T2 = [('KAZE', BAR, 178, 250, 120, -5, 1.28), ('参上', ZEN, 46, 438, 214, -5, 1)]
put(0, 1792, *spray(512, 256, [(T2, 15), (T2, 0)], [(.86, .84, .78), (.07, .2, .36)], 95))


def stencil(x0, y0, big, small, col, seed, frame):
    m = text_mask(512, 256, [(big, ZEN, 92, 256, 104, 0, 1.0), (small, BAR, 50, 256, 196, 0, 1.25)])
    # 型抜きのつなぎ目
    for xx in range(70, 512, 92):
        m[:, xx:xx + 4] = 0
    if frame:
        for t0 in (0, ):
            cv2.rectangle(m, (26, 26), (486, 232), 1.0, 8, cv2.LINE_AA)
    over = np.clip(cv2.GaussianBlur(m, (0, 0), 5) * .22, 0, .2)
    put(x0, y0, flat(512, 256, col), np.maximum(worn(np.clip(cv2.GaussianBlur(m, (0, 0), 1) * 1.1, 0, 1), seed, .66), over))


stencil(512, 1536, '封鎖区域', 'QUARANTINE ZONE', (.62, .13, .08), 97, True)
stencil(512, 1792, '第三倉庫', 'WAREHOUSE No.3', (.74, .72, .66), 98, False)


# ── 張り紙 ───────────────────────────────────────
def poster(x0, y0, w, h, bg, draws, seed):
    k = 4
    im = Image.new('RGB', (w * k, h * k), bg)
    d = ImageDraw.Draw(im)
    for kind, *args in draws:
        if kind == 'rect':
            bx, col = args
            d.rectangle([v * k for v in bx], fill=col)
        elif kind == 'ring':
            bx, col, ww = args
            d.ellipse([v * k for v in bx], outline=col, width=ww * k)
        elif kind == 'disc':
            bx, col = args
            d.ellipse([v * k for v in bx], fill=col)
        elif kind == 'poly':
            pts, col = args
            d.polygon([(p[0] * k, p[1] * k) for p in pts], fill=col)
        elif kind == 'rows':
            x1, y1, x2, n, gap, col = args
            for i in range(n):
                d.rectangle([x1 * k, (y1 + i * gap) * k, (x2 - (i * 37 % 23)) * k, (y1 + i * gap + 2) * k], fill=col)
        else:
            s, f, size, cx, cy, col = args
            d.text((cx * k, cy * k), s, font=font(f, int(size * k)), fill=col, anchor='mm')
    q = np.asarray(im.resize((w, h), Image.LANCZOS)).astype(np.float32) / 255
    n = noise(w, h, 5, 5, seed)
    q = q * (.74 + .3 * n)[..., None]
    q = q * .92 + np.array([.3, .25, .16]) * .08
    for xx in (w // 2, ):
        q[:, xx - 1:xx + 1] *= .86
    q[h // 2 - 1:h // 2 + 1] *= .86
    al = np.ones((h, w), np.float32)
    gx, gy = grid(w, h)
    e = np.minimum(1 - np.abs(gx), (1 - np.abs(gy)) * h / w)
    al *= step(.0, .012, e - np.clip(noise(w, h, 7, 4, seed + 7) - .62, 0, 1) * .55)
    put(x0, y0, q, al)


K, R, CR, NV, GR, OC = (28, 26, 24), (168, 36, 28), (228, 220, 200), (28, 48, 82), (40, 86, 60), (202, 142, 44)
PW, PH = 128, 170
posters = [
    (CR, [('disc', (20, 26, 108, 114), R), ('poly', [(14, 118), (52, 66), (74, 96), (92, 78), (120, 118)], NV), ('text', '夏祭', ZEN, 46, 64, 138, K), ('text', '八月十三日', IBM, 10, 64, 162, K)]),
    (NV, [('poly', [(0, 120), (40, 72), (66, 104), (96, 60), (128, 112), (128, 170), (0, 170)], (64, 96, 128)), ('disc', (78, 16, 108, 46), CR), ('text', '北航路', ZEN, 32, 64, 132, CR), ('text', 'NORTH LINE', BAR, 16, 64, 156, OC)]),
    (CR, [('rect', (0, 0, 128, 34), R), ('text', '求人', ZEN, 26, 64, 16, CR), ('text', '倉庫作業', IBM, 21, 64, 54, K), ('text', '日払 可', ZEN, 24, 64, 86, R), ('rows', 16, 110, 112, 5, 10, (90, 86, 78))]),
    ((224, 190, 60), [('poly', [(64, 16), (118, 106), (10, 106)], K), ('poly', [(64, 34), (102, 98), (26, 98)], (224, 190, 60)), ('text', '!', BAR, 60, 64, 74, K), ('text', '立入禁止', ZEN, 27, 64, 130, K), ('text', 'KEEP OUT', BAR, 17, 64, 155, K)]),
    (GR, [('rect', (8, 8, 120, 162), CR), ('text', '安全第一', ZEN, 26, 64, 34, GR), ('disc', (34, 52, 94, 112), GR), ('rect', (58, 62, 70, 102), CR), ('rect', (44, 76, 84, 88), CR), ('rows', 20, 124, 108, 4, 9, (90, 96, 88))]),
    (CR, [('text', '尋ね人', ZEN, 30, 64, 22, K), ('rect', (30, 42, 98, 112), (150, 146, 136)), ('disc', (50, 52, 78, 82), (84, 80, 74)), ('poly', [(38, 112), (48, 86), (80, 86), (90, 112)], (84, 80, 74)), ('rows', 16, 122, 112, 5, 9, (80, 76, 70))]),
    (R, [('ring', (26, 20, 102, 96), CR, 7), ('text', '湯', ZEN, 50, 64, 56, CR), ('text', '朝六時より', IBM, 17, 64, 120, CR), ('text', '大浴場', ZEN, 26, 64, 146, CR)]),
    ((46, 42, 40), [('rect', (10, 12, 118, 108), (120, 40, 34)), ('disc', (40, 24, 88, 72), CR), ('poly', [(0, 108), (30, 74), (62, 108)], K), ('text', '夜の波止場', ZEN, 21, 64, 124, CR), ('text', '近日公開', IBM, 14, 64, 148, OC)]),
    ((236, 232, 222), [('text', '貸店舗', ZEN, 34, 64, 34, NV), ('rect', (12, 60, 116, 62), NV), ('rows', 18, 74, 110, 4, 11, (96, 94, 88)), ('text', '03-XXXX', BAR, 26, 64, 140, R)]),
    (OC, [('poly', [(0, 0), (128, 0), (0, 128)], R), ('text', '大売出', ZEN, 35, 64, 70, CR), ('text', '本日限り', IBM, 20, 64, 120, K), ('text', 'SALE', BAR, 26, 64, 148, K)]),
    (CR, [('text', '配給所', ZEN, 33, 64, 30, K), ('poly', [(24, 74), (82, 74), (82, 56), (110, 86), (82, 116), (82, 98), (24, 98)], R), ('rows', 18, 126, 110, 4, 9, (88, 84, 76))]),
    (NV, [('disc', (24, 16, 104, 96), (210, 196, 150)), ('poly', [(0, 96), (128, 78), (128, 170), (0, 170)], (16, 24, 40)), ('text', '灯台守', ZEN, 32, 64, 120, CR), ('text', '第四回', IBM, 14, 64, 148, OC)]),
]
for i, (bg, draws) in enumerate(posters):
    poster(1024 + (i % 4) * 128, 1536 + (i // 4) * 170, PW, PH, bg, draws, 110 + i * 9)

# ── 弾の跡 ───────────────────────────────────────
k = 3
chip = np.zeros((256 * k, 256 * k), np.float32)
hole = chip.copy()
for _ in range(13):
    cx, cy, rr = rnd.gauss(128, 52), rnd.gauss(128, 46), rnd.uniform(5, 9)
    if not (22 < cx < 234 and 22 < cy < 234):
        continue
    pts = [(int((cx + math.cos(a1) * rr * 1.9 * rnd.uniform(.6, 1.3)) * k), int((cy + math.sin(a1) * rr * 1.9 * rnd.uniform(.6, 1.3)) * k)) for a1 in [i * 2 * math.pi / 11 for i in range(11)]]
    cv2.fillPoly(chip, [np.array(pts)], .95, cv2.LINE_AA)
    cv2.circle(hole, (int(cx * k), int(cy * k)), int(rr * .62 * k), 1.0, -1, cv2.LINE_AA)
chip, hole = (cv2.resize(v, (256, 256), interpolation=cv2.INTER_AREA) for v in (chip, hole))
halo = np.clip(cv2.GaussianBlur(chip, (0, 0), 7) * .55, 0, 1)
rgb = flat(256, 256, (.1, .09, .08)) * (1 - chip[..., None]) + np.array([.52, .49, .44]) * chip[..., None]
rgb = rgb * (1 - hole[..., None]) + np.array([.02, .02, .02]) * hole[..., None]
put(1536, 1536, rgb, np.clip(np.maximum(chip, halo), 0, 1))

# 接地の陰。左半分は帯(上が濃い)、右は四隅用、下は丸
q = np.linspace(1, 0, 126, dtype=np.float32)
put(1792, 1536, flat(128, 128, (0, 0, 0)), np.pad(np.broadcast_to((q ** 1.7)[:, None], (126, 128)), ((1, 1), (0, 0)), mode='edge'))
yy, xx = np.mgrid[0:128, 0:128].astype(np.float32) / 127
put(1920, 1536, flat(128, 128, (0, 0, 0)), np.clip(1 - np.hypot(xx, yy), 0, 1) ** 1.7)
x, y = grid(128, 128)
put(1792, 1664, flat(128, 128, (0, 0, 0)), np.clip(1 - np.hypot(x, y), 0, 1) ** 1.3)

# 苔の縁、雨だれ
x, y = grid(256, 256)
n = noise(256, 256, 9, 6, 131)
put(1536, 1792, np.array([.2, .24, .09]) * (.55 + .7 * noise(256, 256, 40, 3, 132))[..., None], step(.98, .3, np.hypot(x, y) + (n - .42) * 1.15) * .9)
run = np.zeros((256, 256), np.float32)
for _ in range(34):
    cx, ln, ww = rnd.uniform(14, 242), rnd.uniform(70, 250), rnd.uniform(1.5, 7)
    yy = np.arange(256, dtype=np.float32)
    body = np.exp(-((np.arange(256, dtype=np.float32)[None] - cx - np.sin(yy / 37 + cx)[:, None] * 1.5) / ww) ** 2) * step(ln, ln * .25, yy)[:, None]
    run = np.maximum(run, body * rnd.uniform(.3, .85))
put(1792, 1792, flat(256, 256, (.13, .085, .05)), run * (.6 + .4 * noise(256, 256, 20, 3, 133)) * step(1, .85, np.abs(x)))

# 紙くずと煙草の吸い殻
k = 4
im = Image.new('RGBA', (128 * k, 128 * k), (0, 0, 0, 0))
d = ImageDraw.Draw(im)
for _ in range(5):
    cx, cy, a1, w1, h1 = rnd.uniform(28, 100), rnd.uniform(28, 100), rnd.random() * 3, rnd.uniform(9, 17), rnd.uniform(6, 12)
    pts = [(cx + (sx * w1 * math.cos(a1) - sy * h1 * math.sin(a1)) * rnd.uniform(.8, 1.1), cy + (sx * w1 * math.sin(a1) + sy * h1 * math.cos(a1)) * rnd.uniform(.8, 1.1)) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    d.polygon([((p[0] + 2) * k, (p[1] + 2) * k) for p in pts], fill=(20, 18, 16, 130))
    v = rnd.randint(170, 214)
    d.polygon([(p[0] * k, p[1] * k) for p in pts], fill=(v, v - 6, v - 18, 255))
for _ in range(9):
    cx, cy, a1 = rnd.uniform(14, 114), rnd.uniform(14, 114), rnd.random() * 6.28
    d.line([(cx * k, cy * k), ((cx + math.cos(a1) * 6) * k, (cy + math.sin(a1) * 6) * k)], fill=(206, 200, 186, 255), width=2 * k)
    d.line([((cx + math.cos(a1) * 6) * k, (cy + math.sin(a1) * 6) * k), ((cx + math.cos(a1) * 9) * k, (cy + math.sin(a1) * 9) * k)], fill=(170, 112, 56, 255), width=2 * k)
q = np.asarray(im.resize((128, 128), Image.LANCZOS)).astype(np.float32) / 255
put(1920, 1664, q[..., :3], q[..., 3])

# 抜いた所の色が縮小で滲まないよう、色を外へ広げる
a = sheet[..., 3]
acc, wg = sheet[..., :3] * np.minimum(a, 1)[..., None], np.minimum(a, 1)
out = sheet[..., :3].copy()
need = a < .02
for s1 in (2, 6, 16):
    w2 = cv2.GaussianBlur(wg, (0, 0), s1)
    c2 = cv2.GaussianBlur(acc, (0, 0), s1)
    ok = need & (w2 > 1e-3)
    out[ok] = (c2 / np.maximum(w2, 1e-5)[..., None])[ok]
    need &= ~ok
sheet[..., :3] = out
im = Image.fromarray((np.clip(sheet, 0, 1) * 255).astype(np.uint8), 'RGBA')
p = os.path.join(OUT, 'decals.webp')
im.save(p, quality=78, alpha_quality=75, method=6, exact=True)
print('decals.webp', os.path.getsize(p))
