/**
 * Händische Wohnungsteilung (Nutzer 03.12.2026: „in der schematischen 2D-Grundrissansicht die Wohnungsteilung bearbeitbar machen –
 * Kanten und Eckpunkte verschieben, Wohnungen ergänzen“). Ergänzt die Grenzverschiebung aus dem Grundriss-Editor (userTeilung.ts,
 * Dok. 52 E5) um Teilen, Zusammenlegen und Typ setzen – und darum, dass 3D und Kennzahlen der Teilung folgen:
 *
 * - Die Teilung (Kerne + Felder aus achsparallelen Kacheln, gebäude-lokale Meter) bleibt das Datenmodell. Bearbeitete Felder tragen
 *   `Teilung.user`; der Grundrissdienst plant aus ihnen wie aus jeder Teilung (anchoredDivision), damit bleiben Grundrisse und
 *   Raumaufteilung möglich.
 * - `applyTeilungVolumes` baut die Wohnungsvolumen eines Abschnitts aus den Feldern der Teilung (je Wohngeschoss ein Prisma je Feld)
 *   über adoptFloorplan. Die Engine ruft es nach jeder Neuberechnung mit übernommener Vorgabe auf (regenerateBuilding), die App nach
 *   jeder Bearbeitung – 3D, Wohnungszahl, Mix, NUF und Sonnenstunden je Wohnung zeigen so die händische Teilung, auch nach dem Neuladen.
 */
import polygonClipping from 'polygon-clipping';
import type { Teilung, TeilungField, TeilungPt } from './floorplan.js';
import type { Building, DetailedDetailing } from './types.js';
import { UNIT_SIZES, UNIT_TYPES, type UnitType } from './typologies.js';
import { adoptFloorplan } from './adoptFloorplan.js';
import { bottomTriangles, boundaryRings } from './basement.js';

const EPS = 1e-6;
const round = (v: number): number => Math.round(v * 10000) / 10000;

function signedArea(p: readonly TeilungPt[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i]!;
    const r = p[(i + 1) % p.length]!;
    a += q.x * r.y - r.x * q.y;
  }
  return a / 2;
}

/** Bruttofläche eines Felds (Summe seiner Kacheln), m² */
export function fieldArea(f: Pick<TeilungField, 'rects'>): number {
  return f.rects.reduce((s, r) => s + Math.abs(signedArea(r)), 0);
}

/** Umriss eines Felds: Vereinigung seiner Kacheln (größte Fläche, gegen den Uhrzeigersinn); null ohne Fläche */
export function fieldOutline(f: Pick<TeilungField, 'rects'>): TeilungPt[] | null {
  const rings = f.rects.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > EPS);
  if (!rings.length) return null;
  const toGeom = (r: readonly TeilungPt[]) => [[...r, r[0]!].map((p) => [p.x, p.y] as [number, number])];
  let res: ReturnType<typeof polygonClipping.union>;
  try {
    const [first, ...rest] = rings.map(toGeom);
    res = polygonClipping.union(first!, ...rest);
  } catch {
    const big = [...rings].sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0]!;
    return signedArea(big) < 0 ? [...big].reverse() : [...big];
  }
  const polys = res.map((p) => p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
  const best = polys.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0];
  if (!best || best.length < 3) return null;
  return signedArea(best) < 0 ? best.reverse() : best;
}

/** Wohnungstyp zur Wohnfläche (m²): der Typ, in dessen Spanne sie liegt, sonst der mit der nächsten Nenngröße */
export function unitTypeForArea(nia: number): UnitType {
  const inside = UNIT_TYPES.filter((t) => nia >= UNIT_SIZES[t].min - EPS && nia <= UNIT_SIZES[t].max + EPS);
  if (inside.length) return inside.reduce((a, b) => (Math.abs(UNIT_SIZES[b].nominal - nia) < Math.abs(UNIT_SIZES[a].nominal - nia) ? b : a));
  return UNIT_TYPES.reduce((a, b) => (Math.abs(UNIT_SIZES[b].nominal - nia) < Math.abs(UNIT_SIZES[a].nominal - nia) ? b : a));
}

/** Felder als Vorgabe des Nutzers markieren: Machbarkeit (fit) der geänderten Felder und Ersatzteilungen (alt) entfallen */
export function markUserFields(t0: Teilung, ids: readonly string[]): Teilung {
  const t = tidyTeilungFields(t0);
  const changed = new Set(ids);
  const { alt: _alt, ...rest } = t as Teilung & { alt?: unknown };
  void _alt;
  const known = new Set(t.fields.map((f) => f.id));
  return {
    ...(rest as Teilung),
    fields: t.fields.map((f) => {
      if (!changed.has(f.id)) return f;
      const { fit: _fit, ...g } = f;
      void _fit;
      return g;
    }),
    user: { source: 'plan-edit', fields: [...new Set([...(t.user?.fields ?? []), ...ids])].filter((id) => known.has(id)) },
  };
}

// ---- Kacheln in einem Rahmen (u längs, n quer) ---------------------------------------------------------------------

interface Frame { o: TeilungPt; u: TeilungPt; n: TeilungPt }
interface LRect { t0: number; t1: number; o0: number; o1: number }
const along = (f: Frame, p: TeilungPt) => (p.x - f.o.x) * f.u.x + (p.y - f.o.y) * f.u.y;
const across = (f: Frame, p: TeilungPt) => (p.x - f.o.x) * f.n.x + (p.y - f.o.y) * f.n.y;
/** Kachel als Rechteck im Rahmen; null, wenn sie darin nicht achsparallel ist */
function rectIn(f: Frame, ring: readonly TeilungPt[]): LRect | null {
  if (ring.length !== 4) return null;
  const ts = ring.map((p) => along(f, p));
  const os = ring.map((p) => across(f, p));
  const r = { t0: Math.min(...ts), t1: Math.max(...ts), o0: Math.min(...os), o1: Math.max(...os) };
  const ok = ring.every((_, i) => (Math.abs(ts[i]! - r.t0) < 0.01 || Math.abs(ts[i]! - r.t1) < 0.01) && (Math.abs(os[i]! - r.o0) < 0.01 || Math.abs(os[i]! - r.o1) < 0.01));
  return ok ? r : null;
}
function ringIn(f: Frame, r: LRect, ccw: boolean): TeilungPt[] {
  const P = (t: number, o: number): TeilungPt => ({ x: round(f.o.x + f.u.x * t + f.n.x * o), y: round(f.o.y + f.u.y * t + f.n.y * o) });
  const ring = [P(r.t0, r.o0), P(r.t1, r.o0), P(r.t1, r.o1), P(r.t0, r.o1)];
  return signedArea(ring) > 0 === ccw ? ring : ring.reverse();
}

/** Rahmen einer Kachel: u = die Kante, die am ehesten zu `dir` parallel liegt */
function frameOf(ring: readonly TeilungPt[], dir: TeilungPt): Frame | null {
  if (ring.length !== 4) return null;
  let best: { u: TeilungPt; score: number } | null = null;
  for (let i = 0; i < 2; i++) {
    const a = ring[i]!;
    const b = ring[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < EPS) continue;
    let u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    if (u.x * dir.x + u.y * dir.y < 0) u = { x: -u.x, y: -u.y };
    const score = Math.abs(u.x * dir.x + u.y * dir.y);
    if (!best || score > best.score) best = { u, score };
  }
  if (!best) return null;
  return { o: ring[0]!, u: best.u, n: { x: -best.u.y, y: best.u.x } };
}

// ---- Hals einer L-Wohnung -----------------------------------------------------------------------------------------

/**
 * Kleinster Hals einer L-Wohnung (m): gemeinsame Kante ihrer Kacheln (Nutzer 11.12.2026: „eine Wohnung wurde im schematischen
 * Grundriss erzeugt, die nicht generiert werden konnte – ich musste erst die Grenze verschieben, damit der schmale Schenkel des
 * 3-Zimmer-L-Winkels so breit war, dass er planbar war“). Gemessen mit dem Grundrissgenerator an Riegeln mit L-Wohnung um den Kern
 * (Schenkel 6,35 m tief an der Fassade, nur über seine Breite angebunden): 3-Zi (2-bed) plant ab 3,25 m, nicht mehr bei 3,0 bzw.
 * 3,125 m; 2-Zi (1-bed) ab 3,0 m, nicht mehr bei 2,75 m. Ein Streifen, der längs seiner langen Seite anliegt (84°-Ecke: 1,5–2,4 m
 * breit unter dem Kern), hat einen langen Hals und plant.
 */
export function legNeckMin(unitType: string): number {
  return unitType === 'Studio' || unitType === '1-bed' ? 3.0 : 3.25;
}

const realRects = (f: Pick<TeilungField, 'rects'>): TeilungPt[][] => f.rects.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > 0.01);

/** Anbindung einer Kachel: Länge ihrer Kanten an den übrigen Kacheln desselben Felds (m) */
function attachment(rs: readonly TeilungPt[][], i: number): number {
  return sharedEdgeLength({ rects: [rs[i]!] }, { rects: rs.filter((_, j) => j !== i) });
}

/**
 * Hals eines Felds: kleinste Anbindung einer seiner Kacheln an die übrigen (m); Infinity bei einer Kachel. Kacheln ohne gemeinsame
 * Kante (Streifen zwischen zwei Kacheln im Eckabschnitt) zählen nicht.
 */
export function fieldNeck(f: Pick<TeilungField, 'rects'>): number {
  const rs = realRects(f);
  if (rs.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 0; i < rs.length; i++) {
    const a = attachment(rs, i);
    if (a > 0.05) min = Math.min(min, a);
  }
  return min;
}

/** Felder, deren Hals die Bearbeitung unter die Mindestbreite gebracht hat (vorher breiter; neue Felder messen am Ursprungsfeld) */
export function narrowedNecks(before: Teilung, after: Teilung, origin: Readonly<Record<string, string>> = {}): string[] {
  const prev = new Map(before.fields.map((f) => [f.id, fieldNeck(f)]));
  return after.fields
    .filter((f) => {
      const n = fieldNeck(f);
      if (n >= legNeckMin(f.unitType) - 1e-6) return false;
      const b = prev.get(f.id) ?? prev.get(origin[f.id] ?? '') ?? Infinity;
      return n < b - 0.01;
    })
    .map((f) => f.id);
}

/**
 * Bearbeitung so begrenzen, dass jede L-Wohnung planbar bleibt (Hals ≥ legNeckMin): wird ein Hals schmaler, nimmt die Bearbeitung
 * sich so weit zurück, dass er genau reicht (`rerun(s)`: dieselbe Bearbeitung mit dem Anteil s ∈ (0, 1) des Versatzes, auf Zentimeter
 * gerundet) – die Grenze bleibt an der Mindestbreite stehen, bis der Schenkel ganz überstrichen ist (dann ist die Wohnung ein Rechteck,
 * sweepTeilungBoundary). Den Schenkel stattdessen früher an den Nachbarn zu geben, hilft nicht: im Riegel 60 × 20 m plant der Rest
 * (2-Zi 9,5 × 5,5 m am Kern) dann ebenfalls nicht. null: nicht planbar zu halten.
 */
export function keepLegsPlanable<R extends { teilung: Teilung; moved: string[] }>(before: Teilung, res: R, rerun: (s: number) => R | null, origin: Readonly<Record<string, string>> = {}): R | null {
  if (!narrowedNecks(before, res.teilung, origin).length) return res;
  let lo = 0, hi = 1;
  let best: R | null = null;
  for (let k = 0; k < 18; k++) {
    const mid = (lo + hi) / 2;
    const r = rerun(mid);
    if (r && r.moved.length && !narrowedNecks(before, r.teilung, origin).length) {
      lo = mid;
      best = r;
    } else hi = mid;
  }
  return best;
}

export type HandTeilungError = 'not-found' | 'too-small' | 'not-adjacent' | 'not-rectangular' | 'split';
export interface HandTeilungResult {
  teilung: Teilung;
  /** neue bzw. geänderte Felder */
  fields: string[];
}

/**
 * Wohnung teilen (Wohnung ergänzen): das Feld wird quer zu `dir` (Richtung des Abschnitts, längs der Fassade) an der Stelle `ratio`
 * seiner Länge geschnitten – beide Teile behalten die Fassaden. Jedes Teil muss mindestens `minWidth` m breit sein. Typen nach Fläche
 * (`niaRatio` = Wohnfläche / Bruttofläche des Abschnitts). Bliebe einem Teil einer L-Wohnung ein zu schmaler Hals (legNeckMin), rückt
 * der Schnitt an die nächste Kachelkante (`legs: false` schaltet das ab).
 */
