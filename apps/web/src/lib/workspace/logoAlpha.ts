// Logo auf dem Deckblatt (Nutzer 18.12.2026: „Logo-Upload erzeugt weiße Flächen“): Das Deckblatt färbt Logos einfarbig in der
// Schriftfarbe ein; deckende Hintergründe (weiß, grau, farbig, JPG-Rauschen) würden dabei zur Fläche. Hier wird der Hintergrund
// am Bildrand erkannt und jedes Pixel nach seinem Abstand zur Hintergrundfarbe durchsichtig – weiche Kanten bleiben weich.

/** Farbabstand, ab dem ein Pixel voll deckt (0–441) */
const FULL = 110;
/** Farbabstand, bis zu dem ein Pixel als Hintergrund gilt (Rauschen, Kompression) */
const NOISE = 18;

/**
 * Hintergrundfarbe aus den Randpixeln (Median je Kanal) – null, wenn der Rand überwiegend schon durchsichtig ist
 * (Logo mit Freistellung: nichts zu tun)
 */
export function borderColor(data: Uint8ClampedArray, w: number, h: number): [number, number, number] | null {
  const r: number[] = [], g: number[] = [], b: number[] = [];
  let clear = 0, n = 0;
  const take = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    n++;
    if (data[i + 3]! < 128) {
      clear++;
      return;
    }
    r.push(data[i]!);
    g.push(data[i + 1]!);
    b.push(data[i + 2]!);
  };
  for (let x = 0; x < w; x++) take(x, 0), take(x, h - 1);
  for (let y = 1; y < h - 1; y++) take(0, y), take(w - 1, y);
  if (!n || clear / n > 0.5 || !r.length) return null;
  const med = (v: number[]) => v.sort((p, q) => p - q)[v.length >> 1]!;
  return [med(r), med(g), med(b)];
}

/** stellt den Hintergrund frei (in place): Deckkraft = Abstand zur Hintergrundfarbe, Hintergrund und Rauschen ganz durchsichtig */
export function logoAlpha(data: Uint8ClampedArray, w: number, h: number): void {
  const bg = borderColor(data, w, h);
  if (!bg) return;
  for (let i = 0; i < data.length; i += 4) {
    const dist = Math.hypot(data[i]! - bg[0], data[i + 1]! - bg[1], data[i + 2]! - bg[2]);
    const a = Math.max(0, Math.min(1, (dist - NOISE) / (FULL - NOISE)));
    data[i + 3] = Math.round(data[i + 3]! * a);
  }
}
