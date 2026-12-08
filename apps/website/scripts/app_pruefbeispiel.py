#!/usr/bin/env python3
"""ki-pruefbeispiel-{de,en}.svg: konstruierte 2-Zimmer-Wohnung am Laubengang mit sechs Regelverstößen,
gezeichnet in der Darstellung der App-Grundrisse (Wände, Türen, Möbel, Raumfarben aus app_grundriss.py).

Maße in mm, Werte passend zur Tabelle im Artikel (ki-grundriss-generator / ai-floor-plan-generator):
Eingangstür 85 cm, Badtür 70 cm nach innen, Flur 1,05 m, vor dem Waschtisch 0,90 m frei,
Bett seitlich 0,70 m, Rettungsweg 38 m, gemessen 54 m² statt beschriftet 60 m².

Aufruf (aus apps/website/scripts): python3 app_pruefbeispiel.py
"""
import os

from app_grundriss import PAL, ROOM, FONT

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(os.path.dirname(HERE), 'public/img/blog')
FEHLER = '#B4532A'   # Markierung der Verstöße (Warnfarbe, wie in der App nur für Warnungen)

T = {
    'de': dict(titel='Prüfpunkte', flur='Flur 1,05 m', frei='0,90 m frei', bett='0,70 m', weg='Rettungsweg 38 m bis zum Treppenraum',
               beschriftet='beschriftet „60 m²“', gemessen='gemessen 54 m²', lg='Laubengang',
               raeume={'bad': 'Bad', 'schlafen': 'Schlafen', 'wohnen': 'Wohnen/Kochen', 'diele': 'Diele', 'abst': 'Abst.'},
               fehler=['Eingangstür 85 cm (Soll ≥ 90 cm)', 'Badtür 70 cm, schlägt nach innen', 'Flur 1,05 m (Soll ≥ 1,20 m)',
                       'Bad: 0,90 m vor dem Waschtisch (Soll 1,20 × 1,20 m)', 'Bett seitlich 0,70 m (Soll 1,20 und 0,90 m)',
                       'Rettungsweg 38 m (Soll ≤ 35 m)'],
               fuss='Konstruiertes Beispiel, Annahmen: Gebäudeklasse 4, barrierefrei nutzbar nach DIN 18040-2.'),
    'en': dict(titel='Checks', flur='Corridor 1.05 m', frei='0.90 m clear', bett='0.70 m', weg='Escape route 38 m to the stair',
               beschriftet='labelled “60 m²”', gemessen='measured 54 m²', lg='Access gallery',
               raeume={'bad': 'Bath', 'schlafen': 'Bedroom', 'wohnen': 'Living/kitchen', 'diele': 'Hall', 'abst': 'Stor.'},
               fehler=['Entrance door 85 cm (required ≥ 90 cm)', 'Bathroom door 70 cm, opens inwards', 'Corridor 1.05 m (required ≥ 1.20 m)',
                       'Bathroom: 0.90 m in front of the basin (required 1.20 × 1.20 m)', 'Bed sides 0.70 m (required 1.20 and 0.90 m)',
                       'Escape route 38 m (required ≤ 35 m)'],
               fuss='Constructed example. Assumptions: building class 4, accessible under DIN 18040-2.'),
}

# Räume (Innenmaße, mm); Nord oben, Laubengang davor
RAUM = {
    'abst': (0, 0, 1000, 1650, 'ABSTELL'),
    'bad': (1100, 0, 3600, 1650, 'BAD'),
    'schlafen': (0, 1750, 3600, 6000, 'SCHLAFEN'),
    'diele': (3700, 0, 4750, 6000, 'DIELE'),
    'wohnen': (4850, 0, 9300, 6000, 'WOHNEN'),
}
X0, Y0, X1, Y1 = -3400, -2300, 9800, 6500   # Ausschnitt


def r(x0, y0, x1, y1, fill, stroke='none', sw=0, extra=''):
    return f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" {extra}/>'


def t(x, y, s, size, fill=PAL['graphite100'], anchor='middle', weight=400):
    return f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{s}</text>'


