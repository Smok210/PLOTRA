"""Zeichnungen für Paket 5 (Artikel #27, #28, #29). Wird von grafiken.py aufgerufen."""
from grafiken import (FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, kopfzeile, linie, platte, poly,
                      rect, schreibe, signal, svg, text, MIX_A)


def titel_xplanung():
    """Links ein Planblatt mit Baugrenze und Nutzungsschablone, rechts dieselben Inhalte als Objektbaum."""
    o = [rect(110, 150, 430, 380, '#fff', TINTE, 2.4)]
    o.append(poly([(150, 200), (500, 190), (510, 480), (160, 490)], '#fff', VIOLETT, 2.2))
    o.append(poly([(200, 250), (450, 243), (458, 430), (208, 438)], FLIEDER_HELLST, TINTE, 1.6, 'stroke-dasharray="10 5"'))
    o.append(rect(270, 300, 120, 72, '#fff', TINTE, 1.4) + linie(330, 300, 330, 372, TINTE, 1) + linie(270, 336, 390, 336, TINTE, 1))
    o.append(linie(580, 340, 660, 340, VIOLETT, 2, 'marker-end="url(#pfeil)"'))
    zeilen = [(0, 300), (1, 240), (2, 180), (2, 200), (2, 150), (1, 220), (2, 170), (2, 190), (0, 260)]
    for i, (e, w) in enumerate(zeilen):
        y = 170 + i * 40
        x = 700 + e * 36
        hv = i in (3, 4)
        o.append(rect(x, y, w, 22, FLIEDER_HELL if hv else '#fff', VIOLETT if hv else TINTE2, 1.3, 'rx="5"'))
        if e:
            o.append(linie(x - 20, y - 18, x - 20, y + 11, TINTE2, 1) + linie(x - 20, y + 11, x, y + 11, TINTE2, 1))
    o.append(signal(1010, 170))
    return svg(1200, 675, ''.join(o), 'XPlanung: Bebauungsplan als Zeichnung links und als strukturierte Daten rechts', raster=True)


def titel_rules():
    """Links Normtext als Zeilen mit markierter Regel, rechts Schnitt mit Abstandsfläche als geprüfte Bedingung."""
    o = []
    for i in range(10):
        w = 360 - (i * 37) % 120
        hv = i in (3, 4)
        o.append(rect(110, 170 + i * 34, w, 14, FLIEDER_HELL if hv else '#E3E7E6', 'none', 0, 'rx="4"'))
    o.append(rect(100, 268, 380, 64, 'none', VIOLETT, 1.8, 'rx="8"'))
    o.append(linie(520, 300, 600, 300, VIOLETT, 2, 'marker-end="url(#pfeil)"'))
    gy = 500
    o.append(linie(640, gy, 1110, gy, TINTE, 2))
    o.append(rect(820, gy - 260, 150, 260, '#fff', TINTE, 2.4))
    for k in range(1, 4):
        o.append(linie(820, gy - k * 65, 970, gy - k * 65, TINTE, 0.9))
    o.append(rect(716, gy - 8, 104, 8, 'url(#schraffur)', VIOLETT, 1.2))
    o.append(f'<circle cx="1040" cy="300" r="22" fill="{FLIEDER_HELL}" stroke="{VIOLETT}" stroke-width="1.8"/>'
             f'<path d="M1030 300 l7 8 l13 -16" fill="none" stroke="{VIOLETT}" stroke-width="2.4"/>')
    o.append(signal(970, gy - 260))
    return svg(1200, 675, ''.join(o), 'Rules as Code: Normtext mit markierter Regel wird zur geprüften Abstandsfläche im Schnitt', raster=True)


