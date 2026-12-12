/**
 * Stufe 3 (Übergang bis Dok. 53 E3, Koordinator 17.11.2026): unverändert das Rückdrehen des Hauptstands vor E1 (umbau/pipeline-v2
 * 9d803c0 = Lagenwahl von 5e9e871 mit schrittweisem und bilinearem Rückfall). Nur aus host/index.ts (skewTry, Stufe 3) benutzt.
 *
 * Winkelausgleich an einer schiefen Ecke (Nutzer 11.11.2026, Regel E5: „Der leicht spitze Winkel wird über die
 * durchgesteckte Wohnung ausgeglichen“). Der Generator rechnet nur rechtwinklig. Ein Block mit genau einem Knick, der
 * höchstens MAX_SKEW_DEG von 90° abweicht, wird deshalb
 *
 *   1. rechtwinklig gerechnet (`rectifyBend`: der Schenkel nach dem Knick wird um Δ um den Knickpunkt gedreht) – mit
 *      Eckkern und Eckwohnung wie jedes L, und
 *   2. danach zurückgedreht (`skewDTO`, Nutzer 13.11.2026: „Grundrisse parallel zur Außenwand“): der erste Schenkel bleibt
 *      unverändert, der zweite Schenkel wird STARR um die echte Innenecke Pi gedreht – alle seine Wände bleiben parallel bzw.
 *      senkrecht zu seinen Fassaden, die Fassaden liegen exakt auf dem Umriss. Nur das Eckquadrat (Gelenk) wird bilinear auf
 *      das echte Viereck (Außenecke Po, Innenecke Pi, Anschluss an beide Schenkel) verzogen; der Keil liegt damit in den
 *      Räumen an der Außenecke.
 *
 * Die rechtwinklige Fassung ist so gewählt, dass ihre Innenecke auf der echten Innenecke liegt (Drehpunkt Pi): der Kern in der
 * Innenecke bleibt unverändert, der erste Schenkel wird um den Versatz Pi − K längs seiner Achse länger oder kürzer.
 */
import type { BlockGeometry, PtM } from './adapter';
import type { Teilung } from './teilung';

/** größte Abweichung vom rechten Winkel, die über eine Trapezwohnung ausgeglichen wird (darüber: Ecke teilen) */
export const MAX_SKEW_DEG = 12;
/** kleinste Abweichung, ab der ausgeglichen wird (darunter gilt der Knick als rechtwinklig) */
export const MIN_SKEW_DEG = 1;
/** Breite des Übergangs, wenn keine Wohnung an der Gelenkgrenze gefunden wird (m) */
const DEFAULT_TRANSITION_M = 6;
/** Diagnose: starre Räume im Gelenk abschalten (alte bilineare Abbildung) */
const RIGID_OFF = typeof process !== "undefined" && process.env?.["SKEW_RIGID_OFF"] === "1";
const LEGACY_NO_TRAPEZ_CORE = true;
const TRAPEZ_OFF = typeof process !== "undefined" && process.env?.["SKEW_TRAPEZ_OFF"] === "1";

export interface SkewBend {
  /** Index des Knicks in der rechtwinkligen Mittellinie `cl` */
  index: number;
  /** rechtwinklige Mittellinie (gebäudelokale Meter) – ordnet Punkte den Schenkeln vor/nach dem Knick zu */
  cl: PtM[];
  /** Knickpunkt (Mittellinie, gebäudelokale Meter) */
  K: PtM;
  /** Richtung des ersten Schenkels (Einheitsvektor) */
  dA: PtM;
  /** Richtung des zweiten Schenkels in der rechtwinkligen Fassung */
  dBrect: PtM;
  /** Drehung rechtwinklig → echt (Bogenmaß, gegen den Uhrzeigersinn positiv) */
  delta: number;
  /** halbe Gebäudetiefe (m); bei Tiefe je Schenkel die des ersten Schenkels */
  h: number;
  /** halbe Tiefe des zweiten Schenkels, wenn sie von `h` abweicht (Tiefe je Schenkel: das Gelenk ist 2h × 2hB statt 2h × 2h) */
  hB?: number;
  /** Verkürzung des rektifizierten Schenkels B (m) = h·tan|Δ| (frühere Fassung, nur noch Information) */
  c: number;
  /** echte Innenecke = Drehpunkt rechtwinklig ↔ echt (gebäudelokale Meter) */
  P: PtM;
  /** Profil-Eingaben des Plans (Land, Förderung, Modus, Überschreibungen): daraus kommen die Schwellen der Regelprüfung */
  profile?: Record<string, unknown>;
}

const sub = (a: PtM, b: PtM): PtM => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: PtM, b: PtM): number => a.x * b.x + a.y * b.y;
const unit = (a: PtM): PtM => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
const rot = (p: PtM, c: PtM, a: number): PtM => {
  const s = Math.sin(a);
  const co = Math.cos(a);
  const d = sub(p, c);
  return { x: c.x + d.x * co - d.y * s, y: c.y + d.x * s + d.y * co };
};
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * Block mit leicht schiefen Knicken (je ≤ MAX_SKEW_DEG neben 90°) → rechtwinklige Fassung + Knickdaten (in der Reihenfolge
 * der Mittellinie); null, wenn kein Knick auszugleichen ist oder einer zu schief ist.
 */
export function rectifyBends(block: BlockGeometry): { block: BlockGeometry; bends: SkewBend[] } | null {
  const pts = block.centerline.map((p) => ({ ...p }));
  if (pts.length < 3) return null;
  // Tiefe je Schenkel: halbe Tiefe je Segment der Mittellinie (die Innenecke ist der Schnitt beider Innenfassaden, das Gelenk
  // 2h_A × 2h_B); ohne Liste die eine Tiefe des Blocks
  const halfOf = (seg: number): number => (block.widths?.[seg] ?? block.width) / 2;
  const raw: Omit<SkewBend, 'cl'>[] = [];
  for (let k = 1; k < pts.length - 1; k++) {
    const K = pts[k]!;
    const dA = unit(sub(K, pts[k - 1]!));
    const dB = unit(sub(pts[k + 1]!, K));
    const cross = dA.x * dB.y - dA.y * dB.x;
    const turnDeg = (Math.acos(Math.max(-1, Math.min(1, dot(dA, dB)))) * 180) / Math.PI;
    const dev = Math.abs(turnDeg - 90);
    if (turnDeg < 45) continue; // (nahezu) gerade – kein Eckknick
    if (dev < MIN_SKEW_DEG) continue;
    if (dev > MAX_SKEW_DEG) return null;
    const sgn = cross > 0 ? 1 : -1;
    const dBrect = { x: -sgn * dA.y, y: sgn * dA.x };
    const delta = Math.atan2(dBrect.x * dB.y - dBrect.y * dB.x, dot(dBrect, dB));
    const h = halfOf(k - 1);
    const hB = halfOf(k);
    const c = h * Math.tan(Math.abs(delta));
    // echte Innenecke: Schnitt der Innenlinien beider Schenkel (Innenseite = Drehsinn)
    const nA = { x: -sgn * dA.y, y: sgn * dA.x };
    const nB = { x: -sgn * dB.y, y: sgn * dB.x };
    const P = lineX({ x: K.x + nA.x * h, y: K.y + nA.y * h }, dA, { x: K.x + nB.x * hB, y: K.y + nB.y * hB }, dB);
    // Schenkel B (alle folgenden Punkte): um −Δ um Pi drehen; der Knickpunkt der rechtwinkligen Fassung liegt auf der Achse von A
    const qNext = rot(pts[k + 1]!, P, -delta);
    const Kr = lineX(K, dA, qNext, dBrect);
    for (let j = k + 1; j < pts.length; j++) pts[j] = round3(rot(pts[j]!, P, -delta));
    pts[k] = round3(Kr);
    raw.push({ index: k, K: { ...K }, dA, dBrect, delta, h, ...(Math.abs(hB - h) > 1e-9 ? { hB } : {}), c, P: round3(P) });
  }
  if (!raw.length) return null;
  const cl = pts.map((p) => ({ ...p }));
  return { block: { ...block, centerline: pts }, bends: raw.map((b) => ({ ...b, cl })) };
}

/** Kompatibel: genau ein Knick */
export function rectifyBend(block: BlockGeometry): { block: BlockGeometry; bend: SkewBend } | null {
  if (block.centerline.length !== 3) return null;
  const r = rectifyBends(block);
  return r && r.bends.length === 1 ? { block: r.block, bend: r.bends[0]! } : null;
}

const round3 = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });
/** Schnittpunkt zweier Geraden (Punkt + Richtung) */
function lineX(p: PtM, d: PtM, q: PtM, e: PtM): PtM {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return { ...p };
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}

/** Zurückdrehen aller Knicke, letzter zuerst (frühere Drehungen nehmen spätere Schenkel starr mit). */
export function skewDTOAll<T>(dto: T, bends: readonly SkewBend[], opts?: SkewOptions): T {
  let out = dto;
  for (const b of [...bends].reverse()) out = skewDTO(out, b, opts);
  return out;
}

/** Räume unter diesem Verhältnis Fläche/Mindestfläche gelten als knapp */
export const TIGHT_RATIO = 1.12;
/** Anteil der Gebäudetiefe, der für die Stauchung mindestens frei bleibt */
const MIN_FREE_W = 0.12;

