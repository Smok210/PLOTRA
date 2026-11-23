/**
 * Ring um ein Treppenhaus mit Luftraum (Dok. 69 §23, Nutzerregel 23.11.2026): große, tiefe Vieleck- und Freiform-Punkthäuser, für die vier
 * Wohnungen um einen Mittelkern zu groß sind.
 *
 *  - Treppenhaus: der Umriss um die größte Wohnungstiefe RING_DEPTH nach innen versetzt.
 *  - Wohnungen: der Ring zwischen Fassade und Treppenhaus; Trennwände senkrecht zur Fassade (nur dort, wo die Senkrechte die
 *    Treppenhauskante trifft); Wohnungstür an der Treppenhauskante, dort liegen Diele und Bad. Zahl der Wohnungen nach Ringfläche und Mix.
 *  - Im Treppenhaus: umlaufender Flur RING_CORRIDOR entlang der Kante, innen der Luftraum; die Treppe ist einläufig und folgt den
 *    Wänden um den Luftraum, der Aufzug steht am Luftraum gegenüber.
 */
import { add, cleanPolygon, dist, ensureCCW, insetPolygon, mul, norm, perp, polygonArea, sub, type V } from './geometry.js';
import { FAN_NET_RATIO, typeForArea, type FanDivision, type FanUnit } from './fan.js';
import { UNIT_SIZES, type UnitType } from './typologies.js';

/** größte Wohnungstiefe von der Fassade zum Treppenhaus (Nutzer 23.11.2026: 11 m), m */
export const RING_DEPTH = 11;
/** kleinste Wohnungstiefe, auf die bei kleineren Umrissen ausgewichen wird, m */
export const RING_DEPTH_MIN = 8.5;
/** umlaufender Flur im Treppenhaus, m */
export const RING_CORRIDOR = 1.5;
/** Laufbreite der einläufigen Treppe, m */
const STAIR_W = 1.2;
/** Auftritt und Steigung, m */
const TREAD = 0.28;
const RISER = 0.175;
/** Aufzug (Schacht außen) längs der Flurkante × Tiefe, m */
const LIFT = { w: 2.1, d: 2.3 } as const;
/** kleinste Fassade bzw. Türkante einer Wohnung, m */
const MIN_FACADE = 4.5;
const MIN_DOOR_EDGE = 2.0;
/** Abstand der Trennwand-Kandidaten längs der Fassade, m */
const CUT_STEP = 0.25;
const NET_MIN = 35;
const NET_MAX = 115;

type Mix = { name: string; percentage: number }[];

/** Trennwand: Fassadenpunkt f auf Kante s (Abstand t vom Kantenanfang), Treppenhauspunkt g auf Innenkante k */
interface Cut { s: number; t: number; k: number; f: V; g: V; pos: number }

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
export function ringDivision(poly: V[], mix: Mix, floorHeight = 3): FanDivision | null {
  const P = ensureCCW(cleanPolygon(poly));
  const n = P.length;
  // Wohnungstiefe: höchstens RING_DEPTH, bei kleineren Umrissen weniger (bis RING_DEPTH_MIN), damit Flur und Luftraum mit Treppe passen
  let depth = 0;
  let inset: ReturnType<typeof insetPolygon> = null;
  let voidIn: ReturnType<typeof insetPolygon> = null;
  for (let D = RING_DEPTH; D >= RING_DEPTH_MIN - 1e-9; D -= 0.25) {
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
  const src = inset.edgeSource;
  const K = voidIn.polygon;
  const ringArea = polygonArea(P) - polygonArea(I);
  // Trennwand-Kandidaten: je Innenkante k (Quelle s) die Senkrechten von der Fassadenkante, die die Innenkante treffen
  const cuts: Cut[] = [];
  const edgeStart: number[] = [];
  let acc = 0;
  for (let s = 0; s < n; s++) {
    edgeStart.push(acc);
    acc += dist(P[s]!, P[(s + 1) % n]!);
  }
  for (let k = 0; k < I.length; k++) {
    const s = src[k]!;
    const a = P[s]!;
    const b = P[(s + 1) % n]!;
    const d = norm(sub(b, a));
    const nrm = perp(d);
    const ta = (I[k]!.x - a.x) * d.x + (I[k]!.y - a.y) * d.y;
    const tb = (I[(k + 1) % I.length]!.x - a.x) * d.x + (I[(k + 1) % I.length]!.y - a.y) * d.y;
    for (let t = Math.ceil((ta + 0.6) / CUT_STEP) * CUT_STEP; t <= tb - 0.6 + 1e-9; t += CUT_STEP) {
      const f = add(a, mul(d, t));
      cuts.push({ s, t, k, f, g: add(f, mul(nrm, depth)), pos: edgeStart[s]! + t });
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
  // Zahl der Wohnungen: Ringfläche durch die mittlere Zielfläche des Mix
  const shares = targetsOf(mix);
  const mean = shares.reduce((s, x) => s + x, 0);
  const total = acc;
  let best: { units: FanUnit[]; score: number } | null = null;
  for (let count = Math.max(5, Math.floor(ringArea / mean)); count <= Math.max(5, Math.ceil(ringArea / mean)) + 1; count++) {
    const target = ringArea / count;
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
          if (span < MIN_FACADE) continue;
          const A = polygonArea(unitPoly(prev, c));
          const d = Math.abs(A - target) / target;
          if (A > target * 1.6) break;
          if (doorLen(prev, c) < MIN_DOOR_EDGE) continue;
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
      if ((chosen[0]!.pos - last.pos + total) % total < MIN_FACADE || doorLen(last, chosen[0]!) < MIN_DOOR_EDGE) continue;
      const units: FanUnit[] = [];
      for (let i = 0; i < chosen.length; i++) {
        const ca = chosen[i]!;
        const cb = chosen[(i + 1) % chosen.length]!;
        const polygon = ensureCCW(unitPoly(ca, cb));
        const gross = polygonArea(polygon);
        const net = gross * FAN_NET_RATIO;
        if (net < NET_MIN || net > NET_MAX) {
          ok = false;
          break;
        }
        units.push({ polygon, unitType: typeForArea(net, mix), grossArea: Math.round(gross * 10) / 10, netArea: Math.round(net * 10) / 10, facade: Math.round(facadeLen(ca, cb) * 10) / 10 });
      }
      if (!ok) continue;
      const areas = units.map((u) => u.grossArea);
      const spread = (Math.max(...areas) - Math.min(...areas)) / target;
      const typeDev = units.reduce((s, u) => s + Math.abs(UNIT_SIZES[u.unitType].nominal - u.netArea) / UNIT_SIZES[u.unitType].nominal, 0) / units.length;
      const score = typeDev + 0.5 * spread + 0.2 * dev;
      if (!best || score < best.score - 1e-9) best = { units, score };
    }
  }
  if (!best) return null;
  return { core: I, units: best.units, center: centerOf(I), layout: 'ring', hall: hallOf(I, K, floorHeight) };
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
  // Aufzug: Mitte der Kante gegenüber e0, am Flur (im Luftraum)
  const eL = (e0 + Math.floor(m / 2)) % m;
  const a = K[eL]!;
  const b = K[(eL + 1) % m]!;
  const d = norm(sub(b, a));
  const mid = add(a, mul(d, dist(a, b) / 2 - LIFT.w / 2));
  const nIn = inward(eL);
  const lift = [mid, add(mid, mul(d, LIFT.w)), add(add(mid, mul(d, LIFT.w)), mul(nIn, LIFT.d)), add(mid, mul(nIn, LIFT.d))];
  return { void: K, stair, treads, lift };
}
