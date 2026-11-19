// Standort-Tool (Dok. 59): reine Geometrie für Skizzen und das Bearbeiten der automatischen Achsen/Grünzüge.
// Keine Svelte-Abhängigkeit (testbar). Koordinaten: lokale Meter (x Ost, y Nord) als flache Folge [x0, y0, x1, y1, …].
// Die Bedienung (SketchLayer.svelte) rechnet Bildschirmtoleranzen über den Maßstab k (px je m) in Meter um.
import type { Flat, Sketch, SketchKind, SiteMapEdits, Structure } from './siteMapTypes';

export type P = [number, number];
export type Tone = Sketch['tone'];
export const SKETCH_TONES: Tone[] = ['accent', 'green', 'ink'];

/** Mindestzahl der Punkte je Art (Text: Ankerpunkt) */
export const MIN_POINTS: Record<SketchKind, number> = { arrow: 2, line: 2, area: 3, text: 1 };
/** Pfeil endet nach dem zweiten Punkt von selbst */
export const MAX_POINTS: Partial<Record<SketchKind, number>> = { arrow: 2, text: 1 };

/** auf 0,1 m runden und in den Bereich halten, den der Server annimmt (±10 km) */
const r1 = (v: number) => Math.round(Math.max(-9999, Math.min(9999, v)) * 10) / 10;

export function pointsOf(f: Flat): P[] {
  const out: P[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
}
export function flatOf(pts: P[]): Flat {
  const out: Flat = [];
  for (const p of pts) out.push(r1(p[0]), r1(p[1]));
  return out;
}

/** Abstand Punkt–Strecke (m) und Lage des Fußpunkts (0–1) */
export function distToSegment(p: P, a: P, b: P): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t };
}

/** kürzester Abstand zu einer Linie (offen) bzw. zum Rand eines Rings (geschlossen) */
export function distToPolyline(p: P, f: Flat, closed = false): number {
  const pts = pointsOf(f);
  if (pts.length === 1) return Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]);
  let best = Infinity;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) best = Math.min(best, distToSegment(p, pts[i], pts[(i + 1) % pts.length]).d);
  return best;
}

export function pointInPolygon(p: P, f: Flat): boolean {
  let inside = false;
  const n = f.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = f[2 * i];
    const yi = f[2 * i + 1];
    const xj = f[2 * j];
    const yj = f[2 * j + 1];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Trifft der Punkt die Skizze? tol in Metern. Flächen: Rand oder Innenfläche; Text: Kasten um den Anker (Breite geschätzt) */
export function hitSketch(s: Sketch, p: P, tol: number, k = 1): boolean {
  if (s.kind === 'text') {
    const w = textBoxWidth(s.text ?? '') / Math.max(k, 1e-9);
    const h = 16 / Math.max(k, 1e-9);
    const [x, y] = [s.pts[0], s.pts[1]];
    return p[0] >= x - tol && p[0] <= x + w + tol && p[1] >= y - tol && p[1] <= y + h * 0.8 + tol;
  }
  if (s.kind === 'area') return pointInPolygon(p, s.pts) || distToPolyline(p, s.pts, true) <= tol;
  return distToPolyline(p, s.pts) <= tol;
}

/** oberste getroffene Skizze (die zuletzt gezeichnete liegt oben) */
export function pickSketch(sketches: Sketch[], p: P, tol: number, k = 1): Sketch | null {
  for (let i = sketches.length - 1; i >= 0; i--) if (hitSketch(sketches[i], p, tol, k)) return sketches[i];
  return null;
}

/** Breite des Skizzentexts in px (DM Sans 12,5 px halbfett, grob) */
export function textBoxWidth(text: string): number {
  return Math.max(8, text.length * 7.1);
}

/** nächster Stützpunkt innerhalb tol (m), sonst -1 */
export function nearestVertex(f: Flat, p: P, tol: number): number {
  let best = -1;
  let bd = tol;
  for (let i = 0; i + 1 < f.length; i += 2) {
    const d = Math.hypot(f[i] - p[0], f[i + 1] - p[1]);
    if (d <= bd) {
      bd = d;
      best = i / 2;
    }
  }
  return best;
}

export function moveVertex(f: Flat, i: number, p: P): Flat {
  const out = f.slice();
  out[2 * i] = r1(p[0]);
  out[2 * i + 1] = r1(p[1]);
  return out;
}
export function translate(f: Flat, dx: number, dy: number): Flat {
  return f.map((v, i) => r1(v + (i % 2 ? dy : dx)));
}
/** neuen Stützpunkt nach Index i einfügen (Ziehen am Mittelpunkt einer Strecke) */
export function insertVertex(f: Flat, after: number, p: P): Flat {
  const out = f.slice();
  out.splice(2 * (after + 1), 0, r1(p[0]), r1(p[1]));
  return out;
}
/** Stützpunkt entfernen, wenn die Mindestzahl bleibt; sonst unverändert */
export function removeVertex(f: Flat, i: number, min = 2): Flat {
  if (f.length / 2 <= min) return f;
  const out = f.slice();
  out.splice(2 * i, 2);
  return out;
}
/** Mittelpunkte der Strecken (Griffe zum Einfügen); geschlossen auch die Schlussstrecke */
export function midpoints(f: Flat, closed = false): P[] {
  const pts = pointsOf(f);
  const out: P[] = [];
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  return out;
}

/** aufeinanderfolgende fast gleiche Punkte (< minDist m) zusammenfassen */
export function dedupe(pts: P[], minDist: number): P[] {
  const out: P[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= minDist) out.push(p);
  }
  return out;
}

