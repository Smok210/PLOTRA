// Hochgeladenen Plan am Bestand einpassen: Lage, Drehung und Maßstab aus den Kanten des Planbilds und den bekannten Linien
// im Gelände (Umrisse der Nachbargebäude, wo vorhanden Flurstücksgrenzen). Verfahren wie die B-Plan-Einpassung
// (apps/api/src/lib/site/bplanLocate.ts, Abstandsfeld der Kanten, Punkte der Geländelinien darübergeschoben), hier aber ohne
// bekannten Maßstab und ohne Nordung: die Drehung kommt aus den vorherrschenden Kantenrichtungen (Bestand ist meist
// rechtwinklig), der Maßstab wird um die heutige Lage herum gesucht.
//
// Reine Funktionen auf Rastern und Punktlisten; im Browser läuft das in planFit.worker.ts.

export type Pt = [number, number];

/** Kantenbild in Bildpunkten des (verkleinerten) Planbilds; 1 = Kante */
export interface Raster {
  w: number;
  h: number;
  data: Uint8Array;
}

/** Bündelbreite der Richtungsverteilung: 90 Fächer zu 1°, Richtungen modulo 90° */
const BINS = 90;

/**
 * Kanten aus einem RGBA-Bild (Helligkeits- oder Farbsprünge) und die Verteilung ihrer Richtungen modulo 90°, gewichtet mit der
 * Stärke. Richtungen im Geländesinn (x nach rechts, y nach oben), damit sie mit den Geländelinien vergleichbar sind.
 */
export function edgeRaster(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number, threshold = 48): { raster: Raster; hist: Float64Array } {
  const data = new Uint8Array(w * h);
  const ang = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  const at = (x: number, y: number, c: number) => rgba[(y * w + x) * 4 + c];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let g = 0;
      let gx = 0;
      let gy = 0;
      for (let c = 0; c < 3; c++) {
        const ex = at(x + 1, y, c) - at(x - 1, y, c);
        const ey = at(x, y + 1, c) - at(x, y - 1, c);
        const m = Math.abs(ex) + Math.abs(ey);
        if (m > g) {
          g = m;
          gx = ex;
          gy = ey;
        }
      }
      if (g > threshold) {
        const i = y * w + x;
        data[i] = 1;
        ang[i] = Math.atan2(gy, gx);
        mag[i] = g;
      }
    }
  }
  // Richtung aus dem Sobel-Gradienten des zweifach weichgezeichneten Grauwertbilds (der Gradient am einzelnen Bildpunkt rastet
  // bei treppenförmig gezeichneten Linien auf 0°/90° ein)
  let g0 = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g0[i] = (rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3;
  for (let pass = 0; pass < 2; pass++) {
    const g1 = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++)
      for (let x = 1; x < w - 1; x++) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += g0[(y + dy) * w + x + dx];
        g1[y * w + x] = sum / 9;
      }
    g0 = g1;
  }
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      if (!data[i]) continue;
      const sx = g0[i - w + 1] + 2 * g0[i + 1] + g0[i + w + 1] - g0[i - w - 1] - 2 * g0[i - 1] - g0[i + w - 1];
      const sy = g0[i + w - 1] + 2 * g0[i + w] + g0[i + w + 1] - g0[i - w - 1] - 2 * g0[i - w] - g0[i - w + 1];
      if (sx || sy) ang[i] = Math.atan2(sy, sx);
    }
  // Richtungen nur von Kanten, die zu einer längeren Geraden gehören (Beschriftung und kurze Striche zählen nicht):
  // entlang der Kante müssen 10 der 13 Nachbarpunkte selbst Kante sein
  const hist = new Float64Array(BINS);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!data[i]) continue;
      const tx = -Math.sin(ang[i]);
      const ty = Math.cos(ang[i]);
      let n = 0;
      for (let j = -6; j <= 6; j++) {
        const xx = Math.round(x + j * tx);
        const yy = Math.round(y + j * ty);
        if (xx >= 0 && yy >= 0 && xx < w && yy < h && data[yy * w + xx]) n++;
      }
      if (n < 10) continue;
      // Bild-y zeigt nach unten → im Geländesinn Winkel −a; Richtung der Kante modulo 90° gleich der des Gradienten
      const a = -ang[i] * (180 / Math.PI);
      hist[((Math.round(a) % BINS) + BINS) % BINS] += mag[i];
    }
  return { raster: { w, h, data }, hist };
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
  return { w, h, data };
}

