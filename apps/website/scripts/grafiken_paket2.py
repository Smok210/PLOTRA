"""Zeichnungen für Paket 2 (Artikel #14, #16, #17, #19, #21). Wird von grafiken.py aufgerufen."""
from grafiken import (BESTAND, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, boden, iso, linie, poly, quader,
                      rect, schreibe, signal, svg)


# ---------- Titelbilder (ohne Text) ----------

def titel_stellplaetze():
    """Tiefgarage im Schnitt-Isometrie-Mix: Gebäude oben, Garage mit Stellplatzraster darunter, Rampe."""
    s, ox, oy = 9, 560, 200
    o = []
    # Garagenfläche (unterirdisch) als Boden mit Raster
    o.append(boden([(0, 0), (48, 0), (48, 32), (0, 32)], s, ox, oy + 60, FLIEDER_HELLST, VIOLETT, 1.6, 'stroke-dasharray="8 4"'))
    for i in range(1, 19):
        a, b = iso(i * 2.5, 0, 0, s, ox, oy + 60), iso(i * 2.5, 5, 0, s, ox, oy + 60)
        c, d = iso(i * 2.5, 27, 0, s, ox, oy + 60), iso(i * 2.5, 32, 0, s, ox, oy + 60)
        o.append(linie(a[0], a[1], b[0], b[1], VIOLETT, 0.8) + linie(c[0], c[1], d[0], d[1], VIOLETT, 0.8))
    # Rampe
    o.append(poly([iso(48, 12, 0, s, ox, oy + 60), iso(60, 12, 6.7, s, ox, oy + 60), iso(60, 18, 6.7, s, ox, oy + 60), iso(48, 18, 0, s, ox, oy + 60)], '#fff', TINTE, 1.4))
    # Gebäude darüber
    o.append(quader(4, 8, 40, 14, 12, s, ox, oy))
    x, y = iso(48, 15, 0, s, ox, oy + 60)
    o.append(signal(x, y))
    return svg(1200, 675, ''.join(o), 'Stellplatzsatzung: Wohngebäude mit Tiefgarage, Stellplatzraster und Rampe', raster=True)


def titel_bau_turbo():
    s, ox, oy = 10, 600, 300
    o = [quader(-22, 0, 12, 14, 12, s, ox, oy, bestand=True), quader(30, 2, 12, 14, 12, s, ox, oy, bestand=True)]
    o.append(quader(0, 0, 24, 14, 12, s, ox, oy))
    # zusätzliches Geschoss (Abweichung) violett
    P = lambda a, b, c: iso(a, b, c, s, ox, oy)
    o.append(poly([P(0, 14, 12), P(24, 14, 12), P(24, 14, 15), P(0, 14, 15)], FLIEDER_HELL, VIOLETT, 1.6))
    o.append(poly([P(24, 0, 12), P(24, 14, 12), P(24, 14, 15), P(24, 0, 15)], '#FFDED1', VIOLETT, 1.6))
    o.append(poly([P(0, 0, 15), P(24, 0, 15), P(24, 14, 15), P(0, 14, 15)], FLIEDER_HELLST, VIOLETT, 1.6))
    x, y = P(24, 0, 15)
    o.append(signal(x + 14, y - 8))
    return svg(1200, 675, ''.join(o), 'Bau-Turbo: Wohngebäude mit einem zusätzlichen Geschoss als Abweichung vom Bebauungsplan', raster=True)


def titel_regelwerk():
    """Drei gestapelte Ebenen: Bund, Land, Gemeinde, darauf ein Baukörper."""
    s, ox, oy = 8, 600, 40
    o = []
    for i, (z, fill, st) in enumerate([(0, '#fff', TINTE2), (9, FLIEDER_HELLST, VIOLETT), (18, '#fff', TINTE)]):
        o.append(boden([(0, 0), (56, 0), (56, 40), (0, 40)], s, ox, oy + 230 - z * s * 1.2, fill, st, 1.6))
    o.append(quader(18, 12, 20, 14, 9, s, ox, oy + 230 - 18 * s * 1.2))
    return svg(1200, 675, ''.join(o), 'Deutsches Baurecht in Ebenen: Bundesrecht, Landesbauordnung und Gemeinde, darauf ein Baukörper', raster=True)