export interface SkewOptions {
  /** starre Räume/Kerne im Gelenk (Standard true); false: gleichmäßige bilineare Verzerrung */
  rigid?: boolean;
  /**
   * Reserve eines Raums = Fläche / Mindestfläche (≥ TIGHT_RATIO: genug Reserve). Räume mit knapper Reserve und die (starren)
   * Kerne im Gelenk werden von der Scherung quer zur Fassade nicht gestaucht (Raum bleibt ein Parallelogramm gleicher Fläche);
   * die Stauchung liegt in den übrigen Bereichen. Die knappsten zuerst, solange mindestens MIN_FREE_W der Tiefe frei bleibt.
   * Ohne Angabe: gleichmäßig über die Tiefe.
   */
  reserve?: (type: string, areaM2: number) => number;
  /**
   * Wahl der Ausgleichsräume bei starren Räumen (Standard 'cut'): 'cut' = kleinster Schnitt zwischen den Räumen, die mit dem
   * ersten, und denen, die mit dem zweiten Schenkel gehen müssen (freie Räume im Gelenk wählen ihre Lage dabei selbst);
   * 'greedy' = frühere schrittweise Wahl ab der Lage des Schwerpunkts (Rückfall, wenn der Schnitt die Regeln nicht hält).
   */
  solver?: 'cut' | 'greedy';
}

type Walk = (v: unknown) => unknown;

/**
 * Bildet einen platzierten Plan (rechtwinklige Fassung, gebäudelokale Meter) in die echte Lage ab. Erwartet die
 * FloorPlanDTO-Form ({x, y}-Punkte; Polygone als Punktlisten; Wände/Öffnungen als {a, b}).
 *
 * Koordinaten relativ zur Innenecke Pi: u längs des zweiten Schenkels (dBrect), v längs des ersten Schenkels vom Gelenk weg.
 *  - erster Schenkel (v > 0) und alles vor dem Gelenk: unverändert;
 *  - zweiter Schenkel (u > 0, hinter dem Knick): starr um Pi um Δ gedreht;
 *  - Gelenk (−2h ≤ u ≤ 0, v ≤ 0): bilinear – Pi und der Anschlusspunkt an die Außenfassade des ersten Schenkels bleiben, die
 *    Außenecke wandert auf den Schnitt der echten Außenfassaden, die Ecke an der Außenfassade des zweiten Schenkels dreht mit
 *    dem Schenkel. Linien längs u bzw. v bleiben gerade, die Fassaden liegen auf dem Umriss.
 * Kerne bleiben starr (eine Verschiebung je Kern, im zweiten Schenkel die Drehung). Mit `opts.reserve` verläuft die
 * Verzerrung quer zu knappen Räumen und Kernen nicht (stückweise lineares Profil je Achse): die Stauchung eines spitzen
 * Gelenks liegt in den Räumen mit Flächenreserve.
 */
