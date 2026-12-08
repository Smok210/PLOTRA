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


FONT = "'Funnel Sans', Helvetica, Arial, sans-serif"
ARTIKEL = os.path.join(os.path.dirname(OUT), 'rettungswege-grundrisse-de.svg')


def render(src, ziel, crop, aspect=None):
    args = [sys.executable, os.path.join(HERE, 'app_grundriss.py'), src, ziel, 'schema', 'de', '--nolegend', '--crop', crop]
    if aspect:
        args += ['--aspect', str(aspect)]
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)
    svg = open(ziel, encoding='utf8').read()
    return svg


def kerne(roh):
    """Treppenläufe und Podeste der notwendigen Treppenräume (ohne Aufzug) als Rechtecke."""
    k = {}
    for m in re.finditer(r'<polygon class="s-core" data-id="(core:\d+)" points="([^"]+)"', roh):
        xs = [float(p.split(',')[0]) for p in m.group(2).split()]
        ys = [float(p.split(',')[1]) for p in m.group(2).split()]
        k.setdefault(m.group(1), []).append((min(xs), min(ys), max(xs), max(ys)))
    return [(t[0][0], min(x[1] for x in t[:2]), t[0][2], max(x[3] for x in t[:2])) for t in k.values()]


def kern_svg(rs):
    return ''.join(f'<rect x="{x0:g}" y="{y0:g}" width="{x1 - x0:g}" height="{y1 - y0:g}" fill="{PETROL}" fill-opacity="0.32" stroke="{PETROL}" stroke-width="110"/>' for x0, y0, x1, y1 in rs)


