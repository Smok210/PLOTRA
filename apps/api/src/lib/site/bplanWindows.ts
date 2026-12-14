// Baufenster aus der Planzeichnung (Dok. 75 §5.4, Stufe 4): überbaubare Flächen sind von Baugrenzen (blau) und Baulinien (rot)
// umschlossen (Planzeichenverordnung). Auf dem gerenderten Blatt werden diese Linien an der Farbe erkannt, Strichlücken
// geschlossen und die umschlossenen Flächen als Polygone zurückgegeben. Nur ein Vorschlag: der Nutzer bestätigt. Schwarz-weiße
// Pläne und Scans ohne klare Farben ergeben keine Fenster.
//
// Der Rechenkern arbeitet auf Rastern und ist ohne PDF testbar.
import type { BplanGeoref } from './bplanTypes.js';
import { metresPerPoint, pageImage, toGround, toLonLat } from './bplanLocate.js';
import type { LonLat } from './types.js';

/** Linien der überbaubaren Fläche: Baugrenze blau, Baulinie rot (kräftige Farben, keine Flächentöne) */
export function lineMask(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < m.length; i++, p += 4) {
    const r = rgba[p];
    const g = rgba[p + 1];
    const b = rgba[p + 2];
    const blue = b > 150 && b - r > 70 && b - g > 25;
    const red = r > 170 && r - g > 110 && r - b > 110;
    if (blue || red) m[i] = 1;
  }
  return m;
}

/** Lücken bis `r` Zellen schließen (Strichlinien): erst aufweiten, dann zurücknehmen; quadratisches Element, getrennt je Achse */
export function closeGaps(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const pass = (src: Uint8Array, grow: boolean): Uint8Array => {
    const tmp = new Uint8Array(src.length);
    const out = new Uint8Array(src.length);
    const hit = grow ? 1 : 0;
    // beim Zurücknehmen zählt der Rand als frei, sonst bliebe die Aufweitung am Blattrand stehen
    const lo = grow ? -1e9 : -1;
    const hiX = grow ? 1e9 : w;
    const hiY = grow ? 1e9 : h;
    // waagerecht
    for (let y = 0; y < h; y++) {
      let run = lo;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (src[row + x] === hit) run = x;
        tmp[row + x] = x - run <= r ? hit : 1 - hit;
      }
      run = hiX;
      for (let x = w - 1; x >= 0; x--) {
        if (src[row + x] === hit) run = x;
        if (run - x <= r) tmp[row + x] = hit;
      }
    }
    // senkrecht
    for (let x = 0; x < w; x++) {
      let run = lo;
      for (let y = 0; y < h; y++) {
        if (tmp[y * w + x] === hit) run = y;
        out[y * w + x] = y - run <= r ? hit : 1 - hit;
      }
      run = hiY;
      for (let y = h - 1; y >= 0; y--) {
        if (tmp[y * w + x] === hit) run = y;
        if (run - y <= r) out[y * w + x] = hit;
      }
    }
    return out;
  };
  return pass(pass(mask, true), false);
}

export interface Region {
  /** Zahl der Zellen */
  area: number;
  /** Umriss in Zellkoordinaten (x, y), geschlossen gedacht */
  outline: [number, number][];
}

/**
 * Umschlossene freie Flächen: zusammenhängende Zellen ohne Linie, die den Rand des Rasters nicht berühren und zwischen
 * `minArea` und `maxArea` Zellen groß sind. 4er-Nachbarschaft, damit diagonale Linien dicht halten.
 */
export function enclosedRegions(lines: Uint8Array, w: number, h: number, minArea: number, maxArea: number, maxRegions = 60): Region[] {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  const out: Region[] = [];
  let next = 0;
  for (let start = 0; start < label.length; start++) {
    if (lines[start] || label[start]) continue;
    next++;
    let top = 0;
    stack[top++] = start;
    label[start] = next;
    let area = 0;
    let border = false;
    let first = start;
    while (top) {
      const i = stack[--top];
      area++;
      if (i < first) first = i;
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) border = true;
      if (x > 0 && !lines[i - 1] && !label[i - 1]) (label[i - 1] = next), (stack[top++] = i - 1);
      if (x < w - 1 && !lines[i + 1] && !label[i + 1]) (label[i + 1] = next), (stack[top++] = i + 1);
      if (y > 0 && !lines[i - w] && !label[i - w]) (label[i - w] = next), (stack[top++] = i - w);
      if (y < h - 1 && !lines[i + w] && !label[i + w]) (label[i + w] = next), (stack[top++] = i + w);
    }
    if (border || area < minArea || area > maxArea) continue;
    out.push({ area, outline: traceOutline(label, w, h, next, first) });
  }
  return out.sort((a, b) => b.area - a.area).slice(0, maxRegions);
}

