#!/usr/bin/env python3
"""wohnung-barrierefrei-de.svg: echte 2-Zimmer-Wohnung aus dem PLOTRA-Grundrissgenerator (riegel-klein, Variante 1,
Wohnung 1, 58,95 m² WoFlV) neben der Liste, was sich am Grundriss geometrisch prüfen lässt.

Aufruf (aus apps/website/scripts): python3 app_barrierefrei.py GEN_DIR
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'public/img/blog/wohnung-barrierefrei-de.svg')
FONT = "'Funnel Sans', Helvetica, Arial, sans-serif"


def txt(x, y, s, size, fill='#22292B', weight=400):
    return f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}">{s}</text>'


def main(gen):
    tmp = OUT + '.plan.svg'
    subprocess.run([sys.executable, os.path.join(HERE, 'app_grundriss.py'), os.path.join(gen, 'riegel-klein-1.svg'), tmp, 'detail', 'de',
                    '--crop', '700,700,8100,14300', '--mark', 'unit:0'], check=True, stdout=subprocess.DEVNULL)
    plan = open(tmp).read()
    os.remove(tmp)
    plan = re.sub(r'<text[^>]*>WE 1 · [^<]*</text>', '', plan)  # Wohnung steht in der Überschrift
    vw, vh = map(float, re.search(r'viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"', plan).groups())
    W, H = 1200, 640
    ph = H - 40
    pw = ph * vw / vh
    plan = re.sub(r' width="\d+" height="\d+"', f' x="20" y="20" width="{pw:.0f}" height="{ph:.0f}"', plan, count=1)
    x = 20 + pw + 60
    o = [txt(x, 70, '2-Zimmer-Wohnung, 58,95 m² (WoFlV)', 24, weight=600),
         txt(x, 100, 'Grundrissgenerator PLOTRA, Riegel 34 × 12 m, Dreispänner', 16, '#5F6669')]
    y = 160
    for titel, farbe, punkte in (
        ('Geometrisch prüfbar', '#3E7C80', ['Bewegungsflächen 120 × 120 cm je Raum', 'Flur- und Türbreiten', 'Flächen vor Bett, Küche und Möbeln', 'Stufenlose Erreichbarkeit']),
        ('Nicht geometrisch prüfbar', '#93989A', ['Bedienelemente, Höhen der Ausstattung', 'Kontraste, Orientierung', 'Ausführung, Bodenbeläge'])):
        o.append(txt(x, y, titel, 19, weight=600))
        y += 36
        for p in punkte:
            o.append(f'<circle cx="{x + 7}" cy="{y - 6}" r="6" fill="{farbe}"/>' + txt(x + 24, y, p, 17))
            y += 32
        y += 28
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img"><rect width="{W}" height="{H}" fill="#FFFFFF"/>'
           + plan.replace('<?xml version="1.0"?>', '') + ''.join(o) + '</svg>\n')
    open(OUT, 'w').write(svg)
    print(OUT, f'{pw:.0f}')


if __name__ == '__main__':
    main(sys.argv[1])
