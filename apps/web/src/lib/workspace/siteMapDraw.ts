// Standort-Tool (Dok. 59): reine Zeichenhilfen für den 2D-Analyseplan (LocationMap und Blattexport).
// Keine Svelte-Abhängigkeit, damit alles testbar bleibt. Koordinaten: lokale Meter (x Ost, y Nord, siehe siteMapTypes.ts).
// Im SVG zeigt y nach unten – jede Pfadfunktion dreht y um (sy = −y) und skaliert mit k (Pixel je Meter).
// Leistung: der Schwarzplan wird zu EINEM Pfad je Klasse zusammengefasst und je Ausschnitt und Detailstufe zwischengespeichert.
import type { PoiCategory, PoiGroup } from './siteAnalysis.svelte';
import type {
  BuildingUse,
  Flat,
  GreenKind,
  MapPoi,
  MapRoute,
  Reach,
  SiteMapBase,
  SiteMapEdits,
  StreetClass,
  StructAxis,
  StructCorridor,
  StructNode,
  Structure,
  TravelMode
} from './siteMapTypes';

export type Pt = [number, number];
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/* ------------------------------------------------------------------ */
/* Farben und Klassen                                                  */
/* ------------------------------------------------------------------ */

/** CSS-Klasse je Thema; die Farbe setzt LocationMap über --c (aus den Tokens, kein Orange) */
export const GROUP_CLASS: Record<PoiGroup, string> = {
  education: 'g-edu',
  supply: 'g-sup',
  mobility: 'g-mob',
  leisure: 'g-lei',
  green: 'g-grn'
};
/** Themenfarbe im Plan (CSS-Variable, in LocationMap aus den Tokens abgeleitet) – auch für Chips und Zeilen nutzbar */
// Eine Quelle für alle Themenfarben: Chips, Zeilen, Pins, Punkte, Wege, Legenden, A3-Blatt (über die CSS-Variablen des Plans),
// 3D-Überlagerung und Bericht. Violett bleibt dem Grundstück (und den Hauptachsen) vorbehalten: Bildung ist deshalb das
// Blaugrau der Grünblau-Familie (grey-500), klar getrennt von Tinte (Mobilität), den beiden Grüns und Flieder (Freizeit).
export const MAP_GROUP_COLOR: Record<PoiGroup, string> = {
  // Variante C (26.11.2026): fünf kräftige Themenfarben gegen die zurückgenommene Karte, dazu je Thema ein eigenes Zeichen
  education: 'var(--theme-edu)',
  supply: 'var(--theme-sup)',
  mobility: 'var(--theme-mob)',
  leisure: 'var(--theme-lei)',
  green: 'var(--theme-grn)'
};

/** Piktogramm (Symbol-Id in PoiSymbols) je Kategorie */
export const CATEGORY_ICON: Record<PoiCategory, string> = {
  kita: 'kita',
  primary_school: 'school',
  secondary_school: 'school2',
  supermarket: 'cart',
  bakery: 'bakery',
  drugstore: 'drugstore',
  pharmacy: 'pharmacy',
  gp: 'health',
  doctor: 'doctor',
  hospital: 'hospital',
  rail: 'rail',
  tram: 'tram',
  bus: 'bus',
  carsharing: 'car',
  playground: 'play',
  sport: 'sport',
  culture: 'culture',
  gastro: 'cup',
  park: 'tree',
  forest: 'forest',
  water: 'water'
};

/* ------------------------------------------------------------------ */
/* Pfade                                                               */
/* ------------------------------------------------------------------ */

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Flache Folge → SVG-Pfad (y gedreht, mit k skaliert, 0,1 Einheiten genau) */
export function flatPath(f: Flat, closed: boolean, k = 1): string {
  if (f.length < 4) return '';
  let d = `M${r1(f[0] * k)} ${r1(-f[1] * k)}`;
  for (let i = 2; i + 1 < f.length; i += 2) d += `L${r1(f[i] * k)} ${r1(-f[i + 1] * k)}`;
  return closed ? d + 'Z' : d;
}

export function ringsPath(rings: Flat[], k = 1): string {
  let d = '';
  for (const r of rings) if (r.length >= 6) d += flatPath(r, true, k);
  return d;
}

/** Senkrechter Abstand des Punkts p von der Strecke a–b (Quadrat) */
function segDist2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const qx = ax + t * dx - px;
  const qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}

