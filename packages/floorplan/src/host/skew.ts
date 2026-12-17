/**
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
import { clipIntersection, polygonArea } from '@/geom';

/** größte Abweichung vom rechten Winkel, die über eine Trapezwohnung ausgeglichen wird (darüber: Ecke teilen) */
/** spitze Ecken bis 30° Abweichung (Innenwinkel ab 60°): Ecktreppenhaus statt Stoß (Nutzer 13.12.2026) */
export const MAX_SKEW_DEG = 30;
/**
 * Knotenmodul (Dok. 69 §10, Nutzer 21.11.2026: Gelenke wie Ecken, Kern im unbelichteten Gelenk; stumpfe Winkel über 100° belichten
 * besser): stumpfe Ecken bis 150° Innenwinkel werden ebenso rechtwinklig geplant und zurückgedreht – um die Außenecke (`knot`,
 * knot.ts): Fassaden bleiben, der Keil zur Innenecke vergrößert die Räume des Gelenks. Spitze Ecken bleiben bei MAX_SKEW_DEG.
 */
// Abgeschaltet (21.11.2026): das Zurückdrehen stumpfer Ecken über 12° verwirft alle Varianten (Prüfregeln WAND/TUER, Bad- und
// Dielenbreiten); bis zum Knotenmodul mit Kern im Keil (Dok. 69 §11) gilt wie bisher MAX_SKEW_DEG. Wieder einschalten: 60.
export const MAX_OBTUSE_SKEW_DEG = 12;
/** größte zulässige Abweichung für einen Knick mit dieser Drehung (Grad; < 90 = stumpfe Ecke) */
/** kürzester Arm (m) einer stumpfen Ecke des Knotenmoduls über das Eckquadrat hinaus, in der rechtwinkligen Fassung */
const KNOT_MIN_ARM = 3;
/** Knotenmodul ab dieser Abweichung einer stumpfen Ecke (Grad); darunter wie die leicht schiefen Ecken um die Innenecke */
export const KNOT_MIN_DEV_DEG = MAX_SKEW_DEG;
export const maxSkewFor = (turnDeg: number): number => (turnDeg < 90 ? MAX_OBTUSE_SKEW_DEG : MAX_SKEW_DEG);
/** wie oft die Lagenwahl ohne zu stark verlierende Ausgleichsräume neu gesucht wird */
const SKEW_RECUT = 4;
/**
 * kleinste Abweichung, ab der ausgeglichen wird (darunter gilt der Knick als rechtwinklig). Höchstens die Toleranz, mit der
 * blockToGenInput ein Segment achsparallel führt (min(|dx|,|dy|) ≤ 0,009 ≈ 0,52°): vorher (1°) fielen Ecken mit 0,52–1° Abweichung
 * durch beide Raster – schräger Umriss ohne Gelenk-Grundgerüst, Eckteilung nicht planbar (Staging 01.12.2026, Ecke 90,7°)
 */
