/**
 * Umrissanalyse für die Situationserkennung (design/strategie-engine.md §3 S1+, §4.1) – Parität mit
 * datapipeline/bkgh_data/situations.py (`outline_shape`, `geometry_class`, `outline_form`, `building_shape`,
 * `facade_pattern`, `side_exposure`, `bin_label`) und normalize.py (`dominant_angle`, `rect_stats`).
 *
 * Rechnet in METERN (wie die Pipeline), Ringe ohne doppelten Schlusspunkt. Schwellen = config/situations.yaml
 * (`SITUATION_GEOMETRY`); der Paritätstest (polygon.parity.test.ts gegen test/fixtures/situations-parity.json, erzeugt
 * und nachgerechnet von der Pipeline) verlangt dieselben Klassen, Zählungen und Zahlen. Rein, deterministisch.
 */

/** Punkt (m). */
export type Pt = readonly [number, number];
/** Polygon (m): Außenring + Löcher, ohne Schlusspunkt; Orientierung beliebig (wird wie shapely.orient normalisiert). */
export interface PolyM { outer: readonly Pt[]; holes?: readonly (readonly Pt[])[] }

/** config/situations.yaml `geometry` (situations_version 1) – Paritätstest prüft Gleichheit. */
export const SITUATION_GEOMETRY = {
  simplify_fine_m: 0.03,
  simplify_m: 0.1,
  grid_tol_deg: 2.0,
  skew_tol_deg: 6.0,
  sig_edge_m: 0.5,
  notch_edge_m: 1.0,
  acute_max_deg: 80.0,
  right_tol_deg: 10.0,
  straight_tol_deg: 8.0,
  curve_turn_deg: [2.0, 30.0] as readonly [number, number],
  curve_max_edge_m: 1.5,
  curve_min_run: 3,
  curve_min_len_m: 2.0,
  oblique_facade_deg: 15.0,
  orthogonal_min_share: 0.97,
  mostly_orthogonal_share: 0.85,
} as const;
export type SituationGeometryConfig = typeof SITUATION_GEOMETRY;

/** config/situations.yaml `facade` (Seitenregel) und `bins`. */
export const SITUATION_FACADE = { side_min_m: 2.0, side_min_share: 0.25 } as const;
export const SITUATION_BINS = {
  depth_m: [8.0, 12.0, 16.0] as readonly number[],
  frontage_m: [6.0, 10.0, 15.0] as readonly number[],
  depthLabels: ['flach', 'mitteltief', 'tief', 'sehr tief'] as readonly string[],
  frontLabels: ['schmal', 'mittel', 'breit', 'sehr breit'] as readonly string[],
} as const;

export type GeometryClass = 'orthogonal' | 'orthogonal mit Schrägen' | 'polygonal' | 'gekrümmt';
export type FacadePattern = 'keine' | 'einseitig' | 'Ecke' | 'durchgesteckt' | 'dreiseitig' | 'allseitig';
export type Lage = 'innen' | 'einseitig' | 'durchgesteckt' | 'Ecke' | 'dreiseitig' | 'allseitig';
export type AngleKind = 'acute' | 'right' | 'obtuse' | 'reflex_right' | 'reflex_obtuse' | 'reflex_acute';

/** Python-Modulo (Ergebnis hat das Vorzeichen des Divisors). */
export function pmod(a: number, n: number): number {
  const r = a % n;
  return r < 0 || Object.is(r, -0) ? r + n : r;
}
const DEG = 180 / Math.PI;
const hypot = (x: number, y: number) => Math.hypot(x, y);

/** Winkel auf (−45, 45] (Periode 90°), wie normalize._wrap90. */
export function wrap90(a: number): number {
  const r = pmod(a + 45, 90) - 45;
  return r === -45 ? 45 : r;
}