/** Douglas-Peucker auf flacher Folge. Ringe behalten mindestens drei Punkte (sonst unverändert). */
export function simplifyFlat(f: Flat, tol: number, closed = false): Flat {
  const n = f.length / 2;
  if (tol <= 0 || n <= (closed ? 4 : 2)) return f;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const t2 = tol * tol;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1;
    let bd = t2;
    for (let i = a + 1; i < b; i++) {
      const d = segDist2(f[2 * i], f[2 * i + 1], f[2 * a], f[2 * a + 1], f[2 * b], f[2 * b + 1]);
      if (d > bd) {
        bd = d;
        best = i;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([a, best], [best, b]);
    }
  }
  // geschlossene Ringe: erster und letzter Punkt liegen oft eng beieinander – fehlende Ausdehnung durch den weitesten Punkt sichern
  if (closed) {
    let far = 0;
    let fd = -1;
    for (let i = 1; i < n; i++) {
      const d = (f[2 * i] - f[0]) ** 2 + (f[2 * i + 1] - f[1]) ** 2;
      if (d > fd) {
        fd = d;
        far = i;
      }
    }
    keep[far] = 1;
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(f[2 * i], f[2 * i + 1]);
  if (closed && out.length < 6) return f;
  return out;
}

/** Glatte offene Linie (Catmull-Rom → kubische Bézier) – für Grünzüge */
export function smoothPath(f: Flat, k = 1): string {
  const n = f.length / 2;
  if (n < 2) return '';
  const P = (i: number): Pt => {
    const j = Math.max(0, Math.min(n - 1, i));
    return [f[2 * j] * k, -f[2 * j + 1] * k];
  };
  if (n === 2) return `M${r1(P(0)[0])} ${r1(P(0)[1])}L${r1(P(1)[0])} ${r1(P(1)[1])}`;
  let d = `M${r1(P(0)[0])} ${r1(P(0)[1])}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    d += `C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d;
}

/** Kreise (Bäume) als ein Pfad */
export function circlesPath(pts: Flat, r: number, k = 1): string {
  const R = r1(r * k);
  if (R <= 0) return '';
  let d = '';
  for (let i = 0; i + 1 < pts.length; i += 2) {
    const x = r1(pts[i] * k - R);
    const y = r1(-pts[i + 1] * k);
    d += `M${x} ${y}a${R} ${R} 0 1 0 ${2 * R} 0a${R} ${R} 0 1 0 ${-2 * R} 0`;
  }
  return d;
}

/* ------------------------------------------------------------------ */
/* Schwarzplan                                                         */
/* ------------------------------------------------------------------ */

/** Gezeichnete Straßenbreite (m) – leicht überhöht wie im Analyseplan; Mindestbreite in Pixeln setzt der Plan */
export const STREET_WIDTH: Record<StreetClass, number> = {
  motorway: 26,
  primary: 20,
  secondary: 16,
  tertiary: 13,
  residential: 9,
  service: 5,
  pedestrian: 7,
  path: 2.5,
  cycleway: 3,
  steps: 2.5
};
/** Mindestbreite (px), damit das Netz auch weit herausgezoomt lesbar bleibt */
export const STREET_MIN_PX: Record<StreetClass, number> = {
  motorway: 2.6,
  primary: 2.2,
  secondary: 1.8,
  tertiary: 1.5,
  residential: 1.1,
  service: 0.6,
  pedestrian: 0.8,
  path: 0.5,
  cycleway: 0.5,
  steps: 0.5
};
/** Zeichenreihenfolge: schmale zuerst, Hauptstraßen oben */
export const STREET_ORDER: StreetClass[] = ['path', 'steps', 'cycleway', 'service', 'pedestrian', 'residential', 'tertiary', 'secondary', 'primary', 'motorway'];
export const BUILDING_USES: BuildingUse[] = ['residential', 'mixed', 'commercial', 'public', 'other'];

export interface BasePaths {
  buildings: string;
  buildingsByUse: Record<BuildingUse, string>;
  streets: { cls: StreetClass; d: string }[];
  bridges: string;
  rail: string;
  tram: string;
  water: string;
  waterLines: { d: string; width: number }[];
  green: string;
  greenByKind: Partial<Record<GreenKind, string>>;
  trees: string;
  plot: string;
  contours: string;
  contoursMajor: string;
  count: number;
}

/** Detailstufe: Vereinfachungstoleranz (m) für den Maßstab k (px/m), in Zweierpotenzen gestuft (wenige Zwischenspeicher) */
export function lodTolerance(k: number): number {
  const t = 0.45 / Math.max(k, 1e-6);
  const p = Math.pow(2, Math.round(Math.log2(t)));
  return Math.max(0.25, Math.min(8, p));
}

const baseCache = new WeakMap<SiteMapBase, Map<number, BasePaths>>();

/** Alle Pfade des Schwarzplans in Planmetern (k = 1, y gedreht), vereinfacht mit tol (m). Zwischengespeichert. */
export function basePaths(base: SiteMapBase, tol = 0.5): BasePaths {
  let m = baseCache.get(base);
  if (!m) baseCache.set(base, (m = new Map()));
  const hit = m.get(tol);
  if (hit) return hit;
  const minArea = tol * tol * 2;
  const byUse: Record<BuildingUse, string> = { residential: '', mixed: '', commercial: '', public: '', other: '' };
  let all = '';
  for (const b of base.buildings) {
    // sehr kleine Gebäude weit herausgezoomt weglassen (Schuppen, Garagen)
    if (tol >= 2 && Math.abs(ringArea(b.ring)) < minArea * 4) continue;
    const d = areaPath(b.ring, b.holes, tol);
    byUse[b.use] += d;
    all += d;
  }
  const sByCls = new Map<StreetClass, string>();
  let bridges = '';
  for (const s of base.streets) {
    if (s.tunnel) continue;
    const d = flatPath(simplifyFlat(s.pts, tol), false);
    sByCls.set(s.cls, (sByCls.get(s.cls) ?? '') + d);
    if (s.bridge) bridges += d;
  }
  let rail = '';
  let tram = '';
  for (const r of base.rail) {
    const d = flatPath(simplifyFlat(r.pts, tol), false);
    if (r.kind === 'tram') tram += d;
    else rail += d;
  }
  const greenByKind: Partial<Record<GreenKind, string>> = {};
  let green = '';
  for (const g of base.green) {
    const d = areaPath(g.ring, g.holes, tol);
    greenByKind[g.kind] = (greenByKind[g.kind] ?? '') + d;
    green += d;
  }
  const wl = new Map<number, string>();
  for (const w of base.waterLines) {
    const width = Math.max(2, Math.round(w.width / 2) * 2);
    wl.set(width, (wl.get(width) ?? '') + flatPath(simplifyFlat(w.pts, tol), false));
  }
  let contours = '';
  let contoursMajor = '';
  for (const c of base.contours) {
    const d = flatPath(simplifyFlat(c.pts, tol), false);
    if (Math.round(c.z) % 5 === 0) contoursMajor += d;
    else contours += d;
  }
  const out: BasePaths = {
    buildings: all,
    buildingsByUse: byUse,
    streets: STREET_ORDER.filter((c) => sByCls.has(c)).map((cls) => ({ cls, d: sByCls.get(cls)! })),
    bridges,
    rail,
    tram,
    water: base.water.map((w, i) => areaPath(w, base.waterHoles?.[i], tol)).join(''),
    waterLines: [...wl.entries()].sort((a, b) => b[0] - a[0]).map(([width, d]) => ({ width, d })),
    green,
    greenByKind,
    trees: circlesPath(base.trees, 3.2),
    plot: flatPath(base.plot, true),
    contours,
    contoursMajor,
    count: base.buildings.length
  };
  m.set(tol, out);
  return out;
}

/** Ring gegen den Umlaufsinn umkehren (Punktpaare) */
function reverseFlat(f: Flat): Flat {
  const out = new Array<number>(f.length);
  for (let i = 0, n = f.length / 2; i < n; i++) {
    out[2 * i] = f[2 * (n - 1 - i)]!;
    out[2 * i + 1] = f[2 * (n - 1 - i) + 1]!;
  }
  return out;
}

/** Fläche mit Löchern (Innenhöfe, Inseln, Lichtungen) als Teilpfade: Löcher gegenläufig zum Außenring, damit sie auch mit
 *  der Standard-Füllregel (nonzero) frei bleiben – mehrere Flächen teilen sich einen Pfad, evenodd würde Überlappungen lochen */
export function areaPath(ring: Flat, holes: Flat[] | undefined, tol: number): string {
  const outer = simplifyFlat(ring, tol, true);
  let d = flatPath(outer, true);
  if (!holes?.length) return d;
  const sign = Math.sign(ringArea(outer));
  for (const h of holes) {
    if (h.length < 6) continue;
    const hs = simplifyFlat(h, tol, true);
    if (hs.length < 6 || Math.abs(ringArea(hs)) < tol * tol * 4) continue;
    d += flatPath(Math.sign(ringArea(hs)) === sign ? reverseFlat(hs) : hs, true);
  }
  return d;
}

/** Fläche eines Rings (m², Vorzeichen nach Umlaufsinn) */
export function ringArea(f: Flat): number {
  let a = 0;
  const n = f.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += f[2 * j] * f[2 * i + 1] - f[2 * i] * f[2 * j + 1];
  return a / 2;
}

/* ------------------------------------------------------------------ */
/* Geometrie                                                           */
/* ------------------------------------------------------------------ */

export function bboxFlat(flats: Flat[]): Box | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const f of flats)
    for (let i = 0; i + 1 < f.length; i += 2) {
      if (f[i] < x0) x0 = f[i];
      if (f[i] > x1) x1 = f[i];
      if (f[i + 1] < y0) y0 = f[i + 1];
      if (f[i + 1] > y1) y1 = f[i + 1];
    }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Planmeter-Rahmen (x Ost, y Nord) so einpassen, dass er mit Rand pad (px) in w×h passt → k (px/m), tx, ty (px) */
