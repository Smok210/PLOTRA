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
import { add, centroid, dist, distToPolygonBoundary, ensureCCW, mul, norm, pointInPolygon, polygonArea, rotate, sub, type V } from './geometry.js';
import { UNIT_SIZES, type UnitType } from './typologies.js';

export interface FanUnit {
  polygon: V[];
  unitType: UnitType;
  /** Bruttofläche des Fächers (m², ohne Kern) */
  grossArea: number;
  /** Nettofläche (Wohnfläche, Näherung 0,80 der Brutto) */
  netArea: number;
  /** Fassadenlänge (m) */
  facade: number;
}

export interface FanDivision {
  /** Kern (Treppe, Aufzug, Podest), gegen den Uhrzeigersinn */
  core: V[];
  units: FanUnit[];
  center: V;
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
export function fanDivision(poly: V[], mix: { name: string; percentage: number }[]): FanDivision | null {
  const P = ensureCCW(poly);
  if (P.length < 3 || !isCompactOutline(P)) return null;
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
  for (let n = bestN!.n; n >= 3; n--) {
    const types = n === bestN!.n ? bestN!.types : pickTypes(mix, n);
    const r = cut(P, c, core, types);
    if (r) return { core, units: r, center: c };
  }
  return null;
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
export function fanMatches(fan: { core: V[]; units: { grossArea: number }[] } | undefined, poly: V[]): boolean {
  if (!fan?.units.length || poly.length < 3) return false;
  const A = polygonArea(poly);
  const covered = fan.units.reduce((s, u) => s + u.grossArea, 0) + polygonArea(fan.core);
  return Math.abs(covered - A) <= 0.01 * A + 0.5;
}
