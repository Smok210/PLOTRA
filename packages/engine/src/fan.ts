/**
 * Punkthaus im Vieleck (Dok. 68 §5.3, Stufe 6): Fächerteilung kompakter Umrisse (Vieleck, Rundbau, unregelmäßiger Turm).
 *
 * SD v3 (Dok. 68 §3.3): Punkthäuser 15–21 m tief (Median 16,7 m), 3–6 Wohnungen je Geschoss (Median 4), ein Kern, zu 78 %
 * innen; vieleckige Punkthäuser haben 8–20 Ecken und werden als Fächer um den Mittelkern geteilt.
 *
 * Verfahren: Kern (Treppe, Aufzug, Podest) im Zentrum des größten Inkreises, an der längsten Kante ausgerichtet; Wohnungszahl und
 * -typen aus Fläche und Mix; Grenzen strahlenförmig vom Kern zur Fassade, auf Fassadenecken bzw. Kantenmitten eingerastet, wenn die
 * Fläche dabei höchstens 12 % abweicht; jede Wohnung mit Mindestfassade. Ergebnis ist eine Teilung (Kennzahlen, Darstellung) – Grundrisse
 * des Grundrissgenerators gibt es für Fächer noch nicht.
 */
import { add, centroid, cleanPolygon, clipPolygon, dist, distToPolygonBoundary, ensureCCW, mul, norm, pointInPolygon, polygonArea, rotate, sub, type V } from './geometry.js';
import { UNIT_SIZES, type UnitType } from './typologies.js';
import { coreParams, DOOR_ZONE, pinwheelCores, transformCore, type PinwheelCoreLayout } from './pinwheelCore.js';
import { crossDivision } from './fanCross.js';
import { ringDivision } from './fanRing.js';

export interface FanUnit {
  polygon: V[];
  unitType: UnitType;
  /** Bruttofläche des Fächers (m², ohne Kern) */
  grossArea: number;
  /** Nettofläche (Wohnfläche, Näherung 0,80 der Brutto) */
  netArea: number;
  /** Fassadenlänge (m) */
  facade: number;
  /**
   * Windmühle (Dok. 69 §13): Rahmen des Arms – Ursprung an der Kernecke, an der der Arm beginnt, `ex` längs der Kernseite (Länge
   * `coreLen`), `ey` vom Kern weg. Der Arm liegt in x ≥ 0, y ≥ 0; Trennwände auf x = 0 (über dem Kern) und y = 0 (jenseits der
   * Kernseite), die Kernseite ist y = 0, 0 ≤ x ≤ coreLen. `coreDepth`: Kerntiefe senkrecht zur Kernseite.
   */
  arm?: {
    origin: V;
    ex: V;
    ey: V;
    coreLen: number;
    coreDepth: number;
    /** Wohnungstür: Abschnitt [t0, t1] längs ex auf der Kernseite (Windmühlen-Kern, Dok. 69 §14) */
    entry?: [number, number];
    /**
     * Kreuzteilung (Dok. 69 §15): Ursprung in der Kernmitte, die Wohnung liegt in x ≥ 0, y ≥ 0 ohne das Kernviertel [0, coreLen] ×
     * [0, coreDepth] (L-förmig); die Tür liegt auf der Kante y = coreDepth ('y', t längs x) oder x = coreLen ('x', t längs y)
     */
    corner?: true;
    entryEdge?: 'x' | 'y';
    /** weitere Türlagen zum Probieren (Kreuzteilung), die erste wie entryEdge/entry */
    entries?: { edge: 'x' | 'y'; t0: number; t1: number }[];
    /**
     * Ring (Dok. 69 §23): rechte Seite ohne Fenster (schräge Trennwand, Treppenhauskante); `innerEdges` sind alle Kanten des Umrisses ohne
     * Fassade (Trennwände, Treppenhauskante), Weltkoordinaten
     */
    partyRight?: true;
    innerEdges?: [V, V][];
    /** Aufzug im Ring (Dok. 69 §23, Nutzer 23.11.2026): Aussparung [0, w] × [0, d] im Armrahmen am linken Türende */
    /** Aussparung des Aufzugs: Breite, Tiefe, Lage längs der Kante (x; ohne: am Ursprung) */
    liftNotch?: { w: number; d: number; x?: number; area?: number };
    /** Ring (Dok. 69 §23): Treppenhauskante und Fassade als Ketten ab der Rahmenseite x = 0 (Weltkoordinaten), für die Ring-Abbildung */
    ring?: { inner: V[]; facade: V[] };
    /** Ring, durchgesteckt (Nutzer 26.11.2026): die Treppenhausseite ist Fassade zum Laubengang am Innenhof (Fenster für Küche, Bad, Arbeitszimmer) */
    through?: true;
  };
}