def tuer(hx, hy, lx, ly, ax, ay):
    """Türblatt von Angel (hx, hy) nach (lx, ly), Bogen bis (ax, ay)."""
    rad = round(((lx - hx) ** 2 + (ly - hy) ** 2) ** .5)
    return (f'<line x1="{hx}" y1="{hy}" x2="{lx}" y2="{ly}" stroke="{PAL["graphite100"]}" stroke-width="40"/>'
            f'<path d="M {lx} {ly} A {rad} {rad} 0 0 1 {ax} {ay}" fill="none" stroke="{PAL["graphite75"]}" stroke-width="18"/>')


def marke(x, y, n):
    return (f'<circle cx="{x}" cy="{y}" r="300" fill="{FEHLER}" stroke="#FFFFFF" stroke-width="70"/>'
            + t(x, y + 110, n, 320, '#FFFFFF', weight=700))


def plan(L):
    tx = T[L]
    o = []
    # Laubengang und Außenwand
    o.append(r(X0, -1650, 9550, -250, PAL['fog10'], PAL['graphite50'], 20))
    o.append(t(7200, -820, tx['lg'], 300, PAL['graphite75']))
    o.append(r(-250, -250, 9550, 6250, PAL['white'], PAL['graphite100'], 30))
    for k, (x0, y0, x1, y1, rt) in RAUM.items():
        o.append(r(x0, y0, x1, y1, ROOM[rt], PAL['graphite50'], 12))
    for k, (x, y) in {'abst': (500, 900), 'schlafen': (1800, 3300), 'wohnen': (7300, 4800)}.items():
        o.append(t(x, y, tx['raeume'][k], 300 if k != 'abst' else 230, PAL['graphite75']))
    # Fensteröffnungen (Süd)
    for a, b in ((800, 2800), (5600, 8500)):
        o.append(r(a, 6000, b, 6250, PAL['white'], PAL['graphite100'], 14) + f'<line x1="{a}" y1="6125" x2="{b}" y2="6125" stroke="{PAL["graphite75"]}" stroke-width="12"/>')
    # Türen: Eingang 85 cm (Nordwand), Bad 70 cm nach innen, Schlafen und Wohnen 80/90 cm
    o.append(r(3800, -250, 4650, 0, PAL['white']) + tuer(3800, 0, 3800, 850, 4650, 0))
    o.append(r(3600, 850, 3700, 1550, ROOM['DIELE']) + tuer(3600, 850, 2900, 850, 3600, 1550))
    o.append(r(3600, 2200, 3700, 3000, ROOM['DIELE']) + tuer(3600, 3000, 2800, 3000, 3600, 2200))
    o.append(r(4750, 2200, 4850, 3100, ROOM['DIELE']) + tuer(4850, 2200, 5750, 2200, 4850, 3100))
    o.append(r(150, 1650, 850, 1750, ROOM['SCHLAFEN']) + tuer(850, 1750, 850, 2450, 150, 1750))
    # Möbel: Wanne, Waschtisch, WC, Bett, Schrank, Küche, Sofa, Tisch
    m = PAL['white']
    s = f'stroke="{PAL["graphite75"]}" stroke-width="16"'
    o.append(f'<rect x="1450" y="0" width="1650" height="750" fill="{m}" {s} rx="60"/>')
    o.append(f'<rect x="1100" y="800" width="400" height="550" fill="{m}" {s}/>')
    o.append(f'<ellipse cx="3350" cy="350" rx="190" ry="250" fill="{m}" {s}/>')
    o.append(f'<rect x="1300" y="4000" width="1600" height="2000" fill="{m}" {s}/><line x1="1300" y1="5600" x2="2900" y2="5600" {s}/>')
    o.append(f'<rect x="0" y="2300" width="600" height="2000" fill="{m}" {s}/>')
    o.append(f'<rect x="7000" y="0" width="2300" height="600" fill="{m}" {s}/><rect x="4850" y="4300" width="850" height="1700" fill="{m}" {s}/>'
             f'<rect x="6900" y="2400" width="1400" height="900" fill="{m}" {s}/>')
    # Fehlerbilder: 120 × 120 cm im Bad passt nicht, Bettabstände, Flurbreite
    o.append(f'<rect x="1550" y="750" width="1200" height="1200" fill="none" stroke="{FEHLER}" stroke-width="30" stroke-dasharray="120 90"/>')
    o.append(f'<line x1="1550" y1="1200" x2="1550" y2="1650" stroke="{FEHLER}" stroke-width="24"/>' + t(2150, 1480, tx['frei'], 220, FEHLER, weight=600))
    for a, b in ((600, 1300), (2900, 3600)):
        o.append(f'<line x1="{a}" y1="4700" x2="{b}" y2="4700" stroke="{FEHLER}" stroke-width="24"/>')
    o.append(t(3250, 4560, tx['bett'], 200, FEHLER, weight=600))
    o.append(f'<line x1="3700" y1="4300" x2="4750" y2="4300" stroke="{FEHLER}" stroke-width="24"/>'
             + f'<text x="4225" y="3900" font-family="{FONT}" font-size="220" font-weight="600" fill="{FEHLER}" text-anchor="middle" transform="rotate(-90 4225 3900)">{tx["flur"]}</text>')
    # Rettungsweg: von der Wohnungstür über den Laubengang nach Westen
    o.append(f'<polyline points="4225,600 4225,-950 {X0 + 300},-950" fill="none" stroke="{FEHLER}" stroke-width="40" stroke-dasharray="200 140"/>'
             f'<path d="M {X0 + 300} -950 l 360 -220 l 0 440 z" fill="{FEHLER}"/>')
    o.append(t(X0 + 300, -1900, tx['weg'], 260, FEHLER, 'start', 600))
    # Fläche
    o.append(t(4650, 6420 + 0, '', 10))
    for n, (x, y) in enumerate(((4225, -250), (3600, 1200), (4225, 5300), (2750, 750), (950, 5300), (-600, -950)), 1):
        o.append(marke(x, y, n))
    return ''.join(o)