function signedArea(r: readonly Pt[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as Pt;
    const b = r[(i + 1) % r.length] as Pt;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}
/** Umkehr wie shapely (coords[::-1] eines geschlossenen Rings): Startpunkt bleibt. */
function reverseRing(r: readonly Pt[]): Pt[] {
  return r.length ? [r[0] as Pt, ...r.slice(1).reverse()] : [];
}
/** shapely.orient(P, sign=1): Außenring gegen, Löcher im Uhrzeigersinn. */
export function orientPoly(p: PolyM): { outer: Pt[]; holes: Pt[][] } {
  const outer = signedArea(p.outer) < 0 ? reverseRing(p.outer) : [...p.outer];
  const holes = (p.holes ?? []).map((h) => (signedArea(h) > 0 ? reverseRing(h) : [...h]));
  return { outer, holes };
}
function ringsOf(p: { outer: readonly Pt[]; holes: readonly (readonly Pt[])[] }): (readonly Pt[])[] {
  return [p.outer, ...p.holes];
}

/** Polygonfläche (m²), Außenring minus Löcher. */
export function polyArea(p: PolyM): number {
  const o = orientPoly(p);
  return Math.abs(signedArea(o.outer)) - o.holes.reduce((a, h) => a + Math.abs(signedArea(h)), 0);
}

/** Alle Kanten aller Ringe: Winkel [0, 180) und Länge (geom.edge_vectors). */
export function edgeVectors(rings: readonly (readonly Pt[])[]): { ang: number[]; len: number[] } {
  const ang: number[] = [];
  const len: number[] = [];
  for (const r of rings) {
    if (r.length < 2) continue;
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Pt;
      const b = r[(i + 1) % r.length] as Pt;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      len.push(hypot(dx, dy));
      ang.push(pmod(Math.atan2(dy, dx) * DEG, 180));
    }
  }
  return { ang, len };
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Längengewichteter dominanter Rasterwinkel in (−45, 45] (normalize.dominant_angle). */
export function dominantAngle(rings: readonly (readonly Pt[])[], binDeg = 0.5, windowDeg = 2.0): number {
  const { ang, len } = edgeVectors(rings);
  const tot = len.reduce((a, b) => a + b, 0);
  if (!len.length || tot <= 0) return 0;
  const a90 = ang.map((a) => pmod(a, 90));
  const nb = Math.round(90 / binDeg);
  const hist = new Array<number>(nb).fill(0);
  a90.forEach((a, i) => {
    const idx = Math.min(Math.trunc(a / binDeg), nb - 1);
    hist[idx] = (hist[idx] as number) + (len[i] as number);
  });
  let best = 0;
  let bestV = -Infinity;
  for (let i = 0; i < nb; i++) {
    const v = (hist[i] as number) + (hist[(i - 1 + nb) % nb] as number) + (hist[(i + 1) % nb] as number);
    if (v > bestV) {
      bestV = v;
      best = i;
    }
  }
  const peak = (best + 0.5) * binDeg;
  let ws = 0;
  let sx = 0;
  let sy = 0;
  a90.forEach((a, i) => {
    if (Math.abs(wrap90(a - peak)) <= windowDeg) {
      const w = len[i] as number;
      const th = (4 * a) / DEG;
      ws += w;
      sx += w * Math.cos(th);
      sy += w * Math.sin(th);
    }
  });
  if (ws <= 0) return round6(wrap90(peak));
  return round6(wrap90((Math.atan2(sy, sx) * DEG) / 4));
}

/** (Anteil der Kantenlänge auf dem Raster `angle` ± tol, längste schräge Kante) – normalize.rect_stats. */
export function rectStats(rings: readonly (readonly Pt[])[], angle: number, tolDeg: number): [number, number] {
  const { ang, len } = edgeVectors(rings);
  const tot = len.reduce((a, b) => a + b, 0);
  if (tot <= 0) return [0, 0];
  let on = 0;
  let oblique = 0;
  ang.forEach((a, i) => {
    const dev = Math.abs(wrap90(pmod(a, 90) - angle));
    const l = len[i] as number;
    if (dev <= tolDeg) on += l;
    else oblique = Math.max(oblique, l);
  });
  return [on / tot, oblique];
}

function distPointSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return hypot(p[0] - a[0], p[1] - a[1]);
  const r = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy);
  if (r <= 0) return hypot(p[0] - a[0], p[1] - a[1]);
  if (r >= 1) return hypot(p[0] - b[0], p[1] - b[1]);
  const s = ((a[1] - p[1]) * dx - (a[0] - p[0]) * dy) / (dx * dx + dy * dy);
  return Math.abs(s) * Math.sqrt(dx * dx + dy * dy);
}

