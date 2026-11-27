// Einpassen über die Vektorlinien eines PDF-Plans (Nutzer 27.11.2026, Lageplan Hildebrandstr. 7): Planlinien (Gebäude,
// Flurstücke, Neubau) und die bekannten Linien im Gelände (Umrisse der Bestandsgebäude, Flurstücksgrenzen) werden als Ganzes
// zur Deckung gebracht – Maßstab, Drehung und Lage mit den geringsten Abständen aller Planpunkte zu den Geländelinien.
//
//   1. Annahmen: jede lange Planstrecke kann auf jeder langen Geländestrecke liegen (in beiden Richtungen) → Ähnlichkeits-
//      abbildung, nur Maßstäbe 1:100 … 1:5000 (bzw. ±3 % um den Maßstab aus dem Plantext).
//   2. Schnellwertung je Annahme: wie viele Planecken landen nahe an einer Geländelinie.
//   3. Die besten Annahmen werden verfeinert (ICP: nächster Punkt auf der Geländelinie, Ausgleich nach kleinsten Quadraten,
//      Fangweite schrumpft), Ausreißer (Neubau, Linien ohne Gegenstück) fallen über die Fangweite heraus.
//   4. Belastbar, wenn genug Planecken aus mehreren Planfiguren passen und der Restabstand klein ist.
//
// Planlinien in Blatt-Millimetern (x nach rechts, y nach oben), Geländelinien in lokalen Metern. Reine Funktionen (Worker).

export type P = [number, number];

