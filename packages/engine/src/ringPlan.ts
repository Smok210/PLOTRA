/**
 * Ringteilung (Dok. 124, 16.12.2026): Grundriss eines Vielecks mit Zentralkern aus einer lückenlosen Zerlegung des Geschosses statt aus
 * zusammengesetzten Riegeln (Nutzerkritik Hotel-Fünfeck: „Lücken und Löcher an den Ecken, aus mehreren Riegeln zusammengebastelt“).
 *
 * Drei Bänder aus Versätzen des Umrisses: Zimmerband (Fassade F … R), Flurring (R … K), Mitte (K: Vorraum und Kern C). Das Zimmerband
 * zerfällt je Kante in ein Gehrungs-Trapez (Schnitt an der Ecke auf der Winkelhalbierenden Fᵢ–Rᵢ); die Zimmergrenzen einer Kante liegen
 * gleichmäßig verteilt auf Flur- und Fassadenlinie (Fächer). So zählt die Fassadenlänge, es bleiben keine Eckreste, und jede Fläche ist
 * ein Stück der Zerlegung – Lücken und Überlappungen sind ausgeschlossen.
 */
import polygonClipping, { type Polygon } from 'polygon-clipping';
import { lodgingModule, HOTEL_ROOM_MIN, STUDENT_ROOM_MIN, LODGING_BATH, type LodgingRoomType } from './lodgingRooms.js';
import { placeAlongWalls, planarWalls, pointInRing, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeRoomFinding, type OfficeWindow } from './officeRooms.js';
import type { OfficeCoreFit } from './officeCore.js';

type V = { x: number; y: number };
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;
const len = (a: V) => Math.hypot(a.x, a.y);
const unit = (a: V): V => mul(a, 1 / (len(a) || 1));
const lerp = (a: V, b: V, t: number): V => add(a, mul(sub(b, a), t));
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const signed = (r: readonly V[]) => r.reduce((s, p, i) => s + cross(p, r[(i + 1) % r.length]!), 0) / 2;
const areaOf = (r: readonly V[]) => Math.abs(signed(r));
const ccw = (r: readonly V[]): V[] => (signed(r) < 0 ? [...r].reverse() : [...r]);

export interface RingPlanInput {
  /** Fassade (Umriss des Geschosses) */
  F: V[];
  /** Kern (Rechteck) */
  core: V[];
  /** Zimmertiefe (Flurkante bis Fassade) */
  d: number;
  /** Flurbreite */
  c: number;
  use: 'hotel' | 'student';
  /** Regelachse an der Fassade */
  axis?: number;
  /** Türen des Kerns (aus dem Kernmuster), sonst eine Tür zur längsten Kernkante */
  coreDoors?: OfficeDoor[];
  coreFits?: OfficeCoreFit[];
  /** Zimmermix: Anteil der Zimmer, die paarweise Suiten (Hotel) bzw. Zweier-Apartments (Wohnheim) werden */
  pairs?: number;
}

/** Versatz eines konvexen, gegen den Uhrzeigersinn laufenden Vielecks um d nach innen; null, wenn eine Kante verschwindet */
export function offsetConvex(F: readonly V[], d: number | readonly number[]): V[] | null {
  const n = F.length;
  const lines = F.map((a, i) => { const e = unit(sub(F[(i + 1) % n]!, a)); return { p: add(a, mul({ x: -e.y, y: e.x }, typeof d === 'number' ? d : d[i]!)), e }; });
  const out = lines.map((l, i) => {
    const m = lines[(i + n - 1) % n]!;
    const den = cross(m.e, l.e);
    if (Math.abs(den) < 1e-9) return l.p;
    return add(m.p, mul(m.e, cross(sub(l.p, m.p), l.e) / den));
  });
  for (let i = 0; i < n; i++) if (dot(sub(out[(i + 1) % n]!, out[i]!), lines[i]!.e) < 0.3) return null;
  return out;
}

