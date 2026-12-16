/**
 * Zeilenschar (Plan 66, Paket P2; vgl. Dok. 65 Abschnitt 3.2 Punkt 3 „Lamella“): parallele Zeilen quer durch das Innere
 * der Zone. Die Topologien in layout.ts legen Zeilen nur entlang ganzer Zonenseiten; auf einem Dreieck wie Mickten gibt
 * es damit höchstens Randzeilen. Hier wird die Zone in Streifen geschnitten:
 *
 *  - Richtungen: jede Zonenseite ≥ 20 m (Zeilen parallel zu ihr) und Ost-West (Achse senkrecht zu Nord);
 *  - Zeilentiefe = Tiefe der Zeile (`depth.slab`), lichter Abstand zwischen den Fassaden = `gaps.facing` (das verlangt
 *    `buildingsCompatible` für parallele, sich überdeckende Teile), dazu +3 m und +6 m;
 *  - Lage der Schar: an der einen bzw. anderen Außenseite beginnend oder zentriert;
 *  - jede Zeile = jedes Stück, auf dem Mittellinie und beide Fassadenlinien in der Zone liegen (konkave Zonen: mehrere);
 *    ragt ein Ende hinaus, wird es in 1-m-Schritten gekürzt, ist es nicht teilbar (`segmentRun`), abwechselnd beide.
 *
 * Mindestens zwei Zeilen je Layout (eine einzelne Zeile ist eine Randzeile, die gibt es schon), im Mittel ≥ 30 m lang.
 * Die Abstandsflächen
 * prüft wie für alle Layouts `chooseWithSetbacks`/`enforceSetbacks` in generate.ts.
 */
import { PLAN } from './defaults.js';
import { officeSpec } from './office.js';
import { add, cross, dist, dot, mul, norm, perp, pointInPolygonTol, sub, type V } from './geometry.js';
import { buildingInside, buildingsCompatible, DEFAULT_GAPS, makeBuilding, type CandidateOptions, type Layout, type LayoutBuilding } from './layout.js';
import { segmentRun } from './segmentation.js';
import { laubengangFor } from './typologies.js';

/** Mindestlänge einer Zonenseite, zu der eine Schar parallel gelegt wird */
export const ROW_MIN_SIDE = 20;
/** kürzeste Zeile einer Schar (m) */
export const ROW_MIN_LENGTH = 16;
/** mittlere Zeilenlänge einer Schar, mindestens (zwei Mindestabschnitte) */
export const ROW_MIN_MEAN = 2 * PLAN.minBlock;
/** Zuschläge auf den Mindestabstand der Fassaden */
const GAP_EXTRA = [0, 3, 6];

/** Alle Stücke der Geraden {p | p·n = s} im Polygon, als Parameterintervalle entlang d (Gerade = n·s + d·t). */
function chords(poly: V[], n: V, d: V, s: number): [number, number][] {
  const ts: number[] = [];
  const m = poly.length;
  for (let i = 0; i < m; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % m];
    const da = dot(a, n) - s;
    const db = dot(b, n) - s;
    // halboffene Regel: Ecken genau auf der Geraden zählen einmal
    if (da > 0 === db > 0) continue;
    const p = add(a, mul(sub(b, a), da / (da - db)));
    ts.push(dot(p, d));
  }
  ts.sort((x, y) => x - y);
  const out: [number, number][] = [];
  for (let k = 0; k + 1 < ts.length; k += 2) out.push([ts[k], ts[k + 1]]);
  return out;
}

/** Schnitt zweier Intervall-Listen */
function intersectIntervals(A: [number, number][], B: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a0, a1] of A)
    for (const [b0, b1] of B) {
      const lo = Math.max(a0, b0);
      const hi = Math.min(a1, b1);
      if (hi > lo) out.push([lo, hi]);
    }
  return out;
}

/**
 * Bereich einer Zeile der Tiefe w auf der Mittellinie s: wo die Mittellinie und beide Fassadenlinien (s ± w/2) in der Zone
 * liegen. Vorher galt die rundum um w/2 eingerückte Zone – dann endete jede Zeile auch in Längsrichtung w/2 vor dem Rand
 * (Review 21.11.2026: 13 m je Zeile verschenkt). Konkave Zonen: alle Stücke, nicht nur das längste.
 */
