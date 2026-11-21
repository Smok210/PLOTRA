/**
 * Zeilenschar (Plan 66, Paket P2; vgl. Dok. 65 Abschnitt 3.2 Punkt 3 „Lamella“): parallele Zeilen quer durch das Innere
 * der Zone. Die Topologien in layout.ts legen Zeilen nur entlang ganzer Zonenseiten; auf einem Dreieck wie Mickten gibt
 * es damit höchstens Randzeilen. Hier wird die Zone in Streifen geschnitten:
 *
 *  - Richtungen: jede Zonenseite ≥ 20 m (Zeilen parallel zu ihr) und Ost-West (Achse senkrecht zu Nord);
 *  - Zeilentiefe = Tiefe der Zeile (`depth.slab`), lichter Abstand zwischen den Fassaden = `gaps.facing` (das verlangt
 *    `buildingsCompatible` für parallele, sich überdeckende Teile), dazu +3 m und +6 m;
 *  - Lage der Schar: an der einen bzw. anderen Außenseite beginnend oder zentriert;
 *  - jede Zeile = längstes Stück ihrer Mittellinie in der um w/2 eingerückten Zone; ist es nicht teilbar (`segmentRun`)
 *    oder ragt ein Giebel aus der Zone, wird es in 1-m-Schritten abwechselnd an beiden Enden gekürzt.
 *
 * Mindestens zwei Zeilen je Layout (eine einzelne Zeile ist eine Randzeile, die gibt es schon), im Mittel ≥ 30 m lang.
 * Die Abstandsflächen
 * prüft wie für alle Layouts `chooseWithSetbacks`/`enforceSetbacks` in generate.ts.
 */
import { PLAN } from './defaults.js';
import { add, cross, dist, dot, insetPolygon, mul, norm, perp, sub, type V } from './geometry.js';
import { buildingInside, buildingsCompatible, DEFAULT_GAPS, makeBuilding, type CandidateOptions, type Layout, type LayoutBuilding } from './layout.js';
import { segmentRun } from './segmentation.js';
import { laubengangFor } from './typologies.js';

/** Mindestlänge einer Zonenseite, zu der eine Schar parallel gelegt wird */
export const ROW_MIN_SIDE = 20;
/** mittlere Zeilenlänge einer Schar, mindestens (zwei Mindestabschnitte) */
export const ROW_MIN_MEAN = 2 * PLAN.minBlock;
/** Zuschläge auf den Mindestabstand der Fassaden */
const GAP_EXTRA = [0, 3, 6];

/** Längstes Stück der Geraden {p | p·n = s} im Polygon, als Parameter entlang d (Gerade = n·s + d·t). */
function longestChord(poly: V[], n: V, d: V, s: number): [number, number] | null {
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
  let best: [number, number] | null = null;
  for (let k = 0; k + 1 < ts.length; k += 2) if (!best || ts[k + 1] - ts[k] > best[1] - best[0]) best = [ts[k], ts[k + 1]];
  return best;
}

/** Richtungen der Scharen: Zonenseiten ≥ 20 m und Ost-West; fast parallele (< 5°) nur einmal. */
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
  addDir({ x: nn.y, y: -nn.x }); // Ost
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
  const inner = insetPolygon(zone, w / 2)?.polygon;
  if (!inner || inner.length < 3) return [];
  const lg = laubengangFor(w, opts.inputs.laubengang);
  const segOpts = { laubengang: lg, north: opts.north };
  const minLen = PLAN.minBlock;

  // Zeilen je (Richtung, Lage s) zwischenspeichern: verschiedene Abstände/Versätze treffen oft dieselbe Lage
  const cache = new Map<string, LayoutBuilding | null>();
  const rowAt = (d: V, n: V, s: number, key: string): LayoutBuilding | null => {
    const k = `${key}:${s.toFixed(2)}`;
    if (cache.has(k)) return cache.get(k)!;
    let res: LayoutBuilding | null = null;
    const ch = longestChord(inner, n, d, s);
    if (ch) {
      const base = mul(n, s);
      // ganze Meter: der Rest wird an beiden Enden je zur Hälfte abgeschnitten. Die Laubengang-Prüfung der Abschnitte
      // (lgSectionPlannable) rechnet je neue Länge alle Wohnungsfolgen durch und merkt sich das Ergebnis – beliebige
      // Sehnenlängen verdreifachten die Rechenzeit des ersten Aufrufs
      const full = Math.floor(ch[1] - ch[0] + 1e-6);
      const a0 = ch[0] + (ch[1] - ch[0] - full) / 2;
      for (let cut = 0; full - cut >= minLen - 1e-6; cut++) {
        // abwechselnd am Anfang und am Ende 1 m kürzen
        const t0 = a0 + Math.ceil(cut / 2);
        const t1 = a0 + full - Math.floor(cut / 2);
        const p0 = add(base, mul(d, t0));
        const p1 = add(base, mul(d, t1));
        const blocks = segmentRun([p0, p1], false, w, opts.cfg, undefined, segOpts);
        if (!blocks) continue;
        const b = makeBuilding('slab', [p0, p1], false, w, blocks);
        if (!buildingInside(b, zone, obstacles, clearance)) continue;
        res = b;
        break;
      }
    }
    cache.set(k, res);
    return res;
  };

  const layouts: Layout[] = [];
  const dirs = rowDirections(zone, opts.north);
  dirs.forEach((d, di) => {
    const n = perp(d);
    const proj = inner.map((p) => dot(p, n));
    const lo = Math.min(...proj);
    const hi = Math.max(...proj);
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
          const ch = longestChord(inner, n, d, s);
          const L = ch ? ch[1] - ch[0] : 0;
          if (L >= minLen + 1) {
            rowsOk++;
            total += L;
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
          const b = rowAt(d, n, s, String(di));
          if (b && acc.every((q) => buildingsCompatible(q, b, gaps))) acc.push(b);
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
