#!/usr/bin/env python3
"""公開する兵士の素材(glb 3つ、webp 3枚、manifest)が、決めた中身と大きさに収まっているかを調べる。

glb は JSON の部分だけを読むので、Blender も展開の道具も要らない。

  python3 tools/blender/validate_enemy_glb.py soldier-pack-lod{0,1,2}.glb --release --manifest manifest.json
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path
from typing import Any

VARIANTS = ("rifleman", "breacher", "scout", "marksman", "support", "medic")
ATTRIBUTES = {"POSITION", "NORMAL", "TEXCOORD_0", "JOINTS_0", "WEIGHTS_0", "_ZONE"}


def load_document(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    if len(raw) < 20:
        raise ValueError("短すぎる")
    magic, version, declared = struct.unpack_from("<III", raw, 0)
    if magic != 0x46546C67 or version != 2 or declared != len(raw):
        raise ValueError("glb の先頭が違う")
    length, kind = struct.unpack_from("<II", raw, 12)
    if kind != 0x4E4F534A or 20 + length > len(raw):
        raise ValueError("JSON の部分が違う")
    return json.loads(raw[20 : 20 + length].decode("utf-8").rstrip(" \t\r\n\0"))


def inspect(path: Path) -> dict[str, Any]:
    document = load_document(path)
    accessors, nodes = document.get("accessors", []), document.get("nodes", [])
    modules: dict[str, int] = {}
    lacking: list[str] = []
    for node in nodes:
        if "mesh" not in node:
            continue
        name = str(node.get("extras", {}).get("module", ""))
        for primitive in document["meshes"][node["mesh"]]["primitives"]:
            missing = ATTRIBUTES - set(primitive.get("attributes", {}))
            if missing or "indices" not in primitive:
                lacking.append(f"{name}:{','.join(sorted(missing)) or 'indices'}")
                continue
            modules[name] = modules.get(name, 0) + int(accessors[primitive["indices"]]["count"]) // 3
    joints = {j for skin in document.get("skins", []) for j in skin.get("joints", [])}
    return {
        "path": str(path),
        "bytes": path.stat().st_size,
        "modules": modules,
        "lacking": lacking,
        "joints": sorted(nodes[j].get("name", "") for j in joints),
        "animations": len(document.get("animations", [])),
        "images": len(document.get("images", [])),
        "extensionsUsed": document.get("extensionsUsed", []),
        "externalUris": [item["uri"] for key in ("buffers", "images") for item in document.get(key, []) if "uri" in item],
    }


def validate(reports: list[dict[str, Any]], manifest_path: Path) -> list[str]:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    root, errors = manifest_path.parent, []
    if manifest.get("packVersion") != 2:
        errors.append("packVersion")
    if manifest.get("referenceSourceIncluded") is not False:
        errors.append("参考画像や他の素材を含まないこと")
    variants, budgets = manifest.get("variants", {}), manifest.get("budgets", {})
    if set(variants) != set(VARIANTS):
        errors.append("兵種")
    if len(manifest.get("bones", [])) > budgets.get("maxBones", 0):
        errors.append("骨の数")
    if len(reports) != 3:
        errors.append("細かさは3段")
    for level, report in enumerate(reports):
        key = f"lod{level}"
        fail = lambda why: errors.append(f"{key}: {why}")  # noqa: E731
        if report["bytes"] > budgets["maxBytes"][key]:
            fail(f"大きさ {report['bytes']}")
        if report["lacking"]:
            fail(f"頂点の項目 {report['lacking']}")
        if report["animations"] or report["images"] or report["externalUris"]:
            fail("動きと絵は glb に入れない")
        if "EXT_meshopt_compression" not in report["extensionsUsed"]:
            fail("圧縮されていない")
        unknown = set(report["joints"]) - set(manifest["bones"])
        if unknown:
            fail(f"知らない骨 {sorted(unknown)}")
        for variant, names in variants.items():
            missing = [name for name in ("prop", *names) if name not in report["modules"]]
            if missing:
                fail(f"{variant} の部品が無い {missing}")
            triangles = sum(report["modules"].get(name, 0) for name in ("prop", *names))
            if triangles > budgets["maxTrianglesPerSoldier"][key]:
                fail(f"{variant} の三角形 {triangles}")
    for lod in manifest.get("lods", []):
        if not (root / lod["url"]).is_file():
            errors.append(f"無い: {lod['url']}")
    textures = [root / name for name in manifest.get("textures", {}).values()]
    if len(textures) != 3 or not all(path.is_file() for path in textures):
        errors.append("絵は3枚")
    elif sum(path.stat().st_size for path in textures) > budgets["maxBytes"]["textures"]:
        errors.append("絵の大きさ")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="+", type=Path)
    parser.add_argument("--release", action="store_true", help="--manifest の決まりに合うかも調べる")
    parser.add_argument("--manifest", type=Path)
    args = parser.parse_args()
    errors: list[str] = []
    reports: list[dict[str, Any]] = []
    try:
        reports = [inspect(path) for path in args.paths]
        if args.release:
            errors = validate(reports, args.manifest) if args.manifest else ["--manifest が要る"]
    except Exception as exc:  # noqa: BLE001
        errors.append(str(exc))
    print(json.dumps({"ok": not errors, "errors": errors, "assets": reports}, ensure_ascii=False, indent=2))
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