/** Ähnlichkeitsabbildung Blatt (mm) → Gelände (m): x' = a·x − b·y + tx, y' = b·x + a·y + ty */
export interface Sim {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export interface VectorFit extends Sim {
  /** Maßstabszahl M (1:M) */
  scale: number;
  /** Drehung (°, gegen den Uhrzeigersinn) */
  rot: number;
  /** mittlerer Abstand der passenden Planpunkte (m) */
  rms: number;
  /** Anteil der Planecken, die passen (0…1) */
  share: number;
  /** verschiedene Geländestrecken, auf denen passende Planecken liegen */
  edges: number;
  /** passende Planecken */
  inliers: number;
  /** Planfiguren mit mindestens zwei passenden Ecken */
  figures: number;
  /** Wertung des besten anders liegenden Ergebnisses im Verhältnis (0…1; klein = eindeutig) */
  runnerUp: number;
}

export interface VectorFitInput {
  /** Planfiguren (Polylinien) in Blatt-mm */
  plan: P[][];
  /** Geländelinien (Polylinien bzw. geschlossene Ringe mit Wiederholung des Anfangs) in Metern */
  ground: P[][];
  /** Maßstab aus dem Plantext, sonst frei */
  scale?: number | null;
  /** Fangweite (m) für die Wertung */
  tol?: number;
  onProgress?: (share: number) => void;
}

export const apply = (s: Sim, p: P): P => [s.a * p[0] - s.b * p[1] + s.tx, s.b * p[0] + s.a * p[1] + s.ty];

/** Abbildung, die Strecke p0→p1 auf q0→q1 legt */
export function simFromSegments(p0: P, p1: P, q0: P, q1: P): Sim | null {
  const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
  const ex = q1[0] - q0[0], ey = q1[1] - q0[1];
  const l2 = dx * dx + dy * dy;
  if (!(l2 > 1e-12)) return null;
  const a = (dx * ex + dy * ey) / l2;
  const b = (dx * ey - dy * ex) / l2;
  return { a, b, tx: q0[0] - (a * p0[0] - b * p0[1]), ty: q0[1] - (b * p0[0] + a * p0[1]) };
}

/** Ausgleichende Ähnlichkeitsabbildung (kleinste Quadrate, gewichtet) für Punktpaare src → dst */
export function simLeastSquares(src: P[], dst: P[], w?: number[]): Sim | null {
  let W = 0, sx = 0, sy = 0, dx = 0, dy = 0;
  for (let i = 0; i < src.length; i++) {
    const k = w ? w[i] : 1;
    W += k;
    sx += k * src[i][0];
    sy += k * src[i][1];
    dx += k * dst[i][0];
    dy += k * dst[i][1];
  }
  if (!(W > 0)) return null;
  sx /= W; sy /= W; dx /= W; dy /= W;
  let n = 0, pa = 0, pb = 0;
  for (let i = 0; i < src.length; i++) {
    const k = w ? w[i] : 1;
    const x = src[i][0] - sx, y = src[i][1] - sy;
    const u = dst[i][0] - dx, v = dst[i][1] - dy;
    n += k * (x * x + y * y);
    pa += k * (x * u + y * v);
    pb += k * (x * v - y * u);
  }
  if (!(n > 1e-12)) return null;
  const a = pa / n, b = pb / n;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/** Rasterindex der Geländestrecken: nächster Punkt auf einer Strecke innerhalb der Reichweite */
class SegIndex {
  private cells = new Map<number, number[]>();
  /** Strecke des letzten Treffers (nearest) */
  hit = -1;
  constructor(private segs: Float64Array, private cell: number, reach: number) {
    const n = segs.length / 4;
    for (let i = 0; i < n; i++) {
      const x0 = segs[i * 4], y0 = segs[i * 4 + 1], x1 = segs[i * 4 + 2], y1 = segs[i * 4 + 3];
      const i0 = Math.floor((Math.min(x0, x1) - reach) / cell), i1 = Math.floor((Math.max(x0, x1) + reach) / cell);
      const j0 = Math.floor((Math.min(y0, y1) - reach) / cell), j1 = Math.floor((Math.max(y0, y1) + reach) / cell);
      for (let a = i0; a <= i1; a++)
        for (let b = j0; b <= j1; b++) {
          const k = a * 73856093 + b * 19349663;
          let l = this.cells.get(k);
          if (!l) this.cells.set(k, (l = []));
          l.push(i);
        }
    }
  }
  /** Abstand und nächster Punkt; Infinity außerhalb der Reichweite */
  nearest(x: number, y: number, out?: P): number {
    const l = this.cells.get(Math.floor(x / this.cell) * 73856093 + Math.floor(y / this.cell) * 19349663);
    if (!l) return Infinity;
    let best = Infinity;
    const s = this.segs;
    this.hit = -1;
    for (const i of l) {
      const x0 = s[i * 4], y0 = s[i * 4 + 1], dx = s[i * 4 + 2] - x0, dy = s[i * 4 + 3] - y0;
      const l2 = dx * dx + dy * dy;
      let t = l2 > 0 ? ((x - x0) * dx + (y - y0) * dy) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = x0 + t * dx, py = y0 + t * dy;
      const d = (x - px) * (x - px) + (y - py) * (y - py);
      if (d < best) {
        best = d;
        this.hit = i;
        if (out) {
          out[0] = px;
          out[1] = py;
        }
      }
    }
    return Math.sqrt(best);
  }
}

const len = (p: P, q: P) => Math.hypot(q[0] - p[0], q[1] - p[1]);

/** Planecken (ohne doppelte Anfangs-/Endpunkte) und Stützpunkte entlang der Strecken, je mit Figurnummer */
function planPoints(plan: P[][], step: number): { corners: P[]; cornerFig: number[]; samples: P[]; sampleFig: number[] } {
  const corners: P[] = [], cornerFig: number[] = [], samples: P[] = [], sampleFig: number[] = [];
  plan.forEach((line, f) => {
    const n = line.length > 2 && len(line[0], line[line.length - 1]) < 1e-6 ? line.length - 1 : line.length;
    for (let i = 0; i < n; i++) {
      corners.push(line[i]);
      cornerFig.push(f);
    }
    for (let i = 0; i + 1 < line.length; i++) {
      const L = len(line[i], line[i + 1]);
      const k = Math.max(1, Math.min(12, Math.round(L / step)));
      for (let j = 0; j < k; j++) {
        const t = (j + 0.5) / k;
        samples.push([line[i][0] + t * (line[i + 1][0] - line[i][0]), line[i][1] + t * (line[i + 1][1] - line[i][1])]);
        sampleFig.push(f);
      }
    }
  });
  return { corners, cornerFig, samples, sampleFig };
}

export function fitVector(input: VectorFitInput): VectorFit | null {
  const tol = input.tol ?? 1.5;
  const plan = input.plan.filter((l) => l.length >= 2);
  const ground = input.ground.filter((l) => l.length >= 2);
  if (plan.length < 2 || !ground.length) return null;

  // Geländestrecken
  const gl: number[] = [];
  for (const l of ground) for (let i = 0; i + 1 < l.length; i++) if (len(l[i], l[i + 1]) > 0.05) gl.push(l[i][0], l[i][1], l[i + 1][0], l[i + 1][1]);
  const segs = new Float64Array(gl);
  const index = new SegIndex(segs, 4, 3 * tol);

  // Plangröße für die Stützweite
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of plan) for (const p of l) {
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
  }
  const diag = Math.hypot(maxX - minX, maxY - minY);
  const { corners, cornerFig, samples, sampleFig } = planPoints(plan, diag / 60);
  if (corners.length < 6) return null;

  // Maßstab: m je mm = M / 1000
  const kMin = input.scale ? (input.scale * 0.97) / 1000 : 0.1;
  const kMax = input.scale ? (input.scale * 1.03) / 1000 : 5;

  // Annahmen: lange Planstrecken × lange Geländestrecken
  const pe: [P, P, number][] = [];
  for (const l of plan) for (let i = 0; i + 1 < l.length; i++) pe.push([l[i], l[i + 1], len(l[i], l[i + 1])]);
  pe.sort((x, y) => y[2] - x[2]);
  const planEdges = pe.filter((e) => e[2] >= diag * 0.02).slice(0, 48);
  const ge: [P, P, number][] = [];
  for (let i = 0; i < segs.length; i += 4) {
    const p: P = [segs[i], segs[i + 1]], q: P = [segs[i + 2], segs[i + 3]];
    const L = len(p, q);
    if (L >= 4) ge.push([p, q, L]);
  }
  ge.sort((x, y) => y[2] - x[2]);
  const groundEdges = ge.slice(0, 4000);

  // Fangweite höchstens 0,8 % der Plangröße im Gelände: sonst „passt“ ein stark verkleinerter Plan überall (alle Ecken fallen
  // in die Nähe irgendeiner Kante)
  const tolFor = (s: Sim) => Math.min(tol, diag * Math.hypot(s.a, s.b) * 0.008);
  // Schnellwertung: Planecken nahe an einer Geländelinie (weich gewichtet)
  const quick = (s: Sim) => {
    const t = tolFor(s);
    let sc = 0;
    for (const c of corners) {
      const d = index.nearest(s.a * c[0] - s.b * c[1] + s.tx, s.b * c[0] + s.a * c[1] + s.ty);
      if (d < t) sc += 1 - (d / t) ** 2;
    }
    return sc;
  };
  const KEEP = 40;
  const top: { s: Sim; sc: number }[] = [];
  let floor = 0;
  for (let i = 0; i < planEdges.length; i++) {
    const [p0, p1, lp] = planEdges[i];
    for (const [q0, q1, lq] of groundEdges) {
      const k = lq / lp;
      if (k < kMin || k > kMax) continue;
      // Strecken sollen ähnlich lang sein (±35 %, Vermesser vs. Kartenumriss) – über den Maßstab schon erfüllt; beide Richtungen
      for (const s of [simFromSegments(p0, p1, q0, q1), simFromSegments(p0, p1, q1, q0)]) {
        if (!s) continue;
        const sc = quick(s);
        if (sc <= floor) continue;
        top.push({ s, sc });
        if (top.length > KEEP * 2) {
          top.sort((x, y) => y.sc - x.sc);
          top.length = KEEP;
          floor = top[KEEP - 1].sc;
        }
      }
    }
    input.onProgress?.((i + 1) / planEdges.length * 0.8);
  }
  top.sort((x, y) => y.sc - x.sc);
  top.length = Math.min(top.length, KEEP);
  if (!top.length) return null;

  // Verfeinern (ICP) und genau werten
  const near: P = [0, 0];
  const refine = (s0: Sim) => {
    let s = s0;
    for (let it = 0; it < 14; it++) {
      const t = tolFor(s) * (it < 4 ? 2 : it < 8 ? 1.4 : 1);
      const src: P[] = [], dst: P[] = [], w: number[] = [];
      for (const pts of [corners, samples])
        for (const c of pts) {
          const x = s.a * c[0] - s.b * c[1] + s.tx, y = s.b * c[0] + s.a * c[1] + s.ty;
          const d = index.nearest(x, y, near);
          if (d < t) {
            src.push(c);
            dst.push([near[0], near[1]]);
            w.push(1 - (d / t) ** 2 * 0.5);
          }
        }
      if (src.length < 6) break;
      const n = simLeastSquares(src, dst, w);
      if (!n) break;
      const k = Math.hypot(n.a, n.b);
      if (k < kMin || k > kMax) break;
      s = n;
    }
    return s;
  };
  const evaluate = (s: Sim) => {
    const t = tolFor(s);
    let sc = 0, inl = 0, ss = 0, cnt = 0;
    const figs = new Map<number, number>();
    const hitEdges = new Set<number>();
    corners.forEach((c, i) => {
      const d = index.nearest(...apply(s, c));
      if (d < t) {
        inl++;
        hitEdges.add(index.hit);
        sc += 1 - (d / t) ** 2;
        ss += d * d;
        cnt++;
        figs.set(cornerFig[i], (figs.get(cornerFig[i]) ?? 0) + 1);
      }
    });
    samples.forEach((c) => {
      const d = index.nearest(...apply(s, c));
      if (d < t) {
        sc += 0.5 * (1 - (d / t) ** 2);
        ss += d * d;
        cnt++;
      }
    });
    void sampleFig;
    return { sc, inl, edges: hitEdges.size, rms: cnt ? Math.sqrt(ss / cnt) : Infinity, figures: [...figs.values()].filter((v) => v >= 2).length };
  };
  const done = top.map(({ s }, i) => {
    const r = refine(s);
    input.onProgress?.(0.8 + ((i + 1) / top.length) * 0.2);
    return { s: r, e: evaluate(r) };
  });
  done.sort((x, y) => y.e.sc - x.e.sc);
  const best = done[0];
  // Plan-Mitte als Bezug für „anders liegend“
  const mid: P = [(minX + maxX) / 2, (minY + maxY) / 2];
  const bm = apply(best.s, mid);
  const bk = Math.hypot(best.s.a, best.s.b);
  const ba = Math.atan2(best.s.b, best.s.a);
  const other = done.find((d) => {
    const m = apply(d.s, mid);
    const da = Math.abs(((Math.atan2(d.s.b, d.s.a) - ba + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    return Math.hypot(m[0] - bm[0], m[1] - bm[1]) > 3 * tol || da > (3 * Math.PI) / 180 || Math.abs(Math.hypot(d.s.a, d.s.b) / bk - 1) > 0.03;
  });
  return {
    ...best.s,
    scale: bk * 1000,
    rot: (ba * 180) / Math.PI,
    rms: best.e.rms,
    share: best.e.inl / corners.length,
    inliers: best.e.inl,
    edges: best.e.edges,
    figures: best.e.figures,
    runnerUp: other ? other.e.sc / best.e.sc : 0
  };
}

/** belastbar: genug Planecken aus mehreren Figuren passen, kleiner Restabstand, kein gleich gutes anderes Ergebnis */
export const vectorFitTrusted = (r: VectorFit | null): boolean => !!r && r.inliers >= 10 && r.edges >= 8 && r.figures >= 2 && r.share >= 0.3 && r.rms <= 1.2 && r.runnerUp <= 0.9;
