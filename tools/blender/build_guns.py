"""一人称の銃を作り、生の頂点を書き出す。続けて finish-guns.mjs が GLB にまとめる。

  blender -b -P tools/blender/build_guns.py -- --out <dir> [--only ar-famas,smg-tmp]
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from gun_kit import core  # noqa: E402
from gun_kit.catalog import GUNS  # noqa: E402


def main() -> None:
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opt = dict(zip(args[::2], args[1::2]))
    out = Path(opt.get("--out", "tools/blender/work/guns"))
    out.mkdir(parents=True, exist_ok=True)
    only = opt.get("--only")
    for key in only.split(",") if only else GUNS:
        build, tracer = GUNS[key]
        t = time.time()
        core.clear()
        gun = core.Gun(key, tracer)
        build(gun)
        nodes = core.finish(gun)
        if gun.paint:
            gun.paint(nodes)
        info = {"key": key, "meta": gun.meta, "nodes": []}
        blob = b""
        total = 0
        for name, data in nodes.items():
            n = int(len(data["pos"]))
            total += n
            p = np.array(gun.pivots.get(name, (0, 0, 0)))
            info["nodes"].append({"name": name, "triangles": n, "offset": len(blob), "pivot": [float(c) for c in p]})
            blob += (data["pos"] - p).astype("<f4").tobytes()
            blob += data["nrm"].astype("<f4").tobytes()
            blob += np.round(np.clip(data["base"], 0, 1) * 255).astype("u1").tobytes()
            blob += np.round(np.clip(data["surf"], 0, 1) * 255).astype("u1").tobytes()
        (out / f"{key}.bin").write_bytes(blob)
        (out / f"{key}.json").write_text(json.dumps(info))
        print(f"GUN {key} tris={total} {' '.join(f'{i['name']}:{i['triangles']}' for i in info['nodes'])} {time.time() - t:.1f}s", flush=True)


main()
