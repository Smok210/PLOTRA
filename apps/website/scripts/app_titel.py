#!/usr/bin/env python3
"""Titelbilder der Blogartikel aus echten App-Grafiken (1200 × 675).

  Grundrisse   – echte Ergebnisse des Grundrissgenerators (packages/floorplan), über app_grundriss.py in App-Farben
  3D-Ansichten – Ausschnitte der Aufnahmen aus dem Betrachter der App (neu/assets/img/app, neu/assets/scene)
  Lagepläne    – entstehen in app_lageplan.mjs (sitePlanSVG der App)
  Rettungswege – titel-gebaeudeklassen.svg entsteht in app_rettungswege.py

Aufruf (aus apps/website/scripts): python3 app_titel.py GEN_DIR
GEN_DIR enthält die Generator-SVGs (Dateinamen siehe PLAENE), erzeugt mit dem Generator-Test (siehe app_grundriss.py).
"""
import os
import subprocess
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.dirname(HERE)
OUT = os.path.join(WEB, 'public/img/blog')
APP = os.path.join(WEB, 'neu/assets/img/app')
SCENE = os.path.join(WEB, 'neu/assets/scene')
W, H = 1200, 675

# Titel ← Aufnahme aus der App, Ausschnitt (Mittelpunkt x, y als Anteil, Zoom ≥ 1)
RASTER = {
    'aufstockung': ('fac-klinker.webp', .5, .5, 1.0),
    'bau-turbo': ('viz-modell.webp', .5, .52, 1.0),
    'fallstudie': ('viz-rendering.webp', .5, .5, 1.0),
    'geodaten': ('city.webp', .72, .42, 1.75),
    'vs-hektar': ('fac-holz.webp', .5, .5, 1.0),
    'vs-forma': ('sun-simulation.webp', .5, .5, 1.0),
    'machbarkeit-minuten': ('rendering.webp', .5, .5, 1.0),
    'abstandsflaechen-prinzip': ('law.webp', .5, .5, 1.0),
    'vs-testfit': ('sun-wohnung.webp', .5, .5, 1.0),
    'machbarkeitsstudie-kosten': ('s3-15.webp', .36, .55, 1.35),
    'bebauungsplan': ('scene:site-bplan-2x.webp', .5, .5, 1.6),
    'xplanung': ('scene:site-bplan-2x.webp', .42, .45, 2.6),
    'baurecht-ebenen': ('scene:site-bplan-2x.webp', .58, .55, 1.15),
}

# Titel ← Generator-Grundriss (Datei in GEN_DIR), Darstellung, Ausschnitt in mm (x0,y0,x1,y1) oder None
PLAENE = {
    'flaecheneffizienz': ('riegel-klein-1.svg', 'schema', None),
    'wohnungsmix': ('riegel-gemischt-7.svg', 'schema', None),
    'residualwert': ('riegel-familie-8.svg', 'schema', None),
    'genai-parametrisch': ('G5-PH-22x22-1.svg', 'schema', None),
    'grasshopper': ('G4-L-30x32.5-1.svg', 'schema', None),
    'parametrisch': ('G3-LG-40x11-2.svg', 'schema', None),
    'grundriss-generator': ('G1-Z2-25x13-11.svg', 'schema', None),
    'ki-grundriss': ('riegel-familie-8.svg', 'detail', (1000, 1000, 18000, 10500)),
    'regelbasiert': ('riegel-klein-1.svg', 'detail', (8000, 1000, 26000, 14000)),
    'rules-as-code': ('G2-Z3-30x12.5-1.svg', 'detail', (1000, 1000, 17000, 14500)),
    'wohnflaeche': ('riegel-familie-6.svg', 'detail', (17000, 1000, 35000, 15200)),
    'barrierefrei': ('G5-PH-22x22-1.svg', 'detail', (1000, 1000, 13000, 13000)),
    'software-vergleich': ('riegel-familie-8.svg', 'detail', None),
    'volumen-grundriss': ('G4-L-30x32.5-1.svg', 'detail', (1000, 1000, 20000, 15000)),
}


def raster(name, src, fx, fy, zoom):
    p = os.path.join(SCENE, src[6:]) if src.startswith('scene:') else os.path.join(APP, src)
    im = Image.open(p).convert('RGB')
    iw, ih = im.size
    cw = min(iw, ih * W / H) / zoom
    ch = cw * H / W
    x0 = min(max(0, fx * iw - cw / 2), iw - cw)
    y0 = min(max(0, fy * ih - ch / 2), ih - ch)
    im.crop((round(x0), round(y0), round(x0 + cw), round(y0 + ch))).resize((W, H), Image.LANCZOS).save(
        os.path.join(OUT, f'titel-{name}.webp'), 'WEBP', quality=84, method=6)


def plan(name, gen, src, mode, crop):
    args = [sys.executable, os.path.join(HERE, 'app_grundriss.py'), os.path.join(gen, src), os.path.join(OUT, f'titel-{name}.svg'), mode, 'de', '--aspect', str(W / H), '--nolegend']
    if crop:
        args += ['--crop', ','.join(map(str, crop))]
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)


if __name__ == '__main__':
    gen = sys.argv[1]
    only = set(sys.argv[2:])
    for n, v in RASTER.items():
        if not only or n in only:
            raster(n, *v)
    for n, v in PLAENE.items():
        if not only or n in only:
            plan(n, gen, *v)
    print('ok')
