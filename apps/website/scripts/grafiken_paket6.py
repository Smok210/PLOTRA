"""Zeichnungen für Paket 6 (Vergleiche #23–#25). Wird von grafiken.py aufgerufen."""
from grafiken import (FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, kopfzeile, linie, platte, poly, quader,
                      rect, schreibe, signal, svg, text, bemassung, MIX_A)


def titel_vergleich():
    """Fünf Karten nebeneinander, je eine Kategorie als Piktogramm; eine hervorgehoben."""
    o = []
    for i in range(5):
        x = 90 + i * 210
        hv = i == 4
        o.append(rect(x, 200, 180, 260, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE2, 1.8, 'rx="14"'))
        cx, cy = x + 90, 300
        if i == 0:
            o.append(rect(cx - 55, cy - 40, 110, 80, '#fff', TINTE, 1.6) + linie(cx - 10, cy - 40, cx - 10, cy + 40, TINTE, 1.2) + linie(cx - 55, cy, cx - 10, cy, TINTE, 1.2))
        elif i == 1:
            for k in range(6):
                for j in range(4):
                    if (k * 7 + j * 3) % 5:
                        o.append(rect(cx - 54 + k * 18, cy - 36 + j * 18, 16, 16, '#C9D1CE' if (k + j) % 3 else TINTE2, 'none', 0))
        elif i == 2:
            o.append(quader(0, 0, 8, 5, 6, 7, cx - 20, cy + 30))
        elif i == 3:
            for k in range(3):
                o.append(f'<circle cx="{cx - 40 + k * 40}" cy="{cy}" r="12" fill="#fff" stroke="{TINTE}" stroke-width="1.6"/>')
            o.append(linie(cx - 28, cy, cx - 12, cy, TINTE, 1.4) + linie(cx + 12, cy, cx + 28, cy, TINTE, 1.4))
        else:
            o.append(platte(cx - 65, cy - 35, MIX_A[:1], 130, 70))
        for k in range(3):
            o.append(rect(x + 24, 380 + k * 20, 132 - k * 30, 10, FLIEDER_HELL if hv else '#E3E7E6', 'none', 0, 'rx="4"'))
    o.append(signal(1030, 200))
    return svg(1200, 675, ''.join(o), 'Grundriss-Software im Vergleich: fünf Werkzeugkategorien nebeneinander', raster=True)


def titel_vs(variante):
    """Links ein abstraktes Werkzeug-Piktogramm, Mitte Vergleich, rechts Geschossplatte."""
    o = []
    o.append(rect(110, 170, 400, 330, '#fff', TINTE2, 1.6, 'rx="14"'))
    if variante == 'testfit':
        for r in range(4):
            for c in range(9):
                o.append(rect(150 + c * 36, 210 + r * 70, 30, 52, '#fff', TINTE2, 1.1))
        o.append(rect(150, 420, 320, 50, '#EAEEED', TINTE, 1.4))
    elif variante == 'forma':
        for k, r_ in enumerate((140, 105, 70, 35)):
            o.append(f'<circle cx="310" cy="335" r="{r_}" fill="{"#fff" if k % 2 else "#F1F3F2"}" stroke="{TINTE2}" stroke-width="1.2"/>')
        o.append(quader(0, 0, 5, 5, 8, 8, 290, 370))
    else:
        o.append(poly([(150, 230), (470, 210), (480, 470), (160, 480)], '#fff', TINTE2, 1.4, 'stroke-dasharray="8 4"'))
        o.append(quader(0, 0, 18, 7, 7, 8, 230, 400) + quader(0, 0, 7, 12, 10, 8, 380, 380))
    o.append(f'<circle cx="600" cy="335" r="38" fill="#fff" stroke="{VIOLETT}" stroke-width="2"/>')
    o.append(text(600, 344, 'vs.', 24, VIOLETT, 'middle', 700))
    o.append(rect(690, 170, 400, 330, FLIEDER_HELLST, VIOLETT, 1.8, 'rx="14"'))
    o.append(platte(720, 260, MIX_A[:2], 340, 150))
    o.append(signal(1090, 170))
    titel = {'testfit': 'PLOTRA vs. TestFit: Werkzeugvergleich schematisch',
             'forma': 'PLOTRA vs. Autodesk Forma: Werkzeugvergleich schematisch',
             'hektar': 'PLOTRA vs. Hektar: Werkzeugvergleich schematisch'}[variante]
    return svg(1200, 675, ''.join(o), titel, raster=True)


def titel_machbarkeit_software():
    """Ablaufleiste der Machbarkeitsstudie mit Werkzeug-Kacheln je Schritt."""
    o = []
    for i in range(5):
        x = 110 + i * 200
        o.append(f'<circle cx="{x + 60}" cy="230" r="22" fill="{FLIEDER_HELL if i == 2 else "#fff"}" stroke="{VIOLETT if i == 2 else TINTE}" stroke-width="1.8"/>')
        if i < 4:
            o.append(linie(x + 84, 230, x + 236, 230, TINTE2, 1.6, 'marker-end="url(#pfeil)"'))
        for k in range(3 if i != 2 else 2):
            o.append(rect(x + 10, 290 + k * 60, 100, 44, FLIEDER_HELLST if i == 2 else '#fff', VIOLETT if i == 2 else TINTE2, 1.3, 'rx="8"'))
    o.append(signal(1030, 208))
    return svg(1200, 675, ''.join(o), 'Software für Machbarkeitsstudien: Ablauf mit Werkzeugarten je Schritt', raster=True)


