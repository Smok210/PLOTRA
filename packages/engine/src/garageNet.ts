/**
 * Tiefgarage als Gassennetz (Konzept 114, Nutzer 10.12.2026): erst Platzraster, Gassen und Kerne gemeinsam, danach die Rampe.
 *
 * Stufe 1 (dieses Modul): je Winkel (Kanten von Grundstück und Häusern) und Lage des Rasters quer zu den Gassen
 * (aus Grenze und Kernkanten) ein Muster aus Buchten – Reihe · Gasse · Reihe, Rücken an Rücken –, die Gassen an Kernen und an der
 * Grenze in gerade Stücke geteilt, verbunden durch Quergassen (rechtwinklig zu den Gassen) zu einem Netz. Keine Rampe, keine
 * Nebenräume, keine Reparaturen: Plätze, die das Netz nicht erreicht, entfallen; gewählt wird die Variante mit der besten Wertung.
 */

export interface NetV {
  x: number;
  y: number;
}

export interface NetProps {
  /** Platzbreite (m) */
  spotWidth?: number;
  /** Platztiefe (m) */
  spotDepth?: number;
  /** Gassenbreite (m) */
  aisleWidth?: number;
  /** Abstand der Gassen und Plätze zu Kernen (m) */
  coreGap?: number;
  /** Sackgasse höchstens (m) hinter der letzten Einmündung */
  deadEndMax?: number;
}

export interface NetLayout {
  /** Winkel der Gassen (Grad, Welt) */
  angle: number;
  spots: NetV[][];
  /** Gassenstücke längs (Rechtecke, Welt) */
  aisles: NetV[][];
  /** Quergassen (Rechtecke, Welt) */
  cross: NetV[][];
  score: number;
  /** Plätze, die ohne Anschluss ans Netz entfielen */
  dropped: number;
}

const rot = (p: NetV, deg: number): NetV => {
  const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
};

const inPoly = (p: NetV, poly: NetV[]): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

const segX = (a: NetV, b: NetV, c: NetV, d: NetV): boolean => {
  const o = (p: NetV, q: NetV, r: NetV) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
};

/** achsparalleles Rechteck (lokal) */
interface R { x0: number; x1: number; y0: number; y1: number }
const corners = (r: R): NetV[] => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];

const rectInside = (r: R, poly: NetV[]): boolean => {
  const c = corners(r);
  if (!c.every((p) => inPoly(p, poly))) return false;
  for (const v of poly) if (v.x > r.x0 + 1e-6 && v.x < r.x1 - 1e-6 && v.y > r.y0 + 1e-6 && v.y < r.y1 - 1e-6) return false;
  for (let i = 0; i < poly.length; i++) for (let k = 0; k < 4; k++) if (segX(poly[i]!, poly[(i + 1) % poly.length]!, c[k]!, c[(k + 1) % 4]!)) return false;
  return true;
};

const rectHits = (r: R, poly: NetV[]): boolean => {
  const c = corners(r);
  if (c.some((p) => inPoly(p, poly))) return true;
  if (poly.some((v) => v.x > r.x0 && v.x < r.x1 && v.y > r.y0 && v.y < r.y1)) return true;
  for (let i = 0; i < poly.length; i++) for (let k = 0; k < 4; k++) if (segX(poly[i]!, poly[(i + 1) % poly.length]!, c[k]!, c[(k + 1) % 4]!)) return true;
  return false;
};

const grow = (poly: NetV[], g: number): R => {
  const xs = poly.map((p) => p.x), ys = poly.map((p) => p.y);
  return { x0: Math.min(...xs) - g, x1: Math.max(...xs) + g, y0: Math.min(...ys) - g, y1: Math.max(...ys) + g };
};

/** Winkel (Grad, 0…180) der Kanten ab `minLen`, gleiche Richtung (± 2°, auch um 90° gedreht) einmal */
export function netAngles(polys: NetV[][], minLen = 8): number[] {
  const out: { a: number; w: number }[] = [];
  for (const p of polys)
    for (let i = 0; i < p.length; i++) {
      const a = p[i]!, b = p[(i + 1) % p.length]!;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < minLen) continue;
      const deg = ((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 360) % 180;
      const hit = out.find((o) => { const d = Math.abs(((deg - o.a) % 90 + 90) % 90); return d < 2 || d > 88; });
      if (hit) hit.w += L;
      else out.push({ a: deg, w: L });
    }
  return out.sort((x, y) => y.w - x.w).map((o) => o.a);
}

interface Seg { bay: number; x0: number; x1: number; y0: number; y1: number }

