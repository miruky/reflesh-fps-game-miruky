"""低くて広い遮蔽物と、背の高い遮蔽物。どれも slice で大きさを変える前提で、中央に何も置かない。"""
import math
import random

from cover import both


def deck(m, l):
    """木の舞台。上は板、横は腰板"""
    m.box((0, .44, 0), (1.9, .88, 1.9), 'woodDark', 'y', bevel=0)
    m.box((0, .94, 0), (2.0, .12, 2.0), 'wood', 'x', bevel=.015)
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * .93, .44, z * .93), (.14, .88, .14), 'timber', 'y', bevel=.015)
    for s in (-1, 1):
        m.box((0, .82, s * .965), (1.72, .1, .05), 'timber', 'x', bevel=.01, detail=True)
        m.box((s * .965, .82, 0), (.05, .1, 1.72), 'timber', 'z', bevel=.01, detail=True)
        m.box((0, .07, s * .96), (1.72, .14, .05), 'timber', 'x', bevel=.01, detail=True)
        m.box((s * .96, .07, 0), (.05, .14, 1.72), 'timber', 'z', bevel=.01, detail=True)


def dock(m, l):
    """荷捌きの台。角に鉄の縁と、黄黒の印"""
    m.box((0, .5, 0), (1.96, 1, 1.96), 'concrete', bevel=.01)
    for s in (-1, 1):
        m.box((0, .955, s * .975), (2.0, .1, .05), 'rust', 'x', bevel=.008)
        m.box((s * .975, .955, 0), (.05, .1, 1.9), 'rust', 'z', bevel=.008)
        for x in (-.72, .72):
            m.box((x, .6, s * 1.0), (.16, .42, .1), 'rubber', bevel=.03, detail=True)
            m.box((s * 1.0, .6, x), (.1, .42, .16), 'rubber', bevel=.03, detail=True)
        m.quad((0, .82, s * .983), .9, .14, 'tech', 'hazard', 'z' if s > 0 else '-z')
        m.quad((s * .983, .82, 0), .9, .14, 'tech', 'hazard', 'x' if s > 0 else '-x')


def plinth(layer, cap):
    """石の基壇"""
    def f(m, l):
        m.box((0, .5, 0), (1.86, .8, 1.86), layer, bevel=0)
        m.box((0, .1, 0), (2.0, .2, 2.0), cap, bevel=.03)
        m.box((0, .93, 0), (2.02, .14, 2.02), cap, bevel=.035)
        m.box((0, .83, 0), (1.93, .07, 1.93), cap, bevel=.02, detail=True)
    return f


def lumber(m, l):
    """角材の束。1列ずつ段を変える"""
    r = random.Random(3)
    rows, cols = (2, 2) if l else (6, 7)
    for y in range(rows):
        for z in range(cols):
            d = 1.5 / cols
            h = .9 / rows
            j = r.random() * .05
            m.box((j, .1 + h * (y + .5), -.75 + d * (z + .5)), (2.0 - j * 2, h * .94, d * .94), 'timber' if r.random() < .6 else 'wood', 'x', bevel=0)
    for x in (-.7, .7):
        m.box((x, .05, 0), (.12, .1, 1.5), 'timber', 'z', bevel=0)
        for s in (-1, 1):
            m.box((x, .55, s * .755), (.05, .92, .01), 'metal', bevel=0, detail=True)
        m.box((x, 1.005, 0), (.05, .01, 1.52), 'metal', bevel=0, detail=True)


def girders(m, l):
    """H形の鋼材の束"""
    for y in range(2):
        for z in range(3):
            cy, cz = .1 + .45 * y + .22, -.5 + z * .5
            m.box((0, cy, cz), (2.4, .4, .03), 'paint' if (y + z) % 2 else 'rust', 'x', 1 if (y + z) % 2 else 0, 0, detail=z == 1)
            for s in (-1, 1):
                m.box((0, cy + s * .205, cz), (2.4, .03, .4), 'paint' if (y + z) % 2 else 'rust', 'x', 1 if (y + z) % 2 else 0, 0)
    for x in (-.8, .8):
        m.box((x, .05, 0), (.12, .1, 1.5), 'timber', 'z', bevel=.01)


