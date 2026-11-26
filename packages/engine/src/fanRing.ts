/**
 * Ring um ein Treppenhaus mit Luftraum (Dok. 69 §23, Nutzerregel 23.11.2026): große, tiefe Vieleck- und Freiform-Punkthäuser, für die vier
 * Wohnungen um einen Mittelkern zu groß sind.
 *
 *  - Treppenhaus: der Umriss um die größte Wohnungstiefe RING_DEPTH nach innen versetzt.
 *  - Wohnungen: der Ring zwischen Fassade und Treppenhaus; Trennwände senkrecht zur Fassade (nur dort, wo die Senkrechte die
 *    Treppenhauskante trifft); Wohnungstür an der Treppenhauskante, dort liegen Diele und Bad. Zahl der Wohnungen nach Ringfläche und Mix.
 *  - Im Treppenhaus: umlaufender Flur RING_CORRIDOR entlang der Kante, innen der Luftraum; die Treppe ist einläufig und folgt den
 *    Wänden um den Luftraum; der Aufzug steht im Ring (Aussparung einer Wohnung), wenn keine Wohnung genug gerade Kante hat, in der Halle
 *    am Flur gegenüber der Treppe.
 */
import { add, cleanPolygon, dist, ensureCCW, insetPolygon, mul, norm, perp, polygonArea, polygonDistance, polygonInside, sub, type V } from './geometry.js';
import { FAN_NET_RATIO, typeForArea, type FanDivision, type FanUnit } from './fan.js';
import { UNIT_SIZES, type UnitType } from './typologies.js';

/**
 * größte Wohnungstiefe von der Fassade zum Treppenhaus (Nutzer 23.11.2026: 11 m; 25.11.2026: 9 m – bei 11 m blieben zwischen Zimmern und
 * Bad-Spange breite unbelichtete Wohnflure; 26.11.2026: 7,75 m – mit nur Bad, WC, Diele und Küche am Treppenhaus 1–1,5 m weniger tief), m
 */
export const RING_DEPTH = 7.75;
/** kleinste Wohnungstiefe, auf die bei kleineren Umrissen ausgewichen wird, m */
export const RING_DEPTH_MIN = 7.25;
/** umlaufender Flur im Treppenhaus, m */
export const RING_CORRIDOR = 1.5;
/** Laufbreite der einläufigen Treppe, m */
const STAIR_W = 1.2;
/** Auftritt und Steigung, m */
const TREAD = 0.28;
const RISER = 0.175;
/** Aufzug (Schacht außen) längs der Flurkante × Tiefe, m */
const LIFT = { w: 2.1, d: 2.3 } as const;
/** kleinste Fassade einer Wohnung, m (25.11.2026: 8 m – schmalere Ring-Wohnungen fanden mit „Eingang hinten“ bei 9 m Tiefe keinen Grundriss) */
const MIN_FACADE = 8;
const MIN_DOOR_EDGE = 3.5;
/** gerade Türkante am linken Ende (Tür, Diele), m */
const FIRST_DOOR_MIN = 3.25;
/**
 * gerade Türkante nach Wohnungsgröße (brutto, m²): Tür 0,3 + Stich 1,375 + Bad 1,875 (2 Zi), dazu das WC 1,375 (ab 3 Zi) – dort liegen
 * sie unverzerrt am Treppenhaus (Host-Abbildung, Dok. 69 §23 Stufe 5)
 */
function firstDoorMin(gross: number): number {
  return gross * FAN_NET_RATIO > 80 ? 5 : gross * FAN_NET_RATIO > 55 ? 3.75 : FIRST_DOOR_MIN;
}
/**
 * gerade Treppenhauskante der Wohnung mit Aufzug: Aufzug + Tür, Stich, Bad (wie 2 Zi; das WC rückt hinter das Bad) + 0,5 m Wohnküche
 */
function liftHostEdge(gross: number): number {
  return LIFT.w + Math.min(firstDoorMin(gross), 3.75) + 0.5;
}
/** Knick der Treppenhauskante, der als gerade gilt (Grad) */
export const FLAT_KNOT_DEG = 25;
/** Abstand der Trennwand-Kandidaten längs der Fassade, m */
const CUT_STEP = 0.25;
/** Trennwand: Abstand ihres Fassadenendes von der Fassadenecke, Abstand ihres Treppenhausendes von der Treppenhausecke, m */
const CUT_CORNER_MIN = 3.5;
const CUT_INNER_MIN = 0.4;
/** kleinster Winkel zwischen Trennwand und Treppenhauskante, Grad */
const CUT_INNER_DEG = 70;
/** Knick, ab dem eine Fassadenecke als Ecke zählt (Grad); Abstand der Trennwand von flachen Knicken, m */
const CUT_CORNER_DEG = 30;
const CUT_FLAT_MIN = 0.5;
/** Tiefe der Eckzone (wie Host RING_ZONE_DEPTH), m; kleinste gerade Fassade einer Wohnung, m; Wertung je fehlendem Anteil */
const CORNER_ZONE_DEPTH = 5.25;
const STRAIGHT_MIN = 7;
const NARROW_COST = 3;
const NET_MIN = 35;
/** Gewicht der Flächenspanne in der Wertung (gleich große Wohnungen bevorzugt; 0,3 ergab im Sechseck 1300 abwechselnd Studio/4 Zi) */
const RING_SPREAD_W = 1;
/** Wertung: Teilung ohne Wohnung, die den Aufzug aufnehmen kann */
const NO_LIFT_COST = 2;
const NET_MAX = 115;
/**
 * Deckel des Treppenhauses (Nutzer 25.11.2026: „Treppenräume viel zu groß“, „Treppenhaus deckeln“): größte lichte Weite (doppelter
 * Innenkreis) und größte Fläche. Darüber wird die Halle ein offener Innenhof mit umlaufendem Laubengang, Treppe und Aufzug am Hof
 * (Nutzer 25.11.2026: „Ring wie jetzt, Halle offen“); der Hof zählt nicht zur Geschossfläche.
 */
