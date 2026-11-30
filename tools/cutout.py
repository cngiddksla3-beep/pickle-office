#!/usr/bin/env python3
"""Remove a near-white studio background from a generated avatar PNG.

Flood-fills from the borders so interior white details (highlights, cups)
stay intact, then feathers the edge slightly.
"""
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageFilter

THRESH = 236          # brightness considered "background white"
FEATHER = 1.2


def cutout(src: str, dst: str, thresh: int = THRESH) -> None:
    im = Image.open(src).convert("RGBA")
    a = np.array(im).astype(np.int16)
    h, w = a.shape[:2]
    rgb = a[:, :, :3]
    mn = rgb.min(axis=2)
    mx = rgb.max(axis=2)
    near_white = (mn >= thresh) & ((mx - mn) <= 12)

    # flood fill from the border across near-white pixels
    bg = np.zeros((h, w), dtype=bool)
    dq = deque()
    for x in range(w):
        for y in (0, h - 1):
            if near_white[y, x] and not bg[y, x]:
                bg[y, x] = True
                dq.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if near_white[y, x] and not bg[y, x]:
                bg[y, x] = True
                dq.append((y, x))
    while dq:
        y, x = dq.popleft()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            ny, nx = y + dy, x + dx
            if 0 <= ny < h and 0 <= nx < w and near_white[ny, nx] and not bg[ny, nx]:
                bg[ny, nx] = True
                dq.append((ny, nx))

    alpha = np.where(bg, 0, 255).astype(np.uint8)
    am = Image.fromarray(alpha, mode="L").filter(ImageFilter.GaussianBlur(FEATHER))
    out = im.copy()
    out.putalpha(am)

    bbox = out.getbbox()
    if bbox:
        out = out.crop(bbox)
    out.save(dst)
    print(f"{dst}: {out.size[0]}x{out.size[1]} from {w}x{h}")


if __name__ == "__main__":
    cutout(sys.argv[1], sys.argv[2])