def main():
    schreibe('titel-software-vergleich.svg', titel_vergleich())
    for v in ('testfit', 'forma', 'hektar'):
        schreibe(f'titel-vs-{v}.svg', titel_vs(v))
    schreibe('titel-machbarkeit-software.svg', titel_machbarkeit_software())
    main_p6()
    main_p6_tf()
    main_p6_fo()
    main_p6_sv()


# ---------- #25 Machbarkeitsstudie Software (DE) ----------

SCHRITTE25 = ['Grundstück', 'Planungsrecht', 'Baukörper', 'Testentwurf', 'Wirtschaftlichkeit', 'Bewertung']


def ms_ablauf():
    o = [kopfzeile(1200, 'Machbarkeitsstudie: Arbeitsschritte und passende Werkzeugarten')]
    werkzeuge = [['Geoportal der Länder', 'BORIS'], ['Planportal / PDF', 'XPlanung'], ['Massing-SaaS'], ['CAD / BIM'], ['Tabellenkalkulation', 'Residualwert'], ['Bericht', 'Dienstleister']]
    for i, (s_, w) in enumerate(zip(SCHRITTE25, werkzeuge)):
        x = 30 + i * 192
        hv = i == 2
        o.append(rect(x, 100, 170, 64, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE, 1.8, 'rx="10"'))
        o.append(text(x + 85, 128, f'{i + 1}', 13, VIOLETT if hv else TINTE2, 'middle', 700, True) + text(x + 85, 150, s_, 15, TINTE, 'middle', 700))
        if i < 5:
            o.append(linie(x + 172, 132, x + 190, 132, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
        for k, e in enumerate(w):
            o.append(rect(x + 10, 190 + k * 40, 150, 30, '#fff', TINTE2, 1.1, 'rx="15"') + text(x + 85, 210 + k * 40, e, 12, TINTE, 'middle'))
    def datei(x, y, lab):
        return (poly([(x, y), (x + 22, y), (x + 30, y + 8), (x + 30, y + 36), (x, y + 36)], '#fff', TINTE, 1.3) + text(x + 40, y + 24, lab, 12, TINTE2))
    o.append(f'<path d="M115 280 C115 330 415 330 415 280" fill="none" stroke="{TINTE2}" stroke-width="1.2" stroke-dasharray="5 4" marker-end="url(#pfeil)"/>')
    o.append(datei(160, 330, 'Flurstück, Gelände, LoD2'))
    o.append(f'<path d="M430 280 C430 380 607 380 607 260" fill="none" stroke="{TINTE2}" stroke-width="1.2" stroke-dasharray="5 4" marker-end="url(#pfeil)"/>')
    o.append(datei(470, 390, 'DXF / 3DM / IFC'))
    o.append(f'<path d="M445 280 C445 470 799 470 799 300" fill="none" stroke="{TINTE2}" stroke-width="1.2" stroke-dasharray="5 4" marker-end="url(#pfeil)"/>')
    o.append(datei(640, 440, 'XLSX / CSV (BGF, WE, Stellplätze)'))
    return svg(1200, 520, ''.join(o), 'Machbarkeitsstudie Software je Arbeitsschritt')


def ms_matrix():
    o = [kopfzeile(1200, 'Abdeckung je Werkzeugart (schematisch, nicht je Produkt)')]
    zeilen = ['Geoportale / BORIS', 'Planportale / XPlanung', 'Massing-SaaS', 'CAD / BIM', 'Tabellenkalkulation', 'Dienstleister']
    # 2 voll, 1 teilweise, 0 keine
    belegung = [[2, 0, 0, 0, 1, 0], [0, 2, 0, 0, 0, 0], [1, 1, 2, 1, 1, 0], [0, 0, 1, 2, 0, 0], [0, 0, 0, 0, 2, 1], [1, 2, 1, 2, 1, 2]]
    x0, y0, dx, dy = 300, 130, 145, 66
    for j, s_ in enumerate(SCHRITTE25):
        o.append(text(x0 + j * dx, 110, s_, 14, TINTE, 'middle', 700))
    for i, z in enumerate(zeilen):
        y = y0 + i * dy
        o.append(linie(60, y + 33, x0 + 5 * dx + 60, y + 33, '#E3E7E6', 1) if i else '')
        o.append(text(60, y + 38, z, 14, TINTE, 'start', 600 if i == 2 else 400))
        for j, v in enumerate(belegung[i]):
            cx, cy = x0 + j * dx, y + 33
            if v == 2:
                o.append(f'<circle cx="{cx}" cy="{cy}" r="14" fill="{VIOLETT if i == 2 else TINTE}"/>')
            elif v == 1:
                o.append(f'<circle cx="{cx}" cy="{cy}" r="14" fill="#fff" stroke="{TINTE}" stroke-width="1.6"/><path d="M{cx} {cy - 14} A14 14 0 0 0 {cx} {cy + 14} Z" fill="{TINTE}"/>')
            else:
                o.append(f'<circle cx="{cx}" cy="{cy}" r="14" fill="#fff" stroke="{TINTE2}" stroke-width="1.2"/>')
    ly = 545
    o.append(f'<circle cx="70" cy="{ly}" r="9" fill="{TINTE}"/>' + text(88, ly + 5, 'voll', 13, TINTE2))
    o.append(f'<circle cx="170" cy="{ly}" r="9" fill="#fff" stroke="{TINTE}" stroke-width="1.4"/><path d="M170 {ly - 9} A9 9 0 0 0 170 {ly + 9} Z" fill="{TINTE}"/>' + text(188, ly + 5, 'teilweise', 13, TINTE2))
    o.append(f'<circle cx="300" cy="{ly}" r="9" fill="#fff" stroke="{TINTE2}" stroke-width="1.2"/>' + text(318, ly + 5, 'keine', 13, TINTE2))
    return svg(1200, 580, ''.join(o), 'Abdeckungsmatrix Machbarkeitsstudie Software')


# ---------- #24c Hektar (DE/EN) ----------
HK = {
    'de': {'e_titel': 'Abdeckung nach Planungsebene (Stand 11/2026)', 'ebenen': ['1 Grundstück und Umgebung', '2 Baukörper und Kennzahlen', '3 Geschoss (Wohnungsverteilung)', '4 Wohnung (Kern, Trennwände, Räume)'],
           'sp': ['Hektar (laut Website)', 'PLOTRA'], 'na': 'nicht öffentlich angegeben', 'schem': 'schematisch, ab Pro', 'fuss': 'Umweltanalysen (Sonne, Lärm, Hochwasser): Schwerpunkt von Hektar',
           'b_titel': 'Entscheidungshilfe: Hektar oder PLOTRA?', 'start': 'Wo liegt das Grundstück?', 'nord': 'Schweden, Norwegen, Dänemark, Niederlande', 'de': 'Deutschland',
           'hk': 'Hektar (laut Website)', 'master': 'Masterplan mit vielen Flurstücken?', 'hkpruef': 'Hektar prüfen, deutsche Regeln selbst nachweisen',
           'wohn': 'Wohnungen oder Abstandsflächen wandweise nötig?', 'beide': 'Beide testen', 'ja': 'ja', 'nein': 'nein',
           'band': 'Festsetzungen des Bebauungsplans prüft heute keines der beiden Werkzeuge automatisch.'},
    'en': {'e_titel': 'Coverage by planning level (as of 11/2026)', 'ebenen': ['1 Site and context', '2 Massing and metrics', '3 Floor (distribution of units)', '4 Unit (core, party walls, rooms)'],
           'sp': ['Hektar (per its website)', 'PLOTRA'], 'na': 'not stated publicly', 'schem': 'schematic, Pro plan', 'fuss': "Environmental analysis (sun, noise, flood): Hektar's focus",
           'b_titel': 'Decision guide: Hektar or PLOTRA?', 'start': 'Where is the site?', 'nord': 'Sweden, Norway, Denmark, Netherlands', 'de': 'Germany',
           'hk': 'Hektar (per its website)', 'master': 'Master plan with many parcels?', 'hkpruef': 'Consider Hektar, verify German rules yourself',
           'wohn': 'Need units on the floor plate or setbacks wall by wall?', 'beide': 'Test both', 'ja': 'yes', 'nein': 'no',
           'band': 'Neither tool checks zoning plan provisions automatically today.'},
}


def hk_ebenen(L):
    t = HK[L]
    o = [kopfzeile(1200, t['e_titel'])]
    for j, s_ in enumerate(t['sp']):
        o.append(text(560 + j * 320, 110, s_, 15, VIOLETT if j else TINTE, 'middle', 700))
    for i, e in enumerate(t['ebenen']):
        y = 130 + i * 80
        o.append(text(60, y + 36, e, 15, TINTE, 'start', 600))
        for j in range(2):
            x = 420 + j * 320
            if j == 0 and i == 3:
                o.append(rect(x, y, 280, 56, '#fff', TINTE2, 1.2, 'rx="6" stroke-dasharray="6 4"') + text(x + 140, y + 34, t['na'], 13, TINTE2, 'middle'))
            elif j == 1 and i == 3:
                o.append(rect(x, y, 280, 56, 'url(#schraffur)', VIOLETT, 1.6, 'rx="6"') + rect(x + 50, y + 16, 180, 24, '#fff', 'none', 0, 'rx="4"') + text(x + 140, y + 33, t['schem'], 13, TINTE, 'middle', 600))
            else:
                o.append(rect(x, y, 280, 56, FLIEDER_HELLST if j else '#EAEEED', VIOLETT if j else TINTE, 1.6, 'rx="6"'))
    o.append(linie(60, 470, 1140, 470, '#E3E7E6', 1) + text(60, 495, t['fuss'], 13, TINTE2))
    return svg(1200, 520, ''.join(o), t['e_titel'])


def hk_baum(L):
    t = HK[L]
    o = [kopfzeile(1200, t['b_titel'])]
    def k(cx, y, w, s_, art='frage'):
        f, st = {'frage': ('#fff', TINTE), 'hk': ('#EAEEED', TINTE), 'pl': (FLIEDER_HELLST, VIOLETT), 'neutral': ('#fff', TINTE2)}[art]
        return rect(cx - w / 2, y, w, 54, f, st, 1.6, 'rx="10"') + text(cx, y + 32, s_, 14, TINTE, 'middle', 700 if art != 'neutral' else 500)
    def p(x1, y1, x2, y2, lab=''):
        r = f'<path d="M{x1} {y1} L{x1} {(y1 + y2) / 2} L{x2} {(y1 + y2) / 2} L{x2} {y2}" fill="none" stroke="{TINTE2}" stroke-width="1.4" marker-end="url(#pfeil)"/>'
        if lab:
            r += text((x1 + x2) / 2 + (8 if x2 >= x1 else -8), (y1 + y2) / 2 - 6, lab, 12, TINTE2, 'start' if x2 >= x1 else 'end')
        return r
    o.append(k(600, 80, 320, t['start']))
    o.append(p(600, 134, 260, 196, t['nord']) + k(260, 198, 300, t['hk'], 'hk'))
    o.append(p(600, 134, 820, 196, t['de']) + k(820, 198, 380, t['master']))
    o.append(p(820, 252, 560, 316, t['ja']) + k(560, 318, 420, t['hkpruef'], 'neutral'))
    o.append(p(820, 252, 950, 316, t['nein']) + k(950, 318, 400, t['wohn']))
    o.append(p(950, 372, 820, 436, t['ja']) + k(820, 438, 200, 'PLOTRA', 'pl'))
    o.append(p(950, 372, 1080, 436, t['nein']) + k(1080, 438, 200, t['beide'], 'neutral'))
    o.append(rect(40, 520, 1120, 44, 'url(#punkte)', TINTE, 1.2, 'rx="8"') + rect(200, 528, 800, 28, '#fff', 'none', 0, 'rx="4"') + text(600, 547, t['band'], 14, TINTE, 'middle', 600))
    return svg(1200, 590, ''.join(o), t['b_titel'])


def main_p6():
    schreibe('ms-software-ablauf-de.svg', ms_ablauf())
    schreibe('ms-software-matrix-de.svg', ms_matrix())
    for L in ('de', 'en'):
        schreibe(f'hektar-ebenen-{L}.svg', hk_ebenen(L))
        schreibe(f'hektar-entscheidung-{L}.svg', hk_baum(L))


# ---------- #24a TestFit (DE/EN) ----------
TF = {
    'de': {'a_titel': 'Abdeckung nach Planungsphase (schematisch)', 'phasen': ['Grundstück, Daten', 'Baukörper', 'Parken', 'Regelprüfung', 'Wohnungen, Geschoss', 'Wirtschaftlichkeit', 'Übergabe CAD/BIM'],
           'zeilen': ['TestFit (laut testfit.io, 11/2026)', 'PLOTRA'],
           'tf': [(2, 'Parzelle, Gelände, US-Daten'), (2, ''), (2, 'oberirdisch, Parkhaus'), (1, 'Zoning-Profil'), (2, 'Typen, Mix'), (2, 'Pro-Forma-Add-on'), (2, 'Revit-Add-in, DXF, SKP')],
           'pl': [(2, 'Adresse, Gelände, Umgebung'), (2, ''), (2, 'Schlüssel: TG, Parkhaus'), (1, 'MBO wandweise, 22 m'), (1, 'schematisch, Pro'), (0, ''), (1, 'DXF, 3DM, OBJ')],
           'leg': ['abgedeckt', 'teilweise', 'nicht / nicht öffentlich angegeben'],
           'f_titel': 'Ablauf vom Grundstück bis zum Export (schematisch)',
           'tf_s': ['Parzelle + Datenebenen', 'Zoning-Profil, Vorgaben', 'Generatives Design', 'Varianten vergleichen', 'PDF, Revit, DXF, SKP, CSV'],
           'pl_s': ['Adresse oder Flurstück', 'Baukörper zu Ziel-GFZ', 'Kennzahlen, Abstandsflächen', 'Wohnungen, Geschoss (Pro)', 'PDF, DXF, 3DM, XLSX, CSV'],
           'hinweis': 'keine Länderregelsätze, kein Abgleich mit dem B-Plan'},
    'en': {'a_titel': 'Coverage by planning phase (schematic)', 'phasen': ['Site & data', 'Massing', 'Parking', 'Rule check', 'Units & floor plate', 'Financials', 'CAD/BIM handoff'],
           'zeilen': ['TestFit (per testfit.io, 11/2026)', 'PLOTRA'],
           'tf': [(2, 'parcel, terrain, US data'), (2, ''), (2, 'surface + structured'), (1, 'zoning profile'), (2, 'unit types, mix'), (2, 'Pro Forma add-on'), (2, 'Revit add-in, DXF, SKP')],
           'pl': [(2, 'address, terrain, context'), (2, ''), (2, 'ratio: underground, garage'), (1, 'MBO per wall, 22 m'), (1, 'schematic, Pro'), (0, ''), (1, 'DXF, 3DM, OBJ')],
           'leg': ['covered', 'partly', 'not covered / not stated'],
           'f_titel': 'Workflow from site to export (schematic)',
           'tf_s': ['parcel + data layers', 'zoning profile, presets', 'generative design', 'compare schemes', 'PDF, Revit, DXF, SKP, CSV'],
           'pl_s': ['address or parcel', 'massing to target FAR', 'metrics, setbacks', 'units, floor plate (Pro)', 'PDF, DXF, 3DM, XLSX, CSV'],
           'hinweis': 'no state rule sets, no zoning plan check'},
}


def zelle(x, y, w, h, stufe, lab, pl):
    st = VIOLETT if pl else TINTE
    if stufe == 2:
        r = rect(x, y, w, h, FLIEDER_HELLST if pl else '#EAEEED', st, 1.6, 'rx="8"')
    elif stufe == 1:
        r = rect(x, y, w, h, 'url(#schraffur)', st, 1.6, 'rx="8"')
    else:
        r = rect(x, y, w, h, '#fff', TINTE2, 1.2, 'rx="8" stroke-dasharray="5 4"')
    if lab:
        r += rect(x + 6, y + h / 2 - 11, w - 12, 22, '#fff', 'none', 0, 'rx="4"') if stufe == 1 else ''
        r += text(x + w / 2, y + h / 2 + 4, lab, 11, TINTE, 'middle')
    return r


def tf_abdeckung(L):
    t = TF[L]
    o = [kopfzeile(1200, t['a_titel'])]
    x0, w = 200, 138
    for j, p in enumerate(t['phasen']):
        o.append(text(x0 + j * (w + 6) + w / 2, 115, p, 12, TINTE, 'middle', 700))
    for i, (z, daten) in enumerate(zip(t['zeilen'], (t['tf'], t['pl']))):
        y = 140 + i * 120
        o.append(text(40, y + 30, z.split(' (')[0], 15, VIOLETT if i else TINTE, 'start', 700))
        if '(' in z:
            o.append(text(40, y + 50, '(' + z.split(' (')[1], 11, TINTE2))
        for j, (stufe, lab) in enumerate(daten):
            o.append(zelle(x0 + j * (w + 6), y, w, 80, stufe, lab, i == 1))
    ly = 420
    for k, lab in enumerate(t['leg']):
        o.append(zelle(40 + k * 260, ly, 40, 22, 2 - k, '', False) + text(90 + k * 260, ly + 16, lab, 13, TINTE2))
    return svg(1200, 470, ''.join(o), t['a_titel'])


def tf_ablauf(L):
    t = TF[L]
    o = [kopfzeile(1200, t['f_titel'])]
    for i, (lane, schritte) in enumerate((('TestFit', t['tf_s']), ('PLOTRA', t['pl_s']))):
        y = 120 + i * 170
        o.append(text(40, y + 40, lane, 16, VIOLETT if i else TINTE, 'start', 700))
        for j, s_ in enumerate(schritte):
            x = 170 + j * 205
            o.append(rect(x, y, 185, 70, FLIEDER_HELLST if i else '#fff', VIOLETT if i else TINTE, 1.6, 'rx="10"') + text(x + 92, y + 40, s_, 12, TINTE, 'middle', 600))
            if j < 4:
                o.append(linie(x + 187, y + 35, x + 203, y + 35, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(text(170 + 2 * 205 + 92, 290 + 98, t['hinweis'], 12, VIOLETT, 'middle', 600))
    return svg(1200, 420, ''.join(o), t['f_titel'])


def main_p6_tf():
    for L in ('de', 'en'):
        schreibe(f'testfit-abdeckung-{L}.svg', tf_abdeckung(L))
        schreibe(f'testfit-ablauf-{L}.svg', tf_ablauf(L))


# ---------- #24b Forma (DE/EN) ----------
FO = {
    'de': {'a_titel': 'Abdeckung nach Phase: Forma und PLOTRA (schematisch)', 'phasen': ['Grundstück, Umgebung', 'Volumenstudie', 'Geschoss, Wohnungen', 'Entwurf, BIM'],
           'fsd': 'Forma Site Design', 'fbd': 'Forma Building Design', 'revit': 'Revit', 'nativ': 'natives Revit-Modell', 'pl': 'PLOTRA', 'schem': 'schematisch, ab Pro',
           'export': 'Export DXF, 3DM, OBJ, XLSX', 'pf': 'Sonne, Tageslicht, Wind, Lärm, Mikroklima', 'pp': 'GRZ, GFZ, Abstandsflächen MBO, 22 m',
           'fuss': 'Angaben zu Forma laut autodesk.com, Stand November 2026',
           'l_titel': 'Abstandsflächen am Beispiel: zwei Riegel 25 × 12 m, IV, H = 12,0 m', 'ok': '12 m Abstand: zulässig', 'nok': '8 m Abstand: Überdeckung 1,60 m',
           'box': 'GRZ 0,30 · GFZ 1,20 · 0,4 H = 4,80 m'},
    'en': {'a_titel': 'Coverage by phase: Forma and PLOTRA (schematic)', 'phasen': ['Site and context', 'Massing study', 'Floor plate, units', 'Design, BIM'],
           'fsd': 'Forma Site Design', 'fbd': 'Forma Building Design', 'revit': 'Revit', 'nativ': 'native Revit model', 'pl': 'PLOTRA', 'schem': 'schematic, Pro plan',
           'export': 'export DXF, 3DM, OBJ, XLSX', 'pf': 'sun, daylight, wind, noise, microclimate', 'pp': 'GRZ, GFZ, MBO setbacks, 22 m',
           'fuss': 'Forma details per autodesk.com, as of November 2026',
           'l_titel': 'Setbacks by example: two bars 25 × 12 m, 4 storeys, H = 12.0 m', 'ok': '12 m apart: compliant', 'nok': '8 m apart: 1.60 m overlap',
           'box': 'GRZ 0.30 · GFZ 1.20 · 0.4 H = 4.80 m'},
}


def fo_phasen(L):
    t = FO[L]
    o = [kopfzeile(1200, t['a_titel'])]
    x0, w = 200, 240
    for j, p in enumerate(t['phasen']):
        o.append(rect(x0 + j * w + 5, 90, w - 10, 44, '#fff', TINTE, 1.4, 'rx="22"') + text(x0 + j * w + w / 2, 117, p, 14, TINTE, 'middle', 700))
    y = 165
    o.append(text(40, y + 26, 'Forma', 15, TINTE, 'start', 700))
    o.append(rect(x0 + 5, y, 2 * w - 10, 40, '#EAEEED', TINTE, 1.4, 'rx="8"') + text(x0 + w, y + 25, t['fsd'], 13, TINTE, 'middle', 600))
    o.append(rect(x0 + w + 5, y + 48, 2 * w - 10, 40, 'url(#schraffur)', TINTE, 1.4, 'rx="8"') + rect(x0 + 2 * w - 90, y + 57, 180, 22, '#fff', 'none', 0, 'rx="4"') + text(x0 + 2 * w, y + 73, t['fbd'], 13, TINTE, 'middle', 600))
    o.append(linie(x0 + 3 * w - 5, y + 68, x0 + 3 * w + 40, y + 68, TINTE, 1.4, 'marker-end="url(#pfeil)"') + rect(x0 + 3 * w + 44, y + 48, 150, 40, '#fff', TINTE, 1.4, 'rx="8"') + text(x0 + 3 * w + 119, y + 73, t['revit'], 13, TINTE, 'middle', 600))
    o.append(text(x0 + 3 * w + 119, y + 108, t['nativ'], 11, TINTE2, 'middle'))
    y = 310
    o.append(text(40, y + 26, t['pl'], 15, VIOLETT, 'start', 700))
    o.append(rect(x0 + 5, y, 2 * w - 10, 40, FLIEDER_HELLST, VIOLETT, 1.6, 'rx="8"'))
    o.append(rect(x0 + 2 * w + 5, y, w - 10, 40, 'url(#schraffur)', VIOLETT, 1.6, 'rx="8"') + rect(x0 + 2 * w + 30, y + 9, w - 60, 22, '#fff', 'none', 0, 'rx="4"') + text(x0 + 2.5 * w, y + 25, t['schem'], 12, TINTE, 'middle', 600))
    o.append(linie(x0 + 3 * w - 5, y + 20, x0 + 3 * w + 40, y + 20, VIOLETT, 1.4, 'marker-end="url(#pfeil)"') + text(x0 + 3 * w + 46, y + 25, t['export'], 12, TINTE, 'start', 600))
    o.append(linie(40, 380, 1160, 380, '#E3E7E6', 1))
    o.append(text(40, 405, 'Forma:', 12, TINTE, 'start', 700) + text(110, 405, t['pf'], 12, TINTE2))
    o.append(text(40, 428, 'PLOTRA:', 12, VIOLETT, 'start', 700) + text(110, 428, t['pp'], 12, TINTE2))
    o.append(text(1160, 470, t['fuss'], 11, TINTE2, 'end'))
    return svg(1200, 490, ''.join(o), t['a_titel'])


def fo_lageplan(L):
    t = FO[L]
    o = [kopfzeile(1200, t['l_titel'])]
    s = 8.5
    for k, (rand, abst, ok) in enumerate(((7, 12, True), (9, 8, False))):
        x0, y0 = 80 + k * 560, 110
        o.append(rect(x0, y0, 50 * s, 40 * s, '#fff', VIOLETT, 2, 'stroke-dasharray="8 4"'))
        for b in range(2):
            bx = x0 + (rand + b * (12 + abst)) * s
            by = y0 + 7.5 * s
            o.append(rect(bx - 4.8 * s, by - 4.8 * s, (12 + 9.6) * s, (25 + 9.6) * s, 'url(#schraffur)', FLIEDER, 0.8))
        for b in range(2):
            bx = x0 + (rand + b * (12 + abst)) * s
            by = y0 + 7.5 * s
            o.append(rect(bx, by, 12 * s, 25 * s, '#fff', TINTE, 2) + text(bx + 6 * s, by + 12.5 * s + 5, 'IV', 14, TINTE, 'middle', 700))
        if not ok:
            ox = x0 + (rand + 12 + abst - 4.8) * s
            o.append(rect(ox, y0 + 2.7 * s, 1.6 * s, 34.6 * s, FLIEDER_HELL, VIOLETT, 1.6))
            o.append(signal(ox + 0.8 * s, y0 + 2.7 * s - 6))
        o.append(bemassung(x0 + (rand + 12) * s, y0 + 40 * s + 22, x0 + (rand + 12 + abst) * s, y0 + 40 * s + 22, f'{abst} m', 13, 0))
        o.append(text(x0, y0 + 40 * s + 60, t['ok'] if ok else t['nok'], 15, TINTE if ok else VIOLETT, 'start', 700))
        if ok:
            cx = x0 + 50 * s - 20
            o.append(f'<circle cx="{cx}" cy="{y0 + 40 * s + 55}" r="13" fill="{FLIEDER_HELL}" stroke="{VIOLETT}" stroke-width="1.6"/><path d="M{cx - 6} {y0 + 40 * s + 55} l4 5 l8 -10" fill="none" stroke="{VIOLETT}" stroke-width="2"/>')
    o.append(text(600, 565, t['box'], 14, TINTE2, 'middle', 600, True))
    return svg(1200, 590, ''.join(o), t['l_titel'])


def main_p6_fo():
    for L in ('de', 'en'):
        schreibe(f'forma-phasen-{L}.svg', fo_phasen(L))
        schreibe(f'forma-lageplan-{L}.svg', fo_lageplan(L))


# ---------- #23 Software-Vergleich (DE/EN) ----------
SV = {
    'de': {'k_titel': 'Kategorien nach Detailebene und Maßhaltigkeit (schematisch)', 'x': ['Grundstück, Baukörper', 'Geschoss', 'Wohnung', 'Raum, Möbel'], 'xa': 'Detailebene →',
           'y': ['Bild, Skizze', 'maßstäblich', 'regelbasiert erzeugt/geprüft'], 'ya': 'Maßhaltigkeit →',
           'kat': ['1 Zeichenprogramme', '2 KI-Bildgeneratoren', '3 Test-Fit-SaaS', '4 BIM/CAD mit Skripting', '5 Regelbasierte Generatoren'],
           'fuss': 'Einordnung je Kategorie; einzelne Produkte können abweichen',
           'm_titel': 'Entscheidungshilfe nach Rolle (unsere Einschätzung)', 'rollen': ['Architekturbüro', 'Projektentwickler', 'Kommune, Stadtplanung'],
           'kurz': ['Zeichen-Apps', 'KI-Bild', 'Test-Fit-SaaS', 'BIM/CAD + Skript', 'Regelbasiert'],
           'fragen': ['Trägt der Entwurf, und kommt er sauber ins BIM?', 'Wie viele Wohnungen, wie schnell eine Antwort?', 'Was verträgt der Ort, wie viel Wohnraum entsteht?'],
           'leg': ['Kernwerkzeug', 'ergänzend', 'selten nützlich'],
           'c_titel': 'Werkzeugkette vom Grundstück bis zum BIM', 'stufen': ['Grundstück, Recht', 'Baukörper, Kennzahlen', 'Geschoss, Wohnungen', 'Raum, Möbel', 'Ausführung (BIM)'],
           'skript': 'BIM/CAD mit Skripting: jede Stufe möglich'},
    'en': {'k_titel': 'Categories by level of detail and dimensional accuracy (schematic)', 'x': ['Site, massing', 'Floor plate', 'Apartment', 'Room, furniture'], 'xa': 'Level of detail →',
           'y': ['Image, sketch', 'Drawn to scale', 'Generated/checked by rules'], 'ya': 'Dimensional accuracy →',
           'kat': ['1 Drawing apps', '2 AI image generators', '3 Test-fit SaaS', '4 BIM/CAD with scripting', '5 Rule-based generators'],
           'fuss': 'Placement by category; individual products may differ',
           'm_titel': 'Which category fits your role (our assessment)', 'rollen': ['Architecture practice', 'Developer', 'Municipality, planning'],
           'kurz': ['Drawing apps', 'AI image', 'Test-fit SaaS', 'BIM/CAD + script', 'Rule-based'],
           'fragen': ['Does the design work, and does it get cleanly into BIM?', 'How many units, how fast an answer?', 'What can the place take, how much housing results?'],
           'leg': ['core tool', 'supporting', 'rarely useful'],
           'c_titel': 'Tool chain from site to BIM', 'stufen': ['Site, regulations', 'Massing, metrics', 'Floor plate, units', 'Room, furniture', 'Construction (BIM)'],
           'skript': 'BIM/CAD with scripting: any stage possible'},
}


def sv_karte(L):
    t = SV[L]
    o = [kopfzeile(1200, t['k_titel'])]
    x0, y0, W, H = 260, 470, 880, 360   # Achsenursprung unten links
    o.append(linie(x0, y0, x0 + W, y0, TINTE, 1.4, 'marker-end="url(#pfeil)"') + linie(x0, y0, x0, y0 - H, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    for i, lab in enumerate(t['x']):
        o.append(text(x0 + 110 + i * 220, y0 + 26, lab, 13, TINTE2, 'middle'))
    o.append(text(x0 + W, y0 + 50, t['xa'], 13, TINTE, 'end', 700))
    for i, lab in enumerate(t['y']):
        o.append(text(x0 - 14, y0 - 60 - i * 120, lab, 13, TINTE2, 'end'))
    o.append(text(x0 - 14, y0 - H - 6, t['ya'], 13, TINTE, 'end', 700))
    def feld(x1, x2, y1, y2, lab, art, lx=None):
        fill, st, extra = {'n': ('#fff', TINTE, ''), 'd': ('#fff', TINTE2, 'stroke-dasharray="7 4"'), 'h': (FLIEDER_HELLST, VIOLETT, ''), 'b': ('url(#schraffur)', TINTE2, '')}[art]
        r = rect(x0 + x1 * 220, y0 - y2 * 120, (x2 - x1) * 220, (y2 - y1) * 120, fill, st, 1.6, f'rx="16" {extra}')
        cx, cy = x0 + ((x1 + x2) / 2 if lx is None else lx) * 220, y0 - (y1 + y2) / 2 * 120
        if art == 'b':
            r += rect(cx - 120, cy - 14, 240, 26, '#fff', 'none', 0, 'rx="4"')
        return r + text(cx, cy + 5, lab, 14, TINTE, 'middle', 700)
    o.append(feld(0.05, 3.95, 1.1, 2.15, t['kat'][3], 'b', 1.05))
    o.append(feld(2.1, 3.9, 0.08, 0.92, t['kat'][1], 'd'))
    o.append(feld(2.3, 3.95, 1.2, 1.9, t['kat'][0], 'n'))
    o.append(feld(0.05, 1.6, 2.25, 2.95, t['kat'][2], 'n'))
    o.append(feld(1.2, 2.9, 2.25, 2.95, t['kat'][4], 'h'))
    o.append(text(1140, 540, t['fuss'], 12, TINTE2, 'end'))
    return svg(1200, 560, ''.join(o), t['k_titel'])


def sv_matrix(L):
    t = SV[L]
    o = [kopfzeile(1200, t['m_titel'])]
    werte = [[0, 1, 1, 2, 1], [1, 0, 2, 0, 1], [0, 0, 2, 1, 0]]
    x0 = 420
    for j, k in enumerate(t['kurz']):
        o.append(text(x0 + j * 160, 105, k, 13, TINTE, 'middle', 700))
    for i, r_ in enumerate(t['rollen']):
        y = 150 + i * 105
        o.append(text(40, y + 6, r_, 15, TINTE, 'start', 700) + text(40, y + 30, t['fragen'][i], 12, TINTE2))
        for j, v in enumerate(werte[i]):
            cx = x0 + j * 160
            if v == 2:
                o.append(f'<circle cx="{cx}" cy="{y}" r="15" fill="{TINTE}"/>')
            elif v == 1:
                o.append(f'<circle cx="{cx}" cy="{y}" r="15" fill="#fff" stroke="{TINTE}" stroke-width="1.6"/><path d="M{cx} {y - 15} A15 15 0 0 0 {cx} {y + 15} Z" fill="{TINTE}"/>')
            else:
                o.append(f'<circle cx="{cx}" cy="{y}" r="15" fill="#fff" stroke="{TINTE2}" stroke-width="1.2"/>')
        if i < 2:
            o.append(linie(40, y + 55, 1160, y + 55, '#E3E7E6', 1))
    ly = 470
    for k, lab in enumerate(t['leg']):
        cx = 60 + k * 200
        f = {0: f'<circle cx="{cx}" cy="{ly}" r="9" fill="{TINTE}"/>', 1: f'<circle cx="{cx}" cy="{ly}" r="9" fill="#fff" stroke="{TINTE}" stroke-width="1.4"/><path d="M{cx} {ly - 9} A9 9 0 0 0 {cx} {ly + 9} Z" fill="{TINTE}"/>', 2: f'<circle cx="{cx}" cy="{ly}" r="9" fill="#fff" stroke="{TINTE2}" stroke-width="1.2"/>'}[k]
        o.append(f + text(cx + 18, ly + 5, lab, 13, TINTE2))
    return svg(1200, 500, ''.join(o), t['m_titel'])


def sv_kette(L):
    t = SV[L]
    o = [kopfzeile(1200, t['c_titel'])]
    kat = t['kat']
    zuordnung = [[kat[2]], [kat[2], kat[4]], [kat[4]], [kat[0], kat[1]], []]
    formate = ['DXF', '3DM', 'XLSX', 'IFC']
    for i, s_ in enumerate(t['stufen']):
        x = 30 + i * 232
        o.append(poly([(x, 110), (x + 200, 110), (x + 222, 140), (x + 200, 170), (x, 170), (x + 22, 140)] if i else [(x, 110), (x + 200, 110), (x + 222, 140), (x + 200, 170), (x, 170)],
                      FLIEDER_HELLST if i in (1, 2) else '#fff', VIOLETT if i in (1, 2) else TINTE, 1.6))
        o.append(text(x + 111, 145, s_, 13, TINTE, 'middle', 700))
        for k, z in enumerate(zuordnung[i]):
            o.append(rect(x + 10, 200 + k * 40, 200, 30, '#fff', TINTE2, 1.1, 'rx="15"') + text(x + 110, 220 + k * 40, z[2:], 12, TINTE, 'middle'))
        if i < 4:
            fx = x + 205
            o.append(poly([(fx, 300), (fx + 20, 300), (fx + 28, 308), (fx + 28, 334), (fx, 334)], '#fff', TINTE, 1.2) + text(fx + 14, 352, formate[i], 11, TINTE2, 'middle', 600, True))
    o.append(rect(30, 380, 1150, 34, 'url(#punkte)', TINTE2, 1.1, 'rx="17"') + rect(380, 386, 440, 22, '#fff', 'none', 0, 'rx="4"') + text(600, 402, t['skript'], 13, TINTE, 'middle', 600))
    return svg(1200, 440, ''.join(o), t['c_titel'])


def main_p6_sv():
    for L in ('de', 'en'):
        schreibe(f'software-karte-{L}.svg', sv_karte(L))
        schreibe(f'software-rollen-{L}.svg', sv_matrix(L))
        schreibe(f'software-kette-{L}.svg', sv_kette(L))