export function skewDTO<T>(dto: T, bend: SkewBend, opts?: SkewOptions): T {
  const { dA, dBrect, delta, h } = bend;
  const P = bend.P;
  const aDir = { x: -dA.x, y: -dA.y };
  const uOf = (p: PtM) => dot(sub(p, P), dBrect);
  const vOf = (p: PtM) => dot(sub(p, P), aDir);
  // Gelenk: quer zum ersten Schenkel (u) so breit wie dieser tief, längs (v) so lang wie der zweite tief (Tiefe je Schenkel)
  const H2 = 2 * h;
  const H2v = 2 * (bend.hB ?? h);
  // Ecken des Gelenks (rechtwinklig) und ihre echte Lage
  const at = (u: number, v: number): PtM => ({ x: P.x + dBrect.x * u + aDir.x * v, y: P.y + dBrect.y * u + aDir.y * v });
  const C1 = at(-H2, -H2v);
  const C2 = at(-H2, 0);
  const C4 = at(0, -H2v);
  const C4t = rot(C4, P, delta);
  const dBt = rot(dBrect, { x: 0, y: 0 }, delta);
  const Po = lineX(C2, aDir, C4t, dBt);
  // Schenkel nach dem Knick: nächstes Mittellinien-Segment mit Index ≥ bend.index
  const cl = bend.cl;
  const segOf = (p: PtM): number => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i + 1 < cl.length; i++) {
      const a = cl[i]!;
      const d = sub(cl[i + 1]!, a);
      const l2 = dot(d, d) || 1;
      const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
      const dd = Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
      if (dd < bd - 1e-9) {
        bd = dd;
        best = i;
      }
    }
    return best;
  };
  const EPS = 1e-6;
  const round = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });
  // Profile je Achse: a = −v/2h (0 an der Grenze zum ersten Schenkel, 1 an der Außenfassade des zweiten), b = (u + 2h)/2h
  // (0 an der Außenfassade des ersten, 1 an der Grenze zum zweiten Schenkel). Über knappen Räumen/Kernen bleibt das Profil
  // flach (keine Verzerrung quer durch sie), solange MIN_FREE_W der Tiefe frei bleibt.
  const aOf = (p: PtM) => -vOf(p) / H2v;
  const bOf = (p: PtM) => (uOf(p) + H2) / H2;
  const inJoint = (q: PtM) => uOf(q) <= EPS && uOf(q) >= -H2 - 0.3 && vOf(q) <= EPS && vOf(q) >= -H2v - 0.3;
  const tight: { a: [number, number][]; b: [number, number][] } = { a: [], b: [] };
  if (opts?.reserve) {
    const cands: { pts: PtM[]; ratio: number }[] = [];
    const v0 = (dto as { variants?: { cores?: Record<string, unknown>[]; units?: { rooms?: { polygon: PtM[]; type?: string; areaM2: number }[] }[] }[] }).variants?.[0];
    for (const c of v0?.cores ?? []) {
      const pts = Object.values(c).filter((x): x is PtM[] => Array.isArray(x) && x.length > 0 && x.every((q) => !!q && typeof (q as PtM).x === 'number')).flat();
      if (pts.some(inJoint)) cands.push({ pts, ratio: 0 });
    }
    for (const r of (v0?.units ?? []).flatMap((u) => u.rooms ?? [])) {
      if (!r.type || !r.polygon.some(inJoint)) continue;
      const ratio = opts.reserve(r.type, r.areaM2);
      if (ratio < TIGHT_RATIO) cands.push({ pts: r.polygon, ratio });
    }
    cands.sort((x, y) => x.ratio - y.ratio);
    const unionOf = (ivs: [number, number][]): [number, number][] => {
      const out: [number, number][] = [];
      for (const iv of [...ivs].sort((x, y) => x[0] - y[0])) {
        const last = out[out.length - 1];
        if (last && iv[0] <= last[1] + 1e-9) last[1] = Math.max(last[1], iv[1]);
        else out.push([iv[0], iv[1]]);
      }
      return out;
    };
    const width = (u: [number, number][]) => u.reduce((t, iv) => t + iv[1] - iv[0], 0);
    for (const c of cands) {
      for (const ax of ['a', 'b'] as const) {
        const ws = c.pts.map(ax === 'a' ? aOf : bOf);
        const iv: [number, number] = [Math.max(0, Math.min(...ws)), Math.min(1, Math.max(...ws))];
        if (iv[1] - iv[0] < 1e-6) continue;
        const next = unionOf([...tight[ax], iv]);
        if (1 - width(next) >= MIN_FREE_W) tight[ax] = next;
      }
    }
  }
  /** Verschiebungsprofil je Achse: flach über knappen Räumen/Kernen (keine Verzerrung quer durch sie), sonst gleichmäßig */
  const prof = (ivs: [number, number][]) => {
    const free = 1 - ivs.reduce((t, iv) => t + iv[1] - iv[0], 0);
    return (x: number): number => {
      if (!ivs.length || x <= 0 || x >= 1) return x;
      let covered = 0;
      for (const iv of ivs) {
        if (x <= iv[0]) break;
        covered += Math.min(x, iv[1]) - iv[0];
      }
      return (x - covered) / free;
    };
  };
  const Ga = prof(tight.a);
  const Gb = prof(tight.b);
  const knots = { a: tight.a.flat().filter((x) => x > 1e-6 && x < 1 - 1e-6), b: tight.b.flat().filter((x) => x > 1e-6 && x < 1 - 1e-6) };
  const d1 = sub(Po, C1);
  const d4 = sub(C4t, C4);
  /** Gelenk: |u| bis 2h (+ Außenwand), v ≤ 0, und nicht weit jenseits der Außenfassaden */
  const baseMap = (p: PtM): PtM => {
    const u = uOf(p);
    const v = vOf(p);
    if (u > EPS && segOf(p) >= bend.index) return round(rot(p, P, delta));
    if (v > EPS || u > EPS) return p;
    const a0 = Math.max(0, Math.min(1.2, -v / H2v));
    const b0 = Math.max(-0.2, Math.min(1, (u + H2) / H2));
    // Profil ausgeblendet, wo die Abbildung linear bleiben muss: längs der Außenfassade des zweiten Schenkels (a = 1, sonst knickt
    // die Fassade) und an der Grenze zum zweiten Schenkel (b = 1, Anschluss an die starre Drehung)
    const A = a0 + (Ga(a0) - a0) * Math.max(0, Math.min(1, 1 - b0));
    const B = b0 + (Gb(b0) - b0) * Math.max(0, Math.min(1, 1 - a0));
    const w1 = A * (1 - B);
    const w4 = A * B;
    return round({ x: p.x + d1.x * w1 + d4.x * w4, y: p.y + d1.y * w1 + d4.y * w4 });
  };
  const densify = (pts: PtM[], closed: boolean): PtM[] => {
    const out: PtM[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      out.push(a);
      if (!closed && i === n - 1) break;
      const b = pts[(i + 1) % n]!;
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const cuts: number[] = [];
      const add = (fa: number, fb: number, c: number) => {
        if ((fa - c) * (fb - c) < 0) cuts.push((c - fa) / (fb - fa));
      };
      add(uOf(a), uOf(b), 0);
      add(uOf(a), uOf(b), -H2);
      add(vOf(a), vOf(b), 0);
      if (uOf(a) <= EPS || uOf(b) <= EPS) {
        for (const k of knots.a) add(aOf(a), aOf(b), k);
        for (const k of knots.b) add(bOf(a), bOf(b), k);
      }
      cuts.sort((x, y) => x - y);
      let last = -1;
      for (const k of cuts) {
        if (k * segLen > 1e-3 && (1 - k) * segLen > 1e-3 && (last < 0 || (k - last) * segLen > 1e-3)) {
          out.push({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
          last = k;
        }
      }
    }
    return out;
  };
  const isPt = (v: unknown): v is PtM => !!v && typeof v === 'object' && Object.keys(v).length === 2 && typeof (v as PtM).x === 'number' && typeof (v as PtM).y === 'number';
  const isPtList = (v: unknown): v is PtM[] => Array.isArray(v) && v.length > 0 && v.every(isPt);
  /**
   * Hilfspunkte der Verdichtung (densify), die nach der Abbildung auf einer Geraden liegen (Abweichung ≤ COLLINEAR_TOL), fallen
   * wieder weg (Prüfung 15.11.2026, Leipziger 1 B0: Kanten von 7–14 cm mit 1 mm Rundungsversatz an Wandanschlüssen erschienen
   * im Plan als Kleinstversprünge mit 3–4° Abweichung). Echte Knicke – über COLLINEAR_TOL – und echte Versprünge bleiben.
   */
  const COLLINEAR_TOL = 0.0025;
  const dropCollinear = (pts: PtM[], closed: boolean): PtM[] => {
    if (pts.length < 3) return pts;
    const off = (p: PtM, a: PtM, b: PtM): number => {
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < EPS) return Math.hypot(p.x - a.x, p.y - a.y);
      // Abstand von der Geraden a–b, nur zwischen a und b (sonst wäre ein Rücksprung „kollinear“)
      const t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (L * L);
      if (t < 0 || t > 1) return Infinity;
      return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L;
    };
    // Indizes der verbleibenden Punkte; ein Punkt fällt nur weg, wenn auch alle schon entfallenen Punkte zwischen seinen
    // Nachbarn auf deren Verbindung liegen (sonst würde ein feiner Bogen Schritt für Schritt zur Sehne)
    const n = pts.length;
    const keep = pts.map((_, i) => i);
    const spanOk = (ia: number, ib: number): boolean => {
      for (let j = (ia + 1) % n; j !== ib; j = (j + 1) % n) if (off(pts[j]!, pts[ia]!, pts[ib]!) > COLLINEAR_TOL) return false;
      return true;
    };
    for (let changed = true; changed && keep.length > (closed ? 3 : 2); ) {
      changed = false;
      for (let i = closed ? 0 : 1; i < (closed ? keep.length : keep.length - 1) && keep.length > (closed ? 3 : 2); i++) {
        if (spanOk(keep[(i - 1 + keep.length) % keep.length]!, keep[(i + 1) % keep.length]!)) {
          keep.splice(i, 1);
          changed = true;
          i--;
        }
      }
    }
    return keep.map((i) => pts[i]!);
  };

  // Kerne starr: Verschiebung des Schwerpunkts; im zweiten Schenkel zusätzlich die Drehung um Δ
  type Frame = { c0: PtM; m0: PtM; theta: number; lo: PtM; hi: PtM };
  const coreFrames: Frame[] = [];
  for (const v of (dto as { variants?: { cores?: Record<string, unknown>[] }[] }).variants ?? []) {
    for (const c of v.cores ?? []) {
      const pts = Object.values(c).filter(isPtList).flat();
      if (!pts.length) continue;
      const c0 = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
      const inB = uOf(c0) > EPS && segOf(c0) >= bend.index;
      coreFrames.push({ c0, m0: baseMap(c0), theta: inB ? delta : 0, lo: { x: Math.min(...pts.map((q) => q.x)) - 0.5, y: Math.min(...pts.map((q) => q.y)) - 0.5 }, hi: { x: Math.max(...pts.map((q) => q.x)) + 0.5, y: Math.max(...pts.map((q) => q.y)) + 0.5 } });
    }
  }
  const frameOf = (pts: readonly PtM[]): Frame | null => {
    for (const fr of coreFrames) if (pts.every((q) => q.x >= fr.lo.x && q.x <= fr.hi.x && q.y >= fr.lo.y && q.y <= fr.hi.y)) return fr;
    return null;
  };
  const rigid = (q: PtM, fr: Frame): PtM => {
    const r = rot(q, fr.c0, fr.theta);
    return round({ x: r.x - fr.c0.x + fr.m0.x, y: r.y - fr.c0.y + fr.m0.y });
  };
  /** Punkte an der Kernkontur gehen mit dem Kern – bis jenseits der Kernwand (25 cm) und einer Toleranz, sonst überlappen Räume den Kern */
  const SNAP = 0.4;
  // Punkte auf dem Planumriss (Fassade) nie mit einem Kern verschieben – sie müssen auf der echten Fassade bleiben
  const outlineR = ((dto as { variants?: { outline?: PtM[] }[] }).variants?.[0]?.outline ?? []) as PtM[];
  const onOutline = (p: PtM): boolean => {
    for (let i = 0; i < outlineR.length; i++) {
      const a = outlineR[i]!;
      const b = outlineR[(i + 1) % outlineR.length]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 0.02) return true;
    }
    return false;
  };
  // ── Starre Räume im Gelenk (Nutzer 14.11.2026: „schräge Innenwände“) ──────────────────────────────────────────────────
  // Jeder Raum und jeder Kern im Gelenk geht starr mit einem Schenkel: 'A' (erster Schenkel, unverändert) oder 'B' (zweiter,
  // um Pi gedreht). Wo ein A- und ein B-Objekt aneinanderstoßen, nimmt ein Ausgleichsraum die Schräge auf (kleinster Schnitt:
  // bevorzugt Aufenthaltsräume an der Fassade, Diele und Flur erst, wenn kein Aufenthaltsraum es kann, Bad/Abstell zuletzt).
  // Punkte gehen mit den starren Objekten in ihrer Nähe; Punkte allein an Ausgleichsräumen an einer Außenfassade gleiten auf
  // ihrer Trennwand an die echte Fassade (facadeSlide), die übrigen folgen der Gelenkabbildung.
  type JObj = { polys: PtM[][]; lo: PtM; hi: PtM; frame: 'A' | 'B' | 'X'; core: boolean; type: string; area: number; inJ: boolean; fac: boolean; pin: boolean; hard?: PtM[][]; land?: PtM[] };
  const ADJ = 0.45;
  const HABIT = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
  const ptPolyDist = (p: PtM, poly: readonly PtM[]): number => {
    let inside = false;
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]!;
      const b = poly[i]!;
      if ((b.y > p.y) !== (a.y > p.y) && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y || 1e-12) + b.x) inside = !inside;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
    return inside ? 0 : d;
  };
  const polyDist = (P1: readonly PtM[], P2: readonly PtM[]): number => {
    let d = Infinity;
    for (const p of P1) d = Math.min(d, ptPolyDist(p, P2));
    for (const p of P2) d = Math.min(d, ptPolyDist(p, P1));
    return d;
  };
  const objDist = (x: JObj, y: JObj): number => {
    if (x.lo.x > y.hi.x + ADJ || y.lo.x > x.hi.x + ADJ || x.lo.y > y.hi.y + ADJ || y.lo.y > x.hi.y + ADJ) return Infinity;
    let d = Infinity;
    for (const p of x.polys) for (const q of y.polys) d = Math.min(d, polyDist(p, q));
    return d;
  };
  // Außenfassaden des Gelenks (rechtwinklige Fassung): kleinstes u bzw. v der Umrisspunkte im Gelenk
  const jOut = outlineR.filter((q) => uOf(q) <= 0.05 && vOf(q) <= 0.05);
  const facU = jOut.length ? Math.min(...jOut.map(uOf)) : -H2;
  const facV = jOut.length ? Math.min(...jOut.map(vOf)) : -H2v;
  const FAC_TOL = 0.6;
  // ── Trapezkern (Nutzer 14.11.2026: „Auch die Treppenkerne sollten trapezförmig werden können“) ─────────────────────────
  // Stößt ein Raum der anderen Lage an einen Kern, geht der Raum starr mit seiner Lage, der Kern (Treppe, Aufzug) starr mit
  // seiner; dazwischen öffnet sich ein Keil, der als Kernwand gefüllt wird – der Kern wird zum Trapez, die Wohnung bleibt
  // rechtwinklig. Nur wenn sich der Keil öffnet (der Raum rückt nicht in den Kern) und höchstens TRAPEZ_MAX_M breit wird.
  const TRAPEZ_MAX_M = 1.0;
  const frameMap = (fr: 'A' | 'B', q: PtM): PtM => (fr === 'B' ? rot(q, P, delta) : q);
  const insideDeep = (p: PtM, poly: readonly PtM[], m: number): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]!;
      const b = poly[i]!;
      if ((b.y > p.y) !== (a.y > p.y) && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y || 1e-12) + b.x) inside = !inside;
    }
    if (!inside) return false;
    return ptPolyDist(p, poly) === 0 && (() => {
      let d = Infinity;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[j]!;
        const b = poly[i]!;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
        d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
      }
      return d > m;
    })();
  };
  const nearPts = (room: { polys: PtM[][] }, core: { polys: PtM[][] }): PtM[] => {
    const out: PtM[] = [];
    for (const poly of room.polys) {
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        for (const q of [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]) if (core.polys.some((c) => ptPolyDist(q, c) < ADJ)) out.push(q);
      }
    }
    return out;
  };
  // schließt sich der Keil (spitzes Gelenk), rückt der Raum ins Podest – Treppe und Aufzug bleiben frei, das Podest behält LAND_MIN
  const LAND_MIN = 1.2;
  const edgeDist = (p: PtM, poly: readonly PtM[]): number => {
    let d = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]!;
      const b = poly[i]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
      d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
    }
    return d;
  };
  const rectShort = (poly: readonly PtM[]): number => {
    if (poly.length < 4) return 0;
    const l = (i: number) => Math.hypot(poly[(i + 1) % poly.length]!.x - poly[i]!.x, poly[(i + 1) % poly.length]!.y - poly[i]!.y);
    return Math.min(l(0), l(1));
  };
  const trapezOpens = (core: { polys: PtM[][]; hard?: PtM[][]; land?: PtM[] }, cf: 'A' | 'B', room: { polys: PtM[][] }, rf: 'A' | 'B'): boolean => {
    // Ecktreppenhäuser rechtwinklig auch in Stufe 3 (Nutzer 11.12.2026: „Alle Ecktreppenhäuser komplett rechtwinklig und einwandig“,
    // „Trapez Treppenhaus im UG stimmt nicht mit OG überein“): kein Keil als Kernwand, wie TRAPEZ_KERN in skew.ts
    if (LEGACY_NO_TRAPEZ_CORE) return false;
    const hard = (core.hard ?? core.polys).map((c) => c.map((q) => frameMap(cf, q)));
    const land = core.land ? core.land.map((q) => frameMap(cf, q)) : null;
    const others = core.polys.filter((c) => c !== core.land && !(core.hard ?? []).includes(c)).map((c) => c.map((q) => frameMap(cf, q)));
    const pts = nearPts(room, core);
    if (!pts.length) return true;
    for (const q of pts) {
      const m = frameMap(rf, q);
      if (hard.some((c) => insideDeep(m, c, 0.01)) || others.some((c) => insideDeep(m, c, 0.01))) return false;
      if (land && insideDeep(m, land, 0.01) && edgeDist(m, land) > rectShort(land) - LAND_MIN) return false;
      // Keilbreite: Abstand zwischen der Lage mit dem Kern und der Lage mit dem Raum
      const k = frameMap(cf, q);
      if (Math.hypot(m.x - k.x, m.y - k.y) > TRAPEZ_MAX_M) return false;
    }
    return true;
  };
  const jointObjects = (v: { units?: { rooms?: { polygon: PtM[]; type?: string; areaM2?: number }[] }[]; cores?: Record<string, unknown>[] }): JObj[] | null => {
    const mk = (polys: PtM[][], core: boolean, type: string, area: number): JObj => {
      const pts = polys.flat();
      const hasA = pts.some((q) => vOf(q) > 0.05);
      const hasB = pts.some((q) => uOf(q) > 0.05 && segOf(q) >= bend.index);
      const inJ = pts.some((q) => uOf(q) < -0.05 && vOf(q) < -0.05 && uOf(q) > -H2 - 0.3 && vOf(q) > -H2v - 0.3);
      const c = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
      let frame: 'A' | 'B' | 'X' = hasA && hasB ? 'X' : hasA ? 'A' : hasB ? 'B' : -vOf(c) <= -uOf(c) ? 'A' : 'B';
      if (!inJ) frame = hasB ? 'B' : 'A';
      // an einer Außenfassade des Gelenks: der Raum geht mit dieser Fassade (sonst läge seine Außenwand neben dem Umriss)
      const onAF = inJ && !core && Math.min(...pts.map(uOf)) < facU + FAC_TOL;
      const onBF = inJ && !core && Math.min(...pts.map(vOf)) < facV + FAC_TOL;
      if (onAF && onBF) frame = 'X';
      else if (onAF) frame = 'A';
      else if (onBF) frame = 'B';
      const fac = pts.some(onOutline) || onAF || onBF;
      // Lage festgelegt (über das Gelenk hinaus, an einer Außenfassade) – sonst wählt der Raum seine Lage im Schnitt selbst
      const pin = !inJ || hasA || hasB || onAF || onBF;
      return { polys, lo: { x: Math.min(...pts.map((q) => q.x)), y: Math.min(...pts.map((q) => q.y)) }, hi: { x: Math.max(...pts.map((q) => q.x)), y: Math.max(...pts.map((q) => q.y)) }, frame, core, type, area, inJ, fac, pin };
    };
    const objs: JObj[] = [];
    for (const c of v.cores ?? []) {
      const polys = Object.values(c).filter(isPtList);
      if (!polys.length) continue;
      const o = mk(polys, true, 'CORE', 0);
      const cc = c as { stair?: unknown; landing?: unknown; lift?: unknown };
      o.hard = [cc.stair, cc.lift].filter(isPtList);
      if (isPtList(cc.landing)) o.land = cc.landing;
      objs.push(o);
    }
    for (const r of (v.units ?? []).flatMap((u) => u.rooms ?? [])) if (r.polygon?.length >= 3) objs.push(mk([r.polygon], false, r.type ?? '', r.areaM2 ?? 0));
    if (!objs.some((o) => o.inJ)) return null;
    if (objs.some((o) => o.core && o.frame === 'X')) return null;
    // Eignung als Ausgleichsraum (Kosten = Fläche / Eignung): Aufenthaltsräume an der Fassade zuerst, dann innen; Diele und Flur
    // erst, wenn kein Aufenthaltsraum die Schräge aufnehmen kann (Nutzer 14.11.2026, Leipziger 1 B0: „keine schrägen Dielenwände“),
    // Nebenräume zuletzt. Im Schnitt ('cut') zählt die Summe: eine Diele von 11 m² (27,5) wiegt mehr als zwei Zimmer an der
    // Fassade und ein WC (3,7 + 3,6 + 10,5). Bad, Abstellraum und HWR bleiben rechteckig, solange es irgend anders geht (Eignung
    // 0,02: ein Bad von 4,5 m² kostet 225 – mehr als jede Diele); Prüfung 15.11.2026: mit 0,2 wurde in der Eck-Matrix bei 84° und
    // 92° das Bad statt der Diele bzw. eines Zimmers zum Trapez, wo die frühere Wahl es rechteckig hielt.
    const SERVICE_RIGID = new Set(['BAD', 'ABSTELL', 'HWR']);
    const pref = (o: JObj): number =>
      o.core || !o.inJ ? 0 : HABIT.has(o.type) ? (o.fac ? 3 : 1.5) : o.type === 'DIELE' || o.type === 'FLUR' ? (opts?.solver === 'greedy' ? 1 : 0.4) : SERVICE_RIGID.has(o.type) && opts?.solver !== 'greedy' ? 0.02 : 0.2;
    const adj: [number, number][] = [];
    for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) if ((objs[i]!.inJ || objs[j]!.inJ) && objDist(objs[i]!, objs[j]!) < ADJ) adj.push([i, j]);
    const opensMemo = new Map<string, boolean>();
    const coreOpens = (i: number, j: number, f: ('A' | 'B' | 'X')[]): boolean => {
      if (TRAPEZ_OFF) return false;
      const [k, r] = objs[i]!.core && !objs[j]!.core ? [i, j] : objs[j]!.core && !objs[i]!.core ? [j, i] : [-1, -1];
      if (k < 0) return false;
      const key = `${k}:${f[k]}:${r}:${f[r]}`;
      let ok = opensMemo.get(key);
      if (ok === undefined) {
        ok = trapezOpens(objs[k]!, f[k] as 'A' | 'B', objs[r]!, f[r] as 'A' | 'B');
        opensMemo.set(key, ok);
      }
      return ok;
    };
    const solve = (frames: ('A' | 'B' | 'X')[]): { frames: ('A' | 'B' | 'X')[]; cost: number } | null => {
      const f = [...frames];
      let cost = f.reduce((t, x, i) => t + (x === 'X' ? (pref(objs[i]!) > 0 ? objs[i]!.area / pref(objs[i]!) : 1e6) : 0), 0);
      for (;;) {
        const conf = adj.filter(([i, j]) => f[i] !== 'X' && f[j] !== 'X' && f[i] !== f[j] && !coreOpens(i, j, f));
        if (!conf.length) return { frames: f, cost };
        const cnt = new Map<number, number>();
        for (const [i, j] of conf) for (const k of [i, j]) cnt.set(k, (cnt.get(k) ?? 0) + 1);
        let best = -1;
        let bs = -Infinity;
        for (const [k, n] of cnt) {
          const p = pref(objs[k]!);
          if (p <= 0) continue;
          const s = p * 10 + n * 2 + objs[k]!.area / 50;
          if (s > bs) { bs = s; best = k; }
        }
        if (best < 0) return null;
        f[best] = 'X';
        cost += objs[best]!.area / pref(objs[best]!);
      }
    };
    /**
     * Kleinster Schnitt (Nutzer 14.11.2026, Leipziger 1 B0): Räume, die mit dem ersten Schenkel gehen müssen (Lage A festgelegt,
     * Kern in Lage A), und solche, die mit dem zweiten gehen müssen, dürfen sich nicht berühren – dazwischen liegen Ausgleichsräume.
     * Gesucht ist die billigste Menge Ausgleichsräume, die beide Gruppen trennt (Knotenschnitt über den größten Fluss); freie Räume
     * im Gelenk gehen mit der Gruppe, an der sie hängen. So bleibt eine Diele zwischen Kern (A) und Zimmern der Fassade B starr
     * mit dem Kern, und die Zimmer nehmen die Schräge auf, statt dass die Diele – ab der Lage ihres Schwerpunkts – zum Keil wird.
     */
    const cut = (frames: ('A' | 'B' | 'X')[]): { frames: ('A' | 'B' | 'X')[]; cost: number } | null => {
      const n = objs.length;
      const INF = 1e12;
      const N = 2 * n + 2;
      const S0 = 2 * n;
      const T0 = 2 * n + 1;
      const cap = new Map<number, number>();
      const nb: number[][] = Array.from({ length: N }, () => []);
      const addE = (a: number, b: number, c: number) => {
        const k = a * N + b;
        if (!cap.has(k)) { nb[a]!.push(b); nb[b]!.push(a); if (!cap.has(b * N + a)) cap.set(b * N + a, 0); }
        cap.set(k, (cap.get(k) ?? 0) + c);
      };
      const forcedX = (i: number) => frames[i] === 'X' && (objs[i]!.pin || objs[i]!.core);
      const fixed = (i: number): 'A' | 'B' | null => (objs[i]!.core || objs[i]!.pin) && frames[i] !== 'X' ? (frames[i] as 'A' | 'B') : null;
      for (let i = 0; i < n; i++) {
        if (forcedX(i)) continue;
        const p = pref(objs[i]!);
        addE(2 * i, 2 * i + 1, p > 0 ? objs[i]!.area / p : INF);
        const fx = fixed(i);
        if (fx === 'A') addE(S0, 2 * i, INF);
        else if (fx === 'B') addE(2 * i + 1, T0, INF);
      }
      const edges: [number, number][] = [];
      for (const [i, j] of adj) {
        if (forcedX(i) || forcedX(j)) continue;
        const o = objs[i]!.core && !objs[j]!.core ? i : objs[j]!.core && !objs[i]!.core ? j : -1;
        if (o >= 0 && !TRAPEZ_OFF) {
          const r = o === i ? j : i;
          const cf = frames[o] as 'A' | 'B';
          if (trapezOpens(objs[o]!, cf, objs[r]!, cf === 'A' ? 'B' : 'A')) continue;
        }
        edges.push([i, j]);
        addE(2 * i + 1, 2 * j, INF);
        addE(2 * j + 1, 2 * i, INF);
      }
      let flow = 0;
      for (;;) {
        const prev = new Int32Array(N).fill(-1);
        prev[S0] = S0;
        const q = [S0];
        for (let h = 0; h < q.length && prev[T0]! < 0; h++) {
          const a = q[h]!;
          for (const b of nb[a]!) if (prev[b]! < 0 && (cap.get(a * N + b) ?? 0) > 1e-9) { prev[b] = a; q.push(b); }
        }
        if (prev[T0]! < 0) break;
        let f = Infinity;
        for (let b = T0; b !== S0; b = prev[b]!) f = Math.min(f, cap.get(prev[b]! * N + b)!);
        for (let b = T0; b !== S0; b = prev[b]!) {
          const a = prev[b]!;
          cap.set(a * N + b, cap.get(a * N + b)! - f);
          cap.set(b * N + a, (cap.get(b * N + a) ?? 0) + f);
        }
        flow += f;
        if (flow >= INF / 2) return null;
      }
      const reach = new Uint8Array(N);
      reach[S0] = 1;
      const q = [S0];
      for (let h = 0; h < q.length; h++) {
        const a = q[h]!;
        for (const b of nb[a]!) if (!reach[b] && (cap.get(a * N + b) ?? 0) > 1e-9) { reach[b] = 1; q.push(b); }
      }
      const f = [...frames];
      for (let i = 0; i < n; i++) if (!forcedX(i) && reach[2 * i] && !reach[2 * i + 1]) f[i] = 'X';
      // Lagen der übrigen: Gruppen ohne Ausgleichsräume über die Berührungen, ab den festgelegten Räumen
      const lab: ('A' | 'B' | null)[] = objs.map((_, i) => (f[i] === 'X' ? null : fixed(i)));
      const nbr: number[][] = Array.from({ length: n }, () => []);
      for (const [i, j] of edges) if (f[i] !== 'X' && f[j] !== 'X') { nbr[i]!.push(j); nbr[j]!.push(i); }
      const spread = (seed: number[]) => {
        for (let h = 0; h < seed.length; h++) for (const k of nbr[seed[h]!]!) if (lab[k] === null && f[k] !== 'X') { lab[k] = lab[seed[h]!]!; seed.push(k); }
      };
      spread(lab.map((x, i) => (x ? i : -1)).filter((i) => i >= 0));
      // freie Gruppen ohne festgelegten Raum: Lage des flächengrößten Raums (Schwerpunkt), für die ganze Gruppe
      for (let i = 0; i < n; i++) {
        if (lab[i] !== null || f[i] === 'X') continue;
        const comp = [i];
        const seen = new Set(comp);
        for (let h = 0; h < comp.length; h++) for (const k of nbr[comp[h]!]!) if (!seen.has(k)) { seen.add(k); comp.push(k); }
        const lead = comp.reduce((a, b) => (objs[b]!.area > objs[a]!.area + 1e-9 ? b : a), i);
        for (const k of comp) lab[k] = (frames[lead] === 'X' ? 'A' : frames[lead]) as 'A' | 'B';
      }
      for (let i = 0; i < n; i++) if (f[i] !== 'X') f[i] = lab[i]!;
      return { frames: f, cost: flow };
    };
    // Kerne im Gelenk: beide Lagen probieren, die mit dem kleineren Ausgleich gewinnt
    const free = objs.map((o, i) => (o.core && o.inJ ? i : -1)).filter((i) => i >= 0).slice(0, 3);
    let best: { frames: ('A' | 'B' | 'X')[]; cost: number } | null = null;
    for (let m = 0; m < 1 << free.length; m++) {
      const f = objs.map((o) => o.frame);
      free.forEach((k, b) => { f[k] = (m >> b) & 1 ? 'B' : 'A'; });
      const r = opts?.solver === 'greedy' ? solve(f) : cut(f);
      if (r && (!best || r.cost < best.cost - 1e-9)) best = r;
    }
    if (!best) return null;
    best.frames.forEach((x, i) => { objs[i]!.frame = x; });
    return objs;
  };
  let jobjs: JObj[] | null = null;
  const trapezPairs = new Set<string>();
  const rotP = (p: PtM): PtM => round(rot(p, P, delta));
  const frameAt = (p: PtM, roomsOnly = false): 'A' | 'B' | null => {
    if (!jobjs) return null;
    let fa = false;
    let fb = false;
    for (const o of jobjs) {
      if (o.frame === 'X' || (roomsOnly && o.core)) continue;
      if (p.x < o.lo.x - ADJ || p.x > o.hi.x + ADJ || p.y < o.lo.y - ADJ || p.y > o.hi.y + ADJ) continue;
      if (!o.polys.some((q) => ptPolyDist(p, q) < ADJ)) continue;
      if (o.frame === 'A') fa = true;
      else fb = true;
    }
    return fa && !fb ? 'A' : fb && !fa ? 'B' : null;
  };
  const inJointWide = (p: PtM) => uOf(p) <= 0.5 && uOf(p) >= -H2 - 0.5 && vOf(p) <= 0.5 && vOf(p) >= -H2v - 0.5;
  /** nur Ausgleichsräume in der Nähe (kein starrer Raum, kein Kern) */
  const onlyJoint = (p: PtM): boolean => {
    for (const o of jobjs ?? []) {
      if (o.frame === 'X') continue;
      if (p.x < o.lo.x - ADJ || p.x > o.hi.x + ADJ || p.y < o.lo.y - ADJ || p.y > o.hi.y + ADJ) continue;
      if (o.polys.some((q) => ptPolyDist(p, q) < ADJ)) return false;
    }
    return true;
  };
  /**
   * Trennwände zwischen Ausgleichsräumen an einer Außenfassade (Nutzer 14.11.2026, Leipziger 1 B0: Zimmer an der schiefen Fassade):
   * der Punkt an der Fassade gleitet auf seiner Trennwand bis an die echte Fassade – die Trennwand behält die Richtung der Lage, in
   * der ihr inneres Ende liegt (rechtwinklig zur Diele bzw. zum Flur), statt über die Gelenkabbildung zu verziehen. Die Fassade
   * des ersten Schenkels bleibt, die des zweiten ist um Pi gedreht; die Ecke an beiden Fassaden liegt auf ihrem Schnitt. null: an
   * keiner Außenfassade des Gelenks, kein starrer Raum innen auf der Trennwand oder frühere Wahl ('greedy').
   */
  const facadeSlide = (p: PtM): PtM | null => {
    if (opts?.solver === 'greedy' || !onlyJoint(p)) return null;
    const onB = Math.abs(vOf(p) - facV) < FAC_TOL;
    const onA = Math.abs(uOf(p) - facU) < FAC_TOL;
    if (!onA && !onB) return null;
    // Ecke an beiden Außenfassaden: Schnitt der Fassade des ersten Schenkels mit der gedrehten des zweiten (wie die Außenecke Po)
    if (onA && onB) return round(lineX(p, aDir, rot(p, P, delta), dBt));
    const d = onB ? aDir : dBrect;
    for (let k = 0.3; k <= 8; k += 0.25) {
      const q = { x: p.x + d.x * k, y: p.y + d.y * k };
      if (!inJointWide(q)) return null;
      const fr = frameAt(q);
      if (!fr) {
        if (onlyJoint(q)) continue;
        return null;
      }
      // Fassade des zweiten Schenkels (gedreht) mit einer Trennwand in Lage A bzw. Fassade des ersten mit einer Trennwand in Lage B
      if (onB) return fr === 'B' ? rotP(p) : round(lineX(p, aDir, rot(p, P, delta), dBt));
      return fr === 'A' ? round(p) : round(lineX(rot(p, P, delta), dBt, p, aDir));
    }
    return null;
  };
  /**
   * Punkt an der Kernkontur: geht mit dem Kern (sonst überlappt ein Ausgleichsraum den Kern) – außer beim Trapezkern: ein Punkt
   * allein an Räumen der anderen Lage geht mit ihnen (der Keil zum Kern wird Kernwand). null: Punkt liegt an keinem Kern.
   * Auch außerhalb des Gelenks (Nutzer-Screenshot 16.11.2026, Leipziger 1 B0: die Dielenwand am Podest knickte dort, wo sie das
   * Gelenk verlässt, auf die Kernlage und machte Diele und Abstellraum zum Trapez).
   */
  const touchesX = (p: PtM): boolean =>
    (jobjs ?? []).some((o) => o.frame === 'X' && p.x >= o.lo.x - ADJ && p.x <= o.hi.x + ADJ && p.y >= o.lo.y - ADJ && p.y <= o.hi.y + ADJ && o.polys.some((q) => ptPolyDist(p, q) < ADJ));
  const mapAtCore = (p: PtM, inJoint: boolean): PtM | null => {
    for (const fr of coreFrames) {
      if (p.x >= fr.lo.x + 0.5 - SNAP && p.x <= fr.hi.x - 0.5 + SNAP && p.y >= fr.lo.y + 0.5 - SNAP && p.y <= fr.hi.y - 0.5 + SNAP) {
        // außerhalb des Gelenks nur Punkte, die an keinem Ausgleichsraum liegen (dessen Wände folgen weiter dem Kern)
        const rf = trapezPairs.size && jobjs && (inJoint || !touchesX(p)) ? frameAt(p, true) : null;
        const rg = rigid(p, fr);
        if (rf && rf !== (fr.theta === 0 ? 'A' : 'B') && trapezPairs.has(`${fr.c0.x},${fr.c0.y}:${rf}`)) {
          const q = rf === 'A' ? round(p) : rotP(p);
          // außerhalb des Gelenks nur, wo der Punkt in seinem Schenkel liegt (dort ist die Lage der Räume die Grundabbildung)
          // und der Keil zum Kern schmal bleibt – sonst bliebe ein Punkt mit fremder Lage weit vom Kern zurück
          if (inJoint || (Math.hypot(q.x - rg.x, q.y - rg.y) <= TRAPEZ_MAX_M && Math.hypot(q.x - baseMap(p).x, q.y - baseMap(p).y) < 0.05)) return q;
        }
        return rg;
      }
    }
    return null;
  };
  const map = (p: PtM): PtM => {
    if (jobjs && inJointWide(p)) {
      const c = mapAtCore(p, true);
      if (c) return c;
      const f = frameAt(p);
      if (f === 'A') return round(p);
      if (f === 'B') return rotP(p);
      return facadeSlide(p) ?? baseMap(p);
    }
    if (onOutline(p)) return baseMap(p);
    return mapAtCore(p, false) ?? baseMap(p);
  };
  /** Türpunkte (Laibungen) der Variante, die gerade abgebildet wird – Drehpunkt für Türflügel und Aufschlag */
  let doorPts: PtM[] = [];
  const circumcenter = (a: PtM, b: PtM, c: PtM): PtM | null => {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-9) return null;
    const a2 = a.x * a.x + a.y * a.y;
    const b2 = b.x * b.x + b.y * b.y;
    const c2 = c.x * c.x + c.y * c.y;
    return { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d };
  };
  /**
   * Zeichenelement starr verschoben und gedreht: Bezugspunkt bei Türflügel und Aufschlag die Angel (der Elementpunkt bzw. die
   * Bogenmitte an einer Laibung), sonst die Mitte; Drehung die der Abbildung am Bezugspunkt (Mittel beider Achsrichtungen)
   */
  const rigidPts = (pts: readonly PtM[], door: boolean): PtM[] => {
    let c = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
    if (door && doorPts.length) {
      const cands = [...pts];
      if (pts.length >= 3) {
        const cc = circumcenter(pts[0]!, pts[Math.floor(pts.length / 2)]!, pts[pts.length - 1]!);
        if (cc) cands.push(cc);
      }
      let bd = 0.3;
      for (const q of cands) for (const d of doorPts) {
        const dd = Math.hypot(q.x - d.x, q.y - d.y);
        if (dd < bd) {
          bd = dd;
          c = q;
        }
      }
    }
    const m = map(c);
    const D = 0.3;
    const mx = map({ x: c.x + D, y: c.y });
    const my = map({ x: c.x, y: c.y + D });
    const ax = Math.atan2(mx.y - m.y, mx.x - m.x);
    const ay = Math.atan2(my.y - m.y, my.x - m.x) - Math.PI / 2;
    // Mittel zweier Winkel (über den Einheitskreis, ohne Sprung bei ±π)
    const th = Math.atan2(Math.sin(ax) + Math.sin(ay), Math.cos(ax) + Math.cos(ay));
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    return pts.map((q) => round({ x: m.x + (q.x - c.x) * cs - (q.y - c.y) * sn, y: m.y + (q.x - c.x) * sn + (q.y - c.y) * cs }));
  };
  const isSegment = (x: unknown): x is { a: PtM; b: PtM; thicknessM: number; kind?: string } =>
    !!x && typeof x === 'object' && isPt((x as { a: unknown }).a) && isPt((x as { b: unknown }).b) && typeof (x as { thicknessM?: unknown }).thicknessM === 'number';
  const splitSegment = (w: { a: PtM; b: PtM; thicknessM: number; kind?: string }): unknown[] => {
    if (w.kind === 'core') {
      // ohne Trapezkern: auch Kernwände, die über den Kernrahmen hinausreichen (bis 1 m), gehen starr mit dem Kern (Nutzer 11.12.2026:
      // „Trapez Treppenhaus im UG stimmt nicht mit OG überein“ – die obere Kernwand des Eckkerns knickte sonst in die andere Lage)
      const fr = frameOf([w.a, w.b]) ?? (LEGACY_NO_TRAPEZ_CORE ? coreFrames.find((f) => [w.a, w.b].every((q) => q.x >= f.lo.x - 0.5 && q.x <= f.hi.x + 0.5 && q.y >= f.lo.y - 0.5 && q.y <= f.hi.y + 0.5)) ?? null : null);
      if (fr && trapezPairs.size && !LEGACY_NO_TRAPEZ_CORE) return [{ ...w, a: map(w.a), b: map(w.b) }];
      if (fr) return [{ ...w, a: rigid(w.a, fr), b: rigid(w.b, fr) }];
    }
    const pts = densify([w.a, w.b], false);
    const out: unknown[] = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push({ ...w, a: map(pts[i]!), b: map(pts[i + 1]!) });
    return out;
  };
  const walk: Walk = (v) => {
    // übrige Punktlisten des DTO (Umriss, Raum-, Wohnungs-, Kern-, Schacht- und Erschließungspolygone, Zeichnungsflächen
    // k: 'poly'): ab drei Punkten geschlossene Polygone; offene Zeichnungslinien fängt der Objektfall weiter unten (k: 'line') ab
    if (isPtList(v)) return dropCollinear(densify(v, v.length > 2).map(map), v.length > 2);
    if (Array.isArray(v)) return v.flatMap((x) => (isSegment(x) ? splitSegment(x) : [walk(x)]));
    if (isPt(v)) return map(v);
    if (v && typeof v === 'object' && Array.isArray((v as { units?: unknown }).units) && Array.isArray((v as { cores?: unknown }).cores) && !RIGID_OFF && opts?.rigid !== false) {
      // eine Variante: starre Räume/Kerne im Gelenk bestimmen, Kernlagen danach setzen
      const prevObjs = jobjs;
      const prevDoors = doorPts;
      doorPts = ((v as { doors?: { a?: unknown; b?: unknown }[] }).doors ?? []).flatMap((d) => [d.a, d.b]).filter(isPt);
      jobjs = jointObjects(v as never);
      const saved = coreFrames.map((fr) => ({ ...fr }));
      if (jobjs) {
        for (const o of jobjs) {
          if (!o.core || !o.inJ) continue;
          const pts = o.polys.flat();
          const c0 = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
          for (const fr of coreFrames) {
            if (Math.hypot(fr.c0.x - c0.x, fr.c0.y - c0.y) > 1e-6) continue;
            fr.m0 = o.frame === 'B' ? rot(c0, P, delta) : c0;
            fr.theta = o.frame === 'B' ? delta : 0;
          }
        }
      }
      // Trapezkern: Kern–Raum-Paare verschiedener Lage, deren Keil sich öffnet
      const prevPairs = new Set(trapezPairs);
      trapezPairs.clear();
      if (jobjs && !TRAPEZ_OFF) {
        for (const c of jobjs) {
          if (!c.core || !c.inJ || c.frame === 'X') continue;
          const pts = c.polys.flat();
          const c0 = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
          const fr = coreFrames.find((x) => Math.hypot(x.c0.x - c0.x, x.c0.y - c0.y) <= 1e-6);
          if (!fr) continue;
          for (const r of jobjs) {
            if (r.core || r.frame === 'X' || r.frame === c.frame || objDist(c, r) >= ADJ) continue;
            if (!trapezOpens(c, c.frame, r, r.frame)) continue;
            trapezPairs.add(`${fr.c0.x},${fr.c0.y}:${r.frame}`);
          }
        }
      }
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      // Trapezkern als Fläche: die Kernkontur (konvexe Hülle von Treppe, Podest, Aufzug) Punkt für Punkt abgebildet – die Ecken an
      // Räumen der anderen Lage gehen mit ihnen, die übrigen mit dem Kern. Als Podestfläche unter Treppe und Aufzug gelegt, füllt sie
      // den Keil zwischen dem starren Kern und den starren Wohnungen.
      if (trapezPairs.size && Array.isArray(out['circulation'])) {
        const hulls: PtM[][] = [];
        for (const c of jobjs ?? []) {
          if (!c.core || !c.inJ || c.frame === 'X') continue;
          const h = convexHull(c.polys.flat());
          if (h.length >= 3) hulls.push(densify(h, true).map(map));
        }
        if (hulls.length) out['circulation'] = [...hulls.map((polygon) => ({ kind: 'LANDING', polygon })), ...(out['circulation'] as unknown[])];
      }
      trapezPairs.clear();
      prevPairs.forEach((x) => trapezPairs.add(x));
      coreFrames.forEach((fr, i) => Object.assign(fr, saved[i]));
      jobjs = prevObjs;
      doorPts = prevDoors;
      return out;
    }
    if (v && typeof v === 'object') {
      const o = v as { k?: unknown; p?: unknown; s?: unknown; stair?: unknown; a?: unknown; b?: unknown };
      if (isPtList(o.stair)) {
        const fr = frameOf(o.stair);
        if (fr) {
          const out: Record<string, unknown> = {};
          for (const [k, x] of Object.entries(v)) out[k] = isPtList(x) ? x.map((q) => rigid(q, fr)) : x;
          return out;
        }
      }
      if ((o.s === 'core' || o.s === 'wallCore') && isPtList(o.p)) {
        const fr = frameOf(o.p);
        if (fr) return { ...o, p: o.p.map((q) => (trapezPairs.size ? map(q) : rigid(q, fr))) };
      }
      // Podest als Erschließungsfläche: starr mit dem Kern (der Keil zum Trapezkern kommt als eigene Fläche dazu)
      const oc = v as { kind?: unknown; polygon?: unknown };
      if (oc.kind === 'LANDING' && isPtList(oc.polygon) && trapezPairs.size) {
        const fr = frameOf(oc.polygon);
        if (fr) return { ...oc, polygon: oc.polygon.map((q) => rigid(q, fr)) };
      }
      // Türflügel, Aufschlagbögen und Möbel (Prüfung 16.11.2026, Leipziger 1 B0U2): starr verschoben und gedreht – Punkt für Punkt
      // abgebildet wurden die Bögen in einem Ausgleichsraum krumm und die Betten zu Parallelogrammen. Bezugspunkt ist die Mitte des
      // Zeichenelements bzw. die Angel der Tür (rigidPts)
      if ((o.s === 'door' || o.s === 'doorSwing' || o.s === 'furniture') && isPtList(o.p)) return { ...o, p: rigidPts(o.p, o.s !== 'furniture') };
      // Zeichnungslinie (k: 'line', auch Bögen als Polylinie): offen – Endpunkte bleiben, die Schlusskante zählt nicht
      if (o.k === 'line' && isPtList(o.p)) return { ...o, p: dropCollinear(densify(o.p, false).map(map), false) };
      // Türen/Fenster: Länge bleibt erhalten, Lage am Mittelpunkt
      if (isPt(o.a) && isPt(o.b) && ('swing' in o || 'sillM' in o)) {
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) out[k] = k === 'a' || k === 'b' ? map(x as PtM) : walk(x);
        const a1 = out['a'] as PtM;
        const b1 = out['b'] as PtM;
        const l0 = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        const l1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
        if (l1 > 1e-9 && Math.abs(l1 - l0) > 1e-6) {
          const mid = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
          const d = { x: (b1.x - a1.x) / l1, y: (b1.y - a1.y) / l1 };
          out['a'] = { x: r3(mid.x - (d.x * l0) / 2), y: r3(mid.y - (d.y * l0) / 2) };
          out['b'] = { x: r3(mid.x + (d.x * l0) / 2), y: r3(mid.y + (d.y * l0) / 2) };
        }
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x);
      return out;
    }
    return v;
  };
  const out = walk(dto) as T;
  // Flächen der veränderten Räume und Wohnungen nachführen (Verhältnis neue/alte Polygonfläche)
  type U = { polygon: PtM[]; woflvM2: number; rooms: { polygon: PtM[]; areaM2: number }[] };
  type V = { units: U[]; metrics: { wohnflaecheM2: number; bgfM2: number; effizienz: number } };
  const before = (dto as { variants?: V[] }).variants ?? [];
  const afterV = (out as { variants?: V[] }).variants ?? [];
  afterV.forEach((v, i) => {
    const b = before[i];
    if (!b) return;
    v.units.forEach((u, k) => {
      const bu = b.units[k];
      if (!bu) return;
      const fu = ringAreaM2(u.polygon) / (ringAreaM2(bu.polygon) || 1);
      if (Math.abs(fu - 1) > 1e-4) u.woflvM2 = Math.round(bu.woflvM2 * fu * 100) / 100;
      u.rooms.forEach((r, j) => {
        const br = bu.rooms[j];
        if (!br) return;
        const fr = ringAreaM2(r.polygon) / (ringAreaM2(br.polygon) || 1);
        if (Math.abs(fr - 1) > 1e-4) r.areaM2 = Math.round(br.areaM2 * fr * 100) / 100;
      });
    });
    const wf = v.units.reduce((t, u) => t + u.woflvM2, 0);
    v.metrics = { ...v.metrics, wohnflaecheM2: Math.round(wf * 100) / 100, effizienz: v.metrics.bgfM2 ? Math.round((wf / v.metrics.bgfM2) * 100) / 100 : v.metrics.effizienz };
  });
  return out;
}

