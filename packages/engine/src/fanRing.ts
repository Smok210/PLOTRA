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
const MIN_DOOR_EDGE = 3.5;
/** gerade Türkante am linken Ende (Tür, Diele), m */
const FIRST_DOOR_MIN = 3.25;
/** Abstand der Trennwand-Kandidaten längs der Fassade, m */
const CUT_STEP = 0.25;
const NET_MIN = 35;
const NET_MAX = 115;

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
  /** gerade Türkante an einem Ende: vom Türpunkt bis zur nächsten Ecke des Treppenhauses (links ab g_a, rechts ab g_b) */
  const leftDoor = (ca: Cut, cb: Cut): number => dist(ca.g, ca.k === cb.k ? cb.g : I[(ca.k + 1) % I.length]!);
  const rightDoor = (ca: Cut, cb: Cut): number => dist(cb.g, ca.k === cb.k ? ca.g : I[cb.k]!);
  const firstDoor = (ca: Cut, cb: Cut): number => Math.max(leftDoor(ca, cb), rightDoor(ca, cb));
  // Zahl der Wohnungen: Ringfläche durch die mittlere Zielfläche des Mix
  const shares = targetsOf(mix);
  const mean = shares.reduce((s, x) => s + x, 0);
  const total = acc;
  let best: { units: FanUnit[]; score: number } | null = null;
  for (let count = Math.max(5, Math.floor(ringArea / (mean * 1.6))); count <= Math.max(5, Math.ceil(ringArea / mean)) + 1; count++) {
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
          if (A > target * 2.2) break;
          if (doorLen(prev, c) < MIN_DOOR_EDGE || firstDoor(prev, c) < FIRST_DOOR_MIN) continue;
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
      if ((chosen[0]!.pos - last.pos + total) % total < MIN_FACADE || doorLen(last, chosen[0]!) < MIN_DOOR_EDGE || firstDoor(last, chosen[0]!) < FIRST_DOOR_MIN) continue;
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
        units.push({ polygon, unitType: ringType(net, mix), grossArea: Math.round(gross * 10) / 10, netArea: Math.round(net * 10) / 10, facade: Math.round(facadeLen(ca, cb) * 10) / 10, arm: armOf(ca, cb) });
      }
      if (!ok) continue;
      const areas = units.map((u) => u.grossArea);
      const spread = (Math.max(...areas) - Math.min(...areas)) / target;
      const typeDev = units.reduce((s, u) => s + Math.abs(UNIT_SIZES[u.unitType].nominal - u.netArea) / UNIT_SIZES[u.unitType].nominal, 0) / units.length;
      // Wohnungszahl nach der Geschossfläche (Nutzer 23.11.2026): Abweichung von Ringfläche / mittlere Zielfläche kostet
      const score = typeDev + 0.3 * spread + 0.2 * dev + 0.6 * Math.abs(count - ringArea / mean);
      if (!best || score < best.score - 1e-9) best = { units, score };
    }
  }
  if (!best) return null;
  const hall = hallOf(I, K, floorHeight);
  // Aufzug im Ring (Nutzer 23.11.2026: „in den Ring außen integrieren, nicht in den Luftraum“): am linken Türende der Wohnung mit der
  // längsten geraden Türkante, als Aussparung der Wohnung; die Tür rückt daneben
  const fits = best.units.map((u, i) => ({ u, i })).filter(({ u }) => (u.arm?.coreLen ?? 0) >= LIFT.w + MIN_DOOR_EDGE);
  const host = fits.length ? fits.reduce((m, x) => (x.u.netArea > m.u.netArea ? x : m)).i : 0;
  const ua = best.units[host]!;
  const arm = ua.arm!;
  if (arm.coreLen >= LIFT.w + MIN_DOOR_EDGE) {
    const at = (x: number, y: number): V => add(add(arm.origin, mul(arm.ex, x)), mul(arm.ey, y));
    hall.lift = [at(0, 0), at(LIFT.w, 0), at(LIFT.w, LIFT.d), at(0, LIFT.d)];
    // Aussparung im Umriss der Wohnung: die Ecke am Ursprung durch die drei Punkte der Aussparung ersetzen
    const ps = ua.polygon;
    const j = ps.findIndex((q) => dist(q, arm.origin) < 1e-6);
    if (j >= 0) {
      const prev = ps[(j - 1 + ps.length) % ps.length]!;
      const towardY = Math.abs((prev.x - arm.origin.x) * arm.ey.x + (prev.y - arm.origin.y) * arm.ey.y) > Math.abs((prev.x - arm.origin.x) * arm.ex.x + (prev.y - arm.origin.y) * arm.ex.y);
      const seq = towardY ? [at(0, LIFT.d), at(LIFT.w, LIFT.d), at(LIFT.w, 0)] : [at(LIFT.w, 0), at(LIFT.w, LIFT.d), at(0, LIFT.d)];
      const polygon = [...ps.slice(0, j), ...seq, ...ps.slice(j + 1)];
      const gross = polygonArea(polygon);
      const door = Math.min(1.5, arm.coreLen - LIFT.w - 0.6);
      const mid = (LIFT.w + arm.coreLen) / 2;
      best.units[host] = {
        ...ua, polygon, grossArea: Math.round(gross * 10) / 10, netArea: Math.round(gross * FAN_NET_RATIO * 10) / 10,
        arm: { ...arm, liftNotch: { w: LIFT.w, d: LIFT.d }, entry: [Math.round((mid - door / 2) * 1000) / 1000, Math.round((mid + door / 2) * 1000) / 1000], innerEdges: [...(arm.innerEdges ?? []), [at(0, LIFT.d), at(LIFT.w, LIFT.d)], [at(LIFT.w, 0), at(LIFT.w, LIFT.d)]] },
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