export function splitTeilungField(t: Teilung, fieldId: string, dir: TeilungPt, opts: { ratio?: number; minWidth?: number; niaRatio?: number; legs?: boolean } = {}): HandTeilungResult | { error: HandTeilungError } {
  const fi = t.fields.findIndex((f) => f.id === fieldId);
  const f = t.fields[fi];
  if (!f) return { error: 'not-found' };
  const ratio = Math.min(0.9, Math.max(0.1, opts.ratio ?? 0.5));
  const minWidth = opts.minWidth ?? 2.5;
  const k = opts.niaRatio ?? 0.8;
  const dl = Math.hypot(dir.x, dir.y) || 1;
  const big = [...f.rects].sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))[0];
  const fr = big ? frameOf(big, { x: dir.x / dl, y: dir.y / dl }) : null;
  if (!fr) return { error: 'not-rectangular' };
  const rects = f.rects.map((r) => ({ ring: r, r: rectIn(fr, r), ccw: signedArea(r) > 0 }));
  if (rects.some((x) => !x.r)) return { error: 'not-rectangular' };
  const t0 = Math.min(...rects.map((x) => x.r!.t0));
  const t1 = Math.max(...rects.map((x) => x.r!.t1));
  const want = t0 + (t1 - t0) * ratio;
  const cutAt = (cut: number): { a: TeilungPt[][]; b: TeilungPt[][] } | null => {
    if (cut - t0 < minWidth - EPS || t1 - cut < minWidth - EPS) return null;
    const a: TeilungPt[][] = [];
    const b: TeilungPt[][] = [];
    for (const x of rects) {
      const r = x.r!;
      if (r.t1 <= cut + EPS) a.push(x.ring);
      else if (r.t0 >= cut - EPS) b.push(x.ring);
      else {
        a.push(ringIn(fr, { ...r, t1: cut }, x.ccw));
        b.push(ringIn(fr, { ...r, t0: cut }, x.ccw));
      }
    }
    return a.length && b.length ? { a, b } : null;
  };
  // L-Wohnung (Nutzer 11.12.2026): ein Schnitt, der einem Teil einen zu schmalen Hals lässt (legNeckMin), rückt an die nächste
  // Kachelkante – dort trennt er den Schenkel sauber ab; sonst gilt die gewünschte Stelle
  const before = fieldNeck(f);
  const neckOk = (rs: TeilungPt[][], k: number): boolean => {
    const n = fieldNeck({ rects: rs });
    return n >= legNeckMin(unitTypeForArea(fieldArea({ rects: rs }) * k)) - 1e-6 || n >= before - 0.01;
  };
  const cuts = [want, ...new Set(rects.flatMap((x) => [x.r!.t0, x.r!.t1]))].sort((p, q) => Math.abs(p - want) - Math.abs(q - want));
  let parts: { a: TeilungPt[][]; b: TeilungPt[][] } | null = null;
  for (const c of cuts) {
    const p = cutAt(c);
    if (p && (opts.legs === false || (neckOk(p.a, k) && neckOk(p.b, k)))) {
      parts = p;
      break;
    }
  }
  if (!parts) return { error: 'too-small' };
  const { a, b } = parts;
  const ids = new Set(t.fields.map((g) => g.id));
  let n = 2;
  while (ids.has(`${f.id}.${n}`)) n++;
  const nb = `${f.id}.${n}`;
  const typeA = unitTypeForArea(fieldArea({ rects: a }) * k);
  const typeB = unitTypeForArea(fieldArea({ rects: b }) * k);
  const fa: TeilungField = { ...f, rects: a, unitType: typeA, nominalAreaM2: UNIT_SIZES[typeA].nominal };
  const fb: TeilungField = { ...f, id: nb, rects: b, unitType: typeB, nominalAreaM2: UNIT_SIZES[typeB].nominal };
  delete fa.upType;
  delete fb.upType;
  const fields = [...t.fields.slice(0, fi), fa, fb, ...t.fields.slice(fi + 1)];
  return { teilung: markUserFields({ ...t, fields }, [f.id, nb]), fields: [f.id, nb] };
}

// ── Teilung mit beliebigen Flächen (Nutzer 12.12.2026) ─────────────────────────────────────────────────────────────────────────────
// Eckabschnitte und schiefe Abschnitte haben Wohnungen, deren Kacheln im Rahmen einer Grenze keine Rechtecke sind – die Kachel-
// Operationen (moveTeilungBoundaries, sweepTeilungBoundary, splitTeilungField) lehnten sie ab („Diese Grenze lässt sich nicht
// verschieben“, „Diese Wohnung lässt sich hier nicht teilen“). Die folgenden Operationen rechnen mit den Flächen selbst
// (polygon-clipping): unberührte Kacheln bleiben, geschnittene werden zu Vielecken.

type PcRing = [number, number][];
type PcPoly = PcRing[];
const pcOf = (r: readonly TeilungPt[]): PcPoly => [[...r, r[0]!].map((p) => [p.x, p.y] as [number, number])];
const ringsFrom = (mp: PcPoly[], minArea = 0.02): TeilungPt[][] =>
  mp
    .map((p) => p[0]!.slice(0, -1).map(([x, y]) => ({ x: round(x), y: round(y) })))
    .filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > minArea)
    .map((r) => (signedArea(r) < 0 ? [...r].reverse() : r));
const validRings = (rs: readonly TeilungPt[][]): TeilungPt[][] => rs.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > EPS);
/**
 * polygon-clipping mit Eingaben auf 0,1 mm gerundet und, wenn die Bibliothek trotzdem abbricht („Unable to complete output ring“),
 * mit dem Werkzeug um Zehntelmillimeter versetzt (Nutzer 13.12.2026, Darmstadt Haus 3: die Grenze aus dem Schnitt der Ecke lag bei
 * 1,7191999… statt 1,7192 – die Bibliothek brach ab, die Verschiebung meldete „Diese Grenze lässt sich nicht verschieben“).
 */
function clipSafe(op: 'intersection' | 'difference', subject: PcPoly, tool: PcPoly): PcPoly[] {
  const s = subject.map((r) => r.map(([x, y]) => [round(x), round(y)] as [number, number]));
  let last: unknown;
  for (const [dx, dy] of [[0, 0], [1e-4, 0], [0, 1e-4], [-1e-4, 1e-4], [2e-4, -1e-4], [-2e-4, -2e-4]] as const) {
    const tl = tool.map((r) => r.map(([x, y]) => [round(x) + dx, round(y) + dy] as [number, number]));
    try {
      return polygonClipping[op](s, tl);
    } catch (e) {
      last = e;
    }
  }
  throw last;
}
/** Splitter: Kachel unter dieser Fläche (m²) bzw. schmaler als SLIVER_WIDTH (m) */
const SLIVER_AREA = 1;
const SLIVER_WIDTH = 0.35;
/** abgetrenntes Stück einer Wohnung unter dieser Fläche (m²) wandert zur Nachbarwohnung */
const STRAY_AREA = 6;
/** Länge des Rands von `r`, der höchstens `tol` von einer Kante von `q` entfernt liegt (Berührung längs einer Kante) */
function contactLen(r: readonly TeilungPt[], q: readonly TeilungPt[], tol = 0.03): number {
  let len = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < EPS) continue;
    const n = Math.max(2, Math.ceil(l / 0.1));
    let hit = 0;
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) / n;
      const p = { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
      for (let j = 0; j < q.length; j++) if (dSeg(p, q[j]!, q[(j + 1) % q.length]!) <= tol) { hit++; break; }
    }
    len += (l * hit) / n;
  }
  return len;
}
/** Punkte bis 1 cm zusammenlegen, Punkte auf einer Geraden weglassen */
function tidyRing(r: readonly TeilungPt[]): TeilungPt[] {
  let pts = r.filter((p, i) => { const q = r[(i + 1) % r.length]!; return Math.hypot(q.x - p.x, q.y - p.y) > 0.01; });
  for (let pass = 0; pass < 3 && pts.length > 3; pass++) {
    const cur = pts;
    pts = cur.filter((p, i) => {
      const a = cur[(i + cur.length - 1) % cur.length]!, c = cur[(i + 1) % cur.length]!;
      const l = Math.hypot(c.x - a.x, c.y - a.y);
      return l < EPS || Math.abs((c.x - a.x) * (p.y - a.y) - (c.y - a.y) * (p.x - a.x)) / l > 0.005;
    });
  }
  return pts;
}
/**
 * Splitter aufräumen (Nutzer 14.12.2026, Darmstadt Haus 3: „komische Ecken beim Verschieben, Löcher im Grundriss“): Flächenrechnungen
 * (Grenze ziehen an der schiefen Ecke, Schnittlinie) ließen Reststücke ab 0,02 m² stehen – 10 cm breite Streifen, Dreiecke von
 * Zentimetern, doppelte Punkte. Die Volumen nehmen je Wohnung nur ihr größtes Stück, der Rest fiel als Loch heraus. Jetzt geht jede
 * Kachel unter SLIVER_AREA bzw. schmaler als SLIVER_WIDTH an die Kachel (welcher Wohnung auch immer) mit der längsten gemeinsamen
 * Kante; berührt sie keine, bleibt sie. Die Fläche aller Wohnungen zusammen bleibt gleich.
 */
/** zusammengelegte Kachel hat die Fläche der Teile (sonst stimmt der Ring nicht: Zacke, Selbstschnitt) */
function sameArea(ring: readonly TeilungPt[], u: PcPoly[]): boolean {
  const a = u.reduce((s, pg) => s + pg.reduce((t, r, i) => t + (i ? -1 : 1) * Math.abs(signedArea(r.slice(0, -1).map(([x, y]) => ({ x, y })))), 0), 0);
  return Math.abs(Math.abs(signedArea(ring)) - a) <= 0.05 + 0.002 * a;
}
/** Splitter mit einer Nachbarkachel zu einer Kachel vereinigen; null, wenn daraus nicht genau ein sauberer Ring wird */
function mergeSliver(target: TeilungPt[], sl: TeilungPt[]): TeilungPt[] | null {
  try {
    // Ecken des Splitters bis 2 cm auf Ecken bzw. Kanten der Nachbarkachel rücken (sonst trennt eine Haarfuge beide Stücke)
    const snapped = sl.map((p) => {
      let bestP = p, bd = 0.02;
      for (const q of target) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; bestP = q; } }
      if (bestP !== p) return bestP;
      for (let j = 0; j < target.length; j++) {
        const a = target[j]!, c = target[(j + 1) % target.length]!;
        const vx = c.x - a.x, vy = c.y - a.y, l2 = vx * vx + vy * vy;
        if (l2 < EPS) continue;
        const tt = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2));
        const q = { x: a.x + tt * vx, y: a.y + tt * vy };
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bd) { bd = d; bestP = { x: round(q.x), y: round(q.y) }; }
      }
      return bestP;
    });
    const sl2 = validRings([snapped]).length ? snapped : sl;
    // Ecken des Splitters, die auf einer Kante der Nachbarkachel liegen, dort als Punkt einfügen (T-Stoß ohne Haarfuge)
    const tj: TeilungPt[] = [];
    for (let j = 0; j < target.length; j++) {
      const a = target[j]!, c = target[(j + 1) % target.length]!;
      tj.push(a);
      const vx = c.x - a.x, vy = c.y - a.y, l2 = vx * vx + vy * vy;
      if (l2 < EPS) continue;
      const on = sl2.map((p) => ({ p, t: ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2 }))
        .filter(({ p, t }) => t > 1e-6 && t < 1 - 1e-6 && Math.abs((p.x - a.x) * vy - (p.y - a.y) * vx) / Math.sqrt(l2) < 1e-3)
        .sort((x, y) => x.t - y.t);
      for (const { t } of on) tj.push({ x: round(a.x + t * vx), y: round(a.y + t * vy) });
    }
    const u = polygonClipping.union(pcOf(tj), pcOf(sl2));
    if (u.length !== 1 || u[0]!.length !== 1) return null;
    const ring = tidyRing(despike(ringsFrom(u, 0)[0] ?? []));
    return ring.length >= 3 && sameArea(ring, u as unknown as PcPoly[]) ? ring : null;
  } catch {
    return null;
  }
}
export function tidyTeilungFields(t: Teilung): Teilung {
  const fields = t.fields.map((f) => ({ ...f, rects: validRings(f.rects.map(tidyRing)) }));
  let changed = fields.some((f, i) => f.rects.length !== t.fields[i]!.rects.length || f.rects.some((r, k) => r.length !== t.fields[i]!.rects[k]!.length));
  /** Splitter, die bleiben müssen (ohne Nachbarn bzw. nicht zu einer Kachel vereinbar) */
  const stuck = new Set<TeilungPt[]>();
  /** Kachel ohne Kante zum Hauptteil ihrer Wohnung (größte Kachel und was daran hängt) und kleiner als STRAY_AREA */
  const strays = (rs: readonly TeilungPt[][]): Set<number> => {
    const out = new Set<number>();
    if (rs.length < 2) return out;
    let main = 0;
    rs.forEach((r, k) => { if (Math.abs(signedArea(r)) > Math.abs(signedArea(rs[main]!))) main = k; });
    const seen = new Set([main]);
    for (let grew = true; grew;) {
      grew = false;
      rs.forEach((r, k) => { if (!seen.has(k) && [...seen].some((j) => contactLen(r, rs[j]!) > 0.3)) { seen.add(k); grew = true; } });
    }
    // Kacheln jenseits der Fuge am Eckabschnitt (0,5 m) gehören dazu, wenn sie groß sind; nur kleine, abgetrennte Stücke wandern
    // abgetrennte schmale Streifen ebenso, gleich welcher Größe (Streifen jenseits der Fuge nach dem Verschieben: Darmstadt Haus 1,
    // 14.12.2026 – 6,6 m² fielen als Loch aus den Volumen)
    rs.forEach((r, k) => { if (!seen.has(k) && (Math.abs(signedArea(r)) < STRAY_AREA || ringMinWidth(r) < 1.2)) out.add(k); });
    return out;
  };
  for (let guard = 0; guard < 60; guard++) {
    let fi = -1, ri = -1;
    for (let i = 0; i < fields.length && fi < 0; i++) {
      const away = strays(fields[i]!.rects);
      for (let k = 0; k < fields[i]!.rects.length; k++) {
        const r = fields[i]!.rects[k]!;
        if (stuck.has(r)) continue;
        if (Math.abs(signedArea(r)) < SLIVER_AREA || ringMinWidth(r) < SLIVER_WIDTH || away.has(k)) { fi = i; ri = k; break; }
      }
    }
    if (fi < 0) break;
    const sl = fields[fi]!.rects[ri]!;
    // Nachbarkacheln nach Vorrang: dieselbe Wohnung zuerst (ein absichtlich verschobener schmaler Streifen bleibt bei ihr), dann die
    // längste gemeinsame Kante; die erste, mit der sich der Splitter sauber zu einer Kachel vereinigt
    const cands: { i: number; q: TeilungPt[]; score: number }[] = [];
    for (let i = 0; i < fields.length; i++)
      for (let k = 0; k < fields[i]!.rects.length; k++) {
        const q = fields[i]!.rects[k]!;
        if ((i === fi && k === ri) || Math.abs(signedArea(q)) < SLIVER_AREA || stuck.has(q)) continue;
        const len = contactLen(sl, q);
        if (len > 0.05) cands.push({ i, q, score: len + (i === fi && len > 0.3 ? 1000 : 0) });
      }
    cands.sort((x, y) => y.score - x.score);
    stuck.add(sl);
    if (!cands.length) continue; // ohne Nachbarn: bleibt bei ihrer Wohnung
    let pick = cands[0]!, ring: TeilungPt[] | null = null;
    for (const c of cands) {
      ring = mergeSliver(c.q, sl);
      if (ring) { pick = c; break; }
    }
    fields[fi] = { ...fields[fi]!, rects: fields[fi]!.rects.filter((_, k) => k !== ri) };
    changed = true;
    // Index erst nach dem Entfernen (dieselbe Wohnung: die Kacheln dahinter rücken auf)
    const ti = pick.i, tk = fields[ti]!.rects.indexOf(pick.q);
    const rects = [...fields[ti]!.rects];
    rects.splice(tk, 1, ...(ring ? [ring] : [pick.q, sl]).filter((r) => r.length >= 3));
    fields[ti] = { ...fields[ti]!, rects };
  }
  // Vieleck-Kacheln derselben Wohnung, die längs einer Kante aneinanderliegen, zu einer Kachel (Stücke aus Flächenrechnungen; nahezu
  // deckungsgleiche Kanten brachten polygon-clipping beim Bauen der Volumen zum Abbruch – Darmstadt Haus 1, Eckabschnitt). Rechteckige
  // Kacheln bleiben, wie sie sind (die Kachelrechnung braucht sie).
  const isRect = (r: readonly TeilungPt[]): boolean => r.length === 4 && r.every((p, i) => {
    const a = r[(i + 3) % 4]!, c = r[(i + 1) % 4]!;
    const ux = a.x - p.x, uy = a.y - p.y, vx = c.x - p.x, vy = c.y - p.y;
    return Math.abs(ux * vx + uy * vy) <= 1e-3 * Math.hypot(ux, uy) * Math.hypot(vx, vy);
  });
  for (let i = 0; i < fields.length; i++) {
    let rs = fields[i]!.rects;
    for (let again = true, guard = 0; again && guard < 20; guard++) {
      again = false;
      outer: for (let a = 0; a < rs.length; a++)
        for (let c = a + 1; c < rs.length; c++) {
          if (isRect(rs[a]!) && isRect(rs[c]!)) continue;
          if (contactLen(rs[a]!, rs[c]!) < 0.3) continue;
          try {
            const u = polygonClipping.union(pcOf(rs[a]!), pcOf(rs[c]!));
            if (u.length !== 1 || u[0]!.length !== 1) continue;
            const ring = tidyRing(despike(ringsFrom(u, 0)[0] ?? []));
            if (ring.length < 3 || !sameArea(ring, u as unknown as PcPoly[])) continue;
            rs = [...rs.slice(0, a), ring, ...rs.slice(a + 1, c), ...rs.slice(c + 1)];
            again = changed = true;
            break outer;
          } catch {
            /* bleiben getrennt */
          }
        }
    }
    if (rs !== fields[i]!.rects) fields[i] = { ...fields[i]!, rects: rs };
  }
  return changed ? { ...t, fields } : t;
}
/**
 * Teilung nach einer Bearbeitung noch stimmig (Nutzer 14.12.2026, Darmstadt: Wohnungen wuchsen ineinander, Fläche ging verloren –
 * Löcher bis 37 m²): keine Fläche geht verloren, keine zwei Wohnungen überdecken sich, Kerne bleiben frei.
 */
