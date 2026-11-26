// Modellplatte (Modellarten Stufe 2, 26.11.2026): Bearbeitung des Kartenbilds der Modellarten Weiß, Holz und Konzept,
// damit die Platte wie ein physisches Architekturmodell wirkt.
//  · vertiefte Straßen („plastisch abgesetzt“, wie gelasert): aus einer Straßenmaske (gleicher Ausschnitt, Straßen weiß auf
//    transparent) eine Gravur – Innenschatten an der Kante zum Licht, feines Licht an der Gegenkante, Straßengrund eine Spur
//    dunkler. Nur Textur: funktioniert auch auf dem 3D-Gelände (die Textur liegt drapiert auf dem Relief).
//  · Höhenschichten (Holzmodell, im Weißmodell ganz zart): Höhenlinien aus dem Höhenmodell wie gestapelte Finnpappe – dunkle
//    feine Linie auf der Talseite, schwaches Licht auf der Bergseite.
// Die reinen Rechenteile (Abstand der Höhenlinien, Gravurmaße, Höhenlinien-Segmente) sind ohne DOM testbar.
import type { ModelStyle } from '../mapPalette';
import type { Dem } from './terrain';

/** Tiefe der Straßen in der Platte (m) – Breite der Gravurkante */
export const ROAD_DEPTH_M = 0.6; // 26.11.: 0,4 m war aus üblicher Entfernung kaum zu sehen

/**
 * Abstand der Höhenschichten (m) aus dem Höhenunterschied der Platte: unter 15 m jeder Meter, bis 60 m alle 2 m, darüber
 * alle 5 m (eine Schicht Finnpappe je Stufe).
 */
export function contourInterval(rangeM: number): number {
  if (!(rangeM >= 0)) return 1;
  if (rangeM < 15) return 1;
  if (rangeM <= 60) return 2;
  return 5;
}

/** Richtung, in die das Licht in der Karte (Pixel: x nach Osten, y nach Süden) fällt – Einheitsvektor */
export function lightTravel(sunENU: { x: number; y: number }): { x: number; y: number } {
  const len = Math.hypot(sunENU.x, sunENU.y);
  // Sonne im Zenit oder unbekannt: klassisches Modelllicht von links oben (Nordwesten)
  if (!(len > 1e-6)) return { x: Math.SQRT1_2, y: Math.SQRT1_2 };
  // Sonne bei (Ost, Nord) → Licht fällt nach (−Ost, +Süd) = Pixel (−x, +y)
  return { x: -sunENU.x / len, y: sunENU.y / len };
}

export interface EngraveParams {
  /** Versatz der Maske für den Innenschatten (px, in Lichtrichtung) */
  shadowDx: number;
  shadowDy: number;
  /** Versatz für das Licht an der Gegenkante (px, gegen die Lichtrichtung) */
  lightDx: number;
  lightDy: number;
  /** Weichzeichnung der Kanten (px) */
  blur: number;
  /** Breite des Saums (Weichzeichnung der Maske, px) */
  edgeBlur: number;
  /** Deckkraft des Schattens, des Lichts und der Abdunklung des Straßengrunds */
  shadowAlpha: number;
  /** ringsum dunklerer Saum am Fuß der Schnittkante (Verdeckung in der Vertiefung, unabhängig vom Licht) */
  edgeAlpha: number;
  lightAlpha: number;
  floorDarken: number;
  /** Schattenfarbe (rgb) */
  shadowRgb: [number, number, number];
}

/**
 * Maße der Straßengravur: Kantenbreite ≈ Straßentiefe (0,4 m) in Texturpixeln (mind. 1,5 px, sonst verschwindet sie in der
 * Kantenglättung), weiche Kante ≈ 35 % davon, Licht an der Gegenkante halb so breit. Stärke je Modellart: auf Weiß zarter
 * Graphitschatten, auf Holz warmer Braunschatten, auf dem Konzeptmodell (graue Pappe) etwas kräftiger.
 */
