"""ゾンビの服と肌に重ねる、継ぎ目のない絵を作る。rg=しわの向き(法線)、b=汚れの濃さ。

  python3 tools/blender/zombie_kit/wear.py public/assets/aaa/zombies/zombie-wear.webp   (numpy と cwebp が要る)
"""

from __future__ import annotations

import subprocess
import sys
import tempfile

import numpy as np

N = 512
rng = np.random.default_rng(41)


def noise(beta: float, lo: float, hi: float, stretch: float = 1.0) -> np.ndarray:
    """周波数で作るので、端が必ずつながる。lo..hi は1枚あたりの波の数"""
    fy, fx = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N, indexing="ij")
    f = np.hypot(fx * stretch, fy)
    amp = np.where((f >= lo) & (f <= hi), 1.0 / np.maximum(f, 1e-6) ** beta, 0.0)
    field = np.fft.ifft2(amp * np.exp(2j * np.pi * rng.random((N, N)))).real
    return (field - field.mean()) / field.std()


def warp(img: np.ndarray, by: float) -> np.ndarray:
    y, x = np.mgrid[0:N, 0:N]
    dx, dy = noise(1.6, 1, 12) * by, noise(1.6, 1, 12) * by
    return img[(y + dy).astype(int) % N, (x + dx).astype(int) % N]


def ramp(x: np.ndarray, a: float, b: float) -> np.ndarray:
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# しわ: 尾根の立った横向きの筋。細かい織り目と毛羽を足す
folds = 1 - np.abs(warp(noise(1.3, 2, 9, 0.5), 14)) * 0.9
creases = 1 - np.abs(warp(noise(1.1, 6, 24, 0.6), 7)) * 0.9
y, x = np.mgrid[0:N, 0:N]
weave = np.sin(x * 2 * np.pi * 128 / N) * np.sin(y * 2 * np.pi * 128 / N)
height = np.maximum(folds, -0.3) * 9.0 + np.maximum(creases, -0.3) * 3.2 + noise(0.2, 60, 200) * 0.1 + weave * 0.12
gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 1.15
gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 1.15
inv = 1 / np.sqrt(gx * gx + gy * gy + 1)

# 汚れ: 大きな染み、縁の濃い輪染み、飛び散り、しわの谷に溜まる土
stain = ramp(warp(noise(1.5, 1, 20), 12), 0.1, 1.5)
ring = np.exp(-((warp(noise(1.5, 2, 16), 8) - 0.5) / 0.1) ** 2)
fleck = ramp(noise(0.3, 30, 120), 1.7, 2.6)
valley = ramp(-folds, -0.55, 0.45)
soil = np.clip(0.1 + stain * 0.62 + ring * 0.22 + fleck * 0.5 + valley * 0.2 + noise(0.8, 8, 90) * 0.055, 0, 1)

rgb = np.stack([-gx * inv * 0.5 + 0.5, gy * inv * 0.5 + 0.5, soil], -1)
raw = (np.clip(rgb, 0, 1) * 255 + 0.5).astype(np.uint8).tobytes()
with tempfile.NamedTemporaryFile(suffix=".ppm") as ppm:
    ppm.write(f"P6\n{N} {N}\n255\n".encode() + raw)
    ppm.flush()
    subprocess.run(["cwebp", "-quiet", "-m", "6", "-q", "88", ppm.name, "-o", sys.argv[1]], check=True)
