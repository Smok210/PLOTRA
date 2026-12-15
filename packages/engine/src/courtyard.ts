/**
 * Hof aus einem zu tiefen kompakten Umriss (Nutzer 11.12.2026, Freiformen): Quadrat 30 × 30 m, Achteck Ø 30 m, Rundbau Ø 36 m oder
 * ein großes unregelmäßiges Vieleck haben ohne Hof Wohnungen ohne Fassade (Tiefe > 2 × Wohnungstiefe + Erschließung) – weder Punkthaus
 * mit vier Wohnungen noch großes Punkthaus mit Flurring passen. Typologie Blockrand/Hofhaus: ein geschlossener Ring entlang des Umrisses
 * (wie der gezeichnete O-Block), Tiefe 13,5 … 11 m, Hof mindestens COURT_MIN m breit. Runde Umrisse werden dafür auf höchstens
 * MAX_VERTICES Ecken vereinfacht (Ringabschnitte brauchen gerade Schenkel).
 */
import { add, cleanPolygon, clipPolygon, dist, dot, ensureCCW, insetPolygon, mul, norm, polygonArea, simplifyInside, sub, type V } from './geometry.js';
import { lineOutline, polygonToLine, rasterIou } from './polygonLine.js';
import { cornerLegMaxFirst, cornerLegMaxSecond } from './segmentation.js';
import type { PolylineFootprint } from './types.js';

const DEPTHS = [13.5, 12.5, 12, 11];
export const COURT_MIN = 6;
const MAX_VERTICES = 8;
/** kürzester Schenkel der Ringmittellinie (m) */
const MIN_LEG = 8;

/** Vereinfachung: wiederholt die Ecke mit dem kleinsten Flächenbeitrag entfernen (Visvalingam), bis höchstens n Ecken bleiben */
function simplify(P: V[], n: number): V[] {
  let Q = [...P];
  const tri = (a: V, b: V, c: V) => Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  while (Q.length > n) {
    let k = 0;
    let best = Infinity;
    for (let i = 0; i < Q.length; i++) {
      const a = tri(Q[(i - 1 + Q.length) % Q.length]!, Q[i]!, Q[(i + 1) % Q.length]!);
      if (a < best) {
        best = a;
        k = i;
      }
    }
    Q.splice(k, 1);
  }
  return Q;
}

/** Ring-Mittellinie (geschlossen, erster Punkt am Ende wiederholt) und Tiefe, oder null, wenn kein Hof von COURT_MIN entsteht */
export function courtyardRing(poly: V[], o: { courtMin?: number; depths?: readonly number[] } = {}): PolylineFootprint | null {
  const P0 = ensureCCW(poly);
  // kurze Kanten (Rundbau) zusammenfassen; Rundbau (Dok. 121 §17, 15.12.2026): Visvalingam lässt bei 24 Ecken ungleiche Schenkel
  // (< MIN_LEG) stehen – zweite Fassung mit gleichmäßig über den Umfang verteilten Ecken (regelmäßiges Achteck/Sechseck)
  const variants = P0.length > MAX_VERTICES ? [simplify(P0, MAX_VERTICES), ...[MAX_VERTICES, 6].map((n) => evenly(P0, n))] : [P0];
  for (const P of variants) {
    const r = ringOf(P, o);
    if (r) return r;
  }
  // frei gezeichnetes Vieleck mit einer kurzen Kante (Zufallsprüfung 16.12.2026: 8,2-m-Kante am 50-m-Achteck, Ringglied unter MIN_LEG –
  // statt Ring ein Riegel mit 47 % Planfläche): die Ecke mit der kleinsten Flächenwirkung weglassen, solange die Fläche um höchstens
  // 4 % abweicht
  const A0 = Math.abs(polygonArea(P0));
  for (let n = P0.length - 1; n >= 5 && P0.length <= MAX_VERTICES; n--) {
    const S = simplify(P0, n);
    if (Math.abs(Math.abs(polygonArea(S)) - A0) > 0.04 * A0) break;
    const r = ringOf(S, o);
    if (r) return r;
  }
  return null;
}

/** n Ecken des Umrisses, gleichmäßig über den Umfang verteilt (je Abschnitt die Ecke, die dem Sollpunkt am nächsten liegt) */
function evenly(P: V[], n: number): V[] {
  const cum = [0];
  for (let i = 0; i < P.length; i++) cum.push(cum[i]! + dist(P[i]!, P[(i + 1) % P.length]!));
  const L = cum[P.length]!;
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    const t = (k * L) / n;
    let best = 0;
    for (let i = 0; i < P.length; i++) if (Math.abs(cum[i]! - t) < Math.abs(cum[best]! - t)) best = i;
    if (!out.includes(best)) out.push(best);
  }
  return out.sort((a, b) => a - b).map((i) => P[i]!);
}

