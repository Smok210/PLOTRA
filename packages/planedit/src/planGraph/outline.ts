// Wandgraph (Dok. 57 E3, Restpunkt): Wohnungsumrisse `units[].polygon` nach einer Knotenverschiebung nachführen.
//
// Konvention des Generators (Fixtures Neustadt, 84°-Ecke, Gebäudefuge): der Umriss liegt auf der Achse von Trenn-, Kern- und
// Brüstungswänden samt der Wand zur Galerie (Außenwand mit facade 'galerie', bis DTO 34 Brüstung) und auf der Innenfläche der übrigen
// Außenwände. Statt den Umriss neu zu vereinigen, behält jede Kante des Umrisses ihre tragende Gerade (Achse bzw. Fläche einer Wand,
// d. h. Wand + Versatz quer): geänderte Wände liefern ihre neue Gerade, die Ecken sind die Schnitte benachbarter Geraden. Unveränderte
// Kanten bleiben damit Millimeter für Millimeter wie vom Generator.

import type { FpModel, FpModelWall, PtM } from '../floorPlanDto.js';
import { dist, lineX, onSeg, sub, unit, type Pt } from './geom.js';
import { toBuilding, toModelPt } from './sync.js';

/** Abstand, in dem eine Umrisskante als auf einer Wandgeraden liegend gilt (Polygone auf Millimeter gerundet) */
const ON_M = 0.004;
type Wall = Pick<FpModelWall, 'id' | 'a' | 'b' | 'thickness'> & { kind?: FpModelWall['kind']; facade?: FpModelWall['facade'] };
/** Wände, auf denen ein Umriss liegen kann: Achse von Trenn-, Kern- und Brüstungswänden, Innenfläche der Außenwände */
const OUTLINE_KINDS = new Set(['trenn', 'kern', 'bruestung', 'aussen']);
/** tragende Gerade einer Kante: Wand und Versatz quer zur Achse (links positiv); ohne Wand die alte Kante selbst */
interface Carrier { wall: string | null; off: number; p: Pt; q: Pt; /** Ecke des Ausgangsumrisses am Anfang p */ orig?: PtM }

/** Mindestwinkel (Sinus, ≈ 11°) zwischen Nachbarkanten, unter dem nicht geschnitten wird */
const SKEW_MIN = 0.2;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Gerade der Wand (neue bzw. alte Lage) mit Versatz `off`: Punkt und Richtung */
function lineOf(w: Wall, off: number): { p: Pt; d: Pt } {
  const d = unit(sub(w.b as Pt, w.a as Pt));
  return { p: [w.a[0] - d[1] * off, w.a[1] + d[0] * off], d };
}

/**
 * Teilstücke der Kante p–q mit ihrer tragenden Geraden: Wände, deren Achse bzw. Fläche die Kante enthält und sich mit ihr überdeckt.
 * Liegen mehrere Wände nacheinander auf der Kante (Kette, deren Mittelknoten wandert), wird die Kante an den Wandenden geteilt.
 */
function carriers(p: Pt, q: Pt, walls: readonly Wall[], changed: ReadonlySet<string>): Carrier[] {
  const L = dist(p, q);
  if (!(L > 1e-6)) return [];
  const hits: { w: Wall; off: number; s0: number; s1: number }[] = [];
  for (const w of walls) {
    const a = onSeg(w.a as Pt, w.b as Pt, p), b = onSeg(w.a as Pt, w.b as Pt, q);
    if (!(a.len > 1e-6)) continue;
    const h = w.thickness / 2;
    const off = [0, h, -h].find((o) => Math.abs(a.off - o) <= ON_M && Math.abs(b.off - o) <= ON_M);
    if (off === undefined) continue;
    // Überdeckung längs der Kante (Wandenden um die halbe Stärke verlängert: die Fläche läuft bis in die Ecke)
    const ext = h + ON_M;
    const lo = Math.max(Math.min(a.t, b.t), -ext), hi = Math.min(Math.max(a.t, b.t), a.len + ext);
    if (hi - lo < 0.01) continue;
    // Lage auf der Kante (0 bei p, L bei q)
    const toEdge = (t: number): number => (b.t >= a.t ? t - a.t : a.t - t);
    const s0 = Math.max(0, Math.min(toEdge(lo), toEdge(hi))), s1 = Math.min(L, Math.max(toEdge(lo), toEdge(hi)));
    if (s1 - s0 >= 0.01) hits.push({ w, off, s0, s1 });
  }
  if (!hits.some((h) => changed.has(h.w.id))) return [{ wall: null, off: 0, p, q }];
  // Teilstücke an den inneren Wandenden
  const cuts = [...new Set([0, L, ...hits.flatMap((h) => [h.s0, h.s1]).filter((s) => s > 0.01 && s < L - 0.01)].map((s) => Math.round(s * 1e4) / 1e4))].sort((x, y) => x - y);
  const at = (s: number): Pt => [p[0] + ((q[0] - p[0]) * s) / L, p[1] + ((q[1] - p[1]) * s) / L];
  const out: Carrier[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const m = (cuts[i]! + cuts[i + 1]!) / 2;
    const cover = hits.filter((h) => h.s0 <= m && h.s1 >= m);
    // eine unveränderte Wand hält das Stück fest; sonst die geänderte
    const h = cover.find((x) => !changed.has(x.w.id)) ?? cover[0];
    const c: Carrier = h ? { wall: h.w.id, off: h.off, p: at(cuts[i]!), q: at(cuts[i + 1]!) } : { wall: null, off: 0, p: at(cuts[i]!), q: at(cuts[i + 1]!) };
    const last = out[out.length - 1];
    if (last && last.wall === c.wall && last.off === c.off) last.q = c.q;
    else out.push(c);
  }
  return out;
}