/** Abstand jeder Zelle zur nächsten Kante in Zellen (Zwei-Pass-Chamfer, genähert), begrenzt auf `cap` */
export function distanceField(r: Raster, cap = 12): Float32Array {
  const { w, h } = r;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = r.data[i] ? 0 : 1e6;
  const B = Math.SQRT2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let v = d[i];
      if (x > 0) v = Math.min(v, d[i - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[i - w] + 1);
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
      if (x < w - 1) v = Math.min(v, d[i + 1] + 1);
      if (y < h - 1) {
        v = Math.min(v, d[i + w] + 1);
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + B);
        if (x > 0) v = Math.min(v, d[i + w - 1] + B);
      }
      d[i] = Math.min(v, cap);
    }
  }
  return d;
}

/**
 * Trefferwert gegen die Umgebung: Wert minus Mittel im Fenster ±`r` Bildpunkte. Eine Linie im freien Feld zählt voll, dichte
 * Textur (Baumkronen, Schraffur, Beschriftung) zählt nichts – sonst gewinnen Lagen, die die Geländelinien in dichte Bereiche des
 * Plans schieben.
 */
export function contrastField(field: Float32Array, w: number, h: number, r: number): Float32Array {
  const I = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += field[y * w + x];
      I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const s = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      out[y * w + x] = field[y * w + x] - s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

/** Gipfel je Drehung und Maßstab, die in die Feinsuche gehen */
const PEAKS = 5;

/** die `n` höchsten Werte eines Rasters, je mindestens `r` Zellen voneinander entfernt: [x, y, Wert] */
export function peaks(grid: Float32Array, w: number, h: number, n: number, r: number): [number, number, number][] {
  // nur lokale Höchstwerte (3×3) sortieren, nicht das ganze Raster
  const loc: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = grid[y * w + x];
      let top = true;
      for (let dy = -1; dy <= 1 && top; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if ((dx || dy) && xx >= 0 && yy >= 0 && xx < w && yy < h && grid[yy * w + xx] > v) {
            top = false;
            break;
          }
        }
      if (top) loc.push(y * w + x);
    }
  loc.sort((a, b) => grid[b] - grid[a]);
  const out: [number, number, number][] = [];
  for (const i of loc) {
    if (out.length >= n) break;
    const x = i % w;
    const y = Math.floor(i / w);
    if (out.every(([px, py]) => Math.max(Math.abs(px - x), Math.abs(py - y)) > r)) out.push([x, y, grid[i]]);
  }
  return out;
}

/** Feld auf Zellen von `f`×`f` Bildpunkten mitteln */
export function poolMean(field: Float32Array, w: number, h: number, f: number): Float32Array {
  const W = Math.ceil(w / f);
  const H = Math.ceil(h / f);
  const sum = new Float32Array(W * H);
  const n = new Float32Array(W * H);
  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / f) * W;
    for (let x = 0; x < w; x++) {
      const i = row + Math.floor(x / f);
      sum[i] += field[y * w + x];
      n[i]++;
    }
  }
  for (let i = 0; i < sum.length; i++) sum[i] = n[i] ? sum[i] / n[i] : 0;
  return sum;
}

/** Trefferwert je Zelle: 1 auf einer Kante, fällt mit dem Abstand ab (σ in Zellen) */
export function scoreField(r: Raster, sigma = 1.2): Float32Array {
  const d = distanceField(r);
  const s = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) s[i] = Math.exp(-d[i] / sigma);
  return s;
}

