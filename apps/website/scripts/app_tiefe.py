#!/usr/bin/env python3
"""Gebäudetiefe und Flächeneffizienz aus echten Generator-Ergebnissen (public/img/blog/tiefe-effizienz-{de,en}.svg).

Derselbe Riegel 34 m lang bei 11, 12, 13 und 14 m Tiefe, je der beste Zweispänner (zwei Kerne, vier Wohnungen je Geschoss)
des Grundrissgenerators (packages/floorplan). Die Pläne kommen aus app_grundriss.py (schema, --nolegend).

Aufruf (aus apps/website/scripts): python3 app_tiefe.py PLAN_DIR
PLAN_DIR enthält t11-de.svg … t14-en.svg (app_grundriss.py schema DE/EN der Varianten unten).
"""
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'public/img/blog')
FONT = "'Funnel Sans', Helvetica, Arial, sans-serif"
APT = ['#DDEAF3', '#BFD5E3', '#9DBCD1', '#7CA4BE', '#5C8DAB']

# Tiefe → Generator-Variante, Wohnungen (Zimmer, m² WoFlV), Wohnfläche je Geschoss, BGF je Geschoss
DATEN = [
    (11, 'tiefe-11 #1', [3, 3, 3, 3], [72.6, 71.1, 73.6, 72.6], 290.0, 374),
    (12, 'riegel-familie #8', [3, 3, 3, 3], [80.7, 79.0, 81.8, 80.7], 322.2, 408),
    (13, 'tiefe-13 #7', [3, 3, 3, 3], [88.6, 87.5, 86.8, 89.5], 352.4, 442),
    (14, 'tiefe-14 #12', [3, 3, 4, 3], [96.7, 73.2, 116.6, 97.7], 384.3, 476),
]


def zahl(v, lang, d):
    s = f'{v:,.{d}f}'
    return s.replace(',', 'X').replace('.', ',').replace('X', '.') if lang == 'de' else s


def txt(x, y, s, size, fill='#22292B', weight=400, anchor='start'):
    return f'<text x="{x:.0f}" y="{y:.0f}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{s}</text>'


def main(src):
    for lang in ('de', 'en'):
        W, cw, s = 1200, 580, 560 / 40000  # px je mm, gleicher Maßstab für alle vier Pläne
        plans = []
        for d, *_ in DATEN:
            svg = open(os.path.join(src, f't{d}-{lang}.svg')).read()
            vw, vh = map(float, re.search(r'viewBox="0 0 ([\d.]+) ([\d.]+)"', svg).groups())
            svg = svg.replace('id="hatch"', f'id="hatch{d}"').replace('url(#hatch)', f'url(#hatch{d})')
            plans.append((svg, vw, vh))
        rowh = max(vh for _, _, vh in plans) * s
        body, y0 = '', 0
        for i, ((d, var, zi, wf, sum_wf, bgf), (svg, vw, vh)) in enumerate(zip(DATEN, plans)):
            x = (i % 2) * (cw + 40)
            y = y0 + (i // 2) * (rowh + 92)
            pw, ph = vw * s, vh * s
            body += svg.replace('<svg ', f'<svg x="{x + (cw - pw) / 2:.1f}" y="{y + rowh - ph:.1f}" ', 1).replace(re.search(r' width="[\d.]+" height="[\d.]+"', svg).group(0), f' width="{pw:.1f}" height="{ph:.1f}"', 1)
            eff = sum_wf / bgf
            kopf = f'{d} m {"Tiefe" if lang == "de" else "deep"}'
            body += txt(x + 8, y + rowh + 30, kopf, 19, '#22292B', 600)
            body += txt(x + cw - 8, y + rowh + 30, zahl(eff, lang, 2), 19, '#22292B', 600, 'end')
            werte = (f'Wohnfläche {zahl(sum_wf, lang, 0)} m² auf {bgf} m² BGF · Ø Wohnung {zahl(sum_wf / 4, lang, 0)} m²' if lang == 'de'
                     else f'living area {zahl(sum_wf, lang, 0)} m² on {bgf} m² GFA · avg. unit {zahl(sum_wf / 4, lang, 0)} m²')
            body += txt(x + 8, y + rowh + 56, werte, 15, '#5F6669')
            body += f'<path d="M{x + 8} {y + rowh + 8}h{cw - 16}" stroke="#C8CBCC" stroke-width="1"/>'
        H = int(y0 + 2 * (rowh + 92) + 40)
        lx, ly = 8, H - 22
        for z in (3, 4):
            name = f'{z} Zimmer' if lang == 'de' else f'{z} rooms'
            body += f'<rect x="{lx}" y="{ly - 14}" width="18" height="18" fill="{APT[z - 1]}" stroke="#93989A" stroke-width="1"/>' + txt(lx + 26, ly, name, 15, '#5F6669')
            lx += 140
        quelle = ('Riegel 34 m, Zweispänner mit zwei Kernen, Grundrissgenerator PLOTRA · rechts: Wohnfläche ÷ BGF' if lang == 'de'
                  else 'Block 34 m long, two two-unit cores, PLOTRA floor plan generator · right: living area ÷ GFA')
        body += txt(W - 8, ly, quelle, 15, '#5F6669', 400, 'end')
        out = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img"><rect width="{W}" height="{H}" fill="#FFFFFF"/>{body}</svg>\n'
        open(os.path.join(OUT, f'tiefe-effizienz-{lang}.svg'), 'w').write(out)
        print(lang, W, H)


if __name__ == '__main__':
    main(sys.argv[1])