export const RING_HALL_MAX_W = 11;
export const RING_HALL_MAX_A = 110;

type Mix = { name: string; percentage: number }[];

/** Trennwand: Fassadenpunkt f auf Kante s (Abstand t vom Kantenanfang), Treppenhauspunkt g auf Innenkante k */
interface Cut { s: number; t: number; k: number; f: V; g: V; pos: number }

/** Wohnungstyp nach Fläche, im Mix: größer als der größte Mix-Typ bleibt dieser (keine 5-Zimmer-Wohnung außerhalb des Mix) */
function ringType(net: number, mix: Mix): UnitType {
  const inMix = mix.filter((m) => m.percentage > 0 && m.name in UNIT_SIZES).map((m) => m.name as UnitType);
  if (!inMix.length) return typeForArea(net, mix);
  const largest = inMix.reduce((b, t) => (UNIT_SIZES[t].nominal > UNIT_SIZES[b].nominal ? t : b), inMix[0]!);
  return net > UNIT_SIZES[largest].max ? largest : typeForArea(net, mix);
}

function targetsOf(mix: Mix): number[] {
  const inMix = mix.filter((m) => m.percentage > 0 && m.name in UNIT_SIZES);
  const pool = inMix.length ? inMix : [{ name: '2-bed', percentage: 100 }];
  const total = pool.reduce((s, m) => s + m.percentage, 0);
  return pool.map((m) => (UNIT_SIZES[m.name as UnitType].nominal / FAN_NET_RATIO) * (m.percentage / total));
}

/**
 * Ring-Teilung (Dok. 69 §23); null, wenn das Treppenhaus zu klein wird oder keine Teilung mit mindestens fünf Wohnungen entsteht.
 * floorHeight: Geschosshöhe für die Treppe (Stufenzahl).
 */
export function ringDivision(poly: V[], mix: Mix, floorHeight = 3, height?: number): FanDivision | null {
  // durchgesteckte Variante (Nutzer 26.11.2026): 8–11 m tief, wenn der Innenhof dabei noch belichtet ist – die tiefste zuerst
  const through = ringThrough(poly, mix, floorHeight, height);
  if (through) return through;
  // ohne belichteten Hof bleibt der Ring bei den bisherigen Größen (bis 45 m Tiefe, 2000 m²)
  if (polygonArea(poly) > 2000) return null;
  // größte Wohnungstiefe zuerst; reicht die Treppenhauskante bei kleinen Umrissen nicht für Türkanten von MIN_DOOR_EDGE, wird die
  // Wohnungstiefe schrittweise kleiner (das Treppenhaus wächst) bis RING_DEPTH_MIN
  // zuerst nur Teilungen mit Aufzug im Ring (eine Wohnung mit genug gerader Treppenhauskante), dann ohne
  // reicht die gerade Kante auch bei RING_DEPTH_MIN für keine Wohnung, steht der Aufzug in der Halle am Flur (Nutzer 24.11.2026), bei der
  // größten Wohnungstiefe, bei der er dort neben der Treppe Platz hat
  const tried: FanDivision[] = [];
  for (let Dm = RING_DEPTH; Dm >= RING_DEPTH_MIN - 1e-9; Dm -= 0.5) {
    const r = ringDivisionAt(poly, mix, floorHeight, Dm);
    if (r && r.units.some((u) => u.arm?.liftNotch)) return r;
    if (r) tried.push(r);
  }
  for (const r of tried) {
    const lift = r.hall ? hallLift(r.hall.void, r.hall.stair) : null;
    if (lift) return { ...r, hall: { ...r.hall!, lift } };
  }
  return tried[0] ?? null;
}

/**
 * Aufzug in der Halle (Ausweichfall, Nutzer 24.11.2026): im Luftraum an dessen Kante, die Tür zum Flur, möglichst weit von der Treppe;
 * null, wenn er neben der Treppe nicht passt. Punkte 0–1 liegen an der Flurkante.
 */
function hallLift(K: V[], stair: V[][]): V[] | null {
  const m = K.length;
  let best: { r: V[]; score: number } | null = null;
  for (let i = 0; i < m; i++) {
    const a = K[i]!;
    const b = K[(i + 1) % m]!;
    const L = dist(a, b);
    if (L < LIFT.w + 0.1) continue;
    const d = norm(sub(b, a));
    const nIn = mul(perp(d), LIFT.d);
    for (let t = 0.05; t + LIFT.w <= L - 0.05 + 1e-9; t += 0.25) {
      const p0 = add(a, mul(d, t));
      const p1 = add(a, mul(d, t + LIFT.w));
      const r = [p0, p1, add(p1, nIn), add(p0, nIn)];
      if (!polygonInside(r, K, 0.02)) continue;
      const gap = Math.min(...stair.map((st) => polygonDistance(r, st)));
      if (gap < 0.3) continue;
      // weit weg von der Treppe (bis 3 m zählt), dann mittig auf der Kante
      const score = Math.min(gap, 3) - 0.05 * Math.abs(t + LIFT.w / 2 - L / 2);
      if (!best || score > best.score) best = { r, score };
    }
  }
  return best?.r ?? null;
}