function ringOf(P: V[], o: { courtMin?: number; depths?: readonly number[] }): PolylineFootprint | null {
  // Büro (Dok. 121, Lichthof 12–24 m): breiterer Hof; Mindesttiefe 11 m bleibt
  const courtMin = o.courtMin ?? COURT_MIN;
  for (const d of o.depths ?? DEPTHS) {
    // Hof: Umriss um d nach innen; mindestens courtMin breit (um weitere courtMin/2 versetzt besteht er noch)
    const court = insetPolygon(P, d);
    if (!court || court.polygon.length < 3 || !insetPolygon(court.polygon, courtMin / 2)) continue;
    const mid = insetPolygon(P, d / 2);
    if (!mid || mid.polygon.length < 3) continue;
    const C = mid.polygon;
    if (C.some((p, i) => dist(p, C[(i + 1) % C.length]!) < MIN_LEG)) continue;
    if (polygonArea(court.polygon) < courtMin * courtMin) continue;
    const pts = [...C, C[0]!].map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
    return { type: 'polyline', points: pts, width: d, alignment: 'center' };
  }
  return null;
}

/**
 * Offener Hof (U, drei Flügel) für Umrisse, deren geschlossener Ring zu kurze Schenkel hätte (Quadrat 30 × 30 m: Ring-Mittellinie 19 m
 * – „zu kurz für Abschnitte“; ab rund 24 m plant der Ring): Viereck im Umriss (simplifyInside), Mittellinie d/2 innen, eine Seite offen,
 * die Enden bis an die Fassade verlängert. Kandidaten je offener Seite, die längeren Schenkel zuerst.
 */
export function courtyardU(poly: V[]): PolylineFootprint[] {
  const Q = ensureCCW(poly.length > 4 ? simplifyInside(poly, 4, 0.2) : poly);
  if (Q.length !== 4) return [];
  const out: { fp: PolylineFootprint; score: number }[] = [];
  for (const d of [12, 11]) {
    const mid = insetPolygon(Q, d / 2);
    if (!mid || mid.polygon.length !== 4) continue;
    const C = mid.polygon;
    for (let k = 0; k < 4; k++) {
      // offene Seite C[k] → C[k+1]: Linie C[k+1] → C[k+2] → C[k+3] → C[k]
      const a = C[(k + 1) % 4]!;
      const b = C[(k + 2) % 4]!;
      const c = C[(k + 3) % 4]!;
      const e = C[k]!;
      // Enden um d/2 bis an die Fassade verlängern (längs des jeweiligen Schenkels)
      const a2 = add(a, mul(norm(sub(a, b)), d / 2));
      const e2 = add(e, mul(norm(sub(e, c)), d / 2));
      const legs = [dist(a2, b), dist(b, c), dist(c, e2)];
      if (Math.min(...legs) < 16) continue;
      // Hofbreite: Abstand der Flügel-Innenseiten
      if (dist(b, c) - d < COURT_MIN) continue;
      const pts = [a2, b, c, e2].map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
      const fp: PolylineFootprint = { type: 'polyline', points: pts, width: d, alignment: 'center' };
      // ganz im Umriss (vierte Paritätsprüfung 16.12.2026: am Keil-Trapez ragte das verlängerte Ende des schrägen Schenkels 26 m² über
      // die Fassade)
      if (lineOutline(fp).some((p) => !nearInside(p, Q, 0.3))) continue;
      out.push({ fp, score: -legs.reduce((x, y) => x + y, 0) });
    }
  }
  return out.sort((x, y) => x.score - y.score).map((x) => x.fp);
}

/**
 * Zeilenpaar (Nutzer 11.12.2026, Freiformen): zu tief für Wohnungen ohne Hof, zu klein für Ring oder U (Quadrat 30 × 30 m, Achteck
 * Ø 30 m) – zwei parallele Riegel an gegenüberliegenden Seiten, dazwischen eine Gasse von mindestens COURT_MIN. Je Richtung einer Kante:
 * Umriss auf die Normale projiziert, je ein Streifen der Tiefe d von beiden Seiten, jeder Streifen als Linie (Deckung ≥ 0,85, schräge
 * Giebel erlaubt). Ergebnis: die beiden Streifen (Umriss) mit ihren Linien, die längsten zuerst.
 */