const toPoly = (r: readonly V[]): Polygon => [r.map((p) => [p.x, p.y] as [number, number])];
type MP = ReturnType<typeof polygonClipping.union>;
const ringsOf = (mp: MP): V[][] => mp.map((p) => p[0]!.slice(0, -1).map(([x, y]) => ({ x, y })));
/** Punkte auf einer Geraden und doppelte Punkte entfernen */
export function simplify(r: readonly V[], tol = 0.01): V[] {
  let pts = [...r];
  for (let pass = 0; pass < 3; pass++) {
    const keep: V[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[(i + pts.length - 1) % pts.length]!, p = pts[i]!, b = pts[(i + 1) % pts.length]!;
      if (len(sub(p, a)) < tol) continue;
      if (Math.abs(cross(sub(p, a), sub(b, p))) / (len(sub(b, a)) || 1) < tol) continue;
      keep.push(p);
    }
    pts = keep;
  }
  return pts;
}

/** Ecken eines Möbels (Rückseite `back`, Breite längs `rotation`, Tiefe links davon) */
function furnCorners(m: OfficeFurniture): V[] {
  const a = (m.rotation * Math.PI) / 180, dir = { x: Math.cos(a), y: Math.sin(a) }, dep = { x: -dir.y, y: dir.x };
  const b0 = add(m.back, mul(dir, -m.w / 2)), b1 = add(m.back, mul(dir, m.w / 2));
  return [b0, b1, add(b1, mul(dep, m.d)), add(b0, mul(dep, m.d))];
}
const distToRing = (p: V, r: readonly V[]) => Math.min(...r.map((a, i) => { const b = r[(i + 1) % r.length]!, e = sub(b, a), L2 = dot(e, e) || 1; const t = Math.max(0, Math.min(1, dot(sub(p, a), e) / L2)); return len(sub(p, add(a, mul(e, t)))); }));
const insideTol = (p: V, r: readonly V[]) => pointInRing(p, r) || distToRing(p, r) < 0.03;

/**
 * Grundriss eines Vielecks mit Zentralkern als Ringteilung; null, wenn die Form dafür nicht taugt (konkav, Kante zu kurz für ein
 * Zimmer, Kern ragt in den Flurring) – dann bleibt der Ring aus Riegeln.
 */