export function engravingParams(ppm: number, travel: { x: number; y: number }, model: ModelStyle): EngraveParams {
  const w = Math.max(1.5, ROAD_DEPTH_M * ppm);
  const hl = Math.max(1, w * 0.5);
  const byModel: Record<ModelStyle, Pick<EngraveParams, 'shadowAlpha' | 'edgeAlpha' | 'lightAlpha' | 'floorDarken' | 'shadowRgb'>> = {
    white: { shadowAlpha: 0.38, edgeAlpha: 0.22, lightAlpha: 0.9, floorDarken: 0.03, shadowRgb: [44, 52, 54] },
    wood: { shadowAlpha: 0.42, edgeAlpha: 0.24, lightAlpha: 0.6, floorDarken: 0.035, shadowRgb: [92, 66, 34] },
    concept: { shadowAlpha: 0.42, edgeAlpha: 0.24, lightAlpha: 0.45, floorDarken: 0.025, shadowRgb: [40, 44, 44] },
    map: { shadowAlpha: 0, edgeAlpha: 0, lightAlpha: 0, floorDarken: 0, shadowRgb: [0, 0, 0] }
  };
  return {
    shadowDx: travel.x * w,
    shadowDy: travel.y * w,
    lightDx: -travel.x * hl,
    lightDy: -travel.y * hl,
    blur: Math.max(0.6, w * 0.35),
    edgeBlur: w,
    ...byModel[model]
  };
}

/**
 * Deckung der Gravur an einem Pixel aus der Maske (0…1) – die Rechenregel, die engraveRoads mit Canvas-Verknüpfungen umsetzt:
 * Schatten, wo Straße ist und der Nachbar zum Licht hin Platte; Licht, wo Straße ist und der Nachbar vom Licht weg Platte.
 */
export function engraveCoverage(here: number, towardLight: number, awayFromLight: number, blurred = here) {
  return { shadow: here * (1 - towardLight), light: here * (1 - awayFromLight), floor: here, edge: here * (1 - blurred) };
}

/** Saum innen an der Schnittkante: Maske × (1 − weichgezeichnete Maske), eingefärbt */
function innerRim(mask: HTMLCanvasElement, css: string, blur: number): HTMLCanvasElement | null {
  const c = document.createElement('canvas');
  c.width = mask.width;
  c.height = mask.height;
  const g = c.getContext('2d')!;
  if (!('filter' in g)) return null;
  g.drawImage(tinted(mask, css), 0, 0);
  g.globalCompositeOperation = 'destination-out';
  g.filter = `blur(${blur.toFixed(2)}px)`;
  g.drawImage(mask, 0, 0);
  g.filter = 'none';
  return c;
}

/** einfarbige Kopie der Maske (Alpha = Maske) */
function tinted(mask: HTMLCanvasElement, css: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = mask.width;
  c.height = mask.height;
  const g = c.getContext('2d')!;
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = css;
  g.fillRect(0, 0, c.width, c.height);
  return c;
}

/** Maske minus die um (dx, dy) verschobene Maske = Kantenstreifen (Alpha), eingefärbt, weichgezeichnet und auf die Maske beschnitten */
function edgeBand(mask: HTMLCanvasElement, dx: number, dy: number, css: string, blur: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = mask.width;
  c.height = mask.height;
  const g = c.getContext('2d')!;
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'destination-out';
  g.drawImage(mask, dx, dy);
  g.globalCompositeOperation = 'source-in';
  g.fillStyle = css;
  g.fillRect(0, 0, c.width, c.height);
  if (blur > 0 && 'filter' in g) {
    const b = document.createElement('canvas');
    b.width = c.width;
    b.height = c.height;
    const bg = b.getContext('2d')!;
    bg.filter = `blur(${blur.toFixed(2)}px)`;
    bg.drawImage(c, 0, 0);
    bg.filter = 'none';
    // nur innerhalb der Straße (Innenschatten): die Weichzeichnung darf nicht auf die Platte bluten
    bg.globalCompositeOperation = 'destination-in';
    bg.drawImage(mask, 0, 0);
    return b;
  }
  return c;
}

/**
 * Straßen vertieft in die Platte schneiden (in place auf `ground`). `mask`: gleicher Ausschnitt und gleiche Größe, Straßen
 * deckend auf transparentem Grund.
 */
