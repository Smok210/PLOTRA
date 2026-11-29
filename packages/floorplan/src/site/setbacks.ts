/**
 * Abstandsflächen (RFC 026, research/landesrecht-sachsen-bayern.md §22): § 6 MBO, § 6 SächsBO, Art. 6 BayBO.
 * Vereinfachung der Massenstudie (ANNAHME, in der UI ausgewiesen): Gelände eben je Baukörper, H = Wandhöhe bis
 * Attika bzw. Traufe (Staffelgeschoss mit eigener, zurückgesetzter Wand), Dachanrechnung entfällt (Flachdach),
 * Vorbauten entfallen. Tiefe T = max(f · H, min). Lage: eigenes Grundstück; öffentliche Verkehrsflächen bis zur
 * Mitte (Straßenkanten, Breite als ANNAHME); Überdeckung eigener Abstandsflächen nur bei Winkel > 75°.
 */
import type { PlanningLaw, SiteModel, StateId, XY } from '@/model';
import { stateLaw } from '@/core';
import { absArea, ccw, intersect, offset, subtract, sumArea, union } from './metric';

export interface SetbackRule {
  factor: number;
  minM: number;
  /** feste Tiefe je Gebäudeklasse statt factor · H (MV § 6 Abs. 5 LBauO M-V) */
  depthByGK?: { GK3: number; GK4: number; GK5: number };
  /** Fundstelle */
  ref: string;
}

/**
 * Standardregel je Land (ohne Satzung) aus dem Landesprofil (state-profiles.json: setbackBase/setback, lawTexts);
 * ein Land ohne eigenes Profil rechnet nach der MBO. BY-Großstadtregel (1 H) nur nach Bestätigung, siehe lawDefaults.
 */
export function setbackRuleFor(state: StateId): SetbackRule {
  const law = stateLaw(state);
  return { factor: law.setback.factor, minM: law.setback.minM, ref: law.texts.setbackDepth, ...(law.setback.depthByGK ? { depthByGK: law.setback.depthByGK } : {}) };
}

/** ANNAHME (wie @plotra/engine): Wandoberkante – Fußboden des obersten Geschosses 3,00 m, für die Gebäudeklasse aus H */
const WALL_TOP_ABOVE_TOP_FFL = 3.0;

/** Tiefe T der Abstandsfläche für die Wandhöhe H (m): max(f · H, min), bei fester Tiefe je Gebäudeklasse deren Wert */
export function setbackDepthM(rule: SetbackRule, heightM: number): number {
  if (rule.depthByGK) {
    const ffl = heightM - WALL_TOP_ABOVE_TOP_FFL;
    return rule.depthByGK[ffl <= 7 + 1e-9 ? 'GK3' : ffl <= 13 + 1e-9 ? 'GK4' : 'GK5'];
  }
  return Math.max(rule.factor * heightM, rule.minM);
}

export interface WallSetback {
  /** Wand von a nach b (lokal m), Höhe H (m) */
  a: XY;
  b: XY;
  heightM: number;
  depthM: number;
  ring: XY[];
}

/**
 * Abstandsflächen eines Baukörpers: je Außenkante ein Rechteck nach außen mit Tiefe T. Footprint CCW ⇒ außen ist
 * rechts der Kante.
 */