function rowSpans(zone: V[], n: V, d: V, s: number, w: number, obstacles: V[][] = [], clearance = 0): [number, number][] {
  let spans = intersectIntervals(intersectIntervals(chords(zone, n, d, s - w / 2), chords(zone, n, d, s)), chords(zone, n, d, s + w / 2));
  // Hindernisse (Nachbarbauten, ihre Abstandsflächen): ihre Ausdehnung längs der Zeile, soweit sie den Streifen der Zeile
  // berührt, samt Abstand abziehen – die Zeile wird davor gekürzt oder um das Hindernis geteilt, statt ganz zu entfallen
  for (const ob of obstacles) {
    const across = ob.map((q) => dot(q, n));
    if (Math.max(...across) < s - w / 2 - clearance || Math.min(...across) > s + w / 2 + clearance) continue;
    const along = ob.map((q) => dot(q, d));
    const a = Math.min(...along) - clearance - 0.01;
    const b = Math.max(...along) + clearance + 0.01;
    spans = spans.flatMap(([x0, x1]): [number, number][] => {
      if (b <= x0 || a >= x1) return [[x0, x1]];
      const out: [number, number][] = [];
      if (a > x0) out.push([x0, a]);
      if (b < x1) out.push([b, x1]);
      return out;
    });
  }
  return spans;
}

/** Richtungen der Scharen: Zonenseiten ≥ 20 m, Ost-West und Nord-Süd; fast parallele (< 5°) nur einmal. */
export function rowDirections(zone: V[], north: V = { x: 0, y: 1 }): V[] {
  const out: V[] = [];
  const addDir = (d: V) => {
    if (out.some((o) => Math.abs(cross(o, d)) < 0.087)) return;
    out.push(d);
  };
  for (let i = 0; i < zone.length; i++) {
    const a = zone[i];
    const b = zone[(i + 1) % zone.length];
    if (dist(a, b) >= ROW_MIN_SIDE) addDir(norm(sub(b, a)));
  }
  const nn = norm(north);
  addDir({ x: nn.y, y: -nn.x }); // Ost-West-Zeilen (Südfassaden)
  addDir(nn); // Nord-Süd-Zeilen (Ost-/Westfassaden)
  return out;
}

/**
 * Layouts aus parallelen Zeilen im Inneren der Zone (zone-lokaler Rahmen wie `generateCandidates`).
 * Leere Liste, wenn keine Schar mit mindestens zwei Zeilen passt.
 */