export function courtyardBars(poly: V[]): { polygon: V[]; line: PolylineFootprint }[][] {
  const P = ensureCCW(poly);
  const dirs: V[] = [];
  for (let i = 0; i < P.length; i++) {
    const e = sub(P[(i + 1) % P.length]!, P[i]!);
    if (Math.hypot(e.x, e.y) < 3) continue;
    const d = norm(e);
    if (!dirs.some((q) => Math.abs(dot(q, d)) > Math.cos((5 * Math.PI) / 180))) dirs.push(d);
  }
  const out: { parts: { polygon: V[]; line: PolylineFootprint }[]; score: number }[] = [];
  const BIG = 1e3;
  for (const u of dirs) {
    const n = { x: -u.y, y: u.x };
    const proj = P.map((p) => dot(p, n));
    const m0 = Math.min(...proj);
    const m1 = Math.max(...proj);
    const D = m1 - m0;
    for (const d of [13.5, 12.5, 12, 11]) {
      if (D - 2 * d < COURT_MIN - 1e-6 || D - 2 * d > 3 * COURT_MIN) continue;
      const band = (a: number, b: number): V[] => [add(mul(u, -BIG), mul(n, a)), add(mul(u, BIG), mul(n, a)), add(mul(u, BIG), mul(n, b)), add(mul(u, -BIG), mul(n, b))];
      const parts: { polygon: V[]; line: PolylineFootprint }[] = [];
      for (const [a, b] of [[m0, m0 + d], [m1 - d, m1]] as const) {
        const strip0 = cleanPolygon(clipPolygon(P, band(a, b)));
        if (strip0.length < 3) break;
        // Achteck/Rundbau: Streifen mit Knick an der Giebelseite → Viereck im Streifen (schräger Giebel), kleine Ecken entfallen
        const strip = strip0.length > 4 ? simplifyInside(strip0, 4, 0.2) : strip0;
        const l = polygonToLine(strip, { minIou: 0.85 });
        if (!l || l.footprint.points.length !== 2) break;
        parts.push({ polygon: strip, line: l.footprint });
      }
      if (parts.length === 2) {
        const len = parts.reduce((s0, q) => s0 + dist(q.line.points[0]!, q.line.points[1]!), 0);
        out.push({ parts, score: -len - d });
        break;
      }
    }
  }
  return out.sort((a, b) => a.score - b.score).map((x) => x.parts);
}

/**
 * Winkel (L, zwei Flügel) um einen zu zwei Seiten offenen Hof: zu groß für ein Punkthaus mit vier Wohnungen, zu schmal für ein
 * Zeilenpaar (Kopfbau am Riegel, rund 25–28 m). Viereck im Umriss, Mittellinie d/2 innen, je Ecke ein Winkel, Enden bis an die Fassade.
 */
export function courtyardL(poly: V[]): PolylineFootprint[] {
  const Q = ensureCCW(poly.length > 4 ? simplifyInside(poly, 4, 0.2) : poly);
  if (Q.length !== 4) return [];
  const out: { fp: PolylineFootprint; score: number }[] = [];
  for (const d of [12.5, 12, 11]) {
    const mid = insetPolygon(Q, d / 2);
    if (!mid || mid.polygon.length !== 4) continue;
    const C = mid.polygon;
    for (let k = 0; k < 4; k++) {
      const a = C[(k + 3) % 4]!;
      const b = C[k]!;
      const c = C[(k + 1) % 4]!;
      // Schenkel bis an die Fassade, höchstens bis zu den gemessenen Grenzen der Eckteilung (erster Schenkel mit dem Kern, zweiter):
      // dazwischen liegt eine Lücke, in der weder ein Eckmodul noch Eck + eigener Abschnitt plant (Kopfbau 20 + 15 m bei 12 m Tiefe)
      const l1 = Math.min(dist(a, b) + d / 2, cornerLegMaxFirst(d) - 0.01);
      const l2 = Math.min(dist(b, c) + d / 2, cornerLegMaxSecond(d, l1) - 0.01);
      const a2 = add(b, mul(norm(sub(a, b)), l1));
      const c2 = add(b, mul(norm(sub(c, b)), l2));
      const legs = [l1, l2];
      if (Math.min(...legs) < 10.5) continue;
      const pts = [a2, b, c2].map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }));
      out.push({ fp: { type: 'polyline', points: pts, width: d, alignment: 'center' }, score: -(legs[0]! + legs[1]!) * d });
    }
  }
  return out.sort((x, y) => x.score - y.score).map((x) => x.fp);
}

/**
 * Keil (Nutzer 11.12.2026, Freiformen: Riegel, der von 12 auf 20 m Tiefe wächst): die Fassaden laufen auseinander, als eine Linie deckt
 * er nicht. Quer zur Achse in n gleich lange Stücke geschnitten, jedes Stück ein Riegel mit eigener Tiefe (Deckung ≥ 0,93) – ein Verbund
 * aus gestuften Abschnitten. Achse: längste Kante.
 */
