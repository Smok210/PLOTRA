"""Zeichnungen für Paket 4 (Artikel #2, #5, #6, #8, #26). Wird von grafiken.py aufgerufen."""
import random

from grafiken import (BESTAND, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, boden, iso, linie, platte, quader,
                      rect, schreibe, signal, svg, MIX_A)


def titel_ki():
    """Links ein gerasterter, unscharfer Pixel-Grundriss, rechts derselbe als sauberer Plan."""
    o = []
    rnd = random.Random(7)
    x0, y0, px = 110, 200, 22
    for i in range(18):
        for j in range(12):
            wand = j in (0, 11) or i in (0, 17) or (i in (6, 12) and j > 2) or (j == 6 and i < 15)
            if wand or rnd.random() < 0.08:
                g = rnd.choice(('#C9D1CE', '#AEB8B4', TINTE2)) if not wand else rnd.choice((TINTE2, '#7F8E8A', TINTE))
                o.append(rect(x0 + i * px, y0 + j * px, px - 1, px - 1, g, 'none', 0))
            elif rnd.random() < 0.3:
                o.append(rect(x0 + i * px, y0 + j * px, px - 1, px - 1, FLIEDER_HELLST, 'none', 0))
    o.append(linie(530, 330, 640, 330, VIOLETT, 2, 'marker-end="url(#pfeil)"'))
    x1 = 680
    o.append(rect(x1, y0, 400, 264, '#fff', TINTE, 3))
    for x in (133, 266):
        o.append(linie(x1 + x, y0 + 66, x1 + x, y0 + 264, TINTE, 1.8))
    o.append(linie(x1, y0 + 132, x1 + 330, y0 + 132, TINTE, 1.8))
    o.append(rect(x1 + 133, y0 + 100, 44, 64, 'url(#punkte)', TINTE, 1.2))
    for (cx, cy) in ((x1 + 66, y0 + 66), (x1 + 66, y0 + 198), (x1 + 330, y0 + 198)):
        o.append(f'<circle cx="{cx}" cy="{cy}" r="30" fill="{FLIEDER_HELLST}" stroke="{VIOLETT}" stroke-width="1.4" stroke-dasharray="5 4"/>')
    o.append(signal(x1 + 400, y0))
    return svg(1200, 675, ''.join(o), 'KI-Grundriss-Generator: unscharfer Pixel-Grundriss links, regelgeprüfter parametrischer Grundriss rechts', raster=True)


def titel_regeln():
    """Geschossplatte mit Maßketten und Häkchen-Markern (Regeln erfüllt)."""
    o = [platte(150, 220, MIX_A, 900, 210)]
    for x0, x1 in ((150, 390), (450, 690), (750, 1050)):
        o.append(linie(x0, 180, x1, 180, TINTE2, 1, 'marker-start="url(#pfeil)" marker-end="url(#pfeil)"'))
    for x in (270, 570, 900):
        o.append(f'<circle cx="{x}" cy="490" r="14" fill="{FLIEDER_HELL}" stroke="{VIOLETT}" stroke-width="1.6"/>'
                 f'<path d="M{x - 6} 490 l4 5 l8 -10" fill="none" stroke="{VIOLETT}" stroke-width="2"/>')
    o.append(signal(1050, 220))
    return svg(1200, 675, ''.join(o), 'Regelbasierte Grundrissplanung: Geschossplatte mit Maßketten und erfüllten Regeln', raster=True)


def titel_grasshopper():
    """Knotengraph links, daraus erzeugter Baukörper rechts."""
    o = []
    knoten = [(120, 180), (120, 300), (120, 420), (330, 240), (330, 380), (540, 310)]
    kanten = [(0, 3), (1, 3), (1, 4), (2, 4), (3, 5), (4, 5)]
    for a, b in kanten:
        (x1, y1), (x2, y2) = knoten[a], knoten[b]
        o.append(f'<path d="M{x1 + 120} {y1 + 25} C{x1 + 170} {y1 + 25} {x2 - 50} {y2 + 25} {x2} {y2 + 25}" fill="none" stroke="{TINTE2}" stroke-width="1.6"/>')
    for i, (x, y) in enumerate(knoten):
        o.append(rect(x, y, 120, 50, FLIEDER_HELLST if i == 5 else '#fff', VIOLETT if i == 5 else TINTE, 1.6, 'rx="8"'))
        o.append(f'<circle cx="{x}" cy="{y + 25}" r="5" fill="#fff" stroke="{TINTE}" stroke-width="1.4"/><circle cx="{x + 120}" cy="{y + 25}" r="5" fill="#fff" stroke="{TINTE}" stroke-width="1.4"/>')
    o.append(linie(675, 335, 735, 335, VIOLETT, 2, 'marker-end="url(#pfeil)"'))
    o.append(quader(0, 0, 24, 12, 12, 9, 900, 300))
    return svg(1200, 675, ''.join(o), 'Grasshopper oder SaaS: Knotengraph eines selbst geschriebenen Generators und der erzeugte Baukörper', raster=True)