/** Linienzüge in gleichmäßige Punkte zerlegen (Schritt in Metern), doppelte auf einem Raster von `step` zusammengelegt */
export function samplePolylines(lines: Pt[][], step: number): Pt[] {
  const out: Pt[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    for (let i = 0; i + 1 < l.length; i++) {
      const [ax, ay] = l[i];
      const [bx, by] = l[i + 1];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
      for (let k = 0; k < n; k++) {
        const p: Pt = [ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n];
        const key = `${Math.round(p[0] / step)},${Math.round(p[1] / step)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(p);
      }
    }
  }
  return out;
}

/** Richtungsverteilung der Geländelinien modulo 90°, gewichtet mit der Länge */
export function lineHistogram(lines: Pt[][]): Float64Array {
  const hist = new Float64Array(BINS);
  for (const l of lines)
    for (let i = 0; i + 1 < l.length; i++) {
      const dx = l[i + 1][0] - l[i][0];
      const dy = l[i + 1][1] - l[i][1];
      const len = Math.hypot(dx, dy);
      if (len < 0.5) continue;
      const a = Math.atan2(dy, dx) * (180 / Math.PI);
      hist[(((Math.round(a) % BINS) + BINS) % BINS)] += len;
    }
  return hist;
}

/**
 * Drehungen, die die Kantenrichtungen des Plans auf die des Geländes legen (Grad, gegen den Uhrzeigersinn, modulo 90°): die
 * Gipfel der Kreuzkorrelation beider Verteilungen. Leer, wenn die Verteilungen keine deutliche Richtung haben.
 */
export function rotationCandidates(img: Float64Array, ground: Float64Array, peaks = 3): number[] {
  const smooth = (h: Float64Array) => {
    const s = new Float64Array(BINS);
    for (let i = 0; i < BINS; i++) for (let d = -4; d <= 4; d++) s[i] += h[(i + d + BINS) % BINS] * (5 - Math.abs(d));
    return s;
  };
  // Blattrichtung (Rahmen, Schriftfeld, Beschriftung) liegt fast immer achsparallel im Bild: schwächer gewichten, damit die
  // Richtung des Bestands durchkommt; ist der Bestand selbst achsparallel gezeichnet, trägt er den Gipfel trotzdem
  const im = Float64Array.from(img, (v, i) => (Math.min(i, BINS - i) <= 2 ? v * 0.25 : v));
  const a = smooth(im);
  const b = smooth(ground);
  const corr = new Float64Array(BINS);
  for (let d = 0; d < BINS; d++) for (let i = 0; i < BINS; i++) corr[d] += a[i] * b[(i + d) % BINS];
  const mean = corr.reduce((s, v) => s + v, 0) / BINS;
  const order = [...corr.keys()].sort((x, y) => corr[y] - corr[x]);
  if (!(corr[order[0]] > mean * 1.25)) return [];
  const out: number[] = [];
  for (const d of order) {
    if (out.length >= peaks) break;
    if (corr[d] < corr[order[0]] * 0.35) break;
    if (out.every((o) => Math.min(Math.abs(o - d), BINS - Math.abs(o - d)) >= 8)) out.push(d);
  }
  return out;
}

/** Abbildung Gelände → Bild: u = ox + k(c·qx + s·qy), v = oy + k(s·qx − c·qy) mit q = p − origin, (c, s) = (cos φ, sin φ) */
export interface Fit {
  /** Drehung des Plans im Gelände (Grad, gegen den Uhrzeigersinn) */
  rot: number;
  /** Bildpunkte je Meter */
  k: number;
  /** Bildlage des Bezugspunkts (Bildpunkte, y nach unten) */
  ox: number;
  oy: number;
}

export function groundToImage(p: Pt, origin: Pt, f: Fit): Pt {
  const a = (f.rot * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const qx = p[0] - origin[0];
  const qy = p[1] - origin[1];
  return [f.ox + f.k * (c * qx + s * qy), f.oy + f.k * (s * qx - c * qy)];
}

export function imageToGround(u: Pt, origin: Pt, f: Fit): Pt {
  const a = (f.rot * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const x = (u[0] - f.ox) / f.k;
  const y = (u[1] - f.oy) / f.k;
  // Umkehrung der Matrix [[c, s], [s, −c]] (zu sich selbst invers)
  return [origin[0] + c * x + s * y, origin[1] + s * x - c * y];
}

export interface FitInput {
  /** Kantenbild (Bildpunkte des verkleinerten Plans) und Richtungsverteilung aus edgeRaster */
  raster: Raster;
  hist: Float64Array;
  /** Geländelinien in lokalen Metern */
  lines: Pt[][];
  /** Bezugspunkt: heutige Planmitte im Gelände */
  origin: Pt;
  /** heutige Bildpunkte je Meter (Ausgangswert des Maßstabs) */
  k0: number;
  /** Maßstab höchstens um diesen Faktor anders als heute (Standard 2,5) */
  kRange?: number;
  /** nur Lage und Maßstab nahe der heutigen Drehung suchen (Grad), sonst alle Drehungen */
  rot0?: number;
  onProgress?: (share: number) => void;
}

export interface FitResult extends Fit {
  /** bester Trefferwert gegen die anderen Lagen derselben Drehung und desselben Maßstabs (Standardabweichungen) */
  z: number;
  /** Anteil der Geländepunkte auf dem Blatt, die höchstens 1,5 Bildpunkte neben einer Kante liegen */
  onEdge: number;
  /** Trefferwert der besten deutlich anderen Lage, relativ zur besten (nahe 1 = zweite, gleich gute Lösung) */
  runnerUp: number;
  /** Zahl der Geländepunkte */
  points: number;
}

/** Ist die Einpassung belastbar genug, um den Plan ohne Rückfrage dorthin zu legen? */
export const fitTrusted = (r: FitResult | null): boolean => !!r && r.points >= 60 && r.z >= 3 && r.onEdge >= 0.5 && r.runnerUp <= 0.8;

const take = <T,>(a: T[], n: number): T[] => (a.length <= n ? a : a.filter((_, i) => i % Math.ceil(a.length / n) === 0));

/** mittlerer Trefferwert der Punkte (Gelände) in einem Raster mit `f` Rasterpunkten je Bildpunkt; Punkte außerhalb zählen 0 */
function scoreAt(field: Float32Array, r: Raster, f: number, pts: Pt[], origin: Pt, fit: Fit): number {
  const a = (fit.rot * Math.PI) / 180;
  const c = Math.cos(a) * fit.k;
  const s = Math.sin(a) * fit.k;
  let sum = 0;
  for (const p of pts) {
    const qx = p[0] - origin[0];
    const qy = p[1] - origin[1];
    const x = Math.round((fit.ox + c * qx + s * qy) * f);
    const y = Math.round((fit.oy + s * qx - c * qy) * f);
    if (x >= 0 && y >= 0 && x < r.w && y < r.h) sum += field[y * r.w + x];
  }
  return sum / pts.length;
}

/** Trefferwert einer Lage im feinen Raster (wie die Feinsuche ihn misst; für Tests und Fehlersuche) */
export function fitScore(raster: Raster, lines: Pt[][], origin: Pt, fit: Fit, step = 1): number {
  return scoreAt(contrastField(scoreField(raster, 1.5), raster.w, raster.h, 8), raster, 1, samplePolylines(lines, step), origin, fit);
}

interface Cand extends Fit {
  z: number;
  score: number;
}

/**
 * Plan einpassen. Grob: für jede Drehung (aus den Kantenrichtungen) und jeden Maßstab alle Lagen des Bezugspunkts auf dem
 * Blatt im groben Raster, gewertet gegen die übrigen Lagen derselben Drehung und desselben Maßstabs (das gleicht dichte
 * Schraffuren und Beschriftungen aus). Fein: die besten Kandidaten im vollen Raster mit kleiner Drehung, Maßstab und Lage.
 */
export function fitPlan(input: FitInput): FitResult | null {
  const { raster: fine, origin, k0 } = input;
  const kRange = input.kRange ?? 2.5;
  // grobes Raster: längste Seite etwa 110 Zellen
  const cf = Math.max(1, Math.round(Math.max(fine.w, fine.h) / 90));
  // grobes Feld: Mittel der feinen Trefferwerte je Zelle (nicht „Zelle ist Kante, wenn ein Teil Kante ist“ – bei dichten
  // Plänen mit Bäumen, Schraffuren und Farbflächen wäre dann fast jede Zelle Kante und die Vorsuche blind)
  const coarse = { w: Math.ceil(fine.w / cf), h: Math.ceil(fine.h / cf), data: new Uint8Array(0) };
  const cField = poolMean(contrastField(scoreField(fine, Math.max(1.5, cf / 3)), fine.w, fine.h, 2 * cf), fine.w, fine.h, cf);
  // Punkte: Schritt etwa eine grobe Zelle beim kleinsten gesuchten Maßstab
  const cellM = cf / (k0 * kRange);
  const allPts = samplePolylines(input.lines, Math.max(0.25, cellM / 2));
  if (allPts.length < 60) return null;
  const few = take(allPts, 160);
  const many = take(allPts, 2500);

  // Drehungen
  let rots: number[];
  if (input.rot0 !== undefined) rots = [-3, -1.5, 0, 1.5, 3].map((d) => input.rot0! + d);
  else {
    const base = rotationCandidates(input.hist, lineHistogram(input.lines));
    rots = base.length ? base.flatMap((d) => [0, 90, 180, 270].flatMap((q) => [-2, 0, 2].map((e) => d + q + e))) : Array.from({ length: 72 }, (_, i) => i * 5);
  }
  // Maßstäbe: Schritte von 7 %
  const ks: number[] = [];
  for (let k = k0 / kRange; k <= k0 * kRange * 1.0001; k *= 1.07) ks.push(k);

  const cands: Cand[] = [];
  const W = coarse.w;
  const H = coarse.h;
  const dx = new Int32Array(few.length);
  const dy = new Int32Array(few.length);
  let done = 0;
  const total = rots.length * ks.length;
  for (const rot of rots) {
    const a = (rot * Math.PI) / 180;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (const k of ks) {
      // Versatz jedes Punkts gegen den Bezugspunkt in groben Zellen
      const kc = k / cf;
      for (let i = 0; i < few.length; i++) {
        const qx = few[i][0] - origin[0];
        const qy = few[i][1] - origin[1];
        dx[i] = Math.round(kc * (ca * qx + sa * qy));
        dy[i] = Math.round(kc * (sa * qx - ca * qy));
      }
      const grid = new Float32Array(W * H);
      let sum = 0;
      let sum2 = 0;
      for (let oy = 0; oy < H; oy++) {
        for (let ox = 0; ox < W; ox++) {
          let s = 0;
          for (let i = 0; i < few.length; i++) {
            const x = ox + dx[i];
            const y = oy + dy[i];
            if (x >= 0 && y >= 0 && x < W && y < H) s += cField[y * W + x];
          }
          s /= few.length;
          grid[oy * W + ox] = s;
          sum += s;
          sum2 += s * s;
        }
      }
      const n = W * H;
      const mean = sum / n;
      const sd = Math.sqrt(Math.max(1e-12, sum2 / n - mean * mean));
      // die besten getrennten Gipfel (nicht nur den besten: der richtige liegt bei dichten Plänen oft knapp dahinter)
      for (const [bx, by, best] of peaks(grid, W, H, PEAKS, 3)) cands.push({ rot, k, ox: (bx + 0.5) * cf, oy: (by + 0.5) * cf, z: (best - mean) / sd, score: best - mean });
      done++;
      if (input.onProgress && done % 8 === 0) input.onProgress((0.8 * done) / total);
    }
  }
  if (!cands.length) return null;

  // fein: die besten Kandidaten (verschiedene Lagen) im vollen Raster
  // Rangfolge: abwechselnd nach dem Überschuss über den Mittelwert der übrigen Lagen und nach Standardabweichungen. Jede Wertung
  // allein hat eine Schlagseite (Überschuss: sehr kleine Maßstäbe, bei denen viele Punkte in dieselbe Zelle fallen und zufällig
  // hohe Spitzen entstehen; Standardabweichungen: Lagen mit wenigen Punkten auf dem Blatt)
  const byScore = [...cands].sort((p, q) => q.score - p.score);
  const byZ = [...cands].sort((p, q) => q.z - p.z);
  const ordered: Cand[] = [];
  const seenC = new Set<Cand>();
  for (let i = 0; i < cands.length; i++)
    for (const c of [byZ[i], byScore[i]])
      if (!seenC.has(c)) {
        seenC.add(c);
        ordered.push(c);
      }
  const centre = (c: Fit) => imageToGround([fine.w / 2, fine.h / 2], origin, c);
  const distinct: Cand[] = [];
  for (const c of ordered) {
    if (distinct.length >= 16) break;
    const m = centre(c);
    if (distinct.every((d) => { const n = centre(d); return Math.hypot(n[0] - m[0], n[1] - m[1]) > (3 * cf) / k0 || Math.abs(Math.log(d.k / c.k)) > 0.05 || Math.abs(((d.rot - c.rot + 540) % 360) - 180) > 2; }))
      distinct.push(c);
  }
  const fField = contrastField(scoreField(fine, 1.5), fine.w, fine.h, 8);
  const some = take(many, 600);
  const refined = distinct.map((c, i) => {
    let b: Fit & { score: number } = { ...c, score: scoreAt(fField, fine, 1, many, origin, c) };
    const reach = cf;
    for (const rot of [-1.5, -0.75, 0, 0.75, 1.5].map((d) => c.rot + d))
      for (const k of [0.97, 0.985, 1, 1.015, 1.03].map((f) => c.k * f))
        for (let oy = c.oy - reach; oy <= c.oy + reach; oy += Math.max(1, cf / 3))
          for (let ox = c.ox - reach; ox <= c.ox + reach; ox += Math.max(1, cf / 3)) {
            const s = scoreAt(fField, fine, 1, some, origin, { rot, k, ox, oy });
            if (s > b.score) b = { rot, k, ox, oy, score: s };
          }
    // letzte Verfeinerung mit allen Punkten: Lage auf einen Bildpunkt, Drehung 0,2°, Maßstab 0,5 %
    let improved = true;
    let b2 = { ...b, score: scoreAt(fField, fine, 1, many, origin, b) };
    for (let it = 0; improved && it < 60; it++) {
      improved = false;
      for (const d of [
        { ox: 1 }, { ox: -1 }, { oy: 1 }, { oy: -1 }, { rot: 0.2 }, { rot: -0.2 }, { k: 1.005 }, { k: 0.995 },
        { ox: 0.5 }, { ox: -0.5 }, { oy: 0.5 }, { oy: -0.5 }, { rot: 0.05 }, { rot: -0.05 }, { k: 1.0015 }, { k: 0.9985 }
      ] as Partial<Fit>[]) {
        const t: Fit = { rot: b2.rot + (d.rot ?? 0), k: b2.k * (d.k ?? 1), ox: b2.ox + (d.ox ?? 0), oy: b2.oy + (d.oy ?? 0) };
        const s = scoreAt(fField, fine, 1, many, origin, t);
        if (s > b2.score) {
          b2 = { ...t, score: s };
          improved = true;
        }
      }
    }
    input.onProgress?.(0.8 + (0.2 * (i + 1)) / distinct.length);
    return { ...b2, z: c.z };
  });
  refined.sort((p, q) => q.score - p.score);
  const best = refined[0];
  const bc = centre(best);
  const other = refined.slice(1).filter((r) => {
    const m = centre(r);
    return Math.hypot(m[0] - bc[0], m[1] - bc[1]) > 15 || Math.abs(Math.log(r.k / best.k)) > 0.15;
  });
  const runnerUp = other.length ? Math.max(...other.map((r) => r.score)) / best.score : 0;

  // Anteil der Punkte auf dem Blatt nahe einer Kante
  const d = distanceField(fine, 4);
  let on = 0;
  let inside = 0;
  for (const p of many) {
    const [u, v] = groundToImage(p, origin, best);
    const x = Math.round(u);
    const y = Math.round(v);
    if (x < 0 || y < 0 || x >= fine.w || y >= fine.h) continue;
    inside++;
    if (d[y * fine.w + x] <= 1.5) on++;
  }
  const norm = ((best.rot % 360) + 360) % 360;
  return { rot: norm, k: best.k, ox: best.ox, oy: best.oy, z: best.z, onEdge: inside ? on / inside : 0, runnerUp, points: inside };
}
