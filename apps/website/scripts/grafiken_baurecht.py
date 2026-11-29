"""Zeichnungen für die Baurecht-Artikel (Paket 1). Wird von grafiken.py aufgerufen; Hilfsfunktionen und Markenregeln dort."""
import math

from grafiken import (BESTAND, FLIEDER_HELL, FLIEDER_HELLST, T, TINTE, TINTE2, VIOLETT, boden, iso, kopfzeile, linie,
                      poly, quader, rect, schreibe, signal, svg, text)


def schablone(x, y, art, vg, grz, gfz, bw, dach, w=180, h=150):
    """Nutzungsschablone: 2 Spalten × 3 Zeilen."""
    o = [rect(x, y, w, h, '#fff', TINTE, 1.8)]
    o.append(linie(x + w / 2, y, x + w / 2, y + h, TINTE, 1.2))
    o.append(linie(x, y + h / 3, x + w, y + h / 3, TINTE, 1.2))
    o.append(linie(x, y + 2 * h / 3, x + w, y + 2 * h / 3, TINTE, 1.2))
    for r, (a, b) in enumerate([(art, vg), (grz, gfz), (bw, dach)]):
        cy = y + r * h / 3 + h / 6 + 7
        o.append(text(x + w / 4, cy, a, 20, TINTE, 'middle', 600, True))
        o.append(text(x + 3 * w / 4, cy, b, 20, TINTE, 'middle', 600, True))
    return ''.join(o)


T['de'].update({
    'schab_titel': 'Nutzungsschablone lesen',
    'schab': [('WA', 'Art der Nutzung: allgemeines Wohngebiet'), ('IV', 'Zahl der Vollgeschosse (höchstens)'), ('0,4', 'Grundflächenzahl GRZ'),
              ('1,2', 'Geschossflächenzahl GFZ'), ('o', 'Bauweise: offen'), ('FD', 'Dachform (örtliche Bauvorschrift)')],
    'schab_hinweis': 'Beispielwerte; Planzeichen und Reihenfolge können je Plan abweichen.',
    'din_titel': 'Flächenarten nach DIN 277',
    'din': {'bgf': 'BGF Brutto-Grundfläche', 'kgf': 'KGF Konstruktions-Grundfläche', 'nrf': 'NRF Netto-Raumfläche', 'nuf': 'NUF Nutzungsfläche', 'tf': 'TF Technikfläche', 'vf': 'VF Verkehrsfläche'},
    'dach_titel': 'Wohnfläche unter Dachschrägen (WoFlV)',
    'dach_z': ['unter 1 m: nicht angerechnet', '1 bis unter 2 m: zur Hälfte', 'ab 2 m: voll'],
    'lichte': 'lichte Höhe',
    'umg_titel': 'Nähere Umgebung nach § 34 BauGB: Rahmen aus dem Bestand',
    'umg_vorhaben': 'Vorhaben', 'umg_bereich': 'nähere Umgebung (schematisch)', 'umg_rahmen': 'Rahmen hier: II bis IV Geschosse', 'bestand': 'Bestand',
})
T['en'].update({
    'schab_titel': 'Reading the zoning legend box',
    'schab': [('WA', 'use: general residential'), ('IV', 'max. full storeys'), ('0,4', 'site coverage GRZ'), ('1,2', 'floor area ratio GFZ'), ('o', 'open building pattern'), ('FD', 'roof form')],
    'schab_hinweis': 'Example values; symbols and order can vary by plan.',
    'din_titel': 'Area types under DIN 277',
    'din': {'bgf': 'BGF gross floor area', 'kgf': 'KGF construction area', 'nrf': 'NRF net room area', 'nuf': 'NUF usable area', 'tf': 'TF technical area', 'vf': 'VF circulation area'},
    'dach_titel': 'Living area under sloped ceilings (WoFlV)',
    'dach_z': ['below 1 m: not counted', '1 m to below 2 m: half', '2 m and above: full'],
    'lichte': 'clear height',
    'umg_titel': 'Surroundings under § 34 BauGB: the frame comes from existing buildings',
    'umg_vorhaben': 'project', 'umg_bereich': 'relevant surroundings (schematic)', 'umg_rahmen': 'frame here: 2 to 4 storeys', 'bestand': 'existing',
})


