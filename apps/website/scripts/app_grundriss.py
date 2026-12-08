#!/usr/bin/env python3
"""Website-Grafiken aus echten Grundrissen des PLOTRA-Grundrissgenerators (packages/floorplan).

Eingang: das SVG, das der Generator selbst exportiert (export/svg.ts, toSvgString, Thema 'light', Einheit mm).
Ausgang: dieselbe Geometrie in den Farben der App (apps/web: palette.gen.ts, roomColors.ts, unitTypeColor):

  schema  – wie das Grundrissblatt im Bericht (DetailedPlanFigure): Räume in der Farbe ihrer Wohnung (Blau-Stufen
            nach Zimmerzahl), ohne Möbel und Raumnamen, je Wohnung Zimmerzahl und Wohnfläche
  detail  – wie der Grundriss im Arbeitsbereich mit Raumfarben (DetailedPlanLayer roomColors): Raumarten farbig,
            Möbel, Raumname und Fläche

Aufruf: python3 app_grundriss.py EIN.svg AUS.svg [schema|detail] [de|en] [--crop x0,y0,x1,y1 (mm)] [--mark unit:1,...]
"""
import re
import sys

PAL = dict(white='#FFFFFF', graphite100='#22292B', graphite75='#5F6669', graphite50='#93989A', graphite25='#C8CBCC',
           graphite10='#E8EAEA', fog10='#F3F6F5', fog50='#D5DEDB', petrol100='#3E7C80')
APT = ['#DDEAF3', '#BFD5E3', '#9DBCD1', '#7CA4BE', '#5C8DAB']  # apt1 … apt5 (1 … 5 Zimmer)
ROOM = {  # Raumfarben aus dem Website-Farbfeld (Blau/Nebel/Petrol), nicht roomColors.ts (Lila/Gelb = altes Farbkonzept)
    'WOHNEN': '#BFD5E3', 'ESSEN': '#BFD5E3', 'WOHNKUECHE': '#BFD5E3', 'KUECHE': '#D3E2EC',
    'SCHLAFEN': '#E4EDF3', 'ZIMMER': '#E4EDF3', 'BAD': '#D5DEDB', 'WC': '#D5DEDB', 'WCC': '#D5DEDB', 'WCD': '#D5DEDB',
    'WCW': '#D5DEDB', 'DIELE': '#F3F6F5', 'DIELE_MITTELZONE': '#F3F6F5', 'FLUR': '#F3F6F5', 'ABSTELL': '#E8EAEA',
    'HWR': '#E8EAEA', 'FREISITZ': '#DCE8E2',
}
EN = {'Wohnküche': 'Kitchen-living', 'Wohnen/Kochen/Essen': 'Living/kitchen', 'Wohnen': 'Living', 'Essen': 'Dining',
      'Küche': 'Kitchen', 'Schlafen': 'Bedroom', 'Zimmer': 'Room', 'Bad': 'Bath', 'WC': 'WC', 'Diele': 'Hall',
      'Flur': 'Corridor', 'Abstellraum': 'Storage', 'HWR': 'Utility', 'Balkon': 'Balcony', 'Loggia': 'Loggia',
      'Terrasse': 'Terrace', 'Gäste-WC': 'Guest WC'}
FL = {'kgf': '#5F6669', 'vf': '#B9D3D2', 'nuf': '#BFD5E3', 'fr': '#F3F6F5'}  # Flächenarten (Modus flaechen)
FONT = "'Funnel Sans', Helvetica, Arial, sans-serif"


