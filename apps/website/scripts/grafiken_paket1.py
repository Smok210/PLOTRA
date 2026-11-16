"""Zeichnungen für Paket 1 (Artikel #9, #11, #12, #13, #15), nur Deutsch. Wird von grafiken.py aufgerufen."""
from grafiken import (BESTAND, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, bemassung, kopfzeile, linie,
                      rect, schreibe, signal, svg, text)
from grafiken_baurecht import schablone

STRASSE = '#F6F7F7'


def legende(x, y, eintraege, abstand=34):
    o = []
    for i, (zeichen, s) in enumerate(eintraege):
        o.append(zeichen(x, y + i * abstand) + text(x + 44, y + i * abstand + 14, s, 15))
    return ''.join(o)


L_GRENZE = lambda x, y: linie(x, y + 9, x + 32, y + 9, VIOLETT, 2.2, 'stroke-dasharray="8 4"')
L_BAUGRENZE = lambda x, y: linie(x, y + 9, x + 32, y + 9, TINTE, 2, 'stroke-dasharray="12 4 3 4"')
L_BAULINIE = lambda x, y: linie(x, y + 9, x + 32, y + 9, VIOLETT, 3.2)
F = lambda fill, stroke=TINTE, extra='': (lambda x, y: rect(x, y, 32, 18, fill, stroke, 1.2, extra))


# ---------- #9 Bebauungsplan ----------

