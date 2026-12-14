/**
 * Städtebauliche Regeln und Grundstückskontext (Dok. 121 §10/§11, Schritt R1).
 *
 * - `SITE_RULES`: die Regeln aus der Recherche (§10.2) als Tabelle – Kennung, Gruppe, Kostenstufe, Gewicht, Rampe und was die
 *   Regel im Grundstück braucht. Schwellwerte sind Rampen, keine Filter (§10.1: Jurys bewerten relativ); hart bleibt nur das Recht.
 * - `siteContext`: Stufe S0 (§11.3) – einmal je Zone vorgerechnet und gemerkt: Kanten, Auslöser, Nachbarstatistik, Dichte-Vorwahl,
 *   Freiraum-Raster der leeren Zone, Sonnen-Ersatzmaß. Spätere Stufen (S1 in `scorePass`, S2 für die Spitzengruppe) lesen nur
 *   noch daraus.
 *
 * R1 hat noch keine Wirkung auf die Wahl: der Kontext wird gebaut, gemessen und im Prüflauf gezeigt.
 */
import { add, dist, distPointSegment, dot, ensureCCW, interiorAngle, mul, norm, pointInPolygon, polygonArea, sub, type V } from './geometry.js';

// ---------------------------------------------------------------------------------------------------------------------------
// Regeltabelle

/** Kostenstufe (§11.2): S0 je Grundstück, S1 je Layout, S2 Spitzengruppe, S3 Endauswahl */
export type RuleTier = 'S0' | 'S1' | 'S2' | 'S3';
/** Gruppen aus §10.2: Hochpunkt, Straßenkante/Fugen, Freiraum, Höhe/Maßstab, Ordnung, Adresse */
export type RuleGroup = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
/** was eine Regel im Grundstück braucht; fehlt es, kostet die Regel nichts (§11.6) */
export type RuleNeed = 'street' | 'neighbours' | 'trigger' | 'green' | 'dominant';

export interface SiteRule {
  id: string;
  group: RuleGroup;
  tier: RuleTier;
  /** Gewicht im Score (Malus-Einheiten wie das Zielglied: 0,01 ≈ 1 % Zielabweichung) */
  weight: number;
  /** Rampe: Malus 0 bis `at`, voll bei `at + width` (Einheit je Regel, siehe `unit`) */
  ramp?: { at: number; width: number; unit: string };
  needs: RuleNeed[];
  /** eigene Ableitung (Dok. 121 §10: „[Ableitung]“), kein Wert aus der Quelle */
  derived?: boolean;
  title: string;
}

/**
 * Regeln aus Dok. 121 §10.2. Gewichte sind Startwerte für R2/R3 und werden mit dem Vielfalt-Prüfstand geeicht. S3-Regeln wirken
 * nur auf Anzeige und Begründung.
 */
