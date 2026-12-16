/**
 * Ensemble-Suche (Dok. 121 §9, Stufen E1–E3; Umsetzung R4 nach §11.10).
 *
 * Ein Ensemble ist eine Folge von Häusern verschiedener Typologie, jedes mit einer Rolle im Grundstück (Kopf, Straßenkante,
 * Ecke, Anbau, Füllung). Die Suche ist rein geometrisch: Häuser werden neben die schon gesetzten gestellt (Körper und
 * Abstandsflächen frei, `soft` wie im Solitär), eine Strahlsuche behält je Schritt die besten Teil-Ensembles, bewertet mit Ziel,
 * Lageregeln (S1, `siteTerms`) und Freiraum/Licht (S2, `siteSpace`). Grundrisse entstehen hier nicht (E4).
 *
 * Alles in Zonenkoordinaten. Der Aufrufer setzt den Lagekontext mit `withSite`.
 */
import { add, clipPolygon, dist, distPointSegment, dot, ensureCCW, interiorAngle, mul, norm, pointInPolygon, polygonArea, polygonDistance, polygonInside, sub, type V } from './geometry.js';
import { distToPolygonBoundary, insetPolygon } from './geometry.js';
import polygonClipping from 'polygon-clipping';
import { segmentRun, type SegBlock } from './segmentation.js';
import { mitredParts } from './layout.js';
import { DEFAULT_BLOCK_PLAN_CONFIG } from './defaults.js';
import { freeIntervals, type SolitaireTree } from './solitaer.js';
import { FREE, attachedGroups, buildingGroups, mainEnclosed, siteSpace, siteTerms, spaceBound, type SiteBuilding, type SiteContext } from './siteRules.js';

/** Zeitmessung in Browser, Worker und Node; die Engine baut ohne DOM- und Node-Typen (tsconfig lib ES2022, types []) */
declare const performance: { now(): number };

export type RoleKind = 'head' | 'street' | 'corner' | 'firewall' | 'fill' | 'rand';
export interface Role {
  kind: RoleKind;
  /** Kennung (Kante bzw. Auslöser) – je Kennung höchstens ein Haus, außer Füllung */
  id: string;
  /** Richtung (Grad, 0…180) der Kante bzw. des ersten Schenkels */
  deg?: number;
  /** Bezugspunkt (Auslöser, Kantenmitte) */
  at?: V;
  /** Kante (Straße, Brandwand) */
  edge?: { a: V; b: V; half: number; normal: V };
  /** Traufhöhe des Nachbarn (Anbau) */
  height?: number;
}

export type HouseKind = 'slab' | 'point' | 'polygon' | 'L' | 'U' | 'knick' | 'stumpf';
export interface EnsembleHouse {
  role: Role;
  kind: HouseKind;
  /** Körper (Rechtecke bzw. Vieleck) */
  bars: V[][];
  /** Mittellinie (Riegel, Winkel) bzw. Mitte (Punkthaus, Vieleck) */
  points: V[];
  /** Tiefe je Körper in `bars` (nach der Orientierung, `depthFor`); Vieleck ohne */
  widths?: number[];
  area: number;
  floors: number;
  /** feste Nutzung (vorgesetztes Bürohaus im Nutzungsmix, Nutzer 16.12.2026); sonst nach der Suche vergeben */
  use?: string;
}
export interface Ensemble {
  houses: EnsembleHouse[];
  gfa: number;
  score: number;
  /** Glieder der Bewertung (Prüflauf) */
  detail: Record<string, number>;
}

export interface EnsembleInput {
  /** Zone, gegen den Uhrzeigersinn */
  zone: V[];
  site: SiteContext;
  depth: number;
  target: number;
  lo: number;
  hi: number;
  fh: { first: number; floor: number };
  /** Abstandsflächentiefe zur Wandhöhe */
  setback: (H: number) => number;
  streets: { a: V; b: V; half: number }[];
  /** Nachbarumrisse (Bezugsrichtungen der Winkel) */
  neighbours: V[][];
  /** Abstandsflächen der Nachbarhäuser in der Zone: kein neues Haus und keine seiner Abstandsflächen darf sie überdecken */
  blocked?: V[][];
  trees: SolitaireTree[];
  /** erlaubte Typologien nach Nutzerwahl (leer = alle) */
  allowed: { point: boolean; slab: boolean; L: boolean; U?: boolean };
  minKnotDeg: number;
  /** Fläche, auf der Häuser stehen dürfen, je Abstandstiefe (Zone abzüglich Rand, an Straßen bis zur Straßenmitte) */
  areaFor: (d: number, firewallFlush?: boolean) => V[] | null;
  /** Tiefe ± (m) nach der Orientierung, 0 = überall `depth`; Vorgabe DEPTH_SPREAD */
  depthSpread?: number;
  /** Kopfumrisse in den Fluchten der Spitze (aus dem Kopfpfad), schon an der eingerückten Spitze gelegen */
  headShapes?: V[][];
  /** vorgesetzte Häuser je Geschosszahl (Bürohaus mit eigener Tiefe im Nutzungsmix); null = mit dieser Geschosszahl nicht möglich */
  fixed?: (floors: number) => EnsembleHouse[] | null;
}

export interface EnsembleOptions {
  /** Strahlbreite */
  beam?: number;
  /** Kandidaten je Rolle und Zustand */
  perRole?: number;
  maxHouses?: number;
  /** so viele verschiedene fertige Ensembles zurück */
  keep?: number;
  /** keine Teilung in Baufelder (Teilsuchen) */
  noSplit?: boolean;
}

export interface EnsembleResult {
  roles: Role[];
  ensembles: Ensemble[];
  /** alle fertig bewerteten Ensembles (verschiedene Figuren, nach Bewertung); `cut` = mehr als PICK_SLACK hinter dem besten (Suchspur) */
  tried?: { e: Ensemble; cut: boolean }[];
  stats: { states: number; candidates: number; ms: number; levels: number[] };
}

const DEG = Math.PI / 180;
const norm180 = (deg: number) => ((deg % 180) + 180) % 180;
const dirOf = (deg: number): V => ({ x: Math.cos(deg * DEG), y: Math.sin(deg * DEG) });
const nrmOf = (deg: number): V => ({ x: -Math.sin(deg * DEG), y: Math.cos(deg * DEG) });

/** kürzester Riegel (m) */
const SLAB_MIN = 16;
/** Hoföffnung: ab dieser Zonenfläche (m²) braucht ein geschlossener Block eine Öffnung zur längsten Straße; Abzug ohne sie */
const COURT_OPEN_MIN = 15000;
const COURT_CLOSED_PEN = 0.012;
/** kürzester Schenkel eines Winkels (m, über das Knie hinaus gemessen bis zur Mitte) */
const LEG_MIN = 14;
/** Tiefe ± so viel (m) nach der Orientierung (`depthFor`) */
const DEPTH_SPREAD = 1;
/** längster Riegel an einer Kante (m) */
const SLAB_MAX = 60;
/** Seitenlänge des Punkthauses (m) */
const POINT_SIDE = 21;
/** Inkreisdurchmesser des Vielecks am Kopf (m) */
const HEAD_DIA = 23;
/** Abstandszuschlag zu gesetzten Häusern (m), wie WING_MARGIN */
const MARGIN = 0.5;
/** Malus je Haus ab dem fünften (§9.6, Frage 9.11.3) */
const HOUSE_MALUS = 0.03;
/** Zielverfehlung: voll gezählt, ab dieser Abweichung doppelt */
const TARGET_SOFT = 0.08;
/** Kopf nur an Spitzen bis zu diesem Innenwinkel (°) */
const HEAD_MAX_DEG = 65;
/** Ecke einer Straße: Knie eines Winkels höchstens so weit vom Auslöser (m, zusätzlich zu Rand und Tiefe) */
const CORNER_REACH = 10;
/** Gegenwinkel: Knie so weit (m) von der Ecke nach innen versuchen (spitze Ecken, schräge Nachbarkanten) */
const KNEE_SHIFTS = [0, 8, 15];
/** Riegel → Winkel: für so viele der besten fertigen Ensembles */
const WRAP_TOP = 16;
/** offener Block: Zustände je Schritt */
const BLOCK_BEAM = 3;
/** Gehrungswinkel an spitzen Ecken: Breite der Kappe (m) */
const MITER_CAP = 7;
/** offener Block: Schenkel werden beim Kürzen nicht kürzer als das (kein Stummel, E9: 18 m ab Knie + halbe Tiefe) */
const BLOCK_LEG = 26;
/** Winkel an Ecken ab diesem Innenwinkel (°); spitzere Ecken mit eingerücktem Knie */
const CORNER_MIN_DEG = 60;
/** Baufelder: Zonen ab dieser Fläche (m²) werden geteilt, Felder mindestens so lang (m), je Feld so viele Ensembles kombiniert */
const SPLIT_AREA = 9000;
const FIELD_MIN = 45;
const FIELD_KEEP = 3;
/** Endauswahl: andere Rollen dürfen so viel schlechter sein als das beste Ensemble */
const PICK_SLACK = 0.06;
/** Grundflächenzahl, um die herum die Geschosszahlen der Suche liegen */
const LEVEL_GRZ = 0.3;
/** Belegung der freien Restfläche für die Vorprüfung (Anteil, der bebaubar bleibt) */
const REST_COVER = 0.45;

// ---------------------------------------------------------------------------------------------------------------------------
// E1: Rollen

/** Rollen der Zone aus dem Lagekontext (E1), nach der Nutzerwahl der Typologien gefiltert */
export function ensembleRoles(inp: Pick<EnsembleInput, 'site' | 'allowed'> & { zone?: V[] }): Role[] {
  const { site, allowed } = inp;
  const roles: Role[] = [];
  const any = allowed.point || allowed.slab || allowed.L || !!allowed.U;
  const U = !any || !!allowed.U;
  const pt = !any || allowed.point;
  const slab = !any || allowed.slab;
  const L = !any || allowed.L;
  // Kopf: Spitze bzw. gekappte Spitze, nur wo ein Hochpunkt passt (A4)
  if (pt && site.density.highPoint)
    for (const t of site.triggers)
      if ((t.kind === 'tip' || t.kind === 'truncatedTip') && t.angle < HEAD_MAX_DEG) {
        roles.push({ kind: 'head', id: `kopf@${t.at.x.toFixed(0)},${t.at.y.toFixed(0)}`, at: t.at });
        break;
      }
  site.edges.forEach((e, i) => {
    if (e.kind === 'street' && e.length >= SLAB_MIN + 4 && (slab || L || U)) roles.push({ kind: 'street', id: `strasse${i}`, deg: e.dirDeg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: e.half, normal: e.normal } });
    if (e.kind === 'firewall' && e.length >= 8 && (slab || L)) roles.push({ kind: 'firewall', id: `anbau${i}`, deg: e.dirDeg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: 0, normal: e.normal }, height: e.neighbourHeight ?? undefined });
  });
  // Randhaus (Jury A 15.12.2026, spitze/innen-eck): Riegel oder Winkel an einer langen Nachbargrenze schließt die Mitte dorthin
  if (slab || L || U)
    site.edges.forEach((e, i) => {
      if (e.kind === 'street' || e.kind === 'firewall' || e.length < 40) return;
      roles.push({ kind: 'rand', id: `rand${i}`, deg: e.dirDeg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: 0, normal: e.normal } });
    });
  if (L) for (const t of site.triggers) if (t.kind === 'streetCorner') roles.push({ kind: 'corner', id: `ecke@${t.at.x.toFixed(0)},${t.at.y.toFixed(0)}`, at: t.at });
  // Winkel an den übrigen Ecken (Nutzer 15.12.2026: „die L-Winkel sind fast immer eine gute Typologie“): Innenwinkel 75…120°,
  // beide Kanten lang genug für einen Schenkel; Schenkel entlang beliebiger Kanten (Kennung „gegenwinkel“)
  if (L) {
    // Ecken der Zone bzw. des Baufelds (§12.12: Felder haben eigene Ecken an der Fuge)
    const ze = inp.zone ? zoneEdges(inp.zone) : site.edges;
    const n = ze.length;
    for (let i = 0; i < n; i++) {
      const prev = ze[(i - 1 + n) % n], e = ze[i];
      const at = e.a;
      if (roles.some((r) => r.kind === 'corner' && r.at && dist(r.at, at) < 2)) continue;
      const a = interiorAngle(prev.a, at, e.b);
      if (a < CORNER_MIN_DEG || a > 120 || Math.min(prev.length, e.length) < LEG_MIN + 10) continue;
      roles.push({ kind: 'corner', id: `gegenwinkel@${at.x.toFixed(0)},${at.y.toFixed(0)}`, at });
    }
  }
  // Bugbau an spitzen Ecken (30…60°), wenn eine der Kanten Straße ist
  if (L && inp.zone) {
    const z = ensureCCW(inp.zone);
    const n = z.length;
    z.forEach((p, i) => {
      const a = interiorAngle(z[(i - 1 + n) % n], p, z[(i + 1) % n]);
      if (a < 30 || a >= CORNER_MIN_DEG) return;
      const street = site.edges.some((e) => e.kind === 'street' && Math.min(dist(e.a, p), dist(e.b, p)) < 1);
      if (street) roles.push({ kind: 'corner', id: `bug@${p.x.toFixed(0)},${p.y.toFixed(0)}`, at: p });
    });
  }
  roles.push({ kind: 'fill', id: 'fuellung' });
  return roles;
}

// ---------------------------------------------------------------------------------------------------------------------------
// E2: Kandidaten neben Bestand

interface Placed {
  houses: EnsembleHouse[];
  /** Hindernisse für das nächste Haus: Körper und Abstandsflächen der gesetzten (g wird je neuem Haus gesetzt) */
  solids: V[][];
}

const H = (inp: Pick<EnsembleInput, 'fh'>, f: number) => inp.fh.first + Math.max(0, f - 1) * inp.fh.floor;

/** Rechtecke der Tiefe d vor den Kanten eines Umrisses (nach außen) */
function wallRects(q: V[], d: number): V[][] {
  const c = ensureCCW(q);
  return c.map((a, i) => {
    const b = c[(i + 1) % c.length];
    const e = sub(b, a);
    const L = Math.hypot(e.x, e.y) || 1;
    const o = { x: (e.y / L) * d, y: (-e.x / L) * d };
    return [a, b, add(b, o), add(a, o)];
  });
}

/**
 * Anbau zulässig (HBO § 6 Abs. 3 u. ä.): die Abstandsflächen zweier Wände verschiedener Häuser eines Komplexes überdecken sich nur,
 * wenn die Wände mehr als 75° zueinander stehen; Wände, vor denen (0,5 m) ein anderes Haus steht, sind innen (Brandwand)
 */
function convexHull(pts: V[]): V[] {
  const P = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const cr = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: V[] = [], up: V[] = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 1e-9) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 1e-9) up.pop(); up.push(p); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

function boxesMeet(p: V[], q: V[]): boolean {
  let ax0 = Infinity, ax1 = -Infinity, ay0 = Infinity, ay1 = -Infinity, bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
  for (const v of p) { ax0 = Math.min(ax0, v.x); ax1 = Math.max(ax1, v.x); ay0 = Math.min(ay0, v.y); ay1 = Math.max(ay1, v.y); }
  for (const v of q) { bx0 = Math.min(bx0, v.x); bx1 = Math.max(bx1, v.x); by0 = Math.min(by0, v.y); by1 = Math.max(by1, v.y); }
  return ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
}

function joinLegal(bodies: { q: V[]; d: number }[]): boolean {
  const cos75 = Math.cos((75 * Math.PI) / 180);
  const walls = bodies.flatMap((b, i) =>
    wallRects(b.q, b.d)
      .map((r) => ({ i, r, u: norm(sub(r[1], r[0])), m: add(mul(add(r[0], r[1]), 0.5), mul(norm(sub(r[3], r[0])), 0.5)) }))
      .filter((w) => !bodies.some((o, j) => j !== w.i && pointInPolygon(w.m, ensureCCW(o.q)))),
  );
  for (let a = 0; a < walls.length; a++)
    for (let b = a + 1; b < walls.length; b++) {
      const A = walls[a], B = walls[b];
      // Öffnungswinkel zwischen den Wänden = 180° − Winkel der Außennormalen; unzulässig nur bis 75° (die Wände stehen sich
      // gegenüber), eine stumpfe Hofecke (z. B. 144° im Ring) darf sich überdecken
      if (A.i === B.i || dot(A.u, B.u) > -cos75) continue;
      if (!boxesMeet(A.r, B.r)) continue;
      if (polygonArea(clipPolygon(ensureCCW(A.r), ensureCCW(B.r))) > 0.5) return false;
    }
  return true;
}

function barRect(deg: number, t: number, w: number, s0: number, s1: number): V[] {
  const d = dirOf(deg);
  const n = nrmOf(deg);
  const P = (s: number, l: number) => add(mul(d, s), mul(n, t + l));
  return [P(s0, -w / 2), P(s1, -w / 2), P(s1, w / 2), P(s0, w / 2)];
}

function lateralRange(poly: V[], deg: number): [number, number] {
  const n = nrmOf(deg);
  let a = Infinity, b = -Infinity;
  for (const p of poly) {
    const l = dot(p, n);
    a = Math.min(a, l);
    b = Math.max(b, l);
  }
  return [a, b];
}

/** Riegel der Tiefe w in Richtung deg bei den Lagen ts: je freie Strecke am Anfang, am Ende und mittig, Länge nach Bedarf */
function slabs(area: V[], soft: { q: V[]; g: number }[], trees: SolitaireTree[], deg: number, ts: number[], w: number, len: number, kind: HouseKind = 'slab'): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const d = dirOf(deg);
  const n = nrmOf(deg);
  for (const t of ts)
    for (const [s0, s1] of joined(freeIntervals({ area, soft, trees }, deg, t, w))) {
      const L = Math.min(s1 - s0, len);
      if (L < (kind === 'point' ? w - 0.5 : SLAB_MIN)) continue;
      const starts = s1 - s0 - L < 2 ? [s0] : [s0, s1 - L, (s0 + s1 - L) / 2];
      const push = (a: number, L: number) => {
        const q = barRect(deg, t, w, a, a + L);
        out.push({ kind, bars: [q], points: kind === 'point' ? [add(mul(d, a + L / 2), mul(n, t))] : [add(mul(d, a), mul(n, t)), add(mul(d, a + L), mul(n, t))], widths: [w], area: L * w });
      };
      for (const a of starts) push(a, L);
      // durchgezogen (Flucht bis an das Ende der freien Strecke, höchstens SLAB_MAX): die Geschosse der Stufe tragen den Überschuss
      if (kind === 'slab' && s1 - s0 > L + 2) {
        const F = Math.min(s1 - s0, SLAB_MAX);
        if (F >= s1 - s0 - 0.01) push(s0, F);
        else for (const a of [s0, s1 - F]) push(a, F);
      }
    }
  return out;
}

/** Lagen quer zur Richtung: gleichmäßig über die Fläche (höchstens k) */
function spread(area: V[], deg: number, w: number, k: number): number[] {
  const [t0, t1] = lateralRange(area, deg);
  const lo = t0 + w / 2 + 0.05, hi = t1 - w / 2 - 0.05;
  if (hi < lo) return [];
  const m = Math.max(1, Math.min(k, Math.floor((hi - lo) / 4) + 1));
  return Array.from({ length: m }, (_, i) => (m === 1 ? (lo + hi) / 2 : lo + ((hi - lo) * i) / (m - 1)));
}

/** Vieleck (Kopf) mit Inkreisdurchmesser dia, eine Kante parallel zu deg, auf freien Punkten nahe `near` */
function polygons(area: V[], soft: { q: V[]; g: number }[], trees: SolitaireTree[], near: V, degs: number[], dia: number): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const xs = area.map((p) => p.x), ys = area.map((p) => p.y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const step = 2;
  const pts: { c: V; dd: number }[] = [];
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let y = y0 + step / 2; y < y1; y += step) {
      const c = { x, y };
      if (!pointInPolygon(c, area)) continue;
      pts.push({ c, dd: dist(c, near) });
    }
  pts.sort((a, b) => a.dd - b.dd);
  for (const n of [5, 6, 8]) {
    const R = dia / 2 / Math.cos(Math.PI / n);
    let found = 0;
    for (const { c } of pts) {
      if (found >= 2) break;
      if (distToPolygonBoundary(c, area) < R) continue;
      if (trees.some((t) => Math.hypot(t.x - c.x, t.y - c.y) < t.r + R)) continue;
      if (soft.some(({ q, g }) => pointInPolygon(c, q) || distToPolygonBoundary(c, q) < R + g)) continue;
      for (const deg of degs) {
        const a0 = (deg - 90 - 180 / n) * DEG;
        const poly = ensureCCW(Array.from({ length: n }, (_, k) => ({ x: c.x + R * Math.cos(a0 + (2 * Math.PI * k) / n), y: c.y + R * Math.sin(a0 + (2 * Math.PI * k) / n) })));
        out.push({ kind: 'polygon', bars: [poly], points: [c], area: polygonArea(poly) });
      }
      found++;
    }
  }
  return out;
}

/**
 * Winkel aus zwei Riegeln (billig, nur freie Strecken): Schenkel A in Richtung degA bei den Lagen ts, Knie an einem Ende seiner
 * freien Strecke, Schenkel B in Richtung degB vom Knie nach innen (oder beiden Seiten). Länge nach Bedarf, je Schenkel ≥ LEG_MIN.
 */
function ells(area: V[], soft: { q: V[]; g: number }[], trees: SolitaireTree[], degA: number, ts: number[], degsB: number[], dep: (deg: number) => number, need: number, inward: V | null, kneeShifts: number[] = [0]): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const dA = dirOf(degA), nA = nrmOf(degA);
  const wA = dep(degA);
  const inp = { area, soft, trees };
  for (const degB of degsB) {
    const delta = Math.abs(norm180(degB - degA));
    const ang = Math.min(delta, 180 - delta);
    if (ang < 75) continue;
    const dB = dirOf(degB), nB = nrmOf(degB);
    // je Schenkel eigene Tiefe: A läuft über das Knie (Breite von B), B setzt an der Fassade von A an
    const wB = dep(degB);
    for (const t of ts)
      for (const [s0, s1] of joined(freeIntervals(inp, degA, t, wA))) {
        if (s1 - s0 < LEG_MIN + wB) continue;
        for (const end of [0, 1]) for (const k of kneeShifts) {
          if (s1 - s0 - k < LEG_MIN + wB) continue;
          const sK = end ? s1 - wB / 2 - k : s0 + wB / 2 + k;
          const K = add(mul(dA, sK), mul(nA, t));
          const tB = dot(K, nB), sB = dot(K, dB);
          const ivB = joined(freeIntervals(inp, degB, tB, wB)).find(([a, b]) => a <= sB - wA / 2 + 0.01 && b >= sB + wA / 2 - 0.01);
          if (!ivB) continue;
          const sides = inward ? [dot(inward, dB) >= 0 ? 1 : -1] : [1, -1];
          for (const sg of sides) {
            const availB = sg > 0 ? ivB[1] - (sB + wA / 2) : sB - wA / 2 - ivB[0];
            if (availB < LEG_MIN - wA / 2) continue;
            const availA = s1 - s0 - wB - k;
            // Bedarf: B nimmt die Hälfte (mindestens LEG_MIN), A den Rest bis SLAB_MAX
            const LB = Math.max(LEG_MIN - wA / 2, Math.min(availB, need / 2 / wB));
            const LA = Math.max(LEG_MIN, Math.min(availA, SLAB_MAX - wB, (need - LB * wB) / wA - wB));
            const a0 = end ? sK + wB / 2 - (LA + wB) : sK - wB / 2;
            const qa = barRect(degA, t, wA, a0, a0 + LA + wB);
            const b0 = sg > 0 ? sB + wA / 2 : sB - wA / 2 - LB;
            const qb = barRect(degB, tB, wB, b0, b0 + LB);
            const far = end ? add(mul(dA, a0), mul(nA, t)) : add(mul(dA, a0 + LA + wB), mul(nA, t));
            const tip = add(mul(dB, sg > 0 ? b0 + LB : b0), mul(nB, tB));
            out.push({ kind: 'L', bars: [qa, qb], points: [far, K, tip], widths: [wA, wB], area: (LA + wB) * wA + LB * wB });
          }
        }
      }
  }
  return out;
}