export function taperPieces(poly: V[]): { polygon: V[]; line: PolylineFootprint }[] | null {
  const P = ensureCCW(poly);
  if (P.length < 4 || P.length > 6) return null;
  let k = 0;
  for (let i = 1; i < P.length; i++) if (dist(P[i]!, P[(i + 1) % P.length]!) > dist(P[k]!, P[(k + 1) % P.length]!)) k = i;
  // Achse: Winkelhalbierende der längsten Kante und der ihr am ehesten gegenüberliegenden (Keil symmetrisch zur Mitte)
  const d1 = norm(sub(P[(k + 1) % P.length]!, P[k]!));
  let d2: V | null = null;
  for (let i = 0; i < P.length; i++) {
    if (i === k) continue;
    const di = norm(sub(P[(i + 1) % P.length]!, P[i]!));
    if (dot(di, d1) < -Math.cos((15 * Math.PI) / 180) && (!d2 || dot(di, d1) < dot(d2, d1))) d2 = di;
  }
  if (!d2) return null;
  const u = norm(sub(d1, d2));
  const n = { x: -u.y, y: u.x };
  const pu = P.map((p) => dot(p, u));
  const u0 = Math.min(...pu);
  const u1 = Math.max(...pu);
  const L = u1 - u0;
  const BIG = 1e3;
  for (let m = 2; m <= 5; m++) {
    if (L / m < 10) break;
    const parts: { polygon: V[]; line: PolylineFootprint }[] = [];
    for (let i = 0; i < m; i++) {
      const a = u0 + (L * i) / m;
      const b = u0 + (L * (i + 1)) / m;
      const box = [add(mul(u, a), mul(n, -BIG)), add(mul(u, b), mul(n, -BIG)), add(mul(u, b), mul(n, BIG)), add(mul(u, a), mul(n, BIG))];
      const piece = cleanPolygon(clipPolygon(P, box));
      if (piece.length < 3) break;
      // Linie längs der Achse (polygonToLine nähme die parallelen Schnittkanten als Fassaden): Mitte und Tiefe aus dem Querschnitt
      // in der Stückmitte, Deckung ≥ 0,93
      const pn = piece.map((p) => dot(p, n));
      const lo = Math.min(...pn);
      const hi = Math.max(...pn);
      const mids: number[] = [];
      for (const t of [0.25, 0.5, 0.75]) {
        const um = a + (b - a) * t;
        const xs: number[] = [];
        for (let q = 0; q < piece.length; q++) {
          const p0 = piece[q]!;
          const p1 = piece[(q + 1) % piece.length]!;
          const a0 = dot(p0, u) - um;
          const a1 = dot(p1, u) - um;
          if ((a0 < 0) !== (a1 < 0)) xs.push(dot(p0, n) + ((dot(p1, n) - dot(p0, n)) * a0) / (a0 - a1));
        }
        if (xs.length >= 2) mids.push(Math.max(...xs) - Math.min(...xs), (Math.max(...xs) + Math.min(...xs)) / 2);
      }
      if (mids.length < 6) break;
      const w = Math.round(((mids[0]! + mids[2]! + mids[4]!) / 3) * 100) / 100;
      const c = (mids[1]! + mids[3]! + mids[5]!) / 3;
      void lo; void hi;
      if (w < 7 || w > 25) break;
      // Schnitte als verdeckte Strecken (Dok. 69: dort keine Fenster), die Enden bleiben Giebel – mit Fuge (joints) fand der Generator
      // für das tiefe Stück keine Giebelwohnung (5 Zi, 8 × 17,3 m), mit verdecktem Giebel plant er (Prüfstand 11.12.2026)
      const cutAt = (t: number): { a: V; b: V } | null => {
        const on = piece.filter((p) => Math.abs(dot(p, u) - t) < 0.05);
        if (on.length < 2) return null;
        const byN = [...on].sort((p, q) => dot(p, n) - dot(q, n));
        return { a: byN[0]!, b: byN[byN.length - 1]! };
      };
      const covered = [i > 0 ? cutAt(a) : null, i < m - 1 ? cutAt(b) : null].filter((x): x is { a: V; b: V } => !!x);
      // tiefe Stücke (15–18,5 m) mit Mittelgang: Spännerwohnungen über 17 m Tiefe findet der Generator nicht (Keil 9,40 × 17,30 m)
      const mg = w >= 15 - 1e-6 && w <= 18.5 + 1e-6 ? { mittelgang: [true] } : {};
      const line: PolylineFootprint = { type: 'polyline', points: [add(mul(u, a), mul(n, c)), add(mul(u, b), mul(n, c))].map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 })), width: w, alignment: 'center', ...(covered.length ? { covered } : {}), ...mg };
      if (rasterIou(piece, lineOutline(line)) < 0.93) break;
      parts.push({ polygon: piece, line });
    }
    if (parts.length === m) return parts;
  }
  return null;
}

