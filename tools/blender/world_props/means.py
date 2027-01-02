"""層ごとの平均の明るさ(リニア)を数えて means.json に書く。pack_textures.py の後に実行する。"""
import json
import os
import sys

import numpy as np
from PIL import Image

import layers as L

out = sys.argv[1]
means = []
for i, name in enumerate(L.LAYERS):
    s, k = divmod(i, 16)
    im = np.asarray(Image.open(os.path.join(out, f'props-color-{s}.webp')).convert('RGBA')).astype(np.float32) / 255
    y, x = divmod(k, 4)
    t = im[y * 512:(y + 1) * 512, x * 512:(x + 1) * 512, :3]
    lin = np.where(t <= .04045, t / 12.92, ((t + .055) / 1.055) ** 2.4)
    means.append(round(float((lin @ [.2126, .7152, .0722]).mean()), 4))
json.dump(means, open(os.path.join(out, 'means.json'), 'w'))
print(dict(zip(L.LAYERS, means)))