export function engraveRoads(ground: HTMLCanvasElement, mask: HTMLCanvasElement, p: EngraveParams) {
  const g = ground.getContext('2d');
  if (!g || mask.width !== ground.width || mask.height !== ground.height) return;
  const [r, gg, b] = p.shadowRgb;
  if (p.floorDarken > 0) {
    g.globalAlpha = p.floorDarken;
    g.drawImage(tinted(mask, `rgb(${r},${gg},${b})`), 0, 0);
  }
  if (p.edgeAlpha > 0) {
    const rim = innerRim(mask, `rgb(${r},${gg},${b})`, p.edgeBlur);
    if (rim) {
      g.globalAlpha = p.edgeAlpha;
      g.drawImage(rim, 0, 0);
    }
  }
  if (p.shadowAlpha > 0) {
    // Schatten: Straße, deren Nachbar zum Licht hin (−Lichtrichtung) Platte ist → Maske um +Lichtrichtung verschoben abziehen
    g.globalAlpha = p.shadowAlpha;
    g.drawImage(edgeBand(mask, p.shadowDx, p.shadowDy, `rgb(${r},${gg},${b})`, p.blur), 0, 0);
  }
  if (p.lightAlpha > 0) {
    g.globalAlpha = p.lightAlpha;
    g.drawImage(edgeBand(mask, p.lightDx, p.lightDy, '#ffffff', p.blur * 0.7), 0, 0);
  }
  g.globalAlpha = 1;
}

// ---------------- Höhenschichten ----------------

/** Trennbarer 3×3-Kastenfilter (Rauschen und Kachelkanten des Höhenmodells glätten) */
export function smoothHeights(h: Float32Array, w: number, ht: number, passes = 2): Float32Array {
  let a = h;
  for (let p = 0; p < passes; p++) {
    const t = new Float32Array(a.length);
    for (let j = 0; j < ht; j++)
      for (let i = 0; i < w; i++) {
        const l = a[j * w + Math.max(0, i - 1)];
        const r = a[j * w + Math.min(w - 1, i + 1)];
        t[j * w + i] = (l + a[j * w + i] + r) / 3;
      }
    const o = new Float32Array(a.length);
    for (let j = 0; j < ht; j++)
      for (let i = 0; i < w; i++) {
        const u = t[Math.max(0, j - 1) * w + i];
        const d = t[Math.min(ht - 1, j + 1) * w + i];
        o[j * w + i] = (u + t[j * w + i] + d) / 3;
      }
    a = o;
  }
  return a;
}

/**
 * Höhenlinien (Marching Squares) im Abstand `interval` über einem Raster (Zeilen von Norden nach Süden). Rückgabe je Segment
 * sechs Zahlen: x0, y0, x1, y1 in Ausgabepixeln (Rasterpunkt i liegt bei (i + 0,5)·sx) und nx, ny = Einheitsvektor talwärts.
 */
export function contourSegments(h: Float32Array, w: number, ht: number, interval: number, sx = 1, sy = 1): Float32Array {
  const out: number[] = [];
  if (w < 2 || ht < 2 || !(interval > 0)) return new Float32Array(0);
  const X = (i: number) => (i + 0.5) * sx;
  const Y = (j: number) => (j + 0.5) * sy;
  for (let j = 0; j < ht - 1; j++)
    for (let i = 0; i < w - 1; i++) {
      const a = h[j * w + i]; // oben links
      const b = h[j * w + i + 1]; // oben rechts
      const c = h[(j + 1) * w + i + 1]; // unten rechts
      const d = h[(j + 1) * w + i]; // unten links
      const lo = Math.min(a, b, c, d);
      const hi = Math.max(a, b, c, d);
      let k = Math.floor(lo / interval) + 1;
      if (k * interval > hi) continue;
      // Gefälle der Zelle (Ausgabepixel): talwärts = −Gradient
      const gx = ((b - a + (c - d)) / 2) / sx;
      const gy = ((d - a + (c - b)) / 2) / sy;
      const gl = Math.hypot(gx, gy) || 1;
      const nx = -gx / gl;
      const ny = -gy / gl;
      for (; k * interval <= hi; k++) {
        const L = k * interval;
        // Schnittpunkte auf den vier Kanten (oben, rechts, unten, links); Ecke genau auf L zählt als „oberhalb“
        const pts: number[] = [];
        const cut = (v0: number, v1: number, x0: number, y0: number, x1: number, y1: number) => {
          if (v0 >= L !== v1 >= L) {
            const t = (L - v0) / (v1 - v0);
            pts.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
          }
        };
        cut(a, b, X(i), Y(j), X(i + 1), Y(j));
        cut(b, c, X(i + 1), Y(j), X(i + 1), Y(j + 1));
        cut(c, d, X(i + 1), Y(j + 1), X(i), Y(j + 1));
        cut(d, a, X(i), Y(j + 1), X(i), Y(j));
        if (pts.length === 4) out.push(pts[0], pts[1], pts[2], pts[3], nx, ny);
        else if (pts.length === 8) {
          // Sattel: nach dem Mittelwert verbinden
          const m = (a + b + c + d) / 4;
          if (m >= L === a >= L) out.push(pts[0], pts[1], pts[6], pts[7], nx, ny, pts[2], pts[3], pts[4], pts[5], nx, ny);
          else out.push(pts[0], pts[1], pts[2], pts[3], nx, ny, pts[4], pts[5], pts[6], pts[7], nx, ny);
        }
      }
    }
  return new Float32Array(out);
}

