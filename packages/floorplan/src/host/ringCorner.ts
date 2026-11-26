/**
 * Eckwohnung des durchgesteckten Rings, Variante A „Wohnküche über Eck“ (Nutzer 26.11.2026), direkt in der echten Geometrie konstruiert
 * statt einer verzogenen Platte (schräge Bad- und Dielenwände an der Hofecke):
 *
 *  - Schenkel 1 (Türseite, lange gerade Hofkante): an der Fassade Schlafen und Zimmer, dahinter der Nachtflur, am Laubengang Bad, WC
 *    und Diele (Tür) – Rechtecke parallel zum Schenkel.
 *  - Schenkel 2: Zimmer an der Wohnküche an der Fassade – Rechteck parallel zu diesem Schenkel.
 *  - Wohnküche: der Rest über die Ecke bis an den Laubengang (die Loggia schneidet ringLoggia danach in die Fassadenecke).
 *
 * Wände sind die Fugen zwischen den Räumen (Innenwand 0,10 m), außen Fassade 0,35 m, Laubengang 0,30 m, halbe Trennwand 0,125 m.
 * Ohne Möblierung; Prüfung: Mindestmaße der Räume (Fläche/Breite) und Fassadenkontakt der Aufenthaltsräume.
 */
import type { Polygon } from '@/model';
import { clipDifference, clipUnion, polygonArea } from '@/geom';
import type { PtM } from './adapter';

type P = PtM;
type Rm = { type: string; label: string; areaM2: number; polygon: P[] };

const T_FAC = 0.35;
const T_GAL = 0.3;
const T_PARTY = 0.125;
const T_IN = 0.1;
/** Breite des Nachtflurs, Bad, WC, m; Zielflächen Schlafen / Zimmer (Nutzer 26.11.2026: 16 bzw. 12 m²), m² */
const FLUR_W = 1.1;
const BAD_W = 2.4;
const WC_W = 1.3;
const S_A = 16;
const Z_A = 12.5;
/** Streifen am Laubengang (Bad, WC, Diele): Anteil der Tiefe, Grenzen, m */
const GAL_F = 0.27;
const GAL_MIN = 2.0;
const GAL_MAX = 3.2;
/** Wohnküche der Ecke vor dem Einschnitt der Loggia höchstens, m²; breitestes Zimmer am zweiten Schenkel, m */
const WK_MAX = 48;
const Z2_MAX = 4.4;
/** Abstellraum am Flurende (Mittelzone), Breite, m */
const ABST_W = 1.6;
const DOOR_W = 0.9;
const ENTRY_W = 1.0;
const WIN_MAX = 1.6;

const mm = (ps: P[]): Polygon => ({ outer: ps.map((q) => ({ x: Math.round(q.x * 1000), y: Math.round(q.y * 1000) })) });
const m = (pg: Polygon): P[] => pg.outer.map((q) => ({ x: q.x / 1000, y: q.y / 1000 }));
const unit = (q: P): P => { const l = Math.hypot(q.x, q.y) || 1; return { x: q.x / l, y: q.y / l }; };
const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: P, b: P) => a.x * b.x + a.y * b.y;
const inPoly = (q: P, ps: P[]) => { let c = false; for (let i = 0, j = ps.length - 1; i < ps.length; j = i++) { const a = ps[i]!, b = ps[j]!; if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c; } return c; };

interface Frame { o: P; u: P; v: P }
const at = (f: Frame, s: number, t: number): P => ({ x: f.o.x + f.u.x * s + f.v.x * t, y: f.o.y + f.u.y * s + f.v.y * t });
const rect = (f: Frame, s0: number, s1: number, t0: number, t1: number): P[] => [at(f, s0, t0), at(f, s1, t0), at(f, s1, t1), at(f, s0, t1)];
const coords = (f: Frame, q: P) => ({ s: dot(sub(q, f.o), f.u), t: dot(sub(q, f.o), f.v) });