/** Umriss einer Fläche mit Kennung `id`, beginnend an ihrer ersten Zelle (oben links); Zellecken, im Uhrzeigersinn */
export function traceOutline(label: Int32Array, w: number, h: number, id: number, first: number): [number, number][] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && label[y * w + x] === id;
  // an den Zellkanten entlang: Start an der oberen linken Ecke der ersten Zelle, Richtung Ost (Fläche rechts unterhalb)
  const sx = first % w;
  const sy = (first - sx) / w;
  const pts: [number, number][] = [];
  let x = sx;
  let y = sy;
  let dir = 0; // 0 Ost, 1 Süd, 2 West, 3 Nord
  const max = 4 * (w + h) * 40;
  for (let n = 0; n < max; n++) {
    pts.push([x, y]);
    // Zellen links und rechts der Blickrichtung an der Ecke (x, y)
    const ahead: [boolean, boolean] =
      dir === 0 ? [inside(x, y - 1), inside(x, y)] : dir === 1 ? [inside(x, y), inside(x - 1, y)] : dir === 2 ? [inside(x - 1, y), inside(x - 1, y - 1)] : [inside(x - 1, y - 1), inside(x, y - 1)];
    // Fläche liegt rechts der Laufrichtung: links frei und rechts Fläche → geradeaus; beide Fläche → links abbiegen; rechts frei → rechts abbiegen
    if (ahead[0] && ahead[1]) dir = (dir + 3) % 4;
    else if (!ahead[1]) dir = (dir + 1) % 4;
    if (dir === 0) x++;
    else if (dir === 1) y++;
    else if (dir === 2) x--;
    else y--;
    if (x === sx && y === sy) break;
  }
  return pts;
}

/** offenen Linienzug vereinfachen (Douglas-Peucker); Anfang und Ende bleiben */
function simplifyOpen(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop() as [number, number];
    let far = -1;
    let dmax = tol;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const len = Math.hypot(bx - ax, by - ay) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / len;
      if (d > dmax) (dmax = d), (far = i);
    }
    if (far > 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** geschlossenen Umriss vereinfachen, Toleranz in Zellen: am fernsten Punkt geteilt, beide Hälften einzeln */
export function simplify(ring: [number, number][], tol: number): [number, number][] {
  if (ring.length < 4) return ring;
  let far = 0;
  let dmax = -1;
  ring.forEach((p, i) => {
    const d = Math.hypot(p[0] - ring[0][0], p[1] - ring[0][1]);
    if (d > dmax) (dmax = d), (far = i);
  });
  const first = simplifyOpen(ring.slice(0, far + 1), tol);
  const second = simplifyOpen([...ring.slice(far), ring[0]], tol);
  const out = [...first, ...second.slice(1, -1)];
  // der Startpunkt selbst kann auf einer Kante liegen
  if (out.length > 3) {
    const [a, s0, b] = [out[out.length - 1], out[0], out[1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (Math.abs((b[0] - a[0]) * (a[1] - s0[1]) - (a[0] - s0[0]) * (b[1] - a[1])) / len <= tol) out.shift();
  }
  return out;
}

export interface BuildingWindow {
  /** Ring in Länge/Breite, ohne Wiederholung des ersten Punkts */
  ring: LonLat[];
  /** Fläche in m² (gerundet) */
  area: number;
}

/** Arbeitsauflösung (m je Zelle) und größte geschlossene Strichlücke (m) */
export const WINDOW_RES = 0.25;
export const WINDOW_GAP_M = 0.75;
export const WINDOW_MIN_M2 = 100;

/** Baufenster aus einem RGBA-Blattbild: Umrisse in Blattmetern (x nach rechts, y nach unten) */
export function windowsFromImage(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, res: number): { outline: [number, number][]; area: number }[] {
  const r = Math.max(1, Math.round(WINDOW_GAP_M / res));
  const lines = closeGaps(lineMask(rgba, w, h), w, h, r);
  // 100 m² bis 6 ha (kleinere Kästen sind meist Muster der Zeichenerklärung); Linie und Schließen nehmen ringsum etwa r Zellen
  const regions = enclosedRegions(lines, w, h, Math.round(WINDOW_MIN_M2 / res ** 2), Math.round(60_000 / res ** 2));
  return regions.map((g) => ({ area: g.area * res * res, outline: simplify(g.outline, 0.6 / res).map(([x, y]): [number, number] => [x * res, y * res]) }));
}

/**
 * Baufenster der eingepassten Seite, höchstens `radius` Meter vom Bezugspunkt der Einpassung entfernt (Legendenkästen und
 * andere Blattteile fallen weg).
 */
export async function detectWindows(pdf: Buffer, g: BplanGeoref, radius = 300): Promise<BuildingWindow[]> {
  const img = await pageImage(pdf, g.page, g.scale, WINDOW_RES * (g.scale > 600 ? 2 : 1));
  if (!img) return [];
  const res = (g.sheet.w * metresPerPoint(g.scale)) / img.w;
  const out: BuildingWindow[] = [];
  // Teilblatt einer Collage: nur Fenster, deren Mitte im passenden Ausschnitt liegt
  const mpp = metresPerPoint(g.scale);
  const crop = g.crop && { x0: g.crop.x * mpp, y0: g.crop.y * mpp, x1: (g.crop.x + g.crop.w) * mpp, y1: (g.crop.y + g.crop.h) * mpp };
  for (const win of windowsFromImage(img.rgba, img.w, img.h, res)) {
    if (crop) {
      const cx = win.outline.reduce((a, p) => a + p[0], 0) / win.outline.length;
      const cy = win.outline.reduce((a, p) => a + p[1], 0) / win.outline.length;
      if (cx < crop.x0 || cx > crop.x1 || cy < crop.y0 || cy > crop.y1) continue;
    }
    const ground = win.outline.map((p) => toGround(p, g));
    if (ground.length < 3 || !ground.some((p) => Math.hypot(p[0], p[1]) <= radius)) continue;
    out.push({ ring: ground.map((p) => toLonLat(p, g.origin).map((v) => Math.round(v * 1e7) / 1e7) as LonLat), area: Math.round(win.area / g.k ** 2) });
  }
  return out;
}
