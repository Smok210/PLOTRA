"""Treppenläufe für bim.json aus den Stufenlinien des Kerns (core.l) ableiten.
Stufenlinien = kurze, parallele Linien (Laufbreite ~1,1–1,35 m). Je Kern zwei Läufe (Podesttreppe).
Ausgabe: data['stairs'] = [{'up': [strip, …], 'dn': [strip, …]}], strip = 4 Punkte flach in cm."""
import json, math, sys
P = sys.argv[1]
d = json.load(open(P))
L = d['core']['l']
seg = []
for l in L:
    x0, y0, x1, y1 = l
    ln = math.hypot(x1 - x0, y1 - y0)
    if 100 <= ln <= 140:
        seg.append(l)
# nach Richtung und Lage gruppieren: gleiche Richtung, Mittelpunkte auf einer Linie quer zur Stufe
def mid(l): return ((l[0] + l[2]) / 2, (l[1] + l[3]) / 2)
def dirv(l):
    dx, dy = l[2] - l[0], l[3] - l[1]; n = math.hypot(dx, dy); return (dx / n, dy / n)
groups = []
for l in seg:
    m = mid(l); u = dirv(l)
    for g in groups:
        gu = g['u']
        if abs(u[0] * gu[0] + u[1] * gu[1]) < 0.98: continue
        gm = g['m']
        # Abstand des Mittelpunkts zur Laufachse (Achse = senkrecht zur Stufe durch gm)
        off = abs((m[0] - gm[0]) * gu[0] + (m[1] - gm[1]) * gu[1])
        if off < 25 and math.hypot(m[0] - gm[0], m[1] - gm[1]) < 400:
            g['l'].append(l); break
    else:
        groups.append({'u': u, 'm': m, 'l': [l]})
groups = [g for g in groups if len(g['l']) >= 4]
def cen(f): return (sum(f[0::2]) / (len(f) / 2), sum(f[1::2]) / (len(f) / 2))
FC = [cen(f) for f in d['core']['f']]
def near(pt): return min(math.hypot(pt[0] - c[0], pt[1] - c[1]) for c in FC)
def strips(g):
    u = g['u']; a = (-u[1], u[0])  # Laufrichtung
    ls = sorted(g['l'], key=lambda l: mid(l)[0] * a[0] + mid(l)[1] * a[1])
    ls = [l if (l[2] - l[0]) * u[0] + (l[3] - l[1]) * u[1] > 0 else [l[2], l[3], l[0], l[1]] for l in ls]
    # Geschossseite zuerst: das Ende näher an der Kernfläche (Flur)
    if near(mid(ls[0])) > near(mid(ls[-1])): ls.reverse()
    step = [ls[1][i] - ls[0][i] for i in range(4)]
    ls = [[ls[0][i] - step[i] for i in range(4)]] + ls   # Antrittskante eine Stufe vor der ersten Linie
    return [[round(v) for v in (ls[k-1][0], ls[k-1][1], ls[k-1][2], ls[k-1][3], ls[k][2], ls[k][3], ls[k][0], ls[k][1])] for k in range(1, len(ls))], ls
# Kerne: Gruppen paarweise nach Nähe
used, stairs = set(), []
for i, g in enumerate(groups):
    if i in used: continue
    best, bd = None, 1e9
    for j, h in enumerate(groups):
        if j == i or j in used: continue
        dd = math.hypot(g['m'][0] - h['m'][0], g['m'][1] - h['m'][1])
        if dd < bd: best, bd = j, dd
    used.add(i)
    if best is not None and bd < 400:
        used.add(best)
        up, _ = strips(g); dn, _ = strips(groups[best])
        stairs.append({'up': up, 'dn': dn})
d['stairs'] = stairs
json.dump(d, open(P, 'w'), separators=(',', ':'))
print(len(groups), 'Läufe,', len(stairs), 'Treppen', [(len(s['up']), len(s['dn'])) for s in stairs])
