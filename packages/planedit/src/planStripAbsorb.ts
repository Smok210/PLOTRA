/**
 * Flurstreifen aufnehmen (Nutzer 29.11.2026): eine Raumwand wird über ihren Spielraum hinaus auf eine feste Wand (Treppenhaus-, Außen-,
 * Trenn- oder Schachtwand) gezogen, dazwischen liegt nur ein Streifen von Diele bzw. Flur derselben Wohnung. Gemeint ist: der Raum
 * reicht bis an die feste Wand, der Flur davor entfällt. Statt die Wand 0,60 m vor der festen Wand anzuhalten (planWall.ts
 * wallMoveRange), wird daraus eine Folge der bestehenden Operationen:
 *
 *   1. wall.draw  – wo der Flur über die Raumseite hinaus weiterläuft, eine Querwand in der Flucht der Raumwand bis an die feste Wand
 *                   (mit Tür: der verbleibende Flur erschließt den Raum weiter);
 *   2. wall.remove – die Wände des Raums auf dieser Linie (clean: Reste gehen mit); Streifen und Raum werden ein Raum;
 *   3. room.set   – falls dabei der Flur „gewinnt“ (größer), bekommt der Raum wieder Art und Namen des gezogenen Raums.
 *
 * Abgelehnt (null mit Grund), wenn der Streifen nicht frei ist (andere Wände darin), die feste Wand die Raumseite nicht ganz deckt, auf
 * dem Streifen eine Wohnungstür bzw. eine Tür zu einem dritten Raum sitzt, oder die Operationen nicht greifen. Rein und deterministisch.
 */
import { fpModelToBuilding, type FpModel, type FpModelPt, type FpModelWall, type FpVariant } from './floorPlanDto.js';
import { applyPlanOps } from './planEdit.js';
import type { PlanOp } from './planEditTypes.js';
import { faceAt, graphAndFaces } from './planGraph/faces.js';
import { isMovableWall, wallChain, MIN_CLEAR_M } from './planWall.js';

/** Räume, deren Streifen aufgenommen werden darf (Erschließung der Wohnung) */
const STRIP_TYPES: ReadonlySet<string> = new Set(['DIELE', 'FLUR']);
/** so nah (m, lichte Weite) muss die Wand an die feste Wand gezogen sein, damit die Absicht gilt */
const REACH_M = 0.3;
/**
 * Schmaler Streifen (lichte Weite bis hierher, m) eines beliebigen Raums vor einer beliebigen Wand (Nutzer 11.12.2026: Innenwand der
 * Wohnküche läuft mit leichtem Versatz den ganzen Flur entlang – „nach links auf die Wohnungstrennwand schieben, um den Flur zu
 * verbreitern“): der gezogene Raum nimmt ihn auf; unter der Mindestweite ist der Streifen ohnehin nicht nutzbar
 */
const SLIVER_M = MIN_CLEAR_M;
/** Toleranzen: auf einer Linie, Überdeckung */
const LINE_M = 0.02;
const COVER_M = 0.05;

