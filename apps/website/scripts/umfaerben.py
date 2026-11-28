# Blau der App (Wohnungsgrößen, Raumfarben) -> Salbei der Website. Nur blaue Farbtöne, alles andere bleibt.
# Aufruf: python3 scripts/umfaerben.py <quelle.jpg> <ziel.jpg> [breite]. Für alle App-Aufnahmen unter public/img/{app,app-neu,ui} angewandt (28.11.2026).
import sys
from PIL import Image
H0, H1, ZIEL = int(195 * 255 / 360), int(285 * 255 / 360), int(160 * 255 / 360)
def umfaerben(src, dst, breite=None, qual=86):
    im = Image.open(src).convert('RGB')
    if breite and im.width > breite: im = im.resize((breite, round(im.height * breite / im.width)), Image.LANCZOS)
    hsv = im.convert('HSV')
    px = list(hsv.getdata())
    neu = [(ZIEL, int(s * 0.3), int(v * 0.97)) if (H0 < h < H1 and s > 15) else (h, s, v) for h, s, v in px]
    hsv.putdata(neu)
    # unveränderte Pixel aus dem Original übernehmen (HSV-Umrechnung verliert sonst Genauigkeit)
    maske = Image.new('L', im.size); maske.putdata([255 if (H0 < h < H1 and s > 15) else 0 for h, s, v in px])
    out = im.copy(); out.paste(hsv.convert('RGB'), (0, 0), maske)
    out.save(dst, quality=qual, optimize=True, progressive=True)
if __name__ == '__main__':
    umfaerben(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else None)