def titel_kosten():
    """Zeitbalken: klassische Studie (lang) und softwaregestützt (kürzer), dazu kleine Baukörper."""
    o = []
    x0, y0 = 200, 220
    for i, (laenge, fill) in enumerate(((760, '#fff'), (430, FLIEDER_HELLST))):
        y = y0 + i * 120
        o.append(rect(x0, y, laenge, 70, fill, VIOLETT if i else TINTE, 2, 'rx="8"'))
        for j in range(1, 6 if i == 0 else 4):
            xx = x0 + j * laenge / (6 if i == 0 else 4)
            o.append(linie(xx, y + 10, xx, y + 60, TINTE2, 1, 'stroke-dasharray="4 4"'))
    o.append(signal(x0 + 430, y0 + 120))
    o.append(rect(x0, y0 + 260, 120, 60, '#fff', TINTE, 1.6) + rect(x0 + 140, y0 + 250, 80, 70, FLIEDER_HELLST, VIOLETT, 1.6) + rect(x0 + 240, y0 + 270, 160, 50, '#fff', TINTE, 1.6))
    return svg(1200, 675, ''.join(o), 'Machbarkeitsstudie Kosten: Aufwand einer klassischen und einer softwaregestützten Studie im Vergleich', raster=True)


def titel_residualwert():
    """Wasserfall: Erlös, minus Kostenblöcke, Rest = Grundstückswert (violett)."""
    o = []
    basis, s = 560, 0.38
    werte = [('erl', 1000, None), ('k1', -520, None), ('k2', -120, None), ('k3', -90, None), ('k4', -110, None), ('rest', 160, 'rest')]
    x, stand = 170, 0
    for i, (n, v, art) in enumerate(werte):
        if i == 0:
            o.append(rect(x, basis - v * s, 110, v * s, '#fff', TINTE, 2))
            stand = v
        elif art == 'rest':
            o.append(rect(x, basis - stand * s, 110, stand * s, FLIEDER_HELL, VIOLETT, 2.4))
        else:
            o.append(rect(x, basis - stand * s, 110, -v * s, 'url(#schraffur-grau)', TINTE2, 1.4))
            stand += v
        if i < len(werte) - 1:
            o.append(linie(x + 110, basis - stand * s, x + 150, basis - stand * s, TINTE2, 1, 'stroke-dasharray="4 4"'))
        x += 150
    o.append(linie(140, basis, 1080, basis, TINTE, 1.6))
    o.append(signal(170 + 5 * 150 + 55, basis - stand * s - 20))
    return svg(1200, 675, ''.join(o), 'Residualwert: Erlös abzüglich Kostenblöcken ergibt den tragbaren Grundstückswert', raster=True)


def main():
    schreibe('titel-stellplaetze.svg', titel_stellplaetze())
    schreibe('titel-bau-turbo.svg', titel_bau_turbo())
    schreibe('titel-baurecht-ebenen.svg', titel_regelwerk())
    schreibe('titel-machbarkeitsstudie-kosten.svg', titel_kosten())
    schreibe('titel-residualwert.svg', titel_residualwert())
    main_kosten()


# ---------- #19 Machbarkeitsstudie Kosten ----------
from grafiken import kopfzeile, text  # noqa: E402

KT = {
    'de': {'titel': 'Kostentreiber einer Machbarkeitsstudie', 'lo': 'geringer Aufwand', 'hi': 'hoher Aufwand',
           'zeilen': [('Umfang', 'nur Flächen', 'mit Kosten, Erlösen, Risiken'), ('Varianten', 'eine bis zwei', 'fünf und mehr'),
                      ('Datenlage', 'digital vorhanden', 'beschaffen, nachzeichnen'), ('Planungsrecht', 'klarer B-Plan', '§ 34, Umgebung auswerten'),
                      ('Abstimmung', 'ein Termin', 'mehrere Runden'), ('Fachplaner', 'keine', 'Baugrund, Schall, Verkehr …')],
           'formel': 'Stunden × Stundensatz = Honorar'},
    'en': {'titel': 'Cost drivers of a feasibility study', 'lo': 'low effort', 'hi': 'high effort',
           'zeilen': [('Scope', 'areas only', 'cost, revenue, risk'), ('Options', 'one or two', 'five or more'),
                      ('Data', 'available digitally', 'request, redraw'), ('Regulations', 'clear binding plan', 'assess surroundings'),
                      ('Coordination', 'one meeting', 'several rounds'), ('Specialists', 'none', 'geotech, acoustics, traffic …')],
           'formel': 'hours × hourly rate = fee'},
}

