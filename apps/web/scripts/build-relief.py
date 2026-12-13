"""Reprojects Natural Earth shaded relief (GRAY_50M_SR, equirectangular) into the game's cylindrical map.
Usage: python3 scripts/build-relief.py /path/to/GRAY_50M_SR.tif   (writes src/data/relief.jpg, 2x map units)"""
import json, math, sys
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
cfg = json.load(open("src/data/projection.json"))
W, H, S = cfg["w"], cfg["h"], 2
src = np.asarray(Image.open(sys.argv[1]).convert("L"), dtype=np.float32)
sh, sw = src.shape
xs = (np.arange(W * S) + 0.5) / S
ys = (np.arange(H * S) + 0.5) / S
lam = (xs - cfg["translate"][0]) / cfg["scale"]            # radians, rotated frame
lon = np.degrees(lam) - cfg["rotate"][0]
yy = (cfg["translate"][1] - ys) / cfg["scale"]               # Miller y
lat = np.degrees(2.5 * (np.arctan(np.exp(0.8 * yy)) - math.pi / 4))
fx = ((lon + 180) % 360) / 360 * sw - 0.5
fy = np.clip((90 - lat) / 180 * sh - 0.5, 0, sh - 1.001)
x0 = np.floor(fx).astype(int); tx = (fx - x0).astype(np.float32); x0 %= sw; x1 = (x0 + 1) % sw
y0 = np.floor(fy).astype(int); ty = (fy - y0).astype(np.float32); y1 = y0 + 1
out = np.empty((H * S, W * S), np.float32)
for j in range(H * S):
    r0, r1 = src[y0[j]], src[y1[j]]
    a = r0[x0] * (1 - tx) + r0[x1] * tx
    b = r1[x0] * (1 - tx) + r1[x1] * tx
    out[j] = a * (1 - ty[j]) + b * ty[j]
# lift and soften so the relief only modulates the parchment fills (matches the look of the previous atlas relief)
out = 209.3 + (out - 151.7) * 0.66
Image.fromarray(np.clip(out, 128, 255).astype(np.uint8), "L").save("src/data/relief.jpg", quality=82, optimize=True)
print("relief", out.shape)