/**
 * Umriss (gebäudelokal) nach einer Wandänderung: `before`/`after` die Wände des Teilstücks vor bzw. nach der Operation (gleiche
 * Kennungen). Ohne Kante an einer geänderten Wand kommt dasselbe Array zurück.
 */
export function followOutline(poly: readonly PtM[], frame: FpModel['frame'], before: readonly Wall[], after: readonly Wall[]): readonly PtM[] {
  if (poly.length < 3) return poly;
  const afterById = new Map(after.map((w) => [w.id, w]));
  const changed = new Set<string>();
  for (const w of before) {
    const n = afterById.get(w.id);
    if (!n || dist(n.a as Pt, w.a as Pt) > 1e-7 || dist(n.b as Pt, w.b as Pt) > 1e-7) changed.add(w.id);
  }
  if (!changed.size) return poly;
  const M = poly.map((p) => toModelPt(frame, p));
  const edges: Carrier[] = [];
  for (let i = 0; i < M.length; i++) {
    const cs = carriers(M[i]!, M[(i + 1) % M.length]!, before, changed);
    if (cs[0]) cs[0].orig = poly[i];
    edges.push(...cs);
  }
  if (!edges.some((e) => e.wall !== null && changed.has(e.wall))) return poly;
  const beforeById = new Map(before.map((w) => [w.id, w]));
  /** neue Gerade einer Kante: geänderte Wand in neuer Lage, sonst die alte Kante */
  const newLine = (e: Carrier): { p: Pt; d: Pt } => {
    const w = e.wall !== null && changed.has(e.wall) ? afterById.get(e.wall) : undefined;
    return w ? lineOf(w, e.off) : { p: e.p, d: unit(sub(e.q, e.p)) };
  };
  /** alte Ecke über die geänderte Wand mitnehmen (Lage längs der Wand im Verhältnis, Versatz bleibt) – bei parallelen Nachbarn */
  const carry = (e: Carrier, v: Pt): Pt => {
    const w0 = e.wall !== null ? beforeById.get(e.wall) : undefined, w1 = e.wall !== null ? afterById.get(e.wall) : undefined;
    if (!w0 || !w1 || !changed.has(w0.id)) return v;
    const o = onSeg(w0.a as Pt, w0.b as Pt, v);
    const n = lineOf(w1, 0), len1 = dist(w1.a as Pt, w1.b as Pt);
    const t = o.len > 0 ? (o.t / o.len) * len1 : 0;
    return [w1.a[0] + n.d[0] * t - n.d[1] * o.off, w1.a[1] + n.d[1] * t + n.d[0] * o.off];
  };
  /**
   * Fast parallele Nachbarn an einem T-Knoten (84°-Ecke: Trennwand endet kurz vor der Kernecke, die nächste Umrisskante liegt auf
   * der um wenige Grad geknickten Kernwand): die Ecke wird an der Wand geschnitten, an der die geänderte Wand endet. Der Umriss
   * läuft auf der neuen Geraden bis zu dieser Wand, auf ihr (Achse bzw. Fläche wie der alte Umriss) bis zur Nachbargeraden und
   * dort weiter – zwei Ecken statt einer mitgenommenen. Ohne passende Wand null.
   */
  const cutAt = (ec: Carrier, lc: { p: Pt; d: Pt }, lo: { p: Pt; d: Pt }, v: Pt): [Pt, Pt] | null => {
    const w0 = beforeById.get(ec.wall!), w1 = afterById.get(ec.wall!);
    if (!w0 || !w1) return null;
    // Wandende an der alten Ecke, neue Lage dieses Endes
    const atA = dist(w0.a as Pt, v) <= dist(w0.b as Pt, v);
    const end = (atA ? w1.a : w1.b) as Pt;
    let best: { x0: Pt; x1: Pt; d: number } | null = null;
    for (const h of after) {
      if (h.id === w1.id) continue;
      const o = onSeg(h.a as Pt, h.b as Pt, end);
      if (!(o.len > 1e-6) || Math.abs(o.off) > ON_M || o.t < -ON_M || o.t > o.len + ON_M) continue;
      if (h.kind !== undefined && !OUTLINE_KINDS.has(h.kind)) continue;
      // Gerade der Wand nach der Konvention des Generators: Achse, bei Außenwänden die Fläche auf der Seite der alten Ecke
      const hb = beforeById.get(h.id) ?? h, ov = onSeg(hb.a as Pt, hb.b as Pt, v).off, hh = h.thickness / 2;
      const off = h.kind === 'aussen' && h.facade !== 'galerie' ? Math.sign(ov) * hh : 0;
      const lh = lineOf(h, off);
      const x0 = lineX(lc.p, lc.d, lh.p, lh.d, SKEW_MIN), x1 = lineX(lh.p, lh.d, lo.p, lo.d, SKEW_MIN);
      if (!x0 || !x1) continue;
      // das Brückenstück bleibt kurz (Größenordnung Wandstärke plus Verschiebung), sonst passt die Wand nicht zur Ecke
      const d = Math.abs(ov - off);
      if (dist(x0, x1) > dist(v, end) + 2 * hh + 0.5) continue;
      if (!best || d < best.d) best = { x0, x1, d };
    }
    return best ? [best.x0, best.x1] : null;
  };
  const isChanged = (e: Carrier): boolean => e.wall !== null && changed.has(e.wall);
  const out: { p: Pt; orig?: PtM }[] = [];
  for (let i = 0; i < edges.length; i++) {
    const e0 = edges[(i - 1 + edges.length) % edges.length]!, e1 = edges[i]!;
    const v = e1.p; // alte Ecke zwischen e0 und e1
    const touched = isChanged(e0) || isChanged(e1);
    if (!touched) { out.push({ p: v, orig: e1.orig }); continue; }
    const l0 = newLine(e0), l1 = newLine(e1);
    const x = lineX(l0.p, l0.d, l1.p, l1.d, SKEW_MIN);
    if (x) { out.push({ p: x }); continue; }
    // fast parallele Nachbarn (Knick von wenigen Grad an schiefen Ecken): der Schnitt liefe weit weg – an der Wand am Knoten
    // schneiden; nur wenn es keine gibt, wandert die Ecke mit der Wand
    const c = isChanged(e0) ? cutAt(e0, l0, l1, v) : null;
    const c1 = c ?? (isChanged(e1) ? cutAt(e1, l1, l0, v) : null);
    if (c) { out.push({ p: c[0] }, { p: c[1] }); continue; }
    if (c1) { out.push({ p: c1[1] }, { p: c1[0] }); continue; }
    out.push({ p: carry(isChanged(e1) ? e1 : e0, v) });
  }
  // doppelte und gerade durchlaufende Ecken weg (Teilungspunkte, die nach der Änderung wieder auf einer Geraden liegen)
  let pts = out.filter((v, i) => dist(v.p, out[(i + 1) % out.length]!.p) > 5e-4);
  pts = pts.filter(({ p }, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length]!.p, b = pts[(i + 1) % pts.length]!.p;
    const da = unit(sub(p, a)), db = unit(sub(b, p));
    return Math.abs(da[0] * db[1] - da[1] * db[0]) > 1e-4 || da[0] * db[0] + da[1] * db[1] < 0;
  });
  if (pts.length < 3 || pts.some(({ p }) => !Number.isFinite(p[0]) || !Number.isFinite(p[1]))) return poly;
  return pts.map(({ p, orig }) => { if (orig) return orig; const b = toBuilding(frame, p); return { x: r3(b.x), y: r3(b.y) }; });
}
