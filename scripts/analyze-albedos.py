"""Analyze shipped albedo JPGs: per-image saturation/chroma stats to pick
the detail-extraction scale S for desaturatedAlbedo().

Model (matching the shader-side remap we will ship):
  luma = 0.2126r + 0.7152g + 0.0722b   (linear RGB)
  mean = image mean luma
  out  = clamp01(1 + S * (luma - mean) / mean)      -- "ALBEDO_DETAIL_S 1.6"
Variant B (fixed-point 1.0 base): out = clamp01(1 + S*(luma-mean)) with
luma-mean never exceeding ~0.4 in practice.

Prints, per texture: mean luma, luma p5/p50/p95, chroma (mean |rgb - luma|),
and the post-remap chroma + hue-preservation check for S=1.6.
"""
from PIL import Image
import os, sys

BASE = "/home/z/my-project/work/WeildBuild/platform/public/textures"
SETS = sorted(d for d in os.listdir(BASE)
              if os.path.isfile(os.path.join(BASE, d, "albedo.jpg")))

def analyze(path):
    im = Image.open(path).convert("RGB")
    im.thumbnail((256, 256))  # stats don't need full res
    px = list(im.getdata())
    n = len(px)
    luma = [(0.2126*r + 0.7152*g + 0.0722*b)/255.0 for r, g, b in px]
    chroma = [max(r,g,b)/255.0 - min(r,g,b)/255.0 for r, g, b in px]
    mean = sum(luma)/n
    ls = sorted(luma)
    p5, p50, p95 = ls[int(0.05*n)], ls[int(0.5*n)], ls[int(0.95*n)]
    mc = sum(chroma)/n
    # post-remap (S=1.6, mean-normalized): out = clamp01(1 + 1.6*(luma-mean)/mean)
    # chroma post = chroma * (out/luma) per texel (scale only; hue kept)
    S = 1.6
    post_chroma = 0.0
    for (r, g, b), l in zip(px, luma):
        out = max(0.0, min(1.0, 1 + S*(l-mean)/mean)) if mean > 1e-6 else 1.0
        scale = out/max(l, 1e-6)
        c = (max(r,g,b) - min(r,g,b))/255.0
        post_chroma += min(c*scale, 1.0)
    post_chroma /= n
    return dict(mean=mean, p5=p5, p50=p50, p95=p95, chroma=mc, post=post_chroma,
                dark_frac=sum(1 for l in luma if l < 0.25)/n)

print(f"{'set':22s} {'meanL':>6s} {'p5':>5s} {'p50':>5s} {'p95':>5s} {'chroma':>7s} {'postC':>6s} {'%dark':>6s}")
rows = []
for s in SETS:
    st = analyze(os.path.join(BASE, s, "albedo.jpg"))
    rows.append((s, st))
    print(f"{s:22s} {st['mean']:6.3f} {st['p5']:5.2f} {st['p50']:5.2f} {st['p95']:5.2f} {st['chroma']:7.3f} {st['post']:6.3f} {st['dark_frac']*100:5.1f}%")
# Focus: the owner's example (grass on a white part must read white) and
# the most-saturated sets.
worst = sorted(rows, key=lambda r: -r[1]['chroma'])[:6]
print("\nMost chromatic sets (these drove the 'too opaque' complaint):")
for s, st in worst:
    print(f"  {s:22s} chroma={st['chroma']:.3f} -> post-remap {st['post']:.3f}  (mean luma {st['mean']:.3f})")
sys.exit(0)