def titel_genai():
    """Links Sprechblasen (Sprachmodell), rechts maßhaltige Geschossplatte, dazwischen Prüfpunkt."""
    o = []
    for i, (x, y, w, hv) in enumerate(((110, 180, 330, False), (170, 290, 300, True), (110, 400, 280, False))):
        o.append(rect(x, y, w, 80, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE2, 1.6, 'rx="18"'))
        for k in range(2):
            o.append(rect(x + 22, y + 22 + k * 22, w - 60 - k * 70, 10, '#D5DBD9' if not hv else FLIEDER_HELL, 'none', 0, 'rx="4"'))
    o.append(linie(500, 335, 560, 335, TINTE2, 1.6, 'marker-end="url(#pfeil)"'))
    o.append(f'<circle cx="600" cy="335" r="26" fill="#fff" stroke="{VIOLETT}" stroke-width="2"/>'
             f'<path d="M588 335 l8 9 l15 -18" fill="none" stroke="{VIOLETT}" stroke-width="2.4"/>')
    o.append(linie(640, 335, 690, 335, VIOLETT, 1.6, 'marker-end="url(#pfeil)"'))
    o.append(platte(720, 250, MIX_A[:2], 400, 170))
    o.append(signal(1120, 250))
    return svg(1200, 675, ''.join(o), 'Generative KI und parametrisches Design: Sprachmodell-Vorschlag, Prüfung und maßhaltige Geschossplatte', raster=True)


def main():
    schreibe('titel-xplanung.svg', titel_xplanung())
    schreibe('titel-rules-as-code.svg', titel_rules())
    schreibe('titel-genai-parametrisch.svg', titel_genai())
    main_p5_rac()
    main_p5_g29()
    main_p5_xp()


# ---------- #28 Rules as Code (EN) ----------

def rac_anatomie():
    o = [kopfzeile(1200, 'Anatomy of a building code rule: § 6 MBO setbacks (paraphrased)')]
    o.append(rect(60, 80, 1080, 70, '#F1F3F2', 'none', 0, 'rx="8"'))
    o.append(text(80, 110, 'In front of external walls of buildings, setback zones must be kept free.', 16, TINTE, 'start', 500))
    o.append(text(80, 136, 'Depth 0.4 H, at least 3 m. Roofs below 70° count one third.', 16, TINTE, 'start', 500))
    teile = [('Condition', ['external wall', 'of a building'], 330, '#fff'), ('Consequence', ['keep zone free'], 560, '#fff'),
             ('Parameters', ['0.4 · 3 m', '70° · 1/3'], 160, FLIEDER_HELL),
             ('Exceptions', ['0.2 H commercial/industrial', '3 m: GK 1–2, ≤ 3 storeys', 'wall on the boundary'], 0, 'url(#punkte)'),
             ('References', ['zoning plan, § 34 BauGB', 'bylaws, § 67 MBO'], 0, 'url(#punkte)')]
    for i, (n, zeilen, ziel, f) in enumerate(teile):
        x = 60 + i * 220
        o.append(rect(x, 230, 200, 150, f, VIOLETT if i == 2 else TINTE, 1.6, 'rx="10"'))
        o.append(rect(x + 10, 244, 180, 26, '#fff', 'none', 0, 'rx="4"') + text(x + 100, 262, n, 15, TINTE, 'middle', 700))
        for k, z in enumerate(zeilen):
            o.append(rect(x + 10, 284 + k * 28, 180, 22, '#fff', 'none', 0, 'rx="4"') + text(x + 100, 300 + k * 28, z, 13, TINTE, 'middle'))
    o.append(f'<path d="M720 400 l0 12 l420 0 l0 -12" fill="none" stroke="{VIOLETT}" stroke-width="1.4"/>')
    o.append(text(930, 440, 'not always computable', 14, VIOLETT, 'middle', 600))
    return svg(1200, 480, ''.join(o), 'Rules as code: anatomy of the setback rule in § 6 MBO')