export function teilungConsistent(before: Teilung, after: Teilung, tol = 0.1): boolean {
  const pcs = (rs: readonly TeilungPt[][]): PcPoly[] => validRings(rs).map(pcOf);
  const area = (mp: PcPoly[]): number => mp.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i ? -1 : 1) * Math.abs(signedArea(r.slice(0, -1).map(([x, y]) => ({ x, y })))), 0), 0);
  try {
    const covered = (t: Teilung) => {
      const own = t.fields.map((f) => { const p = pcs(f.rects); return p.length ? polygonClipping.union(...(p as unknown as [PcPoly, ...PcPoly[]])) : []; });
      const all = own.filter((m) => m.length);
      return { own, all, ownA: own.reduce((s, m) => s + area(m), 0), unionA: all.length ? area(polygonClipping.union(...(all as unknown as [PcPoly, ...PcPoly[]]))) : 0 };
    };
    const { all, ownA, unionA } = covered(after);
    // keine Überdeckung zwischen Wohnungen
    if (ownA - unionA > tol) return false;
    // keine Fläche verloren (Loch)
    if (unionA < covered(before).unionA - tol) return false;
    // Zuwachs ist erlaubt (Streifen und Fuge am Eckabschnitt werden mit aufgefüllt)
    const cores = pcs([...after.cores.map((c) => c.rect), ...(after.galleries ?? []).map((g) => g.rect)]);
    if (cores.length && all.length) {
      const hit = area(polygonClipping.intersection(polygonClipping.union(...(all as unknown as [PcPoly, ...PcPoly[]])), polygonClipping.union(...(cores as [PcPoly, ...PcPoly[]]))));
      const hit0 = (() => { const o = before.fields.map((f) => pcs(f.rects)).flat(); return o.length ? area(polygonClipping.intersection(polygonClipping.union(...(o as [PcPoly, ...PcPoly[]])), polygonClipping.union(...(cores as [PcPoly, ...PcPoly[]])))) : 0; })();
      if (hit - hit0 > tol) return false;
    }
  } catch {
    return false;
  }
  return true;
}
/** Zahl der getrennten Stücke einer Fläche (Kacheln, die sich nur in einem Punkt berühren, zählen getrennt) */
const pointInRing = (q: TeilungPt, r: readonly TeilungPt[]): boolean => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
};
/**
 * Zahl der zusammenhängenden Stücke. Kacheln einer Wohnung gelten als verbunden, wenn sie sich berühren oder höchstens PIECE_GAP
 * auseinander liegen: am Eckabschnitt stehen die Kacheln der beiden Arme mit einer Fuge von rund einer halben Wandstärke
 * nebeneinander (Darmstadt Haus 1, Nutzer 12.12.2026 – die Eckwohnung galt als zwei Stücke, kein Befehl ging durch).
 */
const PIECE_GAP = 0.65;
/** Abstand eines Punkts von der Strecke a–b */
const dSeg = (q: TeilungPt, a: TeilungPt, b: TeilungPt): number => {
  const vx = b.x - a.x, vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((q.x - a.x) * vx + (q.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
  return Math.hypot(q.x - a.x - t * vx, q.y - a.y - t * vy);
};
/** liegen zwei Kacheln höchstens `gap` auseinander (oder ineinander)? */
const ringsNear = (r1: readonly TeilungPt[], r2: readonly TeilungPt[], gap = PIECE_GAP): boolean => {
  for (const [p, q] of [[r1, r2], [r2, r1]] as const) {
    for (const c of p) {
      if (pointInRing(c, q)) return true;
      for (let k = 0; k < q.length; k++) if (dSeg(c, q[k]!, q[(k + 1) % q.length]!) <= gap) return true;
    }
  }
  return false;
};
function pieces(rs: readonly TeilungPt[][]): number {
  const v = validRings(rs);
  if (!v.length) return 0;
  const near = (r1: readonly TeilungPt[], r2: readonly TeilungPt[]) => ringsNear(r1, r2);
  const root = v.map((_, k) => k);
  const find = (k: number): number => (root[k] === k ? k : (root[k] = find(root[k]!)));
  for (let a = 0; a < v.length; a++) for (let b = a + 1; b < v.length; b++) if (find(a) !== find(b) && near(v[a]!, v[b]!)) root[find(a)] = find(b);
  return new Set(v.map((_, k) => find(k))).size;
}
/** Feld, in dem ein Punkt liegt (Index, −1: keines) */
export function teilungFieldAt(t: Teilung, q: TeilungPt): number {
  return t.fields.findIndex((f) => f.rects.some((r) => pointInRing(q, r)));
}

/**
 * Wohnung an einer frei gezogenen Schnittlinie teilen (Nutzer 12.12.2026: „Funktion zum eigenständigen Teilen per Schnittlinie /
 * Wand“): die Gerade durch a → b teilt das Feld; links von ihr bleibt das Feld, rechts entsteht ein neues. Beide Teile müssen
 * zusammenhängen und mindestens `minArea` m² groß sein. Typen nach Fläche.
 */
export function cutTeilungField(t: Teilung, fieldId: string, a: TeilungPt, b: TeilungPt, opts: { niaRatio?: number; minArea?: number } = {}): HandTeilungResult | { error: HandTeilungError } {
  const fi = t.fields.findIndex((f) => f.id === fieldId);
  const f = t.fields[fi];
  if (!f) return { error: 'not-found' };
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0.05)) return { error: 'too-small' };
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const FAR = 2000;
  const half: PcPoly = [[
    [a.x - u.x * FAR, a.y - u.y * FAR],
    [a.x + u.x * FAR, a.y + u.y * FAR],
    [a.x + u.x * FAR + n.x * FAR, a.y + u.y * FAR + n.y * FAR],
    [a.x - u.x * FAR + n.x * FAR, a.y - u.y * FAR + n.y * FAR],
    [a.x - u.x * FAR, a.y - u.y * FAR],
  ]];
  const left: TeilungPt[][] = [];
  const right: TeilungPt[][] = [];
  try {
    for (const r of validRings(f.rects)) {
      left.push(...ringsFrom(clipSafe('intersection', pcOf(r), half)));
      right.push(...ringsFrom(clipSafe('difference', pcOf(r), half)));
    }
  } catch {
    return { error: 'not-rectangular' };
  }
  const minArea = opts.minArea ?? SWEEP_MIN_AREA;
  if (fieldArea({ rects: left }) < minArea || fieldArea({ rects: right }) < minArea) return { error: 'too-small' };
  if (pieces(left) !== 1 || pieces(right) !== 1) return { error: 'split' };
  const k = opts.niaRatio ?? 0.8;
  const ids = new Set(t.fields.map((g) => g.id));
  let m = 2;
  while (ids.has(`${f.id}.${m}`)) m++;
  const nb = `${f.id}.${m}`;
  const typeA = unitTypeForArea(fieldArea({ rects: left }) * k);
  const typeB = unitTypeForArea(fieldArea({ rects: right }) * k);
  const fa: TeilungField = { ...f, rects: left, unitType: typeA, nominalAreaM2: UNIT_SIZES[typeA].nominal };
  const fb: TeilungField = { ...f, id: nb, rects: right, unitType: typeB, nominalAreaM2: UNIT_SIZES[typeB].nominal };
  delete fa.upType;
  delete fb.upType;
  const fields = [...t.fields.slice(0, fi), fa, fb, ...t.fields.slice(fi + 1)];
  return { teilung: markUserFields({ ...t, fields }, [f.id, nb]), fields: [f.id, nb] };
}

// ── Schnitt längs einer Sehne und beste Teilung (Nutzer 13.12.2026) ────────────────────────────────────────────────────────────────
// „Die Schnittlinie darf nicht frei gezeichnet werden, sie soll auf der Kontur oder den Eckpunkten der Wohnung einrasten und bis zu
// einem anderen Punkt auf der Kontur schneiden“ – und „Wohnung teilen“ teilte die schiefe Eckwohnung (Darmstadt Haus 3) mit einer
// Geraden quer durch beide Kacheln: die 2-Zi behielt einen schmalen Keil an der Fassade. Geteilt wird jetzt nur, was die Strecke
// trifft; Kacheln, die sie nicht berührt, bleiben ganz und gehen an die Seite, mit der sie zusammenhängen.

const centroidOf = (r: readonly TeilungPt[]): TeilungPt => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const c = p.x * q.y - q.x * p.y;
    a += c;
    cx += (p.x + q.x) * c;
    cy += (p.y + q.y) * c;
  }
  if (Math.abs(a) < EPS) return { x: r.reduce((s, p) => s + p.x, 0) / (r.length || 1), y: r.reduce((s, p) => s + p.y, 0) / (r.length || 1) };
  return { x: cx / (3 * a), y: cy / (3 * a) };
};

/**
 * Teile eines Felds längs der Strecke a → b (links bzw. rechts von ihr): Kacheln, durch die die Strecke läuft, werden an ihrer Geraden
 * geteilt; Stücke davon, die die Strecke nicht berühren (Winkelkachel), und Kacheln, die sie nicht trifft, gehen an die Seite, mit der
 * sie zusammenhängen (bei beiden: die Seite ihres Schwerpunkts). null: die Strecke teilt das Feld nicht.
 */
