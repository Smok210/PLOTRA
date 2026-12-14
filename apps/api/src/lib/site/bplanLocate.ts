// Planzeichnung einpassen (Dok. 75 §5, Stufe 2): Lage des Blatts aus den heutigen Flurstücksgrenzen. Die Grenzen um das
// Grundstück werden als Linienbild über die Kanten des gerenderten Blatts geschoben (Maßstab aus dem Plankopf, Blatt genordet);
// wo sie am besten auf Kanten fallen, liegt das Blatt. Ergebnis ist eine Abbildung Blatt (PDF-Punkte) ↔ Gelände (Meter um das
// Grundstück) mit einem Vertrauenswert. Ohne Annahme über das Planzeichen der Plangrenze (das wechselt je Jahrzehnt).
//
// Der Rechenkern arbeitet auf Rastern und Punktlisten und ist ohne Netz und ohne PDF testbar.
import { createCanvas } from '@napi-rs/canvas';
import type { LonLat } from './types.js';

/** Meter je PDF-Punkt beim Maßstab 1:M */
export const metresPerPoint = (scale: number): number => (scale * 0.0254) / 72;

/** „1:500“, „M 1 : 1 000“ → 500 bzw. 1000; null, wenn kein plausibler Maßstab */
export function parseScale(text: string | null | undefined): number | null {
  const m = /1\s*:\s*([\d.\s]{2,7})/.exec(text ?? '');
  if (!m) return null;
  const v = Number(m[1].replace(/[.\s]/g, ''));
  return Number.isFinite(v) && v >= 100 && v <= 5000 ? v : null;
}

export interface Raster {
  w: number;
  h: number;
  /** Meter je Bildpunkt */
  res: number;
  /** 1 = Kante */
  data: Uint8Array;
}

/** Kanten aus einem RGBA-Bild: starke Helligkeits- oder Farbsprünge (Linien und Flächenränder, keine Flächen) */
export function edgeRaster(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, res: number, threshold = 48): Raster {
  const data = new Uint8Array(w * h);
  const at = (x: number, y: number, c: number) => rgba[(y * w + x) * 4 + c];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let g = 0;
      for (let c = 0; c < 3; c++) {
        const gx = at(x + 1, y, c) - at(x - 1, y, c);
        const gy = at(x, y + 1, c) - at(x, y - 1, c);
        g = Math.max(g, Math.abs(gx) + Math.abs(gy));
      }
      if (g > threshold) data[y * w + x] = 1;
    }
  }
  return { w, h, res, data };
}

/** Raster vergröbern: eine Zelle ist Kante, wenn eine ihrer Teilzellen Kante ist */
export function coarsen(r: Raster, factor: number): Raster {
  const w = Math.ceil(r.w / factor);
  const h = Math.ceil(r.h / factor);
  const data = new Uint8Array(w * h);
  for (let y = 0; y < r.h; y++) {
    const row = Math.floor(y / factor) * w;
    for (let x = 0; x < r.w; x++) if (r.data[y * r.w + x]) data[row + Math.floor(x / factor)] = 1;
  }
  return { w, h, res: r.res * factor, data };
}

/** Abstand jeder Zelle zur nächsten Kante in Zellen (Zwei-Pass-Chamfer 3-4, genähert), begrenzt auf `cap` */
export function distanceField(r: Raster, cap = 12): Float32Array {
  const { w, h } = r;
  const INF = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = r.data[i] ? 0 : INF;
  const A = 1;
  const B = Math.SQRT2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + A);
      if (y > 0) {
        v = Math.min(v, d[i - w] + A);
        if (x > 0) v = Math.min(v, d[i - w - 1] + B);
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + B);
      }
      d[i] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      let v = d[i];
      if (x < w - 1) v = Math.min(v, d[i + 1] + A);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + A);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + B);
        if (x > 0) v = Math.min(v, d[i + w - 1] + B);
      }
      d[i] = Math.min(v, cap);
    }
  }
  return d;
}