export function rowLayouts(zone: V[], opts: CandidateOptions): Layout[] {
  const w = opts.depth.slab;
  if (!(w > 0)) return [];
  const gaps = opts.gaps ?? DEFAULT_GAPS;
  const obstacles = opts.obstacles ?? [];
  const clearance = opts.obstacleClearance ?? 0;
  if (zone.length < 3) return [];
  const lg = laubengangFor(w, opts.inputs.laubengang);
  const segOpts = { laubengang: lg, north: opts.north, ...(officeSpec(opts.inputs.use) ? { skeleton: true } : {}) };
  // 16 m statt des Mindestabschnitts 15 m: Zeilen von 14,5–15,1 m planen oft nicht („Bad 0 m²“, Grundriss-Prüfung
  // 21.11.2026), und die volle Länge bis zum Rand erzeugt solche Reststücke häufiger
  const minLen = ROW_MIN_LENGTH;

  // Zeilen je (Richtung, Lage s) zwischenspeichern: verschiedene Abstände/Versätze treffen oft dieselbe Lage
  const cache = new Map<string, LayoutBuilding[]>();
  const fits = (p: V, d: V, n: V) => [add(p, mul(n, w / 2)), sub(p, mul(n, w / 2))].every((q) => pointInPolygonTol(q, zone, 0.05));
  const rowsAt = (d: V, n: V, s: number, key: string): LayoutBuilding[] => {
    const k = `${key}:${s.toFixed(2)}`;
    if (cache.has(k)) return cache.get(k)!;
    const res: LayoutBuilding[] = [];
    const base = mul(n, s);
    for (const ch of rowSpans(zone, n, d, s, w, obstacles, clearance)) {
      // ganze Meter: der Rest wird an beiden Enden je zur Hälfte abgeschnitten. Die Laubengang-Prüfung der Abschnitte
      // (lgSectionPlannable) rechnet je neue Länge alle Wohnungsfolgen durch und merkt sich das Ergebnis – beliebige
      // Sehnenlängen verdreifachten die Rechenzeit des ersten Aufrufs
      const full = Math.floor(ch[1] - ch[0] + 1e-6);
      if (full < minLen) continue;
      let t0 = ch[0] + (ch[1] - ch[0] - full) / 2;
      let t1 = t0 + full;
      let flip = false;
      // gekürzt wird nur ein Ende, das aus der Zone ragt; sonst (Teilung scheitert) abwechselnd. Ein Hindernis mitten auf der
      // Zeile (beide Enden frei, Zeile trotzdem nicht frei) bricht ab – vorher ~170 Teilungsversuche je Zeile (Review)
      for (let guard = 0; t1 - t0 >= minLen - 1e-6 && guard < 2 * full; guard++) {
        const p0 = add(base, mul(d, t0));
        const p1 = add(base, mul(d, t1));
        const ok0 = fits(p0, d, n);
        const ok1 = fits(p1, d, n);
        if (!ok0 || !ok1) {
          if (!ok0) t0 += 1;
          if (!ok1) t1 -= 1;
          continue;
        }
        const blocks = segmentRun([p0, p1], false, w, opts.cfg, undefined, segOpts);
        if (blocks) {
          const b = makeBuilding('slab', [p0, p1], false, w, blocks);
          if (buildingInside(b, zone, obstacles, clearance)) res.push(b);
          break;
        }
        if (flip) t1 -= 1;
        else t0 += 1;
        flip = !flip;
      }
    }
    cache.set(k, res);
    return res;
  };

  const layouts: Layout[] = [];
  const dirs = rowDirections(zone, opts.north);
  dirs.forEach((d, di) => {
    const n = perp(d);
    // Lagen der Mittellinie: Projektion der Zone ± w/2 (nicht der eingerückten Zone – deren Einrücken scheitert an schmalen
    // Einkerbungen, dann gab es gar keine Schar, Review 21.11.2026); rowSpans grenzt je Lage genau ein
    const proj = zone.map((p) => dot(p, n));
    const lo = Math.min(...proj) + w / 2;
    const hi = Math.max(...proj) - w / 2;
    if (hi < lo) return;
    const span = hi - lo;
    for (const extra of GAP_EXTRA) {
      const pitch = w + gaps.facing + extra;
      const count = Math.floor(span / pitch + 1e-9) + 1;
      if (count < 2) continue;
      const used = (count - 1) * pitch;
      // Lagen der Schar: von der einen Außenseite, von der anderen, zentriert – und die Lage mit den meisten Zeilen
      // (Vorprüfung über die Sehnenlänge in 0,5-m-Schritten; auf spitzen Zonen wie Mickten trifft keine der drei festen
      // Lagen die dritte Zeile)
      const fixedStarts = [lo + 0.05, hi - 0.05 - used, lo + (span - used) / 2];
      let bestStart = fixedStarts[0];
      let bestRank = -Infinity;
      for (let s0 = lo + 0.05; s0 < lo + pitch && s0 <= hi; s0 += 0.5) {
        let rowsOk = 0;
        let total = 0;
        for (let s = s0; s <= hi; s += pitch) {
          for (const [a, b] of rowSpans(zone, n, d, s, w, obstacles, clearance)) {
            const L = b - a;
            if (L >= minLen + 1) {
              rowsOk++;
              total += L;
            }
          }
        }
        const rank = rowsOk * 1e4 + total;
        if (rank > bestRank + 1e-6) {
          bestRank = rank;
          bestStart = s0;
        }
      }
      const starts = new Set([...fixedStarts, bestStart].map((x) => Math.round(x * 100) / 100));
      for (const s0 of starts) {
        const acc: LayoutBuilding[] = [];
        for (let s = s0; s <= hi; s += pitch) {
          for (const b of rowsAt(d, n, s, String(di))) if (acc.every((q) => buildingsCompatible(q, b, gaps))) acc.push(b);
        }
        // Stummel-Scharen nicht: im Mittel mindestens zwei Mindestabschnitte je Zeile (110 × 40 m: vier 27-m-Querzeilen
        // statt der langen Zeile an der Straße; kurze Einzelbauten deckt die Punkthaus-Reihe ab)
        const mean = acc.reduce((t, b) => t + dist(b.points[0], b.points[1]), 0) / Math.max(1, acc.length);
        if (acc.length >= 2 && mean >= ROW_MIN_MEAN) layouts.push({ buildings: acc });
      }
    }
  });
  return layouts;
}