/** Eckvariante A; null, wenn die Wohnung nicht passt (keine Ecke, Hofkante zu kurz, Räume zu klein) */
export function ringCornerVariant(v0: Record<string, unknown>, a: { polygon: P[]; ring?: { inner: P[]; facade: P[] }; unitType: string }, zi: string): Record<string, unknown> | null {
  const ring = a.ring;
  if (!ring || ring.facade.length !== 3 || ring.inner.length < 2) return null;
  const [f0, cf, f2] = ring.facade as [P, P, P];
  const g0 = ring.inner[0]!;
  const ci = ring.inner.length >= 3 ? ring.inner[1]! : ring.inner[ring.inner.length - 1]!;
  const poly = a.polygon;
  const cen = poly.reduce((t, q) => ({ x: t.x + q.x / poly.length, y: t.y + q.y / poly.length }), { x: 0, y: 0 });
  const frameOf = (o: P, toward: P): Frame => {
    const u = unit(sub(toward, o));
    let v = { x: -u.y, y: u.x };
    if (dot(sub(cen, o), v) < 0) v = { x: -v.x, y: -v.y };
    return { o, u, v };
  };
  const F1 = frameOf(f0, cf);
  const F2 = frameOf(f2, cf);
  const D = coords(F1, g0).t;
  const sCi = coords(F1, ci).s;
  if (D < 7.5 || D > 12) return null;
  // Schenkel 1: Zimmer an der Fassade, Nachtflur, Bad | WC | Diele am Laubengang – bis vor die Hofecke
  // Maße nach der Tiefe: Streifen am Laubengang, darüber Nachtflur, an der Fassade die Zimmer (Breite aus der Zielfläche)
  const gal = Math.max(GAL_MIN, Math.min(GAL_MAX, GAL_F * D));
  const ROOM_D = D - T_FAC - T_GAL - FLUR_W - 2 * T_IN - gal;
  if (ROOM_D < 3.4) return null;
  const snap = (v: number) => Math.round(v / 0.125) * 0.125;
  let S_W = snap(Math.max(3.0, Math.min(4.4, S_A / ROOM_D)));
  let Z_W = snap(Math.max(2.625, Math.min(3.6, Z_A / ROOM_D)));
  // längs der geraden Hofkante bis vor die Hofecke (sonst schmaler, nicht unter 3,0 / 2,625 m)
  const room = sCi - 0.4 - T_PARTY - T_IN;
  if (S_W + Z_W > room) {
    const f = room / (S_W + Z_W);
    S_W = Math.max(3.0, Math.floor((S_W * f) / 0.125) * 0.125);
    Z_W = Math.max(2.625, Math.floor((room - S_W) / 0.125) * 0.125);
  }
  const s0 = T_PARTY;
  const sS = s0 + S_W;
  const sD = sS + T_IN + Z_W;
  if (sD > sCi - 0.4) return null;
  const tF = T_FAC, tN = tF + ROOM_D, tC = tN + T_IN, tC2 = tC + FLUR_W, tG0 = tC2 + T_IN, tG1 = D - T_GAL;
  if (tG1 - tG0 < 2.0) return null;
  const sB = s0 + BAD_W, sW0 = sB + T_IN, sW1 = sW0 + WC_W, sDi = sW1 + T_IN;
  if (sD - sDi < 1.5) return null;
  // Netto-Wohnung: Umriss ohne Außen-, Laubengang- und halbe Trennwände
  const L1 = coords(F1, cf).s;
  const L2 = coords(F2, cf).s;
  let net: Polygon[] = [mm(poly)];
  const half = (f: Frame, s0b: number, s1b: number, t0b: number, t1b: number) => mm(rect(f, s0b, s1b, t0b, t1b));
  // Fassade (beide Schenkel), Laubengang (Schenkel 1 und 2 bis zur Hofecke), Trennwände
  const cutters = [
    half(F1, -50, L1 + 50, -50, tF), half(F2, -50, L2 + 50, -50, tF),
    half(F1, -50, sCi + 0.001, tG1, 50), half(F1, -50, s0, -50, 50), half(F2, -50, s0, -50, 50),
  ];
  // Laubengang am zweiten Schenkel (kurzes Stück hinter der Hofecke)
  const ci2 = coords(F2, ci);
  cutters.push(half(F2, -50, ci2.s + 0.001, ci2.t - T_GAL, 50));
  for (const c of cutters) net = net.flatMap((p) => clipDifference(p, c));
  net = net.filter((p) => polygonArea(p) > 1e6).sort((p, q) => polygonArea(q) - polygonArea(p));
  if (!net.length) return null;
  const netP = net[0]!;
  const rooms: { type: string; label: string; ps: P[] }[] = [
    { type: 'SCHLAFEN', label: 'Schlafen', ps: rect(F1, s0, sS, tF, tN) },
    { type: 'ZIMMER', label: 'Zimmer', ps: rect(F1, sS + T_IN, sD, tF, tN) },
    { type: 'FLUR', label: 'Flur', ps: rect(F1, s0, sD, tC, tC2) },
    { type: 'BAD', label: 'Bad', ps: rect(F1, s0, sB, tG0, tG1) },
    { type: 'WC', label: 'WC', ps: rect(F1, sW0, sW1, tG0, tG1) },
    { type: 'DIELE', label: 'Diele', ps: rect(F1, sDi, sD, tG0, tG1) },
  ];
  // Abstellraum in der dunklen Mittelzone am Ende des Nachtflurs (Nutzer 26.11.2026: nie an der Laubengang- oder Außenfassade)
  const sA0 = sD + T_IN, sA1 = sA0 + ABST_W;
  const abst0 = sA1 < sCi - 0.15 ? rect(F1, sA0, sA1, tC, tC2) : null;
  const grow = (ps: P[]) => {
    // Raum um die Innenwand vergrößert (Fuge zur Wohnküche)
    const c = ps.reduce((t, q) => ({ x: t.x + q.x / ps.length, y: t.y + q.y / ps.length }), { x: 0, y: 0 });
    return mm(ps.map((q) => { const d = unit(sub(q, c)); return { x: q.x + d.x * T_IN * Math.SQRT2, y: q.y + d.y * T_IN * Math.SQRT2 }; }));
  };
  const wkWith = (extra: P[][]): Polygon[] => {
    const occ = clipUnion([...rooms.map((r) => r.ps), ...extra].map(grow));
    let w: Polygon[] = [netP];
    for (const o of occ) w = w.flatMap((p) => clipDifference(p, o));
    return w.filter((p) => polygonArea(p) > 2e6).sort((p, q) => polygonArea(q) - polygonArea(p));
  };
  // Schenkel 2: Zimmer an der Wohnküche an der Fassade (im Netto-Umriss) – breiter, bis die Wohnküche (vor der Loggia) WK_MAX hält
  let Z2_W = Z_W;
  let z2: P[] | null = null;
  let wk: Polygon[] = [];
  let abst: P[] | null = null;
  // mit Abstellraum, sonst ohne (kleine Ecken: die Wohnküche bliebe zu klein)
  for (const ab of abst0 ? [abst0, null] : [null]) {
    for (let w = Z_W; w <= Z2_MAX + 1e-9; w += 0.25) {
      const cand = rect(F2, s0, s0 + w, tF, tF + ROOM_D);
      if (clipDifference(mm(cand), netP).reduce((t, p) => t + polygonArea(p), 0) / 1e6 > 0.05) break;
      const ww = wkWith([cand, ...(ab ? [ab] : [])]);
      if (!ww.length || polygonArea(ww[0]!) / 1e6 < 28) break;
      z2 = cand; Z2_W = w; wk = ww; abst = ab;
      if (polygonArea(ww[0]!) / 1e6 <= WK_MAX) break;
    }
    if (z2) break;
  }
  if (!z2 || !wk.length) return null;
  rooms.push({ type: 'ZIMMER', label: 'Zimmer', ps: z2 });
  if (abst) rooms.push({ type: 'ABSTELL', label: 'Abstellraum', ps: abst });
  const wkP = m(wk[0]!);
  // Prüfung: Mindestflächen
  const minA: Record<string, number> = { SCHLAFEN: 12, ZIMMER: 9, BAD: 4, WC: 1.4, DIELE: 3, FLUR: 2, WOHNKUECHE: 25, ABSTELL: 1.5 };
  const out: Rm[] = rooms.map((r) => ({ type: r.type, label: r.label, areaM2: Math.round((polygonArea(mm(r.ps)) / 1e6) * 100) / 100, polygon: r.ps }));
  out.push({ type: 'WOHNKUECHE', label: 'Wohnküche', areaM2: Math.round((polygonArea(wk[0]!) / 1e6) * 100) / 100, polygon: wkP });
  if (out.some((r) => r.areaM2 < (minA[r.type] ?? 0))) return null;
  // Wände: Außenring (Umriss ohne Netto) und Innenwände (Netto ohne Räume)
  const roomU = clipUnion(out.map((r) => mm(r.polygon)));
  let inner: Polygon[] = [netP];
  for (const r of roomU) inner = inner.flatMap((p) => clipDifference(p, r));
  let outer: Polygon[] = [mm(poly)];
  outer = outer.flatMap((p) => clipDifference(p, netP));
  // Türen (Lücke in der Innenwand): Lage auf der gemeinsamen Kante, Rahmen
  const doors: { a: P; b: P; kind: 'entrance' | 'interior'; swing: 'in'; hinge: 'a' }[] = [];
  const gaps: Polygon[] = [];
  const door = (f: Frame, sMid: number, t0: number, t1: number, w: number, kind: 'entrance' | 'interior' = 'interior') => {
    gaps.push(mm(rect(f, sMid - w / 2, sMid + w / 2, t0 - 0.02, t1 + 0.02)));
    doors.push({ a: at(f, sMid - w / 2, (t0 + t1) / 2), b: at(f, sMid + w / 2, (t0 + t1) / 2), kind, swing: 'in', hinge: 'a' });
  };
  const doorAcross = (f: Frame, s0d: number, s1d: number, tMid: number, w: number) => {
    // Tür in einer Wand quer zu s (Wand bei s ∈ [s0d, s1d]) auf Höhe tMid
    gaps.push(mm(rect(f, s0d - 0.02, s1d + 0.02, tMid - w / 2, tMid + w / 2)));
    doors.push({ a: at(f, (s0d + s1d) / 2, tMid - w / 2), b: at(f, (s0d + s1d) / 2, tMid + w / 2), kind: 'interior', swing: 'in', hinge: 'a' });
  };
  door(F1, sS - 0.7, tN, tC, DOOR_W); // Schlafen – Flur
  door(F1, sD - 0.7, tN, tC, DOOR_W); // Zimmer – Flur
  door(F1, s0 + BAD_W / 2, tC2, tG0, 0.8); // Bad – Flur
  door(F1, sW0 + WC_W / 2, tC2, tG0, 0.75); // WC – Flur
  door(F1, (sDi + sD) / 2, tC2, tG0, DOOR_W); // Diele – Flur
  doorAcross(F1, sD, sD + T_IN, (tG0 + tG1) / 2, DOOR_W); // Diele – Wohnküche
  // Zimmer am zweiten Schenkel – Wohnküche (Seitenwand zur Ecke)
  doorAcross(F2, s0 + Z2_W, s0 + Z2_W + T_IN, tF + ROOM_D - 0.8, DOOR_W);
  if (abst) doorAcross(F1, sD, sD + T_IN, (tC + tC2) / 2, 0.8); // Abstellraum am Flurende
  // Wohnungstür am Laubengang (Diele)
  gaps.push(mm(rect(F1, (sDi + sD) / 2 - ENTRY_W / 2, (sDi + sD) / 2 + ENTRY_W / 2, tG1 - 0.02, D + 0.05)));
  doors.push({ a: at(F1, (sDi + sD) / 2 - ENTRY_W / 2, D - T_GAL / 2), b: at(F1, (sDi + sD) / 2 + ENTRY_W / 2, D - T_GAL / 2), kind: 'entrance', swing: 'in', hinge: 'a' });
  for (const g of gaps) { inner = inner.flatMap((p) => clipDifference(p, g)); outer = outer.flatMap((p) => clipDifference(p, g)); }
  // Fenster: Fassade (Aufenthaltsräume), Laubengang (Bad, Diele, Wohnküche hinter der Diele)
  const windows: { a: P; b: P; sillM: number; heightM: number; frenchDoor: boolean }[] = [];
  const lines: { s: string; k: string; p: P[] }[] = [];
  const win = (f: Frame, s0w: number, s1w: number, tFace: number, wallT: number, sill = 0.9) => {
    const w = Math.min(WIN_MAX, s1w - s0w - 0.8);
    if (w < 0.6) return;
    const c = (s0w + s1w) / 2;
    for (const k of [0, 0.5, 1]) lines.push({ s: 'window', k: 'line', p: [at(f, c - w / 2, tFace + wallT * k), at(f, c + w / 2, tFace + wallT * k)] });
    windows.push({ a: at(f, c - w / 2, tFace + wallT / 2), b: at(f, c + w / 2, tFace + wallT / 2), sillM: sill, heightM: 1.4, frenchDoor: false });
  };
  win(F1, s0, sS, 0, T_FAC);
  win(F1, sS + T_IN, sD, 0, T_FAC);
  win(F2, s0, s0 + Z2_W, 0, T_FAC);
  // Wohnküche: je Schenkel ein Fenster vor ihrem Fassadenstück
  win(F1, sD + T_IN, Math.min(L1 - 1.0, sD + 4.5), 0, T_FAC);
  win(F2, s0 + Z2_W + T_IN, Math.min(L2 - 1.0, s0 + Z2_W + 4.5), 0, T_FAC);
  win(F1, s0, sB, D - T_GAL, T_GAL, 1.5);
  win(F1, sD + T_IN, sCi - 0.3, D - T_GAL, T_GAL, 1.2);
  const drawing: { s: string; k: string; p: P[] }[] = [
    ...outer.filter((p) => polygonArea(p) > 2000).map((p) => ({ s: 'wallOuter', k: 'poly', p: m(p) })),
    ...inner.filter((p) => polygonArea(p) > 2000).map((p) => ({ s: 'wallInner', k: 'poly', p: m(p) })),
    ...lines,
    ...doors.map((d) => ({ s: 'door', k: 'line', p: [d.a, d.b] })),
  ];
  const u0 = ((v0.units as Record<string, unknown>[] | undefined) ?? [])[0] ?? {};
  const wofl = Math.round(out.reduce((t, r) => t + r.areaM2, 0) * 100) / 100;
  // nur innen liegende Prüfpunkte (Räume im Umriss)
  if (out.some((r) => !r.polygon.every((q) => inPoly({ x: q.x + (cen.x - q.x) * 1e-3, y: q.y + (cen.y - q.y) * 1e-3 }, poly)))) return null;
  // Wandliste (3D-Fassade: Fenster liegen auf der Achse einer Außenwand): Fassade und Laubengang als Außenwand, Trennwände
  const g2 = ring.inner[ring.inner.length - 1]!;
  const ciF2 = coords(F2, ci);
  const walls: { a: P; b: P; thicknessM: number; kind: string }[] = [
    { a: at(F1, 0, T_FAC / 2), b: at(F1, L1, T_FAC / 2), thicknessM: T_FAC, kind: 'outer' },
    { a: at(F2, 0, T_FAC / 2), b: at(F2, L2, T_FAC / 2), thicknessM: T_FAC, kind: 'outer' },
    { a: at(F1, 0, D - T_GAL / 2), b: at(F1, sCi, D - T_GAL / 2), thicknessM: T_GAL, kind: 'outer' },
    { a: at(F2, 0, ciF2.t - T_GAL / 2), b: at(F2, ciF2.s, ciF2.t - T_GAL / 2), thicknessM: T_GAL, kind: 'outer' },
    { a: f0, b: g0, thicknessM: 2 * T_PARTY, kind: 'party' },
    { a: f2, b: g2, thicknessM: 2 * T_PARTY, kind: 'party' },
  ];
  const { model: _model, ...base } = v0;
  void _model;
  return {
    ...base,
    outline: poly.map((q) => ({ x: q.x, y: q.y })),
    units: [{ ...u0, unitType: zi, woflvM2: wofl, polygon: poly.map((q) => ({ x: q.x, y: q.y })), rooms: out, freisitze: [] }],
    walls,
    doors,
    windows,
    drawing,
    findings: [],
    conform: true,
    metrics: { ...((v0.metrics as Record<string, unknown> | undefined) ?? {}), wohnflaecheM2: wofl },
  };
}