/**
 * Stumpfer Knick (Nutzer 11.12.2026, Freiformen: Winkel 135°): das Knotenmodul plant die Eckwohnung im Keil nicht – der Umriss wird auf
 * Gehrung geteilt (Schnitt durch den Knickpunkt der Mittellinie, senkrecht zur Winkelhalbierenden), jedes Stück ein Riegel mit schrägem
 * Giebel, der Schnitt als verdeckte Strecke.
 */
export function mitreSplit(poly: V[], line: PolylineFootprint): { polygon: V[]; line: PolylineFootprint }[] | null {
  if (line.points.length !== 3) return null;
  const [a, k, c] = line.points as [V, V, V];
  const u = norm(sub(k, a));
  const v = norm(sub(c, k));
  const bis = norm(add(u, v));
  const d = { x: -bis.y, y: bis.x };
  const BIG = 1e3;
  const half = (s0: number): V[] => [add(add(k, mul(d, -BIG)), mul(bis, 0)), add(k, mul(d, BIG)), add(add(k, mul(d, BIG)), mul(bis, s0 * BIG)), add(add(k, mul(d, -BIG)), mul(bis, s0 * BIG))];
  const out: { polygon: V[]; line: PolylineFootprint }[] = [];
  for (const s0 of [-1, 1]) {
    const piece = cleanPolygon(clipPolygon(ensureCCW(poly), ensureCCW(half(s0))));
    if (piece.length < 4) return null;
    const l = polygonToLine(piece, { minIou: 0.9 });
    if (!l || l.footprint.points.length !== 2) return null;
    const on = piece.filter((p) => Math.abs(dot(sub(p, k), bis)) < 0.05);
    if (on.length < 2) return null;
    const byD = [...on].sort((p, q) => dot(p, d) - dot(q, d));
    out.push({ polygon: piece, line: { ...l.footprint, covered: [{ a: byD[0]!, b: byD[byD.length - 1]! }] } });
  }
  return out;
}


/**
 * Dreieck (Nutzer 11.12.2026, Freiformen): im Fächer trägt die Wohnung in der spitzen Ecke (60°, 13 m lang) in keiner Größe einen
 * Grundriss, für zwei Flügel um einen Hof ist es zu klein (30 m). Abgeleitet vom Trapez (plant): ein Riegel mit schrägen Giebeln an der
 * längsten Seite, die Spitze als Knoten ohne Wohnungen (Gemeinschaftsraum, wie der Knoten im Y). Tiefe: die größte, deren Trapez als
 * Linie deckt.
 */
export function triangleCut(poly: V[]): { bar: { polygon: V[]; line: PolylineFootprint }; tip: V[] } | null {
  const P = ensureCCW(poly);
  if (P.length !== 3) return null;
  let k = 0;
  for (let i = 1; i < 3; i++) if (dist(P[i]!, P[(i + 1) % 3]!) > dist(P[k]!, P[(k + 1) % 3]!)) k = i;
  const A = P[k]!;
  const B = P[(k + 1) % 3]!;
  const e = norm(sub(B, A));
  const n = { x: -e.y, y: e.x };
  const BIG = 1e3;
  for (const d of [14, 13.5, 13, 12.5, 12]) {
    const band = (a: number, b: number): V[] => [add(add(A, mul(e, -BIG)), mul(n, a)), add(add(A, mul(e, BIG)), mul(n, a)), add(add(A, mul(e, BIG)), mul(n, b)), add(add(A, mul(e, -BIG)), mul(n, b))];
    const bar = cleanPolygon(clipPolygon(P, band(0, d)));
    const tip = cleanPolygon(clipPolygon(P, band(d, BIG)));
    if (bar.length !== 4 || tip.length !== 3 || polygonArea(tip) < 20) continue;
    const l = polygonToLine(bar, { minIou: 0.9 });
    if (!l || l.footprint.points.length !== 2) continue;
    const on = bar.filter((p) => Math.abs(dot(sub(p, A), n) - d) < 0.05);
    if (on.length !== 2) continue;
    return { bar: { polygon: bar, line: { ...l.footprint, covered: [{ a: on[0]!, b: on[1]! }] } }, tip };
  }
  return null;
}

/**
 * Dicke Winkel-, T- und U-Formen (Dok. 121 §17, Büro/Hotel auf selbstgezeichneten Baukörpern): an einer einspringenden Ecke entlang
 * einer anliegenden Kante quer durch den Umriss schneiden, bis jedes Teil ein Viereck ist – jedes Teil bekommt danach seine eigene
 * Typologie (Geschossplatte, Ring mit Lichthof, Riegelpaar). Bevorzugt der Schnitt mit dem größten kleinsten Teil. null: konvex oder
 * nicht in höchstens `maxParts` Vierecke teilbar.
 */