/** Douglas-Peucker auf einer Linie (GEOS DouglasPeuckerLineSimplifier, Endpunkte bleiben, erster Höchstwert gewinnt). */
export function simplifyLine(pts: readonly Pt[], tol: number): Pt[] {
  if (pts.length < 3) return [...pts];
  const use = new Array<boolean>(pts.length).fill(true);
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [i, j] = stack.pop() as [number, number];
    if (i + 1 >= j) continue;
    let maxD = -1;
    let maxK = i;
    for (let k = i + 1; k < j; k++) {
      const d = distPointSeg(pts[k] as Pt, pts[i] as Pt, pts[j] as Pt);
      if (d > maxD) {
        maxD = d;
        maxK = k;
      }
    }
    if (maxD <= tol) for (let k = i + 1; k < j; k++) use[k] = false;
    else {
      stack.push([maxK, j]);
      stack.push([i, maxK]);
    }
  }
  return pts.filter((_, k) => use[k]);
}

/** situations._ring_xy: Ring als Linie vereinfachen, Schlusspunkt und Duplikate entfernen. */
export function ringXY(ring: readonly Pt[], tol: number): Pt[] {
  const line = ring.length ? [...ring, ring[0] as Pt] : [];
  let xy = tol > 0 ? simplifyLine(line, tol) : line;
  if (xy.length > 1) {
    const a = xy[0] as Pt;
    const b = xy[xy.length - 1] as Pt;
    // np.allclose (rtol 1e-5, atol 1e-8)
    if (Math.abs(a[0] - b[0]) <= 1e-8 + 1e-5 * Math.abs(b[0]) && Math.abs(a[1] - b[1]) <= 1e-8 + 1e-5 * Math.abs(b[1])) xy = xy.slice(0, -1);
  }
  const out: Pt[] = [];
  for (const p of xy) {
    const q = out[out.length - 1];
    if (!q || hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
  }
  return out;
}

/** Je Ecke: Innenwinkel (Grad), Länge der ein- und der auslaufenden Kante (situations.ring_turns). */
export function ringTurns(xy: readonly Pt[], ccw: boolean): { interior: number[]; lin: number[]; lout: number[] } {
  const n = xy.length;
  if (n < 3) return { interior: [], lin: [], lout: [] };
  const interior: number[] = [];
  const lin: number[] = [];
  const lout: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = xy[(i - 1 + n) % n] as Pt;
    const c = xy[i] as Pt;
    const q = xy[(i + 1) % n] as Pt;
    const din = [c[0] - p[0], c[1] - p[1]] as const;
    const dout = [q[0] - c[0], q[1] - c[1]] as const;
    const ain = Math.atan2(din[1], din[0]);
    const aout = Math.atan2(dout[1], dout[0]);
    let turn = (pmod(aout - ain + Math.PI, 2 * Math.PI) - Math.PI) * DEG;
    if (!ccw) turn = -turn;
    interior.push(180 - turn);
    lin.push(hypot(din[0], din[1]));
    lout.push(hypot(dout[0], dout[1]));
  }
  return { interior, lin, lout };
}