/**
 * Winkel mit Gehrung an einer schiefen Ecke (§12.13): beide Schenkel folgen den Kanten der bebaubaren Fläche, das Knie ist die
 * Gehrung zwischen Außenecke und innerem Schnittpunkt. Nur wo die Ecke 60…84° bzw. 96…125° hat (rechtwinklige Ecken nehmen
 * den gewöhnlichen Winkel).
 */
function miterElls(inp: EnsembleInput, at: V, area: V[], soft: { q: V[]; g: number }[], needFoot: number): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const a = ensureCCW(area);
  const n = a.length;
  let k = -1, best = Infinity;
  for (let i = 0; i < n; i++) {
    const dd = dist(a[i], at);
    if (dd < best) [best, k] = [dd, i];
  }
  if (k < 0) return [];
  const P = a[k], nx = a[(k + 1) % n], pv = a[(k - 1 + n) % n];
  const ang = interiorAngle(pv, P, nx);
  if (ang < 58 || ang > 125 || Math.abs(ang - 90) < 6) return [];
  const lenA = dist(P, nx), lenB = dist(P, pv);
  const dA = mul(sub(nx, P), 1 / lenA), dB = mul(sub(pv, P), 1 / lenB);
  // nach innen: bei CCW links der Kante P→nx, rechts der Kante P→pv
  const inA = { x: -dA.y, y: dA.x }, inB = { x: dB.y, y: -dB.x };
  const degA = norm180((Math.atan2(dA.y, dA.x) * 180) / Math.PI), degB = norm180((Math.atan2(dB.y, dB.x) * 180) / Math.PI);
  const wA = depthFor(inp, degA), wB = depthFor(inp, degB);
  // innere Ecke Q: Schnitt der inneren Fassadenlinien
  const oA = add(P, mul(inA, wA)), oB = add(P, mul(inB, wB));
  const den = dA.x * dB.y - dA.y * dB.x;
  if (Math.abs(den) < 1e-6) return [];
  const r = sub(oB, oA);
  const u = (r.x * dB.y - r.y * dB.x) / den;
  const Q = add(oA, mul(dA, u));
  const sQA = dot(sub(Q, P), dA), sQB = dot(sub(Q, P), dB);
  // spitze Ecke: Außenecke gekappt (Kappe MITER_CAP breit), die Fuge der Schenkel läuft von der Kappenmitte zur inneren Ecke
  const c = ang < 84 ? MITER_CAP / 2 / Math.sin((ang * Math.PI) / 360) : 0;
  const PA = add(P, mul(dA, c)), PB = add(P, mul(dB, c)), M = mul(add(PA, PB), 0.5);
  const legs = (LA: number, LB: number) => {
    const ea = add(P, mul(dA, LA)), eb = add(P, mul(dB, LB));
    const qa = c ? [PA, ea, add(ea, mul(inA, wA)), Q, M] : [P, ea, add(ea, mul(inA, wA)), Q];
    const qb = c ? [PB, eb, add(eb, mul(inB, wB)), Q, M] : [P, eb, add(eb, mul(inB, wB)), Q];
    return { qa, qb, area: polygonArea(qa) + polygonArea(qb) };
  };
  const ok = (q: V[]) => polygonInside(q, a, 0.1) && soft.every((o) => polygonDistance(q, o.q) >= o.g - 0.05) && !inp.trees.some((t) => pointInPolygon(t, q));
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const core = legs(Math.max(sQA, 0), Math.max(sQB, 0)).area;
  const x = Math.max(LEG_MIN, (needFoot - core) / (wA + wB));
  for (const [fa, fb] of [[1, 1], [1.4, 0.6], [0.6, 1.4]]) {
    let LA = Math.min(lenA, Math.max(sQA, 0) + Math.min(SLAB_MAX, Math.max(LEG_MIN, x * fa)));
    let LB = Math.min(lenB, Math.max(sQB, 0) + Math.min(SLAB_MAX, Math.max(LEG_MIN, x * fb)));
    for (let step = 0; step < 6; step++) {
      if (LA - sQA < LEG_MIN || LB - sQB < LEG_MIN) break;
      const g = legs(LA, LB);
      const okA = ok(g.qa), okB = ok(g.qb);
      if (okA && okB) {
        const mid = (p: V, q: V) => mul(add(p, q), 0.5);
        out.push({ kind: 'L', bars: [g.qa, g.qb], points: [mid(g.qa[1], g.qa[2]), mid(P, Q), mid(g.qb[1], g.qb[2])], widths: [wA, wB], area: g.area });
        break;
      }
      if (!okA) LA -= 5;
      if (!okB) LB -= 5;
    }
  }
  return out;
}

/**
 * Offener Block aus Winkeln (§12.14): Winkel an drei oder vier aufeinanderfolgenden Ecken der bebaubaren Fläche; zwei Winkel
 * teilen sich eine Kante je zur Hälfte, dazwischen eine Fuge aus zwei Abstandsflächen. Bei drei Ecken bleibt eine Seite offen.
 * Rechte Ecken als gewöhnlicher Winkel, schiefe mit Gehrung (spitze gekappt). Geschosse und Schenkellänge nach dem Ziel.
 */
function blockFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.L) return [];
  const out: { houses: EnsembleHouse[]; gfa: number; open?: number }[] = [];
  for (let f = inp.lo; f <= inp.hi; f++) {
    const d = inp.setback(H(inp, f));
    // bündig an Brandwände (Anbau), sonst mit Abstandsfläche
    const raw = inp.areaFor(d, true);
    if (!raw || raw.length < 3) continue;
    const a = ensureCCW(raw);
    const n = a.length;
    const isCorner = a.map((p, i) => {
      const ang = interiorAngle(a[(i - 1 + n) % n], p, a[(i + 1) % n]);
      // Dreieck (Jury 15.12.2026): auch spitzere Ecken, sonst bleibt nur eine lose Gruppe
      return ang >= (n === 3 ? 45 : CORNER_MIN_DEG) && ang <= 120 && Math.min(dist(a[(i - 1 + n) % n], p), dist(p, a[(i + 1) % n])) >= 2 * LEG_MIN;
    });
    const cs = a.map((_, i) => i).filter((i) => isCorner[i]);
    const runs: number[][] = [];
    for (const k of [3, 4, 5]) {
      if (cs.length < k) continue;
      if (cs.length === k) runs.push(cs);
      else for (let i = 0; i < cs.length; i++) runs.push(Array.from({ length: k }, (_, j) => cs[(i + j) % cs.length]));
    }
    const G = 2 * d + 1;
    // Schenkel an Straßen (Kante der Fläche parallel und nah an einer Straße)
    const onStreet = (p: V, q: V) => {
      const m = mul(add(p, q), 0.5), dg = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
      return inp.site.edges.some((e) => e.kind === 'street' && distPointSegment(m, e.a, e.b) < d + 3 && Math.abs(norm180(dg) - norm180(e.dirDeg)) % 180 < 5);
    };
    // Straßenblock (Jury 15.12.2026, lang-quer): beide Enden einer langen Straßenkante, nach hinten offen
    // Kopfecke (Streifen an der Straße, 15.12.2026): ein rechter Winkel braucht nur LEG_MIN + halbe Tiefe am kurzen Schenkel
    const isHead = a.map((p, i) => {
      const ang = interiorAngle(a[(i - 1 + n) % n], p, a[(i + 1) % n]);
      return ang >= CORNER_MIN_DEG && ang <= 120 && Math.min(dist(a[(i - 1 + n) % n], p), dist(p, a[(i + 1) % n])) >= LEG_MIN + inp.depth / 2 + 1;
    });
    for (let i = 0; i < n; i++) if (isHead[i] && isHead[(i + 1) % n] && dist(a[i], a[(i + 1) % n]) > 2 * SLAB_MAX && onStreet(a[i], a[(i + 1) % n])) runs.push([i, (i + 1) % n]);
    // kürzen: alle Schenkel gleich, oder nur die abseits der Straßen (Straßenecke bleibt fest, der Block öffnet sich nach hinten)
    for (const run of runs) for (const open of [0.75, 1]) for (const keepStreet of [false, true]) for (const mode of ['gap', 'closed', 'streets'] as const) {
      // gap: Fugen zwischen den Winkeln; closed: geschlossen; streets: nur an Straßen geschlossen, zum Nachbarn mit Fuge
      const gapW = Math.max(G, H(inp, f) + 1), midGap = mode === 'closed' ? 0 : gapW;
      const shut = (street: boolean) => mode === 'closed' || (mode === 'streets' && street);
      // geschlossen nur ab 4 G. und an mindestens zwei Straßen (Straßenblock aus zwei Ecken: an seiner einen Straße) (Jury 15.12.2026: sonst vorstädtisch bzw. offene Winkel besser)
      if (mode !== 'gap' && run.length > 2 && (f < (mode === 'streets' ? 3 : 4) || run.filter((i) => onStreet(a[i], a[(i + 1) % n])).length + (onStreet(a[(run[0] - 1 + n) % n], a[run[0]]) ? 1 : 0) < 2)) continue;
      const build = (scale: number): { houses: EnsembleHouse[]; gfa: number } | null => {
        const houses: EnsembleHouse[] = [];
        for (const i of run) {
          const P = a[i], nx = a[(i + 1) % n], pv = a[(i - 1 + n) % n];
          // Schenkel: halbe Kante (Fuge abgezogen); zur offenen Seite drei Viertel der Kante – der Block bleibt dort offen
          const inRun = (k: number) => run.includes((k + n) % n);
          // an der Brandwand ohne Fuge: die Schenkel decken sie ganz (Anbau), zwei Winkel stoßen dort aneinander
          const fw = (q: V) => inp.site.edges.some((e) => e.kind === 'firewall' && distPointSegment(mul(add(P, q), 0.5), e.a, e.b) < 0.5);
          // geteilte Kante zu kurz für zwei Schenkel mit Fuge: die Winkel stoßen in der Mitte aneinander (Gelenk)
          const leg = (len: number, shared: boolean, wall: boolean, street: boolean) =>
            // geschlossen (midGap 0): an geteilten Kanten bis 2 × SLAB_MAX + SLAB_MIN stoßen die Winkel in der Mitte aneinander
            // (darüber passt ein Mittelriegel; dazwischen bliebe eine Lücke)
            wall || (shared && (len - G) / 2 < LEG_MIN) || (shut(street) && shared && len / 2 < SLAB_MAX + SLAB_MIN / 2) || (!shared && open * len - G / 2 < LEG_MIN + inp.depth / 2) ? (shared ? len / 2 : len) : Math.max(Math.min(BLOCK_LEG, shared ? (len - G) / 2 : open * len - G / 2), Math.min(SLAB_MAX, shared ? (len - G) / 2 : open * len - G / 2) * (keepStreet && street ? 1 : scale));
          const h = cornerFigure(inp, P, nx, pv, leg(dist(P, nx), inRun(i + 1), fw(nx), onStreet(P, nx)), leg(dist(P, pv), inRun(i - 1), fw(pv), onStreet(P, pv)));
          if (!h) return null;
          const Z = inp.zone.reduce((m, z) => (dist(z, P) < dist(m, P) ? z : m));
          houses.push({ ...h, role: { kind: 'corner', id: `block@${Z.x.toFixed(0)},${Z.y.toFixed(0)}`, at: Z }, floors: f });
          // Blockrand an langen Kanten (Jury 15.12.2026, „groß“): zwischen den Winkeln ein Riegel mit Fugen, statt einer Lücke
          if (inRun(i + 1) && !fw(nx)) {
            const len = dist(P, nx);
            // Fuge zu den Winkeln bleibt mindestens midGap; der Riegel schrumpft mit den Schenkeln
            const lg = leg(len, true, false, onStreet(P, nx));
            // geschlossen (midGap 0): der Riegel füllt die Lücke ganz, sonst schrumpft er mit
            const m = shut(onStreet(P, nx)) ? len - 2 * lg : (len - 2 * lg - 2 * gapW) * scale;
            if (m >= SLAB_MIN) {
              const u = mul(sub(nx, P), 1 / len), inw = { x: -u.y, y: u.x };
              const deg = norm180((Math.atan2(u.y, u.x) * 180) / Math.PI), w = depthFor(inp, deg);
              const a0 = add(P, mul(u, (len - m) / 2)), a1 = add(P, mul(u, (len + m) / 2));
              const q = [a0, a1, add(a1, mul(inw, w)), add(a0, mul(inw, w))];
              const street = onStreet(P, nx);
              const M = mul(add(P, nx), 0.5);
              houses.push({ kind: 'slab', bars: [q], points: [add(a0, mul(inw, w / 2)), add(a1, mul(inw, w / 2))], widths: [w], area: polygonArea(q), role: street ? { kind: 'street', id: `blockrand@${M.x.toFixed(0)},${M.y.toFixed(0)}`, deg, at: M } : { kind: 'fill', id: `blockrand@${M.x.toFixed(0)},${M.y.toFixed(0)}` }, floors: f });
            }
          }
        }
        if (!houses.every((h) => h.bars.every((q) => polygonInside(q, a, 0.1) && !inp.trees.some((t) => pointInPolygon(t, q))))) return null;
        return { houses, gfa: houses.reduce((t, h) => t + h.area * f, 0) };
      };
      const full = build(1);
      // geschlossener Block unter dem Ziel: die Häuser an der Straße ein Geschoss höher, wenn das näher ans Ziel führt
      // (Kante städtisch, Hof bleibt hell)
      if (full && mode !== 'gap' && full.gfa < inp.target && f < inp.hi) {
        const atStreet = (h: EnsembleHouse) => h.bars.some((q) => q.some((p, k) => onStreet(p, q[(k + 1) % q.length])));
        // gierig: je Schritt das Straßenhaus, dessen Aufstockung dem Ziel am nächsten kommt
        const houses = full.houses.map((h) => ({ ...h }));
        let gfa = full.gfa;
        for (;;) {
          let bi = -1;
          for (let i = 0; i < houses.length; i++)
            if (houses[i].floors === f && atStreet(houses[i]) && Math.abs(gfa + houses[i].area - inp.target) < Math.abs(gfa - inp.target) && (bi < 0 || Math.abs(gfa + houses[i].area - inp.target) < Math.abs(gfa + houses[bi].area - inp.target))) bi = i;
          if (bi < 0) break;
          houses[bi].floors = f + 1;
          gfa += houses[bi].area;
        }
        if (Math.abs(gfa - inp.target) <= inp.target * TARGET_SOFT && Math.abs(gfa - inp.target) < inp.target - full.gfa) {
          out.push({ houses, gfa, open: open + (mode === 'closed' ? 200 : 400) });
          continue;
        }
      }
      if (!full || full.gfa < inp.target * (1 - TARGET_SOFT)) continue;
      if (full.gfa <= inp.target * 1.01) { if (!keepStreet) out.push({ ...full, open: open + (mode === 'gap' ? 0 : mode === 'closed' ? 100 : 300) }); continue; }
      // zu viel Fläche: Schenkel kürzen, bis das Ziel getroffen ist
      let lo = 0.3, hi = 1, got: { houses: EnsembleHouse[]; gfa: number } | null = null;
      for (let it = 0; it < 7; it++) {
        const m = (lo + hi) / 2;
        const x = build(m);
        if (!x) { lo = m; continue; }
        got = x;
        if (x.gfa > inp.target) hi = m;
        else lo = m;
      }
      if (got && (mode === 'gap' || Math.abs(got.gfa - inp.target) <= inp.target * TARGET_SOFT)) out.push({ ...got, open: open + (keepStreet ? 10 : 0) + (mode === 'gap' ? 0 : mode === 'closed' ? 100 : 300) });
    }
  }
  // je Satz von Ecken nur die Geschosszahl, die dem Ziel am nächsten kommt
  const best = new Map<string, { houses: EnsembleHouse[]; gfa: number }>();
  for (const o of out) {
    const k = o.houses.map((h) => h.role.id).join('|') + '/' + o.open;
    const cur = best.get(k);
    if (!cur || Math.abs(o.gfa - inp.target) < Math.abs(cur.gfa - inp.target)) best.set(k, o);
  }
  return [...best.values()].map(({ houses, gfa }) => ({ houses, gfa }));
}

/** Bugbau an der Spitze `at`: Gehrungswinkel an der nächsten Ecke der bebaubaren Fläche, Schenkel nach Bedarf */
function bowFigures(inp: EnsembleInput, at: V, area: V[], soft: { q: V[]; g: number }[], needFoot: number): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const a = ensureCCW(area);
  const n = a.length;
  let k = 0;
  for (let i = 1; i < n; i++) if (dist(a[i], at) < dist(a[k], at)) k = i;
  const P = a[k], nx = a[(k + 1) % n], pv = a[(k - 1 + n) % n];
  const ang = interiorAngle(pv, P, nx);
  if (ang < 30 || ang > 84) return [];
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const ok = (q: V[]) => polygonInside(q, a, 0.1) && soft.every((o) => polygonDistance(q, o.q) >= o.g - 0.05) && !inp.trees.some((t) => pointInPolygon(t, q));
  for (const [fa, fb] of [[1, 1], [1.4, 0.7], [0.7, 1.4]]) {
    // Schenkellänge so, dass die Grundfläche etwa dem Bedarf entspricht (Tiefe ≈ depth)
    let L = Math.max(2 * LEG_MIN, needFoot / (2 * inp.depth));
    for (let step = 0; step < 6; step++) {
      const LA = Math.min(dist(P, nx), L * fa), LB = Math.min(dist(P, pv), L * fb);
      const h = cornerFigure(inp, P, nx, pv, LA, LB);
      if (h && h.bars.every(ok)) { out.push(h); break; }
      L *= 0.85;
    }
  }
  return out;
}

/**
 * Blockschluss (Jury 15.12.2026, §12.17): Straße zwischen zwei Brandwänden – Rücken an der Straße von Wand zu Wand, Flügel an
 * beiden Brandwänden nach hinten; Flügellänge und Geschosse nach dem Ziel.
 */
function closureFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.U) return [];
  const wall = (p: V) => inp.site.edges.some((e) => e.kind === 'firewall' && Math.min(dist(e.a, p), dist(e.b, p)) < 1);
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  for (const e of inp.site.edges) {
    if (e.kind !== 'street' || !wall(e.a) || !wall(e.b)) continue;
    for (let f = inp.lo; f <= inp.hi; f++) {
      const raw = inp.areaFor(inp.setback(H(inp, f)), true);
      if (!raw || raw.length < 3) continue;
      const a = ensureCCW(raw);
      const deg = e.dirDeg;
      const dA = dirOf(deg), nA = nrmOf(deg);
      const [t0, t1] = lateralRange(a, deg);
      const eT = dot(e.a, nA);
      const inward = Math.abs(eT - t0) < Math.abs(eT - t1) ? 1 : -1;
      const tEdge = inward > 0 ? t0 : t1;
      const wA = depthFor(inp, deg), wB = depthFor(inp, norm180(deg + 90));
      const ss = a.map((p) => dot(p, dA));
      const s0 = Math.min(...ss) + 0.05, s1 = Math.max(...ss) - 0.05;
      const back = barRect(deg, tEdge + (inward * wA) / 2 + inward * 0.05, wA, s0, s1);
      const wing = (LB: number, left: boolean) => {
        const sa = left ? s0 : s1 - wB;
        const P = (sv: number, tv: number) => add(mul(dA, sv), mul(nA, tv));
        const ta = tEdge + inward * (wA + 0.05), tb = ta + inward * LB;
        return [P(sa, ta), P(sa + wB, ta), P(sa + wB, tb), P(sa, tb)];
      };
      const mid = (p: V, q: V) => mul(add(p, q), 0.5);
      const role = { kind: 'street' as const, id: `blockschluss${inp.site.edges.indexOf(e)}`, deg, at: mid(e.a, e.b), edge: { a: e.a, b: e.b, half: e.half, normal: e.normal } };
      // Baulücke (15.12.2026): zu schmal für zwei Flügel mit Hof dazwischen – Vorderhaus von Wand zu Wand, ein Seitenflügel
      // an einer Brandwand (Hof zur anderen), oder das Vorderhaus allein
      if (s1 - s0 - 2 * wB < 2 * inp.setback(H(inp, f))) {
        const W = s1 - s0;
        if (Math.abs(W * wA * f - inp.target) <= inp.target * TARGET_SOFT && polygonInside(back, a, 0.2))
          out.push({ houses: [{ kind: 'slab', bars: [back], points: [mid(back[0], back[3]), mid(back[1], back[2])], widths: [wA], area: W * wA, role, floors: f }], gfa: W * wA * f });
        const LB1 = Math.min((inp.target / f - W * wA) / wB, t1 - t0 - wA - 0.2);
        if (LB1 >= LEG_MIN && W - wB >= 2 * inp.setback(H(inp, f)) / 2)
          for (const left of [true, false]) {
            const wq = wing(LB1, left);
            if (!polygonInside(wq, a, 0.2) || !polygonInside(back, a, 0.2)) continue;
            const g1 = (W * wA + LB1 * wB) * f;
            if (Math.abs(g1 - inp.target) > inp.target * TARGET_SOFT) continue;
            const pts = left ? [mid(wq[2], wq[3]), mid(back[0], back[3]), mid(back[1], back[2])] : [mid(back[0], back[3]), mid(back[1], back[2]), mid(wq[2], wq[3])];
            out.push({ houses: [{ kind: 'L', bars: left ? [wq, back] : [back, wq], points: pts, widths: left ? [wB, wA] : [wA, wB], area: g1 / f, role, floors: f }], gfa: g1 });
          }
        continue;
      }
      const gfaOf = (LB: number) => ((s1 - s0) * wA + 2 * LB * wB) * f;
      let LB = (inp.target / f - (s1 - s0) * wA) / (2 * wB);
      const maxLB = t1 - t0 - wA - 0.2;
      LB = Math.min(LB, maxLB);
      if (LB < LEG_MIN) continue;
      const bars = [back, wing(LB, true), wing(LB, false)];
      if (!bars.every((q) => polygonInside(q, a, 0.2))) continue;
      const gfa = gfaOf(LB);
      if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
      const pts = [mid(bars[1][2], bars[1][3]), mid(back[0], back[3]), mid(back[1], back[2]), mid(bars[2][2], bars[2][3])];
      const h: EnsembleHouse = { kind: 'U', bars, points: pts, widths: [wA, wB, wB], area: gfa / f, role, floors: f };
      out.push({ houses: [h], gfa });
    }
  }
  return out;
}

/**
 * Hofhausfolge und Kamm (Jury 15.12.2026, §12.18), je Straße:
 * – tief: Vorderhaus an der Straße über die ganze Breite, dahinter Querzeilen im Abstand zweier Abstandsflächen (Höfe in die Tiefe);
 * – lang: Straßenriegel, daran nach hinten Flügel im Takt (Kamm), Höfe zwischen den Flügeln.
 * Geschosse und Anzahl bzw. Flügellänge nach dem Ziel; die Teile sind eigene Häuser (Riegel), am Kamm stoßen sie an.
 */
/**
 * Kopf mit Armen (15.12.2026, Darmstadt): der Hochpunkt an der Spitze ist das Gelenk, an beiden Straßen der Spitze schließt
 * ein Arm an seine Stirn an (Brandwand) und läuft die Flucht entlang; Armlängen nach dem Ziel, der Rest bleibt Freiraum.
 */
function headArmFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const head = ensembleRoles({ ...inp, zone: inp.zone }).find((r) => r.kind === 'head');
  if (!head || !inp.headShapes?.length) return out;
  const fH = inp.hi;
  for (const q of inp.headShapes) {
    const hArea = polygonArea(q);
    for (let f = inp.lo; f <= Math.max(inp.lo, inp.hi - 1); f++) {
      const raw = inp.areaFor(inp.setback(H(inp, f)), true);
      if (!raw || raw.length < 3) continue;
      const a = ensureCCW(raw);
      if (!q.every((p) => pointInPolygon(p, a) || distToPolygonBoundary(p, a) < 0.3)) continue;
      // Arme: je Straße an der Spitze ein Riegel in der Flucht, vom Kopf weg
      const arms: { deg: number; t: number; w: number; s0: number; dir: number; max: number; id: number; ea: number; eb: number; fb: number }[] = [];
      for (const [ei, e] of inp.site.edges.entries()) {
        if (e.kind !== 'street' || dist(e.a, head.at!) + dist(e.b, head.at!) > e.length + 60) continue;
        const deg = e.dirDeg, w = depthFor(inp, deg), dA = dirOf(deg), nA = nrmOf(deg);
        const [t0, t1] = lateralRange(a, deg);
        const eT = dot(e.a, nA);
        const t = Math.abs(eT - t0) < Math.abs(eT - t1) ? t0 + w / 2 + 0.05 : t1 - w / 2 - 0.05;
        // Stirn des Kopfs im Band des Arms
        const band = barRect(deg, t, w, -1e4, 1e4);
        const cut = clipPolygon(ensureCCW(q), ensureCCW(band));
        if (cut.length < 3) continue;
        const ss = a.map((p) => dot(p, dA)), cs = cut.map((p) => dot(p, dA));
        const sTip = dot(head.at!, dA), mid = (Math.min(...ss) + Math.max(...ss)) / 2;
        const dir = sTip > mid ? -1 : 1;
        // Stirn bündig an der Kopfkante (kein Schlitz): die Kante des Kopfs, auf die die Mittellinie des Arms trifft, als Gerade
        // verlängert; beide Längsseiten enden auf ihr
        const fb = dir < 0 ? Math.min(...cs) : Math.max(...cs);
        let ea = fb, eb = fb;
        {
          let bestS = dir < 0 ? Infinity : -Infinity, edge: [V, V] | null = null;
          for (let k = 0; k < q.length; k++) {
            const u = q[k], v = q[(k + 1) % q.length];
            const tu = dot(u, nA) - t, tv = dot(v, nA) - t;
            if ((tu > 0) === (tv > 0) || tu === tv) continue;
            const x = tu / (tu - tv);
            const sv = dot(u, dA) + x * (dot(v, dA) - dot(u, dA));
            if (dir < 0 ? sv < bestS : sv > bestS) { bestS = sv; edge = [u, v]; }
          }
          if (edge) {
            const [u, v] = edge;
            const at = (tl: number) => {
              const tu = dot(u, nA), tv = dot(v, nA);
              if (Math.abs(tv - tu) < 1e-6) return null;
              const x = (tl - tu) / (tv - tu);
              return dot(u, dA) + x * (dot(v, dA) - dot(u, dA));
            };
            const xa = at(t - w / 2), xb = at(t + w / 2);
            // nur mäßig schräge Kanten (Versatz der Ecken ≤ Haustiefe)
            if (xa !== null && xb !== null && Math.abs(xa - xb) <= w) { ea = xa; eb = xb; }
          }
        }
        const s0 = dir < 0 ? Math.min(ea, eb) : Math.max(ea, eb);
        const max = dir < 0 ? s0 - Math.min(...ss) - 0.1 : Math.max(...ss) - s0 - 0.1;
        if (max >= SLAB_MIN) arms.push({ deg, t, w, s0, dir, max, id: ei, ea, eb, fb });
      }
      // die kurze Straße zwischen zwei Armen fasst der Kopf selbst: die zwei längsten Arme
      arms.sort((m, n) => n.max - m.max).splice(2);
      if (arms.length !== 2) continue;
      const need = (inp.target - hArea * fH) / f;
      // spitzer Winkel zwischen den Armen (Wände ≤ 75°, HBO § 6 Abs. 3): ihre Abstandsflächen überdeckten sich im Keil vor dem Kopf –
      // dann baut nur ein Arm an, der andere steht frei, so weit vom Kopf und vom ersten Arm, dass sich die Flächen nicht treffen
      const acute = Math.abs(Math.cos(((arms[0].deg - arms[1].deg) * Math.PI) / 180)) > Math.cos((75 * Math.PI) / 180);
      const d = inp.setback(H(inp, f)), dH = inp.setback(H(inp, fH));
      // Anbau mit gerader Stirn (rechteckig wie im Generator): der Kopf wächst bis an die Stirn und an der inneren Ecke ein Stück
      // rechtwinklig vom Arm weg (Innenecke 90°, HBO § 6 Abs. 3) – je Anbau die kleinste Erweiterung, die zulässig ist
      const ca = a.reduce((s0, p) => add(s0, mul(p, 1 / a.length)), { x: 0, y: 0 });
      const joint = (attached: number[], kx: number): V[] => {
        const pts: V[] = [...q];
        for (const k of attached) {
          const m = arms[k], dA = dirOf(m.deg), nA = nrmOf(m.deg);
          const P = (sv: number, tv: number) => add(mul(dA, sv), mul(nA, tv));
          const ta = m.t - m.w / 2, tb = m.t + m.w / 2;
          const inner = Math.abs(dot(ca, nA) - ta) < Math.abs(dot(ca, nA) - tb) ? ta : tb;
          const outer = inner === ta ? tb : ta;
          pts.push(P(m.fb, outer), P(m.fb, inner), P(m.fb, inner + Math.sign(inner - outer) * kx));
        }
        return ensureCCW(convexHull(pts));
      };
      for (const freeK of acute ? [1, 0] : [-1]) {
      // die kleinste zulässige Erweiterung des Kopfs genügt
      const found = out.length;
      for (const kx of [0, 3, 6, 9]) {
      if (out.length > found) break;
      for (const r of [0.5, 0.35, 0.65]) {
        const attached = freeK === -1 ? [0, 1] : [1 - freeK];
        let q2 = joint(attached, kx);
        const hA2 = polygonArea(q2);
        if (hA2 > 1.5 * hArea || !q2.every((p) => pointInPolygon(p, a) || distToPolygonBoundary(p, a) < 0.3)) continue;
        const needA = (inp.target - hA2 * fH) / f;
        let L = [needA * r / arms[0].w, needA * (1 - r) / arms[1].w];
        if (L.some((l, k) => l < SLAB_MIN || l > arms[k].max)) continue;
        let shift = 0;
        const mk = (L: number[]) =>
          arms.map((m, k) => {
            const dA = dirOf(m.deg), nA = nrmOf(m.deg);
            const P = (sv: number, tv: number) => add(mul(dA, sv), mul(nA, tv));
            const free = k === freeK;
            const s0 = free ? m.s0 + m.dir * shift : m.fb;
            const ea = s0, eb = s0;
            const far = s0 + m.dir * L[k];
            const ta = m.t - m.w / 2, tb = m.t + m.w / 2;
            // Stirn am Kopf (ea, eb), gerades Ende draußen; gegen den Uhrzeigersinn geordnet wie barRect
            return m.dir < 0 ? [P(far, ta), P(ea, ta), P(eb, tb), P(far, tb)] : [P(ea, ta), P(far, ta), P(far, tb), P(eb, tb)];
          });
        // schräge Stirn: Fläche weicht vom Rechteck ab – Längen einmal nachführen
        let bars = mk(L);
        const over = (bars.reduce((t, b) => t + polygonArea(b), 0) - needA) / (arms[0].w * r + arms[1].w * (1 - r));
        L = [L[0] - over * r, L[1] - over * (1 - r)];
        if (L.some((l) => l < SLAB_MIN)) continue;
        bars = mk(L);
        if (freeK >= 0) {
          // frei: so weit vom Kopf (und vom angebauten Arm), dass sich die Abstandsflächen nicht treffen
          const room = arms[freeK].max - L[freeK];
          // 1 m Spielraum: der Generator teilt die Arme in Abschnitte und hält ihre Länge nicht auf den Meter genau
          const clear = () => polygonDistance(bars[freeK], q2) >= d + dH + 1 && polygonDistance(bars[freeK], bars[1 - freeK]) >= 2 * d + 1;
          while (shift <= room && !clear()) {
            shift += 1;
            bars = mk(L);
          }
          if (shift > room) continue;
        }
        // angebaute Arme: die Ecke an der Fuge nicht spitz (Abstandsflächen im Komplex)
        // die Hülle kann über die Ecke eines Arms greifen: Arme abziehen (größtes Stück)
        if (attached.some((k) => polygonArea(clipPolygon(ensureCCW(bars[k]), q2)) > 0.3)) {
          const ring = (pp: V[]) => [...pp.map((v) => [v.x, v.y] as [number, number]), [pp[0].x, pp[0].y] as [number, number]];
          const res = polygonClipping.difference([ring(q2)], ...attached.map((k) => [ring(ensureCCW(bars[k]))]));
          const g = res.map((pg) => pg[0].slice(0, -1).map(([x, y]) => ({ x, y }))).sort((u, v) => polygonArea(v) - polygonArea(u))[0];
          if (!g || g.length < 3) continue;
          q2 = ensureCCW(g);
        }
        if (!bars.every((b) => polygonInside(b, a, 0.2)) || polygonDistance(bars[0], bars[1]) < 1 || bars.some((b) => polygonArea(clipPolygon(ensureCCW(b), ensureCCW(q2))) > 1)) continue;
        if (bars.some((b) => inp.trees.some((tr) => pointInPolygon(tr, b)))) continue;
        if (!joinLegal([{ q: q2, d: dH }, ...bars.filter((_, k) => k !== freeK).map((b) => ({ q: b, d }))])) continue;
        const c = q2.reduce((s0, p) => add(s0, mul(p, 1 / q2.length)), { x: 0, y: 0 });
        const houses: EnsembleHouse[] = [{ kind: 'polygon', bars: [q2], points: [c], area: hA2, role: head, floors: fH }];
        bars.forEach((b, k) => {
          const m = arms[k];
          const e = inp.site.edges[m.id];
          houses.push({ kind: 'slab', bars: [b], points: [mul(add(b[0], b[3]), 0.5), mul(add(b[1], b[2]), 0.5)], widths: [m.w], area: polygonArea(b), role: { kind: 'street', id: `strasse${m.id}`, deg: m.deg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: e.half, normal: e.normal } }, floors: f });
        });
        const gfa = houses.reduce((t, h) => t + h.area * h.floors, 0);
        if (Math.abs(gfa - inp.target) <= inp.target * TARGET_SOFT) out.push({ houses, gfa });
      }
      }
      }
    }
  }
  return out;
}

/**
 * Rundling (15.12.2026, Rundgrundstück): eine Fläche ohne Ecken (alle Innenwinkel über 120°) trägt keinen Winkel. Der Ring
 * folgt ihrer Kontur – je Kante ein auf Gehrung geschnittenes Trapez –, zwei bis vier Fugen (weggelassene Kanten) teilen ihn
 * in gebogene Häuser um einen runden Hof. Die Fugen liegen abseits der Straße.
 */
function ringFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.L && !inp.allowed.U) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  // Vorprüfung an der Zone (billig): eine Ecke ≤ 120° zwischen zwei Kanten über 8 m – dann trägt die Fläche Winkel, kein Ring
  // Ausnahme (Halbrund, 15.12.2026): Ecken über 75° am Ende einer Straßenkante – der Ring knickt dort wie ein Winkel (Innenecke > 75°)
  const z = ensureCCW(inp.zone), zn = z.length;
  const zStreet = (p: V, q: V) => inp.site.edges.some((e) => e.kind === 'street' && distPointSegment(mul(add(p, q), 0.5), e.a, e.b) < 1);
  const zOk = (i: number) => {
    const p = z[i], pr = z[(i - 1 + zn) % zn], nx = z[(i + 1) % zn];
    const ang = interiorAngle(pr, p, nx);
    return ang > 120 || dist(p, nx) <= 8 || dist(p, pr) <= 8 || (ang > 75 && (zStreet(pr, p) || zStreet(p, nx))) || (ang > 35 && ang <= 75);
  };
  // Drei- und Vierecke nur mit spitzen Ecken (offener Ring, Jury 15.12.2026) – sonst tragen sie Winkel
  const zAcute = z.some((p, i) => interiorAngle(z[(i - 1 + zn) % zn], p, z[(i + 1) % zn]) <= 75);
  if ((zn < 5 && !zAcute) || zn < 3 || !z.every((_, i) => zOk(i))) return out;
  for (let f = inp.lo; f <= inp.hi; f++) for (const dec of [0, 1, 2]) {
    const d = inp.setback(H(inp, f));
    const raw = inp.areaFor(d, false);
    if (!raw || raw.length < 3) continue;
    // kurze Kanten (< 8 m, z. B. am Straßenende) zusammenlegen: sonst ein schmaler Keil im Ring
    let a = ensureCCW(raw);
    for (let guard = 0; guard < 20 && a.length > Math.min(5, raw.length); guard++) {
      const m = a.length;
      const k = a.findIndex((p, i) => dist(p, a[(i + 1) % m]) < 8);
      if (k < 0) break;
      a.splice((k + 1) % m, 1);
    }
    // runde Flächen (viele flache Ecken ≥ 130°): wahlweise jede zweite Ecke – ein Ring mit halb so vielen, doppelt so langen
    // Seiten und Ecken um 108°, den die Segmentierung mit Knoten teilen kann (zwischen 144°-Knicken von 14 m nicht, 15.12.2026)
    if (dec) {
      const m = a.length;
      const flat = (j: number, arr: V[]) => interiorAngle(arr[(j - 1 + arr.length) % arr.length], arr[j], arr[(j + 1) % arr.length]) >= 130;
      if (m < 6 || (dec === 2 && (m < 8 || !a.every((_, j) => flat(j, a))))) continue;
      if (dec === 2) a = a.filter((_, j) => j % 2 === 0);
      else {
        // oder nur kurze Seiten (< 18 m) wegschneiden: der Endpunkt mit dem stumpferen Winkel entfällt (Sehne, bleibt in der Fläche)
        let cut = false;
        for (let guard = 0; guard < 6 && a.length > 5; guard++) {
          const q = a.length;
          // nur Seiten auf einem Bogen (beide Ecken flach ≥ 130°)
          // entfernbar: eine Bogenecke, deren Nachbarn ebenfalls auf dem Bogen liegen (die Ecken am Bogenende bleiben, wie sie sind)
          const angAt = (j: number) => interiorAngle(a[(j - 1 + q) % q], a[j], a[(j + 1) % q]);
          const free = (j: number) => flat(j, a) && flat((j - 1 + q) % q, a) && flat((j + 1) % q, a);
          const k = a.findIndex((p, j) => dist(p, a[(j + 1) % q]) < 18 && (free(j) || free((j + 1) % q)));
          if (k < 0) break;
          const k1 = (k + 1) % q;
          a.splice(free(k) && (!free(k1) || angAt(k) > angAt(k1)) ? k : k1, 1);
          cut = true;
        }
        if (!cut) continue;
      }
    }
 // spitze Ecken (35–75°) abfasen: die Fase wird eine Pflichtfuge – der Ring bleibt dort offen, an stumpfen Ecken angebaut
    const chamfer = new Set<V>();
    const faseEnd = new Map<V, V>();
    for (let guard = 0; guard < 6; guard++) {
      const m = a.length;
      const k = a.findIndex((p, j) => {
        const g = interiorAngle(a[(j - 1 + m) % m], p, a[(j + 1) % m]);
        return g > 35 && g <= 75 && !chamfer.has(p);
      });
      if (k < 0) break;
      const P = a[k], A = a[(k - 1 + m) % m], B = a[(k + 1) % m];
      const g = interiorAngle(A, P, B);
      // Fase so, dass die innere Kante (nach Einzug w) mindestens zwei Abstandsflächen breit ist
      const c = (2 * d + 2 * inp.depth / Math.tan(((180 - (180 - g) / 2) * DEG) / 2)) / (2 * Math.sin((g * DEG) / 2)) + 2;
      if (c > dist(P, A) / 2 || c > dist(P, B) / 2) { chamfer.add(P); continue; }
      const p0 = add(P, mul(norm(sub(A, P)), c)), p1 = add(P, mul(norm(sub(B, P)), c));
      a.splice(k, 1, p0, p1);
      chamfer.add(p0);
      chamfer.add(p1);
      faseEnd.set(p0, p1);
    }
    let n = a.length;
    const fase = (k: number) => faseEnd.get(a[k]) === a[(k + 1) % n];
    const street = (k: number) => inp.site.edges.some((e) => e.kind === 'street' && distPointSegment(mul(add(a[k], a[(k + 1) % n]), 0.5), e.a, e.b) < d + 3);
    if (a.some((p, i) => {
      const ang = interiorAngle(a[(i - 1 + n) % n], p, a[(i + 1) % n]);
      return ang <= 75 || (ang <= 120 && !dec && !street(i) && !street((i - 1 + n) % n) && n >= 5 && !zAcute);
    })) continue;
    const w = inp.depth;
    let inner = insetPolygon(a, w);
    // eine Kante, die beim Einzug verschwindet (kurz neben einer Ecke), mit der nächsten zusammenlegen – dann neu einziehen
    for (let guard = 0; guard < 4 && inner && inner.polygon.length < a.length && a.length > 5; guard++) {
      const m = a.length;
      const lost = Array.from({ length: m }, (_, i) => i).find((i) => !inner!.edgeSource.includes(i));
      if (lost === undefined) break;
      // den stumpferen Endpunkt entfernen (die spitze Ecke bleibt)
      const angAt = (i: number) => interiorAngle(a[(i - 1 + m) % m], a[i], a[(i + 1) % m]);
      a.splice(angAt(lost) > angAt((lost + 1) % m) ? lost : (lost + 1) % m, 1);
      inner = insetPolygon(a, w);
    }
    n = a.length;
    // Ecken ≤ 75° (Halbrund an der Straße): dort eine Pflichtfuge an der Kante abseits der Straße, sonst wäre die Innenecke spitz
    const angs = a.map((p, i) => interiorAngle(a[(i - 1 + n) % n], p, a[(i + 1) % n]));
    if (angs.some((g) => g <= 50)) continue;
    if (!inner || inner.polygon.length !== a.length || inner.edgeSource.some((e, i) => e !== i)) continue;
    const b = inner.polygon;
    // Hof: Abstand der gegenüberliegenden Fassaden ≥ 2 × Abstandsfläche
    if (Math.sqrt(polygonArea(b) / Math.PI) * 2 < 2 * d) continue;
    const quad = (k: number) => [a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]];
    const forced = [...angs.map((g, i) => (g > 75 ? -1 : street((i - 1 + n) % n) ? i : (i - 1 + n) % n)).filter((k) => k >= 0), ...a.map((_, k) => (fase(k) ? k : -1)).filter((k) => k >= 0)];
    if (forced.some((k) => street(k) && !fase(k))) continue;
    // eine Fuge (Freiraumjury B, R10: rund nur 26 % gefasst): der Ring schließt sich bis auf die Fuge, der Zugang läuft durchs EG
    for (const gaps of (forced.length === 1 && chamfer.size) || !forced.length ? [1, 2, 3, 4] : [2, 3, 4]) {
      if (n < gaps * 2 + 1 - (chamfer.size ? gaps : 0) || forced.length > gaps) continue;
      for (let off = 0; off < (forced.length ? 1 : n); off++) {
        const drop = new Set(forced.length ? forced : Array.from({ length: gaps }, (_, g) => (off + Math.round((g * n) / gaps)) % n));
        // zusätzliche Fugen gleichmäßig zwischen den Pflichtfugen (die längsten Abschnitte zuerst)
        for (let guard = 0; forced.length && drop.size < gaps && guard < n; guard++) {
          const ks = [...drop].sort((x, y) => x - y);
          let best = -1, len = 0;
          ks.forEach((k, j) => {
            const nx = j + 1 < ks.length ? ks[j + 1] : ks[0] + n;
            if (nx - k > len) { len = nx - k; best = (k + Math.floor((nx - k) / 2)) % n; }
          });
          if (best < 0 || len < 3 || street(best) || street((best + 1) % n) || street((best - 1 + n) % n)) break;
          drop.add(best);
        }
        if (forced.length && drop.size !== gaps) continue;
        if ([...drop].some((k) => !forced.includes(k) && (street(k) || street((k + 1) % n) || street((k - 1 + n) % n)))) continue;
        // Fuge = weggelassene Kante, mindestens so breit wie die Abstandsfläche beider Häuser
        if ([...drop].some((k) => dist(b[k], b[(k + 1) % n]) < 2 * d)) continue;
        const houses: EnsembleHouse[] = [];
        let k = (Math.max(...drop) + 1) % n;
        for (let g = 0; g < gaps; g++) {
          const ks: number[] = [];
          while (!drop.has(k)) { ks.push(k); k = (k + 1) % n; }
          k = (k + 1) % n;
          if (!ks.length) continue;
          // an den Fugen rechtwinklig abgeschnitten (kein schräger Giebel), im Ring bleibt die Gehrung
          const outward = (k: number) => {
            const e = sub(a[(k + 1) % n], a[k]), L = Math.hypot(e.x, e.y) || 1;
            return { x: (e.y / L) * w, y: (-e.x / L) * w };
          };
          const k0 = ks[0], k1 = ks[ks.length - 1];
          // nur an stumpfen Ecken; an spitzen (Halbrund an der Straße) bliebe vom Haus zu wenig – dort die schräge Stirn
          const s0 = angs[k0] > 90 ? add(b[k0], outward(k0)) : a[k0];
          const s1 = angs[(k1 + 1) % n] > 90 ? add(b[(k1 + 1) % n], outward(k1)) : a[(k1 + 1) % n];
          const bars = ks.map((k) => {
            const q = quad(k);
            if (k === k0) q[0] = s0;
            if (k === k1) q[1] = s1;
            return q;
          });
          const mid = (p: V, q: V) => mul(add(p, q), 0.5);
          const points = [mid(s0, b[k0]), ...ks.map((j, ji) => (ji === ks.length - 1 ? mid(s1, b[(j + 1) % n]) : mid(a[(j + 1) % n], b[(j + 1) % n])))];
          const area = bars.reduce((t, q) => t + polygonArea(q), 0);
          const M = points[points.length >> 1];
          const onSt = ks.some(street);
          houses.push({ kind: points.length > 3 ? 'U' : points.length === 3 ? 'L' : 'slab', bars, points, widths: bars.map(() => w), area, role: onSt ? { kind: 'street', id: `ring@${M.x.toFixed(0)},${M.y.toFixed(0)}`, deg: 0, at: M } : { kind: 'fill', id: `ring@${M.x.toFixed(0)},${M.y.toFixed(0)}` }, floors: f });
        }
        // Bogen (Halbrund, Rund): ein Ringhaus, das der Generator nicht teilen kann (kurze Läufe zwischen flachen Knicken), mit
        // vereinfachter Mittellinie – die flachsten Knicke entfallen (Sehnen, bleiben in der Fläche), bis es sich teilen lässt
        const houses0 = houses;
        const simple = [...houses];
        for (let hi = 0; hi < simple.length; hi++) {
          const h = simple[hi];
          if (segmentable(h)) continue;
          let pts = [...h.points];
          let got: EnsembleHouse | null = null;
          while (pts.length > 4 && !got) {
            let bj = -1, bt = Infinity;
            // die Knicke neben den Enden bleiben (die Stirn gegenüber dem Nachbarhaus ändert sich nicht)
            for (let j = 2; j < pts.length - 2; j++) {
              const t = 180 - interiorAngle(pts[j - 1], pts[j], pts[j + 1]);
              if (t < bt) { bt = t; bj = j; }
            }
            if (bj < 0 || bt > 45) break;
            pts = pts.filter((_, j) => j !== bj);
            // die Gehrung der neuen, schärferen Knicke ragt außen über die Fläche: die Mittellinie schrittweise zur Mitte rücken
            // (verschoben, nicht gestaucht: gleiche Längen – die Segmentierung hängt an ihnen) quer zur längsten Seite, nach innen
            const cA = a.reduce((t, p) => add(t, mul(p, 1 / a.length)), { x: 0, y: 0 });
            let li = 0;
            for (let j = 1; j + 1 < pts.length; j++) if (dist(pts[j], pts[j + 1]) > dist(pts[li], pts[li + 1])) li = j;
            const lu = norm(sub(pts[li + 1], pts[li]));
            let ln = { x: -lu.y, y: lu.x };
            if (dot(sub(cA, pts[li]), ln) < 0) ln = mul(ln, -1);
            for (const sh of [0, 1, 2, 3, 4]) {
              const pp = pts.map((p) => add(p, mul(ln, sh)));
              const bars = mitredParts(pp, false, w).map((p) => ensureCCW(p.quad));
              const cand: EnsembleHouse = { ...h, kind: pp.length > 3 ? 'U' : pp.length === 3 ? 'L' : 'slab', bars, points: pp, widths: bars.map(() => w), area: bars.reduce((t, q) => t + polygonArea(q), 0) };
              if (bars.every((q) => polygonInside(q, a, 0.3)) && joinLegal(bars.map((q) => ({ q, d }))) && segmentable(cand)) { got = cand; break; }
            }
          }
          if (got) simple[hi] = got;
        }
        for (const houses of simple.some((h, hi) => h !== houses0[hi]) ? [houses0, simple] : [houses0]) {
          if (houses.some((h) => h.bars.some((q) => inp.trees.some((t) => pointInPolygon(t, q))))) continue;
          let gfa = houses.reduce((t, h) => t + h.area * f, 0);
          // unter dem Ziel: gierig einzelne Ringhäuser ein Geschoss höher (die Straßenseite zuerst bei Gleichstand)
          for (;;) {
            let bi = -1;
            for (let i = 0; i < houses.length; i++) {
              if (houses[i].floors !== f || f >= inp.hi) continue;
              const e = Math.abs(gfa + houses[i].area - inp.target);
              if (e < Math.abs(gfa - inp.target) && (bi < 0 || e < Math.abs(gfa + houses[bi].area - inp.target) - 1 || (Math.abs(e - Math.abs(gfa + houses[bi].area - inp.target)) <= 1 && houses[i].role.kind === 'street'))) bi = i;
            }
            if (bi < 0) break;
            houses[bi] = { ...houses[bi], floors: f + 1 };
            gfa += houses[bi].area;
          }
          if (Math.abs(gfa - inp.target) <= inp.target * TARGET_SOFT * 2) out.push({ houses, gfa });
        }
      }
    }
  }
  return out;
}