/** Richtung auf 15°-Schritte rasten (Umschalttaste) */
export function snapAngle(from: P, to: P, stepDeg = 15): P {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (!len) return to;
  const step = (stepDeg * Math.PI) / 180;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  return [from[0] + Math.cos(a) * len, from[1] + Math.sin(a) * len];
}

export function canFinish(kind: SketchKind, pts: P[]): boolean {
  return pts.length >= MIN_POINTS[kind];
}

/** fertige Skizze aus dem Entwurf, oder null wenn zu wenige (verschiedene) Punkte */
export function finishSketch(kind: SketchKind, pts: P[], tone: Tone, minDist: number, text?: string, id = newSketchId()): Sketch | null {
  const clean = kind === 'text' ? pts.slice(0, 1) : dedupe(pts, minDist);
  if (kind === 'area' && clean.length > 3) {
    // Schlusspunkt auf dem Startpunkt (Klick zum Schließen) nicht doppelt speichern
    const a = clean[0];
    const z = clean[clean.length - 1];
    if (Math.hypot(a[0] - z[0], a[1] - z[1]) < minDist) clean.pop();
  }
  if (!canFinish(kind, clean)) return null;
  if (kind === 'text' && !text?.trim()) return null;
  const s: Sketch = { id, kind, pts: flatOf(clean), tone };
  if (kind === 'text') s.text = text!.trim().slice(0, 120);
  return s;
}

let seq = 0;
export function newSketchId(): string {
  seq = (seq + 1) % 1e6;
  return `sk-${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

/** Klick-Erkennung: zweiter Klick nahe am ersten und schnell danach → Doppelklick */
export function isDoubleClick(prev: { t: number; x: number; y: number } | null, now: { t: number; x: number; y: number }, ms = 350, px = 6): boolean {
  return !!prev && now.t - prev.t <= ms && Math.hypot(now.x - prev.x, now.y - prev.y) <= px;
}

/** Änderungen gleich? (für den Rückgängig-Verlauf: keine Leereinträge) */
export function sameEdits(a: SiteMapEdits, b: SiteMapEdits): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** geänderter automatischer Vorschlag (ausgeblendet oder verschoben) – einzeln wiederherstellbar */
export interface ChangedSuggestion {
  id: string;
  kind: 'axis' | 'corridor';
  /** Straßenname der Achse bzw. Name des Grünzugs, falls bekannt */
  name?: string;
  hidden: boolean;
  moved: boolean;
}
/**
 * Ausgeblendete und verschobene Vorschläge, die es im aktuellen Plan noch gibt (Achsen vor Grünzügen, je in Planreihenfolge).
 * Ausgeblendete stehen vorn: sie sind auf dem Plan nicht mehr zu sehen und nur hier zurückzuholen.
 */
export function changedSuggestions(structure: Pick<Structure, 'axes' | 'corridors'>, edits: Pick<SiteMapEdits, 'hidden' | 'moved'>): ChangedSuggestion[] {
  const hidden = new Set(edits.hidden);
  const out: ChangedSuggestion[] = [];
  const add = (id: string, kind: ChangedSuggestion['kind'], name?: string) => {
    const h = hidden.has(id);
    const m = Object.prototype.hasOwnProperty.call(edits.moved, id);
    if (h || m) out.push({ id, kind, name: name?.trim() || undefined, hidden: h, moved: m && !h });
  };
  for (const a of structure.axes) add(a.id, 'axis', a.name);
  for (const c of structure.corridors) add(c.id, 'corridor', c.label);
  return [...out.filter((x) => x.hidden), ...out.filter((x) => !x.hidden)];
}