def skip(fill):
    """鉄の箱。中に土や瓦礫"""
    def f(m, l):
        w, h, d = 2.4, 1.0, 1.6
        for s in (-1, 1):
            m.box((0, .52, s * (d / 2 - .05)), (w - .04, .92, .06), 'paint', 'x', 1, 0)
            m.box((s * (w / 2 - .05), .52, 0), (.06, .92, d - .04), 'paint', 'z', 1, 0)
            m.box((0, h - .04, s * (d / 2 - .05)), (w, .08, .1), 'paint', 'x', 1, .015)
            m.box((s * (w / 2 - .05), h - .04, 0), (.1, .08, d), 'paint', 'z', 1, .015)
            for x in (-.6, 0, .6):
                m.box((x, .5, s * (d / 2 - .01)), (.07, .86, .04), 'paint', 'y', 1, .008, detail=True)
            for z in (-.35, .35):
                m.box((s * (w / 2 - .01), .5, z), (.04, .86, .07), 'paint', 'y', 1, .008, detail=True)
            m.box((0, .06, s * (d / 2 - .25)), (w - .2, .12, .14), 'rust', 'x', bevel=.01)
            m.quad((-.85, .74, s * (d / 2 + .0)), .34, .1, 'tech', 'hazard', 'z' if s > 0 else '-z', detail=True)
        r = random.Random(7)
        n = 2 if l else 5
        g = [[((c / n - .5) * (w - .16), .88 + (.05 + r.random() * .07 if 0 < c < n and 0 < q < n else 0), (q / n - .5) * (d - .16)) for c in range(n + 1)] for q in range(n + 1)]
        m.cloth(g, fill, double=False)
    return f


def gabion(m, l):
    """石を詰めた金網の箱"""
    r = random.Random(11)
    m.box((0, .5, 0), (.9, .94, .9), 'rock', bevel=0)
    for i in range(0 if l else 30):
        a = i % 5
        s = .18 + r.random() * .16
        u, v = r.random() * .8 - .4, r.random() * .8 - .4
        c = [(u, .5 + v, .45), (u, .5 + v, -.45), (.45, .5 + v, u), (-.45, .5 + v, u), (u, .94, v)][a]
        m.box(c, (s, s * .8, s), 'rock', bevel=s * .2, rot=(r.random() * 90, r.random() * 90, r.random() * 90))
    for a in range(4):
        def t(p):
            for _ in range(a):
                p = (p[2], p[1], -p[0])
            return p
        for k in range(5):
            x = -.5 + k * .25
            m.tube([t((x, 0, .5)), t((x, 1, .5))], .005, 3, 'metal', detail=True, caps=False)
            m.tube([t((-.5, k * .25, .5)), t((.5, k * .25, .5))], .005, 3, 'metal', detail=True, caps=False)


def brick_pallet(m, l):
    """パレットに積んだ煉瓦。帯で締めてある"""
    for z in (-.34, .34):
        m.box((0, .06, z), (1.0, .12, .12), 'timber', 'x', bevel=0)
    m.box((0, .13, 0), (1.0, .03, .9), 'wood', 'x', bevel=0)
    m.box((0, .57, 0), (.96, .86, .88), 'brick', bevel=.006)
    for x in (-.24, .24):
        m.box((x, .575, 0), (.03, .88, .9), 'rubber', bevel=0, detail=True)
    for i in range(3):
        m.box((-.2 + i * .25, 1.02, .1 - i * .16), (.21, .06, .1), 'brick', rot=(0, 20 * i, 0), bevel=.006, detail=True)


def sacks(m, l):
    """パレットに積んだ袋"""
    for z in (-.34, .34):
        m.box((0, .06, z), (1.16, .12, .12), 'timber', 'x', bevel=0)
    r = random.Random(5)
    n = 2 if l else 5
    for y in range(n):
        h = .88 / n
        for k in range(2):
            z = (-.21, .21)[k]
            m.box((r.random() * .03, .13 + h * (y + .5), z), (1.08 + r.random() * .05, h * 1.02, .44), 'burlap', 'x', bevel=min(.06, h * .4), seg=1, back=(0, 0, 1 - 2 * k))