/**
 * Knickfigur (Jury 15.12.2026, Streifen mit Straßenknick): an einem Knick zweier Straßenkanten (135–225°, aus- oder einspringend) ein Eckbau,
 * der beiden Fluchten folgt (Gehrung, Außenecke = Knick der bebaubaren Fläche), beidseits Riegel bündig in der Flucht, dazwischen
 * Fugen von zwei Abstandsflächen (mindestens 12 m). Der Eckbau als Akzent ein Geschoss höher oder gleich hoch.
 */
function knickFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.slab) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  if (inp.site.edges.filter((e) => e.kind === 'street').length < 2) return out;
  for (let f = inp.lo; f <= inp.hi; f++) {
    const d = inp.setback(H(inp, f));
    const raw = inp.areaFor(d, true);
    if (!raw || raw.length < 4) continue;
    const a = ensureCCW(raw);
    const n = a.length;
    const streetOf = (k: number) => {
      const m = mul(add(a[k], a[(k + 1) % n]), 0.5);
      let best = -1, bd = d + 3;
      inp.site.edges.forEach((e, i) => {
        if (e.kind !== 'street') return;
        const x = distPointSegment(m, e.a, e.b);
        if (x < bd) { bd = x; best = i; }
      });
      return best;
    };
    for (let i = 0; i < n; i++) {
      const k0 = (i - 1 + n) % n, k1 = i;
      const s0 = streetOf(k0), s1 = streetOf(k1);
      if (s0 < 0 || s1 < 0 || s0 === s1) continue;
      const ang = interiorAngle(a[k0], a[i], a[(i + 1) % n]);
      if (ang < 135 || ang > 225 || Math.abs(ang - 180) < 5) continue;
      const K = a[i];
      const e0 = norm(sub(a[k0], K)), e1 = norm(sub(a[(i + 1) % n], K)); // vom Knick weg
      const L0max = dist(a[k0], K), L1max = dist(a[(i + 1) % n], K);
      // innen: links der Kantenrichtung (CCW) – für Kante k0 (a[k0] → K) ist das links von −e0, für Kante k1 links von e1
      const n0 = { x: e0.y, y: -e0.x }, n1 = { x: -e1.y, y: e1.x };
      const w = inp.depth;
      // innerer Gehrungspunkt: Schnitt der um w versetzten Fluchten
      const p0 = add(K, mul(n0, w)), p1 = add(K, mul(n1, w));
      const den = e0.x * e1.y - e0.y * e1.x;
      if (Math.abs(den) < 1e-6) continue;
      const t = ((p1.x - p0.x) * e1.y - (p1.y - p0.y) * e1.x) / den;
      const M = add(p0, mul(e0, t));
      const rect = (o: V, e: V, nn: V, s0v: number, s1v: number): V[] => ensureCCW([add(o, mul(e, s0v)), add(o, mul(e, s1v)), add(add(o, mul(e, s1v)), mul(nn, w)), add(add(o, mul(e, s0v)), mul(nn, w))]);
      const roleOf = (si: number) => {
        const e = inp.site.edges[si];
        return { kind: 'street' as const, id: `strasse${si}`, deg: e.dirDeg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: e.half, normal: e.normal } };
      };
      // Fuge 0 (Straßenrand durchgehend, Häuser stoßen an) oder zwei Abstandsflächen
      for (const gap of [Math.max(12, 2 * d), 0])
      for (const Lk of [14, 18, 24, 30]) {
        if (Lk + 4 > L0max || Lk + 4 > L1max) continue;
        // Eckbau: zwei Schenkel ab dem Knick, Gehrung zwischen K (außen) und M (innen)
        const qa = ensureCCW([add(K, mul(e0, Lk)), K, M, add(add(K, mul(e0, Lk)), mul(n0, w))]);
        const qb = ensureCCW([K, add(K, mul(e1, Lk)), add(add(K, mul(e1, Lk)), mul(n1, w)), M]);
        const cArea = polygonArea(qa) + polygonArea(qb);
        const fitMemo = new Map<string, number>();
        const fit = (e: V, nn: V, Lmax: number, W: number) => {
          const key = `${e.x.toFixed(3)},${W}`;
          const hit = fitMemo.get(key);
          if (hit !== undefined) return hit;
          let R = Math.max(0, Lmax - Lk - gap);
          for (; R >= SLAB_MIN; R -= 1) {
            const q = rect(K, e, nn, Lk + gap, Lk + gap + R);
            const end = Lk + gap + R;
            const wq = W ? ensureCCW([add(K, add(mul(e, end - w), mul(nn, w))), add(K, add(mul(e, end), mul(nn, w))), add(K, add(mul(e, end), mul(nn, w + W))), add(K, add(mul(e, end - w), mul(nn, w + W)))]) : null;
            if (polygonInside(q, a, 0.2) && (!wq || polygonInside(wq, a, 0.2))) break;
          }
          const r = R >= SLAB_MIN ? R : 0;
          fitMemo.set(key, r);
          return r;
        };
        // Endflügel rechtwinklig nach innen am freien Ende der Riegel (U um den Knick, Jury 15.12.), 0 = ohne
        for (const [W0, W1] of [[0, 0], [0, 14], [14, 0], [14, 14], [0, 20], [20, 0], [20, 20]] as const)
        for (const up of [1, 0]) {
          const fK = Math.min(inp.hi, f + up);
          const rest = (inp.target - cArea * fK) / f - (W0 + W1) * w;
          if (rest < SLAB_MIN * w) continue;
          // Riegel beidseits nach verfügbarer Länge: so lang, wie Riegel samt Flügel in der Fläche liegen (schräge Grenzen am Ende)
          const av0 = fit(e0, n0, L0max, W0), av1 = fit(e1, n1, L1max, W1);
          const tot = av0 + av1;
          if (tot <= 0) continue;
          if (tot * w < rest * 0.98) continue;
          let R0 = (rest / w) * (av0 / tot), R1 = (rest / w) * (av1 / tot);
          // zu kurze Seite weglassen, die andere übernimmt
          if (R0 < SLAB_MIN) { R1 += R0; R0 = 0; }
          if (R1 < SLAB_MIN) { R0 += R1; R1 = 0; }
          // was auf einer Seite nicht passt, geht auf die andere
          if (R0 > av0) { R1 += R0 - av0; R0 = av0; }
          if (R1 > av1) { R0 += R1 - av1; R1 = av1; }
          if (R0 > av0 + 0.5 || R1 > av1 + 0.5 || (R0 && R0 < SLAB_MIN) || (R1 && R1 < SLAB_MIN)) continue;
          if ((W0 && R0 < w + 6) || (W1 && R1 < w + 6)) continue;
          const bars: { q: V[]; si: number; wing?: V[]; line: V[] }[] = [];
          const wingAt = (e: V, nn: V, end: number, W: number) => ensureCCW([add(K, add(mul(e, end - w), mul(nn, w))), add(K, add(mul(e, end), mul(nn, w))), add(K, add(mul(e, end), mul(nn, w + W))), add(K, add(mul(e, end - w), mul(nn, w + W)))]);
          const at = (e: V, nn: V, u: number, v: number) => add(K, add(mul(e, u), mul(nn, v)));
          const line = (e: V, nn: V, R: number, W: number) => (W ? [at(e, nn, Lk + gap, w / 2), at(e, nn, Lk + gap + R - w / 2, w / 2), at(e, nn, Lk + gap + R - w / 2, w + W)] : [at(e, nn, Lk + gap, w / 2), at(e, nn, Lk + gap + R, w / 2)]);
          if (R0) bars.push({ q: rect(K, e0, n0, Lk + gap, Lk + gap + R0), si: s0, wing: W0 ? wingAt(e0, n0, Lk + gap + R0, W0) : undefined, line: line(e0, n0, R0, W0) });
          if (R1) bars.push({ q: rect(K, e1, n1, Lk + gap, Lk + gap + R1), si: s1, wing: W1 ? wingAt(e1, n1, Lk + gap + R1, W1) : undefined, line: line(e1, n1, R1, W1) });
          const all = [qa, qb, ...bars.flatMap((b) => (b.wing ? [b.q, b.wing] : [b.q]))];
          if (!all.every((q) => polygonInside(q, a, 0.2))) continue;
          if (all.some((q) => inp.trees.some((tr) => pointInPolygon(tr, q)))) continue;
          const mid = (p: V, q: V) => mul(add(p, q), 0.5);
          const houses: EnsembleHouse[] = [
            { kind: 'L', bars: [qa, qb], points: [add(K, add(mul(e0, Lk), mul(n0, w / 2))), mid(K, M), add(K, add(mul(e1, Lk), mul(n1, w / 2)))], widths: [w, w], area: cArea, role: { kind: 'street', id: `knick@${K.x.toFixed(0)},${K.y.toFixed(0)}`, deg: inp.site.edges[s0].dirDeg, at: K }, floors: fK },
            ...bars.map((b): EnsembleHouse => b.wing
              ? { kind: 'L', bars: [b.q, b.wing], points: b.line, widths: [w, w], area: polygonArea(b.q) + polygonArea(b.wing), role: roleOf(b.si), floors: f }
              : { kind: 'slab', bars: [b.q], points: b.line, widths: [w], area: polygonArea(b.q), role: roleOf(b.si), floors: f }),
          ];
          const gfa = houses.reduce((s, h) => s + h.area * h.floors, 0);
          if (Math.abs(gfa - inp.target) <= inp.target * TARGET_SOFT) out.push({ houses, gfa });
        }
      }
    }
  }
  return out;
}

/**
 * Liegendes U (Jury 15.12.2026, tiefes Trapez): Rückgebäude und zweite Zeile, an einer Seite durch einen rechtwinkligen Flügel
 * verbunden – der Hof öffnet sich zur Seite in den Garten; wahlweise ein Haus an der Straße. Kapazität wie Zeilen, aber ein Raum
 */
function sideUFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.U) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const streets = inp.site.edges.filter((e) => e.kind === 'street');
  if (streets.length !== 1) return out;
  const mid = (p: V, q: V) => mul(add(p, q), 0.5);
  const se = streets[0];
  for (let f = inp.lo; f <= inp.hi; f++) {
    const d = inp.setback(H(inp, f));
    const raw = inp.areaFor(d, false);
    if (!raw || raw.length < 4) continue;
    const a = ensureCCW(raw);
    const n = a.length;
    let k = -1, far = 0;
    for (let i = 0; i < n; i++) {
      const p = a[i], q = a[(i + 1) % n];
      if (dist(p, q) < 40) continue;
      const x = distPointSegment(mid(p, q), se.a, se.b);
      if (x > far) { far = x; k = i; }
    }
    if (k < 0 || far < 60) continue;
    const P = a[k], Q = a[(k + 1) % n];
    const u = norm(sub(Q, P)), nn = { x: -u.y, y: u.x };
    const len = dist(P, Q);
    // Tiefe nach Orientierung (Nutzer 14.12.2026): Zeilen längs der Rückkante, Flügel quer dazu
    // der Generator baut ein U mit einer Tiefe für alle Schenkel (Mittellinie) – der Flügel bekommt die Tiefe der Zeilen, nur
    // das frei stehende Querhaus im Hals die eigene
    const deg = norm180(Math.atan2(u.y, u.x) / DEG), w = depthFor(inp, deg), wq = w, wG = depthFor(inp, norm180(deg + 90));
    const at = (s: number, t: number) => add(P, add(mul(u, s), mul(nn, t)));
    const box = (s0: number, s1: number, t0: number, t1: number) => ensureCCW([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)]);
    // Ausdehnung einer Zeile in der Tiefe t0..t1: die freie Strecke in der Fläche
    const span = (t0: number, t1: number): [number, number] => {
      let s0 = 0, s1 = len;
      for (; s0 < len && !polygonInside(box(s0, s0 + 1, t0, t1), a, 0.2); s0 += 1);
      for (; s1 > s0 && !polygonInside(box(s1 - 1, s1, t0, t1), a, 0.2); s1 -= 1);
      return [s0, s1];
    };
    const gap = Math.max(12, 2 * d);
    const gk = a.map((_, i) => i).filter((i) => distPointSegment(mid(a[i], a[(i + 1) % n]), se.a, se.b) < d + 3).sort((x, y) => dist(a[y], a[(y + 1) % n]) - dist(a[x], a[(x + 1) % n]))[0];
    const [b0, b1] = span(0, w);
    for (const T of [w + gap, w + gap + 6, w + gap + 12, w + gap + 18]) {
      const [m0, m1] = span(T, T + w);
      if (m1 - m0 < 24) continue;
      // Hals (Straßenkante der Fläche) in Längsrichtung – der Flügel darf in dessen Flucht rücken (Weg vom Hals am Flügel entlang)
      const nk = gk === undefined ? null : [dot(sub(a[gk], P), u), dot(sub(a[(gk + 1) % n], P), u)].sort((x, y) => x - y);
      for (const [side, e] of [0, 1].flatMap((sd) => {
        const e0 = sd === 0 ? Math.max(b0, m0) : Math.min(b1, m1);
        const es = [e0];
        if (nk) for (const x of sd === 0 ? [nk[0] + 0.5, nk[0] + 0.5 + wq] : [nk[1] - 0.5, nk[1] - 0.5 - wq]) if (sd === 0 ? x > e0 + 6 && x < m1 - 24 : x < e0 - 6 && x > m0 + 24) es.push(x);
        return es.map((x) => [sd, x] as const);
      })) {
        // gemeinsames Ende an der Flügelseite, das andere Ende je Zeile frei
        for (const full of [false, true]) {
        // full: das Rückgebäude läuft über die ganze Breite, der Flügel stößt rechtwinklig an
        const back = full ? box(b0, b1, 0, w) : side === 0 ? box(e, b1, 0, w) : box(b0, e, 0, w);
        const row = side === 0 ? box(e, m1, T, T + w) : box(m0, e, T, T + w);
        const wing = side === 0 ? box(e, e + wq, w, T) : box(e - wq, e, w, T);
        if (![back, row, wing].every((q) => polygonInside(q, a, 0.2))) continue;
        const areaU = polygonArea(back) + polygonArea(row) + polygonArea(wing);
        // Haus an der Straße: 1 längs (Torhaus), 2/3 quer zur Straße in den Hals (Giebel zur Straße, 20/28 m tief)
        for (const G of [0, 1, 2, 3, 4, 5]) {
          let gate: V[] | null = null;
          if (G) {
            if (gk === undefined) continue;
            const G0 = a[gk], G1 = a[(gk + 1) % n], gu = norm(sub(G1, G0)), gn = { x: -gu.y, y: gu.x };
            const gl = dist(G0, G1) - 1;
            if (G === 1) {
              if (gl < 12) continue;
              gate = ensureCCW([add(G0, mul(gu, 0.5)), add(G0, mul(gu, 0.5 + gl)), add(add(G0, mul(gu, 0.5 + gl)), mul(gn, w)), add(add(G0, mul(gu, 0.5)), mul(gn, w))]);
            } else {
              // quer: in der Flucht des Flügels (gemeinsame Kante, E5) oder mittig im Hals
              const tS = Math.max(...a.map((p) => dot(sub(p, P), nn)));
              // an eine Seite des Halses gerückt (die Zufahrt bleibt durchgehend), mindestens SMALL-Haus-Größe (≈ 25 m tief)
              const Lg = [0, 0, 25, 30, 36, 42][G];
              const g0 = Math.min(dot(sub(G0, P), u), dot(sub(G1, P), u)), g1 = Math.max(dot(sub(G0, P), u), dot(sub(G1, P), u));
              // zuerst in der Flucht des Flügels (gemeinsame Kante), sonst an einer Seite des Halses
              // so breit wie der Flügel, im engen Hals schmaler (mindestens 11 m)
              const wg = Math.min(wG, Math.floor((g1 - g0 - 1) * 4) / 4);
              if (wg < 11) continue;
              const xsG = [side === 0 ? e : e - wg, side === 0 ? e + wq - wg : e - wq, e - wg, e, g0 + 0.5, g1 - 0.5 - wg].filter((x) => x >= g0 + 0.4 && x + wg <= g1 - 0.4);
              gate = xsG.map((x) => box(x, x + wg, tS - Lg, tS)).find((q) => polygonInside(q, a, 0.2) && polygonDistance(q, row) >= gap) ?? null;
              if (!gate) continue;
            }
            if (!polygonInside(gate, a, 0.2) || polygonDistance(gate, row) < gap) continue;
          }
          for (const fU of [f, f + 1]) {
            if (fU > inp.hi) continue;
            if (fU > f) {
              const a2 = inp.areaFor(inp.setback(H(inp, fU)), false);
              if (!a2 || ![back, row, wing].every((q) => polygonInside(q, ensureCCW(a2), 0.2))) continue;
            }
            for (const fG of gate ? [Math.max(inp.lo, fU - 2), Math.max(inp.lo, fU - 1), fU] : [0]) {
              const gfa = areaU * fU + (gate ? polygonArea(gate) * fG : 0);
              if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
              if ([back, row, wing, ...(gate ? [gate] : [])].some((q) => inp.trees.some((tr) => pointInPolygon(tr, q)))) continue;
              const role = { kind: 'fill' as const, id: `liegendesU${k}`, deg: Math.atan2(u.y, u.x) / DEG, at: mid(P, Q) };
              const sB = side === 0 ? b1 : b0, sR = side === 0 ? m1 : m0, sw = side === 0 ? e + wq / 2 : e - wq / 2;
              // Rückgebäude über die ganze Breite: der Teil hinter dem Flügel bis zum fernen Ende gehört zum U (Mittellinie), der Rest
              // auf der anderen Seite steht als angebautes Haus daneben (der Generator vereint anstoßende Häuser zu einem Komplex)
              const sF = side === 0 ? e : e - wq, sN = side === 0 ? e + wq : e;
              const backU = full ? (side === 0 ? box(sF, b1, 0, w) : box(b0, sN, 0, w)) : back;
              const stub = full ? (side === 0 ? box(b0, sF, 0, w) : box(sN, b1, 0, w)) : null;
              const stubOk = stub && dist(stub[0], stub[1]) > 6 && dist(stub[1], stub[2]) > 6 ? stub : null;
              const houses: EnsembleHouse[] = [
                { kind: 'U', bars: [backU, wing, row], points: [at(sB, w / 2), at(sw, w / 2), at(sw, T + w / 2), at(sR, T + w / 2)], widths: [w, wq, w], area: areaU - (stubOk ? polygonArea(stubOk) : 0), role, floors: fU },
              ];
              if (stubOk) houses.push({ kind: 'slab', bars: [stubOk], points: [at(side === 0 ? b0 : b1, w / 2), at(side === 0 ? sF : sN, w / 2)], widths: [w], area: polygonArea(stubOk), role: { ...role, id: `liegendesU${k}a` }, floors: fU });
              if (gate) houses.push({ kind: 'slab', bars: [gate], points: dist(gate[0], gate[1]) >= dist(gate[1], gate[2]) ? [mid(gate[0], gate[3]), mid(gate[1], gate[2])] : [mid(gate[0], gate[1]), mid(gate[3], gate[2])], widths: [Math.min(dist(gate[0], gate[1]), dist(gate[1], gate[2]))], area: polygonArea(gate), role: { kind: 'street', id: 'tor', deg: se.dirDeg, at: mid(se.a, se.b), edge: { a: se.a, b: se.b, half: se.half, normal: se.normal } }, floors: fG });
              out.push({ houses, gfa });
            }
          }
        }
        }
      }
    }
  }
  return out;
}

/** Abzug für ein Ensemble, das der Generator nicht in Abschnitte teilen kann */
const SEG_PENALTY = 0.15;

/**
 * Mittellinie eines offenen Laufs aus seinen Körpern (Schenkel verschiedener Tiefe): je Körper die Achse (Mitte zwischen der
 * längsten Kante und der Gegenkante), Knie = Schnitt benachbarter Achsen, Enden = äußerste Projektion des ersten/letzten Körpers.
 * Die Punkte des Ensembles taugen dafür nicht – ihr Knie liegt in der Mitte der Gehrung, bei verschiedenen Tiefen schief.
 */
export function barAxes(bars: V[][]): V[] | null {
  const ax = bars.map((q) => {
    let a = q[0], b = q[1];
    for (let k = 0; k < q.length; k++) if (dist(q[k], q[(k + 1) % q.length]) > dist(a, b)) { a = q[k]; b = q[(k + 1) % q.length]; }
    const u = norm(sub(b, a));
    const n = { x: -u.y, y: u.x };
    const offs = q.map((v) => dot(sub(v, a), n));
    const lo = Math.min(...offs), hi = Math.max(...offs);
    const o = add(a, mul(n, (lo + hi) / 2));
    const ts = q.map((v) => dot(sub(v, o), u));
    return { o, u, t0: Math.min(...ts), t1: Math.max(...ts) };
  });
  const cut = (A: (typeof ax)[number], B: (typeof ax)[number]): V | null => {
    const den = A.u.x * B.u.y - A.u.y * B.u.x;
    if (Math.abs(den) < 0.05) return null;
    const w = sub(B.o, A.o);
    const t = (w.x * B.u.y - w.y * B.u.x) / den;
    return add(A.o, mul(A.u, t));
  };
  const knees: V[] = [];
  for (let i = 0; i + 1 < ax.length; i++) {
    const c = cut(ax[i], ax[i + 1]);
    if (!c) return null;
    knees.push(c);
  }
  if (!knees.length) return null;
  // Enden: das von der Nachbarecke abgewandte Ende des ersten und letzten Körpers
  const end = (A: (typeof ax)[number], knee: V) => {
    const tk = dot(sub(knee, A.o), A.u);
    return add(A.o, mul(A.u, Math.abs(A.t0 - tk) > Math.abs(A.t1 - tk) ? A.t0 : A.t1));
  };
  const pts = [end(ax[0], knees[0]), ...knees, end(ax[ax.length - 1], knees[knees.length - 1])];
  return pts.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) && pts.slice(1).every((p, i) => dist(p, pts[i]) > 2) ? pts : null;
}

/** lässt sich das Haus wie im Generator (ensembleLayout) in Abschnitte teilen – Winkel, U und Ringe; gemerkt je Mittellinie */
const segCache = new Map<string, boolean>();
function segmentable(h: EnsembleHouse): boolean {
  if (h.kind === 'point' || h.kind === 'polygon' || h.points.length < 3) return true;
  const w = h.widths?.[0] ?? 12;
  const key = `${h.widths?.join(',') ?? w}|${h.points.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(';')}`;
  let ok = segCache.get(key);
  if (ok === undefined) {
    const pts = h.points;
    const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 0.6;
    const run = closed ? pts.slice(0, -1) : pts;
    // wie ensembleLayout: gehaltene Länge (keepEnds), solange kein Abschnitt über 40 % gedehnt wird, sonst die normale Teilung –
    // die kürzt Schenkel an freien Enden (Winkel 21 + 18 m bei 12 m Tiefe: nur der Eckabschnitt 14 + 12,5 m, ein Drittel weniger
    // Fläche, Prüfstand „klein“ 15.12.2026); verliert sie mehr als 8 % der Länge, gilt das Haus als nicht so baubar
    const len = (q: V[]) => q.slice(1).reduce((t, p, i) => t + dist(p, q[i]), 0);
    // Schenkel verschiedener Tiefe wie im Generator: Achsen aus den Körpern, Teilung mit Tiefen je Seite, bei Längenverlust mit einer
    const ws = !closed && h.widths && h.widths.length === pts.length - 1 && h.bars.length === h.widths.length && h.widths.some((x) => Math.abs(x - h.widths![0]) > 0.05) ? [...h.widths] : undefined;
    const axes = ws ? barAxes(h.bars) : null;
    const r = axes ?? run;
    const longest = (bs: SegBlock[]) => Math.max(...bs.map((bl) => len(bl.centerline)));
    const total = (bs: SegBlock[] | null | undefined) => (bs ?? []).reduce((t, bl) => t + len(bl.centerline), 0);
    const split = (o: { widths?: number[] }) => {
      const plain = segmentRun(r, closed, w, DEFAULT_BLOCK_PLAN_CONFIG, undefined, o);
      const kept = segmentRun(r, closed, w, DEFAULT_BLOCK_PLAN_CONFIG, undefined, { ...o, keepEnds: true });
      return kept?.length && (!plain?.length || (kept.length >= plain.length && longest(kept) <= longest(plain) * 1.4 + 0.5)) ? kept : plain;
    };
    let blocks = split(axes ? { widths: ws } : {});
    if (axes && (!blocks?.length || total(blocks) < 0.92 * len(r))) {
      const b1 = split({});
      if (b1?.length && total(b1) > total(blocks)) blocks = b1;
    }
    ok = !!blocks?.length && (closed || total(blocks) >= 0.92 * len(r));
    if (segCache.size > 20000) segCache.clear();
    segCache.set(key, ok);
  }
  return ok;
}

function rowFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.slab) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  for (const [ei, e] of inp.site.edges.entries()) {
    if (e.kind !== 'street') continue;
    for (let f = inp.lo; f <= inp.hi; f++) {
      const d = inp.setback(H(inp, f));
      const raw = inp.areaFor(d, true);
      if (!raw || raw.length < 3) continue;
      const a = ensureCCW(raw);
      const deg = e.dirDeg;
      const dA = dirOf(deg), nA = nrmOf(deg);
      const [t0, t1] = lateralRange(a, deg);
      const inward = Math.abs(dot(e.a, nA) - t0) < Math.abs(dot(e.a, nA) - t1) ? 1 : -1;
      const tE = inward > 0 ? t0 : t1, depth = t1 - t0;
      const ss = a.map((p) => dot(p, dA));
      const s0 = Math.min(...ss) + 0.05, s1 = Math.max(...ss) - 0.05, len = s1 - s0;
      const w = depthFor(inp, deg), wB = depthFor(inp, norm180(deg + 90));
      const gap = 2 * d + 1;
      const P = (sv: number, tv: number) => add(mul(dA, sv), mul(nA, tv));
      const rect = (sa: number, sb: number, ta: number, tb: number) => [P(sa, ta), P(sb, ta), P(sb, tb), P(sa, tb)];
      const role = (k: number): Role => (k === 0 ? { kind: 'street', id: `zeile-strasse${ei}`, deg, at: mul(add(e.a, e.b), 0.5), edge: { a: e.a, b: e.b, half: e.half, normal: e.normal } } : { kind: 'fill', id: `zeile${ei}-${k}` });
      const house = (q: V[], k: number, kind: HouseKind = 'slab'): EnsembleHouse => {
        const m0 = mul(add(q[0], q[3]), 0.5), m1 = mul(add(q[1], q[2]), 0.5);
        return { kind, bars: [q], points: [m0, m1], widths: [w], area: polygonArea(q), role: role(k), floors: f };
      };
      const ok = (hs: EnsembleHouse[]) => hs.every((h) => h.bars.every((q) => polygonInside(q, a, 0.2) && !inp.trees.some((t) => pointInPolygon(t, q))));
      // Hofhausfolge: Zeilen über die Breite (Breite ≤ SLAB_MAX), so viele, wie das Ziel braucht
      if (depth >= 2 * len && len >= SLAB_MIN && len <= SLAB_MAX * 1.2) {
        const per = len * w * f;
        const n = Math.round(inp.target / per);
        if (n >= 2 && (n - 1) * (w + gap) + w <= depth + 0.01) {
          const hs: EnsembleHouse[] = [];
          for (let k = 0; k < n; k++) {
            const ta = tE + inward * (k * (w + gap) + 0.05), tb = ta + inward * w;
            hs.push(house(rect(s0, s1, Math.min(ta, tb), Math.max(ta, tb)), k));
          }
          if (ok(hs)) out.push({ houses: hs, gfa: n * per });
        }
      }
      // offene Zeile (Städtebaujury A, Schlussrunde 15.12.2026): wo kein Hof von 1,5 × Traufhöhe entsteht, ein Riegel über die
      // Länge – an der Straße oder an der hinteren Kante –, die Gartenseite bleibt ganz offen
      if (len >= SLAB_MIN && f === inp.lo) {
        // die Gartenseite zur Sonne (Freiraumjury B, R15): eine Zeile mit dem Garten im Norden nur, wenn die andere Lage nicht geht
        // (halbrund: hinten zu kurz für das Ziel) – erst die Lage mit Südgarten, dann die andere nur als Ersatz
        const gsOf = (back: boolean) => dot(mul(nA, back ? -inward : inward), inp.site.sun.south);
        let sunny = false;
        for (const back of [false, true].sort((x, y) => gsOf(y) - gsOf(x))) {
          if (gsOf(back) < -0.3 && sunny) continue;
          const ta = back ? tE + inward * (depth - w - 0.05) : tE + inward * 0.05, tb = ta + inward * w;
          // an gekrümmten Rändern von beiden Enden einkürzen, bis der Riegel in der Fläche liegt
          let sa = s0, sb = s1;
          while (sb - sa >= SLAB_MIN && !ok([house(rect(sa, sb, Math.min(ta, tb), Math.max(ta, tb)), 0)])) { sa += 1; sb -= 1; }
          if (sb - sa < SLAB_MIN) continue;
          // Geschosse nach dem Ziel (Abstandsfläche: eine Zeile allein steht frei)
          const fz = Math.max(inp.lo, Math.min(inp.hi, Math.round(inp.target / ((sb - sa) * w))));
          const g1 = (sb - sa) * w * fz;
          if (Math.abs(g1 - inp.target) > inp.target * TARGET_SOFT * 2) continue;
          const h1 = { ...house(rect(sa, sb, Math.min(ta, tb), Math.max(ta, tb)), back ? 1 : 0), floors: fz };
          out.push({ houses: [h1], gfa: g1 });
          if (gsOf(back) >= -0.3) sunny = true;
        }
      }
      // Kamm: Straßenriegel über die ganze Länge in zwei bis vier Abschnitten, je Abschnitt ein Flügel nach hinten (Winkel);
      // die Abschnitte stoßen aneinander, die Höfe zwischen den Flügeln öffnen sich nach hinten
      if (len >= 2.5 * depth && depth >= w + LEG_MIN + 1) {
        const minPitch = wB + Math.max(gap, 1.2 * H(inp, f));
        // Flügel gleichmäßig von Ende zu Ende (3…5), Häuser dazwischen: Winkel, das letzte ein U
        const nMax = Math.min(5, Math.floor((len - wB) / minPitch) + 1);
        if (nMax < 3) continue;
        // gleichmäßig oder mit großer Mitte und kleineren Randhöfen (Nutzer 14.12.2026: keine gleichwertigen Räume)
        for (const fr of [Array.from({ length: nMax }, (_, k) => k / (nMax - 1)), [0, 0.24, 0.76, 1]]) {
        const nW = fr.length;
        if (nW > nMax && fr.length === 4) continue;
        if ((fr[1] - fr[0]) * (len - wB) < minPitch) continue;
        const LB = Math.min(depth - w - 0.2, (inp.target / f - len * w) / (nW * wB));
        // Flügel mindestens zwei Haustiefen (Jury 15.12.2026: sonst Stummel)
        if (LB < Math.max(LEG_MIN, 2 * wB)) continue;
        const ta = tE + inward * 0.05, tb = ta + inward * w, ub = tb + inward * LB;
        const xs = fr.map((x) => s0 + x * (len - wB));
        const wingQ = (x: number) => rect(x, x + wB, Math.min(tb, ub), Math.max(tb, ub));
        const hs: EnsembleHouse[] = [];
        for (let k = 0; k < nW - 1; k++) {
          const last = k === nW - 2;
          const sa = xs[k], sb = last ? s1 : xs[k + 1];
          const qa = rect(sa, sb, Math.min(ta, tb), Math.max(ta, tb));
          const tc = (ta + tb) / 2;
          if (last) {
            const pts = [P(xs[k] + wB / 2, ub), P(xs[k] + wB / 2, tc), P(xs[nW - 1] + wB / 2, tc), P(xs[nW - 1] + wB / 2, ub)];
            hs.push({ kind: 'U', bars: [qa, wingQ(xs[k]), wingQ(xs[nW - 1])], points: pts, widths: [w, wB, wB], area: polygonArea(qa) + 2 * polygonArea(wingQ(xs[k])), role: role(k), floors: f });
          } else {
            hs.push({ kind: 'L', bars: [qa, wingQ(xs[k])], points: [P(sb, tc), P(xs[k] + wB / 2, tc), P(xs[k] + wB / 2, ub)], widths: [w, wB], area: polygonArea(qa) + polygonArea(wingQ(xs[k])), role: role(k), floors: f });
          }
        }
        const gfa = hs.reduce((t, h) => t + h.area * f, 0);
        if (ok(hs) && Math.abs(gfa - inp.target) <= inp.target * TARGET_SOFT) out.push({ houses: hs, gfa });
        }
      }
    }
  }
  return out;
}

/** Winkel an der Ecke P der bebaubaren Fläche, Schenkel entlang P→nx (Länge LA) und P→pv (LB); null, wenn zu kurz */
function cornerFigure(inp: EnsembleInput, P: V, nx: V, pv: V, LA: number, LB: number): Omit<EnsembleHouse, 'role' | 'floors'> | null {
  const dA = mul(sub(nx, P), 1 / dist(P, nx)), dB = mul(sub(pv, P), 1 / dist(P, pv));
  const inA = { x: -dA.y, y: dA.x }, inB = { x: dB.y, y: -dB.x };
  const degA = norm180((Math.atan2(dA.y, dA.x) * 180) / Math.PI), degB = norm180((Math.atan2(dB.y, dB.x) * 180) / Math.PI);
  const wA = depthFor(inp, degA), wB = depthFor(inp, degB);
  const ang = interiorAngle(pv, P, nx);
  const mid = (p: V, q: V) => mul(add(p, q), 0.5);
  if (Math.abs(ang - 90) < 6) {
    if (LA < LEG_MIN + wB / 2 || LB < LEG_MIN + wA / 2) return null;
    // gewöhnlicher Winkel: A über das Knie, B setzt an der Fassade von A an
    const ea = add(P, mul(dA, LA)), eb = add(P, mul(dB, LB));
    const qa = [P, ea, add(ea, mul(inA, wA)), add(P, mul(inA, wA))];
    const b0 = add(P, mul(dB, wA));
    const qb = [b0, eb, add(eb, mul(inB, wB)), add(b0, mul(inB, wB))];
    return { kind: 'L', bars: [qa, qb], points: [mid(ea, qa[2]), add(P, add(mul(inA, wA / 2), mul(inB, wB / 2))), mid(eb, qb[2])], widths: [wA, wB], area: polygonArea(qa) + polygonArea(qb) };
  }
  const oA = add(P, mul(inA, wA)), oB = add(P, mul(inB, wB));
  const den = dA.x * dB.y - dA.y * dB.x;
  if (Math.abs(den) < 1e-6) return null;
  const r = sub(oB, oA);
  const Q = add(oA, mul(dA, (r.x * dB.y - r.y * dB.x) / den));
  const sQA = dot(sub(Q, P), dA), sQB = dot(sub(Q, P), dB);
  if (LA - sQA < LEG_MIN || LB - sQB < LEG_MIN) return null;
  const c = ang < 84 ? MITER_CAP / 2 / Math.sin((ang * Math.PI) / 360) : 0;
  const PA = add(P, mul(dA, c)), PB = add(P, mul(dB, c)), M = mid(PA, PB);
  const ea = add(P, mul(dA, LA)), eb = add(P, mul(dB, LB));
  const qa = c ? [PA, ea, add(ea, mul(inA, wA)), Q, M] : [P, ea, add(ea, mul(inA, wA)), Q];
  const qb = c ? [PB, eb, add(eb, mul(inB, wB)), Q, M] : [P, eb, add(eb, mul(inB, wB)), Q];
  return { kind: 'L', bars: [qa, qb], points: [mid(ea, qa[2]), mid(c ? M : P, Q), mid(eb, qb[2])], widths: [wA, wB], area: polygonArea(qa) + polygonArea(qb) };
}

/** Ecken für den offenen Block: Innenwinkel CORNER_MIN_DEG…120°, beide Kanten lang genug für Schenkel, gegen den Uhrzeigersinn */
function blockCorners(zone: V[]): V[] {
  const z = ensureCCW(zone);
  const n = z.length;
  return z.filter((p, i) => {
    const a = z[(i - 1 + n) % n], b = z[(i + 1) % n];
    const ang = interiorAngle(a, p, b);
    return ang >= CORNER_MIN_DEG && ang <= 120 && Math.min(dist(a, p), dist(p, b)) >= 2 * LEG_MIN + 10;
  });
}

/** Kanten eines Vielecks (gegen den Uhrzeigersinn) mit Richtung 0…180° und Länge */
function zoneEdges(zone: V[]): { a: V; b: V; dirDeg: number; length: number }[] {
  const z = ensureCCW(zone);
  return z.map((a, i) => {
    const b = z[(i + 1) % z.length];
    return { a, b, dirDeg: norm180((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI), length: dist(a, b) };
  });
}

/** Winkel mit dem Knie an der Ecke `at`: Schenkel entlang der Kanten der Ecke (nur Straßen oder alle) */
function cornerElls(inp: EnsembleInput, at: V, area: V[], soft: { q: V[]; g: number }[], d: number, needFoot: number, streetsOnly: boolean): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const dep = (deg: number) => depthFor(inp, deg);
  const es = (streetsOnly ? inp.site.edges.filter((e) => e.kind === 'street') : zoneEdges(inp.zone)).filter((e) => Math.min(dist(e.a, at), dist(e.b, at)) < 1);
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  // spitze Ecken: die bebaubare Ecke liegt um 1/sin(α/2) weiter innen, das Knie dazu noch um die eingerückten Meter
  const opening = es.length === 2 ? Math.min(Math.abs(norm180(es[0].dirDeg - es[1].dirDeg)), 180 - Math.abs(norm180(es[0].dirDeg - es[1].dirDeg))) : 90;
  const reach = (d + inp.depth) / Math.max(0.5, Math.sin(((opening < 90 ? opening : 180 - opening) * Math.PI) / 360) * Math.SQRT2) + CORNER_REACH + (opening < 85 ? KNEE_SHIFTS[KNEE_SHIFTS.length - 1] : 0);
  // Knie nach innen nur an schiefen Ecken (rechtwinklig passt der Winkel schon an der Ecke)
  const skew = es.length === 2 && Math.abs(90 - Math.min(Math.abs(norm180(es[0].dirDeg - es[1].dirDeg)), 180 - Math.abs(norm180(es[0].dirDeg - es[1].dirDeg)))) > 5;
  const shifts = !streetsOnly && skew ? KNEE_SHIFTS : [0];
  for (const e of es) {
    const [t0, t1] = lateralRange(area, e.dirDeg);
    const eT = dot(e.a, nrmOf(e.dirDeg));
    const w = dep(e.dirDeg);
    const t = Math.abs(eT - t0) < Math.abs(eT - t1) ? t0 + w / 2 + 0.05 : t1 - w / 2 - 0.05;
    out.push(...ells(area, soft, inp.trees, e.dirDeg, [t], es.filter((o) => o !== e).map((o) => o.dirDeg).concat(norm180(e.dirDeg + 90)), dep, needFoot, inwardOf(area, e), shifts).filter((c) => dist(c.points[1], at) <= reach && (streetsOnly || dist(c.points[1], c.points[2]) >= LEG_MIN)));
  }
  if (skew) out.push(...miterElls(inp, at, area, soft, needFoot).filter((c) => dist(c.points[1], at) <= reach));
  return out;
}

/**
 * Gegenwinkel (Nutzer 14.12.2026, Dok. 121 §12.7): Paare gegenüberliegender Zonenecken (Innenwinkel 60…135°, nicht benachbart,
 * weit auseinander). Zwei Winkel daran fassen eine gemeinsame Mitte, die offenen Ecken dazwischen werden kleinere Randräume.
 */
function opposedCorners(zone: V[]): [V, V][] {
  const z = ensureCCW(zone);
  const n = z.length;
  const ok = z.map((p, i) => {
    const a = interiorAngle(z[(i - 1 + n) % n], p, z[(i + 1) % n]);
    return a >= 60 && a <= 135;
  });
  let far = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) far = Math.max(far, dist(z[i], z[j]));
  const out: [V, V][] = [];
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (!ok[i] || !ok[j] || (i === 0 && j === n - 1)) continue;
      if (dist(z[i], z[j]) >= 0.7 * far) out.push([z[i], z[j]]);
    }
  return out;
}

/** aneinanderstoßende freie Strecken zusammenfügen (freeIntervals liefert sie an Hindernisgrenzen in Stücken) */
function joined(iv: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of [...iv].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.05) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Kandidaten einer Rolle neben den gesetzten Häusern (E2); `f` Geschosse der Häuser ohne eigene Höhe */
function candidates(inp: EnsembleInput, role: Role, placed: Placed, f: number, need: number): EnsembleHouse[] {
  const dep = (deg: number) => depthFor(inp, deg);
  const floorsOf = (r: Role): number => {
    if (r.kind === 'head') return inp.hi;
    if (r.kind === 'firewall' && r.height) return Math.max(inp.lo, Math.min(inp.hi, Math.round((r.height - inp.fh.first) / inp.fh.floor) + 1));
    return f;
  };
  const fl = floorsOf(role);
  const d = inp.setback(H(inp, fl));
  // Winkel an einer Ecke mit Brandwand: bündig an die Brandwand (Anbau, §12.15)
  const touchesWall = (p: V) => inp.site.edges.some((e) => e.kind === 'firewall' && Math.min(dist(e.a, p), dist(e.b, p)) < 1);
  // Straßenhaus zwischen Brandwänden: bündig (Blockschluss, Jury 15.12.2026)
  const atFirewall = (role.kind === 'corner' && !!role.at && touchesWall(role.at)) || (role.kind === 'street' && !!role.edge && (touchesWall(role.edge.a) || touchesWall(role.edge.b)));
  const area = inp.areaFor(d, role.kind === 'firewall' || atFirewall);
  if (!area || area.length < 3) return [];
  const soft = [...placed.solids.map((q) => ({ q, g: d + MARGIN })), ...(inp.blocked ?? []).map((q) => ({ q, g: d }))];
  const lenFor = (w: number) => Math.max(SLAB_MIN, Math.min(SLAB_MAX, need / Math.max(1, fl) / w));
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  const okU = !any || !!inp.allowed.U;
  const okSlab = !any || inp.allowed.slab;
  const okL = !any || inp.allowed.L;
  const okPt = !any || inp.allowed.point;
  let raw: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  if (role.kind === 'head') {
    const degs = [...new Set(inp.site.edges.filter((e) => e.kind === 'street' && dist(e.a, role.at!) + dist(e.b, role.at!) < e.length + 60).map((e) => Math.round(e.dirDeg)))].slice(0, 2);
    raw = polygons(area, soft, inp.trees, role.at!, degs.length ? degs : [0], HEAD_DIA).slice(0, 6);
    // zuerst die Umrisse in den Fluchten (Darmstadt: Fünfeck mit drei Kanten an den drei Straßen)
    for (const q of inp.headShapes ?? []) {
      const c = q.reduce((s, p) => add(s, mul(p, 1 / q.length)), { x: 0, y: 0 });
      if (!q.every((p) => pointInPolygon(p, area) || distToPolygonBoundary(p, area) < 0.3)) continue;
      raw.unshift({ kind: 'polygon', bars: [q], points: [c], area: polygonArea(q) });
    }
  } else if (role.kind === 'street' || role.kind === 'firewall' || role.kind === 'rand') {
    const e = role.edge!;
    const deg = role.deg!;
    const w = dep(deg);
    // Lage an der eingerückten Flucht: Seite der Fläche, die der Kante am nächsten liegt
    const [t0, t1] = lateralRange(area, deg);
    const edgeT = dot(e.a, nrmOf(deg));
    const t = Math.abs(edgeT - t0) < Math.abs(edgeT - t1) ? t0 + w / 2 + 0.05 : t1 - w / 2 - 0.05;
    if (okSlab) raw.push(...slabs(area, soft, inp.trees, deg, [t], w, lenFor(w)));
    if (okU && role.kind === 'street') raw.push(...yous(area, soft, inp.trees, deg, t, dep, need / fl, inwardOf(area, e), touchesWall(e.a) && touchesWall(e.b) ? Infinity : SLAB_MAX));
    if (okL && (role.kind === 'street' || role.kind === 'rand')) raw.push(...ells(area, soft, inp.trees, deg, [t], [norm180(deg + 90), ...streetDegs(inp, deg)], dep, need / fl, inwardOf(area, e)));
  } else if (role.kind === 'corner') {
    // Schenkel an den beiden Kanten der Ecke, Knie am Auslöser; Straßenecke nur an Straßen, Gegenwinkel an jeder Kante
    // Bugbau (Jury 15.12.2026): Winkel mit gekappter Spitze folgt beiden Kanten in die Spitze, statt freistehendem Vieleck
    if (role.id.startsWith('bug')) raw.push(...bowFigures(inp, role.at!, area, soft, need / fl));
    else raw.push(...cornerElls(inp, role.at!, area, soft, d, need / fl, !role.id.startsWith('gegen')));
  } else {
    // Füllung: Riegel in den Ordnungssystemen, Punkthäuser, Winkel
    const degs = inp.site.systems.flatMap((s) => [norm180(s), norm180(s + 90)]).slice(0, 4);
    if (okSlab) for (const deg of degs) raw.push(...slabs(area, soft, inp.trees, deg, spread(area, deg, dep(deg), 5), dep(deg), lenFor(dep(deg))));
    if (okPt) for (const deg of degs.slice(0, 2)) raw.push(...slabs(area, soft, inp.trees, deg, spread(area, deg, POINT_SIDE, 5), POINT_SIDE, POINT_SIDE, 'point'));
    if (okL) for (const deg of degs.slice(0, 2)) raw.push(...ells(area, soft, inp.trees, deg, spread(area, deg, dep(deg), 3), [norm180(deg + 90)], dep, need / fl, null));
  }
  return raw.map((h) => ({ ...h, role, floors: fl }));
}

/**
 * U aus drei Riegeln: Rücken A an der Flucht (ganze freie Strecke bis SLAB_MAX), zwei Schenkel in Richtung degB an beiden Enden
 * nach innen (Blockrandabschnitt, offener Hof). Schenkellänge nach Bedarf, je ≥ LEG_MIN.
 */
function yous(area: V[], soft: { q: V[]; g: number }[], trees: SolitaireTree[], degA: number, t: number, dep: (deg: number) => number, need: number, inward: V, maxSpan = SLAB_MAX): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const dA = dirOf(degA), nA = nrmOf(degA);
  const degB = norm180(degA + 90);
  const dB = dirOf(degB), nB = nrmOf(degB);
  // Rücken und Schenkel mit eigener Tiefe nach der Orientierung; der Rücken läuft über die Knie
  const wA = dep(degA), wB = dep(degB);
  const inp = { area, soft, trees };
  const sg = dot(inward, dB) >= 0 ? 1 : -1;
  for (const [s0, s1] of joined(freeIntervals(inp, degA, t, wA))) {
    // zwischen zwei Brandwänden läuft der Rücken von Wand zu Wand (Blockschluss)
    const span = Math.min(s1 - s0, maxSpan);
    // der Hof zwischen den Schenkeln: mindestens so breit wie tief (C4), sonst kein U
    if (span < 2 * wB + 2 * LEG_MIN) continue;
    for (const a0 of s1 - s0 - span < 2 ? [s0] : [s0, s1 - span]) {
      const legs: { K: V; avail: number }[] = [];
      for (const sK of [a0 + wB / 2, a0 + span - wB / 2]) {
        const K = add(mul(dA, sK), mul(nA, t));
        const tB = dot(K, nB), sB = dot(K, dB);
        const iv = joined(freeIntervals(inp, degB, tB, wB)).find(([a, b]) => a <= sB - wA / 2 + 0.01 && b >= sB + wA / 2 - 0.01);
        if (!iv) break;
        const avail = sg > 0 ? iv[1] - (sB + wA / 2) : sB - wA / 2 - iv[0];
        if (avail < LEG_MIN) break;
        legs.push({ K, avail });
      }
      if (legs.length < 2) continue;
      const back = span * wA;
      const LB = Math.max(LEG_MIN, Math.min(legs[0].avail, legs[1].avail, (need - back) / 2 / wB));
      const bars = [barRect(degA, t, wA, a0, a0 + span)];
      const pts: V[] = [];
      legs.forEach(({ K }, i) => {
        const tB = dot(K, nB), sB = dot(K, dB);
        const b0 = sg > 0 ? sB + wA / 2 : sB - wA / 2 - LB;
        bars.push(barRect(degB, tB, wB, b0, b0 + LB));
        const tip = add(mul(dB, sg > 0 ? b0 + LB : b0), mul(nB, tB));
        if (i === 0) pts.push(tip, K);
        else pts.push(K, tip);
      });
      out.push({ kind: 'U', bars, points: pts, widths: [wA, wB, wB], area: back + 2 * LB * wB });
    }
  }
  return out;
}