export type StripAbsorbReason = 'nostrip' | 'notfixed' | 'notcovered' | 'busy' | 'entrance' | 'door' | 'failed';
export interface StripAbsorbPlan {
  ops: PlanOp[];
  /** gezogener Raum (bleibt), aufgenommener Flur (wird kleiner bzw. entfällt) */
  into: string;
  from: string;
  intoLabel: string;
  fromLabel: string;
  /** neue Fläche des Raums (m², aus dem Wandgraphen) */
  areaM2: number;
  /** schmaler Streifen eines anderen Raums (keine Flurtür) */
  sliver?: boolean;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
type Ax = { a: FpModelPt; ex: number; ey: number; len: number };
const axisOf = (w: Pick<FpModelWall, 'a' | 'b'>): Ax => {
  const ex = w.b[0] - w.a[0], ey = w.b[1] - w.a[1], len = Math.hypot(ex, ey);
  return { a: w.a, ex: len > 0 ? ex / len : 0, ey: len > 0 ? ey / len : 0, len };
};
const loc = (ax: Ax, p: FpModelPt): { t: number; o: number } => ({ t: (p[0] - ax.a[0]) * ax.ex + (p[1] - ax.a[1]) * ax.ey, o: -(p[0] - ax.a[0]) * ax.ey + (p[1] - ax.a[1]) * ax.ex });
const at = (ax: Ax, t: number, o: number): FpModelPt => [r4(ax.a[0] + ax.ex * t - ax.ey * o), r4(ax.a[1] + ax.ey * t + ax.ex * o)];
const parallel = (a: Ax, b: Ax): boolean => Math.abs(a.ex * b.ey - a.ey * b.ex) < 0.02;

/**
 * Plan für das Aufnehmen des Flurstreifens, wenn die Wand `wallId` um `raw` (längs ihrer linken Normalen, m) gezogen wird; `prior` =
 * Bearbeitungsstand. `newId(seed)` liefert Kennungen neuer Wände (eindeutig im Abschnitt). Ergebnis oder der Grund, warum nicht.
 */
export function stripAbsorbPlan(variant: FpVariant, prior: readonly PlanOp[], wallId: string, raw: number, newId: (seed: string) => string): StripAbsorbPlan | { reason: StripAbsorbReason } {
  const res0 = applyPlanOps(variant, prior);
  const part = res0.parts?.find((p) => p.walls.some((w) => w.id === wallId));
  const w0 = part?.walls.find((w) => w.id === wallId);
  if (!part || !w0 || !isMovableWall(w0) || !(Math.abs(raw) > 1e-3)) return { reason: 'nostrip' };
  const c = wallChain(part, wallId, { line: true });
  if (!c) return { reason: 'nostrip' };
  const ax = axisOf(w0);
  const sign = Math.sign(raw) * (c.n[0] * -ax.ey + c.n[1] * ax.ex >= 0 ? 1 : -1);
  const th = w0.thickness;

  // Räume beiderseits: hinter der Wand der gezogene Raum, davor der Streifen
  const { faces } = graphAndFaces(part.walls as never);
  const mid = ax.len / 2;
  const roomOn = (side: number) => {
    const f = faceAt(faces, at(ax, mid, side * (th / 2 + 0.05)) as never);
    const r = f ? part.rooms.find((x) => x.unitId && faceAt(faces, x.at as never) === f) : undefined;
    return f && r ? { f, r } : null;
  };
  const R = roomOn(-sign), S = roomOn(sign);
  if (!R || !S || R.r.id === S.r.id || R.r.unitId !== S.r.unitId) return { reason: 'nostrip' };
  const hall = STRIP_TYPES.has(S.r.type);

  // Raumseite: die Wände des Raums auf dieser Linie (nicht die ganze Wandlinie – sie läuft z. B. am Schlafraum weiter)
  const side = part.walls.filter((w) => R.f.wallIds.includes(w.id) && w.thickness > 0 && parallel(ax, axisOf(w)) && Math.abs(loc(ax, w.a).o) <= LINE_M && Math.abs(loc(ax, w.b).o) <= LINE_M);
  if (!side.length || side.some((w) => !isMovableWall(w))) return { reason: 'nostrip' };
  const t0 = Math.min(...side.flatMap((w) => [loc(ax, w.a).t, loc(ax, w.b).t])), t1 = Math.max(...side.flatMap((w) => [loc(ax, w.a).t, loc(ax, w.b).t]));

  // feste Wand davor: parallel, auf der Seite des Streifens, deckt die Raumseite ganz
  let B: { w: FpModelWall; o: number } | null = null;
  for (const w of part.walls) {
    if (side.includes(w) || !(w.thickness > 0) || w.kind === 'virtuell' || !parallel(ax, axisOf(w))) continue;
    const la = loc(ax, w.a), lb = loc(ax, w.b);
    const o = ((la.o + lb.o) / 2) * sign;
    if (o <= th) continue;
    const ov = Math.min(t1, Math.max(la.t, lb.t)) - Math.max(t0, Math.min(la.t, lb.t));
    if (ov <= COVER_M) continue;
    if (!B || o < B.o) B = { w, o };
  }
  if (!B) return { reason: 'nostrip' };
  const gap = B.o - B.w.thickness / 2 - th / 2;
  // Flurstreifen nur vor einer festen Wand; ein schmaler Streifen (unter der Mindestweite) vor jeder Wand und von jedem Raum
  const sliver = gap <= SLIVER_M + LINE_M;
  if (!sliver && !hall) return { reason: 'nostrip' };
  if (!sliver && isMovableWall(B.w)) return { reason: 'notfixed' };
  {
    // die Wandlinie davor (auch aus mehreren Stücken in einer Flucht) deckt die Raumseite ganz
    const span = part.walls
      .filter((w) => w.thickness > 0 && w.kind !== 'virtuell' && parallel(ax, axisOf(w)) && Math.abs(((loc(ax, w.a).o + loc(ax, w.b).o) / 2) * sign - B!.o) <= LINE_M)
      .map((w) => { const a = loc(ax, w.a).t, b = loc(ax, w.b).t; return [Math.min(a, b), Math.max(a, b)] as const; })
      .sort((x, y) => x[0] - y[0]);
    let reach = t0 + COVER_M;
    for (const [a, b] of span) if (a <= reach + COVER_M && b > reach) reach = b;
    if (!span.some(([a]) => a <= t0 + COVER_M) || reach < t1 - COVER_M) return { reason: 'notcovered' };
  }
  // gezogen bis an (fast) die feste Wand; der Streifen ist schmaler als ein Raum (sonst ist es kein Flurstreifen, sondern ein Raum)
  if (Math.abs(raw) < gap - REACH_M || gap > 2 * MIN_CLEAR_M + 1.6) return { reason: 'nostrip' };

  // Streifen frei: keine weitere Wand darin (außer Wänden, die ihn an den Enden begrenzen)
  const oB = B.o * sign;
  const inBand = (p: FpModelPt): boolean => { const l = loc(ax, p); return l.t > t0 + LINE_M && l.t < t1 - LINE_M && l.o * sign > th / 2 + LINE_M && l.o * sign < B!.o - B!.w.thickness / 2 - LINE_M; };
  for (const w of part.walls) {
    if (side.includes(w) || w === B.w || w.kind === 'virtuell') continue;
    const n = 8;
    for (let i = 0; i <= n; i++) {
      const p: FpModelPt = [w.a[0] + ((w.b[0] - w.a[0]) * i) / n, w.a[1] + ((w.b[1] - w.a[1]) * i) / n];
      if (inBand(p)) return { reason: 'busy' };
    }
  }
  // Türen auf der festen Wand im Streifen: Wohnungstür bzw. Tür zu einem anderen Raum gehörten danach zum Raum
  const bAx = axisOf(B.w);
  for (const d of part.doors) {
    if (d.wallId !== B.w.id) continue;
    const p = at(bAx, d.t, 0), l = loc(ax, p);
    if (l.t > t0 - d.width / 2 && l.t < t1 + d.width / 2) return { reason: d.kind === 'wohnungseingang' ? 'entrance' : 'door' };
  }

  // Enden: läuft der Streifen über die Raumseite hinaus weiter (keine Wand quer von der Raumseite bis an die feste Wand), Querwand
  const capped = (t: number): boolean => part.walls.some((w) => {
    if (side.includes(w) || w === B!.w || !(w.thickness > 0)) return false;
    const la = loc(ax, w.a), lb = loc(ax, w.b);
    if (Math.abs(la.t - t) > LINE_M + w.thickness / 2 || Math.abs(lb.t - t) > LINE_M + w.thickness / 2) return false;
    const o0 = Math.min(la.o * sign, lb.o * sign), o1 = Math.max(la.o * sign, lb.o * sign);
    return o0 <= th / 2 + LINE_M && o1 >= B!.o - B!.w.thickness / 2 - LINE_M;
  });
  const ops: PlanOp[] = [];
  let door = true;
  for (const t of [t0, t1]) {
    if (capped(t)) continue;
    const id = newId(`absorb:${wallId}:${t.toFixed(3)}`);
    // mit Tür nur zum übrigen Flur (er erschließt weiter); der Rest eines anderen Raums hat seinen Zugang schon
    ops.push({ op: 'wall.draw', id, a: at(ax, t, oB), b: at(ax, t, 0), ...(door && hall ? { door: true } : {}) });
    door = false;
  }
  // Raumwände dieser Seite löschen (die erste nimmt verbliebene Reste mit; was schon fort ist, entfällt)
  const tryOps = (more: readonly PlanOp[]) => applyPlanOps(variant, [...prior, ...ops, ...more]);
  for (const w of side) {
    // schon mit einer früheren fort: nichts zu tun (applyPlanOps zählt das Löschen einer fort genommenen Wand nicht als übersprungen)
    if (!tryOps([]).parts?.some((p) => p.walls.some((x) => x.id === w.id))) continue;
    const op: PlanOp = { op: 'wall.remove', id: w.id, clean: true };
    if (tryOps([op]).skipped === res0.skipped) ops.push(op);
  }
  let res = tryOps([]);
  if (res.skipped !== res0.skipped || !ops.some((o) => o.op === 'wall.remove')) return { reason: 'failed' };
  // der gezogene Raum behält Art und Namen
  const partN = res.parts?.find((p) => p.walls.some((w) => w.id === B!.w.id));
  const facesN = partN ? graphAndFaces(partN.walls as never).faces : [];
  const fR = faceAt(facesN, R.r.at as never);
  const kept = partN?.rooms.find((r) => r.unitId && fR && faceAt(facesN, r.at as never) === fR);
  if (!partN || !fR || !kept) return { reason: 'failed' };
  const rLabel = labelOf(res0.variant, part, R.r.id) ?? '';
  if (kept.id !== R.r.id || kept.type !== R.r.type) {
    ops.push({ op: 'room.set', id: kept.id, type: R.r.type, ...(rLabel ? { label: rLabel } : {}) });
    res = tryOps([]);
    if (res.skipped !== res0.skipped) return { reason: 'failed' };
  }
  return { ops, into: R.r.id, from: S.r.id, intoLabel: rLabel || R.r.type, fromLabel: labelOf(res0.variant, part, S.r.id) ?? S.r.type, areaM2: Math.round(fR.area * 10) / 10, ...(hall ? {} : { sliver: true }) };
}

/** Name eines Modellraums aus der Variante (Raumpolygon um seinen Punkt) */
function labelOf(v: FpVariant, part: FpModel, roomId: string): string | null {
  const r = part.rooms.find((x) => x.id === roomId);
  if (!r) return null;
  const { x, y } = fpModelToBuilding(part.frame, [r.at[0], r.at[1]]);
  for (const u of v.units) {
    for (const q of u.rooms) {
      const ring = q.polygon;
      let inside = false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[i]!, b = ring[j]!;
        if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
      if (inside) return q.label;
    }
  }
  return null;
}