export function fitView(b: Box, w: number, h: number, pad = 24): { k: number; tx: number; ty: number } {
  const k = Math.max(1e-4, Math.min((w - 2 * pad) / Math.max(b.w, 1), (h - 2 * pad) / Math.max(b.h, 1)));
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  return { k, tx: w / 2 - cx * k, ty: h / 2 + cy * k };
}

/** Punkt des Rings in Richtung angle (Bogenmaß, 0 = Ost, gegen den Uhrzeigersinn) vom Ursprung aus – am weitesten außen */
export function ringPointAt(ring: Flat, angle: number, origin: Pt = [0, 0]): Pt {
  let best: Pt = [origin[0], origin[1]];
  let bd = Infinity;
  let br = -1;
  for (let i = 0; i + 1 < ring.length; i += 2) {
    const dx = ring[i] - origin[0];
    const dy = ring[i + 1] - origin[1];
    let da = Math.abs(Math.atan2(dy, dx) - angle);
    if (da > Math.PI) da = 2 * Math.PI - da;
    const r = Math.hypot(dx, dy);
    // Winkelabstand zählt zuerst, bei Gleichstand der äußerste Punkt
    if (da < bd - 0.02 || (Math.abs(da - bd) <= 0.02 && r > br)) {
      bd = da;
      br = r;
      best = [ring[i], ring[i + 1]];
    }
  }
  return best;
}

/** Länge einer Linie (m) und Punkt bei Anteil t (0–1) mit Richtung */
export function pointAlong(f: Flat, t: number): { at: Pt; angle: number } {
  const n = f.length / 2;
  if (n < 2) return { at: [f[0] ?? 0, f[1] ?? 0], angle: 0 };
  let L = 0;
  for (let i = 1; i < n; i++) L += Math.hypot(f[2 * i] - f[2 * i - 2], f[2 * i + 1] - f[2 * i - 1]);
  let goal = L * Math.max(0, Math.min(1, t));
  for (let i = 1; i < n; i++) {
    const ax = f[2 * i - 2];
    const ay = f[2 * i - 1];
    const s = Math.hypot(f[2 * i] - ax, f[2 * i + 1] - ay);
    if (goal <= s || i === n - 1) {
      const u = s ? Math.min(1, goal / s) : 0;
      return { at: [ax + (f[2 * i] - ax) * u, ay + (f[2 * i + 1] - ay) * u], angle: Math.atan2(f[2 * i + 1] - ay, f[2 * i] - ax) };
    }
    goal -= s;
  }
  return { at: [f[0], f[1]], angle: 0 };
}