export function ringPlanLayout(inp: RingPlanInput): OfficeLayout | null {
  const F = ccw(simplify(inp.F));
  const n = F.length;
  if (n < 3) return null;
  // nur konvexe Umrisse (konkave Ecken: Stufe 4 in Dok. 124)
  for (let i = 0; i < n; i++) if (cross(sub(F[i]!, F[(i + n - 1) % n]!), sub(F[(i + 1) % n]!, F[i]!)) <= 1e-6) return null;
  const { d, c } = inp;
  const C = ccw(inp.core);
  const student = inp.use === 'student';
  // Zimmertiefe je Kante: Regeltiefe, wo der Kern Platz lässt; sonst flacher bis zur Mindesttiefe (Bad + Bettlänge), damit der Flur
  // vor dem Kern seine Breite behält
  const dMin = student ? 4.2 : 4.6;
  const dE = F.map((a, i) => {
    const ee = unit(sub(F[(i + 1) % n]!, a)), ni = { x: -ee.y, y: ee.x };
    const toCore = Math.min(...C.map((p) => dot(sub(p, a), ni)));
    return Math.min(d, toCore - c);
  });
  if (dE.some((x) => x < dMin - 1e-6)) return null;
  const R = offsetConvex(F, dE);
  const K = offsetConvex(F, dE.map((x) => x + c));
  if (!R || !K) return null;
  try {
    if (ringsOf(polygonClipping.difference(toPoly(C), toPoly(K))).reduce((t, r) => t + areaOf(r), 0) > 0.05) return null;
  } catch { return null; }
  const axis = inp.axis ?? (student ? 3.45 : 3.6);
  const bathStd = LODGING_BATH[student ? 'student' : 'hotel'];
  // schmalste Zimmerachse am Flur: Bad + Tür + Wand
  const wMin = bathStd.w + 1.0;
  const e = F.map((a, i) => unit(sub(F[(i + 1) % n]!, a)));
  const nIn = e.map((x) => ({ x: -x.y, y: x.x }));

  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const findings: OfficeRoomFinding[] = [];

  // Fassadenpunkt der Zimmergrenze q von kk einer Kante: der Überschuss der Fassade über die Flurkante (Gehrungsdreiecke an beiden
  // Enden) verteilt sich als Fächer, die Schräge jeder Grenze aber nur so weit, dass das Bad im Nachbarzimmer daneben noch Platz hat;
  // den Rest nehmen die Eckzimmer auf. An den Enden liegt die Grenze auf der Winkelhalbierenden (Ecke)
  const facadeAt = (i: number, q: number, kk: number): V => {
    const j = (i + 1) % n;
    if (q <= 0) return F[i]!;
    if (q >= kk) return F[j]!;
    const LR = len(sub(R[j]!, R[i]!)), W = LR / kk;
    const a = -dot(sub(F[i]!, R[i]!), e[i]!), b = dot(sub(F[j]!, R[j]!), e[i]!);
    const dMax = Math.max(0, ((W - bathStd.w - 0.15) * dE[i]!) / bathStd.d);
    const delta = Math.max(-dMax, Math.min(dMax, (q * (a + b)) / kk - a));
    return add(add(lerp(R[i]!, R[j]!, q / kk), mul(nIn[i]!, -dE[i]!)), mul(e[i]!, delta));
  };
  /**
   * Badseite eines Fächerzimmers (false = am Anfang der Kante, true = am Ende) oder null, wenn das Bad (Breite w, Tiefe d) auf keiner
   * Seite ganz im Zimmer liegt und daneben 0,9 m Tür bleiben: das Bad steht auf der Seite, deren Schnitt sich zur Fassade öffnet
   */
  const bathSide = (i: number, q: number, kk: number, b: { w: number; d: number }, span = 1): boolean | null => {
    const s0 = q / kk, s1 = (q + span) / kk;
    const j = (i + 1) % n, Di = dE[i]!;
    const r0 = lerp(R[i]!, R[j]!, s0), r1 = lerp(R[i]!, R[j]!, s1), f0 = facadeAt(i, q, kk), f1 = facadeAt(i, q + span, kk);
    const W = len(sub(r1, r0));
    const d0 = dot(sub(f0, r0), e[i]!) * (b.d / Di), d1 = dot(sub(f1, r1), e[i]!) * (b.d / Di);
    // Badseite: der eigene Schnitt darf das Bad hinten um höchstens 0,3 m kappen, der Schnitt gegenüber darf es nicht berühren
    // (10 cm Wand), am Flur bleibt neben dem Bad 0,9 m für die Tür
    const door = W - b.w >= 0.9 - 1e-6;
    const left = door && d0 <= 0.3 && W + d1 >= b.w + 0.1;
    const right = door && d1 >= -0.3 && d0 <= W - b.w - 0.1;
    if (left && right) return d0 > 1e-6 || (d1 >= -1e-6 && Math.abs(d1) < Math.abs(d0));
    return left ? false : right ? true : null;
  };
  const minA = student ? STUDENT_ROOM_MIN : HOTEL_ROOM_MIN;
  /** Zimmerfläche ohne Bad einer Achse (bzw. eines Paars) */
  const roomArea = (i: number, q: number, k: number, b: { w: number; d: number }, span = 1) => {
    const j = (i + 1) % n;
    const r0 = lerp(R[i]!, R[j]!, q / k), r1 = lerp(R[i]!, R[j]!, (q + span) / k), f0 = facadeAt(i, q, k), f1 = facadeAt(i, q + span, k);
    // das Bad reicht bis an den schrägen Schnitt seiner Seite (Dreieck dazu bzw. ab)
    const side = bathSide(i, q, k, b, span);
    const lean = side === null ? 0 : side ? dot(sub(f1, r1), e[i]!) : -dot(sub(f0, r0), e[i]!);
    return areaOf([r0, r1, f1, f0]) - b.w * b.d - (0.5 * lean * b.d * b.d) / dE[i]!;
  };
  // Zimmer je Kante: Fächer im Gehrungs-Trapez
  type Slot = { i: number; q: number; kk: number; s0: number; s1: number; type: LodgingRoomType; span: number };
  const slots: Slot[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const LR = len(sub(R[j]!, R[i]!)), LF = len(sub(F[j]!, F[i]!));
    // so viele Zimmer, wie die mittlere Breite mit 0,9 Regelachsen trägt und die Flurseite mit Bad + Tür
    // so viele Zimmer, wie die mittlere Breite mit 0,9 Regelachsen trägt und in denen das Bad neben der Tür ganz Platz hat
    let kk = Math.min(Math.floor(LR / wMin + 1e-9), Math.floor((LR + LF) / 2 / (axis * 0.9) + 1e-9));
    while (kk > 1 && Array.from({ length: kk }, (_, q) => bathSide(i, q, kk, bathStd) === null || roomArea(i, q, kk, bathStd) < minA - 1e-6).some(Boolean)) kk--;
    if (kk === 1 && bathSide(i, 0, 1, bathStd) === null) kk = 0;
    if (kk < 1) return null;
    for (let q = 0; q < kk; q++) slots.push({ i, q, kk, s0: q / kk, s1: (q + 1) / kk, type: student ? 'student' : 'hotel', span: 1 });
  }
  // Nebenraum (Etagenoffice bzw. Gemeinschaftsraum) in der Mitte der Kanten mit den meisten Zimmern, barrierefreie Zimmer auf den
  // breitesten Achsen
  const nRooms = slots.length;
  const nService = student ? (nRooms >= 6 ? Math.ceil(nRooms / 24) : 0) : nRooms >= 30 ? 2 : nRooms >= 10 ? 1 : 0;
  const width = (s: Slot) => len(sub(R[(s.i + 1) % n]!, R[s.i]!)) / s.kk;
  const centrality = (s: Slot) => Math.abs(s.q - (s.kk - 1) / 2);
  const usedEdges = new Set<number>();
  let nSvc = 0;
  for (const s of [...slots].sort((a, b) => b.kk - a.kk || centrality(a) - centrality(b) || width(b) - width(a))) {
    if (nSvc >= nService) break;
    if (usedEdges.has(s.i)) continue;
    s.type = 'service';
    usedEdges.add(s.i);
    nSvc++;
  }
  const nBf = Math.max(1, Math.ceil((nRooms - nService) * 0.1));
  const bfW = LODGING_BATH[student ? 'student-bf' : 'hotel-bf'].w + 1.5;
  for (const s of slots.filter((x) => x.type !== 'service' && width(x) >= bfW && bathSide(x.i, x.q, x.kk, LODGING_BATH[student ? 'student-bf' : 'hotel-bf']) !== null && roomArea(x.i, x.q, x.kk, LODGING_BATH[student ? 'student-bf' : 'hotel-bf']) >= minA).sort((a, b) => width(b) - width(a)).slice(0, nBf)) s.type = student ? 'student-bf' : 'hotel-bf';

  // Zimmermix: benachbarte Regelzimmer einer Kante paarweise zusammenlegen (vom Kantenende her, lange Kanten zuerst, im ersten Durchgang
  // ein Paar je Kante); das Paar ist ein Zimmer über zwei Achsen
  const share = Math.max(0, Math.min(0.6, inp.pairs ?? 0));
  if (share > 0) {
    const plain = (x: Slot | undefined): x is Slot => !!x && x.span === 1 && (x.type === 'hotel' || x.type === 'student');
    let want = Math.round((share * slots.filter(plain).length) / 2);
    const edges = [...new Set(slots.map((x) => x.i))].sort((a, b) => slots.filter((x) => x.i === b).length - slots.filter((x) => x.i === a).length);
    for (const limit of [1, Infinity])
      for (const i of edges) {
        let got = 0;
        for (let q = slots.filter((x) => x.i === i).length - 1; q >= 1 && want > 0 && got < limit; q--) {
          const row = slots.filter((x) => x.i === i);
          const a = row[q - 1], b = row[q];
          if (!plain(a) || !plain(b) || a.q + 1 !== b.q) continue;
          if (bathSide(i, a.q, a.kk, LODGING_BATH[student ? 'student-double' : 'hotel-suite'], 2) === null) continue;
          a.span = 2;
          a.s1 = b.s1;
          a.type = student ? 'student-double' : 'hotel-suite';
          slots.splice(slots.indexOf(b), 1);
          want--;
          got++;
          q--;
        }
      }
  }
  let uNo = 0;
  for (const s of slots) {
    const i = s.i, j = (i + 1) % n;
    const r0 = lerp(R[i]!, R[j]!, s.s0), r1 = lerp(R[i]!, R[j]!, s.s1);
    const f0 = facadeAt(i, s.q, s.kk), f1 = facadeAt(i, s.q + s.span, s.kk);
    const trap = ccw([r0, r1, f1, f0]).map(rp);
    const W = len(sub(r1, r0));
    // Bad auf der Seite, deren Schnitt sich zur Fassade öffnet (dort liegt das Rechteck ganz im Trapez)
    const bf = s.type === 'hotel-bf' || s.type === 'student-bf';
    const mirror = (bf ? bathSide(i, s.q, s.kk, LODGING_BATH[student ? 'student-bf' : 'hotel-bf']) : null) ?? bathSide(i, s.q, s.kk, s.span === 2 ? LODGING_BATH[student ? 'student-double' : 'hotel-suite'] : bathStd, s.span) ?? false;
    const unitNo = s.type === 'service' ? 900 + uNo : ++uNo;
    const frame = { o: r0, ex: e[i]!, n: mul(nIn[i]!, -1), W, D: dE[i]! };
    const m = lodgingModule(frame, s.type, mirror, unitNo, false);
    // Flächen auf das Trapez, ohne Boolesche Operation (sie lässt an der Schnittkante Splitter): das Bad liegt am Flur in der Ecke an r0
    // (bzw. r1) und reicht bis an die schräge Zimmergrenze; das Zimmer ist das Trapez mit der Kerbe des Bads
    const bathM = m.rooms.find((r) => r.kind === 'bath');
    const mainM = m.rooms.find((r) => r.kind !== 'bath')!;
    const nOut = frame.n;
    let bathR: V[] | null = null, mainR: V[] = trap;
    if (bathM) {
      const us = bathM.ring.map((p) => dot(sub(p, r0), e[i]!)), vs = bathM.ring.map((p) => dot(sub(p, r0), nOut));
      const bw = Math.max(...us) - Math.min(...us), bd = Math.max(...vs);
      // Schnitt der Zimmergrenze (Flur → Fassade) mit der Badrückwand (Tiefe bd)
      const onCut = (r: V, f: V) => lerp(r, f, bd / Math.max(1e-6, dot(sub(f, r), nOut)));
      if (!mirror) {
        const b1 = add(r0, mul(e[i]!, bw)), b2 = add(b1, mul(nOut, bd)), c3 = onCut(r0, f0);
        bathR = [r0, b1, b2, c3];
        mainR = [b1, r1, f1, f0, c3, b2];
      } else {
        const b1 = add(r1, mul(e[i]!, -bw)), b2 = add(b1, mul(nOut, bd)), c3 = onCut(r1, f1);
        bathR = [b1, r1, c3, b2];
        mainR = [r0, b1, b2, c3, f1, f0];
      }
      bathR = ccw(simplify(bathR, 0.002));
      mainR = ccw(simplify(mainR, 0.002));
    }
    const base = rooms.length;
    if (bathR) rooms.push({ ...bathM!, ring: bathR.map(rp), area: r4(areaOf(bathR)) });
    rooms.push({ ...mainM, ring: mainR.map(rp), area: r4(areaOf(mainR)), window: true });
    const main = rooms[rooms.length - 1]!;
    doors.push(...m.doors);
    const LFs = len(sub(f1, f0));
    windows.push({ at: rp(lerp(f0, f1, 0.5)), dir: e[i]!, width: r4(Math.max(0.9, Math.min(2.4, LFs - 0.9))) });
    // Möbel, die ganz in ihrem Raum stehen; die übrigen neu an einer freien Wand
    const roomOf = (x: OfficeFurniture) => (bathR && pointInRing(x.at, bathR) ? bathR : mainR!);
    const keep = m.furniture.filter((x) => furnCorners(x).every((p) => insideTol(p, roomOf(x))));
    furniture.push(...keep);
    const P = (ring: V[], t: string, w: number, dd: number, cl: number) => placeAlongWalls(ring, furniture, doors, windows, t, w, dd, cl);
    for (const x of m.furniture.filter((y) => !keep.includes(y))) {
      const ring = roomOf(x);
      if (P(ring, x.type, x.w, x.d, 0.6) || P(ring, x.type, x.w, x.d, 0.3)) continue;
      if (x.type === 'bett-doppel') P(ring, 'bett-doppel', 1.4, 2.0, 0.5) || P(ring, 'bett-einzel', 0.9, 2.0, 0.5);
      else if (x.type === 'kleiderschrank') P(ring, 'kleiderschrank', 0.6, 0.6, 0.4);
    }
    if ((main.kind === 'guest' || main.kind === 'student') && main.area < minA - 1e-6 && s.span === 1) findings.push({ kind: 'roomArea', at: rp(lerp(lerp(r0, r1, 0.5), lerp(f0, f1, 0.5), 0.5)), room: rooms.length - 1 });
    if (!student && main.kind === 'guest' && main.area >= 26 && !main.name) main.name = 'Suite';
    if (s.type === 'service') {
      const r = rooms[base]!;
      for (let q = furniture.length - 1; q >= 0; q--) if (pointInRing(furniture[q]!.at, r.ring)) furniture.splice(q, 1);
      if (student) {
        r.kind = 'common';
        P(r.ring, 'kuechenzeile', 2.4, 0.6, 1.2) || P(r.ring, 'kuechenzeile', 1.8, 0.6, 1.0);
        P(r.ring, 'esstisch', 1.2, 0.8, 1.0);
      } else {
        r.name = 'Etagenoffice';
        P(r.ring, 'regal', 1.6, 0.4, 0.8);
      }
    }
  }
  // Flurring: Gehrungs-Trapeze je Kante
  for (let i = 0; i < n; i++) {
    const q = ccw([R[i]!, R[(i + 1) % n]!, K[(i + 1) % n]!, K[i]!]).map(rp);
    rooms.push({ ring: q, kind: 'corridor', unit: 0, workplaces: 0, area: r4(areaOf(q)), window: false });
  }
  // Mitte: K ohne Kern = Vorraum, in zwei Hälften längs der Kernachse (jede ein einfaches Vieleck)
  {
    const cc = C.reduce((t, p) => add(t, mul(p, 1 / C.length)), { x: 0, y: 0 });
    const ax = unit(sub(C[1]!, C[0]!)), nx = { x: -ax.y, y: ax.x };
    const big = 1000;
    const half = (sg: number): V[] => [add(cc, mul(ax, -big)), add(cc, mul(ax, big)), add(add(cc, mul(ax, big)), mul(nx, sg * big)), add(add(cc, mul(ax, -big)), mul(nx, sg * big))];
    try {
      const diff = polygonClipping.difference(toPoly(K), toPoly(C));
      for (const sg of [1, -1])
        for (const p of polygonClipping.intersection(diff, toPoly(ccw(half(sg))))) {
          if (p.length !== 1) return null;
          const ring = simplify(ccw(p[0]!.slice(0, -1).map(([x, y]) => ({ x, y }))));
          if (ring.length < 3 || areaOf(ring) < 0.05) continue;
          rooms.push({ ring: ring.map(rp), kind: 'corridor', unit: 0, workplaces: 0, area: r4(areaOf(ring)), window: false, name: 'Vorraum' });
        }
    } catch { return null; }
  }
  // Kerntüren: aus dem Kernmuster, sonst eine an der längsten Kernkante
  const onCore = (p: V) => C.some((a, i) => { const b = C[(i + 1) % C.length]!; const dd = sub(b, a), Lc = len(dd); const t = dot(sub(p, a), dd) / (Lc * Lc); return t > -0.01 && t < 1.01 && Math.abs(cross(dd, sub(p, a))) / Lc < 0.25; });
  const cd = (inp.coreDoors ?? []).filter((x) => onCore(x.at));
  if (cd.length) doors.push(...cd);
  else {
    let bi = 0;
    for (let i = 1; i < C.length; i++) if (len(sub(C[(i + 1) % C.length]!, C[i]!)) > len(sub(C[(bi + 1) % C.length]!, C[bi]!))) bi = i;
    const a = C[bi]!, b = C[(bi + 1) % C.length]!, dd = unit(sub(b, a));
    const mid = mul(add(a, b), 0.5);
    doors.push({ at: rp(mid), dir: dd, width: 1.01, into: rp(add(mid, { x: dd.y, y: -dd.x })), kind: 'treppenhaus' });
  }
  const walls = planarWalls(rooms, [{ quad: F, facade: F.map((_, i) => i) }], [C], [], doors);
  return { rooms, walls, doors, windows, furniture, findings, workplaces: 0, ...(inp.coreFits?.length ? { coreFits: inp.coreFits } : {}) };
}
