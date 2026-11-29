#!/usr/bin/env python3
"""
Maßstäbliche Grundrisszeichnungen für den Blog (Riegel 25 × 12 m, 4 Geschosse, ohne Aufzug).

  python3 scripts/grundriss_plan.py          → public/img/blog/plan-*-{de,en}.svg (Wohnungsumrisse)
  python3 scripts/grundriss_plan.py detail   → dieselben Dateien als Testgrundrisse mit Räumen (Quelle der Flächen)

Konvention: Koordinaten in Metern, x nach Osten, y nach Süden (y = 0 Nordfassade/Straße).
Räume sind lichte Rechtecke; was zwischen ihnen frei bleibt, wird als Wand (Poché) gezeichnet.
Außenwand 0,40 m, Wohnungstrennwand/Kernwand 0,24–0,25 m, Innenwand 0,12 m.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from grafiken import (BESTAND, FLIEDER, FLIEDER_HELLST, GB, LINIE, TINTE, TINTE2, VIOLETT, esc, linie, rect, schreibe, svg, text)  # noqa: E402

S = 42          # px je Meter
OX, OY = 75, 150  # Ursprung der Zeichnung
B, T = 25.0, 12.0
MOEBEL = TINTE2
SCHEMA = True  # True: ohne Möblierung, nur Sanitär und Küchenzeile


def P(x, y):
    return OX + x * S, OY + y * S


def R(x0, y0, x1, y1, fill, stroke='none', sw=0, extra=''):
    a, b = P(x0, y0)
    return rect(a, b, (x1 - x0) * S, (y1 - y0) * S, fill, stroke, sw, extra)


def L_(x0, y0, x1, y1, sw=1.0, c=MOEBEL, extra=''):
    a, b = P(x0, y0)
    c2, d = P(x1, y1)
    return linie(a, b, c2, d, c, sw, extra)


def Rm(x0, y0, x1, y1, sw=1.0, rx=0):
    """Möbel-Umriss."""
    a, b = P(x0, y0)
    return f'<rect x="{a:.1f}" y="{b:.1f}" width="{(x1 - x0) * S:.1f}" height="{(y1 - y0) * S:.1f}" rx="{rx * S:.1f}" fill="#fff" stroke="{MOEBEL}" stroke-width="{sw}"/>'


def Kr(x, y, r, sw=1.0, fill='#fff'):
    a, b = P(x, y)
    return f'<circle cx="{a:.1f}" cy="{b:.1f}" r="{r * S:.1f}" fill="{fill}" stroke="{MOEBEL}" stroke-width="{sw}"/>'


# ---------- Möbel (Rechteck des Möbels, Ausrichtung über Parameter) ----------

def bett(x, y, b, l, kopf):
    """Bett mit Kopfende 'n','s','w','o'."""
    if SCHEMA:
        return ''
    o = []
    if kopf in 'ns':
        o.append(Rm(x, y, x + b, y + l, 1.1, 0.05))
        yk = y if kopf == 'n' else y + l - 0.45
        n = 2 if b > 1.3 else 1
        for i in range(n):
            o.append(Rm(x + 0.1 + i * (b - 0.2) / n, yk + 0.08, x + (i + 1) * (b - 0.2) / n + 0.05, yk + 0.38, 0.8, 0.06))
        yd = y + 0.55 if kopf == 'n' else y + l - 0.55
        o.append(L_(x, yd, x + b, yd, 0.8))
    else:
        o.append(Rm(x, y, x + l, y + b, 1.1, 0.05))
        xk = x if kopf == 'w' else x + l - 0.45
        n = 2 if b > 1.3 else 1
        for i in range(n):
            o.append(Rm(xk + 0.08, y + 0.1 + i * (b - 0.2) / n, xk + 0.38, y + (i + 1) * (b - 0.2) / n + 0.05, 0.8, 0.06))
        xd = x + 0.55 if kopf == 'w' else x + l - 0.55
        o.append(L_(xd, y, xd, y + b, 0.8))
    return ''.join(o)


def schrank(x0, y0, x1, y1):
    if SCHEMA:
        return ''
    return Rm(x0, y0, x1, y1, 1.0) + L_(x0, y0, x1, y1, 0.6)


def sofa(x, y, l, seite):
    """Sofa 0,9 tief, Lehne an Seite 'n','s','w','o'."""
    if SCHEMA:
        return ''
    if seite in 'ns':
        o = Rm(x, y, x + l, y + 0.9, 1.1, 0.08)
        yl = y + 0.2 if seite == 'n' else y + 0.7
        return o + L_(x + 0.2, yl, x + l - 0.2, yl, 0.8) + L_(x + 0.2, y, x + 0.2, y + 0.9, 0.8) + L_(x + l - 0.2, y, x + l - 0.2, y + 0.9, 0.8)
    o = Rm(x, y, x + 0.9, y + l, 1.1, 0.08)
    xl = x + 0.2 if seite == 'w' else x + 0.7
    return o + L_(xl, y + 0.2, xl, y + l - 0.2, 0.8) + L_(x, y + 0.2, x + 0.9, y + 0.2, 0.8) + L_(x, y + l - 0.2, x + 0.9, y + l - 0.2, 0.8)


def tisch(x, y, b, t, stuehle=True):
    if SCHEMA:
        return ''
    o = [Rm(x, y, x + b, y + t, 1.1)]
    if stuehle:
        n = max(1, int(b / 0.7))
        for i in range(n):
            cx = x + (i + 0.5) * b / n
            o.append(Rm(cx - 0.21, y - 0.48, cx + 0.21, y - 0.08, 0.8, 0.05))
            o.append(Rm(cx - 0.21, y + t + 0.08, cx + 0.21, y + t + 0.48, 0.8, 0.05))
    return ''.join(o)


def kueche(x0, y0, x1, y1):
    """Küchenzeile mit Spüle und Kochfeld (längere Seite = Richtung)."""
    o = [Rm(x0, y0, x1, y1, 1.1)]
    if x1 - x0 >= y1 - y0:
        m = (y0 + y1) / 2
        o.append(Rm(x0 + 0.5, y0 + 0.1, x0 + 1.1, y1 - 0.1, 0.8, 0.05))
        for dx in (0, 0.35):
            for dy in (-0.14, 0.14):
                o.append(Kr(x1 - 0.9 + dx, m + dy, 0.09, 0.8))
    else:
        m = (x0 + x1) / 2
        o.append(Rm(x0 + 0.1, y0 + 0.5, x1 - 0.1, y0 + 1.1, 0.8, 0.05))
        for dy in (0, 0.35):
            for dx in (-0.14, 0.14):
                o.append(Kr(m + dx, y1 - 0.9 + dy, 0.09, 0.8))
    return ''.join(o)


def wanne(x0, y0, x1, y1):
    return Rm(x0, y0, x1, y1, 1.1, 0.05) + Rm(x0 + 0.08, y0 + 0.08, x1 - 0.08, y1 - 0.08, 0.8, 0.2)


def dusche(x0, y0, x1, y1):
    return Rm(x0, y0, x1, y1, 1.1) + L_(x0, y0, x1, y1, 0.6) + L_(x1, y0, x0, y1, 0.6)


def wc(x, y, seite):
    """WC an Wand 'n','s','w','o', x/y = Mitte an der Wand."""
    d = {'n': (0, 1), 's': (0, -1), 'w': (1, 0), 'o': (-1, 0)}[seite]
    if d[1]:
        o = Rm(x - 0.2, y if d[1] > 0 else y - 0.2, x + 0.2, y + 0.2 if d[1] > 0 else y, 0.9)
        cy = y + d[1] * 0.45
        a, b = P(x, cy)
        return o + f'<ellipse cx="{a:.1f}" cy="{b:.1f}" rx="{0.19 * S:.1f}" ry="{0.25 * S:.1f}" fill="#fff" stroke="{MOEBEL}" stroke-width="0.9"/>'
    o = Rm(x if d[0] > 0 else x - 0.2, y - 0.2, x + 0.2 if d[0] > 0 else x, y + 0.2, 0.9)
    cx = x + d[0] * 0.45
    a, b = P(cx, y)
    return o + f'<ellipse cx="{a:.1f}" cy="{b:.1f}" rx="{0.25 * S:.1f}" ry="{0.19 * S:.1f}" fill="#fff" stroke="{MOEBEL}" stroke-width="0.9"/>'


def becken(x, y, seite):
    d = {'n': (0, 1), 's': (0, -1), 'w': (1, 0), 'o': (-1, 0)}[seite]
    if d[1]:
        y0, y1 = (y, y + 0.45) if d[1] > 0 else (y - 0.45, y)
        a, b = P(x, (y0 + y1) / 2)
        return Rm(x - 0.3, y0, x + 0.3, y1, 0.9, 0.05) + f'<ellipse cx="{a:.1f}" cy="{b:.1f}" rx="{0.2 * S:.1f}" ry="{0.13 * S:.1f}" fill="none" stroke="{MOEBEL}" stroke-width="0.8"/>'
    x0, x1 = (x, x + 0.45) if d[0] > 0 else (x - 0.45, x)
    a, b = P((x0 + x1) / 2, y)
    return Rm(x0, y - 0.3, x1, y + 0.3, 0.9, 0.05) + f'<ellipse cx="{a:.1f}" cy="{b:.1f}" rx="{0.13 * S:.1f}" ry="{0.2 * S:.1f}" fill="none" stroke="{MOEBEL}" stroke-width="0.8"/>'


def schreibtisch(x0, y0, x1, y1, stuhl):
    if SCHEMA:
        return ''
    o = Rm(x0, y0, x1, y1, 1.0)
    sx, sy = stuhl
    return o + Rm(sx - 0.22, sy - 0.22, sx + 0.22, sy + 0.22, 0.8, 0.06)


def waschmaschine(x, y):
    if SCHEMA:
        return ''
    return Rm(x, y, x + 0.6, y + 0.6, 0.9) + Kr(x + 0.3, y + 0.3, 0.2, 0.8, 'none')


# ---------- Bauteile ----------

def fenster(ori, a, w, seite):
    """Fenster in der Außenwand. ori 'h' (Nord/Süd) oder 'v' (West/Ost), a = Anfang, w = Breite, seite 'n','s','w','o'."""
    t = 0.40
    if ori == 'h':
        y0 = 0 if seite == 'n' else T - t
        o = R(a, y0, a + w, y0 + t, '#fff')
        o += L_(a, y0, a + w, y0, 1.0, TINTE) + L_(a, y0 + t, a + w, y0 + t, 1.0, TINTE)
        o += L_(a, y0 + t / 2 - 0.04, a + w, y0 + t / 2 - 0.04, 0.8, TINTE) + L_(a, y0 + t / 2 + 0.04, a + w, y0 + t / 2 + 0.04, 0.8, TINTE)
        return o
    x0 = 0 if seite == 'w' else B - t
    o = R(x0, a, x0 + t, a + w, '#fff')
    o += L_(x0, a, x0, a + w, 1.0, TINTE) + L_(x0 + t, a, x0 + t, a + w, 1.0, TINTE)
    o += L_(x0 + t / 2 - 0.04, a, x0 + t / 2 - 0.04, a + w, 0.8, TINTE) + L_(x0 + t / 2 + 0.04, a, x0 + t / 2 + 0.04, a + w, 0.8, TINTE)
    return o


def tuer(ori, c0, c1, a, w, zu, anschlag='a', fluegel=True):
    """Tür in einer Wand zwischen c0 und c1 (y bei 'h', x bei 'v'), Öffnung von a bis a+w.
    zu: Seite, in die das Blatt aufschlägt (+1 = größere Koordinate). anschlag: 'a' oder 'b' (Bandseite)."""
    o = []
    if ori == 'h':
        o.append(R(a, c0 - 0.01, a + w, c1 + 0.01, '#fff'))
        if fluegel:
            fy = c1 if zu > 0 else c0
            hx = a if anschlag == 'a' else a + w
            ex = a + w if anschlag == 'a' else a
            ty = fy + zu * w
            o.append(L_(hx, fy, hx, ty, 1.3, TINTE))
            p1, p2 = P(hx, ty), P(ex, fy)
            sweep = 1 if (zu > 0) == (anschlag == 'a') else 0
            sweep = 1 - sweep
            o.append(f'<path d="M{p1[0]:.1f} {p1[1]:.1f} A{w * S:.1f} {w * S:.1f} 0 0 {sweep} {p2[0]:.1f} {p2[1]:.1f}" fill="none" stroke="{TINTE}" stroke-width="0.7"/>')
    else:
        o.append(R(c0 - 0.01, a, c1 + 0.01, a + w, '#fff'))
        if fluegel:
            fx = c1 if zu > 0 else c0
            hy = a if anschlag == 'a' else a + w
            ey = a + w if anschlag == 'a' else a
            tx = fx + zu * w
            o.append(L_(fx, hy, tx, hy, 1.3, TINTE))
            p1, p2 = P(tx, hy), P(fx, ey)
            sweep = 0 if (zu > 0) == (anschlag == 'a') else 1
            sweep = 1 - sweep
            o.append(f'<path d="M{p1[0]:.1f} {p1[1]:.1f} A{w * S:.1f} {w * S:.1f} 0 0 {sweep} {p2[0]:.1f} {p2[1]:.1f}" fill="none" stroke="{TINTE}" stroke-width="0.7"/>')
    return ''.join(o)


def treppe(x0, y0, x1, y1):
    """Zweiläufige Treppe; Läufe in y-Richtung, Zwischenpodest im Norden (y0), Antritt im Süden."""
    o = []
    auge = 0.2
    lb = (x1 - x0 - auge) / 2
    podest = 1.3
    ys = y0 + podest
    stufen = 9
    a = (y1 - ys) / stufen
    for lauf, xa in ((0, x0), (1, x0 + lb + auge)):
        o.append(Rm(xa, ys, xa + lb, y1, 0.9))
        for i in range(1, stufen):
            o.append(L_(xa, ys + i * a, xa + lb, ys + i * a, 0.8))
    o.append(R(x0 + lb, ys, x0 + lb + auge, y1, '#fff', MOEBEL, 0.9))
    # Lauflinie: hoch links nach Norden, über Podest, runter rechts
    xm1, xm2 = x0 + lb / 2, x0 + lb + auge + lb / 2
    p = [P(xm1, y1 - 0.2), P(xm1, y0 + podest / 2), P(xm2, y0 + podest / 2), P(xm2, y1 - 0.6)]
    d = 'M' + ' L'.join(f'{a_:.1f} {b_:.1f}' for a_, b_ in p)
    o.append(f'<path d="{d}" fill="none" stroke="{TINTE}" stroke-width="1" marker-end="url(#pfeil)"/>')
    c1 = P(xm1, y1 - 0.2)
    o.append(f'<circle cx="{c1[0]:.1f}" cy="{c1[1]:.1f}" r="3" fill="{TINTE}"/>')
    # Schnittlinie im rechten Lauf
    o.append(L_(x0 + lb + auge, y1 - 1.6, x1, y1 - 2.2, 1.0, TINTE, 'stroke-dasharray="4 3"'))
    return ''.join(o)


# ---------- Wohnung, Raum, Zeichnung ----------

class Plan:
    def __init__(self):
        self.raeume = []   # (wohnung, name, [rects], (lx,ly) or None)
        self.teile = []    # zusätzliche SVG-Fragmente (über den Räumen)
        self.wohnungen = {}  # id -> dict(name, zimmer, fill)
        self.kern = []     # rects Treppenhaus

    def wohnung(self, wid, zimmer, fill):
        self.wohnungen[wid] = {'zimmer': zimmer, 'fill': fill}

    def raum(self, wid, name, rects, lab=None, zeige_flaeche=True):
        self.raeume.append((wid, name, rects, lab, zeige_flaeche))

    def flaeche(self, wid):
        return sum((x1 - x0) * (y1 - y0) for w, _, rs, _, _ in self.raeume if w == wid for x0, y0, x1, y1 in rs)

    def svg(self, titel, beschriftung, L, untertitel=''):
        o = []
        o.append(text(40, 44, titel, 22, TINTE, 'start', 600))
        if untertitel:
            o.append(text(40, 70, untertitel, 14, TINTE2))
        o.append(R(0, 0, B, T, TINTE))
        for x0, y0, x1, y1 in self.kern:
            o.append(R(x0, y0, x1, y1, BESTAND))
        for wid, name, rs, lab, zf in self.raeume:
            fill = self.wohnungen[wid]['fill'] if wid in self.wohnungen else '#fff'
            for x0, y0, x1, y1 in rs:
                o.append(R(x0, y0, x1, y1, fill))
            for a_ in rs:
                for b_ in rs:
                    if abs(a_[3] - b_[1]) < 1e-6 and min(a_[2], b_[2]) > max(a_[0], b_[0]):
                        o.append(R(max(a_[0], b_[0]), a_[3] - 0.03, min(a_[2], b_[2]), a_[3] + 0.03, fill))
                    if abs(a_[2] - b_[0]) < 1e-6 and min(a_[3], b_[3]) > max(a_[1], b_[1]):
                        o.append(R(a_[2] - 0.03, max(a_[1], b_[1]), a_[2] + 0.03, min(a_[3], b_[3]), fill))
        o.extend(self.teile)
        for wid, name, rs, lab, zf in self.raeume:
            if not name:
                continue
            if lab is None:
                x0, y0, x1, y1 = max(rs, key=lambda r: (r[2] - r[0]) * (r[3] - r[1]))
                lab = ((x0 + x1) / 2, (y0 + y1) / 2)
            a, b = P(*lab)
            fl = sum((x1 - x0) * (y1 - y0) for x0, y0, x1, y1 in rs)
            o.append(f'<g font-family="DM Sans, system-ui, sans-serif" text-anchor="middle">'
                     f'<text x="{a:.1f}" y="{b - 3:.1f}" font-size="{16 if SCHEMA else 13}" font-weight="600" fill="{TINTE}" paint-order="stroke" stroke="#fff" stroke-width="3">{esc(name)}</text>'
                     + (f'<text x="{a:.1f}" y="{b + 15:.1f}" font-size="{14 if SCHEMA else 11.5}" font-family="DM Mono, ui-monospace, monospace" fill="{TINTE2}" paint-order="stroke" stroke="#fff" stroke-width="3">{zahl(fl, L, 1)} m²</text>' if zf else '')
                     + '</g>')
        o.extend(beschriftung)
        return o


def zahl(v, L, n=1):
    s = f'{v:,.{n}f}'
    if L == 'de':
        s = s.replace(',', '§').replace('.', ',').replace('§', '.')
    return s


def mass(x0, x1, y, label, oben=True):
    a, b = P(x0, y)
    c, _ = P(x1, y)
    o = linie(a, b, c, b, TINTE, 0.9)
    for xx in (a, c):
        o += linie(xx - 5, b + 5, xx + 5, b - 5, TINTE, 1.2) + linie(xx, b - 8, xx, b + 8, TINTE, 0.6)
    return o + text((a + c) / 2, b - 7 if oben else b + 18, label, 13, TINTE, 'middle', 500, True)


def mass_v(x, y0, y1, label):
    a, b = P(x, y0)
    _, d = P(x, y1)
    o = linie(a, b, a, d, TINTE, 0.9)
    for yy in (b, d):
        o += linie(a - 5, yy + 5, a + 5, yy - 5, TINTE, 1.2) + linie(a - 8, yy, a + 8, yy, 0.6 and TINTE, 0.6)
    return o + f'<text x="{a - 10:.1f}" y="{(b + d) / 2:.1f}" font-family="DM Mono, ui-monospace, monospace" font-size="13" font-weight="500" fill="{TINTE}" text-anchor="middle" transform="rotate(-90 {a - 10:.1f} {(b + d) / 2:.1f})">{esc(label)}</text>'


def nordpfeil(x, y):
    return (f'<g transform="translate({x},{y})"><circle r="16" fill="#fff" stroke="{TINTE}" stroke-width="1.2"/>'
            f'<path d="M0 -12 L6 8 L0 4 L-6 8 Z" fill="{TINTE}"/></g>'
            + text(x, y + 34, 'N', 12, TINTE, 'middle', 600))


def mx(r):
    """Spiegelt ein Rechteck an der Gebäudemitte x = 12,5."""
    x0, y0, x1, y1 = r
    return (B - x1, y0, B - x0, y1)


# ---------- Varianten ----------

TXT = {
    'de': {'zi': 'Zi.', 'we': 'WE', 'wohnen': 'Wohnen/Küche', 'schlafen': 'Schlafen', 'zimmer': 'Zimmer', 'bad': 'Bad', 'dusche': 'Dusche',
           'abst': 'Abst.', 'ankl': 'Ankl.', 'diele': 'Diele', 'treppe': 'Treppenhaus', 'balkon': 'Balkon',
           'zwei': ('Zweispänner', '1 Treppenhaus, 2 Wohnungen je Geschoss'),
           'drei': ('Dreispänner', '1 Treppenhaus, 3 Wohnungen je Geschoss'),
           'zk': ('Zwei Zweispänner', '2 Treppenhäuser, 4 Wohnungen je Geschoss'),
           'fuss': 'Regelgeschoss · Riegel 25 × 12 m · Außenwand 40 cm · vier Geschosse, daher ohne Aufzug · Flächen: lichte Raumflächen, ohne Balkon'},
    'en': {'zi': 'rm', 'we': 'Unit', 'wohnen': 'Living/kitchen', 'schlafen': 'Bedroom', 'zimmer': 'Room', 'bad': 'Bath', 'dusche': 'Shower',
           'abst': 'Store', 'ankl': 'Closet', 'diele': 'Hall', 'treppe': 'Stair', 'balkon': 'Balcony',
           'zwei': ('Two units per core', '1 stair core, 2 apartments per floor'),
           'drei': ('Three units per core', '1 stair core, 3 apartments per floor'),
           'zk': ('Two cores, two units each', '2 stair cores, 4 apartments per floor'),
           'fuss': 'Typical floor · bar 25 × 12 m · 40 cm external wall · four storeys, so no lift · areas: clear room areas, excluding balcony'},
}


def spiegel(m):
    return f'translate({2 * (OX + m * S):.1f},0) scale(-1,1)'


def verschiebe(dx):
    return f'translate({dx * S:.1f},0)'


def gruppe(transform, inhalt):
    return f'<g transform="{transform}">{inhalt}</g>' if transform else inhalt


def kern(p, xk):
    p.kern.append((xk + 0.25, 0.4, xk + 2.95, 6.6))
    p.teile.append(treppe(xk + 0.25, 0.4, xk + 2.95, 4.8) + fenster('h', xk + 0.75, 1.7, 'n'))


def balkon(x0, x1):
    return R(x0, T, x1, T + 1.45, '#fff', TINTE, 1.3) + L_(x0 + 0.08, T + 1.37, x1 - 0.08, T + 1.37, 0.8, TINTE)


def bilde(p, rs, abb):
    return [abb(r) for r in rs]


def zweispaenner(L):
    t = TXT[L]
    p = Plan()
    p.wohnung(1, 4, '#fff')
    p.wohnung(2, 4, '#fff')
    kern(p, 10.9)
    raeume = [
        (t['zimmer'], [(0.4, 0.4, 3.9, 4.4)]), (t['zimmer'], [(4.02, 0.4, 7.6, 4.4)]), (t['bad'], [(7.72, 0.4, 9.6, 4.4)]),
        (t['abst'], [(9.72, 0.4, 10.9, 4.4)]), (t['diele'], [(2.6, 4.52, 10.9, 6.0)]),
        (t['wohnen'], [(0.4, 4.52, 2.48, 6.12), (0.4, 6.12, 7.0, 11.6)]), (t['schlafen'], [(7.12, 6.12, 10.9, 11.6)]),
        (t['ankl'], [(11.02, 6.97, 12.38, 11.6)]),
    ]
    lab = {t['wohnen']: (3.7, 10.2), t['ankl']: (11.7, 9.3), t['bad']: (9.0, 1.5), t['zimmer'] + '1': (2.6, 1.75), t['zimmer'] + '2': (6.4, 1.5)}
    inhalt = ''.join([
        tuer('v', 10.9, 11.15, 4.95, 1.0, -1),
        tuer('h', 4.4, 4.52, 2.7, 0.88, -1), tuer('h', 4.4, 4.52, 6.4, 0.88, -1, 'b'), tuer('h', 4.4, 4.52, 8.1, 0.8, -1), tuer('h', 4.4, 4.52, 9.95, 0.75, -1),
        tuer('h', 6.0, 6.12, 4.6, 0.9, 1), tuer('h', 6.0, 6.12, 7.6, 0.88, 1), tuer('v', 10.9, 11.02, 10.75, 0.75, 1),
        tuer('v', 2.48, 2.6, 4.52, 1.48, 1, fluegel=False),
        fenster('h', 1.3, 1.6, 'n'), fenster('h', 5.0, 1.6, 'n'), fenster('h', 8.2, 0.7, 'n'),
        fenster('h', 1.2, 2.0, 's'), fenster('h', 4.4, 2.0, 's'), fenster('h', 8.0, 1.9, 's'), fenster('v', 8.0, 1.8, 'w'),
        bett(0.4, 2.3, 1.4, 2.0, 'w'), schreibtisch(1.3, 0.4, 2.7, 1.0, (2.0, 1.3)), schrank(3.3, 2.3, 3.9, 3.45),
        bett(5.6, 2.1, 1.4, 2.0, 'o'), schreibtisch(4.4, 0.4, 5.8, 1.0, (5.1, 1.3)), schrank(4.02, 1.6, 4.62, 3.6),
        wanne(7.72, 0.4, 8.47, 2.1), wc(9.6, 2.9, 'o'), becken(7.72, 2.8, 'w'),
        waschmaschine(10.2, 0.5), schrank(9.72, 1.3, 10.12, 3.2),
        schrank(8.6, 5.45, 9.8, 6.0),
        kueche(0.4, 4.6, 1.0, 7.4), tisch(1.9, 7.9, 1.6, 0.9), sofa(6.1, 7.2, 2.4, 'o'), ('' if SCHEMA else Rm(4.9, 7.8, 5.6, 9.0, 1.0)),
        bett(8.9, 7.6, 1.8, 2.0, 'o'), schrank(7.12, 7.1, 7.72, 9.9),
        balkon(1.0, 6.6),
    ])
    p.teile.append(inhalt)
    p.teile.append(gruppe(spiegel(12.5), inhalt))
    for i, (name, rs) in enumerate(raeume):
        k = name + str(i + 1) if i < 2 else name
        p.raum(1, name, rs, lab.get(k))
        p.raum(2, name, bilde(p, rs, mx), (B - lab[k][0], lab[k][1]) if k in lab else None)
    return p, [(1, 5.65), (2, B - 5.65)], 'zwei'


def dreispaenner(L):
    t = TXT[L]
    p = Plan()
    p.wohnung(1, 3, '#fff')
    p.wohnung(2, 2, '#fff')
    p.wohnung(3, 3, '#fff')
    kern(p, 10.9)
    raeume = [
        (t['schlafen'], [(0.4, 0.4, 4.2, 4.4)]), (t['zimmer'], [(4.32, 0.4, 7.6, 4.4)]), (t['bad'], [(7.72, 0.4, 9.6, 4.4)]),
        (t['abst'], [(9.72, 0.4, 10.9, 4.4)]), (t['diele'], [(1.6, 4.52, 10.9, 5.9)]),
        (t['wohnen'], [(0.4, 4.52, 1.48, 6.02), (0.4, 6.02, 6.88, 11.6)]),
    ]
    lab = {t['wohnen']: (3.9, 10.3), t['bad']: (9.0, 1.5), t['zimmer']: (5.4, 1.95), t['schlafen']: (3.15, 3.05), t['diele']: (8.0, 5.25)}
    aussen = ''.join([
        tuer('v', 10.9, 11.15, 4.85, 0.95, -1),
        tuer('h', 4.4, 4.52, 2.5, 0.88, -1, 'b'), tuer('h', 4.4, 4.52, 4.5, 0.88, -1), tuer('h', 4.4, 4.52, 8.2, 0.8, -1), tuer('h', 4.4, 4.52, 9.85, 0.75, -1),
        tuer('h', 5.9, 6.02, 2.0, 0.9, 1), tuer('v', 1.48, 1.6, 4.52, 1.38, 1, fluegel=False),
        fenster('h', 1.2, 1.8, 'n'), fenster('h', 5.0, 1.6, 'n'), fenster('h', 8.6, 0.7, 'n'),
        fenster('h', 1.0, 2.0, 's'), fenster('h', 4.0, 2.0, 's'), fenster('v', 7.8, 2.0, 'w'),
        bett(0.4, 1.6, 1.8, 2.0, 'w'), schrank(3.6, 0.5, 4.2, 2.5),
        bett(5.6, 2.5, 1.0, 2.0, 'o'), schreibtisch(4.6, 0.4, 6.0, 1.0, (5.3, 1.3)),
        wanne(7.72, 0.4, 8.47, 2.1), wc(9.6, 2.9, 'o'), becken(7.72, 2.8, 'w'),
        waschmaschine(9.92, 0.5), schrank(10.5, 1.3, 10.9, 3.2),
        schrank(3.2, 5.35, 4.6, 5.9),
        kueche(0.4, 4.6, 1.0, 7.2), tisch(1.8, 7.7, 1.6, 0.9), sofa(5.98, 7.6, 2.4, 'o'), ('' if SCHEMA else Rm(4.7, 8.2, 5.4, 9.4, 1.0)),
        balkon(1.0, 6.4),
    ])
    p.teile.append(aussen)
    p.teile.append(gruppe(spiegel(12.5), aussen))
    for name, rs in raeume:
        p.raum(1, name, rs, lab.get(name))
        p.raum(3, name, bilde(p, rs, mx), (B - lab[name][0], lab[name][1]) if name in lab else None)
    mitte = [
        (t['diele'], [(10.9, 6.97, 12.2, 9.6)]), (t['schlafen'], [(7.12, 6.14, 10.78, 11.6)]),
        (t['wohnen'], [(10.9, 9.72, 14.22, 11.6), (14.22, 6.14, 17.88, 11.6)]), (t['bad'], [(12.32, 6.97, 14.1, 9.6)]),
    ]
    mlab = {t['wohnen']: (15.6, 9.0), t['diele']: (11.55, 8.7), t['bad']: (12.95, 8.05)}
    for name, rs in mitte:
        p.raum(2, name, rs, mlab.get(name), name != t['diele'])
    p.teile.append(''.join([
        tuer('h', 6.6, 6.97, 11.15, 0.9, 1), tuer('v', 10.78, 10.9, 8.3, 0.88, -1, 'b'), tuer('v', 12.2, 12.32, 8.4, 0.75, 1, 'b'), tuer('h', 9.6, 9.72, 11.1, 0.9, 1),
        fenster('h', 8.0, 2.0, 's'), fenster('h', 11.4, 2.0, 's'), fenster('h', 14.8, 2.4, 's'),
        bett(7.12, 8.0, 1.8, 2.0, 'w'), schrank(10.18, 8.6, 10.78, 10.8),
        wanne(12.32, 6.97, 14.02, 7.72), wc(14.1, 8.9, 'o'), becken(12.9, 9.6, 's'),
        kueche(17.28, 6.24, 17.88, 8.8), tisch(15.2, 8.5, 1.4, 0.8), sofa(16.98, 9.4, 2.1, 'o'),
        balkon(14.6, 17.5),
    ]))
    return p, [(1, 5.65), (2, 12.5), (3, B - 5.65)], 'drei'


def zwei_kerne(L):
    t = TXT[L]
    p = Plan()
    for w, f in ((1, '#fff'), (2, '#fff'), (3, '#fff'), (4, '#fff')):
        p.wohnung(w, 2, f)
    kern(p, 4.79)
    kern(p, B - 4.79 - 3.2)
    raeume = [
        (t['schlafen'], [(0.4, 0.4, 4.79, 3.9)]), (t['bad'], [(0.4, 4.02, 2.48, 6.85)]), (t['diele'], [(2.6, 4.02, 4.79, 6.85)]),
        (t['wohnen'], [(0.4, 6.97, 6.27, 11.6)]),
    ]
    lab = {t['wohnen']: (3.4, 10.5), t['bad']: (1.45, 5.35), t['diele']: (3.7, 6.3), t['schlafen']: (3.2, 2.0)}

    def inhalt(giebel):
        return ''.join([
            tuer('v', 4.79, 5.04, 4.95, 0.95, -1),
            tuer('h', 3.9, 4.02, 3.0, 0.88, -1), tuer('v', 2.48, 2.6, 5.95, 0.75, -1), tuer('h', 6.85, 6.97, 2.9, 0.9, 1),
            fenster('h', 1.4, 2.2, 'n'), fenster('h', 1.0, 2.0, 's'), fenster('h', 3.8, 2.0, 's'),
            fenster('v', 7.8, 2.0, 'w') if giebel else '',
            bett(0.4, 1.0, 1.8, 2.0, 'w'), schrank(4.19, 0.6, 4.79, 2.8),
            dusche(0.4, 5.85, 1.4, 6.85), wc(0.4, 4.6, 'w'), becken(1.95, 4.02, 'n'), schrank(2.6, 4.2, 3.0, 5.4),
            kueche(0.4, 7.1, 1.0, 9.7), tisch(1.8, 8.6, 1.4, 0.8), sofa(5.37, 8.2, 2.2, 'o'), ('' if SCHEMA else Rm(4.2, 8.8, 4.9, 9.8, 1.0)),
            balkon(1.0, 5.6),
        ])
    p.teile.append(inhalt(True))
    p.teile.append(gruppe(spiegel(6.39), inhalt(False)))
    p.teile.append(gruppe(verschiebe(12.22), inhalt(False)))
    p.teile.append(gruppe(spiegel(12.5), inhalt(True)))
    abb = {1: lambda r: r, 2: lambda r: (12.78 - r[2], r[1], 12.78 - r[0], r[3]), 3: lambda r: (r[0] + 12.22, r[1], r[2] + 12.22, r[3]), 4: mx}
    pab = {1: lambda q: q, 2: lambda q: (12.78 - q[0], q[1]), 3: lambda q: (q[0] + 12.22, q[1]), 4: lambda q: (B - q[0], q[1])}
    for name, rs in raeume:
        for w in (1, 2, 3, 4):
            p.raum(w, name, [abb[w](r) for r in rs], pab[w](lab[name]) if name in lab else None)
    return p, [(1, 3.3), (2, 9.5), (3, 15.5), (4, B - 3.3)], 'zk'


def zeichne(fn, L):
    t = TXT[L]
    p, etiketten, key = fn(L)
    titel, unter = t[key]
    o = p.svg(titel, [], L, unter)
    o.append(mass(0, B, -0.85, '25,00' if L == 'de' else '25.00'))
    o.append(mass_v(-0.85, 0, T, '12,00' if L == 'de' else '12.00'))
    o.append(nordpfeil(OX + B * S + 30, OY + 22))
    y = OY + (T + 1.45) * S + 34
    for wid, xm in etiketten:
        w = p.wohnungen[wid]
        a, _ = P(xm, 0)
        o.append(text(a, y, f"{t['we']} {wid} · {w['zimmer']} {t['zi']} · {zahl(p.flaeche(wid), L, 0)} m²", 15, TINTE, 'middle', 600))
    o.append(text(40, y + 34, t['fuss'], 12.5, TINTE2))
    hoehe = int(y + 52)
    return svg(1200, hoehe, ''.join(o), f'{titel}: {unter}'), {wid: round(p.flaeche(wid), 1) for wid in p.wohnungen}


def main():
    for L in ('de', 'en'):
        for name, fn in (('zweispaenner', zweispaenner), ('dreispaenner', dreispaenner), ('zwei-kerne', zwei_kerne)):
            s, fl = zeichne(fn, L)
            schreibe(f'plan-{name}-{L}.svg', s)
            if L == 'de':
                print(name, fl, 'Summe', round(sum(fl.values()), 1))




# ---------- Wohnungsumrisse im Stil der App-Vorschau ----------

ZI_FILL = {1: '#D3E1F4', 2: '#B0C9EB', 3: '#8AADDD', 4: '#6590CC'}  # apt-1 … apt-4
KERN_FILL = '#E8EAEA'

UMRISSE = {
    'zwei': {
        'kerne': [10.9],
        'wohnungen': [(4, [(0, 0), (10.9, 0), (10.9, 6.85), (12.5, 6.85), (12.5, 12), (0, 12)], (5.45, 6.4), 119)],
        'spiegel': True,
    },
    'drei': {
        'kerne': [10.9],
        'wohnungen': [(3, [(0, 0), (10.9, 0), (10.9, 6.0), (7.0, 6.0), (7.0, 12), (0, 12)], (3.5, 6.4), 91),
                      (2, [(7.0, 6.0), (10.9, 6.0), (10.9, 6.85), (14.1, 6.85), (14.1, 6.0), (18.0, 6.0), (18.0, 12), (7.0, 12)], (12.5, 9.6), 54)],
        'spiegel': True, 'nur_links': 1,
    },
    'zk': {
        'kerne': [4.79, B - 4.79 - 3.2],
        'wohnungen': [(2, [(0, 0), (4.79, 0), (4.79, 6.85), (6.39, 6.85), (6.39, 12), (0, 12)], (2.6, 6.4), 55),
                      (2, [(12.78 - x, y) for x, y in [(0, 0), (4.79, 0), (4.79, 6.85), (6.39, 6.85), (6.39, 12), (0, 12)]], (12.78 - 2.6, 6.4), 55)],
        'spiegel': True,
    },
}


def poly_m(pts, fill, sw=1.6):
    p = ' '.join(f'{OX + x * S:.1f},{OY + y * S:.1f}' for x, y in pts)
    return f'<polygon points="{p}" fill="{fill}" stroke="{TINTE}" stroke-width="{sw}" stroke-linejoin="round"/>'


def umriss_svg(key, L):
    t = TXT[L]
    d = UMRISSE[key]
    titel, unter = t[key]
    o = [text(40, 48, titel, 30, TINTE, 'start', 600), text(40, 80, unter, 20, TINTE2)]
    o.append('<pattern id="kernschraffur" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
             f'<rect width="12" height="12" fill="{KERN_FILL}"/><line x1="0" y1="0" x2="0" y2="12" stroke="#93989A" stroke-width="1.2"/></pattern>')
    wohnungen = list(d['wohnungen'])
    if d.get('spiegel'):
        n = d.get('nur_links', len(wohnungen))
        for zi, pts, lab, fl in d['wohnungen'][:n]:
            wohnungen.append((zi, [(B - x, y) for x, y in pts], (B - lab[0], lab[1]), fl))
    for zi, pts, lab, fl in wohnungen:
        o.append(poly_m(pts, ZI_FILL[zi]))
    for xk in d['kerne']:
        o.append(poly_m([(xk, 0), (xk + 3.2, 0), (xk + 3.2, 6.85), (xk, 6.85)], 'url(#kernschraffur)'))
    o.append(R(0, 0, B, T, 'none', TINTE, 2.4))
    for zi, pts, lab, fl in wohnungen:
        a, b = P(*lab)
        o.append(text(a, b - 6, f'{zi}-{t["zi"].rstrip(".")}.' if L == 'de' else f'{zi}-rm', 32, TINTE, 'middle', 600))
        o.append(text(a, b + 30, f'{fl} m²', 24, TINTE2, 'middle'))
    o.append(mass(0, B, -0.85, '25,00' if L == 'de' else '25.00'))
    o.append(mass_v(-0.85, 0, T, '12,00' if L == 'de' else '12.00'))
    o.append(nordpfeil(OX + B * S + 30, OY + 22))
    # Legende
    y = OY + T * S + 52
    x = 40
    for zi in sorted({w[0] for w in wohnungen}, reverse=True):
        o.append(rect(x, y - 18, 32, 22, ZI_FILL[zi], TINTE, 1.2) + text(x + 42, y, f'{zi} {"Zimmer" if L == "de" else "rooms"}', 20))
        x += 170
    o.append(rect(x, y - 18, 32, 22, 'url(#kernschraffur)', TINTE, 1.2) + text(x + 42, y, t['treppe'], 20))
    fuss = ('Regelgeschoss · Riegel 25 × 12 m · lichte Wohnungsflächen aus Testgrundrissen, ohne Balkon'
            if L == 'de' else 'Typical floor · bar 25 × 12 m · clear apartment areas from test layouts, excluding balcony')
    o.append(text(40, y + 40, fuss, 15, TINTE2))
    return svg(1200, int(y + 60), ''.join(o), f'{titel}: {unter}')


def main_umrisse():
    for L in ('de', 'en'):
        for name, key in (('zweispaenner', 'zwei'), ('dreispaenner', 'drei'), ('zwei-kerne', 'zk')):
            schreibe(f'plan-{name}-{L}.svg', umriss_svg(key, L))




# ---------- Reale Teilungen aus der PLOTRA-Engine (scripts/daten/teilungen-riegel.json) ----------

TYP_ZI = {'Studio': 1, '1-bed': 2, '2-bed': 3, '3-bed': 4, '4-bed': 5}
ZI_FILL[5] = '#4372B8'
GALERIE_FILL = '#EEF1EF'


def app_svg(t_, L):
    """Teilung im Stil der App-Vorschau: Wohnungsfelder getönt nach Zimmerzahl, Treppenhaus mit umlaufender Wand, Laubengang grau."""
    tit = t_['titel'][L]
    ox, oy = B / 2, T / 2   # gebäude-lokal → Zeichnung
    o = [text(40, 48, tit, 30, TINTE, 'start', 600)]
    o.append('<pattern id="kernschraffur" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
             f'<rect width="12" height="12" fill="{KERN_FILL}"/><line x1="0" y1="0" x2="0" y2="12" stroke="#93989A" stroke-width="1.2"/></pattern>')
    o.append(R(0, 0, B, T, '#FFFFFF', TINTE, 2.4))

    def rr(r):
        xs = [p[0] + ox for p in r]
        ys = [p[1] + oy for p in r]
        return min(xs), min(ys), max(xs), max(ys)
    for g in t_.get('galerien', []):
        x0, y0, x1, y1 = rr(g)
        o.append(R(x0, y0, x1, y1, GALERIE_FILL, TINTE, 1.0))
    zis = set()
    for f in t_['felder']:
        zi = TYP_ZI[f['typ']]
        zis.add(zi)
        rs = [rr(r) for r in f['rects']]
        for x0, y0, x1, y1 in rs:
            o.append(R(x0, y0, x1, y1, ZI_FILL[zi], TINTE, 1.4))
        # gemeinsame Kanten der Kacheln eines Felds übermalen (ein Feld = ein Umriss)
        for a in rs:
            for b in rs:
                if abs(a[3] - b[1]) < 1e-6:
                    xa, xb = max(a[0], b[0]), min(a[2], b[2])
                    if xb > xa:
                        o.append(L_(xa, a[3], xb, a[3], 2.6, ZI_FILL[zi]))
                if abs(a[2] - b[0]) < 1e-6:
                    ya, yb = max(a[1], b[1]), min(a[3], b[3])
                    if yb > ya:
                        o.append(L_(a[2], ya, a[2], yb, 2.6, ZI_FILL[zi]))
    feld_rs = [rr(r) for f in t_['felder'] for r in f['rects']]
    for k in t_['kerne']:
        x0, y0, x1, y1 = rr(k)
        # Fuge zwischen Kern und Wohnungen (Podestwand) dem Kern zuschlagen
        unten = [r[1] for r in feld_rs if 1e-6 < r[1] - y1 <= 0.35 and r[0] < x1 and r[2] > x0]
        oben = [r[3] for r in feld_rs if 1e-6 < y0 - r[3] <= 0.35 and r[0] < x1 and r[2] > x0]
        y1 = min(unten) if unten else y1
        y0 = max(oben) if oben else y0
        wand = 0.25
        o.append(R(x0, y0, x1, y1, TINTE, TINTE, 1.0))
        o.append(R(x0 + wand, y0 + wand, x1 - wand, y1 - wand, 'url(#kernschraffur)', 'none', 0))
    for f in t_['felder']:
        zi = TYP_ZI[f['typ']]
        x0, y0, x1, y1 = max((rr(r) for r in f['rects']), key=lambda q: (q[2] - q[0]) * (q[3] - q[1]))
        a, b = P((x0 + x1) / 2, (y0 + y1) / 2)
        o.append(text(a, b - 6, f'{zi}-Zi.' if L == 'de' else ('Studio' if zi == 1 else f'{zi - 1}-bed'), 32, TINTE, 'middle', 600))
        o.append(text(a, b + 30, f"{zahl(f['flaeche'], L, 0)} m²", 24, TINTE2, 'middle'))
    o.append(mass(0, B, -0.85, zahl(B, L, 2)))
    o.append(mass_v(-0.85, 0, T, zahl(T, L, 2)))
    o.append(nordpfeil(OX + B * S + 30, OY + 22))
    y = OY + T * S + 52
    x = 40
    for zi in sorted(zis, reverse=True):
        lab = f'{zi} Zimmer' if L == 'de' else ('studio' if zi == 1 else f'{zi - 1} bedroom{"s" if zi > 2 else ""}')
        o.append(rect(x, y - 18, 32, 22, ZI_FILL[zi], TINTE, 1.2) + text(x + 42, y, lab, 20))
        x += 170 if L == 'de' else 190
    o.append(rect(x, y - 18, 32, 22, 'url(#kernschraffur)', TINTE, 1.2) + text(x + 42, y, 'Treppenhaus' if L == 'de' else 'Stair core', 20))
    x += 200
    if t_.get('galerien'):
        o.append(rect(x, y - 18, 32, 22, GALERIE_FILL, TINTE, 1.2) + text(x + 42, y, 'Laubengang' if L == 'de' else 'Gallery', 20))
    fuss = (f'Teilung aus der PLOTRA-Engine · Riegel {zahl(B, L, 0)} × {zahl(T, L, 0)} m · Regelgeschoss · Flächen: Wohnungsflächen (NIA) je Wohnung'
            if L == 'de' else f'Division from the PLOTRA engine · bar {zahl(B, L, 0)} × {zahl(T, L, 0)} m · typical floor · areas: net internal area per apartment')
    o.append(text(40, y + 40, fuss, 15, TINTE2))
    return svg(1200, int(y + 60), ''.join(o), tit)


def tiefe_svg(d, L):
    """Netto-Brutto über der Gebäudetiefe (Engine-Daten), Zwei- und Dreispänner."""
    W, H = 1200, 620
    x0, x1, y0, y1 = 120, 1120, 120, 470
    tiefen = d['tiefen']
    lo, hi = 0.672, 0.77
    X = lambda v: x0 + (v - tiefen[0]) / (tiefen[-1] - tiefen[0]) * (x1 - x0)
    Y = lambda v: y1 - (v - lo) / (hi - lo) * (y1 - y0)
    o = [text(40, 48, 'Gebäudetiefe und Flächeneffizienz' if L == 'de' else 'Building depth and floor plan efficiency', 30, TINTE, 'start', 600)]
    for v in (0.70, 0.72, 0.74, 0.76):
        o.append(linie(x0, Y(v), x1, Y(v), LINIE, 1) + text(x0 - 14, Y(v) + 6, zahl(v, L, 2), 18, TINTE2, 'end'))
    for t_ in tiefen:
        o.append(text(X(t_), y1 + 34, f'{zahl(t_, L, 1 if t_ % 1 else 0)} m', 18, TINTE2, 'middle'))
    o.append(linie(x0, y1, x1, y1, TINTE, 1.4))
    reihen = [('zweispaenner', GB, 'Zwei Zweispänner' if L == 'de' else 'Two-unit cores', 4), ('dreispaenner', TINTE, 'Zwei Dreispänner' if L == 'de' else 'Three-unit cores', 6)]
    for key, farbe, name, we in reihen:
        r = d[key]
        pts = ' '.join(f'{X(t_):.1f},{Y(v):.1f}' for t_, v in zip(tiefen, r['nb']))
        o.append(f'<polyline points="{pts}" fill="none" stroke="{farbe}" stroke-width="3"/>')
        for t_, v, g in zip(tiefen, r['nb'], r['groesse']):
            o.append(f'<circle cx="{X(t_):.1f}" cy="{Y(v):.1f}" r="6" fill="#fff" stroke="{farbe}" stroke-width="2.5"/>')
            dy = -16 if key == 'zweispaenner' else 30
            o.append(text(X(t_), Y(v) + dy, f'Ø {g}', 16, farbe, 'middle', 600))
        lab = f'{name}: {we * 4} Wohnungen' if L == 'de' else f'{name}: {we * 4} apartments'
        o.append(text(x1 + 8, Y(r['nb'][-1]) + 6, '', 16))
        o.append(lab and '')
    # Legende
    y = 545
    xl = 40
    for key, farbe, name, we in reihen:
        o.append(linie(xl, y - 7, xl + 34, y - 7, farbe, 3) + text(xl + 44, y, f'{name} · {we * 4} Wohnungen, Ø m² je Wohnung' if L == 'de' else f'{name} · {we * 4} apartments, avg. m² per apartment', 19))
        xl += 560
    o.append(text(40, y + 44, ('Riegel 34 m, 4 Geschosse, Teilungen aus der PLOTRA-Engine · Netto-Brutto: Wohnungsfläche (NIA) / Geschossfläche · x-Achse: Gebäudetiefe'
                               if L == 'de' else 'Bar 34 m, 4 storeys, divisions from the PLOTRA engine · net-to-gross: net internal area / gross floor area · x axis: building depth'), 15, TINTE2))
    return svg(W, H, ''.join(o), 'Gebäudetiefe und Flächeneffizienz' if L == 'de' else 'Building depth and efficiency')


def main_app():
    import json
    global B, T, OY, S
    OY, S = 118, 31
    basis = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'daten')
    daten = json.load(open(os.path.join(basis, 'teilungen-riegel.json'), encoding='utf-8'))
    tiefe = json.load(open(os.path.join(basis, 'tiefe-effizienz.json'), encoding='utf-8'))
    for L in ('de', 'en'):
        for t_ in daten['teilungen']:
            B, T = t_['laenge'], t_['tiefe']
            schreibe(f"plan-{t_['datei']}-{L}.svg", app_svg(t_, L))
            if L == 'de':
                print(t_['datei'], len(t_['felder']), 'WE', t_['wohnungsflaeche'], 'm² je Geschoss', round(t_['wohnungsflaeche'] / t_['geschossflaeche'], 3))
        schreibe(f'tiefe-effizienz-{L}.svg', tiefe_svg(tiefe, L))


if __name__ == '__main__':
    # Standard: reale Teilungen aus der Engine im Stil der App-Vorschau
    {'detail': main, 'umrisse': main_umrisse}.get(sys.argv[1] if len(sys.argv) > 1 else '', main_app)()
