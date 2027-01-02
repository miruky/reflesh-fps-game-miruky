# 兵士の見た目

味方、敵、達人、巨躯の兵士を、全員同じモデルで、近くでも遠くでもまとめて描く仕組みです。
AI、当たり判定、被弾の計算には関わりません。読み込みに失敗した時は、`bot.ts` と `humanoid-crowd.ts` の簡易人形で試合が続きます。

## 流れ

| 役割 | ファイル |
| --- | --- |
| 形と絵を作る(Blender) | `tools/blender/build_enemy_soldiers.py`、`tools/blender/soldier_kit/` |
| 縮めて公開の場所へ置く | `tools/blender/finish-soldiers.mjs` |
| 読み込み、配色、材質 | `src/render/soldier-model.ts`、`soldier-palette.json` |
| 姿勢の計算 | `src/render/soldier-rig.ts`、`soldier-skeleton.json` |
| 倒れ方 | `src/render/soldier-fall.ts` |
| 骨で動く体のまとめ描き(兵士以外にも使える) | `src/render/skinned-crowd.ts` |
| 全体の管理 | `src/render/enemy-asset-pipeline.ts` |
| AI から受け取る動きの状態 | `src/game/bot-motion.ts` |

## モデル

- 6つの兵種(rifleman、breacher、scout、marksman、support、medic)は、部品(胴、ヘルメット、ベスト、背のう、銃など)の組み合わせで決まります。組み合わせは `parts.py` の `VARIANTS` です。
- 骨は24本。最後の3本は銃、弾倉、手榴弾です。
- 絵は3枚だけで、全兵種が共有します。明るさの模様(2048)、法線(2048)、粗さと2色目と陰(1024)。
- 色は絵に入れません。頂点が持つ材質の番号と、`soldier-palette.json` の表から、所属と兵種ごとに塗ります。
- 参考画像や外部の素材は使っていません。

| 細かさ | 1体の三角形の上限 | 使う距離(high / medium / low) |
| --- | ---: | --- |
| 0 | 18,000 | 12 / 9 / 4m まで |
| 1 | 7,000 | 35 / 27 / 14m まで |
| 2 | 2,200 | それより遠く。影は全距離でこれを使う |

## 敵と味方の見分け

- 全身は塗りません。チーム色(色覚の設定を含む)が付くのは、腕章、ヘルメットと肩と背中の細い灯り、遠い敵の縁取りだけです。
- 服の色調も分けます。味方は寒色寄りの灰緑、敵は黒と砂色です。
- 縁取りは20mから効き始め、60mで25%が上限です。味方には付けません。

## 動き

- 下半身は、実際に動いた速さから足の置き場を決めます。地面に付いた足は動かないので、速さが変わっても滑りません。
- 上半身は、狙い、装填、投げ、近接、怯みを下半身と別に混ぜます。
- 映っている体だけ、描く直前に姿勢を計算します。45m より遠い体は1コマおきです。
- 倒れ方は9種です。撃たれた向き、頭、爆風、走っていた速さで選びます。同じ入力なら必ず同じ形になり、決着の録画で巻き戻せます。
- 倒れた体は7秒残り、約1秒で薄れて消えます。同時に14体までです。
- 影は近い体だけです。まとめて1回で描きます。

## まとめ描きをほかの体に使う

`skinned-crowd.ts` の先頭に使い方があります。glTF のアニメーションなら `bakeClips()` で全コマを1枚の絵に焼き、`clipRows()` で読む行を出して `CrowdBatch.put()` に渡します。毎コマ計算した姿勢を `PoseTexture` に書いても動きます。

## 作り直す

```bash
/opt/homebrew/bin/blender --background --python tools/blender/build_enemy_soldiers.py -- --work tools/blender/work/soldiers
node tools/blender/finish-soldiers.mjs tools/blender/work/soldiers

python3 tools/blender/validate_enemy_glb.py public/assets/aaa/enemies/soldier-pack-lod{0,1,2}.glb \
  --release --manifest public/assets/aaa/enemies/manifest.json
npx vitest run src/render/soldier-motion.test.ts src/render/enemy-asset-pipeline.test.ts src/game/enemy-visual-bot.test.ts
npm run audit:enemies
```

`--no-ao` は陰を焼かずに早く確かめるためのものです。公開する時は付けません。