export interface FanDivision {
  /** Kern (Treppe, Aufzug, Podest), gegen den Uhrzeigersinn */
  core: V[];
  units: FanUnit[];
  center: V;
  /**
   * 'pinwheel': Windmühle – vier Wohnungen, Trennwände verlängern die Kernseiten (Dok. 69 §13); 'cross': Kreuzteilung – Trennwände
   * senkrecht zur Fassade durch die Kernmitte, jede Wohnung um eine Kernecke (Dok. 69 §15). Beide mit Grundrissen.
   */
  layout?: 'pinwheel' | 'cross' | 'ring';
  /**
   * Ring (Dok. 69 §23): Treppenhaus = `core` (Umriss um RING_DEPTH versetzt), darin der Luftraum `void` (Flurring dazwischen), die
   * einläufige Treppe als Laufstücke `stair` mit Stufenlinien `treads` und der Aufzug `lift`; `court`: offener Innenhof mit Laubengang
   * statt überdachter Halle (Treppenhaus über RING_HALL_MAX_W / RING_HALL_MAX_A)
   */
  hall?: { void: V[]; stair: V[][]; treads: [V, V][]; lift: V[]; court?: true; through?: true };
  /**
   * Windmühlen-Kern (Dok. 69 §14, pinwheelCore.ts): Bauart A (Treppe und Aufzug in Ecken) oder D (Aufzug im Treppenauge), Treppe,
   * Aufzugsschacht, Aufzugstür und Stufenlinien in lokalen Koordinaten
   */
  coreLayout?: { kind: 'A' | 'D'; stair: V[]; lift: V[]; liftDoor: [V, V]; treads: [V, V][] };
}

/** Kern eines Punkthauses mit Aufzug (Treppe zweiläufig, Aufzug, Podest), m */
export const FAN_CORE = { w: 6.0, d: 6.2 } as const;
export const FAN_MIN_FACADE = 6;
export const FAN_NET_RATIO = 0.8;

/** Ort größter Entfernung zum Rand (Pol des Unzugänglichkeit), Rastersuche mit Verfeinerung */
export function poleOfInaccessibility(P: V[]): { p: V; r: number } {
  const xs = P.map((p) => p.x);
  const ys = P.map((p) => p.y);
  let x0 = Math.min(...xs);
  let x1 = Math.max(...xs);
  let y0 = Math.min(...ys);
  let y1 = Math.max(...ys);
  let best = { p: centroid(P), r: pointInPolygon(centroid(P), P) ? distToPolygonBoundary(centroid(P), P) : 0 };
  for (let it = 0; it < 6; it++) {
    const nx = 24;
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= nx; j++) {
        const p = { x: x0 + ((x1 - x0) * i) / nx, y: y0 + ((y1 - y0) * j) / nx };
        if (!pointInPolygon(p, P)) continue;
        const r = distToPolygonBoundary(p, P);
        if (r > best.r) best = { p, r };
      }
    const wx = (x1 - x0) / 6;
    const wy = (y1 - y0) / 6;
    x0 = best.p.x - wx;
    x1 = best.p.x + wx;
    y0 = best.p.y - wy;
    y1 = best.p.y + wy;
  }
  return best;
}

/** Kompakter Umriss für ein Punkthaus: Inkreis-Durchmesser 13–32 m, Fläche 200–1200 m², Seitenverhältnis (Fläche / Tiefe²) unter 2 */
export function isCompactOutline(poly: V[]): boolean {
  const P = ensureCCW(poly);
  const A = polygonArea(P);
  const { r } = poleOfInaccessibility(P);
  const depth = 2 * r;
  return depth >= 13 && depth <= 32 && A >= 200 && A <= 1200 && A / (depth * depth) < 2;
}

