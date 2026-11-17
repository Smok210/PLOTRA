"""Zeichnungen für Paket 7 (Fallstudie #30, Entwurf). Neutrale Schemata ohne Projektzahlen. Wird von grafiken.py aufgerufen."""
from grafiken import (iso, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, kopfzeile, linie, poly, quader,
                      rect, schreibe, signal, svg, text, boden)


def titel_fallstudie():
    """Innenstadt-Block: Bestand ringsum, auf dem Grundstück drei Varianten nebeneinander als Miniaturen."""
    o = []
    s, ox, oy = 7, 600, 250
    for (x, y, w, d, h) in ((0, 0, 14, 10, 12), (16, 0, 12, 10, 15), (30, 0, 14, 10, 12), (46, 0, 12, 10, 15),
                            (0, 34, 14, 10, 15), (46, 34, 12, 10, 12), (0, 12, 8, 20, 12), (50, 12, 8, 20, 15)):
        o.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    o.append(boden([(10, 12), (48, 12), (48, 32), (10, 32)], s, ox, oy, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    o.append(quader(12, 14, 34, 6, 18, s, ox, oy) + quader(12, 24, 12, 7, 15, s, ox, oy) + quader(32, 24, 14, 7, 21, s, ox, oy, gewaehlt=True))
    sx, sy = iso(46, 24, 21, s, ox, oy)
    o.append(signal(sx, sy))
    return svg(1200, 675, ''.join(o), 'Fallstudie Machbarkeitsstudie: Varianten auf einem Innenstadtgrundstück zwischen Bestandsgebäuden', raster=True)


def main():
    schreibe('titel-fallstudie.svg', titel_fallstudie())
    main_p7()


FS = {
    'de': {'a_titel': 'Vorgehen in der Fallstudie (schematisch)', 'schritte': ['Grundstück', 'Randbedingungen', 'Baukörper', 'Prüfen', 'Kennzahlen', 'Grundrisse (Pro)', 'Export'],
           'pruef': 'MBO 0,4 H · 22 m', 'schleife': 'je Variante', 'aussen': 'außerhalb der Software: Festsetzungen · Stellplatzsatzung · Brandschutz · Barrierefreiheit · WoFlV · Kosten',
           'l_titel': 'Varianten A, B, C auf demselben Grundstück (schematisch, ohne Maße)', 'strasse': 'Straße', 'bestand': 'Bestand', 'konflikt': 'Überschneidung',
           'k_titel': 'Kennzahlen je Variante (Werte folgen)', 'kz': ['BGF', 'GFZ', 'Wohnungen', 'Stellplätze'], 'wert': '[Wert]', 'status': 'Abstandsflächen: [ok / nicht ok]'},
    'en': {'a_titel': 'Approach in the case study (schematic)', 'schritte': ['Site', 'Constraints', 'Massing', 'Check', 'Metrics', 'Floor plans (Pro)', 'Export'],
           'pruef': 'MBO 0.4 H · 22 m', 'schleife': 'per option', 'aussen': 'outside the software: zoning provisions · parking bylaw · fire safety · accessibility · WoFlV · costs',
           'l_titel': 'Options A, B, C on the same site (schematic, no dimensions)', 'strasse': 'Street', 'bestand': 'existing', 'konflikt': 'overlap',
           'k_titel': 'Metrics per option (values to follow)', 'kz': ['GFA', 'FAR (GFZ)', 'Units', 'Parking'], 'wert': '[value]', 'status': 'Setbacks: [ok / not ok]'},
}


def fs_ablauf(L):
    t = FS[L]
    o = [kopfzeile(1200, t['a_titel'])]
    for i, s_ in enumerate(t['schritte']):
        x = 30 + i * 166
        hv = i in (2, 3, 4)
        o.append(rect(x, 130, 148, 64, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE, 1.6, 'rx="10"') + text(x + 74, 167, s_, 14, TINTE, 'middle', 700))
        if i < 6:
            o.append(linie(x + 150, 162, x + 164, 162, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(text(30 + 3 * 166 + 74, 216, t['pruef'], 12, VIOLETT, 'middle', 600, True))
    o.append(f'<path d="M{30 + 4 * 166 + 74} 128 C{30 + 4 * 166 + 74} 80 {30 + 2 * 166 + 74} 80 {30 + 2 * 166 + 74} 126" fill="none" stroke="{VIOLETT}" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>')
    o.append(text(30 + 3 * 166 + 74, 82, t['schleife'], 13, VIOLETT, 'middle', 600))
    o.append(rect(30, 260, 1140, 44, '#ECEEED', TINTE2, 1.2, 'rx="8"') + text(600, 287, t['aussen'], 13, TINTE, 'middle', 500))
    return svg(1200, 330, ''.join(o), t['a_titel'])


def fs_lageplan(L):
    t = FS[L]
    o = [kopfzeile(1200, t['l_titel'])]
    formen = {
        'A': [(70, 70, 230, 60), (70, 170, 230, 60)],
        'B': [(70, 70, 230, 60), (70, 130, 60, 110)],
        'C': [(70, 70, 80, 80), (200, 70, 80, 80), (135, 170, 80, 80)],
    }
    for k, (n, teile) in enumerate(formen.items()):
        x0, y0 = 40 + k * 385, 130
        o.append(text(x0, y0 - 10, n, 18, TINTE, 'start', 700))
        o.append(rect(x0, y0 + 300, 360, 30, '#ECEEED', 'none', 0) + text(x0 + 180, y0 + 320, t['strasse'], 12, TINTE2, 'middle'))
        o.append(rect(x0, y0, 30, 300, '#ECEEED', TINTE2, 1) + rect(x0 + 330, y0, 30, 300, '#ECEEED', TINTE2, 1))
        o.append(rect(x0 + 40, y0 + 20, 280, 270, '#fff', VIOLETT, 2, 'stroke-dasharray="8 4"'))
        for (x, y, w, h) in teile:
            o.append(rect(x0 + x - 12, y0 + y - 12, w + 24, h + 24, 'url(#schraffur)', FLIEDER, 0.8))
        for (x, y, w, h) in teile:
            o.append(rect(x0 + x, y0 + y, w, h, '#fff', TINTE, 2))
        if n == 'C':
            o.append(rect(x0 + 138, y0 + 146, 74, 12, FLIEDER_HELL, VIOLETT, 1.6) + signal(x0 + 175, y0 + 146))
            o.append(text(x0 + 300, y0 + 280, t['konflikt'], 12, VIOLETT, 'end', 600))
        o.append(text(x0 + 15, y0 + 150, t['bestand'], 10, TINTE2, 'middle', 400, False, f'transform="rotate(-90 {x0 + 15} {y0 + 150})"'))
        o.append(f'<path d="M{x0 + 345} {y0 - 30} l0 -20 m-6 8 l6 -8 l6 8" fill="none" stroke="{TINTE}" stroke-width="1.4"/>' + text(x0 + 345, y0 - 54, 'N', 11, TINTE, 'middle', 700))
    return svg(1200, 490, ''.join(o), t['l_titel'])


def fs_kennzahlen(L):
    t = FS[L]
    o = [kopfzeile(1200, t['k_titel'])]
    hoehen = [0.7, 0.85, 0.6]
    for j, kz in enumerate(t['kz']):
        x0 = 40 + j * 290
        o.append(text(x0 + 120, 100, kz, 15, TINTE, 'middle', 700))
        o.append(linie(x0, 330, x0 + 250, 330, TINTE, 1.2))
        for i, n in enumerate('ABC'):
            h = 180 * hoehen[(i + j) % 3]
            x = x0 + 20 + i * 76
            o.append(rect(x, 330 - h, 56, h, FLIEDER_HELLST if n == 'B' else '#fff', VIOLETT if n == 'B' else TINTE, 1.4, 'stroke-dasharray="6 3"'))
            o.append(text(x + 28, 322 - h, t['wert'], 11, TINTE2, 'middle', 400, True) + text(x + 28, 352, n, 14, TINTE, 'middle', 700))
    o.append(text(600, 400, t['status'], 14, TINTE2, 'middle', 600))
    return svg(1200, 430, ''.join(o), t['k_titel'])


def main_p7():
    for L in ('de', 'en'):
        schreibe(f'fallstudie-ablauf-{L}.svg', fs_ablauf(L))
        schreibe(f'fallstudie-lageplan-{L}.svg', fs_lageplan(L))
        schreibe(f'fallstudie-kennzahlen-{L}.svg', fs_kennzahlen(L))