def rac_ablauf():
    o = [kopfzeile(1200, 'Automated building code checking: from legal text to explained result')]
    o.append('<g transform="translate(0,60)">')
    boxen = [('Legal text', 'version, date'), ('Coded rule', 'inputs, formula, source'), ('Test cases', 'checked by hand'),
             ('Check on geometry', 'per wall, per floor'), ('Result', 'value, rule, version')]
    for i, (a, b) in enumerate(boxen):
        x = 40 + i * 230
        hv = i == 4
        o.append(rect(x, 110, 200, 84, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE, 1.6, 'rx="10"'))
        o.append(text(x + 100, 146, a, 16, TINTE, 'middle', 700) + text(x + 100, 172, b, 13, TINTE2, 'middle'))
        if i < 4:
            o.append(linie(x + 202, 152, x + 228, 152, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(f'<path d="M140 196 L140 310 L360 310" fill="none" stroke="{TINTE2}" stroke-width="1.4" marker-end="url(#pfeil)"/>')
    o.append(rect(370, 270, 420, 84, 'url(#punkte)', TINTE, 1.4, 'rx="10"'))
    o.append(rect(384, 280, 392, 64, '#fff', 'none', 0, 'rx="6"'))
    o.append(text(580, 304, 'Human judgement', 16, TINTE, 'middle', 700) + text(580, 330, '§ 34 BauGB fitting in · § 31(2) BauGB · § 67 MBO', 13, TINTE2, 'middle'))
    o.append(f'<path d="M792 312 L1060 312 L1060 198" fill="none" stroke="{VIOLETT}" stroke-width="1.4" marker-end="url(#pfeil)"/>')
    o.append(text(925, 302, 'marked as open, not decided', 13, VIOLETT, 'middle', 600))
    o.append(f'<path d="M1060 108 C1060 60 560 60 560 106" fill="none" stroke="{TINTE2}" stroke-width="1.4" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>')
    o.append(text(810, 62, 'new legal version → rerun', 13, TINTE2, 'middle'))
    o.append('</g>')
    return svg(1200, 440, ''.join(o), 'Automated building code checking: flow from legal text to coded rule, test cases and explained result')


def main_p5_rac():
    schreibe('rules-anatomie-en.svg', rac_anatomie())
    schreibe('rules-ablauf-en.svg', rac_ablauf())


# ---------- #29 Generative KI vs. parametrisch ----------
G29 = {
    'de': {'v_titel': 'Generatives Design und generative KI: zwei Verfahren', 'links': 'Generatives (parametrisches) Design', 'rechts': 'Generative KI',
           'l': ['Parameter und Regeln', 'Variantengenerator', 'Bewertung', 'Geometrie und Kennzahlen'], 'r': ['Trainingsdaten und Prompt', 'gelerntes Modell', 'wahrscheinliche Fortsetzung', 'Text, Code oder Bild'],
           'bruecke': 'übersetzt Anforderungen in Parameter',
           'b_titel': 'Faktencheck (konstruiertes Beispiel): Wohnfläche je Geschoss, Riegel 60 × 13 m', 'balken': [('behauptet (Text)', 715, '12 WE'), ('nachgerechnet', 655, '12 WE'), ('korrigiert', 570, '10 WE')],
           'budget': 'verfügbar 585 m² (780 m² BGF × 0,75)', 'ueber': 'über Budget',
           'a_titel': 'Sprachmodell übersetzt, Engine rechnet, Regeln prüfen', 'schritte': ['Briefing, Satzung', 'Sprachmodell übersetzt', 'Mensch prüft', 'Engine rechnet', 'Regelprüfung', 'Bericht'],
           'rueck': 'Verstoß → neue Variante', 'nur': 'nur Zahlen aus Engine und Prüfung'},
    'en': {'v_titel': 'Generative design and generative AI: two different methods', 'links': 'Generative (parametric) design', 'rechts': 'Generative AI',
           'l': ['parameters and rules', 'option generator', 'evaluation', 'geometry and metrics'], 'r': ['training data and prompt', 'learned model', 'probable continuation', 'text, code or image'],
           'bruecke': 'translates requirements into parameters',
           'b_titel': 'Fact check (constructed example): living area per floor, bar 60 × 13 m', 'balken': [('claimed (text)', 715, '12 units'), ('recalculated', 655, '12 units'), ('corrected', 570, '10 units')],
           'budget': 'available 585 m² (780 m² GFA × 0.75)', 'ueber': 'over budget',
           'a_titel': 'Language model translates, engine calculates, rules check', 'schritte': ['brief, bylaw', 'LLM translates', 'human checks', 'engine calculates', 'rule check', 'report'],
           'rueck': 'violation → new option', 'nur': 'only numbers from engine and check'},
}


def g29_vergleich(L):
    t = G29[L]
    o = [kopfzeile(1200, t['v_titel'])]
    for spalte, (kopf, eintraege) in enumerate(((t['links'], t['l']), (t['rechts'], t['r']))):
        x = 110 + spalte * 640
        o.append(text(x + 170, 100, kopf, 17, VIOLETT if spalte == 0 else TINTE, 'middle', 700))
        for i, e in enumerate(eintraege):
            y = 125 + i * 90
            letzte = i == 3
            o.append(rect(x, y, 340, 60, FLIEDER_HELLST if (letzte and spalte == 0) else ('url(#punkte)' if spalte == 1 and i == 1 else '#fff'),
                          VIOLETT if spalte == 0 else TINTE, 1.6, 'rx="10"'))
            if spalte == 1 and i == 1:
                o.append(rect(x + 70, y + 16, 200, 28, '#fff', 'none', 0, 'rx="4"'))
            o.append(text(x + 170, y + 36, e, 15, TINTE, 'middle', 600))
            if i < 3:
                o.append(linie(x + 170, y + 62, x + 170, y + 88, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(f'<path d="M750 245 C640 245 560 175 452 160" fill="none" stroke="{VIOLETT}" stroke-width="1.6" stroke-dasharray="7 4" marker-end="url(#pfeil)"/>')
    o.append(text(600, 290, t['bruecke'], 13, VIOLETT, 'middle', 600))
    return svg(1200, 520, ''.join(o), t['v_titel'])


def g29_balken(L):
    t = G29[L]
    o = [kopfzeile(1200, t['b_titel'])]
    x0, sk = 300, 0.95
    for i, (lab, v, we) in enumerate(t['balken']):
        y = 130 + i * 90
        w = v * sk
        o.append(text(x0 - 20, y + 32, lab, 15, TINTE, 'end', 600))
        innen = min(v, 585) * sk
        o.append(rect(x0, y, innen, 50, FLIEDER_HELLST if i == 2 else '#fff', VIOLETT if i == 2 else TINTE, 1.6))
        if v > 585:
            o.append(rect(x0 + innen, y, w - innen, 50, 'url(#schraffur)', VIOLETT, 1.6))
        tx = max(x0 + w, x0 + 585 * sk) + 14
        o.append(text(tx, y + 24, f'{v} m²', 15, TINTE, 'start', 700, True) + text(tx, y + 44, we, 13, TINTE2))
    bx = x0 + 585 * sk
    o.append(linie(bx, 110, bx, 410, VIOLETT, 1.8, 'stroke-dasharray="8 5"'))
    o.append(text(bx, 440, t['budget'], 14, VIOLETT, 'middle', 600))
    o.append(rect(x0, 470, 22, 16, 'url(#schraffur)', VIOLETT, 1.2) + text(x0 + 32, 483, t['ueber'], 13, TINTE2))
    return svg(1200, 510, ''.join(o), t['b_titel'])


def g29_ablauf(L):
    t = G29[L]
    o = [kopfzeile(1200, t['a_titel'])]
    for i, s_ in enumerate(t['schritte']):
        x = 30 + i * 192
        llm = i in (1, 5)
        o.append(rect(x, 150, 172, 70, 'url(#punkte)' if llm else ('#fff' if i != 4 else FLIEDER_HELLST), VIOLETT if i == 4 else TINTE, 1.6, 'rx="10"'))
        if llm:
            o.append(rect(x + 6, 168, 160, 34, '#fff', 'none', 0, 'rx="4"'))
        o.append(text(x + 86, 191, s_, 13 if len(s_) > 18 else 14, TINTE, 'middle', 600))
        if i < 5:
            o.append(linie(x + 174, 185, x + 190, 185, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(f'<path d="M884 222 C884 300 700 300 700 224" fill="none" stroke="{VIOLETT}" stroke-width="1.5" stroke-dasharray="6 4" marker-end="url(#pfeil)"/>')
    o.append(text(792, 312, t['rueck'], 13, VIOLETT, 'middle', 600))
    o.append(f'<path d="M1076 148 l0 -18 l-470 0 l0 18" fill="none" stroke="{TINTE2}" stroke-width="1.2"/>')
    o.append(text(841, 120, t['nur'], 13, TINTE2, 'middle'))
    o.append(rect(30, 360, 22, 16, 'url(#punkte)', TINTE, 1.2) + text(62, 373, 'Sprachmodell' if L == 'de' else 'language model', 13, TINTE2))
    return svg(1200, 400, ''.join(o), t['a_titel'])


def main_p5_g29():
    for L in ('de', 'en'):
        schreibe(f'genai-vergleich-{L}.svg', g29_vergleich(L))
        schreibe(f'genai-faktencheck-{L}.svg', g29_balken(L))
        schreibe(f'genai-ablauf-{L}.svg', g29_ablauf(L))


# ---------- #27 XPlanung (DE) ----------
from grafiken import bemassung  # noqa: E402


def xp_modell():
    o = [kopfzeile(1200, 'XPlanung-Datenmodell am Beispiel (konstruiert, Werte erfunden)')]
    s, x0, y0 = 9, 90, 120
    o.append(rect(x0 - 30, y0 - 30, 50 * s + 60, 40 * s + 60, 'none', TINTE, 3.2))
    o.append(text(x0 - 30, y0 - 40, 'raeumlicherGeltungsbereich', 12, TINTE, 'start', 600, True))
    o.append(rect(x0, y0, 50 * s, 40 * s, FLIEDER_HELLST, VIOLETT, 1.6))
    o.append(rect(x0 + 2.5 * s, y0 + 12 * s, 45 * s, 16 * s, 'none', TINTE, 2, 'stroke-dasharray="10 5"'))
    o.append(bemassung(x0 + 2.5 * s, y0 + 30 * s, x0 + 47.5 * s, y0 + 30 * s, '45 m', 13, 16))
    o.append(bemassung(x0 + 47.5 * s, y0 + 12 * s, x0 + 47.5 * s, y0 + 28 * s, '16 m', 13, -16))
    o.append(text(x0 + 25 * s, y0 + 8 * s, 'BP_BaugebietsTeilFlaeche', 12, VIOLETT, 'middle', 600, True))
    o.append(text(x0 + 25 * s, y0 + 20 * s + 5, 'BP_BauGrenze', 12, TINTE, 'middle', 600, True))
    o.append(rect(x0 - 30, y0 + 40 * s + 34, 50 * s + 60, 24, '#ECEEED', 'none', 0) + text(x0 + 25 * s, y0 + 40 * s + 51, 'Straße', 12, TINTE2, 'middle'))
    bx = 640
    def kasten(x, y, w, kopf, zeilen, hv=False):
        h = 34 + 20 * len(zeilen)
        r = rect(x, y, w, h, FLIEDER_HELLST if hv else '#fff', VIOLETT if hv else TINTE, 1.6, 'rx="8"') + text(x + 12, y + 22, kopf, 14, TINTE, 'start', 700, True)
        for i, z in enumerate(zeilen):
            r += text(x + 12, y + 44 + i * 20, z, 12, TINTE2, 'start', 400, True)
        return r
    o.append(kasten(bx + 120, 90, 300, 'BP_Plan', ['planArt 1000 (BPlan)', 'rechtsstand 4000 (in Kraft)']))
    o.append(linie(bx + 270, 164, bx + 270, 190, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(kasten(bx + 120, 192, 300, 'BP_Bereich', []))
    o.append(linie(bx + 270, 226, bx + 270, 250, TINTE, 1.2))
    o.append(linie(bx + 90, 250, bx + 450, 250, TINTE, 1.2))
    for xx in (bx + 90, bx + 450):
        o.append(linie(xx, 250, xx, 268, TINTE, 1.2, 'marker-end="url(#pfeil)"'))
    o.append(kasten(bx - 20, 270, 250, 'BP_BaugebietsTeilFlaeche', ['GFZ 1.2', 'GRZ 0.4', 'Z 4', 'besondereArt 1200 (WA)', 'bauweise 1000 (offen)'], True))
    o.append(kasten(bx + 330, 270, 210, 'BP_BauGrenze', ['position: Linie']))
    o.append(linie(bx + 105, 444, bx + 105, 470, TINTE, 1.2, 'stroke-dasharray="5 3" marker-end="url(#pfeil)"'))
    o.append(text(bx + 115, 462, 'refTextInhalt', 11, TINTE2, 'start', 400, True))
    o.append(kasten(bx - 20, 472, 250, 'XP_TextAbschnitt', ['text: …']))
    o.append(linie(x0 + 50 * s + 4, y0 + 60, bx - 22, 300, VIOLETT, 1, 'stroke-dasharray="3 4"'))
    o.append(linie(x0 + 47.5 * s, y0 + 12 * s, bx + 328, 300, TINTE2, 1, 'stroke-dasharray="3 4"'))
    return svg(1200, 600, ''.join(o), 'XPlanung Datenmodell: Plan, Bereich, Baugebietsteilfläche und Baugrenze als Objekte')


def xp_stufen():
    o = [kopfzeile(1200, 'Scan, Rasterplan mit Umring, vollvektoriell: was maschinenlesbar ist')]
    titel = ['Scan (PDF)', 'XPlanung mit Rasterdarstellung', 'XPlanung vollvektoriell']
    lesbar = ['maschinenlesbar: nichts', 'maschinenlesbar: Geltungsbereich, Metadaten', 'maschinenlesbar: Festsetzungen als Objekte']
    for i in range(3):
        x = 40 + i * 390
        o.append(text(x + 175, 92, titel[i], 15, TINTE, 'middle', 700))
        g = []
        if i < 2:
            g.append(rect(0, 0, 300, 200, '#ECEEED', TINTE2, 1))
            g.append(rect(60, 50, 180, 100, 'none', TINTE2, 1.4, 'stroke-dasharray="8 4"'))
            g.append(rect(110, 80, 80, 40, '#fff', TINTE2, 1) + linie(150, 80, 150, 120, TINTE2, 0.8) + linie(110, 100, 190, 100, TINTE2, 0.8))
            g.append(text(130, 96, 'WA', 10, TINTE2, 'middle') + text(170, 96, '0,4', 10, TINTE2, 'middle') + text(130, 115, '1,2', 10, TINTE2, 'middle') + text(170, 115, 'IV', 10, TINTE2, 'middle'))
            tr = 'rotate(-4 150 100)' if i == 0 else ''
            o.append(f'<g transform="translate({x + 25},115) {tr}">{"".join(g)}</g>')
            if i == 1:
                o.append(rect(x + 20, 110, 310, 210, 'none', VIOLETT, 3))
                o.append(text(x + 175, 345, 'refScan → Bild', 12, VIOLETT, 'middle', 600, True))
        else:
            o.append(rect(x + 25, 115, 300, 200, FLIEDER_HELLST, VIOLETT, 1.6))
            o.append(rect(x + 85, 165, 180, 100, 'none', TINTE, 1.8, 'stroke-dasharray="8 4"'))
            o.append(rect(x + 25, 290, 300, 25, '#ECEEED', 'none', 0))
            for k, lab in enumerate(('GRZ 0.4', 'GFZ 1.2', 'Z 4')):
                o.append(rect(x + 40 + k * 95, 126, 84, 24, '#fff', VIOLETT, 1.2, 'rx="12"') + text(x + 82 + k * 95, 143, lab, 12, TINTE, 'middle', 600, True))
        o.append(text(x + 175, 372, lesbar[i], 13, VIOLETT if i else TINTE2, 'middle', 600))
    o.append(rect(40, 395, 1120, 36, 'url(#punkte)', TINTE, 1.2, 'rx="6"') + rect(300, 401, 600, 24, '#fff', 'none', 0, 'rx="4"'))
    o.append(text(600, 418, 'Bewertung bleibt beim Menschen: Ausnahmen, Befreiungen, Landesrecht', 14, TINTE, 'middle', 600))
    return svg(1200, 450, ''.join(o), 'XPlanung Rasterplan, Umring und Vektorplan im Vergleich')


def xp_ablauf():
    o = [kopfzeile(1200, 'XPlanung in der Machbarkeitsstudie: vom Flurstück zu GRZ, GFZ und Baufenster')]
    def k(x, y, w, h, zeilen, auto=True, hv=False):
        r = rect(x, y, w, h, FLIEDER_HELLST if hv else ('#fff' if auto else '#ECEEED'), VIOLETT if auto else TINTE2, 1.6, 'rx="10"')
        for i, z in enumerate(zeilen):
            r += text(x + w / 2, y + h / 2 + 5 + (i - (len(zeilen) - 1) / 2) * 20, z, 13, TINTE, 'middle', 600 if i == 0 else 400)
        return r
    o.append(k(30, 170, 170, 70, ['Flurstück (ALKIS)', '2.000 m²']))
    o.append(k(230, 170, 190, 70, ['Geltungsbereich', 'verschneiden']))
    o.append(poly([(510, 160), (570, 205), (510, 250), (450, 205)], '#fff', TINTE, 1.6) + text(510, 210, 'vektoriell?', 12, TINTE, 'middle', 600))
    o.append(linie(202, 205, 228, 205, TINTE, 1.4, 'marker-end="url(#pfeil)"') + linie(422, 205, 448, 205, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(k(620, 90, 230, 60, ['GRZ · GFZ · Z auslesen', 'Baugrenze übernehmen']))
    o.append(k(620, 260, 230, 60, ['Werte vom Bild ablesen', 'Baugrenze nachzeichnen'], auto=False))
    o.append(f'<path d="M510 160 L510 120 L618 120" fill="none" stroke="{TINTE}" stroke-width="1.4" marker-end="url(#pfeil)"/>' + text(522, 112, 'ja', 12, TINTE2))
    o.append(f'<path d="M510 250 L510 290 L618 290" fill="none" stroke="{TINTE}" stroke-width="1.4" marker-end="url(#pfeil)"/>' + text(522, 310, 'nein (Raster)', 12, TINTE2))
    o.append(k(900, 150, 270, 110, ['GR 800 m² · GF 2.400 m²', 'Baufenster 720 m²', 'Ø 600 m² je Geschoss'], hv=True))
    o.append(f'<path d="M852 120 L875 120 L875 190 L898 190" fill="none" stroke="{TINTE}" stroke-width="1.4" marker-end="url(#pfeil)"/>')
    o.append(f'<path d="M852 290 L875 290 L875 220 L898 220" fill="none" stroke="{TINTE}" stroke-width="1.4" marker-end="url(#pfeil)"/>')
    o.append(rect(30, 350, 1140, 50, '#ECEEED', TINTE2, 1.2, 'rx="8"'))
    o.append(text(600, 381, 'bleibt Bewertung: textliche Festsetzungen, Ausnahmen, § 19 Abs. 4 BauNVO, Vollgeschoss nach Landesrecht, Änderungspläne', 13, TINTE, 'middle', 600))
    o.append(rect(30, 418, 22, 14, '#fff', VIOLETT, 1.4) + text(60, 430, 'automatisierbar', 12, TINTE2) + rect(190, 418, 22, 14, '#ECEEED', TINTE2, 1.2) + text(220, 430, 'Handarbeit', 12, TINTE2))
    return svg(1200, 450, ''.join(o), 'XPlanung in der Machbarkeitsstudie: Ablauf vom Flurstück zu GRZ, GFZ und Baufenster')


def main_p5_xp():
    schreibe('xplanung-modell-de.svg', xp_modell())
    schreibe('xplanung-stufen-de.svg', xp_stufen())
    schreibe('xplanung-ablauf-de.svg', xp_ablauf())