export interface ContourInfo {
  /** Höhenunterschied der Platte (m, geglättet) */
  range: number;
  min: number;
  max: number;
  interval: number;
  segments: number;
}

/**
 * Höhenschichten wie gestapelte Finnpappe ins Kartenbild zeichnen (in place). Das Höhenmodell deckt denselben Ausschnitt ab
 * wie das Kartenbild (loadDem mit den Bounds der Platte; beide in Mercator-Zeilen). Gibt die Kennzahlen zurück (null ohne
 * Höhenunterschied). Holz: dunkle Linie #C9B48D talseitig, helle Kante bergseitig; Weiß: nur eine ganz zarte Linie.
 */
export function drawContours(ground: HTMLCanvasElement, dem: Dem, model: ModelStyle): ContourInfo | null {
  if (model !== 'wood' && model !== 'white') return null;
  const g = ground.getContext('2d');
  if (!g || dem.width < 2 || dem.height < 2) return null;
  const hs = smoothHeights(dem.heights, dem.width, dem.height, 2);
  let min = Infinity;
  let max = -Infinity;
  for (let k = 0; k < hs.length; k++) {
    if (hs[k] < min) min = hs[k];
    if (hs[k] > max) max = hs[k];
  }
  const range = max - min;
  const interval = contourInterval(range);
  if (!(range >= interval * 0.5) || !Number.isFinite(range)) return { range, min, max, interval, segments: 0 };
  const sx = ground.width / dem.width;
  const sy = ground.height / dem.height;
  const segs = contourSegments(hs, dem.width, dem.height, interval, sx, sy);
  const n = segs.length / 6;
  if (!n) return { range, min, max, interval, segments: 0 };
  const scale = Math.max(1, Math.min(sx, sy) / 8); // Texturen über 8 px je Rasterpunkt: Linien minimal kräftiger
  const stroke = (css: string, width: number, offset: number, alpha: number, blur: number) => {
    g.save();
    g.globalAlpha = alpha;
    g.strokeStyle = css;
    g.lineWidth = width;
    g.lineCap = 'round';
    if (blur > 0 && 'filter' in g) g.filter = `blur(${blur}px)`;
    g.beginPath();
    for (let s = 0; s < n; s++) {
      const o = s * 6;
      const ox = segs[o + 4] * offset;
      const oy = segs[o + 5] * offset;
      g.moveTo(segs[o] + ox, segs[o + 1] + oy);
      g.lineTo(segs[o + 2] + ox, segs[o + 3] + oy);
    }
    g.stroke();
    g.restore();
  };
  if (model === 'wood') {
    // bergseitige Lichtkante der oberen Schicht, dann die Schattenlinie der Stufe auf der Talseite
    stroke('#FFF6E4', 1 * scale, -0.9 * scale, 0.45, 0.4);
    stroke('#B89F74', 1.1 * scale, 0.6 * scale, 0.85, 0.5);
  } else {
    stroke('#D6D8D3', 1 * scale, 0.5 * scale, 0.55, 0.5);
  }
  return { range, min, max, interval, segments: n };
}