/** Richtungen der übrigen Straßen, die mit deg einen planbaren Winkel bilden */
function streetDegs(inp: EnsembleInput, deg: number): number[] {
  return inp.site.edges.filter((e) => e.kind === 'street').map((e) => e.dirDeg).filter((d) => { const x = Math.abs(norm180(d - deg)); return Math.min(x, 180 - x) >= 75 && Math.min(x, 180 - x) < 88; });
}

/** Richtung von der Kante in die Fläche */
function inwardOf(area: V[], e: { a: V; b: V }): V {
  const c = area.reduce((s, p) => add(s, mul(p, 1 / area.length)), { x: 0, y: 0 });
  const m = mul(add(e.a, e.b), 0.5);
  const d = sub(c, m);
  const L = Math.hypot(d.x, d.y) || 1;
  return mul(d, 1 / L);
}

// ---------------------------------------------------------------------------------------------------------------------------
// E3: Strahlsuche

/**
 * Exedra (Freiraumjury 15.12.2026, halbrund): an einem gekrümmten Rand (≥ 4 Kanten der bebaubaren Fläche ohne Straße, Drehung
 * ≥ 100°) eine geknickte Kette aus drei Riegeln mit Gehrung, die dem Rand folgt – die Mitte öffnet sich zur Straße und bleibt
 * besonnt, statt dass ein Riegel an der Straße sie verschattet. Länge nach Bedarf, mittig im Bogen.
 */
function exedras(inp: EnsembleInput, area: V[], soft: { q: V[]; g: number }[], needFoot: number): Omit<EnsembleHouse, 'role' | 'floors'>[] {
  const streets = inp.site.edges.filter((e) => e.kind === 'street');
  if (!streets.length) return [];
  // nur gegenüber einer langen Straßenkante (halbrund: Durchmesser an der Straße); am kurzen Straßenstück (rund) stößt der
  // Rest sonst als Riegel in die Öffnung
  const zd = Math.max(...inp.zone.flatMap((p) => inp.zone.map((q) => dist(p, q))));
  if (Math.max(...streets.map((e) => e.length)) < 0.6 * zd) return [];
  const a = ensureCCW(area);
  const n = a.length;
  if (n < 6) return [];
  const far = (p: V) => Math.min(...streets.map((e) => distPointSegment(p, e.a, e.b))) > 8;
  // längster zusammenhängender Lauf von Ecken fern der Straße
  let best: V[] = [];
  for (let i = 0; i < n; i++) {
    if (!far(a[i]) || far(a[(i - 1 + n) % n])) continue;
    const run: V[] = [];
    for (let j = 0; j < n && far(a[(i + j) % n]); j++) run.push(a[(i + j) % n]);
    if (run.length > best.length) best = run;
  }
  if (best.length < 5) return [];
  let turn = 0;
  for (let i = 1; i + 1 < best.length; i++) {
    const u = sub(best[i], best[i - 1]), v = sub(best[i + 1], best[i]);
    turn += Math.abs(Math.atan2(u.x * v.y - u.y * v.x, dot(u, v)));
  }
  if ((turn * 180) / Math.PI < 100) return [];
  const c = a.reduce((s2, p) => add(s2, mul(p, 1 / n)), { x: 0, y: 0 });
  const out: Omit<EnsembleHouse, 'role' | 'floors'>[] = [];
  const seg = best.slice(1).map((p, i) => dist(p, best[i]));
  const L = seg.reduce((t, x) => t + x, 0);
  const at = (s0: number) => { let r = s0; for (let i = 0; i < seg.length; i++) { if (r <= seg[i] || i === seg.length - 1) return add(best[i], mul(sub(best[i + 1], best[i]), Math.min(1, r / (seg[i] || 1)))); r -= seg[i]; } return best[best.length - 1]; };
  for (const w of [...new Set([depthFor(inp, 0), 12, 14])]) {
    for (const nb of [3, 4, 5]) for (const share of [1, 0.85, 0.7]) {
      const want = Math.min(L, Math.max(40, (needFoot / w) * share));
      const s0 = (L - want) / 2;
      const raw = Array.from({ length: nb + 1 }, (_, k) => at(s0 + (k * want) / nb));
      // nach innen um die halbe Tiefe (Richtung Schwerpunkt; am Bogen ≈ senkrecht zum Rand), an den Enden notfalls weiter
      for (const extra of [0.2, 1.2, 2.5, 4, 6]) {
        const pts = raw.map((p) => add(p, mul(norm(sub(c, p)), w / 2 + extra)));
        const bars = mitredParts(pts, false, w).map((q) => ensureCCW(q.quad));
        if (bars.length !== nb) continue;
        if (!bars.every((q) => polygonInside(q, a, 0.3) && soft.every((o) => polygonDistance(q, o.q) >= o.g - 0.05) && !inp.trees.some((t) => pointInPolygon(t, q)))) continue;
        // wie im Generator teilbar (ensembleLayout), sonst baut er still seine eigene Lösung statt der Variante
        const plen = pts.slice(1).reduce((t, p, i) => t + dist(p, pts[i]), 0);
        const segs = segmentRun(pts, false, w, DEFAULT_BLOCK_PLAN_CONFIG, undefined, { keepEnds: true }) ?? segmentRun(pts, false, w, DEFAULT_BLOCK_PLAN_CONFIG, undefined, {});
        if (!segs?.length || segs.reduce((t, bl) => t + bl.centerline.slice(1).reduce((u, p, i) => u + dist(p, bl.centerline[i]), 0), 0) < 0.92 * plen) continue;
        const foot = bars.reduce((t, q) => t + polygonArea(q), 0);
        out.push({ kind: 'knick', bars, points: pts, widths: bars.map(() => w), area: foot });
        break;
      }
    }
  }
  return out;
}

/** Gebäude in der Form der Lageregeln */
export function asSiteBuilding(h: EnsembleHouse): SiteBuilding {
  const parts = h.bars.map((q) => {
    const a = q[0], b = q[1];
    const L = dist(a, b) || 1;
    return { quad: q, dir: mul(sub(b, a), 1 / L) };
  });
  const shape = h.kind === 'slab' ? 'slab' : h.kind === 'point' ? 'point' : h.kind === 'polygon' ? 'polygon' : h.kind === 'U' ? 'U' : 'L';
  return { shape, points: h.points, closed: false, parts };
}

interface State extends Placed {
  cover: Cover;
  gfa: number;
  used: Set<string>;
  score: number;
  detail: Record<string, number>;
  done: boolean;
}

/**
 * Belegung für die Vorprüfung „Rest unterbringbar“ (§9.5): Zellen der Zone, die ein gesetztes Haus mit Abstand `gap` sperrt
 * (Begrenzungsrechteck, billig). Je Zustand eine Maske; ein Kandidat zählt nur die Zellen, die er neu sperrt.
 */
interface Cover {
  mask: Uint8Array;
  free: number;
}

function boxCells(site: SiteContext, q: V[], gap: number): [number, number, number, number] {
  const r = site.raster;
  let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
  for (const p of q) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); e = Math.max(e, p.y); }
  return [
    Math.max(0, Math.floor((a - gap - r.x0) / r.cell)),
    Math.max(0, Math.floor((b - gap - r.y0) / r.cell)),
    Math.min(r.nx - 1, Math.floor((c + gap - r.x0) / r.cell)),
    Math.min(r.ny - 1, Math.floor((e + gap - r.y0) / r.cell)),
  ];
}

/** Stempel je Zelle (statt einer Menge je Kandidat) */
let STAMP = new Int32Array(0);
let STAMP_TAG = 0;

function rootCover(site: SiteContext): Cover {
  const r = site.raster;
  let free = 0;
  for (let k = 0; k < r.free.length; k++) if (r.free[k] === FREE) free++;
  return { mask: new Uint8Array(r.free.length), free };
}

/** neu gesperrte freie Zellen durch die Körper `bars` (mit `apply`: in die Maske eintragen) */
function coverDelta(site: SiteContext, cov: Cover, bars: V[][], gap: number, apply = false): number {
  const r = site.raster;
  let n = 0;
  const N = r.free.length;
  if (STAMP.length < N) STAMP = new Int32Array(N);
  const tag = ++STAMP_TAG;
  for (const q of bars) {
    const [i0, j0, i1, j1] = boxCells(site, q, gap);
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const k = j * r.nx + i;
        if (r.free[k] !== FREE || cov.mask[k]) continue;
        if (apply) {
          cov.mask[k] = 1;
          n++;
        } else if (STAMP[k] !== tag) {
          STAMP[k] = tag;
          n++;
        }
      }
  }
  return n;
}

/**
 * Tiefe eines Riegels/Schenkels nach der Orientierung seiner Längsfassaden (Nutzer 14.12.2026): Fassaden nach Süd und Nord
 * (Längsachse Ost–West) schlanker – die Nordseite bekommt Licht nur durch die Wohnung von Süden; Fassaden nach Ost und West
 * (Längsachse Nord–Süd) tiefer – beide Seiten haben Sonne. Dazwischen nach sin² des Winkels der Achse gegen Nord, auf 0,25 m.
 */
export function depthFor(inp: Pick<EnsembleInput, 'depth' | 'site' | 'depthSpread'>, deg: number): number {
  const spread = inp.depthSpread ?? DEPTH_SPREAD;
  if (!spread) return inp.depth;
  const n = inp.site.sun.south;
  const L = Math.hypot(n.x, n.y) || 1;
  const s = Math.abs(dot(dirOf(deg), { x: n.x / L, y: n.y / L }));
  // s = 1: Achse Nord–Süd (Fassaden Ost/West) → tief; s = 0: Achse Ost–West (Fassaden Süd/Nord) → schlank
  const w = inp.depth - spread + 2 * spread * s * s;
  return Math.round(w * 4) / 4;
}

/**
 * Bewertung fertiger Gebäude (Ziel, Lage S1, Freiraum S2, Zahl der Häuser) – dieselbe für Ensembles und für die Wahl der
 * bisherigen Suche (Eichung, Prüflauf). Kontext mit `withSite`.
 */
export function scoreBuildings(inp: Pick<EnsembleInput, 'target'> & { zone?: V[] }, sb: SiteBuilding[], fl: number[], gfa: number, space = true): { score: number; detail: Record<string, number> } {
  const detail: Record<string, number> = {};
  const T = inp.target;
  const err = Math.abs(gfa - T) / T;
  const target = err + Math.max(0, err - TARGET_SOFT);
  detail.ziel = target;
  const lage = siteTerms(sb, fl, detail, true);
  const raum = space ? siteSpace(sb, fl, detail, false, true) : 0;
  // keine zu kleinen Häuser (Nutzer 14.12.2026): vier frei, auf großen Zonen eines je 3000 m² (Blockrand mit Fugen)
  const free = Math.max(4, inp.zone ? Math.round(Math.abs(polygonArea(inp.zone)) / 3000) : 4);
  const many = Math.max(0, new Set(buildingGroups(sb)).size - free) * HOUSE_MALUS;
  if (many) detail.haeuser = many;
  return { score: target + lage + raum + many, detail };
}

/** Bewertung eines (Teil-)Ensembles: fertig wie `scoreBuildings`; offen mit Vorprüfung des Rests, ohne B1/B5 und S2 */
function scoreState(inp: EnsembleInput, s: Pick<State, 'houses' | 'gfa'>, f: number, final: boolean, freeAfter = 0): { score: number; detail: Record<string, number> } {
  const sb = s.houses.map(asSiteBuilding);
  const fl = s.houses.map((h) => h.floors);
  if (final) return scoreBuildings(inp, sb, fl, s.gfa);
  const detail: Record<string, number> = {};
  const T = inp.target;
  // offen: Überschuss zählt, Fehlbetrag nur, soweit der Rest neben den gesetzten Häusern keinen Platz mehr hat
  const rem = T - s.gfa;
  const over = Math.max(0, -rem) / T;
  const cell = inp.site.raster.cell;
  const cap = rem > 0 ? freeAfter * cell * cell * REST_COVER * f : 0;
  const target = over + Math.max(0, rem - cap) / T;
  detail.ziel = target;
  let lage = siteTerms(sb, fl, detail, true);
  // Straßen und Ecken fassen die folgenden Häuser noch – nicht vorzeitig bestrafen (der Kopf ginge sonst im Strahl verloren)
  // E9 (Stummel) erst am fertigen Ensemble: im Strahl verdrängte es sonst ganze Zweige ohne Winkel
  for (const k of ['B1', 'B5', 'E9']) if (detail[k]) { lage -= detail[k]; delete detail[k]; }
  const many = Math.max(0, s.houses.length - 4) * HOUSE_MALUS;
  return { score: target + lage + many, detail };
}

/**
 * Riegel → Winkel (Nutzer 14.12.2026, §12.7: „das blaue Gebäude könnte auch noch ein L-Winkel sein, dann wäre der Freiraum noch
 * besser gefasst“): je Riegel an Straße oder als Füllung ein Winkel gleicher Grundfläche auf derselben Flucht, zweiter Schenkel
 * zur Zonenmitte, neben den übrigen Häusern (Abstandsflächen). Je Riegel die zwei mit der passendsten Fläche.
 */
/**
 * Hoföffnung (Freiraumjury B, Runde 6, gross: „der Block kehrt der Stadt den Rücken“): im geschlossenen Block wird der Riegel an
 * der längsten Straße in der Mitte um 18 m geöffnet (Fuge) oder an einem Ende gekürzt – Hof und Adresse liegen im Blick der Straße.
 * Die fehlende Fläche tragen zusätzliche Geschosse der übrigen Häuser (niedrigste zuerst, höchstens `hi`).
 */
function courtOpenings(inp: EnsembleInput, e: { houses: EnsembleHouse[]; gfa: number }): { houses: EnsembleHouse[]; gfa: number }[] {
  if (e.houses.length < 4 || e.houses.filter((h) => h.role.kind === 'corner').length < 3) return [];
  const streets = inp.site.edges.filter((x) => x.kind === 'street');
  if (!streets.length) return [];
  const main = streets.reduce((b, x) => (x.length > b.length ? x : b));
  const GAP = 18;
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  e.houses.forEach((h, i) => {
    if (h.kind !== 'slab' || h.points.length !== 2) return;
    const [a, b] = h.points;
    const L = dist(a, b), w = h.widths?.[0] ?? depthFor(inp, 0);
    // an der Hauptstraße: Achse parallel und nah
    const md = mul(add(a, b), 0.5);
    if (distPointSegment(md, main.a, main.b) > inp.setback(H(inp, h.floors)) + w + 4) return;
    const u = norm(sub(b, a));
    const mu = norm(sub(main.b, main.a));
    if (Math.abs(u.x * mu.y - u.y * mu.x) > 0.2) return;
    const parts: V[][] = [];
    if ((L - GAP) / 2 >= SLAB_MIN) parts.push([a, add(a, mul(u, (L - GAP) / 2))], [add(b, mul(u, -(L - GAP) / 2)), b]);
    const variants: V[][][] = parts.length ? [parts] : [];
    if (L - GAP >= SLAB_MIN) variants.push([[a, add(a, mul(u, L - GAP))]], [[add(a, mul(u, GAP)), b]]);
    for (const segs of variants) {
      const pieces: EnsembleHouse[] = segs.map((pts, k) => {
        const bars = mitredParts(pts, false, w).map((q) => ensureCCW(q.quad));
        return { ...h, role: { ...h.role, id: `${h.role.id}~hof${k}` }, points: pts, bars, widths: [w], area: bars.reduce((t, q) => t + polygonArea(q), 0) };
      });
      if (pieces.some((x) => x.bars.length !== 1)) continue;
      const houses = [...e.houses.slice(0, i), ...pieces, ...e.houses.slice(i + 1)].map((x) => ({ ...x }));
      let gfa = houses.reduce((t, x) => t + x.area * x.floors, 0);
      for (let guard = 0; guard < 40 && gfa < inp.target; guard++) {
        const c = houses.filter((x) => x.role.kind !== 'head' && x.floors < inp.hi).sort((p, q) => p.floors - q.floors || q.area - p.area)[0];
        if (!c) break;
        c.floors++;
        gfa += c.area;
      }
      if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
      out.push({ houses, gfa });
    }
  });
  return out;
}

