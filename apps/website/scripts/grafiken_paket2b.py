"""Zeichnungen für Paket 2 im Text: #14 Stellplätze, #17 German building code, #21 Residualwert."""
from grafiken import (BESTAND, FLIEDER, FLIEDER_HELL, FLIEDER_HELLST, TINTE, TINTE2, VIOLETT, bemassung, kopfzeile, linie,
                      poly, rect, schreibe, signal, svg, text)

STRASSE = '#F6F7F7'


# ---------- #14 ----------

def tg_raster():
    o = [kopfzeile(1200, 'Tiefgarage: Stellplätze 2,50 × 5,00 m an einer 5,50 m breiten Fahrgasse')]
    s, x0, y0 = 32, 80, 110  # px je m
    o.append(rect(x0, y0 + 5 * s, 10 * s, 5.5 * s, STRASSE, 'none', 0) + text(x0 + 5 * s, y0 + 7.95 * s, 'Fahrgasse 5,50 m', 14, TINTE2, 'middle'))
    for reihe, yy in ((0, y0), (1, y0 + 10.5 * s)):
        for i in range(4):
            x = x0 + i * 2.5 * s
            hl = (reihe == 0 and i == 1)
            o.append(rect(x, yy, 2.5 * s, 5 * s, FLIEDER_HELL if hl else '#fff', VIOLETT if hl else TINTE, 2 if hl else 1.4))
            if i % 2 == 1:
                o.append(rect(x + 2.5 * s - 6, yy + (0 if reihe == 0 else 5 * s - 12), 12, 12, TINTE, 'none', 0))
    o.append(rect(x0 + 2.5 * s, y0 + 5 * s, 2.5 * s, 2.75 * s, FLIEDER_HELLST, VIOLETT, 1.4, 'stroke-dasharray="6 4"'))
    o.append(text(x0 + 3.75 * s, y0 + 6.6 * s, '≈ 19,4 m²', 14, VIOLETT, 'middle', 600, True))
    o.append(bemassung(x0 - 30, y0, x0 - 30, y0 + 5 * s, '', 12) + text(x0 - 40, y0 + 2.5 * s + 5, '5,00', 13, TINTE, 'end', 500, True))
    o.append(bemassung(x0 - 30, y0 + 5 * s, x0 - 30, y0 + 10.5 * s, '', 12) + text(x0 - 40, y0 + 7.75 * s + 5, '5,50', 13, TINTE, 'end', 500, True))
    o.append(bemassung(x0 - 30, y0 + 10.5 * s, x0 - 30, y0 + 15.5 * s, '', 12) + text(x0 - 40, y0 + 13 * s + 5, '5,00', 13, TINTE, 'end', 500, True))
    o.append(bemassung(x0 + 2.5 * s, y0 - 18, x0 + 5 * s, y0 - 18, '2,50', 13))
    o.append(text(x0 + 10 * s + 30, y0 + 7.95 * s, 'Modultiefe 15,50 m', 15, TINTE, 'start', 600))
    # Tabelle § 5 M-GarVO
    tx, ty = 760, 140
    o.append(text(tx, ty, 'Fahrgasse bei 90°-Aufstellung (§ 5 M-GarVO)', 15, TINTE, 'start', 600))
    for i, (b, f) in enumerate((('Stellplatzbreite', 'Fahrgasse'), ('2,30 m', '6,50 m'), ('2,40 m', '6,00 m'), ('2,50 m', '5,50 m'))):
        y = ty + 36 + i * 32
        w = 600 if i == 0 else 400
        o.append(text(tx, y, b, 15, TINTE if i else TINTE2, 'start', w, i > 0) + text(tx + 190, y, f, 15, TINTE if i else TINTE2, 'start', w, i > 0))
    o.append(text(tx, ty + 200, '2,50 × 7,75 m = Stellplatz plus halbe Fahrgasse', 14, TINTE2))
    o.append(text(tx, ty + 222, 'ohne Rampe, Wände, Stützen und Nebenflächen', 14, TINTE2))
    return svg(1200, 640, ''.join(o), 'Garagenverordnung Stellplatzmaße: Tiefgarage mit 90-Grad-Stellplätzen 2,50 mal 5,00 m an einer 5,50 m breiten Fahrgasse')