export const SITE_RULES: readonly SiteRule[] = [
  { id: 'A1', group: 'A', tier: 'S1', weight: 0.03, needs: [], title: 'Hochpunkt nur an einem Auslöser (Spitze, Kreuzung, Ecke zweier Straßen, Platz)' },
  { id: 'A2', group: 'A', tier: 'S1', weight: 0.02, ramp: { at: 0, width: 3, unit: 'Geschosse unter H_n + 3' }, needs: ['neighbours'], derived: true, title: 'Hochpunkt deutlich höher als die Umgebung oder gar nicht' },
  { id: 'A3', group: 'A', tier: 'S1', weight: 0.02, ramp: { at: 0, width: 6, unit: 'm über der Dominante' }, needs: ['dominant'], derived: true, title: 'nicht höher als eine bestehende Dominante im Umkreis von 300 m' },
  { id: 'A4', group: 'A', tier: 'S0', weight: 0, needs: ['neighbours'], derived: true, title: 'kein Hochpunkt im niedrigen, kleinteiligen Bestand (≤ 2 G. Traufe im Mittel: Rolle entfällt)' },
  { id: 'A5', group: 'A', tier: 'S1', weight: 0.02, needs: [], derived: true, title: 'wenige, nicht gleichförmige Hochpunkte (≤ 1 je 1,5 ha)' },
  { id: 'A6', group: 'A', tier: 'S1', weight: 0.01, needs: [], title: 'mehrere Hochpunkte an den Rand, Binnenraum frei' },
  { id: 'A7', group: 'A', tier: 'S3', weight: 0, needs: [], title: 'kein Dauerschatten auf Spielflächen und Plätze' },
  { id: 'A8', group: 'A', tier: 'S1', weight: 0.02, needs: [], title: 'keine radiale Ausrichtung auf einen Hochpunkt' },
  { id: 'B1', group: 'B', tier: 'S1', weight: 0.04, ramp: { at: 0.4, width: 0.4, unit: 'ungefasster Anteil der Straßenlänge' }, needs: ['street'], title: 'Haupt-/Lärmstraße als klare Kante fassen' },
  { id: 'B2', group: 'B', tier: 'S1', weight: 0.01, needs: ['green'], title: 'zum Grün öffnen, aber nicht ausfransen' },
  { id: 'B3', group: 'B', tier: 'S1', weight: 0, needs: ['street'], title: 'offener Block: eigenständige Häuser an der Flucht, Fugen ≥ Abstandsfläche' },
  { id: 'B4', group: 'B', tier: 'S2', weight: 0.01, needs: [], title: 'Fugen mit Ziel (Wunschlinie, Sichtachse)' },
  { id: 'B5', group: 'B', tier: 'S1', weight: 0.02, needs: ['street'], title: 'Ecke zweier Straßen besetzen, nicht öffnen' },
  { id: 'B6', group: 'B', tier: 'S1', weight: 0.01, needs: ['street'], title: 'keine Rückseiten zur Straße; Solitär mit Umgang' },
  { id: 'C1', group: 'C', tier: 'S2', weight: 0.04, ramp: { at: 0.15, width: 0.25, unit: 'Anteil Restfläche (< 12 m breit) an der Freifläche' }, needs: [], derived: true, title: 'Freiraum als positive Figur, keine Restflächen' },
  { id: 'C2', group: 'C', tier: 'S2', weight: 0.02, needs: [], title: 'eine ablesbare gemeinsame Mitte' },
  { id: 'C3', group: 'C', tier: 'S1', weight: 0.01, needs: [], title: 'Hof mit Öffnung zu einem größeren Raum' },
  { id: 'C4', group: 'C', tier: 'S2', weight: 0.03, ramp: { at: 0, width: 0.5, unit: 'Fehlbetrag Hoftiefe / Traufhöhe unter 1,0' }, needs: [], derived: true, title: 'Höfe und Gassen nicht zu eng' },
  { id: 'C5', group: 'C', tier: 'S1', weight: 0.01, needs: [], title: 'hohe Bauteile nicht auf die Südseite des Freiraums' },
  { id: 'C6', group: 'C', tier: 'S2', weight: 0.03, ramp: { at: 0, width: 0.3, unit: 'Anteil Südfassaden ohne Ersatz-Besonnung' }, needs: [], derived: true, title: 'Besonnung DIN EN 17037 (Ersatz: freie Strecke ≥ Faktor × Höhe nach Süden)' },
  { id: 'C7', group: 'C', tier: 'S1', weight: 0.02, needs: [], title: 'keine dichte, gleichförmige Zeilenschar' },
  { id: 'D1', group: 'D', tier: 'S1', weight: 0.01, needs: [], title: 'einheitliche Grundhöhe, Akzente sparsam' },
  { id: 'D2', group: 'D', tier: 'S1', weight: 0.02, ramp: { at: 2, width: 2, unit: 'Geschosse Unterschied zur Nachbartraufe' }, needs: ['neighbours'], derived: true, title: 'zum Bestand abstaffeln' },
  { id: 'D3', group: 'D', tier: 'S1', weight: 0, needs: [], derived: true, title: 'Platzränder nicht zu niedrig (innerstädtisch ≥ 4 G.)' },
  { id: 'D4', group: 'D', tier: 'S1', weight: 0.01, ramp: { at: 2, width: 1, unit: 'Riegellänge / Median der Nachbarlängen' }, needs: ['neighbours'], derived: true, title: 'Körnung des Bestands aufnehmen' },
  { id: 'E1', group: 'E', tier: 'S1', weight: 0.02, ramp: { at: 2, width: 2, unit: 'Ordnungsrichtungen' }, needs: [], title: 'höchstens zwei bis drei Ordnungsrichtungen' },
  { id: 'E2', group: 'E', tier: 'S0', weight: 0, needs: [], title: 'Neigungen nur entlang realer Fluchten' },
  { id: 'E3', group: 'E', tier: 'S1', weight: 0.01, ramp: { at: 3, width: 1, unit: 'Typologien' }, needs: [], title: 'Vielfalt als Familie' },
  { id: 'E4', group: 'E', tier: 'S1', weight: 0.01, needs: ['street'], title: 'Auftakt am Gebietszugang' },
  { id: 'F1', group: 'F', tier: 'S1', weight: 0.01, needs: [], title: 'jedes Haus mit Eingang am öffentlichen Raum' },
  { id: 'F2', group: 'F', tier: 'S3', weight: 0, needs: [], title: 'öffentlich, halböffentlich, privat trennen' },
  { id: 'F3', group: 'F', tier: 'S1', weight: 0, needs: [], title: 'robuste Baufelder (Planbarkeit)' },
];

