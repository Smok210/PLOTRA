"""B-Pläne als Ebene für Standort (Schichten-Fächer).

Eingabe: Kartenbilder der Planungsebenen aus der App (Standort → Schichten, <image id="…-pr0/1/2"> im Stapel),
gespeichert als plan-0.png (Bebauungspläne, Flächen) und plan-2.png (Geltungsbereiche, gestrichelt).
Sie decken 2600 × 2600 m um den Projektursprung (Meter, y nach Norden) und werden wie die Flurstücke in
proc.js (x = 516 + X·0,234, y = 336 − Y·0,234 bei 1120 px Breite) auf die Grundkarte gelegt.
Aufruf: python3 tools/standort-bplan.py <ordner mit plan-0.png, plan-2.png>
"""
import sys
from PIL import Image

src = sys.argv[1].rstrip('/') + '/'
S = 'assets/scene/'
for suf in ['', '-2x']:
    base = Image.open(f'{S}site-base{suf}.webp').convert('RGBA')
    s = base.size[0] / 1120
    L, x0, y0 = 2600 * 0.234 * s, (516 - 1300 * 0.234) * s, (336 - 1300 * 0.234) * s
    for name, alpha in [('plan-0.png', 0.8), ('plan-2.png', 1.0)]:
        q = Image.open(src + name).convert('RGBA').resize((round(L), round(L)), Image.LANCZOS)
        lay = Image.new('RGBA', base.size, (0, 0, 0, 0))
        lay.alpha_composite(q, (round(x0), round(y0)))
        if alpha < 1:
            lay.putalpha(lay.getchannel('A').point(lambda v: int(v * alpha)))
        base.alpha_composite(lay)
    base.convert('RGB').save(f'{S}site-bplan{suf}.webp', quality=82, method=6)
    print(f'site-bplan{suf}.webp', base.size)
