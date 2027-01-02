"""小物の形を作って1つのファイルにまとめる。

  /opt/homebrew/bin/blender --background --python tools/blender/world_props/build.py -- <Poly Havenの置き場> <出力先> [名前,名前]

出力 props.bin(gzip): u32 見出しの長さ、見出し(JSON)、頂点、番号。
頂点は20バイト: i16x3 位置、u8 層、u8 貼り方、i8x3 法線、u8 陰、i16x2 uv、u8 塗り分け、u8 発光、u8 風、u8 空き
"""
import gzip
import json
import os
import struct
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np  # noqa: E402

import layers as L  # noqa: E402
from cover import all_cover  # noqa: E402
from cover2 import all_cover2  # noqa: E402
from kit import bake_ao, pack_module  # noqa: E402
from things import all_things  # noqa: E402
from trees import all_trees  # noqa: E402

SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
only = sys.argv[sys.argv.index('--') + 3].split(',') if len(sys.argv) > sys.argv.index('--') + 3 else None

# 塗り分ける層の平均の明るさ(リニア)。ゲーム側が色をこれで割り、指定した色のとおりに塗る
SHEETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/assets/world/props')
MEANS = json.load(open(os.path.join(SHEETS, 'means.json')))

t0 = time.time()
mods = all_cover() + all_cover2() + all_things(SRC)
mods += all_trees(SRC)
if only:
    mods = [m for m in mods if m.name in only]

VERT = np.dtype([('p', '<i2', 3), ('layer', 'u1'), ('code', 'u1'), ('n', 'i1', 3), ('ao', 'u1'), ('uv', '<i2', 2), ('tint', 'u1'), ('emis', 'u1'), ('wind', 'u1'), ('pad', 'u1')])
verts, idxs, head = [], [], {}
nv = ni = 0
for m in mods:
    bake_ao(m)
    parts = pack_module(m)
    every = [r[0] for rows, _ in parts for r in rows]
    lo = [min(p[i] for p in every) for i in range(3)]
    hi = [max(p[i] for p in every) for i in range(3)]
    q = max(max(abs(v) for v in lo + hi), .1) / 32000
    entry = {'q': q, 'lo': [round(v, 4) for v in lo], 'hi': [round(v, 4) for v in hi], 'slice': list(m.slice), 'parts': []}
    for rows, idx in parts:
        a = np.zeros(len(rows), VERT)
        for i, (p, n, uv, lay, code, tint, emis, ao, wind) in enumerate(rows):
            a[i] = ([round(v / q) for v in p], lay, code, [max(-127, min(127, round(v * 127))) for v in n], round(ao * 255), [max(-32767, min(32767, round(v * 2048))) for v in uv], tint, emis, round(wind * 255), 0)
        entry['parts'].append([nv, len(rows), ni, len(idx)])
        verts.append(a.tobytes())
        idxs.append(np.array(idx, '<u2').tobytes())
        nv += len(rows)
        ni += len(idx)
    head[m.name] = entry
    t = [len(idx) // 3 for _, idx in parts]
    print(f'{m.name:14s} tri {t[0]:5d} / {t[1]:4d}  leaf {t[2]:4d} / {t[3]:3d}  size {" x ".join(f"{h - l:.2f}" for l, h in zip(lo, hi))}')

doc = json.dumps({'version': 1, 'means': MEANS, 'layers': L.LAYERS, 'metres': L.METRES, 'stride': VERT.itemsize, 'vertices': nv, 'indices': ni, 'modules': head}, separators=(',', ':')).encode()
doc += b' ' * (-len(doc) % 4)
blob = struct.pack('<I', len(doc)) + doc + b''.join(verts) + b''.join(idxs)
os.makedirs(OUT, exist_ok=True)
path = os.path.join(OUT, 'props.bin')
with open(path, 'wb') as f:
    f.write(gzip.compress(blob, 9, mtime=0))
print(f'{len(mods)}種 頂点{nv} 三角形{ni // 3} {len(blob)}B -> {os.path.getsize(path)}B  {time.time() - t0:.0f}秒')
