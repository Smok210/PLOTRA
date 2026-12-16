/**
 * Sauberkeit eines gesetzten Grundrisses (Nutzer 12./13.12.2026: „verzogene Wände, Versätze, zu dicke Innenwände, Doppelwände –
 * alle Gebäude, auch selbstgezeichnete, sollen saubere Grundrisse erhalten“). Prüft das Bauteilmodell einer Variante im Gebäuderahmen:
 *  - doppel:   zwei parallele Wandkörper liegen über mehr als 0,3 m übereinander
 *  - versatz:  zwei parallele Wände stoßen mit 1,5 … 30 cm seitlichem Versatz Ende an Ende, ohne bündige Seite (Kernrisalit 0,5 m
 *              zählt nicht)
 *  - dick:     Innenwand über 20 cm, Trennwand über 30 cm
 *  - loch:     Lochprüfung des Modells (modelClosureIssues)
 *  - frei:     Wandende ohne Anschluss an eine andere Wand oder offene Raumgrenze
 *  - spitz:    Raumecke unter 65°
 *  - splitter: Raum unter 1 m²
 *  - leer:     Fläche der Wohnung über 0,5 m², die weder Raum noch Wand ist
 *  - quer:     Wand läuft durch einen Raum (über 0,3 m² Wandkörper mehr als 5 cm innerhalb des Raums)
 *  - deckung:  zwei Räume überdecken sich (über 0,3 m²)
 *  - modell:   Bauteilmodell blieb rechtwinklig neben dem Haus (Abbildung misslungen)
 *  - aussen:   Raumecke mehr als 10 cm außerhalb des Gebäudeumrisses (wenn übergeben)
 */
import { writeFileSync } from 'node:fs';
import { modelClosureIssues, modelToBuilding, type FloorPlanModelDTO } from '@/host/model';

type P = { x: number; y: number };
export type Defect = 'doppel' | 'versatz' | 'dick' | 'loch' | 'frei' | 'spitz' | 'splitter' | 'aussen' | 'leer' | 'quer' | 'deckung' | 'modell';
export interface DefectHit { kind: Defect; at: P; note: string }

interface W { id: string; kind: string; A: P; B: P; t: number; L: number; d: P; md: number }

const sub = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const dot = (a: P, b: P): number => a.x * b.x + a.y * b.y;
const crs = (a: P, b: P): number => a.x * b.y - a.y * b.x;
function dSeg(q: P, a: P, b: P): number {
  const v = sub(b, a);
  const t = Math.max(0, Math.min(1, dot(sub(q, a), v) / (dot(v, v) || 1)));
  return Math.hypot(q.x - a.x - t * v.x, q.y - a.y - t * v.y);
}

function wallsOf(models: FloorPlanModelDTO[]): W[] {
  const out: W[] = [];
  models.forEach((md, mi) => {
    for (const w of md.walls) {
      if (!(w.thickness > 0) || w.kind === 'virtuell' || w.kind === 'bruestung') continue;
      const A = modelToBuilding(md.frame, w.a);
      const B = modelToBuilding(md.frame, w.b);
      const L = Math.hypot(B.x - A.x, B.y - A.y);
      if (L < 0.02) continue;
      out.push({ id: w.id, kind: w.kind, A, B, t: w.thickness, L, d: { x: (B.x - A.x) / L, y: (B.y - A.y) / L }, md: mi });
    }
  });
  return out;
}