/** Gewichtssätze nach `volumePriority` (§6): „Ziele + Licht“ verschiebt Gewicht zu Freiraum und Licht */
export const GROUP_FACTORS: Record<'targets' | 'targetsAndSkyViewFactor' | 'targetsAndDirectSun', Record<RuleGroup, number>> = {
  targets: { A: 1, B: 1, C: 1, D: 1, E: 1, F: 1 },
  targetsAndSkyViewFactor: { A: 1, B: 0.8, C: 1.6, D: 1, E: 1, F: 1 },
  targetsAndDirectSun: { A: 1.2, B: 0.8, C: 2, D: 1, E: 1, F: 1 },
};

/** Malus einer Rampe: 0 bis `at`, linear bis 1 bei `at + width` */
export function rampOf(rule: SiteRule, x: number): number {
  if (!rule.ramp) return x > 0 ? 1 : 0;
  return Math.max(0, Math.min(1, (x - rule.ramp.at) / rule.ramp.width));
}

// ---------------------------------------------------------------------------------------------------------------------------
// Grundstückskontext (S0)

/** Straßen mit dieser halben Breite (m) gelten als Hauptstraße (B1) [Ableitung: ≥ 16 m Straßenraum] */
const MAIN_STREET_HALF = 8;
/** Nachbarn so weit vor einer Kante (m) zählen für deren Traufe */
const EDGE_NEIGHBOUR_REACH = 30;
/** Spitzen (wie der Kopf, generate.ts HEAD_MAX_DEG / HEAD_TRUNC_MAX) */
const TIP_MAX_DEG = 65;
const TIP_TRUNC_MAX = 25;
/** Ecke zweier Straßen: Innenwinkel in diesem Bereich (sonst Spitze oder stumpfe Ecke) */
const CORNER_DEG: [number, number] = [65, 120];
/** Nachbarn für die Statistik: Hauptgebäude ab dieser Traufe (m) und Grundfläche (m²) [Ableitung] */
const NEIGHBOUR_MIN_HEIGHT = 4.5;
const NEIGHBOUR_MIN_AREA = 60;
/** A4: Bestand bis zu dieser mittleren Geschosszahl gilt als niedrig und kleinteilig [Ableitung] */
const LOW_CONTEXT_FLOORS = 2;
/** Dominante (A3): so viel höher als die mittlere Traufe, sonst keine [Ableitung] */
const DOMINANT_FACTOR = 1.4;
const DOMINANT_MIN_EXTRA = 9;
/** Umkreis der Dominanten-Suche (m) */
export const DOMINANT_RADIUS = 300;
/** Raster für Freiraummaße (m) */
const CELL = 2;
/** Breitengrad, solange die Engine keinen kennt (Mitte Deutschlands) */
const DEFAULT_LATITUDE = 51;
/** angenommene GRZ für die Dichte-Vorwahl, solange keine Vorgabe kommt [Ableitung] */
const DEFAULT_GRZ = 0.4;

export type EdgeKind = 'street' | 'firewall' | 'neighbour' | 'open';