/** Gekrümmte Abschnitte eines Rings (situations.curve_runs): Bogenlänge, Mittelpunkte, Maske der Bogenecken. */
export function curveRuns(xy: readonly Pt[], ccw: boolean, G: SituationGeometryConfig = SITUATION_GEOMETRY): { length: number; mids: Pt[]; mask: boolean[] } {
  const { interior, lin, lout } = ringTurns(xy, ccw);
  const n = interior.length;
  if (n < 3) return { length: 0, mids: [], mask: new Array<boolean>(n).fill(false) };
  const turn = interior.map((a) => 180 - a);
  const [lo, hi] = G.curve_turn_deg;
  const cand = turn.map((t, i) => Math.abs(t) >= lo && Math.abs(t) <= hi && (lin[i] as number) <= G.curve_max_edge_m && (lout[i] as number) <= G.curve_max_edge_m);
  const sign = turn.map((t) => Math.sign(t));
  const mask = new Array<boolean>(n).fill(false);
  const mean = (idx: readonly number[]): Pt => {
    let x = 0;
    let y = 0;
    for (const i of idx) {
      x += (xy[i] as Pt)[0];
      y += (xy[i] as Pt)[1];
    }
    return [x / idx.length, y / idx.length];
  };
  if (cand.every(Boolean) && sign.every((s) => s === sign[0])) {
    mask.fill(true);
    return { length: lin.reduce((a, b) => a + b, 0), mids: [mean(xy.map((_, i) => i))], mask };
  }
  const start = cand.every(Boolean) ? 0 : cand.indexOf(false);
  let total = 0;
  const mids: Pt[] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length >= G.curve_min_run) {
      let L = 0;
      for (const j of run.slice(0, -1)) L += lout[j] as number;
      L += 0.5 * ((lin[run[0] as number] as number) + (lout[run[run.length - 1] as number] as number));
      if (L > 0) {
        total += L;
        for (const j of run) mask[j] = true;
        mask[pmod((run[0] as number) - 1, n)] = true;
        mask[pmod((run[run.length - 1] as number) + 1, n)] = true;
        mids.push(mean(run));
      }
    }
  };
  for (let s = 0; s < n; s++) {
    const i = (start + s) % n;
    if (cand[i] && (!run.length || sign[i] === sign[run[run.length - 1] as number])) run.push(i);
    else {
      flush();
      run = cand[i] ? [i] : [];
    }
  }
  flush();
  return { length: total, mids, mask };
}

/** Konvexe Hülle (Andrew), gegen den Uhrzeigersinn. */
export function convexHull(pts: readonly Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Pt[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2] as Pt, lower[lower.length - 1] as Pt, q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: Pt[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i] as Pt;
    while (upper.length >= 2 && cross(upper[upper.length - 2] as Pt, upper[upper.length - 1] as Pt, q) <= 0) upper.pop();
    upper.push(q);
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Kurze und lange Seite des flächenkleinsten umschreibenden Rechtecks (geom.mrr_dims, GEOS MinimumAreaRectangle). */
export function mrrDims(outer: readonly Pt[]): [number, number] {
  const h = convexHull(outer);
  if (h.length < 3) {
    let L = 0;
    for (let i = 1; i < h.length; i++) L += hypot((h[i] as Pt)[0] - (h[i - 1] as Pt)[0], (h[i] as Pt)[1] - (h[i - 1] as Pt)[1]);
    return [0, 2 * L];
  }
  let best: [number, number] | null = null;
  let bestA = Infinity;
  for (let i = 0; i < h.length; i++) {
    const a = h[i] as Pt;
    const b = h[(i + 1) % h.length] as Pt;
    const l = hypot(b[0] - a[0], b[1] - a[1]);
    if (l <= 0) continue;
    const ux = (b[0] - a[0]) / l;
    const uy = (b[1] - a[1]) / l;
    let minU = Infinity;
    let maxU = -Infinity;
    let maxV = -Infinity;
    let minV = Infinity;
    for (const q of h) {
      const u = (q[0] - a[0]) * ux + (q[1] - a[1]) * uy;
      const v = -(q[0] - a[0]) * uy + (q[1] - a[1]) * ux;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
      minV = Math.min(minV, v);
      maxV = Math.max(maxV, v);
    }
    const w = maxU - minU;
    const d = maxV - minV;
    if (w * d < bestA - 1e-12) {
      bestA = w * d;
      best = w <= d ? [w, d] : [d, w];
    }
  }
  return best ?? [0, 0];
}

export interface SpecialCorner { kind: AngleKind; x: number; y: number; angleDeg: number; legs: [number, number]; ring: number }

/** situations.outline_shape: Kennwerte eines Umrisses im Raster θ. */
export interface OutlineShape {
  nHoles: number;
  holeM2: number;
  rectShare: number;
  maxObliqueM: number;
  rectShareSkew: number;
  mrrShortM: number;
  mrrLongM: number;
  mrrFill: number | null;
  bboxWM: number;
  bboxDM: number;
  gridFill: number | null;
  curvedLenM: number;
  perimeterM: number;
  curveMids: Pt[];
  specials: SpecialCorner[];
  nAcuteSig: number;
  nObtuseSig: number;
  nReflexObtuseSig: number;
  nReflexAcuteSig: number;
  nNotch: number;
  nReflexRight: number;
  /** right convex corners of the outer ring (not part of the pipeline output; used for the smallest facade angle) */
  nRight: number;
}

function perimeter(r: readonly Pt[]): number {
  let L = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as Pt;
    const b = r[(i + 1) % r.length] as Pt;
    L += hypot(b[0] - a[0], b[1] - a[1]);
  }
  return L;
}