/**
 * Reserve auf die Mindestmaße der Räume für einen Teil mit spitzem Eckgelenk: das echte Gelenk (Po, Pi, Anschlüsse) ist kleiner als
 * das rechtwinklige 2h × 2h – die Räume dort schrumpfen beim Zurückdrehen. 1 + 1,2 · (1 − echte/rechtwinklige Fläche), höchstens 1,12;
 * 1 bei stumpfen Gelenken (das Gelenk wächst).
 */
export function skewRoomMinScale(bends: readonly SkewBend[]): number {
  let k = 1;
  for (const b of bends) {
    if (!b.P) continue;
    const aDir = { x: -b.dA.x, y: -b.dA.y };
    const H2 = 2 * b.h;
    const H2v = 2 * (b.hB ?? b.h);
    const at = (u: number, v: number): PtM => ({ x: b.P.x + b.dBrect.x * u + aDir.x * v, y: b.P.y + b.dBrect.y * u + aDir.y * v });
    const C2 = at(-H2, 0);
    const C4t = rot(at(0, -H2v), b.P, b.delta);
    const Po = lineX(C2, aDir, C4t, rot(b.dBrect, { x: 0, y: 0 }, b.delta));
    // Fläche und je Richtung (Außenfassaden des Gelenks): auch ein wachsendes Gelenk kann in einer Richtung stauchen
    const r = Math.min(ringAreaM2([b.P, C2, Po, C4t]) / (H2 * H2v), Math.hypot(Po.x - C2.x, Po.y - C2.y) / H2v, Math.hypot(C4t.x - Po.x, C4t.y - Po.y) / H2);
    // Tiefe je Schenkel (Gelenk 2h × 2hB): die Stauchung sammelt sich längs der kürzeren Gelenkseite, die Reserve des quadratischen
    // Gelenks reichte nicht (Ring 80 × 62 m, 96°-Ecke 13/14 m: Wohnküche nach dem Zurückdrehen 18,4 statt 20 m²) – stärkere
    // Reserve, gemessen: 1 + 1,6 · (1 − r), höchstens 1,2; gleich tiefe Ecken unverändert
    const two = b.hB !== undefined && Math.abs(b.hB - b.h) > 1e-9;
    if (r < 1) k = Math.max(k, two ? Math.min(1.2, 1 + 1.6 * (1 - r)) : Math.min(1.12, 1 + 1.2 * (1 - r)));
  }
  return Math.round(k * 1000) / 1000;
}