export function chordParts(rects: readonly TeilungPt[][], a: TeilungPt, b: TeilungPt): { left: TeilungPt[][]; right: TeilungPt[][] } | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (!(len > 0.05)) return null;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const FAR = 2000;
  const half: PcPoly = [[
    [a.x - u.x * FAR, a.y - u.y * FAR],
    [a.x + u.x * FAR, a.y + u.y * FAR],
    [a.x + u.x * FAR + n.x * FAR, a.y + u.y * FAR + n.y * FAR],
    [a.x - u.x * FAR + n.x * FAR, a.y - u.y * FAR + n.y * FAR],
    [a.x - u.x * FAR, a.y - u.y * FAR],
  ]];
  const sideOf = (q: TeilungPt) => (q.x - a.x) * n.x + (q.y - a.y) * n.y;
  // berührt ein Stück die Strecke (eine seiner Kanten liegt auf ihr)?
  const a2 = { x: a.x - u.x * 0.02, y: a.y - u.y * 0.02 }, b2 = { x: b.x + u.x * 0.02, y: b.y + u.y * 0.02 };
  const onChord = (r: readonly TeilungPt[]): boolean =>
    r.some((p, i) => {
      const q = r[(i + 1) % r.length]!;
      return Math.hypot(q.x - p.x, q.y - p.y) > 0.05 && dSeg(p, a2, b2) < 0.02 && dSeg(q, a2, b2) < 0.02;
    });
  const left: TeilungPt[][] = [];
  const right: TeilungPt[][] = [];
  const free: TeilungPt[][] = [];
  for (const r of validRings(rects)) {
    let inside = 0;
    for (let k = 1; k < 100; k++) if (pointInRing({ x: a.x + u.x * len * (k / 100), y: a.y + u.y * len * (k / 100) }, r)) inside++;
    if (inside * len / 100 < 0.1) { free.push(r); continue; }
    let L: TeilungPt[][], R: TeilungPt[][];
    try {
      L = ringsFrom(clipSafe('intersection', pcOf(r), half));
      R = ringsFrom(clipSafe('difference', pcOf(r), half));
    } catch {
      return null;
    }
    for (const x of L) (onChord(x) ? left : free).push(x);
    for (const x of R) (onChord(x) ? right : free).push(x);
  }
  // freie Stücke an die Seite, mit der sie zusammenhängen
  for (let round = 0; free.length && round <= free.length + 1; round++) {
    for (let i = free.length - 1; i >= 0; i--) {
      const r = free[i]!;
      const nl = left.some((x) => ringsNear(r, x)), nr = right.some((x) => ringsNear(r, x));
      if (!nl && !nr && round <= free.length) continue;
      const toLeft = nl && !nr ? true : nr && !nl ? false : sideOf(centroidOf(r)) > 0;
      (toLeft ? left : right).push(r);
      free.splice(i, 1);
    }
  }
  return left.length && right.length ? { left, right } : null;
}

/** zwei Teile als neue Felder: das linke behält die Id des Felds, Typen nach Fläche */
function withParts(t: Teilung, fi: number, left: TeilungPt[][], right: TeilungPt[][], k: number): HandTeilungResult {
  const f = t.fields[fi]!;
  const ids = new Set(t.fields.map((g) => g.id));
  let m = 2;
  while (ids.has(`${f.id}.${m}`)) m++;
  const nb = `${f.id}.${m}`;
  const typeA = unitTypeForArea(fieldArea({ rects: left }) * k);
  const typeB = unitTypeForArea(fieldArea({ rects: right }) * k);
  const fa: TeilungField = { ...f, rects: left, unitType: typeA, nominalAreaM2: UNIT_SIZES[typeA].nominal };
  const fb: TeilungField = { ...f, id: nb, rects: right, unitType: typeB, nominalAreaM2: UNIT_SIZES[typeB].nominal };
  delete fa.upType;
  delete fb.upType;
  const fields = [...t.fields.slice(0, fi), fa, fb, ...t.fields.slice(fi + 1)];
  return { teilung: markUserFields({ ...t, fields }, [f.id, nb]), fields: [f.id, nb] };
}

/**
 * Wohnung längs der Strecke a → b teilen (Schnittlinie von Kontur zu Kontur, Nutzer 13.12.2026): nur die Kacheln, durch die die
 * Strecke läuft, werden geteilt. Beide Teile müssen zusammenhängen und mindestens `minArea` m² groß sein.
 */
export function cutTeilungFieldChord(t: Teilung, fieldId: string, a: TeilungPt, b: TeilungPt, opts: { niaRatio?: number; minArea?: number } = {}): HandTeilungResult | { error: HandTeilungError } {
  const fi = t.fields.findIndex((f) => f.id === fieldId);
  const f = t.fields[fi];
  if (!f) return { error: 'not-found' };
  const parts = chordParts(f.rects, a, b);
  if (!parts) return { error: 'too-small' };
  const minArea = opts.minArea ?? SWEEP_MIN_AREA;
  if (fieldArea({ rects: parts.left }) < minArea || fieldArea({ rects: parts.right }) < minArea) return { error: 'too-small' };
  if (pieces(parts.left) !== 1 || pieces(parts.right) !== 1) return { error: 'split' };
  return withParts(t, fi, parts.left, parts.right, opts.niaRatio ?? 0.8);
}

/** kleinste Breite einer Kachel (m): Messschieber über ihre konvexe Hülle */
export function ringMinWidth(r: readonly TeilungPt[]): number {
  const pts = [...r].sort((p, q) => p.x - q.x || p.y - q.y);
  if (pts.length < 3) return 0;
  const cross = (o: TeilungPt, p: TeilungPt, q: TeilungPt) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  const lo: TeilungPt[] = [], hi: TeilungPt[] = [];
  for (const p of pts) { while (lo.length >= 2 && cross(lo[lo.length - 2]!, lo[lo.length - 1]!, p) <= 0) lo.pop(); lo.push(p); }
  for (const p of [...pts].reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2]!, hi[hi.length - 1]!, p) <= 0) hi.pop(); hi.push(p); }
  const hull = [...lo.slice(0, -1), ...hi.slice(0, -1)];
  let w = Infinity;
  for (let i = 0; i < hull.length; i++) {
    const p = hull[i]!, q = hull[(i + 1) % hull.length]!;
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l < EPS) continue;
    let m = 0;
    for (const c of hull) m = Math.max(m, Math.abs(cross(p, q, c)) / l);
    w = Math.min(w, m);
  }
  return Number.isFinite(w) ? w : 0;
}

/** Kachel unter dieser Breite (m) ist ein Streifen – keine Teilung darf einen erzeugen */
const SPLIT_MIN_WIDTH = 2.2;

/**
 * Wohnung teilen, auch schiefe Wohnungen und Eckwohnungen (Nutzer 13.12.2026: „sehr unvorteilhaft geteilt … ein merkwürdiger
 * schmaler Reststreifen an der Fassade“). Geprüft werden die Fugen zwischen den Kacheln der Wohnung und Schnitte rechtwinklig zu
 * jeder Kachelkante (alle 25 cm, nur durch die eine Kachel, chordParts). Gültig ist eine Teilung, deren beide Teile zusammenhängen,
 * mindestens `minArea` m² groß sind, keine Kachel schmaler als SPLIT_MIN_WIDTH haben, Fassade behalten und – hatte die Wohnung einen
 * Zugang am Kern, Flur oder Laubengang – beide einen Zugang behalten. Gewählt wird die mit der kleinsten Wertung aus: Abweichung vom
 * Anteil `ratio`, schiefen neuen Ecken und ungedrungenen Kacheln; eine Fuge als Grenze wird bevorzugt.
 */
