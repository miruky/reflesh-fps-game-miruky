#!/bin/sh
# 焼いた光と模型を public/assets/lobby/ に収める。
#   tools/blender/lobby/finish-lobby.sh <焼いた出力> <Poly Haven の素材フォルダ> <PNG の置き場> <兵士の出力>
set -e
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../../.." && pwd)
out="$repo/public/assets/lobby"
mkdir -p "$out"
blender=${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}
"$blender" -b -P "$here/pack_lobby.py" -- --bake "$1" --src "$2" --out "$3" | grep -E 'props|light|PACKED|Error|error'
cwebp -quiet -q 84 -m 6 -sharp_yuv "$3/props-all.png" -o "$out/props-all.webp"
cwebp -quiet -q 60 -m 6 "$3/props-ratio.png" -o "$out/props-ratio.webp"
cwebp -quiet -q 86 -m 6 -sharp_yuv "$3/light-cold.png" -o "$out/light-cold.webp"
cwebp -quiet -q 86 -m 6 -sharp_yuv "$3/light-warm.png" -o "$out/light-warm.webp"
cwebp -quiet -q 50 -alpha_q 10 -exact -m 6 -resize 1536 1536 "$3/tile-floor.png" -o "$out/tile-floor.webp"
for t in wall kick door; do cwebp -quiet -q 72 -m 6 "$3/tile-$t.png" -o "$out/tile-$t.webp"; done
cd "$repo"
node tools/blender/lobby/optimize-hangar.mjs "$1/hangar-raw.glb" "$out/hangar.glb"
cwebp -quiet -q 86 -m 6 -sharp_yuv "$4/soldier-color.png" -o "$out/soldier-color.webp"
cwebp -quiet -q 84 -m 6 -sharp_yuv "$4/soldier-normal.png" -o "$out/soldier-normal.webp"
cwebp -quiet -q 76 -m 6 -resize 1024 1024 "$4/soldier-orm.png" -o "$out/soldier-orm.webp"
npx gltf-transform meshopt "$4/soldier-raw.glb" "$out/soldier.glb" --level medium --quantize-position 14 --quantize-texcoord 14 --quantize-normal 10
ls -la "$out"