export interface SiteEdge {
  a: V;
  b: V;
  length: number;
  /** Richtung der Kante 0 … 180° (Zonenrahmen) */
  dirDeg: number;
  /** Außennormale (Zonenrahmen) */
  normal: V;
  /** Himmelsrichtung der Außenseite, Grad im Uhrzeigersinn ab Nord */
  azimuth: number;
  kind: EdgeKind;
  /** halbe Straßenbreite (nur Straßen) */
  half: number;
  /** Rang der Straße (B1) */
  rank?: 'main' | 'side';
  /** höchste Traufe (m) der Nachbarn vor der Kante, null = keine */
  neighbourHeight: number | null;
}

export type TriggerKind = 'tip' | 'truncatedTip' | 'streetCorner';

export interface SiteTrigger {
  kind: TriggerKind;
  /** Scheitel (bei der gekappten Spitze der Schnittpunkt der Schenkel) */
  at: V;
  /** Innenwinkel (°) */
  angle: number;
  /** Zahl der Straßenkanten am Auslöser */
  streets: number;
  /** Gewicht für die Reihenfolge (mehr Straßen, spitzer) */
  weight: number;
}

export interface SiteNeighbours {
  count: number;
  /** mittlere Traufe (m), flächengewichtet, null = keine Nachbarn */
  meanHeight: number | null;
  meanFloors: number | null;
  /** höchstes Bestandsgebäude im Umkreis (m), nur wenn deutlich über der Umgebung (A3) */
  dominant: number | null;
  /** Median der Gebäudelängen (m, längste Seite) für die Körnung (D4) */
  medianLength: number | null;
}

/** Dichte-Vorwahl (§10.3) */
export interface SiteDensity {
  far: number;
  grz: number;
  /** nötige mittlere Geschosszahl bei voller Überbauung */
  L: number;
  /** edge: Rand/Winkel genügt; mixed: Mischung; points: Punkthäuser oder Hochpunkt nötig */
  kind: 'edge' | 'mixed' | 'points';
  /** Hochpunkt als Rolle zulässig (A2/A4) */
  highPoint: boolean;
}

export interface SiteRaster {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  cell: number;
  /** 1 = frei (in der Zone, kein geschützter Baum, keine Reservierung) */
  free: Uint8Array;
  freeCells: number;
}

export interface SiteSun {
  latitude: number;
  /** Sonnenhöhe (°) am Rand des 1,5-h-Fensters um Mittag am 21. März */
  altitude: number;
  /** Richtung zur Sonne am Mittag (Zonenrahmen, Einheitsvektor) */
  south: V;
  /** Ersatzmaß C6: freie Strecke vor einer Südfassade ≥ factor × Höhe des Gegenübers */
  factor: number;
}

export interface SiteContext {
  area: number;
  edges: SiteEdge[];
  triggers: SiteTrigger[];
  neighbours: SiteNeighbours;
  density: SiteDensity;
  raster: SiteRaster;
  sun: SiteSun;
  /** was vorhanden ist; Regeln mit fehlenden Bedürfnissen sind aus (§11.6) */
  has: Record<RuleNeed, boolean>;
  /** Kennungen der Regeln, die hier rechnen */
  active: string[];
  /** Rechenzeit (ms) beim Bauen; 0 bei gemerktem Kontext */
  ms: number;
  cached: boolean;
}

export interface SiteContextInput {
  zone: V[];
  streets?: { a: V; b: V; half: number }[];
  boundaryEdges?: { a: V; b: V }[];
  /** Nachbarn im Zonenrahmen (Grundfläche + Traufe), nahe der Zone (≈ 100 m) */
  neighbours: { polygon: V[]; height: number }[];
  /** höchstes Gebäude im Umkreis DOMINANT_RADIUS (m), vorab nur nach Höhe ermittelt */
  farMaxHeight?: number;
  trees?: { x: number; y: number; r: number }[];
  reserved?: V[][];
  /** Nord im Zonenrahmen */
  north: V;
  far: number;
  floorHeight: number;
  firstFloorHeight: number;
  grz?: number;
  latitude?: number;
}

const CACHE = new Map<string, SiteContext>();
const CACHE_MAX = 16;

const r1 = (x: number) => Math.round(x * 10);

