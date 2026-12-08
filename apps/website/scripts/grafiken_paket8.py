#!/usr/bin/env python3
"""
Titelbilder für die Artikel ohne eigenes Bild (12/2026): Abstandsflächen-Prinzip, GFZ lesen, Machbarkeit in Minuten.

  python3 scripts/grafiken_paket8.py   → public/img/blog/titel-*.svg

Stil wie grafiken.py: weiße Fläche, Graphit-Tinte, Bestand hellgrau, Signal Blau nur für Grenze, Auswahl und Prüfung.
"""
from grafiken import (TINTE, TINTE2, FLIEDER, FLIEDER_HELL, VIOLETT, BESTAND, TYP_FILL,
                      svg, rect, poly, linie, signal, schreibe, iso, quader, boden)


def titel_abstand_prinzip():
    """Schnitt: Wandhöhe H klappt auf den Boden, davon 0,4 H als Abstandsfläche bis zum Nachbarn."""
    t = []
    g = 520                     # Geländelinie
    x0, w, h = 190, 280, 320    # Gebäude im Schnitt
    xw = x0 + w                 # Außenwand
    a = 0.4 * h
    # Nachbar (Bestand)
    t.append(rect(xw + h + 50, g - 210, 200, 210, BESTAND, '#AABCB7', 1.4))
    # Gebäude mit Geschossen
    t.append(rect(x0, g - h, w, h, '#fff', TINTE, 2))
    for z in range(1, 5):
        t.append(linie(x0, g - z * h / 5, xw, g - z * h / 5, TINTE2, 0.8, 'opacity="0.55"'))
    # Abstandsfläche auf dem Boden
    t.append(rect(xw, g - 14, a, 14, 'url(#schraffur)', FLIEDER, 1))
    # Umklappen: Viertelkreis von der Wandoberkante, gekürzt auf 0,4 H
    t.append(f'<path d="M{xw} {g - h} A{h} {h} 0 0 1 {xw + h} {g}" fill="none" stroke="{TINTE2}" stroke-width="1.2" stroke-dasharray="6 6"/>')
    t.append(linie(xw, g - h, xw + a, g, VIOLETT, 1.8))
    # Höhe H und Tiefe 0,4 H als Maßlinien ohne Text
    t.append(linie(x0 - 40, g, x0 - 40, g - h, TINTE, 1.4, 'marker-start="url(#pfeil)" marker-end="url(#pfeil)"'))
    t.append(linie(xw, g + 40, xw + a, g + 40, TINTE, 1.4, 'marker-start="url(#pfeil)" marker-end="url(#pfeil)"'))
    t.append(linie(xw, g + 28, xw, g + 52, TINTE2, 1))
    t.append(linie(xw + a, g + 28, xw + a, g + 52, TINTE2, 1))
    # Gelände
    t.append(linie(120, g, 1080, g, TINTE, 1.8))
    t.append(signal(xw + a, g))
    return svg(1200, 675, ''.join(t), 'Abstandsflächen im Schnitt: die Wandhöhe klappt auf den Boden, 0,4 H davon bleiben frei bis zum Nachbarn')


def titel_gfz():
    """GFZ: Grundstück mit Gebäude, daneben die Geschossflächen flach aufgereiht."""
    s, ox, oy = 7.6, 400, 130
    t = []
    W, D = 34, 30
    t.append(boden([(0, 0), (W, 0), (W, D), (0, D)], s, ox, oy, '#fff', 'none'))
    # vier Geschossflächen auf dem Boden neben dem Grundstück, hell schraffiert
    for k in range(4):
        x = W + 6 + k * 14
        t.append(boden([(x, 9), (x + 12, 9), (x + 12, 25), (x, 25)], s, ox, oy, 'url(#schraffur)', FLIEDER, 1))
    t.append(boden([(0, 0), (W, 0), (W, D), (0, D)], s, ox, oy, 'none', VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    t.append(quader(11, 9, 12, 16, 12, s, ox, oy, gewaehlt=True))
    # Nachbarn
    for (x, y, w, d, h) in [(-16, 2, 10, 24, 9), (6, -16, 22, 10, 12)]:
        t.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    x, y = iso(W, 0, 0, s, ox, oy)
    t.append(signal(x, y))
    return svg(1200, 675, ''.join(t), 'GFZ: Gebäude mit vier Geschossen auf seinem Grundstück, daneben die vier Geschossflächen nebeneinander auf dem Boden')


def titel_minuten():
    """Arbeitsweise der frühen Phase: Grundstück, Baukörper, Geschoss, Mappe – nebeneinander, verbunden mit Pfeilen."""
    s = 4.8
    t = []
    cx = [190, 470, 750, 1000]
    oy = 270
    # 1 Grundstück
    t.append(boden([(0, 0), (30, 0), (30, 26), (0, 26)], s, cx[0], oy, '#fff', VIOLETT, 2, 'stroke-dasharray="8 4"'))
    x, y = iso(30, 0, 0, s, cx[0], oy)
    t.append(signal(x, y))
    # 2 Baukörper
    t.append(boden([(0, 0), (30, 0), (30, 26), (0, 26)], s, cx[1], oy, '#fff', VIOLETT, 1.6, 'stroke-dasharray="8 4"'))
    t.append(quader(7, 6, 16, 14, 15, s, cx[1], oy, gewaehlt=True))
    # 3 Geschoss mit Wohnungen
    for i, (x0, wd, typ) in enumerate([(0, 9, '2'), (9, 6, '1'), (15, 9, '3'), (24, 6, '2')]):
        t.append(boden([(x0, 4), (x0 + wd, 4), (x0 + wd, 12), (x0, 12)], s, cx[2], oy, TYP_FILL[typ], TINTE, 1))
        t.append(boden([(x0, 14), (x0 + wd, 14), (x0 + wd, 22), (x0, 22)], s, cx[2], oy, TYP_FILL[str(4 - i % 3)], TINTE, 1))
    t.append(boden([(0, 12), (30, 12), (30, 14), (0, 14)], s, cx[2], oy, '#fff', TINTE, 1))
    # 4 Mappe: drei Blätter versetzt
    for k in range(3):
        bx, by = cx[3] - 30 + k * 18, oy - 20 + k * 16
        t.append(rect(bx, by, 120, 160, '#fff', TINTE, 1.4))
        t.append(rect(bx + 14, by + 16, 92, 52, FLIEDER_HELL if k == 2 else '#fff', TINTE2, 0.8))
        for r in range(3):
            t.append(linie(bx + 14, by + 88 + r * 16, bx + 106 - r * 18, by + 88 + r * 16, TINTE2, 1))
    # Pfeile
    for a, b in [(cx[0] + 140, cx[1] - 120), (cx[1] + 140, cx[2] - 120), (cx[2] + 140, cx[3] - 50)]:
        t.append(linie(a, 345, b, 345, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    return svg(1200, 675, ''.join(t), 'Frühe Phase: Grundstück, Baukörper, Geschoss mit Wohnungen und Mappe, verbunden mit Pfeilen')


if __name__ == '__main__':
    schreibe('titel-abstandsflaechen-prinzip.svg', titel_abstand_prinzip())
    schreibe('titel-gfz.svg', titel_gfz())
    schreibe('titel-machbarkeit-minuten.svg', titel_minuten())
