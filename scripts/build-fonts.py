"""画面の書体を、ゲームで使う文字だけに絞って WOFF2 にする。

使い方: python3 scripts/build-fonts.py <元のTTFを置いたフォルダ>   (要 fonttools, brotli)
元の書体は Google Fonts の配布物(SIL Open Font License 1.1)。絞り込みは改変に当たり、
IBM Plex は名前が予約されているので、作った書体の中の名前を付け替える。
画面の文言に新しい漢字を足したら、もう一度実行する。
"""
import pathlib
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = pathlib.Path(sys.argv[1])
OUT = ROOT / 'public/assets/fonts'
ASCII = ''.join(map(chr, range(0x20, 0x7F)))
KANA = ''.join(map(chr, [*range(0x3000, 0x3030), *range(0x3041, 0x3100), *range(0xFF01, 0xFF61)]))
LATIN = ASCII + '×–—‘’“”…·•→←↑↓△▽▲▼○●◎□■◇◆★☆±°′″№™%+-'

text = set(LATIN + KANA)
for pattern in ('src/**/*.ts', 'src/**/*.css', 'index.html'):
    for path in ROOT.glob(pattern):
        text.update(path.read_text(encoding='utf-8'))
# JIS第一水準も入れて、あとから足した文言が別の書体で出るのを防ぐ
JIS1 = set()
for row in range(16, 48):
    for cell in range(1, 95):
        try:
            JIS1.add(bytes([0x1B, 0x24, 0x42, row + 0x20, cell + 0x20, 0x1B, 0x28, 0x42]).decode('iso2022_jp'))
        except UnicodeDecodeError:
            pass

FONTS = [
    ('ZenKakuGothicNew-Black.ttf', 'reflesh-head-900.woff2', 'Reflesh Head', text),
    ('IBMPlexSansJP-Medium.ttf', 'reflesh-text-500.woff2', 'Reflesh Text', text | JIS1),
    ('IBMPlexSansJP-Bold.ttf', 'reflesh-text-700.woff2', 'Reflesh Text', text),
    ('BarlowCondensed-SemiBold.ttf', 'reflesh-num-600.woff2', 'Reflesh Num', set(LATIN)),
    ('BarlowCondensed-Bold.ttf', 'reflesh-num-700.woff2', 'Reflesh Num', set(LATIN)),
]
OUT.mkdir(parents=True, exist_ok=True)
for source, name, family, chars in FONTS:
    options = subset.Options()
    options.flavor = 'woff2'
    options.layout_features = ['kern', 'palt', 'liga', 'tnum', 'vert']
    font = TTFont(SRC / source)
    subsetter = subset.Subsetter(options)
    subsetter.populate(text=''.join(chars))
    subsetter.subset(font)
    for record in font['name'].names:
        if record.nameID in (1, 3, 4, 6, 16):
            record.string = family.replace(' ', '') if record.nameID == 6 else family
    font.flavor = 'woff2'
    font.save(OUT / name)
    print(name, (OUT / name).stat().st_size)