/** Ring um ein Treppenhaus (Dok. 69 §23): kompakter, aber tiefer oder großer Umriss bis 45 m Tiefe und 2000 m² */
export function isRingOutline(poly: V[]): boolean {
  const P = ensureCCW(poly);
  const A = polygonArea(P);
  const { r } = poleOfInaccessibility(P);
  const depth = 2 * r;
  // größere Ringe (bis 70 m, 5000 m²) nur mit belichtetem Innenhof und durchgesteckten Wohnungen (Nutzer 26.11.2026, ringDivision)
  return depth >= 20 && depth <= 70 && A >= 400 && A <= 5000 && A / (depth * depth) < 2;
}

/** Wohnungstypen für N Wohnungen aus dem Mix (größter Rest), abwechselnd groß und klein im Kreis */
function pickTypes(mix: { name: string; percentage: number }[], n: number): UnitType[] {
  const valid = mix.filter((m) => m.percentage > 0 && m.name in UNIT_SIZES) as { name: UnitType; percentage: number }[];
  const src = valid.length ? valid : ([{ name: '2-bed', percentage: 100 }] as { name: UnitType; percentage: number }[]);
  const total = src.reduce((s, m) => s + m.percentage, 0);
  const exact = src.map((m) => ({ t: m.name, x: (m.percentage / total) * n }));
  const out: UnitType[] = [];
  for (const e of exact) for (let k = 0; k < Math.floor(e.x); k++) out.push(e.t);
  const rest = exact.map((e) => ({ t: e.t, r: e.x - Math.floor(e.x) })).sort((a, b) => b.r - a.r);
  for (let k = 0; out.length < n; k++) out.push(rest[k % rest.length]!.t);
  const sorted = out.sort((a, b) => UNIT_SIZES[b].nominal - UNIT_SIZES[a].nominal);
  const alt: UnitType[] = [];
  while (sorted.length) {
    alt.push(sorted.shift()!);
    if (sorted.length) alt.push(sorted.pop()!);
  }
  return alt;
}

const tri = (c: V, a: V, b: V) => ((a.x - c.x) * (b.y - c.y) - (a.y - c.y) * (b.x - c.x)) / 2;

function raySegment(c: V, dir: V, a: V, b: V): number | null {
  const e = sub(b, a);
  const den = dir.x * e.y - dir.y * e.x;
  if (Math.abs(den) < 1e-12) return null;
  const w = sub(a, c);
  const t = (w.x * e.y - w.y * e.x) / den;
  const u = (w.x * dir.y - w.y * dir.x) / den;
  return t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
}

/** erster Schnitt des Strahls c → p mit einem Polygon */
function rayHit(c: V, p: V, poly: V[]): V {
  const dir = norm(sub(p, c));
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const t = raySegment(c, dir, poly[i]!, poly[(i + 1) % poly.length]!);
    if (t !== null && t < best) best = t;
  }
  return Number.isFinite(best) ? add(c, mul(dir, best)) : c;
}

const ang = (c: V, p: V) => Math.atan2(p.y - c.y, p.x - c.x);
const angBetween = (a: number, lo: number, hi: number) => {
  const tw = 2 * Math.PI;
  const x = (((a - lo) % tw) + tw) % tw;
  const y = (((hi - lo) % tw) + tw) % tw;
  return x > 1e-9 && x < y - 1e-9;
};

/**
 * Fächerteilung eines kompakten Umrisses (lokale Koordinaten), oder null, wenn der Umriss nicht passt (zu flach, Kern passt nicht,
 * Fassade je Wohnung zu kurz).
 */