/** konvexe Hülle (monotone Kette, gegen den Uhrzeigersinn) */
function convexHull(pts: readonly PtM[]): PtM[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cross = (o: PtM, a: PtM, b: PtM) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: PtM[] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 1e-9) lo.pop();
    lo.push(q);
  }
  const hi: PtM[] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]!;
    while (hi.length >= 2 && cross(hi[hi.length - 2]!, hi[hi.length - 1]!, q) <= 1e-9) hi.pop();
    hi.push(q);
  }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}

/** Fläche eines Polygons (m²) */
export function ringAreaM2(r: readonly PtM[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/**
 * Teilung (gebäudelokale Meter, echte Lage) in die rechtwinklige Fassung des Blocks drehen: Kerne und Rechtecke der
 * Felder des Schenkels nach dem Knick werden wie die Mittellinie um −Δ um den Knickpunkt gedreht (starr, je Kern/Rechteck; auf 1 mm
 * gerundet). Zuordnung wie in `skewDTO`: Schenkel nach dem Knick = nächstes Mittellinien-Segment mit Index ≥ Knick UND
 * Schwerpunkt jenseits des Gelenks (Abstand > h vom Knickpunkt längs des zweiten Schenkels). Alles im Gelenk bleibt in der
 * Lage des ersten Schenkels. Die Knicke kommen aus `rectifyBends(block)` (Reihenfolge der Mittellinie).
 */
export function rectifyTeilung(teilung: Teilung, block: BlockGeometry, bends: readonly SkewBend[]): Teilung {
  let cl = block.centerline.map((p) => ({ ...p }));
  let cores = teilung.cores.map((c) => ({ ...c, rect: c.rect.map((p) => ({ ...p })) }));
  let fields = teilung.fields.map((f) => ({ ...f, rects: f.rects.map((r) => r.map((p) => ({ ...p }))) }));
  const centroid = (pts: PtM[]): PtM => ({ x: pts.reduce((t, p) => t + p.x, 0) / (pts.length || 1), y: pts.reduce((t, p) => t + p.y, 0) / (pts.length || 1) });
  for (const b of bends) {
    const k = b.index;
    const K = cl[k]!;
    const dB = unit(sub(cl[k + 1]!, K));
    const nearestSeg = (p: PtM): number => {
      let best = 0;
      let bd = Infinity;
      for (let i = 0; i + 1 < cl.length; i++) {
        const a = cl[i]!;
        const d = sub(cl[i + 1]!, a);
        const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / (dot(d, d) || 1)));
        const dd = Math.hypot(p.x - (a.x + d.x * t), p.y - (a.y + d.y * t));
        if (dd < bd - 1e-9) {
          bd = dd;
          best = i;
        }
      }
      return best;
    };
    // jenseits des Gelenks: hinter der Anschlusslinie des zweiten Schenkels durch die echte Innenecke (senkrecht zu dB)
    const isAfter = (c: PtM): boolean => nearestSeg(c) >= k && dot(sub(c, b.P), dB) > 0.05;
    // Eckpunkte des Schenkels B: um −Δ um die Innenecke drehen (wie die Mittellinie in rectifyBends)
    const turn = (pts: PtM[]): PtM[] => pts.map((p) => round3(rot(p, b.P, -b.delta)));
    cores = cores.map((c) => (isAfter(centroid(c.rect)) ? { ...c, rect: turn(c.rect) } : c));
    // je Rechteck: ein Rechteck gehört zum Schenkel B, wenn sein Schwerpunkt dort liegt; Rechtecke im Gelenk bleiben (ein
    // L-Feld mit Bein neben dem Kern wird so nicht als Ganzes gedreht, nur weil sein Schwerpunkt jenseits des Gelenks liegt)
    fields = fields.map((f) => {
      const cs = f.rects.filter((r) => r.length).map(centroid);
      return cs.length && isAfter(centroid(cs)) ? { ...f, rects: f.rects.map(turn) } : f;
    });
    const Kr = lineX(K, b.dA, rot(cl[k + 1]!, b.P, -b.delta), b.dBrect);
    cl = cl.map((p, j) => (j < k ? p : j === k ? round3(Kr) : round3(rot(p, b.P, -b.delta))));
  }
  return { ...teilung, cores, fields };
}