def bplan_ausschnitt():
    o = [kopfzeile(1200, 'Planausschnitt eines Bebauungsplans (schematisch)')]
    s, px, py = 9, 90, 110
    o.append(rect(px - 60, py - 30, 50 * s + 120, 40 * s + 110, 'none', TINTE2, 4, 'stroke-dasharray="2 6" opacity="0.6"'))
    o.append(rect(px - 60, py + 40 * s, 50 * s + 120, 8 * s, STRASSE, 'none', 0))
    o.append(text(px + 25 * s, py + 44 * s + 5, 'Straße', 14, TINTE2, 'middle'))
    o.append(rect(px, py, 50 * s, 40 * s, '#fff', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    bx, by, bw, bd = px + 2.5 * s, py + 19 * s, 45 * s, 16 * s
    o.append(rect(bx, by, bw, bd, FLIEDER_HELLST, 'none', 0))
    o.append(f'<polyline points="{bx},{by + bd} {bx},{by} {bx + bw},{by} {bx + bw},{by + bd}" fill="none" stroke="{TINTE}" stroke-width="2" stroke-dasharray="12 4 3 4"/>')
    o.append(linie(bx, by + bd, bx + bw, by + bd, VIOLETT, 3.2))
    o.append(schablone(px + 15 * s, py + 4 * s, 'WA', 'IV', '0,4', '1,2', 'o', 'SD', 180, 120))
    o.append(text(bx + bw / 2, by + bd / 2 + 6, 'Baufenster 45 × 16 m', 15, TINTE2, 'middle'))
    o.append(legende(680, 140, [(L_GRENZE, 'Grundstück 2.000 m²'), (L_BAUGRENZE, 'Baugrenze'), (L_BAULINIE, 'Baulinie'),
                                (lambda x, y: linie(x, y + 9, x + 32, y + 9, TINTE2, 4, 'stroke-dasharray="2 6"'), 'Grenze des Geltungsbereichs'),
                                (F(FLIEDER_HELLST, 'none'), 'überbaubare Grundstücksfläche')]))
    o.append(text(680, 340, 'Nutzungsschablone: WA · IV', 15, TINTE, 'start', 600))
    o.append(text(680, 364, 'GRZ 0,4 · GFZ 1,2 · offene Bauweise · Satteldach', 15, TINTE2))
    o.append(text(680, 400, 'Planzeichen vereinfacht, nicht nach PlanZV gezeichnet.', 13, TINTE2))
    return svg(1200, 540, ''.join(o), 'Bebauungsplan lesen: Planausschnitt mit Nutzungsschablone, Baugrenze, Baulinie und Geltungsbereich')


def grz_tiefgarage():
    o = [kopfzeile(1200, 'GRZ und GFZ berechnen: 2.000 m², GRZ 0,4, GFZ 1,2, IV')]
    s, px, py = 9, 60, 100
    o.append(rect(px - 20, py + 40 * s, 50 * s + 40, 6 * s, STRASSE, 'none', 0))
    o.append(rect(px, py, 50 * s, 40 * s, '#fff', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    o.append(rect(px + 2.5 * s, py + 19 * s, 45 * s, 16 * s, 'none', TINTE, 1.6, 'stroke-dasharray="12 4 3 4"'))
    # Tiefgarage (außerhalb 380 m²) gestrichelt, Gebäude 40 × 15 = 600
    o.append(rect(px + 5 * s, py + 10.5 * s, 40 * s, 24.5 * s, 'url(#schraffur)', FLIEDER, 1.2, 'stroke-dasharray="6 4"'))
    o.append(rect(px + 5 * s, py + 20 * s, 40 * s, 15 * s, '#fff', TINTE, 2))
    o.append(text(px + 25 * s, py + 28 * s + 5, 'Hauptgebäude 600 m²', 15, TINTE, 'middle', 600))
    o.append(text(px + 25 * s, py + 15.5 * s, 'Tiefgarage außerhalb des Gebäudes 380 m²', 14, VIOLETT, 'middle', 500))
    o.append(rect(px + 45.5 * s, py + 10 * s, 3 * s, 30 * s, BESTAND, TINTE2, 1) + text(px + 47 * s, py + 8.5 * s, 'Zufahrt 120 m²', 12, TINTE2, 'middle'))
    o.append(rect(px + 0.5 * s, py + 30 * s, 4 * s, 9 * s, '#fff', TINTE2, 1.2) + text(px + 2.5 * s, py + 29 * s, 'Nebenanl. 60 m²', 12, TINTE2, 'start'))
    # Balken
    bx, by, sk = 600, 130, 0.17
    werte = [('zulässige Grundfläche (GRZ 0,4)', 800, FLIEDER_HELLST), ('Baufenster 45 × 16 m', 720, '#fff'), ('gewählte Grundfläche', 600, FLIEDER_HELL),
             ('GRZ II: Summe nach § 19 Abs. 4', 1160, 'url(#schraffur)'), ('zulässig nach § 19 Abs. 4', 1200, '#fff')]
    for i, (lab, v, f) in enumerate(werte):
        y = by + i * 46
        o.append(text(bx, y + 14, lab, 14, TINTE2) + rect(bx + 250, y, v * sk, 22, f, TINTE, 1.2) + text(bx + 260 + v * sk, y + 16, f'{v:,} m²'.replace(',', '.'), 14, TINTE, 'start', 500, True))
    y = by + 5 * 46 + 30
    o.append(text(bx, y, 'Geschossfläche', 15, TINTE, 'start', 600))
    for i, (lab, v, ok) in enumerate([('zulässig (GFZ 1,2)', 2400, True), ('4 × 600 m²', 2400, True), ('4 × 720 m²', 2880, False)]):
        yy = y + 16 + i * 40
        o.append(text(bx, yy + 14, lab, 14, TINTE2) + rect(bx + 250, yy, v * 0.1, 22, FLIEDER_HELLST if ok else '#fff', TINTE if ok else VIOLETT, 1.2 if ok else 2.4)
                 + text(bx + 260 + v * 0.1, yy + 16, f'{v:,} m²'.replace(',', '.') + ('' if ok else '  > GFZ'), 14, TINTE if ok else VIOLETT, 'start', 600, True))
    return svg(1200, 600, ''.join(o), 'GRZ GFZ berechnen am Beispiel: Grundstück mit Baufenster, Hauptgebäude, Tiefgarage und Vergleich der Flächen')


def bplan_digital():
    o = [kopfzeile(1200, 'Bebauungsplan digital auswerten: Scan, Vektorplan, Prüfung')]
    titel = ['Plan als Scan (PDF)', 'Plan als Objekte (XPlanung)', 'Prüfung am Baukörper']
    for i, t in enumerate(titel):
        x = 40 + i * 390
        o.append(rect(x, 90, 350, 300, '#fff', TINTE, 1.4, 'rx="10"') + text(x + 20, 124, t, 17, TINTE, 'start', 600))
        if i < 2:
            o.append(linie(x + 356, 240, x + 384, 240, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    # Scan
    o.append(rect(70, 150, 290, 210, 'url(#schraffur-grau)', TINTE2, 1, 'transform="rotate(-2 215 255)" opacity="0.7"'))
    # Vektor
    x = 460
    o.append(rect(x, 160, 230, 120, FLIEDER_HELLST, TINTE, 1.4, 'stroke-dasharray="12 4 3 4"') + linie(x, 280, x + 230, 280, VIOLETT, 3))
    for j, a in enumerate(['Baugebiet WA', 'GRZ 0,4 · GFZ 1,2 · Z IV', 'Baugrenze · Baulinie', 'Textliche Festsetzung § 3']):
        o.append(text(x, 310 + j * 20, a, 13, TINTE, 'start', 400, True))
    # Prüfung
    x = 850
    for j, (a, ok) in enumerate([('GRZ, GFZ', True), ('Vollgeschosse', True), ('Baugrenze, Baulinie', True), ('Textliche Festsetzungen', False), ('Befreiungen, Ausnahmen', False)]):
        y = 160 + j * 42
        zeichen = f'<circle cx="{x + 10}" cy="{y}" r="9" fill="{VIOLETT if ok else "#fff"}" stroke="{VIOLETT if ok else TINTE2}" stroke-width="1.4"/>'
        o.append(zeichen + text(x + 30, y + 5, a, 15, TINTE if ok else TINTE2))
    o.append(text(850, 375, '● automatisch prüfbar   ○ fachlich zu prüfen', 13, TINTE2))
    return svg(1200, 420, ''.join(o), 'Bebauungsplan digital auswerten: gescannter Plan, Plan als Objekte und automatisch prüfbare Festsetzungen')


# ---------- #11 § 34 BauGB ----------

def paragraf_30_34_35():
    o = [kopfzeile(1200, 'Welche Vorschrift gilt? § 30, § 34 oder § 35 BauGB')]

    def frage(x, y, s_):
        return rect(x - 170, y, 340, 60, '#fff', TINTE, 1.4, 'rx="30"') + text(x, y + 36, s_, 15, TINTE, 'middle', 500)

    def ziel(x, y, s_, z, betont=False):
        return (rect(x - 120, y, 240, 70, FLIEDER_HELL if betont else '#fff', VIOLETT if betont else TINTE, 2 if betont else 1.4, 'rx="8"')
                + text(x, y + 30, s_, 18, VIOLETT if betont else TINTE, 'middle', 700, True) + text(x, y + 54, z, 13, TINTE2, 'middle'))

    o.append(frage(600, 80, 'Qualifizierter Bebauungsplan?'))
    o.append(linie(430, 110, 200, 110, TINTE, 1.2) + linie(200, 110, 200, 180, TINTE, 1.2, 'marker-end="url(#pfeil)"') + text(300, 102, 'ja', 14, TINTE2, 'middle'))
    o.append(ziel(200, 182, '§ 30 Abs. 1', 'Festsetzungen gelten'))
    o.append(linie(600, 140, 600, 190, TINTE, 1.2, 'marker-end="url(#pfeil)"') + text(612, 170, 'nein', 14, TINTE2))
    o.append(frage(600, 192, 'Bebauungszusammenhang (Ortsteil)?'))
    o.append(linie(600, 252, 600, 302, TINTE, 1.2, 'marker-end="url(#pfeil)"') + text(612, 282, 'ja', 14, TINTE2))
    o.append(ziel(600, 304, '§ 34', 'Einfügen in die nähere Umgebung', True))
    o.append(linie(770, 222, 1000, 222, TINTE, 1.2) + linie(1000, 222, 1000, 302, TINTE, 1.2, 'marker-end="url(#pfeil)"') + text(880, 214, 'nein', 14, TINTE2, 'middle'))
    o.append(ziel(1000, 304, '§ 35', 'Außenbereich'))
    o.append(text(600, 410, 'Einfacher Bebauungsplan: § 30 Abs. 3 – im Übrigen § 34 oder § 35', 14, TINTE2, 'middle'))
    o.append(rect(80, 440, 1040, 40, '#F6F7F7', 'none', 0, 'rx="6"') + text(600, 466, 'Bauordnungsrecht gilt immer (§ 29 Abs. 2 BauGB): Abstandsflächen, Brandschutz, Stellplätze', 15, TINTE, 'middle', 500))
    return svg(1200, 510, ''.join(o), 'Paragraf 34 BauGB Abgrenzung: Entscheidungsbaum zu Paragraf 30, 34 und 35')


NACHBARN = [('A', 4, 13.0, 14), ('B', 3, 10.0, 12), ('C', 5, 16.0, 15), ('D', 4, 13.0, 14), ('E', 3, 10.0, 12), ('F', 5, 16.5, 15)]
ROEM = {3: 'III', 4: 'IV', 5: 'V', 6: 'VI'}


def umgebung_34_lageplan():
    o = [kopfzeile(1200, 'Nähere Umgebung nach § 34 BauGB: Baulücke und Nachbarn A–F')]
    o.append(f'<ellipse cx="520" cy="320" rx="470" ry="245" fill="none" stroke="{TINTE2}" stroke-width="1.4" stroke-dasharray="10 6"/>')
    o.append(rect(60, 300, 920, 50, STRASSE, 'none', 0) + text(940, 330, 'Straße', 13, TINTE2, 'end'))
    lage = {'A': (110, 130, 140, 150), 'B': (720, 140, 120, 140), 'C': (130, 380, 170, 140), 'D': (380, 380, 140, 130), 'E': (620, 380, 120, 120), 'F': (330, 90, 90, 60)}
    for (n, g, h, bt) in NACHBARN:
        x, y, w, d = lage[n]
        o.append(rect(x, y, w, d, BESTAND, '#9AA6A2', 1.2))
        o.append(text(x + w / 2, y + d / 2 - 6, n, 18, TINTE, 'middle', 700, True))
        o.append(text(x + w / 2, y + d / 2 + 16, f'{ROEM[g]} · {h:.1f} m'.replace('.', ','), 13, TINTE, 'middle', 500, True))
    # Baulücke mit Variante A
    o.append(rect(290, 160, 400, 140, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    for x in (305, 505):
        o.append(rect(x, 180, 170, 90, FLIEDER_HELLST, VIOLETT, 2))
        o.append(text(x + 85, 230, 'IV · 13,0 m', 13, VIOLETT, 'middle', 600, True))
    o.append(text(1000, 150, 'Bestand: Vollgeschosse · Traufhöhe', 14, TINTE2))
    o.append(text(1000, 175, 'Variante A: 2 × 450 m²', 14, VIOLETT, 'start', 600))
    o.append(text(1000, 200, 'nähere Umgebung gestrichelt', 14, TINTE2))
    o.append(text(1000, 225, '(Lage schematisch)', 13, TINTE2))
    return svg(1200, 600, ''.join(o), 'Nähere Umgebung nach Paragraf 34 BauGB im Lageplan: Baulücke mit Nachbargebäuden A bis F und Variante A')


def rahmen_34():
    o = [kopfzeile(1200, 'Rahmen der näheren Umgebung: Variante A und B im Vergleich')]
    merkmale = [('Vollgeschosse', [n[1] for n in NACHBARN], 3, 5, 4, 6, 2, 7, ''),
                ('Grundfläche je Gebäude', [420, 380, 610, 450, 300, 540], 300, 610, 450, 900, 200, 1000, ' m²'),
                ('Traufhöhe', [n[2] for n in NACHBARN], 10.0, 16.5, 13.0, 19.0, 8, 21, ' m'),
                ('Bautiefe', [n[3] for n in NACHBARN], 12, 15, 14, 15, 10, 17, ' m')]
    x0, breite = 330, 700
    for i, (name, werte, lo, hi, a, b, mn, mx, einheit) in enumerate(merkmale):
        y = 120 + i * 105
        X = lambda v: x0 + (v - mn) / (mx - mn) * breite
        o.append(text(60, y + 6, name, 16, TINTE, 'start', 600))
        o.append(linie(x0, y, x0 + breite, y, LINIE_FARBE, 1))
        o.append(rect(X(lo), y - 12, X(hi) - X(lo), 24, FLIEDER_HELLST, VIOLETT, 1.4, 'rx="12"'))
        fmt = lambda v: (f'{v:.1f}'.replace('.', ',') if isinstance(v, float) else f'{v}') + einheit
        o.append(text(X(lo), y + 34, fmt(lo), 12, TINTE2, 'middle', 400, True) + text(X(hi), y + 34, fmt(hi), 12, TINTE2, 'middle', 400, True))
        for v in werte:
            o.append(f'<circle cx="{X(v):.1f}" cy="{y}" r="4" fill="{TINTE2}"/>')
        o.append(f'<circle cx="{X(a):.1f}" cy="{y}" r="9" fill="#fff" stroke="{VIOLETT}" stroke-width="2.4"/>')
        bx = X(b)
        o.append(f'<rect x="{bx - 8:.1f}" y="{y - 8}" width="16" height="16" transform="rotate(45 {bx:.1f} {y})" fill="{TINTE}"/>')
    o.append(f'<circle cx="340" cy="560" r="9" fill="#fff" stroke="{VIOLETT}" stroke-width="2.4"/>' + text(358, 565, 'Variante A: im Rahmen', 15))
    o.append(f'<rect x="572" y="552" width="16" height="16" transform="rotate(45 580 560)" fill="{TINTE}"/>' + text(600, 565, 'Variante B: drei Merkmale außerhalb', 15))
    o.append(f'<circle cx="900" cy="560" r="4" fill="{TINTE2}"/>' + text(912, 565, 'Gebäude A–F', 15))
    return svg(1200, 600, ''.join(o), 'Rahmen der näheren Umgebung nach Paragraf 34 BauGB: Spannweiten mit Variante A innerhalb und Variante B außerhalb')


LINIE_FARBE = '#DDE5E1'


# ---------- #12 DIN 18040-2 ----------

def bad_bewegungsflaechen():
    o = [kopfzeile(1200, 'Bad nach DIN 18040-2: Bewegungsflächen 120 × 120 cm, überlagert')]
    s, px, py = 1.9, 120, 90  # px je cm
    W, D = 220, 240
    o.append(rect(px - 8, py - 8, W * s + 16, D * s + 16, 'url(#schraffur-grau)', TINTE, 2))
    o.append(rect(px, py, W * s, D * s, '#fff', TINTE, 1.4))
    # Ausstattung: WC hinten links, Dusche hinten rechts, Waschtisch links
    o.append(rect(px + 20 * s, py, 40 * s, 70 * s, '#fff', TINTE, 1.4, 'rx="10"') + text(px + 40 * s, py + 40 * s, 'WC', 13, TINTE, 'middle', 600))
    o.append(rect(px, py + 110 * s, 55 * s, 60 * s, '#fff', TINTE, 1.4) + text(px + 27 * s, py + 145 * s, 'WT', 13, TINTE, 'middle', 600))
    o.append(rect(px + 100 * s, py, 120 * s, 120 * s, 'none', TINTE2, 1.2, 'stroke-dasharray="3 3"') + text(px + 160 * s, py + 20 * s, 'Dusche bodengleich', 12, TINTE2, 'middle'))
    # Bewegungsflächen
    for (x, y) in ((20, 70), (55, 110), (100, 0)):
        o.append(rect(px + x * s, py + y * s, 120 * s, 120 * s, FLIEDER_HELLST, VIOLETT, 1.6, 'opacity="0.75"'))
    o.append(rect(px + 35 * s, py + 70 * s, 150 * s, 150 * s, 'none', VIOLETT, 1.6, 'stroke-dasharray="9 5"'))
    # Tür vorne rechts
    o.append(linie(px + 130 * s, py + D * s, px + 220 * s, py + D * s, '#fff', 6) + f'<path d="M{px + 130 * s} {py + D * s} a{90 * s} {90 * s} 0 0 0 {90 * s} {90 * s}" fill="none" stroke="{TINTE}" stroke-width="1.2" transform="translate(0 0)"/>')
    o.append(bemassung(px, py + D * s + 50, px + W * s, py + D * s + 50, '220', 13, 30))
    o.append(bemassung(px - 40, py, px - 40, py + D * s, '', 13))
    o.append(text(px - 50, py + D * s / 2, '240', 13, TINTE, 'end', 500, True))
    o.append(legende(700, 140, [(F(FLIEDER_HELLST, VIOLETT), 'Bewegungsfläche 120 × 120 cm (barrierefrei nutzbar)'),
                                (lambda x, y: rect(x, y, 32, 18, 'none', VIOLETT, 1.6, 'stroke-dasharray="9 5"'), '150 × 150 cm (rollstuhlgerecht, R)'),
                                (lambda x, y: rect(x, y, 32, 18, 'none', TINTE2, 1.2, 'stroke-dasharray="3 3"'), 'Duschplatz bodengleich')], 40))
    o.append(text(700, 290, 'Bewegungsflächen dürfen sich überlagern.', 15, TINTE))
    o.append(text(700, 316, 'Maße in cm, Ausstattung vereinfacht.', 14, TINTE2))
    return svg(1200, 680, ''.join(o), 'DIN 18040-2 Bewegungsfläche im Bad: überlagerte Flächen 120 mal 120 cm vor WC, Waschtisch und in der Dusche')


def wohnung_barrierefrei():
    o = [kopfzeile(1200, 'Was ein Generator geometrisch prüfen kann: 2-Zimmer-Wohnung')]
    s, px, py = 55, 80, 100
    o.append(rect(px, py, 10 * s, 7 * s, '#fff', TINTE, 3))
    o.append(linie(px + 4 * s, py, px + 4 * s, py + 7 * s, TINTE, 2))
    o.append(linie(px + 4 * s, py + 4.2 * s, px + 10 * s, py + 4.2 * s, TINTE, 2))
    o.append(linie(px + 7 * s, py + 4.2 * s, px + 7 * s, py + 7 * s, TINTE, 2))
    o.append(rect(px + 4 * s + 2, py + 5.0 * s, 1.25 * s, 2 * s - 2, '#fff', 'none', 0))
    labels = [('Wohnen / Kochen', px + 2 * s, py + 0.6 * s), ('Schlafen', px + 7 * s, py + 0.6 * s), ('Bad', px + 8.5 * s, py + 4.8 * s), ('Flur', px + 5.5 * s, py + 4.8 * s)]
    for t, x, y in labels:
        o.append(text(x, y, t, 14, TINTE2, 'middle'))
    for (x, y) in ((1.4, 2.2), (6.4, 1.6), (7.9, 5.2), (4.9, 5.2)):
        o.append(rect(px + x * s, py + y * s, 1.2 * s, 1.2 * s, FLIEDER_HELLST, VIOLETT, 1.6))
    o.append(bemassung(px + 4 * s, py + 7 * s + 30, px + 7 * s, py + 7 * s + 30, 'Flur ≥ 1,20 m', 13, 30))
    # verletzte Stelle: zu schmale Tür ins Bad
    o.append(signal(px + 7 * s, py + 5.6 * s))
    o.append(text(px + 7 * s + 20, py + 6.6 * s, 'Tür < 0,80 m', 13, TINTE, 'start', 600))
    o.append(text(680, 140, 'Geometrisch prüfbar', 17, TINTE, 'start', 600))
    for i, t in enumerate(['Bewegungsflächen je Raum', 'Flur- und Türbreiten', 'Flächen vor Bett, Küche, Möbeln', 'Stufenlose Erreichbarkeit']):
        o.append(f'<circle cx="690" cy="{176 + i * 30}" r="7" fill="{VIOLETT}"/>' + text(706, 181 + i * 30, t, 15))
    o.append(text(680, 330, 'Nicht geometrisch prüfbar', 17, TINTE, 'start', 600))
    for i, t in enumerate(['Bedienelemente, Höhen von Ausstattung', 'Kontraste, Orientierung', 'Ausführung, Bodenbeläge']):
        o.append(f'<circle cx="690" cy="{366 + i * 30}" r="7" fill="#fff" stroke="{TINTE2}" stroke-width="1.4"/>' + text(706, 371 + i * 30, t, 15, TINTE2))
    return svg(1200, 560, ''.join(o), 'Barrierefreie Wohnung Grundriss: Bewegungsflächen, Flurbreite und eine markierte zu schmale Tür')


# ---------- #15 Gebäudeklassen, Rettungswege ----------

def feuerwehr_lageplan():
    o = [kopfzeile(1200, 'Zweiter Rettungsweg über die Feuerwehr im Lageplan (schematisch)')]
    o.append(rect(40, 470, 1120, 60, STRASSE, 'none', 0) + text(1140, 505, 'öffentliche Verkehrsfläche', 13, TINTE2, 'end'))
    o.append(rect(80, 90, 760, 380, 'none', VIOLETT, 2.2, 'stroke-dasharray="8 4"'))
    o.append(rect(120, 390, 520, 70, '#fff', TINTE, 2) + text(380, 431, 'Riegel an der Straße (GK 4)', 14, TINTE, 'middle', 600))
    o.append(rect(380, 110, 400, 70, '#fff', TINTE, 2) + text(580, 151, 'Hofgebäude', 14, TINTE, 'middle', 600))
    o.append(rect(660, 190, 60, 280, 'url(#schraffur)', FLIEDER, 1.2) + text(690, 300, 'Zufahrt', 13, VIOLETT, 'middle', 600, False, 'transform="rotate(-90 690 300)"'))
    o.append(rect(400, 190, 250, 50, 'none', VIOLETT, 1.8, 'stroke-dasharray="6 4"') + text(525, 221, 'Aufstellfläche', 13, VIOLETT, 'middle'))
    for x in (160, 260, 360, 460, 560):
        o.append(f'<circle cx="{x}" cy="460" r="6" fill="{VIOLETT}"/>')
    for x in (420, 520, 620, 720):
        o.append(f'<circle cx="{x}" cy="180" r="6" fill="{VIOLETT}"/>')
    o.append(bemassung(800, 470, 800, 110, '', 13))
    o.append(text(790, 290, 'mehr als 50 m', 14, TINTE, 'end', 600, True))
    o.append(legende(880, 150, [(lambda x, y: rect(x, y, 32, 18, 'url(#schraffur)', FLIEDER, 1.2), 'Zu- oder Durchfahrt'),
                                (lambda x, y: rect(x, y, 32, 18, 'none', VIOLETT, 1.8, 'stroke-dasharray="6 4"'), 'Aufstellfläche'),
                                (lambda x, y: f'<circle cx="{x + 16}" cy="{y + 9}" r="6" fill="{VIOLETT}"/>', 'Anleiterstelle')], 40))
    o.append(text(880, 320, 'Brüstung > 8 m über Gelände:', 14, TINTE, 'start', 600))
    o.append(text(880, 342, 'Zu- oder Durchfahrt nötig', 14, TINTE2))
    o.append(text(880, 364, '(§ 5 Abs. 1 MBO)', 14, TINTE2))
    return svg(1200, 560, ''.join(o), 'Zweiter Rettungsweg über die Feuerwehr: Zufahrt, Aufstellfläche und Anleiterstellen im Lageplan')


def rettungswege_grundrisse():
    o = [kopfzeile(1200, 'Erschließung und Rettungswege im Geschoss (schematisch)')]
    w, h, y = 340, 190, 120

    def kern(x, yy, ww=50, hh=70, sicher=False):
        return rect(x, yy, ww, hh, FLIEDER_HELL if sicher else 'url(#punkte)', VIOLETT if sicher else TINTE, 2 if sicher else 1.4)

    # 1 Zweispänner
    x = 40
    o.append(text(x, y - 16, 'Zweispänner', 16, TINTE, 'start', 600))
    o.append(rect(x, y, w, h, '#fff', TINTE, 2) + kern(x + w / 2 - 25, y + 60) + linie(x + w / 2 - 25, y, x + w / 2 - 25, y + h) + linie(x + w / 2 + 25, y, x + w / 2 + 25, y + h))
    for cx in (x + 70, x + w - 70):
        o.append(f'<circle cx="{cx}" cy="{y + h}" r="6" fill="{VIOLETT}"/>')
    o.append(text(x, y + h + 30, '2. Rettungsweg: Anleiterstelle je Wohnung', 13, TINTE2))
    # 2 Laubengang
    x = 430
    o.append(text(x, y - 16, 'Laubengang', 16, TINTE, 'start', 600))
    o.append(rect(x, y, w, h - 34, '#fff', TINTE, 2) + rect(x, y + h - 34, w, 34, FLIEDER_HELLST, TINTE, 1.4))
    for i in range(1, 5):
        o.append(linie(x + i * w / 5, y, x + i * w / 5, y + h - 34))
    o.append(kern(x - 50, y + h - 70) + kern(x + w, y + h - 70))
    o.append(bemassung(x, y + h + 18, x + w * 0.62, y + h + 18, 'max. 35 m', 13, 30))
    o.append(text(x, y + h + 58, 'Brüstung zum Gang ≥ 0,90 m', 13, TINTE2))
    # 3 Sicherheitstreppenraum
    x = 820
    o.append(text(x, y - 16, 'Mittelgang, Sicherheitstreppenraum', 16, TINTE, 'start', 600))
    o.append(rect(x, y, w, h, '#fff', TINTE, 2) + rect(x, y + h / 2 - 14, w - 60, 28, FLIEDER_HELLST, TINTE, 1.2) + kern(x + w - 60, y + h / 2 - 40, 60, 80, True))
    for i in range(1, 4):
        o.append(linie(x + i * (w - 60) / 4, y, x + i * (w - 60) / 4, y + h / 2 - 14) + linie(x + i * (w - 60) / 4, y + h / 2 + 14, x + i * (w - 60) / 4, y + h))
    o.append(bemassung(x + w - 60 - 15 * 7, y + h + 18, x + w - 60, y + h + 18, 'max. 15 m', 13, 30))
    o.append(text(x, y + h + 58, 'kein zweiter Rettungsweg nötig', 13, TINTE2))
    o.append(legende(40, 430, [(lambda x, y: rect(x, y, 32, 18, 'url(#punkte)', TINTE, 1.2), 'notwendiger Treppenraum'),
                               (lambda x, y: rect(x, y, 32, 18, FLIEDER_HELL, VIOLETT, 2), 'Sicherheitstreppenraum'),
                               (lambda x, y: f'<circle cx="{x + 16}" cy="{y + 9}" r="6" fill="{VIOLETT}"/>', 'Anleiterstelle Feuerwehr')], 34))
    o.append(text(560, 450, 'Maße nach MBO: 35 m bis zum Ausgang in den Treppenraum (§ 35 Abs. 2),', 13, TINTE2))
    o.append(text(560, 470, '15 m Flur mit einer Fluchtrichtung zum Sicherheitstreppenraum (§ 36 Abs. 3).', 13, TINTE2))
    return svg(1200, 540, ''.join(o), 'Erschließungstyp und Rettungswege im Grundriss: Zweispänner, Laubengang und Sicherheitstreppenraum')


def main():
    schreibe('bplan-ausschnitt-de.svg', bplan_ausschnitt())
    schreibe('grz-gfz-tiefgarage-de.svg', grz_tiefgarage())
    schreibe('bplan-digital-de.svg', bplan_digital())
    schreibe('paragraf-30-34-35-de.svg', paragraf_30_34_35())
    schreibe('umgebung-34-lageplan-de.svg', umgebung_34_lageplan())
    schreibe('rahmen-34-de.svg', rahmen_34())
    schreibe('bad-bewegungsflaechen-de.svg', bad_bewegungsflaechen())
    schreibe('wohnung-barrierefrei-de.svg', wohnung_barrierefrei())
    schreibe('feuerwehr-lageplan-de.svg', feuerwehr_lageplan())
    schreibe('rettungswege-grundrisse-de.svg', rettungswege_grundrisse())
