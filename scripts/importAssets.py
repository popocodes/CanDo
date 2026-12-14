#!/usr/bin/env python3
"""Rebuilds public/assets/ui from the designer's asset pack.

Usage (from the project folder):  python3 -I scripts/importAssets.py <unzipped "asset svg" folder>

Popo poses and faces are big embedded photos, so they become small PNGs.
Everything else stays SVG. A few tutorial pictures are not in the pack and are
cut out of the screens in "CanDo! App UI Design". Needs python3-gi, Pillow and pdftoppm.
"""
import io, json, os, re, shutil, subprocess, sys
import gi
gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACK = os.path.abspath(sys.argv[1])
DESIGN = os.path.join(ROOT, 'CanDo! App UI Design')
OUT = os.path.join(ROOT, 'public/assets/ui')
NEW = OUT + '.new'   # build beside the old folder, swap only when everything worked

def slug(name):
    return re.sub(r'[^a-z0-9]+', '_', name.lower().replace('·', ' ')).strip('_')

def render(src, width):
    pix = GdkPixbuf.Pixbuf.new_from_file_at_size(src, width, -1)
    ok, data = pix.save_to_bufferv('png', [], [])
    return Image.open(io.BytesIO(data)).convert('RGBA')

def dest(rel):
    path = os.path.join(NEW, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    return path

def svg(src, rel, edit=None):
    text = open(os.path.join(PACK, src), encoding='utf-8').read()
    if re.search(r'<script|<foreignObject|javascript:|\son\w+=', text, re.I):
        raise SystemExit(f'{src}: contains script, not copied')
    if edit:
        changed = edit(text)
        if changed == text:
            raise SystemExit(f'{src}: the expected change did not apply')
        text = changed
    open(dest(rel), 'w', encoding='utf-8').write(text)

def trimmed(src, rel, size):
    im = render(os.path.join(PACK, src), 260 * 3)
    im = im.crop(im.getbbox())
    im.thumbnail((size, size))
    im.save(dest(rel), optimize=True)

shutil.rmtree(NEW, ignore_errors=True)

# Popo: poses, outfits and faces
LOOKS = {'standing (plain)': 'plain', 'Astro Helmet': 'astro_helmet', 'Star Cap': 'star_cap', 'Crown': 'crown',
         'Moon Beanie': 'moon_beanie', 'Star Shades': 'star_shades', 'Space Goggles': 'space_goggles',
         'Hero Cape': 'hero_cape', 'Bow Tie': 'bow_tie'}
for f in sorted(os.listdir(PACK)):
    if f.startswith('Pose card · '):
        name = f[len('Pose card · '):-4]
        if name in LOOKS:
            trimmed(f, f'looks/{LOOKS[name]}.png', 640)
        else:
            trimmed(f, f'popo/{name}.png', 560)
    elif f.startswith('Face card · '):
        trimmed(f, f"faces/{slug(f[len('Face card · '):-4].split(' (')[0])}.png", 200)

# wardrobe items arrive faded (the "locked" look); the app fades locked ones itself
for key in LOOKS.values():
    if key != 'plain':
        name = next(n for n, k in LOOKS.items() if k == key)
        svg(f'item/{name}.svg', f'items/{key}.svg', lambda t: t.replace('<g opacity="0.5">', '<g>', 1))

for key, name in {'bedroom': 'Bedroom', 'bathroom': 'Bathroom', 'kitchen': 'Kitchen', 'dining': 'Dining',
                  'living_room': 'Living Room', 'laundry': 'Laundry', 'entryway': 'Entryway', 'study': 'Study',
                  'school_bag': 'School Bag', 'play_area': 'Playroom'}.items():
    svg(f'room/{name}.svg', f'rooms/{key}.svg')
svg('Bedroom icon.svg', 'rooms/bedroom_round.svg')
for key, name in {'ice_cream': 'ice', 'game_time': 'game', 'pizza': 'pizza', 'movie': 'film', 'book': 'book', 'bike': 'bike'}.items():
    svg(f'icon/{name}.svg', f'perks/{key}.svg')
# the app's four animal choices, each on its coloured circle
for key, name in {'bear': 'Aiman', 'bunny': 'Sara', 'fox': 'Sam', 'panda': 'Zoe'}.items():
    svg(f'avatar/{name}.svg', f'avatars/{key}.svg')
for key in ('Commander', 'Cadet'):
    svg(f'role/{key}.svg', f'roles/{key.lower()}.svg')
for f in os.listdir(os.path.join(PACK, 'state')):
    svg(f'state/{f}', f'state/{slug(f[:-4])}.svg')
svg('Illustration · wifiOff.svg', 'state/offline.svg')
for f in os.listdir(os.path.join(PACK, 'progress')):
    if f.startswith('story '):
        svg(f'progress/{f}', f'story/{slug(f[6:-4])}.svg')
for n in range(1, 7):
    svg(f'bubble/{n}.svg', f'bubble/{n}.svg')
svg('bubble/game.svg', 'bubble/game.svg')
for name in ('Cosmic Glow', 'Moon Mint', 'Sunny Planet', 'Pink Nebula'):
    for state in ('locked', 'unlocked'):
        svg(f'wardrobe/backdrop · {name} · {state}.svg', f'backdrops/{slug(name)}_{state}.svg')
svg('wardrobe/stage.svg', 'wardrobe/stage.svg')
svg('Tab icon-1.svg', 'wardrobe/tab_hats_on.svg')
svg('Tab icon.svg', 'wardrobe/tab_hats.svg')
for kind in ('gear', 'backdrops'):
    svg(f'wardrobe/tab {kind}.svg', f'wardrobe/tab_{kind}.svg')
    svg(f'wardrobe/tab {kind}-1.svg', f'wardrobe/tab_{kind}_on.svg')
svg('wardrobe/lock.svg', 'icons/lock_badge.svg')
for name in ('email', 'password', 'google', 'apple'):
    svg(f'form/{name}.svg', f'icons/{name}.svg')
svg('icon/home.svg', 'icons/kid_home.svg')
svg('icon/star.svg', 'icons/kid_star.svg')
svg('icon/bag.svg', 'icons/kid_bag.svg')
svg('icon/bag · active.svg', 'icons/kid_bag_on.svg')
svg('status.svg', 'icons/done.svg')
svg('cam.svg', 'icons/camera.svg')
for key, name in {'sos': 'sos', 'popped': 'popped', 'best': 'best today', 'easy': 'easy mission'}.items():
    svg(f'icon/{name}.svg', f'icons/{key}.svg')

# One-colour interface icons are written into js/ui/icons.js so they can follow the text colour.
# (file, main colour, detail colour that should match the background)
UI_ICONS = {'back': ('Back icon.svg', '#1E1A3C', None), 'next': ('icon/chevron-right.svg', 'white', None),
            'home': ('icon/home.svg', '#70459E', None), 'flag': ('icon/flag.svg', '#352C7A', None),
            'inbox': ('icon/inbox.svg', '#352C7A', 'white'), 'bag': ('icon/ticket.svg', '#352C7A', None),
            'gear': ('icon/gear.svg', 'white', '#70459E'), 'pause': ('Pause icon.svg', '#70459E', None),
            'sound': ('Narration icon.svg', '#70459E', None), 'qr': ('icon/qr-scan.svg', 'white', None)}
icons = {}
for key, (src, main, cut) in UI_ICONS.items():
    body = re.search(r'<svg[^>]*>(.*)</svg>', open(os.path.join(PACK, src), encoding='utf-8').read(), re.S).group(1)
    if re.search(r'<script|<foreignObject|javascript:|\son\w+=|url\(|<defs', body, re.I):
        raise SystemExit(f'{src}: not a plain icon')
    body = body.replace(f'="{main}"', '="@main@"')
    if cut:
        body = body.replace(f'="{cut}"', '="var(--cut, #fff)"')
    if '@main@' not in body:
        raise SystemExit(f'{src}: main colour {main} not found')
    icons[key] = ' '.join(body.replace('@main@', 'currentColor').split())

# backgrounds (the clouds file starts with a white sheet that would hide the screen)
svg('splash screen bg.svg', 'splash-bg.svg')
svg('BG/Clouds.svg', 'clouds.svg', lambda t: t.replace('<rect width="412" height="917" fill="white"/>\n', '', 1))

# not in the pack: logos, and tutorial pictures cut from the design screens
for key, name in {'full': 'fulllogo', 'wordmark': 'secondary logo', 'mark': 'logomark'}.items():
    render(os.path.join(DESIGN, name + '.svg'), 640).save(dest(f'brand/{key}.png'), optimize=True)
for key, screen in {'toy_box': '1.4b Child Tutorial 2.svg', 'gift': '1.4c Child Tutorial 3.svg', 'gamepad': '5.5 Free Time Arcade.svg',
                    'happy_star': '4.1i Half Star Won Back.svg'}.items():
    im = render(os.path.join(DESIGN, screen), 412 * 3).crop(tuple(v * 3 for v in (140, 193, 272, 325)))
    ring = Image.new('L', im.size, 0)
    ImageDraw.Draw(ring).ellipse((0, 0, im.width - 1, im.height - 1), fill=255)
    im.putalpha(ring)
    im.save(dest(f'story/{key}.png'), optimize=True)
for n, letter in enumerate('abcd', 1):
    pdf = next(f for f in os.listdir(DESIGN) if f.startswith(f'1.2{letter} Parent Tutorial'))
    top = '369' if letter == 'd' else '718'
    subprocess.run(['pdftoppm', '-r', '216', '-png', '-singlefile', '-x', '66', '-y', top, '-W', '1104', '-H', '636',
                    os.path.join(DESIGN, pdf), dest(f'tutorial/{n}')], check=True, stderr=subprocess.DEVNULL)
    im = Image.open(dest(f'tutorial/{n}.png')).convert('RGB')
    im.thumbnail((780, 780))
    im.save(dest(f'tutorial/{n}.png'), optimize=True)

with open(os.path.join(ROOT, 'public/js/ui/icons.js'), 'w', encoding='utf-8') as f:
    f.write('// Made by scripts/importAssets.py from the asset pack. Do not edit by hand.\n')
    f.write('window.CANDO_ICONS = ' + json.dumps(icons, indent=1) + ';\n')
shutil.rmtree(OUT, ignore_errors=True)
os.rename(NEW, OUT)
print('public/assets/ui rebuilt')