function inPoly(q: P, poly: P[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > q.y !== b.y > q.y && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

export function planDefects(variant: { model?: FloorPlanModelDTO[]; units?: { polygon?: P[]; rooms?: { type?: string; label?: string; polygon: P[] }[]; freisitze?: { kind?: string; polygon: P[] }[] }[] }, outline?: P[], region?: P[]): DefectHit[] {
  const hits: DefectHit[] = [];
  const models = variant.model ?? [];
  for (const md of models) if ((md as { skew?: { rectified?: boolean } }).skew?.rectified) hits.push({ kind: 'modell', at: { x: 0, y: 0 }, note: 'rechtwinklig' });
  const walls = wallsOf(models);
  for (let i = 0; i < walls.length; i++) {
    const a = walls[i]!;
    if (a.kind === 'innen' && a.t > 0.2 + 1e-6) hits.push({ kind: 'dick', at: a.A, note: `${a.kind} ${a.t.toFixed(3)}` });
    if (a.kind === 'trenn' && a.t > 0.3 + 1e-6) hits.push({ kind: 'dick', at: a.A, note: `${a.kind} ${a.t.toFixed(3)}` });
    for (let j = i + 1; j < walls.length; j++) {
      const b = walls[j]!;
      if (Math.abs(crs(a.d, b.d)) > 0.02) continue;
      // seitlicher Abstand der Achsen, Überdeckung längs a
      const off = Math.abs(crs(a.d, sub(b.A, a.A)));
      const p0 = dot(sub(b.A, a.A), a.d), p1 = dot(sub(b.B, a.A), a.d);
      const ov = Math.min(a.L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1));
      if (Math.min(a.L, b.L) < 0.3) continue;
      if (ov > 0.3 && off < (a.t + b.t) / 2 - 0.01) hits.push({ kind: 'doppel', at: a.A, note: `${a.kind}/${b.kind} ${ov.toFixed(2)} m, ${(off * 100).toFixed(0)} cm` });
      else if (ov > -0.05 && ov <= 0.3 && off > 0.015 && off < 0.3) {
        // Versatz nur, wenn keine Wandseite bündig durchläuft (dünne Wand an dicker: eine Seite bündig ist sauber)
        const sgn = crs(a.d, sub(b.A, a.A)) > 0 ? 1 : -1;
        const flushL = Math.abs(sgn * off + b.t / 2 - a.t / 2) < 0.015;
        const flushR = Math.abs(sgn * off - b.t / 2 + a.t / 2) < 0.015;
        // Stoß an einer Querwand (versetzte Anschlüsse beiderseits einer Trenn- oder Innenwand) ist kein Versatz in der Wand
        const ends = [a.A, a.B].flatMap((p) => [b.A, b.B].map((q) => ({ p, q, d: Math.hypot(p.x - q.x, p.y - q.y) }))).sort((x, y) => x.d - y.d)[0]!;
        const M = { x: (ends.p.x + ends.q.x) / 2, y: (ends.p.y + ends.q.y) / 2 };
        const across = walls.some((c) => c !== a && c !== b && Math.abs(crs(a.d, c.d)) > 0.5 && dSeg(M, c.A, c.B) <= c.t / 2 + 0.02);
        if (!flushL && !flushR && !across) hits.push({ kind: 'versatz', at: a.A, note: `${a.kind}/${b.kind} ${(off * 100).toFixed(1)} cm` });
      }
    }
  }
  // freie Wandenden (ein Ende an einer offenen Raumgrenze, z. B. Kochnische zum Wohnen, oder an einer Loggia-Brüstung ist gewollt)
  const open: { A: P; B: P }[] = [];
  for (const md of models) for (const w of md.walls) if (w.kind === 'virtuell' || w.kind === 'bruestung' || !(w.thickness > 0)) open.push({ A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) });
  for (const a of walls) {
    for (const E of [a.A, a.B]) {
      const joined = walls.some((b) => b !== a && dSeg(E, b.A, b.B) <= b.t / 2 + 0.03) || open.some((o) => dSeg(E, o.A, o.B) <= 0.08);
      if (!joined) hits.push({ kind: 'frei', at: E, note: `${a.kind} ${a.id}` });
    }
  }
  models.forEach((md) => {
    for (const s of modelClosureIssues(md)) hits.push({ kind: 'loch', at: { x: 0, y: 0 }, note: s.slice(0, 80) });
  });
  for (const u of variant.units ?? []) {
    for (const r of u.rooms ?? []) {
      const p = r.polygon;
      const n = p.length;
      if (n < 3) continue;
      const area = Math.abs(p.reduce((s, q, k) => s + q.x * p[(k + 1) % n]!.y - p[(k + 1) % n]!.x * q.y, 0)) / 2;
      if (outline)
        for (const q of p) {
          if (inPoly(q, outline)) continue;
          const d = Math.min(...outline.map((a, k) => dSeg(q, a, outline[(k + 1) % outline.length]!)));
          if (d > 0.1) { hits.push({ kind: 'aussen', at: q, note: `${r.type} ${d.toFixed(2)} m` }); break; }
        }
      if (area < 1 && r.type !== 'SCHACHT') hits.push({ kind: 'splitter', at: p[0]!, note: `${r.type} ${area.toFixed(2)} m²` });
      const sgn = Math.sign(p.reduce((s, q, k) => s + q.x * p[(k + 1) % n]!.y - p[(k + 1) % n]!.x * q.y, 0));
      // Punkte unter 0,1 m Abstand zusammenfassen (doppelte Punkte an einer Spitze ließen ihren Winkel ungeprüft, Sechseck 16.12.2026)
      const ps: P[] = [];
      for (const q of p) if (!ps.length || Math.hypot(q.x - ps[ps.length - 1]!.x, q.y - ps[ps.length - 1]!.y) >= 0.1) ps.push(q);
      while (ps.length > 3 && Math.hypot(ps[0]!.x - ps[ps.length - 1]!.x, ps[0]!.y - ps[ps.length - 1]!.y) < 0.1) ps.pop();
      const m = ps.length;
      for (let k = 0; k < m; k++) {
        const o = ps[k]!, u0 = sub(ps[(k + m - 1) % m]!, o), w0 = sub(ps[(k + 1) % m]!, o);
        const cr = crs(w0, u0) * sgn;
        // gerade durchlaufend (Kreuzprodukt ±0) ist 180°, keine Spitze
        const ang = Math.abs(cr) < 1e-12 ? (dot(u0, w0) > 0 ? 0 : 180) : cr < 0 ? 360 - (Math.atan2(-cr, dot(u0, w0)) * 180) / Math.PI : (Math.atan2(cr, dot(u0, w0)) * 180) / Math.PI;
        if (ang < 65) hits.push({ kind: 'spitz', at: o, note: `${r.type} ${ang.toFixed(0)}°` });
      }
    }
  }
  // Abdeckung je Wohnung im Raster 0,2 m
  const G = 0.2;
  const edgeDist = (q: P, poly: P[]): number => Math.min(...poly.map((a, k) => dSeg(q, a, poly[(k + 1) % poly.length]!)));
  // Loggien liegen im Umriss und zählen als belegt (Rechteck 24 × 18: ummauerte Ecke mit Brüstung war „leer“)
  const loggias = (u: { freisitze?: { kind?: string; polygon: P[] }[] }) => (u.freisitze ?? []).filter((f) => f.kind === 'loggia' && f.polygon.length > 2);
  const allRooms = (variant.units ?? []).flatMap((u) => u.rooms ?? []);
  const allLoggias = (variant.units ?? []).flatMap(loggias);
  for (const u of region ? [{ polygon: region, rooms: allRooms, lg: allLoggias }] : (variant.units ?? []).map((x) => ({ ...x, lg: loggias(x) }))) {
    const up = u.polygon;
    const rooms = (u.rooms ?? []).filter((r) => r.polygon.length > 2);
    const lg = u.lg;
    if (!up || up.length < 3) continue;
    const xs = up.map((q) => q.x), ys = up.map((q) => q.y);
    let empty = 0, ex = 0, ey = 0, cross = 0, cx = 0, cy = 0, dup = 0, dx = 0, dy = 0;
    for (let x = Math.min(...xs) + G / 2; x < Math.max(...xs); x += G)
      for (let y = Math.min(...ys) + G / 2; y < Math.max(...ys); y += G) {
        const q = { x, y };
        if (!inPoly(q, up) || edgeDist(q, up) < 0.1) continue;
        const inWall = walls.find((w) => dSeg(q, w.A, w.B) <= w.t / 2 + 0.03);
        const rs = rooms.filter((r) => inPoly(q, r.polygon));
        if (!rs.length && !inWall && !lg.some((f) => inPoly(q, f.polygon))) { empty++; ex += x; ey += y; }
        if (rs.length > 1) { dup++; dx += x; dy += y; }
        if (inWall && rs.length && dSeg(q, inWall.A, inWall.B) <= inWall.t / 2 - 0.02 && rs.every((r) => edgeDist(q, r.polygon) > 0.05 + inWall.t / 2)) { cross++; cx += x; cy += y; }
      }
    const a = G * G;
    if (empty * a > 0.5) hits.push({ kind: 'leer', at: { x: ex / empty, y: ey / empty }, note: `${(empty * a).toFixed(1)} m²` });
    if (cross * a > 0.3) hits.push({ kind: 'quer', at: { x: cx / cross, y: cy / cross }, note: `${(cross * a).toFixed(1)} m²` });
    if (dup * a > 0.3) hits.push({ kind: 'deckung', at: { x: dx / dup, y: dy / dup }, note: `${(dup * a).toFixed(1)} m²` });
  }
  return hits;
}

/** Zählung je Art, kurz: „doppel 2 · frei 1“ */
export function defectSummary(hits: readonly DefectHit[]): string {
  const m = new Map<string, number>();
  for (const h of hits) m.set(h.kind, (m.get(h.kind) ?? 0) + 1);
  return [...m].map(([k, n]) => `${k} ${n}`).join(' · ') || 'sauber';
}

/** FREIFORM_DUMP=<Ordner>: Variante mit Wänden im Gebäuderahmen und Befunden als JSON (zum Zeichnen, scratch) */
export function dumpPlan(name: string, variant: { model?: FloorPlanModelDTO[]; units?: unknown[] }, hits: readonly DefectHit[], region?: unknown): void {
  const dir = process.env.FREIFORM_DUMP;
  if (!dir) return;
  const walls = (variant.model ?? []).flatMap((md) => md.walls.map((w) => ({ id: w.id, kind: w.kind, t: w.thickness, A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) })));
  writeFileSync(`${dir}/${name.replace(/[^\w]+/g, '_')}.json`, JSON.stringify({ walls, units: variant.units, hits, region }));
}