/** Trefferwert je Zelle: 1 auf einer Kante, fällt mit dem Abstand ab (σ in Zellen) */
export function scoreField(r: Raster, sigma = 1.2): Float32Array {
  const d = distanceField(r);
  const s = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) s[i] = Math.exp(-d[i] / sigma);
  return s;
}

/**
 * Hochpass: Trefferwert minus Mittel im Fenster ±rad Zellen. Gleichmäßig dichte Flächen – Textblöcke, Schraffuren, gerasterte
 * Farbflächen gescannter Pläne – fallen auf etwa 0; einzelne Linien bleiben. Ohne das „passt“ das Grundstück in jeden
 * Textblock (Prager Straße, Dresden: jede Lage im Text gleich gut, die echte ging unter).
 */
export function highPass(f: Float32Array, w: number, h: number, rad: number): Float32Array {
  const W = w + 1;
  const I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += f[y * w + x];
      I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(h, y + rad + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(w, x + rad + 1);
      out[y * w + x] = f[y * w + x] - (I[y1 * W + x1] - I[y0 * W + x1] - I[y1 * W + x0] + I[y0 * W + x0]) / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}

export type Pt = [number, number];

/** Linienzüge in gleichmäßige Punkte zerlegen (Schritt in Metern) */
export function samplePolylines(lines: Pt[][], step: number): Pt[] {
  const out: Pt[] = [];
  for (const l of lines) {
    for (let i = 0; i + 1 < l.length; i++) {
      const [ax, ay] = l[i];
      const [bx, by] = l[i + 1];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
      for (let k = 0; k < n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
    }
  }
  return out;
}

/** doppelte Punkte (gemeinsame Grenzen benachbarter Flurstücke) auf einem Raster von `cell` Metern zusammenlegen */
export function dedupe(pts: Pt[], cell = 0.5): Pt[] {
  const seen = new Set<string>();
  const out: Pt[] = [];
  for (const p of pts) {
    const k = `${Math.round(p[0] / cell)},${Math.round(p[1] / cell)}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(p);
    }
  }
  return out;
}

export interface Placement {
  /** Blattlage des Gelände-Ursprungs in Metern ab Blattecke oben links (x nach rechts, y nach unten) */
  ox: number;
  oy: number;
  /** Drehung des Geländes gegen das Blatt (Grad, im Uhrzeigersinn positiv) und Maßstabsfaktor gegen den Plankopf */
  rot: number;
  k: number;
  score: number;
}

/** Geländepunkt (Meter Ost, Nord um den Ursprung) → Blatt (Meter ab oben links) */
export function toSheet(p: Pt, pl: Pick<Placement, 'ox' | 'oy' | 'rot' | 'k'>): Pt {
  const a = (pl.rot * Math.PI) / 180;
  const x = p[0] * pl.k;
  const y = -p[1] * pl.k;
  return [pl.ox + x * Math.cos(a) - y * Math.sin(a), pl.oy + x * Math.sin(a) + y * Math.cos(a)];
}
/** Blatt (Meter ab oben links) → Gelände (Meter Ost, Nord) */
export function toGround(s: Pt, pl: Pick<Placement, 'ox' | 'oy' | 'rot' | 'k'>): Pt {
  const a = (-pl.rot * Math.PI) / 180;
  const dx = s[0] - pl.ox;
  const dy = s[1] - pl.oy;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return [x / pl.k, -y / pl.k];
}

/** mittlerer Trefferwert der Punkte bei dieser Lage; Punkte außerhalb des Blatts zählen als 0 */
function scoreAt(field: Float32Array, r: Raster, pts: Pt[], pl: Pick<Placement, 'ox' | 'oy' | 'rot' | 'k'>): number {
  const a = (pl.rot * Math.PI) / 180;
  const ca = Math.cos(a) * pl.k;
  const sa = Math.sin(a) * pl.k;
  let sum = 0;
  for (const p of pts) {
    const x = p[0];
    const y = -p[1];
    const cx = Math.round((pl.ox + x * ca - y * sa) / r.res);
    const cy = Math.round((pl.oy + x * sa + y * ca) / r.res);
    if (cx >= 0 && cy >= 0 && cx < r.w && cy < r.h) sum += field[cy * r.w + cx];
  }
  return sum / pts.length;
}

export interface LocateResult extends Placement {
  /** Trefferwert der besten Lage (Hochpass) gegen die Streuung aller Lagen (ab etwa 4 belastbar) */
  contrast: number;
  /** Anteil der Grenzpunkte, die im feinen Raster höchstens eine Zelle neben einer Kante liegen */
  onEdge: number;
  /** bester Trefferwert in mehr als 15 m Entfernung, relativ zum besten (nahe 1 = zweite, gleich gute Lage) */
  runnerUp: number;
}

/**
 * Lage suchen: grob über das ganze Blatt, dann fein um die beste Stelle mit kleiner Drehung und Maßstabskorrektur.
 * `fine` ist das Kantenraster in der Arbeitsauflösung, `pts` die Grenzpunkte in Metern um den Ursprung (Ost, Nord).
 */
export function locate(fine: Raster, pts: Pt[], opts: { coarseFactor?: number; maxPoints?: number; rot?: number } = {}): LocateResult | null {
  if (pts.length < 40) return null;
  // erwartete Drehung: Pläne sind nach Gitter-Nord gezeichnet, das Gelände hier nach geografisch Nord (gridConvergence)
  const rot0 = opts.rot ?? 0;
  const factor = opts.coarseFactor ?? Math.max(1, Math.round(2 / fine.res));
  const coarse = coarsen(fine, factor);
  // Hochpass über etwa 8 m (grob) bzw. 6 m (fein): Dichte allein bringt keinen Treffer
  const cf = highPass(scoreField(coarse, 1.0), coarse.w, coarse.h, Math.max(2, Math.round(8 / coarse.res)));
  const take = (n: number) => (pts.length <= n ? pts : pts.filter((_, i) => i % Math.ceil(pts.length / n) === 0));
  const few = take(opts.maxPoints ?? 900);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of few) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, -p[1]);
    maxY = Math.max(maxY, -p[1]);
  }
  // der Ursprung darf so liegen, dass mindestens die Hälfte der Punktwolke auf dem Blatt ist
  const W = coarse.w * coarse.res;
  const H = coarse.h * coarse.res;
  const x0 = -(minX + maxX) / 2 - (maxX - minX) / 4;
  const y0 = -(minY + maxY) / 2 - (maxY - minY) / 4;
  const step = coarse.res;
  const scores: number[] = [];
  let best: Placement = { ox: 0, oy: 0, rot: rot0, k: 1, score: -1 };
  const tops: Placement[] = [];
  for (let oy = Math.max(0, y0); oy <= Math.min(H, H + y0 + (maxY - minY) / 2); oy += step) {
    for (let ox = Math.max(0, x0); ox <= Math.min(W, W + x0 + (maxX - minX) / 2); ox += step) {
      const s = scoreAt(cf, coarse, few, { ox, oy, rot: rot0, k: 1 });
      scores.push(s);
      if (s > best.score) best = { ox, oy, rot: rot0, k: 1, score: s };
      if (s > 0) tops.push({ ox, oy, rot: rot0, k: 1, score: s });
    }
  }
  if (best.score <= 0) return null;
  // Streuung: mittlere absolute Abweichung der Hochpass-Werte aller Lagen
  const spread = scores.reduce((a, v) => a + Math.abs(v), 0) / scores.length || 1e-6;
  const runner = tops.filter((t) => Math.hypot(t.ox - best.ox, t.oy - best.oy) > 15).reduce((m, t) => Math.max(m, t.score), 0);

  // fein: ±(2 Grobzellen) um die beste Stelle, kleine Drehung und Maßstabskorrektur
  const ff = highPass(scoreField(fine, 1.5), fine.w, fine.h, Math.max(3, Math.round(6 / fine.res)));
  const many = take(4000);
  let fb: Placement = { ...best, score: -1 };
  const reach = coarse.res * 2;
  for (const rot of [0, -0.2, 0.2, -0.4, 0.4].map((d) => rot0 + d)) {
    for (const k of [1, 0.995, 1.005]) {
      for (let oy = best.oy - reach; oy <= best.oy + reach; oy += fine.res * 2) {
        for (let ox = best.ox - reach; ox <= best.ox + reach; ox += fine.res * 2) {
          const s = scoreAt(ff, fine, many, { ox, oy, rot, k });
          if (s > fb.score) fb = { ox, oy, rot, k, score: s };
        }
      }
    }
  }
  // letzte Verfeinerung auf eine Feinzelle
  const c = { ...fb };
  for (let oy = c.oy - fine.res * 2; oy <= c.oy + fine.res * 2; oy += fine.res) {
    for (let ox = c.ox - fine.res * 2; ox <= c.ox + fine.res * 2; ox += fine.res) {
      const s = scoreAt(ff, fine, many, { ox, oy, rot: c.rot, k: c.k });
      if (s > fb.score) fb = { ox, oy, rot: c.rot, k: c.k, score: s };
    }
  }
  const d = distanceField(fine, 4);
  let on = 0;
  for (const p of many) {
    const [sx, sy] = toSheet(p, fb);
    const cx = Math.round(sx / fine.res);
    const cy = Math.round(sy / fine.res);
    if (cx >= 0 && cy >= 0 && cx < fine.w && cy < fine.h && d[cy * fine.w + cx] <= 1) on++;
  }
  return { ...fb, contrast: best.score / spread, onEdge: on / many.length, runnerUp: runner / best.score };
}

/**
 * Ist die Lage belastbar genug für einen Vorschlag? Deutlich über der Streuung, kein zweiter gleich guter Ort, und ein guter Teil
 * der Grenzen liegt auf Linien (gescannte, ältere Pläne zeigen nicht jede heutige Grenze).
 */
export const locateTrusted = (r: LocateResult | null): boolean => !!r && r.contrast >= 5 && r.runnerUp <= 0.75 && r.onEdge >= 0.4;

/** Ausschnitt des Blatts in Metern ab oben links */
export interface SheetRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Wie weit trägt die Lage? Grenzpunkte aus einem größeren Umkreis werden in Kacheln (`tile` m) auf dem Blatt geprüft. Bei
 * Collagen aus mehreren gescannten Teilblättern (Prager Straße, Dresden) passt nur das Teilblatt am Grundstück; die anderen liegen
 * versetzt. Ergebnis: das Teilblatt um das passende Gebiet, begrenzt von Klebekanten – oder null, wenn das Gebiet den größten
 * Teil des Blatts deckt oder keine Klebekante es begrenzt (dann gilt das ganze Blatt).
 */
export function fittingRegion(fine: Raster, fit: Pick<Placement, 'ox' | 'oy' | 'rot' | 'k'>, pts: Pt[], tile = 50): SheetRect | null {
  const ff = highPass(scoreField(fine, 1.5), fine.w, fine.h, Math.max(3, Math.round(6 / fine.res)));
  const W = fine.w * fine.res;
  const H = fine.h * fine.res;
  const nx = Math.ceil(W / tile);
  const ny = Math.ceil(H / tile);
  const sum = new Float64Array(nx * ny);
  const cnt = new Uint32Array(nx * ny);
  for (const p of pts) {
    const [sx, sy] = toSheet(p, fit);
    const cx = Math.round(sx / fine.res);
    const cy = Math.round(sy / fine.res);
    if (cx < 0 || cy < 0 || cx >= fine.w || cy >= fine.h) continue;
    const t = Math.floor(sy / tile) * nx + Math.floor(sx / tile);
    sum[t] += ff[cy * fine.w + cx];
    cnt[t]++;
  }
  const minPts = Math.max(20, tile * 0.8);
  const mean = (t: number) => (cnt[t] >= minPts ? sum[t] / cnt[t] : NaN);
  // Bezug: die besten Kacheln am Grundstück; passend ist, was mindestens ein Drittel davon erreicht
  const [px, py] = toSheet([0, 0], fit);
  const home = { x: Math.floor(px / tile), y: Math.floor(py / tile) };
  let ref = 0;
  for (let y = home.y - 1; y <= home.y + 1; y++) for (let x = home.x - 1; x <= home.x + 1; x++) if (x >= 0 && y >= 0 && x < nx && y < ny) ref = Math.max(ref, mean(y * nx + x) || 0);
  if (ref <= 0) return null;
  const good = (t: number) => mean(t) >= Math.max(0.08, ref / 3);
  // zusammenhängend vom Grundstück aus; Kacheln ohne Grenzpunkte dürfen überbrückt werden (Plätze, Gleise)
  const seen = new Uint8Array(nx * ny);
  const queue: number[] = [];
  for (let y = home.y - 1; y <= home.y + 1; y++) for (let x = home.x - 1; x <= home.x + 1; x++) if (x >= 0 && y >= 0 && x < nx && y < ny && good(y * nx + x)) (seen[y * nx + x] = 1), queue.push(y * nx + x);
  let x0 = nx, x1 = -1, y0 = ny, y1 = -1;
  while (queue.length) {
    const t = queue.pop()!;
    const tx = t % nx;
    const ty = (t - tx) / nx;
    if (good(t)) (x0 = Math.min(x0, tx)), (x1 = Math.max(x1, tx)), (y0 = Math.min(y0, ty)), (y1 = Math.max(y1, ty));
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ux = tx + dx;
      const uy = ty + dy;
      const u = uy * nx + ux;
      if (ux < 0 || uy < 0 || ux >= nx || uy >= ny || seen[u]) continue;
      // weiter über passende Kacheln und über leere; an Kacheln mit Grenzpunkten, die nicht passen, endet das Gebiet
      if (good(u) || (cnt[u] < minPts && good(t))) (seen[u] = 1), queue.push(u);
    }
  }
  if (x1 < 0) return null;
  // passt der größte Teil des Blatts, ist es kein Teilblatt
  const left = x0 * tile, right = Math.min(W, (x1 + 1) * tile), top = y0 * tile, bottom = Math.min(H, (y1 + 1) * tile);
  if ((right - left) * (bottom - top) >= 0.6 * W * H) return null;
  // Geschnitten wird nur an einer Klebekante: einer langen, durchgehenden Linie nahe dem Rand des passenden Gebiets. Ohne sie
  // (alter Plan, dessen Inhalt nur heute nicht mehr überall stimmt) reicht das Gebiet bis zum Blattrand – und gibt es auf keiner
  // Seite eine Klebekante, bleibt das ganze Blatt.
  const x = seam(fine, 'x', left, tile) ?? 0;
  const xe = seam(fine, 'x', right, tile) ?? W;
  const y = seam(fine, 'y', top, tile) ?? 0;
  const ye = seam(fine, 'y', bottom, tile) ?? H;
  if (x === 0 && xe === W && y === 0 && ye === H) return null;
  return { x, y, w: xe - x, h: ye - y };
}

/**
 * Klebekante nahe `at` (Meter, ± eine Kachel): eine Spalte (axis 'x') bzw. Zeile ('y'), die über mindestens 60 % des ganzen
 * Blatts eine Kante trägt (± 2 Zellen, Scans sind leicht schief) – gewöhnliche Planlinien laufen nicht von Rand zu Rand. Liegt
 * `at` am Blattrand, gibt es nichts zu schneiden.
 */
function seam(r: Raster, axis: 'x' | 'y', at: number, tile: number): number | null {
  const n = axis === 'x' ? r.w : r.h;
  const c = Math.round(at / r.res);
  if (c <= 2 || c >= n - 3) return null;
  const a = 0;
  const b = axis === 'x' ? r.h : r.w;
  const edge = (i: number, j: number) => (axis === 'x' ? r.data[j * r.w + i] : r.data[i * r.w + j]);
  let best = -1;
  let bestShare = 0.6;
  const reach = Math.round(tile / r.res);
  for (let i = Math.max(2, c - reach); i <= Math.min(n - 3, c + reach); i++) {
    let hit = 0;
    for (let j = a; j < b; j++) if (edge(i - 2, j) || edge(i - 1, j) || edge(i, j) || edge(i + 1, j) || edge(i + 2, j)) hit++;
    const share = hit / (b - a);
    // bei gleicher Stärke die Linie näher am Gebiet
    if (share > bestShare + 0.02 || (share >= bestShare - 0.02 && best >= 0 && Math.abs(i - c) < Math.abs(best - c))) (best = i), (bestShare = Math.max(bestShare, share));
  }
  return best < 0 ? null : best * r.res;
}

/* ------------------------------------------------------------------ */
/* Ein- und Ausgabe: Blatt rendern, Flurstücksgrenzen laden            */
/* ------------------------------------------------------------------ */

/** PDF-Seite als RGBA-Bild in `res` Metern je Bildpunkt beim Maßstab 1:scale; null, wenn die Seite fehlt oder zu groß würde */
export async function pageImage(pdf: Buffer, pageNo: number, scale: number, res: number): Promise<{ rgba: Uint8ClampedArray; w: number; h: number; size: { w: number; h: number } } | null> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    if (pageNo < 1 || pageNo > doc.numPages) return null;
    const page = await doc.getPage(pageNo);
    const base = page.getViewport({ scale: 1 });
    const pxPerPt = metresPerPoint(scale) / res;
    const w = Math.round(base.width * pxPerPt);
    const h = Math.round(base.height * pxPerPt);
    if (w < 50 || h < 50 || w * h > 40_000_000) return null;
    const canvas = createCanvas(w, h);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    await page.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, viewport: page.getViewport({ scale: pxPerPt }) }).promise;
    return { rgba: ctx.getImageData(0, 0, w, h).data, w, h, size: { w: base.width, h: base.height } };
  } finally {
    await doc.destroy();
  }
}

/** PDF-Seite als Kantenraster (siehe pageImage) */
export async function pageEdges(pdf: Buffer, pageNo: number, scale: number, res: number): Promise<{ raster: Raster; size: { w: number; h: number } } | null> {
  const img = await pageImage(pdf, pageNo, scale, res);
  return img ? { raster: edgeRaster(img.rgba, img.w, img.h, res), size: img.size } : null;
}

/**
 * Meridiankonvergenz (Grad): Winkel zwischen Gitter-Nord (UTM bzw. Gauß-Krüger mit Mittelmeridian `central`) und geografisch
 * Nord am Ort. Amtliche Pläne sind nach Gitter-Nord gezeichnet. Ohne Angabe gilt der UTM-Streifen (6° breit: … 9°, 15° …).
 * Vorzeichen wie `Placement.rot`: östlich des Mittelmeridians zeigt Gitter-Nord im Uhrzeigersinn neben geografisch Nord.
 */
export function gridConvergence(at: LonLat, central = Math.floor(at[0] / 6) * 6 + 3): number {
  return -(at[0] - central) * Math.sin((at[1] * Math.PI) / 180);
}

const M_PER_DEG = 111_320;
/** Länge/Breite → Meter (Ost, Nord) um den Ursprung; für wenige hundert Meter genau genug */
export const toLocalM = (p: LonLat, origin: LonLat): Pt => [(p[0] - origin[0]) * M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180), (p[1] - origin[1]) * M_PER_DEG];
export const toLonLat = (p: Pt, origin: LonLat): LonLat => [origin[0] + p[0] / (M_PER_DEG * Math.cos((origin[1] * Math.PI) / 180)), origin[1] + p[1] / M_PER_DEG];

/** Grenzpunkte der Flurstücke um den Ursprung (Meter), höchstens `radius` entfernt */
export function boundaryPoints(rings: LonLat[][], origin: LonLat, radius: number, step = 1): Pt[] {
  const local = rings.map((r) => r.map((p) => toLocalM(p, origin)));
  return dedupe(samplePolylines(local, step)).filter((p) => Math.hypot(p[0], p[1]) <= radius);
}