export function wallSetbacks(footprint: readonly XY[], heightM: number, rule: SetbackRule): WallSetback[] {
  const r = ccw(footprint);
  const depth = setbackDepthM(rule, heightM);
  const out: WallSetback[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XY, b = r[(i + 1) % r.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    const nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len; // rechts = außen bei CCW
    out.push({
      a, b, heightM, depthM: depth,
      ring: [a, b, { x: b.x + nx * depth, y: b.y + ny * depth }, { x: a.x + nx * depth, y: a.y + ny * depth }],
    });
  }
  return out;
}

/**
 * Fläche, auf der Abstandsflächen liegen dürfen: Grundstück + öffentliche Verkehrsfläche bis zur Mitte vor
 * Straßenkanten (§ 6 Abs. 2 S. 2 SächsBO, Art. 6 Abs. 2 S. 2 BayBO). `halfStreetM` je Kante oder pauschal.
 */
export function allowedSetbackArea(boundary: readonly XY[], streetEdges: readonly number[], halfStreetM: number | ((edge: number) => number)): XY[][] {
  const r = ccw(boundary);
  const strips: XY[][] = [];
  for (const i of streetEdges) {
    const half = typeof halfStreetM === 'number' ? halfStreetM : halfStreetM(i);
    if (half <= 0.01) continue;
    const a = r[i % r.length] as XY, b = r[(i + 1) % r.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.01) continue;
    const nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len;
    strips.push([a, b, { x: b.x + nx * half, y: b.y + ny * half }, { x: a.x + nx * half, y: a.y + ny * half }]);
  }
  return union([r, ...strips]);
}

/** Teil einer Abstandsfläche außerhalb der zulässigen Fläche (m²); > 0,05 m² gilt als Konflikt. */
export function outsideArea(ring: readonly XY[], allowed: readonly (readonly XY[])[]): number {
  return sumArea(subtract(ring, allowed));
}

/** Überdeckung zweier Flächenmengen (m²). */
export function overlapArea(a: readonly (readonly XY[])[], b: readonly (readonly XY[])[]): number {
  let s = 0;
  for (const x of a) for (const y of b) s += sumArea(intersect(x, y));
  return s;
}

/** Baufenster grob: zulässige Fläche minus Abstand zu den Grenzen (Mindesttiefe) – Startwert der Massenstudie. */
export function innerBuildable(boundary: readonly XY[], minM: number): XY[][] {
  return offset(ccw(boundary), -minM).filter((r) => absArea(r) > 1);
}

/** Abstand Punkt–Strecke (m). */
function distPS(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Wand a–b liegt (parallel, ≤ 1,5 m) auf einer Kante der Grenze. */
function onBoundary(a: XY, b: XY, boundary: readonly XY[], tol = 1.5): boolean {
  const wl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  for (let i = 0; i < boundary.length; i++) {
    const p = boundary[i] as XY, q = boundary[(i + 1) % boundary.length] as XY;
    const el = Math.hypot(q.x - p.x, q.y - p.y);
    if (el < 0.5) continue;
    const cos = Math.abs(((b.x - a.x) * (q.x - p.x) + (b.y - a.y) * (q.y - p.y)) / (wl * el));
    if (cos < Math.cos((10 * Math.PI) / 180)) continue;
    if (distPS(a, p, q) <= tol && distPS(b, p, q) <= tol) return true;
  }
  return false;
}

export interface NeighbourSetback {
  buildingId: string;
  ring: XY[];
  heightM: number;
  depthM: number;
}

/**
 * Abstandsflächen der Nachbarbebauung (Nutzervorgabe 06.11.2026: aus Landesrecht und LoD2-Höhen). Je Außenwand
 * ein Rechteck nach außen mit T = max(f · H, min), H = Traufhöhe (Flachdach: Attika). Ausgenommen:
 *  - Gebäude, die als Abbruch markiert sind oder auf dem Grundstück stehen;
 *  - Gebäude weiter als `rangeM` vom Grundstück;
 *  - Grenzwände (zur Grundstücksgrenze parallel, ≤ 10°, beide Wandenden ≤ 1,5 m davon – LoD2 und ALKIS weichen um
 *    0,5–1,5 m voneinander ab): Grenzbebauung braucht dort keine Abstandsfläche.
 * Vereinfachung: Wandhöhe je Gebäude einheitlich (Traufe), Gelände eben (ANNAHME, siehe RFC 026 §5).
 */
export function neighbourSetbacks(
  buildings: readonly { id: string; footprint: XY[]; heightM: number; eavesM?: number; onSite: boolean; demolish?: boolean }[],
  boundary: readonly XY[],
  rule: SetbackRule,
  rangeM = 40,
  /** Toleranz für Grenzwände (m); geschlossene Bauweise: 3 m (Nachbarn stehen an der Grenze, Datenversatz) */
  boundaryTolM = 1.5,
): NeighbourSetback[] {
  const out: NeighbourSetback[] = [];
  const near = (p: XY) => {
    let d = Infinity;
    for (let i = 0; i < boundary.length; i++) d = Math.min(d, distPS(p, boundary[i] as XY, boundary[(i + 1) % boundary.length] as XY));
    return d;
  };
  for (const b of buildings) {
    if (b.onSite || b.demolish) continue;
    if (Math.min(...b.footprint.map(near)) > rangeM) continue;
    const h = b.eavesM ?? b.heightM;
    for (const w of wallSetbacks(b.footprint, h, rule)) {
      if (onBoundary(w.a, w.b, boundary, boundaryTolM)) continue; // Grenzwand
      out.push({ buildingId: b.id, ring: w.ring, heightM: h, depthM: w.depthM });
    }
  }
  return out;
}

const STREET_USE = /straßenverkehr|strassenverkehr|weg|platz|verkehrsbegleit/i;

/**
 * Halbe Breite der öffentlichen Verkehrsfläche je Straßenkante aus ALKIS (Nutzer 06.11.2026: Abstandsfläche bis zur
 * Straßenmitte): Strahl von drei Punkten der Kante nach außen durch das angrenzende Verkehrsflurstück, Austritt =
 * Breite; Median, höchstens 20 m halbe Breite. Ohne Verkehrsflurstück oder mit Vorgabe: `fallbackM` (ANNAHME).
 */
export function streetHalfWidths(site: Pick<SiteModel, 'boundary' | 'streetEdges' | 'parcelsAround'>, fallbackM = 6, overrideM?: number): Map<number, { m: number; measured: boolean }> {
  const out = new Map<number, { m: number; measured: boolean }>();
  const B = ccw(site.boundary);
  const streets = (site.parcelsAround ?? []).filter((p) => STREET_USE.test(p.use ?? ''));
  for (const i of site.streetEdges ?? []) {
    if (overrideM != null) { out.set(i, { m: overrideM, measured: false }); continue; }
    const a = B[i % B.length] as XY, b = B[(i + 1) % B.length] as XY;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.5) continue;
    const nx = (b.y - a.y) / len, ny = -(b.x - a.x) / len;
    const ws: number[] = [];
    for (const t of [0.25, 0.5, 0.75]) {
      const o = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const probe = { x: o.x + nx * 0.3, y: o.y + ny * 0.3 };
      const par = streets.find((p) => pointInRingL(probe, p.ring));
      if (!par) continue;
      let exit = Infinity;
      const R = par.ring;
      for (let k = 0; k < R.length; k++) {
        const s = rayHit(o, nx, ny, R[k] as XY, R[(k + 1) % R.length] as XY);
        if (s != null && s > 0.3 && s < exit) exit = s;
      }
      if (Number.isFinite(exit)) ws.push(exit);
    }
    if (ws.length) {
      ws.sort((x, y) => x - y);
      out.set(i, { m: Math.min(20, Math.round((ws[Math.floor(ws.length / 2)] as number) / 2 * 4) / 4), measured: true });
    } else out.set(i, { m: fallbackM, measured: false });
  }
  return out;
}

/**
 * Zulässige Fläche der Abstandsflächen: `legal` bis zur Straßenmitte, `withDeviation` zusätzlich um die beantragte
 * Abweichung über die Mitte hinaus (§ 67 SächsBO, Art. 63 BayBO; PlanningLaw.setbackDeviationM).
 */
export function setbackAreas(site: Pick<SiteModel, 'boundary' | 'streetEdges' | 'parcelsAround'>, law: Pick<PlanningLaw, 'setbackDeviationM'>, fallbackM = 6, overrideM?: number): { legal: XY[][]; withDeviation: XY[][]; halves: Map<number, { m: number; measured: boolean }> } {
  const halves = streetHalfWidths(site, fallbackM, overrideM);
  const h = (i: number) => halves.get(i)?.m ?? fallbackM;
  const legal = allowedSetbackArea(site.boundary, site.streetEdges ?? [], h);
  const dev = Math.max(0, law.setbackDeviationM?.value ?? 0);
  const withDeviation = dev > 0.01 ? allowedSetbackArea(site.boundary, site.streetEdges ?? [], (i) => h(i) + dev) : legal;
  return { legal, withDeviation, halves };
}

function pointInRingL(p: XY, r: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i] as XY, b = r[j] as XY;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Strahl o + s·(nx, ny) schneidet Strecke p–q: s oder null */
function rayHit(o: XY, nx: number, ny: number, p: XY, q: XY): number | null {
  const ex = q.x - p.x, ey = q.y - p.y;
  const den = nx * ey - ny * ex;
  if (Math.abs(den) < 1e-12) return null;
  const s = ((p.x - o.x) * ey - (p.y - o.y) * ex) / den;
  const u = ((p.x - o.x) * ny - (p.y - o.y) * nx) / den;
  return u >= 0 && u <= 1 ? s : null;
}