export interface SkewCheck { ok: boolean; violations: string[]; /** größter Flächenverlust eines Raums (m²) und seine Bezeichnung */ worstRoomLoss: { m2: number; label: string } }

/**
 * Schwellen der Regelprüfung nach dem Zurückdrehen (aus dem Profil, `skewRulesOf` in index.ts) – dieselben Werte wie
 * B2-MINAREA (inkl. Toleranz), B2-MINWIDTH, law.window.ratio und das untere Typband (design.unit.defaultTarget).
 */
export interface SkewRules {
  /** Mindestfläche (m²) des Raumtyps nach B2-MINAREA (unter Toleranz: 0 = keine Anforderung) */
  roomMinArea(type: string): number;
  /** Mindestbreite (m) des Raumtyps nach B2-MINWIDTH (0 = keine) */
  roomMinWidth(type: string): number;
  /** Aufenthaltsraum (Fensterpflicht) */
  habitable(type: string): boolean;
  /** Fensterflächenanteil (law.window.ratio) */
  windowRatio: number;
  /** Untergrenze des Typbands der Wohnung (m²) */
  unitMinArea(unitType: string): number;
}

const feretWidth = (poly: readonly PtM[]): number => {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1e-6) continue;
    const n = { x: -(b.y - a.y) / l, y: (b.x - a.x) / l };
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of poly) {
      const d = p.x * n.x + p.y * n.y;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    best = Math.min(best, hi - lo);
  }
  return Number.isFinite(best) ? best : 0;
};
const distToPoly = (p: PtM, poly: readonly PtM[]): number => {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
};

