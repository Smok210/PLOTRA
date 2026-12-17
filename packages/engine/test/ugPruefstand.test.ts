// UG-Prüfstand (Nutzer 03.12.2026, Durchsicht staging Leipziger Str. 1): das 1. UG nach dem Generieren gegen die Regeln
//  · lückenlos: keine Restfläche, die weder Stellplatz, Fahrfläche, Kern, Raum noch Rampe ist
//  · jeder Stellplatz von der Rampe aus über durchgehende Gassen erreichbar (auch nach den Nebenräumen)
//  · Rampe quer zur Straße; ganz im Gebäude (Tor) oder ganz daneben, nie halb unter der Außenwand
//  · Garage unter den Gebäuden und dem Hof; darüber hinaus nicht zur Straße hin
// UG_DUMP=<Ordner> schreibt je Fall ein SVG (Restflächen magenta, Gebäude gestrichelt, unerreichbare Plätze rot).
import { describe, expect, it } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';
import { garageCoresOf, garageLevels, garagePropsOf } from '../src/basement.js';
import { generateOnParcel } from '../src/generate.js';
import type { Building, Parking, PlotraObject } from '../src/types.js';
import type { V } from '../src/geometry.js';
import { auditGarage, garageSvg } from './garageAudit.js';
import { buildingOutline, makeZone } from './helpers.js';

const DUMP = process.env.UG_DUMP;

export interface UgCase { name: string; zone: V[]; streets: number[]; seed: number }
// Leipziger Str. 1 nachempfunden: Trapez, Straße im Westen und Süden, Norden zum Nachbarn
const LEIPZIGER: V[] = [{ x: 0, y: 0 }, { x: 50, y: -4 }, { x: 54, y: 66 }, { x: 2, y: 70 }];
export const UG_CASES: UgCase[] = [
  { name: 'leipziger s1', zone: LEIPZIGER, streets: [0, 3], seed: 1 },
  { name: 'leipziger s7', zone: LEIPZIGER, streets: [0, 3], seed: 7 },
  { name: 'rechteck 60x45', zone: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 45 }, { x: 0, y: 45 }], streets: [0], seed: 3 },
  { name: 'rechteck 80x60', zone: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }], streets: [0, 3], seed: 7 },
  { name: 'trapez 70x50', zone: [{ x: 0, y: 0 }, { x: 70, y: 0 }, { x: 62, y: 50 }, { x: 6, y: 50 }], streets: [1], seed: 5 }
];

type Ring = [number, number][];
const ring = (q: readonly V[]): Ring => q.map((p) => [p.x, p.y] as [number, number]);
const mArea = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => { let t = 0; for (let k = 0; k < r.length - 1; k++) t += r[k]![0] * r[k + 1]![1] - r[k + 1]![0] * r[k]![1]; return a + (i ? -1 : 1) * Math.abs(t / 2); }, 0), 0);
const hull = (pts: V[]): V[] => {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: V[] = [], up: V[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop(); lo.push(q); }
  for (const q of [...p].reverse()) { while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
};
const segDist = (p: V, a: V, b: V) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy; const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0; return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); };

export interface UgReport {
  name: string; spots: number; unreachable: number; leftover: number; rooms: number;
  /** Plätze zu schmal für ihre Lage (Wand, Kern, Raum, Rampe an der Längsseite) */
  narrow: number;
  /** Anteil der Rampe unter Gebäuden (0 = daneben, 1 = im Gebäude) */
  rampUnder: number | null;
  /** Rampe quer zur Kante, an der sie beginnt */
  rampCross: boolean | null;
  /** Garagenfläche außerhalb der Gebäude samt Hof, die an eine Straße grenzt (m²) */
  beyondToStreet: number;
}