export const MIN_SKEW_DEG = 0.5;
/** Breite des Übergangs, wenn keine Wohnung an der Gelenkgrenze gefunden wird (m) */
const DEFAULT_TRANSITION_M = 6;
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
  /** Drehpunkt rechtwinklig ↔ echt (gebäudelokale Meter): die echte Innenecke; beim Knotenmodul (`knot`) die Außenecke */
  P: PtM;
  /**
   * Knotenmodul (stumpfe Ecke über MAX_SKEW_DEG, Dok. 69 §10): Schenkel B dreht starr um die Außenecke `P`, die Außenfassaden bleiben.
   * `inner` = echte Innenecke, `innerRect` = Innenecke der rechtwinkligen Fassung (Ecke des Gelenks 2h × 2hB); das Zurückdrehen
   * (skewLegacy.ts knotMap) verteilt den Keil zwischen beiden auf die Räume des Gelenks.
   */
  knot?: { inner: PtM; innerRect: PtM };
  /** Profil-Eingaben des Plans (Land, Förderung, Modus, Überschreibungen): daraus kommen die Schwellen der Regelprüfung */
  profile?: Record<string, unknown>;
  /** Kerne fest wie im Geschoss darunter (Staffelgeschoss): siehe SkewOptions.coreExact */
  coreExact?: true;
  /** mit coreExact: Schwerpunkte der Treppen (rechtwinklige Fassung), die rectifyStaffel mit dem zweiten Schenkel gedreht hat */
  turnedCores?: PtM[];
  /**
   * Teilung mit Vorgabe des Nutzers (Teilung.user, händisch bearbeitete Wohnungsgrenzen): an spitzen Ecken zuerst das Bauteilmodell
   * (Stufe 4) statt der Stufen 1/2 (host/index.ts skewTry, Nutzer 11.12.2026)
   */
  userTeilung?: true;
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
    if (turnDeg < Math.min(45, 90 - MAX_OBTUSE_SKEW_DEG - 1e-6)) continue; // (nahezu) gerade – kein Eckknick (Gelenk der Engine)
    if (dev < MIN_SKEW_DEG) continue;
    if (dev > maxSkewFor(turnDeg) + 0.01) return null;
    const sgn = cross > 0 ? 1 : -1;
    const dBrect = { x: -sgn * dA.y, y: sgn * dA.x };
    const delta = Math.atan2(dBrect.x * dB.y - dBrect.y * dB.x, dot(dBrect, dB));
    const h = halfOf(k - 1);
    const hB = halfOf(k);
    const c = h * Math.tan(Math.abs(delta));
    // echte Innenecke: Schnitt der Innenlinien beider Schenkel (Innenseite = Drehsinn)
    const nA = { x: -sgn * dA.y, y: sgn * dA.x };
    const nB = { x: -sgn * dB.y, y: sgn * dB.x };
    const Pi = lineX({ x: K.x + nA.x * h, y: K.y + nA.y * h }, dA, { x: K.x + nB.x * hB, y: K.y + nB.y * hB }, dB);
    // Knotenmodul (stumpf über MAX_SKEW_DEG): Drehpunkt ist die echte Außenecke (Schnitt der Außenfassaden) – um die Innenecke gedreht
    // würde das Gelenk zum Drachenviereck mit tan(Drehung/2) der Fläche (bei 120° Innenwinkel 58 %), die Eckwohnung verlöre bis zur
    // Hälfte ihrer Fläche; um die Außenecke bleiben die Fassaden und der Keil vergrößert die Räume des Gelenks
    const knot = turnDeg < 90 && dev > KNOT_MIN_DEV_DEG;
    const P = knot ? lineX({ x: K.x - nA.x * h, y: K.y - nA.y * h }, dA, { x: K.x - nB.x * hB, y: K.y - nB.y * hB }, dB) : Pi;
    // Schenkel B (alle folgenden Punkte): um −Δ um P drehen; der Knickpunkt der rechtwinkligen Fassung liegt auf der Achse von A
    const qNext = rot(pts[k + 1]!, P, -delta);
    const Kr = lineX(K, dA, qNext, dBrect);
    // Knotenmodul: eine stumpfe Ecke über MAX_SKEW_DEG nur, wenn in der rechtwinkligen Fassung beide Arme mindestens KNOT_MIN_ARM über
    // das Eckquadrat hinausreichen (ein kurzes Reststück an einem flachen Knick fällt wie bisher beim Teilen weg). Gemessen in der
    // Fassung, nicht an der echten Mittellinie: die Engine kürzt die echten Schenkel stumpfer Ecken um den Zuschlag der Drehung
    // (segmentation.ts obtuseLegGrowth, bei 120° und 13 m Tiefe je 2,75 m)
    if (knot && (Math.hypot(Kr.x - pts[k - 1]!.x, Kr.y - pts[k - 1]!.y) < hB + KNOT_MIN_ARM || Math.hypot(qNext.x - Kr.x, qNext.y - Kr.y) < h + KNOT_MIN_ARM)) return null;
    for (let j = k + 1; j < pts.length; j++) pts[j] = round3(rot(pts[j]!, P, -delta));
    pts[k] = round3(Kr);
    // Innenecke der rechtwinkligen Fassung: eine halbe Tiefe von B vor dem Knick, eine halbe Tiefe von A zur Innenseite
    const knotData = knot ? { knot: { inner: round3(Pi), innerRect: round3({ x: Kr.x - dA.x * hB + dBrect.x * h, y: Kr.y - dA.y * hB + dBrect.y * h }) } } : {};
    raw.push({ index: k, K: { ...K }, dA, dBrect, delta, h, ...(Math.abs(hB - h) > 1e-9 ? { hB } : {}), c, P: round3(P), ...knotData });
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
  /**
   * Reserve eines Raums = Fläche / Mindestfläche (≥ TIGHT_RATIO: genug Reserve). Räume mit knapper Reserve und die (starren)
   * Kerne im Gelenk werden von der Scherung quer zur Fassade nicht gestaucht (Raum bleibt ein Parallelogramm gleicher Fläche);
   * die Stauchung liegt in den übrigen Bereichen. Die knappsten zuerst, solange mindestens MIN_FREE_W der Tiefe frei bleibt.
   * Ohne Angabe: gleichmäßig über die Tiefe.
   */
  reserve?: (type: string, areaM2: number) => number;
  /**
   * Meldung, wenn eine Variante nicht starr zurückgedreht werden kann (Dok. 53 E1: kein Schnitt der Lagenwahl ohne Keil in
   * Diele/Flur/Bad/WC/Abstell, Kern über beiden Schenkeln, Wand zwischen Räumen beider Lagen). Die Variante wird dann nicht
   * ausgeliefert (kein bilinearer oder schrittweiser Rückfall mehr).
   */
  onUnsafe?: (reason: string) => void;
  /**
   * Stufe der Lagenwahl (Koordinator 17.11.2026, „Plan schlägt Strenge“): 1 (Standard) = Nebenräume keilfrei (höchstens Vorsatzschale),
   * Aufenthaltsräume verlieren höchstens MAX_ROOM_LOSS; 2 = nur wenn Stufe 1 keine Lösung hat: der Keil darf in Diele oder Flur
   * (Trapez), Aufenthaltsräume bis zur Mindestfläche, Trapezkern bis 2 m. Bauteile bleiben in beiden Stufen starr.
   */
  stage?: 1 | 2;
  /**
   * Kerne fest wie im Geschoss darunter (Staffelgeschoss, Nutzer 17.12.2026: Treppen und Aufzüge in allen Geschossen exakt an derselben
   * Stelle): jeder Kern geht starr mit der Lage, die rectifyStaffel beim Geradestellen verwendet hat (Schwerpunkt der Treppe jenseits des
   * Knicks: Drehung um Δ, sonst unverändert) – ohne Verschiebung in die Innenecke und ohne Gelenkprofil. So ist das Zurückdrehen die
   * genaue Umkehrung des Geradestellens, und der Kern liegt exakt auf der Lage darunter.
   */
  coreExact?: boolean;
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
 *
 * Dok. 53 E1: Die Gelenkabbildung bleibt nur noch für Umriss, Wohnungs- und Erschließungsflächen. Räume gehen starr mit ihrer
 * Lage (kleinster Schnitt), Ausgleichsräume ergeben sich aus den Wänden; Wände, Türen (Blatt und Bogen), Fenster, Möbel und
 * Balkone gehen als Ganzes starr mit der Lage ihrer Wand bzw. Fassade (rigidVariant/rigidDrawing). Ohne starre Lösung meldet
 * skewDTO die Variante über `opts.onUnsafe`.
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
  const exactCores = !!(opts?.coreExact || bend.coreExact);
  const round = (p: PtM): PtM => ({ x: r3(p.x), y: r3(p.y) });
  /** Lage eines Kerns wie in rectifyStaffel: Schwerpunkt der Treppe jenseits des Knicks */
  const coreAfter = (pts: readonly PtM[]): boolean => {
    const c = { x: pts.reduce((t, q) => t + q.x, 0) / (pts.length || 1), y: pts.reduce((t, q) => t + q.y, 0) / (pts.length || 1) };
    if (bend.turnedCores) return bend.turnedCores.some((t) => Math.hypot(t.x - c.x, t.y - c.y) < 1.0);
    return segOf(c) >= bend.index && uOf(c) > 0.05;
  };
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
  type Frame = { c0: PtM; m0: PtM; theta: number; lo: PtM; hi: PtM; shifted?: boolean };
  const coreFrames: Frame[] = [];
  for (const v of (dto as { variants?: { cores?: Record<string, unknown>[] }[] }).variants ?? []) {
    for (const c of v.cores ?? []) {
      const pts = Object.values(c).filter(isPtList).flat();
      if (!pts.length) continue;
      const c0 = { x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length };
      const st = (c as { stair?: unknown }).stair;
      // Kerne fest wie darunter: Lage wie beim Geradestellen (rectifyStaffel), starr ohne Gelenkprofil
      const inB = exactCores ? coreAfter(isPtList(st) ? st : pts) : uOf(c0) > EPS && segOf(c0) >= bend.index;
      coreFrames.push({ c0, m0: exactCores ? (inB ? rot(c0, P, delta) : c0) : baseMap(c0), theta: inB ? delta : 0, lo: { x: Math.min(...pts.map((q) => q.x)) - 0.5, y: Math.min(...pts.map((q) => q.y)) - 0.5 }, hi: { x: Math.max(...pts.map((q) => q.x)) + 0.5, y: Math.max(...pts.map((q) => q.y)) + 0.5 } });
    }
  }
  const frameOf = (pts: readonly PtM[]): Frame | null => {
    for (const fr of coreFrames) if (pts.every((q) => q.x >= fr.lo.x && q.x <= fr.hi.x && q.y >= fr.lo.y && q.y <= fr.hi.y)) return fr;
    return null;
  };
  /** Kernwand: auch Wände, die über die Kernflächen hinausreichen (Schachtwand in der Innenecke, Kernwände bis 1,5 m jenseits von Treppe und Podest), gehen mit einem verschobenen Kern */
  const coreFrameOf = (pts: readonly PtM[]): Frame | null =>
    coreFrames.find((fr) => fr.shifted && pts.every((q) => q.x >= fr.lo.x - 1.5 && q.x <= fr.hi.x + 1.5 && q.y >= fr.lo.y - 1.5 && q.y <= fr.hi.y + 1.5)) ?? frameOf(pts);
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
  type JObj = { polys: PtM[][]; lo: PtM; hi: PtM; frame: 'A' | 'B' | 'X'; core: boolean; type: string; area: number; inJ: boolean; fac: boolean; pin: boolean; hard?: PtM[][]; land?: PtM[]; ref?: { u: number; r: number }; svc?: 'A' | 'B' };
  const ADJ = 0.45;
  const HABIT = new Set(['WOHNEN', 'WOHNKUECHE', 'ESSEN', 'SCHLAFEN', 'ZIMMER', 'KUECHE']);
  /** nehmen nie einen Keil auf (Dok. 53 E1); HWR ist Typ ABSTELL */
  const NEVER_X = new Set(['DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL']);
  const DIELE_FLUR = new Set(['DIELE', 'FLUR']);
  const STAGE2 = opts?.stage === 2;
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
  // Stufe 2 (Koordinator 17.11.2026): das Treppenhaus darf einen breiteren Keil nehmen, solange Lauf und Podest frei bleiben
  const TRAPEZ_MAX_M = STAGE2 ? 2.0 : 1.0;
  const TRAPEZ_KERN = false;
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
  const trapezOpens = (core: { polys: PtM[][]; hard?: PtM[][]; land?: PtM[] }, cf: 'A' | 'B', room: { polys: PtM[][] }, rf: 'A' | 'B'): boolean => {
    // Ecktreppenhäuser rechtwinklig (Nutzer 11.12.2026: „Alle Ecktreppenhäuser komplett rechtwinklig und einwandig zeichnen“): kein
    // Trapezkern mehr, der Kern geht starr mit seiner Lage, der Keil in die Räume
    if (!TRAPEZ_KERN) return false;
    const hard = (core.hard ?? core.polys).map((c) => c.map((q) => frameMap(cf, q)));
    const land = core.land ? core.land.map((q) => frameMap(cf, q)) : null;
    const others = core.polys.filter((c) => c !== core.land && !(core.hard ?? []).includes(c)).map((c) => c.map((q) => frameMap(cf, q)));
    const pts = nearPts(room, core);
    if (!pts.length) return true;
    for (const q of pts) {
      const m = frameMap(rf, q);
      if (hard.some((c) => insideDeep(m, c, 0.01)) || others.some((c) => insideDeep(m, c, 0.01))) return false;
      // Dok. 53 E1: der Raum geht starr mit seiner Lage – rückte er ins Podest, überlappte er den Kern (Regelprüfung); nur der sich
      // öffnende Keil wird Kern
      if (land && insideDeep(m, land, 0.02)) return false;
      // Keilbreite: Abstand zwischen der Lage mit dem Kern und der Lage mit dem Raum
      const k = frameMap(cf, q);
      if (Math.hypot(m.x - k.x, m.y - k.y) > TRAPEZ_MAX_M) return false;
    }
    return true;
  };
  const jointObjects = (v: { units?: { rooms?: { polygon: PtM[]; type?: string; areaM2?: number }[] }[]; cores?: Record<string, unknown>[]; walls?: unknown[] }): JObj[] | null => {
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
      if (exactCores) o.frame = coreAfter(isPtList(cc.stair) ? cc.stair : polys.flat()) ? 'B' : 'A';
      o.hard = [cc.stair, cc.lift].filter(isPtList);
      if (isPtList(cc.landing)) o.land = cc.landing;
      objs.push(o);
    }
    (v.units ?? []).forEach((u, ui) => (u.rooms ?? []).forEach((r, ri) => {
      if (r.polygon?.length >= 3) objs.push({ ...mk([r.polygon], false, r.type ?? '', r.areaM2 ?? 0), ref: { u: ui, r: ri } });
    }));
    if (!objs.some((o) => o.inJ)) return null;
    if (objs.some((o) => o.core && o.frame === 'X')) {
      unsafe('Kern über beiden Schenkeln');
      return null;
    }
    // Eignung als Ausgleichsraum (Kosten = Fläche / Eignung): Aufenthaltsräume an der Fassade zuerst, dann innen, übrige (z. B.
    // Kochnische) danach. Dok. 53 E1 (Nutzer 16.11.2026): Diele, Flur, Bad, WC und Abstellraum (auch HWR) nehmen keinen Keil auf –
    // der Keil geht bevorzugt ins Treppenhaus (Trapezkern, kostenlos im Schnitt), sonst in Aufenthaltsräume an der schiefen Fassade.
    // Nur wenn eine Kette solcher Nebenräume beide Schenkel verbindet (bei allen Ecklagen des Generators am Kern der Fall: Diele, WC,
    // Abstell, Bad rund um den Kern), liegt der Schnitt als letzte Wahl in einem Nebenraum (Eignung 0,02: ein Bad von 4,5 m² kostet
    // 225 – mehr als jeder Aufenthaltsraum); der Nebenraum bleibt dann rechtwinklig, der schmale Keil wird Vorsatzschale an seiner
    // Wand (serviceRect).
    const pref = (o: JObj): number => (o.core || !o.inJ || (o.ref && forbidX.has(`${o.ref.u}:${o.ref.r}`)) ? 0 : NEVER_X.has(o.type) ? (STAGE2 && DIELE_FLUR.has(o.type) ? 0.4 : 0.02) : HABIT.has(o.type) ? (o.fac ? 3 : 1.5) : 0.2);
    const adj: [number, number][] = [];
    for (let i = 0; i < objs.length; i++) for (let j = i + 1; j < objs.length; j++) if ((objs[i]!.inJ || objs[j]!.inJ) && objDist(objs[i]!, objs[j]!) < ADJ) adj.push([i, j]);
    // Dok. 53 Abschnitt 3.2: alle Räume an derselben (geraden) Wand gehen in dieselbe Lage, sofern sie nicht Ausgleichsraum sind –
    // auch wenn sie sich nicht gegenüberliegen (Wohnungstrennwand und die an sie stoßenden Räume beider Wohnungen); sonst bräuchte
    // die Wand einen Knick
    const seen = new Set(adj.map(([i, j]) => i * 100000 + j));
    for (const w of (v.walls ?? []).filter(isSegment)) {
      if (w.kind === 'core' || w.kind === 'shaft') continue;
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (len < 0.3) continue;
      const dir = { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len };
      const n = { x: -dir.y, y: dir.x };
      const off = w.thicknessM / 2 + 0.1;
      const on = new Set<number>();
      for (let s0 = 0.05; s0 < 1; s0 += 0.1) {
        for (const sg of [-1, 1]) {
          const q = { x: w.a.x + dir.x * len * s0 + n.x * off * sg, y: w.a.y + dir.y * len * s0 + n.y * off * sg };
          const k = objs.findIndex((o) => !o.core && q.x >= o.lo.x - 0.01 && q.x <= o.hi.x + 0.01 && q.y >= o.lo.y - 0.01 && q.y <= o.hi.y + 0.01 && o.polys.some((pl) => pl.length >= 3 && insidePoly(q, pl)));
          if (k >= 0) on.add(k);
        }
      }
      const ks = [...on].sort((a, b) => a - b);
      for (let a = 0; a < ks.length; a++) {
        for (let b = a + 1; b < ks.length; b++) {
          const i = ks[a]!;
          const j = ks[b]!;
          if (!(objs[i]!.inJ || objs[j]!.inJ) || seen.has(i * 100000 + j)) continue;
          seen.add(i * 100000 + j);
          adj.push([i, j]);
        }
      }
    }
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
      const r = cut(f);
      if (r && (!best || r.cost < best.cost - 1e-9)) best = r;
    }
    if (!best) {
      unsafe('keine starre Lagenwahl (Kette von Nebenräumen zwischen beiden Schenkeln)');
      return null;
    }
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
   * keiner Außenfassade des Gelenks oder kein starrer Raum innen auf der Trennwand.
   */
  const facadeSlide = (p: PtM): PtM | null => {
    if (!onlyJoint(p)) return null;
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
      const fr = frameOf([w.a, w.b]);
      if (fr && trapezPairs.size) return [{ ...w, a: map(w.a), b: map(w.b) }];
      if (fr) return [{ ...w, a: rigid(w.a, fr), b: rigid(w.b, fr) }];
    }
    const pts = densify([w.a, w.b], false);
    const out: unknown[] = [];
    for (let i = 0; i + 1 < pts.length; i++) out.push({ ...w, a: map(pts[i]!), b: map(pts[i + 1]!) });
    return out;
  };
  // ── Bauteile starr je Lage (Dok. 53 E1, Nutzer 16.11.2026) ────────────────────────────────────────────────────────────
  // „Wände … einfache Linien mit Mittelpfad und Wandstärke, die einfach gedreht werden an schiefen Ecken. Türen … mit dem Winkel
  // der Wand verdreht immer rechtwinklig in der Wand.“ Jede Wand, Öffnung, jedes Möbel und jeder Balkon geht als Ganzes mit einer
  // Lage (A: erster Schenkel unverändert, B: um Pi gedreht) – keine Punktabbildung, keine Knicke. Wände werden danach nur längs
  // ihrer Achse verlängert/gekürzt, bis sie die gedrehte Achse der Wand treffen, an die sie stoßen (Knoten neu gelöst).
  type Fr = 'A' | 'B';
  type Seg = { a: PtM; b: PtM; thicknessM: number; kind?: string };
  const ORIGIN = { x: 0, y: 0 };
  const T = (F: Fr, p: PtM): PtM => (F === 'B' ? rotP(p) : round(p));
  const Tdir = (F: Fr, d: PtM): PtM => (F === 'B' ? rot(d, ORIGIN, delta) : d);
  /**
   * Starre Abbildung eines Bauteils (Dok. 53 E1): Drehung seiner Lage (A: keine, B: Δ), verschoben so, dass sein Bezugspunkt c
   * dorthin kommt, wohin ihn die Gelenkabbildung bringt. So verteilt sich die Verschiebung zwischen den Lagen über das Gelenk
   * (wie bisher die Verzerrung), jedes Bauteil bleibt aber unverformt und behält die Richtung seiner Lage. Außerhalb des Gelenks
   * ist das genau die Drehung des Schenkels.
   */
  const anchored = (F: Fr, c: PtM): ((q: PtM) => PtM) => {
    const m = baseMap(c);
    const th = F === 'B' ? delta : 0;
    const cs = Math.cos(th);
    const sn = Math.sin(th);
    return (q) => round({ x: m.x + (q.x - c.x) * cs - (q.y - c.y) * sn, y: m.y + (q.x - c.x) * sn + (q.y - c.y) * cs });
  };
  /**
   * Abbildung eines Bauteils mit den Punkten pts (nur Stufe 2, sonst genau die Drehung seiner Lage): liegt es ganz im Gelenk,
   * schwimmt es mit der Gelenkabbildung (anchored) – der Versatz zwischen den Lagen verteilt sich über das Gelenk; reicht
   * es in einen Schenkel, ist es dort festgelegt und geht genau mit dessen Lage (Wand von der Fassade bis in den Schenkel, Kern in
   * der Innenecke).
   */
  const placeFor = (F: Fr, pts: readonly PtM[]): ((q: PtM) => PtM) =>
    STAGE2 && pts.every(inJointStrict) ? anchored(F, ctr(pts)) : (q: PtM) => T(F, q);
  /** Lage außerhalb des Gelenks (wie die Grundabbildung) */
  const legOf = (p: PtM): Fr => (uOf(p) > EPS && segOf(p) >= bend.index ? 'B' : 'A');
  const inJointStrict = (q: PtM) => uOf(q) <= EPS && uOf(q) >= -H2 - 0.3 && vOf(q) <= EPS && vOf(q) >= -H2v - 0.3;
  const ctr = (pts: readonly PtM[]): PtM => ({ x: pts.reduce((t, q) => t + q.x, 0) / pts.length, y: pts.reduce((t, q) => t + q.y, 0) / pts.length });
  const pip = (p: PtM, poly: readonly PtM[]): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[j]!;
      const b = poly[i]!;
      if ((b.y > p.y) !== (a.y > p.y) && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y || 1e-12) + b.x) inside = !inside;
    }
    return inside;
  };
  const objAt = (p: PtM): JObj | null => {
    for (const o of jobjs ?? []) {
      if (p.x < o.lo.x - 0.01 || p.x > o.hi.x + 0.01 || p.y < o.lo.y - 0.01 || p.y > o.hi.y + 0.01) continue;
      if (o.polys.some((q) => q.length >= 3 && pip(p, q))) return o;
    }
    return null;
  };
  const cross2 = (a: PtM, b: PtM) => a.x * b.y - a.y * b.x;
  const segDist = (p: PtM, a: PtM, b: PtM): number => {
    const d = sub(b, a);
    const l2 = dot(d, d) || 1;
    const t = Math.max(0, Math.min(1, dot(sub(p, a), d) / l2));
    return Math.hypot(p.x - a.x - d.x * t, p.y - a.y - d.y * t);
  };
  type WI = {
    w: Seg; dir: PtM; len: number; F: Fr; conflict: boolean; a1: PtM; b1: PtM; shiftA: number; shiftB: number; core: boolean;
    /** Anteil der Verschiebung aus dem Schließen der Knoten (Dok. 56 G3), für Zeichnungen, die nicht placeWallPts folgen (Kernwände) */
    closeA: number; closeB: number;
    slides: { o0: number; o1: number; s: number }[];
    /** starre Abbildung der Wand: Richtung ihrer Lage, Lage der Achse aus der Gelenkabbildung ihrer Mitte */
    pos: (q: PtM) => PtM;
    /** Richtung der abgebildeten Achse */
    d1: PtM;
  };
  const KIND_PRIO: Record<string, number> = { outer: 0, party: 1, core: 2 };
  const svcFrames = new Map<JObj, Fr>();
  /** Lage einer Wand: aus den Räumen beiderseits (starre Räume, Kerne); Außenwände im Gelenk nach ihrer Fassade */
    // Nebenräume (Bad, WC, Abstell) bleiben rechtwinklig in ihrem Möbelraster (Diele/Flur nehmen den Keil auf): ihre Wände gehen mit ihnen, den Keil nimmt
    // der Hauptraum daneben auf – sonst bliebe er als keilförmige Wand (Nutzer 12.12.2026: „Wohnungswände … sollten niemals ihre
    // Stärke dadurch ändern“; Prüfregel TRAPEZ lässt Nebenräume nicht schief werden)
  const svcWallFrame = (w: Seg, dir: PtM, len: number): Fr | null => {
    if (process.env['SKEW_SVC_WALLS'] === '0') return null;
    let sa = 0;
    let sb = 0;
    const n = { x: -dir.y, y: dir.x };
    const off = w.thicknessM / 2 + 0.1;
    for (const s0 of [0.08, 0.25, 0.5, 0.75, 0.92]) {
      for (const sg of [-1, 1]) {
        const o = objAt({ x: w.a.x + dir.x * len * s0 + n.x * off * sg, y: w.a.y + dir.y * len * s0 + n.y * off * sg });
        if (!o || o.core || !NEVER_X.has(o.type) || DIELE_FLUR.has(o.type) || !o.polys[0]) continue;
        let f = o.frame === 'X' ? svcFrames.get(o) : o.frame;
        if (!f) svcFrames.set(o, (f = serviceFrame(o.polys[0])));
        if (f === 'A') sa++;
        else sb++;
      }
    }
    return (sa || sb) && !(sa && sb) ? (sa ? 'A' : 'B') : null;
  };
  const wallFrame = (w: Seg, dir: PtM, len: number): { F: Fr; conflict: boolean } => {
    const mid = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    const near = [w.a, mid, w.b].some(inJointWide);
    const svc = w.kind === 'outer' || w.kind === 'core' || w.kind === 'shaft' ? null : svcWallFrame(w, dir, len);
    if (svc) return { F: svc, conflict: false };
    if (!near) return { F: legOf(mid), conflict: false };
    if (w.kind === 'outer') {
      if (!inJointStrict(mid)) return { F: legOf(mid), conflict: false };
      return { F: Math.abs(dot(dir, aDir)) > 0.7 ? 'A' : 'B', conflict: false };
    }
    if (w.kind === 'core' || w.kind === 'shaft') {
      const fr = coreFrameOf([w.a, w.b]);
      if (fr) return { F: fr.theta === 0 ? 'A' : 'B', conflict: false };
    }
    // Räume zählen vor Kernen: an einem Trapezkern geht die Wand mit dem Raum, der Keil zum Kern wird Kern
    let wa = 0;
    let wb = 0;
    let ca = 0;
    let cb = 0;
    const n = { x: -dir.y, y: dir.x };
    const off = w.thicknessM / 2 + 0.1;
    for (const s0 of [0.08, 0.25, 0.5, 0.75, 0.92]) {
      for (const sg of [-1, 1]) {
        const q = { x: w.a.x + dir.x * len * s0 + n.x * off * sg, y: w.a.y + dir.y * len * s0 + n.y * off * sg };
        const o = objAt(q);
        if (!o || o.frame === 'X') continue;
        if (o.core) {
          if (o.frame === 'A') ca++;
          else cb++;
        } else if (o.frame === 'A') wa++;
        else wb++;
      }
    }
    if (wa || wb) return { F: wa >= wb ? 'A' : 'B', conflict: wa > 0 && wb > 0 };
    if (ca || cb) return { F: ca >= cb ? 'A' : 'B', conflict: false };
    // nur Ausgleichsräume beiderseits: Lage am inneren Ende (wie facadeSlide), sonst am anderen Ende
    for (const e of [w.a, w.b]) {
      const f = frameAt(e);
      if (f) return { F: f, conflict: false };
    }
    return { F: legOf(mid), conflict: false };
  };
  /** größte Verlängerung/Kürzung einer Wand am Knoten: Fassade der Eckwohnung (2h · tan|Δ|) mit Reserve */
  const SHIFT_MAX = Math.max(1.5, 2 * Math.max(H2, H2v) * Math.tan(Math.abs(delta)) + 0.5);
  /** Wände der Variante mit Lage und neu gelösten Knoten */
  const solveWalls = (walls: readonly Seg[]): WI[] => {
    const wi: WI[] = walls.map((w) => {
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      const dir = len > 1e-9 ? { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len } : { x: 1, y: 0 };
      const { F, conflict } = wallFrame(w, dir, len);
      // Kernwände starr mit ihrem Kern; sonst Achse durch das Abbild der Wandmitte
      const fr = w.kind === 'core' || w.kind === 'shaft' ? coreFrameOf([w.a, w.b]) : null;
      const pos = fr ? (q: PtM) => rigid(q, fr) : placeFor(F, [w.a, w.b]);
      return { w, dir, len, F, conflict, a1: pos(w.a), b1: pos(w.b), shiftA: 0, shiftB: 0, closeA: 0, closeB: 0, core: w.kind === 'core', slides: [], pos, d1: Tdir(F, dir) };
    });
    /** Stöße: Ende `end` der Wand x trifft die Achse der Wand y */
    const joins: { x: WI; end: 'a' | 'b'; y: WI }[] = [];
    for (const x of wi) {
      if (x.len < 1e-6) continue;
      const d1 = x.d1;
      const p1 = x.pos(x.w.a);
      for (const end of ['a', 'b'] as const) {
        const e = x.w[end];
        let best: WI | null = null;
        let bk = Infinity;
        for (const y of wi) {
          if (y === x || y.len < 1e-6 || Math.abs(cross2(x.dir, y.dir)) < 0.3) continue;
          const tol = Math.max(x.w.thicknessM, y.w.thicknessM) / 2 + 0.05;
          const dd = segDist(e, y.w.a, y.w.b);
          if (dd > tol) continue;
          // Fassade an Fassade zuerst: das Ende einer Außenwand bleibt in der Ecke des Umrisses, auch wenn eine Kernwand in die Ecke läuft
          // (Kern eine halbe Kernwand vor der Innenkante, Nutzer 12.12.2026)
          const k = x.w.kind === 'outer' && y.w.kind === 'outer' ? -10 + dd : (KIND_PRIO[y.w.kind ?? ''] ?? 3) * 10 + dd;
          if (k < bk) { bk = k; best = y; }
        }
        if (!best) continue;
        // Abstand längs der Achse vom Wandende bis zur Achse der anstoßenden Wand: vorher (rechtwinklig) und nachher (gedreht)
        const along = (p: PtM, d: PtM, q: PtM, e2: PtM): number => {
          const den = cross2(d, e2);
          return Math.abs(den) < 1e-12 ? 0 : cross2(sub(q, p), e2) / den;
        };
        const t0 = along(x.w.a, x.dir, best.w.a, best.dir);
        const t1 = along(p1, d1, best.pos(best.w.a), best.d1);
        const sh = t1 - t0;
        if (Math.abs(sh) > SHIFT_MAX) continue;
        if (end === 'a') x.shiftA = sh;
        else x.shiftB = sh;
        joins.push({ x, end, y: best });
      }
    }
    // Knoten schließen (Dok. 56 G3): enden mehrere Wände am Ende einer Wand y (T-Stoß mit zwei fluchtenden Wänden verschiedener Lage,
    // z. B. Wand Wohnen/Diele in Lage B, Wand Wohnen/Bad in Lage A, quer dazu die Wand Bad/Diele), trifft jede ihre Achse auf der Achse
    // von y – aber nur eine im Endpunkt von y. Die übrigen Schnitte lagen bisher neben dem Ende (Lücke bis 15 cm, Loch im Modell).
    // y wird deshalb bis zum äußersten Schnitt verlängert (höchstens CLOSE_MAX; darüber bleibt der Knoten offen, das Modell gilt dann
    // als nicht verbunden, siehe rectifyModel).
    const CLOSE_MAX = 0.5;
    // zwei Durchgänge: eine verlängerte Wand kann selbst am Ende einer anderen stoßen
    for (let pass = 0; pass < 2; pass++) for (const { x, end, y } of joins) {
      // Fassadenwand nur durch eine Fassadenwand verlängern: eine Kernwand, die bis in die Fassadenwand reicht (Kern eine halbe Kernwand
      // vor der Innenkante), schob sonst die Ecke der Fassade über den Umriss hinaus (Nutzer 12.12.2026: „EG sieht gut aus, RG nicht“)
      if (y.w.kind === 'outer' && x.w.kind !== 'outer') continue;
      const e = x.w[end];
      const ye = Math.hypot(e.x - y.w.a.x, e.y - y.w.a.y) <= Math.hypot(e.x - y.w.b.x, e.y - y.w.b.y) ? 'a' : 'b';
      const tolE = Math.max(x.w.thicknessM, y.w.thicknessM) / 2 + 0.05;
      if (Math.hypot(e.x - y.w[ye].x, e.y - y.w[ye].y) > tolE) continue; // Ende von x liegt mitten auf y: T-Stoß, nichts zu verlängern
      const pa = x.pos(x.w.a);
      const p = end === 'a' ? { x: pa.x + x.d1.x * x.shiftA, y: pa.y + x.d1.y * x.shiftA } : (() => { const pb = x.pos(x.w.b); return { x: pb.x + x.d1.x * x.shiftB, y: pb.y + x.d1.y * x.shiftB }; })();
      // Lage des Schnitts längs der abgebildeten Achse von y (ab dem abgebildeten Anfang, ohne Verschiebung)
      const s = dot(sub(p, y.pos(y.w.a)), y.d1);
      if (ye === 'b') {
        const over = s - (y.len + y.shiftB);
        if (over > 1e-4 && over <= CLOSE_MAX) { y.shiftB += over; y.closeB += over; }
      } else {
        const over = y.shiftA - s;
        if (over > 1e-4 && over <= CLOSE_MAX) { y.shiftA -= over; y.closeA -= over; }
      }
    }
    for (const x of wi) {
      x.a1 = round({ x: x.a1.x + x.d1.x * x.shiftA, y: x.a1.y + x.d1.y * x.shiftA });
      x.b1 = round({ x: x.b1.x + x.d1.x * x.shiftB, y: x.b1.y + x.d1.y * x.shiftB });
    }
    return wi;
  };
  /** Wand, in deren Achse ein Element liegt (parallel, innerhalb der Wandstärke) */
  const ownerWall = (wi: readonly WI[], c: PtM, dir: PtM | null, extra = 0.03): WI | null => {
    let best: WI | null = null;
    let bd = Infinity;
    for (const x of wi) {
      if (x.len < 1e-6) continue;
      if (dir && Math.abs(cross2(dir, x.dir)) > 0.03) continue;
      const rel = sub(c, x.w.a);
      const al = dot(rel, x.dir);
      if (al < -x.w.thicknessM - 0.1 || al > x.len + x.w.thicknessM + 0.1) continue;
      const pd = Math.abs(cross2(x.dir, rel));
      if (pd > x.w.thicknessM / 2 + extra) continue;
      if (pd < bd) { bd = pd; best = x; }
    }
    return best;
  };
  const mainDir = (pts: readonly PtM[], closed: boolean): PtM | null => {
    let bl = 0;
    let bdir: PtM | null = null;
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l > bl) { bl = l; bdir = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; }
    }
    return bl > 1e-6 ? bdir : null;
  };
  /** Wandzeichnung starr mit ihrer Wand, an den Wandenden um die Verlängerung/Kürzung der Achse verschoben */
  const placeWallPts = (x: WI, pts: readonly PtM[]): PtM[] => {
    const d1 = x.d1;
    const thr = x.w.thicknessM / 2 + 0.2;
    // kurzes Stück ganz am Wandende (bis END_PIECE lang, z. B. Wandkopf in der Querwand): als Ganzes mit dem Ende – Punkt für Punkt
    // lag ein Punkt knapp vor der Grenze thr und blieb stehen, das Stück knickte (Nutzer 12.12.2026: Kern um eine halbe Kernwand an
    // der Fassade, Stufe 1 scheiterte an „wallInner knickt in der Zeichnung um 7,49°“)
    const END_PIECE = 0.6;
    const als = pts.map((q) => dot(sub(q, x.w.a), x.dir));
    const lo = Math.min(...als), hi = Math.max(...als);
    const whole = x.len >= 2 * thr && hi - lo <= END_PIECE ? (lo >= x.len - thr - END_PIECE && hi >= x.len - thr ? 'B' : hi <= thr + END_PIECE && lo <= thr ? 'A' : null) : null;
    return pts.map((q, i) => {
      const al = als[i]!;
      // an einer verschobenen Öffnung (Laibung): mit ihr; sonst an den Wandenden die Verlängerung/Kürzung der Achse
      const sl = x.slides.find((o) => Math.abs(al - o.o0) < 0.03 || Math.abs(al - o.o1) < 0.03);
      const sh = sl ? sl.s : whole === 'B' ? x.shiftB : whole === 'A' ? x.shiftA : x.len < 2 * thr ? (al < x.len / 2 ? x.shiftA : x.shiftB) : al <= thr ? x.shiftA : al >= x.len - thr ? x.shiftB : 0;
      const m = x.pos(q);
      return round({ x: m.x + d1.x * sh, y: m.y + d1.y * sh });
    });
  };
  const roomFrameAt = (c: PtM): Fr | null => {
    const o = objAt(c);
    return o && !o.core ? (o.frame !== 'X' ? o.frame : (o.svc ?? (NEVER_X.has(o.type) ? serviceFrame(o.polys[0]!) : null))) : null;
  };
  /** Lage eines Elements, das an keiner Wand hängt (Möbel): Lage seines Raums; im Ausgleichsraum die der nächsten Wand */
  const elementFrame = (wi: readonly WI[], pts: readonly PtM[]): Fr => {
    const c = ctr(pts);
    if (!pts.some(inJointWide)) return legOf(c);
    const f = roomFrameAt(c);
    if (f) return f;
    let best: WI | null = null;
    let bd = Infinity;
    for (const x of wi) {
      if (x.len < 1e-6 || x.core) continue;
      const d = segDist(c, x.w.a, x.w.b) - x.w.thicknessM / 2;
      if (d < bd) { bd = d; best = x; }
    }
    return best ? best.F : legOf(c);
  };
  /** Ausgleichsräume, die die Lagenwahl nicht mehr nehmen darf (Schlüssel Wohnung:Raum), und gesammelte Gründe der laufenden Wahl */
  let forbidX: ReadonlySet<string> = new Set();
  let reasons: string[] | null = null;
  const unsafe = (r: string): void => {
    if (reasons) reasons.push(r);
    else opts?.onUnsafe?.(r);
  };
  type Rig = { walls: WI[]; doorWall: (WI | null)[]; doors: Seg[]; doorSlide?: number[] };
  let rig: Rig | null = null;
  /** starre Abbildung der Bauteile einer Variante (Ergebnis ersetzt die Punktabbildung) */
  const rigidVariant = (v: Record<string, unknown>, out: Record<string, unknown>): void => {
    const walls = (Array.isArray(v['walls']) ? v['walls'] : []).filter(isSegment) as Seg[];
    const wi = solveWalls(walls);
    // Kernwände (Trapezkern) und Schachtwände dürfen zwischen beiden Lagen liegen; jede andere Wand hätte einen Keil
    // Kernwandlinie bleibt eine Linie (Nutzer 23.11.2026: „Kern sieht unten versetzt aus“): stoßen zwei Kernwandstücke in einer
    // Flucht aneinander (eine Wohnungstrennwand trifft die Kernwand) und liegen ihre Räume in verschiedenen Lagen, stünden die Stücke
    // nach dem Drehen versetzt (bis ≈ 0,25 m). Dann ist die Variante hier nicht starr lösbar – die nächste Stufe (Diele/Flur als
    // Trapez bzw. das Bauteilmodell) hält die Kernwand gerade.
    for (let i = 0; i < wi.length; i++) {
      const x = wi[i]!;
      if (!x.core || x.len < 1e-6) continue;
      for (let j = i + 1; j < wi.length; j++) {
        const y = wi[j]!;
        if (!y.core || y.len < 1e-6 || Math.abs(x.dir.x * y.dir.y - x.dir.y * y.dir.x) > 0.02) continue;
        for (const [pe, pi] of [[x.w.a, x.a1], [x.w.b, x.b1]] as const) {
          for (const [qe, qi] of [[y.w.a, y.a1], [y.w.b, y.b1]] as const) {
            if (Math.hypot(pe.x - qe.x, pe.y - qe.y) > 0.01) continue;
            const off = Math.hypot(pi.x - qi.x, pi.y - qi.y);
            if (off > 0.03) unsafe(`Kernwand versetzt (${off.toFixed(2)} m bei ${r3(pe.x)}/${r3(pe.y)})`);
          }
        }
      }
    }
    for (const x of wi) if (x.conflict && x.w.kind !== 'core' && x.w.kind !== 'shaft') unsafe(`Wand zwischen Räumen beider Lagen (${x.w.kind ?? ''}, ${x.len.toFixed(2)} m bei ${r3((x.w.a.x + x.w.b.x) / 2)}/${r3((x.w.a.y + x.w.b.y) / 2)})`);
    const doorsIn = (Array.isArray(v['doors']) ? v['doors'] : []) as Seg[];
    const openingWall = (o: { a: PtM; b: PtM }): WI | null => {
      const c = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
      return ownerWall(wi, c, mainDir([o.a, o.b], false), 0.06);
    };
    const doorWall = doorsIn.map(openingWall);
    rig = { walls: wi, doorWall, doors: doorsIn };
    // Wände: Achse starr, Knoten gelöst; Kernwände wie bisher (Trapezkern: Punktabbildung)
    if (Array.isArray(v['walls'])) {
      out['walls'] = (v['walls'] as unknown[]).flatMap((w) => {
        if (!isSegment(w)) return [walk(w)];
        const x = wi.find((y) => y.w === w);
        if (!x) return splitSegment(w);
        return [{ ...w, a: x.a1, b: x.b1 }];
      });
    }
    // Türen und Fenster: starr mit ihrer Wand (bleiben auf der Achse, Länge unverändert). Wird die Wand am Ende gekürzt (spitzes
    // Gelenk: die Fassade der Eckwohnung wird kürzer), gleitet eine Öffnung nahe dem Ende längs der Achse nach innen, bis sie den
    // früheren Abstand zum Wandende (höchstens OPENING_CLEAR, Laibung) wieder hat; passt sie nicht mehr, ist die Variante nicht starr
    // lösbar.
    const OPENING_CLEAR = 0.05;
    const slideOf = (x: WI, o: { a: PtM; b: PtM }): number => {
      const t0 = dot(sub(o.a, x.w.a), x.dir);
      const t1 = dot(sub(o.b, x.w.a), x.dir);
      const o0 = Math.min(t0, t1);
      const o1 = Math.max(t0, t1);
      if (!(x.shiftA > 1e-3) && !(x.shiftB < -1e-3)) return 0;
      const lb = Math.min(Math.max(0, o0), OPENING_CLEAR) + x.shiftA - o0;
      const ub = x.len + x.shiftB - o1 - Math.min(Math.max(0, x.len - o1), OPENING_CLEAR);
      if (lb > ub + 1e-6) {
        unsafe(`Öffnung passt nicht mehr in die gekürzte Wand (${x.w.kind ?? ''}, ${x.len.toFixed(2)} m, Öffnung ${o0.toFixed(2)}–${o1.toFixed(2)})`);
        return 0;
      }
      const sl = Math.max(0, lb) > 0 ? lb : Math.min(0, ub) < 0 ? ub : 0;
      if (Math.abs(sl) > 1e-4) x.slides.push({ o0, o1, s: sl });
      return sl;
    };
    const doorSlide = doorsIn.map((o, i) => (doorWall[i] && isPt(o.a) && isPt(o.b) ? slideOf(doorWall[i]!, o) : 0));
    rig.doorSlide = doorSlide;
    const moved = (x: WI, p: PtM, sl: number): PtM => {
      const m = x.pos(p);
      const d1 = x.d1;
      return round({ x: m.x + d1.x * sl, y: m.y + d1.y * sl });
    };
    for (const key of ['doors', 'windows'] as const) {
      const arr = v[key];
      if (!Array.isArray(arr)) continue;
      out[key] = arr.map((o: Record<string, unknown>, i) => {
        const x = key === 'doors' ? doorWall[i] : openingWall(o as unknown as Seg);
        if (!x || !isPt(o['a']) || !isPt(o['b'])) return (out[key] as unknown[])[i];
        const sl = key === 'doors' ? doorSlide[i]! : slideOf(x, o as unknown as Seg);
        return { ...o, a: moved(x, o['a'] as PtM, sl), b: moved(x, o['b'] as PtM, sl) };
      });
    }
    // Balkone/Loggien: starr mit der nächsten Außenwand (Fassade)
    const outerW = wi.filter((x) => x.w.kind === 'outer' && x.len > 1e-6);
    if (Array.isArray(v['units']) && Array.isArray(out['units'])) {
      (v['units'] as { freisitze?: { polygon: PtM[] }[] }[]).forEach((u, k) => {
        const ou = (out['units'] as { freisitze?: { polygon: PtM[] }[] }[])[k];
        if (!u.freisitze || !ou?.freisitze) return;
        ou.freisitze = u.freisitze.map((f, j) => {
          if (!isPtList(f.polygon)) return ou.freisitze![j]!;
          const c = ctr(f.polygon);
          let best: WI | null = null;
          let bd = Infinity;
          for (const x of outerW) {
            const d = segDist(c, x.w.a, x.w.b);
            if (d < bd) { bd = d; best = x; }
          }
          const F = !f.polygon.some(inJointWide) ? legOf(c) : best ? best.F : legOf(c);
          // mit der Öffnung (Balkontür) derselben Fassade verschoben
          let sl = 0;
          if (best && best.F === F) {
            const al = dot(sub(c, best.w.a), best.dir);
            const hit = best.slides.find((o) => al >= o.o0 - 1.5 && al <= o.o1 + 1.5);
            if (hit) sl = hit.s;
          }
          return { ...ou.freisitze![j]!, polygon: f.polygon.map((q) => (best && best.F === F ? moved(best, q, sl) : T(F, q))) };
        });
      });
    }
  };
  /**
   * Ecke eines Ausgleichsraums aus den Wänden (Dok. 53 Abschnitt 3: „Räume ergeben sich aus den Wänden“): die Ecke liegt auf den
   * Wandflächen zweier nicht paralleler Wände; jede Wand geht starr mit ihrer Lage, die neue Ecke ist der Schnitt der beiden
   * abgebildeten Wandflächen. null: keine zwei Wände an der Ecke.
   */
  const faceNode = (poly: readonly PtM[], k: number, wi: readonly WI[], room?: { F: Fr; at: (q: PtM) => PtM }): PtM | null => {
    const p = poly[k]!;
    /** Wand, auf deren Fläche die Raumkante von p zum Nachbarpunkt q liegt (parallel, 5 cm neben der Ecke geprüft) */
    const wallOfEdge = (q: PtM): WI | null => {
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 0.02) return null;
      const e = { x: (q.x - p.x) / L, y: (q.y - p.y) / L };
      const t = { x: p.x + e.x * Math.min(0.05, L / 2), y: p.y + e.y * Math.min(0.05, L / 2) };
      let best: WI | null = null;
      let bd = 0.03;
      for (const x of wi) {
        if (x.len < 1e-6 || Math.abs(cross2(e, x.dir)) > 0.02) continue;
        const rel = sub(t, x.w.a);
        const al = dot(rel, x.dir);
        const ht = x.w.thicknessM / 2;
        if (al < -ht - 0.05 || al > x.len + ht + 0.05) continue;
        const d = Math.abs(Math.abs(cross2(x.dir, rel)) - ht);
        if (d < bd) { bd = d; best = x; }
      }
      return best;
    };
    const prev = poly[(k - 1 + poly.length) % poly.length]!;
    const next = poly[(k + 1) % poly.length]!;
    const x = wallOfEdge(prev);
    const y = wallOfEdge(next);
    if (x && y && Math.abs(cross2(x.dir, y.dir)) >= 0.5) return round(lineX(x.pos(p), x.d1, y.pos(p), y.d1));
    // starrer Raum mit offener Kante (Nische, Übergang Diele–Flur): Wandfläche der einen Kante und die andere Kante in der Lage
    // des Raums durch das Abbild der Ecke (bleibt rechtwinklig)
    if (!room) return null;
    const w = x ?? y;
    if (!w) return room.at(p);
    const q = w === x ? next : prev;
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const e = Tdir(room.F, { x: (q.x - p.x) / L, y: (q.y - p.y) / L });
    if (Math.abs(cross2(e, w.d1)) < 0.5) return room.at(p);
    return round(lineX(w.pos(p), w.d1, room.at(p), e));
  };
  /** größte Breite des Keils, die ein Nebenraum als Vorsatzschale an seiner Wand aufnimmt (m); darüber: Variante verworfen */
  const SERVICE_WEDGE_MAX = 0.25;
  /** Lage eines Ausgleichs-Nebenraums: die seiner starren Nachbarn (Kantenlänge gewichtet) */
  const serviceFrame = (poly: readonly PtM[]): Fr => {
    let wa = 0;
    let wb = 0;
    const sgn = Math.sign(poly.reduce((t, p, i) => t + cross2(p, poly[(i + 1) % poly.length]!), 0)) || 1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l < 0.1) continue;
      // außen = rechts der Kante bei Gegenuhrzeigersinn
      const n = { x: ((b.y - a.y) / l) * sgn, y: (-(b.x - a.x) / l) * sgn };
      for (const t of [0.2, 0.5, 0.8]) {
        const q = { x: a.x + (b.x - a.x) * t + n.x * 0.3, y: a.y + (b.y - a.y) * t + n.y * 0.3 };
        const o = objAt(q);
        if (!o || o.frame === 'X') continue;
        if (o.frame === 'A') wa += l;
        else wb += l;
      }
    }
    return wa || wb ? (wa >= wb ? 'A' : 'B') : legOf(ctr(poly));
  };
  /**
   * Nebenraum als Ausgleichsraum (letzte Wahl der Lagenwahl): der abgebildete Raum wird in seiner Lage wieder rechtwinklig – jede
   * schräge Seite rückt parallel zu den Achsen der Lage nach innen, bis der Raum ganz im abgebildeten Umriss liegt. Der Rest (ein
   * schmaler Keil an der Wand zum Nachbarn der anderen Lage) wird als Wandfläche gezeichnet (Vorsatzschale). null: nicht möglich.
   */
  const serviceRect = (mapped: readonly PtM[], F: Fr): { poly: PtM[]; wedge: number } | null => {
    // Achsen der Lage: Richtung des zweiten Schenkels (rechtwinklige Fassung), in Lage B um Δ gedreht
    const th = (F === 'B' ? delta : 0) + Math.atan2(dBrect.y, dBrect.x);
    const loc = dedupeRing(mapped.map((p) => rot(p, ORIGIN, -th)));
    if (loc.length < 4) return null;
    const area2 = loc.reduce((t, p, i) => t + cross2(p, loc[(i + 1) % loc.length]!), 0);
    const ccw = area2 > 0;
    const n = loc.length;
    const cls = loc.map((p, i) => { const q = loc[(i + 1) % n]!; return Math.abs(q.x - p.x) >= Math.abs(q.y - p.y) ? 'H' : 'V'; });
    let start = cls.findIndex((c, i) => c !== cls[(i - 1 + n) % n]);
    if (start < 0) return null;
    type Side = { c: 'H' | 'V'; val: number; spread: number };
    const sides: Side[] = [];
    for (let k = 0; k < n; ) {
      const i0 = (start + k) % n;
      const c = cls[i0] as 'H' | 'V';
      const vs: PtM[] = [loc[i0]!];
      let dirSum = 0;
      while (k < n && cls[(start + k) % n] === c) {
        const i = (start + k) % n;
        const q = loc[(i + 1) % n]!;
        vs.push(q);
        dirSum += c === 'H' ? q.x - loc[i]!.x : q.y - loc[i]!.y;
        k++;
      }
      const coords = vs.map((p) => (c === 'H' ? p.y : p.x));
      // innen = links der Laufrichtung (Gegenuhrzeigersinn): H nach +x → innen +y; V nach +y → innen −x
      const inwardMax = c === 'H' ? (dirSum > 0) === ccw : (dirSum < 0) === ccw;
      sides.push({ c, val: inwardMax ? Math.max(...coords) : Math.min(...coords), spread: Math.max(...coords) - Math.min(...coords) });
    }
    if (sides.length < 4 || sides.length % 2) return null;
    const out: PtM[] = [];
    for (let i = 0; i < sides.length; i++) {
      const s0 = sides[i]!;
      const s1 = sides[(i + 1) % sides.length]!;
      if (s0.c === s1.c) return null;
      out.push(rot(s0.c === 'V' ? { x: s0.val, y: s1.val } : { x: s1.val, y: s0.val }, ORIGIN, th));
    }
    // erster Punkt = Ende der ersten Seite; Reihenfolge wie die Seiten
    return { poly: out.map(round), wedge: Math.max(...sides.map((x) => x.spread)) };
  };
  /** Zeichenelement starr (Wände, Fenster, Türen, Möbel); null: Punktabbildung wie bisher */
  const rigidDrawing = (o: { s?: unknown; k?: unknown; p: PtM[] }): PtM[] | null => {
    if (!rig) return null;
    const s = o.s as string;
    const closed = o.k === 'poly';
    if (s === 'wallInner' || s === 'wallParty' || s === 'wallOuter') {
      const x = ownerWall(rig.walls, ctr(o.p), mainDir(o.p, closed));
      return x && !x.core ? placeWallPts(x, o.p) : null;
    }
    if (s === 'window') {
      const c = ctr(o.p);
      const x = ownerWall(rig.walls, c, mainDir(o.p, closed), 0.06);
      if (!x) return null;
      const al = dot(sub(c, x.w.a), x.dir);
      const sl = x.slides.find((y) => al >= y.o0 - 0.05 && al <= y.o1 + 0.05)?.s ?? 0;
      const d1 = x.d1;
      return o.p.map((q) => { const m = x.pos(q); return round({ x: m.x + d1.x * sl, y: m.y + d1.y * sl }); });
    }
    if (s === 'door' || s === 'doorSwing') {
      // Tür: die Öffnung, an deren Laibung die Angel liegt (Elementpunkt oder Bogenmitte), sonst die nächste
      const cands = [...o.p];
      if (o.p.length >= 3) {
        const cc = circumcenter(o.p[0]!, o.p[Math.floor(o.p.length / 2)]!, o.p[o.p.length - 1]!);
        if (cc) cands.push(cc);
      }
      let bi = -1;
      let bd = 0.35;
      rig.doors.forEach((d, i) => {
        for (const q of cands) for (const e of [d.a, d.b]) {
          const dd = Math.hypot(q.x - e.x, q.y - e.y);
          if (dd < bd) { bd = dd; bi = i; }
        }
      });
      if (bi < 0) {
        const c = ctr(o.p);
        let bd2 = 1.2;
        rig.doors.forEach((d, i) => { const dd = segDist(c, d.a, d.b); if (dd < bd2) { bd2 = dd; bi = i; } });
      }
      const x = bi >= 0 ? rig.doorWall[bi] : null;
      if (!x) return null;
      const sl = rig.doorSlide?.[bi] ?? 0;
      const d1 = x.d1;
      return o.p.map((q) => { const m = x.pos(q); return round({ x: m.x + d1.x * sl, y: m.y + d1.y * sl }); });
    }
    if (s === 'furniture') {
      const F = elementFrame(rig.walls, o.p);
      // starr mit der nächsten Wand seiner Lage (Möbel stehen an der Wand), sonst mit seinem Bezugspunkt
      const c = ctr(o.p);
      let best: WI | null = null;
      let bd = 1.5;
      for (const x of rig.walls) {
        if (x.F !== F || x.len < 1e-6) continue;
        const d = segDist(c, x.w.a, x.w.b);
        if (d < bd) { bd = d; best = x; }
      }
      return o.p.map(best ? best.pos : placeFor(F, o.p));
    }
    return null;
  };
  /** eine Variante: starre Räume/Kerne im Gelenk bestimmen, Kernlagen danach setzen, Bauteile starr abbilden */
  const mapVariant = (v: Record<string, unknown>): { out: Record<string, unknown>; bad: string[] } => {
      const bad: string[] = [];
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
            // Kern im Gelenk: Drehung seiner Lage, Lage seines Schwerpunkts aus der Gelenkabbildung (wie die Wände, anchored)
            fr.m0 = STAGE2 && pts.every(inJointStrict) && !exactCores ? baseMap(c0) : o.frame === 'B' ? rot(c0, P, delta) : c0;
            fr.theta = o.frame === 'B' ? delta : 0;
          }
        }
        // Kernecke in die Innenecke der Fassade (Nutzer 12.12.2026: „Die Ecke des Kerns und Innenecke der Fassade treffen jetzt aber
        // immer noch nicht richtig aufeinander und verschneiden sich nur halb“): der rechtwinklige Kern lag an der Innenecke des
        // rechtwinkligen Plans; nach dem Zurückdrehen eines Schenkels liegt die Innenecke einige Zentimeter woanders. Die Ecke des ganzen
        // Kerns (Treppe, Podest, Aufzug), die der Innenecke am nächsten ist, rückt längs der Fassade seines Schenkels auf die
        // zurückgedrehte Fassade des anderen Schenkels; alle Teile des Kerns gehen mit.
        for (const F of exactCores ? [] : (['A', 'B'] as const)) {
          const objs = jobjs.filter((o) => o.core && o.inJ && o.frame === F && !(STAGE2 && o.polys.flat().every(inJointStrict)));
          if (!objs.length) continue;
          const pts = objs.flatMap((o) => o.polys.flat());
          const U = Math.max(...pts.map(uOf)), V = Math.max(...pts.map(vOf));
          const ck = { x: P.x + dBrect.x * U + aDir.x * V, y: P.y + dBrect.y * U + aDir.y * V };
          const dk = Math.hypot(ck.x - P.x, ck.y - P.y);
          if (dk < 0.05 || dk > 0.8) continue;
          const cr = rot(ck, P, delta);
          const X = F === 'B' ? lineX(cr, dBt, ck, aDir) : lineX(ck, aDir, cr, dBt);
          const from = F === 'B' ? cr : ck;
          const sh = { x: X.x - from.x, y: X.y - from.y };
          const sl = Math.hypot(sh.x, sh.y);
          if (sl >= 0.2 || sl < 1e-4) continue;
          // alle Teile dieses Kerns (auch Treppe und Podest außerhalb des Gelenks): Rahmen gleicher Lage, deren Fläche die des Kerns berührt
          const lo = { x: Math.min(...pts.map((z) => z.x)), y: Math.min(...pts.map((z) => z.y)) };
          const hi = { x: Math.max(...pts.map((z) => z.x)), y: Math.max(...pts.map((z) => z.y)) };
          const th = F === 'B' ? delta : 0;
          for (const fr of coreFrames) {
            if (fr.shifted || Math.abs(fr.theta - th) > 1e-9 || fr.lo.x > hi.x || fr.hi.x < lo.x || fr.lo.y > hi.y || fr.hi.y < lo.y) continue;
            fr.m0 = { x: fr.m0.x + sh.x, y: fr.m0.y + sh.y };
            fr.shifted = true;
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
      const prevRig = rig;
      rig = null;
      // die Zeichnung erst mit den starren Wänden (unten); ohne starre Lagenwahl Punkt für Punkt
      for (const [k, x] of Object.entries(v)) out[k] = k === 'drawing' && jobjs ? x : walk(x);
      if (jobjs) {
        rigidVariant(v as Record<string, unknown>, out);
        if (Array.isArray((v as { drawing?: unknown }).drawing)) out['drawing'] = walk((v as { drawing: unknown }).drawing);
        // Nebenräume als Ausgleichsraum: Möbel rechtwinklig in ihrer Lage, den Keil nimmt der Raum auf (keine keilförmige Wand)
        const units = out['units'] as { rooms: { polygon: PtM[] }[] }[] | undefined;
        for (const o of jobjs) {
          if (o.core || !o.ref || !rig) continue;
          const room = units?.[o.ref.u]?.rooms[o.ref.r];
          if (!room) continue;
          // starrer Raum: als Ganzes mit seiner Lage (auch an Ecken neben Räumen beider Lagen keine Gelenkabbildung)
          const wis = (rig as Rig).walls;
          if (o.frame !== 'X') {
            // nur die Wände seiner Lage: rechtwinklig; an einem Trapezkern der anderen Lage bleibt der Keil Kern
            const F = o.frame;
            // Ecken an allen anliegenden Wandflächen, auch denen der anderen Lage: den Keil nimmt der Raum auf, nicht eine keilförmige
            // Wand (Nutzer 12.12.2026: „Wohnungswände … sollten niemals ihre Stärke dadurch ändern“)
            const at = placeFor(F, o.polys[0]!);
            room.polygon = dropCollinear(o.polys[0]!.map((p, k, all) => faceNode(all, k, wis, { F, at }) ?? at(p)), true);
            continue;
          }
          // Ausgleichsraum: Ecken aus den starren Wänden (statt Gelenkabbildung je Punkt)
          room.polygon = dropCollinear(o.polys[0]!.map((p, k, all) => faceNode(all, k, wis) ?? map(p)), true);
          // Stufe 2: Diele/Flur nimmt den Keil als Trapez (Befund im Bericht); Bad/WC/Abstell bleiben rechtwinklig
          if (!NEVER_X.has(o.type) || (STAGE2 && DIELE_FLUR.has(o.type))) continue;
          const F = serviceFrame(o.polys[0]!);
          const sr = serviceRect(room.polygon, F);
          if (!sr || sr.wedge > SERVICE_WEDGE_MAX) {
            unsafe(`Keil im Nebenraum (${o.type}) ${sr ? `${sr.wedge.toFixed(2)} m breit` : 'nicht rechtwinklig lösbar'}`);
            bad.push(`${o.ref.u}:${o.ref.r}`);
            continue;
          }
          // Möbel rechtwinklig im Rechteck; den Keil nimmt der Raum selbst auf. Früher lag er als Wandfläche (Vorsatzschale) neben dem
          // Rechteck – eine keilförmige Wand (Nutzer 12.12.2026: „Wohnungswände … sollten niemals ihre Stärke dadurch ändern. Sie
          // sollten als einfache gerade Wand 12,5 cm dick neu gezeichnet werden“)
          o.svc = F;
        }
        // Ausgleichsräume, die zu viel verlieren: beim nächsten Schnitt nicht mehr Ausgleichsraum
        for (const o of jobjs) {
          if (o.core || o.frame !== 'X' || !o.ref) continue;
          const room = units?.[o.ref.u]?.rooms[o.ref.r];
          if (!room) continue;
          const a0 = ringAreaM2(o.polys[0]!);
          const a1 = ringAreaM2(room.polygon);
          const tooSmall = !!opts?.reserve && opts.reserve(o.type, (o.area * a1) / (a0 || 1)) < 1 && opts.reserve(o.type, o.area) >= 1;
          if ((!STAGE2 && HABIT.has(o.type) && a1 < a0 * (1 - MAX_ROOM_LOSS) - 0.005) || tooSmall) bad.push(`${o.ref.u}:${o.ref.r}`);
        }
      }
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
      rig = prevRig;
      return { out, bad };
  };
  const walk: Walk = (v) => {
    // übrige Punktlisten des DTO (Umriss, Raum-, Wohnungs-, Kern-, Schacht- und Erschließungspolygone, Zeichnungsflächen
    // k: 'poly'): ab drei Punkten geschlossene Polygone; offene Zeichnungslinien fängt der Objektfall weiter unten (k: 'line') ab
    if (isPtList(v)) return dropCollinear(densify(v, v.length > 2).map(map), v.length > 2);
    if (Array.isArray(v)) return v.flatMap((x) => (isSegment(x) ? splitSegment(x) : [walk(x)]));
    if (isPt(v)) return map(v);
    if (v && typeof v === 'object' && Array.isArray((v as { units?: unknown }).units) && Array.isArray((v as { cores?: unknown }).cores)) {
      // eine Variante: Lagenwahl (kleinster Schnitt), dann Bauteile starr. Verliert ein Ausgleichsraum dabei zu viel (Fläche über
      // MAX_ROOM_LOSS oder unter die Mindestfläche, Nebenraum mit zu breitem Keil), wird der Schnitt ohne ihn neu gesucht
      // (höchstens SKEW_RECUT Mal); erst dann gilt die Variante als nicht starr zurückdrehbar.
      const prevForbid = forbidX;
      const prevReasons = reasons;
      const forbid = new Set<string>();
      let res: { out: Record<string, unknown>; bad: string[] } | null = null;
      let rs: string[] = [];
      for (let it = 0; it <= SKEW_RECUT; it++) {
        forbidX = forbid;
        reasons = [];
        res = mapVariant(v as Record<string, unknown>);
        rs = reasons;
        const n0 = forbid.size;
        res.bad.forEach((k) => forbid.add(k));
        if (!res.bad.length || forbid.size === n0) break;
      }
      forbidX = prevForbid;
      reasons = prevReasons;
      for (const r of rs) unsafe(r);
      return res!.out;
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
      if ((o.s === 'core' || o.s === 'wallCore' || o.s === 'shaft') && isPtList(o.p)) {
        const fr = o.s === 'shaft' ? coreFrames.find((f) => f.shifted && (o.p as PtM[]).every((q) => q.x >= f.lo.x - 1.5 && q.x <= f.hi.x + 1.5 && q.y >= f.lo.y - 1.5 && q.y <= f.hi.y + 1.5)) ?? null : coreFrameOf(o.p);
        if (fr) {
          // Kernwand, deren Ende beim Schließen eines Knotens verlängert wurde (Dok. 56 G3): die Zeichnung mit ihr
          // Stück dieser Wand: alle Punkte im Wandkörper (auch kurze, fast quadratische Stücke am Wandende)
          const pts = o.p as PtM[];
          const x = o.s === 'wallCore' && rig
            ? ((rig as Rig).walls.find((y) => y.core && (y.closeA || y.closeB) && pts.every((q) => {
                const al = dot(sub(q, y.w.a), y.dir);
                return Math.abs(cross2(y.dir, sub(q, y.w.a))) <= y.w.thicknessM / 2 + 0.02 && al >= -y.w.thicknessM / 2 - 0.05 && al <= y.len + y.w.thicknessM / 2 + 0.05;
              })) ?? null)
            : null;
          // nur Punkte am bzw. jenseits des Wandendes (Kopf); die Fläche davor bleibt (Anschluss an die Querwand)
          const thr = 0.005;
          return {
            ...o,
            p: pts.map((q) => {
              // Trapezkern: Punkt für Punkt (Ecken an Räumen der anderen Lage gehen mit ihnen), sonst starr mit dem Kern
              const r = trapezPairs.size ? map(q) : rigid(q, fr);
              if (!x || !x.core || (!x.closeA && !x.closeB)) return r;
              const al = dot(sub(q, x.w.a), x.dir);
              const sh = al <= thr ? x.closeA : al >= x.len - thr ? x.closeB : 0;
              return sh ? round({ x: r.x + x.d1.x * sh, y: r.y + x.d1.y * sh }) : r;
            }),
          };
        }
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
      if (isPtList(o.p) && typeof o.s === 'string') {
        const rp = rigidDrawing(o as { s: string; k?: unknown; p: PtM[] });
        if (rp) return { ...o, p: rp };
      }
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
      // Wohnfläche: Summe der Flächenänderungen der Räume (die Räume sind exakt starr bzw. aus den Wänden gelöst; der
      // Wohnungsumriss folgt nur der Punktabbildung)
      let dWf = 0;
      u.rooms.forEach((r, j) => {
        const br = bu.rooms[j];
        if (!br) return;
        const fr = ringAreaM2(r.polygon) / (ringAreaM2(br.polygon) || 1);
        if (Math.abs(fr - 1) > 1e-4) r.areaM2 = Math.round(br.areaM2 * fr * 100) / 100;
        dWf += r.areaM2 - br.areaM2;
      });
      if (Math.abs(dWf) > 0.005) u.woflvM2 = Math.round((bu.woflvM2 + dWf) * 100) / 100;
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
    // Knotenmodul: das Gelenk wächst beim Zurückdrehen um die Außenecke, keine Reserve
    if (!b.P || b.knot) continue;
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

/** Punkt im Polygon (gerade/ungerade) */
function insidePoly(p: PtM, poly: readonly PtM[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if ((b.y > p.y) !== (a.y > p.y) && p.x < ((a.x - b.x) * (p.y - b.y)) / (a.y - b.y || 1e-12) + b.x) inside = !inside;
  }
  return inside;
}

/** Ring ohne doppelte Punkte (1 mm) und ohne Punkte auf geraden Kanten (0,5 mm) */
function dedupeRing(r: readonly PtM[]): PtM[] {
  let out: PtM[] = [];
  for (const p of r) if (!out.length || Math.hypot(out[out.length - 1]!.x - p.x, out[out.length - 1]!.y - p.y) > 1e-3) out.push(p);
  while (out.length > 1 && Math.hypot(out[0]!.x - out[out.length - 1]!.x, out[0]!.y - out[out.length - 1]!.y) <= 1e-3) out.pop();
  for (let changed = true; changed && out.length > 3; ) {
    changed = false;
    for (let i = 0; i < out.length && out.length > 3; i++) {
      const a = out[(i - 1 + out.length) % out.length]!;
      const p = out[i]!;
      const b = out[(i + 1) % out.length]!;
      const L = Math.hypot(b.x - a.x, b.y - a.y);
      if (L < 1e-9 || Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / L < 5e-4) {
        out = [...out.slice(0, i), ...out.slice(i + 1)];
        changed = true;
        break;
      }
    }
  }
  return out;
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
    if (!b.knot) cores = cores.map((c) => (isAfter(centroid(c.rect)) ? { ...c, rect: turn(c.rect) } : c));
    // je Rechteck: ein Rechteck gehört zum Schenkel B, wenn sein Schwerpunkt dort liegt; Rechtecke im Gelenk bleiben (ein
    // L-Feld mit Bein neben dem Kern wird so nicht als Ganzes gedreht, nur weil sein Schwerpunkt jenseits des Gelenks liegt)
    // Knotenmodul (stumpfe Ecke über MAX_SKEW_DEG, Dok. 69 §10): die Engine schreibt Kerne und Felder schon in der rechtwinkligen
    // Fassung (floorplan.ts layoutCorner, wideSkew) – nichts drehen
    const wide = !!b.knot;
    if (wide) {
      const Kw = lineX(K, b.dA, rot(cl[k + 1]!, b.P, -b.delta), b.dBrect);
      cl = cl.map((p, j) => (j < k ? p : j === k ? round3(Kw) : round3(rot(p, b.P, -b.delta))));
      continue;
    }
    // je Rechteck, nicht je Feld (Staging 01.12.2026, spitze Ecke 84°, AF3_c_corner): das 4-Zi-L der Engine hat neben seinem
    // Rechteck im zweiten Schenkel einen 1,3 m schmalen Streifen im Gelenk; als Ganzes gedreht lag der Streifen schräg über
    // der Nachbarwohnung, das Feld zerfiel in drei Rechtecke und kein Grundgerüst trug die Teilung
    fields = fields.map((f) => ({ ...f, rects: f.rects.map((r) => (r.length && isAfter(centroid(r)) ? turn(r) : r)) }));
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

/** größter Flächenverlust eines Raums beim Zurückdrehen (Anteil, Dok. 53 E1) */
export const MAX_ROOM_LOSS = 0.1;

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
export function checkSkewVariant(before: unknown, after: unknown, _bends: readonly SkewBend[], rules?: SkewRules, maxRoomLoss = MAX_ROOM_LOSS): SkewCheck {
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
      // Dok. 53 E1 (Nebenbefund Mickten B0 k1: Wohnküche 34,6 → 22,4 m²): ein Aufenthaltsraum verliert höchstens MAX_ROOM_LOSS
      if ((rules.habitable(type) || type === 'KUECHE') && aB > 0 && loss > maxRoomLoss * aB + 0.005) violations.push(`${name}: Fläche ${aA.toFixed(2)} statt ${aB.toFixed(2)} m² (mehr als ${Math.round(maxRoomLoss * 100)} % kleiner)`);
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

/**
 * Staffelgeschoss an einer schiefen Ecke (Nutzer 17.12.2026: „nur schematische Grundrisse, die nicht korrekt an die Eckgeometrie
 * angepasst wurden“): Umriss, Kerne, Kernlagen und Schächte von unten in dieselbe rechtwinklige Fassung wie das Regelgeschoss
 * (rectifyBends/rectifyTeilung). Kerne, Treppen und Schächte drehen starr mit ihrem Schenkel (Lage wie unten); jede Kante des Umrisses
 * dreht mit ihrem Schenkel, die Ecken entstehen neu als Schnitt der Nachbarkanten – so wird die Gehrung zur rechtwinkligen Ecke.
 */
export function rectifyStaffel(block: BlockGeometry, bends: readonly SkewBend[]): (Pick<BlockGeometry, 'staffel' | 'fixedCoreLayouts' | 'fixedShafts'> & { turnedCores: PtM[][] }) | null {
  if (!block.staffel?.outline || bends.some((b) => b.knot)) return null;
  let cl = block.centerline.map((p) => ({ ...p }));
  let ring = block.staffel.outline.map((p) => ({ ...p }));
  let cores = block.staffel.cores.map((c) => c.map((p) => ({ ...p })));
  let layouts = (block.fixedCoreLayouts ?? []).map((c) => ({ stair: c.stair.map((p) => ({ ...p })), ...(c.lift ? { lift: c.lift.map((p) => ({ ...p })) } : {}) }));
  let shafts = (block.fixedShafts ?? []).map((r) => r.map((p) => ({ ...p })));
  /** je Knick: Schwerpunkte der Treppen (rechtwinklige Fassung), die mit dem zweiten Schenkel gedreht wurden */
  const turned: PtM[][] = [];
  const centroid = (pts: readonly PtM[]): PtM => ({ x: pts.reduce((t, p) => t + p.x, 0) / (pts.length || 1), y: pts.reduce((t, p) => t + p.y, 0) / (pts.length || 1) });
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
    const isAfter = (c: PtM): boolean => nearestSeg(c) >= k && dot(sub(c, b.P), dB) > 0.05;
    const turnP = (p: PtM): PtM => rot(p, b.P, -b.delta);
    const turnIf = (pts: PtM[]): PtM[] => (isAfter(centroid(pts)) ? pts.map((p) => round3(turnP(p))) : pts);
    cores = cores.map(turnIf);
    // Treppe von unten: ihre Lage folgt der Ausrichtung (Kanten parallel zum zweiten Schenkel = mit ihm gedreht), nicht dem
    // Schwerpunkt – ein Kern im Gelenk liegt sonst um Δ verdreht im rechtwinkligen Plan (Neustadt 17.12.2026: 6° gegen die Treppe darunter)
    const turnedLayout = (c: { stair: PtM[] }): boolean => {
      const st = c.stair;
      let e = { x: 0, y: 0 };
      for (let i = 0; i < st.length; i++) {
        const d = sub(st[(i + 1) % st.length]!, st[i]!);
        if (Math.hypot(d.x, d.y) > Math.hypot(e.x, e.y)) e = d;
      }
      const off = (u: PtM): number => {
        const a = Math.abs(Math.atan2(e.x * u.y - e.y * u.x, e.x * u.x + e.y * u.y)) % (Math.PI / 2);
        return Math.min(a, Math.PI / 2 - a);
      };
      const oA = off(b.dA);
      const oB = off(dB);
      return Math.abs(oA - oB) < 1e-3 ? isAfter(centroid(st)) : oB < oA;
    };
    const turnedHere: PtM[] = [];
    layouts = layouts.map((c) => {
      if (!turnedLayout(c)) return c;
      const t = { stair: c.stair.map((p) => round3(turnP(p))), ...(c.lift ? { lift: c.lift.map((p) => round3(turnP(p))) } : {}) };
      turnedHere.push(centroid(t.stair));
      return t;
    });
    turned.push(turnedHere);
    shafts = shafts.map(turnIf);
    // Umriss: Kante mit ihrem Schenkel drehen (Mitte jenseits des Gelenks), Ecken als Schnitt der Nachbarkanten
    const n = ring.length;
    const edges = ring.map((p, i) => {
      const q = ring[(i + 1) % n]!;
      // Schenkel der Kante: weiter in Richtung B als zurück in Richtung A (Kanten an der Gehrung liegen von beiden Mittellinien
      // gleich weit entfernt – der nächste Abschnitt entschied dort zufällig)
      const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const after = dot(sub(m, K), dB) > -dot(sub(m, K), b.dA);
      const a = after ? turnP(p) : p;
      const c = after ? turnP(q) : q;
      return { a, d: unit(sub(c, a)) };
    });
    ring = ring.map((_, i) => {
      const e0 = edges[(i - 1 + n) % n]!;
      const e1 = edges[i]!;
      // (fast) parallel: Anfang der Kante
      return Math.abs(e0.d.x * e1.d.y - e0.d.y * e1.d.x) < 1e-6 ? round3(e1.a) : round3(lineX(e0.a, e0.d, e1.a, e1.d));
    });
    const Kr = lineX(K, b.dA, rot(cl[k + 1]!, b.P, -b.delta), b.dBrect);
    cl = cl.map((p, j) => (j < k ? p : j === k ? round3(Kr) : round3(rot(p, b.P, -b.delta))));
  }
  return {
    staffel: { ...block.staffel, outline: ring, cores, rectified: true },
    ...(block.fixedCoreLayouts ? { fixedCoreLayouts: layouts } : {}),
    ...(block.fixedShafts ? { fixedShafts: shafts } : {}),
    turnedCores: turned,
  };
}
