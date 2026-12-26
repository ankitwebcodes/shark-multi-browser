"""Draws the app icon: a fin over teal water. Also draws one Dock icon per profile colour.
Usage: python3 icon.py out.icns icons-folder"""
import math, sys
from PIL import Image, ImageDraw
S = 2048
def bez(a, b, c, d, n=60):
    return [tuple((1-t)**3*a[i]+3*(1-t)**2*t*b[i]+3*(1-t)*t*t*c[i]+t**3*d[i] for i in (0, 1)) for t in (k/n for k in range(n+1))]
def draw(rgb):
    img = Image.new('RGBA', (S, S)); mask = Image.new('L', (S, S))
    box = (200, 200, S-200, S-200)
    ImageDraw.Draw(mask).rounded_rectangle(box, 370, fill=255)
    art = Image.new('RGBA', (S, S)); d = ImageDraw.Draw(art)
    for y in range(S):
        t = y / S; d.line((0, y, S, y), fill=tuple(int(a+(b-a)*t) for a, b in zip((16, 56, 66), (44, 128, 134))) + (255,))
    fin = bez((4, 60), (20, 52), (26, 22), (58, 6)) + bez((58, 6), (53, 24), (56, 46), (70, 60))
    d.polygon([(470+x*15.5, 440+y*15.5) for x, y in fin], fill=rgb + (255,))
    for base, col, ph in ((1270, (47, 143, 146), 0), (1400, (26, 85, 96), 2), (1530, (7, 23, 29), 4)):
        d.polygon([(x, base+math.sin(x/210+ph)*38) for x in range(0, S+8, 8)] + [(S, S), (0, S)], fill=col + (255,))
    img.paste(art, (0, 0), mask); img = img.resize((1024, 1024), Image.LANCZOS)
    return img
draw((255, 106, 61)).save(sys.argv[1])
draw((255, 106, 61)).resize((256, 256), Image.LANCZOS).save(sys.argv[1].rsplit('.',1)[0] + '.ico' if len(sys.argv)>1 else 'icon.ico', sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
for c in ('ff6a3d', 'ffc145', '7ddf64', '3fd0c9', '4aa8ff', '9d8bff', 'ff7ab6', 'd9e4e6'):
    draw(tuple(bytes.fromhex(c))).resize((512, 512), Image.LANCZOS).save(f'{sys.argv[2]}/{c}.png')
