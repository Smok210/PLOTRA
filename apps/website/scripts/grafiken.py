#!/usr/bin/env python3
"""
Zeichnungen für Blog und Glossar (SVG) im PLOTRA-Bildstil.

  python3 scripts/grafiken.py      → public/img/blog/*.svg

Regeln (Startseite, Konzept 86): weiße Fläche, Graphit-Tinte #22292B, geplante Gebäude weiß mit dunkler Kante,
Bestand hellgrau #EAEEED, Signal-Orange nur für Grundstücksgrenze, Auswahl und Prüfungen (z. B. Abstandsflächen),
sonst Petrol. Seit 12/2026 (Marke „Farbfeld“) ist das Signal Blau statt Orange, Schrift Funnel Sans. Seit 29.11.2026 Farben aus packages/marke: gewählte Baukörper Frost mit Graphitkante statt Orange,
Wohnungstypen in apt-1 … apt-4 (Blau wie in der App), kein Rasterhintergrund. Signal als Punkt mit Ring. Unterscheidung über Schraffuren und Helligkeit, nicht über weitere Farben.
Beschriftete Zeichnungen gibt es je Sprache (-de/-en), Titelbilder ohne Text für beide Sprachen.
"""
import math
import os
import re

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'img', 'blog')

TINTE = '#22292B'        # Graphit-Tinte der Startseite
TINTE2 = '#5F6669'      # graphite-75
LINIE = '#E8EAEA'
RASTER = '#E8EAEA'
GB_HELL = '#9FC4C6'      # petrol-50
GB = '#3E7C80'           # petrol-100
VIOLETT = '#2F6FD0'      # Signal (seit 12/2026 Blau statt Orange): Grundstücksgrenze, Auswahl, Prüfungen (Name bleibt für die Paket-Skripte)
FLIEDER = '#B0C9EB'
FLIEDER_HELL = '#D3E1F4'
FLIEDER_HELLST = '#EAF1FA'
BESTAND = '#EAEEED'
GELB = '#2F6FD0'
SCHRIFT = "'Funnel Sans', system-ui, -apple-system, 'Segoe UI', sans-serif"
MONO = "'Funnel Sans', system-ui, sans-serif"  # keine Mono-Schrift mehr (12/2026)


def esc(s):
    return str(s).replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')


DEFS = f'''<defs>
<pattern id="schraffur" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="{FLIEDER_HELLST}"/><line x1="0" y1="0" x2="0" y2="8" stroke="{FLIEDER}" stroke-width="1.4"/></pattern>
<pattern id="schraffur-grau" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="7" height="7" fill="#fff"/><line x1="0" y1="0" x2="0" y2="7" stroke="{TINTE2}" stroke-width="0.9"/></pattern>
<pattern id="punkte" width="9" height="9" patternUnits="userSpaceOnUse"><rect width="9" height="9" fill="#fff"/><circle cx="4.5" cy="4.5" r="1.1" fill="{TINTE2}"/></pattern>
<pattern id="raster" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="{RASTER}" stroke-width="1"/></pattern>
<marker id="pfeil" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 1L9 5L0 9" fill="none" stroke="{TINTE}" stroke-width="1.4"/></marker>
</defs>'''


def svg(w, h, inhalt, titel, raster=False):
    # Kein Rasterhintergrund mehr (29.11.2026, wie Startseite und Pläne); das Argument bleibt für die Paket-Skripte
    hg = f'<rect width="{w}" height="{h}" fill="#fff"/>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img">'
            f'<title>{esc(titel)}</title>{DEFS}{hg}{inhalt}</svg>\n')


def rect(x, y, w, h, fill='#fff', stroke=TINTE, sw=1.5, extra=''):
    return f'<rect x="{x:.1f}" y="{y:.1f}" width="{w:.1f}" height="{h:.1f}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" {extra}/>'


def poly(punkte, fill='#fff', stroke=TINTE, sw=1.5, extra=''):
    p = ' '.join(f'{x:.1f},{y:.1f}' for x, y in punkte)
    return f'<polygon points="{p}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round" {extra}/>'


def linie(x1, y1, x2, y2, stroke=TINTE, sw=1.2, extra=''):
    return f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}" {extra}/>'


def text(x, y, s, size=16, fill=TINTE, anchor='start', weight=400, mono=False, extra=''):
    fam = MONO if mono else SCHRIFT
    return f'<text x="{x:.1f}" y="{y:.1f}" font-family="{fam}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}" {extra}>{esc(s)}</text>'


def bemassung(x1, y1, x2, y2, label, size=14, versatz=0):
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    return (linie(x1, y1, x2, y2, extra='marker-start="url(#pfeil)" marker-end="url(#pfeil)"')
            + text(mx, my - 8 + versatz, label, size, anchor='middle', mono=True))


def signal(x, y):
    """Gelb nur als Punkt mit Ring."""
    return f'<circle cx="{x}" cy="{y}" r="9" fill="none" stroke="{TINTE}" stroke-width="1.2"/><circle cx="{x}" cy="{y}" r="4.5" fill="{GELB}"/>'


# Diese Bilder entstehen inzwischen aus echten App-Ergebnissen (app_*.py, app_lageplan.mjs) und dürfen von den
# alten Schemazeichnungen nicht überschrieben werden
APP_BILDER = re.compile(r'^(titel-.*|varianten-..|abstand-aufsicht-..|forma-lageplan-..|stellplatz-generator-..|plan-.*|tiefe-effizienz-..'
                        r'|flaechenarten-regelgeschoss-..|wohnung-barrierefrei-de|rettungswege-grundrisse-de|ki-pruefbeispiel-..)\.svg$')


def schreibe(name, inhalt):
    if APP_BILDER.match(name):
        return
    # Schrift in Signal-Orange ist auf Weiß zu hell: für <text> das dunkle Signal verwenden
    inhalt = re.sub(r'(<text[^>]*?fill=")' + VIOLETT + '"', lambda m: m.group(1) + '#C4502A"', inhalt)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
        f.write(inhalt)


# ---------- Isometrie ----------

C30, S30 = math.cos(math.radians(30)), math.sin(math.radians(30))