def barrel_rack(m, l):
    """横に寝かせた樽の段"""
    for z in (-.36, .36):
        m.box((0, .05, z), (1.0, .1, .12), 'timber', 'x', bevel=.01)
    m.tube([(0, .52, -.48), (0, .52, -.25), (0, .52, .25), (0, .52, .48)], [.36, .43, .43, .36], 14, 'woodDark', cap_layer='wood')
    for z in (-.42, -.2, .2, .42):
        m.tube([(0, .52, z - .02), (0, .52, z + .02)], .385 if abs(z) > .3 else .44, 14, 'rust', caps=False, detail=True)


def hut(wall, trim, base, sign, lit, grid=True, flat=True, awn=False):
    """背の高い箱に使う小さな建屋。上は平ら(乗れる)"""
    def f(m, l):
        w, h, d = 3.0, 3.0, 2.6
        m.box((0, h / 2, 0), (w - .16, h - .1, d - .16), wall, 'y' if 'wood' in wall else None, 1 if wall == 'plankPaint' else 0, 0)
        m.box((0, .14, 0), (w, .28, d), base, bevel=.02)
        for x in (-1, 1):
            for z in (-1, 1):
                m.box((x * (w / 2 - .09), h / 2, z * (d / 2 - .09)), (.18, h - .04, .18), trim, 'y', bevel=.015)
        m.box((0, h - .07, 0), (w + .24, .14, d + .24), trim, 'x', bevel=.02)
        m.box((0, h - .2, 0), (w + .08, .1, d + .08), trim, 'x', bevel=.01, detail=True)
        m.box((0, h * .62, 0), (w - .1, .09, d - .1), trim, 'x', bevel=.01, detail=True)
        for s in (-1, 1):
            fz, fx = ('z', 'x') if s > 0 else ('-z', '-x')
            # 戸
            m.box((-.62, 1.08, s * (d / 2 - .07)), (1.0, 1.72, .05), 'woodDark', 'y', bevel=0)
            for x in (-1.14, -.1):
                m.box((x, 1.1, s * (d / 2 - .05)), (.09, 1.86, .1), trim, 'y', bevel=.01)
            m.box((-.62, 2.02, s * (d / 2 - .05)), (1.2, .1, .12), trim, 'x', bevel=.01)
            m.box((-.28, 1.05, s * (d / 2 - .03)), (.04, .16, .05), 'metal', bevel=.008, detail=True)
            # 窓
            m.quad((.68, 1.36, s * (d / 2 - .072)), .84, .9, 'plaster' if lit else 'glass', None, fz, emis=130 if lit else 0)
            for x in (.24, 1.12):
                m.box((x, 1.36, s * (d / 2 - .05)), (.07, 1.02, .1), trim, 'y', bevel=.01)
            for y in (.88, 1.84):
                m.box((.68, y, s * (d / 2 - .04)), (.98, .08, .14), trim, 'x', bevel=.01)
            for k in range(3 if grid else 1):
                m.box((.68 + (k - 1) * .22 if grid else .68, 1.36, s * (d / 2 - .06)), (.03, .92, .04), trim, 'y', bevel=0, detail=True)
            if grid:
                m.box((.68, 1.36, s * (d / 2 - .06)), (.86, .03, .04), trim, 'x', bevel=0, detail=True)
            if sign:
                m.quad((0, h * .62 + .42, s * (d / 2 - .03)), 1.9, .42, 'boards', sign, fz, emis=50)
                m.box((0, h * .62 + .42, s * (d / 2 - .055)), (2.0, .52, .04), trim, 'x', bevel=.008)
            # 脇の窓
            m.quad((s * (w / 2 - .072), 1.5, 0), .9, .7, 'plaster' if lit else 'glass', None, fx, emis=110 if lit else 0)
            for z in (-.48, .48):
                m.box((s * (w / 2 - .05), 1.5, z), (.1, .84, .07), trim, 'y', bevel=.01, detail=True)
            for y in (1.12, 1.88):
                m.box((s * (w / 2 - .05), y, 0), (.12, .07, 1.04), trim, 'z', bevel=.01, detail=True)
            m.box((s * (w / 2 - .06), 1.5, 0), (.05, .7, .04), trim, 'y', bevel=0, detail=True)
            if awn:
                g = [[(x * 1.3, 2.34, s * (d / 2 - .05)) for x in (-1, 0, 1)], [(x * 1.34, 2.12, s * (d / 2 + .22)) for x in (-1, 0, 1)]]
                m.cloth(g, 'canvas', tint=1)
    return f