export function outlineShape(poly: PolyM, theta: number, G: SituationGeometryConfig = SITUATION_GEOMETRY): OutlineShape {
  const P = orientPoly(poly);
  const rings = ringsOf(P);
  const holeM2 = P.holes.reduce((a, h) => a + Math.abs(signedArea(h)), 0);
  const [rectShare, maxObliqueM] = rectStats(rings, theta, G.grid_tol_deg);
  const rectShareSkew = rectStats(rings, theta, G.skew_tol_deg)[0];
  const [s, l] = mrrDims(P.outer);
  const area = Math.abs(signedArea(P.outer)) - holeM2;
  const c = Math.cos(-theta / DEG);
  const sn = Math.sin(-theta / DEG);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rings) for (const p of r) {
    const x = theta ? p[0] * c - p[1] * sn : p[0];
    const y = theta ? p[0] * sn + p[1] * c : p[1];
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const bw = x1 - x0;
  const bd = y1 - y0;
  let curved = 0;
  const mids: Pt[] = [];
  const specials: SpecialCorner[] = [];
  const counts = new Map<string, number>();
  const inc = (k: string) => counts.set(k, (counts.get(k) ?? 0) + 1);
  rings.forEach((ring, ri) => {
    const ccw = ri === 0;
    const fine = ringXY(ring, G.simplify_fine_m);
    const cr = curveRuns(fine, ccw, G);
    curved += cr.length;
    mids.push(...cr.mids);
    const curvePts = fine.filter((_, i) => cr.mask[i]);
    const xy = ringXY(ring, G.simplify_m);
    const { interior, lin, lout } = ringTurns(xy, ccw);
    for (let i = 0; i < xy.length; i++) {
      const p = xy[i] as Pt;
      if (curvePts.length && Math.min(...curvePts.map((q) => hypot(q[0] - p[0], q[1] - p[1]))) < 0.35) continue;
      const a = interior[i] as number;
      const li = lin[i] as number;
      const lo = lout[i] as number;
      const sig = li >= G.sig_edge_m && lo >= G.sig_edge_m;
      const notch = li >= G.notch_edge_m && lo >= G.notch_edge_m;
      const rt = G.right_tol_deg;
      const st = G.straight_tol_deg;
      if (Math.abs(a - 180) <= st) continue;
      let kind: AngleKind;
      if (a < G.acute_max_deg) kind = 'acute';
      else if (Math.abs(a - 90) <= rt) kind = 'right';
      else if (a < 180 - st) kind = 'obtuse';
      else if (Math.abs(a - 270) <= rt) kind = 'reflex_right';
      else if (a < 270 - rt) kind = 'reflex_obtuse';
      else kind = 'reflex_acute';
      inc(kind);
      if (kind === 'right' && ri === 0) inc('right_outer');
      if (sig && kind !== 'right' && kind !== 'reflex_right') {
        inc(`${kind}_sig`);
        specials.push({ kind, x: p[0], y: p[1], angleDeg: a, legs: [li, lo], ring: ri });
      }
      if (notch && (kind === 'reflex_right' || kind === 'reflex_obtuse' || kind === 'reflex_acute')) inc('notch');
    }
  });
  const n = (k: string) => counts.get(k) ?? 0;
  return {
    nHoles: P.holes.length,
    holeM2,
    rectShare,
    maxObliqueM,
    rectShareSkew,
    mrrShortM: s,
    mrrLongM: l,
    mrrFill: s * l > 0 ? area / (s * l) : null,
    bboxWM: bw,
    bboxDM: bd,
    gridFill: bw * bd > 0 ? area / (bw * bd) : null,
    curvedLenM: curved,
    perimeterM: rings.reduce((a, r) => a + perimeter(r), 0),
    curveMids: mids,
    specials,
    nAcuteSig: n('acute_sig'),
    nObtuseSig: n('obtuse_sig'),
    nReflexObtuseSig: n('reflex_obtuse_sig'),
    nReflexAcuteSig: n('reflex_acute_sig'),
    nNotch: n('notch'),
    nReflexRight: n('reflex_right'),
    nRight: n('right_outer'),
  };
}

