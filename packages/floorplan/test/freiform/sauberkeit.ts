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
 *  - schief:   Innenwand weder parallel noch rechtwinklig zu einer Außenwand desselben Teilplans (> 2°; Nutzer 17.12.2026 „Diele wird schief“,
 *              Abstellraum mit schräger Wand an der verzogenen Ecke)
 *  - verzogen: Raumecke nicht rechtwinklig (> 2°), an der eine Innen- oder Trennwand beteiligt ist (Ecken zwischen zwei Fassaden zählen nicht)
 *  - moebel:   Möbel ragt mehr als 3 cm in einen Wandkörper (Nutzer 17.12.2026: Möbel über der Wand an der verzogenen Ecke)
 */
import { writeFileSync } from 'node:fs';
import { modelClosureIssues, modelToBuilding, type FloorPlanModelDTO } from '@/host/model';

type P = { x: number; y: number };
export type Defect = 'doppel' | 'versatz' | 'dick' | 'loch' | 'frei' | 'spitz' | 'splitter' | 'schief' | 'moebel' | 'verzogen';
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

export function planDefects(variant: { model?: FloorPlanModelDTO[]; units?: { rooms?: { type?: string; label?: string; polygon: P[] }[] }[] }): DefectHit[] {
  const hits: DefectHit[] = [];
  const models = variant.model ?? [];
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
        if (!flushL && !flushR) hits.push({ kind: 'versatz', at: a.A, note: `${a.kind}/${b.kind} ${(off * 100).toFixed(1)} cm` });
      }
    }
  }
  // freie Wandenden (ein Ende an einer offenen Raumgrenze, z. B. Kochnische zum Wohnen, ist gewollt)
  const open: { A: P; B: P }[] = [];
  for (const md of models) for (const w of md.walls) if (w.kind === 'virtuell' || !(w.thickness > 0)) open.push({ A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) });
  for (const a of walls) {
    for (const E of [a.A, a.B]) {
      const joined = walls.some((b) => b !== a && dSeg(E, b.A, b.B) <= b.t / 2 + 0.03) || open.some((o) => dSeg(E, o.A, o.B) <= 0.08);
      if (!joined) hits.push({ kind: 'frei', at: E, note: `${a.kind} ${a.id}` });
    }
  }
  // schiefe Innenwände und Möbel in Wänden, je Teilplan im Modellrahmen
  models.forEach((md) => {
    const solid = md.walls.filter((w) => w.kind !== 'virtuell' && w.thickness > 0);
    const dirOf = (w: { a: number[]; b: number[] }) => { const dx = w.b[0]! - w.a[0]!, dy = w.b[1]! - w.a[1]!, l = Math.hypot(dx, dy) || 1; return { x: dx / l, y: dy / l, l }; };
    const outer = solid.filter((w) => w.kind === 'aussen').map(dirOf).filter((d) => d.l > 1);
    for (const w of solid) {
      if (w.kind !== 'innen') continue;
      const d = dirOf(w);
      if (d.l < 0.3 || !outer.length) continue;
      const ok = outer.some((o) => Math.abs(crs(d, o)) < 0.035 || Math.abs(dot(d, o)) < 0.035);
      if (!ok) hits.push({ kind: 'schief', at: modelToBuilding(md.frame, w.a), note: `innen ${w.id} ${d.l.toFixed(2)} m` });
    }
    const bandOf = (w: (typeof solid)[number]): P[] => {
      const d = dirOf(w), n = { x: -d.y, y: d.x }, e = w.thickness / 2;
      return [[-e, -e], [d.l + e, -e], [d.l + e, e], [-e, e]].map(([t, o]) => ({ x: w.a[0]! + d.x * t! + n.x * o!, y: w.a[1]! + d.y * t! + n.y * o! }));
    };
    const penetration = (A: P[], B: P[]): number => {
      let min = Infinity;
      for (const poly of [A, B]) for (let i = 0; i < poly.length; i++) {
        const p0 = poly[i]!, p1 = poly[(i + 1) % poly.length]!, l = Math.hypot(p1.x - p0.x, p1.y - p0.y) || 1;
        const ax = { x: -(p1.y - p0.y) / l, y: (p1.x - p0.x) / l };
        const pa = A.map((q) => dot(q, ax)), pb = B.map((q) => dot(q, ax));
        const ov = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
        if (ov < min) min = ov;
      }
      return min;
    };
    for (const f of md.furniture) {
      const rw = f.refWallId ? md.walls.find((w) => w.id === f.refWallId) : undefined;
      if (!rw) continue;
      const d = dirOf(rw), n = { x: -d.y, y: d.x };
      const back = { x: rw.a[0]! + d.x * f.t + n.x * f.offset, y: rw.a[1]! + d.y * f.t + n.y * f.offset };
      const rad = (f.rotation * Math.PI) / 180, lx = Math.cos(rad), ly = Math.sin(rad), h = f.w / 2;
      const R: P[] = [
        { x: back.x - lx * h, y: back.y - ly * h }, { x: back.x + lx * h, y: back.y + ly * h },
        { x: back.x + lx * h - ly * f.d, y: back.y + ly * h + lx * f.d }, { x: back.x - lx * h - ly * f.d, y: back.y - ly * h + lx * f.d },
      ];
      for (const w of solid) {
        const pen = penetration(R, bandOf(w));
        if (pen > 0.03) { hits.push({ kind: 'moebel', at: modelToBuilding(md.frame, [back.x, back.y]), note: `${f.type} in ${w.kind} ${w.id} ${(pen * 100).toFixed(0)} cm` }); break; }
      }
    }
  });
  models.forEach((md) => {
    for (const s of modelClosureIssues(md)) hits.push({ kind: 'loch', at: { x: 0, y: 0 }, note: s.slice(0, 80) });
  });
  // Raumkante auf einer Außenwand (Achse ± halbe Stärke + 8 cm, parallel)
  const outerW = walls.filter((w) => w.kind === 'aussen' || w.kind === 'bruestung');
  const onFacade = (a: P, b: P): boolean => {
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    return outerW.some((w) => Math.abs(crs(d, w.d)) < 0.035 && dSeg(m, w.A, w.B) <= w.t / 2 + 0.08);
  };
  for (const u of variant.units ?? []) {
    for (const r of u.rooms ?? []) {
      const p = r.polygon;
      const n = p.length;
      if (n < 3) continue;
      const area = Math.abs(p.reduce((s, q, k) => s + q.x * p[(k + 1) % n]!.y - p[(k + 1) % n]!.x * q.y, 0)) / 2;
      if (area < 1 && r.type !== 'SCHACHT') hits.push({ kind: 'splitter', at: p[0]!, note: `${r.type} ${area.toFixed(2)} m²` });
      const sgn = Math.sign(p.reduce((s, q, k) => s + q.x * p[(k + 1) % n]!.y - p[(k + 1) % n]!.x * q.y, 0));
      for (let k = 0; k < n; k++) {
        const o = p[k]!, u0 = sub(p[(k + n - 1) % n]!, o), w0 = sub(p[(k + 1) % n]!, o);
        if (Math.hypot(u0.x, u0.y) < 0.1 || Math.hypot(w0.x, w0.y) < 0.1) continue;
        const cr = crs(w0, u0) * sgn;
        const ang = cr < 0 ? 360 - (Math.atan2(-cr, dot(u0, w0)) * 180) / Math.PI : (Math.atan2(cr, dot(u0, w0)) * 180) / Math.PI;
        if (ang < 65) hits.push({ kind: 'spitz', at: o, note: `${r.type} ${ang.toFixed(0)}°` });
        else {
          const dev = Math.min(...[90, 180, 270].map((x) => Math.abs(ang - x)));
          if (dev > 2 && !(onFacade(o, p[(k + n - 1) % n]!) && onFacade(o, p[(k + 1) % n]!))) hits.push({ kind: 'verzogen', at: o, note: `${r.type} ${ang.toFixed(1)}°` });
        }
      }
    }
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
export function dumpPlan(name: string, variant: { model?: FloorPlanModelDTO[]; units?: unknown[] }, hits: readonly DefectHit[]): void {
  const dir = process.env.FREIFORM_DUMP;
  if (!dir) return;
  const walls = (variant.model ?? []).flatMap((md) => md.walls.map((w) => ({ id: w.id, kind: w.kind, t: w.thickness, A: modelToBuilding(md.frame, w.a), B: modelToBuilding(md.frame, w.b) })));
  writeFileSync(`${dir}/${name.replace(/[^\w]+/g, '_')}.json`, JSON.stringify({ walls, units: variant.units, hits }));
}