export function rectPieces(poly: V[], maxParts = 4): { pieces: V[][]; chords: { a: V; b: V }[] } | null {
  const P = cleanPolygon(ensureCCW(poly));
  const n = P.length;
  if (n <= 4) return n === 4 ? { pieces: [P], chords: [] } : null;
  if (maxParts < 2) return null;
  const cross = (a: V, b: V, c: V) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  let best: { pieces: V[][]; chords: { a: V; b: V }[]; score: number } | null = null;
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n]!, r = P[i]!, c = P[(i + 1) % n]!;
    if (cross(a, r, c) >= -1e-6) continue; // nur einspringende Ecken
    for (const d of [norm(sub(r, a)), norm(sub(r, c))]) {
      // Halbebenen links/rechts der Schnittgeraden durch r in Richtung d (großes Viereck als konvexer Clip)
      const BIG = 1e4;
      const nrm = { x: -d.y, y: d.x };
      const half = (sgn: number): V[] => {
        const o = add(r, mul(nrm, sgn * 1e-9));
        const q = [add(o, mul(d, -BIG)), add(o, mul(d, BIG)), add(add(o, mul(d, BIG)), mul(nrm, sgn * BIG)), add(add(o, mul(d, -BIG)), mul(nrm, sgn * BIG))];
        return ensureCCW(q);
      };
      const parts = [half(1), half(-1)].map((h) => cleanPolygon(clipPolygon(P, h))).filter((q) => q.length >= 3 && polygonArea(q) > 1);
      if (parts.length !== 2) continue;
      const subs = parts.map((q) => rectPieces(q, maxParts - 1));
      if (subs.some((x) => !x)) continue;
      const pieces = subs.flatMap((x) => x!.pieces);
      if (pieces.length > maxParts) continue;
      // Sehne: Schnitt der Geraden mit dem Umriss (gemeinsame Kante beider Teile)
      const on = parts[0]!.filter((p) => Math.abs(dot(sub(p, r), nrm)) < 0.01);
      if (on.length < 2) continue;
      const ts = on.map((p) => dot(sub(p, r), d));
      const chord = { a: add(r, mul(d, Math.min(...ts))), b: add(r, mul(d, Math.max(...ts))) };
      const score = Math.min(...pieces.map((q) => Math.min(...q.map((p, k) => dist(p, q[(k + 1) % q.length]!))))) - pieces.length;
      if (!best || score > best.score) best = { pieces, chords: [chord, ...subs.flatMap((x) => x!.chords)], score };
    }
  }
  return best ? { pieces: best.pieces, chords: best.chords } : null;
}

/**
 * Flügel entlang der Außenkanten (Dok. 121 §17, Hotel/Wohnheim auf dickem L/U): ist jede Kante, die nicht auf der konvexen Hülle liegt,
 * eine Kante an einer einspringenden Ecke und bilden die Hüllkanten genau einen zusammenhängenden Lauf, wird der Baukörper ein
 * durchgehender Flügel der Tiefe d längs dieses Laufs (Winkel bzw. U mit Garten im Innenwinkel) – statt getrennter Riegel je Teilstück.
 * Liefert die Mittellinie (offen) oder null.
 */
export function outerWing(poly: V[], d: number): V[] | null {
  const P = cleanPolygon(ensureCCW(poly));
  const n = P.length;
  if (n < 6) return null;
  const cross = (a: V, b: V, c: V) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const reflex = P.map((r, i) => cross(P[(i - 1 + n) % n]!, r, P[(i + 1) % n]!) < -1e-6);
  if (!reflex.some(Boolean)) return null;
  // Kante i (P[i] → P[i+1]) liegt auf der Hülle, wenn alle Punkte links davon liegen
  const onHull = P.map((a, i) => { const b = P[(i + 1) % n]!; return P.every((q) => cross(a, b, q) >= -1e-6); });
  for (let i = 0; i < n; i++) if (!onHull[i] && !reflex[i] && !reflex[(i + 1) % n]) return null;
  // genau ein Lauf von Hüllkanten
  const starts = P.map((_, i) => onHull[i] && !onHull[(i - 1 + n) % n]).map((x, i) => (x ? i : -1)).filter((i) => i >= 0);
  if (starts.length !== 1) return null;
  const s0 = starts[0]!;
  const chain: number[] = [];
  for (let k = 0; k < n && onHull[(s0 + k) % n]; k++) chain.push((s0 + k) % n);
  if (chain.length < 2) return null;
  const h = d / 2;
  const inN = (i: number): V => { const a = P[i]!, b = P[(i + 1) % n]!; const t = norm(sub(b, a)); return { x: -t.y, y: t.x }; };
  const pts: V[] = [add(P[chain[0]!]!, mul(inN(chain[0]!), h))];
  for (let k = 0; k + 1 < chain.length; k++) {
    const i = chain[k]!, j = chain[k + 1]!;
    const a = add(P[i]!, mul(inN(i), h)), da = sub(P[(i + 1) % n]!, P[i]!);
    const b = add(P[j]!, mul(inN(j), h)), db = sub(P[(j + 1) % n]!, P[j]!);
    const den = da.x * db.y - da.y * db.x;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((b.x - a.x) * db.y - (b.y - a.y) * db.x) / den;
    pts.push(add(a, mul(da, t)));
  }
  const last = chain[chain.length - 1]!;
  pts.push(add(P[(last + 1) % n]!, mul(inN(last), h)));
  // jeder Schenkel braucht Länge für Zimmer
  for (let k = 0; k + 1 < pts.length; k++) if (dist(pts[k]!, pts[k + 1]!) < 8) return null;
  return pts.map((q) => ({ x: Math.round(q.x * 1000) / 1000, y: Math.round(q.y * 1000) / 1000 }));
}