/** Punkt in Polygon (Strahlverfahren) */
export function pointInRing(x: number, y: number, ring: Flat): boolean {
  let inside = false;
  const n = ring.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[2 * i];
    const yi = ring[2 * i + 1];
    const xj = ring[2 * j];
    const yj = ring[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/* ------------------------------------------------------------------ */
/* Isometrie (Schichten)                                               */
/* ------------------------------------------------------------------ */

const C30 = Math.cos(Math.PI / 6);

/**
 * Explosionsdarstellung: Planpunkt (x Ost, y Nord, m) → Bildpunkt der Ebene `sheet`.
 * Erst um 45° gedreht und in der Höhe gestaucht (f = 0,5 wie matrix(.866 .5 −.866 .5); kleiner = flacher, damit ein Stapel
 * aus fünf Ebenen in breiten Rahmen nicht schmal und hoch wird), dann je Ebene um gap nach unten und um fx seitlich versetzt
 * (fx ≠ 0 fächert den Stapel diagonal auf).
 */
export function isoProject(p: Pt, s: number, sheet: number, gap: number, at: Pt = [0, 0], f = 0.5, fx = 0): Pt {
  const x = p[0] * s;
  const y = -p[1] * s;
  return [at[0] + sheet * fx + C30 * x - C30 * y, at[1] + sheet * gap + f * x + f * y];
}
/** dieselbe Abbildung als SVG-Transform für eine Gruppe in Planmetern (y bereits gedreht) */
export function isoTransform(s: number, sheet: number, gap: number, at: Pt = [0, 0], f = 0.5, fx = 0): string {
  return `translate(${r1(at[0] + sheet * fx)} ${r1(at[1] + sheet * gap)}) matrix(${C30} ${f} ${-C30} ${f} 0 0) scale(${s})`;
}

/** Rahmen der projizierten Ebenen (für das Einpassen ohne Beschnitt) */
export function isoBounds(ring: Flat, sheets: number, s: number, gap: number, f = 0.5, fx = 0): Box {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (let i = 0; i + 1 < ring.length; i += 2)
    for (const k of [0, Math.max(0, sheets - 1)]) {
      const [x, y] = isoProject([ring[i], ring[i + 1]], s, k, gap, [0, 0], f, fx);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/* ------------------------------------------------------------------ */
/* Beschriftung                                                        */
/* ------------------------------------------------------------------ */

/** grobe Textbreite (px): Geist Mono Variable 0,6 em je Zeichen, Geist ≈ 0,55 em */
export function textWidth(text: string, fontPx: number, mono = false): number {
  return text.length * fontPx * (mono ? 0.6 : 0.55);
}

export function boxesOverlap(a: Box, b: Box, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

/** Schnittfläche zweier Rahmen (px²), 0 ohne Überlappung */
export function overlapArea(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function boxInside(a: Box, b: Box): boolean {
  return a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
}

/**
 * Text an Wortgrenzen auf Zeilen von höchstens maxPx umbrechen (geschätzte Breite wie textWidth); höchstens maxLines
 * Zeilen, die letzte bei Überlänge mit Auslassungszeichen. Ein einzelnes überlanges Wort bleibt ganz.
 */
export function wrapText(text: string, maxPx: number, fontPx: number, maxLines = Infinity): string[] {
  // nur an gewöhnlichen Leerzeichen: geschützte (Zahl und Einheit, „27 %“) bleiben zusammen
  const words = text.trim().split(/[ \t\n]+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const wd of words) {
    const next = cur ? `${cur} ${wd}` : wd;
    if (cur && textWidth(next, fontPx) > maxPx) {
      lines.push(cur);
      cur = wd;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  if (lines.length <= maxLines) return lines;
  const keep = lines.slice(0, Math.max(1, maxLines));
  const maxChars = Math.max(4, Math.floor(maxPx / (fontPx * 0.55)));
  keep[keep.length - 1] = truncateLabel(`${keep[keep.length - 1]} ${lines[keep.length]}`, maxChars).replace(/…?$/, '…');
  return keep;
}

/** Text auf höchstens max Zeichen kürzen (Wortgrenze bevorzugt, mit Auslassungszeichen) */
export function truncateLabel(text: string, max = 28): string {
  const s = text.trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return (sp >= max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,;:–-]+$/, '') + '…';
}

export type Anchor = 'start' | 'middle' | 'end';
export interface LabelCandidate {
  dx: number;
  dy: number;
  anchor: Anchor;
}
export interface LabelItem {
  id: string;
  /** Ankerpunkt (Bildpunkte) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** kleiner = wichtiger */
  prio?: number;
  candidates?: LabelCandidate[];
  /** zeigen, auch wenn kein freier Platz bleibt (an der ersten Stelle) */
  force?: boolean;
}
export interface PlacedLabel {
  id: string;
  /** Textposition (Grundlinie) */
  x: number;
  y: number;
  anchor: Anchor;
  box: Box;
}

/** Standard-Kandidaten: rechts oben, rechts unten, links oben, links unten, darüber, darunter */
export function defaultCandidates(off = 12): LabelCandidate[] {
  return [
    { dx: off, dy: -off * 0.6, anchor: 'start' },
    { dx: off, dy: off * 1.2, anchor: 'start' },
    { dx: -off, dy: -off * 0.6, anchor: 'end' },
    { dx: -off, dy: off * 1.2, anchor: 'end' },
    { dx: 0, dy: -off * 1.6, anchor: 'middle' },
    { dx: 0, dy: off * 2, anchor: 'middle' }
  ];
}

function labelBox(x: number, y: number, w: number, h: number, a: Anchor): Box {
  const left = a === 'start' ? x : a === 'end' ? x - w : x - w / 2;
  // Grundlinie: Text reicht ca. 0,78 h nach oben
  return { x: left - 2, y: y - h * 0.8 - 1, w: w + 4, h: h + 2 };
}

/**
 * Gierige Beschriftung ohne Überlappung: nach Priorität, je Beschriftung die erste freie Kandidatenstelle.
 * Hindernisse (Pins, Grundstück) und Rahmen (sichtbarer Ausschnitt) werden respektiert. Nicht platzierbare entfallen.
 * `soft`: Flächen, die nur gemieden werden, solange es geht (z. B. erzwungene Pins, die danach selbst ausweichen können) –
 * erst ohne sie, dann gegen die harten Hindernisse allein, zuletzt (force) mit Überlappung.
 */
export function placeLabels(items: LabelItem[], obstacles: Box[] = [], bounds?: Box, soft: Box[] = []): PlacedLabel[] {
  const placed: PlacedLabel[] = [];
  const taken: Box[] = [...obstacles];
  const order = items.map((it, i) => ({ it, i })).sort((a, b) => (a.it.prio ?? 0) - (b.it.prio ?? 0) || a.i - b.i);
  for (const { it } of order) {
    const cands = it.candidates?.length ? it.candidates : defaultCandidates();
    let done: PlacedLabel | null = null;
    for (const avoid of soft.length ? [soft, []] : [[]]) {
      for (const c of cands) {
        const x = it.x + c.dx;
        const y = it.y + c.dy;
        const box = labelBox(x, y, it.w, it.h, c.anchor);
        if (bounds && !boxInside(box, bounds)) continue;
        if (taken.some((b) => boxesOverlap(b, box)) || avoid.some((b) => boxesOverlap(b, box))) continue;
        done = { id: it.id, x, y, anchor: c.anchor, box };
        break;
      }
      if (done) break;
    }
    if (!done && it.force) {
      // erzwungen: lieber eine Stelle im Rahmen (mit Überlappung) als eine abgeschnittene – und dort die mit der kleinsten
      // verdeckten Fläche (harte Hindernisse zählen voll, weiche halb), nicht einfach die erste
      const inside = (c: LabelCandidate) => !bounds || boxInside(labelBox(it.x + c.dx, it.y + c.dy, it.w, it.h, c.anchor), bounds);
      const pool = cands.filter(inside);
      let c = pool[0] ?? cands[0];
      let best = Infinity;
      for (const cc of pool) {
        const box = labelBox(it.x + cc.dx, it.y + cc.dy, it.w, it.h, cc.anchor);
        let cost = 0;
        for (const b of taken) cost += overlapArea(b, box);
        for (const b of soft) cost += overlapArea(b, box) * 0.5;
        if (cost < best - 1e-9) {
          best = cost;
          c = cc;
        }
      }
      done = { id: it.id, x: it.x + c.dx, y: it.y + c.dy, anchor: c.anchor, box: labelBox(it.x + c.dx, it.y + c.dy, it.w, it.h, c.anchor) };
    }
    if (done) {
      placed.push(done);
      taken.push(done.box);
    }
  }
  return placed;
}

/**
 * Pins entzerren: Reihenfolge = Wichtigkeit; ein Pin entfällt, wenn er einem schon gesetzten näher als minPx kommt.
 * pts in Bildpunkten. Gibt die Indizes der gezeigten Pins zurück.
 */
export function declutter(pts: Pt[], minPx: number, keep: (i: number) => boolean = () => false): number[] {
  const out: number[] = [];
  const cell = Math.max(1, minPx);
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  const m2 = minPx * minPx;
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    const gx = Math.floor(x / cell);
    const gy = Math.floor(y / cell);
    let clash = false;
    if (!keep(i))
      for (let ix = gx - 1; ix <= gx + 1 && !clash; ix++)
        for (let iy = gy - 1; iy <= gy + 1 && !clash; iy++)
          for (const j of grid.get(`${ix},${iy}`) ?? []) {
            const dx = pts[j][0] - x;
            const dy = pts[j][1] - y;
            if (dx * dx + dy * dy < m2) {
              clash = true;
              break;
            }
          }
    if (clash) continue;
    out.push(i);
    const kk = key(x, y);
    const arr = grid.get(kk);
    if (arr) arr.push(i);
    else grid.set(kk, [i]);
  }
  return out;
}

/** Rahmen eines Pins (Spitze bei x/y, Kopf 24 × 31 px darüber, siehe PIN_PATH) in Bildpunkten */
export function pinBox(x: number, y: number, scale = 1): Box {
  return { x: x - 12 * scale, y: y - 31 * scale, w: 24 * scale, h: 32 * scale };
}

export interface PinCullOptions {
  /** Abstand zwischen zwei Pins (px) */
  margin?: number;
  /** schon belegte Flächen (Grundstück, Minutenbeschriftung) */
  reserved?: Box[];
  /** nur Pins in diesem Rahmen zählen (sichtbarer Ausschnitt); außerhalb entfallen sie ganz */
  view?: Box;
  /** höchstens so viele volle Pins (die erzwungenen zählen mit) */
  max?: number;
  /** immer voll zeigen (gewählt, nächstes Ziel je Kategorie) – auch bei Überlappung */
  keep?: (i: number) => boolean;
  /**
   * Flächen, die auch ein erzwungener Pin nie verdecken darf (Minutenbeschriftung der Isochronen): trifft er eine, rückt sein
   * Kopf seitlich – lieber an einen anderen Pin heran als über die Zahl.
   */
  hard?: Box[];
  /**
   * darf überhaupt ein voller Pin werden? Sonst bleibt das Ziel ein Punkt (Erreichbarkeit: nur das nächste Ziel je Kategorie
   * und das gewählte stehen als Pin, alle übrigen als Punkt in der Themenfarbe). Ohne Angabe darf jedes Ziel Pin werden.
   */
  pinnable?: (i: number) => boolean;
}

/**
 * Pins ohne Überlappung im Bildraum: pts sind nach Wichtigkeit sortiert (Spitze, Bildpunkte). Ein Pin wird voll gezeichnet,
 * wenn sein Rahmen samt Abstand frei ist, sonst als kleiner Punkt. Gibt die Indizes der vollen Pins und der Punkte zurück
 * (Punkte unter vollen Pins und dicht an anderen Punkten entfallen). Beim Hineinzoomen wird Platz frei – mehr Pins.
 */
/** Versatz für erzwungene Pins, die einander treffen: seitlich, dann weiter, dann darüber */
const PIN_SHIFTS: Pt[] = [
  [27, 0],
  [-27, 0],
  [54, 0],
  [-54, 0],
  [0, -34],
  [27, -34],
  [-27, -34],
  [81, 0],
  [-81, 0],
  [54, -34],
  [-54, -34],
  [0, -68],
  [27, -68],
  [-27, -68]
];

export function cullPins(pts: Pt[], o: PinCullOptions = {}): { pins: number[]; dots: number[]; shift: Map<number, Pt> } {
  const margin = o.margin ?? 2;
  const hard = o.hard ?? [];
  const taken: Box[] = [...(o.reserved ?? []), ...hard];
  const pins: number[] = [];
  const rest: number[] = [];
  const max = o.max ?? Infinity;
  const inView = (p: Pt) => !o.view || (p[0] >= o.view.x && p[0] <= o.view.x + o.view.w && p[1] >= o.view.y && p[1] <= o.view.y + o.view.h + 31);
  // erst die erzwungenen (in Reihenfolge), damit sie ihren Platz sicher haben. Treffen sie einen schon gesetzten, rückt der
  // Kopf seitlich (Führungslinie zur Spitze zeichnet Pins.svelte) – so überlappt auch bei dichten Lagen kein Pin.
  const forced = new Set<number>();
  const shift = new Map<number, Pt>();
  const pinTaken: Box[] = [];
  for (let i = 0; i < pts.length; i++)
    if (o.keep?.(i) && inView(pts[i])) {
      forced.add(i);
      pins.push(i);
      let b = pinBox(pts[i][0], pts[i][1]);
      const hits = (bx: Box, set: Box[]) => set.some((t) => boxesOverlap(t, bx, margin));
      if (hits(b, taken)) {
        // zuerst eine Stelle frei von allem (auch Grundstück, Minuten), sonst frei von Pins und Minuten, zuletzt wenigstens
        // frei von anderen Pins. Wer nur das Grundstück streift, bleibt ohne freie Stelle, wo er ist.
        const free = (set: Box[]) => PIN_SHIFTS.find((s) => !hits(pinBox(pts[i][0] + s[0], pts[i][1] + s[1]), set));
        const firm = [...pinTaken, ...hard];
        // wer eine Minutenbeschriftung verdeckt, rückt notfalls auch an einen anderen Pin heran (free(hard)) – die Zahl bleibt lesbar
        const onHard = hits(b, hard);
        const s = hits(b, firm)
          ? (free(taken) ?? free(firm) ?? (onHard ? free(hard) : undefined) ?? (hits(b, pinTaken) ? free(pinTaken) : undefined))
          : free(taken);
        if (s) {
          shift.set(i, s);
          b = pinBox(pts[i][0] + s[0], pts[i][1] + s[1]);
        }
      }
      pinTaken.push(b);
      taken.push(b);
    }
  for (let i = 0; i < pts.length; i++) {
    if (forced.has(i) || !inView(pts[i])) continue;
    const b = pinBox(pts[i][0], pts[i][1]);
    if ((o.pinnable?.(i) ?? true) && pins.length < max && !taken.some((t) => boxesOverlap(t, b, margin))) {
      pins.push(i);
      taken.push(b);
      pinTaken.push(b);
    } else rest.push(i);
  }
  pins.sort((a, b) => a - b);
  // Punkte: nicht unter einem vollen Pin oder einer belegten Fläche (Minutenbeschriftung, Grundstück), untereinander entzerrt (7 px)
  const covers = [...pinTaken, ...(o.reserved ?? []), ...hard];
  const free = rest.filter((i) => !covers.some((b) => pts[i][0] > b.x - 2 && pts[i][0] < b.x + b.w + 2 && pts[i][1] > b.y - 2 && pts[i][1] < b.y + b.h + 2));
  const kept = declutter(free.map((i) => pts[i]), 7);
  return { pins, dots: kept.map((j) => free[j]), shift };
}

/* ------------------------------------------------------------------ */
/* Ringe glätten                                                       */
/* ------------------------------------------------------------------ */

/** Chaikin-Glättung eines geschlossenen Rings (iter Durchgänge); Umlaufsinn bleibt erhalten */
export function chaikinRing(ring: Flat, iter = 1): Flat {
  let r = ring;
  for (let it = 0; it < iter; it++) {
    const n = r.length / 2;
    if (n < 3) return r;
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = r[2 * i];
      const ay = r[2 * i + 1];
      const bx = r[2 * j];
      const by = r[2 * j + 1];
      out.push(0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by, 0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by);
    }
    r = out;
  }
  return r;
}

/**
 * Isochronen-Ringe aufräumen: kleine Inseln (< minOuter m²) und kleine Löcher (< minHole m²) entfallen – gestrichelt lesen
 * sie sich nur als Rauschen. Loch = liegt in einem größeren Ring (ungerade Tiefe). Danach leicht geglättet.
 */
export function cleanIsoRings(rings: Flat[], minOuter = 3000, minHole = 5000, smooth = 1): Flat[] {
  const withArea = rings.filter((r) => r.length >= 6).map((r) => ({ r, a: Math.abs(ringArea(r)) }));
  withArea.sort((x, y) => y.a - x.a);
  const kept: { r: Flat; a: number }[] = [];
  for (const it of withArea) {
    let depth = 0;
    for (const o of withArea) if (o.a > it.a && pointInRing(it.r[0], it.r[1], o.r)) depth++;
    const hole = depth % 2 === 1;
    if (it.a < (hole ? minHole : minOuter) && withArea.length > 1) continue;
    kept.push(it);
  }
  return kept.map((it) => (smooth > 0 ? chaikinRing(it.r, smooth) : it.r));
}

function circularMinMax(v: Float64Array, w: number, max: boolean): Float64Array {
  const n = v.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let m = v[i];
    for (let d = -w; d <= w; d++) {
      const x = v[(i + d + n) % n];
      m = max ? Math.max(m, x) : Math.min(m, x);
    }
    out[i] = m;
  }
  return out;
}

/**
 * Glatter Umriss um den Ursprung aus beliebigen Ringen (Schichten): Radius je Winkelsegment (am weitesten außen),
 * dann morphologisch geöffnet (schmale Finger entlang einzelner Straßen fallen weg) und geschlossen (schmale Kerben
 * füllen sich), zuletzt gemittelt. Ergebnis: ein sternförmiger Ring mit `bins` Punkten, gegen den Uhrzeigersinn.
 */
export function smoothOutline(rings: Flat[], bins = 144, origin: Pt = [0, 0]): Flat {
  const r = new Float64Array(bins).fill(-1);
  const put = (x: number, y: number) => {
    const dx = x - origin[0];
    const dy = y - origin[1];
    let a = Math.atan2(dy, dx);
    if (a < 0) a += 2 * Math.PI;
    const b = Math.min(bins - 1, Math.floor((a / (2 * Math.PI)) * bins));
    const d = Math.hypot(dx, dy);
    if (d > r[b]) r[b] = d;
  };
  for (const ring of rings) {
    const n = ring.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[2 * i];
      const ay = ring[2 * i + 1];
      const bx = ring[2 * j];
      const by = ring[2 * j + 1];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 10));
      for (let s = 0; s < steps; s++) put(ax + ((bx - ax) * s) / steps, ay + ((by - ay) * s) / steps);
    }
  }
  // leere Segmente aus den Nachbarn ergänzen
  const filled = [...r].filter((v) => v >= 0);
  if (!filled.length) return [];
  for (let i = 0; i < bins; i++) {
    if (r[i] >= 0) continue;
    let a = 1;
    let b = 1;
    while (r[(i - a + bins) % bins] < 0 && a < bins) a++;
    while (r[(i + b) % bins] < 0 && b < bins) b++;
    const ra = r[(i - a + bins) % bins];
    const rb = r[(i + b) % bins];
    r[i] = ra < 0 || rb < 0 ? Math.max(ra, rb, 0) : ra + ((rb - ra) * a) / (a + b);
  }
  const wOpen = Math.max(1, Math.round(bins / 30));
  const wClose = Math.max(1, Math.round(bins / 48));
  let v = circularMinMax(circularMinMax(r, wOpen, false), wOpen, true);
  v = circularMinMax(circularMinMax(v, wClose, true), wClose, false);
  // zweimal gleitend mitteln
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float64Array(bins);
    const w = Math.max(1, Math.round(bins / 72));
    for (let i = 0; i < bins; i++) {
      let s = 0;
      for (let d = -w; d <= w; d++) s += v[(i + d + bins) % bins];
      o[i] = s / (2 * w + 1);
    }
    v = o;
  }
  const out: number[] = [];
  for (let i = 0; i < bins; i++) {
    const a = ((i + 0.5) / bins) * 2 * Math.PI;
    out.push(Math.round((origin[0] + Math.cos(a) * v[i]) * 10) / 10, Math.round((origin[1] + Math.sin(a) * v[i]) * 10) / 10);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Linien bündeln                                                      */
/* ------------------------------------------------------------------ */

/**
 * Parallele Linien zusammenfassen (Gleisbündel): eine Linie entfällt, wenn mindestens `share` ihrer Länge näher als tol (m)
 * an einer schon behaltenen Linie liegt. Längere Linien werden zuerst behalten. Gibt die Indizes der behaltenen zurück.
 */
export function mergeParallel(lines: Flat[], tol = 25, share = 0.8): number[] {
  const cell = tol;
  const grid = new Map<string, number[]>();
  const len = (f: Flat) => {
    let L = 0;
    for (let i = 2; i + 1 < f.length; i += 2) L += Math.hypot(f[i] - f[i - 2], f[i + 1] - f[i - 1]);
    return L;
  };
  const sample = (f: Flat, step: number): Pt[] => {
    const out: Pt[] = [];
    for (let i = 0; i + 3 < f.length; i += 2) {
      const ax = f[i];
      const ay = f[i + 1];
      const bx = f[i + 2];
      const by = f[i + 3];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
      for (let s = 0; s < n; s++) out.push([ax + ((bx - ax) * s) / n, ay + ((by - ay) * s) / n]);
    }
    if (f.length >= 2) out.push([f[f.length - 2], f[f.length - 1]]);
    return out;
  };
  const near = (p: Pt) => {
    const gx = Math.floor(p[0] / cell);
    const gy = Math.floor(p[1] / cell);
    for (let ix = gx - 1; ix <= gx + 1; ix++)
      for (let iy = gy - 1; iy <= gy + 1; iy++) {
        const arr = grid.get(`${ix},${iy}`);
        if (!arr) continue;
        for (let j = 0; j < arr.length; j += 2) if ((arr[j] - p[0]) ** 2 + (arr[j + 1] - p[1]) ** 2 < tol * tol) return true;
      }
    return false;
  };
  const order = lines.map((f, i) => ({ i, L: len(f) })).sort((a, b) => b.L - a.L);
  const kept: number[] = [];
  for (const { i } of order) {
    const pts = sample(lines[i], tol / 2);
    if (!pts.length) continue;
    const close = pts.filter(near).length;
    if (kept.length && close / pts.length >= share) continue;
    kept.push(i);
    for (const p of sample(lines[i], tol / 3)) {
      const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
      const arr = grid.get(k);
      if (arr) arr.push(p[0], p[1]);
      else grid.set(k, [p[0], p[1]]);
    }
  }
  return kept.sort((a, b) => a - b);
}

/* ------------------------------------------------------------------ */
/* Maßstab und Zahlen                                                  */
/* ------------------------------------------------------------------ */

const NICE = [1, 2, 2.5, 5];

/** Runde Maßstabslänge (m) für k px/m, möglichst nahe an targetPx, nicht länger als maxPx */
export function niceScale(k: number, targetPx = 100, maxPx = targetPx * 1.6): { m: number; px: number } {
  const raw = targetPx / Math.max(k, 1e-9);
  const e = Math.pow(10, Math.floor(Math.log10(raw)));
  let best = { m: e, px: e * k };
  let bd = Infinity;
  for (const p of [e / 10, e, e * 10])
    for (const n of NICE) {
      const m = n * p;
      const px = m * k;
      if (px > maxPx) continue;
      const d = Math.abs(Math.log(px / targetPx));
      if (d < bd) {
        bd = d;
        best = { m, px };
      }
    }
  return { m: Math.round(best.m * 100) / 100, px: best.px };
}

type Fmt = (v: number, d: number) => string;

/** Meter lesbar: unter 1 km auf 10 m, darüber km mit einer Nachkommastelle */
export function formatMetres(m: number, fmt: Fmt): string {
  if (m < 1000) return `${fmt(Math.max(10, Math.round(m / 10) * 10), 0)} m`;
  return `${fmt(m / 1000, 1)} km`;
}
/** „6 min · 480 m“ */
/**
 * Weg zu einem Ziel: der Weg zum nächsten Ziel seiner Kategorie (`routes`) oder – ab Revision 2 – der eigene Weg aus
 * `paths` mit Länge aus `poiNet`, Minuten aus der Geschwindigkeit und Umweg gegen die Luftlinie. Ohne Weg: undefined.
 */
export function routeFor(reach: Reach, poi: MapPoi): MapRoute | undefined {
  const r = reach.routes.find((x) => x.poiId === poi.id);
  if (r) return r;
  const pts = reach.paths?.[poi.id];
  const length = reach.poiNet[poi.id];
  if (!pts || pts.length < 4 || length === undefined) return undefined;
  const air = Math.round(poi.air);
  const mpm = (reach.speedKmh * 1000) / 60;
  return {
    category: poi.category,
    poiId: poi.id,
    pts,
    length,
    air,
    detour: air > 0 ? Math.max(1, Math.round((length / air) * 100) / 100) : 1,
    minutes: Math.round((length / mpm) * 10) / 10
  };
}

export function formatRoute(minutes: number, metres: number, fmt: Fmt): string {
  return `${fmt(Math.max(1, Math.round(minutes)), 0)} min · ${formatMetres(metres, fmt)}`;
}
/** Umwegfaktor „1,3×“ */
export function formatDetour(d: number, fmt: Fmt): string {
  return `${fmt(Math.max(1, d), 1)}×`;
}
/** Maßstabsbeschriftung „200 m“ / „1 km“ */
export function formatScale(m: number, fmt: Fmt): string {
  return m >= 1000 ? `${fmt(m / 1000, m % 1000 ? 1 : 0)} km` : `${fmt(m, m < 10 && m % 1 ? 1 : 0)} m`;
}

/** Minuten für eine Netzentfernung */
export function netMinutes(metres: number, reach: Pick<Reach, 'speedKmh'>): number {
  return metres / ((reach.speedKmh * 1000) / 60);
}

/* ------------------------------------------------------------------ */
/* Inhalte je Ansicht                                                  */
/* ------------------------------------------------------------------ */

/** Ziele in Reichweite (größte Isochrone) der aktiven Themen, nach Netzentfernung sortiert */
export function poisInReach(pois: MapPoi[], reach: Reach, groups: PoiGroup[]): MapPoi[] {
  const maxMin = Math.max(0, ...reach.isochrones.map((i) => i.minutes));
  const maxM = (maxMin * reach.speedKmh * 1000) / 60;
  return pois
    .filter((p) => groups.includes(p.group) && reach.poiNet[p.id] !== undefined && reach.poiNet[p.id] <= maxM)
    .sort((a, b) => reach.poiNet[a.id] - reach.poiNet[b.id]);
}

/** Achsen und Grünzüge mit den Änderungen des Nutzers (ausgeblendet / verschoben) */
export function applyEdits(structure: Pick<Structure, 'axes' | 'corridors'>, edits: SiteMapEdits): { axes: StructAxis[]; corridors: StructCorridor[] } {
  const hidden = new Set(edits.hidden);
  const mv = edits.moved;
  return {
    axes: structure.axes.filter((a) => !hidden.has(a.id)).map((a) => (mv[a.id] ? { ...a, pts: mv[a.id] } : a)),
    corridors: structure.corridors.filter((c) => !hidden.has(c.id)).map((c) => (mv[c.id] ? { ...c, pts: mv[c.id] } : c))
  };
}

/* ------------------------------------------------------------------ */
/* Netz & Struktur: Gewichtung                                         */
/* ------------------------------------------------------------------ */

/**
 * Stufe einer Achse im Diagramm: `major` kräftig violett mit Richtungspfeil, `minor` zart ohne Pfeil, `hidden` nicht gezeichnet.
 * Das Diagramm soll wie eine Analyseskizze lesen (wenige kräftige Achsen, wenige Knoten), nicht wie ein violetter Stadtplan.
 */
export type AxisTier = 'major' | 'minor' | 'hidden';

export interface NetworkEmphasisOptions {
  /** Bezugsfläche (10-Minuten-Fläche zu Fuß, s. layerClipRings); Nebenachsen, die sie berühren, werden kräftig */
  area?: Flat[];
  /** Zoom relativ zum Einpassen (1 = eingepasst); ab TERTIARY_ZOOM erscheinen Erschließungsachsen zart */
  zoom?: number;
  /** immer mindestens zart zeigen (gewählt, vom Nutzer verschoben, Bearbeiten-Werkzeug) */
  keep?: (id: string) => boolean;
  /** Knotenringe nur bis zu diesem Abstand vom Grundstücksschwerpunkt (m) */
  nodeRadius?: number;
  /** so viele nächstgelegene Haltestellen bekommen ihren Namen */
  stopLabels?: number;
}

export const TERTIARY_ZOOM = 1.5;
export const NODE_RADIUS = 800;

/** Berührt die Linie die Fläche? Abgetastet alle `step` Meter (lange Achsen haben oft nur wenige Stützpunkte). */
export function lineTouchesArea(f: Flat, area: Flat[], step = 40): boolean {
  if (!area.length) return false;
  const inside = (x: number, y: number) => area.some((r) => pointInRing(x, y, r));
  for (let i = 0; i + 1 < f.length; i += 2) {
    if (inside(f[i], f[i + 1])) return true;
    if (i + 3 >= f.length) break;
    const dx = f[i + 2] - f[i];
    const dy = f[i + 3] - f[i + 1];
    const n = Math.floor(Math.hypot(dx, dy) / step);
    for (let s = 1; s <= n; s++) if (inside(f[i] + (dx * s) / (n + 1), f[i + 1] + (dy * s) / (n + 1))) return true;
  }
  return false;
}

/** Stufe einer Achse nach Klasse, Lage zur Bezugsfläche und Zoom */
export function axisTier(a: StructAxis, o: NetworkEmphasisOptions = {}): AxisTier {
  if (a.cls === 'motorway' || a.cls === 'primary') return 'major';
  if (a.cls === 'secondary') return o.area && lineTouchesArea(a.pts, o.area) ? 'major' : 'minor';
  return (o.zoom ?? 1) >= TERTIARY_ZOOM || o.keep?.(a.id) ? 'minor' : 'hidden';
}

export interface NetworkEmphasis {
  axes: { a: StructAxis; tier: Exclude<AxisTier, 'hidden'> }[];
  nodes: StructNode[];
  /** Haltestellen mit Namensbeschriftung (ids, die nächsten mit eigenem Namen, je Name einmal) */
  stopLabels: Set<string>;
}

/** Was „Netz & Struktur“ zeichnet: Achsen nach Stufe, Knoten im Nahbereich, die nächsten Haltestellen mit Namen */
export function networkEmphasis(structure: Pick<Structure, 'nodes' | 'transit'>, axes: StructAxis[], o: NetworkEmphasisOptions = {}): NetworkEmphasis {
  const out: NetworkEmphasis['axes'] = [];
  for (const a of axes) {
    const tier = axisTier(a, o);
    if (tier !== 'hidden') out.push({ a, tier });
  }
  // zarte zuerst, damit die kräftigen darüber liegen
  out.sort((x, y) => (x.tier === y.tier ? 0 : x.tier === 'minor' ? -1 : 1));
  const nr = o.nodeRadius ?? NODE_RADIUS;
  const nodes = structure.nodes.filter((n) => Math.hypot(n.at[0], n.at[1]) <= nr);
  const stopLabels = new Set<string>();
  const names = new Set<string>();
  const max = o.stopLabels ?? 3;
  const near = structure.transit.stops.filter((s) => s.name?.trim()).sort((a, b) => Math.hypot(a.at[0], a.at[1]) - Math.hypot(b.at[0], b.at[1]));
  for (const st of near) {
    if (stopLabels.size >= max) break;
    if (names.has(st.name!)) continue;
    names.add(st.name!);
    stopLabels.add(st.id);
  }
  return { axes: out, nodes, stopLabels };
}

/** Luftlinien-Ringe um das Grundstück (m): Zuschaltung in der Erreichbarkeit, Ladeanzeige des Plans */
export const AIR_RINGS = [250, 500, 1000];

/**
 * Abstand eines Ziels für die Luftlinien-Ringe: Luftlinie zum Grundstücksschwerpunkt (Ursprung des Plans). Die Ringe
 * 250 / 500 / 1000 m sind Kreise um diesen Punkt – Zählung (Tabelle, A3-Blatt), gezeichnete Ringe und 3D-Szene müssen
 * dasselbe Maß nehmen, sonst liegen gezählte Ziele außerhalb ihres Rings. `p.air` (Abstand zum Grundstücksrand) gilt
 * hier ausdrücklich nicht.
 */
export function airDist(p: Pick<MapPoi, 'at'>): number {
  return Math.hypot(p.at[0], p.at[1]);
}

/** Liegt das Ziel im Luftlinien-Ring mit Radius `r` (Meter um den Schwerpunkt)? */
export function inAirRing(p: Pick<MapPoi, 'at'>, r: number): boolean {
  return airDist(p) <= r;
}

/** Anzahl Ziele je Thema und Ring (Luftlinie zum Schwerpunkt, s. airDist), kumulativ: „≤ 500 m“ enthält die bis 250 m */
export function airCounts(pois: MapPoi[], groups: PoiGroup[], rings = AIR_RINGS): Record<PoiGroup, number[]> {
  const out = Object.fromEntries(groups.map((g) => [g, rings.map(() => 0)])) as Record<PoiGroup, number[]>;
  for (const p of pois) {
    if (!out[p.group]) continue;
    const d = airDist(p);
    rings.forEach((r, k) => {
      if (d <= r) out[p.group][k]++;
    });
  }
  return out;
}

/** Schriftgröße der Ringbeschriftung (px, Geist Mono Variable) */
export const RING_FONT_PX = 11;
/**
 * Beschriftung eines Luftlinien-Rings im Nordosten (45°) außen am Ring, Koordinaten der Bildschirmebene (x·k, −y·k):
 * Grundlinie (x, y) und belegte Fläche `box` (Pins und Beschriftungen halten sie frei).
 */
export function ringLabel(r: number, k: number, text: string): { x: number; y: number; box: Box } {
  const c = Math.SQRT1_2;
  const x = r * k * c + 4;
  const y = -r * k * c - 4;
  const w = textWidth(text, RING_FONT_PX, true);
  return { x, y, box: { x: x - 3, y: y - RING_FONT_PX - 1, w: w + 6, h: RING_FONT_PX + 5 } };
}

const clipCache = new WeakMap<object, Flat[]>();

/**
 * Umriss der Schichten: die 10-Minuten-Fläche zu Fuß, geglättet (ohne Finger entlang einzelner Straßen und ohne Inseln),
 * damit der Stapel ruhig liest und die Führungslinien an einem echten Rand ansetzen. Ersatz: Kreis 800 m.
 */
export function layerClipRings(reach: Record<TravelMode, Reach> | undefined): Flat[] {
  const iso = reach?.walk.isochrones.find((i) => i.minutes === 10) ?? reach?.walk.isochrones[1];
  if (iso?.rings.length) {
    const hit = clipCache.get(iso);
    if (hit) return hit;
    const ring = smoothOutline(cleanIsoRings(iso.rings, 20000, Infinity, 0));
    if (ring.length >= 6) {
      const out = [ring];
      clipCache.set(iso, out);
      return out;
    }
  }
  const c: number[] = [];
  for (let i = 0; i < 64; i++) c.push(Math.cos((i / 64) * 2 * Math.PI) * 800, Math.sin((i / 64) * 2 * Math.PI) * 800);
  return [c];
}

const isoCache = new WeakMap<Reach, Reach['isochrones']>();

/** Isochronen ohne Splitter (kleine Inseln und Löcher), leicht geglättet – je Reichweite zwischengespeichert */
export function cleanIsochrones(reach: Reach): Reach['isochrones'] {
  let hit = isoCache.get(reach);
  if (!hit) {
    hit = reach.isochrones.map((i) => ({ ...i, rings: cleanIsoRings(i.rings) }));
    isoCache.set(reach, hit);
  }
  return hit;
}

/** Minutenbeschriftung der Isochronen: Kandidaten entlang des Rings im Nordosten, dann weiter herum (Bildpunkte, mit k) */
/** bevorzugt Nordost, dann ringsum in 10°-Schritten – damit eine Beschriftung, die einem Pin weichen muss, immer eine freie Stelle findet */
const ISO_PREF = [52, 64, 40, 76, 30, 100, 120, 140, 20, -20, 160, 200];
const ISO_ANGLES = [...ISO_PREF, ...Array.from({ length: 36 }, (_, i) => i * 10 - 170).filter((a) => !ISO_PREF.includes(a) && !ISO_PREF.includes(a + 360))];
const ISO_OUT = 14;
/** Schriftgröße der Minutenbeschriftung (Geist Mono Variable, .t-lab in LocationMap) */
export const ISO_FONT_PX = 12;
export function isoLabelItems(isos: Reach['isochrones'], k: number): LabelItem[] {
  return isos.map((iso, i) => {
    const ring = largestRing(iso.rings);
    const text = `${iso.minutes} min`;
    return {
      id: String(iso.minutes),
      x: 0,
      y: 0,
      // gesetzt in Geist Mono Variable 12 px (.t-lab), Breite daher mit Mono-Maß
      w: textWidth(text, ISO_FONT_PX, true),
      h: 13,
      prio: i,
      force: true,
      // erst an der Linie, dann dieselben Winkel um ISO_OUT px nach außen (Ringnormale ≈ Richtung von der Mitte):
      // so findet auch die Beschriftung des kleinen 5-min-Rings neben dicht gesetzten Pins eine freie Stelle
      candidates: [0, ISO_OUT].flatMap((out) =>
        ISO_ANGLES.map((a) => {
          const p = ringPointAt(ring, (a * Math.PI) / 180);
          const r = Math.hypot(p[0], p[1]) || 1;
          return { dx: p[0] * k + 5 + (out * p[0]) / r, dy: -p[1] * k - 5 - (out * p[1]) / r, anchor: 'start' as const };
        })
      )
    };
  });
}

/** größter Ring (für Beschriftung und Einpassen) */
export function largestRing(rings: Flat[]): Flat {
  let best: Flat = rings[0] ?? [];
  let ba = -1;
  for (const r of rings) {
    const a = Math.abs(ringArea(r));
    if (a > ba) {
      ba = a;
      best = r;
    }
  }
  return best;
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

const STYLE_PROPS = [
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'opacity',
  'color',
  'font-family',
  'font-size',
  'font-weight',
  'paint-order',
  'stop-color',
  'stop-opacity',
  'visibility',
  'display'
];

/**
 * Plan-SVG als eigenständige Datei (Blattexport): die Plan-Klassen hängen am Komponenten-CSS, daher werden die berechneten
 * Stile jedes Elements als Attribute eingetragen (CSS-Variablen aufgelöst). Nur im Browser (getComputedStyle).
 */
export function serializeMapSvg(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const src = [svg, ...svg.querySelectorAll('*')];
  const dst = [clone, ...clone.querySelectorAll('*')];
  for (let i = 0; i < src.length && i < dst.length; i++) {
    // Piktogramme (symbol) zeichnen mit currentColor der jeweiligen <use> – dort nichts festschreiben
    if (src[i].closest('symbol')) continue;
    const cs = getComputedStyle(src[i]);
    const parts: string[] = [];
    for (const p of STYLE_PROPS) {
      const v = cs.getPropertyValue(p);
      if (v) parts.push(`${p}:${v}`);
    }
    dst[i].setAttribute('style', parts.join(';'));
    dst[i].removeAttribute('class');
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(clone);
}

/** die zwei häufigsten benannten Nutzungen im 500-m-Umfeld („Sonstiges“ sagt nichts über das Umfeld) – gleich in Plan,
 *  rechter Spalte und A3-Blatt */
export function topUses(u: Record<BuildingUse, number>, n = 2): [BuildingUse, number][] {
  return (Object.entries(u) as [BuildingUse, number][])
    .filter(([k, v]) => k !== 'other' && v > 0.005)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n);
}