/** Türen/Fenster behalten ihre Länge; Abweichungen bis 5 mm sind Rundung (mm-Raster beim Platzieren), kein Befund. */
const OPENING_TOL_M = 0.005;

/**
 * Regelsicherheit nach dem Zurückdrehen (Nutzer 12.11.2026): Räume und Wohnungen dürfen schrumpfen, müssen danach aber die
 * Schwellen des Regelwerks halten (nur geprüft, wenn der Raum/die Wohnung tatsächlich kleiner oder schmaler wurde und der
 * Mangel nicht schon vorher bestand): Raumfläche (B2-MINAREA), kleinste Breite (B2-MINWIDTH), Fensterflächenanteil der
 * Aufenthaltsräume, Untergrenze des Typbands der Wohnung. Türen und Fenster werden nicht kürzer (−5 mm Rundung); kein Kern darf von
 * einem Raum überlappt werden (> 0,05 m², Kernwand 25 cm). Ohne `rules` gilt die strenge Fassung: nichts wird kleiner.
 * `before` = rechtwinklige Fassung (platziert), `after` = zurückgedreht, jeweils eine Variante.
 */
export function checkSkewVariant(before: unknown, after: unknown, _bends: readonly SkewBend[], rules?: SkewRules): SkewCheck {
  type Room = { polygon: PtM[]; type?: string; label?: string; areaM2: number };
  type Unit = { polygon: PtM[]; unitType?: string; woflvM2: number; rooms: Room[] };
  type V = { units: Unit[]; doors: { a: PtM; b: PtM }[]; windows: { a: PtM; b: PtM; heightM: number }[]; cores?: Record<string, PtM[]>[] };
  const b = before as V;
  const a = after as V;
  const violations: string[] = [];
  const len = (s: { a: PtM; b: PtM }) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
  const worst = { m2: 0, label: '' };
  // Fenster → Raum (nächster Raumrand zum Fenstermittelpunkt, höchstens 0,5 m)
  const roomOfWindow = (v: V, w: { a: PtM; b: PtM }): { u: number; r: number } | null => {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    let best: { u: number; r: number } | null = null;
    let bd = 0.5;
    v.units.forEach((u, ui) => u.rooms.forEach((r, ri) => {
      const d = distToPoly(mid, r.polygon);
      if (d < bd) {
        bd = d;
        best = { u: ui, r: ri };
      }
    }));
    return best;
  };
  const winArea = (v: V, ui: number, ri: number): number =>
    v.windows.reduce((t, w) => {
      const o = roomOfWindow(v, w);
      return o && o.u === ui && o.r === ri ? t + len(w) * w.heightM : t;
    }, 0);
  b.units.forEach((bu, k) => {
    const au = a.units[k];
    if (!au) return;
    const ua = ringAreaM2(au.polygon) - ringAreaM2(bu.polygon);
    if (!rules) {
      if (ua < -0.01) violations.push(`Wohnung ${k + 1}: Fläche ${(-ua).toFixed(2)} m² kleiner`);
    } else if (au.woflvM2 < bu.woflvM2 - 0.005 && bu.unitType) {
      const min = rules.unitMinArea(bu.unitType);
      if (min > 0 && au.woflvM2 < min - 0.005 && bu.woflvM2 >= min - 0.005) violations.push(`Wohnung ${k + 1} (${bu.unitType}): ${au.woflvM2.toFixed(2)} m² unter der Untergrenze ${min.toFixed(2)} m²`);
    }
    bu.rooms.forEach((br, j) => {
      const ar = au.rooms[j];
      if (!ar) return;
      const aB = ringAreaM2(br.polygon);
      const aA = ringAreaM2(ar.polygon);
      const loss = aB - aA;
      if (loss > worst.m2) {
        worst.m2 = loss;
        worst.label = `Wohnung ${k + 1}, ${br.label ?? br.type ?? j + 1}`;
      }
      const name = `Wohnung ${k + 1}, ${br.label ?? br.type ?? j + 1}`;
      if (!rules) {
        if (loss > 0.01) violations.push(`${name}: Fläche ${loss.toFixed(2)} m² kleiner`);
        return;
      }
      const wB = feretWidth(br.polygon);
      const wA = feretWidth(ar.polygon);
      const shrunkA = loss > 1e-3;
      const shrunkW = wA < wB - 1e-3;
      const type = br.type ?? '';
      if (shrunkA) {
        const min = rules.roomMinArea(type);
        // Rundungstoleranz 0,5 % (Kernfang und Millimeterraster nach dem Zurückdrehen)
        if (min > 0 && aA + Math.max(0.005, 0.005 * min) < min && aB + 0.005 >= min) violations.push(`${name}: Fläche ${aA.toFixed(2)} m² unter der Mindestfläche ${min.toFixed(2)} m²`);
      }
      if (shrunkW) {
        const min = rules.roomMinWidth(type);
        // Rundungstoleranz 2,5 cm (Wandflucht nach dem Zurückdrehen)
        if (min > 0 && wA + 0.025 < min && wB + 0.01 >= min) violations.push(`${name}: Breite ${wA.toFixed(2)} m unter der Mindestbreite ${min.toFixed(2)} m`);
      }
      if ((shrunkA || shrunkW) && rules.habitable(type) && aA > 0) {
        const rB = aB > 0 ? winArea(b, k, j) / aB : 0;
        const rA = winArea(a, k, j) / aA;
        if (rA + 1e-9 < rules.windowRatio && rB + 1e-9 >= rules.windowRatio) violations.push(`${name}: Fensteranteil ${rA.toFixed(3)} unter ${rules.windowRatio.toFixed(3)}`);
      }
    });
  });
  for (const kind of ['doors', 'windows'] as const) {
    b[kind].forEach((o, i) => {
      const ao = a[kind][i];
      if (ao && len(ao) < len(o) - OPENING_TOL_M) violations.push(`${kind === 'doors' ? 'Tür' : 'Fenster'} ${i + 1}: ${(len(o) - len(ao)).toFixed(3)} m kürzer`);
    });
  }
  // Kerne bleiben unverformt (starr) und werden von keinem Raum überlappt
  const coreRings = (a.cores ?? []).flatMap((c) => Object.values(c).filter((x): x is PtM[] => Array.isArray(x) && x.length >= 3));
  a.units.forEach((u, k) => u.rooms.forEach((r) => {
    for (const ring of coreRings) {
      const ov = overlapAreaM2(r.polygon, ring);
      if (ov > 0.05) violations.push(`Wohnung ${k + 1}, ${r.label ?? r.type ?? ''}: überlappt einen Kern um ${ov.toFixed(2)} m²`);
    }
  }));
  return { ok: violations.length === 0, violations, worstRoomLoss: worst };
}