def titel_parametrisch():
    """Reihe von Baukörpervarianten mit zunehmender Höhe und Tiefe."""
    o = []
    for i, (h, d) in enumerate(((6, 10), (9, 12), (12, 12), (12, 14), (15, 13))):
        ox = 180 + i * 200
        o.append(quader(0, 0, 9, d, h, 8, ox, 360, gewaehlt=(i == 3)))
    o.append(signal(980, 220))
    return svg(1200, 675, ''.join(o), 'Parametrisches Entwerfen: Reihe von Baukörpervarianten mit unterschiedlicher Höhe und Tiefe', raster=True)


def titel_geodaten():
    """Gestapelte Datenebenen: Kataster, Gelände, 3D-Gebäude."""
    s, ox = 7, 600
    o = []
    for i, (fill, st) in enumerate((('#fff', TINTE2), (FLIEDER_HELLST, VIOLETT), ('#fff', TINTE))):
        oy = 300 - i * 95
        o.append(boden([(0, 0), (60, 0), (60, 40), (0, 40)], s, ox, oy, fill, st, 1.4))
        if i == 0:
            for x in (15, 30, 45):
                a, b = iso(x, 0, 0, s, ox, oy), iso(x, 40, 0, s, ox, oy)
                o.append(linie(a[0], a[1], b[0], b[1], TINTE2, 1, 'stroke-dasharray="3 3"'))
        if i == 1:
            for k in range(1, 5):
                a, b = iso(0, k * 8, 0, s, ox, oy), iso(60, k * 8 + 4, 0, s, ox, oy)
                o.append(linie(a[0], a[1], b[0], b[1], FLIEDER, 1.2))
        if i == 2:
            for (x, y, w, d, h) in ((4, 4, 12, 10, 9), (22, 6, 14, 10, 12), (42, 4, 12, 12, 9), (6, 24, 14, 12, 12), (40, 24, 14, 12, 9)):
                o.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
            o.append(boden([(22, 22), (36, 22), (36, 36), (22, 36)], s, ox, oy, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    return svg(1200, 675, ''.join(o), 'Geodaten in Deutschland: Liegenschaftskataster, Gelände und 3D-Gebäudemodell als Ebenen', raster=True)


def main():
    schreibe('titel-ki-grundriss.svg', titel_ki())
    schreibe('titel-regelbasiert.svg', titel_regeln())
    schreibe('titel-grasshopper.svg', titel_grasshopper())
    schreibe('titel-parametrisch.svg', titel_parametrisch())
    schreibe('titel-geodaten.svg', titel_geodaten())
    main_p4()
    main_p5()
    main_p26()


# ---------- Inhalte ----------
from grafiken import kopfzeile, text, bemassung  # noqa: E402

V2 = {
    'de': {'kat_titel': 'Fünf Arten von KI-Grundrisswerkzeugen', 'kopf': ['Eingabe', 'Verfahren', 'Ausgabe', 'maßhaltig?'],
           'zeilen': [('Text, Skizze', 'Bildmodell', 'Bild eines Grundrisses', 'nein'), ('Raumprogramm', 'Layout-/Graphmodell', 'Raumpolygone', 'teilweise'),
                      ('Beschreibung', 'Sprachmodell', 'Text, Koordinaten', 'unsicher'), ('Baukörper, Regeln', 'regelbasierter Generator', 'Geschossplan, Kennzahlen', 'ja'),
                      ('beides', 'Hybrid', 'Vorschlag + Prüfung', 'ja, nach Prüfung')],
           'pr_titel': 'Plausibel, aber nicht baubar: Prüfbeispiel 2-Zimmer-Wohnung (konstruiert)', 'gemessen': 'gemessen 54 m²',
           'fehler': ['Eingangstür 85 cm (Soll 90)', 'Badtür 70 cm, nach innen', 'Flur 1,05 m (Soll 1,20)', 'Bad ohne 120 × 120 cm', 'Bett seitlich 0,70 m', 'Laufweg 38 m > 35 m'],
           'hy_titel': 'Hybrid: lernender Vorschlag, Regelprüfung, Korrektur', 'schritte': ['Vorschlag (KI)', 'Regelprüfung', 'Korrektur', 'Kennzahlen']},
    'en': {'kat_titel': 'Five kinds of AI floor plan tools', 'kopf': ['Input', 'Method', 'Output', 'to scale?'],
           'zeilen': [('text, sketch', 'image model', 'picture of a plan', 'no'), ('room programme', 'layout / graph model', 'room polygons', 'partly'),
                      ('description', 'language model', 'text, coordinates', 'uncertain'), ('massing, rules', 'rule-based generator', 'floor plate, metrics', 'yes'),
                      ('both', 'hybrid', 'proposal + check', 'yes, after check')],
           'pr_titel': 'Plausible but not buildable: test case 1-bed apartment (constructed)', 'gemessen': 'measured 54 m²',
           'fehler': ['entrance door 85 cm (req. 90)', 'bathroom door 70 cm, inward', 'hallway 1.05 m (req. 1.20)', 'bathroom without 120 × 120 cm', 'bed side 0.70 m', 'escape route 38 m > 35 m'],
           'hy_titel': 'Hybrid: learned proposal, rule check, correction', 'schritte': ['proposal (AI)', 'rule check', 'correction', 'metrics']},
}


def ki_kategorien(L):
    t = V2[L]
    o = [kopfzeile(1200, t['kat_titel'])]
    xs = [60, 330, 640, 960]
    for i, k in enumerate(t['kopf']):
        o.append(text(xs[i], 100, k, 14, TINTE2, 'start', 600))
    for r, zeile in enumerate(t['zeilen']):
        y = 120 + r * 70
        betont = r >= 3
        o.append(rect(50, y, 1100, 56, FLIEDER_HELLST if betont else '#fff', VIOLETT if betont else TINTE2, 1.2, 'rx="8"'))
        for i, z in enumerate(zeile):
            o.append(text(xs[i], y + 34, z, 15, TINTE, 'start', 600 if i == 1 else 400))
        for i in range(2):
            o.append(linie(xs[i + 1] - 40, y + 28, xs[i + 1] - 16, y + 28, TINTE2, 1.2, 'marker-end="url(#pfeil)"'))
    return svg(1200, 480, ''.join(o), t['kat_titel'])


def ki_pruefung(L):
    t = V2[L]
    o = [kopfzeile(1200, t['pr_titel'])]
    s, x0, y0 = 45, 200, 110
    o.append(rect(x0 - 3 * s, y0 + 3 * s, 3 * s, 3 * s, 'url(#punkte)', TINTE, 1.4))
    o.append(rect(x0 - 3 * s, y0 + 6 * s, 3 * s + 2, 1.5 * s, FLIEDER_HELLST, TINTE, 1.2))
    o.append(rect(x0, y0, 9 * s, 6 * s, '#fff', TINTE, 3))
    o.append(linie(x0 + 1.05 * s, y0 + 2 * s, x0 + 1.05 * s, y0 + 6 * s, TINTE, 1.6))
    o.append(linie(x0 + 1.05 * s, y0 + 2 * s, x0 + 9 * s, y0 + 2 * s, TINTE, 1.6))
    o.append(linie(x0 + 2.75 * s, y0, x0 + 2.75 * s, y0 + 2 * s, TINTE, 1.6))
    o.append(linie(x0 + 5 * s, y0 + 2 * s, x0 + 5 * s, y0 + 6 * s, TINTE, 1.6))
    o.append(rect(x0 + 6 * s, y0 + 3 * s, 1.8 * s, 2 * s, '#fff', TINTE, 1.2))
    o.append(rect(x0 + 1.05 * s, y0 + 0.15 * s, 1.2 * s, 1.2 * s, 'none', VIOLETT, 1.4, 'stroke-dasharray="5 3"'))
    o.append(f'<polyline points="{x0 + 8.5 * s},{y0 + 5.6 * s} {x0 + 5.5 * s},{y0 + 2.4 * s} {x0 + 0.5 * s},{y0 + 2.4 * s} {x0 - 1.5 * s},{y0 + 6.75 * s}" fill="none" stroke="{VIOLETT}" stroke-width="1.6" stroke-dasharray="6 4"/>')
    marken = [(x0, y0 + 4.5 * s), (x0 + 2.75 * s, y0 + 1 * s), (x0 + 0.5 * s, y0 + 3.5 * s), (x0 + 1.6 * s, y0 + 0.75 * s), (x0 + 6.9 * s, y0 + 4.9 * s), (x0 + 8.5 * s, y0 + 5.6 * s)]
    for i, (mx, my) in enumerate(marken):
        o.append(signal(mx, my) + text(mx + 12, my - 10, str(i + 1), 14, TINTE, 'start', 700, True))
    o.append(text(x0 + 4.5 * s, y0 + 6 * s + 34, '„60 m²“', 15, TINTE2, 'middle', 600) + linie(x0 + 4.5 * s - 32, y0 + 6 * s + 29, x0 + 4.5 * s + 32, y0 + 6 * s + 29, TINTE, 1.6))
    o.append(text(x0 + 4.5 * s, y0 + 6 * s + 58, t['gemessen'], 14, VIOLETT, 'middle', 600))
    for i, f in enumerate(t['fehler']):
        o.append(text(720, 140 + i * 38, f'{i + 1}  {f}', 15, TINTE))
    return svg(1200, 500, ''.join(o), t['pr_titel'])


def ki_hybrid(L):
    import math as m
    t = V2[L]
    o = [kopfzeile(1200, t['hy_titel'])]
    cx, cy, r = 600, 290, 170
    for i, s_ in enumerate(t['schritte']):
        w = m.radians(-90 + i * 90)
        x, y = cx + r * m.cos(w), cy + r * m.sin(w)
        o.append(rect(x - 110, y - 30, 220, 60, FLIEDER_HELLST if i == 1 else '#fff', VIOLETT if i == 1 else TINTE, 1.6, 'rx="30"') + text(x, y + 6, s_, 15, TINTE, 'middle', 600))
        w2, w3 = m.radians(-90 + i * 90 + 30), m.radians(-90 + i * 90 + 60)
        a, b = (cx + r * m.cos(w2), cy + r * m.sin(w2)), (cx + r * m.cos(w3), cy + r * m.sin(w3))
        o.append(f'<path d="M{a[0]:.1f} {a[1]:.1f} A{r} {r} 0 0 1 {b[0]:.1f} {b[1]:.1f}" fill="none" stroke="{TINTE}" stroke-width="1.6" marker-end="url(#pfeil)"/>')
    return svg(1200, 500, ''.join(o), t['hy_titel'])


# ---------- #6 Grasshopper (EN) ----------

def gh_bausteine():
    o = [kopfzeile(1200, 'Six building blocks of a scripted floor plan generator (schematic)')]
    teile = [('Geometry logic', 2.2), ('Rules', 1.6), ('Data', 1.2), ('Tests', 1.0), ('Maintenance', 1.4), ('Knowledge holder', 1.0)]
    x, sk = 60, 128
    for i, (n, w) in enumerate(teile):
        o.append(rect(x, 170, w * sk, 80, FLIEDER_HELLST if i == 0 else '#fff', VIOLETT if i == 0 else TINTE, 1.6))
        o.append(text(x + w * sk / 2, 216, n, 14, TINTE, 'middle', 600))
        x += w * sk
    o.append(f'<path d="M60 150 l0 -12 l{2.2 * sk:.0f} 0 l0 12" fill="none" stroke="{VIOLETT}" stroke-width="1.4"/>' + text(60 + 1.1 * sk, 128, 'what a demo shows', 14, VIOLETT, 'middle', 600))
    o.append(f'<path d="M{60 + 2.2 * sk:.0f} 270 l0 12 l{6.2 * sk:.0f} 0 l0 -12" fill="none" stroke="{TINTE}" stroke-width="1.4"/>' + text(60 + 5.3 * sk, 306, 'what production needs', 14, TINTE, 'middle', 600))
    return svg(1200, 350, ''.join(o), 'Grasshopper floor plan generator: six building blocks from geometry logic to maintenance')


def gh_matrix():
    o = [kopfzeile(1200, 'Build or buy: number of similar studies vs. regulatory variety')]
    x0, y0, w, h = 240, 90, 700, 420
    zellen = [('hybrid', 0, 0), ('script it', 1, 0), ('SaaS', 0, 1), ('SaaS, or hybrid', 1, 1)]
    for lab, cx, cy in zellen:
        f = FLIEDER_HELLST if lab.startswith('script') else ('#fff' if 'hybrid' in lab else FLIEDER_HELL)
        o.append(rect(x0 + cx * w / 2, y0 + cy * h / 2, w / 2, h / 2, f, TINTE, 1.4))
        o.append(text(x0 + cx * w / 2 + w / 4, y0 + cy * h / 2 + h / 4 + 6, lab, 18, TINTE, 'middle', 700))
    o.append(linie(x0, y0 + h + 20, x0 + w, y0 + h + 20, TINTE, 1.4, 'marker-end="url(#pfeil)"') + text(x0 + w / 2, y0 + h + 48, 'similar studies per year →', 14, TINTE2, 'middle'))
    o.append(linie(x0 - 20, y0, x0 - 20, y0 + h, TINTE, 1.4, 'marker-end="url(#pfeil)"') + text(x0 - 34, y0 + h / 2, 'regulatory variety', 14, TINTE2, 'middle', 400, False, f'transform="rotate(-90 {x0 - 34} {y0 + h / 2})"'))
    o.append(text(x0 - 30, y0 + 14, 'low', 12, TINTE2, 'end') + text(x0 - 30, y0 + h, 'high', 12, TINTE2, 'end'))
    return svg(1200, 600, ''.join(o), 'Build vs buy decision matrix for a Grasshopper floor plan generator')


def gh_hybrid():
    o = [kopfzeile(1200, 'Hybrid workflow: SaaS for massing and floor plates, Grasshopper for special cases')]
    for i, (lane, boxes) in enumerate((('SaaS', ['site', 'massing options', 'floor plates', 'metrics']), ('Rhino / Grasshopper', ['import 3DM / DXF', 'office scripts', 'design development']))):
        y = 120 + i * 170
        o.append(text(60, y + 40, lane, 16, TINTE, 'start', 700))
        for j, b in enumerate(boxes):
            x = 280 + j * 220
            o.append(rect(x, y, 190, 70, FLIEDER_HELLST if i == 0 else '#fff', VIOLETT if i == 0 else TINTE, 1.6, 'rx="10"') + text(x + 95, y + 41, b, 14, TINTE, 'middle', 600))
            if j < len(boxes) - 1:
                o.append(linie(x + 192, y + 35, x + 218, y + 35, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(f'<path d="M815 190 C815 240 375 240 375 288" fill="none" stroke="{VIOLETT}" stroke-width="1.6" marker-end="url(#pfeil)"/>' + text(600, 252, 'export 3DM / DXF', 13, VIOLETT, 'middle', 600))
    o.append(linie(1030, 155, 1140, 155, TINTE2, 1.4, 'marker-end="url(#pfeil)"') + text(1085, 140, 'XLSX → appraisal', 12, TINTE2, 'middle'))
    return svg(1200, 400, ''.join(o), 'Hybrid workflow: Grasshopper scripts on top of massing and floor plates exported as Rhino 3DM')


# ---------- #8 Parametric design (EN) ----------

def param_phasen():
    o = [kopfzeile(1200, 'Ten parametric use cases along the project phases')]
    phasen = [('Site and zoning', [1, 2, 3]), ('Massing', [4, 5, 6]), ('Floor plate', [7]), ('Evaluation', [8, 9, 10])]
    namen = {1: 'massing vs. zoning', 2: 'setback envelopes', 3: 'sun and shadow', 4: 'unit mix', 5: 'core position', 6: 'parking layout', 7: 'facade grid',
             8: 'metrics dashboards', 9: 'cost from quantities', 10: 'option comparison'}
    for i, (ph, faelle) in enumerate(phasen):
        x = 40 + i * 285
        o.append(rect(x, 90, 260, 50, FLIEDER_HELL if i == 1 else FLIEDER_HELLST, VIOLETT, 1.6, 'rx="25"') + text(x + 130, 121, ph, 16, TINTE, 'middle', 700))
        for j, f in enumerate(faelle):
            o.append(rect(x, 160 + j * 56, 260, 44, '#fff', TINTE, 1.2, 'rx="8"') + text(x + 16, 188 + j * 56, f'{f}', 14, VIOLETT, 'start', 700, True) + text(x + 44, 188 + j * 56, namen[f], 14, TINTE))
    o.append(f'<path d="M1150 340 C1150 400 60 400 60 345" fill="none" stroke="{TINTE2}" stroke-width="1.4" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>' + text(600, 410, 'change a parameter, everything updates', 14, TINTE2, 'middle'))
    return svg(1200, 440, ''.join(o), 'Parametric design architecture in residential projects: ten use cases along the project phases')


def param_setback():
    o = [kopfzeile(1200, 'Parametric setback envelope: two bars 25 × 12 m, four storeys')]
    s, px, py = 9, 80, 100
    o.append(rect(px, py, 50 * s, 40 * s, '#fff', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    for x in (4.8, 26.4):
        o.append(rect(px + (x - 4.8) * s, py + (7.5 - 4.8) * s, (12 + 9.6) * s, (25 + 9.6) * s, 'url(#schraffur)', FLIEDER, 0.8))
    for x in (4.8, 26.4):
        o.append(rect(px + x * s, py + 7.5 * s, 12 * s, 25 * s, '#fff', TINTE, 2))
    o.append(bemassung(px + 16.8 * s, py + 20 * s, px + 26.4 * s, py + 20 * s, '≥ 9.60 m', 13, -6))
    # Schnitt
    sx, gy, sz = 700, 470, 26
    o.append(linie(sx - 40, gy, sx + 420, gy, TINTE, 1.6))
    o.append(rect(sx + 120, gy - 12 * sz, 160, 12 * sz, '#fff', TINTE, 2))
    for i in range(1, 4):
        o.append(linie(sx + 120, gy - i * 3 * sz, sx + 280, gy - i * 3 * sz, TINTE, 0.8))
    o.append(rect(sx + 120 - 4.8 * sz, gy, 4.8 * sz, 10, 'url(#schraffur)', FLIEDER, 1) + text(sx + 120 - 2.4 * sz, gy + 30, '4.80 m', 13, VIOLETT, 'middle', 600, True))
    o.append(text(sx + 300, gy - 6 * sz, 'H = 12.0 m', 13, TINTE, 'start', 600, True) + text(sx + 300, gy - 6 * sz + 20, '0.4 H, min. 3 m', 12, TINTE2))
    return svg(1200, 540, ''.join(o), 'Parametric setback envelope: two parallel bars with setback zones in plan and section')


def main_p4():
    for L in ('de', 'en'):
        schreibe(f'ki-kategorien-{L}.svg', ki_kategorien(L))
        schreibe(f'ki-pruefbeispiel-{L}.svg', ki_pruefung(L))
        schreibe(f'ki-hybrid-{L}.svg', ki_hybrid(L))
    schreibe('grasshopper-bausteine-en.svg', gh_bausteine())
    schreibe('grasshopper-matrix-en.svg', gh_matrix())
    schreibe('grasshopper-hybrid-en.svg', gh_hybrid())
    schreibe('parametrisch-phasen-en.svg', param_phasen())
    schreibe('parametrisch-setback-en.svg', param_setback())


# ---------- #5 Regelbasierte Grundrissplanung ----------
from grafiken import TYP_FILL, poly  # noqa: E402

TYPNAME = {'de': {k: f'{k} Zi' for k in '1234'}, 'en': {'1': 'studio', '2': '1-bed', '3': '2-bed', '4': '3-bed'}}
ANORD = [('A', [('4', 'D', 9), ('2', 'N', 10), ('2', 'S', 10)], '20'), ('B', [('2', 'D', 5), ('2', 'D', 5), ('4', 'D', 9)], '22'),
         ('C', [('2', 'D', 5), ('3', 'D', 7), ('3', 'D', 7)], '24'), ('D', [('2', 'D', 5), ('2', 'D', 5), ('1', 'N', 7), ('2', 'S', 10)], '17,5'),
         ('E', [('1', 'N', 7), ('2', 'N', 10), ('2', 'S', 10), ('2', 'S', 10)], '15,5'), ('F', [('2', 'D', 5), ('3', 'D', 7), ('1', 'N', 7), ('1', 'S', 7)], '21')]
R5 = {
    'de': {'tr_titel': 'Vom Suchraum zur besten Anordnung (Rechenbeispiel)',
           'stufen': ['324 Zuordnungen', 'Propagation: Breite 4,50–12 m', 'Fassade ≤ 20 m je Seite', '18 gültig = 6 Anordnungen', 'Bewertung: C mit 24 Punkten'],
           'konflikt': ['2 Kombinationen ohne Lösung', '35 + 70 + 90 m²', '35 + 35 + 35 + 90 m²'],
           'an_titel': 'Sechs gültige Anordnungen im Abschnitt 20 × 13 m', 'punkte': 'Punkte', 'kern': 'Kern', 'nord': 'Nord', 'sued': 'Süd',
           'ko_titel': 'Konflikt: 35 + 70 + 90 m² passt nicht in 20 m Fassade', 'menge': 'Konfliktmenge',
           'regeln': ['Fassade 20 m je Seite', 'Mindestbreite 4,50 m', 'Höchstbreite 12 m', 'Größen 35 / 70 / 90 m²'],
           'aus1': 'Höchstbreite 14 m: weiter 23 m – kein Ausweg', 'aus2': 'Abschnitt 23 m: Lösung', 'ueber': '23 m > 20 m'},
    'en': {'tr_titel': 'From search space to best arrangement (worked example)',
           'stufen': ['324 assignments', 'propagation: width 4.50–12 m', 'facade ≤ 20 m per side', '18 valid = 6 arrangements', 'scoring: C with 24 points'],
           'konflikt': ['2 combinations without solution', '35 + 70 + 90 m²', '35 + 35 + 35 + 90 m²'],
           'an_titel': 'Six valid arrangements in a 20 × 13 m segment', 'punkte': 'points', 'kern': 'core', 'nord': 'north', 'sued': 'south',
           'ko_titel': 'Conflict: 35 + 70 + 90 m² does not fit a 20 m facade', 'menge': 'Conflict set',
           'regeln': ['facade 20 m per side', 'minimum width 4.50 m', 'maximum width 12 m', 'sizes 35 / 70 / 90 m²'],
           'aus1': 'max. width 14 m: still 23 m – no way out', 'aus2': 'segment 23 m: solution', 'ueber': '23 m > 20 m'},
}


def r5_trichter(L):
    t = R5[L]
    o = [kopfzeile(1200, t['tr_titel'])]
    for i, s_ in enumerate(t['stufen']):
        w = 640 - i * 90
        y = 90 + i * 76
        x = 420 - w / 2
        letzte = i == 4
        o.append(poly([(x, y), (x + w, y), (x + w - 45, y + 60), (x + 45, y + 60)], FLIEDER_HELLST if letzte else '#fff', VIOLETT if letzte else TINTE, 1.6))
        o.append(text(420, y + 36, s_, 16, TINTE, 'middle', 700 if letzte else 500))
    o.append(linie(780, 200, 840, 200, VIOLETT, 1.4, 'stroke-dasharray="5 3" marker-end="url(#pfeil)"'))
    o.append(rect(850, 150, 300, 110, '#fff', VIOLETT, 1.4, 'rx="8" stroke-dasharray="6 4"'))
    for j, k in enumerate(t['konflikt']):
        o.append(text(870, 182 + j * 30, k, 15, TINTE, 'start', 600 if j == 0 else 400))
    return svg(1200, 490, ''.join(o), t['tr_titel'])


def abschnitt(x0, y0, einheiten, L, s=16, tiefe=13, hervor=False, kern=True):
    o = []
    W, H = 20 * s, tiefe * s
    o.append(rect(x0, y0, W, H, 'url(#punkte)', TINTE2, 0.8))
    xd = x0
    for typ, art, b in einheiten:
        if art == 'D':
            o.append(rect(xd, y0, b * s, H, TYP_FILL[typ], TINTE, 1.4))
            o.append(text(xd + b * s / 2, y0 + H / 2 - 2, TYPNAME[L][typ], 12, TINTE, 'middle', 600) + text(xd + b * s / 2, y0 + H / 2 + 14, f'{b} m', 11, TINTE2, 'middle'))
            xd += b * s
    xn = xs = xd
    for typ, art, b in einheiten:
        if art in 'NS':
            yy = y0 if art == 'N' else y0 + H / 2
            xx = xn if art == 'N' else xs
            o.append(rect(xx, yy, b * s, H / 2, TYP_FILL[typ], TINTE, 1.4))
            o.append(text(xx + b * s / 2, yy + H / 4 - 2, TYPNAME[L][typ], 12, TINTE, 'middle', 600) + text(xx + b * s / 2, yy + H / 4 + 14, f'{b} m', 11, TINTE2, 'middle'))
            if art == 'N':
                xn += b * s
            else:
                xs += b * s
    if kern:
        o.append(rect(x0 - 18, y0 + H / 2 - 30, 18, 60, '#ECEEED', TINTE, 1.2) + rect(x0 + W, y0 + H / 2 - 30, 18, 60, '#ECEEED', TINTE, 1.2))
    o.append(rect(x0, y0, W, H, 'none', VIOLETT if hervor else TINTE, 2.6 if hervor else 1.8))
    return ''.join(o)


def r5_anordnungen(L):
    t = R5[L]
    o = [kopfzeile(1200, t['an_titel'])]
    for i, (n, einheiten, p) in enumerate(ANORD):
        x0 = 60 + (i % 3) * 380
        y0 = 120 + (i // 3) * 300
        hv = n == 'C'
        o.append(text(x0, y0 - 14, n, 18, VIOLETT if hv else TINTE, 'start', 700))
        o.append(text(x0 + 320, y0 - 14, f'{p if L == "de" else p.replace(",", ".")} {t["punkte"]}', 14, VIOLETT if hv else TINTE2, 'end', 700 if hv else 500))
        o.append(abschnitt(x0, y0, einheiten, L, hervor=hv))
    o.append(text(60, 690, f'{t["nord"]} ↑ · {t["sued"]} ↓ · ' + ('gepunktet: ungenutzte Fassade' if L == 'de' else 'dotted: unused facade'), 13, TINTE2))
    return svg(1200, 710, ''.join(o), t['an_titel'])


def r5_konflikt(L):
    t = R5[L]
    o = [kopfzeile(1200, t['ko_titel'])]
    s, x0, y0 = 22, 90, 140
    o.append(abschnitt(x0, y0, [('4', 'D', 9), ('3', 'D', 7)], L, s=s, kern=False))
    o.append(rect(x0 + 16 * s, y0 - 6, 7 * s, 6.5 * s, 'none', VIOLETT, 2, 'stroke-dasharray="7 4"'))
    o.append(text(x0 + 19.5 * s, y0 + 3.25 * s + 2, TYPNAME[L]['1'] + ' · 7 m', 13, VIOLETT, 'middle', 700))
    o.append(signal(x0 + 20 * s, y0 - 6))
    o.append(bemassung(x0, y0 - 40, x0 + 23 * s, y0 - 40, t['ueber'], 13, -6))
    bx = 720
    o.append(rect(bx, 110, 420, 190, FLIEDER_HELLST, VIOLETT, 1.4, 'rx="8"') + text(bx + 20, 142, t['menge'], 16, TINTE, 'start', 700))
    for j, r_ in enumerate(t['regeln']):
        o.append(text(bx + 20, 178 + j * 30, '· ' + r_, 15, TINTE))
    o.append(rect(bx, 320, 420, 50, '#fff', TINTE2, 1.2, 'rx="8" stroke-dasharray="5 3"') + text(bx + 20, 351, '✕  ' + t['aus1'], 14, TINTE2))
    o.append(rect(bx, 385, 420, 50, '#fff', TINTE, 1.6, 'rx="8"') + text(bx + 20, 416, '✓  ' + t['aus2'], 14, TINTE, 'start', 600))
    return svg(1200, 470, ''.join(o), t['ko_titel'])


def main_p5():
    for L in ('de', 'en'):
        schreibe(f'regelbasiert-trichter-{L}.svg', r5_trichter(L))
        schreibe(f'regelbasiert-anordnungen-{L}.svg', r5_anordnungen(L))
        schreibe(f'regelbasiert-konflikt-{L}.svg', r5_konflikt(L))


# ---------- #26 Geodaten ----------

def geo_schichten():
    o = [kopfzeile(1200, 'Fünf offene Datenschichten für ein Grundstück (schematisch)')]
    namen = [('Bodenrichtwertzone', 'BORIS'), ('LoD2-Gebäude', 'CityGML, Dachformen'), ('ALKIS', 'Flurstücke, Gebäudeumringe'),
             ('DGM1', '1 Punkt je Meter, Höhe über NHN'), ('Orthofoto (DOP)', 'Bodenauflösung z. B. 20 cm')]
    W, H = 480, 320
    gx, gy = 150, 210, 
    for i, (n, d) in enumerate(namen):
        oy = 80 + i * 102
        inhalt = [rect(0, 0, W, H, '#fff', TINTE, 2)]
        if n.startswith('Orthofoto'):
            inhalt.append(rect(0, 0, W, H, 'url(#punkte)', 'none', 0))
            inhalt.append(rect(60, 70, 120, 70, '#ECEEED', TINTE2, 1) + rect(300, 60, 110, 90, '#ECEEED', TINTE2, 1))
        elif n == 'DGM1':
            for k in range(7):
                inhalt.append(f'<path d="M0 {30 + k * 45} C160 {10 + k * 45} 320 {60 + k * 45} {W} {35 + k * 45}" fill="none" stroke="{TINTE2}" stroke-width="1"/>')
        elif n == 'ALKIS':
            for xx in (120, 210, 300, 390):
                inhalt.append(linie(xx, 0, xx, H, TINTE, 1))
            inhalt.append(linie(0, 160, W, 160, TINTE, 1))
            inhalt.append(rect(30, 40, 70, 60, '#ECEEED', TINTE, 1.2) + rect(320, 200, 60, 80, '#ECEEED', TINTE, 1.2))
        elif n.startswith('LoD2'):
            inhalt.append(rect(30, 40, 70, 60, '#ECEEED', TINTE, 1.4) + linie(30, 70, 100, 70, TINTE, 1.2))
            inhalt.append(rect(320, 200, 60, 80, '#ECEEED', TINTE, 1.4) + rect(400, 40, 60, 90, '#ECEEED', TINTE, 1.4))
        else:
            inhalt.append(poly([(0, 0), (W, 0), (W, 120), (260, 200), (0, 180)], 'url(#schraffur)', VIOLETT, 1))
        inhalt.append(rect(210, 160, 90, 160 if n != 'Bodenrichtwertzone' else 160, FLIEDER_HELLST if i == 2 else 'none', VIOLETT, 2.4))
        o.append(f'<g transform="matrix(1,0,-0.9,0.3,{gx + 120},{oy})">{"".join(inhalt)}</g>')
        o.append(linie(620, oy + 48, 680, oy + 48, TINTE2, 1, 'stroke-dasharray="4 3"'))
        o.append(text(695, oy + 44, n, 16, TINTE, 'start', 700) + text(695, oy + 66, d, 14, TINTE2))
    o.append(text(60, 610, 'Violett: Baugrundstück in jeder Schicht', 13, VIOLETT))
    return svg(1200, 630, ''.join(o), 'Geodaten ALKIS LoD2 als Datenschichten eines Grundstücks')


def geo_schnitt():
    o = [kopfzeile(1200, 'Traufhöhen aus LoD2 abgeleitet: Rahmen der Umgebung (Werte schematisch)')]
    s = 14
    basis = 470
    def yh(nhn):
        return basis - (nhn - 34.0) * s
    geb = [('A', 34.8, 13.0, 'S'), ('B', 34.9, 10.0, 'S'), ('C', 35.2, 16.0, 'F'), (None, 35.25, 13.0, 'L'), ('D', 35.3, 13.0, 'W'), ('E', 35.5, 10.0, 'S'), ('F', 35.6, 16.5, 'F')]
    x = 80
    breite = 120
    pts = []
    for n, g, h, dach in geb:
        pts.append((x, yh(g)))
        pts.append((x + breite, yh(g)))
        ytr = yh(g + h)
        if dach == 'L':
            o.append(rect(x + 8, ytr, breite - 16, yh(g) - ytr, 'none', VIOLETT, 1.8, 'stroke-dasharray="7 4"'))
            o.append(text(x + breite / 2, ytr - 12, 'Variante A 13,0 m', 12, VIOLETT, 'middle', 600))
            yb = yh(g + 19.0)
            o.append(rect(x + 8, yb, breite - 16, ytr - yb, 'none', VIOLETT, 1.2, 'stroke-dasharray="3 3"'))
            o.append(text(x + breite / 2, yb - 10, 'Variante B 19,0 m', 12, VIOLETT, 'middle', 600))
            o.append(text(x + breite / 2, yh(g) + 22, 'Baulücke', 12, TINTE2, 'middle'))
        else:
            o.append(rect(x + 4, ytr, breite - 8, yh(g) - ytr, '#ECEEED', TINTE, 1.6))
            if dach in 'SW':
                o.append(poly([(x + 4, ytr), (x + breite / 2, ytr - (40 if dach == 'S' else 28)), (x + breite - 4, ytr)], '#ECEEED', TINTE, 1.6))
            o.append(text(x + breite / 2, yh(g) + 22, n, 14, TINTE, 'middle', 700))
            o.append(text(x + breite / 2, (ytr + yh(g)) / 2 + 5, f'{h:.1f} m'.replace('.', ','), 13, TINTE, 'middle', 600, True))
            o.append(text(x + breite / 2, ytr + 16, ('Traufe ' + f'{g + h:.1f}').replace('.', ','), 11, TINTE2, 'middle', 400, True))
        x += breite + 10
    o.append(f'<polyline points="{" ".join(f"{a:.0f},{b:.1f}" for a, b in pts)}" fill="none" stroke="{TINTE}" stroke-width="2"/>')
    o.append(text(80, basis + 50, 'Gelände 34,8 → 35,6 m NHN', 13, TINTE2))
    bx = 1040
    o.append(rect(bx, yh(35.2 + 16.5), 30, (16.5 - 10.0) * s, FLIEDER_HELLST, VIOLETT, 1.6))
    o.append(text(bx + 15, yh(35.2 + 16.5) - 12, 'Rahmen', 13, VIOLETT, 'middle', 700) + text(bx + 15, yh(35.2 + 16.5) - 28, '10,0–16,5 m', 13, VIOLETT, 'middle', 600))
    return svg(1200, 560, ''.join(o), 'LoD2 Gebäudemodell im Schnitt: Traufhöhen der Nachbargebäude und Rahmen nach § 34 BauGB')


def main_p26():
    schreibe('geodaten-schichten-de.svg', geo_schichten())
    schreibe('geodaten-schnitt-de.svg', geo_schnitt())