def rampe():
    o = [kopfzeile(1200, 'Tiefgaragenrampe im Schnitt: Vorfläche und Rampe nach M-GarVO')]
    sx, sz, x0, y0 = 40, 60, 80, 200  # px je m (horizontal, vertikal)
    # Straße
    o.append(linie(x0 - 60, y0, x0, y0, TINTE, 2.4) + text(x0 - 30, y0 - 12, 'Straße', 13, TINTE2, 'middle'))
    pts = [(x0, y0), (x0 + 3 * sx, y0 + 0.15 * sz), (x0 + 22 * sx, y0 + 3.0 * sz), (x0 + 26 * sx, y0 + 3.0 * sz)]
    o.append(f'<polyline points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in pts)}" fill="none" stroke="{TINTE}" stroke-width="2.4"/>')
    o.append(poly(pts + [(x0 + 26 * sx, y0 + 3.6 * sz), (x0, y0 + 3.6 * sz)], 'url(#schraffur-grau)', 'none', 0, 'opacity="0.35"'))
    # Decke der Garage
    o.append(linie(x0 + 22 * sx, y0 + 3.0 * sz - 2.0 * sz, x0 + 26 * sx, y0 + 3.0 * sz - 2.0 * sz, TINTE, 2))
    o.append(bemassung(x0 + 24 * sx, y0 + 3.0 * sz, x0 + 24 * sx, y0 + 1.0 * sz, '', 12) + text(x0 + 24 * sx + 10, y0 + 2.0 * sz + 5, 'lichte Höhe ≥ 2,00 m', 13, TINTE, 'start', 500))
    o.append(text(x0 + 1.5 * sx, y0 - 14, '≤ 5 %, ≥ 3 m', 13, VIOLETT, 'middle', 600, True))
    o.append(text(x0 + 12.5 * sx, y0 + 1.2 * sz, '≤ 15 % · 19 m', 14, VIOLETT, 'middle', 600, True))
    o.append(text(x0, y0 + 30, '±0,00', 13, TINTE, 'start', 500, True) + text(x0 + 22 * sx, y0 + 3.0 * sz + 26, '−3,00', 13, TINTE, 'middle', 500, True))
    o.append(bemassung(x0, y0 + 3.9 * sz, x0 + 22 * sx, y0 + 3.9 * sz, '22,00 m', 13, 30))
    o.append(text(x0, y0 + 4.6 * sz, 'Annahme: 3,0 m Höhenunterschied; Ausrundungen nicht dargestellt. Vorfläche § 4 Abs. 2, Rampe § 4 Abs. 1 M-GarVO.', 13, TINTE2))
    return svg(1200, 520, ''.join(o), 'Rampenneigung Tiefgarage nach M-GarVO: Vorfläche 3 m mit 5 Prozent und Rampe 19 m mit 15 Prozent')