def iso(x, y, z, s, ox, oy):
    return (ox + (x - y) * C30 * s, oy + (x + y) * S30 * s - z * s)


def quader(x, y, w, d, h, s, ox, oy, bestand=False, gewaehlt=False):
    """Quader mit Dach (oben), Front- und Seitenfläche. Geplant weiß mit dunkler Kante, Bestand hellgrau."""
    P = lambda a, b, c: iso(a, b, c, s, ox, oy)
    if gewaehlt:
        oben, seite1, seite2, kante = '#F5F8F8', '#E1EBE9', '#BFCDC9', TINTE
    elif bestand:
        oben, seite1, seite2, kante = BESTAND, '#DFE5E3', '#D5DEDB', '#AABCB7'
    else:
        oben, seite1, seite2, kante = '#FFFFFF', '#EBF2F0', '#D7E4E1', TINTE
    teile = []
    teile.append(poly([P(x, y + d, 0), P(x + w, y + d, 0), P(x + w, y + d, h), P(x, y + d, h)], seite1, kante, 1.2))
    teile.append(poly([P(x + w, y, 0), P(x + w, y + d, 0), P(x + w, y + d, h), P(x + w, y, h)], seite2, kante, 1.2))
    teile.append(poly([P(x, y, h), P(x + w, y, h), P(x + w, y + d, h), P(x, y + d, h)], oben, kante, 1.2))
    # Geschosslinien
    if not bestand:
        for z in range(3, int(h), 3):
            teile.append(f'<polyline points="{P(x, y + d, z)[0]:.1f},{P(x, y + d, z)[1]:.1f} {P(x + w, y + d, z)[0]:.1f},{P(x + w, y + d, z)[1]:.1f} {P(x + w, y, z)[0]:.1f},{P(x + w, y, z)[1]:.1f}" fill="none" stroke="{kante}" stroke-width="0.6" opacity="0.55"/>')
    return ''.join(teile)


def boden(punkte, s, ox, oy, fill, stroke, sw=1.2, extra=''):
    return poly([iso(a, b, 0, s, ox, oy) for a, b in punkte], fill, stroke, sw, extra)


# =====================================================================
# Titelbilder (ohne Text, für DE und EN)
# =====================================================================