/**
 * Mittige Flügel in den Vierecken einer Teilung (Dok. 121 §17, Hotel/Wohnheim am dicken T): je Teil eine Mittellinie längs der langen
 * Seite (Tiefe d); stößt ein Teil quer an ein anderes, wird seine Linie bis an dessen Flügelfassade verlängert – die Flügel bleiben
 * verbunden, statt durch den Rest der Tiefe getrennt. null, wenn ein Teil kein Rechteck oder schmaler als d ist.
 */
export function pieceWings(pieces: V[][], d: number): { a: V; b: V; joints: { start?: number; end?: number }; covered: { a: V; b: V }[] }[] | null {
  const lines: { a: V; b: V; u: V; c: V; joints: { start?: number; end?: number }; covered: { a: V; b: V }[] }[] = [];
  for (const q of pieces) {
    if (q.length !== 4) return null;
    const e0 = sub(q[1]!, q[0]!), e1 = sub(q[2]!, q[1]!);
    if (Math.abs(dot(norm(e0), norm(e1))) > 0.02) return null;
    const [L, W, u] = Math.hypot(e0.x, e0.y) >= Math.hypot(e1.x, e1.y) ? [Math.hypot(e0.x, e0.y), Math.hypot(e1.x, e1.y), norm(e0)] : [Math.hypot(e1.x, e1.y), Math.hypot(e0.x, e0.y), norm(e1)];
    if (W < d - 0.01) return null;
    const c = mul(add(add(q[0]!, q[1]!), add(q[2]!, q[3]!)), 0.25);
    lines.push({ a: add(c, mul(u, -L / 2)), b: add(c, mul(u, L / 2)), u, c, joints: {}, covered: [] });
  }
  // quer anstoßende Enden bis an die Fassade des anderen Flügels
  for (const li of lines) {
    for (const lj of lines) {
      if (li === lj || Math.abs(dot(li.u, lj.u)) > 0.1) continue;
      const nj = { x: -lj.u.y, y: lj.u.x };
      for (const end of ['a', 'b'] as const) {
        const p = li[end];
        const off = dot(sub(p, lj.c), nj); // Abstand des Endes von der Mittellinie des anderen
        const along = dot(sub(p, lj.c), lj.u);
        const half = dist(lj.a, lj.b) / 2;
        if (Math.abs(along) > half + 0.01 || Math.abs(off) <= d / 2 + 0.01) continue;
        // nur, wenn das Ende zum anderen Flügel zeigt und das Teil an ihn grenzt (Abstand ≤ halbe Teiltiefe + Rand)
        const other = end === 'a' ? li.b : li.a;
        if (Math.abs(dot(sub(other, lj.c), nj)) <= Math.abs(off)) continue;
        if (Math.abs(off) > 40) continue;
        li[end] = add(p, mul(nj, -Math.sign(off) * (Math.abs(off) - d / 2)));
        // Fuge am Ende (rechtwinklig) und verdeckte Strecke an der Fassade des anderen Flügels: dort läuft der Flur als Querflur ein
        li.joints[end === 'a' ? 'start' : 'end'] = 0;
        const q = li[end], ni = { x: -li.u.y, y: li.u.x };
        lj.covered.push({ a: add(q, mul(ni, -d / 2)), b: add(q, mul(ni, d / 2)) });
      }
    }
  }
  const r = (v: V): V => ({ x: Math.round(v.x * 1000) / 1000, y: Math.round(v.y * 1000) / 1000 });
  return lines.map((l) => ({ a: r(l.a), b: r(l.b), joints: l.joints, covered: l.covered.map((c) => ({ a: r(c.a), b: r(c.b) })) }));
}

