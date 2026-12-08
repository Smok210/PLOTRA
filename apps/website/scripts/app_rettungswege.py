"""titel-gebaeudeklassen.svg: echter Regelgeschoss-Grundriss aus dem PLOTRA-Grundrissgenerator (riegel-familie, Variante 8,
Zweispänner 34 × 12 m) mit beiden Rettungswegen: notwendige Treppenräume (1. Rettungsweg) und je Wohnung eine
Anleiterstelle an der Straßenseite mit Aufstellfläche für das Hubrettungsfahrzeug (2. Rettungsweg, § 33 MBO).

Aufruf: python3 app_rettungswege.py GEN_DIR   (GEN_DIR wie bei app_titel.py)
"""
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'public/img/blog/titel-gebaeudeklassen.svg')
PETROL = '#3E7C80'
GRAPHIT = '#22292B'
QUELLE = 'riegel-familie-8.svg'
STRASSE = (-9000, -3000)   # Aufstellfläche: 3,5 m breit, 3 m vor der Fassade (Fassade bei y = 1000)


def main(gen):
    src = os.path.join(gen, QUELLE)
    roh = open(src, encoding='utf8').read()
    subprocess.run([sys.executable, os.path.join(HERE, 'app_grundriss.py'), src, OUT, 'schema', 'de', '--aspect', str(1200 / 675),
                    '--nolegend', '--crop', '-4667,-10000,40667,15500'], check=True, stdout=subprocess.DEVNULL)
    svg = open(OUT, encoding='utf8').read()

    o = []
    # 1. Rettungsweg: Treppenläufe und Podeste der notwendigen Treppenräume (ohne Aufzug)
    kerne = {}
    for m in re.finditer(r'<polygon class="s-core" data-id="(core:\d+)" points="([^"]+)"', roh):
        xs = [float(p.split(',')[0]) for p in m.group(2).split()]
        ys = [float(p.split(',')[1]) for p in m.group(2).split()]
        kerne.setdefault(m.group(1), []).append((min(xs), min(ys), max(xs), max(ys)))
    for teile in kerne.values():
        x0, y0, x1, y1 = teile[0][0], min(t[1] for t in teile[:2]), teile[0][2], max(t[3] for t in teile[:2])
        o.append(f'<rect x="{x0:g}" y="{y0:g}" width="{x1 - x0:g}" height="{y1 - y0:g}" fill="{PETROL}" fill-opacity="0.32" stroke="{PETROL}" stroke-width="110"/>')

    # 2. Rettungsweg: je Wohnung das mittlere Fenster der Straßenfassade als Anleiterstelle
    fenster = {}
    for m in re.finditer(r'<polygon class="s-window" data-id="[^"]+" data-unit="(unit:\d+)" points="([^"]+)"', roh):
        pts = [tuple(map(float, p.split(','))) for p in m.group(2).split()]
        if max(y for _, y in pts) < 1300:
            fenster.setdefault(m.group(1), []).append(sum(x for x, _ in pts) / len(pts))
    a, b = STRASSE
    o.append(f'<rect x="2000" y="{a}" width="32000" height="{b - a}" fill="{PETROL}" fill-opacity="0.08" stroke="{PETROL}" stroke-width="40" stroke-dasharray="320 220"/>')
    for u, xs in sorted(fenster.items()):
        xs.sort()
        x = xs[len(xs) // 2]
        o.append(f'<line x1="{x:g}" y1="{(a + b) / 2:g}" x2="{x:g}" y2="1000" stroke="{GRAPHIT}" stroke-width="40" stroke-dasharray="200 160"/>'
                 f'<circle cx="{x:g}" cy="1000" r="330" fill="{PETROL}" stroke="#FFFFFF" stroke-width="90"/>'
                 f'<rect x="{x - 900:g}" y="{(a + b) / 2 - 450:g}" width="1800" height="900" rx="160" fill="{GRAPHIT}"/>')
    svg = svg.replace('</svg>', ''.join(o) + '</svg>')
    open(OUT, 'w', encoding='utf8').write(svg)
    print(OUT, len(fenster), 'Anleiterstellen,', len(kerne), 'Treppenräume')


if __name__ == '__main__':
    main(sys.argv[1])