/** ein Muster: Winkel `deg`, Buchtbeginn `phi` (lokal y) */
function pattern(Z: NetV[], K: NetV[][], deg: number, phi: number, pr: Required<NetProps>): NetLayout | null {
  const w = pr.spotWidth, d = pr.spotDepth, a = pr.aisleWidth, g = pr.coreGap;
  const Zl = Z.map((p) => rot(p, -deg));
  const Kl = K.map((k) => k.map((p) => rot(p, -deg)));
  const Kb = Kl.map((k) => grow(k, 0));
  const ys = Zl.map((p) => p.y), xs = Zl.map((p) => p.x);
  const ymin = Math.min(...ys), ymax = Math.max(...ys), xmin = Math.min(...xs), xmax = Math.max(...xs);
  const P = 2 * d + a;
  const step = 0.5;
  const free = (r: R) => rectInside(r, Zl) && !Kl.some((k, i) => { const b = Kb[i]!; return b.x0 < r.x1 + g && b.x1 > r.x0 - g && b.y0 < r.y1 + g && b.y1 > r.y0 - g && rectHits({ x0: r.x0 - g, x1: r.x1 + g, y0: r.y0 - g, y1: r.y1 + g }, k); });
  // Gassenstücke je Bucht: freie Abschnitte des Gassenstreifens (mindestens 2 Plätze lang)
  const segs: Seg[] = [];
  const k0 = Math.floor((ymin - phi) / P) - 1, k1 = Math.ceil((ymax - phi) / P) + 1;
  for (let k = k0; k <= k1; k++) {
    const y0 = phi + k * P + d, y1 = y0 + a;
    if (y0 < ymin - 1e-6 || y1 > ymax + 1e-6) continue;
    let run: number | null = null;
    for (let x = xmin; x <= xmax + 1e-9; x += step) {
      const ok = x + step <= xmax + 1e-9 && free({ x0: x, x1: x + step, y0, y1 });
      if (ok && run === null) run = x;
      if ((!ok || x + step > xmax) && run !== null) {
        const xe = ok ? x + step : x;
        if (xe - run >= 2 * w) segs.push({ bay: k, x0: run, x1: xe, y0, y1 });
        run = null;
      }
    }
  }
  if (!segs.length) return null;
  // Quergassen zwischen Gassenstücken benachbarter Buchten (an den gemeinsamen Enden), rechtwinklig zu den Gassen
  interface Cross { i: number; j: number; x0: number; x1: number; y0: number; y1: number }
  const crossC: Cross[] = [];
  for (let i = 0; i < segs.length; i++)
    for (let j = 0; j < segs.length; j++) {
      const s = segs[i]!, t = segs[j]!;
      if (t.bay !== s.bay + 1) continue;
      const lo = Math.max(s.x0, t.x0), hi = Math.min(s.x1, t.x1);
      if (hi - lo < a) continue;
      for (const x0 of [lo, hi - a]) {
        const r = { x0, x1: x0 + a, y0: s.y1, y1: t.y0 };
        if (free(r)) crossC.push({ i, j, ...r });
      }
    }
  // Plätze je Gassenstück (beidseitig, Raster ab dem Anfang des Stücks)
  const spotsOf = (s: Seg, blocks: R[]): R[] => {
    const out: R[] = [];
    for (const [ya, yb] of [[s.y0 - d, s.y0], [s.y1, s.y1 + d]] as const)
      for (let x = s.x0; x + w <= s.x1 + 1e-9; x += w) {
        const r = { x0: x, x1: x + w, y0: ya, y1: yb };
        if (blocks.some((b) => b.x0 < r.x1 - 1e-6 && b.x1 > r.x0 + 1e-6 && b.y0 < r.y1 - 1e-6 && b.y1 > r.y0 + 1e-6)) continue;
        if (free(r)) out.push(r);
      }
    // vereinzelte Plätze (unter drei nebeneinander) entfallen – keine Zweiergruppen am Rand
    const runs: R[][] = [];
    for (const r of out) {
      const last = runs[runs.length - 1];
      const prev = last?.[last.length - 1];
      if (prev && prev.y0 === r.y0 && Math.abs(prev.x1 - r.x0) < 1e-6) last!.push(r);
      else runs.push([r]);
    }
    return runs.filter((g) => g.length >= 3).flat();
  };
  // Netz: Kruskal über die Quergassen (Kosten = Plätze, die sie verdrängen), dann je Stück eine zweite Quergasse am anderen Ende,
  // wenn das Stück sonst eine zu lange Sackgasse ist (Rundfahrt)
  const par = segs.map((_, i) => i);
  const find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i]!)));
  const costOf = (c: Cross) => {
    const s = segs[c.i]!, t = segs[c.j]!;
    return spotsOf(s, []).length + spotsOf(t, []).length - spotsOf(s, [c]).length - spotsOf(t, [c]).length;
  };
  const scored = crossC.map((c) => ({ c, k: costOf(c) })).sort((x, y) => x.k - y.k);
  const chosen: Cross[] = [];
  for (const { c } of scored) {
    if (find(c.i) === find(c.j)) continue;
    par[find(c.i)] = find(c.j);
    chosen.push(c);
  }
  // Sackgassen: Abstand vom fernen Ende eines Stücks zur nächsten Einmündung
  const junctions = (i: number) => chosen.filter((c) => c.i === i || c.j === i).map((c) => [c.x0, c.x1] as const);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!, js = junctions(i);
    if (!js.length) continue;
    const lo = Math.min(...js.map((q) => q[0])), hi = Math.max(...js.map((q) => q[1]));
    for (const far of [lo - s.x0 > pr.deadEndMax ? 'lo' : null, s.x1 - hi > pr.deadEndMax ? 'hi' : null]) {
      if (!far) continue;
      const c = scored.map((x) => x.c).filter((c) => (c.i === i || c.j === i) && !chosen.includes(c)).sort((x, y) => (far === 'lo' ? x.x0 - y.x0 : y.x1 - x.x1))[0];
      if (c && (far === 'lo' ? c.x0 < lo : c.x1 > hi)) chosen.push(c);
    }
  }
  // größte Netzkomponente (nach Plätzen); der Rest entfällt
  const par2 = segs.map((_, i) => i);
  const f2 = (i: number): number => (par2[i] === i ? i : (par2[i] = f2(par2[i]!)));
  for (const c of chosen) par2[f2(c.i)] = f2(c.j);
  const blocks: R[] = chosen.map((c) => ({ x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1 }));
  const per = segs.map((s) => spotsOf(s, blocks));
  const byComp = new Map<number, number>();
  per.forEach((sp, i) => byComp.set(f2(i), (byComp.get(f2(i)) ?? 0) + sp.length));
  const best = [...byComp.entries()].sort((x, y) => y[1] - x[1])[0]![0];
  const keep = segs.map((_, i) => f2(i) === best);
  // ein Platz gehört nur einmal (Rücken an Rücken teilen sich Buchten nichts; doppelt nur bei überlappenden Stücken)
  const seen = new Set<string>();
  const spots: R[] = [];
  let dropped = 0;
  per.forEach((sp, i) => {
    for (const r of sp) {
      const key = `${r.x0.toFixed(2)},${r.y0.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (keep[i]) spots.push(r);
      else dropped++;
    }
  });
  const aislesL = segs.filter((_, i) => keep[i]);
  const crossL = chosen.filter((c) => keep[c.i]);
  const aisleArea = aislesL.reduce((t, s) => t + (s.x1 - s.x0) * a, 0) + crossL.reduce((t, c) => t + (c.x1 - c.x0) * (c.y1 - c.y0), 0);
  const score = spots.length - aisleArea / 60 - 0.5 * (aislesL.length + crossL.length);
  const toW = (r: R) => corners(r).map((p) => rot(p, deg));
  return { angle: deg, spots: spots.map(toW), aisles: aislesL.map(toW), cross: crossL.map(toW), score, dropped };
}

/**
 * Bestes Gassennetz im Umriss `zone` mit den Kernen `cores`. Winkel aus `anglePolys` (Grundstück, Häuser), Lage quer aus der Grenze
 * (Wandreihe an der Grenze), den Kernkanten (Kern im Platzstreifen bzw. an der Gassenkante) und einem 1-m-Raster.
 */
export function garageNet(zone: NetV[], cores: NetV[][], anglePolys: NetV[][], props: NetProps = {}): NetLayout | null {
  const pr: Required<NetProps> = { spotWidth: props.spotWidth ?? 2.5, spotDepth: props.spotDepth ?? 5, aisleWidth: props.aisleWidth ?? 6.5, coreGap: props.coreGap ?? 0.3, deadEndMax: props.deadEndMax ?? 15 };
  const P = 2 * pr.spotDepth + pr.aisleWidth;
  const angs = netAngles(anglePolys.length ? anglePolys : [zone]).slice(0, 4);
  let best: NetLayout | null = null;
  for (const a0 of angs)
    for (const deg of [a0, a0 + 90]) {
      const Zl = zone.map((p) => rot(p, -deg));
      const ymin = Math.min(...Zl.map((p) => p.y));
      const phis = new Set<number>();
      const add = (y: number) => phis.add(Math.round((((y % P) + P) % P) * 10) / 10);
      add(ymin);
      for (const k of cores) {
        const ky = k.map((p) => rot(p, -deg).y), lo = Math.min(...ky), hi = Math.max(...ky);
        // Kern im Platzstreifen (Rückwand oder Gassenkante bündig) oder an der Gassenkante
        for (const y of [lo, hi - pr.spotDepth, lo - pr.spotDepth - pr.aisleWidth, hi + pr.spotDepth - P, lo - pr.spotDepth + pr.coreGap, hi - pr.spotDepth - pr.coreGap]) add(y);
      }
      for (let y = 0; y < P; y += 1) add(ymin + y);
      for (const phi of phis) {
        const l = pattern(zone, cores, deg, phi, pr);
        if (l && (!best || l.score > best.score)) best = l;
      }
    }
  return best;
}
