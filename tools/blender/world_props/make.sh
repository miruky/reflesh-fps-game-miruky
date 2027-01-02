#!/bin/zsh
# 小物の絵と形を全部作り直す。 make.sh <Poly Haven の置き場> <字体の置き場> [作業用の置き場]
set -e
here=${0:a:h}; out=$here/../../../public/assets/world/props; work=${3:-/tmp/world_props}
mkdir -p $work/cards $out
python3 $here/pack_textures.py $1 $2 $out
python3 $here/means.py $out
[[ -f $work/cards/bush_a.png ]] || /opt/homebrew/bin/blender --background --python $here/leaf_cards.py -- $1/v $work/cards
python3 $here/pack_leaves.py $work/cards $out
python3 $here/pack_decals.py $2 $out
/opt/homebrew/bin/blender --background --python $here/build.py -- $1 $out