/**
 * Kleiner kompakter Umriss ohne Wohnungen (Rundbau/Vieleck Ø 22–26, unabhängige Prüfung 15.12.2026): Büro, Hotel und Wohnheim haben keine
 * Kreuzteilung um einen Mittelkern – ein Riegel quer durch den Umriss mit schrägen Giebeln. Je Kantenrichtung und Tiefe ein Streifen
 * durch die Mitte, als Viereck im Streifen und Linie (Deckung ≥ 0,8); Ergebnis nach Fläche, die größte zuerst.
 */
/** im Vieleck oder höchstens tol vom Rand entfernt */
const nearInside = (p: V, P: readonly V[], tol: number): boolean => {
  if (inPoly(p, P)) return true;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!, b = P[(i + 1) % P.length]!, e = sub(b, a), L2 = dot(e, e);
    const t = L2 ? Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)) : 0;
    if (dist(p, add(a, mul(e, t))) <= tol) return true;
  }
  return false;
};
const inPoly = (p: V, P: readonly V[]): boolean => {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i]!, b = P[j]!;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
export function compactBars(poly: V[], depths: readonly number[] = [17, 16.5, 15.5, 14, 13]): PolylineFootprint[] {
  const P = ensureCCW(poly);
  const dirs: V[] = [];
  for (let i = 0; i < P.length; i++) {
    const e = sub(P[(i + 1) % P.length]!, P[i]!);
    if (Math.hypot(e.x, e.y) < 1) continue;
    const d = norm(e);
    if (!dirs.some((q) => Math.abs(dot(q, d)) > Math.cos((5 * Math.PI) / 180))) dirs.push(d);
  }
  const BIG = 1e3;
  const out: { fp: PolylineFootprint; area: number }[] = [];
  for (const u of dirs.slice(0, 12)) {
    const n = { x: -u.y, y: u.x };
    const proj = P.map((p) => dot(p, n));
    const c = (Math.min(...proj) + Math.max(...proj)) / 2;
    for (const d of depths) {
      const a = c - d / 2, b = c + d / 2;
      const band = [add(mul(u, -BIG), mul(n, a)), add(mul(u, BIG), mul(n, a)), add(mul(u, BIG), mul(n, b)), add(mul(u, -BIG), mul(n, b))];
      const strip0 = cleanPolygon(clipPolygon(P, band));
      if (strip0.length < 3) continue;
      const strip = strip0.length > 4 ? simplifyInside(strip0, 4, 0.2) : strip0;
      const l = polygonToLine(strip, { minIou: 0.8 });
      if (!l || l.footprint.points.length !== 2) continue;
      out.push({ fp: l.footprint, area: polygonArea(lineOutline(l.footprint)) });
      break;
    }
    // Riegel längs u (unabhängige Prüfung 16.12.: kleines Fünfeck 17 × 11 m – polygonToLine legte den Streifen quer, 17 m tief und
    // 8,5 m lang): das längste Stück längs u, in dem das Band der Tiefe d ganz im Umriss liegt
    const span = Math.max(...proj) - Math.min(...proj);
    const along = P.map((p) => dot(p, u));
    const u0 = Math.min(...along), u1 = Math.max(...along);
    const n0 = Math.min(...proj);
    for (const d of depths) {
      if (d > span + 1e-6) continue;
      // Lage des Bands quer zu u: von einer Kante zur anderen in 0,5-m-Schritten, das längste Stück gilt
      let best: [number, number, number] | null = null;
      for (let a = n0; a + d <= n0 + span + 1e-6; a += 0.5) {
        const b = a + d;
        const ok = (t: number) => [a + 0.01, (a + b) / 2, b - 0.01].every((y) => inPoly(add(mul(u, t), mul(n, y)), P));
        let s0: number | null = null;
        for (let t = u0; t <= u1 + 1e-9; t += 0.25) {
          if (ok(t)) { s0 ??= t; if (!best || t - s0 > best[1] - best[0]) best = [s0, t, (a + b) / 2]; } else s0 = null;
        }
      }
      if (!best || best[1] - best[0] < 10) continue;
      const fp = { type: 'polyline', points: [add(mul(u, best[0]), mul(n, best[2])), add(mul(u, best[1]), mul(n, best[2]))], width: d, alignment: 'center' } as PolylineFootprint;
      out.push({ fp, area: (best[1] - best[0]) * d });
      break;
    }
  }
  return out.sort((x, y) => y.area - x.area).map((x) => x.fp);
}