def stellplatz_szenarien():
    o = [kopfzeile(1200, 'Stellplatzschlüssel und GRZ II: vier Szenarien auf 2.000 m²')]
    s = 4.6
    szen = [('25 oberirdisch', 0.59, 'ober', 25), ('25 in Tiefgarage', 0.52, 'tg', 25), ('13 oberirdisch', 0.47, 'ober', 13), ('keine Stellplätze', 0.33, 'keine', 0)]
    for i, (name, grz, art, n) in enumerate(szen):
        px, py = 40 + i * 290, 100
        o.append(rect(px, py, 50 * s, 40 * s, '#fff', VIOLETT, 1.8, 'stroke-dasharray="7 4"'))
        if art == 'tg':
            o.append(rect(px + 4 * s, py + 3 * s, 42 * s, 31 * s, FLIEDER_HELLST, VIOLETT, 1.2, 'stroke-dasharray="5 3"'))
            o.append(rect(px + 46 * s - 3.5 * s, py + 18 * s, 3.5 * s, 22 * s, FLIEDER_HELL, VIOLETT, 1))
        for (bx, by) in ((5, 4), (5, 25.6)):
            o.append(rect(px + bx * s, py + by * s, 25 * s, 12 * s * 0.8, '#fff', TINTE, 1.8))
        if art == 'ober':
            w = 16.5 if n == 25 else 9
            o.append(rect(px + 33 * s, py + 4 * s, w * s * 0.5, 30 * s, FLIEDER_HELL, VIOLETT, 1.2))
        if art == 'keine':
            o.append(rect(px + 34 * s, py + 6 * s, 8 * s, 6 * s, BESTAND, TINTE2, 1) + rect(px + 34 * s, py + 26 * s, 6 * s, 4 * s, BESTAND, TINTE2, 1))
        o.append(text(px, py + 40 * s + 28, name, 15, TINTE, 'start', 600))
        # Balken GRZ II
        by_ = py + 40 * s + 46
        bw = 220
        o.append(rect(px, by_, bw, 18, '#fff', TINTE2, 1) + rect(px, by_, bw * grz / 0.8, 18, FLIEDER_HELL, VIOLETT, 1.2))
        o.append(linie(px + bw * 0.6 / 0.8, by_ - 6, px + bw * 0.6 / 0.8, by_ + 24, TINTE, 1.6))
        o.append(text(px + bw + 8, by_ + 14, f'{grz:.2f}'.replace('.', ','), 14, TINTE, 'start', 600, True))
    o.append(linie(40, 470, 40, 488, TINTE, 1.6) + text(52, 484, 'Grenze 0,6 nach § 19 Abs. 4 BauNVO (1.200 m²)', 14, TINTE2))
    o.append(rect(480, 472, 28, 16, FLIEDER_HELL, VIOLETT, 1.2) + text(516, 485, 'Stellplätze, Tiefgarage', 14))
    o.append(rect(720, 472, 28, 16, BESTAND, TINTE2, 1) + text(756, 485, 'Nebenanlagen', 14))
    return svg(1200, 510, ''.join(o), 'Stellplatzschlüssel und GRZ II im Vergleich: vier Lagepläne mit oberirdischen Stellplätzen, Tiefgarage und ohne Stellplätze')


# ---------- #17 ----------