export function fanDivision(poly: V[], mix: { name: string; percentage: number }[], floorHeights?: number[]): FanDivision | null {
  const P = ensureCCW(poly);
  if (P.length < 3) return null;
  // sehr tiefe, große Punkthäuser (über die Fächer-Grenzen hinaus): nur der Ring um ein Treppenhaus (Dok. 69 §23)
  if (!isCompactOutline(P)) return isRingOutline(P) ? ringDivision(P, mix, floorHeights?.[1] ?? floorHeights?.[0] ?? 3, floorHeights?.reduce((t, h) => t + h, 0)) : null;
  const { p: c } = poleOfInaccessibility(P);
  // Kern an der längsten Kante ausgerichtet
  let longest = 0;
  let dirAng = 0;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    if (dist(a, b) > longest) {
      longest = dist(a, b);
      dirAng = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    }
  }
  const hw = FAN_CORE.w / 2;
  const hd = FAN_CORE.d / 2;
  const core = [
    { x: -hw, y: -hd },
    { x: hw, y: -hd },
    { x: hw, y: hd },
    { x: -hw, y: hd },
  ].map((q) => add(c, rotate(q, dirAng)));
  // Wohnungen brauchen Tiefe: der Kern hält mindestens 4 m zur Fassade
  if (!core.every((q) => pointInPolygon(q, P) && distToPolygonBoundary(q, P) >= 4)) return null;
  const ringArea = polygonArea(P) - polygonArea(core);
  // Wohnungszahl: Summe der Bruttoflächen der Typen am nächsten an der Ringfläche (3–6)
  let bestN: { n: number; types: UnitType[]; score: number } | null = null;
  for (let n = 3; n <= 6; n++) {
    const types = pickTypes(mix, n);
    const gross = types.reduce((s, t) => s + UNIT_SIZES[t].nominal / FAN_NET_RATIO, 0);
    const score = Math.abs(gross - ringArea) / ringArea;
    if (!bestN || score < bestN.score) bestN = { n, types, score };
  }
  // Windmühle (Dok. 69 §13): bei vier Wohnungen bevorzugt (rechtwinklige Wohnungen, Grundrisse planbar), wenn vier Wohnungen die
  // Ringfläche nicht deutlich schlechter füllen als die beste Zahl
  const g4 = pickTypes(mix, 4).reduce((s, t) => s + UNIT_SIZES[t].nominal / FAN_NET_RATIO, 0);
  if (bestN!.n === 4 || Math.abs(g4 - ringArea) / ringArea <= bestN!.score + PINWHEEL_SCORE_SLACK) {
    // Kreuzteilung (Dok. 69 §15, Referenzen SD v3: Trennwände senkrecht zur Fassade, Ausgleich innen) vor der Windmühle
    const cx = crossDivision(P, c, mix, floorHeights);
    if (cx) return cx;
    const pw = pinwheel(P, c, dirAng, mix, floorHeights);
    if (pw) return pw;
  }
  // Ring um ein Treppenhaus mit Luftraum (Dok. 69 §23): große, tiefe Punkthäuser mit fünf und mehr Wohnungen
  const rg = ringDivision(P, mix, floorHeights?.[1] ?? floorHeights?.[0] ?? 3, floorHeights?.reduce((t, h) => t + h, 0));
  if (rg) return rg;
  for (let n = bestN!.n; n >= 3; n--) {
    const types = n === bestN!.n ? bestN!.types : pickTypes(mix, n);
    const r = cut(P, c, core, types);
    if (r) return { core, units: r, center: c };
  }
  return null;
}

/** Windmühle wird gewählt, solange vier Wohnungen die Ringfläche höchstens so viel schlechter füllen als die beste Zahl */
const PINWHEEL_SCORE_SLACK = 0.15;
/** größte Wohnfläche eines Arms (m²): darüber plant der Generator keine Wohnung mit einem Eingang am Kern */
export const PINWHEEL_MAX_NET = 115;
/** kleinste Wohnfläche eines Arms (m²) */
export const PINWHEEL_MIN_NET = 45;

/** Wohnungstyp für eine Wohnfläche: nächster Nennwert unter den Typen des Mix, sonst unter allen */
export function typeForArea(net: number, mix: { name: string; percentage: number }[]): UnitType {
  const all = Object.keys(UNIT_SIZES) as UnitType[];
  const inMix = mix.filter((m) => m.percentage > 0 && m.name in UNIT_SIZES).map((m) => m.name as UnitType);
  const fits = (t: UnitType) => net >= UNIT_SIZES[t].min * 0.95 && net <= UNIT_SIZES[t].max * 1.1;
  const pool = inMix.filter(fits).length ? inMix.filter(fits) : all;
  return pool.reduce((b, t) => (Math.abs(UNIT_SIZES[t].nominal - net) < Math.abs(UNIT_SIZES[b].nominal - net) ? t : b), pool[0]!);
}

