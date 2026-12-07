# Dunkle Fassungen der hellen Kartenbilder aus der App (Boden der 3D-Szene, Standortkarten, Flurstückskarte),
# angelehnt an den Kartenstil der App im Darkmode: Grund fast schwarz, Straßen etwas heller, Grün und Wasser dunkel getönt.
# Farbtabelle (3D-LUT): bekannte Kartenfarben werden gezielt ersetzt, alles andere hell/dunkel gespiegelt bei gleichem Farbton.
# Aufruf: python3 tools/karte-dunkel.py  →  assets/scene{,-feat,-ter}/<name>-dunkel.webp
import colorsys, math, os
from PIL import Image, ImageFilter
H = lambda s: tuple(int(s[i:i + 2], 16) for i in (1, 3, 5))
PAL = [('#f6f6f4', '#15191a'), ('#f0f5f1', '#15191a'), ('#ffffff', '#272d2e'), ('#c8d8cc', '#1b2822'),
       ('#e4ece7', '#1c2222'), ('#e5eae6', '#1e2425'), ('#c1ced5', '#132131'), ('#dde3e8', '#162232')]
PAL = [(H(a), H(b)) for a, b in PAL]
S2, FB = 2 * 9.0 ** 2, math.exp(-22.0 ** 2 / (2 * 9.0 ** 2))
def spiegel(c):
    h, l, s = colorsys.rgb_to_hls(*[v / 255 for v in c])
    l = 0.08 + (1 - l) * 0.84
    return [v * 255 for v in colorsys.hls_to_rgb(h, l, s * 0.8)]
def f(c):
    ws, acc = 0.0, [0.0, 0.0, 0.0]
    for a, b in PAL:
        w = math.exp(-sum((x - y) ** 2 for x, y in zip(c, a)) / S2); ws += w
        for i in range(3): acc[i] += w * b[i]
    m = spiegel(c)
    for i in range(3): acc[i] += FB * m[i]
    ws += FB
    return [v / ws / 255 for v in acc]
N = 33
tab = []
for b in range(N):
    for g in range(N):
        for r in range(N):
            tab.extend(f((r * 255 / (N - 1), g * 255 / (N - 1), b * 255 / (N - 1))))
lut = ImageFilter.Color3DLUT(N, tab)
for d, n in [(d, n) for d in [os.path.join(os.path.dirname(__file__), '..', 'assets', x) for x in ('scene', 'scene-feat', 'scene-ter')] for n in sorted(os.listdir(d))]:
    if not n.endswith('.webp') or '-dunkel' in n or not (n.startswith('canvas') or n.startswith('site-')): continue
    im = Image.open(os.path.join(d, n)); a = im.getchannel('A') if im.mode == 'RGBA' else None
    o = im.convert('RGB').filter(lut)
    if a: o.putalpha(a)
    o.save(os.path.join(d, n.replace('.webp', '-dunkel.webp')), quality=82, method=6)
    print(n)
