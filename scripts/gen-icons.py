#!/usr/bin/env python3
"""
WeildBuild icon regeneration - run from the game folder:

    python3 scripts/gen-icons.py [--apk-res <path to apk-wrapper res>]

Rebuilds every icon asset from public/logos/icon-512.png:

  - src-tauri/icons/icon.ico  (Windows/desktop): per-size art -
    full logo at 256/64/48, zoomed WB cube at 32/24/16 (the tiny
    sizes used to be a muddy smudge).
  - (optional) Android adaptive layers in the apk wrapper:
    foreground = cube alone at safe-zone size on TRANSPARENT canvas
    (fixes the "too big / overstretched" adaptive icon), background =
    the original purple gradient, plus matching round icons.

Requires: Pillow + numpy  (pip install pillow numpy)
"""
import os
import struct
import sys
import numpy as np
from PIL import Image, ImageDraw

GAME = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC = os.path.join(GAME, "public", "logos", "icon-512.png")
ICO_OUT = os.path.join(GAME, "src-tauri", "icons", "icon.ico")

apk_res = None
if "--apk-res" in sys.argv:
    apk_res = sys.argv[sys.argv.index("--apk-res") + 1]

PREVIEW = os.path.join(GAME, "scripts", "icon-previews")
os.makedirs(PREVIEW, exist_ok=True)

# ─── 1. Load source, estimate the smooth gradient background ───
im = Image.open(SRC).convert("RGB")
a = np.array(im).astype(np.float32)
r, g, b = a[:, :, 0], a[:, :, 1], a[:, :, 2]

yellow = (r > 130) & (g > 100) & (b < 140)
black = (r < 90) & (g < 90) & (b < 110)
white = (r > 195) & (g > 195) & (b > 195)
cube_strict = yellow | black | white
purple = (b > g + 25) & (b > r - 10) & ~cube_strict

def box_average(channel, mask):
    def integral(x):
        ii = np.zeros((x.shape[0] + 1, x.shape[1] + 1), dtype=np.float64)
        ii[1:, 1:] = np.cumsum(np.cumsum(x, axis=0), axis=1)
        return ii
    def box_sum(ii, radius):
        h, w_ = ii.shape[0] - 1, ii.shape[1] - 1
        x0 = np.clip(np.arange(w_) - radius, 0, w_)
        x1 = np.clip(np.arange(w_) + radius + 1, 0, w_)
        y0 = np.clip(np.arange(h) - radius, 0, h)
        y1 = np.clip(np.arange(h) + radius + 1, 0, h)
        return (ii[y1][:, x1] - ii[y0][:, x1] - ii[y1][:, x0] + ii[y0][:, x0])
    ii_w = integral(channel * mask)
    ii_m = integral(mask.astype(np.float32))
    s_w = box_sum(ii_w, 48)
    s_m = box_sum(ii_m, 48)
    return np.where(s_m > 1e-4, s_w / np.maximum(s_m, 1e-4), np.nan)

bg = np.zeros_like(a)
for c in range(3):
    est = box_average(a[:, :, c], purple)
    med = float(np.median(a[:, :, c][purple])) if purple.any() else float(np.mean(a[:, :, c]))
    bg[:, :, c] = np.where(np.isnan(est), med, est)
bg_img = Image.fromarray(np.clip(bg, 0, 255).astype(np.uint8))

# ─── 2. Alpha-matte the cube out of the background ───
dist = np.sqrt(np.sum((a - bg) ** 2, axis=2))
alpha = np.clip((dist - 18.0) / 55.0, 0.0, 1.0)
ys, xs = np.where(cube_strict)
cx0, cx1, cy0, cy1 = xs.min(), xs.max(), ys.min(), ys.max()
outside = np.ones_like(alpha, dtype=bool)
outside[cy0:cy1 + 1, cx0:cx1 + 1] = False
alpha[outside] = 0.0
cube_img = Image.fromarray(np.dstack([np.clip(a, 0, 255).astype(np.uint8), (alpha * 255).astype(np.uint8)]))
crop = cube_img.crop((max(0, cx0 - 8), max(0, cy0 - 8), min(a.shape[1], cx1 + 8), min(a.shape[0], cy1 + 8)))
print(f"cube bbox: x {cx0}-{cx1}, y {cy0}-{cy1} of {a.shape[1]}px canvas")

ca = np.array(crop)
ys2, xs2 = np.where(ca[:, :, 3] > 12)
tight = crop.crop((xs2.min(), ys2.min(), xs2.max() + 1, ys2.max() + 1))