def titel_volumenstudie():
    s, ox, oy = 9.5, 600, 150
    t = []
    # Straße
    t.append(boden([(-10, 52), (70, 52), (70, 62), (-10, 62)], s, ox, oy, '#F6F7F7', 'none'))
    # Nachbarn (Bestand)
    for (x, y, w, d, h) in [(-14, -6, 10, 22, 12), (-14, 20, 10, 24, 9), (52, -8, 14, 16, 15), (52, 14, 12, 30, 12), (8, -22, 30, 12, 12)]:
        t.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    # Abstandsflächen (Prüfung, violett schraffiert) und Grundstück
    t.append(boden([(0, 0), (45, 0), (45, 44.5), (0, 44.5)], s, ox, oy, '#fff', 'none'))
    for (x, y, w, d) in [(4.8, 9.75, 12, 25), (26.4, 9.75, 12, 25)]:
        a = 4.8
        t.append(boden([(x - a, y - a), (x + w + a, y - a), (x + w + a, y + d + a), (x - a, y + d + a)], s, ox, oy, 'url(#schraffur)', FLIEDER, 0.8))
    t.append(boden([(0, 0), (45, 0), (45, 44.5), (0, 44.5)], s, ox, oy, 'none', VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    t.append(quader(4.8, 9.75, 12, 25, 12, s, ox, oy))
    t.append(quader(26.4, 9.75, 12, 25, 12, s, ox, oy, gewaehlt=True))
    x, y = iso(45, 0, 0, s, ox, oy)
    t.append(signal(x, y))
    return svg(1200, 675, ''.join(t), 'Volumenstudie: zwei Riegel mit Abstandsflächen auf einem Grundstück zwischen Bestandsgebäuden', raster=True)


def titel_abstand():
    s, ox, oy = 11, 560, 170
    t = []
    for (x, y, w, d, h) in [(-16, -4, 10, 20, 9), (40, -6, 12, 18, 12), (40, 20, 12, 18, 9)]:
        t.append(quader(x, y, w, d, h, s, ox, oy, bestand=True))
    t.append(boden([(0, 0), (34, 0), (34, 40), (0, 40)], s, ox, oy, '#fff', 'none'))
    x0, y0, w, d, h = 9, 11, 16, 18, 12
    a = 0.4 * h
    # Abstandsflächen je Wand
    for pts in ([(x0, y0 - a), (x0 + w, y0 - a), (x0 + w, y0), (x0, y0)],
                [(x0 + w, y0), (x0 + w + a, y0), (x0 + w + a, y0 + d), (x0 + w, y0 + d)],
                [(x0, y0 + d), (x0 + w, y0 + d), (x0 + w, y0 + d + a), (x0, y0 + d + a)],
                [(x0 - a, y0), (x0, y0), (x0, y0 + d), (x0 - a, y0 + d)]):
        t.append(boden(pts, s, ox, oy, 'url(#schraffur)', FLIEDER, 0.9))
    t.append(boden([(0, 0), (34, 0), (34, 40), (0, 40)], s, ox, oy, 'none', VIOLETT, 2.4, 'stroke-dasharray="10 5"'))
    t.append(quader(x0, y0, w, d, h, s, ox, oy, gewaehlt=True))
    # Maßlinie 0,4 H
    p1, p2 = iso(x0 + w, y0 + d + 0.01, 0, s, ox, oy), iso(x0 + w, y0 + d + a, 0, s, ox, oy)
    t.append(linie(p1[0], p1[1], p2[0], p2[1], TINTE, 1.6, 'marker-start="url(#pfeil)" marker-end="url(#pfeil)"'))
    return svg(1200, 675, ''.join(t), 'Abstandsflächen: Gebäude mit schraffierten Abstandsflächen vor jeder Außenwand auf seinem Grundstück', raster=True)


TYP_FILL = {'1': '#D3E1F4', '2': '#B0C9EB', '3': '#8AADDD', '4': '#6590CC'}  # apt-1 … apt-4 aus packages/marke


GROESSE = {'1': 35, '2': 50, '3': 70, '4': 90}


def platte(x0, y0, abschnitte, laenge_px=900, tiefe_px=195):
    """Geschossplatte (schematisch): Abschnitte zwischen Treppenkernen, je Abschnitt Nord- und Südreihe.
    abschnitte = [(nord, sued), …]; zwischen zwei Abschnitten liegt ein Kern über die volle Tiefe."""
    kern_px = 60
    h = tiefe_px / 2
    netto = laenge_px - kern_px * (len(abschnitte) - 1)
    gewicht = [max(sum(GROESSE[e] for e in n), sum(GROESSE[e] for e in sd)) for n, sd in abschnitte]
    t = [rect(x0 - 2, y0 - 2, laenge_px + 4, tiefe_px + 4, '#fff', TINTE, 2.5)]
    x = x0
    for i, ((nord, sued), gw) in enumerate(zip(abschnitte, gewicht)):
        breite = gw / sum(gewicht) * netto
        for reihe, y in ((nord, y0), (sued, y0 + h)):
            summe = sum(GROESSE[e] for e in reihe)
            xx = x
            for e in reihe:
                b = GROESSE[e] / summe * breite
                t.append(rect(xx, y, b, h, TYP_FILL[e], TINTE, 1.2))
                t.append(text(xx + b / 2, y + h / 2 + 5, e, 14, TINTE, 'middle', 500, mono=True))
                xx += b
        x += breite
        if i < len(abschnitte) - 1:
            t.append(rect(x, y0, kern_px, tiefe_px, 'url(#punkte)', TINTE, 1.6))
            x += kern_px
    return ''.join(t)


MIX_A = [(['3', '2'], ['4', '1']), (['2', '2'], ['3']), (['1', '2'], ['3'])]
MIX_B = [(['3', '2'], ['4']), (['2', '1'], ['3']), (['2', '3'], ['4'])]


def titel_grundriss():
    t = []
    t.append(platte(150, 230, MIX_A, 900, 210))
    # Achsen/Bemaßung dezent
    t.append(linie(150, 190, 1050, 190, TINTE2, 1, 'marker-start="url(#pfeil)" marker-end="url(#pfeil)"'))
    t.append(signal(1050, 230))
    return svg(1200, 675, ''.join(t), 'Parametrischer Grundriss: Geschossplatte mit Wohnungen nach Zimmerzahl und zwei Treppenkernen', raster=True)


# =====================================================================
# Beschriftete Zeichnungen (DE/EN)
# =====================================================================

T = {
    'de': {
        'studien_titel': 'Studienarten und ihre Inhalte',
        'machbarkeit': 'Machbarkeitsstudie', 'volumen': 'Volumenstudie', 'bebauung': 'Bebauungsstudie', 'test': 'Testentwurf',
        'volumen_z': 'Baukörper, BGF, GRZ, GFZ', 'bebauung_z': 'Varianten, Lageplan', 'test_z': 'Grundrisse, Wohnungsmix',
        'recht': 'Planungsrecht', 'technik': 'Technik, Erschließung', 'kosten': 'Kosten und Erlöse', 'risiko': 'Risiken, Empfehlung',
        'var_titel': 'Drei Varianten auf rund 2.000 m², Abstandsflächen 0,4 H (schematisch)',
        'varA': 'A · zwei Riegel · IV', 'varB': 'B · Winkel · III', 'varC': 'C · drei Punkthäuser · III',
        'strasse': 'Straße', 'abst': 'Abstandsfläche', 'grenze': 'Grundstücksgrenze',
        'schnitt_titel': 'Abstandsfläche vor der Traufseite: zwei Rechenwege',
        'regel1': 'Dach unter 70° zu einem Drittel', 'regel2': 'Dach erst ab 45° angerechnet',
        'wand': 'Wandhöhe 9,0 m', 'dach': 'Dachhöhe 4,0 m, 42°', 'gelaende': 'Gelände',
        'laender_titel': 'Abstandsflächen: Dachanrechnung und Mindesttiefe nach Land',
        'g1': 'Dach unter 70° (BY: bis 70°) zu einem Drittel', 'g2': 'Dach erst ab 45° angerechnet', 'g3': 'Dach geometrisch, ohne Faktor',
        'min25': 'Mindesttiefe 2,50 m statt 3 m', 'mv': 'feste Tiefen je Gebäudeklasse',
        'pipe_titel': 'So arbeitet ein Grundriss-Generator',
        'st1': 'Grundgerüst', 'st1z': 'Kerne, Raster', 'st2': 'Wohnungen', 'st2z': 'Teilung nach Mix', 'st3': 'Räume', 'st3z': 'Zonierung',
        'st4': 'Wände, Türen', 'st4z': 'Möblierung', 'st5': 'Auswertung', 'st5z': 'Kennzahlen',
        'mix_titel': 'Riegel 60 × 13 m: dasselbe Geschoss mit zwei Wohnungsmixen (schematisch)',
        'mixA': 'Mix A · 10 Wohnungen je Geschoss', 'mixB': 'Mix B · 9 Wohnungen je Geschoss',
        'zi': 'Zahl = Zimmer', 'kern': 'Treppenkern',
        'grz_titel': 'GRZ und GFZ am Beispiel: 2.000 m² Grundstück',
        'grund': 'Grundstück 2.000 m²', 'fp': 'Grundfläche 600 m²', 'grzl': 'GRZ = 600 ÷ 2.000 = 0,3', 'gfzl': 'GFZ = 4 × 600 ÷ 2.000 = 1,2',
        'aufsicht': 'Aufsicht', 'schnitt': 'Schnitt', 'vg': 'Vollgeschoss',
        'abst_titel': 'Abstandsflächen in der Aufsicht', 'mitte': 'Straßenmitte', 'tiefe': '0,4 H, mind. 3 m',
        'bg_titel': 'Baulinie und Baugrenze', 'baulinie': 'Baulinie: auf ihr bauen', 'baugrenze': 'Baugrenze: nicht überschreiten', 'fenster': 'Baufenster',
        'er_titel': 'Erschließungstypen (schematisch)', 'zwei': 'Zweispänner', 'drei': 'Dreispänner', 'lauben': 'Laubengang', 'mittel': 'Mittelgang',
        'gk_titel': 'Gebäudeklassen nach Höhe (MBO)', 'hoehe': 'Fußboden oberstes Aufenthaltsgeschoss', 'hochhaus': 'Hochhaus',
        'nb_titel': 'Netto-Brutto-Verhältnis eines Geschosses', 'wf': 'Wohnfläche 450 m²', 'vf': 'Verkehrsfläche', 'kf': 'Wände, Schächte',
        'bgf': 'BGF 600 m²', 'quote': 'Netto-Brutto = 450 ÷ 600 = 0,75',
    },
    'en': {
        'studien_titel': 'Study types and what they contain',
        'machbarkeit': 'Feasibility study', 'volumen': 'Massing study', 'bebauung': 'Site layout study', 'test': 'Test fit',
        'volumen_z': 'volumes, GFA, coverage, FAR', 'bebauung_z': 'options, site plan', 'test_z': 'floor plans, unit mix',
        'recht': 'Zoning and permits', 'technik': 'Technical, access', 'kosten': 'Cost and revenue', 'risiko': 'Risks, recommendation',
        'var_titel': 'Three options on about 2,000 m², setbacks 0.4 H (schematic)',
        'varA': 'A · two bars · 4 storeys', 'varB': 'B · L-shape · 3 storeys', 'varC': 'C · three point blocks · 3 storeys',
        'strasse': 'Street', 'abst': 'Setback area', 'grenze': 'Site boundary',
        'schnitt_titel': 'Setback in front of the eaves side: two methods',
        'regel1': 'roof below 70° adds one third', 'regel2': 'roof counts only from 45°',
        'wand': 'wall height 9.0 m', 'dach': 'roof height 4.0 m, 42°', 'gelaende': 'ground',
        'laender_titel': 'Setbacks: roof rule and minimum depth by state',
        'g1': 'roof below 70° adds one third', 'g2': 'roof counts only from 45°', 'g3': 'roof measured geometrically',
        'min25': 'minimum 2.50 m instead of 3 m', 'mv': 'fixed depths by building class',
        'pipe_titel': 'How a floor plan generator works',
        'st1': 'Skeleton', 'st1z': 'cores, grid', 'st2': 'Units', 'st2z': 'division by mix', 'st3': 'Rooms', 'st3z': 'zoning',
        'st4': 'Walls, doors', 'st4z': 'furniture', 'st5': 'Evaluation', 'st5z': 'metrics',
        'mix_titel': 'Bar 60 × 13 m: the same floor with two unit mixes (schematic)',
        'mixA': 'Mix A · 10 units per floor', 'mixB': 'Mix B · 9 units per floor',
        'zi': 'number = rooms', 'kern': 'stair core',
        'grz_titel': 'Coverage (GRZ) and FAR (GFZ): a 2,000 m² site',
        'grund': 'site 2,000 m²', 'fp': 'footprint 600 m²', 'grzl': 'GRZ = 600 ÷ 2,000 = 0.3', 'gfzl': 'FAR = 4 × 600 ÷ 2,000 = 1.2',
        'aufsicht': 'Plan', 'schnitt': 'Section', 'vg': 'full storey',
        'abst_titel': 'Setback areas in plan', 'mitte': 'street centre line', 'tiefe': '0.4 H, min. 3 m',
        'bg_titel': 'Mandatory line and limit line', 'baulinie': 'Baulinie: build on it', 'baugrenze': 'Baugrenze: do not cross', 'fenster': 'Building window',
        'er_titel': 'Circulation types (schematic)', 'zwei': 'Two-unit core', 'drei': 'Three-unit core', 'lauben': 'Access gallery', 'mittel': 'Central corridor',
        'gk_titel': 'Building classes by height (MBO)', 'hoehe': 'floor level of top habitable storey', 'hochhaus': 'High-rise',
        'nb_titel': 'Net-to-gross ratio of one floor', 'wf': 'living area 450 m²', 'vf': 'circulation', 'kf': 'walls, shafts',
        'bgf': 'GFA 600 m²', 'quote': 'net-to-gross = 450 ÷ 600 = 0.75',
    },
}


def kopfzeile(w, s):
    return text(40, 50, s, 22, TINTE, 'start', 600)


def studien(L):
    t = T[L]
    o = [kopfzeile(1200, t['studien_titel'])]
    o.append(rect(40, 80, 760, 470, FLIEDER_HELLST, VIOLETT, 1.6, 'rx="10"'))
    o.append(text(64, 116, t['machbarkeit'], 20, VIOLETT, 'start', 600))
    for i, (k, z) in enumerate([('volumen', 'volumen_z'), ('bebauung', 'bebauung_z'), ('test', 'test_z')]):
        y = 140 + i * 130
        o.append(rect(64, y, 712, 110, '#fff', TINTE, 1.4, 'rx="8"'))
        o.append(text(90, y + 46, t[k], 20, TINTE, 'start', 600))
        o.append(text(90, y + 78, t[z], 15, TINTE2, 'start', 400, mono=True))
        # kleine Piktogramme rechts
        bx = 600
        if i == 0:
            o.append(rect(bx, y + 30, 60, 50, '#fff', TINTE, 1.4) + rect(bx + 80, y + 20, 60, 60, '#fff', TINTE, 1.4))
        elif i == 1:
            for j in range(3):
                o.append(rect(bx + j * 52, y + 28, 40, 54, '#fff', TINTE, 1.2) + rect(bx + j * 52 + 8, y + 40 + (j % 2) * 8, 22, 22, BESTAND, TINTE, 1))
        else:
            o.append(rect(bx, y + 28, 150, 54, '#fff', TINTE, 1.4))
            for xx in (bx + 38, bx + 75, bx + 112):
                o.append(linie(xx, y + 28, xx, y + 82, TINTE, 1))
    for i, k in enumerate(['recht', 'technik', 'kosten', 'risiko']):
        y = 80 + i * 120
        o.append(rect(840, y, 320, 100, '#fff', TINTE2, 1.2, 'rx="8" stroke-dasharray="5 4"'))
        o.append(text(864, y + 58, t[k], 18, TINTE, 'start', 500))
    return svg(1200, 590, ''.join(o), t['studien_titel'])


def varianten(L):
    t = T[L]
    o = [kopfzeile(1200, t['var_titel'])]
    s = 6.2
    W, D = 45, 44.5

    def feld(px, py, gebaeude, H, label, kennz):
        a = 0.4 * H
        g = []
        # Straße unten
        g.append(rect(px - 10, py + D * s, W * s + 20, 24, '#F6F7F7', 'none', 0))
        g.append(text(px + W * s / 2, py + D * s + 17, t['strasse'], 12, TINTE2, 'middle'))
        for (x, y, w, d) in gebaeude:
            g.append(rect(px + (x - a) * s, py + (y - a) * s, (w + 2 * a) * s, (d + 2 * a) * s, 'url(#schraffur)', FLIEDER, 0.8, 'opacity="0.9"'))
        g.append(rect(px, py, W * s, D * s, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
        for (x, y, w, d) in gebaeude:
            g.append(rect(px + x * s, py + y * s, w * s, d * s, '#fff', TINTE, 1.8))
        g.append(text(px, py - 16, label, 16, TINTE, 'start', 600))
        g.append(text(px, py + D * s + 52, kennz, 14, TINTE2, 'start', 400, mono=True))
        return ''.join(g)

    A = [(4.8, 9.75, 12, 25), (26.4, 9.75, 12, 25)]
    B = [(3.6, 3.6, 37.8, 12), (3.6, 15.6, 12, 28.9)]
    C = [(3.6, 3.6, 15, 15), (25.8, 3.6, 15, 15), (14.7, 25.8, 15, 15)]
    o.append(feld(40, 120, A, 12, t['varA'], 'GRZ 0,30 · GFZ 1,20' if L == 'de' else 'GRZ 0.30 · FAR 1.20'))
    o.append(feld(430, 120, B, 9, t['varB'], 'GRZ 0,40 · GFZ 1,20' if L == 'de' else 'GRZ 0.40 · FAR 1.20'))
    o.append(feld(820, 120, C, 9, t['varC'], 'GRZ 0,34 · GFZ 1,01' if L == 'de' else 'GRZ 0.34 · FAR 1.01'))
    # Legende
    y = 520
    o.append(rect(40, y, 28, 16, 'url(#schraffur)', FLIEDER, 0.8) + text(78, y + 13, t['abst'], 14))
    o.append(linie(260, y + 8, 300, y + 8, VIOLETT, 2.2, 'stroke-dasharray="8 4"') + text(310, y + 13, t['grenze'], 14))
    return svg(1200, 560, ''.join(o), t['var_titel'])


def schnitt_abstand(L):
    t = T[L]
    o = [kopfzeile(1200, t['schnitt_titel'])]
    s = 22  # px/m
    gx, gy = 420, 470  # Fußpunkt Traufwand (rechte Außenwand), Gelände
    tiefe = 10
    # Gelände
    o.append(linie(80, gy, 1160, gy, TINTE, 1.6))
    o.append(text(1150, gy + 22, t['gelaende'], 13, TINTE2, 'end'))
    # Haus: Wand links bei gx - tiefe*s, rechts bei gx
    xl, xr = gx - tiefe * s, gx
    hw, hd = 9.0, 4.0
    o.append(poly([(xl, gy), (xr, gy), (xr, gy - hw * s), ((xl + xr) / 2, gy - (hw + hd) * s), (xl, gy - hw * s)], '#fff', TINTE, 2))
    for z in (3, 6):
        o.append(linie(xl, gy - z * s, xr, gy - z * s, TINTE, 0.7, 'opacity="0.5"'))
    # Maße Wand und Dach
    o.append(bemassung(xr + 26, gy, xr + 26, gy - hw * s, '', 13))
    o.append(text(xr + 36, gy - hw * s / 2, t['wand'], 14, TINTE, 'start', 400, True))
    o.append(text(xr - 10, gy - (hw + hd) * s - 14, t['dach'], 14, TINTE, 'end', 400, True))
    # Regel 1: 4,13 m
    d1, d2 = 0.4 * (hw + hd / 3), 0.4 * hw
    y1, y2 = gy + 50, gy + 100
    o.append(rect(xr, gy + 4, d1 * s, 18, 'url(#schraffur)', FLIEDER, 0.8))
    o.append(bemassung(xr, y1, xr + d1 * s, y1, ('4,13 m' if L == 'de' else '4.13 m'), 14, 26))
    o.append(text(xr + d1 * s + 14, y1 + 5, t['regel1'] + (' (MBO, BY, HB, HH, MV, SN, ST)' if True else ''), 14))
    o.append(bemassung(xr, y2, xr + d2 * s, y2, ('3,60 m' if L == 'de' else '3.60 m'), 14, 26))
    o.append(text(xr + d1 * s + 14, y2 + 5, t['regel2'] + ' (BW, HE, NW, RP, SH, SL)', 14))
    return svg(1200, 620, ''.join(o), t['schnitt_titel'])


LAENDER = {
    # Kürzel: (Spalte, Zeile, Gruppe, 2,5 m?, Sonderpunkt)
    'SH': (2, 0, 2, False, False), 'HB': (1, 1, 1, False, False), 'HH': (2, 1, 1, True, False), 'MV': (3, 1, 1, False, True),
    'NW': (0, 2, 2, False, False), 'NI': (1, 2, 3, False, False), 'ST': (2, 2, 1, False, False), 'BB': (3, 2, 3, False, False), 'BE': (4, 2, 3, False, False),
    'RP': (0, 3, 2, False, False), 'HE': (1, 3, 2, True, False), 'TH': (2, 3, 3, False, False), 'SN': (3, 3, 1, False, False),
    'SL': (0, 4, 2, False, False), 'BW': (1, 4, 2, True, False), 'BY': (2, 4, 1, False, False),
}


def laender(L):
    t = T[L]
    o = [kopfzeile(1200, t['laender_titel'])]
    fills = {1: FLIEDER_HELL, 2: '#FFFFFF', 3: 'url(#schraffur-grau)'}
    gx, gy, k = 80, 90, 104
    for kz, (c, r, g, min25, sonder) in LAENDER.items():
        x, y = gx + c * (k + 10), gy + r * (k + 10)
        o.append(rect(x, y, k, k, fills[g], VIOLETT if min25 else TINTE, 4 if min25 else 1.4, 'rx="8"'))
        o.append(rect(x + 26, y + 34, 52, 36, '#fff', 'none', 0, 'rx="4" opacity="0.92"'))
        o.append(text(x + k / 2, y + k / 2 + 8, kz, 22, TINTE, 'middle', 600, mono=True))
        if sonder:
            o.append(signal(x + k - 18, y + 18))
    lx, ly = 720, 130
    eintraege = [(fills[1], TINTE, 1.4, t['g1']), (fills[2], TINTE, 1.4, t['g2']), (fills[3], TINTE, 1.4, t['g3']), ('#fff', VIOLETT, 4, t['min25'])]
    for i, (f, st, sw, s) in enumerate(eintraege):
        y = ly + i * 64
        o.append(rect(lx, y, 40, 40, f, st, sw, 'rx="6"') + text(lx + 58, y + 26, s, 16))
    y = ly + 4 * 64
    o.append(signal(lx + 20, y + 20) + text(lx + 58, y + 26, 'MV: ' + t['mv'], 16))
    o.append(text(lx, ly + 5 * 64 + 26, 'Quelle: Landesbauordnungen, gelesen 11/2026' if L == 'de' else 'Source: state building codes, read 11/2026', 13, TINTE2))
    return svg(1200, 680, ''.join(o), t['laender_titel'])


def pipeline(L):
    t = T[L]
    o = [kopfzeile(1200, t['pipe_titel'])]
    for i in range(5):
        x = 40 + i * 228
        y = 90
        o.append(rect(x, y, 200, 250, '#fff', TINTE, 1.4, 'rx="10"'))
        o.append(text(x + 20, y + 36, f'{i + 1}', 15, VIOLETT, 'start', 600, mono=True))
        o.append(text(x + 20, y + 214, t[f'st{i + 1}'], 18, TINTE, 'start', 600))
        o.append(text(x + 20, y + 236, t[f'st{i + 1}z'], 14, TINTE2, 'start', 400, mono=True))
        bx, by, bw, bh = x + 20, y + 70, 160, 80
        o.append(rect(bx, by, bw, bh, '#fff', TINTE, 1.6))
        if i >= 0:
            for kx in (bx + 50, bx + 110):
                o.append(rect(kx - 6, by, 12, bh, 'url(#punkte)', TINTE, 1))
        if i >= 1:
            for ux in (bx + 22, bx + 80, bx + 138):
                o.append(linie(ux, by, ux, by + bh, TINTE, 1))
            o.append(linie(bx, by + bh / 2, bx + 44, by + bh / 2, TINTE, 1) + linie(bx + 56, by + bh / 2, bx + 104, by + bh / 2, TINTE, 1) + linie(bx + 116, by + bh / 2, bx + bw, by + bh / 2, TINTE, 1))
        if i >= 2:
            o.append(rect(bx + 2, by + 2, 18, 38, FLIEDER_HELL, 'none', 0) + rect(bx + 60, by + 42, 18, 36, FLIEDER_HELL, 'none', 0) + rect(bx + 118, by + 2, 18, 38, FLIEDER_HELL, 'none', 0))
        if i >= 3:
            for (dx, dy) in ((bx + 8, by + 38), (bx + 66, by + 40), (bx + 124, by + 38)):
                o.append(f'<path d="M{dx} {dy} a10 10 0 0 1 10 -10" fill="none" stroke="{TINTE}" stroke-width="1"/>')
        if i == 4:
            o.append(text(bx, by + bh + 34, '10 WE · 0,75' if L == 'de' else '10 units · 0.75', 14, VIOLETT, 'start', 500, mono=True))
        if i < 4:
            o.append(linie(x + 202, y + 125, x + 226, y + 125, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    return svg(1200, 380, ''.join(o), t['pipe_titel'])


def mix(L):
    t = T[L]
    o = [kopfzeile(1200, t['mix_titel'])]
    o.append(text(150, 112, t['mixA'], 16, TINTE, 'start', 600))
    o.append(platte(150, 128, MIX_A, 900, 160))
    o.append(text(150, 352, t['mixB'], 16, TINTE, 'start', 600))
    o.append(platte(150, 368, MIX_B, 900, 160))
    y = 572
    for i, e in enumerate(['1', '2', '3', '4']):
        o.append(rect(150 + i * 110, y, 28, 20, TYP_FILL[e], TINTE, 1.2) + text(186 + i * 110, y + 15, e, 14, TINTE, 'start', 500, True))
    o.append(rect(600, y, 28, 20, 'url(#punkte)', TINTE, 1.2) + text(638, y + 15, t['kern'], 14))
    o.append(text(780, y + 15, t['zi'], 14, TINTE2))
    return svg(1200, 620, ''.join(o), t['mix_titel'])


def grz_gfz(L):
    t = T[L]
    o = [kopfzeile(1200, t['grz_titel'])]
    # Aufsicht
    s = 7
    px, py = 60, 120
    o.append(text(px, py - 14, t['aufsicht'], 15, TINTE2))
    o.append(rect(px, py, 50 * s, 40 * s, '#fff', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    o.append(rect(px + 10 * s, py + 10 * s, 30 * s, 20 * s, FLIEDER_HELL, TINTE, 1.8))
    o.append(text(px + 25 * s, py + 20 * s + 6, t['fp'], 15, TINTE, 'middle', 500))
    o.append(text(px, py + 40 * s + 28, t['grund'], 15, TINTE2))
    # Schnitt
    sx, sy = 560, 400
    o.append(text(sx, 106, t['schnitt'], 15, TINTE2))
    o.append(linie(sx - 20, sy, sx + 560, sy, TINTE, 1.6))
    for i in range(4):
        o.append(rect(sx + 120, sy - (i + 1) * 62, 300, 62, '#fff' if i else FLIEDER_HELLST, TINTE, 1.6))
        o.append(text(sx + 440, sy - i * 62 - 26, f'{i + 1}. {t["vg"]}', 14, TINTE2))
    o.append(text(sx, sy + 50, t['grzl'], 17, TINTE, 'start', 500, True))
    o.append(text(sx, sy + 82, t['gfzl'], 17, VIOLETT, 'start', 500, True))
    return svg(1200, 520, ''.join(o), t['grz_titel'])


def abstand_aufsicht(L):
    t = T[L]
    o = [kopfzeile(1200, t['abst_titel'])]
    s = 11
    px, py = 200, 100
    W, D = 40, 30
    # Straße unten mit Mitte
    o.append(rect(px - 60, py + D * s, W * s + 120, 12 * s, '#F6F7F7', 'none', 0))
    o.append(linie(px - 60, py + (D + 6) * s, px + W * s + 60, py + (D + 6) * s, TINTE2, 1, 'stroke-dasharray="14 8"'))
    o.append(text(px + W * s + 70, py + (D + 6) * s + 5, t['mitte'], 13, TINTE2))
    o.append(text(px + W * s + 70, py + (D + 3) * s, t['strasse'], 13, TINTE2))
    bx, by, bw, bd, a = 12, 10, 16, 14, 5.2
    # Straßenseite darf bis zur Mitte
    o.append(rect(px + (bx - a) * s, py + (by - a) * s, (bw + 2 * a) * s, (bd + 2 * a) * s, 'url(#schraffur)', FLIEDER, 0.8))
    o.append(rect(px + bx * s, py + (by + bd) * s, bw * s, (D - by - bd + 6) * s, 'url(#schraffur)', FLIEDER, 0.8, 'opacity="0.55"'))
    o.append(rect(px, py, W * s, D * s, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    bx, by = 12, 16
    o.append(rect(px + 12 * s, py + 10 * s, bw * s, bd * s, '#fff', TINTE, 2))
    o.append(bemassung(px + 12 * s, py + 10 * s - 12, px + 12 * s, py + (10 - a) * s + 2, '', 12))
    o.append(text(px + 12 * s + 10, py + (10 - a / 2) * s + 4, t['tiefe'], 14, TINTE, 'start', 500, True))
    o.append(rect(860, 180, 28, 16, 'url(#schraffur)', FLIEDER, 0.8) + text(898, 194, t['abst'], 14))
    o.append(linie(860, 230, 890, 230, VIOLETT, 2.2, 'stroke-dasharray="8 4"') + text(898, 235, t['grenze'], 14))
    return svg(1200, 580, ''.join(o), t['abst_titel'])


def baulinie(L):
    t = T[L]
    o = [kopfzeile(1200, t['bg_titel'])]
    px, py, s = 160, 110, 10
    o.append(rect(px - 40, py + 34 * s, 72 * s, 7 * s, '#F6F7F7', 'none', 0))
    o.append(text(px + 30 * s, py + 38 * s + 5, t['strasse'], 13, TINTE2, 'middle'))
    o.append(rect(px, py, 64 * s, 34 * s, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    # Baufenster
    o.append(rect(px + 6 * s, py + 8 * s, 52 * s, 20 * s, FLIEDER_HELLST, 'none', 0))
    o.append(f'<polyline points="{px + 6 * s},{py + 28 * s} {px + 6 * s},{py + 8 * s} {px + 58 * s},{py + 8 * s} {px + 58 * s},{py + 28 * s}" fill="none" stroke="{TINTE}" stroke-width="2" stroke-dasharray="14 5 3 5"/>')
    o.append(linie(px + 6 * s, py + 28 * s, px + 58 * s, py + 28 * s, VIOLETT, 3.2))
    # Gebäude an der Baulinie
    o.append(rect(px + 10 * s, py + 15 * s, 40 * s, 13 * s, '#fff', TINTE, 2))
    o.append(text(px + 32 * s, py + 12 * s, t['fenster'], 14, TINTE2, 'middle'))
    o.append(linie(860, 220, 920, 220, VIOLETT, 3.2) + text(930, 225, t['baulinie'], 14))
    o.append(linie(860, 270, 920, 270, TINTE, 2, 'stroke-dasharray="14 5 3 5"') + text(930, 275, t['baugrenze'], 14))
    return svg(1200, 560, ''.join(o), t['bg_titel'])


def erschliessung(L):
    t = T[L]
    o = [kopfzeile(1200, t['er_titel'])]
    def feld(x, y, titel, inhalt):
        return text(x, y - 14, titel, 16, TINTE, 'start', 600) + inhalt
    w, h = 250, 130
    y = 120
    # Zweispänner: 2 Wohnungen durchgesteckt, Kern in der Mitte
    x = 40
    o.append(feld(x, y, t['zwei'], rect(x, y, w, h) + rect(x + w / 2 - 18, y + 30, 36, 70, 'url(#punkte)', TINTE, 1.2) + linie(x + w / 2 - 18, y, x + w / 2 - 18, y + h) + linie(x + w / 2 + 18, y, x + w / 2 + 18, y + h)))
    # Dreispänner
    x = 330
    o.append(feld(x, y, t['drei'], rect(x, y, w, h) + rect(x + w / 2 - 18, y + 30, 36, 70, 'url(#punkte)', TINTE, 1.2)
                  + linie(x + w / 2 - 18, y, x + w / 2 - 18, y + h) + linie(x + w / 2 + 18, y, x + w / 2 + 18, y + 30) + linie(x + w / 2 + 18, y + 100, x + w / 2 + 18, y + h)
                  + linie(x + w / 2 + 18, y + 65, x + w, y + 65)))
    # Laubengang
    x = 620
    o.append(feld(x, y, t['lauben'], rect(x, y, w, h - 26) + rect(x, y + h - 26, w, 26, FLIEDER_HELLST, TINTE, 1.2)
                  + ''.join(linie(x + i * w / 5, y, x + i * w / 5, y + h - 26) for i in range(1, 5)) + rect(x - 30, y + h - 40, 30, 40, 'url(#punkte)', TINTE, 1.2)))
    # Mittelgang
    x = 910
    o.append(feld(x, y, t['mittel'], rect(x, y, w, h) + rect(x, y + h / 2 - 12, w, 24, FLIEDER_HELLST, TINTE, 1.2)
                  + ''.join(linie(x + i * w / 4, y, x + i * w / 4, y + h / 2 - 12) + linie(x + i * w / 4, y + h / 2 + 12, x + i * w / 4, y + h) for i in range(1, 4))))
    o.append(rect(40, 300, 28, 18, 'url(#punkte)', TINTE, 1.2) + text(78, 314, T[L]['kern'], 14))
    o.append(rect(240, 300, 28, 18, FLIEDER_HELLST, TINTE, 1.2) + text(278, 314, 'Gang' if L == 'de' else 'gallery / corridor', 14))
    return svg(1200, 350, ''.join(o), t['er_titel'])


def gebaeudeklassen(L):
    t = T[L]
    o = [kopfzeile(1200, t['gk_titel'])]
    gy, s = 470, 15
    o.append(linie(60, gy, 1140, gy, TINTE, 1.6))
    for m, lab in ((7, '7 m'), (13, '13 m'), (22, '22 m')):
        y = gy - m * s
        o.append(linie(60, y, 1140, y, VIOLETT if m == 22 else TINTE2, 1, 'stroke-dasharray="6 5"'))
        o.append(text(1140, y - 6, lab, 14, TINTE, 'end', 500, True))
    bauten = [('GK 1–3', 2, 120), ('GK 4', 4, 330), ('GK 5', 6, 540), (t['hochhaus'], 9, 760)]
    for lab, g, x in bauten:
        h = g * 3 + 1.5
        o.append(rect(x, gy - h * s, 150, h * s, '#fff', TINTE, 1.8))
        for i in range(1, g + 1):
            o.append(linie(x, gy - i * 3 * s, x + 150, gy - i * 3 * s, TINTE, 0.7, 'opacity="0.5"'))
        o.append(text(x + 75, gy + 28, lab, 15, TINTE, 'middle', 600))
        top = gy - (g - 1) * 3 * s
        o.append(f'<circle cx="{x + 150}" cy="{top}" r="4" fill="{VIOLETT}"/>')
    o.append(f'<circle cx="80" cy="{gy + 60}" r="4" fill="{VIOLETT}"/>' + text(94, gy + 65, t['hoehe'], 14, TINTE2))
    return svg(1200, 560, ''.join(o), t['gk_titel'])


def netto_brutto(L):
    t = T[L]
    o = [kopfzeile(1200, t['nb_titel'])]
    px, py, w, h = 80, 110, 700, 300
    o.append(rect(px, py, w, h, 'url(#schraffur-grau)', TINTE, 3))
    inner = 10
    o.append(rect(px + inner, py + inner, w - 2 * inner, h - 2 * inner, FLIEDER_HELLST, 'none', 0))
    o.append(rect(px + 300, py + inner, 100, h - 2 * inner, 'url(#punkte)', TINTE, 1.2))
    for x in (px + 160, px + 300, px + 400, px + 550):
        o.append(rect(x - 4, py + inner, 8, h - 2 * inner, 'url(#schraffur-grau)', 'none', 0))
    o.append(text(px + w / 2, py + h + 40, t['bgf'], 16, TINTE, 'middle', 600, True))
    o.append(rect(840, 150, 30, 20, FLIEDER_HELLST, TINTE, 1.2) + text(882, 166, t['wf'], 15))
    o.append(rect(840, 200, 30, 20, 'url(#punkte)', TINTE, 1.2) + text(882, 216, t['vf'], 15))
    o.append(rect(840, 250, 30, 20, 'url(#schraffur-grau)', TINTE, 1.2) + text(882, 266, t['kf'], 15))
    o.append(text(840, 330, t['quote'], 17, VIOLETT, 'start', 600, True))
    return svg(1200, 480, ''.join(o), t['nb_titel'])


def main():
    schreibe('titel-volumenstudie.svg', titel_volumenstudie())
    schreibe('titel-abstandsflaechen.svg', titel_abstand())
    schreibe('titel-grundriss-generator.svg', titel_grundriss())
    for L in ('de', 'en'):
        schreibe(f'studienarten-{L}.svg', studien(L))
        schreibe(f'varianten-{L}.svg', varianten(L))
        schreibe(f'abstand-schnitt-{L}.svg', schnitt_abstand(L))
        schreibe(f'abstand-laender-{L}.svg', laender(L))
        schreibe(f'wohnungsmix-{L}.svg', mix(L))
        schreibe(f'grz-gfz-{L}.svg', grz_gfz(L))
        schreibe(f'abstand-aufsicht-{L}.svg', abstand_aufsicht(L))
        schreibe(f'baulinie-baugrenze-{L}.svg', baulinie(L))
        schreibe(f'erschliessungstypen-{L}.svg', erschliessung(L))
        schreibe(f'gebaeudeklassen-{L}.svg', gebaeudeklassen(L))
        schreibe(f'netto-brutto-{L}.svg', netto_brutto(L))
    import grafiken_baurecht  # weitere Zeichnungen (Baurecht-Artikel)
    grafiken_baurecht.main()
    import grafiken_paket1  # Zeichnungen Paket 1 (Artikel #9, #11, #12, #13, #15)
    grafiken_paket1.main()
    import grafiken_paket2  # Zeichnungen Paket 2 (Artikel #14, #16, #17, #19, #21)
    grafiken_paket2.main()
    import grafiken_paket2b  # Zeichnungen im Text, Paket 2
    grafiken_paket2b.main()
    import grafiken_paket3  # Zeichnungen Paket 3
    grafiken_paket3.main()
    import grafiken_paket4  # Zeichnungen Paket 4
    grafiken_paket4.main()
    import grafiken_paket5  # Zeichnungen Paket 5
    grafiken_paket5.main()
    import grafiken_paket6  # Zeichnungen Paket 6
    grafiken_paket6.main()
    import grafiken_paket7  # Zeichnungen Paket 7
    grafiken_paket7.main()
    print('Zeichnungen geschrieben nach', os.path.normpath(OUT))


if __name__ == '__main__':
    main()
