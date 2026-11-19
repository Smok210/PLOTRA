// Zeichenwerkzeuge des Grundriss-Editors (Dok. 57 E3): Wand/Polylinie, Rechteck, Polygon, Hilfslinie, Messen. Reine Zustandsmaschine
// und Geometrie im Modellrahmen eines Teilstücks, ohne Svelte und ohne Bauteilmodell; Fang und Prüfung liefert planDrawBind.ts,
// die Anbindung ans Plan-Blatt planDrawMode.svelte.ts.
//
//   Wand (W)      Klick setzt Punkte; Enter bzw. Doppelklick beendet (mindestens ein Abschnitt), Rücktaste nimmt den letzten Punkt.
//   Rechteck (N)  erst eine Kante (zwei Klicks, beliebige Richtung), dann die Tiefe (dritter Klick, quer zur Kante).
//   Polygon (P)   Punkte wie die Wand; Klick auf den Startpunkt bzw. Enter (ab drei Punkten) schließt den Zug.
//   Hilfslinie (L) zwei Klicks: Konstruktionsgerade durch beide Punkte (nur zum Fangen, nicht gespeichert).
//   Messen (D)    zwei Klicks: Abstand und Richtung.

export type DrawTool = 'wall' | 'rect' | 'polygon' | 'guide' | 'measure';
export type DPt = readonly [number, number];
type P = [number, number];

/** Werkzeuge der Leiste mit Kürzel (R bleibt Drehen, B Drehpunkt); `label` ist der englische Schlüssel für t() */
export const DRAW_TOOLS: readonly { tool: DrawTool | null; icon: string; label: string; key: string }[] = [
  { tool: null, icon: 'cursor', label: 'Select', key: 'V' },
  { tool: 'wall', icon: 'polyline', label: 'Wall / polyline', key: 'W' },
  { tool: 'rect', icon: 'draw-rect', label: 'Rectangle room', key: 'N' },
  { tool: 'polygon', icon: 'polygon', label: 'Polygon room', key: 'P' },
  { tool: 'guide', icon: 'guide-line', label: 'Construction line', key: 'L' },
  { tool: 'measure', icon: 'ruler', label: 'Measure', key: 'D' }
];

export interface DrawState {
  tool: DrawTool;
  /** gesetzte Punkte (Modellrahmen) */
  pts: P[];
  /** Zeiger (gefangen) */
  cursor: P | null;
}
/** Ergebnis eines Klicks: neuer Zustand und – wenn der Zug fertig ist – ob offen (Polylinie) oder geschlossen (Rechteck, Polygon) */
export interface DrawStep { state: DrawState; finish: null | 'open' | 'closed' }
export type Seg = [P, P];

/** kürzester sinnvoller Abschnitt bzw. kleinste Rechtecktiefe (m) */
export const MIN_SEG_M = 0.1;
/** Klick so nah am Startpunkt schließt das Polygon (m; der Fang legt den Zeiger genau darauf) */
export const CLOSE_TOL_M = 0.01;

const dist = (a: DPt, b: DPt): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cp = (p: DPt): P => [p[0], p[1]];

export const drawStart = (tool: DrawTool): DrawState => ({ tool, pts: [], cursor: null });
export const drawMove = (s: DrawState, p: DPt): DrawState => ({ ...s, cursor: cp(p) });

/** Klick an p (gefangen) */
export function drawClick(s: DrawState, p: DPt): DrawStep {
  const q = cp(p);
  const last = s.pts[s.pts.length - 1];
  // zweiter Klick eines Doppelklicks bzw. derselbe Punkt: nichts
  if (last && dist(last, q) < 1e-3) return { state: { ...s, cursor: q }, finish: null };
  const add = (finish: DrawStep['finish'] = null): DrawStep => ({ state: { ...s, pts: [...s.pts, q], cursor: q }, finish });
  switch (s.tool) {
    case 'guide':
    case 'measure':
      return add(s.pts.length >= 1 ? 'open' : null);
    case 'rect':
      if (s.pts.length < 2) return s.pts.length === 1 && dist(s.pts[0]!, q) < MIN_SEG_M ? { state: s, finish: null } : add();
      return rectCorners(s.pts[0]!, s.pts[1]!, q) ? add('closed') : { state: s, finish: null };
    case 'polygon':
      if (s.pts.length >= 3 && dist(s.pts[0]!, q) <= CLOSE_TOL_M) return { state: { ...s, cursor: q }, finish: 'closed' };
      return add();
    case 'wall':
      return add();
  }
}

