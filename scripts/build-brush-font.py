"""帝王の題字とゾンビの画面に使う筆文字を、使う文字だけに絞って WOFF2 にする。

使い方: python3 scripts/build-brush-font.py <YujiBoku-Regular.ttf>   (要 fonttools, brotli)
元の書体は Google Fonts の Yuji Boku(SIL Open Font License 1.1)。作った書体の中の名前は付け替える。
"""
import pathlib
import re
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'public/assets/fonts/reflesh-brush.woff2'
text = (ROOT / 'src/ui2/emperor-titles.ts').read_text(encoding='utf-8')
chars = {c for c in text if ord(c) > 0x2000} | set('0123456789開始ラウンド')
stages = (ROOT / 'src/game/stages.ts').read_text(encoding='utf-8')
for name in re.findall(r"id: 'z\d+',\s*name: '([^']+)'", stages):
    chars |= set(name)

options = subset.Options()
options.flavor = 'woff2'
options.layout_features = ['kern', 'vert', 'vrt2']
font = TTFont(sys.argv[1])
subsetter = subset.Subsetter(options)
subsetter.populate(text=''.join(sorted(chars)))
subsetter.subset(font)
for record in font['name'].names:
    if record.nameID in (1, 3, 4, 6, 16):
        record.string = 'RefleshBrush' if record.nameID == 6 else 'Reflesh Brush'
font.flavor = 'woff2'
font.save(OUT)
print(OUT.name, OUT.stat().st_size, len(chars))