/** Tiefen der durchgesteckten Ring-Wohnungen in der Reihenfolge der Versuche (Nutzer 26.11.2026: 8–11 m), m */
// zuerst 9,5 m (Nutzer 26.11.2026: „Diele kleiner“ – bei 10,5–11 m wird der Nachtflur lang), dann tiefer, dann flacher
export const RING_THROUGH_DEPTHS = [9.5, 10, 9, 10.5, 8.5, 11, 8] as const;
/**
 * Innenhof „halbwegs belichtet“ (Annahme, Nutzer 26.11.2026): lichte Weite des Hofs innerhalb des Laubengangs mindestens die Gebäudehöhe,
 * mindestens RING_COURT_MIN_W
 */
export const RING_COURT_MIN_W = 12;
export const RING_COURT_H_RATIO = 1;
/** durchgesteckt: kleinste Fassade (schmalere, kleinere Wohnungen), m; Zielfläche an Fassadenecken bzw. an geraden Stücken (Faktor) */
const THROUGH_MIN_FACADE = 6.25;
const THROUGH_CORNER_F = 1.25;
const THROUGH_STRAIGHT_F = 0.7;
/** durchgesteckt: Wohnungen kleiner als der Mix-Mittelwert (beidseitig belichtet, keine Schlafräume am Laubengang) */
const THROUGH_MEAN_F = 1;
/** durchgesteckt: größte Eckwohnung (netto), m² */
const THROUGH_NET_MAX = 135;
/** durchgesteckt, Ecke: gerade Hofkante für Nachttrakt (Schlafen + Zimmer) und Diele, m; ab dieser Nettofläche 4 Zi, m² */
const THROUGH_CORNER_DOOR = 7.75;
const THROUGH_CORNER_4ZI_NET = 85;
/** durchgesteckt, Ecke: größte Bruttofläche (Variante A: Wohnküche über Eck bis etwa 45 m²; wächst der Baukörper, kommen kleine Wohnungen dazwischen – Nutzer 26.11.2026), Ausweichwert, m² */
const THROUGH_CORNER_GROSS_MAX = 125;
const THROUGH_CORNER_GROSS_MAX2 = 140;

/** durchgesteckte Ring-Teilung oder null (Hof zu klein, keine Teilung) */
function ringThrough(poly: V[], mix: Mix, floorHeight: number, height?: number): FanDivision | null {
  const P = ensureCCW(cleanPolygon(poly));
  const H = height ?? floorHeight * 4;
  const need = Math.max(RING_COURT_MIN_W, RING_COURT_H_RATIO * H);
  // zuerst alle Tiefen mit Ecken bis THROUGH_CORNER_GROSS_MAX, dann (größere Ecken nötig) bis THROUGH_CORNER_GROSS_MAX2
  for (const cornerMax of [THROUGH_CORNER_GROSS_MAX, THROUGH_CORNER_GROSS_MAX2])
    for (const D of RING_THROUGH_DEPTHS) {
      const ins = insetPolygon(P, D);
      const vin = ins ? insetPolygon(ins.polygon, RING_CORRIDOR) : null;
      if (!vin || !insetPolygon(vin.polygon, need / 2)) continue;
      const r = ringDivisionAt(poly, mix, floorHeight, D, true, cornerMax);
      if (r) return r;
    }
  return null;
}

