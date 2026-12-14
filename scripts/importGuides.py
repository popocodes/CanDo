#!/usr/bin/env python3
"""Turns the designer's Popo GIFs into app files.

Usage: python3 -I scripts/importGuides.py <folder with 'popo gif file'>
Writes public/assets/guides/bedroom/ (one animation per micro-step).
"""
import sys
from pathlib import Path
from PIL import Image, ImageSequence

gifs = Path(sys.argv[1])
out = Path(__file__).resolve().parent.parent / 'public/assets/guides/bedroom'

# (quest, step) -> file. Matched by what Popo does: in the pillow quest the file called
# 3.gif is the fluffing (step 2) and 2.gif is putting the pillow on the bed (step 3).
MAP = {
    'Quest 1 Clear Your Bed': ['1.gif', '2.gif', '3.gif'],
    'Quest 2 Fix Your Bedsheet': ['step1.gif', 'step2.gif', '3.gif'],
    'Quest 3 Arrange Your Pillow': ['1.gif', '3.gif', '2.gif'],
    'Quest 4 Spread Your Blanket': ['1.gif', '2.gif', '3.gif'],
    'Quest 5 Finish Your Bed': ['1 step.gif', '1.gif', '5.gif'],
}

def bars(frame):
    """Rows of black letterbox at the top and bottom."""
    g = frame.convert('L')
    w, h = g.size
    dark = lambda y: max(g.crop((0, y, w, y + 1)).getdata()) < 40
    top = 0
    while top < h // 4 and dark(top):
        top += 1
    bottom = h
    while bottom > h * 3 // 4 and dark(bottom - 1):
        bottom -= 1
    # a couple of extra rows removes the soft edge the GIF colours leave behind
    return (top + 2 if top else 0), (bottom - 2 if bottom < h else h)

out.mkdir(parents=True, exist_ok=True)
for q, (folder, files) in enumerate(MAP.items(), 1):
    for s, name in enumerate(files, 1):
        src = Image.open(gifs / 'popo gif file' / folder / name)
        frames, times = [], []
        for f in ImageSequence.Iterator(src):
            times.append(f.info.get('duration', 100))
            frames.append(f.convert('RGB'))
        top, bottom = bars(frames[0])
        frames = [f.crop((0, top, f.width, bottom)) for f in frames]
        frames[0].save(out / f'q{q}_s{s}.webp', save_all=True, append_images=frames[1:],
                       duration=times, loop=0, quality=72, method=6)
total = sum(p.stat().st_size for p in out.iterdir())
print(f'{len(list(out.glob("*.webp")))} animations, {total / 1e6:.1f} MB in {out}')