AUFWAND = {
    'de': {'titel': 'Aufwandsmodell: Stunden je Arbeitsschritt (Annahmen, keine Marktwerte)', 'klassisch': 'klassisch', 'software': 'softwaregestützt',
           'schritte': ['Unterlagen', 'Planungsrecht', 'Modell', 'Varianten', 'Kennzahlen', 'Flächen, Mix', 'Abstimmung', 'Bericht'], 'gleich': 'unverändert'},
    'en': {'titel': 'Effort model: hours per task (assumptions, not market values)', 'klassisch': 'traditional', 'software': 'software-assisted',
           'schritte': ['Documents', 'Regulations', 'Model', 'Options', 'Metrics', 'Areas, mix', 'Meetings', 'Report'], 'gleich': 'unchanged'},
}
STUNDEN_K = [6, 6, 6, 16, 6, 6, 6, 8]
STUNDEN_S = [4, 6, 1, 4, 1, 3, 6, 6]


def kostentreiber(L):
    t = KT[L]
    o = [kopfzeile(1200, t['titel'])]
    x0, x1 = 300, 860
    o.append(text(x0, 95, t['lo'], 13, TINTE2, 'middle') + text(x1, 95, t['hi'], 13, TINTE2, 'middle'))
    pos = [0.35, 0.5, 0.25, 0.6, 0.45, 0.2]
    for i, ((name, lo, hi), p) in enumerate(zip(t['zeilen'], pos)):
        y = 130 + i * 68
        o.append(text(60, y + 5, name, 16, TINTE, 'start', 600))
        o.append(linie(x0, y, x1, y, '#DDE5E1', 4, 'stroke-linecap="round"'))
        o.append(linie(x0, y, x0 + (x1 - x0) * p, y, FLIEDER, 4, 'stroke-linecap="round"'))
        o.append(f'<circle cx="{x0 + (x1 - x0) * p:.1f}" cy="{y}" r="9" fill="#fff" stroke="{VIOLETT}" stroke-width="2.2"/>')
        o.append(text(x0, y + 26, lo, 12, TINTE2, 'start') + text(x1, y + 26, hi, 12, TINTE2, 'end'))
    o.append(f'<path d="M920 120 Q950 120 950 150 L950 290 Q950 310 970 310 Q950 310 950 330 L950 470 Q950 500 920 500" fill="none" stroke="{TINTE}" stroke-width="1.4"/>')
    o.append(text(990, 316, t['formel'], 16, VIOLETT, 'start', 600))
    return svg(1200, 560, ''.join(o), t['titel'])


def aufwand(L):
    t = AUFWAND[L]
    o = [kopfzeile(1200, t['titel'])]
    x0, sk = 230, 14
    for r, (name, werte) in enumerate(((t['klassisch'], STUNDEN_K), (t['software'], STUNDEN_S))):
        y = 120 + r * 130
        o.append(text(60, y + 32, name, 16, TINTE, 'start', 600))
        x = x0
        for i, h in enumerate(werte):
            gleich = STUNDEN_K[i] == STUNDEN_S[i]
            fill = 'url(#schraffur-grau)' if gleich else (FLIEDER_HELL if r else '#fff')
            o.append(rect(x, y, h * sk, 50, fill, VIOLETT if r else TINTE, 1.2))
            if h >= 3:
                o.append(text(x + h * sk / 2, y + 31, str(h), 13, TINTE, 'middle', 600, True))
            x += h * sk
        o.append(text(x + 14, y + 32, f'{sum(werte)} h', 18, VIOLETT if r else TINTE, 'start', 700, True))
    # Legende Schritte
    for i, s_ in enumerate(t['schritte']):
        y = 410 + (i // 4) * 30
        x = 60 + (i % 4) * 270
        o.append(text(x, y, f'{i + 1}  {s_}', 14, TINTE2))
    o.append(rect(60, 470, 32, 18, 'url(#schraffur-grau)', TINTE, 1.2) + text(104, 484, t['gleich'], 14))
    # Nummern über Segmenten der oberen Reihe
    x = x0
    for i, h in enumerate(STUNDEN_K):
        o.append(text(x + h * sk / 2, 112, str(i + 1), 11, TINTE2, 'middle', 400, True))
        x += h * sk
    return svg(1200, 520, ''.join(o), t['titel'])


def main_kosten():
    for L in ('de', 'en'):
        schreibe(f'kostentreiber-{L}.svg', kostentreiber(L))
        schreibe(f'aufwand-studie-{L}.svg', aufwand(L))