/** Grundstückskontext (S0), je Eingabe gemerkt (höchstens 16) */
export function siteContext(inp: SiteContextInput): SiteContext {
  const key = JSON.stringify([
    inp.zone.map((p) => [r1(p.x), r1(p.y)]),
    (inp.streets ?? []).map((s) => [r1(s.a.x), r1(s.a.y), r1(s.b.x), r1(s.b.y), s.half]),
    (inp.boundaryEdges ?? []).map((s) => [r1(s.a.x), r1(s.a.y), r1(s.b.x), r1(s.b.y)]),
    inp.neighbours.length,
    inp.neighbours.reduce((s, n) => s + n.height + n.polygon[0].x, 0).toFixed(1),
    inp.farMaxHeight ?? 0,
    (inp.trees ?? []).length,
    (inp.reserved ?? []).length,
    r1(inp.north.x),
    r1(inp.north.y),
    inp.far,
    inp.floorHeight,
    inp.firstFloorHeight,
    inp.grz ?? 0,
    inp.latitude ?? 0,
  ]);
  const hit = CACHE.get(key);
  if (hit) return { ...hit, ms: 0, cached: true };
  const t0 = performance.now();
  const ctx = buildSiteContext(inp);
  ctx.ms = performance.now() - t0;
  if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value!);
  CACHE.set(key, ctx);
  return ctx;
}