def titel_bebauungsplan():
    o = [rect(0, 470, 1200, 70, '#F6F7F7', 'none', 0)]
    for x in (60, 330, 600, 870):
        o.append(rect(x, 140, 250, 310, '#fff', TINTE2, 1, 'stroke-dasharray="3 4"'))
    o.append(rect(70, 160, 1050, 260, 'none', TINTE, 2.2, 'stroke-dasharray="16 5 3 5"'))
    o.append(linie(70, 420, 1120, 420, VIOLETT, 3.2))
    for x, w in ((110, 180), (640, 200)):
        o.append(rect(x, 300, w, 120, '#fff', TINTE, 1.8))
    o.append(rect(380, 300, 150, 120, FLIEDER_HELLST, VIOLETT, 2))
    o.append(rect(330, 140, 250, 310, 'none', VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    o.append(schablone(900, 190, 'WA', 'IV', '0,4', '1,2', 'o', 'FD'))
    o.append(signal(580, 140))
    return svg(1200, 675, ''.join(o), 'Bebauungsplan lesen: Ausschnitt mit Grundstücken, Baufenster, Baulinie und Nutzungsschablone', raster=True)


def nutzungsschablone(L):
    t = T[L]
    o = [kopfzeile(1200, t['schab_titel']), schablone(80, 110, 'WA', 'IV', '0,4', '1,2', 'o', 'FD', 320, 300)]
    for i, (k, s_) in enumerate(t['schab']):
        y = 130 + i * 50
        o.append(text(470, y + 14, k, 18, VIOLETT, 'start', 600, True) + text(540, y + 14, s_, 17))
    o.append(text(470, 450, t['schab_hinweis'], 14, TINTE2))
    return svg(1200, 490, ''.join(o), t['schab_titel'])


def din277(L):
    t = T[L]['din']
    o = [kopfzeile(1200, T[L]['din_titel'])]

    def kasten(x, y, w, s_, fill='#fff', st=TINTE):
        return rect(x, y, w, 64, fill, st, 1.6, 'rx="8"') + text(x + w / 2, y + 40, s_, 17, TINTE, 'middle', 600)

    o.append(kasten(360, 90, 480, t['bgf'], FLIEDER_HELLST, VIOLETT))
    o.append(kasten(120, 220, 420, t['kgf'], 'url(#schraffur-grau)'))
    o.append(kasten(660, 220, 420, t['nrf']))
    for x in (330, 870):
        o.append(linie(600, 154, x, 220, TINTE, 1.2))
    for i, k in enumerate(('nuf', 'tf', 'vf')):
        x = 560 + i * 210
        fill = FLIEDER_HELL if k == 'nuf' else ('url(#punkte)' if k == 'vf' else '#fff')
        o.append(kasten(x, 350, 190, t[k].split(' ')[0], fill))
        o.append(text(x + 95, 440, ' '.join(t[k].split(' ')[1:]), 14, TINTE2, 'middle'))
        o.append(linie(870, 284, x + 95, 350, TINTE, 1.2))
    o.append(text(120, 480, 'BGF = KGF + NRF   ·   NRF = NUF + TF + VF', 18, VIOLETT, 'start', 600, True))
    return svg(1200, 520, ''.join(o), T[L]['din_titel'])


def dachschraege(L):
    t = T[L]
    o = [kopfzeile(1200, t['dach_titel'])]
    s, gx, gy, knie, neigung = 90, 120, 470, 0.6, 45
    tan = math.tan(math.radians(neigung))
    x_bei = lambda h: (h - knie) / tan
    x1, x2, xf = x_bei(1.0), x_bei(2.0), x_bei(3.2)
    rechts = gx + 680
    o.append(poly([(gx, gy), (gx, gy - knie * s), (gx + x1 * s, gy - 1.0 * s), (gx + x1 * s, gy)], '#fff', 'none', 0))
    o.append(poly([(gx + x1 * s, gy), (gx + x1 * s, gy - 1.0 * s), (gx + x2 * s, gy - 2.0 * s), (gx + x2 * s, gy)], FLIEDER_HELLST, 'none', 0))
    o.append(poly([(gx + x2 * s, gy), (gx + x2 * s, gy - 2.0 * s), (gx + xf * s, gy - 3.2 * s), (rechts, gy - 3.2 * s), (rechts, gy)], FLIEDER_HELL, 'none', 0))
    o.append(f'<polyline points="{gx},{gy} {gx},{gy - knie * s:.1f} {gx + xf * s:.1f},{gy - 3.2 * s:.1f} {rechts},{gy - 3.2 * s:.1f}" fill="none" stroke="{TINTE}" stroke-width="2.4"/>')
    o.append(linie(gx - 20, gy, rechts + 20, gy, TINTE, 2.4))
    for h, x in ((1.0, x1), (2.0, x2)):
        o.append(linie(gx + x * s, gy, gx + x * s, gy - h * s, VIOLETT, 1.4, 'stroke-dasharray="6 4"'))
        o.append(text(gx + x * s + 8, gy - h * s / 2 + 5, f'{h:.0f} m', 15, VIOLETT, 'start', 600, True))
    o.append(text(gx, gy + 34, t['lichte'], 14, TINTE2))
    for i, (z, f) in enumerate(zip(t['dach_z'], ('#fff', FLIEDER_HELLST, FLIEDER_HELL))):
        o.append(rect(860, 150 + i * 56, 30, 22, f, TINTE, 1.2) + text(902, 167 + i * 56, z, 16))
    return svg(1200, 540, ''.join(o), t['dach_titel'])


def umgebung34(L):
    t = T[L]
    o = [kopfzeile(1200, t['umg_titel'])]
    o.append(f'<ellipse cx="470" cy="310" rx="400" ry="230" fill="none" stroke="{TINTE2}" stroke-width="1.4" stroke-dasharray="10 6"/>')
    o.append(rect(90, 290, 760, 40, '#F6F7F7', 'none', 0))
    nachbarn = [(170, 160, 120, 100, 'III'), (320, 175, 90, 85, 'II'), (560, 155, 140, 105, 'IV'), (720, 180, 80, 80, 'III'),
                (170, 360, 100, 110, 'II'), (560, 370, 130, 100, 'III'), (720, 360, 90, 90, 'IV')]
    for x, y, w, h, g in nachbarn:
        o.append(rect(x, y, w, h, BESTAND, '#AABCB7', 1.2) + text(x + w / 2, y + h / 2 + 7, g, 18, TINTE, 'middle', 600, True))
    o.append(rect(310, 350, 210, 130, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    o.append(rect(345, 375, 140, 80, FLIEDER_HELLST, VIOLETT, 2) + text(415, 422, '?', 24, VIOLETT, 'middle', 600, True))
    o.append(rect(900, 150, 30, 22, BESTAND, '#AABCB7', 1.2) + text(942, 167, t['bestand'], 15))
    o.append(rect(900, 200, 30, 22, FLIEDER_HELLST, VIOLETT, 1.6) + text(942, 217, t['umg_vorhaben'], 15))
    o.append(linie(900, 262, 930, 262, TINTE2, 1.4, 'stroke-dasharray="10 6"') + text(942, 267, t['umg_bereich'], 15))
    o.append(text(900, 330, t['umg_rahmen'], 16, VIOLETT, 'start', 600))
    return svg(1200, 580, ''.join(o), t['umg_titel'])


def titel_paragraf34():
    s, ox, oy = 8.0, 600, 250
    o = []
    for (x, y, w, d, h) in [(-30, -10, 14, 22, 9), (-30, 18, 14, 18, 12), (-12, -26, 20, 12, 12), (14, -26, 18, 12, 9),
                            (40, -12, 14, 24, 15), (40, 18, 14, 22, 9), (-12, 44, 22, 12, 9), (16, 44, 20, 12, 12)]:
        o.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    o.append(boden([(-6, -8), (34, -8), (34, 38), (-6, 38)], s, ox, oy, 'none', VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    o.append(quader(2, 4, 24, 13, 12, s, ox, oy, gewaehlt=True))
    o.append(quader(2, 22, 13, 12, 9, s, ox, oy))
    return svg(1200, 675, ''.join(o), 'Paragraf 34 BauGB: geplante Baukörper fügen sich in die Höhen der umgebenden Bebauung ein', raster=True)


def titel_wohnflaeche():
    x0, y0 = 200, 130
    o = [rect(x0, y0, 800, 380, 'url(#schraffur-grau)', TINTE, 3), rect(x0 + 12, y0 + 12, 776, 356, FLIEDER_HELLST, 'none', 0),
         rect(x0 + 340, y0 + 12, 120, 356, 'url(#punkte)', TINTE, 1.4)]
    for x in (x0 + 170, x0 + 630):
        o.append(rect(x - 5, y0 + 12, 10, 356, 'url(#schraffur-grau)', 'none', 0))
    o.append(linie(x0 + 12, y0 + 190, x0 + 340, y0 + 190, TINTE, 1.2) + linie(x0 + 460, y0 + 190, x0 + 788, y0 + 190, TINTE, 1.2))
    for x in (x0 + 60, x0 + 540):
        o.append(rect(x, y0 + 380, 200, 50, '#fff', TINTE, 1.4, 'stroke-dasharray="5 4"'))
    o.append(signal(x0 + 800, y0))
    return svg(1200, 675, ''.join(o), 'Wohnfläche berechnen: Geschoss mit Wohnfläche, Verkehrsfläche, Wänden und Balkonen', raster=True)


def titel_barrierefrei():
    x0, y0, sk = 250, 120, 70
    o = [rect(x0, y0, 10 * sk, 6.5 * sk, '#fff', TINTE, 3), linie(x0 + 4 * sk, y0, x0 + 4 * sk, y0 + 6.5 * sk, TINTE, 2),
         linie(x0 + 4 * sk, y0 + 3 * sk, x0 + 10 * sk, y0 + 3 * sk, TINTE, 2), linie(x0 + 7 * sk, y0 + 3 * sk, x0 + 7 * sk, y0 + 6.5 * sk, TINTE, 2)]
    for cx, cy in ((x0 + 2 * sk, y0 + 3.2 * sk), (x0 + 5.5 * sk, y0 + 4.75 * sk), (x0 + 8.5 * sk, y0 + 4.75 * sk), (x0 + 7 * sk, y0 + 1.5 * sk)):
        o.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{0.75 * sk:.1f}" fill="{FLIEDER_HELLST}" stroke="{VIOLETT}" stroke-width="1.8" stroke-dasharray="7 4"/>')
    o.append(rect(x0 + 4.2 * sk, y0 + 5.7 * sk, 0.6 * sk, 0.6 * sk, '#fff', TINTE, 1.4) + rect(x0 + 6.0 * sk, y0 + 5.9 * sk, 0.8 * sk, 0.45 * sk, '#fff', TINTE, 1.4))
    o.append(signal(x0 + 10 * sk, y0))
    return svg(1200, 675, ''.join(o), 'Barrierefreier Grundriss: Wohnung mit Bewegungsflächen in Bad, Flur und Zimmern', raster=True)


def titel_gebaeudeklassen():
    s, ox, oy = 10, 560, 330
    o = [quader(-24, 4, 12, 16, 6, s, ox, oy, bestand=True), quader(0, 0, 14, 28, 16.5, s, ox, oy, gewaehlt=True), quader(26, 6, 12, 16, 9, s, ox, oy, bestand=True)]
    for h, farbe in ((7, TINTE2), (13, TINTE2), (22, VIOLETT)):
        a, b = iso(-4, 30, h, s, ox, oy), iso(18, 30, h, s, ox, oy)
        o.append(linie(a[0], a[1], b[0], b[1], farbe, 1.4, 'stroke-dasharray="7 5"'))
        o.append(text(b[0] + 10, b[1] + 5, f'{h} m', 15, farbe, 'start', 600, True))
    return svg(1200, 675, ''.join(o), 'Gebäudeklassen: Mehrfamilienhaus mit Höhengrenzen 7 m, 13 m und 22 m', raster=True)


def main():
    schreibe('titel-bebauungsplan.svg', titel_bebauungsplan())
    schreibe('titel-paragraf-34.svg', titel_paragraf34())
    schreibe('titel-wohnflaeche.svg', titel_wohnflaeche())
    schreibe('titel-barrierefrei.svg', titel_barrierefrei())
    schreibe('titel-gebaeudeklassen.svg', titel_gebaeudeklassen())
    for L in ('de', 'en'):
        schreibe(f'nutzungsschablone-{L}.svg', nutzungsschablone(L))
        schreibe(f'flaechenarten-din277-{L}.svg', din277(L))
        schreibe(f'dachschraege-woflv-{L}.svg', dachschraege(L))
        schreibe(f'umgebung-34-{L}.svg', umgebung34(L))