def anleitern(roh):
    """2. Rettungsweg: je Wohnung das mittlere Fenster der Straßenfassade als Anleiterstelle, davor die Aufstellfläche."""
    fenster = {}
    for m in re.finditer(r'<polygon class="s-window" data-id="[^"]+" data-unit="(unit:\d+)" points="([^"]+)"', roh):
        pts = [tuple(map(float, p.split(','))) for p in m.group(2).split()]
        if max(y for _, y in pts) < 1300:
            fenster.setdefault(m.group(1), []).append(sum(x for x, _ in pts) / len(pts))
    a, b = STRASSE
    o = [f'<rect x="2000" y="{a}" width="32000" height="{b - a}" fill="{PETROL}" fill-opacity="0.08" stroke="{PETROL}" stroke-width="40" stroke-dasharray="320 220"/>']
    for u, xs in sorted(fenster.items()):
        xs.sort()
        x = xs[len(xs) // 2]
        o.append(f'<line x1="{x:g}" y1="{(a + b) / 2:g}" x2="{x:g}" y2="1000" stroke="{GRAPHIT}" stroke-width="40" stroke-dasharray="200 160"/>'
                 f'<circle cx="{x:g}" cy="1000" r="330" fill="{PETROL}" stroke="#FFFFFF" stroke-width="90"/>'
                 f'<rect x="{x - 900:g}" y="{(a + b) / 2 - 450:g}" width="1800" height="900" rx="160" fill="{GRAPHIT}"/>')
    return ''.join(o), len(fenster)


def txt(x, y, s, size, fill=GRAPHIT, weight=400, anchor='start'):
    return f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{s}</text>'


def titelbild(gen):
    src = os.path.join(gen, QUELLE)
    roh = open(src, encoding='utf8').read()
    svg = render(src, OUT, '-4667,-10000,40667,15500', 1200 / 675)
    a, n = anleitern(roh)
    open(OUT, 'w', encoding='utf8').write(svg.replace('</svg>', kern_svg(kerne(roh)) + a + '</svg>'))
    print(OUT, n, 'Anleiterstellen')


def artikel(gen):
    """rettungswege-grundrisse-de.svg: Zweispänner mit Anleiterstellen, Laubengang mit Weg zum Treppenraum."""
    W, H = 1200, 1000
    o = []
    # Zweispänner (riegel-familie, Variante 8)
    roh = open(os.path.join(gen, QUELLE), encoding='utf8').read()
    tmp = ARTIKEL + '.a.svg'
    p1 = render(os.path.join(gen, QUELLE), tmp, '-500,-10000,36500,16000')
    a, n = anleitern(roh)
    p1 = p1.replace('</svg>', kern_svg(kerne(roh)) + a + '</svg>')
    # Laubengang (riegel-laubengang, Variante 1): Wohnungstür der entferntesten Wohnung bis zum Treppenraum
    src2 = os.path.join(gen, 'riegel-laubengang-1.svg')
    roh2 = open(src2, encoding='utf8').read()
    p2 = render(src2, tmp, '-500,-1500,36500,16500')
    os.remove(tmp)
    k2 = kerne(roh2)
    tueren = [(float(m.group(1)) + float(m.group(3))) / 2 if m.group(1) != m.group(3) else float(m.group(1))
              for m in re.finditer(r'<line class="s-door" data-id="door:unit:\d+:entrance"[^>]*x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)"', roh2)]
    gang = re.search(r'data-id="circ:gallery:arm:0:0" points="([^"]+)"', roh2).group(1)
    gy = sum(float(p.split(',')[1]) for p in gang.split()) / 4
    kx0, kx1 = min(k[0] for k in k2), max(k[2] for k in k2)
    tx = min(tueren, key=lambda x: -max(kx0 - x, x - kx1))
    ziel = kx0 if tx < kx0 else kx1
    laenge = abs(ziel - tx) / 1000
    weg = (f'<polyline points="{tx:g},{gy + 700:g} {tx:g},{gy:g} {ziel:g},{gy:g}" fill="none" stroke="{GRAPHIT}" stroke-width="150" stroke-dasharray="420 260"/>'
           f'<circle cx="{tx:g}" cy="{gy + 700:g}" r="300" fill="{PETROL}" stroke="#FFFFFF" stroke-width="90"/>')
    p2 = p2.replace('</svg>', kern_svg(k2) + weg + '</svg>')
    unten = 0
    for i, (titel, sub, p) in enumerate((('Zweispänner', [f'Zwei Treppenräume, zweiter Rettungsweg über', f'{n} Anleiterstellen an der Straßenseite'], p1),
                                          ('Laubengang', ['Ein Treppenraum; entfernteste Wohnungstür', f'{laenge:.1f} m über den Gang (Grenze 35 m ab jedem Aufenthaltsraum)'.replace('.', ',')], p2))):
        x = 40 + i * 580
        o.append(txt(x, 40, titel, 22, weight=600) + txt(x, 66, sub[0], 15, '#5F6669') + txt(x, 86, sub[1], 15, '#5F6669'))
        vw, vh = map(float, re.search(r'viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"', p).groups())
        ph = 540 * vh / vw
        o.append(re.sub(r' width="\d+" height="\d+"', f' x="{x}" y="104" width="540" height="{ph:.0f}"', p, count=1))
        unten = max(unten, 104 + ph)
    leg = unten + 34
    o.append(f'<rect x="40" y="{leg - 14}" width="22" height="18" fill="{PETROL}" fill-opacity="0.32" stroke="{PETROL}" stroke-width="2"/>' + txt(72, leg, 'notwendiger Treppenraum (1. Rettungsweg)', 15)
             + f'<circle cx="400" cy="{leg - 5}" r="9" fill="{PETROL}"/>' + txt(418, leg, 'Anleiterstelle (2. Rettungsweg)', 15)
             + f'<rect x="660" y="{leg - 14}" width="32" height="18" fill="{PETROL}" fill-opacity="0.08" stroke="{PETROL}" stroke-width="1.5" stroke-dasharray="5 3"/>' + txt(702, leg, 'Aufstellfläche Hubrettungsfahrzeug', 15)
             + f'<line x1="990" y1="{leg - 5}" x2="1020" y2="{leg - 5}" stroke="{GRAPHIT}" stroke-width="3" stroke-dasharray="6 4"/>' + txt(1028, leg, 'Weg im Gang', 15))
    H = round(leg + 30)
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img"><rect width="{W}" height="{H}" fill="#FFFFFF"/>' + ''.join(o) + '</svg>\n'
    open(ARTIKEL, 'w', encoding='utf8').write(svg)
    print(ARTIKEL, H, f'{laenge:.1f} m')


def main(gen):
    titelbild(gen)
    artikel(gen)


if __name__ == '__main__':
    main(sys.argv[1])
