"""形を1枚の絵に写し取り、島ごとに paint.py の絵筆を当てる。"""

from __future__ import annotations

import math
import zlib

import numpy as np

from . import paint
from .core import Island, Part, atlas_uv


def corner_normals(part: Part) -> list[np.ndarray]:
    """角の鋭さで分けた、面の角ごとの法線。"""
    v = part.verts
    fn = np.zeros((len(part.faces), 3))
    for i, f in enumerate(part.faces):
        p = v[list(f)]
        fn[i] = np.cross(p[1] - p[0], p[2] - p[0]) + (np.cross(p[2] - p[0], p[3] - p[0]) if len(f) == 4 else 0)
    length = np.linalg.norm(fn, axis=1, keepdims=True)
    unit_n = fn / np.maximum(length, 1e-14)
    around: list[list[int]] = [[] for _ in range(len(v))]
    for i, f in enumerate(part.faces):
        for a in f:
            around[a].append(i)
    limit = math.cos(math.radians(part.sharp))
    out = []
    for i, f in enumerate(part.faces):
        ns = np.zeros((len(f), 3))
        for k, a in enumerate(f):
            ids = [j for j in around[a] if unit_n[j] @ unit_n[i] >= limit]
            n = fn[ids].sum(0) if ids else fn[i]
            ln = np.linalg.norm(n)
            ns[k] = n / ln if ln > 1e-14 else unit_n[i]
            if part.soft is not None:
                m = part.soft(v[a], ns[k])
                ns[k] = m / max(np.linalg.norm(m), 1e-9)
        out.append(ns)
    return out


def triangles(face: tuple[int, ...]) -> list[tuple[int, int, int]]:
    return [(0, 1, 2)] if len(face) == 3 else [(0, 1, 2), (0, 2, 3)]


def rasterize(parts: list[Part], islands: dict[str, Island], size: int) -> dict[str, np.ndarray]:
    pos = np.zeros((size, size, 3), np.float32)
    nrm = np.zeros((size, size, 3), np.float32)
    hit = np.zeros((size, size), bool)
    for part in parts:
        isl = islands[part.island]
        normals = corner_normals(part)
        for face, uv, ns in zip(part.faces, part.uvs, normals):
            px = np.array([atlas_uv(isl, c, size) for c in uv]) * size
            p3 = part.verts[list(face)]
            for a, b, c in triangles(face):
                pa, pb, pc = px[a], px[b], px[c]
                x0, y0 = np.floor(np.minimum(np.minimum(pa, pb), pc) - 0.5).astype(int)
                x1, y1 = np.ceil(np.maximum(np.maximum(pa, pb), pc) + 0.5).astype(int)
                x0, y0, x1, y1 = max(x0, 0), max(y0, 0), min(x1, size), min(y1, size)
                if x1 <= x0 or y1 <= y0:
                    continue
                area = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0])
                if abs(area) < 1e-9:
                    continue
                gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
                w1 = ((gx - pa[0]) * (pc[1] - pa[1]) - (gy - pa[1]) * (pc[0] - pa[0])) / area
                w2 = ((pb[0] - pa[0]) * (gy - pa[1]) - (pb[1] - pa[1]) * (gx - pa[0])) / area
                w0 = 1 - w1 - w2
                inside = (w0 >= -0.02) & (w1 >= -0.02) & (w2 >= -0.02)
                if not inside.any():
                    continue
                ys, xs = np.nonzero(inside)
                w = np.stack((w0[inside], w1[inside], w2[inside]), 1)
                pos[ys + y0, xs + x0] = w @ p3[[a, b, c]]
                nrm[ys + y0, xs + x0] = w @ ns[[a, b, c]]
                hit[ys + y0, xs + x0] = True
    return {"pos": pos, "nrm": nrm, "hit": hit}


def spread(arrays: list[np.ndarray], mask: np.ndarray, rounds: int) -> np.ndarray:
    """島の外へ、いちばん近い値を広げる。縮小した絵で隣の色がにじまないようにする。"""
    mask = mask.copy()
    for _ in range(rounds):
        if mask.all():
            break
        weight = np.zeros(mask.shape, np.float32)
        sums = [np.zeros_like(a) for a in arrays]
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.zeros_like(mask)
            sy = slice(max(dy, 0), mask.shape[0] + min(dy, 0))
            ty = slice(max(-dy, 0), mask.shape[0] + min(-dy, 0))
            sx = slice(max(dx, 0), mask.shape[1] + min(dx, 0))
            tx = slice(max(-dx, 0), mask.shape[1] + min(-dx, 0))
            m[ty, tx] = mask[sy, sx]
            weight += m
            for a, s in zip(arrays, sums):
                shifted = np.zeros_like(a)
                shifted[ty, tx] = a[sy, sx]
                s += shifted * (m[..., None] if a.ndim == 3 else m)
        grow = (weight > 0) & ~mask
        for a, s in zip(arrays, sums):
            a[grow] = (s[grow].T / weight[grow]).T
        mask |= grow
    return mask


def paint_atlas(islands: dict[str, Island], raster: dict[str, np.ndarray], size: int, pad: int) -> dict[str, np.ndarray]:
    detail = np.full((size, size, 3), 0.8, np.float32)
    normal = np.zeros((size, size, 3), np.float32)
    normal[..., 2] = 1
    rough = np.full((size, size), 0.8, np.float32)
    second = np.zeros((size, size), np.float32)
    for isl in islands.values():
        x, y, w, h = isl.rect
        sl = (slice(y - pad, y + h + pad), slice(x - pad, x + w + pad))
        p, n, m = raster["pos"][sl].copy(), raster["nrm"][sl].copy(), raster["hit"][sl].copy()
        if not m.any():
            continue
        spread([p, n], m, pad + 2)
        n /= np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)
        gx, gy = np.meshgrid(np.arange(w + 2 * pad) - pad, np.arange(h + 2 * pad) - pad)
        c = paint.Canvas(
            p, n, (gx / isl.ppm + isl.lo[0]).astype(np.float32), (gy / isl.ppm + isl.lo[1]).astype(np.float32), m,
            isl.lo, isl.hi, isl.ppm, isl.opts, zlib.crc32(isl.name.encode()) % 9973,
        )
        paint.PAINTERS[isl.paint](c)
        slope_v, slope_u = np.gradient(c.height)
        nn = np.stack((-slope_u * isl.ppm, -slope_v * isl.ppm, np.ones_like(c.height)), -1)
        # くぼみは暗い。高さの周りとの差から、細かい陰を作る
        cavity = np.clip((c.height - paint.blur(c.height, max(2, int(isl.ppm * 0.005)))) / 0.0016, -1, 1)
        c.detail *= (1 + cavity * 0.16)[..., None]
        detail[sl], rough[sl], second[sl] = c.detail, c.rough, c.second
        normal[sl] = nn / np.linalg.norm(nn, axis=-1, keepdims=True)
    return {"detail": detail, "normal": normal, "rough": np.clip(rough, 0.05, 1), "second": np.clip(second, 0, 1)}
