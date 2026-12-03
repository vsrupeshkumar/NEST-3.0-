"""Crop each transparent PNG to its content and encode it as WebP for the app.

usage: python3 encode.py <pngDir> <outDir>
"""
import glob
import os
import sys

from PIL import Image

src, out = sys.argv[1], sys.argv[2]
for f in sorted(glob.glob(os.path.join(src, '*.png'))):
    im = Image.open(f).convert('RGBA')
    x0, y0, x1, y1 = im.getchannel('A').point(lambda a: 255 if a > 6 else 0).getbbox()
    pad = 16
    im = im.crop((max(0, x0 - pad), max(0, y0 - pad), min(im.width, x1 + pad), min(im.height, y1 + pad)))
    im.thumbnail((760, 760), Image.LANCZOS)
    name = os.path.splitext(os.path.basename(f))[0]
    im.save(os.path.join(out, name + '.webp'), 'WEBP', quality=86, method=6)
    print(name, im.size)