def regelwerk_ebenen_en():
    o = [kopfzeile(1200, 'The German building code as a layered system')]
    baender = [('Federal planning law', 'BauGB · BauNVO · PlanZV', 'What, where, how dense?', '#fff', TINTE),
               ('State building codes', '16 codes based on the model code MBO', 'How is it built?', FLIEDER_HELLST, VIOLETT),
               ('Technical rules', 'DIN standards via VV TB', 'Which technical standard?', '#fff', TINTE2),
               ('Municipal law', 'zoning plan (Bebauungsplan), local bylaws', 'What applies to this site?', FLIEDER_HELL, VIOLETT)]
    for i, (t, z, f, fill, st) in enumerate(baender):
        y = 90 + i * 110
        o.append(rect(60, y, 900, 90, fill, st, 1.6, 'rx="10"'))
        o.append(text(84, y + 36, t, 19, TINTE, 'start', 700) + text(84, y + 64, z, 15, TINTE2, 'start', 400, True))
        o.append(text(936, y + 52, f, 15, TINTE2, 'end'))
        if i == 1:
            for j, k in enumerate('BW BY BE BB HB HH HE MV NI NW RP SL SN ST SH TH'.split()):
                o.append(rect(560 + (j % 8) * 30, y + 20 + (j // 8) * 26, 26, 22, '#fff', VIOLETT, 1, 'rx="3"') + text(573 + (j % 8) * 30, y + 35 + (j // 8) * 26, k, 10, TINTE, 'middle', 600, True))
    o.append(linie(1010, 100, 1010, 500, TINTE, 1.6, 'marker-end="url(#pfeil)"'))
    o.append(text(1030, 300, 'general', 14, TINTE2) + text(1030, 320, '→ site-specific', 14, TINTE2))
    return svg(1200, 540, ''.join(o), 'German building code as a layered system: federal planning law, 16 state codes, technical rules and municipal law')


def genehmigung_en():
    o = [kopfzeile(1200, 'Planning permission process in Germany (simplified, model code)')]
    schritte = [('Feasibility study', ''), ('Bauvorbescheid', 'preliminary decision, 3 years, § 75'),
                ('Application', 'signed by authorised person, § 65'), ('', ''), ('Building permit', 'lapses after 3 years, § 73')]
    xs = [40, 270, 500, 730, 960]
    for i, (t, z) in enumerate(schritte):
        x = xs[i]
        if i == 3:
            for j, lane in enumerate(('Exemption § 62', 'Simplified § 63', 'Full procedure § 64')):
                o.append(rect(x, 170 + j * 62, 200, 48, FLIEDER_HELLST, VIOLETT, 1.4, 'rx="8"') + text(x + 100, 200 + j * 62, lane, 14, TINTE, 'middle', 600))
            continue
        o.append(rect(x, 200, 200, 90, FLIEDER_HELL if i == 4 else '#fff', VIOLETT if i == 4 else TINTE, 1.6, 'rx="10"'))
        o.append(text(x + 100, 238, t, 16, TINTE, 'middle', 700))
        o.append(text(x + 100, 264, z, 12, TINTE2, 'middle'))
    for a, b in ((240, 270), (470, 500), (700, 730), (930, 960)):
        o.append(linie(a + 2, 245, b - 4, 245, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(rect(480, 90, 290, 60, '#fff', TINTE2, 1.2, 'rx="8" stroke-dasharray="5 4"'))
    o.append(text(625, 116, 'Municipality agreement § 36 BauGB', 13, TINTE, 'middle', 600) + text(625, 136, 'deemed given after 2 months', 13, TINTE2, 'middle'))
    o.append(text(40, 380, 'Procedures and deadlines vary by state; numbers refer to the model building code (MBO).', 14, TINTE2))
    return svg(1200, 410, ''.join(o), 'German planning permission process: feasibility study, preliminary decision, application, procedure and building permit')


def abstand_hh_by_en():
    o = [kopfzeile(1200, 'Setback rules Germany compared: Hamburg and Bavaria')]
    s = 16
    for k, (land, mini, zus) in enumerate((('Hamburg', 2.5, None), ('Bavaria', 3.0, 12.0))):
        bx = 120 + k * 560
        gy = 430
        o.append(text(bx, 100, land, 18, TINTE, 'start', 700))
        o.append(linie(bx - 80, gy, bx + 460, gy, TINTE, 1.6))
        # Hauptgebäude 12 m, Flügel 6 m
        o.append(rect(bx + 120, gy - 12 * s, 140, 12 * s, '#fff', TINTE, 2))
        o.append(rect(bx + 260, gy - 6 * s, 90, 6 * s, '#fff', TINTE, 2))
        # Abstand links (Hauptgebäude) 4,80
        o.append(rect(bx + 120 - 4.8 * s, gy, 4.8 * s, 12, 'url(#schraffur)', FLIEDER, 1))
        o.append(text(bx + 120 - 2.4 * s, gy + 34, '4.80 m', 13, VIOLETT, 'middle', 600, True))
        if zus:
            o.append(linie(bx + 120 - zus * s, gy + 6, bx + 120 - 4.8 * s, gy + 6, VIOLETT, 1.6, 'stroke-dasharray="6 4"'))
            o.append(text(bx + 120 - zus * s, gy + 56, '1 H = 12.0 m (Art. 6(5a), large cities)', 12, VIOLETT, 'start'))
        # Flügel rechts: min
        o.append(rect(bx + 350, gy, mini * s, 12, 'url(#schraffur)', FLIEDER, 1))
        o.append(text(bx + 350 + mini * s / 2, gy + 34, f'{mini:.2f} m', 13, VIOLETT, 'middle', 600, True))
        o.append(text(bx + 350, gy + 76, f'0.4 H = 2.40 m → min. {mini:.2f} m', 12, TINTE2))
        o.append(text(bx + 190, gy - 12 * s - 10, '12.0 m', 12, TINTE2, 'middle', 500, True) + text(bx + 305, gy - 6 * s - 10, '6.0 m', 12, TINTE2, 'middle', 500, True))
    return svg(1200, 540, ''.join(o), 'Setback rules Germany compared: the same building in Hamburg and Bavaria with minimum depths and the Bavarian large-city rule')


# ---------- #21 ----------

RW = {
    'de': {'titel': 'Vom Erlös zum tragbaren Grundstückspreis (Annahmen, kein Marktwert)', 'mio': 'Mio. €',
           'pos': ['Erlös', 'KG 200–600', 'KG 700', 'KG 800', 'Vertrieb', 'Wagnis, Gewinn', 'Erwerbsneben-\nkosten', 'Grundstücks-\npreis'],
           'eff_titel': 'Flächeneffizienz und tragbarer Grundstückspreis (Annahmen)', 'eff': ['Netto-Brutto 0,72', 'Basis 0,75', 'Netto-Brutto 0,78']},
    'en': {'titel': 'From revenue to residual land value (assumptions, not market values)', 'mio': 'm €',
           'pos': ['Revenue', 'Cost groups\n200–600', 'Fees (700)', 'Finance (800)', 'Sales', 'Risk, profit', 'Acquisition\ncosts', 'Land\nprice'],
           'eff_titel': 'Floor plan efficiency and residual land value (assumptions)', 'eff': ['net-to-gross 0.72', 'base 0.75', 'net-to-gross 0.78']},
}


def zahl(v, L):
    s = f'{v:.2f}'
    return s.replace('.', ',') if L == 'de' else s


def residual_wasserfall(L):
    t = RW[L]
    o = [kopfzeile(1200, t['titel'])]
    werte = [12.60, -7.20, -1.44, -0.43, -0.38, -1.89, -0.11, 1.15]
    basis, sk, x, stand = 470, 26, 70, 0.0
    for i, v in enumerate(werte):
        if i == 0:
            o.append(rect(x, basis - v * sk, 100, v * sk, '#fff', TINTE, 2)); stand = v
        elif i == len(werte) - 1:
            o.append(rect(x, basis - v * sk, 100, v * sk, FLIEDER_HELL, VIOLETT, 2.4))
        else:
            o.append(rect(x, basis - stand * sk, 100, -v * sk, 'url(#schraffur-grau)', TINTE2, 1.2)); stand += v
        oben = basis - (v if i in (0, len(werte) - 1) else stand - v) * sk
        o.append(text(x + 50, oben - 8, zahl(abs(v), L), 14, VIOLETT if i == len(werte) - 1 else TINTE, 'middle', 600, True))
        for j, zeile in enumerate(t['pos'][i].split('\n')):
            o.append(text(x + 50, basis + 22 + j * 16, zeile, 12, TINTE2, 'middle'))
        if 0 < i < len(werte) - 1:
            o.append(linie(x + 100, basis - stand * sk, x + 135, basis - stand * sk, TINTE2, 1, 'stroke-dasharray="4 4"'))
        x += 135
    o.append(linie(50, basis, 1150, basis, TINTE, 1.6))
    o.append(text(1150, 80, t['mio'], 13, TINTE2, 'end'))
    return svg(1200, 540, ''.join(o), t['titel'])


def effizienz_preis(L):
    t = RW[L]
    o = [kopfzeile(1200, t['eff_titel'])]
    # links zwei Geschosse schematisch
    for k, (n, eff) in enumerate(((8, '0,72'), (6, '0,78'))):
        y = 110 + k * 170
        o.append(rect(60, y, 420, 130, '#fff', TINTE, 2))
        w = 420 / n
        kerne = (2, 6) if n == 8 else (3,)
        for i in range(n):
            o.append(linie(60 + i * w, y, 60 + i * w, y + 130, TINTE, 1))
        for kpos in kerne:
            o.append(rect(60 + kpos * w - 14, y + 40, 28, 50, 'url(#punkte)', TINTE, 1.2))
        lab = (f'{n} Einheiten, zwei Kerne' if L == 'de' else f'{n} units, two cores') if n == 8 else ('6 Einheiten, Zweispänner' if L == 'de' else '6 units, two-unit cores')
        o.append(text(60, y + 154, lab + ' · ' + (eff if L == 'de' else eff.replace(',', '.')), 14, TINTE2))
    # rechts Säulen
    werte = [0.77, 1.15, 1.52]
    basis, sk = 450, 200
    for i, (v, lab) in enumerate(zip(werte, t['eff'])):
        x = 620 + i * 170
        o.append(rect(x, basis - v * sk, 110, v * sk, FLIEDER_HELL if i != 1 else '#fff', VIOLETT if i != 1 else TINTE, 2))
        o.append(text(x + 55, basis - v * sk - 10, zahl(v, L) + ' ' + t['mio'], 14, TINTE, 'middle', 600, True))
        o.append(text(x + 55, basis + 24, lab, 13, TINTE2, 'middle'))
    o.append(linie(600, basis, 1140, basis, TINTE, 1.6))
    o.append(linie(675, basis - 0.77 * sk - 40, 1015, basis - 1.52 * sk - 40, VIOLETT, 1.6, 'marker-end="url(#pfeil)"'))
    o.append(text(845, basis - 1.2 * sk - 70, '+0,75 Mio. €' if L == 'de' else '+0.75 m €', 16, VIOLETT, 'middle', 700, True))
    return svg(1200, 500, ''.join(o), t['eff_titel'])


def main():
    schreibe('tiefgarage-raster-de.svg', tg_raster())
    schreibe('tiefgarage-rampe-de.svg', rampe())
    schreibe('stellplatz-szenarien-de.svg', stellplatz_szenarien())
    schreibe('baurecht-ebenen-en.svg', regelwerk_ebenen_en())
    schreibe('genehmigung-ablauf-en.svg', genehmigung_en())
    schreibe('abstand-hamburg-bayern-en.svg', abstand_hh_by_en())
    for L in ('de', 'en'):
        schreibe(f'residualwert-wasserfall-{L}.svg', residual_wasserfall(L))
        schreibe(f'effizienz-grundstueckspreis-{L}.svg', effizienz_preis(L))
    main_turbo()


# ---------- #16 Bau-Turbo ----------

def turbo_wege():
    o = [kopfzeile(1200, 'Bau-Turbo im Überblick: drei Wege zur Abweichung für Wohnungsbau')]
    wege = [('Bebauungsplan (§ 30)', 'Befreiung § 31 Abs. 3', 'dauerhaft, Wohnungsbau'),
            ('unbeplanter Innenbereich (§ 34)', 'Abweichung § 34 Abs. 3b', 'dauerhaft, Wohngebäude'),
            ('alle Gebiete, Außenbereich nur angrenzend', '§ 246e Bau-Turbo', 'befristet bis 31.12.2030')]
    for i, (a, b, c) in enumerate(wege):
        y = 100 + i * 110
        o.append(rect(40, y, 300, 70, '#fff', TINTE2, 1.2, 'rx="8"') + text(190, y + 41, a, 14, TINTE, 'middle'))
        o.append(linie(342, y + 35, 388, y + 35, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
        o.append(rect(390, y, 290, 70, FLIEDER_HELLST, VIOLETT, 1.6, 'rx="8"') + text(535, y + 32, b, 15, TINTE, 'middle', 700) + text(535, y + 54, c, 13, TINTE2, 'middle'))
        o.append(linie(682, y + 35, 738, 245, TINTE, 1.2, 'marker-end="url(#pfeil)"'))
    o.append(rect(740, 195, 230, 100, FLIEDER_HELL, VIOLETT, 2, 'rx="10"') + text(855, 228, 'Zustimmung Gemeinde', 15, TINTE, 'middle', 700) + text(855, 250, '§ 36a: gilt nach 3 Monaten', 13, TINTE2, 'middle') + text(855, 270, 'als erteilt (+ max. 1 Monat)', 13, TINTE2, 'middle'))
    o.append(linie(972, 245, 1008, 245, TINTE, 1.4, 'marker-end="url(#pfeil)"'))
    o.append(rect(1010, 205, 160, 80, '#fff', TINTE, 1.6, 'rx="10"') + text(1090, 241, 'Baugenehmigung', 15, TINTE, 'middle', 700) + text(1090, 262, 'Bauaufsicht', 13, TINTE2, 'middle'))
    o.append(rect(40, 440, 1130, 46, '#F6F7F7', 'none', 0, 'rx="6"') + text(605, 469, 'Bauordnungsrecht bleibt unberührt (§ 29 Abs. 2 BauGB): Abstandsflächen, Brandschutz, Stellplätze nach Landesrecht', 15, TINTE, 'middle', 500))
    return svg(1200, 510, ''.join(o), 'Bau-Turbo im Überblick: Befreiung nach Paragraf 31, Abweichung nach Paragraf 34 und Paragraf 246e mit Zustimmung der Gemeinde')


def turbo_varianten():
    o = [kopfzeile(1200, 'Variante nach Bebauungsplan und Variante mit Abweichung (Annahmen)')]
    s, gy = 22, 470
    for k, (titel, g, wand, fok, t, kz) in enumerate((('A – nach B-Plan', 4, 12.5, 9.5, '5,00', 'GFZ 1,2 · 2.400 m² · 25 WE'),
                                                       ('B – Abweichung § 246e', 5, 15.5, 12.5, '6,20', 'GFZ 1,5 · 3.000 m² · 32 WE'))):
        bx = 170 + k * 520
        o.append(text(bx, 96, titel, 17, TINTE, 'start', 700))
        o.append(linie(bx - 60, gy, bx + 420, gy, TINTE, 1.6))
        for i in range(g):
            neu = (k == 1 and i == g - 1)
            o.append(rect(bx + 80, gy - 0.5 * s - (i + 1) * 3 * s, 200, 3 * s, FLIEDER_HELL if neu else '#fff', VIOLETT if neu else TINTE, 1.8 if neu else 1.4))
        o.append(rect(bx + 80, gy - 0.5 * s, 200, 0.5 * s, '#fff', TINTE, 1.2))
        o.append(bemassung(bx + 300, gy, bx + 300, gy - wand * s, '', 12) + text(bx + 312, gy - wand * s / 2, f'{wand:.1f} m'.replace('.', ','), 13, TINTE, 'start', 600, True))
        o.append(rect(bx + 80 - float(t.replace(',', '.')) * s, gy, float(t.replace(',', '.')) * s, 10, 'url(#schraffur)', FLIEDER, 1))
        o.append(text(bx + 80 - float(t.replace(',', '.')) * s / 2, gy + 30, f'T = {t} m', 13, VIOLETT, 'middle', 600, True))
        o.append(text(bx, gy + 62, kz, 14, TINTE2, 'start', 500, True))
        if k == 1:
            o.append(text(bx + 180, gy - wand * s - 12, 'Zustimmung Gemeinde offen', 12, VIOLETT, 'middle'))
    o.append(linie(80, gy - 13 * s, 1150, gy - 13 * s, TINTE2, 1, 'stroke-dasharray="6 5"') + text(1150, gy - 13 * s - 8, '13 m Fußbodenhöhe: Grenze GK 4 / GK 5', 12, TINTE2, 'end'))
    return svg(1200, 560, ''.join(o), 'Bau-Turbo Rechenbeispiel: vier Geschosse nach Bebauungsplan und fünf Geschosse mit Abweichung im Schnitt')


def gebaeudetyp_e_zeitleiste():
    o = [kopfzeile(1200, 'Bau-Turbo und Gebäudetyp E: Stand November 2026')]
    x0, x1, y = 80, 1120, 260
    jahr = lambda j: x0 + (j - 2023) / 8 * (x1 - x0)
    o.append(linie(x0, y, x1, y, TINTE, 1.6))
    for j in range(2023, 2032):
        o.append(linie(jahr(j), y - 6, jahr(j), y + 6, TINTE, 1.2) + text(jahr(j), y + 28, str(j), 13, TINTE2, 'middle', 500, True))
    o.append(rect(jahr(2025.83), y - 10, jahr(2031.0) - jahr(2025.83), 20, FLIEDER_HELLST, VIOLETT, 1.2))
    punkte = [(2023.5, 'Bayern: Art. 63 BayBO', 'Soll-Vorschrift', 'voll', -1),
              (2023.95, 'Bayern: Pilotprojekte', 'Gebäudetyp e', 'voll', 1),
              (2024.85, 'Regierungsentwurf', 'Gebäudetyp-E-Gesetz', 'weg', 1),
              (2025.83, 'Bau-Turbo in Kraft', '§ 246e, § 31 Abs. 3, § 34 Abs. 3b, § 36a', 'voll', -1),
              (2026.82, 'Referentenentwurf', 'Gebäudetyp E (BGB)', 'hohl', 1),
              (2031.0, 'Ende § 246e', '31.12.2030', 'voll', 1)]
    for jj, a, b, art, seite in punkte:
        x = jahr(jj)
        if art == 'voll':
            o.append(f'<circle cx="{x:.1f}" cy="{y}" r="8" fill="{VIOLETT}"/>')
        elif art == 'hohl':
            o.append(f'<circle cx="{x:.1f}" cy="{y}" r="8" fill="#fff" stroke="{VIOLETT}" stroke-width="2"/>')
        else:
            o.append(f'<circle cx="{x:.1f}" cy="{y}" r="8" fill="#fff" stroke="{TINTE2}" stroke-width="1.6"/>' + linie(x - 10, y - 10, x + 10, y + 10, TINTE2, 1.6))
        ty = y - 70 if seite < 0 else y + 70
        o.append(linie(x, y + (-10 if seite < 0 else 10), x, ty + (14 if seite < 0 else -24), TINTE2, 1))
        anker = 'end' if (jj > 2030 or 2023.9 < jj < 2024) else ('start' if (jj < 2023.6 or 2024.8 < jj < 2024.9) else 'middle')
        o.append(text(x, ty, a, 14, TINTE, anker, 600) + text(x, ty + 18, b, 12, TINTE2, anker))
    o.append(f'<circle cx="90" cy="440" r="7" fill="{VIOLETT}"/>' + text(104, 445, 'geltendes Recht', 13))
    o.append(f'<circle cx="260" cy="440" r="7" fill="#fff" stroke="{VIOLETT}" stroke-width="2"/>' + text(274, 445, 'Entwurf', 13))
    o.append(f'<circle cx="380" cy="440" r="7" fill="#fff" stroke="{TINTE2}" stroke-width="1.6"/>' + linie(372, 432, 388, 448, TINTE2, 1.4) + text(394, 445, 'nicht verabschiedet', 13))
    return svg(1200, 480, ''.join(o), 'Zeitleiste Bau-Turbo und Gebäudetyp E von 2023 bis 2030')


def main_turbo():
    schreibe('bau-turbo-wege-de.svg', turbo_wege())
    schreibe('bau-turbo-varianten-de.svg', turbo_varianten())
    schreibe('gebaeudetyp-e-zeitleiste-de.svg', gebaeudetyp_e_zeitleiste())