function buildSiteContext(inp: SiteContextInput): SiteContext {
  const zone = ensureCCW(inp.zone);
  const n = zone.length;
  const area = polygonArea(zone);
  const north = norm(inp.north);
  const east = { x: north.y, y: -north.x };
  const compass = (d: V) => ((Math.atan2(dot(d, east), dot(d, north)) * 180) / Math.PI + 360) % 360;
  const nearSeg = (p: V, q: V, a: V, b: V, tol = 2) => distPointSegment(p, a, b) <= tol && distPointSegment(q, a, b) <= tol;
  const streetOf = (a: V, b: V) => (inp.streets ?? []).find((s) => nearSeg(a, b, s.a, s.b) || nearSeg(s.a, s.b, a, b));
  const isFirewall = (a: V, b: V) => (inp.boundaryEdges ?? []).some((s) => nearSeg(a, b, s.a, s.b) || nearSeg(s.a, s.b, a, b));

  // Kanten
  const edges: SiteEdge[] = [];
  for (let i = 0; i < n; i++) {
    const a = zone[i], b = zone[(i + 1) % n];
    const L = dist(a, b);
    if (L < 1e-6) continue;
    const d = mul(sub(b, a), 1 / L);
    const normal = { x: d.y, y: -d.x };
    const st = streetOf(a, b);
    let nh: number | null = null;
    for (const nb of inp.neighbours) {
      // vor der Kante: ein Eckpunkt außen und nah genug
      for (const p of nb.polygon) {
        const w = sub(p, a);
        const t = dot(w, d), o = dot(w, normal);
        if (o > 0 && o <= EDGE_NEIGHBOUR_REACH && t >= -5 && t <= L + 5) {
          nh = Math.max(nh ?? 0, nb.height);
          break;
        }
      }
    }
    const kind: EdgeKind = st && st.half > 0 ? 'street' : isFirewall(a, b) ? 'firewall' : nh !== null ? 'neighbour' : 'open';
    edges.push({
      a,
      b,
      length: L,
      dirDeg: ((Math.atan2(d.y, d.x) * 180) / Math.PI + 180) % 180,
      normal,
      azimuth: compass(normal),
      kind,
      half: st?.half ?? 0,
      rank: kind === 'street' ? ((st?.half ?? 0) >= MAIN_STREET_HALF ? 'main' : 'side') : undefined,
      neighbourHeight: nh,
    });
  }

  // Auslöser: Spitzen (wie der Kopf) und Ecken zweier Straßen
  const E = edges.length;
  const P = (i: number) => edges[((i % E) + E) % E].a;
  const onStreet = (i: number) => edges[((i % E) + E) % E].kind === 'street';
  const triggers: SiteTrigger[] = [];
  for (let i = 0; i < E; i++) {
    // Ecke i liegt zwischen Kante i−1 und Kante i
    const ang = interiorAngle(P(i - 1), P(i), P(i + 1));
    const streets = +onStreet(i - 1) + +onStreet(i);
    if (ang > 1 && ang < TIP_MAX_DEG) triggers.push({ kind: 'tip', at: P(i), angle: ang, streets, weight: 0 });
    else if (streets === 2 && ang >= CORNER_DEG[0] && ang <= CORNER_DEG[1]) triggers.push({ kind: 'streetCorner', at: P(i), angle: ang, streets, weight: 0 });
    // gekappte Spitze: Kante i kurz, beide Ecken stumpf, Nachbarkanten laufen zusammen
    const a2 = interiorAngle(P(i), P(i + 1), P(i + 2));
    const conv = ang + a2 - 180;
    if (edges[i].length <= TIP_TRUNC_MAX && ang > 90 && a2 > 90 && conv > 1 && conv < TIP_MAX_DEG) {
      const dA = norm(sub(P(i), P(i - 1))), dB = norm(sub(P(i + 2), P(i + 1)));
      const den = dA.x * dB.y - dA.y * dB.x;
      if (Math.abs(den) < 1e-6) continue;
      const w = sub(P(i + 1), P(i - 1));
      const apex = add(P(i - 1), mul(dA, (w.x * dB.y - w.y * dB.x) / den));
      triggers.push({ kind: 'truncatedTip', at: apex, angle: conv, streets: +onStreet(i - 1) + +onStreet(i) + +onStreet(i + 1), weight: 0 });
    }
  }
  for (const t of triggers) t.weight = t.streets + (t.kind === 'streetCorner' ? 0 : (TIP_MAX_DEG - t.angle) / TIP_MAX_DEG);
  triggers.sort((x, y) => y.weight - x.weight);

  // Nachbarn
  // Hauptgebäude: Garagen, Schuppen und kleine Anbauten (LoD2-Teile) verfälschen Traufe und Körnung
  const nb = inp.neighbours.filter((x) => x.polygon.length >= 3 && x.height >= NEIGHBOUR_MIN_HEIGHT && polygonArea(ensureCCW(x.polygon)) >= NEIGHBOUR_MIN_AREA);
  let meanHeight: number | null = null;
  let medianLength: number | null = null;
  if (nb.length) {
    let sa = 0, sh = 0;
    const lengths: number[] = [];
    for (const x of nb) {
      const A = polygonArea(ensureCCW(x.polygon));
      sa += A;
      sh += A * x.height;
      let longest = 0;
      for (let i = 0; i < x.polygon.length; i++) longest = Math.max(longest, dist(x.polygon[i], x.polygon[(i + 1) % x.polygon.length]));
      lengths.push(longest);
    }
    meanHeight = sa > 0 ? sh / sa : null;
    lengths.sort((p, q) => p - q);
    medianLength = lengths[Math.floor(lengths.length / 2)];
  }
  const storey = (h: number) => Math.max(1, Math.round((h - inp.firstFloorHeight) / inp.floorHeight) + 1);
  const farMax = Math.max(inp.farMaxHeight ?? 0, ...nb.map((x) => x.height));
  const dominant = meanHeight !== null && farMax >= Math.max(DOMINANT_FACTOR * meanHeight, meanHeight + DOMINANT_MIN_EXTRA) ? farMax : null;
  const neighbours: SiteNeighbours = { count: nb.length, meanHeight, meanFloors: meanHeight === null ? null : storey(meanHeight), dominant, medianLength };

  // Dichte-Vorwahl (§10.3)
  const grz = inp.grz && inp.grz > 0 ? inp.grz : DEFAULT_GRZ;
  const L = inp.far / grz;
  const Hn = neighbours.meanFloors;
  const kind: SiteDensity['kind'] = Hn !== null ? (L <= Hn + 1 ? 'edge' : L >= Hn + 3 ? 'points' : 'mixed') : L <= 4 ? 'edge' : L >= 7 ? 'points' : 'mixed';
  // A4: kein Hochpunkt im niedrigen, kleinteiligen Bestand – Einzelhausgebiete (≤ 2 Geschosse Traufe im Mittel). Nicht schon bei 3:
  // gemischte Stadtquartiere mit Steildächern haben im Mittel ≈ 3 Geschosse Traufe (Darmstadt 9,6 m) und tragen einen Kopf
  const highPoint = !(Hn !== null && Hn <= LOW_CONTEXT_FLOORS);
  const density: SiteDensity = { far: inp.far, grz, L, kind, highPoint };

  // Freiraum-Raster der leeren Zone
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of zone) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x);
    y1 = Math.max(y1, p.y);
  }
  const nx = Math.max(1, Math.ceil((x1 - x0) / CELL));
  const ny = Math.max(1, Math.ceil((y1 - y0) / CELL));
  const free = new Uint8Array(nx * ny);
  const trees = inp.trees ?? [];
  const reserved = (inp.reserved ?? []).filter((q) => q.length >= 3);
  let freeCells = 0;
  for (let j = 0; j < ny; j++) {
    const y = y0 + (j + 0.5) * CELL;
    // Schnittpunkte der Zeile mit dem Rand (Scanline statt Punkt-in-Polygon je Zelle)
    const xs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = zone[i], b = zone[(i + 1) % n];
      if (a.y <= y !== b.y <= y) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / CELL - 0.5));
      const i1 = Math.min(nx - 1, Math.floor((xs[k + 1] - x0) / CELL - 0.5));
      for (let i = i0; i <= i1; i++) {
        const c = { x: x0 + (i + 0.5) * CELL, y };
        if (trees.some((t) => (t.x - c.x) ** 2 + (t.y - c.y) ** 2 < t.r * t.r)) continue;
        if (reserved.some((q) => pointInPolygon(c, q))) continue;
        free[j * nx + i] = 1;
        freeCells++;
      }
    }
  }
  const raster: SiteRaster = { x0, y0, nx, ny, cell: CELL, free, freeCells };

  // Sonne (C6): 1,5 h um Mittag am 21. März (Deklination 0), Rand des Fensters ±45 min
  const lat = inp.latitude ?? DEFAULT_LATITUDE;
  const phi = (lat * Math.PI) / 180;
  const h = (11.25 * Math.PI) / 180;
  const alt = Math.asin(Math.cos(phi) * Math.cos(h));
  const az = Math.atan2(Math.sin(h), Math.sin(phi) * Math.cos(h));
  const sun: SiteSun = { latitude: lat, altitude: (alt * 180) / Math.PI, south: mul(north, -1), factor: Math.cos(az) / Math.tan(alt) };

  const has: Record<RuleNeed, boolean> = {
    street: edges.some((e) => e.kind === 'street'),
    neighbours: neighbours.count > 0,
    trigger: triggers.length > 0,
    green: false,
    dominant: dominant !== null,
  };
  const active = SITE_RULES.filter((r) => r.needs.every((x) => has[x])).map((r) => r.id);
  return { area, edges, triggers, neighbours, density, raster, sun, has, active, ms: 0, cached: false };
}

