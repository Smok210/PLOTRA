"""Erzeugt assets/css/dunkel.css: dunkle Darstellung der Website nach dem Darkmode der App (packages/marke, [data-theme="dark"]).
1) Farbwerte: dieselben Namen wie in site.css, dunkle Werte aus marke.css.
2) Feste Weißflächen in site.css/seiten.css/feat-*.css (background: #fff …) werden zur dunklen Fläche – automatisch aus den
   Regeln außerhalb von @media gesammelt, damit neue weiße Karten ohne Handarbeit mitkommen.
3) Handarbeit (Knöpfe, Pillen, Verläufe) steht in dunkel-hand.css und wird angehängt.
Aufruf: python3 tools/dunkel-css.py
"""
import re, pathlib
C = pathlib.Path('assets/css')
TOK = """[data-theme="dark"] {
  color-scheme: dark;
  --white: #1A1E20;
  --frost-100: #283032; --frost-75: #22282A; --frost-50: #1D2224; --frost-25: #16191A; --frost-10: #121516;
  --fog-120: #6E7B78; --fog-100: #4A5154; --fog-75: #3A4043; --fog-50: #2C3133; --fog-25: #22272A; --fog-10: #1A1F21;
  --graphite-100: #E6E8E8; --graphite-75: #9A9FA1; --graphite-50: #8A9092; --graphite-25: #3A3F41; --graphite-10: #24292B;
  --petrol-100: #6FA3A5; --petrol-50: #3E6D70; --petrol-10: #1C2D2F;
  --blue: #6EA0E8; --blue-800: #9DBEF0; --blue-900: #C9DAF6; --blue-tint: #2A3D57;
  --sage: #4A5154; --sage-100: #22282A; --sage-600: #9AB0AA; --sage-900: #DDE6E3;
  --night: #0D1011; --night-ink-100: #E6E8E8; --night-ink-75: #9A9FA1;
  --ink: #E6E8E8;
  --fehler: #F97066;
  --text-3: #8A9092;
  --shadow-overlay: 0 0 0 1px var(--fog-50), 0 12px 32px -18px rgba(0, 0, 0, 0.6);
  --shadow-lift: 0 0 0 1px var(--fog-50), 0 30px 60px -30px rgba(0, 0, 0, 0.7);
}
"""
INV = re.compile(r'background(?:-color)?\s*:\s*var\(--(?:graphite-100|ink|graphite-75)\)', re.I)
INVC = re.compile(r'(?<![-\w])color\s*:\s*(#fff\b|#ffffff\b|white\b)', re.I)
inv = []
WHITE = re.compile(r'background(?:-color)?\s*:\s*(#fff\b|#ffffff\b|white\b)', re.I)
sels = []
for f in ['site.css', 'seiten.css', 'feat-park.css', 'feat-look.css', 'feat-bim.css']:
    src = (C / f).read_text()
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.S)
    depth, i, buf, media = 0, 0, '', []
    # einfache Zerlegung: Regeln der obersten Ebene; @-Blöcke werden übersprungen
    for m in re.finditer(r'([^{}]*)\{([^{}]*)\}|([^{}]*\{)|(\})', src):
        if m.group(3) is not None:
            media.append(m.group(3)); continue
        if m.group(4) is not None:
            media and media.pop(); continue
        sel, body = m.group(1).strip(), m.group(2)
        if media or not sel or sel.startswith('@'):
            continue
        if INV.search(body) and INVC.search(body):
            for t in sel.split(','):
                t = t.strip()
                if t and t not in inv:
                    inv.append(t)
        if WHITE.search(body):
            for s in sel.split(','):
                s = s.strip()
                if s and s not in sels and 'loader' not in s:
                    sels.append(s)
auto = ',\n'.join(f'[data-theme="dark"] {s}' for s in sels) + ' { background-color: var(--white); }\n' if sels else ''
auto += (',\n'.join(f'[data-theme="dark"] {s}' for s in inv) + ' { color: #131919; }\n') if inv else ''
hand = (C / 'dunkel-hand.css').read_text() if (C / 'dunkel-hand.css').exists() else ''
(C / 'dunkel.css').write_text('/* AUTOGENERIERT von tools/dunkel-css.py – Handarbeit in dunkel-hand.css */\n' + TOK + '\n/* feste Weißflächen */\n' + auto + '\n' + hand)
print(len(sels), 'Weißflächen,', len(inv), 'helle Knöpfe')