def tent(m, l):
    """軍用の天幕。上の面は判定より少し低い布"""
    w, h, d = 4.0, 2.6, 3.2
    for s in (-1, 1):
        g = [[(-w / 2 + w * c / 6, y - (.05 if c % 2 else 0), s * z) for c in range(7)] for y, z in ((h, 0), (h * .97, d * .26), (h * .86, d / 2), (h * .45, d / 2 + .03), (0, d / 2 + .06))]
        if s < 0:
            g = [row[::-1] for row in g]
        m.cloth(g, 'canvas', tint=1, double=False, metres=.9)
        vs = [(s * w / 2, 0, -d / 2 - .04), (s * w / 2, h * .86, -d / 2), (s * w / 2, h * .97, -d * .26), (s * w / 2, h, 0), (s * w / 2, h * .97, d * .26), (s * w / 2, h * .86, d / 2), (s * w / 2, 0, d / 2 + .04)]
        m.mesh(vs, [tuple(range(len(vs)))], 'canvas', 1)
        m.box((s * (w / 2 + .012), .95, 0), (.02, 1.9, 1.1), 'rubber', bevel=0)
        m.box((s * (w / 2 + .03), 1.95, 0), (.03, .1, 1.25), 'canvas', None, 1, .01, detail=True)
        for x in (-1.5, 0, 1.5):
            m.tube([(x, h * .86, s * d / 2), (x, .02, s * (d / 2 + .7))], .008, 3, 'burlap', detail=True, caps=False)
    m.quad((0, 1.3, d / 2 + .06), .8, .8, 'tech', 'stencilB', 'z', tint=1, detail=True)


def cold_box(m, l):
    """冷凍庫"""
    w, h, d = 2.4, 2.2, 1.6
    m.box((0, h / 2, 0), (w, h, d), 'paint', None, 1, .03)
    for s in (-1, 1):
        f = 'z' if s > 0 else '-z'
        for x in (-.58, .58):
            m.box((x, h * .5, s * (d / 2 + .01)), (1.08, h - .3, .05), 'paint', None, 1, .02)
            m.box((x + (.42 if x < 0 else -.42), h * .52, s * (d / 2 + .06)), (.05, .5, .05), 'metal', 'y', bevel=.012, detail=True)
        m.quad((0, h - .1, s * (d / 2 + .004)), 1.4, .13, 'tech', 'grilleCar', f, detail=True)
        m.quad((-.58, h * .68, s * (d / 2 + .037)), .5, .2, 'boards', 'sake', f, detail=True)
    m.quad((w / 2 + .003, h * .6, 0), .9, .9, 'tech', 'louver', 'x', tint=1)
    m.quad((-w / 2 - .003, h * .6, 0), .9, .9, 'tech', 'louver', '-x', tint=1)


def rack(m, l):
    """倉庫の棚。中は箱で埋まっている"""
    w, h, d = 2.6, 3.0, 1.2
    for x in (-1, 1):
        for z in (-1, 1):
            m.box((x * (w / 2 - .04), h / 2, z * (d / 2 - .04)), (.08, h, .08), 'paint', 'y', 1, .008)
    r = random.Random(21)
    for k in range(3):
        y = .12 + k * .98
        for z in (-1, 1):
            m.box((0, y, z * (d / 2 - .04)), (w - .1, .12, .05), 'paint', 'x', 1, .008)
        m.box((0, y + .05, 0), (w - .12, .03, d - .12), 'wood', 'z', bevel=0)
        if l:
            m.box((0, y + .4, 0), (w - .2, .66, d - .24), ('cardboard', 'plankPaint', 'woodDark')[k], 'x', 1, 0)
            continue
        x = -w / 2 + .12
        while x < w / 2 - .3:
            ww = .42 + r.random() * .4
            ww = min(ww, w / 2 - .12 - x)
            hh = .5 + r.random() * .32
            m.box((x + ww / 2, y + .07 + hh / 2, 0), (ww - .03, hh, d - .2 - r.random() * .1), ('cardboard', 'plankPaint', 'woodDark', 'canvas')[r.randrange(4)], 'x', 1, .01)
            x += ww
    m.box((0, h - .04, 0), (w, .08, d), 'paint', 'x', 1, .01)