/** Enter bzw. Doppelklick: Polylinie ab einem Abschnitt beenden, Polygon ab drei Punkten schließen */
export function drawEnter(s: DrawState): DrawStep['finish'] {
  if (s.tool === 'wall') return s.pts.length >= 2 ? 'open' : null;
  if (s.tool === 'polygon') return s.pts.length >= 3 ? 'closed' : null;
  return null;
}

/** Rücktaste: letzten Punkt zurücknehmen */
export const drawBack = (s: DrawState): DrawState => ({ ...s, pts: s.pts.slice(0, -1) });

/** Rechteck aus Kante a–b und Tiefenpunkt c: Ecken a, b, b + n·t, a + n·t (n links der Kante); null bei zu kurzer Kante bzw. Tiefe */
export function rectCorners(a: DPt, b: DPt, c: DPt): [P, P, P, P] | null {
  const L = dist(a, b);
  if (L < MIN_SEG_M) return null;
  const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const n: P = [-u[1], u[0]];
  const t = (c[0] - a[0]) * n[0] + (c[1] - a[1]) * n[1];
  if (Math.abs(t) < MIN_SEG_M) return null;
  return [cp(a), cp(b), [b[0] + n[0] * t, b[1] + n[1] * t], [a[0] + n[0] * t, a[1] + n[1] * t]];
}
/** Tiefe des Rechtecks (vorzeichenbehaftet, + links der Kante) */
export function rectDepth(a: DPt, b: DPt, c: DPt): number {
  const L = dist(a, b) || 1;
  return ((c[0] - a[0]) * -(b[1] - a[1]) + (c[1] - a[1]) * (b[0] - a[0])) / L;
}

const chain = (pts: readonly P[]): Seg[] => pts.slice(1).map((p, i) => [pts[i]!, p]);
const ring = (pts: readonly P[]): Seg[] => pts.map((p, i) => [p, pts[(i + 1) % pts.length]!]);

/**
 * Vorschau: gesetzte Abschnitte (`placed`), der Abschnitt zum Zeiger (`rubber`) und beim Polygon die Schließlinie zum Start (`closing`).
 * Beim Rechteck sind ab gesetzter Kante alle vier Seiten `rubber`.
 */
export function drawPreview(s: DrawState): { placed: Seg[]; rubber: Seg[]; closing: Seg | null } {
  const c = s.cursor;
  const last = s.pts[s.pts.length - 1];
  if (s.tool === 'rect') {
    if (s.pts.length === 1 && c) return { placed: [], rubber: dist(s.pts[0]!, c) > 1e-6 ? [[s.pts[0]!, c]] : [], closing: null };
    if (s.pts.length >= 2) {
      const r = c ? rectCorners(s.pts[0]!, s.pts[1]!, c) : null;
      return r ? { placed: [], rubber: ring(r), closing: null } : { placed: [[s.pts[0]!, s.pts[1]!]], rubber: [], closing: null };
    }
    return { placed: [], rubber: [], closing: null };
  }
  const placed = s.tool === 'guide' || s.tool === 'measure' ? [] : chain(s.pts);
  const rubber: Seg[] = last && c && dist(last, c) > 1e-6 && !((s.tool === 'guide' || s.tool === 'measure') && s.pts.length >= 2) ? [[last, c]] : [];
  const closing: Seg | null = s.tool === 'polygon' && s.pts.length >= 2 && c ? [c, s.pts[0]!] : null;
  return { placed, rubber, closing };
}