def fit_cube(canvas_px, frac):
    out = Image.new("RGBA", (canvas_px, canvas_px), (0, 0, 0, 0))
    tw = int(round(canvas_px * frac))
    th = int(round(tight.height * tw / tight.width))
    out.alpha_composite(tight.resize((tw, th), Image.LANCZOS), ((canvas_px - tw) // 2, (canvas_px - th) // 2))
    return out

# ─── 3. Windows .ico with per-size art ───
def cube_on_gradient(canvas_px, frac):
    out = bg_img.resize((canvas_px, canvas_px), Image.LANCZOS).convert("RGBA")
    out.alpha_composite(fit_cube(canvas_px, frac))
    return out

ico_images = {
    256: im.resize((256, 256), Image.LANCZOS).convert("RGBA"),
    64: im.resize((64, 64), Image.LANCZOS).convert("RGBA"),
    48: im.resize((48, 48), Image.LANCZOS).convert("RGBA"),
    32: cube_on_gradient(32, 0.80),
    24: cube_on_gradient(24, 0.86),
    16: cube_on_gradient(16, 0.90),
}

def png_blob(img):
    from io import BytesIO
    buf = BytesIO(); img.save(buf, format="PNG"); return buf.getvalue()

def dib_blob(img):
    w, h = img.size
    px = np.array(img.convert("RGBA"))
    header = struct.pack("<IiiHHIIiiII", 40, w, h * 2, 1, 32, 0, w * h * 4, 0, 0, 0, 0)
    rows = []
    for y in range(h - 1, -1, -1):
        row = px[y]
        bgra = np.empty((w, 4), dtype=np.uint8)
        bgra[:, 0], bgra[:, 1], bgra[:, 2], bgra[:, 3] = row[:, 2], row[:, 1], row[:, 0], row[:, 3]
        rows.append(bgra.tobytes())
    return header + b"".join(rows) + b"\x00" * ((((w + 31) // 32) * 4) * h)

def write_ico(path, images):
    sizes = [16, 24, 32, 48, 64, 256]
    blobs, entries = [], []
    for s in sizes:
        blob = png_blob(images[s]) if s >= 64 else dib_blob(images[s])
        entries.append((s, len(blob))); blobs.append(blob)
    offset = 6 + 16 * len(sizes)
    dir_entries = b""
    for (s, size), blob in zip(entries, blobs):
        dir_entries += struct.pack("<BBBBHHII", 0 if s >= 256 else s, 0 if s >= 256 else s, 0, 0, 1, 32, size, offset)
        offset += size
    with open(path, "wb") as f:
        f.write(struct.pack("<HHH", 0, 1, len(sizes)) + dir_entries + b"".join(blobs))
    print(f"ico written: {path} ({os.path.getsize(path)} bytes)")

write_ico(ICO_OUT, ico_images)

# ─── 4. Android adaptive layers (optional) ───
if apk_res and os.path.isdir(apk_res):
    DENSITIES = {"ldpi": 81, "mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}
    for name, px in DENSITIES.items():
        d = os.path.join(apk_res, f"mipmap-{name}")
        if not os.path.isdir(d):
            continue
        fit_cube(px, 0.46).save(os.path.join(d, "ic_launcher_foreground.png"))
        bg_img.resize((px, px), Image.LANCZOS).convert("RGB").save(os.path.join(d, "ic_launcher_background.png"))
        rnd = bg_img.resize((px, px), Image.LANCZOS).convert("RGBA")
        rnd.alpha_composite(fit_cube(px, 0.76))
        rnd.save(os.path.join(d, "ic_launcher_round.png"))
    for xml in ["ic_launcher.xml", "ic_launcher_round.xml"]:
        p = os.path.join(apk_res, "mipmap-anydpi-v26", xml)
        if os.path.isdir(os.path.dirname(p)):
            open(p, "w").write(
                '<?xml version="1.0" encoding="utf-8"?>\n'
                '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
                '  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n'
                '  <background android:drawable="@mipmap/ic_launcher_background"/>\n'
                "</adaptive-icon>\n")
    print("android adaptive layers written")
else:
    print("(android layers skipped - pass --apk-res <apk-wrapper>/android/app/src/main/res)")

# ─── 5. Previews ───
fg = fit_cube(432, 0.46)
full = bg_img.resize((432, 432), Image.LANCZOS).convert("RGBA")
full.alpha_composite(fg)
mask_c = Image.new("L", (432, 432), 0)
ImageDraw.Draw(mask_c).ellipse((4, 4, 428, 428), fill=255)
circ = Image.new("RGBA", (432, 432), (18, 18, 24, 255))
circ.paste(full, (0, 0), mask_c)
circ.save(os.path.join(PREVIEW, "adaptive-circle-preview.png"))
sheet = Image.new("RGBA", (420, 300), (255, 255, 255, 255))
sheet.alpha_composite(ico_images[256].resize((256, 256), Image.LANCZOS), (10, 20))
for size, y in [(48, 20), (32, 100), (24, 160), (16, 210)]:
    sheet.alpha_composite(ico_images[size], (300, y))
sheet.save(os.path.join(PREVIEW, "ico-sheet.png"))
print(f"previews saved to {PREVIEW}")