/**
 * Windmühle (Dok. 69 §13): Kernrahmen (Mitte c, Drehung dirAng); jede Kernseite bekommt einen Arm, der von ihr bis zur Fassade reicht
 * und an einer Seite über die Kernecke hinaus bis zur Verlängerung der nächsten Kernseite läuft. Beide Drehsinne werden versucht, es
 * gewinnt der mit den gleichmäßigeren Flächen. Jeder Arm muss ein Stück sein, die Mindestfassade haben und als eine Wohnung planbar sein.
 */
function pinwheel(P: V[], c: V, dirAng: number, mix: { name: string; percentage: number }[], floorHeights?: number[]): FanDivision | null {
  // Windmühlen-Kern je Gebäude gesucht (Aufzug nach Höhe, Treppe nach Geschosshöhe); ohne Lösung der feste Kern. Alle acht Lagen des
  // Kerns (gedreht, gespiegelt) werden mit beiden Drehsinnen der Windmühle versucht; es gewinnt die beste Türlage (Messung 22.11.2026:
  // Tür am Anfang der Kernseite – an der Trennwand über dem Kern – plante nicht, am hinteren Ende im 2. Versuch, in der Mitte im 1.)
  const cores = pinwheelCores(coreParams(floorHeights ?? []));
  let best: { div: FanDivision; score: number } | null = null;
  for (const core of cores.length ? cores : [null]) {
    for (const k of core ? (Math.abs(core.w - core.h) < 1e-6 ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3, 4, 5, 6, 7]) : [0]) {
      const r = pinwheelWith(P, c, dirAng, mix, core ? transformCore(core, k) : null);
      // Kernfläche zählt mit CORE_AREA_WEIGHT je m² (größerer Kern = kleinere Wohnungen)
      const score = r ? r.score + (core ? CORE_AREA_WEIGHT * core.w * core.h : 0) : Infinity;
      if (r && (!best || score < best.score - 1e-9)) best = { div: r.div, score };
    }
  }
  return best?.div ?? null;
}

/** Gewicht der Kernfläche gegen die Türlage (je m² Kern; die Türstrafe ist in m) */
const CORE_AREA_WEIGHT = 0.25;

/**
 * Strafe der Türlage auf einer Kernseite der Länge len (t = Türmitte längs der Laufrichtung der Wohnung): hintere Hälfte wenig, vordere
 * viel, näher als 1,5 m an der Trennwand über dem Kern fast ausgeschlossen (Messung 22.11.2026 mit dem echten Generator: vorn kein oder
 * erst im 5. Versuch ein Grundriss, hinten im 2., in der Mitte im 1.)
 */
function doorPenalty(t: number, len: number): number {
  const d = t - len / 2;
  return (d >= 0 ? 0.3 * d : -2 * d) + (t < 1.5 ? 10 : 0);
}