def pillar_block(layer, cap):
    """崩れた壁や台座のような石の塊。3m 角"""
    def f(m, l):
        m.box((0, 1.5, 0), (2.8, 3.0, 2.8), layer, bevel=0)
        m.box((0, .22, 0), (3.0, .44, 3.0), cap, bevel=.04)
        m.box((0, 2.86, 0), (3.02, .28, 3.02), cap, bevel=.05)
        m.box((0, 2.62, 0), (2.92, .14, 2.92), cap, bevel=.03, detail=True)
        for x in (-1, 1):
            for z in (-1, 1):
                m.box((x * 1.3, 1.5, z * 1.3), (.34, 2.2, .34), cap, bevel=.03)
        for s in (-1, 1):
            # 伸ばして使うので、中に丸い飾りを置かない
            for a in (-.78, .78):
                m.box((a, 1.52, s * 1.42), (.13, 1.69, .1), cap, 'y', bevel=.02, detail=True)
                m.box((0, 1.52 + a, s * 1.42), (1.69, .13, .1), cap, 'x', bevel=.02, detail=True)
                m.box((s * 1.42, 1.52, a), (.1, 1.69, .13), cap, 'y', bevel=.02, detail=True)
                m.box((s * 1.42, 1.52 + a, 0), (.1, .13, 1.69), cap, 'z', bevel=.02, detail=True)
    return f


def mooring(m, l):
    """大きな係船柱と丸太の束(港の杭)"""
    for x, z, h in ((-.3, -.28, 1.0), (.3, -.25, .96), (0, .3, 1.04)):
        m.cyl((x, 0, z), .27, h, 10, 'barkPine', r1=.25, cap_layer='timber')
    for y in (.3, .8):
        m.tube([(.62 * math.cos(a), y, .62 * math.sin(a)) for a in [2 * math.pi * k / 12 for k in range(13)]], .035, 5, 'burlap', caps=False)


def all_cover2():
    return [
        both('deck', deck, (.16, .16, .16)), both('dock', dock, (.9, .45, .9)),
        both('plinthStone', plinth('masonry', 'rock'), (.2, .24, .2)), both('plinthSand', plinth('sandstone', 'sandstone'), (.2, .24, .2)), both('plinthBrick', plinth('brick', 'concrete'), (.2, .24, .2)), both('plinthRuin', plinth('concreteOld', 'concreteOld'), (.2, .24, .2)),
        both('lumber', lumber, (.3, 0, 0)), both('girders', girders, (.4, 0, 0)), both('skipSoil', skip('soil'), (.3, .2, .3)), both('skipRock', skip('rock'), (.3, .2, .3)),
        both('gabion', gabion), both('brickPallet', brick_pallet), both('sacks', sacks), both('barrelRack', barrel_rack),
        both('hutJapan', hut('woodDark', 'timber', 'rock', 'sake', True), (1.3, .6, .9)), both('hutOnsen', hut('plaster', 'timber', 'rock', 'onsen', True), (1.3, .6, .9)),
        both('hutStone', hut('masonry', 'rock', 'rock', None, True), (1.3, .6, .9)), both('hutSand', hut('sandstone', 'timber', 'sandstone', None, False, True, True, True), (1.3, .6, .9)),
        both('hutBrick', hut('brick', 'concrete', 'concrete', 'soko', True), (1.3, .6, .9)), both('hutRuin', hut('concreteOld', 'concrete', 'concrete', 'kusuri', False), (1.3, .6, .9)),
        both('hutPaint', hut('plankPaint', 'plaster', 'concrete', None, False, True, True, True), (1.3, .6, .9)),
        both('tent', tent), both('coldBox', cold_box, (.5, .5, .3)), both('rack', rack, (.2, 0, .1)),
        both('blockStone', pillar_block('masonry', 'rock'), (.5, .6, .5)), both('blockSand', pillar_block('sandstone', 'sandstone'), (.5, .6, .5)), both('blockRuin', pillar_block('concreteOld', 'concrete'), (.5, .6, .5)), both('blockBrick', pillar_block('brick', 'concrete'), (.5, .6, .5)),
        both('mooring', mooring),
    ]