/** Kurzfassung für Prüflauf und Trace */
export function describeSiteContext(c: SiteContext): string {
  const kinds = c.edges.map((e) => (e.kind === 'street' ? `S${e.rank === 'main' ? '+' : ''}` : e.kind === 'firewall' ? 'B' : e.kind === 'neighbour' ? 'N' : 'o')).join('');
  const trig = c.triggers.map((t) => `${t.kind}${Math.round(t.angle)}°/${t.streets}`).join(' ') || '–';
  const nb = c.neighbours.meanFloors === null ? 'keine' : `${c.neighbours.count}, Ø ${c.neighbours.meanFloors} G. (${(c.neighbours.meanHeight ?? 0).toFixed(1)} m), Länge ${Math.round(c.neighbours.medianLength ?? 0)} m${c.neighbours.dominant ? `, Dominante ${Math.round(c.neighbours.dominant)} m` : ''}`;
  return `Kanten ${kinds} · Auslöser ${trig} · Nachbarn ${nb} · Dichte L ${c.density.L.toFixed(1)} → ${c.density.kind}${c.density.highPoint ? '' : ' (ohne Hochpunkt)'} · Raster ${c.raster.nx}×${c.raster.ny} (${c.raster.freeCells} frei) · Sonne ${c.sun.altitude.toFixed(0)}° ×${c.sun.factor.toFixed(2)} · Regeln ${c.active.length}/${SITE_RULES.length}`;
}