export function ugReport(c: UgCase): UgReport[] {
  const zone = makeZone(c.zone);
  (zone.properties as { streetHalfWidths?: number[] }).streetHalfWidths = c.zone.map((_, i) => (c.streets.includes(i) ? 6 : 0));
  const res = generateOnParcel({ generativeZone: zone, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 2, setbackRules: { enabled: true } } as never, plotraObjects: [], seed: c.seed });
  const objs = res.plotraObjects as unknown as PlotraObject[];
  const buildings = objs.filter((o): o is Building => o.type === 'building');
  const bQuads = buildings.flatMap(buildingOutline);
  const bUnion = bQuads.length ? (polygonClipping.union(...bQuads.map((q) => [ring(q)]) as [Ring[]]) as MultiPolygon) : [];
  const yard = bQuads.length ? hull(bQuads.flat()) : [];
  const out: UgReport[] = [];
  for (const g of objs.filter((o): o is Parking => o.type === 'parking' && (o as Parking).properties.type === 'underground-parking')) {
    const gl = garageLevels(g, objs as never);
    if (!gl) continue;
    const pos = g.transformation.position;
    const outline = (g.footprint as { polygon: V[] }).polygon.map((p) => ({ x: p.x + pos.x, y: p.y + pos.y }));
    const cores = garageCoresOf(g, objs as never);
    const ramp = g.properties.garage?.ramp?.map((p) => ({ x: p.x + pos.x, y: p.y + pos.y })) ?? null;
    const a = auditGarage(outline, cores, ramp, garagePropsOf(g.properties), gl.first, gl.obstacles);
    let rampUnder: number | null = null, rampCross: boolean | null = null;
    if (ramp && ramp.length === 4) {
      const ra = mArea([[ring([...ramp, ramp[0]!])]]);
      rampUnder = ra > 0 ? mArea(polygonClipping.intersection([ring([...ramp, ramp[0]!])], bUnion as never) as MultiPolygon) / ra : 0;
      // Achse der Rampe gegen die Umrisskante an ihrer Einfahrt
      const e0 = { x: (ramp[0]!.x + ramp[1]!.x) / 2, y: (ramp[0]!.y + ramp[1]!.y) / 2 }, e1 = { x: (ramp[2]!.x + ramp[3]!.x) / 2, y: (ramp[2]!.y + ramp[3]!.y) / 2 };
      const L = Math.hypot(e1.x - e0.x, e1.y - e0.y);
      let best = Infinity, dirE = { x: 1, y: 0 };
      outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]!; const d = segDist(e0, p, q); if (d < best) { best = d; const l = Math.hypot(q.x - p.x, q.y - p.y); dirE = { x: (q.x - p.x) / l, y: (q.y - p.y) / l }; } });
      rampCross = Math.abs(((e1.x - e0.x) * dirE.x + (e1.y - e0.y) * dirE.y) / L) < 0.17;
    }
    // Fläche außerhalb von Gebäuden samt Hof, die näher an einer Straßenkante liegt als an einer Nachbargrenze (Raster 0,5 m)
    let beyondToStreet = 0;
    if (yard.length) {
      const zw = c.zone, E = zw.map((p, i) => [p, zw[(i + 1) % zw.length]!] as const);
      const inPoly = (p: V, q: readonly V[]) => { let r = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) { const u = q[i]!, v = q[j]!; if (u.y > p.y !== v.y > p.y && p.x < ((v.x - u.x) * (p.y - u.y)) / (v.y - u.y) + u.x) r = !r; } return r; };
      const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
      for (let x = Math.min(...xs) + 0.25; x < Math.max(...xs); x += 0.5)
        for (let y = Math.min(...ys) + 0.25; y < Math.max(...ys); y += 0.5) {
          const p = { x, y };
          if (!inPoly(p, outline) || inPoly(p, yard)) continue;
          let dS = Infinity, dN = Infinity;
          E.forEach(([a, b], i) => { const d = segDist(p, a, b); if (c.streets.includes(i)) dS = Math.min(dS, d); else dN = Math.min(dN, d); });
          if (dS < dN) beyondToStreet += 0.25;
        }
    }
    const r: UgReport = { name: c.name, narrow: a.narrow, spots: a.spots, unreachable: a.unreachable, leftover: Math.round(a.leftover), rooms: gl.obstacles.length, rampUnder: rampUnder === null ? null : Math.round(rampUnder * 100) / 100, rampCross, beyondToStreet: Math.round(beyondToStreet) };
    out.push(r);
    if (DUMP) {
      mkdirSync(DUMP, { recursive: true });
      writeFileSync(`${DUMP}/${c.name.replace(/\W+/g, '_')}.svg`, garageSvg(outline, cores, ramp, gl.first, gl.obstacles, a.bad, { leftover: a.leftoverCells, buildings: bQuads }));
    }
  }
  return out;
}

describe('UG-Prüfstand (Nutzer 03.12.2026)', () => {
  it('Bericht je Fall', () => {
    const rows = UG_CASES.flatMap(ugReport);
    for (const r of rows) console.log(`${r.name.padEnd(16)} Plätze ${String(r.spots).padStart(3)}  zu schmal ${r.narrow}  unerreichbar ${r.unreachable}  Rest ${String(r.leftover).padStart(4)} m²  Räume ${r.rooms}  Rampe unter Geb. ${r.rampUnder}  quer ${r.rampCross}  zur Straße ${r.beyondToStreet} m²`);
    expect(rows.length).toBe(UG_CASES.length);
    for (const r of rows) {
      // Pflicht: alle Stellplätze erreichbar; Rampe ganz im Gebäude (Tor) oder ganz daneben, nie halb unter der Außenwand (Nutzer
      // 03./07.12.2026), quer zur Straße – längs nur, wo keine Querrampe geht (Leipziger Str.: quer läge sie halb unter dem Haus, längs
      // liegt sie ganz darin)
      expect(r.unreachable, r.name).toBe(0);
      expect(r.rampUnder !== null && r.rampUnder > 0.02 && r.rampUnder < 0.9, `${r.name}: Rampe zu ${r.rampUnder} unter dem Gebäude`).toBe(false);
      expect(r.rampCross || (r.rampUnder ?? 0) >= 0.9, r.name).toBe(true);
      // Ziel lückenlos; heute bleiben Zufahrtsflächen zu einzelnen Plätzen als Rest (Stand 03.12.2026: höchstens 85 m²)
      // 10.12.2026: kleine Räume an der Schleppkurve entfallen (Nutzer), Zwickel neben der Kurve bleiben Boden – höchstens 110 m²
      // 11.12.2026: Stützenraster (kurze Spannweite) ist Vorgabe – Felder zwischen den Stützen lassen mehr Rest (Leipziger Str. 183 m²)
      // 17.12.2026: Sonnenregel aus der Himmelsrichtung (BES-T1 ohne Besonnungsrechnung) legt im Rechteck 80 × 60 die Kerne des Nordflügels
      // an die Nordseite – andere Kernlagen im UG, Rest 135 → 195 m²
      expect(r.leftover, r.name).toBeLessThanOrEqual(200);
    }
  }, 600_000);
});