function pinwheelWith(P: V[], c: V, dirAng: number, mix: { name: string; percentage: number }[], lay: PinwheelCoreLayout | null): { div: FanDivision; score: number } | null {
  const hw = (lay?.w ?? FAN_CORE.w) / 2;
  const hd = (lay?.h ?? FAN_CORE.d) / 2;
  const toW = (q: V): V => add(c, rotate(q, dirAng));
  const BIG = 1e3;
  // Rechteck im Kernrahmen → Polygon in Weltkoordinaten (gegen den Uhrzeigersinn)
  const box = (x0: number, y0: number, x1: number, y1: number): V[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }].map(toW);
  // Arme je Drehsinn: Quadrant (Weltpolygon), Kernecke als Ursprung, Richtung längs der Kernseite, Richtung vom Kern weg, Länge der Seite
  type ArmDef = { quad: V[]; o: V; ex: V; ey: V; len: number; depth: number };
  const R = (v: V): V => rotate(v, dirAng);
  const variants: ArmDef[][] = [
    // gegen den Uhrzeigersinn: oben {y ≥ hd, x ≥ −hw}, rechts {x ≥ hw, y ≤ hd}, unten {y ≤ −hd, x ≤ hw}, links {x ≤ −hw, y ≥ −hd}
    [
      { quad: box(-hw, hd, BIG, BIG), o: { x: -hw, y: hd }, ex: { x: 1, y: 0 }, ey: { x: 0, y: 1 }, len: 2 * hw, depth: 2 * hd },
      { quad: box(hw, -BIG, BIG, hd), o: { x: hw, y: hd }, ex: { x: 0, y: -1 }, ey: { x: 1, y: 0 }, len: 2 * hd, depth: 2 * hw },
      { quad: box(-BIG, -BIG, hw, -hd), o: { x: hw, y: -hd }, ex: { x: -1, y: 0 }, ey: { x: 0, y: -1 }, len: 2 * hw, depth: 2 * hd },
      { quad: box(-BIG, -hd, -hw, BIG), o: { x: -hw, y: -hd }, ex: { x: 0, y: 1 }, ey: { x: -1, y: 0 }, len: 2 * hd, depth: 2 * hw },
    ],
    // im Uhrzeigersinn (gespiegelt): oben {y ≥ hd, x ≤ hw}, links {x ≤ −hw, y ≤ hd}, unten {y ≤ −hd, x ≥ −hw}, rechts {x ≥ hw, y ≥ −hd}
    [
      { quad: box(-BIG, hd, hw, BIG), o: { x: hw, y: hd }, ex: { x: -1, y: 0 }, ey: { x: 0, y: 1 }, len: 2 * hw, depth: 2 * hd },
      { quad: box(-BIG, -BIG, -hw, hd), o: { x: -hw, y: hd }, ex: { x: 0, y: -1 }, ey: { x: -1, y: 0 }, len: 2 * hd, depth: 2 * hw },
      { quad: box(-hw, -BIG, BIG, -hd), o: { x: -hw, y: -hd }, ex: { x: 1, y: 0 }, ey: { x: 0, y: -1 }, len: 2 * hw, depth: 2 * hd },
      { quad: box(hw, -hd, BIG, BIG), o: { x: hw, y: -hd }, ex: { x: 0, y: 1 }, ey: { x: 1, y: 0 }, len: 2 * hd, depth: 2 * hw },
    ],
  ];
  const core = box(-hw, -hd, hw, hd);
  // Kern mit Abstand zur Fassade (wie fanDivision)
  if (!core.every((q) => pointInPolygon(q, P) && distToPolygonBoundary(q, P) >= 4)) return null;
  // Vorraum-Stücke des Kerns im zentrierten Kernrahmen (Kern [−hw, hw] × [−hd, hd]); je Wohnung die Tür im Stück, so nah an der Mitte
  // ihrer Kernseite wie möglich, sonst lieber hinten (doorPenalty)
  const segsC = (lay?.contacts ?? []).map((d) => {
    const pt = (t: number): V => (d.side === 0 ? { x: t - hw, y: -hd } : d.side === 1 ? { x: hw, y: t - hd } : d.side === 2 ? { x: t - hw, y: hd } : { x: -hw, y: t - hd });
    return [pt(d.a), pt(d.b)] as const;
  });
  const entryOf = (a: { o: V; ex: V; ey: V; len: number }): { e: [number, number]; pen: number } | undefined => {
    let pick: { e: [number, number]; pen: number } | undefined;
    for (const [p, q] of segsC) {
      const on = (r: V) => Math.abs((r.x - a.o.x) * a.ey.x + (r.y - a.o.y) * a.ey.y) < 1e-6;
      if (!on(p) || !on(q)) continue;
      const t0 = (p.x - a.o.x) * a.ex.x + (p.y - a.o.y) * a.ex.y;
      const t1 = (q.x - a.o.x) * a.ex.x + (q.y - a.o.y) * a.ex.y;
      const lo = Math.max(0, Math.min(t0, t1));
      const hi = Math.min(a.len, Math.max(t0, t1));
      const L = Math.min(DOOR_ZONE, hi - lo);
      if (L < 1.2 - 1e-6) continue;
      // Mitte der Tür: so nah an len/2 wie möglich, sonst so weit hinten wie möglich
      const cx = Math.max(lo + L / 2, Math.min(hi - L / 2, a.len / 2));
      const pen = doorPenalty(cx, a.len);
      if (!pick || pen < pick.pen) pick = { e: [Math.round((cx - L / 2) * 1000) / 1000, Math.round((cx + L / 2) * 1000) / 1000], pen };
    }
    return pick;
  };
  let best: { units: FanUnit[]; spread: number; score: number } | null = null;
  for (const arms of variants) {
    const units: FanUnit[] = [];
    let pen = 0;
    let ok = true;
    for (const a of arms) {
      const piece = cleanPolygon(clipPolygon(P, ensureCCW(a.quad)));
      const gross = piece.length >= 3 ? polygonArea(piece) : 0;
      const net = gross * FAN_NET_RATIO;
      // ein Stück: der Schwerpunkt liegt im Stück, und es berührt die Kernseite
      if (gross < 1 || net < PINWHEEL_MIN_NET || net > PINWHEEL_MAX_NET || !pointInPolygon(centroid(piece), piece)) {
        ok = false;
        break;
      }
      const o = toW(a.o);
      const ex = R(a.ex);
      const ey = R(a.ey);
      // Fassade: Kanten des Stücks, die nicht auf den Schnittlinien x = 0 bzw. y = 0 des Armrahmens liegen
      let facade = 0;
      for (let i = 0; i < piece.length; i++) {
        const p = piece[i]!;
        const q = piece[(i + 1) % piece.length]!;
        const lp = { x: (p.x - o.x) * ex.x + (p.y - o.y) * ex.y, y: (p.x - o.x) * ey.x + (p.y - o.y) * ey.y };
        const lq = { x: (q.x - o.x) * ex.x + (q.y - o.y) * ex.y, y: (q.x - o.x) * ey.x + (q.y - o.y) * ey.y };
        if ((Math.abs(lp.x) < 1e-3 && Math.abs(lq.x) < 1e-3) || (Math.abs(lp.y) < 1e-3 && Math.abs(lq.y) < 1e-3)) continue;
        facade += dist(p, q);
      }
      if (facade < FAN_MIN_FACADE) {
        ok = false;
        break;
      }
      const unitType = typeForArea(net, mix);
      const ent = entryOf(a);
      pen += ent ? ent.pen : lay ? 10 : 0;
      units.push({
        polygon: ensureCCW(piece),
        unitType,
        grossArea: Math.round(gross * 10) / 10,
        netArea: Math.round(net * 10) / 10,
        facade: Math.round(facade * 10) / 10,
        arm: { origin: o, ex, ey, coreLen: a.len, coreDepth: a.depth, ...(ent ? { entry: ent.e } : {}) },
      });
    }
    if (!ok) continue;
    const areas = units.map((u) => u.grossArea);
    const spread = (Math.max(...areas) - Math.min(...areas)) / (areas.reduce((s, x) => s + x, 0) / areas.length);
    // Wertung: Türlage (m) und gleichmäßige Flächen
    const score = pen + 5 * spread;
    if (!best || score < best.score - 1e-9) best = { units, spread, score };
  }
  if (!best) return null;
  // Kernzeichnung in lokalen Koordinaten (Kern-Ecke unten links = (−hw, −hd) im Kernrahmen)
  const L = (q: { x: number; y: number }): V => toW({ x: q.x - hw, y: q.y - hd });
  const coreLayout = lay
    ? {
        kind: lay.kind,
        stair: lay.stair.map(L),
        lift: [{ x: lay.lift.x0, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y1 }, { x: lay.lift.x0, y: lay.lift.y1 }].map(L),
        liftDoor: [L(lay.liftDoor[0]), L(lay.liftDoor[1])] as [V, V],
        treads: lay.treads.map(([p, q]) => [L(p), L(q)] as [V, V]),
      }
    : undefined;
  return { div: { core, units: best.units, center: c, layout: 'pinwheel', ...(coreLayout ? { coreLayout } : {}) }, score: best.score };
}