function ringDivisionAt(poly: V[], mix: Mix, floorHeight: number, depthMax: number, through = false, cornerMax = THROUGH_CORNER_GROSS_MAX): FanDivision | null {
  const P = ensureCCW(cleanPolygon(poly));
  const n = P.length;
  // Wohnungstiefe: höchstens RING_DEPTH, bei kleineren Umrissen weniger (bis RING_DEPTH_MIN), damit Flur und Luftraum mit Treppe passen
  let depth = 0;
  let inset: ReturnType<typeof insetPolygon> = null;
  let voidIn: ReturnType<typeof insetPolygon> = null;
  for (let D = depthMax; D >= (through ? depthMax : RING_DEPTH_MIN) - 1e-9; D -= 0.25) {
    const ins = insetPolygon(P, D);
    const vin = ins ? insetPolygon(ins.polygon, RING_CORRIDOR) : null;
    if (ins && vin && insetPolygon(vin.polygon, STAIR_W + 0.5)) {
      depth = D;
      inset = ins;
      voidIn = vin;
      break;
    }
  }
  if (!inset || !voidIn) return null;
  const I = inset.polygon;
  const court = through || polygonArea(I) > RING_HALL_MAX_A || !!insetPolygon(I, RING_HALL_MAX_W / 2);
  const src = inset.edgeSource;
  const K = voidIn.polygon;
  const ringArea = polygonArea(P) - polygonArea(I);
  // Trennwand-Kandidaten (Nutzer 24.11.2026: Wohnungstrennwände treffen rechtwinklig auf ein gerades Stück Außenwand, nicht in die
  // Ecken): die Senkrechte von der Fassadenkante s im Abstand ≥ CUT_CORNER_MIN von ihren Ecken; sie endet, wo sie die Treppenhauskante
  // trifft (auch eine Nachbarkante im Eckbereich), nicht näher als CUT_INNER_MIN an einer Treppenhausecke
  const cuts: Cut[] = [];
  const edgeStart: number[] = [];
  let acc = 0;
  for (let s = 0; s < n; s++) {
    edgeStart.push(acc);
    acc += dist(P[s]!, P[(s + 1) % n]!);
  }
  const cross2 = (u: V, w: V) => u.x * w.y - u.y * w.x;
  const properCross = (p1: V, p2: V, q1: V, q2: V): boolean => {
    const d1 = cross2(sub(q2, q1), sub(p1, q1));
    const d2 = cross2(sub(q2, q1), sub(p2, q1));
    const d3 = cross2(sub(p2, p1), sub(q1, p1));
    const d4 = cross2(sub(p2, p1), sub(q2, p1));
    return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
  };
  const m = I.length;
  const cornerTurn = (i: number): number => {
    const u = norm(sub(P[i]!, P[(i - 1 + n) % n]!));
    const w = norm(sub(P[(i + 1) % n]!, P[i]!));
    return (Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y))) * 180) / Math.PI;
  };
  for (let s = 0; s < n; s++) {
    const a = P[s]!;
    const b = P[(s + 1) % n]!;
    const d = norm(sub(b, a));
    const nrm = perp(d);
    const L = dist(a, b);
    // Abstand zur Ecke nur an echten Ecken (Knick ≥ CUT_CORNER_DEG); flache Knicke (Ellipse, Freiform) zählen als gerade Fassade
    const turnAt = (i: number): number => {
      const u = norm(sub(P[i]!, P[(i - 1 + n) % n]!));
      const w = norm(sub(P[(i + 1) % n]!, P[i]!));
      return (Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y))) * 180) / Math.PI;
    };
    const m0 = turnAt(s) >= CUT_CORNER_DEG ? CUT_CORNER_MIN : CUT_FLAT_MIN;
    const m1 = turnAt((s + 1) % n) >= CUT_CORNER_DEG ? CUT_CORNER_MIN : CUT_FLAT_MIN;
    for (let t = Math.ceil(m0 / CUT_STEP) * CUT_STEP; t <= L - m1 + 1e-9; t += CUT_STEP) {
      const f = add(a, mul(d, t));
      let hit: { lam: number; k: number; g: V } | null = null;
      for (let k = 0; k < m; k++) {
        const q0 = I[k]!;
        const q1 = I[(k + 1) % m]!;
        const e = sub(q1, q0);
        const den = cross2(nrm, e);
        if (Math.abs(den) < 1e-9) continue;
        const w = sub(q0, f);
        const lam = cross2(w, e) / den;
        const u = cross2(w, nrm) / den;
        if (lam <= 1e-6 || u < 0 || u > 1) continue;
        const le = Math.hypot(e.x, e.y);
        if (u * le < CUT_INNER_MIN || (1 - u) * le < CUT_INNER_MIN) {
          if (!hit || lam < hit.lam) hit = { lam, k: -1, g: f };
          continue;
        }
        // Trennwand trifft die Treppenhauskante nicht spitz (Nutzer 24.11.2026: keine spitzen Innenecken an Trennwand und Kern)
        const sinA = Math.abs(cross2(nrm, e)) / le;
        if (sinA < Math.sin((CUT_INNER_DEG * Math.PI) / 180)) {
          if (!hit || lam < hit.lam) hit = { lam, k: -1, g: f };
          continue;
        }
        if (!hit || lam < hit.lam) hit = { lam, k, g: add(f, mul(nrm, lam)) };
      }
      if (!hit || hit.k < 0 || hit.lam > 1.6 * depth) continue;
      // nicht durch eine andere Fassadenkante (nicht konvexe Umrisse)
      let blocked = false;
      for (let j = 0; j < n && !blocked; j++) if (j !== s && properCross(f, hit.g, P[j]!, P[(j + 1) % n]!)) blocked = true;
      if (blocked) continue;
      cuts.push({ s, t, k: hit.k, f, g: hit.g, pos: edgeStart[s]! + t });
    }
  }
  if (cuts.length < 5) return null;
  cuts.sort((x, y) => x.pos - y.pos);
  // Wohnung zwischen zwei Schnitten (im Uhrzeigersinn der Fassade): Fassade f_a … f_b, Treppenhaus g_b … g_a
  const unitPoly = (ca: Cut, cb: Cut): V[] => {
    const outer: V[] = [ca.f];
    for (let s = ca.s; s !== cb.s; s = (s + 1) % n) outer.push(P[(s + 1) % n]!);
    outer.push(cb.f);
    const inner: V[] = [cb.g];
    for (let k = cb.k; k !== ca.k; k = (k - 1 + I.length) % I.length) inner.push(I[k]!);
    inner.push(ca.g);
    return cleanPolygon([...outer, ...inner]);
  };
  const chainLen = (ps: V[]) => ps.slice(1).reduce((s, q, i) => s + dist(ps[i]!, q), 0);
  const facadeLen = (ca: Cut, cb: Cut): number => {
    const pts: V[] = [ca.f];
    for (let s = ca.s; s !== cb.s; s = (s + 1) % n) pts.push(P[(s + 1) % n]!);
    pts.push(cb.f);
    return chainLen(pts);
  };
  const doorLen = (ca: Cut, cb: Cut): number => {
    const pts: V[] = [ca.g];
    for (let k = ca.k; k !== cb.k; k = (k + 1) % I.length) pts.push(I[(k + 1) % I.length]!);
    pts.push(cb.g);
    return chainLen(pts);
  };
  /**
   * Armrahmen (wie die Windmühle, Dok. 69 §23): Ursprung am linken Türpunkt g_a, ex längs der Fassadenkante von ca, ey zur Fassade. Links die
   * gerade Trennwand (x = 0), unten die Treppenhauskante bis zur ersten Ecke des Treppenhauses (Tür in ihrer Mitte), rechts Treppenhauskante
   * und Trennwand ohne Fenster (partyRight), oben die Fassade über die Ecken hinweg.
   */
  const armOf = (ca: Cut, cb: Cut): NonNullable<FanUnit['arm']> => {
    // Rahmen an der Seite mit der längeren geraden Türkante: links ab g_a längs der Kante von ca, sonst gespiegelt ab g_b
    const right = rightDoor(ca, cb) > leftDoor(ca, cb) + 1e-6;
    const c0 = right ? cb : ca;
    const a = P[c0.s]!;
    const b = P[(c0.s + 1) % n]!;
    const ex = right ? norm(sub(a, b)) : norm(sub(b, a));
    const ey = mul(perp(norm(sub(b, a))), -1);
    const firstInner = ca.k === cb.k ? (right ? ca.g : cb.g) : right ? I[cb.k]! : I[(ca.k + 1) % I.length]!;
    const coreLen = Math.round(dist(c0.g, firstInner) * 1000) / 1000;
    const door = Math.min(1.5, coreLen - 0.6);
    const innerEdges: [V, V][] = [[ca.g, ca.f], [cb.g, cb.f]];
    const inner: V[] = [ca.g];
    for (let k = ca.k; k !== cb.k; k = (k + 1) % I.length) inner.push(I[(k + 1) % I.length]!);
    inner.push(cb.g);
    for (let i = 0; i + 1 < inner.length; i++) innerEdges.push([inner[i]!, inner[i + 1]!]);
    const facade: V[] = [ca.f];
    for (let s0 = ca.s; s0 !== cb.s; s0 = (s0 + 1) % n) facade.push(P[(s0 + 1) % n]!);
    facade.push(cb.f);
    return {
      origin: c0.g, ex, ey, coreLen, coreDepth: RING_CORRIDOR,
      entry: [Math.round((coreLen / 2 - door / 2) * 1000) / 1000, Math.round((coreLen / 2 + door / 2) * 1000) / 1000],
      partyRight: true, innerEdges,
      // Ketten für die Abbildung des Hosts, ab der Seite des Rahmens (x = 0)
      ring: { inner: right ? [...inner].reverse() : inner, facade: right ? [...facade].reverse() : facade },
    };
  };
  /**
   * gerade Türkante an einem Ende: vom Türpunkt bis zur nächsten Ecke des Treppenhauses (links ab g_a, rechts ab g_b); flache Knicke
   * (Richtungswechsel unter FLAT_KNOT_DEG, z. B. Ellipse als Vieleck) zählen als gerade
   */
  const turn = (k: number): number => {
    const a = I[(k - 1 + I.length) % I.length]!, b = I[k]!, c = I[(k + 1) % I.length]!;
    const u = norm(sub(b, a)), w = norm(sub(c, b));
    return (Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y))) * 180) / Math.PI;
  };
  const leftDoor = (ca: Cut, cb: Cut): number => {
    if (ca.k === cb.k) return dist(ca.g, cb.g);
    let L = dist(ca.g, I[(ca.k + 1) % I.length]!);
    for (let k = (ca.k + 1) % I.length; k !== cb.k && turn(k) < FLAT_KNOT_DEG; k = (k + 1) % I.length) L += dist(I[k]!, I[(k + 1) % I.length]!);
    return L;
  };
  const rightDoor = (ca: Cut, cb: Cut): number => {
    if (ca.k === cb.k) return dist(ca.g, cb.g);
    let L = dist(cb.g, I[cb.k]!);
    for (let k = cb.k; k !== ca.k && turn(k) < FLAT_KNOT_DEG; k = (k - 1 + I.length) % I.length) L += dist(I[k]!, I[(k - 1 + I.length) % I.length]!);
    return L;
  };
  const firstDoor = (ca: Cut, cb: Cut): number => Math.max(leftDoor(ca, cb), rightDoor(ca, cb));
  // Zahl der Wohnungen: Ringfläche durch die mittlere Zielfläche des Mix
  const shares = targetsOf(mix);
  const mean = shares.reduce((s, x) => s + x, 0) * (through ? THROUGH_MEAN_F : 1);
  const minFacade = through ? THROUGH_MIN_FACADE : MIN_FACADE;
  // durchgesteckt: Tür am Laubengang, keine unverzerrte Zone für Diele und Bad nötig
  const doorMin = (A: number) => (through ? MIN_DOOR_EDGE : firstDoorMin(A));
  // durchgesteckt, Ecke (Nutzer 26.11.2026, Variante A): Nachttrakt mit zwei Schlafräumen und Diele an der geraden Hofkante
  const doorMinAt = (ca: Cut, cb: Cut, A: number) => (through && atCorner(ca, cb) ? THROUGH_CORNER_DOOR : doorMin(A));
  // durchgesteckt: große Wohnungen an den Fassadenecken (Nutzer 26.11.2026)
  const atCorner = (ca: Cut, cb: Cut): boolean => {
    for (let s0 = ca.s; s0 !== cb.s; s0 = (s0 + 1) % n) if (cornerTurn((s0 + 1) % n) >= CUT_CORNER_DEG) return true;
    return false;
  };
  let nCorner = 0;
  for (let i = 0; i < n; i++) if (cornerTurn(i) >= CUT_CORNER_DEG) nCorner++;
  const targetOf = (ca: Cut, cb: Cut, t: number) => (through ? t * (atCorner(ca, cb) ? THROUGH_CORNER_F : THROUGH_STRAIGHT_F) : t);
  const total = acc;
  let best: { units: FanUnit[]; score: number } | null = null;
  for (let count = Math.max(5, Math.floor(ringArea / (mean * 1.6))); count <= Math.max(5, Math.ceil(ringArea / mean)) + 1; count++) {
    // durchgesteckt: Zielfläche so, dass Ecken (THROUGH_CORNER_F) und gerade Stücke (THROUGH_STRAIGHT_F) zusammen die Ringfläche füllen
    const target = through ? ringArea / (Math.min(count, nCorner) * THROUGH_CORNER_F + Math.max(0, count - nCorner) * THROUGH_STRAIGHT_F) : ringArea / count;
    // Startschnitte: jeder 4. Kandidat (Rechenzeit)
    for (let si = 0; si < cuts.length; si += 4) {
      const chosen: Cut[] = [cuts[si]!];
      let ok = true;
      let dev = 0;
      for (let u = 0; u < count - 1 && ok; u++) {
        const prev = chosen[chosen.length - 1]!;
        // nächster Schnitt: Fläche am nächsten am Ziel, Fassade und Türkante lang genug
        let pick: { c: Cut; d: number } | null = null;
        for (let j = 1; j < cuts.length; j++) {
          const c = cuts[(cuts.indexOf(prev) + j) % cuts.length]!;
          if (c === chosen[0]) break;
          const span = (c.pos - prev.pos + total) % total;
          if (span < minFacade) continue;
          const A = polygonArea(unitPoly(prev, c));
          const tg = targetOf(prev, c, target);
          const d = Math.abs(A - tg) / tg;
          if (A > tg * 2.2) break;
          if (doorLen(prev, c) < MIN_DOOR_EDGE || firstDoor(prev, c) < doorMinAt(prev, c, A)) continue;
          // durchgesteckt, Ecke: höchstens THROUGH_CORNER_GROSS_MAX (Wohnküche über Eck sonst über 50 m²)
          if (through && atCorner(prev, c) && A > cornerMax) continue;
          if (!pick || d < pick.d) pick = { c, d };
        }
        if (!pick) ok = false;
        else {
          chosen.push(pick.c);
          dev += pick.d;
        }
      }
      if (!ok) continue;
      // letzte Wohnung schließt den Ring
      const last = chosen[chosen.length - 1]!;
      if (through && atCorner(last, chosen[0]!) && polygonArea(unitPoly(last, chosen[0]!)) > cornerMax) continue;
      if ((chosen[0]!.pos - last.pos + total) % total < minFacade || doorLen(last, chosen[0]!) < MIN_DOOR_EDGE || firstDoor(last, chosen[0]!) < doorMinAt(last, chosen[0]!, polygonArea(unitPoly(last, chosen[0]!)))) continue;
      const units: FanUnit[] = [];
      for (let i = 0; i < chosen.length; i++) {
        const ca = chosen[i]!;
        const cb = chosen[(i + 1) % chosen.length]!;
        const polygon = ensureCCW(unitPoly(ca, cb));
        const gross = polygonArea(polygon);
        const net = gross * FAN_NET_RATIO;
        if (net < NET_MIN || net > (through ? THROUGH_NET_MAX : NET_MAX)) {
          ok = false;
          break;
        }
        // durchgesteckt, Ecke (Nutzer 26.11.2026, Variante A „Wohnküche über Eck“): 4 Zi – Schlafen und Zimmer am Nachtflur, Wohnküche mit
        // Loggia über Eck, Zimmer an der Wohnküche, Küche am Laubengang; kleinere Ecken 3 Zi
        const t0 = ringType(net, mix);
        const unitType: UnitType = through && atCorner(ca, cb) ? (net >= THROUGH_CORNER_4ZI_NET ? '3-bed' : '2-bed') : t0;
        units.push({ polygon, unitType, grossArea: Math.round(gross * 10) / 10, netArea: Math.round(net * 10) / 10, facade: Math.round(facadeLen(ca, cb) * 10) / 10, arm: { ...armOf(ca, cb), ...(through ? { through: true as const } : {}) } });
      }
      if (!ok) continue;
      const areas = units.map((u) => u.grossArea);
      // durchgesteckt: Ecken groß, Rest klein – die Spanne zählt gegen die eigene Zielfläche
      const spread = through
        ? units.reduce((t, u, i) => t + Math.abs(u.grossArea - targetOf(chosen[i]!, chosen[(i + 1) % chosen.length]!, target)), 0) / units.length / target
        : (Math.max(...areas) - Math.min(...areas)) / target;
      const typeDev = units.reduce((s, u) => s + Math.abs(UNIT_SIZES[u.unitType].nominal - u.netArea) / UNIT_SIZES[u.unitType].nominal, 0) / units.length;
      // Wohnungszahl nach der Geschossfläche (Nutzer 23.11.2026): Abweichung von Ringfläche / mittlere Zielfläche kostet
      // Aufzug im Ring braucht eine Wohnung mit langer gerader Treppenhauskante
      const liftOk = through || units.some((u) => (u.arm?.coreLen ?? 0) >= liftHostEdge(u.grossArea));
      // gerade Fassade je Wohnung (ohne die Eckzonen, in denen die Senkrechten beider Schenkel zusammenlaufen): zu wenig → zu schmale Zimmer
      let narrow = 0;
      for (let i = 0; i < chosen.length; i++) {
        const ca = chosen[i]!;
        const cb = chosen[(i + 1) % chosen.length]!;
        let straight = facadeLen(ca, cb);
        for (let s0 = ca.s; s0 !== cb.s; s0 = (s0 + 1) % n) {
          const th = (cornerTurn((s0 + 1) % n) * Math.PI) / 180;
          if ((th * 180) / Math.PI >= CUT_CORNER_DEG) straight -= 2 * CORNER_ZONE_DEPTH * Math.tan(th / 2);
        }
        if (straight < STRAIGHT_MIN) narrow += (STRAIGHT_MIN - straight) / STRAIGHT_MIN;
      }
      const score = typeDev + RING_SPREAD_W * spread + 0.2 * dev + 0.6 * Math.abs(count - ringArea / mean) + (liftOk ? 0 : NO_LIFT_COST) + NARROW_COST * narrow;
      if (!best || score < best.score - 1e-9) best = { units, score };
    }
  }
  if (!best) return null;
  const hall = hallOf(I, K, floorHeight);
  if (court) hall.court = true;
  if (through) {
    // durchgesteckt: Aufzug am Laubengang im Hof (keine Aussparung einer Wohnung)
    hall.through = true;
    const lift = hallLift(hall.void, hall.stair);
    if (lift) hall.lift = lift;
    return { core: I, units: best.units, center: centerOf(I), layout: 'ring', hall };
  }
  // Aufzug im Ring (Nutzer 23.11.2026: „in den Ring außen integrieren, nicht in den Luftraum“): am linken Türende der Wohnung mit der
  // längsten geraden Türkante, als Aussparung der Wohnung; die Tür rückt daneben
  // Wirt: neben dem Aufzug muss die gerade Kante noch Tür, Stich, Bad (und WC) unverzerrt tragen (firstDoorMin + 0,75 für die Wohnküche);
  // sonst die Wohnung mit der längsten geraden Kante
  const need = (u: FanUnit) => liftHostEdge(u.grossArea);
  const fits = best.units.map((u, i) => ({ u, i })).filter(({ u }) => (u.arm?.coreLen ?? 0) >= need(u));
  const host = fits.length
    ? fits.reduce((m, x) => (x.u.netArea > m.u.netArea ? x : m)).i
    : best.units.map((u, i) => ({ u, i })).reduce((m, x) => ((x.u.arm?.coreLen ?? 0) - need(x.u) > (m.u.arm?.coreLen ?? 0) - need(m.u) ? x : m)).i;
  const ua = best.units[host]!;
  const arm = ua.arm!;
  if (arm.coreLen >= need(ua)) {
    const at = (x: number, y: number): V => add(add(arm.origin, mul(arm.ex, x)), mul(arm.ey, y));
    // am Ende der geraden Treppenhauskante (Nutzer: im Ring): das Türende bleibt für Tür, Diele und Bad frei, neben dem Aufzug liegt das
    // schmale Ende der Wohnküche (Sechseck 906: Aufzug am Türende ließ der Wohnung keinen Grundriss, 24.11.2026)
    const xl = arm.coreLen - LIFT.w;
    hall.lift = [at(xl, 0), at(arm.coreLen, 0), at(arm.coreLen, LIFT.d), at(xl, LIFT.d)];
    const ps = ua.polygon;
    const n2 = ps.length;
    const j = ps.findIndex((q) => dist(q, arm.origin) < 1e-6);
    const k = ps.findIndex((q) => dist(q, at(arm.coreLen, 0)) < 1e-3);
    // Aussparung bis zur Trennwand (Nutzer 24.11.2026: keine Löcher): hinter dem Aufzug läuft die Treppenhauskante um die Ecke weiter –
    // der Zwickel bis zur Tiefe des Aufzugs gehört zur Halle (Vorraum), nicht zur Wohnung
    let polygon: V[] | null = null;
    let cross: V = at(arm.coreLen, LIFT.d);
    if (j >= 0 && k >= 0 && ((j + 1) % n2 === k || (k + 1) % n2 === j)) {
      const fwd = (j + 1) % n2 === k;
      // Umlauf ab dem Ursprung in Richtung Treppenhauskante
      const ring: V[] = [];
      for (let i = 0; i < n2; i++) ring.push(ps[(j + (fwd ? i : n2 - i)) % n2]!);
      const ly = (q: V) => (q.x - arm.origin.x) * arm.ey.x + (q.y - arm.origin.y) * arm.ey.y;
      const out: V[] = [ring[0]!, at(xl, 0), at(xl, LIFT.d)];
      let i = 1;
      // Ecken unterhalb der Aufzugstiefe (Treppenhauskante hinter dem Aufzug, Fuß der Trennwand) entfallen; die Kante, die die Tiefe
      // kreuzt, bekommt den Schnittpunkt
      while (i < ring.length && ly(ring[i]!) < LIFT.d - 1e-9) {
        const a0 = ring[i]!;
        const a1 = ring[(i + 1) % ring.length]!;
        if (ly(a1) >= LIFT.d - 1e-9) {
          const t = (LIFT.d - ly(a0)) / (ly(a1) - ly(a0));
          cross = add(a0, mul(sub(a1, a0), t));
          out.push(cross);
        }
        i++;
      }
      for (; i < ring.length; i++) out.push(ring[i]!);
      polygon = fwd ? out : [out[0]!, ...out.slice(1).reverse()];
    }
    if (polygon) {
      const gross = polygonArea(polygon);
      const door = Math.min(1.5, xl - 0.6);
      // Wohnung mit Aufzug ab 4 Zi einen Typ kleiner: der Aufzug kostet Fläche und gerade Treppenhauskante (Messung Sechseck 906, 24.11.2026)
      const ORDER: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
      const oi = ORDER.indexOf(ua.unitType);
      const unitType = oi >= 3 ? ORDER[oi - 1]! : ua.unitType;
      best.units[host] = {
        ...ua, unitType, polygon, grossArea: Math.round(gross * 10) / 10, netArea: Math.round(gross * FAN_NET_RATIO * 10) / 10,
        arm: { ...arm, liftNotch: { w: LIFT.w, d: LIFT.d, x: Math.round(xl * 1000) / 1000, area: Math.round((ua.grossArea - gross) * 10) / 10 }, entry: [0.3, Math.round((0.3 + door) * 1000) / 1000], innerEdges: [...(arm.innerEdges ?? []), [at(xl, 0), at(xl, LIFT.d)], [at(xl, LIFT.d), cross]] },
      };
    }
  }
  return { core: I, units: best.units, center: centerOf(I), layout: 'ring', hall };
}

