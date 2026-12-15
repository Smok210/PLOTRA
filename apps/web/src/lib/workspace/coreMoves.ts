// Treppenhaus im Regelgeschoss verschoben (Editor, Operation core.move, Nutzer 13.12.2026: „Kernwände … automatisch in allen
// Geschossen anpassen“): Die bearbeitete Variante führt den Versatz nur im Bauteilmodell (`coreMoves`, Sperrflächen); Treppe, Podest,
// Aufzug und Schächte der Variante (`cores`, `circulation`, `shafts`) stehen noch an der Stelle des Generators. Wer daraus ableitet
// (EG- und UG-Grundriss), bekommt hier die Variante mit verschobenen Flächen – wie die Zeichnung (planModelDraw.ts coreShift).
import type { FpVariant, PtM } from './floorPlanDto';
import { fpModelToBuilding, parseFpModel } from './floorPlanDto';
import { toModelPt } from '../planGraph/sync';

const shifted = new WeakMap<object, FpVariant>();

/** Variante mit Kernflächen an der Lage nach den Kernverschiebungen ihres Modells; ohne Verschiebung die Variante selbst */
export function withCoreMoves(v: FpVariant): FpVariant {
  const hit = shifted.get(v);
  if (hit) return hit;
  const parts = parseFpModel(v) ?? [];
  const steps = parts.flatMap((p) => (p.coreMoves ?? []).map((m) => ({ frame: p.frame, ...m })));
  if (!steps.length) return v;
  /** Versatz einer Fläche nach den Schritten, deren Kasten ihr Schwerpunkt trifft */
  const shiftOf = (poly: PtM[], shaft: boolean): [number, number] => {
    if (!poly.length) return [0, 0];
    let c: PtM = { x: poly.reduce((s, q) => s + q.x, 0) / poly.length, y: poly.reduce((s, q) => s + q.y, 0) / poly.length };
    let dx = 0, dy = 0;
    for (const st of steps) {
      if (st.shaft && !shaft) continue;
      const [mx, my] = toModelPt(st.frame, c);
      if (mx < st.box[0] - 0.3 || mx > st.box[2] + 0.3 || my < st.box[1] - 0.3 || my > st.box[3] + 0.3) continue;
      const o = fpModelToBuilding(st.frame, [0, 0]), q = fpModelToBuilding(st.frame, st.d);
      dx += q.x - o.x; dy += q.y - o.y;
      c = { x: c.x + q.x - o.x, y: c.y + q.y - o.y };
    }
    return [dx, dy];
  };
  const apply = (poly: PtM[], [dx, dy]: [number, number]): PtM[] =>
    (dx || dy) && poly.length ? poly.map((q) => ({ x: Math.round((q.x + dx) * 10000) / 10000, y: Math.round((q.y + dy) * 10000) / 10000 })) : poly;
  const move = (poly: PtM[], shaft: boolean): PtM[] => apply(poly, shiftOf(poly, shaft));
  // ein Treppenhaus wandert als Ganzes (Treppe, Podest, Aufzug): einzeln geprüft blieb ein Teil, dessen Schwerpunkt knapp außerhalb
  // des Kastens lag, stehen – der Kern riss in zwei Hälften (Nutzer 14.12.2026, Darmstadt)
  const coreShift = (c: { stair: PtM[]; landing: PtM[]; lift?: PtM[] }): [number, number] => {
    const all = [shiftOf(c.stair, false), shiftOf(c.landing, false), ...(c.lift ? [shiftOf(c.lift, false)] : [])];
    return all.reduce((a, b) => (Math.hypot(b[0], b[1]) > Math.hypot(a[0], a[1]) ? b : a), [0, 0] as [number, number]);
  };
  const coreShifts = (v.cores ?? []).map(coreShift);
  /** Podestfläche der Erschließung: mit dem Treppenhaus, an dem sie liegt */
  const landingShift = (poly: PtM[]): [number, number] => {
    const own = shiftOf(poly, false);
    if (own[0] || own[1] || !poly.length) return own;
    const c = { x: poly.reduce((s, q) => s + q.x, 0) / poly.length, y: poly.reduce((s, q) => s + q.y, 0) / poly.length };
    let best: [number, number] = [0, 0], bd = 1.5;
    (v.cores ?? []).forEach((k, i) => {
      const d = Math.min(...[...k.stair, ...k.landing, ...(k.lift ?? [])].map((q) => Math.hypot(q.x - c.x, q.y - c.y)));
      if (d < bd) { bd = d; best = coreShifts[i]!; }
    });
    return best;
  };
  // Kernwände aus dem Modell (an der neuen Lage); die übrigen Wände der Variante bleiben (Fassade, Trennwände – die EG-Ableitung
  // liest daraus nur Kern und Schacht)
  const moved = parts.filter((p) => p.coreMoves?.some((m) => !m.shaft));
  const kern = moved.flatMap((p) => p.walls.filter((w) => w.kind === 'kern').map((w) => ({ a: fpModelToBuilding(p.frame, w.a), b: fpModelToBuilding(p.frame, w.b), thicknessM: w.thickness, kind: 'core' as const })));
  const inMoved = (q: PtM) => moved.some((p) => { const [mx, my] = toModelPt(p.frame, q); return p.coreMoves!.some((m) => !m.shaft && mx > m.box[0] - 0.4 && mx < m.box[2] + 0.4 && my > m.box[1] - 0.4 && my < m.box[3] + 0.4); });
  const walls = kern.length ? [...(v.walls ?? []).filter((w) => w.kind !== 'core' || !inMoved({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 })), ...kern.filter((w) => inMoved({ x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 }))] : v.walls;
  const out: FpVariant = {
    ...v,
    walls,
    cores: (v.cores ?? []).map((c, i) => ({ ...c, stair: apply(c.stair, coreShifts[i]!), landing: apply(c.landing, coreShifts[i]!), ...(c.lift ? { lift: apply(c.lift, coreShifts[i]!) } : {}) })),
    shafts: (v.shafts ?? []).map((s) => move(s, true)),
    circulation: (v.circulation ?? []).map((c) => (c.kind === 'LANDING' ? { ...c, polygon: apply(c.polygon, landingShift(c.polygon)) } : c))
  };
  shifted.set(v, out);
  return out;
}

/** Pläne mit verschobenen Kernflächen (unveränderte Einträge bleiben dieselben Objekte) */
export function plansWithCoreMoves<T extends { variant: FpVariant }>(plans: readonly T[]): T[] {
  return plans.map((p) => { const v = withCoreMoves(p.variant); return v === p.variant ? p : { ...p, variant: v }; });
}