/** Abschnitte eines fertigen Zugs (Wände) */
export function drawSegments(s: DrawState, finish: 'open' | 'closed'): Seg[] {
  if (s.tool === 'rect') {
    const r = s.pts.length >= 3 ? rectCorners(s.pts[0]!, s.pts[1]!, s.pts[2]!) : null;
    return r ? ring(r) : [];
  }
  if (s.tool === 'polygon' && finish === 'closed') return s.pts.length >= 3 ? ring(s.pts) : [];
  if (s.tool === 'wall' || s.tool === 'polygon') return chain(s.pts);
  return [];
}

/** Punkt in Polarlage zum Bezugspunkt: Richtung frei auf 0,1°, Länge auf `step` (Raster) bzw. den Millimeter */
export function polar(base: DPt, p: DPt, step = 0.001): P {
  const L = dist(base, p);
  if (L < 1e-9) return cp(base);
  const deg = Math.round(((Math.atan2(p[1] - base[1], p[0] - base[0]) * 180) / Math.PI) * 10) / 10;
  const l = Math.max(step, Math.round(L / step) * step);
  const r = (deg * Math.PI) / 180;
  return [base[0] + Math.cos(r) * l, base[1] + Math.sin(r) * l];
}

/** Länge und Richtung (Grad, Modellrahmen) eines Abschnitts */
export const segLen = (s: readonly [DPt, DPt]): number => dist(s[0], s[1]);
export const segDeg = (s: readonly [DPt, DPt]): number => (Math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]) * 180) / Math.PI;

export interface AxisWall { a: DPt; b: DPt; thickness: number }
/** Wand gilt als gleichgerichtet unter diesem Winkel (Grad) */
const PARALLEL_DEG = 1;
/** kürzestes Reststück nach dem Ausschneiden (m) */
export const MIN_PIECE_M = 0.05;

/**
 * Abschnitt a–b (neue Wand der Stärke th) ohne die Teile, die auf bestehenden Wänden liegen: gleichgerichtete Wände, deren Körper sich
 * mit dem der neuen Wand überdeckt (z. B. Rechteckkante an einer Wandfläche bzw. Achse). Ergebnis: die übrigen Stücke (≥ 5 cm).
 */
export function trimSegment(a: DPt, b: DPt, th: number, walls: readonly AxisWall[]): Seg[] {
  const L = dist(a, b);
  if (L < 1e-9) return [];
  const u: P = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  const sinTol = Math.sin((PARALLEL_DEG * Math.PI) / 180);
  const cut: [number, number][] = [];
  for (const w of walls) {
    const wl = dist(w.a, w.b);
    if (wl < 1e-6) continue;
    const wu: P = [(w.b[0] - w.a[0]) / wl, (w.b[1] - w.a[1]) / wl];
    if (Math.abs(u[0] * wu[1] - u[1] * wu[0]) > sinTol) continue;
    // Abstand der neuen Achse (Mitte des Abschnitts) von der Wandachse
    const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const off = Math.abs(wu[0] * (m[1] - w.a[1]) - wu[1] * (m[0] - w.a[0]));
    if (off > (w.thickness + th) / 2 + 0.005) continue;
    const ta = (w.a[0] - a[0]) * u[0] + (w.a[1] - a[1]) * u[1], tb = (w.b[0] - a[0]) * u[0] + (w.b[1] - a[1]) * u[1];
    const lo = Math.max(0, Math.min(ta, tb)), hi = Math.min(L, Math.max(ta, tb));
    if (hi - lo > 1e-6) cut.push([lo, hi]);
  }
  cut.sort((x, y) => x[0] - y[0]);
  const out: Seg[] = [];
  let s = 0;
  const at = (t: number): P => [a[0] + u[0] * t, a[1] + u[1] * t];
  for (const [lo, hi] of cut) {
    if (lo - s >= MIN_PIECE_M) out.push([at(s), at(lo)]);
    s = Math.max(s, hi);
  }
  if (L - s >= MIN_PIECE_M) out.push([s === 0 ? cp(a) : at(s), cp(b)]);
  return out;
}