def main():
    for L in ('de', 'en'):
        tx = T[L]
        W, H = 1200, 560
        pw = 760
        ph = pw * (Y1 - Y0) / (X1 - X0)
        body = (f'<svg x="20" y="{(H - ph) / 2 - 20:.0f}" width="{pw}" height="{ph:.0f}" viewBox="{X0} {Y0} {X1 - X0} {Y1 - Y0}">' + plan(L) + '</svg>')
        x = 820
        o = [t(x, 90, tx['titel'], 22, anchor='start', weight=600)]
        for i, f in enumerate(tx['fehler'], 1):
            y = 140 + (i - 1) * 50
            o.append(f'<circle cx="{x + 13}" cy="{y - 7}" r="13" fill="{FEHLER}"/>' + t(x + 13, y - 1, str(i), 15, '#FFFFFF', weight=700))
            words, line, lines = f.split(' '), '', []
            for w_ in words:
                if len(line + ' ' + w_) > 34:
                    lines.append(line)
                    line = w_
                else:
                    line = (line + ' ' + w_).strip()
            lines.append(line)
            for j, ln in enumerate(lines):
                o.append(t(x + 40, y + j * 20, ln, 16, anchor='start'))
        o.append(t(x, 470, tx['beschriftet'], 17, PAL['graphite75'], 'start') + f'<line x1="{x}" y1="464" x2="{x + (150 if L == "de" else 128)}" y2="464" stroke="{PAL["graphite75"]}" stroke-width="1.5"/>')
        o.append(t(x, 496, tx['gemessen'], 17, FEHLER, 'start', 600))
        o.append(t(20, H - 16, tx['fuss'], 13, PAL['graphite75'], 'start'))
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img"><rect width="{W}" height="{H}" fill="#FFFFFF"/>'
               + body + ''.join(o) + '</svg>\n')
        open(os.path.join(OUT, f'ki-pruefbeispiel-{L}.svg'), 'w', encoding='utf8').write(svg)
    print('ok')


if __name__ == '__main__':
    main()