/** situations.geometry_class. */
export function geometryClass(s: OutlineShape, curveAtFacade = true, G: SituationGeometryConfig = SITUATION_GEOMETRY): GeometryClass {
  const curved = s.curvedLenM >= G.curve_min_len_m;
  if (curved && curveAtFacade) return 'gekrümmt';
  let share = s.rectShare;
  if (curved && s.perimeterM) share = Math.min(1, share + s.curvedLenM / s.perimeterM);
  const special = s.nAcuteSig + s.nObtuseSig + s.nReflexObtuseSig + s.nReflexAcuteSig;
  if ((share >= G.orthogonal_min_share && special === 0) || share >= 0.995) return 'orthogonal';
  let skew = s.rectShareSkew;
  if (curved && s.perimeterM) skew = Math.min(1, skew + s.curvedLenM / s.perimeterM);
  if (skew >= G.orthogonal_min_share && special === 0) return 'orthogonal';
  if (share >= G.mostly_orthogonal_share) return 'orthogonal mit Schrägen';
  return 'polygonal';
}

/** situations.outline_form. */
export function outlineForm(s: OutlineShape, g: GeometryClass): string {
  if (s.nHoles && s.holeM2 >= 4.0) return 'Patio';
  if (g === 'gekrümmt') return 'Bogen';
  if (g === 'polygonal') return s.nNotch === 0 ? 'Trapez/Vieleck' : 'Vieleck gegliedert';
  return ({ 0: 'Rechteck', 1: 'L-Form', 2: 'gestuft' } as Record<number, string>)[s.nNotch] ?? 'komplex';
}

/** situations.building_shape. */
export function buildingShape(s: OutlineShape, g: GeometryClass): string {
  if (g === 'gekrümmt') return 'gekrümmt';
  if (s.nHoles && s.holeM2 >= 20.0) return 'Hof';
  if (g === 'polygonal') return 'polygonal';
  const aspect = s.mrrShortM ? s.mrrLongM / s.mrrShortM : 99;
  if (s.nNotch <= 0 || (s.gridFill ?? 0) >= 0.93) return aspect >= 1.8 ? 'Riegel' : 'Punkt';
  if (s.nNotch === 1) return 'Winkel';
  return 'gegliedert';
}

/** situations.facade_pattern über die belegten lokalen Seiten k (0 = +x, 1 = +y, 2 = −x, 3 = −y). */
export function facadePattern(on: readonly number[]): FacadePattern {
  const s = [...new Set(on)].sort((a, b) => a - b);
  if (s.length === 2) return (s[1] as number) - (s[0] as number) === 2 ? 'durchgesteckt' : 'Ecke';
  return (['keine', 'einseitig', 'Ecke', 'dreiseitig', 'allseitig'] as const)[s.length] ?? 'allseitig';
}
/** situations.LAGE */
export function lageOf(p: FacadePattern): Lage {
  return p === 'keine' ? 'innen' : p;
}

/** situations.side_exposure `on`: Seiten mit Fassadenlänge ≥ max(side_min_m, side_min_share · Seitenspanne). */
export function exposedSides(fac: readonly number[], extent: readonly [number, number], F = SITUATION_FACADE): number[] {
  const [w, d] = extent;
  const span = [d, w, d, w];
  const out: number[] = [];
  for (let k = 0; k < 4; k++) if ((fac[k] ?? 0) >= Math.max(F.side_min_m, F.side_min_share * (span[k] as number))) out.push(k);
  return out;
}

/** situations.bin_label */
export function binLabel(v: number | null | undefined, edges: readonly number[], labels: readonly string[]): string | null {
  if (v === null || v === undefined || Number.isNaN(v)) return null;
  for (let i = 0; i < edges.length; i++) if (v < (edges[i] as number)) return labels[i] ?? null;
  return labels[labels.length - 1] ?? null;
}
