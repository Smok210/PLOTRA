# Dunkle Fassungen der hellen App-Aufnahmen (assets/img/app/<name>-dunkel.webp) für den Darkmode der Website.
# Unbunte Flächen (Grund, Umgebung, Karten) werden hell/dunkel gespiegelt wie im Darkmode der App,
# bunte Flächen (Baukörper, Sonnenfarben, Petrol) behalten Farbe und Helligkeit fast vollständig.
# Aufruf: python3 tools/bilder-dunkel.py
import colorsys, os
from PIL import Image, ImageFilter
NAMEN = ['law', 'park', 'sun', 'sun-wohnung', 'sun-simulation', 'sun-fassade', 'fac-holz', 'fac-klinker', 'arch', 'city']
def f(r, g, b):
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    bunt = min(1.0, max(0.0, (s * (1 - abs(2 * l - 1)) - 0.04) / 0.16))  # Chroma statt HLS-Sättigung: helles Grau bleibt unbunt
    lm = 0.085 + (1 - l) ** 1.15 * 0.80                                  # gespiegelte Helligkeit für unbunte Flächen
    lb = l * 0.9                                                          # bunte Flächen nur leicht gedämpft
    l2 = lm * (1 - bunt) + lb * bunt
    # unbunte Flächen leicht kühl wie der App-Grund (#121516)
    rr, gg, bb = colorsys.hls_to_rgb(h, l2, s * (0.35 + 0.55 * bunt))
    k = (1 - bunt) * 0.012
    return [max(0, rr - k), gg, min(1, bb + k * 0.6)]
N = 33
tab = []
for b in range(N):
    for g in range(N):
        for r in range(N):
            tab.extend(f(r / (N - 1), g / (N - 1), b / (N - 1)))
lut = ImageFilter.Color3DLUT(N, tab)
d = os.path.join(os.path.dirname(__file__), '..', 'assets', 'img', 'app')
for n in NAMEN:
    im = Image.open(os.path.join(d, n + '.webp')).convert('RGB')
    im.filter(lut).save(os.path.join(d, n + '-dunkel.webp'), quality=82, method=6)
    print(n)