export function splitTeilungFieldBest(t: Teilung, fieldId: string, opts: { ratio?: number; niaRatio?: number; minArea?: number } = {}): HandTeilungResult | { error: HandTeilungError } {
  const fi = t.fields.findIndex((f) => f.id === fieldId);
  const f = t.fields[fi];
  if (!f) return { error: 'not-found' };
  const k = opts.niaRatio ?? 0.8;
  const ratio = Math.min(0.9, Math.max(0.1, opts.ratio ?? 0.5));
  const minArea = opts.minArea ?? (UNIT_SIZES.Studio.min * 0.85) / k;
  const rings = validRings(f.rects);
  if (fieldArea({ rects: rings }) < 2 * minArea) return { error: 'too-small' };
  const access = [...t.cores.map((c) => c.rect), ...(t.galleries ?? []).map((g) => g.rect), ...(t.corridors ?? []).map((g) => g.rect)];
  const everything = [...access, ...t.fields.flatMap((g) => g.rects)];
  const accessLen = (rs: readonly TeilungPt[][]) => sharedEdgeLength({ rects: [...rs] }, { rects: access }, 0.65);
  // Fassade: Kanten, vor denen (0,8 m nach außen) weder eine Wohnung noch ein Kern liegt
  const facadeLen = (rs: readonly TeilungPt[][]) => {
    let s = 0;
    for (const r of rs) {
      const ccw = signedArea(r) > 0 ? 1 : -1;
      for (let i = 0; i < r.length; i++) {
        const p = r[i]!, q = r[(i + 1) % r.length]!;
        const l = Math.hypot(q.x - p.x, q.y - p.y);
        if (l < 0.3) continue;
        const out = { x: ((q.y - p.y) / l) * ccw, y: (-(q.x - p.x) / l) * ccw };
        const m = { x: (p.x + q.x) / 2 + out.x * 0.8, y: (p.y + q.y) / 2 + out.y * 0.8 };
        if (!everything.some((x) => pointInRing(m, x))) s += l;
      }
    }
    return s;
  };
  const orig = new Set(rings.flatMap((r) => r.map((p) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`)));
  const isOrig = (r: readonly TeilungPt[]) => rings.some((o) => o.length === r.length && o.every((p) => r.some((q) => Math.hypot(p.x - q.x, p.y - q.y) < 0.01)));
  /** Abweichung der neuen Ecken vom rechten Winkel (Grad) */
  const skew = (rs: readonly TeilungPt[][]) => {
    let s = 0;
    for (const r of rs)
      for (let i = 0; i < r.length; i++) {
        const p = r[i]!;
        if (orig.has(`${Math.round(p.x * 100)},${Math.round(p.y * 100)}`)) continue;
        const o = r[(i + r.length - 1) % r.length]!, q = r[(i + 1) % r.length]!;
        const v1 = { x: o.x - p.x, y: o.y - p.y }, v2 = { x: q.x - p.x, y: q.y - p.y };
        const l = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
        if (l < EPS) continue;
        const ang = (Math.acos(Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / l))) * 180) / Math.PI;
        if (Math.abs(ang - 180) < 2) continue; // Punkt auf einer Kante
        s += Math.abs(ang - 90);
      }
    return s;
  };
  const compact = (rs: readonly TeilungPt[][]) => {
    const A = fieldArea({ rects: [...rs] }) || 1;
    return rs.reduce((s, r) => {
      const a = Math.abs(signedArea(r));
      const per = r.reduce((x, p, i) => x + Math.hypot(r[(i + 1) % r.length]!.x - p.x, r[(i + 1) % r.length]!.y - p.y), 0);
      return s + (a / A) * (per * per / (16 * (a || 1)) - 1);
    }, 0);
  };
  const facade0 = facadeLen(rings);
  const access0 = accessLen(rings);
  type Cand = { left: TeilungPt[][]; right: TeilungPt[][]; seam: boolean };
  const cands: Cand[] = [];
  // 1) Fugen: die Kacheln auf zwei Gruppen verteilen
  if (rings.length >= 2 && rings.length <= 6) {
    for (let mask = 1; mask < 1 << (rings.length - 1); mask++) {
      const left = rings.filter((_, i) => mask & (1 << i));
      const right = rings.filter((_, i) => !(mask & (1 << i)));
      cands.push({ left, right, seam: true });
    }
  }
  // 2) Schnitte rechtwinklig zu jeder Kachelkante, nur durch diese Kachel
  for (const r of rings) {
    const dirs: TeilungPt[] = [];
    for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!;
      const l = Math.hypot(q.x - p.x, q.y - p.y);
      if (l < 1) continue;
      const d = { x: (q.x - p.x) / l, y: (q.y - p.y) / l };
      if (!dirs.some((e) => Math.abs(e.x * d.y - e.y * d.x) < 0.02)) dirs.push(d);
    }
    for (const d of dirs) {
      const w = { x: -d.y, y: d.x };
      const ts = r.map((p) => p.x * d.x + p.y * d.y);
      const t0 = Math.min(...ts), t1 = Math.max(...ts);
      for (let tt = t0 + 1; tt <= t1 - 1 + EPS; tt += 0.25) {
        // Schnittpunkte der Geraden {p·d = tt} mit den Kanten der Kachel: äußerste zwei
        const hits: TeilungPt[] = [];
        for (let i = 0; i < r.length; i++) {
          const p = r[i]!, q = r[(i + 1) % r.length]!;
          const sp = p.x * d.x + p.y * d.y - tt, sq = q.x * d.x + q.y * d.y - tt;
          if ((sp < 0) === (sq < 0) || Math.abs(sp - sq) < EPS) continue;
          const s = sp / (sp - sq);
          hits.push({ x: p.x + (q.x - p.x) * s, y: p.y + (q.y - p.y) * s });
        }
        if (hits.length < 2) continue;
        hits.sort((p, q) => p.x * w.x + p.y * w.y - (q.x * w.x + q.y * w.y));
        const parts = chordParts(rings, hits[0]!, hits[hits.length - 1]!);
        if (parts) cands.push({ ...parts, seam: false });
      }
    }
  }
  const scored = (needAccess: boolean) => {
    let best: { c: Cand; score: number } | null = null;
    for (const c of cands) {
      const aL = fieldArea({ rects: c.left }), aR = fieldArea({ rects: c.right });
      // an einer Fuge 10 % Spielraum (Prüfung 17.12.2026: das Stück am Kern einer Eckwohnung hatte 36,1 statt 37,2 m² Rohfläche und plant
      // als 1 Zi; ohne Spielraum blieb nur ein Schnitt quer durchs Eckband mit einem L-Rest)
      const minA = c.seam ? minArea * 0.9 : minArea;
      if (aL < minA || aR < minA) continue;
      if ([...c.left, ...c.right].some((r) => !isOrig(r) && (ringMinWidth(r) < SPLIT_MIN_WIDTH || Math.abs(signedArea(r)) < 4))) continue;
      if (pieces(c.left) !== 1 || pieces(c.right) !== 1) continue;
      if (facade0 >= 2 && (facadeLen(c.left) < 2 || facadeLen(c.right) < 2)) continue;
      if (needAccess && access0 >= 0.9 && (accessLen(c.left) < 0.9 || accessLen(c.right) < 0.9)) continue;
      const share = aL / (aL + aR);
      // L-förmige Teile (mehr als eine Kachel) werden ein schlechter Grundriss (Prüfung 17.12.2026, Dresden Leipziger Straße: die Eckwohnung
      // wurde quer durchs Eckband geteilt, übrig blieb ein 2-Zi-L mit 2,8-m-Streifen an der Giebelfassade – kein Grundriss; an der Fuge
      // geteilt planen beide Teile): je Teil mit mehreren Kacheln ein Zuschlag, der eine Abweichung vom Anteil um 0,2 aufwiegt
      const lShaped = (c.left.length > 1 ? 1 : 0) + (c.right.length > 1 ? 1 : 0);
      const score = Math.abs(share - ratio) * 4 + (skew([...c.left, ...c.right]) / 90) * 1.5 + (compact(c.left) + compact(c.right)) * 0.3 - (c.seam ? 0.3 : 0) + lShaped * 0.8;
      if (!best || score < best.score - 1e-9) best = { c, score };
    }
    return best;
  };
  const best = scored(true) ?? scored(false);
  if (!best) return { error: 'too-small' };
  return withParts(t, fi, best.c.left, best.c.right, k);
}

/**
 * Grenze verschieben, wenn die Kacheln keine Rechtecke im Rahmen der Grenze sind (Eckabschnitt): der Streifen längs der Grenze
 * (a → b, bis `offset` längs der linken Normalen) wechselt von der Wohnung, in die die Grenze wandert, an die Wohnung dahinter.
 * Die abgebende Wohnung bleibt zusammenhängend und mindestens SWEEP_MIN_AREA groß.
 */
export function sweepTeilungPolygon(t: Teilung, mv: { a: TeilungPt; b: TeilungPt; offset: number }): { teilung: Teilung; moved: string[] } | { error: SweepError } {
  const len = Math.hypot(mv.b.x - mv.a.x, mv.b.y - mv.a.y);
  if (!(len > 0.05) || !Number.isFinite(mv.offset)) return { error: 'no-boundary' };
  if (Math.abs(mv.offset) < 0.005) return { error: 'nothing' };
  const u = { x: (mv.b.x - mv.a.x) / len, y: (mv.b.y - mv.a.y) / len };
  const s = mv.offset > 0 ? 1 : -1;
  const n = { x: -u.y * s, y: u.x * s };
  // Wohnungen beiderseits: an mehreren Stellen längs der Grenze und in mehreren Tiefen abtasten (Kacheln schräg zur Grenze; ein
  // schmaler Keil an der Grenze ist nahe der Spitze dünner als 0,3 m, eine Fuge zwischen zwei Wohnungen ist 0,5 m breit – Nutzer
  // 13.12.2026: die Grenze an der schiefen Ecke ließ sich nicht verschieben)
  const side = (sgn: number): number => {
    const votes = new Map<number, number>();
    for (const d of [0.05, 0.15, 0.3, 0.45, 0.7])
      for (const k of [0.5, 0.25, 0.75, 0.1, 0.9]) {
        const q = { x: mv.a.x + u.x * len * k + n.x * d * sgn, y: mv.a.y + u.y * len * k + n.y * d * sgn };
        const i = teilungFieldAt(t, q);
        if (i >= 0) votes.set(i, (votes.get(i) ?? 0) + 1 / (1 + d));
      }
    return [...votes].sort((x, y) => y[1] - x[1])[0]?.[0] ?? -1;
  };
  const li = side(1), gi = side(-1);
  if (li < 0 || gi < 0 || li === gi) return { error: 'no-boundary' };
  const loser = t.fields[li]!, gainer = t.fields[gi]!;
  // Grenze in der Mitte einer Fuge (Eckabschnitt, 0,5 m zwischen beiden Wohnungen): die Verschiebung zählt ab der Kante der abgebenden
  // Wohnung, sonst ändert das erste Viertelmeter nichts (Nutzer 13.12.2026)
  let lead = 0;
  for (let d = 0.02; d <= PIECE_GAP + 1e-9; d += 0.02) {
    const hit = [0.5, 0.25, 0.75].some((k) => teilungFieldAt(t, { x: mv.a.x + u.x * len * k + n.x * d, y: mv.a.y + u.y * len * k + n.y * d }) === li);
    if (hit) { lead = Math.max(0, d - 0.02); break; }
  }
  const off = Math.abs(mv.offset) + lead;
  const back = 0.02;
  const strip: PcPoly = [[
    [mv.a.x - n.x * back, mv.a.y - n.y * back],
    [mv.b.x - n.x * back, mv.b.y - n.y * back],
    [mv.b.x + n.x * off, mv.b.y + n.y * off],
    [mv.a.x + n.x * off, mv.a.y + n.y * off],
    [mv.a.x - n.x * back, mv.a.y - n.y * back],
  ]];
  const kept: TeilungPt[][] = [];
  const gained: TeilungPt[][] = [];
  try {
    for (const r of validRings(loser.rects)) {
      kept.push(...ringsFrom(clipSafe('difference', pcOf(r), strip)));
      gained.push(...ringsFrom(clipSafe('intersection', pcOf(r), strip)));
    }
  } catch {
    return { error: 'no-boundary' };
  }
  if (!gained.length) return { error: 'nothing' };
  // Fuge zwischen beiden Wohnungen geht mit: sonst liegt der übernommene Streifen durch sie getrennt von der aufnehmenden Wohnung, und
  // ihr Volumen behält die alte Form (Nutzer 13.12.2026, Haus 3: nach dem Ziehen tauschten nur die Typen, die Umrisse blieben)
  let gLead = 0;
  for (let d = 0.02; d <= PIECE_GAP + 1e-9; d += 0.02) {
    const hit = [0.5, 0.25, 0.75].some((k) => teilungFieldAt(t, { x: mv.a.x + u.x * len * k - n.x * d, y: mv.a.y + u.y * len * k - n.y * d }) === gi);
    if (hit) { gLead = Math.max(0, d - 0.02); break; }
  }
  if (lead + gLead > 0.05) {
    const o0 = -gLead - 0.01, o1 = lead + 0.01;
    let free: PcPoly[] = [[[
      [mv.a.x + n.x * o0, mv.a.y + n.y * o0],
      [mv.b.x + n.x * o0, mv.b.y + n.y * o0],
      [mv.b.x + n.x * o1, mv.b.y + n.y * o1],
      [mv.a.x + n.x * o1, mv.a.y + n.y * o1],
      [mv.a.x + n.x * o0, mv.a.y + n.y * o0],
    ]]];
    const blockers = [...t.cores.map((c) => c.rect), ...(t.galleries ?? []).map((g) => g.rect), ...(t.corridors ?? []).map((g) => g.rect), ...t.fields.flatMap((f) => validRings(f.rects)), ...gained];
    try {
      for (const r of blockers) free = free.flatMap((f) => clipSafe('difference', f, pcOf(r)));
      gained.push(...ringsFrom(free, 0.05));
    } catch {
      /* Fuge bleibt offen */
    }
  }
  if (fieldArea({ rects: kept }) < SWEEP_MIN_AREA) return { error: 'too-small' };
  if (pieces(kept) !== 1) return { error: 'split' };
  const gRects = [...gainer.rects, ...gained];
  if (pieces(gRects) !== 1) return { error: 'no-boundary' };
  const fields = t.fields.map((f, i) => (i === li ? { ...f, rects: kept } : i === gi ? { ...f, rects: gRects } : f));
  return { teilung: markUserFields({ ...t, fields }, [loser.id, gainer.id]), moved: [loser.id, gainer.id] };
}

/** gemeinsame Kantenlänge zweier Felder (m): kollineare, gegenläufige Kanten ihrer Kacheln */
export function sharedEdgeLength(a: Pick<TeilungField, 'rects'>, b: Pick<TeilungField, 'rects'>, tol = 0.02): number {
  let len = 0;
  for (const ra of a.rects)
    for (const rb of b.rects)
      for (let i = 0; i < ra.length; i++) {
        const p = ra[i]!;
        const q = ra[(i + 1) % ra.length]!;
        const l = Math.hypot(q.x - p.x, q.y - p.y);
        if (l < EPS) continue;
        const u = { x: (q.x - p.x) / l, y: (q.y - p.y) / l };
        for (let j = 0; j < rb.length; j++) {
          const s = rb[j]!;
          const e = rb[(j + 1) % rb.length]!;
          const off = (x: TeilungPt) => (x.x - p.x) * -u.y + (x.y - p.y) * u.x;
          if (Math.abs(off(s)) > tol || Math.abs(off(e)) > tol) continue;
          const ts = (s.x - p.x) * u.x + (s.y - p.y) * u.y;
          const te = (e.x - p.x) * u.x + (e.y - p.y) * u.y;
          len += Math.max(0, Math.min(l, Math.max(ts, te)) - Math.max(0, Math.min(ts, te)));
        }
      }
  return len;
}

/**
 * zwei benachbarte Wohnungen zusammenlegen (gemeinsame Kante ≥ 1 m, bei einer daraus entstehenden L-Wohnung ≥ legNeckMin); die erste
 * behält ihre Id, der Typ folgt der Fläche
 */
export function mergeTeilungFields(t: Teilung, aId: string, bId: string, opts: { niaRatio?: number; legs?: boolean } = {}): HandTeilungResult | { error: HandTeilungError } {
  const a = t.fields.find((f) => f.id === aId);
  const b = t.fields.find((f) => f.id === bId);
  if (!a || !b || a === b) return { error: 'not-found' };
  if (sharedEdgeLength(a, b) < 1 - EPS) return { error: 'not-adjacent' };
  const rects = [...a.rects, ...b.rects];
  // nur über einen schmalen Hals verbunden (legNeckMin, Nutzer 11.12.2026): der Grundrissgenerator plant die Wohnung nicht
  const type0 = unitTypeForArea(fieldArea({ rects }) * (opts.niaRatio ?? 0.8));
  if (opts.legs !== false && sharedEdgeLength(a, b) < legNeckMin(type0) - EPS && fieldNeck({ rects }) < Math.min(fieldNeck(a), fieldNeck(b)) - 0.01) return { error: 'not-adjacent' };
  const type = unitTypeForArea(fieldArea({ rects }) * (opts.niaRatio ?? 0.8));
  const merged: TeilungField = { ...a, rects, unitType: type, nominalAreaM2: UNIT_SIZES[type].nominal };
  delete merged.upType;
  const fields = t.fields.filter((f) => f.id !== bId).map((f) => (f.id === aId ? merged : f));
  const next = markUserFields({ ...t, fields }, [aId]);
  return { teilung: next, fields: [aId] };
}

/** Wohnungstyp eines Felds setzen */
export function setTeilungFieldType(t: Teilung, id: string, unitType: UnitType): HandTeilungResult | { error: HandTeilungError } {
  const f = t.fields.find((x) => x.id === id);
  if (!f) return { error: 'not-found' };
  const fields = t.fields.map((x) => {
    if (x.id !== id) return x;
    const g: TeilungField = { ...x, unitType, nominalAreaM2: UNIT_SIZES[unitType].nominal };
    delete g.upType;
    return g;
  });
  return { teilung: markUserFields({ ...t, fields }, [id]), fields: [id] };
}

export type SweepError = 'no-boundary' | 'overlap' | 'too-small' | 'too-narrow' | 'split' | 'not-rectangular' | 'nothing';
/** Fläche (m²), die eine Wohnung beim Überstreichen mindestens behält */
const SWEEP_MIN_AREA = 12;
/** Reststreifen der abgebenden Wohnung unter dieser Breite (m) gehen mit (die Grenze springt an die nächste Kante, z. B. die Kernecke) */
const SWEEP_SLIVER = 0.9;

/**
 * Grenze zwischen zwei Wohnungen überstreichen (Nutzer 9.12.2026: L-förmige Wohnung am Kern – das schmale Stück neben dem Treppenhaus
 * blockierte jede Verschiebung mit „schmaler als 1,5 m“, die Grenze ließ sich nicht bis zur Kernecke oder darüber hinaus ziehen).
 * Statt eine Kachelkante zu verschieben (moveTeilungBoundaries), wechselt die überstrichene Fläche die Wohnung: der Streifen längs der
 * Grenze (Länge der Grenze, von ihr bis zur neuen Lage) geht von der Wohnung, in die die Grenze wandert, an die andere – über so viele
 * Kacheln, wie er trifft. Kerne, Galerien und Dritte bleiben unberührt (nur Fläche der abgebenden Wohnung wechselt), ein schmaler Streifen
 * zwischen beiden Wohnungen (Eckabschnitt) geht mit, wenn er frei ist. Reste der abgebenden Wohnung unter SWEEP_SLIVER gehen ebenfalls
 * mit. Die abgebende Wohnung muss zusammenhängend und mindestens SWEEP_MIN_AREA groß bleiben. Eine L-Wohnung behält einen planbaren
 * Hals (keepLegsPlanable, Nutzer 11.12.2026: die Grenze bleibt an der Mindestbreite stehen, bis der Schenkel ganz überstrichen ist;
 * `legs: false` schaltet das ab): Fehler 'too-narrow', wenn das nicht gelingt.
 */
export function sweepTeilungBoundary(t: Teilung, mv: { a: TeilungPt; b: TeilungPt; offset: number }, opts: { tol?: number; legs?: boolean } = {}): { teilung: Teilung; moved: string[] } | { error: SweepError } {
  const r = sweepRaw(t, mv, opts);
  if ('error' in r || opts.legs === false) return r;
  // L-Wohnungen planbar halten (keepLegsPlanable): die Grenze bleibt an der Mindestbreite des Halses stehen
  const kept = keepLegsPlanable(t, r, (s) => {
    const x = sweepRaw(t, { ...mv, offset: Math.trunc(mv.offset * s * 100) / 100 }, opts);
    return 'error' in x ? null : x;
  });
  return kept ?? { error: 'too-narrow' };
}

function sweepRaw(t: Teilung, mv: { a: TeilungPt; b: TeilungPt; offset: number }, opts: { tol?: number } = {}): { teilung: Teilung; moved: string[] } | { error: SweepError } {
  const tol = opts.tol ?? 0.35;
  const len = Math.hypot(mv.b.x - mv.a.x, mv.b.y - mv.a.y);
  if (!(len > 0.05) || !Number.isFinite(mv.offset)) return { error: 'no-boundary' };
  if (Math.abs(mv.offset) < 0.005) return { error: 'nothing' };
  const u = { x: (mv.b.x - mv.a.x) / len, y: (mv.b.y - mv.a.y) / len };
  const fr: Frame = { o: mv.a, u, n: { x: -u.y, y: u.x } };
  // Spiegeln, damit die Grenze immer nach +o wandert: dann gibt die Wohnung auf der +o-Seite ab
  const s = mv.offset > 0 ? 1 : -1;
  const off = Math.abs(mv.offset);
  const toL = (r: LRect): LRect => (s > 0 ? r : { t0: r.t0, t1: r.t1, o0: -r.o1, o1: -r.o0 });
  const fromL = toL; // Spiegelung ist ihre eigene Umkehrung
  const tiles = t.fields.map((f) => f.rects.map((ring) => { const r = rectIn(fr, ring); return r ? toL(r) : null; }));
  const overlapT = (r: LRect) => Math.min(r.t1, len) - Math.max(r.t0, 0);
  // Kacheln an der Grenze: abgebend (Körper auf +o, Kante bei 0), aufnehmend (Körper auf −o)
  const score = (pick: (r: LRect) => boolean) => {
    const m = new Map<number, number>();
    tiles.forEach((rs, fi) => rs.forEach((r) => { if (r && pick(r) && overlapT(r) > 0.3) m.set(fi, (m.get(fi) ?? 0) + overlapT(r)); }));
    return [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const li = score((r) => Math.abs(r.o0) <= tol && r.o1 > r.o0 + 0.01);
  const gi = score((r) => Math.abs(r.o1) <= tol && r.o0 < r.o1 - 0.01);
  if (li === undefined || gi === undefined || li === gi) return { error: 'no-boundary' };
  const loser = t.fields[li]!, gainer = t.fields[gi]!;
  if (tiles[li]!.some((r) => !r) || tiles[gi]!.some((r) => !r)) return { error: 'not-rectangular' };
  const L = tiles[li] as LRect[], G = tiles[gi] as LRect[];
  // Kante der aufnehmenden Wohnung an der Grenze (Eckabschnitt: Streifen zwischen beiden)
  const gEdge = Math.max(...G.filter((r) => Math.abs(r.o1) <= tol && overlapT(r) > 0.3).map((r) => r.o1));
  const box: LRect = { t0: 0, t1: len, o0: -tol - 0.01, o1: off };
  const inter = (a: LRect, b: LRect): LRect | null => {
    const r = { t0: Math.max(a.t0, b.t0), t1: Math.min(a.t1, b.t1), o0: Math.max(a.o0, b.o0), o1: Math.min(a.o1, b.o1) };
    return r.t1 - r.t0 > 0.01 && r.o1 - r.o0 > 0.01 ? r : null;
  };
  const minus = (a: LRect, b: LRect): LRect[] => {
    const x = inter(a, b);
    if (!x) return [a];
    const out: LRect[] = [];
    if (x.t0 > a.t0 + 0.01) out.push({ ...a, t1: x.t0 });
    if (x.t1 < a.t1 - 0.01) out.push({ ...a, t0: x.t1 });
    if (x.o0 > a.o0 + 0.01) out.push({ t0: x.t0, t1: x.t1, o0: a.o0, o1: x.o0 });
    if (x.o1 < a.o1 - 0.01) out.push({ t0: x.t0, t1: x.t1, o0: x.o1, o1: a.o1 });
    return out;
  };
  let gained: LRect[] = [];
  let kept: LRect[] = [];
  for (const r of L) {
    const x = inter(r, box);
    if (!x) { kept.push(r); continue; }
    gained.push(x);
    // Reste: schmale Streifen jenseits der neuen Lage gehen mit
    for (const rest of minus(r, box)) {
      const thin = rest.t0 >= x.t0 - 0.01 && rest.t1 <= x.t1 + 0.01 && rest.o0 >= x.o1 - 0.01 && rest.o1 - rest.o0 < SWEEP_SLIVER;
      if (thin) gained.push(rest); else kept.push(rest);
    }
  }
  if (!gained.length) return { error: 'overlap' };
  // freier Streifen zwischen beiden Wohnungen (Eckabschnitt) geht mit
  const lEdge = Math.min(...L.filter((r) => Math.abs(r.o0) <= tol && overlapT(r) > 0.3).map((r) => r.o0));
  if (lEdge - gEdge > 0.01) {
    const strip: LRect = { t0: Math.max(0, Math.min(...gained.map((r) => r.t0))), t1: Math.min(len, Math.max(...gained.map((r) => r.t1))), o0: gEdge, o1: lEdge };
    const others = [
      ...t.cores.map((c) => c.rect), ...(t.galleries ?? []).map((g) => g.rect), ...(t.corridors ?? []).map((g) => g.rect),
      ...t.fields.flatMap((f, fi) => (fi === li || fi === gi ? [] : f.rects)),
    ].map((ring) => { const r = rectIn(fr, ring); return r ? toL(r) : null; });
    if (strip.t1 - strip.t0 > 0.05 && others.every((o) => !o || !inter(o, { t0: strip.t0 + 0.01, t1: strip.t1 - 0.01, o0: strip.o0 + 0.01, o1: strip.o1 - 0.01 }))) gained.push(strip);
  }
  kept = mergeLRects(kept);
  gained = mergeLRects([...G, ...gained]);
  const area = (rs: LRect[]) => rs.reduce((a, r) => a + (r.t1 - r.t0) * (r.o1 - r.o0), 0);
  if (area(kept) < SWEEP_MIN_AREA) return { error: 'too-small' };
  if (!connected(kept) || !connected(gained)) return { error: 'split' };
  const ccwOf = (f: TeilungField) => (f.rects[0] ? signedArea(f.rects[0]) > 0 : true);
  const ring = (r: LRect, ccw: boolean) => ringIn(fr, fromL(r), ccw);
  const nl: TeilungField = { ...loser, rects: kept.map((r) => ring(r, ccwOf(loser))) };
  const ng: TeilungField = { ...gainer, rects: gained.map((r) => ring(r, ccwOf(gainer))) };
  const fields = t.fields.map((f, i) => (i === li ? nl : i === gi ? ng : f));
  return { teilung: markUserFields({ ...t, fields }, [loser.id, gainer.id]), moved: [loser.id, gainer.id] };
}

/** Rechtecke zusammenfassen, die eine ganze Kante teilen (gleiche Spanne längs bzw. quer) */
function mergeLRects(rs: LRect[]): LRect[] {
  const out = rs.map((r) => ({ ...r }));
  const near = (a: number, b: number) => Math.abs(a - b) < 0.01;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++)
      for (let j = i + 1; j < out.length && !changed; j++) {
        const a = out[i]!, b = out[j]!;
        let m: LRect | null = null;
        if (near(a.t0, b.t0) && near(a.t1, b.t1) && (near(a.o1, b.o0) || near(b.o1, a.o0))) m = { t0: a.t0, t1: a.t1, o0: Math.min(a.o0, b.o0), o1: Math.max(a.o1, b.o1) };
        else if (near(a.o0, b.o0) && near(a.o1, b.o1) && (near(a.t1, b.t0) || near(b.t1, a.t0))) m = { t0: Math.min(a.t0, b.t0), t1: Math.max(a.t1, b.t1), o0: a.o0, o1: a.o1 };
        if (m) { out.splice(j, 1); out[i] = m; changed = true; }
      }
  }
  return out;
}

/** hängen die Rechtecke über gemeinsame Kanten (≥ 0,5 m) zusammen? */
function connected(rs: readonly LRect[]): boolean {
  if (rs.length <= 1) return true;
  const touch = (a: LRect, b: LRect): boolean => {
    const ot = Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0), oo = Math.min(a.o1, b.o1) - Math.max(a.o0, b.o0);
    // bis 0,65 m Abstand: Streifen zwischen zwei Wohnungen im Eckabschnitt (closeGaps schließt ihn bei den Volumen)
    return (ot >= 0.5 && oo > -0.65) || (oo >= 0.5 && ot > -0.65);
  };
  const seen = new Set([0]);
  const todo = [0];
  while (todo.length) {
    const i = todo.pop()!;
    rs.forEach((r, j) => { if (!seen.has(j) && touch(rs[i]!, r)) { seen.add(j); todo.push(j); } });
  }
  return seen.size === rs.length;
}

/**
 * Flächenfaktoren der Wohnungen eines Abschnitts: Wohnfläche (NIA) bzw. Kennzahl GIA der Engine je m² Feldfläche der Teilung (die
 * Felder liegen innerhalb der Außenwände; die Engine zieht je Wohnung Wände ab). Aus den aktuellen Volumen eines Wohngeschosses;
 * ohne Volumen 0,95.
 */
export function teilungAreaFactors(b: Building, blockIndex: number): { nia: number; gia: number } {
  const det = b.detailing as DetailedDetailing | undefined;
  const t = det?.blocks?.[blockIndex]?.teilung as Teilung | undefined;
  const fields = t?.fields?.reduce((s, f) => s + fieldArea(f), 0) ?? 0;
  let nia = 0, gia = 0;
  const floor0 = (det?.meshDatas ?? []).find((m) => m.properties.blockIndex === blockIndex && m.properties.type === 'apartment')?.properties.floorIndex;
  for (const m of det?.meshDatas ?? []) {
    const p = m.properties;
    if (p.blockIndex !== blockIndex || p.type !== 'apartment' || p.floorIndex !== floor0) continue;
    nia += p.netInternalArea || 0;
    gia += p.grossInternalArea || 0;
  }
  const ok = (r: number) => (r > 0.6 && r <= 1.3 ? r : 0.95);
  return fields > 0 && nia > 0 ? { nia: ok(nia / fields), gia: ok(gia / fields) } : { nia: 0.95, gia: 0.95 };
}

/** Wohnfläche je m² Feldfläche (für den Typ nach Fläche beim Teilen und Zusammenlegen) */
export function teilungNiaRatio(b: Building, blockIndex: number): number {
  return teilungAreaFactors(b, blockIndex).nia;
}

/**
 * Vieleck bis an den Umriss ziehen: jede Kante, vor der (nach außen, ≤ `maxGap`) eine parallele Umrisskante liegt, die sie auf mindestens
 * der halben Länge (höchstens 0,5 m) begleitet, rückt auf diese; die Ecken sind die Schnittpunkte der verschobenen Kanten. Gilt das
 * Ergebnis nicht (kleiner, Drehsinn gewechselt, Ecke weiter als 3 × maxGap gewandert), bleibt die Kachel.
 */
function extendPolygonToOutline(ring: readonly TeilungPt[], edges: readonly [TeilungPt, TeilungPt][], maxGap: number): TeilungPt[] {
  const n = ring.length;
  if (n < 3) return [...ring];
  const sgn = signedArea(ring) > 0 ? 1 : -1;
  const lines = ring.map((p, i) => {
    const q = ring[(i + 1) % n]!;
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    const u = l > EPS ? { x: (q.x - p.x) / l, y: (q.y - p.y) / l } : { x: 1, y: 0 };
    const out = { x: u.y * sgn, y: -u.x * sgn };
    let d = 0;
    if (l > 0.3)
      for (const [a, b] of edges) {
        const el = Math.hypot(b.x - a.x, b.y - a.y);
        if (el < EPS || Math.abs(((b.x - a.x) * u.y - (b.y - a.y) * u.x) / el) > 0.02) continue;
        const oa = (a.x - p.x) * out.x + (a.y - p.y) * out.y, ob = (b.x - p.x) * out.x + (b.y - p.y) * out.y;
        if (Math.abs(oa - ob) > 0.02) continue;
        const o = (oa + ob) / 2;
        if (o <= 0.01 || o > maxGap) continue;
        const ta = (a.x - p.x) * u.x + (a.y - p.y) * u.y, tb = (b.x - p.x) * u.x + (b.y - p.y) * u.y;
        if (Math.min(l, Math.max(ta, tb)) - Math.max(0, Math.min(ta, tb)) < Math.min(0.5, l / 2)) continue;
        if (!d || o < d) d = o;
      }
    return { p: { x: p.x + out.x * d, y: p.y + out.y * d }, u, d };
  });
  if (lines.every((x) => !x.d)) return [...ring];
  const res = ring.map((v, i) => {
    const A = lines[(i + n - 1) % n]!, B = lines[i]!;
    const den = A.u.x * B.u.y - A.u.y * B.u.x;
    if (Math.abs(den) < 1e-6) {
      const d = Math.max(A.d, B.d), out = { x: B.u.y * sgn, y: -B.u.x * sgn };
      return { x: round(v.x + out.x * d), y: round(v.y + out.y * d) };
    }
    const s2 = ((B.p.x - A.p.x) * B.u.y - (B.p.y - A.p.y) * B.u.x) / den;
    return { x: round(A.p.x + A.u.x * s2), y: round(A.p.y + A.u.y * s2) };
  });
  const a0 = signedArea(ring), a1 = signedArea(res);
  if (Math.sign(a0) !== Math.sign(a1) || Math.abs(a1) < Math.abs(a0) - EPS) return [...ring];
  if (res.some((p, i) => Math.hypot(p.x - ring[i]!.x, p.y - ring[i]!.y) > maxGap * 3)) return [...ring];
  return res;
}

/**
 * Kacheln bis an den Umriss des Abschnitts ziehen: Die Teilung endet an der Innenseite der Außen- bzw. Haustrennwand, die
 * Wohnungsvolumen der Engine reichen bis an die Außenkante (Bruttofläche). Eine Kachelseite, vor der im Abstand ≤ `maxGap` eine
 * parallele Kante des Umrisses liegt, wird auf diese Kante gelegt.
 */
export function extendToOutline(rects: readonly TeilungPt[][], outline: readonly (readonly [number, number])[][], maxGap = 0.8): TeilungPt[][] {
  const edges: [TeilungPt, TeilungPt][] = [];
  for (const r of outline) for (let i = 0; i < r.length; i++) edges.push([{ x: r[i]![0], y: r[i]![1] }, { x: r[(i + 1) % r.length]![0], y: r[(i + 1) % r.length]![1] }]);
  return rects.map((ring) => {
    const fr = frameOf(ring, { x: 1, y: 0 });
    const r = fr && rectIn(fr, ring);
    // schiefe Kachel (Eckabschnitt, Schnitt an der schiefen Ecke): Kanten einzeln an den Umriss schieben – sonst behält die
    // Nachbarwohnung den Streifen zwischen Kachel und Fassade (Nutzer 13.12.2026: „merkwürdiger schmaler Reststreifen an der Fassade“)
    if (!fr || !r) return extendPolygonToOutline(ring, edges, maxGap);
    const out = { ...r };
    for (const [a, b] of edges) {
      const ta = along(fr, a), tb = along(fr, b), oa = across(fr, a), ob = across(fr, b);
      if (Math.abs(oa - ob) < 0.02) {
        // parallel zur t-Achse: unten / oben
        const o = (oa + ob) / 2;
        const lo = Math.min(ta, tb), hi = Math.max(ta, tb);
        if (Math.min(hi, r.t1) - Math.max(lo, r.t0) < Math.min(0.5, (r.t1 - r.t0) / 2)) continue;
        if (o > r.o1 + EPS && o - r.o1 <= maxGap) out.o1 = Math.max(out.o1, o);
        if (o < r.o0 - EPS && r.o0 - o <= maxGap) out.o0 = Math.min(out.o0, o);
      } else if (Math.abs(ta - tb) < 0.02) {
        const t = (ta + tb) / 2;
        const lo = Math.min(oa, ob), hi = Math.max(oa, ob);
        if (Math.min(hi, r.o1) - Math.max(lo, r.o0) < Math.min(0.5, (r.o1 - r.o0) / 2)) continue;
        if (t > r.t1 + EPS && t - r.t1 <= maxGap) out.t1 = Math.max(out.t1, t);
        if (t < r.t0 - EPS && r.t0 - t <= maxGap) out.t0 = Math.min(out.t0, t);
      }
    }
    return ringIn(fr, out, signedArea(ring) > 0);
  });
}

/**
 * Schmale Lücken zwischen Wohnungen schließen (Eckabschnitte: die Engine schlägt den Streifen an der Ecke einer Wohnung zu): eine
 * Kachelseite, vor der im Abstand ≤ `maxGap` die parallele Seite einer Kachel einer anderen Wohnung liegt, rückt bis an diese heran –
 * sofern der Streifen dazwischen frei ist (kein Kern, keine Galerie, keine andere Kachel). Reihenfolge der Felder: die erste Wohnung
 * bekommt den Streifen, die zweite findet danach keine Lücke mehr.
 */
export function closeGaps(fields: readonly TeilungPt[][][], obstacles: readonly TeilungPt[][], maxGap = 0.8): TeilungPt[][][] {
  const out = fields.map((rs) => rs.map((r) => r.map((p) => ({ ...p }))));
  const overlapArea = (fr: Frame, a: LRect, ring: readonly TeilungPt[]): number => {
    const ts = ring.map((p) => along(fr, p)), os = ring.map((p) => across(fr, p));
    const b = { t0: Math.min(...ts), t1: Math.max(...ts), o0: Math.min(...os), o1: Math.max(...os) };
    return Math.max(0, Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0)) * Math.max(0, Math.min(a.o1, b.o1) - Math.max(a.o0, b.o0));
  };
  for (let fi = 0; fi < out.length; fi++) {
    for (let ri = 0; ri < out[fi]!.length; ri++) {
      const ring = out[fi]![ri]!;
      const fr = frameOf(ring, { x: 1, y: 0 });
      const r = fr && rectIn(fr, ring);
      if (!fr || !r) continue;
      // auch Lücken zu einer anderen Kachel derselben Wohnung (Eckabschnitt: sonst zerfällt ihr Umriss in zwei Stücke und eines fehlt)
      const others = out.flatMap((rs, j) => (j === fi ? rs.filter((_, k) => k !== ri) : rs));
      const cur = { ...r };
      for (const side of ['o0', 'o1', 't0', 't1'] as const) {
        let best: number | null = null;
        for (const q of others) {
          const qr = rectIn(fr, q);
          if (!qr) continue;
          const alongT = side === 'o0' || side === 'o1';
          const ov = alongT ? Math.min(qr.t1, cur.t1) - Math.max(qr.t0, cur.t0) : Math.min(qr.o1, cur.o1) - Math.max(qr.o0, cur.o0);
          if (ov < Math.min(0.5, alongT ? (cur.t1 - cur.t0) / 2 : (cur.o1 - cur.o0) / 2)) continue;
          const edge = side === 'o0' ? qr.o1 : side === 'o1' ? qr.o0 : side === 't0' ? qr.t1 : qr.t0;
          const gap = side === 'o0' || side === 't0' ? cur[side] - edge : edge - cur[side];
          if (gap <= 0.01 || gap > maxGap) continue;
          if (best === null || Math.abs(edge - cur[side]) < Math.abs(best - cur[side])) best = edge;
        }
        if (best === null) continue;
        const strip: LRect = side === 'o0' ? { ...cur, o1: cur.o0, o0: best } : side === 'o1' ? { ...cur, o0: cur.o1, o1: best } : side === 't0' ? { ...cur, t1: cur.t0, t0: best } : { ...cur, t0: cur.t1, t1: best };
        const inner: LRect = { t0: strip.t0 + 0.01, t1: strip.t1 - 0.01, o0: strip.o0 + 0.01, o1: strip.o1 - 0.01 };
        if ([...obstacles, ...others].some((q) => overlapArea(fr, inner, q) > 0.01)) continue;
        cur[side] = best;
      }
      out[fi]![ri] = ringIn(fr, cur, signedArea(ring) > 0);
    }
  }
  return out;
}

/** Umriss des Abschnitts (Unterseite seines Blockvolumens), gebäude-lokal */
function blockOutline(b: Building, blockIndex: number): [number, number][][] {
  const det = b.detailing as DetailedDetailing;
  const m = (det.meshDatas ?? []).find((x) => x.properties.blockIndex === blockIndex && x.properties.type === 'block-volume');
  if (!m?.mesh?.positions?.length) return [];
  return boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices));
}

type MP = ReturnType<typeof polygonClipping.union>;
/** auf Millimeter gerundet: polygon-clipping scheitert sonst an fast deckungsgleichen Kanten */
const mm = (v: number): number => Math.round(v * 1000) / 1000;
const mpOfRing = (r: readonly TeilungPt[]): MP => [[[...r, r[0]!].map((p) => [mm(p.x), mm(p.y)] as [number, number])]];
const mpOfRingXY = (r: readonly (readonly [number, number])[]): MP => [[[...r, r[0]!].map(([x, y]) => [mm(x), mm(y)] as [number, number])]];
const mpArea = (m: MP): number => m.reduce((s, pg) => s + pg.reduce((t, ring, k) => t + (k ? -1 : 1) * Math.abs(signedArea(ring.slice(0, -1).map(([x, y]) => ({ x, y })))), 0), 0);

/**
 * Wohnungsformen behalten (Nutzer 10.12.2026: „nach dem Verschieben in einer Ecke ohne 90° werden die Wohnungen plötzlich
 * rechtwinklig“): Die Kacheln der Teilung sind achsparallel, die Wohnungsvolumen der Engine folgen dem schiefen Umriss. Neu gebaut
 * wird deshalb nicht aus den Kacheln allein, sondern aus den bisherigen Wohnungen: jede behält ihre Form, abzüglich der Kacheln der
 * übrigen Wohnungen, zuzüglich ihrer eigenen – es wechselt nur die Fläche, die die Bearbeitung verschoben hat. Bisherige Wohnungen
 * gehören dem Feld, dessen Kacheln sie am meisten überdecken. Ergebnis je Feld ein Umriss (größtes Stück, im Umriss des Abschnitts),
 * null, wenn es nicht gelingt (dann gilt der Umriss der Kacheln).
 */
/**
 * T-Stöße auflösen: Eckpunkte, die auf einer Kante eines anderen Rings liegen (≤ 1 mm), werden dort als Punkt eingefügt – sonst
 * vereinigt polygon-clipping aneinanderstoßende Wohnungen nicht zu einem Stück
 */
function withTJunctions(units: [number, number][][][]): [number, number][][][] {
  const pts = units.flat(2);
  return units.map((rings) =>
    rings.map((r) =>
      r.flatMap((a, i) => {
        const b = r[(i + 1) % r.length]!;
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
        if (L2 < 1e-6) return [a];
        const on = pts
          .map((p) => ({ p, t: ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 }))
          .filter(({ p, t }) => t > 1e-4 && t < 1 - 1e-4 && Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / Math.sqrt(L2) < 0.001)
          .sort((x, y) => x.t - y.t)
          .map(({ p }) => p)
          .filter((p, k, arr) => k === 0 || p[0] !== arr[k - 1]![0] || p[1] !== arr[k - 1]![1]);
        return [a, ...on];
      })
    )
  );
}
type Shaped = { poly: TeilungPt[]; nia: number; gia: number } | null;
/** Punkte bis 2 cm zusammenlegen, Punkte auf einer Geraden weglassen */
function cleanRing(r: TeilungPt[]): TeilungPt[] {
  let pts = r.filter((p, i) => { const q = r[(i + 1) % r.length]!; return Math.hypot(q.x - p.x, q.y - p.y) > 0.02; });
  for (let pass = 0; pass < 3; pass++) {
    pts = pts.filter((p, i) => {
      const a = pts[(i + pts.length - 1) % pts.length]!, c = pts[(i + 1) % pts.length]!;
      const l = Math.hypot(c.x - a.x, c.y - a.y);
      return l < EPS || Math.abs((c.x - a.x) * (p.y - a.y) - (c.y - a.y) * (p.x - a.x)) / l > 0.01;
    });
  }
  return pts;
}
/**
 * Zacken ohne Breite aus einem Ring nehmen: der Rand läuft zu einer alten Volumenkante und auf demselben Weg zurück (Darmstadt Haus 3,
 * 14.12.2026: die Wohnung zerfiel dort in der Grundrissansicht in drei Stücke, dazwischen 10 m² Loch)
 */
function despike(r0: TeilungPt[]): TeilungPt[] {
  let r = r0;
  for (let guard = 0; guard < 4 * r0.length + 8 && r.length > 3; guard++) {
    // Punkte unter 1 cm zusammenlegen
    const m: TeilungPt[] = [];
    for (const p of r) if (!m.length || Math.hypot(p.x - m[m.length - 1]!.x, p.y - m[m.length - 1]!.y) >= 0.01) m.push(p);
    while (m.length > 1 && Math.hypot(m[0]!.x - m[m.length - 1]!.x, m[0]!.y - m[m.length - 1]!.y) < 0.01) m.pop();
    // Spitze: Vorgänger und Nachfolger fallen zusammen oder der Rand kehrt um (Richtungen fast entgegengesetzt, kaum Fläche)
    let cut = -1;
    for (let i = 0; i < m.length && cut < 0; i++) {
      const a = m[(i + m.length - 1) % m.length]!, p = m[i]!, c = m[(i + 1) % m.length]!;
      const ux = p.x - a.x, uy = p.y - a.y, vx = c.x - p.x, vy = c.y - p.y;
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu < 1e-9 || lv < 1e-9) { cut = i; break; }
      const dot = (ux * vx + uy * vy) / (lu * lv);
      const crossH = Math.abs(ux * vy - uy * vx) / Math.max(lu, lv);
      if (dot < -0.99 && crossH < 0.01) cut = i;
    }
    if (cut < 0) return m.length >= 3 ? m : r0;
    r = [...m.slice(0, cut), ...m.slice(cut + 1)];
  }
  return r.length >= 3 ? r : r0;
}
function keepUnitShapes(b: Building, blockIndex: number, tiles: readonly TeilungPt[][][], outline: [number, number][][]): Shaped[] | null {
  const det = b.detailing as DetailedDetailing;
  const apts = (det.meshDatas ?? []).filter((m) => m.properties.blockIndex === blockIndex && m.properties.type === 'apartment' && m.mesh?.positions?.length);
  if (!apts.length) return null;
  const f0 = Math.min(...apts.map((m) => m.properties.floorIndex ?? 0));
  try {
    const floor0 = apts.filter((m) => (m.properties.floorIndex ?? 0) === f0);
    const old: MP[] = withTJunctions(floor0.map((m) => boundaryRings(bottomTriangles(m.mesh.positions, m.mesh.indices)).map((r) => r.map(([x, y]) => [mm(x), mm(y)] as [number, number])))).map((rs) => rs.flatMap((r) => mpOfRingXY(r)));
    const oldA = old.map(mpArea);
    // Wohn- und Kennfläche je m² Umriss (bisherige Wohnungen des Geschosses)
    const sumA = oldA.reduce((x, y) => x + y, 0) || 1;
    const rNia = floor0.reduce((x, m) => x + (m.properties.netInternalArea ?? 0), 0) / sumA;
    const rGia = floor0.reduce((x, m) => x + (m.properties.grossInternalArea ?? 0), 0) / sumA;
    const own: MP[] = tiles.map((rs) => {
      const ok = rs.filter((r) => r.length >= 3 && Math.abs(signedArea(r)) > EPS);
      if (!ok.length) return [];
      // Ecken einer Kachel auf der Kante einer anderen (an den Umriss gezogene schiefe Kachel neben der Fugenkachel) als Punkt einfügen:
      // sonst trennt polygon-clipping die Kacheln an einer Haarfuge und die Wohnung zerfällt in zwei Stücke
      const xy = withTJunctions(ok.map((r) => [r.map((p) => [mm(p.x), mm(p.y)] as [number, number])]));
      return polygonClipping.union(...(xy.map((rs) => mpOfRingXY(rs[0]!)) as [MP, ...MP[]]));
    });
    // bisherige Wohnung → Feld mit der größten Überdeckung
    const base: MP[][] = tiles.map(() => []);
    const baseIdx: number[][] = tiles.map(() => []);
    for (const [oi, o] of old.entries()) {
      let best = -1, bestA = 0.5;
      own.forEach((m, i) => { if (!m.length) return; const a = mpArea(polygonClipping.intersection(o, m)); if (a > bestA) { bestA = a; best = i; } });
      if (best >= 0) { base[best]!.push(o); baseIdx[best]!.push(oi); }
    }
    const shell: MP = outline.flatMap((r) => mpOfRingXY(r));
    const all: MP = polygonClipping.union(...(old as [MP, ...MP[]]));
    /** Form einer Wohnung; `own0` sind die Kacheln (beim Wiederholen um Zehntelmillimeter versetzt) */
    const shapeOne = (i: number, own0: MP[]): Shaped => {
      const others = own0.filter((m, j) => j !== i && m.length);
      const mine: MP = base[i]!.length ? polygonClipping.union(...(base[i]! as [MP, ...MP[]])) : [];
      // neu = (eigene bisherige − Kacheln der übrigen) ∪ (eigene Kacheln ∩ übrige bisherige), gerechnet nur mit Differenzen:
      // alle bisherigen − Kacheln der übrigen − (übrige bisherige − eigene Kacheln); eine Vereinigung aneinanderstoßender Stücke
      // gerät polygon-clipping bei fast deckungsgleichen Kanten in zwei Teile
      const foreign = old.filter((_, oi) => !baseIdx[i]!.includes(oi));
      let m: MP;
      if (!mine.length) m = own0[i]!;
      else {
        const rest: MP = foreign.length ? polygonClipping.difference(polygonClipping.union(...(foreign as [MP, ...MP[]])), own0[i]!) : [];
        m = polygonClipping.difference(all, ...others, ...(rest.length ? [rest] : []));
      }
      m = polygonClipping.intersection(m, shell);
      // Stücke, die nur wegen Rundung getrennt herauskommen, zusammenlegen
      if (m.length > 1) {
        const cm = (v: number) => Math.round(v * 100) / 100;
        const pieces = m.map((pg) => [pg[0]!.map(([x, y]) => [cm(x), cm(y)] as [number, number])]).filter((pg) => Math.abs(signedArea(pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y })))) > 0.01);
        if (pieces.length > 1) m = polygonClipping.union(...(pieces.map((pg) => [pg]) as [MP, ...MP[]]));
      }
      // weiter in Stücken (Haarfuge zwischen alter Volumenkante und neuer Kachelkante): nur das größte zu nehmen ließ den Rest als Loch
      // stehen (Nutzer 14.12.2026, Darmstadt Haus 3: 6 m² nach dem zweiten Verschieben) – dann gelten die Kacheln der Wohnung selbst
      if (m.filter((pg) => mpArea([pg]) > 0.2).length > 1) {
        const tilesM = polygonClipping.intersection(own0[i]!, shell);
        const one = (x: MP): boolean => x.filter((pg) => mpArea([pg]) > 0.2).length === 1;
        // die Kacheln verbinden die Stücke; ohne Flächenverlust (Kacheln reichen nicht überall bis an den Umriss)
        const joined = polygonClipping.union(m, tilesM);
        if (one(tilesM) && mpArea(tilesM) >= mpArea(m) - 0.2) m = tilesM;
        else if (one(joined)) m = polygonClipping.difference(joined, ...others);
      }
      // kaum verändert (Zentimeter zwischen Kachel- und Volumenkante): die bisherige Form bleibt
      const one0 = baseIdx[i]!.length === 1 ? baseIdx[i]![0]! : -1;
      if (one0 >= 0 && Math.abs(mpArea(m) - oldA[one0]!) < 0.5) {
        // nur Haarbreite zählt als unverändert (unter 3 cm dick): ein verschobener Grenzknick mit 0,48 m² blieb sonst als Loch stehen
        // (Darmstadt Haus 1, 14.12.2026)
        let thin = false;
        try {
          const sym = [...polygonClipping.difference(m, mine), ...polygonClipping.difference(mine, m)];
          thin = sym.every((pg) => {
            const r = pg[0]!;
            let per = 0;
            for (let q = 0; q < r.length - 1; q++) per += Math.hypot(r[q + 1]![0] - r[q]![0], r[q + 1]![1] - r[q]![1]);
            return (2 * mpArea([pg])) / Math.max(per, 1e-9) < 0.03;
          });
        } catch {
          // Rechnung bricht ab: unverändert nur bei (fast) gleicher Fläche – sonst blieb ein übergebener Streifen als Loch stehen
          thin = Math.abs(mpArea(m) - oldA[one0]!) < 0.05;
        }
        if (thin) m = mine;
      }
      const best = m.map((pg) => despike(pg[0]!.slice(0, -1).map(([x, y]) => ({ x: round(x), y: round(y) })))).sort((a, c) => Math.abs(signedArea(c)) - Math.abs(signedArea(a)))[0];
      if (!best || best.length < 3) return null;
      const poly = cleanRing(signedArea(best) < 0 ? best.reverse() : best);
      if (poly.length < 3) return null;
      // unverändert (eine bisherige Wohnung, gleiche Fläche): ihre Flächen bleiben; sonst nach Umrissfläche
      const a = Math.abs(signedArea(poly));
      const one = baseIdx[i]!.length === 1 ? baseIdx[i]![0]! : -1;
      if (one >= 0 && Math.abs(oldA[one]! - a) < 0.05) return { poly, nia: floor0[one]!.properties.netInternalArea ?? a * rNia, gia: floor0[one]!.properties.grossInternalArea ?? a * rGia };
      // sonst anteilig nach den bisherigen Wohnungen, deren Fläche sie übernimmt (die Summe bleibt erhalten)
      let nia = 0, gia = 0, covered = 0;
      const pm = mpOfRing(poly);
      old.forEach((o, oi) => {
        const x = mpArea(polygonClipping.intersection(pm, o));
        if (x < 0.01 || !(oldA[oi]! > 0)) return;
        covered += x;
        nia += (x * (floor0[oi]!.properties.netInternalArea ?? oldA[oi]! * rNia)) / oldA[oi]!;
        gia += (x * (floor0[oi]!.properties.grossInternalArea ?? oldA[oi]! * rGia)) / oldA[oi]!;
      });
      nia += Math.max(0, a - covered) * rNia;
      gia += Math.max(0, a - covered) * rGia;
      return { poly, nia: round(nia), gia: round(gia) };
    };
    // polygon-clipping bricht bei fast deckungsgleichen Kanten ab („Unable to complete output ring“, Darmstadt Haus 1 Eckabschnitt):
    // mit versetzten Kacheln erneut rechnen statt auf die Notform (nur Kacheln, ohne Umriss) zu fallen – die ließ 24 m² als Loch stehen
    const shift = (mp: MP, dx: number, dy: number): MP => mp.map((pg) => pg.map((r) => r.map(([x, y]) => [x + dx, y + dy] as [number, number])));
    const shapes = tiles.map((_, i): Shaped => {
      if (!own[i]!.length) return null;
      for (const [dx, dy] of [[0, 0], [2e-4, 0], [0, 2e-4], [-2e-4, 2e-4], [3e-4, -2e-4]] as const) {
        try {
          return shapeOne(i, dx || dy ? own.map((m, j) => (j === i ? shift(m, dx, dy) : m)) : own);
        } catch {
          /* nächster Versatz */
        }
      }
      return null;
    });
    // Nachlauf: bisherige Wohnfläche, die danach keiner Wohnung gehört (Inseln, die eine Wohnung als kleineres Stück verlor), geht an
    // die angrenzende Wohnung mit der längsten gemeinsamen Kante – sonst stand sie als Loch im Grundriss (Darmstadt, 14.12.2026)
    try {
      const polys = shapes.map((sh) => (sh ? mpOfRing(sh.poly) : null));
      const have = polys.filter((m): m is MP => !!m);
      if (have.length) {
        const left = polygonClipping.difference(polygonClipping.intersection(all, shell), ...have);
        for (const pg of left) {
          const a = mpArea([pg]);
          if (a < 0.02) continue;
          const ring = pg[0]!.slice(0, -1).map(([x, y]) => ({ x, y }));
          let bi = -1, bl = 0.3;
          shapes.forEach((sh, i) => { if (!sh) return; const l = contactLen(ring, sh.poly); if (l > bl) { bl = l; bi = i; } });
          const sh = bi >= 0 ? shapes[bi] : null;
          if (!sh) continue;
          const u = polygonClipping.union(polys[bi]!, [pg]);
          if (u.length !== 1 || u[0]!.length !== 1) continue;
          const nr = despike(u[0]![0]!.slice(0, -1).map(([x, y]) => ({ x: round(x), y: round(y) })));
          const poly = cleanRing(signedArea(nr) < 0 ? nr.reverse() : nr);
          if (poly.length < 3) continue;
          shapes[bi] = { poly, nia: round(sh.nia + a * rNia), gia: round(sh.gia + a * rGia) };
          polys[bi] = mpOfRing(poly);
        }
      }
    } catch {
      /* Formen bleiben, wie sie sind */
    }
    return shapes;
  } catch {
    return null;
  }
}

/**
 * Wohnungsvolumen eines Abschnitts aus den Feldern seiner Teilung (je Wohngeschoss ein Prisma je Feld, Typ des Felds, Wohnfläche =
 * Umrissfläche × Verhältnis des Abschnitts). Der Abschnitt merkt keinen Grundriss (floorplanKey bleibt, wie er war). Ohne Teilung,
 * ohne Wohngeschoss oder ohne gültiges Feld bleibt das Gebäude unverändert.
 */
export function applyTeilungVolumes(b: Building, blockIndex: number): Building {
  const det = b.detailing as DetailedDetailing | undefined;
  if (det?.type !== 'detailed') return b;
  const bl = det.blocks[blockIndex];
  const t0 = bl?.teilung as Teilung | undefined;
  if (!bl || !t0?.fields?.length) return b;
  // gespeicherte Teilungen mit Splittern aus älteren Bearbeitungen (vor 15.12.2026) ohne Loch bauen
  const t = t0.user ? tidyTeilungFields(t0) : t0;
  const k = teilungAreaFactors(b, blockIndex);
  const outline = blockOutline(b, blockIndex);
  const giaOf: number[] = [];
  const obstacles = [...t.cores.map((c) => c.rect), ...(t.galleries ?? []).map((g) => g.rect), ...(t.corridors ?? []).map((g) => g.rect)];
  const closed = closeGaps(t.fields.map((f) => f.rects), obstacles);
  const tiles = t.fields.map((f, i) => (outline.length ? extendToOutline(closed[i]!, outline) : closed[i]!));
  const shaped = outline.length ? keepUnitShapes(b, blockIndex, tiles, outline) : null;
  const units = t.fields.flatMap((f, i) => {
    const sh = shaped?.[i];
    const poly = sh?.poly ?? fieldOutline({ rects: tiles[i]! });
    if (!poly) return [];
    giaOf.push(sh ? round(sh.gia) : round(fieldArea(f) * k.gia));
    return [{ unitType: f.unitType, polygon: poly, woflvM2: sh ? round(sh.nia) : round(fieldArea(f) * k.nia) }];
  });
  if (!units.length) return b;
  const res = adoptFloorplan({ building: b, blocks: [{ blockIndex, key: 'teilung', units }] });
  const out = res.success ? (res.plotraObjects[0] as Building | undefined) : undefined;
  if (!out || res.messages.length) return b;
  const od = out.detailing as DetailedDetailing;
  // Kennzahl GIA wie die Engine (Faktor auf die Feldfläche); adoptFloorplan setzt die Umrissfläche bis an die Außenkante
  const meshDatas = (od.meshDatas ?? []).map((m) =>
    m.properties.blockIndex === blockIndex && m.properties.type === 'apartment' && giaOf[m.properties.unitIndex] !== undefined ? { ...m, properties: { ...m.properties, grossInternalArea: giaOf[m.properties.unitIndex]! } } : m
  );
  const blocks = od.blocks.map((x, i) => {
    if (i !== blockIndex) return x;
    const { floorplanKey: _k, ...rest } = x;
    void _k;
    return bl.floorplanKey ? { ...rest, floorplanKey: bl.floorplanKey } : rest;
  });
  return { ...out, detailing: { ...od, blocks, meshDatas } };
}
