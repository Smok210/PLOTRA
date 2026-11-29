"""Zeichnungen für Paket 3 (Artikel #20, #22, #3, #4, #7). Wird von grafiken.py aufgerufen."""
from grafiken import (BESTAND, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, boden, iso, linie, platte, poly,
                      quader, rect, schreibe, signal, svg, MIX_A)


def titel_ankauf():
    """Katasterähnliche Flurstücke, ein Grundstück hervorgehoben, darauf ein Baukörper."""
    s, ox, oy = 7, 600, 250
    o = []
    flurstuecke = [(-40, -20, 30, 28), (-10, -20, 24, 28), (14, -20, 30, 28), (44, -20, 22, 28),
                   (-40, 14, 30, 30), (-10, 14, 45, 30), (35, 14, 31, 30)]
    for (x, y, w, d) in flurstuecke:
        o.append(boden([(x, y), (x + w, y), (x + w, y + d), (x, y + d)], s, ox, oy, '#fff', TINTE2, 0.9, 'stroke-dasharray="3 3"'))
    o.append(boden([(-46, 8), (72, 8), (72, 14), (-46, 14)], s, ox, oy, '#F6F7F7', 'none'))
    for (x, y, w, d, h) in [(-36, -16, 20, 12, 9), (18, -16, 22, 12, 12), (40, 20, 20, 14, 9), (-36, 20, 20, 14, 12)]:
        o.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    o.append(boden([(-10, 14), (35, 14), (35, 44), (-10, 44)], s, ox, oy, FLIEDER_HELLST, VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    o.append(quader(-4, 22, 32, 12, 12, s, ox, oy))
    x, y = iso(35, 14, 0, s, ox, oy)
    o.append(signal(x, y))
    return svg(1200, 675, ''.join(o), 'Grundstücksbewertung: Flurstücke, hervorgehobenes Grundstück an der Straße und ein geplanter Baukörper', raster=True)


def titel_aufstockung():
    s, ox, oy = 10, 600, 330
    P = lambda a, b, c: iso(a, b, c, s, ox, oy)
    o = [quader(-24, 2, 12, 14, 15, s, ox, oy, bestand=True), quader(0, 0, 26, 13, 12.5, s, ox, oy, bestand=True)]
    for z0 in (12.5, 15.5):
        o.append(poly([P(0, 13, z0), P(26, 13, z0), P(26, 13, z0 + 3), P(0, 13, z0 + 3)], FLIEDER_HELL, VIOLETT, 1.4))
        o.append(poly([P(26, 0, z0), P(26, 13, z0), P(26, 13, z0 + 3), P(26, 0, z0 + 3)], '#FFDED1', VIOLETT, 1.4))
    o.append(poly([P(0, 0, 18.5), P(26, 0, 18.5), P(26, 13, 18.5), P(0, 13, 18.5)], FLIEDER_HELLST, VIOLETT, 1.6))
    o.append(quader(30, 3, 12, 12, 9, s, ox, oy, bestand=True))
    x, y = P(26, 0, 18.5)
    o.append(signal(x + 14, y - 6))
    return svg(1200, 675, ''.join(o), 'Aufstockung: Bestandsgebäude in Grau mit zwei neuen Geschossen in Violett', raster=True)


def titel_volumen_grundriss():
    """Baukörper als Isometrie, darüber schwebend der Geschossplan des obersten Geschosses."""
    s, ox, oy = 10, 560, 330
    P = lambda a, b, c: iso(a, b, c, s, ox, oy)
    o = [quader(0, 0, 40, 13, 9, s, ox, oy)]
    # schwebende Geschossplatte
    z = 16
    o.append(poly([P(0, 0, z), P(40, 0, z), P(40, 13, z), P(0, 13, z)], '#fff', TINTE, 2))
    for i, x in enumerate((6, 12, 18, 22, 28, 34)):
        a, b = P(x, 0, z), P(x, 13, z)
        o.append(linie(a[0], a[1], b[0], b[1], TINTE, 1))
    for x0 in (18, 22):
        pass
    o.append(poly([P(18, 0, z), P(22, 0, z), P(22, 13, z), P(18, 13, z)], 'url(#punkte)', TINTE, 1.2))
    a, b = P(0, 6.5, z), P(18, 6.5, z)
    o.append(linie(a[0], a[1], b[0], b[1], TINTE, 1))
    a, b = P(22, 6.5, z), P(40, 6.5, z)
    o.append(linie(a[0], a[1], b[0], b[1], TINTE, 1))
    for (x0, x1, y0, y1) in ((0, 6, 0, 6.5), (28, 34, 6.5, 13)):
        o.append(poly([P(x0, y0, z), P(x1, y0, z), P(x1, y1, z), P(x0, y1, z)], FLIEDER_HELL, VIOLETT, 1))
    for x in (0, 40):
        a, b = P(x, 13, 9), P(x, 13, z)
        o.append(linie(a[0], a[1], b[0], b[1], VIOLETT, 1, 'stroke-dasharray="5 4"'))
    return svg(1200, 675, ''.join(o), 'Von der Volumenstudie zum Grundriss: Baukörper und darüber der Geschossplan mit Wohnungen und Treppenkern', raster=True)


def titel_wohnungsmix():
    o = [platte(150, 230, MIX_A, 900, 210)]
    o.append(signal(1050, 230))
    return svg(1200, 675, ''.join(o), 'Wohnungsmix optimieren: Geschossplatte mit Wohnungen nach Zimmerzahl', raster=True)


def titel_effizienz():
    o = []
    x0, y0, w, h = 160, 170, 880, 330
    o.append(rect(x0, y0, w, h, 'url(#schraffur-grau)', TINTE, 3))
    o.append(rect(x0 + 12, y0 + 12, w - 24, h - 24, FLIEDER_HELLST, 'none', 0))
    for x in (x0 + 300, x0 + 580):
        o.append(rect(x, y0 + 12, 70, h - 24, 'url(#punkte)', TINTE, 1.4))
    for x in (x0 + 150, x0 + 440, x0 + 730):
        o.append(rect(x - 5, y0 + 12, 10, h - 24, 'url(#schraffur-grau)', 'none', 0))
    o.append(signal(x0 + w, y0))
    return svg(1200, 675, ''.join(o), 'Flächeneffizienz im Grundriss: Wohnfläche, Treppenkerne und Wände eines Geschosses', raster=True)


def main():
    schreibe('titel-grundstueck-ankauf.svg', titel_ankauf())
    schreibe('titel-aufstockung.svg', titel_aufstockung())
    schreibe('titel-volumen-grundriss.svg', titel_volumen_grundriss())
    schreibe('titel-wohnungsmix.svg', titel_wohnungsmix())
    schreibe('titel-flaecheneffizienz.svg', titel_effizienz())
    main_p3_artikel3()
    main_p3_b()
    main_p3_c()


# ---------- #3 Von der Volumenstudie zum Grundriss ----------
from grafiken import kopfzeile, text, bemassung  # noqa: E402

V3 = {
    'de': {'teil_titel': 'Riegel 25 × 12 m, drei Teilungen je Geschoss (Annahmen)', 'zwei': 'Zweispänner', 'drei': 'Dreispänner', 'zk': 'zwei Kerne',
           'we': 'WE gesamt', 'nb': 'Netto-Brutto', 'licht': 'nur eine Fassade',
           'tiefe_titel': 'Gebäudetiefe: Zuschnitt ändert sich, Wohnungszahl nicht (Dreispänner)', 'gf': 'Geschossfläche', 'ueber': 'über GFZ 1,2', 'oe': 'Ø Wohnung',
           'schleife_titel': 'Die Schleife zwischen Baukörper und Grundriss', 'schritte': ['Baukörper setzen', 'in Wohnungen teilen', 'Kennzahlen lesen', 'Baukörper anpassen'],
           'aus': 'Variante in die Kalkulation'},
    'en': {'teil_titel': 'Bar 25 × 12 m, three divisions per floor (assumptions)', 'zwei': 'two-unit core', 'drei': 'three-unit core', 'zk': 'two cores',
           'we': 'units total', 'nb': 'net-to-gross', 'licht': 'single aspect',
           'tiefe_titel': 'Building depth: layouts change, unit count does not (three-unit core)', 'gf': 'floor area', 'ueber': 'exceeds FAR 1.2', 'oe': 'avg. unit',
           'schleife_titel': 'The loop between massing and floor plan', 'schritte': ['place massing', 'divide into units', 'read metrics', 'adjust massing'],
           'aus': 'option goes into appraisal'},
}


def zahl(v, L, n=2):
    s = f'{v:.{n}f}'
    return s.replace('.', ',') if L == 'de' else s


def teilungen(L):
    t = V3[L]
    o = [kopfzeile(1200, t['teil_titel'])]
    s = 13
    var = [(t['zwei'], [(0, 11.25)], [(11.25, 13.75)], 16, 0.77), (t['drei'], None, [(9.5, 12.5)], 24, 0.74), (t['zk'], None, [(4, 7), (18, 21)], 32, 0.63)]
    for k, (name, _, kerne, we, nb) in enumerate(var):
        x0, y0 = 40 + k * 390, 120
        o.append(text(x0, y0 - 16, name, 16, TINTE, 'start', 600))
        o.append(rect(x0, y0, 25 * s, 12 * s, '#fff', TINTE, 2.4))
        for (a, b) in kerne:
            o.append(rect(x0 + a * s, y0 + 3 * s, (b - a) * s, 6 * s, 'url(#punkte)', TINTE, 1.2))
        if k == 0:
            o.append(linie(x0 + 12.5 * s, y0, x0 + 12.5 * s, y0 + 3 * s, TINTE, 1.4) + linie(x0 + 12.5 * s, y0 + 9 * s, x0 + 12.5 * s, y0 + 12 * s, TINTE, 1.4))
        elif k == 1:
            o.append(linie(x0 + 9.5 * s, y0, x0 + 9.5 * s, y0 + 12 * s, TINTE, 1.4) + linie(x0 + 12.5 * s, y0, x0 + 12.5 * s, y0 + 3 * s, TINTE, 1.4)
                     + linie(x0 + 12.5 * s, y0 + 6 * s, x0 + 25 * s, y0 + 6 * s, TINTE, 1.4) + linie(x0 + 12.5 * s, y0 + 3 * s, x0 + 12.5 * s, y0 + 6 * s, TINTE, 0.8))
            o.append(rect(x0 + 12.5 * s + 2, y0 + 6 * s + 2, 12.5 * s - 4, 6 * s - 4, FLIEDER_HELLST, 'none', 0))
            o.append(text(x0 + 18.75 * s, y0 + 9.4 * s, t['licht'], 11, VIOLETT, 'middle'))
        else:
            for x in (4, 7, 12.5, 18, 21):
                o.append(linie(x0 + x * s, y0, x0 + x * s, y0 + 12 * s, TINTE, 1.2 if x != 12.5 else 1.6))
        o.append(text(x0, y0 + 12 * s + 32, f'{we} {t["we"]}', 15, TINTE, 'start', 700, True))
        o.append(text(x0, y0 + 12 * s + 56, f'{t["nb"]} {zahl(nb, L)}', 14, VIOLETT, 'start', 600, True))
    return svg(1200, 420, ''.join(o), t['teil_titel'])


def riegel_tiefe(L):
    t = V3[L]
    o = [kopfzeile(1200, t['tiefe_titel'])]
    s = 13
    var = [('25 × 12 m', 25, 12, 2400, 74, True), ('25 × 13 m', 25, 13, 2600, 82, False), ('23 × 13 m', 23, 13, 2392, 74, True)]
    for k, (lab, b, d, gf, oe, ok) in enumerate(var):
        x0, y0 = 40 + k * 390, 110
        o.append(text(x0, y0 - 14, lab, 16, TINTE, 'start', 600, True))
        o.append(rect(x0, y0, b * s, d * s, '#fff', TINTE if ok else VIOLETT, 2.4))
        o.append(rect(x0 + 4 * s, y0 + 4 * s, (b - 8) * s, (d - 8) * s, 'url(#schraffur-grau)', 'none', 0, 'opacity="0.5"'))
        gfs = f'{gf:,}'.replace(',', '.') if L == 'de' else f'{gf:,}'
        o.append(text(x0, y0 + 13 * s + 34, f'{t["gf"]} {gfs} m²', 14, TINTE, 'start', 500, True))
        o.append(text(x0, y0 + 13 * s + 58, f'24 WE · {t["oe"]} {oe} m²' if L == 'de' else f'24 units · {t["oe"]} {oe} m²', 14, TINTE2, 'start', 500, True))
        if not ok:
            o.append(signal(x0 + b * s, y0) + text(x0 + b * s - 10, y0 + 13 * s + 82, t['ueber'], 13, VIOLETT, 'end', 600))
    return svg(1200, 400, ''.join(o), t['tiefe_titel'])


def schleife(L):
    import math as m
    t = V3[L]
    o = [kopfzeile(1200, t['schleife_titel'])]
    cx, cy, r = 470, 290, 170
    for i, s_ in enumerate(t['schritte']):
        w = m.radians(-90 + i * 90)
        x, y = cx + r * m.cos(w), cy + r * m.sin(w)
        o.append(rect(x - 110, y - 30, 220, 60, FLIEDER_HELLST if i == 1 else '#fff', VIOLETT if i == 1 else TINTE, 1.6, 'rx="30"'))
        o.append(text(x, y + 6, s_, 15, TINTE, 'middle', 600))
        w2 = m.radians(-90 + i * 90 + 30)
        w3 = m.radians(-90 + i * 90 + 60)
        a, b = (cx + r * m.cos(w2), cy + r * m.sin(w2)), (cx + r * m.cos(w3), cy + r * m.sin(w3))
        o.append(f'<path d="M{a[0]:.1f} {a[1]:.1f} A{r} {r} 0 0 1 {b[0]:.1f} {b[1]:.1f}" fill="none" stroke="{TINTE}" stroke-width="1.6" marker-end="url(#pfeil)"/>')
    x, y = cx + r + 110, cy
    o.append(linie(x + 2, y, 840, y, VIOLETT, 1.6, 'marker-end="url(#pfeil)"'))
    o.append(rect(845, y - 30, 300, 60, FLIEDER_HELL, VIOLETT, 2, 'rx="8"') + text(995, y + 6, t['aus'], 15, TINTE, 'middle', 600))
    return svg(1200, 520, ''.join(o), t['schleife_titel'])


def main_p3_artikel3():
    for L in ('de', 'en'):
        schreibe(f'riegel-teilungen-{L}.svg', teilungen(L))
        schreibe(f'riegel-tiefe-{L}.svg', riegel_tiefe(L))
        schreibe(f'schleife-baukoerper-grundriss-{L}.svg', schleife(L))


# ---------- #4 Wohnungsmix ----------
from grafiken import TYP_FILL  # noqa: E402

GR = {35: '1', 50: '2', 70: '3', 90: '4'}
V4 = {
    'de': {'komb_titel': 'Kombinationen je Abschnitt zwischen zwei Kernen (Annahme)', 'abschnitt': 'Abschnitt', 'max': 'max. 195 m² Wohnfläche', 'zi': 'Zimmer',
           'var_titel': 'Drei Wohnungsmixe auf demselben Geschoss (schematisch, Annahmen)', 'we': 'WE',
           'erl_titel': 'Erlös je Mix (Annahmen, kein Marktwert)', 'einh': 'einheitlich 7.000 €/m²', 'typ': 'Preis je Typ', 'st': 'Stellplätze', 'mio': 'Mio. €'},
    'en': {'komb_titel': 'Combinations per section between two cores (assumption)', 'abschnitt': 'Section', 'max': 'max. 195 m² living area', 'zi': 'rooms',
           'var_titel': 'Three unit mixes on the same floor (schematic, assumptions)', 'we': 'units',
           'erl_titel': 'Revenue per mix (assumptions, not market values)', 'einh': 'uniform €7,000/m²', 'typ': 'price per type', 'st': 'parking', 'mio': 'm €'},
}
KOMB = [[90, 90], [50, 50, 90], [50, 70, 70], [35, 70, 90], [35, 50, 50, 50], [35, 35, 50, 70], [35, 35, 35, 90], [35, 35, 35, 35, 50]]
MIXE = {'A': [[35, 35, 50, 70], [50, 50, 90], [50, 70, 70]], 'B': [[50, 50, 90], [35, 70, 90], [50, 70, 70]], 'C': [[90, 70, 35], [35, 35, 50, 70], [50, 50, 90]]}


def segmente(x, y, flaechen, px_je_m2, h):
    o = []
    for f in flaechen:
        w = f * px_je_m2
        o.append(rect(x, y, w, h, TYP_FILL[GR[f]], TINTE, 1.2) + text(x + w / 2, y + h / 2 + 5, str(f), 12, TINTE, 'middle', 500, True))
        x += w
    return ''.join(o), x


def zi_legende(x, y, L):
    o = []
    for i, z in enumerate('1234'):
        o.append(rect(x + i * 110, y, 26, 16, TYP_FILL[z], TINTE, 1.2) + text(x + i * 110 + 34, y + 13, f'{z} {V4[L]["zi"]}', 13))
    return ''.join(o)


def kombinationen(L):
    t = V4[L]
    o = [kopfzeile(1200, t['komb_titel'])]
    x0, y0, w, h = 60, 80, 1080, 90
    o.append(rect(x0, y0, w, h, '#fff', TINTE, 2))
    for i in range(3):
        xa = x0 + i * w / 3
        o.append(rect(xa + w / 6 - 20, y0 + 20, 40, 50, 'url(#punkte)', TINTE, 1.2))
        if i:
            o.append(linie(xa, y0, xa, y0 + h, TINTE2, 1, 'stroke-dasharray="5 4"'))
        o.append(text(xa + 12, y0 + 18, f'{t["abschnitt"]} {i + 1}', 12, TINTE2))
    o.append(text(x0 + w, y0 + h + 22, t['max'], 13, TINTE2, 'end'))
    for k, komb in enumerate(KOMB):
        y = y0 + h + 44 + k * 34
        seg, xe = segmente(x0, y, komb, 3.6, 26)
        o.append(seg + text(xe + 12, y + 18, f'{sum(komb)} m²', 13, TINTE, 'start', 600, True))
    o.append(zi_legende(x0, y0 + h + 44 + 8 * 34 + 10, L))
    return svg(1200, 520, ''.join(o), t['komb_titel'])


def mix_varianten(L):
    t = V4[L]
    o = [kopfzeile(1200, t['var_titel'])]
    for k, (name, abschnitte) in enumerate(MIXE.items()):
        y = 90 + k * 120
        x = 60
        for i, ab in enumerate(abschnitte):
            seg, x = segmente(x, y, ab, 1.45, 70)
            o.append(seg)
            if i < 2:
                o.append(rect(x, y, 30, 70, 'url(#punkte)', TINTE, 1.2))
                x += 30
        n = sum(len(a) for a in abschnitte)
        fl = sum(sum(a) for a in abschnitte)
        o.append(text(x + 24, y + 30, f'Mix {name}', 16, TINTE, 'start', 700))
        o.append(text(x + 24, y + 54, f'{n} {t["we"]} · {fl} m²', 14, TINTE2, 'start', 500, True))
    o.append(zi_legende(60, 450, L))
    return svg(1200, 490, ''.join(o), t['var_titel'])


def erloes(L):
    t = V4[L]
    o = [kopfzeile(1200, t['erl_titel'])]
    werte = {'A': (15.96, 16.116, 40), 'B': (16.10, 15.96, 36), 'C': (16.10, 16.212, 40)}
    basis, unten, sk = 420, 15.5, 420
    for k, (name, (e, ty, st)) in enumerate(werte.items()):
        x = 160 + k * 320
        for j, (v, f, s_) in enumerate(((e, '#fff', TINTE), (ty, FLIEDER_HELL, VIOLETT))):
            hgt = (v - unten) * sk
            o.append(rect(x + j * 100, basis - hgt, 86, hgt, f, s_, 1.8))
            vs = f'{v:.2f}'.replace('.', ',') if L == 'de' else f'{v:.2f}'
            o.append(text(x + j * 100 + 43, basis - hgt - 8, vs, 13, TINTE, 'middle', 600, True))
        o.append(text(x + 93, basis + 26, f'Mix {name}', 16, TINTE, 'middle', 700))
        o.append(text(x + 93, basis + 48, f'{st} {t["we"]} / {st} {t["st"]}', 13, TINTE2, 'middle'))
    o.append(linie(120, basis, 1100, basis, TINTE, 1.6))
    o.append(text(110, basis + 4, '15,5' if L == 'de' else '15.5', 12, TINTE2, 'end', 400, True) + text(110, 90, t['mio'], 12, TINTE2, 'end'))
    o.append(f'<path d="M100 {basis - 18} l20 -6 M100 {basis - 10} l20 -6" stroke="{TINTE}" stroke-width="1.4"/>')
    o.append(rect(140, 100, 26, 16, '#fff', TINTE, 1.4) + text(174, 113, t['einh'], 13) + rect(400, 100, 26, 16, FLIEDER_HELL, VIOLETT, 1.4) + text(434, 113, t['typ'], 13))
    return svg(1200, 500, ''.join(o), t['erl_titel'])


# ---------- #7 Flächeneffizienz ----------
V7 = {
    'de': {'fl_titel': 'Flächenarten im Regelgeschoss 60 × 13 m, Zweispänner mit drei Kernen (Annahmen)', 'kgf': 'KGF Wände', 'vf': 'VF Treppenräume', 'nuf': 'NUF Wohnungen', 'fass': 'Fassade der Wohnungen',
           'vgl_titel': 'Zweispänner und Laubengang im Vergleich (Annahmen)', 'zwei': 'Zweispänner, 3 Kerne: NUF ÷ BGF 0,75 · Kernanteil 11,5 %', 'lg': 'Laubengang, 1 Kern: NUF ÷ BGF (R) 0,82 · mit Gang (R+S) 0,73', 'gang': 'Gang 60 × 1,50 m: Sonderfall (S), 90 m²',
           'tiefe_titel': 'Gebäudetiefe, Effizienz und Fassade (Annahmen)', 'tiefe': 'Tiefe', 'nb': 'NUF ÷ BGF', 'fassade': 'Fassade je 100 m² NUF'},
    'en': {'fl_titel': 'Area types on a typical floor 60 × 13 m, two-unit cores, three cores (assumptions)', 'kgf': 'construction (walls)', 'vf': 'circulation (stairs)', 'nuf': 'usable area (units)', 'fass': 'facade of the units',
           'vgl_titel': 'Two-unit cores vs. access gallery (assumptions)', 'zwei': 'two-unit cores, 3 cores: NUF ÷ GFA 0.75 · core share 11.5 %', 'lg': 'gallery, 1 core: NUF ÷ GFA (R) 0.82 · with gallery (R+S) 0.73', 'gang': 'gallery 60 × 1.50 m: special case (S), 90 m²',
           'tiefe_titel': 'Building depth, efficiency and facade (assumptions)', 'tiefe': 'depth', 'nb': 'NUF ÷ GFA', 'fassade': 'facade per 100 m² NUF'},
}


def regelgeschoss(L, y0=110, kerne=(10, 28, 46), titel=None, label=None, gang=False, teiler=()):
    s, x0 = 17, 90
    o = []
    o.append(rect(x0, y0, 60 * s, 13 * s, 'url(#schraffur-grau)', TINTE, 2.4))
    o.append(rect(x0 + 0.4 * s, y0 + 0.4 * s, 59.2 * s, 12.2 * s, FLIEDER_HELLST, 'none', 0))
    for k in kerne:
        o.append(rect(x0 + k * s, y0 + 0.4 * s, 4 * s, 6 * s, 'url(#punkte)', TINTE, 1.2, 'stroke-dasharray="5 3"'))
        o.append(rect(x0 + (k + 2) * s - 3, y0 + 6.4 * s, 6, 6.2 * s, 'url(#schraffur-grau)', 'none', 0))
    for tx in teiler:
        o.append(rect(x0 + tx * s - 3, y0 + 0.4 * s, 6, 12.2 * s, 'url(#schraffur-grau)', 'none', 0) + linie(x0 + tx * s, y0, x0 + tx * s, y0 + 13 * s, TINTE, 1))
    if gang:
        o.append(rect(x0, y0 + 13 * s, 60 * s, 1.5 * s, 'url(#schraffur)', FLIEDER, 1.2))
    if label:
        o.append(text(x0, y0 - 12, label, 14, TINTE, 'start', 600))
    return ''.join(o)


def flaechenarten(L):
    t = V7[L]
    o = [kopfzeile(1200, t['fl_titel']), regelgeschoss(L)]
    s, x0, y0 = 17, 90, 110
    o.append(linie(x0, y0 + 13 * s + 6, x0 + 60 * s, y0 + 13 * s + 6, VIOLETT, 3))
    o.append(bemassung(x0, y0 + 13 * s + 40, x0 + 60 * s, y0 + 13 * s + 40, '60 m', 13, 30))
    o.append(rect(90, 420, 28, 16, 'url(#schraffur-grau)', TINTE, 1) + text(126, 433, t['kgf'], 13) + rect(330, 420, 28, 16, 'url(#punkte)', TINTE, 1) + text(366, 433, t['vf'], 13)
             + rect(570, 420, 28, 16, FLIEDER_HELLST, TINTE, 1) + text(606, 433, t['nuf'], 13) + linie(810, 428, 838, 428, VIOLETT, 3) + text(846, 433, t['fass'], 13))
    return svg(1200, 460, ''.join(o), t['fl_titel'])


def vergleich_laubengang(L):
    t = V7[L]
    o = [kopfzeile(1200, t['vgl_titel'])]
    o.append(regelgeschoss(L, 120, (10, 28, 46), label=t['zwei']))
    o.append(regelgeschoss(L, 400, (28,), label=t['lg'], gang=True, teiler=(9.3, 18.6, 28, 32, 41.4, 50.7)))
    o.append(text(90, 400 + 13 * 17 + 1.5 * 17 + 22, t['gang'], 13, VIOLETT))
    return svg(1200, 680, ''.join(o), t['vgl_titel'])


def tiefe_diagramm(L):
    t = V7[L]
    o = [kopfzeile(1200, t['tiefe_titel'])]
    nb, fa = [0.73, 0.75, 0.76], [25.1, 22.9, 21.2]
    basis = 440
    for i, d in enumerate((12, 13, 14)):
        x = 220 + i * 260
        h = (nb[i] - 0.6) * 1800
        o.append(rect(x, basis - h, 120, h, FLIEDER_HELL, VIOLETT, 1.8))
        o.append(text(x + 60, basis - h - 10, (f'{nb[i]:.2f}'.replace('.', ',') if L == 'de' else f'{nb[i]:.2f}'), 14, TINTE, 'middle', 600, True))
        o.append(text(x + 60, basis + 26, f'{t["tiefe"]} {d} m', 14, TINTE, 'middle', 600))
    pts = []
    for i, f in enumerate(fa):
        x = 280 + i * 260
        y = 120 + (25.1 - f) * 40
        pts.append((x, y))
        o.append(f'<circle cx="{x}" cy="{y:.1f}" r="7" fill="#fff" stroke="{TINTE}" stroke-width="2"/>' + text(x + 14, y - 10, (f'{f:.1f}'.replace('.', ',') if L == 'de' else f'{f:.1f}') + ' m', 13, TINTE, 'start', 600, True))
    o.append(f'<polyline points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in pts)}" fill="none" stroke="{TINTE}" stroke-width="1.6"/>')
    o.append(linie(180, basis, 1000, basis, TINTE, 1.6))
    o.append(rect(860, 110, 26, 16, FLIEDER_HELL, VIOLETT, 1.4) + text(894, 123, t['nb'], 13) + f'<circle cx="873" cy="150" r="6" fill="#fff" stroke="{TINTE}" stroke-width="2"/>' + text(894, 155, t['fassade'], 13))
    return svg(1200, 490, ''.join(o), t['tiefe_titel'])


def main_p3_b():
    for L in ('de', 'en'):
        schreibe(f'mix-kombinationen-{L}.svg', kombinationen(L))
        schreibe(f'mix-varianten-{L}.svg', mix_varianten(L))
        schreibe(f'mix-erloes-{L}.svg', erloes(L))
        schreibe(f'flaechenarten-regelgeschoss-{L}.svg', flaechenarten(L))
        schreibe(f'zweispaenner-laubengang-{L}.svg', vergleich_laubengang(L))
        schreibe(f'tiefe-effizienz-{L}.svg', tiefe_diagramm(L))


# ---------- #20 Grundstücksankauf ----------
V20 = {
    'de': {'ablauf_titel': 'Ankaufsprüfung in zehn Schritten', 'reihe': ['Daten', 'Projekt'],
           'k': ['Adresse, Flurstück', 'Liegenschafts-\nkataster', 'Planungsrecht', 'Bodenrichtwert', 'Gelände,\n3D-Bestand', 'Restriktionen', 'Volumen,\nVarianten', 'Wohnungszahl', 'Residualwert', 'Gebot'],
           'q': ['Liegenschaftskarte', 'Katasteramt', 'Gemeinde', 'Gutachterausschuss', 'Geobasisdaten', 'Behörden, Grundbuch', 'Volumenstudie', 'Netto-Brutto', 'Kalkulation', 'Abgleich Schritt 4'],
           'gegen': 'Gegencheck', 'rest': 'Restriktion ändert Variante',
           'ebenen_titel': 'Vier Datenebenen eines Grundstücks', 'ebenen': [('Liegenschaftskataster', 'Flurstück, Fläche'), ('Gelände und 3D-Bestand', 'Höhen, Nachbargebäude'), ('Planungsrecht', 'WA · GRZ 0,4 · GFZ 1,2 · IV'), ('Restriktionen', 'Baulast, Lärm, Hochwasser …')],
           'gebot_titel': 'Tragbarer Preis und Bodenrichtwert (Annahmen, kein Marktwert)', 'b1': 'tragbar bei Netto-Brutto 0,75', 'b2': 'tragbar bei Netto-Brutto 0,78',
           'brw': 'Bodenrichtwert × Fläche (650 €/m²)', 'luecke': 'Lücke ≈ 155.000 €', 'erreicht': 'erreicht bei 0,762 oder 7.115 €/m²', 'mio': 'Mio. €'},
    'en': {'ablauf_titel': 'Site acquisition analysis in ten steps', 'reihe': ['Data', 'Project'],
           'k': ['Address, parcel', 'Land\nregister', 'Planning law', 'Standard land\nvalue', 'Terrain,\n3D context', 'Restrictions', 'Massing,\noptions', 'Unit count', 'Residual value', 'Bid'],
           'q': ['cadastral map', 'cadastre office', 'municipality', 'valuation board', 'geodata', 'authorities, land register', 'massing study', 'net-to-gross', 'appraisal', 'check against step 4'],
           'gegen': 'cross-check', 'rest': 'restriction changes option',
           'ebenen_titel': 'Four data layers of a site', 'ebenen': [('Land register (ALKIS)', 'parcel, area'), ('Terrain and 3D context (LoD2)', 'heights, neighbours'), ('Planning law', 'WA · GRZ 0.4 · GFZ 1.2 · IV'), ('Restrictions', 'Baulast, noise, flood …')],
           'gebot_titel': 'Residual land value vs. standard land value (assumptions)', 'b1': 'carried at net-to-gross 0.75', 'b2': 'carried at net-to-gross 0.78',
           'brw': 'standard land value × area (€650/m²)', 'luecke': 'gap ≈ €155,000', 'erreicht': 'reached at 0.762 or €7,115/m²', 'mio': 'm €'},
}


def ankauf_ablauf(L):
    t = V20[L]
    o = [kopfzeile(1200, t['ablauf_titel'])]
    for r in range(2):
        y = 110 + r * 200
        o.append(text(40, y + 45, t['reihe'][r], 15, TINTE2, 'start', 600))
        for i in range(5):
            n = r * 5 + i
            x = 130 + i * 210
            o.append(rect(x, y, 180, 90, FLIEDER_HELLST if r else '#fff', VIOLETT if r else TINTE, 1.6, 'rx="10"'))
            o.append(text(x + 14, y + 24, str(n + 1), 13, VIOLETT, 'start', 700, True))
            for j, zeile in enumerate(t['k'][n].split('\n')):
                o.append(text(x + 90, y + 46 + j * 18, zeile, 15, TINTE, 'middle', 600))
            o.append(text(x + 90, y + 112, t['q'][n], 12, TINTE2, 'middle'))
            if i < 4:
                o.append(linie(x + 182, y + 45, x + 208, y + 45, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(f'<path d="M1010 200 C1010 240 220 250 220 290" fill="none" stroke="{TINTE}" stroke-width="1.4" marker-end="url(#pfeil)"/>')
    o.append(f'<path d="M1060 400 C1060 470 790 470 790 202" fill="none" stroke="{VIOLETT}" stroke-width="1.4" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>')
    o.append(text(1060, 488, t['gegen'], 13, VIOLETT, 'end', 600))
    o.append(f'<path d="M220 400 C220 450 400 450 420 402" fill="none" stroke="{TINTE2}" stroke-width="1.4" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>')
    o.append(text(320, 470, t['rest'], 12, TINTE2, 'middle'))
    return svg(1200, 510, ''.join(o), t['ablauf_titel'])


def ankauf_ebenen(L):
    t = V20[L]
    o = [kopfzeile(1200, t['ebenen_titel'])]
    s = 6.5
    for i, (name, inhalt) in enumerate(t['ebenen']):
        oy = 450 - i * 125
        ox = 330
        o.append(boden([(0, 0), (50, 0), (50, 40), (0, 40)], s, ox, oy, '#fff' if i != 2 else FLIEDER_HELLST, TINTE2 if i != 2 else VIOLETT, 1.2))
        if i == 0:
            o.append(boden([(10, 8), (40, 8), (40, 32), (10, 32)], s, ox, oy, 'none', VIOLETT, 2, 'stroke-dasharray="8 4"'))
        elif i == 1:
            o.append(quader(2, 2, 8, 10, 6, s, ox, oy, bestand=True) + quader(40, 26, 8, 10, 6, s, ox, oy, bestand=True))
        elif i == 2:
            o.append(boden([(12, 10), (38, 10), (38, 30), (12, 30)], s, ox, oy, 'none', TINTE, 1.6, 'stroke-dasharray="12 4 3 4"'))
        else:
            o.append(boden([(10, 8), (22, 8), (22, 32), (10, 32)], s, ox, oy, 'url(#schraffur)', FLIEDER, 1))
        xl, yl = iso(50, 20, 0, s, ox, oy)
        o.append(linie(xl + 6, yl, 830, yl, TINTE2, 1, 'stroke-dasharray="3 3"'))
        o.append(text(840, yl - 2, name, 15, TINTE, 'start', 600) + text(840, yl + 18, inhalt, 13, TINTE2, 'start', 400, True))
    return svg(1200, 760, ''.join(o), t['ebenen_titel'])


def ankauf_gebot(L):
    t = V20[L]
    o = [kopfzeile(1200, t['gebot_titel'])]
    x0, sk = 360, 450
    fmt = lambda v: (f'{v:.3f}'.replace('.', ',') if L == 'de' else f'{v:.3f}') + ' ' + t['mio']
    for i, (lab, v, f) in enumerate(((t['b1'], 1.145, '#fff'), (t['b2'], 1.521, FLIEDER_HELL))):
        y = 140 + i * 110
        o.append(text(x0 - 16, y + 34, lab, 15, TINTE, 'end', 600) + rect(x0, y, v * sk, 56, f, VIOLETT if i else TINTE, 1.8) + text(x0 + v * sk + 12, y + 34, fmt(v), 14, TINTE, 'start', 600, True))
    xl = x0 + 1.30 * sk
    o.append(linie(xl, 110, xl, 400, VIOLETT, 1.8, 'stroke-dasharray="8 5"'))
    o.append(text(xl, 100, t['brw'], 13, VIOLETT, 'middle', 600))
    o.append(f'<path d="M{x0 + 1.145 * sk:.1f} 205 L{x0 + 1.145 * sk:.1f} 215 L{xl:.1f} 215 L{xl:.1f} 205" fill="none" stroke="{TINTE}" stroke-width="1.4"/>')
    o.append(text((x0 + 1.145 * sk + xl) / 2, 236, t['luecke'], 13, TINTE, 'middle', 600))
    o.append(signal(xl, 400) + text(xl + 16, 405, t['erreicht'], 13, TINTE2))
    o.append(linie(x0, 420, x0 + 1.6 * sk, 420, TINTE, 1.2))
    return svg(1200, 460, ''.join(o), t['gebot_titel'])


# ---------- #22 Aufstockung ----------
V22 = {
    'de': {'pr_titel': 'Reihenfolge der Prüfung bei einer Aufstockung', 'k': ['Planungsrecht', 'Abstandsflächen', 'Gebäudeklasse,\nBrandschutz', 'Aufzug, Barriere-\nfreiheit, Stellplätze', 'Tragwerk\n(Fachplanung)'],
           'z': ['B-Plan, § 34 Abs. 3a, Bau-Turbo', 'Landesregel, Erleichterungen', '13 m: GK 4 oder GK 5', 'Landesrecht, Ausnahmen', 'Bestandsaufnahme'],
           'sch_titel': 'Bestand, eine und zwei Geschosse mehr (Annahmen)', 'var': ['Bestand IV', '+1 Geschoss', '+2 Geschosse'], 'fok': 'oberstes Aufenthaltsgeschoss', 'gk': '13 m: Grenze GK 4 / GK 5',
           'abst_titel': 'Abstandsfläche nach Aufstockung je Land (Annahmen)', 'laender': ['MBO-Grundregel', 'Baden-Württemberg', 'Berlin'], 'p1': '+1 Geschoss', 'p2': '+2 Geschosse', 'unb': 'unbeachtlich', 'bestand': 'Bestand 5,00 m'},
    'en': {'pr_titel': 'Order of checks for a rooftop extension', 'k': ['Planning law', 'Setbacks', 'Building class,\nfire safety', 'Lift, accessibility,\nparking', 'Structure\n(engineer)'],
           'z': ['zoning plan, § 34(3a), Bau-Turbo', 'state rule, reliefs', '13 m: class 4 or 5', 'state law, exemptions', 'survey of existing'],
           'sch_titel': 'Existing, plus one and plus two storeys (assumptions)', 'var': ['existing, 4 storeys', '+1 storey', '+2 storeys'], 'fok': 'top habitable floor', 'gk': '13 m: class 4 / class 5 threshold',
           'abst_titel': 'Setback after the extension by state (assumptions)', 'laender': ['model code (MBO)', 'Baden-Württemberg', 'Berlin'], 'p1': '+1 storey', 'p2': '+2 storeys', 'unb': 'disregarded', 'bestand': 'existing 5.00 m'},
}


def aufst_reihenfolge(L):
    t = V22[L]
    o = [kopfzeile(1200, t['pr_titel'])]
    for i in range(5):
        x = 40 + i * 228
        letzt = i == 4
        o.append(rect(x, 120, 200, 110, '#fff', TINTE2 if letzt else TINTE, 1.6, 'rx="10"' + (' stroke-dasharray="6 4"' if letzt else '')))
        o.append(text(x + 14, 144, str(i + 1), 13, VIOLETT, 'start', 700, True))
        for j, zeile in enumerate(t['k'][i].split('\n')):
            o.append(text(x + 100, 172 + j * 20, zeile, 15, TINTE2 if letzt else TINTE, 'middle', 600))
        o.append(text(x + 100, 262, t['z'][i], 12, TINTE2, 'middle'))
        if i < 4:
            o.append(linie(x + 202, 175, x + 226, 175, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    return svg(1200, 300, ''.join(o), t['pr_titel'])


def aufst_schnitt(L):
    t = V22[L]
    o = [kopfzeile(1200, t['sch_titel'])]
    s, gy = 20, 500
    for k, (g, wand, fok, ab, gk) in enumerate(((4, 12.5, 9.5, 5.0, 4), (5, 15.5, 12.5, 6.2, 4), (6, 18.5, 15.5, 7.4, 5))):
        bx = 230 + k * 350
        o.append(text(bx, 96, t['var'][k], 15, TINTE, 'start', 700))
        o.append(linie(bx - 170, gy, bx + 170, gy, TINTE, 1.4))
        o.append(rect(bx, gy - 0.5 * s, 150, 0.5 * s, BESTAND, '#AABCB7', 1))
        for i in range(g):
            neu = i >= 4
            o.append(rect(bx, gy - 0.5 * s - (i + 1) * 3 * s, 150, 3 * s, FLIEDER_HELL if neu else BESTAND, VIOLETT if neu else '#AABCB7', 1.6 if neu else 1.1))
        o.append(f'<circle cx="{bx + 150}" cy="{gy - fok * s:.1f}" r="4.5" fill="{VIOLETT}"/>')
        o.append(text(bx + 160, gy - fok * s + 5, (f'{fok:.1f} m'.replace('.', ',') if L == 'de' else f'{fok:.1f} m'), 12, VIOLETT, 'start', 600, True))
        o.append(rect(bx - ab * s, gy, ab * s, 10, 'url(#schraffur)', FLIEDER, 1))
        o.append(text(bx - ab * s / 2, gy + 30, (f'{ab:.2f} m'.replace('.', ',') if L == 'de' else f'{ab:.2f} m'), 13, VIOLETT, 'middle', 600, True))
        o.append(text(bx + 75, gy + 30, f'GK {gk}', 13, TINTE, 'middle', 700, True))
    o.append(linie(40, gy - 13 * s, 1160, gy - 13 * s, TINTE2, 1, 'stroke-dasharray="6 5"') + text(1160, gy - 13 * s - 8, t['gk'], 12, TINTE2, 'end'))
    o.append(f'<circle cx="60" cy="{gy + 60}" r="4.5" fill="{VIOLETT}"/>' + text(72, gy + 65, t['fok'], 13, TINTE2))
    return svg(1200, 590, ''.join(o), t['sch_titel'])


def aufst_abstand(L):
    t = V22[L]
    o = [kopfzeile(1200, t['abst_titel'])]
    werte = [(6.2, 7.4), (5.0, 5.0), (None, 7.4)]
    basis, sk = 440, 40
    for k, (a, b) in enumerate(werte):
        x = 200 + k * 320
        for j, (v, f) in enumerate(((a, '#fff'), (b, FLIEDER_HELL))):
            xx = x + j * 100
            if v is None:
                o.append(rect(xx, basis - 20, 86, 20, 'none', TINTE2, 1.2, 'stroke-dasharray="4 3"') + text(xx + 43, basis - 30, t['unb'], 12, TINTE2, 'middle'))
                continue
            o.append(rect(xx, basis - v * sk, 86, v * sk, f, VIOLETT if j else TINTE, 1.8))
            o.append(text(xx + 43, basis - v * sk - 8, (f'{v:.2f}'.replace('.', ',') if L == 'de' else f'{v:.2f}') + ' m', 13, TINTE, 'middle', 600, True))
        o.append(text(x + 93, basis + 28, t['laender'][k], 15, TINTE, 'middle', 600))
    o.append(linie(160, basis - 5.0 * sk, 1100, basis - 5.0 * sk, TINTE2, 1.2, 'stroke-dasharray="8 5"') + text(1100, basis - 5.0 * sk - 8, t['bestand'], 12, TINTE2, 'end'))
    o.append(linie(160, basis, 1100, basis, TINTE, 1.6))
    o.append(rect(200, 90, 26, 16, '#fff', TINTE, 1.4) + text(234, 103, t['p1'], 13) + rect(400, 90, 26, 16, FLIEDER_HELL, VIOLETT, 1.4) + text(434, 103, t['p2'], 13))
    return svg(1200, 490, ''.join(o), t['abst_titel'])


def main_p3_c():
    for L in ('de', 'en'):
        schreibe(f'ankauf-ablauf-{L}.svg', ankauf_ablauf(L))
        schreibe(f'ankauf-ebenen-{L}.svg', ankauf_ebenen(L))
        schreibe(f'ankauf-gebot-{L}.svg', ankauf_gebot(L))
        schreibe(f'aufstockung-pruefung-{L}.svg', aufst_reihenfolge(L))
        schreibe(f'aufstockung-schnitt-{L}.svg', aufst_schnitt(L))
        schreibe(f'aufstockung-abstand-{L}.svg', aufst_abstand(L))