function wrapSlabs(inp: EnsembleInput, e: Pick<Ensemble, 'houses' | 'gfa'>): { houses: EnsembleHouse[]; gfa: number }[] {
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const any = inp.allowed.point || inp.allowed.slab || inp.allowed.L || !!inp.allowed.U;
  if (any && !inp.allowed.L) return out;
  const zc = inp.zone.reduce((a, p) => add(a, mul(p, 1 / inp.zone.length)), { x: 0, y: 0 });
  const dep = (deg: number) => depthFor(inp, deg);
  e.houses.forEach((h, i) => {
    if (h.kind !== 'slab' || (h.role.kind !== 'street' && h.role.kind !== 'fill') || h.points.length < 2) return;
    const [p0, p1] = h.points;
    const deg = norm180((Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI);
    const dA = dirOf(deg), nA = nrmOf(deg);
    const t = dot(p0, nA);
    const d = inp.setback(H(inp, h.floors));
    const area = inp.areaFor(d, false);
    if (!area) return;
    const soft = e.houses
      .filter((_, j) => j !== i)
      .flatMap((o) => [...o.bars, ...o.bars.flatMap((q) => wallRects(q, inp.setback(H(inp, o.floors))))])
      .map((q) => ({ q, g: d + MARGIN }));
    const mid = mul(add(p0, p1), 0.5);
    const to = sub(zc, mid);
    const L = Math.hypot(to.x, to.y) || 1;
    const a0 = Math.min(dot(p0, dA), dot(p1, dA)), a1 = Math.max(dot(p0, dA), dot(p1, dA));

    const cs = ells(area, soft, inp.trees, deg, [t], [norm180(deg + 90)], dep, h.area, mul(to, 1 / L), KNEE_SHIFTS)
      .filter((c) => {
        const ss = c.bars[0].map((p) => dot(p, dA));
        const lo = Math.max(a0, Math.min(...ss)), hi = Math.min(a1, Math.max(...ss));
        return hi - lo >= 0.6 * (a1 - a0);
      })
      .sort((x, y) => Math.abs(x.area - h.area) - Math.abs(y.area - h.area))
      .slice(0, 2);
    for (const c of cs) {
      const houses = e.houses.slice();
      houses[i] = { ...c, role: h.role, floors: h.floors };
      out.push({ houses, gfa: e.gfa + (c.area - h.area) * h.floors });
    }
  });
  return out;
}

/**
 * Ziel nachschärfen (Jury 15.12.2026, L-förmig GFZ 1,57): liegt ein Ensemble unter dem Ziel, wird der freie Schenkel eines
 * Winkels um die fehlende Fläche verlängert – innerhalb der bebaubaren Fläche und mit Abstandsflächen zu den Nachbarhäusern.
 */
/**
 * Kopf in der Spitze (Wettbewerbsjury 15.12.2026, Darmstadt: „Park als Restkeil ohne Kante – frei stehender Kopfbau 4–5 G an der
 * Spitze, auf der Straßenflucht, wegen des spitzen Winkels nicht angebaut“): an einer freien spitzen Ecke (25–65°) mit Straße ein
 * Riegel auf der Flucht, so weit in die Spitze wie möglich; die übrigen Häuser geben die Fläche ab (Geschosse, gierig).
 */
function tipHeads(inp: EnsembleInput, e: Pick<Ensemble, 'houses' | 'gfa'>): { houses: EnsembleHouse[]; gfa: number }[] {
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const z = ensureCCW(inp.zone), n = z.length;
  const streetSeg = (p: V, q: V) => inp.site.edges.some((ed) => ed.kind === 'street' && distPointSegment(mul(add(p, q), 0.5), ed.a, ed.b) < 1);
  for (let i = 0; i < n; i++) {
    const T = z[i], A = z[(i - 1 + n) % n], B = z[(i + 1) % n];
    const ang = interiorAngle(A, T, B);
    if (ang < 25 || ang > 65) continue;
    // frei: kein Haus näher als 12 m an der Spitze (der Kopf hält zu den Nachbarn die Abstandsflächen)
    if (e.houses.some((h) => h.bars.some((q) => distToPolygonBoundary(T, q) < 12 || pointInPolygon(T, q)))) continue;
    for (const [Q, onStreet] of [[A, streetSeg(A, T)], [B, streetSeg(T, B)]] as [V, boolean][]) {
      if (!onStreet) continue;
      for (const fh of [4, 5]) {
        if (fh < inp.lo - 1 || fh > inp.hi) continue;
        const d = inp.setback(H(inp, fh));
        const raw = inp.areaFor(d, true);
        if (!raw || raw.length < 3) continue;
        const a = ensureCCW(raw);
        const u = norm(sub(Q, T));
        let nn = { x: -u.y, y: u.x };
        const R = Q === A ? B : A;
        if (dot(sub(R, T), nn) < 0) nn = mul(nn, -1);
        const D = depthFor(inp, Math.atan2(u.y, u.x) * (180 / Math.PI));
        // Flucht = Kante der bebaubaren Fläche an dieser Straße (bündig)
        const t0 = Math.min(...a.map((p) => dot(sub(p, T), nn)));
        for (const W of [18, 24]) {
          let got: V[] | null = null;
          for (let s0 = 0; s0 < Math.min(80, dist(T, Q) - W) && !got; s0 += 1) {
            const o = add(T, add(mul(u, s0), mul(nn, t0 + 0.05)));
            const q = [o, add(o, mul(u, W)), add(o, add(mul(u, W), mul(nn, D))), add(o, mul(nn, D))];
            if (polygonInside(q, a, 0.1)) got = ensureCCW(q);
          }
          if (!got || inp.trees.some((t) => pointInPolygon(t, got!))) continue;
          const q = got;
          // ein Riegel auf derselben Flucht, der dem Kopf zu nahe steht, wird von der Spitze her gekürzt (Jury: Fuge ≈ 12 m als Eingang)
          const houses: EnsembleHouse[] = [];
          let gfa0 = 0, bad = false;
          for (const h of e.houses) {
            const need = d + inp.setback(H(inp, h.floors));
            const gap0 = Math.min(...h.bars.map((b) => polygonDistance(q, b)));
            if (gap0 >= need - 0.1) { houses.push({ ...h }); gfa0 += h.area * h.floors; continue; }
            const b = h.bars[0];
            const dir = norm(sub(h.points[h.points.length - 1], h.points[0]));
            if (h.kind !== 'slab' || h.bars.length !== 1 || Math.abs(dot(dir, u)) < 0.98) { bad = true; break; }
            const sMin = Math.min(...b.map((p) => dot(sub(p, T), u)));
            const cut = Math.max(...q.map((p) => dot(sub(p, T), u))) + need + 0.3 - sMin;
            // zuerst verschieben (die Flucht bleibt geschlossen), wenn zur anderen Seite Platz ist
            const dOwn = inp.setback(H(inp, h.floors));
            const aOwn = inp.areaFor(dOwn, true);
            const mb = b.map((p) => add(p, mul(u, cut)));
            if (aOwn && polygonInside(mb, ensureCCW(aOwn), 0.1) && e.houses.every((o) => o === h || o.bars.every((ob) => polygonDistance(mb, ob) >= dOwn + inp.setback(H(inp, o.floors)) - 0.1))) {
              const nh = { ...h, bars: [ensureCCW(mb)], points: h.points.map((p) => add(p, mul(u, cut))) };
              houses.push(nh);
              gfa0 += nh.area * nh.floors;
              continue;
            }
            const nb = b.map((p) => (dot(sub(p, T), u) < sMin + 0.5 ? add(p, mul(u, cut)) : p));
            const L = Math.max(...nb.map((p) => dot(sub(p, T), u))) - Math.min(...nb.map((p) => dot(sub(p, T), u)));
            if (L < 20 || polygonDistance(q, nb) < need - 0.1) { bad = true; break; }
            const pts = h.points.map((p) => (dot(sub(p, T), u) < sMin + D ? add(p, mul(u, cut)) : p));
            const nh = { ...h, bars: [ensureCCW(nb)], points: pts, area: polygonArea(nb) };
            houses.push(nh);
            gfa0 += nh.area * nh.floors;
          }
          if (bad) continue;
          const m0 = mul(add(q[0], q[3]), 0.5), m1 = mul(add(q[1], q[2]), 0.5);
          const head: EnsembleHouse = { kind: 'slab', bars: [q], points: [m0, m1], widths: [D], area: polygonArea(q), role: { kind: 'head', id: `spitze@${T.x.toFixed(0)},${T.y.toFixed(0)}`, at: T } as Role, floors: fh };
          // Fläche abgeben: gierig ein Geschoss weniger bei dem Haus, das dem Ziel am nächsten bringt
          let gfa = gfa0 + head.area * fh;
          for (let guard = 0; guard < 12 && gfa > inp.target * (1 + TARGET_SOFT / 2); guard++) {
            let bi = -1, be = Infinity;
            houses.forEach((h, j) => {
              if (h.floors <= Math.max(3, inp.lo - 1)) return;
              const ee = Math.abs(gfa - h.area - inp.target);
              if (ee < be) { be = ee; bi = j; }
            });
            if (bi < 0) break;
            houses[bi] = { ...houses[bi], floors: houses[bi].floors - 1 };
            gfa -= houses[bi].area;
          }
          if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
          const all = [...houses, head];
          if (!joinLegal(all.flatMap((h) => h.bars.map((b) => ({ q: b, d: inp.setback(H(inp, h.floors)) }))))) continue;
          out.push({ houses: all, gfa });
        }
      }
    }
  }
  return out;
}

/**
 * Hakenende (Jury A 15.12.2026, spitze): ein Riegel knickt an einem Ende mit einem kurzen Schenkel (12–15 m) zur Mitte ab und
 * fasst eine offene Seite, ohne sie zu schließen
 */
function hookEnds(inp: EnsembleInput, e: Pick<Ensemble, 'houses' | 'gfa'>): { houses: EnsembleHouse[]; gfa: number }[] {
  if (!(inp.allowed.L || !(inp.allowed.point || inp.allowed.slab || inp.allowed.U))) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const all = e.houses.flatMap((h) => h.bars.flat());
  const c = mul(all.reduce((a, p) => add(a, p), { x: 0, y: 0 }), 1 / Math.max(1, all.length));
  let enc0: number | undefined;
  e.houses.forEach((h, hi) => {
    if (h.kind !== 'slab' || h.bars.length !== 1 || h.points.length !== 2) return;
    const p0 = h.points[0], p1 = h.points[1], len = dist(p0, p1);
    if (len < 30) return;
    const u = mul(sub(p1, p0), 1 / len);
    let n = { x: -u.y, y: u.x };
    if (dot(sub(c, p0), n) < 0) n = mul(n, -1);
    const w = h.widths?.[0] ?? depthFor(inp, 0);
    const P = (sv: number, tv: number) => add(p0, add(mul(u, sv), mul(n, tv)));
    const area = inp.areaFor(inp.setback(H(inp, h.floors)), false);
    if (!area) return;
    const a = ensureCCW(area);
    for (const atEnd of [false, true])
      for (const L of [12, 15]) {
        const sa = atEnd ? len - w : 0, sb = atEnd ? len : w;
        const leg = ensureCCW([P(sa, w / 2), P(sb, w / 2), P(sb, w / 2 + L), P(sa, w / 2 + L)]);
        if (!polygonInside(leg, a, 0.1) || inp.trees.some((t) => pointInPolygon(t, leg))) continue;
        // nicht auf der Südseite der Mitte (Azimut 120–240° verschattet sie; Jury A 15.12.2026: 135–225°, spitze braucht den Rand)
        const lc = mul(leg.reduce((x, p) => add(x, p), { x: 0, y: 0 }), 1 / leg.length), dl = sub(lc, c), rl = Math.hypot(dl.x, dl.y) || 1;
        if (dot(dl, inp.site.sun.south) / rl > Math.cos((60 * Math.PI) / 180)) continue;
        const sk = atEnd ? len - w / 2 : w / 2;
        const pts = atEnd ? [p0, P(sk, 0), P(sk, w / 2 + L)] : [P(sk, w / 2 + L), P(sk, 0), p1];
        const nh: EnsembleHouse = { ...h, kind: 'L', bars: atEnd ? [h.bars[0], leg] : [leg, h.bars[0]], points: pts, widths: [w, w], area: h.area + w * L };
        const houses = e.houses.map((o, j) => (j === hi ? nh : o));
        let gfa = e.gfa + w * L * h.floors;
        for (let guard = 0; guard < 8 && gfa > inp.target * (1 + TARGET_SOFT / 2); guard++) {
          let bi = -1, be = Infinity;
          houses.forEach((o, j) => {
            if (o.floors <= Math.max(3, inp.lo)) return;
            const ee = Math.abs(gfa - o.area - inp.target);
            if (ee < be) { be = ee; bi = j; }
          });
          if (bi < 0) break;
          houses[bi] = { ...houses[bi], floors: houses[bi].floors - 1 };
          gfa -= houses[bi].area;
        }
        if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
        if (houses.some((o, j) => j !== hi && o.bars.some((q) => polygonDistance(q, leg) < inp.setback(H(inp, houses[hi].floors)) + inp.setback(H(inp, o.floors)) - 0.1))) continue;
        if (!joinLegal(houses.flatMap((x) => x.bars.map((q) => ({ q, d: inp.setback(H(inp, x.floors)) }))))) continue;
        // nur wenn der Haken die Mitte deutlich besser fasst (Jury A: Fassung + 5 Punkte)
        enc0 ??= mainEnclosed(e.houses.map(asSiteBuilding));
        if (mainEnclosed(houses.map(asSiteBuilding)) < enc0 + 0.05) continue;
        out.push({ houses, gfa });
      }
  });
  return out;
}

/**
 * Randfigur für Grundstücke mit einspringender Ecke (Jury A+B 15.12.2026, innen-eck, 2. Preis bei beiden): je Straße eine Zeile,
 * an Straßenenden, deren Nachbarkante nicht nach Süden zeigt, ein Schenkel entlang dieser Kante; die Südseite bleibt offen, die
 * Mitte liegt im Knick
 */
function rimFigures(inp: EnsembleInput): { houses: EnsembleHouse[]; gfa: number }[] {
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  const z = ensureCCW(inp.zone), zn = z.length;
  /* genau eine echte Innenecke (über 240°): kein flacher Knick (Jury B, knick-streifen), keine Z-Form mit zwei Ecken (Jury A, z-form) */
  const oneReflex = z.filter((p, i) => interiorAngle(z[(i - 1 + zn) % zn], p, z[(i + 1) % zn]) > 240).length === 1;
  /* spitze Drei-/Vierecke mit drei Straßen (Jury A, spitze): Kopf an der Spitze, Tor, Riegel; Süden offen */
  const threeStreets = inp.site.edges.filter((e) => e.kind === 'street').length >= 3 && zn <= 4;
  if (!(zn >= 5 && oneReflex) && !threeStreets) return out;
  const w = 12, S = inp.site.sun.south;
  for (let f = Math.max(inp.lo, 4); f <= Math.min(inp.hi, 6); f++) {
    const raw = inp.areaFor(inp.setback(H(inp, f)), false);
    if (!raw || raw.length < 3) continue;
    const a = ensureCCW(raw), n = a.length;
    const isStreet = (i: number) => {
      const p = a[i], q = a[(i + 1) % n], m = mul(add(p, q), 0.5), d = sub(q, p), L = Math.hypot(d.x, d.y) || 1;
      return inp.site.edges.some((e) => { const ed = sub(e.b, e.a), el = Math.hypot(ed.x, ed.y) || 1; return e.kind === 'street' && Math.abs((d.x * ed.y - d.y * ed.x) / (L * el)) < 0.1 && distPointSegment(m, e.a, e.b) < inp.setback(H(inp, f)) + e.half + 3; });
    };
    const inw = (i: number) => { const p = a[i], q = a[(i + 1) % n], d = sub(q, p), L = Math.hypot(d.x, d.y) || 1; return { u: mul(d, 1 / L), nrm: { x: -d.y / L, y: d.x / L }, L }; };
    const houses: EnsembleHouse[] = [];
    for (let i = 0; i < n; i++) {
      if (!isStreet(i)) continue;
      const { u, nrm, L } = inw(i);
      if (L < 12) continue;
      const trimAt = (vi: number, other: number) => {
        const th = (interiorAngle(a[(vi - 1 + n) % n], a[vi], a[(vi + 1) % n]) * Math.PI) / 180;
        if (!isStreet(other) || th >= Math.PI / 2 - 0.01) return th < Math.PI / 2 - 0.01 ? w / Math.tan(th) : 0;
        if (inw(other).L < L) return w / Math.sin(th);
        return th < Math.PI / 2 - 0.01 ? w / Math.tan(th) : 0;
      };
      const t0 = trimAt(i, (i - 1 + n) % n), t1 = trimAt((i + 1) % n, (i + 1) % n);
      if (L - t0 - t1 < 12) continue;
      const p = add(a[i], mul(u, t0)), q = sub(a[(i + 1) % n], mul(u, t1));
      if (threeStreets && !oneReflex) {
        // längste Straße geteilt: Kopf 14 m an der Straßenecke (+2 G, Jury A: Spitze betonen), Tor 15 m, Riegel bis zum Flächenziel
        const longest = [...Array(n).keys()].filter(isStreet).every((k) => inw(k).L <= L);
        const tipAtQ = isStreet((i + 1) % n), tipAtP = isStreet((i - 1 + n) % n);
        if (longest && (tipAtQ || tipAtP) && L - t0 - t1 > 60) {
          const s0 = tipAtQ ? q : p, dirIn = tipAtQ ? mul(u, -1) : u;
          const k0 = s0, k1 = add(s0, mul(dirIn, 14)), r0 = add(s0, mul(dirIn, 29));
          const rest = Math.max(20, L - t0 - t1 - 29);
          const r1 = add(r0, mul(dirIn, rest));
          const mk = (x: V, y: V) => ensureCCW([x, y, add(y, mul(nrm, w)), add(x, mul(nrm, w))]);
          houses.push({ kind: 'slab', bars: [mk(k0, k1)], points: [k0, k1], widths: [w], area: 14 * w, floors: Math.min(inp.hi, f + 2), role: { kind: 'street', id: `rand-kopf${i}`, deg: 0, at: k0 } } as unknown as EnsembleHouse);
          houses.push({ kind: 'slab', bars: [mk(r0, r1)], points: [r0, r1], widths: [w], area: rest * w, floors: f, role: { kind: 'street', id: `rand-riegel${i}`, deg: 0, at: r0 } } as unknown as EnsembleHouse);
          continue;
        }
      }
      const bars: V[][] = [[p, q, add(q, mul(nrm, w)), add(p, mul(nrm, w))]];
      // Schenkel an beiden Enden: Nachbarkante j, nicht Straße, Außennormale nicht nach Süden
      for (const [j, c, sgn] of [[(i + 1) % n, a[(i + 1) % n], 1], [(i - 1 + n) % n, a[i], -1]] as [number, V, number][]) {
        if (isStreet(j)) continue;
        const ej = inw(j);
        const out0 = mul(ej.nrm, -1);
        if (dot(out0, S) > 0.3) continue;
        // vom Eckpunkt c entlang der Kante j ins Innere der Kante
        const dir = sgn > 0 ? ej.u : mul(ej.u, -1);
        const len = Math.min(ej.L - w - 6, 36);
        if (len < 14) continue;
        const s0 = add(c, mul(dir, w)), s1 = add(c, mul(dir, w + len));
        bars.push([s0, s1, add(s1, mul(ej.nrm, w)), add(s0, mul(ej.nrm, w))]);
        void u;
      }
      const area = bars.reduce((t, b) => t + polygonArea(b), 0);
      houses.push({ kind: bars.length > 1 ? 'L' : 'slab', bars: bars.map((b) => ensureCCW(b)), points: [p, q], widths: bars.map(() => w), area, floors: f, role: { kind: 'street', id: `rand-strasse${i}`, deg: 0, at: mul(add(p, q), 0.5) } } as unknown as EnsembleHouse);
    }
    if (houses.length < 2) continue;
    // Geschosse: einheitlich, dann einzelne ±1 zum Ziel
    let gfa = houses.reduce((t, h) => t + h.area * h.floors, 0);
    for (let guard = 0; guard < 6 && Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT / 2; guard++) {
      const up = gfa < inp.target;
      let bi = -1, be = Math.abs(gfa - inp.target);
      houses.forEach((h, k) => { const nf = h.floors + (up ? 1 : -1); if (nf < inp.lo || nf > inp.hi) return; const ee = Math.abs(gfa + (up ? 1 : -1) * h.area - inp.target); if (ee < be) { be = ee; bi = k; } });
      if (bi < 0) break;
      gfa += (up ? 1 : -1) * houses[bi].area;
      houses[bi] = { ...houses[bi], floors: houses[bi].floors + (up ? 1 : -1) };
    }
    // zu viel Fläche: den Riegel bzw. die längste Zeile vom freien Ende her kürzen
    if (gfa > inp.target * (1 + TARGET_SOFT / 2)) {
      let bk = houses.findIndex((h) => h.role.id.startsWith('rand-riegel')), bl = 0;
      if (bk < 0) houses.forEach((h, k) => { const l = dist(h.bars[0][0], h.bars[0][1]); if (l > bl) { bl = l; bk = k; } });
      const h = houses[bk], pts = h.points;
      const len = dist(pts[0], pts[1]);
      const cut = Math.min(len - 14, (gfa - inp.target) / (h.floors * w));
      if (cut > 0) {
        const e = mul(sub(pts[1], pts[0]), (len - cut) / len), b0 = pts[0], b1 = add(pts[0], e);
        const nb = h.bars[0].map((pt) => { const tt = dot(sub(pt, b0), norm(sub(pts[1], pts[0]))); return tt > len - cut + 0.01 ? sub(pt, mul(norm(sub(pts[1], pts[0])), cut)) : pt; });
        const area = polygonArea(nb);
        gfa += (area - h.area) * h.floors;
        houses[bk] = { ...h, bars: [ensureCCW(nb)], points: [b0, b1], area };
      }
    }
    // Feinabgleich: den längsten Schenkel auf das Ziel verlängern oder kürzen (± 8 m)
    {
      let bk = -1, bb = -1, bl = 0;
      houses.forEach((h, k) => h.bars.forEach((b, j) => { if (j === 0) return; const l = dist(b[0], b[1]); if (l > bl) { bl = l; bk = k; bb = j; } }));
      if (bk >= 0) {
        const h = houses[bk], b = h.bars[bb];
        const dl = Math.max(-8, Math.min(8, (inp.target - gfa) / (h.floors * w)));
        const d = sub(b[1], b[0]), L = Math.hypot(d.x, d.y) || 1, e = mul(d, dl / L);
        const nb = [b[0], add(b[1], e), add(b[2], e), b[3]];
        if (polygonInside(ensureCCW(nb), a, 0.1)) {
          const area = h.area - polygonArea(b) + polygonArea(nb);
          gfa += (area - h.area) * h.floors;
          houses[bk] = { ...h, bars: h.bars.map((q, j) => (j === bb ? ensureCCW(nb) : q)), area };
        }
      }
    }
    if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
    if (!houses.every((h) => h.bars.every((b) => polygonInside(b, a, 0.1)))) continue;
    if (!joinLegal(houses.flatMap((o) => o.bars.map((q) => ({ q, d: inp.setback(H(inp, o.floors)) }))))) continue;
    out.push({ houses, gfa });
  }
  return out;
}

/**
 * Eckbau betont (Jury A 15.12.2026, eckgrundstueck): ein rechtwinkliger Winkel an einer Ecke wird Eckhaus + zwei angebaute
 * Schenkel (eine Gruppe, `attachedGroups`); das Eckhaus steht ein bis zwei Geschosse höher, die übrigen Häuser geben die Fläche ab
 */
function cornerAccents(inp: EnsembleInput, e: Pick<Ensemble, 'houses' | 'gfa'>): { houses: EnsembleHouse[]; gfa: number }[] {
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  e.houses.forEach((h, hi) => {
    if (h.kind !== 'L' || h.role.kind !== 'corner' || h.bars.length !== 2 || h.points.length !== 3 || h.bars.some((q) => q.length !== 4)) return;
    const [A, K, B] = h.points;
    const uA = norm(sub(A, K)), uB = norm(sub(B, K));
    if (Math.abs(dot(uA, uB)) > 0.1) return;
    const wA = h.widths?.[0] ?? 12, wB = h.widths?.[1] ?? 12;
    const over = h.bars.findIndex((q) => pointInPolygon(K, ensureCCW(q)));
    if (over < 0) return;
    const uO = over === 0 ? uA : uB, wO = over === 0 ? wA : wB, wX = over === 0 ? wB : wA;
    const q = h.bars[over];
    const sK = (p: V) => dot(sub(p, K), uO);
    const knee = ensureCCW(q.map((p) => (sK(p) > wX / 2 ? add(p, mul(uO, wX / 2 - sK(p))) : p)));
    const rest = ensureCCW(q.map((p) => (sK(p) < wX / 2 ? add(p, mul(uO, wX / 2 - sK(p))) : p)));
    const endO = over === 0 ? A : B, endX = over === 0 ? B : A;
    if (dist(endO, K) - wX / 2 < LEG_MIN) return;
    const other = h.bars[1 - over];
    for (const up of [1, 2]) {
      const fk = Math.min(inp.hi + 1, h.floors + up);
      if (fk <= h.floors) continue;
      const hk: EnsembleHouse = { ...h, kind: 'point', bars: [knee], points: [K], widths: [wO], area: polygonArea(knee), floors: fk };
      const ho: EnsembleHouse = { ...h, kind: 'slab', bars: [rest], points: [add(K, mul(uO, wX / 2)), endO], widths: [wO], area: polygonArea(rest), floors: h.floors };
      const hx: EnsembleHouse = { ...h, kind: 'slab', bars: [other], points: [add(K, mul(norm(sub(endX, K)), wO / 2)), endX], widths: [wX], area: polygonArea(other), floors: h.floors };
      const houses = [...e.houses.slice(0, hi), hk, ho, hx, ...e.houses.slice(hi + 1)];
      let gfa = houses.reduce((t, x) => t + x.area * x.floors, 0);
      for (let guard = 0; guard < 8 && gfa > inp.target * (1 + TARGET_SOFT / 2); guard++) {
        let bj = -1, be = Infinity;
        houses.forEach((o, j) => {
          if (o === hk || o.floors <= Math.max(3, inp.lo)) return;
          const ee = Math.abs(gfa - o.area - inp.target);
          if (ee < be) { be = ee; bj = j; }
        });
        if (bj < 0) break;
        houses[bj] = { ...houses[bj], floors: houses[bj].floors - 1 };
        gfa -= houses[bj].area;
      }
      /* feiner: ein Schenkel ein Geschoss niedriger, wenn das näher ans Ziel führt (Jury A: Schenkel niedriger als die Ecke) */
      for (const leg of [ho, hx]) {
        const j = houses.indexOf(leg);
        if (j < 0 || leg.floors <= Math.max(3, inp.lo)) continue;
        if (Math.abs(gfa - leg.area - inp.target) < Math.abs(gfa - inp.target)) { houses[j] = { ...leg, floors: leg.floors - 1 }; gfa -= leg.area; }
      }
      if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
      if (!joinLegal(houses.flatMap((x) => x.bars.map((qq) => ({ q: qq, d: inp.setback(H(inp, x.floors)) }))))) continue;
      out.push({ houses, gfa });
    }
  });
  return out;
}

function stretchLegs(inp: EnsembleInput, e: Pick<Ensemble, 'houses' | 'gfa'>): { houses: EnsembleHouse[]; gfa: number }[] {
  const miss = inp.target - e.gfa;
  if (miss <= inp.target * 0.005) return [];
  const out: { houses: EnsembleHouse[]; gfa: number }[] = [];
  e.houses.forEach((c, ci) => {
    if (c.kind !== 'L' || c.bars.length !== 2 || !c.widths) return;
    const d = inp.setback(H(inp, c.floors));
    const area = inp.areaFor(d, true);
    if (!area) return;
    const A = ensureCCW(area);
    c.bars.forEach((q, qi) => {
      const other = c.bars[1 - qi];
      const ext = (v: V) => { const t = q.map((p) => dot(p, v)); return Math.max(...t) - Math.min(...t); };
      const ua = q.map((p, k) => sub(q[(k + 1) % q.length], p)).filter((v) => Math.hypot(v.x, v.y) > 0.1).map((v) => mul(v, 1 / Math.hypot(v.x, v.y))).reduce((m, v) => (ext(v) > ext(m) ? v : m));
      const ts = q.map((p) => dot(p, ua));
      const t0 = Math.min(...ts), t1 = Math.max(...ts);
      const oc = other.reduce((m, p) => add(m, mul(p, 1 / other.length)), { x: 0, y: 0 });
      const freeHi = Math.abs(dot(oc, ua) - t1) > Math.abs(dot(oc, ua) - t0);
      const r = miss / c.floors / c.widths![qi];
      if (t1 - t0 + r > SLAB_MAX) return;
      const end = freeHi ? t1 : t0, to = freeHi ? t1 + r : t0 - r;
      const nq = q.map((p) => (Math.abs(dot(p, ua) - end) < 0.3 ? add(p, mul(ua, to - end)) : p));
      if (!polygonInside(nq, A, 0.1) || inp.trees.some((t) => pointInPolygon(t, nq))) return;
      // nur das neue Stück prüfen (der Schenkel darf an Nachbarn anstoßen, aber nicht in sie hineinwachsen)
      const piece = [...q.filter((p) => Math.abs(dot(p, ua) - end) < 0.3), ...nq.filter((p) => Math.abs(dot(p, ua) - to) < 0.3).reverse()];
      const clear = piece.length === 4 && e.houses.every((o, oi) => oi === ci || o.bars.every((b) => polygonDistance(piece, b) >= d + inp.setback(H(inp, o.floors)) - 0.05));
      if (!clear) return;
      const np = c.points.map((p) => (Math.abs(dot(p, ua) - end) < c.widths![qi] ? add(p, mul(ua, to - end)) : p));
      const nc: EnsembleHouse = { ...c, bars: c.bars.map((b, x) => (x === qi ? nq : b)), points: np, area: c.area + r * c.widths![qi] };
      out.push({ houses: e.houses.map((x, xi) => (xi === ci ? nc : x)), gfa: e.gfa + r * c.widths![qi] * c.floors });
    });
  });
  return out;
}

/**
 * Teilungen einer großen Zone in Baufelder (§12.12): quer zur längsten Straße (sonst zur längsten Kante), gleich breite Felder
 * mit einer Grünfuge von zwei Abstandsflächen der höchsten Stufe dazwischen. Je Teilung die Felder mit ihrem Streifen (für das
 * Zuschneiden der bebaubaren Fläche).
 */
function fieldSplits(inp: EnsembleInput): { zone: V[]; rect: V[] }[][] {
  const zone = ensureCCW(inp.zone);
  const za = polygonArea(zone);
  if (za < SPLIT_AREA) return [];
  const streets = inp.site.edges.filter((e) => e.kind === 'street');
  const ref = (streets.length ? streets : inp.site.edges).reduce((a, b) => (b.length > a.length ? b : a));
  const u = dirOf(ref.dirDeg), n = nrmOf(ref.dirDeg);
  const us = zone.map((p) => dot(p, u)), vs = zone.map((p) => dot(p, n));
  const u0 = Math.min(...us), u1 = Math.max(...us), v0 = Math.min(...vs) - 50, v1 = Math.max(...vs) + 50;
  const G = 2 * inp.setback(H(inp, inp.hi)) + 1;
  const out: { zone: V[]; rect: V[] }[][] = [];
  for (const k of u1 - u0 > 3 * FIELD_MIN * 1.6 ? [2, 3] : [2]) {
    if (u1 - u0 < k * FIELD_MIN + (k - 1) * G) continue;
    const cuts = Array.from({ length: k + 1 }, (_, i) => u0 + ((u1 - u0) * i) / k);
    const fields: { zone: V[]; rect: V[] }[] = [];
    for (let i = 0; i < k; i++) {
      const a = i === 0 ? u0 - 50 : cuts[i] + G / 2;
      const b = i === k - 1 ? u1 + 50 : cuts[i + 1] - G / 2;
      const P = (x: number, y: number) => add(mul(u, x), mul(n, y));
      const rect = ensureCCW([P(a, v0), P(b, v0), P(b, v1), P(a, v1)]);
      const f = clipPolygon(zone, rect);
      if (f.length < 3 || polygonArea(f) < 0.15 * za) break;
      fields.push({ zone: ensureCCW(f), rect });
    }
    if (fields.length === k) out.push(fields);
  }
  return out;
}

const signature = (e: { houses: EnsembleHouse[] }) =>
  e.houses
    .map((h) => `${h.role.kind}:${h.kind}`)
    .sort()
    .join('+');

/**
 * Strahlsuche über Folgen von Häusern (E3). Je Geschosszahl der übrigen Häuser ein Durchlauf (die Abstandsflächen hängen davon
 * ab); fertige Ensembles aller Durchläufe nach Bewertung, je Signatur (Rollen und Typologien) das beste.
 */
export function ensembleSearch(inp: EnsembleInput, opts: EnsembleOptions = {}): EnsembleResult {
  const t0 = performance.now();
  const B = opts.beam ?? 6;
  const C = opts.perRole ?? 3;
  const maxHouses = opts.maxHouses ?? 5;
  const roles = ensembleRoles({ ...inp, zone: inp.zone });
  const zoneArea = polygonArea(inp.zone);
  const finals: Ensemble[] = [];
  let states = 0, cands = 0;
  const levels: number[] = [];
  const hasHead = roles.some((r) => r.kind === 'head');
  const fHi = hasHead ? Math.max(inp.lo, inp.hi - 1) : inp.hi;
  // Geschosszahlen: die drei um die, bei der das Ziel eine Grundflächenzahl von LEVEL_GRZ ergibt (Dichte-Vorwahl §10.3)
  const fStar = Math.max(inp.lo, Math.min(fHi, Math.round(inp.target / (LEVEL_GRZ * zoneArea))));
  for (let f = Math.max(inp.lo, fStar - 1); f <= Math.min(fHi, fStar + 1); f++) {
    const grz = inp.target / f / zoneArea;
    if (grz > 0.6 || grz < 0.1) continue;
    levels.push(f);
    const gap = inp.setback(H(inp, f)) * 2 + 2;
    const root0: State = { houses: [], solids: [], cover: rootCover(inp.site), gfa: 0, used: new Set(), score: 0, detail: {}, done: false };
    // Zustand nach einem weiteren Haus (Körper, Abstandsflächen, Belegung, Bewertung)
    const grow = (s: State, h: EnsembleHouse): State => {
      const houses = [...s.houses, h];
      const gfa = s.gfa + h.area * h.floors;
      const d = inp.setback(H(inp, h.floors));
      const solids = [...s.solids, ...h.bars, ...h.bars.flatMap((q) => wallRects(q, d))];
      const used = new Set(s.used);
      used.add(h.role.id);
      const cover = { mask: s.cover.mask.slice(), free: s.cover.free };
      cover.free -= coverDelta(inp.site, cover, h.bars, gap, true);
      const { score, detail } = scoreState(inp, { houses, gfa }, f, false, cover.free);
      states++;
      return { houses, solids, cover, gfa, used, score, detail, done: gfa >= inp.target * (1 - TARGET_SOFT / 2) };
    };
    // vorgesetzte Häuser (Bürohaus im Mix): jeder Zustand beginnt mit ihnen
    const fixedHouses = inp.fixed ? inp.fixed(f) : [];
    if (!fixedHouses) continue;
    let root = root0;
    for (const h of fixedHouses) root = grow(root, h);
    if (root.done) { finish(root); continue; }
    // Gegenwinkel als Startfiguren: Winkel an der ersten Ecke mit halbem Bedarf, dann der Gegenwinkel mit dem Rest
    const seeds: State[] = [];
    if (!inp.allowed.point && !inp.allowed.slab && !inp.allowed.L && !inp.allowed.U ? true : inp.allowed.L)
      for (const [pa, pb] of opposedCorners(inp.zone).flatMap(([a, b]) => [[a, b], [b, a]] as [V, V][])) {
        const rA: Role = { kind: 'corner', id: `gegenwinkel@${pa.x.toFixed(0)},${pa.y.toFixed(0)}`, at: pa };
        const rB: Role = { kind: 'corner', id: `gegenwinkel@${pb.x.toFixed(0)},${pb.y.toFixed(0)}`, at: pb };
        const as = candidates(inp, rA, root, f, inp.target / 2);
        cands += as.length;
        const sa = as.map((h) => grow(root, h)).sort((a, b) => a.score - b.score).slice(0, C);
        for (const s1 of sa) {
          const bs = candidates(inp, rB, s1, f, inp.target - s1.gfa);
          cands += bs.length;
          seeds.push(...bs.map((h) => grow(s1, h)).sort((a, b) => a.score - b.score).slice(0, C));
        }
      }
    // Bugbau an der Spitze als Startfigur (Jury 15.12.2026): Bug mit halbem Bedarf, dann ein Winkel an einer Straßenecke oder
    // ein Haus an einer Straße – sonst verliert der Bug im Strahl gegen Zustände, die die Straßen früher fassen
    for (const rb of roles.filter((r) => r.id.startsWith('bug'))) {
      const as = candidates(inp, rb, root, f, inp.target / 2);
      cands += as.length;
      for (const s1 of as.map((h) => grow(root, h)).sort((a, b) => a.score - b.score).slice(0, C))
        for (const r2 of roles.filter((r) => r.id.startsWith('ecke') || r.kind === 'street')) {
          const bs = candidates(inp, r2, s1, f, inp.target - s1.gfa);
          cands += bs.length;
          seeds.push(...bs.map((h) => grow(s1, h)).sort((a, b) => a.score - b.score).slice(0, 1));
        }
    }
    // Exedra als Startfigur (Freiraumjury 15.12.2026, halbrund): die Kette am Bogen, den Rest füllt der Strahl (Torhäuser, Riegel)
    if (!inp.allowed.point && !inp.allowed.slab && !inp.allowed.L && !inp.allowed.U ? true : inp.allowed.L) {
      const area = inp.areaFor(inp.setback(H(inp, f)), false);
      if (area && area.length >= 6) {
        const ex = exedras(inp, area, (inp.blocked ?? []).map((q) => ({ q, g: inp.setback(H(inp, f)) })), inp.target / f).sort((x, y) => y.area - x.area).slice(0, 2);
        cands += ex.length;
        for (const h of ex) seeds.push(grow(root, { ...h, role: { kind: 'fill', id: 'exedra' }, floors: f }));
      }
    }
    for (const s of seeds) if (s.done) finish(s);
    let beam: State[] = [root, ...seeds.filter((s) => !s.done).sort((a, b) => a.score - b.score).slice(0, C)];
    for (let step = 0; step < maxHouses && beam.length; step++) {
      const next: State[] = [];
      for (const s of beam) {
        let grown = false;
        /* gleiche Häuser aus verschiedenen Rollen (Randwinkel = Gegenwinkel an derselben Ecke) einmal bewerten: die Bewertung
           hängt nur an Lage und Geschossen (16.12.2026) */
        const seen = new Map<string, { score: number; detail: Record<string, number> }>();
        for (const role of roles) {
          if (role.kind !== 'fill' && s.used.has(role.id)) continue;
          // Winkel an freien Ecken: höchstens zwei je Ensemble (Gegenwinkel), nicht als Füllung des vierten Hauses
          if (role.id.startsWith('gegen') && (s.houses.length >= 3 || s.houses.filter((h) => h.role.id.startsWith('gegen')).length >= 2)) continue;
          // Kopf nur als erstes Haus (er braucht die Spitze frei)
          if (role.kind === 'head' && s.houses.length) continue;
          const need = inp.target - s.gfa;
          // Masse statt kleiner Häuser (Nutzer 14.12.2026, §12.7): Straßen- und Füllhäuser auch ein Geschoss höher; Randhäuser nicht
          // (16.12.2026: kostete den Rechteck-Test +35 % Laufzeit, kein Sieger und kein Freiraumplan ändert sich ohne)
          const cs = candidates(inp, role, s, f, need);
          if ((role.kind === 'street' || role.kind === 'fill' || role.kind === 'corner') && f + 1 <= inp.hi) cs.push(...candidates(inp, role, s, f + 1, need));
          cands += cs.length;
          const scored = cs
            .map((h) => {
              const houses = [...s.houses, h];
              const gfa = s.gfa + h.area * h.floors;
              const key = `${h.floors}|${h.bars.map((q) => q.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(';')).join('/')}`;
              let sc = seen.get(key);
              if (!sc) seen.set(key, (sc = scoreState(inp, { houses, gfa }, f, false, s.cover.free - coverDelta(inp.site, s.cover, h.bars, gap))));
              return { h, houses, gfa, score: sc.score, detail: sc.detail };
            })
            .sort((a, b) => a.score - b.score);
          // je Typologie zuerst die beste (Kopf: Vieleck und Bugbau gleichauf), dann nach Bewertung auffüllen
          if (role.kind === 'head') {
            const first = new Map<string, (typeof scored)[number]>();
            for (const y of scored) if (!first.has(y.h.kind)) first.set(y.h.kind, y);
            const pick = [...first.values()].slice(0, C);
            for (const y of scored) if (pick.length < C && !pick.includes(y)) pick.push(y);
            pick.sort((a, b) => a.score - b.score);
            scored.splice(0, scored.length, ...pick);
          } else scored.splice(C);
          for (const x of scored) {
            grown = true;
            states++;
            const d = inp.setback(H(inp, x.h.floors));
            const solids = [...s.solids, ...x.h.bars, ...x.h.bars.flatMap((q) => wallRects(q, d))];
            const used = new Set(s.used);
            used.add(role.id);
            const cover = { mask: s.cover.mask.slice(), free: s.cover.free };
            cover.free -= coverDelta(inp.site, cover, x.h.bars, gap, true);
            next.push({ houses: x.houses, solids, cover, gfa: x.gfa, used, score: x.score, detail: x.detail, done: x.gfa >= inp.target * (1 - TARGET_SOFT / 2) });
          }
        }
        if (!grown && s.houses.length) finish(s);
      }
      for (const s of next) if (s.done || s.houses.length >= maxHouses) finish(s);
      next.sort((a, b) => a.score - b.score);
      // Vielfalt im Strahl: zuerst das beste je Signatur (Rollen und Typologien), dann nach Bewertung auffüllen, je Signatur höchstens zwei
      const open = next.filter((s) => !s.done && s.houses.length < maxHouses);
      const per = new Map<string, number>();
      beam = [];
      for (const s of open) {
        const k = signature(s);
        if (per.has(k)) continue;
        per.set(k, 1);
        beam.push(s);
      }
      beam = beam.slice(0, B);
      for (const s of open) {
        if (beam.length >= B) break;
        const k = signature(s);
        if (beam.includes(s) || (per.get(k) ?? 0) >= 2) continue;
        per.set(k, (per.get(k) ?? 0) + 1);
        beam.push(s);
      }
    }
    for (const s of beam) finish(s);
  }
  // fertige Ensembles erst ohne Freiraum/Licht (S2); S2 nur für die, die danach noch in die Endauswahl kommen können (Schranke
  // wie in der Spitzengruppe, §11.5), die übrigen bekommen die Schranke
  function finish(s: State) {
    const push = (houses: EnsembleHouse[], gfa: number) => {
      const { score, detail } = scoreBuildings(inp, houses.map(asSiteBuilding), houses.map((h) => h.floors), gfa, false);
      finals.push({ houses, gfa, score, detail });
    };
    push(s.houses, s.gfa);
  }
  // offener Block aus Winkeln (§12.14) und Blockschluss zwischen Brandwänden (§12.17): geometrisch gesetzt
  for (const v of [...blockFigures(inp), ...closureFigures(inp), ...rowFigures(inp), ...ringFigures(inp), ...headArmFigures(inp), ...knickFigures(inp), ...sideUFigures(inp)]) {
    const { score, detail } = scoreBuildings(inp, v.houses.map(asSiteBuilding), v.houses.map((h) => h.floors), v.gfa, false);
    finals.push({ houses: v.houses, gfa: v.gfa, score, detail });
  }
  // Baufelder (§12.12): große Zonen quer zur Hauptrichtung in zwei oder drei Felder mit Grünfuge teilen, je Feld eine eigene
  // Suche (eigene Ecken an der Fuge), die besten Felder kombiniert und als Ganzes bewertet
  if (!opts.noSplit)
    for (const fields of fieldSplits(inp)) {
      const sumFa = fields.reduce((t, f) => t + polygonArea(f.zone), 0);
      const subs = fields.map((f) => {
        const fa = polygonArea(f.zone);
        const r = ensembleSearch(
          {
            ...inp,
            zone: f.zone,
            target: (inp.target * fa) / sumFa,
            areaFor: (d, flush) => {
              const a = inp.areaFor(d, flush);
              if (!a) return null;
              const c = clipPolygon(ensureCCW(a), f.rect);
              return c.length >= 3 && polygonArea(c) > 50 ? c : null;
            },
          },
          { ...opts, noSplit: true, keep: FIELD_KEEP },
        );
        states += r.stats.states;
        cands += r.stats.candidates;
        return r.ensembles;
      });
      if (subs.some((x) => !x.length)) continue;
      let combos: { houses: EnsembleHouse[]; gfa: number }[] = [{ houses: [], gfa: 0 }];
      for (const list of subs) combos = combos.flatMap((c) => list.map((e) => ({ houses: [...c.houses, ...e.houses], gfa: c.gfa + e.gfa })));
      for (const c of combos) {
        const { score, detail } = scoreBuildings(inp, c.houses.map(asSiteBuilding), c.houses.map((h) => h.floors), c.gfa, false);
        finals.push({ houses: c.houses, gfa: c.gfa, score, detail });
      }
    }
  finals.sort((a, b) => a.score - b.score);
  // Riegel → Winkel für die besten (§12.7): Varianten neben die Vorlagen, dann neu ordnen
  // großer geschlossener Hof (Jury B, 15.12.2026: „der Block kehrt der Stadt den Rücken“): ohne Öffnung zur längsten Straße
  // ein Abzug; die Hälften der Hoföffnung sind Torhäuser, kein „zu kleines Haus“ (E8)
  const bigCourt = polygonArea(inp.zone) >= COURT_OPEN_MIN;
  const closedPen = new Set<Ensemble>();
  for (const e of finals.slice(0, WRAP_TOP)) {
    const opens = courtOpenings(inp, e);
    if (bigCourt && opens.length) closedPen.add(e);
    for (const v of [...wrapSlabs(inp, e), ...stretchLegs(inp, e), ...tipHeads(inp, e), ...hookEnds(inp, e)]) {
      const { score, detail } = scoreBuildings(inp, v.houses.map(asSiteBuilding), v.houses.map((h) => h.floors), v.gfa, false);
      finals.push({ houses: v.houses, gfa: v.gfa, score, detail });
    }
    for (const v of opens) {
      const { score, detail } = scoreBuildings(inp, v.houses.map(asSiteBuilding), v.houses.map((h) => h.floors), v.gfa, false);
      const e8 = bigCourt ? detail.E8 ?? 0 : 0;
      finals.push({ houses: v.houses, gfa: v.gfa, score: score - e8, detail: { ...detail, ...(e8 ? { E8: 0 } : {}) } });
    }
  }
  for (const v of rimFigures(inp)) {
    const { score, detail } = scoreBuildings(inp, v.houses.map(asSiteBuilding), v.houses.map((h) => h.floors), v.gfa, false);
    finals.push({ houses: v.houses, gfa: v.gfa, score, detail });
  }
  for (const e of closedPen) {
    e.score += COURT_CLOSED_PEN;
    e.detail = { ...e.detail, hof: COURT_CLOSED_PEN };
  }
  // Höhen staffeln (§12.16): Häuser an Straße, Ecke und Brandwand ein Geschoss höher, Häuser im Innern eines niedriger –
  // die Kante wird städtisch, die Höfe heller; nur wenn das Ziel gehalten wird
  for (const e of finals.slice(0, WRAP_TOP)) {
    const edge = (h: EnsembleHouse) => h.role.kind === 'street' || h.role.kind === 'corner' || h.role.kind === 'firewall';
    if (!e.houses.some(edge) || !e.houses.some((h) => h.role.kind === 'fill')) continue;
    const houses = e.houses.map((h) => (h.role.kind === 'head' ? h : { ...h, floors: Math.max(inp.lo, Math.min(inp.hi, h.floors + (edge(h) ? 1 : -1))) }));
    if (houses.every((h, i) => h.floors === e.houses[i].floors)) continue;
    const gfa = houses.reduce((t, h) => t + h.area * h.floors, 0);
    if (Math.abs(gfa - inp.target) > inp.target * TARGET_SOFT) continue;
    const { score, detail } = scoreBuildings(inp, houses.map(asSiteBuilding), houses.map((h) => h.floors), gfa, false);
    finals.push({ houses, gfa, score, detail });
  }
  finals.sort((a, b) => a.score - b.score);
  // der Reihe nach (Wert ohne S2 ist Untergrenze): sobald die Untergrenze über dem besten vollen Wert plus Spielraum der
  // Endauswahl liegt, kann keines der übrigen mehr gewählt werden – sie bekommen die Schranke
  const W = spaceBound();
  let bestFull = Infinity;
  for (const e of finals) {
    if (e.score > bestFull + PICK_SLACK) {
      e.score += W;
      continue;
    }
    // Grundriss möglich (15.12.2026): ein Winkel, U oder Ring, den der Generator nicht in Abschnitte teilen kann (zu kurze Läufe
    // zwischen stumpfen Knicken), baut er nicht – die Variante fällt dann auf die eigene Anordnung des Generators zurück. Ein fester
    // Abzug statt Ausschluss: eine teilbare Figur, die fast so gut ist, gewinnt (Rund: zwei U); ist keine nahe (Halbrund), bleibt
    // es beim Rückfall, der dort besser ist als ein schwaches Ensemble
    if (!e.houses.every(segmentable)) e.score += SEG_PENALTY;
    // Abstandsflächen (HBO § 6 Abs. 3, Jury 15.12.2026): Wände, die höchstens 75° zueinander stehen, dürfen sich mit ihren
    // Abstandsflächen nicht treffen – auch nicht innerhalb eines Hauses (spitze Innenecke eines Rings oder Winkels)
    if (!joinLegal(e.houses.flatMap((h) => h.bars.map((q) => ({ q, d: inp.setback(H(inp, h.floors)) }))))) {
      e.score += W;
      continue;
    }
    e.score += siteSpace(e.houses.map(asSiteBuilding), e.houses.map((h) => h.floors), e.detail, false, true);
    bestFull = Math.min(bestFull, e.score);
  }
  finals.sort((a, b) => a.score - b.score);
  // gleiche Figur aus verschiedenen Rollen (Riegel an der Straße als Straßenkante oder als Füllung): nur einmal
  const geo = new Set<string>();
  const unique = finals.filter((e) => {
    const k = e.houses.flatMap((h) => h.bars.map((q) => q.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`).join(';'))).sort().join('|');
    if (geo.has(k)) return false;
    geo.add(k);
    return true;
  });
  // Endauswahl (§9.5, K7): zuerst je Satz von Rollen das beste, solange es höchstens PICK_SLACK hinter dem besten liegt –
  // ein neuer Klick zeigt andere Rollen oder Typologien, nicht dieselbe Figur leicht verschoben; dann nach Bewertung
  const keep = opts.keep ?? 3;
  const roleSet = (e: Ensemble) => [...new Set(e.houses.map((h) => h.role.kind))].sort().join('+');
  const ensembles: Ensemble[] = [];
  const sigs = new Set<string>(), sets = new Set<string>();
  const best = unique[0]?.score ?? 0;
  for (const e of unique) {
    if (ensembles.length >= keep || e.score > best + PICK_SLACK) break;
    if (sets.has(roleSet(e))) continue;
    sets.add(roleSet(e));
    sigs.add(signature(e));
    ensembles.push(e);
  }
  // auffüllen: zuerst Ensembles nah am Ziel (±5 %), dann die übrigen – eine zweite Variante mit GFZ 1,38 statt 1,60 (Halbrund)
  // ist kein Angebot, auch wenn ihr Wert knapp besser ist
  for (const near of [true, false])
    for (const e of unique) {
      if (ensembles.length >= keep) break;
      if (near && Math.abs(e.gfa / inp.target - 1) > 0.05) continue;
      if (ensembles.includes(e) || sigs.has(signature(e))) continue;
      sigs.add(signature(e));
      ensembles.push(e);
    }
  ensembles.sort((a, b) => a.score - b.score);
  // Ecke betonen, nicht umbauen (Jury A 15.12.2026): am gewählten Ensemble wird ein Eckwinkel an einer rechtwinkligen Ecke zweier
  // Straßen Eckhaus (+1/+2 G) mit niedrigeren Schenkeln – nur wenn die Mitte dabei höchstens 3 Punkte Fassung verliert und das
  // Eckhaus nicht südlich der Mitte steht; höchstens eine Ecke
  if (ensembles[0]) {
    const e0 = ensembles[0];
    const sq = inp.site.triggers.filter((t) => t.kind === 'streetCorner' && t.streets >= 2 && t.angle >= 80 && t.angle <= 100);
    if (sq.length) {
      const all = e0.houses.flatMap((h) => h.bars.flat());
      const c = mul(all.reduce((a, p) => add(a, p), { x: 0, y: 0 }), 1 / Math.max(1, all.length));
      const enc0 = mainEnclosed(e0.houses.map(asSiteBuilding));
      let pick: { houses: EnsembleHouse[]; gfa: number; kf: number } | null = null;
      for (const v of cornerAccents(inp, e0)) {
        const k = v.houses.find((h) => h.kind === 'point' && h.role.kind === 'corner' && !e0.houses.includes(h));
        if (!k || !sq.some((t) => dist(t.at, k.points[0]) <= 25)) continue;
        /* ablesbar: das Eckhaus ist der höchste Punkt des Ensembles (Jury A, vier-strassen: 4 G über 3 G liest sich nicht) */
        if (v.houses.some((h) => h !== k && h.floors >= k.floors)) continue;
        if (mainEnclosed(v.houses.map(asSiteBuilding)) < enc0 - 0.03) continue;
        /* Jury A: kein Eckhaus südlich der Mitte (es nähme ihr die Sonne) */
        const dl = sub(k.points[0], c), rl = Math.hypot(dl.x, dl.y) || 1;
        if (dot(dl, inp.site.sun.south) / rl > Math.cos((45 * Math.PI) / 180)) continue;
        /* ein Geschoss Betonung vor zwei, dann nah am Ziel */
        if (!pick || k.floors < pick.kf || (k.floors === pick.kf && Math.abs(v.gfa - inp.target) < Math.abs(pick.gfa - inp.target))) pick = { ...v, kf: k.floors };
      }
      if (pick) {
        const { score, detail } = scoreBuildings(inp, pick.houses.map(asSiteBuilding), pick.houses.map((h) => h.floors), pick.gfa, false);
        const sc = score + siteSpace(pick.houses.map(asSiteBuilding), pick.houses.map((h) => h.floors), detail, false, true);
        ensembles[0] = { houses: pick.houses, gfa: pick.gfa, score: sc, detail: { ...detail, eckbetont: 1 } };
      }
    }
  }
  const near = (e: Ensemble) => (Math.abs(e.gfa / inp.target - 1) <= 0.05 ? 0 : 1);
  const rest = ensembles.slice(1).sort((a, b) => near(a) - near(b) || a.score - b.score);
  ensembles.splice(1, rest.length, ...rest);
  const tried = unique.slice(0, 160).map((e) => ({ e, cut: e.score > best + PICK_SLACK }));
  return { roles, ensembles, tried, stats: { states, candidates: cands, ms: performance.now() - t0, levels } };
}