/** Überlappungsfläche zweier einfacher Polygone (m²) – Sutherland–Hodgman gegen das konvexe zweite, sonst über Raster */
function overlapAreaM2(p: readonly PtM[], q: readonly PtM[]): number {
  // Kerne sind Rechtecke (konvex); das Polygon p wird gegen jede Kante von q beschnitten
  let poly = [...p];
  const area2 = q.reduce((t, c, i) => t + (c.x * q[(i + 1) % q.length]!.y - q[(i + 1) % q.length]!.x * c.y), 0);
  const sg = area2 >= 0 ? 1 : -1;
  for (let i = 0; i < q.length && poly.length; i++) {
    const c = q[i]!;
    const d = q[(i + 1) % q.length]!;
    const side = (x: PtM) => sg * ((d.x - c.x) * (x.y - c.y) - (d.y - c.y) * (x.x - c.x));
    const out: PtM[] = [];
    for (let j = 0; j < poly.length; j++) {
      const u = poly[j]!;
      const v = poly[(j + 1) % poly.length]!;
      const su = side(u);
      const sv = side(v);
      if (su >= 0) out.push(u);
      if ((su > 0 && sv < 0) || (su < 0 && sv > 0)) {
        const t = su / (su - sv);
        out.push({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
      }
    }
    poly = out;
  }
  return poly.length >= 3 ? ringAreaM2(poly) : 0;
}