def main():
    a = sys.argv[1:]
    src, dst = a[0], a[1]
    mode = a[2] if len(a) > 2 and not a[2].startswith('--') else 'schema'
    lang = a[3] if len(a) > 3 and not a[3].startswith('--') else 'de'
    crop = None
    mark = set()
    if '--crop' in a:
        crop = [float(v) for v in a[a.index('--crop') + 1].split(',')]
    if '--mark' in a:
        mark = set(a[a.index('--mark') + 1].split(','))
    s = open(src, encoding='utf8').read()
    body = s[s.index('</style>') + 8:s.rindex('</svg>')]
    vb = [float(v) for v in re.search(r'viewBox="([^"]+)"', s).group(1).split()]

    # Wohnung → Zimmerzahl und Wohnfläche aus der Beschriftung des Generators („4 Zi · 94,79 m²“)
    units = {}
    for m in re.finditer(r'<text class="s-label" data-id="(unit:\d+)"[^>]*x="(\d+)" y="(\d+)"[^>]*>.*?<tspan[^>]*>([^<]*)</tspan><tspan[^>]*>(\d) Zi · ([\d,]+) m²</tspan></text>', body, re.S):
        units[m.group(1)] = dict(x=float(m.group(2)), y=float(m.group(3)), we=m.group(4), zi=int(m.group(5)), wf=m.group(6))

    # Aufzugsschächte: Rechtecke, deren Diagonalen der Generator als Kreuz zeichnet
    lifts = set()
    for m in re.finditer(r'<line class="s-core"[^>]*x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"', body):
        x1, y1, x2, y2 = map(float, m.groups())
        if x1 != x2 and y1 != y2:
            lifts.add((min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)))
    out = []
    summe = {}
    rooms = {}  # Wohnung → [(Fläche, cx, cy)] für die Beschriftung im größten Raum
    for el in re.finditer(r'<(polygon|line|path|circle|rect|text)\b[^>]*?(?:/>|>.*?</text>)', body, re.S):
        t = el.group(0)
        cls = re.search(r'class="([^"]+)"', t)
        cls = cls.group(1) if cls else ''
        unit = re.search(r'data-unit="([^"]+)"', t)
        unit = unit.group(1) if unit else None
        if t.startswith('<rect'):
            continue  # Hintergrund
        if cls.startswith('s-room'):
            rt = re.search(r'rt-(\w+)', cls).group(1)
            if mode == 'flaechen':
                key = 'fr' if rt == 'FREISITZ' else 'nuf' if unit else 'vf'
                fill = FL[key]
            elif mode == 'schema':
                zi = units.get(unit, {}).get('zi', 0)
                fill = APT[min(max(zi, 1), 5) - 1] if zi else PAL['fog50']
            else:
                fill = ROOM.get(rt, PAL['white'])
            if mark and unit not in mark:
                fill = PAL['white'] if mode == 'schema' else '#F7F8F8'
            pts = [tuple(map(float, p.split(','))) for p in re.search(r'points="([^"]+)"', t).group(1).split()]
            ar = abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts)))) / 2
            cx = sum(p[0] for p in pts) / len(pts)
            cy = sum(p[1] for p in pts) / len(pts)
            rooms.setdefault(unit, []).append((ar, cx, cy))
            if mode == 'flaechen':
                summe[key] = summe.get(key, 0) + ar / 1e6
            out.append(f'<polygon points="{" ".join(f"{x:g},{y:g}" for x, y in pts)}" fill="{fill}" stroke="{PAL["graphite50"]}" stroke-width="12"/>')
        elif cls == 's-outline':
            continue
        elif cls.startswith('s-wall') and mode == 'flaechen':
            out.append(re.sub(r'class="[^"]+"', f'stroke="{PAL["graphite100"]}" stroke-width="26"', t) if t.startswith('<line') else re.sub(r'class="[^"]+"', f'fill="{FL["kgf"]}" stroke="none"', t))
        elif cls.startswith('s-wall'):
            out.append(re.sub(r'class="[^"]+"', f'fill="{PAL["white"]}" stroke="{PAL["graphite100"]}" stroke-width="26"', t) if t.startswith('<line') else re.sub(r'class="[^"]+"', f'fill="{PAL["white"]}" stroke="none"', t))
        elif cls == 's-core' and mode == 'flaechen':
            if t.startswith('<polygon') and 'core:' in t:
                out.append(re.sub(r'class="[^"]+"', f'fill="{FL["vf"]}" stroke="{PAL["graphite100"]}" stroke-width="22"', t))
            elif not t.startswith('<polygon'):
                out.append(re.sub(r'class="[^"]+"', f'stroke="{PAL["graphite75"]}" stroke-width="14"', t))
        elif cls == 's-core':
            if t.startswith('<polygon'):
                # Aufzug (Polygon mit Kreuz) grau schraffiert, Treppe und Podest hell mit Stufen
                pb = re.search(r'points="([^"]+)"', t).group(1)
                xs = [float(q.split(',')[0]) for q in pb.split()]
                ys = [float(q.split(',')[1]) for q in pb.split()]
                lift = (min(xs), min(ys), max(xs), max(ys)) in lifts
                fill = 'url(#hatch)' if lift else PAL['fog10']
                out.append(re.sub(r'class="[^"]+"', f'fill="{fill}" stroke="{PAL["graphite100"]}" stroke-width="{22 if "core:" in t else 14}"', t))
            else:
                out.append(re.sub(r'class="[^"]+"', f'stroke="{PAL["graphite75"]}" stroke-width="14"', t))
        elif cls in ('s-door',):
            out.append(re.sub(r'class="[^"]+"', f'stroke="{PAL["graphite100"]}" stroke-width="20" fill="none"', t))
        elif cls == 's-doorSwing':
            out.append(re.sub(r'class="[^"]+"', f'stroke="{PAL["graphite75"]}" stroke-width="10" fill="none"', t))
        elif cls == 's-window':
            out.append(re.sub(r'class="[^"]+"', f'fill="{PAL["white"]}" stroke="{PAL["graphite100"]}" stroke-width="12"', t))
        elif cls == 's-freisitz':
            out.append(re.sub(r'class="[^"]+"', f'fill="{"#DCE8E2" if mode == "detail" else PAL["fog10"]}" stroke="{PAL["graphite50"]}" stroke-width="14"', t))
        elif cls == 's-furniture':
            if mode == 'detail' and (not mark or unit in mark):
                out.append(re.sub(r'class="[^"]+"', f'fill="none" stroke="{PAL["graphite50"]}" stroke-width="11"', t))
        elif cls == 's-shaft':
            out.append(re.sub(r'class="[^"]+"', f'fill="{PAL["fog10"]}" stroke="{PAL["graphite50"]}" stroke-width="10"', t))
        elif cls == 's-label':
            if mode != 'detail' or (mark and unit not in mark):
                continue
            did = re.search(r'data-id="([^"]+)"', t).group(1)
            if did.startswith('unit:'):
                continue  # Wohnungsbeschriftung kommt unten neu
            t = re.sub(r'class="s-label"', f'fill="{PAL["graphite100"]}" font-family="{FONT}"', t)
            t = re.sub(r'(<tspan[^>]*dy="325">)([^<]*)', lambda m: m.group(1).replace('<tspan', f'<tspan fill="{PAL["graphite75"]}"') + m.group(2), t)
            if lang == 'en':
                t = re.sub(r'>([^<>]+)</tspan>', lambda m: '>' + EN.get(m.group(1), m.group(1)).replace(',', '.') + '</tspan>', t)
            out.append(t)
        else:
            out.append(t)

    # Wohnungsbeschriftung im größten Raum (wie DetailedPlanLayer unitLabels)
    lab = []
    for u, info in units.items():
        if mark and u not in mark:
            continue
        rs = sorted(rooms.get(u, []), reverse=True)
        if not rs:
            continue
        _, cx, cy = rs[0]
        zi = f'{info["zi"]} Zimmer' if lang == 'de' else f'{info["zi"]} rooms' if info['zi'] > 1 else '1 room'
        wf = info['wf'] if lang == 'de' else info['wf'].replace(',', '.')
        wf = wf.rstrip('0').rstrip(',.') if False else wf
        if mode == 'flaechen':
            continue
        if mode == 'schema':
            lab.append(f'<text x="{cx:.0f}" y="{cy - 120:.0f}" font-size="520" font-weight="600" text-anchor="middle" fill="{PAL["graphite100"]}" font-family="{FONT}">{zi}</text>'
                       f'<text x="{cx:.0f}" y="{cy + 480:.0f}" font-size="400" text-anchor="middle" fill="{PAL["graphite75"]}" font-family="{FONT}">{wf} m²</text>')
        else:
            lab.append(f'<text x="{cx:.0f}" y="{cy + 900:.0f}" font-size="300" font-weight="600" text-anchor="middle" fill="{PAL["graphite100"]}" font-family="{FONT}">{info["we"].replace("WE", "WE" if lang == "de" else "Unit")} · {zi} · {wf} m²</text>')

    x0, y0, w, h = vb
    if crop:
        x0, y0, w, h = crop[0], crop[1], crop[2] - crop[0], crop[3] - crop[1]
    if '--aspect' in a:
        # Titelbild: Ausschnitt mittig auf das Seitenverhältnis erweitern (16:9 = 1.7778), Rand 6 %
        asp = float(a[a.index('--aspect') + 1])
        cx, cy = x0 + w / 2, y0 + h / 2
        w, h = w * 1.12, h * 1.12
        if w / h < asp:
            w = h * asp
        else:
            h = w / asp
        x0, y0 = cx - w / 2, cy - h / 2
    if mode == 'schema' and '--nolegend' not in a:
        # Legende wie in der App (Wohnungsgrößen): Farbfelder je vorkommender Zimmerzahl
        zis = sorted({v['zi'] for k, v in units.items() if not mark or k in mark})
        ly = y0 + h + 250
        lx = x0 + 400
        for zi in zis:
            name = f'{zi} Zimmer' if lang == 'de' else (f'{zi} rooms' if zi > 1 else '1 room')
            lab.append(f'<rect x="{lx:.0f}" y="{ly:.0f}" width="700" height="700" fill="{APT[zi - 1]}" stroke="{PAL["graphite50"]}" stroke-width="12"/>'
                       f'<text x="{lx + 950:.0f}" y="{ly + 520:.0f}" font-size="560" fill="{PAL["graphite100"]}" font-family="{FONT}">{name}</text>')
            lx += 950 + len(name) * 300 + 800
        h += 1400
    if mode == 'flaechen' and '--nolegend' not in a:
        # Legende Flächenarten nach DIN 277
        names = {'de': [('kgf', 'KGF Wände'), ('vf', 'VF Treppenraum und Flur'), ('nuf', 'NUF Wohnungen'), ('fr', 'Balkone (nicht in der BGF)')],
                 'en': [('kgf', 'Construction (walls)'), ('vf', 'Circulation (stair, corridor)'), ('nuf', 'Usable area (units)'), ('fr', 'Balconies (outside GFA)')]}[lang]
        ly, lx = y0 + h + 250, x0 + 400
        for k, name in names:
            lab.append(f'<rect x="{lx:.0f}" y="{ly:.0f}" width="700" height="700" fill="{FL[k]}" stroke="{PAL["graphite50"]}" stroke-width="12"/>'
                       f'<text x="{lx + 950:.0f}" y="{ly + 520:.0f}" font-size="560" fill="{PAL["graphite100"]}" font-family="{FONT}">{name}</text>')
            lx += 950 + len(name) * 290 + 800
        h += 1400
    if summe:
        print('Flaechen m2', {k: round(v, 1) for k, v in summe.items()})
    W = 1200
    H = round(W * h / w)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="{x0:g} {y0:g} {w:g} {h:g}">'
           f'<defs><pattern id="hatch" width="360" height="360" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           f'<rect width="360" height="360" fill="{PAL["fog10"]}"/><line x1="0" y1="0" x2="0" y2="360" stroke="{PAL["graphite25"]}" stroke-width="40"/></pattern></defs>'
           f'<rect x="{x0:g}" y="{y0:g}" width="{w:g}" height="{h:g}" fill="#FFFFFF"/>'
           + ''.join(out) + ''.join(lab) + '</svg>\n')
    open(dst, 'w', encoding='utf8').write(svg)
    print(dst, f'{W}x{H}', {u: (v['zi'], v['wf']) for u, v in units.items()})


if __name__ == '__main__':
    main()
