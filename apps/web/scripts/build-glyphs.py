"""Builds the map chip glyphs (public/glyphs/<type>.png) from the neutral miniature sprites (public/pieces/N_<type>.png).
Each glyph is the miniature's shading remapped to a cream-on-dark engraving with a dark outline, so it stays crisp and
legible on a small owner-coloured plate. Re-run after the sprites change:  python3 apps/web/scripts/build-glyphs.py"""
import json, os
from PIL import Image, ImageFilter
import numpy as np

ROOT = os.path.join(os.path.dirname(__file__), "..", "public")
TYPES = "infantry artillery tank aa_gun fighter bomber submarine destroyer cruiser carrier battleship transport".split()
BOX_W, BOX_H = 132, 78      # pixels at 3x; the chip shows them at 44 x 26 css px
LO, HI, OUT = np.array([58, 42, 20]), np.array([255, 247, 226]), (22, 15, 6)

def glyph(t):
    im = Image.open(os.path.join(ROOT, "pieces", f"N_{t}.png")).convert("RGBA")
    im = im.crop(im.getbbox())
    # fit into the box, leaving room for the outline
    s = min((BOX_W - 8) / im.width, (BOX_H - 8) / im.height)
    im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    L = (a[..., 0] * 0.3 + a[..., 1] * 0.59 + a[..., 2] * 0.11)
    m = a[..., 3] > 40
    lo, hi = np.percentile(L[m], 4), np.percentile(L[m], 97)
    k = np.clip((L - lo) / max(hi - lo, 1), 0, 1) ** 0.85
    rgb = LO[None, None, :] * (1 - k[..., None]) + HI[None, None, :] * k[..., None]
    fill = Image.fromarray(np.dstack([rgb, a[..., 3]]).astype(np.uint8), "RGBA")
    pad = 4
    canvas = Image.new("RGBA", (fill.width + pad * 2, fill.height + pad * 2), (0, 0, 0, 0))
    mask = Image.new("L", canvas.size, 0); mask.paste(fill.split()[3], (pad, pad))
    edge = mask.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(.6))
    outline = Image.new("RGBA", canvas.size, OUT + (0,)); outline.putalpha(edge.point(lambda v: min(255, v * 2)))
    canvas.alpha_composite(outline); canvas.alpha_composite(fill, (pad, pad))
    return canvas

os.makedirs(os.path.join(ROOT, "glyphs"), exist_ok=True)
man = {}
for t in TYPES:
    g = glyph(t); g.save(os.path.join(ROOT, "glyphs", f"{t}.png"), optimize=True)
    man[t] = {"w": g.width, "h": g.height}
json.dump(man, open(os.path.join(ROOT, "glyphs", "manifest.json"), "w"), indent=1)
print(man)
