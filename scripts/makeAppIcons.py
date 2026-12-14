#!/usr/bin/env python3
"""Android app icon and launch images from the CanDo! logos.  Usage: python3 -I scripts/makeAppIcons.py"""
import glob, io, os
import gi
gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESIGN = os.path.join(ROOT, 'CanDo! App UI Design')
RES = os.path.join(ROOT, 'android/app/src/main/res')

def render(path, width):
    ok, data = GdkPixbuf.Pixbuf.new_from_file_at_size(path, width, -1).save_to_bufferv('png', [], [])
    return Image.open(io.BytesIO(data)).convert('RGBA')

mark = render(os.path.join(DESIGN, 'logomark.svg'), 1024)
mark = mark.crop(mark.getbbox())

def centred(size, scale, shape=None):
    """A square icon with the mark in the middle, on nothing, a rounded square or a circle."""
    canvas = Image.new('RGBA', (size * 4, size * 4), (0, 0, 0, 0))
    draw, edge = ImageDraw.Draw(canvas), size * 4 - 1
    if shape == 'round':
        draw.ellipse((0, 0, edge, edge), fill='white')
    elif shape == 'square':
        draw.rounded_rectangle((0, 0, edge, edge), radius=size * 4 // 5, fill='white')
    art = mark.copy()
    art.thumbnail((int(size * 4 * scale),) * 2, Image.LANCZOS)
    canvas.alpha_composite(art, ((canvas.width - art.width) // 2, (canvas.height - art.height) // 2))
    return canvas.resize((size, size), Image.LANCZOS)

for density, px in {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}.items():
    folder = os.path.join(RES, 'mipmap-' + density)
    centred(px, .78, 'square').save(os.path.join(folder, 'ic_launcher.png'))
    centred(px, .70, 'round').save(os.path.join(folder, 'ic_launcher_round.png'))
    # adaptive icon layer is 108dp; Android may crop everything outside the middle 66dp
    centred(px * 108 // 48, .52).save(os.path.join(folder, 'ic_launcher_foreground.png'))

# launch images: the design's splash background (412 x 917) with the full logo
background = render(os.path.join(DESIGN, 'splash screen bg.svg'), 1920)
logo = render(os.path.join(DESIGN, 'fulllogo.svg'), 1024)
logo = logo.crop(logo.getbbox())
for path in glob.glob(os.path.join(RES, 'drawable*', 'splash.png')):
    w, h = Image.open(path).size
    scale = max(w / background.width, h / background.height)
    bg = background.resize((round(background.width * scale), round(background.height * scale)), Image.LANCZOS)
    page = Image.new('RGBA', (w, h), 'white')
    page.alpha_composite(bg.crop(((bg.width - w) // 2, bg.height - h, (bg.width - w) // 2 + w, bg.height)))
    art = logo.copy()
    art.thumbnail((int(min(w, h) * .56),) * 2, Image.LANCZOS)
    page.alpha_composite(art, ((w - art.width) // 2, (h - art.height) // 2))
    page.convert('RGB').save(path, optimize=True)
print('app icons and launch images written')