function centerOf(ps: V[]): V {
  return ps.reduce((m, q) => ({ x: m.x + q.x / ps.length, y: m.y + q.y / ps.length }), { x: 0, y: 0 });
}

/**
 * Treppenhaus: Flurring zwischen Treppenhauskante I und Luftraum K; einläufige Treppe entlang der Kante von K (im Luftraum), beginnend in
 * der Mitte der längsten Kante, so lang wie die Stufenzahl verlangt (folgt den Ecken); Aufzug an der gegenüberliegenden Kante.
 */
function hallOf(I: V[], K: V[], floorHeight: number): NonNullable<FanDivision['hall']> {
  void I;
  const steps = Math.ceil(floorHeight / RISER);
  const runLen = (steps - 1) * TREAD;
  const m = K.length;
  // längste Kante von K
  let e0 = 0;
  for (let i = 0; i < m; i++) if (dist(K[i]!, K[(i + 1) % m]!) > dist(K[e0]!, K[(e0 + 1) % m]!)) e0 = i;
  const inward = (i: number): V => {
    const a = K[i]!;
    const b = K[(i + 1) % m]!;
    return perp(norm(sub(b, a)));
  };
  // Innenlinie des Laufs (um die Laufbreite versetzt); gleiche Eckenzahl, sonst nur die Kante e0
  const K2 = insetPolygon(K, STAIR_W)?.polygon;
  const same = !!K2 && K2.length === m;
  // ein durchgehender Lauf ab der Mitte von e0 entlang der Kante (gegen den Uhrzeigersinn), über die Ecken hinweg
  const outer: V[] = [];
  const inner: V[] = [];
  const treads: [V, V][] = [];
  let left = runLen;
  let i = e0;
  let start = dist(K[e0]!, K[(e0 + 1) % m]!) / 2 - Math.min(runLen, dist(K[e0]!, K[(e0 + 1) % m]!)) / 2;
  let tAcc = 0;
  for (let guard = 0; guard < m && left > 1e-6; guard++) {
    const a = K[i]!;
    const b = K[(i + 1) % m]!;
    const d = norm(sub(b, a));
    const L = dist(a, b);
    const seg = Math.min(left, L - start);
    const w = mul(inward(i), STAIR_W);
    const p0 = add(a, mul(d, start));
    const p1 = add(a, mul(d, start + seg));
    if (!outer.length) {
      outer.push(p0);
      inner.push(add(p0, w));
    }
    for (let t = Math.ceil(tAcc / TREAD) * TREAD - tAcc; t <= seg + 1e-9; t += TREAD) {
      const q = add(p0, mul(d, t));
      treads.push([q, add(q, w)]);
    }
    tAcc += seg;
    left -= seg;
    if (left <= 1e-6 || !same) {
      outer.push(p1);
      inner.push(add(p1, w));
      break;
    }
    // Ecke: der Lauf folgt der Wand (Eckpunkt außen auf K, innen auf K2)
    outer.push(b);
    inner.push(K2![(i + 1) % m]!);
    i = (i + 1) % m;
    start = 0;
  }
  const stair = [[...outer, ...inner.reverse()]];
  return { void: K, stair, treads, lift: [] as V[] };
}