/** Schnitte entlang des Rands für die Zielanteile der Typen; bestes Startpunkt-Raster, eingerastet auf Ecken/Kantenmitten */
function cut(P: V[], c: V, core: V[], types: UnitType[]): FanUnit[] | null {
  const n = P.length;
  // überstrichene Fläche je Kante (vom Kernzentrum aus)
  const edgeA = P.map((a, i) => tri(c, a, P[(i + 1) % n]!));
  const total = edgeA.reduce((s, x) => s + x, 0);
  if (total <= 0) return null;
  // Randpunkt an der Stelle s (0…total) der überstrichenen Fläche
  const at = (s: number): { p: V; edge: number } => {
    let x = ((s % total) + total) % total;
    for (let i = 0; i < n; i++) {
      if (x <= edgeA[i]! + 1e-9 || i === n - 1) {
        const t = edgeA[i]! > 0 ? Math.min(1, x / edgeA[i]!) : 0;
        const a = P[i]!;
        const b = P[(i + 1) % n]!;
        return { p: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, edge: i };
      }
      x -= edgeA[i]!;
    }
    return { p: P[0]!, edge: 0 };
  };
  // Rastpunkte: Ecken und Kantenmitten mit ihrer Lage s
  const snaps: number[] = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    snaps.push(acc, acc + edgeA[i]! / 2);
    acc += edgeA[i]!;
  }
  const weights = types.map((t) => UNIT_SIZES[t].nominal);
  const wsum = weights.reduce((s, x) => s + x, 0);
  const shares = weights.map((w) => (w / wsum) * total);
  let best: { cuts: number[]; dev: number } | null = null;
  for (const s0 of snaps) {
    const cuts = [s0];
    let pos = s0;
    let dev = 0;
    for (let k = 0; k < types.length - 1; k++) {
      pos += shares[k]!;
      // nächster Rastpunkt innerhalb ±12 % der Zielfläche
      let target = pos;
      let bestD = shares[k]! * 0.12;
      for (const sp of snaps)
        for (const off of [0, total, -total]) {
          const d = Math.abs(sp + off - pos);
          if (d < bestD) {
            bestD = d;
            target = sp + off;
          }
        }
      dev += Math.abs(target - pos) / shares[k]!;
      cuts.push(target);
      pos = target;
    }
    // letzte Wohnung: Rest bis zum Start
    const last = s0 + total - pos;
    dev += Math.abs(last - shares[types.length - 1]!) / shares[types.length - 1]!;
    if (!best || dev < best.dev) best = { cuts, dev };
  }
  if (!best) return null;
  const cutPts = best.cuts.map((s) => at(s));
  const units: FanUnit[] = [];
  for (let k = 0; k < types.length; k++) {
    const a = cutPts[k]!;
    const b = cutPts[(k + 1) % types.length]!;
    // Randkette von a nach b (gegen den Uhrzeigersinn)
    const chain: V[] = [a.p];
    let e = a.edge;
    let guard = 0;
    const sameEdgeForward = a.edge === b.edge && best.cuts[(k + 1) % types.length]! - best.cuts[k]! > 0 && (k + 1) % types.length !== 0;
    if (!sameEdgeForward || types.length === 1) {
      do {
        e = (e + 1) % n;
        chain.push(P[e]!);
        guard++;
      } while (e !== b.edge && guard <= n);
    }
    chain.push(b.p);
    const facade = chain.reduce((s, p, i) => (i ? s + dist(chain[i - 1]!, p) : 0), 0);
    if (facade < FAN_MIN_FACADE) return null;
    const qa = rayHit(c, a.p, core);
    const qb = rayHit(c, b.p, core);
    // Kernecken zwischen den Strahlen, rückwärts (von b nach a)
    const aa = ang(c, a.p);
    const ab = ang(c, b.p);
    const corners = core.filter((q) => angBetween(ang(c, q), aa, ab)).sort((x, y) => {
      const tw = 2 * Math.PI;
      return ((((ang(c, y) - aa) % tw) + tw) % tw) - ((((ang(c, x) - aa) % tw) + tw) % tw);
    });
    const poly = ensureCCW([qa, ...chain, qb, ...corners]);
    const gross = polygonArea(poly);
    units.push({ polygon: poly, unitType: types[k]!, grossArea: Math.round(gross * 10) / 10, netArea: Math.round(gross * FAN_NET_RATIO * 10) / 10, facade: Math.round(facade * 10) / 10 });
  }
  return units;
}

/** passt die gespeicherte Teilung noch zum Umriss (Fächer + Kern decken die Umrissfläche auf 1 %)? Sonst nach Umrissänderung veraltet */
export function fanMatches(fan: { core: V[]; units: { grossArea: number; arm?: object }[] } | undefined, poly: V[]): boolean {
  if (!fan?.units.length || poly.length < 3) return false;
  const A = polygonArea(poly);
  // Ring: die Aussparung für den Aufzug (Schacht und Zwickel bis zur Trennwand) gehört zur Halle, nicht zur Wohnung
  const covered = fan.units.reduce((s, u) => s + u.grossArea + ((u.arm as { liftNotch?: { area?: number } } | undefined)?.liftNotch?.area ?? 0), 0) + polygonArea(fan.core);
  return Math.abs(covered - A) <= 0.01 * A + 0.5;
}
